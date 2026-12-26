import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import {
  DEFAULT_COMBAT_CONFIG,
  makeWallTri,
  parseMapCombatConfig,
  SbspFloorSampler,
} from "../src/game/bsp.js";
import { WorldState } from "../src/game/world.js";
import {
  CONTROL_FLAG_EXCHANGE_WEAPON,
  CONTROL_FLAG_GRENADE,
  CONTROL_FLAG_MELEE,
  CONTROL_FLAG_PRIMARY_TRIGGER,
  CONTROL_FLAG_RELOAD,
} from "../src/net/codecs.js";

function findMapPath(name: string): string | null {
  const candidates = [
    path.resolve(process.cwd(), "maps", `${name}.map`),
    path.resolve(process.cwd(), "..", "maps", `${name}.map`),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

describe("Combat tag parsing (bloodgulch.map)", () => {
  it("extracts Pistol, AR, Sniper, Shotgun, and Frag/Plasma grenades", () => {
    const mapPath = findMapPath("bloodgulch");
    assert.ok(mapPath, "maps/bloodgulch.map should exist");
    const buf = fs.readFileSync(mapPath);
    const cfg = parseMapCombatConfig(buf);
    assert.ok(cfg, "parseMapCombatConfig should succeed on bloodgulch.map");

    const pistol = cfg.weapons["weapons\\pistol\\pistol"];
    assert.ok(pistol);
    assert.equal(pistol.magSize, 12);
    assert.ok(Math.abs(pistol.rpsMin - 3.5) < 1e-4);
    assert.ok(pistol.projectile);
    assert.ok(Math.abs(pistol.projectile.initialVelocity - 10.0) < 1e-3);
    assert.ok(pistol.projectile.damageEffect);
    assert.ok(Math.abs(pistol.projectile.damageEffect.lowerBound - 25.0) < 1e-3);

    const ar = cfg.weapons["weapons\\assault rifle\\assault rifle"];
    assert.ok(ar);
    assert.equal(ar.magSize, 60);
    assert.ok(Math.abs(ar.rpsMin - 15.0) < 1e-4);
    assert.ok(ar.projectile);
    assert.ok(Math.abs(ar.projectile.initialVelocity - 10.8) < 1e-3);
    assert.ok(ar.projectile.damageEffect);
    assert.ok(Math.abs(ar.projectile.damageEffect.lowerBound - 10.0) < 1e-3);

    const sniper = cfg.weapons["weapons\\sniper rifle\\sniper rifle"];
    assert.ok(sniper);
    assert.equal(sniper.magSize, 4);
    assert.ok(sniper.projectile);
    assert.ok(Math.abs(sniper.projectile.initialVelocity - 33.3333) < 1e-2);
    assert.ok(sniper.projectile.damageEffect);
    assert.ok(Math.abs(sniper.projectile.damageEffect.lowerBound - 101.0) < 1e-3);

    const shotgun = cfg.weapons["weapons\\shotgun\\shotgun"];
    assert.ok(shotgun);
    assert.equal(shotgun.projectilesPerShot, 15);

    const frag = cfg.projectiles["weapons\\frag grenade\\frag grenade"];
    assert.ok(frag);
    assert.equal(frag.flags & 0x02, 0x02);
    assert.ok(Math.abs(frag.detonationTimerMin - 1.5) < 1e-3);
    assert.ok(frag.damageEffect);
    assert.ok(Math.abs(frag.damageEffect.lowerBound - 80.0) < 1e-3);
    assert.ok(Math.abs(frag.damageEffect.upperMax - 120.0) < 1e-3);

    const plasma = cfg.projectiles["weapons\\plasma grenade\\plasma grenade"];
    assert.ok(plasma);
    assert.equal(plasma.flags & 0x06, 0x06);
    assert.ok(Math.abs(plasma.fuseTimerMin - 2.0) < 1e-3);
    assert.ok(plasma.damageEffect);
    assert.ok(Math.abs(plasma.damageEffect.lowerBound - 80.0) < 1e-3);
  });
});

describe("Weapon firing, reload & swap", () => {
  it("decrements ammo, gates fireCooldown, completes reload, and cancels reload on swap", () => {
    const world = new WorldState(null, { combatConfig: DEFAULT_COMBAT_CONFIG });
    const p = world.spawnPlayer(0, "Shooter", 0);
    assert.equal(p.weapons.length, 2);
    assert.equal(p.weapons[0].roundsLoaded, 12);

    // Fire 1 shot
    p.controlFlags = CONTROL_FLAG_PRIMARY_TRIGGER;
    world.stepPlayer(0);
    assert.equal(p.weapons[0].roundsLoaded, 11);
    assert.ok(p.weapons[0].fireCooldown > 0);
    assert.equal(world.activeProjectiles.length, 1);

    // Next tick still on cooldown — should NOT fire
    world.stepPlayer(0);
    assert.equal(p.weapons[0].roundsLoaded, 11);

    // Start reload
    p.controlFlags = CONTROL_FLAG_RELOAD;
    world.stepPlayer(0);
    assert.ok(p.weapons[0].reloadTimer > 0);

    // Swap weapon cancels in-progress reload
    p.controlFlags = CONTROL_FLAG_EXCHANGE_WEAPON;
    world.stepPlayer(0);
    assert.equal(p.weaponIndex, 1);
    assert.equal(p.weapons[0].reloadTimer, 0);

    // Swap back and finish reload
    p.controlFlags = 0;
    world.stepPlayer(0);
    p.controlFlags = CONTROL_FLAG_EXCHANGE_WEAPON;
    world.stepPlayer(0);
    assert.equal(p.weaponIndex, 0);

    p.controlFlags = CONTROL_FLAG_RELOAD;
    world.stepPlayer(0);
    p.controlFlags = 0;
    const ticks = p.weapons[0].reloadTimer;
    for (let i = 0; i < ticks; i++) {
      world.stepPlayer(0);
    }
    assert.equal(p.weapons[0].reloadTimer, 0);
    assert.equal(p.weapons[0].roundsLoaded, 12);
  });
});

describe("Swept projectiles, headshots & world blocking", () => {
  it("kills with Pistol headshot once shields are depleted", () => {
    const world = new WorldState(null, { combatConfig: DEFAULT_COMBAT_CONFIG });
    const shooter = world.spawnPlayer(0, "Shooter", 0);
    const victim = world.spawnPlayer(1, "Victim", 1);
    shooter.position = { x: 0, y: 0, z: 0 };
    shooter.floorZ = 0;
    shooter.yaw = 0;
    shooter.pitch = 0;
    victim.position = { x: 5, y: 0, z: 0 };
    victim.floorZ = 0;
    victim.yaw = Math.PI;

    // 3 Pistol shots deplete 75.0 shields (25.0 each); 4th unshielded headshot kills
    for (let shot = 0; shot < 4; shot++) {
      shooter.weapons[0].fireCooldown = 0;
      shooter.controlFlags = CONTROL_FLAG_PRIMARY_TRIGGER;
      world.tick();
      shooter.controlFlags = 0;
      for (let t = 0; t < 2; t++) world.tick();
      if (shot < 3) {
        assert.equal(victim.dead, false, `victim should survive shot ${shot + 1}`);
      }
    }
    assert.equal(victim.dead, true, "victim should die on unshielded headshot");
  });

  it("Sniper headshot is an instant kill even at full shields", () => {
    const world = new WorldState(null, {
      combatConfig: DEFAULT_COMBAT_CONFIG,
      defaultLoadout: ["weapons\\sniper rifle\\sniper rifle"],
    });
    const shooter = world.spawnPlayer(0, "Sniper", 0);
    const victim = world.spawnPlayer(1, "Target", 1);
    shooter.position = { x: 0, y: 0, z: 0 };
    shooter.floorZ = 0;
    shooter.yaw = 0;
    shooter.pitch = 0;
    victim.position = { x: 10, y: 0, z: 0 };
    victim.floorZ = 0;

    shooter.controlFlags = CONTROL_FLAG_PRIMARY_TRIGGER;
    world.tick();
    assert.equal(victim.dead, true, "Sniper headshot should instant-kill");
  });

  it("blocks projectiles with a wall triangle via raycastWorld", () => {
    const wall = makeWallTri(
      2.5, -5, -1,
      2.5, 5, -1,
      2.5, 0, 5,
      -1, 0, 0,
      "test-wall",
    );
    assert.ok(wall);
    const sampler = new SbspFloorSampler([], [wall]);
    const world = new WorldState(sampler, { combatConfig: DEFAULT_COMBAT_CONFIG });
    const shooter = world.spawnPlayer(0, "Shooter", 0);
    const victim = world.spawnPlayer(1, "Victim", 1);
    shooter.position = { x: 0, y: 0, z: 0 };
    shooter.floorZ = 0;
    shooter.yaw = 0;
    shooter.pitch = 0;
    victim.position = { x: 5, y: 0, z: 0 };
    victim.floorZ = 0;

    shooter.controlFlags = CONTROL_FLAG_PRIMARY_TRIGGER;
    world.tick();
    assert.equal(victim.shieldVitality, 1.0, "wall should block the bullet");
    assert.equal(victim.bodyVitality, 1.0);
  });
});

describe("Melee & back-smack", () => {
  it("deals ~50 damage frontally and instant-kills on back-smack", () => {
    const world = new WorldState(null, { combatConfig: DEFAULT_COMBAT_CONFIG });
    const attacker = world.spawnPlayer(0, "Attacker", 0);
    const victim = world.spawnPlayer(1, "Victim", 1);
    attacker.position = { x: 0, y: 0, z: 0 };
    attacker.floorZ = 0;
    attacker.yaw = 0;
    attacker.pitch = 0;
    victim.position = { x: 0.6, y: 0, z: 0 };
    victim.floorZ = 0;

    // Frontal melee (victim facing attacker: yaw = PI, dot = -1)
    victim.yaw = Math.PI;
    attacker.controlFlags = CONTROL_FLAG_MELEE;
    world.stepPlayer(0);
    assert.equal(victim.dead, false);
    const dmgTaken = (1.0 - victim.shieldVitality) * world.physics.maxShieldVitality;
    assert.ok(dmgTaken >= 40 && dmgTaken <= 60, `expected ~50 frontal melee damage, got ${dmgTaken}`);

    // Back-smack (victim facing away: yaw = 0, dot = 1 > 0.5)
    attacker.controlFlags = 0;
    world.stepPlayer(0);
    attacker.meleeCooldown = 0;
    victim.yaw = 0;
    attacker.controlFlags = CONTROL_FLAG_MELEE;
    world.stepPlayer(0);
    assert.equal(victim.dead, true, "back-smack should instant-kill");
  });
});

describe("Frag & Plasma grenades", () => {
  it("Frag grenade bounces, starts fuse on bounce, and deals splash damage", () => {
    const wall = makeWallTri(
      1.0, -5, -1,
      1.0, 5, -1,
      1.0, 0, 5,
      -1, 0, 0,
      "bounce-wall",
    );
    assert.ok(wall);
    const sampler = new SbspFloorSampler([], [wall]);
    const world = new WorldState(sampler, { combatConfig: DEFAULT_COMBAT_CONFIG });
    const thrower = world.spawnPlayer(0, "Thrower", 0);
    const victim = world.spawnPlayer(1, "Victim", 1);
    thrower.position = { x: 0, y: 0, z: 0 };
    thrower.floorZ = 0;
    thrower.yaw = 0;
    thrower.pitch = 0;
    thrower.grenadeIndex = 0; // frag
    victim.position = { x: 0.5, y: 0, z: 0 };
    victim.floorZ = 0;

    thrower.controlFlags = CONTROL_FLAG_GRENADE;
    world.tick();
    thrower.controlFlags = 0;
    assert.equal(thrower.grenadeCounts.frag, 1);
    assert.equal(world.activeProjectiles.length, 1);

    // Step until bounce occurs
    let bounced = false;
    for (let t = 0; t < 15; t++) {
      world.tick();
      const g = world.activeProjectiles[0];
      if (g && g.bounced) {
        bounced = true;
        assert.ok(g.fuseTicks > 0, "fuse should start on first bounce");
        // Move victim near the grenade's bounce resting area to verify splash damage
        victim.position = { x: g.position.x, y: g.position.y, z: 0 };
        break;
      }
    }
    assert.ok(bounced, "frag grenade should bounce off wall");

    // Step until detonation
    for (let t = 0; t < 60; t++) {
      world.tick();
      const g = world.activeProjectiles[0];
      if (!g) break;
      victim.position = { x: g.position.x, y: g.position.y, z: g.position.z };
    }
    assert.equal(world.activeProjectiles.length, 0);
    assert.ok(victim.shieldVitality < 1.0 || victim.dead, "frag grenade should deal splash damage");
  });

  it("Plasma grenade sticks to a moving biped and kills on detonation", () => {
    const world = new WorldState(null, { combatConfig: DEFAULT_COMBAT_CONFIG });
    const thrower = world.spawnPlayer(0, "Thrower", 0);
    const victim = world.spawnPlayer(1, "Victim", 1);
    thrower.position = { x: 0, y: 0, z: 0 };
    thrower.floorZ = 0;
    thrower.yaw = 0;
    thrower.pitch = 0;
    thrower.grenadeIndex = 1; // plasma
    victim.position = { x: 0.4, y: 0, z: 0 };
    victim.floorZ = 0;

    thrower.controlFlags = CONTROL_FLAG_GRENADE;
    world.tick();
    thrower.controlFlags = 0;
    assert.equal(thrower.grenadeCounts.plasma, 1);

    // Step until stick
    let stuck = false;
    for (let t = 0; t < 10; t++) {
      world.tick();
      const g = world.activeProjectiles[0];
      if (g && g.stuckToPlayerIndex === victim.playerIndex) {
        stuck = true;
        break;
      }
    }
    assert.ok(stuck, "plasma grenade should stick to victim");

    // Move victim far away and verify grenade follows & kills on detonation
    victim.position.x = 20;
    victim.position.y = 20;
    for (let t = 0; t < 70; t++) {
      world.tick();
      if (world.activeProjectiles.length === 0) break;
      const g = world.activeProjectiles[0];
      assert.ok(
        Math.hypot(g.position.x - victim.position.x, g.position.y - victim.position.y) < 1.0,
        "stuck plasma grenade should follow moving victim",
      );
    }
    assert.equal(victim.dead, true, "stuck plasma grenade should kill victim on detonation");
  });
});

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import {
  DEFAULT_COMBAT_CONFIG,
  parseMapEquipment,
  type ItemCollectionDef,
  type MapEquipmentData,
  type NetgameEquipmentSpawn,
} from "../src/game/bsp.js";
import { CONTROL_FLAG_PRIMARY_TRIGGER } from "../src/net/codecs.js";
import {
  ACTIVE_CAMO_DURATION_TICKS,
  CONTROL_FLAG_ACTION,
  ODDBALL_SCORE_INTERVAL_TICKS,
  OVERSHIELD_CHARGE_TICKS,
  OVERSHIELD_MAX_VITALITY,
  WorldState,
} from "../src/game/world.js";

function loadBloodgulchBuffer(): Buffer | null {
  const candidates = [
    path.resolve(process.cwd(), "maps", "bloodgulch.map"),
    path.resolve(process.cwd(), "..", "maps", "bloodgulch.map"),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) {
      return fs.readFileSync(c);
    }
  }
  return null;
}

function makeSpawn(
  index: number,
  x: number,
  y: number,
  z: number,
  spawnTimeSeconds: number,
  kind: "health_pack" | "overshield" | "active_camo" | "frag_grenade" | "plasma_grenade" | "weapon",
  itemClass: "eqip" | "weap" = kind === "weapon" ? "weap" : "eqip",
  itemDatum = 0,
): NetgameEquipmentSpawn {
  const collection: ItemCollectionDef = {
    datum: 0xe0000000 + index,
    tagIndex: index,
    name: `test\\${kind}`,
    spawnTimeSeconds,
    permutations: [
      {
        weight: 100,
        itemClass,
        itemDatum,
        itemName: kind,
        kind,
      },
    ],
  };
  return {
    index,
    flags: 0,
    levitate: false,
    type0: 12,
    type1: 0,
    type2: 0,
    type3: 0,
    teamIndex: 0,
    spawnTimeSeconds: 0,
    effectiveSpawnTimeSeconds: spawnTimeSeconds,
    position: { x, y, z },
    facing: 0,
    itmcDatum: collection.datum,
    collection,
  };
}

describe("Phase 10A: Equipment parsing, pickups, powerups, speed multipliers & gametypes", () => {
  it("parses bloodgulch.map netgame_equipment, itmc overrides, and matg grenade limits", () => {
    const buf = loadBloodgulchBuffer();
    if (!buf) return;
    const eq = parseMapEquipment(buf);
    assert.equal(eq.spawns.length, 37);
    assert.equal(eq.maxFragGrenades, 4);
    assert.equal(eq.maxPlasmaGrenades, 4);

    const rocket = eq.spawns.find((s) =>
      s.collection?.name.toLowerCase().includes("rocket launcher"),
    );
    assert.ok(rocket);
    assert.equal(rocket.spawnTimeSeconds, 90);
    assert.equal(rocket.effectiveSpawnTimeSeconds, 90);

    const sniper = eq.spawns.find((s) =>
      s.collection?.name.toLowerCase().includes("sniper rifle"),
    );
    assert.ok(sniper);
    assert.equal(sniper.spawnTimeSeconds, 120);
    assert.equal(sniper.effectiveSpawnTimeSeconds, 120);

    const overshield = eq.spawns.find((s) =>
      s.collection?.name.toLowerCase().includes("super shield"),
    );
    assert.ok(overshield);
    assert.equal(overshield.effectiveSpawnTimeSeconds, 60);

    const camoOs = eq.spawns.find((s) =>
      s.collection?.name.toLowerCase().includes("shield-invisibility"),
    );
    assert.ok(camoOs);
    assert.equal(camoOs.effectiveSpawnTimeSeconds, 180);
    assert.equal(camoOs.collection?.permutations.length, 2);
    assert.equal(camoOs.collection?.permutations[0].weight, 50);
    assert.equal(camoOs.collection?.permutations[1].weight, 50);
  });

  it("handles Health Pack, Overshield, Active Camo, Grenade cap, Weapon swap, and respawns", () => {
    const shotgun = DEFAULT_COMBAT_CONFIG.weapons["weapons\\shotgun\\shotgun"];
    const equip: MapEquipmentData = {
      spawns: [
        makeSpawn(0, 0, 0, 0, 10, "health_pack"),
        makeSpawn(1, 5, 0, 0, 60, "overshield"),
        makeSpawn(2, 10, 0, 0, 60, "active_camo"),
        makeSpawn(3, 15, 0, 0, 30, "frag_grenade"),
        makeSpawn(4, 20, 0, 0, 15, "weapon", "weap", shotgun.datum),
      ],
      maxFragGrenades: 4,
      maxPlasmaGrenades: 4,
      gametypeFlags: [],
    };
    const world = new WorldState(null, { equipment: equip });
    const p = world.spawnPlayer(0, "p0", 0);

    // Health pack ignored when full health
    p.floorZ = 0;
    p.position = { x: 0, y: 0, z: 0 };
    world.tick();
    assert.equal(world.equipmentSpawners[0].active, true);

    // Health pack heals damaged player and starts respawn timer (10s * 30 = 300 ticks)
    p.bodyVitality = 0.5;
    p.position = { x: 0, y: 0, z: 0 };
    world.tick();
    assert.equal(p.bodyVitality, 1.0);
    assert.equal(world.equipmentSpawners[0].active, false);
    assert.equal(world.equipmentSpawners[0].respawnTicks, 299);

    // Advance 299 ticks -> health pack respawns
    for (let i = 0; i < 299; i++) {
      world.stepEquipmentSpawners();
    }
    assert.equal(world.equipmentSpawners[0].active, true);

    // Overshield charges up from 1.0 -> 3.0 over 60 ticks (immune), then decays toward 1.0
    p.position = { x: 5, y: 0, z: 0 };
    world.tick();
    assert.ok(p.shieldVitality >= 1.0 && p.shieldVitality < OVERSHIELD_MAX_VITALITY);
    assert.equal(p.overshieldChargeTicks, OVERSHIELD_CHARGE_TICKS);
    for (let i = 0; i < OVERSHIELD_CHARGE_TICKS; i++) {
      world.tick();
    }
    assert.ok(Math.abs(p.shieldVitality - OVERSHIELD_MAX_VITALITY) < 1e-4);
    for (let i = 0; i < 10; i++) {
      world.tick();
    }
    assert.ok(p.shieldVitality < OVERSHIELD_MAX_VITALITY);
    assert.ok(p.shieldVitality >= 1.0);

    // Active Camo sets 1350 ticks, breaks opacity on fire/damage via jpt!+0x1e0
    p.position = { x: 10, y: 0, z: 0 };
    world.tick();
    assert.equal(p.camoTimer, ACTIVE_CAMO_DURATION_TICKS);
    assert.ok(p.camoVisibility < 0.2);

    p.controlFlags = CONTROL_FLAG_PRIMARY_TRIGGER;
    world.tick();
    assert.ok(p.camoLevel < 1.0);
    assert.ok(p.camoVisibility > 0.05);
    p.controlFlags = 0;

    // Grenade pickup respects max_count = 4
    p.grenadeCounts.frag = 4;
    p.position = { x: 15, y: 0, z: 0 };
    world.tick();
    assert.equal(p.grenadeCounts.frag, 4);
    assert.equal(world.equipmentSpawners[3].active, true);

    p.grenadeCounts.frag = 2;
    p.position = { x: 15, y: 0, z: 0 };
    world.tick();
    assert.equal(p.grenadeCounts.frag, 3);
    assert.equal(world.equipmentSpawners[3].active, false);

    // Weapon swap on rising-edge action (0x0040)
    p.position = { x: 20, y: 0, z: 0 };
    p.weaponIndex = 0;
    p.prevControlFlags = 0;
    p.controlFlags = CONTROL_FLAG_ACTION;
    world.tick();
    assert.equal(p.weapons[0].def.name, shotgun.name);
    assert.equal(world.equipmentSpawners[4].active, false);
  });

  it("scales run speed by player+0x6c speedMultiplier and applies Slayer handicap", () => {
    const world = new WorldState(null, { gametype: "slayer", slayerHandicapEnabled: true });
    const pFast = world.spawnPlayer(0, "fast", 0);
    const pSlow = world.spawnPlayer(1, "slow", 1);

    pFast.speedMultiplier = Math.fround(1.25);
    pFast.digitalThrottle = { forward: true, back: false, left: false, right: false };
    pSlow.speedMultiplier = Math.fround(0.75);
    pSlow.digitalThrottle = { forward: true, back: false, left: false, right: false };

    for (let i = 0; i < 30; i++) {
      world.stepPlayer(0);
      world.stepPlayer(1);
    }
    assert.ok(Math.abs(pFast.vx - 0.09375) < 1e-4, `expected ~0.09375, got ${pFast.vx}`);
    assert.ok(Math.abs(pSlow.vx - 0.05625) < 1e-4, `expected ~0.05625, got ${pSlow.vx}`);

    // Slayer handicap & scoring
    pFast.speedMultiplier = 1.0;
    pSlow.speedMultiplier = 1.0;
    world.applyDamage(pSlow, 9999, { attackerIndex: 0, instantKill: true });
    assert.equal(pFast.score, 1);
    assert.ok(pFast.speedMultiplier >= 0.9 && pFast.speedMultiplier <= 1.0);
    assert.ok(pSlow.speedMultiplier > 1.0 && pSlow.speedMultiplier <= 1.5);

    // Suicide -1
    world.applyDamage(pFast, 9999, { attackerIndex: null, instantKill: true });
    assert.equal(pFast.score, 0);
  });

  it("runs CTF, Oddball, and KOTH core rules", () => {
    // CTF: pickup, capture, return
    const ctfEquip: MapEquipmentData = {
      spawns: [],
      maxFragGrenades: 4,
      maxPlasmaGrenades: 4,
      gametypeFlags: [
        { index: 0, x: 0, y: 0, z: 0, facing: 0, type: 0, channel: 0 },
        { index: 1, x: 10, y: 0, z: 0, facing: 0, type: 0, channel: 1 },
      ],
    };
    const ctfWorld = new WorldState(null, { gametype: "ctf", teamPlay: true, equipment: ctfEquip });
    const red = ctfWorld.spawnPlayer(0, "red", 0);
    red.floorZ = 0;
    red.position = { x: 10, y: 0, z: 0 };
    ctfWorld.tick();
    assert.equal(ctfWorld.ctfFlags.get(1)?.carrierPlayerIndex, 0);
    red.position = { x: 0, y: 0, z: 0 };
    ctfWorld.tick();
    assert.equal(ctfWorld.teamScores[0], 1);
    assert.equal(ctfWorld.ctfFlags.get(1)?.atHome, true);

    // Oddball: pickup, 150-tick score cadence, carrier speed mode
    const obWorld = new WorldState(null, { gametype: "oddball", oddballSpeedMode: "slow" });
    const carrier = obWorld.spawnPlayer(0, "ob", 0);
    carrier.position = { ...obWorld.oddball.position };
    for (let i = 0; i < ODDBALL_SCORE_INTERVAL_TICKS; i++) {
      obWorld.tick();
    }
    assert.equal(carrier.holdingSkull, true);
    assert.equal(carrier.speedMultiplier, Math.fround(0.75));
    assert.equal(carrier.score, 1);

    // KOTH: hill control ticks (150 ticks = 1 score, FUN_00465100)
    const kothWorld = new WorldState(null, { gametype: "koth" });
    const king = kothWorld.spawnPlayer(0, "king", 0);
    king.position = { ...kothWorld.koth.hills[0] };
    for (let i = 0; i < 150; i++) {
      kothWorld.tick();
    }
    assert.equal(king.score, 1);
  });
});

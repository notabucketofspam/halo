import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { DamageEffectDef, MapEquipmentData, MapSpawnPoint, VehicleDef } from "../src/game/bsp.js";
import {
  decodeGameEngineState16,
  decodeMapReset17,
  decodePlayerTeamChange1a,
  decodeRaceScoreboard14,
  encodeGameEngineState16,
  encodeMapReset17,
  encodePlayerTeamChange1a,
  encodeRaceScoreboard14,
  HUD_EVENT_DOUBLE_KILL,
  HUD_EVENT_DOUBLE_KILL_TEAM,
  HUD_EVENT_KILLING_SPREE,
  HUD_EVENT_KILLING_SPREE_TEAM,
  HUD_EVENT_KILLTACULAR,
  HUD_EVENT_RUNNING_RIOT,
  HUD_EVENT_TRIPLE_KILL,
  HUD_EVENT_YOU_KILLED,
} from "../src/game/messages.js";
import {
  CTF_FLAG_AUTO_RESET_TICKS,
  DEFAULT_VEHICLE_RESPAWN_TICKS,
  DESPAWN_GC_TICKS,
  KOTH_CONTESTED_STATE,
  KOTH_MOVING_HILL_INTERVAL_TICKS,
  KOTH_SCORE_INTERVAL_TICKS,
  MATCH_GAME_OVER_TICKS,
  MATCH_PGCR_TICKS,
  MATCH_STATE_ACTIVE,
  MATCH_STATE_GAME_OVER,
  MATCH_STATE_PGCR,
  MATCH_STATE_POST_PGCR,
  ODDBALL_DROP_RESET_TICKS,
  RESPAWN_MAX_TICKS,
  RESPAWN_MIN_TICKS,
  UNIVERSAL_FLAG_INFINITE_GRENADES,
  UNIVERSAL_FLAG_INVISIBLE_PLAYERS,
  UNIVERSAL_FLAG_NO_SHIELDS,
  VEHICLE_TYPE_JEEP,
  WorldState,
} from "../src/game/world.js";

function makeSpawn(x: number, y: number, z = 0, teamIndex = 0): MapSpawnPoint {
  return { x, y, z, facing: 0, teamIndex, bspIndex: 0, type0: 0, type1: 0, type2: 0, type3: 0 };
}

function makeVehicleDef(): VehicleDef {
  return {
    datum: 0xe2290100,
    tagIndex: 100,
    name: "vehicles\\warthog\\mp_warthog",
    flags: 0,
    type: VEHICLE_TYPE_JEEP,
    maxForwardSpeed: 0.4,
    maxReverseSpeed: 0.2,
    speedAcceleration: 0.05,
    speedDeceleration: 0.05,
    maxLeftTurn: 0.5,
    maxRightTurn: 0.5,
    turnRate: 0.1,
    speedTurnPenalty: 0,
    steeringWheelSpeed: 0,
    maxSlide: 0,
    slideAcceleration: 0,
    slideDeceleration: 0,
    flipMin: -0.5,
    flipMax: 0.5,
    flipMessage: "",
    physics: null,
    seats: [{ flags: 0, label: "W-driver", accelerationScale: { x: 1, y: 1, z: 1 }, yawRate: 1, pitchRate: 1 }],
  };
}

function makeEquipmentData(
  spawns: MapEquipmentData["spawns"],
  gametypeFlags: MapEquipmentData["gametypeFlags"] = [],
): MapEquipmentData {
  return {
    spawns,
    gametypeFlags,
    maxFragGrenades: 4,
    maxPlasmaGrenades: 4,
  };
}

function makeEqipSpawner(
  index: number,
  kind: "overshield" | "active_camo" | "frag_grenade" | "plasma_grenade" | "health_pack",
  pos: { x: number; y: number; z: number },
): MapEquipmentData["spawns"][number] {
  return {
    index,
    flags: 0,
    type0: 12,
    type1: 12,
    type2: 12,
    type3: 12,
    teamIndex: 0,
    spawnTimeSeconds: 30,
    effectiveSpawnTimeSeconds: 30,
    position: pos,
    facing: 0,
    collection: {
      datum: 0xe0000001 + index,
      tagIndex: index,
      name: `item\\${kind}`,
      spawnTimeSeconds: 30,
      permutations: [
        {
          weight: 1.0,
          itemClass: "eqip",
          itemDatum: 0xe6000000 + index,
          itemName: kind,
          kind,
        },
      ],
    },
  };
}

describe("Phase 11B: game_variant flags & friendlyFire", () => {
  it("enforces universal_variant.flags (infinite_grenades, no_shields, invisible_players) and pickup suppression", () => {
    const equip = makeEquipmentData([
      makeEqipSpawner(0, "overshield", { x: 0, y: 0, z: 0 }),
      makeEqipSpawner(1, "active_camo", { x: 0, y: 0, z: 0 }),
      makeEqipSpawner(2, "frag_grenade", { x: 0, y: 0, z: 0 }),
    ]);
    const world = new WorldState(null, {
      spawnPoints: [makeSpawn(0, 0, 0)],
      equipment: equip,
      gameVariant: {
        flags:
          UNIVERSAL_FLAG_INFINITE_GRENADES |
          UNIVERSAL_FLAG_NO_SHIELDS |
          UNIVERSAL_FLAG_INVISIBLE_PLAYERS,
      },
    });
    const p = world.spawnPlayer(0, "P1", 0);
    // Spawn state enforced
    assert.equal(p.grenadeCounts.frag, 4);
    assert.equal(p.grenadeCounts.plasma, 4);
    assert.equal(p.shieldVitality, 0);
    assert.ok(p.camoTimer > 100000);
    assert.equal(p.camoLevel, 1.0);

    // Throwing grenade does not decrement count
    const proj = world.throwGrenade(p);
    assert.ok(proj);
    assert.equal(p.grenadeCounts.frag, 4);

    // Pickups suppressed for all 3 flags
    world.tick();
    assert.ok(world.equipmentSpawners.every((sp) => sp.active));
    assert.equal(p.shieldVitality, 0);
    assert.equal(p.overshieldChargeTicks, 0);

    // Respawn re-applies flags
    p.grenadeCounts.frag = 0;
    p.shieldVitality = 1;
    p.camoTimer = 0;
    world.respawnPlayer(p);
    assert.equal(p.grenadeCounts.frag, 4);
    assert.equal(p.shieldVitality, 0);
    assert.ok(p.camoTimer > 100000);
  });

  it("enforces all 4 friendlyFire modes (0 off, 1 on, 2 shields only, 3 explosives jpt.flags & 0x20 only)", () => {
    const bulletDmg: DamageEffectDef = {
      datum: 1,
      tagIndex: 1,
      name: "bullet",
      radiusMin: 0,
      radiusMax: 0,
      flags: 0x00,
      lowerBound: 50,
      upperMin: 50,
      upperMax: 50,
      category: 0,
      instantaneousAcceleration: 0,
      vehiclePassThrough: 0,
      activeCamoDamage: 0,
    };
    const explosiveDmg: DamageEffectDef = { ...bulletDmg, datum: 2, name: "rocket", flags: 0x20 };

    // Mode 0: off
    const w0 = new WorldState(null, { teamPlay: true, gameVariant: { teams: true, friendlyFire: 0 } });
    const a0 = w0.spawnPlayer(0, "A", 0);
    const b0 = w0.spawnPlayer(1, "B", 0);
    w0.applyDamage(b0, 100, { attackerIndex: a0.playerIndex, damageEffect: bulletDmg, cause: "bullet" });
    assert.equal(b0.shieldVitality, 1.0);
    assert.equal(b0.bodyVitality, 1.0);

    // Mode 1: on
    const w1 = new WorldState(null, { teamPlay: true, gameVariant: { teams: true, friendlyFire: 1 } });
    const a1 = w1.spawnPlayer(0, "A", 0);
    const b1 = w1.spawnPlayer(1, "B", 0);
    w1.applyDamage(b1, 100, { attackerIndex: a1.playerIndex, damageEffect: bulletDmg, cause: "bullet" });
    assert.equal(b1.shieldVitality, 0);
    assert.ok(b1.bodyVitality < 1.0);

    // Mode 2: shields only
    const w2 = new WorldState(null, { teamPlay: true, gameVariant: { teams: true, friendlyFire: 2 } });
    const a2 = w2.spawnPlayer(0, "A", 0);
    const b2 = w2.spawnPlayer(1, "B", 0);
    w2.applyDamage(b2, 1000, { attackerIndex: a2.playerIndex, damageEffect: bulletDmg, cause: "bullet", instantKill: true });
    assert.equal(b2.shieldVitality, 0);
    assert.equal(b2.bodyVitality, 1.0);
    assert.equal(b2.dead, false);

    // Mode 3: explosives (jpt.flags & 0x20) only
    const w3 = new WorldState(null, { teamPlay: true, gameVariant: { teams: true, friendlyFire: 3 } });
    const a3 = w3.spawnPlayer(0, "A", 0);
    const b3 = w3.spawnPlayer(1, "B", 0);
    w3.applyDamage(b3, 50, { attackerIndex: a3.playerIndex, damageEffect: bulletDmg, cause: "bullet" });
    assert.equal(b3.shieldVitality, 1.0);
    w3.applyDamage(b3, 50, { attackerIndex: a3.playerIndex, damageEffect: explosiveDmg, cause: "generic" });
    assert.ok(b3.shieldVitality < 1.0);
  });
});

describe("Phase 11B: weighted spawning, respawn penalties, GC & vehicle reset", () => {
  it("scores spawn points per FUN_00471c70 (vehicle block, <0.25 zero, enemy <2.0 zero, team bonus)", () => {
    const sp0 = makeSpawn(0, 0, 0);
    const sp1 = makeSpawn(3.5, 0, 0);
    const sp2 = makeSpawn(10, 0, 0);
    const sp3 = makeSpawn(20, 0, 0);
    const world = new WorldState(null, {
      teamPlay: true,
      spawnPoints: [sp0, sp1, sp2, sp3],
      gameVariant: { teams: true },
    });
    const enemy = world.spawnPlayer(0, "Enemy", 1);
    enemy.position = { x: 0.1, y: 0, z: 0 }; // < 0.25 from sp0, 3.4 from sp1, >5 from sp2/sp3
    const mate = world.spawnPlayer(1, "Mate", 0);
    mate.position = { x: 12, y: 0, z: 0 }; // 2.0 wu from sp2 (inside 1..6 teammate bonus)
    world.spawnVehicle({
      index: 0,
      def: makeVehicleDef(),
      position: { x: 20, y: 0, z: 0 },
      rotation: { yaw: 0, pitch: 0, roll: 0 },
    });

    assert.equal(world.scoreSpawnPoint(sp0, 2, 0), 0); // enemy < 0.25 & < 2.0
    const wEnemyMid = world.scoreSpawnPoint(sp1, 2, 0);
    assert.ok(wEnemyMid > 0 && wEnemyMid < 1.0); // linear 2.0..5.0
    const wTeammate = world.scoreSpawnPoint(sp2, 2, 0);
    assert.ok(wTeammate >= 1.0 && wTeammate <= 10.0); // teammate bonus [1..10]
    assert.equal(world.scoreSpawnPoint(sp3, 2, 0), 0); // vehicle block (0.1 wu)
  });

  it("computes FUN_0045bba0 respawn timers, growth cap/reduction, and [90, 9000] clamp", () => {
    const world = new WorldState(null, {
      gameVariant: { respawnTime: 100, respawnTimeGrowth: 60, suicidePenalty: 150, friendlyFirePenalty: 300 },
    });
    const p1 = world.spawnPlayer(0, "P1", 0);
    const p2 = world.spawnPlayer(1, "P2", 1);

    // Suicide adds suicidePenalty
    world.applyDamage(p1, 999, { cause: "generic", instantKill: true });
    assert.equal(p1.respawnTimer, 100 + 150);
    assert.equal(p1.respawnPenaltyGrowth, 60);

    // Kill p1 6 more times -> growth capped at 5 * 60 = 300
    for (let i = 0; i < 6; i++) {
      world.respawnPlayer(p1);
      world.applyDamage(p1, 999, { attackerIndex: p2.playerIndex, cause: "bullet", instantKill: true });
    }
    assert.equal(p1.respawnPenaltyGrowth, 300);

    // Enemy kill reduces killer's penalty growth
    p2.respawnPenaltyGrowth = 120;
    world.respawnPlayer(p1);
    world.applyDamage(p1, 999, { attackerIndex: p2.playerIndex, cause: "bullet", instantKill: true });
    assert.equal(p2.respawnPenaltyGrowth, 60);

    // Clamp lower bound to 90
    const wLow = new WorldState(null, { respawnDelayTicks: 10, gameVariant: { respawnTime: 0, suicidePenalty: 0 } });
    const pl = wLow.spawnPlayer(0, "Low", 0);
    wLow.applyDamage(pl, 999, { attackerIndex: 99, cause: "bullet", instantKill: true });
    assert.equal(pl.respawnTimer, RESPAWN_MIN_TICKS);

    // Clamp upper bound to 9000
    const wHigh = new WorldState(null, { gameVariant: { respawnTime: 12000, suicidePenalty: 5000 } });
    const ph = wHigh.spawnPlayer(0, "High", 0);
    wHigh.applyDamage(ph, 999, { cause: "generic", instantKill: true });
    assert.equal(ph.respawnTimer, RESPAWN_MAX_TICKS);
  });

  it("despawns dropped weapons and corpses after 900 ticks (FUN_0045ada0)", () => {
    const world = new WorldState(null);
    const p = world.spawnPlayer(0, "Victim", 0);
    world.trackDroppedWeapon({
      objectIndex: 300,
      definitionIndex: 0xe34d01d9,
      position: { x: 0, y: 0, z: 0 },
      held: false,
      isNetgameManaged: false,
      isObjective: false,
    });
    world.applyDamage(p, 999, { cause: "generic", instantKill: true });
    assert.equal(world.droppedWeapons.length, 1);
    assert.equal(world.corpses.length, 1);

    for (let i = 0; i < DESPAWN_GC_TICKS - 1; i++) {
      world.tick();
    }
    assert.equal(world.droppedWeapons.length, 1);
    world.tick();
    assert.equal(world.droppedWeapons.length, 0);
    assert.equal(world.corpses.length, 0);
    const despawns = world.drainEvents().filter((e) => e.type === "entity_despawned");
    assert.equal(despawns.length, 2);
  });

  it("resets abandoned vehicles > 1.5 wu from spawn after 1800 ticks (FUN_00522e40)", () => {
    const world = new WorldState(null, { gameVariant: { vehicleRespawnTime: DEFAULT_VEHICLE_RESPAWN_TICKS } });
    const v = world.spawnVehicle({
      index: 0,
      def: makeVehicleDef(),
      position: { x: 0, y: 0, z: 0 },
      rotation: { yaw: 0, pitch: 0, roll: 0 },
    });
    v.position = { x: 5, y: 0, z: 0 };
    v.velocity = { x: 0, y: 0, z: 0 };

    for (let i = 0; i < DEFAULT_VEHICLE_RESPAWN_TICKS - 1; i++) {
      world.tick();
    }
    assert.equal(v.position.x, 5);
    world.tick();
    assert.equal(v.position.x, 0);
    const resets = world.drainEvents().filter((e) => e.type === "vehicle_reset");
    assert.equal(resets.length, 1);
  });
});

describe("Phase 11B: multikills, sprees, assists, betrayal ban & team switch", () => {
  it("tracks 120-tick multikills, 5/10 sprees, and >40% assists with team remaps", () => {
    const world = new WorldState(null, { teamPlay: false, gameVariant: { teams: false, scoreToWin: 50 } });
    const killer = world.spawnPlayer(0, "Killer", 0);
    const assist = world.spawnPlayer(1, "Assist", 1);
    const victim = world.spawnPlayer(2, "Victim", 2);

    // 4 rapid kills within 120 ticks -> double (0x07), triple (0x09), killtacular (0x0a)
    for (let k = 1; k <= 4; k++) {
      world.applyDamage(victim, 999, { attackerIndex: killer.playerIndex, cause: "bullet", instantKill: true });
      world.respawnPlayer(victim);
      world.tick();
    }
    // 5th kill with assist (> 40% damage from assist player)
    world.applyDamage(victim, 60, { attackerIndex: assist.playerIndex, cause: "bullet" });
    world.applyDamage(victim, 100, { attackerIndex: killer.playerIndex, cause: "bullet" });

    const huds = world.drainEvents().filter((e) => e.type === "hud_event");
    assert.ok(huds.some((e) => e.playerIndex === 0 && e.eventId === HUD_EVENT_DOUBLE_KILL));
    assert.ok(huds.some((e) => e.playerIndex === 0 && e.eventId === HUD_EVENT_TRIPLE_KILL));
    assert.ok(huds.some((e) => e.playerIndex === 0 && e.eventId === HUD_EVENT_KILLTACULAR));
    assert.ok(huds.some((e) => e.playerIndex === 0 && e.eventId === HUD_EVENT_KILLING_SPREE));
    assert.ok(huds.some((e) => e.playerIndex === 1 && e.eventId === HUD_EVENT_YOU_KILLED));

    // Kills 6..10 -> Running Riot (0x0c)
    for (let k = 6; k <= 10; k++) {
      world.respawnPlayer(victim);
      world.applyDamage(victim, 999, { attackerIndex: killer.playerIndex, cause: "bullet", instantKill: true });
    }
    const riot = world.drainEvents().filter((e) => e.type === "hud_event" && e.eventId === HUD_EVENT_RUNNING_RIOT);
    assert.equal(riot.length, 1);

    // Team mode remaps (0x10, 0x12)
    const tw = new WorldState(null, { teamPlay: true, gameVariant: { teams: true, scoreToWin: 50 } });
    const tk = tw.spawnPlayer(0, "TK", 0);
    const tv = tw.spawnPlayer(1, "TV", 1);
    for (let k = 1; k <= 5; k++) {
      tw.applyDamage(tv, 999, { attackerIndex: tk.playerIndex, cause: "bullet", instantKill: true });
      tw.respawnPlayer(tv);
    }
    const thuds = tw.drainEvents().filter((e) => e.type === "hud_event");
    assert.ok(thuds.some((e) => e.eventId === HUD_EVENT_DOUBLE_KILL_TEAM));
    assert.ok(thuds.some((e) => e.eventId === HUD_EVENT_KILLING_SPREE_TEAM));
  });

  it("enforces sv_tk_ban = 4 with 90-tick grace and emits player_betrayal_banned (0x06)", () => {
    const world = new WorldState(null, {
      teamPlay: true,
      gameVariant: { teams: true, friendlyFire: 1 },
      svTkBan: 4,
      svTkGraceTicks: 90,
    });
    const tk = world.spawnPlayer(0, "TK", 0);
    const mate = world.spawnPlayer(1, "Mate", 0);

    // First betrayal counts
    world.applyDamage(mate, 999, { attackerIndex: tk.playerIndex, cause: "bullet", instantKill: true });
    assert.equal(tk.betrayals, 1);

    // Second betrayal within 90 ticks is ignored by grace
    world.respawnPlayer(mate);
    world.applyDamage(mate, 999, { attackerIndex: tk.playerIndex, cause: "bullet", instantKill: true });
    assert.equal(tk.betrayals, 1);

    // Advance past 90 ticks for betrayals 2, 3, 4
    for (let i = 0; i < 3; i++) {
      for (let t = 0; t < 95; t++) world.tick();
      world.respawnPlayer(mate);
      world.applyDamage(mate, 999, { attackerIndex: tk.playerIndex, cause: "bullet", instantKill: true });
    }
    assert.equal(tk.betrayals, 4);
    const bans = world.drainEvents().filter((e) => e.type === "player_betrayal_banned");
    assert.equal(bans.length, 1);
    assert.equal(bans[0].reasonCode, 0x06);
  });

  it("validates FUN_0046ae90 team switch (forceEvenTeams + >20% trailing exception + suicide)", () => {
    const world = new WorldState(null, {
      teamPlay: true,
      gameVariant: { teams: true, forceEvenTeams: true, scoreToWin: 50 },
    });
    const p0 = world.spawnPlayer(0, "P0", 0);
    world.spawnPlayer(1, "P1", 1);
    // Switching p0 to team 1 would make 0 vs 2 (blocked when scores even)
    assert.equal(world.switchPlayerTeam(p0.playerIndex, 1), false);

    // Team 1 trailing by > 20% allows switch (other=10, target=7 -> deficit=3 > 2.0)
    world.teamScores[0] = 10;
    world.teamScores[1] = 7;
    assert.equal(world.switchPlayerTeam(p0.playerIndex, 1), true);
    assert.equal(p0.team, 1);
    assert.equal(p0.dead, true); // suicide on switch
    const evs = world.drainEvents().filter((e) => e.type === "team_changed");
    assert.equal(evs.length, 1);
    assert.equal(evs[0].newTeam, 1);
  });
});

describe("Phase 11B: gametypes, Race (0x14) & match-state machine (0x16/0x17)", () => {
  it("enforces CTF 511-tick drop reset and Oddball 1200-tick drop reset", () => {
    const ctf = new WorldState(null, {
      gametype: "ctf",
      teamPlay: true,
      equipment: makeEquipmentData([], [
        { index: 0, x: 0, y: 0, z: 0, facing: 0, type: 0, channel: 0 },
        { index: 1, x: 10, y: 0, z: 0, facing: 0, type: 0, channel: 1 },
      ]),
    });
    const p = ctf.spawnPlayer(0, "Runner", 0);
    const blueFlag = ctf.ctfFlags.get(1)!;
    blueFlag.carrierPlayerIndex = p.playerIndex;
    blueFlag.atHome = false;
    ctf.applyDamage(p, 999, { cause: "generic", instantKill: true });
    assert.equal(blueFlag.dropResetTicks, CTF_FLAG_AUTO_RESET_TICKS);
    assert.equal(CTF_FLAG_AUTO_RESET_TICKS, 511);

    const ob = new WorldState(null, {
      gametype: "oddball",
      equipment: makeEquipmentData([], [{ index: 0, x: 0, y: 0, z: 0, facing: 0, type: 1, channel: 0 }]),
    });
    const po = ob.spawnPlayer(0, "Holder", 0);
    po.holdingSkull = true;
    ob.oddball.carrierPlayerIndex = po.playerIndex;
    ob.applyDamage(po, 999, { cause: "generic", instantKill: true });
    assert.equal(ob.oddball.dropResetTicks, ODDBALL_DROP_RESET_TICKS);
    assert.equal(ODDBALL_DROP_RESET_TICKS, 1200);
  });

  it("enforces KOTH 150-tick scoring, contested state 4, and 1800-tick moving hill", () => {
    const koth = new WorldState(null, {
      gametype: "koth",
      equipment: makeEquipmentData([], [
        { index: 0, x: 0, y: 0, z: 0, facing: 0, type: 2, channel: 0 },
        { index: 1, x: 20, y: 0, z: 0, facing: 0, type: 2, channel: 1 },
      ]),
      gameVariant: { koth: { movingHill: true }, scoreToWin: 50 },
    });
    assert.equal(koth.koth.hillMoveIntervalTicks, KOTH_MOVING_HILL_INTERVAL_TICKS);
    assert.equal(KOTH_MOVING_HILL_INTERVAL_TICKS, 1800);

    const p0 = koth.spawnPlayer(0, "P0", 0);
    p0.position = { x: 0, y: 0, z: 0 };
    for (let t = 0; t < KOTH_SCORE_INTERVAL_TICKS; t++) koth.tick();
    assert.equal(p0.score, 1);

    // Contested hill with 2 players
    const p1 = koth.spawnPlayer(1, "P1", 1);
    p1.position = { x: 0.5, y: 0, z: 0 };
    koth.tick();
    assert.equal(koth.koth.contested, true);
    assert.equal(koth.koth.hillState, KOTH_CONTESTED_STATE);

    // Advance to 1800 ticks -> hill moves
    for (let t = KOTH_SCORE_INTERVAL_TICKS + 1; t < KOTH_MOVING_HILL_INTERVAL_TICKS; t++) koth.tick();
    assert.equal(koth.koth.activeHillIndex, 1);
  });

  it("handles Race checkpoints (2.5 vehicle / 1.5 horiz + 0.6 Z foot), laps, and 0x14 round-trip", () => {
    const race = new WorldState(null, {
      gametype: "race",
      raceCheckpoints: [
        { x: 10, y: 0, z: 0 },
        { x: 20, y: 0, z: 0 },
      ],
      gameVariant: { scoreToWin: 5 },
    });
    const p = race.spawnPlayer(0, "Racer", 0);
    // On foot: too far in Z (0.8 > 0.6) -> miss
    p.position = { x: 10, y: 0, z: 0.8 };
    p.floorZ = 0.8;
    race.tick();
    assert.equal(p.raceNextCheckpoint, 0);
    // On foot: within 1.5 horiz and 0.6 Z -> hit
    p.position = { x: 11.4, y: 0, z: 0.5 };
    p.floorZ = 0.5;
    race.tick();
    assert.equal(p.raceNextCheckpoint, 1);
    // Complete lap
    p.position = { x: 20, y: 0, z: 0 };
    p.floorZ = 0;
    race.tick();
    assert.equal(p.raceLap, 1);
    assert.ok(p.raceBestLapTicks > 0);

    // 0x14 Race scoreboard encode/decode round-trip
    const encoded = encodeRaceScoreboard14({
      laps: race.race.laps,
      bestLapTicks: race.race.bestLapTicks,
      checkpoints: race.race.checkpointIndices,
      field3: 7,
      field4: 9,
    });
    const decoded = decodeRaceScoreboard14(encoded);
    assert.ok(decoded);
    assert.equal(decoded.laps[0], 1);
    assert.equal(decoded.bestLapTicks[0], p.raceBestLapTicks);
    assert.equal(decoded.field3, 7);
    assert.equal(decoded.field4, 9);
  });

  it("drives match-state machine 0 -> 1 (210t) -> 2 (150t) -> 3, sv_map_reset (0x17), and 0x16/0x17/0x1a round-trips", () => {
    const world = new WorldState(null, { gameVariant: { scoreToWin: 1 } });
    const p = world.spawnPlayer(0, "Champ", 0);
    assert.equal(world.matchState, MATCH_STATE_ACTIVE);

    // Reach scoreToWin -> State 1
    p.score = 1;
    world.tick();
    assert.equal(world.matchState, MATCH_STATE_GAME_OVER);
    // sv_map_reset invalid outside State 0
    assert.equal(world.resetMatch(), false);

    // 210 ticks -> State 2
    for (let i = 0; i < MATCH_GAME_OVER_TICKS; i++) world.tick();
    assert.equal(world.matchState, MATCH_STATE_PGCR);

    // 150 ticks -> State 3
    for (let i = 0; i < MATCH_PGCR_TICKS; i++) world.tick();
    assert.equal(world.matchState, MATCH_STATE_POST_PGCR);

    const states = world
      .drainEvents()
      .filter((e) => e.type === "match_state_changed")
      .map((e) => e.state);
    assert.deepEqual(states, [1, 2, 3]);

    // Codec round-trips
    assert.equal(decodeGameEngineState16(encodeGameEngineState16(2)), 2);
    assert.equal(decodeMapReset17(encodeMapReset17(true)), true);
    assert.deepEqual(decodePlayerTeamChange1a(encodePlayerTeamChange1a({ playerIndex: 3, team: 1 })), {
      playerIndex: 3,
      team: 1,
    });
  });
});

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_COMBAT_CONFIG,
  NETGAME_FLAG_CTF_FLAG,
  NETGAME_FLAG_KING_HILL,
  NETGAME_FLAG_ODDBALL,
  type MapEquipmentData,
} from "../src/game/bsp.js";
import {
  HUD_EVENT_CTF,
  HUD_EVENT_KOTH_ODDBALL,
  MSG_CTF_SCOREBOARD,
  MSG_HUD_ITEM_PICKUP,
  MSG_KOTH_SCOREBOARD,
  MSG_ODDBALL_SCOREBOARD,
  MSG_PLAYER_STATS,
  MSG_SLAYER_SCOREBOARD,
  decodeCtfScoreboard11,
  decodeHudGameEvent18,
  decodeHudItemPickup06,
  decodeKothScoreboard13,
  decodeOddballScoreboard12,
  decodePlayerStats15,
  decodeSlayerScoreboard10,
  encodeCtfScoreboard11,
  encodeHudGameEvent18,
  encodeHudItemPickup06,
  encodeKothScoreboard13,
  encodeOddballScoreboard12,
  encodePlayerStats15,
  encodeSlayerScoreboard10,
} from "../src/game/messages.js";
import {
  KOTH_SCORE_TICKS_PER_SECOND,
  ODDBALL_SCORE_INTERVAL_TICKS,
  OVERSHIELD_CHARGE_TICKS,
  OVERSHIELD_MAX_VITALITY,
  WorldState,
} from "../src/game/world.js";
import { parseBitstreamHeader } from "../src/net/bitstream.js";

function assertClose(actual: number, expected: number, eps = 1e-4): void {
  assert.ok(
    Math.abs(actual - expected) <= eps,
    `Expected ${actual} to be within ${eps} of ${expected}`,
  );
}

function makeEquipmentData(overrides: Partial<MapEquipmentData> = {}): MapEquipmentData {
  return {
    maxFragGrenades: 4,
    maxPlasmaGrenades: 4,
    collections: new Map(),
    spawns: [
      {
        index: 0,
        flags: 0,
        type0: 12,
        type1: 0,
        type2: 0,
        type3: 0,
        teamIndex: 0,
        spawnTimeSeconds: 1,
        effectiveSpawnTimeSeconds: 1,
        position: { x: 10, y: 10, z: 0 },
        facing: 0,
        itmcDatum: 0xe61b04a7,
        collection: {
          datum: 0xe61b04a7,
          tagIndex: 1339,
          name: "powerups\\powerup super shield",
          spawnTimeSeconds: 1,
          permutations: [
            {
              weight: 100,
              itemClass: "eqip",
              itemDatum: 0xe61b04a7,
              itemName: "powerups\\over shield",
              kind: "overshield",
            },
          ],
        },
      },
    ],
    gametypeFlags: [
      { index: 0, x: 0, y: 0, z: 0, facing: 0, type: NETGAME_FLAG_CTF_FLAG, channel: 0, label: "red" },
      { index: 1, x: 20, y: 0, z: 0, facing: 0, type: NETGAME_FLAG_CTF_FLAG, channel: 1, label: "blue" },
      { index: 2, x: 5, y: 5, z: 0, facing: 0, type: NETGAME_FLAG_ODDBALL, channel: 0, label: "skull" },
      { index: 3, x: 15, y: 15, z: 0, facing: 0, type: NETGAME_FLAG_KING_HILL, channel: 0, label: "hill" },
    ],
    ...overrides,
  };
}

describe("Pickup & Gametype Bitstream Codecs (0x06, 0x10-0x13, 0x15, 0x18)", () => {
  it("0x06 (HUD item/pickup notification) round-trips 3 fields", () => {
    const pkt = encodeHudItemPickup06({
      definitionIndex: 0xe61b04a7,
      countSmall: 2,
      paramMedium: 0x1234,
    });
    const hdr = parseBitstreamHeader(pkt);
    assert.ok(hdr);
    assert.equal(hdr.messageType, MSG_HUD_ITEM_PICKUP);

    const dec = decodeHudItemPickup06(pkt);
    assert.ok(dec);
    assert.equal(dec.definitionIndex, 0xe61b04a7);
    assert.equal(dec.countSmall, 2);
    assert.equal(dec.paramMedium, 0x1234);
  });

  it("0x10 (Slayer scoreboard) round-trips 2 x 16 u32 arrays", () => {
    const a = Array.from({ length: 16 }, (_, i) => i * 2);
    const b = Array.from({ length: 16 }, (_, i) => i * 3);
    const pkt = encodeSlayerScoreboard10(a, b);
    const hdr = parseBitstreamHeader(pkt);
    assert.ok(hdr);
    assert.equal(hdr.messageType, MSG_SLAYER_SCOREBOARD);

    const dec = decodeSlayerScoreboard10(pkt);
    assert.ok(dec);
    assert.deepEqual(dec.scoresA, a);
    assert.deepEqual(dec.scoresB, b);
  });

  it("0x11 (CTF scoreboard) round-trips 2 x u32 teamScores + u8 flagState", () => {
    const pkt = encodeCtfScoreboard11({ teamScores: [3, 5], flagState: 2 });
    const hdr = parseBitstreamHeader(pkt);
    assert.ok(hdr);
    assert.equal(hdr.messageType, MSG_CTF_SCOREBOARD);

    const dec = decodeCtfScoreboard11(pkt);
    assert.ok(dec);
    assert.deepEqual(dec.teamScores, [3, 5]);
    assert.equal(dec.flagState, 2);
  });

  it("0x12 (Oddball scoreboard) round-trips 3 x 16 u32 arrays", () => {
    const sA = Array.from({ length: 16 }, (_, i) => i + 1);
    const sB = Array.from({ length: 16 }, (_, i) => i + 10);
    const sC = Array.from({ length: 16 }, (_, i) => i + 20);
    const pkt = encodeOddballScoreboard12({ scoresA: sA, scoresB: sB, scoresC: sC });
    const hdr = parseBitstreamHeader(pkt);
    assert.ok(hdr);
    assert.equal(hdr.messageType, MSG_ODDBALL_SCOREBOARD);

    const dec = decodeOddballScoreboard12(pkt);
    assert.ok(dec);
    assert.deepEqual(dec.scoresA, sA);
    assert.deepEqual(dec.scoresB, sB);
    assert.deepEqual(dec.scoresC, sC);
  });

  it("0x13 (KOTH scoreboard) round-trips 16 x u32 scores + u32 hillState", () => {
    const scores = Array.from({ length: 16 }, (_, i) => i * 5);
    const pkt = encodeKothScoreboard13({ scores, hillState: 1 });
    const hdr = parseBitstreamHeader(pkt);
    assert.ok(hdr);
    assert.equal(hdr.messageType, MSG_KOTH_SCOREBOARD);

    const dec = decodeKothScoreboard13(pkt);
    assert.ok(dec);
    assert.deepEqual(dec.scores, scores);
    assert.equal(dec.hillState, 1);
  });

  it("0x15 (H_PSTAT) encodes field[16] speed multiplier accurately", () => {
    for (const mult of [0.75, 0.9, 1.0, 1.25, 1.5]) {
      const pkt = encodePlayerStats15({
        playerIndex: 3,
        stats14: new Array<number>(14).fill(0),
        realVal: mult,
      });
      const hdr = parseBitstreamHeader(pkt);
      assert.ok(hdr);
      assert.equal(hdr.messageType, MSG_PLAYER_STATS);

      const dec = decodePlayerStats15(pkt);
      assert.ok(dec);
      assert.equal(dec.playerIndex, 3);
      assertClose(dec.realVal ?? 0, mult);
    }
  });

  it("0x18 supports gametype HUD event codes 0x2d (CTF) and 0x26 (KOTH/Oddball)", () => {
    const ctfPkt = encodeHudGameEvent18({
      playerIndex: 1,
      eventId: HUD_EVENT_CTF,
      targetHandle: 2,
    });
    const ctfDec = decodeHudGameEvent18(ctfPkt);
    assert.ok(ctfDec);
    assert.equal(ctfDec.eventId, 0x2d);
    assert.equal(ctfDec.targetHandle, 2);

    const koPkt = encodeHudGameEvent18({
      playerIndex: 2,
      eventId: HUD_EVENT_KOTH_ODDBALL,
      targetHandle: 7,
    });
    const koDec = decodeHudGameEvent18(koPkt);
    assert.ok(koDec);
    assert.equal(koDec.eventId, 0x26);
    assert.equal(koDec.targetHandle, 7);
  });
});

describe("WorldState Pickup, Powerup, Speed Multiplier & Gametype Events", () => {
  it("emits item_picked_up, vitality (3.0 -> decay), and item_spawned on respawn", () => {
    const world = new WorldState(null, {
      equipment: makeEquipmentData(),
      combatConfig: DEFAULT_COMBAT_CONFIG,
    });
    const p = world.spawnPlayer(0, "Alpha", 0);
    p.position = { x: 10, y: 10, z: 0 };
    p.floorZ = 0;

    // Pick up overshield
    world.tick();
    let events = world.drainEvents();
    const picked = events.find((e) => e.type === "item_picked_up");
    assert.ok(picked && picked.type === "item_picked_up");
    assert.equal(picked.itemClass, "eqip");
    assert.equal(picked.isSwap, false);

    const vitPickup = events.find((e) => e.type === "vitality");
    assert.ok(vitPickup && vitPickup.type === "vitality");
    assert.ok((vitPickup.damageFlags & 0x10) !== 0, "Expected overshield charging flag on pickup");
    assertClose(vitPickup.shieldVitality, 1.0);

    // Move away so it doesn't immediately re-pickup on respawn, then wait for respawn & decay
    p.position = { x: 50, y: 50, z: 0 };
    let sawSpawn = false;
    let sawDecay = false;
    for (let i = 0; i < OVERSHIELD_CHARGE_TICKS + 5; i++) {
      world.tick();
      for (const e of world.drainEvents()) {
        if (e.type === "item_spawned") sawSpawn = true;
        if (e.type === "vitality" && e.shieldVitality < OVERSHIELD_MAX_VITALITY) {
          sawDecay = true;
        }
      }
    }
    assert.ok(sawSpawn, "Expected item_spawned after respawn timer");
    assert.ok(sawDecay, "Expected vitality decay update after overshield charge window");
  });

  it("emits speed_multiplier_changed for Slayer handicap and Oddball carrier speeds", () => {
    const world = new WorldState(null, {
      gametype: "slayer",
      slayerHandicapEnabled: true,
    });
    const killer = world.spawnPlayer(0, "Killer", 0);
    const victim = world.spawnPlayer(1, "Victim", 1);

    world.applySlayerHandicap(killer, victim);
    let events = world.drainEvents();
    const killerSpeed = events.find(
      (e) => e.type === "speed_multiplier_changed" && e.playerIndex === killer.playerIndex,
    );
    const victimSpeed = events.find(
      (e) => e.type === "speed_multiplier_changed" && e.playerIndex === victim.playerIndex,
    );
    assert.ok(!killerSpeed); // 1.0 -> max(1.0, 0.85) stays 1.0
    assert.ok(victimSpeed && victimSpeed.type === "speed_multiplier_changed");
    assertClose(victimSpeed.speedMultiplier, 1.1);

    // Oddball fast / slow
    const obWorld = new WorldState(null, {
      gametype: "oddball",
      oddballSpeedMode: "fast",
      equipment: makeEquipmentData(),
    });
    const carrier = obWorld.spawnPlayer(0, "Carrier", 0);
    carrier.position = { x: 5, y: 5, z: 0 };
    carrier.floorZ = 0;
    obWorld.tick();
    events = obWorld.drainEvents();
    const fastEv = events.find((e) => e.type === "speed_multiplier_changed");
    assert.ok(fastEv && fastEv.type === "speed_multiplier_changed");
    assertClose(fastEv.speedMultiplier, 1.25);

    obWorld.oddballSpeedMode = "slow";
    obWorld.tick();
    events = obWorld.drainEvents();
    const slowEv = events.find((e) => e.type === "speed_multiplier_changed");
    assert.ok(slowEv && slowEv.type === "speed_multiplier_changed");
    assertClose(slowEv.speedMultiplier, 0.75);
  });

  it("emits gametype_event and scoreboard_updated for Oddball, CTF, and KOTH", () => {
    // Oddball
    const obWorld = new WorldState(null, {
      gametype: "oddball",
      equipment: makeEquipmentData(),
    });
    const obP = obWorld.spawnPlayer(0, "Holder", 0);
    obP.position = { x: 5, y: 5, z: 0 };
    obP.floorZ = 0;
    let obSawScore = false;
    for (let i = 0; i < ODDBALL_SCORE_INTERVAL_TICKS; i++) {
      obWorld.tick();
      for (const e of obWorld.drainEvents()) {
        if (e.type === "gametype_event" && e.gametype === "oddball" && e.eventCode === 0x26) {
          obSawScore = true;
        }
      }
    }
    assert.ok(obSawScore, "Expected Oddball gametype_event 0x26");

    // CTF
    const ctfWorld = new WorldState(null, {
      gametype: "ctf",
      equipment: makeEquipmentData(),
    });
    const ctfP = ctfWorld.spawnPlayer(0, "Runner", 0);
    ctfP.position = { x: 20, y: 0, z: 0 }; // Blue flag
    ctfP.floorZ = 0;
    ctfWorld.tick();
    let events = ctfWorld.drainEvents();
    assert.ok(events.some((e) => e.type === "gametype_event" && e.gametype === "ctf" && e.eventCode === 0x2d));

    ctfP.position = { x: 0, y: 0, z: 0 }; // Red home
    ctfWorld.tick();
    events = ctfWorld.drainEvents();
    assert.ok(events.some((e) => e.type === "scoreboard_updated" && e.gametype === "ctf" && e.teamScores[0] === 1));

    // KOTH
    const kothWorld = new WorldState(null, {
      gametype: "koth",
      equipment: makeEquipmentData(),
    });
    const kothP = kothWorld.spawnPlayer(0, "King", 0);
    kothP.position = { x: 15, y: 15, z: 0 };
    kothP.floorZ = 0;
    let kothSawScore = false;
    for (let i = 0; i < KOTH_SCORE_TICKS_PER_SECOND; i++) {
      kothWorld.tick();
      for (const e of kothWorld.drainEvents()) {
        if (e.type === "scoreboard_updated" && e.gametype === "koth") {
          kothSawScore = true;
        }
      }
    }
    assert.ok(kothSawScore, "Expected KOTH scoreboard_updated");
  });
});

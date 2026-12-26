import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CONTROL_FLAG_EXCHANGE_WEAPON,
  CONTROL_FLAG_PRIMARY_TRIGGER,
} from "../src/net/codecs.js";
import { parseBitstreamHeader } from "../src/net/bitstream.js";
import {
  ACTION_EVENT_WEAPON_SWAP,
  MSG_ITEM_CREATE,
  MSG_OBJECT_WEAPON_UPDATE,
  MSG_PLAYER_ACTION_EVENT,
  MSG_UNIT_ACTIVE_WEAPON,
  MSG_WEAPON_CREATE,
  decodeItemCreate1f,
  decodeObjectWeaponUpdate03,
  decodePlayerActionEvent0a,
  decodeUnitActiveWeapon1b,
  decodeWeaponCreate20,
  encodeItemCreate1f,
  encodeObjectWeaponUpdate03,
  encodePlayerActionEvent0a,
  encodeUnitActiveWeapon1b,
  encodeWeaponCreate20,
} from "../src/game/messages.js";
import { WorldState } from "../src/game/world.js";

describe("Combat Bitstream Codecs (0x03, 0x0a, 0x1b, 0x1f, 0x20)", () => {
  it("0x03 (headered weapon/item update) round-trips H_OBJ + 5 fields", () => {
    const pkt = encodeObjectWeaponUpdate03({
      objectIndex: 33,
      headerField1: 7,
      headerField2: 9,
      headerFlag: true,
      position: { x: 10.5, y: -20.25, z: 3.0 },
      velocity: { x: 1.5, y: -2.5, z: 0.25 },
      field2: 0x1234,
      field3: 0x5678,
      field4: 0x2a,
    });
    const hdr = parseBitstreamHeader(pkt);
    assert.ok(hdr);
    assert.equal(hdr.messageType, MSG_OBJECT_WEAPON_UPDATE);
    assert.equal(hdr.headerFlag, 0);

    const decoded = decodeObjectWeaponUpdate03(pkt);
    assert.ok(decoded);
    assert.equal(decoded.objectIndex, 33);
    assert.equal(decoded.headerField1, 7);
    assert.equal(decoded.headerField2, 9);
    assert.equal(decoded.headerFlag, true);
    assert.ok(Math.abs(decoded.position.x - 10.5) < 1e-5);
    assert.ok(Math.abs(decoded.position.y - -20.25) < 1e-5);
    assert.ok(Math.abs(decoded.position.z - 3.0) < 1e-5);
    assert.ok(decoded.velocity);
    assert.ok(Math.abs(decoded.velocity.x - 1.5) < 0.01);
    assert.ok(Math.abs(decoded.velocity.y - -2.5) < 0.01);
    assert.ok(Math.abs(decoded.velocity.z - 0.25) < 0.01);
    assert.equal(decoded.field2, 0x1234);
    assert.equal(decoded.field3, 0x5678);
    assert.equal(decoded.field4, 0x2a);
  });

  it("0x0a (player action event) round-trips all 6 fields (87 body bits -> 14 bytes)", () => {
    const pkt = encodePlayerActionEvent0a({
      playerIndex: 3,
      subParam: 0xdeadbeef,
      targetObjectIndex: 77,
      actionType: ACTION_EVENT_WEAPON_SWAP,
      seatOrParam: 1,
      secondaryObjectIndex: 88,
    });
    // 12 (frame hdr) + 7 (msg hdr) + 87 (body) = 106 bits -> ceil(106/8) = 14 bytes
    assert.equal(pkt.length, 14);
    const hdr = parseBitstreamHeader(pkt);
    assert.ok(hdr);
    assert.equal(hdr.messageType, MSG_PLAYER_ACTION_EVENT);
    assert.equal(hdr.headerFlag, 0);

    const decoded = decodePlayerActionEvent0a(pkt);
    assert.ok(decoded);
    assert.equal(decoded.playerIndex, 3);
    assert.equal(decoded.subParam, 0xdeadbeef);
    assert.equal(decoded.targetObjectIndex, 77);
    assert.equal(decoded.actionType, ACTION_EVENT_WEAPON_SWAP);
    assert.equal(decoded.seatOrParam, 1);
    assert.equal(decoded.secondaryObjectIndex, 88);
  });

  it("0x1b (unit active weapon) round-trips all 3 fields (19 body bits -> 5 bytes)", () => {
    const pkt = encodeUnitActiveWeapon1b({
      unitObjectIndex: 12,
      weaponObjectIndex: 45,
      flag: true,
    });
    // 12 (frame hdr) + 7 (msg hdr) + 19 (body) = 38 bits -> ceil(38/8) = 5 bytes
    assert.equal(pkt.length, 5);
    const hdr = parseBitstreamHeader(pkt);
    assert.ok(hdr);
    assert.equal(hdr.messageType, MSG_UNIT_ACTIVE_WEAPON);
    assert.equal(hdr.headerFlag, 0);

    const decoded = decodeUnitActiveWeapon1b(pkt);
    assert.ok(decoded);
    assert.equal(decoded.unitObjectIndex, 12);
    assert.equal(decoded.weaponObjectIndex, 45);
    assert.equal(decoded.flag, true);
  });

  it("0x1f (item/equipment create) round-trips all 12 fields", () => {
    const pkt = encodeItemCreate1f({
      definitionIndex: 0xe7aa0636,
      objectIndex: 19,
      field2: 4,
      playerIndex: 2,
      parentObjectIndex: 11,
      field5: 0x11223344,
      facing: { x: 1, y: 0, z: 0 },
      up: { x: 0, y: 0, z: 1 },
      field8: 0x55,
      position: { x: 1.5, y: 2.5, z: 3.5 },
      velocity: { x: 0.3, y: -0.2, z: 0.1 },
      angularVelocity: { x: 1.0, y: -2.0, z: 0.5 },
    });
    const hdr = parseBitstreamHeader(pkt);
    assert.ok(hdr);
    assert.equal(hdr.messageType, MSG_ITEM_CREATE);
    assert.equal(hdr.headerFlag, 0);

    const decoded = decodeItemCreate1f(pkt);
    assert.ok(decoded);
    assert.equal(decoded.definitionIndex, 0xe7aa0636);
    assert.equal(decoded.objectIndex, 19);
    assert.equal(decoded.field2, 4);
    assert.equal(decoded.playerIndex, 2);
    assert.equal(decoded.parentObjectIndex, 11);
    assert.equal(decoded.field5, 0x11223344);
    assert.equal(decoded.field8, 0x55);
    assert.ok(Math.abs(decoded.position.x - 1.5) < 1e-5);
    assert.ok(Math.abs(decoded.position.y - 2.5) < 1e-5);
    assert.ok(Math.abs(decoded.position.z - 3.5) < 1e-5);
    assert.ok(decoded.velocity);
    assert.ok(Math.abs(decoded.velocity.x - 0.3) < 0.01);
    assert.ok(decoded.angularVelocity);
    assert.ok(Math.abs(decoded.angularVelocity.x - 1.0) < 0.01);
    assert.ok(Math.abs(decoded.angularVelocity.y - -2.0) < 0.01);
    assert.ok(Math.abs(decoded.angularVelocity.z - 0.5) < 0.01);
  });

  it("0x1f encodes free-flight grenade with zero angularVelocity preset (1b) and NONE parent", () => {
    const pkt = encodeItemCreate1f({
      definitionIndex: 0xe7aa0636,
      objectIndex: 120,
      playerIndex: 1,
      parentObjectIndex: 0,
      position: { x: 98.5, y: -157.5, z: 2.3 },
      velocity: { x: 0.33, y: 0.0, z: 0.05 },
      angularVelocity: { x: 0, y: 0, z: 0 },
    });
    const decoded = decodeItemCreate1f(pkt);
    assert.ok(decoded);
    assert.equal(decoded.definitionIndex, 0xe7aa0636);
    assert.equal(decoded.objectIndex, 120);
    assert.equal(decoded.parentObjectIndex, 0);
    assert.deepEqual(decoded.angularVelocity, { x: 0, y: 0, z: 0 });
    assert.ok(Math.abs(decoded.position.x - 98.5) < 1e-4);
    assert.ok(Math.abs(decoded.velocity!.x - 0.33) < 0.01);
  });

  it("0x20 (weapon create) round-trips all 16 fields", () => {
    const pkt = encodeWeaponCreate20({
      definitionIndex: 0xe34d01d9,
      objectIndex: 55,
      field2: 2,
      playerIndex: 1,
      parentObjectIndex: 10,
      field5: 0x01020304,
      facing: { x: 0, y: 1, z: 0 },
      up: { x: 0, y: 0, z: 1 },
      field8: 0x0a,
      position: { x: 98.5, y: -157.5, z: 1.75 },
      velocity: { x: 0, y: 0, z: 0 },
      roundsLoaded: 12,
      roundsReserve: 48,
      field13: 21,
      field14: 0x0011,
      field15: 0x0022,
    });
    const hdr = parseBitstreamHeader(pkt);
    assert.ok(hdr);
    assert.equal(hdr.messageType, MSG_WEAPON_CREATE);
    assert.equal(hdr.headerFlag, 0);

    const decoded = decodeWeaponCreate20(pkt);
    assert.ok(decoded);
    assert.equal(decoded.definitionIndex, 0xe34d01d9);
    assert.equal(decoded.objectIndex, 55);
    assert.equal(decoded.field2, 2);
    assert.equal(decoded.playerIndex, 1);
    assert.equal(decoded.parentObjectIndex, 10);
    assert.equal(decoded.field5, 0x01020304);
    assert.equal(decoded.field8, 0x0a);
    assert.ok(Math.abs(decoded.position.x - 98.5) < 1e-5);
    assert.ok(Math.abs(decoded.position.y - -157.5) < 1e-5);
    assert.ok(Math.abs(decoded.position.z - 1.75) < 1e-5);
    assert.deepEqual(decoded.velocity, { x: 0, y: 0, z: 0 });
    assert.equal(decoded.roundsLoaded, 12);
    assert.equal(decoded.roundsReserve, 48);
    assert.equal(decoded.field13, 21);
    assert.equal(decoded.field14, 0x0011);
    assert.equal(decoded.field15, 0x0022);
  });
});

describe("WorldState Combat Lifecycle Events & Attacker Attribution", () => {
  it("weapon swap emits weapon_swapped with valid allocated weapon objectIndex", () => {
    const world = new WorldState(null);
    const p = world.spawnPlayer(0, "Chief", 0);
    assert.ok(p.weapons.length >= 2);
    const w0 = p.weapons[0].objectIndex;
    const w1 = p.weapons[1].objectIndex;
    assert.ok(w0 > 0 && w1 > 0 && w0 !== w1);

    p.prevControlFlags = 0;
    p.controlFlags = CONTROL_FLAG_EXCHANGE_WEAPON;
    world.stepPlayer(0);

    const events = world.drainEvents();
    const swap = events.find((e) => e.type === "weapon_swapped");
    assert.ok(swap && swap.type === "weapon_swapped");
    assert.equal(swap.playerIndex, 0);
    assert.equal(swap.activeSlot, 1);
    assert.equal(swap.weaponObjectId, w1);
    assert.equal(swap.replacedWeaponObjectId, w0);
  });

  it("back-smack melee emits melee_attack and died with attackerId and kill/death stats", () => {
    const world = new WorldState(null);
    const attacker = world.spawnPlayer(0, "Attacker", 0);
    const victim = world.spawnPlayer(1, "Victim", 1);

    attacker.position = { x: 0, y: 0, z: 0 };
    attacker.floorZ = 0;
    attacker.yaw = 0;
    attacker.pitch = 0;

    victim.position = { x: 0.5, y: 0, z: 0 };
    victim.floorZ = 0;
    victim.yaw = 0; // facing same direction -> back-smack

    const hit = world.performMelee(attacker, attacker.weapons[0]);
    assert.equal(hit, victim);

    const events = world.drainEvents();
    const melee = events.find((e) => e.type === "melee_attack");
    assert.ok(melee && melee.type === "melee_attack");
    assert.equal(melee.victimId, victim.playerIndex);
    assert.equal(melee.isBackSmack, true);

    const died = events.find((e) => e.type === "died");
    assert.ok(died && died.type === "died");
    assert.equal(died.playerIndex, victim.playerIndex);
    assert.equal(died.attackerId, attacker.playerIndex);
    assert.equal(died.cause, "back_smack");
    assert.equal(attacker.kills, 1);
    assert.equal(victim.deaths, 1);
    assert.equal(victim.suicides, 0);
  });

  it("sniper headshot emits died with cause='headshot' and attacker attribution", () => {
    const world = new WorldState(null, {
      defaultLoadout: ["weapons\\sniper rifle\\sniper rifle"],
    });
    const attacker = world.spawnPlayer(0, "Sniper", 0);
    const victim = world.spawnPlayer(1, "Target", 1);

    attacker.position = { x: 0, y: 0, z: 0 };
    attacker.floorZ = 0;
    attacker.yaw = 0;
    attacker.pitch = 0;

    victim.position = { x: 5.0, y: 0, z: 0 };
    victim.floorZ = 0;
    victim.yaw = Math.PI;

    attacker.prevControlFlags = 0;
    attacker.controlFlags = CONTROL_FLAG_PRIMARY_TRIGGER;
    world.stepPlayerCombat(attacker);
    world.stepProjectiles();

    const events = world.drainEvents();
    const died = events.find((e) => e.type === "died");
    assert.ok(died && died.type === "died");
    assert.equal(died.attackerId, attacker.playerIndex);
    assert.equal(died.cause, "headshot");
    assert.equal(attacker.kills, 1);
    assert.equal(victim.deaths, 1);
  });

  it("frag & plasma grenade throws emit grenade_thrown and projectile_detonated; self-grenade counts as suicide", () => {
    const world = new WorldState(null);
    const p = world.spawnPlayer(0, "Bomber", 0);
    p.position = { x: 0, y: 0, z: 0 };
    p.floorZ = 0;
    p.yaw = 0;
    p.pitch = 0;

    // Throw frag grenade and force detonation near self
    p.grenadeIndex = 0;
    const frag = world.throwGrenade(p);
    assert.ok(frag);
    assert.notEqual(frag.id, p.objectIndex);
    assert.ok(frag.id >= 1 && frag.id < 511);
    let events = world.drainEvents();
    const thrown = events.find((e) => e.type === "grenade_thrown");
    assert.ok(thrown && thrown.type === "grenade_thrown");
    assert.equal(thrown.grenadeType, "frag");
    assert.equal(thrown.projectileId, frag.id);

    frag.position = { x: 0.1, y: 0, z: 0.2 };
    frag.fuseTicks = 1;
    // Lower vitality so splash is lethal
    p.shieldVitality = 0;
    p.bodyVitality = 0.2;
    world.stepProjectiles();

    events = world.drainEvents();
    const det = events.find((e) => e.type === "projectile_detonated");
    assert.ok(det && det.type === "projectile_detonated");
    assert.equal(det.projectileId, frag.id);
    assert.equal(det.grenadeType, "frag");

    const died = events.find((e) => e.type === "died");
    assert.ok(died && died.type === "died");
    assert.equal(died.cause, "grenade");
    assert.equal(p.deaths, 1);
    assert.equal(p.suicides, 1);
    assert.equal(p.kills, 0);
  });

  it("stepRespawns decrements respawnTimer and emits respawned without 0x0d input", () => {
    const world = new WorldState(null, { respawnDelayTicks: 30 });
    const p = world.spawnPlayer(0, "Respawner", 0);
    const oldObjIdx = p.objectIndex;
    world.applyDamage(p, 500, { cause: "grenade", instantKill: true });
    assert.equal(p.dead, true);
    world.drainEvents();

    const waitTicks = p.respawnTimer;
    assert.ok(waitTicks > 0);
    for (let i = 0; i < waitTicks - 1; i++) {
      world.stepRespawns();
      assert.equal(p.dead, true);
    }
    world.stepRespawns();
    assert.equal(p.dead, false);
    assert.notEqual(p.objectIndex, oldObjIdx);
    const events = world.drainEvents();
    const resp = events.find((e) => e.type === "respawned");
    assert.ok(resp && resp.type === "respawned");
    assert.equal(resp.oldObjectIndex, oldObjIdx);
    assert.equal(resp.newObjectIndex, p.objectIndex);
  });
});

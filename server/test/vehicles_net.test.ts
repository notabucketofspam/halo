import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { VehicleDef } from "../src/game/bsp.js";
import {
  MSG_LOCAL_PLAYER_VEHICLE_UPDATE,
  MSG_REMOTE_PLAYER_VEHICLE_POS,
  MSG_REMOTE_PLAYER_VEHICLE_STATE,
  MSG_UNIT_VEHICLE_ENTER_EXIT,
  MSG_VEHICLE_CREATE,
  MSG_VEHICLE_UPDATE,
  decodeLocalPlayerVehicleUpdate24,
  decodeRemotePlayerVehiclePos28,
  decodeRemotePlayerVehicleState2a,
  decodeUnitVehicleEnterExit09,
  decodeVehicleCreate1e,
  decodeVehicleUpdate05,
  encodeLocalPlayerVehicleUpdate24,
  encodeRemotePlayerVehiclePos28,
  encodeRemotePlayerVehicleState2a,
  encodeUnitVehicleEnterExit09,
  encodeVehicleCreate1e,
  encodeVehicleUpdate05,
} from "../src/game/messages.js";
import {
  CONTROL_FLAG_ACTION,
  LOCAL_PLAYER_VEHICLE_UPDATE_RATE,
  REMOTE_PLAYER_VEHICLE_UPDATE_RATE,
  VEHICLE_INCREMENTAL_RATE,
  VEHICLE_TYPE_JEEP,
  WorldState,
} from "../src/game/world.js";
import { parseBitstreamHeader } from "../src/net/bitstream.js";
import { CONTROL_FLAG_PRIMARY_TRIGGER } from "../src/net/codecs.js";

function assertClose(actual: number, expected: number, eps = 0.01): void {
  assert.ok(
    Math.abs(actual - expected) <= eps,
    `Expected ${actual} to be within ${eps} of ${expected}`,
  );
}

function makeVehicleDef(overrides: Partial<VehicleDef> = {}): VehicleDef {
  return {
    datum: 0xe3d40260,
    tagIndex: 608,
    name: "vehicles\\warthog\\mp_warthog",
    flags: 0x0cd1,
    type: VEHICLE_TYPE_JEEP,
    maxForwardSpeed: 0.275,
    maxReverseSpeed: 0.12,
    speedAcceleration: 0.0028,
    speedDeceleration: 0.011,
    maxLeftTurn: 30,
    maxRightTurn: -30,
    turnRate: 1,
    flipMin: -1,
    flipMax: 1,
    seats: [
      { flags: 0x14, label: "W-driver" },
      { flags: 0x60, label: "W-passenger" },
      { flags: 0x198, label: "W-gunner" },
    ],
    physicsDatum: 0xffffffff,
    physics: {
      datum: 1,
      tagIndex: 1,
      name: "warthog_phys",
      mass: 5000,
      gravityScale: 1,
      groundFriction: 0.23,
      groundDepth: 0.15,
      groundDampFrac: 0.05,
      groundNormalK1: 0.707107,
      groundNormalK0: 0.5,
      airFriction: 0.005,
      poweredMassPoints: [],
      massPointsCount: 15,
    },
    ...overrides,
  };
}

describe("Vehicle Bitstream Codecs (0x05, 0x09, 0x1e, 0x24, 0x28, 0x2a)", () => {
  it("0x05 (headered H_VEH vehicle physics update) round-trips all fields", () => {
    const pkt = encodeVehicleUpdate05({
      objectIndex: 42,
      headerField1: 3,
      headerField2: 9,
      headerFlag: true,
      time: 0x12345678,
      flag: true,
      position: { x: 100.5, y: -150.25, z: 2.5 },
      velocity: { x: 1.25, y: -0.5, z: 0.1 },
      angularVelocity: { x: 0.5, y: -1.0, z: 0.25 },
      forward: { x: 1, y: 0, z: 0 },
      up: { x: 0, y: 0, z: 1 },
    });
    const hdr = parseBitstreamHeader(pkt);
    assert.ok(hdr);
    assert.equal(hdr.messageType, MSG_VEHICLE_UPDATE);
    assert.equal(hdr.headerFlag, 0);

    // Assert exact H_VEH (0x005aba28) wire order:
    // integer_small (8b), integer_small (8b), object_index (9b), time (32b), boolean (1b)
    assert.equal(hdr.reader.readUint8(), 3);
    assert.equal(hdr.reader.readUint8(), 9);
    assert.equal(hdr.reader.readBits(9), 42);
    assert.equal(hdr.reader.readUint32(), 0x12345678);
    assert.equal(hdr.reader.readBoolean(), true);

    const dec = decodeVehicleUpdate05(pkt);
    assert.ok(dec);
    assert.equal(dec.objectIndex, 42);
    assert.equal(dec.headerField1, 3);
    assert.equal(dec.headerField2, 9);
    assert.equal(dec.headerFlag, true);
    assert.equal(dec.time, 0x12345678);
    assert.equal(dec.flag, true);
    assertClose(dec.position.x, 100.5, 1e-3);
    assertClose(dec.position.y, -150.25, 1e-3);
    assertClose(dec.position.z, 2.5, 1e-3);
    assert.ok(dec.velocity);
    assertClose(dec.velocity.x, 1.25);
    assertClose(dec.velocity.y, -0.5);
    assertClose(dec.velocity.z, 0.1);
    assert.ok(dec.angularVelocity);
    assertClose(dec.angularVelocity.x, 0.5);
    assertClose(dec.angularVelocity.y, -1.0);
    assertClose(dec.angularVelocity.z, 0.25);
    assert.ok(dec.forward);
    assertClose(dec.forward.x, 1, 1e-3);
    assert.ok(dec.up);
    assertClose(dec.up.z, 1, 1e-3);
  });

  it("0x09 (unit vehicle enter/exit boolean sync) round-trips 10 body bits -> 4 bytes", () => {
    const enterPkt = encodeUnitVehicleEnterExit09({ objectIndex: 17, isExiting: false });
    // 12 (frame) + 7 (msg hdr) + 10 (body) = 29 bits -> ceil(29/8) = 4 bytes
    assert.equal(enterPkt.length, 4);
    const hdr = parseBitstreamHeader(enterPkt);
    assert.ok(hdr);
    assert.equal(hdr.messageType, MSG_UNIT_VEHICLE_ENTER_EXIT);

    const decEnter = decodeUnitVehicleEnterExit09(enterPkt);
    assert.ok(decEnter);
    assert.equal(decEnter.objectIndex, 17);
    assert.equal(decEnter.isExiting, false);

    const exitPkt = encodeUnitVehicleEnterExit09({ objectIndex: 17, isExiting: true });
    const decExit = decodeUnitVehicleEnterExit09(exitPkt);
    assert.ok(decExit);
    assert.equal(decExit.objectIndex, 17);
    assert.equal(decExit.isExiting, true);
  });

  it("0x1e (vehicle/object create) round-trips all 11 fields", () => {
    const pkt = encodeVehicleCreate1e({
      definitionIndex: 0xe3d40260,
      objectIndex: 51,
      field2: 0x0042,
      playerIndex: 2,
      parentObjectIndex: 0,
      forward: { x: 0, y: 1, z: 0 },
      up: { x: 0, y: 0, z: 1 },
      angularVelocity: { x: -0.2, y: 0.3, z: 0.4 },
      field8: 0x7a,
      position: { x: 45.25, y: -85.5, z: 1.25 },
      velocity: { x: 0.0, y: 0.0, z: 0.0 },
    });
    const hdr = parseBitstreamHeader(pkt);
    assert.ok(hdr);
    assert.equal(hdr.messageType, MSG_VEHICLE_CREATE);

    const dec = decodeVehicleCreate1e(pkt);
    assert.ok(dec);
    assert.equal(dec.definitionIndex, 0xe3d40260);
    assert.equal(dec.objectIndex, 51);
    assert.equal(dec.field2, 0x0042);
    assert.equal(dec.playerIndex, 2);
    assert.equal(dec.parentObjectIndex, 0);
    assert.equal(dec.field8, 0x7a);
    assertClose(dec.position.x, 45.25, 1e-3);
    assertClose(dec.position.y, -85.5, 1e-3);
    assertClose(dec.position.z, 1.25, 1e-3);
    assert.deepEqual(dec.velocity, { x: 0, y: 0, z: 0 });
    assert.ok(dec.angularVelocity);
    assertClose(dec.angularVelocity.x, -0.2);
    assertClose(dec.angularVelocity.y, 0.3);
    assertClose(dec.angularVelocity.z, 0.4);
  });

  it("0x1e uses 1-bit preset flag for zero angularVelocity (haloce.exe FUN_004ef1a0)", () => {
    const pktZero = encodeVehicleCreate1e({
      definitionIndex: 0xe3d40260,
      objectIndex: 51,
      playerIndex: 0,
      parentObjectIndex: 0,
      forward: { x: 1, y: 0, z: 0 },
      up: { x: 0, y: 0, z: 1 },
      angularVelocity: { x: 0, y: 0, z: 0 },
      field8: 0,
      position: { x: 96.5, y: -155.0, z: 1.5 },
      velocity: { x: 0, y: 0, z: 0 },
    });
    const pktNonZero = encodeVehicleCreate1e({
      definitionIndex: 0xe3d40260,
      objectIndex: 51,
      playerIndex: 0,
      parentObjectIndex: 0,
      forward: { x: 1, y: 0, z: 0 },
      up: { x: 0, y: 0, z: 1 },
      angularVelocity: { x: 0.1, y: 0, z: 0 },
      field8: 0,
      position: { x: 96.5, y: -155.0, z: 1.5 },
      velocity: { x: 0, y: 0, z: 0 },
    });
    // Zero preset saves 48 bits (6 bytes)
    assert.equal(pktNonZero.length - pktZero.length, 6);
    const dec = decodeVehicleCreate1e(pktZero);
    assert.ok(dec);
    assert.deepEqual(dec.angularVelocity, { x: 0, y: 0, z: 0 });
    assertClose(dec.position.x, 96.5, 1e-3);
    assertClose(dec.position.y, -155.0, 1e-3);
    assertClose(dec.position.z, 1.5, 1e-3);
    assert.deepEqual(dec.velocity, { x: 0, y: 0, z: 0 });
  });

  it("0x24 (local player vehicle physics update) round-trips all 8 fields", () => {
    const pkt = encodeLocalPlayerVehicleUpdate24({
      localSeq: 19,
      updateId: 44,
      objectIndex: 55,
      position: { x: 88.0, y: -120.0, z: 3.5 },
      velocity: { x: 0.25, y: -0.15, z: 0.0 },
      angularVelocity: { x: 0.0, y: 0.0, z: 0.75 },
      forward: { x: 1, y: 0, z: 0 },
      up: { x: 0, y: 0, z: 1 },
    });
    const hdr = parseBitstreamHeader(pkt);
    assert.ok(hdr);
    assert.equal(hdr.messageType, MSG_LOCAL_PLAYER_VEHICLE_UPDATE);

    const dec = decodeLocalPlayerVehicleUpdate24(pkt);
    assert.ok(dec);
    assert.equal(dec.localSeq, 19);
    assert.equal(dec.updateId, 44);
    assert.equal(dec.objectIndex, 55);
    assertClose(dec.position.x, 88.0, 1e-3);
    assertClose(dec.position.y, -120.0, 1e-3);
    assertClose(dec.position.z, 3.5, 1e-3);
    assert.ok(dec.velocity);
    assertClose(dec.velocity.x, 0.25);
    assertClose(dec.velocity.y, -0.15);
    assert.ok(dec.angularVelocity);
    assertClose(dec.angularVelocity.z, 0.75);
  });

  it("0x28 (headered H_RPOS remote player vehicle physics update) round-trips", () => {
    const pkt = encodeRemotePlayerVehiclePos28({
      playerIndex: 4,
      updateId: 21,
      remoteSeq: 11,
      objectIndex: 60,
      position: { x: 12.0, y: 34.0, z: 5.0 },
      velocity: { x: -1.0, y: 2.0, z: 0.0 },
      angularVelocity: { x: 0.1, y: -0.1, z: 0.2 },
      forward: { x: 0, y: 1, z: 0 },
      up: { x: 0, y: 0, z: 1 },
    });
    const hdr = parseBitstreamHeader(pkt);
    assert.ok(hdr);
    assert.equal(hdr.messageType, MSG_REMOTE_PLAYER_VEHICLE_POS);

    const dec = decodeRemotePlayerVehiclePos28(pkt);
    assert.ok(dec);
    assert.equal(dec.playerIndex, 4);
    assert.equal(dec.updateId, 21);
    assert.equal(dec.remoteSeq, 11);
    assert.equal(dec.objectIndex, 60);
    assertClose(dec.position.x, 12.0, 1e-3);
    assertClose(dec.position.y, 34.0, 1e-3);
    assertClose(dec.position.z, 5.0, 1e-3);
    assert.ok(dec.velocity);
    assertClose(dec.velocity.x, -1.0);
    assertClose(dec.velocity.y, 2.0);
  });

  it("0x2a (headered H_RP vehicle-seated remote player update) round-trips", () => {
    const pkt = encodeRemotePlayerVehicleState2a({
      playerIndex: 5,
      updateId: 33,
      baselineId: 6,
      remoteSeq: 9,
      updateTickCount: 15,
      controlFlags: CONTROL_FLAG_PRIMARY_TRIGGER,
      aimNormal: { x: 1, y: 0, z: 0 },
      digitalThrottle: { forward: true, back: false, left: true, right: false },
      fixed1Bit: 1,
      weaponIndex: 2,
      grenadeIndex: 1,
      objectIndex: 62,
      position: { x: 70.0, y: -90.0, z: 2.0 },
      velocity: { x: 0.5, y: 0.25, z: -0.1 },
      angularVelocity: { x: 0.0, y: 0.5, z: -0.5 },
      forward: { x: 1, y: 0, z: 0 },
      up: { x: 0, y: 0, z: 1 },
    });
    const hdr = parseBitstreamHeader(pkt);
    assert.ok(hdr);
    assert.equal(hdr.messageType, MSG_REMOTE_PLAYER_VEHICLE_STATE);

    const dec = decodeRemotePlayerVehicleState2a(pkt);
    assert.ok(dec);
    assert.equal(dec.playerIndex, 5);
    assert.equal(dec.updateId, 33);
    assert.equal(dec.baselineId, 6);
    assert.equal(dec.remoteSeq, 9);
    assert.equal(dec.updateTickCount, 15);
    assert.equal(dec.controlFlags, CONTROL_FLAG_PRIMARY_TRIGGER);
    assert.deepEqual(dec.digitalThrottle, {
      forward: true,
      back: false,
      left: true,
      right: false,
    });
    assert.equal(dec.fixed1Bit, 1);
    assert.equal(dec.weaponIndex, 2);
    assert.equal(dec.grenadeIndex, 1);
    assert.equal(dec.objectIndex, 62);
    assertClose(dec.position.x, 70.0, 1e-3);
    assertClose(dec.position.y, -90.0, 1e-3);
    assertClose(dec.position.z, 2.0, 1e-3);
    assert.ok(dec.velocity);
    assertClose(dec.velocity.x, 0.5);
    assertClose(dec.velocity.y, 0.25);
  });
});

describe("WorldState Vehicle Lifecycle Events, Splatter Attribution & Sync Cadences", () => {
  it("exports verified 30 Hz vehicle sync cadence constants (15 / 15 / 4 ticks)", () => {
    assert.equal(LOCAL_PLAYER_VEHICLE_UPDATE_RATE, 15);
    assert.equal(REMOTE_PLAYER_VEHICLE_UPDATE_RATE, 15);
    assert.equal(VEHICLE_INCREMENTAL_RATE, 4);
  });

  it("emits vehicle_entered, vehicle_exited (with baseline reset), and vehicle_flipped events", () => {
    const world = new WorldState(null);
    const veh = world.spawnVehicle({
      typeIndex: 0,
      flags: 0,
      position: { x: 10, y: 10, z: 0 },
      rotation: { yaw: 0, pitch: 0, roll: 0 },
      def: makeVehicleDef(),
    });
    const p = world.spawnPlayer(0, "Driver", 0);
    p.position = { x: 10.5, y: 10, z: 0 };
    p.updateId = 12;

    // Enter vehicle
    p.prevControlFlags = 0;
    p.controlFlags = CONTROL_FLAG_ACTION;
    world.stepPlayer(0);
    let events = world.drainEvents();
    const entered = events.find((e) => e.type === "vehicle_entered");
    assert.ok(entered && entered.type === "vehicle_entered");
    assert.equal(entered.playerIndex, 0);
    assert.equal(entered.vehicleObjectIndex, veh.objectIndex);
    assert.equal(entered.seatIndex, 0);

    // Exit vehicle
    p.updateId = 25;
    p.prevControlFlags = 0;
    p.controlFlags = CONTROL_FLAG_ACTION;
    world.stepPlayer(0);
    events = world.drainEvents();
    const exited = events.find((e) => e.type === "vehicle_exited");
    assert.ok(exited && exited.type === "vehicle_exited");
    assert.equal(exited.playerIndex, 0);
    assert.equal(exited.vehicleObjectIndex, veh.objectIndex);
    assert.equal(exited.seatIndex, 0);
    assertClose(p.prevPosition.x, exited.exitPosition.x, 1e-5);
    assertClose(p.prevPosition.y, exited.exitPosition.y, 1e-5);
    assert.equal(p.prevUpdateId, 25);

    // Flip vehicle
    veh.up = { x: 0, y: 0, z: -1 };
    p.position = { x: 10.5, y: 10, z: 0 };
    p.prevControlFlags = 0;
    p.controlFlags = CONTROL_FLAG_ACTION;
    world.stepPlayer(0);
    events = world.drainEvents();
    const flipped = events.find((e) => e.type === "vehicle_flipped");
    assert.ok(flipped && flipped.type === "vehicle_flipped");
    assert.equal(flipped.playerIndex, 0);
    assert.equal(flipped.vehicleObjectIndex, veh.objectIndex);
    assert.equal(flipped.flipDir, 1);
  });

  it("splatter deaths emit damaged and died with attackerId = driverId and cause = 'splatter'", () => {
    const world = new WorldState(null);
    const veh = world.spawnVehicle({
      typeIndex: 0,
      flags: 0,
      position: { x: 0, y: 0, z: 0 },
      rotation: { yaw: 0, pitch: 0, roll: 0 },
      def: makeVehicleDef(),
    });
    const driver = world.spawnPlayer(0, "Driver", 0);
    const victim = world.spawnPlayer(1, "Victim", 1);

    // Seat driver
    driver.position = { x: 0, y: 0, z: 0 };
    world.handleVehicleAction(driver);
    world.drainEvents();

    // High-speed impact
    veh.throttle = 0.25;
    veh.velocity = { x: 0.25, y: 0, z: 0 };
    victim.position = { x: 0.5, y: 0, z: 0 };
    victim.floorZ = 0;

    world.stepVehicles();
    const events = world.drainEvents();
    const damaged = events.find((e) => e.type === "damaged");
    assert.ok(damaged && damaged.type === "damaged");
    assert.equal(damaged.playerIndex, victim.playerIndex);
    assert.equal(damaged.attackerId, driver.playerIndex);
    assert.equal(damaged.cause, "splatter");

    const died = events.find((e) => e.type === "died");
    assert.ok(died && died.type === "died");
    assert.equal(died.playerIndex, victim.playerIndex);
    assert.equal(died.attackerId, driver.playerIndex);
    assert.equal(died.cause, "splatter");
    assert.equal(driver.kills, 1);
    assert.equal(victim.deaths, 1);
  });
});

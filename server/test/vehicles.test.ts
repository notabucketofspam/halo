import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { parseMapVehicles, type VehicleDef } from "../src/game/bsp.js";
import {
  CONTROL_FLAG_ACTION,
  VEHICLE_FLAG_FLIPPING,
  VEHICLE_TYPE_BANSHEE,
  VEHICLE_TYPE_GHOST,
  VEHICLE_TYPE_JEEP,
  VEHICLE_TYPE_TANK,
  WorldState,
} from "../src/game/world.js";

function loadBloodgulchBuffer(): Buffer {
  const candidates = [
    path.resolve(process.cwd(), "maps", "bloodgulch.map"),
    path.resolve(process.cwd(), "..", "maps", "bloodgulch.map"),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) {
      return fs.readFileSync(c);
    }
  }
  throw new Error("Could not find maps/bloodgulch.map");
}

function assertClose(actual: number, expected: number, eps = 1e-4): void {
  assert.ok(
    Math.abs(actual - expected) <= eps,
    `Expected ${actual} to be within ${eps} of ${expected}`,
  );
}

function makeVehicleDef(overrides: Partial<VehicleDef>): VehicleDef {
  return {
    datum: 1,
    tagIndex: 1,
    name: "test_vehicle",
    flags: 0,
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
    seats: [{ flags: 0x14, label: "W-driver" }],
    physicsDatum: 0xffffffff,
    physics: {
      datum: 1,
      tagIndex: 1,
      name: "test_phys",
      mass: 5000,
      gravityScale: 1,
      groundFriction: 0.23,
      groundDepth: 0.15,
      groundDampFrac: 0.05,
      airFriction: 0.005,
      poweredMassPoints: [],
      massPoints: [],
    },
    ...overrides,
  };
}

describe("Vehicle tag parsing (bloodgulch.map)", () => {
  it("parses all 28 placements and 5 palette entries with exact vehi/phys constants", () => {
    const buf = loadBloodgulchBuffer();
    const data = parseMapVehicles(buf);

    assert.equal(data.spawns.length, 28);
    assert.equal(data.palette.length, 5);

    const names = data.palette.map((v) => v.name);
    assert.ok(names[0].includes("mp_warthog"));
    assert.ok(names[1].includes("scorpion_mp"));
    assert.ok(names[2].includes("ghost_mp"));
    assert.ok(names[3].includes("rwarthog"));
    assert.ok(names[4].includes("banshee_mp"));

    const [warthog, scorpion, ghost, , banshee] = data.palette;

    assert.equal(warthog.type, VEHICLE_TYPE_JEEP);
    assertClose(warthog.maxForwardSpeed, 0.275, 1e-5);
    assert.equal(warthog.seats.length, 3);
    assertClose(warthog.physics?.mass ?? 0, 5000, 0.1);

    assert.equal(scorpion.type, VEHICLE_TYPE_TANK);
    assertClose(scorpion.maxForwardSpeed, 0.14, 1e-5);
    assert.equal(scorpion.seats.length, 5);
    assertClose(scorpion.physics?.mass ?? 0, 20000, 0.1);

    assert.equal(ghost.type, VEHICLE_TYPE_GHOST);
    assertClose(ghost.maxForwardSpeed, 0.225, 1e-5);
    assert.equal(ghost.seats.length, 1);
    assertClose(ghost.physics?.mass ?? 0, 2000, 0.1);
    assertClose(ghost.physics?.poweredMassPoints[0]?.antigravHeight ?? 0, 0.75, 1e-4);

    assert.equal(banshee.type, VEHICLE_TYPE_BANSHEE);
    assertClose(banshee.maxForwardSpeed, 0.22, 1e-5);
    assert.equal(banshee.seats.length, 1);
    assertClose(banshee.physics?.mass ?? 0, 4000, 0.1);
  });

  it("returns empty arrays cleanly on invalid buffers", () => {
    const res = parseMapVehicles(Buffer.alloc(64));
    assert.deepEqual(res.spawns, []);
    assert.deepEqual(res.palette, []);
  });
});

describe("Vehicle runtime simulation", () => {
  it("enters and exits driver seat via CONTROL_FLAG_ACTION", () => {
    const world = new WorldState();
    const def = makeVehicleDef({
      seats: [
        { flags: 0x14, label: "W-driver" },
        { flags: 0x60, label: "W-passenger" },
      ],
    });
    const veh = world.spawnVehicle({
      index: 0,
      typeIndex: 0,
      notPlacedFlags: 0,
      position: { x: 10, y: 10, z: 0 },
      rotation: { yaw: 0, pitch: 0, roll: 0 },
      vehicleDatum: def.datum,
      def,
    });

    const p = world.spawnPlayer(0, "Chief", 0);
    p.position = { x: 10.5, y: 10, z: 0 };
    p.controlFlags = CONTROL_FLAG_ACTION;
    p.prevControlFlags = 0;

    world.stepPlayer(0);
    assert.equal(p.vehicleId, veh.id);
    assert.equal(p.seatIndex, 0);
    assert.equal(veh.occupants[0], 0);

    // Release then press action again to exit.
    p.controlFlags = 0;
    world.stepPlayer(0);
    p.controlFlags = CONTROL_FLAG_ACTION;
    world.stepPlayer(0);

    assert.equal(p.vehicleId, null);
    assert.equal(p.seatIndex, -1);
    assert.equal(veh.occupants[0], null);
    assert.ok(Math.hypot(p.position.x - veh.position.x, p.position.y - veh.position.y) > 0.5);
  });

  it("flips an inverted Warthog upright within 30 ticks", () => {
    const world = new WorldState();
    const def = makeVehicleDef({});
    const veh = world.spawnVehicle({
      index: 0,
      typeIndex: 0,
      notPlacedFlags: 0,
      position: { x: 0, y: 0, z: 0 },
      rotation: { yaw: 0, pitch: 0, roll: 0 },
      vehicleDatum: def.datum,
      def,
    });
    veh.up = { x: 0, y: 0, z: -0.9 };

    const p = world.spawnPlayer(0, "Chief", 0);
    p.position = { x: 0.5, y: 0, z: 0 };
    p.controlFlags = CONTROL_FLAG_ACTION;
    world.stepPlayer(0);

    assert.equal((veh.flags & VEHICLE_FLAG_FLIPPING) !== 0, true);
    assert.equal(p.vehicleId, null);

    for (let i = 0; i < 30; i++) {
      world.stepVehicles();
    }
    assert.ok(veh.up.z >= 0.9);
    assert.equal((veh.flags & VEHICLE_FLAG_FLIPPING) !== 0, false);
  });

  it("drives Warthog up to maxForwardSpeed and turns", () => {
    const world = new WorldState();
    const def = makeVehicleDef({});
    const veh = world.spawnVehicle({
      index: 0,
      typeIndex: 0,
      notPlacedFlags: 0,
      position: { x: 0, y: 0, z: 0 },
      rotation: { yaw: 0, pitch: 0, roll: 0 },
      vehicleDatum: def.datum,
      def,
    });
    const p = world.spawnPlayer(0, "Driver", 0);
    veh.occupants[0] = 0;
    p.vehicleId = veh.id;
    p.seatIndex = 0;
    p.digitalThrottle = { forward: true, back: false, left: true, right: false };

    for (let i = 0; i < 120; i++) {
      world.stepVehicles();
    }
    assertClose(veh.throttle, 0.275, 1e-3);
    assert.notEqual(Math.atan2(veh.forward.y, veh.forward.x), 0);
  });

  it("hovers Ghost near 0.75 wu above the floor", () => {
    const world = new WorldState();
    const def = makeVehicleDef({
      type: VEHICLE_TYPE_GHOST,
      maxForwardSpeed: 0.225,
      maxReverseSpeed: 0,
      speedAcceleration: 0.005,
      speedDeceleration: 0.005,
      physics: {
        datum: 2,
        tagIndex: 2,
        name: "ghost_phys",
        mass: 2000,
        gravityScale: 1,
        groundFriction: 0.2,
        groundDepth: 0.15,
        groundDampFrac: 0.05,
        airFriction: 0.0025,
        poweredMassPoints: [
          {
            name: "front antigrav",
            flags: 0x40,
            antigravStrength: 1.5,
            antigravOffset: 0,
            antigravHeight: 0.75,
            antigravDampFrac: 0.02,
            antigravNormalK1: 0.5,
            antigravNormalK0: 0.2588,
          },
        ],
        massPoints: [],
      },
    });
    const veh = world.spawnVehicle({
      index: 0,
      typeIndex: 2,
      notPlacedFlags: 0,
      position: { x: 0, y: 0, z: 0.2 },
      rotation: { yaw: 0, pitch: 0, roll: 0 },
      vehicleDatum: def.datum,
      def,
    });

    for (let i = 0; i < 60; i++) {
      world.stepVehicles();
    }
    assert.ok(veh.position.z > 0.5 && veh.position.z < 1.1, `Ghost z=${veh.position.z}`);
  });

  it("climbs with Banshee pitch", () => {
    const world = new WorldState();
    const def = makeVehicleDef({
      type: VEHICLE_TYPE_BANSHEE,
      maxForwardSpeed: 0.22,
      speedAcceleration: 0.008,
      speedDeceleration: 0.016,
    });
    const veh = world.spawnVehicle({
      index: 0,
      typeIndex: 4,
      notPlacedFlags: 0,
      position: { x: 0, y: 0, z: 1 },
      rotation: { yaw: 0, pitch: 0, roll: 0 },
      vehicleDatum: def.datum,
      def,
    });
    const p = world.spawnPlayer(0, "Pilot", 0);
    veh.occupants[0] = 0;
    p.vehicleId = veh.id;
    p.seatIndex = 0;
    p.pitch = 0.5;
    p.digitalThrottle = { forward: true, back: false, left: false, right: false };

    for (let i = 0; i < 30; i++) {
      world.stepVehicles();
    }
    assert.ok(veh.position.z > 2.0, `Banshee z=${veh.position.z}`);
  });

  it("splatters unseated bipeds at high speed and attributes kill to driver", () => {
    const world = new WorldState();
    const def = makeVehicleDef({});
    const veh = world.spawnVehicle({
      index: 0,
      typeIndex: 0,
      notPlacedFlags: 0,
      position: { x: 0, y: 0, z: 0 },
      rotation: { yaw: 0, pitch: 0, roll: 0 },
      vehicleDatum: def.datum,
      def,
    });
    const driver = world.spawnPlayer(0, "Driver", 0);
    const victim = world.spawnPlayer(1, "Victim", 1);
    veh.occupants[0] = 0;
    driver.vehicleId = veh.id;
    driver.seatIndex = 0;
    victim.position = { x: 0.5, y: 0, z: 0 };

    // Slow speed with low relative velocity does not splatter (FUN_004f24b0: ||v_veh|| <= 2/30 && ||v_rel||^2 <= (1/30)^2)
    veh.throttle = 0.05;
    victim.vx = 0.04;
    world.stepVehicles();
    assert.equal(victim.dead, false);
    assert.equal(victim.lastVehicleContactId, 0);
    assert.equal(victim.lastVehicleContactTimer, 60);

    // High speed splatters and credits driver
    veh.throttle = 0.25;
    victim.vx = 0;
    world.stepVehicles();
    assert.equal(victim.dead, true);
    assert.equal(driver.kills, 1);
  });
});

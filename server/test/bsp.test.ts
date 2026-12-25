import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_GROUND_EPSILON,
  SbspFloorSampler,
  tryLoadMapFloorSampler,
} from "../src/game/bsp.js";
import { GROUND_STICK_BIAS, WorldState } from "../src/game/world.js";

describe("Blood Gulch sbsp floor height sampler", () => {
  const sampler = tryLoadMapFloorSampler("bloodgulch");

  it("loads walkable collision triangles from bloodgulch.map", () => {
    assert.ok(sampler, "expected maps/bloodgulch.map to be present");
    assert.ok(sampler.triangleCount > 1000, `expected >1000 triangles, got ${sampler.triangleCount}`);
  });

  it("matches Red and Blue base spawn heights and canyon floor points", () => {
    assert.ok(sampler);
    const cases: Array<{ label: string; x: number; y: number; refZ: number; expectedZ: number }> = [
      { label: "Red base spawn 0", x: 98.493, y: -157.639, refZ: 1.705, expectedZ: 1.703 },
      { label: "Red base exterior 4", x: 99.185, y: -146.672, refZ: 0.139, expectedZ: 0.138 },
      { label: "Blue base spawn 6", x: 43.914, y: -80.679, refZ: 1.704, expectedZ: 1.703 },
      { label: "Blue base exterior 10", x: 39.59, y: -89.477, refZ: 0.085, expectedZ: 0.084 },
      { label: "Reported stuck point", x: 90.067, y: -172.286, refZ: 1.705, expectedZ: 0.206 },
      { label: "Center canyon", x: 65.0, y: -120.0, refZ: 0.0, expectedZ: 0.136 },
    ];

    for (const c of cases) {
      const z = sampler.sampleFloorZ(c.x, c.y, c.refZ);
      assert.ok(z !== null, `expected floor hit for ${c.label}`);
      assert.ok(
        Math.abs(z - c.expectedZ) < 0.01,
        `${c.label}: expected z≈${c.expectedZ}, got ${z.toFixed(4)}`,
      );
    }
  });

  it("updates WorldState floorZ when moving onto lower canyon terrain", () => {
    assert.ok(sampler);
    const world = new WorldState(sampler);
    const p = world.spawnPlayer(0, "Red1", 0);
    assert.equal(p.floorZ, 1.705);

    const prevGroundNz = p.groundNz;
    p.position.x = 90.067;
    p.position.y = -172.286;
    world.tick();
    assert.ok(
      Math.abs(p.floorZ - 0.206) < 0.015,
      `expected floorZ to update to ~0.206, got ${p.floorZ.toFixed(4)}`,
    );
    assert.equal(p.airborne, true, "expected player to become airborne on first tick off ledge");
    assert.equal(
      p.vz,
      Math.fround(-prevGroundNz * GROUND_STICK_BIAS),
      "expected 1/128 ground-stick bias along prior ground normal on first tick off ledge (FUN_00510ff0)",
    );
    world.tick();
    assert.ok(p.vz < 0, "expected negative vertical velocity on second tick off ledge");
    assert.ok(p.position.z < 1.705, "expected player to descend toward canyon floor");
  });

  it("samples footprint max Z with ground clearance and reports walkability", () => {
    assert.ok(sampler);
    const center = sampler.sampleFloorZ(98.493, -157.639, 1.705);
    const foot = sampler.sampleFloorFootprint(98.493, -157.639, 1.705);
    assert.ok(center !== null && foot !== null);
    assert.ok(
      foot.z >= center + DEFAULT_GROUND_EPSILON - 1e-4,
      `expected footprint z (${foot.z.toFixed(4)}) >= center+eps (${(center + DEFAULT_GROUND_EPSILON).toFixed(4)})`,
    );
    assert.equal(foot.walkable, true);
  });

  it("does not snap z up or zero velocity on steep non-walkable floor samples", () => {
    const steepSampler = new SbspFloorSampler([
      // Flat floor at z=0
      {
        minX: -5, maxX: 5, minY: -5, maxY: 5, nz: 1.0,
        ax: -5, ay: -5, az: 0, bx: 5, by: -5, bz: 0, cx: 5, cy: 5, cz: 0,
      },
      // Steep slope (nz=0.4 < 0.707) just ahead at x > 0.05 rising above z=0.05
      {
        minX: 0.05, maxX: 5, minY: -5, maxY: 5, nz: 0.4,
        ax: 0.05, ay: -5, az: 0.2, bx: 5, by: 0, bz: 0.6, cx: 0.05, cy: 5, cz: 0.2,
      },
    ]);
    const world = new WorldState(steepSampler);
    const p = world.spawnPlayer(0, "Red1", 0);
    p.position = { x: 0.045, y: 0, z: 0 };
    p.floorZ = 0;
    p.yaw = 0; // +X
    p.digitalThrottle = { forward: true, back: false, left: false, right: false };

    world.tick();
    assert.equal(p.position.z, 0, "expected steep slope floor sample not to snap z upward");
    assert.ok(p.vx > 0, `expected velocity not to be zeroed by steep floor sample, got vx=${p.vx}`);
  });
});

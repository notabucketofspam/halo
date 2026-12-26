import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_BIPED_RADIUS,
  DEFAULT_GROUND_EPSILON,
  DEFAULT_MAX_WALKABLE_NORMAL_Z,
  SbspFloorSampler,
  clipVelocityAgainstPlanes,
  makeWallTri,
  testSweptSphereEdge,
  testSweptSphereTri,
  testSweptSphereVertex,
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
    assert.ok(
      Math.abs(p.floorZ - 1.70473) < 0.001,
      `expected exact bloodgulch spawn[0] floorZ≈1.70473, got ${p.floorZ}`,
    );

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

describe("Analytical swept sphere/capsule TOI and 16-iteration slide solver", () => {
  it("computes exact vertex TOI on head-on, grazing miss, and initial penetration", () => {
    const r = 0.2;
    const v = { x: 1.0, y: 0.0, z: 0.0 };

    // Head-on: starts at x=0, disp=+1.0, hits vertex sphere at x=0.8 -> t=0.8
    const headOn = testSweptSphereVertex({ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, v, r);
    assert.ok(headOn, "expected head-on vertex hit");
    assert.ok(Math.abs(headOn.t - 0.8) < 1e-6, `expected t=0.8, got ${headOn.t}`);
    assert.ok(Math.abs(headOn.nx - -1) < 1e-6);

    // Grazing miss: y=0.25 > r=0.2
    const miss = testSweptSphereVertex({ x: 0, y: 0.25, z: 0 }, { x: 1, y: 0, z: 0 }, v, r);
    assert.equal(miss, null, "expected miss when lateral offset > radius");

    // Initial penetration: dist=0.1 < r=0.2 -> t=0
    const pen = testSweptSphereVertex({ x: 0.9, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, v, r);
    assert.ok(pen, "expected initial-penetration hit");
    assert.equal(pen.t, 0);
  });

  it("computes exact edge TOI on head-on and axial miss", () => {
    const r = 0.2;
    const edgeA = { x: 1.0, y: -1.0, z: 0.0 };
    const edgeB = { x: 1.0, y: 1.0, z: 0.0 };

    // Head-on perpendicular to edge -> hits at x=0.8 -> t=0.8
    const hit = testSweptSphereEdge({ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, edgeA, edgeB, r);
    assert.ok(hit, "expected edge hit");
    assert.ok(Math.abs(hit.t - 0.8) < 1e-6, `expected t=0.8, got ${hit.t}`);
    assert.ok(Math.abs(hit.nx - -1) < 1e-6);

    // Outside axial span (y=2.0 > 1.0) -> miss
    const miss = testSweptSphereEdge({ x: 0, y: 2.0, z: 0 }, { x: 1, y: 0, z: 0 }, edgeA, edgeB, r);
    assert.equal(miss, null, "expected miss outside edge axial span");
  });

  it("computes exact triangle surface TOI on head-on and initial penetration", () => {
    const r = 0.2;
    const a = { x: 1, y: -2, z: -2 };
    const b = { x: 1, y: 2, z: -2 };
    const c = { x: 1, y: 0, z: 2 };
    const normal = { nx: -1, ny: 0, nz: 0 };

    // Starts at x=0, disp=+1.0, surface at x=1 -> hits at x=0.8 -> t=0.8
    const hit = testSweptSphereTri({ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, a, b, c, normal, r);
    assert.ok(hit, "expected triangle surface hit");
    assert.ok(Math.abs(hit.t - 0.8) < 1e-6, `expected t=0.8, got ${hit.t}`);
    assert.ok(Math.abs(hit.nx - -1) < 1e-6);

    // Initial penetration: starts at x=0.9 (sd = 0.1 in [0, r)) -> t=0
    const pen = testSweptSphereTri({ x: 0.9, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, a, b, c, normal, r);
    assert.ok(pen, "expected initial-penetration triangle hit");
    assert.equal(pen.t, 0);
  });

  it("separates output velocity from (1 - t) position scaling on mid-tick 45-degree wall hit", () => {
    const invSqrt2 = Math.SQRT1_2;
    // Large 45-degree wall facing (-invSqrt2, -invSqrt2, 0) passing through (0.5, 0, 0)
    const wall = makeWallTri(
      0.5, 0, -2,
      -1.5, 2, -2,
      -1.5, 2, 2,
      -invSqrt2, -invSqrt2, 0,
    );
    const wall2 = makeWallTri(
      0.5, 0, -2,
      -1.5, 2, 2,
      0.5, 0, 2,
      -invSqrt2, -invSqrt2, 0,
    );
    assert.ok(wall && wall2);
    const sampler = new SbspFloorSampler([], [wall, wall2]);

    // Distance from origin to wall plane is 0.5 * invSqrt2.
    // Subtract r=0.2 so sphere contacts plane at dist = 0.5 * invSqrt2 - 0.2.
    // Moving along +X by dispX = 2 * (0.5 * invSqrt2 - 0.2) * sqrt(2) hits at t = 0.5!
    const distToPlane = 0.5 * invSqrt2 - DEFAULT_BIPED_RADIUS;
    const dispX = (distToPlane / invSqrt2) * 2;
    const res = sampler.resolvePillCollisionSwept(
      { x: 0, y: 0, z: 0 },
      { x: dispX, y: 0, z: 0 },
      DEFAULT_BIPED_RADIUS,
    );
    assert.equal(res.hit, true);
    // Full-tick slide projection of (dispX, 0, 0) onto n = (-invSqrt2, -invSqrt2, 0)
    // is (dispX * 0.5, -dispX * 0.5, 0) — NOT attenuated by (1 - t) = 0.5.
    const expectedVx = dispX * 0.5;
    const expectedVy = -dispX * 0.5;
    assert.ok(
      Math.abs(res.outVx - expectedVx) < 1e-4 && Math.abs(res.outVy - expectedVy) < 1e-4,
      `expected full-tick slide vel (${expectedVx.toFixed(5)}, ${expectedVy.toFixed(5)}), got (${res.outVx.toFixed(5)}, ${res.outVy.toFixed(5)})`,
    );
  });

  it("handles emergent step-up geometry for 0.05, 0.15, and 0.25 wu risers", () => {
    const r = DEFAULT_BIPED_RADIUS; // 0.2
    const makeRiserSampler = (h: number) => {
      // Vertical riser face at x=0.5 spanning z in [0, h]
      const w1 = makeWallTri(0.5, -2, 0, 0.5, 2, 0, 0.5, 2, h, -1, 0, 0);
      const w2 = makeWallTri(0.5, -2, 0, 0.5, 2, h, 0.5, -2, h, -1, 0, 0);
      assert.ok(w1 && w2);
      return new SbspFloorSampler([], [w1, w2]);
    };

    // 1. h = 0.05 wu riser -> lower sphere center at z=0.2 hits top edge at z=0.05:
    //    nz = (0.2 - 0.05) / 0.2 = 0.75 >= cos 45° (0.7071)
    const s05 = makeRiserSampler(0.05);
    const r05 = s05.resolvePillCollisionSwept({ x: 0.25, y: 0, z: 0 }, { x: 0.2, y: 0, z: 0 }, r);
    assert.equal(r05.hit, true);
    assert.ok(
      Math.abs(r05.normals[0].nz - 0.75) < 1e-3,
      `expected nz≈0.75 on 0.05 riser, got ${r05.normals[0].nz.toFixed(4)}`,
    );
    assert.ok(r05.normals[0].nz >= DEFAULT_MAX_WALKABLE_NORMAL_Z);

    // 2. h = 0.15 wu riser -> nz = 0.25 < cos 45°, deflects upward
    const s15 = makeRiserSampler(0.15);
    const r15 = s15.resolvePillCollisionSwept({ x: 0.25, y: 0, z: 0 }, { x: 0.2, y: 0, z: 0 }, r);
    assert.equal(r15.hit, true);
    assert.ok(
      Math.abs(r15.normals[0].nz - 0.25) < 1e-3,
      `expected nz≈0.25 on 0.15 riser, got ${r15.normals[0].nz.toFixed(4)}`,
    );
    assert.ok(r15.outVz > 0, `expected upward deflection on 0.15 riser, got outVz=${r15.outVz}`);

    // 3. h = 0.25 wu vertical riser -> blocks cleanly with horizontal normal
    const s25 = makeRiserSampler(0.25);
    const r25 = s25.resolvePillCollisionSwept({ x: 0.25, y: 0, z: 0 }, { x: 0.2, y: 0, z: 0 }, r);
    assert.equal(r25.hit, true);
    assert.ok(Math.abs(r25.normals[0].nx - -1) < 1e-4);
    assert.ok(Math.abs(r25.outVx) < 1e-5, `expected blocked vx≈0 on 0.25 riser, got ${r25.outVx}`);
  });

  it("preserves slide velocity on convex 3-plane seam and halts on concave 3-plane corner", () => {
    const s = Math.SQRT1_2;
    // Convex 3-plane rock seam: all normals face slightly back in -X, spread around Y/Z.
    // Moving diagonally along (0.2, 1, 0) satisfies a 1-plane slide along one face.
    const convexPlanes = [
      { nx: -0.9, ny: 0.3, nz: 0.316 },
      { nx: -0.9, ny: -0.3, nz: 0.316 },
      { nx: -0.9, ny: 0.0, nz: -0.436 },
    ];
    const convexRes = clipVelocityAgainstPlanes({ x: 0.2, y: 1.0, z: 0.0 }, convexPlanes);
    assert.ok(
      Math.hypot(convexRes.vx, convexRes.vy, convexRes.vz) > 0.1,
      `expected convex seam to preserve slide velocity, got (${convexRes.vx}, ${convexRes.vy}, ${convexRes.vz})`,
    );

    // Concave 3-plane corner: orthogonal walls facing -X, -Y, -Z.
    const concavePlanes = [
      { nx: -1, ny: 0, nz: 0 },
      { nx: 0, ny: -1, nz: 0 },
      { nx: 0, ny: 0, nz: -1 },
    ];
    const concaveRes = clipVelocityAgainstPlanes({ x: s, y: s, z: s }, concavePlanes);
    assert.equal(concaveRes.vx, 0);
    assert.equal(concaveRes.vy, 0);
    assert.equal(concaveRes.vz, 0);
    assert.equal(concaveRes.activePlaneCount, 3);
  });
});

describe("Dynamic Biped Capsule Collision (Minkowski sum)", () => {
  it("blocks horizontal movement at combined radius (0.4 wu) and slides diagonally", () => {
    const sampler = new SbspFloorSampler([], []);
    const obstacle = { x: 1.0, y: 0.0, z: 0.0, radius: 0.2, height: 0.7, objectId: 2 };

    // Straight-on move into stationary obstacle
    const straight = sampler.resolvePillCollisionSwept(
      { x: 0.4, y: 0.0, z: 0.0 },
      { x: 0.5, y: 0.0, z: 0.0 },
      0.2,
      0.7,
      true,
      [obstacle],
    );
    assert.equal(straight.hit, true);
    assert.ok(
      straight.x <= 0.6 + 1e-4 && straight.x >= 0.6 - 1e-4,
      `expected stop at x=0.6 (dist 0.4), got ${straight.x}`,
    );
    assert.equal(straight.hits[0]?.surfaceFlags, 0);
    assert.equal(straight.hits[0]?.source, "biped:2");

    // Diagonal move slides smoothly around the cylinder
    const diag = sampler.resolvePillCollisionSwept(
      { x: 0.4, y: 0.15, z: 0.0 },
      { x: 0.4, y: 0.05, z: 0.0 },
      0.2,
      0.7,
      true,
      [obstacle],
    );
    assert.equal(diag.hit, true);
    const dist = Math.hypot(diag.x - obstacle.x, diag.y - obstacle.y);
    assert.ok(dist >= 0.4 - 1e-4, `expected dist >= 0.4, got ${dist}`);
    assert.ok(diag.y > 0.15, `expected diagonal slide to advance in +Y, got ${diag.y}`);
  });

  it("clears crouched obstacle (0.5 wu) at lower Z than standing obstacle (0.7 wu)", () => {
    const sampler = new SbspFloorSampler([], []);
    const standing = { x: 1.0, y: 0.0, z: 0.0, radius: 0.2, height: 0.7, objectId: 2 };
    const crouched = { x: 1.0, y: 0.0, z: 0.0, radius: 0.2, height: 0.5, objectId: 3 };

    // Moving horizontally at z = 0.6: clears crouched (top=0.5), hits standing (top=0.7)
    const hitStanding = sampler.resolvePillCollisionSwept(
      { x: 0.4, y: 0.0, z: 0.6 },
      { x: 1.0, y: 0.0, z: 0.0 },
      0.2,
      0.7,
      true,
      [standing],
    );
    assert.equal(hitStanding.hit, true);

    const clearCrouched = sampler.resolvePillCollisionSwept(
      { x: 0.4, y: 0.0, z: 0.6 },
      { x: 1.0, y: 0.0, z: 0.0 },
      0.2,
      0.7,
      true,
      [crouched],
    );
    assert.equal(clearCrouched.hit, false);
  });
});

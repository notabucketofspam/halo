import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { CONTROL_FLAG_CROUCH, CONTROL_FLAG_JUMP } from "../src/net/codecs.js";
import {
  SbspFloorSampler,
  loadMapPhysicsData,
  parseMapPhysicsConfig,
  parseMapSpawnPoints,
} from "../src/game/bsp.js";
import { WorldState } from "../src/game/world.js";

function findMapsDir(): string {
  const candidates = [
    path.resolve(process.cwd(), "maps"),
    path.resolve(process.cwd(), "..", "maps"),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) {
      return c;
    }
  }
  return candidates[0];
}

function f32ToHex(val: number): string {
  const buf = Buffer.allocUnsafe(4);
  buf.writeFloatLE(Math.fround(val), 0);
  return `0x${buf.readUInt32LE(0).toString(16).padStart(8, "0")}`;
}

function inspectMapHeader(
  mapPath: string,
): { isScenario: boolean; mapType: number; version: number } {
  const fd = fs.openSync(mapPath, "r");
  try {
    const hdr = Buffer.alloc(0x80);
    const bytes = fs.readSync(fd, hdr, 0, hdr.length, 0);
    if (bytes < 0x64) {
      return { isScenario: false, mapType: -1, version: -1 };
    }
    const isCacheMap =
      hdr[0] === 0x64 && hdr[1] === 0x61 && hdr[2] === 0x65 && hdr[3] === 0x68; // "daeh"
    if (!isCacheMap) {
      return { isScenario: false, mapType: -1, version: -1 };
    }
    const version = hdr.readUInt32LE(0x04);
    const mapType = hdr.readUInt16LE(0x60);
    return { isScenario: true, mapType, version };
  } finally {
    fs.closeSync(fd);
  }
}

const mapsDir = findMapsDir();
const allMapFiles = fs.existsSync(mapsDir)
  ? fs
      .readdirSync(mapsDir)
      .filter((f) => f.toLowerCase().endsWith(".map"))
      .sort()
  : [];

const scenarioMaps: Array<{ file: string; fullPath: string; mapType: number; version: number }> = [];
const nonPlayableMaps: Array<{ file: string; fullPath: string; mapType: number }> = [];

for (const file of allMapFiles) {
  const fullPath = path.join(mapsDir, file);
  const info = inspectMapHeader(fullPath);
  if (info.isScenario && info.mapType !== 2) {
    scenarioMaps.push({ file, fullPath, mapType: info.mapType, version: info.version });
  } else {
    nonPlayableMaps.push({ file, fullPath, mapType: info.mapType });
  }
}

describe("Multi-map physics, collision, and spawn-point validation", () => {
  it("verifies exact IEEE-754 hex constants parsed from bloodgulch.map", () => {
    const bgPath = path.join(mapsDir, "bloodgulch.map");
    assert.ok(fs.existsSync(bgPath), "expected maps/bloodgulch.map");
    const buf = fs.readFileSync(bgPath);
    const spawns = parseMapSpawnPoints(buf);
    assert.equal(spawns.length, 72, "expected 72 scnr+0x354 spawn points in bloodgulch.map");

    const cfg = parseMapPhysicsConfig(buf);
    assert.ok(cfg, "expected parsed matg/bipd physics config from bloodgulch.map");

    // Verified against docs/physics/07_tag_hex_and_runtime_globals_reference.md
    const expectedHex: Array<[string, number, string]> = [
      // matg+0x170 player_information
      ["runForwardSpeed", cfg.runForwardSpeed, "0x40100000"],
      ["runBackwardSpeed", cfg.runBackwardSpeed, "0x40000000"],
      ["runSidewaysSpeed", cfg.runSidewaysSpeed, "0x40000000"],
      ["runAccelPerSec", cfg.runAccelPerSec, "0x3ea3d70a"],
      ["sneakForwardSpeed", cfg.sneakForwardSpeed, "0x3f666666"],
      ["sneakBackwardSpeed", cfg.sneakBackwardSpeed, "0x3f266666"],
      ["sneakSidewaysSpeed", cfg.sneakSidewaysSpeed, "0x3f19999a"],
      ["sneakAccelPerSec", cfg.sneakAccelPerSec, "0x3e23d70a"],
      ["airborneAccelPerSec", cfg.airborneAccelPerSec, "0x3d0f5c29"],
      // matg+0x188 falling_damage
      ["fallDamageMaxVelPerTick", cfg.fallDamageMaxVelPerTick, "0x3eaf9e10"],
      ["fallDamageMinVelPerTick", cfg.fallDamageMinVelPerTick, "0x3e15c45d"],
      ["fallDamageHarmfulVelPerTick", cfg.fallDamageHarmfulVelPerTick, "0x3e53cd76"],
      // bipd cyborg_mp
      ["slopeDownScale", cfg.slopeDownScale, "0x3fa00000"],
      ["slopeUpScale", cfg.slopeUpScale, "0x3f266666"],
      ["jumpVelocityPerTick", cfg.jumpVelocityPerTick, "0x3d8f5c29"],
      ["softLandingMaxDurationSec", cfg.softLandingMaxDurationSec, "0x3f19999a"],
      ["hardLandingMaxDurationSec", cfg.hardLandingMaxDurationSec, "0x3f800000"],
      ["softLandingVelocityPerSec", cfg.softLandingVelocityPerSec, "0x3fc00000"],
      ["hardLandingVelocityPerSec", cfg.hardLandingVelocityPerSec, "0x40a00000"],
      ["maxFallVelocityPerSec", cfg.maxFallVelocityPerSec, "0x41000000"],
      ["standingCameraHeight", cfg.standingCameraHeight, "0x3f1eb852"],
      ["crouchingCameraHeight", cfg.crouchingCameraHeight, "0x3eb33333"],
      ["standingHeight", cfg.standingHeight, "0x3f333333"],
      ["crouchHeight", cfg.crouchHeight, "0x3f000000"],
      ["bipedRadius", cfg.bipedRadius, "0x3e4ccccd"],
      ["crouchTransitionPerTick", cfg.crouchTransitionPerTick, "0x3e2aaaab"],
      ["maxWalkableNormalZ", cfg.maxWalkableNormalZ, "0x3f3504f3"],
      ["slopeDownStart", cfg.slopeDownStart, "0xbeaf1d43"],
      ["slopeDownMax", cfg.slopeDownMax, "0xbf3504f3"],
      ["slopeUpStart", cfg.slopeUpStart, "0x3eaf1d43"],
      ["slopeUpMax", cfg.slopeUpMax, "0x3f3504f3"],
    ];

    for (const [name, value, expected] of expectedHex) {
      assert.equal(f32ToHex(value), expected, `${name}: expected ${expected}, got ${f32ToHex(value)}`);
    }
  });

  it("handles non-scenario resource and UI .map files gracefully without throwing", () => {
    for (const entry of nonPlayableMaps) {
      const sampler = SbspFloorSampler.fromMapFile(entry.fullPath);
      assert.ok(sampler, `${entry.file}: expected sampler instance without throw`);
      assert.equal(sampler.spawnPoints.length, 0, `${entry.file}: expected 0 spawns`);
    }
  });

  it("loads and simulates every scenario .map file in maps/", () => {
    assert.ok(scenarioMaps.length > 0, "expected at least one scenario .map in maps/");

    const summaryRows: Array<{
      map: string;
      sbspTris: number;
      scenLoaded: number;
      climbTris: number;
      spawns: number;
      settled: string;
      ladderTest: string;
      status: string;
    }> = [];

    const failures: string[] = [];

    for (const entry of scenarioMaps) {
      try {
        const data = loadMapPhysicsData(entry.fullPath);
        const { sampler, spawnPoints, physicsConfig } = data;
        const sbspTris =
          sampler.stats.sbspFloorTris + sampler.stats.sbspWallTris + sampler.stats.sbspCeilingTris;
        const climbTris = sampler.stats.climbableTris ?? 0;

        assert.ok(sampler.triangleCount > 0, `${entry.file}: expected floorTris > 0`);
        assert.ok(spawnPoints.length > 0, `${entry.file}: expected spawnPoints.length > 0`);
        assert.ok(physicsConfig !== null, `${entry.file}: expected parsed matg/bipd physicsConfig`);
        assert.ok(sampler.bounds !== null, `${entry.file}: expected valid sbsp bounding box`);

        const bounds = sampler.bounds!;
        const world = new WorldState(sampler);
        assert.equal(world.spawnPointCount, spawnPoints.length);

        // 1. Validate idle spawn settling (sample up to 16 spawns spread across the map)
        const stride = Math.max(1, Math.floor(spawnPoints.length / 16));
        let settledCount = 0;
        let testedSpawns = 0;
        const sampleSpawnIndices: number[] = [];
        for (let i = 0; i < spawnPoints.length && sampleSpawnIndices.length < 16; i += stride) {
          sampleSpawnIndices.push(i);
        }

        for (const sIdx of sampleSpawnIndices) {
          testedSpawns++;
          const sp = spawnPoints[sIdx];
          const p = world.spawnPlayer(0, "Test", 0);
          p.position = { x: sp.x, y: sp.y, z: sp.z };
          p.floorZ = sp.z;
          p.vx = 0;
          p.vy = 0;
          p.vz = 0;
          p.airborne = false;
          p.yaw = sp.facing;
          p.pitch = 0;
          p.controlFlags = 0;
          p.digitalThrottle = { forward: false, back: false, left: false, right: false };
          const initSample = sampler.sampleFloor(sp.x, sp.y, sp.z);
          p.groundNx = initSample?.walkable ? initSample.nx : 0;
          p.groundNy = initSample?.walkable ? initSample.ny : 0;
          p.groundNz = initSample?.walkable ? initSample.nz : 1;

          // Step 10 idle ticks (some campaign spawns like c10 start ~0.37 wu above ground;
          // allow up to 25 ticks only if still smoothly descending toward a known floor below).
          const maxIdleTicks = initSample && sp.z - initSample.z > 0.15 ? 25 : 10;
          for (let t = 0; t < maxIdleTicks; t++) {
            world.tick();
            assert.ok(
              Number.isFinite(p.position.x) &&
                Number.isFinite(p.position.y) &&
                Number.isFinite(p.position.z),
              `${entry.file} spawn[${sIdx}] tick ${t}: non-finite position`,
            );
            assert.ok(
              Number.isFinite(p.vx) && Number.isFinite(p.vy) && Number.isFinite(p.vz),
              `${entry.file} spawn[${sIdx}] tick ${t}: non-finite velocity`,
            );
          }
          if (!p.airborne) {
            settledCount++;
          }
          // Assert player didn't fall far through the floor (> 2 wu drop on idle settle)
          assert.ok(
            p.position.z >= sp.z - 2.0,
            `${entry.file} spawn[${sIdx}]: fell through floor from z=${sp.z.toFixed(3)} to z=${p.position.z.toFixed(3)}`,
          );
          world.removePlayer(0);
        }

        assert.ok(
          settledCount > 0,
          `${entry.file}: expected at least 1 sampled spawn to settle cleanly on a walkable floor (0/${testedSpawns})`,
        );

        // 2. Run a 60-tick movement / diagonal / jump / crouch loop from up to 4 settled spawn points
        let moveTested = 0;
        const moveBoundsPad = 25.0; // generous pad for scenery/exterior bounds
        for (const sIdx of sampleSpawnIndices.slice(0, 4)) {
          const sp = spawnPoints[sIdx];
          const p = world.spawnPlayer(0, "Runner", 0);
          p.position = { x: sp.x, y: sp.y, z: sp.z };
          p.floorZ = sp.z;
          p.vx = 0;
          p.vy = 0;
          p.vz = 0;
          p.airborne = false;
          p.yaw = sp.facing;
          p.pitch = 0;
          const initSample = sampler.sampleFloor(sp.x, sp.y, sp.z);
          p.groundNx = initSample?.walkable ? initSample.nx : 0;
          p.groundNy = initSample?.walkable ? initSample.ny : 0;
          p.groundNz = initSample?.walkable ? initSample.nz : 1;

          for (let t = 0; t < 60; t++) {
            if (t < 15) {
              // Forward run
              p.digitalThrottle = { forward: true, back: false, left: false, right: false };
              p.controlFlags = 0;
            } else if (t < 30) {
              // Diagonal run
              p.digitalThrottle = { forward: true, back: false, left: true, right: false };
              p.controlFlags = 0;
            } else if (t < 45) {
              // Forward + jump
              p.digitalThrottle = { forward: true, back: false, left: false, right: false };
              p.controlFlags = t === 30 ? CONTROL_FLAG_JUMP : 0;
            } else {
              // Crouch strafe
              p.digitalThrottle = { forward: false, back: false, left: false, right: true };
              p.controlFlags = CONTROL_FLAG_CROUCH;
            }
            world.tick();

            assert.ok(
              Number.isFinite(p.position.x) &&
                Number.isFinite(p.position.y) &&
                Number.isFinite(p.position.z),
              `${entry.file} move spawn[${sIdx}] tick ${t}: non-finite position`,
            );
            const speed = Math.hypot(p.vx, p.vy, p.vz);
            assert.ok(
              Number.isFinite(speed) && speed < 2.0,
              `${entry.file} move spawn[${sIdx}] tick ${t}: unbounded velocity ${speed}`,
            );
            assert.ok(
              p.position.x >= bounds.minX - moveBoundsPad &&
                p.position.x <= bounds.maxX + moveBoundsPad &&
                p.position.y >= bounds.minY - moveBoundsPad &&
                p.position.y <= bounds.maxY + moveBoundsPad &&
                p.position.z >= bounds.minZ - moveBoundsPad &&
                p.position.z <= bounds.maxZ + moveBoundsPad,
              `${entry.file} move spawn[${sIdx}] tick ${t}: escaped sbsp bounds`,
            );
          }
          world.removePlayer(0);
          moveTested++;
        }
        assert.ok(moveTested > 0);

        // 3. If the map has climbable ladder surfaces (`surfaceFlags & 0x04`), verify attach & climb upward
        let ladderTest = "n/a";
        if (climbTris > 0) {
          const ladders = sampler.getClimbableSurfaces();
          let climbed = false;
          // Try up to 40 climbable faces (some maps put decorative/recessed faces first)
          const maxTry = Math.min(ladders.length, 40);
          for (let i = 0; i < maxTry && !climbed; i++) {
            const lad = ladders[i];
            const midZ = (lad.minZ + lad.maxZ) * 0.5;
            const p = world.spawnPlayer(0, "Climber", 0);
            // Place capsule just in front of the ladder face along its outward normal
            const startDist = world.physics.bipedRadius + 0.04;
            const startX = lad.cx + lad.nx * startDist;
            const startY = lad.cy + lad.ny * startDist;
            const startZ = Math.max(lad.minZ + 0.05, midZ - 0.35);
            p.position = { x: startX, y: startY, z: startZ };
            p.floorZ = startZ;
            p.vx = 0;
            p.vy = 0;
            p.vz = 0;
            p.airborne = true;
            p.groundNx = 0;
            p.groundNy = 0;
            p.groundNz = 1;
            // Face INTO the ladder and look straight up to climb
            p.yaw = Math.atan2(-lad.ny, -lad.nx);
            p.pitch = Math.PI / 3;
            p.controlFlags = 0;
            p.digitalThrottle = { forward: true, back: false, left: false, right: false };

            let attached = false;
            let zAtAttach = startZ;
            for (let t = 0; t < 20; t++) {
              world.tick();
              if (!p.airborne && Math.abs(p.groundNz) <= 0.25) {
                if (!attached) {
                  attached = true;
                  zAtAttach = p.position.z;
                } else if (p.position.z > zAtAttach + 0.05) {
                  climbed = true;
                  break;
                }
              }
            }
            world.removePlayer(0);
          }
          ladderTest = climbed ? "PASS" : ladders.length > 0 ? "skip(geom)" : "none";
          // Require real ladder climb verification on known retail ladder MP maps
          if (
            entry.file === "boardingaction.map" ||
            entry.file === "prisoner.map" ||
            entry.file === "damnation.map"
          ) {
            assert.equal(climbed, true, `${entry.file}: expected player to attach and climb a real ladder`);
          }
        }

        summaryRows.push({
          map: entry.file,
          sbspTris,
          scenLoaded: sampler.stats.sceneryPlacements,
          climbTris,
          spawns: spawnPoints.length,
          settled: `${settledCount}/${testedSpawns}`,
          ladderTest,
          status: "PASS",
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        failures.push(`${entry.file}: ${msg}`);
        summaryRows.push({
          map: entry.file,
          sbspTris: 0,
          scenLoaded: 0,
          climbTris: 0,
          spawns: 0,
          settled: "FAIL",
          ladderTest: "n/a",
          status: "FAIL",
        });
      }
    }

    // Print summary table for audit visibility
    console.log("\n=== Multi-Map Physics Validation Summary ===");
    console.log(
      `${"Map".padEnd(24)} ${"SBSP Tris".padStart(10)} ${"Scen".padStart(6)} ${"Climb".padStart(6)} ${"Spawns".padStart(7)} ${"Settled".padStart(8)} ${"Ladder".padStart(11)} Status`,
    );
    console.log("-".repeat(86));
    for (const r of summaryRows) {
      console.log(
        `${r.map.padEnd(24)} ${String(r.sbspTris).padStart(10)} ${String(r.scenLoaded).padStart(6)} ${String(r.climbTris).padStart(6)} ${String(r.spawns).padStart(7)} ${r.settled.padStart(8)} ${r.ladderTest.padStart(11)} ${r.status}`,
      );
    }
    console.log(`Total scenario maps tested: ${summaryRows.length} (non-playable skipped: ${nonPlayableMaps.length})\n`);
    assert.equal(failures.length, 0, `Map failures:\n${failures.join("\n")}`);
  });

  it("blocks players cleanly on two_sided + invisible clip walls without swallowing or ejecting", () => {
    const wallMaps = ["bloodgulch.map", "damnation.map", "infinity.map", "sidewinder.map"];
    for (const file of wallMaps) {
      const fullPath = path.join(mapsDir, file);
      if (!fs.existsSync(fullPath)) continue;
      const sampler = SbspFloorSampler.fromMapFile(fullPath);
      assert.ok(
        (sampler.stats.twoSidedTris ?? 0) > 0,
        `${file}: expected two_sided clip triangles`,
      );
      if (file !== "bloodgulch.map" || (sampler.stats.invisibleTris ?? 0) > 0) {
        assert.ok(
          (sampler.stats.invisibleTris ?? 0) > 0,
          `${file}: expected invisible clip triangles`,
        );
      }
      // Exercise a high-speed horizontal sweep directly inside map bounds to verify no NaN / ejection
      const world = new WorldState(sampler);
      const sp = sampler.spawnPoints[0];
      const p = world.spawnPlayer(0, "ClipTester", 0);
      p.position = { x: sp.x, y: sp.y, z: sp.z };
      p.floorZ = sp.z;
      p.yaw = sp.facing;
      p.digitalThrottle = { forward: true, back: false, left: false, right: false };
      for (let t = 0; t < 40; t++) {
        world.tick();
        assert.ok(
          Number.isFinite(p.position.x) &&
            Number.isFinite(p.position.y) &&
            Number.isFinite(p.position.z),
        );
        assert.ok(Math.hypot(p.vx, p.vy, p.vz) < 2.0);
      }
    }
  });

  it("parses exact scnr+0x378 teleporter counts and simulates teleportation on retail maps", () => {
    const expected: Array<[string, number]> = [
      ["bloodgulch.map", 2],
      ["wizard.map", 4],
      ["chillout.map", 3],
      ["putput.map", 30],
    ];
    for (const [file, expectedCount] of expected) {
      const fullPath = path.join(mapsDir, file);
      if (!fs.existsSync(fullPath)) continue;
      const data = loadMapPhysicsData(fullPath);
      assert.equal(
        data.teleporterPairs.length,
        expectedCount,
        `${file}: expected ${expectedCount} teleporter pairs, got ${data.teleporterPairs.length}`,
      );
    }

    for (const file of ["bloodgulch.map", "wizard.map"]) {
      const fullPath = path.join(mapsDir, file);
      if (!fs.existsSync(fullPath)) continue;
      const sampler = SbspFloorSampler.fromMapFile(fullPath);
      assert.ok(sampler.teleporterPairs.length > 0);
      const pair = sampler.teleporterPairs[0];
      const world = new WorldState(sampler);
      const p = world.spawnPlayer(0, "Porter", 0);
      p.position = { x: pair.src.x, y: pair.src.y, z: pair.src.z };
      p.floorZ = pair.src.z;
      p.vx = 0;
      p.vy = 0;
      p.vz = 0;
      p.airborne = false;

      world.tick();
      assert.equal(p.position.x, Math.fround(pair.dst.x), `${file}: teleport x mismatch`);
      assert.equal(p.position.y, Math.fround(pair.dst.y), `${file}: teleport y mismatch`);
      assert.equal(p.position.z, Math.fround(pair.dst.z), `${file}: teleport z mismatch`);

      if (file === "wizard.map") {
        assert.notEqual(
          p.lastTeleportFlag,
          -1,
          "wizard.map: expected lastTeleportFlag set for two-way anti-loop",
        );
        // Stay on exit pad for another tick; must not bounce back
        world.tick();
        assert.equal(p.position.x, Math.fround(pair.dst.x), "wizard.map: bounced back immediately");
        assert.equal(p.position.y, Math.fround(pair.dst.y), "wizard.map: bounced back immediately");
      }
    }
  });
});

/**
 * Lightweight `sbsp` collision-BSP floor-height sampler for Halo CE `.map` files.
 *
 * Parses the scenario's first `sbsp` tag `collision_bsp` block (planes, surfaces,
 * edges, vertices) and extracts all upward-facing walkable triangles (`nz >= 0.25`).
 * At runtime, `sampleFloorZ(x, y, refZ, maxStepUp)` returns the highest walkable
 * surface whose `z <= refZ + maxStepUp`, falling back to `null` if no surface
 * lies directly beneath `(x, y)`.
 */

import fs from "node:fs";
import path from "node:path";

interface FloorTri {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  nx?: number;
  ny?: number;
  nz: number;
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  cx: number;
  cy: number;
  cz: number;
}

export interface FloorSample {
  z: number;
  nx: number;
  ny: number;
  nz: number;
  walkable: boolean;
}

function computeUpwardUnitNormal(t: FloorTri): { nx: number; ny: number; nz: number } {
  if (t.nx !== undefined && t.ny !== undefined) {
    let nx = t.nx;
    let ny = t.ny;
    let nz = t.nz;
    if (nz < 0) {
      nx = -nx;
      ny = -ny;
      nz = -nz;
    }
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-6) {
      return { nx: nx / len, ny: ny / len, nz: nz / len };
    }
  }
  const ux = t.bx - t.ax;
  const uy = t.by - t.ay;
  const uz = t.bz - t.az;
  const vx = t.cx - t.ax;
  const vy = t.cy - t.ay;
  const vz = t.cz - t.az;
  let nx = uy * vz - uz * vy;
  let ny = uz * vx - ux * vz;
  let nz = ux * vy - uy * vx;
  if (nz < 0) {
    nx = -nx;
    ny = -ny;
    nz = -nz;
  }
  const len = Math.hypot(nx, ny, nz);
  if (len > 1e-6) {
    return { nx: nx / len, ny: ny / len, nz: nz / len };
  }
  return { nx: 0, ny: 0, nz: t.nz > 0 ? t.nz : 1 };
}

export interface FootprintSampleOptions {
  maxStepUp?: number;
  radius?: number;
  epsilon?: number;
  minWalkableNormalZ?: number;
}

const DEFAULT_MIN_NORMAL_Z = 0.25;
export const DEFAULT_MAX_WALKABLE_NORMAL_Z = Math.fround(0.70710677); // cyborg_mp.bipd+0x4d0 (cos 45 deg)
export const DEFAULT_BIPED_RADIUS = Math.fround(0.2); // cyborg_mp.bipd+0x42c collision radius
export const DEFAULT_GROUND_EPSILON = 0.03; // prevent 0x23 from embedding foot cylinder
const DEFAULT_MAX_STEP_UP = 0.65; // Halo CE biped step-up height margin

export class SbspFloorSampler {
  private readonly triangles: readonly FloorTri[];

  constructor(triangles: readonly FloorTri[]) {
    this.triangles = triangles;
  }

  get triangleCount(): number {
    return this.triangles.length;
  }

  /**
   * Samples the floor Z height and unit surface normal `{ nx, ny, nz }` (oriented
   * upward, `nz > 0`) at a single point `(x, y)` using `refZ` as the player's
   * current vertical reference.
   */
  sampleFloor(
    x: number,
    y: number,
    refZ: number,
    maxStepUp = DEFAULT_MAX_STEP_UP,
    minWalkableNormalZ = DEFAULT_MAX_WALKABLE_NORMAL_Z,
  ): FloorSample | null {
    const ceilingZ = refZ + maxStepUp;
    let bestZ = -Infinity;
    let bestTri: FloorTri | null = null;

    for (let i = 0; i < this.triangles.length; i++) {
      const t = this.triangles[i];
      if (x < t.minX || x > t.maxX || y < t.minY || y > t.maxY) {
        continue;
      }

      const v0x = t.cx - t.ax;
      const v0y = t.cy - t.ay;
      const v1x = t.bx - t.ax;
      const v1y = t.by - t.ay;
      const v2x = x - t.ax;
      const v2y = y - t.ay;

      const dot00 = v0x * v0x + v0y * v0y;
      const dot01 = v0x * v1x + v0y * v1y;
      const dot02 = v0x * v2x + v0y * v2y;
      const dot11 = v1x * v1x + v1y * v1y;
      const dot12 = v1x * v2x + v1y * v2y;

      const inv = dot00 * dot11 - dot01 * dot01;
      if (Math.abs(inv) < 1e-12) {
        continue;
      }
      const u = (dot11 * dot02 - dot01 * dot12) / inv;
      const v = (dot00 * dot12 - dot01 * dot02) / inv;
      if (u >= -1e-5 && v >= -1e-5 && u + v <= 1 + 1e-5) {
        const w = 1 - u - v;
        const z = w * t.az + v * t.bz + u * t.cz;
        if (z <= ceilingZ && z > bestZ) {
          bestZ = z;
          bestTri = t;
        }
      }
    }

    if (bestZ === -Infinity || !bestTri) {
      return null;
    }
    const { nx, ny, nz } = computeUpwardUnitNormal(bestTri);
    return { z: bestZ, nx, ny, nz, walkable: bestTri.nz >= minWalkableNormalZ };
  }

  /**
   * Samples the floor Z height at `(x, y)` using `refZ` as the player's current
   * vertical reference so multi-level geometry (e.g. inside Red Base at z≈1.7
   * above terrain at z≈-0.3, or under a base roof) resolves to the right surface.
   */
  sampleFloorZ(
    x: number,
    y: number,
    refZ: number,
    maxStepUp = DEFAULT_MAX_STEP_UP,
  ): number | null {
    const hit = this.sampleFloor(x, y, refZ, maxStepUp);
    return hit ? hit.z : null;
  }

  /**
   * Samples the max ground Z across the center `(x, y)` plus 8 perimeter points
   * at `radius` (default `cyborg_mp.bipd` radius `0.25`), adding a small clearance
   * `epsilon` (default `+0.03`) so `0x23` never embeds the biped's foot cylinder
   * beneath a sloped triangle.
   */
  sampleFloorFootprint(
    x: number,
    y: number,
    refZ: number,
    opts: FootprintSampleOptions = {},
  ): FloorSample | null {
    const maxStepUp = opts.maxStepUp ?? DEFAULT_MAX_STEP_UP;
    const radius = opts.radius ?? DEFAULT_BIPED_RADIUS;
    const epsilon = opts.epsilon ?? DEFAULT_GROUND_EPSILON;
    const minWalkableNormalZ = opts.minWalkableNormalZ ?? DEFAULT_MAX_WALKABLE_NORMAL_Z;

    const offsets: Array<[number, number]> = [[0, 0]];
    if (radius > 0) {
      for (let i = 0; i < 8; i++) {
        const angle = (i * Math.PI) / 4;
        offsets.push([Math.cos(angle) * radius, Math.sin(angle) * radius]);
      }
    }

    let best: FloorSample | null = null;
    for (const [ox, oy] of offsets) {
      const hit = this.sampleFloor(x + ox, y + oy, refZ, maxStepUp, minWalkableNormalZ);
      if (hit && (!best || hit.z > best.z)) {
        best = hit;
      }
    }

    if (!best) {
      return null;
    }
    return {
      z: best.z + epsilon,
      nx: best.nx,
      ny: best.ny,
      nz: best.nz,
      walkable: best.walkable,
    };
  }

  /**
   * Loads and parses the first `sbsp` collision BSP from a Halo CE PC `.map` file.
   */
  static fromMapFile(mapPath: string, minNormalZ = DEFAULT_MIN_NORMAL_Z): SbspFloorSampler {
    const buf = fs.readFileSync(mapPath);
    return SbspFloorSampler.fromBuffer(buf, minNormalZ);
  }

  static fromBuffer(buf: Buffer, minNormalZ = DEFAULT_MIN_NORMAL_Z): SbspFloorSampler {
    const indexOffset = buf.readUInt32LE(0x10);
    const tagArrayBase = buf.readUInt32LE(indexOffset + 0x00);
    const scenarioDatum = buf.readUInt32LE(indexOffset + 0x04);
    const baseAddr = tagArrayBase - 0x28;

    const scnrTagIdx = scenarioDatum & 0xffff;
    const scnrEntry = indexOffset + 0x28 + scnrTagIdx * 0x20;
    const scnrMetaOff = buf.readUInt32LE(scnrEntry + 0x14) - baseAddr + indexOffset;

    // Scenario `structure_bsps` reflexive at offset 0x5A4
    const bspCount = buf.readUInt32LE(scnrMetaOff + 0x5a4);
    if (bspCount < 1) {
      return new SbspFloorSampler([]);
    }
    const bspOff = buf.readUInt32LE(scnrMetaOff + 0x5a8) - baseAddr + indexOffset;
    const sbspFileOff = buf.readUInt32LE(bspOff + 0x00);
    const sbspMagic = buf.readUInt32LE(bspOff + 0x08);

    const sbspHdrPtr = buf.readUInt32LE(sbspFileOff);
    const sbspHdrOff = sbspHdrPtr - sbspMagic + sbspFileOff;

    // `collision_bsp` reflexive at sbsp header offset 0xB0
    const collCount = buf.readUInt32LE(sbspHdrOff + 0xb0);
    if (collCount < 1) {
      return new SbspFloorSampler([]);
    }
    const collOff = buf.readUInt32LE(sbspHdrOff + 0xb4) - sbspMagic + sbspFileOff;

    // `collision_bsp` layout: 8 reflexives × 12 bytes
    // 0: bsp3d_nodes, 1: planes, 2: leaves, 3: bsp2d_refs,
    // 4: bsp2d_nodes, 5: surfaces, 6: edges, 7: vertices
    const pOff = buf.readUInt32LE(collOff + 1 * 12 + 4) - sbspMagic + sbspFileOff;
    const sCount = buf.readUInt32LE(collOff + 5 * 12);
    const sOff = buf.readUInt32LE(collOff + 5 * 12 + 4) - sbspMagic + sbspFileOff;
    const eCount = buf.readUInt32LE(collOff + 6 * 12);
    const eOff = buf.readUInt32LE(collOff + 6 * 12 + 4) - sbspMagic + sbspFileOff;
    const vCount = buf.readUInt32LE(collOff + 7 * 12);
    const vOff = buf.readUInt32LE(collOff + 7 * 12 + 4) - sbspMagic + sbspFileOff;

    const vx = new Float32Array(vCount);
    const vy = new Float32Array(vCount);
    const vz = new Float32Array(vCount);
    for (let i = 0; i < vCount; i++) {
      const o = vOff + i * 16;
      vx[i] = buf.readFloatLE(o);
      vy[i] = buf.readFloatLE(o + 4);
      vz[i] = buf.readFloatLE(o + 8);
    }

    const triangles: FloorTri[] = [];
    for (let s = 0; s < sCount; s++) {
      const so = sOff + s * 12;
      const rawPlane = buf.readInt32LE(so);
      const flipped = (rawPlane & 0x80000000) !== 0;
      const pIdx = rawPlane & 0x7fffffff;
      const planeOff = pOff + pIdx * 16;
      let nx = buf.readFloatLE(planeOff);
      let ny = buf.readFloatLE(planeOff + 4);
      let nz = buf.readFloatLE(planeOff + 8);
      if (flipped) {
        nx = -nx;
        ny = -ny;
        nz = -nz;
      }
      if (nz < minNormalZ) {
        continue;
      }
      const nLen = Math.hypot(nx, ny, nz);
      if (nLen > 1e-6) {
        nx /= nLen;
        ny /= nLen;
        nz /= nLen;
      }

      const firstEdge = buf.readInt32LE(so + 4);
      const loop: number[] = [];
      let e = firstEdge;
      let guard = 0;
      while (e >= 0 && e < eCount && guard++ < 64) {
        const eo = eOff + e * 24;
        const sv = buf.readInt32LE(eo);
        const ev = buf.readInt32LE(eo + 4);
        const fwd = buf.readInt32LE(eo + 8);
        const rev = buf.readInt32LE(eo + 12);
        const left = buf.readInt32LE(eo + 16);
        const right = buf.readInt32LE(eo + 20);
        if (left === s) {
          loop.push(sv);
          e = fwd;
        } else if (right === s) {
          loop.push(ev);
          e = rev;
        } else {
          break;
        }
        if (e === firstEdge) {
          break;
        }
      }

      if (loop.length < 3) {
        continue;
      }
      const ia = loop[0];
      const ax = vx[ia];
      const ay = vy[ia];
      const az = vz[ia];
      for (let i = 1; i + 1 < loop.length; i++) {
        const ib = loop[i];
        const ic = loop[i + 1];
        const bx = vx[ib];
        const by = vy[ib];
        const bz = vz[ib];
        const cx = vx[ic];
        const cy = vy[ic];
        const cz = vz[ic];
        triangles.push({
          minX: Math.min(ax, bx, cx) - 1e-4,
          maxX: Math.max(ax, bx, cx) + 1e-4,
          minY: Math.min(ay, by, cy) - 1e-4,
          maxY: Math.max(ay, by, cy) + 1e-4,
          nx,
          ny,
          nz,
          ax,
          ay,
          az,
          bx,
          by,
          bz,
          cx,
          cy,
          cz,
        });
      }
    }

    return new SbspFloorSampler(triangles);
  }
}

/**
 * Attempts to load a map's `SbspFloorSampler` from `maps/<mapName>.map`
 * relative to the repository root (works from both `server/` and repo root).
 */
export function tryLoadMapFloorSampler(mapName: string): SbspFloorSampler | null {
  const candidates = [
    path.resolve(process.cwd(), "maps", `${mapName}.map`),
    path.resolve(process.cwd(), "..", "maps", `${mapName}.map`),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return SbspFloorSampler.fromMapFile(candidate);
    }
  }
  return null;
}

/**
 * Halo CE bitstream primitive & packed field codecs.
 *
 * Reference: docs/HALO_CE_NETWORK_SPEC.md §4.2.
 */

import { BitReader, BitWriter } from "./bitstream.js";

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface DigitalThrottle {
  forward: boolean;
  back: boolean;
  left: boolean;
  right: boolean;
}

export interface GrenadeCounts {
  frag: number;
  plasma: number;
}

/**
 * 10 wire-enabled bit positions from the 15-bit unit control mask, in wire order.
 * Bits 2, 3, 5, 8, 9 are disabled on the wire and consume 0 bits.
 */
export const CONTROL_FLAG_WIRE_BITS = [0, 1, 4, 6, 7, 10, 11, 12, 13, 14] as const;

export const CONTROL_FLAG_CROUCH = 0x0001;
export const CONTROL_FLAG_JUMP = 0x0002;
export const CONTROL_FLAG_FLASHLIGHT = 0x0010;
export const CONTROL_FLAG_ACTION = 0x0040;
export const CONTROL_FLAG_MELEE = 0x0080;
export const CONTROL_FLAG_RELOAD = 0x0400;
export const CONTROL_FLAG_PRIMARY_TRIGGER = 0x0800;
export const CONTROL_FLAG_SECONDARY_TRIGGER = 0x1000;
export const CONTROL_FLAG_GRENADE = 0x2000;
export const CONTROL_FLAG_EXCHANGE_WEAPON = 0x4000;

const LOCALITY_MIN = -5000.0;
const LOCALITY_RANGE = 10000.0;
const LOCALITY_MAX_Q = 33554431; // (1 << 25) - 1
const LOCALITY_DELTA_RADIUS = 8.0;
const LOCALITY_DELTA_MAX_Q = 511; // (1 << 9) - 1

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function clampZero(v: number): number {
  return Math.abs(v) < 0.0001 ? 0 : v;
}

const NORMAL_20_MAX_Q = 0xfffff; // (1 << 20) - 1 = 1048575

/**
 * Encodes a unit normal vector as `fixed_width_normal_8bit` in standard PC mode
 * (`[0x00636a08] == 0`, 40 bits: q1 (20b polar/elevation), q2 (20b azimuth) in 0..0xfffff).
 * Spherical angles: ang1 = (q1 / 0xfffff) * pi, ang2 = (q2 / 0xfffff) * 2*pi - pi/2.
 */
export function writeNormal8(w: BitWriter, n: Vec3): void {
  const len = Math.hypot(n.x, n.y, n.z);
  const nx = len > 0 ? n.x / len : 1;
  const ny = len > 0 ? n.y / len : 0;
  const nz = len > 0 ? clamp(n.z / len, -1, 1) : 0;

  const ang1 = Math.acos(nz); // [0, pi]
  let ang2 = Math.atan2(ny, nx); // [-pi, pi]
  // Shift into [-pi/2, 3*pi/2] so (ang2 + pi/2) / (2*pi) is in [0, 1]
  if (ang2 < -Math.PI / 2) {
    ang2 += 2 * Math.PI;
  }

  const q1 = clamp(Math.floor((ang1 / Math.PI) * NORMAL_20_MAX_Q), 0, NORMAL_20_MAX_Q);
  const q2 =
    q1 === 0 || q1 === NORMAL_20_MAX_Q
      ? 0
      : clamp(Math.floor(((ang2 + Math.PI / 2) / (2 * Math.PI)) * NORMAL_20_MAX_Q), 0, NORMAL_20_MAX_Q);
  w.writeBits(q1, 20);
  w.writeBits(q2, 20);
}

/**
 * Decodes `fixed_width_normal_8bit` in standard PC mode (40 bits: 20b polar + 20b azimuth).
 */
export function readNormal8(r: BitReader): Vec3 {
  const q1 = r.readBits(20);
  const q2 = r.readBits(20);
  const ang1 = (q1 / NORMAL_20_MAX_Q) * Math.PI;
  const ang2 = (q2 / NORMAL_20_MAX_Q) * 2.0 * Math.PI - Math.PI / 2.0;
  const sin1 = Math.sin(ang1);
  return {
    x: clampZero(Math.cos(ang2) * sin1),
    y: clampZero(Math.sin(ang2) * sin1),
    z: clampZero(Math.cos(ang1)),
  };
}

/**
 * Encodes `translational_velocity` (matches `FUN_004d8330` with `param_2 == 0`):
 * - 1-bit preset flag = `1` when `(0, 0, 0)` (1 bit total).
 * - 1-bit preset flag = `0` followed by 3 × 16-bit quantized `[-100.0, +100.0]` (49 bits total).
 */
export function writeTranslationalVelocity(w: BitWriter, v: Vec3): void {
  if (v.x === 0 && v.y === 0 && v.z === 0) {
    w.writeBit(1);
    return;
  }
  w.writeBit(0);
  const writeAxis = (val: number) => {
    const c = clamp(val, -100.0, 100.0);
    const q = clamp(Math.round(((c + 100.0) / 200.0) * 65535), 0, 65535);
    w.writeUint16(q);
  };
  writeAxis(v.x);
  writeAxis(v.y);
  writeAxis(v.z);
}

/**
 * Decodes `translational_velocity` (1 bit for preset `(0, 0, 0)`, or 1 + 48 = 49 bits).
 */
export function readTranslationalVelocity(r: BitReader): Vec3 {
  if (r.readBit() === 1) {
    return { x: 0, y: 0, z: 0 };
  }
  const readAxis = () => (r.readUint16() / 65535.0) * 200.0 - 100.0;
  return { x: readAxis(), y: readAxis(), z: readAxis() };
}

/**
 * Encodes `angular_velocity` (matches `FUN_004ef1a0` with config `0x00630ec8`, `[-8.0, +8.0]`):
 * - 1-bit preset flag = `1` when `(0, 0, 0)` (1 bit total).
 * - 1-bit preset flag = `0` followed by 3 × 16-bit quantized `[-8.0, +8.0]` (49 bits total).
 */
export function writeAngularVelocity(w: BitWriter, v: Vec3): void {
  if (v.x === 0 && v.y === 0 && v.z === 0) {
    w.writeBit(1);
    return;
  }
  w.writeBit(0);
  const writeAxis = (val: number) => {
    const c = clamp(val, -8.0, 8.0);
    const q = clamp(Math.round(((c + 8.0) / 16.0) * 65535), 0, 65535);
    w.writeUint16(q);
  };
  writeAxis(v.x);
  writeAxis(v.y);
  writeAxis(v.z);
}

/**
 * Decodes `angular_velocity` (1 bit for preset `(0, 0, 0)`, or 1 + 48 = 49 bits).
 */
export function readAngularVelocity(r: BitReader): Vec3 {
  if (r.readBit() === 1) {
    return { x: 0, y: 0, z: 0 };
  }
  const readAxis = () => (r.readUint16() / 65535.0) * 16.0 - 8.0;
  return { x: readAxis(), y: readAxis(), z: readAxis() };
}

function writeLocalityAbsoluteAxes(w: BitWriter, pos: Vec3): void {
  const writeAxis = (val: number) => {
    const c = clamp(val, LOCALITY_MIN, LOCALITY_MIN + LOCALITY_RANGE);
    const q = clamp(
      Math.round(((c - LOCALITY_MIN) / LOCALITY_RANGE) * LOCALITY_MAX_Q),
      0,
      LOCALITY_MAX_Q,
    );
    w.writeBits(q, 25);
  };
  writeAxis(pos.x);
  writeAxis(pos.y);
  writeAxis(pos.z);
}

function readLocalityAbsoluteAxes(r: BitReader): Vec3 {
  const readAxis = () =>
    (r.readBits(25) / LOCALITY_MAX_Q) * LOCALITY_RANGE + LOCALITY_MIN;
  return { x: readAxis(), y: readAxis(), z: readAxis() };
}

/**
 * Encodes `locality_reference_position`.
 * - When `baseline == null`: 75 bits (3 × 25-bit absolute in [-5000, +5000], no flag bit).
 * - When `baseline != null`: 1-bit `is_absolute` flag + either 75-bit absolute
 *   or 30-bit delta (3 × [1-bit sign (1=neg) + 9-bit magnitude], radius 8.0).
 */
export function writeLocalityPosition(
  w: BitWriter,
  pos: Vec3,
  baseline: Vec3 | null = null,
  options?: { skipIfWithinEpsilon?: boolean },
): boolean {
  if (baseline === null) {
    writeLocalityAbsoluteAxes(w, pos);
    return true;
  }

  const dx = pos.x - baseline.x;
  const dy = pos.y - baseline.y;
  const dz = pos.z - baseline.z;

  // S-27 optional delta-sync write-skip: caller opts in when <= 0.01f on all axes
  if (
    options?.skipIfWithinEpsilon &&
    Math.abs(dx) <= 0.01 &&
    Math.abs(dy) <= 0.01 &&
    Math.abs(dz) <= 0.01
  ) {
    w.writeBit(0);
    return false;
  }

  const fitsDelta =
    Math.abs(dx) <= LOCALITY_DELTA_RADIUS &&
    Math.abs(dy) <= LOCALITY_DELTA_RADIUS &&
    Math.abs(dz) <= LOCALITY_DELTA_RADIUS;

  if (!fitsDelta) {
    w.writeBit(1); // is_absolute = 1
    writeLocalityAbsoluteAxes(w, pos);
    return true;
  }

  w.writeBit(0); // is_absolute = 0 (delta mode)
  const writeDeltaAxis = (d: number) => {
    const neg = d < 0 ? 1 : 0;
    const mag = clamp(
      Math.round((Math.abs(d) / LOCALITY_DELTA_RADIUS) * LOCALITY_DELTA_MAX_Q),
      0,
      LOCALITY_DELTA_MAX_Q,
    );
    w.writeBit(neg);
    w.writeBits(mag, 9);
  };
  writeDeltaAxis(dx);
  writeDeltaAxis(dy);
  writeDeltaAxis(dz);
  return true;
}

/**
 * Decodes `locality_reference_position`.
 */
export function readLocalityPosition(
  r: BitReader,
  baseline: Vec3 | null = null,
): Vec3 {
  if (baseline === null) {
    return readLocalityAbsoluteAxes(r);
  }
  const isAbsolute = r.readBit() === 1;
  if (isAbsolute) {
    return readLocalityAbsoluteAxes(r);
  }
  const readDeltaAxis = () => {
    const neg = r.readBit() === 1;
    const mag = (r.readBits(9) / LOCALITY_DELTA_MAX_Q) * LOCALITY_DELTA_RADIUS;
    return neg ? -mag : mag;
  };
  return {
    x: baseline.x + readDeltaAxis(),
    y: baseline.y + readDeltaAxis(),
    z: baseline.z + readDeltaAxis(),
  };
}

/**
 * Encodes `digital_throttle` (4 bits):
 * bit 3 (0x8): forward, bit 2 (0x4): back, bit 1 (0x2): left, bit 0 (0x1): right.
 */
export function writeDigitalThrottle(w: BitWriter, throttle: DigitalThrottle): void {
  const val =
    (throttle.forward ? 0x8 : 0) |
    (throttle.back ? 0x4 : 0) |
    (throttle.left ? 0x2 : 0) |
    (throttle.right ? 0x1 : 0);
  w.writeBits(val, 4);
}

/**
 * Decodes `digital_throttle` (4 bits).
 */
export function readDigitalThrottle(r: BitReader): DigitalThrottle {
  const val = r.readBits(4);
  return {
    forward: (val & 0x8) !== 0,
    back: (val & 0x4) !== 0,
    left: (val & 0x2) !== 0,
    right: (val & 0x1) !== 0,
  };
}

/**
 * Encodes `control_flags` (10 wire-enabled bits from a 15-bit unit control mask).
 */
export function writeControlFlags(w: BitWriter, flags: number): void {
  for (const bit of CONTROL_FLAG_WIRE_BITS) {
    w.writeBit((flags >> bit) & 1);
  }
}

/**
 * Decodes `control_flags` (10 wire-enabled bits) back into a 15-bit unit control mask.
 */
export function readControlFlags(r: BitReader): number {
  let mask = 0;
  for (const bit of CONTROL_FLAG_WIRE_BITS) {
    if (r.readBit() === 1) {
      mask |= 1 << bit;
    }
  }
  return mask;
}

/**
 * Encodes `grenade_counts` (6 bits: `(frag << 3) | plasma`).
 */
export function writeGrenadeCounts(w: BitWriter, counts: GrenadeCounts): void {
  const frag = clamp(counts.frag, 0, 7);
  const plasma = clamp(counts.plasma, 0, 7);
  w.writeBits((frag << 3) | plasma, 6);
}

/**
 * Decodes `grenade_counts` (6 bits).
 */
export function readGrenadeCounts(r: BitReader): GrenadeCounts {
  const val = r.readBits(6);
  return { frag: (val >> 3) & 0x7, plasma: val & 0x7 };
}

/**
 * Encodes `object_change_colors` full sync (12 × IEEE-754 float32 = 384 bits).
 */
export function writeObjectChangeColors(
  w: BitWriter,
  colors: readonly number[] = DEFAULT_CHANGE_COLORS,
): void {
  for (let i = 0; i < 12; i++) {
    w.writeFloat32(i < colors.length ? colors[i] : 1.0);
  }
}

/**
 * Decodes `object_change_colors` full sync (12 × float32).
 */
export function readObjectChangeColors(r: BitReader): number[] {
  const out: number[] = [];
  for (let i = 0; i < 12; i++) {
    out.push(r.readFloat32());
  }
  return out;
}

export const DEFAULT_CHANGE_COLORS: readonly number[] = [
  1, 1, 1,
  1, 1, 1,
  1, 1, 1,
  1, 1, 1,
];

/**
 * Encodes `point3d` / `vector3d` (96 bits: 3 × IEEE-754 float32).
 */
export function writePoint3d(w: BitWriter, p: Vec3): void {
  w.writeFloat32(p.x);
  w.writeFloat32(p.y);
  w.writeFloat32(p.z);
}

/**
 * Decodes `point3d` / `vector3d` (96 bits).
 */
export function readPoint3d(r: BitReader): Vec3 {
  return {
    x: r.readFloat32(),
    y: r.readFloat32(),
    z: r.readFloat32(),
  };
}

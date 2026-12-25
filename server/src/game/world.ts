/**
 * World state manager: object index allocation, spawn positions, per-player
 * movement integration from `0x0d` inputs, and 30 Hz state-update packet builders.
 */

import { CONTROL_FLAG_CROUCH, CONTROL_FLAG_JUMP, type DigitalThrottle, type Vec3 } from "../net/codecs.js";
import { DEFAULT_BIPED_RADIUS, DEFAULT_STEP_UP_HEIGHT, type SbspFloorSampler } from "./bsp.js";
import type { DecodedClientInput0d } from "./messages.js";

// Exact `matg` player_information (`globals\globals`, reflexive +0x170 -> +0x174)
// values from `maps/bloodgulch.map` consumed by `haloce.exe` `FUN_00560490`:
export const RUN_FORWARD_SPEED = 2.25; // puVar16[0x0d]
export const RUN_BACKWARD_SPEED = 2.0; // puVar16[0x0e]
export const RUN_SIDEWAYS_SPEED = 2.0; // puVar16[0x0f]
export const RUN_ACCEL_PER_SEC = 0.32; // puVar16[0x10]
export const SNEAK_FORWARD_SPEED = 0.9; // puVar16[0x11]
export const SNEAK_BACKWARD_SPEED = 0.65; // puVar16[0x12]
export const SNEAK_SIDEWAYS_SPEED = 0.6; // puVar16[0x13]
export const SNEAK_ACCEL_PER_SEC = 0.16; // puVar16[0x14]
export const AIRBORNE_ACCEL_PER_SEC = 0.035; // puVar16[0x15]

export const WALK_SPEED_PER_TICK = RUN_FORWARD_SPEED / 30; // 0.075 world units/tick
export const BACK_STRAFE_MULT = RUN_BACKWARD_SPEED / RUN_FORWARD_SPEED; // 2.0 / 2.25
export const CROUCH_SPEED_MULT = SNEAK_FORWARD_SPEED / RUN_FORWARD_SPEED; // 0.4
export const GROUND_ACCEL_PER_TICK = RUN_ACCEL_PER_SEC / 30; // 0.32 / 30
export const SNEAK_ACCEL_PER_TICK = SNEAK_ACCEL_PER_SEC / 30; // 0.16 / 30
export const AIR_ACCEL_PER_TICK = AIRBORNE_ACCEL_PER_SEC / 30; // 0.035 / 30

// `characters\cyborg_mp\cyborg_mp` biped tag (`maps/bloodgulch.map`, index 147):
export const CROUCH_TRANSITION_PER_TICK = Math.fround(1 / 6); // bipd+0x4cc = 0x3e2aaaab (0.16666667f)
export const STANDING_HEIGHT = Math.fround(0.7); // bipd+0x424 = 0x3f333333 (0.7f)
export const CROUCH_HEIGHT = Math.fround(0.5); // bipd+0x428 = 0x3f000000 (0.5f)
export const MAX_WALKABLE_NORMAL_Z = Math.fround(0.70710677); // bipd+0x4d0 = 0x3f3504f3 (cos 45 deg)
export const SLOPE_DOWN_START = Math.fround(-0.34202012); // bipd+0x4d4 = 0xbeaf1d43 (-sin 20 deg)
export const SLOPE_DOWN_MAX = Math.fround(-0.70710677); // bipd+0x4d8 = 0xbf3504f3 (-sin 45 deg)
export const SLOPE_DOWN_SCALE = Math.fround(1.25); // bipd+0x364 = 0x3fa00000 (downhill max speed scale)
export const SLOPE_UP_START = Math.fround(0.34202012); // bipd+0x4dc = 0x3eaf1d43 (+sin 20 deg)
export const SLOPE_UP_MAX = Math.fround(0.70710677); // bipd+0x4e0 = 0x3f3504f3 (+sin 45 deg)
export const SLOPE_UP_SCALE = Math.fround(0.65); // bipd+0x370 = 0x3f266666 (uphill min speed scale)
export const JUMP_VELOCITY_PER_TICK = 0.07; // bipd+0x3b4 (FUN_005621b0)
export const JUMP_COOLDOWN_TICKS = 5; // FUN_00562150 requires jumpTimer > 5 (6-tick cooldown)
export const GRAVITY_PER_TICK_SQ = 0.0035651792; // haloce.exe DAT_00637be4 (0x3b69a5c8)
export const TICK_INTERVAL_MS = 33; // ~30 Hz
export const LOCAL_POS_UPDATE_INTERVAL_TICKS = 15; // 500 ms = 2 Hz (verified in halo_move.pcap)

/**
 * Exact uphill/downhill speed multiplier from `haloce.exe` `FUN_00562490`
 * (`0x005629d4..0x00562a6a`) using `cyborg_mp` `bipd` slope thresholds.
 * `dz` is the Z component of the unit movement vector projected onto the ground plane.
 */
export function computeSlopeSpeedScale(dz: number): number {
  if (dz <= SLOPE_DOWN_MAX) {
    return SLOPE_DOWN_SCALE;
  }
  if (dz < SLOPE_DOWN_START) {
    return (
      1.0 +
      ((SLOPE_DOWN_SCALE - 1.0) * (dz - SLOPE_DOWN_START)) / (SLOPE_DOWN_MAX - SLOPE_DOWN_START)
    );
  }
  if (dz >= SLOPE_UP_MAX) {
    return SLOPE_UP_SCALE;
  }
  if (dz > SLOPE_UP_START) {
    return (
      1.0 +
      ((SLOPE_UP_SCALE - 1.0) * (dz - SLOPE_UP_START)) / (SLOPE_UP_MAX - SLOPE_UP_START)
    );
  }
  return 1.0;
}

/**
 * Real `player_starting_locations` extracted from `maps/bloodgulch.map`
 * scenario (`scnr`) tag reflexive at offset `0x354` (72 entries total).
 */
const BLOODGULCH_SPAWN_POINTS: readonly Vec3[] = [
  { x: 98.493, y: -157.639, z: 1.705 }, // slot 0: Red base (facing 1.328)
  { x: 96.822, y: -156.986, z: 1.705 }, // slot 1: Red base (facing 1.571)
  { x: 94.422, y: -156.704, z: 1.704 }, // slot 2: Red base (facing 2.094)
  { x: 91.894, y: -157.781, z: 1.704 }, // slot 3: Red base (facing 2.322)
  { x: 99.185, y: -146.672, z: 0.139 }, // slot 4: Red base exterior
  { x: 100.961, y: -146.249, z: 0.292 }, // slot 5: Red base exterior
  { x: 43.914, y: -80.679, z: 1.704 }, // slot 6: Blue base (facing -1.047)
  { x: 41.539, y: -82.788, z: 1.705 }, // slot 7: Blue base (facing -1.047)
  { x: 38.126, y: -82.837, z: 1.704 }, // slot 8: Blue base (facing -1.995)
  { x: 44.147, y: -77.478, z: 1.705 }, // slot 9: Blue base (facing 0.411)
  { x: 39.59, y: -89.477, z: 0.085 }, // slot 10: Blue base exterior
  { x: 38.027, y: -89.639, z: 0.035 }, // slot 11: Blue base exterior
  { x: 92.336, y: -160.963, z: 1.704 }, // slot 12: Red base
  { x: 93.965, y: -161.083, z: 1.704 }, // slot 13: Red base
  { x: 97.29, y: -163.536, z: 1.704 }, // slot 14: Red base
  { x: 99.343, y: -161.351, z: 1.704 }, // slot 15: Red base
];
const MAX_OBJECT_INDEX = 511; // 9-bit (0..510; 511 = OBJECT_INDEX_NONE)

export interface PlayerWorldState {
  playerIndex: number;
  name: string;
  team: number;
  objectIndex: number;
  position: Vec3;
  floorZ: number;
  groundNx: number;
  groundNy: number;
  groundNz: number;
  vx: number;
  vy: number;
  vz: number;
  crouchScale: number; // puVar4[0x143]: 0 = standing, 1 = crouched
  airborne: boolean;
  jumpTimer: number; // ticks since last jump takeoff; must be > 5 to jump
  wasJumpPressed: boolean;
  yaw: number;
  pitch: number;
  digitalThrottle: DigitalThrottle;
  controlFlags: number;
  weaponIndex: number;
  grenadeIndex: number;
  updateTickCount: number;
  localSeq: number; // 5-bit (incremented only when 0x23 is emitted)
  updateId: number; // 6-bit (most recent 0x0d updateId = N)
  prevUpdateId: number; // 6-bit (previous tick's updateId = N - 1)
  prevPosition: Vec3; // authoritative position from tick N - 1
  inputTickCounter: number; // processed 0x0d tick counter
  remoteSeq: number; // 4-bit
  baselineId: number; // 3-bit
}

export class WorldState {
  private readonly players = new Map<number, PlayerWorldState>();
  private readonly usedObjectIndices = new Set<number>();
  private nextObjectIndex = 1;
  private readonly slayerScoresA = new Array<number>(16).fill(0);
  private readonly slayerScoresB = new Array<number>(16).fill(0);
  private readonly floorSampler: SbspFloorSampler | null;

  constructor(floorSampler: SbspFloorSampler | null = null) {
    this.floorSampler = floorSampler;
  }

  allocateObjectIndex(): number {
    for (let attempt = 0; attempt < MAX_OBJECT_INDEX; attempt++) {
      const idx = this.nextObjectIndex;
      this.nextObjectIndex = (this.nextObjectIndex + 1) % MAX_OBJECT_INDEX;
      if (!this.usedObjectIndices.has(idx)) {
        this.usedObjectIndices.add(idx);
        return idx;
      }
    }
    throw new Error("WorldState: exhausted 9-bit object_index pool");
  }

  freeObjectIndex(objectIndex: number): void {
    this.usedObjectIndices.delete(objectIndex);
  }

  getSpawnPosition(slotIndex: number): Vec3 {
    const pt = BLOODGULCH_SPAWN_POINTS[slotIndex % BLOODGULCH_SPAWN_POINTS.length];
    return { x: pt.x, y: pt.y, z: pt.z };
  }

  spawnPlayer(playerIndex: number, name: string, team: number): PlayerWorldState {
    const existing = this.players.get(playerIndex);
    if (existing) {
      return existing;
    }
    const spawnPos = this.getSpawnPosition(playerIndex);
    const spawnSample = this.floorSampler
      ? this.floorSampler.sampleFloor(spawnPos.x, spawnPos.y, spawnPos.z)
      : null;
    const state: PlayerWorldState = {
      playerIndex,
      name,
      team,
      objectIndex: this.allocateObjectIndex(),
      position: spawnPos,
      floorZ: spawnPos.z,
      groundNx: spawnSample && spawnSample.walkable ? spawnSample.nx : 0,
      groundNy: spawnSample && spawnSample.walkable ? spawnSample.ny : 0,
      groundNz: spawnSample && spawnSample.walkable ? spawnSample.nz : 1,
      vx: 0,
      vy: 0,
      vz: 0,
      crouchScale: 0,
      airborne: false,
      jumpTimer: JUMP_COOLDOWN_TICKS + 1,
      wasJumpPressed: false,
      yaw: 0,
      pitch: 0,
      digitalThrottle: { forward: false, back: false, left: false, right: false },
      controlFlags: 0,
      weaponIndex: 0,
      grenadeIndex: 0,
      updateTickCount: 0,
      localSeq: 0,
      updateId: 0,
      prevUpdateId: 0,
      prevPosition: { x: spawnPos.x, y: spawnPos.y, z: spawnPos.z },
      inputTickCounter: 0,
      remoteSeq: 0,
      baselineId: 0,
    };
    this.players.set(playerIndex, state);
    return state;
  }

  removePlayer(playerIndex: number): PlayerWorldState | null {
    const state = this.players.get(playerIndex);
    if (!state) {
      return null;
    }
    this.freeObjectIndex(state.objectIndex);
    this.players.delete(playerIndex);
    return state;
  }

  getPlayer(playerIndex: number): PlayerWorldState | undefined {
    return this.players.get(playerIndex);
  }

  getAllPlayers(): PlayerWorldState[] {
    return Array.from(this.players.values());
  }

  getSlayerScores(): { scoresA: readonly number[]; scoresB: readonly number[] } {
    return { scoresA: this.slayerScoresA, scoresB: this.slayerScoresB };
  }

  applyInput(playerIndex: number, input: DecodedClientInput0d): void {
    const p = this.players.get(playerIndex);
    if (!p) {
      return;
    }
    p.prevUpdateId = p.updateId;
    p.updateId = input.updateId & 0x3f;
    if (input.updateTickCount !== undefined) p.updateTickCount = input.updateTickCount;
    if (input.controlFlags !== undefined) p.controlFlags = input.controlFlags;
    if (input.yaw !== undefined && Number.isFinite(input.yaw)) p.yaw = input.yaw;
    if (input.pitch !== undefined && Number.isFinite(input.pitch)) p.pitch = input.pitch;
    if (input.digitalThrottle !== undefined) p.digitalThrottle = input.digitalThrottle;
    if (input.weaponIndex !== undefined) p.weaponIndex = input.weaponIndex;
    if (input.grenadeIndex !== undefined) p.grenadeIndex = input.grenadeIndex;
  }

  /**
   * Advances a single player by one 30 Hz tick: ramps horizontal velocity `(vx, vy)`
   * toward the desired velocity from `yaw` / `digitalThrottle` / `controlFlags`
   * (matching `FUN_00560490` + `FUN_00562490`), integrates `(x, y, z)`, and
   * increments rolling `localSeq` / `remoteSeq` while preserving the exact
   * `updateId` from the last received `0x0d`.
   */
  stepPlayer(playerIndex: number): PlayerWorldState | undefined {
    const p = this.players.get(playerIndex);
    if (!p) {
      return undefined;
    }

    // Snapshot tick N - 1 position before integrating tick N.
    p.prevPosition = { x: p.position.x, y: p.position.y, z: p.position.z };

    const onGroundBefore = !p.airborne;
    const crouching = (p.controlFlags & CONTROL_FLAG_CROUCH) !== 0;

    // Normalize 4-bit digital_throttle onto the unit circle (matches haloceded FUN_004d7b60).
    let fwd = (p.digitalThrottle.forward ? 1 : 0) - (p.digitalThrottle.back ? 1 : 0);
    let strafe = (p.digitalThrottle.left ? 1 : 0) - (p.digitalThrottle.right ? 1 : 0);
    const thrLen = Math.hypot(fwd, strafe);
    if (thrLen >= 0.0001) {
      fwd /= thrLen;
      strafe /= thrLen;
    } else {
      fwd = 0;
      strafe = 0;
    }

    // Interpolate run/sneak speeds independently along forward and strafe axes (FUN_00560490).
    const c = p.crouchScale;
    const invC = 1.0 - c;
    const fwdMaxPerSec =
      fwd > 0
        ? SNEAK_FORWARD_SPEED * c + RUN_FORWARD_SPEED * invC
        : SNEAK_BACKWARD_SPEED * c + RUN_BACKWARD_SPEED * invC;
    const strafeMaxPerSec = SNEAK_SIDEWAYS_SPEED * c + RUN_SIDEWAYS_SPEED * invC;

    const localFwd = fwd * (fwdMaxPerSec / 30);
    const localStrafe = strafe * (strafeMaxPerSec / 30);

    // Forward along (cosY, sinY), left strafe along (-sinY, cosY) — matches FUN_00562490.
    const cosY = Math.cos(p.yaw);
    const sinY = Math.sin(p.yaw);
    const horizVx = cosY * localFwd - sinY * localStrafe;
    const horizVy = sinY * localFwd + cosY * localStrafe;

    // Ramp velocity toward desired velocity clamped by ground (lerped run/sneak) or air accel.
    const maxAccel = onGroundBefore
      ? SNEAK_ACCEL_PER_TICK * c + GROUND_ACCEL_PER_TICK * invC
      : AIR_ACCEL_PER_TICK;

    if (onGroundBefore && p.groundNz > 0.0001) {
      // Grounded tangent-plane projection & asymmetric slope scaling (FUN_00562490 0x005627b0..0x00562b21).
      const desiredSpeed = Math.hypot(localFwd, localStrafe);
      let dirX = horizVx;
      let dirY = horizVy;
      let dirZ = -(dirX * p.groundNx + dirY * p.groundNy) / p.groundNz || 0;
      const dirLen = Math.hypot(dirX, dirY, dirZ);
      if (dirLen >= 0.0001) {
        dirX /= dirLen;
        dirY /= dirLen;
        dirZ /= dirLen;
      } else {
        dirX = 0;
        dirY = 0;
        dirZ = 0;
      }

      const scaledSpeed = desiredSpeed * computeSlopeSpeedScale(dirZ);
      const targetVx = dirX * scaledSpeed;
      const targetVy = dirY * scaledSpeed;
      const targetVz = dirZ * scaledSpeed;

      const dvx = targetVx - p.vx;
      const dvy = targetVy - p.vy;
      const dvz = targetVz - p.vz;
      const dvLen = Math.hypot(dvx, dvy, dvz);
      if (dvLen <= maxAccel) {
        p.vx = targetVx;
        p.vy = targetVy;
        p.vz = targetVz;
      } else if (dvLen > 0) {
        const scale = maxAccel / dvLen;
        p.vx += dvx * scale;
        p.vy += dvy * scale;
        p.vz += dvz * scale;
      }
    } else {
      // Airborne branch of FUN_00562490: 2D horizontal velocity ramp only.
      const dvx = horizVx - p.vx;
      const dvy = horizVy - p.vy;
      const dvLen = Math.hypot(dvx, dvy);
      if (dvLen <= maxAccel) {
        p.vx = horizVx;
        p.vy = horizVy;
      } else if (dvLen > 0) {
        const scale = maxAccel / dvLen;
        p.vx += dvx * scale;
        p.vy += dvy * scale;
      }
    }

    // Ramp crouch transition factor puVar4[0x143] by bipd+0x4cc (1/6) per tick (FUN_00560490).
    const prevCrouchScale = p.crouchScale;
    if (crouching) {
      if (1.0 - p.crouchScale <= CROUCH_TRANSITION_PER_TICK) {
        p.crouchScale = 1.0;
      } else {
        p.crouchScale += CROUCH_TRANSITION_PER_TICK;
      }
    } else if (-p.crouchScale >= -CROUCH_TRANSITION_PER_TICK) {
      p.crouchScale = 0.0;
    } else {
      p.crouchScale -= CROUCH_TRANSITION_PER_TICK;
    }
    const deltaCrouchScale = p.crouchScale - prevCrouchScale;

    let nextX = p.position.x + p.vx;
    let nextY = p.position.y + p.vy;

    if (this.floorSampler) {
      // Resolve horizontal wall/steep-face collision for both grounded and airborne movement.
      const capsuleHeight = STANDING_HEIGHT * (1 - p.crouchScale) + CROUCH_HEIGHT * p.crouchScale;
      const wallRes = this.floorSampler.resolveWallCollision(
        p.position,
        { x: nextX, y: nextY, z: p.position.z },
        DEFAULT_BIPED_RADIUS,
        capsuleHeight,
        DEFAULT_STEP_UP_HEIGHT,
      );
      if (wallRes.hit) {
        nextX = wallRes.x;
        nextY = wallRes.y;
        // Clip horizontal velocity along each hit wall normal (v = v - dot(v, n) * n).
        for (const n of wallRes.normals) {
          const dot = p.vx * n.nx + p.vy * n.ny;
          if (dot < 0) {
            p.vx -= dot * n.nx;
            p.vy -= dot * n.ny;
          }
        }
      }

      let sample = this.floorSampler.sampleFloor(
        nextX,
        nextY,
        p.position.z,
        undefined,
        MAX_WALKABLE_NORMAL_Z,
      );
      if (sample && !sample.walkable && sample.z > p.position.z + 0.05) {
        // Steep slope / wall: block horizontal movement into it.
        p.vx = 0;
        p.vy = 0;
        p.vz = 0;
        const currentSample = this.floorSampler.sampleFloor(
          p.position.x,
          p.position.y,
          p.position.z,
          undefined,
          MAX_WALKABLE_NORMAL_Z,
        );
        if (currentSample) {
          p.floorZ = currentSample.z;
          if (currentSample.walkable) {
            p.groundNx = currentSample.nx;
            p.groundNy = currentSample.ny;
            p.groundNz = currentSample.nz;
          }
        }
      } else {
        p.position.x = nextX;
        p.position.y = nextY;
        // When grounded and the center drops away (walking off a ledge), keep the player
        // supported while any point of the cyborg_mp collision cylinder (bipd+0x42c = 0.2)
        // still overlaps a walkable surface at the ledge height.
        if (onGroundBefore && (!sample || p.position.z - sample.z > 0.05)) {
          const footSample = this.floorSampler.sampleFloorFootprint(nextX, nextY, p.position.z, {
            radius: DEFAULT_BIPED_RADIUS,
            epsilon: 0,
            minWalkableNormalZ: MAX_WALKABLE_NORMAL_Z,
          });
          if (footSample && footSample.walkable && footSample.z >= p.position.z - 0.05) {
            sample = footSample;
          }
        }
        if (sample) {
          p.floorZ = sample.z;
          if (sample.walkable) {
            p.groundNx = sample.nx;
            p.groundNy = sample.ny;
            p.groundNz = sample.nz;
          }
        }
      }
    } else {
      p.position.x = nextX;
      p.position.y = nextY;
    }

    // Vertical integration and floor-clamp run FIRST (FUN_00562490).
    // When grounded on a walkable slope, moving downhill lowers floorZ each tick;
    // keep the player stuck to the ramp instead of popping into the airborne branch.
    const dropBelowPrevZ = p.position.z - p.floorZ;
    const slopeStepDown =
      p.groundNz > 0.0001
        ? Math.max(0, -(p.vx * p.groundNx + p.vy * p.groundNy) / p.groundNz)
        : 0;
    const staysGroundedOnSlope =
      onGroundBefore &&
      p.groundNz >= MAX_WALKABLE_NORMAL_Z &&
      dropBelowPrevZ <= Math.max(0.02, Math.abs(p.vz) + 0.01, slopeStepDown + 0.01);

    if (p.airborne) {
      // Airborne branch of FUN_00562490: subtract gravity from vz, then integrate z.
      const prevZ = p.position.z;
      p.vz -= GRAVITY_PER_TICK_SQ;
      p.position.z += p.vz;
      // Airborne crouch-jump height offset (local_614 in FUN_00560490).
      if (Math.abs(deltaCrouchScale) > 0.01) {
        p.position.z += (STANDING_HEIGHT - CROUCH_HEIGHT) * deltaCrouchScale;
      }
      if (this.floorSampler && p.position.z > prevZ) {
        const capsuleHeight = STANDING_HEIGHT * (1 - p.crouchScale) + CROUCH_HEIGHT * p.crouchScale;
        const ceilRes = this.floorSampler.resolveCeilingCollision(
          { x: p.position.x, y: p.position.y, z: prevZ },
          p.position,
          DEFAULT_BIPED_RADIUS,
          capsuleHeight,
        );
        if (ceilRes.hit) {
          p.position.x = ceilRes.x;
          p.position.y = ceilRes.y;
          p.position.z = ceilRes.z;
          // Full 3D velocity slide along each contact plane (haloce.exe FUN_0050a0c0).
          for (const n of ceilRes.normals) {
            const vn = p.vx * n.nx + p.vy * n.ny + p.vz * n.nz;
            if (vn < 0) {
              p.vx -= vn * n.nx;
              p.vy -= vn * n.ny;
              p.vz -= vn * n.nz;
            }
          }
        }
      }
      if (p.position.z <= p.floorZ) {
        p.position.z = p.floorZ;
        p.vz = 0;
        p.airborne = false;
      }
    } else if (dropBelowPrevZ > 0 && !staysGroundedOnSlope) {
      // First tick walking off a ledge (FUN_00562490 LAB_00563504): preserve horizontal
      // velocity, mark airborne, zero vz, and defer gravity until the NEXT tick.
      p.airborne = true;
      p.vz = 0;
    } else {
      p.position.z = p.floorZ;
    }

    // Jump initiation runs AFTER integration (FUN_00560490 -> FUN_00562150 -> FUN_005621b0).
    // FUN_00562150 only increments jumpTimer (obj+0x504, capped at 0x7f) while grounded,
    // and allows jumping whenever the jump button is held (no rising-edge requirement)
    // once jumpTimer > 5.
    const jumpPressed = (p.controlFlags & CONTROL_FLAG_JUMP) !== 0;
    if (!p.airborne) {
      if (p.jumpTimer < 127) {
        p.jumpTimer += 1;
      }
      if (jumpPressed && p.jumpTimer > JUMP_COOLDOWN_TICKS) {
        // FUN_005621b0: set upward velocity to cyborg_mp bipd+0x3b4 (0.07 u/tick), mark
        // airborne, and reset obj+0x504 to 0 WITHOUT modifying z or subtracting gravity.
        if (p.vz < JUMP_VELOCITY_PER_TICK) {
          p.vz = JUMP_VELOCITY_PER_TICK;
        }
        p.airborne = true;
        p.jumpTimer = 0;
      }
    }
    p.wasJumpPressed = jumpPressed;

    p.inputTickCounter += 1;
    p.remoteSeq = (p.remoteSeq + 1) & 0x0f;
    return p;
  }

  /**
   * Emits a `0x23` local-player position update once every 15 processed `0x0d` ticks
   * (500 ms = 2 Hz), advancing the 5-bit `localSeq` only when a packet is sent and
   * carrying tick `N - 1` state (`prevUpdateId`, `prevPosition`).
   */
  consumeLocalPos23Update(
    playerIndex: number,
  ): { localSeq: number; updateId: number; position: Vec3 } | null {
    const p = this.players.get(playerIndex);
    if (!p) {
      return null;
    }
    if (
      p.inputTickCounter === 0 ||
      p.inputTickCounter % LOCAL_POS_UPDATE_INTERVAL_TICKS !== 0
    ) {
      return null;
    }
    p.localSeq = (p.localSeq + 1) & 0x1f;
    return {
      localSeq: p.localSeq,
      updateId: p.prevUpdateId,
      position: { x: p.prevPosition.x, y: p.prevPosition.y, z: p.prevPosition.z },
    };
  }

  /**
   * Advances simulation by one 30 Hz tick for all players without altering `updateId`.
   */
  tick(): void {
    for (const playerIndex of this.players.keys()) {
      this.stepPlayer(playerIndex);
    }
  }

  aimNormal(p: PlayerWorldState): Vec3 {
    const cosP = Math.cos(p.pitch);
    return {
      x: Math.cos(p.yaw) * cosP,
      y: Math.sin(p.yaw) * cosP,
      z: Math.sin(p.pitch),
    };
  }
}

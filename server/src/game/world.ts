/**
 * World state manager: object index allocation, spawn positions, per-player
 * movement integration from `0x0d` inputs, and 30 Hz state-update packet builders.
 */

import { CONTROL_FLAG_CROUCH, CONTROL_FLAG_JUMP, type DigitalThrottle, type Vec3 } from "../net/codecs.js";
import {
  clipVelocityAgainstPlanes,
  DEFAULT_BIPED_RADIUS,
  DEFAULT_STEP_UP_HEIGHT,
  type CeilingNormal,
  type FloorSample,
  type PillHit,
  type SbspFloorSampler,
} from "./bsp.js";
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

export const TICK_DT = Math.fround(1 / 30); // 0.033333335f (haloceded.exe FUN_0050eff0)
export const WALK_SPEED_PER_TICK = Math.fround(RUN_FORWARD_SPEED * TICK_DT); // ~0.075 world units/tick
export const BACK_STRAFE_MULT = Math.fround(RUN_BACKWARD_SPEED / RUN_FORWARD_SPEED); // 2.0 / 2.25
export const CROUCH_SPEED_MULT = Math.fround(SNEAK_FORWARD_SPEED / RUN_FORWARD_SPEED); // 0.4
export const GROUND_ACCEL_PER_TICK = Math.fround(RUN_ACCEL_PER_SEC * TICK_DT); // 0.32 * TICK_DT
export const SNEAK_ACCEL_PER_TICK = Math.fround(SNEAK_ACCEL_PER_SEC * TICK_DT); // 0.16 * TICK_DT
export const AIR_ACCEL_PER_TICK = Math.fround(AIRBORNE_ACCEL_PER_SEC * TICK_DT); // 0.035 * TICK_DT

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
export const JUMP_VELOCITY_PER_TICK = Math.fround(0.07); // bipd+0x3b4 (FUN_00510d10 / FUN_005621b0)
export const JUMP_COOLDOWN_TICKS = 5; // FUN_00510cb0 / FUN_00562150 requires jumpTimer > 5 (6-tick cooldown)
export const GRAVITY_PER_TICK_SQ = Math.fround(0.0035651792); // haloceded.exe _DAT_005ad5bc / haloce.exe DAT_00637be4 (0x3b69a5c8)
export const GROUND_STICK_BIAS = Math.fround(0.0078125); // haloceded.exe DAT_0056b088 (1/128)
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
  crouchBlocked: boolean; // param_2[1] / outputFlags & 4: uncrouch blocked by ceiling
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
      crouchBlocked: false,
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
   * Advances a single player by one 30 Hz tick matching `haloceded.exe`
   * `FUN_0050eff0` -> `FUN_00510ff0` -> `FUN_004f08f0`/`FUN_004f00f0` ->
   * `FUN_00510cb0`/`FUN_00510d10`:
   *
   * 1. Snapshot start-of-tick `crouchScale` and compute sweep `pillHeight`.
   * 2. Compute desired velocity & clamp acceleration from start-of-tick
   *    `crouchScale`; apply gravity if airborne BEFORE sweep; ramp
   *    `crouchScale` and compute airborne crouch-shift offset `local614`.
   * 3. Sweep `sweepDisp = (vx, vy, vz + local614)` using start-of-tick
   *    `pillHeight` against unified 3D wall + underside/ceiling contacts
   *    (1-plane slide, 2-plane crease, 3-plane stop), then subtract `local614`
   *    back out of `p.vz`.
   * 4. Check standing headroom when uncrouching (if blocked, stay crouched and
   *    skip jump step), then run jump timer & ground-normal takeoff impulse.
   */
  stepPlayer(playerIndex: number): PlayerWorldState | undefined {
    const p = this.players.get(playerIndex);
    if (!p) {
      return undefined;
    }

    // Step 1: Start-of-tick snapshot (position, ground state, crouchScale, pillHeight).
    const prevPos: Vec3 = { x: p.position.x, y: p.position.y, z: p.position.z };
    p.prevPosition = prevPos;

    const onGroundBefore = !p.airborne;
    const crouching = (p.controlFlags & CONTROL_FLAG_CROUCH) !== 0;
    const startCrouchScale = Math.fround(p.crouchScale);
    const invC = Math.fround(1.0 - startCrouchScale);
    const pillHeight = Math.fround(
      STANDING_HEIGHT + Math.fround(Math.fround(CROUCH_HEIGHT - STANDING_HEIGHT) * startCrouchScale),
    );

    // Step 2: Desired velocity, acceleration clamp, airborne gravity BEFORE sweep,
    // and crouch ramp + local614 displacement.
    // Normalize 4-bit digital_throttle onto the unit circle (matches haloceded FUN_004d7b60).
    let fwd = (p.digitalThrottle.forward ? 1 : 0) - (p.digitalThrottle.back ? 1 : 0);
    let strafe = (p.digitalThrottle.left ? 1 : 0) - (p.digitalThrottle.right ? 1 : 0);
    const thrLen = Math.hypot(fwd, strafe);
    if (thrLen >= 0.0001) {
      fwd = Math.fround(fwd / thrLen);
      strafe = Math.fround(strafe / thrLen);
    } else {
      fwd = 0;
      strafe = 0;
    }

    // Interpolate run/sneak speeds independently along forward and strafe axes (FUN_0050eff0).
    const fwdMaxPerSec =
      fwd > 0
        ? Math.fround(
            Math.fround(SNEAK_FORWARD_SPEED * startCrouchScale) +
              Math.fround(RUN_FORWARD_SPEED * invC),
          )
        : Math.fround(
            Math.fround(SNEAK_BACKWARD_SPEED * startCrouchScale) +
              Math.fround(RUN_BACKWARD_SPEED * invC),
          );
    const strafeMaxPerSec = Math.fround(
      Math.fround(SNEAK_SIDEWAYS_SPEED * startCrouchScale) +
        Math.fround(RUN_SIDEWAYS_SPEED * invC),
    );

    const localFwd = Math.fround(Math.fround(fwd * fwdMaxPerSec) * TICK_DT);
    const localStrafe = Math.fround(Math.fround(strafe * strafeMaxPerSec) * TICK_DT);

    // Forward along (cosY, sinY), left strafe along (-sinY, cosY) — matches FUN_00510ff0.
    const cosY = Math.fround(Math.cos(p.yaw));
    const sinY = Math.fround(Math.sin(p.yaw));
    const horizVx = Math.fround(Math.fround(cosY * localFwd) - Math.fround(sinY * localStrafe));
    const horizVy = Math.fround(Math.fround(sinY * localFwd) + Math.fround(cosY * localStrafe));

    // Ramp velocity toward desired velocity clamped by ground (lerped run/sneak) or air accel.
    const maxAccel = onGroundBefore
      ? Math.fround(
          Math.fround(SNEAK_ACCEL_PER_TICK * startCrouchScale) +
            Math.fround(GROUND_ACCEL_PER_TICK * invC),
        )
      : AIR_ACCEL_PER_TICK;

    if (onGroundBefore && p.groundNz > 0.0001) {
      // Grounded tangent-plane projection & asymmetric slope scaling (FUN_00510ff0).
      const desiredSpeed = Math.fround(Math.hypot(localFwd, localStrafe));
      let dirX = horizVx;
      let dirY = horizVy;
      let dirZ = -(dirX * p.groundNx + dirY * p.groundNy) / p.groundNz || 0;
      const dirLen = Math.hypot(dirX, dirY, dirZ);
      if (dirLen >= 0.0001) {
        dirX = Math.fround(dirX / dirLen);
        dirY = Math.fround(dirY / dirLen);
        dirZ = Math.fround(dirZ / dirLen);
      } else {
        dirX = 0;
        dirY = 0;
        dirZ = 0;
      }

      const scaledSpeed = Math.fround(desiredSpeed * Math.fround(computeSlopeSpeedScale(dirZ)));
      const targetVx = Math.fround(dirX * scaledSpeed);
      const targetVy = Math.fround(dirY * scaledSpeed);
      const targetVz = Math.fround(dirZ * scaledSpeed);

      const dvx = Math.fround(targetVx - p.vx);
      const dvy = Math.fround(targetVy - p.vy);
      const dvz = Math.fround(targetVz - p.vz);
      const dvLen = Math.hypot(dvx, dvy, dvz);
      if (dvLen <= maxAccel) {
        p.vx = targetVx;
        p.vy = targetVy;
        p.vz = targetVz;
      } else if (dvLen > 0) {
        const scale = Math.fround(maxAccel / dvLen);
        p.vx = Math.fround(p.vx + Math.fround(dvx * scale));
        p.vy = Math.fround(p.vy + Math.fround(dvy * scale));
        p.vz = Math.fround(p.vz + Math.fround(dvz * scale));
      }
    } else {
      // Airborne branch of FUN_00510ff0: 2D horizontal velocity ramp, then
      // subtract gravity (-_DAT_005ad5bc) BEFORE collision sweep.
      const dvx = Math.fround(horizVx - p.vx);
      const dvy = Math.fround(horizVy - p.vy);
      const dvLen = Math.hypot(dvx, dvy);
      if (dvLen <= maxAccel) {
        p.vx = horizVx;
        p.vy = horizVy;
      } else if (dvLen > 0) {
        const scale = Math.fround(maxAccel / dvLen);
        p.vx = Math.fround(p.vx + Math.fround(dvx * scale));
        p.vy = Math.fround(p.vy + Math.fround(dvy * scale));
      }
      if (p.airborne) {
        p.vz = Math.fround(p.vz - GRAVITY_PER_TICK_SQ);
      }
    }

    // Ramp crouch transition factor puVar4[0x143] by bipd+0x4cc (1/6) per tick (FUN_0050eff0).
    let nextCrouchScale = startCrouchScale;
    let deltaCrouchScale = 0;
    if (crouching) {
      const rem = Math.fround(1.0 - startCrouchScale);
      if (rem <= CROUCH_TRANSITION_PER_TICK) {
        nextCrouchScale = 1.0;
        deltaCrouchScale = rem;
      } else {
        nextCrouchScale = Math.fround(startCrouchScale + CROUCH_TRANSITION_PER_TICK);
        deltaCrouchScale = CROUCH_TRANSITION_PER_TICK;
      }
    } else {
      const rem = Math.fround(-startCrouchScale);
      if (rem >= -CROUCH_TRANSITION_PER_TICK) {
        nextCrouchScale = 0.0;
        deltaCrouchScale = rem;
      } else {
        nextCrouchScale = Math.fround(startCrouchScale - CROUCH_TRANSITION_PER_TICK);
        deltaCrouchScale = Math.fround(-CROUCH_TRANSITION_PER_TICK);
      }
    }
    p.crouchScale = nextCrouchScale;

    // Airborne crouch-jump height offset (local_614 in FUN_0050eff0).
    const local614 =
      p.airborne && Math.abs(deltaCrouchScale) > 0.01
        ? Math.fround(Math.fround(STANDING_HEIGHT - CROUCH_HEIGHT) * deltaCrouchScale)
        : 0;

    // Step 3: Unified 3D sweep with local614 folded into sweepDisp.z using the
    // start-of-tick pillHeight, then subtract local614 back out of p.vz.
    // When grounded (onGroundBefore), subtract DAT_0056b088 (0.0078125f = 1/128)
    // along n_ground BEFORE calling resolvePillCollision (haloceded.exe FUN_00510ff0
    // 0x00511681). This presses the capsule into walkable slopes on downhill ticks so
    // it stays grounded cleanly, while naturally carrying -0.0078125 * n_ground into
    // outVel/outPos when walking off a ledge and hitting nothing.
    const stickBiasX = onGroundBefore ? Math.fround(p.groundNx * GROUND_STICK_BIAS) : 0;
    const stickBiasY = onGroundBefore ? Math.fround(p.groundNy * GROUND_STICK_BIAS) : 0;
    const stickBiasZ = onGroundBefore ? Math.fround(p.groundNz * GROUND_STICK_BIAS) : 0;
    const sweepDisp = {
      x: Math.fround(p.vx - stickBiasX),
      y: Math.fround(p.vy - stickBiasY),
      z: Math.fround(Math.fround(p.vz + local614) - stickBiasZ),
    };

    let lastHits: PillHit[] = [];
    let pillNormals: CeilingNormal[] = [];
    let lastFloorSample: FloorSample | null = null;
    let supportedOnLedgeEdge = false;
    let clampedToWalkableFloor = false;
    let walkablePillHit: PillHit | null = null;
    let pillHit = false;
    let liftedOffFloor = false;
    let pillNextZ = prevPos.z;

    if (this.floorSampler) {
      // Before running the 3D capsule sweep, clamp descending airborne sweeps against
      // any walkable floor crossed directly beneath the biped during this tick so the
      // pill lands on top instead of sinking inside a rock/boulder and getting shoved
      // sideways by its side walls. When the 1D ray misses (e.g. a rock edge),
      // resolvePillCollision tests walkable floorTris in 3D via floorGrid.
      if (p.airborne && sweepDisp.z < 0) {
        const destX = Math.fround(prevPos.x + sweepDisp.x);
        const destY = Math.fround(prevPos.y + sweepDisp.y);
        const preFloor =
          this.floorSampler.sampleFloor(
            destX,
            destY,
            prevPos.z,
            undefined,
            MAX_WALKABLE_NORMAL_Z,
          ) ??
          this.floorSampler.sampleFloor(
            prevPos.x,
            prevPos.y,
            prevPos.z,
            undefined,
            MAX_WALKABLE_NORMAL_Z,
          );
        if (
          preFloor &&
          preFloor.walkable &&
          preFloor.nz >= MAX_WALKABLE_NORMAL_Z &&
          prevPos.z >= preFloor.z - 1e-4 &&
          prevPos.z + sweepDisp.z < preFloor.z
        ) {
          sweepDisp.z = Math.fround(preFloor.z - prevPos.z);
          clampedToWalkableFloor = true;
        }
      }

      const pillRes = this.floorSampler.resolvePillCollision(
        prevPos,
        sweepDisp,
        DEFAULT_BIPED_RADIUS,
        pillHeight,
        onGroundBefore ? DEFAULT_STEP_UP_HEIGHT : 0,
        !clampedToWalkableFloor,
      );
      lastHits = pillRes.hits;
      pillNormals = pillRes.normals;
      pillHit = pillRes.hit;
      for (const hit of lastHits) {
        if (hit.nz >= MAX_WALKABLE_NORMAL_Z) {
          if (!walkablePillHit || hit.nz > walkablePillHit.nz) {
            walkablePillHit = hit;
          }
        }
      }
      const nextX = Math.fround(pillRes.x);
      const nextY = Math.fround(pillRes.y);
      const nextZ = Math.fround(pillRes.z);
      pillNextZ = nextZ;

      if (pillRes.hit) {
        const cvx = Math.fround(pillRes.outVx);
        const cvy = Math.fround(pillRes.outVy);
        const cvz = Math.fround(Math.fround(pillRes.outVz) - local614);
        p.vx = Math.abs(cvx) < 1e-7 ? 0 : cvx;
        p.vy = Math.abs(cvy) < 1e-7 ? 0 : cvy;
        p.vz = Math.abs(cvz) < 1e-7 ? 0 : cvz;
      } else {
        p.vx = Math.fround(sweepDisp.x);
        p.vy = Math.fround(sweepDisp.y);
        p.vz = Math.fround(sweepDisp.z - local614);
      }

      p.position.x = nextX;
      p.position.y = nextY;
      if (p.airborne || walkablePillHit) {
        p.position.z = nextZ;
      }

      let sample = this.floorSampler.sampleFloor(
        nextX,
        nextY,
        prevPos.z,
        undefined,
        MAX_WALKABLE_NORMAL_Z,
      );
      // Do not snap z up onto a non-walkable triangle (nz < cos 45 deg);
      // resolvePillCollision + grounded crease clipping handle tangential sliding.
      if (sample && !sample.walkable && sample.z > prevPos.z + 0.05) {
        sample = null;
      }
      // When grounded and the center drops away (walking off a ledge), query the
      // lower hemisphere (center = (nextX, nextY, prevPos.z + r), r = 0.2) against
      // nearby walkable floor triangles (FUN_00510ff0 + FUN_004ed420). This dips z
      // smoothly over the edge and tilts the ground normal until n.z < cos 45 deg
      // (horizDist > r * sin 45 deg ~= 0.1414), at which point supportSample is null
      // and the biped detaches to airborne = true.
      if (
        onGroundBefore &&
        (!sample ||
          (!walkablePillHit && prevPos.z - sample.z > 0.05) ||
          prevPos.z - sample.z > Math.max(0.15, Math.abs(p.vz) + 0.05))
      ) {
        const supportSample = this.floorSampler.sampleWalkableFloorSupport(
          nextX,
          nextY,
          prevPos.z,
          DEFAULT_BIPED_RADIUS,
          undefined,
          MAX_WALKABLE_NORMAL_Z,
        );
        if (supportSample) {
          sample = supportSample;
          supportedOnLedgeEdge = true;
          p.position.z = Math.fround(supportSample.z);
          // Do NOT overwrite p.groundNx/Ny/Nz with the rolled sphere-vs-edge
          // normal here: feeding it back into slope-tangent velocity projection
          // and the DAT_0056b088 stick bias compounds on flat 90-degree roof
          // edges into a phantom downward dive (~-0.04) and horizontal slowdown.
        }
      }
      if (sample) {
        p.floorZ = sample.z;
        if (sample.walkable && !walkablePillHit && !supportedOnLedgeEdge) {
          p.groundNx = sample.nx;
          p.groundNy = sample.ny;
          p.groundNz = sample.nz;
        }
      } else {
        // No floor directly beneath center and no walkable lower-hemisphere edge support.
        // Clear floorZ so the biped detaches cleanly and never re-lands in mid-air over a gap.
        p.floorZ = -Infinity;
      }
      lastFloorSample = sample;
      if (
        onGroundBefore &&
        lastHits.length === 0 &&
        !supportedOnLedgeEdge &&
        nextZ > p.floorZ + 1e-4
      ) {
        p.position.z = nextZ;
        liftedOffFloor = true;
      }
    } else {
      // No floorSampler (infinite flat plane test mode): do not carry the
      // DAT_0056b088 pre-sweep ground-stick bias into persistent velocity.
      p.position.x = Math.fround(prevPos.x + p.vx);
      p.position.y = Math.fround(prevPos.y + p.vy);
      if (p.airborne) {
        p.position.z = Math.fround(prevPos.z + Math.fround(p.vz + local614));
      }
      p.vz = Math.fround(p.vz);
    }

    // Floor clamping / ledge step-off (FUN_00510ff0).
    // When grounded on a walkable slope or resting on a walkable lower-hemisphere
    // edge contact (n.z >= cos 45 deg), keep the player stuck instead of popping
    // into the airborne branch early.
    const dropBelowPrevZ = prevPos.z - p.floorZ;
    const slopeStepDown =
      p.groundNz > 0.0001
        ? Math.max(0, -(p.vx * p.groundNx + p.vy * p.groundNy) / p.groundNz)
        : 0;
    const staysGroundedOnSlope =
      walkablePillHit !== null ||
      supportedOnLedgeEdge ||
      (onGroundBefore &&
        p.groundNz >= MAX_WALKABLE_NORMAL_Z &&
        dropBelowPrevZ <= Math.max(0.02, Math.abs(p.vz) + 0.01, slopeStepDown + 0.01));

    if (p.airborne) {
      if (walkablePillHit) {
        p.airborne = false;
        p.groundNx = Math.fround(walkablePillHit.nx);
        p.groundNy = Math.fround(walkablePillHit.ny);
        p.groundNz = Math.fround(walkablePillHit.nz);
        // Keep the clipped slope-tangent velocity; only remove any residual
        // velocity directed into the walkable contact plane.
        const vn = p.vx * p.groundNx + p.vy * p.groundNy + p.vz * p.groundNz;
        if (vn < 0) {
          p.vx = Math.fround(p.vx - Math.fround(vn * p.groundNx));
          p.vy = Math.fround(p.vy - Math.fround(vn * p.groundNy));
          p.vz = Math.fround(p.vz - Math.fround(vn * p.groundNz));
        }
      } else if (
        p.position.z <= p.floorZ ||
        (clampedToWalkableFloor && p.position.z <= Math.fround(p.floorZ) + 1e-6)
      ) {
        p.position.z = Math.fround(p.floorZ);
        p.vz = 0;
        p.airborne = false;
      }
    } else if (walkablePillHit && !supportedOnLedgeEdge) {
      // Grounded 3D walkable contact resolved by resolvePillCollision:
      // keep airborne = false, update ground normal from the contact, keep the
      // clipped tangent velocity (do NOT clobber vz = 0 on slopes), and keep
      // the 3D capsule resting height nextZ (do NOT snap down to sampleFloor's
      // 1D z_ray).
      p.airborne = false;
      p.groundNx = Math.fround(walkablePillHit.nx);
      p.groundNy = Math.fround(walkablePillHit.ny);
      p.groundNz = Math.fround(walkablePillHit.nz);
    } else if (liftedOffFloor) {
      // Grounded lift-off (haloceded.exe FUN_00510ff0 sVar12 == 0): when the
      // sweep returns no walkable contact and the capsule lifted above floorZ
      // (e.g. cresting a steep ramp with vz > 1/128), transition to airborne
      // preserving post-sweep pos and vel so gravity lands it cleanly.
      p.airborne = true;
    } else if (dropBelowPrevZ > 0 && !staysGroundedOnSlope) {
      // First tick walking off a ledge (haloceded.exe FUN_00510ff0 0x00511681):
      // The 0.0078125f (1/128, DAT_0056b088) ground-stick bias along the prior
      // ground normal was already subtracted from sweepDisp before the sweep and
      // carried into p.vx/p.vy/p.vz when no contact was hit.
      // Gravity (_DAT_005ad5bc) is deferred until the next tick.
      p.airborne = true;
      p.position.z = Math.fround(prevPos.z + p.vz);
    } else {
      const clampedZ = Math.fround(p.floorZ);
      p.position.z = clampedZ;
      if (onGroundBefore && !walkablePillHit && Number.isFinite(clampedZ) && pillNextZ > clampedZ) {
        const dz = pillNextZ - clampedZ;
        for (const hit of lastHits) {
          if (hit.nz > 0 && hit.nz < MAX_WALKABLE_NORMAL_Z) {
            const horizSq = hit.nx * hit.nx + hit.ny * hit.ny;
            if (horizSq > 1e-6) {
              const push = (dz * hit.nz) / horizSq;
              p.position.x = Math.fround(p.position.x + Math.fround(hit.nx * push));
              p.position.y = Math.fround(p.position.y + Math.fround(hit.ny * push));
            }
          }
        }
      }
    }

    // Grounded 2-plane crease clip (FUN_004f00f0): when staying grounded after
    // hitting a sloped wall/rock (nz > 0), include the inverted active ground
    // plane normal so velocity slides along cross(n_ground, n_hit) instead of
    // keeping phantom upward vz that starves the 3D maxAccel clamp.
    if (onGroundBefore && !p.airborne && pillNormals.length > 0 && p.groundNz > 0.0001) {
      const hasNonWalkableHit = pillNormals.some((n) => n.nz < MAX_WALKABLE_NORMAL_Z);
      if (hasNonWalkableHit) {
        const negGround: CeilingNormal = {
          nx: -p.groundNx,
          ny: -p.groundNy,
          nz: -p.groundNz,
        };
        const groundedClip = clipVelocityAgainstPlanes(sweepDisp, [...pillNormals, negGround]);
        p.vx = Math.fround(groundedClip.vx) || 0;
        p.vy = Math.fround(groundedClip.vy) || 0;
        const clippedVz = Math.fround(groundedClip.vz - local614);
        p.vz = Math.abs(clippedVz) < 1e-7 ? 0 : clippedVz;
        if (Number.isFinite(p.floorZ) && p.position.z > p.floorZ && Math.abs(p.groundNz - 1) < 1e-4) {
          p.position.z = Math.fround(p.floorZ);
        } else if (Math.abs(p.position.z) < 1e-7 && p.floorZ === 0) {
          p.position.z = 0;
        }
      }
    }

    void pillHit;

    // Step 4: Uncrouch headroom check (outputFlags & 4 in FUN_00510ff0).
    // When crouchScale != 0 and crouch is released, verify standing-height clearance
    // against ceiling geometry. If blocked, stay crouched and skip jump step.
    let crouchBlocked = false;
    if (p.crouchScale !== 0 && !crouching && this.floorSampler) {
      if (
        !this.floorSampler.hasStandingHeadroom(
          p.position,
          DEFAULT_BIPED_RADIUS,
          STANDING_HEIGHT,
        )
      ) {
        crouchBlocked = true;
        p.crouchScale = startCrouchScale;
      }
    }
    p.crouchBlocked = crouchBlocked;

    // Jump initiation runs AFTER integration & headroom check
    // (FUN_0050eff0 -> FUN_00510cb0 -> FUN_00510d10).
    // Skipped when crouchBlocked (outputFlags & 4).
    const jumpPressed = (p.controlFlags & CONTROL_FLAG_JUMP) !== 0;
    if (!crouchBlocked && !p.airborne) {
      if (p.jumpTimer < 127) {
        p.jumpTimer += 1;
      }
      if (jumpPressed && p.jumpTimer > JUMP_COOLDOWN_TICKS) {
        // FUN_00510d10: apply (jumpVel - dot(v, up)) * up along the object's up vector
        // obj+0x80..88 = (0, 0, 1) for a biped — NOT the ground surface normal.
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

    if (process.env.DEBUG_COLLISION === "1") {
      const floorSrc = lastFloorSample?.source ?? "none";
      if (
        lastHits.length > 0 ||
        floorSrc.startsWith("scen:") ||
        crouchBlocked ||
        p.airborne ||
        p.airborne === onGroundBefore
      ) {
        const floorNz = lastFloorSample ? lastFloorSample.nz.toFixed(3) : "n/a";
        const floorZ = lastFloorSample ? lastFloorSample.z.toFixed(3) : p.floorZ.toFixed(3);
        const hitStr = lastHits
          .map(
            (h) =>
              `${h.source ?? "?"} n=(${h.nx.toFixed(2)},${h.ny.toFixed(2)},${h.nz.toFixed(2)}) int=${h.isInterior ? 1 : 0}`,
          )
          .join(", ");
        console.log(
          `[COLL] tick=${p.inputTickCounter} pos=(${p.position.x.toFixed(3)},${p.position.y.toFixed(3)},${p.position.z.toFixed(3)}) vel=(${p.vx.toFixed(4)},${p.vy.toFixed(4)},${p.vz.toFixed(4)}) crouch=${p.crouchScale.toFixed(2)} air=${p.airborne ? 1 : 0} floor=${floorSrc}(nz=${floorNz},z=${floorZ}) hits=[${hitStr}]`,
        );
      }
    }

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

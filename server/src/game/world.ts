/**
 * World state manager: object index allocation, spawn positions, per-player
 * movement integration from `0x0d` inputs, and 30 Hz state-update packet builders.
 */

import { CONTROL_FLAG_CROUCH, CONTROL_FLAG_JUMP, type DigitalThrottle, type Vec3 } from "../net/codecs.js";
import type { SbspFloorSampler } from "./bsp.js";
import type { DecodedClientInput0d } from "./messages.js";

export const WALK_SPEED_PER_TICK = 0.075; // 2.25 world units/s at 30 Hz
export const BACK_STRAFE_MULT = 2.0 / 2.25; // ~0.8889 (2.0 world units/s)
export const CROUCH_SPEED_MULT = 0.5;
export const GROUND_ACCEL_PER_TICK = 0.32 / 30; // FUN_00560490 local_52c (0.32f) / 30 Hz
export const JUMP_VELOCITY_PER_TICK = 0.175; // initial vertical impulse per 30 Hz tick
export const GRAVITY_PER_TICK_SQ = 0.0116; // ~10.4 world units/s^2 at 30 Hz
export const TICK_INTERVAL_MS = 33; // ~30 Hz
export const LOCAL_POS_UPDATE_INTERVAL_TICKS = 15; // 500 ms = 2 Hz (verified in halo_move.pcap)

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
  vx: number;
  vy: number;
  vz: number;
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
    const state: PlayerWorldState = {
      playerIndex,
      name,
      team,
      objectIndex: this.allocateObjectIndex(),
      position: spawnPos,
      floorZ: spawnPos.z,
      vx: 0,
      vy: 0,
      vz: 0,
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

    const fwd = (p.digitalThrottle.forward ? 1 : 0) - (p.digitalThrottle.back ? 1 : 0);
    const strafe = (p.digitalThrottle.left ? 1 : 0) - (p.digitalThrottle.right ? 1 : 0);

    let desiredVx = 0;
    let desiredVy = 0;
    if (fwd !== 0 || strafe !== 0) {
      const cosY = Math.cos(p.yaw);
      const sinY = Math.sin(p.yaw);
      // Forward along (cosY, sinY), left strafe along (-sinY, cosY) — matches FUN_00562490
      const dx = fwd * cosY - strafe * sinY;
      const dy = fwd * sinY + strafe * cosY;
      const len = Math.hypot(dx, dy);
      if (len > 0) {
        let speed = WALK_SPEED_PER_TICK;
        if (fwd < 0 || (fwd === 0 && strafe !== 0)) {
          speed *= BACK_STRAFE_MULT;
        }
        if ((p.controlFlags & CONTROL_FLAG_CROUCH) !== 0) {
          speed *= CROUCH_SPEED_MULT;
        }
        desiredVx = (dx / len) * speed;
        desiredVy = (dy / len) * speed;
      }
    }

    // Ramp (vx, vy) toward desired velocity clamped by GROUND_ACCEL_PER_TICK (FUN_00562490)
    const dvx = desiredVx - p.vx;
    const dvy = desiredVy - p.vy;
    const dvLen = Math.hypot(dvx, dvy);
    if (dvLen <= GROUND_ACCEL_PER_TICK) {
      p.vx = desiredVx;
      p.vy = desiredVy;
    } else if (dvLen > 0) {
      const scale = GROUND_ACCEL_PER_TICK / dvLen;
      p.vx += dvx * scale;
      p.vy += dvy * scale;
    }

    const nextX = p.position.x + p.vx;
    const nextY = p.position.y + p.vy;

    if (this.floorSampler) {
      const sample = this.floorSampler.sampleFloorFootprint(nextX, nextY, p.position.z);
      if (sample && !sample.walkable && sample.z > p.position.z + 0.05) {
        // Steep slope / wall: block horizontal movement into it.
        p.vx = 0;
        p.vy = 0;
        const currentSample = this.floorSampler.sampleFloorFootprint(
          p.position.x,
          p.position.y,
          p.position.z,
        );
        if (currentSample) {
          p.floorZ = currentSample.z;
        }
      } else {
        p.position.x = nextX;
        p.position.y = nextY;
        if (sample) {
          p.floorZ = sample.z;
        }
      }
    } else {
      p.position.x = nextX;
      p.position.y = nextY;
    }

    const jumpPressed = (p.controlFlags & CONTROL_FLAG_JUMP) !== 0;
    const onGround = p.position.z <= p.floorZ && p.vz <= 0;
    if (jumpPressed && !p.wasJumpPressed && onGround) {
      p.vz = JUMP_VELOCITY_PER_TICK;
    }
    p.wasJumpPressed = jumpPressed;

    if (!onGround || p.vz > 0) {
      p.position.z += p.vz;
      p.vz -= GRAVITY_PER_TICK_SQ;
      if (p.position.z <= p.floorZ) {
        p.position.z = p.floorZ;
        p.vz = 0;
      }
    } else {
      p.position.z = p.floorZ;
    }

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

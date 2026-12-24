/**
 * World state manager: object index allocation, spawn positions, per-player
 * movement integration from `0x0d` inputs, and 30 Hz state-update packet builders.
 */

import type { DigitalThrottle, Vec3 } from "../net/codecs.js";
import type { DecodedClientInput0d } from "./messages.js";

export const WALK_SPEED_PER_TICK = 0.075; // world units per 30 Hz tick
export const TICK_INTERVAL_MS = 33; // ~30 Hz

const DEFAULT_SPAWN_ORIGIN: Vec3 = { x: 65.0, y: -120.0, z: 2.0 };
const MAX_OBJECT_INDEX = 511; // 9-bit (0..510; 511 = OBJECT_INDEX_NONE)

export interface PlayerWorldState {
  playerIndex: number;
  name: string;
  team: number;
  objectIndex: number;
  position: Vec3;
  yaw: number;
  pitch: number;
  digitalThrottle: DigitalThrottle;
  controlFlags: number;
  weaponIndex: number;
  grenadeIndex: number;
  updateTickCount: number;
  localSeq: number; // 5-bit
  updateId: number; // 6-bit
  remoteSeq: number; // 4-bit
  baselineId: number; // 3-bit
}

export class WorldState {
  private readonly players = new Map<number, PlayerWorldState>();
  private readonly usedObjectIndices = new Set<number>();
  private nextObjectIndex = 1;
  private readonly slayerScoresA = new Array<number>(16).fill(0);
  private readonly slayerScoresB = new Array<number>(16).fill(0);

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
    const col = slotIndex % 4;
    const row = Math.floor(slotIndex / 4);
    return {
      x: DEFAULT_SPAWN_ORIGIN.x + col * 3.0,
      y: DEFAULT_SPAWN_ORIGIN.y + row * 3.0,
      z: DEFAULT_SPAWN_ORIGIN.z,
    };
  }

  spawnPlayer(playerIndex: number, name: string, team: number): PlayerWorldState {
    const existing = this.players.get(playerIndex);
    if (existing) {
      return existing;
    }
    const state: PlayerWorldState = {
      playerIndex,
      name,
      team,
      objectIndex: this.allocateObjectIndex(),
      position: this.getSpawnPosition(playerIndex),
      yaw: 0,
      pitch: 0,
      digitalThrottle: { forward: false, back: false, left: false, right: false },
      controlFlags: 0,
      weaponIndex: 0,
      grenadeIndex: 0,
      updateTickCount: 0,
      localSeq: 0,
      updateId: 0,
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
    if (input.updateTickCount !== undefined) p.updateTickCount = input.updateTickCount;
    if (input.controlFlags !== undefined) p.controlFlags = input.controlFlags;
    if (input.yaw !== undefined && Number.isFinite(input.yaw)) p.yaw = input.yaw;
    if (input.pitch !== undefined && Number.isFinite(input.pitch)) p.pitch = input.pitch;
    if (input.digitalThrottle !== undefined) p.digitalThrottle = input.digitalThrottle;
    if (input.weaponIndex !== undefined) p.weaponIndex = input.weaponIndex;
    if (input.grenadeIndex !== undefined) p.grenadeIndex = input.grenadeIndex;
  }

  /**
   * Advances simulation by one 30 Hz tick: integrates player (x, y, z) from
   * latest `0x0d` yaw & digital_throttle and increments rolling sequence counters.
   */
  tick(): void {
    for (const p of this.players.values()) {
      const fwd = (p.digitalThrottle.forward ? 1 : 0) - (p.digitalThrottle.back ? 1 : 0);
      const strafe = (p.digitalThrottle.left ? 1 : 0) - (p.digitalThrottle.right ? 1 : 0);

      if (fwd !== 0 || strafe !== 0) {
        const cosY = Math.cos(p.yaw);
        const sinY = Math.sin(p.yaw);
        // Forward along (cosY, sinY), left strafe along (-sinY, cosY)
        const dx = fwd * cosY - strafe * sinY;
        const dy = fwd * sinY + strafe * cosY;
        const len = Math.hypot(dx, dy);
        if (len > 0) {
          p.position.x += (dx / len) * WALK_SPEED_PER_TICK;
          p.position.y += (dy / len) * WALK_SPEED_PER_TICK;
        }
      }

      p.localSeq = (p.localSeq + 1) & 0x1f;
      p.updateId = (p.updateId + 1) & 0x3f;
      p.remoteSeq = (p.remoteSeq + 1) & 0x0f;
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

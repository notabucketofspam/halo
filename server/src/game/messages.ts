/**
 * In-game Channel 1 & Channel 2 bitstream message serializers and decoders.
 *
 * Reference: docs/HALO_CE_NETWORK_SPEC.md §§4.1, 4.2, 5.2, 5.3, 5.4, 5.6.
 */

import {
  BitReader,
  frameBitstreamPacket,
  parseBitstreamHeader,
} from "../net/bitstream.js";
import {
  DEFAULT_CHANGE_COLORS,
  readAngularVelocity,
  readControlFlags,
  readDigitalThrottle,
  readLocalityPosition,
  readNormal8,
  readPoint3d,
  readTranslationalVelocity,
  writeAngularVelocity,
  writeControlFlags,
  writeDigitalThrottle,
  writeGrenadeCounts,
  writeLocalityPosition,
  writeNormal8,
  writeObjectChangeColors,
  writePoint3d,
  writeTranslationalVelocity,
  type DigitalThrottle,
  type GrenadeCounts,
  type Vec3,
} from "../net/codecs.js";

export const MSG_OBJECT_DELETE = 0x00;
export const MSG_OBJECT_WEAPON_UPDATE = 0x03;
export const MSG_VEHICLE_UPDATE = 0x05;
export const MSG_HUD_ITEM_PICKUP = 0x06;
export const MSG_PLAYER_ADD = 0x07;
export const MSG_PLAYER_UNIT_BIND = 0x08;
export const MSG_UNIT_VEHICLE_ENTER_EXIT = 0x09;
export const MSG_PLAYER_ACTION_EVENT = 0x0a;
export const MSG_DAMAGE_EVENT = 0x0b;
export const MSG_UNIT_STATE_UPDATE = 0x0c;
export const MSG_CLIENT_INPUT = 0x0d;
export const MSG_HUD_CHAT = 0x0f;
export const MSG_SLAYER_SCOREBOARD = 0x10;
export const MSG_CTF_SCOREBOARD = 0x11;
export const MSG_ODDBALL_SCOREBOARD = 0x12;
export const MSG_KOTH_SCOREBOARD = 0x13;
export const MSG_RACE_SCOREBOARD = 0x14;
export const MSG_PLAYER_STATS = 0x15;
export const MSG_GAME_ENGINE_STATE = 0x16;
export const MSG_MAP_RESET = 0x17;
export const MSG_HUD_GAME_EVENT = 0x18;
export const MSG_PLAYER_TEAM_CHANGE = 0x1a;
export const MSG_UNIT_ACTIVE_WEAPON = 0x1b;
export const MSG_UNIT_CREATE = 0x1d;
export const MSG_VEHICLE_CREATE = 0x1e;
export const MSG_ITEM_CREATE = 0x1f;
export const MSG_WEAPON_CREATE = 0x20;
export const MSG_LOCAL_PLAYER_POS = 0x23;
export const MSG_LOCAL_PLAYER_VEHICLE_UPDATE = 0x24;
export const MSG_REMOTE_PLAYER_ACTION_UPDATE = 0x26;
export const MSG_REMOTE_PLAYER_VEHICLE_POS = 0x28;
export const MSG_REMOTE_PLAYER_STATE = 0x29;
export const MSG_REMOTE_PLAYER_VEHICLE_STATE = 0x2a;
export const MSG_MOTD = 0x36;

/** `0x0a` `action_type` values (spec §5.4). */
export const ACTION_EVENT_USE = 5;
export const ACTION_EVENT_WEAPON_SWAP = 6;
export const ACTION_EVENT_PICKUP = 7;
export const ACTION_EVENT_ENTER_VEHICLE_A = 8;
export const ACTION_EVENT_ENTER_VEHICLE_B = 9;
export const ACTION_EVENT_FLIP_VEHICLE = 11;
export const ACTION_EVENT_MELEE = 12;
export const ACTION_EVENT_GRENADE = 13;

/** Default `0x18` `event_id` values (`ui\multiplayer_game_text`, spec §5.5). */
export const HUD_EVENT_WELCOME = 0x00;
export const HUD_EVENT_DIED = 0x01;
export const HUD_EVENT_GUARDIANS = 0x02;
export const HUD_EVENT_VEHICLE = 0x03;
export const HUD_EVENT_KILLED = 0x04;
export const HUD_EVENT_BETRAYED = 0x05;
export const HUD_EVENT_SUICIDE = 0x06;
export const HUD_EVENT_DOUBLE_KILL = 0x07;
export const HUD_EVENT_YOU_KILLED = 0x08;
export const HUD_EVENT_TRIPLE_KILL = 0x09;
export const HUD_EVENT_KILLTACULAR = 0x0a;
export const HUD_EVENT_KILLING_SPREE = 0x0b;
export const HUD_EVENT_RUNNING_RIOT = 0x0c;
export const HUD_EVENT_YOU_BETRAYED = 0x0d;
export const HUD_EVENT_KILLTACULAR_TEAM = 0x0e;
export const HUD_EVENT_TRIPLE_KILL_TEAM = 0x0f;
export const HUD_EVENT_DOUBLE_KILL_TEAM = 0x10;
export const HUD_EVENT_RUNNING_RIOT_TEAM = 0x11;
export const HUD_EVENT_KILLING_SPREE_TEAM = 0x12;
export const HUD_EVENT_YOU_KILLED_TEAM = 0x13;
export const HUD_EVENT_RACE_LAP = 0x16;
export const HUD_EVENT_KOTH_ODDBALL = 0x26;
export const HUD_EVENT_CTF = 0x2d;
export const HUD_EVENT_NONE_HANDLE = 0xffffffff;

/** `jpt!` tag datum IDs from `maps/bloodgulch.map` (`matg+0x188` `falling_damage`). */
export const DEFAULT_FALLING_DAMAGE_DEF_ID = 0xe8d1075b;
export const DEFAULT_DISTANCE_DAMAGE_DEF_ID = 0xe8d2075c;

export const OBJECT_INDEX_NONE = 0x1ff;
export const NETWORK_OBJECT_INDEX_NONE = 0;
export const PLAYER_INDEX_SERVER = 0xff;
/** Real `characters\cyborg_mp\cyborg_mp` biped tag definition ID from `maps/bloodgulch.map` (index 147). */
export const DEFAULT_CYBORG_BIPED_DEF_ID = 0xe2070093;

// ---------------------------------------------------------------------------
// Channel 1 Serializers (header_flag = 0 full sync)
// ---------------------------------------------------------------------------

/** `0x00` (Object Delete): `[object_index (9b)]`. */
export function encodeObjectDelete00(objectIndex: number): Buffer {
  return frameBitstreamPacket(MSG_OBJECT_DELETE, 0, (w) => {
    w.writeBits(objectIndex & 0x1ff, 9);
  });
}

export interface PlayerAdd07 {
  machineSlot: number; // 8b
  playerDatum: number; // 32b
  playerIndex: number; // 5b
  playerInfo: number; // 32b
}

/** `0x07` (Player Add / Sync, 77b). */
export function encodePlayerAdd07(p: PlayerAdd07): Buffer {
  return frameBitstreamPacket(MSG_PLAYER_ADD, 0, (w) => {
    w.writeUint8(p.machineSlot);
    w.writeUint32(p.playerDatum);
    w.writeBits(p.playerIndex & 0x1f, 5);
    w.writeUint32(p.playerInfo);
  });
}

export interface PlayerUnitBind08 {
  playerIndex: number; // 5b
  bipedObjectIndex: number; // 9b
  field2?: number; // u32
  parentObjectIndex?: number; // 9b (0 = none in FUN_00472020)
  field4?: number; // u16 (seat index, unit+0x2f0, 0xffff = none)
  weaponObjectIndices?: [number, number, number, number]; // 4 × 9b (0 = none in FUN_00472020)
  activeWeaponIndex?: number; // u16 (unit+0x2f2, 0xffff = unarmed)
  field7?: number; // u16 (player+0x68)
  field8?: number; // u16 (player+0x6a)
}

/** `0x08` (Player Unit / Vehicle / Weapon Bind). Matches haloceded.exe `FUN_00472020`. */
export function encodePlayerUnitBind08(b: PlayerUnitBind08): Buffer {
  const weapons = b.weaponObjectIndices ?? [
    NETWORK_OBJECT_INDEX_NONE,
    NETWORK_OBJECT_INDEX_NONE,
    NETWORK_OBJECT_INDEX_NONE,
    NETWORK_OBJECT_INDEX_NONE,
  ];
  return frameBitstreamPacket(MSG_PLAYER_UNIT_BIND, 0, (w) => {
    w.writeBits(b.playerIndex & 0x1f, 5);
    w.writeBits(b.bipedObjectIndex & 0x1ff, 9);
    w.writeUint32(b.field2 ?? 0);
    w.writeBits((b.parentObjectIndex ?? NETWORK_OBJECT_INDEX_NONE) & 0x1ff, 9);
    w.writeUint16(b.field4 ?? 0xffff);
    for (let i = 0; i < 4; i++) {
      w.writeBits((weapons[i] ?? NETWORK_OBJECT_INDEX_NONE) & 0x1ff, 9);
    }
    w.writeUint16(b.activeWeaponIndex ?? 0xffff);
    w.writeUint16(b.field7 ?? 0);
    w.writeUint16(b.field8 ?? 0);
  });
}

export interface DamageEvent0b {
  damageDefinition?: number; // integer_large (32b)
  objectIndex: number; // object_index (9b)
  flags?: number; // damage_data_flags (8b)
  direction?: Vec3; // vector3d (96b: 3 × float32)
  scale?: number; // real (32b)
  amount?: number; // real (32b)
}

/**
 * `0x0b` (Damage / Hit Event, 209 bits):
 * `[integer_large (32b), object_index (9b), damage_data_flags (8b), vector3d (96b), real (32b), real (32b)]`.
 */
export function encodeDamageEvent0b(d: DamageEvent0b): Buffer {
  const dir: Vec3 = d.direction ?? { x: 0, y: 0, z: -1 };
  return frameBitstreamPacket(MSG_DAMAGE_EVENT, 0, (w) => {
    w.writeUint32(d.damageDefinition ?? DEFAULT_FALLING_DAMAGE_DEF_ID);
    w.writeBits(d.objectIndex & 0x1ff, 9);
    w.writeUint8((d.flags ?? 0) & 0xff);
    writePoint3d(w, dir);
    w.writeFloat32(d.scale ?? 1.0);
    w.writeFloat32(d.amount ?? 0.0);
  });
}

export interface UnitStateUpdate0c {
  objectIndex: number; // object_index (9b)
  hasReaction?: boolean; // boolean (1b) - FUN_00519430 local_64
  isDead?: boolean; // boolean (1b) - FUN_00519430 local_63
  isStaggered?: boolean; // boolean (1b) - FUN_00519430 local_62
  isHeavyHit?: boolean; // boolean (1b) - FUN_00519430 local_61
  flag4?: boolean; // boolean (1b) - FUN_00519430 local_60
  shieldDepleted?: boolean; // boolean (1b) - FUN_00519430 local_5f
  noDirection?: boolean; // boolean (1b) - FUN_00519430 local_5e
  regionIndex?: number; // integer_medium (16b) - FUN_00519430 local_5c
  bodyVitality?: number; // real (32b) - FUN_00519430 local_58
  shieldVitality?: number; // vector2d.x (32b) - FUN_00519430 local_54
  dirY?: number; // vector2d.y (32b) - FUN_00519430 local_50
  damageFlags?: number; // integer_large (32b) - FUN_00519430 local_4c
}

/**
 * `0x0c` (Unit Health / Shield / State Update, 160 bits):
 * `[object_index (9b), boolean × 7 (7b), integer_medium (16b), real (32b), vector2d (64b), integer_large (32b)]`.
 */
export function encodeUnitStateUpdate0c(u: UnitStateUpdate0c): Buffer {
  return frameBitstreamPacket(MSG_UNIT_STATE_UPDATE, 0, (w) => {
    w.writeBits(u.objectIndex & 0x1ff, 9);
    w.writeBoolean(u.hasReaction ?? true);
    w.writeBoolean(u.isDead ?? false);
    w.writeBoolean(u.isStaggered ?? false);
    w.writeBoolean(u.isHeavyHit ?? false);
    w.writeBoolean(u.flag4 ?? false);
    w.writeBoolean(u.shieldDepleted ?? false);
    w.writeBoolean(u.noDirection ?? true);
    w.writeUint16((u.regionIndex ?? 0) & 0xffff);
    w.writeFloat32(u.bodyVitality ?? 1.0);
    w.writeFloat32(u.shieldVitality ?? 1.0);
    w.writeFloat32(u.dirY ?? 0.0);
    w.writeUint32((u.damageFlags ?? 0) >>> 0);
  });
}

export interface HudGameEvent18 {
  playerIndex: number; // player_index (5b)
  eventId: number; // integer_large (32b)
  targetHandle?: number; // integer_large (32b)
}

/**
 * `0x18` (Multiplayer Kill / Death / Betrayal / HUD Event, 69 bits, unicast):
 * `[player_index (5b), event_id (32b), target_handle (32b)]`.
 */
export function encodeHudGameEvent18(e: HudGameEvent18): Buffer {
  return frameBitstreamPacket(MSG_HUD_GAME_EVENT, 0, (w) => {
    w.writeBits(e.playerIndex & 0x1f, 5);
    w.writeUint32(e.eventId >>> 0);
    w.writeUint32((e.targetHandle ?? HUD_EVENT_NONE_HANDLE) >>> 0);
  });
}

/** `0x0f` (HUD / Chat Text): `[channel (8b), sender_player_index (8b), hud_chat_message_ptr (8b len + UTF-16LE)]`. */
export function encodeChat0f(
  channel: number,
  senderPlayerIndex: number,
  message: string,
): Buffer {
  return frameBitstreamPacket(MSG_HUD_CHAT, 0, (w) => {
    w.writeUint8(channel);
    w.writeUint8(senderPlayerIndex);
    w.writeUtf16LePrefixed(message, 8, 255);
  });
}

/** `0x10` (Slayer Scoreboard): `[16 × u32 scores, 16 × u32 scores]`. */
export function encodeSlayerScoreboard10(
  scoresA?: readonly number[],
  scoresB?: readonly number[],
): Buffer {
  return frameBitstreamPacket(MSG_SLAYER_SCOREBOARD, 0, (w) => {
    for (let i = 0; i < 16; i++) {
      w.writeUint32(scoresA && i < scoresA.length ? scoresA[i] : 0);
    }
    for (let i = 0; i < 16; i++) {
      w.writeUint32(scoresB && i < scoresB.length ? scoresB[i] : 0);
    }
  });
}

export interface SlayerScoreboard10 {
  scoresA: number[]; // 16 × u32
  scoresB: number[]; // 16 × u32
}

/** Decodes `0x10` (Slayer Scoreboard). */
export function decodeSlayerScoreboard10(buf: Uint8Array): SlayerScoreboard10 | null {
  const hdr = parseBitstreamHeader(buf);
  if (!hdr || hdr.messageType !== MSG_SLAYER_SCOREBOARD || hdr.headerFlag !== 0) {
    return null;
  }
  const r = hdr.reader;
  const scoresA: number[] = [];
  const scoresB: number[] = [];
  for (let i = 0; i < 16; i++) scoresA.push(r.readUint32());
  for (let i = 0; i < 16; i++) scoresB.push(r.readUint32());
  return { scoresA, scoresB };
}

export interface HudItemPickup06 {
  definitionIndex: number; // 32b
  countSmall: number; // 8b (integer_small)
  paramMedium: number; // 16b (integer_medium)
}

/**
 * `0x06` (HUD Item / Pickup Notification, unicast, 56 bits):
 * `[definition_index (32b), integer_small (8b), integer_medium (16b)]`.
 */
export function encodeHudItemPickup06(p: HudItemPickup06): Buffer {
  return frameBitstreamPacket(MSG_HUD_ITEM_PICKUP, 0, (w) => {
    w.writeUint32(p.definitionIndex >>> 0);
    w.writeUint8(p.countSmall & 0xff);
    w.writeUint16(p.paramMedium & 0xffff);
  });
}

/** Decodes `0x06` (HUD Item / Pickup Notification). */
export function decodeHudItemPickup06(buf: Uint8Array): HudItemPickup06 | null {
  const hdr = parseBitstreamHeader(buf);
  if (!hdr || hdr.messageType !== MSG_HUD_ITEM_PICKUP || hdr.headerFlag !== 0) {
    return null;
  }
  const r = hdr.reader;
  return {
    definitionIndex: r.readUint32(),
    countSmall: r.readUint8(),
    paramMedium: r.readUint16(),
  };
}

export interface CtfScoreboard11 {
  ctfHeader?: number; // H_CTF integer_large (32b)
  teamScores: [number, number]; // 2 × u32
  flagState?: number; // integer_small (8b)
}

/**
 * `0x11` (CTF Scoreboard, `H_CTF`, 104 bits):
 * `[H_CTF: integer_large (32b), ctf_score_array (2 × u32), integer_small (8b)]`.
 */
export function encodeCtfScoreboard11(s: CtfScoreboard11): Buffer {
  return frameBitstreamPacket(MSG_CTF_SCOREBOARD, 0, (w) => {
    w.writeUint32((s.ctfHeader ?? 0) >>> 0);
    w.writeUint32((s.teamScores[0] ?? 0) >>> 0);
    w.writeUint32((s.teamScores[1] ?? 0) >>> 0);
    w.writeUint8((s.flagState ?? 0) & 0xff);
  });
}

/** Decodes `0x11` (CTF Scoreboard). */
export function decodeCtfScoreboard11(buf: Uint8Array): CtfScoreboard11 | null {
  const hdr = parseBitstreamHeader(buf);
  if (!hdr || hdr.messageType !== MSG_CTF_SCOREBOARD || hdr.headerFlag !== 0) {
    return null;
  }
  const r = hdr.reader;
  return {
    ctfHeader: r.readUint32(),
    teamScores: [r.readUint32(), r.readUint32()],
    flagState: r.readUint8(),
  };
}

export interface OddballScoreboard12 {
  scoresA?: readonly number[]; // 16 × u32
  scoresB?: readonly number[]; // 16 × u32
  scoresC?: readonly number[]; // 16 × u32
}

/**
 * `0x12` (Oddball Scoreboard):
 * `[oddball_score_array (16 × u32) × 3]`.
 */
export function encodeOddballScoreboard12(s: OddballScoreboard12): Buffer {
  return frameBitstreamPacket(MSG_ODDBALL_SCOREBOARD, 0, (w) => {
    for (let i = 0; i < 16; i++) {
      w.writeUint32(s.scoresA && i < s.scoresA.length ? s.scoresA[i] : 0);
    }
    for (let i = 0; i < 16; i++) {
      w.writeUint32(s.scoresB && i < s.scoresB.length ? s.scoresB[i] : 0);
    }
    for (let i = 0; i < 16; i++) {
      w.writeUint32(s.scoresC && i < s.scoresC.length ? s.scoresC[i] : 0);
    }
  });
}

/** Decodes `0x12` (Oddball Scoreboard). */
export function decodeOddballScoreboard12(buf: Uint8Array): OddballScoreboard12 | null {
  const hdr = parseBitstreamHeader(buf);
  if (!hdr || hdr.messageType !== MSG_ODDBALL_SCOREBOARD || hdr.headerFlag !== 0) {
    return null;
  }
  const r = hdr.reader;
  const scoresA: number[] = [];
  const scoresB: number[] = [];
  const scoresC: number[] = [];
  for (let i = 0; i < 16; i++) scoresA.push(r.readUint32());
  for (let i = 0; i < 16; i++) scoresB.push(r.readUint32());
  for (let i = 0; i < 16; i++) scoresC.push(r.readUint32());
  return { scoresA, scoresB, scoresC };
}

export interface KothScoreboard13 {
  scores?: readonly number[]; // 16 × u32
  hillState?: number; // integer_large (32b)
}

/**
 * `0x13` (King of the Hill Scoreboard):
 * `[king_score_array (16 × u32), integer_large (32b)]`.
 */
export function encodeKothScoreboard13(s: KothScoreboard13): Buffer {
  return frameBitstreamPacket(MSG_KOTH_SCOREBOARD, 0, (w) => {
    for (let i = 0; i < 16; i++) {
      w.writeUint32(s.scores && i < s.scores.length ? s.scores[i] : 0);
    }
    w.writeUint32((s.hillState ?? 0) >>> 0);
  });
}

/** Decodes `0x13` (King of the Hill Scoreboard). */
export function decodeKothScoreboard13(buf: Uint8Array): KothScoreboard13 | null {
  const hdr = parseBitstreamHeader(buf);
  if (!hdr || hdr.messageType !== MSG_KOTH_SCOREBOARD || hdr.headerFlag !== 0) {
    return null;
  }
  const r = hdr.reader;
  const scores: number[] = [];
  for (let i = 0; i < 16; i++) scores.push(r.readUint32());
  const hillState = r.readUint32();
  return { scores, hillState };
}

export interface RaceScoreboard14 {
  laps: number[]; // 16 × u32
  bestLapTicks: number[]; // 16 × u32
  checkpoints: number[]; // 16 × u32
  field3?: number; // integer_large (32b)
  field4?: number; // integer_large (32b)
}

/**
 * `0x14` (Race Scoreboard):
 * `[race_score_array (16 × u32) × 3, integer_large (32b), integer_large (32b)]`.
 */
export function encodeRaceScoreboard14(s: RaceScoreboard14): Buffer {
  return frameBitstreamPacket(MSG_RACE_SCOREBOARD, 0, (w) => {
    for (let i = 0; i < 16; i++) {
      w.writeUint32((s.laps && i < s.laps.length ? s.laps[i] : 0) >>> 0);
    }
    for (let i = 0; i < 16; i++) {
      w.writeUint32((s.bestLapTicks && i < s.bestLapTicks.length ? s.bestLapTicks[i] : 0) >>> 0);
    }
    for (let i = 0; i < 16; i++) {
      w.writeUint32((s.checkpoints && i < s.checkpoints.length ? s.checkpoints[i] : 0) >>> 0);
    }
    w.writeUint32((s.field3 ?? 0) >>> 0);
    w.writeUint32((s.field4 ?? 0) >>> 0);
  });
}

/** Decodes `0x14` (Race Scoreboard). */
export function decodeRaceScoreboard14(buf: Uint8Array): RaceScoreboard14 | null {
  const hdr = parseBitstreamHeader(buf);
  if (!hdr || hdr.messageType !== MSG_RACE_SCOREBOARD || hdr.headerFlag !== 0) {
    return null;
  }
  const r = hdr.reader;
  const laps: number[] = [];
  const bestLapTicks: number[] = [];
  const checkpoints: number[] = [];
  for (let i = 0; i < 16; i++) laps.push(r.readUint32());
  for (let i = 0; i < 16; i++) bestLapTicks.push(r.readUint32());
  for (let i = 0; i < 16; i++) checkpoints.push(r.readUint32());
  const field3 = r.readUint32();
  const field4 = r.readUint32();
  return { laps, bestLapTicks, checkpoints, field3, field4 };
}

/**
 * `0x16` (Game-Engine State Transition, `integer_large` 32b, Channel 1, priority 3):
 * `0` = active, `1` = Game Over / Pre-PGCR (210t), `2` = PGCR Active (150t), `3` = Post-PGCR.
 */
export function encodeGameEngineState16(state: number): Buffer {
  return frameBitstreamPacket(MSG_GAME_ENGINE_STATE, 0, (w) => {
    w.writeUint32(state >>> 0);
  });
}

/** Decodes `0x16` (Game-Engine State Transition). */
export function decodeGameEngineState16(buf: Uint8Array): number | null {
  const hdr = parseBitstreamHeader(buf);
  if (!hdr || hdr.messageType !== MSG_GAME_ENGINE_STATE || hdr.headerFlag !== 0) {
    return null;
  }
  return hdr.reader.readUint32();
}

/**
 * `0x17` (`sv_map_reset` trigger, `boolean` 1b hardcoded `1`, Channel 1, priority 3).
 */
export function encodeMapReset17(reset = true): Buffer {
  return frameBitstreamPacket(MSG_MAP_RESET, 0, (w) => {
    w.writeBoolean(reset);
  });
}

/** Decodes `0x17` (`sv_map_reset`). */
export function decodeMapReset17(buf: Uint8Array): boolean | null {
  const hdr = parseBitstreamHeader(buf);
  if (!hdr || hdr.messageType !== MSG_MAP_RESET || hdr.headerFlag !== 0) {
    return null;
  }
  return hdr.reader.readBoolean();
}

export interface PlayerTeamChange1a {
  playerIndex: number; // integer_small (8b)
  team: number; // integer_small (8b)
}

/**
 * `0x1a` (Player Team Change, broadcast):
 * `[integer_small (8b), integer_small (8b)]`.
 */
export function encodePlayerTeamChange1a(msg: PlayerTeamChange1a): Buffer {
  return frameBitstreamPacket(MSG_PLAYER_TEAM_CHANGE, 0, (w) => {
    w.writeUint8(msg.playerIndex & 0xff);
    w.writeUint8(msg.team & 0xff);
  });
}

/** Decodes `0x1a` (Player Team Change). */
export function decodePlayerTeamChange1a(buf: Uint8Array): PlayerTeamChange1a | null {
  const hdr = parseBitstreamHeader(buf);
  if (!hdr || hdr.messageType !== MSG_PLAYER_TEAM_CHANGE || hdr.headerFlag !== 0) {
    return null;
  }
  const r = hdr.reader;
  return {
    playerIndex: r.readUint8(),
    team: r.readUint8(),
  };
}

/** Decodes `0x15` (Player Stats, `H_PSTAT` 5b `player_index`). */
export function decodePlayerStats15(buf: Uint8Array): PlayerStats15 | null {
  const hdr = parseBitstreamHeader(buf);
  if (!hdr || hdr.messageType !== MSG_PLAYER_STATS || hdr.headerFlag !== 0) {
    return null;
  }
  const r = hdr.reader;
  const playerIndex = r.readBits(5);
  const stats14: number[] = [];
  for (let i = 0; i < 14; i++) stats14.push(r.readUint16());
  const field14 = r.readUint32();
  const flag = r.readBoolean();
  const realVal = r.readFloat32();
  return { playerIndex, stats14, field14, flag, realVal };
}

export interface PlayerStats15 {
  playerIndex: number; // H_PSTAT (5b)
  stats14?: readonly number[]; // 14 × u16
  field14?: number; // u32
  flag?: boolean; // 1b
  realVal?: number; // float32
}

/**
 * `0x15` (Player Stats, `H_PSTAT` 5b `player_index`): `[14 × u16, u32, bool, float32]`.
 *
 * In `haloce.exe` `FUN_00469840`, `field14` is written to `player + 0x88` (`0xffffffff` = NONE)
 * and `realVal` is written to `player + 0x6c` (the player speed multiplier float). Sending
 * `realVal = 0.0f` overwrites the `1.0f` initialized by `FUN_00476340`/`FUN_00476500`/`FUN_0045cdd0`
 * and causes `FUN_00560490` to zero horizontal client-side velocity. Matches `haloceded.exe`
 * frame 10 in `captures/halo_normal_join.pcap` (`field[14] = 0xffffffff`, `field[16] = 0x3f800000`).
 */
export function encodePlayerStats15(s: PlayerStats15): Buffer {
  return frameBitstreamPacket(MSG_PLAYER_STATS, 0, (w) => {
    // H_PSTAT header table
    w.writeBits(s.playerIndex & 0x1f, 5);
    // Body fields
    for (let i = 0; i < 14; i++) {
      w.writeUint16(s.stats14 && i < s.stats14.length ? s.stats14[i] : 0);
    }
    w.writeUint32(s.field14 ?? 0xffffffff);
    w.writeBoolean(s.flag ?? false);
    w.writeFloat32(s.realVal ?? 1.0);
  });
}

export interface UnitCreate1d {
  definitionIndex?: number; // 32b
  objectIndex: number; // 9b
  field2?: number; // u16
  playerIndex: number; // 5b
  parentObjectIndex?: number; // 9b (0x1ff = none)
  facing?: Vec3; // fixed_width_normal_8bit (forward)
  up?: Vec3; // fixed_width_normal_8bit (up)
  changeColors?: readonly number[]; // 12 × float32
  flag8?: boolean; // 1b
  field9?: number; // 6b
  field10?: number; // u8
  position: Vec3; // point3d (96b)
  velocity?: Vec3; // translational_velocity (48b)
  grenades?: GrenadeCounts; // 6b
  healthQuantized?: number; // 3b (0x7 = 100%)
  shieldQuantized?: number; // 6b (0x15 = 100%)
  flag16?: boolean; // 1b
}

/** `0x1d` (Unit / Biped Create): all 17 fields per §5.3. */
export function encodeUnitCreate1d(u: UnitCreate1d): Buffer {
  const forward: Vec3 = u.facing ?? { x: 1, y: 0, z: 0 };
  const up: Vec3 = u.up ?? { x: 0, y: 0, z: 1 };
  const velocity: Vec3 = u.velocity ?? { x: 0, y: 0, z: 0 };
  const grenades: GrenadeCounts = u.grenades ?? { frag: 2, plasma: 2 };

  return frameBitstreamPacket(MSG_UNIT_CREATE, 0, (w) => {
    w.writeUint32(u.definitionIndex ?? DEFAULT_CYBORG_BIPED_DEF_ID);
    w.writeBits(u.objectIndex & 0x1ff, 9);
    w.writeUint16(u.field2 ?? 0);
    w.writeBits(u.playerIndex & 0x1f, 5);
    w.writeBits((u.parentObjectIndex ?? NETWORK_OBJECT_INDEX_NONE) & 0x1ff, 9);
    writeNormal8(w, forward);
    writeNormal8(w, up);
    writeObjectChangeColors(w, u.changeColors ?? DEFAULT_CHANGE_COLORS);
    w.writeBoolean(u.flag8 ?? false);
    w.writeBits((u.field9 ?? 0) & 0x3f, 6);
    w.writeUint8(u.field10 ?? 0);
    writePoint3d(w, u.position);
    writeTranslationalVelocity(w, velocity);
    writeGrenadeCounts(w, grenades);
    w.writeBits((u.healthQuantized ?? 0x7) & 0x7, 3);
    w.writeBits((u.shieldQuantized ?? 0x15) & 0x3f, 6);
    w.writeBoolean(u.flag16 ?? false);
  });
}

/** `0x36` (MOTD): `[motd_text (8b len + ASCII, max 255B)]`. */
export function encodeMotd36(text: string): Buffer {
  return frameBitstreamPacket(MSG_MOTD, 0, (w) => {
    w.writeAsciiPrefixed(text, 8, 255);
  });
}

// ---------------------------------------------------------------------------
// Channel 2 State Serializers
// ---------------------------------------------------------------------------

export interface RemotePlayerActionUpdate26Body {
  updateTickCount?: number; // 5b (placed at bits 35..39, byte[4] >> 3)
  controlFlags?: number; // 10b
  aimNormal?: Vec3; // fixed_width_normal_8bit (40b PC mode)
  digitalThrottle?: DigitalThrottle; // 4b
  flag1?: number; // 1b
  weaponIndex?: number; // 3b
  grenadeIndex?: number; // 2b
}

/**
 * `0x26` (Remote Player Action Update, descriptor `0x005aabe8`).
 * Header (after 7-bit base header): `element_count` (4b, max 16),
 * `update_id` (6b), `baseline_id` (3b).
 *
 * When `header_flag = 0`, all 7 body fields (65 bits total) are always serialized
 * even when `element_count = 0` (matching `haloceded.exe` frame 19, 13 bytes).
 * `update_tick_count` (5b) lands at bits 35..39 (`byte[4] >> 3`), matching
 * `haloceded.exe` (`0x08` for 1 in f=19; `0x20, 0x28, 0x30, 0x38` for 4..7 in f=101..108).
 */
export function encodeRemotePlayerActionUpdate26(
  updateId: number,
  baselineId = 0,
  elementCount = 0,
  body: RemotePlayerActionUpdate26Body = {},
): Buffer {
  return frameBitstreamPacket(MSG_REMOTE_PLAYER_ACTION_UPDATE, 0, (w) => {
    w.writeBits(elementCount & 0xf, 4);
    w.writeBits(updateId & 0x3f, 6);
    w.writeBits(baselineId & 0x7, 3);
    w.writeBits(0, 3); // align update_tick_count to bits 35..39 (byte[4] >> 3)
    w.writeBits((body.updateTickCount ?? 0) & 0x1f, 5);
    writeControlFlags(w, body.controlFlags ?? 0);
    writeNormal8(w, body.aimNormal ?? { x: 1, y: 0, z: 0 });
    if (body.digitalThrottle) {
      writeDigitalThrottle(w, body.digitalThrottle);
    } else {
      w.writeBits(0, 4);
    }
    w.writeBit((body.flag1 ?? 0) & 1);
    w.writeBits((body.weaponIndex ?? 0) & 0x7, 3);
    w.writeBits((body.grenadeIndex ?? 0) & 0x3, 2);
  });
}

/** `0x23` (Local Player Position): `[local_seq (5b), update_id (6b), point3d (96b)]`. */
export function encodeLocalPlayerPos23(
  localSeq: number,
  updateId: number,
  position: Vec3,
): Buffer {
  return frameBitstreamPacket(MSG_LOCAL_PLAYER_POS, 0, (w) => {
    w.writeBits(localSeq & 0x1f, 5);
    w.writeBits(updateId & 0x3f, 6);
    writePoint3d(w, position);
  });
}

export interface RemotePlayerState29 {
  playerIndex: number; // H_RP (5b)
  updateId: number; // H_RP (6b)
  baselineId: number; // H_RP (3b)
  remoteSeq: number; // H_RP (4b)
  updateTickCount: number; // 5b
  controlFlags: number; // 10b
  aimNormal: Vec3; // fixed_width_normal_8bit (16b)
  digitalThrottle: DigitalThrottle; // 4b
  fixed1Bit?: number; // 1b
  weaponIndex: number; // 3b
  grenadeIndex: number; // 2b
  position: Vec3; // locality_reference_position (75b abs)
}

/** `0x29` (Remote Player State Update, `H_RP` 18b + 8 body fields). */
export function encodeRemotePlayerState29(s: RemotePlayerState29): Buffer {
  return frameBitstreamPacket(MSG_REMOTE_PLAYER_STATE, 0, (w) => {
    // H_RP header table (18 bits)
    w.writeBits(s.playerIndex & 0x1f, 5);
    w.writeBits(s.updateId & 0x3f, 6);
    w.writeBits(s.baselineId & 0x7, 3);
    w.writeBits(s.remoteSeq & 0xf, 4);
    // Body fields
    w.writeBits(s.updateTickCount & 0x1f, 5);
    writeControlFlags(w, s.controlFlags);
    writeNormal8(w, s.aimNormal);
    writeDigitalThrottle(w, s.digitalThrottle);
    w.writeBit((s.fixed1Bit ?? 0) & 1);
    w.writeBits(s.weaponIndex & 0x7, 3);
    w.writeBits(s.grenadeIndex & 0x3, 2);
    writeLocalityPosition(w, s.position, null);
  });
}

// ---------------------------------------------------------------------------
// Incoming Decoders
// ---------------------------------------------------------------------------

export interface DecodedClientInput0d {
  updateId: number;
  updateTickCount?: number;
  controlFlags?: number;
  yaw?: number;
  pitch?: number;
  digitalThrottle?: DigitalThrottle;
  fixed1Bit?: number;
  weaponIndex?: number;
  grenadeIndex?: number;
  field8?: number;
}

/**
 * Decodes `0x0d` (Client Input Update, `H_0D` 6b `update_id`).
 * Supports both `header_flag = 0` (full) and `header_flag = 1` (9-bit presence bitmask).
 */
export function decodeClientInput0d(buf: Uint8Array): DecodedClientInput0d | null {
  const hdr = parseBitstreamHeader(buf);
  if (!hdr || hdr.messageType !== MSG_CLIENT_INPUT) {
    return null;
  }
  return decodeClientInput0dFromReader(hdr.headerFlag, hdr.reader);
}

export function decodeClientInput0dFromReader(
  headerFlag: number,
  r: BitReader,
): DecodedClientInput0d {
  // Optional 9-bit presence bitmask when header_flag == 1
  const mask = headerFlag === 1 ? r.readBits(9) : 0x1ff;

  // H_0D header table: update_id (6b)
  const updateId = r.readBits(6);

  const out: DecodedClientInput0d = { updateId };
  if (mask & (1 << 0)) out.updateTickCount = r.readBits(5);
  if (mask & (1 << 1)) out.controlFlags = readControlFlags(r);
  if (mask & (1 << 2)) out.yaw = r.readFloat32();
  if (mask & (1 << 3)) out.pitch = r.readFloat32();
  if (mask & (1 << 4)) out.digitalThrottle = readDigitalThrottle(r);
  if (mask & (1 << 5)) out.fixed1Bit = r.readBit();
  if (mask & (1 << 6)) out.weaponIndex = r.readBits(3);
  if (mask & (1 << 7)) out.grenadeIndex = r.readBits(2);
  if (mask & (1 << 8)) out.field8 = r.readUint16();
  return out;
}

export interface DecodedChat0f {
  channel: number;
  senderPlayerIndex: number;
  message: string;
}

/**
 * Decodes incoming `0x0f` (Client Chat) message.
 */
export function decodeChat0f(buf: Uint8Array): DecodedChat0f | null {
  const hdr = parseBitstreamHeader(buf);
  if (!hdr || hdr.messageType !== MSG_HUD_CHAT || hdr.headerFlag !== 0) {
    return null;
  }
  return decodeChat0fFromReader(hdr.reader);
}

export function decodeChat0fFromReader(r: BitReader): DecodedChat0f {
  const channel = r.readUint8();
  const senderPlayerIndex = r.readUint8();
  const message = r.readUtf16LePrefixed(8);
  return { channel, senderPlayerIndex, message };
}

export interface DecodedDamageEvent0b {
  damageDefinition: number;
  objectIndex: number;
  flags: number;
  direction: Vec3;
  scale: number;
  amount: number;
}

/** Decodes `0x0b` (Damage / Hit Event, 209 bits). */
export function decodeDamageEvent0b(buf: Uint8Array): DecodedDamageEvent0b | null {
  const hdr = parseBitstreamHeader(buf);
  if (!hdr || hdr.messageType !== MSG_DAMAGE_EVENT || hdr.headerFlag !== 0) {
    return null;
  }
  return decodeDamageEvent0bFromReader(hdr.reader);
}

export function decodeDamageEvent0bFromReader(r: BitReader): DecodedDamageEvent0b {
  const damageDefinition = r.readUint32();
  const objectIndex = r.readBits(9);
  const flags = r.readUint8();
  const direction: Vec3 = {
    x: r.readFloat32(),
    y: r.readFloat32(),
    z: r.readFloat32(),
  };
  const scale = r.readFloat32();
  const amount = r.readFloat32();
  return { damageDefinition, objectIndex, flags, direction, scale, amount };
}

export interface DecodedUnitStateUpdate0c {
  objectIndex: number;
  hasReaction: boolean;
  isDead: boolean;
  isStaggered: boolean;
  isHeavyHit: boolean;
  flag4: boolean;
  shieldDepleted: boolean;
  noDirection: boolean;
  regionIndex: number;
  bodyVitality: number;
  shieldVitality: number;
  dirY: number;
  damageFlags: number;
}

/** Decodes `0x0c` (Unit Health / Shield / State Update, 160 bits). */
export function decodeUnitStateUpdate0c(buf: Uint8Array): DecodedUnitStateUpdate0c | null {
  const hdr = parseBitstreamHeader(buf);
  if (!hdr || hdr.messageType !== MSG_UNIT_STATE_UPDATE || hdr.headerFlag !== 0) {
    return null;
  }
  return decodeUnitStateUpdate0cFromReader(hdr.reader);
}

export function decodeUnitStateUpdate0cFromReader(r: BitReader): DecodedUnitStateUpdate0c {
  const objectIndex = r.readBits(9);
  const hasReaction = r.readBoolean();
  const isDead = r.readBoolean();
  const isStaggered = r.readBoolean();
  const isHeavyHit = r.readBoolean();
  const flag4 = r.readBoolean();
  const shieldDepleted = r.readBoolean();
  const noDirection = r.readBoolean();
  const regionIndex = r.readUint16();
  const bodyVitality = r.readFloat32();
  const shieldVitality = r.readFloat32();
  const dirY = r.readFloat32();
  const damageFlags = r.readUint32();
  return {
    objectIndex,
    hasReaction,
    isDead,
    isStaggered,
    isHeavyHit,
    flag4,
    shieldDepleted,
    noDirection,
    regionIndex,
    bodyVitality,
    shieldVitality,
    dirY,
    damageFlags,
  };
}

export interface DecodedHudGameEvent18 {
  playerIndex: number;
  eventId: number;
  targetHandle: number;
}

/** Decodes `0x18` (Multiplayer Kill / Death / Betrayal / HUD Event, 69 bits). */
export function decodeHudGameEvent18(buf: Uint8Array): DecodedHudGameEvent18 | null {
  const hdr = parseBitstreamHeader(buf);
  if (!hdr || hdr.messageType !== MSG_HUD_GAME_EVENT || hdr.headerFlag !== 0) {
    return null;
  }
  return decodeHudGameEvent18FromReader(hdr.reader);
}

export function decodeHudGameEvent18FromReader(r: BitReader): DecodedHudGameEvent18 {
  const playerIndex = r.readBits(5);
  const eventId = r.readUint32();
  const targetHandle = r.readUint32();
  return { playerIndex, eventId, targetHandle };
}

// ---------------------------------------------------------------------------
// Combat Network Codecs: 0x03, 0x0a, 0x1b, 0x1f, 0x20
// ---------------------------------------------------------------------------

export interface ObjectWeaponUpdate03 {
  // H_OBJ header (26b)
  objectIndex: number; // 9b
  headerField1?: number; // 8b
  headerField2?: number; // 8b
  headerFlag?: boolean; // 1b
  // Body (5 fields)
  position: Vec3; // point3d (96b)
  velocity?: Vec3; // translational_velocity (1b/49b)
  field2?: number; // 16b
  field3?: number; // 16b
  field4?: number; // 6b
}

/**
 * `0x03` (Headered Weapon / Item Update): `H_OBJ` (26b) + 5 body fields.
 * `[object_index (9b), u8, u8, bool] + [point3d, translational_velocity, u16, u16, fixed_width_6bits]`.
 */
export function encodeObjectWeaponUpdate03(u: ObjectWeaponUpdate03): Buffer {
  return frameBitstreamPacket(MSG_OBJECT_WEAPON_UPDATE, 0, (w) => {
    w.writeBits(u.objectIndex & 0x1ff, 9);
    w.writeUint8((u.headerField1 ?? 0) & 0xff);
    w.writeUint8((u.headerField2 ?? 0) & 0xff);
    w.writeBoolean(u.headerFlag ?? false);
    writePoint3d(w, u.position);
    writeTranslationalVelocity(w, u.velocity ?? { x: 0, y: 0, z: 0 });
    w.writeUint16((u.field2 ?? 0) & 0xffff);
    w.writeUint16((u.field3 ?? 0) & 0xffff);
    w.writeBits((u.field4 ?? 0) & 0x3f, 6);
  });
}

export function decodeObjectWeaponUpdate03(buf: Uint8Array): ObjectWeaponUpdate03 | null {
  const hdr = parseBitstreamHeader(buf);
  if (!hdr || hdr.messageType !== MSG_OBJECT_WEAPON_UPDATE || hdr.headerFlag !== 0) {
    return null;
  }
  const r = hdr.reader;
  return {
    objectIndex: r.readBits(9),
    headerField1: r.readUint8(),
    headerField2: r.readUint8(),
    headerFlag: r.readBoolean(),
    position: readPoint3d(r),
    velocity: readTranslationalVelocity(r),
    field2: r.readUint16(),
    field3: r.readUint16(),
    field4: r.readBits(6),
  };
}

export interface PlayerActionEvent0a {
  playerIndex: number; // 5b
  subParam?: number; // 32b
  targetObjectIndex?: number; // 9b
  actionType: number; // 16b (5=use, 6=swap, 7=pickup, 8/9=enter vehicle, 11=flip)
  seatOrParam?: number; // 16b
  secondaryObjectIndex?: number; // 9b
}

/**
 * `0x0a` (Player / Unit Action Event, 87 bits):
 * `[player_index (5b), integer_large (32b), object_index (9b), integer_medium (16b), integer_medium (16b), object_index (9b)]`.
 */
export function encodePlayerActionEvent0a(e: PlayerActionEvent0a): Buffer {
  return frameBitstreamPacket(MSG_PLAYER_ACTION_EVENT, 0, (w) => {
    w.writeBits(e.playerIndex & 0x1f, 5);
    w.writeUint32((e.subParam ?? 0) >>> 0);
    w.writeBits((e.targetObjectIndex ?? NETWORK_OBJECT_INDEX_NONE) & 0x1ff, 9);
    w.writeUint16((e.actionType ?? 0) & 0xffff);
    w.writeUint16((e.seatOrParam ?? 0) & 0xffff);
    w.writeBits((e.secondaryObjectIndex ?? NETWORK_OBJECT_INDEX_NONE) & 0x1ff, 9);
  });
}

export function decodePlayerActionEvent0a(buf: Uint8Array): PlayerActionEvent0a | null {
  const hdr = parseBitstreamHeader(buf);
  if (!hdr || hdr.messageType !== MSG_PLAYER_ACTION_EVENT || hdr.headerFlag !== 0) {
    return null;
  }
  const r = hdr.reader;
  return {
    playerIndex: r.readBits(5),
    subParam: r.readUint32(),
    targetObjectIndex: r.readBits(9),
    actionType: r.readUint16(),
    seatOrParam: r.readUint16(),
    secondaryObjectIndex: r.readBits(9),
  };
}

export interface UnitActiveWeapon1b {
  unitObjectIndex: number; // 9b
  weaponObjectIndex: number; // 9b
  flag?: boolean; // 1b
}

/**
 * `0x1b` (Unit Active-Weapon / Boolean State Update, 19 bits):
 * `[object_index (unit, 9b), object_index (weapon, 9b), boolean (1b)]`.
 */
export function encodeUnitActiveWeapon1b(u: UnitActiveWeapon1b): Buffer {
  return frameBitstreamPacket(MSG_UNIT_ACTIVE_WEAPON, 0, (w) => {
    w.writeBits(u.unitObjectIndex & 0x1ff, 9);
    w.writeBits(u.weaponObjectIndex & 0x1ff, 9);
    w.writeBoolean(u.flag ?? false);
  });
}

export function decodeUnitActiveWeapon1b(buf: Uint8Array): UnitActiveWeapon1b | null {
  const hdr = parseBitstreamHeader(buf);
  if (!hdr || hdr.messageType !== MSG_UNIT_ACTIVE_WEAPON || hdr.headerFlag !== 0) {
    return null;
  }
  const r = hdr.reader;
  return {
    unitObjectIndex: r.readBits(9),
    weaponObjectIndex: r.readBits(9),
    flag: r.readBoolean(),
  };
}

export interface ItemCreate1f {
  definitionIndex: number; // 32b
  objectIndex: number; // 9b
  field2?: number; // 16b
  playerIndex: number; // 5b
  parentObjectIndex?: number; // 9b
  field5?: number; // 32b
  facing?: Vec3; // fixed_width_normal_8bit (40b PC)
  up?: Vec3; // fixed_width_normal_8bit (40b PC)
  field8?: number; // 8b
  position: Vec3; // point3d (96b)
  velocity?: Vec3; // translational_velocity (1b/49b)
  angularVelocity?: Vec3; // angular_velocity (48b)
}

/**
 * `0x1f` (Item / Equipment Create, 12 fields):
 * `[definition_index, object_index, u16, player_index, object_index, u32, normal8 × 2, u8, point3d, translational_velocity, angular_velocity]`.
 */
export function encodeItemCreate1f(it: ItemCreate1f): Buffer {
  const forward: Vec3 = it.facing ?? { x: 1, y: 0, z: 0 };
  const up: Vec3 = it.up ?? { x: 0, y: 0, z: 1 };
  return frameBitstreamPacket(MSG_ITEM_CREATE, 0, (w) => {
    w.writeUint32(it.definitionIndex >>> 0);
    w.writeBits(it.objectIndex & 0x1ff, 9);
    w.writeUint16((it.field2 ?? 0) & 0xffff);
    w.writeBits(it.playerIndex & 0x1f, 5);
    w.writeBits((it.parentObjectIndex ?? NETWORK_OBJECT_INDEX_NONE) & 0x1ff, 9);
    w.writeUint32((it.field5 ?? 0) >>> 0);
    writeNormal8(w, forward);
    writeNormal8(w, up);
    w.writeUint8((it.field8 ?? 0) & 0xff);
    writePoint3d(w, it.position);
    writeTranslationalVelocity(w, it.velocity ?? { x: 0, y: 0, z: 0 });
    writeAngularVelocity(w, it.angularVelocity ?? { x: 0, y: 0, z: 0 });
  });
}

export function decodeItemCreate1f(buf: Uint8Array): ItemCreate1f | null {
  const hdr = parseBitstreamHeader(buf);
  if (!hdr || hdr.messageType !== MSG_ITEM_CREATE || hdr.headerFlag !== 0) {
    return null;
  }
  const r = hdr.reader;
  return {
    definitionIndex: r.readUint32(),
    objectIndex: r.readBits(9),
    field2: r.readUint16(),
    playerIndex: r.readBits(5),
    parentObjectIndex: r.readBits(9),
    field5: r.readUint32(),
    facing: readNormal8(r),
    up: readNormal8(r),
    field8: r.readUint8(),
    position: readPoint3d(r),
    velocity: readTranslationalVelocity(r),
    angularVelocity: readAngularVelocity(r),
  };
}

export interface WeaponCreate20 {
  definitionIndex: number; // 32b
  objectIndex: number; // 9b
  field2?: number; // 16b
  playerIndex: number; // 5b
  parentObjectIndex?: number; // 9b
  field5?: number; // 32b
  facing?: Vec3; // fixed_width_normal_8bit (40b PC)
  up?: Vec3; // fixed_width_normal_8bit (40b PC)
  field8?: number; // 8b
  position: Vec3; // point3d (96b)
  velocity?: Vec3; // translational_velocity (1b/49b)
  roundsLoaded?: number; // 16b
  roundsReserve?: number; // 16b
  field13?: number; // 6b (age/state)
  field14?: number; // 16b
  field15?: number; // 16b
}

/**
 * `0x20` (Weapon Create, 16 fields):
 * `[definition_index, object_index, u16, player_index, object_index, u32, normal8 × 2, u8, point3d, translational_velocity, u16 × 2, fixed_width_6bits, u16 × 2]`.
 */
export function encodeWeaponCreate20(wp: WeaponCreate20): Buffer {
  const forward: Vec3 = wp.facing ?? { x: 1, y: 0, z: 0 };
  const up: Vec3 = wp.up ?? { x: 0, y: 0, z: 1 };
  return frameBitstreamPacket(MSG_WEAPON_CREATE, 0, (w) => {
    w.writeUint32(wp.definitionIndex >>> 0);
    w.writeBits(wp.objectIndex & 0x1ff, 9);
    w.writeUint16((wp.field2 ?? 0) & 0xffff);
    w.writeBits(wp.playerIndex & 0x1f, 5);
    w.writeBits((wp.parentObjectIndex ?? NETWORK_OBJECT_INDEX_NONE) & 0x1ff, 9);
    w.writeUint32((wp.field5 ?? 0) >>> 0);
    writeNormal8(w, forward);
    writeNormal8(w, up);
    w.writeUint8((wp.field8 ?? 0) & 0xff);
    writePoint3d(w, wp.position);
    writeTranslationalVelocity(w, wp.velocity ?? { x: 0, y: 0, z: 0 });
    w.writeUint16((wp.roundsLoaded ?? 0) & 0xffff);
    w.writeUint16((wp.roundsReserve ?? 0) & 0xffff);
    w.writeBits((wp.field13 ?? 0) & 0x3f, 6);
    w.writeUint16((wp.field14 ?? 0) & 0xffff);
    w.writeUint16((wp.field15 ?? 0) & 0xffff);
  });
}

export function decodeWeaponCreate20(buf: Uint8Array): WeaponCreate20 | null {
  const hdr = parseBitstreamHeader(buf);
  if (!hdr || hdr.messageType !== MSG_WEAPON_CREATE || hdr.headerFlag !== 0) {
    return null;
  }
  const r = hdr.reader;
  return {
    definitionIndex: r.readUint32(),
    objectIndex: r.readBits(9),
    field2: r.readUint16(),
    playerIndex: r.readBits(5),
    parentObjectIndex: r.readBits(9),
    field5: r.readUint32(),
    facing: readNormal8(r),
    up: readNormal8(r),
    field8: r.readUint8(),
    position: readPoint3d(r),
    velocity: readTranslationalVelocity(r),
    roundsLoaded: r.readUint16(),
    roundsReserve: r.readUint16(),
    field13: r.readBits(6),
    field14: r.readUint16(),
    field15: r.readUint16(),
  };
}

// ---------------------------------------------------------------------------
// Vehicle Network Codecs: 0x05, 0x09, 0x1e, 0x24, 0x28, 0x2a
// ---------------------------------------------------------------------------

export interface VehicleUpdate05 {
  // H_VEH header (0x005aba28): integer_small, integer_small, object_index, time, boolean (58b)
  headerField1?: number; // 8b (struct +0x05)
  headerField2?: number; // 8b (struct +0x04)
  objectIndex: number; // 9b (struct +0x00)
  time?: number; // 32b (struct +0x08)
  headerFlag?: boolean; // 1b (struct +0x06)
  // Body (6 fields)
  flag?: boolean; // 1b
  position: Vec3; // locality_reference_position (75b abs)
  velocity?: Vec3; // translational_velocity (1b/49b)
  angularVelocity?: Vec3; // angular_velocity (48b)
  forward?: Vec3; // fixed_width_normal_8bit (40b PC)
  up?: Vec3; // fixed_width_normal_8bit (40b PC)
}

/**
 * `0x05` (Headered Vehicle / Physics Update): `H_VEH` (58b) + 6 body fields.
 * Header (`0x005aba28`): `[integer_small (8b), integer_small (8b), object_index (9b), time (32b), boolean (1b)]`.
 * Body (`0x005aba90`): `[boolean, locality_reference_position, translational_velocity, angular_velocity, normal8 × 2]`.
 */
export function encodeVehicleUpdate05(v: VehicleUpdate05): Buffer {
  const forward: Vec3 = v.forward ?? { x: 1, y: 0, z: 0 };
  const up: Vec3 = v.up ?? { x: 0, y: 0, z: 1 };
  return frameBitstreamPacket(MSG_VEHICLE_UPDATE, 0, (w) => {
    w.writeUint8((v.headerField1 ?? 0) & 0xff);
    w.writeUint8((v.headerField2 ?? 0) & 0xff);
    w.writeBits(v.objectIndex & 0x1ff, 9);
    w.writeUint32((v.time ?? 0) >>> 0);
    w.writeBoolean(v.headerFlag ?? false);
    w.writeBoolean(v.flag ?? false);
    writeLocalityPosition(w, v.position, null);
    writeTranslationalVelocity(w, v.velocity ?? { x: 0, y: 0, z: 0 });
    writeAngularVelocity(w, v.angularVelocity ?? { x: 0, y: 0, z: 0 });
    writeNormal8(w, forward);
    writeNormal8(w, up);
  });
}

export function decodeVehicleUpdate05(buf: Uint8Array): VehicleUpdate05 | null {
  const hdr = parseBitstreamHeader(buf);
  if (!hdr || hdr.messageType !== MSG_VEHICLE_UPDATE || hdr.headerFlag !== 0) {
    return null;
  }
  const r = hdr.reader;
  return {
    headerField1: r.readUint8(),
    headerField2: r.readUint8(),
    objectIndex: r.readBits(9),
    time: r.readUint32(),
    headerFlag: r.readBoolean(),
    flag: r.readBoolean(),
    position: readLocalityPosition(r, null),
    velocity: readTranslationalVelocity(r),
    angularVelocity: readAngularVelocity(r),
    forward: readNormal8(r),
    up: readNormal8(r),
  };
}

export interface UnitVehicleEnterExit09 {
  objectIndex: number; // 9b (biped object index)
  isExiting: boolean; // 1b
}

/**
 * `0x09` (Unit Vehicle Enter / Exit Boolean Sync, 10 bits):
 * `[object_index (9b), boolean is_exiting (1b)]`.
 */
export function encodeUnitVehicleEnterExit09(u: UnitVehicleEnterExit09): Buffer {
  return frameBitstreamPacket(MSG_UNIT_VEHICLE_ENTER_EXIT, 0, (w) => {
    w.writeBits(u.objectIndex & 0x1ff, 9);
    w.writeBoolean(u.isExiting);
  });
}

export function decodeUnitVehicleEnterExit09(buf: Uint8Array): UnitVehicleEnterExit09 | null {
  const hdr = parseBitstreamHeader(buf);
  if (!hdr || hdr.messageType !== MSG_UNIT_VEHICLE_ENTER_EXIT || hdr.headerFlag !== 0) {
    return null;
  }
  const r = hdr.reader;
  return {
    objectIndex: r.readBits(9),
    isExiting: r.readBoolean(),
  };
}

export interface VehicleCreate1e {
  definitionIndex: number; // 32b
  objectIndex: number; // 9b
  field2?: number; // 16b (integer_medium)
  playerIndex?: number; // 5b
  parentObjectIndex?: number; // 9b
  forward?: Vec3; // fixed_width_normal_8bit (40b PC)
  up?: Vec3; // fixed_width_normal_8bit (40b PC)
  angularVelocity?: Vec3; // angular_velocity (48b)
  field8?: number; // 8b (integer_small)
  position: Vec3; // locality_reference_position (75b abs)
  velocity?: Vec3; // translational_velocity (1b/49b)
}

/**
 * `0x1e` (Projectile / Object Creation, 11 fields; `haloce.exe` `FUN_004c3ed0` -> `FUN_004c4060`, descriptor `0x006315f0`):
 * `[definition_index, object_index, integer_medium, player_index, object_index, normal8 × 2, angular_velocity, integer_small, locality_reference_position, translational_velocity]`.
 */
export function encodeVehicleCreate1e(v: VehicleCreate1e): Buffer {
  const forward: Vec3 = v.forward ?? { x: 1, y: 0, z: 0 };
  const up: Vec3 = v.up ?? { x: 0, y: 0, z: 1 };
  return frameBitstreamPacket(MSG_VEHICLE_CREATE, 0, (w) => {
    w.writeUint32(v.definitionIndex >>> 0);
    w.writeBits(v.objectIndex & 0x1ff, 9);
    w.writeUint16((v.field2 ?? 0) & 0xffff);
    w.writeBits((v.playerIndex ?? 0) & 0x1f, 5);
    w.writeBits((v.parentObjectIndex ?? NETWORK_OBJECT_INDEX_NONE) & 0x1ff, 9);
    writeNormal8(w, forward);
    writeNormal8(w, up);
    writeAngularVelocity(w, v.angularVelocity ?? { x: 0, y: 0, z: 0 });
    w.writeUint8((v.field8 ?? 0) & 0xff);
    writeLocalityPosition(w, v.position, null);
    writeTranslationalVelocity(w, v.velocity ?? { x: 0, y: 0, z: 0 });
  });
}

export function decodeVehicleCreate1e(buf: Uint8Array): VehicleCreate1e | null {
  const hdr = parseBitstreamHeader(buf);
  if (!hdr || hdr.messageType !== MSG_VEHICLE_CREATE || hdr.headerFlag !== 0) {
    return null;
  }
  const r = hdr.reader;
  return {
    definitionIndex: r.readUint32(),
    objectIndex: r.readBits(9),
    field2: r.readUint16(),
    playerIndex: r.readBits(5),
    parentObjectIndex: r.readBits(9),
    forward: readNormal8(r),
    up: readNormal8(r),
    angularVelocity: readAngularVelocity(r),
    field8: r.readUint8(),
    position: readLocalityPosition(r, null),
    velocity: readTranslationalVelocity(r),
  };
}

export interface LocalPlayerVehicleUpdate24 {
  localSeq: number; // local_player_update_sequence_number (5b)
  updateId: number; // update_id (6b)
  objectIndex: number; // vehicle object_index (9b)
  position: Vec3; // locality_reference_position (75b abs)
  velocity?: Vec3; // translational_velocity (1b/49b)
  angularVelocity?: Vec3; // angular_velocity (48b)
  forward?: Vec3; // fixed_width_normal_8bit (40b PC)
  up?: Vec3; // fixed_width_normal_8bit (40b PC)
}

/**
 * `0x24` (Local Player Vehicle Physics Update, 8 fields):
 * `[local_player_update_sequence_number, update_id, object_index, locality_reference_position, translational_velocity, angular_velocity, normal8 × 2]`.
 */
export function encodeLocalPlayerVehicleUpdate24(v: LocalPlayerVehicleUpdate24): Buffer {
  const forward: Vec3 = v.forward ?? { x: 1, y: 0, z: 0 };
  const up: Vec3 = v.up ?? { x: 0, y: 0, z: 1 };
  return frameBitstreamPacket(MSG_LOCAL_PLAYER_VEHICLE_UPDATE, 0, (w) => {
    w.writeBits(v.localSeq & 0x1f, 5);
    w.writeBits(v.updateId & 0x3f, 6);
    w.writeBits(v.objectIndex & 0x1ff, 9);
    writeLocalityPosition(w, v.position, null);
    writeTranslationalVelocity(w, v.velocity ?? { x: 0, y: 0, z: 0 });
    writeAngularVelocity(w, v.angularVelocity ?? { x: 0, y: 0, z: 0 });
    writeNormal8(w, forward);
    writeNormal8(w, up);
  });
}

export function decodeLocalPlayerVehicleUpdate24(
  buf: Uint8Array,
): LocalPlayerVehicleUpdate24 | null {
  const hdr = parseBitstreamHeader(buf);
  if (!hdr || hdr.messageType !== MSG_LOCAL_PLAYER_VEHICLE_UPDATE || hdr.headerFlag !== 0) {
    return null;
  }
  const r = hdr.reader;
  return {
    localSeq: r.readBits(5),
    updateId: r.readBits(6),
    objectIndex: r.readBits(9),
    position: readLocalityPosition(r, null),
    velocity: readTranslationalVelocity(r),
    angularVelocity: readAngularVelocity(r),
    forward: readNormal8(r),
    up: readNormal8(r),
  };
}

export interface RemotePlayerVehiclePos28 {
  // H_RPOS header (15b)
  playerIndex: number; // 5b
  updateId: number; // 6b
  remoteSeq: number; // 4b
  // Body (6 fields)
  objectIndex: number; // vehicle object_index (9b)
  position: Vec3; // locality_reference_position (75b abs)
  velocity?: Vec3; // translational_velocity (1b/49b)
  angularVelocity?: Vec3; // angular_velocity (48b)
  forward?: Vec3; // fixed_width_normal_8bit (40b PC)
  up?: Vec3; // fixed_width_normal_8bit (40b PC)
}

/**
 * `0x28` (Remote Player Vehicle Position & Physics Update): `H_RPOS` (15b) + 6 body fields.
 * `[object_index, locality_reference_position, translational_velocity, angular_velocity, normal8 × 2]`.
 */
export function encodeRemotePlayerVehiclePos28(v: RemotePlayerVehiclePos28): Buffer {
  const forward: Vec3 = v.forward ?? { x: 1, y: 0, z: 0 };
  const up: Vec3 = v.up ?? { x: 0, y: 0, z: 1 };
  return frameBitstreamPacket(MSG_REMOTE_PLAYER_VEHICLE_POS, 0, (w) => {
    // H_RPOS header table (15 bits)
    w.writeBits(v.playerIndex & 0x1f, 5);
    w.writeBits(v.updateId & 0x3f, 6);
    w.writeBits(v.remoteSeq & 0x0f, 4);
    // Body fields
    w.writeBits(v.objectIndex & 0x1ff, 9);
    writeLocalityPosition(w, v.position, null);
    writeTranslationalVelocity(w, v.velocity ?? { x: 0, y: 0, z: 0 });
    writeAngularVelocity(w, v.angularVelocity ?? { x: 0, y: 0, z: 0 });
    writeNormal8(w, forward);
    writeNormal8(w, up);
  });
}

export function decodeRemotePlayerVehiclePos28(buf: Uint8Array): RemotePlayerVehiclePos28 | null {
  const hdr = parseBitstreamHeader(buf);
  if (!hdr || hdr.messageType !== MSG_REMOTE_PLAYER_VEHICLE_POS || hdr.headerFlag !== 0) {
    return null;
  }
  const r = hdr.reader;
  return {
    playerIndex: r.readBits(5),
    updateId: r.readBits(6),
    remoteSeq: r.readBits(4),
    objectIndex: r.readBits(9),
    position: readLocalityPosition(r, null),
    velocity: readTranslationalVelocity(r),
    angularVelocity: readAngularVelocity(r),
    forward: readNormal8(r),
    up: readNormal8(r),
  };
}

export interface RemotePlayerVehicleState2a {
  // H_RP header (18b)
  playerIndex: number; // 5b
  updateId: number; // 6b
  baselineId: number; // 3b
  remoteSeq: number; // 4b
  // 7 action fields (same as 0x25 / 0x29)
  updateTickCount: number; // 5b
  controlFlags: number; // 10b
  aimNormal: Vec3; // fixed_width_normal_8bit (40b PC)
  digitalThrottle: DigitalThrottle; // 4b
  fixed1Bit?: number; // 1b
  weaponIndex: number; // 3b
  grenadeIndex: number; // 2b
  // 6 vehicle physics fields
  objectIndex: number; // vehicle object_index (9b)
  position: Vec3; // locality_reference_position (75b abs)
  velocity?: Vec3; // translational_velocity (1b/49b)
  angularVelocity?: Vec3; // angular_velocity (48b)
  forward?: Vec3; // fixed_width_normal_8bit (40b PC)
  up?: Vec3; // fixed_width_normal_8bit (40b PC)
}

/**
 * `0x2a` (Vehicle-Seated Remote Player Update): `H_RP` (18b) + 7 action fields + 6 vehicle fields.
 */
export function encodeRemotePlayerVehicleState2a(v: RemotePlayerVehicleState2a): Buffer {
  const forward: Vec3 = v.forward ?? { x: 1, y: 0, z: 0 };
  const up: Vec3 = v.up ?? { x: 0, y: 0, z: 1 };
  return frameBitstreamPacket(MSG_REMOTE_PLAYER_VEHICLE_STATE, 0, (w) => {
    // H_RP header table (18 bits)
    w.writeBits(v.playerIndex & 0x1f, 5);
    w.writeBits(v.updateId & 0x3f, 6);
    w.writeBits(v.baselineId & 0x07, 3);
    w.writeBits(v.remoteSeq & 0x0f, 4);
    // 7 action fields
    w.writeBits(v.updateTickCount & 0x1f, 5);
    writeControlFlags(w, v.controlFlags);
    writeNormal8(w, v.aimNormal);
    writeDigitalThrottle(w, v.digitalThrottle);
    w.writeBit((v.fixed1Bit ?? 0) & 1);
    w.writeBits(v.weaponIndex & 0x07, 3);
    w.writeBits(v.grenadeIndex & 0x03, 2);
    // 6 vehicle physics fields
    w.writeBits(v.objectIndex & 0x1ff, 9);
    writeLocalityPosition(w, v.position, null);
    writeTranslationalVelocity(w, v.velocity ?? { x: 0, y: 0, z: 0 });
    writeAngularVelocity(w, v.angularVelocity ?? { x: 0, y: 0, z: 0 });
    writeNormal8(w, forward);
    writeNormal8(w, up);
  });
}

export function decodeRemotePlayerVehicleState2a(
  buf: Uint8Array,
): RemotePlayerVehicleState2a | null {
  const hdr = parseBitstreamHeader(buf);
  if (!hdr || hdr.messageType !== MSG_REMOTE_PLAYER_VEHICLE_STATE || hdr.headerFlag !== 0) {
    return null;
  }
  const r = hdr.reader;
  return {
    playerIndex: r.readBits(5),
    updateId: r.readBits(6),
    baselineId: r.readBits(3),
    remoteSeq: r.readBits(4),
    updateTickCount: r.readBits(5),
    controlFlags: readControlFlags(r),
    aimNormal: readNormal8(r),
    digitalThrottle: readDigitalThrottle(r),
    fixed1Bit: r.readBit(),
    weaponIndex: r.readBits(3),
    grenadeIndex: r.readBits(2),
    objectIndex: r.readBits(9),
    position: readLocalityPosition(r, null),
    velocity: readTranslationalVelocity(r),
    angularVelocity: readAngularVelocity(r),
    forward: readNormal8(r),
    up: readNormal8(r),
  };
}

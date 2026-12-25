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
  readControlFlags,
  readDigitalThrottle,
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
export const MSG_PLAYER_ADD = 0x07;
export const MSG_PLAYER_UNIT_BIND = 0x08;
export const MSG_CLIENT_INPUT = 0x0d;
export const MSG_HUD_CHAT = 0x0f;
export const MSG_SLAYER_SCOREBOARD = 0x10;
export const MSG_PLAYER_STATS = 0x15;
export const MSG_UNIT_CREATE = 0x1d;
export const MSG_LOCAL_PLAYER_POS = 0x23;
export const MSG_REMOTE_PLAYER_ACTION_UPDATE = 0x26;
export const MSG_REMOTE_PLAYER_STATE = 0x29;
export const MSG_MOTD = 0x36;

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
  weaponIndex?: number; // 3b
  field15?: number; // 6b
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
    w.writeBits((u.weaponIndex ?? 0x7) & 0x7, 3);
    w.writeBits((u.field15 ?? 0x15) & 0x3f, 6);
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

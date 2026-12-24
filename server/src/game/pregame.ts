/**
 * Pre-game Channel 1 bitstream messages `0x22` (protocol parameters) and
 * `0x21` (server info, default Slayer game_variant, and 16-slot roster).
 *
 * Reference: docs/HALO_CE_NETWORK_SPEC.md §§3.3, 3.5, 5.4.
 */

import { BitWriter, frameBitstreamPacket } from "../net/bitstream.js";

export const BITSTREAM_MSG_SERVER_INFO = 0x21;
export const BITSTREAM_MSG_PROTOCOL_PARAMS = 0x22;

export const REJECT_REASON_MAP_CHECKSUM = 0x00;
export const REJECT_REASON_BAD_HASH = 0x01;
export const REJECT_REASON_BAD_PASSWORD = 0x02;
export const REJECT_REASON_GAME_FULL = 0x03;
export const REJECT_REASON_BAD_CDKEY = 0x04;
export const REJECT_REASON_BANNED = 0x06;
export const REJECT_REASON_KICKED = 0x07;

export const REJECT_REASON_LABELS: Record<number, string> = {
  0x00: "UNKNOWN (MAP CHECKSUM / STATE)",
  0x01: "UNKNOWN (KEY HASH MISMATCH)",
  0x02: "BAD PASSWORD",
  0x03: "GAME FULL",
  0x04: "BAD CDKEY",
  0x05: "BAD CDKEY",
  0x06: "BANNED",
  0x07: "KICKED",
};

export interface RosterPlayer {
  name: string;
  color: number;
  icon: number;
  machineIndex: number;
  controllerIndex: number;
  team: number;
  playerListIndex: number;
}

export interface ServerInfo21Options {
  serverName: string;
  mapName: string;
  mapFlags?: number;
  variantName?: string;
  serverState: number;
  maxPlayers: number;
  flagsWord?: number;
  players: (RosterPlayer | null)[];
  field8?: number;
  field9?: number;
  field10?: number;
}

/**
 * Encodes Channel 1 `0x22` (protocol parameters):
 * - 2-bit counter (0..3) encoded in the 8-bit `integer_small` field
 * - 64 × uint32 `parameters_protocol_array` (full sync, no presence mask)
 */
export function encodeProtocolParams22(counter: number, params?: Uint32Array): Buffer {
  return frameBitstreamPacket(BITSTREAM_MSG_PROTOCOL_PARAMS, 0, (w) => {
    w.writeUint8(counter & 0x03);
    for (let i = 0; i < 64; i++) {
      w.writeUint32(params && i < params.length ? params[i] : 0);
    }
  });
}

function writeDefaultSlayerVariant(w: BitWriter, variantName: string): void {
  // [2] game_variant (Kind 9):
  //   description (5-bit len + UTF-16LE, max 24)
  w.writeUtf16LePrefixed(variantName, 5, 24);
  //   game_engine_index (uint32: 2 = Slayer)
  w.writeUint32(2);
  //   universal_variant (24 fields, 484 bits)
  w.writeBoolean(false); // teams
  w.writeUint8(0); // flags_a
  w.writeUint8(0); // flags_b
  w.writeUint8(0); // flags_c
  w.writeBits(0, 9); // 9-bit flags
  w.writeUint32(0); // odd_man_out / objective
  w.writeBoolean(true); // shield_enabled
  w.writeUint8(0); // player_speed
  w.writeUint8(0); // starting_equipment
  w.writeUint8(0); // vehicle_respawn
  w.writeUint32(0); // respawn_time
  w.writeUint32(0); // suicide_penalty
  w.writeUint32(0); // lives
  w.writeUint32(0); // score_to_win
  w.writeFloat32(1.0); // player_health
  w.writeUint32(0); // radar
  w.writeUint32(0); // friendly_fire
  w.writeUint32(0); // friendly_fire_penalty
  w.writeUint32(0); // team_scoring
  w.writeUint32(0); // unused
  w.writeUint8(0); // weapon_set
  w.writeUint32(0); // game_flags
  w.writeBoolean(false); // infinite_grenades
  w.writeUint32(0); // time_limit
  //   game_engine_variant (56 × u8 = 448 bits)
  for (let i = 0; i < 56; i++) {
    w.writeUint8(0);
  }
  //   game_variant_flags (1 bit)
  w.writeBoolean(false);
}

/**
 * Encodes Channel 1 `0x21` (server info & 16-slot initial roster).
 */
export function encodeServerInfo21(opts: ServerInfo21Options): Buffer {
  const activeCount = opts.players.filter((p) => p !== null).length;

  return frameBitstreamPacket(BITSTREAM_MSG_SERVER_INFO, 0, (w) => {
    // [0] network_game_name (Kind 6: 7-bit len + UTF-16LE, max 64 chars)
    w.writeUtf16LePrefixed(opts.serverName, 7, 64);

    // [1] network_map (Kind 9: integer_large + 8-bit len ASCII map_name, max 128)
    w.writeUint32(opts.mapFlags ?? 0);
    w.writeAsciiPrefixed(opts.mapName, 8, 128);

    // [2] game_variant (default Slayer)
    writeDefaultSlayerVariant(w, opts.variantName ?? "Slayer");

    // [3..4] server_state, max_players (integer_small × 2)
    w.writeUint8(opts.serverState & 0xff);
    w.writeUint8(opts.maxPlayers & 0xff);

    // [5..6] flags/password word, current_player_count (integer_medium × 2)
    w.writeUint16(opts.flagsWord ?? 0);
    w.writeUint16(activeCount);

    // [7] network_game_players (Kind 8 array, 16 × network_player)
    for (let i = 0; i < 16; i++) {
      const p = i < opts.players.length ? opts.players[i] : null;
      if (p) {
        w.writeUtf16LePrefixed(p.name, 4, 12);
        w.writeUint16(p.color);
        w.writeUint16(p.icon);
        w.writeUint8(p.machineIndex);
        w.writeUint8(p.controllerIndex);
        w.writeUint8(p.team);
        w.writeUint8(p.playerListIndex);
      } else {
        w.writeUtf16LePrefixed("", 4, 12);
        w.writeUint16(0);
        w.writeUint16(0);
        w.writeUint8(0xff);
        w.writeUint8(0);
        w.writeUint8(0);
        w.writeUint8(0xff);
      }
    }

    // [8..10] integer_large × 3
    w.writeUint32(opts.field8 ?? 0);
    w.writeUint32(opts.field9 ?? 0);
    w.writeUint32(opts.field10 ?? 0);
  });
}

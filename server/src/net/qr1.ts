// Legacy GameSpy QR1 (Query & Reporting v1) responder for Halo CE.

import { DEFAULT_SERVER_INFO, type Qr2ServerInfo } from "./qr2.js";

export const QR1_MAGIC = 0x5c; // '\\'

export interface Qr1PlayerEntry {
  name: string;
  score?: number;
  ping?: number;
  team?: number;
}

const SUPPORTED_QUERIES = new Set(["info", "basic", "status", "rules", "players", "query"]);

function buildServerKeyValues(info: Qr2ServerInfo): string {
  // Exact key order from haloceded.exe keylist_callback (0x00529ee0–0x00529f74)
  const pairs: ReadonlyArray<readonly [string, string | number]> = [
    ["hostname", info.hostname],
    ["hostport", info.hostport],
    ["gamever", info.gamever],
    ["maxplayers", info.maxplayers],
    ["password", info.password],
    ["mapname", info.mapname],
    ["dedicated", info.dedicated],
    ["gamemode", info.gamemode],
    ["game_classic", info.game_classic],
    ["numplayers", info.numplayers],
    ["gametype", info.gametype],
    ["teamplay", info.teamplay],
    ["gamevariant", info.gamevariant],
    ["fraglimit", info.fraglimit],
    ["player_flags", 0],
    ["game_flags", 0],
  ];
  return pairs.map(([k, v]) => `\\${k}\\${v}`).join("");
}

function buildPlayerKeyValues(players: ReadonlyArray<Qr1PlayerEntry>): string {
  return players
    .map(
      (p, i) =>
        `\\player_${i}\\${p.name}\\score_${i}\\${p.score ?? 0}\\ping_${i}\\${p.ping ?? 0}\\team_${i}\\${p.team ?? 0}`,
    )
    .join("");
}

/**
 * Handles an incoming legacy GameSpy QR1 datagram (starting with '\\', 0x5C).
 * Supports \info\, \basic\, \status\, \rules\, \players\, \query, and \echo\<text> (case-insensitive).
 * Returns the backslash-delimited response Buffer, or null if unrecognized.
 */
export function handleQr1Packet(
  buf: Uint8Array,
  info: Qr2ServerInfo = DEFAULT_SERVER_INFO,
  players: ReadonlyArray<Qr1PlayerEntry> = [],
): Buffer | null {
  if (buf.length === 0 || buf[0] !== QR1_MAGIC) {
    return null;
  }

  const raw = Buffer.from(buf).toString("ascii").replace(/\0+$/, "");
  const parts = raw.split("\\").slice(1);
  if (parts.length === 0) {
    return null;
  }

  const cmd = parts[0].toLowerCase();

  if (cmd === "echo") {
    const echoText = parts.slice(1).join("\\");
    return Buffer.from(`\\echo\\${echoText}\\final\\\\queryid\\1.1`, "ascii");
  }

  if (!SUPPORTED_QUERIES.has(cmd)) {
    return null;
  }

  let response = buildServerKeyValues(info);
  if (cmd === "status" || cmd === "players" || cmd === "query") {
    response += buildPlayerKeyValues(players);
  }
  response += "\\final\\\\queryid\\1.1";

  return Buffer.from(response, "ascii");
}

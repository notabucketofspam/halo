// GameSpy QR2 (Query & Reporting v2) responder for Halo CE.

export const QR2_MAGIC_0 = 0xfe;
export const QR2_MAGIC_1 = 0xfd;

export const QR2_PACKET_QUERY = 0x00;
export const QR2_PACKET_CHALLENGE = 0x01;
export const QR2_PACKET_ECHO = 0x02;
export const QR2_PACKET_ECHO_RESPONSE = 0x05;

export interface Qr2ServerInfo {
  hostname: string;
  gamever: string;
  hostport: number;
  mapname: string;
  gametype: string;
  gamevariant: string;
  numplayers: number;
  maxplayers: number;
  gamemode: string;
  teamplay: number;
  fraglimit: number;
  password: number;
  dedicated: number;
  game_classic: number;
}

export const DEFAULT_SERVER_INFO: Qr2ServerInfo = {
  hostname: "HALO SERVER",
  gamever: "01.00.10.0621",
  hostport: 2302,
  mapname: "bloodgulch",
  gametype: "Slayer",
  gamevariant: "Slayer",
  numplayers: 0,
  maxplayers: 16,
  gamemode: "openplaying",
  teamplay: 0,
  fraglimit: 25,
  password: 0,
  dedicated: 1,
  game_classic: 0,
};

const SERVER_KEY_MAP: ReadonlyArray<readonly [number, keyof Qr2ServerInfo]> = [
  [0x01, "hostname"],
  [0x02, "gamever"],
  [0x03, "hostport"],
  [0x05, "mapname"],
  [0x06, "gametype"],
  [0x07, "gamevariant"],
  [0x08, "numplayers"],
  [0x0a, "maxplayers"],
  [0x0b, "gamemode"],
  [0x0c, "teamplay"],
  [0x0d, "fraglimit"],
  [0x13, "password"],
  [0x33, "dedicated"],
  [0x36, "game_classic"],
];

function writeCString(chunks: Buffer[], str: string): void {
  chunks.push(Buffer.from(str, "ascii"), Buffer.from([0x00]));
}

/**
 * Handles an incoming QR2 datagram (starting with 0xFE 0xFD, length >= 7).
 * Returns the response Buffer, or null if no reply is warranted.
 */
export function handleQr2Packet(
  buf: Uint8Array,
  info: Qr2ServerInfo = DEFAULT_SERVER_INFO,
): Buffer | null {
  if (buf.length < 7 || buf[0] !== QR2_MAGIC_0 || buf[1] !== QR2_MAGIC_1) {
    return null;
  }

  const packetType = buf[2];
  const instanceKey = Buffer.from(buf.subarray(3, 7));

  if (packetType === QR2_PACKET_ECHO) {
    const echoLen = Math.min(buf.length - 3, 32);
    const out = Buffer.allocUnsafe(1 + echoLen);
    out[0] = QR2_PACKET_ECHO_RESPONSE;
    out.set(buf.subarray(3, 3 + echoLen), 1);
    return out;
  }

  if (packetType === QR2_PACKET_QUERY) {
    let offset = 7;

    // Parse requested server key IDs
    let requestedServerKeys: Set<number> | "all" | "none" = "all";
    if (offset < buf.length) {
      const count = buf[offset++];
      if (count === 0x00) {
        requestedServerKeys = "none";
      } else if (count === 0xff) {
        requestedServerKeys = "all";
      } else {
        const ids = new Set<number>();
        for (let i = 0; i < count && offset < buf.length; i++) {
          ids.add(buf[offset++]);
        }
        requestedServerKeys = ids;
      }
    }

    // Advance past player_key_count / player_key_ids (currently empty player list)
    if (offset < buf.length) {
      const pCount = buf[offset++];
      if (pCount !== 0x00 && pCount !== 0xff) {
        offset += pCount;
      }
    }

    // Advance past team_key_count / team_key_ids (currently empty team list)
    if (offset < buf.length) {
      const tCount = buf[offset++];
      if (tCount !== 0x00 && tCount !== 0xff) {
        offset += tCount;
      }
    }

    const chunks: Buffer[] = [Buffer.from([QR2_PACKET_QUERY]), instanceKey];

    if (requestedServerKeys !== "none") {
      for (const [keyId, prop] of SERVER_KEY_MAP) {
        if (requestedServerKeys === "all" || requestedServerKeys.has(keyId)) {
          writeCString(chunks, prop);
          writeCString(chunks, String(info[prop]));
        }
      }
    }
    // Terminate server key/value pairs
    chunks.push(Buffer.from([0x00]));

    // Empty player section (0 players) and empty team section (0 teams)
    chunks.push(Buffer.from([0x00, 0x00]));

    return Buffer.concat(chunks);
  }

  return null;
}

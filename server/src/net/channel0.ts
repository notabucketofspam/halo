/**
 * Channel 0 Outer Framing (12-bit frame prefix + nibble-shifted 16-bit LE sub-packet header)
 * and core pre-game packet serializers/parsers (max_version = 1).
 *
 * Reference: docs/HALO_CE_NETWORK_SPEC.md §§1.3, 1.4, 3.1, 3.5.
 */

export const CH0_FLAGS_NIBBLE = 0x0c; // 0b1100 for reliable pre-game control frames

export const CH0_PKT_CLIENT_PING = 0x01; // class 0
export const CH0_PKT_SERVER_PONG = 0x03; // class 1
export const CH0_PKT_SERVER_CHALLENGE = 0x04; // class 2
export const CH0_PKT_MACHINE_REJECTED = 0x06; // class 2
export const CH0_PKT_BEGIN_GAME = 0x0a; // class 2
export const CH0_PKT_JOIN_REQUEST = 0x0e; // class 3
export const CH0_PKT_CLIENT_LOADED = 0x1a; // class 5

export const JOIN_MAGIC_CONSTANT = "message in a bot";

/**
 * Realigns a Channel 0 frame body (with trailing 4-byte CRC-32 already stripped)
 * by shifting body[1:] right by 4 bits LSB-first to byte-align the inner sub-packet.
 */
export function realignNibbleShift(body: Uint8Array): Buffer {
  if (body.length < 2) {
    return Buffer.alloc(0);
  }
  const data = body.subarray(1);
  const out = Buffer.allocUnsafe(data.length - 1);
  for (let i = 0; i < out.length; i++) {
    out[i] = ((data[i] >> 4) | ((data[i + 1] & 0x0f) << 4)) & 0xff;
  }
  return out;
}

/**
 * Encodes a Channel 0 inner packet (version + payload + packet_type) into the
 * 12-bit outer frame prefix (outer_mode = 0) + nibble-shifted 16-bit LE sub-packet header.
 */
export function encodeChannel0Frame(
  packetType: number,
  payload: Uint8Array,
  version = 1,
  flagsNibble = CH0_FLAGS_NIBBLE,
): Buffer {
  // Inner sub-packet: [2B sub-packet header] [1B version] [payload] [1B packet_type]
  const subPacketLen = 2 + 1 + payload.length + 1;
  const subHeader = ((subPacketLen << 4) | (flagsNibble & 0x0f)) & 0xffff;

  const inner = Buffer.allocUnsafe(subPacketLen);
  inner.writeUInt16LE(subHeader, 0);
  inner[2] = version & 0xff;
  inner.set(payload, 3);
  inner[subPacketLen - 1] = packetType & 0xff;

  // Outer 12-bit prefix: body_length = len(subPacket) + 2 (outer_mode bit 11 = 0)
  const bodyLength = subPacketLen + 2;
  const outerPrefix = bodyLength & 0x07ff; // bit 11 = 0 (outer_mode = 0)

  // Shift inner left by 4 bits starting at bit 12 (high nibble of byte 1).
  // Total bytes = 2 + (subPacketLen - 1) + 1 = subPacketLen + 2.
  const out = Buffer.alloc(bodyLength);
  out[0] = outerPrefix & 0xff;
  out[1] = ((outerPrefix >> 8) & 0x0f) | ((inner[0] & 0x0f) << 4);
  for (let i = 0; i < subPacketLen - 1; i++) {
    out[2 + i] = ((inner[i] >> 4) & 0x0f) | ((inner[i + 1] & 0x0f) << 4);
  }
  out[bodyLength - 1] = (inner[subPacketLen - 1] >> 4) & 0x0f;
  return out;
}

export interface DecodedChannel0Frame {
  outerMode: number;
  outerLength: number;
  flagsNibble: number;
  subPacketLength: number;
  version: number;
  packetType: number;
  payload: Buffer;
}

/**
 * Decodes a Channel 0 frame body (CRC-32 already stripped) using realignNibbleShift.
 * Returns null if the frame is malformed or not a Channel 0 (outer_mode = 0) frame.
 */
export function decodeChannel0Frame(body: Uint8Array): DecodedChannel0Frame | null {
  if (body.length < 6) {
    return null;
  }
  const outerPrefix = body[0] | ((body[1] & 0x0f) << 8);
  const outerMode = (outerPrefix >> 11) & 1;
  const outerLength = outerPrefix & 0x07ff;
  if (outerMode !== 0) {
    return null;
  }

  const inner = realignNibbleShift(body);
  if (inner.length < 4) {
    return null;
  }

  const flagsNibble = inner[0] & 0x0f;
  if ((flagsNibble & 0x03) !== 0 || ((flagsNibble >> 2) & 0x03) !== 3) {
    return null;
  }

  const subHeader = inner.readUInt16LE(0);
  const subPacketLength = subHeader >> 4;
  if (subPacketLength < 4 || subPacketLength > inner.length) {
    return null;
  }

  const packet = inner.subarray(0, subPacketLength);
  const version = packet[2];
  const packetType = packet[subPacketLength - 1];
  if (packetType >= 39) {
    return null;
  }

  const payload = Buffer.from(packet.subarray(3, subPacketLength - 1));
  return {
    outerMode,
    outerLength,
    flagsNibble,
    subPacketLength,
    version,
    packetType,
    payload,
  };
}

// --- Helpers for big-endian UTF-16 (wchar_t BE) and null-terminated ASCII ---

function readUtf16BeString(buf: Uint8Array, offset: number, charCount: number): string {
  const chars: number[] = [];
  for (let i = 0; i < charCount; i++) {
    const pos = offset + i * 2;
    if (pos + 1 >= buf.length) {
      break;
    }
    const code = (buf[pos] << 8) | buf[pos + 1];
    if (code === 0) {
      break;
    }
    chars.push(code);
  }
  return String.fromCharCode(...chars);
}

function writeUtf16BeString(
  buf: Buffer,
  offset: number,
  charCount: number,
  value: string,
): void {
  for (let i = 0; i < charCount; i++) {
    const code = i < value.length ? value.charCodeAt(i) : 0;
    buf.writeUInt16BE(code, offset + i * 2);
  }
}

function readCString(buf: Uint8Array, offset: number, maxLen: number): string {
  let end = offset;
  const limit = Math.min(buf.length, offset + maxLen);
  while (end < limit && buf[end] !== 0) {
    end++;
  }
  return Buffer.from(buf.subarray(offset, end)).toString("ascii");
}

// --- 0x01 / 0x03: Channel 0 keepalive ping/pong (unreliable) ---

export function parseClientPing01(payload: Uint8Array): { clientTime: number } | null {
  if (payload.length < 4) {
    return null;
  }
  return { clientTime: Buffer.from(payload).readUInt32BE(0) };
}

export function encodeServerPong03(clientTime: number, serverTime: number): Buffer {
  const payload = Buffer.allocUnsafe(8);
  payload.writeUInt32BE(clientTime >>> 0, 0);
  payload.writeUInt32BE(serverTime >>> 0, 4);
  return encodeChannel0Frame(CH0_PKT_SERVER_PONG, payload);
}

// --- 0x04: message_server_new_client_challenge_packet (class 2) ---

export interface ServerChallengePacket {
  challenge: Buffer; // 8 bytes, null-padded ASCII
  fieldA: number; // uint32 BE
  fieldB: number; // uint32 BE
  mapName: string; // null-terminated ASCII, up to 127 B
}

export function encodeServerChallenge04(pkt: ServerChallengePacket): Buffer {
  const mapBytes = Buffer.from(pkt.mapName.slice(0, 127), "ascii");
  const payload = Buffer.alloc(8 + 1 + 4 + 4 + mapBytes.length + 1);
  pkt.challenge.copy(payload, 0, 0, Math.min(8, pkt.challenge.length));
  payload[8] = 0; // 1-byte NUL/pad on the wire before fieldA
  payload.writeUInt32BE(pkt.fieldA >>> 0, 9);
  payload.writeUInt32BE(pkt.fieldB >>> 0, 13);
  mapBytes.copy(payload, 17);
  payload[17 + mapBytes.length] = 0;
  return encodeChannel0Frame(CH0_PKT_SERVER_CHALLENGE, payload);
}

export function parseServerChallenge04(payload: Uint8Array): ServerChallengePacket | null {
  if (payload.length < 18) {
    return null;
  }
  const view = Buffer.from(payload);
  return {
    challenge: Buffer.from(view.subarray(0, 8)),
    fieldA: view.readUInt32BE(9),
    fieldB: view.readUInt32BE(13),
    mapName: readCString(view, 17, 127),
  };
}

// --- 0x06: message_server_machine_rejected_packet (class 2) ---

export function encodeMachineRejected06(reasonCode: number): Buffer {
  const payload = Buffer.allocUnsafe(4);
  payload.writeUInt32BE(reasonCode >>> 0, 0);
  return encodeChannel0Frame(CH0_PKT_MACHINE_REJECTED, payload);
}

export function parseMachineRejected06(payload: Uint8Array): { reasonCode: number } | null {
  if (payload.length < 4) {
    return null;
  }
  return { reasonCode: Buffer.from(payload).readUInt32BE(0) };
}

// --- 0x0a: message_server_begin_game_packet (class 2) ---

export function encodeBeginGame0a(value = 0): Buffer {
  const payload = Buffer.allocUnsafe(4);
  payload.writeUInt32BE(value >>> 0, 0);
  return encodeChannel0Frame(CH0_PKT_BEGIN_GAME, payload);
}

export function parseBeginGame0a(payload: Uint8Array): { value: number } | null {
  if (payload.length < 4) {
    return null;
  }
  return { value: Buffer.from(payload).readUInt32BE(0) };
}

// --- 0x0e: message_client_join_game_request_packet (class 3) ---

export interface JoinGameRequestPacket {
  magic: string; // 16B ASCII constant "message in a bot"
  password: string; // wchar_t[9] BE
  cdKeyResponse: string; // 73B null-terminated ASCII
  playerFlag: number; // 1B team/flag
  playerName: string; // wchar_t[12] BE
  color0: number; // uint16 BE
  color1: number; // uint16 BE
  metadata: Buffer; // 4B metadata
  xoredMapChecksum: number; // uint32 BE
}

export function encodeJoinGameRequest0e(pkt: JoinGameRequestPacket): Buffer {
  const payload = Buffer.alloc(0x90); // 144 bytes
  Buffer.from(pkt.magic.slice(0, 16), "ascii").copy(payload, 0x00);
  writeUtf16BeString(payload, 0x10, 9, pkt.password);
  Buffer.from(pkt.cdKeyResponse.slice(0, 72), "ascii").copy(payload, 0x22);
  payload[0x6b] = pkt.playerFlag & 0xff;
  writeUtf16BeString(payload, 0x6c, 12, pkt.playerName);
  payload.writeUInt16BE(pkt.color0 & 0xffff, 0x84);
  payload.writeUInt16BE(pkt.color1 & 0xffff, 0x86);
  pkt.metadata.copy(payload, 0x88, 0, Math.min(4, pkt.metadata.length));
  payload.writeUInt32BE(pkt.xoredMapChecksum >>> 0, 0x8c);
  return encodeChannel0Frame(CH0_PKT_JOIN_REQUEST, payload);
}

export function parseJoinGameRequest0e(payload: Uint8Array): JoinGameRequestPacket | null {
  if (payload.length < 0x90) {
    return null;
  }
  const view = Buffer.from(payload);
  return {
    magic: view.subarray(0x00, 0x10).toString("ascii"),
    password: readUtf16BeString(view, 0x10, 9),
    cdKeyResponse: readCString(view, 0x22, 73),
    playerFlag: view[0x6b],
    playerName: readUtf16BeString(view, 0x6c, 12),
    color0: view.readUInt16BE(0x84),
    color1: view.readUInt16BE(0x86),
    metadata: Buffer.from(view.subarray(0x88, 0x8c)),
    xoredMapChecksum: view.readUInt32BE(0x8c),
  };
}

// --- 0x1a: message_client_loaded_packet (class 5) ---

export function encodeClientLoaded1a(value = 0): Buffer {
  const payload = Buffer.allocUnsafe(4);
  payload.writeUInt32BE(value >>> 0, 0);
  return encodeChannel0Frame(CH0_PKT_CLIENT_LOADED, payload);
}

export function parseClientLoaded1a(payload: Uint8Array): { value: number } | null {
  if (payload.length < 4) {
    return null;
  }
  return { value: Buffer.from(payload).readUInt32BE(0) };
}

// Halo CE CRC-32: IEEE 802.3 reflected polynomial (0xEDB88320),
// initial value 0xFFFFFFFF, NO final XOR, stored as 4-byte LE uint32.

const CRC32_TABLE = new Uint32Array(256);

for (let i = 0; i < 256; i++) {
  let c = i;
  for (let bit = 0; bit < 8; bit++) {
    c = (c & 1) !== 0 ? (0xedb88320 ^ (c >>> 1)) >>> 0 : c >>> 1;
  }
  CRC32_TABLE[i] = c >>> 0;
}

/**
 * Computes Halo CE CRC-32 (IEEE 802.3 reflected, initial 0xFFFFFFFF, no final XOR).
 */
export function crc32Halo(data: Uint8Array, initial = 0xffffffff): number {
  let crc = initial >>> 0;
  for (let i = 0; i < data.length; i++) {
    crc = (CRC32_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8)) >>> 0;
  }
  return crc >>> 0;
}

/**
 * Appends a 4-byte little-endian Halo CE CRC-32 trailer to a payload buffer.
 */
export function appendCrc32(payload: Uint8Array): Buffer {
  const out = Buffer.allocUnsafe(payload.length + 4);
  out.set(payload, 0);
  out.writeUInt32LE(crc32Halo(payload), payload.length);
  return out;
}

/**
 * Verifies the trailing 4-byte LE Halo CE CRC-32.
 * Returns the payload without the trailer if valid, or null otherwise.
 */
export function verifyAndStripCrc32(data: Uint8Array): Buffer | null {
  if (data.length < 4) {
    return null;
  }
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
  const payloadLen = buf.length - 4;
  const expected = buf.readUInt32LE(payloadLen);
  const actual = crc32Halo(buf.subarray(0, payloadLen));
  if (actual !== expected) {
    return null;
  }
  return buf.subarray(0, payloadLen);
}

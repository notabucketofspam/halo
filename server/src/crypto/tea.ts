// 32-round TEA block cipher and Halo CE packet-level encryption/decryption.
// Uses unsigned 32-bit math (>>> 0) and little-endian uint32 words.

export type TeaKey = readonly [number, number, number, number];

const TEA_DELTA = 0x9e3779b9;
const TEA_DECRYPT_INIT_SUM = 0xc6ef3720;
const TEA_DECRYPT_DELTA = 0x61c88647;

export function teaEncryptBlock(
  v0In: number,
  v1In: number,
  k: TeaKey,
): [number, number] {
  let v0 = v0In >>> 0;
  let v1 = v1In >>> 0;
  let s = 0;

  for (let i = 0; i < 32; i++) {
    s = (s + TEA_DELTA) >>> 0;
    v0 = (v0 + ((((v1 << 4) + k[0]) ^ ((v1 >>> 5) + k[1]) ^ (s + v1)) >>> 0)) >>> 0;
    v1 = (v1 + ((((v0 >>> 5) + k[3]) ^ ((v0 << 4) + k[2]) ^ (s + v0)) >>> 0)) >>> 0;
  }

  return [v0 >>> 0, v1 >>> 0];
}

export function teaDecryptBlock(
  v0In: number,
  v1In: number,
  k: TeaKey,
): [number, number] {
  let v0 = v0In >>> 0;
  let v1 = v1In >>> 0;
  let s = TEA_DECRYPT_INIT_SUM;

  for (let i = 0; i < 32; i++) {
    v1 = (v1 - ((((v0 >>> 5) + k[3]) ^ ((v0 << 4) + k[2]) ^ (s + v0)) >>> 0)) >>> 0;
    v0 = (v0 - ((((v1 << 4) + k[0]) ^ ((v1 >>> 5) + k[1]) ^ (s + v1)) >>> 0)) >>> 0;
    s = (s + TEA_DECRYPT_DELTA) >>> 0;
  }

  return [v0 >>> 0, v1 >>> 0];
}

/**
 * Encrypts a packet buffer using Halo CE's TEA scheme.
 * - Buffers shorter than 8 bytes are returned unchanged.
 * - Aligned 8-byte blocks are encrypted forward.
 * - If length is not a multiple of 8, the trailing 8 bytes [len-8..len] are also encrypted.
 */
export function teaEncryptPacket(input: Uint8Array, k: TeaKey): Buffer {
  const out = Buffer.from(input);
  const len = out.length;
  if (len < 8) {
    return out;
  }

  const alignedEnd = Math.floor(len / 8) * 8;
  for (let off = 0; off < alignedEnd; off += 8) {
    const [v0, v1] = teaEncryptBlock(out.readUInt32LE(off), out.readUInt32LE(off + 4), k);
    out.writeUInt32LE(v0, off);
    out.writeUInt32LE(v1, off + 4);
  }

  if (len % 8 !== 0) {
    const off = len - 8;
    const [v0, v1] = teaEncryptBlock(out.readUInt32LE(off), out.readUInt32LE(off + 4), k);
    out.writeUInt32LE(v0, off);
    out.writeUInt32LE(v1, off + 4);
  }

  return out;
}

/**
 * Decrypts a packet buffer using Halo CE's TEA scheme (exact reverse of encrypt).
 * - Buffers shorter than 8 bytes are returned unchanged.
 * - If length is not a multiple of 8, the trailing 8 bytes [len-8..len] are decrypted first.
 * - Aligned 8-byte blocks are then decrypted.
 */
export function teaDecryptPacket(input: Uint8Array, k: TeaKey): Buffer {
  const out = Buffer.from(input);
  const len = out.length;
  if (len < 8) {
    return out;
  }

  if (len % 8 !== 0) {
    const off = len - 8;
    const [v0, v1] = teaDecryptBlock(out.readUInt32LE(off), out.readUInt32LE(off + 4), k);
    out.writeUInt32LE(v0, off);
    out.writeUInt32LE(v1, off + 4);
  }

  const alignedEnd = Math.floor(len / 8) * 8;
  for (let off = 0; off < alignedEnd; off += 8) {
    const [v0, v1] = teaDecryptBlock(out.readUInt32LE(off), out.readUInt32LE(off + 4), k);
    out.writeUInt32LE(v0, off);
    out.writeUInt32LE(v1, off + 4);
  }

  return out;
}

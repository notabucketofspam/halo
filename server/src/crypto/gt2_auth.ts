import { randomBytes } from "node:crypto";
import type { TeaKey } from "./tea.js";

export const GT2_CHALLENGE_KEY = Buffer.from("3b8dd8995f7c40a9a5c5b7dd5b481341", "ascii");

const DH_G = 3n;
const DH_P = 65537n; // 0x10001

function toSignedByte(b: number): number {
  return b >= 128 ? b - 256 : b;
}

/**
 * Verifies the GT2 challenge parity invariant (`FUN_00539650` in `haloceded.exe`).
 * If a received challenge fails this check, Halo CE's `FUN_00539750` fills all 32
 * response bytes with random printable ASCII instead of running the transform.
 */
export function isValidGt2Challenge(challenge: Uint8Array): boolean {
  if (challenge.length < 32) {
    return false;
  }
  const b0 = challenge[0];
  let state = 0;
  for (let i = 1; i < 32; i++) {
    state ^= ((challenge[i - 1] ^ b0 ^ i) & 1) ^ (challenge[i - 1] < b0 ? 1 : 0) ^ (b0 < 0x4f ? 1 : 0);
    if ((challenge[i] & 1) !== state) {
      return false;
    }
  }
  return true;
}

/**
 * Generates a printable ASCII GT2 challenge (0x21..0x7D) that satisfies the
 * parity invariant checked by Halo CE before running `gt2ChallengeTransform`.
 */
export function generateGt2Challenge(length = 32): Buffer {
  const out = Buffer.allocUnsafe(length);
  const rnd = randomBytes(length);
  for (let i = 0; i < length; i++) {
    out[i] = (rnd[i] % 0x5d) + 0x21;
  }
  if (length > 1) {
    const b0 = out[0];
    let state = 0;
    for (let i = 1; i < length; i++) {
      state ^= ((out[i - 1] ^ b0 ^ i) & 1) ^ (out[i - 1] < b0 ? 1 : 0) ^ (b0 < 0x4f ? 1 : 0);
      if ((out[i] & 1) !== state) {
        out[i] = out[i] === 0x7d ? out[i] - 1 : out[i] + 1;
      }
    }
  }
  return out;
}

/**
 * GT2 challenge-response transform using the hardcoded 32-byte key.
 * Indices 0 and 0x0D (13) are ignored during validation.
 */
export function gt2ChallengeTransform(
  src: Uint8Array,
  key: Uint8Array = GT2_CHALLENGE_KEY,
): Buffer {
  const klen = key.length;
  const out = Buffer.allocUnsafe(32);

  for (let i = 0; i < 32; i++) {
    if (i === 0 || i === 0x0d) {
      out[i] = 0x21; // '!' (senders may use random printable ASCII)
    } else {
      const d = toSignedByte(i === 1 || i === 0x0e ? src[i] : src[i - 1]);
      const k1 = toSignedByte(key[(src[i] + i) % klen]);
      const u5 = (k1 + src[i] * i) & 0x1f;
      // Handle signed modulo identically to Python's % with positive klen
      const idx2 = (((d * i * 0x4647) % klen) + klen) % klen;
      const k2 = toSignedByte(key[idx2]);
      out[i] = (Math.abs(src[u5] ^ k2) % 0x5d) + 0x21;
    }
  }

  return out;
}

/**
 * Validates a peer's 32-byte challenge response against our original challenge,
 * skipping indices 0 and 0x0D (13).
 */
export function validateGt2ChallengeResponse(
  challenge: Uint8Array,
  response: Uint8Array,
  key: Uint8Array = GT2_CHALLENGE_KEY,
): boolean {
  if (challenge.length < 32 || response.length < 32) {
    return false;
  }
  const expected = gt2ChallengeTransform(challenge, key);
  for (let i = 0; i < 32; i++) {
    if (i === 0 || i === 0x0d) {
      continue;
    }
    if (response[i] !== expected[i]) {
      return false;
    }
  }
  return true;
}

function modPow(base: bigint, exp: bigint, mod: bigint): bigint {
  let result = 1n;
  let b = base % mod;
  let e = exp;
  while (e > 0n) {
    if ((e & 1n) === 1n) {
      result = (result * b) % mod;
    }
    e >>= 1n;
    b = (b * b) % mod;
  }
  return result;
}

function bigintTo16BytesBE(value: bigint): Buffer {
  const buf = Buffer.alloc(16);
  let v = value;
  for (let i = 15; i >= 0; i--) {
    buf[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return buf;
}

function bytesBEToBigint(buf: Uint8Array): bigint {
  let v = 0n;
  for (let i = 0; i < buf.length; i++) {
    v = (v << 8n) | BigInt(buf[i]);
  }
  return v;
}

export interface DhKeyPair {
  privateExp: bigint;
  publicKey: Buffer; // 16-byte big-endian
}

/**
 * Generates a Halo CE GT2 Diffie-Hellman key pair (g = 3, p = 65537).
 */
export function generateDhKeyPair(): DhKeyPair {
  const privBytes = randomBytes(8);
  const privateExp = bytesBEToBigint(privBytes);
  const pubVal = modPow(DH_G, privateExp, DH_P);
  return {
    privateExp,
    publicKey: bigintTo16BytesBE(pubVal),
  };
}

/**
 * Computes the 16-byte big-endian DH shared secret and unpacks it
 * into 4 little-endian uint32 TEA key words.
 */
export function deriveTeaKey(privateExp: bigint, peerPublicKeyBE: Uint8Array): TeaKey {
  const peerPub = bytesBEToBigint(peerPublicKeyBE);
  const sharedVal = modPow(peerPub, privateExp, DH_P);
  const sharedBuf = bigintTo16BytesBE(sharedVal);
  return [
    sharedBuf.readUInt32LE(0),
    sharedBuf.readUInt32LE(4),
    sharedBuf.readUInt32LE(8),
    sharedBuf.readUInt32LE(12),
  ];
}

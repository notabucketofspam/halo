/**
 * Dynamic `.map` checksum helper per docs/HALO_CE_NETWORK_SPEC.md §3.2.
 */

export const STOCK_MAP_CHECKSUMS: Record<string, number> = {
  bloodgulch: 0x7b309554,
  beavercreek: 0x07b3876a,
  boardingaction: 0xf4deef94,
  sidewinder: 0xbd95cf55,
};

/**
 * Cyclically XORs a uint32 map checksum (in little-endian byte order) with the
 * ASCII challenge string from Channel 0 packet `0x04` for `max(4, challenge.length)` iterations.
 */
export function xorMapChecksum(checksum: number, challenge: Uint8Array): number {
  if (challenge.length === 0) {
    return checksum >>> 0;
  }
  const buf = Buffer.allocUnsafe(4);
  buf.writeUInt32LE(checksum >>> 0, 0);
  const iters = Math.max(4, challenge.length);
  let cIdx = 0;
  for (let i = 0; i < iters; i++) {
    buf[i & 3] ^= challenge[cIdx];
    cIdx = (cIdx + 1) % challenge.length;
  }
  return buf.readUInt32LE(0);
}

/**
 * Looks up the base map checksum for a map name, falling back to an explicit override.
 */
export function resolveMapChecksum(mapName: string, override?: number): number {
  if (override !== undefined) {
    return override >>> 0;
  }
  const normalized = mapName.trim().toLowerCase().replace(/\.map$/, "");
  return STOCK_MAP_CHECKSUMS[normalized] ?? 0;
}

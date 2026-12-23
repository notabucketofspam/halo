"""DH key exchange, TEA block/buffer cipher, CRC32, and GT2 challenge helpers."""

import random
import struct
import zlib

GT2_CHALLENGE_KEY = b"3b8dd8995f7c40a9a5c5b7dd5b481341"

DH_G = 3
DH_P = 65537  # 0x10001


def make_challenge(length: int = 32) -> bytes:
    return bytes(random.randint(0x21, 0x7D) for _ in range(length))


def gt2_challenge_transform(src: bytes, key: bytes = GT2_CHALLENGE_KEY) -> bytes:
    """Exact port of FUN_00539750 (indices 0 and 13 randomized in 0x21..0x7D)."""
    assert len(src) == 32
    klen = len(key)
    out = bytearray(32)
    for i in range(32):
        if i == 0 or i == 0x0D:
            out[i] = random.randint(0x21, 0x7D)
        else:
            local_d = src[i] if i in (1, 0x0E) else src[i - 1]
            if local_d >= 128:
                local_d -= 256
            idx1 = (src[i] + i) % klen
            k1 = key[idx1]
            if k1 >= 128:
                k1 -= 256
            u5 = (k1 + src[i] * i) & 0x1F
            idx2 = (local_d * i * 0x4647) % klen
            k2 = key[idx2]
            if k2 >= 128:
                k2 -= 256
            val = src[u5] ^ k2
            out[i] = (abs(val) % 0x5D) + ord("!")
    return bytes(out)


def xor_map_checksum(checksum: int, challenge: str) -> int:
    """Exact port of FUN_0048db50: cyclically XOR 4-byte LE checksum with challenge."""
    chal_bytes = challenge.encode("ascii")
    if not chal_bytes:
        return checksum
    buf = bytearray(struct.pack("<I", checksum))
    iters = max(4, len(chal_bytes))
    for i in range(iters):
        buf[i % 4] ^= chal_bytes[i % len(chal_bytes)]
    return struct.unpack("<I", buf)[0]


def halo_crc32(payload: bytes) -> int:
    return zlib.crc32(payload) ^ 0xFFFFFFFF


def dh_generate_keypair() -> tuple[int, bytes]:
    priv_exp = random.getrandbits(64)
    pub_key = pow(DH_G, priv_exp, DH_P)
    return priv_exp, pub_key.to_bytes(16, "big")


def dh_derive_tea_key(peer_seed: bytes, priv_exp: int) -> tuple[int, int, int, int]:
    peer_pub = int.from_bytes(peer_seed[:16], "big")
    shared = pow(peer_pub, priv_exp, DH_P).to_bytes(16, "big")
    return struct.unpack("<4I", shared)


def tea_encrypt_block(v0: int, v1: int, k: tuple[int, int, int, int]) -> tuple[int, int]:
    sum_val = 0
    delta = 0x9E3779B9
    for _ in range(32):
        sum_val = (sum_val + delta) & 0xFFFFFFFF
        v0 = (v0 + (((v1 << 4) + k[0]) ^ ((v1 >> 5) + k[1]) ^ (sum_val + v1))) & 0xFFFFFFFF
        v1 = (v1 + (((v0 >> 5) + k[3]) ^ ((v0 << 4) + k[2]) ^ (sum_val + v0))) & 0xFFFFFFFF
    return v0, v1


def tea_decrypt_block(v0: int, v1: int, k: tuple[int, int, int, int]) -> tuple[int, int]:
    sum_val = 0xC6EF3720
    delta = 0x61C88647
    for _ in range(32):
        v1 = (v1 - (((v0 >> 5) + k[3]) ^ ((v0 << 4) + k[2]) ^ (sum_val + v0))) & 0xFFFFFFFF
        v0 = (v0 - (((v1 << 4) + k[0]) ^ ((v1 >> 5) + k[1]) ^ (sum_val + v1))) & 0xFFFFFFFF
        sum_val = (sum_val + delta) & 0xFFFFFFFF
    return v0, v1


def tea_encrypt_buffer(buf: bytes, k: tuple[int, int, int, int]) -> bytes:
    if len(buf) < 8:
        return buf
    data = bytearray(buf)
    aligned = (len(data) // 8) * 8
    for off in range(0, aligned, 8):
        v0, v1 = struct.unpack_from("<2I", data, off)
        struct.pack_into("<2I", data, off, *tea_encrypt_block(v0, v1, k))
    if len(data) % 8 != 0:
        off = len(data) - 8
        v0, v1 = struct.unpack_from("<2I", data, off)
        struct.pack_into("<2I", data, off, *tea_encrypt_block(v0, v1, k))
    return bytes(data)


def tea_decrypt_buffer(buf: bytes, k: tuple[int, int, int, int]) -> bytes:
    if len(buf) < 8:
        return buf
    data = bytearray(buf)
    if len(data) % 8 != 0:
        off = len(data) - 8
        v0, v1 = struct.unpack_from("<2I", data, off)
        struct.pack_into("<2I", data, off, *tea_decrypt_block(v0, v1, k))
    aligned = (len(data) // 8) * 8
    for off in range(0, aligned, 8):
        v0, v1 = struct.unpack_from("<2I", data, off)
        struct.pack_into("<2I", data, off, *tea_decrypt_block(v0, v1, k))
    return bytes(data)


def encrypt_game_body(body: bytes, k: tuple[int, int, int, int]) -> bytes:
    with_crc = body + struct.pack("<I", halo_crc32(body))
    return tea_encrypt_buffer(with_crc, k)


def decrypt_and_verify(payload: bytes, k: tuple[int, int, int, int]) -> tuple[bytes, bool]:
    dec = tea_decrypt_buffer(payload, k)
    if len(dec) < 4:
        return dec, False
    body, recv_crc = dec[:-4], struct.unpack("<I", dec[-4:])[0]
    return body, (halo_crc32(body) == recv_crc)

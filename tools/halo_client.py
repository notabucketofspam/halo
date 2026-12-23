#!/usr/bin/env python3
"""Local UDP test client for Halo CE (GT2 + DH + TEA) on 127.0.0.1:2304."""

import argparse
import random
import socket
import struct
import zlib

GT2_MAGIC = b"\xfe\xfe"
GT2_CHALLENGE_KEY = b"3b8dd8995f7c40a9a5c5b7dd5b481341"
HALO_CE_BUILD_VERSION = 616999  # 0x00096A27 (LE: 27 6a 09 00)

DH_G = 3
DH_P = 65537  # 0x10001


def make_challenge(length: int = 32) -> bytes:
    """Generate printable ASCII bytes in the 0x21..0x7D range."""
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


def halo_crc32(payload: bytes) -> int:
    """IEEE 802.3 CRC-32 without final XOR (FUN_004bc540 / FUN_004bc550)."""
    return zlib.crc32(payload) ^ 0xFFFFFFFF


def dh_generate_keypair() -> tuple[int, bytes]:
    """Generate random 64-bit priv_exp and 16-byte big-endian pub_key (FUN_00531260)."""
    priv_exp = random.getrandbits(64)
    pub_key = pow(DH_G, priv_exp, DH_P)
    return priv_exp, pub_key.to_bytes(16, "big")


def dh_derive_tea_key(peer_seed: bytes, priv_exp: int) -> tuple[int, int, int, int]:
    """Compute 16-byte big-endian shared secret and unpack as 4 x LE uint32 TEA key."""
    peer_pub = int.from_bytes(peer_seed[:16], "big")
    shared = pow(peer_pub, priv_exp, DH_P).to_bytes(16, "big")
    return struct.unpack("<4I", shared)


def tea_encrypt_block(v0: int, v1: int, k: tuple[int, int, int, int]) -> tuple[int, int]:
    """Exact port of FUN_00531c50 (32-round TEA encryption)."""
    sum_val = 0
    delta = 0x9E3779B9
    for _ in range(32):
        sum_val = (sum_val + delta) & 0xFFFFFFFF
        v0 = (v0 + (((v1 << 4) + k[0]) ^ ((v1 >> 5) + k[1]) ^ (sum_val + v1))) & 0xFFFFFFFF
        v1 = (v1 + (((v0 >> 5) + k[3]) ^ ((v0 << 4) + k[2]) ^ (sum_val + v0))) & 0xFFFFFFFF
    return v0, v1


def tea_decrypt_block(v0: int, v1: int, k: tuple[int, int, int, int]) -> tuple[int, int]:
    """Exact port of FUN_00531d40 (32-round TEA decryption)."""
    sum_val = 0xC6EF3720
    delta = 0x61C88647
    for _ in range(32):
        v1 = (v1 - (((v0 >> 5) + k[3]) ^ ((v0 << 4) + k[2]) ^ (sum_val + v0))) & 0xFFFFFFFF
        v0 = (v0 - (((v1 << 4) + k[0]) ^ ((v1 >> 5) + k[1]) ^ (sum_val + v1))) & 0xFFFFFFFF
        sum_val = (sum_val + delta) & 0xFFFFFFFF
    return v0, v1


def tea_encrypt_buffer(buf: bytes, k: tuple[int, int, int, int]) -> bytes:
    """Exact port of FUN_00531ce0."""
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
    """Exact port of FUN_00531de0."""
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


def decrypt_and_verify(payload: bytes, k: tuple[int, int, int, int]) -> tuple[bytes, bool]:
    """Decrypt GT2 app payload and verify trailing little-endian CRC32."""
    dec = tea_decrypt_buffer(payload, k)
    if len(dec) < 4:
        return dec, False
    body, recv_crc = dec[:-4], struct.unpack("<I", dec[-4:])[0]
    return body, (halo_crc32(body) == recv_crc)


def build_gt2_reliable(msg_type: int, serial: int, expected_serial: int, payload: bytes = b"") -> bytes:
    return GT2_MAGIC + struct.pack(">Bhh", msg_type, serial, expected_serial) + payload


def build_gt2_ack(expected_serial: int) -> bytes:
    return GT2_MAGIC + struct.pack(">Bh", 0x64, expected_serial)


def parse_gt2_header(data: bytes) -> dict:
    if len(data) < 3 or data[:2] != GT2_MAGIC:
        return {"raw": True, "payload": data}
    if len(data) >= 4 and data[2:4] == GT2_MAGIC:
        return {"raw": True, "escaped": True, "payload": data[2:]}

    msg_type = data[2]
    if msg_type < 8 and len(data) >= 7:
        serial, expected_serial = struct.unpack(">hh", data[3:7])
        return {
            "raw": False,
            "reliable": True,
            "msg_type": msg_type,
            "serial": serial,
            "expected_serial": expected_serial,
            "payload": data[7:],
        }

    return {
        "raw": False,
        "reliable": False,
        "msg_type": msg_type,
        "payload": data[3:],
    }


def cmd_query(host: str, port: int, timeout: float) -> None:
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        sock.settimeout(timeout)
        sock.sendto(b"\\status\\", (host, port))
        data, addr = sock.recvfrom(65535)
        print(f"Reply from {addr[0]}:{addr[1]} ({len(data)} bytes):")
        print(data.decode("latin-1", errors="replace"))


def cmd_connect(host: str, port: int, timeout: float) -> None:
    priv_exp, client_key_seed = dh_generate_keypair()

    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        sock.settimeout(timeout)

        # Step 1: 0x01 Client Challenge
        client_chal = make_challenge(32)
        pkt_01 = build_gt2_reliable(0x01, serial=0, expected_serial=0, payload=client_chal)
        print(f"[->] 0x01 Client Challenge ({len(pkt_01)} bytes)")
        sock.sendto(pkt_01, (host, port))

        # Step 2: 0x02 Server Challenge
        data, _ = sock.recvfrom(65535)
        p02 = parse_gt2_header(data)
        if p02.get("raw") or p02["msg_type"] != 0x02 or len(p02["payload"]) < 64:
            print(f"[<-] Unexpected reply to 0x01: {p02}")
            return
        server_chal = p02["payload"][32:64]
        print(f"[<-] 0x02 Server Challenge (serial={p02['serial']}, ack={p02['expected_serial']})")

        # Step 3: 0x03 Client Response (with real DH public key)
        server_chal_resp = gt2_challenge_transform(server_chal)
        app_connect_data = struct.pack("<I", HALO_CE_BUILD_VERSION)
        pkt_03 = build_gt2_reliable(
            0x03,
            serial=1,
            expected_serial=1,
            payload=server_chal_resp + client_key_seed + app_connect_data,
        )
        print(f"[->] 0x03 Client Response (pub={client_key_seed.hex()})")
        sock.sendto(pkt_03, (host, port))

        # Step 4: Wait for 0x04 Connect Accept
        tea_key = None
        next_expected = 2
        while True:
            data, _ = sock.recvfrom(65535)
            pkt = parse_gt2_header(data)
            if not pkt.get("raw") and pkt["msg_type"] == 0x64:
                continue
            if not pkt.get("raw") and pkt["msg_type"] == 0x04:
                server_key_seed = pkt["payload"][:16]
                tea_key = dh_derive_tea_key(server_key_seed, priv_exp)
                next_expected = pkt["serial"] + 1
                print(f"[<-] 0x04 Connect Accept! server_pub={server_key_seed.hex()}")
                print(f"     derived TEA key (LE u32x4): {[hex(x) for x in tea_key]}")
                sock.sendto(build_gt2_ack(next_expected), (host, port))
                break
            if not pkt.get("raw") and pkt["msg_type"] == 0x05:
                print(f"[<-] 0x05 Connect Reject! payload={pkt['payload'].hex()}")
                return

        # Step 5: Listen briefly for initial encrypted game packets from server
        sock.settimeout(1.5)
        try:
            for _ in range(5):
                data, _ = sock.recvfrom(65535)
                pkt = parse_gt2_header(data)
                if pkt.get("raw"):
                    body, crc_ok = decrypt_and_verify(pkt["payload"], tea_key)
                    print(f"[<-] Unreliable game pkt ({len(body)} B, crc_ok={crc_ok}): {body[:32].hex()}")
                elif pkt["msg_type"] == 0x00:
                    body, crc_ok = decrypt_and_verify(pkt["payload"], tea_key)
                    next_expected = pkt["serial"] + 1
                    sock.sendto(build_gt2_ack(next_expected), (host, port))
                    print(f"[<-] 0x00 Reliable game pkt (serial={pkt['serial']}, {len(body)} B, crc_ok={crc_ok}): {body[:32].hex()}")
                else:
                    print(f"[<-] Control msg 0x{pkt['msg_type']:02x}: {pkt['payload'].hex()}")
        except socket.timeout:
            pass

        # Clean disconnect
        sock.sendto(build_gt2_reliable(0x06, serial=2, expected_serial=next_expected), (host, port))
        print("[->] 0x06 Connect Close sent")


def main() -> None:
    parser = argparse.ArgumentParser(description="Local Halo CE GT2 UDP test client")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=2304)
    parser.add_argument("--timeout", type=float, default=3.0)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--query", action="store_true", help="Send GameSpy \\status\\ query")
    group.add_argument("--connect", action="store_true", help="Run GT2 handshake and decrypt initial game packets")
    args = parser.parse_args()

    if args.query:
        cmd_query(args.host, args.port, args.timeout)
    elif args.connect:
        cmd_connect(args.host, args.port, args.timeout)


if __name__ == "__main__":
    main()


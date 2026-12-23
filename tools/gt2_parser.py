#!/usr/bin/env python3
"""Parse GT2 (0xFE 0xFE) headers and verify challenge/CRC32 from docs/sample_packets.tsv."""

from collections import Counter
import csv
from pathlib import Path
import struct
import zlib

MSG_NAMES = {
    0x00: "APP_DATA",
    0x01: "CLIENT_CHALLENGE",
    0x02: "SERVER_CHALLENGE",
    0x03: "CLIENT_RESPONSE",
    0x04: "ACCEPT",
    0x05: "REJECT",
    0x06: "CLOSE",
    0x64: "ACK",
    0x65: "RANGE_ACK",
    0x66: "PING",
    0x67: "PONG",
    0x68: "CLOSE_UNRELIABLE",
}

HANDSHAKE_TYPES = {0x01, 0x02, 0x03, 0x04, 0x05}
DISCONNECT_TYPES = {0x06, 0x68}
RELIABLE_TYPES = {0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06}
UNRELIABLE_TYPES = {0x64, 0x65, 0x66, 0x67, 0x68}

GT2_CHALLENGE_KEY = b"3b8dd8995f7c40a9a5c5b7dd5b481341"


def gt2_challenge_transform(src: bytes, key: bytes = GT2_CHALLENGE_KEY) -> bytes:
    """Exact port of FUN_00539750 (indices 0 and 13 use placeholder '!')."""
    assert len(src) == 32
    klen = len(key)
    out = bytearray(32)
    for i in range(32):
        if i == 0 or i == 0x0D:
            out[i] = ord("!")
        else:
            local_d = src[i] if i in (1, 0x0E) else src[i - 1]
            if local_d >= 128:
                local_d -= 256
            k1 = key[(src[i] + i) % klen]
            if k1 >= 128:
                k1 -= 256
            u5 = (k1 + src[i] * i) & 0x1F
            k2 = key[(local_d * i * 0x4647) % klen]
            if k2 >= 128:
                k2 -= 256
            val = src[u5] ^ k2
            out[i] = (abs(val) % 0x5D) + ord("!")
    return bytes(out)


def gt2_challenge_match(expected: bytes, received: bytes) -> bool:
    """Exact port of FUN_00539860: compare all 32 bytes except indices 0 and 13."""
    return len(expected) == 32 and len(received) == 32 and all(
        expected[i] == received[i] for i in range(32) if i not in (0, 0x0D)
    )


def tea_decrypt_block(v0: int, v1: int, k: tuple[int, int, int, int]) -> tuple[int, int]:
    """Exact port of FUN_00531d40 (32-round TEA decryption)."""
    sum_val = 0xC6EF3720
    delta = 0x61C88647
    for _ in range(32):
        v1 = (v1 - (((v0 >> 5) + k[3]) ^ ((v0 << 4) + k[2]) ^ (sum_val + v0))) & 0xFFFFFFFF
        v0 = (v0 - (((v1 << 4) + k[0]) ^ ((v1 >> 5) + k[1]) ^ (sum_val + v1))) & 0xFFFFFFFF
        sum_val = (sum_val + delta) & 0xFFFFFFFF
    return v0, v1


def gt2_decrypt(data: bytes, key_bytes: bytes) -> bytes:
    """Exact port of FUN_00531de0."""
    buf = bytearray(data)
    length = len(buf)
    if length < 8:
        return bytes(buf)
    k = struct.unpack("<IIII", key_bytes)
    if length % 8 != 0:
        v0, v1 = struct.unpack_from("<II", buf, length - 8)
        struct.pack_into("<II", buf, length - 8, *tea_decrypt_block(v0, v1, k))
    for off in range(0, (length // 8) * 8, 8):
        v0, v1 = struct.unpack_from("<II", buf, off)
        struct.pack_into("<II", buf, off, *tea_decrypt_block(v0, v1, k))
    return bytes(buf)


def halo_crc32(payload: bytes) -> int:
    """Exact port of FUN_004bc540 / FUN_004bc550 (poly 0xEDB88320, init 0xFFFFFFFF, no final XOR)."""
    return zlib.crc32(payload) ^ 0xFFFFFFFF


def verify_packet_crc(decrypted: bytes) -> bool:
    if len(decrypted) < 4:
        return False
    body, expected_crc = decrypted[:-4], struct.unpack_from("<I", decrypted, len(decrypted) - 4)[0]
    return halo_crc32(body) == expected_crc


def parse_gt2(raw: bytes):
    if len(raw) < 3 or raw[0:2] != b"\xfe\xfe":
        return None
    msg_type = raw[2]
    if msg_type in RELIABLE_TYPES and len(raw) >= 7:
        seq, expected = struct.unpack_from(">HH", raw, 3)
        return {
            "type": msg_type,
            "name": MSG_NAMES[msg_type],
            "reliable": True,
            "seq": seq,
            "expected": expected,
            "body": raw[7:],
        }
    if msg_type in UNRELIABLE_TYPES:
        seq = struct.unpack_from(">H", raw, 3)[0] if len(raw) >= 5 else None
        return {
            "type": msg_type,
            "name": MSG_NAMES[msg_type],
            "reliable": False,
            "seq": seq,
            "expected": None,
            "body": raw[5:] if len(raw) >= 5 else raw[3:],
        }
    return None


def main():
    tsv_path = Path(__file__).resolve().parent.parent / "docs" / "sample_packets.tsv"
    counts = Counter()
    handshake = []
    disconnect = []

    with tsv_path.open(newline="", encoding="utf-8") as f:
        reader = csv.DictReader(f, delimiter="\t")
        for row in reader:
            raw = bytes.fromhex(row["payload_hex"])
            pkt = parse_gt2(raw)
            if pkt is None:
                continue
            counts[pkt["type"]] += 1
            entry = (row["frame"], row["timestamp"], row["src_port"], row["dst_port"], len(raw), pkt)
            if pkt["type"] in HANDSHAKE_TYPES:
                handshake.append(entry)
            elif pkt["type"] in DISCONNECT_TYPES:
                disconnect.append(entry)

    print("=== GT2 Message Type Summary ===")
    for msg_type in sorted(counts):
        name = MSG_NAMES.get(msg_type, "UNKNOWN")
        print(f"  0x{msg_type:02x} ({name:16s}): {counts[msg_type]}")

    print(f"\n=== Handshake Packets ({len(handshake)}) ===")
    client_chal = None
    server_chal = None
    for frame, ts, src, dst, length, pkt in handshake:
        print(
            f"  frame={frame:>4s} ts={ts} {src}->{dst} len={length:>3d} "
            f"type=0x{pkt['type']:02x} ({pkt['name']}) seq={pkt['seq']} exp={pkt['expected']} "
            f"body={pkt['body'][:16].hex()}{'...' if len(pkt['body']) > 16 else ''}"
        )
        if pkt["type"] == 0x01 and len(pkt["body"]) >= 32:
            client_chal = pkt["body"][:32]
        elif pkt["type"] == 0x02 and len(pkt["body"]) >= 64:
            s_resp = pkt["body"][:32]
            server_chal = pkt["body"][32:64]
            if client_chal is not None:
                ok = gt2_challenge_match(gt2_challenge_transform(client_chal), s_resp)
                print(f"    -> verify 0x01->0x02 challenge response (FUN_00539750): {'PASS' if ok else 'FAIL'}")
        elif pkt["type"] == 0x03 and len(pkt["body"]) >= 48:
            c_resp = pkt["body"][:32]
            key_seed = pkt["body"][32:48]
            app_data = pkt["body"][48:]
            if server_chal is not None:
                ok = gt2_challenge_match(gt2_challenge_transform(server_chal), c_resp)
                print(f"    -> verify 0x02->0x03 challenge response (FUN_00539750): {'PASS' if ok else 'FAIL'}")
            print(f"    -> client_key_seed: {key_seed.hex()}")
            print(f"    -> app_connect_data ({len(app_data)}B): {app_data.hex()}")
        elif pkt["type"] == 0x04 and len(pkt["body"]) >= 16:
            print(f"    -> server_key_seed: {pkt['body'][:16].hex()}")

    print(f"\n=== Disconnect Packets ({len(disconnect)}) ===")
    if not disconnect:
        print("  (none)")
    for frame, ts, src, dst, length, pkt in disconnect:
        print(
            f"  frame={frame:>4s} ts={ts} {src}->{dst} len={length:>3d} "
            f"type=0x{pkt['type']:02x} ({pkt['name']}) seq={pkt['seq']} exp={pkt['expected']} "
            f"body={pkt['body'][:16].hex()}{'...' if len(pkt['body']) > 16 else ''}"
        )


if __name__ == "__main__":
    main()

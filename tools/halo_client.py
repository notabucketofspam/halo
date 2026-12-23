#!/usr/bin/env python3
"""Local UDP test client for Halo CE (GT2) on 127.0.0.1:2304."""

import argparse
import random
import socket
import struct
import zlib

GT2_MAGIC = b"\xfe\xfe"
GT2_CHALLENGE_KEY = b"3b8dd8995f7c40a9a5c5b7dd5b481341"
HALO_CE_BUILD_VERSION = 616999  # 0x00096A27 (LE: 27 6a 09 00)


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


def build_gt2_reliable(msg_type: int, serial: int, expected_serial: int, payload: bytes = b"") -> bytes:
    return GT2_MAGIC + struct.pack(">Bhh", msg_type, serial, expected_serial) + payload


def build_gt2_ack(expected_serial: int) -> bytes:
    return GT2_MAGIC + struct.pack(">Bh", 0x64, expected_serial)


def parse_gt2_header(data: bytes) -> dict:
    if len(data) < 3 or data[:2] != GT2_MAGIC:
        return {"raw": True, "payload": data}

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

        client_chal_resp = p02["payload"][:32]
        server_chal = p02["payload"][32:64]
        expected_client_resp = gt2_challenge_transform(client_chal)
        match = all(
            client_chal_resp[i] == expected_client_resp[i]
            for i in range(32)
            if i not in (0, 0x0D)
        )
        print(f"[<-] 0x02 Server Challenge (serial={p02['serial']}, ack={p02['expected_serial']}, verify={match})")

        # Step 3: 0x03 Client Response
        server_chal_resp = gt2_challenge_transform(server_chal)
        # Placeholder 16-byte DH public key from capture until we extract the exact DH modulus/generator
        client_key_seed = bytes.fromhex("00000000000000000000000000002907")
        app_connect_data = struct.pack("<I", HALO_CE_BUILD_VERSION)
        pkt_03 = build_gt2_reliable(
            0x03,
            serial=1,
            expected_serial=1,
            payload=server_chal_resp + client_key_seed + app_connect_data,
        )
        print(f"[->] 0x03 Client Response ({len(pkt_03)} bytes)")
        sock.sendto(pkt_03, (host, port))

        # Step 4: Wait for 0x04 Connect Accept or 0x05 Connect Reject (skip standalone 0x64 ACKs)
        while True:
            data, _ = sock.recvfrom(65535)
            pkt = parse_gt2_header(data)
            if not pkt.get("raw") and pkt["msg_type"] == 0x64:
                print(f"[<-] 0x64 Standalone ACK ({pkt['payload'].hex()})")
                continue

            if not pkt.get("raw") and pkt["msg_type"] == 0x04:
                server_key_seed = pkt["payload"][:16]
                print(f"[<-] 0x04 Connect Accept! (serial={pkt['serial']}, ack={pkt['expected_serial']})")
                print(f"     server_key_seed: {server_key_seed.hex()}")
                # ACK the 0x04 and close cleanly
                sock.sendto(build_gt2_ack(pkt["serial"] + 1), (host, port))
                sock.sendto(build_gt2_reliable(0x06, serial=2, expected_serial=pkt["serial"] + 1), (host, port))
                print("[->] 0x06 Connect Close sent")
                break

            if not pkt.get("raw") and pkt["msg_type"] == 0x05:
                print(f"[<-] 0x05 Connect Reject! payload={pkt['payload'].hex()} ({pkt['payload']!r})")
                break

            print(f"[<-] Other packet: {pkt}")
            break


def main() -> None:
    parser = argparse.ArgumentParser(description="Local Halo CE GT2 UDP test client")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=2304)
    parser.add_argument("--timeout", type=float, default=3.0)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--query", action="store_true", help="Send GameSpy \\status\\ query")
    group.add_argument("--connect", action="store_true", help="Run GT2 0x01 -> 0x04 handshake")
    args = parser.parse_args()

    if args.query:
        cmd_query(args.host, args.port, args.timeout)
    elif args.connect:
        cmd_connect(args.host, args.port, args.timeout)


if __name__ == "__main__":
    main()


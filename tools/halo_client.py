#!/usr/bin/env python3
"""Minimal local UDP test client for Halo CE (GT2) on 127.0.0.1:2304."""

import argparse
import random
import socket
import struct

GT2_MAGIC = b"\xfe\xfe"


def make_challenge(length: int = 32) -> bytes:
    """Generate printable ASCII bytes in the 0x21..0x7D range."""
    return bytes(random.randint(0x21, 0x7D) for _ in range(length))


def build_gt2_reliable(msg_type: int, serial: int, expected_serial: int, payload: bytes) -> bytes:
    return GT2_MAGIC + struct.pack(">Bhh", msg_type, serial, expected_serial) + payload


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
    challenge = make_challenge(32)
    packet = build_gt2_reliable(msg_type=0x01, serial=0, expected_serial=0, payload=challenge)

    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        sock.settimeout(timeout)
        print(f"Sending 0x01 Client Challenge ({len(packet)} bytes) to {host}:{port}")
        print(f"  client_challenge: {challenge.decode('ascii')}")
        sock.sendto(packet, (host, port))

        data, addr = sock.recvfrom(65535)
        print(f"\nReply from {addr[0]}:{addr[1]} ({len(data)} bytes):")
        parsed = parse_gt2_header(data)

        if parsed.get("raw"):
            print(f"  Raw payload: {data.hex()}")
            return

        print(f"  msg_type:        0x{parsed['msg_type']:02x}")
        if parsed.get("reliable"):
            print(f"  serial:          {parsed['serial']}")
            print(f"  expected_serial: {parsed['expected_serial']}")

        payload = parsed["payload"]
        print(f"  payload ({len(payload)} bytes): {payload.hex()}")

        if parsed["msg_type"] == 0x02 and len(payload) >= 64:
            client_resp = payload[:32]
            server_chal = payload[32:64]
            print(f"  client_challenge_response: {client_resp.decode('ascii', errors='replace')}")
            print(f"  server_challenge:          {server_chal.decode('ascii', errors='replace')}")


def main() -> None:
    parser = argparse.ArgumentParser(description="Local Halo CE GT2 UDP test client")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=2304)
    parser.add_argument("--timeout", type=float, default=3.0)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--query", action="store_true", help="Send GameSpy \\status\\ query")
    group.add_argument("--connect", action="store_true", help="Send GT2 0x01 Client Challenge")
    args = parser.parse_args()

    if args.query:
        cmd_query(args.host, args.port, args.timeout)
    elif args.connect:
        cmd_connect(args.host, args.port, args.timeout)


if __name__ == "__main__":
    main()


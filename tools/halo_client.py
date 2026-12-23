#!/usr/bin/env python3
"""Local UDP test client for Halo CE (GT2 + DH + TEA + Join + 0x0d Input)."""

import argparse
import math
import random
import socket
import struct
import time
import zlib

GT2_MAGIC = b"\xfe\xfe"
GT2_CHALLENGE_KEY = b"3b8dd8995f7c40a9a5c5b7dd5b481341"
HALO_CE_BUILD_VERSION = 616999  # 0x00096A27
HALO_PREGAME_KEY = b"message in a bot"
BLOODGULCH_CHECKSUM = 0x7B309554

DEFAULT_CDKEY_HASH = "4486253cba68da6786359e7ff2c7b467650b627fa5bfd179baa5e5fae811658e7640e1b0"

DH_G = 3
DH_P = 65537  # 0x10001

# digital_throttle 4-bit mask (docs/14_client_input_0d.md)
THROTTLE_FWD = 0b1000
THROTTLE_BACK = 0b0100
THROTTLE_LEFT = 0b0010
THROTTLE_RIGHT = 0b0001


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


def pack_game_frame(sub_packet: bytes) -> bytes:
    """Wrap an N-byte 0x0c sub-packet with the 12-bit LE outer length (N + 2)."""
    n = len(sub_packet)
    body_len = n + 2
    out = bytearray(body_len)
    out[0] = body_len & 0xFF
    out[1] = ((body_len >> 8) & 0x0F) | ((sub_packet[0] & 0x0F) << 4)
    for i in range(n - 1):
        out[i + 2] = (sub_packet[i] >> 4) | ((sub_packet[i + 1] & 0x0F) << 4)
    out[n + 1] = sub_packet[n - 1] >> 4
    return bytes(out)


def unpack_shifted_subpacket(body: bytes) -> bytes:
    if len(body) < 3:
        return b""
    data = body[1:]
    return bytes(((data[i] >> 4) | ((data[i + 1] & 0x0F) << 4)) for i in range(len(data) - 1))


def build_join_request_0e(
    challenge: str,
    player_name: str = "PyClient",
    password: str = "",
    cdkey_hash_hex: str = DEFAULT_CDKEY_HASH,
) -> bytes:
    pw_bytes = password[:8].encode("utf-16-be").ljust(18, b"\x00")[:18]
    name_bytes = player_name[:11].encode("utf-16-be").ljust(24, b"\x00")[:24]
    cdkey_bytes = (cdkey_hash_hex[:72].encode("ascii") + b"\x00").ljust(73, b"\x00")
    xored_checksum = xor_map_checksum(BLOODGULCH_CHECKSUM, challenge)

    sub = bytearray()
    sub += struct.pack("<H", (148 << 4) | 0x0C)  # 0x00: sub_hdr (len=148, flags=0xc)
    sub += b"\x01"                               # 0x02: version = 1
    sub += HALO_PREGAME_KEY                      # 0x03: 16-byte pre-game key
    sub += pw_bytes                              # 0x13: wchar_t[9] BE password
    sub += cdkey_bytes                           # 0x25: char[73] cdkey hash string
    sub += b"\x04"                               # 0x6e: player flag / team byte
    sub += name_bytes                            # 0x6f: wchar_t[12] BE player name
    sub += struct.pack(">HH", 5, 0xFFFF)         # 0x87: player color / metadata
    sub += bytes.fromhex("0000ffff")             # 0x8b: metadata
    sub += struct.pack(">I", xored_checksum)     # 0x8f: XORed map checksum (BE)
    sub += b"\x0e"                               # 0x93: packet_type = 0x0e
    assert len(sub) == 148
    return bytes(sub)


def build_map_precached_15(map_name: str = "bloodgulch") -> bytes:
    map_bytes = map_name.encode("ascii")[:255].ljust(256, b"\x00")
    sub = struct.pack("<HB", (260 << 4) | 0x0C, 0x01) + map_bytes + b"\x15"
    assert len(sub) == 260
    return sub


def build_client_loaded_1a() -> bytes:
    sub = struct.pack("<HB4sB", (8 << 4) | 0x0C, 0x01, b"\x00\x00\x00\x00", 0x1A)
    assert len(sub) == 8
    return sub


# Only these 10 bits of the 15-bit control_flags mask are serialized on the wire (0x005a8f5c)
CONTROL_FLAG_WIRE_BITS = (0, 1, 4, 6, 7, 10, 11, 12, 13, 14)


def pack_control_flags_10bit(flags_15bit: int) -> int:
    """Pack logical 15-bit control_flags into the 10 enabled wire bits."""
    wire = 0
    for wire_idx, bit_idx in enumerate(CONTROL_FLAG_WIRE_BITS):
        if (flags_15bit >> bit_idx) & 1:
            wire |= 1 << wire_idx
    return wire


def build_client_update_0d(
    update_id: int,
    update_tick_count: int | None = None,
    control_flags: int | None = None,
    yaw: float | None = None,
    pitch: float | None = None,
    digital_throttle: int | None = None,
    fixed_1bit: int | None = None,
    weapon_index: int | None = None,
    grenade_index: int | None = None,
    integer_medium: int | None = None,
) -> bytes:
    """Build a bit-1 0x0d client input packet (LSB-first, 10-bit control_flags)."""
    fields = [
        (update_tick_count, 5, lambda v: v & 0x1F),
        (control_flags, 10, pack_control_flags_10bit),
        (yaw, 32, lambda v: struct.unpack("<I", struct.pack("<f", v))[0]),
        (pitch, 32, lambda v: struct.unpack("<I", struct.pack("<f", v))[0]),
        (digital_throttle, 4, lambda v: v & 0x0F),
        (fixed_1bit, 1, lambda v: v & 0x01),
        (weapon_index, 3, lambda v: ((1 if v == -1 else 0) << 2) | (v & 3)),
        (grenade_index, 2, lambda v: ((1 if v == -1 else 0) << 1) | (v & 1)),
        (integer_medium, 16, lambda v: v & 0xFFFF),
    ]

    presence = 0
    for idx, (val, _, _) in enumerate(fields):
        if val is not None:
            presence |= 1 << idx

    bits = 0
    pos = 11  # reserve bits 0..10 for frame_len

    def write_bits(value: int, width: int) -> None:
        nonlocal bits, pos
        bits |= (value & ((1 << width) - 1)) << pos
        pos += width

    write_bits(1, 1)                   # bit 11: outer_mode = 1
    write_bits(1, 1)                   # bit 12: header_flag = 1
    write_bits(0x0D, 6)                # bits 13..18: message_type = 0x0d
    write_bits(presence, 9)            # bits 19..27: presence[0..8]
    write_bits(update_id & 0x3F, 6)    # bits 28..33: update_id

    for val, width, encoder in fields:
        if val is not None:
            write_bits(encoder(val), width)

    total_bytes = (pos + 7) // 8
    bits |= total_bytes & 0x7FF        # bits 0..10: frame_len
    return bits.to_bytes(total_bytes, "little")


def build_gt2_reliable(msg_type: int, serial: int, expected_serial: int, payload: bytes = b"") -> bytes:
    return GT2_MAGIC + struct.pack(">BHH", msg_type, serial & 0xFFFF, expected_serial & 0xFFFF) + payload


def build_gt2_ack(expected_serial: int) -> bytes:
    return GT2_MAGIC + struct.pack(">BH", 0x64, expected_serial & 0xFFFF)


def parse_gt2_header(data: bytes) -> dict:
    if len(data) < 3 or data[:2] != GT2_MAGIC:
        return {"raw": True, "payload": data}
    if len(data) >= 4 and data[2:4] == GT2_MAGIC:
        return {"raw": True, "escaped": True, "payload": data[2:]}

    msg_type = data[2]
    if msg_type < 8 and len(data) >= 7:
        serial, expected_serial = struct.unpack(">HH", data[3:7])
        return {
            "raw": False,
            "reliable": True,
            "msg_type": msg_type,
            "serial": serial,
            "expected_serial": expected_serial,
            "payload": data[7:],
        }
    return {"raw": False, "reliable": False, "msg_type": msg_type, "payload": data[3:]}


def parse_server_pos_23(body: bytes) -> tuple[int, int, tuple[float | None, float | None, float | None]] | None:
    """Decode server-to-client 0x23 (local player position update) from a bit-1 frame."""
    if len(body) < 4:
        return None
    val = int.from_bytes(body, "little")
    mode = (val >> 11) & 1
    hf = (val >> 12) & 1
    mtype = (val >> 13) & 0x3F
    if mode != 1 or mtype != 0x23:
        return None

    pos = 19
    def read_bits(n: int) -> int:
        nonlocal pos
        out = (val >> pos) & ((1 << n) - 1)
        pos += n
        return out

    pres = read_bits(3) if hf == 1 else 0b111
    seq = read_bits(5) if (pres & 1) else -1
    uid = read_bits(6) if (pres & 2) else -1
    coords: list[float | None] = [None, None, None]
    if pres & 4:
        axis_mask = read_bits(3) if hf == 1 else 0b111
        for i in range(3):
            if (axis_mask >> i) & 1:
                raw_f = read_bits(32)
                coords[i] = struct.unpack("<f", struct.pack("<I", raw_f))[0]
    return seq, uid, (coords[0], coords[1], coords[2])


def parse_server_obj_05(
    body: bytes,
    baselines: dict[int, tuple[float, float, float]],
) -> tuple[int, tuple[float, float, float] | None] | None:
    """Decode first 0x05 (remote entity/biped state) position from a bit-1 frame."""
    if len(body) < 10:
        return None
    val = int.from_bytes(body, "little")
    mode = (val >> 11) & 1
    hf = (val >> 12) & 1
    mtype = (val >> 13) & 0x3F
    if mode != 1 or mtype != 0x05:
        return None

    pos = 19
    def read_bits(n: int) -> int:
        nonlocal pos
        out = (val >> pos) & ((1 << n) - 1)
        pos += n
        return out

    pres = read_bits(6) if hf == 1 else 0b111111
    _h0 = read_bits(8)
    _h1 = read_bits(8)
    obj_idx = read_bits(9)
    _timestamp = read_bits(32)
    _h_flag = read_bits(1)

    if pres & 1:
        _b0 = read_bits(1)

    if not (pres & 2):
        return obj_idx, None

    is_abs = read_bits(1) if hf == 1 else 1
    if is_abs:
        coords = tuple(
            (read_bits(25) / ((1 << 25) - 1)) * 10000.0 - 5000.0
            for _ in range(3)
        )
        baselines[obj_idx] = coords
        return obj_idx, coords

    base = baselines.get(obj_idx)
    deltas = []
    for _ in range(3):
        sign = read_bits(1)
        mag = (read_bits(9) / 511.0) * 8.0
        deltas.append(-mag if sign else mag)
    if base is None:
        return obj_idx, None
    coords = (base[0] + deltas[0], base[1] + deltas[1], base[2] + deltas[2])
    baselines[obj_idx] = coords
    return obj_idx, coords


def serial_is_newer(serial: int, expected: int) -> bool:
    return ((serial - expected) & 0xFFFF) < 0x8000


def cmd_query(host: str, port: int, timeout: float) -> None:
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        sock.settimeout(timeout)
        sock.sendto(b"\\status\\", (host, port))
        data, addr = sock.recvfrom(65535)
        print(f"Reply from {addr[0]}:{addr[1]} ({len(data)} bytes):")
        print(data.decode("latin-1", errors="replace"))


def cmd_join(
    host: str,
    port: int,
    timeout: float,
    player_name: str,
    password: str,
    hold: float,
    tick_interval: float,
    random_hash: bool,
    demo: bool,
    flags: int | None,
) -> None:
    priv_exp, client_key_seed = dh_generate_keypair()
    cdkey_hash = (
        f"{random.getrandbits(128):032x}{DEFAULT_CDKEY_HASH[32:]}"
        if random_hash
        else DEFAULT_CDKEY_HASH
    )

    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        sock.settimeout(timeout)

        # 1. GT2 0x01 -> 0x02 -> 0x03 -> 0x04
        client_chal = make_challenge(32)
        sock.sendto(build_gt2_reliable(0x01, 0, 0, client_chal), (host, port))
        print("[->] 0x01 Client Challenge")

        p02 = parse_gt2_header(sock.recvfrom(65535)[0])
        if p02.get("raw") or p02["msg_type"] != 0x02:
            print(f"[<-] Unexpected reply to 0x01: {p02}")
            return
        server_chal = p02["payload"][32:64]
        print(f"[<-] 0x02 Server Challenge (serial={p02['serial']})")

        pkt_03 = build_gt2_reliable(
            0x03,
            serial=1,
            expected_serial=1,
            payload=gt2_challenge_transform(server_chal)
            + client_key_seed
            + struct.pack("<I", HALO_CE_BUILD_VERSION),
        )
        sock.sendto(pkt_03, (host, port))
        print("[->] 0x03 Client Response")
        
        tea_key = None
        next_expected = 2
        next_serial = 2
        while True:
            pkt = parse_gt2_header(sock.recvfrom(65535)[0])
            if not pkt.get("raw") and pkt["msg_type"] == 0x64:
                continue
            if not pkt.get("raw") and pkt["msg_type"] == 0x04:
                tea_key = dh_derive_tea_key(pkt["payload"][:16], priv_exp)
                next_expected = (pkt["serial"] + 1) & 0xFFFF
                sock.sendto(build_gt2_ack(next_expected), (host, port))
                print(f"[<-] 0x04 Connect Accept (TEA key={[hex(x) for x in tea_key]})")
                break
            if not pkt.get("raw") and pkt["msg_type"] == 0x05:
                print(f"[<-] 0x05 Connect Reject: {pkt['payload'].hex()}")
                return

        # 2. Receive Frame 7 (0x04 Server Challenge + Map Name)
        chal = ""
        map_name = "bloodgulch"
        while True:
            pkt = parse_gt2_header(sock.recvfrom(65535)[0])
            if not pkt.get("raw") and pkt["msg_type"] == 0x00:
                body, crc_ok = decrypt_and_verify(pkt["payload"], tea_key)
                next_expected = (pkt["serial"] + 1) & 0xFFFF
                sock.sendto(build_gt2_ack(next_expected), (host, port))
                sub = unpack_shifted_subpacket(body)
                chal = sub[3:20].split(b"\x00", 1)[0].decode("ascii", errors="replace")
                map_name = sub[20:-1].split(b"\x00", 1)[0].decode("ascii", errors="replace")
                print(f"[<-] Game 0x04 (crc_ok={crc_ok}): challenge='{chal}', map='{map_name}'")
                break

        # 3. Send 0x0e Join Request + 0x15 Map Precached
        join_body = pack_game_frame(
            build_join_request_0e(chal, player_name=player_name, password=password, cdkey_hash_hex=cdkey_hash)
        )
        sock.sendto(
            build_gt2_reliable(0x00, next_serial, next_expected, encrypt_game_body(join_body, tea_key)),
            (host, port),
        )
        print(f"[->] Game 0x0e Join Request sent (serial={next_serial}, name='{player_name}')")
        next_serial = (next_serial + 1) & 0xFFFF

        precache_body = pack_game_frame(build_map_precached_15(map_name))
        sock.sendto(
            build_gt2_reliable(0x00, next_serial, next_expected, encrypt_game_body(precache_body, tea_key)),
            (host, port),
        )
        print(f"[->] Game 0x15 Map Precached sent (serial={next_serial}, map='{map_name}')")
        next_serial = (next_serial + 1) & 0xFFFF

        # 4. In-game loop: send 0x1a + initial 0x0d, then periodic 0x0d updates
        sent_loaded = False
        update_id = 0
        updates_sent = 0
        start_ingame = 0.0
        next_update_at = 0.0
        deadline = time.monotonic() + hold
        sock.settimeout(0.02)        
        obj_baselines: dict[int, tuple[float, float, float]] = {}

        while time.monotonic() < deadline:
            now = time.monotonic()
            if sent_loaded and now >= next_update_at:
                update_id = (update_id + 1) & 0x3F
                elapsed = now - start_ingame

                if demo:
                    yaw = (elapsed * 1.2) % (2.0 * math.pi)
                    pitch = 0.35 * math.sin(elapsed * 2.5)
                    # Pulse crouch/jump/fire bits periodically during demo
                    demo_flags = 0x0002 if (int(elapsed * 2) % 4 == 0) else 0x0000
                    upd_body = build_client_update_0d(
                        update_id=update_id,
                        control_flags=demo_flags if flags is None else flags,
                        yaw=yaw,
                        pitch=pitch,
                        digital_throttle=THROTTLE_FWD,
                    )
                elif flags is not None:
                    upd_body = build_client_update_0d(
                        update_id=update_id,
                        control_flags=flags,
                    )
                else:
                    upd_body = build_client_update_0d(update_id=update_id)

                sock.sendto(
                    build_gt2_reliable(0x00, next_serial, next_expected, encrypt_game_body(upd_body, tea_key)),
                    (host, port),
                )
                next_serial = (next_serial + 1) & 0xFFFF
                updates_sent += 1
                next_update_at = now + tick_interval
                if updates_sent % 30 == 0:
                    print(f"[->] Sent {updates_sent} 0x0d updates (update_id={update_id})")

            try:
                data, _ = sock.recvfrom(65535)
            except socket.timeout:
                continue

            pkt = parse_gt2_header(data)
            if pkt.get("raw"):
                body, crc_ok = decrypt_and_verify(pkt["payload"], tea_key)
                if crc_ok:
                    obj_info = parse_server_obj_05(body, obj_baselines)
                    if obj_info is not None and obj_info[1] is not None:
                        oid, (ox, oy, oz) = obj_info
                        print(f"[obj 0x05] id={oid:3d} xyz=({ox:.2f}, {oy:.2f}, {oz:.2f})")
                    pos_info = parse_server_pos_23(body)
                    if pos_info is not None:
                        seq, uid, (x, y, z) = pos_info
                        print(f"[pos] seq={seq:2d} uid={uid:2d} xyz=({x}, {y}, {z})")
                if not crc_ok:
                    print(f"[<-] UNR game pkt CRC FAIL ({len(body)} B)")
                continue

            mtype = pkt["msg_type"]
            if mtype == 0x64:
                continue
            elif mtype == 0x66:
                sock.sendto(GT2_MAGIC + b"\x67" + pkt["payload"], (host, port))
                continue
            elif mtype == 0x06 or mtype == 0x68:
                print(f"[<-] Server closed connection (0x{mtype:02x}) after {updates_sent} 0x0d updates")
                return
            elif mtype == 0x00:
                body, crc_ok = decrypt_and_verify(pkt["payload"], tea_key)
                if serial_is_newer(pkt["serial"], next_expected):
                    next_expected = (pkt["serial"] + 1) & 0xFFFF
                sock.sendto(build_gt2_ack(next_expected), (host, port))
                print(f"[<-] REL game pkt (serial={pkt['serial']}, {len(body)} B, crc_ok={crc_ok}): {body[:16].hex()}")

                if not sent_loaded:
                    loaded_body = pack_game_frame(build_client_loaded_1a())
                    sock.sendto(
                        build_gt2_reliable(0x00, next_serial, next_expected, encrypt_game_body(loaded_body, tea_key)),
                        (host, port),
                    )
                    print(f"[->] Game 0x1a Client Loaded sent (serial={next_serial})")
                    next_serial = (next_serial + 1) & 0xFFFF

                    # Initial 0x0d (update_id=0) initializing update_tick_count=1
                    init_0d = build_client_update_0d(
                        update_id=0,
                        update_tick_count=1,
                        yaw=0.0,
                        pitch=0.0,
                        digital_throttle=0,
                        grenade_index=-1,
                        integer_medium=0xFFFF,
                    )
                    sock.sendto(
                        build_gt2_reliable(0x00, next_serial, next_expected, encrypt_game_body(init_0d, tea_key)),
                        (host, port),
                    )
                    print(f"[->] Initial 0x0d (update_id=0, {len(init_0d)} B) sent (serial={next_serial})")
                    next_serial = (next_serial + 1) & 0xFFFF

                    sent_loaded = True
                    start_ingame = time.monotonic()
                    next_update_at = start_ingame + tick_interval
            else:
                print(f"[<-] GT2 ctrl 0x{mtype:02x}: {pkt['payload'].hex()}")

        print(f"[i] Held connection for {hold:.1f}s ({updates_sent} 0x0d updates sent)")
        sock.sendto(build_gt2_reliable(0x06, next_serial, next_expected), (host, port))
        print("[->] 0x06 Connect Close sent")


class BitReader:
    def __init__(self, data: bytes, start_bit: int = 0) -> None:
        self.val = int.from_bytes(data, "little")
        self.total_bits = len(data) * 8
        self.pos = start_bit

    def read(self, n: int) -> int | None:
        if self.pos + n > self.total_bits:
            return None
        out = (self.val >> self.pos) & ((1 << n) - 1)
        self.pos += n
        return out


def _read_locality_pos(
    br: BitReader,
    hf: int,
    baselines: dict[int, tuple[float, float, float]],
    key: int,
) -> tuple[float, float, float] | None:
    is_abs = br.read(1) if hf == 1 else 1
    if is_abs is None:
        return None
    if is_abs:
        raws = [br.read(25) for _ in range(3)]
        if any(r is None for r in raws):
            return None
        coords = tuple((r / ((1 << 25) - 1)) * 10000.0 - 5000.0 for r in raws)
        baselines[key] = coords
        return coords

    deltas = []
    for _ in range(3):
        sign = br.read(1)
        mag = br.read(9)
        if sign is None or mag is None:
            return None
        d = (mag / 511.0) * 8.0
        deltas.append(-d if sign else d)
    base = baselines.get(key)
    if base is None:
        return None
    coords = (base[0] + deltas[0], base[1] + deltas[1], base[2] + deltas[2])
    baselines[key] = coords
    return coords


def decode_world_packet(
    body: bytes,
    player_baselines: dict[int, tuple[float, float, float]],
    obj_baselines: dict[int, tuple[float, float, float]],
) -> tuple[str, dict] | None:
    """Decode key server-to-client world-state messages (0x23, 0x08, 0x27-0x2a, 0x05)."""
    if len(body) < 4:
        return None
    br = BitReader(body, 11)
    mode = br.read(1)
    hf = br.read(1)
    mtype = br.read(6)
    if mode != 1 or hf is None or mtype is None:
        return None

    # 0x23: local player position
    if mtype == 0x23:
        pres = br.read(3) if hf == 1 else 0b111
        if pres is None:
            return None
        seq = br.read(5) if (pres & 1) else -1
        uid = br.read(6) if (pres & 2) else -1
        coords: list[float | None] = [None, None, None]
        if pres & 4:
            axis_mask = br.read(3) if hf == 1 else 0b111
            if axis_mask is None:
                return None
            for i in range(3):
                if (axis_mask >> i) & 1:
                    raw_f = br.read(32)
                    if raw_f is None:
                        return None
                    coords[i] = struct.unpack("<f", struct.pack("<I", raw_f))[0]
        return ("local_pos", {"seq": seq, "uid": uid, "xyz": tuple(coords)})

    # 0x08: player spawn (player_index -> biped object_index)
    if mtype == 0x08:
        pres = br.read(12) if hf == 1 else 0xFFF
        if pres is None:
            return None
        pidx = br.read(5) if (pres & 1) else None
        biped_oid = br.read(9) if (pres & 2) else None
        if pidx is not None and biped_oid is not None:
            return ("player_spawn", {"player_index": pidx, "biped_object_index": biped_oid})
        return None

    # 0x27 / 0x28: remote player position (+ optional vehicle/object state)
    if mtype in (0x27, 0x28):
        nfields = 1 if mtype == 0x27 else 6
        pres = br.read(nfields) if hf == 1 else ((1 << nfields) - 1)
        pidx = br.read(5)
        _uid = br.read(6)
        _seq = br.read(4)
        if pres is None or pidx is None or _seq is None:
            return None
        if mtype == 0x27:
            if pres & 1:
                xyz = _read_locality_pos(br, hf, player_baselines, pidx)
                if xyz is not None:
                    return ("remote_pos", {"mtype": mtype, "player_index": pidx, "xyz": xyz})
        else:
            if pres & 1:
                _oid = br.read(9)
            if pres & 2:
                xyz = _read_locality_pos(br, hf, player_baselines, pidx)
                if xyz is not None:
                    return ("remote_pos", {"mtype": mtype, "player_index": pidx, "xyz": xyz})
        return None

    # 0x29 / 0x2a: remote player action + position
    if mtype in (0x29, 0x2a):
        nfields = 8 if mtype == 0x29 else 13
        pres = br.read(nfields) if hf == 1 else ((1 << nfields) - 1)
        pidx = br.read(5)
        _uid = br.read(6)
        _base = br.read(3)
        _seq = br.read(4)
        if pres is None or pidx is None or _seq is None:
            return None
        # Skip the 7 action fields (control_flags = 10 wire bits)
        for bit_idx, width in enumerate((5, 10, 16, 4, 1, 3, 2)):
            if (pres >> bit_idx) & 1:
                if br.read(width) is None:
                    return None
        pos_bit = 7 if mtype == 0x29 else 8
        if mtype == 0x2a and ((pres >> 7) & 1):
            if br.read(9) is None:
                return None
        if (pres >> pos_bit) & 1:
            xyz = _read_locality_pos(br, hf, player_baselines, pidx)
            if xyz is not None:
                return ("remote_pos", {"mtype": mtype, "player_index": pidx, "xyz": xyz})
        return None

    # 0x05: remote entity/biped state (keyed by object_index)
    if mtype == 0x05:
        pres = br.read(6) if hf == 1 else 0b111111
        _h0 = br.read(8)
        _h1 = br.read(8)
        oid = br.read(9)
        _ts = br.read(32)
        _hf0 = br.read(1)
        if pres is None or oid is None or _hf0 is None:
            return None
        if pres & 1:
            br.read(1)
        if pres & 2:
            xyz = _read_locality_pos(br, hf, obj_baselines, oid)
            if xyz is not None:
                return ("obj_pos", {"object_index": oid, "xyz": xyz})
    return None


def main() -> None:
    parser = argparse.ArgumentParser(description="Local Halo CE GT2 UDP test client")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=2304)
    parser.add_argument("--timeout", type=float, default=3.0)
    parser.add_argument("--name", default="PyClient", help="Player name for --join")
    parser.add_argument("--password", default="", help="Server password if any")
    parser.add_argument("--hold", type=float, default=45.0, help="Seconds to stay connected")
    parser.add_argument("--tick-interval", type=float, default=0.05, help="Seconds between 0x0d updates (0.05 = 20 Hz)")
    parser.add_argument("--random-hash", action="store_true", help="Randomize 32-char CD-key hash prefix")
    parser.add_argument("--demo", action="store_true", help="Walk in a circle and look around")
    parser.add_argument("--flags", type=lambda s: int(s, 0), default=None, help="15-bit control_flags mask (e.g. 0x0002)")
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--query", action="store_true", help="Send GameSpy \\status\\ query")
    group.add_argument("--join", action="store_true", help="Complete GT2 handshake and stay in match")
    args = parser.parse_args()

    if args.query:
        cmd_query(args.host, args.port, args.timeout)
    elif args.join:
        cmd_join(
            args.host,
            args.port,
            args.timeout,
            args.name,
            args.password,
            args.hold,
            args.tick_interval,
            args.random_hash,
            args.demo,
            args.flags,
        )


if __name__ == "__main__":
    main()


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


def tea_decrypt_buffer(data: bytes, key_bytes: bytes) -> bytes:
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


gt2_decrypt = tea_decrypt_buffer


def recover_dh_shared_secret(client_seed: bytes, server_seed: bytes, g: int = 3, p: int = 65537) -> tuple[int, bytes]:
    """Recover client exponent x in 0..p-2 and return (x, shared_secret_16b_be)."""
    client_pub = int.from_bytes(client_seed, "big")
    server_pub = int.from_bytes(server_seed, "big")
    x = None
    for cand in range(p - 1):
        if pow(g, cand, p) == client_pub:
            x = cand
            break
    if x is None:
        raise ValueError(f"Could not recover DH exponent for client_pub={client_pub}")
    shared = pow(server_pub, x, p).to_bytes(16, "big")
    return x, shared


def halo_crc32(payload: bytes) -> int:
    """Exact port of FUN_004bc540 / FUN_004bc550 (poly 0xEDB88320, init 0xFFFFFFFF, no final XOR)."""
    return zlib.crc32(payload) ^ 0xFFFFFFFF


def nibble_shift_right4(data: bytes) -> bytes:
    """Shift a byte buffer right by 4 bits (LSB-first nibble alignment)."""
    if len(data) < 2:
        return b""
    return bytes(((data[i] >> 4) | ((data[i + 1] & 0x0F) << 4)) for i in range(len(data) - 1))


def parse_outer_frame_header(body: bytes) -> dict:
    """Parse Halo CE's 12-bit/16-bit outer game packet header (FUN_004cc270 / FUN_004cc620).

    byte 0 + low nibble of byte 1 = 12-bit body length (LE),
    high nibble of byte 1 = 4-bit framing flags/channel.
    """
    if len(body) < 2:
        return {"length": 0, "flags_nibble": 0, "shifted": b""}
    length_12 = body[0] | ((body[1] & 0x0F) << 8)
    flags_nibble = (body[1] >> 4) & 0x0F
    shifted = nibble_shift_right4(body[1:])
    return {
        "length": length_12,
        "flags_nibble": flags_nibble,
        "shifted": shifted,
    }


def read_bits_lsb(data: bytes, bit_pos: int, count: int) -> tuple[int, int]:
    """Read `count` bits LSB-first starting at `bit_pos` (matches bitstream_read_bits_u32)."""
    val = 0
    for i in range(count):
        b = bit_pos + i
        bit = (data[b >> 3] >> (b & 7)) & 1
        val |= bit << i
    return val, bit_pos + count


MSG_0D_FIELDS = [
    ("update_tick_count", 5),
    ("control_flags", 15),
    ("real_0c", 32),
    ("real_10", 32),
    ("digital_throttle", 4),
    ("fixed_width_1bit", 1),
    ("fixed_width_weapon_index", 3),
    ("fixed_width_grenade_index", 2),
    ("integer_medium", 16),
]

MSG_26_FIELDS = [
    ("update_tick_count", 5),
    ("control_flags", 10),
    ("fixed_width_normal_8bit", 16),
    ("digital_throttle", 4),
    ("fixed_width_1bit", 1),
    ("fixed_width_weapon_index", 3),
    ("fixed_width_grenade_index", 2),
]


MSG_02_FIELDS = [
    ("point3d", 96),
    ("translational_velocity", 48),
    ("angular_velocity", 48),
]


def _dequantize_velocity(raw: int, vmin: float, vmax: float, bits: int = 16) -> float:
    max_int = (1 << bits) - 1
    return (vmax - vmin) * (raw / max_int) + vmin


def parse_msg_02(body: bytes) -> dict | None:
    """Decode message 0x02 (object position & velocity update)."""
    if len(body) < 6:
        return None
    p = 0
    frame_len, p = read_bits_lsb(body, p, 11)
    mode_flag, p = read_bits_lsb(body, p, 1)
    if mode_flag != 1:
        return None
    header_flag, p = read_bits_lsb(body, p, 1)
    msg_type, p = read_bits_lsb(body, p, 6)
    if msg_type != 0x02:
        return None
    if header_flag:
        presence = [0] * 3
        for i in range(3):
            presence[i], p = read_bits_lsb(body, p, 1)
    else:
        presence = [1, 1, 1]
    obj_index, p = read_bits_lsb(body, p, 9)
    int_a, p = read_bits_lsb(body, p, 8)
    int_b, p = read_bits_lsb(body, p, 8)
    flag_b, p = read_bits_lsb(body, p, 1)

    pos = None
    if presence[0]:
        if header_flag == 0:
            coords = []
            for _ in range(3):
                raw, p = read_bits_lsb(body, p, 32)
                coords.append(struct.unpack("<f", struct.pack("<I", raw))[0])
            pos = tuple(coords)
        else:
            mask, p = read_bits_lsb(body, p, 3)
            coords = []
            for i in range(3):
                if mask & (1 << i):
                    if p + 32 > len(body) * 8:
                        return None
                    raw, p = read_bits_lsb(body, p, 32)
                    coords.append(struct.unpack("<f", struct.pack("<I", raw))[0])
                else:
                    coords.append(None)
            pos = tuple(coords)

    vel = None
    if presence[1]:
        preset, p = read_bits_lsb(body, p, 1)
        if preset == 1:
            vel = (0.0, 0.0, 0.0)
        else:
            if p + 48 > len(body) * 8:
                return None
            vel = tuple(_dequantize_velocity(read_bits_lsb(body, p + i * 16, 16)[0], -100.0, 100.0, 16) for i in range(3))
            p += 48

    ang_vel = None
    if presence[2]:
        preset, p = read_bits_lsb(body, p, 1)
        if preset == 1:
            ang_vel = (0.0, 0.0, 0.0)
        else:
            if p + 48 > len(body) * 8:
                return None
            ang_vel = tuple(_dequantize_velocity(read_bits_lsb(body, p + i * 16, 16)[0], -8.0, 8.0, 16) for i in range(3))
            p += 48

    total_bits = len(body) * 8
    rem_bits = "".join(str(read_bits_lsb(body, p + i, 1)[0]) for i in range(max(0, total_bits - p)))
    return {
        "frame_len": frame_len,
        "header_flag": header_flag,
        "presence": presence,
        "object_index": obj_index,
        "int_a": int_a,
        "int_b": int_b,
        "flag_b": flag_b,
        "point3d": pos,
        "translational_velocity": vel,
        "angular_velocity": ang_vel,
        "remaining_bits": rem_bits,
    }


def _read_utf16le_str(data: bytes, bit_pos: int, len_bits: int) -> tuple[str, int]:
    """Read a Kind 6 wide string: len_bits length prefix + len * 16-bit UTF-16LE chars."""
    length, bit_pos = read_bits_lsb(data, bit_pos, len_bits)
    chars = []
    for _ in range(length):
        code, bit_pos = read_bits_lsb(data, bit_pos, 16)
        chars.append(code)
    raw = b"".join(struct.pack("<H", c) for c in chars)
    return raw.decode("utf-16-le", errors="replace"), bit_pos


UNIVERSAL_VARIANT_FIELDS = [
    ("field_00_bool", "bool", 1),
    ("field_01_u8", "u8", 8),
    ("field_02_u8", "u8", 8),
    ("field_03_u8", "u8", 8),
    ("universal_variant_flags", "flags", 9),
    ("field_08_u32", "u32", 32),
    ("field_0c_bool", "bool", 1),
    ("field_0d_u8", "u8", 8),
    ("field_0e_u8", "u8", 8),
    ("field_0f_u8", "u8", 8),
    ("field_10_u32", "u32", 32),
    ("field_14_u32", "u32", 32),
    ("field_18_u32", "u32", 32),
    ("field_1c_u32", "u32", 32),
    ("field_20_real", "real", 32),
    ("field_24_u32", "u32", 32),
    ("field_28_u32", "u32", 32),
    ("field_2c_u32", "u32", 32),
    ("field_30_u32", "u32", 32),
    ("field_34_u32", "u32", 32),
    ("field_38_u8", "u8", 8),
    ("field_3c_u32", "u32", 32),
    ("field_40_bool", "bool", 1),
    ("field_44_u32", "u32", 32),
]


def parse_msg_21(body: bytes) -> dict | None:
    """Decode message 0x21 (server info & initial player roster, header_flag=0 full sync)."""
    if len(body) < 4:
        return None
    p = 0
    frame_len, p = read_bits_lsb(body, p, 11)
    mode_flag, p = read_bits_lsb(body, p, 1)
    if mode_flag != 1:
        return None
    header_flag, p = read_bits_lsb(body, p, 1)
    msg_type, p = read_bits_lsb(body, p, 6)
    if msg_type != 0x21:
        return None

    game_name, p = _read_utf16le_str(body, p, 7)

    map_int, p = read_bits_lsb(body, p, 32)
    map_len, p = read_bits_lsb(body, p, 8)
    map_bytes = bytearray()
    for _ in range(map_len):
        b, p = read_bits_lsb(body, p, 8)
        map_bytes.append(b)
    map_name = map_bytes.decode("ascii", errors="replace")

    variant_name, p = _read_utf16le_str(body, p, 5)
    variant_int, p = read_bits_lsb(body, p, 32)
    universal_variant = {}
    for fname, fkind, fbits in UNIVERSAL_VARIANT_FIELDS:
        val, p = read_bits_lsb(body, p, fbits)
        if fkind == "real":
            universal_variant[fname] = struct.unpack("<f", struct.pack("<I", val))[0]
        else:
            universal_variant[fname] = val
    game_engine_variant = []
    for _ in range(56):
        b, p = read_bits_lsb(body, p, 8)
        game_engine_variant.append(b)
    game_variant_flags, p = read_bits_lsb(body, p, 1)

    settings_3, p = read_bits_lsb(body, p, 8)
    settings_4, p = read_bits_lsb(body, p, 8)
    settings_5, p = read_bits_lsb(body, p, 16)
    settings_6, p = read_bits_lsb(body, p, 16)

    players = []
    for slot in range(16):
        pname, p = _read_utf16le_str(body, p, 4)
        m0, p = read_bits_lsb(body, p, 16)
        m1, p = read_bits_lsb(body, p, 16)
        s0, p = read_bits_lsb(body, p, 8)
        s1, p = read_bits_lsb(body, p, 8)
        s2, p = read_bits_lsb(body, p, 8)
        s3, p = read_bits_lsb(body, p, 8)
        players.append({
            "slot": slot,
            "name": pname,
            "color_or_meta_18": m0,
            "color_or_meta_1a": m1,
            "machine_index": s0,
            "controller_index": s1,
            "team": s2,
            "player_list_index": s3,
        })

    trail_8, p = read_bits_lsb(body, p, 32)
    trail_9, p = read_bits_lsb(body, p, 32)
    trail_10, p = read_bits_lsb(body, p, 32)

    total_bits = len(body) * 8
    rem_bits = "".join(str(read_bits_lsb(body, p + i, 1)[0]) for i in range(max(0, total_bits - p)))
    return {
        "frame_len": frame_len,
        "header_flag": header_flag,
        "network_game_name": game_name,
        "network_map": {"int": map_int, "name": map_name},
        "game_variant": {
            "name": variant_name,
            "int": variant_int,
            "universal_variant": universal_variant,
            "game_engine_variant_hex": bytes(game_engine_variant).hex(),
            "game_variant_flags": game_variant_flags,
        },
        "settings": (settings_3, settings_4, settings_5, settings_6),
        "players": players,
        "trailing_ints": (trail_8, trail_9, trail_10),
        "bits_consumed": p,
        "total_bits": total_bits,
        "remaining_bits": rem_bits,
    }


def parse_msg_23(body: bytes) -> dict | None:
    """Decode message 0x23 (local_player_update_sequence_number, update_id, point3d)."""
    if len(body) < 4:
        return None
    p = 0
    frame_len, p = read_bits_lsb(body, p, 11)
    mode_flag, p = read_bits_lsb(body, p, 1)
    if mode_flag != 1:
        return None
    header_flag, p = read_bits_lsb(body, p, 1)
    msg_type, p = read_bits_lsb(body, p, 6)
    if msg_type != 0x23:
        return None
    seq, p = read_bits_lsb(body, p, 5)
    uid, p = read_bits_lsb(body, p, 6)
    pos = None
    if header_flag == 0:
        if p + 96 > len(body) * 8:
            return None
        coords = []
        for _ in range(3):
            raw, p = read_bits_lsb(body, p, 32)
            coords.append(struct.unpack("<f", struct.pack("<I", raw))[0])
        pos = tuple(coords)
    else:
        mask, p = read_bits_lsb(body, p, 3)
        coords = []
        for i in range(3):
            if mask & (1 << i):
                if p + 32 > len(body) * 8:
                    return None
                raw, p = read_bits_lsb(body, p, 32)
                coords.append(struct.unpack("<f", struct.pack("<I", raw))[0])
            else:
                coords.append(None)
        pos = tuple(coords)
    total_bits = len(body) * 8
    rem_bits = "".join(str(read_bits_lsb(body, p + i, 1)[0]) for i in range(max(0, total_bits - p)))
    return {
        "frame_len": frame_len,
        "header_flag": header_flag,
        "seq": seq,
        "update_id": uid,
        "point3d": pos,
        "remaining_bits": rem_bits,
    }


def parse_msg_26(body: bytes) -> dict | None:
    """Decode message 0x26 (remote player action update, max_count=16)."""
    if len(body) < 4:
        return None
    p = 0
    frame_len, p = read_bits_lsb(body, p, 11)
    mode_flag, p = read_bits_lsb(body, p, 1)
    if mode_flag != 1:
        return None
    header_flag, p = read_bits_lsb(body, p, 1)
    msg_type, p = read_bits_lsb(body, p, 6)
    if msg_type != 0x26:
        return None
    elem_count, p = read_bits_lsb(body, p, 4)
    uid, p = read_bits_lsb(body, p, 6)
    baseline_id, p = read_bits_lsb(body, p, 3)
    presence = []
    if header_flag:
        for _ in range(len(MSG_26_FIELDS)):
            bit, p = read_bits_lsb(body, p, 1)
            presence.append(bit)
    else:
        presence = [1] * len(MSG_26_FIELDS)
    decoded_fields = {}
    for (name, width), flag in zip(MSG_26_FIELDS, presence):
        if flag:
            if p + width > len(body) * 8:
                return None
            raw, p = read_bits_lsb(body, p, width)
            if name == "fixed_width_normal_8bit":
                decoded_fields[name] = f"0x{raw:04x}"
            else:
                decoded_fields[name] = _decode_0d_field(name, raw)
    total_bits = len(body) * 8
    rem_bits = "".join(str(read_bits_lsb(body, p + i, 1)[0]) for i in range(max(0, total_bits - p)))
    return {
        "frame_len": frame_len,
        "header_flag": header_flag,
        "element_count": elem_count,
        "update_id": uid,
        "baseline_id": baseline_id,
        "presence": presence,
        "decoded_fields": decoded_fields,
        "remaining_bits": rem_bits,
    }


def _decode_0d_field(name: str, raw: int) -> str:
    if name in ("real_0c", "real_10"):
        fval = struct.unpack("<f", struct.pack("<I", raw))[0]
        return f"{fval:.6f} (0x{raw:08x})"
    if name == "control_flags":
        return f"0x{raw:04x} (0b{raw:015b})"
    if name == "digital_throttle":
        fwd = "+1" if (raw & 0x8) else ("-1" if (raw & 0x4) else "0")
        strafe = "+1" if (raw & 0x2) else ("-1" if (raw & 0x1) else "0")
        return f"0b{raw:04b} (fwd={fwd}, strafe={strafe})"
    if name == "fixed_width_weapon_index":
        val = -1 if (raw & 0x4) else (raw & 0x3)
        return f"{val} (raw=0b{raw:03b})"
    if name == "fixed_width_grenade_index":
        val = -1 if (raw & 0x2) else (raw & 0x1)
        return f"{val} (raw=0b{raw:02b})"
    return str(raw)


def parse_msg_0d(body: bytes) -> dict | None:
    """Decode outer 11-bit len + 1-bit mode flag + message 0x0d header/presence/update_id/body."""
    if len(body) < 4:
        return None
    p = 0
    frame_len, p = read_bits_lsb(body, p, 11)
    mode_flag, p = read_bits_lsb(body, p, 1)
    if mode_flag != 1:
        return None
    header_flag, p = read_bits_lsb(body, p, 1)
    msg_type, p = read_bits_lsb(body, p, 6)
    if msg_type != 0x0D:
        return None
    if header_flag:
        presence = []
        for _ in range(len(MSG_0D_FIELDS)):
            bit, p = read_bits_lsb(body, p, 1)
            presence.append(bit)
    else:
        presence = [1] * len(MSG_0D_FIELDS)
    update_id, p = read_bits_lsb(body, p, 6)
    decoded_fields = {}
    present_names = []
    for (name, width), flag in zip(MSG_0D_FIELDS, presence):
        if flag:
            if p + width > len(body) * 8:
                return None
            present_names.append(name)
            raw, p = read_bits_lsb(body, p, width)
            decoded_fields[name] = _decode_0d_field(name, raw)
    total_bits = len(body) * 8
    rem_bits = "".join(str(read_bits_lsb(body, p + i, 1)[0]) for i in range(max(0, total_bits - p)))
    return {
        "frame_len": frame_len,
        "mode_flag": mode_flag,
        "header_flag": header_flag,
        "msg_type": msg_type,
        "presence": presence,
        "present_fields": present_names,
        "decoded_fields": decoded_fields,
        "update_id": update_id,
        "remaining_bits": rem_bits,
    }


def decode_cstr(data: bytes, offset: int = 0) -> tuple[str, int]:
    """Read a null-terminated ASCII string starting at offset."""
    end = data.find(b"\x00", offset)
    if end == -1:
        return data[offset:].decode("ascii", errors="replace"), len(data)
    return data[offset:end].decode("ascii", errors="replace"), end + 1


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
    game_packets = []
    client_key_seed = None
    server_key_seed = None

    with tsv_path.open(newline="", encoding="utf-8") as f:
        reader = csv.DictReader(f, delimiter="\t")
        for row in reader:
            raw = bytes.fromhex(row["payload_hex"])
            pkt = parse_gt2(raw)
            if pkt is None:
                # Unreliable game packet (no 0xFE 0xFE header, or escaped 0xFE 0xFE 0xFE 0xFE)
                if len(raw) >= 4 and raw[:4] == b"\xfe\xfe\xfe\xfe":
                    payload = raw[2:]
                elif len(raw) >= 2 and raw[:2] == b"\xfe\xfe":
                    continue
                else:
                    payload = raw
                game_packets.append(
                    (row["frame"], row["src_port"], row["dst_port"], False, payload)
                )
                continue
            counts[pkt["type"]] += 1
            entry = (row["frame"], row["timestamp"], row["src_port"], row["dst_port"], len(raw), pkt)
            if pkt["type"] == 0x00:
                game_packets.append(
                    (row["frame"], row["src_port"], row["dst_port"], True, pkt["body"])
                )
            elif pkt["type"] in HANDSHAKE_TYPES:
                handshake.append(entry)
                if pkt["type"] == 0x03 and len(pkt["body"]) >= 48:
                    client_key_seed = pkt["body"][32:48]
                elif pkt["type"] == 0x04 and len(pkt["body"]) >= 16:
                    server_key_seed = pkt["body"][:16]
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

    if client_key_seed is not None and server_key_seed is not None:
        x, shared_secret = recover_dh_shared_secret(client_key_seed, server_key_seed)
        print(f"\n=== DH Shared Secret Recovery ===")
        print(f"  client_pub:    {int.from_bytes(client_key_seed, 'big')} (0x{client_key_seed.hex()})")
        print(f"  server_pub:    {int.from_bytes(server_key_seed, 'big')} (0x{server_key_seed.hex()})")
        print(f"  recovered x:   {x} (0x{x:04x})")
        print(f"  shared_secret: {shared_secret.hex()}")

        crc_ok = 0
        crc_fail = 0
        decrypted_rows = []
        for frame, src, dst, reliable, payload in game_packets:
            dec = tea_decrypt_buffer(payload, shared_secret)
            ok = verify_packet_crc(dec)
            if ok:
                crc_ok += 1
            else:
                crc_fail += 1
            decrypted_rows.append((frame, src, dst, reliable, len(dec), ok, dec))

        print(f"\n=== Decrypted Game Packets ({len(decrypted_rows)} total: {crc_ok} CRC OK, {crc_fail} CRC FAIL) ===")
        for frame, src, dst, reliable, length, ok, dec in decrypted_rows[:25]:
            rel_flag = "REL" if reliable else "UNR"
            crc_str = "OK  " if ok else "FAIL"
            body = dec[:-4] if length >= 4 else dec
            print(
                f"  frame={frame:>4s} {src:>5s}->{dst:<5s} {rel_flag} len={length:>4d} crc={crc_str} "
                f"hex={body[:32].hex()}"
            )

        print("\n=== Pre-Game Join Sequence (Frames 7-10) ===")
        for frame, src, dst, reliable, length, ok, dec in decrypted_rows:
            if frame not in {"7", "8", "9", "10"} or not ok:
                continue
            body = dec[:-4]
            hdr = parse_outer_frame_header(body)
            s = hdr["shifted"]
            pkt_type = s[-1] if s else None
            print(
                f"  frame={frame:>2s} {src}->{dst} body_len={len(body):>3d} "
                f"hdr_len={hdr['length']:>3d} flags_nibble=0x{hdr['flags_nibble']:x} "
                f"shifted_len={len(s):>3d} tail_byte=0x{pkt_type:02x}"
            )
            if frame == "7":
                # shifted: [0c 02] [01] [challenge 17B] [map_name cstr] [04]
                sub_len = (s[0] | (s[1] << 8)) >> 4
                sub_flags = s[0] & 0x0F
                version = s[2]
                chal, _ = decode_cstr(s, 3)
                map_name, _ = decode_cstr(s, 20)
                print(
                    f"    -> sub_hdr=(len={sub_len}, flags=0x{sub_flags:x}) ver={version} "
                    f"challenge={chal!r} map_name={map_name!r} packet_type=0x{pkt_type:02x}"
                )
            elif frame == "8":
                # shifted: [4c 09] [01] [key 16B] [password wchar_t[9] BE] [cdkey_hash 73B] [flag 1B] [name wchar_t[12] BE] [color uint16[2] BE] [meta 4B] [ver uint32 BE]
                sub_len = (s[0] | (s[1] << 8)) >> 4
                sub_flags = s[0] & 0x0F
                version = s[2]
                key_16, _ = decode_cstr(s, 3)
                password = s[0x13:0x25].decode("utf-16-be", errors="replace").split("\x00")[0]
                cdkey_hash, _ = decode_cstr(s, 0x25)
                player_flag = s[0x6E]
                player_name = s[0x6F:0x87].decode("utf-16-be", errors="replace").split("\x00")[0]
                color = struct.unpack_from(">HH", s, 0x87)
                meta = s[0x8B:0x8F].hex()
                net_ver = struct.unpack_from(">I", s, 0x8F)[0]
                print(
                    f"    -> sub_hdr=(len={sub_len}, flags=0x{sub_flags:x}) ver={version} "
                    f"key={key_16!r} pw={password!r} cdkey_hash={cdkey_hash[:32]!r} "
                    f"flag=0x{player_flag:02x} name={player_name!r} color={color} "
                    f"meta={meta} net_ver=0x{net_ver:08x}"
                )
            elif frame == "9":
                print(f"    -> server_settings_preview={s[:24].hex()} tail_byte=0x{pkt_type:02x}")
                m21 = parse_msg_21(body)
                if m21 is not None:
                    print(f"    -> parse_msg_21: network_game_name={m21['network_game_name']!r}")
                    print(f"       network_map={m21['network_map']!r}")
                    gv = m21["game_variant"]
                    print(
                        f"       game_variant: name={gv['name']!r} int=0x{gv['int']:08x} "
                        f"uv_flags=0b{gv['universal_variant']['universal_variant_flags']:09b} "
                        f"gv_flags={gv['game_variant_flags']} "
                        f"engine_hex={gv['game_engine_variant_hex'][:32]}..."
                    )
                    print(f"       settings(3..6)={m21['settings']}")
                    for pl in m21["players"]:
                        if pl["name"] or pl["player_list_index"] != 0xFF:
                            print(f"       player[{pl['slot']}]: {pl}")
                    print(f"       trailing_ints(8..10)={m21['trailing_ints']}")
                    print(
                        f"       bits={m21['bits_consumed']}/{m21['total_bits']} "
                        f"rem({len(m21['remaining_bits'])})={m21['remaining_bits']!r}"
                    )
            elif frame == "10":
                # shifted: [8c 00] [01] [payload 4B] [1a]
                sub_len = (s[0] | (s[1] << 8)) >> 4
                sub_flags = s[0] & 0x0F
                version = s[2]
                payload_hex = s[3:7].hex()
                print(
                    f"    -> sub_hdr=(len={sub_len}, flags=0x{sub_flags:x}) ver={version} "
                    f"payload={payload_hex} packet_type=0x{pkt_type:02x}"
                )

        print("\n=== Server-to-Client Bit-1 First-Message Histogram ===")
        s2c_hist = Counter()
        s2c_rel = Counter()
        s2c_unr = Counter()
        s2c_lens: dict[int, list[int]] = {}
        s2c_sample_frames = {"9", "11", "12", "14", "15", "16", "19", "20", "23", "25", "28", "30", "31"}
        s2c_samples = []
        for frame, src, dst, reliable, length, ok, dec in decrypted_rows:
            if not ok or src != "2304":
                continue
            body = dec[:-4]
            if len(body) < 3:
                continue
            flen, pos = read_bits_lsb(body, 0, 11)
            mode_flag, pos = read_bits_lsb(body, pos, 1)
            if mode_flag != 1:
                continue
            header_flag, pos = read_bits_lsb(body, pos, 1)
            msg_type, pos = read_bits_lsb(body, pos, 6)
            s2c_hist[msg_type] += 1
            if reliable:
                s2c_rel[msg_type] += 1
            else:
                s2c_unr[msg_type] += 1
            s2c_lens.setdefault(msg_type, []).append(len(body))
            if frame in s2c_sample_frames:
                rs = "REL" if reliable else "UNR"
                s2c_samples.append(
                    f"  frame={frame:>2s} {rs} len={len(body):>4d} flen={flen:>4d} "
                    f"mode={mode_flag} hflag={header_flag} msg_type=0x{msg_type:02x}"
                )
        for mtype, total in s2c_hist.most_common():
            mlens = s2c_lens[mtype]
            print(
                f"  0x{mtype:02x}: total={total:>4d} rel={s2c_rel[mtype]:>4d} "
                f"unr={s2c_unr[mtype]:>4d} min={min(mlens):>4d} max={max(mlens):>4d}"
            )
        print("\n=== Server-to-Client First-Message Decoding (Selected Frames) ===")
        for line in s2c_samples:
            print(line)

        print("\n=== Message 0x02 (Frames 14-15) ===")
        for frame, src, dst, reliable, length, ok, dec in decrypted_rows:
            if not ok or frame not in {"14", "15"}:
                continue
            body = dec[:-4]
            parsed = parse_msg_02(body)
            print(f"  frame={frame} body_hex={body.hex()} parsed={parsed}")

        print("\n=== In-Game Client Update Message 0x0d (All Matching Frames) ===")
        for frame, src, dst, reliable, length, ok, dec in decrypted_rows:
            if not ok:
                continue
            body = dec[:-4]
            parsed = parse_msg_0d(body)
            if parsed is None:
                continue
            print(
                f"  frame={frame:>3s} {src}->{dst} len={parsed['frame_len']:2d} mode={parsed['mode_flag']} "
                f"hflag={parsed['header_flag']} type=0x{parsed['msg_type']:02x} "
                f"pres={''.join(str(b) for b in parsed['presence'])} "
                f"update_id={parsed['update_id']:2d} fields={parsed['decoded_fields']} "
                f"rem({len(parsed['remaining_bits'])})={parsed['remaining_bits']}"
            )


if __name__ == "__main__":
    main()

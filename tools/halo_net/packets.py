"""Halo CE protocol constants and client-to-server packet builders."""

import struct

from halo_net.crypto import xor_map_checksum
from halo_net.gt2 import unpack_shifted_subpacket

HALO_CE_BUILD_VERSION = 616999  # 0x00096A27
HALO_PREGAME_KEY = b"message in a bot"
BLOODGULCH_CHECKSUM = 0x7B309554

DEFAULT_CDKEY_HASH = "4486253cba68da6786359e7ff2c7b467650b627fa5bfd179baa5e5fae811658e7640e1b0"

# digital_throttle 4-bit mask (docs/14_client_input_0d.md)
THROTTLE_FWD = 0b1000
THROTTLE_BACK = 0b0100
THROTTLE_LEFT = 0b0010
THROTTLE_RIGHT = 0b0001

# Only these 10 bits of the 15-bit control_flags mask are serialized on the wire (0x005a8f5c)
CONTROL_FLAG_WIRE_BITS = (0, 1, 4, 6, 7, 10, 11, 12, 13, 14)

# Standard Halo unit control_flags (10 wire-enabled bits, docs/22_reason3_and_combat_hud.md)
FLAG_CROUCH = 0x0001
FLAG_JUMP = 0x0002
FLAG_FLASHLIGHT = 0x0010
FLAG_ACTION = 0x0040
FLAG_MELEE = 0x0080
FLAG_RELOAD = 0x0400
FLAG_FIRE = 0x0800
FLAG_SECONDARY_TRIGGER = 0x1000
FLAG_GRENADE = 0x2000
FLAG_EXCHANGE_WEAPON = 0x4000

# Server-to-client rejection/kick/ban reason codes (docs/43_kick_ban_reject_reasons.md)
REJECT_REASONS: dict[int, str] = {
    0x00: "INVALID_STATE_OR_CHECKSUM",
    0x01: "CHALLENGE_MISMATCH",
    0x02: "BAD_PASSWORD",
    0x03: "GAME_FULL",
    0x04: "BAD_CDKEY",
    0x05: "BAD_CDKEY",
    0x06: "BANNED",
    0x07: "KICKED",
}


def format_reject_reason(code: int, in_join_phase: bool = False) -> str:
    """Return a human-readable label for a server machine rejection code."""
    if code == 0x00 and in_join_phase:
        return "MAP_CHECKSUM_OR_VERSION_MISMATCH"
    return REJECT_REASONS.get(code, f"UNKNOWN_0x{code:02x}")


def parse_machine_rejected(body: bytes) -> int | None:
    """Parse Channel 0 message_server_machine_rejected_packet (0x06) and return reason_code."""
    if len(body) != 10 or (body[1] & 0x0F) != 0x00:
        return None
    sub = unpack_shifted_subpacket(body)
    if len(sub) >= 8 and sub[-1] == 0x06:
        return struct.unpack(">I", sub[3:7])[0]
    return None


def build_join_request_0e(
    challenge: str,
    player_name: str = "PyClient",
    password: str = "",
    cdkey_hash_hex: str = DEFAULT_CDKEY_HASH,
    machine_index: int = 0,
    map_checksum: int = BLOODGULCH_CHECKSUM,
) -> bytes:
    pw_bytes = password[:8].encode("utf-16-be").ljust(18, b"\x00")[:18]
    name_bytes = player_name[:11].encode("utf-16-be").ljust(24, b"\x00")[:24]
    cdkey_bytes = (cdkey_hash_hex[:72].encode("ascii") + b"\x00").ljust(73, b"\x00")
    xored_checksum = xor_map_checksum(map_checksum, challenge)

    sub = bytearray()
    sub += struct.pack("<H", (148 << 4) | 0x0C)  # 0x00: sub_hdr (len=148, flags=0xc)
    sub += b"\x01"                               # 0x02: version = 1
    sub += HALO_PREGAME_KEY                      # 0x03: 16-byte pre-game key
    sub += pw_bytes                              # 0x13: wchar_t[9] BE password
    sub += cdkey_bytes                           # 0x25: char[73] cdkey hash string
    sub += b"\x04"                               # 0x6e: player flag / team byte
    sub += name_bytes                            # 0x6f: wchar_t[12] BE player name
    sub += struct.pack(">HH", 5, 0xFFFF)         # 0x87: player color / metadata
    sub += struct.pack("<BBBB", machine_index & 0xFF, 0, 0xFF, 0xFF)  # 0x8b: machine_idx, ctrl_idx, team, slot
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


def build_chat_0f(text: str, channel: int = 0) -> bytes:
    """Build a bit-1 0x0f in-game chat packet (header_flag=0 required by FUN_0049f580)."""
    msg = text[:255]
    bits = 0
    pos = 11  # reserve bits 0..10 for frame_len

    def write_bits(value: int, width: int) -> None:
        nonlocal bits, pos
        bits |= (value & ((1 << width) - 1)) << pos
        pos += width

    write_bits(1, 1)              # outer_mode = 1
    write_bits(0, 1)              # header_flag = 0 (required by server)
    write_bits(0x0F, 6)           # message_type = 0x0f
    write_bits(channel & 0xFF, 8) # channel: 0=all, 1=team, 2=vehicle
    write_bits(0xFF, 8)           # sender_index (server overwrites)
    write_bits(len(msg), 8)       # 8-bit wide-string length prefix
    for ch in msg:
        write_bits(ord(ch) & 0xFFFF, 16)

    total_bytes = (pos + 7) // 8
    bits |= total_bytes & 0x7FF
    return bits.to_bytes(total_bytes, "little")


def build_rcon_37(password: str, command: str) -> bytes:
    """Build a bit-1 0x37 RCON request packet (header_flag=0 required by FUN_004d00e0)."""
    pw = password.encode("ascii", errors="replace")[:8]
    cmd = command.encode("ascii", errors="replace")[:64]
    bits = 0
    pos = 11  # reserve bits 0..10 for frame_len

    def write_bits(value: int, width: int) -> None:
        nonlocal bits, pos
        bits |= (value & ((1 << width) - 1)) << pos
        pos += width

    write_bits(1, 1)              # outer_mode = 1
    write_bits(0, 1)              # header_flag = 0 (strictly required)
    write_bits(0x37, 6)           # message_type = 0x37
    write_bits(len(pw), 4)        # 4-bit password length (0..8)
    for b in pw:
        write_bits(b, 8)
    write_bits(len(cmd), 7)       # 7-bit command length (0..64)
    for b in cmd:
        write_bits(b, 8)

    total_bytes = (pos + 7) // 8
    bits |= total_bytes & 0x7FF
    return bits.to_bytes(total_bytes, "little")


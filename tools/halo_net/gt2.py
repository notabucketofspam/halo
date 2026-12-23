"""GT2 framing, reliable headers, ACKs, and shifted sub-packet packing."""

import struct

GT2_MAGIC = b"\xfe\xfe"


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


def serial_is_newer(serial: int, expected: int) -> bool:
    return ((serial - expected) & 0xFFFF) < 0x8000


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

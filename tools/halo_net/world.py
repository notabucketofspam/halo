"""Server-to-client world-state bitstream decoders (0x23, 0x08, 0x27-0x2a, 0x05)."""

import struct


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
        raws = [br.read(31) for _ in range(3)]
        if any(r is None for r in raws):
            return None
        coords = tuple((r / ((1 << 31) - 1)) * 10000.0 - 5000.0 for r in raws)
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
        _seq = br.read(4)
        if pres is None or pidx is None or _seq is None:
            return None
        # Skip the 7 action fields (control_flags = 10 bits, normal = 40 bits when DAT_005ac3e0 == 0)
        for bit_idx, width in enumerate((5, 10, 40, 4, 1, 3, 2)):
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

    # 0x0f: in-game chat
    if mtype == 0x0F:
        pres = br.read(3) if hf == 1 else 0b111
        if pres is None:
            return None
        channel = br.read(8) if (pres & 1) else 0
        sender = br.read(8) if (pres & 2) else 0xFF
        text = ""
        if pres & 4:
            length = br.read(8)
            if length is None:
                return None
            chars = []
            for _ in range(length):
                c = br.read(16)
                if c is None:
                    return None
                chars.append(chr(c))
            text = "".join(chars)
        return ("chat", {"channel": channel, "sender": sender, "text": text})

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

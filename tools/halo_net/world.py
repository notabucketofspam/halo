"""Server-to-client world-state bitstream decoders (0x23, 0x08, 0x27-0x2a, 0x05)."""

import struct


EVENT_18_TEAM_REMAP: dict[int, int] = {
    0x07: 0x10,
    0x08: 0x13,
    0x09: 0x0F,
    0x0A: 0x0E,
    0x0B: 0x12,
    0x0C: 0x11,
}

EVENT_18_NAMES: dict[int, str] = {
    0x00: "welcome_player",
    0x01: "player_died",
    0x02: "killed_by_guardians",
    0x03: "killed_by_vehicle",
    0x04: "killed_by_player",
    0x05: "betrayed_by_player",
    0x06: "committed_suicide",
    0x07: "double_kill",
    0x08: "you_killed",
    0x09: "triple_kill",
    0x0A: "killtacular",
    0x0B: "killing_spree",
    0x0C: "running_riot",
    0x0D: "you_betrayed",
    0x0E: "killtacular_count",
    0x0F: "triple_kill_count",
    0x10: "double_kill_count",
    0x11: "running_riot_count",
    0x12: "killing_spree_count",
    0x13: "you_killed_count",
    0x14: "unused_14",
    0x15: "unused_15",
    0x16: "unused_16",
    0x17: "odd_man_out",
    0x18: "out_of_lives",
    0x19: "rejoin_in",
    0x1A: "waiting_for_space",
    0x1B: "you_quit",
    0x1C: "player_quit",
    0x1D: "hold_for_score",
    0x1E: "time_remaining",
    0x1F: "you_were_telefragged",
}

EVENT_18_RACE_NAMES: dict[int, str] = {
    0x16: "race_lap_or_flag_status",
    0x20: "race_you_completed_lap",
    0x21: "race_ally_completed_lap",
    0x22: "race_enemy_completed_lap",
    0x23: "race_you_scored_flag",
    0x24: "race_ally_scored_flag",
    0x25: "race_enemy_scored_flag",
    0x26: "race_new_best_lap_time",
}

EVENT_18_CTF_NAMES: dict[int, str] = {
    0x2D: "ctf_flag_round_reset",
}

EVENT_18_KING_ODDBALL_NAMES: dict[int, str] = {
    0x26: "objective_timer_state",
}


def format_event_18(
    event_id: int,
    gametype: str | None = None,
    is_team_game: bool = False,
) -> str:
    """Return a readable label for message 0x18 event_id, applying gametype/team overrides."""
    gt = (gametype or "").lower()
    if "race" in gt and event_id in EVENT_18_RACE_NAMES:
        return EVENT_18_RACE_NAMES[event_id]
    if "ctf" in gt and event_id in EVENT_18_CTF_NAMES:
        return EVENT_18_CTF_NAMES[event_id]
    if ("king" in gt or "koth" in gt or "oddball" in gt) and event_id in EVENT_18_KING_ODDBALL_NAMES:
        return EVENT_18_KING_ODDBALL_NAMES[event_id]

    eff_id = EVENT_18_TEAM_REMAP.get(event_id, event_id) if is_team_game else event_id
    return EVENT_18_NAMES.get(eff_id, f"0x{event_id:02x}")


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


_UNIVERSAL_VARIANT_WIDTHS = (
    1, 8, 8, 8, 9, 32, 1, 8, 8, 8,
    32, 32, 32, 32, 32, 32, 32, 32, 32, 32,
    8, 32, 1, 32,
)


def _read_wide_str(br: BitReader, len_bits: int) -> str | None:
    length = br.read(len_bits)
    if length is None:
        return None
    chars = []
    for _ in range(length):
        c = br.read(16)
        if c is None:
            return None
        chars.append(chr(c))
    return "".join(chars)


def _read_ascii_str(br: BitReader, len_bits: int) -> str | None:
    length = br.read(len_bits)
    if length is None:
        return None
    raw = bytearray()
    for _ in range(length):
        b = br.read(8)
        if b is None:
            return None
        raw.append(b)
    return raw.decode("ascii", errors="replace")


def _skip_bits(br: BitReader, n: int) -> bool:
    if br.pos + n > br.total_bits:
        return False
    br.pos += n
    return True


def _decode_roster_21(br: BitReader, hf: int) -> dict | None:
    pres = br.read(11) if hf == 1 else 0x7FF
    if pres is None:
        return None

    server_name: str | None = None
    map_name: str | None = None
    variant_name: str | None = None
    max_players: int | None = None
    player_count: int | None = None
    players: list[dict] = []

    # 0: network_game_name (Kind 6, max_chars=64 -> 7-bit len + UTF-16LE)
    if pres & (1 << 0):
        server_name = _read_wide_str(br, 7)
        if server_name is None:
            return None

    # 1: network_map (Kind 9, num_fields=2)
    if pres & (1 << 1):
        map_pres = br.read(2) if hf == 1 else 0b11
        if map_pres is None:
            return None
        if (map_pres & 1) and not _skip_bits(br, 32):
            return None
        if map_pres & 2:
            map_name = _read_ascii_str(br, 8)
            if map_name is None:
                return None

    # 2: game_variant (Kind 9, num_fields=5)
    if pres & (1 << 2):
        gv_pres = br.read(5) if hf == 1 else 0b11111
        if gv_pres is None:
            return None
        if gv_pres & 1:
            variant_name = _read_wide_str(br, 5)
            if variant_name is None:
                return None
        if (gv_pres & 2) and not _skip_bits(br, 32):
            return None
        if gv_pres & 4:
            uv_pres = br.read(24) if hf == 1 else ((1 << 24) - 1)
            if uv_pres is None:
                return None
            for idx, width in enumerate(_UNIVERSAL_VARIANT_WIDTHS):
                if (uv_pres >> idx) & 1:
                    if not _skip_bits(br, width):
                        return None
        if gv_pres & 8:
            if hf == 1:
                ge_mask = br.read(56)
                if ge_mask is None:
                    return None
                for i in range(56):
                    if ((ge_mask >> i) & 1) and not _skip_bits(br, 8):
                        return None
            else:
                if not _skip_bits(br, 56 * 8):
                    return None
        if (gv_pres & 16) and not _skip_bits(br, 1):
            return None

    # 3: state byte
    if (pres & (1 << 3)) and not _skip_bits(br, 8):
        return None
    # 4: max_players
    if pres & (1 << 4):
        max_players = br.read(8)
        if max_players is None:
            return None
    # 5: flags word
    if (pres & (1 << 5)) and not _skip_bits(br, 16):
        return None
    # 6: player_count
    if pres & (1 << 6):
        player_count = br.read(16)
        if player_count is None:
            return None

    # 7: network_game_players (16 slots)
    if pres & (1 << 7):
        slot_mask = br.read(16) if hf == 1 else 0xFFFF
        if slot_mask is None:
            return None
        for slot in range(16):
            if not ((slot_mask >> slot) & 1):
                continue
            p_pres = br.read(7) if hf == 1 else 0x7F
            if p_pres is None:
                return None
            entry: dict = {"slot": slot}
            if p_pres & (1 << 0):
                pname = _read_wide_str(br, 4)
                if pname is None:
                    return None
                entry["name"] = pname
            if p_pres & (1 << 1):
                val = br.read(16)
                if val is None:
                    return None
                entry["meta_18"] = val
            if p_pres & (1 << 2):
                val = br.read(16)
                if val is None:
                    return None
                entry["meta_1a"] = val
            if p_pres & (1 << 3):
                val = br.read(8)
                if val is None:
                    return None
                entry["machine_index"] = val
            if p_pres & (1 << 4):
                val = br.read(8)
                if val is None:
                    return None
                entry["controller_index"] = val
            if p_pres & (1 << 5):
                val = br.read(8)
                if val is None:
                    return None
                entry["team"] = val
            if p_pres & (1 << 6):
                val = br.read(8)
                if val is None:
                    return None
                entry["player_list_index"] = val
            players.append(entry)

    # 8..10: trailing integer_large fields (optional if truncated)
    for bit_idx in (8, 9, 10):
        if pres & (1 << bit_idx):
            br.read(32)

    return {
        "server_name": server_name,
        "map_name": map_name,
        "variant_name": variant_name,
        "max_players": max_players,
        "player_count": player_count,
        "players": players,
    }


def _read_int32_array(
    br: BitReader,
    hf: int,
    count: int,
    baseline: list[int],
) -> list[int] | None:
    if len(baseline) < count:
        baseline.extend([0] * (count - len(baseline)))
    if hf == 0:
        vals = []
        for _ in range(count):
            v = br.read(32)
            if v is None:
                return None
            vals.append(v)
        baseline[:count] = vals
        return list(baseline)
    mask = br.read(count)
    if mask is None:
        return None
    for i in range(count):
        if (mask >> i) & 1:
            v = br.read(32)
            if v is None:
                return None
            baseline[i] = v
    return list(baseline)


def _decode_scoreboard(
    br: BitReader,
    hf: int,
    mtype: int,
    score_state: dict,
) -> tuple[str, dict] | None:
    state = score_state.setdefault(mtype, {})
    if mtype == 0x10:
        # Slayer: 2-bit presence mask, two 16-slot int32 arrays
        pres = br.read(2) if hf == 1 else 0b11
        if pres is None:
            return None
        arr0 = state.setdefault("scores_0", [0] * 16)
        arr1 = state.setdefault("scores_1", [0] * 16)
        if pres & (1 << 0):
            res = _read_int32_array(br, hf, 16, arr0)
            if res is None:
                return None
        if pres & (1 << 1):
            res = _read_int32_array(br, hf, 16, arr1)
            if res is None:
                return None
        return ("scoreboard", {
            "mtype": mtype,
            "mode": "Slayer",
            "scores_0": list(arr0),
            "scores_1": list(arr1),
        })

    if mtype == 0x11:
        # CTF: 32-bit header field, 2-bit presence mask, 2-slot int32 array, 8-bit integer_small
        header_val = br.read(32)
        if header_val is None:
            return None
        state["header"] = header_val
        pres = br.read(2) if hf == 1 else 0b11
        if pres is None:
            return None
        scores = state.setdefault("scores", [0, 0])
        if pres & (1 << 0):
            res = _read_int32_array(br, hf, 2, scores)
            if res is None:
                return None
        if pres & (1 << 1):
            st = br.read(8)
            if st is None:
                return None
            state["state"] = st
        return ("scoreboard", {
            "mtype": mtype,
            "mode": "CTF",
            "header": state.get("header", 0),
            "scores": list(scores),
            "state": state.get("state", 0),
        })

    if mtype == 0x12:
        # Oddball: 3-bit presence mask, three 16-slot int32 arrays
        pres = br.read(3) if hf == 1 else 0b111
        if pres is None:
            return None
        arrs = [state.setdefault(f"scores_{i}", [0] * 16) for i in range(3)]
        for i in range(3):
            if pres & (1 << i):
                res = _read_int32_array(br, hf, 16, arrs[i])
                if res is None:
                    return None
        return ("scoreboard", {
            "mtype": mtype,
            "mode": "Oddball",
            "scores_0": list(arrs[0]),
            "scores_1": list(arrs[1]),
            "scores_2": list(arrs[2]),
        })

    if mtype == 0x13:
        # King of the Hill: 2-bit presence mask, one 16-slot int32 array + 32-bit integer_large
        pres = br.read(2) if hf == 1 else 0b11
        if pres is None:
            return None
        scores = state.setdefault("scores", [0] * 16)
        if pres & (1 << 0):
            res = _read_int32_array(br, hf, 16, scores)
            if res is None:
                return None
        if pres & (1 << 1):
            val = br.read(32)
            if val is None:
                return None
            state["hill_state"] = val
        return ("scoreboard", {
            "mtype": mtype,
            "mode": "King",
            "scores": list(scores),
            "hill_state": state.get("hill_state", 0),
        })

    if mtype == 0x14:
        # Race: 5-bit presence mask, three 16-slot int32 arrays + two 32-bit integer_large fields
        pres = br.read(5) if hf == 1 else 0b11111
        if pres is None:
            return None
        arrs = [state.setdefault(f"scores_{i}", [0] * 16) for i in range(3)]
        for i in range(3):
            if pres & (1 << i):
                res = _read_int32_array(br, hf, 16, arrs[i])
                if res is None:
                    return None
        if pres & (1 << 3):
            val = br.read(32)
            if val is None:
                return None
            state["field_3"] = val
        if pres & (1 << 4):
            val = br.read(32)
            if val is None:
                return None
            state["field_4"] = val
        return ("scoreboard", {
            "mtype": mtype,
            "mode": "Race",
            "scores_0": list(arrs[0]),
            "scores_1": list(arrs[1]),
            "scores_2": list(arrs[2]),
            "field_3": state.get("field_3", 0),
            "field_4": state.get("field_4", 0),
        })

    return None


def decode_world_packet(
    body: bytes,
    player_baselines: dict[int, tuple[float, float, float]],
    obj_baselines: dict[int, tuple[float, float, float]],
    score_state: dict | None = None,
) -> tuple[str, dict] | None:
    """Decode key server-to-client world-state messages (0x23, 0x08, 0x10-0x14, 0x27-0x2a, 0x0f, 0x21, 0x05)."""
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

    # 0x27: remote player position
    if mtype == 0x27:
        pres = br.read(1) if hf == 1 else 1
        pidx = br.read(5)
        _uid = br.read(6)
        _seq = br.read(4)
        if pres is None or pidx is None or _seq is None:
            return None
        if pres & 1:
            xyz = _read_locality_pos(br, hf, player_baselines, pidx)
            if xyz is not None:
                return ("remote_pos", {"mtype": mtype, "player_index": pidx, "xyz": xyz})
        return None

    # 0x28: vehicle position & velocity update
    if mtype == 0x28:
        pres = br.read(6) if hf == 1 else ((1 << 6) - 1)
        pidx = br.read(5)
        _uid = br.read(6)
        _seq = br.read(4)
        if pres is None or pidx is None or _seq is None:
            return None
        obj_idx: int | None = None
        if pres & 1:
            obj_idx = br.read(9)
            if obj_idx is None:
                return None
        if pres & 2:
            xyz = _read_locality_pos(br, hf, player_baselines, pidx)
            if xyz is not None:
                return ("vehicle_pos", {"player_index": pidx, "object_index": obj_idx, "xyz": xyz})
        return None

    # 0x29 / 0x2a: remote player action + position (0x2a adds vehicle object_index)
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
        if mtype == 0x29:
            if (pres >> 7) & 1:
                xyz = _read_locality_pos(br, hf, player_baselines, pidx)
                if xyz is not None:
                    return ("remote_pos", {"mtype": mtype, "player_index": pidx, "xyz": xyz})
        else:
            veh_obj: int | None = None
            if (pres >> 7) & 1:
                veh_obj = br.read(9)
                if veh_obj is None:
                    return None
            if (pres >> 8) & 1:
                xyz = _read_locality_pos(br, hf, player_baselines, pidx)
                if xyz is not None:
                    return ("remote_pos", {"player_index": pidx, "xyz": xyz, "vehicle_obj": veh_obj})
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

    # 0x36: MOTD (Message of the Day)
    if mtype == 0x36:
        if hf == 1:
            pres = br.read(1)
            if not pres:
                return None
        text = _read_ascii_str(br, 8)
        if text is None:
            return None
        return ("motd", {"text": text})

    # 0x38: RCON command response
    if mtype == 0x38:
        if hf == 1:
            pres = br.read(1)
            if not pres:
                return None
        text = _read_ascii_str(br, 7)
        if text is None:
            return None
        return ("rcon_response", {"text": text})

    # 0x10-0x14: game-engine scoreboard updates
    if mtype in (0x10, 0x11, 0x12, 0x13, 0x14):
        return _decode_scoreboard(br, hf, mtype, score_state if score_state is not None else {})

    # 0x21: initial server info & player roster
    if mtype == 0x21:
        roster_info = _decode_roster_21(br, hf)
        if roster_info is not None:
            return ("roster", roster_info)
        return None

    # 0x07: player lifecycle/event message
    if mtype == 0x07:
        pres = br.read(4) if hf == 1 else 0b1111
        if pres is None:
            return None
        subtype = br.read(8) if (pres & (1 << 0)) else None
        arg1 = br.read(32) if (pres & (1 << 1)) else None
        pidx = br.read(5) if (pres & (1 << 2)) else None
        arg2 = br.read(32) if (pres & (1 << 3)) else None
        if (
            ((pres & (1 << 0)) and subtype is None)
            or ((pres & (1 << 1)) and arg1 is None)
            or ((pres & (1 << 2)) and pidx is None)
            or ((pres & (1 << 3)) and arg2 is None)
        ):
            return None
        return ("event_07", {
            "subtype": subtype,
            "arg1": arg1,
            "player_index": pidx,
            "arg2": arg2,
        })

    # 0x09: object boolean event
    if mtype == 0x09:
        pres = br.read(2) if hf == 1 else 0b11
        if pres is None:
            return None
        oid = br.read(9) if (pres & (1 << 0)) else None
        flag = br.read(1) if (pres & (1 << 1)) else None
        if (
            ((pres & (1 << 0)) and oid is None)
            or ((pres & (1 << 1)) and flag is None)
        ):
            return None
        return ("event_09", {
            "object_index": oid,
            "flag": flag,
        })

    # 0x0a: player/damage HUD event
    if mtype == 0x0A:
        pres = br.read(6) if hf == 1 else 0b111111
        if pres is None:
            return None
        pidx = br.read(5) if (pres & (1 << 0)) else None
        event_id = br.read(32) if (pres & (1 << 1)) else None
        obj1 = br.read(9) if (pres & (1 << 2)) else None
        u16_a = br.read(16) if (pres & (1 << 3)) else None
        u16_b = br.read(16) if (pres & (1 << 4)) else None
        obj2 = br.read(9) if (pres & (1 << 5)) else None
        if (
            ((pres & (1 << 0)) and pidx is None)
            or ((pres & (1 << 1)) and event_id is None)
            or ((pres & (1 << 2)) and obj1 is None)
            or ((pres & (1 << 3)) and u16_a is None)
            or ((pres & (1 << 4)) and u16_b is None)
            or ((pres & (1 << 5)) and obj2 is None)
        ):
            return None
        return ("event_0a", {
            "player_index": pidx,
            "event_id": event_id,
            "obj1": obj1,
            "u16_a": u16_a,
            "u16_b": u16_b,
            "obj2": obj2,
        })

    # 0x15: per-player scoreboard / stats update
    if mtype == 0x15:
        pres = br.read(17) if hf == 1 else ((1 << 17) - 1)
        if pres is None:
            return None
        pidx = br.read(5) if hf == 1 else None
        if hf == 1 and pidx is None:
            return None
        stats: list[int | None] = []
        for i in range(14):
            if pres & (1 << i):
                val = br.read(16)
                if val is None:
                    return None
                stats.append(val)
            else:
                stats.append(None)
        u32: int | None = None
        if pres & (1 << 14):
            u32 = br.read(32)
            if u32 is None:
                return None
        flag: bool | None = None
        if pres & (1 << 15):
            raw_flag = br.read(1)
            if raw_flag is None:
                return None
            flag = bool(raw_flag)
        f32: float | None = None
        if pres & (1 << 16):
            raw_f = br.read(32)
            if raw_f is None:
                return None
            f32 = struct.unpack("<f", struct.pack("<I", raw_f))[0]
        return ("player_stats", {
            "player_index": pidx,
            "stats": stats,
            "u32": u32,
            "flag": flag,
            "f32": f32,
        })

    # 0x16: game-engine state transition (1=GAME_OVER, 2=PGCR, 3=POST_PGCR)
    if mtype == 0x16:
        if hf == 1:
            pres = br.read(1)
            if not pres:
                return None
        state = br.read(32)
        if state is None:
            return None
        return ("game_state", {"state": state})

    # 0x17: map reset trigger (sv_map_reset)
    if mtype == 0x17:
        if hf == 1:
            pres = br.read(1)
            if not pres:
                return None
        flag = br.read(1)
        if flag is None:
            return None
        return ("map_reset", {"flag": flag})

    # 0x19: multiplayer sound event
    if mtype == 0x19:
        if hf == 1:
            pres = br.read(1)
            if not pres:
                return None
        sound_id = br.read(32)
        if sound_id is None:
            return None
        return ("mp_sound", {"sound_id": sound_id})

    # 0x18: multiplayer kill / death / betrayal / HUD event
    if mtype == 0x18:
        pres = br.read(3) if hf == 1 else 0b111
        if pres is None:
            return None
        pidx = br.read(5) if (pres & (1 << 0)) else None
        event_id = br.read(32) if (pres & (1 << 1)) else None
        target_handle = br.read(32) if (pres & (1 << 2)) else None
        if (
            ((pres & (1 << 0)) and pidx is None)
            or ((pres & (1 << 1)) and event_id is None)
            or ((pres & (1 << 2)) and target_handle is None)
        ):
            return None
        event_name = format_event_18(event_id) if event_id is not None else "None"
        return ("hud_event", {
            "player_index": pidx,
            "event_id": event_id,
            "event_name": event_name,
            "target_handle": target_handle,
        })

    # 0x35: batch player ping sync (max_count = 16)
    if mtype == 0x35:
        count_m1 = br.read(4)
        if count_m1 is None:
            return None
        entries: list[dict] = []
        for _ in range(count_m1 + 1):
            pres = br.read(2) if hf == 1 else 0b11
            if pres is None:
                return None
            slot = br.read(8) if (pres & 1) else None
            ping = br.read(32) if (pres & 2) else None
            if ((pres & 1) and slot is None) or ((pres & 2) and ping is None):
                return None
            entries.append({"slot": slot, "ping": ping})
        return ("pings", entries)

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

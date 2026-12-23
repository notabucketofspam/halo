#!/usr/bin/env python3
"""Local UDP test client for Halo CE (GT2 + DH + TEA + Join + 0x0d Input)."""

import argparse
import math
from pathlib import Path
import random
import socket
import struct
import time

from halo_net.crypto import (
    decrypt_and_verify,
    dh_derive_tea_key,
    dh_generate_keypair,
    encrypt_game_body,
    gt2_challenge_transform,
    make_challenge,
)
from halo_net.gt2 import (
    GT2_MAGIC,
    build_gt2_ack,
    build_gt2_reliable,
    pack_game_frame,
    parse_gt2_header,
    serial_is_newer,
    unpack_shifted_subpacket,
)
from halo_net.maps import compute_map_checksum
from halo_net.packets import (
    DEFAULT_CDKEY_HASH,
    HALO_CE_BUILD_VERSION,
    THROTTLE_FWD,
    build_chat_0f,
    build_client_loaded_1a,
    build_client_update_0d,
    build_join_request_0e,
    build_map_precached_15,
    build_rcon_37,
    format_reject_reason,
    parse_machine_rejected,
)
from halo_net.world import decode_world_packet, format_event_18


def cmd_query(host: str, port: int, timeout: float) -> None:
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        sock.settimeout(timeout)
        sock.sendto(b"\\status\\", (host, port))
        data, addr = sock.recvfrom(65535)
        print(f"Reply from {addr[0]}:{addr[1]} ({len(data)} bytes):")
        print(data.decode("latin-1", errors="replace"))


def _format_score_entries(scores: list[int], roster: dict[int, dict]) -> str:
    parts = []
    for idx, val in enumerate(scores):
        if val != 0 or idx in roster:
            label = roster.get(idx, {}).get("name", f"#{idx}")
            parts.append(f"{label}={val}")
    return ", ".join(parts) if parts else "(empty)"


_CHAT_CHANNELS = {
    0: "ALL",
    1: "TEAM",
    2: "VEH",
    3: "SERVER",
    4: "HUD",
}

_ACTION_NAMES = {
    5: "use_device",
    6: "swap_weapon",
    7: "pickup",
    8: "enter_vehicle",
    9: "enter_vehicle",
    11: "flip_vehicle",
}

_HUD_EVENT_NAMES = {
    0x08: "KILL",
    0x0D: "BETRAYAL",
}


def _resolve_player_name(index_or_handle: int | None, roster: dict[int, dict]) -> str:
    if index_or_handle is None:
        return "None"
    if index_or_handle == 0xFFFFFFFF:
        return "-"
    slot = index_or_handle & 0xFFFF
    if slot in roster and roster[slot].get("name"):
        return roster[slot]["name"]
    if index_or_handle in roster and roster[index_or_handle].get("name"):
        return roster[index_or_handle]["name"]
    return f"#{slot}" if index_or_handle <= 0xFFFF else f"0x{slot:04x} (0x{index_or_handle:08x})"


def _handle_world_packet(
    body: bytes,
    player_baselines: dict[int, tuple[float, float, float]],
    obj_baselines: dict[int, tuple[float, float, float]],
    my_pos: list[float | None],
    remote_players: dict[int, tuple[float, float, float]],
    biped_to_player: dict[int, int],
    roster: dict[int, dict],
    score_state: dict,
) -> tuple[str, dict] | None:
    decoded = decode_world_packet(body, player_baselines, obj_baselines, score_state)
    if decoded is None:
        return None
    kind, info = decoded
    if kind == "local_pos":
        x, y, z = info["xyz"]
        if x is not None:
            my_pos[0] = x
        if y is not None:
            my_pos[1] = y
        if z is not None:
            my_pos[2] = z
        print(f"[pos] seq={info['seq']:2d} uid={info['uid']:2d} xyz=({x}, {y}, {z})")
    elif kind == "player_spawn":
        pidx = info["player_index"]
        oid = info["biped_object_index"]
        biped_to_player[oid] = pidx
        print(f"[spawn 0x08] player={pidx} biped_oid={oid}")
    elif kind == "remote_pos":
        pidx = info["player_index"]
        xyz = info["xyz"]
        remote_players[pidx] = xyz
        print(
            f"[remote 0x{info['mtype']:02x}] player={pidx} "
            f"xyz=({xyz[0]:.2f}, {xyz[1]:.2f}, {xyz[2]:.2f})"
        )
    elif kind == "obj_pos":
        oid = info["object_index"]
        xyz = info["xyz"]
        if oid in biped_to_player:
            remote_players[biped_to_player[oid]] = xyz
        print(f"[obj 0x05] id={oid:3d} xyz=({xyz[0]:.2f}, {xyz[1]:.2f}, {xyz[2]:.2f})")
    elif kind == "roster":
        if info.get("variant_name"):
            score_state["_variant_name"] = info["variant_name"]
        for p in info["players"]:
            slot = p["slot"]
            existing = roster.get(slot, {})
            existing.update(
                {
                    k: p[k]
                    for k in ("name", "team", "machine_index")
                    if k in p
                }
            )
            if existing.get("name"):
                roster[slot] = existing
            elif slot in roster:
                del roster[slot]
        players_str = ", ".join(
            f"[{s}] {d.get('name', '?')} (t={d.get('team', '?')}, m={d.get('machine_index', '?')})"
            for s, d in sorted(roster.items())
        )
        print(
            f"[roster 0x21] server={info['server_name']!r} map={info['map_name']!r} "
            f"variant={info['variant_name']!r} players({info['player_count']}/{info['max_players']}): "
            f"{players_str or '(none)'}"
        )
    elif kind == "chat":
        sender = info["sender"]
        sender_name = roster.get(sender, {}).get("name", f"#{sender}")
        ch_label = _CHAT_CHANNELS.get(info["channel"], f"ch={info['channel']}")
        print(f"[chat {ch_label}] {sender_name}: {info['text']}")
    elif kind == "motd":
        print(f"[motd] {info['text']}")
    elif kind == "rcon_response":
        print(f"[rcon] {info['text']}")
    elif kind == "scoreboard":
        mode = info["mode"]
        if mode == "CTF":
            red, blue = info["scores"][0], info["scores"][1]
            print(f"[score CTF] red={red} blue={blue} state={info['state']} hdr={info['header']}")
        elif mode == "Slayer":
            s0 = _format_score_entries(info["scores_0"], roster)
            s1 = _format_score_entries(info["scores_1"], roster)
            print(f"[score Slayer] [{s0}] | [{s1}]")
        elif mode == "Oddball":
            s0 = _format_score_entries(info["scores_0"], roster)
            print(f"[score Oddball] [{s0}]")
        elif mode == "King":
            s0 = _format_score_entries(info["scores"], roster)
            print(f"[score King] [{s0}] hill={info['hill_state']}")
        elif mode == "Race":
            s0 = _format_score_entries(info["scores_0"], roster)
            print(f"[score Race] [{s0}] f3={info['field_3']} f4={info['field_4']}")
    elif kind == "player_stats":
        pidx = info["player_index"]
        label = roster.get(pidx, {}).get("name", f"#{pidx}") if pidx is not None else "None"
        print(
            f"[stats 0x15] player={label} stats={info['stats']} "
            f"u32={info['u32']} flag={info['flag']} f32={info['f32']}"
        )
    elif kind == "pings":
        parts = []
        for entry in info:
            slot = entry["slot"]
            label = roster.get(slot, {}).get("name", f"#{slot}") if slot is not None else "None"
            parts.append(f"{label}={entry['ping']}ms")
        print(f"[pings 0x35] {', '.join(parts) if parts else '(empty)'}")
    elif kind == "event_07":
        pidx = info["player_index"]
        label = roster.get(pidx, {}).get("name", f"#{pidx}") if pidx is not None else "None"
        print(
            f"[player_add 0x07] slot={info['subtype']} datum={info['arg1']} "
            f"player={label} info={info['arg2']}"
        )
    elif kind == "event_09":
        action = "vehicle_exit" if info["flag"] else "vehicle_enter"
        print(f"[{action} 0x09] oid={info['object_index']} is_exiting={info['flag']}")
    elif kind == "event_0a":
        pidx = info["player_index"]
        label = roster.get(pidx, {}).get("name", f"#{pidx}") if pidx is not None else "None"
        act_id = info["u16_a"]
        act_label = _ACTION_NAMES.get(act_id, f"action_{act_id}") if act_id is not None else "None"
        print(
            f"[action 0x0a] player={label} action={act_label} ({act_id}) "
            f"id={info['event_id']} obj1={info['obj1']} sub={info['u16_b']} obj2={info['obj2']}"
        )
    elif kind == "hud_event":
        label = _resolve_player_name(info["player_index"], roster)
        event_id = info["event_id"]
        variant_name = score_state.get("_variant_name")
        ev_label = (
            format_event_18(event_id, gametype=variant_name)
            if event_id is not None
            else "None"
        )
        target = info["target_handle"]
        if target is None or target == 0xFFFFFFFF:
            target_str = "-"
        else:
            target_str = _resolve_player_name(target, roster)
        print(f"[hud 0x18] {ev_label} player={label} target={target_str}")
    elif kind == "game_state":
        print(f"[game_state] state={info['state']}")
    elif kind == "map_reset":
        print(f"[map_reset] flag={info['flag']}")
        score_state.clear()
        player_baselines.clear()
        obj_baselines.clear()
        my_pos[:] = [None, None, None]
        remote_players.clear()
        biped_to_player.clear()
    elif kind == "mp_sound":
        print(f"[mp_sound] sound_id={info['sound_id']}")
    return decoded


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
    track: bool,
    machine_index: int,
    flags: int | None,
    say: str | None,
    maps_dir: str,
    rcon_pass: str = "",
    rcon_cmd: str | None = None,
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
                if crc_ok:
                    reason_code = parse_machine_rejected(body)
                    if reason_code is not None:
                        reason = format_reject_reason(reason_code, in_join_phase=True)
                        print(f"[rejected] code=0x{reason_code:02x} ({reason})")
                        return
                chal = sub[3:20].split(b"\x00", 1)[0].decode("ascii", errors="replace")
                map_name = sub[20:-1].split(b"\x00", 1)[0].decode("ascii", errors="replace")
                machine_index, _u2 = struct.unpack(">II", sub[12:20])
                print(f"[<-] Game 0x04 (crc_ok={crc_ok}): machine_index={machine_index}, challenge='{chal}', map='{map_name}'")
                break

        # 3. Send 0x0e Join Request + 0x15 Map Precached
        map_path = Path(maps_dir) / f"{map_name}.map"
        map_checksum = compute_map_checksum(map_path)
        print(f"[i] Computed checksum for '{map_path}': 0x{map_checksum:08X}")
        join_body = pack_game_frame(
            build_join_request_0e(
                chal,
                player_name=player_name,
                password=password,
                cdkey_hash_hex=cdkey_hash,
                machine_index=machine_index,
                map_checksum=map_checksum,
            )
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
        in_pgcr = False
        current_map_name = map_name
        update_id = 0
        updates_sent = 0
        start_ingame = 0.0
        next_update_at = 0.0
        deadline = time.monotonic() + hold
        sock.settimeout(0.02)

        player_baselines: dict[int, tuple[float, float, float]] = {}
        obj_baselines: dict[int, tuple[float, float, float]] = {}
        my_pos: list[float | None] = [None, None, None]
        remote_players: dict[int, tuple[float, float, float]] = {}
        biped_to_player: dict[int, int] = {}
        roster: dict[int, dict] = {}
        score_state: dict = {}
        unr_counts: dict[int, int] = {}

        def _process_decoded(decoded: tuple[str, dict] | None) -> None:
            nonlocal in_pgcr, current_map_name, next_serial, next_update_at, sent_loaded
            if decoded is None:
                return
            kind, info = decoded
            if kind == "game_state":
                if info["state"] in (1, 2, 3):
                    in_pgcr = True
            elif kind == "roster":
                new_map = info.get("map_name") or current_map_name
                map_changed = bool(info.get("map_name") and info["map_name"] != current_map_name)
                if in_pgcr or map_changed:
                    print(f"[map_rotate] new map={new_map}")
                    score_state.clear()
                    roster.clear()
                    player_baselines.clear()
                    obj_baselines.clear()
                    my_pos[:] = [None, None, None]
                    remote_players.clear()
                    biped_to_player.clear()
                    for p in info["players"]:
                        slot = p["slot"]
                        entry = {k: p[k] for k in ("name", "team", "machine_index") if k in p}
                        if entry.get("name"):
                            roster[slot] = entry
                    if info.get("variant_name"):
                        score_state["_variant_name"] = info["variant_name"]
                    current_map_name = new_map
                    precache_body = pack_game_frame(build_map_precached_15(new_map))
                    sock.sendto(
                        build_gt2_reliable(0x00, next_serial, next_expected, encrypt_game_body(precache_body, tea_key)),
                        (host, port),
                    )
                    print(f"[->] Game 0x15 Map Precached sent (serial={next_serial}, map='{new_map}')")
                    next_serial = (next_serial + 1) & 0xFFFF
                    if sent_loaded:
                        loaded_body = pack_game_frame(build_client_loaded_1a())
                        sock.sendto(
                            build_gt2_reliable(0x00, next_serial, next_expected, encrypt_game_body(loaded_body, tea_key)),
                            (host, port),
                        )
                        print(f"[->] Game 0x1a Client Loaded sent (serial={next_serial})")
                        next_serial = (next_serial + 1) & 0xFFFF
                    in_pgcr = False
                    next_update_at = time.monotonic() + tick_interval

        while time.monotonic() < deadline:
            now = time.monotonic()
            if sent_loaded and not in_pgcr and now >= next_update_at:
                update_id = (update_id + 1) & 0x3F
                elapsed = now - start_ingame

                yaw: float | None = None
                pitch: float | None = None
                ctrl_flags: int | None = flags
                throttle: int | None = None

                if track and all(c is not None for c in my_pos) and remote_players:
                    mx, my, mz = my_pos[0], my_pos[1], my_pos[2]  # type: ignore[assignment]
                    # Pick the closest remote player that isn't ourselves (> 0.5 units away)
                    candidates = [
                        (math.hypot(tx - mx, ty - my), (tx, ty, tz))
                        for tx, ty, tz in remote_players.values()
                        if math.hypot(tx - mx, ty - my) > 0.5
                    ]
                    if candidates:
                        _, (tx, ty, tz) = min(candidates, key=lambda item: item[0])
                        dx, dy, dz = tx - mx, ty - my, tz - mz
                        yaw = math.atan2(dy, dx) % (2.0 * math.pi)
                        pitch = max(-1.4, min(1.4, math.atan2(dz, math.hypot(dx, dy))))
                elif demo:
                    yaw = (elapsed * 1.2) % (2.0 * math.pi)
                    pitch = 0.35 * math.sin(elapsed * 2.5)
                    # Pulse crouch/jump/fire bits periodically during demo
                    demo_flags = 0x0002 if (int(elapsed * 2) % 4 == 0) else 0x0000
                    ctrl_flags = demo_flags if flags is None else flags
                    throttle = THROTTLE_FWD

                upd_body = build_client_update_0d(
                    update_id=update_id,
                    control_flags=ctrl_flags,
                    yaw=yaw,
                    pitch=pitch,
                    digital_throttle=throttle,
                )

                sock.sendto(
                    build_gt2_reliable(0x00, next_serial, next_expected, encrypt_game_body(upd_body, tea_key)),
                    (host, port),
                )
                next_serial = (next_serial + 1) & 0xFFFF
                updates_sent += 1
                next_update_at = now + tick_interval
                if updates_sent % 30 == 0:
                    summary = ", ".join(f"0x{k:02x}:{v}" for k, v in sorted(unr_counts.items()))
                    print(
                        f"[->] Sent {updates_sent} 0x0d updates | "
                        f"UNR: {{{summary}}} | my_pos={my_pos} | remotes={remote_players}"
                    )

            try:
                data, _ = sock.recvfrom(65535)
            except socket.timeout:
                continue

            pkt = parse_gt2_header(data)
            if pkt.get("raw"):
                body, crc_ok = decrypt_and_verify(pkt["payload"], tea_key)
                if crc_ok:
                    if len(body) >= 3:
                        mtype = (int.from_bytes(body[:3], "little") >> 13) & 0x3F
                        unr_counts[mtype] = unr_counts.get(mtype, 0) + 1
                    decoded = _handle_world_packet(
                        body, player_baselines, obj_baselines, my_pos, remote_players, biped_to_player, roster, score_state
                    )
                    _process_decoded(decoded)
                else:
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
                if crc_ok:
                    reason_code = parse_machine_rejected(body)
                    if reason_code is not None:
                        reason = format_reject_reason(reason_code, in_join_phase=not sent_loaded)
                        if sent_loaded:
                            print(f"[kicked/banned] code=0x{reason_code:02x} ({reason})")
                        else:
                            print(f"[rejected] code=0x{reason_code:02x} ({reason})")
                        return
                    decoded = _handle_world_packet(
                        body, player_baselines, obj_baselines, my_pos, remote_players, biped_to_player, roster, score_state
                    )
                    _process_decoded(decoded)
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

                    if rcon_cmd is not None:
                        rcon_pkt = build_rcon_37(rcon_pass, rcon_cmd)
                        sock.sendto(
                            build_gt2_reliable(0x00, next_serial, next_expected, encrypt_game_body(rcon_pkt, tea_key)),
                            (host, port),
                        )
                        print(f"[->] Game 0x37 RCON sent (serial={next_serial}): {rcon_cmd!r}")
                        next_serial = (next_serial + 1) & 0xFFFF

                    if say is not None:
                        chat_pkt = build_chat_0f(say, channel=0)
                        sock.sendto(
                            build_gt2_reliable(0x00, next_serial, next_expected, encrypt_game_body(chat_pkt, tea_key)),
                            (host, port),
                        )
                        print(f"[->] Game 0x0f chat sent (serial={next_serial}): {say!r}")
                        next_serial = (next_serial + 1) & 0xFFFF

                    sent_loaded = True
                    start_ingame = time.monotonic()
                    next_update_at = start_ingame + tick_interval
            else:
                print(f"[<-] GT2 ctrl 0x{mtype:02x}: {pkt['payload'].hex()}")

        print(f"[i] Held connection for {hold:.1f}s ({updates_sent} 0x0d updates sent)")
        sock.sendto(build_gt2_reliable(0x06, next_serial, next_expected), (host, port))
        print("[->] 0x06 Connect Close sent")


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
    parser.add_argument("--track", action="store_true", help="Aim yaw/pitch toward the first detected remote player")
    parser.add_argument("--machine-index", type=int, default=0)
    parser.add_argument("--flags", type=lambda s: int(s, 0), default=None, help="15-bit control_flags mask (e.g. 0x0002)")
    parser.add_argument("--say", default=None, help="Optional in-game chat message (0x0f) to send after joining")
    parser.add_argument("--rcon-pass", default="", help="RCON password for --rcon-cmd")
    parser.add_argument("--rcon-cmd", default=None, help="Optional RCON command (0x37) to send after joining")
    parser.add_argument("--maps-dir", default="maps", help="Directory containing .map files for checksum computation")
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
            args.track,
            args.machine_index,
            args.flags,
            args.say,
            args.maps_dir,
            args.rcon_pass,
            args.rcon_cmd,
        )


if __name__ == "__main__":
    main()

"""GameSpy QR2 direct UDP server query module for Halo CE."""

from __future__ import annotations

import os
import socket
import time

QR2_MAGIC = b"\xfe\xfd"
QR2_PACKET_QUERY = 0x00


def _read_cstr(buf: bytes, offset: int) -> tuple[str, int]:
    """Read a null-terminated string from buf starting at offset."""
    if offset >= len(buf):
        return "", len(buf)
    end = buf.find(b"\x00", offset)
    if end == -1:
        return buf[offset:].decode("latin-1", errors="replace"), len(buf)
    return buf[offset:end].decode("latin-1", errors="replace"), end + 1


def _parse_section(buf: bytes, offset: int) -> tuple[list[dict[str, str]], int]:
    """Parse a QR2 player or team section: count byte, key names, then rows."""
    if offset >= len(buf):
        return [], offset
    count = buf[offset]
    offset += 1

    keys: list[str] = []
    while offset < len(buf):
        key, offset = _read_cstr(buf, offset)
        if not key:
            break
        keys.append(key)

    entries: list[dict[str, str]] = []
    if not keys:
        return entries, offset

    for _ in range(count):
        if offset >= len(buf):
            break
        row: dict[str, str] = {}
        for key in keys:
            val, offset = _read_cstr(buf, offset)
            row[key] = val
        entries.append(row)

    return entries, offset


def parse_qr2_response(data: bytes, nonce: bytes) -> dict:
    """Validate and parse a raw QR2 PACKET_QUERY (0x00) response."""
    expected_prefix = b"\x00" + nonce
    if len(data) < len(expected_prefix) or data[: len(expected_prefix)] != expected_prefix:
        raise ValueError(
            f"Invalid QR2 response header: expected {expected_prefix.hex()}, "
            f"got {data[: len(expected_prefix)].hex()}"
        )

    offset = len(expected_prefix)
    server: dict[str, str] = {}
    while offset < len(data):
        key, offset = _read_cstr(data, offset)
        if not key:
            break
        val, offset = _read_cstr(data, offset)
        server[key] = val

    players, offset = _parse_section(data, offset)
    teams, offset = _parse_section(data, offset)

    return {"server": server, "players": players, "teams": teams}


def query_server(host: str, port: int = 2302, timeout: float = 2.0) -> dict:
    """Send a 10-byte QR2 direct query over UDP and return parsed server info."""
    nonce = os.urandom(4)
    packet = QR2_MAGIC + bytes([QR2_PACKET_QUERY]) + nonce + b"\xff\xff\xff"

    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        sock.settimeout(timeout)
        t0 = time.perf_counter()
        sock.sendto(packet, (host, port))
        data, _ = sock.recvfrom(65535)
        ping_ms = (time.perf_counter() - t0) * 1000.0

    result = parse_qr2_response(data, nonce)
    result["ping_ms"] = round(ping_ms, 2)
    return result


def format_query_result(info: dict) -> str:
    """Format a query_server() dict for clean terminal output."""
    server = info.get("server", {})
    players = info.get("players", [])
    teams = info.get("teams", [])
    ping_ms = info.get("ping_ms")

    hostname = server.get("hostname", "Unknown")
    mapname = server.get("mapname", "?")
    gametype = server.get("gametype", "?")
    variant = server.get("gamevariant", "")
    numplayers = server.get("numplayers", str(len(players)))
    maxplayers = server.get("maxplayers", "?")
    password = "Yes" if server.get("password") == "1" else "No"
    version = server.get("gamever", "?")
    dedicated = "Yes" if server.get("dedicated") == "1" else "No"

    mode_str = f"{gametype} ({variant})" if variant and variant != gametype else gametype
    lines = [
        f"Server:   {hostname}",
        f"Map:      {mapname}",
        f"Gametype: {mode_str}",
        f"Players:  {numplayers}/{maxplayers}",
        f"Password: {password}",
        f"Version:  {version}",
        f"Dedicated:{' ' + dedicated}",
    ]
    if ping_ms is not None:
        lines.append(f"Ping:     {ping_ms:.2f} ms")

    if players:
        lines.append("")
        lines.append(f"Players ({len(players)}):")
        for i, p in enumerate(players):
            name = p.get("player_", p.get("player", "?"))
            score = p.get("score_", p.get("score", "?"))
            ping = p.get("ping_", p.get("ping", "?"))
            team = p.get("team_", p.get("team", "?"))
            lines.append(f"  [{i}] {name:<18} score={score:<4} team={team} ping={ping}ms")

    if teams:
        lines.append("")
        lines.append(f"Teams ({len(teams)}):")
        for i, t in enumerate(teams):
            name = t.get("team_t", t.get("team_", f"Team {i}"))
            score = t.get("score_t", t.get("score_", "?"))
            lines.append(f"  [{i}] {name:<12} score={score}")

    return "\n".join(lines)

# 44 — Server Browser, Master Server & Direct UDP Query Protocol (`haloceded.exe`)

This document describes the GameSpy QR2 / `hosthpc.com` master server heartbeat, server list discovery (SB2), UDP packet demultiplexing, and direct server query protocol reverse-engineered from `haloceded.exe`.

> **Context:** See `docs/08_pregame_join_packets.md` for the Halo CE GT2 outer framing header and join request packet (`0x0e`) that follow server discovery.

---

## 1. Master Server Hostnames, Ports & Game Identifiers

Strings and constants embedded in `haloceded.exe`:

| Purpose | Address / Value | Protocol & Port | Source Location |
| --- | --- | --- | --- |
| Master server heartbeat (QR2) | `s1.master.hosthpc.com` (`0x0054d384`) | UDP `27900` (`0x6cfc`) | `FUN_0052cd60` (`qr2_init`) |
| Master server list (SB2) | `s1.ms01.hosthpc.com` (`0x0054d720`) | TCP `28910` (`0x70ee`) | `FUN_00535420` |
| NAT negotiation 1 | `natneg1.hosthpc.com` (`0x0054d344`) | — | `.rdata` |
| NAT negotiation 2 | `natneg2.hosthpc.com` (`0x0054d330`) | — | `.rdata` |
| Game name (QR2 / SB2) | `halom` (`0x00569e3c`) | — | `FUN_004fed60` (main) |
| GameSpy secret key | `e4Rd9J` (stack-constructed) | — | `FUN_004fed60` (`0x65`, `0x39645234`, `0x4a`) |
| Game UDP socket | Configured via `-port` (default `2302`) | UDP `2302` | `FUN_004fed60`, `FUN_00528060` |

### Secret Key Construction (`FUN_004fed60`)
The 6-byte GameSpy secret key is constructed on the stack rather than stored as a plaintext string in `.rdata`:
```c
local_34 = 0x65;        // 'e'
local_33 = 0x39645234;  // LE bytes: '4', 'R', 'd', '9'
local_2f = 0x4a;        // 'J', '\0'
// -> "e4Rd9J"
```
This key is used with `halom` for QR2 challenge-response authentication and SB2 master server list queries.

---

## 2. Packet Demultiplexing (`FUN_0052ca70`)

`FUN_0052ca70(qrec, buf, len, from_addr)` is the QR2 packet parser/dispatcher (equivalent to `qr2_parse_query`). It checks the leading bytes before falling back or returning:

1. **Custom / CD-key callback:** `buf[0] == ';'` (`0x3B`) → invokes callback at `qrec + 0xD4` (`param_1[0x35]`).
2. **Legacy GameSpy QR1 query:** `buf[0] == '\\'` (`0x5C`) → handled by `FUN_0052c930` and sent back via `sendto()`.
3. **GameSpy QR2 binary packet:** requires `len >= 7`, `buf[0] == 0xFE`, and `buf[1] == 0xFD`:
   - `buf[2]`: QR2 `packet_type`
   - `buf[3..6]`: 4-byte `instance_key` (echoed verbatim in response bytes `1..4`)
   - `buf[7..]`: payload (`len - 7` bytes)

### QR2 Packet Type Dispatch (`buf[2]`)

| Type | Name | Handler | Behavior |
| --- | --- | --- | --- |
| `0x00` | `PACKET_QUERY` | `FUN_0052c5e0` | Parses server/player/team key lists and responds with `0x00 <instance_key> <response>` |
| `0x01` | `PACKET_CHALLENGE` | `FUN_0052c230` | Master server challenge; computes and returns encrypted challenge response |
| `0x02` | `PACKET_ECHO` | inline | Echoes up to 32 bytes back with packet type `0x05` (`PACKET_ECHO_RESPONSE`) |
| `0x04` | `PACKET_ADDERROR` | `qrec[0x27]` | Validates 4-byte instance key, invokes `adderror_callback(errorcode, errmsg, userdata)` |
| `0x06` | `PACKET_CLIENT_MESSAGE` | `FUN_0052c980` | Validates 4-byte instance key, sends `0x07` (`PACKET_CLIENT_MESSAGE_ACK`) |

---

## 3. Direct Server Query Protocol (UDP `2302`)

### Request Format (`PACKET_QUERY` / `0x00`)

```text
Offset  Size  Value / Meaning
0x00    2     0xFE 0xFD                  (QR2 magic header)
0x02    1     0x00                       (PACKET_QUERY)
0x03    4     <instance_key>             (arbitrary 4-byte client nonce, echoed in response)
0x07    1     server_key_count           (0x00 = none, 0xFF = all, 1..254 = count of key ID bytes)
...     N     server_key_ids[N]          (omitted if count is 0x00 or 0xFF)
...     1     player_key_count           (0x00 = none, 0xFF = all, 1..254 = count)
...     M     player_key_ids[M]          (omitted if count is 0x00 or 0xFF)
...     1     team_key_count             (0x00 = none, 0xFF = all, 1..254 = count)
...     K     team_key_ids[K]            (omitted if count is 0x00 or 0xFF)
```

**Minimal "all info" query packet (10 bytes):**
```hex
FE FD 00 01 02 03 04 FF FF FF
```
(Requests all server keys, all player keys, and all team keys.)

### Response Format (`0x00`)

```text
Offset  Size  Value / Meaning
0x00    1     0x00                       (PACKET_QUERY response)
0x01    4     <instance_key>             (echoed from request)
0x05    ...   Null-terminated server key/value pairs, terminated by empty key ("\0")
...     ...   Player section (count byte + null-terminated key names + per-player rows)
...     ...   Team section (count byte + null-terminated key names + per-team rows)
```

---

## 4. QR2 Callbacks & Registered Keys

### Callback Registration (`FUN_005297b0` → `FUN_0052cd60`)

| Parameter | Role | Address |
| --- | --- | --- |
| `param_8` | `serverkey_callback` | `FUN_00529940` |
| `param_9` | `playerkey_callback` | `FUN_00529d00` |
| `param_10` | `teamkey_callback` | `0x00529e00` |
| `param_11` | `keylist_callback` | `0x00529e70` |
| `param_12` | `count_callback` | `0x00529f80` |
| `param_13` | `adderror_callback` | `0x00529fc0` |

### Custom Keys Registered in `FUN_00528060`

- `0x33` (`51`): `dedicated`
- `0x34` (`52`): `player_flags`
- `0x35` (`53`): `game_flags`
- `0x36` (`54`): `game_classic`

### Server Keys (`serverkey_callback`, `FUN_00529940`)

| Key ID | Name | Type | Notes |
| --- | --- | --- | --- |
| `0x01` (`1`) | `hostname` | string | Defaults to `"HALO SERVER"` |
| `0x03` (`3`) | `hostport` | string | Game port (from `FUN_0052a050`) |
| `0x05` (`5`) | `mapname` | string | Current map name (`server + 0x8c`) |
| `0x06` (`6`) | `gametype` | string | `CTF` (1), `Slayer` (2), `Oddball` (3), `King` (4), `Race` (5) |
| `0x07` (`7`) | `gamevariant` | string | Gametype variant name |
| `0x08` (`8`) | `numplayers` | int | Current player count (`FUN_004599c0`) |
| `0x0A` (`10`) | `maxplayers` | int | Max players (`*(char *)(server + 0x1e5)`, clamped `>= 1`) |
| `0x0B` (`11`) | `gamemode` | string | `"openplaying"` or `"exiting"` (`DAT_00626364`) |
| `0x0C` (`12`) | `teamplay` | int | `0` or `1` (`FUN_0045e3b0`) |
| `0x0D` (`13`) | `fraglimit` | int | Score/frag limit (`DAT_005f54d0`) |
| `0x13` (`19`) | `password` | int | `0` or `1` (`FUN_004cb200`) |
| `0x33` (`51`) | `dedicated` | int | `(*(byte *)(server + 6) >> 2) & 1` |
| `0x34` (`52`) | `player_flags` | string | Formatted player flags (`FUN_005280e0`) |
| `0x35` (`53`) | `game_flags` | int | Gametype-specific bitmask (`FUN_00528730`–`FUN_00528920`) |
| `0x36` (`54`) | `game_classic` | int | `((DAT_005f54b0 & 0x80) != 0)` |

### Player Keys (`playerkey_callback`, `FUN_00529d00`)

- `0x15` (`21`): `player_` — Player name string
- `0x19` (`25`): `team_` — Team index integer (`*(int *)(player + 0x20)`)
- Additional keys (`score_`, `ping_`, etc.) are delegated to the gametype callback at `DAT_005f5554 + 0xA0`.

---

## 5. Master Server Heartbeat & List Discovery

### Heartbeat (`FUN_0052d0a0`)
Sent over UDP to `s1.master.hosthpc.com:27900` with packet type `0x03` (`PACKET_HEARTBEAT`):
- Header: `0x03 <4-byte server_instance_key>`
- Key-value pairs (null-terminated):
  - `localip0`..`localip4` (up to 5 local interface IPs from `DAT_005af388`)
  - `localport` (game port, e.g. `2302`)
  - `natneg` (`"1"` if enabled, `"0"` otherwise)
  - `statechanged` (optional: `1` = changed, `2` = exiting, `3` = initial)
  - `gamename` (`"halom"`)
- If `statechanged == 2`, terminates with a single `\0` byte. Otherwise appends all server, player, and team keys via `FUN_0052c2e0`.

### Master List Discovery (SB2 / `FUN_00535420`)
To implement `--browse` in `PyBot`:
1. Open a TCP connection to `s1.ms01.hosthpc.com:28910`.
2. Send a GameSpy SB2 server list request for game name `halom` with secret key `e4Rd9J` and desired fields (e.g. `hostname`, `mapname`, `gametype`, `numplayers`, `maxplayers`, `password`, `dedicated`, `gamever`, `hostport`).
3. For `--query <ip:port>`, send the 10-byte QR2 query `FE FD 00 <4-byte nonce> FF FF FF` directly over UDP to `<ip:port>` and parse the null-terminated key/value sections in the `0x00` response.

# Halo CE Network Protocol Specification

**Status:** Clean-Room Reference Specification  
**Target:** Halo: Combat Evolved PC Retail / Dedicated Server (`haloceded.exe`, build 1.0.10 / protocol version `0x261` map format)  
**Scope:** End-to-end wire protocol covering UDP transport demultiplexing, GameSpy discovery and CD-key authentication, session lifecycle, bitstream codecs, all 57 bitstream messages (`0x00`–`0x38`), and minimum viable client/server checklists.

> **Convention:** All normative text uses neutral specification terminology. Binary virtual addresses and reverse-engineering trace references are consolidated in [Appendix A: Cross-References & Source Documents](#appendix-a-cross-references--source-documents).  
> **Companion Specs (3-Pillar Architecture):**  
> - [HALO_CE_PHYSICS_SPEC.md](../physics/HALO_CE_PHYSICS_SPEC.md) — Biped/vehicle movement, physics integration, `0x23` reconciliation details, tag constants, and world collision geometry.  
> - [HALO_CE_GAMEPLAY_SPEC.md](../gameplay/HALO_CE_GAMEPLAY_SPEC.md) — Vitality/shields/damage, weapons/headshots/melee/grenades, pickups/powerups, `game_variant` complete layout, gametypes, multikills/sprees/betrayals, and match lifecycle.

---

## 1. Transport & UDP Demultiplexing

### 1.1 Default Port & Demultiplexing Rules

The game server listens on a single UDP socket (default port `2302`, configurable via `-port`). Incoming datagrams are demultiplexed strictly by leading byte signatures before being routed to the GT2 transport layer:

| Condition | Protocol / Subsystem | Handling |
| --- | --- | --- |
| `buf[0] == ';'` (`0x3B`) | GameSpy CD-Key Auth (`gcd`) | Routed to the `gcd` callback (`0x3B` is `'\\' ^ 'g'`, the first byte of a `"gamespy"`-XORed packet). |
| `buf[0] == '\\'` (`0x5C`) | Legacy GameSpy QR1 | Handled as a plaintext backslash-delimited query (e.g., `\status\`, `\basic\\info\`) and replied to directly via UDP. |
| `len >= 7 && buf[0..1] == 0xFE 0xFD` | GameSpy QR2 | Binary server query / master heartbeat / challenge protocol (`buf[2]` = type, `buf[3..6]` = 4-byte `instance_key`). |
| `len >= 3 && buf[0..1] == 0xFE 0xFE` | GT2 Control / Escape | If `len >= 4 && buf[2..3] == 0xFE 0xFE`, strip the 2-byte escape prefix and pass to the encrypted game payload handler. Otherwise `buf[2] == 0x01` is an unconnected GT2 connect request, `buf[2] == 0x68` (`'h'`) is ignored, `< 8` is GT2 reliable/control, and `>= 8` is extended GT2 control. |
| All other datagrams (connected peer) | Encrypted Game Payload | Decrypted, CRC32-verified, and dispatched to the GT2 channel handler. |

### 1.2 GT2 UDP Encryption, Handshake & Reliability

1. **Receive Buffer:** Implementations should allocate a 65,535-byte (`0xFFFF`) UDP receive buffer. `WSAECONNRESET` triggers connection teardown handling; `WSAEMSGSIZE` is ignored.
2. **GT2 Outer Headers (Byte-Aligned):**
   - **Reliable Header (`msg_type` `0x00`–`0x06`, 7 bytes):**

     | Offset | Size | Endianness | Field | Notes |
     | --- | --- | --- | --- | --- |
     | `+0x00` | `2` B | raw | `magic` | Always `0xFE 0xFE`. |
     | `+0x02` | `1` B | uint8 | `msg_type` | `0x00`–`0x06` (`0x00` = reliable game data). |
     | `+0x03` | `2` B | BE `int16` | `serial_number` | Monotonic per-direction reliable sequence number. |
     | `+0x05` | `2` B | BE `int16` | `expected_serial_number` | Cumulative ACK of peer's next expected serial. |

   - **Unreliable / Control Header (`msg_type` `0x64`–`0x68`, 3 bytes):** `0xFE 0xFE` + 1-byte `msg_type`.
3. **GT2 Connection Handshake (`0x01`–`0x06`, reliable payloads start at offset `+0x07`):**

   | Type | Name | State Transition | Payload Layout |
   | --- | --- | --- | --- |
   | `0x01` | Client Challenge | S: `2 -> 3` | `client_challenge[32]` (ASCII `0x21`–`0x7D`, `>= 32` B). |
   | `0x02` | Server Challenge | C: `0 -> 1` | `client_challenge_response[32]` + `server_challenge[32]` (`>= 64` B). |
   | `0x03` | Client Response | S: `3 -> 4` | `server_challenge_response[32]` + `client_key_seed[16]` (BE DH pubkey) + `app_connect_data` (`>= 48` B; Halo CE sends LE `uint32` client build `0x00096A27`). |
   | `0x04` | Connect Accept | C: `1 -> 5` | `server_key_seed[16]` (BE DH pubkey). |
   | `0x05` | Connect Reject | C: `1 -> closed` | Application-defined `reject_reason` bytes. |
   | `0x06` | Connect Close | Both: closed | Empty (`0` bytes). |

   **Challenge Parity Check (`gt2_is_valid_challenge`):** Before running `gt2_challenge_transform`, Halo CE validates a 32-byte parity chain over the incoming challenge (`FUN_00539650`). If any byte fails, the transform returns 32 bytes of random printable ASCII `(rand() % 0x5D) + '!'` instead of the computed response:

   ```python
   def gt2_is_valid_challenge(buf: bytes) -> bool:
       if len(buf) < 32:
           return False
       b0 = buf[0]
       state = 0
       for i in range(1, 32):
           state ^= ((buf[i - 1] ^ b0 ^ i) & 1) ^ (1 if buf[i - 1] < b0 else 0) ^ (1 if b0 < 0x4F else 0)
           if (buf[i] & 1) != state:
               return False
       return True
   ```

   **Challenge Transform (`gt2_challenge_transform`):** Uses hardcoded 32-byte ASCII key `"3b8dd8995f7c40a9a5c5b7dd5b481341"`. Validator skips indices `0` and `0x0D` (`13`), which senders fill with random printable ASCII `(rand() % 0x5D) + '!'`:

   ```python
   GT2_CHALLENGE_KEY = b"3b8dd8995f7c40a9a5c5b7dd5b481341"

   def gt2_challenge_transform(src: bytes, key: bytes = GT2_CHALLENGE_KEY) -> bytes:
       klen = len(key)
       out = bytearray(32)
       for i in range(32):
           if i in (0, 0x0D):
               out[i] = ord("!")  # sender uses (rand() % 0x5D) + '!'
           else:
               d = src[i] if i in (1, 0x0E) else src[i - 1]
               if d >= 128:
                   d -= 256
               k1 = key[(src[i] + i) % klen]
               if k1 >= 128:
                   k1 -= 256
               u5 = (k1 + src[i] * i) & 0x1F
               k2 = key[(d * i * 0x4647) % klen]
               if k2 >= 128:
                   k2 -= 256
               out[i] = (abs(src[u5] ^ k2) % 0x5D) + ord("!")
       return bytes(out)
   ```

4. **DH Key Derivation & TEA Wire Cipher:**
   - **DH Parameters:** Generator `g = 3`, prime modulus `p = 65537` (`0x10001`). Each peer generates a random 64-bit private exponent `priv_exp` (16 uppercase hex chars) and transmits `pub_key = pow(3, priv_exp, 65537)` as a 16-byte **big-endian** buffer (`client_key_seed` / `server_key_seed`).
   - **Session Key:** `session_key = pow(peer_pub, priv_exp, 65537)` stored as a 16-byte big-endian buffer and unpacked as 4 × **little-endian `uint32`** TEA key words `k[0..3]` (`struct.unpack("<4I", shared)`).
   - **Packet Cipher (32-round TEA, in-place on 8-byte blocks):**
     - **Endianness:** Both `k[0..3]` and each 8-byte block pair `(v0, v1)` are interpreted as **little-endian `uint32`** (`struct.unpack_from("<2I", data, off)`).
     - **Encryption Boundary & `0xFE 0xFE` Escape:** For **reliable `0x00` packets**, the 7-byte GT2 header (`0xFE 0xFE 0x00 <serial> <expected_serial>`) remains plaintext and only the payload starting at offset `+0x07` (game body + 4-byte LE CRC-32) is TEA-encrypted. For **unreliable game datagrams**, there is no GT2 header and the entire datagram (game body + 4-byte LE CRC-32) is TEA-encrypted; if the resulting ciphertext begins with `0xFE 0xFE`, the sender prepends a 2-byte `0xFE 0xFE` escape prefix so the receiver demultiplexer (§1.1) strips it before decryption rather than treating it as a GT2 control/handshake packet.
     - If `length < 8`, buffer is left unmodified.
     - **Encrypt:** Encrypt aligned 8-byte blocks from `0` to `(length // 8) * 8`, then if `length % 8 != 0`, encrypt the trailing 8 bytes `buf[length - 8 : length]`.
     - **Decrypt:** Exact **reverse** order — if `length % 8 != 0`, decrypt `buf[length - 8 : length]` first, then decrypt aligned blocks `0` to `(length // 8) * 8`.

     ```python
     def tea_encrypt_block(v0: int, v1: int, k: tuple[int, int, int, int]) -> tuple[int, int]:
         s, delta = 0, 0x9E3779B9
         for _ in range(32):
             s = (s + delta) & 0xFFFFFFFF
             v0 = (v0 + (((v1 << 4) + k[0]) ^ ((v1 >> 5) + k[1]) ^ (s + v1))) & 0xFFFFFFFF
             v1 = (v1 + (((v0 >> 5) + k[3]) ^ ((v0 << 4) + k[2]) ^ (s + v0))) & 0xFFFFFFFF
         return v0, v1

     def tea_decrypt_block(v0: int, v1: int, k: tuple[int, int, int, int]) -> tuple[int, int]:
         s, delta = 0xC6EF3720, 0x61C88647
         for _ in range(32):
             v1 = (v1 - (((v0 >> 5) + k[3]) ^ ((v0 << 4) + k[2]) ^ (s + v0))) & 0xFFFFFFFF
             v0 = (v0 - (((v1 << 4) + k[0]) ^ ((v1 >> 5) + k[1]) ^ (s + v1))) & 0xFFFFFFFF
             s = (s + delta) & 0xFFFFFFFF
         return v0, v1
     ```

5. **Trailing CRC-32 Integrity Check:**
   - Standard IEEE 802.3 reflected polynomial `0xEDB88320`, initial value `0xFFFFFFFF`, **no final XOR** (`crc = zlib.crc32(payload) ^ 0xFFFFFFFF`).
   - Appended as a **4-byte little-endian `uint32_t`** to the decrypted game payload before TEA encryption.
6. **GT2 Control & Keepalive Messages (`0x64`–`0x68`, payload at offset `+0x03`):**

   | Type | Name | Payload Layout | Behavior |
   | --- | --- | --- | --- |
   | `0x64` | Standalone ACK | `expected_serial_number` (2B BE `int16`) | Drops acknowledged reliable packets from send queue. |
   | `0x65` | Range ACK | `range_start` (2B BE `int16`), optional `range_end` (2B BE `int16`) | Acknowledges inclusive serial range `[start, end]`. |
   | `0x66` | Ping Request | arbitrary payload | Rewrites byte `+0x02` to `0x67` and echoes datagram verbatim. |
   | `0x67` | Pong Response | `magic` (4B LE `"time"` / `0x656D6974`), `timestamp` (4B LE `uint32`) | Computes RTT against `GetTickCount()`. |
   | `0x68` | Control / Disconnect | empty (`0` B) | Signals connection close. |

7. **Channels:**
   - **Channel 0 (Pre-Game / Reliable Control):** Carries 12-bit-framed `network_game_messages_group` packets (challenge `0x04`, rejection `0x06`, begin game `0x0a`, join request `0x0e`, client loaded `0x1a`, and reconnect `0x21` `message_server_reconnect_packet`).
   - **Channel 1 (Reliable In-Game Bitstream):** Carries bitstream messages (`0x00`–`0x38`) for world snapshots, player lifecycle, chat, scoreboards, RCON, MOTD, and game-engine state transitions.
   - **Channel 2 (In-Game State Updates):** Carries high-frequency bitstream state updates (e.g., `0x0d` client inputs, `0x23`/`0x26`/`0x29`/`0x2a` player updates).
8. **Priority & Reliability:** Control and lifecycle messages are sent reliably at priority `3` (RCON `0x38` uses priority `9`).

### 1.3 Channel 0 Outer Framing (12-Bit Frame Prefix & 16-Bit Sub-Packet Header)

Every decrypted Channel 0 game packet body (with the trailing 4-byte CRC-32 already stripped) uses the same **12-bit outer frame prefix** as bitstream messages ([§4.1](#41-bit-ordering--framing-header)), with `outer_mode = 0`:

- **Outer 12-bit prefix (`bits 0..11` of `body[0..1]`):** `body_length = len(sub_packet) + 2` (11-bit byte length in bits `0..10`, plus bit `11` `outer_mode = 0` for byte-aligned Channel 0 framing).
- **Inner 16-bit sub-packet header (`((len(sub_packet) << 4) | 0x0c)`, LE):** Begins immediately at bit `12` (the high nibble of `body[1]`), so the entire sub-packet is shifted right by 4 bits (one nibble) relative to byte boundaries:
  - **Low 4 bits (`hdr & 0x0F`):** 4-bit framing flags/channel nibble (`0xC` = `0b1100` for reliable pre-game control frames).
  - **Upper 12 bits (`hdr >> 4`):** `sub_packet_length` in bytes (including the 2-byte sub-packet header, version byte, payload, and trailing `packet_type` byte).

Realign LSB-first before parsing the sub-packet:

```python
def realign_nibble_shift(body: bytes) -> bytes:
    """Shift body[1:] right by 4 bits LSB-first to byte-align the inner packet."""
    data = body[1:]
    return bytes(
        (data[i] >> 4) | ((data[i + 1] & 0x0F) << 4)
        for i in range(len(data) - 1)
    )
```

Inner packet dispatch:
1. Verify `(inner[0] & 0x03) == 0` and `((inner[0] >> 2) & 0x03) == 3`.
2. Read `packet_type` from the **last byte** of the inner buffer (`inner[-1]`). Valid range: `0 <= packet_type < 39`.
3. If the descriptor defines `max_version != 0`, read the 1-byte version number from the start of the inner buffer.
4. Deserialize fields sequentially using the byte-aligned descriptor types:
   - `0`: Struct padding (0 wire bytes)
   - `1` / `8`: Raw byte array (`count` bytes)
   - `2`: Big-endian `uint16_t` / `wchar_t` array (`count × 2` bytes)
   - `3`: Big-endian `uint32_t` array (`count × 4` bytes)
   - `4`: Big-endian `uint64_t` array (`count × 8` bytes)
   - `5`: Null-terminated C string
   - `6`: `int16_t` length-prefixed byte blob
   - `7`: `int16_t` count-prefixed array of nested sub-structs (up to `count` elements)
   - `9`: End-of-descriptor sentinel

### 1.4 Key Channel 0 Packet Schemas

In addition to `0x0e` (documented in [§3.1](#31-pre-game-join-request-0x0e-channel-0-class-3)), the core pre-game handshake uses these Channel 0 packets (`max_version = 1`, flags nibble `0xC`):

| `packet_type` | Class | Name | Wire Fields (after 1B version, before trailing 1B `packet_type`) |
| --- | --- | --- | --- |
| `0x01` (`1`) | `0` *(unreliable)* | `message_client_ping_packet` | `client_time` (`uint32` BE, `4` B). Sent post-`0x1a` with `outer_mode = 0`, flags nibble `0xC`. |
| `0x03` (`3`) | `0` *(unreliable)* | `message_server_pong_packet` (`FUN_004ccac0`) | **14-byte decrypted body:** `2` B outer prefix (`frame_len = 14`, `outer_mode = 0`) + nibble-shifted `12` B sub-packet (`2` B header `flags = 0xC`, `1` B version, `client_time` `uint32` BE echoed from `0x01`, `server_time` `uint32` BE monotonic ms from `QueryPerformanceCounter`, `1` B `packet_type = 0x03`). |
| `0x04` (`4`) | `2` | `message_server_new_client_challenge_packet` | `challenge` (`bytes[8]`, null-padded), `pad` (`1` B NUL on wire), `field_a` (`uint32` BE), `field_b` (`uint32` BE), `map_name` (null-terminated C string, up to 127 B). |
| `0x06` (`6`) | `2` | `message_server_machine_rejected_packet` | `reason_code` (`uint32` BE; see [§3.5](#35-kick-ban--rejection-reason-codes-0x000x07)). |
| `0x0a` (`10`) | `2` | `message_server_begin_game_packet` | `value` (`uint32` BE, `0` on join acceptance confirmation). |
| `0x1a` (`26`) | `5` | `message_client_loaded_packet` | `value` (`uint32` BE, `0` — signals map loaded & assets precached / ready). |
| `0x21` (`33`) | `6` | `message_server_reconnect_packet` (`0x005aa258`) | **Struct size `0x08` (`8` B), `max_version = 1`, flags nibble `0xC`:** `0x005aa244` descriptor `{type=3, count=2}` (`uint32[2]` BE, `8` B total) + `0x09` sentinel. *(Note: no `message_server_map_rotation_packet` string exists in `haloceded.exe`; mid-session map rotation in `FUN_004c9a90` sends **Channel 1 bitstream `0x21`** with `map_name`/`game_variant`, followed by **Channel 0 `0x0a`** `message_server_begin_game_packet` — see [§3.4](#34-pgcr-state-machine-0x16-sv_map_reset-0x17--map-rotation).)* |

#### GT2 / Client Inactivity Timeouts (`FUN_004cbb70`, `FUN_004c7950`, `FUN_004c98f0`)

| Constant | Value | Meaning |
| --- | --- | --- |
| Warning / idle flag | `5000` ms (`5.0 s`) | Sets `conn[0x2a3] |= 0x20` when `now_ms > last_rx_ms + 5000`. |
| Client inactivity timeout | **`15000` ms (`0x3a98`, `15.0 s`)** | Passed to `FUN_004c7950` by `FUN_004cbb70`; triggers disconnect if exceeded after startup grace. |
| Match startup grace | `90` ticks (`3.0 s`) | `DAT_005a8e60 = 3` (`3 * 30` ticks) before inactivity timeout activates. |
| Kick / ban / reject close delay | `1000` ms (`1.0 s`) | `FUN_004cb460` → `FUN_004c98f0(1000)` allows Ch0 rejection packet ACK before teardown. |
| Failed health check close | `0` ms *(immediate)* | `FUN_004cbb70` → `FUN_004c98f0(0)` on failed GT2 flags or `FUN_004cbc40 == 0`. |

---

## 2. Server Discovery & Authentication

### 2.1 Master Server Endpoints & Game Identifiers

| Purpose | Host | Protocol & Port | Value / Identifier |
| --- | --- | --- | --- |
| Master Heartbeat (QR2) | `s1.master.hosthpc.com` | UDP `27900` | Game name: `halom` |
| Master Server List (SB2) | `s1.ms01.hosthpc.com` | TCP `28910` | Secret key: `e4Rd9J` |
| CD-Key Auth (`gcd`) | `s1.master.hosthpc.com` | UDP `29910` | Product ID (`gameid`): `793` (`0x0319`) |
| NAT Negotiation | `natneg1.hosthpc.com`, `natneg2.hosthpc.com` | UDP | — |

### 2.2 GameSpy QR2 Direct Queries & Master Heartbeats

#### Direct Query Request (Client → Server, UDP `2302`)

```text
Offset  Size  Value / Meaning
0x00    2     0xFE 0xFD                  (QR2 magic header)
0x02    1     0x00                       (PACKET_QUERY)
0x03    4     <instance_key>             (client nonce, echoed in response)
0x07    1     server_key_count           (0x00 = none, 0xFF = all, 1..254 = list length)
...     N     server_key_ids[N]          (omitted if count is 0x00 or 0xFF)
...     1     player_key_count           (0x00 = none, 0xFF = all, 1..254 = list length)
...     M     player_key_ids[M]          (omitted if count is 0x00 or 0xFF)
...     1     team_key_count             (0x00 = none, 0xFF = all, 1..254 = list length)
...     K     team_key_ids[K]            (omitted if count is 0x00 or 0xFF)
```

Minimal "all info" query (10 bytes): `FE FD 00 01 02 03 04 FF FF FF`.

#### QR2 Packet Types (`buf[2]`)

| Type | Name | Behavior |
| --- | --- | --- |
| `0x00` | `PACKET_QUERY` | Responds with `0x00 <instance_key>` followed by null-terminated server key/value pairs (`\0`-terminated), player count + key names + rows, and team count + key names + rows. |
| `0x01` | `PACKET_CHALLENGE` | Master server challenge (`0xFE 0xFD 0x01 <instance_key> <challenge>\0`, `1 <= len <= 65`). Server responds with `0x01 <instance_key> <base64_response>\0`. |
| `0x02` | `PACKET_ECHO` | Echoes up to 32 bytes back with type `0x05` (`PACKET_ECHO_RESPONSE`). |
| `0x03` | `PACKET_HEARTBEAT` | Server → `s1.master.hosthpc.com:27900`: `0x03 <4-byte server_instance_key>` + null-terminated pairs (`localip0`..`localip4`, `localport`, `natneg`, optional `statechanged` in `{1, 2, 3}`, `gamename="halom"`). If `statechanged == 2`, terminates with `\0`; otherwise appends all server/player/team keys. |
| `0x04` | `PACKET_ADDERROR` | Validates 4-byte instance key and reports error code + message. |
| `0x06` | `PACKET_CLIENT_MESSAGE` | Validates 4-byte instance key and replies `0x07` (`PACKET_CLIENT_MESSAGE_ACK`). |

#### Registered QR2 Server Keys

| Key ID | Name | Type | Description |
| --- | --- | --- | --- |
| `0x01` | `hostname` | string | Server name (default `"HALO SERVER"`). |
| `0x03` | `hostport` | string | Game UDP port. |
| `0x05` | `mapname` | string | Current map name. |
| `0x06` | `gametype` | string | `CTF`, `Slayer`, `Oddball`, `King`, or `Race`. |
| `0x07` | `gamevariant` | string | Active game variant name. |
| `0x08` | `numplayers` | int | Current connected player count. |
| `0x0A` | `maxplayers` | int | Maximum player slots (`>= 1`). |
| `0x0B` | `gamemode` | string | `"openplaying"` or `"exiting"`. |
| `0x0C` | `teamplay` | int | `0` (FFA) or `1` (team game). |
| `0x0D` | `fraglimit` | int | Score/frag limit. |
| `0x13` | `password` | int | `0` (open) or `1` (password required). |
| `0x33` | `dedicated` | int | `1` if dedicated server. |
| `0x34` | `player_flags` | string | Formatted player flags. |
| `0x35` | `game_flags` | int | Gametype-specific bitmask. |
| `0x36` | `game_classic` | int | `1` if classic mode enabled. |

Player keys include `0x15` (`player_` name) and `0x19` (`team_` index), plus gametype-specific keys (`score_`, `ping_`, etc.).

#### Legacy GameSpy QR1 / `\query` Direct IP Join (`buf[0] == 0x5C`)

Retail `haloce.exe` sends a 6-byte ASCII `\query` datagram (`5C 71 75 65 72 79`) on Direct IP join. In `haloceded.exe`, `FUN_0052ca70` checks `buf[0] == '\\'` (`0x5C`) and dispatches unconditionally to `FUN_0052c930` (the command text after `\` is not parsed; any datagram beginning with `0x5C` produces the same response):

- **Header:** None. Begins directly with `\` (`0x5C`).
- **Delimiter:** `\` (`0x5C`) between every key and value (`FUN_0052bfb0` copies each string + `\0`, and `FUN_0052c680` overwrites the trailing `\0` with `0x5C`).
- **Sections (in order):**
  1. Server keys (`keytype = 0`), in `haloceded.exe` wire order:
     `hostname`, `gamever`, `hostport`, `maxplayers`, `password`, `mapname`, `dedicated`, `gamemode`, `game_classic`, `numplayers`, `gametype`, `teamplay`, `gamevariant`, `fraglimit`, `player_flags`, `game_flags`.
  2. Player keys (`keytype = 1`), formatted as `<key><index>` (e.g. `player_0`, `score_0`, `ping_0`, `team_0`). Omitted when `numplayers == 0`.
  3. Team keys (`keytype = 2`), formatted as `<key><index>`.
- **Trailer:** `\final\\queryid\1.1` — `FUN_0052c930` appends `"final\\\\queryid\\1.1"` via `FUN_0052bfb0` and then decrements `outbuf->len` by `1` to strip the trailing `\0`. There is **no** trailing null byte on the wire.

Example response (0 players, captured verbatim from `haloceded.exe`):
```text
\hostname\My Halo CE Server\gamever\01.00.10.0621\hostport\\maxplayers\16\password\0\mapname\bloodgulch\dedicated\1\gamemode\openplaying\game_classic\0\numplayers\0\gametype\Slayer\teamplay\0\gamevariant\Slayer\fraglimit\25\player_flags\1128271876,2\game_flags\26\final\\queryid\1.1
```

### 2.3 `gsseckey` Challenge-Response (Modified RC4 + GameSpy Base64)

When answering `PACKET_CHALLENGE` (`0x01`), the server encrypts the null-terminated challenge payload (excluding the trailing `\0`) with secret key `"e4Rd9J"` using **modified RC4**, where the PRGA adds the **plaintext byte** `b` to index `x`:

```python
def gsseckey_encrypt(secret_key: bytes, challenge: bytes) -> bytes:
    s = list(range(256))
    klen = len(secret_key)
    j = 0
    for i in range(256):
        j = (j + s[i] + secret_key[i % klen]) & 0xFF
        s[i], s[j] = s[j], s[i]

    out = bytearray(challenge)
    x = 0
    y = 0
    for i, b in enumerate(out):
        x = (x + b + 1) & 0xFF   # Modified RC4: includes plaintext byte b
        y = (y + s[x]) & 0xFF
        s[x], s[y] = s[y], s[x]
        out[i] = s[(s[x] + s[y]) & 0xFF] ^ b
    return bytes(out)
```

The ciphertext is then encoded with **GameSpy Base64**: standard alphabet (`A-Z`, `a-z`, `0-9`, `+`, `/`), except trailing incomplete 3-byte blocks are **zero-padded** (emitting `'A'`, never `'='`), and the result is null-terminated.

### 2.4 SB2 Server Browser List Protocol (TCP `28910`)

#### Request Framing (Client → `s1.ms01.hosthpc.com:28910`)

Generate an 8-byte printable ASCII `validate` key (`0x21`–`0x7D`). Send:

```text
Offset  Size  Field
0x00    2     total_len (uint16 BE)
0x02    1     0x00                    (list request type)
0x03    1     0x01                    (protocol version)
0x04    1     0x03                    (encoding version / enctype 2)
0x05    4     game_version (uint32)
0x09    var   gamename\0              ("halom\0")
...     8     validate[8]
...     var   filter\0                (SQL-like filter, e.g. "")
...     var   fields\0                (e.g. "\hostname\mapname\numplayers\...")
...     4     options (uint32 BE)     (flags bitmask)
...     0/4   srcip                   (present if options & 0x08)
...     0/4   maxservers              (present if options & 0x80)
```

#### Response Header & EnctypeX Stream Cipher

The server response begins with an obfuscated header whose length is:

```c
init_len  = (buf[0] ^ 0xEC) + 2;
key_len   = buf[(buf[0] ^ 0xEC) + 1] ^ 0xEA;
total_hdr = init_len + key_len;
```

Mix `server_key = buf[init_len : init_len + key_len]` into the 8-byte `validate` key with secret key `"e4Rd9J"`:

```python
def sb2_derive_key(secret_key: bytes, validate: bytearray, server_key: bytes) -> bytes:
    klen = len(secret_key)
    for i, sb in enumerate(server_key):
        idx = (secret_key[i % klen] * i) & 7
        validate[idx] ^= validate[i & 7] ^ sb
    return bytes(validate)
```

Initialize a 261-byte (`0x105`) stream cipher state `s`:
- `s[0..255]`: permutation initialized to `0..255`, then shuffled from `i = 255` down to `0` using the derived key:

```python
def sb2_init_state(key: bytes) -> bytearray:
    s = bytearray(261)
    for i in range(256):
        s[i] = i
    if not key:
        return s
    klen = len(key)
    kpos = 0
    acc = 0
    for i in range(255, -1, -1):
        if i == 0:
            swap_idx = 0
        else:
            mask = 1
            while mask < i:
                mask = (mask << 1) | 1
            tries = 0
            while True:
                acc = (acc + s[acc] + key[kpos]) & 0xFF
                kpos += 1
                if kpos >= klen:
                    kpos = 0
                    acc = (acc + klen) & 0xFF
                swap_idx = acc & mask
                tries += 1
                if tries > 11:
                    swap_idx %= i
                if swap_idx <= i:
                    break
        s[i], s[swap_idx] = s[swap_idx], s[i]
    s[0x100] = s[1]
    s[0x101] = s[3]
    s[0x102] = s[5]
    s[0x103] = s[7]
    s[0x104] = s[0]
    return s
```

Decrypt each subsequent byte `c` of the TCP stream:

```python
def sb2_decrypt_byte(s: bytearray, c: int) -> int:
    s[0x101] = (s[0x101] + s[s[0x100]]) & 0xFF
    s[0x100] = (s[0x100] + 1) & 0xFF
    t = s[s[0x104]]
    s[s[0x104]] = s[s[0x101]]
    s[s[0x101]] = s[s[0x103]]
    s[s[0x103]] = s[s[0x100]]
    s[s[0x100]] = t
    s[s[0x102]] = (s[s[0x102]] + s[t]) & 0xFF
    p1 = s[(s[s[0x103]] + s[s[0x101]] + s[s[0x104]]) & 0xFF]
    p2 = s[(s[s[0x102]] + s[s[0x100]]) & 0xFF]
    out = s[p1] ^ p2 ^ c
    s[0x103] = out
    s[0x104] = c
    return out
```

The decrypted stream consists of:
1. **Header:** 4-byte `public_ip` + 2-byte `default_port` (`-1` indicates an error string follows).
2. **Field Table:** 1-byte field count + `(type, name\0)` descriptors.
3. **Popular Values:** 1-byte count + null-terminated strings.
4. **Server Entries:** Repeated variable-length server records terminated by sentinel IP `0xFF 0xFF 0xFF 0xFF`:
   - `+0x00` (1 B): `flags` bitmask.
   - `+0x01` (4 B): `public_ip` (IPv4 bytes; `0xFF 0xFF 0xFF 0xFF` ends the list).
   - If `flags & 0x02`: `+4` B `private_ip` (IPv4).
   - If `flags & 0x08`: `+4` B extra IP/value.
   - If `flags & 0x10`: `+2` B `private_port` (`uint16` BE).
   - If `flags & 0x20`: `+2` B `public_port` (`uint16` BE).
   - If `flags & 0x40`: variable inline field values (decoded against the field table from step 2).
   - If `flags & 0x80`: variable popular-value indexed fields (indexed into the table from step 3).

### 2.5 GameSpy CD-Key Validation (`gcd`, UDP `29910`)

All `gcd` UDP datagrams exchanged between the dedicated server and `s1.master.hosthpc.com:29910` (reusing the game/QR2 UDP socket) are **XOR-obfuscated in place** with the repeating 7-byte ASCII key `"gamespy"`:

```python
def gcd_xor(data: bytes) -> bytes:
    key = b"gamespy"
    return bytes(b ^ key[i % 7] for i, b in enumerate(data))
```

Because every plaintext `gcd` message begins with `\` (`0x5C`), the first wire byte is always `0x5C ^ 0x67 = 0x3B` (`';'`).

#### Client 72-Byte Response Format (in Join Packet `0x0e`)

```text
response[0..31]  = lowercase hex MD5(normalized_cdkey)                                // 32 chars
response[32..39] = client_challenge (8-char random hex/alphanumeric nonce)            //  8 chars
response[40..71] = lowercase hex MD5(cdkey_hash + server_challenge + client_challenge)// 32 chars
```

The server verifies `strlen(response) >= 72` (`0x48`) and rejects duplicate active 32-byte `cdkey_hash` values locally (`"Bad CD Key"` / `"CD Key in use"`).

#### Master Auth Messages (XORed with `"gamespy"`)

| Direction | Plaintext Format | Behavior |
| --- | --- | --- |
| Server → Master | `\auth\\pid\%d\ch\%s\resp\%s\ip\%d\skey\%d` | Authenticate joining client (`pid = 793`). |
| Server → Master | `\disc\\pid\%d\cd\%s\ip\%d` | Notify master that client disconnected. |
| Server → Master | `\uon\\skey\%d` / `\uoff\\skey\%d` | Reply to `\ison\` query. |
| Server → Master | `\ucount\%d` | Reply to `\ucount\` query. |
| Master → Server | `\uok\` (`skey`, `cd`) | Marks client validated (`state = 1` → `3`). |
| Master → Server | `\unok\` (`skey`, `cd`, `errmsg`) | Marks client invalid (`state = 2`). |
| Master → Server | `\ison\` (`skey`, `cd`) | Queries whether client is currently active. |
| Master → Server | `\ucount\` (`pid`) | Queries active client count. |

Pending `\auth\` requests are retransmitted every **2000 ms**. After **3 attempts** without a reply, the server **fails open** (`"Validation Timeout"`).

---

## 3. Session Lifecycle

### 3.1 Pre-Game Join Request (`0x0e`, Channel 0, Class `3`)

`message_client_join_game_request_packet` (144-byte wire payload + version byte + type byte `0x0E`):

| Wire Offset | Field Type | Count | Purpose |
| --- | --- | --- | --- |
| `0x00` | `bytes` | `16` | Hardcoded 16-byte ASCII constant `"message in a bot"`. |
| `0x10` | `wchar_t` BE | `9` | Server password (`wchar_t[9]`, 18 bytes). |
| `0x22` | `bytes` | `73` | Null-terminated 72-byte GameSpy CD-key `response` string. |
| `0x6B` | `bytes` | `1` | Player flag / team byte. |
| `0x6C` | `wchar_t` BE | `12` | Player name (`wchar_t[12]`, 24 bytes). |
| `0x84` | `uint16` BE | `2` | Player color / metadata. |
| `0x88` | `bytes` | `4` | 4-byte metadata. |
| `0x8C` | `uint32` BE | `1` | Dynamic map checksum cyclically XORed with the challenge from Channel 0 `0x04`. |

Server validation order:
1. Server state must be `0` (loading) or `1` (active), and accepting clients.
2. If client slot already has bit `1` (`0x02`) set, ignore as duplicate join.
3. Dynamic `.map` checksum (see §3.2) cyclically XORed with the ASCII `challenge` string received in Channel 0 packet `0x04` must match payload offset `0x8C`; else reject with `0x00`.
4. 16-byte key at offset `0x00` must equal `"message in a bot"`; else reject with `0x01`.
5. Password must match (first 8 `wchar_t` chars) if password required; else reject with `0x02`.
6. Admission / slot-availability check; else reject with `0x03` (`GAME FULL`).
7. Ban / CD-key check; else reject with `0x06` (`BANNED`).

### 3.2 Dynamic `.map` Checksum

Each `.map` file (header `0x800` bytes, little-endian) is validated:
- Offset `0x000`: `head_magic == 0x68656164` (`"daeh"`)
- Offset `0x004`: `version == 0x261` (609, Halo CE)
- Offset `0x008`: `0 <= file_size <= 0x18000000`
- Offset `0x010`: `tag_data_offset`; Offset `0x014`: `tag_data_size`
- Offset `0x020`: `map_name` (32-byte null-terminated ASCII)
- Offset `0x7FC`: `foot_magic == 0x666F6F74` (`"toof"`)

Tag data is mapped at virtual base `0x40440000` (`file_offset = va - 0x40440000`). Read `tag_table_va` (`+0x00`), `scenario_tag_id` (`+0x04`, index = `& 0xFFFF`), `model_data_offset` (`+0x14`), and `model_data_size` (`+0x20`). Inside the scenario tag (`0x20`-byte table entries, `scenario_va` at `+0x14`), read `bsp_count` (`+0x5A4`) and `bsp_array_va` (`+0x5A8`). Each `0x20`-byte BSP entry holds `bsp_offset` (`+0x00`) and `bsp_size` (`+0x04`).

Compute the running standard reflected CRC-32 with initial `crc = 0xFFFFFFFF` and **no final XOR** outside each update:

```python
crc = zlib.crc32(chunk, crc ^ 0xFFFFFFFF) ^ 0xFFFFFFFF
```

Feed chunks in this strict order:
1. Every BSP section `0 .. bsp_count - 1`.
2. Model data (`[model_data_offset : model_data_offset + model_data_size]`).
3. Tag data (`[tag_data_offset : tag_data_offset + tag_data_size]`).

The resulting `uint32` (e.g., `bloodgulch.map` = `0x7B309554`, `beavercreek.map` = `0x07B3876A`, `boardingaction.map` = `0xF4DEEF94`, `sidewinder.map` = `0xBD95CF55`) is cyclically XORed in **little-endian byte order** with the ASCII `challenge` string received in Channel 0 packet `0x04` for `max(4, len(challenge))` iterations, and the resulting `uint32` is transmitted **big-endian** in `0x0e` offset `0x8C`:

```python
def xor_map_checksum(checksum: int, challenge: bytes) -> int:
    if not challenge:
        return checksum
    buf = bytearray(checksum.to_bytes(4, "little"))
    iters = max(4, len(challenge))
    c_idx = 0
    for i in range(iters):
        buf[i & 3] ^= challenge[c_idx]
        c_idx = (c_idx + 1) % len(challenge)
    return int.from_bytes(buf, "little")
```

### 3.3 Server Acceptance, Initial World Snapshot & First Spawn

```mermaid
sequenceDiagram
    participant C as Client
    participant S as Server
    S->>C: Ch0 0x04 (server challenge & map_name)
    C->>S: Ch0 0x0e (join request, class 3)
    Note over S: Validate checksum, hash, password, slots, bans
    S->>C: Ch1 0x22 (protocol parameters, 2-bit counter 0..3)
    S->>C: Ch1 0x21 (server info & 16-slot initial roster)
    S->>C: Ch0 0x0a (begin game confirmation, class 2)
    Note over C: Load map & precache assets
    C->>S: Ch0 class 5 ready packet
    Note over S: Mark client slot ready (bit 2 / 0x04)#59; set server_state = 1
    S->>C: Ch1 0x36 (MOTD, up to 255B ASCII)
    S->>C: Ch1 0x1c..0x20 (existing world objects)
    S->>C: Ch1 0x07 + remote updates + 0x15 + 0x08 (existing players)
    S->>C: Ch1 0x10..0x14 (active gametype scoreboard)
    S->>C: Ch1 0x1d (biped create) + 0x08 (player->biped & weapon bind)
    C->>S: Ch1/2 0x0d (client input updates)
    S->>C: Ch1/2 0x23 / 0x26 / 0x29 (first-frame state updates)
```

Client slot state flags:
- Bit `1` (`0x02`): Connected / joined (pre-game `0x0e` accepted).
- Bit `2` (`0x04`): Map loaded / in-game ready (set upon Channel 0 class `5` ready packet; cleared on map rotation).
- Bit `4` (`0x10`): Alternate active/pending connection flag.

### 3.4 PGCR State Machine (`0x16`), `sv_map_reset` (`0x17`) & Map Rotation

Message **`0x16`** (`integer_large`, 32 bits, Channel 1, priority 3) broadcasts the 4-state `game_engine_state`:

| State | Duration | Network Signal | Meaning & Client Action |
| --- | --- | --- | --- |
| `0` | — | — | Active gameplay. `sv_map_reset` (`0x17`) is valid only in this state. |
| `1` | `7.0s` | Broadcast `0x16` (`1`) | **Game Over / Pre-PGCR.** Pause sending `0x0d` inputs. |
| `2` | `5.0s` | Broadcast `0x16` (`2`) + Ch0 packet | **PGCR Active.** Server state transitions `1 -> 2`. |
| `3` | Configurable | Broadcast `0x16` (`3`) | **Post-PGCR / Ready to Cycle.** Transitions to next map (or idle on `sv_end_game`). |

**`sv_map_reset` (`0x17`):** Broadcasts a 1-bit `boolean` hardcoded to `1` on Channel 1, priority 3. Clients stay on the current map, reset local scoreboard/entity state, and keep the GT2 session alive.

**Mid-Session Map Rotation (No GT2 Teardown):**
1. The server preserves all GT2 UDP connections, encryption keys, and client slot identities.
2. It clears each client's map-loaded flag (bit `2`), resets per-match buffers and player slot handles, loads the new map/variant, and sets `server_state = 1`.
3. It sends **Channel 1 bitstream `0x21`** (Server Info & Initial Roster, priority 3) unicast to every connected client with the new map name and game variant, followed by **Channel 0 `0x0a`** (`message_server_begin_game_packet`, flags nibble `0xC`, priority 3) (`FUN_004c9a90`).
4. Clients **must** reset all entity baselines, `0x29`/`0x2a` delta baselines, scoreboard baselines (`0x10`–`0x15`), roster baselines, and input tick counters, then complete the Channel 0 class `5` ready handshake **without** dropping GT2.

### 3.5 Kick, Ban & Rejection Reason Codes (`0x00`–`0x07`)

Numeric rejection codes are **not** placed inside GT2 close packets. Instead, the server sends `message_server_machine_rejected_packet` reliably on **Channel 0, priority 3** (12-bit outer header, flags `0xC`) and schedules a **1000 ms delayed GT2 disconnect** so the packet is acknowledged before teardown.

| Hex | Dec | UI Index (`+0x2b`) | Server Log Label | Meaning / Trigger |
| --- | --- | --- | --- | --- |
| `0x00` | `0` | `43` | `UNKNOWN` | Server not accepting clients / invalid state, **or** map checksum mismatch during `0x0e`. |
| `0x01` | `1` | `44` | `UNKNOWN` | 16-byte challenge/key hash mismatch. |
| `0x02` | `2` | `45` | `BAD PASSWORD` | Incorrect server password. |
| `0x03` | `3` | `46` | `GAME FULL` | Server full / admission check failed. |
| `0x04` | `4` | `47` | `BAD CDKEY` | Invalid / bad CD-key. |
| `0x05` | `5` | `48` | `BAD CDKEY` | Invalid / bad CD-key (grouped with `0x04`). |
| `0x06` | `6` | `49` | `BANNED` | Banned join attempt, `sv_ban`, betrayal auto-ban, or CD-key ban callback. |
| `0x07` | `7` | `50` | `UNKNOWN` | Kicked by server admin (`sv_kick`). |

---

## 4. Bitstream Wire Format & Field Codecs

### 4.1 Bit Ordering & Framing Header

- **Bit order:** **LSB-first** within each byte. Multi-byte integers are little-endian on the wire.
- **No automatic sign extension:** Multi-bit reads produce raw unsigned values.
- **Outer Bitstream Frame Prefix (12 bits):** `frame_len` (11 bits, exact byte length `Math.ceil((12 + msg.bitLength) / 8) & 0x07ff` — a mismatch causes `haloce.exe` to immediately disconnect with `0x68`) + `outer_mode` (`1` bit, always `1` for bitstream messages; `0` selects nibble-shifted Channel 0 framing as defined in [§1.3](#13-channel-0-outer-framing-12-bit-frame-prefix--16-bit-sub-packet-header)). **Routing rule:** always route by `outer_mode` (bit 11 = bit 3 of byte 1), **not** by GT2 reliability (for example, post-`0x1a` `CH0 0x01` keepalive pings are sent unreliable with `outer_mode = 0`, and servers must reply with unreliable 14-byte `CH0 0x03` pongs containing `clientTime` and `serverTime` to prevent timeout).
- **Exact Bitstream Message Order:**
  1. **Base Message Header (7 bits):** `header_flag` (1 bit: `0` = full sync / all fields present, `1` = delta sync / presence bitmask follows) + `message_type` (6 bits, `0x00`–`0x38`). Note: `0x0f` chat and `0x37` RCON **require** `header_flag = 0`.
  2. **Optional `element_count`:** Present **only** when `max_count >= 2` (e.g., `0x26` and `0x35`, both `max_count = 16`). Encoded as `element_count - 1` using `ceil(log2(max_count))` bits (`4` bits for `max_count = 16`).
  3. **Optional `num_fields` Presence Bitmask:** Present **only** when `header_flag == 1`. 1 bit per body field (repeated for each element when `element_count > 1`).
  4. **Optional Header Table:** Present **only** when the descriptor defines a non-empty header table (`H_OBJ`, `H_UNIT`, `H_VEH`, `H_0D`, `H_CTF`, `H_PSTAT`, `H_ACT`, `H_RPOS`, `H_RP`).
  5. **Body Fields:** Every field (when `header_flag == 0`) or only fields whose presence bit is `1` (when `header_flag == 1`), in descriptor order.
- **Array Presence Bitmasks:** For Kind `8` fixed-size array fields (e.g., `object_change_colors`, `network_game_players`, `parameters_protocol_array`, scoreboard arrays), full sync (`baseline == NULL`) writes all elements with no mask. Delta sync (`baseline != NULL`) writes a `count`-bit presence bitmask followed only by changed elements.

### 4.2 Primitive & Packed Field Codecs

| Codec Name | Wire Width | Encoding / Bit Layout |
| --- | --- | --- |
| `boolean` | `1` bit | `0` or `1`. |
| `fixed_width_1bit` | `1` bit | Raw 1-bit unsigned value. |
| `fixed_width_grenade_index` | `2` bits | `(is_none << 1) \| (idx & 1)`. |
| `fixed_width_3bits` | `3` bits | Raw 3-bit unsigned value (`0..7`). |
| `fixed_width_weapon_index` | `3` bits | `(is_none << 2) \| (idx & 3)`. |
| `remote_player_action_update_baseline_id` | `3` bits | 3-bit rolling baseline ID. |
| `remote_player_update_sequence_number` | `4` bits | 4-bit rolling sequence number. |
| `digital_throttle` | `4` bits | Delta-suppressed if unchanged. Bit 3 (`0x8`): fwd (`> +0.0001f`); Bit 2 (`0x4`): back (`< -0.0001f`); Bit 1 (`0x2`): left (`> +0.0001f`); Bit 0 (`0x1`): right (`< -0.0001f`). |
| `player_index` | `5` bits | 1-based network player index (`1..16`; `0` = NONE, verified via `FUN_0047a7b0`). |
| `local_player_update_sequence_number` | `5` bits | 5-bit local sequence number. |
| `update_tick_count` | `5` bits | 5-bit tick delta. |
| `fixed_width_6bits` | `6` bits | Raw 6-bit unsigned value (`0..63`). |
| `update_id` | `6` bits | 6-bit update ID. |
| `grenade_counts` | `6` bits | Delta-suppressed if unchanged. High 3 bits = `frag` (`val >> 3`), low 3 bits = `plasma` (`val & 7`). |
| `integer_small` / `damage_data_flags` | `8` bits | Raw 8-bit integer / bitmask. |
| `object_index` | `9` bits | 1-based network object index (`1..511`; `0` = NONE, verified via `FUN_0047a400`). |
| `control_flags` | **`10` bits** | **10 wire-enabled bits** from a 15-bit unit control mask (see table below). |
| `integer_medium` | `16` bits | Raw 16-bit integer. |
| `fixed_width_normal_8bit` | `40` bits (PC) / `16` bits (legacy) | **PC mode (`[0x00636a08] == 0`, `0x00630a68` / `0x004ee380`):** two **20-bit** angles `(q1, q2)` in `0..0xfffff`: `ang1 = (q1 / 1048575.0) * pi`, `ang2 = (q2 / 1048575.0) * 2*pi - pi/2`; unit vector `(cos(ang2)*sin(ang1), sin(ang2)*sin(ang1), cos(ang1))` (terms `|v| < 0.0001` clamped to `0`). |
| `fixed_width_normal_16bit` | `40` bits (PC) / `32` bits (legacy) | Same spherical normal encoding as `fixed_width_normal_8bit`. **PC mode (`[0x00636a08] == 0` / `[0x005ac3e0] == 0`):** two 20-bit angles (`q1, q2` in `0..0xfffff`). **Legacy mode:** two 16-bit angles (`q1, q2` in `0..65535`, divisor `65535.0`). |
| `integer_large` / `definition_index` | `32` bits | Raw 32-bit integer / tag definition ID. |
| `real` | `32` bits | IEEE-754 single-precision float. |
| `time` | `32` bits | Delta-suppressed raw 32-bit tick/time value (0 bits if unchanged). |
| `translational_velocity` | `1`b preset / `1+48`b (or `48`b) | **Verified via `FUN_004ef1a0` (`0x00630e60`):** When `param_2 == 0` (no baseline, e.g. `0x1d`, `0x05` full-sync): **1-bit zero-preset prefix** (`1` = `(0,0,0)` in 1 bit total; `0` + 3 × 16-bit quantized floats in `[-100.0, +100.0]` = **49 bits**: `val = (q / 65535.0) * 200.0 - 100.0`). When `param_2 != 0` (baseline present): **no preset bit** — reads 3 × 16-bit quantized floats directly (`48` bits). |
| `angular_velocity` | `1` or `49` bits | Preset-flagged (`FUN_004ef1a0`, config `0x00630ec8`): `1`-bit flag = `1` for zero preset `(0, 0, 0)` (`1` bit total); `0` followed by 3 × 16-bit quantized floats, range `[-8.0, +8.0]`: `val = (q / 65535.0) * 16.0 - 8.0` (`49` bits total). |
| `vector2d` | `64` bits | 2 × 32-bit IEEE-754 floats. |
| `locality_reference_position` | `75`b abs / `1+30`b delta | Global bounds `[-5000.0, +5000.0]`. If `baseline == NULL`: no flag, 3 × **25-bit** unsigned (`val = (q / 33554431.0) * 10000.0 - 5000.0`). If `baseline != NULL`: **1-bit** `is_absolute` flag (`1` = 3 × 25b abs, `0` = delta). Delta mode: 3 × (`1`-bit sign `1`=neg + **9-bit** magnitude, radius `8.0f`: `delta = ±(q / 511.0) * 8.0`). Write skips if Euclidean delta `<= 0.01f`. |
| `point3d` / `vector3d` | `96` bits | 3 × 32-bit IEEE-754 floats. |
| `object_change_colors` | `384`b full / `12+32×k`b delta | 12 × `real` (4 color slots × 3 RGB floats). Full sync has no mask; delta sync prefixes a 12-bit presence mask. |
| `rcon_password` (Kind 5 ASCII) | `4 + 8×len` bits | Length `0..8`, raw ASCII bytes, no wire NUL. |
| `rcon_command` (Kind 5 ASCII) | `7 + 8×len` bits | Length `0..64`, raw ASCII bytes, no wire NUL. |
| `rcon_response` (Kind 5 ASCII) | `7 + 8×len` bits | Length `0..80`, raw ASCII bytes, no wire NUL. |
| `motd_text` (Kind 5 ASCII) | `8 + 8×len` bits | Length `0..255` (`8`-bit prefix), raw ASCII bytes, no wire NUL. |
| `hud_chat_message_ptr` (Kind 10 → Kind 6) | `8 + 16×len` bits | No null-flag bit. Length `0..255` (`8`-bit prefix), raw UTF-16LE code units, no wire NUL. |
| `parameters_protocol_array` (Kind 8) | `2048`b full / `64+32×k`b delta | 64 × `integer_large` (32-bit) entries. |

#### `control_flags` 10-Bit Wire Mapping (from 15-Bit Unit Control Mask)

| Bit | Mask | Wire Order | Standard Flag |
| --- | --- | --- | --- |
| `0` | `0x0001` | 1st | `crouch` |
| `1` | `0x0002` | 2nd | `jump` |
| `4` | `0x0010` | 3rd | `flashlight` |
| `6` | `0x0040` | 4th | `action` |
| `7` | `0x0080` | 5th | `melee` |
| `10` | `0x0400` | 6th | `reload` |
| `11` | `0x0800` | 7th | `primary_trigger` (fire) |
| `12` | `0x1000` | 8th | `secondary_trigger` (grenade) |
| `13` | `0x2000` | 9th | `grenade` (alt/secondary) |
| `14` | `0x4000` | 10th | `exchange_weapon` (switch weapon) |

*(Bits `2`=`user1`, `3`=`user2`, `5`=`exact_facing`, `8`=`look_dont_turn`, and `9`=`force_alert` are **disabled on the wire** and consume 0 bits.)*

---

## 5. Complete Bitstream Message Reference (`0x00`–`0x38`)

### 5.1 Master Message Table

| ID | Dec | `max_count` | Header Table | Fields | Summary / Purpose |
| --- | --- | --- | --- | --- | --- |
| `0x00` | `0` | `1` | *(empty)* | `1` | Object deletion / removal (`9`b). |
| `0x01` | `1` | `1` | `H_OBJ` (`26`b) | `2` | Headered object update (pos + lin vel). |
| `0x02` | `2` | `1` | `H_OBJ` (`26`b) | `3` | Headered object update (pos + lin/ang vel). |
| `0x03` | `3` | `1` | `H_OBJ` (`26`b) | `5` | Headered weapon / item update. |
| `0x04` | `4` | `1` | `H_UNIT` (`27`b) | `4` | Headered unit state update. |
| `0x05` | `5` | `1` | `H_VEH` (`26`b+`time`) | `6` | Headered vehicle / physics update. |
| `0x06` | `6` | `1` | *(empty)* | `3` | HUD item / pickup notification (unicast). |
| `0x07` | `7` | `1` | *(empty)* | `4` | Player add / sync (`77`b). |
| `0x08` | `8` | `1` | *(empty)* | `12` | Player unit / vehicle / weapon bind. |
| `0x09` | `9` | `1` | *(empty)* | `2` | Unit vehicle enter / exit boolean sync (`10`b). |
| `0x0a` | `10` | `1` | *(empty)* | `6` | Player / unit action event (swap/pickup/use/enter/flip, `87`b). |
| `0x0b` | `11` | `1` | *(empty)* | `6` | Damage / hit event (`209`b). |
| `0x0c` | `12` | `1` | *(empty)* | `12` | Unit / biped health, shield & state update. |
| `0x0d` | `13` | `1` | `H_0D` | `9` | Client input update (client → server). |
| `0x0e` | `14` | `1` | *(empty)* | `3` | Player 2-slot `int16` counter delta (`37`b; **not** killfeed). |
| `0x0f` | `15` | `1` | *(empty)* | `3` | HUD / chat text message. |
| `0x10` | `16` | `1` | *(empty)* | `2` | Slayer scoreboard. |
| `0x11` | `17` | `1` | `H_CTF` | `2` | CTF scoreboard. |
| `0x12` | `18` | `1` | *(empty)* | `3` | Oddball scoreboard. |
| `0x13` | `19` | `1` | *(empty)* | `2` | King of the Hill scoreboard. |
| `0x14` | `20` | `1` | *(empty)* | `5` | Race scoreboard. |
| `0x15` | `21` | `1` | `H_PSTAT` (`5`b) | `17` | Player scoreboard / stats (`289`b + optional `5`b header). |
| `0x16` | `22` | `1` | *(empty)* | `1` | Game-engine state transition (`1`=Game Over, `2`=PGCR, `3`=Post-PGCR; `32`b). |
| `0x17` | `23` | `1` | *(empty)* | `1` | `sv_map_reset` trigger (`boolean`, hardcoded `1`; `1`b). |
| `0x18` | `24` | `1` | *(empty)* | `3` | Multiplayer kill / death / betrayal / HUD event (`69`b, unicast). |
| `0x19` | `25` | `1` | *(empty)* | `1` | Multiplayer sound event (`integer_large`, `32`b). |
| `0x1a` | `26` | `1` | *(empty)* | `2` | Player team change (broadcast). |
| `0x1b` | `27` | `1` | *(empty)* | `3` | Unit active-weapon / boolean state update (`19`b). |
| `0x1c` | `28` | `1` | *(empty)* | `15` | Large object / entity creation or sync. |
| `0x1d` | `29` | `1` | *(empty)* | `17` | Unit / biped creation. |
| `0x1e` | `30` | `1` | *(empty)* | `11` | Object / vehicle creation. |
| `0x1f` | `31` | `1` | *(empty)* | `12` | Item / equipment creation. |
| `0x20` | `32` | `1` | *(empty)* | `16` | Weapon creation. |
| `0x21` | `33` | `1` | *(empty)* | `11` | Player roster / pregame join & map rotation state. |
| `0x22` | `34` | `1` | *(empty)* | `2` | Protocol parameters array. |
| `0x23` | `35` | `1` | *(empty)* | `3` | Local player position update. |
| `0x24` | `36` | `1` | *(empty)* | `8` | Local player vehicle/physics state update. |
| `0x25` | `37` | `1` | `H_ACT` (`14`b) | `7` | Remote player action update. |
| `0x26` | `38` | `16` | `H_ACT` (`14`b) | `7` | Batched remote player action update (`max_count = 16`). |
| `0x27` | `39` | `1` | `H_RPOS` (`15`b) | `1` | Remote player position update (headered). |
| `0x28` | `40` | `1` | `H_RPOS` (`15`b) | `6` | Vehicle position & physics update. |
| `0x29` | `41` | `1` | `H_RP` (`18`b) | `8` | Bit-aligned remote player state update. |
| `0x2a` | `42` | `1` | `H_RP` (`18`b) | `13` | Vehicle-seated remote player update. |
| `0x2b` | `43` | `1` | *(empty)* | `4` | Object/item `3 × int16` state event (`57`b). |
| `0x2c` | `44` | `1` | *(empty)* | `3` | Object/item `2 × int16` state event (`41`b). |
| `0x2d` | `45` | `1` | *(empty)* | `4` | Object/item `3 × int16` state event (`57`b). |
| `0x2e` | `46` | `1` | *(empty)* | `4` | Object/item `3 × int16` state event (`57`b). |
| `0x2f` | `47` | `1` | *(empty)* | `3` | Game/object damage or event sync (`57`b). |
| `0x30` | `48` | `1` | *(empty)* | `2` | Object position sync (`105`b). |
| `0x31` | `49` | `1` | *(empty)* | `3` | Object float + 16-bit normal state update (`81`b PC: `9 + 32 + 40` / `73`b legacy: `9 + 32 + 32`). |
| `0x32` | `50` | `1` | *(empty)* | `3` | Object 6-bit state + boolean flag update (`16`b). |
| `0x33` | `51` | `1` | *(empty)* | `3` | Object-pair + `int16` interaction/event (`34`b). |
| `0x34` | `52` | `1` | *(empty)* | `1` | Player ping / latency update. |
| `0x35` | `53` | `16` | *(empty)* | `2` | Batch player ping / latency sync (`max_count = 16`). |
| `0x36` | `54` | `1` | *(empty)* | `1` | MOTD text (max 255B ASCII). |
| `0x37` | `55` | `1` | *(empty)* | `2` | RCON command request (client → server). |
| `0x38` | `56` | `1` | *(empty)* | `1` | RCON command response (server → client). |

### 5.2 Shared Header Tables

| Alias | Used By | Fields |
| --- | --- | --- |
| `H_OBJ` (`26`b) | `0x01`, `0x02`, `0x03` | `object_index` (`9`b), `integer_small` (`8`b), `integer_small` (`8`b), `boolean` (`1`b) |
| `H_UNIT` (`27`b) | `0x04` | `object_index` (`9`b), `integer_small` (`8`b), `integer_small` (`8`b), `boolean` (`1`b), `boolean` (`1`b) |
| `H_VEH` (`58`b) | `0x05` | `integer_small` (`8`b, struct `+0x05`), `integer_small` (`8`b, struct `+0x04`), `object_index` (`9`b, struct `+0x00`), `time` (`32`b, struct `+0x08`), `boolean` (`1`b, struct `+0x06`) — `haloce.exe` `0x00636050` |
| `H_0D` (`6`b) | `0x0d` | `update_id` (`6`b) |
| `H_CTF` (`32`b) | `0x11` | `integer_large` (`32`b) |
| `H_PSTAT` (`5`b) | `0x15` | `player_index` (`5`b) |
| `H_ACT` (`14`b) | `0x25`, `0x26` | `player_index` (`5`b), `update_id` (`6`b), `remote_player_action_update_baseline_id` (`3`b) |
| `H_RPOS` (`15`b) | `0x27`, `0x28` | `player_index` (`5`b), `update_id` (`6`b), `remote_player_update_sequence_number` (`4`b) |
| `H_RP` (`18`b) | `0x29`, `0x2a` | `player_index` (`5`b), `update_id` (`6`b), `remote_player_action_update_baseline_id` (`3`b), `remote_player_update_sequence_number` (`4`b) |

### 5.3 World Object Creation & Updates (`0x00`–`0x05`, `0x1b`–`0x20`, `0x2b`–`0x33`)

- **`0x00` (Object Delete):** `[object_index]`
- **`0x01` (`H_OBJ`):** `[locality_reference_position, translational_velocity]`
- **`0x02` (`H_OBJ`):** `[point3d, translational_velocity, angular_velocity]`
- **`0x03` (`H_OBJ`):** `[point3d, translational_velocity, integer_medium, integer_medium, fixed_width_6bits]`
- **`0x04` (`H_UNIT`):** `[grenade_counts, fixed_width_3bits, fixed_width_6bits, boolean]`
- **`0x05` (`H_VEH`, `haloce.exe` descriptor `0x006360b8` at table `0x005fba40+0x14`, `H_VEH` field list `0x00636050` = 5 fields / 58b, `baseline=NULL`):** Total wire length with non-zero velocity is **330 bits** (`12b` outer frame prefix + `7b` msg header + `58b` `H_VEH` [`integer_small` 8b, `integer_small` 8b, `object_index` 9b, `time` 32b, `boolean` 1b] + `253b` body [`boolean` 1b, `locality_reference_position` 75b abs when `param_2==0`, `translational_velocity` 1b zero / 49b non-zero, `angular_velocity` 48b, `fixed_width_normal_8bit` × 2 at 40b each on PC / 16b legacy]; 42 bytes padded). Dispatched via `FUN_004decc0` -> `FUN_004efe20` -> `FUN_004f0980` -> `FUN_004f0ba0` (returns `0` and triggers disconnect if `H_VEH` reader fails) -> `FUN_004dd760` `case 5` -> `FUN_004f7f90` (object index remap via `PTR_DAT_006226f0+0x28`) -> `FUN_004f7f30` (`FUN_004fa7d0` lookup; dispatches to `vehi` vtable `+0x70`).
- **`0x1b` (Active Weapon):** `[object_index (unit), object_index (weapon), boolean]`
- **`0x1c` (Large Entity / Unit-with-Weapons Create, `FUN_00575810`):** `[definition_index, object_index, integer_medium, player_index, object_index × 5, integer_small, point3d, fixed_width_normal_8bit × 2 (40b PC / 16b legacy each), translational_velocity, angular_velocity]` — Writes 4 weapon slots into `unit + 0x2f8` (not used for projectiles).
- **`0x1d` (Unit/Biped Create, `FUN_0055e5d0` / `0x00636588`):** `[definition_index, object_index, integer_medium, player_index, object_index (parent), fixed_width_normal_8bit (forward, 40b PC / 16b legacy), fixed_width_normal_8bit (up, 40b PC / 16b legacy, orthogonal — 80b PC total placing point3d at +550b from definition_index), object_change_colors, boolean, fixed_width_6bits, integer_small, point3d (96b raw IEEE-754 float32), translational_velocity (1b zero / 49b), grenade_counts, fixed_width_3bits (health: 0x7 = 100%), fixed_width_6bits (shield: val/63 * 3.0, 0x15 = 100%, 0x3f = 300% overshield), boolean]`
- **`0x1e` (Projectile / Grenade Create, `proj` vtable `+0x64` = `FUN_004c3ed0`, handler `FUN_004c4060`, descriptor `0x006315f0`):** `[definition_index, object_index, integer_medium, player_index, object_index, fixed_width_normal_8bit × 2 (40b PC / 16b legacy each), angular_velocity, integer_small, locality_reference_position, translational_velocity]` — Verified in `haloce.exe`: `proj` objects (`size = 0x2b0`, including thrown frag and plasma grenades) serialize via `FUN_004f0250(..., 0x1e, ...)` and write network state to `proj + 0x279..0x290`.
- **`0x1f` (Item/Equipment Create, `FUN_004bf210`, descriptor `0x006312a8`):** `[definition_index, object_index, integer_medium, player_index, object_index, integer_large, fixed_width_normal_8bit × 2 (40b PC / 16b legacy each), integer_small, point3d, translational_velocity, angular_velocity]` — Writes item network state to `obj + 0x244..0x268` (`eqip` size `0x294`). Do **not** send `0x1f` for `'proj'` datums; use `0x1e` instead.
- **`0x20` (Weapon Create):** `[definition_index, object_index, integer_medium, player_index, object_index, integer_large, fixed_width_normal_8bit × 2 (40b PC / 16b legacy each), integer_small, point3d, translational_velocity, integer_medium × 2, fixed_width_6bits, integer_medium × 2]`
- **`0x2b` / `0x2d` / `0x2e`:** `[object_index, integer_medium × 3]`
- **`0x2c`:** `[object_index, integer_medium × 2]`
- **`0x2f`:** `[object_index, integer_large, integer_medium]`
- **`0x30`:** `[object_index, point3d]`
- **`0x31`:** `[object_index, real, fixed_width_normal_16bit]`
- **`0x32`:** `[object_index, fixed_width_6bits, boolean]`
- **`0x33`:** `[object_index, object_index, integer_medium]`

### 5.4 Player, Roster & Vehicle Updates (`0x07`–`0x0a`, `0x0d`, `0x1a`, `0x21`–`0x2a`)

- **`0x07` (Player Add / Sync, `77`b):** `[integer_small (machine slot), integer_large (player datum), player_index, integer_large (player info)]`
- **`0x08` (Player Unit / Vehicle / Weapon Bind):** `[player_index, object_index (biped), integer_large, object_index (parent/vehicle), integer_medium, object_index × 4 (weapon slots), integer_medium (active weapon idx), integer_medium × 2]` — In `haloce.exe` `FUN_0047a7b0`, each weapon `object_index` must already exist on the client (send `0x20` creates **before** `0x08`, then `0x1b` to activate).
- **`0x09` (Unit Vehicle Enter / Exit, `10`b):** `[object_index, boolean (is_exiting)]`
- **`0x0a` (Player / Unit Action Event, `87`b):** `[player_index, integer_large (sub-param), object_index (target), integer_medium (action type: 5=use, 6=swap, 7=pickup, 8/9=enter vehicle, 11=flip), integer_medium (seat/sub-param), object_index (secondary/replaced weapon)]` — In `haloce.exe` `FUN_0047ba50`, `sub-param == 0` dispatches to `FUN_0047bee0` (cases `5, 8, 9, 10, 11`; all other values, including `12`/`13`, hit `default:` and return `0` after writing `player + 0x24/0x28/0x2a`), while `sub-param != 0` dispatches to `FUN_0047bd80` (weapon swap/pickup cases `6, 7`).
- **`0x0d` (Client Input Update, `H_0D`):** `[update_tick_count (5b), control_flags (10b), real (yaw), real (pitch), digital_throttle (4b), fixed_width_1bit (1b), fixed_width_weapon_index (3b), fixed_width_grenade_index (2b), integer_medium (16b)]`
- **`0x1a` (Player Team Change):** `[integer_small, integer_small]`
- **`0x21` (Server Info & Initial Roster, 11 fields):**
  - `[0]` `network_game_name` (Kind 6: 7-bit len + UTF-16LE, max 64 chars)
  - `[1]` `network_map` (Kind 9: `[integer_large (32b), map_name (8-bit len + ASCII, max 128)]`)
  - `[2]` `game_variant` (Kind 9: `[description (5-bit len + UTF-16LE, max 24), integer_large (32b), universal_variant (24 fields, 484b: bool, u8×3, 9b flags, u32, bool, u8×3, u32×4, real, u32×5, u8, u32, bool, u32), game_engine_variant (56 × u8 = 448b), game_variant_flags (1b)]`; see [HALO_CE_GAMEPLAY_SPEC.md](../gameplay/HALO_CE_GAMEPLAY_SPEC.md) §5.3 for the full field-by-field layout and union structs.
  - `[3..4]` `integer_small × 2` (server state, `max_players`)
  - `[5..6]` `integer_medium × 2` (flags/password word, `current_player_count`)
  - `[7]` `network_game_players` (Kind 8 array, 16 × `network_player`: `[name (4-bit len + UTF-16LE, max 12), integer_medium × 2, integer_small × 4 (machine_index, controller_index, team, player_list_index)]`)
  - `[8..10]` `integer_large × 3`
- **`0x22` (Protocol Params):** `[integer_small, parameters_protocol_array]`
- **`0x23` (Local Player Position, `FUN_004e8ca0` / `FUN_004ea2c0` / `FUN_004ea260` / `FUN_004ea900`):** `[local_player_update_sequence_number (5b), update_id (6b), point3d (96b abs; 3b mask + axes when hf=1)]`. The 5-bit `local_player_update_sequence_number` uses a mod-32 half-range sliding window (`delta` in `1..15` accepted, duplicates/out-of-window discarded). There is **no position-error threshold**: once accepted, `FUN_004ea900` unconditionally looks up `starting_update` for `update_id`, overwrites the local biped position with the server's `0x23` position, and replays all unacknowledged inputs forward (`FUN_00565a70` + `FUN_0055c560`).
  - **Server cadence & `update_id` (verified in `captures/halo_move.pcap`):** `haloceded.exe` sends `0x23` unconditionally once every **15 ticks (`500 ms` = 2 Hz)**, NOT on every `0x0d`. Every captured `0x23` (38/38) carries `update_id = N - 1` (one tick behind the most recent `0x0d` `update_id = N`) and the authoritative position from tick `N - 1`.
  - **Ground movement integration (`FUN_00560490` / `FUN_00562490`, verified in `captures/halo_move.pcap`):** Horizontal velocity ramps toward desired velocity by `0.32 / 30` wu/tick (`GROUND_ACCEL_PER_TICK`), with max forward speed `0.075` wu/tick (`2.25` wu/s) and back/strafe speed `2.0 / 30` wu/tick (`2.0` wu/s), matching `haloceded.exe` (`0.44867` vs `0.44838` over 9 ticks, `0.075` steady-state).
- **`0x24` (Local Vehicle Physics):** `[local_player_update_sequence_number, update_id, object_index, locality_reference_position, translational_velocity, angular_velocity, fixed_width_normal_8bit × 2 (40b PC / 16b legacy each)]`
- **`0x25` / `0x26` (`H_ACT`, `0x26` has `max_count = 16`):** `[update_tick_count, control_flags, fixed_width_normal_8bit (40b PC / 16b legacy), digital_throttle, fixed_width_1bit, fixed_width_weapon_index, fixed_width_grenade_index]`
  - **Client movement gate (`haloce.exe`):** `FUN_00476c30()` (normal-tick local player movement → `FUN_00566eb0()`) is gated behind `FUN_00475c90()`, which returns `0` while `DAT_00692ea0` remains `-1`. Only the `0x26` handler (`FUN_004dd160`) calls `FUN_00476070()` to advance `DAT_00692ea0` to `update_id`. Sending `element_count = 0` is sufficient for a single local player's movement because `FUN_004dd160` zero-pads any missing slots up to `*(short *)(param_1 + 0xcf4)` before calling `FUN_00476070()`. During live play, `0x26` is sent unreliable at 30 Hz (`33.3 ms`) after an initial reliable `0x26` (`hf = 0`).
- **`0x27` (`H_RPOS`):** `[locality_reference_position]`
- **`0x28` (`H_RPOS`):** `[object_index, locality_reference_position, translational_velocity, angular_velocity, fixed_width_normal_8bit × 2 (40b PC / 16b legacy each)]`
- **`0x29` (`H_RP`):** Same 7 leading action fields as `0x25` + `[locality_reference_position]`
- **`0x2a` (`H_RP`):** Same 7 leading action fields as `0x25` + `[object_index (vehicle), locality_reference_position, translational_velocity, angular_velocity, fixed_width_normal_8bit × 2 (40b PC / 16b legacy each)]`

### 5.5 Combat, Killfeed & HUD Events (`0x06`, `0x0b`, `0x0c`, `0x0e`, `0x18`)

- **`0x06` (HUD Item / Pickup Notification, Unicast):** `[definition_index (32b), integer_small (8b), integer_medium (16b)]`
- **`0x0b` (Damage / Hit Event, `209`b):** `[integer_large, object_index, damage_data_flags (8b), vector3d (96b), real, real]`
- **`0x0c` (Unit Health/Shield/State):** `[object_index, boolean × 7, integer_medium, real, vector2d, integer_large]`
- **`0x0e` (Player 2-Slot Counter Delta, `37`b):** `[player_index, integer_medium (slot 0..1), integer_medium (delta)]`
- **`0x18` (Multiplayer Kill / Death / Betrayal / HUD Event, `69`b, Unicast):** `[player_index (5b), event_id (32b), target_handle (32b)]`

#### Default `0x18` `event_id` Table (`ui\multiplayer_game_text`)

| `event_id` | Verbatim String | Team Remap |
| --- | --- | --- |
| `0x00` | `Welcome %s` | — |
| `0x01` | `%s died` | — |
| `0x02` | `%s was killed by the guardians` | — |
| `0x03` | `%s was killed by a vehicle` | — |
| `0x04` | `%s was killed by %s` | — |
| `0x05` | `%s was betrayed by %s` | — |
| `0x06` | `%s committed suicide` | — |
| `0x07` | `Double Kill!` | `0x10` (`Double Kill! (%d)`) |
| `0x08` | `You killed %s` | `0x13` (`You killed %s (%d)`) |
| `0x09` | `Triple Kill!` | `0x0f` (`Triple Kill! (%d)`) |
| `0x0a` | `Killtacular!` | `0x0e` (`Killtacular! (%d)`) |
| `0x0b` | `You are on a killing spree!` | `0x12` (`You are on a killing spree! (%d)`) |
| `0x0c` | `Running Riot!` | `0x11` (`Running Riot! (%d)`) |
| `0x0d` | `You betrayed %s` | — |
| `0x17` | `You are the odd man out` | — |
| `0x18` | `You are out of lives` | — |
| `0x19` | `Rejoin in %d` | — |
| `0x1a` | `Waiting for space to clear` | — |
| `0x1b` | `You quit out of the game` | — |
| `0x1c` | `%s quit` | — |
| `0x1d` | `Hold "%s" for score` | — |
| `0x1e` | ` Remaining` | — |
| `0x1f` | `You were telefragged` | — |

Gametype overrides: **Race** uses `0x16` (lap/flag progress), `0x20`–`0x25` (lap/flag events), and `0x26` (`new best lap time %.2f.`). **CTF** uses `0x2d` on flag round reset/switch. **King/Oddball** uses `0x26` on objective timer/state changes.

### 5.6 Chat (`0x0f`), Scoreboards (`0x10`–`0x15`), Ping (`0x34`–`0x35`), MOTD (`0x36`) & RCON (`0x37`–`0x38`)

- **`0x0f` (HUD / Chat Text):** `[channel (8b), sender_player_index (8b, 0xff=server), hud_chat_message_ptr (UTF-16LE)]`. `header_flag` must be `0`. Channel values: `0` = All (broadcast), `1` = Team, `2` = Vehicle, `3` = Server chat (`"%S"`), `4` = System / HUD notification.
- **`0x10` (Slayer Scoreboard):** `[slayer_score_array (16 × u32), slayer_score_array (16 × u32)]`
- **`0x11` (CTF Scoreboard, `H_CTF`):** `[ctf_score_array (2 × u32), integer_small (8b)]`
- **`0x12` (Oddball Scoreboard):** `[oddball_score_array (16 × u32) × 3]`
- **`0x13` (King of the Hill Scoreboard):** `[king_score_array (16 × u32), integer_large (32b)]`
- **`0x14` (Race Scoreboard):** `[race_score_array (16 × u32) × 3, integer_large (32b), integer_large (32b)]`
  *(All 5 scoreboard arrays use Kind 8: full sync = `count × 32` bits; delta sync = `count`-bit presence mask + `32` bits per changed element.)*
- **`0x15` (Player Scoreboard / Stats, `H_PSTAT`):** `[integer_medium × 14, integer_large, boolean, real]` (`289`b + optional `5`b `player_index` header).
  - **Speed multiplier (`player + 0x6c`) & `field[14]` (`player + 0x88`):** `haloce.exe` initializes `player + 0x6c = 0x3f800000` (`1.0f`) on create/reset in `FUN_00476340`, `FUN_00476500`, and `FUN_0045cdd0`. When `0x15` is received, `FUN_00469840` unconditionally copies the unpacked 40-byte stats struct into the player slot: `field[14]` (`+0x1c` in struct) → `player + 0x88`, `field[15]` (`bool`, `+0x20`) → `player + 0x8c`, and **`field[16]` (`float32`, `+0x24`) → `player + 0x6c` (`psVar5 + 0x36`)**. Sending `field[16] = 0.0f` overwrites the initialized `1.0f` and causes `FUN_00560490` to multiply all horizontal velocity by `0.0f`. Verified in `captures/halo_normal_join.pcap` frame 10 (`bits 6182..6276`): immediately after the zero-initialized full `0x15` (`bit 5881`), `haloceded.exe` sends a delta `0x15` (`hf = 1`, 17-bit presence mask `0x14000` = fields `14` and `16`, `player_index = 1`) setting `field[14] = 0xffffffff` and `field[16] = 0x3f800000` (`1.0f`).
  - *(Other `player + 0x6c` writers in `haloce.exe`: `FUN_0046f010` Oddball carrier speed `1.0f`/`1.25f`/`0.75f`, `FUN_00470ec0` `1.0f`/`1.1f`/`1.2f`, and `FUN_00472000` clamped `0.9f..1.5f`.)*
- **`0x34` (Player Ping):** `[integer_small]`
- **`0x35` (Batch Player Ping, `max_count = 16`):** `[integer_small, integer_large]`
- **`0x36` (MOTD):** `[motd_text (max 255B ASCII)]`
- **`0x37` (RCON Request, Client → Server):** `header_flag = 0` (mandatory), `rcon_password` (4b len + ASCII, max 8), `rcon_command` (7b len + ASCII, max 64). Server checks `sv_rcon_password` non-empty, plain `strcmp` password match, and non-empty command.
- **`0x38` (RCON Response, Server → Client):** `header_flag = 0`, `rcon_response` (7b len + ASCII, max 80, single packet, truncated to 80 bytes).

---

## 6. Implementation Checklists

### 6.1 Minimum Viable Client Checklist

- [ ] Implement UDP demux (`;` `gcd`, `\` QR1, `0xFE 0xFD` QR2, `0xFE 0xFE` GT2 control/escape) and GT2 encryption + CRC-32.
- [ ] (Optional) Implement SB2 TCP `28910` server browser (`sb2_derive_key` + `sb2_decrypt_byte`) and direct QR2 UDP `2302` query (`FE FD 00 <nonce> FF FF FF`).
- [ ] Compute the dynamic `.map` checksum (§3.2) and cyclically XOR it with the join challenge.
- [ ] Build the 72-byte CD-key `response` string (§2.5) and send Channel 0 `0x0e` join request.
- [ ] Handle Channel 0 `message_server_machine_rejected_packet` codes `0x00`–`0x07` before the 1000 ms teardown.
- [ ] Process Channel 1 `0x22` and `0x21`, load map, and send Channel 0 class `5` ready packet.
- [ ] Track world objects from `0x1c`–`0x20` (delete on `0x00`), players from `0x07`/`0x08`, combat/HUD from `0x18`, chat from `0x0f`, and scoreboards from `0x10`–`0x15`.
- [ ] Stream `0x0d` input updates during `game_engine_state == 0`; pause `0x0d` on `0x16` (`1`/`2`/`3`).
- [ ] On mid-session Channel 1 `0x21` + Channel 0 `0x0a`, reset entity/delta/scoreboard/roster baselines and re-send ready **without** dropping GT2.
- [ ] On `0x17` (`sv_map_reset`), reset local scoreboard/entity state on the current map.

### 6.2 Minimum Viable Server Checklist

- [ ] Listen on UDP `2302` with full demultiplexer (`;`, `\`, `0xFE 0xFD`, `0xFE 0xFE`).
- [ ] Implement QR2 `PACKET_QUERY` (`0x00`), `PACKET_CHALLENGE` (`0x01` with `gsseckey` + GameSpy Base64), and periodic `PACKET_HEARTBEAT` (`0x03`) to `s1.master.hosthpc.com:27900`.
- [ ] (Optional) Implement `gcd` UDP `29910` `"gamespy"`-XORed auth (`\auth\`, `\disc\`, `\uon\`/`\uoff\`, `\ucount\`, 2000 ms retry, 3-attempt fail-open).
- [ ] After GT2 connect accept, send Channel 0 0x04 (message_server_new_client_challenge_packet, class 2) with the join challenge string and map_name.
- [ ] Validate Channel 0 `0x0e` (server state, `.map` checksum, 16-byte hash, password, slot availability, bans). Emit Channel 0 rejection `0x00`–`0x07` + 1000 ms delayed GT2 close on failure.
- [ ] Mark client slot connected (bit `1`), send Channel 1 `0x22` (2-bit counter `0..3`), Channel 1 `0x21` (server info + 16-slot roster), and Channel 0 0x0a confirmation (message_server_begin_game_packet, class 2).
- [ ] Wait for Channel 0 class `5` ready packet, mark client ready (bit `2`), ensure `server_state = 1`.
- [ ] Send Channel 1 `0x36` (MOTD), `0x1c`–`0x20` (active world objects), `0x07`/`0x15`/`0x08` (existing players), and active scoreboard (`0x10`–`0x14`).
- [ ] Broadcast `0x07`/`0x15` for the new player to others, spawn their biped with `0x1d` + `0x08`.
- [ ] Process `0x0d` inputs and stream `0x23`/`0x26`/`0x29`/`0x2a` state updates.
- [ ] Implement `0x16` (`1` → `7.0s` → `2` → `5.0s` → `3`) and mid-session map rotation via Channel 1 `0x21` + Channel 0 `0x0a` without dropping GT2.

---

## Appendix A: Cross-References & Source Documents

| Area | Source Document(s) |
| --- | --- |
| UDP socket layer, demux, GT2 framing | [01_socket_layer.md](01_socket_layer.md), [08_pregame_join_packets.md](08_pregame_join_packets.md) |
| Bitstream read/write helpers (LSB-first) | [02_bitstream.md](02_bitstream.md) |
| Dynamic `.map` checksum (`0x7B309554` bloodgulch) | [29_map_checksum.md](29_map_checksum.md) |
| RCON `0x37` / `0x38` | [30_rcon_37_and_38.md](30_rcon_37_and_38.md) |
| HUD, chat `0x0f`, stats `0x15`, ping `0x34`/`0x35` | [34_hud_and_killfeed_events.md](34_hud_and_killfeed_events.md) |
| Master `0x00`–`0x38` index, `0x0e` vs `0x18` | [35_master_protocol_index_and_kill_events.md](35_master_protocol_index_and_kill_events.md) |
| Message `0x18` enum table & verbatim strings | [36_event_18_enum_table.md](36_event_18_enum_table.md), [37_hud_string_extraction.md](37_hud_string_extraction.md) |
| World objects, vehicles & remaining schemas | [38_world_objects_and_vehicles.md](38_world_objects_and_vehicles.md), [39_unknown_messages_batch1.md](39_unknown_messages_batch1.md), [40_unknown_messages_batch2.md](40_unknown_messages_batch2.md) |
| PGCR `0x16`, `sv_map_reset` `0x17`, map rotation | [41_map_rotation_and_postgame.md](41_map_rotation_and_postgame.md) |
| Codecs (`grenade_counts`, `object_change_colors`, `digital_throttle`), `0x0b`/`0x0c` | [42_codec_unpack_and_final_index.md](42_codec_unpack_and_final_index.md) |
| Kick/ban/reject reason codes `0x00`–`0x07` | [43_kick_ban_reject_reasons.md](43_kick_ban_reject_reasons.md) |
| QR2/SB2 server browser & master queries | [44_server_browser_and_master_queries.md](44_server_browser_and_master_queries.md) |
| `gcd` CD-key auth, `gsseckey`, SB2 EnctypeX | [45_cdkey_validation.md](45_cdkey_validation.md), [46_gamespy_crypto_and_cdkey_hash.md](46_gamespy_crypto_and_cdkey_hash.md) |
| Post-`0x0e` acceptance, world snapshot, first spawn | [47_server_join_and_initial_snapshot.md](47_server_join_and_initial_snapshot.md) |

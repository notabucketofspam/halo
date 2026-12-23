# Halo CE Network Protocol Specification

**Status:** Clean-Room Reference Specification  
**Target:** Halo: Combat Evolved PC Retail / Dedicated Server (`haloceded.exe`, build 1.0.10 / protocol version `0x261` map format)  
**Scope:** End-to-end wire protocol covering UDP transport demultiplexing, GameSpy discovery and CD-key authentication, session lifecycle, bitstream codecs, all 57 bitstream messages (`0x00`–`0x38`), and minimum viable client/server checklists.

> **Convention:** All normative text uses neutral specification terminology. Binary virtual addresses and reverse-engineering trace references are consolidated in [Appendix A: Cross-References & Source Documents](#appendix-a-cross-references--source-documents).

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

### 1.2 GT2 UDP Encryption & Reliability

1. **Receive Buffer:** Implementations should allocate a 65,535-byte (`0xFFFF`) UDP receive buffer. `WSAECONNRESET` triggers connection teardown handling; `WSAEMSGSIZE` is ignored.
2. **Encryption & Integrity:** After a GT2 connection is established, game payloads are encrypted on the wire and protected by a trailing **4-byte CRC-32**.
3. **Channels:**
   - **Channel 0 (Pre-Game / Reliable Control):** Carries 12-bit-framed `network_game_messages_group` packets (join request `0x0e`, server acceptance/rejection, ready notification, and mid-session map rotation `0x21`).
   - **Channel 1 (Reliable In-Game Bitstream):** Carries bitstream messages (`0x00`–`0x38`) for world snapshots, player lifecycle, chat, scoreboards, RCON, MOTD, and game-engine state transitions.
   - **Channel 2 (In-Game State Updates):** Carries high-frequency bitstream state updates (e.g., `0x0d` client inputs, `0x23`/`0x26`/`0x29`/`0x2a` player updates).
4. **Priority & Reliability:** Control and lifecycle messages are sent reliably at priority `3` (RCON `0x38` uses priority `9`).

### 1.3 Channel 0 Outer Framing (12-Bit Header)

Every decrypted Channel 0 game packet body (with the trailing 4-byte CRC-32 already stripped) begins with a **16-bit little-endian outer header** containing a 12-bit length and 4-bit flags nibble:

- **Bits `0..11` (`hdr & 0x0FFF`):** `body_length` in bytes.
- **Bits `12..15` (`hdr >> 12`):** 4-bit framing flags/channel nibble (`0xC` = `0b1100` for reliable pre-game control frames).

Because the outer length prefix is **12 bits** wide, the inner message payload is shifted right by 4 bits (one nibble) relative to byte boundaries. Realign LSB-first before parsing:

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
- `s[0..255]`: permutation initialized to `0..255`, shuffled from `i = 255` down to `0` using the derived key.
- `s[0x100] = s[1]`, `s[0x101] = s[3]`, `s[0x102] = s[5]`, `s[0x103] = s[7]`, `s[0x104] = s[0]`.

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
4. **Server Entries:** Repeated server records terminated by sentinel IP `0xFF 0xFF 0xFF 0xFF`.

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
| `0x00` | `bytes` | `16` | 16-byte challenge/key hash. |
| `0x10` | `wchar_t` BE | `9` | Server password (`wchar_t[9]`, 18 bytes). |
| `0x22` | `bytes` | `73` | Null-terminated 72-byte GameSpy CD-key `response` string. |
| `0x6B` | `bytes` | `1` | Player flag / team byte. |
| `0x6C` | `wchar_t` BE | `12` | Player name (`wchar_t[12]`, 24 bytes). |
| `0x84` | `uint16` BE | `2` | Player color / metadata. |
| `0x88` | `bytes` | `4` | 4-byte metadata. |
| `0x8C` | `uint32` BE | `1` | Dynamic map checksum XORed with the join challenge. |

Server validation order:
1. Server state must be `0` (loading) or `1` (active), and accepting clients.
2. If client slot already has bit `1` (`0x02`) set, ignore as duplicate join.
3. Dynamic `.map` checksum (see §3.2) must match payload offset `0x8C`; else reject with `0x00`.
4. 16-byte key/hash must match; else reject with `0x01`.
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

The resulting `uint32` (e.g., `bloodgulch.map` = `0x7B309554`, `beavercreek.map` = `0x07B3876A`, `boardingaction.map` = `0xF4DEEF94`, `sidewinder.map` = `0xBD95CF55`) is cyclically XORed with the join challenge string and transmitted big-endian in `0x0e`.

### 3.3 Server Acceptance, Initial World Snapshot & First Spawn

```mermaid
sequenceDiagram
    participant C as Client
    participant S as Server
    C->>S: Ch0 0x0e (join request, class 3)
    Note over S: Validate checksum, hash, password, slots, bans
    S->>C: Ch1 0x22 (protocol parameters, 2-bit counter 0..3)
    S->>C: Ch1 0x21 (server info & 16-slot initial roster)
    S->>C: Ch0 class 3 pre-game confirmation
    Note over C: Load map & precache assets
    C->>S: Ch0 class 5 ready packet
    Note over S: Mark client slot ready (bit 2 / 0x04); set server_state = 1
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
3. It sends a Channel 0 framed **`0x21`** (flags nibble `0xC`, priority 3) unicast to every connected client with the new map name and game variant.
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
- **Base Message Header (7 bits):**
  - Bit `0` (1 bit): `header_flag` (`0` = no per-element header / full sync, `1` = include message header table). Note: `0x0f` chat and `0x37` RCON **require** `header_flag = 0`.
  - Bits `1..6` (6 bits): `message_type` (`0x00`–`0x38`).
- **`max_count` Arrays:** If a message descriptor has `max_count > 1` (e.g., `0x26` and `0x35`, both `16`), an `element_count` field follows the 7-bit base header.
- **Presence Bitmasks:** For delta-encoded array fields (such as `object_change_colors`), full sync (`prev == NULL`) writes all elements with no mask. Delta sync (`prev != NULL`) writes a `count`-bit presence bitmask followed only by changed elements.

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
| `player_index` | `5` bits | Player slot index (`0..31`). |
| `local_player_update_sequence_number` | `5` bits | 5-bit local sequence number. |
| `update_tick_count` | `5` bits | 5-bit tick delta. |
| `fixed_width_6bits` | `6` bits | Raw 6-bit unsigned value (`0..63`). |
| `update_id` | `6` bits | 6-bit update ID. |
| `grenade_counts` | `6` bits | Delta-suppressed if unchanged. High 3 bits = `frag` (`val >> 3`), low 3 bits = `plasma` (`val & 7`). |
| `integer_small` / `damage_data_flags` | `8` bits | Raw 8-bit integer / bitmask. |
| `object_index` | `9` bits | World object table index (`0..511`). |
| `control_flags` | `15` bits | Unit control button bitmask (fire, jump, crouch, reload, etc.). |
| `integer_medium` | `16` bits | Raw 16-bit integer. |
| `fixed_width_normal_8bit` | `16` bits | Quantized 3D unit normal (8-bit components). |
| `fixed_width_normal_16bit` | `16` bits | Quantized unit normal (16-bit). |
| `integer_large` / `definition_index` | `32` bits | Raw 32-bit integer / tag definition ID. |
| `real` | `32` bits | IEEE-754 single-precision float. |
| `time` | `32` bits | Delta-suppressed raw 32-bit tick/time value (0 bits if unchanged). |
| `translational_velocity` | `48` bits | 3 × 16-bit quantized floats, range `[-100.0, +100.0]`. |
| `angular_velocity` | `48` bits | 3 × 16-bit quantized floats, range `[-8.0, +8.0]`. |
| `vector2d` | `64` bits | 2 × 32-bit IEEE-754 floats. |
| `locality_reference_position` | `75`b abs / `1+30`b delta | 75-bit absolute position, or 1-bit flag + 30-bit delta from reference. |
| `point3d` / `vector3d` | `96` bits | 3 × 32-bit IEEE-754 floats. |
| `object_change_colors` | `384`b full / `12+32×k`b delta | 12 × `real` (4 color slots × 3 RGB floats). Full sync has no mask; delta sync prefixes a 12-bit presence mask. |
| `rcon_password` (Kind 5 ASCII) | `4 + 8×len` bits | Length `0..8`, raw ASCII bytes, no wire NUL. |
| `rcon_command` (Kind 5 ASCII) | `7 + 8×len` bits | Length `0..64`, raw ASCII bytes, no wire NUL. |
| `rcon_response` (Kind 5 ASCII) | `7 + 8×len` bits | Length `0..80`, raw ASCII bytes, no wire NUL. |
| `motd_text` (Kind 5 ASCII) | `var` (max 255B) | ASCII string, up to 255 bytes. |
| `hud_chat_message_ptr` (Kind 10) | `var` | UTF-16LE wide string. |
| `parameters_protocol_array` | `var` | Up to 64 × `integer_large` (32-bit) entries. |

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
| `0x31` | `49` | `1` | *(empty)* | `3` | Object float + 16-bit normal state update (`57`b). |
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
| `H_VEH` (`26`b+`time`) | `0x05` | `integer_small` (`8`b), `integer_small` (`8`b), `object_index` (`9`b), `time` (`32`b), `boolean` (`1`b) |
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
- **`0x05` (`H_VEH`):** `[boolean, locality_reference_position, translational_velocity, angular_velocity, fixed_width_normal_8bit, fixed_width_normal_8bit]`
- **`0x1b` (Active Weapon):** `[object_index (unit), object_index (weapon), boolean]`
- **`0x1c` (Large Entity):** `[definition_index, object_index × 6, integer_small, point3d, fixed_width_normal_8bit × 2, translational_velocity, angular_velocity]` (field order: def, obj, `int16`, player, obj×5, `int8`, point3d, norm×2, lin_vel, ang_vel)
- **`0x1d` (Unit/Biped Create):** `[definition_index, object_index, integer_medium, player_index, object_index, fixed_width_normal_8bit × 2, object_change_colors, boolean, fixed_width_6bits, integer_small, point3d, translational_velocity, grenade_counts, fixed_width_3bits, fixed_width_6bits, boolean]`
- **`0x1e` (Vehicle/Object Create):** `[definition_index, object_index, integer_medium, player_index, object_index, fixed_width_normal_8bit × 2, angular_velocity, integer_small, locality_reference_position, translational_velocity]`
- **`0x1f` (Item/Equipment Create):** `[definition_index, object_index, integer_medium, player_index, object_index, integer_large, fixed_width_normal_8bit × 2, integer_small, point3d, translational_velocity, angular_velocity]`
- **`0x20` (Weapon Create):** `[definition_index, object_index, integer_medium, player_index, object_index, integer_large, fixed_width_normal_8bit × 2, integer_small, point3d, translational_velocity, integer_medium × 2, fixed_width_6bits, integer_medium × 2]`
- **`0x2b` / `0x2d` / `0x2e`:** `[object_index, integer_medium × 3]`
- **`0x2c`:** `[object_index, integer_medium × 2]`
- **`0x2f`:** `[object_index, integer_large, integer_medium]`
- **`0x30`:** `[object_index, point3d]`
- **`0x31`:** `[object_index, real, fixed_width_normal_16bit]`
- **`0x32`:** `[object_index, fixed_width_6bits, boolean]`
- **`0x33`:** `[object_index, object_index, integer_medium]`

### 5.4 Player & Vehicle Updates (`0x22`, `0x24`–`0x2a`)

- **`0x22` (Protocol Params):** `[integer_small, parameters_protocol_array]`
- **`0x24` (Local Vehicle Physics):** `[local_player_update_sequence_number, update_id, object_index, locality_reference_position, translational_velocity, angular_velocity, fixed_width_normal_8bit × 2]`
- **`0x25` / `0x26` (`H_ACT`, `0x26` has `max_count = 16`):** `[update_tick_count, control_flags, fixed_width_normal_8bit, digital_throttle, fixed_width_1bit, fixed_width_weapon_index, fixed_width_grenade_index]`
- **`0x27` (`H_RPOS`):** `[locality_reference_position]`
- **`0x28` (`H_RPOS`):** `[object_index, locality_reference_position, translational_velocity, angular_velocity, fixed_width_normal_8bit × 2]`
- **`0x29` (`H_RP`):** Same 7 leading action fields as `0x25` + `[locality_reference_position]`
- **`0x2a` (`H_RP`):** Same 7 leading action fields as `0x25` + `[object_index (vehicle), locality_reference_position, translational_velocity, angular_velocity, fixed_width_normal_8bit × 2]`

### 5.5 Combat, Killfeed & HUD Events (`0x0b`, `0x0c`, `0x0e`, `0x18`)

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
- **`0x10`–`0x14` (Mode Scoreboards):** `0x10` Slayer, `0x11` CTF, `0x12` Oddball, `0x13` King of the Hill, `0x14` Race.
- **`0x15` (Player Scoreboard / Stats, `H_PSTAT`):** `[integer_medium × 14, integer_large, boolean, real]` (`289`b + optional `5`b `player_index` header).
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
- [ ] On mid-session Channel 0 `0x21`, reset entity/delta/scoreboard/roster baselines and re-send ready **without** dropping GT2.
- [ ] On `0x17` (`sv_map_reset`), reset local scoreboard/entity state on the current map.

### 6.2 Minimum Viable Server Checklist

- [ ] Listen on UDP `2302` with full demultiplexer (`;`, `\`, `0xFE 0xFD`, `0xFE 0xFE`).
- [ ] Implement QR2 `PACKET_QUERY` (`0x00`), `PACKET_CHALLENGE` (`0x01` with `gsseckey` + GameSpy Base64), and periodic `PACKET_HEARTBEAT` (`0x03`) to `s1.master.hosthpc.com:27900`.
- [ ] (Optional) Implement `gcd` UDP `29910` `"gamespy"`-XORed auth (`\auth\`, `\disc\`, `\uon\`/`\uoff\`, `\ucount\`, 2000 ms retry, 3-attempt fail-open).
- [ ] Validate Channel 0 `0x0e` (server state, `.map` checksum, 16-byte hash, password, slot availability, bans). Emit Channel 0 rejection `0x00`–`0x07` + 1000 ms delayed GT2 close on failure.
- [ ] Mark client slot connected (bit `1`), send Channel 1 `0x22` (2-bit counter `0..3`), Channel 1 `0x21` (server info + 16-slot roster), and Channel 0 class `3` confirmation.
- [ ] Wait for Channel 0 class `5` ready packet, mark client ready (bit `2`), ensure `server_state = 1`.
- [ ] Send Channel 1 `0x36` (MOTD), `0x1c`–`0x20` (active world objects), `0x07`/`0x15`/`0x08` (existing players), and active scoreboard (`0x10`–`0x14`).
- [ ] Broadcast `0x07`/`0x15` for the new player to others, spawn their biped with `0x1d` + `0x08`.
- [ ] Process `0x0d` inputs and stream `0x23`/`0x26`/`0x29`/`0x2a` state updates.
- [ ] Implement `0x16` (`1` → `7.0s` → `2` → `5.0s` → `3`) and mid-session map rotation via Channel 0 `0x21` without dropping GT2.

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

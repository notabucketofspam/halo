# 09 — Server Receive Callback, Frame 8 (`0x0e`), and Frame 10 (`0x1a`)

This document traces the server-side GT2 receive pipeline in `haloceded.exe` (image base `0x00400000`, `x86:LE:32:default`) and gives the complete wire format of Frames 7, 8, and 10 from `docs/sample_packets.tsv`.

---

## 1. GT2 Receive Pipeline (`FUN_00534240` → `FUN_004cc620`)

1. **`GT2_HandleReliableAppMsg` (`0x00532040`)** and **`net_handle_game_packet` (`0x00531f90`)** decrypt the payload (`FUN_00531de0`), verify the trailing 32-bit CRC (`FUN_004bc540` / `FUN_004bc550`), and invoke `FUN_00534240(conn, buf, len, reliable)`.
2. **`FUN_00534240`** increments the connection reference counters and calls the registered GT2 receive callback at `*(code **)(conn + 0x2c)`.
3. **`FUN_004cbb70`** iterates connected clients and calls **`FUN_004cbc40(server, client)`**, which reads a **1-bit outer mode flag** (LSB-first) from the received bitstream (`DAT_006c8d00`):
   - **Bit `0` (`FUN_004cc270(server, 0)`):** Calls **`FUN_004c8c00(0xfff)`** to read a 16-bit LE sub-packet header `(length << 4) | flags`:
     - `flags` (low 4 bits): must satisfy `(flags & 3) == 0` and `((flags >> 2) & 3) == 3`, i.e., `flags == 0x0c` (`0b1100`).
     - `length` (upper 12 bits): sub-packet length in bytes (`<= 0xfff`).
     - Dispatches to **`FUN_004cc620(server, buf, length)`**, which reads `packet_type` from `buf[length - 1]` and validates it against `network_game_messages_group` (`0x005aa490`).
   - **Bit `1` (`FUN_004cc270(server, 1)`):** Calls **`FUN_004cc8f0(server, client)`**, which parses compressed/bitstream game messages (looping over `FUN_004d8fb0()` and switching on `*(uint32_t *)(msg + 4)` for cases `0x0d`, `0x0f`, `0x1a`, `0x34`, `0x37`).

### Meaning of the First 2 Bytes (Outer Frame Header)

After decryption and CRC32 stripping, the first 12 bits (byte 0 + low nibble of byte 1, LE) hold the outer frame byte length, and the high nibble of byte 1 holds the 4-bit framing nibble:

| Frame | Raw Bytes 0–1 | `body_len` (B) | `hdr_len` (12-bit LE) | High Nibble | Meaning |
| --- | --- | --- | --- | --- | --- |
| 7 | `22 c0` | `34` (`0x022`) | `34` | `0xc` | Reliable pre-game packet (`0x04`, length 32, flags `0xc`) |
| 8 | `9a c1` | `410` (`0x19a`) | `410` | `0xc` | Reliable pre-game join packet (`0x0e`, length 148, flags `0xc`) + trailing sub-packet |
| 9 | `70 29` | `368` | `2416` | `0x2` | Bitstream/settings frame (`FUN_004cc8f0` style; not `0x0c`-framed) |
| 10 | `0a c0` | `10` (`0x00a`) | `10` | `0xc` | Reliable client loaded message (`0x1a`, length 8, flags `0xc`) |

---

## 2. Frame 7 (`0x04` — Server Challenge & Map Name)

Shifting `body[1:]` right by 4 bits (LSB-first) aligns the inner sub-packet (`32` bytes):

| Shifted Offset | Size (B) | Type | Value in Sample |
| --- | --- | --- | --- |
| `0x00` | `2` | `uint16_t` LE | `0x020c` (`len=32`, `flags=0xc`) |
| `0x02` | `1` | `uint8_t` | `0x01` (packet version) |
| `0x03` | `17` | `char[17]` | `"rrskdvx"` (null-padded challenge string) |
| `0x14` | `11` | `char[]` | `"bloodgulch\0"` (map name) |
| `0x1f` | `1` | `uint8_t` | `0x04` (packet type) |

---

## 3. Frame 8 (`0x0e` — Client Join Game Request, `410` bytes)

Frame 8's outer frame is `410` bytes (`0x19a`). Shifting `body[1:]` right by 4 bits yields `408` bytes. The first sub-packet is `0x0e` (`message_client_join_game_request_packet`, handler `FUN_004ccb80`):

| Shifted Offset | Size (B) | Type | Field | Value in Sample |
| --- | --- | --- | --- | --- |
| `0x00` | `2` | `uint16_t` LE | Sub-packet header | `0x094c` (`len=0x94`=148, `flags=0xc`) |
| `0x02` | `1` | `uint8_t` | Version | `0x01` |
| `0x03` | `16` | `bytes[16]` | Key / hash (`local_94`, checked by `FUN_004cb0b0`) | `"message in a bot"` |
| `0x13` | `18` | `wchar_t[9]` BE | Server password (`local_84`) | `""` (all zeros) |
| `0x25` | `73` | `char[73]` | Machine / CD-key hash string | `"4486253cba68da6786359e7ff2c7b467650b627fa5bfd179baa5e5fae811658e7640e1b0\0"` |
| `0x6e` | `1` | `uint8_t` | Player flag / team byte | `0x04` |
| `0x6f` | `24` | `wchar_t[12]` BE | Player name (`local_26`) | `"4k my dude"` |
| `0x87` | `4` | `uint16_t[2]` BE | Player color / metadata | `0x0005, 0xffff` |
| `0x8b` | `4` | `bytes[4]` | Metadata | `00 00 ff ff` |
| `0x8f` | `4` | `uint32_t` BE | Network/game version (`local_4`) | `0x103b9142` |

### `cdkey_hash` Validation in `FUN_004ccb80`

In `FUN_004ccb80`:
- The server validates **version** (`local_4 == FUN_0048db50(...)`), **slot availability** (`FUN_004cb3f0()`), the **16-byte key/hash** (`local_94` vs `FUN_004cb0b0()`), **server password** (when `FUN_004cb200()` returns true), and **admission/ban checks** (`FUN_004c9f70()`, `FUN_004ca120()`).
- The 73-byte `cdkey_hash` field (`0x25..0x6d`) is **not** compared against Frame 7's `challenge` string (`"rrskdvx"`) inside `FUN_004ccb80` itself.

---

## 4. Frame 10 (`0x1a` — Client Loaded, `10` bytes)

Frame 10's outer frame is `10` bytes (`0x00a`). Shifting `body[1:]` right by 4 bits aligns the `8`-byte sub-packet:

| Shifted Offset | Size (B) | Type | Value in Sample | Meaning |
| --- | --- | --- | --- | --- |
| `0x00` | `2` | `uint16_t` LE | `0x008c` (`len=8`, `flags=0xc`) | Sub-packet header |
| `0x02` | `1` | `uint8_t` | `0x01` | Packet version |
| `0x03` | `4` | `bytes[4]` | `00 00 00 00` | Payload |
| `0x07` | `1` | `uint8_t` | `0x1a` | Packet type (`0x1a` = Class 5, handler `FUN_004cd230`) |

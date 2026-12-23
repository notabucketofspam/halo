# 12 — Client In-Game Updates & Keepalive/Timeout (`haloceded.exe`)

This document details the bit-1 bitstream message loop (`FUN_004cc8f0` → `FUN_004d8fb0`), the bit-level decoding of client-to-server in-game packets (Frame 17 and the repeating 5-byte Frames 18/21/22/24/26/29 from `docs/sample_packets.tsv`), and the server-side client timeout/disconnect logic (`FUN_004cbb70` / `FUN_004cb8a0` / `FUN_004c98f0`).

---

## 1. Bit-1 Bitstream Message Loop

In `FUN_004cbc40`, the server reads a **1-bit outer mode flag** (LSB-first) from `DAT_006c8d00` and calls `FUN_004cc270(server, mode)`:
- **`mode == 0`**: byte-aligned sub-packet framing (`FUN_004c8c00(0xfff)` → `FUN_004cc620`).
- **`mode == 1`**: compressed/bitstream game messages handled by **`FUN_004cc8f0(server, client)`**.

### `FUN_004cc8f0` (Message Loop)

1. Calls **`FUN_004d8f30()`**, which saves the current bitstream cursor (`bit_offset + byte_offset * 8 - min_bit`) and invokes **`FUN_004d9910(bs)`** to parse the message header. If `FUN_004d9910` returns `<= 0`, the cursor is rewound and `FUN_004cc8f0` returns.
2. Initializes the local message state (`local_108` pointing to the 0x20-byte header/metadata struct, `local_c4` pointing to the 0x84-byte payload buffer `local_88`, `count = 0`, flags `0x1c = 0`, `0x1d = 0`).
3. Loops:
   - Calls **`FUN_004d8fb0()`**, which calls **`FUN_004d9b10(msg)`** to read the message fields into the buffer according to the descriptor table `PTR_DAT_005573c0[msg_type]`. On success (`> 0`), it sets `piVar2[7] = 1` (offset `+0x1c`).
   - Switches on `*(uint32_t *)(msg + 4)` (`message_type`):
     - `0x0d`: `FUN_004cab70(server, &local_108)`
     - `0x0f`: `FUN_0049f580()`
     - `0x1a`: `FUN_0046ae90(client)`
     - `0x34`: `FUN_004cca60(server)` (updates player/machine latency at `psVar2 + 0x6e` using `FUN_004497b0() - *(int *)(server + 0x12c0)`)
     - `0x37`: `FUN_004d00e0(ecx, &local_108)`
   - Continues only while both `msg[0x1c] == 1` and `msg[0x1d] == 1` and `msg_index <= repeat_count` (`*(int *)(msg + 8)`).

### `FUN_004d9910` (Message Header Format, LSB-First)

| Field | Bits | Notes |
| --- | --- | --- |
| `header_flag` | `1` | Stored at `unaff_ESI[0]` (`0` or `1`). When `0`, `FUN_004d9b10` skips the per-field presence bitmap and treats all fields as present. |
| `message_type` | `6` | Stored at `unaff_ESI[1]`. Valid range `0..0x38` (`0..56`). Indexes `PTR_DAT_005573c0`. |
| *(optional)* | `1 + 2` | Only read if `DAT_00620a10 == 1` (adds 3 bits to `local_8`, making the base header 10 bits instead of 7). |
| `element_count` | `DAT_005574a7[max_count]` | Read only if `PTR_DAT_005573c0[msg_type]->max_count >= 2`; decoded value is `raw + 1`. |

### `FUN_004d9b10` (Message Body)

- If `header_flag == 0`: sets all `num_fields` (`descriptor + 0x20`) presence bytes to `1` and calls `FUN_004d9d30(bs, payload_buf)` if the descriptor's field-table bit size `**(int **)(descriptor + 0x1c) > 0`.
- If `header_flag == 1`: reads `num_fields` 1-bit presence flags via `bitstream_read_bool` before calling `FUN_004d9d30`.

---

## 2. Bit-by-Bit Decoding of Client In-Game Packets

All bytes below are decrypted game-packet bodies (CRC32 stripped). Bits are shown in **LSB-first** order within each byte, matching `docs/02_bitstream.md`.

### Outer 2-Byte Header Observation

Every one of these client-to-server packets starts with byte 1 = `0xb8` (`0001 1101` LSB-first):
- Byte 0 is the exact packet body length in bytes (`0x0c` = 12 B for Frame 17, `0x05` = 5 B for Frames 18/21/22/24/26/29).
- Bits `0..11` (12-bit LE): `0x80c` (2060) for Frame 17, `0x805` (2053) for the 5-byte frames.
- Bits `12..15`: `0xb` (`1011`).
- Bit `16` (first bit of byte 2): `1`, selecting the **bit-1 bitstream path** (`FUN_004cc270(server, 1)` → `FUN_004cc8f0`).

### Frame 17 (`0cb8290c0438125fa0fffff7`, 12 bytes / 96 bits)

| Byte | Hex | Bits (LSB→MSB) |
| --- | --- | --- |
| 0 | `0x0c` | `00110000` |
| 1 | `0xb8` | `00011101` |
| 2 | `0x29` | `10010100` |
| 3 | `0x0c` | `00110000` |
| 4 | `0x04` | `00100000` |
| 5 | `0x38` | `00011100` |
| 6 | `0x12` | `01001000` |
| 7 | `0x5f` | `11111010` |
| 8 | `0xa0` | `00000101` |
| 9 | `0xff` | `11111111` |
| 10 | `0xff` | `11111111` |
| 11 | `0xf7` | `11101111` |

- `rest (from bit 16)`: `10010100 00110000 00100000 00011100 01001000 11111010 00000101 11111111 11111111 11101111`
- `rest (from bit 17)`: `0010100001100000010000000011100010010001111101000000101111111111111111111101111`

### Repeating 5-Byte Frames (18, 21, 22, 24, 26, 29)

| Frame | Hex | Byte 0 (Len) | Byte 1 | Byte 2 | Byte 3 (Counter) | Byte 4 (Trailing) | Byte 3..4 (LSB→MSB) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 18 | `05b80110a0` | `0x05` | `0xb8` | `0x01` | `0x10` | `0xa0` | `00001000 00000101` |
| 21 | `05b8012024` | `0x05` | `0xb8` | `0x01` | `0x20` | `0x24` | `00000100 00100100` |
| 22 | `05b801302c` | `0x05` | `0xb8` | `0x01` | `0x30` | `0x2c` | `00001100 00110100` |
| 24 | `05b8014038` | `0x05` | `0xb8` | `0x01` | `0x40` | `0x38` | `00000010 00011100` |
| 26 | `05b80150d4` | `0x05` | `0xb8` | `0x01` | `0x50` | `0xd4` | `00001010 00101011` |
| 29 | `05b8016090` | `0x05` | `0xb8` | `0x01` | `0x60` | `0x90` | `00000110 00001001` |

- Byte 3 increments by `0x10` on every frame (`0x10, 0x20, 0x30, 0x40, 0x50, 0x60`). Because the LSB-first bitstream shifts values by 4 bits after the 12-bit outer framing/flags field, the upper nibble of byte 3 is the low 4 bits of a sequentially incrementing counter (wrapping into byte 4).
- Byte 4 changes across each frame (`0xa0, 0x24, 0x2c, 0x38, 0xd4, 0x90`) alongside the incrementing counter and carries the upper bits of the 5-byte bitstream payload.

---

## 3. Client Timeout & Disconnect Logic

Three functions govern client timeouts on the server:

1. **`FUN_004cbb70(server)`** (per-tick client receive & timeout loop):
   - Iterates over all 16 client slots (`param_1 + 0x3f8`, stride `0xec`).
   - For each active slot (`*(short *)(slot + 0x0c) != -1`):
     - If `*(char *)(slot + 0x10) == 0` (not marked disconnecting):
       - Verifies the GT2 connection state flags (`*(uint *)(*slot + 0xa8c) >> 4 & 1`, `FUN_004c7950(0)`, `*(byte *)(*slot + 0x2a3) & 6`, and `*(byte *)(*(int *)*slot + 0xc) & 1`).
       - If any check fails, calls **`FUN_004c98f0(0)`** to initiate immediate disconnect.
       - Otherwise calls **`FUN_004cbc40(server, slot)`** to drain and dispatch incoming packets; if it returns `0`, calls `FUN_004c98f0(0)`.
     - If `*(char *)(slot + 0x10) != 0`, calls **`FUN_004cb8a0(server, slot)`**.

2. **`FUN_004c98f0(timeout_ms)`** (arm disconnect timer):
   - Reads the current monotonic timestamp in milliseconds via `QueryPerformanceCounter` / `lpFrequency_005b9608`.
   - Sets:
     - `*(int *)(slot + 0x14) = now_ms` (start time)
     - `*(int *)(slot + 0x18) = now_ms + timeout_ms` (deadline)
     - `*(uint8_t *)(slot + 0x10) = 1` (disconnecting flag)

3. **`FUN_004cb8a0(server, slot)`** (enforce deadline & clean up slot):
   - Compares current `now_ms` against `[slot + 0x14, slot + 0x18]` (wrap-safe).
   - Once `now_ms >= deadline`, clears the client slot (`0x3f8 + i * 0xec`), releases the GT2 connection (`FUN_004c78d0`), notifies the game (`FUN_004d89f0`), and broadcasts disconnect message `0x21` via `FUN_004d93e0(..., 0x21, ...)` → `FUN_004cc380`.

### What Keeps the Client Alive?

- The client must keep the underlying GT2 connection healthy (passing the flag checks in `FUN_004cbb70`) and continue sending valid packets so `FUN_004cbc40` succeeds and does not return `0`.
- For in-game latency tracking, bitstream message **`0x34`** (`FUN_004cca60`) is the server-handled message that records the player's current time delta at `psVar2 + 0x6e`.

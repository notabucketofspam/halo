# 03 — UDP Reliability/Framing Header & Message Dispatch Table (`haloceded.exe`)

This document maps the GameSpy Transport 2 (GT2) outer UDP reliability/framing header and the inner message dispatch tables in `haloceded.exe` (image base `0x00400000`, `x86:LE:32:default`).

## 1. Outer UDP Framing & Reliability Header

Right after `net_dispatch_packet` (`0x00533440`) looks up the connection, datagrams fall into three framing categories:

### A. Normal / Unreliable Game Packet (No `0xFE 0xFE` Magic, or Escaped `0xFE 0xFE 0xFE 0xFE`)
Handled by `net_handle_game_packet` (`0x00531f90`).
If the datagram begins with `0xFE 0xFE 0xFE 0xFE` (length ≥ 4), the leading 2 bytes are stripped (`len -= 2`).

| Offset | Size (bytes / bits) | Endianness | Field | Notes |
| --- | --- | --- | --- | --- |
| `+0x00` | `len - 4` | — | Encrypted/scrambled payload | Decrypted in-place by `FUN_00531de0(len, buf, conn + 0xa8)` |
| `len - 4` | `4` bytes (32 bits) | Little-endian | `crc32` | Verified via `FUN_004bc540` / `FUN_004bc550` against decrypted payload |

When valid, the payload is passed to `FUN_00534400` (if channel table at `conn + 0xa4` is non-empty) or `FUN_00534240` (`conn + 0x2c` callback) with `reliable = 0`.

### B. GT2 Reliable / Control Header (`magic == 0xFE 0xFE`, `byte[2] < 8`)
Parsed by `GT2_ParseReliableHeader` (`0x00533340`). Minimum length is **7 bytes** (shorter packets call `FUN_00531e40(7, 2)`).

| Offset | Size (bytes / bits) | Endianness | Field | Notes |
| --- | --- | --- | --- | --- |
| `+0x00` | `2` bytes (16 bits) | — | `magic` | Always `0xFE 0xFE` |
| `+0x02` | `1` byte (8 bits) | — | `msg_type` | `0x00`–`0x06` (dispatched by `GT2_DispatchReliableMessage`) |
| `+0x03` | `2` bytes (16 bits) | **Big-endian** | `serial_number` | Compared against expected incoming seq `*(short *)(conn + 0x66)`. Out-of-order future packets are buffered (`FUN_005326c0`); older duplicates call `FUN_00532250`. |
| `+0x05` | `2` bytes (16 bits) | **Big-endian** | `expected_serial_number` (ACK) | Passed to `GT2_ProcessAck` (`0x00531eb0`), which drops acknowledged packets from the send queue (`conn + 0x60`). |
| `+0x07` | `len - 7` | — | `payload` | Passed to `GT2_DispatchReliableMessage` (`0x00533180`) |

### C. GT2 Unreliable / Control Messages (`magic == 0xFE 0xFE`, `byte[2] >= 8`)
Dispatched by `GT2_DispatchUnreliableMessage` (`0x005328a0`).

| Offset | Size (bytes / bits) | Endianness | Field | Notes |
| --- | --- | --- | --- | --- |
| `+0x00` | `2` bytes (16 bits) | — | `magic` | Always `0xFE 0xFE` |
| `+0x02` | `1` byte (8 bits) | — | `msg_type` | `0x64`–`0x68` (100–104) |
| `+0x03` | `len - 3` | — | `payload` | Type-specific (e.g., 2-byte big-endian ACK for `0x64`) |

---

## 2. Message Dispatch Tables

### Reliable Messages (`GT2_DispatchReliableMessage`, `0x00533180`)

| ID (Hex / Dec) | Handler Function | Address | Purpose / Notes |
| --- | --- | --- | --- |
| `0x00` (0) | `GT2_HandleReliableAppMsg` | `0x00532040` | Reliable application message. Decrypts payload (`FUN_00531de0`), verifies trailing 32-bit CRC (`FUN_004bc540`/`FUN_004bc550`), and invokes receive callback (`FUN_00534400` / `FUN_00534240`) with `reliable = 1`. |
| `0x01` (1) | `GT2_HandleClientChallenge` | `0x00533010` | Client challenge (state `2` → `3`). Requires `len >= 0x20` (32 bytes); generates server challenge and sends response (`FUN_00532d50`). |
| `0x02` (2) | `GT2_HandleServerChallenge` | `0x005330c0` | Server challenge (state `0` → `1`). Requires `len >= 0x40` (64 bytes); validates challenge (`FUN_00539860`) and sends response + connect payload (`FUN_00532dc0`). |
| `0x03` (3) | `GT2_HandleClientResponse` | `0x005329a0` | Client response (state `3` → `4` or connected). Requires `len >= 0x30` (48 bytes); validates challenge, copies 16-byte session key seed to `conn + 0x108`, initializes cipher (`FUN_00531be0`/`FUN_00531ad0`), fires connect callback (`FUN_00534120`). |
| `0x04` (4) | `GT2_HandleConnectAccept` | `0x00532100` | Connection accept (state `1` → `5`). Copies 16-byte session key seed to `conn + 0x108`, initializes cipher, fires connected callback (`FUN_005341b0(conn, 0, ...)`). |
| `0x05` (5) | `GT2_HandleConnectReject` | `0x00532ad0` | Connection reject (state `1`). Closes connection (`FUN_005325e0`), fires rejected callback (`FUN_005341b0(conn, 2, payload, len)`). |
| `0x06` (6) | `GT2_HandleConnectClose` | `0x00532b30` | Connection close. Closes connection (`FUN_005325e0`) and signals close (`FUN_00531e40(2, ...)`). |

### Unreliable / Control Messages (`GT2_DispatchUnreliableMessage`, `0x005328a0`)

| ID (Hex / Dec) | Handler Function | Address | Purpose / Notes |
| --- | --- | --- | --- |
| `0x64` (100) | `GT2_ProcessAck` | `0x00531eb0` | Standalone ACK. Requires payload length `== 2` (total 5 bytes); reads big-endian `uint16_t` ACK at `+0x03`. |
| `0x65` (101) | `FUN_005327f0` | `0x005327f0` | Unreliable/keepalive control message (passes `len - 3` and connection pointer). |
| `0x66` (102) | Inline (`FUN_00533930`) | `0x005328a0` | Ping request. Rewrites `buf[2] = 'g'` (`0x67`) and echoes the datagram back via `FUN_00533930`. |
| `0x67` (103) | `FUN_00532270` | `0x00532270` | Pong response. |
| `0x68` (104) | `FUN_005322c0` | `0x005322c0` | Control/disconnect message (ignored for unconnected peers in `net_dispatch_packet`). |

---

## 3. Higher-Level Game Packet Header Note

Above GT2, `FUN_004bcc50` decodes the game's byte-aligned packet header:
- Reads a 1-byte `packet_type` (validated `0 <= type < *(short *)(table + 4)`).
- Checks `packet_class` match against `*(short *)(table[0x10] + type * 8)`.
- If the entry has a payload decoder (`+4 != 0`), decodes the body via `FUN_004bcef0`.
- Error strings: `"got packet with no header"` (`0x00565384`), `"got packet with bad type"` (`0x005653a0`), `"got packet with mismatched class"` (`0x005653bc`).

---

## 4. Ghidra Functions Renamed

| Address | Original Name | New Name |
| --- | --- | --- |
| `0x00533340` | `FUN_00533340` | `GT2_ParseReliableHeader` |
| `0x00533180` | `FUN_00533180` | `GT2_DispatchReliableMessage` |
| `0x005328a0` | `FUN_005328a0` | `GT2_DispatchUnreliableMessage` |
| `0x00531eb0` | `FUN_00531eb0` | `GT2_ProcessAck` |
| `0x00532040` | `FUN_00532040` | `GT2_HandleReliableAppMsg` |
| `0x00533010` | `FUN_00533010` | `GT2_HandleClientChallenge` |
| `0x005330c0` | `FUN_005330c0` | `GT2_HandleServerChallenge` |
| `0x005329a0` | `FUN_005329a0` | `GT2_HandleClientResponse` |
| `0x00532100` | `FUN_00532100` | `GT2_HandleConnectAccept` |
| `0x00532ad0` | `FUN_00532ad0` | `GT2_HandleConnectReject` |
| `0x00532b30` | `FUN_00532b30` | `GT2_HandleConnectClose` |

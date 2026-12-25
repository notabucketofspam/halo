# 23 — `machine_index` Assignment, `fixed_width_normal_8bit`, & Multi-Message Packing (`haloceded.exe`)

This document records verified findings from `haloceded.exe` for:
1. How `machine_index` is validated in `FUN_004ccb80` → `FUN_004ca120`, and whether packet `0x04` carries it.
2. Exact wire bit width and dequantization math for `0x004d7510` (`fixed_width_normal_8bit`).
3. How `FUN_004d93e0` / `FUN_004cc2f0` / `FUN_004cc380` serialize and send bitstream messages, plus large frames observed in `docs/sample_packets.tsv`.

---

## 1. Packet `0x04` Schema & `machine_index` in `FUN_004ccb80`

### Packet `0x04` (`0x005a9888` → field array `0x005a9840`)
- **Name:** `message_server_new_client_challenge_packet` (`0x00566400`)
- **Packet ID / Class:** `0x04` / Class `2` (`0x005aa358 + 4 * 8 = 0x005aa378`)

| # | Type | Count | Field |
| --- | --- | --- | --- |
| 0 | `1` (bytes) | `8` | 8-byte challenge |
| 1 | `0` (pad) | `1` | Alignment padding |
| 2 | `3` (`uint32` BE) | `1` | `uint32` header field |
| 3 | `3` (`uint32` BE) | `1` | `uint32` header field |
| 4 | `5` (C string) | `127` | Map name (e.g., `bloodgulch`) |
| 5 | `9` (END) | `0` | Sentinel |

**Conclusion:** Packet `0x04` does **not** include a server-assigned `machine_index`.

### `FUN_004ccb80(int *param_1, int param_2)` → `FUN_004ca120(in_EAX, (int)param_1)`
- `param_1` is the server's client connection slot (`0xec` bytes per slot). `(short)param_1[3]` (offset **`+0x0c`**) is the server's assigned client slot index.
- `FUN_004ccb80` decodes `0x0e` into `local_94` via `FUN_004bcc50(0x5aa490, local_94, param_2 + 2, (short *)&local_124, local_120, 3)`.
- It does **not** overwrite `in_EAX[0xe]` (byte offset **`0x1c`** in `network_game_player`, `machine_index`) before calling `FUN_004ca120(in_EAX, (int)param_1)`.
- Therefore, `FUN_004ca120` compares the client's `machine_index` directly from the decoded `0x0e` against `*(short *)((int)param_1 + 0xc)`.

---

## 2. `fixed_width_normal_8bit` Read Function (`0x004d7510`)

- **No leading flag or preset bit.**
- Checks global `DAT_005ac3e0` (confirmed `1` in memory):
  - When `DAT_005ac3e0 != 0`: uses config offsets `+0x00` and `+0x04` → **`8` bits + `8` bits = `16` bits total**.
  - When `DAT_005ac3e0 == 0`: uses config offsets `+0x08` and `+0x0c` → `20` bits + `20` bits = `40` bits total.
- Config table at `0x005a63f8`: `[8, 8, 20, 20]`.

### Exact Dequantization Math
From the disassembly of `0x004d7510`–`0x004d75f8`:
1. Read `q1` (`8` bits, unsigned `0..255`), compute:
   ```text
   ang1 = (q1 / 255.0) * 3.14159274   # [0x0056ae34] = 0x40490fdb (pi)
   ```
2. Read `q2` (`8` bits, unsigned `0..255`), compute:
   ```text
   ang2 = (q2 / 255.0) * 6.28318548 - 1.57079637   # [0x0056ae30] = 2*pi, [0x0056af44] = pi/2
   ```
3. Call `0x004d7270(ang1, ang2)` which computes `sin(ang1)`, `sin(ang2)`, `cos(ang1)`, `cos(ang2)` to reconstruct the 3D unit normal vector.

---

## 3. Server-to-Client Message Packing (`FUN_004d93e0`, `FUN_004cc2f0`, `FUN_004cc380`)

- **`FUN_004d93e0`** writes a single bitstream message:
  - Looks up descriptor table `PTR_DAT_005573c0[msg_type]`.
  - Reserves `header_bits = *(int *)(desc + 0x0c)`.
  - Calls `FUN_004d97a0(param_3)` to write the message header, then loops over `param_8` elements calling `FUN_004d9600()` and `FUN_004d96a0()`.
  - If `local_80 > 0` and `max_count = *(int *)(desc + 0x14) > 1`, writes `local_5c - 1` using `DAT_005574a7[max_count]` bits via `bitstream_write_bits`.
  - Returns total bits written: `*(int *)(desc + 0x0c) + local_80`.
- **`FUN_004cc2f0`** sends a serialized buffer to a single matching client slot (`*psVar4 == in_EAX`, stride `0xec`) via `FUN_004c7680`.
- **`FUN_004cc380`** broadcasts a serialized buffer to all active client slots (`(slot[0x0e] >> 1) & 1 != 0`, stride `0xec`) via `FUN_004c7680`.

### Large Server→Client Frames in `docs/sample_packets.tsv`
| Frame | Direction | Length (bytes) |
| --- | --- | --- |
| `2` | `2304 -> 53667` | `282` |
| `9` | `2304 -> 2303` | `379` |
| `11` | `2304 -> 2303` | `1295` |
| `12` | `2304 -> 2303` | `821` |
| `16` | `2304 -> 2303` | `280` |

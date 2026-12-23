# 08 — Pre-Game Join Sequence & Framing (`haloceded.exe`)

This document documents the outer framing header on decrypted Halo CE game packets, the `network_game_messages_group` descriptor field encoding, the `0x0e` join request handler (`FUN_004ccb80`) validation checks, and the decoded pre-game join sequence (Frames 7–10) from `docs/sample_packets.tsv`.

---

## 1. Outer Framing Header & 4-Bit Alignment

From `FUN_004cc270` and `FUN_004cc620` in `haloceded.exe`:

```c
// FUN_004cc270
puVar2 = FUN_004c8c00(0xfff);
FUN_004cc620(unaff_ESI, puVar2, (uint)(*puVar2 >> 4));
```

Every decrypted game packet body (after removing the trailing 4-byte CRC32) begins with a **12-bit/16-bit outer header**:
- **Bits `0..11` (byte 0 + low nibble of byte 1, LE):** `body_length` in bytes (e.g., Frame 7: `0x022` = 34 bytes; Frame 8: `0x19a` = 410 bytes; Frame 10: `0x00a` = 10 bytes).
- **Bits `12..15` (high nibble of byte 1):** 4-bit framing flags/channel (`0xc` = `0b1100` for reliable pre-game control frames 7, 8, and 10).
- **Bit offset:** Because the outer length/flags prefix is 12 bits wide (not 16 bits), the inner `packet_header` and payload strings (e.g., `bloodgulch`, `message in a bot`) appear **shifted right by 4 bits (one nibble)** when viewed as raw bytes. Shifting `body[1:]` right by 4 bits LSB-first aligns all inner fields to byte boundaries:
  ```python
  shifted[i] = (data[i] >> 4) | ((data[i + 1] & 0x0F) << 4)
  ```

### Dispatch & Message Header (`FUN_004cc620`, `FUN_004bcc50`, `FUN_004bcef0`)
1. `FUN_004cc620` verifies `(*param_2 & 3) == 0` and `((*param_2 >> 2) & 3) == 3`, then reads `packet_type` from the **last byte** of the inner packet (`buf[len - 1]`).
2. `FUN_004bcc50` checks `0 <= packet_type < 39` (`network_game_messages_group` at `0x005aa490`, entry array at `0x005aa358`), verifies the entry's `packet_class`, decrements the remaining length by 1, and calls `FUN_004bcef0`.
3. `FUN_004bcef0` reads the 1-byte version number from the start of the inner buffer (if `descriptor->max_version != 0`) and invokes `FUN_004bd640` to deserialize fields sequentially.

---

## 2. Descriptor Field Encoding (`FUN_004bd640`)

Each entry in a packet descriptor's field array is a 10-byte struct (`5 × int16_t`):

| Offset | Field | Meaning |
| --- | --- | --- |
| `+0x00` | `type` | Field serialization type (see below) |
| `+0x02` | `count` | Element count (types `1`–`4`, `8`) or max count (type `7`) |
| `+0x04` | `min_version` | Minimum packet version containing this field |
| `+0x06` | `max_version` | Maximum packet version (`0` = no upper bound) |
| `+0x08` | `struct_stride` | Bytes to advance destination struct pointer |

Field type IDs handled by `FUN_004bd640`:
- `0`: Padding in destination struct (not serialized on wire)
- `1`: Fixed-length byte array (`count` bytes, raw)
- `2`: `uint16_t` / `wchar_t` array (`count × 2` bytes, big-endian on wire)
- `3`: `uint32_t` array (`count × 4` bytes, big-endian on wire)
- `4`: `uint64_t` array (`count × 8` bytes, big-endian on wire)
- `5`: Null-terminated C string (`FUN_004bcbb0`)
- `6`: `int16_t` length-prefixed byte blob (`FUN_004bcb20` + raw bytes)
- `7`: `int16_t` count-prefixed array of nested sub-structs (up to `count` elements)
- `8`: Raw byte blob (`count` bytes)
- `9`: End-of-descriptor sentinel

---

## 3. Join Request Packet `0x0e` Schema (`0x005a9a88` → `0x005a9a18`)

- **Name:** `message_client_join_game_request_packet`
- **Packet ID / Class:** `0x0e` (14) / Class `3`
- **Struct size:** `0x94` (148 bytes); **Wire payload:** 144 bytes (+ version byte + type byte)

| # | Type | Count | Wire Offset | Field Purpose |
| --- | --- | --- | --- | --- |
| 0 | `1` (bytes) | `16` | `0x00` | 16-byte hash / key checked by `FUN_004cb0b0` |
| 1 | `2` (`wchar_t` BE) | `9` | `0x10` | Server password (`wchar_t[9]`, 18 bytes) |
| 2 | `1` (bytes) | `73` | `0x22` | Machine / CD-key hash string (`char[73]`) |
| 3 | `1` (bytes) | `1` | `0x6B` | Player flag / team byte |
| 4 | `0` (pad) | `2` | — | Struct alignment padding |
| 5 | `2` (`wchar_t` BE) | `12` | `0x6C` | Player name (`wchar_t[12]`, 24 bytes) |
| 6 | `2` (`uint16` BE) | `2` | `0x84` | Player color / metadata (`uint16_t[2]`) |
| 7 | `1` (bytes) | `4` | `0x88` | 4-byte metadata |
| 8 | `0` (pad) | `2` | — | Struct alignment padding |
| 9 | `3` (`uint32` BE) | `1` | `0x8C` | Network/game version (`uint32_t`) |
| 10 | `9` (END) | `0` | — | Sentinel |

---

## 4. Server Join Request Validation Checks (`FUN_004ccb80`)

In order, the server checks:
1. **Server state:** `*(short *)(server + 4)` must be `0` or `1`.
2. **Already joined:** If `(param_1[0xe] >> 1) & 1 != 0`, return `true` immediately.
3. **Decode packet:** `FUN_004bcc50(0x5aa490, local_94, param_2 + 2, ..., 3)`.
4. **Accepting clients:** `(server[6] & 1) != 0` and state `0`/`1`, else reject with reason `0`.
5. **Version match:** `local_4` (4-byte version at struct `+0x90`) must equal `FUN_0048db50(...)`, else reject with reason `0`.
6. **Server full / slot check:** `FUN_004cb3f0()` must return non-zero, else reject with reason `6`.
7. **16-byte key/hash match:** `local_94` (16 bytes at struct `+0x00`) must match `FUN_004cb0b0()`, else reject with reason `1`.
8. **Password check:** `_wcsncmp(local_84, server_password, 8)` (from `FUN_004c7bd0`); if mismatch and `FUN_004cb200()` (password required), reject with reason `2`.
9. **Admission / ban / player checks:** `FUN_004c9f70()` and `FUN_004ca120(server, param_1)` must succeed, else reject with reason `3`.
10. **Accept & send initial state:** Sets `*(uint *)(*param_1 + 0xa88)` and sends pre-game state via `FUN_004cc2f0(...)`.

---

## 5. Decoded Pre-Game Join Sequence (`docs/sample_packets.tsv`)

Output from `python tools/gt2_parser.py`:

```text
=== Pre-Game Join Sequence (Frames 7-10) ===
  frame= 7 2304->2303 body_len= 34 hdr_len= 34 flags_nibble=0xc shifted_len= 32 tail_byte=0x04
    -> challenge='rrskdvx' map_name='bloodgulch' packet_type=0x04
  frame= 8 2303->2304 body_len=410 hdr_len=410 flags_nibble=0xc shifted_len=408 tail_byte=0x2a
    -> field_str='message in a bot' cdkey_hash='4486253cba68da6786359e7ff2c7b467' tail_byte=0x2a
  frame= 9 2304->2303 body_len=368 hdr_len=2416 flags_nibble=0x2 shifted_len=366 tail_byte=0x14
    -> server_settings_preview=c24813401e000800124018001bc01b0008c01040110008c0 tail_byte=0x14
  frame=10 2303->2304 body_len= 10 hdr_len= 10 flags_nibble=0xc shifted_len=  8 tail_byte=0x1a
    -> ack_or_control_bytes=8c0001000000001a tail_byte=0x1a
```

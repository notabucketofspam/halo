# 13 — Message `0x0d` / `0x34` Bitstream Schemas & Timeout Analysis (`haloceded.exe`)

This document captures the exact field schemas for bitstream messages **`0x0d`** (client player update) and **`0x34`** (latency/timing update), how `FUN_004cab70` processes `0x0d`, the server-side disconnect timer logic in `FUN_004c7950` / `FUN_004c98f0`, and the field-by-field decoding of Frame 17 and Frames 18/21/22/24/26/29 from `docs/sample_packets.tsv`.

---

## 1. Bit Alignment Summary

Confirmed against `haloceded.exe` and `docs/sample_packets.tsv`:

| Bit Range | Width | Field | Value in `0x0d` Client Frames |
| --- | --- | --- | --- |
| `0..10` | `11` | `frame_len` (bytes) | `12` (`F17`), `5` (`F18/21/22/24/26/29`) |
| `11` | `1` | `outer_mode` | `1` (compressed bitstream path `FUN_004cc8f0`) |
| `12` | `1` | `header_flag` | `1` (per-field presence bitmap follows) |
| `13..18` | `6` | `message_type` | `0x0d` |
| `19..27` | `9` | `presence[0..8]` | 1 bit per body field (when `header_flag == 1`) |
| `28..33` | `6` | `update_id` | `0` (`F17`), then `1, 2, 3, 4, 5, 6` (`F18..F29`) |
| `34..` | var | present body fields / trailing bits | See Section 4 |

---

## 2. Descriptor Schemas (`PTR_DAT_005573c0`)

In `PTR_DAT_005573c0`:
- `PTR_DAT_005573c0[0x0d]` = `0x005a92a0`
- `PTR_DAT_005573c0[0x34]` = `0x005a8e18`

Each descriptor stores:
- `+0x00`: `message_type`
- `+0x14`: `max_count` (both `0x0d` and `0x34` have `1`)
- `+0x1c`: pointer to header-field table read unconditionally by `FUN_004d9d30`
- `+0x20`: `num_fields` (number of 1-bit presence flags read when `header_flag == 1`)
- `+0x28`: array of `num_fields` entries (stride `0x10`: `{ type_desc*, dst_offset, src_offset, 0 }`)

### Message `0x0d` (`0x005a92a0`) — Client Player Update

#### Header Field Table (`0x005a9274`, count = `1`)

| Index | Offset | Type Descriptor | Name | Config Addr | Bit Width |
| --- | --- | --- | --- | --- | --- |
| 0 | `0x00` | `0x005a8e80` | `update_id` | `0x005a8e78` | `6` |

#### Body Fields (`num_fields = 9`, array at `0x005a92c8`)

| Presence Bit | Offset | Type Descriptor | Name | Config Addr | Notes |
| --- | --- | --- | --- | --- | --- |
| `0` | `0x00` | `0x005a8ef0` | `update_tick_count` | `0x005a8ee8` | `5` bits |
| `1` | `0x08` | `0x005a8f80` | `control_flags` | `0x005a8f58` | `15` bits |
| `2` | `0x0c` | `0x00598128` | `real` | `NULL` | read fn `0x004d56f0` |
| `3` | `0x10` | `0x00598128` | `real` | `NULL` | read fn `0x004d56f0` |
| `4` | `0x20` | `0x005a8fe8` | `digital_throttle` | `NULL` | read fn `0x004d7c00` |
| `5` | `0x28` | `0x005a9058` | `fixed_width_1bit` | `0x005a9050` | `1` bit |
| `6` | `0x2c` | `0x005a90c0` | `fixed_width_weapon_index` | `NULL` | read fn `0x004d7cc0` |
| `7` | `0x2e` | `0x005a9128` | `fixed_width_grenade_index` | `NULL` | read fn `0x004d7d70` |
| `8` | `0x30` | `0x005983e0` | `integer_medium` | `0x005983d8` | read fn `0x004d54d0` |

### Message `0x34` (`0x005a8e18`) — Latency / Timing Update

- Header field table (`0x00597f98`): **count = `0`** (no header fields).
- Body fields (`num_fields = 1`):

| Presence Bit | Offset | Type Descriptor | Name | Config Addr | Notes |
| --- | --- | --- | --- | --- | --- |
| `0` | — | `0x00598370` | `integer_small` | `0x005f556c` | read fn `0x004d54d0` |

---

## 3. Handler & Timeout Analysis

### `FUN_004cab70` (Handler for `0x0d`)

1. Copies the client's previous 0x34-byte update state (`unaff_EBX + 0x1c`) into stack buffer `local_34`.
2. When `*piVar1 == 1` (`header_flag == 1`), calls **`FUN_004d9c70(presence, prev_state, local_34)`** to decode **only** the fields whose presence bit is `1`, advancing the bitstream cursor and setting `*(uint8_t *)(msg + 0x1d) = 1`.
   - When `presence` is all `0` (as in Frames 18–29), `FUN_004d9c70` simply keeps the previous update state intact and increments the update stream via `update_id` (bits `28..33`).
3. Copies `local_34` back into `unaff_EBX + 0x1c`.
4. If `local_34[0] != 0` (`update_tick_count != 0`), calls `FUN_004ca970` and, if accepted (`== 1`), submits the update via `FUN_004ca860` and logs `"[%d]: [%d]:\t Received update [%d] for [%d] ticks.\n"`.

### `FUN_004c7950` (Connection Health / Timeout Check)

Called inside `FUN_004cbb70`'s per-tick client loop:
- Reads current monotonic time in ms (`uVar3`) via `QueryPerformanceCounter` / `lpFrequency_005b9608`.
- Clears bit `0x20` on `conn[0x2a3]`.
- When timeout parameter `in_EAX != 0`:
  - If `last_time + 5000 < now_ms`, sets bit `0x20` on `conn[0x2a3]` (5-second warning/idle flag).
  - If `now_ms > last_time + timeout_ms` and the server is active (`DAT_0061fb20 == 0` and game ticks advancing), returns `0`.
- When `FUN_004c7950` (or `FUN_004cbc40`) returns `0`, `FUN_004cbb70` calls **`FUN_004c98f0(0)`** (immediate disconnect).

### `FUN_004c98f0` Callers

`get_xrefs_to(0x004c98f0)` returns 7 calls across 5 functions:
- `FUN_004cb460` (`0x004cb4c3`): calls `FUN_004c98f0(1000)` (1-second disconnect grace timer)
- `FUN_004cbb70` (`0x004cbbf0`, `0x004cbbfd`): calls `FUN_004c98f0(0)` (immediate disconnect on failed health check or `FUN_004cbc40 == 0`)
- `FUN_004cbf50` (`0x004cbfcd`, `0x004cc170`)
- `FUN_004cd1d0` (`0x004cd215`)
- `FUN_004cd3a0` (`0x004cd3e5`)

---

## 4. Decoded `0x0d` Frames (`tools/gt2_parser.py`)

Output from `python tools/gt2_parser.py` against `docs/sample_packets.tsv`:

```text
=== In-Game Client Update Message 0x0d (Frames 17, 18, 21, 22, 24, 26, 29) ===
  frame=17 2303->2304 len=12 mode=1 hflag=1 type=0x0d pres=101000011 update_id= 0 fields=['update_tick_count', 'real_0c', 'fixed_width_grenade_index', 'integer_medium'] rem(62)=10000000011100010010001111101000000101111111111111111111101111
  frame=18 2303->2304 len= 5 mode=1 hflag=1 type=0x0d pres=000000000 update_id= 1 fields=[] rem(6)=000101
  frame=21 2303->2304 len= 5 mode=1 hflag=1 type=0x0d pres=000000000 update_id= 2 fields=[] rem(6)=100100
  frame=22 2303->2304 len= 5 mode=1 hflag=1 type=0x0d pres=000000000 update_id= 3 fields=[] rem(6)=110100
  frame=24 2303->2304 len= 5 mode=1 hflag=1 type=0x0d pres=000000000 update_id= 4 fields=[] rem(6)=011100
  frame=26 2303->2304 len= 5 mode=1 hflag=1 type=0x0d pres=000000000 update_id= 5 fields=[] rem(6)=101011
  frame=29 2303->2304 len= 5 mode=1 hflag=1 type=0x0d pres=000000000 update_id= 6 fields=[] rem(6)=001001
```

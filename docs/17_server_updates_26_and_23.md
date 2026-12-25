# 17 — Server Bitstream Messages `0x26` and `0x23` Bit-Level Schemas (`haloceded.exe`)

This document records the bit-level wire schemas for the two dominant live server-to-client bitstream messages in `haloceded.exe`:
- **`0x26`** (descriptor `0x005aabe8`, 541× in capture, 6–56 B) — remote player action update (`max_count = 16`)
- **`0x23`** (descriptor `0x005aa9d8`, 41× in capture, 16–27 B) — local player position update (`max_count = 1`)

---

## 1. Message `0x26` (`0x005aabe8`) — Remote Player Action Update

### Descriptor Header (`0x005aabe8`)
- `message_type`: `0x26` (38)
- `max_count`: `16` (4-bit `element_count` via `DAT_005574a7[16] = 4`)
- `header_field_table`: `0x005aaaf8`
- `num_fields`: `7`

### Header Field Table (`0x005aaaf8`)

| Index | Entry VA | Type Desc | Name | Write / Read Fn | Config Addr | Config Value | Bit Width |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `0` | `0x005aab10` | `0x005a8e80` | `update_id` | `0x004d54d0` / `0x004d5600` | `0x005a8e78` | `6` | **`6`** |
| `1` | `0x005aab20` | `0x005aa900` | `remote_player_action_update_baseline_id` | `0x004d54d0` / `0x004d5600` | `0x005aa8f8` | `3` | **`3`** |

### Body Field Table (`0x005aabe8 + 0x28 = 0x005aac10`, 7 fields)

| Pres Bit | Struct Offset | Type Desc | Name | Write / Read Fn | Config Addr | Bit Width / Format |
| --- | --- | --- | --- | --- | --- | --- |
| `0` | `+0x00` | `0x005a8ef0` | `update_tick_count` | — | `0x005a8ee8` (`5`) | **`5`** bits (`0..31`) |
| `1` | `+0x04` | `0x005a8f80` | `control_flags` | `0x004d6d60` / `0x004d6e60` | `0x005a8f58` (`15`, 10 enabled) | **`10`** wire bits (enabled bits `[0, 1, 4, 6, 7, 10, 11, 12, 13, 14]`; see `docs/15_control_flags_and_chat.md`) |
| `2` | `+0x24` | `0x005a6408` | `fixed_width_normal_8bit` | `0x004d7350` / `0x004d7510` | `0x005a63f8` (`8, 8, 20, 20`) | **`16`** bits (quantized normal) |
| `3` | `+0x10` | `0x005a8fe8` | `digital_throttle` | `0x004d7c00` | `NULL` | **`4`** bits (`fwd+`, `fwd-`, `strafe+`, `strafe-`) |
| `4` | `+0x18` | `0x005a9058` | `fixed_width_1bit` | — | `0x005a9050` (`1`) | **`1`** bit |
| `5` | `+0x1c` | `0x005a90c0` | `fixed_width_weapon_index` | `0x004d7cc0` | `NULL` | **`3`** bits (`-1`→`0b111`, `0..3`→`0b000..0b011`) |
| `6` | `+0x1e` | `0x005a9128` | `fixed_width_grenade_index` | `0x004d7d70` | `NULL` | **`2`** bits (`-1`→`0b11`, `0..1`→`0b00..0b01`) |

### Client Movement Gate (`haloce.exe`)
- `FUN_00476c30()` (normal-tick local player movement → `FUN_00566eb0()`) is gated behind `FUN_00475c90()`.
- `FUN_00475c90()` returns `0` while `DAT_00692ea0` is less than the requested tick index (it starts at `-1`).
- Only the `0x26` handler (`FUN_004dd160`) calls `FUN_00476070()` to insert the update into the ring buffer and advance `DAT_00692ea0` to `update_id`.
- Sending `element_count = 0` is sufficient for a single local player's movement: `FUN_004dd160` zero-pads any missing slots from `element_count` up to `*(short *)(param_1 + 0xcf4)` before calling `FUN_00476070()`.
- During normal gameplay, `0x26` is sent unreliable at 30 Hz (33.3 ms cadence), after an initial reliable `0x26` (`f=19`, `hf=0`, `len=13`).

### Capture Sample Headers (`docs/sample_packets.tsv`)
- Frame 19 (`REL`, 13 B = 104 bits, `hf=0`): `raw = 0dc804010800fcff1f63c8006c`
- Frame 23 (`UNR`, 11 B = 88 bits, `hf=1`): `raw = 0bd8048210feff1f63c80c`
- Frame 25 (`UNR`, 11 B = 88 bits, `hf=1`): `raw = 0bd8048218feff1f63c800`
- Frame 28 (`UNR`, 11 B = 88 bits, `hf=1`): `raw = 0bd8048220feff1f63c8f4`
- Frame 31 (`UNR`, 11 B = 88 bits, `hf=1`): `raw = 0bd8048228feff1f63c894`

---

## 2. Message `0x23` (`0x005aa9d8`) — Local Player Position Update

### Descriptor Header (`0x005aa9d8`)
- `message_type`: `0x23` (35)
- `max_count`: `1` (no element count prefix)
- `header_field_table`: `0x00597f98` (empty)
- `num_fields`: `3`

### Body Field Table (`0x005aa9d8 + 0x28 = 0x005aaa00`, 3 fields)

| Pres Bit | Struct Offset | Type Desc | Name | Write / Read Fn | Config Addr | Config Value | Bit Width / Format |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `0` | `+0x00` | `0x005aa890` | `local_player_update_sequence_number` | `0x004d54d0` / `0x004d5600` | `0x005aa88c` | `5` | **`5`** bits |
| `1` | `+0x01` | `0x005a8e80` | `update_id` | `0x004d54d0` / `0x004d5600` | `0x005a8e78` | `6` | **`6`** bits |
| `2` | `+0x04` | `0x005a6478` | `point3d` | `0x004d6860` / `0x004d6af0` | `0x005a6470` | `3` | **`96`** bits (3 × IEEE-754 LE `float`) when `hf=0`; 3-bit component mask + 32 bits per set axis when `hf=1` |

### Verified Sample (`Frame 20`, `UNR`, 16 B = 128 bits)
```text
0x23 frame=20 len=16 hf=0 seq=0 uid=0 pos=(29.604, -76.360, 0.305) rem=2
```
Total decoded bits: `19` (frame/msg header) + `5` (`seq`) + `6` (`update_id`) + `96` (`point3d`) = `126` bits, leaving **`2` trailing padding bits** (`< 8`).

---

## 3. Tooling

`tools/gt2_parser.py` has been updated with `parse_msg_23()`, `parse_msg_26()`, and `MSG_26_FIELDS`.

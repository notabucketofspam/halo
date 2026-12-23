# 14 — Client Input Message `0x0d` Bit-Level Specification (`haloceded.exe`)

This document records the exact bit-level encoding for all **9 body fields** of bitstream message **`0x0d`** (descriptor `0x005a92a0`, body table `0x005a92c8`) in `haloceded.exe`, along with decoded sample frames from `docs/sample_packets.tsv` verified by `tools/gt2_parser.py`.

---

## 1. Frame & Header Layout

All fields are serialized **LSB-first** within each byte and **little-endian** across bytes (`bitstream_read_bits_u32` / `bitstream_write_bits_u32`):

| Bit Range | Width | Field | Notes |
| --- | --- | --- | --- |
| `0..10` | `11` | `frame_len` | Byte length of the outer frame |
| `11` | `1` | `outer_mode` | `1` (bitstream message path) |
| `12` | `1` | `header_flag` | `1` = 9-bit presence bitmap follows; `0` = all fields present |
| `13..18` | `6` | `message_type` | `0x0d` |
| `19..27` | `9` | `presence[0..8]` | 1 bit per body field (when `header_flag == 1`) |
| `28..33` | `6` | `update_id` | Unconditional header field (`0..63` wrapping counter) |
| `34..` | var | present body fields | Only fields with `presence[i] == 1`, padded to byte boundary (`< 8` trailing bits) |

---

## 2. All 9 Body Fields (`0x005a92c8`)

| Pres Bit | Struct Offset | Name | Type Desc | Config Addr | Write Fn | Bit Width | Format / Encoding |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `0` | `+0x00` | `update_tick_count` | `0x005a8ef0` | `0x005a8ee8` | — | **`5`** | Unsigned integer (`0..31`). Config `[0x005a8ee8] = 5`. |
| `1` | `+0x08` | `control_flags` | `0x005a8f80` | `0x005a8f58` | — | **`15`** | 15-bit action bitmask. Config `[0x005a8f58] = 15`. |
| `2` | `+0x0c` | `real` (yaw) | `0x00598128` | `NULL` | `0x004d56f0` | **`32`** | Raw IEEE-754 LE `float` (`0x004d5730` read). Horizontal look angle in radians (`~0..2π`). |
| `3` | `+0x10` | `real` (pitch) | `0x00598128` | `NULL` | `0x004d56f0` | **`32`** | Raw IEEE-754 LE `float` (`0x004d5730` read). Vertical look angle in radians (`~-π/2..+π/2`). |
| `4` | `+0x20` | `digital_throttle` | `0x005a8fe8` | `NULL` | `0x004d7c00` | **`4`** | 4-bit movement mask via `0x004d7af0` (see Section 3). |
| `5` | `+0x28` | `fixed_width_1bit` | `0x005a9058` | `0x005a9050` | — | **`1`** | Single bit (`0` or `1`). Config `[0x005a9050] = 1`. |
| `6` | `+0x2c` | `fixed_width_weapon_index` | `0x005a90c0` | `NULL` | `0x004d7cc0` | **`3`** | `int16_t`: bit 2 = `(val == -1)`, bits `1..0` = `val & 3`. (`-1` → `0b111`, `0..3` → `0b000..0b011`). |
| `7` | `+0x2e` | `fixed_width_grenade_index` | `0x005a9128` | `NULL` | `0x004d7d70` | **`2`** | `int16_t`: bit 1 = `(val == -1)`, bit 0 = `val & 1`. (`-1` → `0b11`, `0..1` → `0b00..0b01`). |
| `8` | `+0x30` | `integer_medium` | `0x005983e0` | `0x005983d8` | `0x004d54d0` | **`16`** | Config `[0x005983d8] = 1` → switch table `0x004d55e0[1]` = `0x004d559c` → `bitstream_write_bits(src, 16)`. |

---

## 3. Field Encoding Details

### `digital_throttle` (`0x004d7c00` → `0x004d7af0`)

`0x004d7af0` compares two `float` throttle components (`[ESP+0x4]` = forward, `[ESP+0x8]` = left strafe) against deadzone thresholds:
- `0x0056add4` (`17 b7 d1 b8`) = **`-0.0001f`**
- `0x0056add8` (`17 b7 d1 38`) = **`+0.0001f`**

Resulting 4-bit mask (MSB to LSB):
- Bit 3 (`0x8`): `forward > +0.0001f` (W / forward)
- Bit 2 (`0x4`): `forward < -0.0001f` (S / backward)
- Bit 1 (`0x2`): `strafe > +0.0001f` (A / left)
- Bit 0 (`0x1`): `strafe < -0.0001f` (D / right)

### `real` (`0x004d56f0` write / `0x004d5730` read)

Compares delta against `[-0.0001f, +0.0001f]` (`0x0056add4` / `0x0056add8`) to decide whether to transmit; when sent, writes the raw 32-bit IEEE-754 float with `bitstream_write_bits(src, 0x20)`.

### `fixed_width_weapon_index` (`0x004d7cc0`) & `fixed_width_grenade_index` (`0x004d7d70`)

- Weapon index (`3` bits): `encoded = ((val == -1) << 2) | (val & 3)`
- Grenade index (`2` bits): `encoded = ((val == -1) << 1) | (val & 1)`

### `integer_medium` (`0x004d54d0`, config `0x005983d8`)

Config dword `[0x005983d8] == 1` dispatches via jump table `0x004d55e0` to `0x004d559c`, which compares `uint16_t` and writes **16 bits** (`0x10`).

### Consumer Path (`FUN_004cab70` → `FUN_004ca860` → `FUN_0046d9b0`)

`FUN_004ca860` copies the `0x20`-byte unit control struct into `local_40`, submits it to the player/unit control ring buffer via `FUN_0046d9b0`, and caches `local_40[8] & 0x4d0` at `*(uint *)(psVar3 + 0x8e)`.

> **Note:** Individual bit labels inside the 15-bit `control_flags` mask at `+0x08` are not yet annotated in `haloceded.exe` beyond the mask `0x4d0` observed in `FUN_004ca860`.

---

## 4. Decoded Sample Frames (`tools/gt2_parser.py`)

Verified against `docs/sample_packets.tsv` — every decoded frame ends with `< 8` byte-padding bits (zero unexpected leftover bits):

```text
frame= 17 len=12 pres=101000011 update_id= 0 fields={'update_tick_count': '1', 'real_0c': '5.941948 (0x40be2470)', 'fixed_width_grenade_index': '-1 (raw=0b11)', 'integer_medium': '65535'} rem(7)=1101111
frame= 18 len= 5 pres=000000000 update_id= 1 fields={} rem(6)=000101
frame= 21 len= 5 pres=000000000 update_id= 2 fields={} rem(6)=100100
frame= 22 len= 5 pres=000000000 update_id= 3 fields={} rem(6)=110100
frame= 24 len= 5 pres=000000000 update_id= 4 fields={} rem(6)=011100
frame= 26 len= 5 pres=000000000 update_id= 5 fields={} rem(6)=101011
frame= 29 len= 5 pres=000000000 update_id= 6 fields={} rem(6)=001001
frame=310 len= 5 pres=000010000 update_id= 6 fields={'digital_throttle': '0b1000 (fwd=+1, strafe=0)'} rem(2)=01
frame=653 len= 7 pres=010011000 update_id=34 fields={'control_flags': '0x0000 (0b000000000000000)', 'digital_throttle': '0b0100 (fwd=-1, strafe=0)', 'fixed_width_1bit': '0'} rem(2)=10
frame=732 len=13 pres=001110000 update_id= 6 fields={'real_0c': '5.395389 (0x40aca707)', 'real_10': '-0.058283 (0xbd6eba80)', 'digital_throttle': '0b1000 (fwd=+1, strafe=0)'} rem(2)=11
frame=848 len=13 pres=001110000 update_id=59 fields={'real_0c': '5.887207 (0x40bc63ff)', 'real_10': '-0.835681 (0xbf55ef38)', 'digital_throttle': '0b1000 (fwd=+1, strafe=0)'} rem(2)=10
frame=1056 len=13 pres=001111000 update_id=26 fields={'real_0c': '5.772158 (0x40b8b584)', 'real_10': '0.133466 (0x3e08ab5b)', 'digital_throttle': '0b0010 (fwd=0, strafe=+1)', 'fixed_width_1bit': '0'} rem(1)=0
frame=1099 len=13 pres=001110000 update_id=46 fields={'real_0c': '4.922567 (0x409d85ac)', 'real_10': '-0.285567 (0xbe9235d0)', 'digital_throttle': '0b1010 (fwd=+1, strafe=+1)'} rem(2)=10
```

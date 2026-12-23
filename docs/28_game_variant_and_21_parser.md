# 28 — `game_variant` Inner Schemas & `parse_msg_21()` Verification

This document records the exact field tables and wire bit widths for the three remaining `game_variant` sub-structs in `haloceded.exe`, confirms the `network_player` element layout, and captures the verified `parse_msg_21()` decode of Frame 9 (`368 B`) from `docs/sample_packets.tsv`.

---

## 1. `universal_variant` (`0x005986f8`, Kind 9, config `0x00598570`)

`num_fields = 24` (`0x18`), total wire width = **484 bits** (full sync, no presence bitmask).

| Index | Offset | Type Desc | Name / Kind | Wire Width |
| --- | --- | --- | --- | --- |
| `0` | `+0x00` | `0x00598308` | `boolean` | 1 bit |
| `1` | `+0x01` | `0x00598370` | `integer_small` | 8 bits |
| `2` | `+0x02` | `0x00598370` | `integer_small` | 8 bits |
| `3` | `+0x03` | `0x00598370` | `integer_small` | 8 bits |
| `4` | `+0x04` | `0x00598508` | `universal_variant_flags` (Kind 17, config `0x005984e0`) | **9 bits** |
| `5` | `+0x08` | `0x00597fb8` | `integer_large` | 32 bits |
| `6` | `+0x0c` | `0x00598308` | `boolean` | 1 bit |
| `7` | `+0x0d` | `0x00598370` | `integer_small` | 8 bits |
| `8` | `+0x0e` | `0x00598370` | `integer_small` | 8 bits |
| `9` | `+0x0f` | `0x00598370` | `integer_small` | 8 bits |
| `10` | `+0x10` | `0x00597fb8` | `integer_large` | 32 bits |
| `11` | `+0x14` | `0x00597fb8` | `integer_large` | 32 bits |
| `12` | `+0x18` | `0x00597fb8` | `integer_large` | 32 bits |
| `13` | `+0x1c` | `0x00597fb8` | `integer_large` | 32 bits |
| `14` | `+0x20` | `0x00598128` | `real` (IEEE 754 float32) | 32 bits |
| `15` | `+0x24` | `0x00597fb8` | `integer_large` | 32 bits |
| `16` | `+0x28` | `0x00597fb8` | `integer_large` | 32 bits |
| `17` | `+0x2c` | `0x00597fb8` | `integer_large` | 32 bits |
| `18` | `+0x30` | `0x00597fb8` | `integer_large` | 32 bits |
| `19` | `+0x34` | `0x00597fb8` | `integer_large` | 32 bits |
| `20` | `+0x38` | `0x00598370` | `integer_small` | 8 bits |
| `21` | `+0x3c` | `0x00597fb8` | `integer_large` | 32 bits |
| `22` | `+0x40` | `0x00598308` | `boolean` | 1 bit |
| `23` | `+0x44` | `0x00597fb8` | `integer_large` | 32 bits |

### `universal_variant_flags` (`0x00598508`, Kind 17, config `0x005984e0`)
- Read fn `0x004d6e60` loops `i = 0 .. num_flags - 1` and reads 1 bit via `0x004bbe00` for each flag where `config[4 + i] == 1`.
- Config `0x005984e0`: `num_flags = 9`, bytes `+0x04..+0x0c` are all `0x01` -> **9 bits**.

---

## 2. `game_engine_variant` (`0x00598770`, Kind 8, config `0x00598760`)

- Config `0x00598760`: `max_count = 56` (`0x38`), `elem_size = 1`, `elem_type_desc = 0x00598370` (`integer_small`, 8 bits).
- Total wire width = `56 × 8` = **448 bits**.

---

## 3. `game_variant_flags` (`0x00598870`, Kind 17, config `0x00598848`)

- Write / Read fn: `0x004d6d60` / `0x004d6e60` (Kind 17 bitfield reader).
- Config `0x00598848`: `num_flags = 1`, byte `+0x04 = 0x01`.
- Total wire width = **1 bit**.

---

## 4. `network_player` (`0x005a9550`, Kind 9, config `0x005a94d8`)

Confirmed 7 fields (`elem_size = 0x20` = 32 B):

| Index | Offset | Type Desc | Name | Wire Width |
| --- | --- | --- | --- | --- |
| `0` | `+0x00` | `0x005a9470` | `network_player_name` | **4-bit length prefix + `len × 16` bits UTF-16LE** |
| `1` | `+0x18` | `0x005983e0` | `integer_medium` | 16 bits |
| `2` | `+0x1a` | `0x005983e0` | `integer_medium` | 16 bits |
| `3` | `+0x1c` | `0x00598370` | `integer_small` | 8 bits |
| `4` | `+0x1d` | `0x00598370` | `integer_small` | 8 bits |
| `5` | `+0x1e` | `0x00598370` | `integer_small` | 8 bits |
| `6` | `+0x1f` | `0x00598370` | `integer_small` | 8 bits |

---

## 5. Frame 9 (`368 B`) `parse_msg_21()` Output (`tools/gt2_parser.py`)

```text
frame= 9 2304->2303 body_len=368 hdr_len=2416 flags_nibble=0x2 shifted_len=366 tail_byte=0x14
  -> parse_msg_21: network_game_name='My Halo CE Server'
     network_map={'int': 0, 'name': 'bloodgulch'}
     game_variant: name='Slayer' int=0x00000002 uv_flags=0b100000011 gv_flags=1 engine_hex=01010000000000000000000000000000...
     settings(3..6)=(0, 16, 1, 1)
     player[0]: {'slot': 0, 'name': '4k my dude', 'color_or_meta_18': 5, 'color_or_meta_1a': 65535, 'machine_index': 0, 'controller_index': 0, 'team': 0, 'player_list_index': 0}
     trailing_ints(8..10)=(47185, 1, 1)
     bits=2876/2944 rem(68)='00011000100000000100000000000000000000000000000000000000001010000000'
```

- All `network_game_name`, `network_map`, `game_variant`, `settings(3..6)`, `player[0]`, and `trailing_ints(8..10)` fields decode cleanly.
- `bits_consumed = 2876 / 2944` (`68` bits remaining at the end of Frame 9, i.e., trailing data / concatenated frame tail after `0x21`).

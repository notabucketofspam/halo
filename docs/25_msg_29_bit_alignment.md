# 25 — Message `0x29` Bit Alignment & `locality_reference_position` Verification (`haloceded.exe`)

This document records the exact Ghidra-verified wire layout of message `0x29` (`0x005aae10`, header table `0x005aadb8`), the read/write behavior of `locality_reference_position` (`FUN_004d7970` / `FUN_004d7680`), and the check against `docs/sample_packets.tsv`.

---

## 1. Message `0x29` Descriptor (`0x005aae10`) & Header Table (`0x005aadb8`)

### Descriptor Fields (`0x005aae10`)
- `+0x00`: `0x29` (`msg_type`)
- `+0x14`: `1` (`max_count = 1`) — **no `element_count` prefix** on the wire.
- `+0x1c`: `0x005aadb8` (`header_table`)
- `+0x20`: `8` (`num_fields = 8`)

### Header Table (`0x005aadb8`, 4 entries)
| Index | Offset | Type Desc | Name | Wire Width |
| --- | --- | --- | --- | --- |
| `0` | `+0x00` | `0x00598478` | `player_index` | **5 bits** |
| `1` | `+0x04` | `0x005a8e80` | `update_id` | **6 bits** |
| `2` | `+0x05` | `0x005aa900` | `remote_player_action_update_baseline_id` | **3 bits** |
| `3` | `+0x08` | `0x005aa970` | `remote_player_update_sequence_number` | **4 bits** |

Total header width: **`18` bits**.

### Body Fields (`0x005aae38`, 8 entries × 16 bytes)
| Index | Offset | Type Desc | Name | Read Fn | Verified Wire Width |
| --- | --- | --- | --- | --- | --- |
| `0` | `+0x00` | `0x005a8ef0` | `update_tick_count` | `0x004d5600` (case `5` → `0x004d564f`) | **5 bits** (`config = 5` at `0x005a8ee8`) |
| `1` | `+0x04` | `0x005a8f80` | `control_flags` | `0x004d6e60` | **10 bits** (10 `1`s in 15-byte mask at `0x005a8f5c`: `1,1,0,0,1,0,1,1,0,0,1,1,1,1,1`) |
| `2` | `+0x24` | `0x005a6408` | `fixed_width_normal_8bit` | `0x004d7510` | **16 bits** (`8 + 8`, verified in `docs/23_machine_index_and_multimsg.md`) |
| `3` | `+0x10` | `0x005a8fe8` | `digital_throttle` | `0x004d7c70` | **4 bits** (`MOV EAX, 0x4; CALL 0x004bbbd0`) |
| `4` | `+0x18` | `0x005a9058` | `fixed_width_1bit` | `0x004d7050` | **1 bit** (`config = 1` at `0x005a9050`) |
| `5` | `+0x1c` | `0x005a90c0` | `fixed_width_weapon_index` | `0x004d7d20` | **3 bits** (`MOV EAX, 0x3; CALL 0x004bbbd0`) |
| `6` | `+0x1e` | `0x005a9128` | `fixed_width_grenade_index` | `0x004d7dd0` | **2 bits** (`MOV EAX, 0x2; CALL 0x004bbbd0`) |
| `7` | `+0x30` | `0x005a6e50` | `locality_reference_position` | `0x004d7970` | **75 bits** (abs) or **1 + 30 bits** (delta) |

All 7 action field widths and their order **match `tools/halo_net/world.py`** (`(5, 10, 16, 4, 1, 3, 2)`). No `element_count` prefix or extra header/body field exists in `0x29`.

---

## 2. `locality_reference_position` (`FUN_004d7970` / `FUN_004d7680`)

- **`is_absolute` flag polarity:** **`1` = absolute, `0` = delta.**
  - In `FUN_004d7970`: `if ((param_2 == NULL) || (bitstream_read_bool(..., &local_19), local_19 != '\0'))` enters **absolute** mode.
  - In `FUN_004d7680`: clears the bit (`& ~1`) before writing delta mode, and sets the bit (`| 1`) before writing absolute mode.
- **When `is_absolute` is read:** Only when `baseline != NULL` (i.e. `hf == 1`). When `baseline == NULL` (`hf == 0`), no flag bit is read or written.
- **Coordinate bounds:** Global world bounds **`[-5000.0, +5000.0]`** (not map-specific BSP bounds).
  - Read (`FUN_004d7970`): `(raw / max_int) * 10000.0 - 5000.0`.
  - Write (`FUN_004d7680`): `(val - -5000.0) * 0.0001`.
- **Conclusion:** `_read_locality_pos` in `tools/halo_net/world.py` matches `FUN_004d7970` and `FUN_004d7680` exactly.

---

## 3. `docs/sample_packets.tsv` Check

Running `python tools/gt2_parser.py` on `docs/sample_packets.tsv` shows **zero `0x29` frames** in the capture. The server-to-client first-message histogram contains only:

`0x26` (541), `0x23` (41), `0x04` (4), `0x02` (2), `0x21` (1), `0x36` (1), `0x1f` (1), `0x20` (1), `0x03` (1).

---

## 4. Implications for `tools/halo_net/world.py`

Since the `0x29` descriptor, header table, all 7 action field bit widths, and `locality_reference_position` read/write math all match `haloceded.exe`, no bug fixes are needed in `tools/halo_net/world.py` for the `0x29` schema itself.

Out-of-bounds `(x, y, z)` values observed on live `0x29` packets in Blood Gulch therefore point to an upstream alignment or framing issue (e.g., outer frame header length/offset, presence-bit ordering, or delta baseline mismatch) that requires a live `0x29` packet capture to decode bit-by-bit.

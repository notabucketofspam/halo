# 32 — Player Lifecycle & HUD Event Messages (`0x07`, `0x09`, `0x0a`) (`haloceded.exe`)

This document captures verified Ghidra findings from `haloceded.exe` for:
1. Bitstream message descriptors in `PTR_DAT_005573c0` for message types **`0x07`**, **`0x09`**, and **`0x0a`**.
2. Exact field tables, type descriptor VAs, and wire bit widths.
3. Primary server send sites (`FUN_004d93e0` callers) and dispatch behavior.

---

## 1. Message Table Entries (`PTR_DAT_005573c0`)

Read from `0x005573dc` (`0x005573c0 + 0x07 * 4`):

| Msg Type | Table Slot | Descriptor VA | `max_count` (`+0x14`) | Header Table (`+0x1c`) | `num_fields` (`+0x20`) | Full-Sync Body Bits |
| --- | --- | --- | --- | --- | --- | --- |
| `0x07` (7) | `0x005573dc` | `0x00599748` | `1` | `0x00597f98` (empty) | `4` | **`77` bits** |
| `0x08` (8) | `0x005573e0` | `0x005997c0` | `1` | `0x00597f98` (empty) | `12` | *(see `docs/21_player_tracking_and_roster.md`)* |
| `0x09` (9) | `0x005573e4` | `0x005abc50` | `1` | `0x00597f98` (empty) | `2` | **`10` bits** |
| `0x0a` (10) | `0x005573e8` | `0x005998b8` | `1` | `0x00597f98` (empty) | `6` | **`87` bits** |

Because `max_count == 1` for all three messages, no `element_count` field follows the 7-bit base header (`header_flag` + `message_type`). None of these three messages contain composite structs (Kind `9`), arrays (Kind `8`), strings (Kind `5`/`6`), or custom bitfields beyond the standard primitive types already documented in `docs/21_player_tracking_and_roster.md`.

---

## 2. Exact Message Field Layouts

Field entries begin inline at descriptor `+0x28`, with 16 bytes per entry: `(type_desc_va, offset_0, offset_1, flags)`.

### `0x07` (`0x00599748`, fields at `0x00599770`)
- Header table: `0x00597f98` (empty)
- `num_fields = 4`
- **Total full-sync body width: `77` bits**

| Field | Struct Offset | Type Desc VA | Type Name | Wire Width | Source in `FUN_00471f70` |
| --- | --- | --- | --- | --- | --- |
| `0` | `+0x00` | `0x00598370` | `integer_small` | `8` bits | `local_10` (event/action sub-type byte) |
| `1` | `+0x04` | `0x00597fb8` | `integer_large` | `32` bits | `local_c` (`this` / caller param) |
| `2` | `+0x08` | `0x00598478` | `player_index` | `5` bits | `local_8` (`FUN_004dd080(this)`, `0` if `-1`) |
| `3` | `+0x0c` | `0x00597fb8` | `integer_large` | `32` bits | `local_4` (`param_1`) |

### `0x09` (`0x005abc50`, fields at `0x005abc78`)
- Header table: `0x00597f98` (empty)
- `num_fields = 2`
- **Total full-sync body width: `10` bits**

| Field | Struct Offset | Type Desc VA | Type Name | Wire Width | Source in `FUN_0051e300` |
| --- | --- | --- | --- | --- | --- |
| `0` | `+0x00` | `0x00598050` | `object_index` | `9` bits | `local_8` (`FUN_004dd080(this)`, `0` if `-1`) |
| `1` | `+0x04` | `0x00598308` | `boolean` | `1` bit | `local_4` (`(uint8)param_1`) |

### `0x0a` (`0x005998b8`, fields at `0x005998e0`)
- Header table: `0x00597f98` (empty)
- `num_fields = 6`
- **Total full-sync body width: `87` bits**

| Field | Struct Offset | Type Desc VA | Type Name | Wire Width | Source in `FUN_00473590` |
| --- | --- | --- | --- | --- | --- |
| `0` | `+0x00` | `0x00598478` | `player_index` | `5` bits | `local_14` (`FUN_004dd080(this)`, `0` if `-1`) |
| `1` | `+0x04` | `0x00597fb8` | `integer_large` | `32` bits | `local_10` (`param_1`, event/damage ID) |
| `2` | `+0x08` | `0x00598050` | `object_index` | `9` bits | `local_c` (`FUN_004dd080(unaff_EDI)`, `0` if `-1`) |
| `3` | `+0x0c` | `0x005983e0` | `integer_medium` | `16` bits | `local_8` (`(uint16)param_2`) |
| `4` | `+0x0e` | `0x005983e0` | `integer_medium` | `16` bits | `local_6` (`(uint16)param_3`) |
| `5` | `+0x10` | `0x00598050` | `object_index` | `9` bits | `local_4` (`FUN_004dd080(param_4)`, `0` if `-1`) |

---

## 3. Primary Server Send Sites (`FUN_004d93e0` Callers)

All three send sites were located by scanning the 72 callers of `FUN_004d93e0` in `haloceded.exe`:

| Msg Type | Send Function | Call VA | `header_flag` | Dispatch | Channel / Priority |
| --- | --- | --- | --- | --- | --- |
| `0x07` | `FUN_00471f70` | `0x00471fcf` | `0` | **Broadcast** (`FUN_004cc440`) if `unaff_EDI == -1`, else **Unicast** (`FUN_004cc2f0`) | Channel `1`, priority `3` |
| `0x09` | `FUN_0051e300` | `0x0051e358` | `0` | **Broadcast** (`FUN_004cc440`) | Channel `1`, priority `3` |
| `0x0a` | `FUN_00473590` | `0x0047363f` | `0` | **Broadcast** (`FUN_004cc440`) | Channel `1`, priority `3` |

### Disassembly Notes

1. **`FUN_00471f70` (`0x07`)**:
   - Encodes `local_10` (4-field struct) with `FUN_004d93e0(puVar1, 0x7ff8, 0, 7, 0, &param_1, 0, 1, '\0')`.
   - Maps `this` via `FUN_004dd080` (falling back to `0` if `-1`).
   - Sends to all clients when `unaff_EDI == -1`, otherwise unicasts.

2. **`FUN_0051e300` (`0x09`)**:
   - Encodes `local_8` (`object_index`, 9 bits) + `local_4` (`boolean`, 1 bit) with `FUN_004d93e0(param_1, 0x7ff8, 0, 9, 0, &param_1, 0, 1, '\0')`.
   - Always broadcasts via `FUN_004cc440`.

3. **`FUN_00473590` (`0x0a`)**:
   - Encodes `local_14` (6-field struct) with `FUN_004d93e0(&param_2, 0x7ff8, 0, 10, 0, &param_2, 0, 1, '\0')`.
   - Resolves three indices via `FUN_004dd080` (`local_14` from `this`, `local_c` from `unaff_EDI`, `local_4` from `param_4`), each defaulting to `0` if `-1`.
   - Always broadcasts via `FUN_004cc440`.

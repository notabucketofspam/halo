# 33 — Event Enums (`0x07`, `0x09`, `0x0a`) & Kill-Feed Investigation (`haloceded.exe`)

This document extends `docs/32_player_lifecycle_and_events.md` with verified caller traces from Ghidra for messages **`0x07`**, **`0x09`**, and **`0x0a`**, and documents the initial scan of `PTR_DAT_005573c0` for multiplayer kill-feed / HUD event messages.

---

## 1. Summary of Findings

None of `0x07`, `0x09`, or `0x0a` is the multiplayer kill-feed / HUD event notification message:

| Msg Type | Send Function | Verified Meaning | Callers |
| --- | --- | --- | --- |
| `0x07` | `FUN_00471f70` | **Player add / sync** (`machine_player_slot`, `player_datum`, `player_index`, `team_or_info`) — paired with `0x08` (`FUN_00472020`) | 2 |
| `0x09` | `FUN_0051e300` | **Unit vehicle enter / exit boolean sync** (`object_index`, `is_exiting`) | 14 |
| `0x0a` | `FUN_00473590` | **Player / unit action event** (weapon pickup/swap, device use, vehicle enter/seat, flip vehicle) | 3 |

---

## 2. Message `0x07` — `FUN_00471f70` (Player Add / Sync)

### Calling Convention & Argument Mapping (from disassembly at `0x00471f70`)

| Register / Stack | Wire Field | Width | Meaning |
| --- | --- | --- | --- |
| `AL` | `0` (`local_10[0]`) | `8` bits (`integer_small`) | Player slot / machine index (`*(byte *)(ESI + 0x1f)` or `BL`) |
| `ECX` (`this`) | `1` (`local_c`) | `32` bits (`integer_large`) | Player datum handle from `FUN_004c41c0` |
| `FUN_004dd080(ECX)` | `2` (`local_8`) | `5` bits (`player_index`) | Mapped network player index (`0` if `-1`) |
| `[ESP+4]` (`param_1`) | `3` (`local_4`) | `32` bits (`integer_large`) | `*(dword *)(player_entry + 0x20)` (player field at `+0x20`) |
| `EDI` (implicit) | — | — | Target client index for unicast (`FUN_004cc2f0`), or `-1` for broadcast (`FUN_004cc440`) |

### Callers (`get_xrefs_to 0x00471f70`)

| Caller Function | Call VA | `AL` (8-bit subtype) | `ECX` (32-bit int) | `param_1` (32-bit int) | `EDI` (Dispatch) |
| --- | --- | --- | --- | --- | --- |
| `FUN_004ca2f0` | `0x004ca448` | `*(byte *)(ESI + 0x1f)` | `EBX` (`FUN_004c41c0`) | `*(dword *)(EBP + 0x20)` | `*(dword *)(ESP + 0x10)` (unicast or broadcast) |
| `FUN_004ca4f0` | `0x004ca548` | `BL` (arg to `FUN_004c41c0`) | `ESI` (`FUN_004c41c0`) | `*(dword *)(EAX + 0x20)` | `-1` (broadcast) |

In `FUN_004ca2f0`, immediately after `FUN_00471f70`, the server checks `*(player_entry + 0x34)` (slave unit object index) and, if valid and flag `0x4` at `+0x106` is clear, calls `FUN_00472020` (message **`0x08`**) to sync the unit's parent vehicle, seat, weapons, and state.

---

## 3. Message `0x09` — `FUN_0051e300` (Unit Vehicle Enter / Exit Sync)

- **Payload**: `object_index` (`9` bits) + `boolean` (`1` bit) = `10` bits.
- **Verified Meaning**: Syncs a unit entering or exiting a vehicle seat.
  - **`FUN_0051e400`** (enter vehicle): sets unit state `0x1b` at `unit + 0x2a3` and calls `FUN_0051e300(unit_idx, 0)` when `unit[1] == 0`.
  - **`FUN_0051e5d0`** (exit vehicle): detaches unit from `parent_object` (`unit[0x47]`) / `seat_index` (`unit[0xbc]`), clears seat pointers, and calls `FUN_0051e300(unit_idx, 1)` when `param_2 == 0 && param_4 == 1 && unit[1] == 0`.
  - **`FUN_00482420`** (teleport unit out of vehicle): detaches unit from vehicle seat and calls `FUN_0051e300(unit_idx, 1)`.

### All 14 Callers (`get_xrefs_to 0x0051e300`)

| Caller Function | Call VA | Caller Function | Call VA |
| --- | --- | --- | --- |
| `FUN_0040b090` | `0x0040b728` | `FUN_0051bcd0` | `0x0051c0c8` |
| `FUN_00433eb0` | `0x004344e8` | `FUN_0051c450` | `0x0051c988` |
| `FUN_0046f890` | `0x0046fd15` | `FUN_0051cae0` | `0x0051d1eb` |
| `FUN_00470280` | `0x00470630` | `FUN_0051d580` | `0x0051db48` |
| `FUN_00482420` | `0x00482821` | `FUN_0051e400` | `0x0051e5ba` |
| `FUN_0050b0c0` | `0x0050b6c4` | `FUN_0051e5d0` | `0x0051e955` |
| `FUN_0050b0c0` | `0x0050ba63` | `FUN_00519430` | `0x00519d44` |

---

## 4. Message `0x0a` — `FUN_00473590` (Player / Unit Action Event)

### Payload Fields

| Field | Wire Type | Meaning |
| --- | --- | --- |
| `0` | `player_index` (`5` bits) | Actor player index (`FUN_004dd080(this)`) |
| `1` | `integer_large` (`32` bits) | Flag / sub-param (`1` in `FUN_00473670` and `FUN_00472e40`, `0` in `FUN_00473940`) |
| `2` | `object_index` (`9` bits) | Target object index (`FUN_004dd080(unaff_EDI)`) |
| `3` | `integer_medium` (`16` bits) | Action type ID (`*(ushort *)(player + 0x28)`) |
| `4` | `integer_medium` (`16` bits) | Action sub-parameter / seat index (`*(ushort *)(player + 0x2a)`) |
| `5` | `object_index` (`9` bits) | Secondary object index (e.g., replaced weapon handle, or `-1`) |

### Callers (`get_xrefs_to 0x00473590`)

| Caller Function | Call VA | `param_1` | `param_2` (Action Type) | `param_3` (Sub-param) | `param_4` (Obj 2) |
| --- | --- | --- | --- | --- | --- |
| `FUN_00473670` | `0x004737bf` | `1` | `*(ushort *)(player + 0x28)` (`6` or `7`) | `*(ushort *)(player + 0x2a)` | Weapon handle (`iVar8`) or `-1` |
| `FUN_00472e40` | `0x00473171` | `1` | `7` | `0xffffffff` | `-1` |
| `FUN_00473940` | `0x00473c73` | `0` | `*(ushort *)(player + 0x28)` (`5`, `8`, `9`, `10`, `11`) | `*(ushort *)(player + 0x2a)` | `-1` |

### Action Type Enum (`player + 0x28`)

| Value | Handler | In-Game Meaning |
| --- | --- | --- |
| `5` | `FUN_00473940` | Activate / use device or item (`FUN_0051f250`, `FUN_0051f130`) |
| `6` | `FUN_00473670` | Swap weapon (replaces current weapon at `unit + 0x2f8 + slot * 4`) |
| `7` | `FUN_00473670`, `FUN_00472e40` | Pick up weapon / item / objective |
| `8`, `9` | `FUN_00473940` | Enter vehicle / seat (`FUN_005187d0`, `FUN_00518900`, ejects seat if needed) |
| `10` (`0xa`) | `FUN_00473940` | Call `FUN_0044bf50()` |
| `11` (`0xb`) | `FUN_00473940` | **Flip vehicle** (orientation check against `0.70710677` = cos 45°, sets flags at `obj + 0x4cc`) |

---

## 5. `PTR_DAT_005573c0` Scan & Kill-Feed / HUD Message Notes

- `PTR_DAT_005573c0` contains **57** message descriptor pointers (`0x00` through `0x38`, null-terminated at `0x005574a4`).
- The string `"hud_message"` exists at `0x0055f32c` with a single DATA xref at **`0x00599a50`**.
- Candidate descriptors inspected:
  - **`0x06`** (`0x005a3ee8`): `max_count = 1`, header `0x00597f98` (empty), `num_fields = 3`.
  - **`0x15`** (`0x00598ac8`): `max_count = 1`, header `0x00598a9c`, `num_fields = 17` (first fields use `0x005983e0` `integer_medium`).
  - **`0x16`** (`0x00598c10`): `max_count = 1`, header `0x00597f98` (empty), `num_fields = 1` (`0x00597fb8` `integer_large`).
  - **`0x17`** (`0x00598c58`): `max_count = 1`, header `0x00597f98` (empty), `num_fields = 1` (`0x00598308` `boolean`).
- Follow-up needed: inspect descriptor `0x00599a50` / remaining entries in `PTR_DAT_005573c0` and trace the `FUN_004d93e0` callers for `0x15` (`17` fields) and `0x06` (`3` fields) to confirm the exact multiplayer kill-feed / HUD event message.

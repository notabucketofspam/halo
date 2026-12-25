# 18 — World State & Object Position Messages (`haloceded.exe`)

This document captures the housekeeping fix to `control_flags` (`docs/17_server_updates_26_and_23.md` and `tools/gt2_parser.py`) and the descriptor-level field schemas extracted from `haloceded.exe` for the remaining server-to-client bitstream message IDs (`0x02`, `0x03`, `0x04`, `0x05`, `0x1f`, `0x20`, `0x21`, `0x35`, `0x36`).

---

## 1. Housekeeping Fix: `control_flags` Wire Width

In `docs/17_server_updates_26_and_23.md` and `tools/gt2_parser.py` (`MSG_26_FIELDS`), `control_flags` (`0x005a8f80`) has been corrected from **`15`** bits to **`10`** wire bits, matching the 10 enabled bits `[0, 1, 4, 6, 7, 10, 11, 12, 13, 14]` documented in `docs/15_control_flags_and_chat.md`.

---

## 2. Descriptor XREFs

All 9 message descriptors are referenced solely from the dispatch table `PTR_DAT_005573c0`:

| ID | Descriptor VA | Table Entry VA | `max_count` | Header Table | `num_fields` | Capture Role |
| --- | --- | --- | --- | --- | --- | --- |
| `0x02` | `0x005a6d40` | `0x005573c8` | `1` | `0x005a6bf0` | `3` | Live update (UNR, 18 B; Frames 14–15) — object position & velocity |
| `0x03` | `0x005a7458` | `0x005573cc` | `1` | `0x005a6bf0` | `5` | Live update (REL, 23 B) — object position, translational velocity, metadata |
| `0x04` | `0x005abe70` | `0x005573d0` | `1` | `0x005abe08` | `4` | Live update (REL, 8 B; Frame 30) — unit grenade & weapon/state update |
| `0x05` | `0x005aba90` | `0x005573d4` | `1` | `0x005aba28` | `6` | Live update (32–218 B) — remote biped/entity state with locality reference position |
| `0x1f` | `0x005a6c48` | `0x0055743c` | `1` | `0x00597f98` | `12` | Join snapshot (REL, 810 B; Frame 12) — object/entity creation snapshot |
| `0x20` | `0x005a7320` | `0x00557440` | `1` | `0x00597f98` | `16` | Join snapshot (REL, 269 B; Frame 16) — object/entity creation snapshot |
| `0x21` | `0x005a96a0` | `0x00557444` | `1` | `0x00597f98` | `11` | Join snapshot (REL, 368 B; Frame 9) — server settings / game info |
| `0x35` | `0x005aa4a8` | `0x00557494` | `16` | `0x00597f98` | `2` | Batch list (`max_count=16`, 4-bit count) — `(integer_small, integer_large)` |
| `0x36` | `0x005aa840` | `0x00557498` | `1` | `0x00597f98` | `1` | Join snapshot (REL, 1284 B; Frame 11) — single large payload (`0x005aa7d8`) |

---

## 3. Type Descriptor Summary

| Type Descriptor | Name | Write / Read Fn | Config Addr | Notes / Wire Width |
| --- | --- | --- | --- | --- |
| `0x00598050` | `object_index` | `0x004d6670` / `0x004d66a0` | `0x00598020` | `max = 0x1ff` (511) |
| `0x00598370` | `integer_small` | `0x004d54d0` / `0x004d5600` | `0x005f556c` | Size class `0` (8 bits) |
| `0x005983e0` | `integer_medium` | `0x004d54d0` / `0x004d5600` | `0x005983d8` | Size class `1` (16 bits) |
| `0x00597fb8` | `integer_large` | `0x004d54d0` / `0x004d5600` | `0x00597fb0` | Size class `2` (32 bits) |
| `0x00598308` | `boolean` | `0x004d5750` / `0x004d5790` | `NULL` | 1 bit |
| `0x005ab930` | `time` | `0x004d6ef0` / `0x004d5730` | `NULL` | 32 bits |
| `0x005a6478` | `point3d` | `0x004d6860` / `0x004d6af0` | `0x005a6470` | 3 × 32-bit IEEE-754 LE float (or 3-bit mask + axes when delta) |
| `0x005a6800` | `translational_velocity` | `0x004d8120` / `0x004d8330` | `0x005a64e0` | Range `[-100.0, 100.0]`, 16 bits/component |
| `0x005a6b88` | `angular_velocity` | `0x004d8120` / `0x004d8330` | `0x005a6868` | Range `[-8.0, 8.0]`, 16 bits/component |
| `0x005a6e50` | `locality_reference_position` | `0x004d7680` / `0x004d7970` | `NULL` | Reference position for remote entity updates |
| `0x005a6408` | `fixed_width_normal_8bit` | `0x004d7350` / `0x004d7510` | `0x005a63f8` | 16 bits quantized normal |
| `0x005a70e0` | `fixed_width_6bits` | `0x004d6fa0` / `0x004d7050` | `0x005a70d4` | 6 bits (`max = 0x3f`) |
| `0x005ab620` | `grenade_counts` | `0x004d70b0` / `0x004d7100` | `NULL` | Unit grenade counts |
| `0x005ab690` | `fixed_width_3bits` | `0x004d6fa0` / `0x004d7050` | `0x005ab688` | 3 bits (`max = 0x07`) |

---

## 4. Object / Biped Position Update Schemas

### Message `0x02` (`0x005a6d40`) — Object Position & Velocity Update

**Header Table (`0x005a6bf0`, 4 entries):**

| Index | Offset | Type Desc | Name |
| --- | --- | --- | --- |
| `0` | `+0x00` | `0x00598050` | `object_index` |
| `1` | `+0x04` | `0x00598370` | `integer_small` |
| `2` | `+0x05` | `0x00598370` | `integer_small` |
| `3` | `+0x06` | `0x00598308` | `boolean` |

**Body Fields (`0x005a6d40 + 0x28`, 3 fields):**

| Pres Bit | Offset | Type Desc | Name |
| --- | --- | --- | --- |
| `0` | `+0x00` | `0x005a6478` | `point3d` |
| `1` | `+0x0c` | `0x005a6800` | `translational_velocity` |
| `2` | `+0x18` | `0x005a6b88` | `angular_velocity` |

---

### Message `0x03` (`0x005a7458`) — Object Position, Velocity & State Update

**Header Table (`0x005a6bf0`, shared with `0x02`):** `object_index`, `integer_small`, `integer_small`, `boolean`.

**Body Fields (`0x005a7458 + 0x28`, 5 fields):**

| Pres Bit | Offset | Type Desc | Name |
| --- | --- | --- | --- |
| `0` | `+0x00` | `0x005a6478` | `point3d` |
| `1` | `+0x0c` | `0x005a6800` | `translational_velocity` |
| `2` | `+0x24` | `0x005983e0` | `integer_medium` |
| `3` | `+0x26` | `0x005983e0` | `integer_medium` |
| `4` | `+0x28` | `0x005a70e0` | `fixed_width_6bits` |

---

### Message `0x04` (`0x005abe70`) — Unit Grenade / Weapon State Update

**Header Table (`0x005abe08`, 5 entries):** `object_index`, `integer_small`, `integer_small`, `boolean`, `boolean`.

**Body Fields (`0x005abe70 + 0x28`, 4 fields):**

| Pres Bit | Offset | Type Desc | Name |
| --- | --- | --- | --- |
| `0` | `+0x00` | `0x005ab620` | `grenade_counts` |
| `1` | `+0x04` | `0x005ab690` | `fixed_width_3bits` |
| `2` | `+0x08` | `0x005a70e0` | `fixed_width_6bits` |
| `3` | `+0x0c` | `0x00598308` | `boolean` |

---

### Message `0x05` (`0x005aba90`) — Remote Entity / Biped Full State Update

**Header Table (`0x005aba28`, 5 entries):**

| Index | Offset | Type Desc | Name |
| --- | --- | --- | --- |
| `0` | `+0x05` | `0x00598370` | `integer_small` |
| `1` | `+0x04` | `0x00598370` | `integer_small` |
| `2` | `+0x00` | `0x00598050` | `object_index` |
| `3` | `+0x08` | `0x005ab930` | `time` |
| `4` | `+0x06` | `0x00598308` | `boolean` |

**Body Fields (`0x005aba90 + 0x28`, 6 fields):**

| Pres Bit | Offset | Type Desc | Name |
| --- | --- | --- | --- |
| `0` | `+0x00` | `0x00598308` | `boolean` |
| `1` | `+0x04` | `0x005a6e50` | `locality_reference_position` |
| `2` | `+0x10` | `0x005a6800` | `translational_velocity` |
| `3` | `+0x1c` | `0x005a6b88` | `angular_velocity` |
| `4` | `+0x28` | `0x005a6408` | `fixed_width_normal_8bit` |
| `5` | `+0x34` | `0x005a6408` | `fixed_width_normal_8bit` |

---

### Message `0x35` (`0x005aa4a8`) — Batch Entry (`max_count = 16`)

- Header Table: `0x00597f98` (empty)
- Body Fields (2 fields): `integer_small` (`+0x00`), `integer_large` (`+0x04`).

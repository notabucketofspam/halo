# 38 — World Object & Vehicle Lifecycle Schemas (`0x1d`–`0x20`, `0x28`, `0x2a`) (`haloceded.exe`)

This document records the exact bit-level wire schemas, type descriptor configs, and primary server send sites (`FUN_004d93e0` callers) for Halo CE's world object and vehicle lifecycle messages:
- **`0x1d`** (`0x005abf60`, `17` fields) — Unit / biped creation
- **`0x1e`** (`0x005a6f90`, `11` fields) — Object / vehicle creation
- **`0x1f`** (`0x005a6c48`, `12` fields) — Item / equipment / scenery creation
- **`0x20`** (`0x005a7320`, `16` fields) — Weapon creation
- **`0x28`** (`0x005aad20`, header `0x005aac90`, `6` fields) — Remote player / vehicle position & velocity update
- **`0x2a`** (`0x005aaec8`, header `0x005aadb8`, `13` fields) — Vehicle-seated remote player action & physics update (extends `0x29` with 5 vehicle state fields)

---

## 1. Newly Inspected Type Descriptors & Config Structs

| Type Desc VA | Kind | Name | Write / Read Fn | Config VA | Config Details / Wire Width |
| --- | --- | --- | --- | --- | --- |
| `0x005a6800` | `0x1a` (26) | `translational_velocity` | `0x004d8120` / `0x004d8330` | `0x005a64e0` | `min = -100.0f` (`0xc2c80000`), `max = +100.0f` (`0x42c80000`), `bits = 16` per axis (`w4 = 0x1f`, `w6 = 1`) → **1b zero preset / 49b non-zero full-sync** (1b flag + 3 × 16b quantized floats) |
| `0x005a6b88` | `0x1a` (26) | `angular_velocity` | `0x004d8120` / `0x004d8330` | `0x005a6868` | `min = -8.0f` (`0xc1000000`), `max = +8.0f` (`0x41000000`), `bits = 16` per axis (`w4 = 0x1f`, `w6 = 1`) → **48 bits** (3 × 16b quantized floats) |
| `0x005abef8` | `0x08` (8) | `object_change_colors` | `0x004d5bc0` / `0x004d5dc0` | `0x005abee8` | Array: `count = 12`, `elem_size = 4`, `elem_type = 0x00598128` (`real`) → **`384`b full / `12 + 32×k`b delta** |
| `0x005ab620` | `0x13` (19) | `grenade_counts` | `0x004d70b0` / `0x004d7100` | `0x00000000` | Packed grenade count field |
| `0x005ab690` | `0x14` (20) | `fixed_width_3bits` | `0x004d6fa0` / `0x004d7050` | `0x005ab688` | `bits = 3`, `mask = 7` → **3 bits** |

Previously verified types referenced below:
- `0x00597fb8`: `integer_large` (**32 bits**)
- `0x00598050`: `object_index` (**9 bits**)
- `0x00598308`: `boolean` (**1 bit**)
- `0x00598370`: `integer_small` (**8 bits**)
- `0x005983e0`: `integer_medium` (**16 bits**)
- `0x00598478`: `player_index` (**5 bits**)
- `0x005a3e70`: `definition_index` (**32 bits**)
- `0x005a6408`: `fixed_width_normal_8bit` (**40 bits PC mode / 16 bits legacy**)
- `0x005a6478`: `point3d` (**96 bits** abs)
- `0x005a6e50`: `locality_reference_position` (**75 bits** abs / **1 + 30 bits** delta)
- `0x005a70e0`: `fixed_width_6bits` (**6 bits**)
- `0x005a8ef0`: `update_tick_count` (**5 bits**)
- `0x005a8f80`: `control_flags` (**10 bits**)
- `0x005a8fe8`: `digital_throttle` (**4 bits**)
- `0x005a9058`: `fixed_width_1bit` (**1 bit**)
- `0x005a90c0`: `fixed_width_weapon_index` (**3 bits**)
- `0x005a9128`: `fixed_width_grenade_index` (**2 bits**)

---

## 2. Message Schemas

### 2.1 Message `0x1d` (`0x005abf60`) — Unit / Biped Creation
- Header table: `0x00597f98` (empty), `max_count = 1`, `num_fields = 17`

| Index | Offset | Type Desc VA | Type Name | Wire Width |
| --- | --- | --- | --- | --- |
| `0` | `+0x00` | `0x005a3e70` | `definition_index` | 32 bits |
| `1` | `+0x04` | `0x00598050` | `object_index` | 9 bits |
| `2` | `+0x08` | `0x005983e0` | `integer_medium` | 16 bits |
| `3` | `+0x0c` | `0x00598478` | `player_index` | 5 bits |
| `4` | `+0x10` | `0x00598050` | `object_index` | 9 bits |
| `5` | `+0x20` | `0x005a6408` | `fixed_width_normal_8bit` | 40b PC / 16b legacy |
| `6` | `+0x2c` | `0x005a6408` | `fixed_width_normal_8bit` | 40b PC / 16b legacy |
| `7` | `+0x44` | `0x005abef8` | `object_change_colors` | `384`b full / `12+32×k`b delta (12 × 4B `real`) |
| `8` | `+0x74` | `0x00598308` | `boolean` | 1 bit |
| `9` | `+0x78` | `0x005a70e0` | `fixed_width_6bits` | 6 bits |
| `10` | `+0x7c` | `0x00598370` | `integer_small` | 8 bits |
| `11` | `+0x14` | `0x005a6478` | `point3d` | 96 bits (abs) |
| `12` | `+0x38` | `0x005a6800` | `translational_velocity` | 1b zero / 49b full-sync |
| `13` | `+0x7d` | `0x005ab620` | `grenade_counts` | packed |
| `14` | `+0x80` | `0x005ab690` | `fixed_width_3bits` | 3 bits |
| `15` | `+0x84` | `0x005a70e0` | `fixed_width_6bits` | 6 bits |
| `16` | `+0x88` | `0x00598308` | `boolean` | 1 bit |

---

### 2.2 Message `0x1e` (`0x005a6f90`) — Object / Vehicle Creation
- Header table: `0x00597f98` (empty), `max_count = 1`, `num_fields = 11`

| Index | Offset | Type Desc VA | Type Name | Wire Width |
| --- | --- | --- | --- | --- |
| `0` | `+0x00` | `0x005a3e70` | `definition_index` | 32 bits |
| `1` | `+0x04` | `0x00598050` | `object_index` | 9 bits |
| `2` | `+0x08` | `0x005983e0` | `integer_medium` | 16 bits |
| `3` | `+0x0c` | `0x00598478` | `player_index` | 5 bits |
| `4` | `+0x10` | `0x00598050` | `object_index` | 9 bits |
| `5` | `+0x20` | `0x005a6408` | `fixed_width_normal_8bit` | 40b PC / 16b legacy |
| `6` | `+0x2c` | `0x005a6408` | `fixed_width_normal_8bit` | 40b PC / 16b legacy |
| `7` | `+0x44` | `0x005a6b88` | `angular_velocity` | 48 bits |
| `8` | `+0x50` | `0x00598370` | `integer_small` | 8 bits |
| `9` | `+0x14` | `0x005a6e50` | `locality_reference_position` | 75b abs / 1+30b delta |
| `10` | `+0x38` | `0x005a6800` | `translational_velocity` | 1b zero / 49b full-sync |

---

### 2.3 Message `0x1f` (`0x005a6c48`) — Item / Equipment Creation
- Header table: `0x00597f98` (empty), `max_count = 1`, `num_fields = 12`

| Index | Offset | Type Desc VA | Type Name | Wire Width |
| --- | --- | --- | --- | --- |
| `0` | `+0x00` | `0x005a3e70` | `definition_index` | 32 bits |
| `1` | `+0x04` | `0x00598050` | `object_index` | 9 bits |
| `2` | `+0x08` | `0x005983e0` | `integer_medium` | 16 bits |
| `3` | `+0x0c` | `0x00598478` | `player_index` | 5 bits |
| `4` | `+0x10` | `0x00598050` | `object_index` | 9 bits |
| `5` | `+0x14` | `0x00597fb8` | `integer_large` | 32 bits |
| `6` | `+0x24` | `0x005a6408` | `fixed_width_normal_8bit` | 40b PC / 16b legacy |
| `7` | `+0x30` | `0x005a6408` | `fixed_width_normal_8bit` | 40b PC / 16b legacy |
| `8` | `+0x54` | `0x00598370` | `integer_small` | 8 bits |
| `9` | `+0x18` | `0x005a6478` | `point3d` | 96 bits (abs) |
| `10` | `+0x3c` | `0x005a6800` | `translational_velocity` | 1b zero / 49b full-sync |
| `11` | `+0x48` | `0x005a6b88` | `angular_velocity` | 48 bits |

---

### 2.4 Message `0x20` (`0x005a7320`) — Weapon Creation
- Header table: `0x00597f98` (empty), `max_count = 1`, `num_fields = 16`

| Index | Offset | Type Desc VA | Type Name | Wire Width |
| --- | --- | --- | --- | --- |
| `0` | `+0x00` | `0x005a3e70` | `definition_index` | 32 bits |
| `1` | `+0x04` | `0x00598050` | `object_index` | 9 bits |
| `2` | `+0x08` | `0x005983e0` | `integer_medium` | 16 bits |
| `3` | `+0x0c` | `0x00598478` | `player_index` | 5 bits |
| `4` | `+0x10` | `0x00598050` | `object_index` | 9 bits |
| `5` | `+0x14` | `0x00597fb8` | `integer_large` | 32 bits |
| `6` | `+0x24` | `0x005a6408` | `fixed_width_normal_8bit` | 40b PC / 16b legacy |
| `7` | `+0x30` | `0x005a6408` | `fixed_width_normal_8bit` | 40b PC / 16b legacy |
| `8` | `+0x48` | `0x00598370` | `integer_small` | 8 bits |
| `9` | `+0x18` | `0x005a6478` | `point3d` | 96 bits (abs) |
| `10` | `+0x3c` | `0x005a6800` | `translational_velocity` | 1b zero / 49b full-sync |
| `11` | `+0x4a` | `0x005983e0` | `integer_medium` | 16 bits |
| `12` | `+0x4c` | `0x005983e0` | `integer_medium` | 16 bits |
| `13` | `+0x50` | `0x005a70e0` | `fixed_width_6bits` | 6 bits |
| `14` | `+0x54` | `0x005983e0` | `integer_medium` | 16 bits |
| `15` | `+0x56` | `0x005983e0` | `integer_medium` | 16 bits |

---

### 2.5 Message `0x28` (`0x005aad20`) — Vehicle Position & Physics Update
- Header table: `0x005aac90` (3 entries: `player_index` 5b, `update_id` 6b, `remote_player_update_sequence_number` 4b → **15 bits**)
- `max_count = 1`, `num_fields = 6`

| Index | Offset | Type Desc VA | Type Name | Wire Width |
| --- | --- | --- | --- | --- |
| `0` | `+0x00` | `0x00598050` | `object_index` | 9 bits |
| `1` | `+0x04` | `0x005a6e50` | `locality_reference_position` | 75b abs / 1+30b delta |
| `2` | `+0x10` | `0x005a6800` | `translational_velocity` | 1b zero / 49b full-sync |
| `3` | `+0x1c` | `0x005a6b88` | `angular_velocity` | 48 bits |
| `4` | `+0x28` | `0x005a6408` | `fixed_width_normal_8bit` | 40b PC / 16b legacy |
| `5` | `+0x34` | `0x005a6408` | `fixed_width_normal_8bit` | 40b PC / 16b legacy |

---

### 2.6 Message `0x2a` (`0x005aaec8`) — Vehicle-Seated Remote Player Update
- Header table: `0x005aadb8` (4 entries: `player_index` 5b, `update_id` 6b, `remote_player_action_update_baseline_id` 3b, `remote_player_update_sequence_number` 4b → **18 bits**)
- `max_count = 1`, `num_fields = 13`

| Index | Offset | Type Desc VA | Type Name | Wire Width |
| --- | --- | --- | --- | --- |
| `0` | `+0x00` | `0x005a8ef0` | `update_tick_count` | 5 bits |
| `1` | `+0x04` | `0x005a8f80` | `control_flags` | 10 bits |
| `2` | `+0x24` | `0x005a6408` | `fixed_width_normal_8bit` | 40b PC / 16b legacy |
| `3` | `+0x10` | `0x005a8fe8` | `digital_throttle` | 4 bits |
| `4` | `+0x18` | `0x005a9058` | `fixed_width_1bit` | 1 bit |
| `5` | `+0x1c` | `0x005a90c0` | `fixed_width_weapon_index` | 3 bits |
| `6` | `+0x1e` | `0x005a9128` | `fixed_width_grenade_index` | 2 bits |
| `7` | `+0x30` | `0x00598050` | `object_index` | 9 bits (**vehicle object**) |
| `8` | `+0x34` | `0x005a6e50` | `locality_reference_position` | 75b abs / 1+30b delta |
| `9` | `+0x40` | `0x005a6800` | `translational_velocity` | 1b zero / 49b full-sync |
| `10` | `+0x4c` | `0x005a6b88` | `angular_velocity` | 48 bits |
| `11` | `+0x58` | `0x005a6408` | `fixed_width_normal_8bit` | 40b PC / 16b legacy |
| `12` | `+0x64` | `0x005a6408` | `fixed_width_normal_8bit` | 40b PC / 16b legacy |

---

## 3. Side-by-Side Comparison: `0x29` vs. `0x2a`

Both messages share the exact same **18-bit header table** (`0x005aadb8`) and the exact same **7 leading action fields** (`5 + 10 + 16 + 4 + 1 + 3 + 2 = 41` bits). `0x2a` replaces `0x29`'s single `locality_reference_position` tail with the **6 vehicle state fields** from `0x28`:

| Field | `0x29` (`0x005aae10`, 8 fields) | `0x2a` (`0x005aaec8`, 13 fields) | Width |
| --- | --- | --- | --- |
| `0` | `update_tick_count` (`+0x00`) | `update_tick_count` (`+0x00`) | 5 bits |
| `1` | `control_flags` (`+0x04`) | `control_flags` (`+0x04`) | 10 bits |
| `2` | `fixed_width_normal_8bit` (`+0x24`) | `fixed_width_normal_8bit` (`+0x24`) | 16 bits |
| `3` | `digital_throttle` (`+0x10`) | `digital_throttle` (`+0x10`) | 4 bits |
| `4` | `fixed_width_1bit` (`+0x18`) | `fixed_width_1bit` (`+0x18`) | 1 bit |
| `5` | `fixed_width_weapon_index` (`+0x1c`) | `fixed_width_weapon_index` (`+0x1c`) | 3 bits |
| `6` | `fixed_width_grenade_index` (`+0x1e`) | `fixed_width_grenade_index` (`+0x1e`) | 2 bits |
| `7` | `locality_reference_position` (`+0x30`) | `object_index` (`+0x30`, vehicle) | `0x29`: 75b/31b; `0x2a`: 9 bits |
| `8` | — | `locality_reference_position` (`+0x34`) | 75b abs / 1+30b delta |
| `9` | — | `translational_velocity` (`+0x40`) | 48 bits |
| `10` | — | `angular_velocity` (`+0x4c`) | 48 bits |
| `11` | — | `fixed_width_normal_8bit` (`+0x58`) | 16 bits |
| `12` | — | `fixed_width_normal_8bit` (`+0x64`) | 16 bits |

---

## 4. Primary Server Send Sites (`FUN_004d93e0` Callers)

| Msg ID | Call Site VA | Enclosing Function | `header_flag` | Notes |
| --- | --- | --- | --- | --- |
| `0x1d` | `0x0050d110` | `FUN_0050cef0` | `0` | Unit / biped creation |
| `0x1e` | `0x004ada73` | `FUN_004ad900` | `0` | Object / vehicle creation |
| `0x1f` | `0x004a8b8e` | `FUN_004a8a10` | `0` | Item / equipment creation |
| `0x20` | `0x004b29e1` | `FUN_004b2840` | `0` | Weapon creation |
| `0x28` | `0x004d4a0b` | `FUN_004d4840` | `0` | Vehicle position/velocity update (`PUSH 0x28; PUSH 0x0`) |
| `0x2a` | `0x004d5396` | `FUN_004d51a0` | `0` | Vehicle-seated remote player update (full/baseline) |
| `0x2a` | `0x004d543b` | `FUN_004d51a0` | `1` | Vehicle-seated remote player update (delta) |

# 40 — Unknown Messages Batch 2 (`0x22`, `0x24`, `0x25`, `0x27`, `0x2b`–`0x33`, `0x36`) (`haloceded.exe`)

This document records the exact bit-level wire schemas, header tables, newly encountered type descriptors, and primary server send sites (`FUN_004d93e0` callers) for the **final 14 unknown messages** in `PTR_DAT_005573c0`, plus verification of the `time` (`0x005ab930`) type width from Batch 1.

---

## 1. Batch 1 Verification: `time` (`0x005ab930`)

- **Write function (`0x004d6ef0`)**: Compares `*(uint32 *)prev == *(uint32 *)cur` when `prev != NULL`; if equal, returns `0` without writing. Otherwise executes `PUSH 0x20; CALL 0x004bbb70`.
- **Read function (`0x004d5730`)**: Executes `MOV EAX, 0x20; CALL 0x004bbbd0`.
- **Confirmed wire bit width**: **`32` bits** (raw 32-bit tick/time value, delta-suppressed when unchanged).

---

## 2. Newly Inspected Type Descriptors

| Type Desc VA | Kind | Name | Write / Read Fn | Config VA (`cfg[...]`) | Exact Wire Width |
| --- | --- | --- | --- | --- | --- |
| `0x005ac1d0` | `0x08` | `parameters_protocol_array` | `0x004d5bc0` / `0x004d5dc0` | `0x005ac1c0` (`[0x40, 0x4, 0x597fb8, 0]`) | Variable (up to 64 × `integer_large` 32-bit entries) |
| `0x005aa890` | `0x00` | `local_player_update_sequence_number` | `0x004d54d0` / `0x004d5600` | `0x005aa88c` (`[0x5, ...]`) | **5 bits** |
| `0x005aa900` | `0x00` | `remote_player_action_update_baseline_id` | `0x004d54d0` / `0x004d5600` | `0x005aa8f8` (`[0x3, ...]`) | **3 bits** |
| `0x005aa970` | `0x00` | `remote_player_update_sequence_number` | `0x004d54d0` / `0x004d5600` | `0x005aa968` (`[0x4, ...]`) | **4 bits** |
| `0x005a8e80` | `0x00` | `update_id` | `0x004d54d0` / `0x004d5600` | `0x005a8e78` (`[0x6, ...]`) | **6 bits** |
| `0x005a8ef0` | `0x00` | `update_tick_count` | `0x004d54d0` / `0x004d5600` | `0x005a8ee8` (`[0x5, ...]`) | **5 bits** |
| `0x005a8f80` | `0x11` | `control_flags` | `0x004d6d60` / `0x004d6e60` | `0x005a8f58` (`[0xf, 0x101, ...]`) | **10 bits on wire** (15-bit mask, 5 disabled) |
| `0x005a8fe8` | `0x17` | `digital_throttle` | `0x004d7c00` / `0x004d7c70` | `0x00000000` | Packed (encoded via `0x004d7af0`) |
| `0x005a9058` | `0x14` | `fixed_width_1bit` | `0x004d6fa0` / `0x004d7050` | `0x005a9050` (`[0x1, 0x1, ...]`) | **1 bit** |
| `0x005a90c0` | `0x18` | `fixed_width_weapon_index` | `0x004d7cc0` / `0x004d7d20` | `0x00000000` | **3 bits** (`(is_none << 2) \| (idx & 3)`) |
| `0x005a9128` | `0x19` | `fixed_width_grenade_index` | `0x004d7d70` / `0x004d7dd0` | `0x00000000` | **2 bits** (`(is_none << 1) \| (idx & 1)`) |
| `0x00598128` | `0x01` | `real` | `0x004d56f0` / `0x004d5730` | `0x00000000` | **32 bits** (IEEE-754 float) |
| `0x005ab780` | `0x15` | `fixed_width_normal_16bit` | `0x004d7350` / `0x004d7510` | `0x005ab770` (`[0x10, 0x10, ...]`) | **40 bits PC / 32 bits legacy** |
| `0x005aa7d8` | `0x05` | `motd_text` | `0x004d5840` / `0x004d5940` | `0x005aa7d0` (`[0xff, 0, 5, ...]`) | Variable (ASCII string, max 255 bytes) |

---

## 3. Shared Header Tables

### 3.1 Header Table `0x005aaaf8` (used by `0x25`, `0x26`) — `3` fields (`14` bits)

| Index | Offset | Type Desc VA | Type Name | Wire Width |
| --- | --- | --- | --- | --- |
| `0` | `+0x00` | `0x00598478` | `player_index` | 5 bits |
| `1` | `+0x04` | `0x005a8e80` | `update_id` | 6 bits |
| `2` | `+0x05` | `0x005aa900` | `remote_player_action_update_baseline_id` | 3 bits |

### 3.2 Header Table `0x005aac90` (used by `0x27`, `0x28`) — `3` fields (`15` bits)

| Index | Offset | Type Desc VA | Type Name | Wire Width |
| --- | --- | --- | --- | --- |
| `0` | `+0x00` | `0x00598478` | `player_index` | 5 bits |
| `1` | `+0x04` | `0x005a8e80` | `update_id` | 6 bits |
| `2` | `+0x05` | `0x005aa970` | `remote_player_update_sequence_number` | 4 bits |

---

## 4. Message Body Schemas & Send Sites

| Msg ID | Descriptor VA | Header Table | Fields | Send Site (`FUN_004d93e0`) | In-Game Purpose |
| --- | --- | --- | --- | --- | --- |
| `0x22` | `0x005ac238` | `0x00597f98` (empty) | `+0x00` `integer_small` (8b), `+0x04` `parameters_protocol_array` (var) | `0x004d8a59` in `FUN_004d89f0` (`header_flag=EBX`) | **Protocol parameters array** sync |
| `0x24` | `0x005aaa40` | `0x00597f98` (empty) | `+0x00` `local_player_update_sequence_number` (5b), `+0x01` `update_id` (6b), `+0x04` `object_index` (9b), `+0x08` `locality_reference_position` (75b abs), `+0x14` `translational_velocity` (1b zero / 49b full-sync), `+0x20` `angular_velocity` (48b), `+0x2c` `fixed_width_normal_8bit` (40b PC / 16b legacy), `+0x38` `fixed_width_normal_8bit` (40b PC / 16b legacy) | `0x004d4ef4` in `FUN_004d4da0` | **Local player vehicle/physics state update** |
| `0x25` | `0x005aab40` | `0x005aaaf8` (14b) | `+0x00` `update_tick_count` (5b), `+0x04` `control_flags` (10b wire / 15-bit mask), `+0x24` `fixed_width_normal_8bit` (40b PC / 16b legacy), `+0x10` `digital_throttle`, `+0x18` `fixed_width_1bit` (1b), `+0x1c` `fixed_width_weapon_index` (3b), `+0x1e` `fixed_width_grenade_index` (2b) | `0x004d44fb` (`FUN_004d4340`, `header_flag=1`), `0x004d48d1` (`FUN_004d4840`, `header_flag=0`) | **Remote player action update** (control flags, throttle, weapon/grenade) |
| `0x27` | `0x005aacd8` | `0x005aac90` (15b) | `+0x00` `locality_reference_position` (75b abs / 1+30b delta) | `0x004d4976` in `FUN_004d4840` | **Remote player position update** (headered) |
| `0x2b` | `0x005a71b8` | `0x00597f98` (empty) | `+0x00` `object_index` (9b), `+0x04` `integer_medium` (16b), `+0x06` `integer_medium` (16b), `+0x08` `integer_medium` (16b) | `0x004b02f0` in `FUN_004b0260` | **Object/item 3×`int16` state event** (57b) |
| `0x2c` | `0x005a7150` | `0x00597f98` (empty) | `+0x00` `object_index` (9b), `+0x04` `integer_medium` (16b), `+0x06` `integer_medium` (16b) | `0x004af364` in `FUN_004af300` | **Object/item 2×`int16` state event** (41b) |
| `0x2d` | `0x005a7230` | `0x00597f98` (empty) | `+0x00` `object_index` (9b), `+0x04` `integer_medium` (16b), `+0x06` `integer_medium` (16b), `+0x08` `integer_medium` (16b) | `0x004b0630` in `FUN_004b05a0` | **Object/item 3×`int16` state event** (57b) |
| `0x2e` | `0x005a72a8` | `0x00597f98` (empty) | `+0x00` `object_index` (9b), `+0x04` `integer_medium` (16b), `+0x06` `integer_medium` (16b), `+0x08` `integer_medium` (16b) | `0x004b1880` in `FUN_004b17f0` | **Object/item 3×`int16` state event** (57b) |
| `0x2f` | `0x00598998` | `0x00597f98` (empty) | `+0x00` `object_index` (9b), `+0x04` `integer_large` (32b), `+0x08` `integer_medium` (16b) | `0x0045b340` in `FUN_0045b2d0` | **Game/object damage or event sync** (57b) |
| `0x30` | `0x005a6eb8` | `0x00597f98` (empty) | `+0x00` `object_index` (9b), `+0x04` `point3d` (96b) | `0x004aa8d1` in `FUN_004aa850` | **Object position sync** (105b) |
| `0x31` | `0x005ac0f0` | `0x00597f98` (empty) | `+0x00` `object_index` (9b), `+0x04` `real` (32b), `+0x08` `fixed_width_normal_16bit` (40b PC / 32b legacy) | `0x004dc6f5` in `FUN_004dc690` | **Object float + 16-bit normal state update** (81b PC / 73b legacy) |
| `0x32` | `0x005ac158` | `0x00597f98` (empty) | `+0x00` `object_index` (9b), `+0x04` `fixed_width_6bits` (6b), `+0x08` `boolean` (1b) | `0x004daf2c` in `FUN_004dae60` | **Object 6-bit state + boolean flag update** (16b) |
| `0x33` | `0x005a6f28` | `0x00597f98` (empty) | `+0x00` `object_index` (9b), `+0x04` `object_index` (9b), `+0x08` `integer_medium` (16b) | `0x004abf86` in `FUN_004abf10` | **Object-pair + `int16` interaction/event** (34b) |
| `0x36` | `0x005aa840` | `0x00597f98` (empty) | `+0x00` `motd_text` (var, max 255B ASCII) | `0x004d1bb9` in `FUN_004d1b70` | **MOTD (Message of the Day) text** |

# 39 — Unknown Messages Batch 1 (`0x00`–`0x05`, `0x16`, `0x17`, `0x19`, `0x1b`, `0x1c`) (`haloceded.exe`)

This document records the exact bit-level wire schemas, header tables, type descriptor details, and primary server send sites (`FUN_004d93e0` callers) for **Batch 1** of the remaining unknown messages in `PTR_DAT_005573c0`:
- **`0x00`** (`0x005ac0a8`, `1` field) — Object deletion / removal notification
- **`0x01`** (`0x005a7078`, header `0x005a6bf0`, `2` fields) — Headered object update (position + translational velocity)
- **`0x02`** (`0x005a6d40`, header `0x005a6bf0`, `3` fields) — Headered object update (position + translational + angular velocity)
- **`0x03`** (`0x005a7458`, header `0x005a6bf0`, `5` fields) — Headered weapon/item update (position + translational velocity + 2 × `uint16` + 6-bit value)
- **`0x04`** (`0x005abe70`, header `0x005abe08`, `4` fields) — Headered unit state update (`grenade_counts` + 3-bit + 6-bit + `boolean`)
- **`0x05`** (`0x005aba90`, header `0x005aba28`, `6` fields) — Headered vehicle/physics update (`boolean` + position + translational/angular velocity + 2 × `fixed_width_normal_8bit`)
- **`0x16`** (`0x00598c10`, `1` field) — Game-engine `integer_large` broadcast
- **`0x17`** (`0x00598c58`, `1` field) — Game-engine `boolean` trigger (broadcasts `1`)
- **`0x19`** (`0x005992d8`, `1` field) — Game-engine `integer_large` broadcast/unicast
- **`0x1b`** (`0x005abda0`, `3` fields) — Unit active-weapon / boolean state update
- **`0x1c`** (`0x005abb28`, `15` fields) — Large object / projectile / entity creation or sync

---

## 1. Newly Inspected Type Descriptor

| Type Desc VA | Kind | Name | Write / Read Fn | Config VA | Notes |
| --- | --- | --- | --- | --- | --- |
| `0x005ab930` | `0x12` (18) | `time` | `0x004d6ef0` / `0x004d5730` | `0x00000000` | Used in header table `0x005aba28` field `3` (offset `+0x08`). |

Previously verified types referenced below (from `docs/35` and `docs/38`):
- `0x00597fb8`: `integer_large` (**32 bits**)
- `0x00598050`: `object_index` (**9 bits**)
- `0x00598308`: `boolean` (**1 bit**)
- `0x00598370`: `integer_small` (**8 bits**)
- `0x005983e0`: `integer_medium` (**16 bits**)
- `0x00598478`: `player_index` (**5 bits**)
- `0x005a3e70`: `definition_index` (**32 bits**)
- `0x005a6408`: `fixed_width_normal_8bit` (**40 bits PC mode / 16 bits legacy**)
- `0x005a6478`: `point3d` (**96 bits** abs)
- `0x005a6800`: `translational_velocity` (**1b zero preset / 49b non-zero full-sync**)
- `0x005a6b88`: `angular_velocity` (**48 bits**)
- `0x005a6e50`: `locality_reference_position` (**75 bits** abs / **1 + 30 bits** delta)
- `0x005a70e0`: `fixed_width_6bits` (**6 bits**)
- `0x005ab620`: `grenade_counts` (**packed**, config `0x00000000`)
- `0x005ab690`: `fixed_width_3bits` (**3 bits**)

---

## 2. Shared Header Tables

### 2.1 Header Table `0x005a6bf0` (used by `0x01`, `0x02`, `0x03`) — `4` fields (`26` bits)

| Index | Struct Offset | Type Desc VA | Type Name | Wire Width |
| --- | --- | --- | --- | --- |
| `0` | `+0x00` | `0x00598050` | `object_index` | 9 bits |
| `1` | `+0x04` | `0x00598370` | `integer_small` | 8 bits |
| `2` | `+0x05` | `0x00598370` | `integer_small` | 8 bits |
| `3` | `+0x06` | `0x00598308` | `boolean` | 1 bit |

### 2.2 Header Table `0x005abe08` (used by `0x04`) — `5` fields (`27` bits)

| Index | Struct Offset | Type Desc VA | Type Name | Wire Width |
| --- | --- | --- | --- | --- |
| `0` | `+0x00` | `0x00598050` | `object_index` | 9 bits |
| `1` | `+0x04` | `0x00598370` | `integer_small` | 8 bits |
| `2` | `+0x05` | `0x00598370` | `integer_small` | 8 bits |
| `3` | `+0x06` | `0x00598308` | `boolean` | 1 bit |
| `4` | `+0x07` | `0x00598308` | `boolean` | 1 bit |

### 2.3 Header Table `0x005aba28` (used by `0x05`) — `5` fields (`26` bits + `time`)

| Index | Struct Offset | Type Desc VA | Type Name | Wire Width |
| --- | --- | --- | --- | --- |
| `0` | `+0x05` | `0x00598370` | `integer_small` | 8 bits |
| `1` | `+0x04` | `0x00598370` | `integer_small` | 8 bits |
| `2` | `+0x00` | `0x00598050` | `object_index` | 9 bits |
| `3` | `+0x08` | `0x005ab930` | `time` | `32` bits (delta-suppressed; verified in `40_`) |
| `4` | `+0x06` | `0x00598308` | `boolean` | 1 bit |

---

## 3. Message Body Schemas

### 3.1 Message `0x00` (`0x005ac0a8`) — Object Deletion / Removal
- Header table: `0x00597f98` (empty), `max_count = 1`, `num_fields = 1` (**9 bits** total)

| Index | Offset | Type Desc VA | Type Name | Wire Width |
| --- | --- | --- | --- | --- |
| `0` | `+0x00` | `0x00598050` | `object_index` | 9 bits |

### 3.2 Message `0x01` (`0x005a7078`) — Headered Object Update (Position + Velocity)
- Header table: `0x005a6bf0` (26 bits), `max_count = 1`, `num_fields = 2`

| Index | Offset | Type Desc VA | Type Name | Wire Width |
| --- | --- | --- | --- | --- |
| `0` | `+0x00` | `0x005a6e50` | `locality_reference_position` | 75b abs / 1+30b delta |
| `1` | `+0x0c` | `0x005a6800` | `translational_velocity` | 1b zero / 49b full-sync |

### 3.3 Message `0x02` (`0x005a6d40`) — Headered Object Update (Position + Linear/Angular Velocity)
- Header table: `0x005a6bf0` (26 bits), `max_count = 1`, `num_fields = 3`

| Index | Offset | Type Desc VA | Type Name | Wire Width |
| --- | --- | --- | --- | --- |
| `0` | `+0x00` | `0x005a6478` | `point3d` | 96 bits (abs) |
| `1` | `+0x0c` | `0x005a6800` | `translational_velocity` | 1b zero / 49b full-sync |
| `2` | `+0x18` | `0x005a6b88` | `angular_velocity` | 48 bits |

### 3.4 Message `0x03` (`0x005a7458`) — Headered Weapon / Item Update
- Header table: `0x005a6bf0` (26 bits), `max_count = 1`, `num_fields = 5`

| Index | Offset | Type Desc VA | Type Name | Wire Width |
| --- | --- | --- | --- | --- |
| `0` | `+0x00` | `0x005a6478` | `point3d` | 96 bits (abs) |
| `1` | `+0x0c` | `0x005a6800` | `translational_velocity` | 1b zero / 49b full-sync |
| `2` | `+0x24` | `0x005983e0` | `integer_medium` | 16 bits |
| `3` | `+0x26` | `0x005983e0` | `integer_medium` | 16 bits |
| `4` | `+0x28` | `0x005a70e0` | `fixed_width_6bits` | 6 bits |

### 3.5 Message `0x04` (`0x005abe70`) — Headered Unit State Update
- Header table: `0x005abe08` (27 bits), `max_count = 1`, `num_fields = 4`

| Index | Offset | Type Desc VA | Type Name | Wire Width |
| --- | --- | --- | --- | --- |
| `0` | `+0x00` | `0x005ab620` | `grenade_counts` | packed |
| `1` | `+0x04` | `0x005ab690` | `fixed_width_3bits` | 3 bits |
| `2` | `+0x08` | `0x005a70e0` | `fixed_width_6bits` | 6 bits |
| `3` | `+0x0c` | `0x00598308` | `boolean` | 1 bit |

### 3.6 Message `0x05` (`0x005aba90`) — Headered Vehicle / Physics Update
- Header table: `0x005aba28` (26 bits + `time`), `max_count = 1`, `num_fields = 6`

| Index | Offset | Type Desc VA | Type Name | Wire Width |
| --- | --- | --- | --- | --- |
| `0` | `+0x00` | `0x00598308` | `boolean` | 1 bit |
| `1` | `+0x04` | `0x005a6e50` | `locality_reference_position` | 75b abs / 1+30b delta |
| `2` | `+0x10` | `0x005a6800` | `translational_velocity` | 1b zero / 49b full-sync |
| `3` | `+0x1c` | `0x005a6b88` | `angular_velocity` | 48 bits |
| `4` | `+0x28` | `0x005a6408` | `fixed_width_normal_8bit` | 40b PC / 16b legacy |
| `5` | `+0x34` | `0x005a6408` | `fixed_width_normal_8bit` | 40b PC / 16b legacy |

### 3.7 Message `0x16` (`0x00598c10`) — Game-Engine `integer_large` Broadcast
- Header table: `0x00597f98` (empty), `max_count = 1`, `num_fields = 1` (**32 bits** total)

| Index | Offset | Type Desc VA | Type Name | Wire Width |
| --- | --- | --- | --- | --- |
| `0` | `+0x00` | `0x00597fb8` | `integer_large` | 32 bits |

### 3.8 Message `0x17` (`0x00598c58`) — Game-Engine `boolean` Trigger
- Header table: `0x00597f98` (empty), `max_count = 1`, `num_fields = 1` (**1 bit** total)

| Index | Offset | Type Desc VA | Type Name | Wire Width |
| --- | --- | --- | --- | --- |
| `0` | `+0x00` | `0x00598308` | `boolean` | 1 bit |

### 3.9 Message `0x19` (`0x005992d8`) — Game-Engine `integer_large` Broadcast / Unicast
- Header table: `0x00597f98` (empty), `max_count = 1`, `num_fields = 1` (**32 bits** total)

| Index | Offset | Type Desc VA | Type Name | Wire Width |
| --- | --- | --- | --- | --- |
| `0` | `+0x00` | `0x00597fb8` | `integer_large` | 32 bits |

### 3.10 Message `0x1b` (`0x005abda0`) — Unit Active-Weapon / Boolean State Update
- Header table: `0x00597f98` (empty), `max_count = 1`, `num_fields = 3` (**19 bits** total)

| Index | Offset | Type Desc VA | Type Name | Wire Width |
| --- | --- | --- | --- | --- |
| `0` | `+0x00` | `0x00598050` | `object_index` | 9 bits |
| `1` | `+0x04` | `0x00598050` | `object_index` | 9 bits |
| `2` | `+0x08` | `0x00598308` | `boolean` | 1 bit |

### 3.11 Message `0x1c` (`0x005abb28`) — Large Object / Entity Creation or Sync
- Header table: `0x00597f98` (empty), `max_count = 1`, `num_fields = 15`

| Index | Offset | Type Desc VA | Type Name | Wire Width |
| --- | --- | --- | --- | --- |
| `0` | `+0x00` | `0x005a3e70` | `definition_index` | 32 bits |
| `1` | `+0x04` | `0x00598050` | `object_index` | 9 bits |
| `2` | `+0x08` | `0x005983e0` | `integer_medium` | 16 bits |
| `3` | `+0x0c` | `0x00598478` | `player_index` | 5 bits |
| `4` | `+0x10` | `0x00598050` | `object_index` | 9 bits |
| `5` | `+0x14` | `0x00598050` | `object_index` | 9 bits |
| `6` | `+0x18` | `0x00598050` | `object_index` | 9 bits |
| `7` | `+0x1c` | `0x00598050` | `object_index` | 9 bits |
| `8` | `+0x20` | `0x00598050` | `object_index` | 9 bits |
| `9` | `+0x60` | `0x00598370` | `integer_small` | 8 bits |
| `10` | `+0x24` | `0x005a6478` | `point3d` | 96 bits (abs) |
| `11` | `+0x30` | `0x005a6408` | `fixed_width_normal_8bit` | 40b PC / 16b legacy |
| `12` | `+0x3c` | `0x005a6408` | `fixed_width_normal_8bit` | 40b PC / 16b legacy |
| `13` | `+0x48` | `0x005a6800` | `translational_velocity` | 1b zero / 49b full-sync |
| `14` | `+0x54` | `0x005a6b88` | `angular_velocity` | 48 bits |

---

## 4. Primary Server Send Sites (`FUN_004d93e0` Callers)

| Msg ID | Call Site VA | Enclosing Function | `header_flag` | Dispatch & Notes |
| --- | --- | --- | --- | --- |
| `0x00` | `0x004e0322` | `FUN_004e02d0` | `0` | Broadcast (`FUN_004cc440`, ch `1`, prio `3`); converts object handle to `object_index`, checks datum flag `0x08` (`FUN_004d67f0`). |
| `0x01`–`0x05` | `0x004a8f89`, `0x004ade1f`, `0x004b2e21`, `0x0050d5c5`, `0x005245ed` | `FUN_004a8e70`, `FUN_004add20`, `FUN_004b2d00`, `FUN_0050d460`, `FUN_00524430` | `0` | Dynamic `PUSH EAX; PUSH 0x0` dispatch across the 5 object/item/weapon/unit/vehicle update routines. |
| `0x16` | `0x00461992` | `FUN_00461960` | `0` | Broadcast (`FUN_004cc440`, ch `1`, prio `3`). Also sent at `0x0046824c` in `FUN_00468110`. |
| `0x17` | `0x004629e3` | `FUN_004629b0` | `0` | Broadcast (`FUN_004cc440`, ch `1`, prio `3`) with hardcoded `local_9 = 1`. |
| `0x19` | `0x004660b6` | `FUN_00466080` | `0` | Broadcast when `param_1 == -1` (`FUN_004cc440`), otherwise unicast (`FUN_004cc2f0`, ch `1`, prio `3`). |
| `0x1b` | `0x0051fd0e` | `FUN_0051fc60` | `0` | Broadcast (`FUN_004cc440`, ch `1`, prio `3`); sends unit `object_index`, active weapon `object_index` (`unit + 0x2f8 + *(short *)(unit + 0x2f2) * 4`), and a `boolean`. |
| `0x1c` | `0x0052405f` | *(no function defined)* | `0` | Direct `PUSH 0x1c; PUSH 0x0` send site inside the vehicle/object creation code block. |

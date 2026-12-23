# 22 — Join Reject Reason `3`, Combat/HUD Messages (`0x0b`, `0x0c`), & `control_flags`

This document records findings from `haloceded.exe` covering:
1. Why `FUN_004ca120` / `FUN_004c8cc0` rejects `PyBot` with packet `0x06` reason `3` when another client is already connected.
2. Bit-level field schemas for messages `0x0b` (damage/hit event) and `0x0c` (unit health/shield/state update).
3. The 10 wire-enabled bits of `control_flags` (`0x005a8f80`).

---

## 1. Root Cause of `0x06` Reason `3` (`FUN_004ca120` → `FUN_004c8cc0`)

### `FUN_004ca120(int param_1, int param_2)` (in_EAX = `network_game_player` struct, `0x20` bytes)
Decompiled checks in order:
1. **Machine index match:**
   ```c
   if (*(short *)(param_2 + 0xc) != (short)(char)in_EAX[0xe]) {
       return 0; // byte offset 0x1c in player struct must match server-assigned machine_index
   }
   ```
   `in_EAX[0xe]` (wchar_t index `0xe` = **byte offset `0x1c`**) is `machine_index`.
2. **Default team assignment:**
   If `(char)in_EAX[0xf] == -1` (byte offset `0x1e`, `team`), assigns team via `FUN_0046ada0(-1)`.
3. **Player name sanitization (does NOT reject):**
   - If name is empty (`*in_EAX == L'\0'`), or contains `%` or `|`, calls `FUN_004ca010(in_EAX)` to rewrite it.
   - Calls `FUN_004c9fd0()`, which loops through all 16 existing player slots (`in_EAX + 0x1ea`, stride `0x20` bytes) and compares `player_name` with `_wcscmp`. If a duplicate name is found, `FUN_004c9fd0()` returns `0` and `FUN_004ca120` calls `FUN_004ca010(in_EAX)` to deduplicate/rename it—it does **not** reject the join.
4. **Player slot insertion (`FUN_004c8cc0(param_1 + 8)`):**
   Returns `0` (triggering `0x06` reason `3`) if insertion fails.

### `FUN_004c8cc0(int param_1)` — Exact Rejection Condition
```c
if ((*(short *)(param_1 + 0x1e0) < (short)*(char *)(param_1 + 0x1dd)) &&
    (cVar1 = *(char *)(in_EAX + 7), -1 < cVar1 && cVar1 < '\x10') &&
    (cVar2 = *(char *)((int)in_EAX + 0x1d), -1 < cVar2 && cVar2 < '\x01')) {
    iVar5 = 0;
    pcVar4 = (char *)(param_1 + 0x1ff); // &slot[0].controller_index (base param_1+0x1e2, +0x1d)
    do {
        if ((pcVar4[-1] == cVar1) && (*pcVar4 == cVar2)) break; // duplicate (machine_index, controller_index)
        ...
        iVar5 = iVar5 + 4;
        pcVar4 = pcVar4 + 0x80;
    } while (iVar5 < 0x10);
    if ((iVar5 == 0x10) && (FUN_004c9230() != 0)) {
        // find first free slot where *(char *)(slot + 0x1f) == -1, copy 0x20 bytes, increment player_count
        return 1;
    }
}
return 0;
```

- **Exact conflict condition:** `FUN_004c8cc0` checks the 16 existing player slots (`param_1 + 0x1e2`, stride `0x20`) for any slot whose `(machine_index, controller_index)` pair (byte offsets **`+0x1c`** and **`+0x1d`**) matches the incoming player's `(cVar1, cVar2)`.
- If a match is found, the loop breaks early with `iVar5 < 0x10`, causing `FUN_004c8cc0` → `FUN_004ca120` to return `0`, which causes `FUN_004ccb80` to send `0x06` **reason `3`**.
- **Constraints on the incoming `0x0e` player struct (`0x20` bytes):**
  - `player + 0x1c` (`machine_index`): must equal `*(short *)(param_2 + 0xc)` and be in `[0, 15]`.
  - `player + 0x1d` (`controller_index`): must be `0` (`-1 < cVar2 && cVar2 < 1`).
  - `player + 0x1e` (`team`): `-1` triggers auto-assign via `FUN_0046ada0(-1)`.
  - `player + 0x1f` (`player_list_index`): assigned by `FUN_004c8cc0` (normally `-1` on incoming join).
  - Neither `cdkey_hash` nor IP nor duplicate `player_name` causes reason `3`.
- **Why `PyBot` succeeded first and failed second:** When `PyBot` connects first, no slot has `(machine_index = 0, controller_index = 0)`, so it passes. When another client is already connected with `(machine_index = 0, controller_index = 0)`, sending `machine_index = 0` collides with the existing slot and triggers reason `3`.

---

## 2. Combat & Health Message Schemas (`0x0b` and `0x0c`)

### Type Descriptor Config Summary
| Type Name | Type Desc VA | Read / Write Fn | Config VA | Config / Wire Width |
| --- | --- | --- | --- | --- |
| `integer_large` | `0x00597fb8` | `0x004d5600` / `0x004d54d0` | `0x00597fb0` | `2` (32-bit int / var-int) |
| `integer_medium` | `0x005983e0` | `0x004d5600` / `0x004d54d0` | `0x005983d8` | `1` (16-bit int / var-int) |
| `object_index` | `0x00598050` | `0x004d66a0` / `0x004d6670` | `0x00598020` | `max = 0x1ff` (511, 9-bit slot) |
| `damage_data_flags` | `0x005981c8` | `0x004d6e60` / `0x004d6d60` | `0x005981a0` | `num_bits = 8`, all 8 enabled (`[1,1,1,1,1,1,1,1]`) → **8 bits** |
| `vector3d` | `0x005980c0` | `0x004d6d00` / `0x004d6cf0` | `0x005980b8` | `3` × 32-bit float = **96 bits** |
| `vector2d` | `0x005ab8c8` | `0x004d6d00` / `0x004d6cf0` | `0x005ab8c0` | `2` × 32-bit float = **64 bits** |
| `real` | `0x00598128` | `0x004d5730` | — | **32 bits** (IEEE 754 float) |
| `boolean` | `0x00598308` | — | — | **1 bit** |

### Message `0x0b` (`0x00598230`) — Damage / Hit Event
`max_count = 1`, empty header, `num_fields = 6`, field array at `0x00598258`:

| Presence Bit | Struct Offset | Type | Wire Width |
| --- | --- | --- | --- |
| `0` | `+0x00` | `integer_large` | 32 bits (`config = 2`) |
| `1` | `+0x04` | `object_index` | 9 bits (`max = 0x1ff`) |
| `2` | `+0x08` | `damage_data_flags` | **8 bits** (`[1×8]`) |
| `3` | `+0x0c` | `vector3d` | **96 bits** (3× float32) |
| `4` | `+0x18` | `real` | **32 bits** (float32) |
| `5` | `+0x1c` | `real` | **32 bits** (float32) |

### Message `0x0c` (`0x005abca8`) — Unit / Biped Health, Shield & State Update
`max_count = 1`, empty header, `num_fields = 12`, field array at `0x005abcd0`:

| Presence Bit | Struct Offset | Type | Wire Width |
| --- | --- | --- | --- |
| `0` | `+0x00` | `object_index` | 9 bits (`max = 0x1ff`) |
| `1` | `+0x04` | `boolean` | **1 bit** |
| `2` | `+0x05` | `boolean` | **1 bit** |
| `3` | `+0x06` | `boolean` | **1 bit** |
| `4` | `+0x07` | `boolean` | **1 bit** |
| `5` | `+0x08` | `boolean` | **1 bit** |
| `6` | `+0x09` | `boolean` | **1 bit** |
| `7` | `+0x0a` | `boolean` | **1 bit** |
| `8` | `+0x0c` | `integer_medium` | 16 bits (`config = 1`) |
| `9` | `+0x10` | `real` | **32 bits** (float32) |
| `10` | `+0x14` | `vector2d` | **64 bits** (2× float32) |
| `11` | `+0x1c` | `integer_large` | 32 bits (`config = 2`) |

---

## 3. `control_flags` Action Bit Labels (10 Wire-Enabled Bits)

From `0x005a8f58` (`num_bits = 15`, enable mask `[1, 1, 0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 1, 1, 1]`) and `FUN_004ca860` (`local_40[8] & 0x4d0` cached at `*(uint *)(psVar3 + 0x8e)`):

| Bit | Mask | Wire Order | Cached in `0x4d0`? | Standard Halo Unit Control Flag |
| --- | --- | --- | --- | --- |
| `0` | `0x0001` | 1st | No | `crouch` |
| `1` | `0x0002` | 2nd | No | `jump` |
| `4` | `0x0010` | 3rd | **Yes** | `flashlight` |
| `6` | `0x0040` | 4th | **Yes** | `action` |
| `7` | `0x0080` | 5th | **Yes** | `melee` |
| `10` | `0x0400` | 6th | **Yes** | `reload` |
| `11` | `0x0800` | 7th | No | `primary_trigger` (fire) |
| `12` | `0x1000` | 8th | No | `secondary_trigger` (grenade) |
| `13` | `0x2000` | 9th | No | `grenade` (alt/secondary) |
| `14` | `0x4000` | 10th | No | `exchange_weapon` (switch weapon) |

*(Disabled on wire: bits `2`=`user1`, `3`=`user2`, `5`=`exact_facing`, `8`=`look_dont_turn`, `9`=`force_alert`.)*

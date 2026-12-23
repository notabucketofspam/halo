# 21 — Player Tracking, Roster & Remote Update Schemas (`haloceded.exe`)

This document captures the exact bit-level wire schemas needed to track remote players' names, teams, colors, biped `object_index` values, and live `(x, y, z)` positions in `haloceded.exe`, along with the verified Frame 9 (`0x21`) decode from `docs/sample_packets.tsv`.

---

## 1. `player_index` Type Descriptor (`0x00598478`)

| Field | Value | Notes |
| --- | --- | --- |
| Type descriptor | `0x00598478` | Inline name: `"player_index"` |
| Write / Read fn | `0x004d6670` / `0x004d66a0` | Shared unsigned bitfield helper with `object_index` |
| Config address | `0x00598448` | `+0x00 = 17` (`0x11`), `+0x04 = 17` (`0x11`), `+0x08 = 0` (computed at runtime) |
| **Wire bit width** | **5 bits** | `ceil(log2(17 + 1)) = 5` (valid values `0..15` for 16 players) |
| Null / sentinel | `17` (`0x11`) / `-1` | Mapped at call sites (e.g., `FUN_00472020`, `FUN_0050cef0`); `FUN_004d66a0` performs a raw unsigned `bitstream_read_bits(bit_count)` with no remapping |

---

## 2. Message `0x21` (`0x005a96a0`) — Server Info & Initial Player Roster

Header table: empty (`0x00597f98`), `max_count = 1`, `num_fields = 11`.

| Index | Body Offset | Type Desc | Name | Notes / Wire Layout |
| --- | --- | --- | --- | --- |
| `0` | `+0x000` | `0x005a95c0` | `network_game_name` | Config `0x005a95b8 = 64` (`0x40`); UTF-16LE server name |
| `1` | `+0x080` | `0x005a9400` | `network_map` | Config `0x005a93d8` (length-prefixed ASCII map name, e.g. `bloodgulch`) |
| `2` | `+0x104` | `0x00598930` | `game_variant` | Game variant block (contains UTF-16LE variant name, e.g. `Slayer`) |
| `3` | `+0x1dc` | `0x00598370` | `integer_small` | 8 bits |
| `4` | `+0x1dd` | `0x00598370` | `integer_small` | 8 bits |
| `5` | `+0x1de` | `0x005983e0` | `integer_medium` | 16 bits |
| `6` | `+0x1e0` | `0x005983e0` | `integer_medium` | 16 bits |
| `7` | `+0x1e2` | `0x005a9638` | `network_game_players` | Fixed-size array: `max_count = 16`, `elem_size = 0x20` (32 B), elem `0x005a9550` (`network_player`) |
| `8` | `+0x3e4` | `0x00597fb8` | `integer_large` | 32 bits |
| `9` | `+0x3e8` | `0x00597fb8` | `integer_large` | 32 bits |
| `10` | `+0x3ec` | `0x00597fb8` | `integer_large` | 32 bits |

### `network_player` Element Layout (`0x005a9550`, config `0x005a94d8`, `elem_size = 0x20`)

`network_game_players` uses the generic array reader `FUN_004d5dc0` (`0x004d5dc0`). Each of the 16 elements is a `network_player` struct with 7 fields:

| Index | Offset | Type Desc | Name | Wire Width |
| --- | --- | --- | --- | --- |
| `0` | `+0x00` | `0x005a9470` | `network_player_name` | UTF-16LE player name (up to 12 chars / 24 B) |
| `1` | `+0x18` | `0x005983e0` | `integer_medium` | 16 bits |
| `2` | `+0x1a` | `0x005983e0` | `integer_medium` | 16 bits |
| `3` | `+0x1c` | `0x00598370` | `integer_small` | 8 bits (team / color / slot metadata) |
| `4` | `+0x1d` | `0x00598370` | `integer_small` | 8 bits |
| `5` | `+0x1e` | `0x00598370` | `integer_small` | 8 bits |
| `6` | `+0x1f` | `0x00598370` | `integer_small` | 8 bits |

---

## 3. Player Spawn (`0x08`) & Biped Creation (`0x1d`)

### Message `0x08` (`0x005997c0`, sent by `FUN_00472020`)

Header table: empty (`0x00597f98`), `max_count = 1`, `num_fields = 12`.

| Index | Struct Offset | Type Desc | Name | Wire Width | Meaning (from `FUN_00472020`) |
| --- | --- | --- | --- | --- | --- |
| `0` | `+0x00` | `0x00598478` | `player_index` | 5 bits | Player slot index (`local_2c`) |
| `1` | `+0x04` | `0x00598050` | `object_index` | 9 bits | **Spawned biped `object_index`** (`local_28`, mapped from `in_EAX` via `FUN_004dd080`) |
| `2` | `+0x08` | `0x00597fb8` | `integer_large` | 32 bits | `local_24 = param_2` |
| `3` | `+0x0c` | `0x00598050` | `object_index` | 9 bits | Parent/vehicle `object_index` (`*(iVar6 + 0x11c)`) |
| `4` | `+0x10` | `0x005983e0` | `integer_medium` | 16 bits | `*(uint16 *)(iVar6 + 0x2f0)` |
| `5`–`8` | `+0x14`..`+0x20` | `0x00598050` | `object_index` ×4 | 9 bits each | Weapon slot `object_index` array (`iVar6 + 0x2f8`, 4 entries) |
| `9` | `+0x24` | `0x005983e0` | `integer_medium` | 16 bits | Selected/active weapon index (`iVar6 + 0x2f2`, fallback `0x2f4`) |
| `10` | `+0x26` | `0x005983e0` | `integer_medium` | 16 bits | `*(uint16 *)(player + 0x68)` |
| `11` | `+0x28` | `0x005983e0` | `integer_medium` | 16 bits | `*(uint16 *)(player + 0x6a)` |

### Message `0x1d` (`0x005abf60`, sent by `FUN_0050cef0`)

Header table: empty (`0x00597f98`), `max_count = 1`, `num_fields = 17`. Leading fields through `point3d`:

| Index | Struct Offset | Type Desc | Name | Wire Width | Meaning (from `FUN_0050cef0`) |
| --- | --- | --- | --- | --- | --- |
| `0` | `+0x00` | `0x005a3e70` | `definition_index` | 32 bits | Object tag definition (`*puVar1`) |
| `1` | `+0x04` | `0x00598050` | `object_index` | 9 bits | **Created biped `object_index`** (`local_8c`, mapped from `param_1`) |
| `2` | `+0x08` | `0x005983e0` | `integer_medium` | 16 bits | `*(uint16 *)(puVar1 + 0x2e)` |
| `3` | `+0x0c` | `0x00598478` | `player_index` | 5 bits | Owner `player_index` (`puVar1[0x30]`) |
| `4` | `+0x10` | `0x00598050` | `object_index` | 9 bits | Parent `object_index` (`puVar1[0x31]`) |
| `5`–`6` | `+0x20`, `+0x2c` | `0x005a6408` | `fixed_width_normal_8bit` ×2 | 16 bits each | Forward / up vectors |
| `7` | `+0x44` | `0x005abef8` | `object_change_colors` | variable | Biped change colors |
| `8` | `+0x74` | `0x00598308` | `boolean` | 1 bit | Unit flag (`(puVar1[0x81] >> 0x13) & 1`) |
| `9` | `+0x78` | `0x005a70e0` | `fixed_width_6bits` | 6 bits | State/animation field |
| `10` | — | `0x00598370` | `integer_small` | 8 bits | Metadata |
| `11` | — | `0x005a6478` | `point3d` | 96 bits (abs) | Initial world position `(x, y, z)` |

---

## 4. Remote-Player Update Header Tables (`0x27`–`0x2a`)

Both header tables directly identify the remote player being updated via **`player_index` (5 bits)** at entry `0`.

### `0x005aac90` (shared by `0x27` and `0x28`, 3 entries)

| Index | Offset | Type Desc | Name | Config | Wire Width |
| --- | --- | --- | --- | --- | --- |
| `0` | `+0x00` | `0x00598478` | `player_index` | `0x00598448` (`max = 17`) | **5 bits** |
| `1` | `+0x04` | `0x005a8e80` | `update_id` | `0x005a8e78` (`6`) | **6 bits** |
| `2` | `+0x05` | `0x005aa970` | `remote_player_update_sequence_number` | `0x005aa968` (`4`) | **4 bits** |

### `0x005aadb8` (shared by `0x29` and `0x2a`, 4 entries)

| Index | Offset | Type Desc | Name | Config | Wire Width |
| --- | --- | --- | --- | --- | --- |
| `0` | `+0x00` | `0x00598478` | `player_index` | `0x00598448` (`max = 17`) | **5 bits** |
| `1` | `+0x04` | `0x005a8e80` | `update_id` | `0x005a8e78` (`6`) | **6 bits** |
| `2` | `+0x05` | `0x005aa900` | `remote_player_action_update_baseline_id` | `0x005aa8f8` (`3`) | **3 bits** |
| `3` | `+0x08` | `0x005aa970` | `remote_player_update_sequence_number` | `0x005aa968` (`4`) | **4 bits** |

---

## 5. Frame 9 (`0x21`) Verification (`docs/sample_packets.tsv`)

Decrypted with DH exponent `x = 3280`, shared secret `000000000000000000000000000032c2`:

- `body_len = 368`, CRC32 valid (`True`)
- Frame header: `flen = 368`, `mode = 1`, `hflag = 0`, `msg_type = 0x21` (`pos = 19` bits)
- Extracted strings (added as `parse_msg_21()` in `tools/gt2_parser.py`):
  - **Server name** (`bit_off = 2`, byte `3`, UTF-16LE): **`My Halo CE Server`**
  - **Map name** (`bit_off = 2`, byte `42`, length-prefixed ASCII `len = 10`): **`bloodgulch`**
  - **Variant name** (`bit_off = 7`, byte `52`, UTF-16LE): **`Slayer`**
  - **Player 0 name** (`bit_off = 0`, byte `192`, UTF-16LE): **`4k my dude`**

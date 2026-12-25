# 26 — Bit-Level Wire Schemas: Roster `0x21` & In-Game Chat `0x0f` (`haloceded.exe`)

This document captures the exact type descriptors, config structs, serialization behavior, and server handler checks for:
1. Message `0x21` (`0x005a96a0`) — initial server info & player roster (11 body fields)
2. Message `0x0f` (`0x005a3e00`) — in-game chat message (3 body fields)

---

## 1. Message `0x21` (`0x005a96a0`) — Server Info & Initial Player Roster

Header table: empty (`0x00597f98`), `max_count = 1`, `num_fields = 11`.
Sent via `FUN_004d93e0(..., 0x7ff8, 0, 0x21, 0, ..., 0, 1, '\0')` from:
- `FUN_004cb8a0` (player disconnect / slot teardown broadcast)
- `FUN_004c9a90` (initial server info / roster sync on join)
- `FUN_004cc5b0` (periodic/triggered roster broadcast)

### Composite & String Type Descriptors

| Type Name | Desc VA | Kind | Write Fn | Read Fn | Config VA | Config Values |
| --- | --- | --- | --- | --- | --- | --- |
| `network_game_name` | `0x005a95c0` | `6` | `0x004d59d0` | `0x004d5aa0` | `0x005a95b8` | `max_chars = 64` (`0x40`, 128 B UTF-16LE buffer) |
| `network_map` | `0x005a9400` | `9` | `0x004d6070` | `0x004d6270` | `0x005a93d8` | `num_fields = 2` (length-prefixed ASCII map name, e.g. `bloodgulch`) |
| `game_variant` | `0x00598930` | `9` | `0x004d6070` | `0x004d6270` | `0x005988d8` | Composite game variant struct (includes UTF-16LE variant name, e.g. `Slayer`) |
| `network_game_players` | `0x005a9638` | `8` | `0x004d5bc0` | `0x004d5dc0` | `0x005a9628` | `max_count = 16`, `elem_size = 0x20` (32 B), `elem_type_desc = 0x005a9550` (`network_player`) |
| `network_player_name` | `0x005a9470` | `6` | `0x004d59d0` | `0x004d5aa0` | `0x005a9468` | `max_chars = 12` (`0x0c`, 24 B UTF-16LE buffer) |

### Array Serialization: `FUN_004d5dc0` (`network_game_players`)

`FUN_004d5dc0(type_desc, baseline_ptr, out_ptr, bitstream)` serializes fixed-size arrays using a **per-element presence bitmask** of `*(int *)(type_desc + 0x60)` bits (16 bits for the 16-slot player array, initialized at runtime):

1. When `baseline_ptr == 0` (no baseline / full decode): reads all `*piVar1` (16) elements sequentially by invoking `(piVar1[2] + 0x54)`.
2. When `baseline_ptr != 0` (delta decode):
   - Records the current bit position `local_4` and skips forward `*(int *)(param_1 + 0x60)` bits (the presence bitmask).
   - For each element `i` in `0 .. *piVar1 - 1`:
     - Seeks back to `local_4 + i` and reads 1 bit via `bitstream_read_bool`.
     - Seeks back to the payload cursor.
     - If presence bit == `0`: copies `elem_size` (`0x20` = 32) bytes verbatim from `baseline_ptr[i]` to `out_ptr[i]`.
     - If presence bit == `1`: invokes `network_player` read fn `(0x005a9550 + 0x54)` to decode the updated element from the bitstream.
   - Returns `total_element_bits + *(int *)(param_1 + 0x60)`.

### `0x21` Body Fields (11 fields, offsets relative to `game_data` at `this + 8`)

| Index | Offset | Type Desc | Name | Width | Notes |
| --- | --- | --- | --- | --- | --- |
| `0` | `+0x000` | `0x005a95c0` | `network_game_name` | var (≤64 UTF-16LE chars) | Server name |
| `1` | `+0x080` | `0x005a9400` | `network_map` | var (ASCII) | Map name |
| `2` | `+0x104` | `0x00598930` | `game_variant` | var | Game variant block |
| `3` | `+0x1dc` | `0x00598370` | `integer_small` | 8 bits | Server/game state byte |
| `4` | `+0x1dd` | `0x00598370` | `integer_small` | 8 bits | Max players (`FUN_004c8cc0` checks `*(short *)(+0x1e0) < *(char *)(+0x1dd)`) |
| `5` | `+0x1de` | `0x005983e0` | `integer_medium` | 16 bits | Game/password/flags word |
| `6` | `+0x1e0` | `0x005983e0` | `integer_medium` | 16 bits | Current player count |
| `7` | `+0x1e2` | `0x005a9638` | `network_game_players` | var (16-slot array) | Per-element presence bitmask + `network_player` (32 B each) |
| `8` | `+0x3e4` | `0x00597fb8` | `integer_large` | 32 bits | Game server integer field |
| `9` | `+0x3e8` | `0x00597fb8` | `integer_large` | 32 bits | Game server integer field |
| `10` | `+0x3ec` | `0x00597fb8` | `integer_large` | 32 bits | Game server integer field |

### Frame 9 (`docs/sample_packets.tsv`) Reference Strings

Previously verified in `docs/21_player_tracking_and_roster.md` (`body_len = 368`, CRC32 valid, `flen = 368`, `mode = 1`, `hflag = 0`, `msg_type = 0x21`):
- **Server name** (byte `3`, `bit_off = 2`, UTF-16LE): `My Halo CE Server`
- **Map name** (byte `42`, `bit_off = 2`, length-prefixed ASCII `len = 10`): `bloodgulch`
- **Variant name** (byte `52`, `bit_off = 7`, UTF-16LE): `Slayer`
- **Player 0 name** (byte `192`, `bit_off = 0`, UTF-16LE): `4k my dude`

*(Note: `tools/gt2_parser.py` does not currently contain a `parse_msg_21()` function; it only parses the outer frame header for Frame 9.)*

---

## 2. Message `0x0f` (`0x005a3e00`) — In-Game Chat

Header table: empty (`0x00597f98`), `max_count = 1`, `num_fields = 3`.

### `hud_chat_message_ptr` Type Descriptor (`0x005a3d98`)

- Kind: `10` (`0x0a`, pointer wrapper)
- Write fn: `0x004d64c0`
- Read fn: `0x004d64f0`
- Config ptr (`0x005a3d90`): points to underlying type descriptor `0x005a3d28` (`hud_chat_message`):
  - Kind: `6` (same wide-string codec as `network_game_name` and `network_player_name`)
  - Write fn: `0x004d59d0`
  - Read fn: `0x004d5aa0`
  - Config ptr: `0x005a3d20` = **`255` (`0xff`)** max wide characters (510 B + 2 B null terminator = 512 B buffer, matching `local_200[512]` in `FUN_0049f580`).

### Server Handler Validation (`FUN_0049f580`)

1. **`header_flag` check:**
   ```c
   if (*(int *)*in_EAX != 0) {
     FUN_004d9110();
     return;
   }
   ```
   Clients **must** send `header_flag = 0`. If `header_flag = 1` (non-zero), the server immediately discards the message and returns.
2. **Decode & sender resolution:**
   - Initializes `local_210 = 0` (channel), `local_20c = 0xff` (sender index), `local_208 = local_200` (512-byte buffer).
   - Calls `FUN_004d9030(&local_210)`; returns silently if decoding fails.
   - Calls `FUN_004cb670()` to resolve sender `player_index`; returns if `-1` (`0xffffffff`).
   - Overwrites `local_20c` with `(byte)psVar2` (clients cannot spoof sender index).
3. **No rate-limiting or extra content validation** is performed in `FUN_0049f580`.
4. **Routing by `local_210` (channel):**
   - `0` (global/all): broadcasts via `FUN_004cc440`, logs `"[%S] %s: %s"`.
   - `1` (team): sends via `FUN_004cc2f0` to all players with matching team (`*(int *)(psVar2 + 0x10) == *(int *)(local_224 + 0x10)`).
   - `2` (vehicle): sends via `FUN_004cc2f0` to all players in the same vehicle (`FUN_0049fd50((uint)local_20c)`).

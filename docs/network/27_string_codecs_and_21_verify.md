# 27 — String Codecs, Pointer Wrapper, and `0x21` Wire Verification

Decompilation findings from `haloceded.exe` for the Kind 6 wide-string codec, Kind 10 pointer wrapper, and Kind 9 composite structs (`network_map` and `game_variant`), verified against Frame 9 (`docs/sample_packets.tsv`).

---

## 1. Kind 6 Wide-String Codec (`0x004d59d0` write / `0x004d5aa0` read)

Used by `network_game_name` (`max_chars = 64`), `network_player_name` (`max_chars = 12`), `game_variant_human_readable_description` (`max_chars = 24`), and `hud_chat_message` (`max_chars = 255`).

### Wire Format
1. **Delta skip (write only, `0x004d59e3`–`0x004d59fa`)**:
   - Calls `wcslen(str)` (`0x0053c4d8`).
   - If `baseline != NULL`, calls `wcscmp(baseline, str)` (`0x0053d9e8`). If equal (`0`), writes **0 bits** and returns.
2. **Length prefix**:
   - Writes/reads `len` using `type_desc->num_bits` (`*(int *)(type_desc + 0x60)`) bits via `bitstream_write_int` (`0x004bbb70`) / `bitstream_read_int` (`0x004bbbd0`).
   - Width is `ceil(log2(max_chars + 1))`:
     | Type | `max_chars` | Length prefix bits |
     | --- | --- | --- |
     | `network_game_name` | `64` (`0x40`) | **7 bits** |
     | `network_player_name` | `12` (`0x0c`) | **4 bits** |
     | `game_variant_human_readable_description` | `24` (`0x18`) | **5 bits** |
     | `hud_chat_message` | `255` (`0xff`) | **8 bits** |
3. **Character payload**:
   - For each `i` in `0 .. len - 1`, writes/reads **16 raw bits** (`UTF-16LE` code unit, LSB-first) via `bitstream_write_bits` (`0x004bbca0`) / `bitstream_read_int(..., 0x10)` (`0x004bbbd0`).
   - No ASCII compression is used.
4. **Null terminator**:
   - **Not transmitted on the wire.**
   - `0x004d5aa0` locally writes `out[len] = 0x0000` (`mov word ptr [EAX + ECX*2], 0`) after reading `len` characters.

---

## 2. Kind 10 Pointer Wrapper (`0x004d64c0` write / `0x004d64f0` read)

Used by `hud_chat_message_ptr` (`0x005a3d98`) in message `0x0f`.

- **No leading 1-bit non-null flag is written or read.**
- Both functions simply dereference `baseline_ptr` (if non-null) and `value_ptr`/`out_ptr`, load the underlying type descriptor `inner = *(type_desc->config)` (`0x005a3d28`, `hud_chat_message`), and delegate directly:
  - Write (`0x004d64c0`): `call [inner + 0x50]` (`0x004d59d0`)
  - Read (`0x004d64f0`): `call [inner + 0x54]` (`0x004d5aa0`)

---

## 3. Kind 9 Composite Configs (`0x004d6270` read)

When `baseline == NULL` (`0x004d640a`), `0x004d6270` reads all `num_fields` sequentially with no presence bitmask. When `baseline != NULL`, it skips forward `num_fields` bits for a per-field presence bitmask and reads only fields whose bit is `1`.

### `network_map` (`0x005a93d8`, `num_fields = 2`)
| Field | Offset | Type Desc | Name | Encoding |
| --- | --- | --- | --- | --- |
| `0` | `+0x00` | `0x00597fb8` | `integer_large` | 32 bits |
| `1` | `+0x04` | `0x005a9370` | `map_name` (Kind 5, `max_chars = 128`) | 8-bit length prefix + ASCII bytes |

### `game_variant` (`0x005988d8`, `num_fields = 5`)
| Field | Offset | Type Desc | Name | Kind / Notes |
| --- | --- | --- | --- | --- |
| `0` | `+0x00` | `0x005987e0` | `game_variant_human_readable_description` | Kind 6, `max_chars = 24` (5-bit len + UTF-16LE) |
| `1` | `+0x30` | `0x00597fb8` | `integer_large` | 32 bits |
| `2` | `+0x34` | `0x005986f8` | `universal_variant` | Kind 9, config `0x00598570` |
| `3` | `+0x9c` | `0x00598770` | `game_engine_variant` | Kind 8 array, config `0x00598760` (`elem_size = 56`, `count = 1`) |
| `4` | `+0xd4` | `0x00598870` | `game_variant_flags` | Kind 17, config `0x00598848` |

---

## 4. Frame 9 Offset Alignment Verification

Starting after the 19-bit frame header (`flen=11b`, `mode=1b`, `hflag=1b`, `msg_type=6b`):
- `network_game_name`: 7-bit len at bit `19` -> `17` chars starting at bit **`26`** (byte `3`, bit `2`): `"My Halo CE Server"` (ends at bit `298`, byte `37`, bit `2`).
- `network_map`: 32-bit `integer_large` (bits `298..330`) + 8-bit len (bits `330..338`) -> `10` chars starting at bit **`338`** (byte `42`, bit `2`): `"bloodgulch"` (ends at bit `418`, byte `52`, bit `2`).
- `game_variant_human_readable_description`: 5-bit len (bits `418..423`) -> `6` chars starting at bit **`423`** (byte `52`, bit `7`): `"Slayer"` (ends at bit `519`, byte `64`, bit `7`).

All three offsets match the previously observed Frame 9 positions in `docs/26_roster_21_and_chat_0f.md` down to the exact bit.

---

## 5. Remaining Work

- Decompile the inner fields of `universal_variant` (`0x00598570`), `game_engine_variant` (`0x00598760`), `game_variant_flags` (`0x00598848`), and `network_player` (`0x005a9550`), then implement `parse_msg_21()` in `tools/gt2_parser.py` to decode all 16 player slots and trailing ints of Frame 9 with `< 8` padding bits remaining.

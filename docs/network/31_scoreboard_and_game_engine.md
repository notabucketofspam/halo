# 31 — Scoreboard & Game-Engine State Messages (`0x10`–`0x14`) (`haloceded.exe`)

This document captures verified Ghidra findings from `haloceded.exe` for:
1. Bitstream message descriptors in `PTR_DAT_005573c0` for message types **`0x10`**, **`0x11`**, **`0x12`**, **`0x13`**, and **`0x14`**.
2. Exact Kind `8` (array) inner type descriptors, config structs, and wire bit widths.
3. Primary server send sites (`FUN_004d93e0` callers), baseline/delta behavior, and dispatch parameters.
4. `docs/sample_packets.tsv` scan notes.

---

## 1. Message Table Entries (`PTR_DAT_005573c0`)

Read from `0x00557400` (`0x005573c0 + 0x10 * 4`):

| Msg Type | Game Engine | Table Slot | Descriptor VA | `max_count` (`+0x14`) | Header Table (`+0x1c`) | `num_fields` (`+0x20`) |
| --- | --- | --- | --- | --- | --- | --- |
| `0x10` (16) | **Slayer** | `0x00557400` | `0x005995f0` | `1` | `0x00597f98` (empty) | `2` |
| `0x11` (17) | **CTF** | `0x00557404` | `0x00598df0` | `1` | `0x00598dc8` (1 field) | `2` |
| `0x12` (18) | **Oddball** | `0x00557408` | `0x00599410` | `1` | `0x00597f98` (empty) | `3` |
| `0x13` (19) | **King of the Hill** | `0x0055740c` | `0x00598f70` | `1` | `0x00597f98` (empty) | `2` |
| `0x14` (20) | **Race** | `0x00557410` | `0x005994f0` | `1` | `0x00597f98` (empty) | `5` |

Because `max_count == 1` for all five messages, no `element_count` field follows the 7-bit base header (`header_flag` + `message_type`).

---

## 2. Inner Array Type Descriptors (All Kind `8`)

All five array fields use **Kind `8`** (fixed-size array codec, **write `0x004d5bc0` / read `0x004d5dc0`**) with element type **`0x00597fb8`** (`integer_large`, 32-bit, `elem_size = 4`).

| Type Name | Desc VA | Kind | Write Fn | Read Fn | Config VA | `max_count` | `elem_size` | Elem Type VA | Full-Sync Bits | Delta Mask Bits |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `slayer_score_array` | `0x00599588` | `8` | `0x004d5bc0` | `0x004d5dc0` | `0x00599578` | `16` | `4` B | `0x00597fb8` (`integer_large`) | `512` (`16 × 32`) | `16` + `32 × changed` |
| `ctf_score_array` | `0x00598d60` | `8` | `0x004d5bc0` | `0x004d5dc0` | `0x00598d50` | `2` | `4` B | `0x00597fb8` (`integer_large`) | `64` (`2 × 32`) | `2` + `32 × changed` |
| `oddball_score_array` | `0x00599330` | `8` | `0x004d5bc0` | `0x004d5dc0` | `0x00599324` | `16` | `4` B | `0x00597fb8` (`integer_large`) | `512` (`16 × 32`) | `16` + `32 × changed` |
| `king_score_array` | `0x00598f08` | `8` | `0x004d5bc0` | `0x004d5dc0` | `0x00598ef8` | `16` | `4` B | `0x00597fb8` (`integer_large`) | `512` (`16 × 32`) | `16` + `32 × changed` |
| `race_score_array` | `0x00599488` | `8` | `0x004d5bc0` | `0x004d5dc0` | `0x00599478` | `16` | `4` B | `0x00597fb8` (`integer_large`) | `512` (`16 × 32`) | `16` + `32 × changed` |

*(For Kind `8` delta serialization in `FUN_004d5dc0`, see `docs/26_roster_21_and_chat_0f.md` Section 1.)*

---

## 3. Exact Message Field Layouts

### `0x10` — Slayer (`0x005995f0`)
- Header table: `0x00597f98` (empty)
- `num_fields = 2` (2-bit presence bitmap when `header_flag == 1`)

| Field | Struct Offset | Type Desc VA | Type Name | Kind | Full-Sync Width |
| --- | --- | --- | --- | --- | --- |
| `0` | `+0x40` | `0x00599588` | `slayer_score_array` | `8` | `512` bits (`16 × 32`) |
| `1` | `+0x00` | `0x00599588` | `slayer_score_array` | `8` | `512` bits (`16 × 32`) |

### `0x11` — CTF (`0x00598df0`)
- Header table: **`0x00598dc8`** (`num_header_fields = 1`)
  - Header Field `0` (offset `+0x00`): `0x00597fb8` (`integer_large`, **32 bits**)
- `num_fields = 2` (2-bit presence bitmap when `header_flag == 1`)

| Section | Field | Struct Offset | Type Desc VA | Type Name | Kind | Full-Sync Width |
| --- | --- | --- | --- | --- | --- | --- |
| Header | `0` | `+0x00` | `0x00597fb8` | `integer_large` | scalar | `32` bits |
| Body | `0` | `+0x00` | `0x00598d60` | `ctf_score_array` | `8` | `64` bits (`2 × 32`) |
| Body | `1` | `+0x08` | `0x00598370` | `integer_small` | scalar | `8` bits |

### `0x12` — Oddball (`0x00599410`)
- Header table: `0x00597f98` (empty)
- `num_fields = 3` (3-bit presence bitmap when `header_flag == 1`)

| Field | Struct Offset | Type Desc VA | Type Name | Kind | Full-Sync Width |
| --- | --- | --- | --- | --- | --- |
| `0` | `+0x44` | `0x00599330` | `oddball_score_array` | `8` | `512` bits (`16 × 32`) |
| `1` | `+0x04` | `0x00599330` | `oddball_score_array` | `8` | `512` bits (`16 × 32`) |
| `2` | `+0xc4` | `0x00599330` | `oddball_score_array` | `8` | `512` bits (`16 × 32`) |

### `0x13` — King of the Hill (`0x00598f70`)
- Header table: `0x00597f98` (empty)
- `num_fields = 2` (2-bit presence bitmap when `header_flag == 1`)

| Field | Struct Offset | Type Desc VA | Type Name | Kind | Full-Sync Width |
| --- | --- | --- | --- | --- | --- |
| `0` | `+0x00` | `0x00598f08` | `king_score_array` | `8` | `512` bits (`16 × 32`) |
| `1` | `+0x1a4` | `0x00597fb8` | `integer_large` | scalar | `32` bits |

### `0x14` — Race (`0x005994f0`)
- Header table: `0x00597f98` (empty)
- `num_fields = 5` (5-bit presence bitmap when `header_flag == 1`)

| Field | Struct Offset | Type Desc VA | Type Name | Kind | Full-Sync Width |
| --- | --- | --- | --- | --- | --- |
| `0` | `+0x88` | `0x00599488` | `race_score_array` | `8` | `512` bits (`16 × 32`) |
| `1` | `+0x04` | `0x00599488` | `race_score_array` | `8` | `512` bits (`16 × 32`) |
| `2` | `+0x44` | `0x00599488` | `race_score_array` | `8` | `512` bits (`16 × 32`) |
| `3` | `+0x00` | `0x00597fb8` | `integer_large` | scalar | `32` bits |
| `4` | `+0x84` | `0x00597fb8` | `integer_large` | scalar | `32` bits |

---

## 4. Primary Server Send Sites (`FUN_004d93e0` Callers)

All five game-engine senders follow the exact same pattern:
- **Full sync (`header_flag = 0`)**: encodes the baseline struct directly (no presence bitmap, no array mask).
- **Delta update (`header_flag = 1`)**: encodes the live struct against the baseline struct, then copies the live struct into the baseline.
- **Dispatch**:
  - Broadcast (`param_2 == -1`): `FUN_004cc440(DAT_0061fb2c, 1, &DAT_006d8d00, '\x01', '\0', '\0', 3)`
  - Unicast (`param_2 != -1`): `FUN_004cc2f0(1, &DAT_006d8d00, bits, '\x01', '\0', '\0', 3)`
  - Both use channel `1`, priority/type `3`.

| Msg Type | Send Function | `hf=0` Call VA | `hf=1` Call VA | Baseline Global | Live Global | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| `0x10` | `~0x0046a000` | `0x0046a027` | `0x0046a06a` | `0x006e1480` | `0x005be0e8` | Copies `0x20` dwords (128 B = two 16×4 B arrays) on delta |
| `0x11` | `~0x00464230` | `0x00464252` | `0x004642b5` | `0x006e19c0` | `0x005bdba8` | Header field at `0x005bdbc0`, body `uint8` at `0x005bdbc8` |
| `0x12` | `FUN_00467600` | `0x00467640` | `0x004676e2` | `0x006e1660` | `0x005bde58` | Divides tick timers by `0x1e` (30 ticks/s) when `DAT_005f5524 != 2` |
| `0x13` | `FUN_00465ca0` | `0x00465ce0` | `0x00465d57` | `0x006e17c0` | `0x005bdbd0` | Divides 16 hill-time values by `0x1e` (30 ticks/s); copies `+0x1a4` (`DAT_006e1964`) |
| `0x14` | `FUN_00469110` | `0x00469147` | `0x00469183` | `0x006e1500` | `0x005bdfa0` | Copies three 16-dword arrays (`+0x04`, `+0x44`, `+0x88`) and two `uint32`s (`+0x00`, `+0x84`) |

---

## 5. `docs/sample_packets.tsv` Scan Notes

A naive scan of `docs/sample_packets.tsv` (1,340 packets) checking byte `7` of `fefe`-prefixed packets produced 25 matches in the `0x10`–`0x14` range, **all** on `src_port=2303 -> dst_port=2304` (client → server), including Frame 3 which is an unencrypted handshake packet rather than a bitstream frame. No verified server → client (`2304 -> 2303`) `0x10`–`0x14` bitstream packets were confirmed from the raw TSV without full session decryption/parsing.

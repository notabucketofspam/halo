# 34 — HUD, Chat & Scoreboard Event Messages (`0x06`, `0x0f`, `0x15`) (`haloceded.exe`)

This document extends `docs/32_player_lifecycle_and_events.md` and `docs/33_event_enums_and_killfeed.md` with verified Ghidra findings from `haloceded.exe`.

---

## 1. Resolution of `0x00599a50` (`"hud_message"`)

- `0x00599a50` is **not** a bitstream message descriptor in `PTR_DAT_005573c0` and has **0** code/data xrefs in `haloceded.exe`.
- Reading memory at `0x00599a50` shows a table of C-string pointers starting with `0x0055f32c` (`"hud_message"`), `0x0055f320`, `0x0055f318`, etc. (a HUD message name table, separate from the network message registry).

---

## 2. Candidate Message `0x06` (`0x005a3ee8`) — HUD Item / Pickup Notification

- Table slot: `PTR_DAT_005573c0 + 0x06 * 4` (`0x005573d8`)
- `max_count` (`+0x14`): `1`
- Header table (`+0x1c`): `0x00597f98` (empty)
- `num_fields` (`+0x20`): `3`

| Field | Struct Offset | Type Desc VA | Type Name | Notes |
| --- | --- | --- | --- | --- |
| `0` | `+0x00` | `0x005a3e70` | `definition_index` | Kind `0`, config at `0x005a3e68` (`2`) |
| `1` | `+0x04` | `0x00598370` | `integer_small` | `8` bits |
| `2` | `+0x06` | `0x005983e0` | `integer_medium` | `16` bits |

- **Send site**: `FUN_004a0180` (`0x004a01da`) — unicast via `FUN_004cc2f0`, channel `1`, priority `3`.
- **Callers** (weapon/ammo pickup and item interaction handlers):
  - `FUN_00473ed0` (`0x0047400f`)
  - `FUN_00472e40` (`0x00472f17`, `0x00472f7d`, `0x00473139`)
  - `FUN_00473940` (`0x004739f9`)

---

## 3. Candidate Message `0x15` (`0x00598ac8`) — Player Scoreboard / Stats Update

- Table slot: `PTR_DAT_005573c0 + 0x15 * 4` (`0x00557414`)
- `max_count` (`+0x14`): `1`
- Header table (`+0x1c`): `0x00598a9c` — **1 entry**: `0x00598478` (`player_index`, **`5` bits**), sent when `header_flag = 1`.
- `num_fields` (`+0x20`): `17`

| Field(s) | Struct Offset | Type Desc VA | Type Name | Wire Width | Source in `FUN_00461540` |
| --- | --- | --- | --- | --- | --- |
| `0..13` | `+0x00..+0x1a` | `0x005983e0` | `integer_medium` × 14 | `16` bits each (`224` bits) | `player + 0x9c..0xb0` (stats), `player + 0xc4..0xc8` (time/score; divided by `0x1e` in Race mode `DAT_005f54a8 == 4`) |
| `14` | `+0x1c` | `0x00597fb8` | `integer_large` | `32` bits | `player + 0x88` |
| `15` | `+0x20` | `0x00598308` | `boolean` | `1` bit | `player + 0x8c` |
| `16` | `+0x24` | `0x00598128` | `real` (kind `1`) | `32` bits | `player + 0x6c` |

- **Total body width (full sync)**: `289` bits (plus `5`-bit `player_index` header when `header_flag = 1`).
- **Send site**: `FUN_00461670` (`0x004616cf`), called exclusively by `FUN_00461540` (`0x00461643`).
- **Dispatch**: Broadcast via `FUN_004cc440` if `param_4 == -1`, else unicast via `FUN_004cc2f0`, channel `1`, priority `3`.

---

## 4. Message `0x0f` (`0x005a3e00`) — HUD / Chat Message

Message **`0x0f`** is the general-purpose multiplayer chat and server/HUD text notification message.

- Table slot: `PTR_DAT_005573c0 + 0x0f * 4` (`0x005573fc`)
- `max_count` (`+0x14`): `1`
- Header table (`+0x1c`): `0x00597f98` (empty)
- `num_fields` (`+0x20`): `3`

| Field | Struct Offset | Type Desc VA | Type Name | Wire Width / Meaning |
| --- | --- | --- | --- | --- |
| `0` | `+0x00` | `0x00598370` | `integer_small` | `8` bits — message / chat channel type (see table below) |
| `1` | `+0x04` | `0x00598370` | `integer_small` | `8` bits — sender `player_index` (`0xff` for server / system) |
| `2` | `+0x08` | `0x005a3d98` | `hud_chat_message_ptr` | Kind `10` — pointer to wide string (`wchar_t *`) |

### `0x0f` Channel / Type Values (`Field 0`) & Send Sites

| Value | Send Function | Call VA | Dispatch | Meaning |
| --- | --- | --- | --- | --- |
| *(arg)* | `FUN_0049f4b0` | `0x0049f4ef` | Unicast (direct bitstream write) | Sends pre-built `0x0f` message |
| `0` | `FUN_0049f580` | `0x0049f5fc` | **Broadcast** (`FUN_004cc440`) | All chat |
| `1` | `FUN_0049f580` | `0x0049f5fc` | **Unicast** to teammates | Team chat |
| `2` | `FUN_0049f580` | `0x0049f5fc` | **Unicast** to same vehicle | Vehicle chat |
| `3` | `FUN_0049f860` | `0x0049f8ba` | **Broadcast** to all players | Server chat message (`"%S"`) |
| `4` | `FUN_0049fa20` | `0x0049fa77` | **Unicast** or **Broadcast** (`param_1 == -1`) | System / HUD notification formatted from `PTR_DAT_0055a6a0` (e.g. `0x91` when a team change is rejected) |

---

## 5. Other Related Messages Checked

No separate dedicated player-quit message was found paired with `0x07` (`FUN_00471f70` player add/sync):

| Msg Type | Descriptor VA | Fields | Send Function | Verified Purpose |
| --- | --- | --- | --- | --- |
| `0x0e` | `0x00599978` | `[player_index, integer_medium, integer_medium]` | `FUN_00474040` | Broadcast player event / state pair |
| `0x18` | `0x00598a08` | `[player_index, integer_large, integer_large]` | `FUN_0045c230` | Unicast player-targeted event |
| `0x1a` | `0x005996d0` | `[integer_small, integer_small]` | `FUN_0046ae90`, `FUN_0046aac0` | Player team change (broadcast) |
| `0x34` | `0x005a8e18` | `[integer_small]` | `FUN_004c6300` | Player ping / latency update (`player + 0xdc`) |
| `0x35` | `0x005aa4a8` | `[integer_small, integer_large]` (max `16`) | `FUN_004c9710` | Batch player ping / latency sync |

For full reference, all 57 descriptors (`0x00..0x38`) in `PTR_DAT_005573c0` were dumped and verified during this pass; `0x0f` (`hud_chat_message_ptr`) is the only message carrying general HUD/chat text strings.

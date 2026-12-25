# 36 — Message `0x18` (`event_id`) Complete Enum Table (`haloceded.exe`)

This document extracts the complete `event_id` (`param_1` of `FUN_0045c230` / `param_2` of `FUN_0045c360`) table for bitstream message **`0x18`** (`0x00598a08`, 69 bits total, unicast on channel `1`, priority `3`).

---

## 1. Dispatcher & Formatter Architecture

- **`FUN_0045c230`** (server send): packs `(player_index, event_id, target_handle)` into message `0x18` and unicasts to the recipient player.
- **`FUN_0045c300`** (client receive): unpacks `(local_c, local_8, local_4)` and calls `FUN_0045c360(player_handle, event_id, target_handle, 0)`.
- **`FUN_0045c360`** (general HUD/game event dispatcher):
  1. Validates the recipient player handle in `unaff_EDI` against `DAT_006e1460`.
  2. Attempts to format text via **`game_engine->vtable[0x6c]`** `(player_handle, event_id, target_handle, buf, 0x400)`.
  3. If `vtable[0x6c]` is null or returns `0`, falls back to **`FUN_0045a200`** (default formatter, jump table at `0x0045ad18`, covers `0x00`–`0x1f`).
  4. Prints the formatted string via `FUN_0049ffb0(local_800)`.
  5. If server mode (`UNK_005f6c55._156547_2_ == 2`) and `param_4 == 1`, sends message `0x18` via `FUN_0045c230(param_1, param_2, param_3)`.

### Team-Game Remap in `FUN_0045a200`
When `game_engine->vtable[0x84](1)` returns non-zero (team game), `FUN_0045a200` remaps these `event_id` values before indexing `switchdataD_0045ad18`:

| Input `event_id` | Remapped `event_id` |
| --- | --- |
| `0x07` (`7`) | `0x10` (`16`) |
| `0x08` (`8`) | `0x13` (`19`) |
| `0x09` (`9`) | `0x0f` (`15`) |
| `0x0a` (`10`) | `0x0e` (`14`) |
| `0x0b` (`11`) | `0x12` (`18`) |
| `0x0c` (`12`) | `0x11` (`17`) |

---

## 2. Default `event_id` Enum Table (`FUN_0045a200`, `0x00`–`0x1f`)

All string indices are resolved from `"ui\\multiplayer_game_text"` (`0x0055acc4`) via `FUN_005098f0(tag_index, str_index)`.

| Hex | Dec | Case VA | `str_idx` (hex/dec) | Meaning / Category | `player_index` (field 0) | `target_handle` (field 2) | Primary Caller(s) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `0x00` | `0` | `0x0045a2bc` | `0x4a` (`74`) | Welcome / player joined | Joining player handle | `-1` (unused) | `FUN_00459760` (`0x00459861`) |
| `0x01` | `1` | `0x0045a314` | `0x4b` (`75`) | Player quit / team event | Player handle | Unused | `FUN_0045c6e0` / `FUN_0045c640` |
| `0x02` | `2` | `0x0045a36c` | `0x4c` (`76`) | Kill / death / suicide variant | Player handle | Unused | `FUN_0045c6e0` / `FUN_0045bba0` |
| `0x03` | `3` | `0x0045a3c4` | `0x4d` (`77`) | Kill / death / guardians variant | Player handle | Unused | `FUN_0045c6e0` / `FUN_0045bba0` |
| `0x04` | `4` | `0x0045a41c` | `0x4e` (`78`) | Two-player kill/death event | Player handle (`psVar3`) | Target/victim handle (`psVar2`) | `FUN_0045bba0` / `FUN_0045c6e0` |
| `0x05` | `5` | `0x0045a48c` | `0x4f` (`79`) | Two-player kill/death event | Player handle (`psVar3`) | Target/victim handle (`psVar2`) | `FUN_0045bba0` / `FUN_0045c6e0` |
| `0x06` | `6` | `0x0045a531` | `0x51` (`81`) | Single-player event | Player handle (`psVar2`) | Unused | `FUN_0045c6e0` / `FUN_0045c640` |
| `0x07` | `7` | `0x0045a698` | `0x55` (`85`) | FFA score/lead event (remapped to `0x10` in team games) | Unused | Unused | `FUN_0045c640` |
| `0x08` | `8` | `0x0045a788` | `0x58` (`88`) | **Enemy player kill** (remapped to `0x13` in team games) | Killer handle | Victim handle | `FUN_0045bba0` (`0x0045c101`, `0x0045c206`) |
| `0x09` | `9` | `0x0045a648` | `0x54` (`84`) | FFA status event (remapped to `0x0f` in team games) | Unused | Unused | `FUN_0045c640` |
| `0x0a` | `10` | `0x0045a5f8` | `0x53` (`83`) | FFA status event (remapped to `0x0e` in team games) | Unused | Unused | `FUN_0045c640` |
| `0x0b` | `11` | `0x0045a738` | `0x57` (`87`) | FFA status event (remapped to `0x12` in team games) | Unused | Unused | `FUN_0045c640` |
| `0x0c` | `12` | `0x0045a6e8` | `0x56` (`86`) | FFA status event (remapped to `0x11` in team games) | Unused | Unused | `FUN_0045c640` |
| `0x0d` | `13` | `0x0045a585` | `0x52` (`82`) | **Betrayal** (teammate kill) | Killer handle | Victim handle | `FUN_0045bba0` (`0x0045be88`, `0x0045bf93`) |
| `0x0e` | `14` | `0x0045a807` | `0x59` (`89`) | Team status event (team name via `vtable[0x4c]`) | Player handle | Unused | `FUN_0045a200` remap from `0x0a` |
| `0x0f` | `15` | `0x0045a87a` | `0x5a` (`90`) | Team status event (team name via `vtable[0x4c]`) | Player handle | Unused | `FUN_0045a200` remap from `0x09` |
| `0x10` | `16` | `0x0045a8ec` | `0x5b` (`91`) | Team status event (team name via `vtable[0x4c]`) | Player handle | Unused | `FUN_0045a200` remap from `0x07` |
| `0x11` | `17` | `0x0045a95f` | `0x5c` (`92`) | Team status event (team name via `vtable[0x4c]`) | Player handle | Unused | `FUN_0045a200` remap from `0x0c` |
| `0x12` | `18` | `0x0045a9d2` | `0x5d` (`93`) | Team status event (team name via `vtable[0x4c]`) | Player handle | Unused | `FUN_0045a200` remap from `0x0b` |
| `0x13` | `19` | `0x0045aa44` | `0x5e` (`94`) | Team kill / two-player event | Killer handle (`psVar3`) | Victim handle (`psVar2`) | `FUN_0045a200` remap from `0x08` |
| `0x14` | `20` | `0x0045acde` | — | Unused (returns `0`) | — | — | — |
| `0x15` | `21` | `0x0045acde` | — | Unused (returns `0`) | — | — | — |
| `0x16` | `22` | `0x0045acde` | — | Unused in default; **overridden by Race** (`FUN_00468980`) | Player handle | Target handle | Race `vtable[0x6c]` |
| `0x17` | `23` | `0x0045aabd` | `0x5f` (`95`) | Generic multiplayer HUD message | Unused | Unused | — |
| `0x18` | `24` | `0x0045aaf4` | `0x60` (`96`) | Generic multiplayer HUD message | Unused | Unused | — |
| `0x19` | `25` | `0x0045ab2b` | `0x61` (`97`) | Numeric / parameterized HUD message | Unused | Formatted integer/char (`param_2`) | — |
| `0x1a` | `26` | `0x0045ab77` | `0x62` (`98`) | Generic multiplayer HUD message | Unused | Unused | — |
| `0x1b` | `27` | `0x0045abae` | `0x63` (`99`) | Generic multiplayer HUD message | Unused | Unused | — |
| `0x1c` | `28` | `0x0045a4d9` | `0x50` (`80`) | Target-player HUD message | Unused | Player handle (`psVar2`) | — |
| `0x1d` | `29` | `0x0045abe5` | `0x64` (`100`) | Next map / game info message (`FUN_00486230`/`FUN_00486c40`) | Unused | Unused | — |
| `0x1e` | `30` | `0x0045ac52` | `0xbd` (`189`) | **Time remaining / countdown tick** (`FUN_00460bd0`) | `-1` (unused) | Remaining ticks | `FUN_00459e00` (`0x00459ebb`) |
| `0x1f` | `31` | `0x0045ac9c` | `0xb7` (`183`) | **Sudden death / out-of-bounds / player timer event** | `-1` (unused) | `-1` (unused) | `FUN_0046efc0` (`0x0046f096`, `0x0046f0da`) |

---

## 3. Gametype-Specific `event_id` Overrides (`game_engine->vtable[0x6c]`)

### Race (`FUN_00468980`)
Verified via decompilation of `FUN_00468980`:

| Hex | Dec | `str_idx` (hex/dec) | Meaning | `player_index` | `target_handle` | Caller VA |
| --- | --- | --- | --- | --- | --- | --- |
| `0x16` | `22` | `0xae`–`0xb1` (`174`–`177`) | Race lap/score update (team vs FFA, winner/final lap check) | Player handle | Target handle | `FUN_00468980` |
| `0x20` | `32` | `0xaa` (`170`) | Race lap completed (local player, `psVar2[99]` = lap) | Player handle | Racer handle | `FUN_00468290` |
| `0x21` | `33` | `0xab` (`171`) | Race lap completed (same team / ally) | Player handle | Racer handle | `FUN_00468290` |
| `0x22` | `34` | `0xac` (`172`) | Race lap completed (other team / opponent) | Player handle | Racer handle | `FUN_00468290` |
| `0x23` | `35` | `0xa7` (`167`) | Race lap completed (team mode variant) | Player handle | Racer handle | `FUN_00468290` |
| `0x24` | `36` | `0xa8` (`168`) | Race lap completed (team mode ally variant) | Player handle | Racer handle | `FUN_00468290` |
| `0x25` | `37` | `0xa9` (`169`) | Race event (player name) | Player handle | Racer handle | `FUN_00468980` |
| `0x26` | `38` | `0xad` (`173`) | **Best lap time** (`psVar3[100] * 0.033333335` seconds) | Racer handle | Racer handle | `FUN_00468290` (`0x004683b7`) |

### Other Gametype Event Callers & Formatters
Found via xrefs to `FUN_0045c360` and `"ui\\multiplayer_game_text"` (`0x0055acc4`):
- **CTF**: `FUN_00463310` sends event **`0x2d` (`45`)** on flag round reset/switch (`0x00463491`). CTF `ui\multiplayer_game_text` formatter region is `0x00463a20`–`0x00463ddb`.
- **King / Oddball**: `FUN_00466b70` sends event **`0x26` (`38`)** on objective timer/state change (`0x00466c6b`). Formatter region is `0x0046707d`–`0x0046732f`.
- **Slayer / Team Helpers**:
  - `FUN_0045c4d0` (`0x0045c51a`): broadcasts `unaff_ESI` to all players on team `param_1`.
  - `FUN_0045c540` (`0x0045c615`): broadcasts `(param_2, param_3, param_4)` depending on player-vs-team relationship to `param_1`.
  - `FUN_0045c640` (`0x0045c661`, `0x0045c6c4`): spree / multikill broadcast helper called from `FUN_0045bba0`.
  - `FUN_0045c6e0` (`0x0045c746`): kill / suicide / guardians broadcast helper called from `FUN_0045bba0`.
  - `FUN_004696a0` (`0x0046981f`, `0x00469861`): player objective/target reassignment event.

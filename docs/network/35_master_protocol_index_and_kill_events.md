# 35 — Master Protocol Index (`0x00`–`0x38`) & Kill/Death Event Verification (`haloceded.exe`)

This document provides:
1. The complete **57-entry master table** of bitstream message descriptors in `PTR_DAT_005573c0` (`0x00` through `0x38`, null-terminated at `0x005574a4`).
2. Deep-dive caller traces for **`0x0e` (`FUN_00474040`)** and **`0x18` (`FUN_0045c230`)**.
3. Definitive confirmation of how multiplayer **kill / death / betrayal / HUD events** are transmitted.

---

## 1. Master `0x00`–`0x38` Bitstream Message Registry (`PTR_DAT_005573c0`)

All header fields were read directly from `haloceded.exe` memory (`PTR_DAT_005573c0` at `0x005573c0`):
- `max_count`: descriptor `+0x14` (array length; `> 1` means an `element_count` field follows the 7-bit base header).
- `Header Table VA`: descriptor `+0x1c` (`0x00597f98` denotes an empty header table).
- `num_fields`: descriptor `+0x20` (inline field entries start at `+0x28`, 16 bytes each).

| Msg ID | Dec | Descriptor VA | `max_count` | Header Table VA | `num_fields` | Send Function(s) / Handler | Verified Purpose / Cross-Ref |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `0x00` | `0` | `0x005ac0a8` | `1` | `0x00597f98` (empty) | `1` | `FUN_004e02d0` | **Object deletion / removal** (`9` bits; `docs/39`) |
| `0x01` | `1` | `0x005a7078` | `1` | `0x005a6bf0` | `2` | `FUN_004a8e70`, `FUN_004add20`, `FUN_004b2d00`, `FUN_0050d460`, `FUN_00524430` | **Headered object update** (pos + vel; `docs/39`) |
| `0x02` | `2` | `0x005a6d40` | `1` | `0x005a6bf0` | `3` | `FUN_004a8e70`, `FUN_004add20`, `FUN_004b2d00`, `FUN_0050d460`, `FUN_00524430` | **Headered object update** (pos + lin/ang vel; `docs/39`) |
| `0x03` | `3` | `0x005a7458` | `1` | `0x005a6bf0` | `5` | `FUN_004a8e70`, `FUN_004add20`, `FUN_004b2d00`, `FUN_0050d460`, `FUN_00524430` | **Headered weapon / item update** (`docs/39`) |
| `0x04` | `4` | `0x005abe70` | `1` | `0x005abe08` | `4` | `FUN_004a8e70`, `FUN_004add20`, `FUN_004b2d00`, `FUN_0050d460`, `FUN_00524430` | **Headered unit state update** (`docs/39`) |
| `0x05` | `5` | `0x005aba90` | `1` | `0x005aba28` | `6` | `FUN_004a8e70`, `FUN_004add20`, `FUN_004b2d00`, `FUN_0050d460`, `FUN_00524430` | **Headered vehicle / physics update** (`docs/39`) |
| `0x06` | `6` | `0x005a3ee8` | `1` | `0x00597f98` (empty) | `3` | `FUN_004a0180` | **HUD item / pickup notification** (unicast; `docs/34`) |
| `0x07` | `7` | `0x00599748` | `1` | `0x00597f98` (empty) | `4` | `FUN_00471f70` | **Player add / sync** (`77` bits; `docs/32`, `docs/33`) |
| `0x08` | `8` | `0x005997c0` | `1` | `0x00597f98` (empty) | `12` | `FUN_00472020` | **Player unit / vehicle / weapon sync** (`docs/21`, `docs/33`) |
| `0x09` | `9` | `0x005abc50` | `1` | `0x00597f98` (empty) | `2` | `FUN_0051e300` | **Unit vehicle enter / exit boolean sync** (`10` bits; `docs/32`, `docs/33`) |
| `0x0a` | `10` | `0x005998b8` | `1` | `0x00597f98` (empty) | `6` | `FUN_00473590` | **Player / unit action event** (swap/pickup/use/enter/flip; `87` bits; `docs/32`, `docs/33`) |
| `0x0b` | `11` | `0x00598230` | `1` | `0x00597f98` (empty) | `6` | `docs/22` | **Damage / hit event** (`209` bits max; `docs/22`, `docs/42`) |
| `0x0c` | `12` | `0x005abca8` | `1` | `0x00597f98` (empty) | `12` | `docs/22` | **Unit / biped health, shield & state update** (`docs/22`, `docs/42`) |
| `0x0d` | `13` | `0x005a92a0` | `1` | `0x005a9274` | `9` | client -> server (`FUN_004cc8f0`) | **Client input update** (`docs/13`, `docs/14`) |
| `0x0e` | `14` | `0x00599978` | `1` | `0x00597f98` (empty) | `3` | `FUN_00474040` | **Player 2-slot `int16` counter delta** (broadcast; see §2) |
| `0x0f` | `15` | `0x005a3e00` | `1` | `0x00597f98` (empty) | `3` | `FUN_0049f4b0`, `FUN_0049f580`, `FUN_0049f860`, `FUN_0049fa20` | **HUD / chat text message** (`docs/26`, `docs/34`) |
| `0x10` | `16` | `0x005995f0` | `1` | `0x00597f98` (empty) | `2` | `~0x0046a000` | **Slayer scoreboard** (`docs/31`) |
| `0x11` | `17` | `0x00598df0` | `1` | `0x00598dc8` | `2` | `~0x00464230` | **CTF scoreboard** (`docs/31`) |
| `0x12` | `18` | `0x00599410` | `1` | `0x00597f98` (empty) | `3` | `FUN_00467600` | **Oddball scoreboard** (`docs/31`) |
| `0x13` | `19` | `0x00598f70` | `1` | `0x00597f98` (empty) | `2` | `FUN_00465ca0` | **King of the Hill scoreboard** (`docs/31`) |
| `0x14` | `20` | `0x005994f0` | `1` | `0x00597f98` (empty) | `5` | `FUN_00469110` | **Race scoreboard** (`docs/31`) |
| `0x15` | `21` | `0x00598ac8` | `1` | `0x00598a9c` | `17` | `FUN_00461670` | **Player scoreboard / stats update** (`289` bits + 5b header; `docs/34`) |
| `0x16` | `22` | `0x00598c10` | `1` | `0x00597f98` (empty) | `1` | `FUN_00461960`, `FUN_00468110` | **Game-engine state transition** (`1`=Game Over, `2`=PGCR, `3`=Post-PGCR; `32` bits; `docs/41`) |
| `0x17` | `23` | `0x00598c58` | `1` | `0x00597f98` (empty) | `1` | `FUN_004629b0` | **`sv_map_reset` trigger** (`boolean`, hardcoded `1`; `1` bit; `docs/41`) |
| `0x18` | `24` | `0x00598a08` | `1` | `0x00597f98` (empty) | `3` | `FUN_0045c230` | **Multiplayer kill / death / betrayal / HUD event** (unicast; see §3) |
| `0x19` | `25` | `0x005992d8` | `1` | `0x00597f98` (empty) | `1` | `FUN_00466080` | **Multiplayer sound event** (`integer_large`, `32` bits; `docs/41`) |
| `0x1a` | `26` | `0x005996d0` | `1` | `0x00597f98` (empty) | `2` | `FUN_0046ae90`, `FUN_0046aac0` | **Player team change** (broadcast; `docs/34`) |
| `0x1b` | `27` | `0x005abda0` | `1` | `0x00597f98` (empty) | `3` | `FUN_0051fc60` | **Unit active-weapon / boolean state update** (`19` bits; `docs/39`) |
| `0x1c` | `28` | `0x005abb28` | `1` | `0x00597f98` (empty) | `15` | `0x0052405f` | **Large object / entity creation or sync** (`docs/39`) |
| `0x1d` | `29` | `0x005abf60` | `1` | `0x00597f98` (empty) | `17` | `FUN_0050cef0` | **Unit / biped creation** (`docs/38`) |
| `0x1e` | `30` | `0x005a6f90` | `1` | `0x00597f98` (empty) | `11` | `FUN_004ad900` | **Object / vehicle creation** (`docs/38`) |
| `0x1f` | `31` | `0x005a6c48` | `1` | `0x00597f98` (empty) | `12` | `FUN_004a8a10` | **Item / equipment creation** (`docs/38`) |
| `0x20` | `32` | `0x005a7320` | `1` | `0x00597f98` (empty) | `16` | `FUN_004b2840` | **Weapon creation** (`docs/38`) |
| `0x21` | `33` | `0x005a96a0` | `1` | `0x00597f98` (empty) | `11` | `FUN_004c9de0` / `FUN_004bcd60` | **Player roster / pregame join state** (`docs/26`, `docs/27`, `docs/28`, `docs/41`) |
| `0x22` | `34` | `0x005ac238` | `1` | `0x00597f98` (empty) | `2` | `FUN_004d89f0` | **Protocol parameters array** (`docs/40`) |
| `0x23` | `35` | `0x005aa9d8` | `1` | `0x00597f98` (empty) | `3` | `docs/17` | **Local player position update** (`docs/17`) |
| `0x24` | `36` | `0x005aaa40` | `1` | `0x00597f98` (empty) | `8` | `FUN_004d4da0` | **Local player vehicle/physics state update** (`docs/40`) |
| `0x25` | `37` | `0x005aab40` | `1` | `0x005aaaf8` | `7` | `FUN_004d4340`, `FUN_004d4840` | **Remote player action update** (`docs/40`) |
| `0x26` | `38` | `0x005aabe8` | `16` | `0x005aaaf8` | `7` | `docs/17` | **Batched remote player action update** (`max_count = 16`; `docs/17`) |
| `0x27` | `39` | `0x005aacd8` | `1` | `0x005aac90` | `1` | `FUN_004d4840` | **Remote player position update** (headered; `docs/40`) |
| `0x28` | `40` | `0x005aad20` | `1` | `0x005aac90` | `6` | `FUN_004d4840` | **Vehicle position & physics update** (`docs/38`) |
| `0x29` | `41` | `0x005aae10` | `1` | `0x005aadb8` | `8` | `docs/25` | **Bit-aligned remote player state update** (`docs/25`) |
| `0x2a` | `42` | `0x005aaec8` | `1` | `0x005aadb8` | `13` | `FUN_004d51a0` | **Vehicle-seated remote player update** (`docs/38`) |
| `0x2b` | `43` | `0x005a71b8` | `1` | `0x00597f98` (empty) | `4` | `FUN_004b0260` | **Object/item 3×`int16` state event** (`57` bits; `docs/40`) |
| `0x2c` | `44` | `0x005a7150` | `1` | `0x00597f98` (empty) | `3` | `FUN_004af300` | **Object/item 2×`int16` state event** (`41` bits; `docs/40`) |
| `0x2d` | `45` | `0x005a7230` | `1` | `0x00597f98` (empty) | `4` | `FUN_004b05a0` | **Object/item 3×`int16` state event** (`57` bits; `docs/40`) |
| `0x2e` | `46` | `0x005a72a8` | `1` | `0x00597f98` (empty) | `4` | `FUN_004b17f0` | **Object/item 3×`int16` state event** (`57` bits; `docs/40`) |
| `0x2f` | `47` | `0x00598998` | `1` | `0x00597f98` (empty) | `3` | `FUN_0045b2d0` | **Game/object damage or event sync** (`57` bits; `docs/40`) |
| `0x30` | `48` | `0x005a6eb8` | `1` | `0x00597f98` (empty) | `2` | `FUN_004aa850` | **Object position sync** (`105` bits; `docs/40`) |
| `0x31` | `49` | `0x005ac0f0` | `1` | `0x00597f98` (empty) | `3` | `FUN_004dc690` | **Object float + 16-bit normal state update** (`81` bits PC / `73` bits legacy; `docs/40`) |
| `0x32` | `50` | `0x005ac158` | `1` | `0x00597f98` (empty) | `3` | `FUN_004dae60` | **Object 6-bit state + boolean flag update** (`16` bits; `docs/40`) |
| `0x33` | `51` | `0x005a6f28` | `1` | `0x00597f98` (empty) | `3` | `FUN_004abf10` | **Object-pair + `int16` interaction/event** (`34` bits; `docs/40`) |
| `0x34` | `52` | `0x005a8e18` | `1` | `0x00597f98` (empty) | `1` | `FUN_004c6300` | **Player ping / latency update** (`player + 0xdc`; `docs/34`) |
| `0x35` | `53` | `0x005aa4a8` | `16` | `0x00597f98` (empty) | `2` | `FUN_004c9710` | **Batch player ping / latency sync** (`max_count = 16`; `docs/34`) |
| `0x36` | `54` | `0x005aa840` | `1` | `0x00597f98` (empty) | `1` | `FUN_004d1b70` | **MOTD (Message of the Day) text** (`docs/40`) |
| `0x37` | `55` | `0x005aa680` | `1` | `0x00597f98` (empty) | `2` | `FUN_004d00e0` (handler) | **RCON request** (`docs/30`) |
| `0x38` | `56` | `0x005aa748` | `1` | `0x00597f98` (empty) | `1` | `FUN_004d0290` | **RCON response** (`docs/30`) |

---

## 2. Deep-Dive: Message `0x0e` (`0x00599978`, `FUN_00474040`)

### Exact Field Layout (`37` bits total)
- Header table: `0x00597f98` (empty), `max_count = 1`, `num_fields = 3`

| Field | Struct Offset | Type Desc VA | Type Name | Wire Width | Source in `FUN_00474040` |
| --- | --- | --- | --- | --- | --- |
| `0` | `+0x00` | `0x00598478` | `player_index` | `5` bits | `local_8` (`FUN_004dd080(this)`, `0` if `-1`) |
| `1` | `+0x04` | `0x005983e0` | `integer_medium` | `16` bits | `local_4` (`param_1`, slot index `0` or `1`) |
| `2` | `+0x06` | `0x005983e0` | `integer_medium` | `16` bits | `local_2` (`param_2`, `int16` delta) |

- **Dispatch**: Broadcast via `FUN_004cc440(DAT_0061fb2c, 1, &DAT_006d8d00, 1, 0, 0, 3)` on channel `1`, priority `3`.

### Caller Trace
- **`FUN_00474040`** has **1 caller**:
  - `FUN_00474140` at `0x0047422b`
- **`FUN_00474140`** has **4 callers**:
  - `FUN_00473ed0` (`0x00473fce`)
  - `FUN_00472210` (`0x00472406`, `0x0047241e`)
  - `FUN_004740e0` (`0x00474118`)
- In `FUN_00474140`, `param_1` is strictly validated to `0 <= slot < 2`, and the server adds `(short)param_2` to `*(short *)(player + 0x68 + slot * 2)`.
- When the value transitions from `0`, it calls `FUN_00474330(slot)`; otherwise, when `DAT_005f5554 == 0`, it calls `FUN_00474380(slot)`.
- **Conclusion**: **`0x0e` is NOT the kill/death/kill-feed broadcast.** It is a broadcast delta update for a 2-slot `int16` counter array at `player + 0x68`.

---

## 3. Deep-Dive: Message `0x18` (`0x00598a08`, `FUN_0045c230`)

### Exact Field Layout (`69` bits total)
- Header table: `0x00597f98` (empty), `max_count = 1`, `num_fields = 3`

| Field | Struct Offset | Type Desc VA | Type Name | Wire Width | Source in `FUN_0045c230` |
| --- | --- | --- | --- | --- | --- |
| `0` | `+0x00` | `0x00598478` | `player_index` | `5` bits | `local_c` (`FUN_004dd080(this)`, `0` if `-1`) |
| `1` | `+0x04` | `0x00597fb8` | `integer_large` | `32` bits | `local_8` (`param_1`, **event ID enum**) |
| `2` | `+0x08` | `0x00597fb8` | `integer_large` | `32` bits | `local_4` (`param_2`, **target/victim player handle**) |

- **Dispatch**: Unicast via `FUN_004cc2f0(1, &DAT_006d8d00, iVar3, 1, 0, 0, 3)` on channel `1`, priority `3` (after checking connection state flags via `FUN_004cb130()`).

### Caller Trace (`get_xrefs_to 0x0045c230` — 5 call sites across 2 functions)

| Caller Function | Call VA | Event ID (`param_1`) | Meaning |
| --- | --- | --- | --- |
| `FUN_0045c360` | `0x0045c487` | *(forwarded `param_2`)* | **General multiplayer HUD/game event dispatcher** (formats text via `game_engine->vtable[0x6c]` or `FUN_0045a200`, prints via `FUN_0049ffb0`, and sends `0x18` when server mode `UNK_005f6c55._156547_2_ == 2` and `param_4 == 1`). Has **15 callers** (`FUN_00459e00`, `FUN_0046efc0` ×2, `FUN_0045c640` ×2, `FUN_0045c6e0`, `FUN_00459760`, `FUN_0045c300`, `FUN_0045c4d0`, `FUN_0045c540`, `FUN_00463310`, `FUN_00466b70`, `FUN_00468290`, `FUN_004696a0` ×2). |
| `FUN_0045bba0` | `0x0045be88` | `0x0d` (`13`) | **Betrayal** (`param_5 != 0` — teammate kill): `FUN_0045c230(killer, 0x0d, victim)` |
| `FUN_0045bba0` | `0x0045bf93` | `0x0d` (`13`) | **Betrayal** (alternate branch) |
| `FUN_0045bba0` | `0x0045c101` | `0x08` (`8`) | **Enemy player kill**: `FUN_0045c230(killer, 0x08, victim)` |
| `FUN_0045bba0` | `0x0045c206` | `0x08` (`8`) | **Enemy player kill** (alternate branch) |

### Key Event Enum Values Observed in `FUN_0045c360` & `FUN_0045bba0`
`FUN_0045c360` switches on event IDs including:
`0x00`, `0x01`, `0x02`, `0x03`, `0x04`, `0x05`, `0x06`, `0x08` (**player kill**), `0x0d` (**betrayal**), `0x13`, `0x1b`, `0x1c`.

### Final Confirmation
**Message `0x18` (`0x00598a08`, `FUN_0045c230`) IS the primary multiplayer kill / death / betrayal / HUD-event notification message** in `haloceded.exe`.

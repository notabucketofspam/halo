# 37 — Verbatim HUD String Extraction (`ui\multiplayer_game_text`)

This document maps every `event_id` from [36_event_18_enum_table.md](file:///e:/deco/halo/docs/36_event_18_enum_table.md) to its **exact verbatim UTF-16LE string** extracted from `"ui\\multiplayer_game_text"` using `extract_ustr_tag("maps/bloodgulch.map")` in [maps.py](file:///e:/deco/halo/tools/halo_net/maps.py).

> Note: In Halo CE PC retail maps, `"ui\\multiplayer_game_text"` is an indexed `ustr` entry (`data_va = 0x5`) in `maps/bloodgulch.map`'s tag table, resolved through the sibling resource file `maps/loc.map` (194 total strings, `0x00`–`0xc1`).

---

## 1. Default `event_id` Table (`FUN_0045a200`, `0x00`–`0x1f`)

| `event_id` (hex/dec) | `str_idx` (hex/dec) | Verbatim UTF-16 String (`maps/bloodgulch.map` / `loc.map`) | Team Remap |
| --- | --- | --- | --- |
| `0x00` (`0`) | `0x4a` (`74`) | `Welcome %s` | — |
| `0x01` (`1`) | `0x4b` (`75`) | `%s died` | — |
| `0x02` (`2`) | `0x4c` (`76`) | `%s was killed by the guardians` | — |
| `0x03` (`3`) | `0x4d` (`77`) | `%s was killed by a vehicle` | — |
| `0x04` (`4`) | `0x4e` (`78`) | `%s was killed by %s` | — |
| `0x05` (`5`) | `0x4f` (`79`) | `%s was betrayed by %s` | — |
| `0x06` (`6`) | `0x51` (`81`) | `%s committed suicide` | — |
| `0x07` (`7`) | `0x55` (`85`) | `Double Kill!` | `0x10` |
| `0x08` (`8`) | `0x58` (`88`) | `You killed %s` | `0x13` |
| `0x09` (`9`) | `0x54` (`84`) | `Triple Kill!` | `0x0f` |
| `0x0a` (`10`) | `0x53` (`83`) | `Killtacular!` | `0x0e` |
| `0x0b` (`11`) | `0x57` (`87`) | `You are on a killing spree!` | `0x12` |
| `0x0c` (`12`) | `0x56` (`86`) | `Running Riot!` | `0x11` |
| `0x0d` (`13`) | `0x52` (`82`) | `You betrayed %s` | — |
| `0x0e` (`14`) | `0x59` (`89`) | `Killtacular! (%d)` | (from `0x0a`) |
| `0x0f` (`15`) | `0x5a` (`90`) | `Triple Kill! (%d)` | (from `0x09`) |
| `0x10` (`16`) | `0x5b` (`91`) | `Double Kill! (%d)` | (from `0x07`) |
| `0x11` (`17`) | `0x5c` (`92`) | `Running Riot! (%d)` | (from `0x0c`) |
| `0x12` (`18`) | `0x5d` (`93`) | `You are on a killing spree! (%d)` | (from `0x0b`) |
| `0x13` (`19`) | `0x5e` (`94`) | `You killed %s (%d)` | (from `0x08`) |
| `0x14` (`20`) | — | *(unused)* | — |
| `0x15` (`21`) | — | *(unused)* | — |
| `0x16` (`22`) | — | *(unused in default; overridden by Race)* | — |
| `0x17` (`23`) | `0x5f` (`95`) | `You are the odd man out` | — |
| `0x18` (`24`) | `0x60` (`96`) | `You are out of lives` | — |
| `0x19` (`25`) | `0x61` (`97`) | `Rejoin in %d` | — |
| `0x1a` (`26`) | `0x62` (`98`) | `Waiting for space to clear` | — |
| `0x1b` (`27`) | `0x63` (`99`) | `You quit out of the game` | — |
| `0x1c` (`28`) | `0x50` (`80`) | `%s quit` | — |
| `0x1d` (`29`) | `0x64` (`100`) | `Hold "%s" for score` | — |
| `0x1e` (`30`) | `0xbd` (`189`) | ` Remaining` | — |
| `0x1f` (`31`) | `0xb7` (`183`) | `You were telefragged` | — |

---

## 2. Gametype-Specific `event_id` Overrides

### Race (`FUN_00468980`)

| `event_id` (hex/dec) | `str_idx` (hex/dec) | Verbatim UTF-16 String |
| --- | --- | --- |
| `0x16` (`22`) | `0xae`–`0xb1` (`174`–`177`) | `0xae`: `%s 1 flag` / `0xaf`: `%s %d flags` / `0xb0`: `%s all laps complete` / `0xb1`: `%s lap %d of %d` |
| `0x20` (`32`) | `0xaa` (`170`) | `You completed lap %d in %.2f seconds.` |
| `0x21` (`33`) | `0xab` (`171`) | `Ally %s completed a lap %d.` |
| `0x22` (`34`) | `0xac` (`172`) | `Enemy %s completed a lap.` |
| `0x23` (`35`) | `0xa7` (`167`) | `You scored a flag!` |
| `0x24` (`36`) | `0xa8` (`168`) | `Ally %s scored a flag!` |
| `0x25` (`37`) | `0xa9` (`169`) | `Enemy %s scored a flag!` |
| `0x26` (`38`) | `0xad` (`173`) | `new best lap time %.2f.` |

### Other Gametype Callers

| Gametype | `event_id` (hex/dec) | Caller / Formatter Note |
| --- | --- | --- |
| CTF | `0x2d` (`45`) | Sent by `FUN_00463310` on flag round reset/switch (`0x00463491`); CTF strings live at `0x8c`–`0x99`. |
| King / Oddball | `0x26` (`38`) | Sent by `FUN_00466b70` on objective timer/state change (`0x00466c6b`); King/Oddball strings live at `0x9a`–`0xa6`. |

---

## 3. Reference Dump (`0x65`–`0xc1` in `ui\multiplayer_game_text`)

| `str_idx` (hex/dec) | Verbatim UTF-16 String |
| --- | --- |
| `0x65` (`101`) | `Teleporter is blocked` |
| `0x66` (`102`) | `first place` |
| `0x67` (`103`) | `second place` |
| `0x68` (`104`) | `third place` |
| `0x69` (`105`) | `fourth place` |
| `0x6a` (`106`) | `fifth place` |
| `0x6b` (`107`) | `sixth place` |
| `0x6c` (`108`) | `seventh place` |
| `0x6d` (`109`) | `eighth place` |
| `0x6e` (`110`) | `9th place` |
| `0x6f` (`111`) | `10th place` |
| `0x70` (`112`) | `11th place` |
| `0x71` (`113`) | `12th place` |
| `0x72` (`114`) | `13th place` |
| `0x73` (`115`) | `14th place` |
| `0x74` (`116`) | `15th place` |
| `0x75` (`117`) | `16th place` |
| `0x76` (`118`) | `tied for first place` |
| `0x77` (`119`) | `tied for second place` |
| `0x78` (`120`) | `tied for third place` |
| `0x79` (`121`) | `tied for fourth place` |
| `0x7a` (`122`) | `tied for fifth place` |
| `0x7b` (`123`) | `tied for sixth place` |
| `0x7c` (`124`) | `tied for seventh place` |
| `0x7d` (`125`) | `tied for eighth place` |
| `0x7e` (`126`) | `tied for 9th place` |
| `0x7f` (`127`) | `tied for 10th place` |
| `0x80` (`128`) | `tied for 11th place` |
| `0x81` (`129`) | `tied for 12th place` |
| `0x82` (`130`) | `tied for 13th place` |
| `0x83` (`131`) | `tied for 14th place` |
| `0x84` (`132`) | `tied for 15th place` |
| `0x85` (`133`) | `tied for 16th place` |
| `0x86` (`134`) | `even` |
| `0x87` (`135`) | `winning` |
| `0x88` (`136`) | `losing` |
| `0x89` (`137`) | `tied` |
| `0x8a` (`138`) | `Dead` |
| `0x8b` (`139`) | `Quit` |
| `0x8c` (`140`) | `Red Team %d Blue Team %d` |
| `0x8d` (`141`) | `You scored %d to %d.` |
| `0x8e` (`142`) | `Enemy scored %d to %d.` |
| `0x8f` (`143`) | `Your ally scored %d to %d.` |
| `0x90` (`144`) | `You returned the flag.` |
| `0x91` (`145`) | `The enemy has your flag.` |
| `0x92` (`146`) | `The enemy returned the flag.` |
| `0x93` (`147`) | `Your ally has the flag.` |
| `0x94` (`148`) | `Your ally returned the flag.` |
| `0x95` (`149`) | `Your flag was returned.` |
| `0x96` (`150`) | `The enemy's flag was returned.` |
| `0x97` (`151`) | `Time expired.` |
| `0x98` (`152`) | `You are on offense.` |
| `0x99` (`153`) | `You are on defense.` |
| `0x9a` (`154`) | `Score` |
| `0x9b` (`155`) | `%s (%d seconds)` |
| `0x9c` (`156`) | `Ally %s in on the hill (%d seconds)` |
| `0x9d` (`157`) | `Enemy %s in on the hill (%d seconds)` |
| `0x9e` (`158`) | `Time` |
| `0x9f` (`159`) | `You are it!` |
| `0xa0` (`160`) | `Ally is it!` |
| `0xa1` (`161`) | `%s is it.` |
| `0xa2` (`162`) | `You have the ball.` |
| `0xa3` (`163`) | `An ally has the ball.` |
| `0xa4` (`164`) | `%s has the ball.` |
| `0xa5` (`165`) | `Ally %s has the ball (%d seconds)` |
| `0xa6` (`166`) | `Enemy %s has the ball (%d seconds)` |
| `0xa7` (`167`) | `You scored a flag!` |
| `0xa8` (`168`) | `Ally %s scored a flag!` |
| `0xa9` (`169`) | `Enemy %s scored a flag!` |
| `0xaa` (`170`) | `You completed lap %d in %.2f seconds.` |
| `0xab` (`171`) | `Ally %s completed a lap %d.` |
| `0xac` (`172`) | `Enemy %s completed a lap.` |
| `0xad` (`173`) | `new best lap time %.2f.` |
| `0xae` (`174`) | `%s 1 flag` |
| `0xaf` (`175`) | `%s %d flags` |
| `0xb0` (`176`) | `%s all laps complete` |
| `0xb1` (`177`) | `%s lap %d of %d` |
| `0xb2` (`178`) | `Flags` |
| `0xb3` (`179`) | `%d team %d` |
| `0xb4` (`180`) | `New Target %s` |
| `0xb5` (`181`) | `%s kills %d team %d of %d` |
| `0xb6` (`182`) | `%s kills %d of %d` |
| `0xb7` (`183`) | `You were telefragged` |
| `0xb8` (`184`) | `All - ` |
| `0xb9` (`185`) | `Team - ` |
| `0xba` (`186`) | `Vehicle - ` |
| `0xbb` (`187`) | `%s: ` |
| `0xbc` (`188`) | `[%s]: ` |
| `0xbd` (`189`) | ` Remaining` |
| `0xbe` (`190`) | `Server IP Address - ` |
| `0xbf` (`191`) | `Ping` |
| `0xc0` (`192`) | `Server Message of the Day` |
| `0xc1` (`193`) | `** SERVER **` |

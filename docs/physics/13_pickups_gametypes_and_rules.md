# Equipment Pickups, Powerups, Speed Multipliers & Gametype Rules

**Status:** Research & Documentation Pass (Verified against `maps/bloodgulch.map`, `haloce.exe`, and `haloceded.exe` build 1.0.10)  
**Scope:** `scnr` `netgame_equipment` reflexive, `itmc` (`item_collection`) weighted permutation layout, `eqip` powerup/health/grenade tags, `matg` grenade globals, pickup mechanics & powerup effects (Overshield, Active Camo, Health Pack), dynamic `player+0x6c` speed multipliers (`FUN_0046f010`, `FUN_00470ec0`, `FUN_00472000`), core gametype rules (Slayer, CTF, Oddball, King of the Hill), and network synchronization.  
**Note:** Verified reference specification; implemented in `server/` (Phases 10A–10B). See [HALO_CE_PHYSICS_SPEC.md](HALO_CE_PHYSICS_SPEC.md) §6.

---

## 1. `scnr` `netgame_equipment`, `itmc` & `eqip` Tag Layouts (`maps/bloodgulch.map`)

### 1.1 `scnr` `netgame_equipment` Reflexive (`scnr+0x384`, stride `0x90`)

In `bloodgulch.map` (`scnr` index `0`, file offset `0x881d44`), `scnr+0x384` contains **`37`** entries (`ptr = 0x4047a820`, file offset `0x88c194`).

| Offset | Size | Type | Field | Notes |
| --- | --- | --- | --- | --- |
| `+0x00` | `4` B | `uint32` | `flags` | Bit `0` (`0x01`): `levitate` (do not drop to floor). |
| `+0x04` | `8` B | `int16[4]` | `type0..type3` | Gametype filter enum (`12` = `all_games`, `0` = `none`). |
| `+0x0c` | `2` B | `int16` | `team_index` | Team filter / owner index (`0` in Blood Gulch). |
| `+0x0e` | `2` B | `int16` | `spawn_time_seconds` | Override respawn timer in seconds (`0` = use `itmc` default). |
| `+0x40` | `12` B | `float[3]` | `position` | World position `(x, y, z)`. |
| `+0x4c` | `4` B | `float` | `facing` | Facing yaw angle (radians). |
| `+0x50` | `16` B | `tag_ref` | `item_collection` | Class `"itmc"` (`+0x50`), datum handle (`+0x5c`). |

### 1.2 `itmc` (`item_collection`) Reflexive Layout

Header: `+0x00` `item_permutations` reflexive (`count`, `ptr`, unused), `+0x0c` `uint16` `spawn_time` (seconds, used when `scnr` `spawn_time_seconds == 0`).

Each permutation entry has stride **`0x54`**:

| Offset | Size | Type | Field | Notes |
| --- | --- | --- | --- | --- |
| `+0x20` | `4` B | `float` | `weight` | Relative selection weight (e.g., `100.0` = `0x42c80000`, `50.0` = `0x42480000`). |
| `+0x24` | `16` B | `tag_ref` | `item` | Class `"weap"` or `"eqip"` (`+0x24`), datum handle (`+0x30`). |

### 1.3 `bloodgulch.map` Equipment & Powerup Spawn Summary (`37` Placements)

| `itmc` Tag | Count | `scnr` Override | `itmc` Default | Effective Respawn | Resolved Item(s) |
| --- | --- | --- | --- | --- | --- |
| `powerups\powerup health pack` | `2` | `0s` | `0s` | Immediate/default | `eqip: powerups\health pack` (`100%`) |
| `powerups\powerup super shield` | `1` | `0s` | `60s` | `60s` | `eqip: powerups\over shield` (`100%`) |
| `powerups\shield-invisibility` | `1` | `0s` | `180s` | `180s` | `50%` `active camouflage` / `50%` `over shield` |
| `single weapons\assault rifle` | `2` | `0s` | `0s` | Default | `weap: assault rifle` |
| `single weapons\flame thrower` | `1` | `0s` | `75s` | `75s` | `weap: flamethrower` |
| `single weapons\frag grenades` | `8` | `0s` | `60s` | `60s` | `eqip: frag grenade` |
| `single weapons\pistol` | `4` | `0s` | `0s` | Default | `weap: pistol` |
| `single weapons\plasma grenades` | `8` | `0s` | `60s` | `60s` | `eqip: plasma grenade` |
| `single weapons\plasma rifle` | `2` | `0s` | `0s` | Default | `weap: plasma rifle` |
| `single weapons\plasma_cannon` | `1` | `0s` | `120s` | `120s` | `weap: plasma_cannon` |
| `single weapons\rocket launcher` | `1` | `90s` | `120s` | **`90s`** | `weap: rocket launcher` |
| `single weapons\shotgun` | `4` | `0s` | `0s` | Default | `weap: shotgun` |
| `single weapons\sniper rifle` | `2` | `120s` | `0s` | **`120s`** | `weap: sniper rifle` |

**Notable Blood Gulch Powerup Coordinates:**
- **Health Pack (Red Base):** `(36.90, -82.29, 1.70)`, facing `0.789`
- **Health Pack (Blue Base):** `(98.71, -156.40, 1.70)`, facing `-2.356`
- **Overshield (`powerup super shield`):** `(109.06, -108.28, 2.06)`
- **50/50 Active Camo / Overshield (`shield-invisibility`):** `(59.00, -116.85, 1.84)`

### 1.4 `eqip` Powerup Tags & `matg` Grenade Globals

| Tag Index | Datum | File Offset | Tag Name | Notes |
| --- | --- | --- | --- | --- |
| `1180` | `0xe610049c` | `0xb89528` | `powerups\active camouflage` | Active Camo powerup (`itmc[1179]`) |
| `1191` | `0xe61b04a7` | `0xb8ad9c` | `powerups\over shield` | Overshield powerup (`itmc[1339]`, `itmc[1179]`) |
| `1199` | `0xe62304af` | `0xb8c5d0` | `powerups\health pack` | Health Pack (`itmc[1198]`) |
| `1207` | `0xe62b04b7` | `0xb8d6e4` | `weapons\frag grenade\frag grenade` | Frag grenade (`matg+0x128[0]`: `max_count = 4`) |
| `1341` | `0xe6b1053d` | `0xbe6758` | `weapons\plasma grenade\plasma grenade` | Plasma grenade (`matg+0x128[1]`: `max_count = 4`) |
| `1775` | `0xe86306ef` | `0xca1fa0` | `powerups\double speed` | Unused in Blood Gulch `netgame_equipment` |

`matg` (`index 1583`, file offset `0xc59b0c`) → `grenades` reflexive at `matg+0x128` (`count = 2`, `ptr = 0x40848690`): both `grenade[0]` (frag) and `grenade[1]` (plasma) specify `max_count = 4` (`int16` at entry `+0x00`).

---

## 2. Pickup Mechanics, Overshield & Active Camo

- **Auto-pickup (`eqip`) vs. Action Swap (`weap`):**
  - Equipment items (Health Pack, Overshield, Active Camo, grenades, ammo packs) are picked up automatically when a live biped enters their pickup radius (health packs only if `body_vitality < 1.0f`; grenades only if count `< matg.max_count` (`4`)).
  - Weapons require the `action` (`E`) control flag (`0x0040` in `control_flags`) to swap/pick up (emits wire `0x0a` action event).
- **Overshield:**
  - Normalized `obj+0xe4` (`shield_vitality`) charges up to **`3.0f`** (`225.0` raw shields for `cyborg_mp`'s `75.0` max shield vitality; encoded in `0x1d` 6-bit shield field as `0x3f`).
  - Grants a brief damage-immunity/charge-up window while filling; once above `1.0f`, overshield slowly decays back toward `1.0f` over time (normal recharge logic only refills when `shield_vitality < 1.0f` after the `180`-tick delay).
- **Active Camo:**
  - Renders the biped semi-transparent for the powerup duration (**`45.0` s / `1350` ticks**, `eqip+0x30c` = `0x42340000` in `bloodgulch.map`).
  - Firing a weapon or taking damage temporarily breaks/reduces cloak opacity before re-cloaking.

#### Verified `eqip+0x308` / `eqip+0x30c` Powerup Table (`maps/bloodgulch.map`)

| `eqip` Tag | Index | Datum | `type` (`+0x308`) | `duration` (`+0x30c`) | IEEE-754 Hex | Ticks @ 30 Hz |
| --- | --- | --- | ---: | ---: | --- | ---: |
| `powerups\active camouflage` | `1180` | `0xe610049c` | `3` | **`45.0` s** | `0x42340000` | **`1350`** |
| `powerups\over shield` | `1191` | `0xe61b04a7` | `2` | `60.0` s | `0x42700000` | `1800` |
| `powerups\health pack` | `1199` | `0xe62304af` | `5` | `1.0` | `0x3f800000` | `30` |
| `powerups\double speed` | `1775` | `0xe86306ef` | `1` | `60.0` s | `0x42700000` | `1800` |
- **Health Pack:**
  - Restores `obj+0xe0` (`body_vitality`) back to `1.0f` (`75.0` raw health) and clears low-health damage flags.

---

## 3. Dynamic `player+0x6c` Speed Multipliers (`haloce.exe`)

All three dynamic writers modify `player+0x6c` (`float` speed multiplier, initialized to `0x3f800000` = `1.0f` in `FUN_00476340`, `FUN_00476500`, `FUN_0045cdd0`). `FUN_00560490` (`haloceded.exe`: `FUN_0050eff0`) multiplies desired horizontal speed by `player+0x6c`.

| Function (`haloce.exe`) | Gametype / Trigger | IEEE-754 Hex | Float Value | Condition |
| --- | --- | --- | --- | --- |
| `FUN_0046f010` | Oddball carrier speed | `0x3f800000` | `1.0f` | Default / not carrying skull, or `DAT_0068cce8 == 1` |
| `FUN_0046f010` | Oddball carrier speed | `0x3fa00000` | `1.25f` | Carrying skull(s) and `DAT_0068cce8 == 2` (Fast) |
| `FUN_0046f010` | Oddball carrier speed | `0x3f400000` | `0.75f` | Carrying skull(s) and `DAT_0068cce8` not in `{1, 2}` (Slow) |
| `FUN_00470ec0` | Trailing-player catchup | `0x3f800000` | `1.0f` | `diff <= 0` (`max_score - player+0xc6`, `/ 3` if `_DAT_0068cce4 == 2`) |
| `FUN_00470ec0` | Trailing-player catchup | `0x3f8ccccd` | `1.1f` | `diff == 1` |
| `FUN_00470ec0` | Trailing-player catchup | `0x3f99999a` | `1.2f` | `diff >= 2` |
| `FUN_00472000` | Slayer kill handicap (killer) | `0x3f666666` | `>= 0.9f` | When `DAT_0068cce5 == 0`: `-0.02f` (or `-0.15f` extra if `>= 1.0f`, clamped at `1.0f`), floor `0.9f` |
| `FUN_00472000` | Slayer kill handicap (victim) | `0x3fc00000` | `<= 1.5f` | When `DAT_0068cce4 == 0`: `+0.1f` (extra `+0.1f` if `< 1.0f`, capped at `1.0f`), cap `1.5f` |

In `FUN_0046f010`, Oddball also checks the player's held weapon flags (`tag+0x308 & 0x08` = skull), awards hold-time ticks (`DAT_0064c0bc[player]`), triggers a periodic score event every `0x96` (`150` ticks = `5.0s` at 30 Hz), and updates the skull's ammo/display counter to `ticks / 0x1e` (`30` Hz seconds).

---

## 4. Core Gametype Rules Summary

- **Slayer (`0x10` scoreboard):**
  - Tracks per-player kills/score (`+1` kill, `-1` suicide/betrayal).
  - Supports leader/oddman speed handicap via `FUN_00472000` (`0.9f..1.5f`).
- **Capture the Flag (`0x11` scoreboard, `H_CTF`):**
  - Red/Blue flag bases defined in `scnr` `netgame_flags`.
  - Flag pickup/return/capture events broadcast via `0x18` (`0x2d` on round reset/switch) and `0x11` team scores.
- **Oddball (`0x12` scoreboard):**
  - Skull carrier speed controlled by `FUN_0046f010` (`0.75f` / `1.0f` / `1.25f`).
  - Hold timer ticks at 30 Hz (`DAT_0064c0bc`), scoring every `150` ticks (`5s`).
- **King of the Hill (`0x13` scoreboard):**
  - Hill volumes defined in `scnr` `netgame_flags`.
  - Tracks hill control time per player/team; moving hill rotates on variant timer cadence.

---

## 5. Network Synchronization

| Event | Wire Message | Direction | Notes |
| --- | --- | --- | --- |
| Item / equipment creation | `0x1f` (`12` fields) | S → C | Spawns `eqip` (health pack, powerup, grenade) in world. |
| Weapon creation | `0x20` (`16` fields) | S → C | Spawns `weap` in world with ammo/age state. |
| Item / weapon removal | `0x00` (`9`b) | S → C | Deletes picked-up or despawned object. |
| HUD pickup notification | `0x06` (`56`b, `3` fields, unicast) | S → C | `[definition_index, integer_small, integer_medium]` sent to picker. |
| Health / shield / overshield update | `0x0c` (`160`b, `12` fields) | S → C | Syncs normalized body/shield vitality and state flags. |
| Player swap / pickup action | `0x0a` (`87`b) | S → C | Action type `6` = swap, `7` = pickup. |
| Scoreboard / `player+0x6c` sync | `0x15` (`289`b + `5`b `H_PSTAT`) | S → C | `field[16]` (`float32`) overwrites `player+0x6c` speed multiplier. |
| Gametype HUD events | `0x18` (`69`b, unicast) | S → C | Kill/death/betrayal (`0x00..0x1f`), CTF (`0x2d`), KOTH/Oddball (`0x26`). |
| Gametype scoreboards | `0x10`–`0x14` | S → C | Slayer (`0x10`), CTF (`0x11`, `H_CTF` `32`b), Oddball (`0x12`), KOTH (`0x13`), Race (`0x14`). |

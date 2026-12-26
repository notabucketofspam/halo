# Match Lifecycle, Knockback, Powerups & Remaining Retail Constants

**Status:** Research & Documentation Pass (Read-only sweep; no `server/` code modified)  
**Target:** Halo: Combat Evolved PC Retail / Dedicated Server (`haloceded.exe` / `haloce.exe`, build 1.0.10 / `maps/bloodgulch.map`)  
**Scope:** Vehicle-vs-biped splatter (`globals\vehicle_collision`), damage knockback/impulse (`FUN_004db080` → `FUN_004dc790` / `FUN_0050bfc0` / `FUN_00523c10`), shield/overshield & active camo constants, spawn weighting / despawn timers, match-state machine (`0x16`/`0x17`/`0x21`), and remaining wire descriptors (`0x00`–`0x38`).

---

## 1. Vehicle-vs-Biped Splatter & Environment Damage (`matg+0x188`)

### 1.1 `globals\vehicle_hit_environment` (`FUN_00526e80` in `haloceded.exe`)

- Reads `matg+0x188` (`ptr +0x18c`, `falling_damage[0]`) + `0x48` (`globals\vehicle_hit_environment`, datum `0xe8d3075d`).
- Computes frame-to-frame velocity delta magnitude `dv = ||v_curr - v_prev||` across mass points with contact flag `0x02`:
  - **Threshold:** `0.02f` (`0x3ca3d70a` wu/tick)
  - **Scale multiplier:** `45.454544f` (`0x4235d174` = `1 / 0.022f`)
  - **Clamp range:** `[0.0f (0x00000000), 1.0f (0x3f800000)]`
- Calls `FUN_004db080(damage_data, vehicle_handle, 0xffff, -1, -1, 0)` with `damage_data.scale = clamp((dv - 0.02f) * 45.454544f, 0.0f, 1.0f)`.

### 1.2 `globals\vehicle_collision` (`fd+0x68`, datum `0xe8d5075f`)

- `maps/bloodgulch.map` tag `[1887]` (`0xe8d5075f`, `globals\vehicle_collision`):
  - `radius` (`+0x04`): `0.0f` (`0x00000000`)
  - `category` (`+0x1c4`): `0`
  - `damage_lower_bound` / `upper_bound` (`+0x1d0`, `+0x1d4`, `+0x1d8`): **`1000.0f` (`0x447a0000`)**
  - `instantaneous_acceleration` (`+0x1f4`): `0.0f` (`0x00000000`)
- **Splatter trigger (`FUN_004f24b0` in `haloceded.exe`):**
  - Reads `falling_damage[0]` at `*(int *)(DAT_00629440 + 0x18c)` and loads `globals\vehicle_collision` from `fd+0x68` (plus vehicle self-damage tag from `fd+0x58`).
  - Applies a pre-damage push impulse to the biped via `FUN_0050bfc0()`:
    ```c
    vec3 dir = normalize(biped_pos - veh_pos);
    dir = normalize(vec3(dir.x, dir.y, dir.z + 0.8f));  // 0x3f4ccccd
    float spd = max(length(veh_vel), 0.1f);             // 0x3dcccccd
    vec3 push = (dir * spd + veh_vel) * 0.5f;           // 0x3f000000
    ```
  - **Anti-splatter cooldown:** If the biped was recently hit by the same vehicle (`*veh_handle == *(uint*)(biped + 0x32c)`) within `90` ticks (`0x5a` = `3.0 s` at 30 Hz), returns `1` with **no** damage.
  - **Velocity / relative-velocity threshold:** If **both** hold, returns `1` with **no** splatter damage:
    - Vehicle speed `||v_veh|| <= 0.06666667f` (`0x3d888889`, `2.0 / 30` wu/tick = `2.0 wu/s`)
    - Relative speed squared `||v_biped - v_veh||² <= 0.0011111111f` (`0x3a91a2b4`, `(1.0 / 30)²` wu²/tick² = `(1.0 wu/s)²`)
  - Otherwise, sets `damage_data.flags |= 1`, `damage_data.scale = 1.0f` (`0x3f800000`), and calls `FUN_004db080(damage_data, biped_handle, 0xffff, -1, -1, 0)`. If `fd+0x58` is valid, also applies `fd+0x58` back to the vehicle.
- **Attribution timer:** `obj+0x4d3` (60 ticks = `0x3c` = `2.0 s` at 30 Hz) tracks the last vehicle driver/contact for kill/betrayal credit (`FUN_0050eff0`).
- **Friendly-fire / team check:** Executed centrally inside `FUN_004db080` (`haloceded.exe`):
  - Checks `DAT_005f5554 != 0` (multiplayer) and `DAT_005f54ac != 0` (team game).
  - Resolves attacker team via `FUN_0046f3d0()` → `FUN_00459050(damage_team, victim_team)`.
  - If `local_91 != 0` (same team / betrayal), gates shield damage (`bVar2`) and body damage (`bVar20`) using `DAT_005f54e4` (`friendly_fire` mode: `0` = off, `2` = shields only, `3` = `jpt!+0x1c8 & 0x20` only).
- **Vehicle passthrough:** In `FUN_004db080`, when the target is a vehicle (`obj+0xb4 == 1`) and `(param_1[1] & 1) == 0`, damage is scaled by `(1.0f - *(float*)(jpt! + 0x1dc)) * *(float*)(obj_tag + 0x184)` and recursively forwarded to seated bipeds (`obj+0x118` / `obj+0x114` linked list), divided equally among occupied seats in multiplayer.

---

## 2. Damage Knockback & Impulse (`FUN_004db080` → `FUN_004dc790`)

### 2.1 Exact Impulse Formula (`haloceded.exe` `FUN_004dc790`)

Called at the end of `FUN_004db080` for every damaged object:

```c
// iVar3 = object tag definition (bipd or vehi)
// iVar4 = jpt! tag definition
// param_2[0xd..0xf] = damage direction vector (x, y, z)
if (0.0001f < *(float *)(iVar3 + 0x20)) {  // default_acceleration_scale
    vec3 dir = normalize(vec3(
        damage_dir.x,
        damage_dir.y,
        damage_dir.z + 0.45f  // 0x3ee66666 vertical lift bias
    ));
    float mag = *(float *)(iVar3 + 0x20)
              * *(float *)(iVar4 + 0x1f4)  // jpt! instantaneous_acceleration
              * 0.033333335f;              // 0x3d088889 (1/30)
    vec3 impulse = dir * mag;

    if (object_type == 0) {                // biped
        if (0.0001f < *(float *)(iVar4 + 0x1f4) && (obj->flags_204 & 0x800000) == 0) {
            FUN_0050bfc0();                // biped velocity add
        }
    } else if (object_type == 1) {         // vehicle
        if ((*(byte *)(iVar4 + 0x1c8) & 0x20) != 0) {
            impulse *= 2.0f;               // jpt! flags bit 5: 2x vehicle impulse
        }
        if (obj->type_1 != 1 || FUN_0051ec10() == 1) {
            FUN_00523c10(obj_handle);      // vehicle velocity + angular velocity add
        }
    }
}
```

### 2.2 Biped Impulse Application (`FUN_0050bfc0`)

- If biped is **alive** (`(obj+0x106 & 4) == 0`), impulse is **halved**: `impulse *= 0.5f` (`0x3f000000`).
- Adds directly to biped translational velocity (`obj+0x68..0x70`, `puVar1[0x1a..0x1c]`):
  ```c
  obj->vel += impulse;
  obj->flags_10 &= ~0x20;
  obj->biped_flags_4cc |= 0x03;  // airborne | slipping
  ```
- If dead or `(bipd+0x2f4 & 0x44) != 0`, adds randomized angular velocity scaled by `||impulse|| * (pi / 2)` (`1.5707964f`, `0x3fc90fdb`).

### 2.3 Vehicle Impulse Application (`FUN_00523c10`)

- Adds full (or `2x` if `jpt!+0x1c8 & 0x20`) impulse directly to vehicle velocity (`obj+0x68..0x70`):
  ```c
  obj->vel += impulse;
  vec3 spin_axis = normalize(cross(world_up, impulse));
  float spin_mag = length(cross(world_up, impulse)) * 3.1415927f;  // 0x40490fdb (pi)
  obj->ang_vel += spin_axis * spin_mag;
  obj->flags_10 &= ~0x20;
  *(uint8_t *)(obj + 0x524) = 1;
  ```

### 2.4 Verified `maps/bloodgulch.map` `jpt!` Knockback Table

| `jpt!` Tag | Index | Datum | `radius` (`+0x04`) | `cat` (`+0x1c4`) | `damage` (`+0x1d0..0x1d8`) | `inst_accel` (`+0x1f4`) | IEEE-754 Hex |
| --- | ---: | --- | ---: | ---: | --- | ---: | --- |
| `weapons\rocket launcher\explosion` | `948` | `0xe52803b4` | `2.0` | `0` | `80 / 300 / 330` | **`6.0`** | `0x40c00000` |
| `weapons\frag grenade\explosion` | `1217` | `0xe63504c1` | `2.5` | `0` | `80 / 120 / 120` | **`4.0`** | `0x40800000` |
| `weapons\plasma grenade\explosion` | `1356` | `0xe6c0054c` | `2.0` | `3` | `80 / 120 / 120` | **`4.0`** | `0x40800000` |
| `weapons\plasma grenade\attached` | `1610` | `0xe7be064a` | `0.0` | `3` | `80 / 120 / 120` | **`4.0`** | `0x40800000` |
| `characters\cyborg\melee` *(fallback)* | `216` | `0xe24c00d8` | `0.2` | `0` | `1000 / 1000 / 1000` | **`1.5`** | `0x3fc00000` |
| All MP weapon `melee` tags | various | various | `0.5` | `2` | `40 / 50 / 60` | `0.0` | `0x00000000` |
| `weapons\sniper rifle\sniper bullet` | `1301` | `0xe6890515` | `0.0` | `0` | `101 / 101 / 101` | `0.0` | `0x00000000` |
| `weapons\pistol\bullet` | `514` | `0xe3760202` | `0.0` | `0` | `25 / 25 / 25` | `0.0` | `0x00000000` |
| `globals\vehicle_collision` | `1887` | `0xe8d5075f` | `0.0` | `0` | `1000 / 1000 / 1000` | `0.0` | `0x00000000` |

*(Also verified in `FUN_004db080`: `active_camouflage_damage` is stored at `jpt!+0x1e0` — `pistol\bullet` = `0.45f`, `frag grenade\explosion` = `0.60f`, `plasma grenade\explosion` = `1.0f`, `rocket launcher\explosion` = `1.0f`, `sniper bullet` = `1.0f`.)*

---

## 3. Shield Damage (`FUN_004dc2c0`), Overshield & Active Camo

### 3.1 Shield Damage & Stun/Recharge Reset (`FUN_004dc2c0`)

- Normalized shield vitality is `obj+0xe4` (`0.0f` = depleted, `1.0f` = 100% normal, **`3.0f`** = 300% overshield).
- Max raw shield vitality is `obj+0xdc` (`75.0f` for `cyborg_mp`), scaled in multiplayer by game-variant shield modifier `FUN_0046a420(2)`.
- Shield stun timer reset: `obj+0x104 = game_time` (current tick) whenever `damage >= *(float*)(coll + 0x108)` **or** `obj+0xe4 == 0.0f`.
- Recent shield damage tracker: `obj+0xfc = 0` (reset timer) and `obj+0xe8 = min(1.0f, obj+0xe8)` when damage `>= 0.0001f`.

### 3.2 Powerup Durations (`maps/bloodgulch.map` `eqip+0x308` / `eqip+0x30c`)

| `eqip` Tag | Index | Datum | `type` (`+0x308`) | `duration` (`+0x30c`) | IEEE-754 Hex | Ticks @ 30 Hz |
| --- | ---: | --- | ---: | ---: | --- | ---: |
| `powerups\active camouflage` | `1180` | `0xe610049c` | `3` | **`45.0` s** | `0x42340000` | **`1350`** |
| `powerups\over shield` | `1191` | `0xe61b04a7` | `2` | **`60.0` s** | `0x42700000` | **`1800`** |
| `powerups\health pack` | `1199` | `0xe62304af` | `5` | `1.0` s | `0x3f800000` | `30` |
| `powerups\double speed` | `1775` | `0xe86306ef` | `1` | `60.0` s | `0x42700000` | `1800` |

- **Overshield charge-up (`FUN_004d9fb0` in `haloceded.exe`):**
  - Controlled by flag `obj+0x106 & 0x10` (charging).
  - Adds **`+0.033333335f` (`0x3d088889`, `1/30`) per tick** to `obj+0xe4` from `1.0f` → `3.0f` (**`60` ticks = `2.0 s`**).
  - While `obj+0xe4 < 3.0f`, sets `obj+0x106 |= 0x1000`. Once `obj+0xe4 >= 3.0f`, clamps to `3.0f` (`0x40400000`) and clears `obj+0x106 &= ~0x10`.
- **Damage during charge-up (`FUN_004dc2c0` in `haloceded.exe`):**
  - When `obj+0x106 & 0x10` is set, body damage (`local_10`) is forced to **`0.0f`** (completely ignored/absorbed) and shield vitality `obj+0xe4` is **not** decremented.
- **Overshield decay (`FUN_004d9fb0` in `haloceded.exe`):**
  - In multiplayer (`DAT_005f5554 != 0`), when `obj+0xe4 > 1.0f` and not charging, subtracts **`0.00074074074f` (`0x3a422e45`, `1/1350`) per tick** (`3.0f` → `1.0f` in **`2700` ticks = `90.0 s`**). Note that this hardcoded tick rate differs from the `eqip+0x30c` tag duration (`60.0 s` / `1800` ticks).
- **Shield damage tracker decay (`FUN_004d9fb0`):** `obj+0xec..0xf8` recent-damage visual trackers decay at **`-0.016666668f` (`0x3c888889`, `-1/60`) per tick** once active (`obj+0xfc` / `obj+0x100` != `-1`).
- **Active Camo state (`FUN_00457a70` in `haloceded.exe`):**
  - `obj+0x37c` (`float`): active camo level (`1.0f` `0x3f800000` = fully cloaked, `0.0f` = visible).
  - `obj+0x204` bit `0x10`: active camo enabled flag; bit `0x20`: set when re-applying while already active.
- **Active Camo per-tick recovery & decay (`FUN_00514540`, `0x00514979..0x005149ca`):**
  - **Recovery** (while active): adds **`+0.008333334f` (`0x3c088889`, `1/120`) per tick** (`0.0f` → `1.0f` in **`120` ticks = `4.0 s`** at 30 Hz), or `*(float *)(unit_tag + 0x4d0)` if non-zero. Clamps at `1.0f` (`0x3f800000`) and clears `word [obj+0x422] = 0`.
  - **Decay** (when inactive): subtracts **`0.008333334f` (`0x3c088889`, `1/120`) per tick**, clamped at `0.0f`.
- **Active Camo weapon-fire / damage break (`FUN_00519430`, `0x00519473..0x0051953c`):**
  - When `obj+0x204 & 0x10` is set, subtracts `*(float *)(jpt! + 0x1e0)` (`active_camouflage_damage`, loaded as `*(float *)(EDX + 0x1c)` where `EDX = jpt! + 0x1c4`) from `obj+0x37c`, clamped at `0.0f` (`0x00000000`). *(Note: weapon `trigger_def + 0x1c` is `0.0f` for all 7 core MP weapons in `maps/bloodgulch.map`; both firing-effect `jpt!` and projectile/explosion damage `jpt!` tags carry the active-camo break penalty at `+0x1e0`.)*

| Weapon | `jpt!` Tag | Index | Datum | `jpt!+0x1e0` | IEEE-754 Hex |
| --- | --- | ---: | --- | ---: | --- |
| Pistol | `weapons\pistol\bullet` | `514` | `0xe3760202` | **`0.45`** | `0x3ee66666` |
| Assault Rifle | `weapons\assault rifle\bullet` | `303` | `0xe2a3012f` | **`0.25`** | `0x3e800000` |
| Assault Rifle *(firing)* | `weapons\assault rifle\trigger` | `472` | `0xe34c01d8` | **`0.01`** | `0x3c23d70a` |
| Sniper Rifle | `weapons\sniper rifle\sniper bullet` | `1301` | `0xe6890515` | **`1.0`** | `0x3f800000` |
| Shotgun | `weapons\shotgun\pellet` | `1089` | `0xe5b50441` | **`0.18`** | `0x3e3851ec` |
| Rocket Launcher | `weapons\rocket launcher\explosion` | `948` | `0xe52803b4` | **`1.0`** | `0x3f800000` |
| Plasma Rifle | `weapons\plasma rifle\bolt` | `1171` | `0xe6070493` | **`0.12`** | `0x3df5c28f` |
| Plasma Pistol *(bolt)* | `weapons\plasma pistol\bolt` | `1526` | `0xe76a05f6` | **`0.12`** | `0x3df5c28f` |
| Plasma Pistol *(firing)* | `weapons\plasma pistol\trigger` | `1542` | `0xe77a0606` | **`1.0`** | `0x3f800000` |
| Plasma Pistol *(overcharge dmg)* | `weapons\plasma rifle\charged bolt` | `1554` | `0xe7860612` | **`1.0`** | `0x3f800000` |
| Plasma Pistol *(overcharge fire)* | `weapons\plasma pistol\trigger overcharge` | `1574` | `0xe79a0626` | **`1.0`** | `0x3f800000` |
| Frag Grenade | `weapons\frag grenade\explosion` | `1217` | `0xe63504c1` | **`0.60`** | `0x3f19999a` |
| Plasma Grenade | `weapons\plasma grenade\explosion` | `1356` | `0xe6c0054c` | **`1.0`** | `0x3f800000` |

*(All MP weapon `melee` / `melee_response` tags and `weapons\plasma grenade\attached` (`0xe7be064a`) have `jpt!+0x1e0 = 0.0f`.)*

---

## 4. Spawn Points, Dropped-Weapon Despawn & Vehicle Respawn

### 4.1 Multiplayer Spawn-Point Weighting (`FUN_00471c70` in `haloceded.exe`)

- **Spawn points (`scnr+0x354`, stride `0x34`):** Loaded dynamically from the `.map` scenario tag, filtered by gametype `type0..type3` (`FUN_0045b240`) and `team_index` (when the gametype hook `DAT_005f5554+0x84` returns non-zero).
- **Vehicle-blocked check (`FUN_0045d740`):** Queries radius **`0.1f` (`0x3dcccccd`)** around the spawn origin; if any vehicle (`obj+0xb4 == 1`) overlaps, weight = `0.0f`.
- **Base proximity weight (`FUN_0045d3b0`):** Starts at `weight = 1.0f`. For every alive player at distance `d`:
  - `d < 0.25f` (`0x3e800000`): `weight = 0.0f` (any player, including teammates in team games).
  - Non-team game / FFA, `0.25f <= d < 1.0f` (`0x3f800000`): `weight *= 0.1f` (`0x3dcccccd`).
  - Enemy (`other.team != self.team`):
    - `d < 2.0f` (`0x40000000`): `weight = 0.0f`.
    - `2.0f <= d <= 5.0f` (`0x40a00000`): `weight *= (d - 2.0f) * 0.33333334f` (`0x3eaaaaab`, linear `0.0 → 1.0`).
- **Teammate-proximity bonus (`FUN_0045d540`):** In team games (`DAT_005f54ac != 0`) when `weight > 0.0f`, adds `rand[0, 1)` to `bonus` for each alive teammate with **`1.0f <= d < 6.0f`** (`0x3f800000` .. `0x40c00000`), clamps `bonus <= 3.0f` (`0x40400000`), and multiplies:
  ```c
  weight *= bonus * 3.0f + 1.0f;  // [1.0f, 10.0f]
  ```
- **Weighted random selection (`FUN_00471c70`):** Computes `score = weight * rand[0, 1)` using LCG PRNG (`seed = seed * 0x19660d + 0x3c6ef35f`) and picks the spawn point with the highest `score`. *(No enemy LOS check or recent-death-location penalty is applied in `FUN_0045d3b0`/`FUN_0045d540`.)*

### 4.2 Equipment, Dropped-Weapon Despawn & Vehicle Respawn

- **Equipment respawn timers (`scnr+0x384` / `itmc+0x0c`, `FUN_0045b470` in `haloceded.exe`):**
  - Default interval: **`900` ticks (`30.0 s` at 30 Hz)**, overridden by `placement+0x0e * 30` or `itmc+0x0c * 30` when non-zero (exact per-placement timers documented in [13_pickups_gametypes_and_rules.md](13_pickups_gametypes_and_rules.md) §1.3).
  - If the spawned netgame item (`obj+0x1f4 & 0x40`) has moved `> 0.5f` (`0x3f000000`) wu from its placement origin and is resting (`obj+0x10 & 0x20`), it is deleted via `FUN_004e0400()` and respawned; otherwise its `obj+0x204` timestamp is extended by `interval - 900`.
- **Dropped-weapon & corpse garbage collection (`FUN_0045ada0` in `haloceded.exe`):**
  - **Dropped weapons / items** (type mask `0x1c`: `weap` / `eqip` / `garb`): deleted via `FUN_004e0400()` when **`(int)item->obj+0x204 < game_time - 900`** (**`900` ticks = `30.0 s` at 30 Hz**), provided it is not held (`(obj+0x1f4 & 0x01) == 0`), not a netgame-managed pickup (`(obj+0x1f4 & 0x40) == 0`), and not an objective weapon (`weap+0x308` bit 3).
  - **No player-proximity pause:** `FUN_0045ada0` checks only the last-touched/held timestamp `obj+0x204` (continuously refreshed to `game_time` inside `FUN_004a9310` while `obj+0x1f4 & 0x01` is set).
  - **Dead bipeds / corpses** (type mask `0x01`): deleted via `FUN_004e0200()` when `dead_ticks` (`obj+0xbc`) **`> 900` ticks (`30.0 s`)** and `(obj+0x106 & 0x04) != 0`.
- **Abandoned-vehicle respawn (`FUN_00522e40` → `FUN_00522d40` in `haloceded.exe`):**
  - Managed via `scnr+0x240` placements (see [11_vehicles_physics_and_sync.md](11_vehicles_physics_and_sync.md)).
  - **Idle timer:** Compares `veh+0x5ac + DAT_005f54e0 <= game_time`, where `DAT_005f54e0` is `game_variant + 0x68` (`vehicle_respawn_time`; default **`1800` ticks = `60.0 s`** in Slayer & Team Slayer, `0` = disabled).
  - **Distance-from-spawn threshold:** **`> 1.5f` (`0x3fc00000`) wu** from the `scnr+0x240` spawn position (`FUN_004088c0`).
  - **Preconditions:** Multiplayer server (`0x005f6c55` state `== 2`), vehicle resting (`FUN_00522be0()`, `obj+0x10 & 0x20`), and no biped occupying any seat (`FUN_00522cd0()`, bit `0x20` on attached object `obj+0xb4`). When met, `FUN_00522d40()` resets position/orientation to the spawn placement.
  - Otherwise, resets `veh+0x5ac = game_time` to check again after another `DAT_005f54e0` ticks.

---

## 5. Match Lifecycle & Wire Descriptors (`0x00`–`0x38`)

### 5.1 Respawn Delay & Suicide/Betrayal Penalties (`FUN_0045bba0` in `haloceded.exe`)

Executed in multiplayer (`DAT_005f5554 != 0`) on player death. `player_t` lives at `*(int *)(DAT_006e1460 + 0x34) + (player_idx & 0xffff) * 0x200`. The live `game_variant` struct sits at **`0x005f5478`** (`0x36` dwords = `0xd8` bytes, copied in `FUN_004595c0` and validated in `FUN_00460dd0`; wire-serialized as `game_variant` Kind 9 in [HALO_CE_NETWORK_SPEC.md](../network/HALO_CE_NETWORK_SPEC.md) §5):

| Global Address | Variant Offset | Field Meaning | Default `slayer` (`FUN_004620b0`) | Default `team_slayer` (`FUN_00462480`) | Notes |
| --- | --- | --- | --- | --- | --- |
| `DAT_005f54bc` | `+0x44` | `respawn_time_growth` (ticks) | **`0`** (`0.0 s`) | **`0`** (`0.0 s`) | Added to victim `player+0x30` up to `5 * growth`; subtracted from killer `player+0x30` (clamped `>= 0`) on enemy kill. |
| `DAT_005f54c0` | `+0x48` | `respawn_time` (ticks) | **`0`** *(clamped to `90` / `3.0 s`)* | **`300`** (`10.0 s`) | Base respawn delay added to `player+0x30`. |
| `DAT_005f54c4` | `+0x4c` | `suicide_penalty` (ticks) | **`150`** (`0x96`, `5.0 s`) | **`150`** (`0x96`, `5.0 s`) | Added to `player+0x2c` when `killer == victim` (`300` / `10.0 s` in `classic_slayer`). |
| `DAT_005f54e0` | `+0x68` | `vehicle_respawn_time` (ticks) | **`1800`** (`0x708`, `60.0 s`) | **`1800`** (`0x708`, `60.0 s`) | Idle timer before abandoned vehicles reset (`FUN_00522e40`, §4.2). |
| `DAT_005f54e4` | `+0x6c` | `friendly_fire` mode | **`1`** (on) | **`1`** (on) | `0` = off, `1` = on, `2` = shields only, `3` = `jpt!+0x1c8 & 0x20` only (read in `FUN_004db080`). |
| `DAT_005f54e8` | `+0x70` | `friendly_fire_penalty` (ticks) | **`0`** (`0.0 s`) | **`300`** (`10.0 s`) | Multiplied by `player+0xc0` (accumulated betrayal count), added to `player+0x2c`, then `player+0xc0` is reset to `0`. |
| `DAT_005f54ec` | `+0x74` | `force_even_teams` (bool) | **`0`** (false) | **`1`** (true) | Checked during team-switch validation (`FUN_0046ae90`). |

```c
// player+0x2c = respawn_timer (ticks)
// player+0x30 = respawn_penalty_growth (ticks)
// player+0xc0 = betrayal_count (short, reset to 0 on death)
player->respawn_timer = player->respawn_penalty_growth + DAT_005f54c0;
if (0 < DAT_005f54bc) {
    player->respawn_penalty_growth = min(player->respawn_penalty_growth + DAT_005f54bc,
                                         DAT_005f54bc * 5);
    if (is_enemy_kill && killer != -1) {
        killer->respawn_penalty_growth = max(0, killer->respawn_penalty_growth - DAT_005f54bc);
    }
}
if (killer == victim) {
    player->respawn_timer += DAT_005f54c4;
}
if (player->betrayal_count != 0) {
    player->respawn_timer += player->betrayal_count * DAT_005f54e8;
    player->betrayal_count = 0;
}
// Hard clamp: [90, 9000] ticks ([3.0 s, 300.0 s] at 30 Hz)
if (player->respawn_timer < 0x5b) player->respawn_timer = 0x5a;
if (player->respawn_timer > 9000) player->respawn_timer = 9000;
```

### 5.2 Match-State Machine (`0x16`, `0x17`, Channel 0 `0x21`)

Documented in [HALO_CE_NETWORK_SPEC.md](../network/HALO_CE_NETWORK_SPEC.md) §3.4:

| State (`0x16`) | Duration | Network Signal | Meaning |
| --- | --- | --- | --- |
| `0` | — | — | Active gameplay (`sv_map_reset` `0x17` valid only here). |
| `1` | `7.0 s` (`210` ticks) | Broadcast `0x16 (1)` | Game Over / Pre-PGCR. Pause `0x0d` inputs. |
| `2` | `5.0 s` (`150` ticks) | Broadcast `0x16 (2)` | PGCR Active. |
| `3` | Configurable | Broadcast `0x16 (3)` | Post-PGCR / Ready to cycle via Channel 0 `0x21` (no GT2 teardown). |

### 5.3 Complete Wire Descriptor Verification Summary (`0x00`–`0x38`)

All 57 retail descriptors (`0x00`–`0x38`) in `haloceded.exe` are indexed in [HALO_CE_NETWORK_SPEC.md](../network/HALO_CE_NETWORK_SPEC.md) §5.1–§5.6. Key live multiplayer descriptors verified in `haloceded.exe` (see also [AUDIT_REPORT.md](../AUDIT_REPORT.md) §3.3):

| Msg | Name | Verified Note |
| --- | --- | --- |
| `0x0f` | HUD / Chat Text | `header_flag = 0` mandatory; channels `0`=All, `1`=Team, `2`=Vehicle, `3`=Server, `4`=System. |
| `0x16` | Game-Engine State | `integer_large` (`32`b): `1`=Game Over, `2`=PGCR, `3`=Post-PGCR. |
| `0x17` | `sv_map_reset` | `boolean` (`1`b), hardcoded `1`. |
| `0x1a` | Player Team Change | `[integer_small, integer_small]` (broadcast). |
| `0x34` / `0x35` | Player Ping / Batch Ping | `0x34` = single (`integer_small`); `0x35` = batch (`max_count = 16`). |
| `0x36` | MOTD | `motd_text` (max 255B ASCII). |
| `0x37` / `0x38` | RCON Request / Response | `header_flag = 0` mandatory; response truncated to 80B. |

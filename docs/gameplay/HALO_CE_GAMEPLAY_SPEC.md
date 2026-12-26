# Halo CE Gameplay, Combat, Pickups & Match Lifecycle Specification

**Status:** Clean-Room Reference Specification (Consolidated from RE passes `10_`, `12_`, `13_`, and `14_`)  
**Target:** Halo: Combat Evolved PC Retail / Dedicated Server (`haloce.exe` / `haloceded.exe`, build 1.0.10 / `bloodgulch.map`)  
**Scope:** Vitality, shields & damage application, weapons/combat/melee/grenades, equipment pickups/powerups/speed multipliers, spawning/despawn/respawn timers, gametypes, and match lifecycle.

> **Companion Specs (3-Pillar Architecture):**  
> - [HALO_CE_NETWORK_SPEC.md](../network/HALO_CE_NETWORK_SPEC.md) — GT2 transport, bitstream codecs, message IDs (`0x00`–`0x38`), and wire framing.  
> - [HALO_CE_PHYSICS_SPEC.md](../physics/HALO_CE_PHYSICS_SPEC.md) — 30 Hz biped/vehicle physics, projectile/grenade ballistics, damage knockback impulses, and `sbsp`/`coll` collision geometry.

---

## 1. Vitality, Shields & Damage (`FUN_004db080`, `FUN_004dc2c0`, `FUN_004dbd40`)

### 1.1 Key `haloceded.exe` Functions

| Address | Role |
| --- | --- |
| `FUN_00510510` | Fall damage entry point called from `FUN_0050eff0` after `FUN_00510ff0` returns impact speed. |
| `FUN_004db080` | `apply_damage(damage_data*, object_handle, region_idx, node_idx, material_idx, ...)` — computes scaled `jpt!` damage, checks friendly fire (`DAT_005f54e4`), vehicle occupant passthrough, instant-kill flags, and dispatches shield/body handlers. |
| `FUN_004dc2c0` | Shield damage handler — absorbs damage into `obj+0xe4`, computes overflow into body damage, resets stun/recharge timer (`obj+0xfc`, `obj+0x104`), triggers depletion (`FUN_004da5b0`). |
| `FUN_004dbd40` | Body/health damage handler — subtracts damage from `obj+0xe0`, triggers death (`FUN_004da4c0`) when `health < 0`. |
| `FUN_004da4c0` | Unit death state transition — sets `obj+0x106 |= 4`, spawns `coll+0xb4` effect, marks vehicle occupants (`obj+0x106 |= 0x20`), calls `FUN_004da5b0()`. |
| `FUN_004da5b0` | Shield depletion handler — sets `obj+0x106 |= 8`, zeroes `obj+0xe8`, spawns `coll+0x1a4` effect. |
| `FUN_004e0200` | Object destruction — recursively destroys children (`+0x118`), sets datum table flags (`+0x02 |= 8`, `obj+0x10 |= 1`). |
| `FUN_004e02d0` | Object deletion network notification (`0x00`). |

### 1.2 `cyborg_mp` `coll` Vitality Constants (`maps/bloodgulch.map`, index `181`, datum `0xe22900b5`)

Referenced by `bipd+0x70` (`cyborg_mp`, index `147`). Tag data pointer `0x40611930`, file offset `0x00a232a4`.

| Tag Offset | Raw Hex (IEEE-754 f32) | Value | Field |
| --- | --- | --- | --- |
| `coll+0x04` | `0x00000001` | `1` | Flags |
| `coll+0x08` | `0x42960000` | `75.0` | `maximum_body_vitality` (health) |
| `coll+0x0cc` | `0x42960000` | `75.0` | `maximum_shield_vitality` (shields) |
| `coll+0x0d0` | `0x00160000` | enum | `shield_material_type` |
| `coll+0x10c` | `0x40c00000` | `6.0` | `shield_recharge_delay` (seconds = `180` ticks at 30 Hz) |
| `coll+0x110` | `0x40800000` | `4.0` | `shield_recharge_time` (seconds = `120` ticks at 30 Hz; `1/120` per tick) |

### 1.3 Runtime Object Vitality Offsets (`DAT_006c69d0`, `haloce.exe`: `DAT_007fb710`)

| Offset | Type | Field | Notes |
| --- | --- | --- | --- |
| `obj+0xd8` | `float` | `maximum_body_vitality` | Initialized from `coll+0x08` (`75.0f` for `cyborg_mp`). |
| `obj+0xdc` | `float` | `maximum_shield_vitality` | Initialized from `coll+0xcc` (`75.0f` for `cyborg_mp`), scaled in MP by `FUN_0046a420(2)`. |
| `obj+0xe0` | `float` | `body_vitality` | **Normalized** health (`1.0f` = full, `<= 0.0f` = dead). |
| `obj+0xe4` | `float` | `shield_vitality` | **Normalized** shield (`1.0f` = full, `3.0f` = full overshield, `0.0f` = depleted). |
| `obj+0xe8` | `float` | `shield_damage_intensity` | Clamped to `1.0f` on shield hit; zeroed in `FUN_004da5b0` on depletion. |
| `obj+0xec` | `float` | `body_damage_intensity` | Clamped to `1.0f` on body hit; decays at `-1/60` (`0x3c888889`) per tick (`FUN_004d9fb0`). |
| `obj+0xf4` | `float` | `recent_shield_damage` | Accumulated normalized shield damage (clamped to `1.0f`); decays at `-1/60` per tick. |
| `obj+0xf8` | `float` | `recent_body_damage` | Accumulated normalized body damage (clamped to `1.0f`); decays at `-1/60` per tick. |
| `obj+0xfc` | `int32` | `ticks_since_shield_damage` | Reset to `0` on shield hit (`FUN_004dc2c0`). |
| `obj+0x100` | `int32` | `ticks_since_body_damage` | Reset to `0` on body hit (`FUN_004dbd40`). |
| `obj+0x104` | `int16` | `shield_recharge_delay_ticks` | Reset to `game_time` on damage (`>= coll+0x108`) or when `obj+0xe4 == 0.0f`. |
| `obj+0x106` | `uint16` | `damage_flags` | `0x01` health below threshold; `0x02` shield below threshold; `0x04` **dead**; `0x08` shield depleted; `0x10` overshield charging (ignores body/shield damage); `0x0800` invulnerable shields; `0x1000` overshield below `3.0f`. |
| `obj+0x107` | `uint8` | `damage_flags_hi` | Bit `3` (`0x08`): cannot die / god mode. |

### 1.4 Shield Stun, Recharge, Friendly Fire & Vehicle Passthrough

- **Shield recharge (30 Hz):** After `shield_recharge_delay * 30` (`180` ticks for `cyborg_mp`) with no shield damage above `coll+0x108`, shields recharge linearly at `1.0 / (shield_recharge_time * 30)` = `1/120` (`0.008333334f`) normalized units per tick (`0.625` raw shield points per tick).
- **Friendly fire (`DAT_005f54e4` in `FUN_004db080`):**
  - Checks `DAT_005f5554 != 0` (MP) and `DAT_005f54ac != 0` (team game).
  - Resolves attacker team via `FUN_0046f3d0()` → `FUN_00459050(damage_team, victim_team)`.
  - If same team (betrayal): `0` = off, `1` = on, `2` = shields only, `3` = `jpt!+0x1c8 & 0x20` only.
- **Vehicle occupant passthrough (`FUN_004db080`):**
  - When target is a vehicle (`obj+0xb4 == 1`) and `(param_1[1] & 1) == 0`, damage is scaled by `(1.0f - *(float*)(jpt! + 0x1dc)) * *(float*)(obj_tag + 0x184)` and recursively forwarded to seated bipeds (`obj+0x118` / `obj+0x114` linked list), divided equally among occupied seats in multiplayer.
- **Death transitions (`FUN_004da4c0`):** Sets `obj+0x106 |= 4` and `obj+0x106 |= 8`, zeroes `obj+0xe8`, spawns `coll+0xb4` (death) and `coll+0x1a4` (shield depleted) effects.

### 1.5 `matg+0x188` `falling_damage` `jpt!` Tags (`maps/bloodgulch.map`)

| Field Offset | `jpt!` Index | Datum | Name | `lower_bound` (`+0x1d0`) | `upper_min/max` (`+0x1d4/0x1d8`) |
| --- | --- | --- | --- | --- | --- |
| `fd+0x1c` | `1883` | `0xe8d1075b` | `globals\falling` | `10.0` (`0x41200000`) | `155.0` (`0x431b0000`) |
| `fd+0x38` | `1884` | `0xe8d2075c` | `globals\distance` | `105.0` (`0x42d20000`) | `105.0` (`0x42d20000`) |
| `fd+0x48` | `1885` | `0xe8d3075d` | `globals\vehicle_hit_environment` | `0.0` (`0x00000000`) | `0.0` (`0x00000000`) |
| `fd+0x58` | `1886` | `0xe8d4075e` | `globals\vehicle_killed_unit` | `0.0` (`0x00000000`) | `0.0` (`0x00000000`) |
| `fd+0x68` | `1887` | `0xe8d5075f` | `globals\vehicle_collision` | `1000.0` (`0x447a0000`) | `1000.0` (`0x447a0000`) |
| `fd+0x78` | `1888` | `0xe8d60760` | `globals\flaming_death` | `5000.0` (`0x459c4000`) | `5000.0` (`0x459c4000`) |

### 1.6 `FUN_00510510` → `FUN_004db080` Pseudocode

```c
// 1. Fall damage scale (FUN_00510510)
if (impact_speed > 0.1462569f) { // fd+0x90
    float scale = clamp((impact_speed - 0.1462569f) / (0.2068385f - 0.1462569f), 0.0f, 1.0f);
    apply_damage(fd->falling_damage_tag, obj_handle, scale); // globals\falling (10..155)
} else if (obj->vz < -0.3430028f) { // fd+0x8c
    apply_damage(fd->distance_damage_tag, obj_handle, 1.0f); // globals\distance (105)
}

// 2. Interpolated raw damage (FUN_004db080)
float upper = lerp(jpt.upper_min, jpt.upper_max, rand01());
float damage = ((1.0f - scale) * jpt.lower_bound + upper * scale) * multiplier;

// 3. Shield absorption first (FUN_004dc2c0)
float overflow = damage;
if (obj->shield_vitality > 0.0f && !(jpt.flags & 0x200 /* bypasses_shields */)) {
    if (obj->damage_flags & 0x10 /* overshield charging */) return; // immune
    float shield_norm_dmg = damage / obj->maximum_shield_vitality;
    if (shield_norm_dmg >= obj->shield_vitality) {
        overflow = damage - obj->shield_vitality * obj->maximum_shield_vitality;
        obj->shield_vitality = 0.0f;
        obj->damage_flags |= 0x08; // FUN_004da5b0
    } else {
        obj->shield_vitality -= shield_norm_dmg;
        overflow = 0.0f;
    }
    obj->ticks_since_shield_damage = 0; // obj+0xfc
}

// 4. Body/health damage from overflow (FUN_004dbd40)
if (overflow > 0.0f && !(obj->damage_flags_hi & 0x08 /* cannot_die */)) {
    obj->body_vitality -= overflow / obj->maximum_body_vitality;
    obj->ticks_since_body_damage = 0; // obj+0x100
    if (obj->body_vitality < 0.0f && !(obj->damage_flags & 0x04)) {
        unit_die(obj_handle); // FUN_004da4c0: sets obj+0x106 |= 4
    }
}
```

---

## 2. Weapons, Combat, Melee & Grenades

### 2.1 Core `weap` Tags (`maps/bloodgulch.map`)

| Weapon | Index | Datum | Mag Init / Max / Size | `chamber_time` (`+0x14`) | `rps` min..max (`+0x04..+0x08`) | `min_err` (`+0x7c`) | `err` lo (`+0x80`) | `proj` Ref (`+0x94`) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Pistol | `473` | `0xe34d01d9` | `60 / 120 / 12` | `2.17` (`0x400ae148`) | `3.5` (`0x40600000`) | `0.00349066` (`0x3b64c388`) | `0.0349066` (`0x3d0efa35`) | `0xe3750201` |
| Assault Rifle | `234` | `0xe25e00ea` | `240 / 600 / 60` | `3.4` (`0x4059999a`) | `15.0` (`0x41700000`) | `0.0349066` (`0x3d0efa35`) | `0.113446` (`0x3de85696`) | `0xe29f012b` |
| Sniper Rifle | `1254` | `0xe65a04e6` | `12 / 24 / 4` | `0.0` (`0x00000000`) | `2.0` (`0x40000000`) | `0.00872665` (`0x3c0efa35`) | `0.00872665` (`0x3c0efa35`) | `0xe6870513` |
| Shotgun | `1045` | `0xe5890415` | `24 / 60 / 12` | `0.4` (`0x3ecccccd`) | `1.0` (`0x3f800000`) | `0.174533` (`0x3e32b8c2`) | `0.174533` (`0x3e32b8c2`) | `0xe5b40440` |
| Rocket Launcher | `1223` | `0xe63b04c7` | `4 / 8 / 2` | `5.0` (`0x40a00000`) | `0.5` (`0x3f000000`) | `0.0` (`0x00000000`) | `0.0` (`0x00000000`) | `0xe51903a5` |
| Plasma Rifle | `1132` | `0xe5e0046c` | `0 / 0 / 0` *(battery)* | `0.0` (`0x00000000`) | `7.0` (`0x40e00000`)..`10.0` (`0x41200000`) | `0.00872665` (`0x3c0efa35`) | `0.0872665` (`0x3db2b8c2`) | `0xe602048e` |
| Plasma Pistol (`trg[0]`) | `1490` | `0xe74605d2` | `0 / 0 / 0` *(battery)* | `0.0` (`0x00000000`) | `0.0` (`0x00000000`) | `0.0` (`0x00000000`) | `0.0` (`0x00000000`) | `0xe76605f2` |
| Plasma Pistol (`trg[1]`) | `1490` | `0xe74605d2` | *(charged)* | — | `0.0` (`0x00000000`) | `0.0` (`0x00000000`) | `0.0` (`0x00000000`) | `0xe77c0608` |

> **Shotgun `projectiles_per_shot`:** `int16` at `trg+0x6e` (`weap+0x4fc`, stride `0x114`) is `15` for Shotgun and `1` for all other listed weapons (`trg[0]` and `trg[1]`).

### 2.2 Core `proj` Tags (`maps/bloodgulch.map`)

| Projectile | Index | Datum | `flags` (`+0x17c`) | `air_gravity_scale` (`+0x1e0`) | `initial_velocity` (`+0x1e4`, wu/tick) | `final_velocity` (`+0x1e8`, wu/tick) |
| --- | --- | --- | --- | --- | --- | --- |
| Pistol bullet | `513` | `0xe3750201` | `0x00000000` | `10.0` (`0x41200000`) | `10.0` (`0x41200001`) | `10.0` (`0x41200001`) |
| AR bullet | `299` | `0xe29f012b` | `0x00000000` | `5.0` (`0x40a00000`) | `10.8` (`0x412ccccd`) | `10.8` (`0x412ccccd`) |
| Sniper bullet | `1299` | `0xe6870513` | `0x00000000` | `10.0` (`0x41200000`) | `33.3333` (`0x42055556`) | `33.3333` (`0x42055556`) |
| Shotgun pellet | `1088` | `0xe5b40440` | `0x00000000` | `1.0` (`0x3f800000`) | `4.66667` (`0x40955556`) | `3.33333` (`0x40555556`) |
| Rocket | `933` | `0xe51903a5` | `0x00000000` | `10.0` (`0x41200000`) | `0.4` (`0x3eccccce`) | `0.333333` (`0x3eaaaaab`) |
| Plasma Rifle bolt | `1166` | `0xe602048e` | `0x00000000` | `50.0` (`0x42480000`) | `1.66667` (`0x3fd55556`) | `0.833333` (`0x3f555556`) |
| Plasma Pistol bolt | `1522` | `0xe76605f2` | `0x00000000` | `0.0` (`0x00000000`) | `0.833333` (`0x3f555556`) | `0.5` (`0x3f000000`) |
| Plasma Pistol charged | `1544` | `0xe77c0608` | `0x00000001` | `0.0` (`0x00000000`) | `0.5` (`0x3f000000`) | `0.333333` (`0x3eaaaaab`) |
| Frag grenade | `1590` | `0xe7aa0636` | `0x00000002` | `10.0` (`0x41200000`) | `0.0` (`0x00000000`) | `0.0` (`0x00000000`) |
| Plasma grenade | `1603` | `0xe7b70643` | `0x00000006` | `10.0` (`0x41200000`) | `0.0` (`0x00000000`) | `0.0` (`0x00000000`) |

### 2.3 Weapon, Projectile & Grenade `jpt!` Damage Table (`maps/bloodgulch.map`)

| Source | `jpt!` Index | Datum | `radius` (`+0x00..+0x04`) | `flags` (`+0x1c4`) | `lower_bound` (`+0x1d0`) | `upper_min..upper_max` (`+0x1d4..+0x1d8`) |
| --- | --- | --- | --- | --- | --- | --- |
| Pistol bullet | `514` | `0xe3760202` | `0.0..0.0` | `0x00020000` | `25.0` (`0x41c80000`) | `25.0` (`0x41c80000`) |
| AR bullet | `303` | `0xe2a3012f` | `0.0..0.0` | `0x00020000` | `10.0` (`0x41200000`) | `10.0` (`0x41200000`) |
| Sniper bullet | `1301` | `0xe6890515` | `0.0..0.0` | `0x00050000` | `101.0` (`0x42ca0000`) | `101.0` (`0x42ca0000`) |
| Shotgun pellet (×15) | `1089` | `0xe5b50441` | `0.0..0.0` | `0x000c0000` | `8.0` (`0x41000000`) | `18.0` (`0x41900000`)..`25.0` (`0x41c80000`) |
| Rocket explosion | `948` | `0xe52803b4` | `0.5..2.0` | `0x00040000` | `80.0` (`0x42a00000`) | `300.0` (`0x43960000`)..`330.0` (`0x43a50000`) |
| Plasma Rifle bolt | `1171` | `0xe6070493` | `0.0..0.0` | `0x000a0000` | `10.0` (`0x41200000`) | `12.0` (`0x41400000`)..`14.0` (`0x41600000`) |
| Plasma Pistol bolt | `1526` | `0xe76a05f6` | `0.0..0.0` | `0x000a0000` | `10.0` (`0x41200000`) | `16.0` (`0x41800000`)..`20.0` (`0x41a00000`) |
| Plasma Pistol charged | `1554` | `0xe7860612` | `0.0..0.0` | `0x000a0003` | `70.0` (`0x428c0000`) | `70.0` (`0x428c0000`) |
| Frag grenade explosion | `1217` | `0xe63504c1` | `1.5..2.5` | `0x00030000` | `80.0` (`0x42a00000`) | `120.0` (`0x42f00000`) |
| Plasma grenade attached | `1610` | `0xe7be064a` | `0.0..0.0` | `0x00030003` | `80.0` (`0x42a00000`) | `120.0` (`0x42f00000`) |
| Plasma grenade explosion | `1356` | `0xe6c0054c` | `0.5..2.0` | `0x00030003` | `80.0` (`0x42a00000`) | `120.0` (`0x42f00000`) |
| All 7 weapons melee | `269..1512` | `0xe35a01e6`, `0xe281010d`, `0xe66b04f7`, `0xe59b0427`, `0xe64204ce`, `0xe5f60482`, `0xe75c05e8` | `0.5..0.5` | `0x00060002` | `40.0` (`0x42200000`) | `50.0` (`0x42480000`)..`60.0` (`0x42700000`) |

### 2.4 Inventory, Ammo, Heat, Reload & `0x0d` Control Flags

- **Unit inventory:** Up to 4 weapon slots (`primary`/`secondary` in standard MP), active weapon index (`0..3` or `NONE`), grenade counts (`frag` 3-bit, `plasma` 3-bit), active grenade index (`0` = frag, `1` = plasma).
- **Weapon object (`'weap'`, vtable `0x005ac790`):** Tracks `rounds_in_magazine`, `rounds_reserve`, `age` (battery `0.0..1.0`), `heat` (`0.0..1.0`, overheats at `1.0`), `reload_timer`, and `fire_cooldown` (`30.0 / rps` ticks).
  - **Plasma heat & cooling (`bloodgulch.map` `weap`):** `weap+0x34c` `heat_recovery_threshold` = `0.25` (PR & PP); `weap+0x350` `overheat_threshold` = `1.0` (PR & PP); `weap+0x354` `heat_loss_per_second` (overheated/active) = `1.0` (`1/30` per tick, PR & PP); `weap+0x35c` `heat_loss_per_second` (passive) = `0.30` (Plasma Rifle, `0x3e99999a`) / `0.65` (Plasma Pistol, `0x3f266666`); `weap+0x360` `heat_illumination` = `1.0`.
  - **Trigger spread error (`trg`, stride `0x114`):** `trg+0x04..0x08` `rounds_per_second` min..max; `trg+0x10` `acceleration_time` (`0.1` s AR, `0.25` s PR); `trg+0x7c` `minimum_error` (rad) and `trg+0x80` `error_angle` lo (rad) — see §2.1 table.
- **Plasma Pistol `trg[1]` charge:** Holding `primary_trigger` (`0x0800`) charges the overcharge projectile (`0xe77c0608`, `70.0` dmg, `jpt!+0x1c4 = 0x000a0003`, homing `proj+0x1ec = 0.575959` rad/s — see §2.5).
- **`0x0d` wire `control_flags`:** `0x0040` (`action` / swap), `0x0080` (`melee`), `0x0400` (`reload`), `0x0800` (`primary_trigger`), `0x1000` (`secondary_trigger` / throw grenade), `0x2000` (`grenade`), `0x4000` (`exchange_weapon`).

### 2.5 Headshots (`coll+0x234`), Melee (`FUN_00521210` / `FUN_0051dc10`) & Grenade Fuses

- **Headshots & `coll+0x234` Material Multipliers (`FUN_004db080`, `FUN_004dc2c0`, `FUN_004dbd40`):** Each `coll` model (`obj_tag+0x7c`) defines `materials` at **`coll+0x234`** (count) / `+0x238` (ptr, stride `0x48`):

  | Index | Material Name | `flags` (`+0x20`) | `mtype` (`+0x24`) | `shield_leak` (`+0x28`) | `shield_mult` (`+0x2c`) | `body_mult` (`+0x3c`) |
  | ---: | --- | --- | ---: | ---: | ---: | ---: |
  | `0` | `head` | `0x1` *(headshot-eligible)* | `21` | `0.000` | `1.000` | `1.000` |
  | `1` | `body` | `0x0` | `21` | `0.000` | `1.000` | `1.000` |
  | `2` | `legs` | `0x0` | `21` | `0.000` | `1.000` | **`0.800`** |
  | `3` | `shield generator` | `0x0` | `21` | `0.000` | `1.000` | `1.000` |

  - **`jpt!+0x1c8` headshot/damage flags (`FUN_004dbd40`):**
    - Bit `1` (`0x00000002`): **Instant-kill headshot** when hitting a `mat+0x20 & 0x1` material (sets `body_vitality = 0.0f`, flags `0x40`/`0xc0` in MP) — **Pistol** (`0x00000002`), **Sniper Rifle** (`0x00000002`).
    - Bit `11` (`0x00000800`): **2× MP body damage** when hitting a `mat+0x20 & 0x1` material (flags `0x80` if lethal) — **Plasma Rifle** (`0x00000804`).
    - Bit `5` (`0x00000020`): Explosive / bypasses friendly-fire mode `3` — **Rocket**, **Frag**, **Plasma Explosion**.
- **Plasma Pistol Charged-Bolt Homing (`FUN_004aa9f0`, `proj` idx `1544` / `0xe77c0608`):** `proj+0x1ec` = `0x3f137207` (**`0.575959` rad/s = `33.0°/s`**, `0.019199` rad/tick at 30 Hz). Lead factor ramps linearly from `0.0` at `<= 2.0 wu` to `1.0` at `>= 10.0 wu` (`clamp((d - 2.0) * 0.125, 0.0, 1.0)`), adds a small periodic wobble, checks `dot(to_target, vel) > 0.0f` (front hemisphere), and rotates velocity toward the target via `FUN_004b9b30` (see also [HALO_CE_PHYSICS_SPEC.md](../physics/HALO_CE_PHYSICS_SPEC.md) §7).
- **Melee (`FUN_00521210`):** Dispatched from `FUN_005173b0` cases `0x1e`, `0x1f`, `0x29`; animation-driven cooldown via `FUN_00520b50`. Resolves the unit's `"melee"` marker (`FUN_004e0810`), falling back to `obj+0xa0..0xa8`. Default `jpt!` is `bipd+0x294` (`0xe24c00d8`, radius `0.2f`), overridden by `weap+0x3a0` (radius `0.5f`, category `2`) when `weap+0x308 & 0x8000` is set.
- **Back-smack (`FUN_0051dc10`, called from `FUN_004db080` when `jpt!+0x1c4 == 2`):**
  ```c
  dot = (victim.pos[0x28..0x2a] - attacker.pos) · victim.aim[0x98..0x9a];
  is_back_smack = (dot > 0.0f) || (anim_state == "asleep"); // 0x00000000, 90° rear hemisphere
  ```
- **Grenade fuses & chain detonation:**
  - **Frag (`0xe7aa0636`):** `+0x1bc/+0x1c0` = **`0.5` s (`15` ticks, `0x3f000000`)** after first bounce.
  - **Plasma (`0xe7b70643`):** Sticky attachment (`FUN_00521e90`) on `bipd`/`vehi`; `+0x1bc/+0x1c0` = **`2.0` s (`60` ticks, `0x40000000`)**.
  - **Chain detonation:** Explosion damage (`FUN_004db080`) applied to nearby un-detonated grenade projectiles reduces their fuse/vitality (`obj+0xe0 < 0.0f`), triggering immediate detonation via `FUN_004ad460` / `FUN_004e0200` on the same or next tick.
  - *(For throw velocity & swept ballistics, see [HALO_CE_PHYSICS_SPEC.md](../physics/HALO_CE_PHYSICS_SPEC.md) §7.)*

---

## 3. Pickups, Powerups & Dynamic Speed Multipliers

### 3.1 `scnr+0x384` `netgame_equipment` & `itmc` Weighted Permutations (`maps/bloodgulch.map`)

- **`scnr+0x384` (stride `0x90`, `37` entries in Blood Gulch):** `+0x00` `flags` (`0x01` = levitate), `+0x04` `int16[4] type0..type3` (`12` = `all_games`), `+0x0c` `team_index`, `+0x0e` `spawn_time_seconds` (`0` = use `itmc` default), `+0x40` `position`, `+0x4c` `facing`, `+0x50` `item_collection` (`"itmc"`).
- **`itmc` header:** `+0x00` `item_permutations` reflexive (stride `0x54`: `+0x20` `float weight`, `+0x24` `tag_ref item`), `+0x0c` `uint16 spawn_time`.
- **`matg+0x128` grenades:** `max_count = 4` for both Frag (`0xe62b04b7`) and Plasma (`0xe6b1053d`).

### 3.2 Powerups (`eqip+0x308` / `eqip+0x30c`)

| `eqip` Tag | Index | Datum | `type` (`+0x308`) | `duration` (`+0x30c`) | IEEE-754 Hex | Ticks @ 30 Hz |
| --- | ---: | --- | ---: | ---: | --- | ---: |
| `powerups\active camouflage` | `1180` | `0xe610049c` | `3` | **`45.0` s** | `0x42340000` | **`1350`** |
| `powerups\over shield` | `1191` | `0xe61b04a7` | `2` | **`60.0` s** | `0x42700000` | **`1800`** |
| `powerups\health pack` | `1199` | `0xe62304af` | `5` | `1.0` s | `0x3f800000` | `30` |
| `powerups\double speed` | `1775` | `0xe86306ef` | `1` | `60.0` s | `0x42700000` | `1800` |

- **Health Pack:** Restores `obj+0xe0` to `1.0f` (`75.0` raw health) when `body_vitality < 1.0f`.
- **Overshield (`FUN_004d9fb0` / `FUN_004dc2c0`):**
  - Charge-up (`obj+0x106 & 0x10`): adds **`+0.033333335f` (`1/30`) per tick** from `1.0f` → **`3.0f`** (**`60` ticks = `2.0 s`**). Sets `obj+0x106 |= 0x1000` while `< 3.0f`, clears `0x10` at `3.0f`.
  - **Damage immunity:** While `obj+0x106 & 0x10` is set, body damage is forced to `0.0f` and `obj+0xe4` is not decremented.
  - **MP decay:** When `obj+0xe4 > 1.0f` and not charging, subtracts **`0.00074074074f` (`1/1350`) per tick** (`3.0f` → `1.0f` in **`2700` ticks = `90.0 s`**).
- **Active Camo (`FUN_00457a70`, `FUN_00514540`, `FUN_00519430`):**
  - State: `obj+0x37c` (`float` cloak level `0.0f..1.0f`), `obj+0x204` bit `0x10` (enabled). Duration: **`45.0 s` (`1350` ticks)**.
  - Recovery / decay: **`1/120` (`0.008333334f`, `0x3c088889`) per tick** (`0.0f` → `1.0f` in `120` ticks = `4.0 s`).
  - **Break table (`jpt!+0x1e0`):** Subtracts `active_camouflage_damage` from `obj+0x37c` (clamped `>= 0.0f`): Pistol `0.45` (`0x3ee66666`), AR bullet `0.25` (`0x3e800000`), AR firing `0.01` (`0x3c23d70a`), Sniper `1.0` (`0x3f800000`), Shotgun `0.18` (`0x3e3851ec`), Rocket `1.0`, Plasma Rifle `0.12` (`0x3df5c28f`), Plasma Pistol bolt `0.12` / trigger `1.0` / overcharge `1.0`, Frag `0.60` (`0x3f19999a`), Plasma grenade `1.0` (attached/melee `0.0`).

### 3.3 Dynamic `player+0x6c` Speed Multipliers (`haloce.exe`)

| Function | Gametype / Trigger | IEEE-754 Hex | Float Value | Condition |
| --- | --- | --- | --- | --- |
| `FUN_0046f010` | Oddball carrier | `0x3f800000` / `0x3fa00000` / `0x3f400000` | `1.0f` / `1.25f` / `0.75f` | `DAT_0068cce8`: `1` (Normal), `2` (Fast), else (Slow) |
| `FUN_00470ec0` | Trailing catchup | `0x3f800000` / `0x3f8ccccd` / `0x3f99999a` | `1.0f` / `1.1f` / `1.2f` | `diff <= 0` / `== 1` / `>= 2` (`max_score - player+0xc6`) |
| `FUN_00472000` | Slayer handicap | `0x3f666666`..`0x3fc00000` | **`0.9f..1.5f`** | Killer `-0.02f` (extra `-0.15f` if `>= 1.0f`), victim `+0.1f` (extra `+0.1f` if `< 1.0f`) |

---

## 4. Spawning, Despawn & Respawn Timers

### 4.1 Spawn-Point Weighting (`FUN_00471c70` in `haloceded.exe`)

- Filtered from `scnr+0x354` (stride `0x34`) by gametype `type0..type3` (`FUN_0045b240`) and `team_index`.
- **Vehicle-blocked (`FUN_0045d740`):** Radius `0.1f` (`0x3dcccccd`); weight = `0.0f` if occupied by a vehicle.
- **Proximity weight (`FUN_0045d3b0`):** Starts at `1.0f`. For every alive player at distance `d`:
  - `d < 0.25f` → `0.0f`.
  - FFA, `0.25f <= d < 1.0f` → `* 0.1f`.
  - Enemy: `d < 2.0f` → `0.0f`; `2.0f <= d <= 5.0f` → `* ((d - 2.0f) * 0.33333334f)`.
- **Teammate bonus (`FUN_0045d540`):** In team games with `weight > 0`, adds `rand[0,1)` per alive teammate at `1.0f <= d < 6.0f` (clamped `<= 3.0f`), then `weight *= bonus * 3.0f + 1.0f` (`[1.0f, 10.0f]`).
- **Selection:** Picks highest `weight * rand[0,1)` using LCG `seed = seed * 0x19660d + 0x3c6ef35f`.

### 4.2 Respawn Delay, Suicide & Betrayal Penalties (`FUN_0045bba0`, `0x005f5478`)

| Global Address | Variant Offset | Field | `slayer` Default | `team_slayer` Default |
| --- | --- | --- | --- | --- |
| `DAT_005f54bc` | `+0x44` | `respawn_time_growth` | `0` | `0` |
| `DAT_005f54c0` | `+0x48` | `respawn_time` | `0` *(clamped `90`)* | `300` (`10.0 s`) |
| `DAT_005f54c4` | `+0x4c` | `suicide_penalty` | `150` (`5.0 s`) | `150` (`5.0 s`) |
| `DAT_005f54e0` | `+0x68` | `vehicle_respawn_time` | `1800` (`60.0 s`) | `1800` (`60.0 s`) |
| `DAT_005f54e4` | `+0x6c` | `friendly_fire` mode | `1` (on) | `1` (on) |
| `DAT_005f54e8` | `+0x70` | `friendly_fire_penalty` | `0` | `300` (`10.0 s`) |
| `DAT_005f54ec` | `+0x74` | `force_even_teams` | `0` | `1` |

Hard clamp on `player+0x2c` (`respawn_timer`): **`[90, 9000]` ticks** (`[3.0 s, 300.0 s]`).

### 4.3 Despawn / GC (`FUN_0045ada0`) & Abandoned-Vehicle Reset (`FUN_00522e40`)

- **Dropped weapons / items / corpses (`FUN_0045ada0`):** Deleted after **`900` ticks (`30.0 s`)** when not held (`obj+0x1f4 & 0x01 == 0`), not netgame-managed (`0x40 == 0`), and not an objective weapon (`weap+0x308` bit 3). Dead bipeds deleted when `obj+0xbc > 900` ticks.
- **Netgame equipment (`FUN_0045b470`):** Default interval `900` ticks (`30.0 s`), overridden by `placement+0x0e * 30` or `itmc+0x0c * 30`. Moved resting items (`> 0.5f` wu from spawn) are deleted and respawned.
- **Abandoned vehicles (`FUN_00522e40` → `FUN_00522d40`):** Resets to `scnr+0x240` placement when `veh+0x5ac + DAT_005f54e0 <= game_time` (default **`1800` ticks = `60.0 s`**), distance from spawn **`> 1.5f` wu**, resting, and unoccupied.

---

## 5. Gametypes, Variant Layout & Match Lifecycle

### 5.1 Core Gametypes (`haloceded.exe` vtable `0x00599288`)

| ID | Gametype | Scoreboard | Vtable | Key Rules & Constants |
| ---: | --- | --- | --- | --- |
| `1` | **Capture the Flag** | `0x11` (`H_CTF`) | `0x00598ca0` | Red/Blue bases from `scnr+0x378`. **Capture radius:** **`1.0` wu** 3D Euclidean sphere (`FUN_004630b0`). **Dropped-flag reset timer (`FUN_00463310`):** `0x1fe < (game_time - drop_tick)` = **`511` ticks (`17.0 s`)**. **Single-flag round timer:** `game_variant+0xa0` (`0xe10` = `3600` ticks / `120.0 s`). Checks `must_be_at_home` (`obj+0x22c & 0x40`) before scoring. Broadcasts `0x18` (`0x2d`) on round reset/switch. |
| `2` | **Slayer** | `0x10` | `0x00599078` | `+1` kill, `-1` suicide/betrayal; supports trailing speed handicap (`FUN_00472000`, `0.9f..1.5f`). |
| `3` | **Oddball** | `0x12` | `0x005991d8` | Up to **`16`** skulls (`DAT_005bdf1c..005bdf5c`). **Hold-score cadence (`FUN_00466980`):** `iVar1 % 0x96 == 0` = **`150` ticks (`5.0 s`)**. **Dropped-skull reset (`FUN_00466b70`):** `0x4b0 < (game_time - drop_tick)` = **`1200` ticks (`40.0 s`)**. **Carrier speed (`player+0x6c`):** `1.0f` (normal), `1.25f` (fast), `0.75f` (slow). HUD events `0x18` (`0x29` mode `0`, `0x23` mode `1/2`, `0x26` skull reset). |
| `4` | **King of the Hill** | `0x13` | `0x00598e48` | Hill volume test (`FUN_00465060`): Z-bounds `[_DAT_005bdd70, _DAT_005bdd6c]` + 2D point-in-polygon (`FUN_004b76b0`). **Scoring cadence (`FUN_00465100`):** **`150` ticks (`5.0 s`)**, win target `score_to_win * 1800` ticks (`1` point = `60.0 s`). **Contested hill (`FUN_004652b0`):** state `4` when `> 1` player (FFA) or both teams occupy hill; announces after `300` ticks (`10.0 s`) uncontested control (`DAT_005bdd64`). **Moving-hill rotation (`0x004654e0`):** **`0x708` = `1800` ticks (`60.0 s`)**. Countdown warnings at `900`/`1800` ticks remaining. |
| `5` | **Race** | `0x14` | `0x00599128` | `scnr+0x378` flag type **`3`**, up to **`32` (`0x20`)** checkpoints (`DAT_005bdfa0`, marker `+0.63` Z). **Trigger radius (`0x00468610`):** **`2.5` wu** (`0x40200000`) in vehicle (`FUN_0045c9b0`), **`1.5` wu** horizontal + **`0.6` wu** Z (`0x3fc00000`, `0x3f19999a`) on foot (`FUN_0045cab0`). Modes (`game_variant+0x9c`): `0` = normal sequential, `1` = any order, `2` = rally. Lap/best-time scoring (`FUN_00468290`, `* 1/30`); HUD events `0x18` (`0x16`, `0x20`–`0x26`). |

### 5.2 Match-State Machine (`0x16` / `0x17` / PGCR)

See [HALO_CE_NETWORK_SPEC.md](../network/HALO_CE_NETWORK_SPEC.md) §3.4 & §5.1–§5.6 for complete wire framing of `0x00`–`0x38`.

| State (`0x16`) | Duration | Network Signal | Meaning |
| --- | --- | --- | --- |
| `0` | — | — | Active gameplay (`sv_map_reset` `0x17` valid only here). |
| `1` | `7.0 s` (`210` ticks) | Broadcast `0x16 (1)` | Game Over / Pre-PGCR. Pause `0x0d` inputs. |
| `2` | `5.0 s` (`150` ticks) | Broadcast `0x16 (2)` | PGCR Active. |
| `3` | Configurable | Broadcast `0x16 (3)` | Post-PGCR / Ready to cycle via Channel 1 `0x21` + Channel 0 `0x0a` (no GT2 teardown). |

### 5.3 `game_variant` Complete Field Layout (`0x005f5478`, `0xd8` bytes)

Extracted from `FUN_00460dd0` (validator/clamps), `FUN_00461a00`–`FUN_00462390` (defaults), and wire descriptor `0x21` (`0x005986f8` / `0x00598770`).

| Offset | Size | Type | Field | Default / Clamp (`FUN_00460dd0`) |
| --- | ---: | --- | --- | --- |
| `+0x00` | `48` B | `wchar_t[24]` | `name` | Wire: 5-bit len + UTF-16LE (max 24 chars) |
| `+0x30` | `4` B | `int32` | `game_engine_type` | `1`=CTF, `2`=Slayer, `3`=Oddball, `4`=King, `5`=Race (clamped `1..5`) |
| `+0x34` | `1` B | `bool` | `universal_variant.teams` | Forced `1` for CTF |
| `+0x35..0x37` | `3` B | `uint8[3]` | *(padding / reserved)* | Wire: 3 × `integer_small` (24b) |
| `+0x38` | `4` B | `uint32` | `universal_variant.flags` | Wire: 9 bits (`0x103` default; see bitmask table below) |
| `+0x3c` | `4` B | `int32` | `universal_variant.goal_radar` | `0`=motion_tracker, `1`=nav_points, `2`=none |
| `+0x40` | `1` B | `bool` | `universal_variant.odd_man_out` | `0` |
| `+0x44` | `4` B | `int32` | `universal_variant.respawn_time_growth` | `0` (clamped `>= 0` ticks) |
| `+0x48` | `4` B | `int32` | `universal_variant.respawn_time` | `0` Slayer, `150` Oddball/KOTH, `300` CTF (clamped `>= 0` ticks) |
| `+0x4c` | `4` B | `int32` | `universal_variant.suicide_penalty` | `150` (`5.0 s`; `300` Race; clamped `>= 0` ticks) |
| `+0x50` | `4` B | `int32` | `universal_variant.lives` | `0` = unlimited (clamped `>= 0`) |
| `+0x54` | `4` B | `float` | `universal_variant.maximum_health` | `1.0f` (clamped `[0.25f, 4.0f]`) |
| `+0x58` | `4` B | `int32` | `universal_variant.score_to_win` | `25` Slayer, `5` CTF, `2` Oddball/KOTH (`15` in `0x461cd0`), `3` Race |
| `+0x5c` | `4` B | `int32` | `universal_variant.weapon_set` | `0` (clamped `0..13`) |
| `+0x60` | `4` B | `uint32` | `universal_variant.red_vehicle_set` | `0x249240` (low 4 bits clamped `0..8`) |
| `+0x64` | `4` B | `uint32` | `universal_variant.blue_vehicle_set` | `0x249240` |
| `+0x68` | `4` B | `int32` | `universal_variant.vehicle_respawn_time` | `1800` (`60.0 s`) Slayer/Oddball/KOTH, `900` (`30.0 s`) CTF/Race |
| `+0x6c` | `1` B | `uint8` | `universal_variant.friendly_fire` | `0`=off, `1`=on (default), `2`=shields_only, `3`=explosives_only |
| `+0x70` | `4` B | `int32` | `universal_variant.friendly_fire_penalty` | `0` Slayer/Oddball/KOTH, `300` (`10.0 s`) CTF/Race |
| `+0x74` | `1` B | `bool` | `universal_variant.force_even_teams` | `0` FFA, `1` CTF/team games |
| `+0x78` | `4` B | `int32` | `universal_variant.time_limit` | `36000` ticks (`20 min`) |
| `+0x7c..0x9b` | `32` B | `uint8[32]` | *(reserved)* | Zeroed |
| `+0x9c..0xd3` | `56` B | `union` | `game_engine_variant` | Wire: `56 × uint8` (`448` bits); see table below |
| `+0xd4` | `2` B | `uint16` | `game_variant_flags` | `1` (wire: `1` bit) |

#### `universal_variant.flags` Bitmask (`+0x38`, 9 Wire Bits)

Verified against `haloceded.exe` (`DAT_005f54b0`) and `haloce.exe` (`DAT_0068cc80`):

| Bit | Mask | Field Name / Effect | Binary Verification |
| ---: | --- | --- | --- |
| `0` | `0x001` | `other_players_on_radar` | `haloce.exe` `FUN_004b6a90` (player navpoint/radar visibility), `FUN_004644a0` (indicator enable). |
| `1` | `0x002` | `friends_indicate` | `haloce.exe` `FUN_004aca00` (renders friendly navpoint arrow via `FUN_004ad830` when `(flags & 0x02) != 0 && teams != 0`). |
| `2` | `0x004` | `infinite_grenades` | `FUN_0045ccf0` (refills frag/plasma grenades to max), `FUN_005201c0` (skips count decrement on throw), `FUN_0045e3f0` (suppresses grenade pickups), `FUN_0045e390`. |
| `3` | `0x008` | `no_shields` | `FUN_0045b7a0` (zeroes `obj+0xdc` / `obj+0xe4`), `FUN_0045e3d0` (returns `~(flags >> 3) & 1`), `FUN_0045e3f0` (suppresses Overshield `eqip+0x308 == 2`), `haloce.exe` `FUN_004b3710` (hides HUD shield bar). |
| `4` | `0x010` | `invisible_players` | `FUN_0045b980` (calls `FUN_00474240(0)` active camo), `FUN_0045e3f0` (suppresses Active Camo `eqip+0x308 == 3`). |
| `5` | `0x020` | `starting_equipment_generic` | `FUN_0045ccf0` (skips `FUN_0045cb20` `scnr+0x390` scenario starting equipment override when set). |
| `6` | `0x040` | `only_friends_on_radar` | `haloce.exe` `FUN_004b7510` (skips radar blip types `2` and `4` when set). |
| `7` | `0x080` | `game_classic` | `FUN_00529940` case `0x36` (QR2 key `game_classic`); `FUN_0045e5b0` (suppresses weapon indices `1` & `14` when `DAT_005f5558 != 0`). |
| `8` | `0x100` | `reserved` / default-set bit | Set in `FUN_00461a00` CTF default (`local_a8 = local_a8 & 0xffffff03 \| 0x103`) and transmitted as the 9th wire bit (`0x005986f8`); no direct read xref observed in `haloceded.exe` (`0x005f54b0`/`0x005f54b1`) or `haloce.exe` (`0x0068cc80`/`0x0068cc81`). |

#### `game_engine_variant` Union (`+0x9c..0xd3`, `0x38` = `56` bytes)

| Gametype | Offset | Size | Type | Field & Default |
| --- | --- | ---: | --- | --- |
| **CTF** (`1`, `FUN_00461a00`) | `+0x9c` | `1` B | `bool` | `challenge` / `assault` (`1`) |
| | `+0x9d` | `1` B | `bool` | `flag_must_reset` (`0`) |
| | `+0x9e` | `1` B | `bool` | `flag_at_home_to_score` (`0`) |
| | `+0x9f` | `1` B | `bool` | `single_flag` (`0`) |
| | `+0xa0` | `4` B | `int32` | `flag_reset_time` (`0xe10` = `3600` ticks / `120.0 s`, clamped `>= 0`) |
| **Slayer** (`2`, `FUN_004620b0`) | `+0x9c` | `1` B | `bool` | `death_bonus` (`1`) |
| | `+0x9d` | `1` B | `bool` | `kill_penalty` (`1`) |
| | `+0x9e` | `1` B | `bool` | `kill_in_order` (`0`) |
| **Oddball** (`3`, `FUN_00461ec0`/`FUN_00461cd0`) | `+0x9c` | `1` B | `bool` | `random_start` (`0`) |
| | `+0xa0` | `4` B | `int32` | `speed_with_ball` (`1`=normal, `2`=fast, `0`=slow) |
| | `+0xa4` | `4` B | `int32` | `trait_with_ball` (`0`; `2` in `0x461cd0`) |
| | `+0xa8` | `4` B | `int32` | `trait_without_ball` (`0`) |
| | `+0xac` | `4` B | `int32` | `ball_type` (`0`; `2` in `0x461cd0`) |
| | `+0xb0` | `4` B | `int32` | `ball_count` (`1`) |
| **King** (`4`, `FUN_00461de0`/`FUN_00461b00`) | `+0x9c` | `1` B | `bool` | `moving_hill` (`0` = static, `1` = moving every `1800` ticks) |
| **Race** (`5`, `FUN_00461fc0`/`FUN_00462390`) | `+0x9c` | `4` B | `int32` | `order` (`0`=normal, `1`=any, `2`=rally) |
| | `+0xa0` | `4` B | `int32` | `team_scoring` (`0`=minimum, `1`=maximum, `2`=sum) |

### 5.4 Multikills, Sprees, Betrayal Auto-Ban & Team Switch (`0x18`, `0x1a`)

- **Multikill Window (`FUN_0046a4b0`):** **`0x78` = `120` ticks (`4.0 s` at 30 Hz)** between kills (`player+0x9a`). Kills within `120` ticks increment `multikill_count` (`player+0x98`), otherwise reset to `1`:
  - `2` → `0x18` `0x07` (`Double Kill!`, team remap `0x10`)
  - `3` → `0x18` `0x09` (`Triple Kill!`, team remap `0x0f`)
  - `>= 4` → `0x18` `0x0a` (`Killtacular!`, team remap `0x0e`)
- **Killing Sprees (`FUN_0045bba0`):** `player+0x96` increments on every enemy kill and resets to `0` on death. Triggers `0x18` when `spree == 5 || spree % 5 == 0`:
  - `5` → `0x18` `0x0b` (`You are on a killing spree!`, team remap `0x12`)
  - `10` (and multiples of `5`) → `0x18` `0x0c` (`Running Riot!`, team remap `0x11`)
- **Kill Attribution & Assists (`FUN_0046a4b0`):** Stores up to 4 recent attackers (`biped+0x430..0x46f`, stride `0x10`) within **`0xb4` = `180` ticks (`6.0 s`)**. Assist awarded when another enemy dealt **`> 40%` (`* 0.4f`)** of the top attacker's damage.
- **Betrayal Auto-Ban (`FUN_00474450` → `FUN_004ce580`):**
  - `sv_tk_ban` (`DAT_0059a428`): default **`4`** betrayals. Reaching `betrayal_count >= sv_tk_ban` bans the attacker's CD-key and disconnects with Channel 0 rejection code **`6` (`BANNED`)**.
  - `sv_tk_grace` (`DAT_005aa504`): default **`0x5a` = `90` ticks (`3.0 s`)** — ignores rapid multi-betrayals (e.g., single grenade) within 3 seconds (`player+0xe4 = -90`).
  - `sv_tk_cooldown` (`DAT_005aa508`): default **`0x2328` = `9000` ticks (`300.0 s`)** fallback when `sv_tk_grace == 0`.
- **Team Switch (`0x1a`, `FUN_0046ae90`):**
  - Valid only in active team games (`DAT_005f5554 != 0 && DAT_005f54ac != 0`).
  - Verifies slot ownership (`slot_machine == sender_machine`).
  - When `force_even_teams` (`DAT_005f54ec`) is enabled, `FUN_0046ae10` blocks switching to a team with strictly more players unless the target team is trailing in score by `> 20%` (`target_score_deficit > other_score * 0.2f`).
  - On accepted switch, kills the player's current biped as a suicide (`FUN_0045ec60` → `FUN_00470870(0)`), updates team assignment, and broadcasts bitstream message **`0x1a`** reliably (priority `3`).

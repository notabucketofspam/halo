# Health, Shield Vitality, Damage Application, Death & Respawn

**Status:** Research & Documentation Pass (Verified via `ghidra-mcp` on `haloceded.exe` build 1.0.10 and `maps/bloodgulch.map`)  
**Scope:** `cyborg_mp` `coll` vitality constants, runtime object health/shield struct offsets, `FUN_00510510` → `FUN_004db080` (`apply_damage`) with `FUN_004dc2c0` (shield) and `FUN_004dbd40` (body), `matg` `falling_damage` / `distance_damage` `jpt!` tags, death state transitions (`FUN_004da4c0` / `FUN_004da5b0` / `FUN_004e0200` / `FUN_004e02d0`), respawn timer & spawn-point selection, and network synchronization summary.  
**Note:** Verified reference specification; implemented in `server/` (Phases 7A–7B). See [HALO_CE_PHYSICS_SPEC.md](HALO_CE_PHYSICS_SPEC.md) §6.

---

## 1. Function Mapping (`haloceded.exe`)

| `haloceded.exe` | Role |
| --- | --- |
| `FUN_00510510` | Fall damage entry point called from `FUN_0050eff0` after `FUN_00510ff0` returns impact speed `local_588`. |
| `FUN_004db080` | `apply_damage(damage_data*, object_handle, region_idx, node_idx, material_idx, ...)` — computes scaled `jpt!` damage, dispatches shield and body damage, triggers death/destruction. |
| `FUN_004dc2c0` | Shield damage handler — absorbs damage into `obj+0xe4` (`shield_vitality`), computes overflow into body damage (`local_10`), resets stun/recharge timer (`obj+0xfc`, `obj+0x104`), triggers depletion (`FUN_004da5b0`). |
| `FUN_004dbd40` | Body/health damage handler — subtracts damage from `obj+0xe0` (`body_vitality`), clamps to `0` when invulnerable, triggers death (`FUN_004da4c0`) when `health < 0`. |
| `FUN_004da4c0` | Unit death state transition — sets `obj+0x106 |= 4`, spawns `coll+0xb4` effect, marks vehicle occupants (`obj+0x106 |= 0x20`), calls `FUN_004da5b0()`. |
| `FUN_004da5b0` | Shield depletion handler — sets `obj+0x106 |= 8`, zeroes `obj+0xe8` (`recent_shield_damage_intensity`), spawns `coll+0x1a4` effect. |
| `FUN_004dc790` | Post-damage effects & notifications — applies damage impulse, calls `FUN_00519430` for biped/vehicle units (`(1 << obj_type) & 3 != 0`). |
| `FUN_004e0200` | Object destruction — recursively destroys children (`+0x118`), sets datum table flags (`+0x02 |= 8`, `obj+0x10 |= 1`). |
| `FUN_004e02d0` | Object deletion network notification — emits deletion event (`FUN_004d93e0` / `FUN_004cc440`). |

---

## 2. Health & Shield Vitality (`coll` Tag & Runtime Offsets)

### 2.1 `cyborg_mp` `coll` Tag (`maps/bloodgulch.map`, index `181`, datum `0xe22900b5`)

Referenced by `bipd+0x70` (`cyborg_mp`, index `147`). Tag data pointer `0x40611930`, file offset `0x00a232a4`.

| Tag Offset | Raw Hex (IEEE-754 f32) | Value | Field |
| --- | --- | --- | --- |
| `coll+0x04` | `0x00000001` | `1` | Flags |
| `coll+0x08` | `0x42960000` | `75.0` | `maximum_body_vitality` (health) |
| `coll+0x0cc` | `0x42960000` | `75.0` | `maximum_shield_vitality` (shields) |
| `coll+0x0d0` | `0x00160000` | enum | `shield_material_type` |
| `coll+0x10c` | `0x40c00000` | `6.0` | `shield_recharge_delay` (seconds = `180` ticks at 30 Hz) |
| `coll+0x110` | `0x40800000` | `4.0` | `shield_recharge_time` (seconds = `120` ticks at 30 Hz; `1/120` per tick) |

### 2.2 Runtime Object Struct Offsets (`DAT_006c69d0`, `haloce.exe`: `DAT_007fb710`)

| Offset | Type | Field | Notes |
| --- | --- | --- | --- |
| `obj+0xd8` | `float` | `maximum_body_vitality` | Initialized from `coll+0x08` (`75.0f` for `cyborg_mp`). |
| `obj+0xdc` | `float` | `maximum_shield_vitality` | Initialized from `coll+0xcc` (`75.0f` for `cyborg_mp`). |
| `obj+0xe0` | `float` | `body_vitality` | **Normalized** health (`1.0f` = full, `<= 0.0f` = dead). |
| `obj+0xe4` | `float` | `shield_vitality` | **Normalized** shield (`1.0f` = full, `> 1.0f` = overshield, `0.0f` = depleted). |
| `obj+0xe8` | `float` | `shield_damage_intensity` | Clamped to `1.0f` on shield hit; zeroed in `FUN_004da5b0` on depletion. |
| `obj+0xec` | `float` | `body_damage_intensity` | Clamped to `1.0f` on body hit. |
| `obj+0xf4` | `float` | `recent_shield_damage` | Accumulated normalized shield damage (clamped to `1.0f`). |
| `obj+0xf8` | `float` | `recent_body_damage` | Accumulated normalized body damage (clamped to `1.0f`). |
| `obj+0xfc` | `int32` | `ticks_since_shield_damage` | Reset to `0` on shield hit (`FUN_004dc2c0`). |
| `obj+0x100` | `int32` | `ticks_since_body_damage` | Reset to `0` on body hit (`FUN_004dbd40`). |
| `obj+0x104` | `int16` | `shield_recharge_delay_ticks` | Reset on damage (`>= coll+0x108` threshold) or shield depletion. |
| `obj+0x106` | `uint16` | `damage_flags` | Bit `0` (`0x01`): health below threshold; Bit `1` (`0x02`): shield below threshold; Bit `2` (`0x04`): **dead**; Bit `3` (`0x08`): shield depleted; Bit `4` (`0x10`): shield absorbs all body damage; Bit `11` (`0x0800`): invulnerable shields. |
| `obj+0x107` | `uint8` | `damage_flags_hi` | Bit `3` (`0x08`): cannot die / god mode. |

### 2.3 Shield Recharge Formula (30 Hz)

- On any shield hit (with damage `>= coll+0x108`) or when `shield_vitality == 0.0f`, the recharge delay timer (`obj+0x104`) is reset to `shield_recharge_delay * 30` (`6.0 * 30 = 180` ticks for `cyborg_mp`).
- Once `obj+0x104` counts down to `0`, shields recharge linearly at `1.0 / (shield_recharge_time * 30)` = `1.0 / 120.0` (`0.008333334f`) normalized units per tick (`0.625` raw shield points per tick for `75.0` max shields).

---

## 3. Damage Application (`FUN_00510510` → `FUN_004db080`) & `jpt!` Tags

### 3.1 `matg+0x188` `falling_damage` `jpt!` Tags (`maps/bloodgulch.map`)

`matg` (index `1583`, file offset `0x00c59b0c`) → `falling_damage` reflexive at `matg+0x188` (`count = 1`, `ptr = 0x408490b8`, file offset `0x00c5aa2c`).

| Tag Reference | `jpt!` Index | Datum | Name | File Offset | `lower_bound` (`+0x1d0`) | `upper_min` (`+0x1d4`) | `upper_max` (`+0x1d8`) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `fd+0x1c` (`ref+0x10`) | `1883` | `0xe8d1075b` | `globals\falling` | `0x00cb9de8` | `10.0` (`0x41200000`) | `155.0` (`0x431b0000`) | `155.0` (`0x431b0000`) |
| `fd+0x38` (`ref+0x2c`) | `1884` | `0xe8d2075c` | `globals\distance` | `0x00cba088` | `105.0` (`0x42d20000`) | `105.0` (`0x42d20000`) | `105.0` (`0x42d20000`) |

Both tags have `jpt!+0x1c4 = 0x00010000` (not `bypasses_shields` `0x200`) and `+0x200..0x208 = 1.0f` (`0x3f800000`).

### 3.2 `FUN_00510510` → `FUN_004db080` Pseudocode

```c
// 1. Fall damage scale (from Pass 05, FUN_00510510)
if (impact_speed > 0.1462569f) { // fd+0x90
    float scale = clamp((impact_speed - 0.1462569f) / (0.2068385f - 0.1462569f), 0.0f, 1.0f);
    apply_damage(fd->falling_damage_tag, obj_handle, scale); // globals\falling
} else if (obj->vz < -0.3430028f) { // fd+0x8c
    apply_damage(fd->distance_damage_tag, obj_handle, 1.0f); // globals\distance
}

// 2. Interpolated raw damage (FUN_004db080)
float upper = lerp(jpt.upper_min, jpt.upper_max, rand01());
float damage = ((1.0f - scale) * jpt.lower_bound + upper * scale) * multiplier;
// For globals\falling: damage = 10.0f + 145.0f * scale (10..155 raw; 155 > 75+75 = lethal!)

// 3. Shield absorption first (FUN_004dc2c0)
float overflow = damage;
if (obj->shield_vitality > 0.0f && !(jpt.flags & 0x200 /* bypasses_shields */)) {
    float shield_norm_dmg = damage / obj->maximum_shield_vitality;
    if (shield_norm_dmg >= obj->shield_vitality) {
        overflow = damage - obj->shield_vitality * obj->maximum_shield_vitality;
        obj->shield_vitality = 0.0f;
        obj->damage_flags |= 0x08; // shield depleted (FUN_004da5b0)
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

Because `globals\falling` does **not** set `bypasses_shields`, fall damage hits shields first and only spills overflow into health. At `scale = 1.0`, `damage = 155.0 > 75.0 + 75.0 = 150.0`, which is lethal even with full shields and health.

---

## 4. Death, Respawn Timer & Spawn-Point Selection

- **Death state (`FUN_004da4c0`):** Sets `obj+0x106 |= 4` (dead) and `obj+0x106 |= 8` (shield depleted), zeroes `obj+0xe8`, spawns `coll+0xb4` (death) and `coll+0x1a4` (shield depleted) effects.
- **Object deletion (`FUN_004e0200` / `FUN_004e02d0`):** Recursively marks attached objects deleted, sets datum table flag `+0x02 |= 8`, and sets `obj+0x10 |= 1`.
- **Player struct (`DAT_006e1460`, stride `0x200`):** `player+0x34` holds `unit_handle` (`0xffffffff` while dead/unspawned). Respawn delay ticks count down on the server (default multiplayer respawn is typically `3s` = `90` ticks / `5s` = `150` ticks depending on gametype variant, plus suicide penalty).
- **Spawn-point selection (`scnr+0x354` `player_starting_locations`):** Filters by gametype (`type0..type3`) and `teamIndex`, avoids occupied spawn locations (sphere/capsule check against live bipeds/vehicles), and weights distance to enemies/allies.
- **State reset on respawn:** Resets position, yaw, velocity `(0, 0, 0)`, `airborne = false`, `crouchScale = 0`, `jumpTimer = 0`, `landingType = -1`, `lastTeleportFlag = -1`, `body_vitality = 1.0f`, `shield_vitality = 1.0f`, `damage_flags = 0`.

---

## 5. Network Synchronization (`haloceded.exe` ↔ `haloce.exe`)

Summary against [HALO_CE_NETWORK_SPEC.md](../network/HALO_CE_NETWORK_SPEC.md):

| Event | Wire Message | Direction | Notes |
| --- | --- | --- | --- |
| Damage / hit event | `0x0b` (`209`b) | S → C | Already listed in master table (`HALO_CE_NETWORK_SPEC.md` §5.1). |
| Health / shield / unit state | `0x0c` (`160`b, 12 fields) | S → C | Unit/biped health, shield & state update. |
| Object deletion | `0x00` (`9`b) | S → C | Emitted via `FUN_004e02d0` when destroyed/removed. |
| Kill / death / betrayal HUD event | `0x18` (`69`b, unicast) | S → C | Multiplayer kill/death/betrayal/suicide feed. |
| Respawn: biped creation | `0x1d` (17 fields) | S → C | Creates the new biped unit object. |
| Respawn: bind to player | `0x08` (12 fields) | S → C | Binds new `unit_handle` (`0x1d`) to `player+0x34` & weapon. |
| Scoreboard / stats | `0x15` (`289`b + `5`b) | S → C | Updates kills/deaths/assists/suicides. |

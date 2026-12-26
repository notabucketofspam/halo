# Weapons, Projectiles, Melee & Grenades Specification

**Status:** Research & Documentation Pass (Verified via `ghidra-mcp` on `haloceded.exe` build 1.0.10 and `maps/bloodgulch.map`)  
**Scope:** `weap` and `proj` tag layouts with raw IEEE-754 hex tables from `maps/bloodgulch.map`, runtime object type vtables and struct offsets, `0x0d` control flag transitions, 30 Hz projectile ballistics and swept hit detection (including headshots and `jpt!` flags), melee attacks and back-smack assassinations, grenade throwing/bouncing/sticking/fuse timers, and combat network synchronization (`0x03`, `0x0a`, `0x0b`, `0x1f`, `0x20`).  
**Note:** Documentation only — `server/` code has not been modified.

> **Companion Specs:**  
> - [HALO_CE_PHYSICS_SPEC.md](HALO_CE_PHYSICS_SPEC.md) — 30 Hz biped simulation tick order, runtime unit offsets, and `sbsp`/`coll` collision geometry.  
> - [10_health_damage_and_respawn.md](10_health_damage_and_respawn.md) — `FUN_004db080` (`apply_damage`), `FUN_004dc2c0` (shield), `FUN_004dbd40` (body), and `0x0b`/`0x0c`/`0x18` sync.  
> - [HALO_CE_NETWORK_SPEC.md](../network/HALO_CE_NETWORK_SPEC.md) — GT2 framing, `0x0d` `control_flags`, and master message table.

---

## 1. Object Type Vtables & Key Functions (`haloceded.exe`)

| Object Type | FourCC (LE) | Vtable Address (`haloceded.exe`) | Role |
| --- | --- | --- | --- |
| `'bipd'` | `64706962` (`"dpib"`) | `0x005ac580` | Biped / player unit object type. |
| `'vehi'` | `69686576` (`"ihev"`) | `0x005ac648` | Vehicle unit object type. |
| `'item'` | `6d657469` (`"meti"`) | `0x005ac710` | Base item object type (parent of `weap` / `eqip`). |
| `'weap'` | `70616577` (`"paew"`) | `0x005ac790` | Weapon object type (magazine, heat, age, triggers). |
| `'eqip'` | `70697165` (`"piqe"`) | `0x005ac870` | Equipment / powerup / grenade pickup object type. |

### 1.1 Key Damage & Weapon-Update References

| `haloceded.exe` | Role |
| --- | --- |
| `FUN_004db080` | `apply_damage(damage_data*, object_handle, region_idx, node_idx, material_idx, ...)` — applies `jpt!` damage, region multipliers, headshot checks, and dispatches shield (`FUN_004dc2c0`) / body (`FUN_004dbd40`). |
| `FUN_004dc2c0` | Shield damage handler — absorbs damage into `obj+0xe4`, computes overflow into body damage, resets stun/recharge timer (`obj+0xfc`, `obj+0x104`), triggers depletion (`FUN_004da5b0`). |
| `FUN_004dbd40` | Body/health damage handler — subtracts damage from `obj+0xe0`, triggers death (`FUN_004da4c0`) when `health < 0`. |
| `FUN_004da4c0` | Unit death state transition (`obj+0x106 |= 4`). |
| `FUN_004e02d0` | Object deletion network notification (`0x00`). |

---

## 2. `bloodgulch.map` Tag Offsets & IEEE-754 Hex Tables

Tag index base is read from `buf.readUInt32LE(0x10)` (`indexOffset`), `baseAddr = tagArrayVa - 0x28`, `ptrToOff(p) = p - baseAddr + indexOffset`.

### 2.1 Core `weap` Tags

| Weapon | Tag Index | Datum | File Offset | `magazines` (`+0x4f0`) | `triggers` (`+0x4fc`) |
| --- | --- | --- | --- | --- | --- |
| Pistol | `473` | `0xe34d01d9` | `0x00a69a4c` | `count=1`, `0x406587f0` | `count=1`, `0x4065887c` |
| Assault Rifle | `234` | `0xe25e00ea` | `0x00a2ea44` | `count=1`, `0x4061dc98` | `count=1`, `0x4061dd24` |
| Sniper Rifle | `1254` | `0xe65a04e6` | `0x00bb2f90` | `count=1`, `0x407a1eac` | `count=1`, `0x407a1f38` |
| Shotgun | `1045` | `0xe5890415` | `0x00b3d350` | `count=1`, `0x4072c3d4` | `count=1`, `0x4072c460` |
| Rocket Launcher | `1223` | `0xe63b04c7` | `0x00b8f9f4` | `count=1`, `0x4077e7b0` | `count=1`, `0x4077e83c` |
| Plasma Rifle | `1132` | `0xe5e0046c` | `0x00b64bc8` | `count=1`, `0x40753e88` | `count=1`, `0x40753ef8` |
| Plasma Pistol | `1490` | `0xe74605d2` | `0x00c239e0` | `count=1`, `0x40812cd4` | `count=2`, `0x40812d44` |

#### `weap` Magazine Reflexive (`+0x4f0`) & Trigger Reflexive (`+0x4fc`, stride `0x114`)

| Weapon | Mag Init / Max / Size | `chamber_time` (`+0x14`) | `rps` min..max (`+0x04..+0x08`) | `min_err` (`+0x7c`) | `err` lo (`+0x80`) | `proj` Reference (`+0x94`) |
| --- | --- | --- | --- | --- | --- | --- |
| Pistol | `60` / `120` / `12` | `2.17` (`0x400ae148`) | `3.5` (`0x40600000`) .. `3.5` (`0x40600000`) | `0.00349066` (`0x3b64c388`) | `0.0349066` (`0x3d0efa35`) | `0xe3750201` (`weapons\pistol\bullet`) |
| Assault Rifle | `240` / `600` / `60` | `3.4` (`0x4059999a`) | `15.0` (`0x41700000`) .. `15.0` (`0x41700000`) | `0.0349066` (`0x3d0efa35`) | `0.113446` (`0x3de85696`) | `0xe29f012b` (`weapons\assault rifle\bullet`) |
| Sniper Rifle | `12` / `24` / `4` | `0.0` (`0x00000000`) | `2.0` (`0x40000000`) .. `2.0` (`0x40000000`) | `0.00872665` (`0x3c0efa35`) | `0.00872665` (`0x3c0efa35`) | `0xe6870513` (`weapons\sniper rifle\sniper bullet`) |
| Shotgun | `24` / `60` / `12` | `0.4` (`0x3ecccccd`) | `1.0` (`0x3f800000`) .. `1.0` (`0x3f800000`) | `0.174533` (`0x3e32b8c2`) | `0.174533` (`0x3e32b8c2`) | `0xe5b40440` (`weapons\shotgun\pellet`) |
| Rocket Launcher | `4` / `8` / `2` | `5.0` (`0x40a00000`) | `0.5` (`0x3f000000`) .. `0.5` (`0x3f000000`) | `0.0` (`0x00000000`) | `0.0` (`0x00000000`) | `0xe51903a5` (`weapons\rocket launcher\rocket`) |
| Plasma Rifle | `0` / `0` / `0` *(battery)* | `0.0` (`0x00000000`) | `7.0` (`0x40e00000`) .. `10.0` (`0x41200000`) | `0.00872665` (`0x3c0efa35`) | `0.0872665` (`0x3db2b8c2`) | `0xe602048e` (`weapons\plasma rifle\bolt`) |
| Plasma Pistol (`trg[0]`) | `0` / `0` / `0` *(battery)* | `0.0` (`0x00000000`) | `0.0` (`0x00000000`) | `0.0` (`0x00000000`) | `0.0` (`0x00000000`) | `0xe76605f2` (`weapons\plasma pistol\bolt`) |
| Plasma Pistol (`trg[1]`) | *(charged)* | — | `0.0` (`0x00000000`) | `0.0` (`0x00000000`) | `0.0` (`0x00000000`) | `0xe77c0608` (`weapons\plasma rifle\charged bolt`) |

### 2.2 Core `proj` Tags (`maps/bloodgulch.map`)

> **Per-Tick Units:** Halo CE's compiled `.map` cache stores projectile `initial_velocity` (`proj+0x1e4`) and `final_velocity` (`proj+0x1e8`) **already converted to world units per tick** (wu/s ÷ 30).

| Projectile | Tag Index | Datum | File Offset | `flags` (`+0x17c`) | `air_gravity_scale` (`+0x1e0`) | `initial_velocity` (`+0x1e4`, wu/tick) | `final_velocity` (`+0x1e8`, wu/tick) | `mat_resp` count (`+0x240`) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Pistol bullet | `513` | `0xe3750201` | `0x00a8fe80` | `0x00000000` | `10.0` (`0x41200000`) | `10.0` (`0x41200001`) | `10.0` (`0x41200001`) | `33` |
| AR bullet | `299` | `0xe29f012b` | `0x00a51da0` | `0x00000000` | `5.0` (`0x40a00000`) | `10.8` (`0x412ccccd`) | `10.8` (`0x412ccccd`) | `33` |
| Sniper bullet | `1299` | `0xe6870513` | `0x00bd35d0` | `0x00000000` | `10.0` (`0x41200000`) | `33.3333` (`0x42055556`) | `33.3333` (`0x42055556`) | `33` |
| Shotgun pellet | `1088` | `0xe5b40440` | `0x00b51ae4` | `0x00000000` | `1.0` (`0x3f800000`) | `4.66667` (`0x40955556`) | `3.33333` (`0x40555556`) | `33` |
| Rocket | `933` | `0xe51903a5` | `0x00b1b994` | `0x00000000` | `10.0` (`0x41200000`) | `0.4` (`0x3eccccce`) | `0.333333` (`0x3eaaaaab`) | `33` |
| Plasma Rifle bolt | `1166` | `0xe602048e` | `0x00b844c8` | `0x00000000` | `50.0` (`0x42480000`) | `1.66667` (`0x3fd55556`) | `0.833333` (`0x3f555556`) | `33` |
| Plasma Pistol bolt | `1522` | `0xe76605f2` | `0x00c43bb8` | `0x00000000` | `0.0` (`0x00000000`) | `0.833333` (`0x3f555556`) | `0.5` (`0x3f000000`) | `33` |
| Plasma Pistol charged | `1544` | `0xe77c0608` | `0x00c4d084` | `0x00000001` | `0.0` (`0x00000000`) | `0.5` (`0x3f000000`) | `0.333333` (`0x3eaaaaab`) | `33` |
| Frag grenade | `1590` | `0xe7aa0636` | `0x00c622a4` | `0x00000002` | `10.0` (`0x41200000`) | `0.0` (`0x00000000`) | `0.0` (`0x00000000`) | `33` |
| Plasma grenade | `1603` | `0xe7b70643` | `0x00c656e0` | `0x00000006` | `10.0` (`0x41200000`) | `0.0` (`0x00000000`) | `0.0` (`0x00000000`) | `33` |

---

## 3. Weapon Inventory, Firing, Reload & `0x0d` Control Flags

### 3.1 `0x0d` Control Flag Triggers

From [HALO_CE_NETWORK_SPEC.md](../network/HALO_CE_NETWORK_SPEC.md) §4.2, the 10-bit wire `control_flags` mask drives combat state transitions:

| Bit | Mask | Flag | Action / Transition |
| --- | --- | --- | --- |
| `6` | `0x0040` | `action` | Pick up / swap weapon on ground. |
| `7` | `0x0080` | `melee` | Trigger melee lunge/attack on active weapon. |
| `10` | `0x0400` | `reload` | Begin reload cycle if `rounds_loaded < mag_size` and reserve ammo `> 0`. |
| `11` | `0x0800` | `primary_trigger` | Fire active trigger (or charge Plasma Pistol). |
| `12` | `0x1000` | `secondary_trigger` | Throw active grenade (`frag` or `plasma`). |
| `13` | `0x2000` | `grenade` | Alternate/secondary grenade trigger. |
| `14` | `0x4000` | `exchange_weapon` | Cycle to next held weapon slot. |

### 3.2 Runtime Unit & Weapon State Model

- **Unit inventory:** Up to 4 weapon slots (`primary`/`secondary` active in standard MP), active weapon index (`0..3` or `NONE`), grenade counts (`frag` 3-bit, `plasma` 3-bit, packed in 6-bit `grenade_counts`), active grenade index (`0` = frag, `1` = plasma).
- **Weapon object (`'weap'`):** Tracks `rounds_in_magazine`, `rounds_reserve`, `age` (battery fraction `0.0..1.0` for plasma weapons), `heat` (`0.0..1.0`, overheats at `1.0`), `reload_timer`, and `fire_cooldown` (`30.0 / rps` ticks).

---

## 4. Projectile Ballistics, Hit Detection & Headshots

Halo CE bullets are **fast-moving swept projectiles**, not instant hitscan:

- A Pistol bullet travels `10.0 wu/tick` (`300 wu/s`) and a Sniper bullet travels `33.3333 wu/tick` (`1000 wu/s`).
- Per-tick integration:

```c
// 30 Hz projectile step pseudocode
float3 prev_pos = proj.pos;
proj.vel.z -= GRAVITY_PER_TICK_SQ * proj.air_gravity_scale;
float3 disp = proj.vel;

// Swept segment test against sbsp, scen coll, and dynamic bipd/vehi capsules
RayHit hit = sweep_segment(prev_pos, prev_pos + disp, ignore_owner_first_tick);
if (hit.hit) {
    if (hit.is_unit) {
        bool is_head = (hit.region_name == "head");
        apply_damage(proj.impact_jpt, hit.object_handle, hit.region_idx, is_head);
    }
    handle_material_response(proj, hit); // bounce, stick (plasma grenade), or detonate
} else {
    proj.pos = prev_pos + disp;
    proj.vel = decelerate_toward_final_velocity(proj.vel, proj.final_velocity);
}
```

### 4.1 Headshots & Damage Application (`FUN_004db080`)

- Each `coll` model divides hit geometry into named regions (e.g., `head` vs. `body`/`arms`/`legs`).
- A `jpt!` damage tag enables headshots via the `can_cause_headshots` flag.
- When `is_head && jpt.can_cause_headshots` and shields are depleted (or weapon damage overflows/bypasses shields), the engine applies the lethal headshot multiplier / instant kill (e.g., unshielded Pistol headshot or Sniper headshot).

---

## 5. Melee & Grenades

### 5.1 Melee Attack & Back-Smack

```c
// Melee attack pseudocode
float3 fwd = unit_forward_vector(attacker);
float3 eye = get_player_eye_position(attacker);
Hit hit = sweep_melee_capsule(eye, eye + fwd * MELEE_REACH, MELEE_RADIUS);
if (hit.is_unit) {
    float3 victim_fwd = unit_forward_vector(hit.victim);
    bool is_back_smack = (dot(fwd, victim_fwd) > BACK_SMACK_COS_THRESHOLD);
    if (is_back_smack) {
        apply_damage(melee_jpt, hit.victim, /* instant_kill = */ true);
    } else {
        apply_damage(melee_jpt, hit.victim, /* scale = */ 1.0f);
    }
}
```

### 5.2 Grenades (Frag & Plasma)

- **Throw:** Spawns a `proj` (`0xe7aa0636` for Frag, `0xe7b70643` for Plasma) from the player's eye/throw origin with base throw velocity plus inherited player velocity.
- **Frag Grenade (`flags = 0x00000002`):** Bounces off `sbsp`/`scen`/`vehi` using `material_responses`; fuse timer counts down after the first bounce, then detonates into `FUN_004db080` splash radius falloff.
- **Plasma Grenade (`flags = 0x00000006`):** Sticks to bipeds and vehicles on contact (follows the attached object's transform/position); fuse timer counts down after sticking or coming to rest, then detonates with high lethal splash damage.

---

## 6. Combat Network Synchronization

Mapped from [HALO_CE_NETWORK_SPEC.md](../network/HALO_CE_NETWORK_SPEC.md) §5.1 and [10_health_damage_and_respawn.md](10_health_damage_and_respawn.md) §5:

| Wire Message | Size / Fields | Direction | Combat Purpose |
| --- | --- | --- | --- |
| `0x00` | `9`b (`1` field) | S → C | Object deletion (detonated projectile/grenade, destroyed item). |
| `0x03` | `H_OBJ` (`26`b) + `5` fields | S → C | Headered weapon / item position & state update. |
| `0x06` | `3` fields | S → C | HUD item / pickup notification (unicast). |
| `0x0a` | `87`b (`6` fields) | S → C | Player / unit action event (weapon swap, pickup, use, grenade/melee). |
| `0x0b` | `209`b (`6` fields) | S → C | Damage / hit event (`FUN_004db080`). |
| `0x0c` | `160`b (`12` fields) | S → C | Unit / biped health, shield & state update. |
| `0x0d` | `H_0D` + `9` fields | C → S | Client input update (`control_flags`: fire, reload, melee, grenade, swap). |
| `0x18` | `69`b (`3` fields) | S → C | Multiplayer kill / death / betrayal / suicide HUD event. |
| `0x1b` | `19`b (`3` fields) | S → C | Unit active-weapon / boolean state update. |
| `0x1f` | `12` fields | S → C | Item / equipment creation (dropped grenades/powerups). |
| `0x20` | `16` fields | S → C | Weapon creation (map spawns, dropped weapons). |

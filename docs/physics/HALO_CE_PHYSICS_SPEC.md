# Halo CE Biped Movement, Physics & Collision Specification

**Status:** Clean-Room Reference Specification (Consolidated from verified server implementation, tests, and RE notes)  
**Target:** Halo: Combat Evolved PC Retail / Dedicated Server (`haloce.exe` / `haloceded.exe`, build 1.0.10 / `bloodgulch.map`)  
**Scope:** 30 Hz biped simulation tick order, `0x23` reconciliation loop, runtime globals and struct offsets, `matg`/`cyborg_mp` tag constants, per-tick movement/slope/jump/crouch rules, `sbsp` + `scnr`/`scen`/`coll` collision geometry, and known parity gaps.

> **Companion Specs (3-Pillar Architecture):**  
> - [HALO_CE_NETWORK_SPEC.md](../network/HALO_CE_NETWORK_SPEC.md) — GT2 transport, bitstream codecs (`0x0d`, `0x15`, `0x23`, `0x26`, `0x29`), and wire framing.  
> - [HALO_CE_GAMEPLAY_SPEC.md](../gameplay/HALO_CE_GAMEPLAY_SPEC.md) — Vitality, shields & damage, weapons/melee/grenades, pickups/powerups, spawning/despawn/respawn, gametypes, and match lifecycle.  
> **Primary Implementation & Tests:** [world.ts](../../server/src/game/world.ts), [bsp.ts](../../server/src/game/bsp.ts), [messages.ts](../../server/src/game/messages.ts), [phase3.test.ts](../../server/test/phase3.test.ts), [bsp.test.ts](../../server/test/bsp.test.ts).

---

## 1. Simulation Tick & Function Call Graph (`haloce.exe`)

### 1.1 30 Hz Tick Execution Order

Fixed simulation timestep: `30 Hz` (`~33.3 ms`; server timer `TICK_INTERVAL_MS = 33`).

```mermaid
flowchart TD
    subgraph Input["Input & Control Packing"]
        A["FUN_0045c0f0<br/>(tick / simulation step)"] --> B["FUN_00477130<br/>(local player update)"]
        B --> C["FUN_00566eb0<br/>(control packing -> 0x0d)"]
    end
    subgraph Gate["Network Movement Gate"]
        G["0x26 handler FUN_004dd160<br/>-> FUN_00476070 (advances DAT_00692ea0)"] -.-> D
    end
    subgraph Sim["Object / Biped Physics Update"]
        D["Object update<br/>(FUN_00476c30 gated by FUN_00475c90)"] --> E["FUN_00565a70 / FUN_0055c560<br/>(biped update wrapper)"]
        E --> F["FUN_00560490<br/>(throttle, crouch ramp, accel)"]
        F --> H["FUN_00562490<br/>(slope projection, gravity, integration)"]
        H --> I["FUN_0050a8c0<br/>(BSP contact collection)"]
        I --> J["FUN_0050a0c0<br/>(3D contact-plane slide)"]
        H --> K["FUN_00562150<br/>(jump timer & eligibility)"]
        K --> L["FUN_005621b0<br/>(jump takeoff impulse)"]
    end
```

- **Input Packing:** `FUN_0045c0f0` → `FUN_00477130` → `FUN_00566eb0` packs local player input into the action ring buffer and wire message `0x0d`.
- **Client Movement Gate:** Normal-tick local player movement (`FUN_00476c30` → `FUN_00566eb0`) is gated behind `FUN_00475c90`, which returns `0` while `DAT_00692ea0` remains `-1`. Only the `0x26` handler (`FUN_004dd160`) calls `FUN_00476070` to insert the update and advance `DAT_00692ea0` to `update_id` (see [17_server_updates_26_and_23.md](../network/17_server_updates_26_and_23.md)).
- **Biped Physics Pipeline:** Object update dispatches `FUN_00565a70` / `FUN_0055c560` → `FUN_00560490` (throttle unpacking, crouch ramp, desired speed/accel) → `FUN_00562490` (slope projection, velocity ramp, position integration, gravity, floor/wall/ceiling collision via `FUN_0050a8c0` + `FUN_0050a0c0`) → `FUN_00562150` (jump cooldown timer and held-jump check) → `FUN_005621b0` (jump takeoff velocity assignment).
- **Critical Ordering:** Gravity (`vz -= _DAT_005ad5bc`), 3D swept pill collision resolution (`FUN_004f08f0` + `FUN_004f00f0`), `local_614` subtraction, floor clamping, and uncrouch headroom checking (`outputFlags & 4`) in `FUN_00510ff0` / `FUN_00562490` run **before** `FUN_00510cb0` / `FUN_00562150` → `FUN_00510d10` / `FUN_005621b0`.

### 1.1.1 Verified `haloce.exe` ↔ `haloceded.exe` Function Mapping

| `haloce.exe` | `haloceded.exe` | Role |
| --- | --- | --- |
| `FUN_00560490` | `FUN_0050eff0` | Biped physics update: throttle/desired speed/accel using start-of-tick `crouchScale`, crouch ramp (`bipd+0x4cc`), airborne `local_614` crouch-shift offset, calls `FUN_00510ff0`, skips `FUN_00510cb0` when `outputFlags & 4` is set. |
| `FUN_00562490` | `FUN_00510ff0` | Slope tangent projection, velocity ramp, airborne gravity **before** sweep (`-_DAT_005ad5bc`), folds `local_614` into `sweepDisp.z`, calls `FUN_004f08f0`, subtracts `local_614` back out of `outVel.z`, floor/ground selection, and standing-height uncrouch headroom check (`outputFlags |= 4`). |
| `FUN_0050a8c0` | `FUN_004f08f0` | Swept 3D pill collision entry and contact-plane collection. Confirmed 1:1 parity with `haloce.exe` `FUN_0050a8c0` (no client-side scenery padding). |
| `FUN_0050a0c0` | `FUN_004f00f0` | Iterative 3D contact-plane slide solver: 1-plane slide `v - (v·n)n`, 2-plane crease projection along `cross(n0, n1)`, and 3-plane complete stop `(0, 0, 0)` only when no 1-plane slide or 2-plane crease satisfies all active halfspaces (concave corner). |
| `FUN_0055d7a0` | `FUN_0050c300` | Biped capsule bounds / lower- and upper-sphere construction (`r = 0.2`, lower sphere `z + 0.2`, upper sphere `z + 0.5` standing / `z + 0.3` crouched). See [01_haloce_collision_and_scenery_mapping.md](01_haloce_collision_and_scenery_mapping.md). |
| `FUN_0050a8c0` → `FUN_00509d50` → `FUN_00509ad0` → `FUN_00508720` + `FUN_00508b10` → `FUN_005076a0` | `FUN_004f08f0` → `FUN_004efd80` → `FUN_004efb00` → `FUN_004ee750` + `FUN_004eeb40` → `FUN_004ed6d0` | Verified scenery collision dispatch chain (exact 1:1 parity): object types `1, 6, 7, 8`; `0x34`-stride `real_matrix4x3` node transforms inverted via `FUN_004ceba0` / `FUN_004b7b20` and query sphere transformed via `FUN_004cf1e0` / `FUN_004b8160`; 3-pass contact test in `FUN_005076a0` / `FUN_004ed6d0` (vertices `FUN_00507370` / `FUN_004ed3a0`, edges `FUN_005073f0` / `FUN_004ed420`, surfaces `FUN_00507560` / `FUN_004ed590`). See [01_haloce_collision_and_scenery_mapping.md](01_haloce_collision_and_scenery_mapping.md). |
| `FUN_00562150` | `FUN_00510cb0` | Grounded jump cooldown timer (`obj+0x504`, capped at `0x7f`) and held-jump check (`> 5`). |
| `FUN_005621b0` | `FUN_00510d10` | Jump takeoff impulse along the object's `up` vector (`obj+0x80..88`, `(0, 0, 1)` for a biped — **not** the ground surface normal): if `dot(v, up) < jumpVel`, adds `(jumpVel - dot(v, up)) * up`. |

### 1.2 `0x23` Reconciliation Loop

`haloceded.exe` emits local player position message **`0x23`** once every **15 ticks** (`500 ms` = `2 Hz`, verified 38/38 in `captures/halo_move.pcap`). Each `0x23` carries `update_id = N - 1` and the authoritative position from tick `N - 1` (`prevUpdateId`, `prevPosition`).

1. **`FUN_004e8ca0`:** Receives `0x23` and validates `local_player_update_sequence_number` (5-bit mod-32 half-range sliding window; `delta` in `1..15` accepted, duplicates/out-of-window discarded).
2. **`FUN_004ea2c0` / `FUN_004ea260`:** Dispatches accepted authoritative snapshot for reconciliation (no position-error threshold — every accepted `0x23` reconciles).
3. **`FUN_004ea900`:** Looks up `starting_update` for the received `update_id`, restores predicted snapshot state, **overwrites position only** with the server's `0x23` `(x, y, z)`, and replays all queued unacknowledged client inputs forward through `FUN_00565a70` + `FUN_0055c560`.

---

## 2. Key Globals & Runtime Struct Offsets (`haloce.exe`)

### 2.1 Global Variables

| Address | Symbol / Role | Notes |
| --- | --- | --- |
| `DAT_006b47b0` | Network mode | Distinguishes client/host/local simulation paths. |
| `DAT_0068cd70` | `game_time_globals` | Active tick state / timing globals. |
| `DAT_00637be4` (`haloceded.exe`: `_DAT_005ad5bc`) | Gravity (`float`) | `0x3b69a5c8` = `0.0035651792f` wu/tick² (subtracted from `vz` each airborne tick **before** collision sweep). |
| `DAT_00692ea0` | Movement gate tick index | Starts at `-1`; advanced to `update_id` only by `0x26` handler `FUN_004dd160` → `FUN_00476070`. |
| `DAT_00815918` | `players_globals` | Offset `+0x11` is input inhibit flag. |
| `DAT_00815920` (`haloceded.exe`: `DAT_006e1460`) | `players` table | Datum array of runtime player structs (stride `0x200`). |
| `DAT_007fb710` (`haloceded.exe`: `DAT_006c69d0`) | `object_table` | Datum array of runtime object/unit/biped structs. See [07_tag_hex_and_runtime_globals_reference.md](07_tag_hex_and_runtime_globals_reference.md). |

#### Verified `haloceded.exe` Floating-Point Constants

| Address | Raw Hex (IEEE-754 f32) | Value | Role |
| --- | --- | --- | --- |
| `_DAT_005ad5bc` | `0x3b69a5c8` | `0.0035651792f` | Gravity per tick² subtracted from `vz` before sweep (`FUN_00510ff0`). |
| `DAT_0056b088` | `0x3c000000` | `1/128` (`0.0078125f`) | Ground-contact downward bias along ground normal (`FUN_00510ff0`). |
| `DAT_0056b1a0` | `0x40000000` | `2.0f` | Scalar constant in `haloceded.exe` `.rdata`. |
| literal in `FUN_0050eff0` | `0x3d088889` | `Math.fround(1 / 30)` (`0.033333335f`) | Fixed 30 Hz simulation timestep multiplier (`TICK_DT`). |

### 2.2 Player Struct Offsets (`DAT_00815920` entries)

| Offset | Type | Field / Role | Notes |
| --- | --- | --- | --- |
| `+0x02` | `int16` | `local_player_index` | Local player slot index. |
| `+0x34` | `uint32` | `unit_handle` | Datum handle to controlled biped/unit object. |
| `+0x6c` | `float` | Speed multiplier (`psVar5 + 0x36`) | Initialized to `0x3f800000` (`1.0f`) in `FUN_00476340`, `FUN_00476500`, `FUN_0045cdd0`. Written by `0x15` `field[16]` in `FUN_00469840` (sending `0.0f` zeroes horizontal velocity in `FUN_00560490`). Also written by `FUN_0046f010` (`1.0`/`1.25`/`0.75`), `FUN_00470ec0` (`1.0`/`1.1`/`1.2`), `FUN_00472000` (clamped `0.9..1.5`). |
| `+0x70` | `int16` | `last_teleport_flag` | Anti-loop teleporter flag index (cleared once player moves `> 1.0` wu from exit). |
| `+0x88` | `uint32` | `0x15` `field[14]` | `0xffffffff` = NONE (verified in `captures/halo_normal_join.pcap` frame 10). |
| `+0x8c` | `bool` | `0x15` `field[15]` | Copied from `0x15` stats struct `+0x20` by `FUN_00469840`. |
| `+0x120` | struct[] | Action ring buffer | Queued client input history used during `0x23` replay. |

### 2.3 Unit / Biped Runtime Struct Offsets (`DAT_007fb710` entries)

> **Note:** Runtime struct offsets below are distinct from `bipd` tag-definition offsets in [§3.2](#32-characterscyborg_mpcyborg_mp-bipd-tag-index-147). For example, runtime `obj+0x4cc` holds biped flags, whereas tag `bipd+0x4cc` holds the crouch transition rate (`1/6`).

| Offset | Type | Field / Role | Notes |
| --- | --- | --- | --- |
| `+0x10` | `uint32` | Object flags | Base object state flags. |
| `+0x5c..0x64` | `float[3]` | Position (`x, y, z`) | World position; overwritten directly by `0x23` reconciliation (`FUN_004ea900`). |
| `+0x68..0x70` | `float[3]` | Velocity (`vx, vy, vz`) | Translational velocity in world units/tick (`puVar1[0x1a..0x1c]`). |
| `+0x80..0x88` | `float[3]` | `up` vector | Object world-space up axis (`puVar1[0x20..0x22]`, `(0, 0, 1)` for a biped; used by `FUN_00510d10` for jump takeoff impulse — **not** the ground surface normal). |
| `+0x106` | `uint8/16` | Dead / disabled | Controls whether unit accepts simulation/movement updates. |
| `+0x1f2` | `offset` | Node matrix array | Object `real_matrix4x3` node matrix array offset (stride `0x34`). |
| `+0x204` | `uint32` | Unit flags | Includes unit bit `0x40`. |
| `+0x218` | `uint32` | Player handle | Back-reference datum handle to owning player slot. |
| `+0x278..0x284` | `float[3]` | Throttle | Unpacked movement throttle vector. |
| `+0x4cc` | `uint32` | Biped flags | Bit `0` (`0x01`) = airborne, bit `1` (`0x02`) = slipping, bit `2` (`0x04`), bit `3` (`0x08`), bit `4` (`0x10`) = copied from `bipd+0x2f4 & 0x20`. |
| `+0x4d0` | `int8` | `landing_timer` | Ticks elapsed since landing; reset to `0` in `FUN_00510ac0`, incremented in `FUN_00510bb0`. |
| `+0x4d1` | `int8` | `landing_duration` | Recovery duration in ticks (`FUN_00510ac0`); ends recovery when `+0x4d0 >= +0x4d1`. |
| `+0x504` | `int8/uint8` | `jumpTimer` | Grounded ticks since last jump takeoff (capped at `0x7f` = `127`). Incremented only while grounded in `FUN_00562150`; reset to `0` in `FUN_005621b0`. |
| `+0x508` | `int16` | `landing_type` (`puVar4[0x142]`) | `-1` = none, `0` = soft landing, `1` = hard landing (sets `param_1[0x12] = 1.0f` in `FUN_0050eff0`, zeroing desired horizontal speed). |
| `+0x50c` | `float` | `crouchScale` (`puVar4[0x143]`) | `0.0` = standing, `1.0` = fully crouched; stepped linearly by `bipd+0x4cc` (`1/6`) per tick. |
| `+0x514..0x520` | `float[3]` | Ground surface normal | Active walkable ground contact normal — distinct from `+0x80..0x88` `up`. |

---

## 3. Verified Tag Constants (`bloodgulch.map`)

### 3.1 `matg` (`globals\globals`, `player_information` reflexive `+0x170` → `+0x174`)

Consumed by `haloce.exe` `FUN_00560490` and mirrored in [world.ts](../../server/src/game/world.ts). Raw IEEE-754 hex and file offsets verified in [07_tag_hex_and_runtime_globals_reference.md](07_tag_hex_and_runtime_globals_reference.md):

| Reflexive Field | Raw Hex (`bloodgulch.map`) | Name | Value | Per-Tick Equivalent (`÷ 30`) |
| --- | --- | --- | --- | --- |
| `puVar16[0x0d]` | `0x40100000` | Run forward speed | `2.25` wu/s | `0.075` wu/tick |
| `puVar16[0x0e]` | `0x40000000` | Run backward speed | `2.0` wu/s | `0.06666667` wu/tick (`2.0 / 30`) |
| `puVar16[0x0f]` | `0x40000000` | Run sideways (strafe) speed | `2.0` wu/s | `0.06666667` wu/tick (`2.0 / 30`) |
| `puVar16[0x10]` | `0x3ea3d70a` | Run acceleration | `0.32` wu/s²-param | `0.01066667` wu/tick (`0.32 / 30`) |
| `puVar16[0x11]` | `0x3f666666` | Sneak (crouch) forward speed | `0.9` wu/s | `0.03` wu/tick (`0.4×` run forward) |
| `puVar16[0x12]` | `0x3f266666` | Sneak (crouch) backward speed | `0.65` wu/s | `0.02166667` wu/tick (`0.65 / 30`) |
| `puVar16[0x13]` | `0x3f19999a` | Sneak (crouch) sideways speed | `0.6` wu/s | `0.02` wu/tick (`0.6 / 30`) |
| `puVar16[0x14]` | `0x3e23d70a` | Sneak (crouch) acceleration | `0.16` wu/s²-param | `0.00533333` wu/tick (`0.16 / 30`) |
| `puVar16[0x15]` | `0x3d0f5c29` | Airborne acceleration | `0.035` wu/s²-param | `0.00116667` wu/tick (`0.035 / 30`) |

### 3.2 `characters\cyborg_mp\cyborg_mp` (`bipd`, tag index `147`)

| Tag Offset | Raw Hex (IEEE-754 f32) | Value | Meaning / Constant |
| --- | --- | --- | --- |
| `bipd+0x364` | `0x3fa00000` | `1.25` | Downhill max speed multiplier (`SLOPE_DOWN_SCALE`) |
| `bipd+0x370` | `0x3f266666` | `0.65` | Uphill min speed multiplier (`SLOPE_UP_SCALE`) |
| `bipd+0x3b4` | `0x3d8f5c29` | `0.07` | Jump upward velocity per tick (`JUMP_VELOCITY_PER_TICK`) |
| `bipd+0x3d4` | `0x3f19999a` | `0.6` | Soft landing max duration (seconds; `18.0` ticks at 30 Hz, `FUN_00510ac0`) |
| `bipd+0x3d8` | `0x3f800000` | `1.0` | Hard landing max duration (seconds; `30.0` ticks at 30 Hz, `FUN_00510ac0`) |
| `bipd+0x3dc` | `0x3fc00000` | `1.5` | `soft_landing_velocity` (wu/s; `0.05` wu/tick) |
| `bipd+0x3e0` | `0x40a00000` | `5.0` | `hard_landing_velocity` (wu/s; `0.16666667` wu/tick) |
| `bipd+0x3e4` | `0x41000000` | `8.0` | `maximum_fall_velocity` (wu/s; `0.26666667` wu/tick) |
| `bipd+0x400` | `0x3f1eb852` | `0.62` | `standing_camera_height` (wu) |
| `bipd+0x404` | `0x3eb33333` | `0.35` | `crouching_camera_height` (wu) |
| `bipd+0x408` | `0x3e4ccccd` | `0.2` | `crouch_transition_time` (seconds; `6` ticks at 30 Hz) |
| `bipd+0x424` | `0x3f333333` | `0.7` | Standing collision height (`STANDING_HEIGHT`) |
| `bipd+0x428` | `0x3f000000` | `0.5` | Crouched collision height (`CROUCH_HEIGHT`) |
| `bipd+0x42c` | `0x3e4ccccd` | `0.2` | Collision cylinder/pill radius (`DEFAULT_BIPED_RADIUS`) |
| `bipd+0x4cc` | `0x3e2aaaab` | `1/6` (`0.16666667f`) | Crouch transition step per tick (`CROUCH_TRANSITION_PER_TICK`, 6 ticks full) |
| `bipd+0x4d0` | `0x3f3504f3` | `0.70710677` (`cos 45°`) | Max walkable floor normal Z (`MAX_WALKABLE_NORMAL_Z`) |
| `bipd+0x4d4` | `0xbeaf1d43` | `-0.34202012` (`-sin 20°`) | Downhill slope scaling start (`SLOPE_DOWN_START`) |
| `bipd+0x4d8` | `0xbf3504f3` | `-0.70710677` (`-sin 45°`) | Downhill slope scaling max (`SLOPE_DOWN_MAX`) |
| `bipd+0x4dc` | `0x3eaf1d43` | `+0.34202012` (`+sin 20°`) | Uphill slope scaling start (`SLOPE_UP_START`) |
| `bipd+0x4e0` | `0x3f3504f3` | `+0.70710677` (`+sin 45°`) | Uphill slope scaling max (`SLOPE_UP_MAX`) |

### 3.3 Additional Physics & Server Parameters

| Constant | Value | Source / Notes |
| --- | --- | --- |
| `GRAVITY_PER_TICK_SQ` | `Math.fround(0.0035651792)` | `haloceded.exe` `_DAT_005ad5bc` / `haloce.exe` `DAT_00637be4` (`0x3b69a5c8`) |
| `TICK_DT` | `Math.fround(1 / 30)` (`0.033333335f`) | Fixed 30 Hz timestep factor used in `FUN_0050eff0` |
| `JUMP_COOLDOWN_TICKS` | `5` | `FUN_00562150` requires `jumpTimer > 5` (6-tick grounded cooldown) |
| `DEFAULT_STEP_UP_HEIGHT` | `0.25` | Legacy/fallback constant (no longer used in `stepPlayer`'s swept collision path) |
| `DEFAULT_MAX_STEP_UP` | `0.65` | Legacy/fallback constant (no longer used in `stepPlayer`'s swept collision path) |
| `DEFAULT_GROUND_EPSILON` | `0.03` | Legacy/fallback constant (no longer used in `stepPlayer`'s swept collision path) |
| `LOCAL_POS_UPDATE_INTERVAL_TICKS` | `15` | `500 ms` (`2 Hz`) `0x23` emission cadence (`captures/halo_move.pcap`) |
| `BLOODGULCH_SPAWN_POINTS` | 16 embedded (of 72) | Legacy/fallback constant (unit-test fallback when no `.map` is loaded; live maps load `scnr+0x354`) |

---

## 4. Per-Tick Biped Physics Rules & Order of Operations

Matches `WorldState.stepPlayer` in [world.ts](../../server/src/game/world.ts) and verified against `haloceded.exe` (`FUN_0050eff0` → `FUN_00510ff0` → `FUN_004f08f0`/`FUN_004f00f0` → `FUN_00510cb0`/`FUN_00510d10`) and `captures/halo_move.pcap`. All per-tick constants, `TICK_DT = Math.fround(1 / 30)`, `vx/vy/vz`, `position`, and `crouchScale` updates are wrapped with `Math.fround()` for IEEE-754 float32 parity.

1. **Start-of-Tick Snapshot (`FUN_0050eff0`):**
   - Store `prevPosition = position` (tick `N - 1`) and `onGroundBefore = !airborne`.
   - Snapshot `startCrouchScale = Math.fround(crouchScale)` and compute the sweep `pillHeight = STANDING_HEIGHT + (CROUCH_HEIGHT - STANDING_HEIGHT) * startCrouchScale` **before** ramping `crouchScale`.
2. **Digital Throttle Unpacking (`FUN_004d7b60`):**
   - 4-bit wire mask: bit 3 (`0x8`) forward, bit 2 (`0x4`) back, bit 1 (`0x2`) left, bit 0 (`0x1`) right.
   - `fwd = (+forward) - (-back)`, `strafe = (+left) - (-right)`.
   - Normalize `(fwd, strafe)` onto the unit circle if `hypot(fwd, strafe) >= 0.0001`; otherwise zero both. Diagonal inputs therefore have component magnitude `1/√2 ≈ 0.7071`.
3. **Desired Velocity & Yaw Basis (`FUN_0050eff0` + `FUN_00510ff0`):**
   - Using **start-of-tick** `c = startCrouchScale` (`invC = 1 - c`) and `TICK_DT = Math.fround(1 / 30)`:
     - `fwdMax = (fwd > 0) ? (0.9 * c + 2.25 * invC) : (0.65 * c + 2.0 * invC)`
     - `strafeMax = 0.6 * c + 2.0 * invC`
     - `localFwd = fwd * fwdMax * TICK_DT`, `localStrafe = strafe * strafeMax * TICK_DT`.
   - World-space horizontal basis: forward along `(cos yaw, sin yaw)`, left strafe along `(-sin yaw, cos yaw)`.
   - `horizVx = cosY * localFwd - sinY * localStrafe`, `horizVy = sinY * localFwd + cosY * localStrafe`.
   - Because forward (`2.25`) and strafe (`2.0`) scale independently after unit-circle normalization, diagonal `W+A` speed is strictly less than cardinal forward speed `0.075` wu/tick.
4. **Acceleration Ramp & Pre-Sweep Gravity (`FUN_00510ff0`):**
   - `maxAccel = onGroundBefore ? ((0.16 * TICK_DT) * c + (0.32 * TICK_DT) * invC) : (0.035 * TICK_DT)`.
   - **Grounded (`onGroundBefore && groundNz > 0.0001`):**
     - Project desired direction onto the ground tangent plane: `dirZ = -(dirX * groundNx + dirY * groundNy) / groundNz`, then normalize `(dirX, dirY, dirZ)` in 3D.
     - Compute asymmetric slope speed multiplier `computeSlopeSpeedScale(dirZ)`:
       - `dirZ <= -sin 45°` → `1.25`
       - `-sin 45° < dirZ < -sin 20°` → linear interpolation from `1.0` to `1.25`
       - `-sin 20° <= dirZ <= +sin 20°` → `1.0`
       - `+sin 20° < dirZ < +sin 45°` → linear interpolation from `1.0` to `0.65`
       - `dirZ >= +sin 45°` → `0.65`
     - `targetV = dir * (hypot(localFwd, localStrafe) * slopeScale)`.
     - Clamp 3D velocity delta `targetV - v` to magnitude `maxAccel`.
   - **Airborne:** Clamp 2D horizontal velocity delta `(horizVx - vx, horizVy - vy)` to `AIR_ACCEL_PER_TICK` (`0.035 * TICK_DT`), then apply `vz -= GRAVITY_PER_TICK_SQ` (`_DAT_005ad5bc` = `0.0035651792f`) **before** the collision sweep. There is **no** airborne terminal velocity, vertical air drag, or fall-speed clamp in `FUN_00510ff0`.
5. **Crouch Transition Ramp & `local_614` Offset (`FUN_0050eff0`):**
   - Step `crouchScale` linearly toward `1.0` (if `CONTROL_FLAG_CROUCH` held) or `0.0` (released) by `1/6` (`0x3e2aaaab`) per tick, snapping cleanly at the bounds (`6` ticks full transition).
   - Compute `deltaCrouch = crouchScale - startCrouchScale`.
   - Compute `local614 = (airborne && Math.abs(deltaCrouch) > 0.01) ? (STANDING_HEIGHT - CROUCH_HEIGHT) * deltaCrouch : 0`.
6. **Unified Analytical Swept Pill Collision, Velocity-vs-Displacement Separation & `local_614` Subtraction (`FUN_004ee4f0` + `FUN_004f00f0`):**
   - Form `sweepDisp = (vx, vy, vz + local614)`. When `onGroundBefore` is true, subtract `DAT_0056b088` (`0.0078125f` = `1/128`) along `n_ground` **before** calling `resolvePillCollisionSwept` (matching `haloceded.exe` `FUN_00510ff0` `0x00511681`). This presses the capsule into walkable floors/slopes on downhill ticks so it reliably maintains contact without `air=0 / air=1` oscillation, while naturally carrying `-0.0078125 * n_ground` into `outVel`/`outPos` if the biped walks off a ledge and hits nothing.
   - Run `resolvePillCollisionSwept(prevPos, sweepDisp, 0.2, pillHeight, dynamicObstacles)` (up to `16` analytical TOI iterations) using **start-of-tick** `pillHeight`, with velocity-vs-displacement separation matching `FUN_004ee4f0` + `FUN_004f00f0`:
     - Resolves closed-form sphere/capsule vs. vertex, edge, and convex polygon TOI across `ceilingGrid` (`nz < 0`), `wallGrid` (`nz >= 0`, `nz < cos 45°`), walkable `floorGrid` (`nz >= cos 45°`), and `DynamicCapsuleObstacle` entries (Minkowski-summed live non-self biped capsules).
     - Enforces up to 3 active planes with `dot(n, disp) < -0.0001f`, 1-plane slide `v - (v·n)n`, 2-plane crease projection along `cross(n0, n1)`, and 3-plane complete stop `(0, 0, 0)` only in genuine concave corners.
     - Propagates `surfaceFlags` (including `0x04` `climbable` and `0x01` `two_sided` orientations).
   - Subtract `local614` back out of persistent vertical velocity: `vz = outVel.z - local614`. When `resolvePillCollisionSwept` returns zero hits, `sweepDisp` carries directly into `vx, vy, vz + local614` so `-0.0078125 * n_ground` carries into ledge step-off naturally.
   - **Grounded contact selection (`FUN_00510ff0` `0x00511e65..0x005120a8`):**
     - No `stepUpHeight = 0.25` riser-ignore filter, no pre-sweep `clampedToWalkableFloor` raycast clamp, no post-sweep `sampleFloor` Z-clamping, no `sampleWalkableFloorSupport` ledge-edge hack, and no sloped-wall floor-clamp re-embedding push-out are used in `stepPlayer`.
     - **Walkable / climbable contact:** any contact with `n.z >= MAX_WALKABLE_NORMAL_Z` (`cos 45°`) or a climbable contact (`surfaceFlags & 0x04`, `pushDot <= 0.5`) sets `airborne = false`, updates `groundNx/Ny/Nz` from the contact normal, and retains the clipped tangent velocity (keeping `nextZ` from the 3D capsule sweep). Climbable vertical planes (`groundNz <= 0.0001`) dispatch the vertical-plane climbing branch in step 4.
     - **Zero-contact lift-off / ledge step-off:** when `resolvePillCollisionSwept` returns zero contacts, the biped transitions to `airborne = true` preserving post-sweep position and velocity (gravity `-_DAT_005ad5bc` resumes on the next tick).
   - *(Legacy `resolvePillCollision` and `sampleWalkableFloorSupport` remain in `bsp.ts` only as backward-compatible helpers for existing unit tests/callers.)*
7. **Uncrouch Headroom Check (`outputFlags & 4` in `FUN_00510ff0`):**
   - When `crouchScale !== 0` and crouch is released, call `hasStandingHeadroom(position, 0.2, STANDING_HEIGHT)` against all `nz < 0` ceiling/underside triangles.
   - If blocked: keep crouched (`crouchScale = startCrouchScale`), set `crouchBlocked = true`, and **skip** step 8 (jump timer & takeoff).
8. **Jump Timer & World-Up Takeoff (`FUN_00510cb0` → `FUN_00510d10`):**
   - Only when `!crouchBlocked && !airborne`: increment `jumpTimer` (`+0x504`), capped at `127` (`0x7f`).
   - If `CONTROL_FLAG_JUMP` is **held** (no rising-edge requirement — allows continuous bunny-hopping) **and** `jumpTimer > 5` (6th grounded tick):
     - `FUN_00510d10` reads the object's `up` vector `obj+0x80..88` (`puVar1[0x20..0x22]`, `(0, 0, 1)` for a biped — **not** the ground surface normal).
     - If `dot(v, up) < 0.07` (`bipd+0x3b4`), applies impulse `v += (0.07 - dot(v, up)) * up` (`if (vz < 0.07) vz = 0.07`), injecting zero horizontal velocity on ramps.
     - Set `airborne = true` and reset `jumpTimer = 0`.
   - **Discrete Jump Arc (`v0 = 0.07`, `g = 0.0035651792f`):**
     - Tick `T`: `z = floorZ`, `vz = 0.07`, `airborne = true`, `jumpTimer = 0`.
     - Tick `T + 1`: `vz = 0.07 - g = 0.0664348208f`, `z = floorZ + vz`.
     - Apex: tick `T + 19` (`sum_{k=1}^{19} (v0 - k·g) ≈ 0.652616` wu).
     - Landing: ticks `T + 38..41` on flat ground (grounded tick `1` sets `jumpTimer = 1`).
9. **Counters:** Increment `inputTickCounter` and advance 4-bit `remoteSeq`.

> **Validated Baseline (`captures/halo_move.pcap`):** Ground acceleration matches `haloceded.exe` over 9 ticks (`0.44867` vs `0.44838` wu) and steady-state forward speed (`0.075` wu/tick).

---

## 5. World Collision Geometry (`sbsp` + `scnr`/`scen`/`coll`) & Slide Response

Implemented in [bsp.ts](../../server/src/game/bsp.ts) (`SbspFloorSampler`).

### 5.1 `.map` Navigation & Tag Pointer Resolution

- Tag index header at file offset `buf.readUInt32LE(0x10)` (`indexOffset`):
  - `+0x00`: `tagArrayBase`, `+0x04`: `scenarioDatum`, `+0x0c`: `tagCount`.
  - `baseAddr = tagArrayBase - 0x28`; `tagPtrToOff(ptr) = ptr - baseAddr + indexOffset`.
- **`sbsp` collision BSP:** `scnr+0x5a4` (`structure_bsps` reflexive; entry `+0x00` = `sbspFileOff`, `+0x08` = `sbspMagic`, `sbspPtrToOff(ptr) = ptr - sbspMagic + sbspFileOff`) → header pointer at `sbspFileOff` → `collision_bsp` reflexive at `sbspHdr+0xb0`.
- **`collision_bsp` layout (8 reflexives × 12 bytes):**
  - Index `1`: planes (stride `16 B`: float32 `nx, ny, nz, d`).
  - Index `5`: surfaces (stride `12 B`: `rawPlane` with bit 31 = `flipped`, `firstEdge`, `+0x08` `surfaceFlags` uint8 bitmask: `0x01` `two_sided`, `0x02` `invisible`, `0x04` `climbable`, `0x08` `breakable`).
  - Index `6`: edges (stride `24 B`: `startVert, endVert, fwdEdge, revEdge, leftSurf, rightSurf`).
  - Index `7`: vertices (stride `16 B`: float32 `x, y, z`).
  - Surface loops walk up to 64 half-edges, reverse if `flipped`, and fan-triangulate from `loop[0]`.

### 5.2 `scnr` Scenery Placement → `scen` → `coll` Transforms

- `scnr+0x210`: scenery placements reflexive (stride `0x48`):
  - `+0x00`: `int16 typeIdx`, `+0x04`: `uint16 notPlacedFlags` (skip if bit 0 set), `+0x06`: `uint16 desiredPerm`.
  - `+0x08..0x10`: translation `(tx, ty, tz)`.
  - `+0x14..0x1c`: Euler angles `(yaw, pitch, roll)`.
- `scnr+0x21c`: scenery palette reflexive (stride `0x30`, `+0x0c` = `scenDatum`).
- `scen+0x70`: tag ID `"coll"`, `scen+0x7c`: `collDatum` (`model_collision_geometry`).
- `coll+0x28c`: nodes reflexive (stride `0x40`, `+0x34` = `bsps` count/ptr, BSP stride `0x60`; selects `desiredPerm < count ? desiredPerm : 0`).
- **`mod2` Default Node Transforms (matches `haloceded.exe` `FUN_004eeb40`):** `scen+0x28` tag ID `"mod2"`, `scen+0x34` `mod2Datum`, `mod2+0xb8` nodes reflexive (stride `0x9c`: `+0x24` `int16 parentIndex`, `+0x28..0x30` default translation, `+0x34..0x40` default rotation quaternion `(qx, qy, qz, qw)`). Node transforms are composed along the parent chain and multiplied onto the placement transform (`placement * nodeModelTransform`). On Blood Gulch, `boulder_crouch` has node 0 translation `(0, 0, +0.16186)` and `boulder_doublewide` has `(0, 0, +0.28688)`.
- **Transform Convention (verified in `haloceded.exe` `FUN_004df0b0` → `FUN_004b7d90` → `FUN_004b8160`):** `M * v + t` with `R = Rx(roll) * Ry(-pitch) * Rz(yaw)`. `FUN_004b7d90(yaw, pitch, roll)` writes `real_matrix4x3` with `forward = m[1..3]`, `left = m[4..6]`, `up = m[7..9]` (`FUN_004ba060` extracts `forward` and `up`). Surface normals are rotated by `R` and re-normalized.
- **Blood Gulch Verification (`phase3.test.ts`):** `scnr+0x210` contains `47` total placements: `19` with `coll` loaded and `28` decorative placements with no `coll` tag (`skipped_no_coll`). Verified against `boulder_large_grey[3]` at `(94.55, -97.67, 3.75)`, `boulder[0]` at `(37.93, -88.69, 0.09)`, and `tree_desert_whitebark[19]` underside at `(39.59, -96.76)`.

### 5.3 Surface Classification & Spatial Indexing

| Class | Normal Z Criterion | Stored Representation |
| --- | --- | --- |
| **Floor candidate** | `nz >= 0.25` | `FloorTri` with upward-oriented unit normal. **Walkable** if `nz >= 0.70710677` (`cos 45°`). |
| **Wall candidate** | `-0.5 < nz < 0.70710677` | `WallTri` with normalized horizontal normal `(hnx, hny)` and full 3D normal (legacy 2D API compatibility; `nz < 0` faces are skipped in `resolvePillCollision` in favor of `ceilingGrid`). |
| **Ceiling / Underside candidate** | `nz < 0` (`nz < -1e-4`) | `CeilingTri` with downward 3D normal (`nz < 0`); covers flat ceilings (`nz <= -0.95`), shallow undersides (`nz <= -0.5`), and steep sloped undersides (`-0.5 < nz < 0`). |

*(The band `0.25 <= nz < 0.70710677` is intentionally indexed as both a non-walkable floor sample and a wall face; the band `-0.5 < nz < 0` is indexed into `ceilingGrid` so it is always resolved in 3D.)*

- **Spatial Grid:** Floors (`floorGrid`), walls (`wallGrid`), and ceilings (`ceilingGrid`) are indexed in separate 2D XY uniform grids (`WALL_GRID_CELL_SIZE = 4.0`) with monotonic integer stamp deduplication (`floorSeenStamps` / `seenStamps` / `ceilSeenStamps`).

### 5.4 Biped Pill/Capsule Queries & 3D Slide Response

Biped collision volume: radius `r = 0.2` (`bipd+0x42c`), height `h = 0.7 * (1 - crouchScale) + 0.5 * crouchScale`.

- **Analytical Swept Capsule Resolution (`resolvePillCollisionSwept`, active path):**
  - Invoked every tick by `WorldState.stepPlayer` with start-of-tick `pillHeight`, `sweepDisp = (vx, vy, vz + local614)`, and live non-self `DynamicCapsuleObstacle` entries (matching `haloceded.exe` `FUN_004ee4f0` + `FUN_004f00f0`).
  - Represents the biped strictly as the 3D capsule segment `A = (x, y, z + r)` to `B = (x, y, z + pillHeight - r)` with `r = 0.2` (matching `haloceded.exe` `FUN_0050c300`: lower sphere at `z + 0.2`, upper sphere at `z + 0.5` standing / `z + 0.3` crouched).
  - Queries **`ceilingGrid` (`nz < 0`), `wallGrid` (`nz >= 0`, `nz < cos 45°`), walkable `floorGrid` (`nz >= cos 45°`), and `DynamicCapsuleObstacle` biped-vs-biped capsules** (`combinedRadius = r_self + r_other`, `combinedSegLen = segLen_self + segLen_other`, `surfaceFlags = 0`) using closed-form analytical sphere/capsule vs. vertex, edge, and convex polygon TOI (up to `16` iterations).
  - Separates velocity and displacement clipping with up to 3 active planes (`dot(n, disp) < -0.0001f`), near-parallel normal deduplication (`dot > 0.999`), 1-plane slide `v - (v·n)n`, 2-plane crease projection `dot(v, d) * d` (`d = normalize(cross(n_i, n_j))`), and 3-plane complete stop `(0, 0, 0)` only when no 1-plane slide or 2-plane crease satisfies all active halfspaces.
  - Propagates `surfaceFlags` on hits (including `0x04` `climbable` and `0x01` `two_sided`).
- **Standing Headroom Check (`hasStandingHeadroom`):**
  - Tests the standing pill (`[z + r, z + STANDING_HEIGHT - r]`) against all `nz < 0` triangles in `ceilingGrid` when crouched and crouch is released (`outputFlags & 4`).
- **Legacy Backward-Compatible Helpers (`resolvePillCollision` / `sampleFloor` / `sampleFloorFootprint` / `sampleWalkableFloorSupport` / `resolveWallCollision` / `resolveCeilingCollision`):**
  - Retained in [bsp.ts](../../server/src/game/bsp.ts) for backward compatibility with direct callers and legacy unit tests; no longer used in `WorldState.stepPlayer`'s swept collision path.

---

## 6. Vehicle 30 Hz Physics, Collision & Splatters

Consolidated from [11_vehicles_physics_and_sync.md](11_vehicles_physics_and_sync.md) and [14_match_lifecycle_and_remaining_constants.md](14_match_lifecycle_and_remaining_constants.md).

- **`vehi` / `phys` simulation (`FUN_00522e40` → `FUN_004f1180`):** Fixed `30 Hz` (`TICK_DT = 1/30`, `0x3d088889`). Object type vtable `'vehi'` at `0x005ac648` (`+0x34` = `FUN_00522e40`). Dispatches by `vehi+0x2f4`: `0` Tank (`FUN_00524ab0`), `1` Jeep (`FUN_00524c20`), `2` Boat (`FUN_00524d40`), `3` Plane (`FUN_00525050`), `4` Ghost (`FUN_00525420`), `5` Banshee (`FUN_00525e30`), `6` Turret (`FUN_004f1180`).
- **Mass-point & antigravity spring-damper integration:** Each `mass_point` (`phys+0x74`, stride `0x80`) computes world position and point velocity `v + cross(w, r)`. For `powered_mass_points` (`phys+0x68`, stride `0x80`) with `flags & 0x40` (Ghost/Banshee), raycasts down to `ag_height` and applies spring-damper force from `ag_strength` / `ag_damp_frac`; world contacts apply `ground_friction` / `ground_damp_frac`.
- **Flip angular impulse (`FUN_00522e40`):** `obj+0x4cc & 0x10` (active), `obj+0x4d1` (`flip_dir` `1..4`), `obj+0x4d2` (`flip_timer`, aborts after **`30` ticks** / `1.0 s`). Stops early once **`up.z >= 0.9f`** (`0x3f666666`). Applies `dir_sign = ±0.3f` (`0x3e99999a`) × `clamp(up.z * -2.0f, vehi+0x340, vehi+0x344)` along `forward` or `cross(up, forward)`.
- **Vehicle-environment collision (`FUN_00526e80`):** Reads `matg+0x188` `fd+0x48` (`globals\vehicle_hit_environment`, `0xe8d3075d`). Computes `dv = ||v_curr - v_prev||`; threshold **`dv > 0.02f`** (`0x3ca3d70a`), scale `clamp((dv - 0.02f) * 45.454544f, 0.0f, 1.0f)`.
- **Vehicle-vs-biped splatter physics (`FUN_004f24b0`):**
  - Pre-damage push impulse via `FUN_0050bfc0()`: `dir = normalize(normalize(biped - veh) + (0, 0, 0.8f))`, `spd = max(||v_veh||, 0.1f)`, `push = (dir * spd + v_veh) * 0.5f`.
  - **Anti-splatter cooldown:** Same vehicle (`biped+0x32c`) within **`90` ticks** (`3.0 s`) deals no damage.
  - **No-damage threshold:** If **both** `||v_veh|| <= 0.06666667f` (`2.0/30` wu/tick) **and** `||v_biped - v_veh||² <= 0.0011111111f` (`(1.0/30)²`), returns with no damage. Otherwise applies `globals\vehicle_collision` (`fd+0x68`, `1000.0f`).
  - **Attribution timer:** `obj+0x4d3` = `60` ticks (`2.0 s`, `FUN_0050eff0`).

---

## 7. Projectile & Grenade Ballistics

Consolidated from [12_weapons_projectiles_and_melee.md](12_weapons_projectiles_and_melee.md). See [HALO_CE_GAMEPLAY_SPEC.md](../gameplay/HALO_CE_GAMEPLAY_SPEC.md) §2 for weapon/damage/fuse tables.

- **Per-tick integration (`'proj'`, vtable `0x005aca30`, `FUN_004aa9f0`):** Compiled `.map` tags store `proj+0x1e4` (`initial_velocity`) and `proj+0x1e8` (`final_velocity`) already in **wu/tick** (`wu/s ÷ 30`). Each tick applies `vel.z -= GRAVITY_PER_TICK_SQ * proj.air_gravity_scale` (`proj+0x1e0`), sweeps the segment `[prev_pos, prev_pos + vel]` against `sbsp`, `scen` `coll`, and dynamic `bipd`/`vehi` capsules, and decelerates toward `final_velocity` when no hit occurs.
- **Plasma Pistol charged-bolt homing (`FUN_004aa9f0`, `proj` idx `1544` / `0xe77c0608`):** `proj+0x1ec` (`0x3f137207`) = **`0.575959` rad/s (`33.0°/s`)** = **`0.019199` rad/tick** at 30 Hz. Lead factor ramps linearly from `0.0` at `<= 2.0 wu` to `1.0` at `>= 10.0 wu` (`clamp((d - 2.0) * 0.125, 0.0, 1.0)`), adds a periodic wobble, checks front hemisphere (`dot(to_target, vel) > 0.0f`), and rotates velocity toward the target via `FUN_004b9b30`.
- **Grenade throw velocity (`FUN_00520380`):** Spawns along unit aiming vector (`obj+0x23c..0x244`) at **`*(float*)(bipd + 0x2c0) * (1/30)`** (`0x3d088889`). For `cyborg_mp` (`bipd+0x2c0 = 10.0f`), base throw speed is **`0.33333334f` wu/tick (`0x3eaaaaab`)** with no `+0.05` Z boost. Partial/dropped throws blend toward `0.02..0.04666667` wu/tick.

---

## 8. Damage Knockback & Impulse (`FUN_004dc790`, `FUN_0050bfc0`, `FUN_00523c10`)

Consolidated from [14_match_lifecycle_and_remaining_constants.md](14_match_lifecycle_and_remaining_constants.md).

- **Impulse direction & magnitude (`FUN_004dc790`):**
  - If `obj_tag+0x20 > 0.0001f`: `dir = normalize(damage_dir.x, damage_dir.y, damage_dir.z + 0.45f)` (`0x3ee66666` vertical lift bias), `mag = (obj_tag+0x20) * (jpt!+0x1f4) * (1/30)`, `impulse = dir * mag`.
- **Biped (`FUN_0050bfc0`):** Alive bipeds (`(obj+0x106 & 4) == 0`) take **`0.5×`** impulse; sets `obj+0x4cc |= 0x03` (`airborne | slipping`). Dead bipeds add random angular velocity scaled by `||impulse|| * (π/2)`.
- **Vehicle (`FUN_00523c10`):** Applies **`2×`** impulse when `jpt!+0x1c8 & 0x20` is set. Adds `vel += impulse` and `ang_vel += normalize(up × impulse) * (||up × impulse|| * π)` (`0x40490fdb`).
- **Blood Gulch `jpt!+0x1f4` (`instantaneous_acceleration`):** Rocket explosion `6.0` (`0x40c00000`), Frag explosion `4.0` (`0x40800000`), Plasma explosion/attached `4.0` (`0x40800000`), `cyborg\melee` fallback `1.5` (`0x3fc00000`), MP weapon melee / bullets / `vehicle_collision` `0.0`.

---

## 9. Known Parity Gaps / Open Work

### Recently Resolved (Matches `haloceded.exe` `FUN_0050eff0` → `FUN_00510ff0` → `FUN_004f08f0`/`FUN_004f00f0` → `FUN_00510cb0`/`FUN_00510d10`)

- ✅ **Exact 30 Hz Tick Ordering:** Start-of-tick `crouchScale` / `pillHeight` snapshot before ramping; pre-sweep gravity (`-_DAT_005ad5bc`); `local_614` folded into `sweepDisp.z` and subtracted back out of `p.vz` after clipping.
- ✅ **Unified 3D Pill & Underside Resolution:** All `nz < 0` triangles (including `-0.5 < nz < 0` sloped undersides) are indexed in `ceilingGrid` and resolved in full 3D without `z > prevZ` gating using the lower sphere, cylinder, and upper sphere with 1-plane slide, 2-plane crease projection, and 3-plane stop (`FUN_004f00f0`).
- ✅ **Uncrouch Headroom Gate & World-Up Jump:** Standing-height clearance check blocks uncrouching and skips jump timer/takeoff (`outputFlags & 4`); jump takeoff applies `(jumpVel - dot(v, up)) * up` along the object's world-up vector `obj+0x80..0x88` (`(0, 0, 1)` for a biped, zero horizontal impulse on ramps) in `FUN_00510d10`.
- ✅ **Float32 Precision & JSDoc Drift:** `TICK_DT = Math.fround(1 / 30)` (`0.033333335f`), per-tick constants, and `vx/vy/vz`/`position`/`crouchScale` updates wrapped in `Math.fround()`. Fixed stale `0.25` radius JSDoc comment in `bsp.ts`.
- ✅ **Steep-Slope Velocity Sliding:** Removed the legacy velocity zeroing/revert when `sampleFloor` hits a non-walkable triangle (`nz < cos 45°`) above `prevPos.z + 0.05`. `sampleFloor` only suppresses snapping `z` up onto non-walkable faces while `resolvePillCollision` + grounded crease clipping handle smooth 3D tangential sliding.
- ✅ **Exact Ledge Step-Off & Fall Trajectory (`FUN_00510ff0` `0x00511681..0x00511df0`):** Replaced the 8-point `sampleFloorFootprint` ring ledge check with `sampleWalkableFloorSupport` (3D lower-hemisphere roll-off against nearby walkable floor triangles, detaching when `n.z < cos 45°`, i.e., `horizDist > r * sin 45° ≈ 0.1414`). On the step-off tick, the `0.0078125f` (`1/128`, `DAT_0056b088`) ground-stick bias along `n_ground` now carries into `outVel` and `outPos.z`, with gravity deferred until the next tick. Verified no airborne terminal velocity / air drag clamp exists in `FUN_00510ff0`.

- ✅ **Floor Spatial Indexing & Unified Floor/Wall/Ceiling 3D Capsule Resolution:** All `floorTris` are now indexed in `floorGrid` (`WALL_GRID_CELL_SIZE = 4.0`) with monotonic stamp deduplication (`floorSeenStamps`), eliminating the linear scan in `sampleFloor()` and `sampleWalkableFloorSupport()`. Walkable `floorTris` (`nz >= cos 45°`) are now tested inside `resolvePillCollision`'s unified 3D capsule loop alongside `wallGrid` and `ceilingGrid`, resolving edge/ledge/stair contacts via the `FUN_004ed6d0` normal rule so descending onto a rock edge where the 1D ray misses lands cleanly instead of tunneling into the steep side wall underneath.
- ✅ **Pre-Sweep `DAT_0056b088` Ground-Stick Bias & Unified Slope Contact Handling (`FUN_00510ff0` `0x00511681`):** Subtracted `0.0078125f * n_ground` from `sweepDisp` before every grounded `resolvePillCollision` call (with walkable floors enabled in grounded sweeps), eliminating downhill `air=0 / air=1` oscillation on slopes such as Blood Gulch `(89.0, -147.6)` (`nz ≈ 0.968`). Walkable 3D contacts keep `airborne = false`, retain clipped slope-tangent velocity (no `vz = 0` clobber on slopes), and preserve the 3D capsule resting height `nextZ` instead of snapping down to `sampleFloor`'s 1D `z_ray`.
- ✅ **Sub-Stepped Swept `resolvePillCollision`:** Added adaptive sub-stepping (`PILL_MAX_SUBSTEP_DIST = 0.05`, capped at `16` sub-steps) with per-substep front-to-back plane-crossing checks and iterative 1/2/3-plane velocity clipping (`FUN_004f00f0`) to prevent tunneling and reduce rock-side / roof-edge jitter.
- ✅ **Ramp-Crest Lift-Off:** When `onGroundBefore` is true, `resolvePillCollision` returns zero contacts, `!supportedOnLedgeEdge`, and `nextZ > floorZ + 1e-4` (upward `vz` exceeds the `1/128` ground-stick bias), `world.ts` transitions to `airborne = true` instead of clamping down to `floorZ` (matching `FUN_00510ff0`'s zero-contact path).
- ✅ **Roof-Edge Detachment Velocity Guard:** Prevented steep rolled-edge normals from `sampleWalkableFloorSupport` on a 90° roof drop from overwriting `p.groundNx/Ny/Nz`, avoiding projection of full horizontal run speed downward into a phantom dive on the detachment tick.
- ✅ **Sloped-Wall Floor-Clamp Re-Embedding Fix:** When clamping `z` back to `floorZ` after a sloped non-walkable wall (`0 < nz < cos 45°`) lifts the capsule (`pillNextZ > clampedZ`), `world.ts` pushes `(x, y)` outward by `((pillNextZ - clampedZ) * hit.nz) / (hit.nx² + hit.ny²)` to preserve horizontal wall clearance and prevent re-embedding / backward popping on the next tick.
- ✅ **Hit-Plane Deduplication & Terrain-Seam Guard:** Added near-parallel normal deduplication (`dot > 0.999`) and the halfspace convex-seam check in `clipVelocityAgainstPlanes` so convex rock facets and smooth `sbsp` floor seams do not trigger a false 3-plane stop.
- ✅ **Soft/Hard Landing Recovery State Machine (`FUN_00510ac0` / `FUN_00510bb0` / `FUN_0050eff0`):** Added verified `bipd+0x3d4/0x3d8/0x3dc/0x3e0/0x3e4` constants and runtime `landingType` (`obj+0x508`), `landingTimer` (`obj+0x4d0`), and `landingDuration` (`obj+0x4d1`) fields in `WorldState.stepPlayer`. Soft landings (`0.05 <= impact < 0.1667` wu/tick) scale up to `18` ticks without locking movement; hard landings (`impact >= 0.1667` wu/tick) scale up to `30` ticks at `0.2667` wu/tick, zero desired horizontal velocity while still stepping the crouch ramp, and clear when `landingTimer >= landingDuration`.
- ✅ **Standing / Crouched Camera Height (`bipd+0x400/0x404`):** Added `STANDING_CAMERA_HEIGHT` (`0.62` wu), `CROUCHING_CAMERA_HEIGHT` (`0.35` wu), and `WorldState.getPlayerCameraZ()` / `getPlayerEyePosition()` interpolating linearly by `crouchScale`.
- ✅ **Ladders & Climbable Surfaces (`surface.flags & 0x04`):** Parsed `surfaceFlags` (`+0x08`) in `bsp.ts` (including emitting opposite orientations for `two_sided` `0x01` surfaces), propagated `surfaceFlags` on `FloorTri`/`WallTri`/`CeilingTri`/`PillHit`, accepted climbable contacts (`pushDot <= 0.5`) as grounded in `world.ts`, and added the vertical-plane climbing movement branch (`groundNz <= 0.0001`) projecting the 3D aim vector onto the ladder tangent plane with `computeSlopeSpeedScale`. See [06_ladders_and_climbing_volumes.md](06_ladders_and_climbing_volumes.md).
- ✅ **Teleporters (`scnr+0x378` `netgame_flags` / `FUN_0045cf60`):** Parsed `type === 6` (`teleport_from`) and `type === 7` (`teleport_to`) flags in `bsp.ts` (`parseMapTeleporters` / `resolveTeleporterPairs`, matching the first exit with the same `channel`) and implemented per-tick teleportation in `world.ts` (`updatePlayerTeleporters`): `0.5` wu 3D trigger sphere, `1.0` wu spatial anti-loop clearance via `lastTeleportFlag` (`player+0x70`), exit occupancy check (no telefrag), direct `dst.position` placement with `dst.facing - src.facing` yaw delta, and full velocity/airborne/ground-normal/landingType preservation. See [08_teleporters.md](08_teleporters.md).
- ✅ **Biped-vs-Biped Collision (`FUN_004ecca0` / `FUN_00506c70`):** Implemented Minkowski-sum dynamic capsule obstacles (`DynamicCapsuleObstacle`) directly inside `resolvePillCollisionSwept` in `bsp.ts` (`combinedRadius = r_self + r_other`, `combinedSegLen = segLen_self + segLen_other`, upper/lower sphere vertices and vertical edge segment, `surfaceFlags = 0`, no extra padding) and wired live non-self player obstacles into `WorldState.stepPlayer` in `world.ts` with no soft-pushing, no impulse transfer, no team filtering, and sequential update order. Head-standing/stacking works automatically via the existing grounded selection (`n.z >= cos 45°`). See [09_biped_vs_biped_collision.md](09_biped_vs_biped_collision.md).

- ✅ **Exact Analytical Swept TOI (`FUN_004ee4f0` + `FUN_004f00f0`):** `WorldState.stepPlayer` now calls `resolvePillCollisionSwept` (closed-form sphere/capsule vs. vertex, edge, and convex polygon TOI with 16 max bounces, 3 active planes, `dot(n, disp) < -0.0001f`, and velocity-vs-displacement separation) directly.
- ✅ **Empirical Step-Up Constants Removed from `stepPlayer`:** Removed `DEFAULT_STEP_UP_HEIGHT = 0.25` riser-ignore filtering, pre-sweep `clampedToWalkableFloor` raycast clamping, post-sweep `sampleFloor` Z-clamping, `sampleWalkableFloorSupport` ledge-edge hacking, and sloped-wall floor-clamp re-embedding push-out from `WorldState.stepPlayer`. Grounded contact selection now matches `FUN_00510ff0` (`0x00511e65..0x005120a8`).
- ✅ **Fall Damage (`FUN_00510510`):** See [10_health_damage_and_respawn.md](10_health_damage_and_respawn.md). Implemented `coll` vitality (`75.0`/`75.0`, `180`-tick delay, `120`-tick recharge), `matg+0x188` `falling_damage` / `distance_damage` `jpt!` parsing (`10.0..155.0` / `105.0`), `applyDamage` (`FUN_004db080`), fall damage (`FUN_00510510`), death state, and unoccupied spawn-point respawn loop in `bsp.ts` and `world.ts`.
- ✅ **Health, Shields, Fall Damage & Respawn Network Sync:** Implemented `0x0b` (damage event, 209b), `0x0c` (unit health/shield/state update, 160b), and `0x18` (kill/death/suicide HUD event, 69b) codecs in `messages.ts`; added per-tick lifecycle events (`damaged`, periodic `vitality` recharge, `died`, `respawned` with fresh biped `objectIndex` allocation and `0x23` baseline reset) and callback hooks on `WorldState`; wired `0x0b`, `0x0c`, `0x18`, `0x15`, `0x00`, `0x1d`, and `0x08` emission in `index.ts`. Covered by `server/test/vitality_net.test.ts`.
- ✅ **Dynamic `scnr+0x354` Spawn Points:** `parseMapSpawnPoints(buf)` in [bsp.ts](../../server/src/game/bsp.ts) parses all `scnr+0x354` (`player_starting_locations`, stride `0x34`) entries including `x/y/z`, `facing`, `teamIndex`, `bspIndex`, and `type0..type3`. `WorldState` consumes the loaded map's spawn points automatically (retaining `BLOODGULCH_SPAWN_POINTS` only as the unit-test fallback when no `.map` is loaded).
- ✅ **Dynamic `matg`/`bipd` Physics Constant Loading:** `parseMapPhysicsConfig(buf)` in [bsp.ts](../../server/src/game/bsp.ts) extracts the 9 `matg+0x170` movement floats (`+0x34..+0x54`), `matg+0x188` (`falling_damage`, ptr `+0x18c`, `+0x8c..+0x94`), and multiplayer `bipd` constants (`+0x364`, `+0x370`, `+0x3b4`, `+0x3d4..+0x3e4`, `+0x400..+0x404`, `+0x424..+0x42c`, `+0x4cc..+0x4e0` via `matg+0x164` entry `+0x10` with fallback to `characters\cyborg_mp\cyborg_mp` and `matg+0x170+0x00`), passed into `WorldState` as `BipedPhysicsConfig`. Verified byte-for-byte identical across all 29 MP maps in `maps/` and matching the exact IEEE-754 hex constants in [07_tag_hex_and_runtime_globals_reference.md](07_tag_hex_and_runtime_globals_reference.md).
- ✅ **Multi-Map Test Coverage:** Added [multimap.test.ts](../../server/test/multimap.test.ts) covering all 39 scenario `.map` files in `maps/` (19 retail MP, 10 campaign with auto `structure_bsps` selection for `b40`/`c40`, custom `tube.map`, and 9 `cursed-*.map` mods) plus graceful handling of the 4 non-playable resource/UI maps (`bitmaps.map`, `loc.map`, `sounds.map`, `ui.map`). Validates `.map` header/bounds hardening, spawn settling, 60-tick movement/jump/crouch bounds & velocity invariants, real ladder climbing (`surfaceFlags & 0x04`), `two_sided` + `invisible` clip walls, and exact `bloodgulch.map` IEEE-754 hex parity. All raw `.map` IEEE-754 hex encodings, the `FUN_00510ac0` `landing_duration` formula, and cross-binary §2 runtime global/offset verification are complete across all 14 RE docs (`01_`–`14_`) and Phases 1–10B.
- ✅ **Phase 8A Combat Simulation (Weapons, Projectiles, Melee & Grenades):** See [12_weapons_projectiles_and_melee.md](12_weapons_projectiles_and_melee.md). Implemented `parseMapCombatConfig` (`weap`, `proj`, `jpt!`) and `raycastWorld` on `SbspFloorSampler` in [bsp.ts](../../server/src/game/bsp.ts); added weapon inventory, reload/cooldown/heat state, `0x0d` combat `control_flags` handling, 30 Hz swept projectile ballistics & headshots, melee/back-smack attacks, and Frag/Plasma grenade physics in [world.ts](../../server/src/game/world.ts). Covered by [combat.test.ts](../../server/test/combat.test.ts).
- ✅ **Phase 8B Weapons, Projectiles, Melee & Grenades Network Sync:** Added `0x03`, `0x0a`, `0x1b`, `0x1f`, and `0x20` encoders/decoders in [messages.ts](../../server/src/game/messages.ts) (plus `angular_velocity` in [codecs.ts](../../server/src/net/codecs.ts)); allocated per-weapon `objectIndex` handles on spawn/respawn, upgraded `damaged`/`died` with `attackerId` and kill/betrayal/suicide scoreboard attribution, and emitted `weapon_swapped`, `melee_attack`, `grenade_thrown`, and `projectile_detonated` lifecycle events in [world.ts](../../server/src/game/world.ts); wired `0x20`, `0x1b`, `0x0a`, `0x1f`, `0x00`, `0x0b`, `0x0c`, `0x18`, and `0x15` broadcasts in [index.ts](../../server/src/index.ts). Covered by [combat_net.test.ts](../../server/test/combat_net.test.ts).
- ✅ **Phase 9A Vehicle Simulation (`scnr+0x240`, `vehi`, `phys`):** See [11_vehicles_physics_and_sync.md](11_vehicles_physics_and_sync.md). Implemented `parseMapVehicles` (`scnr+0x240`/`0x24c`, `vehi`, `phys`) in [bsp.ts](../../server/src/game/bsp.ts) and exposed `vehicles` on `MapPhysicsData` / `SbspFloorSampler`. Added `VehicleWorldState`, seat entry/exit & flipping (`0x0d` `control_flags & 0x0040`), 30 Hz Warthog/Scorpion/Ghost/Banshee physics (`stepVehicles`), falling-vehicle terminal velocity (`globals\distance` `105.0`), and vehicle-vs-biped splatters (`globals\vehicle_collision` `1000.0`) with 60-tick contact attribution in [world.ts](../../server/src/game/world.ts). Covered by [vehicles.test.ts](../../server/test/vehicles.test.ts).
- ✅ **Phase 9B Vehicles Network Sync (`0x05`, `0x09`, `0x1e`, `0x24`, `0x28`, `0x2a`):** Added encoders/decoders for `0x05` (`H_VEH`), `0x09`, `0x1e`, `0x24`, `0x28` (`H_RPOS`), and `0x2a` (`H_RP`) in [messages.ts](../../server/src/game/messages.ts); added `vehicle_entered`, `vehicle_exited`, and `vehicle_flipped` lifecycle events plus `LOCAL_PLAYER_VEHICLE_UPDATE_RATE = 15`, `REMOTE_PLAYER_VEHICLE_UPDATE_RATE = 15`, and `VEHICLE_INCREMENTAL_RATE = 4` cadence constants in [world.ts](../../server/src/game/world.ts); wired initial `0x1e` spawn sync, `0x0a`/`0x09`/`0x08` enter/exit/flip broadcasts, `0x23` exit baseline reset, and 30 Hz `0x24`/`0x28`/`0x2a`/`0x05` periodic emission in [index.ts](../../server/src/index.ts). Covered by [vehicles_net.test.ts](../../server/test/vehicles_net.test.ts).
- ✅ **Phase 10A Pickups, Powerups, Speed Multipliers & Gametype Simulation:** See [13_pickups_gametypes_and_rules.md](13_pickups_gametypes_and_rules.md). Implemented `parseMapEquipment` (`scnr+0x384` `netgame_equipment`, `itmc` weighted permutations, `matg+0x128` grenade limits) and `parseMapGametypeFlags` (`scnr+0x378` CTF/Oddball/KOTH flags) in [bsp.ts](../../server/src/game/bsp.ts). Added equipment spawners, Health Pack / Overshield / Active Camo / Grenade auto-pickups, `0x0040` weapon swaps, dynamic `player+0x6c` `speedMultiplier` (Slayer handicap, catchup, Oddball carrier), and core Slayer/CTF/Oddball/KOTH rules in [world.ts](../../server/src/game/world.ts). Covered by [pickups_gametypes.test.ts](../../server/test/pickups_gametypes.test.ts).
- ✅ **Phase 10B Pickups, Powerups, Speed Multipliers & Gametypes Network Sync:** Added encoders/decoders for `0x06` (HUD item/pickup notification), `0x10` (Slayer decoder), `0x11` (CTF), `0x12` (Oddball), `0x13` (KOTH), and `0x15` decoder (verifying `field[16]` `player+0x6c` speed multiplier) plus `0x18` gametype HUD event constants (`0x2d` CTF, `0x26` KOTH/Oddball) in [messages.ts](../../server/src/game/messages.ts); emitted `item_spawned`, `item_picked_up`, `speed_multiplier_changed`, `gametype_event`, `scoreboard_updated`, and overshield/health-pack `vitality` events in [world.ts](../../server/src/game/world.ts); wired initial `0x1f`/`0x20` spawn sync, `0x00`/`0x06`/`0x0a`/`0x0c` pickup broadcasts, `0x15` speed-multiplier updates, and `0x18`/`0x10`–`0x13` gametype HUD & scoreboard broadcasts in [index.ts](../../server/src/index.ts). Covered by [pickups_gametypes_net.test.ts](../../server/test/pickups_gametypes_net.test.ts).

### Remaining Open Work

- **Device Machines (`mach`, `scnr+0x294` placements stride `0x40` / `scnr+0x2a0` palette stride `0x30`):** Audited across all 43 `.map` files in `maps/`. Among all 29 MP maps (19 retail + `tube.map` + 9 `cursed-*.map`), only 3 reference `mach`: `deathisland.map` (`0` placements, 1 non-`coll` `beam emitter`), `infinity.map` (`2` placements, 2 non-`coll` `beam emitter`s), and `wizard.map` (`4` placements, 2 `wiz_alert_light`/`alert_light` wall fixtures with `coll`, 6 surfaces each). Campaign maps (`a10..d40`) carry `4..357` `mach` placements (doors, elevators, cryotubes, displays) with `1..20` palette entries having `coll`. Because zero retail MP maps contain static platform/door/ramp `mach` geometry, `mach` `coll` loading is intentionally deferred until dynamic device/door state is implemented.
- **Static World Geometry Only:** No dynamic/moving objects, elevators/devices/machinery (`scnr+0x294`), water/physics volumes, or BSP/portal PVS acceleration.
- **Server-Side Replay:** Server-side `0x26` input-queue replay / lag compensation is not yet implemented.

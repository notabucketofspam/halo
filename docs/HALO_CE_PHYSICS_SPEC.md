# Halo CE Biped Movement, Physics & Collision Specification

**Status:** Clean-Room Reference Specification (Consolidated from verified server implementation, tests, and RE notes)  
**Target:** Halo: Combat Evolved PC Retail / Dedicated Server (`haloce.exe` / `haloceded.exe`, build 1.0.10 / `bloodgulch.map`)  
**Scope:** 30 Hz biped simulation tick order, `0x23` reconciliation loop, runtime globals and struct offsets, `matg`/`cyborg_mp` tag constants, per-tick movement/slope/jump/crouch rules, `sbsp` + `scnr`/`scen`/`coll` collision geometry, and known parity gaps.

> **Companion Spec:** See [HALO_CE_NETWORK_SPEC.md](HALO_CE_NETWORK_SPEC.md) for GT2 transport, bitstream codecs (`0x0d`, `0x15`, `0x23`, `0x26`, `0x29`), and wire framing.  
> **Primary Implementation & Tests:** [world.ts](../server/src/game/world.ts), [bsp.ts](../server/src/game/bsp.ts), [messages.ts](../server/src/game/messages.ts), [phase3.test.ts](../server/test/phase3.test.ts), [bsp.test.ts](../server/test/bsp.test.ts).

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
- **Client Movement Gate:** Normal-tick local player movement (`FUN_00476c30` → `FUN_00566eb0`) is gated behind `FUN_00475c90`, which returns `0` while `DAT_00692ea0` remains `-1`. Only the `0x26` handler (`FUN_004dd160`) calls `FUN_00476070` to insert the update and advance `DAT_00692ea0` to `update_id` (see [17_server_updates_26_and_23.md](17_server_updates_26_and_23.md)).
- **Biped Physics Pipeline:** Object update dispatches `FUN_00565a70` / `FUN_0055c560` → `FUN_00560490` (throttle unpacking, crouch ramp, desired speed/accel) → `FUN_00562490` (slope projection, velocity ramp, position integration, gravity, floor/wall/ceiling collision via `FUN_0050a8c0` + `FUN_0050a0c0`) → `FUN_00562150` (jump cooldown timer and held-jump check) → `FUN_005621b0` (jump takeoff velocity assignment).
- **Critical Ordering:** Vertical integration and floor clamping in `FUN_00562490` run **before** `FUN_00562150` / `FUN_005621b0`.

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
| `DAT_00637be4` | Gravity (`float`) | `0x3b69a5c8` = `0.0035651792` wu/tick² (subtracted from `vz` each airborne tick). |
| `DAT_00692ea0` | Movement gate tick index | Starts at `-1`; advanced to `update_id` only by `0x26` handler `FUN_004dd160` → `FUN_00476070`. |
| `DAT_00815918` | `players_globals` | Offset `+0x11` is input inhibit flag. |
| `DAT_00815920` | `players` table | Datum array of runtime player structs. |
| `DAT_007fb710` | `object_table` | Datum array of runtime object/unit/biped structs. |

### 2.2 Player Struct Offsets (`DAT_00815920` entries)

| Offset | Type | Field / Role | Notes |
| --- | --- | --- | --- |
| `+0x02` | `int16` | `local_player_index` | Local player slot index. |
| `+0x34` | `uint32` | `unit_handle` | Datum handle to controlled biped/unit object. |
| `+0x6c` | `float` | Speed multiplier (`psVar5 + 0x36`) | Initialized to `0x3f800000` (`1.0f`) in `FUN_00476340`, `FUN_00476500`, `FUN_0045cdd0`. Written by `0x15` `field[16]` in `FUN_00469840` (sending `0.0f` zeroes horizontal velocity in `FUN_00560490`). Also written by `FUN_0046f010` (`1.0`/`1.25`/`0.75`), `FUN_00470ec0` (`1.0`/`1.1`/`1.2`), `FUN_00472000` (clamped `0.9..1.5`). |
| `+0x88` | `uint32` | `0x15` `field[14]` | `0xffffffff` = NONE (verified in `captures/halo_normal_join.pcap` frame 10). |
| `+0x8c` | `bool` | `0x15` `field[15]` | Copied from `0x15` stats struct `+0x20` by `FUN_00469840`. |
| `+0x120` | struct[] | Action ring buffer | Queued client input history used during `0x23` replay. |

### 2.3 Unit / Biped Runtime Struct Offsets (`DAT_007fb710` entries)

> **Note:** Runtime struct offsets below are distinct from `bipd` tag-definition offsets in [§3.2](#32-characterscyborg_mpcyborg_mp-bipd-tag-index-147). For example, runtime `obj+0x4cc` holds biped flags, whereas tag `bipd+0x4cc` holds the crouch transition rate (`1/6`).

| Offset | Type | Field / Role | Notes |
| --- | --- | --- | --- |
| `+0x10` | `uint32` | Object flags | Base object state flags. |
| `+0x5c..0x64` | `float[3]` | Position (`x, y, z`) | World position; overwritten directly by `0x23` reconciliation (`FUN_004ea900`). |
| `+0x68..0x70` | `float[3]` | Velocity (`vx, vy, vz`) | Translational velocity in world units/tick. |
| `+0x106` | `uint8/16` | Dead / disabled | Controls whether unit accepts simulation/movement updates. |
| `+0x204` | `uint32` | Unit flags | Includes unit bit `0x40`. |
| `+0x218` | `uint32` | Player handle | Back-reference datum handle to owning player slot. |
| `+0x278..0x284` | `float[3]` | Throttle | Unpacked movement throttle vector. |
| `+0x4cc` | `uint32` | Biped flags | Bit `0` (`0x01`) = airborne. |
| `+0x504` | `int8/uint8` | `jumpTimer` | Grounded ticks since last jump takeoff (capped at `0x7f` = `127`). Incremented only while grounded in `FUN_00562150`; reset to `0` in `FUN_005621b0`. |
| `+0x50c` | `float` | `crouchScale` (`puVar4[0x143]`) | `0.0` = standing, `1.0` = fully crouched; stepped linearly by `bipd+0x4cc` (`1/6`) per tick. |

---

## 3. Verified Tag Constants (`bloodgulch.map`)

### 3.1 `matg` (`globals\globals`, `player_information` reflexive `+0x170` → `+0x174`)

Consumed by `haloce.exe` `FUN_00560490` and mirrored in [world.ts](../server/src/game/world.ts):

| Reflexive Field | Name | Value | Per-Tick Equivalent (`÷ 30`) |
| --- | --- | --- | --- |
| `puVar16[0x0d]` | Run forward speed | `2.25` wu/s | `0.075` wu/tick |
| `puVar16[0x0e]` | Run backward speed | `2.0` wu/s | `0.06666667` wu/tick (`2.0 / 30`) |
| `puVar16[0x0f]` | Run sideways (strafe) speed | `2.0` wu/s | `0.06666667` wu/tick (`2.0 / 30`) |
| `puVar16[0x10]` | Run acceleration | `0.32` wu/s²-param | `0.01066667` wu/tick (`0.32 / 30`) |
| `puVar16[0x11]` | Sneak (crouch) forward speed | `0.9` wu/s | `0.03` wu/tick (`0.4×` run forward) |
| `puVar16[0x12]` | Sneak (crouch) backward speed | `0.65` wu/s | `0.02166667` wu/tick (`0.65 / 30`) |
| `puVar16[0x13]` | Sneak (crouch) sideways speed | `0.6` wu/s | `0.02` wu/tick (`0.6 / 30`) |
| `puVar16[0x14]` | Sneak (crouch) acceleration | `0.16` wu/s²-param | `0.00533333` wu/tick (`0.16 / 30`) |
| `puVar16[0x15]` | Airborne acceleration | `0.035` wu/s²-param | `0.00116667` wu/tick (`0.035 / 30`) |

### 3.2 `characters\cyborg_mp\cyborg_mp` (`bipd`, tag index `147`)

| Tag Offset | Raw Hex (IEEE-754 f32) | Value | Meaning / Constant |
| --- | --- | --- | --- |
| `bipd+0x364` | `0x3fa00000` | `1.25` | Downhill max speed multiplier (`SLOPE_DOWN_SCALE`) |
| `bipd+0x370` | `0x3f266666` | `0.65` | Uphill min speed multiplier (`SLOPE_UP_SCALE`) |
| `bipd+0x3b4` | — | `0.07` | Jump upward velocity per tick (`JUMP_VELOCITY_PER_TICK`) |
| `bipd+0x424` | `0x3f333333` | `0.7` | Standing collision height (`STANDING_HEIGHT`) |
| `bipd+0x428` | `0x3f000000` | `0.5` | Crouched collision height (`CROUCH_HEIGHT`) |
| `bipd+0x42c` | — | `0.2` | Collision cylinder/pill radius (`DEFAULT_BIPED_RADIUS`)* |
| `bipd+0x4cc` | `0x3e2aaaab` | `1/6` (`0.16666667f`) | Crouch transition step per tick (`CROUCH_TRANSITION_PER_TICK`, 6 ticks full) |
| `bipd+0x4d0` | `0x3f3504f3` | `0.70710677` (`cos 45°`) | Max walkable floor normal Z (`MAX_WALKABLE_NORMAL_Z`) |
| `bipd+0x4d4` | `0xbeaf1d43` | `-0.34202012` (`-sin 20°`) | Downhill slope scaling start (`SLOPE_DOWN_START`) |
| `bipd+0x4d8` | `0xbf3504f3` | `-0.70710677` (`-sin 45°`) | Downhill slope scaling max (`SLOPE_DOWN_MAX`) |
| `bipd+0x4dc` | `0x3eaf1d43` | `+0.34202012` (`+sin 20°`) | Uphill slope scaling start (`SLOPE_UP_START`) |
| `bipd+0x4e0` | `0x3f3504f3` | `+0.70710677` (`+sin 45°`) | Uphill slope scaling max (`SLOPE_UP_MAX`) |

*\*A stale JSDoc comment on `sampleFloorFootprint` in [bsp.ts](../server/src/game/bsp.ts#L899) still mentions `0.25`; the authoritative constant is `DEFAULT_BIPED_RADIUS = Math.fround(0.2)`.*

### 3.3 Additional Physics & Server Parameters

| Constant | Value | Source / Notes |
| --- | --- | --- |
| `GRAVITY_PER_TICK_SQ` | `0.0035651792` | `haloce.exe` `DAT_00637be4` (`0x3b69a5c8`) |
| `JUMP_COOLDOWN_TICKS` | `5` | `FUN_00562150` requires `jumpTimer > 5` (6-tick grounded cooldown) |
| `DEFAULT_STEP_UP_HEIGHT` | `0.25` | Server wall-test bottom margin (ignores low ledges below step-up height) |
| `DEFAULT_MAX_STEP_UP` | `0.65` | Server floor-sampler ceiling margin (`refZ + maxStepUp`) |
| `DEFAULT_GROUND_EPSILON` | `0.03` | Server footprint-sampler clearance offset (prevents `0x23` foot embedding) |
| `LOCAL_POS_UPDATE_INTERVAL_TICKS` | `15` | `500 ms` (`2 Hz`) `0x23` emission cadence (`captures/halo_move.pcap`) |
| `BLOODGULCH_SPAWN_POINTS` | 16 embedded (of 72) | `scnr` tag reflexive at offset `+0x354` |

---

## 4. Per-Tick Biped Physics Rules & Order of Operations

Matches `WorldState.stepPlayer` in [world.ts](../server/src/game/world.ts#L253-L530) and verified against `haloce.exe` / `captures/halo_move.pcap`:

1. **Snapshot Previous Position:** Store `prevPosition = position` (tick `N - 1`) before integrating tick `N`. Record `onGroundBefore = !airborne`.
2. **Digital Throttle Unpacking (`FUN_004d7b60`):**
   - 4-bit wire mask: bit 3 (`0x8`) forward, bit 2 (`0x4`) back, bit 1 (`0x2`) left, bit 0 (`0x1`) right.
   - `fwd = (+forward) - (-back)`, `strafe = (+left) - (-right)`.
   - Normalize `(fwd, strafe)` onto the unit circle if `hypot(fwd, strafe) >= 0.0001`; otherwise zero both. Diagonal inputs therefore have component magnitude `1/√2 ≈ 0.7071`.
3. **Independent Axis Scaling & Yaw Basis (`FUN_00560490` + `FUN_00562490`):**
   - Using the **start-of-tick** `c = crouchScale` (`invC = 1 - c`):
     - `fwdMax = (fwd > 0) ? (0.9 * c + 2.25 * invC) : (0.65 * c + 2.0 * invC)`
     - `strafeMax = 0.6 * c + 2.0 * invC`
     - `localFwd = fwd * (fwdMax / 30)`, `localStrafe = strafe * (strafeMax / 30)`.
   - World-space horizontal basis: forward along `(cos yaw, sin yaw)`, left strafe along `(-sin yaw, cos yaw)`.
   - `horizVx = cosY * localFwd - sinY * localStrafe`, `horizVy = sinY * localFwd + cosY * localStrafe`.
   - Note: because forward (`2.25`) and strafe (`2.0`) scale independently after unit-circle normalization, diagonal `W+A` speed is strictly less than cardinal forward speed `0.075` wu/tick.
4. **Velocity Acceleration Ramp (`FUN_00562490`):**
   - `maxAccel = onGroundBefore ? ((0.16 / 30) * c + (0.32 / 30) * invC) : (0.035 / 30)`.
   - **Grounded (`onGroundBefore && groundNz > 0.0001`):**
     - Project desired direction onto the ground tangent plane: `dirZ = -(dirX * groundNx + dirY * groundNy) / groundNz`, then normalize `(dirX, dirY, dirZ)` in 3D.
     - Compute asymmetric slope speed multiplier `computeSlopeSpeedScale(dirZ)` (`0x005629d4..0x00562a6a`):
       - `dirZ <= -sin 45°` → `1.25`
       - `-sin 45° < dirZ < -sin 20°` → linear interpolation from `1.0` to `1.25`
       - `-sin 20° <= dirZ <= +sin 20°` → `1.0`
       - `+sin 20° < dirZ < +sin 45°` → linear interpolation from `1.0` to `0.65`
       - `dirZ >= +sin 45°` → `0.65`
     - `targetV = dir * (hypot(localFwd, localStrafe) * slopeScale)`.
     - Clamp 3D velocity delta `targetV - v` to magnitude `maxAccel`.
   - **Airborne:** Clamp 2D horizontal velocity delta `(horizVx - vx, horizVy - vy)` to `AIR_ACCEL_PER_TICK` (`0.035 / 30`). `vz` is untouched here.
5. **Crouch Transition Ramp (`+0x50c`, `FUN_00560490`):**
   - Step `crouchScale` linearly toward `1.0` (if `CONTROL_FLAG_CROUCH` held) or `0.0` (released) by `1/6` (`0x3e2aaaab`) per tick, snapping cleanly at the bounds (`6` ticks full transition).
   - Track `deltaCrouchScale = crouchScale - prevCrouchScale`.
6. **Horizontal Move & Wall/Floor Resolution:**
   - Candidate `(nextX, nextY) = (x + vx, y + vy)`.
   - Run `resolveWallCollision` using `radius = 0.2`, `capsuleHeight = 0.7 * (1 - c) + 0.5 * c`, `stepUpHeight = 0.25`. On hit, apply depenetrated `(x, y)` and clip horizontal velocity against each returned normal (`if v·n < 0: v -= (v·n)n`).
   - Sample floor at `(nextX, nextY, z)` with `minWalkableNormalZ = cos 45°`.
     - If hit is non-walkable and `sample.z > z + 0.05`, reject horizontal move and zero `(vx, vy, vz)` (re-sampling current floor).
     - Otherwise commit `(nextX, nextY)`. If grounded and the center dropped (`!sample || z - sample.z > 0.05`), check `sampleFloorFootprint` (`radius = 0.2`, `epsilon = 0`) so the biped remains supported while any point of its `0.2`-radius base overlaps a walkable ledge surface.
7. **Vertical Integration, Ceiling Slide & Ledge Step-Off (`FUN_00562490`):**
   - **Downhill Stickiness:** A grounded player on a walkable slope (`groundNz >= cos 45°`) stays grounded when `z - floorZ <= max(0.02, |vz| + 0.01, slopeStepDown + 0.01)`, where `slopeStepDown = max(0, -(vx * groundNx + vy * groundNy) / groundNz)`.
   - **Airborne Branch:**
     1. `vz -= GRAVITY_PER_TICK_SQ` (`0.0035651792`), then `z += vz`.
     2. **Airborne crouch-jump Z offset (`local_614` in `FUN_00560490`):** if `|deltaCrouchScale| > 0.01`, add `(0.7 - 0.5) * deltaCrouchScale` (`+0.2 * Δc`) to `z`.
     3. If `z > prevZ`, run `resolveCeilingCollision`; push `(x, y, z)` along each 3D contact normal and clip full 3D velocity (`if v·n < 0: v -= (v·n)n`, matching `FUN_0050a0c0`).
     4. If `z <= floorZ`, clamp `z = floorZ`, `vz = 0`, `airborne = false`.
   - **Ledge Step-Off Branch (`LAB_00563504`):** When grounded and `z - floorZ > 0` without `staysGroundedOnSlope`, preserve `(vx, vy)`, set `airborne = true`, `vz = 0`, and **defer gravity until the next tick**.
   - **Grounded Branch:** Clamp `z = floorZ`.
8. **Jump Initiation — Runs AFTER Integration (`FUN_00562150` → `FUN_005621b0`):**
   - Only when `!airborne` (after step 7): increment `jumpTimer` (`+0x504`), capped at `127` (`0x7f`).
   - If `CONTROL_FLAG_JUMP` is **held** (no rising-edge requirement — allows continuous bunny-hopping) **and** `jumpTimer > 5` (6th grounded tick):
     - If `vz < 0.07`, set `vz = 0.07` (`bipd+0x3b4`).
     - Set `airborne = true` and reset `jumpTimer = 0`.
     - Do **not** modify `z` or subtract gravity on takeoff tick `T`.
   - **Discrete Jump Arc (`v0 = 0.07`, `g = 0.0035651792`):**
     - Tick `T`: `z = floorZ`, `vz = 0.07`, `airborne = true`, `jumpTimer = 0`.
     - Tick `T + 1`: `vz = 0.07 - g = 0.0664348208`, `z = floorZ + vz`.
     - Apex: tick `T + 19` (`sum_{k=1}^{19} (v0 - k·g) ≈ 0.652616` wu).
     - Landing: ticks `T + 38..41` on flat ground (grounded tick `1` sets `jumpTimer = 1`).
9. **Counters:** Increment `inputTickCounter` and advance 4-bit `remoteSeq`.

> **Validated Baseline (`captures/halo_move.pcap`):** Ground acceleration matches `haloceded.exe` over 9 ticks (`0.44867` vs `0.44838` wu) and steady-state forward speed (`0.075` wu/tick).

---

## 5. World Collision Geometry (`sbsp` + `scnr`/`scen`/`coll`) & Slide Response

Implemented in [bsp.ts](../server/src/game/bsp.ts) (`SbspFloorSampler`).

### 5.1 `.map` Navigation & Tag Pointer Resolution

- Tag index header at file offset `buf.readUInt32LE(0x10)` (`indexOffset`):
  - `+0x00`: `tagArrayBase`, `+0x04`: `scenarioDatum`, `+0x0c`: `tagCount`.
  - `baseAddr = tagArrayBase - 0x28`; `tagPtrToOff(ptr) = ptr - baseAddr + indexOffset`.
- **`sbsp` collision BSP:** `scnr+0x5a4` (`structure_bsps` reflexive; entry `+0x00` = `sbspFileOff`, `+0x08` = `sbspMagic`, `sbspPtrToOff(ptr) = ptr - sbspMagic + sbspFileOff`) → header pointer at `sbspFileOff` → `collision_bsp` reflexive at `sbspHdr+0xb0`.
- **`collision_bsp` layout (8 reflexives × 12 bytes):**
  - Index `1`: planes (stride `16 B`: float32 `nx, ny, nz, d`).
  - Index `5`: surfaces (stride `12 B`: `rawPlane` with bit 31 = `flipped`, `firstEdge`).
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
- **Transform Convention:** `M * v + t` with `R = Rz(yaw) * Ry(-pitch) * Rx(-roll)`. Surface normals are rotated by `R` and re-normalized.
- **Blood Gulch Verification (`phase3.test.ts`):** `19` scenery placements loaded (verified against `boulder_large_grey[3]` at `(94.55, -97.67, 3.75)`, `boulder[0]` at `(37.93, -88.69, 0.09)`, and `tree_desert_whitebark[19]` underside at `(39.59, -96.76)`).

### 5.3 Surface Classification & Spatial Indexing

| Class | Normal Z Criterion | Stored Representation |
| --- | --- | --- |
| **Floor candidate** | `nz >= 0.25` | `FloorTri` with upward-oriented unit normal. **Walkable** if `nz >= 0.70710677` (`cos 45°`). |
| **Wall candidate** | `-0.5 < nz < 0.70710677` | `WallTri` with normalized horizontal normal `(hnx, hny)` and full 3D normal. |
| **Ceiling candidate** | `nz <= -0.5` | `CeilingTri` with downward 3D normal (`nz < 0`); covers flat ceilings (`nz <= -0.95`) and angled undersides/tree branches. |

*(The band `0.25 <= nz < 0.70710677` is intentionally indexed as both a non-walkable floor sample and a wall face.)*

- **Spatial Grid:** Walls and ceilings are indexed in separate 2D XY uniform grids (`WALL_GRID_CELL_SIZE = 4.0`) with monotonic integer stamp deduplication (`seenStamps` / `ceilSeenStamps`).

### 5.4 Biped Pill/Capsule Queries & 3D Slide Response

Biped collision volume: radius `r = 0.2` (`bipd+0x42c`), height `h = 0.7 * (1 - crouchScale) + 0.5 * crouchScale`.

- **Floor Sampling (`sampleFloor` / `sampleFloorFootprint`):**
  - 2D barycentric point-in-triangle test selecting the highest floor triangle with `z <= refZ + maxStepUp` (`0.65`).
  - Footprint sampling evaluates the center plus 8 perimeter points at radius `0.2` (`45°` spacing), returning max `z + epsilon` (`epsilon = 0.03` by default; `0` for ledge edge support).
- **Wall Resolution (`resolveWallCollision`):**
  - Vertical cylinder `[z + stepUpHeight, z + height]` (`stepUpHeight = 0.25`).
  - Each candidate wall triangle is clipped to the Z slab via Sutherland-Hodgman clipping, then tested against the 2D XY closest point on the resulting convex polygon.
  - Front/back plane-crossing check prevents tunneling (`pen = radius + d` when crossing from front to back or vice versa).
  - Up to **3 deepest-penetration iterations** push `(x, y)` out along `(pushNx, pushNy)` and record normals for 2D velocity clipping: `v' = v - (v·n)n`.
- **Ceiling / Underside Resolution (`resolveCeilingCollision`):**
  - Triggered when airborne and moving upward (`z > prevZ`).
  - Models the biped pill's top hemisphere: center `(x, y, z + height - radius)`, radius `0.2`.
  - Exact 3D closest point on triangle via Ericson's Voronoi region test (RTCD §5.1.5) with front/back signed-plane crossing check (`pen = radius - curSigned`).
  - Up to **3 deepest-penetration iterations** push `(x, y, z)` out along the full 3D contact normal `(nx, ny, nz)`.
  - `world.ts` applies full 3D velocity slide matching `haloce.exe` `FUN_0050a0c0`: for each contact normal with `v·n < 0`, `v' = v - (v·n)n`.

---

## 6. Known Parity Gaps / Open Work

- **Split vs. Unified 3D Pill Sweep:** Current collision splits floor (point / 9-point footprint), wall (vertical cylinder with `stepUpHeight = 0.25`), and ceiling (top hemisphere, upward-only `z > prevZ`). Full `haloce.exe` swept 3D pill-vs-triangle contacts — including lateral movement into sloped ceilings, downward/head-glancing contacts, and continuous anti-tunneling at high speeds — are not yet unified.
- **Steep-Slope Velocity Response:** When a floor sample ahead is non-walkable and `sample.z > z + 0.05`, `world.ts` currently zeroes `(vx, vy, vz)` outright rather than projecting/sliding velocity tangentially along the slope.
- **Floor Spatial Indexing:** `sampleFloor` linearly scans all floor triangles; unlike walls and ceilings, floors are not yet placed in a 2D XY spatial grid.
- **Empirical Step-Up Constants:** `DEFAULT_STEP_UP_HEIGHT` (`0.25`) and `DEFAULT_MAX_STEP_UP` (`0.65`) are empirical server values; exact `bipd` step-up tag offsets and stair-smoothing rules have not been confirmed from `haloce.exe`.
- **Static World Geometry Only:** No dynamic/moving objects, `bipd`-vs-`bipd` collision/pushing, elevators/devices/machinery, teleporters, water/physics volumes, or BSP/portal PVS acceleration.
- **Unimplemented Gameplay Physics:** Vehicles (`0x05`, `0x09`, `0x1e`, `0x24`, `0x28`, `0x2a`), weapons/projectiles/grenades (`0x03`, `0x1f`, `0x20`), melee/damage/knockback/fall damage (`0x0b`, `0x0c`), death/respawn state machine, dynamic `player+0x6c` speed multipliers (flag/oddball/overshield), and server-side `0x26` input-queue replay / lag compensation.
- **Numeric Precision & Minor Repo Drift:**
  - `world.ts` uses JS `float64` arithmetic in several integration steps rather than strict IEEE-754 `float32` (`Math.fround`) everywhere.
  - `bsp.ts` line 899 JSDoc comment reads `0.25` while `DEFAULT_BIPED_RADIUS` is `0.2` (`bipd+0x42c`).
  - `BLOODGULCH_SPAWN_POINTS` in `world.ts` hardcodes only the first 16 of 72 `scnr+0x354` entries.
- **Multi-Map & Trace Coverage:** Automated physics/collision tests currently exercise only `bloodgulch.map` (not `beavercreek.map`, `sidewinder.map`, `boardingaction.map`, etc.). Raw `.map` IEEE-754 hex encodings for `bipd+0x3b4`, `bipd+0x42c`, and the 9 `matg` floats, plus standalone RE trace documents for the runtime globals/offsets in §2, have not yet been captured in `docs/`.

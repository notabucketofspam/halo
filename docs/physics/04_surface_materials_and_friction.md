# Surface Materials, Ground Friction & Steep Slope Sliding Audit

**Status:** Verified via Ghidra decompilation (`ghidra-mcp` on `haloceded.exe`, cross-checked with `haloce.exe`, build 1.0.10) and `.map` inspection of `maps/bloodgulch.map` and `maps/sidewinder.map`.  
**Scope:** Whether `sbsp` surface material types (e.g., ice, snow, dirt, metal) or `matg` `materials` reflexive definitions modify biped ground acceleration, deceleration/friction, or steep-slope sliding in `FUN_0050eff0` / `FUN_00510ff0` (`haloce.exe`: `FUN_00560490` / `FUN_00562490`).

---

## 1. Key Finding: No Surface Material Friction Scaling for Bipeds

Neither `FUN_0050eff0` nor `FUN_00510ff0` performs any surface-material lookup:
- **No** read of the contacted `sbsp` or `coll` surface's material index in `FUN_0050eff0` or `FUN_00510ff0`.
- **No** read of the `matg` `materials` reflexive (`matg+0x194`).
- **Only** `matg` `player_information` (`DAT_00629440 + 0x174`, reflexive `+0x170` → `+0x174`) is read in `FUN_0050eff0`, supplying the 9 run/sneak/airborne speed and acceleration constants documented in [HALO_CE_PHYSICS_SPEC.md §3.1](HALO_CE_PHYSICS_SPEC.md#31-matg-globalsglobals-player_information-reflexive-0x170--0x174).

### Exact Acceleration / Velocity Formulas in `FUN_0050eff0` → `FUN_00510ff0`

In `FUN_0050eff0`, the following locals are packed into the `param_1` struct passed to `FUN_00510ff0`:
- `local_600` (`param_1[0x13]`): ground `maxAccel` = `((sneak_accel * crouchScale) + (run_accel * (1 - crouchScale))) * 0.033333335f`.
- `local_5fc` (`param_1[0x14]`): airborne `maxAccel` = `air_accel * 0.033333335f`.
- `local_604` (`param_1[0x12]`): `0.0f` during normal movement (`1.0f` only when `(short)puVar4[0x142] == 1`).

In `FUN_00510ff0`:
- **Grounded branch** (`(uVar4 & 0x10) == 0 && (uVar4 & 0x20) == 0 && (uVar4 & 1) == 0`):
  - Projects desired direction onto the ground tangent plane (`param_1[0x20..0x22]`).
  - Applies `computeSlopeSpeedScale(dirZ)` using `bipd` slope thresholds (`param_1[0x1a..0x1f]`).
  - Scales desired speed by `(1.0 - (float)param_1[0x12])` (`1.0 - 0.0 = 1.0` in normal movement).
  - Clamps 3D velocity delta `targetV - v` to `param_1[0x13]` (`maxAccel`).
  - Subtracts hardcoded `0.0078125f` (`1/128`) along `n_ground` before calling `FUN_004f08f0`.
- **Airborne branch**:
  - Clamps 2D horizontal velocity delta to `param_1[0x14]` (`AIR_ACCEL_PER_TICK`).
  - Subtracts gravity `_DAT_005ad5bc` (`0.0035651792f`) from `vz` before calling `FUN_004f08f0`.

---

## 2. `matg` `materials` Reflexive Inspection (`bloodgulch.map` & `sidewinder.map`)

In both maps, the `matg` `materials` reflexive is located at `matg+0x194` (`count = 32`, `stride = 0x378` = 888 bytes):

| Map | `matg` File Offset | `materials` Count | `materials` Ptr | Stride |
| --- | --- | --- | --- | --- |
| `bloodgulch.map` | `0xc59b0c` | `32` | `0x40849150` | `0x378` (888 B) |
| `sidewinder.map` | `0xd66894` | `32` | `0x4085dc64` | `0x378` (888 B) |

Across all 32 entries (`dirt`, `sand`, `stone`, `snow`, `metal_hollow`, `metal_thin`, `metal_thick`, `water`, `ice`, etc.) in both `bloodgulch.map` and `sidewinder.map`, all floats in `+0x00..+0x120` (including the `material_physics` slots at `+0x94..+0xa4`) are `0.0` (unset / unused for biped movement). The only non-zero word in the entry matching a float range is `+0x368` (a tag-data pointer: `0x404662e9` in Blood Gulch, `0x404654f0` in Sidewinder).

---

## 3. Steep Non-Walkable Slope Sliding (`nz < cos 45°`)

At `FUN_00510ff0` `code_r0x00511ee4`:
- If `(!bVar10) && (local_af8d == '\0') && (contactNz < param_1[0x19])` (where `param_1[0x19]` is `bipd+0x4d0 = 0.70710677 = cos 45°`), execution jumps to `LAB_00512064`:
  - Sets `airborne = true` (`*(byte *)(param_1 + 0x28) |= 1`).
  - Resets the ground normal to default (`DAT_005ad5cc..d8`).
  - Clears the ground surface index (`param_1[0x29] = 0xffffffff`).
- There is **no** extra downward gravity or slope-slide acceleration term on non-walkable slopes. Sliding down steep rocks/hills is purely airborne gravity (`-_DAT_005ad5bc`) combined with `FUN_004f00f0` 1-plane contact slide.

---

## 4. Delta vs. Current `server/src/game/world.ts`

| Mechanism | Retail `haloceded.exe` | Current `server/src/game/world.ts` | Status |
| --- | --- | --- | --- |
| Surface material lookup | None (`FUN_0050eff0` / `FUN_00510ff0` ignore `sbsp`/`coll` material index and `matg+0x194`) | None | ✅ Matches |
| `matg` `materials` friction scaling | Not applied to bipeds; all 32 entries in `bloodgulch.map` & `sidewinder.map` are `0.0` in `+0x00..+0x120` | Not applied | ✅ Matches |
| Steep non-walkable slope (`nz < cos 45°`) | Sets `airborne = true`, clears ground plane, applies standard gravity (`-_DAT_005ad5bc`) + `FUN_004f00f0` slide | Transitions to airborne, applies `GRAVITY_PER_TICK_SQ` + `resolvePillCollision` slide | ✅ Matches |

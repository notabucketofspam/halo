# Ladders & Climbable Surface Physics

**Status:** Verified via Ghidra decompilation (`ghidra-mcp` on `haloceded.exe`, cross-checked with `haloce.exe`, build 1.0.10) and `.map` inspection of `maps/bloodgulch.map`, `maps/boardingaction.map`, `maps/prisoner.map`, and `maps/damnation.map`.  
**Scope:** `sbsp` / `coll` climbable surface flags, the unified ground-plane climbing mechanism in `FUN_0050eff0` / `FUN_00510ff0` (`haloce.exe`: `FUN_00560490` / `FUN_00562490`), attach/move/detach conditions, and delta vs. `server/src/game/bsp.ts` & `world.ts`.

---

## 1. Key Finding: No Separate Ladder State Machine

Retail Halo CE does **not** have a dedicated ladder-volume object, a separate `climbing` runtime bit in `obj+0x4cc`, or dedicated ladder speed constants in `matg`/`bipd`. Instead, **climbable surfaces (`surface.flags & 0x04`) are simply accepted as valid walkable ground planes** in `FUN_00510ff0`:

- **`obj+0x4cc` bit `0x10`** (which maps into `param_1[1] & 0x10` in `FUN_00510ff0` when `bipd+0x2f4 & 0x04` is set and alive) is a **biped tag flag** (flying units), not climbing.
- **`obj+0x4cc` bit `0x04`** maps to `param_1[1] & 0x20` in `FUN_00510ff0`.
- When a biped contacts a surface with `surface.flags & 0x04`, it stays **grounded** (`airborne = false`) with its `groundNormal` set to the vertical/steep ladder normal.
- Gravity is disabled while attached simply because the biped takes the **grounded branch** (`(uVar4 & 1) == 0`) instead of the airborne branch.

---

## 2. `sbsp` / `coll` Surface Flag Layout

In `collision_bsp` surfaces (stride `12 B`), the fields passed by `FUN_004ed590` → `FUN_004ed1e0` and copied into the `FUN_004ee4f0` hit struct (`+0x28..0x2b`) are:

| Surface Offset | Type | Field | Hit Struct Offset | Notes |
| --- | --- | --- | --- | --- |
| `+0x00` | `uint32` | `plane` | — | Bit 31 = `flipped` |
| `+0x04` | `uint32` | `first_edge` | — | Index into edges array (stride `24 B`) |
| `+0x08` | `uint8` | `flags` | `+0x28` | Bitmask (see below) |
| `+0x09` | `uint8` | `breakable_surface` | `+0x29` | Breakable surface index |
| `+0x0a` | `int16` | `material` | `+0x2a` | Surface material index |

### Surface `flags` (`+0x08`) Bits

| Bit | Mask | Name | Description |
| --- | --- | --- | --- |
| `0` | `0x01` | `two_sided` | Double-sided collision surface |
| `1` | `0x02` | `invisible` | Invisible collision / clip wall |
| `2` | `0x04` | **`climbable`** | Ladder / climbable surface (`^` in Tool/JMS) |
| `3` | `0x08` | `breakable` | Breakable surface (e.g., glass) |

### Multi-Map `.map` Verification

| Map | `sbsp` Surfaces | Flag Histogram (`+0x08`) | Climbable (`& 0x04`) | Sample Coordinates & Normals |
| --- | --- | --- | --- | --- |
| `maps/bloodgulch.map` | `5098` | `0x0`: 4982, `0x3`: 116 | **0** | *(None — Blood Gulch bases use ramps, not ladders; `0x3` entries are `two_sided \| invisible` boundary walls at `z = 50.0`)* |
| `maps/boardingaction.map` | `3653` | `0x0`: 3581, `0x5`: 72 | **72** | `surf 1204`: `n=(1,0,0)` at `(-2.09, 2.88, 5.22)`; `surf 1205`: `n=(-1,0,0)` at `(22.12, -2.88, 5.22)`; `surf 1290`: `n=(0,-1,0)` at `(17.17, -4.73, -4.78)` |
| `maps/prisoner.map` | `2840` | `0x0`: 2824, `0x5`: 8, `0x9`: 8 | **8** | `surf 358`: `mat=8`, `n=(1,0,0)` at `(-8.84, -6.40, 3.00)`; `surf 385`: `mat=8`, `n=(1,0,0)` at `(8.84, 6.10, 6.24)` |
| `maps/damnation.map` | `4336` | `0x0`: 4048, `0x1`: 14, `0x3`: 274, `0x5`: 4 | **4** | `surf 952`: `mat=8`, `n=(-1,0,0)` at `(2.59, -3.60, 3.31)`; `surf 1826`: `mat=8`, `n=(1,0,0)` at `(2.16, 6.15, 1.16)` |

---

## 3. Attach, Movement & Detach Logic (`FUN_00510ff0`)

### 3.1 Attach Condition (`0x00511e00..0x00511ee4`)

Inside the contact-selection loop over all hits returned by `FUN_004f08f0`:

```c
bool dead = (uVar4 & 0x80) != 0;            // obj+0x106 & 0x04
bool walkOnWalls = ((uVar4 >> 9) & 1) != 0; // bipd+0x2f4 & 0x40
bool isClimbable = (!dead) && (walkOnWalls || (hit.surfaceFlags & 0x04) != 0);

if (isClimbable) {
    // Only attach / stay attached when moving into or parallel to the wall
    float pushDot = desiredVx * hit.normal.x + desiredVy * hit.normal.y;
    if (walkOnWalls || pushDot <= 0.5f) {
        if (!bestIsClimbable || isSameSurface || (!bestIsSameSurface && bestDepth < hitDepth)) {
            bestIdx = i;
            bestIsClimbable = true;
            bestNormal = hit.normal;
            bestDepth = hitDepth;
        }
    }
}
```

When `bestIsClimbable` (`bVar10`) is true, `code_r0x00511ee4` skips the `contactNz < cos 45°` rejection check and keeps the biped grounded (`airborne = false`) on the ladder plane.

### 3.2 Climbing Movement (`0x00511050..0x00511150`)

Because `groundNz <= 0.0001f` on a vertical ladder surface, `FUN_00510ff0` enters the vertical-surface branch:

- Projects the biped's aim/look vector (`param_1[8..10]`) onto the ladder tangent plane to form the vertical-plane forward/right basis.
- Maps forward/back/strafe throttle onto that basis using the standard `matg` `player_information` run/sneak speeds (`2.25 / 2.0 / 2.0` wu/s standing, `0.9 / 0.65 / 0.6` wu/s crouched).
- Applies the standard `computeSlopeSpeedScale(dirZ)` curve from `bipd+0x364 / +0x370`:
  - Climbing straight up (`dirZ >= +sin 45°`) scales speed by **`0.65×`**.
  - Climbing straight down (`dirZ <= -sin 45°`) scales speed by **`1.25×`**.
- **Gravity:** Disabled while attached (grounded branch).

### 3.3 Detach Conditions

1. **Losing contact (top/bottom of ladder):** `FUN_004f08f0` returns zero contacts → jumps to `LAB_00512064` (`airborne = true`, resets `groundNormal` to `(0, 0, 1)`, clears ground surface index).
2. **Moving away from ladder:** `desiredVx * hit.normal.x + desiredVy * hit.normal.y > 0.5f` rejects the climbable contact.
3. **Pressing Jump:** Because the biped is grounded on the ladder, `FUN_00510cb0` → `FUN_00510d10` fires after `jumpTimer > 5`, applying world-up takeoff velocity (`0.07` wu/tick along `obj+0x80..88`) and setting `airborne = true`.
4. **Death:** `uVar4 & 0x80` becomes non-zero, forcing `isClimbable = false`.

---

## 4. Delta vs. `server/src/game/bsp.ts` & `world.ts` *(Resolved)*

> **Status:** All items below are now implemented in `server/src/game/bsp.ts` and `server/src/game/world.ts`. See [HALO_CE_PHYSICS_SPEC.md](HALO_CE_PHYSICS_SPEC.md) §6.

| Mechanism | Retail `haloceded.exe` | Status |
| --- | --- | --- |
| `surface.flags` byte (`+0x08`) | Parsed in `FUN_004ed590` and preserved in hit struct (`+0x28`) | ✅ Resolved |
| Climbable flag (`0x04`) | Accepted as walkable ground plane when alive and `pushDot <= 0.5f` | ✅ Resolved |
| Vertical-plane movement (`groundNz <= 0.0001f`) | Projects aim vector onto ladder plane; uses `matg` speeds & `computeSlopeSpeedScale` | ✅ Resolved |

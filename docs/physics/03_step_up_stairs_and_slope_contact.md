# Step-Up, Stair Traversal & `bipd` Movement Tag Audit

**Status:** Verified via Ghidra decompilation (`ghidra-mcp` on `haloceded.exe`, cross-checked with `haloce.exe`, build 1.0.10) and `maps/bloodgulch.map` tag index `147` (`cyborg_mp`).  
**Scope:** Step-up / stair-traversal mechanics in `FUN_0050eff0`, `FUN_00510ff0`, and `FUN_0050c300`, complete `bipd` tag offset audit, and vertical riser geometry analysis vs. `server/src/game/bsp.ts` & `world.ts`.

---

## 1. Key Finding: No Explicit Step-Up Logic

`haloceded.exe` (`FUN_0050eff0` / `FUN_00510ff0`, `haloce.exe`: `FUN_00560490` / `FUN_00562490`) performs **none** of the following:
- **No** explicit step-up vertical lift pass.
- **No** stair-riser ignore filter (unlike `server/`'s empirical `DEFAULT_STEP_UP_HEIGHT = 0.25`).
- **No** separate vertical floor raycast (unlike `server/`'s empirical `DEFAULT_MAX_STEP_UP = 0.65`).
- **No** `bipd` step-height, stair-smoothing, or slope-sticking tag fields.

Instead, stepping onto low ledges and beveled stairs emerges **purely** from three existing components:
1. **Lower hemisphere (`FUN_0050c300`):** Capsule radius `r = bipd+0x42c = 0.2` (`0x3e4ccccd`), lower hemisphere center at `z + 0.2`, upper hemisphere at `z + h - r` (`h = 0.7` standing / `0.5` crouched).
2. **Sphere-vs-edge TOI (`FUN_004ee4f0` → `FUN_004edf00`):** When the lower hemisphere contacts the top edge of a low riser, the contact normal is `n = normalize(sphereCenterAtTOI - closestPtOnEdge)`.
3. **Iterative 3D slide solver (`FUN_004f00f0`):** Projects remaining displacement onto the edge tangent plane (`v' = v - (v·n)n`), sliding the biped upward and forward over the edge. When `n.z >= cos 45°` (`bipd+0x4d0 = 0x3f3504f3`), `FUN_00510ff0` classifies the contact as walkable/grounded (`airborne = false`).

---

## 2. `bipd` Movement Tag Field Audit (`cyborg_mp`, tag index `147`, `0x91bf68`)

Covers the `bipd` tag offsets read by `FUN_0050eff0`, `FUN_00510ff0`, `FUN_0050c300`, and `FUN_00510d10` (for landing recovery and camera-height offsets `bipd+0x3d4..0x3e4` / `+0x400..0x408`, see [05_landing_fall_damage_and_crouch_camera.md](05_landing_fall_damage_and_crouch_camera.md) and [07_tag_hex_and_runtime_globals_reference.md](07_tag_hex_and_runtime_globals_reference.md)):

| Offset | Type | Raw Hex (`bloodgulch.map`) | Value | Role / Where Read |
| --- | --- | --- | --- | --- |
| `bipd+0x17c` | `uint32` | `0x00008008` | `32776` | Object/biped flags (`bit 0x800` checked in `FUN_0050eff0`) |
| `bipd+0x240` | `float` | `0x00000000` | `0.0` | Movement animation threshold (`0.0 < +0x240 < obj+0xf8` in `FUN_0050eff0`) |
| `bipd+0x2f4` | `uint32` | `0x00000202` | `514` | Biped physics flags (`0x02`, `0x04`, `0x08`, `0x10`, `0x20`, `0x40`, `0x800`, `0x1000` in `FUN_0050eff0` / `FUN_0050c300` / `FUN_00510ff0`) |
| `bipd+0x334` | `float` | `0x00000000` | `0.0` | Flying/free-move forward speed (unused when `bipd+0x2f4 & 4 == 0`) |
| `bipd+0x338` | `float` | `0x00000000` | `0.0` | Flying/free-move sideways/vertical speed |
| `bipd+0x33c` | `float` | `0x00000000` | `0.0` | Flying/free-move acceleration 1 |
| `bipd+0x340` | `float` | `0x00000000` | `0.0` | Flying/free-move acceleration 2 |
| `bipd+0x34c` | `float` | `0x00000000` | `0.0` | Flying/free-move crouch speed scale |
| `bipd+0x364` | `float` | `0x3fa00000` | `1.25` | Downhill max speed multiplier (`SLOPE_DOWN_SCALE`) |
| `bipd+0x370` | `float` | `0x3f266666` | `0.65` | Uphill min speed multiplier (`SLOPE_UP_SCALE`) |
| `bipd+0x3b4` | `float` | `0x3d8f5c29` | `0.07` | Jump upward velocity per tick (`JUMP_VELOCITY_PER_TICK`, read in `FUN_00510d10`) |
| `bipd+0x424` | `float` | `0x3f333333` | `0.7` | Standing collision height (`STANDING_HEIGHT`) |
| `bipd+0x428` | `float` | `0x3f000000` | `0.5` | Crouched collision height (`CROUCH_HEIGHT`) |
| `bipd+0x42c` | `float` | `0x3e4ccccd` | `0.2` | Collision capsule radius (`DEFAULT_BIPED_RADIUS`) |
| `bipd+0x4cc` | `float` | `0x3e2aaaab` | `1/6` (`0.16666667f`) | Crouch transition step per tick (`CROUCH_TRANSITION_PER_TICK`) |
| `bipd+0x4d0` | `float` | `0x3f3504f3` | `0.70710677` (`cos 45°`) | Max walkable floor normal Z (`MAX_WALKABLE_NORMAL_Z`) |
| `bipd+0x4d4` | `float` | `0xbeaf1d43` | `-0.34202012` (`-sin 20°`) | Downhill slope scaling start (`SLOPE_DOWN_START`) |
| `bipd+0x4d8` | `float` | `0xbf3504f3` | `-0.70710677` (`-sin 45°`) | Downhill slope scaling max (`SLOPE_DOWN_MAX`) |
| `bipd+0x4dc` | `float` | `0x3eaf1d43` | `+0.34202012` (`+sin 20°`) | Uphill slope scaling start (`SLOPE_UP_START`) |
| `bipd+0x4e0` | `float` | `0x3f3504f3` | `+0.70710677` (`+sin 45°`) | Uphill slope scaling max (`SLOPE_UP_MAX`) |

**Result:** No stair/step-height, camera-smoothing, or slope-sticking tag fields are read in this pipeline. (Ground-stick downward bias is the hardcoded `0.0078125f` = `1/128` constant in `FUN_00510ff0`.)

---

## 3. Vertical Step Riser Geometry (`r = 0.2`)

For a lower hemisphere of radius `r = 0.2` centered at `z_c = z_floor + r = 0.2` moving horizontally into a vertical step riser of height `h` (`0 < h < r`):
- Vertical delta at edge contact: `Δz = r - h`.
- Contact normal Z component: `n_z = (r - h) / r = 1 - h / r`.

### Walkable Threshold (`n_z >= cos 45°`)
$$1 - \frac{h}{r} \ge \cos 45^\circ \implies h \le 0.2 \times (1 - 0.70710677) \approx 0.0586\text{ wu}$$

### Behavior by Riser Height

| Riser Height `h` (wu) | Initial `n_z` | Walkable Immediately? | `FUN_004ee4f0` + `FUN_004f00f0` Behavior |
| --- | --- | --- | --- |
| `0.05` | `0.75` | Yes (`>= 0.7071`) | Rolls smoothly onto the ledge while staying grounded. |
| `0.0586` | `0.7071` | Boundary (`cos 45°`) | Exact maximum riser that produces a walkable edge normal on first contact. |
| `0.15` | `0.25` | No (`< 0.7071`) | 1-plane slide deflects horizontal velocity (`v_x = 0.075`) upward by `v'_z ≈ +0.01815` wu/tick (`v'_x ≈ +0.00469` wu/tick), lifting the sphere until `z_floor >= 0.0914` where `n_z` reaches `cos 45°` and it rolls over the edge. |
| `0.20` | `0.0` | No | Sphere center equals riser height; hits edge horizontally with zero upward normal. Blocks forward movement (no extra step-up pass). |
| `0.25` | `0.0` | No | Sphere center is below the top edge; hits vertical riser face directly. Blocks forward movement. |

---

## 4. Delta vs. `server/src/game/bsp.ts` & `world.ts` *(Historical Pre-Implementation Snapshot — Now Resolved)*

> **Status:** Empirical `DEFAULT_STEP_UP_HEIGHT` / `DEFAULT_MAX_STEP_UP` filtering has been removed from `WorldState.stepPlayer`, which now uses `resolvePillCollisionSwept`. See [HALO_CE_PHYSICS_SPEC.md](HALO_CE_PHYSICS_SPEC.md) §6.

| Mechanism | Retail `haloceded.exe` | Status |
| --- | --- | --- |
| **Step-up lift / riser filter** | None — emergent lower-hemisphere roll-up only (`r = 0.2`) | ✅ Resolved (`resolvePillCollisionSwept`) |
| **Floor raycast ceiling** | None — no separate vertical floor raycast | ✅ Resolved (removed from `stepPlayer`) |
| **Ground-stick bias** | Hardcoded `0.0078125f` (`1/128`) along `n_ground` before sweep | ✅ Matches |
| **Tall vertical risers (`h >= 0.2`)** | Blocks cleanly unless map geometry uses a beveled/ramp collision plane | ✅ Resolved |

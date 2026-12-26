# Analytical Swept TOI, Iterative Slide Solver & Ledge Fallback

**Status:** Verified via Ghidra decompilation (`ghidra-mcp` on `haloceded.exe`, cross-checked with `haloce.exe`, build 1.0.10)  
**Scope:** `FUN_004ee4f0` (`haloce.exe`: `FUN_005084c0`) and its 3 primitive TOI tests, `FUN_004f00f0` (`haloce.exe`: `FUN_0050a0c0`) iterative 3D contact-plane slide solver, and `FUN_00510ff0` (`0x005117b0..0x005120a8`) ledge/bevel fallback and grounded selection.

---

## 1. Primitive Collection Buffer & `FUN_004ee4f0` (`haloce.exe`: `FUN_005084c0`)

### 1.1 Collected Primitive Buffer Layout (`local_ac08`, `0xac04` bytes)

Allocated on the stack inside `FUN_004f08f0` as `short local_ac08[22018]` (`44,036` bytes) and populated by `FUN_004efd80` (broadphase sphere query radius `param_3 + 0.0625f`).

| Offset | Size | Count / Max | Type | Contents |
| --- | --- | --- | --- | --- |
| `+0x00` | `0x02` | `int16` | `vertCount` | Number of collected vertices (pass 0) |
| `+0x02` | `0x02` | `int16` | `edgeCount` | Number of collected edges (pass 1) |
| `+0x04` | `0x02` | `int16` | `surfCount` | Number of collected surfaces (pass 2) |
| `+0x06` | `0x02` | `int16` | padding | Alignment padding |
| `+0x08` | `0x1c00` | max `256` × `0x1c` | `VertexPrim[]` | Swept sphere-vs-vertex primitives |
| `+0x1c08` | `0x2800` | max `256` × `0x28` | `EdgePrim[]` | Swept sphere-vs-edge primitives |
| `+0x4408` | `0x6800` | max `256` × `0x68` | `SurfacePrim[]` | Swept sphere-vs-convex-polygon primitives |

Every primitive begins with the same **12-byte metadata header** (`+0x00..+0x0b`), copied verbatim to `outHit[8..10]` (`+0x20..+0x2b`) on the winning contact:
- `+0x00`: `uint32 objHandle` (or `0xffffffff` for world BSP)
- `+0x04`: `uint32 bspSurfIndex`
- `+0x08`: `uint8`
- `+0x09`: `uint8`
- `+0x0a`: `uint16`

#### `VertexPrim` (stride `0x1c` = 28 bytes, base `+0x08`)

| Offset | Type | Field |
| --- | --- | --- |
| `+0x00..0x0b` | header | 12-byte object/surface metadata |
| `+0x0c..0x17` | `float[3]` | `pos` (vertex world position) |
| `+0x18` | `float` | `radius` (query sphere/capsule radius) |

#### `EdgePrim` (stride `0x28` = 40 bytes, base `+0x1c08`)

| Offset | Type | Field |
| --- | --- | --- |
| `+0x00..0x0b` | header | 12-byte object/surface metadata |
| `+0x0c..0x17` | `float[3]` | `edgeStart` (endpoint A) |
| `+0x18..0x23` | `float[3]` | `edgeVec` (`B - A`) |
| `+0x24` | `float` | `radius` (query sphere/capsule radius) |

#### `SurfacePrim` (stride `0x68` = 104 bytes, base `+0x4408`)

| Offset | Type | Field |
| --- | --- | --- |
| `+0x00..0x0b` | header | 12-byte object/surface metadata |
| `+0x0c..0x17` | `float[3]` | `normal` (`nx, ny, nz`) |
| `+0x18` | `float` | `d` (plane distance `dot(p, n) = d`) |
| `+0x1c` | `float` | `radius` (query sphere/capsule radius) |
| `+0x20` | `int16` | `projAxis` (dominant normal axis index into `DAT_0055621c`/`DAT_0055621e`) |
| `+0x22` | `uint8` | `projSign` (flip bit for 2D winding order) |
| `+0x24` | `int32` | `vertCount` (number of projected 2D polygon vertices) |
| `+0x28..0x67` | `float[2][<=8]` | `verts2D` (projected polygon loop, stride `8` bytes) |

### 1.2 `FUN_004ee4f0` Pseudocode & Contact Filter

```c
bool swept_toi_query(const PrimBuffer* buf, const float3* start, const float3* disp, ContactHit* out) {
    float bestT = FLT_MAX; // 3.4028235e+38f
    int bestType = -1, bestIdx = -1;
    float4 bestPlane = {0};

    for (int type = 0; type < 3; ++type) {
        int count = buf->counts[type];
        for (int i = 0; i < count; ++i) {
            float t;
            float4 plane;
            bool hit = false;
            if (type == 0)      hit = test_vertex(&buf->verts[i], start, disp, &t, &plane);
            else if (type == 1) hit = test_edge(&buf->edges[i], start, disp, &t, &plane);
            else if (type == 2) hit = test_surface(&buf->surfs[i], start, disp, &t, &plane);

            // Reject hits that do not oppose the displacement vector
            if (hit && t < bestT && dot(plane.xyz, *disp) < -0.0001f) {
                bestT = t;
                bestType = type;
                bestIdx = i;
                bestPlane = plane;
            }
        }
    }

    if (bestType == -1) {
        out->t = 1.0f;
        out->pos = *start + *disp;
        return false;
    }
    out->t = bestT;
    out->pos = *start + bestT * (*disp);
    out->plane = bestPlane;
    out->meta = get_prim_meta(buf, bestType, bestIdx); // 12 bytes
    return true;
}
```

- **No extra skin-width epsilon** exists inside `FUN_004ee4f0`; the capsule radius `r` is baked directly into the primitive tests. The only padding is `0.0625f` (`1/16`) on the broadphase sphere query in `FUN_004efd80`.
- **Contact normal filter:** `dot(normal, disp) < -0.0001f` (`0xb8d1b717`).

### 1.3 Analytical TOI Solvers (`t ∈ [0, 1]`)

1. **Vertex (`FUN_004edd70`):** Sphere vs. point.
   - `d = v - start`, `c = |d|² - r²`.
   - **Initial penetration:** If `c < 0.0f`, sets `t = 0.0f` immediately.
   - Otherwise: `b = dot(d, disp)`. Rejects if `b <= 0.0f`. Let `a = |disp|²`, `disc = b² - a*c`. If `disc >= 0.0f` and `b - sqrt(disc) < a`, sets `t = (b - sqrt(disc)) / a`.
   - Normal: `n = normalize(t * disp - d)` (fallback `(0, 0, 1)` if zero length).
   - Plane distance: `plane.d = dot(v, n) + r`.

2. **Edge (`FUN_004edf00`):** Sphere vs. line segment (`edgeStart`, `edgeVec`, `r`).
   - Computes infinite cylinder quadratic along `edgeVec`:
     - `lenSq = |edgeVec|²`, `dDotE = dot(edgeVec, disp)`, `a = |disp|² * lenSq - dDotE²`.
     - If `a != 0.0f`, solves `[t0, t1] = (fVar4 ± sqrt(disc)) / a`. Rejects if `t0 > 1.0f` or `t1 < 0.0f`, then clamps to `[0, 1]`.
   - Clips `[t0, t1]` against the two axial end-planes `0 <= dot(start + t*disp - edgeStart, edgeVec) <= lenSq`:
     - If `dDotE == 0.0f`: rejects if `dot(start - edgeStart, edgeVec)` is outside `[0, lenSq)`.
     - Else computes entry/exit `t` on both end-planes and tightens `[t0, t1]`; rejects if `t0 >= t1`.
   - Sets `t = t0`. Normal: `normalize((start - edgeStart + t*disp) - projOnEdge)` (fallback `(1, 0, 0)` if zero length).
   - Plane distance: `plane.d = dot(edgeStart, n) + r`.

3. **Surface (`FUN_004ee210`):** Sphere vs. convex polygon (`normal`, `d`, `radius`, 2D projected loop).
   - Initializes `[t0, t1] = [0.0f, 1.0f]`.
   - Slab clip against `0 <= dot(start + t*disp, n) - d <= r`:
     - If `dot(disp, n) == 0.0f`: rejects if initial signed distance is outside `[0, r)`.
     - Else tightens `[t0, t1]` using `t_0 = -sd / dn` and `t_r = -(sd - r) / dn`.
   - Projects `start` and `disp` onto the polygon's dominant 2D plane (`DAT_0055621c` / `DAT_0055621e`) and runs **Cyrus-Beck 2D clipping** against every edge `(p_i -> p_{i+1})` of the convex loop, tightening `[t0, t1]`. Rejects if `t0 >= t1`.
   - Sets `t = t0`, `plane.xyz = surf.normal`, `plane.d = surf.d + surf.radius`.

---

## 2. Iterative 3D Contact-Plane Slide Solver (`FUN_004f00f0` / `haloce.exe`: `FUN_0050a0c0`)

- **Caller:** `FUN_004f08f0`, invoked by `FUN_00510ff0` with `param_5 = 0x10` (**16 iterations max**).
- **Contact Output Buffer:** stride `0x2c` (44 bytes) per hit, up to `16` entries (`local_aef4` / `local_aee4`).
- **Active Plane Set:** up to **3 planes** (`uVar8 ∈ {0, 1, 2, 3}`), indices stored in `short local_74[3]`.
- **Early-Out Threshold:** `|disp.x| < 0.0001f && |disp.y| < 0.0001f && |disp.z| < 0.0001f` (`0x38d1b717`).
- **Remaining Fraction Scaling:** On hit at `t`, remaining unprojected displacement is scaled: `remDisp *= (1.0f - t)`.
- **Plane Projection (Depenetration):** Projects the hit position directly onto the hit plane (`p -= (dot(p, n) - d) * n`). There is **no** extra push-back epsilon.
- **Plane Transitions:**
  1. Always computes 1-plane slide `v' = remDisp - dot(remDisp, n_new) * n_new` (`uVar9 = 1`).
  2. If `uVar8 != 0` and `dot(v', n_prev0) < -0.0001f`: computes crease vector `d = cross(n_new, n_prev0)` (`FUN_004bb460`). If non-zero, projects `remDisp` onto `d` (`uVar9 = 2`) and saves the crease intersection point (`FUN_004f0020`).
  3. If `uVar8 > 1` and `dot(v', n_prev1) < -0.0001f`: calls `FUN_004bb2c0` (3-plane non-coplanar check). If true, sets `v' = (0, 0, 0)`, restores the crease point, and sets `uVar9 = 3` (complete stop).
- **Loop Termination:** Does **not** break immediately on `uVar8 == 3`; instead it terminates at the top of the next iteration via the `< 0.0001f` displacement check or when `hitCount >= param_5` (`16`).
- **Velocity-vs-Displacement Separation:**
  - `remDisp` (`local_4c..44`) is scaled by `(1.0 - t)` on each bounce to compute the **final position** (`param_3`).
  - **Final velocity** (`param_4`) is computed at exit by projecting the **original full-tick input displacement** (`param_1`) against the final active plane set (`case 0`: unchanged; `case 1`: 1-plane slide; `case 2`: 2-plane crease via `FUN_004f00a0`; `case 3`: `(0, 0, 0)`).
- **Synthetic Extra Contact:** If `uVar8 >= 2 && hitCount < param_5`, appends one extra contact entry (`hitCount + 1`) projecting against world up (`PTR_DAT_005a76a8`).

---

## 3. Ledge/Bevel Fallback & Grounded Selection (`FUN_00510ff0`, `0x005117b0..0x005120a8`)

### 3.1 Ledge/Bevel Fallback (`0x005117b0`)

Fires **only** when `FUN_004f08f0` returns `0` contacts (`sVar12 == 0`) **and** the object has a valid previous ground surface index (`param_1[0x24] != -1`):

1. Walks all edges of the previous ground surface in the collision BSP (`DAT_00629438`).
2. Filters adjacent surfaces where `dot(prevNormal, adjNormal) > 0.0f` and signed distance of post-sweep position to `adjPlane > -0.5f * r`.
3. Finds the closest edge to the projected post-sweep position.
4. Accepts the fallback only if:
   - `closestEdgeDistSq <= (2.0f * r)²` (`dist <= 0.4f` for `r = 0.2`),
   - `0.0f < dot(prevNormal, adjNormal) <= 0.053333335f` (`0x3d5a740e` = `1.6f / 30.0f`),
   - `|dot(pos, adjNormal) - (adjD + r)| <= 0.5f * r`.
5. Projects `pos` onto `adjPlane + r`.
6. If `dot(adjNormal, vel) > -0.033333335f` (`0xbd088889` = `-1.0f / 30.0f`), nudges velocity into the plane by `-(dot + 0.033333335f) * adjNormal`.
7. Synthesizes `1` contact (`sVar12 = 1`) using `adjNormal` / `adjPlane`, and sets `param_1[0x2a] = adjSurfIdx`.

### 3.2 Grounded Contact Selection (`0x00511e65..0x005120a8`)

- Iterates over all `sVar12` returned contacts (stride `0x2c`).
- Classifies a contact as walkable (`bVar9 = true`) when `(flags & 0x80) == 0` AND (`local_af51 != 0` OR `(contactFlags & 4) != 0`).
- **Priority:**
  1. Walkable contacts always beat non-walkable contacts.
  2. Among walkable contacts, requires `local_af51 != 0` OR `dot(moveDir2D, contactNormal2D) <= 0.5f`, and selects the contact with the largest `-(dot(vel, contactNormal))`.
  3. Among non-walkable contacts, selects the contact with the highest `normal.z`.
- **Airborne Flag (`obj+0x4cc bit 0`):**
  - If no contact is selected, OR if the selected contact is non-walkable and `normal.z < param_1[0x19]` (`cos 45°`), sets `bit 0` (`airborne = true`) and resets `groundNormal` (`obj+0x514..0x520` / `param_1[0x20..0x23]`) to default.
  - Otherwise clears `bit 0` (`airborne = false`) and writes the chosen contact's `(nx, ny, nz, d)` into `groundNormal`.

---

## 4. Exact Constants Table (`haloceded.exe`)

| Constant | IEEE-754 Hex | Value | Where Used |
| --- | --- | --- | --- |
| Broadphase padding | `0x3d800000` | `0.0625f` (`1/16`) | `FUN_004efd80` sphere query radius |
| Facing/normal filter | `0xb8d1b717` | `-0.0001f` | `FUN_004ee4f0`, `FUN_004f00f0` |
| Early-out epsilon | `0x38d1b717` | `0.0001f` | `FUN_004f00f0` displacement component stop |
| Max bounce iterations | — | `16` (`0x10`) | `FUN_00510ff0` → `FUN_004f08f0` `param_5` |
| Max active planes | — | `3` | `FUN_004f00f0` `local_74[3]` |
| Ledge dot threshold | `0x3d5a740e` | `0.053333335f` (`1.6 / 30`) | `FUN_00510ff0` `0x005117b0` |
| Ledge vel nudge | `0xbd088889` | `-0.033333335f` (`-1.0 / 30`) | `FUN_00510ff0` `0x005117b0` |
| Walkable 2D dot gate | `0x3f000000` | `0.5f` | `FUN_00510ff0` `0x00511e65` |

---

## 5. Delta vs. `server/src/game/bsp.ts` & `world.ts` *(Historical Pre-Implementation Snapshot)*

> **Status:** `WorldState.stepPlayer` now uses `resolvePillCollisionSwept` (analytical closed-form TOI, 16 max bounces, 3 active planes, velocity-vs-displacement separation). See [HALO_CE_PHYSICS_SPEC.md](HALO_CE_PHYSICS_SPEC.md) §6 for current parity status.

| Area | Retail `haloceded.exe` | Current `server/` (`bsp.ts` / `world.ts`) |
| --- | --- | --- |
| **Swept TOI** | Analytical closed-form sphere/capsule vs. vertex, edge, convex polygon (`t ∈ [0, 1]`, `FUN_004ee4f0`) | ✅ `resolvePillCollisionSwept` (closed-form TOI) |
| **Primitive limits** | 256 vertices, 256 edges, 256 surfaces per query (`0x1c` / `0x28` / `0x68` stride) | Unbounded dynamic spatial grid lookup (`floorGrid`, `wallGrid`, `ceilingGrid`) |
| **Slide solver iterations** | Up to `16` bounces per tick (`param_5 = 0x10`), active plane set max `3` | ✅ Up to `16` iterations, max `3` active planes |
| **Velocity vs. pos** | `remDisp` scaled by `(1 - t)` per bounce for position; **original** full-tick `disp` projected on final active planes for output velocity | ✅ Separated in `resolvePillCollisionSwept` |
| **Ledge/bevel fallback** | `0x005117b0` adjacent-edge check (`0 < dot <= 0.053333335f`, `dist <= 2*r`, vel nudge `-0.033333335f`) when `hitCount == 0` | Open (deferred in `AUDIT_REPORT.md` **S-06**) |
| **Grounded selection** | Walks all contacts; prefers walkable with `dot(moveDir2D, n2D) <= 0.5` and max `-(dot(vel, n))` | ✅ Matches `FUN_00510ff0` (`0x00511e65..0x005120a8`) |

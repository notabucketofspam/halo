# Biped-vs-Biped Collision, Pushing & Head-Standing

**Status:** Verified via Ghidra decompilation (`ghidra-mcp` on `haloceded.exe` and `haloce.exe`, build 1.0.10)  
**Scope:** `FUN_004efb00` / `FUN_00509ad0` object type `0` filter, `FUN_004ecca0` / `FUN_00506c70` primitive emission, `FUN_00510ff0` contact post-processing (no soft-push/impulse), head-standing/stacking rules, and multi-player tick ordering.

---

## 1. Address Mapping (`haloce.exe` ↔ `haloceded.exe`)

| `haloce.exe` | `haloceded.exe` | Delta | Role |
| --- | --- | --- | --- |
| `FUN_00509ad0` | `FUN_004efb00` | `+0x19fd0` | Object/scenery collision filter; handles object type `0` (biped) and types `1, 6, 7, 8`. |
| `FUN_00506c70` | `FUN_004ecca0` | `+0x19fd0` | Biped-vs-biped primitive emitter into `FUN_004ee4f0` buffer (`local_ac08`). |
| `FUN_0055d7a0` | `FUN_0050c300` | `+0x514a0` | Computes biped upper sphere center, segment length, and radius (`bipd+0x424..0x42c`). |
| `FUN_005084c0` | `FUN_004ee4f0` | `+0x19fd0` | Analytical swept TOI query over collected vertices, edges, and surfaces. |
| `FUN_00562490` | `FUN_00510ff0` | `+0x514a0` | Biped swept move, grounded selection, and contact object recording (`param_1[0x26]`). |

**Parity verdict:** `FUN_00506c70` (`haloce.exe`) and `FUN_004ecca0` (`haloceded.exe`) are **100% identical** in behavior. No client-only or server-only branches exist.

---

## 2. Object Type `0` Filter Conditions (`FUN_004efb00`)

Before calling `FUN_004ecca0` for an object in the cluster list, `FUN_004efb00` enforces:

1. **Self-skip:** `objHandle != selfHandle` (`this != param_7`).
2. **Hidden / non-collidable flags:**
   - `(*(uint *)(obj + 0x10) & 1) == 0`
   - `(*(uint *)(obj + 0x10) & 0x1000000) == 0`
3. **Dead biped skip:** if `obj_type == 0`, skip when `(*(byte *)(obj + 0x106) & 4) != 0`.
4. **Broadphase bounding-sphere test:** `obj+0xa0..0xa8` center, `obj+0xac` radius vs. query sphere `(param_3, param_4)`.
5. **Collision layer mask:** `(param_1 & (1 << ((obj_type + 8) & 0x1f))) != 0`.
6. **Type `0` extra checks:**
   - If `(param_1 & 0x200000) != 0`, skip when `(*(byte *)(obj + 0x4cc) & 0x10) != 0`.
   - Skip when the biped is seated/attached in a parent vehicle (`*(int *)(obj + 0x11c) != -1 && *(short *)(obj + 0x2f0) != -1`).
7. **No team-based filtering:** Teammates and enemies collide identically.

---

## 3. Primitive Emission (`FUN_004ecca0` / `FUN_00506c70`)

`FUN_004efb00` computes the **Minkowski sum** of the two biped capsules so `FUN_004ee4f0` can sweep a single point:

- `combinedRadius = r_other + r_self` (`0.2 + 0.2 = 0.4` wu for `cyborg_mp`)
- `combinedSegLen = segLen_other + segLen_self`
  - Standing `segLen = 0.7 - 2*0.2 = 0.3` wu
  - Crouched `segLen = 0.5 - 2*0.2 = 0.1` wu
  - Both standing: `0.6` wu; one crouched: `0.4` wu; both crouched: `0.2` wu
- **No extra padding or radius scaling** is applied beyond the Minkowski sum (the broadphase query uses `0.0625f` = `0x3d800000` in `FUN_004efd80`).

### 12-byte Primitive Header
- `+0x00`: `objHandle` (other biped datum handle)
- `+0x04`: `bspSurfIndex` = `0xffffffff`
- `+0x08`: `uint8` = `0`
- `+0x09`: `uint8` = `0xff`
- `+0x0a`: `uint16` = `unaff_DI` (caller register, unused by TOI solver)

### Pseudocode
```c
void emit_biped_capsule(PrimBuffer* buf, float3 topCenter, float combinedSegLen,
                        float combinedRadius, uint32 otherHandle) {
    // Always emit upper sphere vertex (stride 0x1c, offset +0x08)
    if (buf->vertCount < 256) {
        VertexPrim* v = &buf->verts[buf->vertCount++];
        v->header = { otherHandle, 0xffffffff, 0, 0xff, 0 };
        v->pos    = topCenter;
        v->radius = combinedRadius;
    }

    // If capsule has non-zero segment length, emit lower sphere + vertical edge
    if (combinedSegLen > 0.0f) {
        float3 botCenter = { topCenter.x, topCenter.y, topCenter.z - combinedSegLen };

        if (buf->vertCount < 256) {
            VertexPrim* v = &buf->verts[buf->vertCount++];
            v->header = { otherHandle, 0xffffffff, 0, 0xff, 0 };
            v->pos    = botCenter;
            v->radius = combinedRadius;
        }

        // EdgePrim (stride 0x28, offset +0x1c08)
        if (buf->edgeCount < 256) {
            EdgePrim* e = &buf->edges[buf->edgeCount++];
            e->header    = { otherHandle, 0xffffffff, 0, 0xff, 0 };
            e->edgeStart = botCenter;
            e->edgeVec   = { 0.0f, 0.0f, combinedSegLen };
            e->radius    = combinedRadius;
        }
    }
}
```

---

## 4. Soft-Pushing, Impulse Transfer & Head-Standing (`FUN_00510ff0`)

- **No soft-pushing or impulse transfer:** `FUN_00510ff0` treats every other biped as a **static obstacle** during the moving biped's sweep. After `FUN_004f08f0`, it scans the returned `0x2c`-stride contacts for `objHandle != 0xffffffff`, selects the closest-priority object (preferring object type `1` vehicles, breaking ties by largest `|other.vel - self.vel|²`), and writes its handle to `param_1[0x26]`. It does **not** modify the other biped's position or velocity.
- **Head-standing / stacking:** Landing on biped B's upper `VertexPrim` (`z_top`, combined radius `0.4` wu) produces an outward sphere normal `n = normalize(p_hit - p_top)`. When `n.z >= cos 45°` (`0.70710677f`, `0x3f3504f3`, `bipd+0x4d0`), the standard grounded-selection logic in `FUN_00510ff0` clears `airborne` (`obj+0x4cc bit 0 = 0`) and records `groundNormal = n`. Biped A does **not** inherit biped B's velocity; if `n.z < cos 45°`, it slides off.

---

## 5. Multi-Player Tick Ordering

Each biped updates sequentially during the tick against the live `object_table` (`DAT_006c69d0`), so a biped updated later in the same tick immediately sees the updated position of bipeds updated earlier in that tick.

---

## 6. Exact Constants

| Constant | IEEE-754 Hex | Value | Where Used |
| --- | --- | --- | --- |
| `cyborg_mp` radius (`bipd+0x42c`) | `0x3e4ccccd` | `0.2f` | Combined radius `0.4f` (`0x3ecccccd`) |
| Standing height (`bipd+0x424`) | `0x3f333333` | `0.7f` | Standing `segLen = 0.3f` |
| Crouched height (`bipd+0x428`) | `0x3f000000` | `0.5f` | Crouched `segLen = 0.1f` |
| Broadphase padding | `0x3d800000` | `0.0625f` | `FUN_004efd80` |
| Walkable normal Z (`bipd+0x4d0`) | `0x3f3504f3` | `0.70710677f` (`cos 45°`) | Head-standing ground check |

---

## 7. Implementation Plan (`bsp.ts` & `world.ts`)

1. **`world.ts`:** Before calling `resolvePillCollision` for player `i`, collect all other live, unseated players (skip self and dead players) as capsule obstacles with Minkowski-summed `combinedRadius = r_self + r_other` and `combinedSegLen = segLen_self + segLen_other`.
2. **`bsp.ts`:** Test the moving point against each biped obstacle's upper sphere, lower sphere, and vertical cylinder segment (emitting the same outward normals as `VertexPrim` / `EdgePrim`). Feed resulting contact planes into the existing slide solver and grounded-selection check (`n.z >= cos 45°`).
3. **No push-back / impulse:** Do not mutate the other player's position or velocity during player `i`'s sweep.

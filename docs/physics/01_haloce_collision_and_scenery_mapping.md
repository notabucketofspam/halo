# `haloce.exe` ↔ `haloceded.exe` Collision & Scenery Mapping

**Status:** Verified via Ghidra decompilation (`ghidra-mcp` on `haloce.exe` and `haloceded.exe`, build 1.0.10)  
**Scope:** Biped capsule bounds, swept pill collision dispatch, object/scenery filtering, `coll` node transform & BSP traversal, 3-pass contact test, swept TOI entry, and matrix math helpers.

---

## 1. Address Mapping Table

Across the collision subsystem (`FUN_00505290`–`FUN_0050b0a0`), `haloce.exe` sits at a constant **`+0x19fd0`** offset relative to `haloceded.exe`. Across the matrix math helpers (`FUN_004ceba0`–`FUN_004cf1e0`), the offset is **`+0x17080`**.

| `haloce.exe` | `haloceded.exe` | Delta | Role |
| --- | --- | --- | --- |
| `FUN_0055d7a0` | `FUN_0050c300` | `+0x514a0` | Biped capsule bounds / lower- and upper-sphere construction (`bipd+0x424`, `+0x428`, `+0x42c`, flags `bipd+0x2f4`). |
| `FUN_004fa210` | `FUN_004e1090` | `+0x19180` | Get object origin / world position pointer (adds radius `bipd+0x42c` to `z` when `bipd+0x2f4 & 8 == 0`). |
| `FUN_0050a8c0` | `FUN_004f08f0` | `+0x19fd0` | Swept 3D pill collision entry: computes swept bounding sphere midpoint & radius, calls dispatch, then calls slide solver if contacts were collected. |
| `FUN_0050a0c0` | `FUN_004f00f0` | `+0x19fd0` | Iterative 3D contact-plane slide solver (1-plane slide, 2-plane crease, 3-plane concave corner stop). |
| `FUN_00509d50` | `FUN_004efd80` | `+0x19fd0` | Collision dispatch: queries `sbsp` sphere (`param_3 + 0.0625`), runs 3-pass contact test for BSP bit `0x20`, iterates cluster objects when bit `0x80` is set (defaulting mask `0xfff00`). |
| `FUN_00509ad0` | `FUN_004efb00` | `+0x19fd0` | Object/scenery collision filter: skips self, hidden/non-collidable flags (`+0x10 & 1`, `+0x10 & 0x1000000`), dead bipeds (`+0x106 & 4` when type `0`), checks bounding sphere (`+0xa0..0xac`), dispatches type `0` (biped) and types `1, 6, 7, 8` (scenery/vehicles/devices/etc.). |
| `FUN_00508720` | `FUN_004ee750` | `+0x19fd0` | Initializes `coll` query context from object datum (`tag+0x7c` `coll` datum, `obj+0x180` permutation array, `obj+0x1f2` node matrix array offset). Returns `0` if `coll == -1`. |
| `FUN_00508b10` | `FUN_004eeb40` | `+0x19fd0` | Iterates `coll+0x28c` nodes (stride `0x40`, BSP stride `0x60`), selects permutation `min(perm, count - 1)`, inverts `0x34`-stride `real_matrix4x3` node matrix, transforms query sphere into node-local space, queries node BSP, and runs 3-pass contact test. |
| `FUN_005076a0` | `FUN_004ed6d0` | `+0x19fd0` | 3-pass contact test dispatcher: vertices (`+0x202` count), edges (`+0x101` count), surfaces (`+0x00` count). |
| `FUN_00507370` | `FUN_004ed3a0` | `+0x19fd0` | Contact test pass 0: vertices. |
| `FUN_005073f0` | `FUN_004ed420` | `+0x19fd0` | Contact test pass 1: edges. |
| `FUN_00507560` | `FUN_004ed590` | `+0x19fd0` | Contact test pass 2: surfaces. |
| `FUN_00506c70` | `FUN_004ecca0` | `+0x19fd0` | Inner helper: biped-vs-biped pill contact test (called for object type `0`). |
| `FUN_00506da0` | `FUN_004ecdd0` | `+0x19fd0` | Inner helper (contact collection). |
| `FUN_005071b0` | `FUN_004ed1e0` | `+0x19fd0` | Inner helper (contact collection). |
| `FUN_005084c0` | `FUN_004ee4f0` | `+0x19fd0` | Swept TOI / collision geometry test entry: iterates 3 primitive lists (vertices stride `0x1c`, edges stride `0x28`, surfaces stride `0x68`), selects minimum `t` where `dot(normal, disp) < -0.0001`. |
| `FUN_00505290` | `FUN_004eb2c0` | `+0x19fd0` | BSP sphere query. |
| `FUN_0050adc0` | `FUN_004f0df0` | `+0x19fd0` | Special path for object bitmask `(1 << type) & 2` with `param_1 & 0x400000`. |
| `FUN_0050b0a0` | `FUN_004f10d0` | `+0x19fd0` | Special contact test paired with `FUN_0050adc0` / `FUN_004f0df0`. |
| `FUN_004ceba0` | `FUN_004b7b20` | `+0x17080` | `real_matrix4x3` inverse (used for node transform inversion). |
| `FUN_004cee10` | `FUN_004b7d90` | `+0x17080` | Euler angles `(yaw, pitch, roll)` to `real_matrix4x3`. |
| `FUN_004cf1e0` | `FUN_004b8160` | `+0x17080` | Transform point/sphere by `real_matrix4x3` (returns scale factor in `local_54[0]`). |

---

## 2. Call Graph

```mermaid
flowchart TD
    A["FUN_0050a8c0 / FUN_004f08f0<br/>(swept pill entry)"] --> B["FUN_00509d50 / FUN_004efd80<br/>(collision dispatch)"]
    A --> C["FUN_0050a0c0 / FUN_004f00f0<br/>(3D contact-plane slide)"]
    B --> D["FUN_00505290 / FUN_004eb2c0<br/>(BSP sphere query)"]
    B --> E["FUN_005076a0 / FUN_004ed6d0<br/>(3-pass contact test)"]
    B --> F["FUN_00509ad0 / FUN_004efb00<br/>(object filter: types 0, 1, 6, 7, 8)"]
    F --> G["FUN_0055d7a0 / FUN_0050c300<br/>(biped capsule bounds)"]
    F --> H["FUN_00506c70 / FUN_004ecca0<br/>(biped-vs-biped test)"]
    F --> I["FUN_00508720 / FUN_004ee750<br/>(coll context init)"]
    F --> J["FUN_00508b10 / FUN_004eeb40<br/>(coll node transform + BSP)"]
    J --> K["FUN_004ceba0 / FUN_004b7b20<br/>(matrix invert)"]
    J --> L["FUN_004cf1e0 / FUN_004b8160<br/>(transform sphere)"]
    J --> D
    J --> E
    E --> M["FUN_00507370 / FUN_004ed3a0<br/>(vertices)"]
    E --> N["FUN_005073f0 / FUN_004ed420<br/>(edges)"]
    E --> O["FUN_00507560 / FUN_004ed590<br/>(surfaces)"]
```

---

## 3. Key Struct Offsets & Constants Observed in Decompilation

- **Capsule Bounds (`FUN_0055d7a0` / `FUN_0050c300`):**
  - Tag `bipd+0x2f4` bit `0x08`: if clear, shifts lower sphere center `z` up by `bipd+0x42c` (`r = 0.2`).
  - Tag `bipd+0x2f4` bit `0x10`: if clear and `(obj+0x218 != -1 || obj+0x10 & 0x400000 != 0)`, computes capsule segment length:
    `((bipd+0x428 - bipd+0x424) * obj+0x50c + bipd+0x424) - (2.0 * bipd+0x42c)`.
    Otherwise segment length is `0.0` (single sphere of radius `bipd+0x42c`).
- **Swept Sphere Padding (`FUN_00509d50` / `FUN_004efd80`):**
  - Adds `0.0625` (`1/16`) to the broadphase sphere query radius (`param_3 + 0.0625`).
- **Object Filter Bitmask (`FUN_00509ad0` / `FUN_004efb00`):**
  - Tests `param_1 & (1 << ((obj_type + 8) & 0x1f))`.
  - Handles type `0` (biped) and types `1, 6, 7, 8` (scenery/objects with `coll` geometry).
  - Object bounding sphere at `obj+0xa0..0xa8` with radius `obj+0xac`.
  - Linked list traversal via child `obj+0x118` and sibling `obj+0x114`.
- **`coll` Node Iteration (`FUN_00508b10` / `FUN_004eeb40`):**
  - Nodes array at `coll+0x290`, count at `coll+0x28c`, stride `0x40`.
  - Region index at `node+0x20` (`int16`), permutation byte from `obj+0x180 + region`.
  - Node BSP array at `node+0x38`, count at `node+0x34`, stride `0x60`.
  - Object `real_matrix4x3` node matrix array offset at `obj+0x1f2`, stride `0x34`.
- **Swept TOI (`FUN_005084c0` / `FUN_004ee4f0`):**
  - Rejects hits whose contact normal satisfies `dot(normal, disp) >= -0.0001`.
  - Primitive strides: vertices `0x1c` (offset `+0x08`), edges `0x28` (offset `+0x1c08`), surfaces `0x68` (offset `+0x4408`).

---

## 4. Parity Verdict: `haloce.exe` vs `haloceded.exe`

**Exact 1:1 behavioral parity.** Across every decompiled function in the collision, pill construction, BSP traversal, scenery filtering, node transform, and swept TOI chain:
- Radius, height, sphere offsets, and `bipd+0x2f4` flags are identical.
- Broadphase `0.0625` sphere padding, `0xfff00` default mask, and object-type bitmask (`0, 1, 6, 7, 8`) are identical.
- `coll` node permutation clamping, `0x34`-stride `real_matrix4x3` inversion, and sphere transformation are identical.
- Contact normal selection (`dot(normal, disp) < -0.0001`) and 3-pass contact ordering (vertices → edges → surfaces) are identical.
- **No** client-only or server-only branches (no prediction flags, network interpolation, or extra scenery padding) exist in this pipeline.

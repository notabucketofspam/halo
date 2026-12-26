# Landing Recovery, Fall Damage & Crouch Camera Height

**Status:** Verified via Ghidra decompilation (`ghidra-mcp` on `haloceded.exe`, build 1.0.10) and `.map` inspection of `maps/bloodgulch.map` (`cyborg_mp` tag index `147`, `matg` file offset `0x00C59B0C`).  
**Scope:** Runtime landing state (`obj+0x508`, `obj+0x4d0`, `obj+0x4d1`), hard-landing movement lock (`param_1[0x12] = 1.0f`), fall-damage velocity thresholds (`matg` `falling_damage`), `bipd` standing/crouched camera-height offsets, and `local_614` crouch-shift behavior.

---

## 1. Landing Recovery State Machine (`obj+0x508`, `obj+0x4d0`, `obj+0x4d1`)

### Runtime Struct Offsets

| Offset | Type | Field / Role | Notes |
| --- | --- | --- | --- |
| `obj+0x4d0` | `int8` | `landing_timer` | Ticks elapsed since landing; reset to `0` in `FUN_00510ac0`, incremented in `FUN_00510bb0`. |
| `obj+0x4d1` | `int8` | `landing_duration` | Recovery duration in ticks (`(char)FUN_005498fc()`, ftol result); ends recovery when `obj+0x4d0 >= obj+0x4d1`. |
| `obj+0x508` (`puVar4[0x142]`) | `int16` | `landing_type` | `-1` (`0xffff`) = none, `0` = soft landing, `1` = hard landing. |

### Call Flow (`haloceded.exe`)

1. **`FUN_0050eff0` (lines 523–526):** After `FUN_00510ff0` returns impact speed `local_588`, if `local_588 > 0.0`, calls `FUN_00510ac0(bipd_tag, local_588)`.
2. **`FUN_00510ac0` (landing trigger):**
   ```c
   float soft_vel = *(float *)(bipd + 0x3dc) * 0.033333335f; // 1.5 * 1/30 = 0.05 wu/tick
   float hard_vel = *(float *)(bipd + 0x3e0) * 0.033333335f; // 5.0 * 1/30 = 0.16666667 wu/tick
   float max_vel  = *(float *)(bipd + 0x3e4) * 0.033333335f; // 8.0 * 1/30 = 0.26666667 wu/tick

   if (soft_vel <= impact_speed) {
       float range = (hard_vel <= impact_speed)
           ? (max_vel - hard_vel)
           : (hard_vel - soft_vel);
       if (range > 0.0f) {
           obj->landing_type     = (ushort)(hard_vel <= impact_speed); // obj+0x508: 0=soft, 1=hard
           obj->landing_timer    = 0;                                  // obj+0x4d0
           obj->landing_duration = (char)FUN_005498fc();               // obj+0x4d1
       }
   }
   ```
3. **`FUN_0050eff0` (lines 152–158):** On subsequent ticks, if `(short)obj[0x142] == 1` (hard landing):
   - Sets `local_610 = local_60c = local_608 = 0.0f` and `local_604` (`param_1[0x12]`) = `1.0f` (`0x3f800000`), jumping directly to `LAB_0050fa87` (skipping throttle/desired velocity calculations while still stepping the crouch ramp).
   - In `FUN_00510ff0`, `(1.0 - param_1[0x12])` evaluates to `0.0f`, zeroing desired horizontal speed during grounded movement until recovery ends.
4. **`FUN_0050b0c0` → `FUN_00510bb0` (tick down):**
   - While grounded and `(short)obj+0x508 != -1`, `FUN_00510bb0` increments `obj+0x4d0`.
   - When `obj+0x4d0 >= obj+0x4d1`, resets `obj+0x508 = -1` (`0xffff`).
   - Triggers landing sound/effect (`FUN_005125b0(5, 0/1)`) when `landing_timer == 2` or (`landing_type == -1 && landing_duration < 2`).

---

## 2. Fall Damage (`FUN_00510510` & `matg` `falling_damage`)

Called at `FUN_0050eff0` line 558 (`FUN_00510510(obj_handle, local_588)`). Reads `matg` `falling_damage` reflexive at `matg+0x188` (`ptr +0x18c`; in `bloodgulch.map`: `count = 1`, `ptr = 0x408490B8`, file offset `0x00C5AA2C`).

| Reflexive Offset | Raw Hex (`bloodgulch.map`) | Value (wu/tick) | Role in `FUN_00510510` |
| --- | --- | --- | --- |
| `fd+0x8c` | `0x3EAF9E10` | `0.3430028` | Max falling velocity check against `-vz` (`(float)puVar8[0x1c] < -*(float *)(iVar4 + 0x8c)`) for `distance_damage` (`fd+0x38`). |
| `fd+0x90` | `0x3E15C45D` | `0.1462569` | Minimum impact speed (`harmful_falling_velocity`) to apply `falling_damage` (`fd+0x1c`). |
| `fd+0x94` | `0x3E53CD76` | `0.2068385` | Impact speed (`fatal_falling_velocity`) where damage scale clamps to `1.0`. |

```c
if (impact_speed > fd->harmful_falling_velocity) {
    float scale = (impact_speed - fd->harmful_falling_velocity)
                / (fd->fatal_falling_velocity - fd->harmful_falling_velocity);
    scale = clamp(scale, 0.0f, 1.0f);
    apply_damage(fd->falling_damage_tag, obj_handle, scale);
} else if (obj->vz < -fd->max_falling_velocity) {
    apply_damage(fd->distance_damage_tag, obj_handle, 1.0f);
}
```

---

## 3. `bipd` Landing & Camera-Height Tag Constants (`bloodgulch.map`, `cyborg_mp`, index `147`)

Tag data pointer `0x4050A5F4`, file offset `0x0091BF68`.

| Tag Offset | Raw Hex (IEEE-754 f32) | Value | Meaning |
| --- | --- | --- | --- |
| `bipd+0x3DC` | `0x3FC00000` | `1.5` | `soft_landing_velocity` (wu/s; `0.05` wu/tick) |
| `bipd+0x3E0` | `0x40A00000` | `5.0` | `hard_landing_velocity` (wu/s; `0.16666667` wu/tick) |
| `bipd+0x3E4` | `0x41000000` | `8.0` | `maximum_fall_velocity` (wu/s; `0.26666667` wu/tick) |
| `bipd+0x400` | `0x3F1EB852` | `0.62` | `standing_camera_height` (wu) |
| `bipd+0x404` | `0x3EB33333` | `0.35` | `crouching_camera_height` (wu) |
| `bipd+0x408` | `0x3E4CCCCD` | `0.2` | `crouch_transition_time` (seconds; `6` ticks at 30 Hz, derived step `bipd+0x4cc = 1/6`) |
| `bipd+0x424` | `0x3F333333` | `0.7` | `standing_collision_height` (wu) |
| `bipd+0x428` | `0x3F000000` | `0.5` | `crouching_collision_height` (wu) |
| `bipd+0x42C` | `0x3E4CCCCD` | `0.2` | `collision_radius` (wu) |

Camera height interpolates linearly using `obj+0x50c` (`crouchScale`):
```c
float cameraZ = pos.z + standing_camera_height * (1.0f - crouchScale) + crouching_camera_height * crouchScale;
```

---

## 4. `local_614` Crouch-Shift Edge Cases (`FUN_0050eff0` / `FUN_00510ff0`)

In `FUN_0050eff0` (lines 411–413):
```c
if ((0.01 < ABS(fVar17)) && ((puVar4[0x133] & 1) != 0)) {
    local_614 = (*(float *)((int)this + 0x424) - *(float *)((int)this + 0x428)) * fVar17;
}
```
- **Exact threshold:** `0.01 < ABS(fVar17)` (strict inequality `> 0.01`).
- **Grounded gating:** Strictly gated on `(puVar4[0x133] & 1) != 0` (`obj+0x4cc` bit 0 = airborne). `local_614` is **never** applied while grounded.
- **No clamping:** `FUN_0050eff0` does not clamp `local_614`, and `FUN_00510ff0` simply adds `param_1[0xe]` (`local_614`) into `sweepDisp.z` before the sweep (line 318) and subtracts it back out of `outVel.z` after the sweep (line 620). Any ceiling/floor collision during a partial crouch transition is handled purely by the swept capsule test in `FUN_004f08f0` + `FUN_004f00f0`.

---

## 5. Delta vs. `server/src/game/world.ts` *(Historical Pre-Implementation Snapshot — Now Resolved)*

> **Status:** All items below are now implemented in `server/src/game/world.ts`; see [HALO_CE_PHYSICS_SPEC.md](HALO_CE_PHYSICS_SPEC.md) §6.

| Mechanism | Retail `haloceded.exe` | Status |
| --- | --- | --- |
| Hard-landing recovery (`obj+0x508 == 1`) | Zeroes desired horizontal speed (`param_1[0x12] = 1.0f`) for `obj+0x4d1` ticks | ✅ Resolved |
| Fall damage (`FUN_00510510`) | Linear scale between `0.1462569` and `0.2068385` wu/tick (`matg+0x188`, `ptr +0x18c`) | ✅ Resolved |
| Camera height (`bipd+0x400/0x404`) | `0.62` standing, `0.35` crouched, interpolated by `crouchScale` | ✅ Resolved |
| `local_614` airborne crouch-shift | `ABS(deltaCrouch) > 0.01 && airborne`, unclamped, folded before sweep & subtracted after | ✅ Matches |

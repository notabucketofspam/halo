# 11 — Vehicles: Tag Layouts, Seat Entry/Exit, 30 Hz Physics, Splatters & Network Sync

**Status:** Verified reference specification; implemented in `server/` (Phases 9A–9B). See [HALO_CE_PHYSICS_SPEC.md](HALO_CE_PHYSICS_SPEC.md) §6.  
**Target:** Halo: Combat Evolved PC Retail / Dedicated Server (`haloceded.exe` / `haloce.exe`, build 1.0.10 / `bloodgulch.map`)  
**Companion Specs:** [HALO_CE_PHYSICS_SPEC.md](HALO_CE_PHYSICS_SPEC.md), [HALO_CE_NETWORK_SPEC.md](../network/HALO_CE_NETWORK_SPEC.md)

---

## 1. `scnr` Vehicle Spawns & `vehi` / `phys` Tag Layouts (`maps/bloodgulch.map`)

### 1.1 `scnr` Vehicle Placements & Palette

| Reflexive | Offset | Stride | Blood Gulch Count | File Offset |
| --- | --- | --- | --- | --- |
| `vehicles` (placements) | `scnr+0x240` | `0x78` (120 B) | `28` | `0x8835f8` |
| `vehicle_palette` | `scnr+0x24c` | `0x30` (48 B) | `5` | `0x884318` |

**Placement Layout (`scnr+0x240`, stride `0x78`):**

| Offset | Type | Field | Notes |
| --- | --- | --- | --- |
| `+0x00` | `int16` | `type_index` | Index into `scnr+0x24c` `vehicle_palette` |
| `+0x02` | `int16` | `name_index` | Index into `scnr` object names |
| `+0x04` | `uint16` | `not_placed_flags` | Skip spawn if bit `0` (`0x0001`) is set |
| `+0x06` | `uint16` | `desired_permutation` | Model permutation index |
| `+0x08..+0x10` | `float[3]` | `position` (`x, y, z`) | World-space spawn coordinates |
| `+0x14..+0x1c` | `float[3]` | `rotation` (`yaw, pitch, roll`) | Euler angles in radians |
| `+0x20..+0x3f` | `uint16[]` | multiplayer spawn / gametype flags | All `0x0000` on Blood Gulch default placements (`0`, `2`, `6`, `8`, `18`, `20`) |

**Blood Gulch `vehicle_palette` (`scnr+0x24c`, 5 entries):**

| `type_index` | Tag Datum | Tag Name |
| --- | --- | --- |
| `0` | `0xe3d40260` | `vehicles\warthog\mp_warthog` |
| `1` | `0xe45702e3` | `vehicles\scorpion\scorpion_mp` |
| `2` | `0xe4b70343` | `vehicles\ghost\ghost_mp` |
| `3` | `0xe5050391` | `vehicles\rwarthog\rwarthog` |
| `4` | `0xe54003cc` | `vehicles\banshee\banshee_mp` |

*(Blood Gulch also contains `vehicles\c gun turret\c gun turret_mp` `[1781]` `0xe86906f5` in the tag table, not in the default vehicle palette.)*

### 1.2 `vehi` Tag Layout & Blood Gulch Constants

`vehi` inherits from `obje` and `unit`. The `phys` tag reference is at `obje+0x80` (`tag4 = 'phys'`, `datum` at `+0x8c`), and the `seats` reflexive is at `unit+0x2e4` (stride `0x11c`).

**Vehicle Type Enum (`vehi+0x2f4`, `int16`):**
- `0` = `human_tank` (Scorpion)
- `1` = `human_jeep` (Warthog / Rocket Warthog)
- `2` = `human_boat`
- `3` = `human_plane`
- `4` = `alien_scout` (Ghost)
- `5` = `alien_fighter` (Banshee)
- `6` = `turret`

| Field | Offset | Warthog `[608]` (`0xaa71f8`) | Scorpion `[739]` (`0xad4e78`) | Ghost `[835]` (`0xaf08bc`) | Banshee `[972]` (`0xb2426c`) |
| --- | --- | --- | --- | --- | --- |
| `flags` (`uint32`) | `+0x2f0` | `0x00000cd1` | `0x000008d1` | `0x000029c5` | `0x00001984` |
| `type` (`int16`) | `+0x2f4` | `1` (`human_jeep`) | `0` (`human_tank`) | `4` (`alien_scout`) | `5` (`alien_fighter`) |
| `max_forward_speed` (wu/tick) | `+0x2f8` | `0x3e8ccccd` (`0.275000`) | `0x3e0f5c29` (`0.140000`) | `0x3e666666` (`0.225000`) | `0x3e6147ae` (`0.220000`) |
| `max_reverse_speed` (wu/tick) | `+0x2fc` | `0x3df5c28f` (`0.120000`) | `0x3df5c28f` (`0.120000`) | `0x00000000` (`0.000000`) | `0x3cf5c28f` (`0.030000`) |
| `speed_acceleration` (wu/tick²) | `+0x300` | `0x3b378034` (`0.002800`) | `0x3b03126f` (`0.002000`) | `0x3ba3d70a` (`0.005000`) | `0x3c03126f` (`0.008000`) |
| `speed_deceleration` (wu/tick²) | `+0x304` | `0x3c343958` (`0.011000`) | `0x3bc49ba6` (`0.006000`) | `0x00000000` (`0.000000`) | `0x3c83126f` (`0.016000`) |
| `max_left_turn` (deg) | `+0x308` | `0x41f00000` (`30.000000`) | `0x00000000` (`0.000000`) | `0x00000000` (`0.000000`) | `0x3fc90ff9` (`1.570800` rad) |
| `max_right_turn` (deg) | `+0x30c` | `0xc1f00000` (`-30.000000`) | `0x00000000` (`0.000000`) | `0x00000000` (`0.000000`) | `0x00000000` (`0.000000`) |
| `turn_rate` (deg/s) | `+0x310` | `0x3f800000` (`1.000000`) | `0x40000000` (`2.000000`) | `0x00000000` (`0.000000`) | `0x00000000` (`0.000000`) |
| `seats` count | `+0x2e4` | `3` | `5` | `1` | `1` |

**Verified `seats` (`unit+0x2e4`, stride `0x11c`):**
- **Warthog:** `[0]` `W-driver` (`flags=0x00000014`), `[1]` `W-passenger` (`flags=0x00000060`), `[2]` `W-gunner` (`flags=0x00000198`)
- **Scorpion:** `[0]` `scorpion-driver` (`flags=0x0000001c`), `[1]` `scorpionLF` (`0x200`), `[2]` `scorpionRF` (`0x200`), `[3]` `scorpionLB` (`0x200`), `[4]` `scorpionRB` (`0x200`)
- **Ghost:** `[0]` `G-driver` (`flags=0x0000001c`)
- **Banshee:** `[0]` `B-driver` (`flags=0x0000001c`)

### 1.3 `phys` Tag Layout & Blood Gulch IEEE-754 Hex Table

Verified in `maps/bloodgulch.map`:
- `phys+0x5c`: `inertial_matrix_and_inverse` reflexive (count = `2`)
- `phys+0x68`: `powered_mass_points` reflexive (stride `0x80`)
- `phys+0x74`: `mass_points` reflexive (stride `0x80`)

| Field | Offset | Warthog `[638]` (`0xab8a18`) | Scorpion `[754]` (`0xae25cc`) | Ghost `[853]` (`0xaf83c8`) | Banshee `[983]` (`0xb2fb20`) |
| --- | --- | --- | --- | --- | --- |
| `radius` | `+0x00` | `0xbf800000` (`-1.0`) | `—` | `—` | `—` |
| `moment_scale` | `+0x04` | `0x3f800000` (`1.0`) | `—` | `—` | `—` |
| `mass` | `+0x08` | `0x459c4000` (`5000.0`) | `0x469c4000` (`20000.0`) | `0x44fa0000` (`2000.0`) | `0x457a0000` (`4000.0`) |
| `gravity_scale` | `+0x1c` | `0x3f800000` (`1.0`) | `0x3f800000` (`1.0`) | `0x3f800000` (`1.0`) | `0x3f800000` (`1.0`) |
| `ground_friction` | `+0x20` | `0x3e6b851f` (`0.23`) | `0x3e4ccccd` (`0.20`) | `0x3e4ccccd` (`0.20`) | `0x3e4ccccd` (`0.20`) |
| `ground_depth` | `+0x24` | `0x3e19999a` (`0.15`) | `0x3e800000` (`0.25`) | `0x3e19999a` (`0.15`) | `0x3e19999a` (`0.15`) |
| `ground_damp_frac` | `+0x28` | `0x3d4ccccd` (`0.05`) | `0x3d4ccccd` (`0.05`) | `0x3d4ccccd` (`0.05`) | `0x3d4ccccd` (`0.05`) |
| `ground_normal_k1` | `+0x2c` | `0x3f3504f7` (`0.707107`) | `0x3f3504f7` (`0.707107`) | `0x3f3504f7` (`0.707107`) | `0x3f3504f7` (`0.707107`) |
| `ground_normal_k0` | `+0x30` | `0x3f000000` (`0.50`) | `0x3f000000` (`0.50`) | `0x3f000000` (`0.50`) | `0x3f000000` (`0.50`) |
| `air_friction` | `+0x48` | `0x3ba3d70a` (`0.005`) | `0x3a83126f` (`0.001`) | `0x3b23d70a` (`0.0025`) | `0x3ba3d70a` (`0.005`) |
| `powered_mass_points` | `+0x68` | `2` (`front`, `back`) | `2` (`left`, `right`) | `2` (`front/back antigrav`) | `2` (`body/wing antigrav`) |
| `mass_points` | `+0x74` | `15` (4 tires + 11 hull) | `18` (treads + hull) | `5` (hull + wings) | `22` (canopy + hull + wings) |

**Antigravity `powered_mass_points` (`flags = 0x00000040`, offset `+0x24..+0x38`):**

| Vehicle | PMP | `ag_strength` (`+0x24`) | `ag_offset` (`+0x28`) | `ag_height` (`+0x2c`) | `ag_damp_frac` (`+0x30`) | `ag_normal_k1` (`+0x34`) | `ag_normal_k0` (`+0x38`) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Ghost | `front antigrav` | `0x3fc00000` (`1.5`) | `0x00000000` (`0.0`) | `0x3f400000` (`0.75`) | `0x3ca3d70a` (`0.02`) | `0x3f000000` (`0.5`) | `0x3e8483ed` (`0.258819`) |
| Ghost | `back antigrav` | `0x3fc00000` (`1.5`) | `0x00000000` (`0.0`) | `0x3f400000` (`0.75`) | `0x3ca3d70a` (`0.02`) | `0x3f000000` (`0.5`) | `0x3e8483ed` (`0.258819`) |
| Banshee | `body antigrav` | `0x3f800000` (`1.0`) | `0x00000000` (`0.0`) | `0x3f400000` (`0.75`) | `0x3c23d70a` (`0.01`) | `0x3dcccccd` (`0.1`) | `0x00000000` (`0.0`) |
| Banshee | `wing antigrav` | `0x3f800000` (`1.0`) | `0x00000000` (`0.0`) | `0x3e800000` (`0.25`) | `0x3c23d70a` (`0.01`) | `0x3dcccccd` (`0.1`) | `0x00000000` (`0.0`) |

---

## 2. Seat Entry, Exit & Biped Attachment (`haloceded.exe` String Anchors)

Confirmed string anchors in `haloceded.exe`:
- `0x0055e26c`: `unit_enter_vehicle`
- `0x0055e210`: `unit_exit_vehicle`
- `0x0055e128`: `vehicle_driver`
- `0x0055e118`: `vehicle_gunner`
- `0x0055e138`: `vehicle_riders`
- `0x00565f00`: `message_server_player_exit_vehicle_packet`

**Client/Server Input Flow:**
- Client sends action key (`control_flags` bit `6` = `0x0040`, `action`) in `0x0d`.
- Server validates nearby vehicle seat / flipped state and broadcasts `0x0a` (action types `8`/`9` = enter vehicle, `11` = flip) and `0x09` (`[object_index, boolean is_exiting]`, `10`b) / `0x08` (player→biped/vehicle bind).
- While seated, the biped's parent handle (`obj+0x11c`) references the vehicle datum and `obj+0x2f0` holds the seat index. Driver controls route throttle/steering from `0x0d` into the vehicle's `powered_mass_points`; gunner/passenger seats route aim/fire without driving the hull.

**Verified `haloceded.exe` Function Addresses:**

| Symbol / Role | Address | Notes |
| --- | --- | --- |
| `hs_unit_enter_vehicle` (script wrapper) | `0x00476530` | Table entry `0x005523c8` (string `0x0055e26c`); calls `0x0051bcd0(unit, vehicle, seat_label)` |
| `unit_enter_vehicle` | `0x0051bcd0` | Exits current seat if already seated, matches `seat_label` via `_stricmp(label, seat+0x04)` over `vehi+0x2e4`/`0x2e8` (stride `0x11c`), checks availability (`0x0051eba0`, `0x00517170`), then calls `0x00518900` |
| `unit_attach_to_seat` | `0x00518900` | Inner seat-attachment routine called by `0x0051bcd0` |
| `hs_unit_exit_vehicle` (script wrapper) | `0x00476690` | Table entry `0x00552454` (string `0x0055e210`); calls `0x0051d580` with `unit_datum` in `EAX` |
| `unit_exit_vehicle` | `0x0051d580` | Handles both animated exit (`obj+0xb4 != 1`) and immediate exit (`obj+0xb4 == 1`) |

**Verified Runtime Object Offsets & Seat Exit Placement:**
- `obj+0x11c` (`puVar[0x47]`): parent vehicle handle (`0xffffffff` when unseated).
- `obj+0x2f0` (`(int16)puVar[0xbc]`): seat index (`-1` / `0xffff` when unseated).
- `obj+0x324` / `obj+0x328` (`puVar[0xc9]` / `puVar[0xca]`): occupant/driver reference handles (cleared to `0xffffffff` on exit).
- `obj+0x32c` / `obj+0x330` (`puVar[0xcb]` / `puVar[0xcc]`): last vehicle handle and `game_time_globals->elapsed_ticks` timestamp written on exit.
- `obj+0x2a7`: animation state byte (set to `2` on immediate exit); `veh+0x2a3` set to `0x1b` on animated exit.
- On immediate exit, `unit_exit_vehicle` resolves the seat marker transform via `FUN_004e0810(parent, seat+0x24, out_matrix, 1)`, computes the delta from the unit's current bounding center (`+0x28..+0x30`), subtracts biped center height (`local_cc`), detaches via `FUN_004e0da0`, clears `obj+0x2f0 = -1`, updates position/orientation via `FUN_004df9f0`, and wakes physics via `FUN_004e2a40`.
- For animated exit, it checks `FUN_00517bf0`, triggers the seat exit animation (`FUN_004c1ac0` + `FUN_00520b10`), clears collision bit `0` on `obj+0x10`, and notifies `FUN_0042c380`.

**Verified Flip Mechanics (`FUN_00522e40`):**
- **Runtime Flip State (`obj+0x4cc..0x4d2`):**
  - `obj+0x4cc` (`puVar3[0x133]`): vehicle flags bitfield — bit `4` (`0x0010`) = flip in progress.
  - `obj+0x4d1` (`char`): flip direction (`1`–`4`).
  - `obj+0x4d2` (`uint8`): flip timer (increments by `1` per tick; aborts when `> 0x1d` = `29`, i.e., **30 ticks / 1.0 s** max duration).
- **Upright Termination Threshold:** Flip stops early and clears `obj+0x4d1`, `obj+0x4d2`, and `obj+0x4cc &= ~0x10` once `up.z >= 0.9f` (`0x3f666666`, `puVar3[0x22]`).
- **Flip Angular Velocity Impulse (per tick while active):**
  ```c
  float dir_sign = (flip_dir == 2 || flip_dir == 4) ? 0.3f : -0.3f; // 0x3e99999a / 0xbe99999a
  float axis[3] = (flip_dir == 4 || flip_dir == 3)
      ? cross(up, forward)   // FUN_004052d0(up, forward)
      : forward;
  float rate = clamp(up.z * -2.0f, vehi->flip_min [0x340], vehi->flip_max [0x344]) * dir_sign;
  if (flip_dir == 2 || flip_dir == 1) {
      axis = cross(up, forward) + (-forward.z) * (forward x up);
  }
  veh.ang_vel = axis * rate;
  if (vehi->type == 0 /* human_tank */) {
      veh.vel = forward * dot(veh.vel, forward);
  } else if (vehi->type == 5 /* alien_fighter */) {
      veh.vel.z = max(veh.vel.z, -0.01f); // 0xbc23d70a
  }
  flip_timer += 1;
  ```
- **Note:** `0x00565f00` (`message_server_player_exit_vehicle_packet`) has no direct code xrefs in `haloceded.exe`. `unit_exit_vehicle` (`0x0051d580`) has a single direct xref from `hs_unit_exit_vehicle` (`0x004766be`).

---

## 3. 30 Hz Vehicle Physics, Collision & Splatters

- **Simulation Rate:** Fixed `30 Hz` (`TICK_DT = 1/30`, `0x3d088889`).
- **Mass-Point Integration (Pseudocode):**
  ```text
  for each mass_point mp in phys.mass_points:
      world_pos = veh.pos + veh.rot * mp.position
      point_vel = veh.vel + cross(veh.ang_vel, world_pos - veh.pos)
      if mp.pmp_index >= 0 and (pmp.flags & 0x40):  // antigravity (Ghost, Banshee)
          dist = raycast_ground(world_pos, down, pmp.ag_height)
          if dist < pmp.ag_height:
              apply_spring_damp(pmp.ag_strength, pmp.ag_height - dist, pmp.ag_damp_frac)
      if collides_with_world(world_pos, mp.radius):
          apply_ground_friction(phys.ground_friction, phys.ground_damp_frac)
  integrate(veh.vel, veh.ang_vel, phys.gravity_scale, phys.air_friction)
  ```
- **Class Behavior:**
  - **Warthog (`human_jeep`):** 4 wheel `mass_points` (`mp[11..14]`) linked to `front`/`back` `powered_mass_points` (`flags=0x1`), high turn angle (`±30.0`), `speed_acceleration = 0.0028`.
  - **Scorpion (`human_tank`):** High mass (`20000.0`), tread `mass_points` linked to `left`/`right` `powered_mass_points` (`flags=0x1`), `max_forward_speed = 0.14`, `turn_rate = 2.0`.
  - **Ghost (`alien_scout`):** Low mass (`2000.0`), 2 antigravity PMPs (`ag_height = 0.75`, `ag_strength = 1.5`), strafe/hover movement.
  - **Banshee (`alien_fighter`):** Antigravity body (`0.75`) + wing (`0.25`) PMPs, pitch-driven flight thrust (`max_forward_speed = 0.22`).
- **Debug / Update Anchors in `haloceded.exe`:**
  - `0x00561cd4`: `debug_objects_vehicle_powered_mass_points` (cvar table entry `0x0059b288`, type `5` / bool, default `0`)
  - `0x00561724`: `collision_debug_flag_use_vehicle_physics`
  - `0x005618fc`: `collision_debug_flag_objects_vehicles`
  - `0x0056a1f0`: `vehicle_collision` (damage/tag entry `0x005ae378`)

**Verified `haloceded.exe` Vehicle Physics Architecture:**
- **Object Type Vtable (`0x005ac648`, `'vehi'` / `69 68 65 76`):**
  - Sibling to `'bipd'` (`0x005ac580`, update at `+0x34` = `0x0050b0c0` → calls `FUN_0050eff0`).
  - `'vehi'` update at `+0x34` (`0x005ac67c`): **`FUN_00522e40`** (main 30 Hz vehicle physics update).
  - Post-update at `+0x38`: `0x00527640`.
- **Runtime Vehicle Struct Offsets (`puVar3` in `FUN_00522e40`):**
  - `obj+0x5c..0x64` (`puVar3[0x17..0x19]`): world position `(x, y, z)`.
  - `obj+0x68..0x70` (`puVar3[0x1a..0x1c]`): translational velocity `(vx, vy, vz)`.
  - `obj+0x74..0x7c` (`puVar3[0x1d..0x1f]`): forward vector.
  - `obj+0x80..0x88` (`puVar3[0x20..0x22]`): up vector (`obj+0x88` = `up.z`).
  - `obj+0x8c..0x94` (`puVar3[0x23..0x25]`): angular velocity `(wx, wy, wz)`.
  - `obj+0x11c` (`puVar3[0x47]`): parent handle (zeroes velocity & angular velocity when attached).
  - `obj+0x208` (`puVar3[0x82]`): control flags (bit `0` = primary/slide, bit `1` = handbrake).
  - `obj+0x278` (`puVar3[0x9e]`): desired throttle; `obj+0x27c` (`puVar3[0x9f]`): desired slide/strafe.
  - `obj+0x4cc` (`puVar3[0x133]`): vehicle state flags (bit `0` = blur, bit `3` = braking, bit `4` = flipping). *(Note: `obj+0x4cc..0x4dc` are subtype-specific union fields — on `bipd`, `+0x4cc` holds biped flags and `+0x4d0/+0x4d1` hold `landing_timer`/`landing_duration`, whereas on `vehi`, `+0x4d1` holds `flip_dir` and `+0x4d2` holds `flip_timer`.)*
  - `obj+0x4ce` (`int16`): settle/sleep countdown timer (reset to `0xf` = `15` ticks on sleep).
  - `obj+0x4d4` / `obj+0x4d8` / `obj+0x4dc` (`puVar3[0x135..0x137]`): smoothed throttle, slide, and steering angle.
- **`vehi+0x2f4` Type Dispatch Switch (`FUN_00522e40`):**
  - `0` (`human_tank` / Scorpion): `FUN_00524ab0` — differential tread drive (`left = throttle - steer`, `right = throttle + steer`), identity PMP quaternions, calls `FUN_004f1180`.
  - `1` (`human_jeep` / Warthog): `FUN_00524c20` — 2-PMP steering (`front = +steer/2`, `back = -steer/2` quaternion), calls `FUN_004f1180`.
  - `2` (`human_boat`): `FUN_00524d40`.
  - `3` (`human_plane`): `FUN_00525050`.
  - `4` (`alien_scout` / Ghost): `FUN_00525420`.
  - `5` (`alien_fighter` / Banshee): `FUN_00525e30`.
  - `6` (`turret`): `FUN_004f1180(vehicle, 0, contacts, NULL, NULL)`.
- **Vehicle-Environment Collision Damage (`FUN_00526e80`):**
  - Reads `matg+0x188` `falling_damage[0]` (`fd+0x48` = `globals\vehicle_hit_environment`, `[1885]` `0xe8d3075d`).
  - Computes `dv = |vel - prev_vel|` across the mass-point solver step.
  - Threshold: `dv > 0.02f` (`0x3ca3d70a`).
  - Scale: `clamp((dv - 0.02f) * 45.454544f, 0.0f, 1.0f)` (`45.454544f = 1 / 0.022f`, saturating at `dv = 0.042f`).
  - Applies `FUN_004db080(damage_data, vehicle_handle, 0xffff, -1, -1, 0)` if any mass point had contact flag `0x02`.
- **Falling Vehicle Terminal-Velocity Check (`FUN_00522e40`):**
  - When `vehi+0x2f0 & 0x40` is set and `veh.vel.z < -fd->max_falling_velocity` (`fd+0x8c` = `0.3430028f`, `0x3eaf9e10`), applies `fd+0x38` (`globals\distance`, `105.0f` damage) to every occupant in the child list via `FUN_004db080`.
- **Vehicle-vs-Biped Contact Recording (`FUN_0050eff0`):**
  - `FUN_00510ff0` stores the collided object handle (preferring object type `1` vehicles) into `param_1[0x26]`.
  - `FUN_0050eff0` caches that handle into `obj+0x4d4` (`puVar4[0x135]`) and starts a **60-tick (`0x3c`, `2.0 s`)** attribution timer at `obj+0x4d3` so kills immediately after a vehicle knockback are credited to the vehicle/driver.
- **`matg+0x188` `falling_damage` `jpt!` Tags (`maps/bloodgulch.map`, file offset `0x00c5aa2c`):**

| Field Offset | Index | Datum | Tag Name | `flags` (`+0x1c4`) | `lower_bound` (`+0x1d0`) | `upper_min/max` (`+0x1d4/0x1d8`) |
| --- | --- | --- | --- | --- | --- | --- |
| `fd+0x1c` | `1883` | `0xe8d1075b` | `globals\falling` | `0x00010000` | `10.0` (`0x41200000`) | `155.0` (`0x431b0000`) |
| `fd+0x38` | `1884` | `0xe8d2075c` | `globals\distance` | `0x00010000` | `105.0` (`0x42d20000`) | `105.0` (`0x42d20000`) |
| `fd+0x48` | `1885` | `0xe8d3075d` | `globals\vehicle_hit_environment` | `0x00000000` | `0.0` (`0x00000000`) | `0.0` (`0x00000000`) |
| `fd+0x58` | `1886` | `0xe8d4075e` | `globals\vehicle_killed_unit` | `0x00000000` | `0.0` (`0x00000000`) | `0.0` (`0x00000000`) |
| `fd+0x68` | `1887` | `0xe8d5075f` | `globals\vehicle_collision` | `0x00090000` | `1000.0` (`0x447a0000`) | `1000.0` (`0x447a0000`) |
| `fd+0x78` | `1888` | `0xe8d60760` | `globals\flaming_death` | `0x00070000` | `5000.0` (`0x459c4000`) | `5000.0` (`0x459c4000`) |

---

## 4. Network Synchronization (`0x05`, `0x09`, `0x1e`, `0x24`, `0x28`, `0x2a`)

From [HALO_CE_NETWORK_SPEC.md](../network/HALO_CE_NETWORK_SPEC.md) §5.1–§5.4 and `haloceded.exe` string anchors:

| ID | Header | Payload Fields | Role |
| --- | --- | --- | --- |
| `0x05` | `H_VEH` (`26`b+`time`) | `[boolean, locality_reference_position, translational_velocity, angular_velocity, fixed_width_normal_8bit × 2]` | Headered vehicle / physics update |
| `0x08` | *(empty)* | `[player_index, object_index (biped), integer_large, object_index (parent/vehicle), ...]` | Player → biped / vehicle / weapon bind |
| `0x09` | *(empty)* | `[object_index, boolean (is_exiting)]` (`10`b) | Unit vehicle enter / exit boolean sync |
| `0x0a` | *(empty)* | `[player_index, sub_param, target, action_type (8/9=enter, 11=flip), seat_param, secondary]` (`87`b) | Player action event (enter / flip) |
| `0x1e` | *(empty)* | `[definition_index, object_index, integer_medium, player_index, object_index, fixed_width_normal_8bit × 2, angular_velocity, integer_small, locality_reference_position, translational_velocity]` | Vehicle / object creation |
| `0x24` | *(empty)* | `[local_player_update_sequence_number, update_id, object_index, locality_reference_position, translational_velocity, angular_velocity, fixed_width_normal_8bit × 2]` | Local player vehicle physics update |
| `0x28` | `H_RPOS` (`15`b) | `[object_index, locality_reference_position, translational_velocity, angular_velocity, fixed_width_normal_8bit × 2]` | Remote player vehicle position & physics |
| `0x2a` | `H_RP` (`18`b) | Same 7 action fields as `0x25` + `[object_index (vehicle), locality_reference_position, translational_velocity, angular_velocity, fixed_width_normal_8bit × 2]` | Vehicle-seated remote player update |

**Verified `haloceded.exe` Vehicle Sync Cadence Defaults (type `8` = `int32` ticks at `30 Hz`):**

| Cvar Name | String Anchor | Table Entry | Value Addr | Default (Ticks) | Rate (Hz / Period) | Reader Function |
| --- | --- | --- | --- | --- | --- | --- |
| `local_player_vehicle_update_rate` | `0x005623f0` | `0x0059aeb8` | `0x0059a40c` | `15` (`0x0000000f`) | `2.0 Hz` (`0.5 s`) | `0x004d4da0` (read @ `0x004d4eb1`) |
| `remote_player_vehicle_update_rate` | `0x0056232c` | `0x0059af08` | `0x0059a41c` | `15` (`0x0000000f`) | `2.0 Hz` (`0.5 s`) | `0x004d4600` (read @ `0x004d46ec`) |
| `remote_player_vehicle_baseline_update_rate` | `0x00562300` | `0x0059af18` | `0x0059a420` | `90` (`0x0000005a`) | `0.333 Hz` (`3.0 s`) | *(no direct code xref in `haloceded.exe`)* |
| `vehicle_incremental_rate` | `0x00561370` | `0x0059b7a8` | `0x0059a348` | `4` (`0x00000004`) | `7.5 Hz` (`0.133 s`) | read @ `0x005249b1` |

**Other Vehicle Sync Anchors:**
- `0x005622b8`: `use_new_vehicle_update_scheme`
- `0x00565fac`: `message_server_vehicle_update_packet`
- `0x00568c38`: `Received vehicle_update update [%d], on [%d] (%d). [%d] actions, [%d] vehicle updates`
- `0x00568f0c`: `Received %s total vehicle update [%d].`
- `0x00568f78`: `[%d]: Threw away local player vehicle ack [%d] (%d), previous ack [%d] (%d).`
- `0x00568fc8`: `[%d]: Received vehicle ack for update [%d].`

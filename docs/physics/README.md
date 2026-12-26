# Halo CE Physics Documentation Index

This directory contains the consolidated physics specification and numbered diagnostic/RE appendices (`01_`–`14_`) for Halo: Combat Evolved (`haloce.exe` / `haloceded.exe`, build 1.0.10 / `bloodgulch.map`).

## 3-Pillar Master Specifications

- [HALO_CE_NETWORK_SPEC.md](../network/HALO_CE_NETWORK_SPEC.md) — GT2 transport, bitstream codecs, message IDs (`0x00`–`0x38`), and wire framing.
- [HALO_CE_PHYSICS_SPEC.md](HALO_CE_PHYSICS_SPEC.md) — 30 Hz biped/vehicle physics, projectile/grenade ballistics, damage knockback impulses, and `sbsp`/`scnr`/`scen`/`coll` collision geometry.
- [HALO_CE_GAMEPLAY_SPEC.md](../gameplay/HALO_CE_GAMEPLAY_SPEC.md) — Vitality/shields/damage, weapons/combat/melee/grenades, pickups/powerups/speed multipliers, spawning/despawn/respawn timers, gametypes, and match lifecycle.

## Numbered RE Appendices (`01_`–`14_`)

- [01_haloce_collision_and_scenery_mapping.md](01_haloce_collision_and_scenery_mapping.md) — `haloce.exe` ↔ `haloceded.exe` collision & scenery dispatch mapping (exact 1:1 parity).
- [02_analytical_swept_toi_and_solver.md](02_analytical_swept_toi_and_solver.md) — Analytical swept TOI (`FUN_004ee4f0`), iterative 3D slide solver (`FUN_004f00f0`), and ledge/bevel fallback & grounded selection (`FUN_00510ff0` `0x005117b0..0x005120a8`).
- [03_step_up_stairs_and_slope_contact.md](03_step_up_stairs_and_slope_contact.md) — Emergent lower-hemisphere step-up (`r = 0.2`, max walkable riser `0.0586` wu), complete `bipd` tag audit (`bloodgulch.map` index `147`), and delta vs. `DEFAULT_STEP_UP_HEIGHT` / `DEFAULT_MAX_STEP_UP`.
- [04_surface_materials_and_friction.md](04_surface_materials_and_friction.md) — Verified no `sbsp`/`coll` material index or `matg+0x194` friction scaling in `FUN_0050eff0`/`FUN_00510ff0`, `bloodgulch.map`/`sidewinder.map` `matg` audit, and steep non-walkable slope sliding (`nz < cos 45°`).
- [05_landing_fall_damage_and_crouch_camera.md](05_landing_fall_damage_and_crouch_camera.md) — Landing recovery (`obj+0x508`, `obj+0x4d0`, `obj+0x4d1`, `FUN_00510ac0`/`FUN_00510bb0`), fall damage (`FUN_00510510`, `matg+0x18c`), `bipd` camera-height offsets (`0.62` / `0.35`), and `local_614` airborne-only unclamped crouch-shift verification.
- [06_ladders_and_climbing_volumes.md](06_ladders_and_climbing_volumes.md) — Climbable `sbsp` surface flag (`+0x08` bit `0x04`), multi-map verification (`bloodgulch` = 0, `boardingaction` = 72, `prisoner` = 8, `damnation` = 4), unified ground-plane attach/move/detach in `FUN_00510ff0`.
- [07_tag_hex_and_runtime_globals_reference.md](07_tag_hex_and_runtime_globals_reference.md) — Exact `landing_duration` (`obj+0x4d1`) x87 FPU formula in `FUN_00510ac0`, master IEEE-754 hex table for `matg` `player_information` and `bipd` (`cyborg_mp` index `147`), and cross-binary §2 runtime global/offset verification (`haloce.exe` ↔ `haloceded.exe`).
- [08_teleporters.md](08_teleporters.md) — `scnr` `netgame_flags` layout (`+0x378`, stride `0x94`), multi-map dump (`bloodgulch`, `wizard`, `chillout`, `putput`), 3D sphere trigger (`0.5` wu), anti-loop clearance (`player+0x70`, `1.0` wu), blocked-exit rules (no telefrag), facing rotation, and network sync (`FUN_0045cf60` ↔ `FUN_00462190`).
- [09_biped_vs_biped_collision.md](09_biped_vs_biped_collision.md) — `FUN_004efb00`/`FUN_004ecca0` (`haloce.exe`: `FUN_00509ad0`/`FUN_00506c70`) Minkowski-summed capsule emission, static-obstacle behavior (no soft-push/impulse), head-standing (`n.z >= cos 45°`), and tick ordering.
- [10_health_damage_and_respawn.md](10_health_damage_and_respawn.md) — `cyborg_mp` `coll` vitality constants, runtime health/shield offsets (`obj+0xd8..0x107`), `FUN_00510510` → `FUN_004db080`, `globals\falling` & `globals\distance` `jpt!` tags, death (`FUN_004da4c0`/`FUN_004e0200`), respawn, and network sync summary. *(Consolidated into [HALO_CE_GAMEPLAY_SPEC.md](../gameplay/HALO_CE_GAMEPLAY_SPEC.md).)*
- [11_vehicles_physics_and_sync.md](11_vehicles_physics_and_sync.md) — `scnr` vehicle spawns, `vehi`/`phys` tag layouts with `bloodgulch.map` IEEE-754 hex tables, seat entry/exit & mass-point physics overview, and network sync messages (`0x05`, `0x08`, `0x09`, `0x0a`, `0x1e`, `0x24`, `0x28`, `0x2a`). *(Consolidated into [HALO_CE_PHYSICS_SPEC.md](HALO_CE_PHYSICS_SPEC.md).)*
- [12_weapons_projectiles_and_melee.md](12_weapons_projectiles_and_melee.md) — `'weap'`/`'item'`/`'eqip'` vtables, `bloodgulch.map` `weap`/`proj` IEEE-754 hex tables, `0x0d` combat flags, projectile ballistics/headshots, melee back-smack, grenades, and network sync. *(Consolidated into [HALO_CE_GAMEPLAY_SPEC.md](../gameplay/HALO_CE_GAMEPLAY_SPEC.md) & [HALO_CE_PHYSICS_SPEC.md](HALO_CE_PHYSICS_SPEC.md).)*
- [13_pickups_gametypes_and_rules.md](13_pickups_gametypes_and_rules.md) — `scnr+0x384` `netgame_equipment` & `itmc` layouts, `eqip` powerups & `matg+0x128` grenade globals, dynamic `player+0x6c` speed multipliers, core gametype rules, and network sync. *(Consolidated into [HALO_CE_GAMEPLAY_SPEC.md](../gameplay/HALO_CE_GAMEPLAY_SPEC.md).)*
- [14_match_lifecycle_and_remaining_constants.md](14_match_lifecycle_and_remaining_constants.md) — Vehicle splatter/env damage, exact damage knockback formula (`FUN_004dc790`, `FUN_0050bfc0`, `FUN_00523c10`) and `jpt!+0x1f4` table, shield/overshield/camo constants, and match lifecycle / wire descriptors (`0x00`–`0x38`). *(Consolidated into [HALO_CE_GAMEPLAY_SPEC.md](../gameplay/HALO_CE_GAMEPLAY_SPEC.md) & [HALO_CE_PHYSICS_SPEC.md](HALO_CE_PHYSICS_SPEC.md).)*

## Completed Status

All 14 diagnostic/RE passes (`01_`–`14_`) are documented, and Phases 1–10B are implemented across biped movement/collision, health/damage/respawn, vehicles, weapons/projectiles/melee/grenades, pickups, and gametypes (see [HALO_CE_PHYSICS_SPEC.md](HALO_CE_PHYSICS_SPEC.md) §6).

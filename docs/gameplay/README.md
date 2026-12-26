# Halo CE Gameplay Documentation Index

This directory contains the consolidated gameplay specification for Halo: Combat Evolved (`haloce.exe` / `haloceded.exe`, build 1.0.10 / `bloodgulch.map`).

## Master Specification

- [HALO_CE_GAMEPLAY_SPEC.md](HALO_CE_GAMEPLAY_SPEC.md) — Vitality, shields & damage (`FUN_004db080`), weapons/combat/melee/grenades, equipment pickups/powerups/speed multipliers (`player+0x6c`), spawning/despawn/respawn timers, gametypes, and match lifecycle (`0x16`/`0x17`/PGCR).

## Companion Pillars

- [HALO_CE_NETWORK_SPEC.md](../network/HALO_CE_NETWORK_SPEC.md) — GT2 transport, bitstream codecs, message IDs (`0x00`–`0x38`), and wire framing.
- [HALO_CE_PHYSICS_SPEC.md](../physics/HALO_CE_PHYSICS_SPEC.md) — 30 Hz biped/vehicle physics, projectile/grenade ballistics, damage knockback impulses, and `sbsp`/`coll` collision geometry.

## Source RE Appendices

The detailed reverse-engineering passes consolidated into `HALO_CE_GAMEPLAY_SPEC.md` live in `docs/physics/`:

- [10_health_damage_and_respawn.md](../physics/10_health_damage_and_respawn.md)
- [12_weapons_projectiles_and_melee.md](../physics/12_weapons_projectiles_and_melee.md)
- [13_pickups_gametypes_and_rules.md](../physics/13_pickups_gametypes_and_rules.md)
- [14_match_lifecycle_and_remaining_constants.md](../physics/14_match_lifecycle_and_remaining_constants.md)

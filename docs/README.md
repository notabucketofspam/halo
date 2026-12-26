# Halo CE Specification Documentation

The Halo: Combat Evolved (`haloce.exe` / `haloceded.exe`, build 1.0.10 / `bloodgulch.map`) documentation is organized around a **3-pillar master specification architecture**:

## Master Specifications (Start Here)

1. **Network:** [docs/network/HALO_CE_NETWORK_SPEC.md](network/HALO_CE_NETWORK_SPEC.md) — GT2 transport, bitstream codecs, message IDs (`0x00`–`0x38`), and wire framing.
2. **Physics:** [docs/physics/HALO_CE_PHYSICS_SPEC.md](physics/HALO_CE_PHYSICS_SPEC.md) — 30 Hz biped & vehicle simulation, projectile/grenade ballistics, damage knockback impulses, and `sbsp`/`scnr`/`scen`/`coll` collision geometry.
3. **Gameplay:** [docs/gameplay/HALO_CE_GAMEPLAY_SPEC.md](gameplay/HALO_CE_GAMEPLAY_SPEC.md) — Vitality/shields/damage, weapons/combat/melee/grenades, pickups/powerups/speed multipliers, spawning/despawn/respawn timers, gametypes, and match lifecycle.

## Subdirectory Indexes & RE Appendices

- [docs/physics/README.md](physics/README.md) — Physics specification and numbered RE appendices (`01_`–`14_`).
- [docs/gameplay/README.md](gameplay/README.md) — Gameplay specification index and cross-references.

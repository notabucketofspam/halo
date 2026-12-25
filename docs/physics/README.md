# Halo CE Physics Documentation Index

This directory contains the consolidated physics specification and numbered diagnostic/RE trace documents for Halo: Combat Evolved biped movement, reconciliation, and world collision.

## Specification

- [HALO_CE_PHYSICS_SPEC.md](HALO_CE_PHYSICS_SPEC.md) — Clean-room reference specification for 30 Hz biped simulation tick order, `0x23` reconciliation, runtime globals and struct offsets, `matg`/`cyborg_mp` tag constants, per-tick movement/slope/jump/crouch rules, and `sbsp`/`scnr`/`scen`/`coll` collision geometry.

## Planned Numbered Diagnostic Docs

Future RE sessions and pcap/WinDbg traces should be added using the following sequence:

- `01_*.md` — Tick loop & simulation timing diagnostics
- `02_*.md` — Throttle unpacking, crouch ramp & acceleration traces
- `03_*.md` — Slope projection, gravity & integration traces
- `04_*.md` — Jump timer, eligibility & takeoff impulse traces
- `05_*.md` — `sbsp` / `scen` / `coll` swept pill collision & slide response traces
- `06_*.md` — `0x23` reconciliation & client prediction parity traces
- `07_*.md` — Edge cases & remaining parity gap investigations

## Related Docs

- [HALO_CE_NETWORK_SPEC.md](../network/HALO_CE_NETWORK_SPEC.md) — Network protocol specification
- [17_server_updates_26_and_23.md](../network/17_server_updates_26_and_23.md) — Server update messages `0x26` and `0x23`

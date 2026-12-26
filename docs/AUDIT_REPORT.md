# Halo CE Documentation Suite Audit Report

**Audit Scope:** Read-only audit across `docs/physics/` (`HALO_CE_PHYSICS_SPEC.md`, `README.md`, `01_`–`13_`) and `docs/network/` (`HALO_CE_NETWORK_SPEC.md`, `01_`–`47_`).  
**Date:** 2026-12-25  
**Constraint:** No `server/` source files or existing documentation files were modified.

---

## Executive Summary

| Severity | Count | Key Themes |
| --- | ---: | --- |
| **CRITICAL** | 4 | Wire codec bit-width contradictions (`fixed_width_normal_8bit`, `control_flags`, `fixed_width_normal_16bit`/`0x31`, `translational_velocity`) directly impacting parser/serializer framing. |
| **MEDIUM** | 7 | Stale `Remaining Open Work` and per-doc delta tables contradicting implemented Phases 7–10B; swapped `object_change_colors` metadata; `coll+0x28c` `nodes` vs `regions` mismatch; `matg+0x188`/`+0x18c` notation; missing `DAT_006e1460` cross-binary mapping; incomplete `03_` audit scope; `0x0c`/`0x10`–`0x13` bit-width omissions in physics docs. |
| **MINOR** | 6 | Stale "Documentation only" banners in `10_`–`13_`; 2 broken markdown links in `docs/network/`; `docs/physics/README.md` scope/phase summary; `39_` stale `time` unverified note; f32 display rounding; `11_` missing units on `vehi` turn/speed fields. |

---

## 1. Doc-to-Doc Discrepancies

### CRITICAL

#### D-01 — `fixed_width_normal_8bit` Bit-Width Contradiction (`40b` PC vs `16b` Legacy)
- **Severity:** `CRITICAL`
- **Files & Sections:**
  - `docs/network/HALO_CE_NETWORK_SPEC.md` §4.2, §5.3 (`0x1d`)
  - `docs/network/38_world_objects_and_vehicles.md` §1, §2.1–§2.6 (`0x1d`, `0x1e`, `0x1f`, `0x20`, `0x28`, `0x2a`)
  - `docs/network/39_unknown_messages_batch1.md` §1, §3.6 (`0x05`), §3.11 (`0x1c`)
  - `docs/network/40_unknown_messages_batch2.md` §4 (`0x24`, `0x25`)
- **Discrepancy:** `HALO_CE_NETWORK_SPEC.md` §4.2 specifies that PC mode (`[0x00636a08] == 0`) encodes `fixed_width_normal_8bit` as **`40` bits** (two 20-bit angles) and only legacy mode uses `16` bits. Numbered docs `38_`, `39_`, and `40_` unconditionally list `16` bits.
- **Reconciliation:** Update `38_`, `39_`, and `40_` to note `40` bits in PC mode (`16` bits legacy), and note the PC/legacy distinction on every message (`0x05`, `0x1c`, `0x1d`–`0x20`, `0x24`–`0x26`, `0x28`–`0x2a`) in `HALO_CE_NETWORK_SPEC.md` §5.3–§5.4.

#### D-02 — `control_flags` Bit-Width Contradiction (`10b` vs `15b`)
- **Severity:** `CRITICAL`
- **Files & Sections:**
  - `docs/network/HALO_CE_NETWORK_SPEC.md` §4.2
  - `docs/network/22_reason3_and_combat_hud.md` (intro & `control_flags` section)
  - `docs/network/38_world_objects_and_vehicles.md` §1, §2.6 (`0x2a`), §3 (`0x29`/`0x2a`)
  - `docs/physics/12_weapons_projectiles_and_melee.md` §3.1
  - `docs/network/40_unknown_messages_batch2.md` §2, §4 (`0x25`)
- **Discrepancy:** `HALO_CE_NETWORK_SPEC.md`, `22_`, `38_`, and `12_` correctly report **`10` wire-enabled bits** (out of a 15-bit unit control mask). `40_unknown_messages_batch2.md` lists **`15` bits** in both its type descriptor table and the `0x25` message row.
- **Reconciliation:** Change `15 bits` to `10 bits on wire (15-bit mask, 5 disabled)` in `docs/network/40_unknown_messages_batch2.md` §2 and §4.

#### D-03 — `fixed_width_normal_16bit` & Message `0x31` Bit-Width Contradiction (`32b`/`73b` vs `16b`/`57b`)
- **Severity:** `CRITICAL`
- **Files & Sections:**
  - `docs/network/HALO_CE_NETWORK_SPEC.md` §4.2, §5.1 (`0x31`)
  - `docs/network/35_master_protocol_index_and_kill_events.md` §1 (`0x31`)
  - `docs/network/40_unknown_messages_batch2.md` §2, §4 (`0x31`)
- **Discrepancy:** `HALO_CE_NETWORK_SPEC.md` defines `fixed_width_normal_16bit` as **`32` bits** (two 16-bit angles) and `0x31` as **`73`b** (`9 + 32 + 32`). Both `35_` and `40_` list `fixed_width_normal_16bit` as **`16` bits** and `0x31` as **`57` bits**.
- **Reconciliation:** Verify the descriptor config `[0x10, 0x10, ...]` in `haloceded.exe` (two 16-bit components = 32 bits) and update `35_` and `40_` to `32` bits / `73` bits to match `HALO_CE_NETWORK_SPEC.md`.

#### D-04 — `translational_velocity` Full-Sync Width Contradiction (`1b` zero / `49b` vs `48b`)
- **Severity:** `CRITICAL`
- **Files & Sections:**
  - `docs/network/HALO_CE_NETWORK_SPEC.md` §4.2, §5.3 (`0x1d`)
  - `docs/network/38_world_objects_and_vehicles.md` §1, §2.1–§2.6
  - `docs/network/39_unknown_messages_batch1.md` §1, §3.2–§3.6, §3.11
  - `docs/network/40_unknown_messages_batch2.md` §4 (`0x24`)
- **Discrepancy:** `HALO_CE_NETWORK_SPEC.md` §4.2 documents the **1-bit zero-preset prefix** (`1` bit for `(0,0,0)` or **`49` bits** for non-zero in full-sync mode). `38_`, `39_`, and `40_` list a flat **`48` bits**.
- **Reconciliation:** Update `38_`, `39_`, and `40_` to note `1b zero preset / 49b full-sync` (and distinguish full-sync vs delta-sync behavior where applicable).

---

### MEDIUM

#### D-05 — `object_change_colors` Config Fields Swapped
- **Severity:** `MEDIUM`
- **Files & Sections:**
  - `docs/network/38_world_objects_and_vehicles.md` §1, §2.1 (`0x1d`)
  - `docs/network/42_codec_unpack_and_final_index.md` §1.2
  - `docs/network/HALO_CE_NETWORK_SPEC.md` §4.2
- **Discrepancy:** `38_` still lists `elem_size = 12, max_count = 4`, which `42_` explicitly flags as swapped relative to `FUN_004d5dc0` (`count = 12`, `elem_size = 4`, `384`b full / `12 + 32×k`b delta).
- **Reconciliation:** Fix `38_` §1 and §2.1 to match `42_` and `HALO_CE_NETWORK_SPEC.md`.

#### D-06 — `HALO_CE_PHYSICS_SPEC.md` §6 Self-Contradiction (`Recently Resolved` vs `Remaining Open Work`)
- **Severity:** `MEDIUM`
- **Files & Sections:**
  - `docs/physics/HALO_CE_PHYSICS_SPEC.md` §6 (`Recently Resolved` vs `Remaining Open Work`, lines 348–353)
- **Discrepancy:** `Recently Resolved` marks `local_614` verification, **Phase 9A/9B Vehicles** (`0x05`, `0x09`, `0x1e`, `0x24`, `0x28`, `0x2a`), and **Phase 10A/10B Pickups & dynamic `player+0x6c` speed multipliers** as complete (`✅`). Directly below, `Remaining Open Work` still lists:
  - `Crouch local_614 Verification` (actually complete)
  - `Unimplemented Gameplay Physics: Vehicles (0x05, 0x09, 0x1e, 0x24, 0x28, 0x2a), dynamic player+0x6c speed multipliers (flag/oddball/overshield)` (contradicts Phases 9A/9B & 10A/10B).
- **Reconciliation:** Remove the resolved `local_614`, vehicles, and `player+0x6c` items from `Remaining Open Work` (leaving only `device_machines`, static world geometry, and server-side `0x26` input-queue replay/lag compensation).

#### D-07 — Stale Delta Tables in Physics Docs `02_`, `03_`, `05_`, `06_` vs Master Spec §6
- **Severity:** `MEDIUM`
- **Files & Sections:**
  - `docs/physics/02_analytical_swept_toi_and_solver.md` §5
  - `docs/physics/03_step_up_stairs_and_slope_contact.md` §4
  - `docs/physics/05_landing_fall_damage_and_crouch_camera.md` §5
  - `docs/physics/06_ladders_and_climbing_volumes.md` §4
  - `docs/physics/HALO_CE_PHYSICS_SPEC.md` §6
- **Discrepancy:** `02_` §5 still describes `resolvePillCollision` sub-stepping instead of `resolvePillCollisionSwept`; `03_` §4 still says `DEFAULT_STEP_UP_HEIGHT = 0.25` / `DEFAULT_MAX_STEP_UP = 0.65` are active in `stepPlayer`; `05_` §5 lists Hard-landing recovery, Fall damage, and Camera height as `Not implemented` / `⏳ Open`; `06_` §4 lists `surface.flags` parsing, climbable flag `0x04`, and vertical-plane movement as `Gap` / `Not implemented`. All of these are marked `✅` resolved in `HALO_CE_PHYSICS_SPEC.md` §6.
- **Reconciliation:** Update those delta tables to reflect the completed server implementation (or explicitly label them as historical pre-implementation snapshots).

#### D-08 — `coll+0x28c` Named `nodes` vs `regions`
- **Severity:** `MEDIUM`
- **Files & Sections:**
  - `docs/physics/HALO_CE_PHYSICS_SPEC.md` §5.2
  - `docs/physics/01_haloce_collision_and_scenery_mapping.md` §3
  - `docs/physics/12_weapons_projectiles_and_melee.md` §4.1
- **Discrepancy:** `HALO_CE_PHYSICS_SPEC.md` §5.2 and `01_` §3 identify `coll+0x28c` (count) / `coll+0x290` (ptr, stride `0x40`) as **`nodes`**. `12_` §4.1 identifies the exact same offset/stride (`coll+0x28c`/`+0x290`, stride `0x40`) as **`regions`**.
- **Reconciliation:** Verify the `coll` tag definition in `bloodgulch.map` (`regions` vs `nodes`) and fix the mislabeled offset in `12_` §4.1 (and note `coll+0x234` `materials` alongside it if needed).

#### D-09 — `matg+0x188` vs `matg+0x18c` `falling_damage` Reflexive Notation
- **Severity:** `MEDIUM`
- **Files & Sections:**
  - `docs/physics/05_landing_fall_damage_and_crouch_camera.md` §2, §5
  - `docs/physics/10_health_damage_and_respawn.md` §3.1
  - `docs/physics/11_vehicles_physics_and_sync.md` §3
  - `docs/physics/HALO_CE_PHYSICS_SPEC.md` §6
- **Discrepancy:** `05_` references `matg+0x18c` (the reflexive's pointer field), while `10_`, `11_`, and `HALO_CE_PHYSICS_SPEC.md` reference `matg+0x188` (the start of the reflexive header: count at `+0x188`, pointer at `+0x18c`).
- **Reconciliation:** Standardize `05_` to write `matg+0x188` (`ptr +0x18c`).

#### D-10 — Missing `haloceded.exe` `players` Table Global (`DAT_006e1460`) in Master Physics Spec §2.1–§2.2
- **Severity:** `MEDIUM`
- **Files & Sections:**
  - `docs/physics/HALO_CE_PHYSICS_SPEC.md` §2.1, §2.2
  - `docs/physics/08_teleporters.md` §4.2
  - `docs/physics/10_health_damage_and_respawn.md` §4
- **Discrepancy:** `HALO_CE_PHYSICS_SPEC.md` §2.1–§2.2 lists only `haloce.exe` `DAT_00815920` for the `players` table, while `08_` and `10_` use `haloceded.exe` `DAT_006e1460` (stride `0x200`).
- **Reconciliation:** Add `haloceded.exe: DAT_006e1460` (stride `0x200`) and `player+0x70` (`last_teleport_flag`) to `HALO_CE_PHYSICS_SPEC.md` §2.1–§2.2.

#### D-11 — `03_` "Complete `bipd` Tag Field Audit" Omits Landing & Camera Fields
- **Severity:** `MEDIUM`
- **Files & Sections:**
  - `docs/physics/03_step_up_stairs_and_slope_contact.md` §2
  - `docs/physics/HALO_CE_PHYSICS_SPEC.md` §3.2
  - `docs/physics/05_landing_fall_damage_and_crouch_camera.md` §3
  - `docs/physics/07_tag_hex_and_runtime_globals_reference.md` §2.2
- **Discrepancy:** `03_` §2 is titled "Complete `bipd` Tag Field Audit" but omits `bipd+0x3d4`, `+0x3d8`, `+0x3dc`, `+0x3e0`, `+0x3e4`, `+0x400`, `+0x404`, and `+0x408` (documented in `05_`, `07_`, and `HALO_CE_PHYSICS_SPEC.md`).
- **Reconciliation:** Clarify in `03_` §2 that the table covers only fields read by `FUN_0050eff0`/`FUN_00510ff0`/`FUN_0050c300`/`FUN_00510d10` (cross-referencing `05_` and `07_` for `FUN_00510ac0`/camera offsets).

---

### MINOR

#### D-12 — Type-Specific Union Offsets (`obj+0x4d0..+0x4d2` & `obj+0x4cc`)
- **Severity:** `MINOR`
- **Files & Sections:**
  - `docs/physics/HALO_CE_PHYSICS_SPEC.md` §2.3 (`bipd` `obj+0x4cc`, `obj+0x4d0`, `obj+0x4d1`)
  - `docs/physics/11_vehicles_physics_and_sync.md` §2–§3 (`vehi` `obj+0x4cc`, `obj+0x4d1` = `flip_dir`, `obj+0x4d2` = `flip_timer`)
- **Discrepancy:** Not a true bug (unit subtype union), but `11_` does not note that `obj+0x4cc`/`+0x4d1` overlap biped fields (`airborne`/`landing_duration`).
- **Reconciliation:** Add a brief cross-note indicating `obj+0x4cc..0x4dc` are subtype-specific (`bipd` vs `vehi`).

#### D-13 — Stale `time` (`0x005ab930`) Unverified Note in `39_`
- **Severity:** `MINOR`
- **Files & Sections:**
  - `docs/network/39_unknown_messages_batch1.md` §2.3 (line 71)
  - `docs/network/40_unknown_messages_batch2.md` §1
- **Discrepancy:** `39_` still reads `*(unverified; write fn 0x004d6ef0)*`, even though `40_` §1 verified `time` as **`32` bits** (delta-suppressed when unchanged).
- **Reconciliation:** Update line 71 in `39_` to `32 bits (delta-suppressed; verified in 40_)`.

#### D-14 — Missing Bit-Widths in Physics Docs `10_` & `13_`
- **Severity:** `MINOR`
- **Files & Sections:**
  - `docs/physics/10_health_damage_and_respawn.md` §5 (`0x0c`, `0x1d`, `0x08`)
  - `docs/physics/13_pickups_gametypes_and_rules.md` §5 (`0x06`, `0x0c`, `0x1f`, `0x20`, `0x10`–`0x14`)
  - `docs/network/HALO_CE_NETWORK_SPEC.md` §5.1–§5.6
- **Discrepancy:** `10_` and `13_` list field counts (`12 fields`, `3 fields`, etc.) without total bit-widths (`0x0c` = `160`b, etc.). No mismatch in field count or IDs; `0x10`–`0x14` array widths match `31_scoreboard_and_game_engine.md` and `HALO_CE_NETWORK_SPEC.md` §5.6.
- **Reconciliation:** Optionally add total bit-widths next to field counts for consistency with `12_`.

#### D-15 — Float32 Rounding Presentation Difference (`HALO_CE_PHYSICS_SPEC.md` §3.1 vs `07_`)
- **Severity:** `MINOR`
- **Files & Sections:**
  - `docs/physics/HALO_CE_PHYSICS_SPEC.md` §3.1 (`0.32`, `0.9`, `0.65`, `0.6`)
  - `docs/physics/07_tag_hex_and_runtime_globals_reference.md` §2.1 (`0.319999993`, `0.899999976`, `0.649999976`, `0.600000024`)
- **Discrepancy:** Raw IEEE-754 hex values match identically; only decimal precision displayed differs.
- **Reconciliation:** No code impact; optional note that §3.1 shows rounded display values while `07_` shows exact f32 decimals.

#### D-16 — Missing Units on `vehi` Speed / Turn Fields in `11_`
- **Severity:** `MINOR`
- **Files & Sections:**
  - `docs/physics/11_vehicles_physics_and_sync.md` §1.2 (`max_forward_speed`, `max_left_turn`, `max_right_turn`, `turn_rate`)
- **Discrepancy:** Per-tick vs per-second / degrees vs radians units are not labeled in the table (`0.275` is wu/tick = `8.25` wu/s; `±30.0` is degrees).
- **Reconciliation:** Add units to the column headers or field descriptions.

#### D-17 — Broken Markdown Links in `docs/network/`
- **Severity:** `MINOR`
- **Files & Sections:**
  - `docs/network/36_event_18_enum_table.md`: broken link target `(1)`
  - `docs/network/47_server_join_and_initial_snapshot.md`: broken link target `(0, client_idx)`
- **Discrepancy:** Inline code/text resembling `[text](args)` is parsed as broken relative links.
- **Reconciliation:** Escape or wrap those expressions in backticks so markdown renderers do not treat them as links.

---

## 2. Stale Sections, Placeholders & Status Accuracy

### 2.1 Remaining Symbolic Constants & Placeholders

| File | Location | Item | Type |
| --- | --- | --- | --- |
| `docs/physics/12_weapons_projectiles_and_melee.md` | §5.1 (lines 182, 185) | `MELEE_REACH`, `MELEE_RADIUS`, `BACK_SMACK_COS_THRESHOLD` | Symbolic constants (no binary/tag value documented). |
| `docs/physics/12_weapons_projectiles_and_melee.md` | §5.2 | Grenade throw velocity (*"base throw velocity plus inherited player velocity"*) | Missing exact numeric constant / `bipd` or `proj` offset. |
| `docs/physics/11_vehicles_physics_and_sync.md` | §3 | Vehicle splatter speed threshold | Missing explicit speed threshold constant (only `globals\vehicle_collision` `1000.0` damage & 60-tick attribution timer `0x3c` are documented). |
| `docs/physics/11_vehicles_physics_and_sync.md` | §2 (line 165) | `0x00565f00` (`message_server_player_exit_vehicle_packet`) | Noted as having *"no direct code xrefs in `haloceded.exe`"*. |
| `docs/physics/11_vehicles_physics_and_sync.md` | §4 (line 266) | `remote_player_vehicle_baseline_update_rate` (`90` ticks) | Noted as having *"no direct code xref in `haloceded.exe`"*. |
| `docs/network/39_unknown_messages_batch1.md` | §2.3 (line 71) | `time` (`0x005ab930`) | Stale `*(unverified; write fn 0x004d6ef0)*` (already verified `32`b in `40_` §1). |
| `docs/network/05_crypto_and_connect_data.md` | line 19 | `placeholder '!'` | Benign docstring note describing GT2 challenge transform indices `0` and `13`. |

*(No literal `TODO`, `FIXME`, `TBD`, or `await xref` strings remain across `docs/physics/` or `docs/network/`.)*

### 2.2 Stale Headers & `README.md` Accuracy

- **Stale "Documentation only" banners:**
  - `docs/physics/10_health_damage_and_respawn.md` (line 5)
  - `docs/physics/11_vehicles_physics_and_sync.md` (line 3)
  - `docs/physics/12_weapons_projectiles_and_melee.md` (line 5)
  - `docs/physics/13_pickups_gametypes_and_rules.md` (line 5)
  - All four still claim `server/ code has not been modified`, even though `HALO_CE_PHYSICS_SPEC.md` §6 documents completed Phases 7–10B implementations and tests.
- **`docs/physics/README.md`:**
  - Accurately indexes all 13 numbered docs (`01_`–`13_`) and `HALO_CE_PHYSICS_SPEC.md`.
  - Opening summary (line 3) only mentions *"biped movement, reconciliation, and world collision"* — should be broadened to mention health/damage, vehicles, weapons/projectiles/melee/grenades, pickups, and gametypes.
  - `Completed Status` (line 27) says *"All 13 diagnostic/RE passes (`01_`–`13_`) are documented"* — does not summarize implementation Phases 1–10B.
- **`docs/physics/HALO_CE_PHYSICS_SPEC.md` §6:**
  - Covers Phases 8A, 8B, 9A, 9B, 10A, and 10B explicitly under `Recently Resolved`, plus earlier biped/collision/fall-damage/multimap milestones.
  - Does **not** explicitly label Phases 1–7 by number, and still carries the contradictory `Remaining Open Work` entries noted in **D-06**.

---

## 3. Recommended Reconciliation Order

1. **Resolve CRITICAL wire codec contradictions (`D-01`–`D-04`)** across `docs/network/35_`, `38_`, `39_`, `40_`, and `HALO_CE_NETWORK_SPEC.md`.
2. **Clean up `HALO_CE_PHYSICS_SPEC.md` §6 (`D-06`)** and update stale banners/delta tables in `02_`, `03_`, `05_`, `06_`, and `10_`–`13_` (`D-07`, §2.2).
3. **Fix metadata/offset discrepancies (`D-05`, `D-08`–`D-11`)** and minor polish (`D-12`–`D-17`, `docs/physics/README.md`).
4. **Optionally confirm remaining symbolic constants** (`MELEE_REACH`, `MELEE_RADIUS`, `BACK_SMACK_COS_THRESHOLD`, grenade throw velocity, vehicle splatter speed threshold) from `haloceded.exe` / `server/src/game/world.ts`.

---

## 2. Server-vs-Doc Discrepancies

**Audit Scope:** TypeScript server implementation (`server/src/game/bsp.ts`, `server/src/game/world.ts`, `server/src/game/messages.ts`, `server/src/net/codecs.ts`, `server/src/index.ts`) compared 1:1 against `docs/physics/HALO_CE_PHYSICS_SPEC.md`, `docs/physics/01_`–`13_`, and `docs/network/HALO_CE_NETWORK_SPEC.md`.  
**Constraint:** Read-only audit; no `server/` source files were modified.

*(Note: `messages.ts` lives at `server/src/game/messages.ts`, with primitive codecs at `server/src/net/codecs.ts`.)*

### Summary Table

| Severity | Count | Fix in `server/` | Fix in `docs/` |
| --- | ---: | ---: | ---: |
| **CRITICAL** | 3 | 2 | 1 |
| **MEDIUM** | 15 | 14 | 1 |
| **MINOR** | 11 | 9 | 2 |

---

### 2.1 Tag Parsing (`bsp.ts` vs. `01_`–`13_`)

| ID | Severity | Fix Target | Files & Lines | Discrepancy |
| --- | --- | --- | --- | --- |
| **S-01** | `MEDIUM` | `server/` | `server/src/game/bsp.ts:2690-2715` vs. `docs/physics/12_weapons_projectiles_and_melee.md` §2.1 | `parseMapCombatConfig` parses only `trg[0]` (primary trigger) of each `weap` tag. Plasma Pistol's `trg[1]` (charged bolt `0xe77c0608`) is ignored. |
| **S-02** | `MEDIUM` | `server/` | `server/src/game/bsp.ts:2635-2645` vs. `docs/physics/12_weapons_projectiles_and_melee.md` §2.3 | `parseMapCombatConfig` resolves missing `proj.damageEffect` for Rocket, Frag grenade, and Plasma grenade via tag-name substring matching instead of following the `effe` tag reference at `proj+0x1ac`. |
| **S-03** | `MINOR` | `server/` | `server/src/game/bsp.ts:2651-2652` vs. `docs/physics/12_weapons_projectiles_and_melee.md` §4.1 | `allowHeadshot` and `instantKillHeadshot` are hardcoded by exact tag path strings (`weapons\pistol\bullet`, `weapons\sniper rifle\sniper bullet`) instead of reading `jpt!+0x1c4` (`*local_6c == 2`) / `FUN_0051dc10()`. |
| **S-04** | `MINOR` | `server/` | `server/src/game/bsp.ts:2420-2490` vs. `docs/physics/11_vehicles_physics_and_sync.md` §1.3 | `parseMapVehicles` does not parse `phys+0x5c` (`inertial_matrix_and_inverse`) or `phys+0x2c`/`+0x30` (`ground_normal_k1`/`k0`). |
| **S-05** | `MINOR` | `server/` | `server/src/game/bsp.ts:2295` vs. `docs/physics/13_pickups_gametypes_and_rules.md` §1.2 | `parseMapEquipment` coerces non-positive/non-finite `itmc` permutation weights to `1.0` (`Number.isFinite(weight) && weight > 0 ? weight : 1.0`). |

*(Verified 1:1 with no discrepancies: `getMapTagContext`, `parseMapSpawnPoints` `scnr+0x354`, `parseMapTeleporters` `scnr+0x378`, `parseMapGametypeFlags`, `parseMapPhysicsConfig` `matg+0x170`/`+0x188`/`+0x164` & `bipd+0x70` `coll` & `bipd+0x364..+0x4e0`, `DEFAULT_BIPED_PHYSICS_CONFIG` IEEE-754 hex defaults, `extractCollisionBsp` `collision_bsp` reflexives & `surfaceFlags`, and `scnr+0x210`/`0x21c` `scen`/`coll`/`mod2` node transforms.)*

---

### 2.2 30 Hz Simulation & Collision (`world.ts` & `bsp.ts` vs. `HALO_CE_PHYSICS_SPEC.md`, `02_`–`13_`)

| ID | Severity | Fix Target | Files & Lines | Discrepancy |
| --- | --- | --- | --- | --- |
| **S-06** | `MEDIUM` | `server/` | `server/src/game/bsp.ts:4468-4920` vs. `docs/physics/02_analytical_swept_toi_and_solver.md` §1.1, §2, §3.1 | `resolvePillCollisionSwept` diverges from retail `FUN_004ee4f0` / `FUN_004f00f0` / `FUN_00510ff0`: (a) does not enforce the 256-primitive per-type cap; (b) omits the `0x005117b0` adjacent-edge ledge/bevel fallback (`dot <= 0.053333335f`, `dist <= 2*r`, vel nudge `-0.033333335f`); (c) omits the synthetic extra contact entry when `uVar8 >= 2`; (d) tests world triangles using two spheres (`lowerStart`, `upperStart`) rather than emitting a cylinder edge segment. |
| **S-07** | `MEDIUM` | `server/` | `server/src/game/world.ts:2630-2850` vs. `docs/physics/11_vehicles_physics_and_sync.md` §3 | **Simplified vehicle physics:** `stepVehicles()` uses single-origin hull kinematics (yaw step `0.05` Warthog / `0.04` Scorpion, single `sampleFloor(..., z + 1.0, 2.0)` raycast, `spring = err * agStrength * 0.04`, `damp = vz * Math.max(agDamp, 0.25)`, Banshee 3D velocity directly along `forward * throttle`) instead of retail `phys.mass_points` / `phys.powered_mass_points` rigid-body spring-damper integration. |
| **S-08** | `MEDIUM` | `server/` | `server/src/game/world.ts:95-103, 2565-2590, 2670-2870` vs. `docs/physics/11_vehicles_physics_and_sync.md` §2–§3 | Hardcoded empirical vehicle constants: `VEHICLE_INTERACT_RADIUS = 1.5`, `VEHICLE_SPLATTER_SPEED = 0.12`, turn steps `0.04`/`0.05`, flip `up.z` increment `+0.08`, hit radii `1.8` (tank) / `1.1` (other), and exit offset `1.2` wu left of vehicle (instead of seat marker transform via `FUN_004e0810`). |
| **S-09** | `MEDIUM` | `server/` | `server/src/game/world.ts:2630-2850` vs. `docs/physics/11_vehicles_physics_and_sync.md` §3 | Vehicle-environment collision damage (`FUN_00526e80`: `dv > 0.02f`, `globals\vehicle_hit_environment`) is not implemented in `stepVehicles()`. |
| **S-10** | `MEDIUM` | `server/` | `server/src/game/world.ts:1980-2020` vs. `docs/physics/12_weapons_projectiles_and_melee.md` §4.1 | **Simplified headshot & hit test:** `rayCapsuleHit` uses an XY-circle + Z-slab cylinder test (no hemisphere caps) and a flat height threshold `hitPoint.z >= victim.position.z + h - HEADSHOT_OFFSET_FROM_TOP` (`0.22` wu) instead of `coll` tag region geometry (`"head"` region). |
| **S-11** | `MEDIUM` | `server/` | `server/src/game/world.ts:87-90, 1872-1925` vs. `docs/physics/12_weapons_projectiles_and_melee.md` §5.1 | **Simplified melee:** `performMelee` uses hardcoded `MELEE_REACH = 0.8`, `MELEE_COOLDOWN_TICKS = 20`, `BACK_SMACK_COS_THRESHOLD = 0.5`, and a zero-radius ray test (`rayCapsuleHit`) instead of a swept melee capsule (`MELEE_RADIUS`). |
| **S-12** | `MEDIUM` | `server/` | `server/src/game/world.ts:91-93, 1927-1968, 2125-2175` vs. `docs/physics/12_weapons_projectiles_and_melee.md` §5.2 | **Simplified grenade physics:** `throwGrenade` hardcodes `GRENADE_THROW_SPEED = 0.32` + `+0.05` Z arc boost; `stepProjectiles` uses uniform `GRENADE_BOUNCE_RESTITUTION = 0.5` instead of per-material `proj+0x240` `material_responses`, and hardcodes `speed < 0.05` to start the Plasma grenade rest-fuse timer. |
| **S-13** | `MEDIUM` | `server/` | `server/src/game/world.ts:1812-1865` vs. `docs/physics/12_weapons_projectiles_and_melee.md` §2.1 | Plasma Pistol charge-shot (`trg[1]`, `0xe77c0608`) is not implemented; `fireWeapon` only fires `trg[0]`. |
| **S-14** | `MEDIUM` | `server/` | `server/src/game/world.ts:2095-2120` vs. `docs/physics/12_weapons_projectiles_and_melee.md` §4 | `stepProjectiles` tests projectiles and grenades against world geometry and bipeds only; vehicles are ignored for projectile hits and Plasma grenade sticks. |
| **S-15** | `MINOR` | `server/` | `server/src/game/world.ts:2245-2255` vs. `docs/physics/12_weapons_projectiles_and_melee.md` §4 | Projectile deceleration toward `finalVelocity` uses an empirical `curSpeed * 0.95` multiplier per tick instead of a tag-derived drag/lifetime parameter. |
| **S-16** | `MINOR` | `server/` | `server/src/game/world.ts:1639-1657` vs. `docs/physics/08_teleporters.md` §4.3 | Teleporter exit occupancy check tests only other players (not vehicles via `FUN_004efd80(0x200380, ...)`), and omits the `120`-tick `"Teleporter exit blocked"` cooldown/message (`DAT_005f555c`). |
| **S-17** | `MINOR` | `server/` | `server/src/game/world.ts:2270-2395` vs. `docs/physics/10_health_damage_and_respawn.md` §2.2–§3.2 | `applyDamage` omits `coll+0x108` minimum damage threshold for resetting `shieldRechargeDelay`, the `cannot_die` flag (`obj+0x107 & 8`), and randomized `lerp(upper_min, upper_max, rand01())` (fall damage uses `fallingDamageUpperMin` directly). |
| **S-18** | `MINOR` | `server/` | `server/src/game/world.ts:113-122, 624-625` vs. `docs/physics/13_pickups_gametypes_and_rules.md` §2–§4 | Hardcoded pickup/powerup/gametype constants (`EQUIPMENT_PICKUP_RADIUS = 0.6`, `OVERSHIELD_CHARGE_TICKS = 30`, `OVERSHIELD_DECAY_PER_TICK = 2.0 / 1800.0`, `ACTIVE_CAMO_DURATION_TICKS = 1800`, `ACTIVE_CAMO_BROKEN_TICKS = 30`, `CTF_FLAG_PICKUP_RADIUS = 0.8`, `CTF_FLAG_AUTO_RESET_TICKS = 900`, `KOTH_HILL_RADIUS = 3.5`). Also `slayerHandicapEnabled` and `catchupSpeedEnabled` default to `false` and are never wired from game-variant flags in `index.ts`. |

*(Verified 1:1 with no discrepancies: `WorldState.stepPlayer` tick execution order, `Math.fround()` float32 wrapping, `TICK_DT = Math.fround(1 / 30)`, `GRAVITY_PER_TICK_SQ`, `GROUND_STICK_BIAS = 1/128`, airborne `local_614`, uncrouch headroom check `outputFlags & 4`, jump timer `> 5` & world-up `0.07` impulse, `FUN_00510ac0` landing recovery formula, `FUN_00510510` fall damage thresholds, ladder climbing `surfaceFlags & 0x04`, teleporter `0.5` wu trigger / `1.0` wu anti-loop clearance / yaw delta / velocity preservation, and Minkowski-sum biped-vs-biped capsules.)*

---

### 2.3 Network Codecs & Cadences (`messages.ts`, `codecs.ts` & `index.ts` vs. `HALO_CE_NETWORK_SPEC.md`)

| ID | Severity | Fix Target | Files & Lines | Discrepancy |
| --- | --- | --- | --- | --- |
| **S-19** | `CRITICAL` | `server/` | `server/src/index.ts:1202-1345` vs. `docs/physics/HALO_CE_PHYSICS_SPEC.md` §1.1 & `11_`–`13_` | **`simTimer` never steps the world simulation:** The 30 Hz `setInterval` in `index.ts` calls `flushWorldEvents()` and emits `0x26`/`0x29`/`0x24`/`0x28`/`0x2a`/`0x05`, but **never calls** `world.tick()`, `world.stepVehicles()`, `world.stepProjectiles()`, `world.stepEquipmentSpawners()`, or `world.stepGametypeWorld()`. Only `world.stepPlayer(slot.index)` runs on incoming `0x0d` packets (`index.ts:754`). In live server play, vehicles, projectiles/grenades, equipment respawns, and CTF/KOTH world timers never advance. |
| **S-20** | `CRITICAL` | `server/` | `server/src/index.ts:1232, 1289, 1300` vs. `docs/network/HALO_CE_NETWORK_SPEC.md` §4.2 (`player_index`) | **0-based `player_index` sent on the wire:** `HALO_CE_NETWORK_SPEC.md` §4.2 defines `player_index` (5b) as **1-based (`1..16`, `0` = NONE)**. `index.ts` properly uses `p.playerIndex + 1` in `0x07`, `0x15`, `0x1d`, `0x08`, `0x20`, `0x0a`, `0x18`, and `0x1f`, **but** passes 0-based `other.playerIndex` / `driver.playerIndex` to `encodeRemotePlayerState29` (`index.ts:1232`), `encodeRemotePlayerVehiclePos28` (`index.ts:1289`), and `encodeRemotePlayerVehicleState2a` (`index.ts:1300`), causing slot 0 to encode as `NONE`. |
| **S-21** | `CRITICAL` | `docs/` *(verify)* | `server/src/game/messages.ts:311-319` vs. `docs/network/HALO_CE_NETWORK_SPEC.md` §5.1–§5.2 (`H_CTF`) | `HALO_CE_NETWORK_SPEC.md` lists `0x11` (CTF scoreboard) as having header table `H_CTF` (`integer_large`, 32b) in addition to 2 body fields. `encodeCtfScoreboard11` omits any separate 32b `H_CTF` field and writes only `[teamScores[0] (32b), teamScores[1] (32b), flagState (8b)]` (72b total). Verify against `haloceded.exe` descriptor table and reconcile either `docs/` or `messages.ts`. |
| **S-22** | `MEDIUM` | `docs/` *(verify)* | `server/src/game/messages.ts:518-534` vs. `docs/network/HALO_CE_NETWORK_SPEC.md` §5.2, §5.4 (`H_ACT`) | `encodeRemotePlayerActionUpdate26` writes `elementCount (4b), updateId (6b), baselineId (3b), pad (3b), updateTickCount (5b), ...` — **omitting `player_index (5b)`** from `H_ACT` (citing `haloceded.exe` frame 19 pcap alignment). Reconcile `HALO_CE_NETWORK_SPEC.md` §5.2/§5.4 if `0x26` truly omits `player_index`, or fix `messages.ts` if needed. |
| **S-23** | `MEDIUM` | `server/` | `server/src/index.ts:1271-1285` vs. `docs/network/HALO_CE_NETWORK_SPEC.md` §5.4 (`0x24`) | `simTimer` emits `0x24` using `driver.localSeq` without incrementing `localSeq` on emission. If a player drives a vehicle without `0x23` firing, repeated `0x24` packets carry the same 5-bit sequence number and will be discarded as duplicates by the client's mod-32 sliding window. |
| **S-24** | `MEDIUM` | `server/` | `server/src/index.ts:440-445` vs. `docs/network/HALO_CE_NETWORK_SPEC.md` §5.5 (`0x0b`) | `flushWorldEvents()` sends `DEFAULT_FALLING_DAMAGE_DEF_ID` (`0xe8d1075b`) in `0x0b` for **all** non-distance damage events (bullets, melee, grenades, rockets, splatters) instead of each source's actual `jpt!` datum ID. |
| **S-25** | `MEDIUM` | `server/` | `server/src/index.ts:563-568, 629-635` vs. `docs/network/HALO_CE_NETWORK_SPEC.md` §5.4 (`0x08`) | `encodePlayerUnitBind08` is called on spawn and respawn without populating `weaponObjectIndices` (defaults to `[0, 0, 0, 0]`) or `activeWeaponIndex` (defaults to `0xffff`). |
| **S-26** | `MEDIUM` | `server/` | `server/src/index.ts:331-337, 472-478` vs. `docs/network/HALO_CE_NETWORK_SPEC.md` §5.1, §5.5 (`0x18`) | `0x18` is documented as **unicast** (per-recipient), but `index.ts` broadcasts it via `broadcastReliable()` to all ready slots. Additionally, `gametype_event` (`index.ts:335`) packs `ev.score` into `targetHandle`. |
| **S-27** | `MINOR` | `server/` | `server/src/game/messages.ts` (all encoders) vs. `docs/network/HALO_CE_NETWORK_SPEC.md` §4.1–§4.2 | All encoders emit full-sync frames (`header_flag = 0`) only. Delta-sync modes (`header_flag = 1`), `time` delta-suppression (`0x05`), and `locality_reference_position` delta mode (`<= 0.01f` write-skip) are not implemented. |
| **S-28** | `MINOR` | `server/` | `server/src/game/messages.ts:449-473` vs. `docs/network/HALO_CE_NETWORK_SPEC.md` §5.3 (`0x1d`) | In `UnitCreate1d`, the 3-bit health field (`0x7` = 100%) is misnamed `weaponIndex` and the 6-bit shield field (`0x15` = 100%) is named `field15`. Wire encoding is correct with default values. |
| **S-29** | `MINOR` | `server/` | `server/src/net/codecs.ts:78-83`, `server/src/index.ts:624, 766, 1142` | Minor polish items: `writeNormal8` uses `Math.floor` (≤ 1 LSB difference out of 2²⁰); `sendPlayerSpawnBundle` hardcodes `grenades: { frag: 2, plasma: 2 }` instead of `p.grenadeCounts`; `actionTickCount` is global across peers rather than per-player; QR1 player `score` is hardcoded to `0`. |

*(Verified 1:1 with no discrepancies: `0x00`, `0x03`, `0x06`, `0x07`, `0x09`, `0x0a`, `0x0c`, `0x0d` (`mask` before `H_0D` matches §4.1), `0x0f`, `0x10`, `0x12`, `0x13`, `0x15`, `0x1b`, `0x1e`, `0x1f`, `0x20`, `0x23`, `0x24`, `0x28`, `0x29`, `0x2a`, `0x36` bit-widths and field orders; `writeNormal8` 40b PC mode, `writeControlFlags` 10b wire mapping, `writeTranslationalVelocity` 1b zero / 49b full, `writeAngularVelocity` 48b, `writeLocalityPosition` 75b abs, `writeObjectChangeColors` 384b; periodic cadences `0x23` = 15 ticks, `0x24` = 15 ticks, `0x28`/`0x2a` = 15 ticks, `0x05` = 4 ticks; and `0x23` `prevPosition`/`prevUpdateId` baseline resets on respawn and vehicle exit.)*

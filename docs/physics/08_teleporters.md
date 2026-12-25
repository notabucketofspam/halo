# Teleporters (`netgame_flags`, Trigger Volume, Exit Placement & Network Sync)

**Status:** Reversed & Verified (`haloceded.exe` + `haloce.exe` + 4 retail `.map` files)  
**Scope:** `scnr` `netgame_flags` binary layout, multi-map dump (`bloodgulch`, `wizard`, `chillout`, `putput`), trigger volume math, exit placement/facing/velocity handling, anti-loop clearance rule, blocked-exit rules (no telefrag), and network synchronization.

---

## 1. `scnr` `netgame_flags` Binary Layout

In every Halo CE `.map` file, teleporter entrances and exits are stored in the scenario tag's `netgame_flags` reflexive at **`scnr+0x378`** (count: `int32` at `+0x378`, pointer: `uint32` at `+0x37c`, entry stride **`0x94`** = `148` bytes).

| Entry Offset | Type | Field | Notes |
| --- | --- | --- | --- |
| `+0x00..0x0b` | `float[3]` | `position` (`x, y, z`) | World-space center of the teleporter pad / flag. |
| `+0x0c` | `float` | `facing` (radians) | Yaw angle in radians (`0` = `+X`, `π/2` = `+Y`). |
| `+0x10` | `int16` | `type` | `6` = `teleport_from` (entrance), `7` = `teleport_to` (exit). |
| `+0x12` | `int16` | `team_index` / channel | Pairing ID: entrance `type=6` matches exit `type=7` with the same `int16` value. |
| `+0x14` | `uint16` | `identifier` | Tag/block identifier (`28003` on all teleporter flags in the audited maps). |

> **Multi-Exit Behavior:** `FUN_0045c9b0` scans `netgame_flags` sequentially from index `0` to `count - 1` and returns the **first** matching entry (`max_results = 1`). There is no random or round-robin selection across duplicate exits sharing the same `team_index`.

---

## 2. Multi-Map `netgame_flags` Dump Summary

| Map | `netgame_flags` Count | `FROM` (`type=6`) | `TO` (`type=7`) | Pairing Pattern |
| --- | ---: | ---: | ---: | --- |
| `maps/bloodgulch.map` | `191` | `2` | `2` | 2 one-way pairs (channels `0`, `1`: red base → middle, blue base → middle). |
| `maps/wizard.map` | `59` | `4` | `4` | 4 one-way pairs (channels `0..3`), arranged as 2 opposing two-way teleporters. |
| `maps/chillout.map` | `49` | `3` | `3` | 3 one-way pairs (channels `0..2`). |
| `maps/putput.map` (Chiron TL-34) | `134` | `30` | `30` | 30 one-way pairs (channels `0..29`), arranged as 15 two-way teleporters. |

### `bloodgulch.map` Pairs (`scnr+0x378` @ `0x885328`)

| Index | Type | Channel | Position `(x, y, z)` | Facing (rad) |
| ---: | --- | ---: | --- | ---: |
| `2` | `FROM` (`6`) | `0` | `(95.5838, -155.4519, 1.8070)` | `1.5872` |
| `60` | `TO` (`7`) | `0` | `(82.8278, -114.5271, 0.7021)` | `3.0917` |
| `3` | `FROM` (`6`) | `1` | `(40.0569, -82.9160, 1.8149)` | `-1.5769` |
| `61` | `TO` (`7`) | `1` | `(43.7954, -126.2311, 0.2410)` | `-0.1626` |

### `chillout.map` Pairs (`scnr+0x378` @ `0x78ecfc`)

| Index | Type | Channel | Position `(x, y, z)` | Facing (rad) |
| ---: | --- | ---: | --- | ---: |
| `0` | `FROM` (`6`) | `0` | `(1.4611, -4.2043, 0.0010)` | `-1.5708` |
| `1` | `TO` (`7`) | `0` | `(7.2777, 0.9006, 2.3825)` | `-1.5708` |
| `2` | `FROM` (`6`) | `1` | `(12.1521, 2.6357, 3.5358)` | `-0.0105` |
| `3` | `TO` (`7`) | `1` | `(-4.8106, 7.9622, 0.5019)` | `-3.1416` |
| `4` | `FROM` (`6`) | `2` | `(11.1731, 8.0186, 0.0012)` | `0.0000` |
| `5` | `TO` (`7`) | `2` | `(-3.6993, -0.4154, 2.7849)` | `0.0000` |

### `wizard.map` Pairs (`scnr+0x378` @ `0x78eb18`)

| Index | Type | Channel | Position `(x, y, z)` | Facing (rad) |
| ---: | --- | ---: | --- | ---: |
| `0` / `1` | `FROM` / `TO` | `0` | `(12.0203, -0.0511, -4.4163)` → `(-12.0567, 0.0062, -4.4165)` | `0.0000` → `0.0061` |
| `2` / `3` | `FROM` / `TO` | `1` | `(-12.0624, 0.0042, -4.4165)` → `(12.0208, -0.0516, -4.4165)` | `3.1310` → `3.1064` |
| `4` / `5` | `FROM` / `TO` | `2` | `(-0.0088, -11.9714, -4.4990)` → `(0.0096, 11.4389, -4.4990)` | `-1.5817` → `-1.5708` |
| `6` / `7` | `FROM` / `TO` | `3` | `(0.0092, 12.0119, -4.4990)` → `(-0.0033, -11.4969, -4.4990)` | `1.5708` → `1.5708` |

---

## 3. `haloceded.exe` ↔ `haloce.exe` Function Mapping

| `haloceded.exe` | `haloce.exe` | Role |
| --- | --- | --- |
| `FUN_0045cf60` | `FUN_00462190` | Per-player teleporter update (called from `FUN_0045b980`). |
| `FUN_0045c9b0` | — | `netgame_flags` spatial & type/channel lookup (first match). |
| `FUN_0045cab0` | — | Wrapper around `FUN_0045c9b0` returning a single matching flag index (or `-1`). |
| `FUN_0050c300` | `FUN_0055d7a0` | Biped capsule radius/height query for exit-pad occupancy check. |
| `FUN_004efd80` + `FUN_004edba0` | `FUN_00509d50` + … | Object collision query at `dst.position` with mask `0x200380`. |
| `FUN_004df9f0` | — | Sets unit position/orientation after teleport. |
| `FUN_004d39d0` | — | Clears local queue/linked list at `*(DAT_0061fb30 + 0xf88)` via `GlobalFree`. |

---

## 4. Exact Mechanics & Constants

### 4.1 Trigger Volume (`FUN_0045c9b0`)

- **Shape:** Pure **3D sphere** (`(x - fx)² + (y - fy)² + (z - fz)² <= r²`).
- **Radius:** `0.5f` wu (`0x3f000000` IEEE-754).
- **Height / Z bound (`param_2`):** `0.0f` (`0x00000000`) — disabled for teleporters (only checked when `param_2 > 0.0`).
- **Test Point:** Biped/unit world **origin** `obj+0x5c..0x64`, **not** the capsule center.
- **Filter:** `type == 6` (`teleport_from`), `team_index == -1` (any channel).

### 4.2 Anti-Looping / Re-Entry Clearance (`player+0x70`)

Halo CE does **not** use a tick countdown timer for teleporter re-entry. Instead, each runtime player struct (stride `0x200` in `DAT_006e1460`) stores the last teleported `netgame_flags` index at **`player+0x70`** (`int32`, `-1` = cleared):

1. On each tick, if `player+0x70 != -1`, compute the squared 3D distance between `obj+0x5c..0x64` and `netgame_flags[player+0x70].position`.
2. If `dist² > 1.0f` (`0x3f800000`, i.e., `dist > 1.0` wu), reset `player+0x70 = -1`.
3. When triggering a teleporter, ignore the match if `matched_flag_index == player+0x70`.
4. After a successful teleport, call `FUN_0045cab0(-1, 6, 1.0f, 0.0f)` at the destination to record any nearby `teleport_from` flag (within radius `1.0f` wu) into `player+0x70`.

### 4.3 Blocked-Exit Rules (No Telefrag)

Halo CE **does not telefrag**. Before moving the player, `FUN_0045cf60`:

1. Queries the biped capsule radius via `FUN_0050c300(unit_handle, &radius)`.
2. Calls `FUN_004efd80(0x200380, &dst.position, ...)` and `FUN_004edba0(...)` to test whether another object occupies the exit pad.
3. If blocked:
   - If the blocking object is a player-owned unit/biped (`(1 << (obj+0xb4 & 0x1f)) & 3 != 0` and `obj+0x218 != -1`), increments `blocker_player+0xcc` and sets `blocker_player+0xd4 = 1`.
   - Decrements global message cooldown `DAT_005f555c`. When it reaches `0`, resets it to `0x78` (`120` ticks = `4.0 s` at 30 Hz) and prints localized string `0x65` from `ui\multiplayer_game_text` (e.g., *"Teleporter exit blocked"*).
   - Returns without moving the player.

### 4.4 Exit Placement, Facing & Velocity

- **Position:** Placed directly at `dst.position` (`teleport_to` `+0x00..0x0b`) with **no Z offset**.
- **Facing Rotation:** Reads the unit's current forward vector `obj+0x74..0x7c`, computes `yaw = atan2(fy, fx)`, adds `(dst.facing - src.facing)`, recomputes `(cos(yaw), sin(yaw))`, normalizes via `FUN_004019a0`, and writes the new forward vector via `FUN_004df9f0(unit_handle, &new_forward, NULL)`.
- **Velocity / Airborne / Ground Normal / Landing Type:** `FUN_0045cf60` does **not** explicitly zero `obj+0x68..0x70`, nor does it clear `airborne`, `groundNormal`, or `landingType`.

### 4.5 Pseudocode

```c
void player_teleporters_update(player_index_t player_idx) {
    player_t *p = &players[player_idx];
    if (p->unit_handle == NONE) return;
    object_t *unit = get_object(p->unit_handle);

    // 1. Clear last-teleported flag once player leaves 1.0 wu sphere
    if (p->last_teleport_flag != -1) {
        netgame_flag_t *prev = &scnr->netgame_flags[p->last_teleport_flag];
        if (dist_sq(unit->pos, prev->pos) > 1.0f) {
            p->last_teleport_flag = -1;
        }
    }

    // 2. Test for entrance flag (type = 6, radius = 0.5 wu, 3D sphere)
    int src_idx = -1;
    find_netgame_flag(unit->pos, 0.5f, 0.0f, /*type=*/6, /*team=*/-1, 1, &src_idx);
    if (src_idx == -1 || src_idx == p->last_teleport_flag) return;

    netgame_flag_t *src = &scnr->netgame_flags[src_idx];

    // 3. Find first matching exit flag (type = 7, same team_index)
    int dst_idx = -1;
    find_netgame_flag(unit->pos, 0.0f, 0.0f, /*type=*/7, src->team_index, 1, &dst_idx);
    if (dst_idx == -1) {
        error("failed to teleport %d", src->team_index);
        return;
    }

    netgame_flag_t *dst = &scnr->netgame_flags[dst_idx];

    // 4. Exit occupancy check (no telefrag)
    if (exit_pad_blocked(dst->pos, unit_radius(p->unit_handle))) {
        handle_blocked_teleport();
        return;
    }

    // 5. Rotate forward vector by (dst.facing - src.facing) and teleport
    float yaw = atan2f(unit->forward.y, unit->forward.x) + (dst->facing - src->facing);
    vec3 new_forward = normalize((vec3){ cosf(yaw), sinf(yaw), unit->forward.z });
    unit_teleport(p->unit_handle, &new_forward, NULL);

    // 6. Record nearby entrance flag at destination to prevent immediate bounce-back
    p->last_teleport_flag = find_first_netgame_flag(dst->pos, -1, 6, 1.0f, 0.0f);
}
```

---

## 5. Network Synchronization

`FUN_0045cf60` does **not** emit a dedicated teleport wire message or an immediate `0x23` position update packet. Instead:

- Both `haloceded.exe` (`FUN_0045cf60`) and `haloce.exe` (`FUN_00462190`) execute the same teleporter logic locally during their 30 Hz simulation tick.
- `FUN_004d39d0` only frees the local queue at `*(DAT_0061fb30 + 0xf88)` when a player teleports.
- Clients predict teleporters locally and reconcile via the standard periodic `0x23` local player position updates and object state updates.

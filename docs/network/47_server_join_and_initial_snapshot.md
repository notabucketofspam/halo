# 47 — Server Join Sequence, Initial World Snapshot & First Spawn (`haloceded.exe`)

This document traces the exact ordered sequence of packets `haloceded.exe` sends to a newly connected vanilla `haloce.exe` client from the moment `0x0e` (`message_client_join_game_request_packet`) is accepted through the client's first spawned frame, so a clean-room server implementation knows the minimum required handshake and world-sync contract.

---

## 1. Client Slot State Flags (`client + 0x0e` / `server + 0x406 + slot * 0xec`)

Each of the 16 client slots in `server` (`DAT_0061fb2c`) has a stride of `0xec` bytes, base `server + 0x3f8` (so `client + 0x0e` == `server + 0x406`, `client + 0x0c` == `server + 0x404`).

| Bit | Mask | Meaning | Where Set / Cleared |
| --- | --- | --- | --- |
| `1` | `0x02` | **Connected / joined** (pre-game join accepted) | Checked in `FUN_004ccb80` (`(flags >> 1) & 1 != 0` skips re-join) and `FUN_004c9de0` |
| `2` | `0x04` | **Map loaded / in-game ready** | Set in `FUN_004ca570` (`client + 0x0e |= 4`); cleared across all slots in `FUN_004c9bb0` on map rotation |
| `4` | `0x10` | **Alternate active/pending connection flag** | Checked alongside bit `1` in `FUN_004c9de0` |

Server state (`*(short *)(server + 4)`):
- `0`: Pre-game / loading
- `1`: Active gameplay (entered in `FUN_004ca570` once every connected client slot has bit `2` set)
- `2`: PGCR (entered in `FUN_004c9b60` on `game_engine_state = 2`; see `docs/41_map_rotation_and_postgame.md`)

---

## 2. Post-`0x0e` Acceptance Sequence

### 2.1 Validation & Acceptance (`FUN_004ccb80`)
When a client sends Channel 0 packet `0x0e` (`message_client_join_game_request_packet`, class `3`), `FUN_004ccb80(client, pkt)` performs:
1. Checks `server_state` is `0` or `1`.
2. If `(client + 0x0e) & 0x02 != 0`, returns `true` immediately (already joined).
3. Decodes `0x0e` via `FUN_004bcc50(0x5aa490, ..., 3)`.
4. Validates accepting clients (`(server + 6) & 1`), version match (`FUN_0048db50`), free slot (`FUN_004cb3f0`), 16-byte hash (`FUN_004cb0b0`), password (`FUN_004cb200`), and admission/ban checks (`FUN_004c9f70`, `FUN_004ca120`).
5. **Calls `FUN_004cc5b0(server)`** (Channel 1, priority 3):
   - First calls **`FUN_004d89f0()`**, which (when `DAT_00620a10 == 1`) bumps the 2-bit counter `DAT_00620a14` (`(old + 1) & 3`), builds protocol parameters (`FUN_004d8af0`, `FUN_004d8c40`), serializes **`0x22`** (`FUN_004d93e0(..., 0x22, ...)`), and broadcasts it via `FUN_004cc380(server, 1, &DAT_006d8d00, 1, 0, 1, 3)`.
   - Then serializes **`0x21`** (server info & initial player roster, `FUN_004d93e0(..., 0x21, ...)`) and broadcasts it via `FUN_004cc380(server, 1, &DAT_006d8d00, 1, 0, 1, 3)`.
6. Sets `*(uint *)(*client + 0xa88)` to `local_29` (or `4` when `DAT_0059a426 == 0`).
7. **Calls `FUN_004c9330(uVar3, &local_124)`**, which wraps the pre-game Game message (`FUN_004bcd60` + `FUN_00440f90(..., 3, len)`) and sends it **unicast on Channel 0, priority 3** via `FUN_004cc2f0(0, puVar5, (*puVar5 >> 4) << 3, 1, 0, 1, 3)`.

> **Note on Map Rotation (`FUN_004c9de0`):** When rotating maps without dropping GT2 sessions, `FUN_004c9de0` iterates all 16 connected slots (bit `1` or bit `4` set), serializes `0x21` via `FUN_004bcd60(params, buf, 0x21)`, wraps it with the 12-bit outer header `((len + 2) << 4) | 0x0c`, and sends it unicast on **Channel 0, priority 3**.

### 2.2 Client Ready Transition (`FUN_004cd230` → `FUN_004ca570`)
After the client finishes loading/precaching the map, it sends a Channel 0 packet of class **`5`**.
- `FUN_004cd230` decodes the class `5` packet (`FUN_004bcc50(0x5aa490, ..., 5)`).
- If the server is not in a pending map-change state (`server + 0x130f`), it calls **`FUN_004ca570(server, client)`**.

---

## 3. Initial World Snapshot & Object Sync (Channel 1)

Inside **`FUN_004ca570(server, client)`**, the server transitions the client to in-game ready and sends the initial world snapshot on **Channel 1, priority 3**:

1. **Mark client ready:** Sets `*(ushort *)(client + 0x0e) |= 4`.
2. **Send MOTD (`0x36`):** Calls **`FUN_004d1b70()`**, which serializes the up-to-255-byte ASCII MOTD (`FUN_004d93e0(..., 0x36, ...)`) and sends it **unicast on Channel 1, priority 3** via `FUN_004cc2f0(1, &DAT_006d8d00, bits, 1, 0, 0, 3)`.
3. **Update `server_state`:** If `server_state != 1`, checks all 16 client slots; if every active slot has bit `2` set (`& 4`), sets `server_state = 1` and records the start timestamp (`QueryPerformanceCounter` → `server + 0x12c4`).
4. **Add/bind the client's player slot:** Finds the matching player slot (`machine_index == *(short *)(client + 0xc)`), creates or attaches the player (`FUN_004c4700` or `FUN_004c90b0` + `FUN_004745d0`), sets `*(byte *)(client + 0x50) = 1`, and invokes `FUN_00459760(player_handle)` (join event).
5. **Send Initial World Snapshot (`FUN_004ca2f0(server, client)`):**
   - **Existing world objects (`0x1c`–`0x20`):** Calls **`FUN_004ca230(server, &bytes)`** (called twice in `FUN_004ca2f0`). Iterates all objects via `FUN_004e16b0`, skips child/invalid objects (`*(int *)(obj + 4) == 0` and type table `PTR_PTR_005ad06c` entry `+0x10 != -1`), serializes via `FUN_004ded20()`, and sends each **unicast on Channel 1, priority 3** (`FUN_004cc2f0(1, &DAT_006d8d00, bits, 1, 0, 0, 3)`).
   - **Existing players & state:** Loops over all 16 player slots (`server + 0x1ea`, stride `0x20`). For every other player whose client slot has bit `2` set (`& 4`):
     - **`0x07` Player add/sync:** `FUN_00471f70(player_handle, ptr)`
     - **Remote player position/action update:** `FUN_004d4840()` (headered `0x25`/`0x27`/`0x28` as appropriate)
     - **`0x15` Player scoreboard/stats:** `FUN_00461540(0)` (if `FUN_004614e0() != -1`)
     - **`0x08` Player unit/vehicle/weapon sync:** `FUN_00472020(player_handle, ptr, client_idx)` (sent only if the player has a valid unit handle `!= -1` and unit flag `(obj + 0x106) & 4 == 0`)
   - **Game-engine scoreboard (`0x10`–`0x14`):** Calls `game_engine->vtable[0x90](0, client_idx)` (Slayer `0x10`, CTF `0x11`, Oddball `0x12`, KOTH `0x13`, or Race `0x14`).
6. **Announce new player to others (`FUN_004ca4f0`):** Calls `FUN_00471f70` (`0x07`) and `FUN_00461540(0)` (`0x15`).

### Mandatory vs. Optional Messages for Vanilla `haloce.exe`
- **Mandatory to finish loading & start sending `0x0d`:**
  1. Channel 1 **`0x22`** (protocol parameters — establishes initial 2-bit counter `DAT_00620a14`)
  2. Channel 1 / Channel 0 **`0x21`** (server name, map name, game variant, initial player roster)
  3. Channel 0 pre-game class `3` response from `FUN_004c9330`
  4. Channel 1 **`0x07`** (player add/sync for existing players and self)
  5. Channel 1 **`0x1d`** (biped creation) + **`0x08`** (binds `player_index` to spawned biped `object_index` and weapons)
- **Recommended / standard in vanilla:** `0x36` (MOTD), `0x1c`–`0x20` (world vehicles/items/weapons), `0x10`–`0x14` + `0x15` (scoreboards/stats).

### Sequence / Baseline Initialization
- **`0x22` parameter counter:** `DAT_00620a14` is a 2-bit rolling counter (`0..3`), incremented in `FUN_004d89f0` before sending `0x22`.
- **`update_id` / `baseline_id` / `sequence_number`:** Initialized per player slot before `0x27`–`0x2a` updates begin (header widths documented in `docs/21_player_tracking_and_roster.md`: `update_id` = 6 bits, `remote_player_action_update_baseline_id` = 3 bits, `remote_player_update_sequence_number` = 4 bits).

---

## 4. Spawn & First Frame

1. **Biped creation (`0x1d`):** `FUN_0050cef0` creates the player's biped object and sends `0x1d` (definition index, 9-bit `object_index`, 5-bit owner `player_index`, forward/up normals, change colors, initial `point3d`).
2. **Player spawn binding (`0x08`):** `FUN_00472020` sends `0x08` binding `player_index` → spawned biped `object_index`, parent vehicle `object_index`, and the 4 weapon slot `object_index` entries plus active weapon index.
3. **First-frame state updates:** Once the client begins sending `0x0d` input updates (handled by `FUN_004cc8f0` → `FUN_004cab70`), the server streams per-tick updates:
   - **`0x23`**: Local player position update (for the client's own biped)
   - **`0x26`**: Batched remote player action updates (`max_count = 16`)
   - **`0x29`**: Bit-aligned remote player state updates (or `0x2a` when seated in a vehicle)

---

## 5. Complete Sequence Diagram

```mermaid
sequenceDiagram
    participant C as Vanilla haloce.exe
    participant S as haloceded.exe
    C->>S: Ch0 0x0e (join game request, class 3)
    Note over S: FUN_004ccb80 validates version, slot, hash, password, bans
    S->>C: Ch1 0x22 (FUN_004d89f0 protocol params, prio 3)
    S->>C: Ch1 0x21 (FUN_004cc5b0 server info & roster, prio 3)
    S->>C: Ch0 class 3 pre-game state (FUN_004c9330, prio 3)
    Note over C: Loads map & precaches assets
    C->>S: Ch0 class 5 ready packet (FUN_004cd230)
    Note over S: FUN_004ca570 sets client+0x0e |= 4
    S->>C: Ch1 0x36 (FUN_004d1b70 MOTD, prio 3)
    Note over S: If all slots ready -> server_state = 1
    S->>C: Ch1 0x1c..0x20 (FUN_004ca230 existing world objects)
    S->>C: Ch1 0x07 + remote updates + 0x15 + 0x08 (FUN_004ca2f0)
    S->>C: Ch1 0x10..0x14 (game_engine vtable[0x90] scoreboard)
    S->>C: Ch1 0x1d (FUN_0050cef0 biped create) + 0x08 (FUN_00472020 spawn bind)
    C->>S: Ch1/2 0x0d (client input updates)
    S->>C: Ch1/2 0x23 / 0x26 / 0x29 (first-frame state updates)
```

---

## 6. Minimum Clean-Room Server Checklist

- [ ] Accept `0x0e` on Channel 0 (validate protocol version, free slot, password if required).
- [ ] Mark client slot connected (bit `1` / `0x02`).
- [ ] Send **`0x22`** (Channel 1, priority 3) with a valid 2-bit parameter index (`0..3`).
- [ ] Send **`0x21`** (Channel 1, priority 3) with server name, map name, game variant, and current 16-slot player roster.
- [ ] Send Channel 0 pre-game class `3` confirmation (`FUN_004c9330` equivalent).
- [ ] Wait for client's Channel 0 class `5` ready packet.
- [ ] Mark client slot map-loaded/ready (bit `2` / `0x04`) and ensure `server_state == 1`.
- [ ] Send **`0x36`** MOTD (optional/recommended) on Channel 1.
- [ ] Send **`0x1c`–`0x20`** for active world objects on Channel 1.
- [ ] For each existing active player: send **`0x07`**, optional **`0x15`**, and **`0x08`** (if currently spawned).
- [ ] Send active game-mode scoreboard (`0x10`–`0x14`).
- [ ] Broadcast **`0x07`** (+ `0x15`) for the newly joined player to all other clients.
- [ ] Spawn the new player's biped with **`0x1d`** + **`0x08`**.
- [ ] Begin processing **`0x0d`** inputs and replying with **`0x23`** / **`0x26`** / **`0x29`** ticks.

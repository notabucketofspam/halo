# 41 — Match End, PGCR & Map Rotation Lifecycle (`haloceded.exe`)

This document captures the full server-side network lifecycle of a match ending, entering the Post-Game Carnage Report (PGCR), and rotating to a new map (via normal match end, `sv_map_next`, `sv_end_game`, `sv_map_reset`, or `sv_mapcycle_begin`) in `haloceded.exe`. It is intended as a reference for keeping `PyBot` connected and synchronized across map changes.

---

## 1. Match-End & PGCR Broadcasts (`0x16`, `0x17`, `0x19`)

From `docs/39_unknown_messages_batch1.md`, three 1-field game-engine bitstream messages were candidates for game-over / PGCR triggers. Tracing their callers confirms their exact roles:

| Msg ID | Wire Type | Send Function | Verified Meaning |
| --- | --- | --- | --- |
| **`0x16`** | `integer_large` (32 bits) | `FUN_00461960` / inline in `FUN_00468110` | **Game-engine state transition broadcast (`DAT_006e19f0`).** Payload carries the new state value (`1` = Game Over, `2` = PGCR Start, `3` = Post-PGCR / Ready to Cycle). Sent on **channel 1, priority 3** (`FUN_004cc440`). |
| **`0x17`** | `boolean` (1 bit, hardcoded `1`) | `FUN_004629b0` | **Map reset trigger (`sv_map_reset`).** Broadcast on **channel 1, priority 3** after `FUN_00462950()` resets match objects/scores. Only valid while `DAT_006e19f0 == 0`. |
| **`0x19`** | `integer_large` (32 bits) | `FUN_00466080` | **Multiplayer sound event** (NOT game-over/PGCR). Called exclusively from `FUN_00466180`, which indexes `*(int *)(DAT_00629440 + 0x168)` (globals tag multiplayer sound table at `+0x5c`/`+0x60`) and plays the sound via `FUN_005007d0` / `FUN_00500810`. |

### 1.1 The 4-State `game_engine_state` Machine (`DAT_006e19f0`)

| State | Entry Function | Timer (`DAT_006e19e8`) | Network Signal | Behavior |
| --- | --- | --- | --- | --- |
| `0` | Normal match start | — | — | Active gameplay. `sv_map_reset` (`FUN_004cd6e0`) is permitted here. |
| `1` | `FUN_00461720` | `7.0f` (`0x40e00000`) | Broadcast **`0x16` (`1`)** | **Game Over / Pre-PGCR.** Triggered by score limit (`FUN_00468110`), time limit (`FUN_0045b810`), `sv_map_next` (`FUN_004cd690`), `sv_end_game` (`FUN_004cd840`), or `sv_mapcycle_begin` (`FUN_004cd5d0`). Logs final team/player stats. `FUN_0045b980` decrements `DAT_006e19e8 -= 0.033333335f` each tick (fading ambient audio at `<= 2.0f`). |
| `2` | `FUN_00461880` | `5.0f` (`0x40a00000`) | Broadcast **`0x16` (`2`)** + `FUN_004c9b60` | **PGCR Active.** `FUN_00461880` sets flag bit `0x20` at `object + 0x106` for players with valid unit handles. `FUN_004c9b60` flips `server_state` (`server + 4`) from `1` → `2` and broadcasts a framed `network_game_messages_group` packet on **channel 0, priority 3** (`FUN_004c9330` → `FUN_004cc380`). `FUN_0045b840(dt)` counts down `DAT_006e19e8`. |
| `3` | `FUN_00461910` | `DAT_00598a00` (→ `DAT_006e1a00`) | Broadcast **`0x16` (`3`)** | **Post-PGCR / Map-Change Idle.** If `DAT_005f5559 == 1` (`sv_end_game`), sets `DAT_006e19fc = 0` and timer to `0.0f` (server goes idle). Otherwise waits for `DAT_006e1a00 <= 0.0f` in `FUN_0045b840`, then calls **`FUN_004c9bb0(DAT_0061fb2c)`** to rotate to the next map. |

### 1.2 Does the Server Pause `0x0d` Input Processing During PGCR?

- In `FUN_004cc8f0` (channel 1/2 bitstream message dispatcher), message **`0x0d`** is dispatched directly to `FUN_004cab70` **without checking `DAT_006e19f0`**.
- `FUN_004cab70` parses the input update and passes it to `FUN_004ca970` / `FUN_004ca860` regardless of `DAT_006e19f0`.
- However, once the server enters `FUN_004c9bb0` (map transition), it clears each client's in-game ready flag (bit 2 of `client + 0x406`). `PyBot` should **pause sending `0x0d`** after receiving `0x16` (`1`/`2`/`3`) until the new map finishes loading and the bot re-enters gameplay.

---

## 2. Map Rotation & Console Command Handlers

### 2.1 Console Handlers

| Command | Handler | Key Actions |
| --- | --- | --- |
| `sv_map_next` | `FUN_004cd690` | If `server_mode == 2` and `DAT_006e19f0 == 0`: sets `*(uint8*)(DAT_0061fb2c + 0x130f) = 1`, calls `FUN_00461720()` (state → `1`), and calls `FUN_00461960()` (broadcasts `0x16`). |
| `sv_end_game` | `FUN_004cd840` | Sets `DAT_005f5559 = 1`; if `DAT_006e19f0 == 0`, sets `DAT_0061fb2c + 0x130f = 1`, calls `FUN_00461720()`, and calls `FUN_00461960()` (broadcasts `0x16`). Logs `"Server is stopping the game..."`. |
| `sv_map_reset` | `FUN_004cd6e0` | If `DAT_006e19f0 == 0`: calls `FUN_00462950()` (reset match), `FUN_004629b0()` (broadcast **`0x17` = `1`**), and `FUN_00461310()`. Otherwise logs `"Cannot restart the map when the game is over."`. |
| `sv_mapcycle_begin` | `FUN_004cd5d0` | Calls `FUN_0045f150(1)`, `FUN_0048fdc0()`, and if `DAT_006e19f0 == 0`, sets `DAT_0061fb2c + 0x130f = 1`, calls `FUN_00461720()`, and calls `FUN_00461960()`. |

### 2.2 GT2 Session Persistence

**The server keeps the existing GT2 encrypted UDP session alive across map changes.** It does **not** tear down the UDP connection or require a fresh GT2 handshake.

In `FUN_004c9bb0(server)`:
1. Keeps `server` (`DAT_0061fb2c`) and all connected client GT2 sockets intact.
2. Increments the match/game counter `server[0xfc]`.
3. Clears match-level state arrays (`server + 0x4ae`, `0x4b1`, `0x4b2..0x4b5`).
4. For all 16 client slots (stride `0xec`, base `server + 0x406`):
   - Clears bit 2 (`& 0xfb`) — the **map-loaded / in-game ready flag**.
   - Zeroes per-match status bytes at `+0x3fc..0x403` and `+0x448`.
5. Clears map/variant buffers (`server + 0x22`, `0x21 * 4` bytes; `server + 0x43`, `0x36 * 4` bytes) and resets all 16 player slot handles (`server + 0x207`, stride `0x20`) to `-1` (`0xffffffff`).
6. Sets `server_state = 0` (`*(uint16*)(server + 4) = 0`), sets `*(uint8*)(server + 0x130e) = 1`.
7. Copies the new map name from `DAT_006e1a20` into `server + 0x8c` (`strncpy(..., 0x3f)`) and the new game variant from `DAT_006e1a60` into `server + 0x10c`.
8. Calls `FUN_004cb010()` to load the new map, then sets `server_state = 1`.
9. Calls **`FUN_004c9de0(server)`** to notify all connected clients of the new map/session.

### 2.3 Exact Server Packet Sequence (`FUN_004c9de0`)

When `*(uint8*)(server + 0x130e) == 1`:
- Clears `server + 0x130e` and `server + 0x130f`.
- Loops over all 16 client slots (`server + 0x406`, stride `0xec`).
- For every connected client (`(flags & 0x02) != 0` or `(flags & 0x10) != 0`):
  - Serializes pre-game Game message **`0x21`** (`FUN_004bcd60(params, buf, 0x21)`) with a staggered delay/token `local_614` (`1000`, `1100`, `1200`, ...).
  - Wraps it with the standard 12-bit outer header `((len + 2) << 4) | 0x0c`.
  - Sends it **unicast on channel 0, priority 3** via `FUN_004cc2f0(0, buf, len_bits, 1, 0, 0, 3)`.

```mermaid
sequenceDiagram
    participant S as haloceded.exe
    participant C as PyBot (Client)
    Note over S,C: Active Match (DAT_006e19f0 = 0)
    S->>C: Ch1 Msg 0x16 (state=1) — Game Over (7.0s slow-mo)
    Note over S: DAT_006e19e8 counts down (7.0s -> 0.0s)
    S->>C: Ch1 Msg 0x16 (state=2) — PGCR Start (5.0s)
    S->>C: Ch0 Game packet (FUN_004c9b60 -> server_state=2)
    Note over S: DAT_006e19e8 counts down (5.0s -> 0.0s)
    S->>C: Ch1 Msg 0x16 (state=3) — Post-PGCR / Ready to Cycle
    Note over S: FUN_004c9bb0 resets match state & loads new map
    S->>C: Ch0 Framed Msg 0x21 (flags=0x0c, new map/variant)
    Note over C: Reset per-match state baselines (do NOT drop GT2 session)
```

---

## 3. Required Client Responses & State Resets (`PyBot`)

### 3.1 Client Responses During Rotation
- **Keep the GT2 encrypted UDP session alive.** Do not send a disconnect or restart the GT2 handshake on `0x16` or `0x21`.
- **Pause `0x0d` input updates** upon receiving `0x16` (`state` in `{1, 2, 3}`) and keep them paused until the new map loads and the bot receives fresh spawn/world state.
- **Process `0x21` (channel 0)** to extract the new map name and game variant, then complete the standard pre-game ready handshake (same path as initial join after receiving `0x21` / `0x1a` ready signal; see `docs/08_pregame_join_packets.md`).
- **On `0x17` (`boolean = 1`, `sv_map_reset`):** Stay on the current map, reset local scoreboard/entity state, and continue on the existing GT2 session.

### 3.2 Client-Side State to Reset on Map Change
When transitioning on `FUN_004c9bb0` / new `0x21`:
- **Entity / world delta baselines:** Clear all tracked objects, units, vehicles, items, and `0x29`/`0x2a` delta baselines (all object indices are invalidated on map load).
- **Scoreboard baselines:** Reset `0x10`–`0x14` (Slayer/CTF/Oddball/KOTH/Race) and `0x15` player stat baselines.
- **Player roster baseline:** Clear local roster tracking and repopulate from the new `0x21` / `0x07` messages (note that `server` clears all 16 player slot handles in `FUN_004c9bb0` while keeping client connection slots alive).
- **Local input timing / `update_id`:** Pause and resynchronize input tick counters before resuming `0x0d` on the new map.
- **Do NOT reset:** GT2 UDP connection state, encryption keys, or `machine_index` / connection slot identity (the server preserves all of these across `FUN_004c9bb0`).

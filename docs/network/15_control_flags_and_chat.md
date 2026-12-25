# 15 — `0x0d` Read Functions, `control_flags` Wire Width, Disconnect Checks & Chat (`0x0f`)

This document captures the findings from `haloceded.exe` for:
1. The **read** functions of `0x0d`'s body fields (`control_flags`, `real`, `digital_throttle`) — **critical wire-width discovery**.
2. Disconnect/rate-limit logic in `FUN_004ca970` and `FUN_004cbf50`.
3. `control_flags` consumer path (`FUN_004ca860` → `FUN_0046d9b0`).
4. In-game chat message (`0x0f`) bitstream schema and server handler (`FUN_0049f580`).

---

## 1. Critical Finding: `control_flags` Is **10 Bits** on the Wire, Not 15

In type descriptor `0x005a8f80` (`control_flags`):
- Write fn (`+0x50`): `0x004d6d60`
- **Read fn (`+0x54`): `0x004d6e60`**
- Config ptr (`+0x58`): `0x005a8f58`

Disassembly of `0x004d6e60`:
```asm
004d6e66: MOV EBP, dword ptr [EAX + 0x58]            ; EBP = 0x005a8f58
004d6e69: MOV ECX, dword ptr [EBP]                   ; num_bits = 15 (0x0f)
...
004d6e80: CMP byte ptr [ESI + EBP*0x1 + 0x4], 0x1    ; per-bit enabled flag at [0x005a8f5c + bit]
004d6e85: JNZ 0x004d6eb6                             ; skip if disabled (NOT read from wire!)
004d6e91: CALL 0x004bbe00                            ; read 1 bit into [ESP+0x18]
```

Reading the config table at `0x005a8f58`:
- `[0x005a8f58]` = `15` (`0x0000000f`)
- `[0x005a8f5c..0x005a8f6a]` (15 enable bytes):
  `[1, 1, 0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 1, 1, 1]`

| Bit | Enabled on Wire? | Wire Order | Notes |
| --- | --- | --- | --- |
| `0` | **Yes (`1`)** | 1st | Sent & read |
| `1` | **Yes (`1`)** | 2nd | Sent & read |
| `2` | No (`0`) | — | Skipped on wire |
| `3` | No (`0`) | — | Skipped on wire |
| `4` | **Yes (`1`)** | 3rd | Sent & read (in `0x4d0` mask) |
| `5` | No (`0`) | — | Skipped on wire |
| `6` | **Yes (`1`)** | 4th | Sent & read (in `0x4d0` mask) |
| `7` | **Yes (`1`)** | 5th | Sent & read (in `0x4d0` mask) |
| `8` | No (`0`) | — | Skipped on wire |
| `9` | No (`0`) | — | Skipped on wire |
| `10` | **Yes (`1`)** | 6th | Sent & read (in `0x4d0` mask) |
| `11` | **Yes (`1`)** | 7th | Sent & read |
| `12` | **Yes (`1`)** | 8th | Sent & read |
| `13` | **Yes (`1`)** | 9th | Sent & read |
| `14` | **Yes (`1`)** | 10th | Sent & read |

**Total bits actually read/written for `control_flags`: `10` bits** (not `15`).
A client writing 15 bits will shift the bitstream cursor by **+5 bits**, corrupting every subsequent field in `0x0d` (`yaw`, `pitch`, `digital_throttle`, `fixed_width_1bit`, `weapon_index`, `grenade_index`, `integer_medium`).

### Other `0x0d` Read Functions

- **`real` (`0x00598128`, read fn `0x004d5730`)**:
  Reads `0x20` (32) bits via `0x004bbbd0` and returns the bit count. **No range or sanity checks.**
- **`digital_throttle` (`0x005a8fe8`, write fn `0x004d7c00`, read fn `0x004d7c70`)**:
  Reads `0x4` (4) bits via `0x004bbbd0`, unpacks them into two floats via `0x004d7b60`, and returns the bit count. **No range or sanity checks.**

---

## 2. Disconnect & Rate-Limit Checks

### `FUN_004ca970` (Called by `FUN_004cab70` before `FUN_004ca860`)

This is a **tick-rate / speedhack detector** — it does **not** call `FUN_004c98f0` directly, but returns `0` (dropping the update) when a client sends ticks too fast:
- Average tick rate `fVar2` (ticks/sec over window `uVar7` ms, which resets when `uVar7 > 10000`):
  If `fVar2 > 36.0` and `uVar7 > 5000`, returns `0`.
- Instantaneous tick rate `local_8` (ticks/sec since previous update):
  If `local_8 > 39.9` more than **5 consecutive times** (`*(int *)(iVar10 + 0x118) > 5`), returns `0`.

### `FUN_004cbf50` (Caller of `FUN_004c98f0`)

Handles connection-level maintenance and calls `FUN_004c98f0(0)` in two loops:
- When `*(char *)(this + 0x12f9) != 0` and `> 59999` ms have elapsed since `*(int *)(this + 0x12c4)`: disconnects clients matching `(*puVar11 & 1) != 0 && (*puVar11 & 4) == 0`.
- When `*(char *)(this + 0x12f9) == 0`: disconnects any non-null client slot whose flags at `*piVar12 + 0xa8c` have bit `4` (`0x10`) set.
- Otherwise manages keepalive/sync messages via `FUN_004c9330` / `FUN_004cc380` every `5000` ms or `1001` ms (`0x3e9`).

---

## 3. `control_flags` Consumer Path

`FUN_004ca860`:
- Checks sequence number `*(uint *)(param_1 + 4) <= (*param_2 & 0x7fffffff)` and `0 <= *(short *)((int)param_2 + 6) < 2`.
- Copies the `0x20`-byte unit control struct from `param_2 + 2` into `local_40`.
- Submits `local_40` to the player/unit control ring buffer via `FUN_0046d9b0`.
- Caches `local_40[8] & 0x4d0` at `*(uint *)(psVar3 + 0x8e)` (notice `0x4d0` = bits `4, 6, 7, 10`, all of which are enabled on the wire).

---

## 4. In-Game Chat Message (`0x0f`)

From the dispatch switch in `FUN_004cc8f0`:
- `0x0d` → `FUN_004cab70` (client player update)
- **`0x0f` → `FUN_0049f580` (in-game chat message)**
- `0x1a` → `FUN_0046ae90` (team change request)
- `0x34` → `FUN_004cca60` (latency / timing update)
- `0x37` → `FUN_004d00e0` (`rcon_request`)

### Descriptor Schema (`PTR_DAT_005573c0[0x0f]` = `0x005a3e00`)

- `message_type`: `0x0f`
- `max_count`: `1`
- Header field table: `0x00597f98` (count = `0`, no header fields)
- Body fields (`num_fields = 3`, array at `0x005a3e28`):

| Presence Bit | Struct Offset | Type Descriptor | Name | Read / Write Fn | Config Addr | Meaning |
| --- | --- | --- | --- | --- | --- | --- |
| `0` | `+0x00` | `0x00598370` | `integer_small` | `0x004d5600` / `0x004d54d0` | `0x005f556c` | Channel: `0` = all, `1` = team, `2` = vehicle |
| `1` | `+0x04` | `0x00598370` | `integer_small` | `0x004d5600` / `0x004d54d0` | `0x005f556c` | Sender player index (server overwrites with `FUN_004cb670`) |
| `2` | `+0x08` | `0x005a3d98` | `hud_chat_message_ptr` | `0x004d64f0` / `0x004d64c0` | `0x005a3d90` | Wide-string message buffer (512 bytes max on server) |

### Server Handler (`FUN_0049f580`)

1. If `*in_EAX != 0`, discards via `FUN_004d9110()` and returns.
2. Initializes `local_210 = 0` (channel), `local_20c = 0xff` (sender index), `local_208 = local_200` (512-byte buffer).
3. Decodes message fields via `FUN_004d9030(&local_210)`.
4. Resolves sender player index via `FUN_004cb670` and writes `(byte)psVar2` into `local_20c`.
5. Re-encodes message `0x0f` via `FUN_004d93e0` and routes by channel (`local_210`):
   - `0` (global/all): broadcasts via `FUN_004cc440`, logs `"[%S] %s: %s"`.
   - `1` (team): sends via `FUN_004cc2f0` to all players with matching team (`*(int *)(psVar2 + 0x10) == *(int *)(local_224 + 0x10)`), logs `"[%S] %s: %s"`.
   - `2` (vehicle): sends via `FUN_004cc2f0` to all players in the same vehicle (`FUN_0049fd50((uint)local_20c)`).

# 43 — Kick, Ban, Join-Rejection & Disconnect Reason Codes (`haloceded.exe`)

This document documents the server-side join-rejection, kick, ban, and disconnect protocol in `haloceded.exe`, including the exact wire delivery mechanism (Channel 0 framed Game packet + delayed GT2 teardown) and the complete reason-code enum table. It is intended as a reference for `PyBot` to report clear, human-readable disconnect and rejection diagnostics.

---

## 1. Wire Delivery Mechanism (`FUN_004cb460`)

Halo CE dedicated servers do **not** put numeric rejection/kick/ban reason codes inside the GT2 reject or close payload. Instead, `FUN_004cb460(uint reason_code)` handles both local and remote clients:

### 1.1 Remote Clients (Channel 0 Game Packet + 1000 ms Delayed Disconnect)
1. **Serialize packet:** Calls `FUN_004c9330(reason_code, &local_4)` which invokes `FUN_004bcd60` to serialize `message_server_machine_rejected_packet` (`0x005663b0`) and wraps it with `FUN_00440f90(local_600, 3, local_604)` (12-bit outer framing header `((len + 2) << 4) | 0x0c`, matching `docs/08_pregame_join_packets.md`).
2. **Send reliably on Channel 0, Priority 3:**
   ```c
   FUN_004cc2f0(0, puVar2, (uint)(*puVar2 >> 4) << 3, 1, 1, 0, 3);
   ```
   - `channel = 0` (pre-game / reliable control channel)
   - `reliable = 1`
   - `priority = 3`
3. **Schedule delayed GT2 close (`FUN_004c98f0(1000)`):**
   Sets the client slot's pending-disconnect flag (`*(uint8 *)(slot + 0x10) = 1`) and expiry timestamp (`now_ms + 1000` at `slot + 0x18`). The 1000 ms delay ensures the reliable Channel 0 rejection packet is transmitted and acknowledged before the GT2 connection is closed.

### 1.2 Local Clients (UI String Index Offset)
When `*client != 0 && *(char *)(*client + 0xa98) != 0` (listen-server host / local client):
- Maps `reason_code` to UI string index **`reason_code + 0x2b`** (`43 + reason_code`).
- Sets `DAT_0061fb36 = 1` and invokes `FUN_0049f270(reason_code + 0x2b)`.

---

## 2. Complete Reason-Code Enum Table

Extracted from all callers of `FUN_004cb460` and the server logging switch in `FUN_004d0b40`:

| Hex | Dec | UI Index (`+0x2b`) | `FUN_004d0b40` Log Label | Meaning & Trigger Condition | Caller VA(s) in `haloceded.exe` |
| --- | --- | --- | --- | --- | --- |
| `0x00` | `0` | `43` (`0x2b`) | `UNKNOWN` | Server not accepting clients / invalid server state, **or** map checksum / version mismatch (`FUN_0048db50(checksum) != client_0x0e_checksum`) | `FUN_004ccb80` (`0x004ccd0f`, `0x004cceea`) |
| `0x01` | `1` | `44` (`0x2c`) | `UNKNOWN` | 16-byte challenge/key hash mismatch (`FUN_004cb0b0()`) | `FUN_004ccb80` (`0x004ccd9c`) |
| `0x02` | `2` | `45` (`0x2d`) | `BAD PASSWORD` | Incorrect server password (`_wcsncmp(client_pw, server_pw, 8) != 0` while `FUN_004cb200()` indicates password required) | `FUN_004ccb80` (`0x004cce65`) |
| `0x03` | `3` | `46` (`0x2e`) | `GAME FULL` | Server full / admission check failed (`FUN_004c9f70() == 0` or `FUN_004ca120() == 0`) | `FUN_004ccb80` (`0x004cce80`), `FUN_004ccf30` (`0x004ccfe6`) |
| `0x04` | `4` | `47` (`0x2f`) | `BAD CDKEY` | Invalid / bad CD-key | `FUN_004d0b40` switch case `4` |
| `0x05` | `5` | `48` (`0x30`) | `BAD CDKEY` | Invalid / bad CD-key (grouped with case `4`) | `FUN_004d0b40` switch case `5` |
| `0x06` | `6` | `49` (`0x31`) | `BANNED` | Player is banned — used for banned join attempt (`FUN_004cb3f0() == 0`), `sv_ban`, betrayal/TK auto-ban, and CD-key/auth ban callback | `FUN_004ccb80` (`0x004cce9b`), `FUN_004ce8f0` (`0x004ce9c4`), `FUN_004ce580` (`0x004ce657`), `FUN_00527f60` (`0x00527fc5`, `0x00527fe3`) |
| `0x07` | `7` | `50` (`0x32`) | `UNKNOWN` | Kicked by server admin (`sv_kick`) | `FUN_004ce830` (`0x004ce8b8`) |

> [!NOTE]
> `docs/08_pregame_join_packets.md` previously labeled the `FUN_004cb3f0() == 0` check (code `6`) as "server full / slot check" and `FUN_004c9f70()` / `FUN_004ca120()` (code `3`) as "admission / ban / player checks." Cross-referencing with `FUN_004d0b40` confirms they are the reverse: **`3` = `GAME FULL`** and **`6` = `BANNED`**.

---

## 3. Exact Server Log Strings (`FUN_004d0b40`)

| Case | Server Log Line (`FUN_004d1390`) | Console Message (`FUN_004d14a0`) |
| --- | --- | --- |
| `2` | `FAILURE\tBAD PASSWORD\t%s\tmachine %d\t(%S)\tcdkey %S` | `Player (%s) failed to join, incorrect password` |
| `3` | `FAILURE\tGAME FULL\t%s\tmachine %d\t(%S)\tcdkey %S` | `Player (%s) failed to join, game is full` |
| `4`, `5` | `FAILURE\tBAD CDKEY\t%s\tmachine %d\t(%S)\tcdkey %S` | `Player (%s) failed to join, bad cdkey` |
| `6` | `FAILURE\tBANNED\t%s\tmachine %d\t(%S)\tcdkey %S` | `Player (%s) failed to join, banned` |
| `default` | `FAILURE\tUNKNOWN\t%s\tmachine %d\t(%S)\tcdkey %S` | `Player (%s) failed to join, unknown reason` |

---

## 4. Mid-Game Kick & Ban Handlers

| Action | Function | Behavior |
| --- | --- | --- |
| `sv_kick` | `FUN_004ce830` | Refuses local clients (`"sv_kick:  Can't kick a local client!"`), logs `SV_KICK`, calls **`FUN_004cb460(7)`**. |
| `sv_ban` | `FUN_004ce8f0` | Refuses local clients (`"sv_ban:  Can't ban a local client!"`), parses optional duration (`FUN_004d1c70('m', ...)`), adds player to ban list (`FUN_004ce450`), calls **`FUN_004cb460(6)`**. |
| Betrayal / TK auto-ban | `FUN_004ce580` | Logs event (`FUN_004d1390`/`FUN_004d14a0`), calls `FUN_004ce450(0, name)` to ban, then calls **`FUN_004cb460(6)`**. |
| CD-key / auth ban callback | `FUN_00527f60` | Calls `FUN_004ce730()`; if non-zero, calls **`FUN_004cb460(6)`** for matching client slot. |

---

## 5. Key Diagnostic Recommendations for `PyBot`

- Listen for `message_server_machine_rejected_packet` on **Channel 0** both during pre-game join and mid-game.
- Map the received 32-bit `reason_code` using the enum table above (and distinguish `0x00` between bad state / map checksum mismatch based on whether the bot is still in the `0x0e` join phase).
- Expect the server to close the GT2 connection approximately **1000 ms** after sending the Channel 0 rejection packet.

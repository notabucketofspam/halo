# 11 — CD-Key Hash Tracking, Duplicate Checks, and GameSpy `gcdkey` Auth

This document documents how `haloceded.exe` (image base `0x00400000`, `x86:LE:32:default`) parses, stores, checks for duplicates, and validates the 72-character client `cdkey_hash` string from packet `0x0e` (struct offset `+0x22`, `0x49` bytes including NUL terminator).

---

## 1. XREFs to `DAT_005aed24` and `FUN_0052f580`

`DAT_005aed24` holds the GameSpy `gcdkey` **game ID** (`0x319` = `793` for Halo Custom Edition), or `-1` (`0xffffffff`) when GameSpy networking is uninitialized/shut down.

### All XREFs to `DAT_005aed24`

| Address | Type | Function | Role |
| --- | --- | --- | --- |
| `0x004b406d` | READ | `FUN_004b3bf0` | Server tick / status handling |
| `0x004c95e0` | READ | `FUN_004c95e0` | Server shutdown: calls `FUN_0052ff20(DAT_005aed24)` (`gcd_disconnect_all`) |
| `0x004c96e0` | WRITE | `FUN_004c95e0` | Server shutdown: sets `DAT_005aed24 = -1` |
| `0x004cb427` | READ | `FUN_004cb3f0` | Join admission: calls `FUN_0052f580(DAT_005aed24, *(int *)(unaff_ESI + 0x5c))` |
| `0x004cbac9` | READ | `FUN_004cb8a0` | Client disconnect/timeout: `FUN_0052ff20(DAT_005aed24)` if id == `-1` |
| `0x004cbad9` | READ | `FUN_004cb8a0` | Client disconnect/timeout: `FUN_0052fe80(DAT_005aed24, iVar4)` (`gcd_disconnect_user`) |
| `0x004cceb3` | READ | `FUN_004ccb80` | `0x0e` join handler: copies `0x49` bytes from `FUN_0052f580` result for failure logging |
| `0x004ce45a` | READ | `FUN_004ce450` | Ban/kick record helper: looks up `cdkey_hash` via `FUN_0052f580` |
| `0x004ce600` | READ | `FUN_004ce580` | Ban command (`sv_ban`): looks up `cdkey_hash` for logging, calls `FUN_004ce450` + `FUN_004cb460(6)` |
| `0x004ce875` | READ | `FUN_004ce830` | Kick command (`sv_kick`): looks up `cdkey_hash` for logging, calls `FUN_004cb460(7)` |
| `0x00527f40` | READ | `FUN_00527f40` | Thin wrapper around `FUN_0052f580(DAT_005aed24, in_EAX)` |
| `0x00527f6f` | READ | `FUN_00527f60` | Calls `FUN_0052fc40` (`gcd_authenticate_user`) with `DAT_005aed24` |
| `0x00527f7f` | READ | `FUN_00527f60` | Calls `FUN_0052f580` then `FUN_004ce730` (ban check) |
| `0x00529845` | WRITE | `FUN_005297b0` | GameSpy init: sets `DAT_005aed24 = 0x319` (`793`) |
| `0x0052988b` | WRITE | `FUN_00529860` | GameSpy shutdown: sets `DAT_005aed24 = 0xffffffff` |

### All XREFs to `FUN_0052f580`

`FUN_0052f580(int game_id, int local_id)` walks the GameSpy `gcdkey` active-client linked list for `game_id` (`DAT_00626940`, count `DAT_005afb14`, stride `0x10`, head pointer at `(&DAT_00626948)[idx * 4]`) and returns `(char *)(node + 4)` (the stored null-terminated 32-char CD-key hash string), or `&DAT_0054f2fc` if not found.

Callers:
- `FUN_004cb439` (`FUN_004cb3f0`) — copies `0x49` bytes to `client + 0xa0` (null-terminates `client + 0xe9`).
- `FUN_004ccebc` (`FUN_004ccb80`) — reads for `FUN_004d0b40` failure logging (`cdkey %S`).
- `FUN_004ce462` (`FUN_004ce450`) — ban list insertion/update.
- `FUN_004ce608` (`FUN_004ce580`) — `sv_ban` logging.
- `FUN_004ce87b` (`FUN_004ce830`) — `sv_kick` logging.
- `FUN_00527f48` (`FUN_00527f40`) — thin lookup wrapper.
- `FUN_00527f87` (`FUN_00527f60`) — passed into `FUN_004ce730` for ban checking.

---

## 2. How `cdkey_hash` Enters `gcdkey` & Its 72-Character Layout

### Path from `0x0e` to `DAT_005aed24`
1. `FUN_004ccb80` calls `FUN_004cb3f0()`.
2. `FUN_004cb3f0()` resolves the client's IP (replacing `127.0.0.1` with `DAT_00597928`) and calls **`FUN_00527f60(challenge, ip, local_id)`** (with `cdkey_hash` passed in `EAX`).
3. `FUN_00527f60` invokes **`FUN_0052fc40(DAT_005aed24, local_id, ip, challenge, cdkey_hash, &LAB_00528000, 0)`** (`gcd_authenticate_user`).
4. Inside `FUN_0052fc40`:
   - Copies the first `0x20` (`32`) characters of `cdkey_hash` into `local_28[33]` (null-terminated at index `32`).
   - Checks `strlen(cdkey_hash) < 0x48` (`72`); if shorter, sets the deferred error string to `"Bad CD Key"`.
   - Checks the active-client linked list for a duplicate 32-char prefix; if found, sets the deferred error string to `"CD Key in use"`.
   - Allocates a `0x50`-byte auth node (`puVar8`), stores `local_id` at `+0x00`, the 32-char hash string at `+0x04`, `ip` at `+0x2c`, callback `&LAB_00528000` at `+0x40`, and appends it to `(&DAT_00626948)[idx * 4]`.
   - Note: `FUN_0052f580` returns `node + 4`, so `DAT_005aed24`'s table stores only the **32-character key hash** prefix (plus NUL), even though `FUN_004cb3f0` and `FUN_004ccb80` call `strncpy(..., 0x49)`.

### 72-Character `cdkey_hash` Structure (Sample from Frame 8)
```text
4486253cba68da6786359e7ff2c7b467 650b627f a5bfd179baa5e5fae811658e7640e1b0
|---------- 32 chars -----------| |- 8 --| |---------- 32 chars -----------|
     MD5 hash of CD-key           client     challenge/response digest
     (stored at node + 0x04)      salt       (forwarded to GameSpy \resp\)
```
Total: `32 + 8 + 32 = 72` (`0x48`) ASCII hex characters + `1` NUL terminator = `73` (`0x49`) bytes on the wire in packet `0x0e`.

---

## 3. Local Validation vs. Remote GameSpy Validation & `sv_public 0`

- **No local cryptographic key validation:** `haloceded.exe` does **not** use `pidgen.dll`, `binkw32.dll`, or local MD5/CRC verification of the CD-key itself. The only local checks in `FUN_0052fc40` are:
  1. **Length check:** `strlen(cdkey_hash) >= 0x48` (`72`). Failure produces deferred error `"Bad CD Key"`.
  2. **Duplicate check:** 32-char key hash prefix must not match any currently connected node in `(&DAT_00626948)[idx * 4]`. Failure produces deferred error `"CD Key in use"`.
- **Remote GameSpy validation (`FUN_0052faa0`):** When local checks pass, `FUN_0052fc40` calls `FUN_0052faa0`, which formats:
  ```text
  \auth\\pid\%d\ch\%s\resp\%s\ip\%d\skey\%d
  ```
  obfuscates it with `FUN_0052f550()`, and sends it via `sendto(DAT_005711b0, ..., (sockaddr *)&to_005af8c0, 0x10)` unless `DAT_005afb18 == 1` (GameSpy offline/no-auth flag).
- **Ban check (`FUN_004ce730`):** Immediately after `FUN_0052fc40`, `FUN_00527f60` looks up the stored 32-char hash via `FUN_0052f580` and calls `FUN_004ce730()`. If the hash is banned (and the ban has not expired), `FUN_00527f60` calls `FUN_004cb460(6)` (reject/kick) and returns `0`.
- **`sv_public 0` (LAN mode):** The `sv_public` console variable string (`0x0056014c`) has no branch inside `FUN_004ccb80`, `FUN_00527f60`, `FUN_0052fc40`, or `FUN_0052faa0`. The only offline gate in `FUN_0052faa0` is `DAT_005afb18 == 1`.

---

## 4. Duplicate `cdkey_hash` Check & Kick/Reject Path

The duplicate check occurs inside **`FUN_0052fc40`** (`gcd_authenticate_user`, `0x0052fc40`):

1. Copies the incoming client's first `32` bytes (`0x20`) into `local_28[33]`.
2. Walks the linked list of connected/pending client auth nodes at `(&DAT_00626948)[iVar4 * 4]`.
3. Performs a byte-by-byte string comparison (`strcmp`) between `local_28` and `(char *)(*piVar10 + 4)`.
4. On match:
   - Sets `local_4c = FUN_00533c80("CD Key in use")`.
   - Still appends the new `0x50`-byte node to the linked list.
   - Sets `node[0x11]` (`+0x44`) = `local_4c` (`"CD Key in use"`).
   - Sets `node[0x0e]` (`+0x38`) = `2` (local failure state).
   - Returns without calling `FUN_0052faa0` (no packet is sent to the GameSpy auth server).
5. On the next `gcd_think` tick, the deferred failure is delivered to callback `&LAB_00528000` with `"CD Key in use"`, which rejects/kicks the duplicate client.

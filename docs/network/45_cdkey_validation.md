# 45 — GameSpy CD-Key Validation (`gcd`) Protocol (`haloceded.exe`)

This document describes the GameSpy CD-key validation (`gcd`) protocol implemented in `haloceded.exe`, including master auth endpoint initialization, the XOR obfuscation scheme, client-to-server challenge/response handling, server-to-master verification packets, the in-band `;` (`0x3B`) UDP demultiplexing callback, and timeout/rejection behavior.

> **Context:** See `docs/08_pregame_join_packets.md` for the `0x0e` join request packet, `docs/43_kick_ban_reject_reasons.md` for rejection/ban reason codes (`0x04`/`0x05` `BAD CDKEY`, `0x06` `BANNED`), and `docs/44_server_browser_and_master_queries.md` for `FUN_0052ca70` (`qr2_parse_query`).

---

## 1. Master Auth Server Endpoint & Initialization

### Initialization Chain
1. `FUN_005297b0` initializes QR2 (`FUN_0052cd60`), registers the custom callback (`FUN_0052bf50`), sets the game ID global `DAT_005aed24 = 0x319` (`793`), and calls **`FUN_00530200(qrec, 0x319, DAT_005aed28)`** (`gcd_init_qr2`).
2. `FUN_00530200` configures the `gcd` module:
   - Sets offline/LAN bypass flag: `DAT_005afb18 = (param_3 == 0)` (when `DAT_005aed28 == 0`, no master auth packets are sent or processed).
   - Stores the QR2 UDP socket: `DAT_005711b0 = *qrec` (shares the game/QR2 socket, default UDP `2302`).
   - Registers the `;` (`0x3B`) packet callback at **`qrec + 0xD4`** (`qrec[0x35] = FUN_0052ffb0`).
   - Builds the master auth `sockaddr_in` (`to_005af8c0`):
     - **Host IP:** `qrec[0x32]` (`qrec + 0xC8`) — reuses the IP resolved for **`s1.master.hosthpc.com`** during `qr2_init`.
     - **UDP Port:** **`29910`** (`htons(0x74d6)`).
   - Calls `FUN_0052f2e0(gameid)` (`0x319` = `793`), which seeds the PRNG with `GetTickCount()`, allocates a game slot (up to 4 in `DAT_00626940`), and initializes the XOR key at `DAT_005af4b0`.

| Constant / Global | Value | Purpose |
| --- | --- | --- |
| Master auth host | `s1.master.hosthpc.com` (reused from `qrec[0x32]`) | GameSpy CD-key validation server |
| Master auth port | UDP `29910` (`0x74d6`) | `gcd` validation endpoint |
| `gameid` (`DAT_005aed24`) | `0x319` (`793`) | Halo CE GameSpy product ID |
| `DAT_005afb18` | `1` if `DAT_005aed28 == 0`, else `0` | Disables master auth UDP traffic when `1` |
| `DAT_005711b0` | `*qrec` | Shared QR2 / game UDP socket |
| `qrec + 0xD4` (`qrec[0x35]`) | `FUN_0052ffb0` | Incoming `;` (`0x3B`) `gcd` packet callback |

---

## 2. XOR Obfuscation (`FUN_0052f550`)

All `gcd` UDP packets between the server and the master auth server are XOR-obfuscated in-place with the repeating 7-byte ASCII key **`"gamespy"`** (`DAT_005af4b0`):

```c
// Initialized in FUN_0052f2e0:
// DAT_005af4b0 = "gamespy\0" (0x67, 0x61, 0x6d, 0x65, 0x73, 0x70, 0x79, 0x00)
for (int i = 0; i < len; i++) {
    buf[i] ^= key[i % 7];
}
```

### Why Incoming Packets Start with `;` (`0x3B`)
Because every plaintext GameSpy `gcd` packet begins with `\` (`0x5C`), XORing the first byte with `'g'` (`0x67`) produces:
```text
0x5C ^ 0x67 = 0x3B = ';'
```
`FUN_0052ca70` (`qr2_parse_query`) checks `buf[0] == ';'` and immediately dispatches the raw UDP packet to `qrec[0x35]` (`FUN_0052ffb0`).

---

## 3. Client-to-Server Authentication (`FUN_00527f60` → `FUN_0052fc40`)

When a client attempts to join, `FUN_00527f60` invokes:
1. **`FUN_0052fc40(DAT_005aed24, localid, userip, challenge, response, &LAB_00528000, 0)`** (`gcd_authenticate_user`):
   - Extracts the first **`0x20` (32) bytes** of `response` as the client's CD-key hash (`local_28`).
   - Validates `strlen(response) >= 0x48` (72 bytes); if shorter, marks the node failed (`state = 2`) with error string **`"Bad CD Key"`**.
   - Scans the connected client list (`DAT_00626948`) for an identical 32-byte CD-key hash; if found, marks the node failed (`state = 2`) with error string **`"CD Key in use"`**.
   - Allocates a `0x50`-byte client node storing `localid` (`+0x00`), 32-byte key hash (`+0x04`), `skey` (`+0x28`), `userip` (`+0x2C`), `timestamp` (`+0x30`), `retries` (`+0x34`), `state` (`+0x38`), `instance` (`+0x3C`), `callback` (`+0x40`), `errmsg` (`+0x44`), and cached `\auth\` packet buffer/size (`+0x48`/`+0x4C`).
   - Calls `FUN_0052faa0` to send the `\auth\` packet to the master server.
2. **`FUN_0052f580(DAT_005aed24, localid)`** (`gcd_getkeyhash`): retrieves the stored 32-byte CD-key hash string for the client.
3. **`FUN_004ce730()`**: checks the ban list; if banned, calls **`FUN_004cb460(6)`** (`BANNED`) for the matching client slot (`DAT_0061fb2c + 0x454`, stride `0x3b * 4`).

---

## 4. Server-to-Master & Master-to-Server Packets

All packets below are XOR-encoded with `"gamespy"` before `sendto()` and XOR-decoded with `"gamespy"` on receive.

### Outgoing (Server → `s1.master.hosthpc.com:29910`)

| Function | Plaintext Format | Purpose |
| --- | --- | --- |
| `FUN_0052faa0` | `\auth\\pid\%d\ch\%s\resp\%s\ip\%d\skey\%d` | Authenticate joining client. `skey = (GetTickCount() ^ rand()) & 0x3fff`. |
| `FUN_0052f9a0` | `\disc\\pid\%d\cd\%s\ip\%d` | Notify master that client with CD-key hash `cd` disconnected. |
| `FUN_0052f820` | `\uon\\skey\%d` or `\uoff\\skey\%d` | Reply to master `\ison\` query (`\uon\` if client node exists and `state == 3`, else `\uoff\`). |
| `FUN_0052f6e0` | `\ucount\%d` | Reply to master `\ucount\` query with the number of tracked client nodes for `pid`. |

### Incoming (Master → Server, routed via `buf[0] == ';'` → `FUN_0052ffb0`)

| Keyword | Handler | Fields | Behavior |
| --- | --- | --- | --- |
| `\uok\` | `FUN_0052f5e0(buf, 1)` | `skey`, `cd` | Matches client node by `cd` + `skey` (if `state != 3`); sets **`state = 1`** (validated). |
| `\unok\` | `FUN_0052f5e0(buf, 0)` | `skey`, `cd`, `errmsg` | Matches client node by `cd` + `skey` (if `state != 3`); sets **`state = 2`** (invalid) and duplicates `errmsg`. |
| `\ison\` | `FUN_0052f820` | `skey`, `cd` | Checks if client with hash `cd` is active (`state == 3`) and replies `\uon\` or `\uoff\`. |
| `\ucount\` | `FUN_0052f6e0` | `pid` | Counts connected client nodes for `pid` and replies `\ucount\%d`. |

---

## 5. Polling, Retries, Timeout & Rejection (`FUN_00530310`)

`FUN_00530310` (`gcd_think`) polls `DAT_005711b0` via non-blocking `select()` and dispatches received packets to `FUN_0052ffb0`. It then walks every client node:

- **`state == 0` (Pending):**
  - Retransmits the cached XOR-encrypted `\auth\` packet every **2000 ms**.
  - After **3 attempts** (`retries > 2`), **fails open**: invokes the auth callback with `authenticated = 1` and message **`"Validation Timeout"`**, sets `state = 3`, and frees the cached packet buffer.
- **`state == 1` (Validated):**
  - Invokes the auth callback with `authenticated = 1` and message **`"Validated"`**, sets `state = 3`, and frees the cached packet buffer.
- **`state == 2` (Failed / Invalid):**
  - Unlinks the client node from the list, invokes the auth callback with `authenticated = 0` and `errmsg` (e.g., `"Bad CD Key"`, `"CD Key in use"`, or master `\errmsg\`), and frees the node.
  - Rejection is delivered via `FUN_004cb460` (`0x04`/`0x05` `BAD CDKEY` or `0x06` `BANNED`; see `docs/43_kick_ban_reject_reasons.md`).

# 07 — Decrypted Game Packets & Halo CE Packet Table (`haloceded.exe`)

This document summarizes the offline decryption of `docs/sample_packets.tsv` and maps Halo CE's high-level `network_game_messages_group` packet table passed to `FUN_004bcc50` / `FUN_004bcd60` in `haloceded.exe` (image base `0x00400000`, `x86:LE:32:default`).

---

## 1. Offline DH Recovery & Decryption Results (`tools/gt2_parser.py`)

Using the hardcoded DH parameters from [`06_dh_params_and_tea_encrypt.md`](06_dh_params_and_tea_encrypt.md) ($g = 3$, $p = 65537$):

| Field | Value |
| --- | --- |
| `client_pub` (from `0x03`, frame 5) | `10503` (`0x00000000000000000000000000002907`) |
| `server_pub` (from `0x04`, frame 6) | `13126` (`0x00000000000000000000000000003346`) |
| Recovered client private exponent `x` | `3280` (`0x0cd0`) |
| Shared secret (`pow(server_pub, x, 65537)`) | `000000000000000000000000000032c2` |
| Decrypted game packets (`0x00` + unreliable) | **1204 total: 1202 CRC OK, 2 CRC FAIL** |

The only 2 packets failing CRC32 are frames `1` and `2` (unconnected GameSpy server query/response traffic on UDP port `53667` prior to the GT2 handshake).

---

## 2. Handshake Sequence (`docs/sample_packets.tsv`)

### Phase A — GT2 Connection Handshake (Frames 3–6)

| Frame | Direction | Type | Seq / Exp | Details |
| --- | --- | --- | --- | --- |
| 3 | `2303→2304` | `0x01` (`CLIENT_CHALLENGE`) | `seq=0 exp=0` | 32-byte client challenge |
| 4 | `2304→2303` | `0x02` (`SERVER_CHALLENGE`) | `seq=0 exp=1` | 32-byte response (**PASS** `FUN_00539750`) + 32-byte server challenge |
| 5 | `2303→2304` | `0x03` (`CLIENT_RESPONSE`) | `seq=1 exp=1` | 32-byte response (**PASS** `FUN_00539750`) + `client_key_seed` (`0x2907`) + `app_connect_data` (`276a0900` = `616999`) |
| 6 | `2304→2303` | `0x04` (`ACCEPT`) | `seq=1 exp=2` | `server_key_seed` (`0x3346`) |

### Phase B — First Decrypted Game Packets (Frames 7–31)

| Frame | Direction | Mode | Len (B) | CRC32 | First 32 Bytes (Hex, body excl. CRC32) |
| --- | --- | --- | --- | --- | --- |
| 7 | `2304→2303` | `REL` | 38 | `OK` | `22c02010202737b74666870700000000000000000020c6f6f6467656c7368606` |
| 8 | `2303→2304` | `REL` | 414 | `OK` | `9ac19410d05636371776560692e606120622f646070000000000000000000000` |
| 9 | `2304→2303` | `REL` | 372 | `OK` | `70298c3401e401800020018401b001bc0180000c01140180004c019401c801d8` |
| 10 | `2303→2304` | `REL` | 14 | `OK` | `0ac0081000000000a0b1` |
| 11 | `2304→2303` | `REL` | 1288 | `OK` | `04cd06087c1418200ff0ff0f0400000000fcff1f000001000000000860224bd5` |
| 12 | `2304→2303` | `REL` | 814 | `OK` | `2aebbb255831b7f1ff0f0000000000cc0140f3ff2cfedfffff0a5838fb0a81c0` |
| 14 | `2304→2303` | `UNR` | 22 | `OK` | `1258e084012f00000040000000e0ffffff0f` |
| 15 | `2304→2303` | `UNR` | 22 | `OK` | `1258e084812f00000040000000e0ffffffcf` |
| 16 | `2304→2303` | `REL` | 273 | `OK` | `0d095407f01207f2ff0f0000000000fcff1f0000010000000004000000000000` |
| 17 | `2303→2304` | `REL` | 16 | `OK` | `0cb8290c0438125fa0fffff7` |
| 18 | `2303→2304` | `REL` | 9 | `OK` | `05b80110a0` |
| 19 | `2304→2303` | `REL` | 17 | `OK` | `0dc804010800fcff1f63c8006c` |
| 20 | `2304→2303` | `UNR` | 20 | `OK` | `1068040034357b10062ea630b90da74f` |
| 21 | `2303→2304` | `REL` | 9 | `OK` | `05b8012024` |
| 22 | `2303→2304` | `REL` | 9 | `OK` | `05b801302c` |
| 23 | `2304→2303` | `UNR` | 15 | `OK` | `0bd8048210feff1f63c80c` |
| 24 | `2303→2304` | `REL` | 9 | `OK` | `05b8014038` |
| 25 | `2304→2303` | `UNR` | 15 | `OK` | `0bd8048218feff1f63c800` |
| 26 | `2303→2304` | `REL` | 9 | `OK` | `05b80150d4` |
| 28 | `2304→2303` | `UNR` | 15 | `OK` | `0bd8048220feff1f63c8f4` |
| 29 | `2303→2304` | `REL` | 9 | `OK` | `05b8016090` |
| 30 | `2304→2303` | `REL` | 12 | `OK` | `088818220010f04a` |
| 31 | `2304→2303` | `UNR` | 15 | `OK` | `0bd8048228feff1f63c894` |

*(Frame 7 contains the nibble-shifted map name `bloodgulch`, followed by frame 8's client join data and subsequent server world/object updates.)*

---

## 3. High-Level Packet Definition Table (`network_game_messages_group`)

- **Table Descriptor:** `0x005aa490`
  - `+0x00`: `0x00565c30` (`"network_game_messages_group"`)
  - `+0x04`: `39` (`0x0027` entries, `0x00`–`0x26`)
  - `+0x06`: `8` bytes per entry
  - `+0x10`: `0x005aa358` (pointer to entry array)
- **Entry Layout (8 bytes):** `(uint16_t packet_class, uint16_t pad, uint32_t descriptor_ptr)`
- **Dispatch (`FUN_004cc620`):** Checks `uint16_t` header at `buf[0..1]` and reads `packet_type` from the **last byte** of the decrypted body (`buf[len - 1]`).
- **Decoding (`FUN_004bcc50`):** Validates `0 <= packet_type < 39`, checks `packet_class`, and calls `FUN_004bcef0` with the entry's descriptor pointer.

| ID (Hex / Dec) | Class | Descriptor VA | Server Dispatch Handler (`FUN_004cc620`) |
| --- | --- | --- | --- |
| `0x00` (0) | `0` | `0x005a97a8` | — |
| `0x01` (1) | `0` | `0x005a97d0` | `FUN_004bcc50` → `FUN_004ccac0` |
| `0x02` (2) | `1` | `0x005a97f8` | — |
| `0x03` (3) | `1` | `0x005a982c` | — |
| `0x04` (4) | `2` | `0x005a9888` | — |
| `0x05` (5) | `2` | `0x005a98c4` | — |
| `0x06` (6) | `2` | `0x005a98ec` | — |
| `0x07` (7) | `2` | `0x005a9914` | — |
| `0x08` (8) | `2` | `0x005a993c` | — |
| `0x09` (9) | `2` | `0x005a9964` | — |
| `0x0a` (10) | `2` | `0x005a99dc` | — |
| `0x0b` (11) | `2` | `0x005a9a04` | — |
| `0x0c` (12) | `2` | `0x005a998c` | — |
| `0x0d` (13) | `6` | `0x005a99b4` | — |
| `0x0e` (14) | `3` | `0x005a9a88` | `FUN_004ccb80` (client join game request) |
| `0x0f` (15) | `3` | `0x005a9ac4` | `FUN_004ccf30` |
| `0x10` (16) | `3` | `0x005a9b00` | `FUN_004cd000` |
| `0x11` (17) | `3` | `0x005a9b28` | `FUN_004cd060` |
| `0x12` (18) | `3` | `0x005a9b64` | `FUN_004cd0b0` |
| `0x13` (19) | `3` | `0x005a9b8c` | `FUN_004cd110` |
| `0x14` (20) | `3` | `0x005a9bb4` | `FUN_004cd1d0` |
| `0x15` (21) | `3` | `0x005a9bdc` | `FUN_004cd160` |
| `0x16` (22) | `4` | `0x005a9c40` | — |
| `0x17` (23) | `4` | `0x005aa018` | — |
| `0x18` (24) | `4` | `0x005aa060` | — |
| `0x19` (25) | `4` | `0x005aa088` | — |
| `0x1a` (26) | `5` | `0x005aa0b0` | `FUN_004cd230` |
| `0x1b` (27) | `5` | `0x005aa118` | `FUN_004bcc50` → `FUN_004ca860` |
| `0x1c` (28) | `5` | `0x005aa154` | `FUN_004cd2c0` |
| `0x1d` (29) | `5` | `0x005aa190` | `FUN_004cd340` |
| `0x1e` (30) | `5` | `0x005aa1b8` | `FUN_004cd3a0` |
| `0x1f` (31) | `5` | `0x005aa1f4` | — |
| `0x20` (32) | `5` | `0x005aa230` | — |
| `0x21` (33) | `6` | `0x005aa258` | — |
| `0x22` (34) | `6` | `0x005aa280` | — |
| `0x23` (35) | `7` | `0x005aa2bc` | `FUN_004cd400` |
| `0x24` (36) | `7` | `0x005aa2e4` | `FUN_004cd460` |
| `0x25` (37) | `7` | `0x005aa30c` | `FUN_004cd1d0` |
| `0x26` (38) | `0` | `0x00000000` | — |

### Packet Class Breakdown
- **Class 0 (`0x00`–`0x01`):** Broadcast game search / client ping
- **Class 1 (`0x02`–`0x03`):** Server game advertise / server pong
- **Class 2 (`0x04`–`0x0c`):** Server pregame/handshake control (new client challenge, machine accepted/rejected, game settings update, countdown, keep-alive, begin game, graceful exit)
- **Class 3 (`0x0e`–`0x15`):** Client pregame requests (join game request `0x0e`, add/remove player, settings, player settings, game start, graceful exit, map precached)
- **Class 4 (`0x16`–`0x19`):** Server ingame updates (object creation/deletion, projectile/equipment/weapon/player/biped/vehicle updates, HUD/effect/action, add/remove player, game over)
- **Class 5 (`0x1a`–`0x20`):** Client ingame messages (loaded, game update, add/remove player, graceful exit, host crashed, join new host)
- **Class 6 (`0x0d`, `0x21`–`0x22`):** Server reconnect / postgame control
- **Class 7 (`0x23`–`0x25`):** Client postgame messages (remove player, switch to pregame, graceful exit)

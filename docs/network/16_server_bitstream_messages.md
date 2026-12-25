# 16 — Server Bitstream Messages (`PTR_DAT_005573c0`)

This document maps the 57-entry bitstream message descriptor table `PTR_DAT_005573c0` (`0x00`–`0x38`) in `haloceded.exe` (image base `0x00400000`), documents `DAT_00620a10` and `DAT_005574a7`, records the descriptor headers for the main server-to-client message IDs, and summarizes the server-to-client bit-1 packet histogram from `docs/sample_packets.tsv`.

---

## 1. Header Extension & Element Count Lookup Tables

- **`DAT_00620a10` (`0x00620a10`)**: Value is `0x00000000` (read-only across 17 `READ` XREFs in `FUN_004d87f0`–`FUN_004d9910`, `0x0047c840`/`0x0047c870`, etc.). Because it is `0`, the optional 3-bit (`1 + 2`) header extension in `FUN_004d9910` is **not** present in this build; the base bitstream message header is always **7 bits** (1-bit `header_flag` + 6-bit `message_type`).
- **`DAT_005574a7` (`0x005574a7`)**: `ceil(log2(max_count))` bit-width table indexed by `descriptor->max_count` when `max_count >= 2`:
  - `max_count = 2` → `1` bit
  - `max_count = 3..4` → `2` bits
  - `max_count = 5..8` → `3` bits
  - `max_count = 9..16` → `4` bits (e.g., `0x26` and `0x35`)
  - `max_count = 17..32` → `5` bits
  - `max_count = 33..63` → `6` bits

## 2. Descriptor Table `PTR_DAT_005573c0` (`0x00`–`0x38`)

Descriptor layout observed from `0x005a3e00` (`0x0f`) and the server-to-client descriptors:
- `+0x00`: `uint32_t message_type`
- `+0x04..+0x13`: `int32_t[4]` (`-1`)
- `+0x14`: `uint32_t max_count`
- `+0x18`: `uint32_t unk_18` (`0`)
- `+0x1c`: `void *header_field_table` (`0x00597f98` = empty table)
- `+0x20`: `uint32_t num_fields`
- `+0x24`: `int32_t` (`-1`)
- `+0x28`: inline array of body field descriptors

| ID (Hex / Dec) | Descriptor VA |
| --- | --- |
| `0x00` (0) | `0x005ac0a8` |
| `0x01` (1) | `0x005a7078` |
| `0x02` (2) | `0x005a6d40` |
| `0x03` (3) | `0x005a7458` |
| `0x04` (4) | `0x005abe70` |
| `0x05` (5) | `0x005aba90` |
| `0x06` (6) | `0x005a3ee8` |
| `0x07` (7) | `0x00599748` |
| `0x08` (8) | `0x005997c0` |
| `0x09` (9) | `0x005abc50` |
| `0x0a` (10) | `0x005998b8` |
| `0x0b` (11) | `0x00598230` |
| `0x0c` (12) | `0x005abca8` |
| `0x0d` (13) | `0x005a92a0` |
| `0x0e` (14) | `0x00599978` |
| `0x0f` (15) | `0x005a3e00` |
| `0x10` (16) | `0x005995f0` |
| `0x11` (17) | `0x00598df0` |
| `0x12` (18) | `0x00599410` |
| `0x13` (19) | `0x00598f70` |
| `0x14` (20) | `0x005994f0` |
| `0x15` (21) | `0x00598ac8` |
| `0x16` (22) | `0x00598c10` |
| `0x17` (23) | `0x00598c58` |
| `0x18` (24) | `0x00598a08` |
| `0x19` (25) | `0x005992d8` |
| `0x1a` (26) | `0x005996d0` |
| `0x1b` (27) | `0x005abda0` |
| `0x1c` (28) | `0x005abb28` |
| `0x1d` (29) | `0x005abf60` |
| `0x1e` (30) | `0x005a6f90` |
| `0x1f` (31) | `0x005a6c48` |
| `0x20` (32) | `0x005a7320` |
| `0x21` (33) | `0x005a96a0` |
| `0x22` (34) | `0x005ac238` |
| `0x23` (35) | `0x005aa9d8` |
| `0x24` (36) | `0x005aaa40` |
| `0x25` (37) | `0x005aab40` |
| `0x26` (38) | `0x005aabe8` |
| `0x27` (39) | `0x005aacd8` |
| `0x28` (40) | `0x005aad20` |
| `0x29` (41) | `0x005aae10` |
| `0x2a` (42) | `0x005aaec8` |
| `0x2b` (43) | `0x005a71b8` |
| `0x2c` (44) | `0x005a7150` |
| `0x2d` (45) | `0x005a7230` |
| `0x2e` (46) | `0x005a72a8` |
| `0x2f` (47) | `0x00598998` |
| `0x30` (48) | `0x005a6eb8` |
| `0x31` (49) | `0x005ac0f0` |
| `0x32` (50) | `0x005ac158` |
| `0x33` (51) | `0x005a6f28` |
| `0x34` (52) | `0x005a8e18` |
| `0x35` (53) | `0x005aa4a8` |
| `0x36` (54) | `0x005aa840` |
| `0x37` (55) | `0x005aa680` |
| `0x38` (56) | `0x005aa748` |

## 3. Key Server-to-Client Message Descriptor Headers

| ID | Descriptor VA | `max_count` | Header Table | `num_fields` | Notes |
| --- | --- | --- | --- | --- | --- |
| `0x02` | `0x005a6d40` | `1` | `0x005a6bf0` | `3` | Seen in Frames 14, 15 (UNR, 18 B) |
| `0x03` | `0x005a7458` | `1` | `0x005a6bf0` | `5` | Seen once in capture (REL, 23 B) |
| `0x04` | `0x005abe70` | `1` | `0x005abe08` | `4` | Seen in Frame 30 (REL, 8 B; 4 total) |
| `0x05` | `0x005aba90` | `1` | `0x005aba28` | `6` | — |
| `0x1f` | `0x005a6c48` | `1` | `0x00597f98` (empty) | `12` | Seen in Frame 12 (REL, 810 B) |
| `0x20` | `0x005a7320` | `1` | `0x00597f98` (empty) | `16` | Seen in Frame 16 (REL, 269 B) |
| `0x21` | `0x005a96a0` | `1` | `0x00597f98` (empty) | `11` | Seen in Frame 9 (REL, 368 B) |
| `0x23` | `0x005aa9d8` | `1` | `0x00597f98` (empty) | `3` | Seen 41× (UNR, 16–27 B) |
| `0x26` | `0x005aabe8` | `16` (4-bit count) | `0x005aaaf8` | `7` | Dominant S→C update (541×, 6–56 B) |
| `0x35` | `0x005aa4a8` | `16` (4-bit count) | `0x00597f98` (empty) | `2` | — |
| `0x36` | `0x005aa840` | `1` | `0x00597f98` (empty) | `1` | Seen in Frame 11 (REL, 1284 B) |

## 4. Capture Histogram (`docs/sample_packets.tsv`)

First-message decoding of all decrypted server-to-client (`2304→2303`) bit-1 packets via `tools/gt2_parser.py`:

| Message ID | Total | Reliable | Unreliable | Min Len (B) | Max Len (B) |
| --- | --- | --- | --- | --- | --- |
| `0x26` | 541 | 1 | 540 | 6 | 56 |
| `0x23` | 41 | 0 | 41 | 16 | 27 |
| `0x04` | 4 | 4 | 0 | 8 | 8 |
| `0x02` | 2 | 0 | 2 | 18 | 18 |
| `0x21` | 1 | 1 | 0 | 368 | 368 |
| `0x36` | 1 | 1 | 0 | 1284 | 1284 |
| `0x1f` | 1 | 1 | 0 | 810 | 810 |
| `0x20` | 1 | 1 | 0 | 269 | 269 |
| `0x03` | 1 | 1 | 0 | 23 | 23 |

### Selected Frame Headers

| Frame | Mode | Body Len (B) | `flen` | `hflag` | `msg_type` |
| --- | --- | --- | --- | --- | --- |
| 9 | REL | 368 | 368 | `0` | `0x21` |
| 11 | REL | 1284 | 1284 | `0` | `0x36` |
| 12 | REL | 810 | 810 | `0` | `0x1f` |
| 14 | UNR | 18 | 18 | `1` | `0x02` |
| 15 | UNR | 18 | 18 | `1` | `0x02` |
| 16 | REL | 269 | 269 | `0` | `0x20` |
| 19 | REL | 13 | 13 | `0` | `0x26` |
| 20 | UNR | 16 | 16 | `0` | `0x23` |
| 23 | UNR | 11 | 11 | `1` | `0x26` |
| 25 | UNR | 11 | 11 | `1` | `0x26` |
| 28 | UNR | 11 | 11 | `1` | `0x26` |
| 30 | REL | 8 | 8 | `0` | `0x04` |
| 31 | UNR | 11 | 11 | `1` | `0x26` |

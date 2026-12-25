# 10 — Join Reject Reason `0` (`0x06`) & Frame 8 Tail Sub-Packet

This document answers why `FUN_004ccb80` rejected our 148-byte `0x0e` join request with packet `0x06` reason `0`, documents the exact `0x06` descriptor layout, and decodes the remaining 260 bytes of Frame 8 in `docs/sample_packets.tsv`.

---

## 1. What `local_4` (`0x103b9142` in Frame 8) Is Compared Against

In `FUN_004ccb80` (`haloceded.exe`):

```c
iVar2 = FUN_0048d750();        // looks up lowercase map name in global map table (stride 0x10)
uVar1 = FUN_0048d730(iVar2);   // returns uint32_t at entry+0x0c (map checksum), or 0xffffffff if missing
iVar2 = FUN_0048db50(uVar1);   // XORs 4-byte checksum cyclically with challenge string (unaff_EDI)
if (iVar2 == local_4) {
    // proceed to slot check (FUN_004cb3f0)
} else {
    FUN_004cb460(0);           // send packet 0x06 with reason = 0
}
```

### `FUN_0048db50(uint32_t map_checksum)`
- Takes the **session-specific challenge string** from Frame 7 (e.g., `"rrskdvx"`, passed in `EDI`) and XORs the 4-byte `map_checksum` byte-by-byte cyclically for `max(4, strlen(challenge))` iterations:
  ```c
  int len = strlen(challenge);
  if (len > 0) {
      int iters = (len < 4) ? 4 : len;
      uint8_t *dst = (uint8_t *)&checksum;
      const uint8_t *src = challenge;
      for (int i = 0; i < iters; i++) {
          *dst ^= *src;
          dst++;
          src++;
          if (*src == 0) src = challenge;
          if (dst == (uint8_t *)&checksum + 4) dst = (uint8_t *)&checksum;
      }
  }
  return checksum;
  ```
- **Why it is session-specific:** Because `FUN_0048db50` XORs the map checksum (from `FUN_0048d730`) with the random challenge string sent by the server in Frame 7 (`0x04`), the value `0x103b9142` in Frame 8 cannot be reused as a static constant across sessions.
- **Wire endianness:** `FUN_004bd640` deserializes field type `3` (`uint32_t`) as **big-endian** on the wire into the host little-endian `int local_4`. Thus:
  - On the wire (Frame 8 `shifted[0x8f..0x92]`): `10 3b 91 42` (BE)
  - In memory (`local_4`): `0x103b9142` (LE bytes `42 91 3b 10`)

---

## 2. Packet `0x06` Descriptor (`0x005a98ec`)

- **Name (`0x005663b0`):** `message_server_machine_rejected_packet`
- **Packet ID / Class:** `0x06` (6) / Class `2` (in `network_game_messages_group` at `0x005aa358`)
- **Struct size:** `4` bytes
- **Max version:** `1`
- **Field array (`0x005a98d8`):**

| # | Type | Count | Wire Offset | Field Purpose |
| --- | --- | --- | --- | --- |
| 0 | `3` (`uint32_t` BE) | `1` | `0x00` | Rejection reason code |
| 1 | `9` (END) | `0` | — | Sentinel |

### All Rejection Paths in `FUN_004ccb80`

| Reason | Condition in `FUN_004ccb80` |
| --- | --- |
| `0` | `(server[6] & 1) == 0` **or** `*(short *)(server + 4)` not in `{0, 1}` (server not accepting clients / wrong state) |
| `0` | `local_4 != FUN_0048db50(FUN_0048d730(FUN_0048d750()))` (map checksum/challenge mismatch) |
| `1` | 16-byte key/hash (`local_94`) does not match `FUN_004cb0b0()` |
| `2` | Password mismatch (`_wcsncmp(local_84, local_ac, 8) != 0`) while `FUN_004cb200()` (password required) is true |
| `3` | Admission/ban check failed (`FUN_004c9f70()` or `FUN_004ca120()` returned `0`) |
| `6` | Server full / no slot available (`FUN_004cb3f0()` returned `0`) |

---

## 3. Decoding the Remaining Bytes of Frame 8 (`shifted[148:]`)

In `docs/sample_packets.tsv`, Frame 8's outer body is `410` bytes (`shifted_len = 408`). After the 148-byte `0x0e` sub-packet, `260` bytes remain (`shifted[148:]`):

```text
raw shifted[148:164]: 98 20 02 c4 d8 de de c8 ce ea d8 c6 d0 00 00 00
raw shifted[-4:]:     00 00 00 2a
```

Shifting `shifted[148:]` right by **1 additional bit** (LSB-first; total 5-bit shift from raw `body[1:]` because a 1-bit outer mode flag precedes each sub-packet) aligns the second sub-packet:

| Sub-packet Offset | Size (B) | Type | Value in Sample | Meaning |
| --- | --- | --- | --- | --- |
| `0x00` | `2` | `uint16_t` LE | `0x104c` (`len=260`, `flags=0xc`) | Sub-packet header |
| `0x02` | `1` | `uint8_t` | `0x01` | Packet version |
| `0x03` | `256` | `char[256]` | `"bloodgulch\0"` (null-padded) | Map name |
| `0x103` | `1` | `uint8_t` | `0x15` (`0x2a >> 1`) | Packet type byte |

---

## 4. `cdkey_hash` (`0x0e` Struct Offset `+0x22`) Validation

Neither `FUN_004ccb80` nor its downstream admission helpers validate the 73-byte `cdkey_hash` deserialized from packet `0x0e` (`+0x22`):

- **`FUN_004ccb80`:** Never reads the `+0x22` (`0x49`-byte) field from the deserialized `0x0e` struct. After the validation checks, it copies `0x49` bytes from `FUN_0052f580(DAT_005aed24, param_1[0x17])` (the client's pre-existing connection/auth slot record) into `local_fc` and passes that to `FUN_004d0b40` for failure logging (`"FAILURE\t...\tcdkey %S"`).
- **`FUN_004c9f70`:** Initializes client player state fields (sets flag `0x02` at `unaff_ESI + 0xe`, zeroes name/metadata) and always returns `1`.
- **`FUN_004ca120`:** Validates player index/slot, sanitizes player name (rejects empty names or names containing `%` or `|`), and checks `FUN_004c9fd0()` / `FUN_004c8cc0(param_1 + 8)`. It does not inspect `cdkey_hash`.
- **LAN mode (`sv_public 0`):** There is no `sv_public` branch in `FUN_004ccb80`, `FUN_004c9f70`, or `FUN_004ca120` that skips or enforces `0x0e`'s `+0x22` `cdkey_hash` field, because that field is unused in this handler path. (CD-key verification occurs earlier in the GameSpy/auth layer that populates `DAT_005aed24`, read via `FUN_0052f580`; `FUN_004d0b40` only logs `BAD CDKEY` for cases `4` and `5`.)


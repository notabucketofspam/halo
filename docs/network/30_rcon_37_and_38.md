# 30 — RCON Request (`0x37`) & Response (`0x38`) Wire Schemas & Handler (`haloceded.exe`)

This document captures verified Ghidra findings from `haloceded.exe` for:
1. Bitstream message descriptors in `PTR_DAT_005573c0` for **`0x37`** (client-to-server RCON request) and **`0x38`** (server-to-client RCON response).
2. Exact Kind `5` (ASCII) string encoding, config structs, and bit widths.
3. Server-side validation, authentication, execution, logging, and response formatting in `FUN_004d00e0`, `FUN_004d0290`, and `FUN_004d1290`.

---

## 1. Message Table Entries (`PTR_DAT_005573c0`)

Read from `0x0055749c` (`0x005573c0 + 0x37 * 4`):

| Msg Type | Table Slot | Descriptor VA | `max_count` (`+0x14`) | Header Table (`+0x1c`) | `num_fields` (`+0x20`) | First Field VA (`+0x28`) |
| --- | --- | --- | --- | --- | --- | --- |
| `0x37` (55) | `0x0055749c` | `0x005aa680` | `1` | `0x00597f98` (empty) | `2` | `0x005aa5a8` |
| `0x38` (56) | `0x005574a0` | `0x005aa748` | `1` | `0x00597f98` (empty) | `1` | `0x005aa6e0` |

Because `max_count == 1` for both messages, no `element_count` field follows the 7-bit base header (`hflag` + `msg_type`). Because the header table `0x00597f98` is empty, there are no per-element header fields.

---

## 2. Body Field Type Descriptors (All Kind `5` — ASCII)

All three fields use **Kind `5`** (ASCII string codec, **write `0x004d5840` / read `0x004d5940`**), *not* Kind `6` UTF-16LE.

| Message | Field | Type Name | Desc VA | Kind | Write Fn | Read Fn | Config VA | `max_chars` | Length Prefix Bits |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `0x37` | `0` | `rcon_password` | `0x005aa5a8` | `5` (ASCII) | `0x004d5840` | `0x004d5940` | `0x005aa5a4` | `8` (`0x08`) | **4 bits** (`ceil(log2(9))`) |
| `0x37` | `1` | `rcon_command` | `0x005aa618` | `5` (ASCII) | `0x004d5840` | `0x004d5940` | `0x005aa610` | `64` (`0x40`) | **7 bits** (`ceil(log2(65))`) |
| `0x38` | `0` | `rcon_response` | `0x005aa6e0` | `5` (ASCII) | `0x004d5840` | `0x004d5940` | `0x005aa6d8` | `80` (`0x50`) | **7 bits** (`ceil(log2(81))`) |

*(Note: `num_bits` is `ceil(log2(max_chars + 1))`. Each character is encoded as an 8-bit ASCII byte with no null terminator on the wire; the server explicitly writes null terminators locally: `local_44 = 0` at offset `+8` for password, `local_3 = 0` at offset `+64` for command, and `local_4 = 0` at offset `+80` for response.)*

---

## 3. Bit-Level Wire Layouts

### Message `0x37` — RCON Command Request (Client → Server)

| Bit Offset | Width | Field | Notes |
| --- | --- | --- | --- |
| `0` | `1` | `header_flag` | **Must be `0`** (server rejects non-zero). |
| `1` | `6` | `message_type` | `0x37` (`55`, `110111`). |
| `7` | `4` | `password_len` | `0..8` (`max_chars = 8`). |
| `11` | `8 × password_len` | `password` | Raw ASCII bytes (no null terminator). |
| `11 + 8 × password_len` | `7` | `command_len` | `0..64` (`max_chars = 64`). |
| `18 + 8 × password_len` | `8 × command_len` | `command` | Raw ASCII bytes (no null terminator). |

### Message `0x38` — RCON Command Response (Server → Client)

| Bit Offset | Width | Field | Notes |
| --- | --- | --- | --- |
| `0` | `1` | `header_flag` | `0` (sent via `FUN_004d93e0(..., 0x7ff8, 0, 0x38, 0, ..., 0, 1, '\0')`). |
| `1` | `6` | `message_type` | `0x38` (`56`, `111000`). |
| `7` | `7` | `response_len` | `0..80` (`max_chars = 80`, truncated with `_strncpy(..., 0x50)`). |
| `14` | `8 × response_len` | `response` | Raw ASCII bytes (no null terminator). |

---

## 4. Server Handler Behavior (`FUN_004cc8f0` → `FUN_004d00e0`)

In `FUN_004cc8f0`:
```c
case 0x37:
  FUN_004d00e0(extraout_ECX, &local_108);
```

### Validation & Authentication (`FUN_004d00e0`)
1. **`header_flag` check:**
   ```c
   if (*piVar3 == 0) { ... }
   else {
     FUN_004d9110();
     FUN_0048eb40(this_04, "Ignoring meaningless rcon_request message from client #%d", cVar13);
   }
   ```
   - `header_flag = 0` is **strictly required** (same rule as `0x0f` chat). If `header_flag == 1`, the server immediately discards the request and logs `"Ignoring meaningless rcon_request message from client #%d"`.
2. **Decode:**
   - Calls `FUN_004d9030(&local_4c)` into a stack buffer containing `password` (`local_4c[8]` + null terminator at `local_44`) and `command` (`local_43[64]` + null terminator at `local_3`).
   - On decode failure, logs `"Could not decode rcon message from client #%d"`.
3. **Empty `sv_rcon_password` check (RCON disabled):**
   - Checks if global `DAT_0061fc6c` (`sv_rcon_password`) is empty (`pcVar6 == &DAT_0061fc6c`, i.e., `DAT_0061fc6c[0] == '\0'`).
   - If empty, sends a `0x38` response via `FUN_004d0290()` and logs `"Ignoring rcon request from client #%d (rcon is disabled)"`.
4. **Password comparison:**
   - Plain **case-sensitive, byte-for-byte `strcmp`** between the client-supplied password (`local_4c`) and `DAT_0061fc6c`.
   - No hashing, no challenge/nonce, and **no rate-limiting or lockout** logic in `FUN_004d00e0`.
   - On mismatch, sends a `0x38` response via `FUN_004d0290()` and logs `"Ignoring rcon request from client #%d (bad password)"`.
5. **Empty command check:**
   - Checks if `local_43[0] == '\0'`.
   - If empty, sends a `0x38` response via `FUN_004d0290()` and logs `"Ignoring rcon request from client #%d (empty command)"`.
6. **Command execution:**
   - Marks `local_54 = 1` (success flag for audit logging).
   - Executes the command via `FUN_004b3700()`.
   - Sends a `0x38` response via `FUN_004d0290()`:
     - If `FUN_004b3700()` returns `0`: logs `"Failure executing rcon command from client #%d."`
     - Otherwise: logs `"Successfully executed rcon command from client #%d."` (note: passes `cVar13 + 1`).
7. **Audit logging (`FUN_004d1290`):**
   - Always called at `LAB_004d0275` with `(client_slot_index, local_54)`.
   - Maps `local_54` (`0`/`1`) to `"FAILED"` / `"SUCCEEDED"`.
   - Logs tab-delimited line via `FUN_004d1390`: `L"%S\tplayer %d\t\"%s\"\tmachine %d\t%S\tCOMMAND: %S"`.
   - Logs console line via `FUN_004d14a0`: `L"Player %d (%s) %S rcon: %S"`.

---

## 5. Response Sending (`FUN_004d0290`)

```c
void FUN_004d0290(void) {
  char *in_EAX;
  char local_54[80];
  _strncpy(local_54, in_EAX, 0x50);
  local_5c = local_54;
  local_4 = 0;
  local_58 = 0;
  iVar1 = FUN_004d93e0(extraout_ECX, 0x7ff8, 0, 0x38, 0, (int *)&local_5c, 0, 1, '\0');
  if (0 < iVar1) {
    FUN_004cc2f0(1, (undefined4 *)&DAT_006d8d00, iVar1, '\x01', '\0', '\0', 9);
  }
}
```

- Sends a **single** `0x38` bitstream packet per call (no multi-line splitting or chunking loop in `FUN_004d0290`).
- Truncates the ASCII response string to at most **80 bytes** (`0x50`) with `_strncpy` and null-terminates `local_54[80]`.
- Encodes with `header_flag = 0`, `message_type = 0x38`, `element_count = 1`.
- Dispatches via `FUN_004cc2f0` (channel `1`, priority/type `9`).

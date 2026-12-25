# 24 — Auto `machine_index`, Bitstream Frame Loop, & `0x1d` Biped Fields (`haloceded.exe`)

This document records verified Ghidra findings from `haloceded.exe` for:
1. Packet `0x04` (`0x005a9888`) indirect reference status and `0x0e` validation in `FUN_004cc620` → `FUN_004ccb80`.
2. The bit-1 bitstream frame reader loop (`FUN_004cc270` → `FUN_004cc8f0` → `FUN_004d8f30` / `FUN_004d9910` / `FUN_004d8fb0` / `FUN_004d9b10`).
3. Element encoding for batched messages like `0x26` (`max_count = 16`, `num_fields = 7`, header table `0x005aaaf8`).
4. Descriptor layout of the first 5 body fields in `0x1d` (`0x005abf60`, biped/unit creation).

---

## 1. Packet `0x04` (`0x005a9888`) & `machine_index` Validation

- Direct `get_xrefs_to` lookups on `0x005a9888` (descriptor), `0x005a9840` (field array), `0x005aa378` (table slot), and `0x00566400` (name string) all return `0` static references because the packet descriptor is dispatched indirectly through the packet table at `0x005aa358`.
- As documented in `docs/23_machine_index_and_multimsg.md`, packet `0x04` (`message_server_new_client_challenge_packet`) contains only the 8-byte challenge, 1 pad byte, two `uint32` BE header fields, and the 127-byte map name C string. It does **not** carry the server-assigned `machine_index` (`*(short *)(slot + 0x0c)`).
- On the receive side, `FUN_004cc620` (class-3 packet dispatcher) routes `case 0x0e` to `FUN_004ccb80(param_1, param_2)`, where `param_1` is the client connection slot (`0xec`-byte stride) and `*(short *)(param_1 + 0x0c)` is the server-assigned slot index. `FUN_004ccb80` passes the client-supplied `machine_index` from `0x0e` straight to `FUN_004ca120` without overwriting it.

---

## 2. Bit-1 Bitstream Frame Reader Loop

`FUN_004cc270(int param_1, uint param_2)` dispatches:
- `param_2 == 1` (bit-1 frame) → `FUN_004cc8f0(param_1, unaff_ESI)`
- `param_2 == 0` (control/packet frame) → `FUN_004c8c00(0xfff)` → `FUN_004cc620(...)`

### `FUN_004cc8f0` (Message Reader)
1. Calls `FUN_004d8f30()` **once** at frame entry (checks return `(char)uVar3 == 1`).
2. `FUN_004d8f30()` calls `FUN_004d9910(unaff_EDI)`, which reads:
   - **1-bit `header_flag`** (`*unaff_ESI`)
   - **6-bit `message_type`** (`unaff_ESI[1]`, valid range `0x00..0x38`)
   - *(No 3-bit extension in this build: `DAT_00620a10 == 0`)*
   - If `max_count = *(int *)(PTR_DAT_005573c0[msg_type] + 0x14) >= 2`:
     - Reads `element_count - 1` using `DAT_005574a7[max_count]` bits (for `0x26`, `max_count = 16` → **4 bits**).
     - Stores `element_count = raw + 1` in `unaff_ESI[2]` (`local_108 + 8`).
   - Otherwise sets `element_count = 1`.
3. Loops over the elements of **that single message**:
   ```c
   do {
     uVar4 = FUN_004d8fb0();
     ...
     *(int *)(puVar2 + 0x18) = *(int *)(puVar2 + 0x18) + 1;
   } while ((bVar1) && (*(int *)(local_108 + 0x18) <= *(int *)(local_108 + 8)));
   ```
   - `FUN_004cc8f0` does **not** re-read `header_flag + message_type` inside this loop; it iterates `element_count` times for the single message decoded by `FUN_004d8f30()`.
   - When `FUN_004cc8f0` dispatches by `message_type` (`*(int *)(local_108 + 4)`), the server handles: `0x0d`, `0x0f`, `0x1a`, `0x34`, and `0x37`.

### Per-Element Decoding (`FUN_004d8fb0` → `FUN_004d9b10`)
For each element in the loop:
1. If `header_flag == 0`: marks all `num_fields` present (`1`); no presence bitmap is read.
2. If `header_flag == 1`: reads a **`num_fields`-bit presence bitmap** (1 bit per field via `bitstream_read_bool`).
   - For `0x26` (`num_fields = 7`), this is **7 bits** per element.
3. If the message has a non-empty header table (`**(int **)(desc + 0x1c) > 0`), calls `FUN_004d9d30` to read the element's header fields.

---

## 3. Message `0x26` (`0x005aabe8`) Header & Structure

- `max_count = 16` → **4-bit** `element_count - 1` right after the 7-bit base header (`hflag` + `msg_type`).
- `num_fields = 7` → when `hflag == 1`, each element starts with a **7-bit** presence bitmap.
- `header_field_table = 0x005aaaf8` with **3 header fields**:
  - Field 0 (offset `0x00`): `0x00598478` (`player_index`)
  - Field 1 (offset `0x04`): `0x005a8e80`
  - Field 2 (offset `0x05`): `0x005aa900`

---

## 4. Message `0x1d` (`0x005abf60`, Biped/Unit Creation) Fields `0..4`

- `max_count = 1`, `header_field_table = 0x00597f98` (empty), `num_fields = 17`.
- Verified first 5 body field type descriptors in `0x005abf60`:

| Field | Type Descriptor VA | Type Name |
| --- | --- | --- |
| `0` | `0x005a3e70` | `definition_index` |
| `1` | `0x00598050` | `object_index` |
| `2` | `0x005983e0` | `integer_medium` |
| `3` | `0x00598478` | `player_index` |
| `4` | `0x00598050` | `object_index` |

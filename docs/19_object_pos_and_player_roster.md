# 19 — Object Position Field Decoding & Player Roster / Creation Messages (`haloceded.exe`)

This document records the exact bit-level decoding for the world-state field types from `docs/18_world_state_and_objects.md` (`object_index`, `locality_reference_position`, `translational_velocity`), the Frame 14–15 verification output from `tools/gt2_parser.py` (`parse_msg_02()`), and the initial descriptor inspection of join-snapshot messages `0x1f`, `0x20`, and `0x21`.

---

## 1. Decompiled World-State Field Read Functions

### 1.1 `object_index` (`0x00598050`, read fn `0x004d66a0`, config `0x00598020`)

- `0x00598050 + 0x58` → `0x00598020` (confirmed).
- Disassembly of `FUN_004d66a0`:
  - Reads `bit_count = *(uint32_t *)(config + 0x08)` into `EAX`.
  - Zero-initializes a local `uint32_t`, calls `bitstream_read_bits(local, stream)` (`0x004bbbd0`), and stores the unsigned result to `*out`.
  - No null/sentinel remapping occurs inside `FUN_004d66a0`.
- Config `0x00598020` static memory:
  - `+0x00`: `0x000001ff` (`511`, max value → **9 bits** wide at runtime)
  - `+0x04`: `0x00000080` (`128`)
  - `+0x08`: `0x00000000` (computed at runtime from `max = 0x1ff` → `9` bits)

### 1.2 `locality_reference_position` (`0x005a6e50`, read fn `0x004d7970`)

`FUN_004d7970(this, param_1, float *baseline, float *out, bitstream_t *bs)` has two modes:

1. **Absolute mode** (when `baseline == NULL` or the leading 1-bit `is_absolute` flag is `1`):
   - Bit width per axis `N`:
     - If `DAT_005ac3e0 != 0` (value in this build is `1`): `N = DAT_005ab35c = 25` bits/axis (`75` bits total for `(x, y, z)`).
     - If `DAT_005ac3e0 == 0`: `N = DAT_005ab36c = 31` bits/axis (`93` bits total).
   - Dequantization formula for each axis `i in {0, 1, 2}`:
     $$v_i = \frac{\text{raw}_i}{2^N - 1} \times 10000.0 - 5000.0$$
     (World bounds `[-5000.0, +5000.0]`, constants at `0x0056b048` and `0x0056b044`.)

2. **Delta mode** (when `baseline != NULL` and the leading 1-bit `is_absolute` flag is `0`):
   - For each axis `i in {0, 1, 2}`:
     - Read 1-bit `sign` (`1` = negate delta, `0` = positive).
     - Read `D = DAT_005ab360 = 9` bits unsigned magnitude `raw_i`.
     - Scale factor `S = *(float *)0x005ab364 = 8.0f` (`0x41000000`).
     - Delta formula:
       $$\Delta_i = \pm \left(\frac{\text{raw}_i}{2^9 - 1} \times 8.0\right), \quad \text{out}_i = \text{baseline}_i + \Delta_i$$

### 1.3 `translational_velocity` (`0x005a6800`, read fn `0x004d8330`, dequant `0x004d7e10`, config `0x005a64e0`)

- `0x005a6800 + 0x58` → `0x005a64e0` (confirmed).
- Config `0x005a64e0` static memory:
  - `+0x00`: `-100.0f` (`0xc2c80000`) — `min`
  - `+0x04`: `+100.0f` (`0x42c80000`) — `max`
  - `+0x08`: `16` (`0x10`) — bits per component when `DAT_005ac3e0 != 0` (`1` in this build)
  - `+0x0c`: `0` — runtime `max_int = (1 << 16) - 1 = 65535`
  - `+0x10`: `31` (`0x1f`) — bits per component when `DAT_005ac3e0 == 0`
  - `+0x14`: `0` — runtime `max_int`
  - `+0x18`: `1` — preset count (`1` preset entry at `config + 0x1c`: `(0.0, 0.0, 0.0)`)
- When called with `param_2 == 0`, `FUN_004d8330` reads a **1-bit preset flag**:
  - `1` → returns preset `0` (`(0.0, 0.0, 0.0)`).
  - `0` → reads 3 × 16-bit unsigned components and calls `FUN_004d7e10`.
- Dequantization formula (`FUN_004d7e10`):
  $$v_i = (\text{max} - \text{min}) \times \frac{\text{raw}_i}{\text{max\_int}} + \text{min} = 200.0 \times \frac{\text{raw}_i}{65535} - 100.0$$
  (Same helper is used for `angular_velocity` with range `[-8.0, 8.0]`, 16 bits/component.)

---

## 2. Message `0x02` Verification (`parse_msg_02()` in `tools/gt2_parser.py`)

Added `parse_msg_02()` and `_dequantize_velocity()` to `tools/gt2_parser.py`. Running against `docs/sample_packets.tsv`:

| Frame | Hex (18 B) | `header_flag` | `presence` | `object_index` | `int_a` | `int_b` | `flag_b` | `angular_velocity` | `remaining_bits` (47 b) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `14` | `1258e084012f00000040000000e0ffffff0f` | `1` | `[0, 0, 1]` | `19` | `3` | `94` | `0` | `(-8.0, -5.99997, -8.0)` | `00000000000011111111111111111111111111111110000` |
| `15` | `1258e084812f00000040000000e0ffffffcf` | `1` | `[0, 0, 1]` | `19` | `3` | `95` | `0` | `(-8.0, -5.99997, -8.0)` | `00000000000011111111111111111111111111111110011` |

`int_b` increments cleanly from `94` to `95` across consecutive frames for the same `object_index = 19`. The trailing 47 bits contain a 31-bit run of `1`s (`0xffffffe0 >> 5`), consistent with a packed `-1` sentinel or subsequent data in the packet.

---

## 3. Initial Descriptor Inspection (`0x1f`, `0x20`, `0x21`)

Memory dumps of the join-snapshot descriptors confirm:

- **`0x1f` (`0x005a6c48`, 12 body fields, REL 810 B in Frame 12)** and **`0x20` (`0x005a7320`, 16 body fields, REL 269 B in Frame 16)** share the exact same first 6 body field types:
  - `+0x00`: `0x005a3e70`
  - `+0x04`: `0x00598050` (`object_index`)
  - `+0x08`: `0x005983e0` (`integer_medium`)
  - `+0x0c`: `0x00598478`
  - `+0x10`: `0x00598050` (`object_index`)
  - `+0x14`: `0x00597fb8` (`integer_large`)
  Both `0x1f` and `0x20` therefore carry object/entity records keyed by `object_index` (two `object_index` fields in the first 6 entries).
- **`0x21` (`0x005a96a0`, 11 body fields, REL 368 B in Frame 9)** starts with `0x005a95c0` (`+0x00`), `0x005a9400` (`+0x80`), `0x00598930` (`+0x104`), `0x00598370` (`+0x1dc`, `integer_small`), `0x00598370` (`+0x1dd`, `integer_small`), `0x005983e0` (`+0x1de`, `integer_medium`), consistent with the large server-settings/game-info snapshot sent on join.

> **Note:** Full scanning of all remaining uninspected descriptors in `PTR_DAT_005573c0` (`0x00`, `0x01`, `0x06`..`0x1e`, `0x22`, `0x24`, `0x25`, `0x27`..`0x33`, `0x38`) and `FUN_004d93e0` send sites was not completed in this pass and remains open for follow-up.

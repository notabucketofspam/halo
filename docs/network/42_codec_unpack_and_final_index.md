# 42 — Remaining Field Codec Unpack (`grenade_counts`, `object_change_colors`, `digital_throttle`) & `0x0b`/`0x0c` Cross-Reference (`haloceded.exe`)

This document unpacks the exact bit-level wire encoding of the last three opaque field codecs in `haloceded.exe` and cross-references `0x0b` (`0x00598230`) and `0x0c` (`0x005abca8`) so that every row (`0x00`–`0x38`) in [35_master_protocol_index_and_kill_events.md](35_master_protocol_index_and_kill_events.md) is complete.

---

## 1. Remaining Field Codecs (Exact Wire Bit Width & Bit-Math)

### 1.1 `grenade_counts` (`0x005ab620`, Kind `0x13` / 19)
- **Write**: `0x004d70b0` (disassembled directly)
- **Read**: `0x004d7100` (disassembled directly)
- **Config**: `0x00000000` (none)
- **Used in**: `0x04` (field `0`, `+0x00`) and `0x1d` (field `13`, `+0x7d`)
- **Wire width**: **`6` bits** (when written; **0 bits** when delta-suppressed)

#### Write (`0x004d70b0`)
```asm
; EDX = cur
MOVSX ECX, byte ptr [EDX]       ; frag count (signed byte at +0x00)
MOVSX EDX, byte ptr [EDX + 0x1] ; plasma count (signed byte at +0x01)
SHL   ECX, 0x3                  ; frag << 3
OR    ECX, EDX                  ; packed = (frag << 3) | plasma
; If prev != NULL: compute (prev[0] << 3) | prev[1]; if equal to packed, return 0
PUSH  0x6
CALL  0x004bbb70                ; bitstream_write_bits(6, &packed)
```

#### Read (`0x004d7100`)
```asm
MOV   EAX, 0x6
CALL  0x004bbbd0                ; val = bitstream_read_bits(6)
MOV   EDX, ECX
SHR   EDX, 0x3                  ; frag   = (val >> 3)  [3 bits, 0..7]
AND   CL, 0x7                   ; plasma = (val & 7)   [3 bits, 0..7]
MOV   byte ptr [ESI], DL        ; dst[0] = frag
MOV   byte ptr [ESI + 0x1], CL  ; dst[1] = plasma
```

- **Field order**: High 3 bits = **frag** (`+0x00`), low 3 bits = **plasma** (`+0x01`).
- **Clamping**: No explicit clamping inside the codec; on read, plasma is masked with `& 7` and frag is shifted `>> 3`.
- **Delta behavior**: If `prev != NULL` and the packed 6-bit value equals the previous value, `0x004d70b0` returns `0` without writing any bits.

---

### 1.2 `object_change_colors` (`0x005abef8`, Kind `0x08` / 8)
- **Write**: `0x004d5bc0` (array codec)
- **Read**: `0x004d5dc0` (`FUN_004d5dc0`, decompiled)
- **Config VA**: `0x005abee8`
- **Raw config bytes (`0x005abee8`)**: `0c000000 04000000 28815900 00000000`
  - `config[0]` = **`12`** (`0x0c`) — **element count** (4 color slots × 3 RGB floats)
  - `config[1]` = **`4`** (`0x04`) — **element byte size** (4 bytes per `real`)
  - `config[2]` = **`0x00598128`** — **element type descriptor** (`real`, 32-bit IEEE-754 float)
  > Note: `docs/38` previously listed `elem_size = 12, max_count = 4`, which were swapped relative to the struct layout read by `FUN_004d5dc0` (`*piVar1` = count, `piVar1[1]` = element size).
- **Used in**: `0x1d` (field `7`, `+0x44`)

#### Exact Wire Width
- **Full sync (`prev == NULL`)**: `12 × 32` = **`384` bits** (12 raw IEEE-754 floats, no bitmask).
- **Delta sync (`prev != NULL`)**: 12-bit presence bitmask (`*(int *)(param_1 + 0x60)` = `12`) + `32` bits per changed float (`12 + 32 × changed_count` bits). If no elements changed, `FUN_004d5dc0` advances past the 12-bit mask and returns `0`.

---

### 1.3 `digital_throttle` (`0x005a8fe8`, Kind `0x17` / 23)
- **Write**: `0x004d7c00` (disassembled directly)
- **Read**: `0x004d7c70` (disassembled directly)
- **Encode helper**: `0x004d7af0` (`FUN_004d7af0`, decompiled)
- **Decode helper**: `0x004d7b60`
- **Used in**: `0x25`, `0x26`, `0x29`, `0x2a`
- **Wire width**: **`4` bits** (when written; **0 bits** when delta-suppressed)

#### Encode Logic (`FUN_004d7af0`)
```c
uint __cdecl FUN_004d7af0(float param_1, float param_2) {
  uint uVar1;
  uVar1 = (uint)(0.0001 < param_1) << 1; // bit 3 (0x8): forward  (x > +0.0001f)
  if (param_1 < -0.0001) {
    uVar1 = uVar1 | 1;                   // bit 2 (0x4): backward (x < -0.0001f)
  }
  uVar1 = uVar1 << 1;
  if (0.0001 < param_2) {
    uVar1 = uVar1 | 1;                   // bit 1 (0x2): left     (y > +0.0001f)
  }
  uVar1 = uVar1 << 1;
  if (param_2 < -0.0001) {
    uVar1 = uVar1 | 1;                   // bit 0 (0x1): right    (y < -0.0001f)
  }
  return uVar1;
}
```

#### Bit Mapping
| Bit | Mask | Axis | Direction |
| --- | --- | --- | --- |
| `3` | `0x8` | `param_1` (forward/back) | Forward (`> +0.0001f`) |
| `2` | `0x4` | `param_1` (forward/back) | Backward (`< -0.0001f`) |
| `1` | `0x2` | `param_2` (strafe) | Left / `+strafe` (`> +0.0001f`) |
| `0` | `0x1` | `param_2` (strafe) | Right / `-strafe` (`< -0.0001f`) |

- **Delta behavior**: `0x004d7c00` encodes both `cur` and `prev` via `FUN_004d7af0`; if equal, it returns `0` without writing. Otherwise it writes **4 bits** via `0x004bbb70`.
- **Read (`0x004d7c70`)**: Reads **4 bits** via `0x004bbbd0` and calls `0x004d7b60(dst, val)` to expand the 4-bit mask back into the throttle vector.

---

## 2. Messages `0x0b` (`0x00598230`) and `0x0c` (`0x005abca8`)

Both message schemas were previously documented in [22_reason3_and_combat_hud.md](22_reason3_and_combat_hud.md) and are cross-referenced here with the raw descriptor bytes verified from memory:

### 2.1 Message `0x0b` (`0x00598230`, 6 fields) — Damage / Hit Event
- Header table: `0x00597f98` (empty), `max_count = 1`, `num_fields = 6`
- Field table verified at `0x00598258`:

| Index | Offset | Type Desc VA | Type Name | Wire Width |
| --- | --- | --- | --- | --- |
| `0` | `+0x00` | `0x00597fb8` | `integer_large` | 32 bits |
| `1` | `+0x04` | `0x00598050` | `object_index` | 9 bits |
| `2` | `+0x08` | `0x005981c8` | `damage_data_flags` | 8 bits |
| `3` | `+0x0c` | `0x005980c0` | `vector3d` | 96 bits (3 × float32) |
| `4` | `+0x18` | `0x00598128` | `real` | 32 bits |
| `5` | `+0x1c` | `0x00598128` | `real` | 32 bits |

### 2.2 Message `0x0c` (`0x005abca8`, 12 fields) — Unit / Biped Health, Shield & State Update
- Header table: `0x00597f98` (empty), `max_count = 1`, `num_fields = 12`
- Field table verified at `0x005abcd0`:

| Index | Offset | Type Desc VA | Type Name | Wire Width |
| --- | --- | --- | --- | --- |
| `0` | `+0x00` | `0x00598050` | `object_index` | 9 bits |
| `1` | `+0x04` | `0x00598308` | `boolean` | 1 bit |
| `2` | `+0x05` | `0x00598308` | `boolean` | 1 bit |
| `3` | `+0x06` | `0x00598308` | `boolean` | 1 bit |
| `4` | `+0x07` | `0x00598308` | `boolean` | 1 bit |
| `5` | `+0x08` | `0x00598308` | `boolean` | 1 bit |
| `6` | `+0x09` | `0x00598308` | `boolean` | 1 bit |
| `7` | `+0x0a` | `0x00598308` | `boolean` | 1 bit |
| `8` | `+0x0c` | `0x005983e0` | `integer_medium` | 16 bits |
| `9` | `+0x10` | `0x00598128` | `real` | 32 bits |
| `10` | `+0x14` | `0x005ab8c8` | `vector2d` | 64 bits (2 × float32) |
| `11` | `+0x1c` | `0x00597fb8` | `integer_large` | 32 bits |

# Tag Hex Encodings, `landing_duration` Formula & Runtime Globals Reference

**Status:** Verified via Ghidra disassembly (`ghidra-mcp` on `haloceded.exe` and `haloce.exe`, build 1.0.10) and direct binary inspection of `maps/bloodgulch.map`.  
**Scope:** Exact x87 FPU `landing_duration` (`obj+0x4d1`) formula in `FUN_00510ac0`, master IEEE-754 hex table for `matg` `player_information` and `cyborg_mp` (`bipd` index `147`), and cross-binary verification of §2 runtime globals and struct offsets (`haloce.exe` ↔ `haloceded.exe`).

---

## 1. Exact `landing_duration` (`obj+0x4d1`) Formula (`haloceded.exe` `FUN_00510ac0`)

### 1.1 Relevant `.rdata` Float Constants (`haloceded.exe`)

Read from `0x0056ad40..0x0056ad4f`:

| Address | Raw Hex (IEEE-754 f32) | Value | Role |
| --- | --- | --- | --- |
| `0x0056ad40` | `0x00000000` | `0.0f` | Lower clamp bound & zero-range guard |
| `0x0056ad44` | `0x3f800000` | `1.0f` | Upper clamp bound |
| `0x0056ad48` | `0x41f00000` | `30.0f` | Seconds-to-ticks multiplier (`bipd+0x3d4/0x3d8` → ticks) |
| `0x0056ad4c` | `0x3d088889` | `1/30` (`0.033333335f`) | Per-second-to-per-tick multiplier (`bipd+0x3dc/0x3e0/0x3e4` → wu/tick) |

### 1.2 Referenced `bipd` Duration & Velocity Fields (`bloodgulch.map`, `cyborg_mp` index `147`)

Tag data pointer `0x4050a5f4`, file offset `0x0091bf68`:

| Tag Offset | File Offset | Raw Hex (IEEE-754 f32) | Value | Role in `FUN_00510ac0` |
| --- | --- | --- | --- | --- |
| `bipd+0x3d4` | `0x0091c33c` | `0x3f19999a` | `0.600000024` s | `soft_landing_max_duration` (`0.6 * 30 = 18.0` ticks) |
| `bipd+0x3d8` | `0x0091c340` | `0x3f800000` | `1.0` s | `hard_landing_max_duration` (`1.0 * 30 = 30.0` ticks) |
| `bipd+0x3dc` | `0x0091c344` | `0x3fc00000` | `1.5` wu/s | `soft_landing_velocity` (`1.5 * 1/30 = 0.05` wu/tick) |
| `bipd+0x3e0` | `0x0091c348` | `0x40a00000` | `5.0` wu/s | `hard_landing_velocity` (`5.0 * 1/30 = 0.16666667` wu/tick) |
| `bipd+0x3e4` | `0x0091c34c` | `0x41000000` | `8.0` wu/s | `maximum_fall_velocity` (`8.0 * 1/30 = 0.26666667` wu/tick) |

### 1.3 Key x87 FPU Disassembly (`0x00510b07..0x00510b96`)

```asm
; Soft landing branch (soft_vel <= impact_speed < hard_vel):
00510b07: FSUB float ptr [ESP]         ; ST0 = impact_speed - soft_vel
00510b0a: FLD  float ptr [ESP + 0x4]   ; ST0 = hard_vel
00510b0e: FSUB float ptr [ESP]         ; ST0 = hard_vel - soft_vel (denominator)
00510b11: FLD  float ptr [ECX + 0x3d4] ; ST0 = bipd->soft_landing_max_duration (0.6s)
00510b17: XOR  ECX, ECX                ; landing_type = 0 (soft)
00510b19: JMP  0x00510b36

; Hard landing branch (impact_speed >= hard_vel):
00510b1b: FLD  float ptr [ECX + 0x3e4] ; ST0 = bipd->maximum_fall_velocity (8.0 wu/s)
00510b21: FMUL float ptr [0x0056ad4c]  ; ST0 = max_vel (8.0 / 30 = 0.26666667 wu/tick)
00510b27: FSUB float ptr [ESP + 0x4]   ; ST0 = max_vel - hard_vel (denominator)
00510b2b: FLD  float ptr [ECX + 0x3d8] ; ST0 = bipd->hard_landing_max_duration (1.0s)
00510b31: MOV  ECX, 0x1                ; landing_type = 1 (hard)

; Shared duration scaling & clamp:
00510b36: FMUL float ptr [0x0056ad48]  ; ST0 = max_duration_s * 30.0f (ticks)
00510b3c: FSTP float ptr [ESP + 0xc]   ; save max_duration_ticks
00510b40: FCOM float ptr [0x0056ad40]  ; if (denominator <= 0.0f) return
...
00510b4d: FDIVP                        ; t = numerator / denominator
; clamp t to [0.0f, 1.0f] via 0x0056ad40 and 0x0056ad44
00510b7b: FLD  float ptr [ESP + 0xc]   ; max_duration_ticks
00510b7f: MOV  word ptr [ESI + 0x508], CX
00510b86: FMUL ST1                     ; max_duration_ticks * t
00510b88: MOV  byte ptr [ESI + 0x4d0], 0x0
00510b8f: CALL 0x005498fc              ; _ftol (truncate toward 0)
00510b94: FSTP ST0
00510b96: MOV  byte ptr [ESI + 0x4d1], AL
```

### 1.4 Equivalent C Expression

```c
float soft_vel = *(float *)(bipd + 0x3dc) * 0.033333335f; // 0.05 wu/tick
float hard_vel = *(float *)(bipd + 0x3e0) * 0.033333335f; // 0.16666667 wu/tick
if (impact_speed >= soft_vel) {
    float num, den, max_ticks;
    short type;
    if (impact_speed < hard_vel) {
        num       = impact_speed - soft_vel;
        den       = hard_vel - soft_vel;
        max_ticks = *(float *)(bipd + 0x3d4) * 30.0f; // 18.0 ticks
        type      = 0; // soft landing
    } else {
        float max_vel = *(float *)(bipd + 0x3e4) * 0.033333335f; // 0.26666667 wu/tick
        num       = impact_speed - hard_vel;
        den       = max_vel - hard_vel;
        max_ticks = *(float *)(bipd + 0x3d8) * 30.0f; // 30.0 ticks
        type      = 1; // hard landing
    }
    if (den > 0.0f) {
        float t = num / den;
        if (t < 0.0f) t = 0.0f;
        else if (t > 1.0f) t = 1.0f;
        obj->landing_type     = type;                           // obj+0x508
        obj->landing_timer    = 0;                              // obj+0x4d0
        obj->landing_duration = (int8_t)_ftol(max_ticks * t);   // obj+0x4d1
    }
}
```

---

## 2. Master Tag-Constant Table (`maps/bloodgulch.map`)

Index header offset: `0x00851974`, `tag_array_base = 0x40440028`, `base_addr = 0x40440000`, `tag_count = 2455`.

### 2.1 `matg` (`globals\globals`, index `1583`, file offset `0x00c59b0c`)

`player_information` reflexive at `matg+0x170` → `count = 1`, `ptr = 0x40848f04`, file offset `0x00c5a878`:

| Reflexive Index | Reflexive Offset | File Offset | Raw Hex (IEEE-754 f32) | Value | Meaning |
| --- | --- | --- | --- | --- | --- |
| `puVar16[0x0d]` | `+0x34` | `0x00c5a8ac` | `0x40100000` | `2.25` | Run forward speed (wu/s) |
| `puVar16[0x0e]` | `+0x38` | `0x00c5a8b0` | `0x40000000` | `2.0` | Run backward speed (wu/s) |
| `puVar16[0x0f]` | `+0x3c` | `0x00c5a8b4` | `0x40000000` | `2.0` | Run sideways (strafe) speed (wu/s) |
| `puVar16[0x10]` | `+0x40` | `0x00c5a8b8` | `0x3ea3d70a` | `0.319999993` | Run acceleration |
| `puVar16[0x11]` | `+0x44` | `0x00c5a8bc` | `0x3f666666` | `0.899999976` | Sneak (crouch) forward speed (wu/s) |
| `puVar16[0x12]` | `+0x48` | `0x00c5a8c0` | `0x3f266666` | `0.649999976` | Sneak (crouch) backward speed (wu/s) |
| `puVar16[0x13]` | `+0x4c` | `0x00c5a8c4` | `0x3f19999a` | `0.600000024` | Sneak (crouch) sideways speed (wu/s) |
| `puVar16[0x14]` | `+0x50` | `0x00c5a8c8` | `0x3e23d70a` | `0.159999996` | Sneak (crouch) acceleration |
| `puVar16[0x15]` | `+0x54` | `0x00c5a8cc` | `0x3d0f5c29` | `0.0350000001` | Airborne acceleration |

### 2.2 `characters\cyborg_mp\cyborg_mp` (`bipd`, index `147`, file offset `0x0091bf68`)

| Tag Offset | File Offset | Raw Hex (IEEE-754 f32) | Value | Meaning |
| --- | --- | --- | --- | --- |
| `bipd+0x364` | `0x0091c2cc` | `0x3fa00000` | `1.25` | Downhill max speed multiplier (`SLOPE_DOWN_SCALE`) |
| `bipd+0x370` | `0x0091c2d8` | `0x3f266666` | `0.649999976` | Uphill min speed multiplier (`SLOPE_UP_SCALE`) |
| `bipd+0x3b4` | `0x0091c31c` | `0x3d8f5c29` | `0.0700000003` | Jump upward velocity per tick (`JUMP_VELOCITY_PER_TICK`) |
| `bipd+0x3d4` | `0x0091c33c` | `0x3f19999a` | `0.600000024` | Soft landing max duration (seconds; `18.0` ticks) |
| `bipd+0x3d8` | `0x0091c340` | `0x3f800000` | `1.0` | Hard landing max duration (seconds; `30.0` ticks) |
| `bipd+0x3dc` | `0x0091c344` | `0x3fc00000` | `1.5` | `soft_landing_velocity` (wu/s; `0.05` wu/tick) |
| `bipd+0x3e0` | `0x0091c348` | `0x40a00000` | `5.0` | `hard_landing_velocity` (wu/s; `0.16666667` wu/tick) |
| `bipd+0x3e4` | `0x0091c34c` | `0x41000000` | `8.0` | `maximum_fall_velocity` (wu/s; `0.26666667` wu/tick) |
| `bipd+0x400` | `0x0091c368` | `0x3f1eb852` | `0.620000005` | `standing_camera_height` (wu) |
| `bipd+0x404` | `0x0091c36c` | `0x3eb33333` | `0.349999994` | `crouching_camera_height` (wu) |
| `bipd+0x408` | `0x0091c370` | `0x3e4ccccd` | `0.200000003` | `crouch_transition_time` (seconds; `6` ticks at 30 Hz) |
| `bipd+0x424` | `0x0091c38c` | `0x3f333333` | `0.699999988` | Standing collision height (`STANDING_HEIGHT`) |
| `bipd+0x428` | `0x0091c390` | `0x3f000000` | `0.5` | Crouched collision height (`CROUCH_HEIGHT`) |
| `bipd+0x42c` | `0x0091c394` | `0x3e4ccccd` | `0.200000003` | Collision capsule radius (`DEFAULT_BIPED_RADIUS`) |
| `bipd+0x4cc` | `0x0091c434` | `0x3e2aaaab` | `0.166666672` | Crouch transition step per tick (`1/6`) |
| `bipd+0x4d0` | `0x0091c438` | `0x3f3504f3` | `0.707106769` | Max walkable floor normal Z (`cos 45°`) |
| `bipd+0x4d4` | `0x0091c43c` | `0xbeaf1d43` | `-0.342020124` | Downhill slope scaling start (`-sin 20°`) |
| `bipd+0x4d8` | `0x0091c440` | `0xbf3504f3` | `-0.707106769` | Downhill slope scaling max (`-sin 45°`) |
| `bipd+0x4dc` | `0x0091c444` | `0x3eaf1d43` | `+0.342020124` | Uphill slope scaling start (`+sin 20°`) |
| `bipd+0x4e0` | `0x0091c448` | `0x3f3504f3` | `+0.707106769` | Uphill slope scaling max (`+sin 45°`) |

---

## 3. Cross-Binary Runtime Globals & Struct Offset Verification (`haloce.exe` ↔ `haloceded.exe`)

### 3.1 Verified Global Address Mapping (from `FUN_00562150`/`FUN_00510cb0` and `FUN_005621b0`/`FUN_00510d10`)

| `haloce.exe` | `haloceded.exe` | Role | Verified Reference |
| --- | --- | --- | --- |
| `DAT_007fb710` | `DAT_006c69d0` | `object_table` datum array | `MOV ECX, [0x007fb710]` (`0x00562150`) ↔ `MOV ECX, [0x006c69d0]` (`0x00510cb0`) |
| `DAT_00817144` | `DAT_006e2c84` | Tag instance array base | `MOV ECX, [0x00817144]` (`0x005621f5`) ↔ `MOV ECX, [0x006e2c84]` (`0x00510d55`) |
| `DAT_006e2260` | `DAT_00629440` | `matg` (`globals`) tag pointer | `MOV ECX, [0x006e2260]` (`0x00562220`) ↔ `MOV ECX, [0x00629440]` (`0x00510d80`) |
| `DAT_006b76b0` | `DAT_0061fe80` | Dedicated/no-sound gate flag | `MOV AL, [0x006b76b0]` (`0x00562334`) ↔ `MOV AL, [0x0061fe80]` (`0x00510e94`) |
| `DAT_008160e4` | `DAT_006e1c24` | Jump-multiplier flag | `MOV CL, [0x008160e4]` (`0x00562246`) ↔ `MOV CL, [0x006e1c24]` (`0x00510da6`) |
| `DAT_00637be4` | `_DAT_005ad5bc` | Gravity (`0x3b69a5c8` = `0.0035651792f`) | `FUN_00562490` ↔ `FUN_00510ff0` |

### 3.2 Key Runtime Unit/Biped Offset Parity

Every offset accessed in `FUN_00562150`/`FUN_005621b0` (`haloce.exe`) and `FUN_00510cb0`/`FUN_00510d10` (`haloceded.exe`) is identical:

- `+0x68..0x70` — velocity (`vx, vy, vz`)
- `+0x80..0x88` — object world-space `up` vector
- `+0x208` — control flags (`0x02` = jump held)
- `+0x218` — owning player datum handle
- `+0x4cc` — biped flags (`0x01` = airborne)
- `+0x504` — `jumpTimer` (capped at `0x7f`, triggers when `> 5`)
- `+0x508` — `landing_type` (`0` = soft, `1` = hard, `-1` = none)

Additional offsets verified in Passes 01 and 05 (`obj+0x5c..0x64`, `obj+0x1f2`, `obj+0x4d0`, `obj+0x4d1`, `obj+0x50c`, `obj+0x514..0x520`) match the same `haloce.exe` ↔ `haloceded.exe` struct layout.

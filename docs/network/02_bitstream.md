# 02 — Bitstream Serialization Helpers (`haloceded.exe`)

This document identifies and documents Halo CE's core bit-packed serialization (bitstream) reader/writer helpers, the bitstream state struct layout, bit ordering, and mask lookup tables in `haloceded.exe` (image base `0x00400000`, `x86:LE:32:default`).

## 1. Packet Layer Context

From `net_handle_game_packet` (`0x00531f90`) in Step 1:
- `net_handle_game_packet` unscrambles/decrypts the payload (`FUN_00531de0`), verifies a trailing 32-bit CRC (`FUN_004bc540` / `FUN_004bc550`), and dispatches to the registered GT2 receive callback via `FUN_00534240` (`conn + 0x2c`) or channel callback via `FUN_00534400`.
- High-level `message_*_packet` definitions use a separate **byte-aligned** packet codec (`FUN_004bcc50` decode, `FUN_004bcd60` encode) backed by `FUN_004bd640` / `FUN_004bd100`, where the cursor state is `{ void *buffer; int byte_offset; int max_bytes; bool error; }`.
- In-game state updates (e.g., player/object position & delta encoding in `FUN_004d7680` / `0x004d79c0`) use the **bit-packed bitstream** helpers located at `0x004bbb70`–`0x004bbe70`.

## 2. Core Bitstream Functions

All six core helpers have been renamed in Ghidra:

| Name | Address | Original Name | Role |
| --- | --- | --- | --- |
| `bitstream_write_bits` | `0x004bbb70` | `FUN_004bbb70` | Writes `bit_count` bits from a buffer in 32-bit chunks via `bitstream_write_bits_u32`; returns number of bits written |
| `bitstream_read_bits` | `0x004bbbd0` | `FUN_004bbbd0` | Reads `bit_count` bits into a buffer in 32-bit chunks via `bitstream_read_bits_u32`; returns number of bits read |
| `bitstream_write_bool` | `0x004bbc20` | `FUN_004bbc20` | Writes a single bit (`0` or `1`) and advances the cursor by 1 bit; returns `1` on success, `0` if out of bounds |
| `bitstream_write_bits_u32` | `0x004bbca0` | `FUN_004bbca0` | Writes up to 32 bits from a `uint32_t` value, handling unaligned start, full bytes, and trailing partial byte |
| `bitstream_read_bool` | `0x004bbe00` | `FUN_004bbe00` | Reads a single bit into `*out` (`0` or `1`) and advances the cursor by 1 bit; returns `1` on success, `0` if out of bounds |
| `bitstream_read_bits_u32` | `0x004bbe70` | `FUN_004bbe70` | Reads up to 32 bits into `*out` (unsigned, preserving upper bits if `bit_count < 32`); returns `bit_count` on success, `0` if out of bounds |

### Calling Conventions & Signatures (Observed from Decompiler/Disassembly)

> **Note:** Halo CE is compiled with aggressive MSVC register-passing / LTCG-like conventions, so several parameters travel in `EAX`/`ECX`/`EDX`/`ESI` rather than strictly on the stack.

```c
// 0x004bbb70: writes bit_count bits from src (ECX) into stream
int bitstream_write_bits(const uint32_t *src /*ECX*/, uint32_t bit_count /*stack*/);

// 0x004bbbd0: reads bit_count (EAX) bits from stream (stack) into dst (ECX)
int bitstream_read_bits(uint32_t *dst /*ECX*/, bitstream_t *stream /*stack*/, uint32_t bit_count /*EAX*/);

// 0x004bbc20: writes 1 bit (value == 1 -> 1, else 0) into stream (EDX)
bool bitstream_write_bool(bitstream_t *stream /*EDX*/, int value /*stack*/);

// 0x004bbca0: writes bit_count (<= 32) bits of value (EDX) into stream (ESI)
bool bitstream_write_bits_u32(bitstream_t *stream /*ESI*/, uint32_t value /*EDX*/, uint32_t bit_count /*stack*/);

// 0x004bbe00: reads 1 bit from stream (EDX) into *out (stack)
bool bitstream_read_bool(bitstream_t *stream /*EDX*/, uint8_t *out /*stack*/);

// 0x004bbe70: reads bit_count (<= 32) bits from stream (EDX) into *out (stack)
uint32_t bitstream_read_bits_u32(bitstream_t *stream /*EDX*/, uint32_t bit_count /*stack*/, uint32_t *out /*stack*/);
```

## 3. Bitstream State Struct Layout

Observed identically across all core helpers (offsets `+0x04` through `+0x14`):

```c
struct bitstream_t {
    uint32_t unk_00;       // +0x00 (not accessed by core read/write helpers)
    uint8_t *buffer;       // +0x04 — backing byte buffer
    uint32_t min_bit;      // +0x08 — inclusive lower bound on valid bit index
    uint32_t byte_offset;  // +0x0C — current byte index into buffer
    uint32_t bit_offset;   // +0x10 — current bit offset within buffer[byte_offset] (0..7)
    uint32_t max_bit;      // +0x14 — inclusive upper bound on valid bit index
};
```

- **Current absolute bit position**: `cur_bit = byte_offset * 8 + bit_offset`.
- **Bounds check before read/write**:
  - Single bit: `min_bit <= cur_bit && cur_bit <= max_bit`
  - Multi-bit (`bit_count` bits): `end_bit = cur_bit + bit_count - 1; min_bit <= end_bit && end_bit <= max_bit`
- **Cursor advance check**: `new_bit = cur_bit + n`. The cursor updates (`byte_offset = new_bit >> 3; bit_offset = new_bit & 7;`) only if `(min_bit <= new_bit && new_bit <= max_bit) || new_bit == max_bit + 1`.
- Unlike the byte-aligned codec (`FUN_004bd640`), these bitstream helpers do **not** set an error flag on the struct; they return `0` (false / 0 bits transferred) when out of bounds.

## 4. Bit Ordering, Endianness, Sign Extension & Mask Tables

- **Bit ordering**: **LSB-first** within each byte. Bit `0` of the stream is bit `0` (`0x01`) of `buffer[0]`; bit `7` is `0x80` of `buffer[0]`; bit `8` is bit `0` (`0x01`) of `buffer[1]`.
- **Multi-byte endianness**: Little-endian. Values spanning multiple bytes have their lowest bits written/read first into lower byte addresses and shifted into the low bits of the `uint32_t` first.
- **No sign extension**: `bitstream_read_bits_u32` treats values as raw unsigned bitfields.
- **Upper-bit preservation quirk**: When `bit_count < 32`, `bitstream_read_bits_u32` computes `keep_mask = (~0u << bit_count)` and performs `*out = (*out & keep_mask) | value`. Callers expecting zero-extended results should initialize `*out = 0` beforehand.

### Bitmask Lookup Tables

- `DAT_00556234` (8 bytes — upper-bit preserve mask `~((1 << n) - 1)` for `n = 0..7`):
  ```text
  0xFF, 0xFE, 0xFC, 0xF8, 0xF0, 0xE0, 0xC0, 0x80
  ```
- `DAT_00556240` (9 bytes — low-bit mask `(1 << n) - 1` for `n = 0..8`):
  ```text
  0x00, 0x01, 0x03, 0x07, 0x0F, 0x1F, 0x3F, 0x7F, 0xFF
  ```
  (Note: `bitstream_write_bits_u32` also indexes `(&DAT_00556248)[-bit_offset]` to get the remaining bits mask for `8 - bit_offset`.)

## 5. Pseudocode for Core Operations

### `bitstream_write_bool` (`0x004bbc20`)

```c
bool bitstream_write_bool(bitstream_t *bs, int value) {
    uint32_t cur = bs->byte_offset * 8 + bs->bit_offset;
    if (cur < bs->min_bit || cur > bs->max_bit) {
        return false;
    }
    uint8_t mask = 1u << bs->bit_offset;
    if (value == 1) {
        bs->buffer[bs->byte_offset] |= mask;
    } else {
        bs->buffer[bs->byte_offset] &= ~mask;
    }
    uint32_t next = cur + 1;
    if ((next >= bs->min_bit && next <= bs->max_bit) || next == bs->max_bit + 1) {
        bs->byte_offset = next >> 3;
        bs->bit_offset  = next & 7;
    }
    return true;
}
```

### `bitstream_read_bool` (`0x004bbe00`)

```c
bool bitstream_read_bool(bitstream_t *bs, uint8_t *out) {
    uint32_t cur = bs->byte_offset * 8 + bs->bit_offset;
    if (cur < bs->min_bit || cur > bs->max_bit) {
        return false;
    }
    *out = (bs->buffer[bs->byte_offset] >> bs->bit_offset) & 1u;
    uint32_t next = cur + 1;
    if ((next >= bs->min_bit && next <= bs->max_bit) || next == bs->max_bit + 1) {
        bs->byte_offset = next >> 3;
        bs->bit_offset  = next & 7;
    }
    return true;
}
```

### `bitstream_write_bits_u32` (`0x004bbca0`)

```c
bool bitstream_write_bits_u32(bitstream_t *bs, uint32_t value, uint32_t bit_count) {
    uint32_t cur = bs->byte_offset * 8 + bs->bit_offset;
    uint32_t end = cur + bit_count - 1;
    if (end < bs->min_bit || end > bs->max_bit) {
        return false;
    }

    uint32_t written = 0;
    if (bs->bit_offset != 0) {
        uint32_t rem = 8 - bs->bit_offset;
        uint32_t n = (bit_count < rem) ? bit_count : rem;
        uint8_t mask = (1u << n) - 1;
        uint8_t *b = &bs->buffer[bs->byte_offset];
        *b = (*b & ~(mask << bs->bit_offset)) | ((value & mask) << bs->bit_offset);
        value >>= n;
        written = n;
        advance_cursor(bs, n);
    }

    while (written < bit_count) {
        uint32_t left = bit_count - written;
        if (left < 8) {
            uint8_t mask = (1u << left) - 1;
            uint8_t *b = &bs->buffer[bs->byte_offset];
            *b = (*b & ~mask) | (value & mask);
            value >>= left;
            written += left;
            advance_cursor(bs, left);
        } else {
            bs->buffer[bs->byte_offset] = (uint8_t)value;
            value >>= 8;
            written += 8;
            advance_cursor(bs, 8);
        }
    }
    return true;
}
```

### `bitstream_read_bits_u32` (`0x004bbe70`)

```c
uint32_t bitstream_read_bits_u32(bitstream_t *bs, uint32_t bit_count, uint32_t *out) {
    uint32_t start_bit_off = bs->bit_offset;
    uint32_t start_byte_off = bs->byte_offset;
    uint32_t cur = start_byte_off * 8 + start_bit_off;
    uint32_t end = cur + bit_count - 1;
    if (end < bs->min_bit || end > bs->max_bit) {
        return 0;
    }

    uint32_t lead = (bit_count < (8 - start_bit_off)) ? bit_count : (8 - start_bit_off);
    uint32_t remaining;
    if (lead == 8) {
        lead = 0;
        remaining = bit_count;
    } else {
        advance_cursor(bs, lead);
        remaining = bit_count - lead;
    }

    uint32_t acc = 0;
    uint8_t *acc_bytes = (uint8_t *)&acc;
    while (remaining != 0) {
        uint32_t n = (remaining > 7) ? 8 : remaining;
        uint8_t mask = (1u << n) - 1;
        *acc_bytes++ = bs->buffer[bs->byte_offset] & mask;
        advance_cursor(bs, n);
        remaining -= n;
    }

    uint32_t keep_mask = (bit_count < 32) ? (~0u << bit_count) : 0u;
    if (lead == 0) {
        *out = (*out & keep_mask) | acc;
    } else {
        uint32_t lead_val = (bs->buffer[start_byte_off] >> start_bit_off) & ((1u << lead) - 1);
        *out = (*out & keep_mask) | lead_val | (acc << lead);
    }
    return bit_count;
}
```

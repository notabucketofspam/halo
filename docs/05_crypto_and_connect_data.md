# 05 — GT2 Crypto, Challenge Transform, CRC32 & `app_connect_data` (`haloceded.exe`)

This document specifies the exact algorithms for GameSpy Transport 2 (GT2) challenge transformation, session key derivation, packet decryption, trailing CRC32 validation, and Halo CE's `app_connect_data` payload in `haloceded.exe` (image base `0x00400000`, `x86:LE:32:default`).

---

## 1. Challenge Transformation (`FUN_00539750`)

- **Function:** `FUN_00539750(char *dst, const char *src)` at `0x00539750`
- **Key String (`DAT_005715e4`):** `"3b8dd8995f7c40a9a5c5b7dd5b481341"` (32 ASCII bytes, null-terminated)
- **Validator (`FUN_00539860`):** Compares all 32 bytes except indices `0` and `0x0D` (`13`), which are randomized.

### Exact Python Implementation

```python
GT2_CHALLENGE_KEY = b"3b8dd8995f7c40a9a5c5b7dd5b481341"

def gt2_challenge_transform(src: bytes, key: bytes = GT2_CHALLENGE_KEY) -> bytes:
    """Exact port of FUN_00539750 (indices 0 and 13 use placeholder '!')."""
    assert len(src) == 32
    klen = len(key)
    out = bytearray(32)
    for i in range(32):
        if i == 0 or i == 0x0D:
            # In C: (rand() % 0x5D) + '!'
            out[i] = ord("!")
        else:
            local_d = src[i] if i in (1, 0x0E) else src[i - 1]
            # Signed char conversion
            if local_d >= 128:
                local_d -= 256
            idx1 = (src[i] + i) % klen
            k1 = key[idx1]
            if k1 >= 128:
                k1 -= 256
            u5 = (k1 + src[i] * i) & 0x1F
            idx2 = (local_d * i * 0x4647) % klen
            k2 = key[idx2]
            if k2 >= 128:
                k2 -= 256
            val = src[u5] ^ k2
            out[i] = (abs(val) % 0x5D) + ord("!")
    return bytes(out)
```

### Verification Against `docs/sample_packets.tsv`

| Pair | Source | Expected (from capture) | Computed (`FUN_00539750`) | Match (excl. `0`, `13`) |
| --- | --- | --- | --- | --- |
| Frame 3 → 4 (`0x01` → `0x02`) | `Ct"8-TrEnId/Icrw,L(,?H^]2jhCTQ*t` | `Y<\|8>lb_+}N)-B41N79A67\`)4l#%<d8a` | `!<\|8>lb_+}N)-!41N79A67\`)4l#%<d8a` | **Yes** |
| Frame 4 → 5 (`0x02` → `0x03`) | `L86Kt*>?2kIom^%kOB\,bVkJ$Yef)!DW` | `+qzxi"a,blt24@r-zI,&-?trDt6bxGM[` | `!qzxi"a,blt24!r-zI,&-?trDt6bxGM[` | **Yes** |

---

## 2. Session Key Derivation & Packet Cipher

### Constant
- **`DAT_005715b0`:** `0x10` (`16` bytes / 128 bits) — big-integer width used for key derivation and Diffie-Hellman modular exponentiation.

### Key Derivation (`FUN_00531be0` + `FUN_00531ad0`)
1. **`FUN_00531be0(seed, hex_out)`**:
   - Skips leading `0x00` bytes in the 16-byte peer key seed (`client_key_seed` in `0x03` or `server_key_seed` in `0x04`).
   - Formats the remaining bytes up to index `DAT_005715b0 - 1` (`15`) as uppercase ASCII hexadecimal into `hex_out`.
2. **`FUN_00531ad0(hex_peer_pub, priv_exp, modulus, key_out)`**:
   - Parses `hex_peer_pub`, `priv_exp` (`conn + 0xE8`), and `modulus` (`conn + 0x13C`) from hex strings into 16-byte big-endian integers via `FUN_00531a40`.
   - Computes `key_out = pow(peer_pub, priv_exp, modulus)` using square-and-multiply (`FUN_00531840` performs 128-bit modular multiplication modulo `DAT_00626540`).
   - Writes the resulting 16-byte (128-bit) session key to `conn + 0xA8`.

### Packet Cipher (`FUN_00531de0` + `FUN_00531d40`)
The packet cipher is **TEA (Tiny Encryption Algorithm)** with 32 rounds (64 Feistel half-rounds) operating on 8-byte blocks in-place.

- **Key:** 4 × 32-bit integers (`param_3[0..3]`) from `conn + 0xA8`.
- **Delta:** `0x9E3779B9` (subtracted by `0x61C88647` per round during encryption; decrypted by starting at `sum = -0x3910C8E0` = `0xC6EF3720` and adding `0x61C88647` each round).
- **Block scheduling (`FUN_00531de0(length, buf, key)`):**
  1. If `length < 8`, returns without modifying `buf`.
  2. If `length % 8 != 0`, first decrypts the **last 8 bytes** (`buf[length - 8 : length]`).
  3. Then decrypts each aligned 8-byte block from `buf[0]` up to `(length // 8) * 8`.

```python
def tea_decrypt_block(v0: int, v1: int, k: tuple[int, int, int, int]) -> tuple[int, int]:
    """Exact port of FUN_00531d40."""
    sum_val = 0xC6EF3720  # -0x3910c8e0 mod 2^32
    delta = 0x61C88647
    for _ in range(32):
        v1 = (v1 - (((v0 >> 5) + k[3]) ^ ((v0 << 4) + k[2]) ^ (sum_val + v0))) & 0xFFFFFFFF
        v0 = (v0 - (((v1 << 4) + k[0]) ^ ((v1 >> 5) + k[1]) ^ (sum_val + v1))) & 0xFFFFFFFF
        sum_val = (sum_val + delta) & 0xFFFFFFFF
    return v0, v1
```

---

## 3. Trailing CRC32 (`FUN_004bc540`, `FUN_004bc550`, `FUN_004bc5b0`)

- **Init (`FUN_004bc540`):** `*crc = 0xFFFFFFFF`
- **Table generation (`FUN_004bc5b0`):** Standard reflected polynomial **`0xEDB88320`** (IEEE 802.3 CRC-32).
- **Update (`FUN_004bc550`):**
  ```c
  crc = (crc >> 8) ^ table[(byte ^ crc) & 0xFF];
  ```
- **Final XOR:** **None** (the raw CRC32 accumulator after processing the payload is compared directly against the trailing little-endian `uint32_t`).

In Python using `zlib.crc32`:
```python
crc = zlib.crc32(payload) ^ 0xFFFFFFFF
```

---

## 4. `app_connect_data` Payload (`0x03` Packet & `FUN_00534120`)

In `GT2_HandleClientResponse` (`0x005329a0`), after validating the 32-byte `server_challenge_response` and copying the 16-byte `client_key_seed`, the remaining bytes (`payload + 0x30`, length `payload_len - 0x30`) are passed to `FUN_00534120`, which is a thin wrapper around the registered socket connect callback at `sock + 0x1C` (`param_1[7]`).

In `docs/sample_packets.tsv`, frame 5 (`0x03`, total length 59 bytes) contains:

| Offset (in `0x03` body) | Size | Value (hex) | Meaning |
| --- | --- | --- | --- |
| `+0x00` | 32 B | `2b717a78...474d5b` | `server_challenge_response` (matches `FUN_00539750`) |
| `+0x20` | 16 B | `00000000000000000000000000002907` | `client_key_seed` (128-bit big-endian DH public key) |
| `+0x30` | 4 B | `276a0900` | `app_connect_data`: little-endian `uint32_t` = `616999` (`0x00096A27`, client build/protocol version) |

> **Note on offline CRC32 verification:** `docs/sample_packets.tsv` captures only the wire traffic; neither the client's nor the server's DH private exponent (`conn + 0xE8`) is transmitted on the wire. While the challenge transform (`0x01`/`0x02`/`0x03`) is fully verified offline, decrypting `0x00` and unreliable game packets to verify their trailing CRC32 requires supplying the derived 128-bit TEA session key.

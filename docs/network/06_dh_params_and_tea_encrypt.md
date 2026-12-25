# 06 — Diffie-Hellman Parameters & TEA Encryption (`haloceded.exe`)

This document specifies the exact Diffie-Hellman (DH) key-exchange parameters, private-exponent generation, and TEA packet-encryption block ordering found in `haloceded.exe` (image base `0x00400000`, `x86:LE:32:default`), continuing from [`05_crypto_and_connect_data.md`](05_crypto_and_connect_data.md).

---

## 1. XREFs Summary

| Target Function | Callers |
| --- | --- |
| `FUN_00531ad0` (DH modexp / cipher key init) | `GT2_HandleConnectAccept` (`0x0053217d`), `GT2_HandleClientResponse` (`0x00532a2b`), `FUN_00531260` (`0x005313ea`) |
| `FUN_00531be0` (16-byte seed → hex string) | `GT2_HandleConnectAccept` (`0x0053215e`), `GT2_HandleClientResponse` (`0x00532a0c`) |

`FUN_00531260` allocates and initializes the `0x150`-byte GT2 connection object (`conn`), including its DH parameters and keypair.

---

## 2. Hardcoded DH Parameters (`FUN_00531260`)

| Connection Offset | `uint32_t` Index in `FUN_00531260` | Value (ASCII hex string) | Integer Value | Role |
| --- | --- | --- | --- | --- |
| `conn + 0x128` | `local_24[0x4A]` | `"3"` | `3` (`0x3`) | Generator (`g`) |
| `conn + 0x13C` | `local_24[0x4F]` | `"10001"` | `65537` (`0x10001`, Fermat prime $2^{16}+1$) | Modulus (`p`) |
| `conn + 0xE8` | `local_24[0x3A]` | 16 uppercase hex chars + `'\0'` | random 64-bit integer | Private exponent (`priv_exp`) |
| `conn + 0xC8` | `local_24[0x32]` | 16-byte big-endian buffer | $g^{\text{priv\_exp}} \bmod p$ | Public key seed (sent on wire in `0x03` / `0x04`) |

> Notice why the wire `client_key_seed` (`0x00...002907`) and `server_key_seed` (`0x00...003346`) in `docs/sample_packets.tsv` are both 16-bit values: both are $< p = 65537$.

### Private Exponent Generation (`FUN_005311a0`)
- Writes **16 random uppercase hex characters** (`'0'`–`'9'`, `'A'`–`'F'`) followed by a null terminator into `conn + 0xE8` (passed via `edi`).
- Each nibble is chosen with `abs(rand()) & 0x0F`.

### Public Key Computation
`FUN_00531260` immediately calls:
```c
FUN_00531ad0(conn + 0x128, /* "3" (g) */
             conn + 0xE8,  /* random 16-hex-char priv_exp */
             conn + 0x13C, /* "10001" (p) */
             conn + 0xC8); /* output: 16-byte big-endian pub_key */
```
When the peer's 16-byte public key seed arrives in `0x03` (`client_key_seed`) or `0x04` (`server_key_seed`), `FUN_00531be0` converts it to a hex string and `FUN_00531ad0` computes the 16-byte shared session key:
$$\text{session\_key} = \text{peer\_pub}^{\text{priv\_exp}} \bmod 65537$$
stored as a 16-byte big-endian buffer at `conn + 0xA8` (used directly as the 4 × 32-bit TEA key).

---

## 3. TEA Encryption (`FUN_00531c50` & `FUN_00531ce0`)

The encryption counterparts sit immediately before the decryption routines (`FUN_00531d40` / `FUN_00531de0`):

### Single-Block Encrypt (`FUN_00531c50`)
- 32 rounds, starting at `sum = 0`, subtracting `0x61C88647` (i.e. adding `0x9E3779B9` mod $2^{32}$) before updating `v0`, then `v1`:

```python
def tea_encrypt_block(v0: int, v1: int, k: tuple[int, int, int, int]) -> tuple[int, int]:
    """Exact port of FUN_00531c50 (32-round TEA encryption)."""
    sum_val = 0
    delta = 0x9E3779B9  # -0x61c88647 mod 2^32
    for _ in range(32):
        sum_val = (sum_val + delta) & 0xFFFFFFFF
        v0 = (v0 + (((v1 << 4) + k[0]) ^ ((v1 >> 5) + k[1]) ^ (sum_val + v1))) & 0xFFFFFFFF
        v1 = (v1 + (((v0 >> 5) + k[3]) ^ ((v0 << 4) + k[2]) ^ (sum_val + v0))) & 0xFFFFFFFF
    return v0, v1
```

### Buffer Encrypt (`FUN_00531ce0`) vs. Decrypt (`FUN_00531de0`)
The block order is the exact **reverse** between encryption and decryption when `length % 8 != 0`:

- **Encrypt (`FUN_00531ce0`):**
  1. If `length < 8`, do nothing.
  2. Encrypt each aligned 8-byte block from offset `0` up to `(length // 8) * 8`.
  3. If `length % 8 != 0`, encrypt the **last 8 bytes** (`buf[length - 8 : length]`).
- **Decrypt (`FUN_00531de0`):**
  1. If `length < 8`, do nothing.
  2. If `length % 8 != 0`, first decrypt the **last 8 bytes** (`buf[length - 8 : length]`).
  3. Then decrypt each aligned 8-byte block from offset `0` up to `(length // 8) * 8`.

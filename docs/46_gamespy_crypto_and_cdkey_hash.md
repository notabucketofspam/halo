# 46 — GameSpy Crypto, QR2 Challenge-Response & SB2 Wire Protocol (`haloceded.exe`)

This document specifies the three remaining GameSpy wire/crypto algorithms reverse-engineered from `haloceded.exe` for a complete clean-room Halo CE network specification:

1. **CD-Key Response Validation** (`FUN_0052fc40`, `FUN_00527f60`, `FUN_004cb3f0`)
2. **QR2 Master Server Challenge-Response** (`FUN_0052c230`, `FUN_0052c0e0`, `FUN_0052c020`)
3. **SB2 Server-Browser TCP Request Framing & Stream Decryption** (`FUN_00535420`, `FUN_00536700`, `FUN_005360a0`, `FUN_00535620`, `FUN_00539960`, `FUN_00539a20`)

> **Context:** See `docs/08_pregame_join_packets.md` for the `0x0e` join request packet, `docs/44_server_browser_and_master_queries.md` for QR2/SB2 endpoints and callbacks, and `docs/45_cdkey_validation.md` for the `gcd` master auth UDP protocol.

---

## 1. CD-Key Response Hashing (Server-Side Findings)

### Client-Side Hashing Not Present in `haloceded.exe`
`haloceded.exe` is the **dedicated server binary** and does **not** contain the client-side `gcd_compute_response` function or an MD5 implementation. Searching for CD-key strings only yields server-side logging/rejection strings (`BAD CDKEY`, `BANNED`, `Bad CD Key`, `CD Key in use`).

### What `haloceded.exe` Checks & Stores
When a client sends join packet `0x0e` (`message_client_join_game_request_packet`):
- **Wire offset `0x22`:** `char[73]` — the null-terminated 72-byte (`0x48`) CD-key `response` string.
- **Call chain:** `FUN_004cb3f0` → `FUN_00527f60` → `FUN_0052fc40` (`gcd_authenticate_user`).
- **Validation checks in `FUN_0052fc40`:**
  1. Copies the first `0x20` (32) bytes of `response` into `local_28` (null-terminated at index 32) as the client's CD-key hash.
  2. Checks `strlen(response) >= 0x48` (72 bytes). If shorter, sets `state = 2` with error string `"Bad CD Key"`.
  3. Scans the active client node list (`DAT_00626948`) for an identical 32-byte CD-key hash. If found, sets `state = 2` with error string `"CD Key in use"`.
  4. Allocates a `0x50`-byte node and calls `FUN_0052faa0` to send the XOR-obfuscated (`"gamespy"`) packet to `s1.master.hosthpc.com:29910`:
     ```text
     \auth\\pid\%d\ch\%s\resp\%s\ip\%d\skey\%d
     ```
- `FUN_004cb3f0` then retrieves the stored 32-byte hash via `FUN_0052f580` (`gcd_getkeyhash`) and copies up to `0x49` (73) bytes to `client + 0xa0`.

### Standard GameSpy 72-Byte Response Layout (For Clean-Room Reference)
While not compiled into `haloceded.exe`, the 72-byte format accepted by `FUN_0052fc40` and verified by GameSpy `gcd` servers is:
```text
response[0..31]  = lowercase hex MD5(normalized_cdkey)                      // 32 chars
response[32..39] = client_challenge (8-char random hex/alphanumeric nonce)  //  8 chars
response[40..71] = lowercase hex MD5(cdkey_hash + server_challenge + client_challenge) // 32 chars
```

---

## 2. QR2 Master Server Challenge-Response (`FUN_0052c230`)

When the server receives a `PACKET_CHALLENGE` (`0x01`) from `s1.master.hosthpc.com:27900`:
```text
Offset  Size  Value
0x00    2     0xFE 0xFD
0x02    1     0x01                (PACKET_CHALLENGE)
0x03    4     <instance_key>      (echoed verbatim in response)
0x07    N     <challenge>\0       (null-terminated ASCII, 1 <= N <= 65)
```

`FUN_0052c230(qrec, challenge_ptr)` runs:
1. Validates `0 < challenge_len < 0x42` (66 bytes) and `challenge[challenge_len - 1] == '\0'`.
2. Copies the challenge into `local_48`.
3. Reads the secret key at `qrec + 0x44` (`"e4Rd9J"`, length 6).
4. Calls `FUN_0052c0e0(key_len, secret_key, challenge_buf, challenge_len - 1)`.
5. Calls `FUN_0052c020` to Base64-encode the encrypted bytes into the output buffer.
6. `FUN_0052ca70` sends back over UDP to `s1.master.hosthpc.com:27900`:
   ```text
   Offset  Size  Value
   0x00    1     0x01                (PACKET_CHALLENGE response)
   0x01    4     <instance_key>      (echoed from request)
   0x05    M     <base64_response>\0 (null-terminated)
   ```

### Modified RC4 Cipher (`FUN_0052c0e0`, `gsseckey`)
Identical to standard RC4 except the PRGA adds the **plaintext byte** `b` to index `x`:

```python
def gsseckey_encrypt(secret_key: bytes, challenge: bytes) -> bytes:
    s = list(range(256))
    key_len = len(secret_key)
    j = 0
    for i in range(256):
        j = (j + s[i] + secret_key[i % key_len]) & 0xFF
        s[i], s[j] = s[j], s[i]

    out = bytearray(challenge)
    x = 0
    y = 0
    for i in range(len(out)):
        b = out[i]
        x = (x + b + 1) & 0xFF   # Modified RC4: includes plaintext byte b
        y = (y + s[x]) & 0xFF
        s[x], s[y] = s[y], s[x]
        out[i] = s[(s[x] + s[y]) & 0xFF] ^ b
    return bytes(out)
```

### GameSpy Base64 Encoder (`FUN_0052c020`)
Uses the standard Base64 alphabet (`A-Z`, `a-z`, `0-9`, `+`, `/`), **except** trailing incomplete 3-byte blocks are zero-padded (encoded as `'A'`, index 0) instead of `'='`, and the output is null-terminated.

---

## 3. SB2 Master List Request & Stream Decryption

### TCP Connection (`FUN_00535420`)
- Default host: `s1.ms01.hosthpc.com` (overridable via `DAT_005aff28`).
- TCP port: **`28910`** (`htons(0x70ee)`).
- Return codes: `0` = connected, `1` = socket creation failed, `2` = DNS lookup failed, `3` = connect failed.

### Request Packet Layout (`FUN_00536700`)
Before sending, `FUN_00535590` generates an 8-byte random printable ASCII `validate` key (`0x21`–`0x7D`, parity-adjusted per byte) at `sb + 0x6c`.

```text
Offset  Size  Field
0x00    2     total_len (uint16 BE)
0x02    1     0x00                    (list request type)
0x03    1     0x01                    (protocol version)
0x04    1     0x03                    (encoding version / enctype 2)
0x05    4     game_version (uint32)   (sb[0x12a])
0x09    var   gamename\0              ("halom\0")
...     8     validate[8]             (from FUN_00535590)
...     var   filter\0                (SQL-like filter string, e.g. "")
...     var   fields\0                (e.g. "\hostname\mapname\numplayers\...")
...     4     options (uint32 BE)     (flags bitmask)
...     0/4   srcip (optional)        (included if options & 0x08)
...     0/4   maxservers (optional)   (included if options & 0x80)
```

### Response Header & Key Derivation (`FUN_005360a0`, `FUN_00535620`)
State `0` of the TCP receive state machine (`FUN_005360a0`) strips an obfuscated init header before decrypting the rest of the stream:
```c
init_len = (buf[0] ^ 0xEC) + 2;
key_len  = buf[(buf[0] ^ 0xEC) + 1] ^ 0xEA;
total_hdr = init_len + key_len;
```
`FUN_00535620` mixes `key_len` server bytes (`buf[init_len .. init_len + key_len - 1]`) into the 8-byte client `validate` key using the secret key (`"e4Rd9J"` at `sb + 0x4c`):
```python
def sb2_derive_key(secret_key: bytes, validate: bytearray, server_key: bytes) -> bytes:
    # validate is mutated in-place (8 bytes)
    klen = len(secret_key)
    for i, sb in enumerate(server_key):
        idx = (secret_key[i % klen] * i) & 7
        validate[idx] ^= validate[i & 7] ^ sb
    return bytes(validate)
```

### Stream Cipher Initialization (`FUN_00539960`) & Byte Decryption (`FUN_00539a20`)
After `sb2_derive_key`, `FUN_00539960` initializes a 261-byte (`0x105`) state array:
- `state[0..255]`: permutation initialized to `0..255`, shuffled from `i = 255` down to `0` using `FUN_005398a0`.
- `state[0x100] = state[1]`
- `state[0x101] = state[3]`
- `state[0x102] = state[5]`
- `state[0x103] = state[7]`
- `state[0x104] = state[0]`

Each subsequent byte `c` of the TCP stream is decrypted in-place by `FUN_00539b10` → `FUN_00539a20`:
```python
def sb2_decrypt_byte(s: bytearray, c: int) -> int:
    # s has length 0x105 (261 bytes)
    s[0x101] = (s[0x101] + s[s[0x100]]) & 0xFF
    s[0x100] = (s[0x100] + 1) & 0xFF
    t = s[s[0x104]]
    s[s[0x104]] = s[s[0x101]]
    s[s[0x101]] = s[s[0x103]]
    s[s[0x103]] = s[s[0x100]]
    s[s[0x100]] = t
    s[0x102] = (s[0x102] + s[t]) & 0xFF
    p1 = s[(s[s[0x103]] + s[s[0x101]] + s[s[0x104]]) & 0xFF]
    p2 = s[(s[s[0x102]] + s[s[0x100]]) & 0xFF]
    out = s[p1] ^ p2 ^ c
    s[0x103] = out
    s[0x104] = c
    return out
```

Once decrypted, `FUN_005360a0` parses:
- **State 1:** 4-byte `public_ip` + 2-byte `default_port` (`-1` signals an error message follows).
- **State 2:** Field count byte + `(type, name\0)` descriptors.
- **State 3:** Popular-values count byte + null-terminated strings.
- **State 4:** Repeated server entries decoded by `FUN_00535fa0` until the `0xFF 0xFF 0xFF 0xFF` sentinel IP ends the list.

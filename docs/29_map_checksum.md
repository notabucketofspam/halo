# 29 — Map Checksum Computation (`haloceded.exe`)

This document documents how `haloceded.exe` computes the 32-bit map checksum (e.g., `0x7B309554` for `bloodgulch.map`) that is XORed with the join challenge by `FUN_0048db50` during the pre-game join handshake (`0x0e`).

---

## 1. Call Chain Trace

1. **Join Request Validation (`FUN_004ccb80` at `0x004cccf6`):**
   ```c
   iVar2 = FUN_0048d750();           // look up map index by lowercase name
   uVar1 = FUN_0048d730(iVar2);      // read map_list[iVar2].checksum (offset +0x0C)
   iVar2 = FUN_0048db50(uVar1);      // cyclically XOR LE uint32 with challenge string
   if (iVar2 == local_4) { ... }     // compare with client's 0x0e checksum field
   ```
   The client-side counterpart `FUN_004c3d60` at `0x004c3e98` reads the same `map_list[i].checksum` field at stride `0x10`, offset `+0x0C`, from global array `DAT_00616644` (length `DAT_00616648`).

2. **Map List Registration (`FUN_0048d820`):**
   When a `.map` file is registered in `DAT_00616644`:
   ```c
   cVar2 = FUN_00443fb0(pcVar3);     // validate / open map file
   iVar4 = count * 0x10 + table;
   *(char *)(iVar4 + 8) = cVar2;
   if (cVar2 != '\0') {
     FUN_00443610((uint *)(iVar4 + 0xc)); // compute and store 32-bit checksum
   }
   ```

3. **Checksum Calculation (`FUN_00443610`):**
   Reads the `.map` header, tag index/data, model data, and each scenario BSP section, updating a running CRC-32 via `FUN_004bc550`.

---

## 2. Exact Algorithm

### 2.1 `.map` Header Validation (`0x800` bytes, little-endian)

| Offset | Size | Field | Validation / Use |
| --- | --- | --- | --- |
| `0x000` | 4 | `head_magic` | Must equal `0x68656164` (`"daeh"` LE) |
| `0x004` | 4 | `version` | Must equal `0x261` (609, Halo CE) |
| `0x008` | 4 | `file_size` | `0 <= file_size <= 0x18000000` |
| `0x010` | 4 | `tag_data_offset` | File offset of tag data block |
| `0x014` | 4 | `tag_data_size` | Byte length of tag data block |
| `0x020` | 32 | `map_name` | Null-terminated ASCII string (`len < 32`) |
| `0x7FC` | 4 | `foot_magic` | Must equal `0x666f6f74` (`"toof"` LE) |

### 2.2 Tag Data & Scenario Lookup

The tag data block is loaded from `[tag_data_offset, tag_data_offset + tag_data_size)` and mapped at virtual base `TAG_BASE_VA = 0x40440000` (`offset = va - 0x40440000`).

| Tag Data Offset | Size | Field |
| --- | --- | --- |
| `0x00` | 4 | `tag_table_va` (virtual address of tag index array) |
| `0x04` | 4 | `scenario_tag_id` (`scenario_index = scenario_tag_id & 0xFFFF`) |
| `0x14` | 4 | `model_data_offset` (file offset of model/vertex data) |
| `0x20` | 4 | `model_data_size` (byte length of model/vertex data) |

Each tag table entry is `0x20` bytes; the tag's data pointer (`scenario_va`) is at entry offset `+0x14`.

Inside the scenario tag (`scenario_off = scenario_va - TAG_BASE_VA`):

| Scenario Offset | Size | Field |
| --- | --- | --- |
| `0x5A4` | 4 | `bsp_count` (`int32` LE) |
| `0x5A8` | 4 | `bsp_array_va` (virtual address of BSP reflexive array) |

Each BSP entry is `0x20` bytes:
- `+0x00` (`uint32` LE): `bsp_offset` (file offset)
- `+0x04` (`uint32` LE): `bsp_size` (byte length)

### 2.3 CRC-32 Update Order & Inversion Convention

- Initial state: `crc = 0xFFFFFFFF`
- Each chunk is fed into the standard reflected CRC-32 update (`FUN_004bc550`) with **no final XOR** outside the update step:
  ```python
  crc = zlib.crc32(chunk, crc ^ 0xFFFFFFFF) ^ 0xFFFFFFFF
  ```
- Chunks are processed strictly in this order:
  1. Each BSP section `i` in `0 .. bsp_count - 1`: `file[bsp_offset : bsp_offset + bsp_size]`
  2. Model data: `file[model_data_offset : model_data_offset + model_data_size]`
  3. Tag data: `file[tag_data_offset : tag_data_offset + tag_data_size]`
- Result is the unsigned 32-bit integer `crc & 0xFFFFFFFF` (stored in little-endian host order in `map_list[i].checksum`, passed to `FUN_0048db50`, and transmitted big-endian in `0x0e` at payload offset `0x8F`).

---

## 3. Verified Values

Computed with `tools/halo_net/maps.py`:

| Map File | Computed Checksum |
| --- | --- |
| `maps/bloodgulch.map` | `0x7B309554` (exact match) |
| `maps/beavercreek.map` | `0x07B3876A` |
| `maps/boardingaction.map` | `0xF4DEEF94` |
| `maps/sidewinder.map` | `0xBD95CF55` |

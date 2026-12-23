"""Halo CE .map file checksum calculation (port of FUN_00443610)."""

from pathlib import Path
import struct
import zlib

MAP_HEAD_MAGIC = 0x68656164  # "daeh" LE
MAP_FOOT_MAGIC = 0x666F6F74  # "toof" LE
MAP_VERSION_CE = 0x261       # 609
MAX_MAP_SIZE = 0x18000000
TAG_BASE_VA = 0x40440000


def _crc32_update(crc: int, data: bytes) -> int:
    """Update raw inverted CRC-32 matching FUN_004bc550 (no final XOR)."""
    return (zlib.crc32(data, crc ^ 0xFFFFFFFF) ^ 0xFFFFFFFF) & 0xFFFFFFFF


def compute_map_checksum(map_path: str | Path) -> int:
    """Compute the 32-bit Halo CE map checksum for a .map file.

    Matches haloceded.exe FUN_00443610:
      CRC-32 (init 0xFFFFFFFF, no final XOR) over:
        1. Each scenario BSP section
        2. Model data section
        3. Tag data section
    """
    path = Path(map_path)
    with path.open("rb") as f:
        header = f.read(0x800)
        if len(header) != 0x800:
            raise ValueError(f"Truncated map header in {path}")

        head_magic, version, file_size = struct.unpack_from("<III", header, 0x000)
        tag_data_offset, tag_data_size = struct.unpack_from("<II", header, 0x010)
        foot_magic = struct.unpack_from("<I", header, 0x7FC)[0]

        if head_magic != MAP_HEAD_MAGIC or foot_magic != MAP_FOOT_MAGIC:
            raise ValueError(f"Invalid map magic in {path}")
        if version != MAP_VERSION_CE:
            raise ValueError(f"Unsupported map version {version} in {path} (expected {MAP_VERSION_CE})")
        if not (0 <= file_size <= MAX_MAP_SIZE):
            raise ValueError(f"Invalid map file_size {file_size} in {path}")

        f.seek(tag_data_offset)
        tag_data = f.read(tag_data_size)

        tag_table_va, scenario_id = struct.unpack_from("<II", tag_data, 0x00)
        model_data_offset = struct.unpack_from("<I", tag_data, 0x14)[0]
        model_data_size = struct.unpack_from("<I", tag_data, 0x20)[0]

        tag_table_off = tag_table_va - TAG_BASE_VA
        scenario_idx = scenario_id & 0xFFFF
        scenario_va = struct.unpack_from("<I", tag_data, tag_table_off + scenario_idx * 0x20 + 0x14)[0]
        scenario_off = scenario_va - TAG_BASE_VA

        bsp_count = struct.unpack_from("<i", tag_data, scenario_off + 0x5A4)[0]
        bsp_va = struct.unpack_from("<I", tag_data, scenario_off + 0x5A8)[0]
        bsp_off = bsp_va - TAG_BASE_VA

        crc = 0xFFFFFFFF
        for i in range(bsp_count):
            b_off, b_size = struct.unpack_from("<II", tag_data, bsp_off + i * 0x20)
            f.seek(b_off)
            crc = _crc32_update(crc, f.read(b_size))

        f.seek(model_data_offset)
        crc = _crc32_update(crc, f.read(model_data_size))
        crc = _crc32_update(crc, tag_data)
        return crc

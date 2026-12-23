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


def _read_tag_data(map_path: str | Path) -> tuple[Path, bytes, bytes]:
    """Validate a Halo CE .map header and return (path, header, tag_data)."""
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
    return path, header, tag_data


def _read_cstr(buf: bytes, offset: int) -> str:
    end = buf.find(b"\x00", offset)
    if end == -1:
        end = len(buf)
    return buf[offset:end].decode("ascii", errors="replace")


def _extract_ustr_from_loc(loc_path: Path, index: int) -> list[str]:
    """Extract a `ustr` tag by resource index from a Halo CE `loc.map` file."""
    data = loc_path.read_bytes()
    _map_type, _name_off, idx_off, count = struct.unpack_from("<IIII", data, 0x00)
    if not (0 <= index < count):
        raise IndexError(f"loc.map index {index} out of range (0..{count - 1})")
    _n_off, _size, d_off = struct.unpack_from("<III", data, idx_off + index * 12)
    str_count, array_rel = struct.unpack_from("<II", data, d_off)
    array_off = d_off + array_rel

    strings: list[str] = []
    for i in range(str_count):
        elem_off = array_off + i * 20
        byte_size = struct.unpack_from("<I", data, elem_off + 0x00)[0]
        str_rel = struct.unpack_from("<I", data, elem_off + 0x0C)[0]
        str_off = d_off + str_rel
        raw = data[str_off : str_off + byte_size]
        text = raw.decode("utf-16-le", errors="replace").split("\x00", 1)[0]
        strings.append(text)
    return strings


def extract_ustr_tag(
    map_path: str | Path,
    tag_name: str = r"ui\multiplayer_game_text",
) -> list[str]:
    """Extract an ordered list of UTF-16LE strings from a Halo CE `ustr` tag.

    Follows the map's tag table (`ustr` / `b"rtsu"`). When the entry's
    `data_va` is an external resource index (`< TAG_BASE_VA`), resolves the
    strings from the sibling `loc.map` resource file.
    """
    path, _header, tag_data = _read_tag_data(map_path)
    tag_table_va = struct.unpack_from("<I", tag_data, 0x00)[0]
    tag_count = struct.unpack_from("<I", tag_data, 0x0C)[0]
    tag_table_off = tag_table_va - TAG_BASE_VA

    target_data_va: int | None = None
    for i in range(tag_count):
        entry_off = tag_table_off + i * 0x20
        tag_class = tag_data[entry_off : entry_off + 4]
        if tag_class != b"rtsu":
            continue
        name_va, data_va = struct.unpack_from("<II", tag_data, entry_off + 0x10)
        name = _read_cstr(tag_data, name_va - TAG_BASE_VA)
        if name == tag_name:
            target_data_va = data_va
            break

    if target_data_va is None:
        raise KeyError(f"ustr tag {tag_name!r} not found in {path}")

    if target_data_va < TAG_BASE_VA:
        loc_path = path.with_name("loc.map")
        if not loc_path.exists():
            raise FileNotFoundError(
                f"ustr tag {tag_name!r} is indexed in loc.map (index {target_data_va}), "
                f"but {loc_path} was not found"
            )
        return _extract_ustr_from_loc(loc_path, target_data_va)

    ustr_off = target_data_va - TAG_BASE_VA
    count, array_va = struct.unpack_from("<II", tag_data, ustr_off)
    array_off = array_va - TAG_BASE_VA

    strings: list[str] = []
    for i in range(count):
        elem_off = array_off + i * 20
        byte_size = struct.unpack_from("<I", tag_data, elem_off + 0x00)[0]
        str_va = struct.unpack_from("<I", tag_data, elem_off + 0x0C)[0]
        str_off = str_va - TAG_BASE_VA
        raw = tag_data[str_off : str_off + byte_size]
        text = raw.decode("utf-16-le", errors="replace").split("\x00", 1)[0]
        strings.append(text)
    return strings


def compute_map_checksum(map_path: str | Path) -> int:
    """Compute the 32-bit Halo CE map checksum for a .map file.

    Matches haloceded.exe FUN_00443610:
      CRC-32 (init 0xFFFFFFFF, no final XOR) over:
        1. Each scenario BSP section
        2. Model data section
        3. Tag data section
    """
    path, _header, tag_data = _read_tag_data(map_path)
    with path.open("rb") as f:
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

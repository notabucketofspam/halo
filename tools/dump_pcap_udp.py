#!/usr/bin/env python3
"""Parse a pcap file and dump UDP packet metadata and payload hex to a TSV."""

from pathlib import Path
import struct
import sys

PCAP_MAGIC_LE_US = b"\xd4\xc3\xb2\xa1"
PCAP_MAGIC_BE_US = b"\xa1\xb2\xc3\xd4"
PCAP_MAGIC_LE_NS = b"\x4d\x3c\xb2\xa1"
PCAP_MAGIC_BE_NS = b"\xa1\xb2\x3c\x4d"


def parse_pcap_udp(pcap_path: Path, out_path: Path) -> int:
    data = pcap_path.read_bytes()
    if len(data) < 24:
        raise ValueError(f"File too short to be a valid pcap: {pcap_path}")

    magic = data[:4]
    if magic == PCAP_MAGIC_LE_US:
        endian, ts_div = "<", 1_000_000
    elif magic == PCAP_MAGIC_BE_US:
        endian, ts_div = ">", 1_000_000
    elif magic == PCAP_MAGIC_LE_NS:
        endian, ts_div = "<", 1_000_000_000
    elif magic == PCAP_MAGIC_BE_NS:
        endian, ts_div = ">", 1_000_000_000
    else:
        raise ValueError(f"Unsupported pcap magic: {magic.hex()}")

    _major, _minor, _thiszone, _sigfigs, _snaplen, network = struct.unpack(
        f"{endian}HHIIII", data[4:24]
    )

    offset = 24
    frame = 0
    written = 0
    out_path.parent.mkdir(parents=True, exist_ok=True)

    with out_path.open("w", encoding="utf-8", newline="\n") as f:
        f.write("frame\ttimestamp\tsrc_port\tdst_port\tlength\tpayload_hex\n")

        while offset + 16 <= len(data):
            ts_sec, ts_sub, incl_len, _orig_len = struct.unpack(
                f"{endian}IIII", data[offset : offset + 16]
            )
            offset += 16
            pkt = data[offset : offset + incl_len]
            offset += incl_len
            frame += 1

            # Determine IP header offset from link-layer header
            ip_off = None
            eth_type = None
            if network == 1:  # LINKTYPE_ETHERNET
                if len(pkt) < 14:
                    continue
                eth_type = struct.unpack("!H", pkt[12:14])[0]
                ip_off = 14
                # Handle single 802.1Q VLAN tag
                if eth_type in (0x8100, 0x88A8) and len(pkt) >= 18:
                    eth_type = struct.unpack("!H", pkt[16:18])[0]
                    ip_off = 18
            elif network == 101:  # LINKTYPE_RAW
                ip_off = 0
                eth_type = 0x0800 if pkt and (pkt[0] >> 4) == 4 else 0x86DD
            elif network == 113:  # LINKTYPE_LINUX_SLL
                if len(pkt) < 16:
                    continue
                eth_type = struct.unpack("!H", pkt[14:16])[0]
                ip_off = 16
            elif network == 0:  # LINKTYPE_NULL (loopback)
                if len(pkt) < 4:
                    continue
                family = struct.unpack(f"{endian}I", pkt[:4])[0]
                ip_off = 4
                eth_type = 0x0800 if family == 2 else 0x86DD
            else:
                raise ValueError(f"Unsupported link-layer type: {network}")

            if eth_type == 0x0800:  # IPv4
                if len(pkt) < ip_off + 20:
                    continue
                ihl = (pkt[ip_off] & 0x0F) * 4
                proto = pkt[ip_off + 9]
                if proto != 17:  # UDP
                    continue
                udp_off = ip_off + ihl
            elif eth_type == 0x86DD:  # IPv6 (no extension headers)
                if len(pkt) < ip_off + 40:
                    continue
                proto = pkt[ip_off + 6]
                if proto != 17:  # UDP
                    continue
                udp_off = ip_off + 40
            else:
                continue

            if len(pkt) < udp_off + 8:
                continue
            src_port, dst_port, udp_len, _checksum = struct.unpack(
                "!HHHH", pkt[udp_off : udp_off + 8]
            )
            payload_len = max(0, udp_len - 8)
            payload = pkt[udp_off + 8 : udp_off + 8 + payload_len]
            timestamp = f"{ts_sec + ts_sub / ts_div:.6f}"
            f.write(
                f"{frame}\t{timestamp}\t{src_port}\t{dst_port}\t{len(payload)}\t{payload.hex()}\n"
            )
            written += 1

    return written


def main() -> None:
    pcap_path = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("captures/halo_session.pcap")
    out_path = Path(sys.argv[2]) if len(sys.argv) > 2 else Path("docs/sample_packets.tsv")
    count = parse_pcap_udp(pcap_path, out_path)
    print(f"Wrote {count} UDP packets to {out_path}")


if __name__ == "__main__":
    main()


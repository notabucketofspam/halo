# 01 — UDP Socket Layer & Packet Demultiplexer (`haloceded.exe`)

This document maps the UDP receive/send entry points, the GameSpy/GT2 demultiplexer, and the handoff to the game engine packet handler in `haloceded.exe` (image base `0x00400000`, `x86:LE:32:default`).

## 1. Key Functions & Virtual Addresses

| Name | Address | Role |
| --- | --- | --- |
| `recvfrom` (thunk) | `0x0052af28` | `WSOCK32.DLL` UDP receive import thunk (6 callers) |
| `sendto` (thunk) | `0x0052aef8` | `WSOCK32.DLL` UDP send import thunk (15 callers) |
| `FUN_004424d0` | `0x004424d0` | Main network tick function; polls sockets `DAT_005f4cb4` and `DAT_005f4cb8` |
| `net_socket_think` | `0x0052af40` | Per-socket think wrapper; calls `net_poll_udp`, then `FUN_00531660` / `FUN_00531690` |
| `net_poll_udp` | `0x00533620` | Main UDP receive loop (`recvfrom` into 65,535-byte stack buffer) |
| `net_dispatch_packet` | `0x00533440` | Top-level packet demultiplexer (GT2 control vs. unconnected/GameSpy vs. game payload) |
| `net_handle_unconnected_packet` | `0x00534530` | Unconnected packet hook (dispatches GameSpy queries / out-of-band datagrams) |
| `net_handle_game_packet` | `0x00531f90` | Connected game engine packet handler |
| `gamespy_send_query` | `0x00534da0` | GameSpy query sender (`\status\`, `\basic\\info\`, and `0xfe 0xfd 0x00` GS2 queries) |

### Other `recvfrom` Callers (Auxiliary Subsystems)
- `FUN_0052bd80` (`0x0052bd80`) — `0x200` (512-byte) global buffer `buf_005af178`
- `FUN_0052cfd0` (`0x0052cfd0`) — `0xff` (255-byte) global buffer `buf_005af3a0` (null-terminated)
- `FUN_00530310` (`0x00530310`) — `0x3ff` (1023-byte) global buffer `buf_005af4c0`, uses `select()` + `recvfrom()`/`sendto()`
- `FUN_005351c0` (`0x005351c0`) — `0x833` (2099-byte) stack buffer `local_838` (GameSpy query socket)
- `FUN_005365b0` (`0x005365b0`) — `499`-byte stack buffer `local_1f8`

## 2. Call Graph (`recvfrom` → Game Packet Handler)

```text
FUN_004424d0 (main network tick)
 └── net_socket_think (0x0052af40)  [called on DAT_005f4cb4 and DAT_005f4cb8]
      ├── net_poll_udp (0x00533620)
      │    ├── FUN_00533d20 (socket readability check)
      │    ├── recvfrom (0x0052af28)  [buf=awStack_10004, len=0xffff]
      │    │    ├── WSAECONNRESET (0x2746 / 10054) → FUN_00532300
      │    │    └── WSAEMSGSIZE (0x2738 / 10040)   → ignored, continue loop
      │    └── net_dispatch_packet (0x00533440)
      │         ├── FUN_00530e90 (connection lookup by IP:port)
      │         ├── FUN_00534490 (optional packet filter/callback if ctx+0x28 != 0)
      │         ├── [no connection] net_handle_unconnected_packet (0x00534530)
      │         ├── [no connection, 0xfefe header]
      │         │    ├── byte[2] == 0x01 → FUN_00533760 (GT2 connect request)
      │         │    └── byte[2] == 0x68 ('h') → ignored
      │         ├── [connected, 0xfefe header, not escaped 0xfefe 0xfefe]
      │         │    ├── byte[2] < 8  → FUN_00533340 (GT2 reliable/control)
      │         │    └── byte[2] >= 8 → FUN_005328a0
      │         └── [connected, normal or escaped 0xfefe 0xfefe (len -= 2)]
      │              └── net_handle_game_packet (0x00531f90)
      └── FUN_00531660 / FUN_00531690 (post-poll flush/cleanup)
```

## 3. Notable Buffer Sizes & Demultiplexing Checks

- **Main UDP receive buffer** (`net_poll_udp`, `0x00533620`): `0xffff` (65,535) bytes on the stack (`word awStack_10004[32770]`).
- **GT2 / GameSpy framing magic** (`net_dispatch_packet`, `0x00533440`):
  - Checked when `length >= 3`: `*(uint16_t *)buf == 0xfefe` (`0xfe, 0xfe`).
  - **Escape sequence**: If `length >= 4 && *(uint16_t *)(buf + 2) == 0xfefe`, the leading 2 bytes are stripped (`param_4 -= 2`) and the datagram is forwarded to `net_handle_game_packet` (`0x00531f90`).
  - **Control / connect bytes** (at offset `+2` when magic is present):
    - `0x01` — connection request for an unconnected peer (`FUN_00533760`).
    - `0x68` (`'h'`) — ignored.
    - `< 8` — routed to `FUN_00533340` for connected peers.
    - `>= 8` — routed to `FUN_005328a0` for connected peers.
- **GameSpy query strings** (referenced by `gamespy_send_query`, `0x00534da0`):
  - `\status\` at `0x0054d6fc` (8 bytes)
  - `\basic\\info\` at `0x0054d708` (13 bytes)
  - Binary GS2 header: `0xfe 0xfd 0x00`

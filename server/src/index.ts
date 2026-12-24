import dgram from "node:dgram";
import {
  GT2_CTRL_CLOSE,
  GT2_MAGIC_0,
  GT2_MAGIC_1,
  GT2_MSG_CLIENT_CHALLENGE,
  Gt2PeerSession,
} from "./net/gt2.js";
import {
  DEFAULT_SERVER_INFO,
  QR2_MAGIC_0,
  QR2_MAGIC_1,
  handleQr2Packet,
} from "./net/qr2.js";

function parsePort(argv: string[]): number {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if ((arg === "--port" || arg === "-port") && i + 1 < argv.length) {
      const parsed = Number.parseInt(argv[i + 1], 10);
      if (Number.isInteger(parsed) && parsed > 0 && parsed <= 65535) {
        return parsed;
      }
    }
    if (arg.startsWith("--port=")) {
      const parsed = Number.parseInt(arg.slice("--port=".length), 10);
      if (Number.isInteger(parsed) && parsed > 0 && parsed <= 65535) {
        return parsed;
      }
    }
  }
  return 2302;
}

const port = parsePort(process.argv.slice(2));
const serverInfo = { ...DEFAULT_SERVER_INFO, hostport: port };

const socket = dgram.createSocket("udp4");
const peers = new Map<string, Gt2PeerSession>();

function getOrCreatePeer(peerId: string, address: string, rport: number): Gt2PeerSession {
  let peer = peers.get(peerId);
  if (!peer) {
    peer = new Gt2PeerSession(peerId, {
      send(data) {
        socket.send(data, rport, address);
      },
      onStateChange(id, prev, next) {
        console.log(`[GT2] ${id}: ${prev} -> ${next}`);
        if (next === "closed") {
          peers.delete(id);
        }
      },
      onGamePayload(id, payload, reliable) {
        console.log(
          `[GAME] ${id} (${reliable ? "reliable" : "unreliable"}) ${payload.length} bytes`,
        );
      },
    });
    peers.set(peerId, peer);
  }
  return peer;
}

socket.on("message", (msg, rinfo) => {
  if (msg.length === 0) {
    return;
  }

  const peerId = `${rinfo.address}:${rinfo.port}`;

  // 1. GameSpy CD-Key Auth (gcd): leading ';' (0x3B)
  if (msg[0] === 0x3b) {
    return;
  }

  // 2. Legacy GameSpy QR1: leading '\' (0x5C)
  if (msg[0] === 0x5c) {
    return;
  }

  // 3. GameSpy QR2: len >= 7 && 0xFE 0xFD
  if (msg.length >= 7 && msg[0] === QR2_MAGIC_0 && msg[1] === QR2_MAGIC_1) {
    const reply = handleQr2Packet(msg, serverInfo);
    if (reply) {
      socket.send(reply, rinfo.port, rinfo.address);
    }
    return;
  }

  // 4. GT2 Control / Escape: len >= 3 && 0xFE 0xFE
  if (msg.length >= 3 && msg[0] === GT2_MAGIC_0 && msg[1] === GT2_MAGIC_1) {
    // Escaped encrypted game payload: 0xFE 0xFE 0xFE 0xFE ...
    if (msg.length >= 4 && msg[2] === GT2_MAGIC_0 && msg[3] === GT2_MAGIC_1) {
      const peer = peers.get(peerId);
      if (peer) {
        peer.handleEncryptedDatagram(msg.subarray(2));
      }
      return;
    }

    // 0x68 ('h') unconnected/ignore
    if (msg[2] === GT2_CTRL_CLOSE && !peers.has(peerId)) {
      return;
    }

    const peer =
      msg[2] === GT2_MSG_CLIENT_CHALLENGE
        ? getOrCreatePeer(peerId, rinfo.address, rinfo.port)
        : peers.get(peerId);

    if (peer) {
      peer.handleControlOrHandshake(msg);
    }
    return;
  }

  // 5. All other datagrams from connected peers: encrypted game payload
  const peer = peers.get(peerId);
  if (peer) {
    peer.handleEncryptedDatagram(msg);
  }
});

socket.on("error", (err) => {
  console.error(`[UDP] Socket error:`, err);
});

socket.on("listening", () => {
  const addr = socket.address();
  console.log(`[SERVER] Halo CE Phase 1 server listening on ${addr.address}:${addr.port}`);
});

socket.bind(port);

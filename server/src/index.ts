import crypto from "node:crypto";
import dgram from "node:dgram";
import { resolveMapChecksum, xorMapChecksum } from "./game/checksum.js";
import {
  REJECT_REASON_BAD_HASH,
  REJECT_REASON_BAD_PASSWORD,
  REJECT_REASON_GAME_FULL,
  REJECT_REASON_LABELS,
  REJECT_REASON_MAP_CHECKSUM,
  encodeProtocolParams22,
  encodeServerInfo21,
  type RosterPlayer,
} from "./game/pregame.js";
import {
  CH0_PKT_CLIENT_LOADED,
  CH0_PKT_JOIN_REQUEST,
  JOIN_MAGIC_CONSTANT,
  decodeChannel0Frame,
  encodeBeginGame0a,
  encodeMachineRejected06,
  encodeServerChallenge04,
  parseClientLoaded1a,
  parseJoinGameRequest0e,
} from "./net/channel0.js";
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

const MAX_SLOTS = 16;
const SLOT_FLAG_CONNECTED = 0x02; // Bit 1: pre-game 0x0e accepted
const SLOT_FLAG_READY = 0x04; // Bit 2: map loaded / class 5 ready received

interface CliArgs {
  port: number;
  checksumOverride?: number;
  password: string;
}

function parseCliArgs(argv: string[]): CliArgs {
  let port = 2302;
  let checksumOverride: number | undefined;
  let password = "";

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if ((arg === "--port" || arg === "-port") && i + 1 < argv.length) {
      const parsed = Number.parseInt(argv[i + 1], 10);
      if (Number.isInteger(parsed) && parsed > 0 && parsed <= 65535) {
        port = parsed;
      }
      i++;
    } else if (arg.startsWith("--port=")) {
      const parsed = Number.parseInt(arg.slice("--port=".length), 10);
      if (Number.isInteger(parsed) && parsed > 0 && parsed <= 65535) {
        port = parsed;
      }
    } else if (arg === "--checksum" && i + 1 < argv.length) {
      const parsed = Number.parseInt(argv[i + 1], 0);
      if (Number.isFinite(parsed)) {
        checksumOverride = parsed >>> 0;
      }
      i++;
    } else if (arg.startsWith("--checksum=")) {
      const parsed = Number.parseInt(arg.slice("--checksum=".length), 0);
      if (Number.isFinite(parsed)) {
        checksumOverride = parsed >>> 0;
      }
    } else if (arg === "--password" && i + 1 < argv.length) {
      password = argv[i + 1];
      i++;
    } else if (arg.startsWith("--password=")) {
      password = arg.slice("--password=".length);
    }
  }

  return { port, checksumOverride, password };
}

interface ClientSlot {
  index: number;
  peerId: string;
  flags: number;
  challenge: Buffer;
  player: RosterPlayer | null;
}

const cli = parseCliArgs(process.argv.slice(2));
const serverInfo = {
  ...DEFAULT_SERVER_INFO,
  hostport: cli.port,
  password: cli.password.length > 0 ? 1 : 0,
};
const mapChecksum = resolveMapChecksum(serverInfo.mapname, cli.checksumOverride);

let serverState = 0; // 0 = loading, 1 = active
let protocolParamsCounter = 0;
const slots: (ClientSlot | null)[] = Array.from({ length: MAX_SLOTS }, () => null);
const peers = new Map<string, Gt2PeerSession>();
const pendingChallenges = new Map<string, Buffer>();

const socket = dgram.createSocket("udp4");

function generateJoinChallenge(): Buffer {
  // 8-byte null-padded printable ASCII challenge
  const chars = "0123456789ABCDEF";
  const out = Buffer.alloc(8);
  for (let i = 0; i < 8; i++) {
    out[i] = chars.charCodeAt(crypto.randomInt(chars.length));
  }
  return out;
}

function findSlotByPeer(peerId: string): ClientSlot | null {
  for (const slot of slots) {
    if (slot && slot.peerId === peerId) {
      return slot;
    }
  }
  return null;
}

function allocateFreeSlot(peerId: string, challenge: Buffer): ClientSlot | null {
  for (let i = 0; i < Math.min(MAX_SLOTS, serverInfo.maxplayers); i++) {
    if (!slots[i]) {
      const slot: ClientSlot = {
        index: i,
        peerId,
        flags: 0,
        challenge,
        player: null,
      };
      slots[i] = slot;
      return slot;
    }
  }
  return null;
}

function updateNumPlayers(): void {
  serverInfo.numplayers = slots.filter(
    (s) => s !== null && (s.flags & SLOT_FLAG_CONNECTED) !== 0,
  ).length;
}

function buildRosterArray(): (RosterPlayer | null)[] {
  return slots.map((s) => (s && s.player ? s.player : null));
}

function rejectClient(peer: Gt2PeerSession, reasonCode: number): void {
  const label = REJECT_REASON_LABELS[reasonCode] ?? "UNKNOWN";
  console.log(`[REJECT] ${peer.id} reason=0x${reasonCode.toString(16).padStart(2, "0")} (${label})`);
  peer.sendReliablePayload(encodeMachineRejected06(reasonCode));
  peer.scheduleClose(1000);
}

function handleChannel0GamePayload(peer: Gt2PeerSession, payload: Buffer): void {
  const frame = decodeChannel0Frame(payload);
  if (!frame) {
    return;
  }

  if (frame.packetType === CH0_PKT_JOIN_REQUEST) {
    const req = parseJoinGameRequest0e(frame.payload);
    if (!req) {
      return;
    }

    const existing = findSlotByPeer(peer.id);
    if (existing && (existing.flags & SLOT_FLAG_CONNECTED) !== 0) {
      // Duplicate join on already-connected slot
      return;
    }

    const challenge = pendingChallenges.get(peer.id) ?? existing?.challenge;
    if (!challenge) {
      rejectClient(peer, REJECT_REASON_MAP_CHECKSUM);
      return;
    }

    // 1. Validate 16-byte magic constant ("message in a bot")
    if (req.magic !== JOIN_MAGIC_CONSTANT) {
      rejectClient(peer, REJECT_REASON_BAD_HASH);
      return;
    }

    // 2. Validate XORed .map checksum
    const expectedChecksum = xorMapChecksum(mapChecksum, challenge);
    if ((req.xoredMapChecksum >>> 0) !== (expectedChecksum >>> 0)) {
      rejectClient(peer, REJECT_REASON_MAP_CHECKSUM);
      return;
    }

    // 3. Validate password if set
    if (cli.password.length > 0 && req.password.slice(0, 8) !== cli.password.slice(0, 8)) {
      rejectClient(peer, REJECT_REASON_BAD_PASSWORD);
      return;
    }

    // 4. Allocate free slot
    const slot = existing ?? allocateFreeSlot(peer.id, challenge);
    if (!slot) {
      rejectClient(peer, REJECT_REASON_GAME_FULL);
      return;
    }

    // Accept join: set connected flag (0x02), add player to roster, update QR2 numplayers
    slot.flags |= SLOT_FLAG_CONNECTED;
    slot.player = {
      name: req.playerName || `Player${slot.index + 1}`,
      color: req.color0,
      icon: req.color1,
      machineIndex: slot.index,
      controllerIndex: 0,
      team: req.playerFlag & 1,
      playerListIndex: slot.index,
    };
    updateNumPlayers();

    console.log(
      `[JOIN] ${peer.id} slot=${slot.index} player=${slot.player.name} numplayers=${serverInfo.numplayers}/${serverInfo.maxplayers}`,
    );

    // Send Channel 1 0x22, Channel 1 0x21, and Channel 0 0x0a
    const counter = protocolParamsCounter & 0x03;
    protocolParamsCounter = (protocolParamsCounter + 1) & 0x03;
    peer.sendReliablePayload(encodeProtocolParams22(counter));
    peer.sendReliablePayload(
      encodeServerInfo21({
        serverName: serverInfo.hostname,
        mapName: serverInfo.mapname,
        serverState,
        maxPlayers: serverInfo.maxplayers,
        flagsWord: serverInfo.password,
        players: buildRosterArray(),
      }),
    );
    peer.sendReliablePayload(encodeBeginGame0a(0));
    return;
  }

  if (frame.packetType === CH0_PKT_CLIENT_LOADED) {
    const loaded = parseClientLoaded1a(frame.payload);
    if (!loaded) {
      return;
    }
    const slot = findSlotByPeer(peer.id);
    if (!slot) {
      return;
    }
    slot.flags |= SLOT_FLAG_READY;
    serverState = 1;
    const playerName = slot.player?.name ?? "unknown";
    console.log(`[ready] player=${playerName} slot=${slot.index} ready for world snapshot`);
  }
}

function getOrCreatePeer(peerId: string, address: string, rport: number): Gt2PeerSession {
  let peer = peers.get(peerId);
  if (!peer) {
    peer = new Gt2PeerSession(peerId, {
      send(data) {
        socket.send(data, rport, address);
      },
      onStateChange(id, prev, next) {
        console.log(`[GT2] ${id}: ${prev} -> ${next}`);
        if (next === "connected") {
          const challenge = generateJoinChallenge();
          pendingChallenges.set(id, challenge);
          const session = peers.get(id);
          if (session) {
            session.sendReliablePayload(
              encodeServerChallenge04({
                challenge,
                fieldA: 0,
                fieldB: 0,
                mapName: serverInfo.mapname,
              }),
            );
          }
        } else if (next === "closed") {
          pendingChallenges.delete(id);
          const slot = findSlotByPeer(id);
          if (slot) {
            slots[slot.index] = null;
            updateNumPlayers();
          }
          peers.delete(id);
        }
      },
      onGamePayload(id, payload, reliable) {
        const session = peers.get(id);
        if (!session) {
          return;
        }
        if (reliable) {
          handleChannel0GamePayload(session, payload);
        }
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
  console.log(
    `[SERVER] Halo CE Phase 2 server listening on ${addr.address}:${addr.port} map=${serverInfo.mapname} checksum=0x${mapChecksum.toString(16).toUpperCase().padStart(8, "0")}`,
  );
});

socket.bind(cli.port);

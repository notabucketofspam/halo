import crypto from "node:crypto";
import dgram from "node:dgram";
import { tryLoadMapFloorSampler } from "./game/bsp.js";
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
import { parseBitstreamHeader } from "./net/bitstream.js";
import {
  ACTION_EVENT_ENTER_VEHICLE_A,
  ACTION_EVENT_FLIP_VEHICLE,
  ACTION_EVENT_GRENADE,
  ACTION_EVENT_MELEE,
  ACTION_EVENT_PICKUP,
  ACTION_EVENT_WEAPON_SWAP,
  DEFAULT_DISTANCE_DAMAGE_DEF_ID,
  DEFAULT_FALLING_DAMAGE_DEF_ID,
  HUD_EVENT_BETRAYED,
  HUD_EVENT_KILLED,
  HUD_EVENT_NONE_HANDLE,
  HUD_EVENT_SUICIDE,
  MSG_CLIENT_INPUT,
  MSG_HUD_CHAT,
  MSG_PLAYER_TEAM_CHANGE,
  NETWORK_OBJECT_INDEX_NONE,
  decodeChat0fFromReader,
  decodeClientInput0dFromReader,
  decodePlayerTeamChange1a,
  encodeChat0f,
  encodeCtfScoreboard11,
  encodeDamageEvent0b,
  encodeGameEngineState16,
  encodeHudGameEvent18,
  encodeHudItemPickup06,
  encodeItemCreate1f,
  encodeKothScoreboard13,
  encodeLocalPlayerPos23,
  encodeLocalPlayerVehicleUpdate24,
  encodeMapReset17,
  encodeMotd36,
  encodeObjectDelete00,
  encodeOddballScoreboard12,
  encodePlayerActionEvent0a,
  encodePlayerAdd07,
  encodePlayerStats15,
  encodePlayerTeamChange1a,
  encodePlayerUnitBind08,
  encodeRaceScoreboard14,
  encodeRemotePlayerActionUpdate26,
  encodeRemotePlayerState29,
  encodeRemotePlayerVehiclePos28,
  encodeRemotePlayerVehicleState2a,
  encodeSlayerScoreboard10,
  encodeUnitActiveWeapon1b,
  encodeUnitCreate1d,
  encodeUnitStateUpdate0c,
  encodeUnitVehicleEnterExit09,
  encodeVehicleCreate1e,
  encodeVehicleUpdate05,
  encodeWeaponCreate20,
} from "./game/messages.js";
import {
  LOCAL_PLAYER_VEHICLE_UPDATE_RATE,
  REMOTE_PLAYER_VEHICLE_UPDATE_RATE,
  TICK_INTERVAL_MS,
  VEHICLE_FLAG_FLIPPING,
  VEHICLE_INCREMENTAL_RATE,
  WorldState,
  type PlayerWorldState,
} from "./game/world.js";
import {
  CH0_PKT_CLIENT_LOADED,
  CH0_PKT_CLIENT_PING,
  CH0_PKT_JOIN_REQUEST,
  JOIN_MAGIC_CONSTANT,
  decodeChannel0Frame,
  encodeBeginGame0a,
  encodeMachineRejected06,
  encodeServerChallenge04,
  encodeServerPong03,
  parseClientLoaded1a,
  parseClientPing01,
  parseJoinGameRequest0e,
} from "./net/channel0.js";
import {
  GT2_CTRL_CLOSE,
  GT2_MAGIC_0,
  GT2_MAGIC_1,
  GT2_MSG_CLIENT_CHALLENGE,
  Gt2PeerSession,
} from "./net/gt2.js";
import { QR1_MAGIC, handleQr1Packet } from "./net/qr1.js";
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
  gamever: string;
  verbose: boolean;
  snapshotSteps: number;
}

function parseCliArgs(argv: string[]): CliArgs {
  let port = 2302;
  let checksumOverride: number | undefined;
  let password = "";
  let gamever = DEFAULT_SERVER_INFO.gamever;
  let verbose = false;
  let snapshotSteps = 7;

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
    } else if (arg === "--gamever" && i + 1 < argv.length) {
      gamever = argv[i + 1];
      i++;
    } else if (arg.startsWith("--gamever=")) {
      gamever = arg.slice("--gamever=".length);
    } else if (arg === "--verbose" || arg === "-verbose") {
      verbose = true;
    } else if (arg === "--snapshot-steps" && i + 1 < argv.length) {
      const parsed = Number.parseInt(argv[i + 1], 10);
      if (Number.isInteger(parsed) && parsed >= 0 && parsed <= 7) {
        snapshotSteps = parsed;
      }
      i++;
    } else if (arg.startsWith("--snapshot-steps=")) {
      const parsed = Number.parseInt(arg.slice("--snapshot-steps=".length), 10);
      if (Number.isInteger(parsed) && parsed >= 0 && parsed <= 7) {
        snapshotSteps = parsed;
      }
    }
  }

  return { port, checksumOverride, password, gamever, verbose, snapshotSteps };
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
  gamever: cli.gamever,
  hostport: cli.port,
  password: cli.password.length > 0 ? 1 : 0,
};

function logVerbose(
  direction: "<-" | "->",
  peerId: string,
  len: number,
  category: "QR1" | "QR2" | "GT2" | "CH0" | "CH1" | "CH2" | "UNKNOWN",
  detail?: string,
): void {
  if (!cli.verbose) {
    return;
  }
  const suffix = detail ? ` ${detail}` : "";
  console.log(`[${direction}] ${peerId} len=${len} ${category}${suffix}`);
}
const mapChecksum = resolveMapChecksum(serverInfo.mapname, cli.checksumOverride);

const MOTD_TEXT = "Welcome to Clean-Room Halo CE TS Server";

let serverState = 0; // 0 = loading, 1 = active
let protocolParamsCounter = 0;
let actionUpdate26Seq = 0;
const actionTickCounts = new Map<number, number>();
let simTickCount = 0;
const slots: (ClientSlot | null)[] = Array.from({ length: MAX_SLOTS }, () => null);
const peers = new Map<string, Gt2PeerSession>();
const pendingChallenges = new Map<string, Buffer>();
const floorSampler = tryLoadMapFloorSampler(serverInfo.mapname);
if (floorSampler) {
  console.log(
    `[BSP] Loaded ${serverInfo.mapname} (${floorSampler.triangleCount} floor tris, ${floorSampler.spawnPoints.length} spawns, ${floorSampler.teleporterPairs.length} teleporters, physics=${floorSampler.physicsConfig ? "map" : "default"})`,
  );
} else {
  console.log(`[BSP] No floor sampler found for ${serverInfo.mapname}; using flat spawn floorZ`);
}
const world = new WorldState(floorSampler);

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

function getReadySlots(): ClientSlot[] {
  return slots.filter(
    (s): s is ClientSlot => s !== null && (s.flags & SLOT_FLAG_READY) !== 0,
  );
}

function broadcastReliable(payload: Buffer, filter?: (slot: ClientSlot) => boolean): void {
  for (const slot of getReadySlots()) {
    if (filter && !filter(slot)) {
      continue;
    }
    const peer = peers.get(slot.peerId);
    peer?.sendReliablePayload(payload);
  }
}

function flushWorldEvents(): void {
  const events = world.drainEvents();
  if (events.length === 0) {
    return;
  }
  for (const ev of events) {
    if (ev.type === "projectile_detonated") {
      broadcastReliable(encodeObjectDelete00(ev.projectileId & 0x1ff));
      continue;
    }
    if (ev.type === "item_spawned") {
      const facing = { x: Math.cos(ev.facing), y: Math.sin(ev.facing), z: 0 };
      if (ev.itemClass === "eqip") {
        const pkt1f = encodeItemCreate1f({
          definitionIndex: ev.definitionIndex,
          objectIndex: ev.itemObjectId,
          playerIndex: 0,
          parentObjectIndex: NETWORK_OBJECT_INDEX_NONE,
          facing,
          position: ev.position,
        });
        if (cli.verbose) {
          console.log(
            `[tx] 0x1f itemCreate obj=${ev.itemObjectId} def=0x${(ev.definitionIndex >>> 0).toString(16)} len=${pkt1f.length}`,
          );
        }
        broadcastReliable(pkt1f);
      } else {
        broadcastReliable(
          encodeWeaponCreate20({
            definitionIndex: ev.definitionIndex,
            objectIndex: ev.itemObjectId,
            playerIndex: 0,
            parentObjectIndex: NETWORK_OBJECT_INDEX_NONE,
            facing,
            position: ev.position,
          }),
        );
      }
      continue;
    }
    if (ev.type === "gametype_event") {
      const targetHandle =
        ev.playerId >= 0 ? (ev.playerId + 1) >>> 0 : HUD_EVENT_NONE_HANDLE;
      for (const recipient of getReadySlots()) {
        const peer = peers.get(recipient.peerId);
        if (!peer) continue;
        peer.sendReliablePayload(
          encodeHudGameEvent18({
            playerIndex: ev.playerId >= 0 ? ev.playerId + 1 : 0,
            eventId: ev.eventCode,
            targetHandle,
          }),
        );
      }
      continue;
    }
    if (ev.type === "hud_event") {
      const targetSlot = getReadySlots().find((s) => s.index === ev.playerIndex);
      if (targetSlot) {
        const peer = peers.get(targetSlot.peerId);
        peer?.sendReliablePayload(
          encodeHudGameEvent18({
            playerIndex: ev.playerIndex + 1,
            eventId: ev.eventId,
            targetHandle: ev.targetHandle,
          }),
        );
      }
      continue;
    }
    if (ev.type === "player_betrayal_banned") {
      const bannedSlot = getReadySlots().find((s) => s.index === ev.playerIndex);
      if (bannedSlot) {
        const peer = peers.get(bannedSlot.peerId);
        if (peer) {
          rejectClient(peer, ev.reasonCode);
          setTimeout(() => {
            peers.delete(peer.id);
          }, 1000).unref?.();
        }
      }
      continue;
    }
    if (ev.type === "team_changed") {
      broadcastReliable(
        encodePlayerTeamChange1a({
          playerIndex: ev.playerIndex,
          team: ev.newTeam,
        }),
      );
      continue;
    }
    if (ev.type === "match_state_changed") {
      broadcastReliable(encodeGameEngineState16(ev.state));
      continue;
    }
    if (ev.type === "map_reset") {
      broadcastReliable(encodeMapReset17(true));
      continue;
    }
    if (ev.type === "entity_despawned") {
      broadcastReliable(encodeObjectDelete00(ev.objectIndex));
      continue;
    }
    if (ev.type === "vehicle_reset") {
      const v = world.getVehicle(ev.vehicleId);
      if (v) {
        broadcastReliable(
          encodeVehicleUpdate05({
            objectIndex: v.objectIndex,
            position: v.position,
            velocity: v.velocity,
            angularVelocity: v.angularVelocity,
            forward: v.forward,
            up: v.up,
          }),
        );
      }
      continue;
    }
    if (ev.type === "scoreboard_updated") {
      if (ev.gametype === "slayer") {
        const { scoresA, scoresB } = world.getSlayerScores();
        broadcastReliable(encodeSlayerScoreboard10(scoresA, scoresB));
      } else if (ev.gametype === "ctf") {
        broadcastReliable(
          encodeCtfScoreboard11({
            teamScores: [ev.teamScores[0] ?? 0, ev.teamScores[1] ?? 0],
            flagState: 0,
          }),
        );
      } else if (ev.gametype === "oddball") {
        broadcastReliable(
          encodeOddballScoreboard12({
            scoresA: ev.playerScores,
            scoresB: ev.playerScores,
            scoresC: ev.playerScores,
          }),
        );
      } else if (ev.gametype === "koth") {
        broadcastReliable(
          encodeKothScoreboard13({
            scores: ev.playerScores,
            hillState: ev.hillState ?? 0,
          }),
        );
      } else if (ev.gametype === "race") {
        broadcastReliable(
          encodeRaceScoreboard14({
            laps: ev.playerScores,
            bestLapTicks: ev.raceBestLapTicks ?? new Array<number>(16).fill(0),
            checkpoints: ev.raceCheckpoints ?? new Array<number>(16).fill(0),
          }),
        );
      }
      continue;
    }
    const netPlayerIndex = ev.playerIndex + 1;
    if (ev.type === "item_picked_up") {
      if (ev.itemClass === "eqip") {
        broadcastReliable(encodeObjectDelete00(ev.itemObjectId));
        const pickerSlot = getReadySlots().find((s) => s.index === ev.playerIndex);
        if (pickerSlot) {
          const pickerPeer = peers.get(pickerSlot.peerId);
          pickerPeer?.sendReliablePayload(
            encodeHudItemPickup06({
              definitionIndex: ev.definitionIndex,
              countSmall: 1,
              paramMedium: 0,
            }),
          );
        }
      } else {
        if (!ev.isSwap) {
          broadcastReliable(
            encodePlayerActionEvent0a({
              playerIndex: netPlayerIndex,
              subParam: 1,
              actionType: ACTION_EVENT_PICKUP,
              targetObjectIndex: ev.itemObjectId,
              secondaryObjectIndex: NETWORK_OBJECT_INDEX_NONE,
            }),
          );
        }
        broadcastReliable(encodeObjectDelete00(ev.itemObjectId));
      }
    } else if (ev.type === "speed_multiplier_changed") {
      const p = world.getPlayer(ev.playerIndex);
      const stats14 = new Array<number>(14).fill(0);
      if (p) {
        stats14[0] = p.kills;
        stats14[2] = p.deaths;
        stats14[3] = p.suicides;
      }
      broadcastReliable(
        encodePlayerStats15({
          playerIndex: netPlayerIndex,
          stats14,
          realVal: ev.speedMultiplier,
        }),
      );
    } else if (ev.type === "damaged") {
      const damageDefinition =
        ev.damageDefinition ??
        (ev.cause === "distance"
          ? DEFAULT_DISTANCE_DAMAGE_DEF_ID
          : DEFAULT_FALLING_DAMAGE_DEF_ID);
      broadcastReliable(
        encodeDamageEvent0b({
          damageDefinition,
          objectIndex: ev.objectIndex,
          flags: ev.damageFlags & 0xff,
          direction: { x: 0, y: 0, z: -1 },
          scale: 1.0,
          amount: ev.rawDamage,
        }),
      );
      broadcastReliable(
        encodeUnitStateUpdate0c({
          objectIndex: ev.objectIndex,
          hasReaction: true,
          isDead: false,
          shieldDepleted: (ev.damageFlags & 0x08) !== 0,
          bodyVitality: ev.bodyVitality,
          shieldVitality: ev.shieldVitality,
          damageFlags: ev.damageFlags,
        }),
      );
    } else if (ev.type === "vitality") {
      broadcastReliable(
        encodeUnitStateUpdate0c({
          objectIndex: ev.objectIndex,
          hasReaction: false,
          isDead: false,
          shieldDepleted: (ev.damageFlags & 0x08) !== 0,
          bodyVitality: ev.bodyVitality,
          shieldVitality: ev.shieldVitality,
          damageFlags: ev.damageFlags,
        }),
      );
    } else if (ev.type === "weapon_swapped") {
      const swapper = world.getPlayer(ev.playerIndex);
      const newWeapon = swapper?.weapons.find((w) => w.objectIndex === ev.weaponObjectId);
      if (swapper && newWeapon) {
        broadcastReliable(
          encodeWeaponCreate20({
            definitionIndex: newWeapon.definitionIndex,
            objectIndex: newWeapon.objectIndex,
            playerIndex: netPlayerIndex,
            parentObjectIndex: swapper.objectIndex,
            position: swapper.position,
            velocity: { x: 0, y: 0, z: 0 },
            roundsLoaded: newWeapon.roundsLoaded,
            roundsReserve: newWeapon.roundsReserve,
          }),
        );
      }
      const pkt0a = encodePlayerActionEvent0a({
        playerIndex: netPlayerIndex,
        subParam: 1,
        actionType: ACTION_EVENT_WEAPON_SWAP,
        targetObjectIndex: ev.weaponObjectId,
        secondaryObjectIndex: ev.replacedWeaponObjectId,
      });
      if (cli.verbose) {
        console.log(
          `[tx] 0x0a actionEvent type=swap p=${netPlayerIndex} target=${ev.weaponObjectId} secondary=${ev.replacedWeaponObjectId} len=${pkt0a.length}`,
        );
      }
      broadcastReliable(pkt0a);
      broadcastReliable(
        encodeUnitActiveWeapon1b({
          unitObjectIndex: ev.objectIndex,
          weaponObjectIndex: ev.weaponObjectId,
          flag: true,
        }),
      );
    } else if (ev.type === "melee_attack") {
      const pkt0a = encodePlayerActionEvent0a({
        playerIndex: netPlayerIndex,
        actionType: ACTION_EVENT_MELEE,
        targetObjectIndex: ev.objectIndex,
        seatOrParam: ev.isBackSmack ? 1 : 0,
      });
      if (cli.verbose) {
        console.log(
          `[tx] 0x0a actionEvent type=melee p=${netPlayerIndex} target=${ev.objectIndex} len=${pkt0a.length}`,
        );
      }
      broadcastReliable(pkt0a);
    } else if (ev.type === "grenade_thrown") {
      // Thrown grenades are `proj` datums: haloce.exe / haloceded.exe sync them
      // via message 0x1e (`FUN_004c3ed0` -> `FUN_004c4060`), NOT 0x1f (`eqip`
      // item create, `FUN_004bf210`, which writes item fields at obj+0x244..0x268).
      // Do NOT send 0x0a with actionType=13 (no-op default in `FUN_0047bee0`).
      const pkt1e = encodeVehicleCreate1e({
        definitionIndex: ev.definitionIndex,
        objectIndex: ev.projectileId & 0x1ff,
        playerIndex: netPlayerIndex,
        parentObjectIndex: NETWORK_OBJECT_INDEX_NONE,
        position: ev.position,
        velocity: ev.velocity,
      });
      if (cli.verbose) {
        console.log(
          `[tx] 0x1e projectileCreate type=${ev.grenadeType} obj=${ev.projectileId & 0x1ff} def=0x${(ev.definitionIndex >>> 0).toString(16)} p=${netPlayerIndex} len=${pkt1e.length}`,
        );
      }
      broadcastReliable(pkt1e);
    } else if (ev.type === "died") {
      broadcastReliable(
        encodeUnitStateUpdate0c({
          objectIndex: ev.objectIndex,
          hasReaction: true,
          isDead: true,
          shieldDepleted: true,
          bodyVitality: 0,
          shieldVitality: 0,
          damageFlags: 0x04 | 0x08,
        }),
      );
      const isAttackerKill = ev.attackerId !== null && ev.attackerId !== ev.playerIndex;
      const eventId = isAttackerKill
        ? ev.isBetrayal
          ? HUD_EVENT_BETRAYED
          : HUD_EVENT_KILLED
        : HUD_EVENT_SUICIDE;
      const targetHandle = isAttackerKill
        ? ((ev.attackerId as number) + 1) >>> 0
        : HUD_EVENT_NONE_HANDLE;
      for (const recipient of getReadySlots()) {
        const peer = peers.get(recipient.peerId);
        if (!peer) continue;
        peer.sendReliablePayload(
          encodeHudGameEvent18({
            playerIndex: netPlayerIndex,
            eventId,
            targetHandle,
          }),
        );
      }
      const victimStats = new Array<number>(14).fill(0);
      victimStats[0] = ev.kills;
      victimStats[2] = ev.deaths;
      victimStats[3] = ev.suicides;
      broadcastReliable(
        encodePlayerStats15({
          playerIndex: netPlayerIndex,
          stats14: victimStats,
        }),
      );
      if (isAttackerKill) {
        const attacker = world.getPlayer(ev.attackerId as number);
        if (attacker) {
          const attackerStats = new Array<number>(14).fill(0);
          attackerStats[0] = attacker.kills;
          attackerStats[2] = attacker.deaths;
          attackerStats[3] = attacker.suicides;
          broadcastReliable(
            encodePlayerStats15({
              playerIndex: attacker.playerIndex + 1,
              stats14: attackerStats,
            }),
          );
        }
      }
    } else if (ev.type === "vehicle_entered") {
      broadcastReliable(
        encodePlayerActionEvent0a({
          playerIndex: netPlayerIndex,
          actionType: ACTION_EVENT_ENTER_VEHICLE_A,
          targetObjectIndex: ev.vehicleObjectIndex,
          seatOrParam: ev.seatIndex,
        }),
      );
      broadcastReliable(
        encodeUnitVehicleEnterExit09({
          objectIndex: ev.playerObjectIndex,
          isExiting: false,
        }),
      );
      broadcastReliable(
        encodePlayerUnitBind08({
          playerIndex: netPlayerIndex,
          bipedObjectIndex: ev.playerObjectIndex,
          parentObjectIndex: ev.vehicleObjectIndex,
          field4: ev.seatIndex,
        }),
      );
    } else if (ev.type === "vehicle_exited") {
      broadcastReliable(
        encodeUnitVehicleEnterExit09({
          objectIndex: ev.playerObjectIndex,
          isExiting: true,
        }),
      );
      broadcastReliable(
        encodePlayerUnitBind08({
          playerIndex: netPlayerIndex,
          bipedObjectIndex: ev.playerObjectIndex,
          parentObjectIndex: NETWORK_OBJECT_INDEX_NONE,
          field4: 0xffff,
        }),
      );
      const exited = world.getPlayer(ev.playerIndex);
      if (exited) {
        exited.prevPosition = {
          x: ev.exitPosition.x,
          y: ev.exitPosition.y,
          z: ev.exitPosition.z,
        };
        exited.prevUpdateId = exited.updateId;
      }
    } else if (ev.type === "vehicle_flipped") {
      broadcastReliable(
        encodePlayerActionEvent0a({
          playerIndex: netPlayerIndex,
          actionType: ACTION_EVENT_FLIP_VEHICLE,
          targetObjectIndex: ev.vehicleObjectIndex,
          seatOrParam: ev.flipDir,
        }),
      );
    } else if (ev.type === "respawned") {
      const respawned = world.getPlayer(ev.playerIndex);
      broadcastReliable(encodeObjectDelete00(ev.oldObjectIndex));
      broadcastReliable(
        encodeUnitCreate1d({
          objectIndex: ev.newObjectIndex,
          playerIndex: netPlayerIndex,
          position: {
            x: ev.spawnPoint.x,
            y: ev.spawnPoint.y,
            z: ev.spawnPoint.z,
          },
          velocity: { x: 0, y: 0, z: 0 },
          grenades: respawned?.grenadeCounts ?? { frag: 2, plasma: 2 },
        }),
      );
      // Create starting weapons (0x20) BEFORE binding them via 0x08 (FUN_0047a7b0),
      // then activate the primary weapon via 0x1b (FUN_005714b0).
      if (respawned) {
        sendPlayerWeaponCreates((pkt) => broadcastReliable(pkt), respawned);
      }
      const weaponBind = respawned ? buildWeaponBindFields(respawned) : undefined;
      broadcastReliable(
        encodePlayerUnitBind08({
          playerIndex: netPlayerIndex,
          bipedObjectIndex: ev.newObjectIndex,
          weaponObjectIndices: weaponBind?.weaponObjectIndices,
          activeWeaponIndex: weaponBind?.activeWeaponIndex,
        }),
      );
      if (respawned) {
        sendPlayerActiveWeapon1b((pkt) => broadcastReliable(pkt), respawned);
        const respawnSlot = getReadySlots().find((s) => s.index === ev.playerIndex);
        if (respawnSlot) {
          const respawnPeer = peers.get(respawnSlot.peerId);
          respawnPeer?.sendUnreliablePayload(
            encodeLocalPlayerPos23(respawned.localSeq, respawned.updateId, respawned.position),
          );
          respawned.localSeq = (respawned.localSeq + 1) & 0x1f;
        }
      }
    }
  }
}

function sendSnapshotPacket(
  send: (payload: Buffer) => void,
  msgId: number,
  payload: Buffer,
): void {
  const hex = `0x${msgId.toString(16).padStart(2, "0")}`;
  console.log(`[SNAP ->] ${hex} len=${payload.length}`);
  send(payload);
}

function buildWeaponBindFields(p: PlayerWorldState): {
  weaponObjectIndices: [number, number, number, number];
  activeWeaponIndex: number;
} {
  const weaponObjectIndices: [number, number, number, number] = [
    NETWORK_OBJECT_INDEX_NONE,
    NETWORK_OBJECT_INDEX_NONE,
    NETWORK_OBJECT_INDEX_NONE,
    NETWORK_OBJECT_INDEX_NONE,
  ];
  for (let i = 0; i < Math.min(4, p.weapons.length); i++) {
    weaponObjectIndices[i] = p.weapons[i]?.objectIndex ?? NETWORK_OBJECT_INDEX_NONE;
  }
  const activeWeaponIndex = p.weapons[p.weaponIndex] ? p.weaponIndex : 0xffff;
  return { weaponObjectIndices, activeWeaponIndex };
}

function sendPlayerWeaponCreates(send: (payload: Buffer) => void, p: PlayerWorldState): void {
  const netPlayerIndex = p.playerIndex + 1;
  for (const w of p.weapons) {
    sendSnapshotPacket(
      send,
      0x20,
      encodeWeaponCreate20({
        definitionIndex: w.definitionIndex,
        objectIndex: w.objectIndex,
        playerIndex: netPlayerIndex,
        parentObjectIndex: p.objectIndex,
        position: p.position,
        velocity: { x: 0, y: 0, z: 0 },
        roundsLoaded: w.roundsLoaded,
        roundsReserve: w.roundsReserve,
      }),
    );
  }
}

function sendPlayerActiveWeapon1b(send: (payload: Buffer) => void, p: PlayerWorldState): void {
  const active = p.weapons[p.weaponIndex];
  if (active) {
    sendSnapshotPacket(
      send,
      0x1b,
      encodeUnitActiveWeapon1b({
        unitObjectIndex: p.objectIndex,
        weaponObjectIndex: active.objectIndex,
        flag: true,
      }),
    );
  }
}

function sendPlayerSpawnBundle(
  send: (payload: Buffer) => void,
  p: PlayerWorldState,
  maxSteps: number,
  includePlayerAdd07 = true,
): void {
  const netPlayerIndex = p.playerIndex + 1;
  if (includePlayerAdd07 && maxSteps >= 3) {
    sendSnapshotPacket(
      send,
      0x07,
      encodePlayerAdd07({
        machineSlot: p.playerIndex,
        playerDatum: (0xe1000000 + p.playerIndex) >>> 0,
        playerIndex: netPlayerIndex,
        playerInfo: 0,
      }),
    );
  }
  if (maxSteps >= 4) {
    sendSnapshotPacket(send, 0x15, encodePlayerStats15({ playerIndex: netPlayerIndex }));
  }
  if (maxSteps >= 5) {
    sendSnapshotPacket(
      send,
      0x1d,
      encodeUnitCreate1d({
        objectIndex: p.objectIndex,
        playerIndex: netPlayerIndex,
        position: p.position,
        velocity: { x: 0, y: 0, z: 0 },
        grenades: p.grenadeCounts,
      }),
    );
  }
  if (maxSteps >= 6) {
    // Create starting weapons (0x20) BEFORE binding them via 0x08 (FUN_0047a7b0),
    // then activate the primary weapon via 0x1b (FUN_005714b0).
    sendPlayerWeaponCreates(send, p);
    const weaponBind = buildWeaponBindFields(p);
    sendSnapshotPacket(
      send,
      0x08,
      encodePlayerUnitBind08({
        playerIndex: netPlayerIndex,
        bipedObjectIndex: p.objectIndex,
        weaponObjectIndices: weaponBind.weaponObjectIndices,
        activeWeaponIndex: weaponBind.activeWeaponIndex,
      }),
    );
    sendPlayerActiveWeapon1b(send, p);
  }
}

function handleBitstreamGamePayload(peer: Gt2PeerSession, payload: Buffer): void {
  const hdr = parseBitstreamHeader(payload);
  if (!hdr) {
    logVerbose("<-", peer.id, payload.length, "CH1", "parse_error=invalid_bitstream_header");
    return;
  }
  logVerbose(
    "<-",
    peer.id,
    payload.length,
    "CH1",
    `message_type=0x${hdr.messageType.toString(16).padStart(2, "0")} flag=${hdr.headerFlag}`,
  );
  const slot = findSlotByPeer(peer.id);
  if (!slot || (slot.flags & SLOT_FLAG_READY) === 0) {
    return;
  }

  if (hdr.messageType === MSG_CLIENT_INPUT) {
    if (world.matchState !== 0) {
      return;
    }
    const input = decodeClientInput0dFromReader(hdr.headerFlag, hdr.reader);
    if (cli.verbose) {
      const thr = input.digitalThrottle
        ? `${input.digitalThrottle.forward ? "W" : ""}${input.digitalThrottle.back ? "S" : ""}${input.digitalThrottle.left ? "A" : ""}${input.digitalThrottle.right ? "D" : ""}` || "-"
        : "n/a";
      console.log(
        `[0x0d <-] ${peer.id} slot=${slot.index} updateId=${input.updateId} flags=0x${(input.controlFlags ?? 0).toString(16)} yaw=${input.yaw?.toFixed(2) ?? "n/a"} pitch=${input.pitch?.toFixed(2) ?? "n/a"} thr=${thr}`,
      );
    }
    world.applyInput(slot.index, input);
    const playerState = world.getPlayer(slot.index);
    const self = playerState && !playerState.dead ? world.stepPlayer(slot.index) : playerState;
    flushWorldEvents();
    if (self && cli.snapshotSteps >= 7) {
      const pos23 = world.consumeLocalPos23Update(slot.index);
      if (pos23) {
        if (cli.verbose) {
          const thr =
            `${self.digitalThrottle.forward ? "W" : ""}${self.digitalThrottle.back ? "S" : ""}${self.digitalThrottle.left ? "A" : ""}${self.digitalThrottle.right ? "D" : ""}` ||
            "-";
          console.log(
            `[0x23 ->] ${peer.id} slot=${slot.index} localSeq=${pos23.localSeq} updateId=${pos23.updateId} pos=(${pos23.position.x.toFixed(3)},${pos23.position.y.toFixed(3)},${pos23.position.z.toFixed(3)}) thr=${thr}`,
          );
        }
        peer.sendUnreliablePayload(
          encodeLocalPlayerPos23(pos23.localSeq, pos23.updateId, pos23.position),
        );
      }
    }
    return;
  }

  if (hdr.messageType === MSG_PLAYER_TEAM_CHANGE && hdr.headerFlag === 0) {
    const req = decodePlayerTeamChange1a(payload);
    if (req && req.playerIndex === slot.index) {
      const ok = world.switchPlayerTeam(slot.index, req.team);
      if (ok && slot.player) {
        slot.player.team = req.team;
      }
      flushWorldEvents();
    }
    return;
  }

  if (hdr.messageType === MSG_HUD_CHAT && hdr.headerFlag === 0) {
    const chat = decodeChat0fFromReader(hdr.reader);
    const senderName = slot.player?.name ?? `Player${slot.index + 1}`;
    const senderTeam = slot.player?.team ?? 0;
    console.log(`[chat] ${senderName}: ${chat.message}`);
    const out = encodeChat0f(chat.channel, slot.index, chat.message);
    if (chat.channel === 1) {
      broadcastReliable(out, (s) => (s.player?.team ?? 0) === senderTeam);
    } else {
      broadcastReliable(out);
    }
  }
}

function handleChannel0GamePayload(peer: Gt2PeerSession, payload: Buffer): void {
  const frame = decodeChannel0Frame(payload);
  if (!frame) {
    logVerbose("<-", peer.id, payload.length, "CH0", "parse_error=invalid_channel0_frame");
    return;
  }
  logVerbose(
    "<-",
    peer.id,
    payload.length,
    "CH0",
    `packet_type=0x${frame.packetType.toString(16).padStart(2, "0")}`,
  );

  if (frame.packetType === CH0_PKT_CLIENT_PING) {
    const ping = parseClientPing01(frame.payload);
    if (!ping) {
      logVerbose("<-", peer.id, payload.length, "CH0", "parse_error=invalid_client_ping_01");
      return;
    }
    const serverTime = Math.floor(performance.now()) >>> 0;
    const pong = encodeServerPong03(ping.clientTime, serverTime);
    if (cli.verbose) {
      console.log(
        `[CH0 ->] ${peer.id} 0x03 pong clientTime=${ping.clientTime} serverTime=${serverTime} len=${pong.length}`,
      );
    }
    peer.sendUnreliablePayload(pong);
    return;
  }

  if (frame.packetType === CH0_PKT_JOIN_REQUEST) {
    const req = parseJoinGameRequest0e(frame.payload);
    if (!req) {
      logVerbose("<-", peer.id, payload.length, "CH0", "parse_error=invalid_join_request_0e");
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
      logVerbose("<-", peer.id, payload.length, "CH0", "parse_error=invalid_client_loaded_1a");
      return;
    }
    const slot = findSlotByPeer(peer.id);
    if (!slot) {
      return;
    }
    slot.flags |= SLOT_FLAG_READY;
    serverState = 1;
    const playerName = slot.player?.name ?? `Player${slot.index + 1}`;
    const playerTeam = slot.player?.team ?? 0;
    console.log(
      `[ready] player=${playerName} slot=${slot.index} sending initial world snapshot (steps=${cli.snapshotSteps})`,
    );

    // 1. Send MOTD (0x36)
    if (cli.snapshotSteps >= 1) {
      sendSnapshotPacket(
        (pkt) => peer.sendReliablePayload(pkt),
        0x36,
        encodeMotd36(MOTD_TEXT),
      );
    }

    // 2. Send existing spawned vehicles (0x1e) to the joining client
    for (const veh of world.getAllVehicles()) {
      sendSnapshotPacket(
        (pkt) => peer.sendReliablePayload(pkt),
        0x1e,
        encodeVehicleCreate1e({
          definitionIndex: veh.def.datum,
          objectIndex: veh.objectIndex,
          playerIndex: 0,
          parentObjectIndex: NETWORK_OBJECT_INDEX_NONE,
          forward: veh.forward,
          up: veh.up,
          angularVelocity: veh.angularVelocity,
          position: veh.position,
          velocity: veh.velocity,
        }),
      );
    }

    // 2b. Send existing active map equipment (0x1f) and weapons (0x20)
    for (const sp of world.equipmentSpawners) {
      if (!sp.active || !sp.activePermutation) continue;
      const facing = {
        x: Math.cos(sp.spawn.facing),
        y: Math.sin(sp.spawn.facing),
        z: 0,
      };
      if (sp.activePermutation.itemClass === "eqip") {
        sendSnapshotPacket(
          (pkt) => peer.sendReliablePayload(pkt),
          0x1f,
          encodeItemCreate1f({
            definitionIndex: sp.activePermutation.itemDatum,
            objectIndex: sp.objectIndex,
            playerIndex: 0,
            parentObjectIndex: NETWORK_OBJECT_INDEX_NONE,
            facing,
            position: sp.spawn.position,
          }),
        );
      } else if (sp.activePermutation.itemClass === "weap") {
        sendSnapshotPacket(
          (pkt) => peer.sendReliablePayload(pkt),
          0x20,
          encodeWeaponCreate20({
            definitionIndex: sp.activePermutation.itemDatum,
            objectIndex: sp.objectIndex,
            playerIndex: 0,
            parentObjectIndex: NETWORK_OBJECT_INDEX_NONE,
            facing,
            position: sp.spawn.position,
            roundsLoaded: sp.activeWeaponAmmoLoaded,
            roundsReserve: sp.activeWeaponAmmoReserve,
          }),
        );
      }
    }

    // 3. Send existing active players (0x07, 0x15, 0x1d, 0x08) to the joining client
    for (const existing of world.getAllPlayers()) {
      sendPlayerSpawnBundle(
        (pkt) => peer.sendReliablePayload(pkt),
        existing,
        cli.snapshotSteps,
      );
    }

    // 3. Send Slayer scoreboard (0x10)
    if (cli.snapshotSteps >= 2) {
      const { scoresA, scoresB } = world.getSlayerScores();
      sendSnapshotPacket(
        (pkt) => peer.sendReliablePayload(pkt),
        0x10,
        encodeSlayerScoreboard10(scoresA, scoresB),
      );
    }

    // 4. Allocate 9-bit object_index & spawn position.
    // Send 0x07 to the joining client too so PTR_DAT_00622b18+0x28[netPlayerIndex]
    // is populated before 0x15 / 0x1d / 0x08 run.
    const spawned = world.spawnPlayer(slot.index, playerName, playerTeam);
    sendPlayerSpawnBundle(
      (pkt) => broadcastReliable(pkt),
      spawned,
      cli.snapshotSteps,
      true,
    );
    // Send initial reliable 0x26 baseline so FUN_004dd160 / FUN_00476070 advances DAT_00692ea0.
    if (cli.snapshotSteps >= 7) {
      actionTickCounts.set(spawned.playerIndex, 1);
      peer.sendReliablePayload(
        encodeRemotePlayerActionUpdate26(0, 0, 0, {
          updateTickCount: 1,
          controlFlags: spawned.controlFlags,
          aimNormal: world.aimNormal(spawned),
          digitalThrottle: spawned.digitalThrottle,
          weaponIndex: spawned.weaponIndex,
          grenadeIndex: spawned.grenadeIndex,
        }),
      );
      actionTickCounts.set(spawned.playerIndex, 2);
    }
  }
}

function getOrCreatePeer(peerId: string, address: string, rport: number): Gt2PeerSession {
  let peer = peers.get(peerId);
  if (!peer) {
    peer = new Gt2PeerSession(peerId, {
      verbose: cli.verbose,
      send(data) {
        logVerbose("->", peerId, data.length, "GT2");
        socket.send(data, rport, address);
      },
      onStateChange(id, prev, next) {
        console.log(`[GT2] ${id}: ${prev} -> ${next}`);
        if (next === "connected") {
          const challenge = generateJoinChallenge();
          pendingChallenges.set(id, challenge);
          const session = peers.get(id);
          if (session) {
            console.log(
              `[CH0 ->] 0x04 challenge=${challenge.toString("ascii")} map=${serverInfo.mapname}`,
            );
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
            const removed = world.removePlayer(slot.index);
            slots[slot.index] = null;
            updateNumPlayers();
            if (removed) {
              broadcastReliable(encodeObjectDelete00(removed.objectIndex));
            }
          }
          peers.delete(id);
        }
      },
      onGamePayload(id, payload, _reliable) {
        const session = peers.get(id);
        if (!session || payload.length < 2) {
          return;
        }
        // Route by outer_mode (bit 11 = bit 3 of byte 1), not reliability:
        // 0 = Channel 0 nibble-shifted frame, 1 = Channel 1/2 bitstream frame.
        const outerMode = (payload[1] & 0x08) !== 0 ? 1 : 0;
        if (outerMode === 0) {
          handleChannel0GamePayload(session, payload);
        } else {
          handleBitstreamGamePayload(session, payload);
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
    logVerbose("<-", peerId, msg.length, "UNKNOWN", "gcd_auth");
    return;
  }

  // 2. Legacy GameSpy QR1: leading '\' (0x5C)
  if (msg[0] === QR1_MAGIC) {
    const queryText = msg.toString("ascii").replace(/\0+$/, "");
    logVerbose("<-", peerId, msg.length, "QR1", `query=${JSON.stringify(queryText)}`);
    const connectedPlayers = slots
      .filter(
        (s): s is ClientSlot => s !== null && (s.flags & SLOT_FLAG_CONNECTED) !== 0,
      )
      .map((s) => ({
        name: s.player?.name ?? `Player${s.index + 1}`,
        score: world.getPlayer(s.index)?.kills ?? 0,
        ping: 0,
        team: s.player?.team ?? 0,
      }));
    const reply = handleQr1Packet(msg, serverInfo, connectedPlayers);
    if (reply) {
      logVerbose("->", peerId, reply.length, "QR1", `reply=${JSON.stringify(reply.toString("ascii"))}`);
      socket.send(reply, rinfo.port, rinfo.address);
    }
    return;
  }

  // 3. GameSpy QR2: len >= 7 && 0xFE 0xFD
  if (msg.length >= 7 && msg[0] === QR2_MAGIC_0 && msg[1] === QR2_MAGIC_1) {
    logVerbose("<-", peerId, msg.length, "QR2", `type=0x${msg[2].toString(16).padStart(2, "0")}`);
    const reply = handleQr2Packet(msg, serverInfo);
    if (reply) {
      logVerbose("->", peerId, reply.length, "QR2", `type=0x${reply[0].toString(16).padStart(2, "0")}`);
      socket.send(reply, rinfo.port, rinfo.address);
    }
    return;
  }

  // 4. GT2 Control / Escape: len >= 3 && 0xFE 0xFE
  if (msg.length >= 3 && msg[0] === GT2_MAGIC_0 && msg[1] === GT2_MAGIC_1) {
    // Escaped encrypted game payload: 0xFE 0xFE 0xFE 0xFE ...
    if (msg.length >= 4 && msg[2] === GT2_MAGIC_0 && msg[3] === GT2_MAGIC_1) {
      logVerbose("<-", peerId, msg.length, "GT2", "escaped_encrypted");
      const peer = peers.get(peerId);
      if (peer) {
        peer.handleEncryptedDatagram(msg.subarray(2));
      }
      return;
    }

    // 0x68 ('h') unconnected/ignore
    if (msg[2] === GT2_CTRL_CLOSE && !peers.has(peerId)) {
      logVerbose("<-", peerId, msg.length, "GT2", "unconnected_close");
      return;
    }

    const peer =
      msg[2] === GT2_MSG_CLIENT_CHALLENGE
        ? getOrCreatePeer(peerId, rinfo.address, rinfo.port)
        : peers.get(peerId);

    if (peer) {
      peer.handleControlOrHandshake(msg);
    } else {
      logVerbose("<-", peerId, msg.length, "GT2", `unknown_peer msg_type=0x${msg[2].toString(16).padStart(2, "0")}`);
    }
    return;
  }

  // 5. All other datagrams from connected peers: encrypted game payload
  const peer = peers.get(peerId);
  if (peer) {
    peer.handleEncryptedDatagram(msg);
  } else {
    logVerbose("<-", peerId, msg.length, "UNKNOWN");
  }
});

socket.on("error", (err) => {
  console.error(`[UDP] Socket error:`, err);
});

socket.on("listening", () => {
  const addr = socket.address();
  console.log(
    `[SERVER] Halo CE Phase 3 server listening on ${addr.address}:${addr.port} map=${serverInfo.mapname} checksum=0x${mapChecksum.toString(16).toUpperCase().padStart(8, "0")}`,
  );
});

const simTimer = setInterval(() => {
  const ready = getReadySlots();
  if (ready.length === 0) {
    return;
  }
  world.stepRespawns();
  world.stepVehicles();
  world.stepProjectiles();
  world.stepEquipmentSpawners();
  world.stepGametypeWorld();
  flushWorldEvents();
  const allPlayers = world.getAllPlayers();

  for (const slot of ready) {
    const peer = peers.get(slot.peerId);
    const self = world.getPlayer(slot.index);
    if (!peer || !self) {
      continue;
    }

    // Emit 30 Hz unreliable 0x26 to keep DAT_00692ea0 advancing in haloce.exe.
    if (cli.snapshotSteps >= 7) {
      const slotTick = actionTickCounts.get(slot.index) ?? 1;
      peer.sendUnreliablePayload(
        encodeRemotePlayerActionUpdate26(actionUpdate26Seq, 0, 0, {
          updateTickCount: slotTick,
          controlFlags: self.controlFlags,
          aimNormal: world.aimNormal(self),
          digitalThrottle: self.digitalThrottle,
          weaponIndex: self.weaponIndex,
          grenadeIndex: self.grenadeIndex,
        }),
      );
      actionTickCounts.set(slot.index, (slotTick + 1) & 0x1f);
    }

    for (const other of allPlayers) {
      if (other.playerIndex === self.playerIndex) {
        continue;
      }
      peer.sendUnreliablePayload(
        encodeRemotePlayerState29({
          playerIndex: other.playerIndex + 1,
          updateId: other.updateId,
          baselineId: other.baselineId,
          remoteSeq: other.remoteSeq,
          updateTickCount: other.updateTickCount,
          controlFlags: other.controlFlags,
          aimNormal: world.aimNormal(other),
          digitalThrottle: other.digitalThrottle,
          weaponIndex: other.weaponIndex,
          grenadeIndex: other.grenadeIndex,
          position: other.position,
        }),
      );
    }
  }
  simTickCount += 1;
  actionUpdate26Seq = (actionUpdate26Seq + 1) & 0x3f;

  const allVehicles = world.getAllVehicles();
  const sendLocalVehicle = simTickCount % LOCAL_PLAYER_VEHICLE_UPDATE_RATE === 0;
  const sendRemoteVehicle = simTickCount % REMOTE_PLAYER_VEHICLE_UPDATE_RATE === 0;
  const sendIncrementalVehicle = simTickCount % VEHICLE_INCREMENTAL_RATE === 0;

  if (sendLocalVehicle || sendRemoteVehicle) {
    for (const veh of allVehicles) {
      const driverId = veh.occupants[0] ?? null;
      if (driverId === null) {
        continue;
      }
      const driver = world.getPlayer(driverId);
      if (!driver || driver.dead) {
        continue;
      }

      if (sendLocalVehicle) {
        const driverSlot = ready.find((s) => s.index === driver.playerIndex);
        if (driverSlot) {
          const driverPeer = peers.get(driverSlot.peerId);
          driverPeer?.sendUnreliablePayload(
            encodeLocalPlayerVehicleUpdate24({
              localSeq: driver.localSeq,
              updateId: driver.prevUpdateId,
              objectIndex: veh.objectIndex,
              position: veh.position,
              velocity: veh.velocity,
              angularVelocity: veh.angularVelocity,
              forward: veh.forward,
              up: veh.up,
            }),
          );
          driver.localSeq = (driver.localSeq + 1) & 0x1f;
        }
      }

      if (sendRemoteVehicle) {
        const pkt28 = encodeRemotePlayerVehiclePos28({
          playerIndex: driver.playerIndex + 1,
          updateId: driver.updateId,
          remoteSeq: driver.remoteSeq,
          objectIndex: veh.objectIndex,
          position: veh.position,
          velocity: veh.velocity,
          angularVelocity: veh.angularVelocity,
          forward: veh.forward,
          up: veh.up,
        });
        const pkt2a = encodeRemotePlayerVehicleState2a({
          playerIndex: driver.playerIndex + 1,
          updateId: driver.updateId,
          baselineId: driver.baselineId,
          remoteSeq: driver.remoteSeq,
          updateTickCount: driver.updateTickCount,
          controlFlags: driver.controlFlags,
          aimNormal: world.aimNormal(driver),
          digitalThrottle: driver.digitalThrottle,
          weaponIndex: driver.weaponIndex,
          grenadeIndex: driver.grenadeIndex,
          objectIndex: veh.objectIndex,
          position: veh.position,
          velocity: veh.velocity,
          angularVelocity: veh.angularVelocity,
          forward: veh.forward,
          up: veh.up,
        });
        for (const observer of ready) {
          if (observer.index === driver.playerIndex) {
            continue;
          }
          const observerPeer = peers.get(observer.peerId);
          observerPeer?.sendUnreliablePayload(pkt28);
          observerPeer?.sendUnreliablePayload(pkt2a);
        }
      }
    }
  }

  if (sendIncrementalVehicle) {
    for (const veh of allVehicles) {
      const unoccupied = veh.occupants.every((occ) => occ === null);
      if (!unoccupied) {
        continue;
      }
      const speed = Math.hypot(veh.velocity.x, veh.velocity.y, veh.velocity.z);
      const flipping = (veh.flags & VEHICLE_FLAG_FLIPPING) !== 0;
      if (speed <= 0.15 && !flipping) {
        continue;
      }
      const pkt05 = encodeVehicleUpdate05({
        objectIndex: veh.objectIndex,
        time: simTickCount,
        flag: flipping,
        position: veh.position,
        velocity: veh.velocity,
        angularVelocity: veh.angularVelocity,
        forward: veh.forward,
        up: veh.up,
      });
      if (cli.verbose) {
        console.log(
          `[tx] 0x05 vehicleUpdate obj=${veh.objectIndex} len=${pkt05.length} hex=${pkt05.toString("hex")}`,
        );
      }
      for (const observer of ready) {
        const observerPeer = peers.get(observer.peerId);
        observerPeer?.sendUnreliablePayload(pkt05);
      }
    }
  }
}, TICK_INTERVAL_MS);
simTimer.unref?.();

socket.bind(cli.port);

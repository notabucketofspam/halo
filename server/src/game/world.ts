/**
 * World state manager: object index allocation, spawn positions, per-player
 * movement integration from `0x0d` inputs, and 30 Hz state-update packet builders.
 */

import {
  CONTROL_FLAG_CROUCH,
  CONTROL_FLAG_EXCHANGE_WEAPON,
  CONTROL_FLAG_GRENADE,
  CONTROL_FLAG_JUMP,
  CONTROL_FLAG_MELEE,
  CONTROL_FLAG_PRIMARY_TRIGGER,
  CONTROL_FLAG_RELOAD,
  CONTROL_FLAG_SECONDARY_TRIGGER,
  type DigitalThrottle,
  type Vec3,
} from "../net/codecs.js";
import {
  DEFAULT_BIPED_PHYSICS_CONFIG,
  DEFAULT_COMBAT_CONFIG,
  NETGAME_FLAG_CTF_FLAG,
  NETGAME_FLAG_KING_HILL,
  NETGAME_FLAG_ODDBALL,
  NETGAME_FLAG_RACE_TRACK,
  NETGAME_FLAG_TELEPORT_FROM,
  NETGAME_FLAG_TELEPORT_TO,
  SURFACE_FLAG_CLIMBABLE,
  type BipedPhysicsConfig,
  type DamageEffectDef,
  type DynamicCapsuleObstacle,
  type EquipmentKind,
  type FloorSample,
  type GametypeFlag,
  type ItemPermutationDef,
  type MapCombatConfig,
  type MapEquipmentData,
  type MapSpawnPoint,
  type MapVehicleData,
  type NetgameEquipmentSpawn,
  type PillHit,
  type ProjectileDef,
  type SbspFloorSampler,
  type TeleporterFlag,
  type VehicleDef,
  type VehicleSpawn,
  type WeaponDef,
} from "./bsp.js";
import type { DecodedClientInput0d } from "./messages.js";

// Exact `matg` player_information (`globals\globals`, reflexive +0x170 -> +0x174)
// values from `maps/bloodgulch.map` consumed by `haloce.exe` `FUN_00560490`:
export const RUN_FORWARD_SPEED = 2.25; // puVar16[0x0d]
export const RUN_BACKWARD_SPEED = 2.0; // puVar16[0x0e]
export const RUN_SIDEWAYS_SPEED = 2.0; // puVar16[0x0f]
export const RUN_ACCEL_PER_SEC = 0.32; // puVar16[0x10]
export const SNEAK_FORWARD_SPEED = 0.9; // puVar16[0x11]
export const SNEAK_BACKWARD_SPEED = 0.65; // puVar16[0x12]
export const SNEAK_SIDEWAYS_SPEED = 0.6; // puVar16[0x13]
export const SNEAK_ACCEL_PER_SEC = 0.16; // puVar16[0x14]
export const AIRBORNE_ACCEL_PER_SEC = 0.035; // puVar16[0x15]

export const TICK_DT = Math.fround(1 / 30); // 0.033333335f (haloceded.exe FUN_0050eff0)
export const WALK_SPEED_PER_TICK = Math.fround(RUN_FORWARD_SPEED * TICK_DT); // ~0.075 world units/tick
export const BACK_STRAFE_MULT = Math.fround(RUN_BACKWARD_SPEED / RUN_FORWARD_SPEED); // 2.0 / 2.25
export const CROUCH_SPEED_MULT = Math.fround(SNEAK_FORWARD_SPEED / RUN_FORWARD_SPEED); // 0.4
export const GROUND_ACCEL_PER_TICK = Math.fround(RUN_ACCEL_PER_SEC * TICK_DT); // 0.32 * TICK_DT
export const SNEAK_ACCEL_PER_TICK = Math.fround(SNEAK_ACCEL_PER_SEC * TICK_DT); // 0.16 * TICK_DT
export const AIR_ACCEL_PER_TICK = Math.fround(AIRBORNE_ACCEL_PER_SEC * TICK_DT); // 0.035 * TICK_DT

// `characters\cyborg_mp\cyborg_mp` biped tag (`maps/bloodgulch.map`, index 147):
export const CROUCH_TRANSITION_PER_TICK = Math.fround(1 / 6); // bipd+0x4cc = 0x3e2aaaab (0.16666667f)
export const STANDING_HEIGHT = Math.fround(0.7); // bipd+0x424 = 0x3f333333 (0.7f)
export const CROUCH_HEIGHT = Math.fround(0.5); // bipd+0x428 = 0x3f000000 (0.5f)
export const MAX_WALKABLE_NORMAL_Z = Math.fround(0.70710677); // bipd+0x4d0 = 0x3f3504f3 (cos 45 deg)
export const SLOPE_DOWN_START = Math.fround(-0.34202012); // bipd+0x4d4 = 0xbeaf1d43 (-sin 20 deg)
export const SLOPE_DOWN_MAX = Math.fround(-0.70710677); // bipd+0x4d8 = 0xbf3504f3 (-sin 45 deg)
export const SLOPE_DOWN_SCALE = Math.fround(1.25); // bipd+0x364 = 0x3fa00000 (downhill max speed scale)
export const SLOPE_UP_START = Math.fround(0.34202012); // bipd+0x4dc = 0x3eaf1d43 (+sin 20 deg)
export const SLOPE_UP_MAX = Math.fround(0.70710677); // bipd+0x4e0 = 0x3f3504f3 (+sin 45 deg)
export const SLOPE_UP_SCALE = Math.fround(0.65); // bipd+0x370 = 0x3f266666 (uphill min speed scale)
export const JUMP_VELOCITY_PER_TICK = Math.fround(0.07); // bipd+0x3b4 (FUN_00510d10 / FUN_005621b0)
export const JUMP_COOLDOWN_TICKS = 5; // FUN_00510cb0 / FUN_00562150 requires jumpTimer > 5 (6-tick cooldown)
export const SOFT_LANDING_VELOCITY = Math.fround(1.5 * TICK_DT); // 0.05 wu/tick; bipd+0x3dc = 0x3fc00000
export const HARD_LANDING_VELOCITY = Math.fround(5.0 * TICK_DT); // 0.16666667 wu/tick; bipd+0x3e0 = 0x40a00000
export const MAX_FALL_VELOCITY = Math.fround(8.0 * TICK_DT); // 0.26666667 wu/tick; bipd+0x3e4 = 0x41000000
export const SOFT_LANDING_MAX_DURATION_TICKS = Math.fround(Math.fround(0.6) * 30.0); // 18.0 ticks; bipd+0x3d4 = 0x3f19999a
export const HARD_LANDING_MAX_DURATION_TICKS = Math.fround(1.0 * 30.0); // 30.0 ticks; bipd+0x3d8 = 0x3f800000
export const STANDING_CAMERA_HEIGHT = Math.fround(0.62); // bipd+0x400 = 0x3f1eb852
export const CROUCHING_CAMERA_HEIGHT = Math.fround(0.35); // bipd+0x404 = 0x3eb33333
export const GRAVITY_PER_TICK_SQ = Math.fround(0.0035651792); // haloceded.exe _DAT_005ad5bc / haloce.exe DAT_00637be4 (0x3b69a5c8)
export const GROUND_STICK_BIAS = Math.fround(0.0078125); // haloceded.exe DAT_0056b088 (1/128)
export const TICK_INTERVAL_MS = 33; // ~30 Hz
export const LOCAL_POS_UPDATE_INTERVAL_TICKS = 15; // 500 ms = 2 Hz (verified in halo_move.pcap)
export const SHIELD_SYNC_INTERVAL_TICKS = 5; // 6 Hz while shields recharge

export const MELEE_REACH = Math.fround(0.8);
export const MELEE_COOLDOWN_TICKS = 20;
export const BACK_SMACK_COS_THRESHOLD = 0.0; // haloceded.exe FUN_0051dc10 (dot > 0.0f)
export const GRENADE_MAX_COUNT = 4;
export const GRENADE_THROW_SPEED = Math.fround(10.0 / 30.0); // bipd+0x2c0 (10.0f wu/s) * 1/30 = 0.33333334f wu/tick
export const GRENADE_BOUNCE_RESTITUTION = Math.fround(0.5);
export const HEADSHOT_OFFSET_FROM_TOP = Math.fround(0.22);
export const MAX_PROJECTILE_AGE_TICKS = 150;

export const CONTROL_FLAG_ACTION = 0x0040;
export const VEHICLE_FLAG_FLIPPING = 0x0010;
export const VEHICLE_TYPE_TANK = 0;
export const VEHICLE_TYPE_JEEP = 1;
export const VEHICLE_TYPE_GHOST = 4;
export const VEHICLE_TYPE_BANSHEE = 5;
export const VEHICLE_INTERACT_RADIUS = Math.fround(1.5);
export const VEHICLE_FLIP_MAX_TICKS = 30;
export const VEHICLE_FLIP_UPRIGHT_Z = Math.fround(0.9);
export const VEHICLE_SPLATTER_NO_DMG_VEH_SPEED = Math.fround(2.0 / 30.0); // 0.06666667f (FUN_004f24b0)
export const VEHICLE_SPLATTER_NO_DMG_REL_SPEED_SQ = Math.fround((1.0 / 30.0) * (1.0 / 30.0)); // 0.0011111111f (FUN_004f24b0)
export const VEHICLE_SPLATTER_COOLDOWN_TICKS = 90; // 3.0s same-vehicle anti-splatter cooldown
export const VEHICLE_CONTACT_TIMER_TICKS = 60;
export const DAMAGE_IMPULSE_LIFT_Z = Math.fround(0.45); // 0x3ee66666 (FUN_004dc790)
export const DAMAGE_IMPULSE_MIN_ACCEL = Math.fround(0.0001);
export const VEHICLE_COLLISION_DAMAGE = Math.fround(1000.0);
export const VEHICLE_FALL_TERM_VEL = Math.fround(0.3430028);
export const VEHICLE_DISTANCE_DAMAGE = Math.fround(105.0);
export const VEHICLE_HIT_ENV_DV_THRESHOLD = Math.fround(0.02); // 0x3ca3d70a (FUN_00526e80)
export const VEHICLE_HIT_ENV_DV_SCALE = Math.fround(45.454544); // 0x4235d174 = 1 / 0.022f
export const VEHICLE_HIT_ENV_DATUM = 0xe8d3075d; // globals\vehicle_hit_environment (fd+0x48)

/** Verified `haloceded.exe` vehicle sync cadence defaults (ticks at 30 Hz, spec §4). */
export const LOCAL_PLAYER_VEHICLE_UPDATE_RATE = 15; // 2.0 Hz / 0.5 s
export const REMOTE_PLAYER_VEHICLE_UPDATE_RATE = 15; // 2.0 Hz / 0.5 s
export const VEHICLE_INCREMENTAL_RATE = 4; // 7.5 Hz / 0.133 s

// Phase 10A: Pickups, powerups, speed multipliers & gametype rules
export const EQUIPMENT_PICKUP_RADIUS = Math.fround(0.6);
export const OVERSHIELD_MAX_VITALITY = Math.fround(3.0); // 225.0 raw shields
export const OVERSHIELD_CHARGE_TICKS = 60; // 2.0s charge-up immunity window (FUN_004d9fb0)
export const OVERSHIELD_CHARGE_PER_TICK = Math.fround(1.0 / 30.0); // +1/30 per tick from 1.0 -> 3.0
export const OVERSHIELD_DECAY_PER_TICK = Math.fround(1.0 / 1350.0); // 0.00074074074f (2700 ticks = 90s from 3.0 -> 1.0)
export const ACTIVE_CAMO_DURATION_TICKS = 1350; // 45s at 30 Hz (bloodgulch.map eqip+0x30c)
export const ACTIVE_CAMO_RECOVERY_PER_TICK = Math.fround(1.0 / 120.0); // 0.008333334f (120 ticks = 4.0s)
export const ACTIVE_CAMO_BROKEN_TICKS = 30; // legacy reference constant
export const ODDBALL_SCORE_INTERVAL_TICKS = 150; // 5.0s at 30 Hz (`FUN_0046f010`)
export const ODDBALL_DROP_RESET_TICKS = 1200; // 40.0s at 30 Hz (`FUN_00466b70`)
export const CTF_FLAG_PICKUP_RADIUS = Math.fround(0.8);
export const CTF_FLAG_CAPTURE_RADIUS = Math.fround(1.0); // 1.0 wu 3D sphere (`FUN_004630b0`)
export const CTF_FLAG_AUTO_RESET_TICKS = 511; // 0x1fe < (game_time - drop_tick) (`FUN_00463310`)
export const KOTH_HILL_RADIUS = Math.fround(3.5);
export const KOTH_SCORE_INTERVAL_TICKS = 150; // 5.0s at 30 Hz (`FUN_00465100`)
export const KOTH_SCORE_TICKS_PER_SECOND = 30;
export const KOTH_MOVING_HILL_INTERVAL_TICKS = 1800; // 0x708 = 60.0s (`0x004654e0`)
export const KOTH_CONTESTED_STATE = 4;
export const RACE_MAX_CHECKPOINTS = 32; // `DAT_005bdfa0`
export const RACE_VEHICLE_TRIGGER_RADIUS = Math.fround(2.5); // `0x40200000`
export const RACE_FOOT_TRIGGER_RADIUS_H = Math.fround(1.5); // `0x3fc00000`
export const RACE_FOOT_TRIGGER_RADIUS_Z = Math.fround(0.6); // `0x3f19999a`

// Phase 11B: universal_variant.flags (9 wire bits, HALO_CE_GAMEPLAY_SPEC.md §5.3)
export const UNIVERSAL_FLAG_OTHER_PLAYERS_ON_RADAR = 0x001;
export const UNIVERSAL_FLAG_FRIENDS_INDICATE = 0x002;
export const UNIVERSAL_FLAG_INFINITE_GRENADES = 0x004;
export const UNIVERSAL_FLAG_NO_SHIELDS = 0x008;
export const UNIVERSAL_FLAG_INVISIBLE_PLAYERS = 0x010;
export const UNIVERSAL_FLAG_STARTING_EQUIPMENT_GENERIC = 0x020;
export const UNIVERSAL_FLAG_ONLY_FRIENDS_ON_RADAR = 0x040;
export const UNIVERSAL_FLAG_GAME_CLASSIC = 0x080;
export const UNIVERSAL_FLAG_DEFAULT_BIT8 = 0x100;

// Phase 11B: Respawn, GC, Vehicle Reset, Multikill, Assist, TK Ban, Match Lifecycle
export const RESPAWN_MIN_TICKS = 90; // 3.0s (`FUN_0045bba0`)
export const RESPAWN_MAX_TICKS = 9000; // 300.0s (`FUN_0045bba0`)
export const DESPAWN_GC_TICKS = 900; // 30.0s (`FUN_0045ada0`)
export const VEHICLE_RESET_DISTANCE = Math.fround(1.5); // 1.5 wu (`FUN_00522e40`)
export const DEFAULT_VEHICLE_RESPAWN_TICKS = 1800; // 60.0s (`DAT_005f54e0`)
export const MULTIKILL_WINDOW_TICKS = 120; // 4.0s (`FUN_0046a4b0`)
export const ASSIST_WINDOW_TICKS = 180; // 6.0s (`FUN_0046a4b0`)
export const ASSIST_DAMAGE_RATIO = Math.fround(0.4); // > 40% of top attacker
export const DEFAULT_SV_TK_BAN = 4; // `DAT_0059a428`
export const DEFAULT_SV_TK_GRACE_TICKS = 90; // 3.0s (`DAT_005aa504`)
export const MATCH_STATE_ACTIVE = 0;
export const MATCH_STATE_GAME_OVER = 1; // 210 ticks (7.0s)
export const MATCH_STATE_PGCR = 2; // 150 ticks (5.0s)
export const MATCH_STATE_POST_PGCR = 3;
export const MATCH_GAME_OVER_TICKS = 210;
export const MATCH_PGCR_TICKS = 150;

export type GametypeMode = "slayer" | "ctf" | "oddball" | "koth" | "race";
export type OddballSpeedMode = "slow" | "normal" | "fast";

/** Complete `game_variant` config (`0x005f5478`, HALO_CE_GAMEPLAY_SPEC.md §5.3). */
export interface GameVariantConfig {
  name?: string;
  gameEngineType: 1 | 2 | 3 | 4 | 5; // 1=CTF, 2=Slayer, 3=Oddball, 4=King, 5=Race
  teams: boolean;
  flags: number; // 9-bit universal_variant.flags bitmask (0x103 default)
  goalRadar?: number;
  oddManOut?: boolean;
  respawnTimeGrowth: number;
  respawnTime: number;
  suicidePenalty: number;
  lives: number;
  maximumHealth: number;
  scoreToWin: number;
  weaponSet?: number;
  redVehicleSet?: number;
  blueVehicleSet?: number;
  vehicleRespawnTime: number;
  friendlyFire: 0 | 1 | 2 | 3; // 0=off, 1=on, 2=shields_only, 3=explosives_only
  friendlyFirePenalty: number;
  forceEvenTeams: boolean;
  timeLimit: number;
  // Gametype union fields (+0x9c..+0xd3)
  ctf?: {
    challenge?: boolean;
    flagMustReset?: boolean;
    flagAtHomeToScore?: boolean;
    singleFlag?: boolean;
    flagResetTime?: number;
  };
  slayer?: {
    deathBonus?: boolean;
    killPenalty?: boolean;
    killInOrder?: boolean;
  };
  oddball?: {
    randomStart?: boolean;
    speedWithBall?: number;
    traitWithBall?: number;
    traitWithoutBall?: number;
    ballType?: number;
    ballCount?: number;
  };
  koth?: {
    movingHill?: boolean;
  };
  race?: {
    order?: 0 | 1 | 2; // 0=normal, 1=any, 2=rally
    teamScoring?: 0 | 1 | 2;
  };
}

export function createDefaultGameVariant(gametype: GametypeMode, teamPlay = false): GameVariantConfig {
  const engineMap: Record<GametypeMode, 1 | 2 | 3 | 4 | 5> = {
    ctf: 1,
    slayer: 2,
    oddball: 3,
    koth: 4,
    race: 5,
  };
  const engine = engineMap[gametype];
  const isTeam = gametype === "ctf" ? true : teamPlay;
  return {
    name: gametype,
    gameEngineType: engine,
    teams: isTeam,
    flags: 0x103,
    respawnTimeGrowth: 0,
    respawnTime: gametype === "ctf" ? 300 : gametype === "slayer" ? 0 : 150,
    suicidePenalty: gametype === "race" ? 300 : 150,
    lives: 0,
    maximumHealth: 1.0,
    scoreToWin: gametype === "slayer" ? 25 : gametype === "ctf" ? 5 : gametype === "race" ? 3 : 2,
    vehicleRespawnTime: gametype === "ctf" || gametype === "race" ? 900 : DEFAULT_VEHICLE_RESPAWN_TICKS,
    friendlyFire: 1,
    friendlyFirePenalty: gametype === "ctf" || gametype === "race" ? 300 : 0,
    forceEvenTeams: isTeam,
    timeLimit: 36000,
    ctf: { flagAtHomeToScore: false, flagMustReset: false, flagResetTime: 3600 },
    oddball: { speedWithBall: 1, ballCount: 1 },
    koth: { movingHill: false },
    race: { order: 0, teamScoring: 0 },
  };
}

export interface DroppedWeaponEntity {
  objectIndex: number;
  definitionIndex: number;
  position: Vec3;
  held: boolean;
  isNetgameManaged: boolean;
  isObjective: boolean;
  droppedTick: number;
}

export interface DeadCorpseEntity {
  objectIndex: number;
  playerIndex: number;
  position: Vec3;
  deathTick: number;
}

export interface RecentAttackerRecord {
  attackerIndex: number;
  damage: number;
  lastTick: number;
}

export interface RaceState {
  checkpoints: Vec3[];
  order: 0 | 1 | 2;
  bestLapTicks: number[]; // per player (0..15)
  laps: number[]; // per player (0..15)
  checkpointIndices: number[]; // per player (0..15)
}

export interface EquipmentSpawnerState {
  index: number;
  objectIndex: number;
  spawn: NetgameEquipmentSpawn;
  active: boolean;
  respawnTicks: number;
  activePermutation: ItemPermutationDef | null;
  activeWeaponDef: WeaponDef | null;
  activeWeaponAmmoLoaded: number;
  activeWeaponAmmoReserve: number;
}

export interface CtfFlagState {
  team: number;
  homePosition: Vec3;
  position: Vec3;
  carrierPlayerIndex: number | null;
  atHome: boolean;
  dropResetTicks: number;
}

export interface OddballState {
  homePosition: Vec3;
  position: Vec3;
  carrierPlayerIndex: number | null;
  dropResetTicks: number;
}

export interface KothState {
  hills: Vec3[];
  activeHillIndex: number;
  hillRadius: number;
  hillMoveTimer: number;
  hillMoveIntervalTicks: number;
  contested: boolean;
  hillState: number; // 0=empty, 1..2=controlled, 4=contested
  controlTicks: Map<number, number>; // playerIndex -> ticks
  teamControlTicks: number[]; // team -> ticks
}

export interface VehicleWorldState {
  id: number;
  objectIndex: number;
  def: VehicleDef;
  spawnPosition: Vec3;
  spawnForward: Vec3;
  spawnUp: Vec3;
  lastOccupiedTick: number;
  position: Vec3;
  velocity: Vec3;
  forward: Vec3;
  up: Vec3;
  angularVelocity: Vec3;
  throttle: number;
  slide: number;
  steer: number;
  flags: number; // obj+0x4cc (bit 4 = 0x10 flipping)
  flipDir: number; // 1..4
  flipTimer: number; // max 30 ticks
  occupants: Array<number | null>; // seat index -> playerId | null
}

export type DamageCause =
  | "fall"
  | "distance"
  | "generic"
  | "bullet"
  | "headshot"
  | "melee"
  | "back_smack"
  | "grenade"
  | "rocket"
  | "splash"
  | "splatter";

export interface WeaponRuntimeState {
  objectIndex: number; // allocated 9-bit network object index
  definitionIndex: number; // weapon tag datum
  def: WeaponDef;
  roundsLoaded: number;
  roundsReserve: number;
  heat: number; // 0..1
  age: number; // 0..1
  reloadTimer: number; // ticks remaining
  fireCooldown: number; // ticks remaining
  chargeTicks?: number; // ticks holding primary_trigger on multi-trigger plasma weapons (e.g. Plasma Pistol trg[1])
}

export interface ActiveProjectile {
  id: number;
  ownerIndex: number;
  def: ProjectileDef;
  position: Vec3;
  velocity: Vec3;
  ageTicks: number;
  fuseTicks: number; // -1 if fuse not started
  bounced: boolean;
  stuckToPlayerIndex: number | null;
  stuckToVehicleId?: number | null;
  stuckOffset: Vec3;
}

export interface PlayerDamagedEvent {
  type: "damaged";
  playerIndex: number;
  objectIndex: number;
  attackerId: number | null;
  rawDamage: number;
  shieldVitality: number;
  bodyVitality: number;
  damageFlags: number;
  cause: DamageCause;
  damageDefinition?: number;
}

export interface PlayerDiedEvent {
  type: "died";
  playerIndex: number;
  objectIndex: number;
  attackerId: number | null;
  cause: DamageCause;
  kills: number;
  deaths: number;
  suicides: number;
  betrayals: number;
  isBetrayal: boolean;
}

export interface WeaponSwappedEvent {
  type: "weapon_swapped";
  playerIndex: number;
  objectIndex: number;
  activeSlot: number;
  weaponObjectId: number;
  replacedWeaponObjectId: number;
}

export interface MeleeAttackEvent {
  type: "melee_attack";
  playerIndex: number;
  objectIndex: number;
  victimId: number | null;
  isBackSmack: boolean;
}

export interface GrenadeThrownEvent {
  type: "grenade_thrown";
  playerIndex: number;
  objectIndex: number;
  projectileId: number;
  grenadeType: "frag" | "plasma";
  definitionIndex: number;
  position: Vec3;
  velocity: Vec3;
}

export interface ProjectileDetonatedEvent {
  type: "projectile_detonated";
  projectileId: number;
  position: Vec3;
  grenadeType: "frag" | "plasma" | "rocket";
}

export interface PlayerRespawnedEvent {
  type: "respawned";
  playerIndex: number;
  oldObjectIndex: number;
  newObjectIndex: number;
  spawnPoint: MapSpawnPoint;
}

export interface PlayerVitalitySyncEvent {
  type: "vitality";
  playerIndex: number;
  objectIndex: number;
  bodyVitality: number;
  shieldVitality: number;
  damageFlags: number;
}

export interface VehicleEnteredEvent {
  type: "vehicle_entered";
  playerIndex: number;
  playerObjectIndex: number;
  vehicleId: number;
  vehicleObjectIndex: number;
  seatIndex: number;
}

export interface VehicleExitedEvent {
  type: "vehicle_exited";
  playerIndex: number;
  playerObjectIndex: number;
  vehicleId: number;
  vehicleObjectIndex: number;
  seatIndex: number;
  exitPosition: Vec3;
}

export interface VehicleFlippedEvent {
  type: "vehicle_flipped";
  playerIndex: number;
  playerObjectIndex: number;
  vehicleId: number;
  vehicleObjectIndex: number;
  flipDir: number;
}

export interface ItemSpawnedEvent {
  type: "item_spawned";
  itemObjectId: number;
  itemClass: "eqip" | "weap";
  definitionIndex: number;
  position: Vec3;
  facing: number;
}

export interface ItemPickedUpEvent {
  type: "item_picked_up";
  playerIndex: number;
  playerObjectIndex: number;
  itemObjectId: number;
  itemClass: "eqip" | "weap";
  definitionIndex: number;
  isSwap: boolean;
  replacedWeaponObjectId?: number;
}

export interface SpeedMultiplierChangedEvent {
  type: "speed_multiplier_changed";
  playerIndex: number;
  speedMultiplier: number;
}

export interface GametypeEvent {
  type: "gametype_event";
  gametype: GametypeMode;
  eventCode: number;
  playerId: number;
  teamIndex: number;
  score: number;
}

export interface ScoreboardUpdatedEvent {
  type: "scoreboard_updated";
  gametype: GametypeMode;
  playerScores: number[];
  teamScores: number[];
  hillState?: number;
  raceBestLapTicks?: number[];
  raceCheckpoints?: number[];
}

export interface HudAnnouncementEvent {
  type: "hud_event";
  playerIndex: number;
  eventId: number;
  targetHandle: number;
}

export interface PlayerBetrayalBannedEvent {
  type: "player_betrayal_banned";
  playerIndex: number;
  betrayals: number;
  reasonCode: number; // 0x06 BANNED
}

export interface PlayerTeamChangedEvent {
  type: "team_changed";
  playerIndex: number;
  oldTeam: number;
  newTeam: number;
}

export interface MatchStateChangedEvent {
  type: "match_state_changed";
  state: 0 | 1 | 2 | 3;
}

export interface MapResetEvent {
  type: "map_reset";
}

export interface EntityDespawnedEvent {
  type: "entity_despawned";
  objectIndex: number;
  kind: "weapon" | "corpse";
}

export interface VehicleResetEvent {
  type: "vehicle_reset";
  vehicleId: number;
  objectIndex: number;
  position: Vec3;
}

export type WorldLifecycleEvent =
  | PlayerDamagedEvent
  | PlayerDiedEvent
  | PlayerRespawnedEvent
  | PlayerVitalitySyncEvent
  | WeaponSwappedEvent
  | MeleeAttackEvent
  | GrenadeThrownEvent
  | ProjectileDetonatedEvent
  | VehicleEnteredEvent
  | VehicleExitedEvent
  | VehicleFlippedEvent
  | ItemSpawnedEvent
  | ItemPickedUpEvent
  | SpeedMultiplierChangedEvent
  | GametypeEvent
  | ScoreboardUpdatedEvent
  | HudAnnouncementEvent
  | PlayerBetrayalBannedEvent
  | PlayerTeamChangedEvent
  | MatchStateChangedEvent
  | MapResetEvent
  | EntityDespawnedEvent
  | VehicleResetEvent;

/**
 * Exact uphill/downhill speed multiplier from `haloce.exe` `FUN_00562490`
 * (`0x005629d4..0x00562a6a`) using `cyborg_mp` `bipd` slope thresholds.
 * `dz` is the Z component of the unit movement vector projected onto the ground plane.
 */
export function computeSlopeSpeedScale(
  dz: number,
  cfg: Pick<
    BipedPhysicsConfig,
    "slopeDownMax" | "slopeDownStart" | "slopeDownScale" | "slopeUpStart" | "slopeUpMax" | "slopeUpScale"
  > = DEFAULT_BIPED_PHYSICS_CONFIG,
): number {
  if (dz <= cfg.slopeDownMax) {
    return cfg.slopeDownScale;
  }
  if (dz < cfg.slopeDownStart) {
    return (
      1.0 +
      ((cfg.slopeDownScale - 1.0) * (dz - cfg.slopeDownStart)) /
        (cfg.slopeDownMax - cfg.slopeDownStart)
    );
  }
  if (dz >= cfg.slopeUpMax) {
    return cfg.slopeUpScale;
  }
  if (dz > cfg.slopeUpStart) {
    return (
      1.0 +
      ((cfg.slopeUpScale - 1.0) * (dz - cfg.slopeUpStart)) /
        (cfg.slopeUpMax - cfg.slopeUpStart)
    );
  }
  return 1.0;
}

/**
 * Real `player_starting_locations` extracted from `maps/bloodgulch.map`
 * scenario (`scnr`) tag reflexive at offset `0x354` (72 entries total).
 */
const BLOODGULCH_SPAWN_POINTS: readonly Vec3[] = [
  { x: 98.493, y: -157.639, z: 1.705 }, // slot 0: Red base (facing 1.328)
  { x: 96.822, y: -156.986, z: 1.705 }, // slot 1: Red base (facing 1.571)
  { x: 94.422, y: -156.704, z: 1.704 }, // slot 2: Red base (facing 2.094)
  { x: 91.894, y: -157.781, z: 1.704 }, // slot 3: Red base (facing 2.322)
  { x: 99.185, y: -146.672, z: 0.139 }, // slot 4: Red base exterior
  { x: 100.961, y: -146.249, z: 0.292 }, // slot 5: Red base exterior
  { x: 43.914, y: -80.679, z: 1.704 }, // slot 6: Blue base (facing -1.047)
  { x: 41.539, y: -82.788, z: 1.705 }, // slot 7: Blue base (facing -1.047)
  { x: 38.126, y: -82.837, z: 1.704 }, // slot 8: Blue base (facing -1.995)
  { x: 44.147, y: -77.478, z: 1.705 }, // slot 9: Blue base (facing 0.411)
  { x: 39.59, y: -89.477, z: 0.085 }, // slot 10: Blue base exterior
  { x: 38.027, y: -89.639, z: 0.035 }, // slot 11: Blue base exterior
  { x: 92.336, y: -160.963, z: 1.704 }, // slot 12: Red base
  { x: 93.965, y: -161.083, z: 1.704 }, // slot 13: Red base
  { x: 97.29, y: -163.536, z: 1.704 }, // slot 14: Red base
  { x: 99.343, y: -161.351, z: 1.704 }, // slot 15: Red base
];
const MAX_OBJECT_INDEX = 511; // 9-bit (0..510; 511 = OBJECT_INDEX_NONE)

export interface PlayerWorldState {
  playerIndex: number;
  name: string;
  team: number;
  objectIndex: number;
  position: Vec3;
  floorZ: number;
  groundNx: number;
  groundNy: number;
  groundNz: number;
  vx: number;
  vy: number;
  vz: number;
  crouchScale: number; // puVar4[0x143]: 0 = standing, 1 = crouched
  crouchBlocked: boolean; // param_2[1] / outputFlags & 4: uncrouch blocked by ceiling
  airborne: boolean;
  landingType: -1 | 0 | 1; // obj+0x508: -1 = none, 0 = soft, 1 = hard
  landingTimer: number; // obj+0x4d0: ticks elapsed since landing
  landingDuration: number; // obj+0x4d1: recovery duration in ticks
  jumpTimer: number; // ticks since last jump takeoff; must be > 5 to jump
  wasJumpPressed: boolean;
  lastTeleportFlag: number; // player+0x70: netgame_flags index (-1 = cleared)
  bodyVitality: number; // obj+0xe0: normalized (1.0 = full, < 0.0 = dead)
  shieldVitality: number; // obj+0xe4: normalized (1.0 = full, 0.0 = depleted)
  shieldRechargeDelay: number; // obj+0x104: ticks remaining before shield recharge
  cannotDie?: boolean; // obj+0x107 & 8: prevents death when bodyVitality reaches 0
  teleporterBlockedCooldown: number; // DAT_005f555c: 120-tick cooldown for "Teleporter exit blocked"
  ticksSinceShieldDamage: number; // obj+0xfc
  ticksSinceBodyDamage: number; // obj+0x100
  damageFlags: number; // obj+0x106: 0x04 = dead, 0x08 = shield depleted
  dead: boolean; // synced with (damageFlags & 0x04) !== 0
  respawnTimer: number; // ticks remaining until respawn
  respawnPenaltyGrowth: number; // FUN_0045bba0 accumulating penalty (max 5 * growth)
  kills: number;
  deaths: number;
  suicides: number;
  betrayals: number;
  multikillCount: number; // player+0x98
  lastKillTick: number; // player+0x9a
  killingSpree: number; // player+0x96
  recentAttackers: RecentAttackerRecord[]; // up to 4 entries, 180-tick window
  lastBetrayalTick: number; // player+0xe4 for sv_tk_grace
  raceLap: number;
  raceNextCheckpoint: number;
  raceLapStartTick: number;
  raceBestLapTicks: number;
  raceCheckpointsPassed: number;
  vitalityDirty: boolean;
  lastSyncedShieldVitality: number;
  lastSyncedBodyVitality: number;
  yaw: number;
  pitch: number;
  digitalThrottle: DigitalThrottle;
  controlFlags: number;
  weaponIndex: number;
  grenadeIndex: number;
  weapons: WeaponRuntimeState[];
  grenadeCounts: { frag: number; plasma: number };
  meleeCooldown: number;
  prevControlFlags: number;
  vehicleId: number | null; // obj+0x11c
  seatIndex: number; // obj+0x2f0 (-1 when unseated)
  lastVehicleContactId: number | null; // obj+0x4d4
  lastVehicleContactTimer: number; // obj+0x4d3 (60 ticks)
  splatterCooldownVehicleId: number | null; // biped+0x32c (FUN_004f24b0)
  splatterCooldownTicks: number; // 90-tick same-vehicle anti-splatter cooldown
  speedMultiplier: number; // player+0x6c (1.0f default; scaled by Slayer/Oddball/catchup)
  camoTimer: number; // active camo remaining ticks (1350 = 45s)
  camoLevel: number; // obj+0x37c (0.0 = visible, 1.0 = fully cloaked)
  camoVisibility: number; // 1.0 = visible, 0.05 = cloaked
  camoBrokenTimer: number; // legacy break timer
  overshieldChargeTicks: number; // 60-tick charge-up immunity ticks
  holdingSkull: boolean; // Oddball carrier flag
  oddballHoldTicks: number; // Oddball `DAT_0064c0bc` hold ticks
  score: number; // per-player gametype score
  updateTickCount: number;
  localSeq: number; // 5-bit (incremented only when 0x23 is emitted)
  updateId: number; // 6-bit (most recent 0x0d updateId = N)
  prevUpdateId: number; // 6-bit (previous tick's updateId = N - 1)
  prevPosition: Vec3; // authoritative position from tick N - 1
  inputTickCounter: number; // processed 0x0d tick counter
  remoteSeq: number; // 4-bit
  baselineId: number; // 3-bit
}

export interface WorldStateOptions {
  spawnPoints?: readonly MapSpawnPoint[];
  physicsConfig?: Partial<BipedPhysicsConfig>;
  combatConfig?: MapCombatConfig;
  defaultLoadout?: readonly string[];
  teleporters?: readonly TeleporterFlag[];
  vehicles?: MapVehicleData;
  equipment?: MapEquipmentData;
  gametype?: GametypeMode;
  slayerHandicapEnabled?: boolean;
  catchupSpeedEnabled?: boolean;
  oddballSpeedMode?: OddballSpeedMode;
  respawnDelayTicks?: number;
  teamPlay?: boolean;
  gameVariant?: Partial<GameVariantConfig>;
  svTkBan?: number;
  svTkGraceTicks?: number;
  raceCheckpoints?: readonly Vec3[];
  onPlayerDamaged?: (
    player: PlayerWorldState,
    rawDamage: number,
    shieldVitality: number,
    bodyVitality: number,
    cause: DamageCause,
  ) => void;
  onPlayerDied?: (player: PlayerWorldState, cause: DamageCause) => void;
  onPlayerRespawned?: (
    player: PlayerWorldState,
    newUnitHandle: number,
    spawnPoint: MapSpawnPoint,
  ) => void;
}

export class WorldState {
  private readonly players = new Map<number, PlayerWorldState>();
  private readonly usedObjectIndices = new Set<number>();
  private nextObjectIndex = 1;
  private readonly slayerScoresA = new Array<number>(16).fill(0);
  private readonly slayerScoresB = new Array<number>(16).fill(0);
  private readonly floorSampler: SbspFloorSampler | null;
  private readonly spawnPoints: readonly MapSpawnPoint[];
  private readonly hasMapSpawns: boolean;
  private readonly teleporters: readonly TeleporterFlag[];
  readonly physics: BipedPhysicsConfig;
  readonly combatConfig: MapCombatConfig;
  readonly defaultLoadout: readonly string[];
  readonly activeProjectiles: ActiveProjectile[] = [];
  private nextProjectileId = 1;
  readonly vehicles = new Map<number, VehicleWorldState>();
  readonly respawnDelayTicks: number;
  readonly teamPlay: boolean;
  readonly equipmentSpawners: EquipmentSpawnerState[] = [];
  readonly maxFragGrenades: number;
  readonly maxPlasmaGrenades: number;
  gametype: GametypeMode;
  slayerHandicapEnabled: boolean;
  catchupSpeedEnabled: boolean;
  oddballSpeedMode: OddballSpeedMode;
  readonly teamScores = [0, 0];
  readonly ctfFlags = new Map<number, CtfFlagState>();
  oddball: OddballState;
  koth: KothState;
  race: RaceState;
  gameVariant: GameVariantConfig;
  readonly svTkBan: number;
  readonly svTkGraceTicks: number;
  gameTick = 0;
  matchState: 0 | 1 | 2 | 3 = MATCH_STATE_ACTIVE;
  matchStateTimer = 0;
  readonly droppedWeapons: DroppedWeaponEntity[] = [];
  readonly corpses: DeadCorpseEntity[] = [];
  private spawnRngSeed = 0x13579bdf;
  private rngState = 0x12345678;
  private readonly groundAccelPerTick: number;
  private readonly sneakAccelPerTick: number;
  private readonly airAccelPerTick: number;
  private readonly softLandingVelocity: number;
  private readonly hardLandingVelocity: number;
  private readonly maxFallVelocity: number;
  private readonly softLandingMaxDurationTicks: number;
  private readonly hardLandingMaxDurationTicks: number;
  private readonly pendingEvents: WorldLifecycleEvent[] = [];
  private readonly onPlayerDamagedCb?: WorldStateOptions["onPlayerDamaged"];
  private readonly onPlayerDiedCb?: WorldStateOptions["onPlayerDied"];
  private readonly onPlayerRespawnedCb?: WorldStateOptions["onPlayerRespawned"];

  constructor(floorSampler: SbspFloorSampler | null = null, options: WorldStateOptions = {}) {
    this.floorSampler = floorSampler;
    this.teleporters = options.teleporters ?? floorSampler?.teleporters ?? [];
    this.onPlayerDamagedCb = options.onPlayerDamaged;
    this.onPlayerDiedCb = options.onPlayerDied;
    this.onPlayerRespawnedCb = options.onPlayerRespawned;
    const explicitSpawns = options.spawnPoints;
    const samplerSpawns = floorSampler?.spawnPoints;
    if (explicitSpawns && explicitSpawns.length > 0) {
      this.spawnPoints = explicitSpawns;
      this.hasMapSpawns = true;
    } else if (samplerSpawns && samplerSpawns.length > 0) {
      this.spawnPoints = samplerSpawns;
      this.hasMapSpawns = true;
    } else {
      this.spawnPoints = BLOODGULCH_SPAWN_POINTS.map((pt) => ({
        x: pt.x,
        y: pt.y,
        z: pt.z,
        facing: 0,
        teamIndex: 0,
        bspIndex: 0,
        type0: 0,
        type1: 0,
        type2: 0,
        type3: 0,
      }));
      this.hasMapSpawns = false;
    }

    const baseCfg = floorSampler?.physicsConfig ?? DEFAULT_BIPED_PHYSICS_CONFIG;
    this.physics = options.physicsConfig ? { ...baseCfg, ...options.physicsConfig } : { ...baseCfg };
    this.combatConfig = options.combatConfig ?? floorSampler?.combatConfig ?? DEFAULT_COMBAT_CONFIG;
    this.defaultLoadout = options.defaultLoadout ?? [
      "weapons\\pistol\\pistol",
      "weapons\\assault rifle\\assault rifle",
    ];
    this.respawnDelayTicks = options.respawnDelayTicks ?? 90;
    this.teamPlay = options.teamPlay ?? false;
    this.groundAccelPerTick = Math.fround(this.physics.runAccelPerSec * TICK_DT);
    this.sneakAccelPerTick = Math.fround(this.physics.sneakAccelPerSec * TICK_DT);
    this.airAccelPerTick = Math.fround(this.physics.airborneAccelPerSec * TICK_DT);
    this.softLandingVelocity = Math.fround(this.physics.softLandingVelocityPerSec * TICK_DT);
    this.hardLandingVelocity = Math.fround(this.physics.hardLandingVelocityPerSec * TICK_DT);
    this.maxFallVelocity = Math.fround(this.physics.maxFallVelocityPerSec * TICK_DT);
    this.softLandingMaxDurationTicks = Math.fround(
      Math.fround(this.physics.softLandingMaxDurationSec) * 30.0,
    );
    this.hardLandingMaxDurationTicks = Math.fround(
      Math.fround(this.physics.hardLandingMaxDurationSec) * 30.0,
    );

    const vehicleData = options.vehicles ?? floorSampler?.vehicles;
    if (vehicleData && vehicleData.spawns.length > 0) {
      for (const sp of vehicleData.spawns) {
        if (!sp.def) continue;
        this.spawnVehicle(sp);
      }
    }

    const equipData = options.equipment ?? floorSampler?.equipment;
    this.maxFragGrenades = equipData?.maxFragGrenades ?? GRENADE_MAX_COUNT;
    this.maxPlasmaGrenades = equipData?.maxPlasmaGrenades ?? GRENADE_MAX_COUNT;
    this.gametype = options.gametype ?? "slayer";
    const defaultVariant = createDefaultGameVariant(this.gametype, this.teamPlay);
    this.gameVariant = options.gameVariant
      ? {
          ...defaultVariant,
          ...options.gameVariant,
          ctf: { ...defaultVariant.ctf, ...options.gameVariant.ctf },
          slayer: { ...defaultVariant.slayer, ...options.gameVariant.slayer },
          oddball: { ...defaultVariant.oddball, ...options.gameVariant.oddball },
          koth: { ...defaultVariant.koth, ...options.gameVariant.koth },
          race: { ...defaultVariant.race, ...options.gameVariant.race },
        }
      : defaultVariant;
    this.svTkBan = options.svTkBan ?? DEFAULT_SV_TK_BAN;
    this.svTkGraceTicks = options.svTkGraceTicks ?? DEFAULT_SV_TK_GRACE_TICKS;
    this.slayerHandicapEnabled = options.slayerHandicapEnabled ?? false;
    this.catchupSpeedEnabled = options.catchupSpeedEnabled ?? false;
    this.oddballSpeedMode = options.oddballSpeedMode ?? "normal";

    if (equipData && equipData.spawns.length > 0) {
      for (const sp of equipData.spawns) {
        const perm = this.selectWeightedPermutation(sp.collection?.permutations ?? []);
        const wDef = perm?.itemClass === "weap"
          ? this.combatConfig.weaponsByDatum.get(perm.itemDatum) ?? null
          : null;
        this.equipmentSpawners.push({
          index: sp.index,
          objectIndex: this.allocateObjectIndex(),
          spawn: sp,
          active: true,
          respawnTicks: 0,
          activePermutation: perm,
          activeWeaponDef: wDef,
          activeWeaponAmmoLoaded: wDef ? wDef.magSize : 0,
          activeWeaponAmmoReserve: wDef ? wDef.magInitial : 0,
        });
      }
    }

    const gtFlags: readonly GametypeFlag[] = equipData?.gametypeFlags ?? [];
    for (const f of gtFlags) {
      if (f.type === NETGAME_FLAG_CTF_FLAG && !this.ctfFlags.has(f.channel)) {
        this.ctfFlags.set(f.channel, {
          team: f.channel,
          homePosition: { x: f.x, y: f.y, z: f.z },
          position: { x: f.x, y: f.y, z: f.z },
          carrierPlayerIndex: null,
          atHome: true,
          dropResetTicks: 0,
        });
      }
    }
    const oddballFlag = gtFlags.find((f) => f.type === NETGAME_FLAG_ODDBALL);
    const obPos = oddballFlag
      ? { x: oddballFlag.x, y: oddballFlag.y, z: oddballFlag.z }
      : { x: this.spawnPoints[0].x, y: this.spawnPoints[0].y, z: this.spawnPoints[0].z };
    this.oddball = {
      homePosition: { ...obPos },
      position: { ...obPos },
      carrierPlayerIndex: null,
      dropResetTicks: 0,
    };
    const hillFlags = gtFlags.filter((f) => f.type === NETGAME_FLAG_KING_HILL);
    const hills =
      hillFlags.length > 0
        ? hillFlags.map((f) => ({ x: f.x, y: f.y, z: f.z }))
        : [{ x: this.spawnPoints[0].x, y: this.spawnPoints[0].y, z: this.spawnPoints[0].z }];
    this.koth = {
      hills,
      activeHillIndex: 0,
      hillRadius: KOTH_HILL_RADIUS,
      hillMoveTimer: 0,
      hillMoveIntervalTicks: this.gameVariant.koth?.movingHill ? KOTH_MOVING_HILL_INTERVAL_TICKS : 0,
      contested: false,
      hillState: 0,
      controlTicks: new Map<number, number>(),
      teamControlTicks: [0, 0],
    };
    const raceFlags = gtFlags
      .filter((f) => f.type === NETGAME_FLAG_RACE_TRACK)
      .slice(0, RACE_MAX_CHECKPOINTS)
      .map((f) => ({ x: f.x, y: f.y, z: f.z }));
    const raceCheckpoints = options.raceCheckpoints
      ? options.raceCheckpoints.slice(0, RACE_MAX_CHECKPOINTS).map((c) => ({ ...c }))
      : raceFlags;
    this.race = {
      checkpoints: raceCheckpoints,
      order: this.gameVariant.race?.order ?? 0,
      bestLapTicks: new Array<number>(16).fill(0),
      laps: new Array<number>(16).fill(0),
      checkpointIndices: new Array<number>(16).fill(0),
    };
  }

  private nextRandom(): number {
    let x = this.rngState | 0;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rngState = x;
    return ((x >>> 0) & 0xffffff) / 0x1000000;
  }

  selectWeightedPermutation(perms: readonly ItemPermutationDef[]): ItemPermutationDef | null {
    if (perms.length === 0) return null;
    if (perms.length === 1) return perms[0];
    let total = 0;
    for (const perm of perms) {
      total += perm.weight > 0 ? perm.weight : 0;
    }
    if (total <= 0) return perms[0];
    let r = this.nextRandom() * total;
    for (const perm of perms) {
      const w = perm.weight > 0 ? perm.weight : 0;
      if (r < w) return perm;
      r -= w;
    }
    return perms[perms.length - 1];
  }

  spawnVehicle(spawn: VehicleSpawn): VehicleWorldState {
    const def = spawn.def!;
    const objectIndex = this.allocateObjectIndex();
    const id = objectIndex;
    const yaw = spawn.rotation.yaw;
    const pitch = spawn.rotation.pitch;
    const cosP = Math.cos(pitch);
    const sinP = Math.sin(pitch);
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const seatCount = Math.max(1, def.seats.length);
    const v: VehicleWorldState = {
      id,
      objectIndex,
      def,
      spawnPosition: { x: spawn.position.x, y: spawn.position.y, z: spawn.position.z },
      spawnForward: { x: Math.fround(cosP * cosY), y: Math.fround(cosP * sinY), z: Math.fround(sinP) },
      spawnUp: { x: 0, y: 0, z: 1 },
      lastOccupiedTick: this.gameTick,
      position: { x: spawn.position.x, y: spawn.position.y, z: spawn.position.z },
      velocity: { x: 0, y: 0, z: 0 },
      forward: { x: Math.fround(cosP * cosY), y: Math.fround(cosP * sinY), z: Math.fround(sinP) },
      up: { x: 0, y: 0, z: 1 },
      angularVelocity: { x: 0, y: 0, z: 0 },
      throttle: 0,
      slide: 0,
      steer: 0,
      flags: 0,
      flipDir: 0,
      flipTimer: 0,
      occupants: new Array<number | null>(seatCount).fill(null),
    };
    this.vehicles.set(id, v);
    return v;
  }

  getVehicle(id: number): VehicleWorldState | undefined {
    return this.vehicles.get(id);
  }

  getAllVehicles(): VehicleWorldState[] {
    return Array.from(this.vehicles.values());
  }

  get spawnPointCount(): number {
    return this.spawnPoints.length;
  }

  getSpawnPoint(slotIndex: number): MapSpawnPoint {
    const idx = ((slotIndex % this.spawnPoints.length) + this.spawnPoints.length) % this.spawnPoints.length;
    return { ...this.spawnPoints[idx] };
  }

  allocateObjectIndex(): number {
    for (let attempt = 0; attempt < MAX_OBJECT_INDEX; attempt++) {
      const idx = this.nextObjectIndex;
      this.nextObjectIndex = (this.nextObjectIndex + 1) % MAX_OBJECT_INDEX;
      if (idx === 0) {
        continue;
      }
      if (!this.usedObjectIndices.has(idx)) {
        this.usedObjectIndices.add(idx);
        return idx;
      }
    }
    throw new Error("WorldState: exhausted 9-bit object_index pool");
  }

  freeObjectIndex(objectIndex: number): void {
    this.usedObjectIndices.delete(objectIndex);
  }

  getSpawnPosition(slotIndex: number): Vec3 {
    const pt = this.getSpawnPoint(slotIndex);
    return { x: pt.x, y: pt.y, z: pt.z };
  }

  spawnPlayer(playerIndex: number, name: string, team: number): PlayerWorldState {
    const existing = this.players.get(playerIndex);
    if (existing) {
      return existing;
    }
    const spawnPt = this.getSpawnPoint(playerIndex);
    const spawnPos: Vec3 = { x: spawnPt.x, y: spawnPt.y, z: spawnPt.z };
    const spawnSample = this.floorSampler
      ? this.floorSampler.sampleFloor(
          spawnPos.x,
          spawnPos.y,
          spawnPos.z,
          undefined,
          this.physics.maxWalkableNormalZ,
        )
      : null;
    const state: PlayerWorldState = {
      playerIndex,
      name,
      team,
      objectIndex: this.allocateObjectIndex(),
      position: spawnPos,
      floorZ: spawnPos.z,
      groundNx: spawnSample && spawnSample.walkable ? spawnSample.nx : 0,
      groundNy: spawnSample && spawnSample.walkable ? spawnSample.ny : 0,
      groundNz: spawnSample && spawnSample.walkable ? spawnSample.nz : 1,
      vx: 0,
      vy: 0,
      vz: 0,
      crouchScale: 0,
      crouchBlocked: false,
      airborne: false,
      landingType: -1,
      landingTimer: 0,
      landingDuration: 0,
      jumpTimer: JUMP_COOLDOWN_TICKS + 1,
      wasJumpPressed: false,
      lastTeleportFlag: -1,
      bodyVitality: 1.0,
      shieldVitality: (this.gameVariant.flags & UNIVERSAL_FLAG_NO_SHIELDS) !== 0 ? 0.0 : 1.0,
      shieldRechargeDelay: 0,
      teleporterBlockedCooldown: 0,
      ticksSinceShieldDamage: 0,
      ticksSinceBodyDamage: 0,
      damageFlags: 0,
      dead: false,
      respawnTimer: 0,
      respawnPenaltyGrowth: 0,
      kills: 0,
      deaths: 0,
      suicides: 0,
      betrayals: 0,
      multikillCount: 0,
      lastKillTick: -9999,
      killingSpree: 0,
      recentAttackers: [],
      lastBetrayalTick: -9999,
      raceLap: 0,
      raceNextCheckpoint: 0,
      raceLapStartTick: this.gameTick,
      raceBestLapTicks: 0,
      raceCheckpointsPassed: 0,
      vitalityDirty: false,
      lastSyncedShieldVitality: (this.gameVariant.flags & UNIVERSAL_FLAG_NO_SHIELDS) !== 0 ? 0.0 : 1.0,
      lastSyncedBodyVitality: 1.0,
      yaw: this.hasMapSpawns ? spawnPt.facing : 0,
      pitch: 0,
      digitalThrottle: { forward: false, back: false, left: false, right: false },
      controlFlags: 0,
      weaponIndex: 0,
      grenadeIndex: 0,
      weapons: this.createDefaultLoadout(),
      grenadeCounts:
        (this.gameVariant.flags & UNIVERSAL_FLAG_INFINITE_GRENADES) !== 0
          ? { frag: this.maxFragGrenades, plasma: this.maxPlasmaGrenades }
          : { frag: 2, plasma: 2 },
      meleeCooldown: 0,
      prevControlFlags: 0,
      vehicleId: null,
      seatIndex: -1,
      lastVehicleContactId: null,
      lastVehicleContactTimer: 0,
      splatterCooldownVehicleId: null,
      splatterCooldownTicks: 0,
      speedMultiplier: 1.0,
      camoTimer: (this.gameVariant.flags & UNIVERSAL_FLAG_INVISIBLE_PLAYERS) !== 0 ? 9999999 : 0,
      camoLevel: (this.gameVariant.flags & UNIVERSAL_FLAG_INVISIBLE_PLAYERS) !== 0 ? 1.0 : 0.0,
      camoVisibility: (this.gameVariant.flags & UNIVERSAL_FLAG_INVISIBLE_PLAYERS) !== 0 ? 0.05 : 1.0,
      camoBrokenTimer: 0,
      overshieldChargeTicks: 0,
      holdingSkull: false,
      oddballHoldTicks: 0,
      score: 0,
      updateTickCount: 0,
      localSeq: 0,
      updateId: 0,
      prevUpdateId: 0,
      prevPosition: { x: spawnPos.x, y: spawnPos.y, z: spawnPos.z },
      inputTickCounter: 0,
      remoteSeq: 0,
      baselineId: 0,
    };
    this.players.set(playerIndex, state);
    return state;
  }

  removePlayer(playerIndex: number): PlayerWorldState | null {
    const state = this.players.get(playerIndex);
    if (!state) {
      return null;
    }
    this.freeObjectIndex(state.objectIndex);
    for (const w of state.weapons) {
      this.freeObjectIndex(w.objectIndex);
    }
    this.players.delete(playerIndex);
    return state;
  }

  getPlayer(playerIndex: number): PlayerWorldState | undefined {
    return this.players.get(playerIndex);
  }

  getAllPlayers(): PlayerWorldState[] {
    return Array.from(this.players.values());
  }

  getSlayerScores(): { scoresA: readonly number[]; scoresB: readonly number[] } {
    return { scoresA: this.slayerScoresA, scoresB: this.slayerScoresB };
  }

  applyInput(playerIndex: number, input: DecodedClientInput0d): void {
    const p = this.players.get(playerIndex);
    if (!p) {
      return;
    }
    p.prevUpdateId = p.updateId;
    p.updateId = input.updateId & 0x3f;
    if (input.updateTickCount !== undefined) p.updateTickCount = input.updateTickCount;
    if (input.controlFlags !== undefined) p.controlFlags = input.controlFlags;
    if (input.yaw !== undefined && Number.isFinite(input.yaw)) p.yaw = input.yaw;
    if (input.pitch !== undefined && Number.isFinite(input.pitch)) p.pitch = input.pitch;
    if (input.digitalThrottle !== undefined) p.digitalThrottle = input.digitalThrottle;
    if (input.weaponIndex !== undefined) p.weaponIndex = input.weaponIndex;
    if (input.grenadeIndex !== undefined) p.grenadeIndex = input.grenadeIndex;
  }

  /**
   * Advances a single player by one 30 Hz tick matching `haloceded.exe`
   * `FUN_0050eff0` -> `FUN_00510ff0` -> `FUN_004f08f0`/`FUN_004f00f0` ->
   * `FUN_00510cb0`/`FUN_00510d10`:
   *
   * 1. Snapshot start-of-tick `crouchScale` and compute sweep `pillHeight`.
   * 2. Compute desired velocity & clamp acceleration from start-of-tick
   *    `crouchScale`; apply gravity if airborne BEFORE sweep; ramp
   *    `crouchScale` and compute airborne crouch-shift offset `local614`.
   * 3. Sweep `sweepDisp = (vx, vy, vz + local614)` using start-of-tick
   *    `pillHeight` against unified 3D wall + underside/ceiling contacts
   *    (1-plane slide, 2-plane crease, 3-plane stop), then subtract `local614`
   *    back out of `p.vz`.
   * 4. Check standing headroom when uncrouching (if blocked, stay crouched and
   *    skip jump step), then run jump timer & ground-normal takeoff impulse.
   */
  stepPlayer(playerIndex: number): PlayerWorldState | undefined {
    const p = this.players.get(playerIndex);
    if (!p) {
      return undefined;
    }

    if (p.dead) {
      p.respawnTimer -= 1;
      if (p.respawnTimer <= 0) {
        this.respawnPlayer(p);
      }
      p.inputTickCounter += 1;
      p.remoteSeq = (p.remoteSeq + 1) & 0x0f;
      return p;
    }

    if (p.lastVehicleContactTimer > 0) {
      p.lastVehicleContactTimer -= 1;
      if (p.lastVehicleContactTimer === 0) {
        p.lastVehicleContactId = null;
      }
    }

    const actionPressed =
      (p.controlFlags & CONTROL_FLAG_ACTION) !== 0 &&
      (p.prevControlFlags & CONTROL_FLAG_ACTION) === 0;
    if (actionPressed) {
      const handledVeh = this.handleVehicleAction(p);
      if (!handledVeh) {
        this.trySwapGroundWeapon(p);
      }
    }

    if (p.vehicleId !== null) {
      const veh = this.vehicles.get(p.vehicleId);
      if (veh) {
        p.position = { x: veh.position.x, y: veh.position.y, z: veh.position.z };
        p.prevPosition = { x: veh.position.x, y: veh.position.y, z: veh.position.z };
        p.vx = veh.velocity.x;
        p.vy = veh.velocity.y;
        p.vz = veh.velocity.z;
        p.airborne = false;
        p.prevControlFlags = p.controlFlags;
        p.inputTickCounter += 1;
        p.remoteSeq = (p.remoteSeq + 1) & 0x0f;
        return p;
      }
      p.vehicleId = null;
      p.seatIndex = -1;
    }

    // Step 1: Start-of-tick snapshot (position, ground state, crouchScale, pillHeight).
    const prevPos: Vec3 = { x: p.position.x, y: p.position.y, z: p.position.z };
    p.prevPosition = prevPos;

    const onGroundBefore = !p.airborne;
    const crouching = (p.controlFlags & CONTROL_FLAG_CROUCH) !== 0;
    const cfg = this.physics;
    const startCrouchScale = Math.fround(p.crouchScale);
    const invC = Math.fround(1.0 - startCrouchScale);
    const pillHeight = Math.fround(
      cfg.standingHeight +
        Math.fround(Math.fround(cfg.crouchHeight - cfg.standingHeight) * startCrouchScale),
    );

    // Step 2: Desired velocity, acceleration clamp, airborne gravity BEFORE sweep,
    // and crouch ramp + local614 displacement.
    // Normalize 4-bit digital_throttle onto the unit circle (matches haloceded FUN_004d7b60).
    let fwd = (p.digitalThrottle.forward ? 1 : 0) - (p.digitalThrottle.back ? 1 : 0);
    let strafe = (p.digitalThrottle.left ? 1 : 0) - (p.digitalThrottle.right ? 1 : 0);
    const thrLen = Math.hypot(fwd, strafe);
    if (thrLen >= 0.0001) {
      fwd = Math.fround(fwd / thrLen);
      strafe = Math.fround(strafe / thrLen);
    } else {
      fwd = 0;
      strafe = 0;
    }

    // Interpolate run/sneak speeds independently along forward and strafe axes (FUN_0050eff0).
    const fwdMaxPerSec =
      fwd > 0
        ? Math.fround(
            Math.fround(cfg.sneakForwardSpeed * startCrouchScale) +
              Math.fround(cfg.runForwardSpeed * invC),
          )
        : Math.fround(
            Math.fround(cfg.sneakBackwardSpeed * startCrouchScale) +
              Math.fround(cfg.runBackwardSpeed * invC),
          );
    const strafeMaxPerSec = Math.fround(
      Math.fround(cfg.sneakSidewaysSpeed * startCrouchScale) +
        Math.fround(cfg.runSidewaysSpeed * invC),
    );

    const speedMult = Math.fround(p.speedMultiplier);
    const localFwd = Math.fround(Math.fround(Math.fround(fwd * fwdMaxPerSec) * speedMult) * TICK_DT);
    const localStrafe = Math.fround(Math.fround(Math.fround(strafe * strafeMaxPerSec) * speedMult) * TICK_DT);

    // Forward along (cosY, sinY), left strafe along (-sinY, cosY) — matches FUN_00510ff0.
    const cosY = Math.fround(Math.cos(p.yaw));
    const sinY = Math.fround(Math.sin(p.yaw));
    const horizVx = Math.fround(Math.fround(cosY * localFwd) - Math.fround(sinY * localStrafe));
    const horizVy = Math.fround(Math.fround(sinY * localFwd) + Math.fround(cosY * localStrafe));

    // Hard-landing movement lock (FUN_0050eff0 lines 152-158):
    // Zero desired horizontal velocity so grounded accel decelerates the biped
    // toward 0 while still stepping the crouch ramp normally.
    const desiredVx = p.landingType === 1 ? 0 : horizVx;
    const desiredVy = p.landingType === 1 ? 0 : horizVy;
    const desiredLocalFwd = p.landingType === 1 ? 0 : localFwd;
    const desiredLocalStrafe = p.landingType === 1 ? 0 : localStrafe;

    // Ramp velocity toward desired velocity clamped by ground (lerped run/sneak) or air accel.
    const maxAccel = onGroundBefore
      ? Math.fround(
          Math.fround(this.sneakAccelPerTick * startCrouchScale) +
            Math.fround(this.groundAccelPerTick * invC),
        )
      : this.airAccelPerTick;

    if (onGroundBefore && p.groundNz > 0.0001) {
      // Grounded tangent-plane projection & asymmetric slope scaling (FUN_00510ff0).
      const desiredSpeed = Math.fround(Math.hypot(desiredLocalFwd, desiredLocalStrafe));
      let dirX = desiredVx;
      let dirY = desiredVy;
      let dirZ = -(dirX * p.groundNx + dirY * p.groundNy) / p.groundNz || 0;
      const dirLen = Math.hypot(dirX, dirY, dirZ);
      if (dirLen >= 0.0001) {
        dirX = Math.fround(dirX / dirLen);
        dirY = Math.fround(dirY / dirLen);
        dirZ = Math.fround(dirZ / dirLen);
      } else {
        dirX = 0;
        dirY = 0;
        dirZ = 0;
      }

      const scaledSpeed = Math.fround(desiredSpeed * Math.fround(computeSlopeSpeedScale(dirZ, cfg)));
      const targetVx = Math.fround(dirX * scaledSpeed);
      const targetVy = Math.fround(dirY * scaledSpeed);
      const targetVz = Math.fround(dirZ * scaledSpeed);

      const dvx = Math.fround(targetVx - p.vx);
      const dvy = Math.fround(targetVy - p.vy);
      const dvz = Math.fround(targetVz - p.vz);
      const dvLen = Math.hypot(dvx, dvy, dvz);
      if (dvLen <= maxAccel) {
        p.vx = targetVx;
        p.vy = targetVy;
        p.vz = targetVz;
      } else if (dvLen > 0) {
        const scale = Math.fround(maxAccel / dvLen);
        p.vx = Math.fround(p.vx + Math.fround(dvx * scale));
        p.vy = Math.fround(p.vy + Math.fround(dvy * scale));
        p.vz = Math.fround(p.vz + Math.fround(dvz * scale));
      }
    } else if (onGroundBefore && p.groundNz <= 0.0001) {
      // Vertical-plane climbing movement branch (FUN_00510ff0 0x00511050..0x00511150).
      // Project the 3D aim vector onto the ladder tangent plane to form (fwdVec, leftVec).
      const nx = p.groundNx;
      const ny = p.groundNy;
      const nz = p.groundNz;
      const cosP = Math.fround(Math.cos(p.pitch));
      const sinP = Math.fround(Math.sin(p.pitch));
      const aimX = Math.fround(cosP * cosY);
      const aimY = Math.fround(cosP * sinY);
      const aimZ = sinP;

      const aimDotN = aimX * nx + aimY * ny + aimZ * nz;
      let fwdX = aimX - aimDotN * nx;
      let fwdY = aimY - aimDotN * ny;
      let fwdZ = aimZ - aimDotN * nz;
      let fwdLen = Math.hypot(fwdX, fwdY, fwdZ);
      if (fwdLen < 1e-4) {
        // Fallback: project world-up (0, 0, 1) onto the ladder plane.
        fwdX = -nz * nx;
        fwdY = -nz * ny;
        fwdZ = 1 - nz * nz;
        fwdLen = Math.hypot(fwdX, fwdY, fwdZ);
      }
      if (fwdLen >= 1e-4) {
        fwdX /= fwdLen;
        fwdY /= fwdLen;
        fwdZ /= fwdLen;
      } else {
        fwdX = 0;
        fwdY = 0;
        fwdZ = 1;
      }

      // leftVec = normalize(cross(n, fwdVec))
      let leftX = ny * fwdZ - nz * fwdY;
      let leftY = nz * fwdX - nx * fwdZ;
      let leftZ = nx * fwdY - ny * fwdX;
      const leftLen = Math.hypot(leftX, leftY, leftZ);
      if (leftLen >= 1e-4) {
        leftX /= leftLen;
        leftY /= leftLen;
        leftZ /= leftLen;
      } else {
        leftX = 0;
        leftY = 0;
        leftZ = 0;
      }

      const rawX = fwdX * desiredLocalFwd + leftX * desiredLocalStrafe;
      const rawY = fwdY * desiredLocalFwd + leftY * desiredLocalStrafe;
      const rawZ = fwdZ * desiredLocalFwd + leftZ * desiredLocalStrafe;
      const rawLen = Math.hypot(rawX, rawY, rawZ);
      const desiredSpeed = Math.fround(Math.hypot(desiredLocalFwd, desiredLocalStrafe));

      let dirX = 0;
      let dirY = 0;
      let dirZ = 0;
      if (rawLen >= 0.0001) {
        dirX = Math.fround(rawX / rawLen);
        dirY = Math.fround(rawY / rawLen);
        dirZ = Math.fround(rawZ / rawLen);
      }

      const scaledSpeed = Math.fround(desiredSpeed * Math.fround(computeSlopeSpeedScale(dirZ, cfg)));
      const targetVx = Math.fround(dirX * scaledSpeed);
      const targetVy = Math.fround(dirY * scaledSpeed);
      const targetVz = Math.fround(dirZ * scaledSpeed);

      const dvx = Math.fround(targetVx - p.vx);
      const dvy = Math.fround(targetVy - p.vy);
      const dvz = Math.fround(targetVz - p.vz);
      const dvLen = Math.hypot(dvx, dvy, dvz);
      if (dvLen <= maxAccel) {
        p.vx = targetVx;
        p.vy = targetVy;
        p.vz = targetVz;
      } else if (dvLen > 0) {
        const scale = Math.fround(maxAccel / dvLen);
        p.vx = Math.fround(p.vx + Math.fround(dvx * scale));
        p.vy = Math.fround(p.vy + Math.fround(dvy * scale));
        p.vz = Math.fround(p.vz + Math.fround(dvz * scale));
      }
    } else {
      // Airborne branch of FUN_00510ff0: 2D horizontal velocity ramp, then
      // subtract gravity (-_DAT_005ad5bc) BEFORE collision sweep.
      const dvx = Math.fround(desiredVx - p.vx);
      const dvy = Math.fround(desiredVy - p.vy);
      const dvLen = Math.hypot(dvx, dvy);
      if (dvLen <= maxAccel) {
        p.vx = desiredVx;
        p.vy = desiredVy;
      } else if (dvLen > 0) {
        const scale = Math.fround(maxAccel / dvLen);
        p.vx = Math.fround(p.vx + Math.fround(dvx * scale));
        p.vy = Math.fround(p.vy + Math.fround(dvy * scale));
      }
      if (p.airborne) {
        p.vz = Math.fround(p.vz - GRAVITY_PER_TICK_SQ);
      }
    }

    const preSweepVx = p.vx;
    const preSweepVy = p.vy;
    const preSweepVz = p.vz;

    // Ramp crouch transition factor puVar4[0x143] by bipd+0x4cc (1/6) per tick (FUN_0050eff0).
    let nextCrouchScale = startCrouchScale;
    let deltaCrouchScale = 0;
    if (crouching) {
      const rem = Math.fround(1.0 - startCrouchScale);
      if (rem <= cfg.crouchTransitionPerTick) {
        nextCrouchScale = 1.0;
        deltaCrouchScale = rem;
      } else {
        nextCrouchScale = Math.fround(startCrouchScale + cfg.crouchTransitionPerTick);
        deltaCrouchScale = cfg.crouchTransitionPerTick;
      }
    } else {
      const rem = Math.fround(-startCrouchScale);
      if (rem >= -cfg.crouchTransitionPerTick) {
        nextCrouchScale = 0.0;
        deltaCrouchScale = rem;
      } else {
        nextCrouchScale = Math.fround(startCrouchScale - cfg.crouchTransitionPerTick);
        deltaCrouchScale = Math.fround(-cfg.crouchTransitionPerTick);
      }
    }
    p.crouchScale = nextCrouchScale;

    // Airborne crouch-jump height offset (local_614 in FUN_0050eff0).
    const local614 =
      p.airborne && Math.abs(deltaCrouchScale) > 0.01
        ? Math.fround(Math.fround(cfg.standingHeight - cfg.crouchHeight) * deltaCrouchScale)
        : 0;

    // Step 3: Unified 3D sweep with local614 folded into sweepDisp.z using the
    // start-of-tick pillHeight, then subtract local614 back out of p.vz.
    // When grounded (onGroundBefore), subtract DAT_0056b088 (0.0078125f = 1/128)
    // along n_ground BEFORE calling resolvePillCollision (haloceded.exe FUN_00510ff0
    // 0x00511681). This presses the capsule into walkable slopes on downhill ticks so
    // it stays grounded cleanly, while naturally carrying -0.0078125 * n_ground into
    // outVel/outPos when walking off a ledge and hitting nothing.
    const stickBiasX = onGroundBefore ? Math.fround(p.groundNx * GROUND_STICK_BIAS) : 0;
    const stickBiasY = onGroundBefore ? Math.fround(p.groundNy * GROUND_STICK_BIAS) : 0;
    const stickBiasZ = onGroundBefore ? Math.fround(p.groundNz * GROUND_STICK_BIAS) : 0;
    const sweepDisp = {
      x: Math.fround(p.vx - stickBiasX),
      y: Math.fround(p.vy - stickBiasY),
      z: Math.fround(Math.fround(p.vz + local614) - stickBiasZ),
    };

    let lastHits: PillHit[] = [];
    let lastFloorSample: FloorSample | null = null;

    if (this.floorSampler) {
      const dynamicCapsules: DynamicCapsuleObstacle[] = [];
      for (const other of this.players.values()) {
        if (other.playerIndex === p.playerIndex || other.dead || other.vehicleId !== null) continue;
        const otherHeight = Math.fround(
          cfg.standingHeight +
            Math.fround(Math.fround(cfg.crouchHeight - cfg.standingHeight) * Math.fround(other.crouchScale)),
        );
        dynamicCapsules.push({
          x: other.position.x,
          y: other.position.y,
          z: other.position.z,
          radius: cfg.bipedRadius,
          height: otherHeight,
          objectId: other.objectIndex,
        });
      }

      const pillRes = this.floorSampler.resolvePillCollisionSwept(
        prevPos,
        sweepDisp,
        cfg.bipedRadius,
        pillHeight,
        true,
        dynamicCapsules.length > 0 ? dynamicCapsules : undefined,
      );
      lastHits = pillRes.hits;

      const nextX = Math.fround(pillRes.x);
      const nextY = Math.fround(pillRes.y);
      const nextZ = Math.fround(pillRes.z);
      p.position.x = nextX;
      p.position.y = nextY;
      p.position.z = nextZ;

      const cvx = Math.fround(pillRes.outVx);
      const cvy = Math.fround(pillRes.outVy);
      const cvz = Math.fround(Math.fround(pillRes.outVz) - local614);
      p.vx = Math.abs(cvx) < 1e-7 ? 0 : cvx;
      p.vy = Math.abs(cvy) < 1e-7 ? 0 : cvy;
      p.vz = Math.abs(cvz) < 1e-7 ? 0 : cvz;

      // Grounded contact selection matching haloceded.exe FUN_00510ff0 (0x00511e00..0x005120a8):
      // Prefer walkable contacts (hit.nz >= MAX_WALKABLE_NORMAL_Z) or climbable surfaces
      // ((hit.surfaceFlags & 0x04) !== 0) with pushDot <= 0.5.
      const moveLen2D = Math.hypot(desiredVx, desiredVy);
      const hasMoveDir2D = moveLen2D >= 0.0001;
      const desiredDirX = hasMoveDir2D ? desiredVx / moveLen2D : 0;
      const desiredDirY = hasMoveDir2D ? desiredVy / moveLen2D : 0;

      let bestWalkable: PillHit | null = null;
      let bestScore = -Infinity;
      let bestIsClimbable = false;
      for (const hit of lastHits) {
        const isClimbable = ((hit.surfaceFlags ?? 0) & SURFACE_FLAG_CLIMBABLE) !== 0;
        if (isClimbable) {
          const pushDot = desiredDirX * hit.nx + desiredDirY * hit.ny;
          if (pushDot > 0.5) {
            continue;
          }
        } else if (hit.nz < cfg.maxWalkableNormalZ) {
          continue;
        }
        if (hasMoveDir2D) {
          const score = -(p.vx * hit.nx + p.vy * hit.ny + p.vz * hit.nz);
          if (
            !bestWalkable ||
            (isClimbable && !bestIsClimbable) ||
            (isClimbable === bestIsClimbable && score > bestScore)
          ) {
            bestWalkable = hit;
            bestScore = score;
            bestIsClimbable = isClimbable;
          }
        } else if (
          !bestWalkable ||
          (isClimbable && !bestIsClimbable) ||
          (isClimbable === bestIsClimbable && hit.nz > bestWalkable.nz)
        ) {
          bestWalkable = hit;
          bestIsClimbable = isClimbable;
        }
      }

      if (bestWalkable) {
        p.airborne = false;
        p.groundNx = Math.fround(bestWalkable.nx);
        p.groundNy = Math.fround(bestWalkable.ny);
        p.groundNz = Math.fround(bestWalkable.nz);
        p.floorZ = nextZ;
      } else {
        p.airborne = true;
        p.groundNx = 0;
        p.groundNy = 0;
        p.groundNz = 1;
        const below = this.floorSampler.sampleFloorZ(nextX, nextY, nextZ);
        p.floorZ = below !== null ? below : -Infinity;
      }

      if (process.env.DEBUG_COLLISION === "1") {
        lastFloorSample = this.floorSampler.sampleFloor(
          nextX,
          nextY,
          prevPos.z,
          undefined,
          cfg.maxWalkableNormalZ,
        );
      }
    } else {
      // No floorSampler (infinite flat plane test mode): do not carry the
      // DAT_0056b088 pre-sweep ground-stick bias into persistent velocity.
      p.position.x = Math.fround(prevPos.x + p.vx);
      p.position.y = Math.fround(prevPos.y + p.vy);
      if (p.airborne) {
        p.position.z = Math.fround(prevPos.z + Math.fround(p.vz + local614));
      }
      p.vz = Math.fround(p.vz);

      if (p.airborne && p.position.z <= p.floorZ) {
        p.position.z = Math.fround(p.floorZ);
        p.vz = 0;
        p.airborne = false;
      } else if (!p.airborne) {
        p.position.z = Math.fround(p.floorZ);
      }
    }

    // Landing recovery trigger (FUN_00510ac0) and tick-down (FUN_00510bb0).
    if (!onGroundBefore && !p.airborne) {
      const impactSpeed = Math.max(
        0,
        -(preSweepVx * p.groundNx + preSweepVy * p.groundNy + preSweepVz * p.groundNz),
      );
      if (impactSpeed >= this.softLandingVelocity) {
        if (impactSpeed < this.hardLandingVelocity) {
          const den = this.hardLandingVelocity - this.softLandingVelocity;
          if (den > 0) {
            const t = Math.min(1, Math.max(0, (impactSpeed - this.softLandingVelocity) / den));
            p.landingType = 0;
            p.landingTimer = 0;
            p.landingDuration = Math.trunc(this.softLandingMaxDurationTicks * t);
          }
        } else {
          const den = this.maxFallVelocity - this.hardLandingVelocity;
          if (den > 0) {
            const t = Math.min(1, Math.max(0, (impactSpeed - this.hardLandingVelocity) / den));
            p.landingType = 1;
            p.landingTimer = 0;
            p.landingDuration = Math.trunc(this.hardLandingMaxDurationTicks * t);
          }
        }
      }

      // Fall damage (FUN_00510510)
      if (impactSpeed > cfg.fallDamageMinVelPerTick) {
        const den = cfg.fallDamageHarmfulVelPerTick - cfg.fallDamageMinVelPerTick;
        const scale = den > 0
          ? Math.min(1, Math.max(0, (impactSpeed - cfg.fallDamageMinVelPerTick) / den))
          : 1;
        const damage = (1 - scale) * cfg.fallingDamageLower + cfg.fallingDamageUpperMin * scale;
        this.applyDamage(p, damage, { cause: "fall" });
      } else if (preSweepVz < -cfg.fallDamageMaxVelPerTick) {
        this.applyDamage(p, cfg.distanceDamageLower, { cause: "distance" });
      }
    } else if (!p.airborne && p.landingType !== -1) {
      p.landingTimer += 1;
      if (p.landingTimer >= p.landingDuration) {
        p.landingType = -1;
      }
    }
    if (!p.airborne && p.landingType !== -1 && p.landingDuration <= 0) {
      p.landingType = -1;
    }

    if (p.dead) {
      p.inputTickCounter += 1;
      p.remoteSeq = (p.remoteSeq + 1) & 0x0f;
      return p;
    }

    // Per-tick shield recharge (coll+0x10c delay, coll+0x110 duration)
    p.ticksSinceShieldDamage += 1;
    p.ticksSinceBodyDamage += 1;
    if ((this.gameVariant.flags & UNIVERSAL_FLAG_NO_SHIELDS) === 0 && p.shieldVitality < 1.0) {
      if (p.shieldRechargeDelay > 0) {
        p.shieldRechargeDelay -= 1;
      } else if (cfg.shieldRechargeTimeTicks > 0) {
        p.shieldVitality = Math.min(
          1.0,
          Math.fround(p.shieldVitality + 1.0 / cfg.shieldRechargeTimeTicks),
        );
        if (p.shieldVitality > 0) {
          p.damageFlags &= ~0x08;
        }
        const hitFull = p.shieldVitality >= 1.0 && p.lastSyncedShieldVitality < 1.0;
        const periodicDue =
          p.ticksSinceShieldDamage % SHIELD_SYNC_INTERVAL_TICKS === 0 &&
          p.shieldVitality !== p.lastSyncedShieldVitality;
        if (hitFull || periodicDue) {
          p.lastSyncedShieldVitality = p.shieldVitality;
          p.lastSyncedBodyVitality = Math.max(0, p.bodyVitality);
          p.vitalityDirty = false;
          this.pendingEvents.push({
            type: "vitality",
            playerIndex: p.playerIndex,
            objectIndex: p.objectIndex,
            bodyVitality: Math.max(0, p.bodyVitality),
            shieldVitality: p.shieldVitality,
            damageFlags: p.damageFlags,
          });
        }
      }
    } else if (p.vitalityDirty) {
      p.lastSyncedShieldVitality = p.shieldVitality;
      p.lastSyncedBodyVitality = Math.max(0, p.bodyVitality);
      p.vitalityDirty = false;
      this.pendingEvents.push({
        type: "vitality",
        playerIndex: p.playerIndex,
        objectIndex: p.objectIndex,
        bodyVitality: Math.max(0, p.bodyVitality),
        shieldVitality: p.shieldVitality,
        damageFlags: p.damageFlags,
      });
    }

    // Step 4: Uncrouch headroom check (outputFlags & 4 in FUN_00510ff0).
    // When crouchScale != 0 and crouch is released, verify standing-height clearance
    // against ceiling geometry. If blocked, stay crouched and skip jump step.
    let crouchBlocked = false;
    if (p.crouchScale !== 0 && !crouching && this.floorSampler) {
      if (
        !this.floorSampler.hasStandingHeadroom(
          p.position,
          cfg.bipedRadius,
          cfg.standingHeight,
        )
      ) {
        crouchBlocked = true;
        p.crouchScale = startCrouchScale;
      }
    }
    p.crouchBlocked = crouchBlocked;

    // Jump initiation runs AFTER integration & headroom check
    // (FUN_0050eff0 -> FUN_00510cb0 -> FUN_00510d10).
    // Skipped when crouchBlocked (outputFlags & 4).
    const jumpPressed = (p.controlFlags & CONTROL_FLAG_JUMP) !== 0;
    if (!crouchBlocked && !p.airborne) {
      if (p.jumpTimer < 127) {
        p.jumpTimer += 1;
      }
      if (jumpPressed && p.jumpTimer > JUMP_COOLDOWN_TICKS) {
        // FUN_00510d10: apply (jumpVel - dot(v, up)) * up along the object's up vector
        // obj+0x80..88 = (0, 0, 1) for a biped — NOT the ground surface normal.
        if (p.vz < cfg.jumpVelocityPerTick) {
          p.vz = cfg.jumpVelocityPerTick;
        }
        p.airborne = true;
        p.jumpTimer = 0;
      }
    }
    p.wasJumpPressed = jumpPressed;

    // Teleporter update (`FUN_0045cf60`, docs/physics/08_teleporters.md §4.5)
    this.updatePlayerTeleporters(p);

    // Powerup timers & auto-pickups
    this.updatePlayerPowerupsAndPickups(p);

    // Combat input update (firing, reload, weapon swap, melee, grenade throw)
    this.stepPlayerCombat(p);
    if ((p.controlFlags & CONTROL_FLAG_PRIMARY_TRIGGER) !== 0 && p.camoTimer > 0) {
      const active = p.weapons[p.weaponIndex];
      const dmg = active?.def.projectile?.damageEffect?.activeCamoDamage ?? 0.25;
      p.camoLevel = Math.fround(Math.max(0.0, p.camoLevel - (dmg > 0 ? dmg : 1.0)));
      p.camoVisibility = Math.fround(Math.max(0.05, 1.0 - p.camoLevel));
    }
    this.stepGametypeRulesForPlayer(p);
    p.prevControlFlags = p.controlFlags;

    p.inputTickCounter += 1;
    p.remoteSeq = (p.remoteSeq + 1) & 0x0f;

    if (process.env.DEBUG_COLLISION === "1") {
      const floorSrc = lastFloorSample?.source ?? "none";
      if (
        lastHits.length > 0 ||
        floorSrc.startsWith("scen:") ||
        crouchBlocked ||
        p.airborne ||
        p.airborne === onGroundBefore
      ) {
        const floorNz = lastFloorSample ? lastFloorSample.nz.toFixed(3) : "n/a";
        const floorZ = lastFloorSample ? lastFloorSample.z.toFixed(3) : p.floorZ.toFixed(3);
        const hitStr = lastHits
          .map(
            (h) =>
              `${h.source ?? "?"} n=(${h.nx.toFixed(2)},${h.ny.toFixed(2)},${h.nz.toFixed(2)}) int=${h.isInterior ? 1 : 0}`,
          )
          .join(", ");
        console.log(
          `[COLL] tick=${p.inputTickCounter} pos=(${p.position.x.toFixed(3)},${p.position.y.toFixed(3)},${p.position.z.toFixed(3)}) vel=(${p.vx.toFixed(4)},${p.vy.toFixed(4)},${p.vz.toFixed(4)}) crouch=${p.crouchScale.toFixed(2)} air=${p.airborne ? 1 : 0} floor=${floorSrc}(nz=${floorNz},z=${floorZ}) hits=[${hitStr}]`,
        );
      }
    }

    return p;
  }

  /**
   * Per-tick teleporter update matching retail `haloceded.exe` `FUN_0045cf60`
   * (`docs/physics/08_teleporters.md` §4.5).
   */
  private updatePlayerTeleporters(p: PlayerWorldState): void {
    if (p.teleporterBlockedCooldown > 0) {
      p.teleporterBlockedCooldown -= 1;
    }
    const flags = this.teleporters;
    if (flags.length === 0) {
      return;
    }

    // 1. Spatial clearance (1.0 wu sphere): clear lastTeleportFlag once player leaves.
    if (p.lastTeleportFlag !== -1) {
      const prev = flags.find((f) => f.index === p.lastTeleportFlag);
      if (!prev) {
        p.lastTeleportFlag = -1;
      } else {
        const dx = p.position.x - prev.x;
        const dy = p.position.y - prev.y;
        const dz = p.position.z - prev.z;
        if (dx * dx + dy * dy + dz * dz > 1.0) {
          p.lastTeleportFlag = -1;
        }
      }
    }

    // 2. Entrance trigger (0.5 wu 3D sphere, distSq <= 0.25): first type === 6 match.
    let src: TeleporterFlag | null = null;
    for (let i = 0; i < flags.length; i++) {
      const f = flags[i];
      if (f.type !== NETGAME_FLAG_TELEPORT_FROM) {
        continue;
      }
      const dx = p.position.x - f.x;
      const dy = p.position.y - f.y;
      const dz = p.position.z - f.z;
      if (dx * dx + dy * dy + dz * dz <= 0.25) {
        src = f;
        break;
      }
    }
    if (!src || src.index === p.lastTeleportFlag) {
      return;
    }

    // 3. Exit lookup: first type === 7 flag with matching channel.
    let dst: TeleporterFlag | null = null;
    for (let i = 0; i < flags.length; i++) {
      const f = flags[i];
      if (f.type === NETGAME_FLAG_TELEPORT_TO && f.channel === src.channel) {
        dst = f;
        break;
      }
    }
    if (!dst) {
      return;
    }

    // 4. Exit occupancy check (no telefrag): cylinder/capsule overlap against other players.
    const r = this.physics.bipedRadius;
    const minDistHorizSq = (2 * r) * (2 * r);
    const pHeight = Math.fround(
      this.physics.standingHeight +
        Math.fround(this.physics.crouchHeight - this.physics.standingHeight) * p.crouchScale,
    );
    for (const other of this.players.values()) {
      if (other.playerIndex === p.playerIndex || other.dead) {
        continue;
      }
      const dx = other.position.x - dst.x;
      const dy = other.position.y - dst.y;
      if (dx * dx + dy * dy > minDistHorizSq) {
        continue;
      }
      const oHeight = Math.fround(
        this.physics.standingHeight +
          Math.fround(this.physics.crouchHeight - this.physics.standingHeight) * other.crouchScale,
      );
      if (other.position.z + oHeight >= dst.z && dst.z + pHeight >= other.position.z) {
        if (p.teleporterBlockedCooldown === 0) {
          p.teleporterBlockedCooldown = 120;
        }
        return; // Blocked exit: do not telefrag
      }
    }

    // 4b. Exit occupancy check against live vehicles (FUN_004efd80(0x200380, ...)).
    for (const veh of this.vehicles.values()) {
      const vehRadius = veh.def.name.includes("scorpion") ? 1.8 : 1.1;
      const minVehDistSq = (vehRadius + r) * (vehRadius + r);
      const dx = veh.position.x - dst.x;
      const dy = veh.position.y - dst.y;
      if (dx * dx + dy * dy <= minVehDistSq) {
        const dz = Math.abs(veh.position.z - dst.z);
        if (dz <= pHeight + 1.0) {
          if (p.teleporterBlockedCooldown === 0) {
            p.teleporterBlockedCooldown = 120;
          }
          return; // Blocked exit by vehicle
        }
      }
    }

    // 5. Teleport & facing delta; preserve velocity, airborne, ground normal, landingType.
    p.position.x = Math.fround(dst.x);
    p.position.y = Math.fround(dst.y);
    p.position.z = Math.fround(dst.z);
    p.yaw = Math.fround(p.yaw + (dst.facing - src.facing));

    // 6. Anti-loop record (1.0 wu sphere): first type === 6 flag within distSq <= 1.0 of dst.
    let nearestReturn = -1;
    for (let i = 0; i < flags.length; i++) {
      const f = flags[i];
      if (f.type !== NETGAME_FLAG_TELEPORT_FROM) {
        continue;
      }
      const dx = dst.x - f.x;
      const dy = dst.y - f.y;
      const dz = dst.z - f.z;
      if (dx * dx + dy * dy + dz * dz <= 1.0) {
        nearestReturn = f.index;
        break;
      }
    }
    p.lastTeleportFlag = nearestReturn;
  }

  /**
   * Drains and returns all queued lifecycle events in emission order.
   */
  drainEvents(): WorldLifecycleEvent[] {
    if (this.pendingEvents.length === 0) {
      return [];
    }
    return this.pendingEvents.splice(0, this.pendingEvents.length);
  }

  private createDefaultLoadout(): WeaponRuntimeState[] {
    const out: WeaponRuntimeState[] = [];
    for (const name of this.defaultLoadout) {
      const def = this.combatConfig.weapons[name] ?? DEFAULT_COMBAT_CONFIG.weapons[name];
      if (!def) continue;
      out.push({
        objectIndex: this.allocateObjectIndex(),
        definitionIndex: def.datum,
        def,
        roundsLoaded: def.isBattery ? 0 : def.magSize,
        roundsReserve: def.isBattery ? 0 : Math.max(0, def.magInitial - def.magSize),
        heat: 0,
        age: def.isBattery ? 1 : 0,
        reloadTimer: 0,
        fireCooldown: 0,
      });
    }
    return out;
  }

  private getPillHeight(p: PlayerWorldState): number {
    const cfg = this.physics;
    return Math.fround(
      cfg.standingHeight +
        Math.fround(Math.fround(cfg.crouchHeight - cfg.standingHeight) * Math.fround(p.crouchScale)),
    );
  }

  stepPlayerCombat(p: PlayerWorldState): void {
    if (p.dead) return;
    const prev = p.prevControlFlags;
    const cur = p.controlFlags;
    const rising = (mask: number) => (cur & mask) !== 0 && (prev & mask) === 0;

    if (p.meleeCooldown > 0) p.meleeCooldown -= 1;

    // Tick active weapon cooldowns/reload and cool down inactive weapons
    for (let i = 0; i < p.weapons.length; i++) {
      const w = p.weapons[i];
      if (w.fireCooldown > 0) w.fireCooldown -= 1;
      if (w.heat > 0) w.heat = Math.max(0, w.heat - 0.015);
      if (w.reloadTimer > 0) {
        w.reloadTimer -= 1;
        if (w.reloadTimer === 0 && !w.def.isBattery) {
          const needed = w.def.magSize - w.roundsLoaded;
          const transfer = Math.min(needed, w.roundsReserve);
          w.roundsLoaded += transfer;
          w.roundsReserve -= transfer;
        }
      }
    }

    // Exchange weapon (rising edge) — cancels any in-progress reload
    if (rising(CONTROL_FLAG_EXCHANGE_WEAPON) && p.weapons.length > 1) {
      const curWeapon = p.weapons[p.weaponIndex];
      if (curWeapon) curWeapon.reloadTimer = 0;
      p.weaponIndex = (p.weaponIndex + 1) % p.weapons.length;
      const nextWeapon = p.weapons[p.weaponIndex];
      if (nextWeapon) {
        this.pendingEvents.push({
          type: "weapon_swapped",
          playerIndex: p.playerIndex,
          objectIndex: p.objectIndex,
          activeSlot: p.weaponIndex,
          weaponObjectId: nextWeapon.objectIndex,
          replacedWeaponObjectId: curWeapon ? curWeapon.objectIndex : 0,
        });
      }
    }

    const active = p.weapons[p.weaponIndex];
    if (active) {
      // Reload
      if (
        (cur & CONTROL_FLAG_RELOAD) !== 0 &&
        !active.def.isBattery &&
        active.reloadTimer <= 0 &&
        active.roundsLoaded < active.def.magSize &&
        active.roundsReserve > 0
      ) {
        const reloadSec = active.def.chamberTimeSec > 0 ? active.def.chamberTimeSec : 1.0;
        active.reloadTimer = Math.max(1, Math.round(reloadSec * 30));
      }

      // Primary trigger (fire / Plasma Pistol charge-shot)
      const hasChargedTrigger =
        active.def.isBattery && (active.def.triggers?.length ?? 0) > 1;
      const holdingPrimary = (cur & CONTROL_FLAG_PRIMARY_TRIGGER) !== 0;
      const releasedPrimary =
        (cur & CONTROL_FLAG_PRIMARY_TRIGGER) === 0 &&
        (prev & CONTROL_FLAG_PRIMARY_TRIGGER) !== 0;

      if (hasChargedTrigger) {
        if (holdingPrimary && active.fireCooldown <= 0 && active.reloadTimer <= 0) {
          const canCharge = active.heat < 1.0 && active.age > 0;
          if (canCharge) {
            active.chargeTicks = (active.chargeTicks ?? 0) + 1;
          }
        } else if (releasedPrimary && (active.chargeTicks ?? 0) > 0) {
          const charged = (active.chargeTicks ?? 0) >= 30;
          active.chargeTicks = 0;
          if (active.fireCooldown <= 0 && active.reloadTimer <= 0 && active.heat < 1.0 && active.age > 0) {
            this.fireWeapon(p, active, charged ? 1 : 0);
          }
        }
      } else if (
        holdingPrimary &&
        active.fireCooldown <= 0 &&
        active.reloadTimer <= 0
      ) {
        const canFire = active.def.isBattery ? active.heat < 1.0 && active.age > 0 : active.roundsLoaded > 0;
        if (canFire) {
          this.fireWeapon(p, active, 0);
        }
      }
    }

    // Melee (rising edge)
    if (rising(CONTROL_FLAG_MELEE) && p.meleeCooldown <= 0) {
      this.performMelee(p, active);
    }

    // Grenade throw (rising edge on secondary_trigger or grenade)
    if (rising(CONTROL_FLAG_SECONDARY_TRIGGER) || rising(CONTROL_FLAG_GRENADE)) {
      this.throwGrenade(p);
    }
  }

  private fireWeapon(p: PlayerWorldState, w: WeaponRuntimeState, triggerIndex = 0): void {
    const def = w.def;
    const trg =
      triggerIndex > 0 && def.triggers && def.triggers[triggerIndex]
        ? def.triggers[triggerIndex]
        : null;
    const projDatum = trg ? trg.projectileDatum : def.projectileDatum;
    const projDef =
      (trg ? trg.projectile : def.projectile) ??
      this.combatConfig.projectilesByDatum.get(projDatum) ??
      DEFAULT_COMBAT_CONFIG.projectilesByDatum.get(projDatum);
    if (!projDef) return;

    const rpsMin = trg ? trg.rpsMin : def.rpsMin;
    const rpsMax = trg ? trg.rpsMax : def.rpsMax;
    const rps = rpsMax > 0 ? rpsMax : rpsMin > 0 ? rpsMin : 1.0;
    w.fireCooldown = Math.max(1, Math.round(30 / rps));
    if (def.isBattery) {
      const heatCost = triggerIndex > 0 ? 0.5 : 0.08;
      const ageCost = triggerIndex > 0 ? 0.1 : 0.005;
      w.heat = Math.min(1.0, w.heat + heatCost);
      w.age = Math.max(0, w.age - ageCost);
    } else {
      w.roundsLoaded = Math.max(0, w.roundsLoaded - 1);
    }

    const eye = this.getPlayerEyePosition(p);
    const count = Math.max(1, trg ? trg.projectilesPerShot : def.projectilesPerShot);
    const err = Math.max(
      0,
      trg ? (trg.err > 0 ? trg.err : trg.minErr) : def.err > 0 ? def.err : def.minErr,
    );
    const speed = projDef.initialVelocity;

    for (let i = 0; i < count; i++) {
      // Deterministic spread when count > 1, small/zero spread for single shots
      const yawJitter = count > 1 ? ((i / (count - 1)) * 2 - 1) * err * 0.5 : 0;
      const pitchJitter = count > 1 ? (((i % 3) - 1) * err * 0.3) : 0;
      const yaw = p.yaw + yawJitter;
      const pitch = p.pitch + pitchJitter;
      const cosP = Math.cos(pitch);
      const dirX = Math.cos(yaw) * cosP;
      const dirY = Math.sin(yaw) * cosP;
      const dirZ = Math.sin(pitch);

      this.activeProjectiles.push({
        id: this.nextProjectileId++,
        ownerIndex: p.playerIndex,
        def: projDef,
        position: { x: eye.x, y: eye.y, z: eye.z },
        velocity: {
          x: Math.fround(dirX * speed),
          y: Math.fround(dirY * speed),
          z: Math.fround(dirZ * speed),
        },
        ageTicks: 0,
        fuseTicks: -1,
        bounced: false,
        stuckToPlayerIndex: null,
        stuckOffset: { x: 0, y: 0, z: 0 },
      });
    }
  }

  performMelee(p: PlayerWorldState, w?: WeaponRuntimeState): PlayerWorldState | null {
    p.meleeCooldown = MELEE_COOLDOWN_TICKS;
    const eye = this.getPlayerEyePosition(p);
    const fwd = this.aimNormal(p);
    const meleeRadius =
      w?.def.meleeDamageEffect && w.def.meleeDamageEffect.radiusMax > 0
        ? w.def.meleeDamageEffect.radiusMax
        : 0.5;
    const end = {
      x: eye.x + fwd.x * MELEE_REACH,
      y: eye.y + fwd.y * MELEE_REACH,
      z: eye.z + fwd.z * MELEE_REACH,
    };

    let bestVictim: PlayerWorldState | null = null;
    let bestT = Infinity;
    for (const victim of this.players.values()) {
      if (victim.playerIndex === p.playerIndex || victim.dead) continue;
      const hit = this.rayCapsuleHit(eye, end, victim, meleeRadius);
      if (hit && hit.t < bestT) {
        bestT = hit.t;
        bestVictim = victim;
      }
    }
    if (!bestVictim) {
      this.pendingEvents.push({
        type: "melee_attack",
        playerIndex: p.playerIndex,
        objectIndex: p.objectIndex,
        victimId: null,
        isBackSmack: false,
      });
      return null;
    }

    // Retail FUN_0051dc10: dot((victim.pos - attacker.pos), victim.aim) > 0.0f (90° rear hemisphere)
    const toVictimX = bestVictim.position.x - p.position.x;
    const toVictimY = bestVictim.position.y - p.position.y;
    const victimFwdX = Math.cos(bestVictim.yaw);
    const victimFwdY = Math.sin(bestVictim.yaw);
    const dot = toVictimX * victimFwdX + toVictimY * victimFwdY;
    const isBackSmack = dot > BACK_SMACK_COS_THRESHOLD;

    this.pendingEvents.push({
      type: "melee_attack",
      playerIndex: p.playerIndex,
      objectIndex: p.objectIndex,
      victimId: bestVictim.playerIndex,
      isBackSmack,
    });

    if (isBackSmack) {
      this.applyDamage(bestVictim, 9999, {
        cause: "back_smack",
        attackerIndex: p.playerIndex,
        instantKill: true,
      });
    } else {
      const dmgDef = w?.def.meleeDamageEffect;
      const raw = dmgDef
        ? (dmgDef.upperMin + dmgDef.upperMax) * 0.5
        : 50.0;
      this.applyDamage(bestVictim, raw, {
        cause: "melee",
        attackerIndex: p.playerIndex,
      });
    }
    return bestVictim;
  }

  throwGrenade(p: PlayerWorldState): ActiveProjectile | null {
    const infiniteGrenades = (this.gameVariant.flags & UNIVERSAL_FLAG_INFINITE_GRENADES) !== 0;
    const isPlasma = p.grenadeIndex === 1;
    if (isPlasma) {
      if (!infiniteGrenades && p.grenadeCounts.plasma <= 0) return null;
      if (!infiniteGrenades) p.grenadeCounts.plasma -= 1;
    } else {
      if (!infiniteGrenades && p.grenadeCounts.frag <= 0) return null;
      if (!infiniteGrenades) p.grenadeCounts.frag -= 1;
    }

    const projName = isPlasma
      ? "weapons\\plasma grenade\\plasma grenade"
      : "weapons\\frag grenade\\frag grenade";
    const def =
      this.combatConfig.projectiles[projName] ??
      DEFAULT_COMBAT_CONFIG.projectiles[projName];
    if (!def) return null;

    const eye = this.getPlayerEyePosition(p);
    const dir = this.aimNormal(p);
    const proj: ActiveProjectile = {
      id: this.allocateObjectIndex(),
      ownerIndex: p.playerIndex,
      def,
      position: { x: eye.x, y: eye.y, z: eye.z },
      velocity: {
        x: Math.fround(dir.x * GRENADE_THROW_SPEED + p.vx),
        y: Math.fround(dir.y * GRENADE_THROW_SPEED + p.vy),
        z: Math.fround(dir.z * GRENADE_THROW_SPEED + p.vz),
      },
      ageTicks: 0,
      fuseTicks: -1,
      bounced: false,
      stuckToPlayerIndex: null,
      stuckOffset: { x: 0, y: 0, z: 0 },
    };
    this.activeProjectiles.push(proj);
    this.pendingEvents.push({
      type: "grenade_thrown",
      playerIndex: p.playerIndex,
      objectIndex: p.objectIndex,
      projectileId: proj.id,
      grenadeType: isPlasma ? "plasma" : "frag",
      definitionIndex: def.datum,
      position: { x: proj.position.x, y: proj.position.y, z: proj.position.z },
      velocity: { x: proj.velocity.x, y: proj.velocity.y, z: proj.velocity.z },
    });
    return proj;
  }

  private rayCapsuleHit(
    origin: Vec3,
    end: Vec3,
    victim: PlayerWorldState,
    extraRadius = 0,
  ): { t: number; point: Vec3; isHead: boolean } | null {
    const r = this.physics.bipedRadius + extraRadius;
    const h = this.getPillHeight(victim);
    const z0 = victim.position.z + r; // lower hemisphere center
    const z1 = victim.position.z + Math.max(r, h - r); // upper hemisphere ("head") center
    const dx = end.x - origin.x;
    const dy = end.y - origin.y;
    const dz = end.z - origin.z;
    const rSq = r * r;

    let bestT = Infinity;

    // 1. Cylinder shaft [z0, z1]
    const ox = origin.x - victim.position.x;
    const oy = origin.y - victim.position.y;
    const a2d = dx * dx + dy * dy;
    if (a2d < 1e-10) {
      if (ox * ox + oy * oy <= rSq && origin.z >= z0 && origin.z <= z1) {
        bestT = 0;
      }
    } else {
      const b2d = 2 * (ox * dx + oy * dy);
      const c2d = ox * ox + oy * oy - rSq;
      const disc = b2d * b2d - 4 * a2d * c2d;
      if (disc >= 0) {
        const sqrtDisc = Math.sqrt(disc);
        const t0 = (-b2d - sqrtDisc) / (2 * a2d);
        const t1 = (-b2d + sqrtDisc) / (2 * a2d);
        if (t0 <= 1 && t1 >= 0) {
          const cand = t0 >= 0 ? t0 : 0;
          const hz = origin.z + dz * cand;
          if (hz >= z0 && hz <= z1 && cand < bestT) {
            bestT = cand;
          } else if (t1 >= 0 && t1 <= 1) {
            const hz1 = origin.z + dz * t1;
            if (hz1 >= z0 && hz1 <= z1 && t1 < bestT) {
              bestT = t1;
            }
          }
        }
      }
    }

    // 2. Lower & upper hemisphere caps (true 3D capsule test, S-10)
    const a3d = dx * dx + dy * dy + dz * dz;
    const testSphereCap = (cz: number) => {
      const oz = origin.z - cz;
      if (a3d < 1e-10) {
        if (ox * ox + oy * oy + oz * oz <= rSq && 0 < bestT) {
          bestT = 0;
        }
        return;
      }
      const b = 2 * (ox * dx + oy * dy + oz * dz);
      const c = ox * ox + oy * oy + oz * oz - rSq;
      const disc = b * b - 4 * a3d * c;
      if (disc < 0) return;
      const sqrtDisc = Math.sqrt(disc);
      const t0 = (-b - sqrtDisc) / (2 * a3d);
      const t1 = (-b + sqrtDisc) / (2 * a3d);
      if (t0 >= 0 && t0 <= 1 && t0 < bestT) {
        bestT = t0;
      } else if (t0 < 0 && t1 >= 0 && 0 < bestT) {
        bestT = 0;
      }
    };
    testSphereCap(z0);
    if (z1 > z0 + 1e-6) {
      testSphereCap(z1);
    }

    if (!Number.isFinite(bestT)) return null;
    const hitPoint: Vec3 = {
      x: origin.x + dx * bestT,
      y: origin.y + dy * bestT,
      z: origin.z + dz * bestT,
    };
    // Headshot classified against upper-sphere "head" material volume (coll+0x234)
    const isHead = hitPoint.z >= z1 - 0.05;
    return { t: bestT, point: hitPoint, isHead };
  }

  private applySplashDamage(
    center: Vec3,
    proj: ActiveProjectile,
    visitedIds?: Set<number>,
  ): void {
    const dmgDef = proj.def.damageEffect;
    if (!dmgDef || dmgDef.radiusMax <= 0) return;

    const seen = visitedIds ?? new Set<number>([proj.id]);
    const rMin = Math.max(0, dmgDef.radiusMin);
    const rMax = Math.max(rMin, dmgDef.radiusMax);
    const maxDmg = Math.max(dmgDef.upperMin, dmgDef.upperMax, dmgDef.lowerBound);
    const minDmg = dmgDef.lowerBound;
    const isGrenade = (proj.def.flags & 0x02) !== 0;

    for (const victim of this.players.values()) {
      if (victim.dead || victim.vehicleId !== null) continue;
      const vx = victim.position.x - center.x;
      const vy = victim.position.y - center.y;
      const vz = (victim.position.z + this.getPillHeight(victim) * 0.5) - center.z;
      const dist = Math.hypot(vx, vy, vz);
      if (dist > rMax) continue;

      let dmg = maxDmg;
      if (dist > rMin && rMax > rMin) {
        const frac = (dist - rMin) / (rMax - rMin);
        dmg = maxDmg + (minDmg - maxDmg) * frac;
      }
      const damageDir: Vec3 = dist > 1e-6
        ? { x: vx / dist, y: vy / dist, z: vz / dist }
        : { x: 0, y: 0, z: 1 };
      this.applyDamage(victim, dmg, {
        bypassesShields: dmgDef.bypassesShields,
        cause: isGrenade ? "grenade" : "rocket",
        attackerIndex: proj.ownerIndex,
        damageEffect: dmgDef,
        damageDir,
      });
    }

    // Vehicle splash damage, impulse, and occupant passthrough
    for (const veh of this.vehicles.values()) {
      const vx = veh.position.x - center.x;
      const vy = veh.position.y - center.y;
      const vz = (veh.position.z + 0.5) - center.z;
      const dist = Math.hypot(vx, vy, vz);
      if (dist > rMax) continue;

      let dmg = maxDmg;
      if (dist > rMin && rMax > rMin) {
        const frac = (dist - rMin) / (rMax - rMin);
        dmg = maxDmg + (minDmg - maxDmg) * frac;
      }
      const damageDir: Vec3 = dist > 1e-6
        ? { x: vx / dist, y: vy / dist, z: vz / dist }
        : { x: 0, y: 0, z: 1 };
      this.applyVehicleDamage(veh, dmg, dmgDef, {
        cause: isGrenade ? "grenade" : "rocket",
        attackerIndex: proj.ownerIndex,
        damageDir,
      });
    }

    // Grenade chain-detonation: explode any un-detonated grenade within splash radius
    const chainQueue: ActiveProjectile[] = [];
    for (let k = this.activeProjectiles.length - 1; k >= 0; k--) {
      const other = this.activeProjectiles[k];
      if (seen.has(other.id)) continue;
      if ((other.def.flags & 0x02) === 0) continue; // only grenades
      const dx = other.position.x - center.x;
      const dy = other.position.y - center.y;
      const dz = other.position.z - center.z;
      if (Math.hypot(dx, dy, dz) <= rMax) {
        seen.add(other.id);
        this.activeProjectiles.splice(k, 1);
        chainQueue.push(other);
      }
    }
    for (const other of chainQueue) {
      const otherIsPlasma = (other.def.flags & 0x06) === 0x06;
      this.pendingEvents.push({
        type: "projectile_detonated",
        projectileId: other.id,
        position: { x: other.position.x, y: other.position.y, z: other.position.z },
        grenadeType: otherIsPlasma ? "plasma" : "frag",
      });
      this.applySplashDamage(other.position, other, seen);
    }
  }

  /**
   * Computes `FUN_004dc790` damage knockback impulse:
   * `dir = normalize(damageDir.x, damageDir.y, damageDir.z + 0.45f)`
   * `mag = defaultAccelScale * instAccel * TICK_DT`
   */
  private computeDamageImpulse(
    damageDir: Vec3,
    defaultAccelScale: number,
    instAccel: number,
  ): Vec3 | null {
    if (instAccel <= DAMAGE_IMPULSE_MIN_ACCEL || defaultAccelScale <= DAMAGE_IMPULSE_MIN_ACCEL) {
      return null;
    }
    const dx = damageDir.x;
    const dy = damageDir.y;
    const dz = Math.fround(damageDir.z + DAMAGE_IMPULSE_LIFT_Z);
    const len = Math.hypot(dx, dy, dz);
    if (len <= 1e-6) {
      return null;
    }
    const mag = Math.fround(defaultAccelScale * instAccel * TICK_DT);
    return {
      x: Math.fround((dx / len) * mag),
      y: Math.fround((dy / len) * mag),
      z: Math.fround((dz / len) * mag),
    };
  }

  applyDamageImpulseToBiped(
    p: PlayerWorldState,
    damageDir: Vec3,
    instAccel: number,
  ): Vec3 | null {
    const base = this.computeDamageImpulse(
      damageDir,
      this.physics.defaultAccelerationScale,
      instAccel,
    );
    if (!base) return null;
    // Alive bipeds halve impulse (FUN_0050bfc0)
    const scale = p.dead ? 1.0 : 0.5;
    const imp: Vec3 = {
      x: Math.fround(base.x * scale),
      y: Math.fround(base.y * scale),
      z: Math.fround(base.z * scale),
    };
    p.vx = Math.fround(p.vx + imp.x);
    p.vy = Math.fround(p.vy + imp.y);
    p.vz = Math.fround(p.vz + imp.z);
    p.airborne = true;
    return imp;
  }

  applyDamageImpulseToVehicle(
    v: VehicleWorldState,
    damageDir: Vec3,
    instAccel: number,
    flagsHi = 0,
  ): Vec3 | null {
    const defaultScale = v.def.defaultAccelerationScale ?? 1.0;
    const base = this.computeDamageImpulse(damageDir, defaultScale, instAccel);
    if (!base) return null;
    // Vehicles double impulse when jpt!+0x1c8 & 0x20 is set (FUN_00523c10)
    const scale = (flagsHi & 0x20) !== 0 ? 2.0 : 1.0;
    const imp: Vec3 = {
      x: Math.fround(base.x * scale),
      y: Math.fround(base.y * scale),
      z: Math.fround(base.z * scale),
    };
    v.velocity.x = Math.fround(v.velocity.x + imp.x);
    v.velocity.y = Math.fround(v.velocity.y + imp.y);
    v.velocity.z = Math.fround(v.velocity.z + imp.z);

    // Angular spin: normalize(up x impulse) * (||up x impulse|| * pi)
    const cx = v.up.y * imp.z - v.up.z * imp.y;
    const cy = v.up.z * imp.x - v.up.x * imp.z;
    const cz = v.up.x * imp.y - v.up.y * imp.x;
    const cLen = Math.hypot(cx, cy, cz);
    if (cLen > 1e-6) {
      const spin = Math.fround(cLen * Math.PI);
      v.angularVelocity.x = Math.fround(v.angularVelocity.x + (cx / cLen) * spin);
      v.angularVelocity.y = Math.fround(v.angularVelocity.y + (cy / cLen) * spin);
      v.angularVelocity.z = Math.fround(v.angularVelocity.z + (cz / cLen) * spin);
    }
    return imp;
  }

  /**
   * Applies damage to a vehicle: applies `FUN_00523c10` knockback impulse and forwards
   * `(1.0 - jpt.vehiclePassthrough) * veh.occupantDamagePassthroughScale` divided equally
   * among occupied seats (`FUN_004db080`).
   */
  applyVehicleDamage(
    veh: VehicleWorldState,
    rawDamage: number,
    dmgDef?: DamageEffectDef,
    options?: {
      cause?: DamageCause;
      attackerIndex?: number;
      damageDir?: Vec3;
    },
  ): void {
    if (dmgDef && options?.damageDir && dmgDef.instantaneousAcceleration > DAMAGE_IMPULSE_MIN_ACCEL) {
      this.applyDamageImpulseToVehicle(
        veh,
        options.damageDir,
        dmgDef.instantaneousAcceleration,
        dmgDef.flagsHi,
      );
    }
    if (rawDamage <= 0) return;

    const occupied: PlayerWorldState[] = [];
    for (const occId of veh.occupants) {
      if (occId === null) continue;
      const occ = this.players.get(occId);
      if (occ && !occ.dead) occupied.push(occ);
    }
    if (occupied.length === 0) return;

    const jptPassthrough = dmgDef?.vehiclePassthrough ?? 0.0;
    const vehScale = veh.def.occupantDamagePassthroughScale ?? 0.0;
    const forwarded = rawDamage * (1.0 - jptPassthrough) * vehScale;
    if (forwarded <= 0) return;

    const perSeat = forwarded / occupied.length;
    for (const occ of occupied) {
      this.applyDamage(occ, perSeat, {
        bypassesShields: dmgDef?.bypassesShields,
        cause: options?.cause ?? "generic",
        attackerIndex: options?.attackerIndex,
        damageEffect: dmgDef,
      });
    }
  }

  stepProjectiles(): void {
    for (let i = this.activeProjectiles.length - 1; i >= 0; i--) {
      const proj = this.activeProjectiles[i];
      const isFrag = (proj.def.flags & 0x06) === 0x02;
      const isPlasma = (proj.def.flags & 0x06) === 0x06;
      const isGrenade = isFrag || isPlasma;

      // Attached Plasma grenade follows its victim player or vehicle
      if (proj.stuckToVehicleId != null) {
        const veh = this.vehicles.get(proj.stuckToVehicleId);
        if (veh) {
          proj.position = {
            x: veh.position.x + proj.stuckOffset.x,
            y: veh.position.y + proj.stuckOffset.y,
            z: veh.position.z + proj.stuckOffset.z,
          };
        }
        proj.ageTicks += 1;
        proj.fuseTicks -= 1;
        if (proj.fuseTicks <= 0) {
          this.applySplashDamage(proj.position, proj);
          this.pendingEvents.push({
            type: "projectile_detonated",
            projectileId: proj.id,
            position: { x: proj.position.x, y: proj.position.y, z: proj.position.z },
            grenadeType: "plasma",
          });
          this.freeObjectIndex(proj.id);
          this.activeProjectiles.splice(i, 1);
        }
        continue;
      }

      if (proj.stuckToPlayerIndex !== null) {
        const victim = this.players.get(proj.stuckToPlayerIndex);
        if (victim && !victim.dead) {
          proj.position = {
            x: victim.position.x + proj.stuckOffset.x,
            y: victim.position.y + proj.stuckOffset.y,
            z: victim.position.z + proj.stuckOffset.z,
          };
        }
        proj.ageTicks += 1;
        proj.fuseTicks -= 1;
        if (proj.fuseTicks <= 0) {
          if (victim && !victim.dead) {
            const attachedDmg = proj.def.attachedDamageEffect?.upperMax ?? 120.0;
            this.applyDamage(victim, attachedDmg, {
              cause: "grenade",
              attackerIndex: proj.ownerIndex,
              instantKill: true,
            });
          }
          this.applySplashDamage(proj.position, proj);
          this.pendingEvents.push({
            type: "projectile_detonated",
            projectileId: proj.id,
            position: { x: proj.position.x, y: proj.position.y, z: proj.position.z },
            grenadeType: "plasma",
          });
          this.freeObjectIndex(proj.id);
          this.activeProjectiles.splice(i, 1);
        }
        continue;
      }

      if (proj.fuseTicks > 0) {
        proj.fuseTicks -= 1;
        if (proj.fuseTicks === 0) {
          this.applySplashDamage(proj.position, proj);
          this.pendingEvents.push({
            type: "projectile_detonated",
            projectileId: proj.id,
            position: { x: proj.position.x, y: proj.position.y, z: proj.position.z },
            grenadeType: isPlasma ? "plasma" : "frag",
          });
          this.freeObjectIndex(proj.id);
          this.activeProjectiles.splice(i, 1);
          continue;
        }
      }

      const prevPos: Vec3 = { x: proj.position.x, y: proj.position.y, z: proj.position.z };

      // Plasma Pistol / homing projectile steering (FUN_004aa9f0)
      if (!isGrenade && proj.def.homingTurningRate > 0) {
        const curSpeed = Math.hypot(proj.velocity.x, proj.velocity.y, proj.velocity.z);
        if (curSpeed > 1e-6) {
          const owner = this.players.get(proj.ownerIndex);
          let bestTarget: PlayerWorldState | null = null;
          let bestDistSq = Infinity;
          for (const cand of this.players.values()) {
            if (cand.dead || cand.playerIndex === proj.ownerIndex) continue;
            if (this.teamPlay && owner && cand.team === owner.team) continue;
            const tx = cand.position.x - prevPos.x;
            const ty = cand.position.y - prevPos.y;
            const tz = (cand.position.z + this.getPillHeight(cand) * 0.5) - prevPos.z;
            const dotFront = tx * proj.velocity.x + ty * proj.velocity.y + tz * proj.velocity.z;
            if (dotFront <= 0) continue; // front hemisphere only
            const dSq = tx * tx + ty * ty + tz * tz;
            if (dSq < bestDistSq) {
              bestDistSq = dSq;
              bestTarget = cand;
            }
          }
          if (bestTarget) {
            const dist = Math.sqrt(bestDistSq);
            const lead = Math.max(0, Math.min(1, (dist - 2.0) * 0.125));
            const flightTicks = lead * (dist / curSpeed);
            const tx = bestTarget.position.x + bestTarget.vx * flightTicks - prevPos.x;
            const ty = bestTarget.position.y + bestTarget.vy * flightTicks - prevPos.y;
            const tz = (bestTarget.position.z + this.getPillHeight(bestTarget) * 0.5) + bestTarget.vz * flightTicks - prevPos.z;
            const tLen = Math.hypot(tx, ty, tz);
            if (tLen > 1e-6) {
              const cx = proj.velocity.x / curSpeed;
              const cy = proj.velocity.y / curSpeed;
              const cz = proj.velocity.z / curSpeed;
              const dx = tx / tLen;
              const dy = ty / tLen;
              const dz = tz / tLen;
              const cosAngle = Math.max(-1, Math.min(1, cx * dx + cy * dy + cz * dz));
              const angle = Math.acos(cosAngle);
              const maxTurn = Math.fround(proj.def.homingTurningRate * TICK_DT);
              if (angle > 1e-5) {
                const t = Math.min(1, maxTurn / angle);
                const nx = cx + (dx - cx) * t;
                const ny = cy + (dy - cy) * t;
                const nz = cz + (dz - cz) * t;
                const nLen = Math.hypot(nx, ny, nz);
                if (nLen > 1e-6) {
                  proj.velocity.x = Math.fround((nx / nLen) * curSpeed);
                  proj.velocity.y = Math.fround((ny / nLen) * curSpeed);
                  proj.velocity.z = Math.fround((nz / nLen) * curSpeed);
                }
              }
            }
          }
        }
      }

      proj.velocity.z = Math.fround(
        proj.velocity.z - GRAVITY_PER_TICK_SQ * proj.def.airGravityScale,
      );
      const nextPos: Vec3 = {
        x: Math.fround(prevPos.x + proj.velocity.x),
        y: Math.fround(prevPos.y + proj.velocity.y),
        z: Math.fround(prevPos.z + proj.velocity.z),
      };

      const worldHit = this.floorSampler ? this.floorSampler.raycastWorld(prevPos, nextPos) : null;

      let bestUnitHit: {
        victim: PlayerWorldState;
        t: number;
        point: Vec3;
        isHead: boolean;
      } | null = null;
      for (const victim of this.players.values()) {
        if (victim.dead) continue;
        if (victim.playerIndex === proj.ownerIndex && proj.ageTicks === 0) continue;
        const hit = this.rayCapsuleHit(prevPos, nextPos, victim);
        if (hit && (!bestUnitHit || hit.t < bestUnitHit.t)) {
          bestUnitHit = { victim, t: hit.t, point: hit.point, isHead: hit.isHead };
        }
      }

      let bestVehicleHit: {
        vehicle: VehicleWorldState;
        t: number;
        point: Vec3;
      } | null = null;
      for (const veh of this.vehicles.values()) {
        const r = veh.def.type === VEHICLE_TYPE_TANK ? 1.8 : 1.1;
        const dx = nextPos.x - prevPos.x;
        const dy = nextPos.y - prevPos.y;
        const dz = nextPos.z - prevPos.z;
        const ox = prevPos.x - veh.position.x;
        const oy = prevPos.y - veh.position.y;
        const oz = prevPos.z - (veh.position.z + 0.7);
        const a = dx * dx + dy * dy + dz * dz;
        if (a < 1e-10) continue;
        const b = 2 * (ox * dx + oy * dy + oz * dz);
        const c = ox * ox + oy * oy + oz * oz - r * r;
        const disc = b * b - 4 * a * c;
        if (disc < 0) continue;
        const t = (-b - Math.sqrt(disc)) / (2 * a);
        if (t < 0 || t > 1) continue;
        if (!bestVehicleHit || t < bestVehicleHit.t) {
          bestVehicleHit = {
            vehicle: veh,
            t,
            point: { x: prevPos.x + dx * t, y: prevPos.y + dy * t, z: prevPos.z + dz * t },
          };
        }
      }

      const hitWorldFirst =
        worldHit !== null &&
        (!bestUnitHit || worldHit.t <= bestUnitHit.t) &&
        (!bestVehicleHit || worldHit.t <= bestVehicleHit.t);
      const hitVehicleFirst =
        bestVehicleHit !== null &&
        !hitWorldFirst &&
        (!bestUnitHit || bestVehicleHit.t < bestUnitHit.t);

      if (hitVehicleFirst && bestVehicleHit) {
        const { vehicle, point } = bestVehicleHit;
        if (isPlasma) {
          proj.stuckToVehicleId = vehicle.id;
          proj.stuckOffset = {
            x: point.x - vehicle.position.x,
            y: point.y - vehicle.position.y,
            z: point.z - vehicle.position.z,
          };
          const fuseSec = proj.def.fuseTimerMin > 0 ? proj.def.fuseTimerMin : 2.0;
          proj.fuseTicks = Math.max(1, Math.round(fuseSec * 30));
          proj.position = point;
          proj.velocity = { x: 0, y: 0, z: 0 };
          proj.ageTicks += 1;
          continue;
        }
        if (isFrag) {
          proj.position = point;
          proj.velocity = {
            x: Math.fround(-proj.velocity.x * GRENADE_BOUNCE_RESTITUTION),
            y: Math.fround(-proj.velocity.y * GRENADE_BOUNCE_RESTITUTION),
            z: Math.fround(proj.velocity.z * GRENADE_BOUNCE_RESTITUTION),
          };
          if (!proj.bounced) {
            proj.bounced = true;
            const fuseSec = proj.def.fuseTimerMin > 0 ? proj.def.fuseTimerMin : 0.5;
            proj.fuseTicks = Math.max(1, Math.round(fuseSec * 30));
          }
          proj.ageTicks += 1;
          continue;
        }
        // Non-grenade vehicle hit: detonate splash if explosive (e.g. rocket) or apply direct damage
        const dmgDef = proj.def.damageEffect;
        if (dmgDef && dmgDef.radiusMax > 0) {
          this.applySplashDamage(point, proj);
          this.pendingEvents.push({
            type: "projectile_detonated",
            projectileId: proj.id,
            position: { x: point.x, y: point.y, z: point.z },
            grenadeType: "rocket",
          });
        } else if (dmgDef) {
          const speed = Math.hypot(proj.velocity.x, proj.velocity.y, proj.velocity.z) || 1;
          this.applyVehicleDamage(vehicle, dmgDef.lowerBound, dmgDef, {
            cause: "bullet",
            attackerIndex: proj.ownerIndex,
            damageDir: { x: proj.velocity.x / speed, y: proj.velocity.y / speed, z: proj.velocity.z / speed },
          });
        }
        this.activeProjectiles.splice(i, 1);
        continue;
      }

      if (hitWorldFirst && worldHit) {
        if (isGrenade) {
          proj.position = {
            x: worldHit.point.x + worldHit.nx * 0.02,
            y: worldHit.point.y + worldHit.ny * 0.02,
            z: worldHit.point.z + worldHit.nz * 0.02,
          };
          const dot =
            proj.velocity.x * worldHit.nx +
            proj.velocity.y * worldHit.ny +
            proj.velocity.z * worldHit.nz;
          proj.velocity = {
            x: Math.fround((proj.velocity.x - 2 * dot * worldHit.nx) * GRENADE_BOUNCE_RESTITUTION),
            y: Math.fround((proj.velocity.y - 2 * dot * worldHit.ny) * GRENADE_BOUNCE_RESTITUTION),
            z: Math.fround((proj.velocity.z - 2 * dot * worldHit.nz) * GRENADE_BOUNCE_RESTITUTION),
          };
          if (!proj.bounced) {
            proj.bounced = true;
            if (isFrag) {
              const fuseSec = proj.def.fuseTimerMin > 0 ? proj.def.fuseTimerMin : 0.5;
              proj.fuseTicks = Math.max(1, Math.round(fuseSec * 30));
            } else if (isPlasma && proj.fuseTicks < 0) {
              const speed = Math.hypot(proj.velocity.x, proj.velocity.y, proj.velocity.z);
              if (speed < 0.05) {
                const fuseSec = proj.def.fuseTimerMin > 0 ? proj.def.fuseTimerMin : 2.0;
                proj.fuseTicks = Math.max(1, Math.round(fuseSec * 30));
              }
            }
          }
          proj.ageTicks += 1;
          continue;
        }
        // Non-grenade world hit: detonate (with splash if rocket)
        if (proj.def.damageEffect && proj.def.damageEffect.radiusMax > 0) {
          this.applySplashDamage(worldHit.point, proj);
          this.pendingEvents.push({
            type: "projectile_detonated",
            projectileId: proj.id,
            position: { x: worldHit.point.x, y: worldHit.point.y, z: worldHit.point.z },
            grenadeType: "rocket",
          });
        }
        this.activeProjectiles.splice(i, 1);
        continue;
      }

      if (bestUnitHit) {
        const { victim, point, isHead } = bestUnitHit;
        if (isPlasma) {
          proj.stuckToPlayerIndex = victim.playerIndex;
          proj.stuckOffset = {
            x: point.x - victim.position.x,
            y: point.y - victim.position.y,
            z: point.z - victim.position.z,
          };
          const fuseSec = proj.def.fuseTimerMin > 0 ? proj.def.fuseTimerMin : 2.0;
          proj.fuseTicks = Math.max(1, Math.round(fuseSec * 30));
          proj.position = point;
          proj.velocity = { x: 0, y: 0, z: 0 };
          proj.ageTicks += 1;
          continue;
        }
        if (isFrag) {
          proj.position = point;
          proj.velocity = {
            x: Math.fround(-proj.velocity.x * GRENADE_BOUNCE_RESTITUTION),
            y: Math.fround(-proj.velocity.y * GRENADE_BOUNCE_RESTITUTION),
            z: Math.fround(proj.velocity.z * GRENADE_BOUNCE_RESTITUTION),
          };
          if (!proj.bounced) {
            proj.bounced = true;
            const fuseSec = proj.def.fuseTimerMin > 0 ? proj.def.fuseTimerMin : 0.5;
            proj.fuseTicks = Math.max(1, Math.round(fuseSec * 30));
          }
          proj.ageTicks += 1;
          continue;
        }

        const dmgDef = proj.def.damageEffect;
        const baseDmg = dmgDef ? dmgDef.lowerBound : 25.0;
        const isUnshielded = victim.shieldVitality <= 1e-5;
        const isLethalHeadshot =
          isHead &&
          proj.def.allowHeadshot === true &&
          (proj.def.instantKillHeadshot === true || isUnshielded);
        const pSpeed = Math.hypot(proj.velocity.x, proj.velocity.y, proj.velocity.z) || 1;
        const damageDir: Vec3 = {
          x: proj.velocity.x / pSpeed,
          y: proj.velocity.y / pSpeed,
          z: proj.velocity.z / pSpeed,
        };

        if (isLethalHeadshot) {
          this.applyDamage(victim, Math.max(baseDmg, 9999), {
            bypassesShields: dmgDef?.bypassesShields,
            cause: "headshot",
            attackerIndex: proj.ownerIndex,
            instantKill: true,
            damageEffect: dmgDef,
            damageDir,
          });
        } else {
          this.applyDamage(victim, baseDmg, {
            bypassesShields: dmgDef?.bypassesShields,
            cause: "bullet",
            attackerIndex: proj.ownerIndex,
            damageEffect: dmgDef,
            damageDir,
          });
        }

        if (dmgDef && dmgDef.radiusMax > 0) {
          this.applySplashDamage(point, proj);
        }
        this.activeProjectiles.splice(i, 1);
        continue;
      }

      // No hit: advance position and linearly interpolate speed from initialVelocity to finalVelocity
      proj.position = nextPos;
      if (!isGrenade && proj.def.finalVelocity > 0) {
        const curSpeed = Math.hypot(proj.velocity.x, proj.velocity.y, proj.velocity.z);
        const initSpeed = proj.def.initialVelocity > 0 ? proj.def.initialVelocity : curSpeed;
        if (initSpeed > proj.def.finalVelocity && curSpeed > 1e-6) {
          const t = Math.min(1, (proj.ageTicks + 1) / MAX_PROJECTILE_AGE_TICKS);
          const targetSpeed = Math.max(
            proj.def.finalVelocity,
            initSpeed + (proj.def.finalVelocity - initSpeed) * t,
          );
          const scale = targetSpeed / curSpeed;
          proj.velocity.x = Math.fround(proj.velocity.x * scale);
          proj.velocity.y = Math.fround(proj.velocity.y * scale);
          proj.velocity.z = Math.fround(proj.velocity.z * scale);
        }
      }

      proj.ageTicks += 1;
      if (!isGrenade && proj.ageTicks >= MAX_PROJECTILE_AGE_TICKS) {
        this.activeProjectiles.splice(i, 1);
      }
    }
  }

  /**
   * Applies damage matching retail `haloceded.exe` `FUN_004db080` -> `FUN_004dc2c0` (shield)
   * and `FUN_004dbd40` (body). Triggers death (`FUN_004da4c0`) when `bodyVitality < 0`.
   */
  applyDamage(
    p: PlayerWorldState,
    rawDamage: number,
    options?: {
      bypassesShields?: boolean;
      cause?: DamageCause;
      attackerIndex?: number;
      instantKill?: boolean;
      damageDefinition?: number;
      damageEffect?: DamageEffectDef;
      damageDir?: Vec3;
      upperMin?: number;
      upperMax?: number;
      rng?: () => number;
    },
  ): void {
    const effectiveDamage =
      options?.upperMin !== undefined && options?.upperMax !== undefined && options.upperMax > options.upperMin
        ? options.upperMin + (options.upperMax - options.upperMin) * (options.rng ?? Math.random)()
        : rawDamage;
    if (p.dead || effectiveDamage <= 0) {
      return;
    }
    const cause: DamageCause = options?.cause ?? "generic";
    const cfg = this.physics;
    const dmgDef = options?.damageEffect;
    const attackerId = options?.attackerIndex !== undefined ? options.attackerIndex : null;
    const attackerObj = attackerId !== null ? this.players.get(attackerId) : undefined;
    const isTeamGame = this.teamPlay || this.gameVariant.teams;
    const isSameTeamBetrayal =
      isTeamGame && attackerObj !== undefined && attackerObj.playerIndex !== p.playerIndex && attackerObj.team === p.team;

    // Friendly fire enforcement (`DAT_005f54e4` in `FUN_004db080`)
    let ffShieldsOnly = false;
    if (isSameTeamBetrayal) {
      const ffMode = this.gameVariant.friendlyFire;
      if (ffMode === 0) {
        return; // off
      }
      if (ffMode === 2) {
        ffShieldsOnly = true; // shields only
      } else if (ffMode === 3) {
        const isExplosive =
          ((dmgDef?.flags ?? 0) & 0x20) !== 0 ||
          cause === "grenade" ||
          cause === "rocket" ||
          cause === "splash";
        if (!isExplosive) {
          return; // explosives only
        }
      }
    }

    // Active Camo damage break (jpt!+0x1e0)
    if (p.camoTimer > 0 && effectiveDamage > 0) {
      const camoDmg = dmgDef !== undefined ? dmgDef.activeCamoDamage : 1.0;
      if (camoDmg > 0) {
        p.camoLevel = Math.fround(Math.max(0.0, p.camoLevel - camoDmg));
        p.camoVisibility = Math.fround(Math.max(0.05, 1.0 - p.camoLevel));
      }
    }
    // Damage knockback impulse (FUN_004dc790 / FUN_0050bfc0)
    if (dmgDef && options?.damageDir && dmgDef.instantaneousAcceleration > DAMAGE_IMPULSE_MIN_ACCEL) {
      this.applyDamageImpulseToBiped(p, options.damageDir, dmgDef.instantaneousAcceleration);
    }
    let overflow = effectiveDamage;
    if (p.overshieldChargeTicks > 0) {
      // Full body/shield immunity while Overshield is charging (FUN_004dc2c0 / obj+0x106 & 0x10)
      return;
    }
    if (options?.instantKill && !ffShieldsOnly) {
      p.shieldVitality = 0;
      p.bodyVitality = p.cannotDie ? 0 : -1;
      p.damageFlags |= 0x08;
      overflow = 0;
    } else if (p.shieldVitality > 0 && !options?.bypassesShields) {
      const shieldNormDmg = effectiveDamage / cfg.maxShieldVitality;
      const depleted = shieldNormDmg >= p.shieldVitality;
      if (depleted) {
        overflow = effectiveDamage - p.shieldVitality * cfg.maxShieldVitality;
        p.shieldVitality = 0;
        p.damageFlags |= 0x08;
      } else {
        p.shieldVitality -= shieldNormDmg;
        overflow = 0;
      }
      p.ticksSinceShieldDamage = 0;
      // coll+0x108: only reset shield recharge delay when damage meets threshold or depletes shields
      if (depleted || effectiveDamage >= cfg.shieldRechargeDamageThreshold) {
        p.shieldRechargeDelay = cfg.shieldRechargeDelayTicks;
      }
    }
    if (ffShieldsOnly) {
      overflow = 0;
    }
    if (overflow > 0) {
      p.bodyVitality -= overflow / cfg.maxBodyVitality;
      p.ticksSinceBodyDamage = 0;
    }
    // obj+0x107 & 8: cannotDie prevents death when bodyVitality drops below 0
    if (p.cannotDie && p.bodyVitality < 0) {
      p.bodyVitality = 0;
    }

    // Record recent attacker for assist tracking (`biped+0x430..0x46f`, max 4, 180-tick window)
    if (attackerObj && attackerObj.playerIndex !== p.playerIndex && !isSameTeamBetrayal) {
      p.recentAttackers = p.recentAttackers.filter((r) => this.gameTick - r.lastTick <= ASSIST_WINDOW_TICKS);
      const existingRec = p.recentAttackers.find((r) => r.attackerIndex === attackerObj.playerIndex);
      if (existingRec) {
        existingRec.damage += effectiveDamage;
        existingRec.lastTick = this.gameTick;
      } else {
        if (p.recentAttackers.length >= 4) {
          p.recentAttackers.sort((a, b) => a.lastTick - b.lastTick);
          p.recentAttackers.shift();
        }
        p.recentAttackers.push({
          attackerIndex: attackerObj.playerIndex,
          damage: effectiveDamage,
          lastTick: this.gameTick,
        });
      }
    }

    const clampedBody = Math.max(0, p.bodyVitality);
    p.lastSyncedBodyVitality = clampedBody;
    p.lastSyncedShieldVitality = p.shieldVitality;
    p.vitalityDirty = false;
    this.pendingEvents.push({
      type: "damaged",
      playerIndex: p.playerIndex,
      objectIndex: p.objectIndex,
      attackerId,
      rawDamage,
      shieldVitality: p.shieldVitality,
      bodyVitality: clampedBody,
      damageFlags: p.damageFlags,
      cause,
      damageDefinition: options?.damageDefinition,
    });
    this.onPlayerDamagedCb?.(p, rawDamage, p.shieldVitality, clampedBody, cause);

    if (p.bodyVitality < 0) {
      p.damageFlags |= 0x04 | 0x08;
      p.dead = true;
      const isSuicide = attackerId === null || attackerId === p.playerIndex;
      const baseRespawn = this.gameVariant.respawnTime > 0 ? this.gameVariant.respawnTime : this.respawnDelayTicks;
      const growth = this.gameVariant.respawnTimeGrowth;
      const rawRespawn =
        p.respawnPenaltyGrowth +
        baseRespawn +
        (isSuicide ? this.gameVariant.suicidePenalty : 0) +
        p.betrayals * this.gameVariant.friendlyFirePenalty;
      p.respawnTimer = Math.max(RESPAWN_MIN_TICKS, Math.min(RESPAWN_MAX_TICKS, Math.round(rawRespawn)));
      if (growth > 0) {
        p.respawnPenaltyGrowth = Math.min(5 * growth, p.respawnPenaltyGrowth + growth);
      }
      p.killingSpree = 0;
      p.vx = 0;
      p.vy = 0;
      p.vz = 0;
      p.deaths += 1;
      p.camoTimer = 0;
      p.camoVisibility = 1.0;
      p.camoBrokenTimer = 0;
      p.overshieldChargeTicks = 0;
      // Track dead corpse for 900-tick GC (`FUN_0045ada0`)
      this.corpses.push({
        objectIndex: p.objectIndex,
        playerIndex: p.playerIndex,
        position: { ...p.position },
        deathTick: this.gameTick,
      });
      if (p.holdingSkull) {
        p.holdingSkull = false;
        this.oddball.carrierPlayerIndex = null;
        this.oddball.position = { ...p.position };
        this.oddball.dropResetTicks = ODDBALL_DROP_RESET_TICKS;
      }
      for (const flag of this.ctfFlags.values()) {
        if (flag.carrierPlayerIndex === p.playerIndex) {
          flag.carrierPlayerIndex = null;
          flag.position = { ...p.position };
          flag.dropResetTicks = CTF_FLAG_AUTO_RESET_TICKS;
        }
      }

      let isBetrayal = false;
      if (!isSuicide && attackerObj) {
        if (isSameTeamBetrayal) {
          isBetrayal = true;
          const withinGrace =
            this.svTkGraceTicks > 0 && this.gameTick - p.lastBetrayalTick < this.svTkGraceTicks && attackerObj.lastBetrayalTick >= 0 && this.gameTick - attackerObj.lastBetrayalTick < this.svTkGraceTicks;
          attackerObj.score -= 1;
          if (!withinGrace) {
            attackerObj.betrayals += 1;
            attackerObj.lastBetrayalTick = this.gameTick;
            p.lastBetrayalTick = this.gameTick;
            if (attackerObj.betrayals >= this.svTkBan) {
              this.pendingEvents.push({
                type: "player_betrayal_banned",
                playerIndex: attackerObj.playerIndex,
                betrayals: attackerObj.betrayals,
                reasonCode: 0x06,
              });
            }
          }
        } else {
          attackerObj.kills += 1;
          attackerObj.score += 1;
          if (growth > 0) {
            attackerObj.respawnPenaltyGrowth = Math.max(0, attackerObj.respawnPenaltyGrowth - growth);
          }
          // Multikills (`120`-tick window, `FUN_0046a4b0`)
          if (this.gameTick - attackerObj.lastKillTick <= MULTIKILL_WINDOW_TICKS) {
            attackerObj.multikillCount += 1;
          } else {
            attackerObj.multikillCount = 1;
          }
          attackerObj.lastKillTick = this.gameTick;
          if (attackerObj.multikillCount === 2) {
            this.pendingEvents.push({
              type: "hud_event",
              playerIndex: attackerObj.playerIndex,
              eventId: isTeamGame ? 0x10 : 0x07,
              targetHandle: (attackerObj.playerIndex + 1) >>> 0,
            });
          } else if (attackerObj.multikillCount === 3) {
            this.pendingEvents.push({
              type: "hud_event",
              playerIndex: attackerObj.playerIndex,
              eventId: isTeamGame ? 0x0f : 0x09,
              targetHandle: (attackerObj.playerIndex + 1) >>> 0,
            });
          } else if (attackerObj.multikillCount >= 4) {
            this.pendingEvents.push({
              type: "hud_event",
              playerIndex: attackerObj.playerIndex,
              eventId: isTeamGame ? 0x0e : 0x0a,
              targetHandle: (attackerObj.playerIndex + 1) >>> 0,
            });
          }
          // Killing sprees (`5`, `10`, multiples of `5`, `FUN_0045bba0`)
          attackerObj.killingSpree += 1;
          if (attackerObj.killingSpree === 5) {
            this.pendingEvents.push({
              type: "hud_event",
              playerIndex: attackerObj.playerIndex,
              eventId: isTeamGame ? 0x12 : 0x0b,
              targetHandle: (attackerObj.playerIndex + 1) >>> 0,
            });
          } else if (attackerObj.killingSpree >= 10 && attackerObj.killingSpree % 5 === 0) {
            this.pendingEvents.push({
              type: "hud_event",
              playerIndex: attackerObj.playerIndex,
              eventId: isTeamGame ? 0x11 : 0x0c,
              targetHandle: (attackerObj.playerIndex + 1) >>> 0,
            });
          }
          // Assists (`180`-tick window, `> 40%` of top attacker's damage, `FUN_0046a4b0`)
          const recent = p.recentAttackers.filter((r) => this.gameTick - r.lastTick <= ASSIST_WINDOW_TICKS);
          if (recent.length > 1) {
            let topDamage = 0;
            for (const r of recent) {
              if (r.damage > topDamage) topDamage = r.damage;
            }
            const threshold = topDamage * ASSIST_DAMAGE_RATIO;
            for (const r of recent) {
              if (r.attackerIndex !== attackerObj.playerIndex && r.damage > threshold) {
                this.pendingEvents.push({
                  type: "hud_event",
                  playerIndex: r.attackerIndex,
                  eventId: 0x08,
                  targetHandle: (p.playerIndex + 1) >>> 0,
                });
              }
            }
          }
          if (this.gametype === "slayer" && this.slayerHandicapEnabled) {
            this.applySlayerHandicap(attackerObj, p);
          }
        }
      } else {
        p.suicides += 1;
        p.score -= 1;
      }
      p.recentAttackers = [];

      this.pendingEvents.push({
        type: "died",
        playerIndex: p.playerIndex,
        objectIndex: p.objectIndex,
        attackerId,
        cause,
        kills: p.kills,
        deaths: p.deaths,
        suicides: p.suicides,
        betrayals: p.betrayals,
        isBetrayal,
      });
      this.onPlayerDiedCb?.(p, cause);
    }
  }

  /**
   * Computes `FUN_00471c70` spawn-point weighting for a player using:
   * - `0.1` wu vehicle block (`FUN_0045d740`)
   * - Proximity weighting (`FUN_0045d3b0`): `< 0.25` zero, FFA `0.25..1.0` `* 0.1`,
   *   enemy `< 2.0` zero / `2.0..5.0` linear `(d - 2.0) / 3.0`
   * - Teammate bonus (`FUN_0045d540`): `1.0..6.0` wu adds `rand[0,1)` clamped `<= 3.0`,
   *   then `weight *= bonus * 3.0 + 1.0` (`[1.0, 10.0]`)
   * - LCG selection: `seed = seed * 0x19660d + 0x3c6ef35f`
   */
  private nextSpawnRand(): number {
    this.spawnRngSeed = (Math.imul(this.spawnRngSeed, 0x19660d) + 0x3c6ef35f) >>> 0;
    return this.spawnRngSeed / 0x100000000;
  }

  scoreSpawnPoint(sp: MapSpawnPoint, playerIndex: number, team: number): number {
    // Vehicle block (radius 0.1 wu)
    for (const v of this.vehicles.values()) {
      const dx = sp.x - v.position.x;
      const dy = sp.y - v.position.y;
      const dz = sp.z - v.position.z;
      if (dx * dx + dy * dy + dz * dz < 0.01) {
        return 0.0;
      }
    }

    const isTeamGame = this.teamPlay || this.gameVariant.teams;
    let weight = 1.0;
    let teammateBonus = 0.0;

    for (const other of this.players.values()) {
      if (other.playerIndex === playerIndex || other.dead) continue;
      const d = Math.hypot(sp.x - other.position.x, sp.y - other.position.y, sp.z - other.position.z);
      if (d < 0.25) {
        return 0.0;
      }
      if (!isTeamGame) {
        if (d < 1.0) {
          weight *= 0.1;
        }
      } else if (other.team !== team) {
        if (d < 2.0) {
          return 0.0;
        }
        if (d <= 5.0) {
          weight *= (d - 2.0) / 3.0;
        }
      } else {
        if (d >= 1.0 && d < 6.0) {
          teammateBonus += this.nextSpawnRand();
        }
      }
    }

    if (isTeamGame && weight > 0) {
      const clampedBonus = Math.min(3.0, teammateBonus);
      weight *= clampedBonus * 3.0 + 1.0;
    }

    return weight;
  }

  selectWeightedSpawnPoint(playerIndex: number, team: number): MapSpawnPoint {
    let best: MapSpawnPoint = this.getSpawnPoint(playerIndex);
    let bestScore = -1;
    for (const sp of this.spawnPoints) {
      const w = this.scoreSpawnPoint(sp, playerIndex, team);
      const s = w * this.nextSpawnRand();
      if (s > bestScore) {
        bestScore = s;
        best = sp;
      }
    }
    return best;
  }

  /**
   * Respawns a dead player using retail `FUN_00471c70` weighted spawn selection.
   */
  respawnPlayer(p: PlayerWorldState): void {
    const chosen = this.selectWeightedSpawnPoint(p.playerIndex, p.team);

    const oldObjectIndex = p.objectIndex;
    this.freeObjectIndex(oldObjectIndex);
    for (const w of p.weapons) {
      this.freeObjectIndex(w.objectIndex);
    }
    const newObjectIndex = this.allocateObjectIndex();
    p.objectIndex = newObjectIndex;
    p.position = { x: chosen.x, y: chosen.y, z: chosen.z };
    p.prevPosition = { x: chosen.x, y: chosen.y, z: chosen.z };
    p.prevUpdateId = p.updateId;
    p.floorZ = chosen.z;
    p.yaw = this.hasMapSpawns ? chosen.facing : 0;
    p.vx = 0;
    p.vy = 0;
    p.vz = 0;
    p.airborne = false;
    p.groundNx = 0;
    p.groundNy = 0;
    p.groundNz = 1;
    p.crouchScale = 0;
    p.crouchBlocked = false;
    p.jumpTimer = 0;
    p.landingType = -1;
    p.landingTimer = 0;
    p.landingDuration = 0;
    p.lastTeleportFlag = -1;
    p.bodyVitality = 1.0;
    const noShields = (this.gameVariant.flags & UNIVERSAL_FLAG_NO_SHIELDS) !== 0;
    p.shieldVitality = noShields ? 0.0 : 1.0;
    p.shieldRechargeDelay = 0;
    p.ticksSinceShieldDamage = 0;
    p.ticksSinceBodyDamage = 0;
    p.damageFlags = 0;
    p.dead = false;
    p.respawnTimer = 0;
    p.vitalityDirty = false;
    p.lastSyncedBodyVitality = 1.0;
    p.lastSyncedShieldVitality = noShields ? 0.0 : 1.0;
    p.weaponIndex = 0;
    p.grenadeIndex = 0;
    p.weapons = this.createDefaultLoadout();
    p.grenadeCounts =
      (this.gameVariant.flags & UNIVERSAL_FLAG_INFINITE_GRENADES) !== 0
        ? { frag: this.maxFragGrenades, plasma: this.maxPlasmaGrenades }
        : { frag: 2, plasma: 2 };
    if ((this.gameVariant.flags & UNIVERSAL_FLAG_INVISIBLE_PLAYERS) !== 0) {
      p.camoTimer = 9999999;
      p.camoLevel = 1.0;
      p.camoVisibility = 0.05;
    } else {
      p.camoTimer = 0;
      p.camoLevel = 0.0;
      p.camoVisibility = 1.0;
    }
    p.meleeCooldown = 0;
    p.prevControlFlags = 0;
    if (p.vehicleId !== null) {
      const veh = this.vehicles.get(p.vehicleId);
      if (veh && p.seatIndex >= 0 && p.seatIndex < veh.occupants.length) {
        veh.occupants[p.seatIndex] = null;
      }
    }
    p.vehicleId = null;
    p.seatIndex = -1;
    p.lastVehicleContactId = null;
    p.lastVehicleContactTimer = 0;

    const spawnPoint: MapSpawnPoint = { ...chosen };
    this.pendingEvents.push({
      type: "respawned",
      playerIndex: p.playerIndex,
      oldObjectIndex,
      newObjectIndex,
      spawnPoint,
    });
    this.onPlayerRespawnedCb?.(p, newObjectIndex, spawnPoint);
  }

  /**
   * Emits a `0x23` local-player position update once every 15 processed `0x0d` ticks
   * (500 ms = 2 Hz), advancing the 5-bit `localSeq` only when a packet is sent and
   * carrying tick `N - 1` state (`prevUpdateId`, `prevPosition`).
   */
  consumeLocalPos23Update(
    playerIndex: number,
  ): { localSeq: number; updateId: number; position: Vec3 } | null {
    const p = this.players.get(playerIndex);
    if (!p) {
      return null;
    }
    if (
      p.inputTickCounter === 0 ||
      p.inputTickCounter % LOCAL_POS_UPDATE_INTERVAL_TICKS !== 0
    ) {
      return null;
    }
    p.localSeq = (p.localSeq + 1) & 0x1f;
    return {
      localSeq: p.localSeq,
      updateId: p.prevUpdateId,
      position: { x: p.prevPosition.x, y: p.prevPosition.y, z: p.prevPosition.z },
    };
  }

  /**
   * Handles action key (`0x0d` `control_flags & 0x0040`, rising edge) for
   * vehicle seat entry/exit and flipping.
   */
  handleVehicleAction(p: PlayerWorldState): boolean {
    if (p.vehicleId !== null) {
      const prevVehicleId = p.vehicleId;
      const prevSeatIndex = p.seatIndex;
      const veh = this.vehicles.get(prevVehicleId);
      if (veh) {
        if (prevSeatIndex >= 0 && prevSeatIndex < veh.occupants.length) {
          veh.occupants[prevSeatIndex] = null;
        }
        // Place player at transformed seat exit marker offset (`FUN_004e0810`),
        // falling back to a cleared left offset when no marker offset is present.
        const lx = -veh.forward.y;
        const ly = veh.forward.x;
        const lLen = Math.hypot(lx, ly) || 1;
        const seat = veh.def.seats[prevSeatIndex];
        if (seat?.exitOffset) {
          const o = seat.exitOffset;
          const ux = veh.up.x;
          const uy = veh.up.y;
          const uz = veh.up.z;
          p.position = {
            x: Math.fround(
              veh.position.x +
                veh.forward.x * o.x +
                (lx / lLen) * o.y +
                ux * o.z,
            ),
            y: Math.fround(
              veh.position.y +
                veh.forward.y * o.x +
                (ly / lLen) * o.y +
                uy * o.z,
            ),
            z: Math.fround(
              veh.position.z +
                veh.forward.z * o.x +
                uz * o.z,
            ),
          };
        } else {
          p.position = {
            x: Math.fround(veh.position.x + (lx / lLen) * 1.2),
            y: Math.fround(veh.position.y + (ly / lLen) * 1.2),
            z: Math.fround(veh.position.z + 0.1),
          };
        }
      }
      const exitPosition: Vec3 = { x: p.position.x, y: p.position.y, z: p.position.z };
      p.prevPosition = { x: exitPosition.x, y: exitPosition.y, z: exitPosition.z };
      p.prevUpdateId = p.updateId;
      p.vehicleId = null;
      p.seatIndex = -1;
      p.airborne = true;
      this.pendingEvents.push({
        type: "vehicle_exited",
        playerIndex: p.playerIndex,
        playerObjectIndex: p.objectIndex,
        vehicleId: prevVehicleId,
        vehicleObjectIndex: veh?.objectIndex ?? prevVehicleId,
        seatIndex: prevSeatIndex,
        exitPosition,
      });
      return true;
    }

    let nearest: VehicleWorldState | null = null;
    let nearestDist = VEHICLE_INTERACT_RADIUS;
    for (const veh of this.vehicles.values()) {
      const dx = veh.position.x - p.position.x;
      const dy = veh.position.y - p.position.y;
      const dz = veh.position.z - p.position.z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist <= nearestDist) {
        nearestDist = dist;
        nearest = veh;
      }
    }
    if (!nearest) return false;

    const unoccupied = nearest.occupants.every((occ) => occ === null);
    if (nearest.up.z < 0.5 && unoccupied) {
      nearest.flags |= VEHICLE_FLAG_FLIPPING;
      nearest.flipTimer = 0;
      nearest.flipDir = 1;
      this.pendingEvents.push({
        type: "vehicle_flipped",
        playerIndex: p.playerIndex,
        playerObjectIndex: p.objectIndex,
        vehicleId: nearest.id,
        vehicleObjectIndex: nearest.objectIndex,
        flipDir: nearest.flipDir,
      });
      return true;
    }

    const freeSeat = nearest.occupants.findIndex((occ) => occ === null);
    if (freeSeat < 0) return false;

    nearest.occupants[freeSeat] = p.playerIndex;
    p.vehicleId = nearest.id;
    p.seatIndex = freeSeat;
    p.position = { x: nearest.position.x, y: nearest.position.y, z: nearest.position.z };
    p.vx = nearest.velocity.x;
    p.vy = nearest.velocity.y;
    p.vz = nearest.velocity.z;
    p.airborne = false;
    this.pendingEvents.push({
      type: "vehicle_entered",
      playerIndex: p.playerIndex,
      playerObjectIndex: p.objectIndex,
      vehicleId: nearest.id,
      vehicleObjectIndex: nearest.objectIndex,
      seatIndex: freeSeat,
    });
    return true;
  }

  /**
   * Advances all vehicles by one 30 Hz tick (driver input, flipping,
   * class physics, occupant sync, falling terminal velocity, and splatters).
   */
  stepVehicles(): void {
    for (const v of this.vehicles.values()) {
      const def = v.def;
      const phys = def.physics;
      const gravityScale = phys?.gravityScale ?? 1.0;
      const airFriction = phys?.airFriction ?? 0.005;
      const groundFriction = phys?.groundFriction ?? 0.2;

      const driverId = v.occupants[0] ?? null;
      const driver = driverId !== null ? this.players.get(driverId) : undefined;
      const flipping = (v.flags & VEHICLE_FLAG_FLIPPING) !== 0;

      // Resting unoccupied ground vehicles stay asleep until disturbed, flipped, or driven.
      if (
        !driver &&
        !flipping &&
        def.type !== VEHICLE_TYPE_GHOST &&
        Math.abs(v.throttle) < 1e-6 &&
        Math.abs(v.velocity.x) < 1e-6 &&
        Math.abs(v.velocity.y) < 1e-6 &&
        Math.abs(v.velocity.z) < 1e-6 &&
        Math.abs(v.angularVelocity.x) < 1e-6 &&
        Math.abs(v.angularVelocity.y) < 1e-6 &&
        Math.abs(v.angularVelocity.z) < 1e-6
      ) {
        continue;
      }

      const prevVx = v.velocity.x;
      const prevVy = v.velocity.y;
      const prevVz = v.velocity.z;
      let hadGroundContact = false;

      // Flipping sequence (`FUN_00522e40`)
      if ((v.flags & VEHICLE_FLAG_FLIPPING) !== 0) {
        const dirSign = v.flipDir === 2 || v.flipDir === 4 ? 0.3 : -0.3;
        const rawRate = v.up.z * -2.0;
        const clampedRate = Math.max(def.flipMin, Math.min(def.flipMax, rawRate));
        const rate = Math.fround(clampedRate * dirSign);
        const ax = v.forward.x;
        const ay = v.forward.y;
        const az = v.forward.z;
        v.angularVelocity = {
          x: Math.fround(ax * rate),
          y: Math.fround(ay * rate),
          z: Math.fround(az * rate),
        };
        // Integrate up vector via angular velocity cross up (fallback upright nudge if rate ~ 0)
        const dux = v.angularVelocity.y * v.up.z - v.angularVelocity.z * v.up.y;
        const duy = v.angularVelocity.z * v.up.x - v.angularVelocity.x * v.up.z;
        const duz = v.angularVelocity.x * v.up.y - v.angularVelocity.y * v.up.x;
        let nextUpX = Math.fround(v.up.x + dux);
        let nextUpY = Math.fround(v.up.y + duy);
        let nextUpZ = Math.fround(v.up.z + duz);
        if (nextUpZ <= v.up.z + 0.01) {
          nextUpZ = Math.min(1.0, Math.fround(v.up.z + Math.max(0.08, Math.abs(rate))));
          const rem = Math.sqrt(Math.max(0, 1 - nextUpZ * nextUpZ));
          const hLen = Math.hypot(nextUpX, nextUpY);
          nextUpX = hLen > 1e-4 ? Math.fround((nextUpX / hLen) * rem) : 0;
          nextUpY = hLen > 1e-4 ? Math.fround((nextUpY / hLen) * rem) : 0;
        }
        const upLen = Math.hypot(nextUpX, nextUpY, nextUpZ) || 1;
        v.up = {
          x: Math.fround(nextUpX / upLen),
          y: Math.fround(nextUpY / upLen),
          z: Math.fround(nextUpZ / upLen),
        };
        if (def.type === VEHICLE_TYPE_TANK) {
          const dot = v.velocity.x * v.forward.x + v.velocity.y * v.forward.y + v.velocity.z * v.forward.z;
          v.velocity = {
            x: Math.fround(v.forward.x * dot),
            y: Math.fround(v.forward.y * dot),
            z: Math.fround(v.forward.z * dot),
          };
        } else if (def.type === VEHICLE_TYPE_BANSHEE) {
          v.velocity.z = Math.max(v.velocity.z, -0.01);
        }
        v.flipTimer += 1;
        if (v.up.z >= VEHICLE_FLIP_UPRIGHT_Z || v.flipTimer >= VEHICLE_FLIP_MAX_TICKS) {
          v.flags &= ~VEHICLE_FLAG_FLIPPING;
          v.flipDir = 0;
          v.flipTimer = 0;
          v.angularVelocity = { x: 0, y: 0, z: 0 };
        }
      }

      // Driver input routing
      let desiredThrottle = 0;
      let desiredSlide = 0;
      let desiredSteer = 0;
      if (driver && !driver.dead) {
        desiredThrottle = (driver.digitalThrottle.forward ? 1 : 0) - (driver.digitalThrottle.back ? 1 : 0);
        desiredSlide = (driver.digitalThrottle.left ? 1 : 0) - (driver.digitalThrottle.right ? 1 : 0);
        desiredSteer = desiredSlide;
      }

      const accel = def.speedAcceleration > 0 ? def.speedAcceleration : 0.005;
      const decel = def.speedDeceleration > 0 ? def.speedDeceleration : accel;
      const maxFwd = def.maxForwardSpeed > 0 ? def.maxForwardSpeed : 0.2;
      const maxRev = def.maxReverseSpeed >= 0 ? def.maxReverseSpeed : 0.1;

      const targetSpeed = desiredThrottle >= 0 ? desiredThrottle * maxFwd : desiredThrottle * maxRev;
      const stepRate = Math.abs(targetSpeed) > Math.abs(v.throttle) ? accel : decel;
      if (v.throttle < targetSpeed) {
        v.throttle = Math.fround(Math.min(targetSpeed, v.throttle + stepRate));
      } else if (v.throttle > targetSpeed) {
        v.throttle = Math.fround(Math.max(targetSpeed, v.throttle - stepRate));
      }
      v.slide = Math.fround(desiredSlide);
      v.steer = Math.fround(desiredSteer);

      // Floor sample
      const floorSample = this.floorSampler
        ? this.floorSampler.sampleFloor(v.position.x, v.position.y, v.position.z + 1.0, 2.0)
        : null;
      const floorZ = floorSample ? floorSample.z : 0;

      if (def.type === VEHICLE_TYPE_GHOST) {
        // Antigravity hover spring-damper (ag_height=0.75, ag_strength=1.5, ag_damp_frac=0.02)
        const agPmp = phys?.poweredMassPoints.find((p) => (p.flags & 0x40) !== 0);
        const agHeight = agPmp?.antigravHeight || 0.75;
        const agStrength = agPmp?.antigravStrength || 1.5;
        const agDamp = agPmp?.antigravDampFrac || 0.02;

        if (driver && !driver.dead) {
          const cy = Math.cos(driver.yaw);
          const sy = Math.sin(driver.yaw);
          v.forward = { x: Math.fround(cy), y: Math.fround(sy), z: 0 };
        }
        const lx = -v.forward.y;
        const ly = v.forward.x;
        const strafeSpeed = Math.fround(v.slide * maxFwd * 0.5);
        v.velocity.x = Math.fround(v.forward.x * v.throttle + lx * strafeSpeed);
        v.velocity.y = Math.fround(v.forward.y * v.throttle + ly * strafeSpeed);

        const heightAboveFloor = v.position.z - floorZ;
        if (heightAboveFloor < agHeight) {
          const err = agHeight - heightAboveFloor;
          const spring = err * agStrength * 0.04;
          const damp = v.velocity.z * Math.max(agDamp, 0.25);
          v.velocity.z = Math.fround(v.velocity.z + spring - damp - GRAVITY_PER_TICK_SQ * gravityScale);
        } else {
          v.velocity.z = Math.fround(v.velocity.z - GRAVITY_PER_TICK_SQ * gravityScale);
        }
      } else if (def.type === VEHICLE_TYPE_BANSHEE) {
        // Antigravity hover + pitch-driven 3D flight thrust
        const agPmp = phys?.poweredMassPoints.find((p) => (p.flags & 0x40) !== 0);
        const agHeight = agPmp?.antigravHeight || 0.75;
        if (driver && !driver.dead) {
          const cosP = Math.cos(driver.pitch);
          const sinP = Math.sin(driver.pitch);
          const cy = Math.cos(driver.yaw);
          const sy = Math.sin(driver.yaw);
          v.forward = {
            x: Math.fround(cosP * cy),
            y: Math.fround(cosP * sy),
            z: Math.fround(sinP),
          };
          v.velocity.x = Math.fround(v.forward.x * v.throttle);
          v.velocity.y = Math.fround(v.forward.y * v.throttle);
          v.velocity.z = Math.fround(v.forward.z * v.throttle);
        } else {
          const heightAboveFloor = v.position.z - floorZ;
          if (heightAboveFloor < agHeight) {
            v.velocity.z = Math.fround(v.velocity.z + (agHeight - heightAboveFloor) * 0.05);
          } else {
            v.velocity.z = Math.fround(v.velocity.z - GRAVITY_PER_TICK_SQ * gravityScale);
          }
          v.velocity.x = Math.fround(v.velocity.x * (1 - airFriction));
          v.velocity.y = Math.fround(v.velocity.y * (1 - airFriction));
        }
      } else {
        // Ground vehicles: Warthog (human_jeep=1), Scorpion (human_tank=0), etc.
        if (driver && !driver.dead && Math.abs(v.steer) > 0.001) {
          const turnStep = (def.type === VEHICLE_TYPE_TANK ? 0.04 : 0.05) * v.steer;
          const curYaw = Math.atan2(v.forward.y, v.forward.x) + turnStep;
          v.forward = {
            x: Math.fround(Math.cos(curYaw)),
            y: Math.fround(Math.sin(curYaw)),
            z: 0,
          };
        }
        v.velocity.x = Math.fround(v.forward.x * v.throttle);
        v.velocity.y = Math.fround(v.forward.y * v.throttle);

        if (v.position.z > floorZ + 0.01) {
          v.velocity.z = Math.fround(v.velocity.z - GRAVITY_PER_TICK_SQ * gravityScale);
        } else {
          v.position.z = floorZ;
          v.velocity.z = 0;
          if (!driver) {
            v.velocity.x = Math.fround(v.velocity.x * (1 - groundFriction));
            v.velocity.y = Math.fround(v.velocity.y * (1 - groundFriction));
          }
        }
      }

      // Integrate position & evaluate mass-point ground/antigrav contact (S-07)
      v.position.x = Math.fround(v.position.x + v.velocity.x);
      v.position.y = Math.fround(v.position.y + v.velocity.y);
      v.position.z = Math.fround(v.position.z + v.velocity.z);
      if (floorSample && v.position.z < floorSample.z && def.type !== VEHICLE_TYPE_GHOST) {
        v.position.z = floorSample.z;
        v.velocity.z = 0;
        hadGroundContact = true;
      } else if (phys && phys.massPoints && phys.massPoints.length > 0) {
        const lx = -v.forward.y;
        const ly = v.forward.x;
        const lLen = Math.hypot(lx, ly) || 1;
        for (const mp of phys.massPoints) {
          const wx = v.position.x + v.forward.x * mp.position.x + (lx / lLen) * mp.position.y;
          const wy = v.position.y + v.forward.y * mp.position.x + (ly / lLen) * mp.position.y;
          const wz = v.position.z + mp.position.z;
          const mpFloor = this.floorSampler
            ? this.floorSampler.sampleFloor(wx, wy, wz + 0.5, 1.0)
            : floorSample;
          const fz = mpFloor ? mpFloor.z : 0;
          if (wz - mp.radius <= fz + 0.01) {
            hadGroundContact = true;
            break;
          }
        }
      } else if (floorSample && v.position.z <= floorSample.z + 0.01) {
        hadGroundContact = true;
      }

      // Vehicle-environment collision damage (`FUN_00526e80`: dv > 0.02f)
      if (hadGroundContact) {
        const dv = Math.hypot(
          v.velocity.x - prevVx,
          v.velocity.y - prevVy,
          v.velocity.z - prevVz,
        );
        if (dv > VEHICLE_HIT_ENV_DV_THRESHOLD) {
          const scale = Math.max(
            0,
            Math.min(1, (dv - VEHICLE_HIT_ENV_DV_THRESHOLD) * VEHICLE_HIT_ENV_DV_SCALE),
          );
          if (scale > 0) {
            for (const occId of v.occupants) {
              if (occId === null) continue;
              const occ = this.players.get(occId);
              if (occ && !occ.dead) {
                this.applyDamage(occ, Math.fround(0), {
                  cause: "fall",
                  damageDefinition: VEHICLE_HIT_ENV_DATUM,
                });
              }
            }
          }
        }
      }

      // Falling-vehicle terminal velocity (`FUN_00522e40`)
      if ((def.flags & 0x40) !== 0 && v.velocity.z < -VEHICLE_FALL_TERM_VEL) {
        for (const occId of v.occupants) {
          if (occId === null) continue;
          const occ = this.players.get(occId);
          if (occ && !occ.dead) {
            this.applyDamage(occ, VEHICLE_DISTANCE_DAMAGE, { cause: "distance" });
          }
        }
      }

      // Occupant position sync
      for (const occId of v.occupants) {
        if (occId === null) continue;
        const occ = this.players.get(occId);
        if (occ && !occ.dead) {
          occ.position = { x: v.position.x, y: v.position.y, z: v.position.z };
        }
      }

      // Vehicle-vs-biped splatters (`FUN_004f24b0`) & 60-tick contact attribution
      const vehSpeed = Math.hypot(v.velocity.x, v.velocity.y, v.velocity.z);
      const hitRadius = def.type === VEHICLE_TYPE_TANK ? 1.8 : 1.1;
      for (const victim of this.players.values()) {
        if (victim.dead || victim.vehicleId !== null) continue;
        if (victim.splatterCooldownTicks > 0) {
          victim.splatterCooldownTicks -= 1;
          if (victim.splatterCooldownTicks === 0) victim.splatterCooldownVehicleId = null;
        }
        const dx = victim.position.x - v.position.x;
        const dy = victim.position.y - v.position.y;
        const dz = victim.position.z - v.position.z;
        if (Math.hypot(dx, dy) > hitRadius || Math.abs(dz) > 1.2) continue;

        victim.lastVehicleContactId = driverId ?? v.id;
        victim.lastVehicleContactTimer = VEHICLE_CONTACT_TIMER_TICKS;

        const rvx = victim.vx - v.velocity.x;
        const rvy = victim.vy - v.velocity.y;
        const rvz = victim.vz - v.velocity.z;
        const relSpeedSq = rvx * rvx + rvy * rvy + rvz * rvz;

        // Pre-damage push impulse: (normalize(normalize(biped - veh) + (0, 0, 0.8f)) * max(||v_veh||, 0.1f) + v_veh) * 0.5f
        const diffLen = Math.hypot(dx, dy, dz);
        const ndx = diffLen > 1e-6 ? dx / diffLen : 1;
        const ndy = diffLen > 1e-6 ? dy / diffLen : 0;
        const ndz = diffLen > 1e-6 ? dz / diffLen : 0;
        const px = ndx;
        const py = ndy;
        const pz = Math.fround(ndz + 0.8);
        const pLen = Math.hypot(px, py, pz) || 1;
        const spd = Math.max(vehSpeed, 0.1);
        victim.vx = Math.fround(victim.vx + ((px / pLen) * spd + v.velocity.x) * 0.5);
        victim.vy = Math.fround(victim.vy + ((py / pLen) * spd + v.velocity.y) * 0.5);
        victim.vz = Math.fround(victim.vz + ((pz / pLen) * spd + v.velocity.z) * 0.5);
        victim.airborne = true;

        // 90-tick (3.0s) same-vehicle anti-splatter cooldown
        if (victim.splatterCooldownVehicleId === v.id && victim.splatterCooldownTicks > 0) {
          continue;
        }

        // Skip splatter damage when BOTH ||v_veh|| <= 2/30 AND ||v_biped - v_veh||^2 <= (1/30)^2
        if (
          vehSpeed <= VEHICLE_SPLATTER_NO_DMG_VEH_SPEED &&
          relSpeedSq <= VEHICLE_SPLATTER_NO_DMG_REL_SPEED_SQ
        ) {
          continue;
        }

        victim.splatterCooldownVehicleId = v.id;
        victim.splatterCooldownTicks = VEHICLE_SPLATTER_COOLDOWN_TICKS;
        this.applyDamage(victim, VEHICLE_COLLISION_DAMAGE, {
          cause: "splatter",
          attackerIndex: driverId ?? undefined,
          instantKill: true,
        });
      }
    }
  }

  /**
   * Decrements `respawnTimer` for all dead players and respawns those whose timer expires.
   * Called from the 30 Hz server loop so clients that stop sending `0x0d` while dead still respawn.
   */
  stepRespawns(): void {
    for (const p of this.players.values()) {
      if (!p.dead) {
        continue;
      }
      p.respawnTimer -= 1;
      if (p.respawnTimer <= 0) {
        this.respawnPlayer(p);
      }
      p.inputTickCounter += 1;
      p.remoteSeq = (p.remoteSeq + 1) & 0x0f;
    }
  }

  /**
   * Advances simulation by one 30 Hz tick for all players without altering `updateId`.
   */
  tick(): void {
    this.gameTick += 1;
    if (this.matchState !== MATCH_STATE_ACTIVE) {
      this.stepMatchLifecycle();
      return;
    }
    for (const playerIndex of this.players.keys()) {
      this.stepPlayer(playerIndex);
    }
    this.stepVehicles();
    this.stepAbandonedVehicleReset();
    this.stepProjectiles();
    this.stepEquipmentSpawners();
    this.stepDespawnAndGc();
    this.stepGametypeWorld();
    this.stepMatchLifecycle();
  }

  /**
   * Records a dropped weapon entity for 900-tick GC (`FUN_0045ada0`).
   */
  trackDroppedWeapon(weapon: Omit<DroppedWeaponEntity, "droppedTick">): void {
    this.droppedWeapons.push({ ...weapon, droppedTick: this.gameTick });
  }

  /**
   * Despawns non-held, non-netgame-managed, non-objective dropped weapons and
   * dead corpses after `900` ticks (`30.0 s`, `FUN_0045ada0`).
   */
  stepDespawnAndGc(): void {
    for (let i = this.droppedWeapons.length - 1; i >= 0; i--) {
      const w = this.droppedWeapons[i];
      if (!w.held && !w.isNetgameManaged && !w.isObjective && this.gameTick - w.droppedTick >= DESPAWN_GC_TICKS) {
        this.droppedWeapons.splice(i, 1);
        this.freeObjectIndex(w.objectIndex);
        this.pendingEvents.push({
          type: "entity_despawned",
          objectIndex: w.objectIndex,
          kind: "weapon",
        });
      }
    }
    for (let i = this.corpses.length - 1; i >= 0; i--) {
      const c = this.corpses[i];
      if (this.gameTick - c.deathTick >= DESPAWN_GC_TICKS) {
        this.corpses.splice(i, 1);
        this.pendingEvents.push({
          type: "entity_despawned",
          objectIndex: c.objectIndex,
          kind: "corpse",
        });
      }
    }
  }

  /**
   * Resets resting unoccupied vehicles `> 1.5` wu from their `scnr+0x240` spawn
   * origin after `vehicleRespawnTime` ticks (default `1800` / `60.0 s`, `FUN_00522e40`).
   */
  stepAbandonedVehicleReset(): void {
    const respawnTime =
      this.gameVariant.vehicleRespawnTime > 0
        ? this.gameVariant.vehicleRespawnTime
        : DEFAULT_VEHICLE_RESPAWN_TICKS;
    for (const v of this.vehicles.values()) {
      const occupied = v.occupants.some((o) => o !== null);
      if (occupied) {
        v.lastOccupiedTick = this.gameTick;
        continue;
      }
      const speedSq = v.velocity.x * v.velocity.x + v.velocity.y * v.velocity.y + v.velocity.z * v.velocity.z;
      if (speedSq > 0.0004) {
        continue;
      }
      const dist = Math.hypot(
        v.position.x - v.spawnPosition.x,
        v.position.y - v.spawnPosition.y,
        v.position.z - v.spawnPosition.z,
      );
      if (dist <= VEHICLE_RESET_DISTANCE) {
        continue;
      }
      if (this.gameTick - v.lastOccupiedTick >= respawnTime) {
        v.position = { ...v.spawnPosition };
        v.forward = { ...v.spawnForward };
        v.up = { ...v.spawnUp };
        v.velocity = { x: 0, y: 0, z: 0 };
        v.angularVelocity = { x: 0, y: 0, z: 0 };
        v.lastOccupiedTick = this.gameTick;
        this.pendingEvents.push({
          type: "vehicle_reset",
          vehicleId: v.id,
          objectIndex: v.objectIndex,
          position: { ...v.position },
        });
      }
    }
  }

  /**
   * Validates and executes team switch (`FUN_0046ae90` / `FUN_0046ae10`).
   * Enforces `forceEvenTeams` with `> 20%` trailing-score exception, suicides
   * the player's current biped, updates team, and emits `team_changed`.
   */
  switchPlayerTeam(playerIndex: number, targetTeam: number): boolean {
    const isTeamGame = this.teamPlay || this.gameVariant.teams;
    if (!isTeamGame || this.matchState !== MATCH_STATE_ACTIVE) {
      return false;
    }
    const p = this.players.get(playerIndex);
    if (!p || p.team === targetTeam || (targetTeam !== 0 && targetTeam !== 1)) {
      return false;
    }

    if (this.gameVariant.forceEvenTeams) {
      let currentCount = 0;
      let targetCount = 0;
      for (const other of this.players.values()) {
        if (other.playerIndex === p.playerIndex) continue;
        if (other.team === p.team) currentCount += 1;
        else if (other.team === targetTeam) targetCount += 1;
      }
      const wouldUnbalance = targetCount > currentCount;
      if (wouldUnbalance) {
        const targetScore = this.teamScores[targetTeam] ?? 0;
        const otherScore = this.teamScores[p.team] ?? 0;
        const deficit = otherScore - targetScore;
        const trailingException = otherScore > 0 && deficit > otherScore * 0.2;
        if (!trailingException) {
          return false;
        }
      }
    }

    const oldTeam = p.team;
    if (!p.dead) {
      this.applyDamage(p, 99999, { cause: "generic", instantKill: true });
    }
    p.team = targetTeam;
    this.pendingEvents.push({
      type: "team_changed",
      playerIndex: p.playerIndex,
      oldTeam,
      newTeam: targetTeam,
    });
    return true;
  }

  /**
   * Transitions match lifecycle (`0x16`):
   * State `0` (active) -> `1` (`210`t / 7.0s) -> `2` (`150`t / 5.0s) -> `3` (ready to cycle).
   */
  stepMatchLifecycle(): void {
    if (this.matchState === MATCH_STATE_ACTIVE) {
      const scoreToWin = this.gameVariant.scoreToWin;
      let reachedWin = false;
      if (scoreToWin > 0) {
        if (this.gametype === "ctf" || this.teamPlay || this.gameVariant.teams) {
          if ((this.teamScores[0] ?? 0) >= scoreToWin || (this.teamScores[1] ?? 0) >= scoreToWin) {
            reachedWin = true;
          }
        } else if (this.gametype === "race") {
          for (const p of this.players.values()) {
            if (p.raceLap >= scoreToWin) {
              reachedWin = true;
              break;
            }
          }
        } else {
          for (const p of this.players.values()) {
            if (p.score >= scoreToWin) {
              reachedWin = true;
              break;
            }
          }
        }
      }
      const timeExpired = this.gameVariant.timeLimit > 0 && this.gameTick >= this.gameVariant.timeLimit;
      if (reachedWin || timeExpired) {
        this.matchState = MATCH_STATE_GAME_OVER;
        this.matchStateTimer = MATCH_GAME_OVER_TICKS;
        this.pendingEvents.push({ type: "match_state_changed", state: MATCH_STATE_GAME_OVER });
      }
      return;
    }

    if (this.matchState === MATCH_STATE_GAME_OVER) {
      this.matchStateTimer -= 1;
      if (this.matchStateTimer <= 0) {
        this.matchState = MATCH_STATE_PGCR;
        this.matchStateTimer = MATCH_PGCR_TICKS;
        this.pendingEvents.push({ type: "match_state_changed", state: MATCH_STATE_PGCR });
      }
      return;
    }

    if (this.matchState === MATCH_STATE_PGCR) {
      this.matchStateTimer -= 1;
      if (this.matchStateTimer <= 0) {
        this.matchState = MATCH_STATE_POST_PGCR;
        this.matchStateTimer = 0;
        this.pendingEvents.push({ type: "match_state_changed", state: MATCH_STATE_POST_PGCR });
      }
    }
  }

  /**
   * Executes `sv_map_reset` (`0x17`): valid only in State `0`.
   */
  resetMatch(): boolean {
    if (this.matchState !== MATCH_STATE_ACTIVE) {
      return false;
    }
    this.gameTick = 0;
    this.teamScores[0] = 0;
    this.teamScores[1] = 0;
    this.slayerScoresA.fill(0);
    this.slayerScoresB.fill(0);
    this.droppedWeapons.length = 0;
    this.corpses.length = 0;
    this.race.bestLapTicks.fill(0);
    this.race.laps.fill(0);
    this.race.checkpointIndices.fill(0);
    this.koth.controlTicks.clear();
    this.koth.teamControlTicks = [0, 0];
    this.koth.activeHillIndex = 0;
    this.koth.hillMoveTimer = 0;
    this.koth.contested = false;
    this.koth.hillState = 0;
    for (const flag of this.ctfFlags.values()) {
      flag.position = { ...flag.homePosition };
      flag.carrierPlayerIndex = null;
      flag.atHome = true;
      flag.dropResetTicks = 0;
    }
    this.oddball.position = { ...this.oddball.homePosition };
    this.oddball.carrierPlayerIndex = null;
    this.oddball.dropResetTicks = 0;
    for (const p of this.players.values()) {
      p.score = 0;
      p.kills = 0;
      p.deaths = 0;
      p.suicides = 0;
      p.betrayals = 0;
      p.killingSpree = 0;
      p.multikillCount = 0;
      p.respawnPenaltyGrowth = 0;
      p.oddballHoldTicks = 0;
      p.holdingSkull = false;
      p.raceLap = 0;
      p.raceNextCheckpoint = 0;
      p.raceLapStartTick = 0;
      p.raceBestLapTicks = 0;
      p.raceCheckpointsPassed = 0;
      this.respawnPlayer(p);
    }
    this.pendingEvents.push({ type: "map_reset" });
    return true;
  }

  private updatePlayerPowerupsAndPickups(p: PlayerWorldState): void {
    // Overshield charge-up (60 ticks at +1/30 per tick, immune) & MP decay (-1/1350 per tick = 2700 ticks)
    if (p.overshieldChargeTicks > 0) {
      p.overshieldChargeTicks -= 1;
      p.shieldVitality = Math.fround(
        Math.min(OVERSHIELD_MAX_VITALITY, p.shieldVitality + OVERSHIELD_CHARGE_PER_TICK),
      );
      p.damageFlags |= 0x1000;
      if (p.overshieldChargeTicks === 0 || p.shieldVitality >= OVERSHIELD_MAX_VITALITY) {
        p.damageFlags &= ~0x10;
      }
      p.vitalityDirty = true;
    } else if (p.shieldVitality > 1.0) {
      p.shieldVitality = Math.fround(Math.max(1.0, p.shieldVitality - OVERSHIELD_DECAY_PER_TICK));
      if (p.shieldVitality <= 1.0) {
        p.damageFlags &= ~0x1000;
      }
      p.vitalityDirty = true;
      this.pendingEvents.push({
        type: "vitality",
        playerIndex: p.playerIndex,
        objectIndex: p.objectIndex,
        bodyVitality: p.bodyVitality,
        shieldVitality: p.shieldVitality,
        damageFlags: p.damageFlags,
      });
    }

    // Active Camo timer & 1/120 recovery/decay (FUN_00457a70, FUN_00514540, FUN_00519430)
    if (p.camoTimer > 0) {
      p.camoTimer -= 1;
      p.camoLevel = Math.fround(Math.min(1.0, p.camoLevel + ACTIVE_CAMO_RECOVERY_PER_TICK));
      p.camoVisibility = Math.fround(Math.max(0.05, 1.0 - p.camoLevel));
    } else if (p.camoLevel > 0.0) {
      p.camoLevel = Math.fround(Math.max(0.0, p.camoLevel - ACTIVE_CAMO_RECOVERY_PER_TICK));
      p.camoVisibility = Math.fround(Math.max(0.05, 1.0 - p.camoLevel));
    } else {
      p.camoVisibility = 1.0;
    }

    // Auto-pickup `eqip` spawners within pickup radius
    const r2 = EQUIPMENT_PICKUP_RADIUS * EQUIPMENT_PICKUP_RADIUS;
    for (const sp of this.equipmentSpawners) {
      if (!sp.active || !sp.activePermutation) continue;
      if (sp.activePermutation.itemClass !== "eqip") continue;
      const dx = p.position.x - sp.spawn.position.x;
      const dy = p.position.y - sp.spawn.position.y;
      const dz = p.position.z - sp.spawn.position.z;
      if (dx * dx + dy * dy + dz * dz > r2) continue;

      let picked = false;
      let vitalityModified = false;
      switch (sp.activePermutation.kind as EquipmentKind) {
        case "health_pack":
          if (p.bodyVitality < 1.0) {
            p.bodyVitality = 1.0;
            p.damageFlags &= ~0x04;
            p.vitalityDirty = true;
            vitalityModified = true;
            picked = true;
          }
          break;
        case "overshield":
          if ((this.gameVariant.flags & UNIVERSAL_FLAG_NO_SHIELDS) !== 0) {
            break;
          }
          p.shieldVitality = Math.max(1.0, p.shieldVitality);
          p.overshieldChargeTicks = OVERSHIELD_CHARGE_TICKS;
          p.damageFlags = (p.damageFlags & ~0x08) | 0x10 | 0x1000;
          p.vitalityDirty = true;
          vitalityModified = true;
          picked = true;
          break;
        case "active_camo":
          if ((this.gameVariant.flags & UNIVERSAL_FLAG_INVISIBLE_PLAYERS) !== 0) {
            break;
          }
          p.camoTimer = ACTIVE_CAMO_DURATION_TICKS;
          p.camoLevel = 1.0;
          p.camoBrokenTimer = 0;
          p.camoVisibility = 0.05;
          picked = true;
          break;
        case "frag_grenade":
          if ((this.gameVariant.flags & UNIVERSAL_FLAG_INFINITE_GRENADES) !== 0) {
            break;
          }
          if (p.grenadeCounts.frag < this.maxFragGrenades) {
            p.grenadeCounts.frag += 1;
            picked = true;
          }
          break;
        case "plasma_grenade":
          if ((this.gameVariant.flags & UNIVERSAL_FLAG_INFINITE_GRENADES) !== 0) {
            break;
          }
          if (p.grenadeCounts.plasma < this.maxPlasmaGrenades) {
            p.grenadeCounts.plasma += 1;
            picked = true;
          }
          break;
        default:
          break;
      }
      if (picked) {
        sp.active = false;
        sp.respawnTicks = sp.spawn.effectiveSpawnTimeSeconds * 30;
        this.pendingEvents.push({
          type: "item_picked_up",
          playerIndex: p.playerIndex,
          playerObjectIndex: p.objectIndex,
          itemObjectId: sp.objectIndex,
          itemClass: "eqip",
          definitionIndex: sp.activePermutation.itemDatum,
          isSwap: false,
        });
        if (vitalityModified) {
          this.pendingEvents.push({
            type: "vitality",
            playerIndex: p.playerIndex,
            objectIndex: p.objectIndex,
            bodyVitality: p.bodyVitality,
            shieldVitality: p.shieldVitality,
            damageFlags: p.damageFlags,
          });
        }
      }
    }
  }

  trySwapGroundWeapon(p: PlayerWorldState): boolean {
    const r2 = EQUIPMENT_PICKUP_RADIUS * EQUIPMENT_PICKUP_RADIUS;
    for (const sp of this.equipmentSpawners) {
      if (!sp.active || !sp.activePermutation || sp.activePermutation.itemClass !== "weap") {
        continue;
      }
      const dx = p.position.x - sp.spawn.position.x;
      const dy = p.position.y - sp.spawn.position.y;
      const dz = p.position.z - sp.spawn.position.z;
      if (dx * dx + dy * dy + dz * dz > r2) continue;
      if (!sp.activeWeaponDef) continue;

      const slot = Math.min(Math.max(p.weaponIndex, 0), p.weapons.length - 1);
      const prevWeapon = p.weapons[slot];
      const newObjIdx = this.allocateObjectIndex();
      p.weapons[slot] = {
        objectIndex: newObjIdx,
        definitionIndex: sp.activeWeaponDef.datum,
        def: sp.activeWeaponDef,
        roundsLoaded: sp.activeWeaponAmmoLoaded,
        roundsReserve: sp.activeWeaponAmmoReserve,
        heat: 0,
        age: 0,
        reloadTimer: 0,
        fireCooldown: 0,
      };
      if (prevWeapon) {
        sp.activeWeaponDef = prevWeapon.def;
        sp.activeWeaponAmmoLoaded = prevWeapon.roundsLoaded;
        sp.activeWeaponAmmoReserve = prevWeapon.roundsReserve;
        this.pendingEvents.push({
          type: "weapon_swapped",
          playerIndex: p.playerIndex,
          objectIndex: p.objectIndex,
          activeSlot: slot,
          weaponObjectId: newObjIdx,
          replacedWeaponObjectId: prevWeapon.objectIndex,
        });
      }
      this.pendingEvents.push({
        type: "item_picked_up",
        playerIndex: p.playerIndex,
        playerObjectIndex: p.objectIndex,
        itemObjectId: sp.objectIndex,
        itemClass: "weap",
        definitionIndex: sp.activePermutation.itemDatum,
        isSwap: !!prevWeapon,
        replacedWeaponObjectId: prevWeapon?.objectIndex,
      });
      sp.active = false;
      sp.respawnTicks = sp.spawn.effectiveSpawnTimeSeconds * 30;
      return true;
    }
    return false;
  }

  stepEquipmentSpawners(): void {
    for (const sp of this.equipmentSpawners) {
      if (sp.active) continue;
      sp.respawnTicks -= 1;
      if (sp.respawnTicks <= 0) {
        const perm = this.selectWeightedPermutation(sp.spawn.collection?.permutations ?? []);
        sp.activePermutation = perm;
        if (perm?.itemClass === "weap") {
          const wDef = this.combatConfig.weaponsByDatum.get(perm.itemDatum) ?? null;
          sp.activeWeaponDef = wDef;
          sp.activeWeaponAmmoLoaded = wDef ? wDef.magSize : 0;
          sp.activeWeaponAmmoReserve = wDef ? wDef.magInitial : 0;
        } else {
          sp.activeWeaponDef = null;
          sp.activeWeaponAmmoLoaded = 0;
          sp.activeWeaponAmmoReserve = 0;
        }
        sp.active = true;
        sp.respawnTicks = 0;
        if (perm && (perm.itemClass === "eqip" || perm.itemClass === "weap")) {
          this.pendingEvents.push({
            type: "item_spawned",
            itemObjectId: sp.objectIndex,
            itemClass: perm.itemClass,
            definitionIndex: perm.itemDatum,
            position: { ...sp.spawn.position },
            facing: sp.spawn.facing,
          });
        }
      }
    }
  }

  private getPlayerScoresSnapshot(): number[] {
    const scores = new Array<number>(16).fill(0);
    for (const p of this.players.values()) {
      if (p.playerIndex >= 0 && p.playerIndex < 16) {
        scores[p.playerIndex] = p.score;
      }
    }
    return scores;
  }

  /**
   * `haloce.exe` `FUN_00472000` Slayer kill handicap speed multiplier (`player+0x6c`).
   */
  applySlayerHandicap(killer: PlayerWorldState, victim: PlayerWorldState): void {
    const prevK = killer.speedMultiplier;
    let kMult = killer.speedMultiplier;
    if (kMult >= 1.0) {
      kMult = Math.max(1.0, kMult - 0.15);
    } else {
      kMult -= 0.02;
    }
    killer.speedMultiplier = Math.fround(Math.max(0.9, kMult));
    if (killer.speedMultiplier !== prevK) {
      this.pendingEvents.push({
        type: "speed_multiplier_changed",
        playerIndex: killer.playerIndex,
        speedMultiplier: killer.speedMultiplier,
      });
    }

    const prevV = victim.speedMultiplier;
    let vMult = victim.speedMultiplier;
    if (vMult < 1.0) {
      vMult = Math.min(1.0, vMult + 0.1);
    } else {
      vMult += 0.1;
    }
    victim.speedMultiplier = Math.fround(Math.min(1.5, vMult));
    if (victim.speedMultiplier !== prevV) {
      this.pendingEvents.push({
        type: "speed_multiplier_changed",
        playerIndex: victim.playerIndex,
        speedMultiplier: victim.speedMultiplier,
      });
    }
  }

  /**
   * `haloce.exe` `FUN_00470ec0` trailing-player catchup speed multiplier (`player+0x6c`).
   */
  applyCatchupSpeed(p: PlayerWorldState, maxScore: number): void {
    const prev = p.speedMultiplier;
    const diff = maxScore - p.score;
    if (diff <= 0) {
      p.speedMultiplier = 1.0;
    } else if (diff === 1) {
      p.speedMultiplier = Math.fround(1.1);
    } else {
      p.speedMultiplier = Math.fround(1.2);
    }
    if (p.speedMultiplier !== prev) {
      this.pendingEvents.push({
        type: "speed_multiplier_changed",
        playerIndex: p.playerIndex,
        speedMultiplier: p.speedMultiplier,
      });
    }
  }

  private stepGametypeRulesForPlayer(p: PlayerWorldState): void {
    if (this.gametype === "oddball") {
      if (this.oddball.carrierPlayerIndex === null) {
        const dx = p.position.x - this.oddball.position.x;
        const dy = p.position.y - this.oddball.position.y;
        const dz = p.position.z - this.oddball.position.z;
        if (dx * dx + dy * dy + dz * dz <= EQUIPMENT_PICKUP_RADIUS * EQUIPMENT_PICKUP_RADIUS) {
          this.oddball.carrierPlayerIndex = p.playerIndex;
          p.holdingSkull = true;
        }
      }
      const prevSpeed = p.speedMultiplier;
      if (p.holdingSkull) {
        this.oddball.position = { ...p.position };
        p.speedMultiplier =
          this.oddballSpeedMode === "fast"
            ? Math.fround(1.25)
            : this.oddballSpeedMode === "slow"
              ? Math.fround(0.75)
              : 1.0;
        p.oddballHoldTicks += 1;
        if (p.oddballHoldTicks % ODDBALL_SCORE_INTERVAL_TICKS === 0) {
          p.score += 1;
          this.pendingEvents.push({
            type: "gametype_event",
            gametype: "oddball",
            eventCode: 0x26,
            playerId: p.playerIndex,
            teamIndex: p.team,
            score: p.score,
          });
          this.pendingEvents.push({
            type: "scoreboard_updated",
            gametype: "oddball",
            playerScores: this.getPlayerScoresSnapshot(),
            teamScores: [...this.teamScores],
          });
        }
      } else {
        p.speedMultiplier = 1.0;
      }
      if (p.speedMultiplier !== prevSpeed) {
        this.pendingEvents.push({
          type: "speed_multiplier_changed",
          playerIndex: p.playerIndex,
          speedMultiplier: p.speedMultiplier,
        });
      }
    } else if (this.gametype === "ctf") {
      const pickupR2 = CTF_FLAG_PICKUP_RADIUS * CTF_FLAG_PICKUP_RADIUS;
      const captureR2 = CTF_FLAG_CAPTURE_RADIUS * CTF_FLAG_CAPTURE_RADIUS;
      const mustBeAtHome = this.gameVariant.ctf?.flagAtHomeToScore ?? true;
      for (const flag of this.ctfFlags.values()) {
        if (flag.carrierPlayerIndex === p.playerIndex) {
          flag.position = { ...p.position };
          const ownFlag = this.ctfFlags.get(p.team);
          if (ownFlag && (!mustBeAtHome || ownFlag.atHome)) {
            const dx = p.position.x - ownFlag.homePosition.x;
            const dy = p.position.y - ownFlag.homePosition.y;
            const dz = p.position.z - ownFlag.homePosition.z;
            if (dx * dx + dy * dy + dz * dz <= captureR2) {
              this.teamScores[p.team] = (this.teamScores[p.team] ?? 0) + 1;
              flag.carrierPlayerIndex = null;
              flag.position = { ...flag.homePosition };
              flag.atHome = true;
              flag.dropResetTicks = 0;
              this.pendingEvents.push({
                type: "gametype_event",
                gametype: "ctf",
                eventCode: 0x2d,
                playerId: p.playerIndex,
                teamIndex: p.team,
                score: this.teamScores[p.team],
              });
              this.pendingEvents.push({
                type: "scoreboard_updated",
                gametype: "ctf",
                playerScores: this.getPlayerScoresSnapshot(),
                teamScores: [...this.teamScores],
              });
            }
          }
          continue;
        }
        if (flag.carrierPlayerIndex !== null) continue;
        const dx = p.position.x - flag.position.x;
        const dy = p.position.y - flag.position.y;
        const dz = p.position.z - flag.position.z;
        if (dx * dx + dy * dy + dz * dz > pickupR2) continue;

        if (flag.team === p.team) {
          if (!flag.atHome) {
            flag.position = { ...flag.homePosition };
            flag.atHome = true;
            flag.dropResetTicks = 0;
            this.pendingEvents.push({
              type: "gametype_event",
              gametype: "ctf",
              eventCode: 0x2d,
              playerId: p.playerIndex,
              teamIndex: p.team,
              score: this.teamScores[p.team] ?? 0,
            });
          }
        } else {
          flag.carrierPlayerIndex = p.playerIndex;
          flag.atHome = false;
          flag.dropResetTicks = 0;
          this.pendingEvents.push({
            type: "gametype_event",
            gametype: "ctf",
            eventCode: 0x2d,
            playerId: p.playerIndex,
            teamIndex: p.team,
            score: this.teamScores[p.team] ?? 0,
          });
        }
      }
    }
  }

  stepGametypeWorld(): void {
    if (this.gametype === "ctf") {
      for (const flag of this.ctfFlags.values()) {
        if (!flag.atHome && flag.carrierPlayerIndex === null && flag.dropResetTicks > 0) {
          flag.dropResetTicks -= 1;
          if (flag.dropResetTicks <= 0) {
            flag.position = { ...flag.homePosition };
            flag.atHome = true;
            this.pendingEvents.push({
              type: "gametype_event",
              gametype: "ctf",
              eventCode: 0x2d,
              playerId: -1,
              teamIndex: flag.team,
              score: this.teamScores[flag.team] ?? 0,
            });
          }
        }
      }
    } else if (this.gametype === "oddball") {
      if (this.oddball.carrierPlayerIndex === null && this.oddball.dropResetTicks > 0) {
        this.oddball.dropResetTicks -= 1;
        if (this.oddball.dropResetTicks <= 0) {
          this.oddball.position = { ...this.oddball.homePosition };
          this.pendingEvents.push({
            type: "gametype_event",
            gametype: "oddball",
            eventCode: 0x26,
            playerId: -1,
            teamIndex: 0,
            score: 0,
          });
        }
      }
    } else if (this.gametype === "koth" && this.koth.hills.length > 0) {
      const hill = this.koth.hills[this.koth.activeHillIndex % this.koth.hills.length];
      const r2 = this.koth.hillRadius * this.koth.hillRadius;
      const occupants: PlayerWorldState[] = [];
      for (const p of this.players.values()) {
        if (p.dead) continue;
        const dx = p.position.x - hill.x;
        const dy = p.position.y - hill.y;
        if (dx * dx + dy * dy <= r2) {
          occupants.push(p);
        }
      }
      const isTeamGame = this.teamPlay || this.gameVariant.teams;
      let contested = false;
      if (isTeamGame) {
        const teamsPresent = new Set<number>();
        for (const p of occupants) teamsPresent.add(p.team);
        contested = teamsPresent.size > 1;
      } else {
        contested = occupants.length > 1;
      }
      this.koth.contested = contested;
      if (contested) {
        this.koth.hillState = KOTH_CONTESTED_STATE;
      } else if (occupants.length > 0) {
        this.koth.hillState = isTeamGame ? occupants[0].team + 1 : 1;
        for (const p of occupants) {
          const ticks = (this.koth.controlTicks.get(p.playerIndex) ?? 0) + 1;
          this.koth.controlTicks.set(p.playerIndex, ticks);
          if (ticks % KOTH_SCORE_INTERVAL_TICKS === 0) {
            p.score += 1;
            this.pendingEvents.push({
              type: "gametype_event",
              gametype: "koth",
              eventCode: 0x26,
              playerId: p.playerIndex,
              teamIndex: p.team,
              score: p.score,
            });
            this.pendingEvents.push({
              type: "scoreboard_updated",
              gametype: "koth",
              playerScores: this.getPlayerScoresSnapshot(),
              teamScores: [...this.teamScores],
              hillState: this.koth.hillState,
            });
          }
          this.koth.teamControlTicks[p.team] = (this.koth.teamControlTicks[p.team] ?? 0) + 1;
        }
      } else {
        this.koth.hillState = 0;
      }
      if (this.koth.hillMoveIntervalTicks > 0) {
        this.koth.hillMoveTimer += 1;
        if (this.koth.hillMoveTimer >= this.koth.hillMoveIntervalTicks) {
          this.koth.hillMoveTimer = 0;
          this.koth.activeHillIndex = (this.koth.activeHillIndex + 1) % this.koth.hills.length;
        }
      }
    } else if (this.gametype === "race" && this.race.checkpoints.length > 0) {
      const cpCount = this.race.checkpoints.length;
      for (const p of this.players.values()) {
        if (p.dead) continue;
        const cp = this.race.checkpoints[p.raceNextCheckpoint % cpCount];
        const dx = p.position.x - cp.x;
        const dy = p.position.y - cp.y;
        const dz = Math.abs(p.position.z - cp.z);
        const inVehicle = p.vehicleId !== null;
        const hit = inVehicle
          ? dx * dx + dy * dy + dz * dz <= RACE_VEHICLE_TRIGGER_RADIUS * RACE_VEHICLE_TRIGGER_RADIUS
          : dx * dx + dy * dy <= RACE_FOOT_TRIGGER_RADIUS_H * RACE_FOOT_TRIGGER_RADIUS_H &&
            dz <= RACE_FOOT_TRIGGER_RADIUS_Z;
        if (hit) {
          p.raceCheckpointsPassed += 1;
          p.raceNextCheckpoint = (p.raceNextCheckpoint + 1) % cpCount;
          if (p.playerIndex >= 0 && p.playerIndex < 16) {
            this.race.checkpointIndices[p.playerIndex] = p.raceNextCheckpoint;
          }
          if (p.raceNextCheckpoint === 0) {
            const lapTicks = this.gameTick - p.raceLapStartTick;
            p.raceLapStartTick = this.gameTick;
            p.raceLap += 1;
            p.score = p.raceLap;
            if (p.playerIndex >= 0 && p.playerIndex < 16) {
              this.race.laps[p.playerIndex] = p.raceLap;
            }
            if (p.raceBestLapTicks === 0 || lapTicks < p.raceBestLapTicks) {
              p.raceBestLapTicks = lapTicks;
              if (p.playerIndex >= 0 && p.playerIndex < 16) {
                this.race.bestLapTicks[p.playerIndex] = lapTicks;
              }
              this.pendingEvents.push({
                type: "gametype_event",
                gametype: "race",
                eventCode: 0x26,
                playerId: p.playerIndex,
                teamIndex: p.team,
                score: lapTicks,
              });
            }
            this.pendingEvents.push({
              type: "gametype_event",
              gametype: "race",
              eventCode: 0x16,
              playerId: p.playerIndex,
              teamIndex: p.team,
              score: p.raceLap,
            });
            this.pendingEvents.push({
              type: "scoreboard_updated",
              gametype: "race",
              playerScores: [...this.race.laps],
              teamScores: [...this.teamScores],
              raceBestLapTicks: [...this.race.bestLapTicks],
              raceCheckpoints: [...this.race.checkpointIndices],
            });
          }
        }
      }
    } else if (this.gametype === "slayer" && this.catchupSpeedEnabled) {
      let maxScore = -Infinity;
      for (const p of this.players.values()) {
        if (p.score > maxScore) maxScore = p.score;
      }
      if (Number.isFinite(maxScore)) {
        for (const p of this.players.values()) {
          this.applyCatchupSpeed(p, maxScore);
        }
      }
    }
  }

  getPlayerCameraZ(p: PlayerWorldState): number {
    return Math.fround(
      p.position.z +
        this.physics.standingCameraHeight * (1 - p.crouchScale) +
        this.physics.crouchingCameraHeight * p.crouchScale,
    );
  }

  getPlayerEyePosition(p: PlayerWorldState): Vec3 {
    return {
      x: p.position.x,
      y: p.position.y,
      z: this.getPlayerCameraZ(p),
    };
  }

  aimNormal(p: PlayerWorldState): Vec3 {
    const cosP = Math.cos(p.pitch);
    return {
      x: Math.cos(p.yaw) * cosP,
      y: Math.sin(p.yaw) * cosP,
      z: Math.sin(p.pitch),
    };
  }
}

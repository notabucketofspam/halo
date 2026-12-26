/**
 * Lightweight `sbsp` collision-BSP floor-height sampler for Halo CE `.map` files.
 *
 * Parses the scenario's first `sbsp` tag `collision_bsp` block (planes, surfaces,
 * edges, vertices) and extracts all upward-facing walkable triangles (`nz >= 0.25`).
 * At runtime, `sampleFloorZ(x, y, refZ, maxStepUp)` returns the highest walkable
 * surface whose `z <= refZ + maxStepUp`, falling back to `null` if no surface
 * lies directly beneath `(x, y)`.
 */

import fs from "node:fs";
import path from "node:path";

export const SURFACE_FLAG_TWO_SIDED = 0x01;
export const SURFACE_FLAG_INVISIBLE = 0x02;
export const SURFACE_FLAG_CLIMBABLE = 0x04;
export const SURFACE_FLAG_BREAKABLE = 0x08;

export interface MapSpawnPoint {
  x: number;
  y: number;
  z: number;
  facing: number; // +0x0c float32 yaw (radians)
  teamIndex: number; // +0x10 int16
  bspIndex: number; // +0x12 int16
  type0: number; // +0x14 uint16 gametype enum
  type1: number; // +0x16 uint16 gametype enum
  type2: number; // +0x18 uint16 gametype enum
  type3: number; // +0x1a uint16 gametype enum
}

export interface MapBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

export interface BipedPhysicsConfig {
  // matg+0x170 (`player_information`, puVar16[0x0d..0x15] at +0x34..+0x54)
  runForwardSpeed: number;
  runBackwardSpeed: number;
  runSidewaysSpeed: number;
  runAccelPerSec: number;
  sneakForwardSpeed: number;
  sneakBackwardSpeed: number;
  sneakSidewaysSpeed: number;
  sneakAccelPerSec: number;
  airborneAccelPerSec: number;

  // matg+0x188 (`falling_damage`, ptr at +0x18c, fields at +0x8c..+0x94 wu/tick)
  fallDamageMaxVelPerTick: number;
  fallDamageMinVelPerTick: number;
  fallDamageHarmfulVelPerTick: number;

  // matg+0x188 `falling_damage` jpt! tags (`fd+0x1c` globals\falling, `fd+0x38` globals\distance)
  fallingDamageLower: number; // jpt!+0x1d0
  fallingDamageUpperMin: number; // jpt!+0x1d4
  fallingDamageUpperMax: number; // jpt!+0x1d8
  distanceDamageLower: number; // jpt!+0x1d0
  distanceDamageUpperMin: number; // jpt!+0x1d4
  distanceDamageUpperMax: number; // jpt!+0x1d8

  // bipd+0x70 `coll` tag vitality & shield recharge
  maxBodyVitality: number; // coll+0x08
  maxShieldVitality: number; // coll+0x0cc
  shieldRechargeDamageThreshold: number; // coll+0x108 (min damage to reset recharge delay)
  shieldRechargeDelayTicks: number; // Math.round(coll+0x10c * 30)
  shieldRechargeTimeTicks: number; // Math.round(coll+0x110 * 30)

  // bipd (`characters\cyborg_mp\cyborg_mp` or matg+0x164 entry +0x10)
  defaultAccelerationScale: number; // bipd+0x20
  slopeDownScale: number; // bipd+0x364
  slopeUpScale: number; // bipd+0x370
  jumpVelocityPerTick: number; // bipd+0x3b4
  softLandingMaxDurationSec: number; // bipd+0x3d4
  hardLandingMaxDurationSec: number; // bipd+0x3d8
  softLandingVelocityPerSec: number; // bipd+0x3dc
  hardLandingVelocityPerSec: number; // bipd+0x3e0
  maxFallVelocityPerSec: number; // bipd+0x3e4
  standingCameraHeight: number; // bipd+0x400
  crouchingCameraHeight: number; // bipd+0x404
  standingHeight: number; // bipd+0x424
  crouchHeight: number; // bipd+0x428
  bipedRadius: number; // bipd+0x42c
  crouchTransitionPerTick: number; // bipd+0x4cc
  maxWalkableNormalZ: number; // bipd+0x4d0
  slopeDownStart: number; // bipd+0x4d4
  slopeDownMax: number; // bipd+0x4d8
  slopeUpStart: number; // bipd+0x4dc
  slopeUpMax: number; // bipd+0x4e0
}

/**
 * Verified retail Halo CE PC (`bloodgulch.map` / `cyborg_mp` index 147) defaults.
 * Used as fallback when no `.map` file is loaded (e.g. synthetic unit tests).
 */
export const DEFAULT_BIPED_PHYSICS_CONFIG: BipedPhysicsConfig = {
  runForwardSpeed: Math.fround(2.25),
  runBackwardSpeed: Math.fround(2.0),
  runSidewaysSpeed: Math.fround(2.0),
  runAccelPerSec: Math.fround(0.32),
  sneakForwardSpeed: Math.fround(0.9),
  sneakBackwardSpeed: Math.fround(0.65),
  sneakSidewaysSpeed: Math.fround(0.6),
  sneakAccelPerSec: Math.fround(0.16),
  airborneAccelPerSec: Math.fround(0.035),
  fallDamageMaxVelPerTick: Math.fround(0.3430028), // 0x3eaf9e10
  fallDamageMinVelPerTick: Math.fround(0.1462569), // 0x3e15c45d
  fallDamageHarmfulVelPerTick: Math.fround(0.2068385), // 0x3e53cd76
  fallingDamageLower: Math.fround(10.0), // globals\falling jpt!+0x1d0
  fallingDamageUpperMin: Math.fround(155.0), // globals\falling jpt!+0x1d4
  fallingDamageUpperMax: Math.fround(155.0), // globals\falling jpt!+0x1d8
  distanceDamageLower: Math.fround(105.0), // globals\distance jpt!+0x1d0
  distanceDamageUpperMin: Math.fround(105.0), // globals\distance jpt!+0x1d4
  distanceDamageUpperMax: Math.fround(105.0), // globals\distance jpt!+0x1d8
  maxBodyVitality: Math.fround(75.0), // coll+0x08
  maxShieldVitality: Math.fround(75.0), // coll+0x0cc
  shieldRechargeDamageThreshold: 0.0,
  shieldRechargeDelayTicks: 180, // Math.round(6.0 * 30)
  shieldRechargeTimeTicks: 120, // Math.round(4.0 * 30)
  defaultAccelerationScale: Math.fround(1.0),
  slopeDownScale: Math.fround(1.25),
  slopeUpScale: Math.fround(0.65),
  jumpVelocityPerTick: Math.fround(0.07),
  softLandingMaxDurationSec: Math.fround(0.6),
  hardLandingMaxDurationSec: Math.fround(1.0),
  softLandingVelocityPerSec: Math.fround(1.5),
  hardLandingVelocityPerSec: Math.fround(5.0),
  maxFallVelocityPerSec: Math.fround(8.0),
  standingCameraHeight: Math.fround(0.62),
  crouchingCameraHeight: Math.fround(0.35),
  standingHeight: Math.fround(0.7),
  crouchHeight: Math.fround(0.5),
  bipedRadius: Math.fround(0.2),
  crouchTransitionPerTick: Math.fround(1 / 6),
  maxWalkableNormalZ: Math.fround(0.70710677),
  slopeDownStart: Math.fround(-0.34202012),
  slopeDownMax: Math.fround(-0.70710677),
  slopeUpStart: Math.fround(0.34202012),
  slopeUpMax: Math.fround(0.70710677),
};

export const NETGAME_FLAG_TELEPORT_FROM = 6;
export const NETGAME_FLAG_TELEPORT_TO = 7;

export interface TeleporterFlag {
  index: number; // original netgame_flags index
  x: number; // +0x00 float32
  y: number; // +0x04 float32
  z: number; // +0x08 float32
  facing: number; // +0x0c float32 yaw (radians)
  type: number; // +0x10 int16 (6 = teleport_from, 7 = teleport_to)
  channel: number; // +0x12 int16 team_index / pairing ID
}

export interface TeleporterPair {
  src: TeleporterFlag;
  dst: TeleporterFlag;
}

export interface DamageEffectDef {
  datum: number;
  tagIndex: number;
  name: string;
  radiusMin: number; // +0x00
  radiusMax: number; // +0x04
  flags: number; // +0x1c4 (low 16 bits = category: 2 = melee)
  category: number; // low 16 bits of +0x1c4
  isMelee: boolean; // category === 2 (triggers FUN_0051dc10 back-smack)
  flagsHi: number; // +0x1c8 (bit 1 = headshot instant-kill, bit 5 = 2x veh impulse/explosive, bit 9 = bypasses_shields, bit 11 = 2x MP headshot)
  bypassesShields: boolean;
  isHeadshotInstantKill: boolean; // (flagsHi & 0x0002) !== 0
  isExplosive: boolean; // (flagsHi & 0x0020) !== 0
  isMpDoubleHeadshot: boolean; // (flagsHi & 0x0800) !== 0
  lowerBound: number; // +0x1d0
  upperMin: number; // +0x1d4
  upperMax: number; // +0x1d8
  vehiclePassthrough: number; // +0x1dc
  activeCamoDamage: number; // +0x1e0
  instantaneousAcceleration: number; // +0x1f4
}

export interface ProjectileDef {
  datum: number;
  tagIndex: number;
  name: string;
  flags: number; // +0x17c (0x02 = frag bounce, 0x06 = plasma sticky)
  detonationTimerMin: number; // +0x1a4 (s)
  detonationTimerMax: number; // +0x1a8 (s)
  fuseTimerMin: number; // +0x1bc (s)
  fuseTimerMax: number; // +0x1c0 (s)
  airGravityScale: number; // +0x1e0
  initialVelocity: number; // +0x1e4 (wu/tick)
  finalVelocity: number; // +0x1e8 (wu/tick)
  homingTurningRate: number; // +0x1ec (rad/s, 0.575959 for Plasma Pistol charged bolt)
  impactDamageDatum: number; // +0x224
  attachedDamageDatum: number; // +0x214
  detonationEffectDatum: number; // +0x1ac
  damageEffect?: DamageEffectDef;
  attachedDamageEffect?: DamageEffectDef;
  allowHeadshot?: boolean;
  instantKillHeadshot?: boolean;
  materialResponseRestitution?: number; // from proj+0x240 material_responses
}

export interface WeaponTriggerDef {
  rpsMin: number; // trg+0x04
  rpsMax: number; // trg+0x08
  projectilesPerShot: number; // trg+0x6e int16
  minErr: number; // trg+0x7c (rad)
  err: number; // trg+0x80 (rad)
  projectileDatum: number; // trg+0x94
  projectile?: ProjectileDef;
}

export interface WeaponDef {
  datum: number;
  tagIndex: number;
  name: string;
  magInitial: number;
  magMax: number;
  magSize: number;
  chamberTimeSec: number; // +0x14
  rpsMin: number; // trg+0x04
  rpsMax: number; // trg+0x08
  projectilesPerShot: number; // trg+0x6e int16
  minErr: number; // trg+0x7c (rad)
  err: number; // trg+0x80 (rad)
  projectileDatum: number; // trg+0x94
  triggers?: WeaponTriggerDef[]; // all trg[0..n-1] (e.g. Plasma Pistol trg[1] charged bolt)
  meleeDamageDatum: number; // weap+0x394
  meleeDamageEffect?: DamageEffectDef;
  projectile?: ProjectileDef;
  isBattery: boolean;
}

export interface MapCombatConfig {
  weapons: Record<string, WeaponDef>;
  projectiles: Record<string, ProjectileDef>;
  damageEffects: Record<string, DamageEffectDef>;
  weaponsByDatum: Map<number, WeaponDef>;
  projectilesByDatum: Map<number, ProjectileDef>;
  damageEffectsByDatum: Map<number, DamageEffectDef>;
}

export interface WorldRayHit {
  t: number;
  point: Vec3;
  nx: number;
  ny: number;
  nz: number;
  source?: string;
}

function makeDefaultDamageEffect(
  datum: number,
  tagIndex: number,
  name: string,
  radiusMin: number,
  radiusMax: number,
  flags: number,
  lowerBound: number,
  upperMin: number,
  upperMax: number,
  bypassesShields = false,
  extras?: {
    flagsHi?: number;
    vehiclePassthrough?: number;
    activeCamoDamage?: number;
    instantaneousAcceleration?: number;
  },
): DamageEffectDef {
  const category = flags & 0xffff;
  const flagsHi = (extras?.flagsHi ?? 0) | (bypassesShields ? 0x200 : 0);
  return {
    datum,
    tagIndex,
    name,
    radiusMin: Math.fround(radiusMin),
    radiusMax: Math.fround(radiusMax),
    flags,
    category,
    isMelee: category === 2,
    flagsHi,
    bypassesShields: (flagsHi & 0x200) !== 0,
    isHeadshotInstantKill: (flagsHi & 0x0002) !== 0,
    isExplosive: (flagsHi & 0x0020) !== 0,
    isMpDoubleHeadshot: (flagsHi & 0x0800) !== 0,
    lowerBound: Math.fround(lowerBound),
    upperMin: Math.fround(upperMin),
    upperMax: Math.fround(upperMax),
    vehiclePassthrough: Math.fround(extras?.vehiclePassthrough ?? 0),
    activeCamoDamage: Math.fround(extras?.activeCamoDamage ?? 0),
    instantaneousAcceleration: Math.fround(extras?.instantaneousAcceleration ?? 0),
  };
}

function buildDefaultCombatConfig(): MapCombatConfig {
  const dmgEntries: DamageEffectDef[] = [
    makeDefaultDamageEffect(0xe3760202, 514, "weapons\\pistol\\bullet", 0, 0, 0x00020000, 25, 25, 25, false, { flagsHi: 0x0002, activeCamoDamage: 0.45 }),
    makeDefaultDamageEffect(0xe2a3012f, 303, "weapons\\assault rifle\\bullet", 0, 0, 0x00020000, 10, 10, 10, false, { activeCamoDamage: 0.25 }),
    makeDefaultDamageEffect(0xe6890515, 1301, "weapons\\sniper rifle\\sniper bullet", 0, 0, 0x00050000, 101, 101, 101, false, { flagsHi: 0x0002, activeCamoDamage: 1.0 }),
    makeDefaultDamageEffect(0xe5b50441, 1089, "weapons\\shotgun\\pellet", 0, 0, 0x000c0000, 8, 18, 25, false, { activeCamoDamage: 0.18 }),
    makeDefaultDamageEffect(0xe52803b4, 948, "weapons\\rocket launcher\\explosion", 0.5, 2.0, 0x00040000, 80, 300, 330, false, { flagsHi: 0x0020, activeCamoDamage: 1.0, instantaneousAcceleration: 6.0 }),
    makeDefaultDamageEffect(0xe6070493, 1171, "weapons\\plasma rifle\\bolt", 0, 0, 0x000a0000, 10, 12, 14, false, { flagsHi: 0x0804, activeCamoDamage: 0.12 }),
    makeDefaultDamageEffect(0xe76a05f6, 1526, "weapons\\plasma pistol\\bolt", 0, 0, 0x000a0000, 10, 16, 20, false, { activeCamoDamage: 0.12 }),
    makeDefaultDamageEffect(0xe7860612, 1554, "weapons\\plasma pistol\\charged bolt", 0, 0, 0x000a0003, 70, 70, 70, false, { activeCamoDamage: 1.0 }),
    makeDefaultDamageEffect(0xe63504c1, 1217, "weapons\\frag grenade\\explosion", 1.5, 2.5, 0x00030000, 80, 120, 120, false, { flagsHi: 0x0020, activeCamoDamage: 0.6, instantaneousAcceleration: 4.0 }),
    makeDefaultDamageEffect(0xe7be064a, 1610, "weapons\\plasma grenade\\attached", 0, 0, 0x00030003, 80, 120, 120, false, { activeCamoDamage: 0.0, instantaneousAcceleration: 4.0 }),
    makeDefaultDamageEffect(0xe6c0054c, 1356, "weapons\\plasma grenade\\explosion", 0.5, 2.0, 0x00030003, 80, 120, 120, false, { flagsHi: 0x0020, activeCamoDamage: 1.0, instantaneousAcceleration: 4.0 }),
    makeDefaultDamageEffect(0xe35a01e6, 486, "weapons\\pistol\\melee", 0.5, 0.5, 0x00060002, 40, 50, 60),
    makeDefaultDamageEffect(0xe281010d, 269, "weapons\\assault rifle\\melee", 0.5, 0.5, 0x00060002, 40, 50, 60),
    makeDefaultDamageEffect(0xe66b04f7, 1271, "weapons\\sniper rifle\\melee", 0.5, 0.5, 0x00060002, 40, 50, 60),
    makeDefaultDamageEffect(0xe59b0427, 1063, "weapons\\shotgun\\melee", 0.5, 0.5, 0x00060002, 40, 50, 60),
    makeDefaultDamageEffect(0xe64204ce, 1230, "weapons\\rocket launcher\\melee", 0.5, 0.5, 0x00060002, 40, 50, 60),
    makeDefaultDamageEffect(0xe5f60482, 1154, "weapons\\plasma rifle\\melee", 0.5, 0.5, 0x00060002, 40, 50, 60),
    makeDefaultDamageEffect(0xe75c05e8, 1512, "weapons\\plasma pistol\\melee", 0.5, 0.5, 0x00060002, 40, 50, 60),
  ];

  const damageEffects: Record<string, DamageEffectDef> = {};
  const damageEffectsByDatum = new Map<number, DamageEffectDef>();
  for (const d of dmgEntries) {
    damageEffects[d.name] = d;
    damageEffectsByDatum.set(d.datum, d);
  }

  const projEntries: ProjectileDef[] = [
    {
      datum: 0xe3750201,
      tagIndex: 513,
      name: "weapons\\pistol\\bullet",
      flags: 0,
      detonationTimerMin: 0,
      detonationTimerMax: 0,
      fuseTimerMin: 0,
      fuseTimerMax: 0,
      airGravityScale: 10.0,
      initialVelocity: Math.fround(10.0),
      finalVelocity: Math.fround(10.0),
      homingTurningRate: 0,
      impactDamageDatum: 0xe3760202,
      attachedDamageDatum: 0xffffffff,
      detonationEffectDatum: 0xffffffff,
      damageEffect: damageEffectsByDatum.get(0xe3760202),
      allowHeadshot: true,
      instantKillHeadshot: false,
    },
    {
      datum: 0xe29f012b,
      tagIndex: 299,
      name: "weapons\\assault rifle\\bullet",
      flags: 0,
      detonationTimerMin: 0,
      detonationTimerMax: 0,
      fuseTimerMin: 0,
      fuseTimerMax: 0,
      airGravityScale: 5.0,
      initialVelocity: Math.fround(10.8),
      finalVelocity: Math.fround(10.8),
      homingTurningRate: 0,
      impactDamageDatum: 0xe2a3012f,
      attachedDamageDatum: 0xffffffff,
      detonationEffectDatum: 0xffffffff,
      damageEffect: damageEffectsByDatum.get(0xe2a3012f),
      allowHeadshot: false,
      instantKillHeadshot: false,
    },
    {
      datum: 0xe6870513,
      tagIndex: 1299,
      name: "weapons\\sniper rifle\\sniper bullet",
      flags: 0,
      detonationTimerMin: 0,
      detonationTimerMax: 0,
      fuseTimerMin: 0,
      fuseTimerMax: 0,
      airGravityScale: 10.0,
      initialVelocity: Math.fround(33.3333),
      finalVelocity: Math.fround(33.3333),
      homingTurningRate: 0,
      impactDamageDatum: 0xe6890515,
      attachedDamageDatum: 0xffffffff,
      detonationEffectDatum: 0xffffffff,
      damageEffect: damageEffectsByDatum.get(0xe6890515),
      allowHeadshot: true,
      instantKillHeadshot: true,
    },
    {
      datum: 0xe5b40440,
      tagIndex: 1088,
      name: "weapons\\shotgun\\pellet",
      flags: 0,
      detonationTimerMin: 0,
      detonationTimerMax: 0,
      fuseTimerMin: 0,
      fuseTimerMax: 0,
      airGravityScale: 1.0,
      initialVelocity: Math.fround(4.66667),
      finalVelocity: Math.fround(3.33333),
      homingTurningRate: 0,
      impactDamageDatum: 0xe5b50441,
      attachedDamageDatum: 0xffffffff,
      detonationEffectDatum: 0xffffffff,
      damageEffect: damageEffectsByDatum.get(0xe5b50441),
      allowHeadshot: false,
      instantKillHeadshot: false,
    },
    {
      datum: 0xe51903a5,
      tagIndex: 933,
      name: "weapons\\rocket launcher\\rocket",
      flags: 0,
      detonationTimerMin: 0,
      detonationTimerMax: 0,
      fuseTimerMin: 0,
      fuseTimerMax: 0,
      airGravityScale: 10.0,
      initialVelocity: Math.fround(0.4),
      finalVelocity: Math.fround(0.333333),
      homingTurningRate: 0,
      impactDamageDatum: 0xe52803b4,
      attachedDamageDatum: 0xffffffff,
      detonationEffectDatum: 0xffffffff,
      damageEffect: damageEffectsByDatum.get(0xe52803b4),
      allowHeadshot: false,
      instantKillHeadshot: false,
    },
    {
      datum: 0xe602048e,
      tagIndex: 1166,
      name: "weapons\\plasma rifle\\bolt",
      flags: 0,
      detonationTimerMin: 0,
      detonationTimerMax: 0,
      fuseTimerMin: 0,
      fuseTimerMax: 0,
      airGravityScale: 50.0,
      initialVelocity: Math.fround(1.66667),
      finalVelocity: Math.fround(0.833333),
      homingTurningRate: 0,
      impactDamageDatum: 0xe6070493,
      attachedDamageDatum: 0xffffffff,
      detonationEffectDatum: 0xffffffff,
      damageEffect: damageEffectsByDatum.get(0xe6070493),
      allowHeadshot: false,
      instantKillHeadshot: false,
    },
    {
      datum: 0xe76605f2,
      tagIndex: 1522,
      name: "weapons\\plasma pistol\\bolt",
      flags: 0,
      detonationTimerMin: 0,
      detonationTimerMax: 0,
      fuseTimerMin: 0,
      fuseTimerMax: 0,
      airGravityScale: 0.0,
      initialVelocity: Math.fround(0.833333),
      finalVelocity: Math.fround(0.5),
      homingTurningRate: 0,
      impactDamageDatum: 0xe76a05f6,
      attachedDamageDatum: 0xffffffff,
      detonationEffectDatum: 0xffffffff,
      damageEffect: damageEffectsByDatum.get(0xe76a05f6),
      allowHeadshot: false,
      instantKillHeadshot: false,
    },
    {
      datum: 0xe77c0608,
      tagIndex: 1544,
      name: "weapons\\plasma pistol\\charged bolt",
      flags: 0x01,
      detonationTimerMin: 0,
      detonationTimerMax: 0,
      fuseTimerMin: 0,
      fuseTimerMax: 0,
      airGravityScale: 0.0,
      initialVelocity: Math.fround(0.5),
      finalVelocity: Math.fround(0.333333),
      homingTurningRate: Math.fround(0.575959),
      impactDamageDatum: 0xe7860612,
      attachedDamageDatum: 0xffffffff,
      detonationEffectDatum: 0xffffffff,
      damageEffect: damageEffectsByDatum.get(0xe7860612),
      allowHeadshot: false,
      instantKillHeadshot: false,
    },
    {
      datum: 0xe7aa0636,
      tagIndex: 1590,
      name: "weapons\\frag grenade\\frag grenade",
      flags: 0x02,
      detonationTimerMin: 1.5,
      detonationTimerMax: 2.25,
      fuseTimerMin: 0.5,
      fuseTimerMax: 0.5,
      airGravityScale: 10.0,
      initialVelocity: 0,
      finalVelocity: 0,
      homingTurningRate: 0,
      impactDamageDatum: 0xe63504c1,
      attachedDamageDatum: 0xffffffff,
      detonationEffectDatum: 0xffffffff,
      damageEffect: damageEffectsByDatum.get(0xe63504c1),
      allowHeadshot: false,
      instantKillHeadshot: false,
    },
    {
      datum: 0xe7b70643,
      tagIndex: 1603,
      name: "weapons\\plasma grenade\\plasma grenade",
      flags: 0x06,
      detonationTimerMin: 0.0,
      detonationTimerMax: 2.25,
      fuseTimerMin: 2.0,
      fuseTimerMax: 2.0,
      airGravityScale: 10.0,
      initialVelocity: 0,
      finalVelocity: 0,
      homingTurningRate: 0,
      impactDamageDatum: 0xe6c0054c,
      attachedDamageDatum: 0xe7be064a,
      detonationEffectDatum: 0xffffffff,
      damageEffect: damageEffectsByDatum.get(0xe6c0054c),
      attachedDamageEffect: damageEffectsByDatum.get(0xe7be064a),
      allowHeadshot: false,
      instantKillHeadshot: false,
    },
  ];

  const projectiles: Record<string, ProjectileDef> = {};
  const projectilesByDatum = new Map<number, ProjectileDef>();
  for (const pr of projEntries) {
    projectiles[pr.name] = pr;
    projectilesByDatum.set(pr.datum, pr);
  }

  const weapEntries: WeaponDef[] = [
    {
      datum: 0xe34d01d9,
      tagIndex: 473,
      name: "weapons\\pistol\\pistol",
      magInitial: 60,
      magMax: 120,
      magSize: 12,
      chamberTimeSec: Math.fround(2.17),
      rpsMin: 3.5,
      rpsMax: 3.5,
      projectilesPerShot: 1,
      minErr: Math.fround(0.00349066),
      err: Math.fround(0.0349066),
      projectileDatum: 0xe3750201,
      meleeDamageDatum: 0xe35a01e6,
      meleeDamageEffect: damageEffectsByDatum.get(0xe35a01e6),
      projectile: projectilesByDatum.get(0xe3750201),
      isBattery: false,
    },
    {
      datum: 0xe25e00ea,
      tagIndex: 234,
      name: "weapons\\assault rifle\\assault rifle",
      magInitial: 240,
      magMax: 600,
      magSize: 60,
      chamberTimeSec: Math.fround(3.4),
      rpsMin: 15.0,
      rpsMax: 15.0,
      projectilesPerShot: 1,
      minErr: Math.fround(0.0349066),
      err: Math.fround(0.113446),
      projectileDatum: 0xe29f012b,
      meleeDamageDatum: 0xe281010d,
      meleeDamageEffect: damageEffectsByDatum.get(0xe281010d),
      projectile: projectilesByDatum.get(0xe29f012b),
      isBattery: false,
    },
    {
      datum: 0xe65a04e6,
      tagIndex: 1254,
      name: "weapons\\sniper rifle\\sniper rifle",
      magInitial: 12,
      magMax: 24,
      magSize: 4,
      chamberTimeSec: 0,
      rpsMin: 2.0,
      rpsMax: 2.0,
      projectilesPerShot: 1,
      minErr: Math.fround(0.00872665),
      err: Math.fround(0.00872665),
      projectileDatum: 0xe6870513,
      meleeDamageDatum: 0xe66b04f7,
      meleeDamageEffect: damageEffectsByDatum.get(0xe66b04f7),
      projectile: projectilesByDatum.get(0xe6870513),
      isBattery: false,
    },
    {
      datum: 0xe5890415,
      tagIndex: 1045,
      name: "weapons\\shotgun\\shotgun",
      magInitial: 24,
      magMax: 60,
      magSize: 12,
      chamberTimeSec: Math.fround(0.4),
      rpsMin: 1.0,
      rpsMax: 1.0,
      projectilesPerShot: 15,
      minErr: Math.fround(0.174533),
      err: Math.fround(0.174533),
      projectileDatum: 0xe5b40440,
      meleeDamageDatum: 0xe59b0427,
      meleeDamageEffect: damageEffectsByDatum.get(0xe59b0427),
      projectile: projectilesByDatum.get(0xe5b40440),
      isBattery: false,
    },
    {
      datum: 0xe63b04c7,
      tagIndex: 1223,
      name: "weapons\\rocket launcher\\rocket launcher",
      magInitial: 4,
      magMax: 8,
      magSize: 2,
      chamberTimeSec: Math.fround(5.0),
      rpsMin: 0.5,
      rpsMax: 0.5,
      projectilesPerShot: 1,
      minErr: 0,
      err: 0,
      projectileDatum: 0xe51903a5,
      meleeDamageDatum: 0xe64204ce,
      meleeDamageEffect: damageEffectsByDatum.get(0xe64204ce),
      projectile: projectilesByDatum.get(0xe51903a5),
      isBattery: false,
    },
    {
      datum: 0xe5e0046c,
      tagIndex: 1132,
      name: "weapons\\plasma rifle\\plasma rifle",
      magInitial: 0,
      magMax: 0,
      magSize: 0,
      chamberTimeSec: 0,
      rpsMin: 7.0,
      rpsMax: 10.0,
      projectilesPerShot: 1,
      minErr: Math.fround(0.00872665),
      err: Math.fround(0.0872665),
      projectileDatum: 0xe602048e,
      meleeDamageDatum: 0xe5f60482,
      meleeDamageEffect: damageEffectsByDatum.get(0xe5f60482),
      projectile: projectilesByDatum.get(0xe602048e),
      isBattery: true,
    },
    {
      datum: 0xe74605d2,
      tagIndex: 1490,
      name: "weapons\\plasma pistol\\plasma pistol",
      magInitial: 0,
      magMax: 0,
      magSize: 0,
      chamberTimeSec: 0,
      rpsMin: 5.0,
      rpsMax: 5.0,
      projectilesPerShot: 1,
      minErr: 0,
      err: 0,
      projectileDatum: 0xe76605f2,
      meleeDamageDatum: 0xe75c05e8,
      meleeDamageEffect: damageEffectsByDatum.get(0xe75c05e8),
      projectile: projectilesByDatum.get(0xe76605f2),
      isBattery: true,
    },
  ];

  const weapons: Record<string, WeaponDef> = {};
  const weaponsByDatum = new Map<number, WeaponDef>();
  for (const w of weapEntries) {
    weapons[w.name] = w;
    weaponsByDatum.set(w.datum, w);
  }

  return {
    weapons,
    projectiles,
    damageEffects,
    weaponsByDatum,
    projectilesByDatum,
    damageEffectsByDatum,
  };
}

export const DEFAULT_COMBAT_CONFIG: MapCombatConfig = buildDefaultCombatConfig();

export interface VehicleSeatDef {
  flags: number; // +0x00 uint32
  label: string; // +0x04 char[32]
  marker?: string; // +0x24 char[32] seat exit marker name (FUN_004e0810)
  exitOffset?: Vec3; // Optional local-space exit offset resolved from marker
}

export interface PoweredMassPointDef {
  name: string; // +0x00 char[32]
  flags: number; // +0x20 uint32 (bit 6 = 0x40 = antigravity)
  antigravStrength: number; // +0x24 float32
  antigravOffset: number; // +0x28 float32
  antigravHeight: number; // +0x2c float32
  antigravDampFrac: number; // +0x30 float32
  antigravNormalK1: number; // +0x34 float32
  antigravNormalK0: number; // +0x38 float32
}

export interface MassPointDef {
  name: string; // +0x00 char[32]
  poweredMassPointIndex: number; // +0x20 int16
  flags: number; // +0x22 uint16
  relativeMass: number; // +0x24 float32
  position: Vec3; // +0x2c..+0x34 float32[3]
  radius: number; // +0x44 float32
}

export interface PhysicsDef {
  datum: number;
  tagIndex: number;
  name: string;
  mass: number; // +0x08 float32
  gravityScale: number; // +0x1c float32
  groundFriction: number; // +0x20 float32
  groundDepth: number; // +0x24 float32
  groundDampFrac: number; // +0x28 float32
  groundNormalK1: number; // +0x2c float32
  groundNormalK0: number; // +0x30 float32
  airFriction: number; // +0x48 float32
  inertialMatrixAndInverse: number[]; // +0x5c reflexive (2 × 9 float32 = 18 floats per entry)
  poweredMassPoints: PoweredMassPointDef[]; // +0x68 reflexive, stride 0x80
  massPoints: MassPointDef[]; // +0x74 reflexive, stride 0x80
}

export interface VehicleDef {
  datum: number;
  tagIndex: number;
  name: string;
  flags: number; // +0x2f0 uint32
  type: number; // +0x2f4 int16 (0=tank, 1=jeep, 4=ghost, 5=banshee, 6=turret)
  maxForwardSpeed: number; // +0x2f8 float32
  maxReverseSpeed: number; // +0x2fc float32
  speedAcceleration: number; // +0x300 float32
  speedDeceleration: number; // +0x304 float32
  maxLeftTurn: number; // +0x308 float32
  maxRightTurn: number; // +0x30c float32
  turnRate: number; // +0x310 float32
  flipMin: number; // +0x340 float32
  flipMax: number; // +0x344 float32
  seats: VehicleSeatDef[]; // +0x2e4 reflexive, stride 0x11c
  physicsDatum: number; // obje+0x8c uint32
  physics?: PhysicsDef;
  defaultAccelerationScale?: number; // vehi+0x20 float32
  occupantDamagePassthroughScale?: number; // vehi+0x184 float32
}

export interface VehicleSpawn {
  index: number;
  typeIndex: number; // +0x00 int16
  notPlacedFlags: number; // +0x04 uint16
  position: Vec3; // +0x08..+0x10 float32[3]
  rotation: { yaw: number; pitch: number; roll: number }; // +0x14..+0x1c float32[3]
  vehicleDatum: number;
  def?: VehicleDef;
}

export interface MapVehicleData {
  spawns: VehicleSpawn[];
  palette: VehicleDef[];
}

export const NETGAME_FLAG_CTF_FLAG = 0;
export const NETGAME_FLAG_ODDBALL = 1;
export const NETGAME_FLAG_KING_HILL = 2;
export const NETGAME_FLAG_RACE_TRACK = 3;

export type EquipmentKind =
  | "health_pack"
  | "overshield"
  | "active_camo"
  | "frag_grenade"
  | "plasma_grenade"
  | "weapon"
  | "other";

export interface ItemPermutationDef {
  weight: number; // +0x20 float32
  itemClass: string; // +0x24 ("weap" | "eqip" | ...)
  itemDatum: number; // +0x30 uint32
  itemName: string;
  kind: EquipmentKind;
}

export interface ItemCollectionDef {
  datum: number;
  tagIndex: number;
  name: string;
  spawnTimeSeconds: number; // +0x0c uint16
  permutations: ItemPermutationDef[];
}

export interface NetgameEquipmentSpawn {
  index: number;
  flags: number; // +0x00 uint32 (bit 0 = levitate)
  levitate: boolean;
  type0: number; // +0x04 int16
  type1: number; // +0x06 int16
  type2: number; // +0x08 int16
  type3: number; // +0x0a int16
  teamIndex: number; // +0x0c int16
  spawnTimeSeconds: number; // +0x0e int16 (override; 0 = use itmc default)
  effectiveSpawnTimeSeconds: number; // override > 0 ? override : itmc.spawnTimeSeconds
  position: Vec3; // +0x40..+0x48 float32[3]
  facing: number; // +0x4c float32
  itmcDatum: number; // +0x5c uint32
  collection?: ItemCollectionDef;
}

export interface GametypeFlag {
  index: number;
  x: number;
  y: number;
  z: number;
  facing: number;
  type: number;
  channel: number;
}

export interface MapEquipmentData {
  spawns: NetgameEquipmentSpawn[];
  maxFragGrenades: number;
  maxPlasmaGrenades: number;
  gametypeFlags: GametypeFlag[];
}

export const EMPTY_MAP_EQUIPMENT: MapEquipmentData = {
  spawns: [],
  maxFragGrenades: 4,
  maxPlasmaGrenades: 4,
  gametypeFlags: [],
};

export interface MapPhysicsData {
  sampler: SbspFloorSampler;
  spawnPoints: MapSpawnPoint[];
  physicsConfig: BipedPhysicsConfig | null;
  combatConfig: MapCombatConfig | null;
  teleporters: TeleporterFlag[];
  teleporterPairs: TeleporterPair[];
  vehicles: MapVehicleData;
  equipment: MapEquipmentData;
}

interface FloorTri {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  nx?: number;
  ny?: number;
  nz: number;
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  cx: number;
  cy: number;
  cz: number;
  source?: string;
  surfaceFlags?: number;
}

export interface FloorSample {
  z: number;
  nx: number;
  ny: number;
  nz: number;
  walkable: boolean;
  source?: string;
}

export interface WallTri {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  nx: number;
  ny: number;
  nz: number;
  hnx: number;
  hny: number;
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  cx: number;
  cy: number;
  cz: number;
  source?: string;
  surfaceFlags?: number;
}

export interface WallNormal {
  nx: number;
  ny: number;
}

export interface CeilingTri {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  nx: number;
  ny: number;
  nz: number;
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  cx: number;
  cy: number;
  cz: number;
  source?: string;
  surfaceFlags?: number;
}

export interface CeilingNormal {
  nx: number;
  ny: number;
  nz: number;
}

export interface PillHit {
  nx: number;
  ny: number;
  nz: number;
  source?: string;
  isInterior: boolean;
  surfaceFlags?: number;
}

export interface CeilingCollisionResult {
  x: number;
  y: number;
  z: number;
  hit: boolean;
  ceilingZ: number;
  nx: number;
  ny: number;
  nz: number;
  normals: CeilingNormal[];
}

export interface PillCollisionResult {
  x: number;
  y: number;
  z: number;
  outVx: number;
  outVy: number;
  outVz: number;
  hit: boolean;
  hitCeiling: boolean;
  ceilingZ: number;
  normals: CeilingNormal[];
  hits: PillHit[];
  activePlaneCount: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface DynamicCapsuleObstacle {
  x: number;
  y: number;
  z: number;
  radius: number;
  height: number;
  objectId?: number;
}

export interface SweptToiHit {
  t: number;
  nx: number;
  ny: number;
  nz: number;
  planeD: number;
}

export const BROADPHASE_PADDING = Math.fround(0.0625); // 1/16, FUN_004efd80
export const MAX_SLIDE_ITERATIONS = 16; // FUN_004f00f0 / FUN_00510ff0
export const NORMAL_OPPOSE_DOT_EPS = -0.0001; // 0xb8d1b717, FUN_004ee4f0
export const SLIDE_EARLY_OUT_EPS = 0.0001; // 0x38d1b717, FUN_004f00f0

/**
 * Analytical swept sphere vs. vertex TOI test (`t ∈ [0, 1]`),
 * matching `haloceded.exe` `FUN_004edd70`.
 */
export function testSweptSphereVertex(
  start: Vec3,
  disp: Vec3,
  v: Vec3,
  r: number,
): SweptToiHit | null {
  const dx = v.x - start.x;
  const dy = v.y - start.y;
  const dz = v.z - start.z;
  const c = dx * dx + dy * dy + dz * dz - r * r;

  let t: number;
  if (c < 0) {
    t = 0;
  } else {
    const b = dx * disp.x + dy * disp.y + dz * disp.z;
    if (b <= 0) {
      return null;
    }
    const a = disp.x * disp.x + disp.y * disp.y + disp.z * disp.z;
    const disc = b * b - a * c;
    if (disc < 0) {
      return null;
    }
    const num = b - Math.sqrt(disc);
    if (num >= a) {
      return null;
    }
    t = num / a;
    if (t < 0) t = 0;
  }

  let nx = t * disp.x - dx;
  let ny = t * disp.y - dy;
  let nz = t * disp.z - dz;
  const nLen = Math.hypot(nx, ny, nz);
  if (nLen > 1e-12) {
    nx /= nLen;
    ny /= nLen;
    nz /= nLen;
  } else {
    nx = 0;
    ny = 0;
    nz = 1;
  }

  const planeD = v.x * nx + v.y * ny + v.z * nz + r;
  return { t, nx, ny, nz, planeD };
}

/**
 * Analytical swept sphere vs. edge segment TOI test (`t ∈ [0, 1]`),
 * matching `haloceded.exe` `FUN_004edf00`.
 */
export function testSweptSphereEdge(
  start: Vec3,
  disp: Vec3,
  edgeA: Vec3,
  edgeB: Vec3,
  r: number,
): SweptToiHit | null {
  const ex = edgeB.x - edgeA.x;
  const ey = edgeB.y - edgeA.y;
  const ez = edgeB.z - edgeA.z;
  const lenSq = ex * ex + ey * ey + ez * ez;
  if (lenSq < 1e-12) {
    return null;
  }

  const mx = start.x - edgeA.x;
  const my = start.y - edgeA.y;
  const mz = start.z - edgeA.z;

  const dDotE = ex * disp.x + ey * disp.y + ez * disp.z;
  const mDotE = ex * mx + ey * my + ez * mz;
  const dispLenSq = disp.x * disp.x + disp.y * disp.y + disp.z * disp.z;
  const mDotD = mx * disp.x + my * disp.y + mz * disp.z;
  const mLenSq = mx * mx + my * my + mz * mz;

  const a = dispLenSq * lenSq - dDotE * dDotE;
  const halfB = mDotD * lenSq - mDotE * dDotE;
  const c = mLenSq * lenSq - mDotE * mDotE - r * r * lenSq;

  let t0 = 0;
  let t1 = 1;

  if (a > 1e-12) {
    const disc = halfB * halfB - a * c;
    if (disc < 0) {
      return null;
    }
    const sqrtDisc = Math.sqrt(disc);
    const ct0 = (-halfB - sqrtDisc) / a;
    const ct1 = (-halfB + sqrtDisc) / a;
    if (ct0 > 1 || ct1 < 0) {
      return null;
    }
    if (ct0 > t0) t0 = ct0;
    if (ct1 < t1) t1 = ct1;
  } else {
    if (c >= 0) {
      return null;
    }
  }

  // Clip against axial end-planes: 0 <= dot(m + t*disp, edgeVec) <= lenSq
  if (Math.abs(dDotE) < 1e-12) {
    if (mDotE < 0 || mDotE >= lenSq) {
      return null;
    }
  } else {
    let et0 = -mDotE / dDotE;
    let et1 = (lenSq - mDotE) / dDotE;
    if (et0 > et1) {
      const tmp = et0;
      et0 = et1;
      et1 = tmp;
    }
    if (et0 > t0) t0 = et0;
    if (et1 < t1) t1 = et1;
  }

  if (t0 >= t1) {
    return null;
  }

  const t = t0;
  const px = mx + t * disp.x;
  const py = my + t * disp.y;
  const pz = mz + t * disp.z;
  const proj = (px * ex + py * ey + pz * ez) / lenSq;

  let nx = px - proj * ex;
  let ny = py - proj * ey;
  let nz = pz - proj * ez;
  const nLen = Math.hypot(nx, ny, nz);
  if (nLen > 1e-12) {
    nx /= nLen;
    ny /= nLen;
    nz /= nLen;
  } else {
    nx = 1;
    ny = 0;
    nz = 0;
  }

  const planeD = edgeA.x * nx + edgeA.y * ny + edgeA.z * nz + r;
  return { t, nx, ny, nz, planeD };
}

/**
 * Analytical swept sphere vs. triangle surface TOI test (`t ∈ [0, 1]`),
 * matching `haloceded.exe` `FUN_004ee210`.
 */
export function testSweptSphereTri(
  start: Vec3,
  disp: Vec3,
  a: Vec3,
  b: Vec3,
  c: Vec3,
  normal: { nx: number; ny: number; nz: number },
  r: number,
): SweptToiHit | null {
  const nx = normal.nx;
  const ny = normal.ny;
  const nz = normal.nz;
  const d = a.x * nx + a.y * ny + a.z * nz;

  let t0 = 0;
  let t1 = 1;

  // Slab clip against 0 <= dot(start + t*disp, n) - d <= r
  const sd = start.x * nx + start.y * ny + start.z * nz - d;
  const dn = disp.x * nx + disp.y * ny + disp.z * nz;
  if (Math.abs(dn) < 1e-12) {
    if (sd < -1e-5 || sd > r + 1e-5) {
      return null;
    }
  } else {
    let st0 = -sd / dn;
    let st1 = -(sd - r) / dn;
    if (st0 > st1) {
      const tmp = st0;
      st0 = st1;
      st1 = tmp;
    }
    if (dn < 0 && sd <= r + 1e-5) {
      st0 = 0;
      st1 = Math.min(1, -sd / dn);
    }
    if (st0 > t0) t0 = st0;
    if (st1 < t1) t1 = st1;
  }

  if (t0 >= t1) {
    return null;
  }

  // Dominant normal axis 2D projection for Cyrus-Beck clipping
  const anx = Math.abs(nx);
  const any = Math.abs(ny);
  const anz = Math.abs(nz);

  let au: number, av: number, bu: number, bv: number, cu: number, cv: number;
  let su: number, sv: number, du: number, dv: number;
  if (anx >= any && anx >= anz) {
    au = a.y; av = a.z;
    bu = b.y; bv = b.z;
    cu = c.y; cv = c.z;
    su = start.y; sv = start.z;
    du = disp.y; dv = disp.z;
  } else if (any >= anx && any >= anz) {
    au = a.x; av = a.z;
    bu = b.x; bv = b.z;
    cu = c.x; cv = c.z;
    su = start.x; sv = start.z;
    du = disp.x; dv = disp.z;
  } else {
    au = a.x; av = a.y;
    bu = b.x; bv = b.y;
    cu = c.x; cv = c.y;
    su = start.x; sv = start.y;
    du = disp.x; dv = disp.y;
  }

  const area = (bu - au) * (cv - av) - (bv - av) * (cu - au);
  const sign = area >= 0 ? 1 : -1;

  const pu = [au, bu, cu];
  const pv = [av, bv, cv];
  for (let i = 0; i < 3; i++) {
    const j = (i + 1) % 3;
    const eu = pu[j] - pu[i];
    const ev = pv[j] - pv[i];
    // Inward 2D normal
    const inu = -ev * sign;
    const inv = eu * sign;
    const sdEdge = (su - pu[i]) * inu + (sv - pv[i]) * inv;
    const dnEdge = du * inu + dv * inv;
    if (Math.abs(dnEdge) < 1e-12) {
      if (sdEdge < 0) {
        return null;
      }
    } else if (dnEdge > 0) {
      const et0 = -sdEdge / dnEdge;
      if (et0 > t0) t0 = et0;
    } else {
      const et1 = -sdEdge / dnEdge;
      if (et1 < t1) t1 = et1;
    }
    if (t0 >= t1) {
      return null;
    }
  }

  return { t: t0, nx, ny, nz, planeD: d + r };
}

/**
 * Clips displacement/velocity `disp` against a set of contact plane normals
 * matching `haloceded.exe` `FUN_004f00f0` / `haloce.exe` `FUN_0050a0c0` (`PM_SlideMove`):
 * - If `disp` already satisfies all halfspaces (`dot(v, n_k) >= -1e-5`), return `disp`.
 * - Try 1-plane slides `v1 = v - (v·n_i)n_i`; keep the best valid slide (largest `dot(v1, v)`).
 * - Try 2-plane creases `v2 = dot(v, d) * d` where `d = normalize(cross(n_i, n_j))`;
 *   keep the best valid crease (largest `dot(v2, v)`).
 * - Only if no 1-plane slide and no 2-plane crease satisfies all planes
 *   (a genuine 3-plane concave corner), return `(0, 0, 0)`.
 */
export function clipVelocityAgainstPlanes(
  disp: { x: number; y: number; z: number },
  normals: readonly CeilingNormal[],
): { vx: number; vy: number; vz: number; activePlaneCount: number } {
  const vx0 = disp.x;
  const vy0 = disp.y;
  const vz0 = disp.z;
  const EPS = 1e-5;
  const numPlanes = normals.length;
  if (numPlanes === 0) {
    return { vx: vx0, vy: vy0, vz: vz0, activePlaneCount: 0 };
  }

  // 1. Check if input velocity already satisfies all planes.
  let allOk = true;
  for (let k = 0; k < numPlanes; k++) {
    const n = normals[k];
    if (vx0 * n.nx + vy0 * n.ny + vz0 * n.nz < -EPS) {
      allOk = false;
      break;
    }
  }
  if (allOk) {
    return { vx: vx0, vy: vy0, vz: vz0, activePlaneCount: 0 };
  }

  // 2. Try 1-plane slides: v1 = v - (v·n_i) * n_i (for planes with v·n_i < 0).
  let bestScore = -Infinity;
  let bestVx = 0;
  let bestVy = 0;
  let bestVz = 0;
  let found = false;

  for (let i = 0; i < numPlanes; i++) {
    const ni = normals[i];
    const d0 = vx0 * ni.nx + vy0 * ni.ny + vz0 * ni.nz;
    if (d0 >= 0) {
      continue;
    }
    const lenSq = ni.nx * ni.nx + ni.ny * ni.ny + ni.nz * ni.nz;
    if (lenSq < 1e-12) {
      continue;
    }
    const scale = d0 / lenSq;
    const vx = vx0 - scale * ni.nx;
    const vy = vy0 - scale * ni.ny;
    const vz = vz0 - scale * ni.nz;

    const score = vx * vx0 + vy * vy0 + vz * vz0;
    if (score < 0 || score <= bestScore) {
      continue;
    }

    let ok = true;
    for (let k = 0; k < numPlanes; k++) {
      if (k === i) continue;
      const nk = normals[k];
      if (vx * nk.nx + vy * nk.ny + vz * nk.nz < -EPS) {
        ok = false;
        break;
      }
    }
    if (ok) {
      bestScore = score;
      bestVx = vx;
      bestVy = vy;
      bestVz = vz;
      found = true;
    }
  }
  if (found) {
    return { vx: bestVx, vy: bestVy, vz: bestVz, activePlaneCount: 1 };
  }

  // 3. Try 2-plane creases: d = normalize(cross(n_i, n_j)), v2 = dot(v, d) * d.
  for (let i = 0; i < numPlanes; i++) {
    const ni = normals[i];
    for (let j = i + 1; j < numPlanes; j++) {
      const nj = normals[j];
      const cx = ni.ny * nj.nz - ni.nz * nj.ny;
      const cy = ni.nz * nj.nx - ni.nx * nj.nz;
      const cz = ni.nx * nj.ny - ni.ny * nj.nx;
      const cLen = Math.hypot(cx, cy, cz);
      if (cLen < 1e-6) {
        continue;
      }
      const dx = cx / cLen;
      const dy = cy / cLen;
      const dz = cz / cLen;
      const proj = vx0 * dx + vy0 * dy + vz0 * dz;
      const vx = proj * dx;
      const vy = proj * dy;
      const vz = proj * dz;

      const score = vx * vx0 + vy * vy0 + vz * vz0;
      if (score < 0 || score <= bestScore) {
        continue;
      }

      let ok = true;
      for (let k = 0; k < numPlanes; k++) {
        if (k === i || k === j) continue;
        const nk = normals[k];
        if (vx * nk.nx + vy * nk.ny + vz * nk.nz < -EPS) {
          ok = false;
          break;
        }
      }
      if (ok) {
        bestScore = score;
        bestVx = vx;
        bestVy = vy;
        bestVz = vz;
        found = true;
      }
    }
  }
  if (found) {
    return { vx: bestVx, vy: bestVy, vz: bestVz, activePlaneCount: 2 };
  }

  // 4. Genuine 3-plane concave corner: complete halt.
  return { vx: 0, vy: 0, vz: 0, activePlaneCount: 3 };
}

export function makeCeilingTri(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number,
  nx: number,
  ny: number,
  nz: number,
  source?: string,
  surfaceFlags = 0,
): CeilingTri | null {
  const nLen = Math.hypot(nx, ny, nz);
  if (nLen > 1e-6) {
    nx /= nLen;
    ny /= nLen;
    nz /= nLen;
  }
  if (nz >= 0) {
    return null;
  }
  return {
    minX: Math.min(ax, bx, cx) - 1e-4,
    maxX: Math.max(ax, bx, cx) + 1e-4,
    minY: Math.min(ay, by, cy) - 1e-4,
    maxY: Math.max(ay, by, cy) + 1e-4,
    minZ: Math.min(az, bz, cz) - 1e-4,
    maxZ: Math.max(az, bz, cz) + 1e-4,
    nx,
    ny,
    nz,
    ax,
    ay,
    az,
    bx,
    by,
    bz,
    cx,
    cy,
    cz,
    source,
    surfaceFlags,
  };
}

export interface WallCollisionResult {
  x: number;
  y: number;
  z: number;
  hit: boolean;
  normals: WallNormal[];
}

export function makeWallTri(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number,
  nx: number,
  ny: number,
  nz: number,
  source?: string,
  surfaceFlags = 0,
): WallTri | null {
  const nLen = Math.hypot(nx, ny, nz);
  if (nLen > 1e-6) {
    nx /= nLen;
    ny /= nLen;
    nz /= nLen;
  }
  const hLen = Math.hypot(nx, ny);
  if (hLen < 1e-4) {
    return null;
  }
  return {
    minX: Math.min(ax, bx, cx) - 1e-4,
    maxX: Math.max(ax, bx, cx) + 1e-4,
    minY: Math.min(ay, by, cy) - 1e-4,
    maxY: Math.max(ay, by, cy) + 1e-4,
    minZ: Math.min(az, bz, cz) - 1e-4,
    maxZ: Math.max(az, bz, cz) + 1e-4,
    nx,
    ny,
    nz,
    hnx: nx / hLen,
    hny: ny / hLen,
    ax,
    ay,
    az,
    bx,
    by,
    bz,
    cx,
    cy,
    cz,
    source,
    surfaceFlags,
  };
}

interface Point3 {
  x: number;
  y: number;
  z: number;
}

/**
 * Clips a triangle against the horizontal slab `minZ <= z <= maxZ` using
 * Sutherland-Hodgman clipping. Returns 0 vertices when the triangle lies
 * completely above `maxZ` or completely below `minZ`.
 */
function clipTriToZSlab(
  t: WallTri,
  minZ: number,
  maxZ: number,
  out: Point3[],
  scratch: Point3[],
): number {
  let inLen = 3;
  scratch[0].x = t.ax;
  scratch[0].y = t.ay;
  scratch[0].z = t.az;
  scratch[1].x = t.bx;
  scratch[1].y = t.by;
  scratch[1].z = t.bz;
  scratch[2].x = t.cx;
  scratch[2].y = t.cy;
  scratch[2].z = t.cz;

  // Clip against z >= minZ (scratch -> out)
  let outLen = 0;
  for (let i = 0; i < inLen; i++) {
    const a = scratch[i];
    const b = scratch[(i + 1) % inLen];
    const aIn = a.z >= minZ;
    const bIn = b.z >= minZ;
    if (aIn) {
      out[outLen].x = a.x;
      out[outLen].y = a.y;
      out[outLen].z = a.z;
      outLen++;
    }
    if (aIn !== bIn) {
      const dz = b.z - a.z;
      const frac = Math.abs(dz) > 1e-9 ? (minZ - a.z) / dz : 0;
      out[outLen].x = a.x + (b.x - a.x) * frac;
      out[outLen].y = a.y + (b.y - a.y) * frac;
      out[outLen].z = minZ;
      outLen++;
    }
  }
  if (outLen === 0) {
    return 0;
  }

  // Copy out -> scratch for second plane clip
  for (let i = 0; i < outLen; i++) {
    scratch[i].x = out[i].x;
    scratch[i].y = out[i].y;
    scratch[i].z = out[i].z;
  }
  inLen = outLen;

  // Clip against z <= maxZ (scratch -> out)
  outLen = 0;
  for (let i = 0; i < inLen; i++) {
    const a = scratch[i];
    const b = scratch[(i + 1) % inLen];
    const aIn = a.z <= maxZ;
    const bIn = b.z <= maxZ;
    if (aIn) {
      out[outLen].x = a.x;
      out[outLen].y = a.y;
      out[outLen].z = a.z;
      outLen++;
    }
    if (aIn !== bIn) {
      const dz = b.z - a.z;
      const frac = Math.abs(dz) > 1e-9 ? (maxZ - a.z) / dz : 0;
      out[outLen].x = a.x + (b.x - a.x) * frac;
      out[outLen].y = a.y + (b.y - a.y) * frac;
      out[outLen].z = maxZ;
      outLen++;
    }
  }
  return outLen;
}

/**
 * Closest point on the 2D XY projection of a convex polygon `poly[0..count-1]`
 * to `(px, py)`. Works for both non-degenerate polygons (steep faces) and
 * collinear polygons (vertical walls).
 */
function closestPointOnPolyXY(
  poly: readonly Point3[],
  count: number,
  px: number,
  py: number,
): { qx: number; qy: number; distSq: number } {
  let bestDistSq = Infinity;
  let bestQx = poly[0].x;
  let bestQy = poly[0].y;

  let posCount = 0;
  let negCount = 0;

  for (let i = 0; i < count; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % count];
    const ex = b.x - a.x;
    const ey = b.y - a.y;
    const apx = px - a.x;
    const apy = py - a.y;

    const cross = ex * apy - ey * apx;
    if (cross > 1e-6) posCount++;
    else if (cross < -1e-6) negCount++;

    const lenSq = ex * ex + ey * ey;
    let qx: number;
    let qy: number;
    if (lenSq < 1e-12) {
      qx = a.x;
      qy = a.y;
    } else {
      let t = (apx * ex + apy * ey) / lenSq;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
      qx = a.x + ex * t;
      qy = a.y + ey * t;
    }
    const dx = px - qx;
    const dy = py - qy;
    const dSq = dx * dx + dy * dy;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestQx = qx;
      bestQy = qy;
    }
  }

  // Strictly inside non-degenerate convex projection
  if (count >= 3 && (posCount === count || negCount === count)) {
    return { qx: px, qy: py, distSq: 0 };
  }
  return { qx: bestQx, qy: bestQy, distSq: bestDistSq };
}

function packCellKey(cx: number, cy: number): number {
  return (cx + 32768) * 65536 + (cy + 32768);
}

function computeUpwardUnitNormal(t: FloorTri): { nx: number; ny: number; nz: number } {
  if (t.nx !== undefined && t.ny !== undefined) {
    let nx = t.nx;
    let ny = t.ny;
    let nz = t.nz;
    if (nz < 0) {
      nx = -nx;
      ny = -ny;
      nz = -nz;
    }
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-6) {
      return { nx: nx / len, ny: ny / len, nz: nz / len };
    }
  }
  const ux = t.bx - t.ax;
  const uy = t.by - t.ay;
  const uz = t.bz - t.az;
  const vx = t.cx - t.ax;
  const vy = t.cy - t.ay;
  const vz = t.cz - t.az;
  let nx = uy * vz - uz * vy;
  let ny = uz * vx - ux * vz;
  let nz = ux * vy - uy * vx;
  if (nz < 0) {
    nx = -nx;
    ny = -ny;
    nz = -nz;
  }
  const len = Math.hypot(nx, ny, nz);
  if (len > 1e-6) {
    return { nx: nx / len, ny: ny / len, nz: nz / len };
  }
  return { nx: 0, ny: 0, nz: t.nz > 0 ? t.nz : 1 };
}

export interface FootprintSampleOptions {
  maxStepUp?: number;
  radius?: number;
  epsilon?: number;
  minWalkableNormalZ?: number;
}

const DEFAULT_MIN_NORMAL_Z = 0.25;
export const DEFAULT_MAX_WALKABLE_NORMAL_Z = Math.fround(0.70710677); // cyborg_mp.bipd+0x4d0 (cos 45 deg)
export const DEFAULT_BIPED_RADIUS = Math.fround(0.2); // cyborg_mp.bipd+0x42c collision radius
export const DEFAULT_STANDING_HEIGHT = Math.fround(0.7); // cyborg_mp.bipd+0x424 standing collision height
export const DEFAULT_GROUND_EPSILON = 0.03; // prevent 0x23 from embedding foot cylinder
export const DEFAULT_STEP_UP_HEIGHT = 0.25; // horizontal wall test ignores ledges below step-up height
export const DEFAULT_CEILING_MAX_NORMAL_Z = -0.5; // undersides & ceilings (includes flat nz <= -0.95 and tree branches)
const DEFAULT_MAX_STEP_UP = 0.65; // Halo CE biped step-up height margin
const WALL_GRID_CELL_SIZE = 4.0;
const WALL_SLIDE_MAX_ITERATIONS = 3;
const CEILING_SLIDE_MAX_ITERATIONS = 3;
const PILL_SLIDE_MAX_ITERATIONS = 4;
const PILL_MAX_SUBSTEP_DIST = 0.05;
const PILL_MAX_SUBSTEPS = 16;

interface Tri3Like {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  nx: number;
  ny: number;
  nz: number;
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  cx: number;
  cy: number;
  cz: number;
}

/**
 * Exact closest point on triangle `(t.a, t.b, t.c)` to 3D point `(px, py, pz)`
 * using Ericson's Voronoi region test (Real-Time Collision Detection §5.1.5).
 */
function closestPointOnTriangle3D(
  px: number,
  py: number,
  pz: number,
  t: Tri3Like,
): { qx: number; qy: number; qz: number; distSq: number; isInterior: boolean } {
  const abx = t.bx - t.ax;
  const aby = t.by - t.ay;
  const abz = t.bz - t.az;
  const acx = t.cx - t.ax;
  const acy = t.cy - t.ay;
  const acz = t.cz - t.az;
  const apx = px - t.ax;
  const apy = py - t.ay;
  const apz = pz - t.az;

  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) {
    return {
      qx: t.ax,
      qy: t.ay,
      qz: t.az,
      distSq: apx * apx + apy * apy + apz * apz,
      isInterior: false,
    };
  }

  const bpx = px - t.bx;
  const bpy = py - t.by;
  const bpz = pz - t.bz;
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) {
    return {
      qx: t.bx,
      qy: t.by,
      qz: t.bz,
      distSq: bpx * bpx + bpy * bpy + bpz * bpz,
      isInterior: false,
    };
  }

  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    const qx = t.ax + v * abx;
    const qy = t.ay + v * aby;
    const qz = t.az + v * abz;
    const dx = px - qx;
    const dy = py - qy;
    const dz = pz - qz;
    return { qx, qy, qz, distSq: dx * dx + dy * dy + dz * dz, isInterior: false };
  }

  const cpx = px - t.cx;
  const cpy = py - t.cy;
  const cpz = pz - t.cz;
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) {
    return {
      qx: t.cx,
      qy: t.cy,
      qz: t.cz,
      distSq: cpx * cpx + cpy * cpy + cpz * cpz,
      isInterior: false,
    };
  }

  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    const qx = t.ax + w * acx;
    const qy = t.ay + w * acy;
    const qz = t.az + w * acz;
    const dx = px - qx;
    const dy = py - qy;
    const dz = pz - qz;
    return { qx, qy, qz, distSq: dx * dx + dy * dy + dz * dz, isInterior: false };
  }

  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    const qx = t.bx + w * (t.cx - t.bx);
    const qy = t.by + w * (t.cy - t.by);
    const qz = t.bz + w * (t.cz - t.bz);
    const dx = px - qx;
    const dy = py - qy;
    const dz = pz - qz;
    return { qx, qy, qz, distSq: dx * dx + dy * dy + dz * dz, isInterior: false };
  }

  const denom = 1.0 / (va + vb + vc);
  const v = vb * denom;
  const w = vc * denom;
  const qx = t.ax + abx * v + acx * w;
  const qy = t.ay + aby * v + acy * w;
  const qz = t.az + abz * v + acz * w;
  const dx = px - qx;
  const dy = py - qy;
  const dz = pz - qz;
  return { qx, qy, qz, distSq: dx * dx + dy * dy + dz * dz, isInterior: true };
}

interface Transform3 {
  // 3x3 rotation matrix rows (applied as M * v + t)
  m00: number;
  m01: number;
  m02: number;
  m10: number;
  m11: number;
  m12: number;
  m20: number;
  m21: number;
  m22: number;
  tx: number;
  ty: number;
  tz: number;
}

/**
 * Builds a 3x3 rotation matrix + translation matching `haloceded.exe`
 * `FUN_004b7d90(yaw, pitch, roll)` + `FUN_004b8160` (`real_matrix4x3` transform):
 * `R = Rx(roll) * Ry(-pitch) * Rz(yaw)`.
 *
 * Verified directly against `haloceded.exe` `FUN_004df0b0` (reading `scnr+0x210`
 * placement `+0x14` yaw, `+0x18` pitch, `+0x1c` roll) and `FUN_004ba060`
 * (extracting `forward = m[1..3]` and `up = m[7..9]`).
 */
function buildSceneryTransform(
  tx: number,
  ty: number,
  tz: number,
  yaw: number,
  pitch: number,
  roll: number,
): Transform3 {
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const cr = Math.cos(roll);
  const sr = Math.sin(roll);
  return {
    m00: cy * cp,
    m01: -sy * cp,
    m02: -sp,
    m10: sy * cr - cy * sp * sr,
    m11: cy * cr + sy * sp * sr,
    m12: -cp * sr,
    m20: sy * sr + cy * sp * cr,
    m21: cy * sr - sy * sp * cr,
    m22: cp * cr,
    tx,
    ty,
    tz,
  };
}

function multiplyTransform3(a: Transform3, b: Transform3): Transform3 {
  return {
    m00: a.m00 * b.m00 + a.m01 * b.m10 + a.m02 * b.m20,
    m01: a.m00 * b.m01 + a.m01 * b.m11 + a.m02 * b.m21,
    m02: a.m00 * b.m02 + a.m01 * b.m12 + a.m02 * b.m22,
    m10: a.m10 * b.m00 + a.m11 * b.m10 + a.m12 * b.m20,
    m11: a.m10 * b.m01 + a.m11 * b.m11 + a.m12 * b.m21,
    m12: a.m10 * b.m02 + a.m11 * b.m12 + a.m12 * b.m22,
    m20: a.m20 * b.m00 + a.m21 * b.m10 + a.m22 * b.m20,
    m21: a.m20 * b.m01 + a.m21 * b.m11 + a.m22 * b.m21,
    m22: a.m20 * b.m02 + a.m21 * b.m12 + a.m22 * b.m22,
    tx: a.m00 * b.tx + a.m01 * b.ty + a.m02 * b.tz + a.tx,
    ty: a.m10 * b.tx + a.m11 * b.ty + a.m12 * b.tz + a.ty,
    tz: a.m20 * b.tx + a.m21 * b.ty + a.m22 * b.tz + a.tz,
  };
}

function quaternionToTransform3(
  tx: number,
  ty: number,
  tz: number,
  qx: number,
  qy: number,
  qz: number,
  qw: number,
): Transform3 {
  const len = Math.hypot(qx, qy, qz, qw);
  if (len > 1e-6) {
    qx /= len;
    qy /= len;
    qz /= len;
    qw /= len;
  }
  const xx = qx * qx;
  const yy = qy * qy;
  const zz = qz * qz;
  const xy = qx * qy;
  const xz = qx * qz;
  const yz = qy * qz;
  const wx = qw * qx;
  const wy = qw * qy;
  const wz = qw * qz;
  return {
    m00: 1 - 2 * (yy + zz),
    m01: 2 * (xy - wz),
    m02: 2 * (xz + wy),
    m10: 2 * (xy + wz),
    m11: 1 - 2 * (xx + zz),
    m12: 2 * (yz - wx),
    m20: 2 * (xz - wy),
    m21: 2 * (yz + wx),
    m22: 1 - 2 * (xx + yy),
    tx,
    ty,
    tz,
  };
}

function readTagId(buf: Buffer, offset: number): string {
  if (offset < 0 || offset + 4 > buf.length) {
    return "";
  }
  return (
    String.fromCharCode(buf[offset + 3]) +
    String.fromCharCode(buf[offset + 2]) +
    String.fromCharCode(buf[offset + 1]) +
    String.fromCharCode(buf[offset])
  );
}

function readTagPath(buf: Buffer, off: number): string {
  if (off < 0 || off >= buf.length) {
    return "";
  }
  const maxEnd = Math.min(buf.length, off + 256);
  let end = off;
  while (end < maxEnd && buf[end] !== 0) {
    end++;
  }
  return buf.toString("ascii", off, end);
}

function readTagShortName(buf: Buffer, off: number): string {
  const full = readTagPath(buf, off);
  if (!full) {
    return "unknown";
  }
  const slash = Math.max(full.lastIndexOf("\\"), full.lastIndexOf("/"));
  return slash >= 0 ? full.slice(slash + 1) : full;
}

interface MapTagContext {
  indexOffset: number;
  tagArrayBase: number;
  scenarioDatum: number;
  tagCount: number;
  baseAddr: number;
  scnrTagIdx: number;
  scnrMetaOff: number;
  mapType: number;
  version: number;
  tagPtrToOff: (ptr: number) => number;
}

function getMapTagContext(buf: Buffer): MapTagContext | null {
  if (buf.length < 0x800) {
    return null;
  }
  // Halo CE cache header magic is "daeh" (big-endian 'head') at 0x00.
  if (buf[0] !== 0x64 || buf[1] !== 0x61 || buf[2] !== 0x65 || buf[3] !== 0x68) {
    return null;
  }
  const version = buf.readUInt32LE(0x04);
  const indexOffset = buf.readUInt32LE(0x10);
  const mapType = buf.readUInt16LE(0x60);
  if (indexOffset === 0 || indexOffset + 0x28 > buf.length) {
    return null;
  }
  const tagArrayBase = buf.readUInt32LE(indexOffset + 0x00);
  const scenarioDatum = buf.readUInt32LE(indexOffset + 0x04);
  const tagCount = buf.readUInt32LE(indexOffset + 0x0c);
  if (tagCount === 0 || indexOffset + 0x28 + tagCount * 0x20 > buf.length) {
    return null;
  }
  const baseAddr = tagArrayBase - 0x28;
  const tagPtrToOff = (ptr: number) => ptr - baseAddr + indexOffset;

  const scnrTagIdx = scenarioDatum & 0xffff;
  if (scnrTagIdx >= tagCount) {
    return null;
  }
  const scnrEntry = indexOffset + 0x28 + scnrTagIdx * 0x20;
  if (readTagId(buf, scnrEntry) !== "scnr") {
    return null;
  }
  const scnrMetaOff = tagPtrToOff(buf.readUInt32LE(scnrEntry + 0x14));
  if (scnrMetaOff < 0 || scnrMetaOff + 0x5b0 > buf.length) {
    return null;
  }
  return {
    indexOffset,
    tagArrayBase,
    scenarioDatum,
    tagCount,
    baseAddr,
    scnrTagIdx,
    scnrMetaOff,
    mapType,
    version,
    tagPtrToOff,
  };
}

/**
 * Parses all `player_starting_locations` entries from `scnr+0x354` (stride `0x34`).
 * Returns an empty array if the buffer is not a valid Halo CE scenario map or has no spawns.
 */
export function parseMapSpawnPoints(buf: Buffer): MapSpawnPoint[] {
  const ctx = getMapTagContext(buf);
  if (!ctx) {
    return [];
  }
  const count = buf.readUInt32LE(ctx.scnrMetaOff + 0x354);
  const ptr = buf.readUInt32LE(ctx.scnrMetaOff + 0x358);
  if (count === 0 || ptr === 0) {
    return [];
  }
  const baseOff = ctx.tagPtrToOff(ptr);
  if (baseOff < 0 || baseOff + 0x34 > buf.length) {
    return [];
  }
  const spawns: MapSpawnPoint[] = [];
  for (let i = 0; i < count; i++) {
    const o = baseOff + i * 0x34;
    if (o + 0x34 > buf.length) {
      break;
    }
    const x = buf.readFloatLE(o + 0x00);
    const y = buf.readFloatLE(o + 0x04);
    const z = buf.readFloatLE(o + 0x08);
    const facing = buf.readFloatLE(o + 0x0c);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      continue;
    }
    spawns.push({
      x,
      y,
      z,
      facing: Number.isFinite(facing) ? facing : 0,
      teamIndex: buf.readInt16LE(o + 0x10),
      bspIndex: buf.readInt16LE(o + 0x12),
      type0: buf.readUInt16LE(o + 0x14),
      type1: buf.readUInt16LE(o + 0x16),
      type2: buf.readUInt16LE(o + 0x18),
      type3: buf.readUInt16LE(o + 0x1a),
    });
  }
  return spawns;
}

/**
 * Parses `scnr+0x378` `netgame_flags` reflexive (entry stride `0x94` = 148 bytes)
 * and keeps all `type === 6` (`teleport_from`) and `type === 7` (`teleport_to`) flags
 * with their original index.
 * Returns an empty array if the buffer is not a valid Halo CE scenario map or has no teleporters.
 */
export function parseMapTeleporters(buf: Buffer): TeleporterFlag[] {
  const ctx = getMapTagContext(buf);
  if (!ctx) {
    return [];
  }
  if (ctx.scnrMetaOff + 0x380 > buf.length) {
    return [];
  }
  const count = buf.readInt32LE(ctx.scnrMetaOff + 0x378);
  const ptr = buf.readUInt32LE(ctx.scnrMetaOff + 0x37c);
  if (count <= 0 || ptr === 0) {
    return [];
  }
  const baseOff = ctx.tagPtrToOff(ptr);
  const STRIDE = 0x94;
  if (baseOff < 0 || baseOff + STRIDE > buf.length) {
    return [];
  }
  const flags: TeleporterFlag[] = [];
  for (let i = 0; i < count; i++) {
    const o = baseOff + i * STRIDE;
    if (o + STRIDE > buf.length) {
      break;
    }
    const type = buf.readInt16LE(o + 0x10);
    if (type !== NETGAME_FLAG_TELEPORT_FROM && type !== NETGAME_FLAG_TELEPORT_TO) {
      continue;
    }
    const x = buf.readFloatLE(o + 0x00);
    const y = buf.readFloatLE(o + 0x04);
    const z = buf.readFloatLE(o + 0x08);
    const facing = buf.readFloatLE(o + 0x0c);
    if (
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      !Number.isFinite(z) ||
      !Number.isFinite(facing)
    ) {
      continue;
    }
    const channel = buf.readInt16LE(o + 0x12);
    flags.push({
      index: i,
      x,
      y,
      z,
      facing,
      type,
      channel,
    });
  }
  return flags;
}

/**
 * Resolves each `type === 6` entrance to the **first** `type === 7` exit matching
 * `channel`, scanning in flag index order just like `haloceded.exe` `FUN_0045c9b0`.
 */
export function resolveTeleporterPairs(flags: readonly TeleporterFlag[]): TeleporterPair[] {
  const pairs: TeleporterPair[] = [];
  for (let i = 0; i < flags.length; i++) {
    const src = flags[i];
    if (src.type !== NETGAME_FLAG_TELEPORT_FROM) {
      continue;
    }
    for (let j = 0; j < flags.length; j++) {
      const dst = flags[j];
      if (dst.type === NETGAME_FLAG_TELEPORT_TO && dst.channel === src.channel) {
        pairs.push({ src, dst });
        break;
      }
    }
  }
  return pairs;
}

function classifyEquipmentTag(itemClass: string, itemName: string): EquipmentKind {
  if (itemClass === "weap") {
    return "weapon";
  }
  if (itemClass === "eqip") {
    const lower = itemName.toLowerCase();
    if (lower.includes("health pack")) return "health_pack";
    if (lower.includes("over shield") || lower.includes("overshield")) return "overshield";
    if (lower.includes("active camouflage") || lower.includes("camouflage")) return "active_camo";
    if (lower.includes("frag grenade")) return "frag_grenade";
    if (lower.includes("plasma grenade")) return "plasma_grenade";
  }
  return "other";
}

function readTagFourCC(buf: Buffer, offset: number): string {
  if (offset < 0 || offset + 4 > buf.length) return "";
  return (
    String.fromCharCode(buf[offset + 3]) +
    String.fromCharCode(buf[offset + 2]) +
    String.fromCharCode(buf[offset + 1]) +
    String.fromCharCode(buf[offset])
  );
}

/**
 * Parses non-teleporter objective flags from `scnr+0x378` `netgame_flags`
 * (CTF flag bases `type === 0`, Oddball `type === 1`, KOTH hills `type === 2`, etc.).
 */
export function parseMapGametypeFlags(buf: Buffer): GametypeFlag[] {
  const ctx = getMapTagContext(buf);
  if (!ctx || ctx.scnrMetaOff + 0x380 > buf.length) {
    return [];
  }
  const count = buf.readInt32LE(ctx.scnrMetaOff + 0x378);
  const ptr = buf.readUInt32LE(ctx.scnrMetaOff + 0x37c);
  if (count <= 0 || ptr === 0) {
    return [];
  }
  const baseOff = ctx.tagPtrToOff(ptr);
  const STRIDE = 0x94;
  if (baseOff < 0 || baseOff + STRIDE > buf.length) {
    return [];
  }
  const flags: GametypeFlag[] = [];
  for (let i = 0; i < count; i++) {
    const o = baseOff + i * STRIDE;
    if (o + STRIDE > buf.length) break;
    const type = buf.readInt16LE(o + 0x10);
    if (type === NETGAME_FLAG_TELEPORT_FROM || type === NETGAME_FLAG_TELEPORT_TO) {
      continue;
    }
    const x = buf.readFloatLE(o + 0x00);
    const y = buf.readFloatLE(o + 0x04);
    const z = buf.readFloatLE(o + 0x08);
    const facing = buf.readFloatLE(o + 0x0c);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z) || !Number.isFinite(facing)) {
      continue;
    }
    const channel = buf.readInt16LE(o + 0x12);
    flags.push({ index: i, x, y, z, facing, type, channel });
  }
  return flags;
}

/**
 * Parses `scnr+0x384` `netgame_equipment` (stride `0x90`), resolved `itmc`
 * (`item_collection`) permutations (stride `0x54`), `matg+0x128` grenade limits,
 * and `scnr+0x378` gametype objective flags.
 */
export function parseMapEquipment(buf: Buffer): MapEquipmentData {
  const ctx = getMapTagContext(buf);
  if (!ctx) {
    return { spawns: [], maxFragGrenades: 4, maxPlasmaGrenades: 4, gametypeFlags: [] };
  }
  const { indexOffset, tagCount, scnrMetaOff, tagPtrToOff } = ctx;
  const tagEntryBase = indexOffset + 0x28;

  const readTagEntry = (tagIdx: number): { datum: number; metaOff: number; name: string } | null => {
    if (tagIdx < 0 || tagIdx >= tagCount) return null;
    const ent = tagEntryBase + tagIdx * 0x20;
    if (ent + 0x20 > buf.length) return null;
    const datum = buf.readUInt32LE(ent + 0x0c);
    const namePtr = buf.readUInt32LE(ent + 0x10);
    const metaPtr = buf.readUInt32LE(ent + 0x14);
    const metaOff = tagPtrToOff(metaPtr);
    if (metaOff < 0 || metaOff >= buf.length) return null;
    let name = "";
    const nameOff = tagPtrToOff(namePtr);
    if (nameOff >= 0 && nameOff < buf.length) {
      let end = nameOff;
      while (end < buf.length && end < nameOff + 256 && buf[end] !== 0) end++;
      name = buf.toString("ascii", nameOff, end);
    }
    return { datum, metaOff, name };
  };

  // Parse matg+0x128 grenades max_count (default 4)
  let maxFragGrenades = 4;
  let maxPlasmaGrenades = 4;
  for (let i = 0; i < tagCount; i++) {
    const ent = tagEntryBase + i * 0x20;
    if (ent + 0x20 > buf.length) break;
    if (readTagFourCC(buf, ent) === "matg") {
      const matgOff = tagPtrToOff(buf.readUInt32LE(ent + 0x14));
      if (matgOff >= 0 && matgOff + 0x130 <= buf.length) {
        const gCount = buf.readInt32LE(matgOff + 0x128);
        const gPtr = buf.readUInt32LE(matgOff + 0x12c);
        const gOff = tagPtrToOff(gPtr);
        const G_STRIDE = 0x44;
        if (gCount >= 1 && gOff >= 0 && gOff + G_STRIDE <= buf.length) {
          const fragMax = buf.readInt16LE(gOff + 0x00);
          if (fragMax > 0) maxFragGrenades = fragMax;
        }
        if (gCount >= 2 && gOff >= 0 && gOff + G_STRIDE * 2 <= buf.length) {
          const plasmaMax = buf.readInt16LE(gOff + G_STRIDE + 0x00);
          if (plasmaMax > 0) maxPlasmaGrenades = plasmaMax;
        }
      }
      break;
    }
  }

  const itmcCache = new Map<number, ItemCollectionDef>();
  const resolveItmc = (datum: number): ItemCollectionDef | undefined => {
    if (datum === 0 || datum === 0xffffffff) return undefined;
    const cached = itmcCache.get(datum);
    if (cached) return cached;
    const tagIdx = datum & 0xffff;
    const entry = readTagEntry(tagIdx);
    if (!entry || entry.datum !== datum || entry.metaOff + 0x10 > buf.length) {
      return undefined;
    }
    const permCount = buf.readInt32LE(entry.metaOff + 0x00);
    const permPtr = buf.readUInt32LE(entry.metaOff + 0x04);
    const spawnTimeSeconds = buf.readUInt16LE(entry.metaOff + 0x0c);
    const permutations: ItemPermutationDef[] = [];
    if (permCount > 0 && permPtr !== 0) {
      const permBase = tagPtrToOff(permPtr);
      const P_STRIDE = 0x54;
      if (permBase >= 0 && permBase + P_STRIDE <= buf.length) {
        for (let p = 0; p < permCount; p++) {
          const po = permBase + p * P_STRIDE;
          if (po + P_STRIDE > buf.length) break;
          const weight = buf.readFloatLE(po + 0x20);
          const itemClass = readTagFourCC(buf, po + 0x24);
          const itemDatum = buf.readUInt32LE(po + 0x30);
          let itemName = "";
          let durationSeconds: number | undefined;
          if (itemDatum !== 0 && itemDatum !== 0xffffffff) {
            const itemEntry = readTagEntry(itemDatum & 0xffff);
            if (itemEntry && itemEntry.datum === itemDatum) {
              itemName = itemEntry.name;
              if (itemClass === "eqip" && itemEntry.metaOff + 0x310 <= buf.length) {
                const dur = buf.readFloatLE(itemEntry.metaOff + 0x30c);
                if (Number.isFinite(dur) && dur > 0) {
                  durationSeconds = dur;
                }
              }
            }
          }
          permutations.push({
            weight: Number.isFinite(weight) && weight > 0 ? weight : 0,
            itemClass,
            itemDatum,
            itemName,
            kind: classifyEquipmentTag(itemClass, itemName),
            ...(durationSeconds !== undefined ? { durationSeconds } : {}),
          });
        }
      }
    }
    const def: ItemCollectionDef = {
      datum,
      tagIndex: tagIdx,
      name: entry.name,
      spawnTimeSeconds,
      permutations,
    };
    itmcCache.set(datum, def);
    return def;
  };

  const spawns: NetgameEquipmentSpawn[] = [];
  if (scnrMetaOff + 0x38c <= buf.length) {
    const count = buf.readInt32LE(scnrMetaOff + 0x384);
    const ptr = buf.readUInt32LE(scnrMetaOff + 0x388);
    const STRIDE = 0x90;
    if (count > 0 && ptr !== 0) {
      const baseOff = tagPtrToOff(ptr);
      if (baseOff >= 0 && baseOff + STRIDE <= buf.length) {
        for (let i = 0; i < count; i++) {
          const o = baseOff + i * STRIDE;
          if (o + STRIDE > buf.length) break;
          const flags = buf.readUInt32LE(o + 0x00);
          const type0 = buf.readInt16LE(o + 0x04);
          const type1 = buf.readInt16LE(o + 0x06);
          const type2 = buf.readInt16LE(o + 0x08);
          const type3 = buf.readInt16LE(o + 0x0a);
          const teamIndex = buf.readInt16LE(o + 0x0c);
          const spawnTimeSeconds = buf.readInt16LE(o + 0x0e);
          const x = buf.readFloatLE(o + 0x40);
          const y = buf.readFloatLE(o + 0x44);
          const z = buf.readFloatLE(o + 0x48);
          const facing = buf.readFloatLE(o + 0x4c);
          const itmcDatum = buf.readUInt32LE(o + 0x5c);
          if (
            !Number.isFinite(x) ||
            !Number.isFinite(y) ||
            !Number.isFinite(z) ||
            !Number.isFinite(facing)
          ) {
            continue;
          }
          const collection = resolveItmc(itmcDatum);
          const effectiveSpawnTimeSeconds =
            spawnTimeSeconds > 0
              ? spawnTimeSeconds
              : (collection?.spawnTimeSeconds ?? 0);
          spawns.push({
            index: i,
            flags,
            levitate: (flags & 0x01) !== 0,
            type0,
            type1,
            type2,
            type3,
            teamIndex,
            spawnTimeSeconds,
            effectiveSpawnTimeSeconds,
            position: { x, y, z },
            facing,
            itmcDatum,
            collection,
          });
        }
      }
    }
  }

  return {
    spawns,
    maxFragGrenades,
    maxPlasmaGrenades,
    gametypeFlags: parseMapGametypeFlags(buf),
  };
}

export function parseMapVehicles(buf: Buffer): MapVehicleData {
  const ctx = getMapTagContext(buf);
  if (!ctx) {
    return { spawns: [], palette: [] };
  }
  const { indexOffset, tagCount, scnrMetaOff, tagPtrToOff } = ctx;
  if (scnrMetaOff + 0x258 > buf.length) {
    return { spawns: [], palette: [] };
  }

  const readFinite = (off: number, fallback = 0): number => {
    if (off < 0 || off + 4 > buf.length) return fallback;
    const v = buf.readFloatLE(off);
    return Number.isFinite(v) ? v : fallback;
  };

  const readFixedCString = (off: number, maxLen: number): string => {
    if (off < 0 || off >= buf.length) return "";
    const endLimit = Math.min(buf.length, off + maxLen);
    let end = off;
    while (end < endLimit && buf[end] !== 0) end++;
    return buf.toString("ascii", off, end);
  };

  const readTagName = (nameOff: number): string => {
    if (nameOff < 0 || nameOff >= buf.length) return "";
    let end = nameOff;
    const maxEnd = Math.min(buf.length, nameOff + 256);
    while (end < maxEnd && buf[end] !== 0) end++;
    return buf.toString("ascii", nameOff, end);
  };

  const parsePhysTag = (physDatum: number): PhysicsDef | undefined => {
    if (physDatum === 0xffffffff) return undefined;
    const tagIndex = physDatum & 0xffff;
    if (tagIndex >= tagCount) return undefined;
    const tagEntry = indexOffset + 0x28 + tagIndex * 0x20;
    if (tagEntry + 0x18 > buf.length) return undefined;
    const metaOff = tagPtrToOff(buf.readUInt32LE(tagEntry + 0x14));
    if (metaOff < 0 || metaOff + 0x80 > buf.length) return undefined;
    const name = readTagName(tagPtrToOff(buf.readUInt32LE(tagEntry + 0x10)));

    const poweredMassPoints: PoweredMassPointDef[] = [];
    const pmpCount = buf.readUInt32LE(metaOff + 0x68);
    const pmpPtr = buf.readUInt32LE(metaOff + 0x6c);
    if (pmpCount > 0 && pmpPtr !== 0 && pmpCount <= 256) {
      const pmpOff = tagPtrToOff(pmpPtr);
      if (pmpOff >= 0) {
        for (let i = 0; i < pmpCount; i++) {
          const eo = pmpOff + i * 0x80;
          if (eo + 0x3c > buf.length) break;
          poweredMassPoints.push({
            name: readFixedCString(eo + 0x00, 32),
            flags: buf.readUInt32LE(eo + 0x20),
            antigravStrength: readFinite(eo + 0x24),
            antigravOffset: readFinite(eo + 0x28),
            antigravHeight: readFinite(eo + 0x2c),
            antigravDampFrac: readFinite(eo + 0x30),
            antigravNormalK1: readFinite(eo + 0x34),
            antigravNormalK0: readFinite(eo + 0x38),
          });
        }
      }
    }

    const massPoints: MassPointDef[] = [];
    const mpCount = buf.readUInt32LE(metaOff + 0x74);
    const mpPtr = buf.readUInt32LE(metaOff + 0x78);
    if (mpCount > 0 && mpPtr !== 0 && mpCount <= 512) {
      const mpOff = tagPtrToOff(mpPtr);
      if (mpOff >= 0) {
        for (let i = 0; i < mpCount; i++) {
          const eo = mpOff + i * 0x80;
          if (eo + 0x48 > buf.length) break;
          massPoints.push({
            name: readFixedCString(eo + 0x00, 32),
            poweredMassPointIndex: buf.readInt16LE(eo + 0x20),
            flags: buf.readUInt16LE(eo + 0x22),
            relativeMass: readFinite(eo + 0x24),
            position: {
              x: readFinite(eo + 0x2c),
              y: readFinite(eo + 0x30),
              z: readFinite(eo + 0x34),
            },
            radius: readFinite(eo + 0x44),
          });
        }
      }
    }

    const inertialMatrixAndInverse: number[] = [];
    const imCount = buf.readUInt32LE(metaOff + 0x5c);
    const imPtr = buf.readUInt32LE(metaOff + 0x60);
    if (imCount > 0 && imPtr !== 0 && imCount <= 4) {
      const imOff = tagPtrToOff(imPtr);
      if (imOff >= 0 && imOff + 18 * 4 <= buf.length) {
        for (let i = 0; i < 18; i++) {
          inertialMatrixAndInverse.push(readFinite(imOff + i * 4));
        }
      }
    }

    return {
      datum: physDatum,
      tagIndex,
      name,
      mass: readFinite(metaOff + 0x08),
      gravityScale: readFinite(metaOff + 0x1c, 1.0),
      groundFriction: readFinite(metaOff + 0x20),
      groundDepth: readFinite(metaOff + 0x24),
      groundDampFrac: readFinite(metaOff + 0x28),
      groundNormalK1: readFinite(metaOff + 0x2c),
      groundNormalK0: readFinite(metaOff + 0x30),
      airFriction: readFinite(metaOff + 0x48),
      inertialMatrixAndInverse,
      poweredMassPoints,
      massPoints,
    };
  };

  const palette: VehicleDef[] = [];
  const palCount = buf.readUInt32LE(scnrMetaOff + 0x24c);
  const palPtr = buf.readUInt32LE(scnrMetaOff + 0x250);
  if (palCount > 0 && palPtr !== 0 && palCount <= 256) {
    const palOff = tagPtrToOff(palPtr);
    if (palOff >= 0) {
      for (let i = 0; i < palCount; i++) {
        const eo = palOff + i * 0x30;
        if (eo + 0x10 > buf.length) break;
        const vehiDatum = buf.readUInt32LE(eo + 0x0c);
        if (vehiDatum === 0xffffffff) continue;
        const tagIndex = vehiDatum & 0xffff;
        if (tagIndex >= tagCount) continue;
        const tagEntry = indexOffset + 0x28 + tagIndex * 0x20;
        if (tagEntry + 0x18 > buf.length) continue;
        const metaOff = tagPtrToOff(buf.readUInt32LE(tagEntry + 0x14));
        if (metaOff < 0 || metaOff + 0x348 > buf.length) continue;
        const name = readTagName(tagPtrToOff(buf.readUInt32LE(tagEntry + 0x10)));

        const seats: VehicleSeatDef[] = [];
        const seatCount = buf.readUInt32LE(metaOff + 0x2e4);
        const seatPtr = buf.readUInt32LE(metaOff + 0x2e8);
        if (seatCount > 0 && seatPtr !== 0 && seatCount <= 64) {
          const seatOff = tagPtrToOff(seatPtr);
          if (seatOff >= 0) {
            for (let s = 0; s < seatCount; s++) {
              const so = seatOff + s * 0x11c;
              if (so + 0x24 > buf.length) break;
              const marker =
                so + 0x44 <= buf.length ? readFixedCString(so + 0x24, 32) : "";
              seats.push({
                flags: buf.readUInt32LE(so + 0x00),
                label: readFixedCString(so + 0x04, 32),
                marker: marker || undefined,
              });
            }
          }
        }

        const physicsDatum = buf.readUInt32LE(metaOff + 0x8c);
        const physics = parsePhysTag(physicsDatum);

        palette.push({
          datum: vehiDatum,
          tagIndex,
          name,
          flags: buf.readUInt32LE(metaOff + 0x2f0),
          type: buf.readInt16LE(metaOff + 0x2f4),
          maxForwardSpeed: readFinite(metaOff + 0x2f8),
          maxReverseSpeed: readFinite(metaOff + 0x2fc),
          speedAcceleration: readFinite(metaOff + 0x300),
          speedDeceleration: readFinite(metaOff + 0x304),
          maxLeftTurn: readFinite(metaOff + 0x308),
          maxRightTurn: readFinite(metaOff + 0x30c),
          turnRate: readFinite(metaOff + 0x310),
          flipMin: readFinite(metaOff + 0x340, -1.0),
          flipMax: readFinite(metaOff + 0x344, 1.0),
          seats,
          physicsDatum,
          physics,
          defaultAccelerationScale: readFinite(metaOff + 0x20, 1.0),
          occupantDamagePassthroughScale: readFinite(metaOff + 0x184, 0.0),
        });
      }
    }
  }

  const spawns: VehicleSpawn[] = [];
  const spCount = buf.readUInt32LE(scnrMetaOff + 0x240);
  const spPtr = buf.readUInt32LE(scnrMetaOff + 0x244);
  if (spCount > 0 && spPtr !== 0 && spCount <= 1024) {
    const spOff = tagPtrToOff(spPtr);
    if (spOff >= 0) {
      for (let i = 0; i < spCount; i++) {
        const po = spOff + i * 0x78;
        if (po + 0x20 > buf.length) break;
        const typeIndex = buf.readInt16LE(po + 0x00);
        const notPlacedFlags = buf.readUInt16LE(po + 0x04);
        if ((notPlacedFlags & 1) !== 0) continue;
        if (typeIndex < 0 || typeIndex >= palette.length) continue;
        const x = readFinite(po + 0x08);
        const y = readFinite(po + 0x0c);
        const z = readFinite(po + 0x10);
        const yaw = readFinite(po + 0x14);
        const pitch = readFinite(po + 0x18);
        const roll = readFinite(po + 0x1c);
        const def = palette[typeIndex];
        spawns.push({
          index: i,
          typeIndex,
          notPlacedFlags,
          position: { x, y, z },
          rotation: { yaw, pitch, roll },
          vehicleDatum: def.datum,
          def,
        });
      }
    }
  }

  return { spawns, palette };
}

/**
 * Parses `jpt!`, `proj`, and `weap` combat tag definitions from a Halo CE `.map` buffer.
 * Returns `null` if the buffer does not contain a valid tag index.
 */
export function parseMapCombatConfig(buf: Buffer): MapCombatConfig | null {
  const ctx = getMapTagContext(buf);
  if (!ctx) {
    return null;
  }

  const readFinite = (off: number, fallback = 0): number => {
    if (off < 0 || off + 4 > buf.length) return fallback;
    const v = buf.readFloatLE(off);
    return Number.isFinite(v) ? v : fallback;
  };

  const readTagRefDatum = (off: number): number => {
    if (off < 0 || off + 0x10 > buf.length) return 0xffffffff;
    const d = buf.readUInt32LE(off + 0x0c);
    return d === 0 ? 0xffffffff : d;
  };

  const damageEffects: Record<string, DamageEffectDef> = {};
  const damageEffectsByDatum = new Map<number, DamageEffectDef>();
  const projectiles: Record<string, ProjectileDef> = {};
  const projectilesByDatum = new Map<number, ProjectileDef>();
  const weapons: Record<string, WeaponDef> = {};
  const weaponsByDatum = new Map<number, WeaponDef>();

  // Pass 1: jpt! tags
  for (let i = 0; i < ctx.tagCount; i++) {
    const entry = ctx.indexOffset + 0x28 + i * 0x20;
    if (readTagId(buf, entry) !== "jpt!") continue;
    const datum = buf.readUInt32LE(entry + 0x0c);
    const nameOff = ctx.tagPtrToOff(buf.readUInt32LE(entry + 0x10));
    const name = readTagPath(buf, nameOff);
    const metaOff = ctx.tagPtrToOff(buf.readUInt32LE(entry + 0x14));
    if (metaOff < 0 || metaOff + 0x1dc > buf.length) continue;

    const flags = buf.readUInt32LE(metaOff + 0x1c4);
    const category = flags & 0xffff;
    const flagsHi = buf.readUInt32LE(metaOff + 0x1c8);
    const def: DamageEffectDef = {
      datum,
      tagIndex: i,
      name,
      radiusMin: readFinite(metaOff + 0x00, 0),
      radiusMax: readFinite(metaOff + 0x04, 0),
      flags,
      category,
      isMelee: category === 2,
      flagsHi,
      bypassesShields: (flagsHi & 0x200) !== 0,
      isHeadshotInstantKill: (flagsHi & 0x0002) !== 0,
      isExplosive: (flagsHi & 0x0020) !== 0,
      isMpDoubleHeadshot: (flagsHi & 0x0800) !== 0,
      lowerBound: readFinite(metaOff + 0x1d0, 0),
      upperMin: readFinite(metaOff + 0x1d4, 0),
      upperMax: readFinite(metaOff + 0x1d8, 0),
      vehiclePassthrough: metaOff + 0x1e0 <= buf.length ? readFinite(metaOff + 0x1dc, 0) : 0,
      activeCamoDamage: metaOff + 0x1e4 <= buf.length ? readFinite(metaOff + 0x1e0, 0) : 0,
      instantaneousAcceleration: metaOff + 0x1f8 <= buf.length ? readFinite(metaOff + 0x1f4, 0) : 0,
    };
    damageEffects[name] = def;
    damageEffectsByDatum.set(datum, def);
  }

  // Helper to resolve detonation jpt! from an `effe` tag reference (`proj+0x1ac`).
  // Walks effe -> events (+0x34) -> parts (+0x24) looking for a `jpt!` tag reference at part+0x18.
  const resolveEffeDamageEffect = (effeDatum: number): DamageEffectDef | undefined => {
    if (effeDatum === 0 || effeDatum === 0xffffffff) return undefined;
    const tagIdx = effeDatum & 0xffff;
    if (tagIdx >= ctx.tagCount) return undefined;
    const entry = ctx.indexOffset + 0x28 + tagIdx * 0x20;
    if (readTagId(buf, entry) !== "effe") return undefined;
    if (buf.readUInt32LE(entry + 0x0c) !== effeDatum) return undefined;
    const metaOff = ctx.tagPtrToOff(buf.readUInt32LE(entry + 0x14));
    if (metaOff < 0 || metaOff + 0x40 > buf.length) return undefined;
    const eventCount = buf.readUInt32LE(metaOff + 0x34);
    const eventPtr = buf.readUInt32LE(metaOff + 0x38);
    if (eventCount === 0 || eventCount > 64 || eventPtr === 0) return undefined;
    const eventBase = ctx.tagPtrToOff(eventPtr);
    if (eventBase < 0) return undefined;
    for (let e = 0; e < eventCount; e++) {
      const eo = eventBase + e * 0x44;
      if (eo + 0x44 > buf.length) break;
      const partCount = buf.readUInt32LE(eo + 0x24);
      const partPtr = buf.readUInt32LE(eo + 0x28);
      if (partCount === 0 || partCount > 64 || partPtr === 0) continue;
      const partBase = ctx.tagPtrToOff(partPtr);
      if (partBase < 0) continue;
      for (let k = 0; k < partCount; k++) {
        const po = partBase + k * 0x68;
        if (po + 0x28 > buf.length) break;
        const partClass = readTagId(buf, po + 0x18);
        if (partClass === "jpt!") {
          const jptDatum = buf.readUInt32LE(po + 0x24);
          const jpt = damageEffectsByDatum.get(jptDatum);
          if (jpt) return jpt;
        }
      }
    }
    return undefined;
  };

  // Pass 2: proj tags
  for (let i = 0; i < ctx.tagCount; i++) {
    const entry = ctx.indexOffset + 0x28 + i * 0x20;
    if (readTagId(buf, entry) !== "proj") continue;
    const datum = buf.readUInt32LE(entry + 0x0c);
    const nameOff = ctx.tagPtrToOff(buf.readUInt32LE(entry + 0x10));
    const name = readTagPath(buf, nameOff);
    const metaOff = ctx.tagPtrToOff(buf.readUInt32LE(entry + 0x14));
    if (metaOff < 0 || metaOff + 0x234 > buf.length) continue;

    const impactDamageDatum = readTagRefDatum(metaOff + 0x224);
    const attachedDamageDatum = readTagRefDatum(metaOff + 0x214);
    const detonationEffectDatum = readTagRefDatum(metaOff + 0x1ac);

    let damageEffect = damageEffectsByDatum.get(impactDamageDatum);
    const attachedDamageEffect = damageEffectsByDatum.get(attachedDamageDatum);
    if (!damageEffect) {
      damageEffect = resolveEffeDamageEffect(detonationEffectDatum);
    }
    if (!damageEffect && name.includes("rocket")) {
      damageEffect =
        damageEffects["weapons\\rocket launcher\\explosion"] ??
        DEFAULT_COMBAT_CONFIG.damageEffects["weapons\\rocket launcher\\explosion"];
    } else if (!damageEffect && name.includes("frag grenade")) {
      damageEffect =
        damageEffects["weapons\\frag grenade\\explosion"] ??
        DEFAULT_COMBAT_CONFIG.damageEffects["weapons\\frag grenade\\explosion"];
    } else if (!damageEffect && name.includes("plasma grenade")) {
      damageEffect =
        damageEffects["weapons\\plasma grenade\\explosion"] ??
        DEFAULT_COMBAT_CONFIG.damageEffects["weapons\\plasma grenade\\explosion"];
    }

    // Drive headshot eligibility from jpt!+0x1c4 category/flags when present
    // (category 2 = melee, so non-melee high-damage precision effects allow headshots),
    // retaining safe defaults for fallback configs without parsed flags.
    const jptCategory = damageEffect?.category ?? 0;
    const isMeleeEffect = damageEffect?.isMelee ?? false;
    const allowHeadshot =
      !isMeleeEffect &&
      (jptCategory === 5 || jptCategory === 6 || name === "weapons\\pistol\\bullet" || name === "weapons\\sniper rifle\\sniper bullet");
    const instantKillHeadshot =
      allowHeadshot &&
      (jptCategory === 6 || (damageEffect !== undefined && damageEffect.upperMin >= 100) || name === "weapons\\sniper rifle\\sniper bullet");

    const def: ProjectileDef = {
      datum,
      tagIndex: i,
      name,
      flags: buf.readUInt32LE(metaOff + 0x17c),
      detonationTimerMin: readFinite(metaOff + 0x1a4, 0),
      detonationTimerMax: readFinite(metaOff + 0x1a8, 0),
      fuseTimerMin: readFinite(metaOff + 0x1bc, 0),
      fuseTimerMax: readFinite(metaOff + 0x1c0, 0),
      airGravityScale: readFinite(metaOff + 0x1e0, 0),
      initialVelocity: readFinite(metaOff + 0x1e4, 0),
      finalVelocity: readFinite(metaOff + 0x1e8, 0),
      homingTurningRate: metaOff + 0x1f0 <= buf.length ? readFinite(metaOff + 0x1ec, 0) : 0,
      impactDamageDatum,
      attachedDamageDatum,
      detonationEffectDatum,
      damageEffect,
      attachedDamageEffect,
      allowHeadshot,
      instantKillHeadshot,
    };
    projectiles[name] = def;
    projectilesByDatum.set(datum, def);
  }

  // Pass 3: weap tags
  for (let i = 0; i < ctx.tagCount; i++) {
    const entry = ctx.indexOffset + 0x28 + i * 0x20;
    if (readTagId(buf, entry) !== "weap") continue;
    const datum = buf.readUInt32LE(entry + 0x0c);
    const nameOff = ctx.tagPtrToOff(buf.readUInt32LE(entry + 0x10));
    const name = readTagPath(buf, nameOff);
    const metaOff = ctx.tagPtrToOff(buf.readUInt32LE(entry + 0x14));
    if (metaOff < 0 || metaOff + 0x508 > buf.length) continue;

    let magInitial = 0;
    let magMax = 0;
    let magSize = 0;
    let chamberTimeSec = 0;
    const magCount = buf.readUInt32LE(metaOff + 0x4f0);
    const magPtr = buf.readUInt32LE(metaOff + 0x4f4);
    if (magCount > 0 && magPtr !== 0) {
      const magOff = ctx.tagPtrToOff(magPtr);
      if (magOff >= 0 && magOff + 0x18 <= buf.length) {
        magInitial = buf.readInt16LE(magOff + 0x06);
        magMax = buf.readInt16LE(magOff + 0x08);
        magSize = buf.readInt16LE(magOff + 0x0a);
        chamberTimeSec = readFinite(magOff + 0x14, 0);
      }
    }

    let rpsMin = 0;
    let rpsMax = 0;
    let projectilesPerShot = 1;
    let minErr = 0;
    let err = 0;
    let projectileDatum = 0xffffffff;
    const triggers: WeaponTriggerDef[] = [];
    const trgCount = buf.readUInt32LE(metaOff + 0x4fc);
    const trgPtr = buf.readUInt32LE(metaOff + 0x500);
    if (trgCount > 0 && trgPtr !== 0) {
      const trgBase = ctx.tagPtrToOff(trgPtr);
      for (let t = 0; t < trgCount; t++) {
        const trgOff = trgBase + t * 0x114;
        if (trgOff < 0 || trgOff + 0x114 > buf.length) break;
        const tRpsMin = readFinite(trgOff + 0x04, 0);
        const tRpsMax = readFinite(trgOff + 0x08, 0);
        const tPps = buf.readInt16LE(trgOff + 0x6e);
        const tProjectilesPerShot = tPps > 0 ? tPps : 1;
        const tMinErr = readFinite(trgOff + 0x7c, 0);
        const tErr = readFinite(trgOff + 0x80, 0);
        const tProjectileDatum = readTagRefDatum(trgOff + 0x94);
        triggers.push({
          rpsMin: tRpsMin,
          rpsMax: tRpsMax,
          projectilesPerShot: tProjectilesPerShot,
          minErr: tMinErr,
          err: tErr,
          projectileDatum: tProjectileDatum,
          projectile: projectilesByDatum.get(tProjectileDatum),
        });
        if (t === 0) {
          rpsMin = tRpsMin;
          rpsMax = tRpsMax;
          projectilesPerShot = tProjectilesPerShot;
          minErr = tMinErr;
          err = tErr;
          projectileDatum = tProjectileDatum;
        }
      }
    }

    const meleeDamageDatum = readTagRefDatum(metaOff + 0x394);
    const def: WeaponDef = {
      datum,
      tagIndex: i,
      name,
      magInitial,
      magMax,
      magSize,
      chamberTimeSec,
      rpsMin,
      rpsMax,
      projectilesPerShot,
      minErr,
      err,
      projectileDatum,
      triggers,
      meleeDamageDatum,
      meleeDamageEffect: damageEffectsByDatum.get(meleeDamageDatum),
      projectile: projectilesByDatum.get(projectileDatum),
      isBattery: magSize === 0,
    };
    weapons[name] = def;
    weaponsByDatum.set(datum, def);
  }

  return {
    weapons,
    projectiles,
    damageEffects,
    weaponsByDatum,
    projectilesByDatum,
    damageEffectsByDatum,
  };
}

/**
 * Dynamically extracts `matg` (`player_information` +0x170, `falling_damage` +0x188)
 * and multiplayer `bipd` physics constants from a Halo CE `.map` buffer.
 * Returns `null` if the buffer lacks a valid `matg` or `bipd` tag.
 */
export function parseMapPhysicsConfig(buf: Buffer): BipedPhysicsConfig | null {
  const ctx = getMapTagContext(buf);
  if (!ctx) {
    return null;
  }

  let matgMetaOff = -1;
  let cyborgMpMetaOff = -1;
  for (let i = 0; i < ctx.tagCount; i++) {
    const entry = ctx.indexOffset + 0x28 + i * 0x20;
    const cls = readTagId(buf, entry);
    if (cls === "matg" && matgMetaOff < 0) {
      const off = ctx.tagPtrToOff(buf.readUInt32LE(entry + 0x14));
      if (off >= 0 && off + 0x194 <= buf.length) {
        matgMetaOff = off;
      }
    } else if (cls === "bipd" && cyborgMpMetaOff < 0) {
      const nameOff = ctx.tagPtrToOff(buf.readUInt32LE(entry + 0x10));
      if (readTagPath(buf, nameOff) === "characters\\cyborg_mp\\cyborg_mp") {
        const off = ctx.tagPtrToOff(buf.readUInt32LE(entry + 0x14));
        if (off >= 0 && off + 0x4e4 <= buf.length) {
          cyborgMpMetaOff = off;
        }
      }
    }
  }

  if (matgMetaOff < 0) {
    return null;
  }

  // `matg+0x170` player_information reflexive (puVar16[0x0d..0x15] at +0x34..+0x54)
  const piCount = buf.readUInt32LE(matgMetaOff + 0x170);
  const piPtr = buf.readUInt32LE(matgMetaOff + 0x174);
  if (piCount === 0 || piPtr === 0) {
    return null;
  }
  const piOff = ctx.tagPtrToOff(piPtr);
  if (piOff < 0 || piOff + 0x58 > buf.length) {
    return null;
  }

  const readFinite = (off: number, fallback: number): number => {
    const v = buf.readFloatLE(off);
    return Number.isFinite(v) ? v : fallback;
  };

  // `matg+0x188` falling_damage reflexive (ptr at +0x18c, fields at +0x8c..+0x94 wu/tick)
  const d = DEFAULT_BIPED_PHYSICS_CONFIG;
  let fallDamageMaxVelPerTick = d.fallDamageMaxVelPerTick;
  let fallDamageMinVelPerTick = d.fallDamageMinVelPerTick;
  let fallDamageHarmfulVelPerTick = d.fallDamageHarmfulVelPerTick;
  let fallingDamageLower = d.fallingDamageLower;
  let fallingDamageUpperMin = d.fallingDamageUpperMin;
  let fallingDamageUpperMax = d.fallingDamageUpperMax;
  let distanceDamageLower = d.distanceDamageLower;
  let distanceDamageUpperMin = d.distanceDamageUpperMin;
  let distanceDamageUpperMax = d.distanceDamageUpperMax;
  const resolveTagMetaOff = (refOff: number, expectedClass: string, minSize: number): number => {
    if (refOff < 0 || refOff + 0x10 > buf.length) {
      return -1;
    }
    if (readTagId(buf, refOff) !== expectedClass) {
      return -1;
    }
    const datum = buf.readUInt32LE(refOff + 0x0c);
    const idx = datum & 0xffff;
    if (datum === 0xffffffff || idx >= ctx.tagCount) {
      return -1;
    }
    const off = ctx.tagPtrToOff(buf.readUInt32LE(ctx.indexOffset + 0x28 + idx * 0x20 + 0x14));
    return off >= 0 && off + minSize <= buf.length ? off : -1;
  };
  const fdCount = buf.readUInt32LE(matgMetaOff + 0x188);
  const fdPtr = buf.readUInt32LE(matgMetaOff + 0x18c);
  if (fdCount > 0 && fdPtr !== 0) {
    const fdOff = ctx.tagPtrToOff(fdPtr);
    if (fdOff >= 0 && fdOff + 0x98 <= buf.length) {
      fallDamageMaxVelPerTick = readFinite(fdOff + 0x8c, fallDamageMaxVelPerTick);
      fallDamageMinVelPerTick = readFinite(fdOff + 0x90, fallDamageMinVelPerTick);
      fallDamageHarmfulVelPerTick = readFinite(fdOff + 0x94, fallDamageHarmfulVelPerTick);

      const fallJptOff = resolveTagMetaOff(fdOff + 0x1c, "jpt!", 0x1dc);
      if (fallJptOff >= 0) {
        fallingDamageLower = readFinite(fallJptOff + 0x1d0, fallingDamageLower);
        fallingDamageUpperMin = readFinite(fallJptOff + 0x1d4, fallingDamageUpperMin);
        fallingDamageUpperMax = readFinite(fallJptOff + 0x1d8, fallingDamageUpperMax);
      }
      const distJptOff = resolveTagMetaOff(fdOff + 0x38, "jpt!", 0x1dc);
      if (distJptOff >= 0) {
        distanceDamageLower = readFinite(distJptOff + 0x1d0, distanceDamageLower);
        distanceDamageUpperMin = readFinite(distJptOff + 0x1d4, distanceDamageUpperMin);
        distanceDamageUpperMax = readFinite(distJptOff + 0x1d8, distanceDamageUpperMax);
      }
    }
  }

  // Locate multiplayer `bipd` via `matg+0x164` (`multiplayer_information` entry +0x10 `unit` ref),
  // falling back to `characters\cyborg_mp\cyborg_mp`, then `matg+0x170` entry +0x00 `unit` ref.
  let bipdMetaOff = -1;
  const mpCount = buf.readUInt32LE(matgMetaOff + 0x164);
  const mpPtr = buf.readUInt32LE(matgMetaOff + 0x168);
  if (mpCount > 0 && mpPtr !== 0) {
    const mpOff = ctx.tagPtrToOff(mpPtr);
    if (mpOff >= 0 && mpOff + 0x20 <= buf.length && readTagId(buf, mpOff + 0x10) === "bipd") {
      const unitDatum = buf.readUInt32LE(mpOff + 0x1c);
      const unitIdx = unitDatum & 0xffff;
      if (unitDatum !== 0xffffffff && unitIdx < ctx.tagCount) {
        const off = ctx.tagPtrToOff(
          buf.readUInt32LE(ctx.indexOffset + 0x28 + unitIdx * 0x20 + 0x14),
        );
        if (off >= 0 && off + 0x4e4 <= buf.length) {
          bipdMetaOff = off;
        }
      }
    }
  }
  if (bipdMetaOff < 0 && cyborgMpMetaOff >= 0) {
    bipdMetaOff = cyborgMpMetaOff;
  }
  if (bipdMetaOff < 0 && readTagId(buf, piOff + 0x00) === "bipd") {
    const unitDatum = buf.readUInt32LE(piOff + 0x0c);
    const unitIdx = unitDatum & 0xffff;
    if (unitDatum !== 0xffffffff && unitIdx < ctx.tagCount) {
      const off = ctx.tagPtrToOff(
        buf.readUInt32LE(ctx.indexOffset + 0x28 + unitIdx * 0x20 + 0x14),
      );
      if (off >= 0 && off + 0x4e4 <= buf.length) {
        bipdMetaOff = off;
      }
    }
  }

  if (bipdMetaOff < 0) {
    return null;
  }

  let maxBodyVitality = d.maxBodyVitality;
  let maxShieldVitality = d.maxShieldVitality;
  let shieldRechargeDamageThreshold = d.shieldRechargeDamageThreshold;
  let shieldRechargeDelayTicks = d.shieldRechargeDelayTicks;
  let shieldRechargeTimeTicks = d.shieldRechargeTimeTicks;
  const collOff = resolveTagMetaOff(bipdMetaOff + 0x70, "coll", 0x114);
  if (collOff >= 0) {
    maxBodyVitality = readFinite(collOff + 0x08, maxBodyVitality);
    maxShieldVitality = readFinite(collOff + 0xcc, maxShieldVitality);
    shieldRechargeDamageThreshold = readFinite(collOff + 0x108, shieldRechargeDamageThreshold);
    const delaySec = readFinite(collOff + 0x10c, shieldRechargeDelayTicks / 30);
    const timeSec = readFinite(collOff + 0x110, shieldRechargeTimeTicks / 30);
    shieldRechargeDelayTicks = Math.round(delaySec * 30);
    shieldRechargeTimeTicks = Math.round(timeSec * 30);
  }

  return {
    runForwardSpeed: readFinite(piOff + 0x34, d.runForwardSpeed),
    runBackwardSpeed: readFinite(piOff + 0x38, d.runBackwardSpeed),
    runSidewaysSpeed: readFinite(piOff + 0x3c, d.runSidewaysSpeed),
    runAccelPerSec: readFinite(piOff + 0x40, d.runAccelPerSec),
    sneakForwardSpeed: readFinite(piOff + 0x44, d.sneakForwardSpeed),
    sneakBackwardSpeed: readFinite(piOff + 0x48, d.sneakBackwardSpeed),
    sneakSidewaysSpeed: readFinite(piOff + 0x4c, d.sneakSidewaysSpeed),
    sneakAccelPerSec: readFinite(piOff + 0x50, d.sneakAccelPerSec),
    airborneAccelPerSec: readFinite(piOff + 0x54, d.airborneAccelPerSec),
    fallDamageMaxVelPerTick,
    fallDamageMinVelPerTick,
    fallDamageHarmfulVelPerTick,
    fallingDamageLower,
    fallingDamageUpperMin,
    fallingDamageUpperMax,
    distanceDamageLower,
    distanceDamageUpperMin,
    distanceDamageUpperMax,
    maxBodyVitality,
    maxShieldVitality,
    shieldRechargeDamageThreshold,
    shieldRechargeDelayTicks,
    shieldRechargeTimeTicks,
    defaultAccelerationScale: readFinite(bipdMetaOff + 0x20, d.defaultAccelerationScale),
    slopeDownScale: readFinite(bipdMetaOff + 0x364, d.slopeDownScale),
    slopeUpScale: readFinite(bipdMetaOff + 0x370, d.slopeUpScale),
    jumpVelocityPerTick: readFinite(bipdMetaOff + 0x3b4, d.jumpVelocityPerTick),
    softLandingMaxDurationSec: readFinite(bipdMetaOff + 0x3d4, d.softLandingMaxDurationSec),
    hardLandingMaxDurationSec: readFinite(bipdMetaOff + 0x3d8, d.hardLandingMaxDurationSec),
    softLandingVelocityPerSec: readFinite(bipdMetaOff + 0x3dc, d.softLandingVelocityPerSec),
    hardLandingVelocityPerSec: readFinite(bipdMetaOff + 0x3e0, d.hardLandingVelocityPerSec),
    maxFallVelocityPerSec: readFinite(bipdMetaOff + 0x3e4, d.maxFallVelocityPerSec),
    standingCameraHeight: readFinite(bipdMetaOff + 0x400, d.standingCameraHeight),
    crouchingCameraHeight: readFinite(bipdMetaOff + 0x404, d.crouchingCameraHeight),
    standingHeight: readFinite(bipdMetaOff + 0x424, d.standingHeight),
    crouchHeight: readFinite(bipdMetaOff + 0x428, d.crouchHeight),
    bipedRadius: readFinite(bipdMetaOff + 0x42c, d.bipedRadius),
    crouchTransitionPerTick: readFinite(bipdMetaOff + 0x4cc, d.crouchTransitionPerTick),
    maxWalkableNormalZ: readFinite(bipdMetaOff + 0x4d0, d.maxWalkableNormalZ),
    slopeDownStart: readFinite(bipdMetaOff + 0x4d4, d.slopeDownStart),
    slopeDownMax: readFinite(bipdMetaOff + 0x4d8, d.slopeDownMax),
    slopeUpStart: readFinite(bipdMetaOff + 0x4dc, d.slopeUpStart),
    slopeUpMax: readFinite(bipdMetaOff + 0x4e0, d.slopeUpMax),
  };
}

/**
 * Parses a Halo CE `collision_bsp` block (8 reflexives × 12 bytes) and appends
 * classified floor/wall triangles to the output arrays.
 */
function extractCollisionBsp(
  buf: Buffer,
  collOff: number,
  ptrToOff: (ptr: number) => number,
  minNormalZ: number,
  triangles: FloorTri[],
  wallTriangles: WallTri[],
  ceilingTriangles: CeilingTri[],
  transform?: Transform3,
  source?: string,
  bounds?: MapBounds,
): void {
  if (collOff < 0 || collOff + 8 * 12 > buf.length) {
    return;
  }
  const pCount = buf.readUInt32LE(collOff + 1 * 12);
  const pOff = ptrToOff(buf.readUInt32LE(collOff + 1 * 12 + 4));
  const sCount = buf.readUInt32LE(collOff + 5 * 12);
  const sOff = ptrToOff(buf.readUInt32LE(collOff + 5 * 12 + 4));
  const eCount = buf.readUInt32LE(collOff + 6 * 12);
  const eOff = ptrToOff(buf.readUInt32LE(collOff + 6 * 12 + 4));
  const vCount = buf.readUInt32LE(collOff + 7 * 12);
  const vOff = ptrToOff(buf.readUInt32LE(collOff + 7 * 12 + 4));

  if (pCount === 0 || sCount === 0 || eCount === 0 || vCount === 0) {
    return;
  }
  if (
    pOff < 0 || pOff + pCount * 16 > buf.length ||
    sOff < 0 || sOff + sCount * 12 > buf.length ||
    eOff < 0 || eOff + eCount * 24 > buf.length ||
    vOff < 0 || vOff + vCount * 16 > buf.length
  ) {
    return;
  }

  const vx = new Float32Array(vCount);
  const vy = new Float32Array(vCount);
  const vz = new Float32Array(vCount);
  for (let i = 0; i < vCount; i++) {
    const o = vOff + i * 16;
    const lx = buf.readFloatLE(o);
    const ly = buf.readFloatLE(o + 4);
    const lz = buf.readFloatLE(o + 8);
    let wx: number;
    let wy: number;
    let wz: number;
    if (transform) {
      wx = transform.m00 * lx + transform.m01 * ly + transform.m02 * lz + transform.tx;
      wy = transform.m10 * lx + transform.m11 * ly + transform.m12 * lz + transform.ty;
      wz = transform.m20 * lx + transform.m21 * ly + transform.m22 * lz + transform.tz;
    } else {
      wx = lx;
      wy = ly;
      wz = lz;
    }
    vx[i] = wx;
    vy[i] = wy;
    vz[i] = wz;
    if (bounds && Number.isFinite(wx) && Number.isFinite(wy) && Number.isFinite(wz)) {
      if (wx < bounds.minX) bounds.minX = wx;
      if (wx > bounds.maxX) bounds.maxX = wx;
      if (wy < bounds.minY) bounds.minY = wy;
      if (wy > bounds.maxY) bounds.maxY = wy;
      if (wz < bounds.minZ) bounds.minZ = wz;
      if (wz > bounds.maxZ) bounds.maxZ = wz;
    }
  }

  for (let s = 0; s < sCount; s++) {
    const so = sOff + s * 12;
    const rawPlane = buf.readInt32LE(so);
    const flipped = (rawPlane & 0x80000000) !== 0;
    const pIdx = rawPlane & 0x7fffffff;
    if (pIdx < 0 || pIdx >= pCount) {
      continue;
    }
    const planeOff = pOff + pIdx * 16;
    let nx = buf.readFloatLE(planeOff);
    let ny = buf.readFloatLE(planeOff + 4);
    let nz = buf.readFloatLE(planeOff + 8);
    if (flipped) {
      nx = -nx;
      ny = -ny;
      nz = -nz;
    }
    if (transform) {
      const rnx = transform.m00 * nx + transform.m01 * ny + transform.m02 * nz;
      const rny = transform.m10 * nx + transform.m11 * ny + transform.m12 * nz;
      const rnz = transform.m20 * nx + transform.m21 * ny + transform.m22 * nz;
      nx = rnx;
      ny = rny;
      nz = rnz;
    }
    const nLen = Math.hypot(nx, ny, nz);
    if (!Number.isFinite(nLen) || nLen <= 1e-6) {
      continue;
    }
    nx /= nLen;
    ny /= nLen;
    nz /= nLen;
    const surfaceFlags = buf.readUInt8(so + 8);
    const twoSided = (surfaceFlags & SURFACE_FLAG_TWO_SIDED) !== 0;

    const isFloorCandidate = nz >= minNormalZ;
    // Index ALL downward-facing triangles (nz < 0, including sloped undersides -0.5 < nz < 0)
    // into the 3D underside/ceiling grid so none are trapped in a 2D-only XY wall pass.
    const isCeilingCandidate = nz < -1e-4;
    const isWallCandidate = nz < DEFAULT_MAX_WALKABLE_NORMAL_Z && nz > DEFAULT_CEILING_MAX_NORMAL_Z;
    if (!isFloorCandidate && !isWallCandidate && !isCeilingCandidate && !twoSided) {
      continue;
    }

    const firstEdge = buf.readInt32LE(so + 4);
    if (firstEdge < 0 || firstEdge >= eCount) {
      continue;
    }
    const loop: number[] = [];
    let e = firstEdge;
    let guard = 0;
    while (e >= 0 && e < eCount && guard++ < 64) {
      const eo = eOff + e * 24;
      const sv = buf.readInt32LE(eo);
      const ev = buf.readInt32LE(eo + 4);
      if (sv < 0 || sv >= vCount || ev < 0 || ev >= vCount) {
        break;
      }
      const fwd = buf.readInt32LE(eo + 8);
      const rev = buf.readInt32LE(eo + 12);
      const left = buf.readInt32LE(eo + 16);
      const right = buf.readInt32LE(eo + 20);
      if (left === s) {
        loop.push(sv);
        e = fwd;
      } else if (right === s) {
        loop.push(ev);
        e = rev;
      } else {
        break;
      }
      if (e === firstEdge) {
        break;
      }
    }

    if (loop.length < 3) {
      continue;
    }
    if (flipped) {
      loop.reverse();
    }
    const ia = loop[0];
    const ax = vx[ia];
    const ay = vy[ia];
    const az = vz[ia];
    if (!Number.isFinite(ax) || !Number.isFinite(ay) || !Number.isFinite(az)) {
      continue;
    }
    for (let i = 1; i + 1 < loop.length; i++) {
      const ib = loop[i];
      const ic = loop[i + 1];
      const bx = vx[ib];
      const by = vy[ib];
      const bz = vz[ib];
      const cx = vx[ic];
      const cy = vy[ic];
      const cz = vz[ic];
      if (
        !Number.isFinite(bx) || !Number.isFinite(by) || !Number.isFinite(bz) ||
        !Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(cz)
      ) {
        continue;
      }
      // Skip zero-area / degenerate triangles.
      const ux = bx - ax;
      const uy = by - ay;
      const uz = bz - az;
      const wx = cx - ax;
      const wy = cy - ay;
      const wz = cz - az;
      const area2 = Math.hypot(
        uy * wz - uz * wy,
        uz * wx - ux * wz,
        ux * wy - uy * wx,
      );
      if (!Number.isFinite(area2) || area2 <= 1e-8) {
        continue;
      }
      const emitTri = (
        tax: number, tay: number, taz: number,
        tbx: number, tby: number, tbz: number,
        tcx: number, tcy: number, tcz: number,
        tnx: number, tny: number, tnz: number,
      ) => {
        if (tnz >= minNormalZ) {
          triangles.push({
            minX: Math.min(tax, tbx, tcx) - 1e-4,
            maxX: Math.max(tax, tbx, tcx) + 1e-4,
            minY: Math.min(tay, tby, tcy) - 1e-4,
            maxY: Math.max(tay, tby, tcy) + 1e-4,
            nx: tnx,
            ny: tny,
            nz: tnz,
            ax: tax,
            ay: tay,
            az: taz,
            bx: tbx,
            by: tby,
            bz: tbz,
            cx: tcx,
            cy: tcy,
            cz: tcz,
            source,
            surfaceFlags,
          });
        }
        if (tnz < DEFAULT_MAX_WALKABLE_NORMAL_Z && tnz > DEFAULT_CEILING_MAX_NORMAL_Z) {
          const wt = makeWallTri(
            tax, tay, taz, tbx, tby, tbz, tcx, tcy, tcz, tnx, tny, tnz, source, surfaceFlags,
          );
          if (wt) {
            wallTriangles.push(wt);
          }
        }
        if (tnz < -1e-4) {
          const ct = makeCeilingTri(
            tax, tay, taz, tbx, tby, tbz, tcx, tcy, tcz, tnx, tny, tnz, source, surfaceFlags,
          );
          if (ct) {
            ceilingTriangles.push(ct);
          }
        }
      };

      emitTri(ax, ay, az, bx, by, bz, cx, cy, cz, nx, ny, nz);
      if (twoSided) {
        emitTri(ax, ay, az, cx, cy, cz, bx, by, bz, -nx, -ny, -nz);
      }
    }
  }
}

export interface BspStats {
  sbspFloorTris: number;
  sbspWallTris: number;
  sbspCeilingTris: number;
  sceneryPlacements: number;
  sceneryFloorTris: number;
  sceneryWallTris: number;
  sceneryCeilingTris: number;
  climbableTris?: number;
  twoSidedTris?: number;
  invisibleTris?: number;
  sbspBounds?: MapBounds | null;
}

export class SbspFloorSampler {
  private readonly triangles: readonly FloorTri[];
  private readonly wallTriangles: readonly WallTri[];
  private readonly ceilingTriangles: readonly CeilingTri[];
  readonly stats: BspStats;
  readonly spawnPoints: readonly MapSpawnPoint[];
  readonly physicsConfig: BipedPhysicsConfig | null;
  readonly combatConfig: MapCombatConfig | null;
  readonly bounds: MapBounds | null;
  readonly teleporters: readonly TeleporterFlag[];
  readonly teleporterPairs: readonly TeleporterPair[];
  readonly vehicles: MapVehicleData;
  readonly equipment: MapEquipmentData;
  private readonly wallGrid = new Map<number, number[]>();
  private readonly ceilingGrid = new Map<number, number[]>();
  private readonly floorGrid = new Map<number, number[]>();
  private readonly seenStamps: Int32Array;
  private queryStamp = 0;
  private readonly ceilSeenStamps: Int32Array;
  private ceilQueryStamp = 0;
  private readonly floorSeenStamps: Int32Array;
  private floorQueryStamp = 0;
  private readonly polyOut: Point3[] = Array.from({ length: 8 }, () => ({ x: 0, y: 0, z: 0 }));
  private readonly polyScratch: Point3[] = Array.from({ length: 8 }, () => ({ x: 0, y: 0, z: 0 }));

  constructor(
    triangles: readonly FloorTri[],
    wallTriangles: readonly WallTri[] = [],
    stats?: BspStats,
    ceilingTriangles: readonly CeilingTri[] = [],
    spawnPoints: readonly MapSpawnPoint[] = [],
    physicsConfig: BipedPhysicsConfig | null = null,
    bounds: MapBounds | null = null,
    teleporters: readonly TeleporterFlag[] = [],
    combatConfig: MapCombatConfig | null = null,
    vehicles: MapVehicleData = { spawns: [], palette: [] },
    equipment: MapEquipmentData = EMPTY_MAP_EQUIPMENT,
  ) {
    this.triangles = triangles;
    this.wallTriangles = wallTriangles;
    this.ceilingTriangles = ceilingTriangles;
    this.spawnPoints = spawnPoints;
    this.physicsConfig = physicsConfig;
    this.combatConfig = combatConfig;
    this.vehicles = vehicles;
    this.equipment = equipment;
    this.bounds = bounds ?? stats?.sbspBounds ?? null;
    this.teleporters = teleporters;
    this.teleporterPairs = resolveTeleporterPairs(teleporters);
    this.stats = stats ?? {
      sbspFloorTris: triangles.length,
      sbspWallTris: wallTriangles.length,
      sbspCeilingTris: ceilingTriangles.length,
      sceneryPlacements: 0,
      sceneryFloorTris: 0,
      sceneryWallTris: 0,
      sceneryCeilingTris: 0,
      sbspBounds: this.bounds,
    };
    this.seenStamps = new Int32Array(wallTriangles.length);
    this.ceilSeenStamps = new Int32Array(ceilingTriangles.length);
    this.floorSeenStamps = new Int32Array(triangles.length);

    for (let i = 0; i < triangles.length; i++) {
      const t = triangles[i];
      const minCx = Math.floor(t.minX / WALL_GRID_CELL_SIZE);
      const maxCx = Math.floor(t.maxX / WALL_GRID_CELL_SIZE);
      const minCy = Math.floor(t.minY / WALL_GRID_CELL_SIZE);
      const maxCy = Math.floor(t.maxY / WALL_GRID_CELL_SIZE);
      for (let cx = minCx; cx <= maxCx; cx++) {
        for (let cy = minCy; cy <= maxCy; cy++) {
          const key = packCellKey(cx, cy);
          let bucket = this.floorGrid.get(key);
          if (!bucket) {
            bucket = [];
            this.floorGrid.set(key, bucket);
          }
          bucket.push(i);
        }
      }
    }

    for (let i = 0; i < wallTriangles.length; i++) {
      const t = wallTriangles[i];
      const minCx = Math.floor(t.minX / WALL_GRID_CELL_SIZE);
      const maxCx = Math.floor(t.maxX / WALL_GRID_CELL_SIZE);
      const minCy = Math.floor(t.minY / WALL_GRID_CELL_SIZE);
      const maxCy = Math.floor(t.maxY / WALL_GRID_CELL_SIZE);
      for (let cx = minCx; cx <= maxCx; cx++) {
        for (let cy = minCy; cy <= maxCy; cy++) {
          const key = packCellKey(cx, cy);
          let bucket = this.wallGrid.get(key);
          if (!bucket) {
            bucket = [];
            this.wallGrid.set(key, bucket);
          }
          bucket.push(i);
        }
      }
    }

    for (let i = 0; i < ceilingTriangles.length; i++) {
      const t = ceilingTriangles[i];
      const minCx = Math.floor(t.minX / WALL_GRID_CELL_SIZE);
      const maxCx = Math.floor(t.maxX / WALL_GRID_CELL_SIZE);
      const minCy = Math.floor(t.minY / WALL_GRID_CELL_SIZE);
      const maxCy = Math.floor(t.maxY / WALL_GRID_CELL_SIZE);
      for (let cx = minCx; cx <= maxCx; cx++) {
        for (let cy = minCy; cy <= maxCy; cy++) {
          const key = packCellKey(cx, cy);
          let bucket = this.ceilingGrid.get(key);
          if (!bucket) {
            bucket = [];
            this.ceilingGrid.set(key, bucket);
          }
          bucket.push(i);
        }
      }
    }
  }

  get triangleCount(): number {
    return this.triangles.length;
  }

  get wallTriangleCount(): number {
    return this.wallTriangles.length;
  }

  get ceilingTriangleCount(): number {
    return this.ceilingTriangles.length;
  }

  /**
   * Returns summary records for all indexed climbable (`surfaceFlags & 0x04`)
   * wall triangles, useful for ladder validation across maps.
   */
  getClimbableSurfaces(): Array<{
    cx: number;
    cy: number;
    cz: number;
    nx: number;
    ny: number;
    nz: number;
    minZ: number;
    maxZ: number;
    source?: string;
  }> {
    const out: Array<{
      cx: number;
      cy: number;
      cz: number;
      nx: number;
      ny: number;
      nz: number;
      minZ: number;
      maxZ: number;
      source?: string;
    }> = [];
    for (let i = 0; i < this.wallTriangles.length; i++) {
      const t = this.wallTriangles[i];
      if (((t.surfaceFlags ?? 0) & SURFACE_FLAG_CLIMBABLE) === 0) {
        continue;
      }
      out.push({
        cx: (t.ax + t.bx + t.cx) / 3,
        cy: (t.ay + t.by + t.cy) / 3,
        cz: (t.az + t.bz + t.cz) / 3,
        nx: t.nx,
        ny: t.ny,
        nz: t.nz,
        minZ: t.minZ,
        maxZ: t.maxZ,
        source: t.source,
      });
    }
    return out;
  }

  /**
   * Samples the floor Z height and unit surface normal `{ nx, ny, nz }` (oriented
   * upward, `nz > 0`) at a single point `(x, y)` using `refZ` as the player's
   * current vertical reference.
   */
  sampleFloor(
    x: number,
    y: number,
    refZ: number,
    maxStepUp = DEFAULT_MAX_STEP_UP,
    minWalkableNormalZ = DEFAULT_MAX_WALKABLE_NORMAL_Z,
  ): FloorSample | null {
    const ceilingZ = refZ + maxStepUp;
    let bestZ = -Infinity;
    let bestTri: FloorTri | null = null;

    const bucket = this.floorGrid.get(
      packCellKey(Math.floor(x / WALL_GRID_CELL_SIZE), Math.floor(y / WALL_GRID_CELL_SIZE)),
    );
    if (!bucket) {
      return null;
    }

    for (let b = 0; b < bucket.length; b++) {
      const t = this.triangles[bucket[b]];
      if (x < t.minX || x > t.maxX || y < t.minY || y > t.maxY) {
        continue;
      }

      const v0x = t.cx - t.ax;
      const v0y = t.cy - t.ay;
      const v1x = t.bx - t.ax;
      const v1y = t.by - t.ay;
      const v2x = x - t.ax;
      const v2y = y - t.ay;

      const dot00 = v0x * v0x + v0y * v0y;
      const dot01 = v0x * v1x + v0y * v1y;
      const dot02 = v0x * v2x + v0y * v2y;
      const dot11 = v1x * v1x + v1y * v1y;
      const dot12 = v1x * v2x + v1y * v2y;

      const inv = dot00 * dot11 - dot01 * dot01;
      if (Math.abs(inv) < 1e-12) {
        continue;
      }
      const u = (dot11 * dot02 - dot01 * dot12) / inv;
      const v = (dot00 * dot12 - dot01 * dot02) / inv;
      if (u >= -1e-5 && v >= -1e-5 && u + v <= 1 + 1e-5) {
        const w = 1 - u - v;
        const z = w * t.az + v * t.bz + u * t.cz;
        if (z <= ceilingZ && z > bestZ) {
          bestZ = z;
          bestTri = t;
        }
      }
    }

    if (bestZ === -Infinity || !bestTri) {
      return null;
    }
    const { nx, ny, nz } = computeUpwardUnitNormal(bestTri);
    return {
      z: bestZ,
      nx,
      ny,
      nz,
      walkable: bestTri.nz >= minWalkableNormalZ,
      source: bestTri.source,
    };
  }

  /**
   * Samples the floor Z height at `(x, y)` using `refZ` as the player's current
   * vertical reference so multi-level geometry (e.g. inside Red Base at z≈1.7
   * above terrain at z≈-0.3, or under a base roof) resolves to the right surface.
   */
  sampleFloorZ(
    x: number,
    y: number,
    refZ: number,
    maxStepUp = DEFAULT_MAX_STEP_UP,
  ): number | null {
    const hit = this.sampleFloor(x, y, refZ, maxStepUp);
    return hit ? hit.z : null;
  }

  /**
   * Samples the max ground Z across the center `(x, y)` plus 8 perimeter points
   * at `radius` (default `cyborg_mp.bipd+0x42c` radius `0.2`), adding a small clearance
   * `epsilon` (default `+0.03`) so `0x23` never embeds the biped's foot cylinder
   * beneath a sloped triangle.
   */
  sampleFloorFootprint(
    x: number,
    y: number,
    refZ: number,
    opts: FootprintSampleOptions = {},
  ): FloorSample | null {
    const maxStepUp = opts.maxStepUp ?? DEFAULT_MAX_STEP_UP;
    const radius = opts.radius ?? DEFAULT_BIPED_RADIUS;
    const epsilon = opts.epsilon ?? DEFAULT_GROUND_EPSILON;
    const minWalkableNormalZ = opts.minWalkableNormalZ ?? DEFAULT_MAX_WALKABLE_NORMAL_Z;

    const offsets: Array<[number, number]> = [[0, 0]];
    if (radius > 0) {
      for (let i = 0; i < 8; i++) {
        const angle = (i * Math.PI) / 4;
        offsets.push([Math.cos(angle) * radius, Math.sin(angle) * radius]);
      }
    }

    let best: FloorSample | null = null;
    for (const [ox, oy] of offsets) {
      const hit = this.sampleFloor(x + ox, y + oy, refZ, maxStepUp, minWalkableNormalZ);
      if (hit && (!best || hit.z > best.z)) {
        best = hit;
      }
    }

    if (!best) {
      return null;
    }
    return {
      z: best.z + epsilon,
      nx: best.nx,
      ny: best.ny,
      nz: best.nz,
      walkable: best.walkable,
      source: best.source,
    };
  }

  /**
   * Lower-hemisphere ledge edge support check matching `haloceded.exe`
   * `FUN_00510ff0` + `FUN_004ed420` (`r = DEFAULT_BIPED_RADIUS = 0.2`):
   * computes the exact 3D closest point on nearby walkable floor triangles
   * (`nz >= minWalkableNormalZ`) to the lower hemisphere center `(x, y, refZ + r)`.
   *
   * When the center steps past a floor triangle's edge (`horizDist > 0`),
   * derives the resting contact height `z = triPt.z + sqrt(r^2 - horizDist^2) - r`
   * and true 3D edge normal `n = normalize(sphereCenter - triPt)`.
   * Returns `null` (triggering `airborne = true`) as soon as `horizDist >= r`
   * or `n.z < minWalkableNormalZ` (`cos 45 deg`, i.e., `horizDist > r * sin 45 deg ~= 0.1414`).
   */
  sampleWalkableFloorSupport(
    x: number,
    y: number,
    refZ: number,
    radius = DEFAULT_BIPED_RADIUS,
    maxStepUp = DEFAULT_MAX_STEP_UP,
    minWalkableNormalZ = DEFAULT_MAX_WALKABLE_NORMAL_Z,
  ): FloorSample | null {
    const minZ = refZ - 0.05;
    const maxZ = refZ + maxStepUp;
    const sphereCenterZ = refZ + radius;
    const radiusSq = radius * radius;

    let bestZ = -Infinity;
    let bestTri: FloorTri | null = null;
    let bestNormal: { nx: number; ny: number; nz: number } | null = null;

    const stamp = ++this.floorQueryStamp;
    if (stamp >= 0x7fffffff) {
      this.floorSeenStamps.fill(0);
      this.floorQueryStamp = 1;
    }

    const minCx = Math.floor((x - radius) / WALL_GRID_CELL_SIZE);
    const maxCx = Math.floor((x + radius) / WALL_GRID_CELL_SIZE);
    const minCy = Math.floor((y - radius) / WALL_GRID_CELL_SIZE);
    const maxCy = Math.floor((y + radius) / WALL_GRID_CELL_SIZE);

    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cy = minCy; cy <= maxCy; cy++) {
        const bucket = this.floorGrid.get(packCellKey(cx, cy));
        if (!bucket) {
          continue;
        }
        for (let b = 0; b < bucket.length; b++) {
          const idx = bucket[b];
          if (this.floorSeenStamps[idx] === this.floorQueryStamp) {
            continue;
          }
          this.floorSeenStamps[idx] = this.floorQueryStamp;

          const t = this.triangles[idx];
          if (t.nz < minWalkableNormalZ) {
            continue;
          }
          if (
            x + radius < t.minX ||
            x - radius > t.maxX ||
            y + radius < t.minY ||
            y - radius > t.maxY
          ) {
            continue;
          }

          const n = computeUpwardUnitNormal(t);
          if (n.nz < 1e-4) {
            continue;
          }

          const triMinZ = Math.min(t.az, t.bz, t.cz);
          const triMaxZ = Math.max(t.az, t.bz, t.cz);
          if (triMaxZ < minZ || triMinZ > maxZ) {
            continue;
          }

          const tri3: Tri3Like = {
            minX: t.minX,
            maxX: t.maxX,
            minY: t.minY,
            maxY: t.maxY,
            minZ: triMinZ,
            maxZ: triMaxZ,
            nx: n.nx,
            ny: n.ny,
            nz: n.nz,
            ax: t.ax,
            ay: t.ay,
            az: t.az,
            bx: t.bx,
            by: t.by,
            bz: t.bz,
            cx: t.cx,
            cy: t.cy,
            cz: t.cz,
          };
          const cp = closestPointOnTriangle3D(x, y, sphereCenterZ, tri3);
          if (cp.qz < minZ || cp.qz > maxZ) {
            continue;
          }

          const dx = x - cp.qx;
          const dy = y - cp.qy;
          const horizDistSq = dx * dx + dy * dy;
          if (horizDistSq >= radiusSq) {
            continue;
          }

          let contactZ: number;
          let contactNx: number;
          let contactNy: number;
          let contactNz: number;
          if (horizDistSq < 1e-12) {
            contactZ = cp.qz;
            contactNx = n.nx;
            contactNy = n.ny;
            contactNz = n.nz;
          } else {
            const verticalGap = Math.sqrt(radiusSq - horizDistSq);
            contactNz = verticalGap / radius;
            if (contactNz < minWalkableNormalZ) {
              continue;
            }
            contactNx = dx / radius;
            contactNy = dy / radius;
            contactZ = cp.qz + verticalGap - radius;
          }

          if (contactZ > bestZ) {
            bestZ = contactZ;
            bestTri = t;
            bestNormal = { nx: contactNx, ny: contactNy, nz: contactNz };
          }
        }
      }
    }

    if (!bestTri || !bestNormal) {
      return null;
    }
    return {
      z: bestZ,
      nx: bestNormal.nx,
      ny: bestNormal.ny,
      nz: bestNormal.nz,
      walkable: true,
      source: bestTri.source,
    };
  }

  /**
   * Resolves horizontal wall/steep-face collisions for a vertical cylinder
   * spanning `[nextPos.z + stepUpHeight, nextPos.z + height]` with the given
   * `radius` (default `cyborg_mp.bipd+0x42c` = `0.2`).
   *
   * Performs up to 3 deepest-penetration slide iterations against the 2D XY
   * spatial grid so walking diagonally into a wall slides cleanly and corners
   * stop without tunneling.
   */
  resolveWallCollision(
    prevPos: { x: number; y: number; z: number },
    nextPos: { x: number; y: number; z: number },
    radius = DEFAULT_BIPED_RADIUS,
    height = DEFAULT_STANDING_HEIGHT,
    stepUpHeight = DEFAULT_STEP_UP_HEIGHT,
  ): WallCollisionResult {
    let curX = nextPos.x;
    let curY = nextPos.y;
    const cylMinZ = nextPos.z + stepUpHeight;
    const cylMaxZ = nextPos.z + height;
    const normals: WallNormal[] = [];

    if (this.wallTriangles.length === 0 || cylMaxZ <= cylMinZ || radius <= 0) {
      return { x: curX, y: curY, z: nextPos.z, hit: false, normals };
    }

    const radiusSq = radius * radius;
    const midZ = (cylMinZ + cylMaxZ) * 0.5;
    let hitAny = false;

    for (let iter = 0; iter < WALL_SLIDE_MAX_ITERATIONS; iter++) {
      const stamp = ++this.queryStamp;
      if (stamp >= 0x7fffffff) {
        this.seenStamps.fill(0);
        this.queryStamp = 1;
      }

      const minCx = Math.floor((curX - radius) / WALL_GRID_CELL_SIZE);
      const maxCx = Math.floor((curX + radius) / WALL_GRID_CELL_SIZE);
      const minCy = Math.floor((curY - radius) / WALL_GRID_CELL_SIZE);
      const maxCy = Math.floor((curY + radius) / WALL_GRID_CELL_SIZE);

      let bestPen = 0;
      let bestNx = 0;
      let bestNy = 0;

      for (let cx = minCx; cx <= maxCx; cx++) {
        for (let cy = minCy; cy <= maxCy; cy++) {
          const bucket = this.wallGrid.get(packCellKey(cx, cy));
          if (!bucket) {
            continue;
          }
          for (let b = 0; b < bucket.length; b++) {
            const idx = bucket[b];
            if (this.seenStamps[idx] === this.queryStamp) {
              continue;
            }
            this.seenStamps[idx] = this.queryStamp;

            const t = this.wallTriangles[idx];
            if (
              curX + radius < t.minX ||
              curX - radius > t.maxX ||
              curY + radius < t.minY ||
              curY - radius > t.maxY ||
              cylMaxZ <= t.minZ ||
              cylMinZ >= t.maxZ
            ) {
              continue;
            }

            const polyLen = clipTriToZSlab(t, cylMinZ, cylMaxZ, this.polyOut, this.polyScratch);
            if (polyLen === 0) {
              continue;
            }

            const closest = closestPointOnPolyXY(this.polyOut, polyLen, curX, curY);
            if (closest.distSq >= radiusSq) {
              continue;
            }

            const d = Math.sqrt(closest.distSq);
            const prevDist =
              (prevPos.x - t.ax) * t.nx + (prevPos.y - t.ay) * t.ny + (midZ - t.az) * t.nz;
            const curDist =
              (curX - t.ax) * t.nx + (curY - t.ay) * t.ny + (midZ - t.az) * t.nz;

            let pushNx = t.hnx;
            let pushNy = t.hny;
            let pen: number;

            if (prevDist >= -1e-4 && curDist < 0) {
              // Crossed from front side of the wall plane to the back: push fully out.
              pen = radius + d;
            } else if (prevDist < -1e-4 && curDist > 0) {
              // Crossed from back side of the wall plane to the front: push back along flipped normal.
              pushNx = -t.hnx;
              pushNy = -t.hny;
              pen = radius + d;
            } else if (d > 1e-6) {
              const dx = (curX - closest.qx) / d;
              const dy = (curY - closest.qy) / d;
              const align = dx * t.hnx + dy * t.hny;
              if (align > 0.999) {
                pushNx = t.hnx;
                pushNy = t.hny;
              } else if (align < -0.999) {
                pushNx = -t.hnx;
                pushNy = -t.hny;
              } else {
                pushNx = dx;
                pushNy = dy;
              }
              pen = radius - d;
            } else {
              // Center lies directly on the surface projection.
              if (prevDist < -1e-4) {
                pushNx = -t.hnx;
                pushNy = -t.hny;
              }
              pen = radius;
            }

            if (pen > bestPen) {
              bestPen = pen;
              bestNx = pushNx;
              bestNy = pushNy;
            }
          }
        }
      }

      if (bestPen <= 1e-6) {
        break;
      }

      hitAny = true;
      curX += bestNx * bestPen;
      curY += bestNy * bestPen;
      normals.push({ nx: bestNx, ny: bestNy });
    }

    return { x: curX, y: curY, z: nextPos.z, hit: hitAny, normals };
  }

  /**
   * Resolves upward ceiling/underside collisions using the biped pill's top
   * hemisphere (`center = (x, y, z + height - radius)`, `radius = 0.2`)
   * against indexed ceiling/underside triangles (`nz < 0`).
   *
   * Performs up to 3 deepest-penetration iterations, pushing `(x, y, z)` out
   * along each contact triangle's full 3D normal `(nx, ny, nz)` (matching
   * `haloce.exe` `FUN_00562490` / `FUN_0050a8c0` / `FUN_0050a0c0`).
   */
  resolveCeilingCollision(
    prevPos: { x: number; y: number; z: number },
    nextPos: { x: number; y: number; z: number },
    radius = DEFAULT_BIPED_RADIUS,
    height = DEFAULT_STANDING_HEIGHT,
  ): CeilingCollisionResult {
    let curX = nextPos.x;
    let curY = nextPos.y;
    let curZ = nextPos.z;
    const normals: CeilingNormal[] = [];

    if (this.ceilingTriangles.length === 0 || nextPos.z <= prevPos.z || radius <= 0) {
      return {
        x: curX,
        y: curY,
        z: curZ,
        hit: false,
        ceilingZ: Infinity,
        nx: 0,
        ny: 0,
        nz: -1,
        normals,
      };
    }

    const headOffset = Math.max(0, height - radius);
    const prevSx = prevPos.x;
    const prevSy = prevPos.y;
    const prevSz = prevPos.z + headOffset;
    const radiusSq = radius * radius;

    let hitAny = false;
    let primaryCeilingZ = Infinity;
    let primaryNx = 0;
    let primaryNy = 0;
    let primaryNz = -1;

    for (let iter = 0; iter < CEILING_SLIDE_MAX_ITERATIONS; iter++) {
      const sx = curX;
      const sy = curY;
      const sz = curZ + headOffset;

      const stamp = ++this.ceilQueryStamp;
      if (stamp >= 0x7fffffff) {
        this.ceilSeenStamps.fill(0);
        this.ceilQueryStamp = 1;
      }

      const minCx = Math.floor((sx - radius) / WALL_GRID_CELL_SIZE);
      const maxCx = Math.floor((sx + radius) / WALL_GRID_CELL_SIZE);
      const minCy = Math.floor((sy - radius) / WALL_GRID_CELL_SIZE);
      const maxCy = Math.floor((sy + radius) / WALL_GRID_CELL_SIZE);

      let bestPen = 0;
      let bestNx = 0;
      let bestNy = 0;
      let bestNz = -1;
      let bestQz = Infinity;

      for (let cx = minCx; cx <= maxCx; cx++) {
        for (let cy = minCy; cy <= maxCy; cy++) {
          const bucket = this.ceilingGrid.get(packCellKey(cx, cy));
          if (!bucket) {
            continue;
          }
          for (let b = 0; b < bucket.length; b++) {
            const idx = bucket[b];
            if (this.ceilSeenStamps[idx] === this.ceilQueryStamp) {
              continue;
            }
            this.ceilSeenStamps[idx] = this.ceilQueryStamp;

            const t = this.ceilingTriangles[idx];
            if (
              sx + radius < t.minX ||
              sx - radius > t.maxX ||
              sy + radius < t.minY ||
              sy - radius > t.maxY ||
              sz + radius < t.minZ ||
              sz - radius > t.maxZ
            ) {
              continue;
            }

            const closest = closestPointOnTriangle3D(sx, sy, sz, t);
            const prevSigned =
              (prevSx - t.ax) * t.nx + (prevSy - t.ay) * t.ny + (prevSz - t.az) * t.nz;
            const curSigned = (sx - t.ax) * t.nx + (sy - t.ay) * t.ny + (sz - t.az) * t.nz;

            if (closest.distSq >= radiusSq) {
              continue;
            }

            const dist = Math.sqrt(closest.distSq);
            let pen: number;
            if (prevSigned >= -1e-4 && curSigned < 0) {
              // Crossed from underside (front) of the ceiling plane to the back side.
              pen = radius - curSigned;
            } else {
              pen = radius - dist;
            }

            if (pen > bestPen) {
              bestPen = pen;
              bestNx = t.nx;
              bestNy = t.ny;
              bestNz = t.nz;
              bestQz = closest.qz;
            }
          }
        }
      }

      if (bestPen <= 1e-6) {
        break;
      }

      if (!hitAny) {
        primaryCeilingZ = bestQz;
        primaryNx = bestNx;
        primaryNy = bestNy;
        primaryNz = bestNz;
      }
      hitAny = true;
      curX += bestNx * bestPen;
      curY += bestNy * bestPen;
      curZ += bestNz * bestPen;
      normals.push({
        nx: bestNx,
        ny: bestNy,
        nz: bestNz,
      });
    }

    if (!hitAny) {
      return {
        x: curX,
        y: curY,
        z: curZ,
        hit: false,
        ceilingZ: Infinity,
        nx: 0,
        ny: 0,
        nz: -1,
        normals,
      };
    }

    return {
      x: curX,
      y: curY,
      z: curZ,
      hit: true,
      ceilingZ: primaryCeilingZ,
      nx: primaryNx,
      ny: primaryNy,
      nz: primaryNz,
      normals,
    };
  }

  /**
   * Computes exact closest point between a vertical pill axis segment
   * `(sx, sy, z0..z1)` and triangle `t`. Returns the triangle point `q`,
   * the corresponding segment Z `segZ`, and squared 3D distance `distSq`.
   */
  private closestPointVerticalSegmentToTri(
    sx: number,
    sy: number,
    z0: number,
    z1: number,
    t: Tri3Like,
  ): { qx: number; qy: number; qz: number; segZ: number; distSq: number; isInterior: boolean } {
    // 1. Lower sphere center (z0)
    const c0 = closestPointOnTriangle3D(sx, sy, z0, t);
    let bestQx = c0.qx;
    let bestQy = c0.qy;
    let bestQz = c0.qz;
    let bestSegZ = z0;
    let bestDistSq = c0.distSq;
    let bestIsInterior = c0.isInterior;

    if (z1 <= z0) {
      return {
        qx: bestQx,
        qy: bestQy,
        qz: bestQz,
        segZ: bestSegZ,
        distSq: bestDistSq,
        isInterior: bestIsInterior,
      };
    }

    // 2. Upper sphere center (z1)
    const c1 = closestPointOnTriangle3D(sx, sy, z1, t);
    if (c1.distSq < bestDistSq) {
      bestQx = c1.qx;
      bestQy = c1.qy;
      bestQz = c1.qz;
      bestSegZ = z1;
      bestDistSq = c1.distSq;
      bestIsInterior = c1.isInterior;
    }

    // 3. Cylinder band: any triangle point with z0 <= qz <= z1 has zero vertical distance,
    // so the exact closest point in the band is the 2D XY closest point on the Z-slab polygon.
    const polyLen = clipTriToZSlab(
      t as WallTri,
      z0,
      z1,
      this.polyOut,
      this.polyScratch,
    );
    if (polyLen > 0) {
      const cp = closestPointOnPolyXY(this.polyOut, polyLen, sx, sy);
      if (cp.distSq < bestDistSq) {
        bestDistSq = cp.distSq;
        bestQx = cp.qx;
        bestQy = cp.qy;
        // Reconstruct Z of the closest point on the triangle plane when inside, or clamp.
        if (Math.abs(t.nz) > 1e-6) {
          const pz = t.az - ((cp.qx - t.ax) * t.nx + (cp.qy - t.ay) * t.ny) / t.nz;
          bestQz = Math.max(z0, Math.min(z1, pz));
        } else {
          bestQz = (z0 + z1) * 0.5;
        }
        bestSegZ = bestQz;
        bestIsInterior = cp.distSq <= 1e-12;
      }
    }

    return {
      qx: bestQx,
      qy: bestQy,
      qz: bestQz,
      segZ: bestSegZ,
      distSq: bestDistSq,
      isInterior: bestIsInterior,
    };
  }

  /**
   * Unified 3D swept capsule collision solver matching `haloceded.exe`
   * `FUN_0050c300` / `FUN_004ed6d0` / `FUN_004f08f0` + `FUN_004f00f0`.
   *
   * Represents the biped strictly as the 3D capsule segment
   * `A = (x, y, z + r)` to `B = (x, y, z + pillHeight - r)` with radius `r`
   * (lower sphere at `z + 0.2`, upper sphere at `z + 0.5` standing / `z + 0.3`
   * crouched) and tests `ceilingGrid` (`nz < 0`), `wallGrid` (`nz >= 0`,
   * `nz < cos 45 deg`), and walkable `floorGrid` (`nz >= cos 45 deg`) in the
   * same deepest-penetration iteration loop.
   *
   * Uses the true 3D triangle face normal for interior hits and front-to-back
   * plane crossings, and `normalize(segPt - triPt)` for edge/vertex hits.
   * Back-facing contacts where `dot(segPt - triPt, triNormal) < 0` are ignored
   * (except genuine front-to-back plane crossings from `prevPos`).
   */
  resolvePillCollision(
    prevPos: { x: number; y: number; z: number },
    sweepDisp: { x: number; y: number; z: number },
    radius = DEFAULT_BIPED_RADIUS,
    pillHeight = DEFAULT_STANDING_HEIGHT,
    stepUpHeight = DEFAULT_STEP_UP_HEIGHT,
    includeWalkableFloors = stepUpHeight <= 0,
  ): PillCollisionResult {
    const normals: CeilingNormal[] = [];
    const hits: PillHit[] = [];

    if (
      (this.wallTriangles.length === 0 &&
        this.ceilingTriangles.length === 0 &&
        this.triangles.length === 0) ||
      radius <= 0
    ) {
      return {
        x: prevPos.x + sweepDisp.x,
        y: prevPos.y + sweepDisp.y,
        z: prevPos.z + sweepDisp.z,
        outVx: sweepDisp.x,
        outVy: sweepDisp.y,
        outVz: sweepDisp.z,
        hit: false,
        hitCeiling: false,
        ceilingZ: Infinity,
        normals,
        hits,
        activePlaneCount: 0,
      };
    }

    const radiusSq = radius * radius;
    const footOffset = radius;
    const headOffset = Math.max(radius, pillHeight - radius);
    let hitAny = false;
    let hitCeiling = false;
    let primaryCeilingZ = Infinity;

    const dispLen = Math.hypot(sweepDisp.x, sweepDisp.y, sweepDisp.z);
    const subSteps =
      dispLen > PILL_MAX_SUBSTEP_DIST
        ? Math.min(PILL_MAX_SUBSTEPS, Math.ceil(dispLen / PILL_MAX_SUBSTEP_DIST))
        : 1;

    let stepStartX = prevPos.x;
    let stepStartY = prevPos.y;
    let stepStartZ = prevPos.z;
    let curX = prevPos.x;
    let curY = prevPos.y;
    let curZ = prevPos.z;
    let activeVx = sweepDisp.x;
    let activeVy = sweepDisp.y;
    let activeVz = sweepDisp.z;

    for (let step = 0; step < subSteps; step++) {
      const invSub = 1 / subSteps;
      curX = stepStartX + activeVx * invSub;
      curY = stepStartY + activeVy * invSub;
      curZ = stepStartZ + activeVz * invSub;
      let stepHit = false;
      let stepHitInteriorOrWall = false;

      for (let iter = 0; iter < PILL_SLIDE_MAX_ITERATIONS; iter++) {
        const stamp = ++this.queryStamp;
        if (stamp >= 0x7fffffff) {
          this.seenStamps.fill(0);
          this.queryStamp = 1;
        }
        const cStamp = ++this.ceilQueryStamp;
        if (cStamp >= 0x7fffffff) {
          this.ceilSeenStamps.fill(0);
          this.ceilQueryStamp = 1;
        }
        const fStamp = ++this.floorQueryStamp;
        if (fStamp >= 0x7fffffff) {
          this.floorSeenStamps.fill(0);
          this.floorQueryStamp = 1;
        }

        const z0 = curZ + footOffset;
        const z1 = curZ + headOffset;

        const minCx = Math.floor((curX - radius) / WALL_GRID_CELL_SIZE);
        const maxCx = Math.floor((curX + radius) / WALL_GRID_CELL_SIZE);
        const minCy = Math.floor((curY - radius) / WALL_GRID_CELL_SIZE);
        const maxCy = Math.floor((curY + radius) / WALL_GRID_CELL_SIZE);

        let bestPen = 0;
        let bestNx = 0;
        let bestNy = 0;
        let bestNz = 0;
        let bestIsCeiling = false;
        let bestQz = Infinity;
        let bestSource: string | undefined;
        let bestIsInterior = false;
        let bestSurfaceFlags = 0;

        const testCapsuleTri = (
          t: Tri3Like & { source?: string; surfaceFlags?: number },
          isCeiling: boolean,
        ) => {
          if (
            curX + radius < t.minX ||
            curX - radius > t.maxX ||
            curY + radius < t.minY ||
            curY - radius > t.maxY ||
            z1 + radius < t.minZ ||
            z0 - radius > t.maxZ
          ) {
            return;
          }

          const cp = this.closestPointVerticalSegmentToTri(curX, curY, z0, z1, t);
          if (cp.distSq >= radiusSq) {
            return;
          }

          const segOff = cp.segZ - curZ;
          const prevSegZ = stepStartZ + segOff;
          const prevSigned =
            (stepStartX - t.ax) * t.nx + (stepStartY - t.ay) * t.ny + (prevSegZ - t.az) * t.nz;
          const curSigned =
            (curX - t.ax) * t.nx + (curY - t.ay) * t.ny + (cp.segZ - t.az) * t.nz;
          const segToTriDot =
            (curX - cp.qx) * t.nx + (curY - cp.qy) * t.ny + (cp.segZ - cp.qz) * t.nz;

          const isFrontToBackCrossing = prevSigned >= -1e-4 && curSigned < 0;
          // Ignore back-facing contacts (internal/far-side faces of a thin branch or rock)
          // except genuine front-to-back plane crossings from stepStart.
          if (!isFrontToBackCrossing && segToTriDot < 0) {
            return;
          }

          const dist = Math.sqrt(cp.distSq);
          const pen = isFrontToBackCrossing ? radius - curSigned : radius - dist;

          if (pen > bestPen) {
            let pushNx = t.nx;
            let pushNy = t.ny;
            let pushNz = t.nz;
            // Matching FUN_004ed6d0: use true 3D triangle face normal for interior hits
            // (and front-to-back crossings); for edge/vertex contacts, push along
            // normalize(segPt - triPt).
            if (!isFrontToBackCrossing && !cp.isInterior && dist > 1e-6) {
              pushNx = (curX - cp.qx) / dist;
              pushNy = (curY - cp.qy) / dist;
              pushNz = (cp.segZ - cp.qz) / dist;
            }
            bestPen = pen;
            bestNx = pushNx;
            bestNy = pushNy;
            bestNz = pushNz;
            bestIsCeiling = isCeiling;
            bestQz = isCeiling ? cp.qz : Infinity;
            bestSource = t.source;
            bestIsInterior = isFrontToBackCrossing ? true : cp.isInterior;
            bestSurfaceFlags = t.surfaceFlags ?? 0;
          }
        };

        // 1. Query ceiling/underside triangles (nz < 0).
        if (this.ceilingTriangles.length > 0) {
          for (let cx = minCx; cx <= maxCx; cx++) {
            for (let cy = minCy; cy <= maxCy; cy++) {
              const bucket = this.ceilingGrid.get(packCellKey(cx, cy));
              if (!bucket) {
                continue;
              }
              for (let b = 0; b < bucket.length; b++) {
                const idx = bucket[b];
                if (this.ceilSeenStamps[idx] === this.ceilQueryStamp) {
                  continue;
                }
                this.ceilSeenStamps[idx] = this.ceilQueryStamp;
                testCapsuleTri(this.ceilingTriangles[idx], true);
              }
            }
          }
        }

        // 2. Query wall / non-walkable triangles (nz >= 0, nz < cos 45 deg) using the exact
        //    same 3D capsule segment test (nz < 0 triangles are already in ceilingGrid above).
        if (this.wallTriangles.length > 0) {
          for (let cx = minCx; cx <= maxCx; cx++) {
            for (let cy = minCy; cy <= maxCy; cy++) {
              const bucket = this.wallGrid.get(packCellKey(cx, cy));
              if (!bucket) {
                continue;
              }
              for (let b = 0; b < bucket.length; b++) {
                const idx = bucket[b];
                if (this.seenStamps[idx] === this.queryStamp) {
                  continue;
                }
                this.seenStamps[idx] = this.queryStamp;

                const t = this.wallTriangles[idx];
                if (t.nz < -1e-4) {
                  // Handled in full 3D by ceilingGrid above.
                  continue;
                }
                if (
                  stepUpHeight > 0 &&
                  !t.source?.startsWith("scen:") &&
                  t.maxZ <= prevPos.z + stepUpHeight
                ) {
                  // Allow grounded bipeds to step cleanly over low sbsp step risers
                  // below stepUpHeight; sampleFloor() snaps z onto the step top.
                  // Never skip scenery obstacles (e.g. low rocks like boulder_crouch).
                  continue;
                }
                testCapsuleTri(t, false);
              }
            }
          }
        }

        // 3. Query walkable floor triangles (nz >= cos 45 deg) using the exact same
        //    3D capsule segment test so grounded downhill sweeps and descending
        //    edges/ledges/stairs resolve cleanly onto the walkable surface.
        if (includeWalkableFloors && this.triangles.length > 0) {
          for (let cx = minCx; cx <= maxCx; cx++) {
            for (let cy = minCy; cy <= maxCy; cy++) {
              const bucket = this.floorGrid.get(packCellKey(cx, cy));
              if (!bucket) {
                continue;
              }
              for (let b = 0; b < bucket.length; b++) {
                const idx = bucket[b];
                if (this.floorSeenStamps[idx] === this.floorQueryStamp) {
                  continue;
                }
                this.floorSeenStamps[idx] = this.floorQueryStamp;

                const t = this.triangles[idx];
                if (t.nz < DEFAULT_MAX_WALKABLE_NORMAL_Z) {
                  continue;
                }
                if (
                  curX + radius < t.minX ||
                  curX - radius > t.maxX ||
                  curY + radius < t.minY ||
                  curY - radius > t.maxY
                ) {
                  continue;
                }
                const triMinZ = Math.min(t.az, t.bz, t.cz) - 1e-4;
                const triMaxZ = Math.max(t.az, t.bz, t.cz) + 1e-4;
                if (z1 + radius < triMinZ || z0 - radius > triMaxZ) {
                  continue;
                }
                const n = computeUpwardUnitNormal(t);
                const tri3: Tri3Like & { source?: string; surfaceFlags?: number } = {
                  minX: t.minX,
                  maxX: t.maxX,
                  minY: t.minY,
                  maxY: t.maxY,
                  minZ: triMinZ,
                  maxZ: triMaxZ,
                  nx: n.nx,
                  ny: n.ny,
                  nz: n.nz,
                  ax: t.ax,
                  ay: t.ay,
                  az: t.az,
                  bx: t.bx,
                  by: t.by,
                  bz: t.bz,
                  cx: t.cx,
                  cy: t.cy,
                  cz: t.cz,
                  source: t.source,
                  surfaceFlags: t.surfaceFlags,
                };
                testCapsuleTri(tri3, false);
              }
            }
          }
        }

        if (bestPen <= 1e-6) {
          break;
        }

        hitAny = true;
        stepHit = true;
        if (bestIsInterior || bestNz < DEFAULT_MAX_WALKABLE_NORMAL_Z) {
          stepHitInteriorOrWall = true;
        }
        if (bestIsCeiling && !hitCeiling) {
          hitCeiling = true;
          primaryCeilingZ = bestQz;
        }
        curX += bestNx * bestPen;
        curY += bestNy * bestPen;
        curZ += bestNz * bestPen;
        let isDupNormal = false;
        for (let hIdx = 0; hIdx < hits.length; hIdx++) {
          const ex = hits[hIdx];
          if (ex.nx * bestNx + ex.ny * bestNy + ex.nz * bestNz > 0.999) {
            isDupNormal = true;
            break;
          }
        }
        if (!isDupNormal) {
          normals.push({ nx: bestNx, ny: bestNy, nz: bestNz });
          hits.push({
            nx: bestNx,
            ny: bestNy,
            nz: bestNz,
            source: bestSource,
            isInterior: bestIsInterior,
            surfaceFlags: bestSurfaceFlags,
          });
        }
      }

      stepStartX = curX;
      stepStartY = curY;
      stepStartZ = curZ;

      if (stepHit && stepHitInteriorOrWall && step + 1 < subSteps) {
        const clippedStep = clipVelocityAgainstPlanes(sweepDisp, normals);
        activeVx = clippedStep.vx;
        activeVy = clippedStep.vy;
        activeVz = clippedStep.vz;
        if (clippedStep.activePlaneCount === 3) {
          break;
        }
      }
    }

    if (!hitAny) {
      return {
        x: prevPos.x + sweepDisp.x,
        y: prevPos.y + sweepDisp.y,
        z: prevPos.z + sweepDisp.z,
        outVx: sweepDisp.x,
        outVy: sweepDisp.y,
        outVz: sweepDisp.z,
        hit: false,
        hitCeiling: false,
        ceilingZ: Infinity,
        normals,
        hits,
        activePlaneCount: 0,
      };
    }

    // Synthetic extra contact when active plane count >= 2 (FUN_004f00f0)
    if (normals.length >= 2 && hits.length < MAX_SLIDE_ITERATIONS) {
      hits.push({
        nx: 0,
        ny: 0,
        nz: 1,
        source: "synthetic_up",
        isInterior: false,
        surfaceFlags: 0,
      });
    }

    const clipped = clipVelocityAgainstPlanes(sweepDisp, normals);
    return {
      x: curX,
      y: curY,
      z: curZ,
      outVx: clipped.vx,
      outVy: clipped.vy,
      outVz: clipped.vz,
      hit: true,
      hitCeiling,
      ceilingZ: primaryCeilingZ,
      normals,
      hits,
      activePlaneCount: clipped.activePlaneCount,
    };
  }

  /**
   * Analytical swept capsule TOI + 16-iteration 3D contact-plane slide solver
   * matching `haloceded.exe` `FUN_004ee4f0` + `FUN_004f00f0`.
   *
   * Separates position displacement (`remDisp *= (1 - t)` per bounce) from
   * output velocity (projected from the original full-tick `sweepDisp` against
   * the final active plane set at exit).
   */
  resolvePillCollisionSwept(
    prevPos: Vec3,
    sweepDisp: Vec3,
    radius = DEFAULT_BIPED_RADIUS,
    pillHeight = DEFAULT_STANDING_HEIGHT,
    includeWalkableFloors = true,
    dynamicCapsules?: readonly DynamicCapsuleObstacle[],
    prevGroundNormal?: CeilingNormal,
  ): PillCollisionResult {
    const MAX_PRIMS_PER_TYPE = 256; // FUN_004ee4f0 per-type primitive buffer cap
    const LEDGE_DOT_THRESHOLD = Math.fround(0.053333335); // 0x3d5a740e = 1.6 / 30
    const LEDGE_VEL_NUDGE = Math.fround(-0.033333335); // 0xbd088889 = -1.0 / 30
    const normals: CeilingNormal[] = [];
    const hits: PillHit[] = [];

    if (
      (this.wallTriangles.length === 0 &&
        this.ceilingTriangles.length === 0 &&
        this.triangles.length === 0 &&
        (!dynamicCapsules || dynamicCapsules.length === 0)) ||
      radius <= 0
    ) {
      return {
        x: prevPos.x + sweepDisp.x,
        y: prevPos.y + sweepDisp.y,
        z: prevPos.z + sweepDisp.z,
        outVx: sweepDisp.x,
        outVy: sweepDisp.y,
        outVz: sweepDisp.z,
        hit: false,
        hitCeiling: false,
        ceilingZ: Infinity,
        normals,
        hits,
        activePlaneCount: 0,
      };
    }

    const footOffset = radius;
    const headOffset = Math.max(radius, pillHeight - radius);
    const hasUpperSphere = headOffset > footOffset + 1e-6;

    let posX = prevPos.x;
    let posY = prevPos.y;
    let posZ = prevPos.z;
    let remX = sweepDisp.x;
    let remY = sweepDisp.y;
    let remZ = sweepDisp.z;

    let hitAny = false;
    let hitCeiling = false;
    let primaryCeilingZ = Infinity;

    const testSphereAgainstTri = (
      sPos: Vec3,
      disp: Vec3,
      segOff: number,
      t: Tri3Like,
    ): { hit: SweptToiHit; isInterior: boolean } | null => {
      const va: Vec3 = { x: t.ax, y: t.ay, z: t.az };
      const vb: Vec3 = { x: t.bx, y: t.by, z: t.bz };
      const vc: Vec3 = { x: t.cx, y: t.cy, z: t.cz };
      const norm = { nx: t.nx, ny: t.ny, nz: t.nz };

      let best: SweptToiHit | null = null;
      let bestInterior = false;

      const isBetterToiHit = (
        cand: SweptToiHit,
        cur: SweptToiHit,
      ): boolean => {
        if (cand.t < cur.t - 1e-5) return true;
        if (Math.abs(cand.t - cur.t) <= 1e-5 && cand.t < 1e-4) {
          const candWalkable = cand.nz >= DEFAULT_MAX_WALKABLE_NORMAL_Z;
          const curWalkable = cur.nz >= DEFAULT_MAX_WALKABLE_NORMAL_Z;
          if (candWalkable !== curWalkable) return candWalkable;
        }
        return false;
      };

      const consider = (cand: SweptToiHit | null, isInterior: boolean) => {
        if (!cand) return;
        const dot = cand.nx * disp.x + cand.ny * disp.y + cand.nz * disp.z;
        if (dot >= NORMAL_OPPOSE_DOT_EPS) return;
        if (!best || isBetterToiHit(cand, best)) {
          best = cand;
          bestInterior = isInterior;
        }
      };

      consider(testSweptSphereTri(sPos, disp, va, vb, vc, norm, radius), true);
      consider(testSweptSphereEdge(sPos, disp, va, vb, radius), false);
      consider(testSweptSphereEdge(sPos, disp, vb, vc, radius), false);
      consider(testSweptSphereEdge(sPos, disp, vc, va, radius), false);
      consider(testSweptSphereVertex(sPos, disp, va, radius), false);
      consider(testSweptSphereVertex(sPos, disp, vb, radius), false);
      consider(testSweptSphereVertex(sPos, disp, vc, radius), false);

      if (!best) return null;
      const bHit: SweptToiHit = best;
      return {
        hit: {
          t: bHit.t,
          nx: bHit.nx,
          ny: bHit.ny,
          nz: bHit.nz,
          // Express planeD in capsule base pos frame: dot(pos, n) = dot(sPos, n) - n.z * segOff
          planeD: bHit.planeD - bHit.nz * segOff,
        },
        isInterior: bestInterior,
      };
    };

    for (let iter = 0; iter < MAX_SLIDE_ITERATIONS; iter++) {
      if (
        Math.abs(remX) < SLIDE_EARLY_OUT_EPS &&
        Math.abs(remY) < SLIDE_EARLY_OUT_EPS &&
        Math.abs(remZ) < SLIDE_EARLY_OUT_EPS
      ) {
        break;
      }

      const disp: Vec3 = { x: remX, y: remY, z: remZ };
      const lowerStart: Vec3 = { x: posX, y: posY, z: posZ + footOffset };
      const upperStart: Vec3 = { x: posX, y: posY, z: posZ + headOffset };

      // Broadphase sphere padding: 0.0625 (1/16, FUN_004efd80)
      const pad = radius + BROADPHASE_PADDING;
      const minX = Math.min(posX, posX + remX) - pad;
      const maxX = Math.max(posX, posX + remX) + pad;
      const minY = Math.min(posY, posY + remY) - pad;
      const maxY = Math.max(posY, posY + remY) + pad;
      const minZ = Math.min(posZ + footOffset, posZ + footOffset + remZ) - pad;
      const maxZ = Math.max(posZ + headOffset, posZ + headOffset + remZ) + pad;

      const minCx = Math.floor(minX / WALL_GRID_CELL_SIZE);
      const maxCx = Math.floor(maxX / WALL_GRID_CELL_SIZE);
      const minCy = Math.floor(minY / WALL_GRID_CELL_SIZE);
      const maxCy = Math.floor(maxY / WALL_GRID_CELL_SIZE);

      let bestHit: SweptToiHit | null = null;
      let bestIsCeiling = false;
      let bestSource: string | undefined;
      let bestIsInterior = false;
      let bestSurfaceFlags = 0;

      const isBetterCapsuleHit = (
        cand: SweptToiHit,
        cur: SweptToiHit,
      ): boolean => {
        if (cand.t < cur.t - 1e-5) return true;
        if (Math.abs(cand.t - cur.t) <= 1e-5 && cand.t < 1e-4) {
          const candWalkable = cand.nz >= DEFAULT_MAX_WALKABLE_NORMAL_Z;
          const curWalkable = cur.nz >= DEFAULT_MAX_WALKABLE_NORMAL_Z;
          if (candWalkable !== curWalkable) return candWalkable;
        }
        return false;
      };

      const testCapsuleTri = (
        t: Tri3Like & { source?: string; surfaceFlags?: number },
        isCeiling: boolean,
      ) => {
        if (
          maxX < t.minX ||
          minX > t.maxX ||
          maxY < t.minY ||
          minY > t.maxY ||
          maxZ < t.minZ ||
          minZ > t.maxZ
        ) {
          return;
        }

        const resLo = testSphereAgainstTri(lowerStart, disp, footOffset, t);
        if (resLo && (!bestHit || isBetterCapsuleHit(resLo.hit, bestHit))) {
          bestHit = resLo.hit;
          bestIsCeiling = isCeiling;
          bestSource = t.source;
          bestIsInterior = resLo.isInterior;
          bestSurfaceFlags = t.surfaceFlags ?? 0;
        }

        if (hasUpperSphere) {
          const resHi = testSphereAgainstTri(upperStart, disp, headOffset, t);
          if (resHi && (!bestHit || isBetterCapsuleHit(resHi.hit, bestHit))) {
            bestHit = resHi.hit;
            bestIsCeiling = isCeiling;
            bestSource = t.source;
            bestIsInterior = resHi.isInterior;
            bestSurfaceFlags = t.surfaceFlags ?? 0;
          }

          // Vertical cylinder segment [lowerStart, upperStart] midpoint vs triangle (S-06)
          const midOff = (footOffset + headOffset) * 0.5;
          const midStart: Vec3 = { x: posX, y: posY, z: posZ + midOff };
          const resMid = testSphereAgainstTri(midStart, disp, midOff, t);
          if (resMid && (!bestHit || isBetterCapsuleHit(resMid.hit, bestHit))) {
            bestHit = resMid.hit;
            bestIsCeiling = isCeiling;
            bestSource = t.source;
            bestIsInterior = resMid.isInterior;
            bestSurfaceFlags = t.surfaceFlags ?? 0;
          }
        }
      };

      const stamp = ++this.queryStamp;
      if (stamp >= 0x7fffffff) {
        this.seenStamps.fill(0);
        this.queryStamp = 1;
      }
      const cStamp = ++this.ceilQueryStamp;
      if (cStamp >= 0x7fffffff) {
        this.ceilSeenStamps.fill(0);
        this.ceilQueryStamp = 1;
      }
      const fStamp = ++this.floorQueryStamp;
      if (fStamp >= 0x7fffffff) {
        this.floorSeenStamps.fill(0);
        this.floorQueryStamp = 1;
      }

      // 1. Ceiling/underside grid (capped at 256 primitives matching FUN_004ee4f0)
      if (this.ceilingTriangles.length > 0) {
        let ceilTested = 0;
        outerCeil: for (let cx = minCx; cx <= maxCx; cx++) {
          for (let cy = minCy; cy <= maxCy; cy++) {
            const bucket = this.ceilingGrid.get(packCellKey(cx, cy));
            if (!bucket) continue;
            for (let b = 0; b < bucket.length; b++) {
              if (ceilTested >= MAX_PRIMS_PER_TYPE) break outerCeil;
              const idx = bucket[b];
              if (this.ceilSeenStamps[idx] === this.ceilQueryStamp) continue;
              this.ceilSeenStamps[idx] = this.ceilQueryStamp;
              ceilTested++;
              testCapsuleTri(this.ceilingTriangles[idx], true);
            }
          }
        }
      }

      // 2. Wall grid (capped at 256 primitives matching FUN_004ee4f0)
      if (this.wallTriangles.length > 0) {
        let wallTested = 0;
        outerWall: for (let cx = minCx; cx <= maxCx; cx++) {
          for (let cy = minCy; cy <= maxCy; cy++) {
            const bucket = this.wallGrid.get(packCellKey(cx, cy));
            if (!bucket) continue;
            for (let b = 0; b < bucket.length; b++) {
              if (wallTested >= MAX_PRIMS_PER_TYPE) break outerWall;
              const idx = bucket[b];
              if (this.seenStamps[idx] === this.queryStamp) continue;
              this.seenStamps[idx] = this.queryStamp;
              const t = this.wallTriangles[idx];
              if (t.nz < -1e-4) continue;
              wallTested++;
              testCapsuleTri(t, false);
            }
          }
        }
      }

      // 3. Floor grid (capped at 256 primitives matching FUN_004ee4f0)
      if (includeWalkableFloors && this.triangles.length > 0) {
        let floorTested = 0;
        outerFloor: for (let cx = minCx; cx <= maxCx; cx++) {
          for (let cy = minCy; cy <= maxCy; cy++) {
            const bucket = this.floorGrid.get(packCellKey(cx, cy));
            if (!bucket) continue;
            for (let b = 0; b < bucket.length; b++) {
              if (floorTested >= MAX_PRIMS_PER_TYPE) break outerFloor;
              const idx = bucket[b];
              if (this.floorSeenStamps[idx] === this.floorQueryStamp) continue;
              this.floorSeenStamps[idx] = this.floorQueryStamp;
              const t = this.triangles[idx];
              if (t.nz < DEFAULT_MAX_WALKABLE_NORMAL_Z) continue;
              const triMinZ = Math.min(t.az, t.bz, t.cz) - 1e-4;
              const triMaxZ = Math.max(t.az, t.bz, t.cz) + 1e-4;
              if (maxZ < triMinZ || minZ > triMaxZ) continue;
              const n = computeUpwardUnitNormal(t);
              floorTested++;
              testCapsuleTri(
                {
                  minX: t.minX,
                  maxX: t.maxX,
                  minY: t.minY,
                  maxY: t.maxY,
                  minZ: triMinZ,
                  maxZ: triMaxZ,
                  nx: n.nx,
                  ny: n.ny,
                  nz: n.nz,
                  ax: t.ax,
                  ay: t.ay,
                  az: t.az,
                  bx: t.bx,
                  by: t.by,
                  bz: t.bz,
                  cx: t.cx,
                  cy: t.cy,
                  cz: t.cz,
                  source: t.source,
                  surfaceFlags: t.surfaceFlags,
                },
                false,
              );
            }
          }
        }
      }

      // 4. Dynamic biped capsule obstacles (FUN_004ecca0 / FUN_00506c70 Minkowski sum)
      if (dynamicCapsules && dynamicCapsules.length > 0) {
        const segLenSelf = Math.max(0, pillHeight - 2 * radius);
        for (let i = 0; i < dynamicCapsules.length; i++) {
          const obs = dynamicCapsules[i];
          const segLenOther = Math.max(0, obs.height - 2 * obs.radius);
          const combinedRadius = radius + obs.radius;
          const combinedSegLen = segLenSelf + segLenOther;
          const topCenter: Vec3 = {
            x: obs.x,
            y: obs.y,
            z: obs.z + obs.radius + segLenOther,
          };
          const botCenter: Vec3 = {
            x: obs.x,
            y: obs.y,
            z: topCenter.z - combinedSegLen,
          };

          const considerObs = (cand: SweptToiHit | null, isInterior: boolean) => {
            if (!cand) return;
            const dot = cand.nx * disp.x + cand.ny * disp.y + cand.nz * disp.z;
            if (dot >= NORMAL_OPPOSE_DOT_EPS) return;
            const hitInBase: SweptToiHit = {
              t: cand.t,
              nx: cand.nx,
              ny: cand.ny,
              nz: cand.nz,
              planeD: cand.planeD - cand.nz * footOffset,
            };
            if (!bestHit || isBetterCapsuleHit(hitInBase, bestHit)) {
              bestHit = hitInBase;
              bestIsCeiling = false;
              bestSource =
                obs.objectId !== undefined ? `biped:${obs.objectId}` : "biped";
              bestIsInterior = isInterior;
              bestSurfaceFlags = 0;
            }
          };

          // Always emit upper sphere vertex
          considerObs(
            testSweptSphereVertex(lowerStart, disp, topCenter, combinedRadius),
            false,
          );

          // If combined segment length > 0, emit lower sphere + vertical edge
          if (combinedSegLen > 0) {
            considerObs(
              testSweptSphereVertex(lowerStart, disp, botCenter, combinedRadius),
              false,
            );
            considerObs(
              testSweptSphereEdge(
                lowerStart,
                disp,
                botCenter,
                topCenter,
                combinedRadius,
              ),
              false,
            );
          }
        }
      }

      if (!bestHit) {
        posX += remX;
        posY += remY;
        posZ += remZ;
        break;
      }

      const wHit: SweptToiHit = bestHit;
      hitAny = true;
      if (bestIsCeiling && !hitCeiling) {
        hitCeiling = true;
        primaryCeilingZ = posZ + headOffset + wHit.t * remZ;
      }

      // Advance to TOI and project directly onto the hit plane (no extra epsilon)
      posX += wHit.t * remX;
      posY += wHit.t * remY;
      posZ += wHit.t * remZ;
      const planeDist = posX * wHit.nx + posY * wHit.ny + posZ * wHit.nz - wHit.planeD;
      posX -= planeDist * wHit.nx;
      posY -= planeDist * wHit.ny;
      posZ -= planeDist * wHit.nz;

      // Scale remaining displacement by (1 - t)
      const scale = 1 - wHit.t;
      remX *= scale;
      remY *= scale;
      remZ *= scale;

      // Update active plane set (max 3 planes, deduplicate near-parallel normals)
      let isDup = false;
      for (let hIdx = 0; hIdx < normals.length; hIdx++) {
        const ex = normals[hIdx];
        if (ex.nx * wHit.nx + ex.ny * wHit.ny + ex.nz * wHit.nz > 0.999) {
          isDup = true;
          break;
        }
      }
      if (!isDup && normals.length < 3) {
        normals.push({ nx: wHit.nx, ny: wHit.ny, nz: wHit.nz });
        hits.push({
          nx: wHit.nx,
          ny: wHit.ny,
          nz: wHit.nz,
          source: bestSource,
          isInterior: bestIsInterior,
          surfaceFlags: bestSurfaceFlags,
        });
      }

      // Project remaining displacement against the active plane set
      const remClip = clipVelocityAgainstPlanes({ x: remX, y: remY, z: remZ }, normals);
      remX = remClip.vx;
      remY = remClip.vy;
      remZ = remClip.vz;
    }

    if (!hitAny) {
      return {
        x: prevPos.x + sweepDisp.x,
        y: prevPos.y + sweepDisp.y,
        z: prevPos.z + sweepDisp.z,
        outVx: sweepDisp.x,
        outVy: sweepDisp.y,
        outVz: sweepDisp.z,
        hit: false,
        hitCeiling: false,
        ceilingZ: Infinity,
        normals,
        hits,
        activePlaneCount: 0,
      };
    }

    // Synthetic extra contact when active plane count >= 2 (FUN_004f00f0)
    if (normals.length >= 2 && hits.length < MAX_SLIDE_ITERATIONS) {
      hits.push({
        nx: 0,
        ny: 0,
        nz: 1,
        source: "synthetic_up",
        isInterior: false,
        surfaceFlags: 0,
      });
    }

    // Velocity-vs-displacement separation: project the ORIGINAL full-tick sweepDisp
    // against the final active plane set so (1 - t) scaling does not attenuate outVel.
    const outClip = clipVelocityAgainstPlanes(sweepDisp, normals);
    return {
      x: posX,
      y: posY,
      z: posZ,
      outVx: outClip.vx,
      outVy: outClip.vy,
      outVz: outClip.vz,
      hit: true,
      hitCeiling,
      ceilingZ: primaryCeilingZ,
      normals,
      hits,
      activePlaneCount: outClip.activePlaneCount,
    };
  }

  /**
   * Checks whether standing-height clearance exists above `pos` (used when
   * crouched and crouch is released, mirroring `FUN_00510ff0` outputFlags & 4).
   * Returns `false` if any downward-facing triangle (`nz < 0`) penetrates the
   * standing pill `[pos.z + r, pos.z + standingHeight - r]` with radius `r`.
   */
  hasStandingHeadroom(
    pos: { x: number; y: number; z: number },
    radius = DEFAULT_BIPED_RADIUS,
    standingHeight = DEFAULT_STANDING_HEIGHT,
  ): boolean {
    if (this.ceilingTriangles.length === 0 || radius <= 0) {
      return true;
    }

    const z0 = pos.z + radius;
    const z1 = pos.z + Math.max(radius, standingHeight - radius);
    const radiusSq = radius * radius - 1e-6;

    const stamp = ++this.ceilQueryStamp;
    if (stamp >= 0x7fffffff) {
      this.ceilSeenStamps.fill(0);
      this.ceilQueryStamp = 1;
    }

    const minCx = Math.floor((pos.x - radius) / WALL_GRID_CELL_SIZE);
    const maxCx = Math.floor((pos.x + radius) / WALL_GRID_CELL_SIZE);
    const minCy = Math.floor((pos.y - radius) / WALL_GRID_CELL_SIZE);
    const maxCy = Math.floor((pos.y + radius) / WALL_GRID_CELL_SIZE);

    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cy = minCy; cy <= maxCy; cy++) {
        const bucket = this.ceilingGrid.get(packCellKey(cx, cy));
        if (!bucket) {
          continue;
        }
        for (let b = 0; b < bucket.length; b++) {
          const idx = bucket[b];
          if (this.ceilSeenStamps[idx] === this.ceilQueryStamp) {
            continue;
          }
          this.ceilSeenStamps[idx] = this.ceilQueryStamp;

          const t = this.ceilingTriangles[idx];
          if (
            pos.x + radius < t.minX ||
            pos.x - radius > t.maxX ||
            pos.y + radius < t.minY ||
            pos.y - radius > t.maxY ||
            z1 + radius < t.minZ ||
            z0 - radius > t.maxZ
          ) {
            continue;
          }

          const cp = this.closestPointVerticalSegmentToTri(pos.x, pos.y, z0, z1, t);
          if (cp.distSq < radiusSq) {
            return false;
          }
        }
      }
    }

    return true;
  }

  /**
   * Loads and parses a `sbsp` collision BSP from a Halo CE PC `.map` file.
   * When `bspIndex` is omitted on multi-BSP maps, automatically selects the
   * first BSP whose collision bounds contain `spawnPoints[0]` (falling back to `0`).
   */
  static fromMapFile(
    mapPath: string,
    minNormalZ = DEFAULT_MIN_NORMAL_Z,
    bspIndex?: number,
  ): SbspFloorSampler {
    const buf = fs.readFileSync(mapPath);
    return SbspFloorSampler.fromBuffer(buf, minNormalZ, bspIndex);
  }

  static fromBuffer(
    buf: Buffer,
    minNormalZ = DEFAULT_MIN_NORMAL_Z,
    bspIndex?: number,
  ): SbspFloorSampler {
    const ctx = getMapTagContext(buf);
    if (!ctx) {
      return new SbspFloorSampler([]);
    }
    const { indexOffset, tagCount, scnrMetaOff, tagPtrToOff } = ctx;
    const spawnPoints = parseMapSpawnPoints(buf);
    const physicsConfig = parseMapPhysicsConfig(buf);
    const combatConfig = parseMapCombatConfig(buf);
    const teleporters = parseMapTeleporters(buf);

    // Scenario `structure_bsps` reflexive at offset 0x5A4 (entry stride 0x20)
    const bspCount = buf.readUInt32LE(scnrMetaOff + 0x5a4);
    if (bspCount < 1) {
      return new SbspFloorSampler([], [], undefined, [], spawnPoints, physicsConfig, null, teleporters);
    }
    const bspTableOff = tagPtrToOff(buf.readUInt32LE(scnrMetaOff + 0x5a8));
    if (bspTableOff < 0 || bspTableOff + 0x10 > buf.length) {
      return new SbspFloorSampler([], [], undefined, [], spawnPoints, physicsConfig, null, teleporters);
    }

    let selectedBsp = bspIndex !== undefined && bspIndex >= 0 && bspIndex < bspCount ? bspIndex : 0;
    if (bspIndex === undefined && bspCount > 1 && spawnPoints.length > 0) {
      const sp0 = spawnPoints[0];
      for (let b = 0; b < bspCount; b++) {
        const entryOff = bspTableOff + b * 0x20;
        if (entryOff + 0x10 > buf.length) break;
        const fOff = buf.readUInt32LE(entryOff + 0x00);
        const magic = buf.readUInt32LE(entryOff + 0x08);
        if (fOff + 4 > buf.length) continue;
        const ptrFn = (ptr: number) => ptr - magic + fOff;
        const hdrOff = ptrFn(buf.readUInt32LE(fOff));
        if (hdrOff < 0 || hdrOff + 0xb8 > buf.length) continue;
        if (buf.readUInt32LE(hdrOff + 0xb0) < 1) continue;
        const cOff = ptrFn(buf.readUInt32LE(hdrOff + 0xb4));
        if (cOff < 0 || cOff + 8 * 12 > buf.length) continue;
        const vCount = buf.readUInt32LE(cOff + 7 * 12);
        const vOff = ptrFn(buf.readUInt32LE(cOff + 7 * 12 + 4));
        if (vCount === 0 || vOff < 0 || vOff + vCount * 16 > buf.length) continue;
        let minX = Infinity, maxX = -Infinity;
        let minY = Infinity, maxY = -Infinity;
        let minZ = Infinity, maxZ = -Infinity;
        for (let vi = 0; vi < vCount; vi++) {
          const vo = vOff + vi * 16;
          const x = buf.readFloatLE(vo);
          const y = buf.readFloatLE(vo + 4);
          const z = buf.readFloatLE(vo + 8);
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
          if (z < minZ) minZ = z;
          if (z > maxZ) maxZ = z;
        }
        if (
          sp0.x >= minX && sp0.x <= maxX &&
          sp0.y >= minY && sp0.y <= maxY &&
          sp0.z >= minZ && sp0.z <= maxZ
        ) {
          selectedBsp = b;
          break;
        }
      }
    }

    const bspOff = bspTableOff + selectedBsp * 0x20;
    if (bspOff < 0 || bspOff + 0x10 > buf.length) {
      return new SbspFloorSampler([], [], undefined, [], spawnPoints, physicsConfig, null);
    }
    const sbspFileOff = buf.readUInt32LE(bspOff + 0x00);
    const sbspMagic = buf.readUInt32LE(bspOff + 0x08);
    if (sbspFileOff + 4 > buf.length) {
      return new SbspFloorSampler([], [], undefined, [], spawnPoints, physicsConfig, null);
    }
    const sbspPtrToOff = (ptr: number) => ptr - sbspMagic + sbspFileOff;

    const sbspHdrPtr = buf.readUInt32LE(sbspFileOff);
    const sbspHdrOff = sbspPtrToOff(sbspHdrPtr);
    if (sbspHdrOff < 0 || sbspHdrOff + 0xb8 > buf.length) {
      return new SbspFloorSampler([], [], undefined, [], spawnPoints, physicsConfig, null);
    }

    // `collision_bsp` reflexive at sbsp header offset 0xB0
    const collCount = buf.readUInt32LE(sbspHdrOff + 0xb0);
    if (collCount < 1) {
      return new SbspFloorSampler([], [], undefined, [], spawnPoints, physicsConfig, null);
    }
    const collOff = sbspPtrToOff(buf.readUInt32LE(sbspHdrOff + 0xb4));

    const triangles: FloorTri[] = [];
    const wallTriangles: WallTri[] = [];
    const ceilingTriangles: CeilingTri[] = [];
    const rawBounds: MapBounds = {
      minX: Infinity,
      maxX: -Infinity,
      minY: Infinity,
      maxY: -Infinity,
      minZ: Infinity,
      maxZ: -Infinity,
    };
    extractCollisionBsp(
      buf,
      collOff,
      sbspPtrToOff,
      minNormalZ,
      triangles,
      wallTriangles,
      ceilingTriangles,
      undefined,
      "sbsp",
      rawBounds,
    );
    const sbspBounds: MapBounds | null = Number.isFinite(rawBounds.minX) ? rawBounds : null;

    const sbspFloorTris = triangles.length;
    const sbspWallTris = wallTriangles.length;
    const sbspCeilingTris = ceilingTriangles.length;
    let sceneryPlacements = 0;
    const debugColl = process.env.DEBUG_COLLISION === "1";

    // Parse `scnr` scenery placements (0x210, stride 0x48) and palette (0x21C, stride 0x30)
    // and insert transformed `coll` (`model_collision_geometry`) BSPs into the same grids.
    if (scnrMetaOff + 0x228 <= buf.length) {
      const spCount = buf.readUInt32LE(scnrMetaOff + 0x210);
      const spPtr = buf.readUInt32LE(scnrMetaOff + 0x214);
      const palCount = buf.readUInt32LE(scnrMetaOff + 0x21c);
      const palPtr = buf.readUInt32LE(scnrMetaOff + 0x220);

      if (spCount > 0 && palCount > 0 && spPtr !== 0 && palPtr !== 0) {
        const spOff = tagPtrToOff(spPtr);
        const palOff = tagPtrToOff(palPtr);

        // Pre-resolve each palette entry's `coll` tag metadata offset and `mod2` default node transforms.
        const palCollOffs: Array<number | null> = new Array(palCount).fill(null);
        const palShortNames: Array<string> = new Array(palCount).fill("unknown");
        const palNodeXforms: Array<Transform3[] | null> = new Array(palCount).fill(null);
        for (let i = 0; i < palCount; i++) {
          const eo = palOff + i * 0x30;
          if (eo < 0 || eo + 0x10 > buf.length) {
            break;
          }
          const scenDatum = buf.readUInt32LE(eo + 0x0c);
          if (scenDatum === 0xffffffff) {
            continue;
          }
          const scenIdx = scenDatum & 0xffff;
          if (scenIdx >= tagCount) {
            continue;
          }
          const scenTagEntry = indexOffset + 0x28 + scenIdx * 0x20;
          palShortNames[i] = readTagShortName(buf, tagPtrToOff(buf.readUInt32LE(scenTagEntry + 0x10)));
          const scenMetaOff = tagPtrToOff(buf.readUInt32LE(scenTagEntry + 0x14));
          if (scenMetaOff < 0 || scenMetaOff + 0x80 > buf.length) {
            continue;
          }
          if (readTagId(buf, scenMetaOff + 0x70) !== "coll") {
            continue;
          }
          const collDatum = buf.readUInt32LE(scenMetaOff + 0x7c);
          if (collDatum === 0xffffffff) {
            continue;
          }
          const collIdx = collDatum & 0xffff;
          if (collIdx >= tagCount) {
            continue;
          }
          const collTagEntry = indexOffset + 0x28 + collIdx * 0x20;
          const collMetaOff = tagPtrToOff(buf.readUInt32LE(collTagEntry + 0x14));
          if (collMetaOff >= 0 && collMetaOff + 0x298 <= buf.length) {
            palCollOffs[i] = collMetaOff;
          }

          // Resolve `mod2` (`gbxmodel`) default node hierarchy (matching `haloceded.exe` `FUN_004eeb40`).
          if (readTagId(buf, scenMetaOff + 0x28) === "mod2") {
            const mod2Datum = buf.readUInt32LE(scenMetaOff + 0x34);
            if (mod2Datum !== 0xffffffff) {
              const mod2Idx = mod2Datum & 0xffff;
              if (mod2Idx < tagCount) {
                const mod2TagEntry = indexOffset + 0x28 + mod2Idx * 0x20;
                const mod2MetaOff = tagPtrToOff(buf.readUInt32LE(mod2TagEntry + 0x14));
                if (mod2MetaOff >= 0 && mod2MetaOff + 0xc0 <= buf.length) {
                  const mNodeCount = buf.readUInt32LE(mod2MetaOff + 0xb8);
                  const mNodePtr = buf.readUInt32LE(mod2MetaOff + 0xbc);
                  if (mNodeCount > 0 && mNodePtr !== 0) {
                    const mNodeOff = tagPtrToOff(mNodePtr);
                    if (mNodeOff >= 0) {
                      const localXforms: Transform3[] = [];
                      const parents: number[] = [];
                      for (let mn = 0; mn < mNodeCount; mn++) {
                        const mno = mNodeOff + mn * 0x9c;
                        if (mno + 0x44 > buf.length) {
                          break;
                        }
                        const parentIdx = buf.readInt16LE(mno + 0x24);
                        const ntx = buf.readFloatLE(mno + 0x28);
                        const nty = buf.readFloatLE(mno + 0x2c);
                        const ntz = buf.readFloatLE(mno + 0x30);
                        const nqx = buf.readFloatLE(mno + 0x34);
                        const nqy = buf.readFloatLE(mno + 0x38);
                        const nqz = buf.readFloatLE(mno + 0x3c);
                        const nqw = buf.readFloatLE(mno + 0x40);
                        const valid =
                          Number.isFinite(ntx) && Number.isFinite(nty) && Number.isFinite(ntz) &&
                          Number.isFinite(nqx) && Number.isFinite(nqy) && Number.isFinite(nqz) && Number.isFinite(nqw);
                        parents.push(parentIdx);
                        localXforms.push(
                          valid
                            ? quaternionToTransform3(ntx, nty, ntz, nqx, nqy, nqz, nqw)
                            : quaternionToTransform3(0, 0, 0, 0, 0, 0, 1),
                        );
                      }
                      const modelXforms: Transform3[] = new Array(localXforms.length);
                      for (let mn = 0; mn < localXforms.length; mn++) {
                        const p = parents[mn];
                        modelXforms[mn] =
                          p >= 0 && p < mn
                            ? multiplyTransform3(modelXforms[p], localXforms[mn])
                            : localXforms[mn];
                      }
                      palNodeXforms[i] = modelXforms;
                    }
                  }
                }
              }
            }
          }
        }

        let skippedNotPlaced = 0;
        let skippedMissingColl = 0;
        let skippedEmptyColl = 0;
        const loadedSceneryLogs: string[] = [];

        if (spOff >= 0) {
          for (let i = 0; i < spCount; i++) {
            const po = spOff + i * 0x48;
            if (po + 0x20 > buf.length) {
              break;
            }
            const typeIdx = buf.readInt16LE(po + 0x00);
            const notPlacedFlags = buf.readUInt16LE(po + 0x04);
            if ((notPlacedFlags & 1) !== 0 || typeIdx < 0 || typeIdx >= palCount) {
              skippedNotPlaced++;
              continue;
            }
            const collMetaOff = palCollOffs[typeIdx];
            if (collMetaOff === null) {
              skippedMissingColl++;
              continue;
            }

            const desiredPerm = buf.readUInt16LE(po + 0x06);
            const tx = buf.readFloatLE(po + 0x08);
            const ty = buf.readFloatLE(po + 0x0c);
            const tz = buf.readFloatLE(po + 0x10);
            const yaw = buf.readFloatLE(po + 0x14);
            const pitch = buf.readFloatLE(po + 0x18);
            const roll = buf.readFloatLE(po + 0x1c);
            if (
              !Number.isFinite(tx) || !Number.isFinite(ty) || !Number.isFinite(tz) ||
              !Number.isFinite(yaw) || !Number.isFinite(pitch) || !Number.isFinite(roll)
            ) {
              skippedEmptyColl++;
              continue;
            }
            const xform = buildSceneryTransform(tx, ty, tz, yaw, pitch, roll);

            // `coll` nodes reflexive at offset 0x28C (node stride 0x40, `bsps` at +0x34, bsp stride 0x60)
            const nodeCount = buf.readUInt32LE(collMetaOff + 0x28c);
            const nodePtr = buf.readUInt32LE(collMetaOff + 0x290);
            if (nodeCount === 0 || nodePtr === 0) {
              skippedEmptyColl++;
              continue;
            }
            const nodeOff = tagPtrToOff(nodePtr);
            if (nodeOff < 0) {
              skippedEmptyColl++;
              continue;
            }
            const source = `scen:${palShortNames[typeIdx]}[${i}]`;
            const beforeF = triangles.length;
            const beforeW = wallTriangles.length;
            const beforeC = ceilingTriangles.length;
            let loadedAnyBsp = false;
            for (let n = 0; n < nodeCount; n++) {
              const no = nodeOff + n * 0x40;
              if (no + 0x40 > buf.length) {
                break;
              }
              const nodeBspCount = buf.readUInt32LE(no + 0x34);
              const nodeBspPtr = buf.readUInt32LE(no + 0x38);
              if (nodeBspCount === 0 || nodeBspPtr === 0) {
                continue;
              }
              const nodeBspOff = tagPtrToOff(nodeBspPtr);
              if (nodeBspOff < 0) {
                continue;
              }
              const permIdx = desiredPerm < nodeBspCount ? desiredPerm : 0;
              const bo = nodeBspOff + permIdx * 0x60;
              if (bo + 0x60 > buf.length) {
                continue;
              }
              const nodeXforms = palNodeXforms[typeIdx];
              const finalXform =
                nodeXforms && n < nodeXforms.length
                  ? multiplyTransform3(xform, nodeXforms[n])
                  : xform;
              extractCollisionBsp(
                buf,
                bo,
                tagPtrToOff,
                minNormalZ,
                triangles,
                wallTriangles,
                ceilingTriangles,
                finalXform,
                source,
              );
              loadedAnyBsp = true;
            }
            if (loadedAnyBsp) {
              sceneryPlacements++;
              if (debugColl) {
                const df = triangles.length - beforeF;
                const dw = wallTriangles.length - beforeW;
                const dc = ceilingTriangles.length - beforeC;
                loadedSceneryLogs.push(
                  `  ${source} pos=(${tx.toFixed(2)},${ty.toFixed(2)},${tz.toFixed(2)}) ypr=(${yaw.toFixed(2)},${pitch.toFixed(2)},${roll.toFixed(2)}) f=${df} w=${dw} c=${dc}`,
                );
              }
            } else {
              skippedEmptyColl++;
            }
          }
        }

        if (debugColl) {
          console.log(
            `[COLL-LOAD] sbsp=(f=${sbspFloorTris},w=${sbspWallTris},c=${sbspCeilingTris}) scnr_placements=${spCount} loaded=${sceneryPlacements} skipped_flags=${skippedNotPlaced} skipped_no_coll=${skippedMissingColl} skipped_empty_coll=${skippedEmptyColl}`,
          );
          for (const line of loadedSceneryLogs) {
            console.log(line);
          }
        }
      }
    }

    let climbableTris = 0;
    let twoSidedTris = 0;
    let invisibleTris = 0;
    for (let i = 0; i < triangles.length; i++) {
      const f = triangles[i].surfaceFlags ?? 0;
      if (f & SURFACE_FLAG_CLIMBABLE) climbableTris++;
      if (f & SURFACE_FLAG_TWO_SIDED) twoSidedTris++;
      if (f & SURFACE_FLAG_INVISIBLE) invisibleTris++;
    }
    for (let i = 0; i < wallTriangles.length; i++) {
      const f = wallTriangles[i].surfaceFlags ?? 0;
      if (f & SURFACE_FLAG_CLIMBABLE) climbableTris++;
      if (f & SURFACE_FLAG_TWO_SIDED) twoSidedTris++;
      if (f & SURFACE_FLAG_INVISIBLE) invisibleTris++;
    }
    for (let i = 0; i < ceilingTriangles.length; i++) {
      const f = ceilingTriangles[i].surfaceFlags ?? 0;
      if (f & SURFACE_FLAG_CLIMBABLE) climbableTris++;
      if (f & SURFACE_FLAG_TWO_SIDED) twoSidedTris++;
      if (f & SURFACE_FLAG_INVISIBLE) invisibleTris++;
    }

    const stats: BspStats = {
      sbspFloorTris,
      sbspWallTris,
      sbspCeilingTris,
      sceneryPlacements,
      sceneryFloorTris: triangles.length - sbspFloorTris,
      sceneryWallTris: wallTriangles.length - sbspWallTris,
      sceneryCeilingTris: ceilingTriangles.length - sbspCeilingTris,
      climbableTris,
      twoSidedTris,
      invisibleTris,
      sbspBounds,
    };
    return new SbspFloorSampler(
      triangles,
      wallTriangles,
      stats,
      ceilingTriangles,
      spawnPoints,
      physicsConfig,
      sbspBounds,
      teleporters,
      combatConfig,
      parseMapVehicles(buf),
      parseMapEquipment(buf),
    );
  }

  /**
   * Swept-ray / segment intersection query against `floorGrid`, `wallGrid`,
   * and `ceilingGrid` triangles. Returns the closest hit with `t` in `[0, 1]`.
   */
  raycastWorld(origin: Vec3, end: Vec3): WorldRayHit | null {
    const dx = end.x - origin.x;
    const dy = end.y - origin.y;
    const dz = end.z - origin.z;
    if (dx === 0 && dy === 0 && dz === 0) {
      return null;
    }

    const minCx = Math.floor(Math.min(origin.x, end.x) / WALL_GRID_CELL_SIZE);
    const maxCx = Math.floor(Math.max(origin.x, end.x) / WALL_GRID_CELL_SIZE);
    const minCy = Math.floor(Math.min(origin.y, end.y) / WALL_GRID_CELL_SIZE);
    const maxCy = Math.floor(Math.max(origin.y, end.y) / WALL_GRID_CELL_SIZE);

    let bestT = Infinity;
    let bestNx = 0;
    let bestNy = 0;
    let bestNz = 1;
    let bestSource: string | undefined;

    const testTri = (
      ax: number, ay: number, az: number,
      bx: number, by: number, bz: number,
      cx: number, cy: number, cz: number,
      nx: number, ny: number, nz: number,
      source?: string,
    ): void => {
      const e1x = bx - ax;
      const e1y = by - ay;
      const e1z = bz - az;
      const e2x = cx - ax;
      const e2y = cy - ay;
      const e2z = cz - az;
      const px = dy * e2z - dz * e2y;
      const py = dz * e2x - dx * e2z;
      const pz = dx * e2y - dy * e2x;
      const det = e1x * px + e1y * py + e1z * pz;
      if (Math.abs(det) < 1e-8) return;
      const invDet = 1 / det;
      const tx = origin.x - ax;
      const ty = origin.y - ay;
      const tz = origin.z - az;
      const u = (tx * px + ty * py + tz * pz) * invDet;
      if (u < 0 || u > 1) return;
      const qx = ty * e1z - tz * e1y;
      const qy = tz * e1x - tx * e1z;
      const qz = tx * e1y - ty * e1x;
      const v = (dx * qx + dy * qy + dz * qz) * invDet;
      if (v < 0 || u + v > 1) return;
      const t = (e2x * qx + e2y * qy + e2z * qz) * invDet;
      if (t >= 0 && t <= 1 && t < bestT) {
        bestT = t;
        const nLen = Math.hypot(nx, ny, nz);
        if (nLen > 1e-6) {
          bestNx = nx / nLen;
          bestNy = ny / nLen;
          bestNz = nz / nLen;
        } else {
          bestNx = 0;
          bestNy = 0;
          bestNz = 1;
        }
        bestSource = source;
      }
    };

    const fStamp = ++this.floorQueryStamp;
    const wStamp = ++this.queryStamp;
    const cStamp = ++this.ceilQueryStamp;

    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cy = minCy; cy <= maxCy; cy++) {
        const key = packCellKey(cx, cy);
        const fBucket = this.floorGrid.get(key);
        if (fBucket) {
          for (let i = 0; i < fBucket.length; i++) {
            const idx = fBucket[i];
            if (this.floorSeenStamps[idx] === fStamp) continue;
            this.floorSeenStamps[idx] = fStamp;
            const tri = this.triangles[idx];
            testTri(
              tri.ax, tri.ay, tri.az,
              tri.bx, tri.by, tri.bz,
              tri.cx, tri.cy, tri.cz,
              tri.nx ?? 0, tri.ny ?? 0, tri.nz,
              tri.source,
            );
          }
        }
        const wBucket = this.wallGrid.get(key);
        if (wBucket) {
          for (let i = 0; i < wBucket.length; i++) {
            const idx = wBucket[i];
            if (this.seenStamps[idx] === wStamp) continue;
            this.seenStamps[idx] = wStamp;
            const tri = this.wallTriangles[idx];
            testTri(
              tri.ax, tri.ay, tri.az,
              tri.bx, tri.by, tri.bz,
              tri.cx, tri.cy, tri.cz,
              tri.nx, tri.ny, tri.nz,
              tri.source,
            );
          }
        }
        const cBucket = this.ceilingGrid.get(key);
        if (cBucket) {
          for (let i = 0; i < cBucket.length; i++) {
            const idx = cBucket[i];
            if (this.ceilSeenStamps[idx] === cStamp) continue;
            this.ceilSeenStamps[idx] = cStamp;
            const tri = this.ceilingTriangles[idx];
            testTri(
              tri.ax, tri.ay, tri.az,
              tri.bx, tri.by, tri.bz,
              tri.cx, tri.cy, tri.cz,
              tri.nx, tri.ny, tri.nz,
              tri.source,
            );
          }
        }
      }
    }

    if (!Number.isFinite(bestT)) {
      return null;
    }

    // Orient normal against ray direction for clean bounce reflection.
    if (bestNx * dx + bestNy * dy + bestNz * dz > 0) {
      bestNx = -bestNx;
      bestNy = -bestNy;
      bestNz = -bestNz;
    }

    return {
      t: bestT,
      point: {
        x: origin.x + dx * bestT,
        y: origin.y + dy * bestT,
        z: origin.z + dz * bestT,
      },
      nx: bestNx,
      ny: bestNy,
      nz: bestNz,
      source: bestSource,
    };
  }
}

/**
 * Loads combined map physics data (`SbspFloorSampler`, `scnr+0x354` spawn points,
 * `matg`/`bipd` physics config, combat tags, and `scnr+0x378` teleporters) from a `.map` file.
 */
export function loadMapPhysicsData(
  mapPath: string,
  minNormalZ = DEFAULT_MIN_NORMAL_Z,
): MapPhysicsData {
  const sampler = SbspFloorSampler.fromMapFile(mapPath, minNormalZ);
  return {
    sampler,
    spawnPoints: [...sampler.spawnPoints],
    physicsConfig: sampler.physicsConfig,
    combatConfig: sampler.combatConfig,
    teleporters: [...sampler.teleporters],
    teleporterPairs: [...sampler.teleporterPairs],
    vehicles: {
      spawns: [...sampler.vehicles.spawns],
      palette: [...sampler.vehicles.palette],
    },
    equipment: {
      spawns: [...sampler.equipment.spawns],
      maxFragGrenades: sampler.equipment.maxFragGrenades,
      maxPlasmaGrenades: sampler.equipment.maxPlasmaGrenades,
      gametypeFlags: [...sampler.equipment.gametypeFlags],
    },
  };
}

/**
 * Attempts to load `MapPhysicsData` from `maps/<mapName>.map`
 * relative to the repository root (works from both `server/` and repo root).
 */
export function tryLoadMapPhysicsData(mapName: string): MapPhysicsData | null {
  const candidates = [
    path.resolve(process.cwd(), "maps", `${mapName}.map`),
    path.resolve(process.cwd(), "..", "maps", `${mapName}.map`),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return loadMapPhysicsData(candidate);
    }
  }
  return null;
}

/**
 * Attempts to load a map's `SbspFloorSampler` from `maps/<mapName>.map`
 * relative to the repository root (works from both `server/` and repo root).
 */
export function tryLoadMapFloorSampler(mapName: string): SbspFloorSampler | null {
  const candidates = [
    path.resolve(process.cwd(), "maps", `${mapName}.map`),
    path.resolve(process.cwd(), "..", "maps", `${mapName}.map`),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return SbspFloorSampler.fromMapFile(candidate);
    }
  }
  return null;
}

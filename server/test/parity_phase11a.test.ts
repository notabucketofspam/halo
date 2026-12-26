import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import {
  DEFAULT_BIPED_PHYSICS_CONFIG,
  DEFAULT_COMBAT_CONFIG,
  loadMapPhysicsData,
  type DamageEffectDef,
  type ProjectileDef,
  type VehicleDef,
} from "../src/game/bsp.js";
import {
  ACTIVE_CAMO_DURATION_TICKS,
  ACTIVE_CAMO_RECOVERY_PER_TICK,
  OVERSHIELD_CHARGE_PER_TICK,
  OVERSHIELD_CHARGE_TICKS,
  OVERSHIELD_DECAY_PER_TICK,
  OVERSHIELD_MAX_VITALITY,
  TICK_DT,
  VEHICLE_SPLATTER_COOLDOWN_TICKS,
  VEHICLE_SPLATTER_NO_DMG_REL_SPEED_SQ,
  VEHICLE_SPLATTER_NO_DMG_VEH_SPEED,
  VEHICLE_TYPE_JEEP,
  WorldState,
} from "../src/game/world.js";

function makeVehicleDef(overrides: Partial<VehicleDef> = {}): VehicleDef {
  return {
    datum: 0xe2290100,
    tagIndex: 100,
    name: "vehicles\\warthog\\mp_warthog",
    flags: 0,
    type: VEHICLE_TYPE_JEEP,
    maxForwardSpeed: 0.4,
    maxReverseSpeed: 0.2,
    speedAcceleration: 0.05,
    speedDeceleration: 0.05,
    maxLeftTurn: 0.5,
    maxRightTurn: 0.5,
    turnRate: 0.05,
    flipMin: -1,
    flipMax: 1,
    seats: [
      { flags: 0, label: "W-driver" },
      { flags: 0, label: "W-passenger" },
      { flags: 0, label: "W-gunner" },
    ],
    physicsDatum: 0,
    defaultAccelerationScale: 1.0,
    occupantDamagePassthroughScale: 0.5,
    ...overrides,
  };
}

function makeDamageEffect(overrides: Partial<DamageEffectDef> = {}): DamageEffectDef {
  return {
    datum: 0xe52803b4,
    tagIndex: 948,
    name: "test\\explosion",
    radiusMin: 0.5,
    radiusMax: 3.0,
    flags: 0x00040000,
    category: 0,
    isMelee: false,
    flagsHi: 0x0020,
    bypassesShields: false,
    isHeadshotInstantKill: false,
    isExplosive: true,
    isMpDoubleHeadshot: false,
    lowerBound: 40,
    upperMin: 80,
    upperMax: 80,
    vehiclePassthrough: 0.0,
    activeCamoDamage: 0.5,
    instantaneousAcceleration: 6.0,
    ...overrides,
  };
}

describe("Phase 11A Combat & Physics Parity", () => {
  it("parses remaining tag fields from bloodgulch.map when available", () => {
    assert.equal(DEFAULT_BIPED_PHYSICS_CONFIG.defaultAccelerationScale, 1.0);
    const rocketDmg = DEFAULT_COMBAT_CONFIG.damageEffects["weapons\\rocket launcher\\explosion"];
    assert.equal(rocketDmg.instantaneousAcceleration, 6.0);
    assert.equal((rocketDmg.flagsHi & 0x20) !== 0, true);
    const ppCharged = DEFAULT_COMBAT_CONFIG.projectiles["weapons\\plasma pistol\\charged bolt"];
    assert.ok(Math.abs(ppCharged.homingTurningRate - 0.575959) < 1e-4);

    const mapPath = path.resolve(import.meta.dirname, "../../maps/bloodgulch.map");
    if (!fs.existsSync(mapPath)) return;
    const data = loadMapPhysicsData(mapPath);
    assert.ok(data.physicsConfig);
    assert.ok(data.physicsConfig.defaultAccelerationScale > 0);
    const bgRocket = data.combatConfig?.damageEffects["weapons\\rocket launcher\\explosion"];
    assert.ok(bgRocket);
    assert.ok(Math.abs(bgRocket.instantaneousAcceleration - 6.0) < 1e-3);
    assert.ok((bgRocket.flagsHi & 0x20) !== 0);
    const bgPistol = data.combatConfig?.damageEffects["weapons\\pistol\\bullet"];
    assert.ok(bgPistol);
    assert.ok(Math.abs(bgPistol.activeCamoDamage - 0.45) < 1e-3);
    assert.ok((bgPistol.flagsHi & 0x02) !== 0);
    const bgCharged = data.combatConfig?.projectilesByDatum.get(0xe77c0608);
    assert.ok(bgCharged);
    assert.ok(Math.abs(bgCharged.homingTurningRate - 0.575959) < 1e-3);
  });

  it("applies FUN_004dc790 / FUN_0050bfc0 knockback (0.5x alive, +0.45 z lift) to bipeds", () => {
    const world = new WorldState();
    const victim = world.spawnPlayer(0, "Victim", 0);
    victim.airborne = false;
    victim.vx = 0;
    victim.vy = 0;
    victim.vz = 0;

    const rocket = makeDamageEffect({ instantaneousAcceleration: 6.0, lowerBound: 10, upperMin: 10, upperMax: 10 });
    world.applyDamage(victim, 10, {
      cause: "rocket",
      damageEffect: rocket,
      damageDir: { x: 1, y: 0, z: 0 },
    });

    const dirLen = Math.hypot(1, 0, 0.45);
    const expectedMag = 1.0 * 6.0 * TICK_DT * 0.5;
    assert.equal(victim.airborne, true);
    assert.ok(Math.abs(victim.vx - (1 / dirLen) * expectedMag) < 1e-4);
    assert.ok(Math.abs(victim.vz - (0.45 / dirLen) * expectedMag) < 1e-4);
  });

  it("applies FUN_00523c10 knockback (2x on flagsHi & 0x20) and angular spin to vehicles", () => {
    const world = new WorldState();
    const def = makeVehicleDef({ defaultAccelerationScale: 1.0 });
    const veh = world.spawnVehicle({
      index: 0,
      typeIndex: 0,
      notPlacedFlags: 0,
      position: { x: 0, y: 0, z: 0 },
      rotation: { yaw: 0, pitch: 0, roll: 0 },
      vehicleDatum: def.datum,
      def,
    });

    const rocket = makeDamageEffect({ instantaneousAcceleration: 6.0, flagsHi: 0x0020 });
    const imp = world.applyDamageImpulseToVehicle(veh, { x: 1, y: 0, z: 0 }, rocket.instantaneousAcceleration, rocket.flagsHi);
    assert.ok(imp);

    const dirLen = Math.hypot(1, 0, 0.45);
    const expectedMag = 1.0 * 6.0 * TICK_DT * 2.0;
    assert.ok(Math.abs(veh.velocity.x - (1 / dirLen) * expectedMag) < 1e-4);
    assert.ok(Math.abs(veh.velocity.z - (0.45 / dirLen) * expectedMag) < 1e-4);
    // up = (0,0,1), imp = (ix, 0, iz) -> up x imp = (0, ix, 0) -> angularVelocity.y = ix * pi
    assert.ok(Math.abs(veh.angularVelocity.y - imp.x * Math.PI) < 1e-4);
    assert.ok(Math.abs(veh.angularVelocity.x) < 1e-5);
  });

  it("enforces FUN_004f24b0 splatter push impulse, dual threshold, and 90-tick cooldown", () => {
    const world = new WorldState();
    const def = makeVehicleDef({});
    const veh = world.spawnVehicle({
      index: 0,
      typeIndex: 0,
      notPlacedFlags: 0,
      position: { x: 0, y: 0, z: 0 },
      rotation: { yaw: 0, pitch: 0, roll: 0 },
      vehicleDatum: def.datum,
      def,
    });
    const driver = world.spawnPlayer(0, "Driver", 0);
    const victim = world.spawnPlayer(1, "Victim", 1);
    veh.occupants[0] = 0;
    driver.vehicleId = veh.id;
    driver.seatIndex = 0;

    // 1. Both ||v_veh|| <= 2/30 AND ||v_biped - v_veh||^2 <= (1/30)^2 -> push only, no damage
    victim.position = { x: 0.5, y: 0, z: 0 };
    veh.throttle = VEHICLE_SPLATTER_NO_DMG_VEH_SPEED * 0.75; // 0.05 <= 0.06667
    victim.vx = veh.throttle - Math.sqrt(VEHICLE_SPLATTER_NO_DMG_REL_SPEED_SQ) * 0.5;
    victim.vy = 0;
    victim.vz = 0;
    world.stepVehicles();
    assert.equal(victim.dead, false);
    assert.equal(victim.airborne, true);
    assert.ok(victim.vz > 0, "expected upward push impulse bias");

    // 2. High speed deals splatter damage & arms 90-tick same-vehicle cooldown
    victim.cannotDie = true; // survive to test 90-tick cooldown
    victim.position = { x: 0.5, y: 0, z: 0 };
    victim.vx = 0;
    victim.vy = 0;
    victim.vz = 0;
    veh.throttle = 0.25;
    world.stepVehicles();
    assert.equal(victim.splatterCooldownVehicleId, veh.id);
    assert.equal(victim.splatterCooldownTicks, VEHICLE_SPLATTER_COOLDOWN_TICKS);
    const events1 = world.drainEvents().filter((e) => e.type === "damaged" && e.cause === "splatter");
    assert.equal(events1.length, 1);

    // 3. Immediately on next tick (cooldown active), no second splatter damage
    victim.position = { x: veh.position.x + 0.5, y: 0, z: 0 };
    world.stepVehicles();
    const events2 = world.drainEvents().filter((e) => e.type === "damaged" && e.cause === "splatter");
    assert.equal(events2.length, 0);
  });

  it("forwards (1 - jpt.vehiclePassthrough) * veh.passthroughScale equally to occupied seats", () => {
    const world = new WorldState();
    const def = makeVehicleDef({ occupantDamagePassthroughScale: 0.6 });
    const veh = world.spawnVehicle({
      index: 0,
      typeIndex: 0,
      notPlacedFlags: 0,
      position: { x: 0, y: 0, z: 0 },
      rotation: { yaw: 0, pitch: 0, roll: 0 },
      vehicleDatum: def.datum,
      def,
    });
    const p0 = world.spawnPlayer(0, "Driver", 0);
    const p1 = world.spawnPlayer(1, "Passenger", 0);
    veh.occupants[0] = 0;
    veh.occupants[1] = 1;
    p0.vehicleId = veh.id;
    p1.vehicleId = veh.id;

    // jpt.vehiclePassthrough = 0.25 -> forwarded = 100 * (1 - 0.25) * 0.6 = 45 -> 22.5 per seat
    const dmgDef = makeDamageEffect({ vehiclePassthrough: 0.25, instantaneousAcceleration: 0 });
    world.applyVehicleDamage(veh, 100, dmgDef, { cause: "rocket" });

    const expectedShield = 1.0 - 22.5 / world.physics.maxShieldVitality;
    assert.ok(Math.abs(p0.shieldVitality - expectedShield) < 1e-4);
    assert.ok(Math.abs(p1.shieldVitality - expectedShield) < 1e-4);
  });

  it("runs 60-tick immune Overshield charge (1.0 -> 3.0) and 2700-tick MP decay", () => {
    const world = new WorldState(null, {
      equipment: {
        maxFragGrenades: 4,
        maxPlasmaGrenades: 4,
        gametypeFlags: [],
        spawns: [
          {
            index: 0,
            flags: 0,
            levitate: false,
            type0: 12,
            type1: 0,
            type2: 0,
            type3: 0,
            teamIndex: -1,
            spawnTimeSeconds: 30,
            effectiveSpawnTimeSeconds: 30,
            position: { x: 0, y: 0, z: 0 },
            facing: 0,
            itmcDatum: 1,
            collection: {
              datum: 1,
              tagIndex: 1,
              name: "overshield",
              spawnTimeSeconds: 30,
              permutations: [
                { weight: 1, itemClass: "eqip", itemDatum: 0xe61b04a7, itemName: "os", kind: "overshield" },
              ],
            },
          },
        ],
      },
    });
    const p = world.spawnPlayer(0, "Chief", 0);
    p.floorZ = 0;
    p.position = { x: 0, y: 0, z: 0 };

    // First tick triggers pickup (sets 60-tick charge)
    world.tick();
    assert.equal(p.overshieldChargeTicks, OVERSHIELD_CHARGE_TICKS);
    assert.ok((p.damageFlags & 0x10) !== 0);

    // Full immunity while charging
    const beforeShield = p.shieldVitality;
    const beforeBody = p.bodyVitality;
    world.applyDamage(p, 500, { cause: "rocket" });
    assert.equal(p.shieldVitality, beforeShield);
    assert.equal(p.bodyVitality, beforeBody);
    assert.equal(p.dead, false);

    // Complete 60-tick charge -> reaches 3.0
    for (let i = 0; i < OVERSHIELD_CHARGE_TICKS; i++) {
      world.tick();
    }
    assert.equal(p.overshieldChargeTicks, 0);
    assert.equal(p.damageFlags & 0x10, 0);
    assert.ok(Math.abs(p.shieldVitality - OVERSHIELD_MAX_VITALITY) < 1e-4);
    assert.ok(Math.abs(OVERSHIELD_CHARGE_PER_TICK - 1 / 30) < 1e-6);

    // Decay at 1/1350 per tick (2700 ticks from 3.0 -> 1.0)
    assert.ok(Math.abs(OVERSHIELD_DECAY_PER_TICK - 1 / 1350) < 1e-7);
    const startDecay = p.shieldVitality;
    world.tick();
    assert.ok(Math.abs(startDecay - p.shieldVitality - OVERSHIELD_DECAY_PER_TICK) < 1e-5);
  });

  it("applies Active Camo 1/120 recovery and jpt!+0x1e0 break", () => {
    const world = new WorldState();
    const p = world.spawnPlayer(0, "Ghost", 0);
    p.camoTimer = ACTIVE_CAMO_DURATION_TICKS;
    p.camoLevel = 1.0;
    p.camoVisibility = 0.05;

    const pistolDmg = DEFAULT_COMBAT_CONFIG.damageEffects["weapons\\pistol\\bullet"];
    world.applyDamage(p, 10, { cause: "bullet", damageEffect: pistolDmg });
    assert.ok(Math.abs(p.camoLevel - (1.0 - 0.45)) < 1e-4);
    assert.ok(p.camoVisibility > 0.4);

    const beforeLevel = p.camoLevel;
    world.tick();
    assert.ok(Math.abs(p.camoLevel - (beforeLevel + ACTIVE_CAMO_RECOVERY_PER_TICK)) < 1e-5);
  });

  it("steers Plasma Pistol charged bolt toward nearest live enemy in front hemisphere", () => {
    const world = new WorldState(null, { teamPlay: true });
    const shooter = world.spawnPlayer(0, "Shooter", 0);
    shooter.position = { x: 0, y: 0, z: 0 };
    const enemy = world.spawnPlayer(1, "Enemy", 1);
    enemy.position = { x: 10, y: 3, z: 0 };
    const behind = world.spawnPlayer(2, "Behind", 1);
    behind.position = { x: -5, y: 0, z: 0 };

    const ppCharged: ProjectileDef =
      DEFAULT_COMBAT_CONFIG.projectiles["weapons\\plasma pistol\\charged bolt"];
    world.activeProjectiles.push({
      id: 9001,
      ownerIndex: 0,
      def: ppCharged,
      position: { x: 0, y: 0, z: 0.5 },
      velocity: { x: 0.5, y: 0, z: 0 },
      ageTicks: 0,
      fuseTicks: -1,
      bounced: false,
      stuckToPlayerIndex: null,
      stuckOffset: { x: 0, y: 0, z: 0 },
    });

    world.stepProjectiles();
    const proj = world.activeProjectiles[0];
    assert.ok(proj, "projectile should still be alive");
    assert.ok(proj.velocity.y > 0, "expected homing bolt to steer toward +Y enemy in front hemisphere");
  });

  it("chain-detonates un-detonated grenades within an explosion's splash radius", () => {
    const world = new WorldState();
    const fragDef = DEFAULT_COMBAT_CONFIG.projectiles["weapons\\frag grenade\\frag grenade"];
    world.activeProjectiles.push(
      {
        id: 101,
        ownerIndex: 0,
        def: fragDef,
        position: { x: 0, y: 0, z: 0.1 },
        velocity: { x: 0, y: 0, z: 0 },
        ageTicks: 0,
        fuseTicks: 1, // detonates this tick
        bounced: true,
        stuckToPlayerIndex: null,
        stuckOffset: { x: 0, y: 0, z: 0 },
      },
      {
        id: 102,
        ownerIndex: 0,
        def: fragDef,
        position: { x: 1.5, y: 0, z: 0.1 }, // inside 2.5 wu frag radius
        velocity: { x: 0, y: 0, z: 0 },
        ageTicks: 0,
        fuseTicks: 15, // would not normally detonate yet
        bounced: true,
        stuckToPlayerIndex: null,
        stuckOffset: { x: 0, y: 0, z: 0 },
      },
    );

    world.stepProjectiles();
    assert.equal(world.activeProjectiles.length, 0);
    const detonations = world.drainEvents().filter((e) => e.type === "projectile_detonated");
    const ids = detonations.map((d) => d.projectileId).sort((a, b) => a - b);
    assert.deepEqual(ids, [101, 102]);
  });
});

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseBitstreamHeader } from "../src/net/bitstream.js";
import {
  DEFAULT_DISTANCE_DAMAGE_DEF_ID,
  DEFAULT_FALLING_DAMAGE_DEF_ID,
  HUD_EVENT_NONE_HANDLE,
  HUD_EVENT_SUICIDE,
  MSG_DAMAGE_EVENT,
  MSG_HUD_GAME_EVENT,
  MSG_UNIT_STATE_UPDATE,
  decodeDamageEvent0b,
  decodeHudGameEvent18,
  decodeUnitStateUpdate0c,
  encodeDamageEvent0b,
  encodeHudGameEvent18,
  encodeUnitStateUpdate0c,
} from "../src/game/messages.js";
import { WorldState, type DamageCause } from "../src/game/world.js";

describe("Damage, Vitality & HUD Event Bitstream Codecs", () => {
  it("0x0b (damage event) round-trips all 6 fields (209 body bits -> 29 bytes)", () => {
    const pkt = encodeDamageEvent0b({
      damageDefinition: DEFAULT_FALLING_DAMAGE_DEF_ID,
      objectIndex: 42,
      flags: 0xa5,
      direction: { x: 0.25, y: -0.5, z: -0.75 },
      scale: 0.625,
      amount: 72.5,
    });
    // 12 (frame hdr) + 7 (msg hdr) + 209 (body) = 228 bits -> ceil(228/8) = 29 bytes
    assert.equal(pkt.length, 29);
    const hdr = parseBitstreamHeader(pkt);
    assert.ok(hdr);
    assert.equal(hdr.messageType, MSG_DAMAGE_EVENT);
    assert.equal(hdr.headerFlag, 0);

    const decoded = decodeDamageEvent0b(pkt);
    assert.ok(decoded);
    assert.equal(decoded.damageDefinition, DEFAULT_FALLING_DAMAGE_DEF_ID);
    assert.equal(decoded.objectIndex, 42);
    assert.equal(decoded.flags, 0xa5);
    assert.ok(Math.abs(decoded.direction.x - 0.25) < 1e-6);
    assert.ok(Math.abs(decoded.direction.y - -0.5) < 1e-6);
    assert.ok(Math.abs(decoded.direction.z - -0.75) < 1e-6);
    assert.ok(Math.abs(decoded.scale - 0.625) < 1e-6);
    assert.ok(Math.abs(decoded.amount - 72.5) < 1e-6);

    // Distance damage default check
    const pkt2 = encodeDamageEvent0b({
      damageDefinition: DEFAULT_DISTANCE_DAMAGE_DEF_ID,
      objectIndex: 511,
    });
    const decoded2 = decodeDamageEvent0b(pkt2);
    assert.ok(decoded2);
    assert.equal(decoded2.damageDefinition, DEFAULT_DISTANCE_DAMAGE_DEF_ID);
    assert.equal(decoded2.objectIndex, 511);
  });

  it("0x0c (unit state update) round-trips all 12 fields (160 body bits -> 23 bytes)", () => {
    const pkt = encodeUnitStateUpdate0c({
      objectIndex: 17,
      hasReaction: true,
      isDead: false,
      isStaggered: true,
      isHeavyHit: false,
      flag4: true,
      shieldDepleted: true,
      noDirection: false,
      regionIndex: 0x1234,
      bodyVitality: 0.75,
      shieldVitality: 0.125,
      dirY: -0.25,
      damageFlags: 0x0000000c,
    });
    // 12 (frame hdr) + 7 (msg hdr) + 160 (body) = 179 bits -> ceil(179/8) = 23 bytes
    assert.equal(pkt.length, 23);
    const hdr = parseBitstreamHeader(pkt);
    assert.ok(hdr);
    assert.equal(hdr.messageType, MSG_UNIT_STATE_UPDATE);
    assert.equal(hdr.headerFlag, 0);

    const decoded = decodeUnitStateUpdate0c(pkt);
    assert.ok(decoded);
    assert.equal(decoded.objectIndex, 17);
    assert.equal(decoded.hasReaction, true);
    assert.equal(decoded.isDead, false);
    assert.equal(decoded.isStaggered, true);
    assert.equal(decoded.isHeavyHit, false);
    assert.equal(decoded.flag4, true);
    assert.equal(decoded.shieldDepleted, true);
    assert.equal(decoded.noDirection, false);
    assert.equal(decoded.regionIndex, 0x1234);
    assert.ok(Math.abs(decoded.bodyVitality - 0.75) < 1e-6);
    assert.ok(Math.abs(decoded.shieldVitality - 0.125) < 1e-6);
    assert.ok(Math.abs(decoded.dirY - -0.25) < 1e-6);
    assert.equal(decoded.damageFlags, 0x0000000c);
  });

  it("0x18 (HUD game event) round-trips all 3 fields (69 body bits -> 11 bytes)", () => {
    const pkt = encodeHudGameEvent18({
      playerIndex: 1,
      eventId: HUD_EVENT_SUICIDE,
      targetHandle: HUD_EVENT_NONE_HANDLE,
    });
    // 12 (frame hdr) + 7 (msg hdr) + 69 (body) = 88 bits -> 11 bytes exactly
    assert.equal(pkt.length, 11);
    const hdr = parseBitstreamHeader(pkt);
    assert.ok(hdr);
    assert.equal(hdr.messageType, MSG_HUD_GAME_EVENT);
    assert.equal(hdr.headerFlag, 0);

    const decoded = decodeHudGameEvent18(pkt);
    assert.ok(decoded);
    assert.equal(decoded.playerIndex, 1);
    assert.equal(decoded.eventId, HUD_EVENT_SUICIDE);
    assert.equal(decoded.targetHandle, HUD_EVENT_NONE_HANDLE);
  });
});

describe("WorldState Damage, Shield Recharge, Death & Respawn Events", () => {
  it("emits ordered damaged, periodic vitality recharge, died, and respawned events with reset 0x23 baseline", () => {
    const hookLog: string[] = [];
    const world = new WorldState(null, {
      respawnDelayTicks: 10,
      onPlayerDamaged: (_p, raw, shield, body, cause: DamageCause) => {
        hookLog.push(`damaged:${cause}:${raw.toFixed(1)}:${shield.toFixed(2)}:${body.toFixed(2)}`);
      },
      onPlayerDied: (_p, cause: DamageCause) => {
        hookLog.push(`died:${cause}`);
      },
      onPlayerRespawned: (_p, newUnitHandle) => {
        hookLog.push(`respawned:${newUnitHandle}`);
      },
    });

    const p = world.spawnPlayer(0, "Chief", 0);
    const initialObjectIndex = p.objectIndex;

    // 1. Non-lethal fall landing (impact velocity just above fallDamageMinVelPerTick = 0.1462569)
    p.airborne = true;
    p.position.z = p.floorZ + 0.05;
    p.vz = -0.16;
    world.stepPlayer(0);

    const dmgEvents = world.drainEvents();
    assert.equal(dmgEvents.length, 1);
    assert.equal(dmgEvents[0].type, "damaged");
    assert.equal(dmgEvents[0].cause, "fall");
    assert.ok(dmgEvents[0].shieldVitality < 1.0);
    assert.equal(dmgEvents[0].bodyVitality, 1.0);
    assert.equal(p.dead, false);

    // 2. Step through shield recharge delay + recharge time
    const totalRechargeTicks =
      world.physics.shieldRechargeDelayTicks + world.physics.shieldRechargeTimeTicks + 5;
    const vitalityEvents = [];
    for (let i = 0; i < totalRechargeTicks; i++) {
      world.stepPlayer(0);
      for (const ev of world.drainEvents()) {
        if (ev.type === "vitality") {
          vitalityEvents.push(ev);
        }
      }
    }
    assert.ok(vitalityEvents.length >= 2, "expected periodic shield recharge vitality events");
    const lastVit = vitalityEvents[vitalityEvents.length - 1];
    assert.equal(lastVit.shieldVitality, 1.0);
    assert.equal(lastVit.bodyVitality, 1.0);

    // Idle ticks after full recharge must not emit vitality spam
    for (let i = 0; i < 20; i++) {
      world.stepPlayer(0);
    }
    assert.equal(world.drainEvents().length, 0);

    // 3. Fatal drop from height
    p.updateId = 25;
    p.prevUpdateId = 24;
    p.airborne = true;
    p.position.x = 123.0;
    p.position.y = -45.0;
    p.position.z = p.floorZ + 0.05;
    p.vz = -0.35;
    world.stepPlayer(0);

    const deathEvents = world.drainEvents();
    assert.equal(deathEvents.length, 2);
    assert.equal(deathEvents[0].type, "damaged");
    assert.equal(deathEvents[0].cause, "fall");
    assert.equal(deathEvents[1].type, "died");
    assert.equal(deathEvents[1].cause, "fall");
    assert.equal(deathEvents[1].deaths, 1);
    assert.equal(deathEvents[1].suicides, 1);
    assert.equal(p.dead, true);

    // 4. Advance through FUN_0045bba0 clamped respawn timer (including suicide penalty)
    const respawnEvents = [];
    const waitTicks = p.respawnTimer;
    for (let i = 0; i < waitTicks; i++) {
      world.stepPlayer(0);
      for (const ev of world.drainEvents()) {
        respawnEvents.push(ev);
      }
    }
    assert.equal(respawnEvents.length, 1);
    const resp = respawnEvents[0];
    assert.equal(resp.type, "respawned");
    assert.equal(resp.oldObjectIndex, initialObjectIndex);
    assert.notEqual(resp.newObjectIndex, initialObjectIndex);
    assert.equal(p.objectIndex, resp.newObjectIndex);
    assert.equal(p.dead, false);
    assert.equal(p.bodyVitality, 1.0);
    assert.equal(p.shieldVitality, 1.0);

    // Verify 0x23 reconciliation baseline was reset to spawn point & current updateId
    assert.equal(p.prevUpdateId, p.updateId);
    assert.equal(p.prevPosition.x, resp.spawnPoint.x);
    assert.equal(p.prevPosition.y, resp.spawnPoint.y);
    assert.equal(p.prevPosition.z, resp.spawnPoint.z);

    // Verify callback hooks fired in exact order
    assert.equal(hookLog.length, 4);
    assert.ok(hookLog[0].startsWith("damaged:fall:"));
    assert.ok(hookLog[1].startsWith("damaged:fall:"));
    assert.equal(hookLog[2], "died:fall");
    assert.equal(hookLog[3], `respawned:${resp.newObjectIndex}`);
  });
});

import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";
import {
  decodeChat0f,
  decodeClientInput0d,
  encodeChat0f,
  encodeLocalPlayerPos23,
  encodeMotd36,
  encodePlayerAdd07,
  encodePlayerStats15,
  encodePlayerUnitBind08,
  encodeRemotePlayerActionUpdate26,
  encodeRemotePlayerState29,
  encodeSlayerScoreboard10,
  encodeUnitCreate1d,
  MSG_CLIENT_INPUT,
  MSG_HUD_CHAT,
  MSG_LOCAL_PLAYER_POS,
  MSG_PLAYER_UNIT_BIND,
  MSG_REMOTE_PLAYER_ACTION_UPDATE,
  MSG_REMOTE_PLAYER_STATE,
  MSG_UNIT_CREATE,
} from "../src/game/messages.js";
import {
  clipVelocityAgainstPlanes,
  DEFAULT_BIPED_RADIUS,
  makeCeilingTri,
  makeWallTri,
  SbspFloorSampler,
  type CeilingTri,
  type WallTri,
} from "../src/game/bsp.js";
import {
  AIR_ACCEL_PER_TICK,
  computeSlopeSpeedScale,
  CROUCH_HEIGHT,
  CROUCH_SPEED_MULT,
  CROUCH_TRANSITION_PER_TICK,
  CROUCHING_CAMERA_HEIGHT,
  GRAVITY_PER_TICK_SQ,
  GROUND_STICK_BIAS,
  HARD_LANDING_MAX_DURATION_TICKS,
  HARD_LANDING_VELOCITY,
  JUMP_VELOCITY_PER_TICK,
  MAX_FALL_VELOCITY,
  RUN_BACKWARD_SPEED,
  RUN_FORWARD_SPEED,
  RUN_SIDEWAYS_SPEED,
  SNEAK_ACCEL_PER_TICK,
  SNEAK_BACKWARD_SPEED,
  SNEAK_FORWARD_SPEED,
  SNEAK_SIDEWAYS_SPEED,
  SOFT_LANDING_MAX_DURATION_TICKS,
  SOFT_LANDING_VELOCITY,
  STANDING_CAMERA_HEIGHT,
  STANDING_HEIGHT,
  WALK_SPEED_PER_TICK,
  WorldState,
} from "../src/game/world.js";
import { BitReader, BitWriter, frameBitstreamPacket, parseBitstreamHeader } from "../src/net/bitstream.js";
import {
  CONTROL_FLAG_CROUCH,
  CONTROL_FLAG_JUMP,
  CONTROL_FLAG_PRIMARY_TRIGGER,
  CONTROL_FLAG_RELOAD,
  readControlFlags,
  readDigitalThrottle,
  readGrenadeCounts,
  readLocalityPosition,
  readNormal8,
  readObjectChangeColors,
  readPoint3d,
  readTranslationalVelocity,
  writeControlFlags,
  writeDigitalThrottle,
  writeGrenadeCounts,
  writeLocalityPosition,
  writeNormal8,
  writeObjectChangeColors,
  writePoint3d,
  writeTranslationalVelocity,
} from "../src/net/codecs.js";

describe("Phase 3: Bitstream Field Codecs", () => {
  it("round-trips fixed_width_normal_8bit (40b PC mode: 20b+20b)", () => {
    const src = { x: 0.6, y: 0.8, z: 0.0 };
    const w = new BitWriter();
    writeNormal8(w, src);
    assert.equal(w.bitLength, 40);

    const r = new BitReader(w.toBuffer());
    const dst = readNormal8(r);
    assert.ok(Math.abs(dst.x - src.x) < 0.001, `x=${dst.x}`);
    assert.ok(Math.abs(dst.y - src.y) < 0.001, `y=${dst.y}`);
    assert.ok(Math.abs(dst.z - src.z) < 0.001, `z=${dst.z}`);

    // Verify up = (0, 0, 1) encodes to 40 zero bits (matches haloceded.exe frame 16)
    const wUp = new BitWriter();
    writeNormal8(wUp, { x: 0, y: 0, z: 1 });
    const rUp = new BitReader(wUp.toBuffer());
    assert.equal(rUp.readBits(20), 0);
    assert.equal(rUp.readBits(20), 0);

    // Verify forward = (1, 0, 0) has low 20 bits = 0x7ffff (elevation = pi/2)
    const wFwd = new BitWriter();
    writeNormal8(wFwd, { x: 1, y: 0, z: 0 });
    const rFwd = new BitReader(wFwd.toBuffer());
    assert.equal(rFwd.readBits(20), 0x7ffff);
  });

  it("round-trips translational_velocity (1b zero preset and 1+48b non-zero)", () => {
    const wZero = new BitWriter();
    writeTranslationalVelocity(wZero, { x: 0, y: 0, z: 0 });
    assert.equal(wZero.bitLength, 1);
    assert.deepEqual(readTranslationalVelocity(new BitReader(wZero.toBuffer())), {
      x: 0,
      y: 0,
      z: 0,
    });

    const src = { x: 12.5, y: -45.25, z: 0.0 };
    const w = new BitWriter();
    writeTranslationalVelocity(w, src);
    assert.equal(w.bitLength, 49);

    const r = new BitReader(w.toBuffer());
    const dst = readTranslationalVelocity(r);
    assert.ok(Math.abs(dst.x - src.x) < 0.01);
    assert.ok(Math.abs(dst.y - src.y) < 0.01);
    assert.ok(Math.abs(dst.z - src.z) < 0.01);
  });

  it("round-trips locality_reference_position (75b absolute and 1+30b delta)", () => {
    const base = { x: 65.0, y: -120.0, z: 2.0 };
    const wAbs = new BitWriter();
    writeLocalityPosition(wAbs, base, null);
    assert.equal(wAbs.bitLength, 75);
    const decodedAbs = readLocalityPosition(new BitReader(wAbs.toBuffer()), null);
    assert.ok(Math.abs(decodedAbs.x - base.x) < 0.001);
    assert.ok(Math.abs(decodedAbs.y - base.y) < 0.001);
    assert.ok(Math.abs(decodedAbs.z - base.z) < 0.001);

    const near = { x: 67.5, y: -123.25, z: 2.5 };
    const wDelta = new BitWriter();
    writeLocalityPosition(wDelta, near, base);
    assert.equal(wDelta.bitLength, 31);
    const decodedDelta = readLocalityPosition(new BitReader(wDelta.toBuffer()), base);
    assert.ok(Math.abs(decodedDelta.x - near.x) < 0.05);
    assert.ok(Math.abs(decodedDelta.y - near.y) < 0.05);
    assert.ok(Math.abs(decodedDelta.z - near.z) < 0.05);
  });

  it("round-trips digital_throttle (4b) and control_flags (10b)", () => {
    const throttle = { forward: true, back: false, left: true, right: false };
    const flags =
      CONTROL_FLAG_CROUCH |
      CONTROL_FLAG_JUMP |
      CONTROL_FLAG_RELOAD |
      CONTROL_FLAG_PRIMARY_TRIGGER;

    const w = new BitWriter();
    writeDigitalThrottle(w, throttle);
    assert.equal(w.bitLength, 4);
    writeControlFlags(w, flags);
    assert.equal(w.bitLength, 14);
    writeGrenadeCounts(w, { frag: 2, plasma: 3 });
    assert.equal(w.bitLength, 20);
    writeObjectChangeColors(w);
    assert.equal(w.bitLength, 20 + 384);

    const r = new BitReader(w.toBuffer());
    assert.deepEqual(readDigitalThrottle(r), throttle);
    assert.equal(readControlFlags(r), flags);
    assert.deepEqual(readGrenadeCounts(r), { frag: 2, plasma: 3 });
    assert.equal(readObjectChangeColors(r).length, 12);
  });

  it("round-trips point3d IEEE-754 float32 at unaligned bit offsets (matches FUN_004d2ff0)", () => {
    const src = { x: 98.493, y: -157.639, z: 1.705 };
    for (const padBits of [0, 1, 3, 5, 7]) {
      const w = new BitWriter();
      if (padBits > 0) w.writeBits(0x55, padBits);
      writePoint3d(w, src);
      assert.equal(w.bitLength, padBits + 96);

      const r = new BitReader(w.toBuffer());
      if (padBits > 0) r.readBits(padBits);
      const dst = readPoint3d(r);
      assert.ok(Math.abs(dst.x - src.x) < 1e-4, `pad=${padBits} x=${dst.x}`);
      assert.ok(Math.abs(dst.y - src.y) < 1e-4, `pad=${padBits} y=${dst.y}`);
      assert.ok(Math.abs(dst.z - src.z) < 1e-4, `pad=${padBits} z=${dst.z}`);
    }
  });
});

describe("Phase 3: Bitstream Messages", () => {
  it("decodes 0x0d client input with header_flag = 0 (full)", () => {
    const pkt = frameBitstreamPacket(0x0d, 0, (w) => {
      w.writeBits(17, 6); // H_0D update_id
      w.writeBits(5, 5); // update_tick_count
      writeControlFlags(w, CONTROL_FLAG_JUMP | CONTROL_FLAG_PRIMARY_TRIGGER);
      w.writeFloat32(1.25); // yaw
      w.writeFloat32(-0.5); // pitch
      writeDigitalThrottle(w, { forward: true, back: false, left: false, right: true });
      w.writeBit(1); // fixed_width_1bit
      w.writeBits(2, 3); // weapon_index
      w.writeBits(1, 2); // grenade_index
      w.writeUint16(0x1234); // field8
    });

    const decoded = decodeClientInput0d(pkt);
    assert.ok(decoded !== null);
    assert.equal(decoded.updateId, 17);
    assert.equal(decoded.updateTickCount, 5);
    assert.equal(decoded.controlFlags, CONTROL_FLAG_JUMP | CONTROL_FLAG_PRIMARY_TRIGGER);
    assert.ok(Math.abs((decoded.yaw ?? 0) - 1.25) < 1e-5);
    assert.ok(Math.abs((decoded.pitch ?? 0) - -0.5) < 1e-5);
    assert.deepEqual(decoded.digitalThrottle, {
      forward: true,
      back: false,
      left: false,
      right: true,
    });
    assert.equal(decoded.fixed1Bit, 1);
    assert.equal(decoded.weaponIndex, 2);
    assert.equal(decoded.grenadeIndex, 1);
    assert.equal(decoded.field8, 0x1234);
  });

  it("decodes 0x0d client input with header_flag = 1 (9-bit presence mask)", () => {
    // Only yaw (bit 2) and digital_throttle (bit 4) present
    const mask = (1 << 2) | (1 << 4);
    const pkt = frameBitstreamPacket(0x0d, 1, (w) => {
      w.writeBits(mask, 9);
      w.writeBits(42, 6); // H_0D update_id
      w.writeFloat32(2.5); // yaw
      writeDigitalThrottle(w, { forward: true, back: false, left: false, right: false });
    });

    const decoded = decodeClientInput0d(pkt);
    assert.ok(decoded !== null);
    assert.equal(decoded.updateId, 42);
    assert.equal(decoded.updateTickCount, undefined);
    assert.ok(Math.abs((decoded.yaw ?? 0) - 2.5) < 1e-5);
    assert.deepEqual(decoded.digitalThrottle, {
      forward: true,
      back: false,
      left: false,
      right: false,
    });
    assert.equal(decoded.weaponIndex, undefined);
  });

  it("serializes 0x1d, 0x08, 0x23, and 0x29 with valid headers", () => {
    const u1d = encodeUnitCreate1d({
      objectIndex: 7,
      playerIndex: 0,
      position: { x: 65, y: -120, z: 2 },
    });
    const h1d = parseBitstreamHeader(u1d);
    assert.ok(h1d);
    assert.equal(h1d.messageType, MSG_UNIT_CREATE);
    assert.equal(h1d.headerFlag, 0);

    const b08 = encodePlayerUnitBind08({
      playerIndex: 0,
      bipedObjectIndex: 7,
    });
    const h08 = parseBitstreamHeader(b08);
    assert.ok(h08);
    assert.equal(h08.messageType, MSG_PLAYER_UNIT_BIND);
    assert.equal(h08.reader.readBits(5), 0); // player_index
    assert.equal(h08.reader.readBits(9), 7); // biped_obj
    assert.equal(h08.reader.readUint32(), 0); // field2
    assert.equal(h08.reader.readBits(9), 0); // parent_obj (0 = none)
    assert.equal(h08.reader.readUint16(), 0xffff); // seat index (0xffff = none)
    for (let i = 0; i < 4; i++) {
      assert.equal(h08.reader.readBits(9), 0); // weapon_objs[i] (0 = none)
    }
    assert.equal(h08.reader.readUint16(), 0xffff); // active_weapon_idx (0xffff = unarmed)
    assert.equal(h08.reader.readUint16(), 0); // field7
    assert.equal(h08.reader.readUint16(), 0); // field8

    const p23 = encodeLocalPlayerPos23(3, 19, { x: 65.5, y: -119.25, z: 2.0 });
    const h23 = parseBitstreamHeader(p23);
    assert.ok(h23);
    assert.equal(h23.messageType, MSG_LOCAL_PLAYER_POS);
    assert.equal(h23.reader.readBits(5), 3);
    assert.equal(h23.reader.readBits(6), 19);
    const pos = readPoint3d(h23.reader);
    assert.ok(Math.abs(pos.x - 65.5) < 1e-4);
    assert.ok(Math.abs(pos.y - -119.25) < 1e-4);
    assert.ok(Math.abs(pos.z - 2.0) < 1e-4);

    const r29 = encodeRemotePlayerState29({
      playerIndex: 1,
      updateId: 12,
      baselineId: 0,
      remoteSeq: 9,
      updateTickCount: 4,
      controlFlags: CONTROL_FLAG_CROUCH,
      aimNormal: { x: 1, y: 0, z: 0 },
      digitalThrottle: { forward: true, back: false, left: false, right: false },
      weaponIndex: 0,
      grenadeIndex: 0,
      position: { x: 68.0, y: -120.0, z: 2.0 },
    });
    const h29 = parseBitstreamHeader(r29);
    assert.ok(h29);
    assert.equal(h29.messageType, MSG_REMOTE_PLAYER_STATE);
    assert.equal(h29.reader.readBits(5), 1);
    assert.equal(h29.reader.readBits(6), 12);
    assert.equal(h29.reader.readBits(3), 0);
    assert.equal(h29.reader.readBits(4), 9);
  });

  it("sets frameLength equal to framed buffer length for 0x07, 0x08, 0x10, 0x15, 0x1d, 0x23, and 0x36", () => {
    const packets: Array<[string, Buffer, number?]> = [
      [
        "0x07",
        encodePlayerAdd07({
          machineSlot: 0,
          playerDatum: 0xe1000000,
          playerIndex: 1,
          playerInfo: 0,
        }),
        12,
      ],
      [
        "0x08",
        encodePlayerUnitBind08({
          playerIndex: 1,
          bipedObjectIndex: 1,
        }),
        22,
      ],
      ["0x10", encodeSlayerScoreboard10(), undefined],
      ["0x15", encodePlayerStats15({ playerIndex: 1 }), undefined],
      [
        "0x1d",
        encodeUnitCreate1d({
          objectIndex: 1,
          playerIndex: 1,
          position: { x: 65, y: -120, z: 2 },
        }),
        undefined,
      ],
      ["0x23", encodeLocalPlayerPos23(0, 0, { x: 65, y: -120, z: 2 }), undefined],
      ["0x36", encodeMotd36("Welcome"), undefined],
    ];

    for (const [label, buf, expectedLen] of packets) {
      const hdr = parseBitstreamHeader(buf);
      assert.ok(hdr, `${label}: failed to parse bitstream header`);
      assert.equal(hdr.frameLength, buf.length, `${label}: frameLength=${hdr.frameLength} !== buf.length=${buf.length}`);
      if (expectedLen !== undefined) {
        assert.equal(buf.length, expectedLen, `${label}: unexpected buffer length`);
      }
    }
  });

  it("encodes 0x15 player stats with default speed multiplier 1.0f and field14 0xffffffff", () => {
    const buf = encodePlayerStats15({ playerIndex: 1 });
    const hdr = parseBitstreamHeader(buf);
    assert.ok(hdr);
    assert.equal(hdr.messageType, 0x15);
    assert.equal(hdr.headerFlag, 0);
    assert.equal(hdr.reader.readBits(5), 1);
    for (let i = 0; i < 14; i++) {
      assert.equal(hdr.reader.readUint16(), 0);
    }
    assert.equal(hdr.reader.readUint32(), 0xffffffff);
    assert.equal(hdr.reader.readBoolean(), false);
    assert.equal(hdr.reader.readFloat32(), 1.0);

    const custom = encodePlayerStats15({
      playerIndex: 2,
      field14: 0x12345678,
      flag: true,
      realVal: 1.25,
    });
    const ch = parseBitstreamHeader(custom);
    assert.ok(ch);
    assert.equal(ch.reader.readBits(5), 2);
    for (let i = 0; i < 14; i++) {
      assert.equal(ch.reader.readUint16(), 0);
    }
    assert.equal(ch.reader.readUint32(), 0x12345678);
    assert.equal(ch.reader.readBoolean(), true);
    assert.equal(ch.reader.readFloat32(), 1.25);
  });

  it("round-trips 0x0f chat message", () => {
    const pkt = encodeChat0f(0, 2, "Hello Halo CE!");
    const h = parseBitstreamHeader(pkt);
    assert.ok(h);
    assert.equal(h.messageType, MSG_HUD_CHAT);
    assert.equal(h.headerFlag, 0);

    const decoded = decodeChat0f(pkt);
    assert.deepEqual(decoded, {
      channel: 0,
      senderPlayerIndex: 2,
      message: "Hello Halo CE!",
    });
  });

  it("round-trips encodeUnitCreate1d and encodeLocalPlayerPos23 for (98.493, -157.639, 1.705)", () => {
    const spawn = { x: 98.493, y: -157.639, z: 1.705 };
    const f32 = (v: number) => Math.fround(v);

    const u1d = encodeUnitCreate1d({
      objectIndex: 1,
      playerIndex: 0,
      position: spawn,
    });
    const h1d = parseBitstreamHeader(u1d);
    assert.ok(h1d);
    assert.equal(h1d.messageType, MSG_UNIT_CREATE);
    assert.equal(h1d.headerFlag, 0);

    const r1 = h1d.reader;
    const definitionIndex = r1.readUint32();
    const objectIndex = r1.readBits(9);
    const field2 = r1.readUint16();
    const playerIndex = r1.readBits(5);
    const parentObjectIndex = r1.readBits(9);
    const facing = readNormal8(r1);
    const aim = readNormal8(r1);
    const changeColors = readObjectChangeColors(r1);
    const flag8 = r1.readBoolean();
    const field9 = r1.readBits(6);
    const field10 = r1.readUint8();
    const pos1d = readPoint3d(r1);
    const vel1d = readTranslationalVelocity(r1);
    const grenades = readGrenadeCounts(r1);
    const weaponIndex = r1.readBits(3);
    const shieldRaw = r1.readBits(6);
    const flag16 = r1.readBoolean();

    assert.equal(definitionIndex, 0xe2070093);
    assert.equal(objectIndex, 1);
    assert.equal(field2, 0);
    assert.equal(playerIndex, 0);
    assert.equal(parentObjectIndex, 0);
    assert.ok(Math.abs(Math.hypot(facing.x, facing.y, facing.z) - 1.0) < 0.05);
    assert.ok(Math.abs(Math.hypot(aim.x, aim.y, aim.z) - 1.0) < 0.05);
    assert.ok(aim.z > 0.95, `expected up.z ~ 1.0, got ${aim.z}`);
    const dot = facing.x * aim.x + facing.y * aim.y + facing.z * aim.z;
    assert.ok(Math.abs(dot) < 0.05, `expected forward and up orthogonal, dot=${dot}`);
    assert.equal(changeColors.length, 12);
    assert.equal(flag8, false);
    assert.equal(field9, 0);
    assert.equal(field10, 0);
    assert.equal(pos1d.x, f32(spawn.x));
    assert.equal(pos1d.y, f32(spawn.y));
    assert.equal(pos1d.z, f32(spawn.z));
    assert.ok(Math.abs(vel1d.x) < 0.01 && Math.abs(vel1d.y) < 0.01 && Math.abs(vel1d.z) < 0.01);
    assert.deepEqual(grenades, { frag: 2, plasma: 2 });
    assert.equal(weaponIndex, 7);
    assert.equal(shieldRaw, 0x15);
    assert.equal((shieldRaw / 63) * 3.0, 1.0);
    assert.equal(flag16, false);

    const p23 = encodeLocalPlayerPos23(3, 19, spawn);
    const h23 = parseBitstreamHeader(p23);
    assert.ok(h23);
    assert.equal(h23.messageType, MSG_LOCAL_PLAYER_POS);
    assert.equal(h23.reader.readBits(5), 3);
    assert.equal(h23.reader.readBits(6), 19);
    const pos23 = readPoint3d(h23.reader);
    assert.equal(pos23.x, f32(spawn.x));
    assert.equal(pos23.y, f32(spawn.y));
    assert.equal(pos23.z, f32(spawn.z));
  });
});

describe("Phase 3: WorldState 0x0d -> 0x23 movement", () => {
  it("latches digitalThrottle across header_flag=1 delta packets and emits updated 0x23", () => {
    const world = new WorldState();
    const p = world.spawnPlayer(0, "Chief", 0);
    const startX = p.position.x;
    const startY = p.position.y;
    const startZ = p.position.z;
    const yaw = Math.PI / 3; // 60 degrees

    // Full header_flag=0 packet pressing W (forward) with updateId=10
    const full0d = frameBitstreamPacket(MSG_CLIENT_INPUT, 0, (w) => {
      w.writeBits(10, 6); // update_id
      w.writeBits(1, 5); // update_tick_count
      writeControlFlags(w, 0);
      w.writeFloat32(yaw);
      w.writeFloat32(0); // pitch
      writeDigitalThrottle(w, { forward: true, back: false, left: false, right: false });
      w.writeBit(0);
      w.writeBits(0, 3);
      w.writeBits(0, 2);
      w.writeUint16(0);
    });

    const decodedFull = decodeClientInput0d(full0d);
    assert.ok(decodedFull);
    world.applyInput(0, decodedFull);
    world.tick();

    // Two header_flag=1 delta packets omitting digitalThrottle (mask = 0x004: yaw only)
    for (let i = 1; i <= 2; i++) {
      const updateId = 10 + i;
      const delta0d = frameBitstreamPacket(MSG_CLIENT_INPUT, 1, (w) => {
        w.writeBits(1 << 2, 9); // mask: yaw only
        w.writeBits(updateId, 6);
        w.writeFloat32(yaw);
      });
      const decodedDelta = decodeClientInput0d(delta0d);
      assert.ok(decodedDelta);
      assert.equal(decodedDelta.digitalThrottle, undefined);
      world.applyInput(0, decodedDelta);
      world.tick();
    }

    const accel = 0.32 / 30;
    const expectedDist = (1 + 2 + 3) * accel;
    assert.ok(
      Math.abs(p.position.x - (startX + Math.cos(yaw) * expectedDist)) < 1e-4,
      `x mismatch: ${p.position.x}`,
    );
    assert.ok(
      Math.abs(p.position.y - (startY + Math.sin(yaw) * expectedDist)) < 1e-4,
      `y mismatch: ${p.position.y}`,
    );
    assert.equal(p.position.z, Math.fround(startZ));
    assert.equal(p.localSeq, 0);
    assert.equal(p.updateId, 12);
    assert.equal(p.prevUpdateId, 11);
    assert.equal(world.consumeLocalPos23Update(0), null);

    // Advance to tick 15 to verify 0x23 cadence (once every 15 ticks) with N-1 state
    for (let i = 4; i <= 15; i++) {
      const updateId = 10 + i - 1;
      world.applyInput(0, { updateId });
      world.tick();
      if (i < 15) {
        assert.equal(world.consumeLocalPos23Update(0), null);
      }
    }
    const pos23Update = world.consumeLocalPos23Update(0);
    assert.ok(pos23Update !== null);
    assert.equal(pos23Update.localSeq, 1);
    assert.equal(pos23Update.updateId, 23); // N - 1 (last 0x0d was 24)
    assert.deepEqual(pos23Update.position, p.prevPosition);

    // Verify 0x23 packet encodes the N - 1 coordinates, localSeq, and prevUpdateId
    const pkt23 = encodeLocalPlayerPos23(
      pos23Update.localSeq,
      pos23Update.updateId,
      pos23Update.position,
    );
    const h23 = parseBitstreamHeader(pkt23);
    assert.ok(h23);
    assert.equal(h23.messageType, MSG_LOCAL_PLAYER_POS);
    assert.equal(h23.reader.readBits(5), 1);
    assert.equal(h23.reader.readBits(6), 23);
    const pos23 = readPoint3d(h23.reader);
    assert.equal(pos23.x, Math.fround(pos23Update.position.x));
    assert.equal(pos23.y, Math.fround(pos23Update.position.y));
    assert.equal(pos23.z, Math.fround(pos23Update.position.z));
  });

  it("handles jump and crouch without freezing position", () => {
    const world = new WorldState();
    const p = world.spawnPlayer(0, "Chief", 0);
    const startX = p.position.x;
    const floorZ = p.floorZ;

    // Crouch + forward (first tick starts at crouchScale = 0, then ramps by 1/6)
    world.applyInput(0, {
      updateId: 1,
      yaw: 0,
      controlFlags: CONTROL_FLAG_CROUCH,
      digitalThrottle: { forward: true, back: false, left: false, right: false },
    });
    world.tick();
    assert.ok(
      Math.abs(p.position.x - Math.fround(startX + 0.32 / 30)) < 1e-5,
      `expected first crouch tick delta 0.32/30, got ${p.position.x - startX}`,
    );
    assert.ok(Math.abs(p.crouchScale - 1 / 6) < 1e-6);

    // Jump takeoff tick T: sets vz = 0.07 and marks airborne WITHOUT modifying z
    world.applyInput(0, {
      updateId: 2,
      controlFlags: CONTROL_FLAG_JUMP,
      digitalThrottle: { forward: false, back: false, left: false, right: false },
    });
    world.tick();
    assert.equal(p.position.z, Math.fround(floorZ));
    assert.equal(p.vz, JUMP_VELOCITY_PER_TICK);
    assert.equal(p.airborne, true);

    // Tick T + 1: first tick to subtract gravity and integrate z
    world.tick();
    assert.ok(p.position.z > floorZ, `expected jump to raise z above ${floorZ}, got ${p.position.z}`);

    // Release jump and settle back to floor (airtime ~39 ticks for v0=0.07, g=0.0035651792)
    world.applyInput(0, {
      updateId: 3,
      controlFlags: 0,
      digitalThrottle: { forward: false, back: false, left: false, right: false },
    });
    for (let i = 0; i < 45; i++) {
      world.tick();
    }
    assert.equal(p.position.z, Math.fround(floorZ));
    assert.equal(p.vz, 0);
    assert.equal(p.airborne, false);
  });

  it("matches haloce.exe diagonal speed (FUN_004d7b60 + FUN_00560490)", () => {
    const world = new WorldState();
    const p = world.spawnPlayer(0, "Chief", 0);

    // W + A at yaw = 0: unit-circle input (1/sqrt2, 1/sqrt2) scaled independently
    // by RUN_FORWARD_SPEED (2.25/30) and RUN_SIDEWAYS_SPEED (2.0/30).
    world.applyInput(0, {
      updateId: 1,
      yaw: 0,
      controlFlags: 0,
      digitalThrottle: { forward: true, back: false, left: true, right: false },
    });
    for (let i = 0; i < 20; i++) {
      world.tick();
    }

    const invSqrt2 = Math.SQRT1_2;
    const expectedVx = (RUN_FORWARD_SPEED / 30) * invSqrt2;
    const expectedVy = (RUN_SIDEWAYS_SPEED / 30) * invSqrt2;
    assert.ok(Math.abs(p.vx - expectedVx) < 1e-6, `vx=${p.vx} expected=${expectedVx}`);
    assert.ok(Math.abs(p.vy - expectedVy) < 1e-6, `vy=${p.vy} expected=${expectedVy}`);
    const speed = Math.hypot(p.vx, p.vy);
    assert.ok(speed < WALK_SPEED_PER_TICK, `diagonal speed ${speed} should be < cardinal fwd ${WALK_SPEED_PER_TICK}`);

    // S + D at yaw = 0: (-1/sqrt2, -1/sqrt2) scaled by backward (2.0/30) and sideways (2.0/30).
    world.applyInput(0, {
      updateId: 2,
      yaw: 0,
      controlFlags: 0,
      digitalThrottle: { forward: false, back: true, left: false, right: true },
    });
    for (let i = 0; i < 30; i++) {
      world.tick();
    }
    const expectedBackVx = -(RUN_BACKWARD_SPEED / 30) * invSqrt2;
    const expectedRightVy = -(RUN_SIDEWAYS_SPEED / 30) * invSqrt2;
    assert.ok(Math.abs(p.vx - expectedBackVx) < 1e-6, `back vx=${p.vx} expected=${expectedBackVx}`);
    assert.ok(Math.abs(p.vy - expectedRightVy) < 1e-6, `right vy=${p.vy} expected=${expectedRightVy}`);
  });

  it("matches haloce.exe crouch transition ramp and sneak speeds", () => {
    const world = new WorldState();
    const p = world.spawnPlayer(0, "Chief", 0);

    // Hold crouch for 6 ticks -> crouchScale reaches 1.0 (bipd+0x4cc = 1/6 per tick)
    world.applyInput(0, {
      updateId: 1,
      yaw: 0,
      controlFlags: CONTROL_FLAG_CROUCH,
      digitalThrottle: { forward: false, back: false, left: false, right: false },
    });
    for (let i = 0; i < 6; i++) {
      world.tick();
    }
    assert.equal(p.crouchScale, 1.0);
    assert.equal(CROUCH_SPEED_MULT, Math.fround(0.9 / 2.25));

    // Crouch-walk forward uses SNEAK_ACCEL_PER_TICK (0.16/30) and caps at 0.90/30
    world.applyInput(0, {
      updateId: 2,
      yaw: 0,
      controlFlags: CONTROL_FLAG_CROUCH,
      digitalThrottle: { forward: true, back: false, left: false, right: false },
    });
    world.tick();
    assert.ok(Math.abs(p.vx - SNEAK_ACCEL_PER_TICK) < 1e-6, `first sneak tick vx=${p.vx}`);
    for (let i = 0; i < 20; i++) {
      world.tick();
    }
    assert.ok(Math.abs(p.vx - SNEAK_FORWARD_SPEED / 30) < 1e-6, `sneak fwd vx=${p.vx}`);

    // Crouch-walk backward caps at -0.65/30
    world.applyInput(0, {
      updateId: 3,
      yaw: 0,
      controlFlags: CONTROL_FLAG_CROUCH,
      digitalThrottle: { forward: false, back: true, left: false, right: false },
    });
    for (let i = 0; i < 20; i++) {
      world.tick();
    }
    assert.ok(Math.abs(p.vx - -SNEAK_BACKWARD_SPEED / 30) < 1e-6, `sneak back vx=${p.vx}`);

    // Crouch-strafe left caps at +0.60/30
    world.applyInput(0, {
      updateId: 4,
      yaw: 0,
      controlFlags: CONTROL_FLAG_CROUCH,
      digitalThrottle: { forward: false, back: false, left: true, right: false },
    });
    for (let i = 0; i < 20; i++) {
      world.tick();
    }
    assert.ok(Math.abs(p.vy - SNEAK_SIDEWAYS_SPEED / 30) < 1e-6, `sneak strafe vy=${p.vy}`);
  });

  it("matches haloce.exe jump impulse, gravity arc, and airborne accel", () => {
    const world = new WorldState();
    const p = world.spawnPlayer(0, "Chief", 0);
    const floorZ = p.floorZ;

    // Trigger jump while stationary (takeoff tick T)
    world.applyInput(0, {
      updateId: 1,
      yaw: 0,
      controlFlags: CONTROL_FLAG_JUMP,
      digitalThrottle: { forward: false, back: false, left: false, right: false },
    });
    world.tick();
    assert.equal(p.vz, JUMP_VELOCITY_PER_TICK);
    assert.equal(p.position.z, Math.fround(floorZ));
    assert.equal(p.airborne, true);
    assert.equal(p.jumpTimer, 0);

    // Tick T + 1: release jump and press forward while airborne.
    // Horizontal accel must be AIR_ACCEL_PER_TICK, and vertical step applies gravity then integrates z.
    world.applyInput(0, {
      updateId: 2,
      yaw: 0,
      controlFlags: 0,
      digitalThrottle: { forward: true, back: false, left: false, right: false },
    });
    world.tick();
    const expectedFirstVz = Math.fround(JUMP_VELOCITY_PER_TICK - GRAVITY_PER_TICK_SQ);
    assert.ok(Math.abs(p.vx - AIR_ACCEL_PER_TICK) < 1e-6, `air vx=${p.vx} expected=${AIR_ACCEL_PER_TICK}`);
    assert.equal(p.vz, expectedFirstVz);
    assert.equal(p.position.z, Math.fround(Math.fround(floorZ) + expectedFirstVz));

    let maxHeight = p.position.z - floorZ;
    let landingTick = -1;
    for (let tick = 3; tick <= 60; tick++) {
      world.tick();
      const h = p.position.z - floorZ;
      if (h > maxHeight) maxHeight = h;
      if (p.position.z === Math.fround(floorZ) && p.vz === 0) {
        landingTick = tick;
        break;
      }
    }

    // Discrete semi-implicit Euler apex starting at vz = v0 - g on tick T+1:
    // sum_{k=1}^{19} (v0 - k*g) = 0.652616
    assert.ok(maxHeight > 0.63 && maxHeight < 0.68, `unexpected jump apex height ${maxHeight}`);
    assert.ok(landingTick >= 38 && landingTick <= 41, `unexpected landing tick ${landingTick}`);
  });

  it("enforces the 6-tick jump cooldown (jumpTimer > 5)", () => {
    const world = new WorldState();
    const p = world.spawnPlayer(0, "Chief", 0);

    // First jump succeeds immediately (jumpTimer initialized > 5)
    world.applyInput(0, { updateId: 1, controlFlags: CONTROL_FLAG_JUMP });
    world.tick();
    assert.equal(p.airborne, true);
    assert.equal(p.vz, JUMP_VELOCITY_PER_TICK);
    assert.equal(p.jumpTimer, 0);

    // Simulate landing early on ticks 1..5 after takeoff; rising-edge jump must be blocked
    for (let t = 1; t <= 5; t++) {
      p.position.z = p.floorZ;
      p.vz = 0;
      p.airborne = false;
      world.applyInput(0, { updateId: t * 2, controlFlags: 0 });
      p.wasJumpPressed = false;
      world.applyInput(0, { updateId: t * 2 + 1, controlFlags: CONTROL_FLAG_JUMP });
      world.tick();
      assert.equal(p.jumpTimer, t);
      assert.equal(p.airborne, false, `jump should be blocked on cooldown tick ${t}`);
      assert.equal(p.vz, 0);
    }

    // Tick 6 (jumpTimer becomes 6 > 5): jump is allowed again
    world.applyInput(0, { updateId: 20, controlFlags: CONTROL_FLAG_JUMP });
    p.wasJumpPressed = false;
    world.tick();
    assert.equal(p.airborne, true);
    assert.equal(p.vz, JUMP_VELOCITY_PER_TICK);
    assert.equal(p.jumpTimer, 0);
  });

  it("applies airborne crouch-jump height offset (bipd+0x424 - bipd+0x428)", () => {
    const world = new WorldState();
    const p = world.spawnPlayer(0, "Chief", 0);
    const floorZ = p.floorZ;

    // Takeoff tick T with jump + crouch
    world.applyInput(0, {
      updateId: 1,
      controlFlags: CONTROL_FLAG_JUMP | CONTROL_FLAG_CROUCH,
      digitalThrottle: { forward: false, back: false, left: false, right: false },
    });
    world.tick();
    assert.equal(p.position.z, Math.fround(floorZ));
    assert.equal(p.airborne, true);
    assert.equal(p.crouchScale, CROUCH_TRANSITION_PER_TICK);

    // Tick T + 1: still crouching while airborne -> z adds (0.7 - 0.5) * deltaCrouchScale
    const prevCrouch = p.crouchScale;
    world.tick();
    const deltaCrouch = p.crouchScale - prevCrouch;
    const expectedOffset = (STANDING_HEIGHT - CROUCH_HEIGHT) * deltaCrouch;
    const expectedZ = floorZ + (JUMP_VELOCITY_PER_TICK - GRAVITY_PER_TICK_SQ) + expectedOffset;
    assert.ok(Math.abs(p.position.z - expectedZ) < 1e-6, `z=${p.position.z} expected=${expectedZ}`);
  });

  it("handles updateId=63 thr=W, updateId=0 thr=n/a, updateId=1 thr=n/a, updateId=2 thr=-", () => {
    const world = new WorldState();
    const p = world.spawnPlayer(0, "Chief", 0);
    const startX = p.position.x;
    const startY = p.position.y;
    const yaw = 0;

    // 1. updateId=63, thr=W
    world.applyInput(0, {
      updateId: 63,
      yaw,
      digitalThrottle: { forward: true, back: false, left: false, right: false },
    });
    world.tick();

    // 2. updateId=0, thr=n/a (latched)
    world.applyInput(0, { updateId: 0 });
    world.tick();

    // 3. updateId=1, thr=n/a (latched)
    world.applyInput(0, { updateId: 1 });
    world.tick();

    // 4. updateId=2, thr=- (released)
    world.applyInput(0, {
      updateId: 2,
      digitalThrottle: { forward: false, back: false, left: false, right: false },
    });
    world.tick();

    const accel = 0.32 / 30;
    const expectedX = startX + (1 + 2 + 3 + 2) * accel;
    assert.ok(
      Math.abs(p.position.x - expectedX) < 1e-5,
      `expected x=${expectedX}, got ${p.position.x}`,
    );
    assert.equal(p.position.y, Math.fround(startY));
    assert.equal(p.localSeq, 0);
    assert.equal(p.updateId, 2);
    assert.equal(p.prevUpdateId, 1);

    const pkt23 = encodeLocalPlayerPos23(p.localSeq, p.prevUpdateId, p.prevPosition);
    const h23 = parseBitstreamHeader(pkt23);
    assert.ok(h23);
    assert.equal(h23.messageType, MSG_LOCAL_PLAYER_POS);
    assert.equal(h23.reader.readBits(5), 0);
    assert.equal(h23.reader.readBits(6), 1);
    const pos23 = readPoint3d(h23.reader);
    assert.equal(pos23.x, Math.fround(p.prevPosition.x));
    assert.equal(pos23.y, Math.fround(p.prevPosition.y));
    assert.equal(pos23.z, Math.fround(p.prevPosition.z));
  });

  it("encodes 0x26 as 13 bytes (hf=0) with updateTickCount at byte[4] >> 3 and live action fields", () => {
    const pkt1 = encodeRemotePlayerActionUpdate26(0, 0, 0, {
      updateTickCount: 1,
      controlFlags: CONTROL_FLAG_JUMP,
      digitalThrottle: { forward: true, back: false, left: false, right: false },
    });
    assert.equal(pkt1.length, 13);
    assert.equal(pkt1[4], 0x08);
    assert.equal(pkt1[4] >> 3, 1);

    const h1 = parseBitstreamHeader(pkt1);
    assert.ok(h1);
    assert.equal(h1.frameLength, pkt1.length);
    assert.equal(h1.outerMode, 1);
    assert.equal(h1.headerFlag, 0);
    assert.equal(h1.messageType, MSG_REMOTE_PLAYER_ACTION_UPDATE);
    assert.equal(h1.reader.readBits(4), 0); // element_count
    assert.equal(h1.reader.readBits(6), 0); // update_id
    assert.equal(h1.reader.readBits(3), 0); // baseline_id
    assert.equal(h1.reader.readBits(3), 0); // alignment pad before byte[4] >> 3
    assert.equal(h1.reader.readBits(5), 1); // update_tick_count
    assert.equal(readControlFlags(h1.reader), CONTROL_FLAG_JUMP);

    const pkt4 = encodeRemotePlayerActionUpdate26(4, 0, 0, {
      updateTickCount: 4,
      controlFlags: CONTROL_FLAG_CROUCH,
      digitalThrottle: { forward: true, back: false, left: false, right: false },
    });
    assert.equal(pkt4.length, 13);
    assert.equal(pkt4[4], 0x20);
    assert.equal(pkt4[4] >> 3, 4);
  });

  it("applies haloce.exe FUN_00562490 grounded slope math (flat vs uphill vs downhill vs unwalkable)", () => {
    const deg30 = Math.PI / 6;
    const slope = Math.tan(deg30); // z = x * tan(30°)
    const cos30 = Math.cos(deg30);
    const sin30 = Math.sin(deg30);

    const runSteadyState = (sampler: SbspFloorSampler, startX: number, startZ: number) => {
      const world = new WorldState(sampler);
      const p = world.spawnPlayer(0, "Chief", 0);
      p.position = { x: startX, y: 0, z: startZ };
      p.floorZ = startZ;
      const initSample = sampler.sampleFloor(startX, 0, startZ);
      assert.ok(initSample);
      p.groundNx = initSample.nx;
      p.groundNy = initSample.ny;
      p.groundNz = initSample.nz;
      p.yaw = 0; // +X
      p.digitalThrottle = { forward: true, back: false, left: false, right: false };
      for (let i = 0; i < 30; i++) {
        world.tick();
      }
      return p;
    };

    // 1. Flat ground (nz = 1.0, dz = 0)
    const flatSampler = new SbspFloorSampler([
      {
        minX: -10, maxX: 10, minY: -5, maxY: 5, nx: 0, ny: 0, nz: 1,
        ax: -10, ay: -5, az: 0, bx: 10, by: -5, bz: 0, cx: 10, cy: 5, cz: 0,
      },
      {
        minX: -10, maxX: 10, minY: -5, maxY: 5, nx: 0, ny: 0, nz: 1,
        ax: -10, ay: -5, az: 0, bx: 10, by: 5, bz: 0, cx: -10, cy: 5, cz: 0,
      },
    ]);
    const flatP = runSteadyState(flatSampler, 0, 0);
    assert.ok(Math.abs(flatP.vx - WALK_SPEED_PER_TICK) < 1e-6, `flat vx=${flatP.vx}`);
    assert.equal(flatP.vz, 0);
    assert.equal(flatP.airborne, false);

    // 2. Moderate 30° uphill slope rising in +X (nx = -0.5, ny = 0, nz = cos 30°)
    const uphillSampler = new SbspFloorSampler([
      {
        minX: -10, maxX: 10, minY: -5, maxY: 5, nx: -sin30, ny: 0, nz: cos30,
        ax: -10, ay: -5, az: -10 * slope, bx: 10, by: -5, bz: 10 * slope, cx: 10, cy: 5, cz: 10 * slope,
      },
      {
        minX: -10, maxX: 10, minY: -5, maxY: 5, nx: -sin30, ny: 0, nz: cos30,
        ax: -10, ay: -5, az: -10 * slope, bx: 10, by: 5, bz: 10 * slope, cx: -10, cy: 5, cz: -10 * slope,
      },
    ]);
    const upSample = uphillSampler.sampleFloor(0, 0, 0);
    assert.ok(upSample);
    assert.ok(Math.abs(upSample.nx - -sin30) < 1e-5);
    assert.ok(Math.abs(upSample.nz - cos30) < 1e-5);

    const upP = runSteadyState(uphillSampler, 0, 0);
    const expectedUpScale = computeSlopeSpeedScale(sin30);
    const expectedUpVx = WALK_SPEED_PER_TICK * expectedUpScale * cos30;
    const expectedUpVz = WALK_SPEED_PER_TICK * expectedUpScale * sin30;
    assert.ok(expectedUpScale < 1.0, `expected uphill scale < 1, got ${expectedUpScale}`);
    assert.ok(Math.abs(upP.vx - expectedUpVx) < 1e-5, `uphill vx=${upP.vx} expected=${expectedUpVx}`);
    assert.ok(Math.abs(upP.vz - expectedUpVz) < 1e-5, `uphill vz=${upP.vz} expected=${expectedUpVz}`);
    assert.ok(upP.vx < flatP.vx, `uphill vx (${upP.vx}) should be < flat vx (${flatP.vx})`);
    assert.equal(upP.airborne, false);

    // 3. Moderate 30° downhill slope descending in +X (nx = +0.5, ny = 0, nz = cos 30°)
    const downhillSampler = new SbspFloorSampler([
      {
        minX: -10, maxX: 10, minY: -5, maxY: 5, nx: sin30, ny: 0, nz: cos30,
        ax: -10, ay: -5, az: 10 * slope, bx: 10, by: -5, bz: -10 * slope, cx: 10, cy: 5, cz: -10 * slope,
      },
      {
        minX: -10, maxX: 10, minY: -5, maxY: 5, nx: sin30, ny: 0, nz: cos30,
        ax: -10, ay: -5, az: 10 * slope, bx: 10, by: 5, bz: -10 * slope, cx: -10, cy: 5, cz: 10 * slope,
      },
    ]);
    const downP = runSteadyState(downhillSampler, 0, 0);
    const expectedDownScale = computeSlopeSpeedScale(-sin30);
    const expectedDownVx = WALK_SPEED_PER_TICK * expectedDownScale * cos30;
    const expectedDownVz = WALK_SPEED_PER_TICK * expectedDownScale * -sin30;
    assert.ok(expectedDownScale > 1.0, `expected downhill scale > 1, got ${expectedDownScale}`);
    assert.ok(Math.abs(downP.vx - expectedDownVx) < 1e-5, `downhill vx=${downP.vx} expected=${expectedDownVx}`);
    assert.ok(Math.abs(downP.vz - expectedDownVz) < 1e-5, `downhill vz=${downP.vz} expected=${expectedDownVz}`);
    assert.ok(downP.vx > upP.vx, `downhill vx (${downP.vx}) should be > uphill vx (${upP.vx})`);
    assert.equal(downP.airborne, false);

    // 4. Unwalkable steep slope (nz = 0.4 < 0.70710677) does not snap z up or zero velocity
    const steepSampler = new SbspFloorSampler([
      {
        minX: -5, maxX: 5, minY: -5, maxY: 5, nx: 0, ny: 0, nz: 1,
        ax: -5, ay: -5, az: 0, bx: 5, by: -5, bz: 0, cx: 5, cy: 5, cz: 0,
      },
      {
        minX: 0.05, maxX: 5, minY: -5, maxY: 5, nz: 0.4,
        ax: 0.05, ay: -5, az: 0.2, bx: 5, by: 0, bz: 0.6, cx: 0.05, cy: 5, cz: 0.2,
      },
    ]);
    const steepWorld = new WorldState(steepSampler);
    const sp = steepWorld.spawnPlayer(0, "Chief", 0);
    sp.position = { x: 0.045, y: 0, z: 0 };
    sp.floorZ = 0;
    sp.groundNx = 0;
    sp.groundNy = 0;
    sp.groundNz = 1;
    sp.yaw = 0;
    sp.digitalThrottle = { forward: true, back: false, left: false, right: false };
    steepWorld.tick();
    assert.equal(sp.position.z, 0, "must not snap z up onto non-walkable triangle");
    assert.ok(sp.vx > 0, `must not zero velocity on non-walkable floor sample, got vx=${sp.vx}`);
  });

  it("supports continuous held-jump bunny-hopping with 6-tick grounded cadence (FUN_00562150)", () => {
    const world = new WorldState();
    const p = world.spawnPlayer(0, "Chief", 0);
    const floorZ = p.floorZ;

    // Hold jump continuously without releasing
    world.applyInput(0, {
      updateId: 1,
      yaw: 0,
      controlFlags: CONTROL_FLAG_JUMP,
      digitalThrottle: { forward: false, back: false, left: false, right: false },
    });

    // Tick 1: first jump takeoff (jumpTimer was initialized > 5)
    world.tick();
    assert.equal(p.airborne, true);
    assert.equal(p.vz, JUMP_VELOCITY_PER_TICK);
    assert.equal(p.position.z, Math.fround(floorZ));
    assert.equal(p.jumpTimer, 0);

    // Track airborne phase: jumpTimer MUST stay 0 while airborne
    let landingTick = -1;
    for (let t = 2; t <= 60; t++) {
      world.tick();
      if (p.airborne) {
        assert.equal(p.jumpTimer, 0, `jumpTimer must stay 0 while airborne at tick ${t}`);
      } else {
        landingTick = t;
        break;
      }
    }
    assert.ok(landingTick > 1, "expected player to land");
    assert.equal(p.position.z, Math.fround(floorZ));
    assert.equal(p.vz, 0);
    assert.equal(p.jumpTimer, 1, "landing tick should be grounded tick 1 (jumpTimer=1)");

    // Next 4 grounded ticks (landingTick+1..+4): jumpTimer becomes 2, 3, 4, 5 -> still grounded
    for (let i = 2; i <= 5; i++) {
      world.tick();
      assert.equal(p.airborne, false, `must stay grounded on jumpTimer=${i}`);
      assert.equal(p.jumpTimer, i);
      assert.equal(p.vz, 0);
    }

    // 6th grounded tick (landingTick+5): jumpTimer hits 6 (> 5) -> repeat jump fires while held!
    world.tick();
    assert.equal(p.airborne, true, "repeat jump should fire on 6th grounded tick while jump is held");
    assert.equal(p.vz, JUMP_VELOCITY_PER_TICK);
    assert.equal(p.position.z, Math.fround(floorZ));
    assert.equal(p.jumpTimer, 0);
  });

  it("handles diagonal W+A movement on sloped terrain (FUN_00560490 + FUN_00562490)", () => {
    const deg30 = Math.PI / 6;
    const slope = Math.tan(deg30);
    const cos30 = Math.cos(deg30);
    const sin30 = Math.sin(deg30);
    const invSqrt2 = Math.SQRT1_2;

    const makeRampSampler = (riseSign: 1 | -1) =>
      new SbspFloorSampler([
        {
          minX: -10, maxX: 10, minY: -10, maxY: 10, nx: -riseSign * sin30, ny: 0, nz: cos30,
          ax: -10, ay: -10, az: -riseSign * 10 * slope,
          bx: 10, by: -10, bz: riseSign * 10 * slope,
          cx: 10, cy: 10, cz: riseSign * 10 * slope,
        },
        {
          minX: -10, maxX: 10, minY: -10, maxY: 10, nx: -riseSign * sin30, ny: 0, nz: cos30,
          ax: -10, ay: -10, az: -riseSign * 10 * slope,
          bx: 10, by: 10, bz: riseSign * 10 * slope,
          cx: -10, cy: 10, cz: -riseSign * 10 * slope,
        },
      ]);

    const localFwd = (RUN_FORWARD_SPEED / 30) * invSqrt2;
    const localStrafe = (RUN_SIDEWAYS_SPEED / 30) * invSqrt2;
    const desiredSpeed = Math.hypot(localFwd, localStrafe);

    for (const riseSign of [1, -1] as const) {
      const sampler = makeRampSampler(riseSign);
      const world = new WorldState(sampler);
      const p = world.spawnPlayer(0, "Chief", 0);
      p.position = { x: 0, y: 0, z: 0 };
      p.floorZ = 0;
      p.groundNx = -riseSign * sin30;
      p.groundNy = 0;
      p.groundNz = cos30;
      p.yaw = 0;
      p.digitalThrottle = { forward: true, back: false, left: true, right: false };

      for (let i = 0; i < 30; i++) {
        world.tick();
        assert.equal(p.airborne, false, `riseSign=${riseSign} tick=${i}: must stay grounded on slope`);
      }

      const rawDirZ = -(localFwd * (-riseSign * sin30)) / cos30;
      const dirLen = Math.hypot(localFwd, localStrafe, rawDirZ);
      const dirX = localFwd / dirLen;
      const dirY = localStrafe / dirLen;
      const dirZ = rawDirZ / dirLen;
      const expectedSpeed = desiredSpeed * computeSlopeSpeedScale(dirZ);

      assert.ok(Math.abs(p.vx - dirX * expectedSpeed) < 1e-5, `riseSign=${riseSign} vx=${p.vx}`);
      assert.ok(Math.abs(p.vy - dirY * expectedSpeed) < 1e-5, `riseSign=${riseSign} vy=${p.vy}`);
      assert.ok(Math.abs(p.vz - dirZ * expectedSpeed) < 1e-5, `riseSign=${riseSign} vz=${p.vz}`);
      const capsuleSlopeOffset = DEFAULT_BIPED_RADIUS * (1 / cos30 - 1);
      assert.ok(
        Math.abs(p.position.z - (p.position.x * riseSign * slope + capsuleSlopeOffset)) < 1e-4,
        `riseSign=${riseSign} z=${p.position.z} expected=${p.position.x * riseSign * slope + capsuleSlopeOffset}`,
      );
    }
  });

  it("supports biped radius at ledge edge and defers gravity by one tick when walking off (FUN_00562490)", () => {
    // Elevated flat ledge at z=2.0 spanning x in [-5, 0], y in [-5, 5],
    // over a lower floor at z=0.0 spanning x in [-5, 10], y in [-5, 5].
    const ledgeSampler = new SbspFloorSampler([
      {
        minX: -5, maxX: 0, minY: -5, maxY: 5, nx: 0, ny: 0, nz: 1,
        ax: -5, ay: -5, az: 2, bx: 0, by: -5, bz: 2, cx: 0, cy: 5, cz: 2,
      },
      {
        minX: -5, maxX: 0, minY: -5, maxY: 5, nx: 0, ny: 0, nz: 1,
        ax: -5, ay: -5, az: 2, bx: 0, by: 5, bz: 2, cx: -5, cy: 5, cz: 2,
      },
      {
        minX: -5, maxX: 10, minY: -5, maxY: 5, nx: 0, ny: 0, nz: 1,
        ax: -5, ay: -5, az: 0, bx: 10, by: -5, bz: 0, cx: 10, cy: 5, cz: 0,
      },
      {
        minX: -5, maxX: 10, minY: -5, maxY: 5, nx: 0, ny: 0, nz: 1,
        ax: -5, ay: -5, az: 0, bx: 10, by: 5, bz: 0, cx: -5, cy: 5, cz: 0,
      },
    ]);

    const world = new WorldState(ledgeSampler);
    const p = world.spawnPlayer(0, "Chief", 0);
    p.position = { x: -0.5, y: 0, z: 2 };
    p.floorZ = 2;
    p.groundNx = 0;
    p.groundNy = 0;
    p.groundNz = 1;
    p.yaw = 0;
    p.digitalThrottle = { forward: true, back: false, left: false, right: false };

    let supportedPastEdge = false;
    let sawDip = false;
    let dropTick = -1;
    let dropVx = 0;
    let dropVz = 0;
    let dropZ = 0;
    for (let t = 1; t <= 30; t++) {
      world.tick();
      if (!p.airborne && p.position.x > 0) {
        supportedPastEdge = true;
        assert.ok(p.position.x <= DEFAULT_BIPED_RADIUS * Math.SQRT1_2 + 1e-4);
        if (p.position.z < 2) {
          sawDip = true;
        }
        assert.ok(p.position.z <= 2, "must dip smoothly over ledge edge via lower hemisphere");
        assert.ok(p.groundNz >= Math.fround(0.70710677), "grounded edge normal must satisfy n.z >= cos 45 deg");
      }
      if (p.airborne && dropTick === -1) {
        dropTick = t;
        dropVx = p.vx;
        dropVz = p.vz;
        dropZ = p.position.z;
        // First tick clearing the edge under retail FUN_004ee4f0 + DAT_0056b088 (0.0078125 wu):
        // horizontal velocity preserved, 0.0078125f (1/128, DAT_0056b088) ground-stick
        // bias carries along the prior ground normal into outVel and outPos, gravity
        // deferred until next tick.
        assert.ok(
          p.position.x > 0,
          `expected to detach past edge x=0, got x=${p.position.x}`,
        );
        assert.ok(dropVx > 0, `expected horizontal velocity preserved, got vx=${dropVx}`);
        assert.ok(dropVz < 0, `expected negative vz on ledge detach, got vz=${dropVz}`);
        break;
      }
    }

    assert.equal(supportedPastEdge, true, "player should stay supported past x=0 due to lower hemisphere");
    assert.ok(dropTick > 0, "expected player to eventually walk off ledge");

    // Next tick (dropTick + 1): gravity is applied for the first time
    world.tick();
    assert.equal(p.airborne, true);
    const expectedNextVz = Math.fround(dropVz - GRAVITY_PER_TICK_SQ);
    assert.equal(p.vz, expectedNextVz);
    assert.equal(p.position.z, Math.fround(dropZ + expectedNextVz));
    assert.equal(p.vx, Math.fround(Math.min(WALK_SPEED_PER_TICK, Math.fround(dropVx + AIR_ACCEL_PER_TICK))));
  });

  it("stops at biped radius when walking straight into a vertical wall (no clipping)", () => {
    const flatFloor = [
      {
        minX: -5, maxX: 5, minY: -5, maxY: 5, nx: 0, ny: 0, nz: 1,
        ax: -5, ay: -5, az: 0, bx: 5, by: -5, bz: 0, cx: 5, cy: 5, cz: 0,
      },
      {
        minX: -5, maxX: 5, minY: -5, maxY: 5, nx: 0, ny: 0, nz: 1,
        ax: -5, ay: -5, az: 0, bx: 5, by: 5, bz: 0, cx: -5, cy: 5, cz: 0,
      },
    ];
    // Vertical wall at x = 1.0 facing -X, spanning y in [-5, 5], z in [0, 3].
    const wallX = 1.0;
    const walls: WallTri[] = [
      makeWallTri(wallX, -5, 0, wallX, 5, 0, wallX, 5, 3, -1, 0, 0)!,
      makeWallTri(wallX, -5, 0, wallX, 5, 3, wallX, -5, 3, -1, 0, 0)!,
    ];

    const world = new WorldState(new SbspFloorSampler(flatFloor, walls));
    const p = world.spawnPlayer(0, "Chief", 0);
    p.position = { x: 0.0, y: 0.0, z: 0.0 };
    p.floorZ = 0;
    p.groundNx = 0;
    p.groundNy = 0;
    p.groundNz = 1;
    p.yaw = 0; // +X straight into wall
    p.digitalThrottle = { forward: true, back: false, left: false, right: false };

    for (let i = 0; i < 40; i++) {
      world.tick();
      assert.ok(
        p.position.x <= wallX - DEFAULT_BIPED_RADIUS + 1e-6,
        `tick ${i}: clipped into wall at x=${p.position.x}`,
      );
    }
    assert.ok(
      Math.abs(p.position.x - (wallX - DEFAULT_BIPED_RADIUS)) < 1e-5,
      `expected x=${wallX - DEFAULT_BIPED_RADIUS}, got ${p.position.x}`,
    );
    assert.ok(Math.abs(p.vx) < 1e-6, `expected vx clipped to 0, got ${p.vx}`);
    assert.equal(p.position.y, 0);
  });

  it("slides smoothly along a vertical wall when walking diagonally into it", () => {
    const flatFloor = [
      {
        minX: -5, maxX: 5, minY: -5, maxY: 5, nx: 0, ny: 0, nz: 1,
        ax: -5, ay: -5, az: 0, bx: 5, by: -5, bz: 0, cx: 5, cy: 5, cz: 0,
      },
      {
        minX: -5, maxX: 5, minY: -5, maxY: 5, nx: 0, ny: 0, nz: 1,
        ax: -5, ay: -5, az: 0, bx: 5, by: 5, bz: 0, cx: -5, cy: 5, cz: 0,
      },
    ];
    // Vertical wall at x = 1.0 facing -X.
    const wallX = 1.0;
    const walls: WallTri[] = [
      makeWallTri(wallX, -5, 0, wallX, 5, 0, wallX, 5, 3, -1, 0, 0)!,
      makeWallTri(wallX, -5, 0, wallX, 5, 3, wallX, -5, 3, -1, 0, 0)!,
    ];

    const world = new WorldState(new SbspFloorSampler(flatFloor, walls));
    const p = world.spawnPlayer(0, "Chief", 0);
    p.position = { x: 0.7, y: 0.0, z: 0.0 };
    p.floorZ = 0;
    p.groundNx = 0;
    p.groundNy = 0;
    p.groundNz = 1;
    p.yaw = Math.PI / 4; // +45° diagonal into wall (+X, +Y)
    p.digitalThrottle = { forward: true, back: false, left: false, right: false };

    for (let i = 0; i < 30; i++) {
      world.tick();
      assert.ok(
        p.position.x <= wallX - DEFAULT_BIPED_RADIUS + 1e-6,
        `tick ${i}: clipped into wall at x=${p.position.x}`,
      );
    }
    assert.ok(
      Math.abs(p.position.x - (wallX - DEFAULT_BIPED_RADIUS)) < 1e-5,
      `expected x=${wallX - DEFAULT_BIPED_RADIUS}, got ${p.position.x}`,
    );
    assert.ok(Math.abs(p.vx) < 1e-6, `expected vx clipped to 0, got ${p.vx}`);
    assert.ok(p.position.y > 1.0, `expected smooth +Y slide along wall, got y=${p.position.y}`);
    assert.ok(p.vy > 0.04, `expected positive +Y slide velocity, got vy=${p.vy}`);
  });

  it("stops cleanly in a 90-degree corner without tunneling", () => {
    const flatFloor = [
      {
        minX: -5, maxX: 5, minY: -5, maxY: 5, nx: 0, ny: 0, nz: 1,
        ax: -5, ay: -5, az: 0, bx: 5, by: -5, bz: 0, cx: 5, cy: 5, cz: 0,
      },
      {
        minX: -5, maxX: 5, minY: -5, maxY: 5, nx: 0, ny: 0, nz: 1,
        ax: -5, ay: -5, az: 0, bx: 5, by: 5, bz: 0, cx: -5, cy: 5, cz: 0,
      },
    ];
    // Corner formed by x = 1.0 (normal -X) and y = 1.0 (normal -Y).
    const cornerX = 1.0;
    const cornerY = 1.0;
    const walls: WallTri[] = [
      makeWallTri(cornerX, -5, 0, cornerX, 5, 0, cornerX, 5, 3, -1, 0, 0)!,
      makeWallTri(cornerX, -5, 0, cornerX, 5, 3, cornerX, -5, 3, -1, 0, 0)!,
      makeWallTri(-5, cornerY, 0, 5, cornerY, 0, 5, cornerY, 3, 0, -1, 0)!,
      makeWallTri(-5, cornerY, 0, 5, cornerY, 3, -5, cornerY, 3, 0, -1, 0)!,
    ];

    const world = new WorldState(new SbspFloorSampler(flatFloor, walls));
    const p = world.spawnPlayer(0, "Chief", 0);
    p.position = { x: 0.4, y: 0.4, z: 0.0 };
    p.floorZ = 0;
    p.groundNx = 0;
    p.groundNy = 0;
    p.groundNz = 1;
    p.yaw = Math.PI / 4; // +45° straight into the 90° corner
    p.digitalThrottle = { forward: true, back: false, left: false, right: false };

    for (let i = 0; i < 40; i++) {
      world.tick();
      assert.ok(
        p.position.x <= cornerX - DEFAULT_BIPED_RADIUS + 1e-6 &&
          p.position.y <= cornerY - DEFAULT_BIPED_RADIUS + 1e-6,
        `tick ${i}: tunneled into corner (${p.position.x}, ${p.position.y})`,
      );
    }
    assert.ok(
      Math.abs(p.position.x - (cornerX - DEFAULT_BIPED_RADIUS)) < 1e-5,
      `expected x=${cornerX - DEFAULT_BIPED_RADIUS}, got ${p.position.x}`,
    );
    assert.ok(
      Math.abs(p.position.y - (cornerY - DEFAULT_BIPED_RADIUS)) < 1e-5,
      `expected y=${cornerY - DEFAULT_BIPED_RADIUS}, got ${p.position.y}`,
    );
    assert.ok(Math.abs(p.vx) < 1e-6 && Math.abs(p.vy) < 1e-6, `expected velocity zeroed, got (${p.vx}, ${p.vy})`);
  });

  it("ignores low step-up ledges below stepUpHeight and blocks airborne wall jumps", () => {
    const flatFloor = [
      {
        minX: -5, maxX: 5, minY: -5, maxY: 5, nx: 0, ny: 0, nz: 1,
        ax: -5, ay: -5, az: 0, bx: 5, by: -5, bz: 0, cx: 5, cy: 5, cz: 0,
      },
      {
        minX: -5, maxX: 5, minY: -5, maxY: 5, nx: 0, ny: 0, nz: 1,
        ax: -5, ay: -5, az: 0, bx: 5, by: 5, bz: 0, cx: -5, cy: 5, cz: 0,
      },
    ];
    // Low ledge (z in [0, 0.05], within r*(1 - cos 45 deg) ~= 0.0586 wu roll-up threshold) at x = 0.5 should NOT block grounded movement.
    const lowLedge: WallTri[] = [
      makeWallTri(0.5, -5, 0, 0.5, 5, 0, 0.5, 5, 0.05, -1, 0, 0)!,
      makeWallTri(0.5, -5, 0, 0.5, 5, 0.05, 0.5, -5, 0.05, -1, 0, 0)!,
    ];
    const ledgeWorld = new WorldState(new SbspFloorSampler(flatFloor, lowLedge));
    const lp = ledgeWorld.spawnPlayer(0, "Chief", 0);
    lp.position = { x: 0.0, y: 0.0, z: 0.0 };
    lp.floorZ = 0;
    lp.groundNx = 0;
    lp.groundNy = 0;
    lp.groundNz = 1;
    lp.yaw = 0;
    lp.digitalThrottle = { forward: true, back: false, left: false, right: false };
    for (let i = 0; i < 20; i++) {
      ledgeWorld.tick();
    }
    assert.ok(lp.position.x > 0.5, `expected player to step past low ledge, got x=${lp.position.x}`);

    // Tall wall at x = 1.0 should still block an airborne player jumping into it.
    const tallWall: WallTri[] = [
      makeWallTri(1.0, -5, 0, 1.0, 5, 0, 1.0, 5, 3, -1, 0, 0)!,
      makeWallTri(1.0, -5, 0, 1.0, 5, 3, 1.0, -5, 3, -1, 0, 0)!,
    ];
    const airWorld = new WorldState(new SbspFloorSampler(flatFloor, tallWall));
    const ap = airWorld.spawnPlayer(0, "Chief", 0);
    ap.position = { x: 0.7, y: 0.0, z: 0.5 };
    ap.floorZ = 0;
    ap.airborne = true;
    ap.vx = 0.075;
    ap.vy = 0;
    ap.vz = 0.03;
    ap.yaw = 0;
    ap.digitalThrottle = { forward: true, back: false, left: false, right: false };
    for (let i = 0; i < 15; i++) {
      airWorld.tick();
      assert.ok(
        ap.position.x <= 1.0 - DEFAULT_BIPED_RADIUS + 1e-6,
        `airborne tick ${i}: clipped into wall at x=${ap.position.x}`,
      );
    }
  });

  it("loads Blood Gulch scenery coll BSPs for wall blocking and walkable rock tops", (t) => {
    const mapPath = "F:\\haloce\\game\\maps\\bloodgulch.map";
    if (!fs.existsSync(mapPath)) {
      t.skip(`map file not found: ${mapPath}`);
      return;
    }

    const sampler = SbspFloorSampler.fromMapFile(mapPath);
    assert.ok(sampler.stats.sbspFloorTris > 0);
    assert.ok(sampler.stats.sbspWallTris > 0);
    assert.equal(sampler.stats.sceneryPlacements, 19);
    assert.ok(sampler.stats.sceneryFloorTris > 0);
    assert.ok(sampler.stats.sceneryWallTris > 0);

    // Walk toward boulder_large_grey placement[3] at (94.55, -97.67, 3.75) from +X.
    // Must be blocked by scenery wall collision well outside its center.
    let x = 96.5;
    const y = -97.67;
    const z = 3.75;
    let blocked = false;
    for (let step = 0; step < 25; step++) {
      const res = sampler.resolveWallCollision({ x, y, z }, { x: x - 0.1, y, z });
      if (res.hit) {
        blocked = true;
        x = res.x;
        assert.ok(res.normals.length > 0 && res.normals[0].nx > 0.5, `unexpected normal: ${JSON.stringify(res.normals)}`);
        break;
      }
      x = res.x;
    }
    assert.equal(blocked, true, "expected player walking into Blood Gulch boulder_large_grey to be blocked");
    assert.ok(x > 95.3 && x < 95.9, `expected player stopped at rock surface ~95.57, got x=${x}`);

    // Walkable top of boulder_large_grey placement[3] must be supported above its origin z=3.75.
    const topLarge = sampler.sampleFloor(94.55, -97.67, 6.0, 1.0);
    assert.ok(topLarge !== null, "expected floor sample on top of boulder_large_grey");
    assert.equal(topLarge.walkable, true);
    assert.ok(topLarge.z > 4.6 && topLarge.z < 5.2, `unexpected rock top z=${topLarge.z}`);

    // Walkable top of boulder placement[0] at (37.93, -88.69, 0.09) must be supported above z=0.09.
    const topBoulder = sampler.sampleFloor(37.93, -88.69, 2.0, 1.0);
    assert.ok(topBoulder !== null, "expected floor sample on top of boulder[0]");
    assert.equal(topBoulder.walkable, true);
    assert.ok(topBoulder.z > 0.5 && topBoulder.z < 1.0, `unexpected boulder top z=${topBoulder.z}`);

    // Walkable top of boulder_crouch placement[1] at (48.9855, -81.3745, 0.0918)
    // includes mod2 node 0 Z translation (+0.16186).
    const topCrouch = sampler.sampleFloor(48.9855, -81.3745, 3.0, 1.0);
    assert.ok(topCrouch !== null, "expected floor sample on top of boulder_crouch[1]");
    assert.equal(topCrouch.walkable, true);
    assert.ok(
      Math.abs(topCrouch.z - 0.6103) < 0.01,
      `expected boulder_crouch[1] top z ~ 0.6103 (with +0.16186 mod2 offset), got ${topCrouch.z}`,
    );

    // Walkable top of boulder_doublewide placement[2] at (43.8854, -69.0909, 0.3111)
    // includes mod2 node 0 Z translation (+0.28688).
    const topDoublewide = sampler.sampleFloor(43.8854, -69.0909, 3.0, 1.0);
    assert.ok(topDoublewide !== null, "expected floor sample on top of boulder_doublewide[2]");
    assert.equal(topDoublewide.walkable, true);
    assert.ok(
      Math.abs(topDoublewide.z - 1.4853) < 0.01,
      `expected boulder_doublewide[2] top z ~ 1.4853 (with +0.28688 mod2 offset), got ${topDoublewide.z}`,
    );
  });

  it("holds steady standing and walking on top of a Blood Gulch rock", (t) => {
    const mapPath = "F:\\haloce\\game\\maps\\bloodgulch.map";
    if (!fs.existsSync(mapPath)) {
      t.skip(`map file not found: ${mapPath}`);
      return;
    }

    const sampler = SbspFloorSampler.fromMapFile(mapPath);
    const rx = 94.55;
    const ry = -97.67;
    const topSample = sampler.sampleFloor(rx, ry, 6.0, 1.0);
    assert.ok(topSample !== null && topSample.walkable);

    const world = new WorldState(sampler);
    const p = world.spawnPlayer(0, "Chief", 0);
    p.position = { x: rx, y: ry, z: topSample.z };
    p.floorZ = topSample.z;
    p.groundNx = topSample.nx;
    p.groundNy = topSample.ny;
    p.groundNz = topSample.nz;
    p.airborne = false;

    // Standing still for 30 ticks must not fall through or slide off the rock top.
    // On a sloped rock face, the 3D capsule settles to its resting height
    // (z_ray + r*(1/nz - 1)) along the surface normal on tick 0, then holds steady.
    const rockZAtF32 = sampler.sampleFloor(Math.fround(rx), Math.fround(ry), 6.0, 1.0)?.z ?? topSample.z;
    const expectedCapsuleZ =
      rockZAtF32 + DEFAULT_BIPED_RADIUS * (1 / topSample.nz - 1);
    let settledX = 0;
    let settledY = 0;
    let settledZ = 0;
    for (let i = 0; i < 30; i++) {
      world.tick();
      assert.equal(p.airborne, false, `tick ${i}: unexpectedly became airborne on rock top`);
      if (i === 0) {
        settledX = p.position.x;
        settledY = p.position.y;
        settledZ = p.position.z;
        assert.ok(
          Math.hypot(settledX - rx, settledY - ry) < 0.01,
          `tick 0: unexpected large lateral shift on rock (${settledX}, ${settledY}) vs (${rx}, ${ry})`,
        );
        assert.ok(
          Math.abs(settledZ - expectedCapsuleZ) < 0.01,
          `tick 0: z did not settle near capsule height (${settledZ} vs ${expectedCapsuleZ})`,
        );
      } else {
        assert.ok(
          Math.abs(p.position.x - settledX) < 1e-4,
          `tick ${i}: pushed in X while standing on rock (${p.position.x} vs ${settledX})`,
        );
        assert.ok(
          Math.abs(p.position.y - settledY) < 1e-4,
          `tick ${i}: pushed in Y while standing on rock (${p.position.y} vs ${settledY})`,
        );
        assert.ok(
          Math.abs(p.position.z - settledZ) < 1e-4,
          `tick ${i}: z shifted while standing on rock (${p.position.z} vs ${settledZ})`,
        );
      }
    }

    // Small walk across the rock top stays supported above the rock origin (z = 3.75).
    p.yaw = 0;
    p.digitalThrottle = { forward: true, back: false, left: false, right: false };
    for (let i = 0; i < 5; i++) {
      world.tick();
      assert.ok(p.position.z > 4.5, `walk tick ${i}: dropped off rock top to z=${p.position.z}`);
    }
  });

  it("stops upward jump against a low ceiling and clips vz", () => {
    const flatFloor = [
      {
        minX: -5, maxX: 5, minY: -5, maxY: 5, nx: 0, ny: 0, nz: 1,
        ax: -5, ay: -5, az: 0, bx: 5, by: -5, bz: 0, cx: 5, cy: 5, cz: 0,
      },
      {
        minX: -5, maxX: 5, minY: -5, maxY: 5, nx: 0, ny: 0, nz: 1,
        ax: -5, ay: -5, az: 0, bx: 5, by: 5, bz: 0, cx: -5, cy: 5, cz: 0,
      },
    ];
    // Flat ceiling at z = 1.0 (only 0.30 clearance above STANDING_HEIGHT = 0.70).
    const ceilingZ = 1.0;
    const ceilings: CeilingTri[] = [
      makeCeilingTri(-5, -5, ceilingZ, 5, 5, ceilingZ, 5, -5, ceilingZ, 0, 0, -1)!,
      makeCeilingTri(-5, -5, ceilingZ, -5, 5, ceilingZ, 5, 5, ceilingZ, 0, 0, -1)!,
    ];

    const world = new WorldState(new SbspFloorSampler(flatFloor, [], undefined, ceilings));
    const p = world.spawnPlayer(0, "Chief", 0);
    p.position = { x: 0, y: 0, z: 0 };
    p.floorZ = 0;
    p.groundNx = 0;
    p.groundNy = 0;
    p.groundNz = 1;
    p.airborne = false;

    world.applyInput(0, { updateId: 1, controlFlags: CONTROL_FLAG_JUMP });
    world.tick();
    assert.equal(p.airborne, true);

    world.applyInput(0, { updateId: 2, controlFlags: 0 });
    let hitCeiling = false;
    for (let i = 0; i < 30; i++) {
      world.tick();
      assert.ok(
        p.position.z <= ceilingZ - STANDING_HEIGHT + 1e-6,
        `tick ${i}: penetrated ceiling at z=${p.position.z} (limit=${ceilingZ - STANDING_HEIGHT})`,
      );
      if (Math.abs(p.position.z - (ceilingZ - STANDING_HEIGHT)) < 1e-5) {
        hitCeiling = true;
        assert.ok(p.vz <= 0, `expected vz <= 0 on ceiling hit, got ${p.vz}`);
      }
      assert.equal(p.position.x, 0, `tick ${i}: flat ceiling must not deflect x`);
      assert.equal(p.position.y, 0, `tick ${i}: flat ceiling must not deflect y`);
      assert.equal(p.vx, 0, `tick ${i}: flat ceiling must not impart vx`);
      assert.equal(p.vy, 0, `tick ${i}: flat ceiling must not impart vy`);
    }
    assert.equal(hitCeiling, true, "expected player jump to collide with low ceiling");
  });

  it("deflects player horizontally along a 45-degree sloped ceiling (standing and crouched)", () => {
    const flatFloor = [
      {
        minX: -5, maxX: 5, minY: -5, maxY: 5, nx: 0, ny: 0, nz: 1,
        ax: -5, ay: -5, az: 0, bx: 5, by: -5, bz: 0, cx: 5, cy: 5, cz: 0,
      },
      {
        minX: -5, maxX: 5, minY: -5, maxY: 5, nx: 0, ny: 0, nz: 1,
        ax: -5, ay: -5, az: 0, bx: 5, by: 5, bz: 0, cx: -5, cy: 5, cz: 0,
      },
    ];
    // 45° sloped ceiling plane passing through (0, 0, 1.0) with outward normal (-sqrt(1/2), 0, -sqrt(1/2)):
    // As x increases, ceiling z decreases (z = 1.0 - x). Jumping into it pushes player in -X.
    const invSqrt2 = Math.SQRT1_2;
    const planeZ = (x: number) => 1.0 - x;
    const slopedCeilings: CeilingTri[] = [
      makeCeilingTri(-3, -5, planeZ(-3), 3, 5, planeZ(3), 3, -5, planeZ(3), -invSqrt2, 0, -invSqrt2)!,
      makeCeilingTri(-3, -5, planeZ(-3), -3, 5, planeZ(-3), 3, 5, planeZ(3), -invSqrt2, 0, -invSqrt2)!,
    ];

    for (const [label, crouched, height] of [
      ["standing", false, STANDING_HEIGHT],
      ["crouched", true, CROUCH_HEIGHT],
    ] as const) {
      const world = new WorldState(new SbspFloorSampler(flatFloor, [], undefined, slopedCeilings));
      const p = world.spawnPlayer(0, "Chief", 0);
      // Place top hemisphere just below the sloped plane at x = 0 so the very first tick hits it.
      const sphereCenterZ = planeZ(0) - DEFAULT_BIPED_RADIUS - 0.01;
      const startZ = sphereCenterZ - (height - DEFAULT_BIPED_RADIUS);
      p.position = { x: 0, y: 0, z: startZ };
      p.floorZ = 0;
      p.airborne = true;
      p.crouchScale = crouched ? 1 : 0;
      p.controlFlags = crouched ? CONTROL_FLAG_CROUCH : 0;
      p.vx = 0;
      p.vy = 0;
      p.vz = JUMP_VELOCITY_PER_TICK;

      const expectedPreVz = JUMP_VELOCITY_PER_TICK - GRAVITY_PER_TICK_SQ;
      const expectedVn = expectedPreVz * -invSqrt2; // dot((0, 0, vz), (-1/sqrt2, 0, -1/sqrt2))
      const expectedVx = 0 - expectedVn * -invSqrt2;
      const expectedVz = expectedPreVz - expectedVn * -invSqrt2;

      world.tick();

      assert.ok(p.position.x < -1e-4, `${label}: expected -X push from sloped ceiling, got x=${p.position.x}`);
      assert.equal(p.position.y, 0, `${label}: unexpected Y push`);
      assert.ok(
        Math.abs(p.vx - expectedVx) < 1e-6,
        `${label}: vx=${p.vx} expected=${expectedVx}`,
      );
      assert.ok(
        Math.abs(p.vz - expectedVz) < 1e-6,
        `${label}: vz=${p.vz} expected=${expectedVz}`,
      );
    }
  });

  it("deflects upward jump against a Blood Gulch tree branch underside", (t) => {
    const mapPath = "F:\\haloce\\game\\maps\\bloodgulch.map";
    if (!fs.existsSync(mapPath)) {
      t.skip(`map file not found: ${mapPath}`);
      return;
    }

    const sampler = SbspFloorSampler.fromMapFile(mapPath);
    assert.ok(sampler.stats.sbspCeilingTris > 0);
    assert.ok(sampler.stats.sceneryCeilingTris > 0);

    // Under tree_desert_whitebark[19] branch underside at (39.59, -96.76), ceilZ ~ 1.876, nz ~ -0.817.
    const x = 39.59;
    const y = -96.76;
    const startZ = 1.0;
    const sweep = sampler.resolveCeilingCollision(
      { x, y, z: 1.25 },
      { x, y, z: 1.3 },
      DEFAULT_BIPED_RADIUS,
      STANDING_HEIGHT,
    );
    assert.equal(sweep.hit, true, "expected tree branch underside ceiling hit");
    assert.ok(sweep.nz <= -0.5);
    assert.ok(
      Math.hypot(sweep.x - x, sweep.y - y) > 1e-4,
      `expected 3D depenetration to push horizontally away from sloped branch, got (${sweep.x}, ${sweep.y})`,
    );
    assert.ok(sweep.normals.length > 0);

    const world = new WorldState(sampler);
    const p = world.spawnPlayer(0, "Chief", 0);
    p.position = { x, y, z: startZ };
    p.floorZ = 0;
    p.airborne = true;
    p.vz = JUMP_VELOCITY_PER_TICK;
    let deflectedHorizontally = false;
    for (let i = 0; i < 30; i++) {
      world.tick();
      if (Math.hypot(p.position.x - x, p.position.y - y) > 1e-4) {
        deflectedHorizontally = true;
      }
    }
    assert.equal(
      deflectedHorizontally,
      true,
      "expected player jump into sloped Blood Gulch tree branch to push horizontally",
    );
  });

  it("crouch-jumps under sloped undersides (-0.5 < nz < 0 and -0.707) with local614 folded into sweep and subtracted from vz", () => {
    const flatFloor = [
      {
        minX: -5, maxX: 5, minY: -5, maxY: 5, nx: 0, ny: 0, nz: 1,
        ax: -5, ay: -5, az: 0, bx: 5, by: -5, bz: 0, cx: 5, cy: 5, cz: 0,
      },
      {
        minX: -5, maxX: 5, minY: -5, maxY: 5, nx: 0, ny: 0, nz: 1,
        ax: -5, ay: -5, az: 0, bx: 5, by: 5, bz: 0, cx: -5, cy: 5, cz: 0,
      },
    ];

    const cases = [
      { label: "steep underside nz=-0.3", nx: -Math.sqrt(1 - 0.3 * 0.3), nz: -0.3 },
      { label: "45deg underside nz=-0.707", nx: -Math.SQRT1_2, nz: -Math.SQRT1_2 },
    ];

    for (const c of cases) {
      // Plane passing through (0, 0, 1.0): nx * x + nz * (z - 1.0) = 0
      const planeZ = (x: number) => 1.0 - (c.nx * x) / c.nz;
      const ceilings: CeilingTri[] = [
        makeCeilingTri(-3, -5, planeZ(-3), 3, 5, planeZ(3), 3, -5, planeZ(3), c.nx, 0, c.nz)!,
        makeCeilingTri(-3, -5, planeZ(-3), -3, 5, planeZ(-3), 3, 5, planeZ(3), c.nx, 0, c.nz)!,
      ];

      const flatFloorLower = [
        {
          minX: -5, maxX: 5, minY: -5, maxY: 5, nx: 0, ny: 0, nz: 1,
          ax: -5, ay: -5, az: -2, bx: 5, by: -5, bz: -2, cx: 5, cy: 5, cz: -2,
        },
        {
          minX: -5, maxX: 5, minY: -5, maxY: 5, nx: 0, ny: 0, nz: 1,
          ax: -5, ay: -5, az: -2, bx: 5, by: 5, bz: -2, cx: -5, cy: 5, cz: -2,
        },
      ];
      const sampler = new SbspFloorSampler(flatFloorLower, [], undefined, ceilings);
      assert.equal(sampler.ceilingTriangleCount, 2, `${c.label}: must be indexed in ceilingGrid`);

      const world = new WorldState(sampler);
      const p = world.spawnPlayer(0, "Chief", 0);
      // Place airborne player with startCrouchScale=0 holding crouch so local614 = +0.2 * (1/6).
      // Position upper sphere close enough to plane that vz + local614 penetrates it.
      const preVz = Math.fround(JUMP_VELOCITY_PER_TICK - GRAVITY_PER_TICK_SQ);
      const deltaCrouch = CROUCH_TRANSITION_PER_TICK;
      const local614 = Math.fround(Math.fround(STANDING_HEIGHT - CROUCH_HEIGHT) * deltaCrouch);
      const sweepZ = Math.fround(preVz + local614);

      const sphereZAt0 = 1.0 - (DEFAULT_BIPED_RADIUS + 0.01) / -c.nz;
      const startZ = Math.fround(sphereZAt0 - (STANDING_HEIGHT - DEFAULT_BIPED_RADIUS));
      p.position = { x: 0, y: 0, z: startZ };
      p.floorZ = -2;
      p.airborne = true;
      p.crouchScale = 0;
      p.controlFlags = CONTROL_FLAG_CROUCH;
      p.vx = 0;
      p.vy = 0;
      p.vz = JUMP_VELOCITY_PER_TICK;

      // Exact expected 1-plane slide on sweepDisp = (0, 0, preVz + local614), then subtract local614 from outVz.
      const vn = sweepZ * c.nz;
      const expectedVx = Math.fround(-vn * c.nx);
      const expectedOutVz = Math.fround(sweepZ - vn * c.nz);
      const expectedFinalVz = Math.fround(expectedOutVz - local614);

      world.tick();

      assert.ok(p.position.x < -1e-4, `${c.label}: expected -X deflection, got x=${p.position.x}`);
      assert.ok(
        Math.abs(p.vx - expectedVx) < 1e-5,
        `${c.label}: vx=${p.vx} expected=${expectedVx} (local614 must be in sweep deflection)`,
      );
      assert.ok(
        Math.abs(p.vz - expectedFinalVz) < 1e-5,
        `${c.label}: vz=${p.vz} expected=${expectedFinalVz} (local614 must be subtracted back out)`,
      );
      // Confirm local614 actually changed deflection compared to a non-crouch sweep (local614 = 0).
      const noCrouchVx = Math.fround(-(preVz * c.nz) * c.nx);
      assert.ok(
        Math.abs(p.vx - noCrouchVx) > 1e-3,
        `${c.label}: crouch-jump vx (${p.vx}) must differ from standing vx (${noCrouchVx})`,
      );
    }
  });

  it("uses start-of-tick crouchScale pillHeight during the 6-tick crouch/uncrouch ramp", () => {
    const flatFloor = [
      {
        minX: -5, maxX: 5, minY: -5, maxY: 5, nx: 0, ny: 0, nz: 1,
        ax: -5, ay: -5, az: -1, bx: 5, by: -5, bz: -1, cx: 5, cy: 5, cz: -1,
      },
      {
        minX: -5, maxX: 5, minY: -5, maxY: 5, nx: 0, ny: 0, nz: 1,
        ax: -5, ay: -5, az: -1, bx: 5, by: 5, bz: -1, cx: -5, cy: 5, cz: -1,
      },
    ];
    // Flat ceiling at z = 0.68:
    // - At crouchScale = 0 (pillHeight = 0.70): collides and pushes down.
    // - At crouchScale = 1/6 (pillHeight = 0.6667): clears ceiling completely.
    const ceilZ = 0.68;
    const ceilings: CeilingTri[] = [
      makeCeilingTri(-5, -5, ceilZ, 5, 5, ceilZ, 5, -5, ceilZ, 0, 0, -1)!,
      makeCeilingTri(-5, -5, ceilZ, -5, 5, ceilZ, 5, 5, ceilZ, 0, 0, -1)!,
    ];

    const world = new WorldState(new SbspFloorSampler(flatFloor, [], undefined, ceilings));
    const p = world.spawnPlayer(0, "Chief", 0);
    p.position = { x: 0, y: 0, z: 0 };
    p.floorZ = -1;
    p.airborne = true;
    p.vx = 0;
    p.vy = 0;
    p.vz = 0;
    p.crouchScale = 0;
    p.controlFlags = CONTROL_FLAG_CROUCH;

    // Tick 1: startCrouchScale = 0 -> sweep pillHeight = 0.70 > 0.68 (hits ceiling!)
    world.tick();
    assert.ok(
      p.position.z < 0,
      `tick 1 must use start-of-tick pillHeight=0.70 and hit ceiling at ${ceilZ}, got z=${p.position.z}`,
    );
    assert.equal(p.crouchScale, CROUCH_TRANSITION_PER_TICK);

    // Tick 2: startCrouchScale = 1/6 -> sweep pillHeight = 0.6667 < 0.68 (clears ceiling!)
    // Use ceiling at 0.72 so even after adding local614 (+0.0333) to z=0, pillHeight=0.6667 clears it.
    // Note: tick 1 had z=0 + (-0.0036 + 0.0333) + 0.70 = 0.7297 > 0.68 (hit!),
    // while at startCrouchScale=1/6 with ceilZ=0.71: 0 + 0.0298 + 0.6667 = 0.6965 < 0.71 (clears!).
    const ceilZ2 = 0.71;
    const world2 = new WorldState(
      new SbspFloorSampler(flatFloor, [], undefined, [
        makeCeilingTri(-5, -5, ceilZ2, 5, 5, ceilZ2, 5, -5, ceilZ2, 0, 0, -1)!,
        makeCeilingTri(-5, -5, ceilZ2, -5, 5, ceilZ2, 5, 5, ceilZ2, 0, 0, -1)!,
      ]),
    );
    const p2 = world2.spawnPlayer(0, "Chief", 0);
    p2.position = { x: 0, y: 0, z: 0 };
    p2.floorZ = -1;
    p2.airborne = true;
    p2.vx = 0;
    p2.vy = 0;
    p2.vz = 0;
    p2.crouchScale = 0;
    p2.controlFlags = CONTROL_FLAG_CROUCH;

    // With ceilZ2 = 0.71:
    // - Tick 1: startCrouchScale = 0 -> pillHeight = 0.70 -> top = 0.0298 + 0.70 = 0.7298 > 0.71 (HIT!)
    world2.tick();
    assert.ok(
      p2.position.z <= Math.fround(ceilZ2 - STANDING_HEIGHT) + 1e-5,
      `tick 1 must hit ceilZ2=${ceilZ2} with start pillHeight=0.70, got z=${p2.position.z}`,
    );
    // - Tick 2 (reset to z=0, startCrouchScale=1/6): pillHeight = 0.6667 -> top = 0.0298 + 0.6667 = 0.6964 < 0.71 (CLEAR!)
    p2.position = { x: 0, y: 0, z: 0 };
    p2.airborne = true;
    p2.vz = 0;
    world2.tick();
    const expectedLocal614 = Math.fround(
      Math.fround(STANDING_HEIGHT - CROUCH_HEIGHT) * CROUCH_TRANSITION_PER_TICK,
    );
    const expectedZ = Math.fround(Math.fround(-GRAVITY_PER_TICK_SQ) + expectedLocal614);
    assert.ok(
      Math.abs(p2.position.z - expectedZ) < 1e-6,
      `tick 2 must use start-of-tick pillHeight=0.6667 and clear ceilZ2=${ceilZ2}, got z=${p2.position.z} expected=${expectedZ}`,
    );
  });

  it("applies jump takeoff impulse straight up along world up (0, 0, 1) on a 30-degree ramp (FUN_00510d10)", () => {
    const deg30 = Math.PI / 6;
    const slope = Math.tan(deg30);
    const cos30 = Math.cos(deg30);
    const sin30 = Math.sin(deg30);
    const rampSampler = new SbspFloorSampler([
      {
        minX: -10, maxX: 10, minY: -5, maxY: 5, nx: -sin30, ny: 0, nz: cos30,
        ax: -10, ay: -5, az: -10 * slope, bx: 10, by: -5, bz: 10 * slope, cx: 10, cy: 5, cz: 10 * slope,
      },
      {
        minX: -10, maxX: 10, minY: -5, maxY: 5, nx: -sin30, ny: 0, nz: cos30,
        ax: -10, ay: -5, az: -10 * slope, bx: 10, by: 5, bz: 10 * slope, cx: -10, cy: 5, cz: -10 * slope,
      },
    ]);

    const world = new WorldState(rampSampler);
    const p = world.spawnPlayer(0, "Chief", 0);
    p.position = { x: 0, y: 0, z: 0 };
    p.floorZ = 0;
    p.groundNx = -sin30;
    p.groundNy = 0;
    p.groundNz = cos30;
    p.airborne = false;
    p.vx = 0;
    p.vy = 0;
    p.vz = 0;

    world.applyInput(0, { updateId: 1, controlFlags: CONTROL_FLAG_JUMP });
    world.tick();

    assert.equal(p.airborne, true);
    assert.equal(p.vx, 0, `expected zero horizontal impulse vx on ramp jump, got ${p.vx}`);
    assert.equal(p.vy, 0, `expected zero horizontal impulse vy on ramp jump, got ${p.vy}`);
    assert.equal(p.vz, JUMP_VELOCITY_PER_TICK, `expected ramp jump vz=${JUMP_VELOCITY_PER_TICK}, got ${p.vz}`);
  });

  it("blocks uncrouching and gates jump takeoff under a low ceiling (outputFlags & 4)", () => {
    const flatFloor = [
      {
        minX: -5, maxX: 5, minY: -5, maxY: 5, nx: 0, ny: 0, nz: 1,
        ax: -5, ay: -5, az: 0, bx: 5, by: -5, bz: 0, cx: 5, cy: 5, cz: 0,
      },
      {
        minX: -5, maxX: 5, minY: -5, maxY: 5, nx: 0, ny: 0, nz: 1,
        ax: -5, ay: -5, az: 0, bx: 5, by: 5, bz: 0, cx: -5, cy: 5, cz: 0,
      },
    ];
    // Low ceiling over x <= 0.5 at z = 0.60 (fits CROUCH_HEIGHT = 0.50, blocks STANDING_HEIGHT = 0.70).
    const ceilZ = 0.6;
    const ceilings: CeilingTri[] = [
      makeCeilingTri(-5, -5, ceilZ, 0.5, 5, ceilZ, 0.5, -5, ceilZ, 0, 0, -1)!,
      makeCeilingTri(-5, -5, ceilZ, -5, 5, ceilZ, 0.5, 5, ceilZ, 0, 0, -1)!,
    ];

    const world = new WorldState(new SbspFloorSampler(flatFloor, [], undefined, ceilings));
    const p = world.spawnPlayer(0, "Chief", 0);
    p.position = { x: 0, y: 0, z: 0 };
    p.floorZ = 0;
    p.groundNx = 0;
    p.groundNy = 0;
    p.groundNz = 1;
    p.airborne = false;
    p.crouchScale = 1.0;
    p.jumpTimer = 10;

    // Release crouch and press jump while under the low ceiling.
    world.applyInput(0, { updateId: 1, controlFlags: CONTROL_FLAG_JUMP });
    world.tick();

    assert.equal(p.crouchBlocked, true, "expected uncrouch to be blocked under z=0.60 ceiling");
    assert.equal(p.crouchScale, 1.0, "expected crouchScale to stay crouched");
    assert.equal(p.airborne, false, "expected jump takeoff to be skipped when crouchBlocked");
    assert.equal(p.vz, 0);
    assert.equal(p.jumpTimer, 10, "expected jumpTimer update to be skipped when crouchBlocked");

    // Move out from under the ceiling (x = 1.5 > 0.5 + radius): uncrouch & jump now succeed.
    p.position.x = 1.5;
    world.tick();
    assert.equal(p.crouchBlocked, false, "expected headroom clear outside ceiling");
    assert.ok(p.crouchScale < 1.0, "expected crouchScale to ramp down when headroom is clear");
    assert.equal(p.airborne, true, "expected jump takeoff to succeed once headroom is clear");
    assert.equal(p.vz, JUMP_VELOCITY_PER_TICK);
  });

  it("clips velocity across 1-plane slide, 2-plane crease, and 3-plane stop (FUN_004f00f0)", () => {
    const v = { x: 1, y: 1, z: 1 };
    const nX = { nx: -1, ny: 0, nz: 0 };
    const nY = { nx: 0, ny: -1, nz: 0 };
    const nZ = { nx: 0, ny: 0, nz: -1 };

    const s1 = clipVelocityAgainstPlanes(v, [nX]);
    assert.equal(s1.activePlaneCount, 1);
    assert.deepEqual({ vx: s1.vx, vy: s1.vy, vz: s1.vz }, { vx: 0, vy: 1, vz: 1 });

    const s2 = clipVelocityAgainstPlanes(v, [nX, nY]);
    assert.equal(s2.activePlaneCount, 2);
    assert.ok(Math.abs(s2.vx) < 1e-6 && Math.abs(s2.vy) < 1e-6 && Math.abs(s2.vz - 1) < 1e-6);

    const s3 = clipVelocityAgainstPlanes(v, [nX, nY, nZ]);
    assert.equal(s3.activePlaneCount, 3);
    assert.deepEqual({ vx: s3.vx, vy: s3.vy, vz: s3.vz }, { vx: 0, vy: 0, vz: 0 });
  });

  it("uses closest-point normal on ceiling edge/vertex contacts and face normal on interior hits (FUN_004ed6d0)", () => {
    const ceilZ = 1.0;
    // Flat ceiling triangle (face normal 0, 0, -1) covering x in [0, 2], y in [-1, 1].
    const ceilings: CeilingTri[] = [
      makeCeilingTri(0, -1, ceilZ, 2, 0, ceilZ, 0, 1, ceilZ, 0, 0, -1)!,
    ];
    const sampler = new SbspFloorSampler([], [], undefined, ceilings);

    // 1. Edge contact: upper sphere center at (-0.1, 0, 0.85) is within radius 0.2 of edge x=0, z=1.0.
    // Closest point is (0, 0, 1.0), so normal must be normalize(-0.1, 0, -0.15), NOT (0, 0, -1).
    const headOffset = STANDING_HEIGHT - DEFAULT_BIPED_RADIUS;
    const edgeRes = sampler.resolvePillCollision(
      { x: -0.1, y: 0, z: 0.8 - headOffset },
      { x: 0, y: 0, z: 0.05 },
      DEFAULT_BIPED_RADIUS,
      STANDING_HEIGHT,
    );
    assert.equal(edgeRes.hitCeiling, true, "expected ceiling edge hit");
    assert.equal(edgeRes.normals.length, 1);
    const invLen = 1 / Math.hypot(-0.1, -0.15);
    assert.ok(
      Math.abs(edgeRes.normals[0].nx - -0.1 * invLen) < 1e-5,
      `expected edge normal nx=${-0.1 * invLen}, got ${edgeRes.normals[0].nx}`,
    );
    assert.ok(
      Math.abs(edgeRes.normals[0].ny) < 1e-5,
      `expected edge normal ny=0, got ${edgeRes.normals[0].ny}`,
    );
    assert.ok(
      Math.abs(edgeRes.normals[0].nz - -0.15 * invLen) < 1e-5,
      `expected edge normal nz=${-0.15 * invLen}, got ${edgeRes.normals[0].nz}`,
    );
    assert.ok(edgeRes.x < -0.1, `expected -X depenetration away from edge, got x=${edgeRes.x}`);

    // 2. Interior contact: upper sphere center at (0.5, 0, 0.85) hits interior face.
    // Normal must stay exact triangle face normal (0, 0, -1) with zero X/Y deflection.
    const intRes = sampler.resolvePillCollision(
      { x: 0.5, y: 0, z: 0.8 - headOffset },
      { x: 0, y: 0, z: 0.05 },
      DEFAULT_BIPED_RADIUS,
      STANDING_HEIGHT,
    );
    assert.equal(intRes.hitCeiling, true, "expected ceiling interior hit");
    assert.equal(intRes.normals.length, 1);
    assert.deepEqual(intRes.normals[0], { nx: 0, ny: 0, nz: -1 });
    assert.equal(intRes.x, 0.5);
    assert.equal(intRes.y, 0);
  });

  it("clips grounded movement against a sloped non-walkable rock wall (nz = 0.25) with smooth 1-plane slide", () => {
    const flatFloor = [
      {
        minX: -10, maxX: 10, minY: -10, maxY: 10, nx: 0, ny: 0, nz: 1,
        ax: -10, ay: -10, az: 0, bx: 10, by: -10, bz: 0, cx: 10, cy: 10, cz: 0,
      },
      {
        minX: -10, maxX: 10, minY: -10, maxY: 10, nx: 0, ny: 0, nz: 1,
        ax: -10, ay: -10, az: 0, bx: 10, by: 10, bz: 0, cx: -10, cy: 10, cz: 0,
      },
    ];

    // Sloped non-walkable rock face with nz = 0.25, angled diagonally so walking +X
    // slides along the horizontal crease cross((0, 0, 1), (rnx, rny, 0.25)).
    const rnz = 0.25;
    const horizLen = Math.sqrt(1 - rnz * rnz);
    const rnx = -0.6 * horizLen;
    const rny = -0.8 * horizLen;

    // Plane passing through (0, 0, 0): rnx * x + rny * y + rnz * z = 0
    // Parametrize along horizontal tangent t = (-rny, rnx, 0) / horizLen and slope up u.
    const tx = -rny / horizLen;
    const ty = rnx / horizLen;
    // Slope vector perpendicular to both n and t: s = cross(n, t)
    const sx = rny * 0 - rnz * ty;
    const sy = rnz * tx - rnx * 0;
    const sz = rnx * ty - rny * tx;

    const pt = (u: number, v: number): [number, number, number] => [
      tx * u + sx * v,
      ty * u + sy * v,
      sz * v,
    ];
    const p0 = pt(-5, -2);
    const p1 = pt(5, -2);
    const p2 = pt(5, 5);
    const p3 = pt(-5, 5);

    const rockWalls: WallTri[] = [
      makeWallTri(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2], rnx, rny, rnz, "scen:rock")!,
      makeWallTri(p0[0], p0[1], p0[2], p2[0], p2[1], p2[2], p3[0], p3[1], p3[2], rnx, rny, rnz, "scen:rock")!,
    ];

    const world = new WorldState(new SbspFloorSampler(flatFloor, rockWalls));
    const p = world.spawnPlayer(0, "Chief", 0);
    // Start clear of initial penetration (sd >= r = 0.2) so walking +X tests a clean swept contact.
    p.position = { x: -0.3, y: 0, z: 0 };
    p.floorZ = 0;
    p.groundNx = 0;
    p.groundNy = 0;
    p.groundNz = 1;
    p.airborne = false;
    p.vx = 0.06;
    p.vy = 0;
    p.vz = 0;

    world.applyInput(0, {
      updateId: 1,
      yaw: 0,
      controlFlags: 0,
      digitalThrottle: { forward: true, back: false, left: false, right: false },
    });

    const expectedStartX = p.position.x;
    for (let i = 0; i < 10; i++) {
      world.tick();
      const sd = rnx * p.position.x + rny * p.position.y + rnz * (p.position.z + DEFAULT_BIPED_RADIUS);
      assert.ok(sd >= DEFAULT_BIPED_RADIUS - 1e-4, `tick ${i + 1}: must not tunnel through rock plane, sd=${sd}`);
      assert.ok(p.vz > -0.02 && p.vz < 0.03, `tick ${i + 1}: expected only small retail 1-plane deflection, got vz=${p.vz}`);
      assert.ok(p.position.z >= -1e-4 && p.position.z < 0.15, `tick ${i + 1}: must not launch into the sky, got z=${p.position.z}`);
    }

    // Verify clean horizontal slide along the tangent (-0.8, 0.6, 0) (rnx*vx + rny*vy == 0)
    const dotRock = p.vx * rnx + p.vy * rny + p.vz * rnz;
    assert.ok(Math.abs(dotRock) < 1e-5, `expected velocity tangent to rock plane, dot=${dotRock}`);
    assert.ok(p.position.x < expectedStartX || p.position.y < -0.05, `expected horizontal slide along rock crease, got (${p.position.x}, ${p.position.y})`);
    assert.ok(Math.hypot(p.vx, p.vy) > 0.04, `expected sustained horizontal slide speed without maxAccel starvation, got (${p.vx}, ${p.vy})`);
  });

  it("crouch-jumping under tree_desert_dead[20] hits the underside with nz < 0 instead of 2D wall shoving", (t) => {
    const mapPath = "F:\\haloce\\game\\maps\\bloodgulch.map";
    if (!fs.existsSync(mapPath)) {
      t.skip(`map file not found: ${mapPath}`);
      return;
    }

    const sampler = SbspFloorSampler.fromMapFile(mapPath);
    const world = new WorldState(sampler);
    const p = world.spawnPlayer(0, "Chief", 0);
    const startX = 80.719;
    const startY = -149.980;
    const startZ = 0.069;
    p.position = { x: startX, y: startY, z: startZ };
    const fl = sampler.sampleFloor(startX, startY, startZ);
    p.floorZ = fl?.z ?? startZ;
    p.groundNx = fl?.nx ?? 0;
    p.groundNy = fl?.ny ?? 0;
    p.groundNz = fl?.nz ?? 1;
    p.crouchScale = 1.0;
    p.airborne = false;
    p.jumpTimer = 10;

    world.applyInput(0, {
      updateId: 1,
      yaw: 0,
      controlFlags: CONTROL_FLAG_CROUCH | CONTROL_FLAG_JUMP,
      digitalThrottle: { forward: false, back: false, left: false, right: false },
    });

    let hitUnderside = false;
    let maxTickHorizShove = 0;
    let flatWallHits = 0;
    for (let i = 0; i < 25; i++) {
      const prev = { x: p.position.x, y: p.position.y, z: p.position.z };
      const preVz = p.vz;
      const wasAirborne = p.airborne;
      const pillRes = sampler.resolvePillCollision(
        prev,
        {
          x: p.vx,
          y: p.vy,
          z: Math.fround(wasAirborne ? preVz - GRAVITY_PER_TICK_SQ : preVz),
        },
        DEFAULT_BIPED_RADIUS,
        CROUCH_HEIGHT,
        wasAirborne ? 0 : undefined,
      );
      for (const h of pillRes.hits) {
        if (h.nz < 0) {
          hitUnderside = true;
        }
        if (Math.abs(h.nz) < 1e-4) {
          flatWallHits += 1;
        }
      }
      world.tick();
      const tickShove = Math.hypot(p.position.x - prev.x, p.position.y - prev.y);
      if (tickShove > maxTickHorizShove) {
        maxTickHorizShove = tickShove;
      }
      if (hitUnderside && pillRes.hitCeiling) {
        assert.ok(
          p.vz < preVz - GRAVITY_PER_TICK_SQ,
          `expected underside hit to clip vz (preVz=${preVz}, postVz=${p.vz})`,
        );
      }
    }

    assert.equal(hitUnderside, true, "expected upper hemisphere to hit tree_desert_dead[20] underside with nz < 0");
    assert.equal(flatWallHits, 0, `expected zero flattened nz=0 wall hits, got ${flatWallHits}`);
    assert.ok(
      maxTickHorizShove < 0.05,
      `expected smooth 3D deflection without large sideways shove, got maxTickHorizShove=${maxTickHorizShove.toFixed(4)}`,
    );
  });

  it("slides smoothly when walking diagonally into a sloped non-walkable rock side (nz = 0.4) without zeroing velocity", () => {
    // Flat walkable ground at z = 0.
    const flatFloor = [
      {
        minX: -5, maxX: 5, minY: -5, maxY: 5, nx: 0, ny: 0, nz: 1,
        ax: -5, ay: -5, az: 0, bx: 5, by: -5, bz: 0, cx: 5, cy: 5, cz: 0,
      },
      {
        minX: -5, maxX: 5, minY: -5, maxY: 5, nx: 0, ny: 0, nz: 1,
        ax: -5, ay: -5, az: 0, bx: 5, by: 5, bz: 0, cx: -5, cy: 5, cz: 0,
      },
    ];

    // Non-walkable sloped rock face (nz = 0.4 < cos 45 deg), angled diagonally in XY
    // so walking +X slides smoothly along the rock face.
    // Indexed in BOTH floor tris (non-walkable) and wall tris to verify the legacy
    // steep-slope velocity-zeroing branch is gone and does not snap z up.
    const rnz = 0.4;
    const hMag = Math.sqrt(1 - rnz * rnz);
    const rnx = -hMag * Math.SQRT1_2;
    const rny = -hMag * Math.SQRT1_2;
    const dx = -rny;
    const dy = rnx;
    const dzPlane = (z: number) => (-rnz * z) / (rnx * dx + rny * dy + 1e-12); // unused; build directly along plane
    void dzPlane;
    // Build orthonormal tangent pair (u, v) on the rock plane passing through (0.25, 0, 0):
    const ux = Math.SQRT1_2;
    const uy = -Math.SQRT1_2;
    const uz = 0; // dot(u, n) = rnx*ux + rny*uy = 0
    const vx = rny * uz - rnz * uy;
    const vy = rnz * ux - rnx * uz;
    const vz = rnx * uy - rny * ux; // points roughly upward along the slope

    const anchorX = 0.25;
    const anchorY = 0;
    const anchorZ = 0;
    const makePt = (s: number, t: number): [number, number, number] => [
      anchorX + s * ux + t * vx,
      anchorY + s * uy + t * vy,
      anchorZ + s * uz + t * vz,
    ];
    const p0 = makePt(-2, 0);
    const p1 = makePt(2, 0);
    const p2 = makePt(2, 1.5);
    const p3 = makePt(-2, 1.5);

    const rockFloors = [
      ...flatFloor,
      {
        minX: Math.min(p0[0], p1[0], p2[0]) - 1e-4,
        maxX: Math.max(p0[0], p1[0], p2[0]) + 1e-4,
        minY: Math.min(p0[1], p1[1], p2[1]) - 1e-4,
        maxY: Math.max(p0[1], p1[1], p2[1]) + 1e-4,
        nx: rnx, ny: rny, nz: rnz,
        ax: p0[0], ay: p0[1], az: p0[2],
        bx: p1[0], by: p1[1], bz: p1[2],
        cx: p2[0], cy: p2[1], cz: p2[2],
        source: "scen:rock_slope",
      },
      {
        minX: Math.min(p0[0], p2[0], p3[0]) - 1e-4,
        maxX: Math.max(p0[0], p2[0], p3[0]) + 1e-4,
        minY: Math.min(p0[1], p2[1], p3[1]) - 1e-4,
        maxY: Math.max(p0[1], p2[1], p3[1]) + 1e-4,
        nx: rnx, ny: rny, nz: rnz,
        ax: p0[0], ay: p0[1], az: p0[2],
        bx: p2[0], by: p2[1], bz: p2[2],
        cx: p3[0], cy: p3[1], cz: p3[2],
        source: "scen:rock_slope",
      },
    ];
    const rockWalls: WallTri[] = [
      makeWallTri(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2], rnx, rny, rnz, "scen:rock_slope")!,
      makeWallTri(p0[0], p0[1], p0[2], p2[0], p2[1], p2[2], p3[0], p3[1], p3[2], rnx, rny, rnz, "scen:rock_slope")!,
    ];

    const world = new WorldState(new SbspFloorSampler(rockFloors, rockWalls));
    const p = world.spawnPlayer(0, "Chief", 0);
    p.position = { x: 0.0, y: 0, z: 0 };
    p.floorZ = 0;
    p.groundNx = 0;
    p.groundNy = 0;
    p.groundNz = 1;
    p.yaw = 0;
    p.vx = 0.07;
    p.vy = 0;
    p.vz = 0;
    p.digitalThrottle = { forward: true, back: false, left: false, right: false };

    let minSlideSpeed = Infinity;
    for (let t = 0; t < 10; t++) {
      world.tick();
      const sd = rnx * (p.position.x - anchorX) + rny * (p.position.y - anchorY) + rnz * (p.position.z + DEFAULT_BIPED_RADIUS - anchorZ);
      assert.ok(sd >= DEFAULT_BIPED_RADIUS - 1e-4, `tick ${t}: must not tunnel through rock plane, sd=${sd}`);
      assert.ok(p.vz > -0.02 && p.vz < 0.04, `tick ${t}: expected only small retail 1-plane deflection, got vz=${p.vz}`);
      assert.ok(p.position.z >= -1e-4 && p.position.z < 0.25, `tick ${t}: must not launch into the sky, got z=${p.position.z}`);
      const speed = Math.hypot(p.vx, p.vy);
      if (speed < minSlideSpeed) minSlideSpeed = speed;
      assert.ok(speed > 0.03, `tick ${t}: velocity must not be zeroed, got (${p.vx}, ${p.vy})`);
    }
    assert.ok(p.position.y < -0.1, `expected smooth tangential slide along rock in -Y, got (${p.position.x}, ${p.position.y})`);
    assert.ok(minSlideSpeed > 0.03, `expected sustained slide speed, got minSlideSpeed=${minSlideSpeed}`);
  });

  it("dips smoothly via lower-hemisphere edge support and detaches at n.z < cos 45 deg (dx ~= 0.1414)", () => {
    const r = DEFAULT_BIPED_RADIUS;
    const maxHoriz = r * Math.SQRT1_2; // r * sin 45 deg ~= 0.141421

    // Elevated flat roof at z = 2.0 with a corner at (0, 0), spanning x <= 0, y <= 0,
    // over lower ground at z = 0.0.
    const roofSampler = new SbspFloorSampler([
      {
        minX: -5, maxX: 0, minY: -5, maxY: 0, nx: 0, ny: 0, nz: 1,
        ax: -5, ay: -5, az: 2, bx: 0, by: -5, bz: 2, cx: 0, cy: 0, cz: 2,
      },
      {
        minX: -5, maxX: 0, minY: -5, maxY: 0, nx: 0, ny: 0, nz: 1,
        ax: -5, ay: -5, az: 2, bx: 0, by: 0, bz: 2, cx: -5, cy: 0, cz: 2,
      },
      {
        minX: -5, maxX: 5, minY: -5, maxY: 5, nx: 0, ny: 0, nz: 1,
        ax: -5, ay: -5, az: 0, bx: 5, by: -5, bz: 0, cx: 5, cy: 5, cz: 0,
      },
      {
        minX: -5, maxX: 5, minY: -5, maxY: 5, nx: 0, ny: 0, nz: 1,
        ax: -5, ay: -5, az: 0, bx: 5, by: 5, bz: 0, cx: -5, cy: 5, cz: 0,
      },
    ]);

    // Test exact lower-hemisphere detachment at 22.5 degrees (midway between old 8-point ring spokes).
    // At dist = 0.135 (< 0.1414): supported, dipped z = 2 + sqrt(r^2 - d^2) - r, n.z = sqrt(r^2 - d^2)/r.
    // At dist = 0.145 (> 0.1414): n.z < cos 45 deg -> returns null (detached).
    const angle = Math.PI / 8; // 22.5 deg
    const distInside = 0.135;
    const distOutside = 0.145;
    const insideSample = roofSampler.sampleWalkableFloorSupport(
      Math.cos(angle) * distInside,
      Math.sin(angle) * distInside,
      2.0,
      r,
    );
    assert.ok(insideSample !== null, "distance 0.135 (< r*sin 45 deg) must be supported");
    const expectedGap = Math.sqrt(r * r - distInside * distInside);
    assert.ok(
      Math.abs(insideSample.z - (2.0 + expectedGap - r)) < 1e-6,
      `expected dipped z=${2.0 + expectedGap - r}, got ${insideSample.z}`,
    );
    assert.ok(
      Math.abs(insideSample.nz - expectedGap / r) < 1e-6,
      `expected edge normal nz=${expectedGap / r}, got ${insideSample.nz}`,
    );
    assert.equal(
      roofSampler.sampleWalkableFloorSupport(
        Math.cos(angle) * distOutside,
        Math.sin(angle) * distOutside,
        2.0,
        r,
      ),
      null,
      "distance 0.145 (> r*sin 45 deg, n.z < cos 45 deg) must detach",
    );

    // Full step-off trajectory walking at 0.075 wu/tick off a synthetic 90-degree flat ledge at x = 0.
    const ledgeWorld = new WorldState(roofSampler);
    const lp = ledgeWorld.spawnPlayer(0, "Chief", 0);
    lp.position = { x: -0.02, y: -1.0, z: 2.0 };
    lp.floorZ = 2.0;
    lp.groundNx = 0;
    lp.groundNy = 0;
    lp.groundNz = 1;
    lp.yaw = 0;
    lp.vx = WALK_SPEED_PER_TICK;
    lp.vy = 0;
    lp.vz = 0;
    lp.digitalThrottle = { forward: true, back: false, left: false, right: false };

    let sawDippedEdge = false;
    let detachTick = -1;
    let prevAirPosZ = 0;
    let prevAirVz = 0;
    for (let t = 1; t <= 10; t++) {
      ledgeWorld.tick();
      const dx = Math.max(0, lp.position.x);
      if (!lp.airborne) {
        assert.ok(
          dx <= maxHoriz + 1e-4,
          `tick ${t}: must not stay grounded past r*sin 45 deg (dx=${dx})`,
        );
        if (dx > 0) {
          sawDippedEdge = true;
          const gap = Math.sqrt(r * r - dx * dx);
          const sagitta = r - gap;
          assert.ok(lp.position.z <= 2.0, `tick ${t}: expected lower-hemisphere support <= 2.0, got ${lp.position.z}`);
          if (sagitta >= GROUND_STICK_BIAS) {
            assert.ok(
              Math.abs(lp.position.z - Math.fround(2.0 + gap - r)) < 1e-4,
              `tick ${t}: z=${lp.position.z} expected ~${2.0 + gap - r}`,
            );
          } else {
            // Under retail FUN_004ee4f0 + DAT_0056b088 (0.0078125 wu), sagitta < 0.0078125 stays flat at z = 2.0.
            assert.equal(lp.position.z, 2.0, `tick ${t}: expected flat z=2.0 when sagitta=${sagitta} < ${GROUND_STICK_BIAS}`);
          }
          assert.ok(
            lp.groundNz >= Math.fround(0.70710677),
            `tick ${t}: expected grounded normal nz >= cos 45 deg, got ${lp.groundNz}`,
          );
        }
      } else {
        detachTick = t;
        // Under retail FUN_004ee4f0 + DAT_0056b088 (0.0078125 wu), a full-speed step
        // past the edge detaches cleanly once sagitta exceeds 0.0078125 wu.
        assert.ok(dx > 0, `tick ${t}: must detach past edge x=0 (dx=${dx})`);
        prevAirPosZ = lp.position.z;
        prevAirVz = lp.vz;
        break;
      }
    }
    assert.ok(detachTick > 0, "expected player to detach off synthetic 90-degree ledge");

    // Verify exact free-fall integration with no terminal velocity / air drag clamp.
    let expectedZ = prevAirPosZ;
    let expectedVz = prevAirVz;
    for (let k = 1; k <= 25; k++) {
      ledgeWorld.tick();
      expectedVz = Math.fround(expectedVz - GRAVITY_PER_TICK_SQ);
      expectedZ = Math.fround(expectedZ + expectedVz);
      if (expectedZ <= 0) break;
      assert.equal(lp.airborne, true);
      assert.equal(lp.vz, expectedVz, `fall tick ${k}: vz mismatch`);
      assert.equal(lp.position.z, expectedZ, `fall tick ${k}: z mismatch`);
    }
  });

  it("walks off the Blood Gulch base roof edge with lower-hemisphere dip and cos 45 deg detachment", (t) => {
    const mapPath = "F:\\haloce\\game\\maps\\bloodgulch.map";
    if (!fs.existsSync(mapPath)) {
      t.skip(`map file not found: ${mapPath}`);
      return;
    }

    const sampler = SbspFloorSampler.fromMapFile(mapPath);
    const world = new WorldState(sampler);
    const p = world.spawnPlayer(0, "Chief", 0);
    // Start on the Red Base roof edge strip at y = -157.53, z = 1.7035 walking +X at 0.075 wu/tick.
    const startX = 100.15;
    const startY = -157.53;
    const roof = sampler.sampleFloor(startX, startY, 1.704);
    assert.ok(roof !== null, "expected Red Base roof floor sample at startX");
    p.position = { x: startX, y: startY, z: roof.z };
    p.floorZ = roof.z;
    p.groundNx = roof.nx;
    p.groundNy = roof.ny;
    p.groundNz = roof.nz;
    p.yaw = 0;
    p.vx = WALK_SPEED_PER_TICK;
    p.vy = 0;
    p.vz = 0;
    p.airborne = false;
    p.digitalThrottle = { forward: true, back: false, left: false, right: false };

    let sawDip = false;
    let detachX = -1;
    let detachTick = -1;
    for (let tick = 1; tick <= 12; tick++) {
      world.tick();
      if (!p.airborne) {
        if (p.position.x > 100.205) {
          sawDip = true;
          assert.ok(
            p.position.z < roof.z,
            `tick ${tick}: expected roof-edge dip below ${roof.z}, got ${p.position.z} at x=${p.position.x}`,
          );
          assert.ok(
            p.groundNz >= Math.fround(0.70710677),
            `tick ${tick}: grounded edge normal must satisfy n.z >= cos 45 deg, got ${p.groundNz}`,
          );
        }
      } else {
        detachX = p.position.x;
        detachTick = tick;
        break;
      }
    }

    assert.equal(sawDip, true, "expected lower-hemisphere dip over Blood Gulch base roof edge");
    assert.ok(detachTick > 0, "expected player to detach off Blood Gulch base roof edge");
    // Under retail FUN_004ee4f0 + DAT_0056b088 (0.0078125 wu), a 0.075 wu step past
    // the roof edge detaches cleanly once sagitta > 0.0078125 wu.
    assert.ok(
      detachX > 100.205 && detachX < 100.46,
      `expected detachment past roof edge (100.205..100.46), got x=${detachX.toFixed(4)} at tick=${detachTick}`,
    );
  });

  it("lands back on top of scen:boulder_crouch[7] after jumping straight up instead of being shoved off", (t) => {
    const mapPath = "F:\\haloce\\game\\maps\\bloodgulch.map";
    if (!fs.existsSync(mapPath)) {
      t.skip(`map file not found: ${mapPath}`);
      return;
    }

    const sampler = SbspFloorSampler.fromMapFile(mapPath);
    const world = new WorldState(sampler);
    const p = world.spawnPlayer(0, "Chief", 0);

    const startX = 85.52;
    const startY = -150.264;
    const startZ = 0.425;
    const rockFloor = sampler.sampleFloor(startX, startY, startZ);
    assert.ok(rockFloor !== null, "expected floor sample on scen:boulder_crouch[7]");
    assert.equal(rockFloor.source, "scen:boulder_crouch[7]");
    assert.equal(rockFloor.walkable, true);

    p.position = { x: Math.fround(startX), y: Math.fround(startY), z: Math.fround(rockFloor.z) };
    p.floorZ = rockFloor.z;
    p.groundNx = rockFloor.nx;
    p.groundNy = rockFloor.ny;
    p.groundNz = rockFloor.nz;
    p.vx = 0;
    p.vy = 0;
    p.vz = 0;
    p.airborne = false;
    p.jumpTimer = 10;
    p.digitalThrottle = { forward: false, back: false, left: false, right: false };

    // Takeoff straight up
    world.applyInput(0, { updateId: 1, controlFlags: CONTROL_FLAG_JUMP });
    world.tick();
    assert.equal(p.airborne, true);
    assert.equal(p.vz, JUMP_VELOCITY_PER_TICK);

    // Release jump and simulate until landing
    world.applyInput(0, { updateId: 2, controlFlags: 0 });
    let landedTick = -1;
    for (let tick = 1; tick <= 60; tick++) {
      world.tick();
      if (!p.airborne) {
        landedTick = tick;
        break;
      }
    }

    assert.ok(landedTick > 0, "expected player to land back on scen:boulder_crouch[7]");
    assert.equal(p.airborne, false);
    const vn1 = p.vx * p.groundNx + p.vy * p.groundNy + p.vz * p.groundNz;
    assert.ok(
      Math.abs(vn1) < 1e-4,
      `expected landing velocity tangent to boulder slope (dot(v,n)=${vn1})`,
    );
    assert.ok(
      Math.abs(p.position.x - startX) < 0.05,
      `expected x back on top of boulder (~${startX}), got ${p.position.x}`,
    );
    assert.ok(
      Math.abs(p.position.y - startY) < 0.05,
      `expected y back on top of boulder (~${startY}), got ${p.position.y}`,
    );
    // On a sloped boulder face (nz ~= 0.72-0.78), the 3D capsule rests at z_ray + r*(1/nz - 1) ~= 0.48.
    assert.ok(
      Math.abs(p.position.z - startZ) < 0.08,
      `expected z back on top of boulder (~${startZ}..0.485), got ${p.position.z}`,
    );
  });

  it("lands grounded on walkable resolvePillCollision contact on scen:boulder_crouch[7] instead of surfing airborne", (t) => {
    const mapPath = "F:\\haloce\\game\\maps\\bloodgulch.map";
    if (!fs.existsSync(mapPath)) {
      t.skip(`map file not found: ${mapPath}`);
      return;
    }

    const sampler = SbspFloorSampler.fromMapFile(mapPath);
    const world = new WorldState(sampler);
    const p = world.spawnPlayer(0, "Chief", 0);

    const startX = 85.947;
    const startY = -149.741;
    const startZ = 0.368;
    const rockFloor = sampler.sampleFloor(startX, startY, startZ);
    assert.ok(rockFloor !== null, "expected floor sample near scen:boulder_crouch[7]");

    p.position = { x: Math.fround(startX), y: Math.fround(startY), z: Math.fround(startZ) };
    p.floorZ = rockFloor.z;
    p.groundNx = rockFloor.nx;
    p.groundNy = rockFloor.ny;
    p.groundNz = rockFloor.nz;
    p.vx = 0;
    p.vy = 0;
    p.vz = 0;
    p.airborne = false;
    p.jumpTimer = 10;
    p.digitalThrottle = { forward: false, back: false, left: false, right: false };

    // Takeoff straight up
    world.applyInput(0, { updateId: 1, controlFlags: CONTROL_FLAG_JUMP });
    world.tick();
    assert.equal(p.airborne, true);
    assert.equal(p.vz, JUMP_VELOCITY_PER_TICK);

    // Release jump and simulate until landing
    world.applyInput(0, { updateId: 2, controlFlags: 0 });
    let landedTick = -1;
    for (let tick = 1; tick <= 60; tick++) {
      world.tick();
      if (!p.airborne) {
        landedTick = tick;
        break;
      }
    }

    assert.ok(landedTick > 0, "expected player to land on scen:boulder_crouch[7]");
    assert.ok(
      landedTick >= 35 && landedTick <= 41,
      `expected landing on contact tick (~38), got tick=${landedTick}`,
    );
    assert.equal(p.airborne, false);
    const vn2 = p.vx * p.groundNx + p.vy * p.groundNy + p.vz * p.groundNz;
    assert.ok(
      Math.abs(vn2) < 1e-4,
      `expected landing velocity tangent to boulder slope (dot(v,n)=${vn2})`,
    );
    assert.ok(
      p.groundNz >= Math.fround(0.70710677),
      `expected walkable ground normal (nz >= cos 45 deg), got ${p.groundNz}`,
    );
    assert.ok(
      Math.hypot(p.position.x - startX, p.position.y - startY) < 0.06,
      `expected player to land on the rock instead of surfing off, got (${p.position.x}, ${p.position.y})`,
    );
  });

  it("lands back on scen:boulder_crouch[7] edge (85.779, -149.691, 0.347) without tunneling into side wall", (t) => {
    const mapPath = "F:\\haloce\\game\\maps\\bloodgulch.map";
    if (!fs.existsSync(mapPath)) {
      t.skip(`map file not found: ${mapPath}`);
      return;
    }

    const sampler = SbspFloorSampler.fromMapFile(mapPath);
    const world = new WorldState(sampler);
    const p = world.spawnPlayer(0, "Chief", 0);

    const startX = 85.779;
    const startY = -149.691;
    const startZ = 0.347;

    // Stand on the edge of scen:boulder_crouch[7] with the exact normal from the trace (nz=0.773).
    const support = sampler.sampleWalkableFloorSupport(startX, startY, startZ, DEFAULT_BIPED_RADIUS);
    p.position = { x: Math.fround(startX), y: Math.fround(startY), z: Math.fround(startZ) };
    p.floorZ = startZ;
    p.groundNx = support ? support.nx : 0;
    p.groundNy = support ? support.ny : 0;
    p.groundNz = support ? support.nz : 0.773;
    p.vx = 0;
    p.vy = 0;
    p.vz = 0;
    p.airborne = false;
    p.jumpTimer = 10;
    p.digitalThrottle = { forward: false, back: false, left: false, right: false };

    // Takeoff straight up
    world.applyInput(0, { updateId: 1, controlFlags: CONTROL_FLAG_JUMP });
    world.tick();
    assert.equal(p.airborne, true);
    assert.equal(p.vz, JUMP_VELOCITY_PER_TICK);

    // Release jump and simulate until landing, verifying no tunneling to z=0.297
    world.applyInput(0, { updateId: 2, controlFlags: 0 });
    let landedTick = -1;
    let minZ = Infinity;
    for (let tick = 1; tick <= 60; tick++) {
      world.tick();
      if (p.position.z < minZ) {
        minZ = p.position.z;
      }
      if (!p.airborne) {
        landedTick = tick;
        break;
      }
    }

    assert.ok(landedTick > 0, "expected player to land back on scen:boulder_crouch[7] edge");
    assert.equal(p.airborne, false);
    const vn3 = p.vx * p.groundNx + p.vy * p.groundNy + p.vz * p.groundNz;
    assert.ok(
      Math.abs(vn3) < 1e-4,
      `expected landing velocity tangent to boulder edge slope (dot(v,n)=${vn3})`,
    );
    assert.ok(
      minZ > 0.32,
      `expected no tunneling to z=0.297, got minZ=${minZ}`,
    );
    assert.ok(
      p.position.z > 0.32,
      `expected landing z on top edge of scen:boulder_crouch[7], got z=${p.position.z}`,
    );
    assert.ok(
      Math.hypot(p.position.x - startX, p.position.y - startY) < 0.05,
      `expected player not to be ejected sideways off the rock, got (${p.position.x}, ${p.position.y})`,
    );
  });

  it("walks continuously downhill on Blood Gulch grass slope near (89.0, -147.6) without airborne oscillation", (t) => {
    const mapPath = "F:\\haloce\\game\\maps\\bloodgulch.map";
    if (!fs.existsSync(mapPath)) {
      t.skip(`map file not found: ${mapPath}`);
      return;
    }

    const sampler = SbspFloorSampler.fromMapFile(mapPath);
    const world = new WorldState(sampler);
    const p = world.spawnPlayer(0, "Chief", 0);

    const startX = 89.0;
    const startY = -147.6;
    const slope = sampler.sampleFloor(startX, startY, 0.5, 1.0);
    assert.ok(slope !== null, "expected floor sample on Blood Gulch grass slope near (89.0, -147.6)");
    assert.equal(slope.walkable, true);
    assert.ok(slope.nz < 0.99, `expected sloped terrain (nz < 0.99), got nz=${slope.nz}`);

    // Aim downhill along the horizontal projection of the slope normal (nx, ny).
    const downhillYaw = Math.atan2(slope.ny, slope.nx);
    const capsuleZ = slope.z + DEFAULT_BIPED_RADIUS * (1 / slope.nz - 1);
    p.position = { x: Math.fround(startX), y: Math.fround(startY), z: Math.fround(capsuleZ) };
    p.floorZ = slope.z;
    p.groundNx = slope.nx;
    p.groundNy = slope.ny;
    p.groundNz = slope.nz;
    p.vx = 0;
    p.vy = 0;
    p.vz = 0;
    p.airborne = false;
    p.yaw = downhillYaw;
    p.digitalThrottle = { forward: true, back: false, left: false, right: false };

    const startZ = p.position.z;
    for (let tick = 1; tick <= 30; tick++) {
      world.tick();
      assert.equal(
        p.airborne,
        false,
        `tick ${tick}: must remain grounded walking downhill (no air=0/air=1 oscillation), z=${p.position.z}, floorZ=${p.floorZ}`,
      );
      const vn = p.vx * p.groundNx + p.vy * p.groundNy + p.vz * p.groundNz;
      assert.ok(
        Math.abs(vn) < 1e-3,
        `tick ${tick}: velocity must stay tangent to slope (dot(v, n)=${vn})`,
      );
    }

    assert.ok(
      p.position.z < startZ,
      `expected player to descend downhill from z=${startZ}, got z=${p.position.z}`,
    );
  });

  it("detaches cleanly when walking off Blood Gulch base roof at (100.142, -157.639, 1.703) without phantom dive or slowdown", (t) => {
    const mapPath = "F:\\haloce\\game\\maps\\bloodgulch.map";
    if (!fs.existsSync(mapPath)) {
      t.skip(`map file not found: ${mapPath}`);
      return;
    }

    const sampler = SbspFloorSampler.fromMapFile(mapPath);
    const world = new WorldState(sampler);
    const p = world.spawnPlayer(0, "Chief", 0);

    p.position = { x: Math.fround(100.142), y: Math.fround(-157.639), z: Math.fround(1.703) };
    p.prevPosition = { ...p.position };
    p.floorZ = 1.703;
    p.groundNx = 0;
    p.groundNy = 0;
    p.groundNz = 1;
    p.vx = WALK_SPEED_PER_TICK;
    p.vy = 0;
    p.vz = 0;
    p.airborne = false;
    p.yaw = 0; // +X
    p.digitalThrottle = { forward: true, back: false, left: false, right: false };

    let firstAirTick = -1;
    let firstAirVx = 0;
    let firstAirVz = 0;
    for (let tick = 1; tick <= 10; tick++) {
      world.tick();
      if (p.airborne && firstAirTick === -1) {
        firstAirTick = tick;
        firstAirVx = p.vx;
        firstAirVz = p.vz;
      }
    }

    assert.ok(firstAirTick > 0, "expected player to detach off the roof edge within 10 ticks");
    assert.ok(
      Math.abs(firstAirVx - WALK_SPEED_PER_TICK) < 0.002,
      `expected first airborne tick vx near ${WALK_SPEED_PER_TICK}, got ${firstAirVx}`,
    );
    assert.ok(
      firstAirVz <= -0.007 && firstAirVz >= -0.015,
      `expected first airborne tick vz in [-0.015, -0.007], got ${firstAirVz}`,
    );
  });

  it("transitions to airborne when cresting the Blood Gulch base ramp from (100.773, -159.532, 0.134) and lands cleanly at z=1.703", (t) => {
    const mapPath = "F:\\haloce\\game\\maps\\bloodgulch.map";
    if (!fs.existsSync(mapPath)) {
      t.skip(`map file not found: ${mapPath}`);
      return;
    }

    const sampler = SbspFloorSampler.fromMapFile(mapPath);
    const world = new WorldState(sampler);
    const p = world.spawnPlayer(0, "Chief", 0);

    const startX = 100.773;
    const startY = -159.532;
    const startZ = 0.134;
    const floor = sampler.sampleFloor(startX, startY, startZ);
    assert.ok(floor !== null, "expected floor sample at base of Blood Gulch ramp");

    p.position = { x: Math.fround(startX), y: Math.fround(startY), z: Math.fround(startZ) };
    p.prevPosition = { ...p.position };
    p.floorZ = floor.z;
    p.groundNx = floor.nx;
    p.groundNy = floor.ny;
    p.groundNz = floor.nz;
    p.vx = 0;
    p.vy = 0;
    p.vz = 0;
    p.airborne = false;
    p.yaw = Math.PI; // -X up the ramp onto the roof
    p.digitalThrottle = { forward: true, back: false, left: false, right: false };

    let sawCrestAirborne = false;
    let landedOnRoof = false;
    let maxAirZ = -Infinity;

    for (let tick = 1; tick <= 100; tick++) {
      const prevZ = p.position.z;
      const wasGround = !p.airborne;
      world.tick();

      // Detect cresting lift-off onto the roof (above 1.703)
      if (p.airborne && p.position.z > 1.703) {
        sawCrestAirborne = true;
        if (p.position.z > maxAirZ) {
          maxAirZ = p.position.z;
        }
      }

      // After airborne crest hop, verify clean landing on the roof at z = 1.703
      if (sawCrestAirborne && !p.airborne && Math.abs(p.position.z - 1.703) < 0.005) {
        landedOnRoof = true;
      }

      // Never stay grounded (air=0) with zero collision contacts and upward vz > 0
      // while lifted above the floor (the old rubber-banding bug).
      if (wasGround && !p.airborne && p.vz > 0.0078125 && p.position.x < 98.5 && Math.abs(p.position.z - 1.703) < 0.005) {
        const probe = sampler.resolvePillCollisionSwept(
          { x: p.prevPosition.x, y: p.prevPosition.y, z: prevZ },
          {
            x: Math.fround(p.vx - p.groundNx * GROUND_STICK_BIAS),
            y: Math.fround(p.vy - p.groundNy * GROUND_STICK_BIAS),
            z: Math.fround(p.vz - p.groundNz * GROUND_STICK_BIAS),
          },
          DEFAULT_BIPED_RADIUS,
          STANDING_HEIGHT,
          true,
        );
        assert.ok(
          probe.hits.length > 0,
          `tick ${tick}: must not stay air=0 with hits=[] and vz=${p.vz.toFixed(4)} at pos=(${p.position.x.toFixed(3)},${p.position.y.toFixed(3)},${p.position.z.toFixed(3)})`,
        );
      }

      if (p.position.x < 97.9 && landedOnRoof) {
        break;
      }
    }

    assert.ok(
      p.position.x < 97.9,
      `expected player to walk all the way onto roof (x < 97.9), ended at x=${p.position.x.toFixed(3)}`,
    );
    assert.equal(
      sawCrestAirborne,
      true,
      `expected ramp crest to transition to airborne=true above z=1.703 (maxAirZ=${maxAirZ})`,
    );
    assert.equal(
      landedOnRoof,
      true,
      `expected player to land back on flat roof at z=1.703, ended at z=${p.position.z.toFixed(3)}`,
    );
  });

  it("slides smoothly into scen:tree_desert_dead[20] without backward Y bounce or duplicate hit normals", (t) => {
    const mapPath = "F:\\haloce\\game\\maps\\bloodgulch.map";
    if (!fs.existsSync(mapPath)) {
      t.skip(`map file not found: ${mapPath}`);
      return;
    }

    const sampler = SbspFloorSampler.fromMapFile(mapPath);
    const world = new WorldState(sampler);
    const p = world.spawnPlayer(0, "Chief", 0);

    const startX = 80.867;
    const startY = -148.972;
    const startZ = 0.093;
    const floor = sampler.sampleFloor(startX, startY, startZ);
    assert.ok(floor !== null, "expected floor sample near scen:tree_desert_dead[20]");

    p.position = { x: Math.fround(startX), y: Math.fround(startY), z: Math.fround(startZ) };
    p.prevPosition = { ...p.position };
    p.floorZ = floor.z;
    p.groundNx = floor.nx;
    p.groundNy = floor.ny;
    p.groundNz = floor.nz;
    p.vx = Math.fround(-0.0182);
    p.vy = Math.fround(-0.0727);
    p.vz = Math.fround(-0.0014);
    p.airborne = false;
    p.yaw = Math.atan2(-0.0727, -0.0182);
    p.digitalThrottle = { forward: true, back: false, left: false, right: false };

    let sawTreeHit = false;
    for (let tick = 1; tick <= 60; tick++) {
      const prevPos = { x: p.position.x, y: p.position.y, z: p.position.z };
      const sweepDisp = {
        x: Math.fround(p.vx - Math.fround(p.groundNx * GROUND_STICK_BIAS)),
        y: Math.fround(p.vy - Math.fround(p.groundNy * GROUND_STICK_BIAS)),
        z: Math.fround(p.vz - Math.fround(p.groundNz * GROUND_STICK_BIAS)),
      };
      const pillRes = sampler.resolvePillCollision(
        prevPos,
        sweepDisp,
        DEFAULT_BIPED_RADIUS,
        STANDING_HEIGHT,
        0.25,
        true,
      );

      // No duplicate near-parallel normals in hits.
      for (let i = 0; i < pillRes.hits.length; i++) {
        if (pillRes.hits[i].source?.includes("tree_desert_dead[20]")) {
          sawTreeHit = true;
        }
        for (let j = i + 1; j < pillRes.hits.length; j++) {
          const a = pillRes.hits[i];
          const b = pillRes.hits[j];
          const dot = a.nx * b.nx + a.ny * b.ny + a.nz * b.nz;
          assert.ok(
            dot <= 0.999,
            `tick ${tick}: duplicate near-parallel hit normals in hits (dot=${dot}): ${a.source} vs ${b.source}`,
          );
        }
      }

      world.tick();
      const dy = p.position.y - prevPos.y;
      // On tick 2, GROUND_STICK_BIAS (-0.0078125 along n_ground) pushes down into
      // the sloped tree wall before the floor push resolves, settling ~0.00104 wu
      // back at the biased equilibrium (down from +0.00551 before the crease shift).
      // All subsequent ticks (3..60) slide smoothly forward with no backward bounce.
      const maxAllowedDy = tick === 2 ? 0.0015 : 1e-4;
      assert.ok(
        dy <= maxAllowedDy,
        `tick ${tick}: unexpected backward Y bounce dy=${dy.toFixed(5)} from y=${prevPos.y.toFixed(3)} to y=${p.position.y.toFixed(3)}`,
      );
    }

    assert.equal(sawTreeHit, true, "expected test trajectory to contact scen:tree_desert_dead[20]");
  });

  it("does not skip low scen: wall triangles below stepUpHeight (prevents clipping boulder_crouch[7])", () => {
    // Construct a low scenery rock wall spanning z=[-0.1, 0.2] (maxZ <= prevPos.z + 0.25).
    const lowRockWall = makeWallTri(
      1.0,
      -1.0,
      -0.1,
      1.0,
      1.0,
      -0.1,
      1.0,
      1.0,
      0.2,
      1.0,
      0.0,
      0.0,
      "scen:boulder_crouch[7]",
    );
    const lowRockWall2 = makeWallTri(
      1.0,
      -1.0,
      -0.1,
      1.0,
      1.0,
      0.2,
      1.0,
      -1.0,
      0.2,
      1.0,
      0.0,
      0.0,
      "scen:boulder_crouch[7]",
    );
    assert.ok(lowRockWall && lowRockWall2);
    const sampler = new SbspFloorSampler([], [lowRockWall, lowRockWall2]);

    // Walk -X into the rock at z=0 with default stepUpHeight=0.25 (maxZ 0.2 <= 0.25).
    const res = sampler.resolvePillCollision(
      { x: 1.22, y: 0, z: 0 },
      { x: -0.075, y: 0, z: 0 },
      DEFAULT_BIPED_RADIUS,
      STANDING_HEIGHT,
      0.25,
      false,
    );
    assert.equal(res.hit, true, "expected collision with low scen: rock wall below stepUpHeight");
    assert.ok(
      res.hits.some((h) => h.source === "scen:boulder_crouch[7]"),
      "expected hit source scen:boulder_crouch[7]",
    );
    assert.ok(
      res.x >= 1.2 - 1e-4,
      `expected player blocked outside rock wall (x >= 1.2), got x=${res.x}`,
    );

    // Also verify against the real bloodgulch.map scen:boulder_crouch[7] if present.
    const mapPath = fs.existsSync("maps/bloodgulch.map")
      ? "maps/bloodgulch.map"
      : fs.existsSync("../maps/bloodgulch.map")
        ? "../maps/bloodgulch.map"
        : "F:\\haloce\\game\\maps\\bloodgulch.map";
    if (fs.existsSync(mapPath)) {
      const bg = SbspFloorSampler.fromMapFile(mapPath);
      // Sweep -X right across the low north-east side face of scen:boulder_crouch[7]
      // (surf[14..20] have maxZ in [-0.04, 0.13], well below prevPos.z + 0.25).
      const bgRes = bg.resolvePillCollision(
        { x: 86.35, y: -149.62, z: 0.05 },
        { x: -0.25, y: 0, z: 0 },
        DEFAULT_BIPED_RADIUS,
        STANDING_HEIGHT,
        0.25,
        true,
      );
      assert.equal(bgRes.hit, true, "expected collision with bloodgulch scen:boulder_crouch[7]");
      assert.ok(
        bgRes.hits.some((h) => h.source === "scen:boulder_crouch[7]"),
        `expected hit on scen:boulder_crouch[7], got hits=${JSON.stringify(bgRes.hits)}`,
      );
    }
  });

  it("does not trigger a 3-plane stop on two nearly-coplanar walkable floor planes + one wall (tick=1017)", () => {
    const norm = (x: number, y: number, z: number) => {
      const l = Math.hypot(x, y, z);
      return { nx: x / l, ny: y / l, nz: z / l };
    };
    const floor1 = norm(-0.25, -0.03, 0.97);
    const floor2 = norm(-0.13, -0.06, 0.99);
    const wall = norm(0.17, 0.94, 0.30);
    // Moving -X slightly into both the terrain seam and the boulder wall.
    const disp = { x: -0.07, y: -0.02, z: -0.025 };

    // Order 1: [wall, floor1, floor2]
    const r1 = clipVelocityAgainstPlanes(disp, [wall, floor1, floor2]);
    assert.ok(r1.activePlaneCount < 3, `expected activePlaneCount < 3, got ${r1.activePlaneCount}`);
    assert.ok(
      Math.hypot(r1.vx, r1.vy, r1.vz) > 0.01,
      `expected non-zero slide velocity, got (${r1.vx}, ${r1.vy}, ${r1.vz})`,
    );

    // Order 2: [floor1, floor2, wall]
    const r2 = clipVelocityAgainstPlanes(disp, [floor1, floor2, wall]);
    assert.ok(r2.activePlaneCount < 3, `expected activePlaneCount < 3, got ${r2.activePlaneCount}`);
    assert.ok(
      Math.hypot(r2.vx, r2.vy, r2.vz) > 0.01,
      `expected non-zero slide velocity, got (${r2.vx}, ${r2.vy}, ${r2.vz})`,
    );

    // Sanity: a true 3-plane corner (1 floor + 2 orthogonal walls) still stops.
    const r3 = clipVelocityAgainstPlanes(
      { x: -0.07, y: -0.07, z: -0.05 },
      [
        { nx: 0, ny: 0, nz: 1 },
        { nx: 1, ny: 0, nz: 0 },
        { nx: 0, ny: 1, nz: 0 },
      ],
    );
    assert.equal(r3.activePlaneCount, 3);
    assert.equal(r3.vx, 0);
    assert.equal(r3.vy, 0);
    assert.equal(r3.vz, 0);
  });

  it("slides smoothly across a convex rock facet seam with 3 contact planes (tick=1978)", () => {
    const v = { x: -0.0423, y: -0.0567, z: -0.014 };
    const floor = { nx: -0.28, ny: -0.03, nz: 0.96 };
    const facet1 = { nx: 0.75, ny: -0.62, nz: 0.23 };
    const facet2 = { nx: 0.78, ny: -0.55, nz: 0.29 };
    const planes = [floor, facet1, facet2];

    const res = clipVelocityAgainstPlanes(v, planes);
    assert.ok(
      res.activePlaneCount < 3,
      `expected convex rock seam to slide (activePlaneCount < 3), got ${res.activePlaneCount}`,
    );
    const speed = Math.hypot(res.vx, res.vy, res.vz);
    assert.ok(speed > 0.05, `expected smooth forward slide speed > 0.05, got ${speed}`);
    assert.ok(res.vx * v.x + res.vy * v.y + res.vz * v.z >= 0, "clipped velocity must follow input direction");
    for (const p of planes) {
      assert.ok(
        res.vx * p.nx + res.vy * p.ny + res.vz * p.nz >= -1e-5,
        `clipped velocity violates plane (${p.nx}, ${p.ny}, ${p.nz})`,
      );
    }
  });

  it("returns (0, 0, 0) for a genuine concave 3-plane corner", () => {
    const v = { x: -0.05, y: -0.05, z: -0.05 };
    const planes = [
      { nx: 1, ny: 0, nz: 0 },
      { nx: 0, ny: 1, nz: 0 },
      { nx: 0, ny: 0, nz: 1 },
    ];
    const res = clipVelocityAgainstPlanes(v, planes);
    assert.equal(res.activePlaneCount, 3);
    assert.equal(res.vx, 0);
    assert.equal(res.vy, 0);
    assert.equal(res.vz, 0);
  });
});

describe("Phase 3: Landing Recovery & Camera Height", () => {
  it("triggers soft landing without locking movement and clears after landingDuration ticks", () => {
    const world = new WorldState();
    const p = world.spawnPlayer(0, "Chief", 0);
    const floorZ = p.floorZ;

    // Simulate a normal jump drop (~0.07 wu/tick impact after pre-sweep gravity).
    p.airborne = true;
    p.position.z = floorZ + 0.01;
    p.vz = -0.07 + GRAVITY_PER_TICK_SQ; // preSweepVz will be -0.07

    const expectedT =
      (0.07 - SOFT_LANDING_VELOCITY) / (HARD_LANDING_VELOCITY - SOFT_LANDING_VELOCITY);
    const expectedDuration = Math.trunc(SOFT_LANDING_MAX_DURATION_TICKS * expectedT);

    world.applyInput(0, {
      updateId: 1,
      yaw: 0,
      controlFlags: 0,
      digitalThrottle: { forward: true, back: false, left: false, right: false },
    });
    world.tick();

    assert.equal(p.airborne, false);
    assert.equal(p.landingType, 0);
    assert.equal(p.landingTimer, 0);
    assert.equal(p.landingDuration, expectedDuration);

    // Soft landing must NOT lock horizontal movement.
    world.tick();
    assert.ok(p.vx > 0, `expected soft landing to permit forward movement, got vx=${p.vx}`);
    assert.equal(p.landingTimer, 1);

    // Clear after landingDuration grounded ticks.
    for (let i = 1; i < expectedDuration; i++) {
      world.tick();
    }
    assert.equal(p.landingType, -1);
  });

  it("triggers hard landing, locks horizontal movement while allowing crouch, and restores acceleration after recovery", () => {
    const world = new WorldState(null, {
      physicsConfig: { fallingDamageLower: 0, fallingDamageUpperMin: 0, fallingDamageUpperMax: 0 },
    });
    const p = world.spawnPlayer(0, "Chief", 0);
    const floorZ = p.floorZ;

    // Simulate a high drop with impact speed ~0.2167 wu/tick (midpoint -> 15 ticks).
    const impact = Math.fround(0.2167);
    p.airborne = true;
    p.position.z = floorZ + 0.01;
    p.vx = 0.05;
    p.vz = Math.fround(-impact + GRAVITY_PER_TICK_SQ);

    world.applyInput(0, {
      updateId: 1,
      yaw: 0,
      controlFlags: CONTROL_FLAG_CROUCH,
      digitalThrottle: { forward: true, back: false, left: false, right: false },
    });
    world.tick();

    assert.equal(p.airborne, false);
    assert.equal(p.landingType, 1);
    assert.equal(p.landingDuration, 15);
    assert.equal(p.landingTimer, 0);

    // Holding forward during hard landing must decelerate to 0 while crouch still advances.
    const crouchAfterLand = p.crouchScale;
    const vxAfterLand = p.vx;
    world.tick();
    assert.ok(p.vx < vxAfterLand, `expected deceleration during hard landing: ${p.vx} vs ${vxAfterLand}`);
    assert.ok(
      p.crouchScale > crouchAfterLand,
      `expected crouch ramp to still advance during hard landing`,
    );

    // Finish recovery (remaining ticks).
    for (let i = 1; i < 15; i++) {
      world.tick();
    }
    assert.equal(p.landingType, -1);
    assert.equal(p.vx, 0);

    // Next tick with crouch released and forward held should accelerate forward again.
    world.applyInput(0, {
      updateId: 2,
      yaw: 0,
      controlFlags: 0,
      digitalThrottle: { forward: true, back: false, left: false, right: false },
    });
    world.tick();
    assert.ok(p.vx > 0, `expected forward accel after hard landing recovery, got vx=${p.vx}`);
  });

  it("caps hard-landing duration at 30 ticks for impact >= MAX_FALL_VELOCITY", () => {
    const world = new WorldState();
    const p = world.spawnPlayer(0, "Chief", 0);
    p.airborne = true;
    p.position.z = p.floorZ + 0.01;
    p.vz = -(MAX_FALL_VELOCITY + 0.1);

    world.tick();
    assert.equal(p.landingType, 1);
    assert.equal(p.landingDuration, Math.trunc(HARD_LANDING_MAX_DURATION_TICKS));
    assert.equal(p.landingDuration, 30);
  });

  it("clears a zero-duration soft landing cleanly without locking movement", () => {
    const world = new WorldState();
    const p = world.spawnPlayer(0, "Chief", 0);
    p.airborne = true;
    p.position.z = p.floorZ + 0.01;
    // Exactly at SOFT_LANDING_VELOCITY -> t = 0 -> landingDuration = 0.
    p.vz = -(SOFT_LANDING_VELOCITY - GRAVITY_PER_TICK_SQ);

    world.tick();
    assert.equal(p.airborne, false);
    assert.equal(p.landingType, -1);
  });

  it("interpolates camera height linearly across the 6-tick crouch ramp", () => {
    const world = new WorldState();
    const p = world.spawnPlayer(0, "Chief", 0);
    const baseZ = p.position.z;

    assert.equal(world.getPlayerCameraZ(p), Math.fround(baseZ + STANDING_CAMERA_HEIGHT));
    assert.deepEqual(world.getPlayerEyePosition(p), {
      x: p.position.x,
      y: p.position.y,
      z: Math.fround(baseZ + STANDING_CAMERA_HEIGHT),
    });

    world.applyInput(0, {
      updateId: 1,
      controlFlags: CONTROL_FLAG_CROUCH,
    });
    for (let tick = 1; tick <= 6; tick++) {
      world.tick();
      const expected = Math.fround(
        p.position.z +
          STANDING_CAMERA_HEIGHT * (1 - p.crouchScale) +
          CROUCHING_CAMERA_HEIGHT * p.crouchScale,
      );
      assert.equal(world.getPlayerCameraZ(p), expected);
    }
    assert.equal(p.crouchScale, 1.0);
    assert.equal(world.getPlayerCameraZ(p), Math.fround(baseZ + CROUCHING_CAMERA_HEIGHT));
  });
});

describe("Phase 3: Climbable Surfaces / Ladders (surface.flags & 0x04)", () => {
  const makeSyntheticLadderSampler = (): SbspFloorSampler => {
    // Large flat floor at z = 0
    const floorTris = [
      {
        minX: -5,
        maxX: 5,
        minY: -5,
        maxY: 5,
        nx: 0,
        ny: 0,
        nz: 1,
        ax: -5,
        ay: -5,
        az: 0,
        bx: 5,
        by: -5,
        bz: 0,
        cx: 5,
        cy: 5,
        cz: 0,
        source: "floor",
        surfaceFlags: 0,
      },
      {
        minX: -5,
        maxX: 5,
        minY: -5,
        maxY: 5,
        nx: 0,
        ny: 0,
        nz: 1,
        ax: -5,
        ay: -5,
        az: 0,
        bx: 5,
        by: 5,
        bz: 0,
        cx: -5,
        cy: 5,
        cz: 0,
        source: "floor",
        surfaceFlags: 0,
      },
    ];
    // Vertical climbable ladder at x = 0, facing +X (n = (1, 0, 0)), z in [0, 10]
    const w1 = makeWallTri(0, -1, 0, 0, 1, 0, 0, 1, 10, 1, 0, 0, "ladder", 0x04);
    const w2 = makeWallTri(0, -1, 0, 0, 1, 10, 0, -1, 10, 1, 0, 0, "ladder", 0x04);
    assert.ok(w1 && w2);
    return new SbspFloorSampler(floorTris, [w1, w2], []);
  };

  it("attaches to a vertical ladder, holds position with zero gravity, climbs up/down, detaches, and jumps off", () => {
    const sampler = makeSyntheticLadderSampler();
    const world = new WorldState(sampler);
    const p = world.spawnPlayer(0, "Chief", 0);
    p.position.x = 0.25;
    p.position.y = 0;
    p.position.z = 1.0;
    p.floorZ = 0;
    p.airborne = false;
    p.groundNx = 0;
    p.groundNy = 0;
    p.groundNz = 1;
    p.vx = 0;
    p.vy = 0;
    p.vz = 0;

    // 1. Walk into ladder (-X direction, facing yaw = PI)
    world.applyInput(0, {
      updateId: 1,
      yaw: Math.PI,
      pitch: 0,
      digitalThrottle: { forward: true, back: false, left: false, right: false },
      controlFlags: 0,
    });
    for (let i = 0; i < 10; i++) {
      world.tick();
    }
    assert.equal(p.airborne, false, "player should attach to climbable surface");
    assert.ok(Math.abs(p.groundNx - 1) < 1e-3, `groundNx=${p.groundNx}`);
    assert.ok(Math.abs(p.groundNz) < 1e-3, `groundNz=${p.groundNz}`);

    // 2. Release movement -> holds position with zero gravity drop
    world.applyInput(0, {
      updateId: 2,
      yaw: Math.PI,
      pitch: 0,
      digitalThrottle: { forward: false, back: false, left: false, right: false },
      controlFlags: 0,
    });
    for (let i = 0; i < 15; i++) {
      world.tick();
    }
    const zHold = p.position.z;
    for (let i = 0; i < 10; i++) {
      world.tick();
    }
    assert.equal(p.airborne, false, "player should remain attached while stationary");
    assert.ok(Math.abs(p.position.z - zHold) < 1e-4, `z dropped from ${zHold} to ${p.position.z}`);

    // 3. Look straight up (pitch = PI/2) and hold forward -> climbs upward at ~0.075 * 0.65 = 0.04875 wu/tick
    world.applyInput(0, {
      updateId: 3,
      yaw: Math.PI,
      pitch: Math.PI / 2,
      digitalThrottle: { forward: true, back: false, left: false, right: false },
      controlFlags: 0,
    });
    for (let i = 0; i < 15; i++) {
      world.tick();
    }
    assert.equal(p.airborne, false, "player should stay attached while climbing up");
    assert.ok(p.vz > 0, `expected vz > 0, got ${p.vz}`);
    const expectedUp = 0.075 * 0.65;
    assert.ok(
      Math.abs(p.vz - expectedUp) < 0.002,
      `expected vz ≈ ${expectedUp}, got ${p.vz}`,
    );

    // 4. Look straight down (pitch = -PI/2) and hold forward -> climbs downward at ~0.075 * 1.25 = 0.09375 wu/tick
    world.applyInput(0, {
      updateId: 4,
      yaw: Math.PI,
      pitch: -Math.PI / 2,
      digitalThrottle: { forward: true, back: false, left: false, right: false },
      controlFlags: 0,
    });
    for (let i = 0; i < 20; i++) {
      world.tick();
    }
    assert.equal(p.airborne, false, "player should stay attached while climbing down");
    assert.ok(p.vz < 0, `expected vz < 0, got ${p.vz}`);
    const expectedDown = -0.075 * 1.25;
    assert.ok(
      Math.abs(p.vz - expectedDown) < 0.002,
      `expected vz ≈ ${expectedDown}, got ${p.vz}`,
    );

    // 5. Press Jump while on ladder -> leaps off (vz >= 0.07, airborne = true)
    p.jumpTimer = 10;
    world.applyInput(0, {
      updateId: 5,
      yaw: Math.PI,
      pitch: 0,
      digitalThrottle: { forward: false, back: false, left: false, right: false },
      controlFlags: CONTROL_FLAG_JUMP,
    });
    world.tick();
    assert.equal(p.airborne, true, "jumping off ladder should set airborne = true");
    assert.ok(p.vz >= JUMP_VELOCITY_PER_TICK - 1e-5, `expected vz >= 0.07, got ${p.vz}`);

    // 6. Re-attach and move directly away (pushDot > 0.5) -> detaches
    p.position.x = 0.205;
    p.position.y = 0;
    p.position.z = 3.0;
    p.airborne = false;
    p.groundNx = 1;
    p.groundNy = 0;
    p.groundNz = 0;
    p.vx = 0;
    p.vy = 0;
    p.vz = 0;
    world.applyInput(0, {
      updateId: 6,
      yaw: 0,
      pitch: 0,
      digitalThrottle: { forward: true, back: false, left: false, right: false },
      controlFlags: 0,
    });
    world.tick();
    assert.equal(p.airborne, true, "moving away from ladder should detach");
  });

  it("parses real climbable ladder triangles from boardingaction.map or prisoner.map when present", () => {
    const candidates = [
      { file: "maps/boardingaction.map", pos: { x: -2.09 + 0.19, y: 2.88, z: 5.22 } },
      { file: "maps/prisoner.map", pos: { x: -8.84 + 0.19, y: -6.4, z: 3.0 } },
    ];
    for (const c of candidates) {
      if (!fs.existsSync(c.file)) continue;
      const sampler = SbspFloorSampler.fromMapFile(c.file);
      assert.ok(sampler, `failed to load ${c.file}`);
      const res = sampler.resolvePillCollisionSwept(
        c.pos,
        { x: -0.05, y: 0, z: 0 },
        DEFAULT_BIPED_RADIUS,
        STANDING_HEIGHT,
      );
      const climbHit = res.hits.find((h) => ((h.surfaceFlags ?? 0) & 0x04) !== 0);
      assert.ok(climbHit, `${c.file} should report a climbable hit near ${JSON.stringify(c.pos)}`);
      break;
    }
  });
});

describe("Phase 3: Teleporters (FUN_0045cf60)", () => {
  it("enforces 0.5 wu trigger sphere, applies dst.facing - src.facing, and preserves velocity", () => {
    const src = { index: 0, x: 10, y: 0, z: 0, facing: 0.5, type: 6, channel: 0 };
    const dst = { index: 1, x: 50, y: 20, z: 5, facing: 2.0, type: 7, channel: 0 };
    const world = new WorldState(null, { teleporters: [src, dst] });
    const p = world.spawnPlayer(0, "Chief", 0);
    p.floorZ = 0;
    p.position = { x: 10.6, y: 0, z: 0 }; // 0.6 wu away (outside 0.5 wu sphere)
    p.yaw = 1.0;
    p.vx = 0.05;
    p.vy = -0.02;
    p.vz = 0.03;
    p.airborne = true;

    world.tick();
    assert.ok(p.position.x < 20, "should not teleport outside 0.5 wu trigger sphere");

    // Move inside 0.5 wu sphere
    p.position = { x: 10.4, y: 0, z: 0 };
    p.vx = 0.05;
    p.vy = -0.02;
    p.vz = 0.03;
    p.yaw = 1.0;
    p.airborne = true;
    const preTickVx = p.vx;
    const preTickVy = p.vy;

    world.tick();
    assert.equal(p.position.x, Math.fround(dst.x));
    assert.equal(p.position.y, Math.fround(dst.y));
    assert.equal(p.position.z, Math.fround(dst.z));
    assert.ok(Math.abs(p.yaw - (1.0 + (dst.facing - src.facing))) < 1e-5, `yaw=${p.yaw}`);
    // Velocity is only stepped by normal airborne accel (not zeroed by teleport)
    assert.ok(p.vx > 0.04 && p.vx <= preTickVx, `teleport must preserve vx, got ${p.vx}`);
    assert.ok(p.vy < -0.01 && p.vy >= preTickVy, `teleport must preserve vy, got ${p.vy}`);
    assert.equal(p.airborne, true, "teleport must preserve airborne");
  });

  it("prevents immediate bounce-back on two-way teleporters until player moves > 1.0 wu away", () => {
    const flags = [
      { index: 0, x: 0, y: 0, z: 0, facing: 0, type: 6, channel: 0 },
      { index: 1, x: 20, y: 0, z: 0, facing: 0, type: 7, channel: 0 },
      { index: 2, x: 20.1, y: 0, z: 0, facing: Math.PI, type: 6, channel: 1 },
      { index: 3, x: 0.1, y: 0, z: 0, facing: Math.PI, type: 7, channel: 1 },
    ];
    const world = new WorldState(null, { teleporters: flags });
    const p = world.spawnPlayer(0, "Chief", 0);
    p.floorZ = 0;
    p.position = { x: 0, y: 0, z: 0 };

    // Tick 1: teleport 0 -> 1; nearest return entrance is index 2 (0.1 wu <= 1.0 wu)
    world.tick();
    assert.equal(p.position.x, 20);
    assert.equal(p.lastTeleportFlag, 2);

    // Tick 2: still standing on exit / return entrance -> must NOT bounce back
    world.tick();
    assert.equal(p.position.x, 20);
    assert.equal(p.lastTeleportFlag, 2);

    // Move > 1.0 wu away from return entrance (index 2 at x=20.1)
    p.position = { x: 21.5, y: 0, z: 0 };
    world.tick();
    assert.equal(p.lastTeleportFlag, -1);

    // Re-enter return entrance (index 2) -> teleports back to index 3
    p.position = { x: 20.1, y: 0, z: 0 };
    world.tick();
    assert.equal(p.position.x, Math.fround(0.1));
    assert.equal(p.lastTeleportFlag, 0);
  });

  it("blocks teleportation when another player occupies the exit pad (no telefrag)", () => {
    const src = { index: 0, x: 0, y: 0, z: 0, facing: 0, type: 6, channel: 0 };
    const dst = { index: 1, x: 30, y: 0, z: 0, facing: 0, type: 7, channel: 0 };
    const world = new WorldState(null, { teleporters: [src, dst] });
    const p0 = world.spawnPlayer(0, "Traveler", 0);
    const p1 = world.spawnPlayer(1, "Blocker", 1);
    p0.floorZ = 0;
    p1.floorZ = 0;
    p0.position = { x: 0, y: 0, z: 0 };
    p1.position = { x: 30, y: 0, z: 0 };

    world.tick();
    assert.equal(p0.position.x, 0, "blocked exit must prevent teleportation");
    assert.equal(p1.position.x, 30, "blocker must not be moved or telefragged");

    // Move blocker off the exit pad -> teleport now succeeds
    p1.position = { x: 31, y: 0, z: 0 };
    world.tick();
    assert.equal(p0.position.x, 30);
  });
});

describe("Phase 3: Biped-vs-Biped Collision & Head-Standing", () => {
  function makeFlatPlaneSampler(): SbspFloorSampler {
    // Two large triangles forming a flat walkable floor at z = 0
    return new SbspFloorSampler([
      {
        minX: -100,
        maxX: 100,
        minY: -100,
        maxY: 100,
        nz: 1,
        ax: -100,
        ay: -100,
        az: 0,
        bx: 100,
        by: -100,
        bz: 0,
        cx: 100,
        cy: 100,
        cz: 0,
      },
      {
        minX: -100,
        maxX: 100,
        minY: -100,
        maxY: 100,
        nz: 1,
        ax: -100,
        ay: -100,
        az: 0,
        bx: 100,
        by: 100,
        bz: 0,
        cx: -100,
        cy: 100,
        cz: 0,
      },
    ]);
  }

  it("blocks horizontal walking at >= 0.4 wu without moving other player (same & opposite team)", () => {
    for (const teamB of [0, 1]) {
      const world = new WorldState(makeFlatPlaneSampler());
      const a = world.spawnPlayer(0, "Alpha", 0);
      const b = world.spawnPlayer(1, "Bravo", teamB);
      a.position = { x: 0, y: 0, z: 0 };
      a.floorZ = 0;
      a.airborne = false;
      b.position = { x: 0.6, y: 0, z: 0 };
      b.floorZ = 0;
      b.airborne = false;

      world.applyInput(0, {
        updateId: 1,
        yaw: 0,
        controlFlags: 0,
        digitalThrottle: { forward: true, back: false, left: false, right: false },
      });

      for (let i = 0; i < 20; i++) {
        world.tick();
      }

      const dist = Math.hypot(a.position.x - b.position.x, a.position.y - b.position.y);
      assert.ok(dist >= 0.4 - 1e-4, `teamB=${teamB}: expected dist >= 0.4, got ${dist}`);
      assert.equal(b.position.x, Math.fround(0.6), `teamB=${teamB}: stationary player must not be pushed`);
      assert.equal(b.position.y, 0, `teamB=${teamB}: stationary player must not be pushed`);
    }
  });

  it("allows head-standing on top of another player and falls when support walks out", () => {
    const world = new WorldState(makeFlatPlaneSampler());
    const a = world.spawnPlayer(0, "Top", 0);
    const b = world.spawnPlayer(1, "Bottom", 1);

    // Place B on the ground at (0, 0, 0), A slightly above B's head dropping down
    b.position = { x: 0, y: 0, z: 0 };
    b.floorZ = 0;
    b.airborne = false;

    a.position = { x: 0, y: 0, z: 0.9 };
    a.vx = 0;
    a.vy = 0;
    a.vz = -0.05;
    a.airborne = true;

    for (let i = 0; i < 10; i++) {
      world.tick();
    }

    assert.equal(a.airborne, false, "player A should land grounded on player B's head");
    assert.ok(a.groundNz >= Math.cos(Math.PI / 4) - 1e-4, `expected walkable normal, got ${a.groundNz}`);
    assert.ok(Math.abs(a.position.z - 0.7) < 0.02, `expected z ~ 0.7, got ${a.position.z}`);

    // Now B walks out from underneath; A must NOT inherit B's velocity and must fall
    world.applyInput(1, {
      updateId: 1,
      yaw: 0,
      controlFlags: 0,
      digitalThrottle: { forward: true, back: false, left: false, right: false },
    });
    for (let i = 0; i < 30; i++) {
      world.tick();
    }

    assert.ok(Math.abs(a.position.x) < 0.05, `player A must not inherit player B's horizontal velocity (x=${a.position.x})`);
    assert.ok(a.position.z < 0.5, `expected player A to fall after B moves away, got z=${a.position.z}`);
  });
});

describe("Phase 7A: Health, Shields, Fall Damage & Respawn", () => {
  it("applies shield absorption, overflow into health, and lethal death", () => {
    const world = new WorldState();
    const p = world.spawnPlayer(0, "Chief", 0);
    assert.equal(p.bodyVitality, 1.0);
    assert.equal(p.shieldVitality, 1.0);
    assert.equal(p.dead, false);

    // 50 raw damage -> shieldVitality = 25/75 = 1/3, bodyVitality = 1.0
    world.applyDamage(p, 50);
    assert.ok(Math.abs(p.shieldVitality - 1 / 3) < 1e-6, `shield=${p.shieldVitality}`);
    assert.equal(p.bodyVitality, 1.0);
    assert.equal(p.damageFlags & 0x08, 0);
    assert.equal(p.dead, false);

    // Reset to full and apply 100 raw damage -> shields depleted (0.0, 0x08), 25 overflow -> bodyVitality = 2/3
    p.shieldVitality = 1.0;
    p.bodyVitality = 1.0;
    p.damageFlags = 0;
    world.applyDamage(p, 100);
    assert.equal(p.shieldVitality, 0);
    assert.ok((p.damageFlags & 0x08) !== 0);
    assert.ok(Math.abs(p.bodyVitality - 2 / 3) < 1e-6, `body=${p.bodyVitality}`);
    assert.equal(p.dead, false);

    // Reset to full and apply 155 raw damage -> lethal death (bodyVitality < 0, dead, 0x04)
    p.shieldVitality = 1.0;
    p.bodyVitality = 1.0;
    p.damageFlags = 0;
    world.applyDamage(p, 155);
    assert.ok(p.bodyVitality < 0, `expected bodyVitality < 0, got ${p.bodyVitality}`);
    assert.equal(p.dead, true);
    assert.ok((p.damageFlags & 0x04) !== 0);
    // FUN_0045bba0: suicide adds suicidePenalty (150t) to respawnTime (90t)
    assert.equal(p.respawnTimer, world.respawnDelayTicks + world.gameVariant.suicidePenalty);
  });

  it("delays shield recharge for 180 ticks, recharges over 120 ticks, and resets on hit", () => {
    const world = new WorldState();
    const p = world.spawnPlayer(0, "Chief", 0);
    world.applyDamage(p, 75);
    assert.equal(p.shieldVitality, 0);
    assert.equal(p.shieldRechargeDelay, 180);

    // During 180-tick delay, shields remain 0
    for (let i = 0; i < 180; i++) {
      world.tick();
    }
    assert.equal(p.shieldVitality, 0);
    assert.equal(p.shieldRechargeDelay, 0);

    // Mid-recharge (60 ticks), shields are ~0.5
    for (let i = 0; i < 60; i++) {
      world.tick();
    }
    assert.ok(Math.abs(p.shieldVitality - 0.5) < 0.02, `mid shield=${p.shieldVitality}`);
    assert.equal(p.damageFlags & 0x08, 0);

    // Taking damage mid-recharge resets the 180-tick delay
    world.applyDamage(p, 10);
    assert.equal(p.shieldRechargeDelay, 180);
    const hitShield = p.shieldVitality;
    world.tick();
    assert.equal(p.shieldVitality, hitShield);

    // Wait out full 180-tick delay + 120-tick recharge
    for (let i = 0; i < 179 + 120; i++) {
      world.tick();
    }
    assert.equal(p.shieldVitality, 1.0);
  });

  it("applies fall damage matching FUN_00510510 thresholds", () => {
    const world = new WorldState();
    const p = world.spawnPlayer(0, "Chief", 0);

    // impactSpeed ~ 0.14 (below 0.1462569) -> 0 damage
    p.position = { x: 0, y: 0, z: 0.05 };
    p.floorZ = 0;
    p.airborne = true;
    p.vz = -0.14 + GRAVITY_PER_TICK_SQ;
    world.tick();
    assert.equal(p.airborne, false);
    assert.equal(p.shieldVitality, 1.0);
    assert.equal(p.bodyVitality, 1.0);

    // impactSpeed ~ 0.1765 (scale ~ 0.5) -> ~82.5 raw damage (depletes shields + ~7.5 health)
    p.position = { x: 0, y: 0, z: 0.05 };
    p.floorZ = 0;
    p.airborne = true;
    p.vz = -0.1765 + GRAVITY_PER_TICK_SQ;
    world.tick();
    assert.equal(p.shieldVitality, 0);
    assert.ok(p.bodyVitality < 1.0 && p.bodyVitality > 0.85, `body=${p.bodyVitality}`);
    assert.equal(p.dead, false);

    // impactSpeed >= 0.207 (scale = 1.0) -> 155 raw damage -> lethal
    p.shieldVitality = 1.0;
    p.bodyVitality = 1.0;
    p.damageFlags = 0;
    p.position = { x: 0, y: 0, z: 0.05 };
    p.floorZ = 0;
    p.airborne = true;
    p.vz = -0.207 + GRAVITY_PER_TICK_SQ;
    world.tick();
    assert.equal(p.dead, true);
    assert.ok((p.damageFlags & 0x04) !== 0);
  });

  it("skips movement & blocking while dead and respawns at an unoccupied spawn point", () => {
    const world = new WorldState(null, {
      respawnDelayTicks: 10,
      spawnPoints: [
        { x: 0, y: 0, z: 0, facing: 0, teamIndex: 0, bspIndex: 0, type0: 0, type1: 0, type2: 0, type3: 0 },
        { x: 20, y: 0, z: 0, facing: 1.5, teamIndex: 0, bspIndex: 0, type0: 0, type1: 0, type2: 0, type3: 0 },
      ],
    });
    const deadP = world.spawnPlayer(0, "Dead", 0);
    const liveP = world.spawnPlayer(1, "Live", 1);
    deadP.position = { x: 0, y: 0, z: 0 };
    deadP.floorZ = 0;
    liveP.position = { x: 0, y: 0, z: 0 };
    liveP.floorZ = 0;

    world.applyDamage(deadP, 200);
    assert.equal(deadP.dead, true);

    world.applyInput(0, {
      updateId: 1,
      yaw: 0,
      digitalThrottle: { forward: true, back: false, left: false, right: false },
    });
    const waitTicks = deadP.respawnTimer;
    for (let i = 0; i < waitTicks - 1; i++) {
      world.tick();
      assert.equal(deadP.dead, true);
      assert.equal(deadP.position.x, 0);
    }

    // Final tick: respawns away from liveP at (20, 0, 0)
    world.tick();
    assert.equal(deadP.dead, false);
    assert.equal(deadP.bodyVitality, 1.0);
    assert.equal(deadP.shieldVitality, 1.0);
    assert.equal(deadP.damageFlags, 0);
    assert.equal(deadP.position.x, 20);
    assert.equal(deadP.position.y, 0);
    assert.equal(deadP.position.z, 0);
  });

  it("parses vitality and falling_damage jpt! bounds from bloodgulch.map", async () => {
    const { parseMapPhysicsConfig } = await import("../src/game/bsp.js");
    const mapPath = "../maps/bloodgulch.map";
    if (!fs.existsSync(mapPath)) {
      return;
    }
    const cfg = parseMapPhysicsConfig(fs.readFileSync(mapPath));
    assert.ok(cfg !== null);
    assert.equal(cfg.maxBodyVitality, 75.0);
    assert.equal(cfg.maxShieldVitality, 75.0);
    assert.equal(cfg.shieldRechargeDelayTicks, 180);
    assert.equal(cfg.shieldRechargeTimeTicks, 120);
    assert.equal(cfg.fallingDamageLower, 10.0);
    assert.equal(cfg.fallingDamageUpperMin, 155.0);
    assert.equal(cfg.fallingDamageUpperMax, 155.0);
    assert.equal(cfg.distanceDamageLower, 105.0);
  });
});

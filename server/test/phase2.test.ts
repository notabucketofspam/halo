import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { STOCK_MAP_CHECKSUMS, xorMapChecksum } from "../src/game/checksum.js";
import {
  BITSTREAM_MSG_PROTOCOL_PARAMS,
  BITSTREAM_MSG_SERVER_INFO,
  encodeProtocolParams22,
  encodeServerInfo21,
} from "../src/game/pregame.js";
import { BitReader, BitWriter, parseBitstreamHeader } from "../src/net/bitstream.js";
import {
  CH0_PKT_BEGIN_GAME,
  CH0_PKT_CLIENT_LOADED,
  CH0_PKT_JOIN_REQUEST,
  CH0_PKT_MACHINE_REJECTED,
  CH0_PKT_SERVER_CHALLENGE,
  JOIN_MAGIC_CONSTANT,
  decodeChannel0Frame,
  encodeBeginGame0a,
  encodeClientLoaded1a,
  encodeJoinGameRequest0e,
  encodeMachineRejected06,
  encodeServerChallenge04,
  parseBeginGame0a,
  parseClientLoaded1a,
  parseJoinGameRequest0e,
  parseMachineRejected06,
  parseServerChallenge04,
} from "../src/net/channel0.js";

describe("Channel 0 nibble-shift framing & packet codecs", () => {
  it("round-trips 0x04 server challenge packet", () => {
    const challenge = Buffer.from("ABCD1234", "ascii");
    const wire = encodeServerChallenge04({
      challenge,
      fieldA: 0x11223344,
      fieldB: 0x55667788,
      mapName: "bloodgulch",
    });
    const frame = decodeChannel0Frame(wire);
    assert.ok(frame);
    assert.equal(frame.outerMode, 0);
    assert.equal(frame.flagsNibble, 0x0c);
    assert.equal(frame.version, 1);
    assert.equal(frame.packetType, CH0_PKT_SERVER_CHALLENGE);

    // Exact wire layout: challenge[8] + pad[1]=0 + fieldA[4 BE] + fieldB[4 BE] + mapName cstr
    assert.equal(frame.payload[8], 0);
    assert.equal(frame.payload.readUInt32BE(9), 0x11223344);
    assert.equal(frame.payload.readUInt32BE(13), 0x55667788);
    assert.equal(
      frame.payload.subarray(17, 17 + "bloodgulch".length).toString("ascii"),
      "bloodgulch",
    );
    assert.equal(frame.payload[17 + "bloodgulch".length], 0);

    const parsed = parseServerChallenge04(frame.payload);
    assert.ok(parsed);
    assert.deepEqual(parsed.challenge, challenge);
    assert.equal(parsed.fieldA, 0x11223344);
    assert.equal(parsed.fieldB, 0x55667788);
    assert.equal(parsed.mapName, "bloodgulch");
  });

  it("round-trips 0x06 machine rejected packet", () => {
    const wire = encodeMachineRejected06(0x02);
    const frame = decodeChannel0Frame(wire);
    assert.ok(frame);
    assert.equal(frame.packetType, CH0_PKT_MACHINE_REJECTED);

    const parsed = parseMachineRejected06(frame.payload);
    assert.ok(parsed);
    assert.equal(parsed.reasonCode, 0x02);
  });

  it("round-trips 0x0a begin game packet", () => {
    const wire = encodeBeginGame0a(0);
    const frame = decodeChannel0Frame(wire);
    assert.ok(frame);
    assert.equal(frame.packetType, CH0_PKT_BEGIN_GAME);

    const parsed = parseBeginGame0a(frame.payload);
    assert.ok(parsed);
    assert.equal(parsed.value, 0);
  });

  it("round-trips 0x0e join game request packet", () => {
    const cdKeyResp = "a".repeat(32) + "12345678" + "b".repeat(32);
    const metadata = Buffer.from([1, 2, 3, 4]);
    const wire = encodeJoinGameRequest0e({
      magic: JOIN_MAGIC_CONSTANT,
      password: "secret",
      cdKeyResponse: cdKeyResp,
      playerFlag: 1,
      playerName: "MasterChief",
      color0: 0x0003,
      color1: 0x0005,
      metadata,
      xoredMapChecksum: 0xdeadbeef,
    });
    const frame = decodeChannel0Frame(wire);
    assert.ok(frame);
    assert.equal(frame.packetType, CH0_PKT_JOIN_REQUEST);

    const parsed = parseJoinGameRequest0e(frame.payload);
    assert.ok(parsed);
    assert.equal(parsed.magic, JOIN_MAGIC_CONSTANT);
    assert.equal(parsed.password, "secret");
    assert.equal(parsed.cdKeyResponse, cdKeyResp);
    assert.equal(parsed.playerFlag, 1);
    assert.equal(parsed.playerName, "MasterChief");
    assert.equal(parsed.color0, 0x0003);
    assert.equal(parsed.color1, 0x0005);
    assert.deepEqual(parsed.metadata, metadata);
    assert.equal(parsed.xoredMapChecksum, 0xdeadbeef);
  });

  it("round-trips 0x1a client loaded packet", () => {
    const wire = encodeClientLoaded1a(0);
    const frame = decodeChannel0Frame(wire);
    assert.ok(frame);
    assert.equal(frame.packetType, CH0_PKT_CLIENT_LOADED);

    const parsed = parseClientLoaded1a(frame.payload);
    assert.ok(parsed);
    assert.equal(parsed.value, 0);
  });
});

describe("Map checksum XOR helper", () => {
  it("matches cyclic little-endian XOR for bloodgulch", () => {
    const base = STOCK_MAP_CHECKSUMS.bloodgulch;
    assert.equal(base, 0x7b309554);

    const challenge = Buffer.from("ABCD1234", "ascii");
    const xored = xorMapChecksum(base, challenge);

    // Manually compute expected LE cyclic XOR:
    // base LE bytes: [0x54, 0x95, 0x30, 0x7B]
    // iter 0..3 ^= "ABCD" (0x41,0x42,0x43,0x44)
    // iter 4..7 ^= "1234" (0x31,0x32,0x33,0x34)
    const b0 = 0x54 ^ 0x41 ^ 0x31;
    const b1 = 0x95 ^ 0x42 ^ 0x32;
    const b2 = 0x30 ^ 0x43 ^ 0x33;
    const b3 = 0x7b ^ 0x44 ^ 0x34;
    const expected = ((b0) | (b1 << 8) | (b2 << 16) | (b3 << 24)) >>> 0;
    assert.equal(xored, expected);

    // Applying the same challenge again recovers the original checksum
    assert.equal(xorMapChecksum(xored, challenge), base);
  });
});

describe("LSB-first BitWriter / BitReader & Channel 1 pre-game packets", () => {
  it("round-trips mixed bit widths LSB-first", () => {
    const w = new BitWriter();
    w.writeBit(1);
    w.writeBits(0b101, 3);
    w.writeBits(0x1f, 5);
    w.writeUint8(0xa5);
    w.writeUint16(0x1234);
    w.writeUint32(0x89abcdef);
    w.writeBoolean(true);
    w.writeAsciiPrefixed("bloodgulch", 8, 128);
    w.writeUtf16LePrefixed("HaloCE", 7, 64);

    const r = new BitReader(w.toBuffer());
    assert.equal(r.readBit(), 1);
    assert.equal(r.readBits(3), 0b101);
    assert.equal(r.readBits(5), 0x1f);
    assert.equal(r.readUint8(), 0xa5);
    assert.equal(r.readUint16(), 0x1234);
    assert.equal(r.readUint32(), 0x89abcdef);
    assert.equal(r.readBoolean(), true);
    assert.equal(r.readAsciiPrefixed(8), "bloodgulch");
    assert.equal(r.readUtf16LePrefixed(7), "HaloCE");
  });

  it("frames Channel 1 0x22 and 0x21 with outer_mode = 1", () => {
    const p22 = encodeProtocolParams22(2);
    const h22 = parseBitstreamHeader(p22);
    assert.ok(h22);
    assert.equal(h22.outerMode, 1);
    assert.equal(h22.headerFlag, 0);
    assert.equal(h22.messageType, BITSTREAM_MSG_PROTOCOL_PARAMS);
    assert.equal(h22.reader.readUint8(), 2);

    const p21 = encodeServerInfo21({
      serverName: "HALO SERVER",
      mapName: "bloodgulch",
      serverState: 0,
      maxPlayers: 16,
      players: [
        {
          name: "Chief",
          color: 0,
          icon: 0,
          machineIndex: 0,
          controllerIndex: 0,
          team: 0,
          playerListIndex: 0,
        },
      ],
    });
    const h21 = parseBitstreamHeader(p21);
    assert.ok(h21);
    assert.equal(h21.outerMode, 1);
    assert.equal(h21.headerFlag, 0);
    assert.equal(h21.messageType, BITSTREAM_MSG_SERVER_INFO);
    assert.equal(h21.reader.readUtf16LePrefixed(7), "HALO SERVER");
    assert.equal(h21.reader.readUint32(), 0);
    assert.equal(h21.reader.readAsciiPrefixed(8), "bloodgulch");
  });
});

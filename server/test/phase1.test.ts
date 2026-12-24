import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  deriveTeaKey,
  generateDhKeyPair,
  generateGt2Challenge,
  gt2ChallengeTransform,
  isValidGt2Challenge,
  validateGt2ChallengeResponse,
} from "../src/crypto/gt2_auth.js";
import { teaDecryptPacket, teaEncryptPacket, type TeaKey } from "../src/crypto/tea.js";
import { DEFAULT_SERVER_INFO, handleQr2Packet } from "../src/net/qr2.js";

const TEST_KEY: TeaKey = [0x01234567, 0x89abcdef, 0xfedcba98, 0x76543210];

describe("TEA packet cipher", () => {
  it("round-trips an 8-byte aligned buffer", () => {
    const plain = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]);
    const enc = teaEncryptPacket(plain, TEST_KEY);
    assert.notDeepEqual(enc, plain);
    const dec = teaDecryptPacket(enc, TEST_KEY);
    assert.deepEqual(dec, plain);
  });

  it("round-trips a 13-byte non-aligned buffer", () => {
    const plain = Buffer.from("HelloHaloCE!!", "ascii");
    assert.equal(plain.length, 13);
    const enc = teaEncryptPacket(plain, TEST_KEY);
    assert.notDeepEqual(enc, plain);
    const dec = teaDecryptPacket(enc, TEST_KEY);
    assert.deepEqual(dec, plain);
  });

  it("leaves a 5-byte (< 8) buffer unchanged", () => {
    const plain = Buffer.from([0xaa, 0xbb, 0xcc, 0xdd, 0xee]);
    const enc = teaEncryptPacket(plain, TEST_KEY);
    assert.deepEqual(enc, plain);
    const dec = teaDecryptPacket(enc, TEST_KEY);
    assert.deepEqual(dec, plain);
  });
});

describe("GT2 auth & Diffie-Hellman", () => {
  it("validates gt2ChallengeTransform symmetry and ignores indices 0 and 13", () => {
    const challenge = generateGt2Challenge(32);
    const response = gt2ChallengeTransform(challenge);
    assert.equal(response.length, 32);
    assert.equal(validateGt2ChallengeResponse(challenge, response), true);

    // Mutate ignored indices 0 and 0x0D (13) — must still validate
    const mutated = Buffer.from(response);
    mutated[0] = 0x5a;
    mutated[0x0d] = 0x59;
    assert.equal(validateGt2ChallengeResponse(challenge, mutated), true);

    // Mutate a validated index — must fail
    mutated[1] = (mutated[1] ^ 0x01);
    assert.equal(validateGt2ChallengeResponse(challenge, mutated), false);
  });

  it("validates captured 0x02/0x03 challenge-response pair from halo_join.pcap", () => {
    const clientChallenge = Buffer.from(
      "5f5b5a4772504a617d786132784e5827584d3e79356b695e4a67552724256a58",
      "hex",
    );
    const serverClientResp = Buffer.from(
      "736c28613d2637342e525078684d3a3f2b3c3d6476302e3f3d5f342a3a6d336d",
      "hex",
    );
    const serverChallenge = Buffer.from(
      "677d4f595a25747a415d44713f4768567c4434775979754c3a55524b7852283d",
      "hex",
    );
    const clientServerResp = Buffer.from(
      "4f4834616a3e7d792a3a5d214f3b593e2e50697c5971372e6572413c3f305a30",
      "hex",
    );

    assert.equal(validateGt2ChallengeResponse(clientChallenge, serverClientResp), true);
    assert.equal(validateGt2ChallengeResponse(serverChallenge, clientServerResp), true);
    assert.equal(isValidGt2Challenge(clientChallenge), true);
    assert.equal(isValidGt2Challenge(serverChallenge), true);
  });

  it("rejects invalid-parity server challenge from halo_joinfail.pcap and generates valid ones", () => {
    const failClientChallenge = Buffer.from(
      "4e56456541214c3756386a4e5f6e7934346f792a5e3c6034365b575053723f51",
      "hex",
    );
    const failServerChallenge = Buffer.from(
      "2c777875623c4823425c214b243e7d3c42545865216a322b767459744c6c2c70",
      "hex",
    );
    assert.equal(isValidGt2Challenge(failClientChallenge), true);
    assert.equal(isValidGt2Challenge(failServerChallenge), false);

    for (let i = 0; i < 64; i++) {
      const ch = generateGt2Challenge(32);
      assert.equal(isValidGt2Challenge(ch), true);
      for (const b of ch) {
        assert.ok(b >= 0x21 && b <= 0x7d, `byte out of range: 0x${b.toString(16)}`);
      }
    }
  });

  it("agrees on the same TEA key between two DH peers", () => {
    const client = generateDhKeyPair();
    const server = generateDhKeyPair();

    assert.equal(client.publicKey.length, 16);
    assert.equal(server.publicKey.length, 16);

    const clientTeaKey = deriveTeaKey(client.privateExp, server.publicKey);
    const serverTeaKey = deriveTeaKey(server.privateExp, client.publicKey);

    assert.deepEqual(clientTeaKey, serverTeaKey);
  });
});

describe("GameSpy QR2 responder", () => {
  it("responds to FE FD 00 01 02 03 04 FF FF FF with server keys and empty sections", () => {
    const query = Buffer.from([0xfe, 0xfd, 0x00, 0x01, 0x02, 0x03, 0x04, 0xff, 0xff, 0xff]);
    const resp = handleQr2Packet(query, DEFAULT_SERVER_INFO);
    assert.ok(resp !== null);

    // Header: 0x00 + 4-byte instance_key
    assert.equal(resp[0], 0x00);
    assert.deepEqual(resp.subarray(1, 5), Buffer.from([0x01, 0x02, 0x03, 0x04]));

    // Ends with \0 (end of server keys) + \0 (0 players) + \0 (0 teams)
    assert.deepEqual(resp.subarray(resp.length - 3), Buffer.from([0x00, 0x00, 0x00]));

    const text = resp.subarray(5, resp.length - 3).toString("ascii");
    const parts = text.split("\0");
    const kv = new Map<string, string>();
    for (let i = 0; i + 1 < parts.length; i += 2) {
      kv.set(parts[i], parts[i + 1]);
    }

    assert.equal(kv.get("hostname"), "HALO SERVER");
    assert.equal(kv.get("hostport"), "2302");
    assert.equal(kv.get("mapname"), "bloodgulch");
    assert.equal(kv.get("gametype"), "Slayer");
    assert.equal(kv.get("maxplayers"), "16");
    assert.equal(kv.get("dedicated"), "1");
    assert.equal(kv.get("game_classic"), "0");
  });
});

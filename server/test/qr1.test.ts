import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { handleQr1Packet } from "../src/net/qr1.js";
import { DEFAULT_SERVER_INFO } from "../src/net/qr2.js";

describe("GameSpy QR1 responder", () => {
  it("responds to \\info\\ with required server keys and \\final\\", () => {
    const query = Buffer.from("\\info\\", "ascii");
    const resp = handleQr1Packet(query, DEFAULT_SERVER_INFO);
    assert.ok(resp !== null);

    const text = resp.toString("ascii");
    assert.ok(text.includes(`\\hostname\\${DEFAULT_SERVER_INFO.hostname}`));
    assert.ok(text.includes(`\\gamever\\${DEFAULT_SERVER_INFO.gamever}`));
    assert.ok(text.includes(`\\mapname\\${DEFAULT_SERVER_INFO.mapname}`));
    assert.ok(text.includes("\\final\\"));
    assert.ok(text.endsWith("\\queryid\\1.1"));
  });

  it("responds to \\status\\ with server keys, player entries, and \\final\\", () => {
    const query = Buffer.from("\\status\\", "ascii");
    const players = [{ name: "MasterChief", score: 0, ping: 0, team: 0 }];
    const resp = handleQr1Packet(query, DEFAULT_SERVER_INFO, players);
    assert.ok(resp !== null);

    const text = resp.toString("ascii");
    assert.ok(text.includes(`\\hostname\\${DEFAULT_SERVER_INFO.hostname}`));
    assert.ok(text.includes(`\\gamever\\${DEFAULT_SERVER_INFO.gamever}`));
    assert.ok(text.includes(`\\mapname\\${DEFAULT_SERVER_INFO.mapname}`));
    assert.ok(text.includes("\\player_0\\MasterChief\\score_0\\0\\ping_0\\0\\team_0\\0"));
    assert.ok(text.includes("\\final\\"));
  });

  it("handles case-insensitive commands and \\echo\\<text>", () => {
    const infoResp = handleQr1Packet(Buffer.from("\\INFO\\", "ascii"), DEFAULT_SERVER_INFO);
    assert.ok(infoResp !== null);
    assert.ok(infoResp.toString("ascii").includes("\\final\\"));

    const echoResp = handleQr1Packet(Buffer.from("\\echo\\halo", "ascii"), DEFAULT_SERVER_INFO);
    assert.ok(echoResp !== null);
    assert.equal(echoResp.toString("ascii"), "\\echo\\halo\\final\\\\queryid\\1.1");
  });

  it("responds to \\query (with or without trailing \\, case-insensitive) with full status and players", () => {
    const players = [{ name: "MasterChief", score: 3, ping: 15, team: 1 }];
    for (const rawQuery of ["\\query", "\\query\\", "\\QUERY"]) {
      const resp = handleQr1Packet(Buffer.from(rawQuery, "ascii"), DEFAULT_SERVER_INFO, players);
      assert.ok(resp !== null, `expected response for ${rawQuery}`);

      const text = resp.toString("ascii");
      assert.ok(text.includes(`\\hostname\\${DEFAULT_SERVER_INFO.hostname}`));
      assert.ok(text.includes(`\\gamever\\${DEFAULT_SERVER_INFO.gamever}`));
      assert.ok(text.includes(`\\hostport\\\\maxplayers\\${DEFAULT_SERVER_INFO.maxplayers}`));
      assert.ok(text.includes(`\\mapname\\${DEFAULT_SERVER_INFO.mapname}`));
      assert.ok(text.includes(`\\gametype\\${DEFAULT_SERVER_INFO.gametype}`));
      assert.ok(text.includes(`\\gamevariant\\${DEFAULT_SERVER_INFO.gamevariant}`));
      assert.ok(text.includes(`\\numplayers\\${DEFAULT_SERVER_INFO.numplayers}`));
      assert.ok(text.includes(`\\maxplayers\\${DEFAULT_SERVER_INFO.maxplayers}`));
      assert.ok(text.includes(`\\gamemode\\${DEFAULT_SERVER_INFO.gamemode}`));
      assert.ok(text.includes(`\\teamplay\\${DEFAULT_SERVER_INFO.teamplay}`));
      assert.ok(text.includes(`\\fraglimit\\${DEFAULT_SERVER_INFO.fraglimit}`));
      assert.ok(text.includes(`\\password\\${DEFAULT_SERVER_INFO.password}`));
      assert.ok(text.includes(`\\dedicated\\${DEFAULT_SERVER_INFO.dedicated}`));
      assert.ok(text.includes("\\player_flags\\1128271876,2"));
      assert.ok(text.includes("\\game_flags\\26"));
      assert.ok(text.includes(`\\game_classic\\${DEFAULT_SERVER_INFO.game_classic}`));
      assert.ok(text.includes("\\player_0\\MasterChief\\score_0\\3\\ping_0\\15\\team_0\\1"));
      assert.ok(text.endsWith("\\final\\\\queryid\\1.1"));
    }
  });
});

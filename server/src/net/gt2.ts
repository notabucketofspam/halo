import { appendCrc32, verifyAndStripCrc32 } from "../crypto/crc32.js";
import {
  deriveTeaKey,
  generateDhKeyPair,
  generateGt2Challenge,
  gt2ChallengeTransform,
  validateGt2ChallengeResponse,
  type DhKeyPair,
} from "../crypto/gt2_auth.js";
import { teaDecryptPacket, teaEncryptPacket, type TeaKey } from "../crypto/tea.js";

export const GT2_MAGIC_0 = 0xfe;
export const GT2_MAGIC_1 = 0xfe;

// Reliable / Handshake message types (7-byte outer header)
export const GT2_MSG_RELIABLE_DATA = 0x00;
export const GT2_MSG_CLIENT_CHALLENGE = 0x01;
export const GT2_MSG_SERVER_CHALLENGE = 0x02;
export const GT2_MSG_CLIENT_RESPONSE = 0x03;
export const GT2_MSG_CONNECT_ACCEPT = 0x04;
export const GT2_MSG_CONNECT_REJECT = 0x05;
export const GT2_MSG_CONNECT_CLOSE = 0x06;

// Control / Keepalive message types (3-byte outer header)
export const GT2_CTRL_ACK = 0x64;
export const GT2_CTRL_RANGE_ACK = 0x65;
export const GT2_CTRL_PING = 0x66;
export const GT2_CTRL_PONG = 0x67;
export const GT2_CTRL_CLOSE = 0x68;

export type Gt2State = "closed" | "awaiting_response" | "connected";

export interface Gt2PeerCallbacks {
  send(data: Buffer): void;
  onStateChange?(peerId: string, prev: Gt2State, next: Gt2State): void;
  onGamePayload?(peerId: string, payload: Buffer, reliable: boolean): void;
  verbose?: boolean;
  onLog?(line: string): void;
}

function formatHex48(buf: Uint8Array): string {
  const slice = buf.subarray(0, 48);
  return Buffer.from(slice).toString("hex");
}

function fmtHexByte(n: number): string {
  return `0x${(n & 0xff).toString(16).padStart(2, "0")}`;
}

/**
 * Per-peer GT2 session state machine implementing:
 * - Handshake 0x01 -> 0x02 -> 0x03 -> 0x04 (DH + challenge transform)
 * - Reliable 0x00 framing (7-byte plaintext header + TEA + CRC-32)
 * - Control messages (0x64 ACK, 0x65 Range ACK, 0x66 Ping -> 0x67 Pong, 0x68 Close)
 * - Unreliable encrypted game datagrams with 0xFE 0xFE escape prefix handling
 */
export class Gt2PeerSession {
  readonly id: string;
  private readonly callbacks: Gt2PeerCallbacks;

  state: Gt2State = "closed";
  private serverChallenge: Buffer | null = null;
  private dhKeyPair: DhKeyPair | null = null;
  private teaKey: TeaKey | null = null;

  private sendSerial = 0;
  private expectedRecvSerial = 0;
  private pendingReliable = new Map<number, Buffer>();
  private closeTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(id: string, callbacks: Gt2PeerCallbacks) {
    this.id = id;
    this.callbacks = callbacks;
  }

  /**
   * Immediately sends a GT2 Connect Close (0x06) and transitions to closed.
   */
  close(): void {
    if (this.closeTimer) {
      clearTimeout(this.closeTimer);
      this.closeTimer = null;
    }
    if (this.state === "closed") {
      return;
    }
    const pkt = this.buildReliablePacket(GT2_MSG_CONNECT_CLOSE, Buffer.alloc(0));
    this.callbacks.send(pkt);
    this.setState("closed", "local_close");
  }

  /**
   * Schedules a delayed GT2 close (e.g., 1000 ms after sending Channel 0 `0x06` rejection).
   */
  scheduleClose(delayMs = 1000): void {
    if (this.closeTimer) {
      return;
    }
    this.closeTimer = setTimeout(() => {
      this.closeTimer = null;
      this.close();
    }, delayMs);
    this.closeTimer.unref?.();
  }

  private setState(next: Gt2State, reason?: string): void {
    if (this.state !== next) {
      const prev = this.state;
      this.state = next;
      if (next === "closed" && reason) {
        this.logVerbose(`[!] ${this.id} GT2 ${prev} -> closed reason=${reason}`);
      }
      this.callbacks.onStateChange?.(this.id, prev, next);
    }
  }

  private logVerbose(msg: string): void {
    if (!this.callbacks.verbose) {
      return;
    }
    if (this.callbacks.onLog) {
      this.callbacks.onLog(msg);
    } else {
      console.log(msg);
    }
  }

  private buildReliablePacket(msgType: number, payload: Uint8Array): Buffer {
    const serial = this.sendSerial;
    this.sendSerial = (this.sendSerial + 1) & 0x7fff;

    const pkt = Buffer.allocUnsafe(7 + payload.length);
    pkt[0] = GT2_MAGIC_0;
    pkt[1] = GT2_MAGIC_1;
    pkt[2] = msgType;
    pkt.writeInt16BE(serial, 3);
    pkt.writeInt16BE(this.expectedRecvSerial, 5);
    pkt.set(payload, 7);

    if (msgType === GT2_MSG_RELIABLE_DATA) {
      this.pendingReliable.set(serial, pkt);
    }

    this.logVerbose(
      `[->] ${this.id} len=${pkt.length} GT2 msg_type=${fmtHexByte(msgType)} serial=${serial} expected_serial=${this.expectedRecvSerial}`,
    );

    return pkt;
  }

  private sendAck(): void {
    const pkt = Buffer.allocUnsafe(5);
    pkt[0] = GT2_MAGIC_0;
    pkt[1] = GT2_MAGIC_1;
    pkt[2] = GT2_CTRL_ACK;
    pkt.writeInt16BE(this.expectedRecvSerial, 3);
    this.logVerbose(
      `[->] ${this.id} len=${pkt.length} GT2 msg_type=${fmtHexByte(GT2_CTRL_ACK)} expected_serial=${this.expectedRecvSerial}`,
    );
    this.callbacks.send(pkt);
  }

  private dropAckedUpTo(expectedSerial: number): void {
    for (const serial of this.pendingReliable.keys()) {
      if (serial < expectedSerial) {
        this.pendingReliable.delete(serial);
      }
    }
  }

  /**
   * Sends a reliable encrypted game payload (msg_type 0x00).
   */
  sendReliablePayload(payload: Uint8Array): void {
    if (this.state !== "connected" || !this.teaKey) {
      return;
    }
    const withCrc = appendCrc32(payload);
    const encrypted = teaEncryptPacket(withCrc, this.teaKey);
    const pkt = this.buildReliablePacket(GT2_MSG_RELIABLE_DATA, encrypted);
    this.callbacks.send(pkt);
  }

  /**
   * Sends an unreliable encrypted game datagram.
   * Prepends 0xFE 0xFE escape prefix if ciphertext begins with 0xFE 0xFE.
   */
  sendUnreliablePayload(payload: Uint8Array): void {
    if (this.state !== "connected" || !this.teaKey) {
      return;
    }
    const withCrc = appendCrc32(payload);
    const encrypted = teaEncryptPacket(withCrc, this.teaKey);
    if (
      encrypted.length >= 2 &&
      encrypted[0] === GT2_MAGIC_0 &&
      encrypted[1] === GT2_MAGIC_1
    ) {
      const escaped = Buffer.allocUnsafe(encrypted.length + 2);
      escaped[0] = GT2_MAGIC_0;
      escaped[1] = GT2_MAGIC_1;
      escaped.set(encrypted, 2);
      this.callbacks.send(escaped);
    } else {
      this.callbacks.send(encrypted);
    }
  }

  /**
   * Handles a GT2 control or handshake datagram (starting with 0xFE 0xFE).
   */
  handleControlOrHandshake(buf: Uint8Array): void {
    if (buf.length < 3 || buf[0] !== GT2_MAGIC_0 || buf[1] !== GT2_MAGIC_1) {
      return;
    }

    const msgType = buf[2];

    // Control messages (0x64..0x68)
    if (msgType === GT2_CTRL_ACK) {
      if (buf.length >= 5) {
        const expected = Buffer.from(buf).readInt16BE(3);
        this.dropAckedUpTo(expected);
      }
      return;
    }

    if (msgType === GT2_CTRL_RANGE_ACK) {
      if (buf.length >= 5) {
        const view = Buffer.from(buf);
        const start = view.readInt16BE(3);
        const end = buf.length >= 7 ? view.readInt16BE(5) : start;
        for (let s = start; s <= end; s++) {
          this.pendingReliable.delete(s);
        }
      }
      return;
    }

    if (msgType === GT2_CTRL_PING) {
      const pong = Buffer.from(buf);
      pong[2] = GT2_CTRL_PONG;
      this.callbacks.send(pong);
      return;
    }

    if (msgType === GT2_CTRL_CLOSE) {
      this.setState("closed", "incoming_0x68_ctrl_close");
      return;
    }

    // Reliable / handshake messages require at least the 7-byte header
    if (buf.length < 7) {
      return;
    }

    const view = Buffer.from(buf);
    const serial = view.readInt16BE(3);
    const peerExpected = view.readInt16BE(5);
    const payload = view.subarray(7);

    this.logVerbose(
      `[<-] ${this.id} len=${buf.length} GT2 msg_type=${fmtHexByte(msgType)} serial=${serial} expected_serial=${peerExpected}`,
    );

    this.dropAckedUpTo(peerExpected);

    if (msgType === GT2_MSG_CLIENT_CHALLENGE) {
      if (payload.length < 32) {
        return;
      }
      const clientChallenge = payload.subarray(0, 32);
      const clientChallengeResponse = gt2ChallengeTransform(clientChallenge);
      if (this.state === "awaiting_response" && this.serverChallenge && this.dhKeyPair) {
        this.logVerbose(
          `[!] ${this.id} GT2 0x01 duplicate in awaiting_response: reusing serverChallenge`,
        );
      } else {
        this.sendSerial = 0;
        this.expectedRecvSerial = (serial + 1) & 0x7fff;
        this.serverChallenge = generateGt2Challenge(32);
        this.dhKeyPair = generateDhKeyPair();
      }

      const respPayload = Buffer.concat([clientChallengeResponse, this.serverChallenge]);
      const pkt = this.buildReliablePacket(GT2_MSG_SERVER_CHALLENGE, respPayload);
      this.logVerbose(
        `[->] ${this.id} len=${pkt.length} GT2 msg_type=${fmtHexByte(GT2_MSG_SERVER_CHALLENGE)} [7:39]=${pkt.subarray(7, 39).toString("hex")} [39:71]=${pkt.subarray(39, 71).toString("hex")}`,
      );
      this.setState("awaiting_response");
      this.callbacks.send(pkt);
      return;
    }

    if (msgType === GT2_MSG_CLIENT_RESPONSE) {
      if (this.state !== "awaiting_response" || !this.serverChallenge || !this.dhKeyPair) {
        return;
      }
      if (payload.length < 48) {
        return;
      }
      const serverChallengeResponse = payload.subarray(0, 32);
      const clientPubKey = payload.subarray(32, 48);

      if (!validateGt2ChallengeResponse(this.serverChallenge, serverChallengeResponse)) {
        const expected = gt2ChallengeTransform(this.serverChallenge);
        const mismatches: string[] = [];
        for (let i = 0; i < 32; i++) {
          if (i === 0 || i === 0x0d) {
            continue;
          }
          if (serverChallengeResponse[i] !== expected[i]) {
            mismatches.push(
              `[${i}] exp=${fmtHexByte(expected[i])} got=${fmtHexByte(serverChallengeResponse[i])}`,
            );
          }
        }
        this.logVerbose(
          `[!] ${this.id} GT2 0x05 Connect Reject: challenge response mismatch (${mismatches.length} byte(s)) challenge=${this.serverChallenge.toString("hex")} expected=${expected.toString("hex")} received=${Buffer.from(serverChallengeResponse).toString("hex")} diffs=${mismatches.join(", ")}`,
        );
        const rejectPkt = this.buildReliablePacket(GT2_MSG_CONNECT_REJECT, Buffer.alloc(0));
        this.callbacks.send(rejectPkt);
        this.setState("closed", "challenge_response_mismatch");
        return;
      }

      this.teaKey = deriveTeaKey(this.dhKeyPair.privateExp, clientPubKey);
      this.expectedRecvSerial = (serial + 1) & 0x7fff;

      const acceptPkt = this.buildReliablePacket(GT2_MSG_CONNECT_ACCEPT, this.dhKeyPair.publicKey);
      this.callbacks.send(acceptPkt);
      this.setState("connected");
      return;
    }

    if (msgType === GT2_MSG_CONNECT_CLOSE) {
      this.setState("closed", "incoming_0x06_connect_close");
      return;
    }

    if (msgType === GT2_MSG_RELIABLE_DATA) {
      if (this.state !== "connected" || !this.teaKey) {
        return;
      }
      if (serial === this.expectedRecvSerial) {
        this.expectedRecvSerial = (this.expectedRecvSerial + 1) & 0x7fff;
      }
      this.sendAck();

      const decrypted = teaDecryptPacket(payload, this.teaKey);
      const body = verifyAndStripCrc32(decrypted);
      this.logVerbose(
        `[<-] ${this.id} len=${buf.length} GT2 msg_type=${fmtHexByte(msgType)} serial=${serial} expected_serial=${peerExpected} crc=${body ? "ok" : "FAIL"} payload=${formatHex48(decrypted)}`,
      );
      if (body) {
        this.callbacks.onGamePayload?.(this.id, body, true);
      }
    }
  }

  /**
   * Handles an unreliable encrypted game datagram (escape prefix already stripped).
   */
  handleEncryptedDatagram(buf: Uint8Array): void {
    if (this.state !== "connected" || !this.teaKey) {
      return;
    }
    const decrypted = teaDecryptPacket(buf, this.teaKey);
    const body = verifyAndStripCrc32(decrypted);
    this.logVerbose(
      `[<-] ${this.id} len=${buf.length} GT2 msg_type=unreliable crc=${body ? "ok" : "FAIL"} payload=${formatHex48(decrypted)}`,
    );
    if (body) {
      this.callbacks.onGamePayload?.(this.id, body, false);
    }
  }
}

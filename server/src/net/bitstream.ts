/**
 * LSB-first BitWriter / BitReader with Halo CE 12-bit outer bitstream frame prefix
 * (`frame_len` 11b + `outer_mode = 1`) and 7-bit base message header
 * (`header_flag` 1b + `message_type` 6b).
 *
 * Reference: docs/HALO_CE_NETWORK_SPEC.md §4.1.
 */

export class BitWriter {
  private bytes: number[] = [];
  private currentByte = 0;
  private bitPos = 0; // 0..7 within currentByte (LSB-first)

  get bitLength(): number {
    return this.bytes.length * 8 + this.bitPos;
  }

  writeBit(bit: number): void {
    if (bit & 1) {
      this.currentByte |= 1 << this.bitPos;
    }
    this.bitPos++;
    if (this.bitPos === 8) {
      this.bytes.push(this.currentByte);
      this.currentByte = 0;
      this.bitPos = 0;
    }
  }

  writeBits(value: number, width: number): void {
    let v = value >>> 0;
    for (let i = 0; i < width; i++) {
      this.writeBit(v & 1);
      v >>>= 1;
    }
  }

  writeUint8(value: number): void {
    this.writeBits(value & 0xff, 8);
  }

  writeUint16(value: number): void {
    this.writeBits(value & 0xffff, 16);
  }

  writeUint32(value: number): void {
    this.writeBits(value >>> 0, 32);
  }

  writeBoolean(value: boolean): void {
    this.writeBit(value ? 1 : 0);
  }

  writeFloat32(value: number): void {
    const tmp = Buffer.allocUnsafe(4);
    tmp.writeFloatLE(value, 0);
    this.writeUint32(tmp.readUInt32LE(0));
  }

  writeBytes(data: Uint8Array): void {
    for (let i = 0; i < data.length; i++) {
      this.writeUint8(data[i]);
    }
  }

  writeAsciiPrefixed(value: string, lenBits: number, maxLen: number): void {
    const trimmed = value.slice(0, maxLen);
    this.writeBits(trimmed.length, lenBits);
    for (let i = 0; i < trimmed.length; i++) {
      this.writeUint8(trimmed.charCodeAt(i) & 0x7f);
    }
  }

  writeUtf16LePrefixed(value: string, lenBits: number, maxChars: number): void {
    const trimmed = value.slice(0, maxChars);
    this.writeBits(trimmed.length, lenBits);
    for (let i = 0; i < trimmed.length; i++) {
      this.writeUint16(trimmed.charCodeAt(i));
    }
  }

  toBuffer(): Buffer {
    const out = this.bitPos > 0 ? [...this.bytes, this.currentByte] : [...this.bytes];
    return Buffer.from(out);
  }
}

export class BitReader {
  private readonly buf: Uint8Array;
  private bitOffset = 0;

  constructor(buf: Uint8Array) {
    this.buf = buf;
  }

  get bitsRead(): number {
    return this.bitOffset;
  }

  get bitsRemaining(): number {
    return Math.max(0, this.buf.length * 8 - this.bitOffset);
  }

  readBit(): number {
    const byteIdx = this.bitOffset >> 3;
    if (byteIdx >= this.buf.length) {
      throw new RangeError("BitReader: unexpected end of buffer");
    }
    const bitIdx = this.bitOffset & 7;
    this.bitOffset++;
    return (this.buf[byteIdx] >> bitIdx) & 1;
  }

  readBits(width: number): number {
    let val = 0;
    for (let i = 0; i < width; i++) {
      if (this.readBit()) {
        val |= 1 << i;
      }
    }
    return val >>> 0;
  }

  readUint8(): number {
    return this.readBits(8);
  }

  readUint16(): number {
    return this.readBits(16);
  }

  readUint32(): number {
    return this.readBits(32);
  }

  readBoolean(): boolean {
    return this.readBit() === 1;
  }

  readFloat32(): number {
    const tmp = Buffer.allocUnsafe(4);
    tmp.writeUInt32LE(this.readUint32(), 0);
    return tmp.readFloatLE(0);
  }

  readBytes(count: number): Buffer {
    const out = Buffer.allocUnsafe(count);
    for (let i = 0; i < count; i++) {
      out[i] = this.readUint8();
    }
    return out;
  }

  readAsciiPrefixed(lenBits: number): string {
    const len = this.readBits(lenBits);
    const bytes = this.readBytes(len);
    return bytes.toString("ascii");
  }

  readUtf16LePrefixed(lenBits: number): string {
    const len = this.readBits(lenBits);
    const chars: number[] = [];
    for (let i = 0; i < len; i++) {
      chars.push(this.readUint16());
    }
    return String.fromCharCode(...chars);
  }
}

/**
 * Wraps an encoded bitstream message body (already starting with its 7-bit base
 * message header) with the 12-bit outer bitstream frame prefix (`outer_mode = 1`).
 */
export function frameBitstreamPacket(messageType: number, headerFlag: 0 | 1, writeBody: (w: BitWriter) => void): Buffer {
  // First encode the inner message (7-bit header + body) to measure byte length
  const msg = new BitWriter();
  msg.writeBit(headerFlag);
  msg.writeBits(messageType & 0x3f, 6);
  writeBody(msg);
  const msgBuf = msg.toBuffer();

  // Outer 12-bit prefix: frame_len (11b) + outer_mode = 1 (bit 11)
  const frameLen = Math.ceil((12 + msg.bitLength) / 8) & 0x07ff;
  const framed = new BitWriter();
  framed.writeBits(frameLen, 11);
  framed.writeBit(1); // outer_mode = 1 (bitstream)

  // Copy all bits of the inner message directly after the 12-bit prefix
  const reader = new BitReader(msgBuf);
  for (let i = 0; i < msg.bitLength; i++) {
    framed.writeBit(reader.readBit());
  }
  return framed.toBuffer();
}

export interface DecodedBitstreamHeader {
  frameLength: number;
  outerMode: number;
  headerFlag: number;
  messageType: number;
  reader: BitReader;
}

/**
 * Reads the 12-bit outer bitstream frame prefix and 7-bit base message header.
 */
export function parseBitstreamHeader(buf: Uint8Array): DecodedBitstreamHeader | null {
  if (buf.length < 3) {
    return null;
  }
  const reader = new BitReader(buf);
  const frameLength = reader.readBits(11);
  const outerMode = reader.readBit();
  if (outerMode !== 1) {
    return null;
  }
  const headerFlag = reader.readBit();
  const messageType = reader.readBits(6);
  return { frameLength, outerMode, headerFlag, messageType, reader };
}

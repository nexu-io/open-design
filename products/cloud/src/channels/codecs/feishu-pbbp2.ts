/**
 * Minimal zero-dependency Protobuf codec for Feishu/Lark WebSocket `pbbp2.Frame`.
 *
 * Schema matches Feishu's official persistent-connection framing:
 *   message Header { string key = 1; string value = 2; }
 *   message Frame {
 *     uint64 SeqID = 1;
 *     uint64 LogID = 2;
 *     int32 service = 3;
 *     int32 method = 4; // 0 = CONTROL, 1 = DATA
 *     repeated Header headers = 5;
 *     string payload_encoding = 6;
 *     string payload_type = 7;
 *     bytes payload = 8;
 *     string LogIDNew = 9;
 *   }
 */

export type Pbbp2Header = {
  key: string;
  value: string;
};

export type Pbbp2Frame = {
  seqId: bigint;
  logId: bigint;
  service: number;
  method: number;
  headers: Pbbp2Header[];
  payloadEncoding?: string;
  payloadType?: string;
  payload?: Uint8Array;
  logIdNew?: string;
};

export const PBBP2_METHOD_CONTROL = 0;
export const PBBP2_METHOD_DATA = 1;

function encodeVarint(value: bigint): Uint8Array {
  let v = value < 0n ? BigInt.asUintN(64, value) : value;
  const bytes: number[] = [];
  while (v >= 0x80n) {
    bytes.push(Number((v & 0x7fn) | 0x80n));
    v >>= 7n;
  }
  bytes.push(Number(v));
  return Uint8Array.from(bytes);
}

function encodeTag(fieldNumber: number, wireType: number): Uint8Array {
  return encodeVarint(BigInt((fieldNumber << 3) | wireType));
}

function encodeBytesField(fieldNumber: number, data: Uint8Array): Uint8Array {
  const tag = encodeTag(fieldNumber, 2);
  const len = encodeVarint(BigInt(data.byteLength));
  const out = new Uint8Array(tag.byteLength + len.byteLength + data.byteLength);
  out.set(tag, 0);
  out.set(len, tag.byteLength);
  out.set(data, tag.byteLength + len.byteLength);
  return out;
}

function encodeStringField(fieldNumber: number, text: string): Uint8Array {
  return encodeBytesField(fieldNumber, Buffer.from(text, 'utf8'));
}

function encodeVarintField(fieldNumber: number, value: bigint): Uint8Array {
  const tag = encodeTag(fieldNumber, 0);
  const val = encodeVarint(value);
  const out = new Uint8Array(tag.byteLength + val.byteLength);
  out.set(tag, 0);
  out.set(val, tag.byteLength);
  return out;
}

function concatBytes(chunks: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  let total = 0;
  for (const chunk of chunks) total += chunk.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function encodeHeader(header: Pbbp2Header): Uint8Array {
  const parts: Uint8Array[] = [];
  if (header.key.length > 0) parts.push(encodeStringField(1, header.key));
  if (header.value.length > 0) parts.push(encodeStringField(2, header.value));
  return concatBytes(parts);
}

export function encodePbbp2Frame(frame: Pbbp2Frame): Uint8Array<ArrayBuffer> {
  const parts: Uint8Array[] = [];
  if (frame.seqId !== 0n) parts.push(encodeVarintField(1, frame.seqId));
  if (frame.logId !== 0n) parts.push(encodeVarintField(2, frame.logId));
  if (frame.service !== 0) parts.push(encodeVarintField(3, BigInt(frame.service)));
  if (frame.method !== 0) parts.push(encodeVarintField(4, BigInt(frame.method)));
  for (const header of frame.headers) {
    parts.push(encodeBytesField(5, encodeHeader(header)));
  }
  if (frame.payloadEncoding) parts.push(encodeStringField(6, frame.payloadEncoding));
  if (frame.payloadType) parts.push(encodeStringField(7, frame.payloadType));
  if (frame.payload && frame.payload.byteLength > 0) parts.push(encodeBytesField(8, frame.payload));
  if (frame.logIdNew) parts.push(encodeStringField(9, frame.logIdNew));
  return concatBytes(parts);
}

function readVarint(buf: Uint8Array, offset: number): { value: bigint; nextOffset: number } {
  let result = 0n;
  let shift = 0n;
  let pos = offset;
  while (pos < buf.byteLength) {
    const byte = buf[pos]!;
    pos += 1;
    result |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) {
      return { value: result, nextOffset: pos };
    }
    shift += 7n;
    if (shift > 70n) {
      throw new Error('Protobuf varint overflow');
    }
  }
  throw new Error('Truncated protobuf varint');
}

function skipField(buf: Uint8Array, offset: number, wireType: number): number {
  if (wireType === 0) {
    return readVarint(buf, offset).nextOffset;
  }
  if (wireType === 1) {
    if (offset + 8 > buf.byteLength) throw new Error('Truncated 64-bit protobuf field');
    return offset + 8;
  }
  if (wireType === 2) {
    const len = readVarint(buf, offset);
    const next = len.nextOffset + Number(len.value);
    if (next > buf.byteLength) throw new Error('Truncated length-delimited protobuf field');
    return next;
  }
  if (wireType === 5) {
    if (offset + 4 > buf.byteLength) throw new Error('Truncated 32-bit protobuf field');
    return offset + 4;
  }
  throw new Error(`Unsupported protobuf wire type: ${wireType}`);
}

function decodeHeader(buf: Uint8Array): Pbbp2Header {
  let key = '';
  let value = '';
  let offset = 0;
  while (offset < buf.byteLength) {
    const tag = readVarint(buf, offset);
    offset = tag.nextOffset;
    const fieldNumber = Number(tag.value >> 3n);
    const wireType = Number(tag.value & 0x7n);
    if (wireType === 2 && (fieldNumber === 1 || fieldNumber === 2)) {
      const len = readVarint(buf, offset);
      const start = len.nextOffset;
      const end = start + Number(len.value);
      if (end > buf.byteLength) throw new Error('Truncated pbbp2 header string');
      const text = Buffer.from(buf.subarray(start, end)).toString('utf8');
      if (fieldNumber === 1) key = text;
      else value = text;
      offset = end;
    } else {
      offset = skipField(buf, offset, wireType);
    }
  }
  return { key, value };
}

export function decodePbbp2Frame(data: Uint8Array): Pbbp2Frame {
  const frame: Pbbp2Frame = {
    seqId: 0n,
    logId: 0n,
    service: 0,
    method: 0,
    headers: [],
  };
  let offset = 0;
  while (offset < data.byteLength) {
    const tag = readVarint(data, offset);
    offset = tag.nextOffset;
    const fieldNumber = Number(tag.value >> 3n);
    const wireType = Number(tag.value & 0x7n);
    if (wireType === 0) {
      const val = readVarint(data, offset);
      offset = val.nextOffset;
      if (fieldNumber === 1) frame.seqId = val.value;
      else if (fieldNumber === 2) frame.logId = val.value;
      else if (fieldNumber === 3) frame.service = Number(BigInt.asIntN(32, val.value));
      else if (fieldNumber === 4) frame.method = Number(BigInt.asIntN(32, val.value));
    } else if (wireType === 2) {
      const len = readVarint(data, offset);
      const start = len.nextOffset;
      const end = start + Number(len.value);
      if (end > data.byteLength) throw new Error('Truncated pbbp2 frame field');
      const slice = data.subarray(start, end);
      offset = end;
      if (fieldNumber === 5) frame.headers.push(decodeHeader(slice));
      else if (fieldNumber === 6) frame.payloadEncoding = Buffer.from(slice).toString('utf8');
      else if (fieldNumber === 7) frame.payloadType = Buffer.from(slice).toString('utf8');
      else if (fieldNumber === 8) frame.payload = Uint8Array.from(slice);
      else if (fieldNumber === 9) frame.logIdNew = Buffer.from(slice).toString('utf8');
    } else {
      offset = skipField(data, offset, wireType);
    }
  }
  return frame;
}

export function getPbbp2Header(frame: Pbbp2Frame, key: string): string | undefined {
  return frame.headers.find((h) => h.key === key)?.value;
}

/**
 * Bounded base64 codec for binary media payloads traversing Redis/JSON
 * `CloudTurnJobPort` queues and callback hashes.
 *
 * Prevents `Buffer` values from degrading into `{ type: 'Buffer', data: [...] }`
 * during JSON serialization (which silently turns into 0-byte uploads downstream).
 */

export const MAX_TURN_JOB_MEDIA_BYTES = 15 * 1024 * 1024;
const BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/;

function maxBase64CharsForBytes(maxBytes: number): number {
  return Math.ceil(maxBytes / 3) * 4;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isLegacyJsonBuffer(value: unknown): value is { type: 'Buffer'; data: unknown[] } {
  return (
    isRecord(value)
    && value.type === 'Buffer'
    && Array.isArray(value.data)
  );
}

/**
 * Encodes a `Buffer` or `Uint8Array` into a strict base64 string, enforcing `maxBytes`.
 */
export function encodeTurnJobBytes(
  bytes: Buffer | Uint8Array,
  maxBytes = MAX_TURN_JOB_MEDIA_BYTES,
): string {
  if (bytes.byteLength > maxBytes) {
    throw new Error(`Turn job media exceeds ${maxBytes} byte limit`);
  }
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
}

/**
 * Decodes a strict base64 string back into a Node `Buffer` (which is a `Uint8Array`
 * subclass), enforcing `maxBytes` before and after decoding.
 */
export function decodeTurnJobBytes(
  encoded: string,
  maxBytes = MAX_TURN_JOB_MEDIA_BYTES,
): Buffer {
  if (typeof encoded !== 'string') {
    throw new Error('Turn job media base64 payload must be a string');
  }
  const maxChars = maxBase64CharsForBytes(maxBytes);
  if (encoded.length > maxChars) {
    throw new Error(`Turn job media base64 payload exceeds ${maxBytes} byte limit`);
  }
  if (encoded.length % 4 !== 0 || !BASE64_PATTERN.test(encoded)) {
    throw new Error('Turn job media base64 payload is malformed');
  }
  const decoded = Buffer.from(encoded, 'base64');
  if (decoded.byteLength > maxBytes) {
    throw new Error(`Turn job media exceeds ${maxBytes} byte limit`);
  }
  return decoded;
}

/**
 * Returns a shallow-cloned callback payload with any `media[].bytes` converted
 * to bounded `media[].bytesBase64` so JSON transport preserves exact binary data.
 */
export function encodeCallbackMediaPayload(
  payload: unknown,
  maxBytes = MAX_TURN_JOB_MEDIA_BYTES,
): unknown {
  if (!isRecord(payload) || !Array.isArray(payload.media)) {
    return payload;
  }
  let changed = false;
  const media = payload.media.map((entry) => {
    if (!isRecord(entry)) return entry;
    const rawBytes = entry.bytes;
    if (Buffer.isBuffer(rawBytes) || rawBytes instanceof Uint8Array) {
      changed = true;
      const { bytes: _bytes, ...rest } = entry;
      return {
        ...rest,
        bytesBase64: encodeTurnJobBytes(rawBytes, maxBytes),
      };
    }
    if (isLegacyJsonBuffer(rawBytes)) {
      changed = true;
      const bytes = decodeLegacyJsonBuffer(rawBytes, maxBytes);
      const { bytes: _bytes, ...rest } = entry;
      return {
        ...rest,
        bytesBase64: encodeTurnJobBytes(bytes, maxBytes),
      };
    }
    if (typeof entry.bytesBase64 === 'string') {
      // Validate bound on already-encoded payloads.
      decodeTurnJobBytes(entry.bytesBase64, maxBytes);
    }
    return entry;
  });
  return changed ? { ...payload, media } : payload;
}

function decodeLegacyJsonBuffer(
  value: { type: 'Buffer'; data: unknown[] },
  maxBytes: number,
): Buffer {
  if (value.data.length > maxBytes) {
    throw new Error(`Turn job media exceeds ${maxBytes} byte limit`);
  }
  const out = Buffer.allocUnsafe(value.data.length);
  for (let i = 0; i < value.data.length; i += 1) {
    const n = value.data[i];
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > 255) {
      throw new Error('Turn job media legacy buffer contains invalid byte value');
    }
    out[i] = n;
  }
  return out;
}

/**
 * Returns a shallow-cloned callback payload with any `media[].bytesBase64`
 * (or legacy `{ type: 'Buffer', data }` snapshots) restored to a `Buffer` / `Uint8Array`.
 */
export function decodeCallbackMediaPayload(
  payload: unknown,
  maxBytes = MAX_TURN_JOB_MEDIA_BYTES,
): unknown {
  if (!isRecord(payload) || !Array.isArray(payload.media)) {
    return payload;
  }
  let changed = false;
  const media = payload.media.map((entry) => {
    if (!isRecord(entry)) return entry;
    if (typeof entry.bytesBase64 === 'string') {
      changed = true;
      const { bytesBase64, ...rest } = entry;
      return {
        ...rest,
        bytes: decodeTurnJobBytes(bytesBase64, maxBytes),
      };
    }
    if (isLegacyJsonBuffer(entry.bytes)) {
      changed = true;
      const { bytes, ...rest } = entry;
      return {
        ...rest,
        bytes: decodeLegacyJsonBuffer(bytes, maxBytes),
      };
    }
    return entry;
  });
  return changed ? { ...payload, media } : payload;
}

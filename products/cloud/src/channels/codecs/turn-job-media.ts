/**
 * Bounded base64 codec for binary media payloads traversing Redis/JSON
 * `CloudTurnJobPort` queues and callback hashes.
 *
 * Prevents `Buffer` values from degrading into `{ type: 'Buffer', data: [...] }`
 * during JSON serialization (which silently turns into 0-byte uploads downstream).
 */

export const MAX_TURN_JOB_MEDIA_BYTES = 15 * 1024 * 1024;
export const MAX_TURN_JOB_COVER_IMAGE_BYTES = 2 * 1024 * 1024;
export const MAX_TURN_JOB_MEDIA_ITEMS = 10;
const BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/;

function maxBase64CharsForBytes(maxBytes: number): number {
  return Math.ceil(maxBytes / 3) * 4;
}

function validateEncodedTurnJobBytes(encoded: string, maxBytes: number): number {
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
  const padding = encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0;
  const decodedBytes = encoded.length === 0 ? 0 : (encoded.length / 4) * 3 - padding;
  if (decodedBytes > maxBytes) {
    throw new Error(`Turn job media exceeds ${maxBytes} byte limit`);
  }
  return decodedBytes;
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
  validateEncodedTurnJobBytes(encoded, maxBytes);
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
  if (payload.media.length > MAX_TURN_JOB_MEDIA_ITEMS) {
    throw new Error(`Turn job media item count exceeds ${MAX_TURN_JOB_MEDIA_ITEMS} limit`);
  }
  const coverMaxBytes = Math.min(maxBytes, MAX_TURN_JOB_COVER_IMAGE_BYTES);
  const totalMaxBytes = maxBytes * 3 + coverMaxBytes * 3;
  let totalBytes = 0;
  const addBytes = (delta: number) => {
    totalBytes += delta;
    if (totalBytes > totalMaxBytes) {
      throw new Error(`Turn job cumulative media exceeds ${totalMaxBytes} byte limit`);
    }
  };
  let changed = false;
  const media = payload.media.map((entry) => {
    if (!isRecord(entry)) return entry;
    let next: Record<string, unknown> = entry;
    let entryChanged = false;

    const rawBytes = entry.bytes;
    if (Buffer.isBuffer(rawBytes) || rawBytes instanceof Uint8Array) {
      entryChanged = true;
      addBytes(rawBytes.byteLength);
      const { bytes: _bytes, ...rest } = next;
      next = {
        ...rest,
        bytesBase64: encodeTurnJobBytes(rawBytes, maxBytes),
      };
    } else if (isLegacyJsonBuffer(rawBytes)) {
      entryChanged = true;
      const bytes = decodeLegacyJsonBuffer(rawBytes, maxBytes);
      addBytes(bytes.byteLength);
      const { bytes: _bytes, ...rest } = next;
      next = {
        ...rest,
        bytesBase64: encodeTurnJobBytes(bytes, maxBytes),
      };
    } else if (typeof entry.bytesBase64 === 'string') {
      addBytes(validateEncodedTurnJobBytes(entry.bytesBase64, maxBytes));
    }

    const rawCoverBytes = entry.coverImageBytes;
    if (Buffer.isBuffer(rawCoverBytes) || rawCoverBytes instanceof Uint8Array) {
      entryChanged = true;
      addBytes(rawCoverBytes.byteLength);
      const { coverImageBytes: _cover, ...rest } = next;
      next = {
        ...rest,
        coverImageBytesBase64: encodeTurnJobBytes(rawCoverBytes, coverMaxBytes),
      };
    } else if (isLegacyJsonBuffer(rawCoverBytes)) {
      entryChanged = true;
      const coverBytes = decodeLegacyJsonBuffer(rawCoverBytes, coverMaxBytes);
      addBytes(coverBytes.byteLength);
      const { coverImageBytes: _cover, ...rest } = next;
      next = {
        ...rest,
        coverImageBytesBase64: encodeTurnJobBytes(coverBytes, coverMaxBytes),
      };
    } else if (typeof entry.coverImageBytesBase64 === 'string') {
      addBytes(validateEncodedTurnJobBytes(entry.coverImageBytesBase64, coverMaxBytes));
    }

    if (entryChanged) {
      changed = true;
      return next;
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
  if (payload.media.length > MAX_TURN_JOB_MEDIA_ITEMS) {
    throw new Error(`Turn job media item count exceeds ${MAX_TURN_JOB_MEDIA_ITEMS} limit`);
  }
  const coverMaxBytes = Math.min(maxBytes, MAX_TURN_JOB_COVER_IMAGE_BYTES);
  const totalMaxBytes = maxBytes * 3 + coverMaxBytes * 3;
  let totalBytes = 0;
  const addBytes = (delta: number) => {
    totalBytes += delta;
    if (totalBytes > totalMaxBytes) {
      throw new Error(`Turn job cumulative media exceeds ${totalMaxBytes} byte limit`);
    }
  };
  let changed = false;
  const media = payload.media.map((entry) => {
    if (!isRecord(entry)) return entry;
    let next: Record<string, unknown> = entry;
    let entryChanged = false;

    if (typeof entry.bytesBase64 === 'string') {
      entryChanged = true;
      const decoded = decodeTurnJobBytes(entry.bytesBase64, maxBytes);
      addBytes(decoded.byteLength);
      const { bytesBase64: _bytesBase64, ...rest } = next;
      next = {
        ...rest,
        bytes: decoded,
      };
    } else if (isLegacyJsonBuffer(entry.bytes)) {
      entryChanged = true;
      const decoded = decodeLegacyJsonBuffer(entry.bytes, maxBytes);
      addBytes(decoded.byteLength);
      const { bytes: _bytes, ...rest } = next;
      next = {
        ...rest,
        bytes: decoded,
      };
    }

    if (typeof entry.coverImageBytesBase64 === 'string') {
      entryChanged = true;
      const decoded = decodeTurnJobBytes(entry.coverImageBytesBase64, coverMaxBytes);
      addBytes(decoded.byteLength);
      const { coverImageBytesBase64: _coverImageBytesBase64, ...rest } = next;
      next = {
        ...rest,
        coverImageBytes: decoded,
      };
    } else if (isLegacyJsonBuffer(entry.coverImageBytes)) {
      entryChanged = true;
      const decoded = decodeLegacyJsonBuffer(entry.coverImageBytes, coverMaxBytes);
      addBytes(decoded.byteLength);
      const { coverImageBytes: _coverImageBytes, ...rest } = next;
      next = {
        ...rest,
        coverImageBytes: decoded,
      };
    }

    if (entryChanged) {
      changed = true;
      return next;
    }
    return entry;
  });
  return changed ? { ...payload, media } : payload;
}

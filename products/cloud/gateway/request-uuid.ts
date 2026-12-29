/**
 * Stable IDs for client-supplied request IDs (OPEND-6092).
 *
 * The first send of a game conversation creates a game, a conversation and a turn. The browser sends the same
 * request ID with all three, and each creator derives its record ID from it, so resending after a lost answer
 * finds the records it already made instead of creating new ones.
 */
import { createHash } from 'node:crypto';

const REQUEST_ID = /^[A-Za-z0-9][A-Za-z0-9:._-]{0,199}$/;

/** A request ID the server accepts: up to 200 letters, digits and `:._-`. */
export function isClientRequestId(value: unknown): value is string {
  return typeof value === 'string' && REQUEST_ID.test(value);
}

/** A UUID derived from a request ID; different namespaces give unrelated IDs for the same request. */
export function uuidForRequest(namespace: string, requestId: string): string {
  const bytes = createHash('sha256').update(`${namespace}\0${requestId}`).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** A short digest of a request's content, to tell a resend from a different request reusing the ID. */
export function requestDigest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 32);
}

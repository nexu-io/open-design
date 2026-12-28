// Read-only adaptation of nexu-io/openmotion packages/signed-config/verifier.ts
// (77490055, Apache-2.0). Keep v1 canonical signing bodies byte-compatible.
// OpenTV has its own strict payload bounds and verifies product and channel.
import { createPublicKey, verify as cryptoVerify, type KeyObject } from 'node:crypto';
import { z } from 'zod';
import { defaultRuntimeConfig, type RuntimeConfig } from '../../../../packages/opentv-shared/runtime-config.ts';
import { canonicalJsonBytes } from './canonical.ts';

export const maxConfigBytes = 64 * 1024;
export type Channel = 'stable' | 'test';
const timestamp = z.iso.datetime({ offset: true });
const version = z.string().max(64).regex(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
const message = z.string().min(1).max(240).refine(s => !!s.trim() && !/[\p{Cc}\p{Cf}]/u.test(s));
const keyId = z.string().regex(/^[a-zA-Z0-9._-]{1,128}$/);
const revocationList = z.strictObject({
  issuedAt: timestamp, revokedKeyIds: z.array(keyId).max(256), rootSignature: z.string(),
});
export const envelopeSchema = z.strictObject({
  formatVersion: z.literal(1),
  sequence: z.int().positive(),
  issuedAt: timestamp,
  expiresAt: timestamp.optional(),
  certificate: z.strictObject({
    keyId, publicKeySpkiBase64: z.string(), notBefore: timestamp, notAfter: timestamp, rootSignature: z.string(),
  }),
  revocations: revocationList.optional(),
  // Preserve the complete payload for signature verification and cache re-verification.
  payload: z.unknown(),
  signature: z.string(),
});

// New clients share the same feed. Strip unknown fields only when projecting verified data.
export const payloadSchema = z.object({
  product: z.literal('opentv'),
  channel: z.enum(['stable', 'test']),
  featureFlags: z.object({
    pricingPageEnabled: z.boolean().optional(),
    communityContentReady: z.boolean().optional(),
    hostedSkillsCatalogEnabled: z.boolean().optional(),
  }).optional(),
  killSwitches: z.object({
    openSkydive: z.boolean().optional(),
    localAgentsAutoDetect: z.boolean().optional(),
    localH3Install: z.boolean().optional(),
    autoUpdateDownload: z.boolean().optional(),
  }).optional(),
  notices: z.array(z.object({ en: message, zh: message.optional() })).max(3).optional(),
  minAppVersion: version.optional(),
  recommendedMinVersion: version.optional(),
});

export function parseEd25519PublicKey(spki: string): KeyObject {
  const der = Buffer.from(spki, 'base64');
  const key = createPublicKey({ key: der, format: 'der', type: 'spki' });
  if (key.asymmetricKeyType !== 'ed25519' || key.export({ format: 'der', type: 'spki' }).toString('base64') !== spki) {
    throw new Error('Expected Ed25519 SPKI');
  }
  return key;
}

function verifyEd25519Canonical(publicKey: KeyObject, body: unknown, signatureBase64: string): boolean {
  const sigBytes = Buffer.from(signatureBase64, 'base64');
  return sigBytes.length === 64 && sigBytes.toString('base64') === signatureBase64 &&
    cryptoVerify(null, canonicalJsonBytes(body), publicKey, sigBytes);
}

// A root-signed emergency revocation is authoritative even when the accompanying
// config is invalid, expired, replayed, or signed by the key being revoked.
export function verifyRevocations(raw: unknown, root: KeyObject, now: number): string[] {
  const { revocations } = z.object({ revocations: revocationList.optional() }).parse(raw);
  if (!revocations) return [];
  const { rootSignature, ...body } = revocations;
  if (!(Date.parse(body.issuedAt) <= now) || !verifyEd25519Canonical(root, body, rootSignature)) {
    throw new Error('Invalid revocation list');
  }
  return body.revokedKeyIds;
}

export function verifySignedConfigEnvelope(raw: unknown, root: KeyObject, channel: Channel, now: number,
  revoked: Set<string>, minimumSequence: number) {
  const parsed = envelopeSchema.parse(raw);
  const { certificate, signature, revocations: _revocations, ...body } = parsed;
  const { rootSignature, ...certBody } = certificate;
  const issued = Date.parse(body.issuedAt);
  const until = Math.min(Date.parse(certificate.notAfter), Date.parse(body.expiresAt ?? certificate.notAfter));
  if (body.sequence < minimumSequence || revoked.has(certificate.keyId) ||
      !(Date.parse(certificate.notBefore) <= issued && issued <= now && now < until) ||
      !verifyEd25519Canonical(root, certBody, rootSignature) ||
      !verifyEd25519Canonical(parseEd25519PublicKey(certificate.publicKeySpkiBase64), body, signature)) {
    throw new Error('Invalid signed config');
  }
  const { channel: target, featureFlags, killSwitches, notices, minAppVersion, recommendedMinVersion } = payloadSchema.parse(body.payload);
  if (target !== channel) throw new Error('Wrong signed config channel');
  const config: RuntimeConfig = {
    featureFlags: { ...defaultRuntimeConfig.featureFlags, ...featureFlags },
    ...(killSwitches && { killSwitches }),
    notices: notices ?? [],
    minAppVersion,
    recommendedMinVersion,
  };
  return { envelope: parsed, config, until };
}

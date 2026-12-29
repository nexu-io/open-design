import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/** Short-lived download link TTL: 10 minutes. */
const SCENARIO_BUNDLE_DOWNLOAD_TTL_SEC = 600;
const MAX_TTL_SEC = 3600;
const MIN_TTL_SEC = 30;

let fallbackEphemeralSecret: Buffer | null = null;

function signingSecret(explicitSecret?: string): Buffer {
  const configured = explicitSecret?.trim();
  if (configured) {
    return Buffer.from(configured, 'utf8');
  }
  if (!fallbackEphemeralSecret) {
    fallbackEphemeralSecret = randomBytes(32);
  }
  return fallbackEphemeralSecret;
}

function computeSignature(
  bundleId: string,
  runId: string,
  ownerScope: string,
  expiresAt: number,
  explicitSecret?: string,
): string {
  return createHmac('sha256', signingSecret(explicitSecret))
    .update(`scenario-bundle-v1:${bundleId}:${runId}:${ownerScope}:${expiresAt}`)
    .digest('base64url');
}

export type SignedScenarioBundleLink = {
  signedDownloadUrl: string;
  expiresAt: number;
  ttlSeconds: number;
  signature: string;
};

export function signScenarioBundleDownload(input: {
  bundleId: string;
  runId: string;
  ownerScope?: string;
  ttlSec?: number;
  nowMs?: number;
  secret?: string;
}): SignedScenarioBundleLink {
  const ttlSeconds = Math.max(MIN_TTL_SEC, Math.min(MAX_TTL_SEC, Math.floor(input.ttlSec ?? SCENARIO_BUNDLE_DOWNLOAD_TTL_SEC)));
  const nowMs = input.nowMs ?? Date.now();
  const expiresAt = nowMs + ttlSeconds * 1000;
  const ownerScope = input.ownerScope?.trim() || 'local';
  const signature = computeSignature(input.bundleId, input.runId, ownerScope, expiresAt, input.secret);
  const query = new URLSearchParams({
    expires: String(expiresAt),
    sig: signature,
  });
  return {
    signedDownloadUrl: `/motion-api/scenarios/bundles/${encodeURIComponent(input.bundleId)}/file?${query.toString()}`,
    expiresAt,
    ttlSeconds,
    signature,
  };
}

export type VerifyScenarioBundleDownloadResult =
  | { ok: true; expiresAt: number }
  | { ok: false; code: 'INVALID_DOWNLOAD_TOKEN' | 'DOWNLOAD_LINK_EXPIRED'; status: 403 | 410 };

export function verifyScenarioBundleDownload(input: {
  bundleId: string;
  runId: string;
  ownerScope?: string;
  expiresParam: string | null;
  sigParam: string | null;
  nowMs?: number;
  secret?: string;
}): VerifyScenarioBundleDownloadResult {
  const { bundleId, runId, expiresParam, sigParam } = input;
  if (!expiresParam || !sigParam) {
    return { ok: false, code: 'INVALID_DOWNLOAD_TOKEN', status: 403 };
  }
  if (!/^\d{10,16}$/.test(expiresParam)) {
    return { ok: false, code: 'INVALID_DOWNLOAD_TOKEN', status: 403 };
  }
  const expiresAt = Number(expiresParam);
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= 0) {
    return { ok: false, code: 'INVALID_DOWNLOAD_TOKEN', status: 403 };
  }
  const ownerScope = input.ownerScope?.trim() || 'local';
  const expected = computeSignature(bundleId, runId, ownerScope, expiresAt, input.secret);
  const actualBuf = Buffer.from(sigParam, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (actualBuf.length !== expectedBuf.length || !timingSafeEqual(actualBuf, expectedBuf)) {
    return { ok: false, code: 'INVALID_DOWNLOAD_TOKEN', status: 403 };
  }
  const nowMs = input.nowMs ?? Date.now();
  if (nowMs > expiresAt) {
    return { ok: false, code: 'DOWNLOAD_LINK_EXPIRED', status: 410 };
  }
  return { ok: true, expiresAt };
}

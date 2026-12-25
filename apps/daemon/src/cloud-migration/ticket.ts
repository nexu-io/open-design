import {
  createHmac,
  createPrivateKey,
  createPublicKey,
  sign as cryptoSign,
  timingSafeEqual,
  verify as cryptoVerify,
  type KeyObject,
} from 'node:crypto';
import {
  MIGRATION_TICKET_AUDIENCE,
  type MigrationDesktopPrincipal,
} from '@open-design/contracts';
import { MigrationError } from './policy.js';

export interface MigrationTicketKey {
  kid: string;
  spki: string;
  start?: number;
  end?: number;
}

export interface MigrationTicketClaims {
  iss: string;
  aud: string;
  sub: string;
  email?: string;
  profile?: string;
  workspaceId?: string;
  purpose: 'cloud-migration';
  jti: string;
  iat: number;
  exp: number;
}

export interface MigrationTicketVerifierOptions {
  keys?: MigrationTicketKey[] | undefined;
  hmacSecret?: string | undefined;
  expectedIssuers?: string[] | undefined;
  audience?: string | undefined;
  maxLifetimeSec?: number | undefined;
  clockSkewSec?: number | undefined;
  now?: (() => number) | undefined;
  customVerifier?: ((ticket: string) => Promise<MigrationTicketClaims> | MigrationTicketClaims) | undefined;
}

export interface MigrationTicketVerifier {
  verify(
    ticket: string | undefined,
    localPrincipal: MigrationDesktopPrincipal | null,
    options?: { expectedWorkspaceId?: string },
  ): Promise<MigrationTicketClaims>;
  revokeJti(jti: string): void;
}

const DEFAULT_MAX_LIFETIME_SEC = 30 * 60;
const DEFAULT_CLOCK_SKEW_SEC = 60;

function normalizeIssuer(issuer: string): string {
  return issuer.trim().replace(/\/+$/, '').toLowerCase();
}

function constantTimeEquals(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

function decodeBase64Url(segment: string): Buffer {
  if (!segment || !/^[A-Za-z0-9_-]+$/.test(segment)) {
    throw new MigrationError(401, 'Invalid migration ticket encoding', 'INVALID_MIGRATION_TICKET');
  }
  const bytes = Buffer.from(segment, 'base64url');
  if (!bytes.length || bytes.toString('base64url') !== segment) {
    throw new MigrationError(401, 'Invalid migration ticket encoding', 'INVALID_MIGRATION_TICKET');
  }
  return bytes;
}

function parseJsonObject(segment: string): Record<string, unknown> {
  const bytes = decodeBase64Url(segment);
  let parsed: unknown;
  try {
    parsed = JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new MigrationError(401, 'Malformed migration ticket JSON', 'INVALID_MIGRATION_TICKET');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new MigrationError(401, 'Malformed migration ticket object', 'INVALID_MIGRATION_TICKET');
  }
  return parsed as Record<string, unknown>;
}

function parsePublicKey(spki: string): KeyObject {
  const trimmed = spki.trim();
  if (trimmed.includes('BEGIN PUBLIC KEY')) {
    return createPublicKey(trimmed);
  }
  return createPublicKey({
    key: Buffer.from(trimmed, 'base64'),
    format: 'der',
    type: 'spki',
  });
}

function validateClaimsShape(raw: Record<string, unknown>): MigrationTicketClaims {
  const { iss, aud, sub, email, profile, workspaceId, purpose, jti, iat, exp } = raw;
  if (
    typeof iss !== 'string' || !iss.trim() ||
    typeof aud !== 'string' || !aud.trim() ||
    typeof sub !== 'string' || !sub.trim() ||
    typeof jti !== 'string' || !jti.trim() ||
    purpose !== 'cloud-migration' ||
    typeof iat !== 'number' || !Number.isFinite(iat) ||
    typeof exp !== 'number' || !Number.isFinite(exp)
  ) {
    throw new MigrationError(401, 'Migration ticket is missing required claims', 'INVALID_MIGRATION_TICKET');
  }
  if (email !== undefined && (typeof email !== 'string' || !email.trim())) {
    throw new MigrationError(401, 'Invalid migration ticket email claim', 'INVALID_MIGRATION_TICKET');
  }
  if (profile !== undefined && (typeof profile !== 'string' || !profile.trim())) {
    throw new MigrationError(401, 'Invalid migration ticket profile claim', 'INVALID_MIGRATION_TICKET');
  }
  if (workspaceId !== undefined && (typeof workspaceId !== 'string' || !workspaceId.trim())) {
    throw new MigrationError(401, 'Invalid migration ticket workspaceId claim', 'INVALID_MIGRATION_TICKET');
  }
  return {
    iss: iss.trim(),
    aud: aud.trim(),
    sub: sub.trim(),
    ...(email ? { email: email.trim() } : {}),
    ...(profile ? { profile: profile.trim() } : {}),
    ...(workspaceId ? { workspaceId: workspaceId.trim() } : {}),
    purpose,
    jti: jti.trim(),
    iat,
    exp,
  };
}

export function parseMigrationTicketKeysEnv(raw: string | undefined): MigrationTicketKey[] {
  if (!raw?.trim()) return [];
  const parsed = JSON.parse(raw) as unknown;
  if (!Array.isArray(parsed)) {
    throw new Error('OPEN_DESIGN_MIGRATION_TICKET_KEYS must be a JSON array');
  }
  return parsed.map((item) => {
    if (!item || typeof item !== 'object') {
      throw new Error('Invalid entry in OPEN_DESIGN_MIGRATION_TICKET_KEYS');
    }
    const record = item as Record<string, unknown>;
    if (typeof record.kid !== 'string' || !record.kid.trim() || typeof record.spki !== 'string' || !record.spki.trim()) {
      throw new Error('Each OPEN_DESIGN_MIGRATION_TICKET_KEYS entry requires kid and spki');
    }
    return {
      kid: record.kid.trim(),
      spki: record.spki.trim(),
      ...(typeof record.start === 'number' ? { start: record.start } : {}),
      ...(typeof record.end === 'number' ? { end: record.end } : {}),
    };
  });
}

export function signMigrationTicket(
  claims: Omit<MigrationTicketClaims, 'aud' | 'purpose'> & { aud?: string; purpose?: 'cloud-migration' | string },
  signing:
    | { alg: 'EdDSA'; kid: string; privateKeyPem: string }
    | { alg: 'HS256'; secret: string; kid?: string },
): string {
  const header = signing.alg === 'EdDSA'
    ? { alg: 'EdDSA', typ: 'JWT', kid: signing.kid }
    : { alg: 'HS256', typ: 'JWT', ...(signing.kid ? { kid: signing.kid } : {}) };
  const payload = {
    aud: MIGRATION_TICKET_AUDIENCE,
    purpose: 'cloud-migration',
    ...claims,
  };
  const encodedHeader = Buffer.from(JSON.stringify(header), 'utf8').toString('base64url');
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signingInput = `${encodedHeader}.${encodedPayload}`;
  let signature: Buffer;
  if (signing.alg === 'EdDSA') {
    const key = createPrivateKey(signing.privateKeyPem);
    signature = cryptoSign(null, Buffer.from(signingInput, 'utf8'), key);
  } else {
    signature = createHmac('sha256', signing.secret).update(signingInput, 'utf8').digest();
  }
  return `${signingInput}.${signature.toString('base64url')}`;
}

export function createMigrationTicketVerifier(
  options: MigrationTicketVerifierOptions = {},
): MigrationTicketVerifier {
  const audience = options.audience ?? MIGRATION_TICKET_AUDIENCE;
  const maxLifetimeSec = options.maxLifetimeSec ?? DEFAULT_MAX_LIFETIME_SEC;
  const clockSkewSec = options.clockSkewSec ?? DEFAULT_CLOCK_SKEW_SEC;
  const now = options.now ?? (() => Date.now());
  const revokedJtis = new Set<string>();

  const keyEntries = (options.keys ?? []).map((entry) => ({
    ...entry,
    publicKey: parsePublicKey(entry.spki),
  }));
  const hmacSecret = options.hmacSecret?.trim() || undefined;
  const expectedIssuers = options.expectedIssuers?.map(normalizeIssuer);

  function verifyCompactToken(ticket: string, nowSec: number): MigrationTicketClaims {
    const parts = ticket.split('.');
    if (parts.length !== 3) {
      throw new MigrationError(401, 'Invalid migration ticket format', 'INVALID_MIGRATION_TICKET');
    }
    const [encodedHeader, encodedPayload, encodedSig] = parts as [string, string, string];
    const header = parseJsonObject(encodedHeader);
    const payload = parseJsonObject(encodedPayload);
    const signature = decodeBase64Url(encodedSig);
    const signingInput = Buffer.from(`${encodedHeader}.${encodedPayload}`, 'utf8');

    const alg = header.alg;
    if (alg === 'EdDSA') {
      if (keyEntries.length === 0) {
        throw new MigrationError(401, 'Migration ticket verifier keys are not configured', 'TICKET_VERIFIER_UNCONFIGURED');
      }
      const kid = typeof header.kid === 'string' ? header.kid.trim() : '';
      const key = keyEntries.find((entry) => entry.kid === kid);
      if (!key) {
        throw new MigrationError(401, 'Unknown migration ticket signing key', 'INVALID_MIGRATION_TICKET');
      }
      if ((key.start !== undefined && nowSec < key.start) || (key.end !== undefined && nowSec > key.end)) {
        throw new MigrationError(401, 'Migration ticket signing key is outside its validity window', 'INVALID_MIGRATION_TICKET');
      }
      let ok = false;
      try {
        ok = cryptoVerify(null, signingInput, key.publicKey, signature);
      } catch {
        ok = false;
      }
      if (!ok) {
        throw new MigrationError(401, 'Invalid migration ticket signature', 'INVALID_MIGRATION_TICKET');
      }
    } else if (alg === 'HS256') {
      if (!hmacSecret || keyEntries.length > 0) {
        throw new MigrationError(401, 'Unsupported migration ticket algorithm', 'INVALID_MIGRATION_TICKET');
      }
      const expected = createHmac('sha256', hmacSecret).update(signingInput).digest();
      if (signature.length !== expected.length || !timingSafeEqual(signature, expected)) {
        throw new MigrationError(401, 'Invalid migration ticket signature', 'INVALID_MIGRATION_TICKET');
      }
    } else {
      throw new MigrationError(401, 'Unsupported migration ticket algorithm', 'INVALID_MIGRATION_TICKET');
    }

    return validateClaimsShape(payload);
  }

  return {
    revokeJti(jti: string) {
      if (jti.trim()) revokedJtis.add(jti.trim());
    },

    async verify(
      ticket: string | undefined,
      localPrincipal: MigrationDesktopPrincipal | null,
      verifyOptions?: { expectedWorkspaceId?: string },
    ): Promise<MigrationTicketClaims> {
      const trimmed = typeof ticket === 'string' ? ticket.trim() : '';
      if (!trimmed) {
        throw new MigrationError(
          401,
          'Audience-bound AMR migration ticket is required to verify account ownership',
          'MIGRATION_TICKET_REQUIRED',
        );
      }

      const nowSec = Math.floor(now() / 1000);
      const claims = options.customVerifier
        ? validateClaimsShape(await options.customVerifier(trimmed) as unknown as Record<string, unknown>)
        : verifyCompactToken(trimmed, nowSec);

      if (claims.aud !== audience) {
        throw new MigrationError(
          401,
          `Migration ticket audience mismatch (expected ${audience})`,
          'INVALID_TICKET_AUDIENCE',
        );
      }

      if (revokedJtis.has(claims.jti)) {
        throw new MigrationError(401, 'Migration ticket has been revoked', 'MIGRATION_TICKET_REVOKED');
      }

      if (claims.exp <= claims.iat || claims.exp - claims.iat > maxLifetimeSec) {
        throw new MigrationError(401, 'Migration ticket lifetime is invalid', 'INVALID_MIGRATION_TICKET');
      }
      if (nowSec < claims.iat - clockSkewSec) {
        throw new MigrationError(401, 'Migration ticket is not valid yet', 'INVALID_MIGRATION_TICKET');
      }
      if (nowSec >= claims.exp) {
        throw new MigrationError(401, 'Migration ticket has expired', 'MIGRATION_TICKET_EXPIRED');
      }

      if (!localPrincipal || !localPrincipal.appUserId.trim()) {
        throw new MigrationError(
          403,
          'Desktop AMR account sign-in is required before cloud migration to prevent blind cross-account merge',
          'DESKTOP_PRINCIPAL_UNAVAILABLE',
        );
      }

      const allowedIssuers = expectedIssuers && expectedIssuers.length > 0
        ? expectedIssuers
        : [normalizeIssuer(localPrincipal.issuer)];
      if (!allowedIssuers.includes(normalizeIssuer(claims.iss))) {
        throw new MigrationError(
          401,
          'Migration ticket issuer does not match the desktop AMR environment',
          'INVALID_TICKET_ISSUER',
        );
      }

      if (!constantTimeEquals(claims.sub, localPrincipal.appUserId.trim())) {
        throw new MigrationError(
          403,
          'Cloud account principal does not match the signed-in desktop AMR account',
          'PRINCIPAL_MISMATCH',
        );
      }

      if (claims.email && localPrincipal.email.trim()) {
        if (!constantTimeEquals(claims.email.trim().toLowerCase(), localPrincipal.email.trim().toLowerCase())) {
          throw new MigrationError(
            403,
            'Cloud account email does not match the signed-in desktop AMR account',
            'PRINCIPAL_MISMATCH',
          );
        }
      }

      if (claims.profile && localPrincipal.profile.trim() && claims.profile.trim() !== localPrincipal.profile.trim()) {
        throw new MigrationError(
          403,
          'Migration ticket AMR profile does not match the desktop AMR profile',
          'PRINCIPAL_MISMATCH',
        );
      }

      if (
        verifyOptions?.expectedWorkspaceId &&
        claims.workspaceId &&
        claims.workspaceId !== verifyOptions.expectedWorkspaceId
      ) {
        throw new MigrationError(
          403,
          'Migration ticket is not scoped to the target workspace',
          'WORKSPACE_MISMATCH',
        );
      }

      return claims;
    },
  };
}

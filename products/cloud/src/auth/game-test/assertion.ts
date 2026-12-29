import deployment from '../../infra/game-test.json' with { type: 'json' };
import { verify } from 'node:crypto';
import { z } from 'zod';
import { WORKSPACE_ROLES } from '../../contracts/auth.ts';
import type { GameTestConfig } from '../../infra/game-test-config.ts';

export class Denied extends Error {
  readonly status: 400 | 401 | 403 | 404 | 413 | 415 | 503;

  constructor(status: Denied['status']) {
    super('Fixed Test request denied');
    this.status = status;
  }
}

const id = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const claimsSchema = z.object({
  iss: z.literal(deployment.issuer),
  aud: z.literal(deployment.audience),
  sub: id,
  wid: id,
  role: z.enum(WORKSPACE_ROLES),
  scopes: z.array(z.enum(['projects:read', 'projects:write'])).refine(a => new Set(a).size === a.length),
  iat: z.number().int(),
  exp: z.number().int(),
  jti: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
  method: z.enum(['GET', 'POST', 'PUT']),
  target: z.string(),
  origin: z.string(),
  body: z.string(),
}).strict();
export type Claims = z.infer<typeof claimsSchema>;

function decode(part: string) {
  const bytes = Buffer.from(part, 'base64url');
  if (!part || bytes.toString('base64url') !== part) throw new Denied(401);
  return bytes;
}

function compactJson(part: string) {
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(decode(part));
  const parsed: unknown = JSON.parse(text);
  // All wire values are ASCII. Round-tripping compact JSON also rejects duplicate names.
  if (JSON.stringify(parsed) !== text) throw new Denied(401);
  return parsed;
}

export function checkTime({ start, end }: GameTestConfig, { iat, exp }: Claims) {
  const now = Date.now() / 1000;
  if (now < start || iat < start || iat > now + 2 || exp !== iat + 30 || exp > end || now >= exp) {
    throw new Denied(401);
  }
  return Math.ceil(exp - now) + 5;
}

export function verifyAssertion(config: GameTestConfig, token: string, method: string, target: string, origin: string) {
  try {
    if (Buffer.byteLength(token) > 4096) throw new Denied(401);
    const [header, payload, signature, extra] = token.split('.');
    if (!header || !payload || !signature || extra !== undefined) throw new Denied(401);
    z.object({
      alg: z.literal('EdDSA'), typ: z.literal('od-game-test+jwt'), kid: z.literal(config.kid),
    }).strict().parse(compactJson(header));
    if (!verify(null, Buffer.from(header + '.' + payload), config.key, decode(signature))) throw new Denied(401);
    const claims = claimsSchema.parse(compactJson(payload));
    if (claims.method !== method || claims.target !== target || claims.origin !== origin) throw new Denied(401);
    checkTime(config, claims);
    return claims;
  } catch {
    throw new Denied(401);
  }
}

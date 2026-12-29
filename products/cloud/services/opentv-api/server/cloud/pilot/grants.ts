import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { standaloneApiPrefix } from '../../../../../packages/opentv-shared/api-prefix.ts';
import { digest, type Amr } from '../auth/amr.ts';
import { Denied, sameSecret, verifyWriter, type Subject } from './access.ts';

const header = 'x-opentv-pilot-service-token';
const issuer = /^otv_[\w-]{1,124}$/;
const token = /^amr-grant-[\w-]{43}$/;
const grantSchema = z.object({
  id: z.string().regex(issuer),
  actor: z.string(),
  workspace: z.string(),
  expires: z.iso.datetime({ offset: true }),
  token: z.string().regex(token),
});
type Grant = z.infer<typeof grantSchema>;

export function serviceSecret(env: NodeJS.ProcessEnv, headers: Headers) {
  const key = env.OPENTV_PILOT_SERVICE_TOKEN;
  const provided = headers.get(header);
  if (
    !key ||
    key.trim() !== key ||
    key.length < 32 ||
    !provided ||
    !sameSecret(key, provided) ||
    ['x-internal-token', 'x-opendesign-pilot-service-token', 'x-opengame-service-token', 'x-pilot-service-token'].some(
      (name) => headers.has(name),
    ) ||
    [
      env.AMR_INTERNAL_TOKEN,
      env.OPENDESIGN_PILOT_SERVICE_TOKEN,
      env.PILOT_SERVICE_TOKEN,
      env.OPENGAME_SERVICE_TOKEN,
      env.TV_PILOT_SEAL_SECRET,
    ].some((other) => other && sameSecret(key, other.trim()))
  ) {
    throw new Denied(401, 'UNTRUSTED_SERVICE');
  }
  return key;
}

export function grantVault(secret: string | undefined) {
  if (!secret || secret.trim().length < 32) throw new Denied(503, 'PILOT_SEAL_UNAVAILABLE');
  const key = Buffer.from(digest('opentv-pilot-v1:' + secret), 'hex');
  return {
    seal(grant: Grant, binding: string) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      cipher.setAAD(Buffer.from(binding));
      const bytes = Buffer.concat([cipher.update(JSON.stringify(grant)), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), bytes]);
    },
    open(bytes: Buffer, binding: string) {
      const cipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
      cipher.setAAD(Buffer.from(binding));
      cipher.setAuthTag(bytes.subarray(12, 28));
      const raw = Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]);
      return grantSchema.parse(JSON.parse(raw.toString()));
    },
  };
}

export async function withTurn<T>(
  env: NodeJS.ProcessEnv,
  headers: Headers,
  amr: Amr,
  actor: Subject,
  execute: (check: () => void) => Promise<T>,
  request = fetch,
) {
  const key = serviceSecret(env, headers);
  const vault = grantVault(env.TV_PILOT_SEAL_SECRET);
  const base = new URL(env.AMR_API_INTERNAL_URL!);
  if (base.href !== base.origin + '/' || !['https:', 'http:'].includes(base.protocol)) {
    throw new Denied(503, 'INVALID_AMR');
  }
  const start = Date.now();
  const issued = await amr.pilot(actor);
  if (typeof issued?.id !== 'string' || !issuer.test(issued.id)) throw new Denied(403, 'INVALID_GRANT');
  const path = standaloneApiPrefix + '/internal/pilot/authorizations/' + issued.id;
  const binding = JSON.stringify([
    actor.credentialId,
    actor.credentialRevision,
    actor.memberId,
    actor.projectId,
    issued.id,
  ]);
  async function lifecycle(renew: boolean) {
    const response = await request(new URL(path + (renew ? '/renew' : ''), base), {
      method: renew ? 'POST' : 'DELETE',
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
      headers: { [header]: key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ actor: actor.appUserId }),
    });
    if (!renew && (response.status === 204 || response.status === 404)) return;
    if (renew && response.status === 200) return response.json();
    await response.body?.cancel();
    throw new Denied(503, 'GRANT_UNAVAILABLE');
  }
  try {
    const parsed = grantSchema.safeParse(issued);
    if (
      !parsed.success ||
      parsed.data.actor !== actor.appUserId ||
      parsed.data.workspace !== actor.workspaceId ||
      Date.parse(parsed.data.expires) <= Date.now()
    )
      throw new Denied(403, 'INVALID_GRANT');
    const sealed = vault.seal(parsed.data, binding);
    await verifyWriter(amr, actor.authUserId, actor);
    const grant = vault.open(sealed, binding);
    let expires = Date.parse(grant.expires);
    if (Date.now() >= expires) throw new Denied(403, 'GRANT_EXPIRED');
    if (Date.now() >= start + (expires - start) / 2) {
      const renewed = await lifecycle(true);
      if (
        renewed?.id !== grant.id ||
        renewed.actor !== grant.actor ||
        renewed.workspace !== grant.workspace ||
        !z.iso.datetime({ offset: true }).safeParse(renewed.expires).success
      )
        throw new Denied(403, 'INVALID_GRANT');
      expires = Date.parse(renewed.expires);
    }
    function check() {
      if (Date.now() >= expires) throw new Denied(403, 'GRANT_EXPIRED');
    }
    check();
    return await execute(check);
  } finally {
    await lifecycle(false);
  }
}

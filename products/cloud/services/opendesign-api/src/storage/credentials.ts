import { readFile } from 'node:fs/promises';

interface Credentials {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
}

type Temporary = Credentials & { expiresAt: number };
export type CredentialSource = Credentials | { resolveCredentials(now: Date): Promise<Credentials> };

function parseCredentials(body: string): Temporary {
  let fields: Record<string, unknown>;
  if (body.trimStart().startsWith('<')) {
    // STS Query responses can be XML even when JSON was requested.
    fields = Object.fromEntries(['AccessKeyId', 'SecretAccessKey', 'SessionToken', 'Expiration'].map(name =>
      [name, new RegExp('<' + name + '>([^<]+)</' + name + '>').exec(body)?.[1]?.trim()]));
  } else {
    const json = JSON.parse(body);
    const response = json?.AssumeRoleWithWebIdentityResponse ?? json;
    const result = response?.AssumeRoleWithWebIdentityResult ?? response;
    fields = result?.Credentials ?? {};
  }
  const { AccessKeyId, SecretAccessKey, SessionToken, Expiration } = fields;
  const expiresAt = typeof Expiration === 'number' ? Expiration * 1000 : Date.parse(String(Expiration));
  if (typeof AccessKeyId !== 'string' || !AccessKeyId || typeof SecretAccessKey !== 'string' || !SecretAccessKey ||
      typeof SessionToken !== 'string' || !SessionToken || !Number.isFinite(expiresAt)) {
    throw new Error('Invalid STS credentials');
  }
  return { accessKeyId: AccessKeyId, secretAccessKey: SecretAccessKey, sessionToken: SessionToken, expiresAt };
}

export function credentialSource(env: NodeJS.ProcessEnv, region: string): CredentialSource {
  // Keep custom endpoint credentials independent of any ambient AWS session.
  if (env.S3_ACCESS_KEY_ID || env.S3_SECRET_ACCESS_KEY) {
    if (!env.S3_ACCESS_KEY_ID || !env.S3_SECRET_ACCESS_KEY) throw new Error('Incomplete S3 credentials');
    return { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY,
      ...(env.S3_SESSION_TOKEN && { sessionToken: env.S3_SESSION_TOKEN }) };
  }
  if (env.AWS_ACCESS_KEY_ID || env.AWS_SECRET_ACCESS_KEY) {
    if (!env.AWS_ACCESS_KEY_ID || !env.AWS_SECRET_ACCESS_KEY) throw new Error('Incomplete AWS credentials');
    return { accessKeyId: env.AWS_ACCESS_KEY_ID, secretAccessKey: env.AWS_SECRET_ACCESS_KEY,
      ...(env.AWS_SESSION_TOKEN && { sessionToken: env.AWS_SESSION_TOKEN }) };
  }
  const role = env.AWS_ROLE_ARN;
  const file = env.AWS_WEB_IDENTITY_TOKEN_FILE;
  if (!role || !file) throw new Error('Missing S3 credentials');
  const endpoint = env.AWS_ENDPOINT_URL_STS || env.AWS_STS_ENDPOINT ||
    (env.AWS_STS_REGIONAL_ENDPOINTS === 'legacy' ? 'https://sts.amazonaws.com'
      : `https://sts.${env.AWS_REGION || region}.amazonaws.com`);

  async function assumeRole(roleArn: string, tokenFile: string) {
    const token = (await readFile(tokenFile, 'utf8')).trim();
    if (!token) throw new Error('Empty web identity token');
    const response = await fetch(endpoint, {
      method: 'POST', headers: { Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(10000),
      body: new URLSearchParams({
        Action: 'AssumeRoleWithWebIdentity', Version: '2011-06-15', RoleArn: roleArn,
        RoleSessionName: env.AWS_ROLE_SESSION_NAME || 'open-design-cloud-api', WebIdentityToken: token,
      }),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error('STS request failed');
    }
    return parseCredentials(await response.text());
  }

  let cached: Temporary | undefined;
  let pending: Promise<Temporary> | undefined;
  return {
    async resolveCredentials(now) {
      if (cached && cached.expiresAt > now.getTime() + 60_000) return cached;
      // Re-read the projected token on rotation and share refreshes across a whole manifest.
      pending ??= assumeRole(role, file).catch(() => {
        throw new Error('Unable to assume AWS web identity role');
      }).finally(() => { pending = undefined; });
      const fresh = await pending;
      if (fresh.expiresAt <= now.getTime()) throw new Error('Expired STS credentials');
      cached = fresh;
      return fresh;
    },
  };
}

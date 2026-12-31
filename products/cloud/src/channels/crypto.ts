import {
  createHash,
  randomBytes,
} from 'node:crypto';
import {
  type ChannelCredentialField,
  type ChannelCredentialsInput,
  type ChannelCredentialsMask,
} from '../../shared/channels.ts';
import { CloudError } from '../contracts/errors.ts';
import type { AppConfig } from '../infra/config.ts';
import { openSecret, sealSecret } from '../infra/secret-box.ts';
import {
  recordChannelCryptoError,
  type ChannelCryptoOperation,
} from '../observability/metrics.ts';
import { logChannelStructured } from './observability.ts';
import { CHANNEL_CREDENTIAL_FIELDS } from './types.ts';

const PUBLIC_CREDENTIAL_FIELDS = new Set<ChannelCredentialField>([
  'appId',
  'applicationId',
]);

// ASN.1 wrapper for raw 32-byte Ed25519 public keys in Node crypto.

export type ChannelCipherConfig = Pick<
  AppConfig,
  'AUTH_MODE' | 'ALLOW_INSECURE_DEV_AUTH' | 'NODE_ENV'
> & Partial<Pick<AppConfig, 'APP_DEPLOYMENT_MODE' | 'CHANNEL_CREDENTIAL_ENCRYPTION_KEY' | 'CHANNEL_CREDENTIAL_ENCRYPTION_KEYS' | 'CHANNEL_CREDENTIAL_ACTIVE_KEY_VERSION'>> & { CHANNEL_CREDENTIAL_ENCRYPTION_KEY_PREV?: string };

export const CHANNEL_CREDENTIAL_AAD_DOMAIN = '1';

export function buildChannelCredentialAad(
  workspaceId: string,
  ownerId: string,
  channelId: string,
): readonly [string, string, string, string, string] {
  return ['channel', CHANNEL_CREDENTIAL_AAD_DOMAIN, workspaceId, ownerId, channelId];
}

function parseVersionedKeySpec(raw: string): { version?: number; secret: string } {
  const match = /^v(\d+):(.+)$/.exec(raw);
  if (match) {
    return { version: Number(match[1]), secret: match[2]! };
  }
  return { secret: raw };
}

function parseKeyring(raw: string | undefined): Map<number, string> {
  const result = new Map<number, string>();
  if (!raw) return result;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    for (const [version, secret] of Object.entries(parsed)) if (/^\d+$/.test(version) && typeof secret === 'string' && secret.length >= 32) result.set(Number(version), secret);
    return result;
  } catch {
    // fail-open: accept compact v1:key,v2:key format when JSON parsing fails.
  }
  for (const item of raw.split(',')) {
    const match = /^(?:v)?(\d+):(.{32,})$/.exec(item.trim());
    if (match) result.set(Number(match[1]), match[2]!);
  }
  return result;
}

function configuredKey(secret: string | undefined): Buffer | undefined {
  return secret && secret.length >= 32 ? createHash('sha256').update(secret).digest() : undefined;
}

export class ChannelCredentialCipher {
  private readonly keys: Map<number, Buffer>;
  private readonly activeVersion: number;

  constructor(config: ChannelCipherConfig) {
    this.keys = new Map();
    let activeVersion: number | undefined;

    const primaryRaw = config.CHANNEL_CREDENTIAL_ENCRYPTION_KEY;
    const keyring = parseKeyring(config.CHANNEL_CREDENTIAL_ENCRYPTION_KEYS);
    for (const [version, secret] of keyring) {
      const key = configuredKey(secret);
      if (key) this.keys.set(version, key);
    }
    const prevRaw = config.CHANNEL_CREDENTIAL_ENCRYPTION_KEY_PREV;

    if (prevRaw) {
      const parsedPrev = parseVersionedKeySpec(prevRaw);
      const prevVer = parsedPrev.version ?? 1;
      const prevKey = configuredKey(parsedPrev.secret);
      if (prevKey) this.keys.set(prevVer, prevKey);
    }

    if (primaryRaw) {
      const parsedPrimary = parseVersionedKeySpec(primaryRaw);
      activeVersion = parsedPrimary.version ?? (prevRaw ? 2 : 1);
      const primaryKey = configuredKey(parsedPrimary.secret);
      if (primaryKey) this.keys.set(activeVersion, primaryKey);
    }

    const fallbackVersion = this.keys.size > 0 ? Math.max(...this.keys.keys()) : 1;
    this.activeVersion = config.CHANNEL_CREDENTIAL_ACTIVE_KEY_VERSION ?? activeVersion ?? fallbackVersion;
  }

  hasActiveKey(): boolean {
    return this.keys.has(this.activeVersion);
  }

  getActiveKeyVersion(): number {
    this.requireKey('keyring_init');
    return this.activeVersion;
  }

  private requireKey(
    operation: ChannelCryptoOperation,
    scope?: { workspaceId: string; channelId: string },
  ): Buffer {
    const key = this.keys.get(this.activeVersion);
    if (!key) {
      recordChannelCryptoError({ operation, reason: 'kek_unavailable' });
      logChannelStructured('error', {
        component: 'channels-crypto',
        event: 'channel_crypto_error',
        operation,
        reason: 'kek_unavailable',
        error_code: 'CHANNEL_ENCRYPTION_UNAVAILABLE',
        ...(scope ? { workspace_id: scope.workspaceId, channel_id: scope.channelId } : {}),
      });
      throw new CloudError(
        'CHANNEL_ENCRYPTION_UNAVAILABLE',
        'Configure CHANNEL_CREDENTIAL_ENCRYPTION_KEY on the server.',
        { status: 503 },
      );
    }
    return key;
  }

  private aad(workspaceId: string, ownerId: string, channelId: string): readonly unknown[] {
    return buildChannelCredentialAad(workspaceId, ownerId, channelId);
  }

  seal(
    scope: { workspaceId: string; ownerId: string; channelId: string },
    credentials: ChannelCredentialsInput,
  ): { keyVersion: number; encrypted: string } {
    const cleaned: ChannelCredentialsInput = {};
    for (const field of CHANNEL_CREDENTIAL_FIELDS) {
      const val = credentials[field];
      if (typeof val === 'string' && val.length > 0) {
        cleaned[field] = val;
      }
    }
    const key = this.requireKey('encrypt', scope);
    return {
      keyVersion: this.activeVersion,
      encrypted: `v${this.activeVersion}:${sealSecret(
        key,
        JSON.stringify(cleaned),
        this.aad(scope.workspaceId, scope.ownerId, scope.channelId),
      )}`,
    };
  }

  open(
    scope: { workspaceId: string; ownerId: string; channelId: string },
    row: { keyVersion: number; encrypted: string },
  ): ChannelCredentialsInput {
    this.requireKey('decrypt', scope);
    try {
      const match = /^(?:v(\d+):)?([A-Za-z0-9+/=]+)$/.exec(row.encrypted);
      if (!match) {
        recordChannelCryptoError({ operation: 'decrypt', reason: 'invalid_payload' });
        logChannelStructured('error', {
          component: 'channels-crypto',
          event: 'channel_crypto_error',
          operation: 'decrypt',
          reason: 'invalid_payload',
          error_code: 'CHANNEL_CREDENTIAL_INVALID_ENVELOPE',
          workspace_id: scope.workspaceId,
          channel_id: scope.channelId,
        });
        throw new Error('Invalid credential envelope');
      }
      const explicitVersion = match[1] ? Number(match[1]) : undefined;
      const version = explicitVersion ?? row.keyVersion ?? 1;
      const encoded = match[2]!;
      const hasExactKey = this.keys.has(version);
      if (explicitVersion !== undefined && !hasExactKey) {
        recordChannelCryptoError({ operation: 'decrypt', reason: 'unknown_key_version' });
        logChannelStructured('error', {
          component: 'channels-crypto',
          event: 'channel_crypto_error',
          operation: 'decrypt',
          reason: 'unknown_key_version',
          error_code: 'KEY_VERSION_UNAVAILABLE',
          workspace_id: scope.workspaceId,
          channel_id: scope.channelId,
        });
        throw new CloudError(
          'KEY_VERSION_UNAVAILABLE',
          `Saved channel credentials require key version v${version}, which is not configured.`,
          { status: 503, details: { keyVersion: version } },
        );
      }
      const candidates = [version, ...this.keys.keys()].filter((v, i, all) => all.indexOf(v) === i);
      let raw: Buffer | undefined;
      for (const candidate of candidates) {
        const key = this.keys.get(candidate);
        if (!key) continue;
        try {
          raw = openSecret(key, encoded, this.aad(scope.workspaceId, scope.ownerId, scope.channelId));
          break;
        } catch {
          // fail-open: try previous key version in keyring rotation candidates.
        }
      }
      if (!raw) {
        recordChannelCryptoError({ operation: 'decrypt', reason: 'decrypt_failed' });
        logChannelStructured('error', {
          component: 'channels-crypto',
          event: 'channel_crypto_error',
          operation: 'decrypt',
          reason: 'decrypt_failed',
          error_code: 'CHANNEL_CREDENTIAL_DECRYPT_FAILED',
          workspace_id: scope.workspaceId,
          channel_id: scope.channelId,
        });
        throw new Error('Credential authentication failed');
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw.toString('utf8')) as unknown;
      } catch {
        recordChannelCryptoError({ operation: 'decrypt', reason: 'invalid_payload' });
        logChannelStructured('error', {
          component: 'channels-crypto',
          event: 'channel_crypto_error',
          operation: 'decrypt',
          reason: 'invalid_payload',
          error_code: 'CHANNEL_CREDENTIAL_INVALID_JSON',
          workspace_id: scope.workspaceId,
          channel_id: scope.channelId,
        });
        throw new Error('Invalid credential payload');
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        recordChannelCryptoError({ operation: 'decrypt', reason: 'invalid_payload' });
        logChannelStructured('error', {
          component: 'channels-crypto',
          event: 'channel_crypto_error',
          operation: 'decrypt',
          reason: 'invalid_payload',
          error_code: 'CHANNEL_CREDENTIAL_INVALID_PAYLOAD',
          workspace_id: scope.workspaceId,
          channel_id: scope.channelId,
        });
        throw new Error('Invalid credential payload');
      }
      const out: ChannelCredentialsInput = {};
      for (const field of CHANNEL_CREDENTIAL_FIELDS) {
        const val = (parsed as Record<string, unknown>)[field];
        if (typeof val === 'string' && val.length > 0) {
          out[field] = val;
        }
      }
      return out;
    } catch (error) {
      if (error instanceof CloudError) throw error;
      throw new CloudError(
        'SERVICE_UNAVAILABLE',
        'Saved channel credentials could not be decrypted.',
        { status: 503 },
      );
    }
  }

  needsReencrypt(row: { keyVersion: number; encrypted: string }): boolean {
    const match = /^v(\d+):/.exec(row.encrypted);
    const ver = match ? Number(match[1]) : row.keyVersion;
    return ver !== this.activeVersion;
  }

  /** Re-encrypts a credential envelope with the active key. Calling repeatedly is safe. */
  reencryptChannelCredentials(
    scope: { workspaceId: string; ownerId: string; channelId: string },
    row: { keyVersion: number; encrypted: string },
  ): { keyVersion: number; encrypted: string; reencrypted: boolean } {
    if (!this.needsReencrypt(row)) {
      // Verify readability before treating as a no-op.
      this.open(scope, row);
      return { keyVersion: row.keyVersion, encrypted: row.encrypted, reencrypted: false };
    }
    const sealed = this.seal(scope, this.open(scope, row));
    return { ...sealed, reencrypted: true };
  }
}

export function reencryptChannelCredentials(
  cipher: ChannelCredentialCipher,
  scope: { workspaceId: string; ownerId: string; channelId: string },
  row: { keyVersion: number; encrypted: string },
): { keyVersion: number; encrypted: string; reencrypted: boolean } {
  return cipher.reencryptChannelCredentials(scope, row);
}

const SAFE_TOKEN_PREFIXES = ['xoxb-', 'xapp-'] as const;

export function maskChannelCredentials(credentials: ChannelCredentialsInput): ChannelCredentialsMask {
  const configuredFields: ChannelCredentialField[] = [];
  const hints: Partial<Record<ChannelCredentialField, string>> = {};
  for (const field of CHANNEL_CREDENTIAL_FIELDS) {
    const value = credentials[field];
    if (typeof value !== 'string' || value.length === 0) continue;
    configuredFields.push(field);
    if (PUBLIC_CREDENTIAL_FIELDS.has(field)) {
      hints[field] = value;
    } else {
      const safePrefix = SAFE_TOKEN_PREFIXES.find((prefix) => value.startsWith(prefix));
      if (safePrefix) {
        const rest = value.slice(safePrefix.length);
        hints[field] = rest.length <= 6 ? `${safePrefix}••••` : `${safePrefix}••••${rest.slice(-4)}`;
      } else if (value.length <= 6) {
        hints[field] = '••••';
      } else {
        hints[field] = `••••${value.slice(-4)}`;
      }
    }
  }
  return { configuredFields, hints };
}

export function generatePairingCode(length = 8): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = randomBytes(length);
  let code = '';
  for (let i = 0; i < length; i += 1) {
    code += alphabet[bytes[i]! % alphabet.length];
  }
  return code;
}

export function generateFeishuOwnerCode(): string {
  return `ODI-${generatePairingCode(4)}-${generatePairingCode(4)}`;
}

export async function fetchWithRetryAfter(
  fetchImpl: typeof fetch,
  input: RequestInfo | URL,
  init?: RequestInit,
  options: { maxRetries?: number; maxDelayMs?: number } = {},
): Promise<Response> {
  const maxRetries = Math.max(0, Math.min(3, options.maxRetries ?? 2));
  const maxDelay = options.maxDelayMs ?? 5_000;
  for (let attempt = 0; ; attempt += 1) {
    const response = await fetchImpl(input, init);
    if (response.status !== 429 || attempt >= maxRetries) return response;
    const raw = response.headers.get('retry-after');
    const seconds = raw ? Number(raw) : NaN;
    const delay = Number.isFinite(seconds) ? Math.max(0, seconds * 1000) : Math.min(250 * 2 ** attempt, maxDelay);
    await new Promise((resolve) => setTimeout(resolve, Math.min(delay, maxDelay)));
  }
}

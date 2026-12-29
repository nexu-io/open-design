import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import type { AppConfig } from './config.ts';

type DevFallbackConfig = Pick<AppConfig, 'AUTH_MODE' | 'ALLOW_INSECURE_DEV_AUTH' | 'NODE_ENV'>;

/**
 * Derives the AES-256 key from a configured secret. Outside production with development authentication enabled,
 * a missing secret falls back to `devSecret`, so local runs need no extra setup. Returns undefined otherwise.
 */
export function secretBoxKey(secret: string | undefined, config: DevFallbackConfig, devSecret: string): Buffer | undefined {
  if (!secret && config.NODE_ENV !== 'production' && (config.AUTH_MODE === 'dev' || config.ALLOW_INSECURE_DEV_AUTH)) {
    secret = devSecret;
  }
  return secret ? createHash('sha256').update(secret).digest() : undefined;
}

const aadBytes = (aad: readonly unknown[]) => Buffer.from(JSON.stringify(aad));

/** Encrypts with AES-256-GCM, bound to `aad`; the result is base64 of IV (12 bytes), tag (16 bytes) and ciphertext. */
export function sealSecret(key: Buffer, plain: string, aad: readonly unknown[]): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(aadBytes(aad));
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
}

/** Reverses `sealSecret`. Throws when the key, the `aad` or the bytes do not match. */
export function openSecret(key: Buffer, sealed: string, aad: readonly unknown[]): Buffer {
  const bytes = Buffer.from(sealed, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
  decipher.setAAD(aadBytes(aad));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]);
}

import { createPrivateKey } from 'node:crypto';
import type { AuthContext } from '../contracts/auth.ts';
import type { AppConfig } from '../infra/config.ts';
import { openSecret, sealSecret, secretBoxKey } from '../infra/secret-box.ts';
import { PublishError } from '../../shared/wechat-publish.ts';

export function validateWechatKey(key: unknown): asserts key is string {
  if (typeof key === 'string' && Buffer.byteLength(key) <= 16 * 1024 &&
      /^-----BEGIN (RSA PRIVATE KEY|PRIVATE KEY)-----\r?\n[A-Za-z0-9+/=\r\n]+-----END \1-----$/.test(key.trim())) {
    try {
      if (createPrivateKey(key).asymmetricKeyType === 'rsa') return;
    } catch { /* OpenSSL diagnostics are private. */ }
  }
  throw new PublishError(400, 'INVALID_KEY', 'Choose a PEM-encoded RSA private key.');
}

export class WechatCredentialCipher {
  private readonly key?: Buffer;
  constructor(config: Pick<AppConfig, 'WECHAT_CREDENTIAL_ENCRYPTION_KEY' | 'AUTH_MODE' | 'ALLOW_INSECURE_DEV_AUTH' | 'NODE_ENV'>) {
    this.key = secretBoxKey(config.WECHAT_CREDENTIAL_ENCRYPTION_KEY, config, 'opengame-dev-only-wechat-credential-key');
  }

  private requireKey() {
    if (!this.key) throw new PublishError(503, 'WECHAT_KEY_UNCONFIGURED', 'Configure WECHAT_CREDENTIAL_ENCRYPTION_KEY on the server.');
    return this.key;
  }

  private aad(actor: AuthContext, appid: string) {
    return ['wechat', 1, actor.workspaceId, actor.userId, appid];
  }

  seal(actor: AuthContext, appid: string, pem: string) {
    return { keyVersion: 1, encryptedPrivateKey: sealSecret(this.requireKey(), pem, this.aad(actor, appid)) };
  }

  open(actor: AuthContext, appid: string, row: { keyVersion: number; encryptedPrivateKey: string }) {
    const key = this.requireKey();
    try {
      if (row.keyVersion !== 1) throw new Error();
      return openSecret(key, row.encryptedPrivateKey, this.aad(actor, appid));
    } catch {
      throw new PublishError(503, 'WECHAT_KEY_UNREADABLE', 'The saved upload key could not be decrypted.');
    }
  }
}

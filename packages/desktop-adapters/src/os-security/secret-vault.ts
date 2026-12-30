import {
  AsyncSecretStore,
  type Electron46AsyncSafeStorage,
  type SecretTupleBinding,
} from "./safe-storage.js";

export type SecretVaultKind =
  | "cloud-mcp-access"
  | "cloud-mcp-refresh"
  | "byok-text-key"
  | "byok-media-key";

export function buildSecretBinding(input: {
  readonly scope: string;
  readonly env: string;
  readonly id: string;
  readonly kind: SecretVaultKind;
  readonly baseUrl: string;
}): SecretTupleBinding {
  return {
    scope: input.scope,
    env: input.env,
    id: input.id,
    kind: input.kind,
    baseUrl: input.baseUrl,
  };
}

export function maskSecret(secret: string): string {
  const trimmed = secret.trim();
  if (!trimmed) return "";
  if (trimmed.length <= 8) return "••••" + trimmed.slice(-2);
  if (trimmed.length <= 14) return trimmed.slice(0, 3) + "••••" + trimmed.slice(-3);
  return trimmed.slice(0, 6) + "••••" + trimmed.slice(-4);
}

export interface SealedSecretValue {
  readonly ciphertextB64: string;
  readonly mask: string;
}

export interface UnsealedSecretValue {
  readonly secret: string;
  readonly reEncryptedB64: string | null;
}

export class LocalAgentSecretVault {
  private readonly store: AsyncSecretStore;

  public constructor(backend: Electron46AsyncSafeStorage) {
    this.store = new AsyncSecretStore(backend);
  }

  public async seal(binding: SecretTupleBinding, secret: string): Promise<SealedSecretValue> {
    const trimmed = secret.trim();
    if (!trimmed) throw new Error("Cannot seal empty secret");
    const cipher = await this.store.seal(binding, trimmed);
    return {
      ciphertextB64: cipher.toString("base64"),
      mask: maskSecret(trimmed),
    };
  }

  public async unseal(binding: SecretTupleBinding, ciphertextB64: string): Promise<UnsealedSecretValue> {
    const bytes = Buffer.from(ciphertextB64, "base64");
    const opened = await this.store.unseal(binding, bytes);
    return {
      secret: opened.secret,
      reEncryptedB64: opened.reEncryptedCiphertext
        ? opened.reEncryptedCiphertext.toString("base64")
        : null,
    };
  }
}

/**
 * Constructs a LocalAgentSecretVault from an Electron module namespace inside Band 0
 * so higher layers never reference `safeStorage` directly (enforced by guard.ts F2).
 */
export function createElectronLocalAgentVault(electronModule: {
  readonly safeStorage: Electron46AsyncSafeStorage;
}): LocalAgentSecretVault {
  return new LocalAgentSecretVault(electronModule.safeStorage);
}

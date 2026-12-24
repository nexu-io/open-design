/**
 * Band 0 (os-security): Electron 46 async-only safeStorage adapter (fail-closed, zero plaintext fallback).
 * Sync safeStorage APIs were removed in Electron 46 and are statically banned by scripts/guard.ts (F2).
 */
export interface Electron46AsyncSafeStorage {
  isAsyncEncryptionAvailable(): Promise<boolean>;
  encryptStringAsync(plainText: string): Promise<Buffer>;
  decryptStringAsync(encrypted: Buffer): Promise<{
    readonly shouldReEncrypt: boolean;
    readonly result: string;
  }>;
}

export interface SecretTupleBinding {
  readonly scope: string;
  readonly env: string;
  readonly id: string;
  readonly kind: string;
  readonly baseUrl: string;
}

export interface DecryptedSecretResult {
  readonly secret: string;
  readonly reEncryptedCiphertext: Buffer | null;
}

function serializeEnvelope(binding: SecretTupleBinding, secret: string): string {
  return JSON.stringify({
    v: 1,
    binding: [binding.scope, binding.env, binding.id, binding.kind, binding.baseUrl],
    secret,
  });
}

function parseAndVerifyEnvelope(raw: string, expected: SecretTupleBinding): string {
  const parsed = JSON.parse(raw) as { v?: number; binding?: unknown; secret?: unknown };
  if (parsed.v !== 1 || !Array.isArray(parsed.binding) || typeof parsed.secret !== "string") {
    throw new Error("Invalid secret envelope format");
  }
  const expectedTuple = [
    expected.scope,
    expected.env,
    expected.id,
    expected.kind,
    expected.baseUrl,
  ];
  const bindingValues = parsed.binding;
  if (
    bindingValues.length !== expectedTuple.length ||
    expectedTuple.some((part, index) => bindingValues[index] !== part)
  ) {
    throw new Error("Secret binding tuple mismatch (fail-closed)");
  }
  return parsed.secret;
}

export class AsyncSecretStore {
  private readonly backend: Electron46AsyncSafeStorage;

  public constructor(backend: Electron46AsyncSafeStorage) {
    this.backend = backend;
  }

  public async seal(binding: SecretTupleBinding, secret: string): Promise<Buffer> {
    const available = await this.backend.isAsyncEncryptionAvailable();
    if (!available) {
      throw new Error("OS async credential encryption unavailable (fail-closed, no plaintext fallback)");
    }
    return await this.backend.encryptStringAsync(serializeEnvelope(binding, secret));
  }

  public async unseal(
    binding: SecretTupleBinding,
    ciphertext: Buffer,
  ): Promise<DecryptedSecretResult> {
    const available = await this.backend.isAsyncEncryptionAvailable();
    if (!available) {
      throw new Error("OS async credential encryption unavailable (fail-closed)");
    }
    const { shouldReEncrypt, result } = await this.backend.decryptStringAsync(ciphertext);
    const secret = parseAndVerifyEnvelope(result, binding);
    const reEncryptedCiphertext = shouldReEncrypt
      ? await this.backend.encryptStringAsync(serializeEnvelope(binding, secret))
      : null;
    return { secret, reEncryptedCiphertext };
  }
}

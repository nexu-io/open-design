import { randomUUID } from 'node:crypto';
import { MissingProviderCredentialsError } from './errors.ts';
import type { ModelCatalogWarning, ProviderConfig } from '../../../../packages/opentv-shared/types.ts';
import { API_ENV } from '../../../../packages/opentv-shared/api-environment.ts';

export type SecretBox = (operation: 'seal' | 'open', data: string) => Promise<string>;

export class KeychainUnavailableError extends Error {
  readonly code = 'KEYCHAIN_UNAVAILABLE';
  constructor() {
    super('Cannot access protected credentials. ' + (process.platform === 'win32'
      ? 'Sign back in to Windows with the same user account and retry.'
      : process.platform === 'darwin' ? 'Unlock your login keychain in Keychain Access and retry.'
      : 'Unlock your keyring or enable GNOME Keyring or KWallet and retry.'));
  }
}

const pending = new Map<string, (value?: string) => void>();
function ipcSecret(operation: 'seal' | 'open', data: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const id = randomUUID();
    const done = (value?: string) => {
      clearTimeout(timer);
      pending.delete(id);
      if (typeof value === 'string') resolve(value);
      else reject(new KeychainUnavailableError());
    };
    const timer = setTimeout(done, 30_000);
    pending.set(id, done);
    if (!process.connected || !process.send) return done();
    process.send({ type: 'opentv:secret', operation, id, data }, error => { if (error) done(); });
  });
}

// Capture once. Losing the channel must never revert a running desktop to plaintext.
export const desktopSecrets = process.env.OPENTV_SAFE_STORAGE === '1' ? ipcSecret : undefined;
if (desktopSecrets) {
  // Do not opt unrelated subprocesses into this sidecar's private transport.
  delete process.env.OPENTV_SAFE_STORAGE;
  process.on('message', message => {
    if (!message || typeof message !== 'object' || !('type' in message) || message.type !== 'opentv:secret-result') return;
    const { id, result } = message as { id?: string; result?: string };
    if (id) pending.get(id)?.(result);
  });
  process.on('disconnect', () => { for (const done of pending.values()) done(); });
}

export async function sealVerified(box: SecretBox, value: string) {
  try {
    const encrypted = await box('seal', value);
    if (encrypted && await box('open', encrypted) === value) return encrypted;
  } catch {
    // Native errors can contain secret material.
  }
  throw new KeychainUnavailableError();
}

// The private bridge intentionally hides native errors. Only treat a failed read
// as record-specific if a fresh round trip succeeds through the same bridge.
export async function openCredential<T>(box: SecretBox, ciphertext: string, scope: string) {
  try {
    const decoded = JSON.parse(await box('open', ciphertext));
    return decoded?.scope === scope ? decoded as T : null;
  } catch {
    await sealVerified(box, scope);
    return null;
  }
}

type StoredProvider = ProviderConfig & { encryptedApiKey?: string };

export function hasEncryptedKey(provider?: StoredProvider) {
  return provider?.encryptedApiKey !== undefined;
}

function scope(provider: ProviderConfig) {
  return JSON.stringify(['opentv-provider-v1', API_ENV, provider.id, provider.kind, provider.baseUrl ?? '']);
}

export async function sealProvider(provider: StoredProvider, box: SecretBox): Promise<StoredProvider> {
  if (!provider?.apiKey) return provider;
  const { apiKey, ...rest } = provider;
  const encryptedApiKey = await sealVerified(box, JSON.stringify({ scope: scope(provider), apiKey }));
  return { ...rest, encryptedApiKey };
}

export async function openProvider(provider: StoredProvider, box?: SecretBox, allowPartial = false): Promise<ProviderConfig> {
  if (!hasEncryptedKey(provider)) return provider;
  const { encryptedApiKey, ...rest } = provider;
  if (!box) return rest; // CLI can use environment keys but never sees ciphertext as an API key.
  let decoded;
  try {
    decoded = await openCredential<{ apiKey: string }>(box, encryptedApiKey!, scope(provider));
  } catch (error) {
    if (!allowPartial || !(error instanceof KeychainUnavailableError)) throw error;
    return lockedProvider(provider);
  }
  if (typeof decoded?.apiKey !== 'string' || !decoded.apiKey.trim()) {
    return lockedProvider(provider, 'API_KEY_UNREADABLE');
  }
  return { ...rest, apiKey: decoded.apiKey };
}

export function lockedProvider({ apiKey, encryptedApiKey, ...rest }: StoredProvider,
  credentialError: ProviderConfig['credentialError'] = 'KEYCHAIN_UNAVAILABLE'): ProviderConfig {
  // Never fall back to a keyless endpoint or a different environment credential.
  return { ...rest, enabled: false, credentialError };
}

export function unreadableKeyMessage(id: string) {
  return `Cannot read the saved key for "${id}". Re-enter its API Key in Settings.`;
}

export function checkSavedKey(providers: ProviderConfig[], id?: string) {
  if (id && providers.find(p => p.id === id)?.credentialError === 'API_KEY_UNREADABLE') {
    throw new MissingProviderCredentialsError(unreadableKeyMessage(id));
  }
}

export function credentialWarnings(providers: ProviderConfig[]): ModelCatalogWarning[] {
  return providers.flatMap(({ id, credentialError: code }) => code ? [{
    providerId: id, code,
    message: code === 'API_KEY_UNREADABLE' ? unreadableKeyMessage(id) : new KeychainUnavailableError().message,
  }] : []);
}

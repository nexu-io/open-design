import { mkdtemp, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { API_ENV, desktopEnvironment } from '../../../../packages/opentv-shared/api-environment.ts';
import { resolveIsolatedDesktopHome } from '../config-path.ts';
import { KeychainUnavailableError, openCredential, sealVerified, type SecretBox } from './desktop-secrets.ts';
import { preparePrivateDirectory, readConfigBytes, writePrivateConfig } from './private-config.ts';

export function desktopAccountDir() {
  if (desktopEnvironment?.candidate?.velaHome) return desktopEnvironment.candidate.velaHome;
  const isolatedHome = resolveIsolatedDesktopHome(desktopEnvironment);
  if (isolatedHome) return path.join(isolatedHome, 'desktop-account');
  const home = (process.platform === 'win32' ? process.env.USERPROFILE : process.env.HOME)?.trim() || os.homedir();
  return path.join(home, '.opentv', API_ENV, 'desktop-account');
}

// The pinned Vela CLI has a file-only login handoff. Keep its working directory
// separate from the durable record and never point it at a shared account.
export class DesktopAccount<T> {
  private readonly dir: string;
  private readonly file: string;
  private readonly box: SecretBox;
  private readonly scope: string;
  private queue = Promise.resolve();
  private ready?: Promise<void>;

  constructor(dir: string, box: SecretBox) {
    this.dir = dir;
    this.file = path.join(dir, 'config.json');
    this.box = box;
    this.scope = JSON.stringify(['opentv-account-v1', API_ENV, path.basename(dir)]);
  }

  private async initialize() {
    await preparePrivateDirectory(this.dir);
    // A killed client may have missed the connector's close event.
    for (const name of await readdir(this.dir)) {
      if (/^handoff-[a-zA-Z0-9]{6}$/.test(name)) await this.cleanup(path.join(this.dir, name));
    }
  }

  private serialize<R>(task: () => Promise<R>) {
    const result = this.queue.then(async () => {
      await (this.ready ??= this.initialize().catch(error => { this.ready = undefined; throw error; }));
      return task();
    });
    this.queue = result.then(() => {}, () => {});
    return result;
  }

  private async persist(profile: T | null) {
    // A signed-out marker prevents a later launch from importing shared credentials again.
    const record = profile ? { encryptedProfile: await sealVerified(this.box, JSON.stringify({ scope: this.scope, profile })) }
      : { signedOut: true };
    await writePrivateConfig(this.file, JSON.stringify(record));
  }

  read(legacy: (privateFile: boolean) => Promise<T | null>): Promise<T | null> {
    return this.serialize(async () => {
      const bytes = await readConfigBytes(this.file);
      if (bytes) {
        try {
          const record = JSON.parse(bytes.toString('utf8'));
          if (record?.signedOut === true) return null;
          if (typeof record?.encryptedProfile === 'string') {
            const decoded = await openCredential<{ profile: T }>(this.box, record.encryptedProfile, this.scope);
            // Keep the original file until a successful login; never re-import a shared account.
            return decoded?.profile ?? null;
          }
          if (!record?.profiles) throw new KeychainUnavailableError();
        } catch {
          // Never expose malformed profile bytes or a native credential error.
          throw new KeychainUnavailableError();
        }
      }
      const profile = await legacy(Boolean(bytes));
      if (profile) await this.persist(profile);
      return profile;
    });
  }

  save(profile: T | null, current = () => true) {
    return this.serialize(async () => {
      if (current()) await this.persist(profile);
    });
  }

  handoff() {
    return this.serialize(async () => {
      // Fail before starting an interactive login when the OS store is locked.
      await sealVerified(this.box, this.scope);
      return mkdtemp(path.join(this.dir, 'handoff-'));
    });
  }

  cleanup(dir: string) {
    return rm(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}

// Adapted from OpenMotion packages/signed-config/store.ts (77490055, Apache-2.0).
import { randomUUID, type KeyObject } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { OPENTV_R2_PUBLIC_ORIGIN } from '../../../../packages/opentv-shared/prism-templates.ts';
import { defaultRuntimeConfig, type RuntimeConfig } from '../../../../packages/opentv-shared/runtime-config.ts';
import { resolveOpenTvHome } from '../mcp/runtime-state.ts';
import { readBoundedResponse } from '../projects/prism-templates.ts';
import { renameWithRetry } from '../rename-with-retry.ts';
import { maxConfigBytes, parseEd25519PublicKey, verifyRevocations, verifySignedConfigEnvelope, type Channel } from './verifier.ts';

const cache = z.strictObject({
  sequence: z.int().nonnegative(),
  revoked: z.array(z.string().max(128)),
  envelope: z.unknown().optional(),
});
const refreshMs = 2 * 60_000;
const wakeThrottleMs = 60_000;

interface Options {
  channel: Channel;
  rootSpki: string;
  home: string;
  now?: () => number;
  fetcher?: typeof fetch;
}

declare const __OPENTV_SIGNED_CONFIG__: Pick<Options, 'channel' | 'rootSpki'> | null;

export function desktopRuntimeConfig() {
  if (typeof __OPENTV_SIGNED_CONFIG__ === 'undefined' || !__OPENTV_SIGNED_CONFIG__ ||
      process.env.OPENTV_DESKTOP_APP !== '1' || process.env.OPENTV_DESKTOP_PACKAGED !== '1') return;
  return new RuntimeConfigStore({ ...__OPENTV_SIGNED_CONFIG__, home: resolveOpenTvHome() });
}

export class RuntimeConfigStore {
  private readonly root: KeyObject;
  private readonly channel: Channel;
  private readonly now: () => number;
  private readonly fetcher: typeof fetch;
  private readonly file: string;
  private readonly revoked = new Set<string>();
  private sequence = 0;
  private dirty = false;
  private active?: ReturnType<typeof verifySignedConfigEnvelope>;
  private timer?: NodeJS.Timeout;
  private expiry?: NodeJS.Timeout;
  private onChange?: (config: RuntimeConfig) => void;
  private published?: RuntimeConfig;
  private pending?: Promise<void>;
  private lastAttempt = -Infinity;
  private shutdown = new AbortController();

  constructor(options: Options) {
    this.channel = options.channel;
    this.root = parseEd25519PublicKey(options.rootSpki);
    this.now = options.now ?? Date.now;
    this.fetcher = options.fetcher ?? fetch;
    this.file = path.join(options.home, 'signed-config', this.channel + '.json');
    try {
      const stat = lstatSync(this.file);
      if (!stat.isFile() || stat.size > maxConfigBytes * 4) return;
      const state = cache.parse(JSON.parse(readFileSync(this.file, 'utf8')));
      this.sequence = state.sequence;
      for (const id of state.revoked) this.revoked.add(id);
      if (state.envelope) this.apply(state.envelope, true);
    } catch {
      // Absent, corrupt, expired or tampered snapshots never enable a feature.
    }
  }

  current() {
    return this.active && this.now() < this.active.until ? this.active.config : defaultRuntimeConfig;
  }

  private publish() {
    if (!this.onChange) return;
    const config = this.current();
    if (config === this.published) return;
    this.published = config;
    clearTimeout(this.expiry);
    const until = this.active?.until;
    if (until && config !== defaultRuntimeConfig) {
      // Re-arm long lifetimes without overflowing Node's maximum timer delay.
      const expire = () => {
        const remaining = until - this.now();
        if (remaining <= 0) this.publish();
        else this.expiry = setTimeout(expire, Math.min(remaining, 2_147_483_647)).unref();
      };
      this.expiry = setTimeout(expire, Math.min(until - this.now(), 2_147_483_647)).unref();
    }
    this.onChange(config);
  }

  start(onChange?: (config: RuntimeConfig) => void) {
    if (this.timer) return;
    this.shutdown = new AbortController();
    this.onChange = onChange;
    this.publish();
    this.timer = setInterval(() => void this.refresh(), refreshMs).unref();
    return this.refresh();
  }

  async close() {
    clearInterval(this.timer);
    clearTimeout(this.expiry);
    this.onChange = undefined;
    this.published = undefined;
    this.timer = undefined;
    this.shutdown.abort();
    await this.pending;
  }

  refresh() {
    if (this.pending) return this.pending;
    const now = this.now();
    if (this.shutdown.signal.aborted || (now >= this.lastAttempt && now - this.lastAttempt < wakeThrottleMs)) {
      return Promise.resolve();
    }
    this.lastAttempt = now;
    this.pending = this.download(this.shutdown.signal).finally(async () => {
      this.publish();
      // Retry a failed atomic write even if the next fetch is offline or a replay.
      if (!this.dirty) return;
      await this.persist();
      this.dirty = false;
    }).catch(() => {
      // Keep serving the verified snapshot on transport or disk failure.
    }).finally(() => { this.pending = undefined; });
    return this.pending;
  }

  private async download(shutdown: AbortSignal) {
    const url = OPENTV_R2_PUBLIC_ORIGIN + '/opentv/desktop/config/' + this.channel + '.json';
    const response = await this.fetcher(url, {
      redirect: 'error', cache: 'no-cache', credentials: 'omit',
      signal: AbortSignal.any([shutdown, AbortSignal.timeout(5000)]),
      headers: { Accept: 'application/json' },
    });
    const bytes = await readBoundedResponse(response, maxConfigBytes);
    if (shutdown.aborted) return;
    const raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    const previous = this.sequence;
    const revokedCount = this.revoked.size;
    try {
      this.apply(raw, false);
    } finally {
      if (this.sequence !== previous || this.revoked.size !== revokedCount) this.dirty = true;
    }
  }

  private apply(raw: unknown, cached: boolean) {
    const now = this.now();
    for (const id of verifyRevocations(raw, this.root, now)) this.revoked.add(id);
    if (this.active && this.revoked.has(this.active.envelope.certificate.keyId)) this.active = undefined;
    // Only a reverified disk snapshot may reuse the high-water mark.
    const verified = verifySignedConfigEnvelope(raw, this.root, this.channel, now, this.revoked,
      cached ? this.sequence : this.sequence + 1);
    this.active = verified;
    this.sequence = verified.envelope.sequence;
  }

  private async persist() {
    await mkdir(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const tmp = this.file + '.' + randomUUID() + '.tmp';
    try {
      const state = { sequence: this.sequence, revoked: [...this.revoked], envelope: this.active?.envelope };
      await writeFile(tmp, JSON.stringify(state), { mode: 0o600 });
      await renameWithRetry(tmp, this.file);
    } finally {
      await rm(tmp, { force: true }).catch(() => undefined);
    }
  }
}

/**
 * Cross-platform persistence module (`GameBridge.storage`).
 * Delegates platform-native persistence to `ctx.driver?.storage` (supporting WeChat, Douyin,
 * QQ, Kuaishou, Bilibili, Xiaohongshu, Alipay `{ key }` style, Baidu, SUD OpenPaaS, and
 * QuickGame hosts), preserves preinstalled Playgama/mock bridge storage, and falls back
 * safely to Web `localStorage` (quota-safe) or in-memory storage.
 */
import { GAME_SDK_ALL_GLOBAL_NAMES } from '../core/config.ts';
import type { SdkModule, SdkModuleContext, SdkResult } from '../core/types.ts';

export interface GameBridgeStorage {
  readonly provider: string;
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<SdkResult>;
  remove(key: string): Promise<SdkResult>;
  clear(): Promise<SdkResult>;
  getJson<T>(key: string, fallback: T): Promise<T>;
  setJson(key: string, value: unknown): Promise<SdkResult>;
}

export interface StorageModuleOptions {
  /** Key namespace prefix so `clear()` never wipes unrelated host keys. Defaults to `'og:'`. */
  namespace?: string;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object';
}

function findPreinstalledBridgeStorage(host: Record<string, unknown>): GameBridgeStorage | null {
  const isMockHost = host.__omGameAdsMockInstalled === true;
  const isPlaygamaHost = host.__omPlaygamaBridgeInstalled === true;
  for (const name of GAME_SDK_ALL_GLOBAL_NAMES) {
    const candidate = host[name];
    if (!isObject(candidate) || !isObject(candidate.storage)) continue;
    const pre = candidate.storage;
    if (
      typeof pre.get !== 'function'
      || typeof pre.set !== 'function'
      || typeof pre.remove !== 'function'
      || typeof pre.clear !== 'function'
    ) {
      continue;
    }
    const provider = typeof pre.provider === 'string' ? pre.provider : '';
    const isMockStorage = provider === 'mock' || isMockHost;
    const isPlaygamaStorage = provider === 'playgama' || isPlaygamaHost;
    if (!isMockStorage && !isPlaygamaStorage) continue;

    const getProvider = () => (typeof pre.provider === 'string' && pre.provider ? pre.provider : isPlaygamaHost ? 'playgama' : 'mock');
    const api: GameBridgeStorage = {
      get provider() {
        return getProvider();
      },
      get: (key: string) => Promise.resolve((pre.get as (k: string) => Promise<string | null>)(key)),
      set: (key: string, value: string) => Promise.resolve((pre.set as (k: string, v: string) => Promise<SdkResult>)(key, value)),
      remove: (key: string) => Promise.resolve((pre.remove as (k: string) => Promise<SdkResult>)(key)),
      clear: () => Promise.resolve((pre.clear as () => Promise<SdkResult>)()),
      getJson: <T>(key: string, fallback: T) => {
        if (typeof pre.getJson === 'function') {
          return Promise.resolve((pre.getJson as <V>(k: string, fb: V) => Promise<V>)(key, fallback));
        }
        return api.get(key).then((raw) => {
          if (raw === null) return fallback;
          try { return JSON.parse(raw) as T; } catch { return fallback; }
        });
      },
      setJson: (key: string, value: unknown) => {
        if (typeof pre.setJson === 'function') {
          return Promise.resolve((pre.setJson as (k: string, v: unknown) => Promise<SdkResult>)(key, value));
        }
        let serialized: string;
        try {
          serialized = JSON.stringify(value);
        } catch {
          return Promise.resolve({ ok: false, provider: getProvider(), code: 'SERIALIZE_FAILED' });
        }
        if (typeof serialized !== 'string') {
          return Promise.resolve({ ok: false, provider: getProvider(), code: 'SERIALIZE_FAILED' });
        }
        return api.set(key, serialized);
      },
    };
    return api;
  }
  return null;
}

export function createStorageModule(options: StorageModuleOptions = {}): SdkModule<'storage', GameBridgeStorage> {
  const prefix = (options.namespace ?? 'og:').trim() || 'og:';

  return {
    name: 'storage',
    version: '1.0.0',
    setup(ctx: SdkModuleContext) {
      if (options.namespace === undefined) {
        const preinstalled = findPreinstalledBridgeStorage(ctx.host);
        if (preinstalled) {
          return { api: preinstalled };
        }
      }
      const memory = new Map<string, string>();
      const host = ctx.host;
      const driverStorage = ctx.driver?.storage ?? null;

      let provider = driverStorage ? driverStorage.provider : 'memory';
      let webStorage: Storage | null = null;

      if (!driverStorage) {
        try {
          const rawLocalStorage = host.localStorage;
          if (isObject(rawLocalStorage)) {
            const candidate = rawLocalStorage as unknown as Storage;
            const probeKey = `${prefix}__probe__`;
            candidate.setItem(probeKey, '1');
            candidate.removeItem(probeKey);
            webStorage = candidate;
            provider = 'web';
          }
        } catch {
          webStorage = null;
        }
      }

      function cleanKey(raw: string): string | null {
        if (typeof raw !== 'string') return null;
        const trimmed = raw.trim();
        return trimmed ? trimmed : null;
      }

      const api: GameBridgeStorage = {
        get provider() {
          return provider;
        },

        async get(key: string): Promise<string | null> {
          const clean = cleanKey(key);
          if (!clean) return null;
          if (driverStorage) {
            try {
              const val = await driverStorage.get(`${prefix}${clean}`);
              if (typeof val === 'string' && val.length > 0) return val;
              if (val === '' && memory.has(clean)) return '';
              return null;
            } catch {
              return memory.get(clean) ?? null;
            }
          }
          if (webStorage) {
            try {
              return webStorage.getItem(`${prefix}${clean}`);
            } catch {
              return memory.get(clean) ?? null;
            }
          }
          return memory.get(clean) ?? null;
        },

        async set(key: string, value: string): Promise<SdkResult> {
          const clean = cleanKey(key);
          if (!clean || typeof value !== 'string') {
            return { ok: false, provider, code: 'INVALID_ARGUMENT' };
          }
          memory.set(clean, value);
          if (driverStorage) {
            try {
              const res = await driverStorage.set(`${prefix}${clean}`, value);
              if (res.ok) ctx.emit('storage', 'set', { key: clean, provider });
              return res;
            } catch (err) {
              return { ok: false, provider, code: 'STORAGE_WRITE_FAILED', message: err instanceof Error ? err.message : String(err) };
            }
          }
          if (webStorage) {
            try {
              webStorage.setItem(`${prefix}${clean}`, value);
              ctx.emit('storage', 'set', { key: clean, provider });
              return { ok: true, provider };
            } catch (err) {
              return { ok: false, provider, code: 'QUOTA_EXCEEDED', message: err instanceof Error ? err.message : String(err) };
            }
          }
          ctx.emit('storage', 'set', { key: clean, provider });
          return { ok: true, provider };
        },

        async remove(key: string): Promise<SdkResult> {
          const clean = cleanKey(key);
          if (!clean) return { ok: false, provider, code: 'INVALID_ARGUMENT' };
          memory.delete(clean);
          if (driverStorage) {
            try {
              return await driverStorage.remove(`${prefix}${clean}`);
            } catch (err) {
              return { ok: false, provider, code: 'STORAGE_WRITE_FAILED', message: err instanceof Error ? err.message : String(err) };
            }
          }
          if (webStorage) {
            try {
              webStorage.removeItem(`${prefix}${clean}`);
              return { ok: true, provider };
            } catch (err) {
              return { ok: false, provider, code: 'STORAGE_WRITE_FAILED', message: err instanceof Error ? err.message : String(err) };
            }
          }
          return { ok: true, provider };
        },

        async clear(): Promise<SdkResult> {
          if (driverStorage) {
            if (!driverStorage.listKeys) {
              return { ok: false, provider, code: 'STORAGE_CLEAR_UNSUPPORTED' };
            }
            try {
              const keys = await driverStorage.listKeys();
              for (const k of keys) {
                if (typeof k === 'string' && k.startsWith(prefix)) {
                  const res = await driverStorage.remove(k);
                  if (!res.ok) return res;
                }
              }
              memory.clear();
              return { ok: true, provider };
            } catch (err) {
              return { ok: false, provider, code: 'STORAGE_WRITE_FAILED', message: err instanceof Error ? err.message : String(err) };
            }
          }
          memory.clear();
          if (webStorage) {
            try {
              const toRemove: string[] = [];
              for (let i = 0; i < webStorage.length; i += 1) {
                const k = webStorage.key(i);
                if (k && k.startsWith(prefix)) toRemove.push(k);
              }
              for (const k of toRemove) webStorage.removeItem(k);
              return { ok: true, provider };
            } catch (err) {
              return { ok: false, provider, code: 'STORAGE_WRITE_FAILED', message: err instanceof Error ? err.message : String(err) };
            }
          }
          return { ok: true, provider };
        },

        async getJson<T>(key: string, fallback: T): Promise<T> {
          const raw = await api.get(key);
          if (raw === null) return fallback;
          try {
            return JSON.parse(raw) as T;
          } catch {
            return fallback;
          }
        },

        async setJson(key: string, value: unknown): Promise<SdkResult> {
          let serialized: string;
          try {
            serialized = JSON.stringify(value);
          } catch {
            return { ok: false, provider, code: 'SERIALIZE_FAILED' };
          }
          if (typeof serialized !== 'string') {
            return { ok: false, provider, code: 'SERIALIZE_FAILED' };
          }
          return api.set(key, serialized);
        },
      };

      return { api };
    },
  };
}

import { useSyncExternalStore } from 'react';
import { safeLocalStorage } from '../utils/safeStorage';

const STORAGE_KEY = 'opendesign.template-usage-increments.v1';

function hashTemplateKey(key: string): number {
  let hash = 2166136261;
  for (let i = 0; i < key.length; i += 1) {
    hash = Math.imul(hash ^ key.charCodeAt(i), 16777619) >>> 0;
  }
  return hash;
}

/** Cold-start preset counts for template cards, matching Community feed preset design. `?templates=real` disables seeds. */
function templateUsageSeedEnabled(search = typeof location === 'undefined' ? '' : location.search): boolean {
  try {
    return new URLSearchParams(search).get('templates') !== 'real';
  } catch {
    // fail-open: malformed query strings fall back to default preset counts.
    return true;
  }
}

/** Deterministic cold-start base count in [160, 1680]; derived from templateId only so every surface shows the same count. */
function templateSeedUsageCount(templateId: string): number {
  const normalizedId = templateId.trim() || 'template';
  const jitter = (hashTemplateKey(normalizedId) % 1000) / 1000;
  return Math.round(160 + 1520 * jitter);
}

const listeners = new Set<() => void>();
let cachedRaw: string | null | undefined;
let cachedIncrements: Record<string, number> = {};

function readIncrements(): Record<string, number> {
  const storage = safeLocalStorage();
  if (!storage) return cachedIncrements;
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (raw === cachedRaw) return cachedIncrements;
    cachedRaw = raw;
    if (!raw) {
      cachedIncrements = {};
      return cachedIncrements;
    }
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      cachedIncrements = {};
      return cachedIncrements;
    }
    const clean: Record<string, number> = {};
    for (const [id, count] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof count === 'number' && Number.isFinite(count) && count > 0) {
        clean[id] = Math.floor(count);
      }
    }
    cachedIncrements = clean;
    return cachedIncrements;
  } catch {
    // fail-open: corrupt or inaccessible localStorage falls back to in-memory counts.
    return cachedIncrements;
  }
}

function writeIncrements(next: Record<string, number>): void {
  cachedIncrements = next;
  try {
    const storage = safeLocalStorage();
    if (storage) {
      const serialized = JSON.stringify(next);
      storage.setItem(STORAGE_KEY, serialized);
      cachedRaw = serialized;
    }
  } catch {
    // fail-open: keep in-memory increments when localStorage is unavailable.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Total displayed usage count: deterministic cold-start seed (unless `?templates=real`) + real persisted increments. */
export function getTemplateUsageCount(
  templateId: string,
  options?: { search?: string },
): number {
  const seed = templateUsageSeedEnabled(options?.search)
    ? templateSeedUsageCount(templateId)
    : 0;
  const delta = readIncrements()[templateId] ?? 0;
  return seed + delta;
}

/** Records a real +1 template use/open/remix in localStorage and immediately updates all subscribed cards. */
export function recordTemplateUsage(templateId: string): number {
  const key = templateId.trim();
  if (!key) return 0;
  const current = readIncrements();
  const nextDelta = (current[key] ?? 0) + 1;
  writeIncrements({ ...current, [key]: nextDelta });
  return getTemplateUsageCount(key);
}

/** Reactive React hook returning the live displayed usage count for a template card. */
export function useTemplateUsageCount(templateId: string): number {
  const increments = useSyncExternalStore(subscribe, readIncrements, readIncrements);
  const seed = templateUsageSeedEnabled() ? templateSeedUsageCount(templateId) : 0;
  return seed + (increments[templateId] ?? 0);
}

export function formatTemplateUsageCount(value: number, locale: string): string {
  try {
    return new Intl.NumberFormat(locale).format(value);
  } catch {
    // fail-open: invalid locale strings fall back to plain decimal formatting.
    return String(value);
  }
}

/** Test hook: clear in-memory and persisted increments. */
export function resetTemplateUsageForTests(): void {
  cachedIncrements = {};
  cachedRaw = null;
  try {
    safeLocalStorage()?.removeItem(STORAGE_KEY);
  } catch {
    // fail-open: ignore restricted storage cleanup in tests.
  }
  for (const listener of listeners) listener();
}

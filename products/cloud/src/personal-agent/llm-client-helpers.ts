export const DEFAULT_CLOUD_LLM_MODEL = 'deepseek-v4.1-flash';
const DEFAULT_MODEL_CACHE_TTL_MS = 5 * 60 * 1_000;
const DEFAULT_MODEL_DISCOVERY_TIMEOUT_MS = 3_000;

const pilotDefaultModelCache = new Map<string, { model: string; expiresAt: number }>();

export function resetDefaultPilotModelCacheForTests(): void {
  pilotDefaultModelCache.clear();
}

function firstPilotBaseUrl(pilotUrls?: string): string | null {
  if (!pilotUrls) return null;
  const first = pilotUrls.split(',').map((entry) => entry.trim().replace(/\/+$/, ''))
    .find((entry) => /^https?:\/\//i.test(entry));
  return first ?? null;
}

export async function discoverDefaultPilotModel(
  pilotUrls: string | undefined,
  fetcher: typeof fetch = fetch,
  options?: { now?: () => number; timeoutMs?: number; ttlMs?: number },
): Promise<string> {
  const base = firstPilotBaseUrl(pilotUrls);
  if (!base) return DEFAULT_CLOUD_LLM_MODEL;
  const now = (options?.now ?? Date.now)();
  const cached = pilotDefaultModelCache.get(base);
  if (cached && cached.expiresAt > now) return cached.model;
  const controller = new AbortController();
  const timeoutMs = options?.timeoutMs ?? DEFAULT_MODEL_DISCOVERY_TIMEOUT_MS;
  const timer = setTimeout(() => controller.abort(new Error('Pilot model discovery timed out')), timeoutMs);
  timer.unref?.();
  try {
    const res = await fetcher(`${base}/v1/models`, { method: 'GET', headers: { Accept: 'application/json' }, signal: controller.signal });
    if (!res.ok) return DEFAULT_CLOUD_LLM_MODEL;
    const payload = (await res.json().catch(() => {
      // fail-open: malformed Pilot /v1/models JSON falls back to the cloud default model.
      return null;
    })) as { models?: unknown } | null;
    const models = Array.isArray(payload?.models) ? payload.models : [];
    const defaultEntry = models.find((item): item is { id?: unknown; default?: unknown } =>
      Boolean(item && typeof item === 'object' && (item as { default?: unknown }).default === true));
    const modelId = typeof defaultEntry?.id === 'string' && defaultEntry.id.trim() ? defaultEntry.id.trim() : DEFAULT_CLOUD_LLM_MODEL;
    pilotDefaultModelCache.set(base, { model: modelId, expiresAt: now + (options?.ttlMs ?? DEFAULT_MODEL_CACHE_TTL_MS) });
    return modelId;
  } catch {
    return DEFAULT_CLOUD_LLM_MODEL;
  } finally {
    clearTimeout(timer);
  }
}

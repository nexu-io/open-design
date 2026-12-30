import { validHostContext } from './host.ts';
import type { HostContext } from './host.ts';
export type Rule = 'project_id' | 'uuid' | 'code' | 'model_id' | 'studio_slug' | 'slug' | 'route_template' | 'text' | 'timestamp' | 'boolean' | 'integer' | readonly string[] | { readonly min: number; readonly max: number; readonly integer?: boolean };
export type Registry = Record<string, { fields: Record<string, Rule>; required: readonly string[] }>;
export type Fields = Record<string, string | number | boolean>;
type RuleValue<R> = R extends readonly string[] ? R[number] : R extends 'boolean' ? boolean : R extends 'integer' | { readonly min: number; readonly max: number } ? number : string;
export type EventFields<S extends Registry[string]> =
  { [K in S['required'][number]]: K extends keyof S['fields'] ? RuleValue<S['fields'][K]> : never } &
  { [K in Exclude<keyof S['fields'], S['required'][number]>]?: RuleValue<S['fields'][K]> };
export type Entry = 'mcp' | 'studio' | 'webmcp' | 'installer' | 'worker' | 'api';
export type PendingEvent = {
  event: string; event_id: string; occurred_at: string; entrypoint: Entry;
  device_timezone: string | null; utc_offset_minutes: number; properties: Fields;
  host_context?: HostContext;
};
export type Receipt = 'accepted' | 'retry' | 'drop';
export const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const code = /^[A-Za-z0-9_.-]{1,128}$/;
// A catalogue model id: 1–5 vendor/family path segments separated by `/`, at most 128 characters.
// Rejects leading/trailing/empty segments, `..`, whitespace, query strings and URL schemes (`:`).
export const modelId = /^(?=.{1,128}$)(?!.*\.\.)[A-Za-z0-9][A-Za-z0-9_.-]*(?:\/[A-Za-z0-9][A-Za-z0-9_.-]*){0,4}$/;
// A catalogue resource id: letters, digits and single hyphens between them, at most 64 characters.
// No dots, slashes, spaces or underscores, so a path, URL, file name or title cannot pass.
export const slug = /^(?=.{1,64}$)[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/;
// A redacted application route template (e.g. '/', '/editor/:id', '/studios/tv/*', '/projects/:id/canvas/:cid', 'other').
// Rejects queries, fragments, URL schemes, '..', whitespace, '@' and raw UUIDs.
export const routeTemplate = /^(?:other|\/(?:(?:[a-z0-9][a-z0-9_-]*|:[a-z0-9_]+|\*)(?:\/(?:[a-z0-9][a-z0-9_-]*|:[a-z0-9_]+|\*)){0,7})?)$/;
const embeddedUuid = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
// The only free-text rule: a settled search-box value, trimmed, 1–100 characters, no control characters.
// Register it on a field only when the product decision to collect that text is explicit.
export const text = (value: string) => value.length >= 1 && value.length <= 100 && value === value.trim() && !/[\u0000-\u001f\u007f]/.test(value);
export function validField(rule: Rule, value: unknown): value is string | number | boolean {
  if (Array.isArray(rule)) return typeof value === 'string' && rule.includes(value);
  if (typeof rule === 'object' && 'min' in rule) {
    return typeof value === 'number' && Number.isFinite(value) && (!rule.integer || Number.isSafeInteger(value)) && value >= rule.min && value <= rule.max;
  }
  if (rule === 'boolean') return typeof value === 'boolean';
  if (rule === 'integer') return Number.isSafeInteger(value) && Number(value) >= 0 && Number(value) <= 86_400_000;
  if (rule === 'text') return typeof value === 'string' && text(value);
  if (rule === 'timestamp') return typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) && Number.isFinite(Date.parse(value));
  if (rule === 'studio_slug') return typeof value === 'string' && (value === 'super_agent' || slug.test(value));
  if (rule === 'route_template') return typeof value === 'string' && value.length <= 120 && !embeddedUuid.test(value) && routeTemplate.test(value);
  if (rule === 'project_id') return typeof value === 'string' && (value === 'project' || uuid.test(value));
  return typeof value === 'string' && (rule === 'uuid' ? uuid : rule === 'slug' ? slug : rule === 'model_id' ? modelId : code).test(value);
}
export function deviceContext() {
  return { device_timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || null,
    utc_offset_minutes: -new Date().getTimezoneOffset() };
}
export function validProperties(registry: Registry, event: string, raw: unknown): raw is Fields {
  if (!Object.hasOwn(registry, event) || !raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const spec = registry[event], values = raw as Fields;
  if (spec.required.some(key => !Object.hasOwn(values, key))) return false;
  return Object.entries(values).every(([key, value]) => {
    if (!Object.hasOwn(spec.fields, key)) return false;
    return validField(spec.fields[key], value);
  });
}
const utf8Encoder = new TextEncoder();
export function validPending(registry: Registry, value: unknown): value is PendingEvent {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const e = value as PendingEvent;
  if (Object.keys(e).some(k => !['event','event_id','occurred_at','entrypoint','device_timezone','utc_offset_minutes','properties','host_context'].includes(k))) return false;
  if (e.host_context !== undefined && !validHostContext(e.host_context)) return false;
  if (typeof e.occurred_at !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(e.occurred_at)) return false;
  const time = Date.parse(e.occurred_at), age = Date.now() - time;
  if (!uuid.test(e.event_id) || !Number.isFinite(time) || age < -300_000 || age > 86_400_000) return false;
  if (!['mcp','studio','webmcp','installer','worker','api'].includes(e.entrypoint)) return false;
  if (!Number.isInteger(e.utc_offset_minutes) || Math.abs(e.utc_offset_minutes) > 840) return false;
  if (e.device_timezone !== null) {
    if (typeof e.device_timezone !== 'string' || e.device_timezone.length > 64) return false;
    try { new Intl.DateTimeFormat('en', { timeZone: e.device_timezone }); } catch { return false; }
  }
  return validProperties(registry, e.event, e.properties) && utf8Encoder.encode(JSON.stringify(e)).length <= 4096;
}

export function createTracker<const R extends Registry>(options: {
  registry: R; entrypoint: Entry; enabled: boolean;
  send: (events: readonly PendingEvent[], signal: AbortSignal) => Promise<Receipt>;
  maxQueue?: number; flushIntervalMs?: number; isEnabled?: () => boolean;
}) {
  let enabled = options.enabled, queue: PendingEvent[] = [], timer: ReturnType<typeof setTimeout> | undefined;
  let inFlight: Promise<Receipt | 'disabled' | 'empty'> | undefined, controller: AbortController | undefined;
  const seen = new Set<string>(), maxQueue = options.maxQueue ?? 64;
  let failures = 0, epoch = 0;
  function discard() {
    epoch += 1;
    queue = [];
    seen.clear();
    failures = 0;
    if (timer) clearTimeout(timer);
    timer = undefined;
    const activeController = controller;
    controller = undefined;
    inFlight = undefined;
    activeController?.abort();
  }
  function active() {
    let allowed = enabled;
    try { allowed = allowed && (options.isEnabled?.() ?? true); } catch { allowed = false; }
    if (!allowed) discard();
    return allowed;
  }
  function schedule() {
    if (!active() || timer || options.flushIntervalMs === 0) return;
    timer = setTimeout(() => { timer = undefined; void flush(); }, Math.min(60_000, (options.flushIntervalMs ?? 1000) * 2 ** failures));
    (timer as unknown as { unref?: () => void }).unref?.();
  }
  function ingest(raw: unknown) {
    if (!active()) return 'disabled';
    if (!validPending(options.registry, raw)) return 'invalid';
    if (seen.has(raw.event_id)) return 'duplicate';
    if (queue.length >= maxQueue) return 'full';
    queue.push(structuredClone(raw)); seen.add(raw.event_id);
    // shortcut: process-local queue and dedup; add durable storage only if crash recovery is required.
    if (seen.size > 2048) seen.delete(seen.values().next().value!);
    schedule(); return 'queued';
  }
  function track<E extends keyof R & string>(event: E, properties: EventFields<R[E]>, eventId: string = crypto.randomUUID(), entrypoint: Entry = options.entrypoint, host?: HostContext) {
    if (!active()) return 'disabled';
    try { return ingest({ event, properties, event_id: eventId, occurred_at: new Date().toISOString(),
      entrypoint, ...deviceContext(), ...(host ? { host_context: host } : {}) }); } catch { return 'invalid'; }
  }
  function setEnabled(next: boolean) {
    enabled = next;
    if (!next) discard();
  }
  function flush(): Promise<Receipt | 'disabled' | 'empty'> {
    if (!active()) return Promise.resolve('disabled');
    if (inFlight) return inFlight;
    if (!queue.length) return Promise.resolve('empty');
    if (timer) clearTimeout(timer); timer = undefined;
    queue = queue.filter(event => Date.now() - Date.parse(event.occurred_at) <= 86_400_000);
    if (!queue.length) return Promise.resolve('empty');
    const flushEpoch = epoch;
    const snapshot = queue.slice(0, 16), request = new AbortController(); controller = request;
    const run = (async () => {
      let receipt: Receipt;
      try { receipt = await options.send(snapshot, request.signal); } catch { receipt = request.signal.aborted ? 'drop' : 'retry'; }
      if (!active()) return 'disabled' as const;
      if (flushEpoch !== epoch) return 'drop' as const;
      failures = receipt === 'retry' ? Math.min(6, failures + 1) : 0;
      if (receipt !== 'retry') { const ids = new Set(snapshot.map(e => e.event_id)); queue = queue.filter(e => !ids.has(e.event_id)); }
      return receipt;
    })().finally(() => {
      if (inFlight === run) {
        inFlight = undefined;
        controller = undefined;
      }
      if (flushEpoch === epoch && queue.length) schedule();
    });
    inFlight = run;
    return run;
  }
  return { track, ingest, flush, setEnabled, reset: discard, enabled: active, pending: () => queue.length,
    close: () => { setEnabled(false); } };
}

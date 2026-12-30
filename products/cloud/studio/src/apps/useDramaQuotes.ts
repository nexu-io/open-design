import { useEffect, useMemo, useReducer, useState } from 'react';
import { OPENTV_API_PREFIX, OPENTV_WORKSPACE_HEADER } from '../../../packages/opentv-contracts';
import { apiPath } from '../../../shared/public-base';
import { useVisibilityPolling } from '../hooks/useVisibilityPolling';
import { browserRequest } from '../motion/diagnosticRequests';
import { runWithRequestTimeout } from '../motion/requestTimeout';
import { useDramaQuoteContext } from './dramaQuoteContext';

export type DramaQuoteSpec = {
  model: string;
  nodeType: 'image' | 'video';
  durationSec?: number;
  resolution?: string;
  aspectRatio?: string;
  generateAudio?: boolean;
  inputImages?: number;
  mode?: string;
};

type Specs = readonly (DramaQuoteSpec | undefined)[];
const MAX_BATCH = 100;
const MAX_AGE_MS = 60_000;
const EMPTY_CACHE_MS = 30_000;
const MIN_REFRESH_MS = 15_000;
// OpenTV's models-estimate route returns total credits divided by this unit.
const CREDITS_PER_USD = 10_000;

// Only these pricing fields go on the wire. Even structurally compatible objects
// with a script, a prompt or a reference URL can't send them to the estimator.
function keyOf({ model, nodeType, durationSec, resolution, aspectRatio, generateAudio, inputImages, mode }: DramaQuoteSpec) {
  return JSON.stringify({ model, nodeType, durationSec, resolution, aspectRatio, generateAudio, inputImages, mode });
}

type Quote = { costUsd: number; expiresAt: number };
function readQuote(row: Record<string, unknown>, now: number): Quote | undefined {
  const { batchCount, costUsd, credits, exact, waived, expiresAt, error } = row;
  if (error || row.range || batchCount !== 1 || typeof exact !== 'boolean' || typeof costUsd !== 'number' ||
      !Number.isFinite(costUsd) || costUsd < 0 || waived !== (costUsd === 0)) return;
  // AMR can return a paid point estimate with exact=false. Only a confirmed waiver is free.
  if (costUsd === 0 && (!exact || credits !== 0)) return;
  if (credits !== undefined && (typeof credits !== 'number' || !Number.isSafeInteger(credits) ||
      credits < 0 || credits / CREDITS_PER_USD !== costUsd)) return;
  const limit = now + MAX_AGE_MS;
  const until = expiresAt === undefined ? limit : typeof expiresAt === 'string' ? Date.parse(expiresAt) : NaN;
  if (until > now) return { costUsd, expiresAt: Math.min(limit, until) };
}

async function loadQuotes(workspaceId: string, keys: string[], signal: AbortSignal) {
  const quotes = new Map<string, Quote>();
  const deadline = Date.now() + 20_000;
  for (let start = 0; start < keys.length && !signal.aborted; start += MAX_BATCH) {
    const budget = deadline - Date.now();
    if (budget <= 0) break;
    const batch = keys.slice(start, start + MAX_BATCH);
    const items = batch.map((key, index) => ({ ...JSON.parse(key), id: String(start + index), batchCount: 1 }));
    try {
      const data = await runWithRequestTimeout(async requestSignal => {
        const response = await browserRequest(apiPath(`${OPENTV_API_PREFIX}/models/estimate-batch`), {
          method: 'POST', credentials: 'same-origin', redirect: 'error', signal: requestSignal,
          headers: { 'Content-Type': 'application/json', [OPENTV_WORKSPACE_HEADER]: workspaceId },
          body: JSON.stringify({ items }),
        });
        if (response.ok) return response.json();
      }, Math.min(budget, 12_000), signal);
      if (data?.error || !Array.isArray(data?.estimates)) continue;
      const byId = new Map<string, Quote | undefined>();
      for (const row of data.estimates) {
        if (typeof row?.id !== 'string') continue;
        byId.set(row.id, byId.has(row.id) ? undefined : readQuote(row, Date.now()));
      }
      items.forEach(({ id }, index) => {
        const quote = byId.get(id);
        if (quote) quotes.set(batch[index], quote);
      });
    } catch {
      // fail-open: Keep other batches usable. Unquoted items still invalidate their totals.
    }
  }
  const receivedAt = Date.now();
  let expiresAt = receivedAt + MAX_AGE_MS;
  for (const [key, quote] of quotes) {
    if (quote.expiresAt <= receivedAt) quotes.delete(key);
    else expiresAt = Math.min(expiresAt, quote.expiresAt);
  }
  // Throttle empty/error responses without pinning a transient outage to this selection.
  return { quotes, receivedAt, expiresAt: quotes.size ? expiresAt : receivedAt + EMPTY_CACHE_MS };
}

export function useDramaQuotes(specs: Specs) {
  const { workspaceId, scope } = useDramaQuoteContext();
  const keys = [...new Set(specs.flatMap(spec => spec ? [keyOf(spec)] : []))].sort();
  const fingerprint = keys.length ? JSON.stringify(keys) : '';
  const request = useMemo(
    () => workspaceId && fingerprint ? { workspaceId, scope, keys: JSON.parse(fingerprint) as string[] } : undefined,
    [workspaceId, scope, fingerprint],
  );
  const [result, setResult] = useState<Awaited<ReturnType<typeof loadQuotes>> & { request: typeof request }>();
  const active = request && result?.request === request ? result : undefined;
  const current = () => !request || Boolean(active && Date.now() < active.expiresAt);
  const loading = !current();

  // An expired price disappears even when the tab was hidden. Only a visible
  // consumer with a pending or expired request revalidates.
  const [, checkExpiry] = useReducer(n => n + 1, 0);
  useEffect(() => {
    if (!active) return;
    const timer = setTimeout(checkExpiry, Math.max(0, active.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [active]);
  useVisibilityPolling(async signal => {
    if (!request) return;
    const next = await loadQuotes(request.workspaceId, request.keys, signal);
    if (!signal.aborted) setResult({ ...next, request });
  }, {
    enabled: loading, immediate: false, resetKey: request,
    intervalMs: active ? Math.max(300, MIN_REFRESH_MS - (active.expiresAt - active.receivedAt)) : 300,
  });

  const price = (spec: DramaQuoteSpec | undefined) =>
    spec && current() ? active?.quotes.get(keyOf(spec))?.costUsd : undefined;
  const total = (entries: Specs) => {
    let sum = 0;
    for (const spec of entries) {
      const usd = price(spec);
      if (usd === undefined) return;
      sum += usd;
    }
    return Number.isFinite(sum) ? Number(sum.toFixed(8)) : undefined;
  };
  return { loading, current, price, total };
}

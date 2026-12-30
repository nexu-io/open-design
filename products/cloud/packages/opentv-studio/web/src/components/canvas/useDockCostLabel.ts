import { useEffect, useEffectEvent, useRef, useState } from 'react';
import {
  buildMediaEstimateRequest, draftImageCount, isVideoConditionedEstimate,
  MAX_ESTIMATE_INPUT_IMAGES, MAX_ESTIMATE_INPUT_VIDEO_SECONDS,
} from '@shared/media-estimate';
import { computeEstimatedCostUsd, isLiteModelId, quoteModelGenerationCostUsd } from '@shared/model-presets';
import { isLocalCodingAgentModel } from '@shared/local-agent-models';
import type { CanvasDocument, CanvasNode, ModelDescriptor } from '@shared/types';
import { api } from '@/api/client';
import { extractApiErrorCode } from '@/api/apiError';
import { ApiError } from '@/api/job-poll';
import { cloudDockLabel, dockPricingKey, formatUsdTwoDecimals, savedDockQuote } from '@/store/cloudQuotePlan';
import { cloudScope, isCloud } from '@/api/cloud';
import { tvMembership } from '@/i18n/tvMembership';
import { apiFetch } from '@/api/transport';
import { useAppStore } from '@/store/useAppStore';
import { canQuoteAudioModel } from './nodeModelAvailability';

// Match the saved quote's text precedence and graph order, independently of the
// generation prompt (which can combine local and upstream instructions).
export function draftAudioQuoteText(node: CanvasNode, canvas?: CanvasDocument): string {
  const trim = (value: unknown) => typeof value === 'string' ? value.trim() : '';
  const { dialogueText, prompt, text } = node.data;
  if ([dialogueText, prompt, text].some(trim) || !canvas) return trim(dialogueText ?? prompt ?? text);

  const sources = new Map(canvas.nodes.map(source => [source.id, source]));
  const parts: string[] = [];
  for (const edge of canvas.edges) {
    if (edge.target !== node.id) continue;
    const source = sources.get(edge.source);
    if (!source || !['text', 'script', 'director'].includes(source.type)) continue;
    const data = source.data;
    const direct = trim(data.outputText) || trim(data.prompt);
    if (direct) {
      parts.push(direct);
    } else if (Array.isArray(data.scriptShots)) {
      for (const shot of data.scriptShots) {
        const line = trim(shot?.dialogue);
        const fields = [trim(shot?.title), trim(shot?.visualPrompt) || trim(shot?.scene), line && `"${line}"`];
        const content = fields.filter(Boolean).join(': ');
        if (content) parts.push(content);
      }
    }
  }
  return trim(dialogueText ?? parts.join('\n'));
}

function buildCloudEstimatePayload(
  node: CanvasNode,
  model: ModelDescriptor | undefined,
  canvas?: CanvasDocument,
  ratio?: string,
  assets?: import('@shared/types').AssetRef[],
): Record<string, unknown> | undefined {
  if (!model) return undefined;
  if (!isCloud()) {
    const standard = buildMediaEstimateRequest(node, model, canvas, ratio, assets);
    return standard && { ...standard, nodeType: node.type };
  }
  if (node.type === 'image' || node.type === 'video') {
    // Saved quotes price explicit node fields. Do not invent additional billable inputs
    // from connections, but reject oversized drafts before sending an estimate.
    const { inputImages, inputVideoSeconds, resolution, aspectRatio, mode, generateAudio } = node.data;
    if (draftImageCount(node, canvas) > MAX_ESTIMATE_INPUT_IMAGES ||
        (typeof inputImages === 'number' && inputImages > MAX_ESTIMATE_INPUT_IMAGES) ||
        (typeof inputVideoSeconds === 'number' && inputVideoSeconds > MAX_ESTIMATE_INPUT_VIDEO_SECONDS)) return;
    return {
      model: node.data.model || model.id, nodeType: node.type, resolution, aspectRatio, mode,
      inputImages, ...(node.type === 'video' ? {
        durationSec: node.data.durationSec ?? node.data.duration, generateAudio, inputVideoSeconds,
      } : {}),
    };
  }
  if (node.type === 'audio') {
    const chars = Array.from(draftAudioQuoteText(node, canvas)).length;
    return {
      model: model.id,
      nodeType: 'audio',
      ...(node.data.mode ? { mode: node.data.mode } : {}),
      ...(node.data.durationSec ? { duration: node.data.durationSec } : {}),
      ...(chars > 0 ? { inputCharacters: chars } : {}),
    };
  }
  return undefined;
}

const previewLifetime = 30_000;
type Preview = { revision: string; until: number; quote: Promise<{ credits: string; usd?: number }> };
const previews = new WeakMap<NonNullable<ReturnType<typeof cloudScope>>, Map<string, Preview>>();

function useSavedDockTotal(canvas: CanvasDocument | undefined, node: CanvasNode) {
  const scope = cloudScope();
  const account = useAppStore(state => state.accountStatus?.accountScope ?? state.accountStatus?.userId);
  const pricing = canvas && dockPricingKey(canvas, node);
  const saved = canvas && savedDockQuote(canvas, node, pricing);
  const project = canvas?.projectId;
  const key = saved && scope && JSON.stringify([scope.generation, scope.id, account, project, saved.canvasId, node.id, pricing]);
  const [total, setTotal] = useState<{ key: string; credits: string; usd?: number }>();
  // Use the latest revision at request time, even if an unrelated save landed during debounce.
  const request = useEffectEvent(() => {
    if (!scope || !saved || !project || !key) return;
    const cache = previews.get(scope) ?? new Map<string, Preview>();
    previews.set(scope, cache);
    const now = Date.now();
    const existing = cache.get(key);
    if (existing && existing.until > now) return existing;
    for (const [id, entry] of cache) if (entry.until <= now) cache.delete(id);
    if (cache.size >= 32) cache.delete(cache.keys().next().value!);
    const quote = api.previewQuote(project, { ...saved, batchId: crypto.randomUUID() }, scope.controller.signal)
      .then(card => ({
        credits: card.baselineCost,
        ...(typeof card.baselineCostUsd === 'number' && Number.isFinite(card.baselineCostUsd)
          ? { usd: card.baselineCostUsd }
          : {}),
      }));
    const entry = { revision: saved.expectedRevision, until: now + previewLifetime, quote };
    cache.set(key, entry);
    void quote.catch(() => { if (cache.get(key) === entry) cache.delete(key); });
    return entry;
  });
  // A save and its 409 can arrive in either order. Only a failed preview waits for a
  // newer revision; successful prices and pending requests survive unrelated saves.
  const revision = saved?.expectedRevision;
  const pendingRetry = useRef<{ revision: string; run: () => void } | undefined>(undefined);
  const retryIfNewer = useEffectEvent(() => {
    const pending = pendingRetry.current;
    if (!pending || !revision || BigInt(revision) <= BigInt(pending.revision)) return;
    pendingRetry.current = undefined;
    pending.run();
  });
  useEffect(() => { retryIfNewer(); }, [revision]);
  useEffect(() => {
    setTotal(undefined);
    if (!key) return;
    const requestKey = key;
    let active = true;
    let expiresAt: number | undefined;
    let resume: (() => void) | undefined;
    let timer = window.setTimeout(refresh, 150);
    function expire() {
      expiresAt = undefined;
      setTotal(undefined);
      void refresh();
    }
    function onVisibility() {
      if (document.hidden) return;
      if (expiresAt !== undefined && expiresAt <= Date.now()) {
        // Background tabs may suspend the expiry timer.
        window.clearTimeout(timer);
        expire();
      } else {
        resume?.();
      }
    }
    document.addEventListener('visibilitychange', onVisibility);
    async function refresh(retried = false) {
      if (document.hidden) {
        resume = () => { void refresh(retried); };
        return;
      }
      resume = undefined;
      const entry = request();
      if (!entry) return;
      expiresAt = entry.until;
      timer = window.setTimeout(expire, entry.until - Date.now());
      try {
        const result = await entry.quote;
        if (active && entry.until > Date.now()) setTotal({ key: requestKey, ...result });
      } catch (error) {
        if (!active || entry.until <= Date.now()) return;
        window.clearTimeout(timer);
        expiresAt = undefined;
        if (!retried && error instanceof ApiError && error.status === 409 &&
            extractApiErrorCode(error.body) === 'REVISION_CONFLICT') {
          pendingRetry.current = { revision: entry.revision, run: () => { void refresh(true); } };
          retryIfNewer();
        }
      }
    }
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', onVisibility);
      pendingRetry.current = undefined;
      window.clearTimeout(timer);
    };
  }, [key]);
  return {
    saved: !!saved,
    credits: total?.key === key ? total?.credits : undefined,
    usd: total?.key === key ? total?.usd : undefined,
  };
}

function useMediaEstimate(
  node: CanvasNode,
  model: ModelDescriptor | undefined,
  canvas?: CanvasDocument,
) {
  const scope = useAppStore(
    (state) => state.accountStatus?.accountScope ?? state.accountStatus?.workspaceId ?? (isCloud() ? cloudScope()?.id : undefined),
  );
  const projectId = useAppStore(state => state.activeProjectId);
  const ratio = useAppStore(state => state.getActiveProject()?.aspectRatio);
  const assets = useAppStore(state => (projectId ? state.projectAssets[projectId] : undefined));
  const request = model && buildCloudEstimatePayload(node, model, canvas, ratio, assets);
  const body = request && JSON.stringify(request);
  const identity = isCloud() ? JSON.stringify([cloudScope()?.generation, projectId, canvas?.id, node.id]) : '';
  const [quote, setQuote] = useState<{
    scope: string; identity: string; body: string; costUsd: number; credits?: number; waived?: boolean; concurrency?: number; until?: number;
  }>();
  const [nonce, retry] = useState(0);
  // Keep a matching quote during refresh, but never past its actual expiry,
  // even when the next request hangs. Timer setup must stay outside state updaters.
  useEffect(() => {
    const until = quote?.until;
    if (!until) return;
    let timer: number;
    const expire = () => {
      const remaining = until - Date.now();
      if (remaining > 0) timer = window.setTimeout(expire, Math.min(remaining, 2_147_483_647));
      else setQuote(current => current?.until === until ? undefined : current);
    };
    expire();
    return () => window.clearTimeout(timer);
  }, [quote?.until]);
  useEffect(() => {
    setQuote(prev => prev?.scope === scope && prev?.identity === identity && prev?.body === body ? prev : undefined);
    if (!scope || !body) return;
    const controller = new AbortController();
    let expiry: number | undefined;
    const timer = window.setTimeout(async () => {
      try {
        const response = await apiFetch('/models/estimate', {
          method: 'POST', body, signal: controller.signal,
          headers: { 'Content-Type': 'application/json', 'X-OpenTV-Account-Scope': scope },
        });
        if (controller.signal.aborted) return;
        if (response.status !== 200) {
          setQuote(undefined);
          return;
        }
        const { costUsd, credits, waived, concurrency, expiresAt } = await response.json();
        if (controller.signal.aborted) return;
        const until = typeof expiresAt === 'string' ? Date.parse(expiresAt) : Number.NaN;
        const validConcurrency = concurrency === undefined
          ? undefined
          : Number.isSafeInteger(concurrency) && concurrency > 0 ? concurrency : null;
        const parsedCredits = typeof credits === 'number' && Number.isSafeInteger(credits) && credits >= 0 ? credits : undefined;
        if ((costUsd === 0 || waived === true) && validConcurrency !== null && (isCloud() || until > Date.now())) {
          const nextUntil = Number.isFinite(until) && until > Date.now() ? until : undefined;
          setQuote({
            scope, identity,
            body,
            costUsd: 0,
            credits: 0,
            waived: true,
            ...(validConcurrency ? { concurrency: validConcurrency } : {}),
            ...(nextUntil ? { until: nextUntil } : {}),
          });
          if (nextUntil) expiry = window.setTimeout(() => retry(n => n + 1), Math.min(nextUntil - Date.now(), 60000));
        } else if (Number.isFinite(costUsd) && costUsd > 0) {
          if (expiresAt !== undefined && !(until > Date.now())) {
            setQuote(undefined);
            return;
          }
          const nextUntil = Number.isFinite(until) ? until : undefined;
          setQuote({
            scope, identity,
            body,
            costUsd,
            ...(parsedCredits !== undefined ? { credits: parsedCredits } : {}),
            ...(nextUntil ? { until: nextUntil } : {}),
          });
          if (nextUntil) expiry = window.setTimeout(() => retry(n => n + 1), Math.min(nextUntil - Date.now(), 60000));
        } else {
          setQuote(undefined);
        }
      } catch {
        if (!controller.signal.aborted) setQuote(undefined);
      }
    }, 150);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(expiry);
      controller.abort();
    };
  }, [scope, identity, body, nonce]);
  return quote && quote.scope === scope && quote.identity === identity && quote.body === body && (!quote.until || quote.until > Date.now()) ? quote : undefined;
}

interface DockQuote {
  node: CanvasNode;
  canvas?: CanvasDocument;
  models: ModelDescriptor[];
  modelId?: string;
  model?: ModelDescriptor;
  promptLength: number;
  blocked: boolean;
  catalogReady: boolean;
  atlasHasApiKey: boolean;
}

export function useDockCostLabel({
  node, canvas, models, modelId, model, promptLength, blocked, catalogReady, atlasHasApiKey,
}: DockQuote) {
  const cloud = model?.providerKind === 'opendesign-account' || (!model && modelId?.startsWith('opendesign:')) || isCloud();
  const lite = isLiteModelId(modelId ?? '');
  const media = node.type === 'image' || node.type === 'video' || (isCloud() && node.type === 'audio');
  const eligible = media && cloud && !blocked && catalogReady && (!lite || isCloud()) && model;
  const total = useSavedDockTotal(isCloud() && eligible ? canvas : undefined, node);
  const online = useMediaEstimate(
    node,
    eligible && !total.saved ? model : undefined,
    canvas,
  );
  const text = tvMembership[useAppStore(s => s.locale)];
  if (blocked || node.type === 'editor') return '';
  if (isLocalCodingAgentModel(modelId, model?.providerId)) return '';
  const audio = node.type === 'audio';
  if (audio && !isCloud() && (!promptLength || !model || !canQuoteAudioModel(node.data, model, models))) return '';
  if (media && !isCloud() && !atlasHasApiKey && (!model || model.providerKind === 'atlascloud')) return '';
  if ((cloud && (!catalogReady || !model)) || (lite && !isCloud() && model && !isLiteModelId(model.id))) return '';
  const { durationSec, resolution, batchCount } = node.data;
  const count = Math.max(1, Math.min(4, Math.round(batchCount ?? 1)));
  if (isCloud() && media) return cloudDockLabel(total, online?.credits, count, text.estimate, online?.costUsd);
  if (online?.waived) {
    const prefix = count > 1 ? text.costEach : text.cost;
    return online.concurrency ? prefix + ' $0.00 · ' + text.concurrent(online.concurrency) : prefix + ' $0.00';
  }
  // Never fall back to catalog per-output-second rates when a cloud video-conditioned node has no live estimate.
  if (cloud && !lite && !online && isVideoConditionedEstimate(node, canvas)) return '';
  const unitCost = model
    ? online?.costUsd ?? quoteModelGenerationCostUsd(model, { durationSec, resolution, charCount: promptLength })
    : modelId && computeEstimatedCostUsd(modelId, { durationSec });
  const cost = unitCost ? unitCost * count : 0;
  if (cost) return `~${formatUsdTwoDecimals(cost)}`;
  return '';
}

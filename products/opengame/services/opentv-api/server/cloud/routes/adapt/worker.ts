import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { Queue, QueueEvents, Worker } from 'bullmq';
import type { Pool } from 'pg';
import { z } from 'zod';
import { standaloneApiPrefix } from '../../../../../../packages/opentv-shared/api-prefix.ts';
import type { WorkspaceActor } from '../../../../../../packages/opentv-shared/cloud-contracts.ts';
import { READER } from '../../../remake/episode-video.ts';
import { ADAPT_WORKER_INTERRUPTED, adaptErrorKey, tryHint } from '../../adapt-errors.ts';
import { sweepStaleJobs } from './stale.ts';
import { amr } from '../../auth/amr.ts';
import { redis } from '../../runtime.ts';
import { blobKey } from '../../storage/index.ts';
import { download } from '../../workers/media/fetch.ts';
import type { MediaJob, processMedia } from '../../workers/media/jobs.ts';
import { objects } from '../../workers/media/objects.ts';
import { mediaConfig, withSandbox } from '../../workers/media/runtime.ts';
import { stores } from '../assets/media.ts';
import { extractMessageContent, readCompletion } from './completion.ts';
import { timelineInstructions } from './analysis-clock.ts';
import { execute, failed, type Services, type Ticket } from './jobs.ts';
import { mediaRequest } from '../../pilot/media.ts';
import { videoOptions } from './shots.ts';
import type { DirectorRequest } from './direction/director.ts';
import { directDraft } from './direction/index.ts';
import { loadCreativeSopBundle } from './direction/creative-sop.ts';
import copy from './direction/scene-plan-copy.json' with { type: 'json' };

const suggestions = 'suggestions [{id,title,genreTag,hookPitch,characterShifts:string[],keptStructure,visualStyle,recommendedKind,recommendedVideoModel}]';
const shot = '{index:number,title,sceneId,characterIds:string[],durationSec:number,camera,visualPrompt,motionPrompt,dialogue}';
const instructions = {
  adapt_analyze: (timed: boolean) => 'Analyze the story or video contact sheet. Return a single flat JSON object at the top level (do not wrap inside an analysis key) with: ' +
    (timed ? 'Use compact JSON. Cover the complete source through the final beat. Use short, distinct phrases for each beat field, avoid repeating the summary in other fields. Keep precise times, actions, reactions, key lines and causal links. ' : '') +
    'logline, viralFormula {openingHook,coreConflict,turningPoint,pacingNote}, ' +
    'characters [{id,name,archetype,appearance,motivation,arc}], relationships [{from,to,label,tension}], ' +
    'beats [{index,' + (timed ? 'startSec:number,endSec:number,' : '') +
    'timeRange,durationSec,stage,summary,camera,emotion,visibleAction,keyLine,reaction}], ' + suggestions,
  adapt_regenerate_suggestions: 'Propose new adaptations respecting the exclusions. Return ' + suggestions,
  adapt_revise_shot: 'Revise just the requested shot in the script. Return ' + shot,
};

// Preserve an explicit legacy single-model deployment. The default separates
// the video reader from every text-only step, including the director review.
const fallbackVisionReader = 'gemini-3.8-flash';
function isReader(id: string) {
  return id === READER || id === 'google/' + READER;
}
function readVideo(env: NodeJS.ProcessEnv) {
  return env.OPENTV_ADAPT_VIDEO_INPUT === '1' || (env.OPENTV_ADAPT_VIDEO_INPUT === undefined &&
    (!env.OPENTV_ADAPT_MODEL?.trim() || isReader(env.OPENTV_ADAPT_MODEL.trim())));
}

class AdaptCallError extends Error {
  readonly status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
}

// Avoid logging raw storage errors or provider bodies. A reader can fail
// before a request is sent even if a valid clip exists in the manifest.
function fallbackReason(error: unknown) {
  if (error instanceof AdaptCallError) return error.status ? 'http_rejection' : 'invalid_response';
  switch (error instanceof Error ? error.message : '') {
    case 'Reader clip unavailable': return 'clip_read';
    case 'Invalid suggestions': return 'missing_suggestions';
    case 'Adapt output truncated': return 'truncated';
    case 'Invalid adaptation JSON output': return 'invalid_json';
    default: return 'reader_error';
  }
}

export function creativeRoute(env: NodeJS.ProcessEnv, kind: Ticket['kind'], hasSheet: boolean) {
  const configured = env.OPENTV_ADAPT_MODEL?.trim();
  const writer = env.OPENTV_ADAPT_TEXT_MODEL?.trim() || (!configured ? 'deepseek-v4.1-flash-1214' : '');
  if (writer && !(kind === 'adapt_analyze' && hasSheet)) return { model: writer, attachSheet: false };
  return { model: configured || READER, attachSheet: hasSheet };
}

// Keep the operator kill switch. A fresh deployment offers an opt-in,
// so existing clients do not incur extra calls when a lane has no overrides.
export function directorAvailable(env: NodeJS.ProcessEnv) {
  if (env.OPENTV_ADAPT_DIRECTOR !== undefined && env.OPENTV_ADAPT_DIRECTOR !== '1') return false;
  return !creativeRoute(env, 'adapt_draft_script', true).attachSheet;
}

function parseJsonCandidate(text: string): unknown {
  const trimmed = text.trim();
  const fenced = /```(?:json)?\s*\r?\n?([\s\S]*?)\r?\n?```/i.exec(trimmed);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    return JSON.parse(candidate);
  } catch (err) {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start && (start > 0 || end < candidate.length - 1)) {
      return JSON.parse(candidate.slice(start, end + 1));
    }
    throw err;
  }
}

export function parseCreativeResult(content: unknown) {
  const text = extractMessageContent(content);
  if (!text.trim()) throw new Error('Invalid adaptation JSON output');
  let value: unknown;
  try {
    const first: unknown = parseJsonCandidate(text);
    // Some structured-output providers return a JSON string containing the object.
    value = typeof first === 'string' ? JSON.parse(first) : first;
  } catch {
    throw new Error('Invalid adaptation JSON output');
  }
  const parsed = z.record(z.string(), z.unknown()).safeParse(value);
  if (!parsed.success) throw new Error('Invalid adaptation JSON output');
  return parsed.data;
}

const SUGGESTION_ALIAS_KEYS = ['adaptationSuggestions', 'adaptations', 'remakeSuggestions', 'directions', 'proposals'] as const;
const ENVELOPE_KEYS = ['analysis', 'result', 'data', 'output'] as const;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function normalizeAnalyzeResult(raw: Record<string, unknown>): Record<string, unknown> {
  let obj: Record<string, unknown> = raw;
  if (!Array.isArray(obj.suggestions)) {
    for (const key of ENVELOPE_KEYS) {
      const nested = obj[key];
      if (isPlainRecord(nested) && (Array.isArray(nested.suggestions) || typeof nested.logline === 'string' || Array.isArray(nested.beats))) {
        obj = nested;
        break;
      }
    }
  }
  if (!Array.isArray(obj.suggestions)) {
    for (const alias of SUGGESTION_ALIAS_KEYS) {
      if (Array.isArray(obj[alias])) {
        obj = { ...obj, suggestions: obj[alias] };
        break;
      }
    }
  }
  return obj;
}

function analyzeInputPayload(context: object): object {
  const c = context as { storyText?: unknown; analysis?: Record<string, unknown>; request?: unknown };
  if (!isPlainRecord(c) || !isPlainRecord(c.analysis)) return context;
  return {
    ...(c.storyText ? { storyText: c.storyText } : {}),
    sourceTitle: c.analysis.sourceTitle,
    sourceKind: c.analysis.sourceKind,
    aspectRatio: c.analysis.aspectRatio,
    request: c.request,
  };
}

export function requestTimeoutMs(link: boolean, videoInput: boolean) {
  if (!link) return 15_000;
  // A video can take minutes to transcribe. Keep its deadline below the five-minute header timeout.
  return videoInput ? 285_000 : 210_000;
}

// Only an explicit lack of tool support permits another paid request.
const unsupportedTools = z.object({
  error: z.union([
    z.enum(['unsupported_tools', 'tools_not_supported']),
    z.object({ code: z.enum(['unsupported_tools', 'tools_not_supported']) }),
    z.object({ code: z.literal('unsupported_parameter'), param: z.literal('tools') }),
  ]),
});

export function services(db: Pool, env: NodeJS.ProcessEnv, media: Services['media'], request = fetch): Services {
  const api = amr(env, request);
  const config = mediaConfig({ ...env, OPENTV_UPLOAD_MAX_BYTES: String(20 * 1024 ** 2) });
  function store() {
    const result = stores.get(db);
    if (!result) throw new Error('Missing application storage');
    return result;
  }
  async function call(actor: WorkspaceActor, ticket: Ticket, path: string, data?: object, videoInput = false, jobSignal?: AbortSignal) {
    const link = path.startsWith('/v1/');
    const base = new URL((link && env.AMR_LINK_INTERNAL_URL) || env.AMR_API_INTERNAL_URL!);
    if (!['https:', 'http:'].includes(base.protocol) || base.href !== base.origin + '/') throw new Error('Invalid AMR origin');
    const timeoutSignal = AbortSignal.timeout(requestTimeoutMs(link, videoInput));
    const signal = jobSignal ? AbortSignal.any([timeoutSignal, jobSignal]) : timeoutSignal;
    try {
      signal.throwIfAborted();
      const response = await request(new URL(path, base), {
        method: data ? 'POST' : 'GET', redirect: 'error', body: JSON.stringify(data),
        signal,
        headers: {
          'x-internal-token': env.AMR_INTERNAL_TOKEN!, 'x-workspace-team-id': actor.workspaceId,
          'x-workspace-member-id': actor.memberId, ...(!link && { 'x-workspace-role': actor.role }),
          'Idempotency-Key': ticket.jobId, 'Content-Type': 'application/json',
        },
      });
      if (!response.ok) {
        if (link && data && 'tools' in data && [400, 422].includes(response.status)) {
          const details = await response.json().catch(error => {
            if (!(error instanceof SyntaxError)) throw error;
          });
          if (unsupportedTools.safeParse(details).success) return undefined;
        } else {
          await response.body?.cancel();
        }
        if (link && response.status === 402) throw new Error('INSUFFICIENT_BALANCE');
        if (link && [408, 504, 524].includes(response.status)) throw new Error('MODEL_TIMEOUT');
        console.error('[opentv-adapt-call-failed]', {
          jobId: ticket.jobId,
          kind: ticket.kind,
          path,
          model: data && 'model' in data ? (data as { model?: unknown }).model : undefined,
          status: response.status,
        });
        throw new AdaptCallError('Adapt generation rejected', response.status);
      }
      if (link) {
        try {
          return await readCompletion(response);
        } catch (parseErr) {
          if (parseErr instanceof SyntaxError) throw new Error('Invalid adaptation JSON output');
          throw parseErr;
        }
      }
      return await response.json();
    } catch (error) {
      if (jobSignal?.aborted) throw new Error(ADAPT_WORKER_INTERRUPTED);
      if (link && (timeoutSignal.aborted || (error instanceof Error && error.name === 'TimeoutError'))) {
        throw new Error('MODEL_TIMEOUT');
      }
      throw error;
    }
  }
  return {
    media,
    async authorize({ workspaceId, sessionHash }) {
      const { rows: [session] } = await db.query(`SELECT auth_user_id,app_user_id FROM tv_auth_sessions
        WHERE workspace_id=$1 AND session_sha256=$2 AND revoked_at IS NULL AND expires_at>now()`, [workspaceId, sessionHash]);
      const live = session && await api.membership(session.auth_user_id, workspaceId);
      if (!live || live.appUserId !== session.app_user_id) throw new Error('Access revoked');
      return live;
    },
    async generate(ticket, actor, context, sheet, clips = [], clock, jobSignal) {
      jobSignal?.throwIfAborted();
      if (ticket.kind === 'adapt_cast_generate') throw new Error('Expected text job');
      const { model, attachSheet } = creativeRoute(env, ticket.kind, !!sheet);
      const video = ticket.kind === 'adapt_analyze' && readVideo(env) && clips.length > 0;
      const language = sheet && ticket.kind === 'adapt_analyze' && ticket.input.locale
        ? 'Write all user-facing analysis and suggestions in ' + ticket.input.locale + '. Keep JSON keys and model IDs unchanged.'
        : 'Use the source language.';
      const checkActive = async () => {
        jobSignal?.throwIfAborted();
        const active = await db.query(`SELECT 1 FROM tv_jobs j JOIN tv_auth_sessions s USING(workspace_id)
          WHERE j.workspace_id=$1 AND job_id=$2 AND j.status='running' AND s.session_sha256=$3
          AND s.revoked_at IS NULL AND s.expires_at>now()`, [ticket.workspaceId, ticket.jobId, ticket.sessionHash]);
        if (!active.rowCount) throw new Error('Job cancelled');
      };
      const readSheetImageUrl = async (sheetSha: string) => {
        if (env.S3_BUCKET) {
          try {
            return await withSandbox(config, async sandbox => {
              const file = await objects(store(), env.S3_BUCKET!).get(sandbox, actor.workspaceId, sheetSha, 'contact.jpg');
              return 'data:image/jpeg;base64,' + await readFile(file, 'base64');
            });
          } catch {
            // Fall through to signed URL when inline sandbox fetch is unavailable.
          }
        }
        return store().signGet(blobKey(actor.workspaceId, sheetSha));
      };
      const ask = async (
        phase: 'write' | 'frames' | 'frames-fallback' | 'repair' | 'review' | `chapter-${number}`,
        system: string,
        user: string,
        clip?: string,
        opts?: { useSheet?: boolean; streamOverride?: boolean; modelOverride?: string },
      ) => {
        jobSignal?.throwIfAborted();
        const effectiveModel = opts?.modelOverride ?? model;
        if (clock && !phase.startsWith('chapter-')) {
          const framesOnly = !!opts?.useSheet || !video;
          system += '\n' + timelineInstructions(clock.durationSec, framesOnly, clock.hasAudio);
          const timing = framesOnly ? { columns: clock.columns, frameTimes: clock.frameTimes }
            : clips.length > 1 ? { chapterWindows: clock.windows } : {};
          user = JSON.stringify({ durationSec: clock.durationSec, ...timing, evidence: JSON.parse(user) });
        }
        const content: object[] = [{ type: 'text', text: user }];
        if (phase !== 'write') await checkActive();
        if (clip) {
          const url = await withSandbox(config, async sandbox => {
            const file = await objects(store(), env.S3_BUCKET!).get(sandbox, actor.workspaceId, clip, 'reader.mp4');
            return 'data:video/mp4;base64,' + await readFile(file, 'base64');
          }).catch(() => { throw new Error('Reader clip unavailable'); });
          content.push({ type: 'image_url', image_url: { url } });
        } else if (opts?.useSheet && sheet) {
          content.push({ type: 'image_url', image_url: { url: await readSheetImageUrl(sheet) } });
        } else if (phase === 'write' && attachSheet && sheet && !video) {
          content.push({ type: 'image_url', image_url: { url: await readSheetImageUrl(sheet) } });
        }
        const useStream = opts?.streamOverride !== undefined
          ? opts.streamOverride
          : (isReader(effectiveModel) || effectiveModel === 'deepseek-v4.1-flash-1214');
        const key = phase === 'write' ? ticket : { ...ticket, jobId: ticket.jobId + '-' + phase };
        // The writer's budget includes reasoning. Keep enough space for all
        // timed turns in a long episode, without raising repair or review limits.
        const longDraft = phase === 'write' && ticket.kind === 'adapt_draft_script' &&
          typeof ticket.input.targetDurationSec === 'number' && ticket.input.targetDurationSec > 30;
        const maxTokens = effectiveModel === 'deepseek-v4.1-flash-1214' && (ticket.kind === 'adapt_draft_script' || ticket.kind === 'adapt_replan')
          ? (longDraft ? 32768 : 24576)
          : ticket.kind === 'adapt_analyze' && /gemini/i.test(effectiveModel)
            ? 16384
            : undefined;
        const result = await call(actor, key, '/v1/chat/completions', {
          ...(maxTokens !== undefined && { max_tokens: maxTokens }),
          // A long JSON response can exceed the gateway's idle timeout. The
          // worker still commits one validated result, never partial deltas.
          ...(useStream && { stream: true }),
          model: effectiveModel, response_format: { type: 'json_object' }, messages: [
            { role: 'system', content: 'Return JSON only. ' + language + ' Never include URLs. ' + system },
            { role: 'user', content },
          ],
        }, Boolean(clip), jobSignal);
        if (!result || typeof result !== 'object' || result.error != null || !Array.isArray(result.choices) || !result.choices[0]) {
          throw new AdaptCallError('Adapt generation rejected');
        }
        const finishReason = typeof result.choices[0]?.finish_reason === 'string'
          ? result.choices[0].finish_reason.trim().toLowerCase()
          : '';
        if (['length', 'max_tokens'].includes(finishReason)) throw new Error('Adapt output truncated');
        return parseCreativeResult(result.choices[0]?.message?.content);
      };
      if (ticket.kind === 'adapt_draft_script' || ticket.kind === 'adapt_replan') {
        const profiles = await mediaRequest(env, request)(actor, 'models');
        const director: DirectorRequest | undefined = ticket.input.directorPass === true && directorAvailable(env) && !attachSheet
          ? async (turn, body) => {
            await checkActive();
            const key = { ...ticket, jobId: ticket.jobId + '-director-' + turn };
            const result = await call(actor, key, '/v1/chat/completions', { model, ...body }, false, jobSignal);
            if (result === undefined) return;
            if (result?.error || !result?.choices?.[0]) throw new Error('Adapt generation rejected');
            return result.choices[0];
          } : undefined;
        return directDraft(context, ticket.input, videoOptions(profiles.models), model, ticket.kind === 'adapt_replan', ask, director);
      }
      const guides = loadCreativeSopBundle();
      const sop = ticket.kind === 'adapt_analyze' ? [guides.breakdownSop, copy.breakdown]
        : ticket.kind === 'adapt_regenerate_suggestions' ? [guides.breakdownSop, guides.screenwritingSop]
        : [guides.dialogueSop, guides.directorSop];
      const system = [...sop, 'Use one-based shot indices. recommendedKind is short-drama or comic-drama.',
        ticket.kind === 'adapt_analyze' ? instructions.adapt_analyze(!!clock) : instructions[ticket.kind]].join('\n');
      const analyzePayload = ticket.kind === 'adapt_analyze' ? analyzeInputPayload(context) : context;
      const validateResult = (raw: Record<string, unknown>) => {
        if (ticket.kind !== 'adapt_analyze') return raw;
        const normalized = normalizeAnalyzeResult(raw);
        if (!Array.isArray(normalized.suggestions)) throw new Error('Invalid suggestions');
        return normalized;
      };
      const chapters = [];
      let activeModel = model;
      let usedFramesFallback = false;
      let audioFallback: 'unavailable' | 'failed' | 'truncated' | undefined;
      let result: Record<string, unknown>;
      try {
        if (video && clips.length > 1) {
          for (const [i, clip] of clips.entries()) {
            const window = clock?.windows[i];
            chapters.push(await ask(`chapter-${i}`, guides.breakdownSop + '\n' + copy.breakdown +
              ' Return events [{startSec,endSec,summary,visibleAction,keyLine,reaction}]. Use clip-relative seconds.',
            JSON.stringify({ part: i + 1, total: clips.length, durationSec: window && window.end - window.start }), clip));
          }
        }
        const evidence = chapters.length ? { context: analyzePayload, chapters, overlapSeconds: 2 } : analyzePayload;
        const task = !video ? system : system.replace('story or video contact sheet', chapters.length
          ? 'ordered chapter notes, merging overlaps' : 'entire video with available audio through the ending');
        result = validateResult(await ask('write', task, JSON.stringify(evidence), video && !chapters.length ? clips[0] : undefined));
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        const status = err instanceof AdaptCallError ? err.status : undefined;
        const nonRecoverable = jobSignal?.aborted || msg === 'INSUFFICIENT_BALANCE' || msg === 'Job cancelled' || msg === 'MODEL_TIMEOUT';
        if (ticket.kind !== 'adapt_analyze' || !sheet || nonRecoverable) throw err;

        // Fallback chain for video/contact-sheet analysis (OPEND-8515):
        // 1) If inline video input failed and the reader model itself wasn't rejected with 403/404,
        //    retry on the same reader using the extracted JPEG contact sheet (`frames`, non-streaming).
        // 2) If that also fails (or the default reader model is unavailable on this gateway),
        //    fall back to the configured/default cloud vision model (`gemini-3.8-flash`) with `contact.jpg`.
        const fallbackModel = env.OPENTV_ADAPT_FALLBACK_MODEL?.trim() || fallbackVisionReader;
        const canRetrySameModelFrames = video && status !== 403 && status !== 404;
        const canTryFallbackModel = (Boolean(env.OPENTV_ADAPT_FALLBACK_MODEL?.trim()) || !env.OPENTV_ADAPT_MODEL?.trim())
          && fallbackModel !== model;

        if (!canRetrySameModelFrames && !canTryFallbackModel) throw err;

        usedFramesFallback = true;
        if (video) audioFallback = msg === 'Adapt output truncated' ? 'truncated' : 'failed';
        if (canRetrySameModelFrames) {
          console.warn('[opentv-adapt-video-fallback-frames]', { jobId: ticket.jobId, model, status, reason: fallbackReason(err) });
          try {
            result = validateResult(await ask('frames', system, JSON.stringify(analyzePayload), undefined, {
              useSheet: true,
              streamOverride: false,
            }));
          } catch (framesErr) {
            const fMsg = framesErr instanceof Error ? framesErr.message : '';
            const fNonRecoverable = jobSignal?.aborted || fMsg === 'INSUFFICIENT_BALANCE' || fMsg === 'Job cancelled' || fMsg === 'MODEL_TIMEOUT';
            if (!canTryFallbackModel || fNonRecoverable) throw framesErr;
            console.warn('[opentv-adapt-reader-model-fallback]', { jobId: ticket.jobId, from: model, to: fallbackModel,
              status: framesErr instanceof AdaptCallError ? framesErr.status : undefined, reason: fallbackReason(framesErr) });
            activeModel = fallbackModel;
            result = validateResult(await ask('frames-fallback', system, JSON.stringify(analyzePayload), undefined, {
              useSheet: true,
              streamOverride: false,
              modelOverride: fallbackModel,
            }));
          }
        } else {
          console.warn('[opentv-adapt-reader-model-fallback]', { jobId: ticket.jobId, from: model, to: fallbackModel, status, reason: fallbackReason(err) });
          activeModel = fallbackModel;
          result = validateResult(await ask('frames-fallback', system, JSON.stringify(analyzePayload), undefined, {
            useSheet: true,
            streamOverride: false,
            modelOverride: fallbackModel,
          }));
        }
      }
      return { ...result, modelUsed: activeModel, ...(ticket.kind === 'adapt_analyze' && sheet && {
        audioFallback: video ? audioFallback : 'unavailable',
        coverageMode: !usedFramesFallback && video ? chapters.length ? 'chapters' : 'video' : 'frames',
      }) };
    },
    async cast(ticket, actor, jobSignal) {
      const { description, imageModel, styleHint, aspectRatio } = ticket.input;
      const path = standaloneApiPrefix + '/v1/media/images/';
      const task = await call(actor, ticket, path + 'generations', {
        model: String(imageModel).replace(/^opendesign:/, ''), prompt: [description, styleHint].filter(Boolean).join('\n'),
        output: { aspect_ratio: aspectRatio ?? '3:4', resolution: '1K' },
      }, false, jobSignal);
      const id = z.string().min(1).parse(task.task_id);
      const deadline = Date.now() + 180000;
      while (Date.now() < deadline) {
        const status = await call(actor, ticket, path + 'tasks/' + encodeURIComponent(id), undefined, false, jobSignal);
        if (status.status === 'succeeded') {
          const url = z.url().parse(status.assets[0].url);
          return withSandbox(config, async sandbox => {
            const file = await download(sandbox, url, 'cast', false);
            return objects(store(), env.S3_BUCKET!).put(sandbox, actor.workspaceId, file, 'image/png');
          });
        }
        if (!['queued','pending','running','processing','submitted'].includes(status.status)) break;
        await delay(2000, undefined, { signal: jobSignal });
      }
      throw new Error('Image generation unavailable');
    },
  };
}

async function within(work: Promise<unknown>, ms: number) {
  if (!Number.isFinite(ms)) {
    await work;
    return true;
  }
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([work.then(() => true), new Promise<false>(resolve => {
      timer = setTimeout(() => resolve(false), ms);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

export function adaptProcessor(db: Pool, handlers: Services) {
  const active = new Map<string, { ticket: Ticket; abort: AbortController; done: Promise<void> }>();
  let interrupted = false;
  function fail(ticket: Ticket) {
    return failed(db, ticket, ADAPT_WORKER_INTERRUPTED, undefined, handlers.publishFailure);
  }
  function run(ticket: Ticket, attemptsStarted: number) {
    const abort = new AbortController();
    // Never re-submit a paid request after losing the worker lock.
    const done = interrupted || attemptsStarted > 1 ? fail(ticket) : execute(db, ticket, handlers, abort.signal);
    const entry = { ticket, abort, done };
    active.set(ticket.jobId, entry);
    return done.finally(() => {
      if (active.get(ticket.jobId) === entry) active.delete(ticket.jobId);
    });
  }
  async function drain(worker: Pick<Worker, 'close' | 'disconnect'>, ms = Infinity) {
    if (await within(worker.close(), ms)) return;
    interrupted = true;
    const entries = [...active.values()];
    for (const entry of entries) entry.abort.abort(new Error(ADAPT_WORKER_INTERRUPTED));
    let settled = true;
    try {
      let failureResults: PromiseSettledResult<void>[] | undefined;
      await within(
        Promise.allSettled(entries.map(async ({ ticket }) => {
          const record = handlers.recordFailure;
          if (record) await tryHint(() => record(adaptErrorKey(ticket.workspaceId, ticket.jobId), 'ADAPT_ANALYSIS_FAILED'));
          await fail(ticket);
        })).then(results => {
          failureResults = results;
        }),
        2_500,
      );
      settled = await within(Promise.allSettled(entries.map(entry => entry.done)), 500);
      if (failureResults) {
        for (const result of failureResults) if (result.status === 'rejected') throw result.reason;
      }
    } finally {
      // BullMQ can return the original close promise even when force=true.
      // Only wait for close(true) if active processors settled; otherwise disconnect immediately.
      if (!settled || !await within(worker.close(true), 500)) await worker.disconnect();
    }
  }
  return { run, drain, fail };
}

// The existing gen consumer accepts video orders only. Use a separate BullMQ
// consumer for Adapt, sharing the API pool and forwarding all FFmpeg to Lane C.
export function startQueue(db: Pool, env: NodeJS.ProcessEnv, request = fetch, prefix = 'bull', publishFailure?: Services['publishFailure']) {
  const connection = redis(env);
  const producer = { prefix, connection: { ...connection, maxRetriesPerRequest: 1 } };
  const name = 'tv-worker-gen-adapt';
  const queue = new Queue<Ticket>(name, producer);
  const media = new Queue<MediaJob, Awaited<ReturnType<typeof processMedia>>>('tv-worker-media', producer);
  const events = new QueueEvents(media.name, { connection, prefix });
  const handlers = services(db, env, async ({ ref, workspaceId, jobId, input }, signal) => {
    signal?.throwIfAborted();
    const sourceId = 'media-' + jobId;
    const task = await media.add('adapt_analyze', { kind: 'adapt_analyze', workspaceId, sourceId,
      startSec: typeof input.startSec === 'number' ? input.startSec : undefined,
      endSec: typeof input.endSec === 'number' ? input.endSec : undefined,
      readVideo: readVideo(env), blobSha256: ref?.sha, videoUrl: ref?.videoUrl }, { jobId, removeOnComplete: 100, removeOnFail: 100 });
    signal?.throwIfAborted();
    const result = await task.waitUntilFinished(events, 960000);
    if (result.workspaceId !== workspaceId || result.sourceId !== sourceId) throw new Error('Media scope mismatch');
    const info = result.metadata;
    return { ...result.outputs, source: { ...result.outputs.source,
      duration: info?.duration, hasAudio: info?.hasAudio, width: info?.width, height: info?.height } };
  }, request);
  handlers.publishFailure = publishFailure;
  handlers.recordFailure = async (key, code) => (await queue.getBackend().client).set(key, code, { EX: 3600 });
  const processor = adaptProcessor(db, handlers);
  const worker = new Worker<Ticket>(name, job => processor.run(job.data, job.attemptsStarted),
    { connection, prefix, concurrency: 4, lockDuration: 60_000, stalledInterval: 15_000 });
  const failures = new Set<Promise<void>>();
  worker.on('failed', job => {
    if (!job?.data) return;
    const pending = processor.fail(job.data).catch(() => console.error('Adapt failure reconciliation failed'));
    failures.add(pending);
    void pending.finally(() => failures.delete(pending));
  });
  const stopSweeping = new AbortController();
  let sweeping: Promise<void> | undefined;
  const sweeper = setInterval(() => {
    sweeping ??= sweepStaleJobs(db, { env, publish: publishFailure }, stopSweeping.signal)
      .catch(() => console.error('Adapt stale job sweep failed'))
      .finally(() => { sweeping = undefined; });
  }, 30_000);
  sweeper.unref();
  const unavailable = () => console.error('Adapt queue unavailable');
  queue.on('error', unavailable);
  media.on('error', unavailable);
  events.on('error', unavailable);
  worker.on('error', unavailable);
  async function close({ drainTimeoutMs }: { drainTimeoutMs?: number } = {}) {
    clearInterval(sweeper);
    stopSweeping.abort();
    try {
      await processor.drain(worker, drainTimeoutMs);
    } finally {
      await Promise.all([sweeping, ...failures]);
      const results = await Promise.allSettled([queue.close(), events.close(), media.close()]);
      for (const result of results) if (result.status === 'rejected') throw result.reason;
    }
  }
  return {
    close, worker,
    async enqueue(ticket: Ticket) {
      await queue.add(ticket.kind, ticket, { jobId: ticket.jobId, removeOnComplete: true, removeOnFail: true });
    },
  };
}

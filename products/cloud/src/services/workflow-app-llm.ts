import { directorReadings, directorSlots, withDirectorVoices } from './workflow-app-drama-casting.ts';
import { dramaPlannerVisuals } from './workflow-app-drama-visual.ts';
import { planDramaScript } from '../../shared/drama-ad-timeline.ts';
import { MAX_DRAMA_SPEED } from '../../shared/drama-ad-duration-fit.ts';
import { commercePlanner } from './workflow-app-drama-template.ts';
import { formatPilotFailureMessage, runStoryboardTurn } from './workflow-app-pilot-turn.ts';
import type {
  WorkflowAppDramaAdConfig,
  WorkflowAppDramaPlan,
  WorkflowAppPlanBeat,
  WorkflowAppPlanCharacter,
} from '../../shared/workflow-apps.ts';
import { amrPilotAuthFromConfig, type AmrPilotAuthClient, type AmrPilotGrant } from '../auth/amr-pilot-auth.ts';
import type { AuthContext } from '../contracts/auth.ts';
import type { AppConfig } from '../infra/config.ts';
import type { Logger } from '../infra/logger.ts';
import {
  detectDramaScriptLanguage,
  dialogueFromBeatLines,
  directorScene,
  estimateDramaSpeechSeconds,
  estimateNaturalShotDurationSec,
  loadDramaAdDirectorSkill,
  normalizeBeatLines,
} from './workflow-app-drama-director.ts';
import {
  DEFAULT_DRAMA_AD_CONFIG,
  buildSrtFromBeats,
  dramaPlanTiming,
  dramaPlannerTimingDirection,
  type WorkflowAppLlmPlanInput,
  type WorkflowAppLlmPort,
} from './workflow-app-runner-helpers.ts';

interface PilotListedModel {
  readonly provider: string;
  readonly id: string;
  readonly default?: boolean;
}

export { WorkflowAppLeaseLostError } from './workflow-app-pilot-turn.ts';

export interface PilotWorkflowAppLlmDeps {
  readonly config: Pick<AppConfig, 'PILOT_URLS'> & Parameters<typeof amrPilotAuthFromConfig>[0];
  readonly amrPilotAuth?: Pick<AmrPilotAuthClient, 'resolveIdentity' | 'issuePilotGrant' | 'revokePilotGrant'>;
  readonly fetchImpl?: typeof fetch;
  readonly logger?: Logger;
  readonly pollInitialMs?: number;
  readonly pollMaxMs?: number;
  readonly heartbeatIntervalMs?: number;
  readonly timeoutMs?: number;
}

const PREFERRED_TEXT_MODEL_PATTERNS: readonly RegExp[] = [
  /gemini.*flash/i,
  /claude.*sonnet/i,
  /gpt-5/i,
  /deepseek/i,
];

function parsePilotUrls(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(',')
    .map((entry) => entry.trim().replace(/\/+$/, ''))
    .filter((entry) => /^https?:\/\//i.test(entry));
}

export function selectPilotTextModel(
  models: readonly PilotListedModel[],
  preferredModelId?: string,
): PilotListedModel | null {
  const valid = models.filter((m) => Boolean(m?.provider && m?.id));
  if (valid.length === 0) return null;
  const target = preferredModelId?.trim().toLowerCase();
  if (target) {
    const exact = valid.find(
      (m) => m.id.toLowerCase() === target || `${m.provider}/${m.id}`.toLowerCase() === target,
    );
    if (exact) return exact;
    const suffix = valid.find((m) => m.id.toLowerCase().endsWith(`/${target}`));
    if (suffix) return suffix;
  }
  for (const pattern of PREFERRED_TEXT_MODEL_PATTERNS) {
    const matched = valid.find((m) => pattern.test(m.id));
    if (matched) return matched;
  }
  return valid.find((m) => m.default === true) ?? valid[0];
}

/**
 * Extracts a top-level JSON object from plain JSON, fenced ```json blocks, or text with leading/trailing prose.
 */
export function extractJsonObjectFromText(rawText: string): Record<string, unknown> | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  const tryParse = (candidate: string): Record<string, unknown> | null => {
    try {
      const parsed = JSON.parse(candidate) as unknown;
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    } catch {
      // fail-open: candidate slice is not valid JSON; try fenced or brace-delimited fallback.
      return null;
    }
  };

  const direct = tryParse(trimmed);
  if (direct) return direct;

  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  if (fenced?.[1]) {
    const fromFence = tryParse(fenced[1].trim());
    if (fromFence) return fromFence;
  }

  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return tryParse(trimmed.slice(firstBrace, lastBrace + 1));
  }
  return null;
}

function cleanString(value: unknown, maxLen: number): string {
  return typeof value === 'string' ? value.trim().slice(0, maxLen) : '';
}

export function normalizeParsedDramaPlan(
  parsed: Record<string, unknown>,
  input: {
    readonly title: string;
    readonly script?: string;
    readonly visualRequirements?: string;
    readonly visualReferenceCount?: number;
    readonly timingMode?: WorkflowAppDramaPlan['timingMode'];
    readonly targetDurationsSec?: readonly number[];
    readonly maxClipSec?: number;
    readonly config: WorkflowAppDramaAdConfig;
  },
  modelUsed?: string,
): WorkflowAppDramaPlan {
  const rawBeats = Array.isArray(parsed.beats) ? parsed.beats : [];
  if (rawBeats.length === 0) {
    throw new Error('LLM script planner returned no storyboard shots');
  }

  const lang = detectDramaScriptLanguage(
    [input.script ?? '', input.title, cleanString(parsed.continuityNote, 400)].join('\n'),
  );
  const clipCap = typeof input.maxClipSec === 'number' && Number.isFinite(input.maxClipSec)
    ? Math.max(4, Math.min(10, Math.floor(input.maxClipSec)))
    : 10;
  const maxShots = Math.max(1, Math.min(12, input.config.shotCount || 6));
  const preview = planDramaScript(input.script ?? '', maxShots, input.timingMode, input.maxClipSec, input.targetDurationsSec);
  // The director sees the full script. A speaker cue can be an alias, a
  // location or a shared line, and a voice can also appear in a silent shot.
  const rawCharacters = Array.isArray(parsed.characters) ? parsed.characters : [];
  const characters: WorkflowAppPlanCharacter[] = rawCharacters
    .filter(raw => raw && typeof raw === 'object' && raw.voiceOnly !== true)
    .map((raw) => {
      const item = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
      return {
        name: cleanString(item.name, 80),
        appearance: cleanString(item.appearance, 400),
        wardrobe: cleanString(item.wardrobe, 300),
      };
    })
    .filter((ch) => ch.name && (ch.appearance || ch.wardrobe))
    .filter((ch, i, all) => all.findIndex((item) => item.name === ch.name) === i);

  const names = characters.map(ch => ch.name);
  const voiceReadings = directorReadings(input.script ?? '', preview, rawBeats, names, lang === 'zh');
  const timeline = withDirectorVoices(preview, voiceReadings);
  const effectiveMaxShots = input.targetDurationsSec?.length ??
    (clipCap < 10 ? Math.min(12, Math.max(maxShots, timeline.shots.length)) : maxShots);
  const locked = timeline.shots.length > 0;
  const required = input.targetDurationsSec?.length ?? timeline.shots.length;
  if (required && rawBeats.length !== required) {
    throw new Error(`Storyboard must match all ${required} scheduled shots. Please retry planning.`);
  }
  const beats: WorkflowAppPlanBeat[] = rawBeats.slice(0, effectiveMaxShots).map((raw, idx) => {
    const item = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const scheduled = timeline.shots[idx];
    const cameraDirection = cleanString(item.camera, 800);
    const visualDirection = cleanString(item.visualPrompt, 2000);
    if ((scheduled || input.targetDurationsSec) && ((!cameraDirection && !visualDirection) || item.index !== idx + 1)) {
      throw new Error(`Missing or out-of-order storyboard direction at shot ${idx + 1}. Please retry planning.`);
    }
    const rawDur =
      typeof item.durationSec === 'number' && Number.isFinite(item.durationSec) && item.durationSec > 0
        ? Math.round(item.durationSec)
        : typeof item.duration === 'number' && Number.isFinite(item.duration) && item.duration > 0
          ? Math.round(item.duration)
          : input.config.shotDurationSec;
    const rawDialogue = cleanString(item.dialogue, 800);
    const target = input.targetDurationsSec?.[idx];
    const provisionalDur = target ?? Math.max(4, Math.min(clipCap, rawDur));
    const lines = scheduled?.lines ?? normalizeBeatLines(item.lines, provisionalDur, rawDialogue, names);
    if (target && !scheduled) {
      // A fixed runtime cannot be extended after the user has approved the
      // estimate. Reject a truncated or rushed free-form answer before media.
      const oversized = (typeof item.dialogue === 'string' && item.dialogue.trim().length > 800) ||
        (Array.isArray(item.lines) && (item.lines.length > 12 ||
          item.lines.some(line => typeof line?.text === 'string' && line.text.trim().length > 400)));
      const speech = estimateDramaSpeechSeconds(lines.length ? lines.map(line => line.text) : [rawDialogue]);
      if (oversized || speech > target * MAX_DRAMA_SPEED) {
        throw new Error('The dialogue cannot fit the target duration. Increase it or shorten the script.');
      }
    }
    const dialogue = scheduled ? dialogueFromBeatLines(lines) : rawDialogue || dialogueFromBeatLines(lines);
    const durationSec = scheduled?.durationSec ?? target ?? Math.min(
      clipCap,
      estimateNaturalShotDurationSec(
        { lines, dialogue, requestedDurationSec: provisionalDur },
        lang,
      ),
    );
    const camera = cameraDirection || `Shot ${idx + 1}`;
    const action = cleanString(item.action, 500) || dialogue || `Shot ${idx + 1}`;
    const visualPrompt =
      visualDirection ||
      (camera !== `Shot ${idx + 1}` ? camera : `${input.config.shotPromptPrefix}. ${action}`);
    return {
      index: idx + 1,
      durationSec,
      camera,
      action,
      dialogue,
      ...(scheduled || lines.length > 0 ? { lines } : {}),
      visualPrompt,
    };
  });

  const title = cleanString(parsed.title, 200) || input.title;
  const visualStyle = cleanString(parsed.visualStyle, 400) || `Cinematic ${input.config.aspectRatio} short drama`;
  const productProp = cleanString(parsed.productProp, 400) || undefined;
  const turnaroundPrompt =
    cleanString(parsed.turnaroundPrompt, 2400) || cleanString(parsed.cast, 2400) || undefined;
  if (characters.length === 0 && !turnaroundPrompt) {
    throw new Error('LLM script planner returned neither character descriptions nor a turnaround prompt');
  }
  let continuityNote = cleanString(parsed.continuityNote, 1200) || cleanString(parsed.continuity, 1200);
  if (!continuityNote && characters.length > 0) {
    const label = loadDramaAdDirectorSkill().meta[lang === 'zh' ? 'zh' : 'en'].castLabel;
    const cast = characters.map((c) => [c.name, c.appearance, c.wardrobe].filter(Boolean).join(' — '));
    continuityNote = `${label}: ${cast.join('; ')}`;
  }
  const lockedKeywords = Array.isArray(parsed.lockedKeywords)
    ? parsed.lockedKeywords
        .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        .map((item) => item.trim().slice(0, 60))
        .slice(0, 12)
    : [];
  const rawSrt = !locked && !input.targetDurationsSec && rawBeats.length <= maxShots &&
    typeof parsed.srt === 'string' ? parsed.srt.trim() : '';

  return {
    title,
    visualStyle,
    continuityNote: continuityNote || visualStyle,
    ...directorScene(parsed, input),
    ...(productProp ? { productProp } : {}),
    ...(turnaroundPrompt ? { turnaroundPrompt } : {}),
    ...(lockedKeywords.length > 0 ? { lockedKeywords } : {}),
    ...(modelUsed ? { modelUsed } : {}),
    ...dramaPlanTiming(timeline, input.maxClipSec),
    ...(voiceReadings && { voiceReadings }),
    characters,
    beats,
    srt: rawSrt || buildSrtFromBeats(beats, lockedKeywords),
  };
}

function buildDramaPlannerPrompts(input: WorkflowAppLlmPlanInput) {
  const maxShots = Math.max(1, Math.min(12, input.config.shotCount || 6));
  const skill = loadDramaAdDirectorSkill();
  const customPrompt = input.config.systemPrompt.trim();
  const scriptLang = detectDramaScriptLanguage(input.script || input.title);
  const targets = input.targetDurationsSec;
  const timeline = planDramaScript(input.script, maxShots, input.timingMode, input.maxClipSec, targets);
  const clipCap = typeof input.maxClipSec === 'number' && Number.isFinite(input.maxClipSec)
    ? Math.max(4, Math.min(10, Math.floor(input.maxClipSec)))
    : 10;
  const locked = timeline.shots.length > 0;
  const timingDirection = dramaPlannerTimingDirection(timeline);
  const instructions = [
    skill.directorSkill,
    ...(customPrompt && customPrompt !== DEFAULT_DRAMA_AD_CONFIG.systemPrompt.trim()
      ? [`Additional app instructions:\n${customPrompt}`] : []),
    timingDirection,
  ].join('\n\n');
  const langDirective =
    scriptLang === 'zh'
      ? 'Script language is Chinese. Write ALL JSON text fields (title, visualStyle, continuityNote, scenePrompt, turnaroundPrompt, characters, beats[].camera, beats[].action and beats[].visualPrompt) in natural cinematic Chinese, keeping every spoken line verbatim.'
      : scriptLang === 'en'
        ? 'Script language is English. Write ALL JSON text fields in natural cinematic English, keeping every spoken line verbatim.'
        : 'Write ALL JSON text fields in the exact same language as the original script, keeping every spoken line verbatim.';

  const text = [
    'Analyze the following script and return ONLY one valid JSON object matching the schema below (no markdown fences, no extra prose).',
    langDirective,
    'Use the entire original script to resolve the cast. Distinguish the speaker from locations, action, listeners and offscreen sounds. Apply production notes to the scene and wardrobe, never as dialogue.',
    ...(targets ? ['The user selected a fixed runtime. Use exactly the ordered shot durations in targetDurationsSec, overriding time hints in the script. Keep every spoken line verbatim. Let gestures overlap speech, keep intentional pauses, and avoid unrequested silent padding.'] : []),
    timingDirection,
    '',
    'Input metadata JSON:',
    JSON.stringify(
      {
        title: input.title,
        aspectRatio: input.config.aspectRatio,
        maxShots: targets?.length ?? Math.max(maxShots, timeline.shots.length),
        timingMode: timeline.timingMode,
        ...(locked ? {
          lockedTimeline: directorSlots(timeline),
          requiredBeatCount: timeline.shots.length,
          plannedTotalSec: timeline.shots.reduce((sum, shot) => sum + shot.durationSec, 0),
        } : targets ? { requiredBeatCount: targets.length }
          : { preferredDurationPerShotSec: `4-${clipCap} (adapt flexibly to dialogue length so no line is rushed or cut off)` }),
        ...(targets && { targetDurationsSec: targets }),
        ...(input.hasProductReference ? { hasProductReference: true } : {}),
        ...dramaPlannerVisuals(input),
        ...(input.hasSceneReference && { environment: 'A fixed location image accompanies the video shots. Preserve the set layout, entrances, light and spatial continuity across camera angles. Omit invented background changes.' }),
        ...(input.adaptationNote?.trim() ? { adaptationDirection: input.adaptationNote.trim() } : {}),
      },
      null,
      2,
    ),
    '',
    'Original Script:',
    input.script,
    '',
    ...(locked ? [
      'Return exactly one visual beat per lockedTimeline index in order. Use the scheduled durations and speaker changes. Local timestamps start again at 0 in each beat. Do not return dialogue, lines, subtitles or duration.',
    ] : []),
    'Required JSON schema:',
    JSON.stringify(
      {
        title: 'Short catchy title in the script language',
        visualStyle: 'Visual medium, art style and lighting from user artDirection, then the script',
        scenePrompt: 'Self-contained view of the empty primary location. Describe only its physical setting, layout, orientation, style and lighting.',
        sceneReferenceIndices: [],
        continuityNote:
          'Shared continuity bible reused verbatim on EVERY video shot (in the script language): map each character to Reference Image 1 (explicitly note multi-angle views are the same single character, not clones), leave static appearance and wardrobe to the approved sheet. Include only stable facts about axis and voice profiles. Describe the prevailing set and light only if there is no fixed location image. Keep product names, appearance, ownership and reveals out of this field. Describe them only in shots where they are visible. Use location sound without background music.',
        productProp: 'List ALL key physical items actually shown in any shot including the last shot, separated by semicolons. Give color and shape. For real goods include the package front and contents. For services never invent packaging. Use an empty string when none appear.',
        lockedKeywords: ['Exact brand names, promo phrases, or prices from the script'],
        characters: [
          {
            name: 'Short canonical name of a visible character, including silent participants. Omit purely offscreen voices.',
            appearance: 'Specific species/age/face/hair/fur/expression matching the script',
            wardrobe: 'Specific costume/outfit/shoes matching the script genre',
          },
        ],
        turnaroundPrompt:
          'One rich visual prompt (in the script language) for a single 3:2 character turnaround reference sheet in the requested medium on a simple background depicting EVERY main on-screen character in full-body front, strict 90-degree side, and back views grouped cleanly with identical outfit & shoes, with each productProp item separately displayed in a lower band without showing later reveals in poses. Use requested visual changes first, then script details. Strictly NO grid lines, NO borders, NO titles, NO character-name text labels, NO speech bubbles, NO watermarks.',
        beats: [
          {
            index: 1,
            ...(locked ? {} : { durationSec: targets?.[0] ?? 7 }),
            camera:
              'Timed action within this clip. Start within 0.5s, overlap movement with speech and cut on action without padding. Keep fixed appearance on the approved sheet. Use shot-reverse-shot eyelines, expressive close-up reactions, causal prop/product macro when relevant, and concrete Foley SFX cues. Do NOT repeat dialogue text verbatim here; never show the turnaround reference sheet or on-screen text.',
            action: 'Concise beat action summary',
            ...(locked ? {
              voices: [{ id: '1.1', speaker: 'Canonical speaker or group from the full script', delivery: 'on' }],
            } : {
              dialogue: 'Verbatim dialogue line(s) spoken during this shot (empty string if purely visual silent beat)',
              lines: [
                {
                  speaker: 'Short character name (or narrator/VO)',
                  offscreen: false,
                  text: 'Exact verbatim spoken line without altering words, brands, or prices',
                  startSec: 0.1,
                },
              ],
            }),
            visualPrompt:
              'Describe performance, expressions and lighting in the script language. Respect the camera timeline and fixed speaker order. Do not duplicate camera timings or write any dialogue or on-screen text.',
          },
        ],
      },
      null,
      2,
    ),
  ].join('\n');
  return { instructions, text };
}

async function resolveAmrIdentityForActor(
  amrPilotAuth: Pick<AmrPilotAuthClient, 'resolveIdentity'>,
  actor: AuthContext | undefined,
): Promise<{ actor: string; workspace: string }> {
  if (!actor) {
    throw new Error('Missing authenticated user context for user-billed LLM script planning');
  }
  if (actor.appUserId && actor.externalWorkspaceId) {
    return { actor: actor.appUserId, workspace: actor.externalWorkspaceId };
  }
  const authSubject = actor.authUserId ?? actor.userId;
  const resolved = await amrPilotAuth.resolveIdentity(authSubject);
  return {
    actor: resolved.actor,
    workspace: actor.externalWorkspaceId ?? resolved.workspace,
  };
}

/**
 * User-billed text LLM planner backed by the existing AMR Pilot HTTP API (`PILOT_URLS` +
 * `amrPilotAuth.issuePilotGrant`). Every script breakdown charges the submitting user's own
 * AMR workspace and fails loudly rather than silently substituting hardcoded fallback casts.
 */
export function createPilotWorkflowAppLlmPort(deps: PilotWorkflowAppLlmDeps): WorkflowAppLlmPort | undefined {
  const pilotUrls = parsePilotUrls(deps.config.PILOT_URLS);
  const amrPilotAuth = deps.amrPilotAuth ?? amrPilotAuthFromConfig(deps.config, deps.fetchImpl);
  if (pilotUrls.length === 0 || !amrPilotAuth) {
    return undefined;
  }

  const fetchImpl = deps.fetchImpl ?? fetch;
  async function cancelPilotTurn(baseUrl: string, sessionId: string, token: string, requestId: string): Promise<void> {
    await pilotJson(baseUrl, `/v1/sessions/${encodeURIComponent(sessionId)}/cancel`, token, {
      method: 'POST',
      body: { requestId: `${requestId}_c`.slice(0, 120) },
      timeoutMs: 5_000,
    }).catch((error) => {
      // fail-open: best-effort Pilot turn cancellation when run is cancelled, lease is lost, or planning times out.
      deps.logger?.warn('Failed to cancel in-flight workflow-app Pilot turn', {
        requestId,
        sessionId,
        error: error instanceof Error ? error.message : String(error),
      });
    });
  }

  async function pilotJson<T>(
    baseUrl: string,
    path: string,
    token: string,
    init?: { method?: 'GET' | 'POST'; body?: Record<string, unknown>; timeoutMs?: number },
  ): Promise<T> {
    const response = await fetchImpl(`${baseUrl}${path}`, {
      method: init?.method ?? (init?.body ? 'POST' : 'GET'),
      redirect: 'error',
      signal: AbortSignal.timeout(init?.timeoutMs ?? 20_000),
      headers: {
        authorization: `Bearer ${token}`,
        ...(init?.body ? { 'content-type': 'application/json' } : {}),
      },
      ...(init?.body ? { body: JSON.stringify(init.body) } : {}),
    });
    const parsed = (await response.json().catch(() => {
      // fail-open: non-JSON error responses fall back to the HTTP status error message below.
      return null;
    })) as Record<string, unknown> | null;
    if (!response.ok) {
      const errObj = parsed?.error && typeof parsed.error === 'object' ? (parsed.error as Record<string, unknown>) : null;
      const code = typeof errObj?.code === 'string' ? errObj.code : typeof parsed?.error === 'string' ? parsed.error : undefined;
      const rawMsg = typeof errObj?.message === 'string' ? errObj.message : `Pilot HTTP ${response.status}`;
      const err = new Error(formatPilotFailureMessage(response.status === 402 ? 'quota_exceeded' : code, rawMsg)) as Error & {
        status?: number;
        code?: string;
      };
      err.status = response.status;
      err.code = response.status === 402 ? 'quota_exceeded' : code;
      throw err;
    }
    if (!parsed && !init?.body) throw new Error('Invalid Pilot response');
    return (parsed ?? {}) as T;
  }

  return {
    commerceDirector: true,
    async planDramaAd(input) {
      const commerce = await commercePlanner(input);
      const { instructions, text } = commerce ?? buildDramaPlannerPrompts(input);
      const identity = await resolveAmrIdentityForActor(amrPilotAuth, input.actor);
      let grant: AmrPilotGrant | null = null;
      try {
        grant = await amrPilotAuth.issuePilotGrant(identity);
        const token = grant.token;

        let activeBaseUrl = pilotUrls[0];
        let modelList: { models?: PilotListedModel[] } | null = null;
        let lastErr: unknown;
        for (const candidateUrl of pilotUrls) {
          try {
            modelList = await pilotJson<{ models?: PilotListedModel[] }>(candidateUrl, '/v1/models', token);
            activeBaseUrl = candidateUrl;
            break;
          } catch (error) {
            lastErr = error;
            const status = (error as { status?: number })?.status;
            if (status !== undefined && status < 500) throw error;
          }
        }
        if (!modelList) throw lastErr instanceof Error ? lastErr : new Error('Pilot model discovery unavailable');

        const models = modelList.models ?? [];
        const preferred = commerce && models.some(m => m.id?.split('/').at(-1) === commerce.model)
          ? commerce.model : input.config.llmModel;
        const selectedModel = selectPilotTextModel(models, preferred);
        if (!selectedModel) {
          throw new Error('No entitled text LLM model is available in this workspace for script planning');
        }

        const sessionReqId = `${input.requestId}_s`.slice(0, 120);
        const turnReqId = `${input.requestId}_t`.slice(0, 120);
        const created = await pilotJson<{ sessionId?: string }>(activeBaseUrl, '/v1/sessions', token, {
          method: 'POST',
          body: {
            modelProvider: selectedModel.provider,
            modelId: selectedModel.id,
            instructions,
            requestId: sessionReqId,
          },
        });
        const sessionId = created.sessionId;
        if (!sessionId) {
          throw new Error('Pilot did not return a sessionId for script planning');
        }

        const path = `/v1/sessions/${encodeURIComponent(sessionId)}`;
        const rawText = await runStoryboardTurn({
          requestId: turnReqId,
          onHeartbeat: input.onHeartbeat,
          pollInitialMs: deps.pollInitialMs,
          pollMaxMs: deps.pollMaxMs,
          heartbeatIntervalMs: deps.heartbeatIntervalMs,
          timeoutMs: deps.timeoutMs,
          logger: deps.logger,
          submit: timeoutMs => pilotJson(activeBaseUrl, `${path}/inputs`, token, {
            method: 'POST',
            body: { text, requestId: turnReqId, mediaPolicy: { version: 1, mode: 'forbid' } },
            timeoutMs,
          }),
          status: timeoutMs => pilotJson(
            activeBaseUrl, `${path}/inputs?${new URLSearchParams({ requestId: turnReqId })}`, token, { timeoutMs },
          ),
          history: timeoutMs => pilotJson(activeBaseUrl, `${path}/history?limit=50`, token, { timeoutMs }),
          cancel: () => cancelPilotTurn(activeBaseUrl, sessionId, token, input.requestId),
        });
        const parsedJson = extractJsonObjectFromText(rawText);
        if (!parsedJson) {
          deps.logger?.warn('Pilot LLM returned non-JSON storyboard response', {
            requestId: input.requestId,
            model: `${selectedModel.provider}/${selectedModel.id}`,
            length: rawText.length,
          });
          throw new Error('LLM script planner returned invalid JSON storyboard output');
        }

        if (commerce) return await commerce.complete(parsedJson, selectedModel.provider + '/' + selectedModel.id);
        return normalizeParsedDramaPlan(
          parsedJson,
          input,
          `${selectedModel.provider}/${selectedModel.id}`,
        );
      } finally {
        if (grant) {
          await amrPilotAuth.revokePilotGrant(grant).catch((error) => {
            // fail-open: grant is short-lived and revoking is best-effort cleanup after turn completion.
            deps.logger?.warn('Failed to revoke temporary workflow-app Pilot grant', {
              requestId: input.requestId,
              error: error instanceof Error ? error.message : String(error),
            });
          });
        }
      }
    },
  };
}

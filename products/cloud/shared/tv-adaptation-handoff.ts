/** Transport only structured TV selections through the existing per-turn handoff.
 * Cloud Pilot intentionally ignores arbitrary client-authored hidden instructions. */
type Source = { analysisId?: string; runId?: string; blobSha256?: string; list?: boolean };
const validRatio = (ratio: unknown): ratio is '9:16' | '16:9' | '1:1' =>
  ratio === '9:16' || ratio === '16:9' || ratio === '1:1';

type Selection =
  | { subAction: 'analyze'; blobSha256?: string; aspectRatio?: '9:16' | '16:9' | '1:1' }
  | { subAction: 'list' }
  | { subAction: 'get'; analysisId: string; runId?: string }
  | { subAction: 'draft_script'; analysisId: string; runId: string; suggestionId: string }
  | { subAction: 'build_workflow'; analysisId: string; runId: string; expectedDraftRevision?: number };

const PREFIX = 'tv:adapt_drama:v1 ';

export function tvAdaptationSelection(selection: Selection): string {
  return PREFIX + JSON.stringify(selection);
}

export function tvAdaptationHandoff(source?: Source, aspectRatio?: string): string {
  const ratio = validRatio(aspectRatio) ? { aspectRatio } : {};
  if (source?.blobSha256) return tvAdaptationSelection({ subAction: 'analyze', blobSha256: source.blobSha256, ...ratio });
  if (source?.analysisId) return tvAdaptationSelection({ subAction: 'get', analysisId: source.analysisId, runId: source.runId });
  return tvAdaptationSelection(source?.list ? { subAction: 'list' } : { subAction: 'analyze', ...ratio });
}

const id = (v: unknown): v is string => typeof v === 'string' && /^[\w-]{1,128}$/.test(v);

export function tvAdaptationJobPhase(kind: unknown) {
  if (kind === 'adapt_draft_script' || kind === 'adapt_replan') return 'draft';
  if (kind === 'adapt_analyze' || kind === 'adapt_regenerate_suggestions') return 'analysis';
}

// Only hand off jobs the card can track using its authenticated read endpoints.
export function pendingTvAdaptation(data: Record<string, unknown>) {
  const { jobId, analysisId, runId, kind, status } = data;
  if ((status === 'queued' || status === 'running') && tvAdaptationJobPhase(kind) &&
      id(jobId) && id(analysisId) && id(runId)) return { jobId, analysisId, runId };
}

export const TV_BACKGROUND_GUIDANCE = 'When background=true, end this turn immediately with one short acknowledgement that the result will appear in chat. Do not poll, resubmit, use more tools, ask for choices or claim completion. The card tracks the job automatically.';

export function parseTvAdaptationSelection(value?: string): Selection | undefined {
  if (!value?.startsWith(PREFIX) || value.length > 1024) return;
  try {
    const { subAction, analysisId, runId, suggestionId, expectedDraftRevision, blobSha256, aspectRatio } = JSON.parse(value.slice(PREFIX.length));
    if (subAction === 'list') return { subAction };
    if (subAction === 'analyze') {
      const ratio = validRatio(aspectRatio) ? { aspectRatio } : {};
      if (blobSha256 === undefined) return { subAction, ...ratio };
      if (typeof blobSha256 === 'string' && /^[a-f0-9]{64}$/.test(blobSha256)) return { subAction, blobSha256, ...ratio };
      return;
    }
    if (!id(analysisId)) return;
    if (subAction === 'get' && (runId === undefined || id(runId))) return { subAction, analysisId, runId };
    if (!id(runId)) return;
    if (subAction === 'draft_script' && id(suggestionId)) return { subAction, analysisId, runId, suggestionId };
    if (subAction === 'build_workflow' && (expectedDraftRevision === undefined ||
        (Number.isSafeInteger(expectedDraftRevision) && expectedDraftRevision > 0))) {
      return { subAction, analysisId, runId, expectedDraftRevision };
    }
  } catch {
    return;
  }
}

export function tvAdaptationGuidance(value?: string): string | undefined {
  const params = parseTvAdaptationSelection(value);
  if (!params) return;
  const task = {
    analyze: 'Use exactly one source. Prefer the supplied blobSha256, otherwise pass an attached video as uploadId or a written story as storyText. If given only a URL, ask for a local video upload and stop. Never fetch it or pass it as storyText. Omit targetDurationSec unless the user asked for an output length. The inline card following your reply shows relationships, beats and saved directions. In at most three sentences, describe the central conflict and key relationship, then invite a choice. Do not repeat the timeline or refer to a sidebar. Never list alternatives, renumber the suggestions or select a default.',
    list: 'Show saved adaptations in this workspace and let the user select one. Do not start analysis.',
    get: 'Resume this version. Present an existing TV canvas if available, otherwise show the current breakdown or script.',
    draft_script: 'Use targetDurationSec for a requested episode duration. Show only the saved shots and savedDurationSec for review. Stop before building the canvas or producing media.',
    build_workflow: 'Use the reviewed revision. If stale show the current draft for review. The saved canvas appears in chat automatically. Do not print internal IDs or paths. Get one episode quote via stage_produce using the returned projectId and canvasId at the top level with params={"dryRun":true}. Do not request additional per-shot quotes. Do not execute production.',
  }[params.subAction];
  return [
    'Use opendesign_studio_action with studio=tv, action=adapt_drama and params=' + JSON.stringify(params) + '.',
    task,
    TV_BACKGROUND_GUIDANCE,
  ].join(' ');
}

// Gateway previews cut off inside the first large object. Parse the ordered scalar
// envelope only, so a nested model-generated field cannot impersonate a tool result.
export function parseTvAdaptationPreview(raw: string): Record<string, unknown> | undefined {
  const record = (value: unknown) => value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;
  if (!raw.includes('"adapt_drama"')) return;
  try {
    if (raw.endsWith('…')) {
      // Pilot can truncate a large tool result before the gateway clips the
      // preview. Accept its exact preamble only, never scan for nested JSON.
      raw = raw.replace(/^Warning: truncated output \(original token count: \d+\)\r?\nTotal output lines: \d+\r?\n\r?\n(?=\{)/, '');
      const boundary = raw.search(/,\s*"\w+"\s*:\s*[\[{]/);
      if (boundary < 0) return;
      return record(JSON.parse(raw.slice(0, boundary) + '}'));
    }
    return record(JSON.parse(raw));
  } catch {
    return;
  }
}

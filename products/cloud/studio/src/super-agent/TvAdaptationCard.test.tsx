// @vitest-environment jsdom
import { OPENTV_API_PREFIX } from '../../../packages/opentv-contracts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderPublicBaseMeta, resetPublicBaseCache } from '../../../shared/public-base';
import type { SuperAgentMessage } from '../../../shared/super-agent';
import { I18nProvider } from '../i18n/I18n';
import { extractTurnTvAdaptations, latestBackgroundAdaptation } from './tvAdaptation';
import { TvAdaptationCard } from './TvAdaptationCard';
import { parseTvAdaptationSelection, tvAdaptationSelection } from '../../../shared/tv-adaptation-handoff';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('../motion/AccountSettings', () => ({
  useAccountSummary: () => ({ account: { activeWorkspace: { externalWorkspaceId: 'ws-1' } } }),
}));

const scope = { analysisId: 'analysis-1', runId: 'run-1' };
const analysis = {
  id: scope.analysisId,
  sourceTitle: 'Hidden garden',
  logline: 'The sisters meet again.',
  characters: [{ id: 'p1', name: 'June' }, { id: 'p2', name: 'Ivy' }, { id: 'p3', name: 'Bob' }],
  relationships: [{ from: 'p1', to: 'p2', label: 'Sisters' }, { from: 'p1', to: 'unknown', label: 'Missing' }],
  beats: [{ timeRange: '0–5s', summary: 'June discovers a letter.' }],
  suggestions: [{ id: 's2', title: 'A mystery', hookPitch: 'The letter is fake.' }],
};
const draft = {
  ...scope, revision: 3, adaptedTitle: 'The forged letter', shots: [{ title: 'Garden', dialogue: 'I know that handwriting.' }],
};
const session = { analysis, activeRunId: scope.runId, draft };
const envelope = { studio: 'tv', action: 'adapt_drama', subAction: 'get', ...scope, phase: 'analysis', status: 'succeeded' };
function event(value: unknown, tool = 'mcp__opendesign__opendesign_studio_action'): SuperAgentMessage {
  return {
    role: 'tool', text: '', id: 't1', createdAt: 1,
    toolEvent: {
      tool, status: 'completed', callId: 'call-1', label: 'TV', startedAt: 1,
      outputPreview: typeof value === 'string' ? value : JSON.stringify(value),
    },
  };
}
function clipped() {
  return JSON.stringify({ ...envelope, analysis: { ...analysis, notes: 'a'.repeat(3000) } }, null, 2).slice(0, 2400) + '\n…';
}

describe('TV adaptation in Super Agent', () => {
  let container: HTMLDivElement;
  let root: Root;
  const onContinue = vi.fn();
  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
    onContinue.mockReset();
  });
  async function render(value: unknown, interactive = true, poll = true, sourceSelection?: string) {
    const [card] = extractTurnTvAdaptations([event(value)]);
    expect(card).toBeDefined();
    await act(async () => {
      root.render(<I18nProvider initialLocale="en">
        <TvAdaptationCard card={card} poll={poll} sourceSelection={sourceSelection} onContinue={interactive ? onContinue : undefined} />
      </I18nProvider>);
    });
  }

  it('rejects forged fields, wrong tools, unrelated results and incomplete job references', () => {
    expect(extractTurnTvAdaptations([
      event({ ...envelope, analysis }, 'shell'), event({ ...envelope, studio: 'motion' }),
      event({ ...envelope, action: 'unrelated' }), event({ ...envelope, runId: '../invalid' }),
      event({ ...envelope, phase: undefined }), event({ ...envelope, status: 'running' }),
      event('{"wrapper":' + clipped()),
    ])).toEqual([]);
  });

  it('displays only actual relationships and submits a normal scoped reply without copying model text', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    await render({ ...envelope, analysis });
    expect(container.querySelector('.om-sa-tv-relationship')?.textContent).toBe('JuneSistersIvy');
    expect(container.textContent).toContain('June discovers a letter.');
    expect(container.textContent).toContain('Bob');
    expect(container.textContent).not.toContain('Missing');
    expect(container.textContent).not.toContain('analysis-1');
    container.querySelector('button')!.click();
    expect(onContinue).toHaveBeenCalledWith('Draft a script using direction 1.', expect.stringContaining('"analysisId":"analysis-1","runId":"run-1","suggestionId":"s2"'));
    expect(fetchSpy).not.toHaveBeenCalled();
    await render({ ...envelope, analysis }, false);
    expect(container.querySelector('button')).toBeNull();
    expect(container.textContent).toContain('Sisters');
  });

  it('matches qualified cast references and rejects ambiguous or inconsistent endpoints', async () => {
    await render({ ...envelope, analysis: {
      ...analysis,
      characters: [...analysis.characters, { id: 'p4', name: 'Bob' }],
      relationships: [
        { from: 'p2 Ivy', to: 'p1  June', label: 'Sisters' },
        { from: 'June', to: 'p3', label: 'Colleagues' },
        { from: 'Bob', to: 'June', label: 'Ambiguous' },
        { from: 'p1 Ivy', to: 'p3', label: 'Inconsistent' },
      ],
    } });
    expect(Array.from(container.querySelectorAll('.om-sa-tv-relationship'), el => el.textContent))
      .toEqual(['IvySistersJune', 'JuneColleaguesBob']);
  });

  it('resolves a double-clipped analysis from the session even after advancing to another turn', async () => {
    const prefix = 'Warning: truncated output (original token count: 5280)\nTotal output lines: 1\n\n';
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json(session));
    await render(prefix + clipped(), false, false);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('Sisters');
    expect(container.querySelector('button')).toBeNull();
    expect(extractTurnTvAdaptations([event(prefix + '{"wrapper":' + clipped())])).toEqual([]);
  });

  it('rehydrates a clipped analysis with workspace and run scope without upgrading it into a later draft', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json(session));
    await render(clipped());
    expect(fetchSpy).toHaveBeenCalledWith(OPENTV_API_PREFIX + '/remake/adapt/analysis-1?runId=run-1', expect.objectContaining({
      method: 'GET', credentials: 'include', headers: { 'x-od-workspace-id': 'ws-1' },
    }));
    expect(container.textContent).toContain('Sisters');
    expect(container.textContent).not.toContain('The forged letter');
    await render(clipped());
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('offers only a quote request after the exact draft is available, without direct production', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({ ...session, activeRunId: 'run-other' }))
      .mockResolvedValueOnce(Response.json(session));
    await render({ ...envelope, phase: 'draft', revision: 3 });
    expect(container.textContent).toContain('Could not load this adaptation.');
    expect(container.textContent).not.toContain('The forged letter');
    await act(async () => container.querySelector('button')!.click());
    expect(container.textContent).toContain('I know that handwriting.');
    container.querySelector('button')!.click();
    expect(onContinue).toHaveBeenCalledWith(expect.stringContaining('estimate'), expect.stringContaining('"subAction":"build_workflow"'));
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('shows timed shots and sums only a complete draft, ignoring a requested target or untimed rows', async () => {
    const draftResult = { ...envelope, phase: 'draft', revision: 3 };
    const shots = [{ title: 'Garden', durationSec: 6 }, { title: 'Letter', durationSec: 8 }];
    await render({ ...draftResult, draft: { ...draft, targetDurationSec: 30, shots } });
    expect(container.querySelector('summary')?.textContent).toBe('Shot list (2) · 14 sec');
    expect([...container.querySelectorAll('li strong')].map(el => el.textContent)).toEqual(['Garden · 6 sec', 'Letter · 8 sec']);
    await render({ ...draftResult, draft: { ...draft, shots: [...shots, { title: 'Exit', durationSec: -1 }] } });
    expect(container.querySelector('summary')?.textContent).toBe('Shot list (3)');
    expect(container.querySelector('li:last-child strong')?.textContent).toBe('Exit');
    await render({ ...envelope, analysis: { ...analysis, beats: [{ summary: 'Prologue', durationSec: 6 }] } });
    expect(container.querySelector('summary')?.textContent).toBe('Story beats (1)');
  });

  it('distinguishes unavailable model durations from a script that failed the duration check', async () => {
    const failed = { ...envelope, subAction: 'status', phase: undefined, kind: 'adapt_draft_script', status: 'failed' };
    await render({ ...failed, errorCode: 'ADAPT_OUTPUT_TRUNCATED' });
    expect(container.textContent).toContain('The model stopped before finishing.');
    await render({ ...failed, errorCode: 'ADAPT_DIALOGUE_TIMING_CONFLICT' });
    expect(container.textContent).toContain('There isn’t enough time for the dialogue in this shot.');
    await render({ ...failed, errorCode: 'ADAPT_TARGET_DURATION_UNSUPPORTED' });
    expect(container.textContent).toContain('Choose a different duration or model.');
    expect(container.querySelector('button')).toBeNull();
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({
      id: 'job-1', projectId: 'adapt-studio', nodeId: 'adapt_draft_script', status: 'failed',
      errorCode: 'ADAPT_TARGET_DURATION_MISMATCH',
    }));
    await render({ ...failed, status: 'queued', jobId: 'job-1' });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('The script did not match the requested duration.');
    expect(container.querySelector('button')).toBeNull();
  });

  it('checks a paused job, reads its completed session once and never retries an inaccessible video', async ({ onTestFinished }) => {
    document.head.insertAdjacentHTML('beforeend', renderPublicBaseMeta({
      origin: 'https://example.org', pagePrefix: '/studio', apiPrefix: '/studio/_api/site',
      authPrefix: '/studio/_api/game', assetPrefix: '/studio/assets',
    }));
    resetPublicBaseCache();
    onTestFinished(() => {
      document.querySelector('meta[name="od-public-base"]')?.remove();
      resetPublicBaseCache();
    });
    const pending = { ...envelope, subAction: 'status', jobId: 'job-1', status: 'running' };
    const snapshot = { id: pending.jobId, projectId: 'adapt-studio', nodeId: 'adapt_analyze' };
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({ ...snapshot, status: 'succeeded' }))
      .mockResolvedValueOnce(Response.json(session));
    await render(pending);
    expect(fetchSpy.mock.calls.map(([url]) => url)).toEqual([
      '/studio/_api/site/api/opentv/generation/jobs/job-1',
      '/studio/_api/site/api/opentv/remake/adapt/analysis-1?runId=run-1',
    ]);
    expect(container.textContent).toContain('Sisters');
    await render({ ...pending, status: 'failed', error: { code: 'VIDEO_RESTRICTED' } });
    expect(container.textContent).toContain('Attach a video file');
    expect(container.textContent).not.toContain('Sisters');
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(extractTurnTvAdaptations([event(pending), event({ ...envelope, analysis })])).toHaveLength(1);
  });

  it('replaces a blocked link with one TV upload and continues without the denied URL', async () => {
    const blobSha256 = 'a'.repeat(64);
    const init = { deduplicated: false, uploadId: 'upload', partSizeBytes: 10,
      parts: [{ partNumber: 1, putUrl: 'https://storage.example/part' }] };
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json(init))
      .mockResolvedValueOnce(new Response(null, { headers: { etag: 'a'.repeat(32) } }))
      .mockResolvedValueOnce(Response.json({ blobSha256 }));
    const blocked = { ...envelope, status: 'failed', errorCode: 'VIDEO_RESTRICTED', errorMessage: 'download/page HTTP 412' };
    await render(blocked, true, true, tvAdaptationSelection({ subAction: 'analyze', aspectRatio: '16:9' }));
    expect(container.textContent).toContain('platform blocked access');
    expect(fetchSpy).not.toHaveBeenCalled();
    const input = container.querySelector('input[type=file]') as HTMLInputElement;
    Object.defineProperty(input, 'files', { value: [new File(['video'], 'clip.mp4')] });
    await act(async () => {
      input.dispatchEvent(new Event('change', { bubbles: true }));
      await vi.waitFor(() => expect(onContinue).toHaveBeenCalledTimes(1));
    });
    expect(fetchSpy.mock.calls.map(([url]) => url)).toEqual([
      OPENTV_API_PREFIX + '/assets/uploads/init', 'https://storage.example/part', OPENTV_API_PREFIX + '/assets/uploads/upload/commit',
    ]);
    expect(fetchSpy.mock.calls[0][1]?.headers).toMatchObject({ 'x-od-workspace-id': 'ws-1' });
    expect(fetchSpy.mock.calls[1][1]).toMatchObject({ method: 'PUT', credentials: 'omit', redirect: 'error' });
    expect(fetchSpy.mock.calls[1][1]?.headers).toBeUndefined();
    expect(onContinue).toHaveBeenCalledTimes(1);
    expect(parseTvAdaptationSelection(onContinue.mock.calls[0][1])).toEqual({ subAction: 'analyze', blobSha256, aspectRatio: '16:9' });
    await render(blocked, false);
    expect(container.querySelector('input')).toBeNull();
  });

  it('never resumes with an invalid or failed replacement upload', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ deduplicated: true, blobSha256: 'invalid' }));
    await render({ ...envelope, status: 'failed', errorCode: 'VIDEO_GONE' });
    const input = container.querySelector('input[type=file]') as HTMLInputElement;
    for (const name of ['image.jpg', 'clip.mp4']) {
      Object.defineProperty(input, 'files', { value: [new File(['sample'], name)], configurable: true });
      await act(async () => {
        input.dispatchEvent(new Event('change', { bubbles: true }));
        if (name === 'clip.mp4') await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
      });
      expect(container.querySelector('[role=alert]')).toBeNull();
      expect(document.querySelector('.hf-toast-viewport')?.textContent).toContain(
        name === 'image.jpg' ? 'Choose a video file up to 500 MiB.' : 'Could not upload file');
      expect(container.querySelector('button:disabled')).toBeNull();
    }
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(onContinue).not.toHaveBeenCalled();
  });

  it('shows the active stage while the Agent polls without starting a second poll', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const pending = { ...envelope, jobId: 'job-1', status: 'running' };
    await render(pending, true, false);
    expect(container.textContent).toContain('Analyzing the story and characters');
    await render({ ...pending, phase: 'draft' }, true, false);
    expect(container.textContent).toContain('Writing the script and planning shots');
    expect(fetchSpy).not.toHaveBeenCalled();
    await render(pending, false, false);
    expect(container.textContent).toBe('');
  });

  it('keeps the latest background controls through side questions until another adaptation or canvas build', () => {
    const turn = (...workItems: SuperAgentMessage[]) => ({ workItems, tvAdaptations: extractTurnTvAdaptations(workItems) });
    const queued = turn(event({ ...envelope, kind: 'adapt_analyze', jobId: 'job', status: 'queued', background: true }));
    const question = turn(event({ studio: 'tv', action: 'list_models' }));
    const build = turn(event({ ...envelope, phase: 'workflow', subAction: 'build_workflow' }));
    const replacement = turn(event({ ...envelope, analysis }));
    expect(latestBackgroundAdaptation([queued, question])).toBe(queued.tvAdaptations[0]);
    expect(latestBackgroundAdaptation([queued, question, replacement])).toBeUndefined();
    expect(latestBackgroundAdaptation([queued, build, question])).toBeUndefined();
  });

  it('finishes a background read across turns without replaying it or leaving active buttons in history', async () => {
    vi.useFakeTimers();
    const pending = { ...envelope, subAction: 'analyze', phase: undefined, kind: 'adapt_analyze',
      jobId: 'job-1', status: 'queued', background: true };
    const snapshot = { id: pending.jobId, projectId: 'adapt-studio', nodeId: pending.kind };
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json({ ...snapshot, status: 'running' }))
      .mockResolvedValueOnce(Response.json({ ...snapshot, status: 'succeeded' }))
      .mockResolvedValueOnce(Response.json(session));
    await render(pending);
    await render(pending, false, true);
    expect(fetchSpy).toHaveBeenCalledOnce();
    await act(() => vi.advanceTimersByTimeAsync(6000));
    await render(pending, false, false);
    expect(container.textContent).toContain('Hidden garden');
    expect(container.querySelector('button')).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(16000));
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    expect(fetchSpy.mock.calls.every(([, init]) => init?.method === 'GET')).toBe(true);
  });

  it('never fills superseded background cards with a later draft on reload', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json(session));
    const queued = { ...envelope, subAction: 'draft_script', phase: undefined, kind: 'adapt_draft_script',
      jobId: 'j1', status: 'queued', background: true };
    const turns = [
      queued, { ...queued, subAction: 'status', status: 'running' },
      { ...queued, subAction: 'replan', kind: 'adapt_replan', jobId: 'j2' },
      { ...envelope, phase: 'workflow', subAction: 'build_workflow' },
    ].map(value => ({ workItems: [event(value)], tvAdaptations: extractTurnTvAdaptations([event(value)]) }));
    const cards = turns.flatMap(turn => turn.tvAdaptations);
    expect(cards).toHaveLength(3);
    expect(latestBackgroundAdaptation(turns.slice(0, 3))).toBe(cards[2]);
    const active = latestBackgroundAdaptation(turns);
    expect(active).toBeUndefined();
    await act(async () => {
      root.render(<I18nProvider initialLocale="en">
        {cards.map((card, index) => <TvAdaptationCard key={index} card={card} poll={card === active} />)}
      </I18nProvider>);
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(container.textContent).toBe('');
  });

  it('polls only when idle and stops after hydration, then reads the next draft revision separately', async () => {
    vi.useFakeTimers();
    const pending = { ...envelope, subAction: 'status', phase: undefined, kind: 'adapt_replan', jobId: 'job-2', status: 'running' };
    const snapshot = { id: pending.jobId, projectId: 'adapt-studio', nodeId: pending.kind };
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json({ ...snapshot, status: 'submitting' }))
      .mockResolvedValueOnce(Response.json({ ...snapshot, status: 'succeeded' }))
      .mockResolvedValueOnce(Response.json(session))
      .mockResolvedValueOnce(Response.json({ ...session, draft: { ...draft, revision: 4, adaptedTitle: 'Second version' } }));
    await render(pending, false, false);
    expect(fetchSpy).not.toHaveBeenCalled();
    await render(pending);
    expect(fetchSpy).toHaveBeenCalledOnce();
    expect(container.textContent).toContain('Writing the script and planning shots');
    await act(() => vi.advanceTimersByTimeAsync(6000));
    expect(container.textContent).toContain('The forged letter');
    container.querySelector('button')!.click();
    expect(onContinue).toHaveBeenCalledWith(expect.stringContaining('estimate'), expect.stringContaining('"expectedDraftRevision":3'));
    await render(pending, false, false);
    expect(container.textContent).toContain('The forged letter');
    expect(container.querySelector('button')).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(10000));
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    await render({ ...envelope, phase: 'draft', revision: 4 });
    expect(container.textContent).toContain('Second version');
    expect(container.textContent).not.toContain('The forged letter');
    expect(fetchSpy).toHaveBeenCalledTimes(4);
  });

  it('stops polling when replaced and never shows another revision in an existing draft card', async () => {
    vi.useFakeTimers();
    const snapshot = { id: 'job-1', projectId: 'adapt-studio', nodeId: 'adapt_analyze', status: 'running' };
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json(snapshot))
      .mockResolvedValueOnce(Response.json(session));
    await render({ ...envelope, status: 'running', jobId: snapshot.id });
    await render({ ...envelope, phase: 'draft', revision: 1 });
    expect(fetchSpy.mock.calls[0][1]?.signal?.aborted).toBe(true);
    await act(() => vi.advanceTimersByTimeAsync(10000));
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(container.textContent).not.toContain('The forged letter');
    expect(container.textContent).toContain('Could not load this adaptation.');
  });
});

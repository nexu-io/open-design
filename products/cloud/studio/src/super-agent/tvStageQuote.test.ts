import { describe, expect, it, vi } from 'vitest';
import type { SuperAgentArtifact, SuperAgentMessage, SuperAgentToolEvent } from '../../../shared/super-agent';
import { tvAdaptationSelection } from '../../../shared/tv-adaptation-handoff';
import {
  buildTvQuoteConfirmRequestBody,
  collectExecutedTvQuoteIds,
  confirmTvStageQuote,
  extractTurnTvStageQuotes,
  fetchTvQuoteConfirmationStatus,
  inspectTvStageQuoteLiveState,
  parseTvStageQuoteFromToolEvent,
  refreshTvStageQuote,
} from './tvStageQuote';

const QUOTE_ID_A = 'a'.repeat(128);
const QUOTE_ID_B = 'b'.repeat(128);
const FINGERPRINT_A = '1'.repeat(64);

const TV_ARTIFACT: SuperAgentArtifact = {
  id: 'art-tv-1',
  kind: 'web',
  title: 'Short Drama Canvas',
  url: 'https://open-design.example/opentv-app/projects/proj-drama-1/canvas/canvas-1?cloud=1&embed=studio&workspaceId=ws-123',
  createdAt: 1000,
};

function makeQuoteEvent(overrides: Partial<SuperAgentToolEvent> = {}): SuperAgentToolEvent {
  return {
    callId: 'call-quote-1',
    tool: 'opendesign_studio_action',
    label: 'stage_produce',
    status: 'completed',
    inputPreview: JSON.stringify({
      studio: 'tv',
      projectId: 'proj-drama-1',
      action: 'stage_produce',
      params: { dryRun: true, stage: 'casting', nodeIds: ['char_luli', 'char_suyao'] },
    }),
    outputPreview: JSON.stringify({
      studio: 'tv',
      action: 'stage_produce',
      dryRun: true,
      confirmationRequired: true,
      queuedJobs: 0,
      retakeCapPercent: 20,
      quote: {
        quoteId: QUOTE_ID_A,
        inputFingerprint: FINGERPRINT_A,
        baselineCost: '2352',
        retakeCap: '470',
        reservedCost: '0',
        confirmed: false,
        canvasId: 'canvas-1',
        expectedRevision: '15',
        batchId: 'stage-casting',
        nodeIds: ['char_luli', 'char_suyao'],
        pricedNodeIds: ['char_luli', 'char_suyao'],
      },
    }, null, 2),
    ...overrides,
  };
}

describe('TV adaptation estimate scope', () => {
  const user: SuperAgentMessage = { role: 'user', id: 'u', createdAt: 0, text: '看看我改编的短剧拍完整集要多少积分，先别生成。' };
  const canvas = { projectId: 'proj-drama-1', canvasId: 'canvas-1' };
  const nodeIds = ['shot-1', 'shot-2', 'shot-3', 'shot-4'];
  const costs = ['40121', '7480', '10200', '9521', '12920'];
  function quote(i: number, overrides: Record<string, unknown> = {}): SuperAgentMessage {
    const nodeId = nodeIds[i - 1];
    const toolEvent = makeQuoteEvent({
      callId: 'call-' + i,
      inputPreview: JSON.stringify({ studio: 'tv', ...canvas, action: 'stage_produce', params: { dryRun: true, nodeId } }),
      outputPreview: JSON.stringify({
        studio: 'tv', action: 'stage_produce', dryRun: true, confirmationRequired: true,
        quote: {
          quoteId: 'abcde'[i].repeat(128), baselineCost: costs[i], retakeCap: String(Math.floor(Number(costs[i]) / 5)),
          canvasId: canvas.canvasId, expectedRevision: '1', batchId: 'stage-default', totalCanvasNodeCount: 4,
          nodeId, pricedNodeIds: nodeId ? [nodeId] : nodeIds, ...overrides,
        },
      }),
    });
    return { id: 'q' + i, role: 'tool', text: '', createdAt: i + 1, toolEvent };
  }
  const pricing = costs.map((_, i) => quote(i));
  const cards = (items = pricing, turn = user, executed = new Set<string>()) =>
    extractTurnTvStageQuotes(items, [TV_ARTIFACT], executed, turn);

  it('keeps the exact signed all-shot quote when the agent also looked up every shot in a resumed turn', () => {
    const result = cards();
    expect(result).toHaveLength(1);
    expect(result[0]).toEqual(parseTvStageQuoteFromToolEvent(pricing[0].toolEvent, [TV_ARTIFACT]));
    expect(buildTvQuoteConfirmRequestBody(result[0])).toEqual({
      canvasId: 'canvas-1', expectedRevision: '1', batchId: 'stage-default',
    });
  });

  it('binds a script button to its own run and canvas even without an episode keyword', () => {
    const scope = { analysisId: 'analysis-1', runId: 'run-1', subAction: 'build_workflow' } as const;
    const button = { ...user, text: 'Show the estimate.', hiddenInstructions: tvAdaptationSelection(scope) };
    const workflow = (runId: string) => ({ ...pricing[0], toolEvent: makeQuoteEvent({
      outputPreview: JSON.stringify({ studio: 'tv', action: 'adapt_drama', ...scope, runId, ...canvas, status: 'succeeded' }),
    }) });
    expect(cards([workflow('run-1'), ...pricing], button)[0].quoteId).toBe(QUOTE_ID_A);
    expect(cards([workflow('run-2'), ...pricing], button).at(-1)?.nodeId).toBe('shot-4');
  });

  it.each(['报价', '别算整集，只看最后一镜', 'Quote shot 4, not the full episode', '只要第四镜'])(
    'does not widen a single-shot or ambiguous request (%s)', text => {
      const result = cards(pricing, { ...user, text });
      expect(result).toHaveLength(5);
      expect(result.at(-1)?.nodeId).toBe('shot-4');
    },
  );

  it('never promotes stale, invalid, already-used or incompletely verified estimates', () => {
    for (const overrides of [{ expectedRevision: '2' }, { projectId: 'other' }, { totalCanvasNodeCount: 5 },
      { stage: 'other' }, { baselineCost: '2' }, { confirmed: true }, { pricedNodeIds: ['shot-2'] }]) {
      expect(cards([pricing[0], quote(1, overrides), ...pricing.slice(2)]).at(-1)?.nodeId).toBe('shot-4');
    }
    expect(cards(pricing, user, new Set([QUOTE_ID_A])).at(-1)?.nodeId).toBe('shot-4');
    expect(cards(pricing.slice(0, 4)).at(-1)?.nodeId).toBe('shot-3');
    expect(cards([pricing[0], pricing[1], ...pricing.slice(1)]).at(-1)?.nodeId).toBe('shot-4');
    expect(cards([pricing[0], { ...pricing[1], toolEvent: makeQuoteEvent({ status: 'failed' }) },
      ...pricing.slice(1)]).at(-1)?.nodeId).toBe('shot-4');
  });
});

describe('tvStageQuote parser & confirmation client (OPEND-8429)', () => {
  it('parses a complete subset dry-run quote and builds a strict confirm body', () => {
    const parsed = parseTvStageQuoteFromToolEvent(makeQuoteEvent(), [TV_ARTIFACT]);
    expect(parsed).not.toBeNull();
    expect(parsed!.quoteId).toBe(QUOTE_ID_A);
    expect(parsed!.projectId).toBe('proj-drama-1');
    expect(parsed!.canvasWorkspaceId).toBe('ws-123');
    expect(parsed!.canConfirmInChat).toBe(true);
    expect(parsed!.nodeIds).toEqual(['char_luli', 'char_suyao']);
    expect(parsed!.stage).toBe('casting');

    const body = buildTvQuoteConfirmRequestBody(parsed!);
    expect(body).toEqual({
      canvasId: 'canvas-1',
      expectedRevision: '15',
      batchId: 'stage-casting',
      nodeIds: ['char_luli', 'char_suyao'],
    });
    expect('pricedNodeIds' in body).toBe(false);
    expect('nodeId' in body).toBe(false);
  });

  it('resolves projectId from matching TV canvas artifact when inputPreview omits projectId', () => {
    const ev = makeQuoteEvent({ inputPreview: JSON.stringify({ studio: 'tv', action: 'stage_produce' }) });
    const parsed = parseTvStageQuoteFromToolEvent(ev, [TV_ARTIFACT]);
    expect(parsed?.projectId).toBe('proj-drama-1');
    expect(parsed?.canConfirmInChat).toBe(true);
    expect(parsed?.canvasArtifactId).toBe('art-tv-1');
  });

  it('fails closed when multiple TV artifacts exist but none matches the quoted canvasId', () => {
    const otherArtifactA: SuperAgentArtifact = {
      id: 'art-tv-other-a',
      kind: 'web',
      title: 'Other Drama A',
      url: 'https://open-design.example/opentv-app/projects/proj-other-a/canvas/canvas-other-a?cloud=1&embed=studio&workspaceId=ws-a',
      createdAt: 900,
    };
    const otherArtifactB: SuperAgentArtifact = {
      id: 'art-tv-other-b',
      kind: 'web',
      title: 'Other Drama B',
      url: 'https://open-design.example/opentv-app/projects/proj-other-b/canvas/canvas-other-b?cloud=1&embed=studio&workspaceId=ws-b',
      createdAt: 950,
    };
    const ev = makeQuoteEvent({
      inputPreview: '{"studio":"tv","action":"stage_produce","params":{"dryRun":true',
    });
    const parsed = parseTvStageQuoteFromToolEvent(ev, [otherArtifactA, otherArtifactB]);
    expect(parsed).not.toBeNull();
    expect(parsed!.canvasId).toBe('canvas-1');
    expect(parsed!.projectId).toBeUndefined();
    expect(parsed!.canvasArtifactId).toBeUndefined();
    expect(parsed!.canvasWorkspaceId).toBeUndefined();
    expect(parsed!.canConfirmInChat).toBe(false);
  });

  it('fails closed (canConfirmInChat=false) when outputPreview truncates subset nodeIds', () => {
    const truncated = `{
  "studio": "tv",
  "action": "stage_produce",
  "dryRun": true,
  "confirmationRequired": true,
  "retakeCapPercent": 20,
  "quote": {
    "quoteId": "${QUOTE_ID_A}",
    "inputFingerprint": "${FINGERPRINT_A}",
    "baselineCost": "12000",
    "retakeCap": "2400",
    "canvasId": "canvas-1",
    "expectedRevision": "15",
    "batchId": "stage-keyframes",
    "nodeIds": [
      "ep1_s01",
      "ep1_s02",
…`;
    const parsed = parseTvStageQuoteFromToolEvent(makeQuoteEvent({ outputPreview: truncated }), [TV_ARTIFACT]);
    expect(parsed).not.toBeNull();
    expect(parsed!.canConfirmInChat).toBe(false);
    expect(parsed!.baselineCost).toBe('12000');
    expect(parsed!.canvasArtifactId).toBe('art-tv-1');
  });

  it('safely recovers a full-canvas quote when only trailing pricedNodeIds was truncated', () => {
    const truncatedFull = `{
  "studio": "tv",
  "action": "stage_produce",
  "dryRun": true,
  "confirmationRequired": true,
  "retakeCapPercent": 20,
  "quote": {
    "quoteId": "${QUOTE_ID_A}",
    "inputFingerprint": "${FINGERPRINT_A}",
    "baselineCost": "21000",
    "retakeCap": "4200",
    "canvasId": "canvas-1",
    "expectedRevision": "15",
    "batchId": "stage-default",
    "pricedNodeIds": [
      "char_luli",
      "char_suyao",
…`;
    const parsed = parseTvStageQuoteFromToolEvent(makeQuoteEvent({ outputPreview: truncatedFull }), [TV_ARTIFACT]);
    expect(parsed).not.toBeNull();
    expect(parsed!.canConfirmInChat).toBe(true);
    expect(buildTvQuoteConfirmRequestBody(parsed!)).toEqual({
      canvasId: 'canvas-1',
      expectedRevision: '15',
      batchId: 'stage-default',
    });
  });

  it('parses pricedNodeLabels and totalCanvasNodeCount from stage_produce preview quotes', () => {
    const ev = makeQuoteEvent({
      outputPreview: JSON.stringify({
        studio: 'tv',
        action: 'stage_produce',
        dryRun: true,
        confirmationRequired: true,
        retakeCapPercent: 20,
        quote: {
          quoteId: QUOTE_ID_A,
          inputFingerprint: FINGERPRINT_A,
          baselineCost: '0',
          retakeCap: '0',
          canvasId: 'canvas-1',
          expectedRevision: '3',
          batchId: 'stage-default',
          nodeId: 'n-char-linye',
          pricedNodeIds: ['n-char-linye'],
          totalCanvasNodeCount: 10,
          pricedNodeLabels: { 'n-char-linye': '主角三视图 · 侦探林夜' },
        },
      }),
    });
    const parsed = parseTvStageQuoteFromToolEvent(ev, [TV_ARTIFACT]);
    expect(parsed).not.toBeNull();
    expect(parsed!.totalCanvasNodeCount).toBe(10);
    expect(parsed!.pricedNodeLabels).toEqual({ 'n-char-linye': '主角三视图 · 侦探林夜' });
    expect(buildTvQuoteConfirmRequestBody(parsed!)).toEqual({
      canvasId: 'canvas-1',
      expectedRevision: '3',
      batchId: 'stage-default',
      nodeId: 'n-char-linye',
    });
  });

  it('deduplicates repeated dry-run quotes per (canvasId, batchId) and detects already-executed quotes', () => {
    const firstMsg: SuperAgentMessage = {
      id: 'm1',
      role: 'tool',
      text: '',
      createdAt: 1,
      toolEvent: makeQuoteEvent({ callId: 'c1' }),
    };
    const secondEvent = makeQuoteEvent({
      callId: 'c2',
      outputPreview: makeQuoteEvent().outputPreview!.replace(QUOTE_ID_A, QUOTE_ID_B),
    });
    const secondMsg: SuperAgentMessage = {
      id: 'm2',
      role: 'tool',
      text: '',
      createdAt: 2,
      toolEvent: secondEvent,
    };
    const execMsg: SuperAgentMessage = {
      id: 'm3',
      role: 'tool',
      text: '',
      createdAt: 3,
      toolEvent: {
        callId: 'c3',
        tool: 'opendesign_studio_action',
        label: 'stage_produce',
        status: 'completed',
        outputPreview: JSON.stringify({
          studio: 'tv',
          action: 'stage_produce',
          dryRun: false,
          quoteId: QUOTE_ID_B,
        }),
      },
    };
    const executed = collectExecutedTvQuoteIds([firstMsg, secondMsg, execMsg]);
    expect(executed.has(QUOTE_ID_B)).toBe(true);

    const cards = extractTurnTvStageQuotes([firstMsg, secondMsg], [TV_ARTIFACT], executed);
    expect(cards).toHaveLength(1);
    expect(cards[0]!.quoteId).toBe(QUOTE_ID_B);
    expect(cards[0]!.alreadyExecutedInChat).toBe(true);
  });

  it('preserves distinct node-scope quotes sharing default batchId while deduplicating same-scope re-quotes regardless of nodeIds order', () => {
    const QUOTE_ID_C = 'c'.repeat(128);
    const QUOTE_ID_D = 'd'.repeat(128);
    const makeScopedMsg = (
      id: string,
      quoteId: string,
      nodeIds: string[],
      baselineCost: string,
      retakeCap: string,
      batchId = 'stage-default',
    ): SuperAgentMessage => ({
      id,
      role: 'tool',
      text: '',
      createdAt: Number(id.replace(/\D/g, '')) || 1,
      toolEvent: makeQuoteEvent({
        callId: `call-${id}`,
        inputPreview: JSON.stringify({
          studio: 'tv',
          projectId: 'proj-drama-1',
          action: 'stage_produce',
          params: { dryRun: true, nodeIds },
        }),
        outputPreview: JSON.stringify({
          studio: 'tv',
          action: 'stage_produce',
          dryRun: true,
          confirmationRequired: true,
          retakeCapPercent: 20,
          quote: {
            quoteId,
            canvasId: 'canvas-1',
            expectedRevision: '15',
            batchId,
            baselineCost,
            retakeCap,
            ...(nodeIds.length === 1 ? { nodeId: nodeIds[0] } : { nodeIds }),
            pricedNodeIds: nodeIds,
          },
        }),
      }),
    });

    // Multi-stage quotes sharing default `stage-default` (e.g. Stage A casting vs Stage C audio) must not overwrite each other.
    const stageACasting = makeScopedMsg('m1', QUOTE_ID_A, ['char_cat', 'char_villain', 'scene_alley'], '600', '120');
    const stageCAudio = makeScopedMsg('m2', QUOTE_ID_B, ['aud_vo', 'aud_bgm'], '273', '54');
    // Re-quoting Stage A with reordered nodeIds replaces Stage A without disturbing Stage C.
    const stageACastingRevised = makeScopedMsg('m3', QUOTE_ID_C, ['scene_alley', 'char_cat', 'char_villain'], '620', '124');
    // Single-node sibling quotes (e.g. neon-img-2 vs neon-vid-2) also stay distinct.
    const singleVideo = makeScopedMsg('m4', QUOTE_ID_D, ['neon-vid-2'], '4126', '825');

    const cards = extractTurnTvStageQuotes(
      [stageACasting, stageCAudio, stageACastingRevised, singleVideo],
      [TV_ARTIFACT],
      new Set(),
    );
    expect(cards.map((c) => c.quoteId)).toEqual([QUOTE_ID_B, QUOTE_ID_C, QUOTE_ID_D]);
    expect(cards.map((c) => c.baselineCost)).toEqual(['273', '620', '4126']);
  });

  it('does not let a truncated subset quote overwrite a full-canvas quote sharing stage-default', () => {
    const fullMsg: SuperAgentMessage = {
      id: 'm-full',
      role: 'tool',
      text: '',
      createdAt: 1,
      toolEvent: makeQuoteEvent({
        callId: 'c-full',
        outputPreview: `{
  "studio": "tv",
  "action": "stage_produce",
  "dryRun": true,
  "confirmationRequired": true,
  "quote": {
    "quoteId": "${QUOTE_ID_A}",
    "baselineCost": "12000",
    "retakeCap": "2400",
    "canvasId": "canvas-1",
    "expectedRevision": "15",
    "batchId": "stage-default",
    "pricedNodeIds": ["n1", "n2"…`,
      }),
    };
    const truncatedSubsetMsg: SuperAgentMessage = {
      id: 'm-trunc',
      role: 'tool',
      text: '',
      createdAt: 2,
      toolEvent: makeQuoteEvent({
        callId: 'c-trunc',
        outputPreview: `{
  "studio": "tv",
  "action": "stage_produce",
  "dryRun": true,
  "confirmationRequired": true,
  "quote": {
    "quoteId": "${QUOTE_ID_B}",
    "baselineCost": "3600",
    "retakeCap": "720",
    "canvasId": "canvas-1",
    "expectedRevision": "15",
    "batchId": "stage-default",
    "nodeIds": ["n1", "n2"…`,
      }),
    };
    const cards = extractTurnTvStageQuotes([fullMsg, truncatedSubsetMsg], [TV_ARTIFACT], new Set());
    expect(cards).toHaveLength(2);
    expect(cards.map((c) => c.quoteId)).toEqual([QUOTE_ID_A, QUOTE_ID_B]);
  });

  it('checks GET confirmation status and maps POST confirm responses accurately', async () => {
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ quote_id: QUOTE_ID_A }), { status: 200 }))
      .mockResolvedValueOnce(new Response('', { status: 404 }));

    expect(await fetchTvQuoteConfirmationStatus(QUOTE_ID_A, 'ws-123', undefined, fetchMock)).toBe('confirmed');
    expect(await fetchTvQuoteConfirmationStatus(QUOTE_ID_A, 'ws-123', undefined, fetchMock)).toBe('unconfirmed');
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/opentv/quotes/${QUOTE_ID_A}`,
      expect.objectContaining({
        method: 'GET',
        credentials: 'include',
        headers: { 'x-od-workspace-id': 'ws-123' },
      }),
    );

    const card = parseTvStageQuoteFromToolEvent(makeQuoteEvent(), [TV_ARTIFACT])!;

    const okFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ executedRunId: 'run-1' }), { status: 200 }),
    );
    const okRes = await confirmTvStageQuote(card, 'ws-123', okFetch);
    expect(okRes).toEqual({ ok: true, executedRunId: 'run-1' });
    expect(okFetch).toHaveBeenCalledWith(
      `/api/opentv/projects/proj-drama-1/quote-confirmations/${QUOTE_ID_A}/confirm`,
      expect.objectContaining({
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'x-od-workspace-id': 'ws-123',
        },
        body: JSON.stringify({
          canvasId: 'canvas-1',
          expectedRevision: '15',
          batchId: 'stage-casting',
          nodeIds: ['char_luli', 'char_suyao'],
        }),
      }),
    );

    const balanceFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ error: 'INSUFFICIENT_BALANCE' }), { status: 402 }),
    );
    expect(await confirmTvStageQuote(card, 'ws-123', balanceFetch)).toMatchObject({
      ok: false,
      kind: 'balance',
      status: 402,
    });

    const conflictFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ error: 'REVISION_CONFLICT' }), { status: 409 }),
    );
    expect(await confirmTvStageQuote(card, 'ws-123', conflictFetch)).toMatchObject({
      ok: false,
      kind: 'expired_or_conflict',
      status: 409,
    });

    const alreadyConfirmedFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ error: 'BATCH_ALREADY_CONFIRMED' }), { status: 409 }),
    );
    expect(await confirmTvStageQuote(card, 'ws-123', alreadyConfirmedFetch)).toMatchObject({
      ok: true,
    });
  });

  it('ignores malformed tool events with missing or non-string tool names', () => {
    const malformedEvent = {
      callId: 'c-malformed',
      status: 'completed',
    } as unknown as SuperAgentToolEvent;
    const msg: SuperAgentMessage = {
      id: 'm-malformed',
      role: 'tool',
      text: '',
      createdAt: 1,
      toolEvent: malformedEvent,
    };

    expect(parseTvStageQuoteFromToolEvent(malformedEvent, [TV_ARTIFACT])).toBeNull();
    expect(collectExecutedTvQuoteIds([msg]).size).toBe(0);
    expect(extractTurnTvStageQuotes([msg], [TV_ARTIFACT], new Set())).toEqual([]);
  });

  it('suppresses clickable quote cards when confirmationRequired is false or alreadyCovered is true (OPEND-8697)', () => {
    const coveredEvent = makeQuoteEvent({
      outputPreview: JSON.stringify({
        studio: 'tv',
        action: 'stage_produce',
        dryRun: true,
        confirmationRequired: false,
        alreadyCovered: true,
        queuedJobs: 0,
        quote: {
          quoteId: QUOTE_ID_A,
          canvasId: 'canvas-1',
          expectedRevision: '15',
          batchId: 'stage-default',
          baselineCost: '70746',
          retakeCap: '14149',
          pricedNodeIds: ['n1', 'n2'],
          activeNodeIds: ['n1'],
          completedNodeIds: ['n2'],
          alreadyCovered: true,
        },
      }),
    });
    expect(parseTvStageQuoteFromToolEvent(coveredEvent, [TV_ARTIFACT])).toBeNull();

    // Even when outputPreview is truncated past 2,400 chars, leading confirmationRequired:false suppresses the card.
    const truncatedCovered = makeQuoteEvent({
      outputPreview:
        `{"studio":"tv","action":"stage_produce","dryRun":true,"confirmationRequired":false,"alreadyCovered":true,"quote":{"quoteId":"${QUOTE_ID_A}","canvasId":"canvas-1","expectedRevision":"15","batchId":"stage-default","baselineCost":"70746","retakeCap":"14149","pricedNodeIds":["n1","n2"`,
    });
    expect(parseTvStageQuoteFromToolEvent(truncatedCovered, [TV_ARTIFACT])).toBeNull();

    // Explicit subset quote with partial overlap still parses and exposes active/completed counts for warning UI.
    const partialOverlap = makeQuoteEvent({
      outputPreview: JSON.stringify({
        studio: 'tv',
        action: 'stage_produce',
        dryRun: true,
        confirmationRequired: true,
        quote: {
          quoteId: QUOTE_ID_A,
          canvasId: 'canvas-1',
          expectedRevision: '15',
          batchId: 'stage-retry',
          baselineCost: '1200',
          retakeCap: '240',
          nodeIds: ['n1', 'n2'],
          pricedNodeIds: ['n1', 'n2'],
          activeNodeIds: ['n1'],
        },
      }),
    });
    const parsed = parseTvStageQuoteFromToolEvent(partialOverlap, [TV_ARTIFACT]);
    expect(parsed).not.toBeNull();
    expect(parsed?.activeNodeIds).toEqual(['n1']);
    expect(parsed?.canConfirmInChat).toBe(true);
  });

  it('parses remainingUnfinishedNodeCount=0 and refreshes expired quotes against latest revision (OPEND-8758, OPEND-8762)', async () => {
    const finalStageEvent = makeQuoteEvent({
      outputPreview: JSON.stringify({
        studio: 'tv',
        action: 'stage_produce',
        dryRun: true,
        confirmationRequired: true,
        quote: {
          quoteId: QUOTE_ID_A,
          canvasId: 'canvas-1',
          expectedRevision: '15',
          batchId: 'stage-final',
          baselineCost: '4500',
          retakeCap: '900',
          nodeIds: ['vid-1', 'vid-2'],
          pricedNodeIds: ['vid-1', 'vid-2'],
          totalCanvasNodeCount: 36,
          remainingUnfinishedNodeCount: 0,
        },
      }),
    });
    const parsed = parseTvStageQuoteFromToolEvent(finalStageEvent, [TV_ARTIFACT]);
    expect(parsed).not.toBeNull();
    expect(parsed?.remainingUnfinishedNodeCount).toBe(0);

    const mockFetch = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 'canvas-1', revision: '19' }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({
          quoteId: QUOTE_ID_B,
          canvasId: 'canvas-1',
          expectedRevision: '19',
          batchId: 'stage-final-r1',
          baselineCost: '4600',
          retakeCap: '920',
          nodeIds: ['vid-1', 'vid-2'],
          pricedNodeIds: ['vid-1', 'vid-2'],
          totalCanvasNodeCount: 36,
          remainingUnfinishedNodeCount: 0,
        }), { status: 200 }),
      );
    const refreshed = await refreshTvStageQuote(parsed!, 'ws-123', mockFetch);
    expect(refreshed.ok).toBe(true);
    if (refreshed.ok) {
      expect(refreshed.card.quoteId).toBe(QUOTE_ID_B);
      expect(refreshed.card.expectedRevision).toBe('19');
      expect(refreshed.card.baselineCost).toBe('4600');
      expect(refreshed.card.remainingUnfinishedNodeCount).toBe(0);
      expect(refreshed.card.canConfirmInChat).toBe(true);
    }
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(mockFetch.mock.calls[0][0]).toContain('/api/opentv/projects/proj-drama-1/canvases/canvas-1');
    expect(mockFetch.mock.calls[1][0]).toContain('/api/opentv/projects/proj-drama-1/quote-confirmations');
  });

  it('suppresses clickable quote cards for 0-credit editor-only stitch previews including 2400-char truncation (OPEND-8760)', () => {
    const editorOnlyPayload = {
      studio: 'tv',
      action: 'stage_produce',
      dryRun: true,
      confirmationRequired: false,
      zeroCredit: true,
      editorOnly: true,
      costCredits: '0',
      editorNodeIds: ['ed_ep1', 'ed_ep2'],
      queuedJobs: 0,
      retakeCapPercent: 20,
      advisory: 'Editor stitch nodes run at 0 credits — dispatch directly with subAction="stitch" without quoteId.',
      quote: {
        quoteId: QUOTE_ID_A,
        inputFingerprint: FINGERPRINT_A,
        baselineCost: '0',
        retakeCap: '0',
        reservedCost: '0',
        confirmed: false,
        canvasId: 'canvas-1',
        expectedRevision: '19',
        batchId: 'stage-stitch',
        pricedNodeIds: [],
        editorOnly: true,
        editorNodeIds: ['ed_ep1', 'ed_ep2'],
      },
    };
    const fullSerialized = JSON.stringify(editorOnlyPayload);
    expect(parseTvStageQuoteFromToolEvent(makeQuoteEvent({ outputPreview: fullSerialized }), [TV_ARTIFACT])).toBeNull();

    const truncated2400 = (fullSerialized.slice(0, -1) + `,"padding":"${'x'.repeat(2600)}"`).slice(0, 2400);
    expect(parseTvStageQuoteFromToolEvent(makeQuoteEvent({ outputPreview: truncated2400 }), [TV_ARTIFACT])).toBeNull();
  });

  it('inspects live canvas state to downgrade all-covered quotes (OPEND-8697) and flag stale revisions (OPEND-8758)', async () => {
    const parsed = parseTvStageQuoteFromToolEvent(makeQuoteEvent(), [TV_ARTIFACT])!;
    // 1. All quoted nodes already completed or running -> all_covered
    const coveredFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(JSON.stringify({
        id: 'canvas-1',
        revision: '15',
        graph: {
          nodes: [
            { id: 'char_luli', type: 'image', data: { status: 'completed', outputAssets: [{ id: 'a1' }] } },
            { id: 'char_suyao', type: 'image', data: { status: 'running' } },
          ],
        },
      }), { status: 200 }),
    );
    const coveredState = await inspectTvStageQuoteLiveState(parsed, 'ws-123', coveredFetch);
    expect(coveredState.kind).toBe('all_covered');
    expect(coveredState.completedNodeIds).toEqual(['char_luli']);
    expect(coveredState.activeNodeIds).toEqual(['char_suyao']);

    // 2. Canvas revision advanced with unfinished nodes -> revision_stale
    const staleFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(JSON.stringify({
        id: 'canvas-1',
        revision: '22',
        graph: {
          nodes: [
            { id: 'char_luli', type: 'image', data: { status: 'completed' } },
            { id: 'char_suyao', type: 'image', data: { status: 'idle' } },
          ],
        },
      }), { status: 200 }),
    );
    const staleState = await inspectTvStageQuoteLiveState(parsed, 'ws-123', staleFetch);
    expect(staleState.kind).toBe('revision_stale');
    expect(staleState.liveRevision).toBe('22');
    expect(staleState.completedNodeIds).toEqual(['char_luli']);

    // 3. Refresh returning alreadyCovered: true marks card allCovered & disables confirmation
    const alreadyCoveredRefresh = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 'canvas-1', revision: '22' }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        quoteId: QUOTE_ID_B,
        canvasId: 'canvas-1',
        expectedRevision: '22',
        batchId: 'stage-casting-r1',
        baselineCost: '0',
        retakeCap: '0',
        nodeIds: ['char_luli', 'char_suyao'],
        pricedNodeIds: ['char_luli', 'char_suyao'],
        alreadyCovered: true,
      }), { status: 200 }));
    const refreshed = await refreshTvStageQuote(parsed, 'ws-123', alreadyCoveredRefresh);
    expect(refreshed.ok).toBe(true);
    if (refreshed.ok) {
      expect(refreshed.card.allCovered).toBe(true);
      expect(refreshed.card.canConfirmInChat).toBe(false);
    }
  });
});

it('attaches only a matching full estimate as context and never offers it for confirmation', () => {
  const event = makeQuoteEvent();
  const raw = JSON.parse(event.outputPreview!);
  const message = (result: unknown): SuperAgentMessage => ({
    id: 'm', role: 'tool', text: '', createdAt: 1, toolEvent: { ...event, outputPreview: JSON.stringify(result) },
  });
  const stage = message({ ...raw, quote: { ...raw.quote, totalCanvasNodeCount: 3 } });
  const estimate = (override = {}) => message({ ...raw, estimateOnly: true, confirmationRequired: false,
    quote: { ...raw.quote, quoteId: QUOTE_ID_B, nodeIds: undefined, baselineCost: '9000',
      pricedNodeIds: [...raw.quote.pricedNodeIds, 'v'], totalCanvasNodeCount: 3, ...override } });
  const cards = (items: SuperAgentMessage[]) => extractTurnTvStageQuotes(items, [TV_ARTIFACT], new Set());
  expect(cards([estimate()])).toEqual([]);
  expect(cards([stage, estimate()])).toMatchObject([{ quoteId: QUOTE_ID_A, fullEstimate: '9000', baselineCost: '2352' }]);
  for (const mismatch of [{ canvasId: 'other' }, { expectedRevision: '12' }, { nodeId: 'v' }, { totalCanvasNodeCount: 10 }]) {
    expect(cards([estimate(mismatch), stage])[0].fullEstimate).toBeUndefined();
  }
});

it('does not call a partly missing selection covered and only uses names from the matching revision', async () => {
  const card = parseTvStageQuoteFromToolEvent(makeQuoteEvent(), [TV_ARTIFACT])!;
  const inspect = (revision: string) => inspectTvStageQuoteLiveState(card, 'ws-123', async () =>
    Response.json({ revision, graph: { nodes: [{ id: 'char_luli', type: 'image', data: { status: 'done', label: 'Reference' } }] } }));
  expect(await inspect('15')).toMatchObject({ kind: 'ready', labels: { char_luli: 'Reference' } });
  expect(await inspect('16')).toMatchObject({ kind: 'revision_stale' });
});

it('classifies 403 UNAVAILABLE_CLOUD_MODEL as a model-unavailable generic error instead of an auth failure', async () => {
  const card = parseTvStageQuoteFromToolEvent(makeQuoteEvent(), [TV_ARTIFACT])!;
  const detail = 'UNAVAILABLE_CLOUD_MODEL: No cloud image models are currently available in this workspace.';

  const confirmRes = await confirmTvStageQuote(
    card,
    'ws-123',
    async () => new Response(JSON.stringify({ error: 'UNAVAILABLE_CLOUD_MODEL', message: detail }), { status: 403 }),
  );
  expect(confirmRes).toEqual({
    ok: false,
    kind: 'generic',
    status: 403,
    code: 'UNAVAILABLE_CLOUD_MODEL',
    message: detail,
  });

  const refreshFetch = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(JSON.stringify({ id: 'canvas-1', revision: '15' }), { status: 200 }))
    .mockResolvedValueOnce(new Response(JSON.stringify({ error: 'UNAVAILABLE_CLOUD_MODEL', message: detail }), { status: 403 }));
  const refreshRes = await refreshTvStageQuote(card, 'ws-123', refreshFetch);
  expect(refreshRes).toEqual({
    ok: false,
    kind: 'generic',
    status: 403,
    code: 'UNAVAILABLE_CLOUD_MODEL',
    message: detail,
  });
});

it('OPEND-9230: keeps 34-node (36-char UUID) selection confirmable under 2400-char outputPreview truncation', () => {
  const nodeIds = Array.from({ length: 34 }, (_, i) => `12345678-1234-4123-8123-${String(i).padStart(12, '0')}`);
  const payload = {
    studio: 'tv',
    action: 'stage_produce',
    dryRun: true,
    confirmationRequired: true,
    queuedJobs: 0,
    retakeCapPercent: 20,
    quote: {
      quoteId: QUOTE_ID_A,
      inputFingerprint: QUOTE_ID_A.slice(0, 64),
      baselineCost: '34000',
      baselineCostUsd: 3.4,
      retakeCap: '6800',
      retakeCapUsd: 0.68,
      canvasId: 'canvas-1',
      expectedRevision: '15',
      batchId: 'stage-production',
      nodeIds,
      pricedNodeIds: nodeIds,
    },
    estimatedCostUsd: 3.4,
    estimatedCostFormatted: '$3.40',
    retakeCapUsd: 0.68,
    retakeCapFormatted: '$0.68',
    pricingDisplayNote: 'Always report costs to the user in two-decimal USD (estimated $3.40, retake cap up to $0.68), never raw credits integers.',
  };
  const truncated = JSON.stringify(payload).slice(0, 2400);
  const parsed = parseTvStageQuoteFromToolEvent(
    makeQuoteEvent({ outputPreview: truncated }),
    [TV_ARTIFACT],
  );
  expect(parsed).not.toBeNull();
  expect(parsed!.canConfirmInChat).toBe(true);
  expect(parsed!.nodeIds).toEqual(nodeIds);
  expect(parsed!.baselineCostUsd).toBe(3.4);
});

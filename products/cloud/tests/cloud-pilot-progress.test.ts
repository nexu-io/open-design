// A Pilot turn's progress and delivery (OPEND-6092): Pilot's stream becomes conversation run events, a
// completed turn shows every event up to the input's final cursor, and the game is delivered only when its
// Shelf files changed and the game page exists.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { SettledEvent, StreamUpdate } from '@powerformer-internal/pilot-sdk';
import type { AgentRunEvent } from '../shared/agent-runtimes.ts';
import { createPilotEventTranslator, type PilotMediaJobUpdate } from '../gateway/cloud/pilot/events.ts';
import { busyQueueGuidanceForJob } from '../gateway/media-use.ts';
import { ModelGateway } from '../gateway/service.ts';
import { SuperAgentConversations, previewJson } from '../gateway/super-agent.ts';
import { WorkspaceStore } from '../workspace.ts';
import { followPilotTurn, type PilotInputClient } from '../gateway/cloud/pilot/run.ts';
import { checkPilotDelivery, PILOT_DELIVERY_NOTICES, shelfFilesDigest, shouldNotifyPilotPresentFailure } from '../gateway/cloud/pilot/delivery.ts';
import { SHELF_ATTACHMENTS_DIR } from '../gateway/cloud/shelf/client.ts';

const usage = { input: 10, output: 5, total: 15, cost: 0 };
const settled = (cursor: string, event: Record<string, unknown>): SettledEvent => ({ v: 1, cursor, ...event } as SettledEvent);
const assistant = (cursor: string, text: string, calls: { id: string; name: string; arguments: Record<string, unknown> }[] = []) =>
  settled(cursor, { type: 'assistant', entryId: Number(cursor), text, calls, usage, outcome: 'stop' });
const toolResult = (cursor: string, callId: string, outcome: 'ok' | 'failed') =>
  settled(cursor, { type: 'tool', entryId: Number(cursor), text: `edited ${callId}`, callId, name: 'edit_file', outcome });

test('pilot progress: drafts stream into one message, tools get cards, settled events finish them', async () => {
  const events: AgentRunEvent[] = [];
  const translator = createPilotEventTranslator(event => { events.push(event); }, 'turn-1');
  const updates: StreamUpdate[] = [
    { kind: 'draft', text: '', tools: [], reset: true },
    { kind: 'draft', text: 'Buil', tools: [], reset: false },
    { kind: 'draft', text: 'Building', tools: [{ callId: 'c1', name: 'edit_file', status: 'running', text: 'Editing index.html' }], reset: false },
    { kind: 'settled', event: assistant('1', 'Building the game.', [{ id: 'c1', name: 'edit_file', arguments: { path: 'index.html' } }]) },
    { kind: 'settled', event: toolResult('2', 'c1', 'ok') },
    { kind: 'settled', event: toolResult('2', 'c1', 'ok') },
    { kind: 'draft', text: 'Done', tools: [], reset: false },
    { kind: 'settled', event: assistant('3', 'Done. Try it.') },
  ];
  for (const update of updates) await translator.apply(update);
  assert.deepEqual(events.map(event => event.type), [
    'message.delta', 'message.delta', 'tool.started', 'message.complete', 'tool.started', 'usage.update',
    'tool.finished', 'message.delta', 'message.complete', 'usage.update',
  ]);
  const deltas = events.filter(event => event.type === 'message.delta') as Extract<AgentRunEvent, { type: 'message.delta' }>[];
  assert.deepEqual(deltas.slice(0, 2).map(event => [event.messageId, event.delta]), [['pilot:turn-1:0', 'Buil'], ['pilot:turn-1:0', 'ding']]);
  const completes = events.filter(event => event.type === 'message.complete') as Extract<AgentRunEvent, { type: 'message.complete' }>[];
  assert.deepEqual(completes.map(event => [event.messageId, event.text, event.phase]), [
    ['pilot:turn-1:0', 'Building the game.', 'commentary'],
    ['pilot:turn-1:1', 'Done. Try it.', undefined],
  ]);
  const started = events.filter(event => event.type === 'tool.started') as Extract<AgentRunEvent, { type: 'tool.started' }>[];
  assert.deepEqual(started, [
    { type: 'tool.started', callId: 'c1', tool: 'edit_file', title: 'Editing index.html' },
    { type: 'tool.started', callId: 'c1', tool: 'edit_file', args: { path: 'index.html' } },
  ]);
  assert.deepEqual(events.find(event => event.type === 'tool.finished'), {
    type: 'tool.finished', callId: 'c1', tool: 'edit_file', args: { path: 'index.html' }, ok: true, output: 'edited c1', summary: 'edited c1',
  });
  assert.deepEqual(events.at(-1), { type: 'usage.update', usage: { inputTokens: 20, outputTokens: 10, totalTokens: 30 } });
});

test('pilot progress: a tool card gets the full result text, and an empty result has no output', async () => {
  const events: AgentRunEvent[] = [];
  const translator = createPilotEventTranslator(event => { events.push(event); }, 'turn-1');
  const long = `${'x'.repeat(300)} end`;
  for (const update of [
    { kind: 'settled', event: assistant('1', '', [{ id: 'c1', name: 'opendesign_verify', arguments: { verifier: 'compliance' } }]) },
    { kind: 'settled', event: settled('2', { type: 'tool', entryId: 2, text: long, callId: 'c1', name: 'opendesign_verify', outcome: 'ok' }) },
    // A tool the stream started without a model reply (so no arguments), returning only an image.
    { kind: 'draft', text: '', tools: [{ callId: 'c2', name: 'screenshot', status: 'running', text: '' }], reset: false },
    { kind: 'settled', event: settled('3', { type: 'tool', entryId: 3, text: '', callId: 'c2', name: 'screenshot', outcome: 'ok' }) },
  ] as StreamUpdate[]) await translator.apply(update);
  const finished = events.filter(event => event.type === 'tool.finished') as Extract<AgentRunEvent, { type: 'tool.finished' }>[];
  assert.equal(finished[0].output, long, 'the output is not clipped like the summary');
  assert.equal(finished[0].summary?.length, 240);
  assert.deepEqual(finished[0].args, { verifier: 'compliance' });
  assert.deepEqual(finished[1], { type: 'tool.finished', callId: 'c2', tool: 'screenshot', ok: true });
});

test('pilot progress: a JSON result reaches the card as data, other text stays text', async () => {
  const events: AgentRunEvent[] = [];
  const translator = createPilotEventTranslator(event => { events.push(event); }, 'turn-1');
  const presented = { artifact: { id: 'art-1', kind: 'web', title: 'Space Run' } };
  for (const update of [
    { kind: 'settled', event: assistant('1', '', [{ id: 'c1', name: 'opendesign_present', arguments: { studio: 'game' } }]) },
    { kind: 'settled', event: settled('2', { type: 'tool', entryId: 2, text: `\n${JSON.stringify(presented)}\n`, callId: 'c1', name: 'opendesign_present', outcome: 'ok' }) },
    { kind: 'settled', event: settled('3', { type: 'tool', entryId: 3, text: '{not json} yet', callId: 'c2', name: 'bash', outcome: 'ok' }) },
  ] as StreamUpdate[]) await translator.apply(update);
  const finished = events.filter(event => event.type === 'tool.finished') as Extract<AgentRunEvent, { type: 'tool.finished' }>[];
  assert.deepEqual(finished[0].output, presented);
  assert.equal(finished[0].summary, undefined, 'structured JSON results omit raw JSON summary strings');
  assert.equal(finished[1].output, '{not json} yet');
  assert.equal(finished[1].summary, '{not json} yet');
});

test('pilot progress: filters shell and multi-line draft stdout from tool titles and hydrates args once settled (OPEND-6920)', async () => {
  const events: AgentRunEvent[] = [];
  const translator = createPilotEventTranslator(event => { events.push(event); }, 'turn-titles');
  await translator.apply({
    kind: 'draft',
    text: 'Starting setup',
    tools: [
      { callId: 'c-bash', name: 'bash', status: 'running', text: 'Listening on http://127.0.0.1:4173' },
      { callId: 'c-multi', name: 'edit_file', status: 'running', text: 'line 1\nline 2' },
      { callId: 'c-create', name: 'opendesign_project_write', status: 'running', text: '' },
    ],
    reset: false,
  });
  await translator.apply({
    kind: 'settled',
    event: assistant('1', 'Starting setup', [
      { id: 'c-bash', name: 'bash', arguments: { command: 'node check.mjs' } },
      { id: 'c-multi', name: 'edit_file', arguments: { path: 'index.html' } },
      { id: 'c-create', name: 'opendesign_project_write', arguments: { studio: 'game', action: 'create', prompt: 'Tile match' } },
    ]),
  });

  const started = events.filter(event => event.type === 'tool.started') as Extract<AgentRunEvent, { type: 'tool.started' }>[];
  assert.equal(started.find(ev => ev.callId === 'c-bash' && !ev.args)?.title, undefined);
  assert.equal(started.find(ev => ev.callId === 'c-multi' && !ev.args)?.title, undefined);
  assert.deepEqual(started.find(ev => ev.callId === 'c-create' && ev.args)?.args, {
    studio: 'game',
    action: 'create',
    prompt: 'Tile match',
  });
  const complete = events.find(event => event.type === 'message.complete') as Extract<AgentRunEvent, { type: 'message.complete' }>;
  assert.equal(complete.phase, 'commentary');
});

test('pilot progress: media the Agent generated into the game is listed as a created file with a picture preview', async () => {
  const events: AgentRunEvent[] = [];
  const translator = createPilotEventTranslator(event => { events.push(event); }, 'turn-1', undefined, { gameId: 'game 1' });
  const media = (callId: string, text: string, outcome = 'ok') =>
    ({ kind: 'settled', event: settled(callId, { type: 'tool', entryId: Number(callId), text, callId, name: 'generate_media', outcome }) });
  for (const update of [
    media('1', JSON.stringify({ path: 'assets/remix/ai-candy/scene.png', bytes: 2048, mimeType: 'image/png', kind: 'image' })),
    media('2', JSON.stringify({ path: 'assets/jump.mp3', bytes: 900, kind: 'audio' })),
    media('3', JSON.stringify({ path: '../secrets.png', bytes: 1 })),
    media('4', '[media_error:quota] Out of credit', 'error'),
  ] as StreamUpdate[]) await translator.apply(update);
  const finished = events.filter(event => event.type === 'tool.finished') as Extract<AgentRunEvent, { type: 'tool.finished' }>[];
  assert.deepEqual(finished[0].fileOp, {
    action: 'create', path: 'assets/remix/ai-candy/scene.png', binary: true, sizeBytes: 2048,
    previewUrl: '/motion-api/games/game%201/play/assets/remix/ai-candy/scene.png',
  });
  assert.deepEqual(finished[1].fileOp, { action: 'create', path: 'assets/jump.mp3', binary: true, sizeBytes: 900 });
  assert.equal(finished[2].fileOp, undefined);
  assert.equal(finished[3].fileOp, undefined);
});

test('pilot progress: media saved into the conversation outputs project gets a card and a file preview (OPEND-6755)', async () => {
  const events: AgentRunEvent[] = [];
  const jobs: PilotMediaJobUpdate[] = [];
  const translator = createPilotEventTranslator(event => { events.push(event); }, 'turn-1', undefined, {
    outputsFileUrl: path => `/outputs/${path}`,
    onMediaJobs: updates => { jobs.push(...updates); },
  });
  const media = (callId: string, text: string) =>
    ({ kind: 'settled', event: settled(callId, { type: 'tool', entryId: Number(callId), text, callId, name: 'generate_media', outcome: 'ok' }) });
  for (const update of [
    media('1', JSON.stringify({ path: '/workspace/projects/_outputs/assets/tree.png', projectPath: 'assets/tree.png', bytes: 2048, mimeType: 'image/png', kind: 'image' })),
    media('2', JSON.stringify({ path: '/workspace/projects/_outputs/../secret.png', bytes: 1, kind: 'image' })),
    media('3', JSON.stringify({ path: '/workspace/projects/game-a/assets/x.png', bytes: 1, kind: 'image' })),
    media('4', JSON.stringify({ path: 'assets/smoke/clip.mp4', bytes: 4096, mimeType: 'video/mp4', kind: 'video' })),
  ] as StreamUpdate[]) await translator.apply(update);
  const finished = events.filter(event => event.type === 'tool.finished') as Extract<AgentRunEvent, { type: 'tool.finished' }>[];
  assert.deepEqual(finished[0].fileOp, { action: 'create', path: 'assets/tree.png', binary: true, sizeBytes: 2048, previewUrl: '/outputs/assets/tree.png' });
  assert.equal(finished[1].fileOp, undefined);
  assert.equal(finished[2].fileOp, undefined);
  assert.deepEqual(finished[3].fileOp, { action: 'create', path: 'assets/smoke/clip.mp4', binary: true, sizeBytes: 4096 });
  const completed = jobs.filter(job => job.state === 'completed');
  assert.equal(completed.length, 2);
  assert.equal(completed[0].path, 'assets/tree.png');
  assert.equal(completed[0].previewUrl, '/outputs/assets/tree.png');
  assert.equal(completed[1].path, 'assets/smoke/clip.mp4');
  assert.equal(completed[1].previewUrl, '/outputs/assets/smoke/clip.mp4');
});

test('pilot progress: opendesign media jobs saved into the conversation outputs project get a card and a file preview (OPEND-6755)', async () => {
  const events: AgentRunEvent[] = [];
  const jobs: PilotMediaJobUpdate[] = [];
  const translator = createPilotEventTranslator(event => { events.push(event); }, 'turn-od', undefined, {
    outputsFileUrl: path => `/outputs/${path}`,
    onMediaJobs: updates => { jobs.push(...updates); },
  });
  // The job record Pilot reports once a mounted-project save completes: the sandbox path plus the project-relative path.
  const job = (id: string, state: string, file?: string) => ({
    id, requestId: `req-${id}`, state, phase: state, modality: 'image', capabilityId: 'text-to-image',
    ...(file ? { path: `/workspace/projects/_outputs/${file}`, projectPath: file, bytes: 115229, mimeType: 'image/jpeg' } : {}),
  });
  await translator.apply({ kind: 'settled', event: assistant('1', '', [
    { id: 'c-run', name: 'opendesign_capability_run', arguments: { requestId: 'req-tree', capabilityId: 'text-to-image', filename: 'assets/pixel_tree.jpg' } },
  ]) });
  await translator.apply({ kind: 'settled', event: settled('2', {
    type: 'tool', entryId: 2, callId: 'c-run', name: 'opendesign_capability_run', outcome: 'ok',
    text: JSON.stringify({ ok: true, job: { ...job('tree', 'queued'), outputRole: 'deliverable' } }),
  }) });
  const progress = { kind: 'media_job_progress', jobs: [job('tree', 'completed', 'assets/pixel_tree.jpg')] };
  await translator.apply({ kind: 'draft', text: '', reset: false, tools: [
    { callId: 'c-wait', name: 'opendesign_job_read', status: 'running', text: JSON.stringify(progress), details: progress },
  ] } as StreamUpdate);
  await translator.apply({ kind: 'settled', event: assistant('3', '', [
    { id: 'c-wait', name: 'opendesign_job_read', arguments: { action: 'wait_all', jobIds: ['tree', 'escape'] } },
  ]) });
  await translator.apply({ kind: 'settled', event: settled('4', {
    type: 'tool', entryId: 4, callId: 'c-wait', name: 'opendesign_job_read', outcome: 'ok',
    text: JSON.stringify({ ok: true, jobs: [job('tree', 'completed', 'assets/pixel_tree.jpg'), job('escape', 'completed', '../secret.jpg')] }),
  }) });

  const submitted = jobs.filter(update => update.submitted);
  assert.deepEqual(submitted.map(update => [update.jobId, update.outputRole]), [['tree', 'deliverable']]);
  const live = jobs.filter(update => update.id === 'tree' && update.state === 'completed');
  assert.deepEqual(live.map(update => [update.jobId, update.settledOk]), [['tree', undefined], ['tree', true]],
    'a live progress frame may show a preview before the successful settled receipt');
  assert.ok(live.length > 0, 'the completed job reaches the conversation');
  for (const update of live) {
    assert.equal(update.path, 'assets/pixel_tree.jpg');
    assert.equal(update.previewUrl, '/outputs/assets/pixel_tree.jpg');
  }
  const escaped = jobs.filter(update => update.id === 'escape');
  assert.ok(escaped.every(update => update.path === undefined && update.previewUrl === undefined));
  const waited = events.find(event => event.type === 'tool.finished' && event.callId === 'c-wait') as Extract<AgentRunEvent, { type: 'tool.finished' }>;
  assert.deepEqual(waited.fileOp, {
    action: 'create', path: 'assets/pixel_tree.jpg', binary: true, sizeBytes: 115229, previewUrl: '/outputs/assets/pixel_tree.jpg',
  });
});

test('pilot media policy: only denied media tool results with recognized codes are blocked (OPEND-6792)', async () => {
  const events: AgentRunEvent[] = [];
  const translator = createPilotEventTranslator(event => { events.push(event); }, 'turn-policy');
  const forbidSummary = 'Paid media generation is disabled for this message. No paid media request was sent.';
  const approvalUnavailableSummary = 'Paid media approval is temporarily unavailable. No paid media request was sent. If you accept charges, enable automatic media generation and choose Auto-approve tool runs (Always allow), or try again later.';
  const approvalExpiredSummary = 'Paid media confirmation timed out before approval. No charge was made—retry the request and click Approve on the confirmation card to continue.';
  const approvalDeclinedSummary = 'Paid media generation was declined. No paid media request was sent.';
  const cases = [
    { text: '[media_error:permission_denied] Paid_Media_Forbidden: blocked', name: 'generate_media', outcome: 'failed', blocked: true, summary: forbidSummary },
    { text: 'PAID_MEDIA_APPROVAL_UNAVAILABLE: blocked', name: 'generate_media', outcome: 'failed', blocked: true, summary: approvalUnavailableSummary },
    { text: '{"code":"paid_media_forbidden"}', name: 'generate_media', outcome: 'failed', blocked: true, summary: forbidSummary },
    { text: 'paid_media_forbidden: Paid media generation is disabled.', name: 'opendesign_capability_run', outcome: 'failed', blocked: true, summary: forbidSummary },
    { text: '[media_error:permission_denied] paid_media_forbidden: Paid media generation is disabled.', name: 'opendesign_capability_run', outcome: 'failed', blocked: true, summary: forbidSummary },
    { text: 'paid_media_approval_unavailable: Approval is not available yet.', name: 'opendesign_capability_run', outcome: 'failed', blocked: true, summary: approvalUnavailableSummary },
    { text: '[media_error:permission_denied] paid_media_approval_unavailable: Approval is not available yet.', name: 'opendesign_capability_run', outcome: 'failed', blocked: true, summary: approvalUnavailableSummary },
    { text: '[media_error:permission_denied] paid_media_approval_expired: The approval expired', name: 'opendesign_capability_run', outcome: 'failed', blocked: true, summary: approvalExpiredSummary },
    { text: '{"code":"paid_media_approval_expired","error":"The approval expired"}', name: 'opendesign_capability_run', outcome: 'failed', blocked: true, summary: approvalExpiredSummary },
    { text: '[media_error:permission_denied] The approval expired.', name: 'generate_media', outcome: 'failed', blocked: true, summary: approvalExpiredSummary },
    { text: '[media_error:permission_denied] paid_media_approval_declined: User declined', name: 'opendesign_capability_run', outcome: 'failed', blocked: true, summary: approvalDeclinedSummary },
    { text: 'paid_media_forbidden: Paid job mutation is disabled.', name: 'opendesign_job_write', outcome: 'failed', blocked: true, summary: forbidSummary },
    { text: '[media_error:permission_denied] paid_media_forbidden: Paid job mutation is disabled.', name: 'opendesign_job_write', outcome: 'failed', blocked: true, summary: forbidSummary },
    { text: 'paid_media_approval_unavailable: Approval is not available yet.', name: 'opendesign_job_write', outcome: 'failed', blocked: true, summary: approvalUnavailableSummary },
    { text: '[media_error:permission_denied] paid_media_approval_unavailable: Approval is not available yet.', name: 'opendesign_job_write', outcome: 'failed', blocked: true, summary: approvalUnavailableSummary },
    { text: '{"code":"paid_media_approval_unavailable"}', name: 'opendesign_job_write', outcome: 'failed', blocked: true, summary: approvalUnavailableSummary },
    { text: 'PAID_MEDIA_FORBIDDEN: unrelated tool', name: 'bash', outcome: 'failed', blocked: false },
    { text: 'PAID_MEDIA_FORBIDDEN: successful result', name: 'generate_media', outcome: 'ok', blocked: false },
    { text: 'paid_media_forbidden: successful result', name: 'opendesign_capability_run', outcome: 'ok', blocked: false },
    { text: '[media_error:insufficient_quota] Insufficient credits', name: 'generate_media', outcome: 'failed', blocked: false },
    { text: '[media_error:insufficient_quota] Insufficient credits', name: 'opendesign_capability_run', outcome: 'failed', blocked: false },
    { text: 'Unexpected error in text mentioning PAID_MEDIA_FORBIDDEN', name: 'generate_media', outcome: 'failed', blocked: false },
    { text: 'Unexpected error in text mentioning paid_media_forbidden', name: 'opendesign_capability_run', outcome: 'failed', blocked: false },
  ];
  for (const [index, item] of cases.entries()) {
    await translator.apply({ kind: 'settled', event: settled(String(index), {
      type: 'tool', callId: String(index), name: item.name, text: item.text, outcome: item.outcome,
    }) });
  }
  const finished = events.filter(event => event.type === 'tool.finished') as Extract<AgentRunEvent, { type: 'tool.finished' }>[];
  assert.deepEqual(finished.map(event => event.policyBlocked === true), cases.map(item => item.blocked));
  for (const [index, item] of cases.entries()) {
    if (item.summary) {
      assert.equal(finished[index].summary, item.summary, `case ${index} (${item.name})`);
    }
  }
});

test('tool card output preview: a missing output previews as empty, not as the text "undefined"', () => {
  assert.equal(previewJson(undefined), '');
  assert.equal(previewJson('undefined'), 'undefined');
  assert.equal(previewJson('plain text'), 'plain text');
  assert.equal(previewJson({ ok: true }), '{\n  "ok": true\n}');
  assert.equal(previewJson('abcdef', 3), 'abc\n…');
});

type FakeOptions = {
  stream: StreamUpdate[];
  /** The first subscription throws after streaming this many updates, as the SDK does when it gives up. */
  breakAfter?: number;
  history: SettledEvent[];
  finalCursor: string;
  /** How long the input takes to reach its final state. */
  finishMs?: number;
};

function fakeClient(options: FakeOptions) {
  const calls: string[] = [];
  const client = {
    sendInput() { throw new Error('The input has already been sent'); },
    getInput() { throw new Error('waitForInput supplies the final input state'); },
    async *events(_sessionId: string, { after, signal }: { after?: string | null; signal?: AbortSignal } = {}) {
      calls.push(`events after=${after ?? 'start'}`);
      const first = calls.filter(call => call.startsWith('events')).length === 1;
      // Pilot continues after the cursor; a new subscription starts with an empty reset draft.
      const updates = after
        ? [{ kind: 'draft', text: '', tools: [], reset: true } as StreamUpdate,
          ...options.stream.filter(update => update.kind === 'draft' || Number(update.event.cursor) > Number(after))]
        : options.stream;
      let index = 0;
      for (const update of updates) {
        if (first && options.breakAfter !== undefined && index === options.breakAfter) throw Object.assign(new Error('disconnected'), { code: 'stream_disconnected' });
        index += 1;
        yield update;
      }
      // Pilot keeps the stream open; wait until the reader lets go.
      await new Promise<void>(resolve => signal?.addEventListener('abort', () => resolve(), { once: true }));
    },
    async readHistory(_sessionId: string, { after }: { after?: string | null } = {}) {
      calls.push(`history after=${after ?? 'start'}`);
      const start = after ? options.history.findIndex(item => item.cursor === after) + 1 : 0;
      return { items: options.history.slice(start), next: null };
    },
    async waitForInput(_sessionId: string, requestId: string) {
      calls.push('wait');
      if (options.finishMs) await new Promise(resolve => setTimeout(resolve, options.finishMs));
      return { requestId, state: 'completed' as const, finalCursor: options.finalCursor, reason: null };
    },
  } satisfies PilotInputClient;
  return { client, calls };
}

const history = [assistant('1', 'Building the game.'), toolResult('2', 'c1', 'ok'), assistant('3', 'Done.')];

test('pilot progress: a completed turn shows the stream up to the final cursor', async () => {
  const shown: AgentRunEvent[] = [];
  const { client, calls } = fakeClient({ stream: history.map(event => ({ kind: 'settled', event })), history, finalCursor: '3' });
  const result = await followPilotTurn({
    client, sessionId: 's-1', requestId: 'og-turn:c:r', after: null, onEvent: event => { shown.push(event); },
    signal: new AbortController().signal, settleMs: 1000, log: () => {},
  });
  assert.equal(result.cursor, '3');
  assert.equal(result.final.state, 'completed');
  assert.deepEqual(calls.filter(call => call.startsWith('history')), [], 'nothing to fill in');
  assert.equal(shown.filter(event => event.type === 'message.complete').length, 2);
});

test('pilot progress: when the stream breaks, the rest is read from history without repeating events', async () => {
  const shown: AgentRunEvent[] = [];
  const { client, calls } = fakeClient({ stream: history.map(event => ({ kind: 'settled', event })), breakAfter: 1, history, finalCursor: '3' });
  const result = await followPilotTurn({
    client, sessionId: 's-1', requestId: 'og-turn:c:r', after: null, onEvent: event => { shown.push(event); },
    signal: new AbortController().signal, settleMs: 50, log: () => {},
  });
  assert.equal(result.cursor, '3');
  assert.ok(calls.includes('history after=1'), calls.join(', '));
  const completes = shown.filter(event => event.type === 'message.complete') as Extract<AgentRunEvent, { type: 'message.complete' }>[];
  assert.deepEqual(completes.map(event => event.text), ['Building the game.', 'Done.']);
  assert.equal(shown.filter(event => event.type === 'tool.finished').length, 1);
});

for (const { name, pages, expected } of [
  {
    name: 'applies the last page even when next is non-null and hasMore is false',
    pages: [{ items: [history[1]], next: '2', hasMore: false }],
    expected: ['2'],
  },
  {
    name: 'continues past a short legacy page and stops on an empty page with the same cursor',
    pages: [{ items: [history[1]], next: '2' }, { items: [], next: '2' }],
    expected: ['2'],
  },
  {
    name: 'stops at the final cursor within a page even when hasMore is true',
    pages: [
      { items: [history[1]], next: '2', hasMore: true },
      { items: [history[2], assistant('4', 'Next turn')], next: '4', hasMore: true },
    ],
    expected: ['2', '3'],
  },
  {
    name: 'stops when the server supplies no next cursor',
    pages: [{ items: [history[1]], next: null, hasMore: true }],
    expected: ['2'],
  },
  {
    name: 'stops on an empty page even when hasMore is true',
    pages: [{ items: [], next: '1', hasMore: true }],
    expected: [],
  },
]) {
  test(`pilot history: stream recovery ${name}`, async t => {
    const { client } = fakeClient({ stream: [], history, finalCursor: '3' });
    const requests: (string | null | undefined)[] = [];
    const shown: string[] = [];
    t.mock.method(client, 'readHistory', async (_id, { after }) => {
      requests.push(after);
      return pages[requests.length - 1];
    });
    const result = await followPilotTurn({
      client, sessionId: 's-1', requestId: 'og-turn:c:r', after: '1', onEvent: () => {},
      onProgress: cursor => { shown.push(cursor); }, signal: new AbortController().signal, settleMs: 0, log: () => {},
    });
    assert.deepEqual(requests, ['1', ...pages.slice(0, -1).map(page => page.next)]);
    assert.deepEqual(shown, expected);
    assert.equal(result.cursor, expected.at(-1) ?? '1');
  });
}

test('pilot history: stream recovery stops at 100 pages when the final cursor is still ahead', async t => {
  const { client } = fakeClient({ stream: [], history, finalCursor: '101' });
  const read = t.mock.method(client, 'readHistory', async (_id, { after }) => {
    const next = String(Number(after) + 1);
    return { items: [assistant(next, 'Working')], next, hasMore: true };
  });
  const result = await followPilotTurn({
    client, sessionId: 's-1', requestId: 'og-turn:c:r', after: null, onEvent: () => {},
    signal: new AbortController().signal, settleMs: 0, log: () => {},
  });
  assert.equal(read.mock.callCount(), 100);
  assert.equal(result.cursor, '100');
});

test('pilot progress: when the SDK gives up reconnecting, the turn subscribes again and keeps showing progress', async () => {
  const shown: AgentRunEvent[] = [];
  const logs: string[] = [];
  const { client, calls } = fakeClient({
    stream: history.map(event => ({ kind: 'settled', event })), breakAfter: 1, history, finalCursor: '3', finishMs: 150,
  });
  const result = await followPilotTurn({
    client, sessionId: 's-1', requestId: 'og-turn:c:r', after: null, onEvent: event => { shown.push(event); },
    signal: new AbortController().signal, settleMs: 1000, resubscribeMs: 10, log: message => { logs.push(message); },
  });
  assert.equal(result.cursor, '3');
  assert.ok(calls.includes('events after=1'), calls.join(', '));
  assert.deepEqual(calls.filter(call => call.startsWith('history')), [], 'the new subscription shows the rest before the turn ends');
  const completes = shown.filter(event => event.type === 'message.complete') as Extract<AgentRunEvent, { type: 'message.complete' }>[];
  assert.deepEqual(completes.map(event => event.text), ['Building the game.', 'Done.']);
  assert.equal(shown.filter(event => event.type === 'tool.finished').length, 1);
  assert.equal(logs.length, 1);
});

test('pilot progress: a reset in the middle of a reply replaces the shown text instead of repeating it', async () => {
  const events: AgentRunEvent[] = [];
  const translator = createPilotEventTranslator(event => { events.push(event); }, 'turn-1');
  // After reconnecting, Pilot sends an empty reset draft and then the reply's full text again.
  for (const update of [
    { kind: 'draft', text: 'Building', tools: [], reset: false },
    { kind: 'draft', text: '', tools: [], reset: true },
    { kind: 'draft', text: 'Building the game', tools: [], reset: false },
    { kind: 'draft', text: 'Building the game now', tools: [], reset: false },
  ] as StreamUpdate[]) await translator.apply(update);
  let shown = '';
  for (const event of events) {
    if (event.type === 'message.delta') shown += event.delta;
    if (event.type === 'message.complete') shown = event.text;
  }
  assert.equal(shown, 'Building the game now');
  assert.deepEqual(events.map(event => event.type), ['message.delta', 'message.complete', 'message.delta']);

  // A reset that already carries text replaces the reply as well, also when a resumed turn continues it.
  const resumed: AgentRunEvent[] = [];
  const picked = createPilotEventTranslator(event => { resumed.push(event); }, 'turn-2', { replies: 0, draft: 'Build' });
  await picked.apply({ kind: 'draft', text: 'Building', tools: [], reset: true });
  assert.deepEqual(resumed, [{ type: 'message.complete', messageId: 'pilot:turn-2:0', text: 'Building' }]);
});

test('pilot progress: without a known start the turn completes without reading events', async () => {
  const { client, calls } = fakeClient({ stream: [], history, finalCursor: '3' });
  const result = await followPilotTurn({
    client, sessionId: 's-1', requestId: 'og-turn:c:r', after: undefined, onEvent: () => {},
    signal: new AbortController().signal, settleMs: 50, log: () => {},
  });
  assert.equal(result.final.state, 'completed');
  assert.equal(result.cursor, null);
  assert.deepEqual(calls, ['wait']);
});

function fakeGames(project?: { projectId: string; filesDigest?: string }) {
  const recorded: { gameId: string; digest: string; playable: boolean; revision: string }[] = [];
  return {
    recorded,
    games: {
      withShelfDeliveryLock<T>(_gameId: string, check: () => Promise<T>) { return check(); },
      async shelfProject() { return project; },
      async recordShelfDelivery(gameId: string, digest: string, playable: boolean, revision: string) {
        recorded.push({ gameId, digest, playable, revision });
        return { title: 'Space Run' };
      },
    },
  };
}

const shelfWith = (paths: string[], fail = false) => ({
  async list() {
    if (fail) throw new Error('Shelf is unavailable');
    return { revision: 'r', entries: paths.map(path => ({ kind: 'file' as const, path, size: 10, etag: `e-${path}` })) };
  },
});

test('pilot delivery: changed files with the game page deliver; the same files again do not', async () => {
  const files = ['assets/ship.png', 'index.html'];
  const digest = shelfFilesDigest(files.map(path => ({ path, size: 10, etag: `e-${path}` })));
  const first = fakeGames({ projectId: 'p-1' });
  const delivered: string[] = [];
  const onDelivered = (revision: string) => { delivered.push(revision); };
  assert.equal(await checkPilotDelivery({ gameId: 'g', games: first.games, shelf: shelfWith(files), onDelivered }), 'delivered');
  assert.deepEqual(first.recorded, [{ gameId: 'g', digest, playable: true, revision: 'r' }]);

  const again = fakeGames({ projectId: 'p-1', filesDigest: digest });
  assert.equal(await checkPilotDelivery({ gameId: 'g', games: again.games, shelf: shelfWith(files), onDelivered }), 'unchanged');
  assert.deepEqual(delivered, ['r']);
  assert.deepEqual(again.recorded, []);

  // Attachments copied into the project before the turn are not game changes.
  const attached = fakeGames({ projectId: 'p-1', filesDigest: digest });
  const withAttachment = [`${SHELF_ATTACHMENTS_DIR}/u-1/hero.png`, ...files];
  assert.equal(await checkPilotDelivery({ gameId: 'g', games: attached.games, shelf: shelfWith(withAttachment) }), 'unchanged');
});

test('pilot delivery: a failed analytics observer cannot interrupt game delivery or cause an extra listing', async () => {
  const { games, recorded } = fakeGames({ projectId: 'p-1' });
  const shelf = shelfWith(['index.html']);
  let listings = 0;
  const result = await checkPilotDelivery({
    gameId: 'g', games,
    shelf: { async list() { listings++; return shelf.list(); } },
    onFiles() { throw new Error('Unavailable measurement'); },
  });
  assert.equal(result, 'delivered');
  assert.equal(listings, 1);
  assert.equal(recorded.length, 1);
});

test('pilot delivery: reads the revision Pilot committed this turn rather than the latest one', async () => {
  const listed: Array<string | undefined> = [];
  const shelf = {
    async list(request: { revision?: string }) {
      listed.push(request.revision);
      return { revision: request.revision ?? 'latest', entries: [{ kind: 'file' as const, path: 'index.html', size: 10, etag: 'e' }] };
    },
  };
  const pinned = fakeGames({ projectId: 'p-1' });
  assert.equal(await checkPilotDelivery({ gameId: 'g', games: pinned.games, shelf, revision: 'turn-7' }), 'delivered');
  assert.deepEqual(listed, ['turn-7']);
  assert.equal(pinned.recorded[0]?.revision, 'turn-7');

  // Shelf answering with another revision than the one asked for is not a delivery of that turn.
  const mismatched = fakeGames({ projectId: 'p-1' });
  const wrong = { async list() { return { revision: 'other', entries: [] }; } };
  assert.equal(await checkPilotDelivery({ gameId: 'g', games: mismatched.games, shelf: wrong, revision: 'turn-7' }), 'unreadable');
  assert.deepEqual(mismatched.recorded, []);
});

test('pilot delivery: a missing game page, an unreadable list and a game outside Shelf are not delivered', async () => {
  const noEntry = fakeGames({ projectId: 'p-1' });
  assert.equal(await checkPilotDelivery({ gameId: 'g', games: noEntry.games, shelf: shelfWith(['src/main.js']) }), 'no-entry');
  assert.equal(noEntry.recorded[0]?.playable, false);

  const unreadable = fakeGames({ projectId: 'p-1' });
  assert.equal(await checkPilotDelivery({ gameId: 'g', games: unreadable.games, shelf: shelfWith([], true) }), 'unreadable');
  assert.deepEqual(unreadable.recorded, [], 'the next turn compares again');

  assert.equal(await checkPilotDelivery({ gameId: 'g', games: fakeGames().games, shelf: shelfWith(['index.html']) }), 'not-in-shelf');
  assert.equal(await checkPilotDelivery({ gameId: 'g', games: fakeGames({ projectId: 'p-1' }).games, shelf: null }), 'unreadable');

  const unverified = fakeGames();
  unverified.games.shelfProject = async () => { throw Object.assign(new Error('Invalid workspace Shelf binding'), { status: 409 }); };
  assert.equal(await checkPilotDelivery({ gameId: 'g', games: unverified.games, shelf: shelfWith(['index.html']) }), 'unreadable');
  assert.deepEqual(unverified.recorded, []);
});

test('pilot delivery records the revision shared by every list page and rejects an unversioned listing', async () => {
  const { games, recorded } = fakeGames({ projectId: 'p-1' });
  const entry = { kind: 'file' as const, path: 'index.html', size: 1, etag: 'page' };
  const result = await checkPilotDelivery({ gameId: 'g', games, shelf: {
    async list({ revision, cursor }) {
      if (!cursor) return { revision: 'snapshot', entries: [], nextCursor: 'more' };
      assert.equal(revision, 'snapshot');
      return { revision, entries: [entry] };
    },
  } });
  assert.equal(result, 'delivered');
  assert.equal(recorded[0]?.revision, 'snapshot');
  assert.equal(await checkPilotDelivery({ gameId: 'g', games, shelf: {
    async list() { return { revision: '', entries: [entry] }; },
  } }), 'unreadable');
  assert.equal(recorded.length, 1);
});

test('pilot delivery: changed game media is handed to the library; unchanged files and library failures are not', async () => {
  const files = ['assets/ship.png', 'assets/theme.mp3', 'index.html', 'src/main.js'];
  const indexed: unknown[] = [];
  const indexLibrary = async (input: unknown) => { indexed.push(input); };
  assert.equal(await checkPilotDelivery({ gameId: 'g', games: fakeGames({ projectId: 'p-1' }).games, shelf: shelfWith(files), indexLibrary }), 'delivered');
  assert.deepEqual(indexed, [{
    projectId: 'p-1',
    revision: 'r',
    files: [
      { path: 'assets/ship.png', size: 10, etag: 'e-assets/ship.png' },
      { path: 'assets/theme.mp3', size: 10, etag: 'e-assets/theme.mp3' },
    ],
    source: 'game',
    game: { id: 'g', title: 'Space Run' },
  }]);

  const digest = shelfFilesDigest(files.map(path => ({ path, size: 10, etag: `e-${path}` })));
  await checkPilotDelivery({ gameId: 'g', games: fakeGames({ projectId: 'p-1', filesDigest: digest }).games, shelf: shelfWith(files), indexLibrary });
  assert.equal(indexed.length, 1, 'unchanged files are not indexed again');

  const logged: string[] = [];
  const result = await checkPilotDelivery({
    gameId: 'g', games: fakeGames({ projectId: 'p-1' }).games, shelf: shelfWith(files),
    indexLibrary: async () => { throw new Error('library down'); },
    log: message => { logged.push(message); },
  });
  assert.equal(result, 'delivered');
  assert.ok(logged.some(message => /library/.test(message)));
});

test('pilot progress: opendesign_capability_run, live ToolProgress.details, and opendesign_job_read wait_all stream live media jobs without leaking JSON titles', async () => {
  const events: AgentRunEvent[] = [];
  const mediaSnapshots: Array<{ source: string; jobs: PilotMediaJobUpdate[] }> = [];
  const translator = createPilotEventTranslator(
    event => { events.push(event); },
    'turn-media',
    undefined,
    {
      getGameId: () => 'g-1',
      onMediaJobs: (jobs, source) => { mediaSnapshots.push({ source, jobs: [...jobs] }); },
    },
  );

  const progressPayload = {
    kind: 'media_job_progress',
    jobs: [
      {
        id: 'job-img-1',
        requestId: 'req-img-1',
        state: 'running',
        phase: 'generating',
        modality: 'image',
        capabilityId: 'text-to-image',
        title: 'Hero sprite',
        targetFilename: 'assets/hero.png',
      },
    ],
  };

  await translator.apply({
    kind: 'settled',
    event: assistant('1', '', [{
      id: 'c-run',
      name: 'opendesign_capability_run',
      arguments: {
        requestId: 'req-img-1',
        capabilityId: 'text-to-image',
        modality: 'image',
        filename: 'assets/hero.png',
        prompt: 'Pixel knight hero',
      },
    }]),
  });

  await translator.apply({
    kind: 'settled',
    event: settled('2', {
      type: 'tool',
      entryId: 2,
      callId: 'c-run',
      name: 'opendesign_capability_run',
      outcome: 'ok',
      text: JSON.stringify({
        ok: true,
        job: {
          id: 'job-img-1',
          requestId: 'req-img-1',
          state: 'queued',
          phase: 'queued',
          modality: 'image',
          capabilityId: 'text-to-image',
          targetFilename: 'assets/hero.png',
        },
      }),
    }),
  });

  // Two identical progress drafts (structured details + NDJSON text) must emit only once and never expose JSON as tool title.
  const progressDraft = {
    kind: 'draft' as const,
    text: '',
    tools: [{
      callId: 'c-wait',
      name: 'opendesign_job_read',
      status: 'running' as const,
      text: `${JSON.stringify(progressPayload)}\n`,
      details: progressPayload,
    }],
    reset: false,
  };
  await translator.apply(progressDraft as StreamUpdate);
  await translator.apply(progressDraft as StreamUpdate);

  await translator.apply({
    kind: 'settled',
    event: assistant('3', '', [{
      id: 'c-wait',
      name: 'opendesign_job_read',
      arguments: { action: 'wait_all', jobIds: ['job-img-1', 'job-bgm-1'] },
    }]),
  });

  await translator.apply({
    kind: 'settled',
    event: settled('4', {
      type: 'tool',
      entryId: 4,
      callId: 'c-wait',
      name: 'opendesign_job_read',
      outcome: 'ok',
      text: JSON.stringify({
        ok: true,
        jobs: [
          {
            id: 'job-img-1',
            requestId: 'req-img-1',
            state: 'completed',
            phase: 'completed',
            modality: 'image',
            capabilityId: 'text-to-image',
            title: 'Hero sprite',
            path: 'assets/hero.png',
            bytes: 4096,
            mimeType: 'image/png',
          },
          {
            id: 'job-bgm-1',
            requestId: 'req-bgm-1',
            state: 'completed',
            phase: 'completed',
            modality: 'audio',
            capabilityId: 'music',
            title: 'Dungeon theme',
            path: 'assets/bgm.mp3',
            bytes: 12000,
            mimeType: 'audio/mpeg',
          },
        ],
      }),
    }),
  });

  const waitStarted = events.find(ev => ev.type === 'tool.started' && ev.callId === 'c-wait') as Extract<AgentRunEvent, { type: 'tool.started' }> | undefined;
  assert.ok(waitStarted);
  assert.equal(waitStarted.title, undefined, 'structured JSON progress text must not leak into the tool card title');

  const waitFinished = events.find(ev => ev.type === 'tool.finished' && ev.callId === 'c-wait') as Extract<AgentRunEvent, { type: 'tool.finished' }> | undefined;
  assert.ok(waitFinished);
  assert.equal(waitFinished.fileOp?.path, 'assets/hero.png');
  assert.equal(waitFinished.fileOp?.previewUrl, '/motion-api/games/g-1/play/assets/hero.png');
  assert.deepEqual(waitFinished.files?.map(f => [f.path, f.previewUrl]), [
    ['assets/hero.png', '/motion-api/games/g-1/play/assets/hero.png'],
    ['assets/bgm.mp3', undefined],
  ]);

  assert.equal(mediaSnapshots.filter(s => s.source === 'started').length, 1);
  assert.equal(mediaSnapshots.filter(s => s.source === 'progress').length, 1, 'identical progress snapshots are deduplicated');
  const finishedWait = mediaSnapshots.at(-1);
  assert.equal(finishedWait?.source, 'finished');
  assert.deepEqual(
    finishedWait?.jobs.map(j => [j.id, j.state, j.modality, j.previewUrl]),
    [
      ['job-img-1', 'completed', 'image', '/motion-api/games/g-1/play/assets/hero.png'],
      ['job-bgm-1', 'completed', 'audio', '/motion-api/games/g-1/play/assets/bgm.mp3'],
    ],
  );
});

test('pilot progress: mid-turn opendesign_project_write discovers gameId and NDJSON fallback + job_write update live media', async () => {
  const mediaSnapshots: Array<{ source: string; jobs: PilotMediaJobUpdate[] }> = [];
  const translator = createPilotEventTranslator(
    () => {},
    'turn-discover',
    undefined,
    {
      onMediaJobs: (jobs, source) => { mediaSnapshots.push({ source, jobs: [...jobs] }); },
    },
  );

  await translator.apply({
    kind: 'settled',
    event: assistant('1', '', [{
      id: 'c-create',
      name: 'opendesign_project_write',
      arguments: { studio: 'game', action: 'create', title: 'New Runner' },
    }]),
  });
  await translator.apply({
    kind: 'settled',
    event: settled('2', {
      type: 'tool',
      entryId: 2,
      callId: 'c-create',
      name: 'opendesign_project_write',
      outcome: 'ok',
      text: JSON.stringify({ game: { id: 'game-new', title: 'New Runner', status: 'draft' } }),
    }),
  });

  // Fallback NDJSON progress text without structured details.
  const line1 = JSON.stringify({ kind: 'media_job_progress', jobs: [{ id: 'j3d', state: 'queued', phase: 'queued', modality: '3d', targetFilename: 'assets/boss.glb' }] });
  const line2 = JSON.stringify({ kind: 'media_job_progress', jobs: [{ id: 'j3d', state: 'running', phase: 'base', modality: '3d', targetFilename: 'assets/boss.glb' }] });
  await translator.apply({
    kind: 'draft',
    text: '',
    tools: [{ callId: 'c-poll', name: 'opendesign_job_read', status: 'running', text: `${line1}\n${line2}` }],
    reset: false,
  });

  await translator.apply({
    kind: 'settled',
    event: assistant('3', '', [{
      id: 'c-cancel',
      name: 'opendesign_job_write',
      arguments: { action: 'cancel', jobId: 'j3d' },
    }]),
  });
  await translator.apply({
    kind: 'settled',
    event: settled('4', {
      type: 'tool',
      entryId: 4,
      callId: 'c-cancel',
      name: 'opendesign_job_write',
      outcome: 'ok',
      text: JSON.stringify({ ok: true, job: { id: 'j3d', state: 'cancelled', phase: 'cancelled', modality: '3d', path: 'assets/boss.glb' } }),
    }),
  });

  const progress = mediaSnapshots.find(s => s.source === 'progress');
  assert.equal(progress?.jobs[0]?.stage, 'base');
  const cancelled = mediaSnapshots.at(-1);
  assert.equal(cancelled?.source, 'finished');
  assert.equal(cancelled?.jobs[0]?.state, 'cancelled');
  assert.equal(cancelled?.jobs[0]?.previewUrl, '/motion-api/games/game-new/play/assets/boss.glb');
});

test('pilot delivery: excludes hidden dot-prefixed paths like .pilot-tmp from digest and library indexing', async () => {
  const baseFiles = ['assets/ship.png', 'index.html'];
  const withHidden = [...baseFiles, '.pilot-tmp/scratch.png', 'assets/.hidden/tmp.wav'];
  assert.equal(
    shelfFilesDigest(baseFiles.map(path => ({ path, size: 10, etag: `e-${path}` }))),
    shelfFilesDigest(withHidden.map(path => ({ path, size: 10, etag: `e-${path}` }))),
  );
  const indexed: Array<{ files: Array<{ path: string }> }> = [];
  assert.equal(
    await checkPilotDelivery({
      gameId: 'g',
      games: fakeGames({ projectId: 'p-1' }).games,
      shelf: shelfWith(withHidden),
      indexLibrary: async input => { indexed.push(input as { files: Array<{ path: string }> }); },
    }),
    'delivered',
  );
  assert.deepEqual(indexed[0]?.files.map(file => file.path), ['assets/ship.png']);
});

test('pilot progress: maps Pilot 3D rigging, retargeting, and 3d-world phases onto Studio live media stage labels', async () => {
  const mediaSnapshots: Array<{ source: string; jobs: PilotMediaJobUpdate[] }> = [];
  const translator = createPilotEventTranslator(
    () => {},
    'turn-3d-stages',
    undefined,
    {
      getGameId: () => 'g-3d',
      onMediaJobs: (jobs, source) => { mediaSnapshots.push({ source, jobs: [...jobs] }); },
    },
  );

  await translator.apply({
    kind: 'draft',
    text: '',
    tools: [{
      callId: 'c-wait-3d',
      name: 'opendesign_job_read',
      status: 'running',
      text: 'Waiting for 3D jobs',
      details: {
        kind: 'media_job_progress',
        jobs: [
          { id: 'j-rig', state: 'running', phase: 'rigging', modality: '3d', kind: '3d_generations', capabilityId: '3d-asset', targetFilename: 'assets/hero.glb' },
          { id: 'j-ret', state: 'running', phase: 'retargeting', modality: '3d', kind: '3d_generations', capabilityId: '3d-asset', targetFilename: 'assets/hero-walk.glb' },
          { id: 'j-world', state: 'running', phase: 'running', modality: '3d', kind: 'world_generations', capabilityId: '3d-world', targetFilename: 'assets/arena.spz' },
          { id: 'j-mesh', state: 'running', phase: 'running', modality: '3d', kind: '3d_generations', capabilityId: '3d-asset', targetFilename: 'assets/prop.glb' },
        ],
      },
    }],
    reset: false,
  } as StreamUpdate);

  const progress = mediaSnapshots.find(s => s.source === 'progress');
  assert.ok(progress);
  assert.deepEqual(
    progress.jobs.map(job => [job.id, job.modality, job.stage]),
    [
      ['j-rig', '3d', 'rig'],
      ['j-ret', '3d', 'retarget'],
      ['j-world', '3d', 'world'],
      ['j-mesh', '3d', 'base'],
    ],
  );
});

test('pilot delivery: notifies once when opendesign_present(artifact) fails with no delivered card (OPEND-6890)', () => {
  const presentTool = (status: 'failed' | 'completed', args: Record<string, unknown>, tool = 'opendesign_present') => ({
    role: 'tool' as const,
    text: `${tool}: ${status}`,
    toolEvent: {
      callId: `c-${status}`,
      tool,
      label: tool,
      status,
      inputPreview: JSON.stringify(args),
      startedAt: 1,
    },
  });

  // Failed game present with 0 delivered cards -> notify
  assert.equal(shouldNotifyPilotPresentFailure({
    turnMessages: [
      presentTool('failed', { target: 'artifact', studio: 'game', projectId: '_outputs' }),
    ],
    deliveredGameCount: 0,
    deliveredDesignCount: 0,
  }), true);

  // MCP-prefixed tool name also triggers
  assert.equal(shouldNotifyPilotPresentFailure({
    turnMessages: [
      presentTool('failed', { target: 'artifact', studio: 'game', projectId: '_outputs' }, 'mcp__opendesign__opendesign_present'),
    ],
    deliveredGameCount: 0,
    deliveredDesignCount: 0,
  }), true);

  // Multiple failed present calls in one turn still return true once; once notice is already present, returns false
  assert.equal(shouldNotifyPilotPresentFailure({
    turnMessages: [
      presentTool('failed', { target: 'artifact', studio: 'game', projectId: '_outputs' }),
      presentTool('failed', { target: 'artifact', studio: 'game', projectId: 'shelf-out-1' }),
      { role: 'assistant', text: PILOT_DELIVERY_NOTICES.presentFailed },
    ],
    deliveredGameCount: 0,
    deliveredDesignCount: 0,
  }), false);

  // Failed then self-healed (succeeded later in the same turn) -> do not notify
  assert.equal(shouldNotifyPilotPresentFailure({
    turnMessages: [
      presentTool('failed', { target: 'artifact', studio: 'game', projectId: '_outputs' }),
      presentTool('completed', { target: 'artifact', studio: 'game', projectId: 'game-1' }),
    ],
    deliveredGameCount: 0,
    deliveredDesignCount: 0,
  }), false);

  // Failed present but deliverPilotGame delivered a game card -> do not notify
  assert.equal(shouldNotifyPilotPresentFailure({
    turnMessages: [
      presentTool('failed', { target: 'artifact', studio: 'game', projectId: '_outputs' }),
    ],
    deliveredGameCount: 1,
    deliveredDesignCount: 0,
  }), false);

  // Failed workspace_surface present (not an artifact) -> do not notify
  assert.equal(shouldNotifyPilotPresentFailure({
    turnMessages: [
      presentTool('failed', { target: 'workspace_surface', surface: 'providers' }),
    ],
    deliveredGameCount: 0,
    deliveredDesignCount: 0,
  }), false);

  // Do not stack presentFailed on top of an existing no-entry or unreadable delivery notice
  for (const existing of [PILOT_DELIVERY_NOTICES['no-entry'], PILOT_DELIVERY_NOTICES.unreadable]) {
    assert.equal(shouldNotifyPilotPresentFailure({
      turnMessages: [
        presentTool('failed', { target: 'artifact', studio: 'game', projectId: '_outputs' }),
        { role: 'assistant', text: existing },
      ],
      deliveredGameCount: 0,
      deliveredDesignCount: 0,
    }), false);
  }

  // Persisted artifactId on a completed tool message suppresses presentFailed even after process restart
  assert.equal(shouldNotifyPilotPresentFailure({
    turnMessages: [
      presentTool('failed', { target: 'artifact', studio: 'design', projectId: '_outputs' }),
      {
        role: 'tool',
        text: 'opendesign_project_write: completed',
        toolEvent: {
          callId: 'c-create-design',
          tool: 'opendesign_project_write',
          label: 'opendesign_project_write',
          status: 'completed',
          artifactId: 'design:d-1',
          startedAt: 2,
        },
      },
    ],
    deliveredGameCount: 0,
    deliveredDesignCount: 0,
  }), false);
});

test('pilot delivery: falls back to error summary when resumed tool lost inputPreview args (OPEND-6890)', () => {
  assert.equal(shouldNotifyPilotPresentFailure({
    turnMessages: [{
      role: 'tool',
      text: 'opendesign_present: failed',
      toolEvent: {
        callId: 'c-resumed',
        tool: 'opendesign_present',
        label: 'opendesign_present',
        status: 'failed',
        inputPreview: '{}',
        summary: 'Game _outputs is not mounted in this conversation.',
        startedAt: 1,
      },
    }],
    deliveredGameCount: 0,
    deliveredDesignCount: 0,
  }), true);
});

test('pilot delivery: export-only workspace-file artifact does not suppress failed design present notice (OPEND-6890)', () => {
  assert.equal(shouldNotifyPilotPresentFailure({
    turnMessages: [
      {
        role: 'tool',
        text: 'opendesign_studio_action: completed',
        toolEvent: {
          callId: 'c-export',
          tool: 'opendesign_studio_action',
          label: 'Export design',
          status: 'completed',
          artifactId: 'workspace-file:export-1',
          startedAt: 1,
        },
      },
      {
        role: 'tool',
        text: 'opendesign_present: failed',
        toolEvent: {
          callId: 'c-present-design',
          tool: 'opendesign_present',
          label: 'opendesign_present',
          status: 'failed',
          inputPreview: JSON.stringify({ target: 'artifact', studio: 'design', projectId: '_outputs' }),
          startedAt: 2,
        },
      },
    ],
    deliveredGameCount: 0,
    deliveredDesignCount: 0,
    presentedArtifactIds: new Set(['workspace-file:export-1']),
  }), true);
});

test('pilot progress: propagates concurrency_limit queue metadata, MCP guidance, local ModelGateway two-hop requeue, and SuperAgent turn deadline renewal', async () => {
  const updates: PilotMediaJobUpdate[] = [];
  const translator = createPilotEventTranslator(() => {}, 'turn-queue-9', undefined, {
    onMediaJobs: batch => { updates.push(...batch); },
  });
  const progress = {
    kind: 'media_job_progress',
    jobs: [
      {
        id: 'vid-1',
        requestId: 'req-vid-1',
        state: 'running',
        phase: 'generating',
        modality: 'video',
        capabilityId: 'text-to-video',
      },
      {
        id: 'vid-5',
        requestId: 'req-vid-5',
        state: 'queued',
        phase: 'queued_busy',
        queueReason: 'concurrency_limit',
        concurrencyLimit: 4,
        modality: 'video',
        capabilityId: 'text-to-video',
      },
    ],
  };
  await translator.apply({
    kind: 'draft',
    text: '',
    reset: false,
    tools: [
      {
        callId: 'call-wait',
        name: 'opendesign_job_read',
        status: 'running',
        text: JSON.stringify(progress),
        details: progress,
      },
    ],
  } as StreamUpdate);

  const queuedUpdate = updates.find(item => item.id === 'vid-5');
  assert.ok(queuedUpdate);
  assert.equal(queuedUpdate.requestId, 'req-vid-5');
  assert.equal(queuedUpdate.state, 'queued');
  assert.equal(queuedUpdate.stage, 'queued_concurrency');
  assert.equal(queuedUpdate.queueReason, 'concurrency_limit');
  assert.equal(queuedUpdate.concurrencyLimit, 4);

  const concurrencyGuidance = busyQueueGuidanceForJob(
    {
      state: 'queued',
      phase: 'queued_busy',
      queueReason: 'concurrency_limit',
      nextAttemptAt: 100_000 + 8_000,
    },
    100_000,
  );
  assert.equal(concurrencyGuidance.queueReason, 'concurrency_limit');
  assert.equal(concurrencyGuidance.retryAfterSeconds, 8);
  assert.match(concurrencyGuidance.hint ?? '', /plan concurrency slots are full/i);

  const tmpStoreDir = await mkdtemp(path.join(os.tmpdir(), 'om-test-local-gw-'));
  try {
    const store = new WorkspaceStore(tmpStoreDir);
    const gw = new ModelGateway(store, { detect: async () => [] });
    try {
      const fakeAccountJob = {
        id: '44444444-4444-4444-8444-444444444444',
        modality: 'video',
        model: { id: 'account:happywan-lite', provider: 'account', modelId: 'happywan-lite', label: 'HappyWan', modality: 'video' },
      };
      const classifyBusy = (err: unknown, cur: unknown) =>
        (gw as unknown as {
          classifyBusyFailure: (job: unknown, error: unknown, current: unknown) => {
            isBusy: boolean;
            canRequeue: boolean;
            kind?: string;
            queueReason?: string;
          };
        }).classifyBusyFailure(fakeAccountJob, err, cur);

      for (const concurrencyCode of [
        'concurrency_limit',
        'concurrency_limit_exceeded',
        'video_concurrency_limit_exceeded',
        'media_concurrency_limit_exceeded',
        'image_concurrency_limit_exceeded',
        'audio_concurrency_limit_exceeded',
        'model_concurrency_limit_exceeded',
        'too_many_concurrent_tasks',
        'tier_limit_exceeded',
      ]) {
        const preSubmitConcurrency = classifyBusy(
          Object.assign(new Error(`Pre-submit ${concurrencyCode}`), {
            status: 429,
            upstreamCode: concurrencyCode,
          }),
          {},
        );
        assert.equal(preSubmitConcurrency.canRequeue, true, `pre-submit ${concurrencyCode} must queue`);
        assert.equal(preSubmitConcurrency.kind, 'pre_submit_busy');
        assert.equal(preSubmitConcurrency.queueReason, 'concurrency_limit');

        const asyncConcurrencyBusy = classifyBusy(
          Object.assign(new Error(`Async ${concurrencyCode}`), {
            status: 429,
            upstreamCode: concurrencyCode,
            remoteTerminal: true,
          }),
          { remoteId: 'amr_task_99', remoteTerminal: true },
        );
        assert.equal(asyncConcurrencyBusy.canRequeue, true, `remote terminal ${concurrencyCode} must queue`);
        assert.equal(asyncConcurrencyBusy.kind, 'remote_terminal_busy');
        assert.equal(asyncConcurrencyBusy.queueReason, 'concurrency_limit');

        // Also handles structured `code` / `errorCode` / nested `cause.upstreamCode` shapes symmetrically with cloud worker.
        const codeFieldConcurrency = classifyBusy(
          Object.assign(new Error(`Code field ${concurrencyCode}`), {
            status: 429,
            code: concurrencyCode,
          }),
          {},
        );
        assert.equal(codeFieldConcurrency.canRequeue, true, `code=${concurrencyCode} must queue`);
        assert.equal(codeFieldConcurrency.queueReason, 'concurrency_limit');

        const nestedCauseConcurrency = classifyBusy(
          Object.assign(new Error(`Nested cause ${concurrencyCode}`), {
            status: 429,
            cause: { upstreamCode: concurrencyCode },
          }),
          {},
        );
        assert.equal(nestedCauseConcurrency.canRequeue, true, `cause.upstreamCode=${concurrencyCode} must queue`);
        assert.equal(nestedCauseConcurrency.queueReason, 'concurrency_limit');
      }

      // `provider_concurrency_exceeded` is an upstream supplier capacity bottleneck: it MUST still requeue,
      // but under `server_busy` (bounded fault backoff, never user plan upgrade prompt).
      for (const status of [429, 503, undefined] as const) {
        const preSubmitSupplierBusy = classifyBusy(
          Object.assign(new Error('Upstream supplier concurrency full'), {
            ...(status !== undefined ? { status } : {}),
            upstreamCode: 'provider_concurrency_exceeded',
          }),
          {},
        );
        assert.equal(preSubmitSupplierBusy.canRequeue, true, `pre-submit provider_concurrency_exceeded (status=${String(status)}) must queue`);
        assert.equal(preSubmitSupplierBusy.kind, 'pre_submit_busy');
        assert.equal(preSubmitSupplierBusy.queueReason, 'server_busy');
      }
      const remoteSupplierBusy = classifyBusy(
        Object.assign(new Error('Async upstream supplier concurrency full'), {
          status: 429,
          upstreamCode: 'provider_concurrency_exceeded',
          remoteTerminal: true,
        }),
        { remoteId: 'amr_task_supplier_1', remoteTerminal: true },
      );
      assert.equal(remoteSupplierBusy.canRequeue, true);
      assert.equal(remoteSupplierBusy.kind, 'remote_terminal_busy');
      assert.equal(remoteSupplierBusy.queueReason, 'server_busy');

      for (const nonQueueableCode of [
        'model_limit_exceeded',
        'insufficient_balance',
        'quota_exceeded',
        'tier_model_not_entitled',
      ]) {
        const hardBlocked = classifyBusy(
          Object.assign(new Error(`Hard block ${nonQueueableCode}`), {
            status: 429,
            upstreamCode: nonQueueableCode,
          }),
          {},
        );
        assert.equal(hardBlocked.canRequeue, false, `${nonQueueableCode} must not queue`);
      }

      const reportedCap = () =>
        (gw as unknown as {
          reportedAccountConcurrencyLimit: (job?: { accountPlan?: string }) => number | undefined;
          defaultLaneConcurrency: (provider: string, job?: { accountPlan?: string }) => number;
        });
      // Account/plan concurrency metadata reports the real plan cap (10 for Go, 20 for Plus, 3 for Free)
      // rather than the local scheduler's 4-worker cap, and stays undefined when plan is unknown.
      assert.equal(reportedCap().defaultLaneConcurrency('account', { accountPlan: 'go' }), 4);
      assert.equal(reportedCap().reportedAccountConcurrencyLimit({ accountPlan: 'go' }), 10);
      assert.equal(reportedCap().reportedAccountConcurrencyLimit({ accountPlan: 'plus' }), 20);
      assert.equal(reportedCap().reportedAccountConcurrencyLimit({ accountPlan: 'free' }), 3);
      assert.equal(reportedCap().reportedAccountConcurrencyLimit({ accountPlan: 'unknown' }), undefined);
      assert.equal(reportedCap().reportedAccountConcurrencyLimit({}), undefined);
      gw.account.concurrencyLimit = () => 15;
      assert.equal(reportedCap().defaultLaneConcurrency('account', { accountPlan: 'plus' }), 4);
      assert.equal(reportedCap().reportedAccountConcurrencyLimit({ accountPlan: 'plus' }), 15);
    } finally {
      await gw.close();
    }

    const sa = new SuperAgentConversations(store, {} as never);
    const baseLimitMs = 20 * 60_000;
    const t0 = 1_700_000_000_000;
    const activeStub: Record<string, unknown> = {
      chat: { id: 'chat-lease-1' },
      stopped: false,
      deleted: false,
      turnStartedAt: t0,
      baseTurnLimitMs: baseLimitMs,
      turnDeadlineAt: t0 + baseLimitMs,
      timer: setTimeout(() => {}, 60_000),
    };
    (activeStub.timer as NodeJS.Timeout).unref?.();
    try {
      const renew = (now: number) =>
        (sa as unknown as {
          extendTurnDeadlineForMediaQueue: (
            active: Record<string, unknown>,
            allJobs: Array<{ state: string }>,
            nowMs: number,
          ) => void;
        }).extendTurnDeadlineForMediaQueue(activeStub, [{ state: 'running' }, { state: 'queued' }], now);

      renew(t0 + 15 * 60_000);
      assert.equal(activeStub.turnDeadlineAt, t0 + 25 * 60_000);

      renew(t0 + 35 * 60_000);
      assert.equal(activeStub.turnDeadlineAt, t0 + 40 * 60_000, 'wedged queue with 0 completions caps at +20m');

      // When media completions are actively landing within the last 10m, renew up to the 90m ceiling.
      activeStub.lastMediaCompletionAt = t0 + 38 * 60_000;
      renew(t0 + 39 * 60_000);
      assert.equal(activeStub.turnDeadlineAt, t0 + 49 * 60_000);

      activeStub.lastMediaCompletionAt = t0 + 83 * 60_000;
      renew(t0 + 85 * 60_000);
      assert.equal(activeStub.turnDeadlineAt, t0 + 90 * 60_000, 'active batch turn renewal caps at 90m total');

      // Default 60m base turn limit: wedged queue caps at 80m (+20m), active completions cap at 90m;
      // explicit 90m base turn limit: wedged queue never extends past 90m to 110m.
      const default60Stub: Record<string, unknown> = {
        chat: { id: 'chat-lease-60' },
        stopped: false,
        deleted: false,
        turnStartedAt: t0,
        baseTurnLimitMs: 60 * 60_000,
        turnDeadlineAt: t0 + 60 * 60_000,
        timer: setTimeout(() => {}, 60_000),
      };
      (default60Stub.timer as NodeJS.Timeout).unref?.();
      try {
        const renew60 = (now: number) =>
          (sa as unknown as {
            extendTurnDeadlineForMediaQueue: (
              active: Record<string, unknown>,
              allJobs: Array<{ state: string }>,
              nowMs: number,
            ) => void;
          }).extendTurnDeadlineForMediaQueue(default60Stub, [{ state: 'queued' }], now);
        renew60(t0 + 75 * 60_000);
        assert.equal(default60Stub.turnDeadlineAt, t0 + 80 * 60_000, '60m default base caps stalled queue at 80m');
        default60Stub.lastMediaCompletionAt = t0 + 82 * 60_000;
        renew60(t0 + 85 * 60_000);
        assert.equal(default60Stub.turnDeadlineAt, t0 + 90 * 60_000, '60m default base renews progressing queue to 90m');
      } finally {
        clearTimeout(default60Stub.timer as NodeJS.Timeout);
      }

      const explicit90Stub: Record<string, unknown> = {
        chat: { id: 'chat-lease-90' },
        stopped: false,
        deleted: false,
        turnStartedAt: t0,
        baseTurnLimitMs: 90 * 60_000,
        turnDeadlineAt: t0 + 90 * 60_000,
        timer: setTimeout(() => {}, 60_000),
      };
      (explicit90Stub.timer as NodeJS.Timeout).unref?.();
      try {
        (sa as unknown as {
          extendTurnDeadlineForMediaQueue: (
            active: Record<string, unknown>,
            allJobs: Array<{ state: string }>,
            nowMs: number,
          ) => void;
        }).extendTurnDeadlineForMediaQueue(explicit90Stub, [{ state: 'queued' }], t0 + 88 * 60_000);
        assert.equal(explicit90Stub.turnDeadlineAt, t0 + 90 * 60_000, '90m base never extends stalled queue to 110m');
      } finally {
        clearTimeout(explicit90Stub.timer as NodeJS.Timeout);
      }
    } finally {
      clearTimeout(activeStub.timer as NodeJS.Timeout);
    }
  } finally {
    await rm(tmpStoreDir, { recursive: true, force: true });
  }
});

test('TV output cards omit internal diagnostics on project, asset and one-hop reads', async () => {
  const events: AgentRunEvent[] = [];
  const translator = createPilotEventTranslator(event => { events.push(event); }, 'tv-read');
  const failure = { status: 'error', errorMessage: 'private TV diagnostic', errorCode: 'RATE_LIMITED' };
  for (const [index, name] of ['opendesign_project_read', 'opendesign_asset_read', 'mcp__od__opendesign_project_read'].entries()) {
    const text = JSON.stringify(index === 2
      ? { studio: 'tv', targetNode: { data: failure } }
      : { studio: 'tv', outputs: [{ ...failure, assets: [] }] });
    await translator.apply({ kind: 'settled', event: settled(String(index), {
      type: 'tool', callId: String(index), name, outcome: 'ok', text,
    }) });
  }
  const cards = events.filter(event => event.type === 'tool.finished');
  assert.equal(cards.length, 3);
  for (const card of cards) {
    assert.match(JSON.stringify(card), /RATE_LIMITED/);
    assert.doesNotMatch(JSON.stringify(card), /private TV diagnostic/);
  }
});

test('replaying a clipped TV card never displays a partial diagnostic or changes unrelated cards', () => {
  const preview = '{"studio":"tv","outputs":[{"errorMessage":"private TV diagnostic\n…';
  const toolEvent = { tool: 'opendesign_project_read', outputPreview: preview };
  const snapshot = { messages: [
    { role: 'tool', toolEvent },
    { role: 'tool', toolEvent: { tool: 'read_file', outputPreview: preview } },
  ] };
  const display = (SuperAgentConversations.prototype as unknown as {
    prepareLiveDisplaySnapshot(chat: typeof snapshot, live: boolean): typeof snapshot;
  }).prepareLiveDisplaySnapshot(snapshot, false);
  assert.doesNotMatch(JSON.stringify(display.messages[0]), /private TV diagnostic/);
  assert.equal(display.messages[1].toolEvent.outputPreview, preview);
  assert.equal(toolEvent.outputPreview, preview);
});

test('Pilot streams reasoning before work, reconciles resume and recovers short replies from history', async () => {
  const events: AgentRunEvent[] = [];
  const sink = (event: AgentRunEvent) => { events.push(event); };
  const translator = createPilotEventTranslator(sink, 'turn');
  const draft = (thinking?: string): StreamUpdate => ({ kind: 'draft', text: '', reset: true, tools: [], thinking });
  await translator.apply(draft('Plan'));
  await translator.apply(draft());
  await translator.apply(draft('Plan'));
  await translator.apply(draft('Plan A'));
  const resumed = createPilotEventTranslator(sink, 'turn', { replies: 0, draft: '', thinking: 'Plan A' });
  await resumed.apply(draft('Plan A'));
  await resumed.apply({ kind: 'settled', event: settled('1', { type: 'assistant', text: 'Steps', thinking: 'Plan A.', usage,
    calls: [{ id: 'c1', name: 'read', arguments: { path: 'index.html' } }] }) });
  await resumed.apply({ kind: 'settled', event: settled('2', { type: 'assistant', text: 'Done', thinking: 'Review', usage, calls: [] }) });
  assert.deepEqual(events.slice(0, 5).map(e => e.type), [
    'reasoning.delta', 'reasoning.delta', 'reasoning.complete', 'message.complete', 'tool.started',
  ]);
  assert.deepEqual(events.filter(e => e.type === 'reasoning.delta').map(e => e.delta), ['Plan', ' A']);
  assert.deepEqual(events.filter(e => e.type === 'reasoning.complete').map(e => [e.messageId, e.text]),
    [['pilot:turn:0', 'Plan A.'], ['pilot:turn:1', 'Review']]);
});

test('Pilot replaces revised reasoning and removes a discarded attempt before retry', async () => {
  const events: AgentRunEvent[] = [];
  const translator = createPilotEventTranslator(e => { events.push(e); }, 'retry');
  for (const thinking of ['Old', 'New']) {
    await translator.apply({ kind: 'draft', text: '', thinking, tools: [], reset: true });
  }
  await translator.apply({ kind: 'settled', event: settled('1', { type: 'discarded', outcome: 'error', usage }) });
  await translator.apply({ kind: 'settled', event: assistant('2', 'Done') });
  assert.deepEqual(events[1], { type: 'reasoning.delta', messageId: 'pilot:retry:0', delta: 'New', replace: true });
  assert.equal(events[2]?.type, 'reasoning.discard');
  assert.equal(events.filter(e => e.type === 'reasoning.complete').length, 0);
});

test('Pilot discard emits message.discard for streamed draft text so retries keep chronological order', async () => {
  const events: AgentRunEvent[] = [];
  const translator = createPilotEventTranslator(e => { events.push(e); }, 'retry-draft');
  await translator.apply({ kind: 'draft', text: '', thinking: 'Bad thought', tools: [], reset: true });
  await translator.apply({ kind: 'draft', text: 'Partial draft', thinking: 'Bad thought', thinkingComplete: true, tools: [], reset: false });
  await translator.apply({ kind: 'settled', event: settled('1', { type: 'discarded', outcome: 'error', usage }) });
  await translator.apply({ kind: 'draft', text: '', thinking: 'Retry thought', tools: [], reset: true });
  await translator.apply({ kind: 'settled', event: assistant('2', '', [{ id: 'c1', name: 'read', arguments: { path: 'a.ts' } }]) });
  assert.deepEqual(events.map(e => e.type), [
    'reasoning.delta',
    'reasoning.complete',
    'message.delta',
    'reasoning.discard',
    'message.discard',
    'reasoning.delta',
    'reasoning.discard',
    'tool.started',
    'usage.update',
  ]);
  assert.deepEqual(events[4], { type: 'message.discard', messageId: 'pilot:retry-draft:0' });
});

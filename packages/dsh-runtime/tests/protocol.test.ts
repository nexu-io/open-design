import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { PassThrough } from 'node:stream';
import { describe, test } from 'vitest';
import { identityFrame, modelsFrame, parseHostCommand } from '../src/protocol.js';
import { internals } from '../src/index.js';

describe('@open-design/dsh-runtime protocol', () => {
  test('declares a dsh profile bundle patch', () => {
    const manifest = JSON.parse(readFileSync(resolve('package.json'), 'utf8')) as {
      dsh?: { bundle?: { patch?: string } };
    };
    assert.equal(manifest.dsh?.bundle?.patch, './cordis.patch.yml');
    assert.match(readFileSync(resolve('cordis.patch.yml'), 'utf8'), /@open-design\/dsh-runtime/);
  });

  test('emits the strict probe identity', () => {
    assert.deepEqual(identityFrame('probe', 'test'), {
      v: 1,
      type: 'probe',
      runtime: 'open-design',
      protocol_version: 1,
      plugin_version: 'test',
      capabilities: {
        session_resume: true,
        session_cancel: true,
        structured_events: true,
        image_paths: true,
      },
    });
  });

  test('parses execute and cancel without retaining unknown fields', () => {
    assert.deepEqual(parseHostCommand({
      v: 1,
      type: 'execute',
      request_id: 'run-1',
      cwd: '/project',
      prompt: 'create',
      mcp_servers: [],
      ignored: 'value',
    }), {
      v: 1,
      type: 'execute',
      request_id: 'run-1',
      cwd: '/project',
      prompt: 'create',
      mcp_servers: [],
    });
    assert.deepEqual(parseHostCommand({ v: 1, type: 'cancel', request_id: 'run-1' }), {
      v: 1,
      type: 'cancel',
      request_id: 'run-1',
    });
  });

  test('preserves attached paths and rejects malformed image lists', () => {
    const command = { v: 1, type: 'execute', request_id: 'run-1', cwd: '/project', prompt: 'look', mcp_servers: [], image_paths: ['/project/a.png', '/project/b.jpg'] };
    assert.deepEqual(parseHostCommand(command), command);
    assert.throws(() => parseHostCommand({ ...command, image_paths: [''] }), /image paths/);
    assert.throws(() => parseHostCommand({ ...command, image_paths: [42] }), /image paths/);
  });

  test('emits a namespaced Harness model catalog', () => {
    assert.deepEqual(modelsFrame([{
      provider: 'deepseek-official',
      provider_name: 'DeepSeek',
      id: 'deepseek-v4-flash',
      name: 'DeepSeek-V4-Flash',
    }]), {
      v: 1,
      type: 'models',
      runtime: 'open-design',
      models: [{
        provider: 'deepseek-official',
        provider_name: 'DeepSeek',
        id: 'deepseek-v4-flash',
        name: 'DeepSeek-V4-Flash',
      }],
    });
  });

  test('keeps per-model reasoning metadata in the catalog', () => {
    assert.deepEqual(modelsFrame([{
      provider: 'deepseek-official',
      provider_name: 'DeepSeek',
      id: 'deepseek-v4-flash',
      name: 'DeepSeek-V4-Flash',
      reasoning_options: [
        { id: 'low', name: 'Low' },
        { id: 'high', name: 'High', default: true },
      ],
    }]).models[0]?.reasoning_options, [
      { id: 'low', name: 'Low' },
      { id: 'high', name: 'High', default: true },
    ]);
  });

  test('maps terminal reasons and nested tool output', () => {
    assert.equal(internals.resultStatus({ kind: 'completed' }), 'completed');
    assert.equal(internals.resultStatus({ kind: 'aborted', reason: { kind: 'user' } }), 'cancelled');
    assert.equal(internals.resultStatus({ kind: 'blocked' }), 'failed');
    assert.equal(internals.contentText([
      { type: 'text', text: 'one' },
      {
        type: 'tool-result',
        toolCallId: 'call-1' as never,
        content: [{ type: 'text', text: 'two' }],
      },
    ]), 'onetwo');
    assert.deepEqual(internals.terminalOutput(''), {});
    assert.deepEqual(internals.terminalOutput('done'), { output: 'done' });
  });

  test('normalizes every failed terminal reason to a wire error', () => {
    assert.deepEqual(internals.resultError({ kind: 'blocked' }), {
      code: 'DSH_PROFILE_TURN_BLOCKED',
      message: 'DeepSeek Harness blocked the turn before it completed.',
    });
    assert.deepEqual(internals.resultError({
      kind: 'error',
      error: new Error('provider unavailable') as never,
    }), {
      code: 'DSH_PROFILE_TURN_FAILED',
      message: 'provider unavailable',
    });
    assert.deepEqual(internals.resultError(undefined), {
      code: 'DSH_PROFILE_MISSING_TURN_END',
      message: 'DeepSeek Harness became idle without reporting how the turn ended.',
    });
    assert.equal(internals.resultError({ kind: 'completed' }), undefined);
    assert.equal(internals.resultError({ kind: 'aborted', reason: { kind: 'user' } }), undefined);
  });

  test('preserves structured Harness error facts without object coercion', () => {
    assert.deepEqual(internals.errorFacts({
      code: 'MISSING_CREDENTIAL',
      message: 'Configure a DeepSeek API key in Harness.',
    }, 'DSH_PROFILE_TURN_FAILED'), {
      code: 'MISSING_CREDENTIAL',
      message: 'Configure a DeepSeek API key in Harness.',
    });
    assert.deepEqual(internals.errorFacts({ code: 'UNKNOWN', detail: 'private provider data' }, 'fallback'), {
      code: 'UNKNOWN',
      message: 'DeepSeek Harness reported an execution error.',
    });
    assert.doesNotMatch(
      internals.errorFacts({ code: 'UNKNOWN' }, 'fallback').message,
      /\[object Object\]/,
    );
  });

  test('keeps a bounded process-exit fallback after managed profile shutdown', () => {
    const calls: string[] = [];
    let scheduled: (() => void) | undefined;
    internals.requestProfileExit(
      (code) => calls.push(`managed:${code}`),
      () => calls.push('forced'),
      (callback, delayMs) => {
        calls.push(`scheduled:${delayMs}`);
        scheduled = callback;
        return { unref: () => calls.push('unref') };
      },
    );

    assert.deepEqual(calls, ['managed:0', 'scheduled:1000', 'unref']);
    scheduled?.();
    assert.deepEqual(calls, ['managed:0', 'scheduled:1000', 'unref', 'forced']);
  });

  test('replays cancellation received before execute initializes its AbortController', async () => {
    let createSignal: AbortSignal | undefined;
    let disposeCalls = 0;
    const handle = {
      agent: {
        session: { seq: 0 },
        whenIdle: async () => {},
        followup: async () => {},
        cancel: () => {},
      },
      dispose: async () => { disposeCalls += 1; },
    };
    const ctx = {
      agentDefaultModel: {
        currentSelection: () => ({ provider: 'deepseek-official', model: 'deepseek-chat' }),
      },
      agents: {
        create: async ({ signal }: { signal: AbortSignal }) => {
          createSignal = signal;
          return handle;
        },
      },
      on: () => () => {},
      sessions: { flush: async () => {} },
    };
    const input = new PassThrough();
    const chunks: string[] = [];
    const exitCodes: number[] = [];
    const serving = internals.serve(
      ctx as never,
      { write: (chunk: string) => chunks.push(chunk) },
      (code) => exitCodes.push(code),
      input,
      (exit) => exit(0),
    );

    input.write(`${JSON.stringify({
      v: 1,
      type: 'cancel',
      request_id: 'run-handshake-cancel',
    })}\n`);
    input.write(`${JSON.stringify({
      v: 1,
      type: 'execute',
      request_id: 'run-handshake-cancel',
      cwd: '/project',
      prompt: 'do not start',
      mcp_servers: [],
    })}\n`);
    await serving;

    assert.equal(createSignal?.aborted, true);
    assert.equal(disposeCalls, 1);
    assert.deepEqual(exitCodes, [0]);
    const frames = chunks.map((chunk) => JSON.parse(chunk) as { type: string; status?: string });
    assert.equal(frames.at(-1)?.type, 'result');
    assert.equal(frames.at(-1)?.status, 'cancelled');
  });

  test('delivers admitted image references alongside the user text', async () => {
    const dir = mkdtempSync(resolve(tmpdir(), 'od-dsh-image-'));
    const file = resolve(dir, 'sample.png');
    const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lXcAAAAASUVORK5CYII=', 'base64');
    writeFileSync(file, bytes);
    const ref = { attachmentId: 'fixed-ref', mediaType: 'image/png', width: 1, height: 1, bytes: bytes.length };
    const messages: unknown[] = [];
    const frames: string[] = [];
    let sessionEvent: (session: { id: unknown }, event: unknown) => void = () => {};
    let saves = 0;
    const ctx = {
      agentDefaultModel: { currentSelection: () => ({ provider: 'deepseek-official', model: 'model' }) },
      agents: { create: async ({ sessionId }: { sessionId: unknown }) => ({
        agent: { session: { seq: 0 }, whenIdle: async () => {}, followup: async (message: unknown) => {
          messages.push(message);
          sessionEvent({ id: sessionId }, { seq: 1, type: 'turn/end', data: { reason: { kind: 'completed' } } });
        } },
        dispose: async () => {},
      }) },
      on: (_name: string, callback: typeof sessionEvent) => { sessionEvent = callback; return () => {}; },
      sessions: { flush: async () => {} },
      attachments: {
        imageLimits: { maxImageBytes: 1024, maxMessageImageBytes: 1024, maxImagesPerMessage: 1 },
        validateImage: async (input: { data: Uint8Array; mediaType: string }) => {
          assert.deepEqual(Buffer.from(input.data), bytes);
          assert.equal(input.mediaType, 'image/png');
        },
        saveImage: async () => { saves += 1; return ref; },
      },
    };
    try {
      const command = { v: 1 as const, type: 'execute' as const, request_id: 'image-run', cwd: dir, prompt: 'look',
        image_paths: [file], mcp_servers: [] };
      const output = { write: (chunk: string) => frames.push(chunk) };
      await internals.execute(ctx as never, command, output, () => {}, new AbortController().signal);
      assert.equal(messages.length, 1);
      assert.deepEqual((messages[0] as { content: unknown }).content, [
        { type: 'text', text: 'look' }, { type: 'image', attachment: ref },
      ]);
      assert.equal(JSON.parse(frames.at(-1)!).status, 'completed');
      assert.equal(saves, 1);
      // A second image exceeds the deployment's count limit; no partial message is sent.
      await internals.execute(ctx as never, { ...command, image_paths: [file, file] }, output, () => {}, new AbortController().signal);
      assert.equal(messages.length, 1);
      assert.equal(saves, 1);
      assert.equal(JSON.parse(frames.at(-1)!).status, 'failed');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('cancels a resumed request during restore without starting its follow-up turn', async () => {
    let finishRestore!: () => void;
    const restoring = new Promise<void>((resolveRestore) => { finishRestore = resolveRestore; });
    let followupCalls = 0;
    let disposeCalls = 0;
    const handle = {
      agent: {
        session: { seq: 7 },
        whenIdle: () => restoring,
        followup: async () => { followupCalls += 1; },
      },
      dispose: async () => { disposeCalls += 1; },
    };
    const ctx = {
      agentDefaultModel: {
        currentSelection: () => ({ provider: 'deepseek-official', model: 'deepseek-chat' }),
      },
      agents: {
        resume: async () => handle,
      },
      on: () => () => {},
      sessions: { flush: async () => {} },
    };
    const chunks: string[] = [];
    const abort = new AbortController();
    const execution = internals.execute(ctx as never, {
      v: 1,
      type: 'execute',
      request_id: 'run-restore-cancel',
      cwd: '/project',
      prompt: 'do not start',
      mcp_servers: [],
      resume_session_id: 'session-1',
    }, { write: (chunk: string) => chunks.push(chunk) }, () => {}, abort.signal);

    await Promise.resolve();
    abort.abort();
    finishRestore();
    await execution;

    assert.equal(followupCalls, 0);
    assert.equal(disposeCalls, 1);
    assert.deepEqual(chunks.map((chunk) => JSON.parse(chunk) as unknown), [
      {
        v: 1,
        type: 'session',
        request_id: 'run-restore-cancel',
        session_id: 'session-1',
        resumed: true,
      },
      {
        v: 1,
        type: 'result',
        request_id: 'run-restore-cancel',
        status: 'cancelled',
        session_id: 'session-1',
        resume_rejected: false,
      },
    ]);
  });

  test('cancellation remains authoritative while the active turn is being flushed', async () => {
    let idleCalls = 0;
    let notifyFlushStarted!: () => void;
    const flushStarted = new Promise<void>((resolveFlush) => { notifyFlushStarted = resolveFlush; });
    let finishFlush!: () => void;
    const flushFinished = new Promise<void>((resolveFlush) => { finishFlush = resolveFlush; });
    let disposeCalls = 0;
    const handle = {
      agent: {
        session: { seq: 0 },
        whenIdle: async () => { idleCalls += 1; },
        followup: async () => {},
      },
      dispose: async () => { disposeCalls += 1; },
    };
    const ctx = {
      agentDefaultModel: {
        currentSelection: () => ({ provider: 'deepseek-official', model: 'deepseek-chat' }),
      },
      agents: {
        create: async () => handle,
      },
      on: () => () => {},
      sessions: {
        flush: async () => {
          notifyFlushStarted();
          await flushFinished;
        },
      },
    };
    const chunks: string[] = [];
    const abort = new AbortController();
    const execution = internals.execute(ctx as never, {
      v: 1,
      type: 'execute',
      request_id: 'run-active-cancel',
      cwd: '/project',
      prompt: 'keep working',
      mcp_servers: [],
    }, { write: (chunk: string) => chunks.push(chunk) }, () => {}, abort.signal);

    await flushStarted;
    abort.abort();
    finishFlush();
    await execution;

    assert.equal(idleCalls, 2);
    assert.equal(disposeCalls, 1);
    const frames = chunks.map((chunk) => JSON.parse(chunk) as { type: string; status?: string; error?: unknown });
    assert.equal(frames.filter((frame) => frame.type === 'result').length, 1);
    assert.equal(frames.at(-1)?.status, 'cancelled');
    assert.equal(frames.at(-1)?.error, undefined);
  });
  test('maps the assembled DSH 0.3 assistant message to frames', () => {
    const chunks: string[] = [];
    const output = { write: (chunk: string) => { chunks.push(chunk); return true; } };
    const request = {
      v: 1, type: 'execute', request_id: 'run-1', cwd: '/project', prompt: 'hi', mcp_servers: [],
    } as never;
    internals.emitSessionEvent(output, request, 'deepseek-official', 'deepseek-v4-flash', {
      type: 'assistant/message',
      data: {
        message: {
          content: [
            { type: 'reasoning', text: 'plan' },
            { type: 'text', text: 'answer' },
          ],
        },
      },
    } as never);
    const frames = chunks.map((chunk) => JSON.parse(chunk) as { type: string; content?: string });
    assert.deepEqual(frames.map((frame) => frame.type), ['thinking', 'text']);
    assert.equal(frames[1]?.content, 'answer');
  });

  test('reads tool results from both DSH event layouts', () => {
    const chunks: string[] = [];
    const output = { write: (chunk: string) => { chunks.push(chunk); return true; } };
    const request = {
      v: 1, type: 'execute', request_id: 'run-1', cwd: '/project', prompt: 'hi', mcp_servers: [],
    } as never;
    internals.emitSessionEvent(output, request, 'deepseek-official', 'deepseek-v4-flash', {
      type: 'tool/result',
      data: {
        message: { toolCallId: 'call-new', isError: true, content: [{ type: 'text', text: 'boom' }] },
      },
    } as never);
    internals.emitSessionEvent(output, request, 'deepseek-official', 'deepseek-v4-flash', {
      type: 'tool/result',
      data: {
        message: {
          content: [{
            type: 'tool-result',
            toolCallId: 'call-old',
            content: [{ type: 'text', text: 'legacy' }],
            isError: false,
          }],
        },
      },
    } as never);
    const frames = chunks.map((chunk) => JSON.parse(chunk) as Record<string, unknown>);
    assert.deepEqual(frames, [
      {
        v: 1, type: 'tool_result', request_id: 'run-1',
        call_id: 'call-new', name: 'tool', output: 'boom', is_error: true,
      },
      {
        v: 1, type: 'tool_result', request_id: 'run-1',
        call_id: 'call-old', name: 'tool', output: 'legacy', is_error: false,
      },
    ]);
  });

  test('does not duplicate text when the host still streams chunks', () => {
    const chunks: string[] = [];
    const output = { write: (chunk: string) => { chunks.push(chunk); return true; } };
    const request = {
      v: 1, type: 'execute', request_id: 'run-1', cwd: '/project', prompt: 'hi', mcp_servers: [],
    } as never;
    internals.emitSessionEvent(output, request, 'deepseek-official', 'deepseek-v4-flash', {
      type: 'assistant/chunk',
      data: { chunk: { type: 'text-delta', text: 'ans' } },
    } as never);
    internals.emitSessionEvent(output, request, 'deepseek-official', 'deepseek-v4-flash', {
      type: 'assistant/message',
      data: { message: { content: [{ type: 'text', text: 'answer' }] } },
    } as never);
    const frames = chunks.map((chunk) => JSON.parse(chunk) as { type: string; content?: string });
    assert.deepEqual(frames, [
      { v: 1, type: 'text', request_id: 'run-1', content: 'ans' },
    ]);
  });


});

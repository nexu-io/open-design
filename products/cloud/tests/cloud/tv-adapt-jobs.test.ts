import assert from 'node:assert/strict';
import { it, type TestContext } from 'node:test';
import { ApiError } from '../../packages/opentv-studio/web/src/api/job-poll.ts';
import { draftTracker, pollCloudResult } from '../../packages/opentv-studio/web/src/api/cloudJobs.ts';

const ticket = { jobId: 'job', analysisId: 'source', runId: 'run', kind: 'adapt_analyze' };
const analysis = { id: 'source', suggestions: [{ id: 'idea' }], modelUsed: 'model' };
const draft = { analysisId: 'source', runId: 'run', shots: [{ index: 1 }] };
const session = { activeRunId: 'run', analysis, draft };
const success = { status: 'succeeded', runId: 'job' };
const signal = new AbortController().signal;

it('retrieves each completed adaptation from the submitted run without repeating the POST', async () => {
  for (const [kind, expected] of Object.entries({
    adapt_analyze: { analysis, reused: false },
    adapt_draft_script: { draft },
    adapt_replan: { draft },
    adapt_regenerate_suggestions: { suggestions: analysis.suggestions, modelUsed: analysis.modelUsed },
  })) {
    const paths: string[] = [];
    const value = await pollCloudResult(async <T>(path: string, init?: RequestInit) => {
      assert.equal(init?.method ?? 'GET', 'GET');
      assert.equal(init?.cache, 'no-store');
      paths.push(path);
      return [{ status: 'running' }, success, session][paths.length - 1] as T;
    }, { ...ticket, kind }, signal, 0);
    assert.deepEqual(paths, ['/generation/jobs/job', '/generation/jobs/job', '/remake/adapt/source?runId=run']);
    assert.deepEqual(value, expected);
  }
});

it('never substitutes an unrelated or missing draft', async () => {
  for (const detail of [
    { ...session, activeRunId: 'other' }, { ...session, analysis: { id: 'other' } },
    { ...session, draft: null }, { ...session, draft: { ...draft, runId: 'other' } },
  ]) {
    await assert.rejects(pollCloudResult(async <T>(path: string) => (path.startsWith('/generation') ? success : detail) as T,
      { ...ticket, kind: 'adapt_draft_script' }, signal), /Missing job result/);
  }
});

it('preserves inline responses and discards a session read after a workspace switch', async () => {
  for (const key of ['result', 'result_payload']) {
    assert.deepEqual(await pollCloudResult(async <T>(path: string) => {
      assert.equal(path, '/generation/jobs/job');
      return { ...success, [key]: { analysis } } as T;
    }, ticket, signal), { analysis });
  }
  const controller = new AbortController();
  await assert.rejects(pollCloudResult(async <T>(path: string) => {
    if (path.startsWith('/generation')) return success as T;
    controller.abort();
    return session as T;
  }, ticket, controller.signal), { name: 'AbortError' });
});

const draftJob = { ...ticket, kind: 'adapt_draft_script' };
function mockStorage(t: TestContext) {
  const old = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  const store = new Map<string, string>();
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key),
  } });
  t.after(() => {
    if (old) Object.defineProperty(globalThis, 'sessionStorage', old);
    else Reflect.deleteProperty(globalThis, 'sessionStorage');
  });
  return store;
}

it('retries transient status and result reads without replaying draft submission', async t => {
  const store = mockStorage(t);
  const paths: string[] = [];
  const tracker = draftTracker(async <T>(path: string, init?: RequestInit) => {
    assert.equal(init?.method ?? 'GET', 'GET');
    paths.push(path);
    if (paths.length === 1) throw new TypeError('offline');
    if (paths.length === 3) throw new ApiError('gateway', 502);
    return (paths.length === 2 ? success : session) as T;
  }, 'workspace', 'source', null, signal, 0);
  assert.deepEqual(await tracker.accept(draftJob), { draft });
  assert.deepEqual(paths, ['/generation/jobs/job', '/generation/jobs/job',
    '/remake/adapt/source?runId=run', '/remake/adapt/source?runId=run']);
  assert.equal(store.size, 0);
});

it('retains interrupted drafts and limits recovery to the same workspace, source and run', async t => {
  const store = mockStorage(t);
  let attempts = 0;
  const offline = draftTracker(async () => {
    attempts++;
    throw new TypeError('offline');
  }, 'workspace', 'source', 'original', signal, 0);
  await assert.rejects(offline.accept(draftJob)!, /offline/);
  assert.equal(attempts, 4);
  const recover = (ws: string, source: string, run: string) =>
    draftTracker(async <T>(path: string) => {
      assert.equal(path, '/generation/jobs/job');
      return { ...success, result: { draft } } as T;
    }, ws, source, run, signal, 0).resume();
  assert.equal(recover('other', 'source', 'original'), undefined);
  assert.equal(recover('workspace', 'other', 'original'), undefined);
  assert.equal(recover('workspace', 'source', 'other'), undefined);
  assert.deepEqual(await recover('workspace', 'source', 'original'), { draft });
  assert.equal(store.size, 0);
});

it('does not lose the ticket on workspace abort or accept another run, and clears terminal failures', async t => {
  const store = mockStorage(t);
  const controller = new AbortController();
  const interrupted = draftTracker(async <T>() => {
    controller.abort();
    return success as T;
  }, 'workspace', 'source', null, controller.signal, 0);
  await assert.rejects(interrupted.accept(draftJob)!, { name: 'AbortError' });
  const resume = (snapshot: unknown) => draftTracker(async <T>() => snapshot as T,
    'workspace', 'source', 'run', signal, 0).resume()!;
  await assert.rejects(resume({ ...success, result: { draft: { ...draft, runId: 'other' } } }), /Mismatched draft/);
  await assert.rejects(resume({ status: 'failed' }), { body: { code: 'GENERATION_FAILED' } });
  assert.equal(store.size, 0);
});

it('keeps safe adaptation error codes on terminal job failures without forwarding internal details', async () => {
  for (const errorCode of ['MODEL_TIMEOUT', 'INSUFFICIENT_BALANCE', 'VIDEO_RESTRICTED']) {
    const read = async <T>() => ({ status: 'failed', errorCode, raw: 'do not display' }) as T;
    await assert.rejects(pollCloudResult(read, ticket, signal), (error: unknown) => {
      assert.ok(error instanceof ApiError);
      assert.deepEqual(error.body, { code: errorCode });
      return true;
    });
  }
});

it('reads a generated portrait by the accepted material ID, never by display name or list order', async () => {
  const cast = { jobId: 'job', kind: 'adapt_cast_generate', itemId: 'cast-job', description: 'Actor', modelUsed: 'image' };
  const item = { name: 'Alex', kind: 'character', source: 'user', id: cast.itemId, materialId: cast.itemId, imageUrl: '/portrait' };
  const unrelated = { ...item, id: 'cast-other', materialId: 'cast-other' };
  const read = (items: unknown[]) => async <T>(path: string, init?: RequestInit) => {
    assert.equal(init?.cache, 'no-store');
    if (path === '/generation/jobs/job') return success as T;
    assert.equal(path, '/remake/library?itemId=cast-job');
    return { items } as T;
  };
  const result = await pollCloudResult<{ item: unknown; member: { createdAt: string }; modelUsed: string }>(
    read([unrelated, item]), cast, signal);
  assert.deepEqual(result.item, { ...item, prompt: 'Actor' });
  assert.equal(result.modelUsed, 'image');
  assert.deepEqual(result.member, { id: 'cast-job', libraryItemId: 'cast-job', description: 'Actor', name: 'Alex',
    source: 'generated', photoUrl: '/portrait', createdAt: result.member.createdAt });
  for (const invalid of [unrelated, { ...item, materialId: 'other' }, { ...item, imageUrl: null }]) {
    await assert.rejects(pollCloudResult(read([invalid]), cast, signal), /Missing job result/);
  }
  await assert.rejects(pollCloudResult(read([item]), { ...cast, itemId: 'cast-other' }, signal), /Missing job result/);
});

it('reads only the submitted shot proposal and discards either kind of result after a workspace switch', async () => {
  const revision = { ...ticket, kind: 'adapt_revise_shot' };
  const proposal = { summary: 'Look up', action: 'Nod', prompt: 'Close-up: Nod' };
  const read = (data: object) => async <T>(path: string) => {
    if (path === '/generation/jobs/job') return success as T;
    assert.equal(path, '/remake/adapt/source/runs/run/proposals/job');
    return { ...revision, proposal, ...data } as T;
  };
  assert.deepEqual(await pollCloudResult(read({}), revision, signal), { proposal });
  for (const invalid of [{ analysisId: 'other' }, { runId: 'other' }, { jobId: 'other' }, { proposal: {} }]) {
    await assert.rejects(pollCloudResult(read(invalid), revision, signal), /Missing job result/);
  }
  for (const job of [revision, { kind: 'adapt_cast_generate', itemId: 'cast-job', jobId: 'job' }]) {
    const change = new AbortController();
    await assert.rejects(pollCloudResult(async <T>(path: string) => {
      if (path.startsWith('/generation')) return success as T;
      change.abort();
      return {} as T;
    }, job, change.signal), { name: 'AbortError' });
  }
});

it('never forwards raw provider diagnostics for any failed Adapt operation', async () => {
  for (const kind of ['adapt_analyze', 'adapt_regenerate_suggestions', 'adapt_draft_script',
    'adapt_replan', 'adapt_revise_shot', 'adapt_cast_generate']) {
    for (const snapshot of [
      { status: 'failed', errorMessage: null },
      { job: { status: 'failed', errorCode: 'UNKNOWN_ID', errorMessage: '内部编号 incident-123' } },
    ]) {
      await assert.rejects(pollCloudResult(async <T>() => snapshot as T, { ...ticket, kind }, signal), error => {
        assert.ok(error instanceof ApiError);
        assert.doesNotMatch(error.message, /Job failed|incident|内部编号|UNKNOWN_ID/i);
        return true;
      });
    }
  }
});

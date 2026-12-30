import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it, type TestContext } from 'node:test';
import {
  CloudTurnError,
  cloudModelAcceptsImages,
  createCloudModelReader,
  guestPilotDirectory,
  listPublicCloudModels,
  normalizeModelList,
  pilotPickerDirectory,
  resetCloudModelCacheForTest,
  resolveCloudTurnModel,
  splitModelValue,
  type CloudModel,
} from '../gateway/cloud/pilot/models.ts';
import { createHttpLlmBrainPort } from '../src/personal-agent/llm-client.ts';
import { odiTurnModelId } from '../studio/src/motion/personal-agent/odiTurnModel.ts';
import { runtimeEnv } from '../shared/runtime-env.ts';
import { pilotPreviewModels } from '../gateway/cloud/pilot/preview-models.ts';
import { AgentRuntimeRegistry, cloudRuntimeDirectory } from '../gateway/agent-runtimes.ts';
import type { PilotAccess } from '../gateway/cloud/pilot/authorization.ts';
import { PILOT_AGENT_ID, PILOT_RUNTIME_ID } from '../shared/agent-runtimes.ts';

const HAIKU = { provider: 'vela', id: 'claude-haiku-5.5', label: 'Claude Haiku 5.5', default: true };
const SONNET = { provider: 'vela', id: 'claude-sonnet-5.5', label: 'Claude Sonnet 5.5', default: false };
const MODELS = normalizeModelList([HAIKU, SONNET]);
const quiet = <T>(run: () => Promise<T>) => {
  const warn = console.warn;
  console.warn = () => {};
  return run().finally(() => { console.warn = warn; });
};

describe('Odi cloud model routing', () => {
  it('Odi removes only the Pilot provider and leaves default model discovery to the gateway', () => {
    assert.equal(odiTurnModelId('vendor/org/model'), 'org/model');
    assert.equal(odiTurnModelId('plain-id'), 'plain-id');
    assert.equal(odiTurnModelId('default'), undefined);
    assert.equal(odiTurnModelId(), undefined);
  });

  it('Odi sends the public Pilot model ID to AMR Link for both replies and conversation summaries', async () => {
    const requests: Array<{ url: string; model: string }> = [];
    const brain = createHttpLlmBrainPort(
      () => ({
        protocol: 'openai', provider: 'amr', authMode: 'internal-token',
        baseUrl: 'https://link.example.test/v1', apiKey: 'test-token', model: 'fallback',
      }),
      async (url, init) => {
        requests.push({ url: String(url), model: JSON.parse(String(init?.body)).model });
        return Response.json({ choices: [{ message: { role: 'assistant', content: 'ok' } }] });
      },
      { cloudMode: true },
    );
    const [picked] = normalizeModelList([{ provider: 'anthropic', id: 'claude-sonnet-5.6' }]);
    assert.equal(picked?.value, 'anthropic/claude-sonnet-5.6');
    const request = {
      owner: { workspaceId: 'workspace', ownerId: 'user' },
      instructions: 'Reply briefly.',
      userText: 'Hello',
      preferredModel: odiTurnModelId(picked.value),
    };
    await brain.runTurn({
      ...request, contextBlock: '', history: [], tools: [],
      async executeTool() { throw new Error('Unexpected tool call'); },
    });
    await brain.summarize!(request);
    const expected = { url: 'https://link.example.test/v1/chat/completions', model: 'claude-sonnet-5.6' };
    assert.deepEqual(requests, [expected, expected]);
  });
});

describe('cloud model list', () => {
  it('builds one option per model and keeps a single default', () => {
    const models = normalizeModelList([SONNET, HAIKU, { ...SONNET, default: true }]);
    assert.deepEqual(models.map(model => [model.value, model.label, model.isDefault]), [
      ['vela/claude-sonnet-5.5', 'Claude Sonnet 5.5', false],
      ['vela/claude-haiku-5.5', 'Claude Haiku 5.5', true],
    ]);
  });

  it('defaults to the first model when Pilot marks none, and skips malformed entries', () => {
    const models = normalizeModelList([
      { provider: 'bad/provider', id: 'x', label: 'x' },
      { provider: 'vela', id: '', label: 'empty' },
      { provider: 'vela', id: 'a'.repeat(301) },
      { provider: 'vela', id: 'e2e-limit-model', label: 'e2e-limit-model' },
      { provider: 'vela', id: 'aimd-mock-probe', label: 'aimd-mock-probe' },
      null,
      { provider: 'vela', id: 'plain' },
      { ...SONNET, default: false },
    ]);
    assert.deepEqual(models.map(model => [model.value, model.label, model.isDefault]), [
      ['vela/plain', 'plain', true],
      ['vela/claude-sonnet-5.5', 'Claude Sonnet 5.5', false],
    ]);
  });

  it('splits stored values at the first slash only', () => {
    assert.deepEqual(splitModelValue('vela/org/model'), { provider: 'vela', id: 'org/model' });
    assert.equal(splitModelValue('no-slash'), null);
    assert.equal(splitModelValue('/model'), null);
    assert.equal(splitModelValue('vela/'), null);
  });

  it('asks Pilot on every read', async () => {
    let calls = 0;
    const read = createCloudModelReader(async () => { calls += 1; return { models: [HAIKU] }; });
    await read();
    await read();
    assert.equal(calls, 2);
  });

  it('keeps only the last successful result and uses it when Pilot cannot answer', async () => {
    const answers: Array<unknown[] | Error> = [[HAIKU], [SONNET], new Error('down')];
    const read = createCloudModelReader(async () => {
      const next = answers.shift()!;
      if (next instanceof Error) throw next;
      return { models: next };
    });
    assert.deepEqual((await read())?.map(model => model.id), ['claude-haiku-5.5']);
    assert.deepEqual((await read())?.map(model => model.id), ['claude-sonnet-5.5']);
    assert.deepEqual((await quiet(read))?.map(model => model.id), ['claude-sonnet-5.5']);
  });

  it('reports no list when Pilot fails before any success, including a slow answer', async () => {
    assert.equal(await quiet(createCloudModelReader(async () => { throw new Error('down'); })), null);
    const slow = (signal: AbortSignal) => new Promise<{ models: unknown }>((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason));
    });
    const started = Date.now();
    assert.equal(await quiet(createCloudModelReader(slow, 30)), null);
    assert.ok(Date.now() - started < 1_000);
  });
});

describe('cloud runtime directory', () => {
  it('lists each reviewed provider/model once with a paid plan', () => {
    const keys = pilotPreviewModels.map(({ provider, id }) => `${provider}/${id}`);
    assert.equal(new Set(keys).size, keys.length);
    assert.deepEqual(new Set(pilotPreviewModels.map(row => row.minPlan)), new Set(['go', 'plus', 'pro']));
  });

  it('offers only Pilot, with every model as an option of one Agent', () => {
    const directory = cloudRuntimeDirectory(MODELS, 'https://app.example.test');
    assert.equal(directory.deploymentMode, 'cloud');
    assert.equal(directory.localDirectAvailable, false);
    assert.equal(directory.defaultRuntimeId, PILOT_RUNTIME_ID);
    assert.equal(directory.runtimes.length, 1);
    const [pilot] = directory.runtimes;
    assert.equal(pilot!.status, 'online');
    assert.deepEqual(pilot!.runnableAgentIds, [PILOT_AGENT_ID]);
    assert.deepEqual(pilot!.agents[0]!.models.map(model => [model.id, model.label, model.default ?? false]), [
      ['vela/claude-haiku-5.5', 'Claude Haiku 5.5', true],
      ['vela/claude-sonnet-5.5', 'Claude Sonnet 5.5', false],
    ]);
  });

  it('reports Pilot offline when the list is unavailable or empty', () => {
    for (const models of [null, []]) {
      const [pilot] = cloudRuntimeDirectory(models, 'https://app.example.test').runtimes;
      assert.equal(pilot!.status, 'offline');
      assert.deepEqual(pilot!.runnableAgentIds, []);
    }
  });
});

describe('cloud turn model', () => {
  const load = (models: CloudModel[] | null) => async () => models;
  const rejects = (promise: Promise<unknown>, status: number, code: string) =>
    assert.rejects(promise, (error: unknown) => error instanceof CloudTurnError && error.status === status && error.code === code);

  it('records the concrete default model instead of "default"', async () => {
    assert.equal(await resolveCloudTurnModel({}, { model: 'default' }, PILOT_RUNTIME_ID, load(MODELS)), 'vela/claude-haiku-5.5');
    assert.equal(await resolveCloudTurnModel({}, {}, PILOT_RUNTIME_ID, load(MODELS)), 'vela/claude-haiku-5.5');
  });

  it('resolves a retired automatic choice on an unstarted chat while honoring explicit requests', async () => {
    const chat = { model: 'deepseek/deepseek-v4-flash' };
    const current = normalizeModelList([{ provider: 'deepseek', id: 'deepseek-v4.1-flash', default: true }]);
    assert.equal(await resolveCloudTurnModel(chat, { model: 'default' }, PILOT_RUNTIME_ID, load(current)), current[0]!.value);
    await rejects(resolveCloudTurnModel(chat, { model: chat.model }, PILOT_RUNTIME_ID, load(current)), 400, 'MODEL_UNAVAILABLE');
    assert.equal(await resolveCloudTurnModel({ ...chat, threadId: 'started' }, { model: 'default' }, PILOT_RUNTIME_ID, load(current)), chat.model);
  });

  it('accepts a listed model and moves a request for this computer to Pilot', async () => {
    assert.equal(
      await resolveCloudTurnModel({}, { runtimeId: 'local', model: 'vela/claude-sonnet-5.5' }, PILOT_RUNTIME_ID, load(MODELS)),
      'vela/claude-sonnet-5.5',
    );
  });

  it('refuses bridge machines and other services', async () => {
    await rejects(resolveCloudTurnModel({}, { runtimeId: 'bridge:abc' }, PILOT_RUNTIME_ID, load(MODELS)), 403, 'RUNTIME_NOT_AVAILABLE');
    await rejects(resolveCloudTurnModel({}, { runtimeId: 'service:custom' }, PILOT_RUNTIME_ID, load(MODELS)), 403, 'RUNTIME_NOT_AVAILABLE');
  });

  it('refuses a model that is not in the list', async () => {
    await rejects(resolveCloudTurnModel({}, { model: 'vela/retired' }, PILOT_RUNTIME_ID, load(MODELS)), 400, 'MODEL_UNAVAILABLE');
  });

  for (const [action, chat, input] of [
    ['starting a chat', {}, {}],
    ['switching models', { threadId: 'session-1', model: 'vela/claude-haiku-5.5' }, { model: 'vela/claude-sonnet-5.5' }],
  ] as const) {
    it(`distinguishes an empty plan from a catalog failure when ${action}`, async () => {
      await rejects(resolveCloudTurnModel(chat, input, PILOT_RUNTIME_ID, load(null)), 503, 'CLOUD_MODELS_UNAVAILABLE');
      await assert.rejects(resolveCloudTurnModel(chat, input, PILOT_RUNTIME_ID, load([])), {
        name: 'CloudTurnError',
        status: 400,
        code: 'MODEL_UNAVAILABLE',
        message: 'No cloud models on your current plan.',
      });
    });
  }

  it('allows switching to another listed model once the conversation has a Pilot session without MODEL_LOCKED', async () => {
    const chat = { runtimeId: PILOT_RUNTIME_ID, model: 'vela/claude-haiku-5.5', threadId: 'session-1' };
    let calls = 0;
    const loader = async () => { calls += 1; return MODELS; };
    assert.equal(await resolveCloudTurnModel(chat, { model: 'default' }, PILOT_RUNTIME_ID, loader), 'vela/claude-haiku-5.5');
    assert.equal(await resolveCloudTurnModel(chat, { model: 'vela/claude-haiku-5.5' }, PILOT_RUNTIME_ID, loader), 'vela/claude-haiku-5.5');
    assert.equal(calls, 0);
    assert.equal(await resolveCloudTurnModel(chat, { model: 'vela/claude-sonnet-5.5' }, PILOT_RUNTIME_ID, loader), 'vela/claude-sonnet-5.5');
    assert.equal(calls, 1);
    await rejects(resolveCloudTurnModel(chat, { model: 'vela/retired' }, PILOT_RUNTIME_ID, loader), 400, 'MODEL_UNAVAILABLE');
    assert.equal(calls, 2);

    // An idle model switch updates `chat.model` before the session record changes: opening the next turn
    // still checks the caller's model list even when `input.model` is omitted or `'default'`.
    const idleSwitched = {
      runtimeId: PILOT_RUNTIME_ID,
      model: 'vela/claude-sonnet-5.5',
      threadId: 'session-1',
      remote: { session: { modelProvider: 'vela', modelId: 'claude-haiku-5.5' } },
    };
    assert.equal(await resolveCloudTurnModel(idleSwitched, { model: 'default' }, PILOT_RUNTIME_ID, loader), 'vela/claude-sonnet-5.5');
    assert.equal(calls, 3);
    await rejects(
      resolveCloudTurnModel(idleSwitched, {}, PILOT_RUNTIME_ID, load(normalizeModelList([HAIKU]))),
      400,
      'MODEL_UNAVAILABLE',
    );
  });

  it('lets the user pick again when no session was created yet', async () => {
    const chat = { runtimeId: PILOT_RUNTIME_ID, model: 'vela/claude-haiku-5.5' };
    assert.equal(await resolveCloudTurnModel(chat, { model: 'vela/claude-sonnet-5.5' }, PILOT_RUNTIME_ID, load(MODELS)), 'vela/claude-sonnet-5.5');
  });
});

describe('cloud model image input', () => {
  it('reads whether a model takes images from Pilot\'s input modalities; a model without them takes text only', async () => {
    const client = {
      async listModels() {
        return { models: [{ ...HAIKU, inputModalities: ['text' as const, 'image' as const] }, SONNET] };
      },
    };
    assert.equal(await cloudModelAcceptsImages(client, 'vela/claude-haiku-5.5'), true);
    assert.equal(await cloudModelAcceptsImages(client, 'vela/claude-sonnet-5.5'), false);
    assert.equal(await cloudModelAcceptsImages(client, 'vela/missing'), false);
    assert.equal(await cloudModelAcceptsImages(client, 'not-a-model-value'), false);
  });
});

describe('public cloud model catalog and fallback', () => {
  function setupPickerCatalog(t: TestContext) {
    const env = runtimeEnv.source;
    const saved = env.PILOT_URLS;
    env.PILOT_URLS = 'https://pilot.example.test';
    resetCloudModelCacheForTest();
    t.after(() => {
      resetCloudModelCacheForTest();
      if (saved === undefined) delete env.PILOT_URLS;
      else env.PILOT_URLS = saved;
    });
    return env;
  }

  it('shares only the public picker catalog for 60 seconds and retains it on timeout', async t => {
    const env = setupPickerCatalog(t);
    let now = Date.now();
    t.mock.method(Date, 'now', () => now);
    let down = true;
    let reads = 0;
    const [first, second] = pilotPreviewModels;
    t.mock.method(globalThis, 'fetch', async () => {
      reads++;
      if (down) throw new DOMException('Timed out', 'TimeoutError');
      return Response.json({ models: [first, { ...second, label: 'Revision ' + reads }] });
    });
    const read = async (grant = first) => {
      const dir = await pilotPickerDirectory(normalizeModelList([grant]), '', 'signed-in');
      return dir.runtimes[0].agents[0];
    };
    const cold = await quiet(read);
    assert.equal(cold.previewModels, undefined);
    assert.equal(cold.models[0].id, first.provider + '/' + first.id);
    assert.equal(reads, 1);
    now += 4_999;
    assert.deepEqual(await quiet(read), cold);
    assert.equal(reads, 1, 'a cold failure also starts the retry cooldown');
    now++;
    down = false;
    const [a, b] = await Promise.all([read(), read(second)]);
    assert.equal(reads, 2);
    assert.equal(a.previewModels?.[0].id, second.id);
    assert.equal(b.previewModels?.[0].id, first.id);
    now += 59_999;
    assert.deepEqual(await read(), a);
    assert.equal(reads, 2);
    now++;
    assert.equal((await read()).previewModels?.[0].label, 'Revision 3');
    down = true;
    now += 60_000;
    assert.equal((await quiet(read)).previewModels?.[0].label, 'Revision 3');
    assert.equal(reads, 4);
    env.PILOT_URLS = 'https://other.example.test';
    assert.equal((await quiet(read)).previewModels, undefined);
    assert.equal(reads, 5);
  });

  it('bounds picker fallback by the last success across grants, cooldowns and recovery', async t => {
    setupPickerCatalog(t);
    let now = 0;
    let reads = 0;
    let down = false;
    t.mock.method(Date, 'now', () => now);
    const grants = pilotPreviewModels.slice(0, 2);
    t.mock.method(globalThis, 'fetch', async () => {
      reads++;
      if (down) throw new DOMException('Timed out', 'TimeoutError');
      return Response.json({ models: grants.map(model => ({ ...model, label: 'Version ' + reads })) });
    });
    const both = () => Promise.all(grants.map(async grant => {
      const dir = await pilotPickerDirectory(normalizeModelList([grant]), '', 'signed-in');
      assert.equal(dir.runtimes[0].status, 'online');
      const agent = dir.runtimes[0].agents[0];
      assert.deepEqual(agent.models.map(model => model.id), [grant.provider + '/' + grant.id]);
      return agent.previewModels;
    }));
    const initial = await both();
    const unavailable = (await pilotPickerDirectory(null, '', 'signed-in')).runtimes[0];
    assert.equal(unavailable.status, 'offline');
    assert.deepEqual(unavailable.agents[0].models, []);
    assert.equal(unavailable.agents[0].previewModels, undefined);
    assert.equal(reads, 1);
    assert.deepEqual(initial.map(rows => rows?.[0].id), [grants[1].id, grants[0].id]);
    down = true;
    now = 29 * 60_000;
    assert.deepEqual(await quiet(both), initial);
    assert.equal(reads, 2);
    now = 30 * 60_000 - 1;
    assert.deepEqual(await quiet(both), initial);
    now += 2;
    assert.deepEqual(await quiet(both), [undefined, undefined]);
    assert.equal(reads, 3, 'the cooldown must not extend stale previews');
    now += 5_000;
    assert.deepEqual(await quiet(both), [undefined, undefined]);
    assert.equal(reads, 4);
    down = false;
    now += 5_000;
    const restored = await both();
    assert.deepEqual(restored.map(rows => rows?.[0].id), [grants[1].id, grants[0].id]);
    assert.deepEqual(restored.map(rows => rows?.[0].label), ['Version 5', 'Version 5']);
    assert.equal(reads, 5);
  });

  it('expires guest and signed-in locks together while retaining cached Free models', async t => {
    setupPickerCatalog(t);
    let now = Date.now();
    t.mock.method(Date, 'now', () => now);
    const free = ['deepseek-v4.1-flash', 'deepseek-v4.1-flash-1214'].map(id => ({ provider: 'deepseek', id }));
    let down = false;
    t.mock.method(globalThis, 'fetch', async () => down
      ? new Response(null, { status: 503 })
      : Response.json({ models: [...pilotPreviewModels, ...free] }));
    const guest = async () => (await quiet(() => guestPilotDirectory(''))).runtimes[0].agents[0];
    const signed = async () => (await quiet(() => pilotPickerDirectory(normalizeModelList(free), '', 'signed-in'))).runtimes[0].agents[0];
    const warm = await guest();
    assert.ok(warm.previewModels?.length);
    down = true;
    now += 30 * 60_000 - 1;
    assert.deepEqual((await guest()).previewModels, warm.previewModels);
    assert.deepEqual((await signed()).previewModels, warm.previewModels);
    now++;
    const stale = await guest();
    assert.equal(stale.previewModels, undefined);
    assert.equal((await signed()).previewModels, undefined);
    assert.deepEqual(stale.models.map(m => m.id), free.map(m => m.provider + '/' + m.id));
    assert.equal(stale.models[0].default, true);
  });

  it('excludes non-text Free output from guest choices and never fills missing grants', async t => {
    setupPickerCatalog(t);
    const first = { provider: 'deepseek', id: 'deepseek-v4.1-flash', default: true };
    const second = { provider: 'deepseek', id: 'deepseek-v4.1-flash-1214' };
    const models = [{ ...first, outputModalities: ['image'] }, second];
    t.mock.method(globalThis, 'fetch', async () => Response.json({ models }));
    const guest = (await guestPilotDirectory('')).runtimes[0].agents[0];
    assert.deepEqual(guest.models.map(m => m.id), ['deepseek/' + second.id]);
    assert.equal(guest.models[0].default, true);
    const signed = (await pilotPickerDirectory(normalizeModelList([first]), '', 'signed-in')).runtimes[0].agents[0];
    assert.deepEqual(signed.models.map(m => m.id), ['deepseek/' + first.id]);
  });

  it('never includes a signed-in grant in previewModels', async t => {
    setupPickerCatalog(t);
    t.mock.method(globalThis, 'fetch', async () => Response.json({ models: pilotPreviewModels }));
    const [granted, ...locked] = pilotPreviewModels;
    const agent = (await pilotPickerDirectory(normalizeModelList([granted]), '', 'signed-in')).runtimes[0].agents[0];
    assert.deepEqual(agent.models.map(m => m.id), [granted.provider + '/' + granted.id]);
    assert.deepEqual(agent.previewModels?.map(({ provider, id }) => [provider, id]), locked.map(m => [m.provider, m.id]));
  });

  it('keeps all reviewed guest rows after Free login and only adds unlisted grants', async t => {
    setupPickerCatalog(t);
    const free = ['deepseek-v4.1-flash', 'deepseek-v4.1-flash-1214'].map(id => ({ provider: 'deepseek', id }));
    const extra = { provider: 'qwen', id: 'qwen3.8-max' };
    const hidden = { provider: 'google', id: 'gemini-helium', default: true };
    const models = [hidden, extra, ...pilotPreviewModels, ...free];
    t.mock.method(globalThis, 'fetch', async () => Response.json({ models }));
    const guest = (await guestPilotDirectory('')).runtimes[0].agents[0];
    const signed = (await pilotPickerDirectory(normalizeModelList(free), '', 'signed-in')).runtimes[0].agents[0];
    const ids = (rows: typeof models) => rows.map(({ provider, id }) => provider + '/' + id);
    assert.deepEqual(guest.models.map(m => m.id), ids([...pilotPreviewModels, ...free]));
    assert.deepEqual(guest.models.filter(m => m.default).map(m => m.id), ids([free[0]]));
    assert.deepEqual(signed.models.map(m => m.id), ids(free));
    assert.deepEqual(signed.previewModels, guest.previewModels);
    assert.deepEqual(ids(signed.previewModels ?? []), ids(pilotPreviewModels));

    const extended = (await pilotPickerDirectory(normalizeModelList([...free, extra]), '', 'signed-in')).runtimes[0].agents[0];
    assert.deepEqual(extended.models.map(m => m.id), ids([...free, extra]));
    assert.deepEqual(extended.previewModels, guest.previewModels);
  });

  it('filters static fallback and restores a visible default when only a locked row remains', async t => {
    const env = setupPickerCatalog(t);
    const saved = env.PILOT_TICKET;
    t.after(() => {
      if (saved === undefined) delete env.PILOT_TICKET;
      else env.PILOT_TICKET = saved;
    });
    env.PILOT_TICKET = 'test-only';
    const [reviewed] = pilotPreviewModels;
    const server = createServer((req, res) => {
      if (!req.headers.authorization) return res.writeHead(503).end();
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ models: [{ provider: 'test', id: 'e2e' }, reviewed] }));
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => { server.close(); });
    env.PILOT_URLS = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
    const agent = (await quiet(() => guestPilotDirectory('', true))).runtimes[0].agents[0];
    assert.deepEqual(agent.models.map(m => m.id), [reviewed.provider + '/' + reviewed.id]);
    assert.equal(agent.models[0].default, true);
    assert.deepEqual(agent.previewModels?.map(m => m.id), [reviewed.id]);
  });

  it('orders previews by the curated Go, Plus and Pro list even for a reversed catalog', async () => {
    const models = [...pilotPreviewModels].reverse();
    const dir = await pilotPickerDirectory(normalizeModelList(models), '', 'guest');
    const previews = dir.runtimes[0].agents[0].previewModels!;
    assert.deepEqual(previews.map(({ provider, id, minPlan }) => ({ provider, id, minPlan })), pilotPreviewModels);
    assert.deepEqual([...new Set(previews.map(model => model.minPlan))], ['go', 'plus', 'pro']);
  });

  it('reads Pilot /v1/models without Authorization, retries once on cold-start failure, and caches the last good list', async () => {
    resetCloudModelCacheForTest();
    let calls = 0;
    const authHeaders: Array<string | undefined> = [];
    let mode: 'fail-once' | 'ok' | 'down' = 'fail-once';
    const server = createServer((req, res) => {
      if (req.method === 'GET' && req.url === '/v1/models') {
        calls += 1;
        authHeaders.push(req.headers.authorization);
        if (mode === 'fail-once' && calls === 1) {
          res.writeHead(503, { 'content-type': 'application/json' }).end('{"error":"starting"}');
          return;
        }
        if (mode === 'down') {
          res.writeHead(503, { 'content-type': 'application/json' }).end('{"error":"down"}');
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ models: [HAIKU, SONNET] }));
        return;
      }
      res.writeHead(404).end();
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    const env = { PILOT_URLS: `http://127.0.0.1:${port}`, PILOT_TICKET: 'must-never-be-sent' };
    try {
      const initial = await quiet(() => listPublicCloudModels({ env }));
      assert.equal(calls, 2, 'cold-start transient 503 retries once');
      assert.deepEqual(initial?.map(m => m.id), ['claude-haiku-5.5', 'claude-sonnet-5.5']);
      assert.deepEqual(authHeaders, [undefined, undefined], 'public /v1/models never sends Authorization or PILOT_TICKET');

      mode = 'down';
      const fallback = await quiet(() => listPublicCloudModels({ env }));
      assert.deepEqual(fallback?.map(m => m.id), ['claude-haiku-5.5', 'claude-sonnet-5.5'], 'falls back to cached catalog');
    } finally {
      resetCloudModelCacheForTest();
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });

  it('fails over to a healthy Pilot replica when an earlier PILOT_URLS address hangs until its per-address timeout', async () => {
    resetCloudModelCacheForTest();
    const hungSockets = new Set<import('node:net').Socket>();
    const hungServer = createServer((_req, res) => {
      if (res.socket) hungSockets.add(res.socket);
      // Intentionally never respond so the per-address timeout trips.
    });
    const healthyServer = createServer((req, res) => {
      if (req.method === 'GET' && req.url === '/v1/models') {
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ models: [SONNET] }));
        return;
      }
      res.writeHead(404).end();
    });
    await Promise.all([
      new Promise<void>(resolve => hungServer.listen(0, '127.0.0.1', resolve)),
      new Promise<void>(resolve => healthyServer.listen(0, '127.0.0.1', resolve)),
    ]);
    const hungPort = (hungServer.address() as AddressInfo).port;
    const healthyPort = (healthyServer.address() as AddressInfo).port;
    const env = {
      PILOT_URLS: `http://127.0.0.1:${hungPort},http://127.0.0.1:${healthyPort}`,
    };
    try {
      const models = await quiet(() => listPublicCloudModels({ env, timeoutMs: 200, retryOnColdStart: false }));
      assert.deepEqual(models?.map(m => m.id), ['claude-sonnet-5.5']);
    } finally {
      resetCloudModelCacheForTest();
      for (const socket of hungSockets) socket.destroy();
      await Promise.all([
        new Promise<void>(resolve => hungServer.close(() => resolve())),
        new Promise<void>(resolve => healthyServer.close(() => resolve())),
      ]);
    }
  });

  it('keeps signed-in model directories isolated per AMR grant, retries transient 503 once, and separates guest previews from grants', async () => {
    resetCloudModelCacheForTest();
    const saved = { ...process.env };
    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'cloud-models-entitlement-'));
    const originalPreviews = pilotPreviewModels.splice(0);
    let publicReads = 0;
    let unavailable = false;
    const alternate = { ...HAIKU, provider: 'other' };
    const vision = { ...SONNET, id: 'vision', inputModalities: ['text', 'image'] };
    let malformedCatalog: unknown;
    const reader = { ...vision, id: 'reader', inputModalities: ['text', 'file'], outputModalities: ['text'] };
    const generators = ['image', 'video', 'audio'].map(id => ({ ...SONNET, id, outputModalities: ['text', id] }));
    const publicModels = [HAIKU, SONNET, alternate, vision, reader, ...generators, { ...vision, id: 'unlisted' }];
    const server = createServer((req, res) => {
      if (req.method === 'GET' && req.url === '/v1/models') {
        if (req.headers.authorization === 'Bearer malformed-ticket') {
          res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(malformedCatalog));
          return;
        }
        if (req.headers.authorization === 'Bearer created-ticket' || req.headers.authorization === 'Bearer partial-ticket') {
          const partial = req.headers.authorization === 'Bearer partial-ticket';
          res.writeHead(partial ? 206 : 201, { 'content-type': 'application/json' })
            .end(JSON.stringify({ models: partial ? [HAIKU] : [] }));
          return;
        }
        if (req.headers.authorization === 'Bearer empty-ticket') {
          res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ models: [] }));
          return;
        }
        if (req.headers.authorization === 'Bearer go-ticket') {
          res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ models: [HAIKU, vision] }));
          return;
        }
        if (req.headers.authorization === 'Bearer pro-ticket') {
          res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ models: [HAIKU, SONNET] }));
          return;
        }
        if (req.headers.authorization === 'Bearer free-ticket') {
          res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ models: [HAIKU] }));
          return;
        }
        publicReads++;
        if (unavailable) {
          res.writeHead(503).end();
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ models: publicModels }));
        return;
      }
      res.writeHead(404).end();
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    process.env.APP_DEPLOYMENT_MODE = 'cloud';
    process.env.PILOT_URLS = `http://127.0.0.1:${port}`;
    delete process.env.PILOT_TICKET;
    delete process.env.PILOT_TICKET_FILE;

    const makeAccess = (
      ticket: string,
      behavior?: () => CloudTurnError | null,
    ): { access: PilotAccess; opens: () => number } => {
      let count = 0;
      const access: PilotAccess = {
        sessionKey: ticket,
        async open() {
          count += 1;
          const failure = behavior?.();
          if (failure) throw failure;
          const { createPilotClient } = await import('../gateway/cloud/pilot/client.ts');
          const client = createPilotClient(process.env, { getTicket: async () => ticket })!;
          return {
            client,
            grant: { id: `g-${count}`, token: ticket, actor: ticket, workspace: 'w', expires: '9999-01-01T00:00:00Z' },
            revoke: async () => {},
            release: () => {},
          };
        },
        adopt: async () => { throw new Error('unused'); },
        discard: async () => {},
      };
      return { access, opens: () => count };
    };

    try {
      const registry = new AgentRuntimeRegistry(tempDir);

      // Warm the public guest cache first.
      const guestModels = await listPublicCloudModels();
      assert.equal(guestModels?.length, publicModels.length);

      // Pro user gets their own entitled list ([HAIKU, SONNET]) via their grant, not the public cache.
      const pro = makeAccess('pro-ticket');
      const proDir = await registry.directory('https://app.example.test', pro.access);
      assert.equal(pro.opens(), 1);
      assert.deepEqual(
        proDir.runtimes[0]?.agents[0]?.models.map(m => m.id),
        ['vela/claude-haiku-5.5', 'vela/claude-sonnet-5.5'],
      );

      // Free user still gets only [HAIKU], proving Pro's read never polluted a shared cache.
      const free = makeAccess('free-ticket');
      const freeDir = await registry.directory('https://app.example.test', free.access);
      assert.equal(free.opens(), 1);
      assert.deepEqual(
        freeDir.runtimes[0]?.agents[0]?.models.map(m => m.id),
        ['vela/claude-haiku-5.5'],
      );

      assert.equal(publicReads, 1);
      assert.equal(freeDir.runtimes[0]?.agents[0]?.previewModels, undefined);
      const origin = 'https://app.example.test';
      const paid = { provider: SONNET.provider, id: SONNET.id, label: SONNET.label, minPlan: 'plus' } as const;
      const imageChat = { ...paid, id: vision.id, minPlan: 'go' } as const;
      const fileChat = { ...paid, id: reader.id };
      pilotPreviewModels.push(
        { ...HAIKU, minPlan: 'go' }, imageChat, paid, paid, fileChat, { ...alternate, minPlan: 'pro' },
        ...generators.map(({ id }) => ({ ...paid, id })), { ...paid, id: 'missing' },
      );
      const guest = (await registry.directory(origin)).runtimes[0]?.agents[0];
      assert.deepEqual(guest?.models.map(m => m.id), normalizeModelList([HAIKU, SONNET, alternate, vision, reader]).map(m => m.value));
      const other = { provider: alternate.provider, id: alternate.id, label: alternate.label, minPlan: 'pro' };
      assert.deepEqual(guest?.previewModels, [
        { provider: HAIKU.provider, id: HAIKU.id, label: HAIKU.label, minPlan: 'go' }, imageChat, paid, fileChat, other,
      ]);
      for (const payload of [{}, { models: {} }, { models: [null, { id: 'missing-provider' }] }]) {
        malformedCatalog = payload;
        const access = makeAccess('malformed-ticket').access;
        const runtime = (await quiet(() => registry.directory(origin, access))).runtimes[0];
        assert.equal(runtime?.status, 'offline', JSON.stringify(payload));
        assert.equal(runtime?.emptyModelGrant, undefined);
        assert.equal(runtime?.agents[0]?.previewModels, undefined);
      }
      const partial = (await registry.directory(origin, makeAccess('partial-ticket').access)).runtimes[0];
      assert.deepEqual(partial?.agents[0]?.models, freeDir.runtimes[0]?.agents[0]?.models);
      const empty = (await registry.directory(origin, makeAccess('empty-ticket').access)).runtimes[0];
      const created = (await registry.directory(origin, makeAccess('created-ticket').access)).runtimes[0];
      assert.deepEqual(created, empty);
      assert.equal(empty?.status, 'online');
      assert.equal(empty?.emptyModelGrant, true);
      assert.equal(empty?.error, undefined);
      assert.deepEqual(empty?.agents[0]?.models, []);
      assert.deepEqual(empty?.runnableAgentIds, []);
      assert.deepEqual(empty?.agents[0]?.previewModels, guest?.previewModels);
      const lockedDir = await registry.directory(origin, free.access);
      const locked = lockedDir.runtimes[0]?.agents[0];
      assert.deepEqual(locked?.models, freeDir.runtimes[0]?.agents[0]?.models);
      assert.deepEqual(locked?.previewModels, [imageChat, paid, fileChat, other]);
      const go = (await registry.directory(origin, makeAccess('go-ticket').access)).runtimes[0]?.agents[0];
      assert.deepEqual(go?.previewModels, [paid, fileChat, other]);
      assert.deepEqual(go?.models.map(model => model.id), ['vela/claude-haiku-5.5', 'vela/vision']);
      const upgraded = (await registry.directory(origin, pro.access)).runtimes[0]?.agents[0];
      assert.deepEqual(upgraded?.previewModels, [imageChat, fileChat, other]);
      assert.deepEqual(upgraded?.models, proDir.runtimes[0]?.agents[0]?.models);

      unavailable = true;
      assert.deepEqual(await quiet(() => registry.directory(origin, free.access)), lockedDir);
      const cached = await quiet(() => registry.directory(origin));
      assert.deepEqual(cached.runtimes[0]?.agents[0]?.models, guest?.models);
      assert.deepEqual(cached.runtimes[0]?.agents[0]?.previewModels, guest?.previewModels);
      unavailable = false;

      // Transient 503 on first attempt recovers automatically via single retry.
      let failOnce = true;
      const flaky = makeAccess('pro-ticket', () => {
        if (failOnce) {
          failOnce = false;
          return new CloudTurnError(503, 'PILOT_AUTH_UNAVAILABLE', 'AMR blip');
        }
        return null;
      });
      const recovered = await quiet(() => registry.directory('https://app.example.test', flaky.access));
      assert.equal(flaky.opens(), 2);
      assert.equal(recovered.runtimes[0]?.status, 'online');

      // Persistent 503 retries once (2 opens) and degrades cleanly to offline without leaking public cache.
      const down = makeAccess('pro-ticket', () => new CloudTurnError(503, 'PILOT_AUTH_UNAVAILABLE', 'AMR down'));
      const degraded503 = await quiet(() => registry.directory('https://app.example.test', down.access));
      assert.equal(down.opens(), 2);
      assert.equal(degraded503.runtimes[0]?.emptyModelGrant, undefined);
      assert.equal(degraded503.runtimes[0]?.status, 'offline');
      assert.equal(degraded503.runtimes[0]?.agents[0]?.previewModels, undefined);

      // Lost AMR identity (401) does not retry and degrades cleanly to offline.
      const unauth = makeAccess('expired', () => new CloudTurnError(401, 'AMR_SESSION_REQUIRED', 'Sign in again'));
      const degraded401 = await quiet(() => registry.directory('https://app.example.test', unauth.access));
      assert.equal(unauth.opens(), 1);
      assert.equal(degraded401.runtimes[0]?.status, 'offline');
    } finally {
      pilotPreviewModels.splice(0, pilotPreviewModels.length, ...originalPreviews);
      process.env = saved;
      resetCloudModelCacheForTest();
      await rm(tempDir, { recursive: true, force: true });
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });
});

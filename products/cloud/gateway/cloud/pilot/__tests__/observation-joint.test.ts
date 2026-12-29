/**
 * From AMR, build @vela/pilot. Export PILOT_DATABASE_URL for a
 * migrated local test database. From OpenGame run
 * node gateway/cloud/pilot/__tests__/observation-joint.test.ts /path/to/amr
 * This uses the Pilot SDK installed by npm ci in OpenGame.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import type { SuperAgentChat } from '../../../../shared/super-agent.ts';
import { resolveInternalSdk } from '../../internal-sdk.ts';
import { createPilotClient } from '../client.ts';
import { pilotInputRequestId, runPilotTurn } from '../run.ts';

type Span = {
  name: string;
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  attributes: Array<{ key: string; value: { stringValue?: string } }>;
};
const field = (span: Span, name: string) => span.attributes.find(a => a.key === name)?.value.stringValue;
const revision = (cwd: string) => execFileSync('git', ['rev-parse', 'HEAD'], { cwd, encoding: 'utf8' }).trim();

test('Gateway and installed SDK send ordinary and controlled turns through Pilot HTTP, PG and worker to OTLP', async t => {
  const root = process.argv[2];
  if (!root) return t.skip('Pass the path to a built AMR checkout to run this integration test');
  const amr = resolve(root);
  const pilot = join(amr, 'services/pilot');
  const entry = resolveInternalSdk('@powerformer-internal/pilot-sdk');
  console.info('OpenGame', revision(process.cwd()), 'AMR', revision(amr));
  console.info('SDK SHA256', createHash('sha256').update(await readFile(entry)).digest('hex'));

  const { tsImport } = createRequire(join(pilot, 'package.json'))('tsx/esm/api');
  const { Rig } = await tsImport(join(pilot, 'test/ha/rig.ts'), import.meta.url);
  const load = (module: string) => import(pathToFileURL(join(pilot, 'dist', module + '.js')).href);
  const { httpService } = await load('http/server');
  const { MediaApprovalStore } = await load('media/approval-store');
  const { AmrRunCoordinator } = await load('engine/amr-runs');
  const { AmrGrantCrypto } = await load('adapters/amr-grant-crypto');
  const { AmrAuthClient } = await load('adapters/amr-auth');
  const { createObservability } = await load('observability/index');

  const semantic: Span[] = [];
  const tempo: Span[] = [];
  const sizes: number[] = [];
  const sink = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    const langfuse = request.url === '/api/public/otel/v1/traces';
    if (langfuse) sizes.push(body.length);
    const spans = langfuse ? semantic : tempo;
    spans.push(...JSON.parse(body.toString()).resourceSpans[0].scopeSpans[0].spans);
    response.writeHead(200).end('{}');
  });
  sink.listen(0, '127.0.0.1');
  await once(sink, 'listening');
  t.after(() => { sink.close(); sink.closeAllConnections(); });
  const base = 'http://127.0.0.1:' + (sink.address() as AddressInfo).port;
  const env = {
    APP_ENV: 'test', OTEL_EXPORTER_OTLP_ENDPOINT: base,
    PILOT_LANGFUSE_CAPTURE_CONTENT: 'true',
    PILOT_LANGFUSE_ENABLED: 'true', PILOT_LANGFUSE_BASE_URL: base,
    PILOT_LANGFUSE_PUBLIC_KEY: 'local-public', PILOT_LANGFUSE_SECRET_KEY: 'local-test',
  };
  const rig = new Rig();
  const dir = await mkdtemp(join(tmpdir(), 'pilot-observation-'));
  const logs: string[] = [];
  const obs = createObservability({ env, writer: (line: string) => logs.push(line) });
  let api: ReturnType<typeof httpService>;
  t.after(async () => {
    try {
      if (api?.server.listening) await api.close();
      await obs.shutdown();
    } finally {
      try {
        await rig.close();
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    }
  });
  await rig.start();
  const key = randomBytes(32).toString('base64url');
  const auth = new AmrAuthClient({ apiInternalUrl: rig.mock.baseUrl, serviceToken: key });
  const grant = { id: randomUUID(), token: 'amr-grant-' + randomBytes(32).toString('base64url') };
  const owner = { workspaceId: randomUUID(), userId: randomUUID() };
  const identity = { workspaceId: owner.workspaceId, actorId: owner.userId, grant, expiresAt: Date.now() + 60000 };
  api = httpService(rig.pool, async (ticket: string) => ticket === grant.token ? identity : undefined, 4, 50, 3000, {
    headersTimeout: 5000, requestTimeout: 10000, observability: obs,
    amr: new AmrRunCoordinator(rig.pool, auth, new AmrGrantCrypto(key), key),
    mediaApprovals: new MediaApprovalStore(rig.pool),
  });
  api.server.listen(0, '127.0.0.1');
  await once(api.server, 'listening');
  const address = 'http://127.0.0.1:' + api.server.address().port;
  const client = createPilotClient({ PILOT_URLS: address, PILOT_TICKET: grant.token });
  assert.ok(client);
  // The HA worker uses local files and a scripted model. HTTP admission uses the actual grant coordinator.
  const worker = rig.worker('observation', false, 1, {
    ...env, PILOT_LOCAL_AUTH: '1', PILOT_PROJECT_DATA_DIR: dir, PILOT_PROJECT_EXEC_MODE: 'simulate',
    PILOT_TTL_MS: '4000', PILOT_HEARTBEAT_MS: '300',
  });
  const chat: SuperAgentChat = {
    id: 'joint-chat', title: 'Test', engine: 'pilot', permissionMode: 'on-request', state: 'running',
    messages: [], approvals: [], artifacts: [], createdAt: 1, updatedAt: 1,
  };
  const secret = randomBytes(16).toString('hex');
  const expected = [];
  const http = globalThis.fetch;
  const routes: string[] = [];
  const sentContexts: unknown[] = [];
  // Simulate a tracing transport adding W3C headers without changing the SDK request body.
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit = {}) => {
    if (String(url).startsWith(address + '/') && String(url).endsWith('inputs')) {
      const index = routes.length + 1;
      routes.push(new URL(url).pathname.split('/').at(-1)!);
      sentContexts.push(JSON.parse(String(options.body)).observationContext);
      const headers = new Headers(options.headers);
      headers.set('traceparent', '00-' + String(index).repeat(32) + '-1234567890abcdef-01');
      headers.set('x-request-id', 'http-' + index);
      return http(url, { ...options, headers });
    }
    return http(url, options);
  });
  for (const index of [1, 2]) {
    const workId = 'work-' + index;
    const config = {
      modelProvider: 'mock-link', modelId: 'mock-model-1', instructions: 'Answer.',
      project: { shelfProjectId: 'storage-' + index },
    };
    const { sessionId } = await client.createSession(config).execute();
    rig.mock.configureTask(sessionId, { steps: [
      { toolName: 'write', args: { path: 'note.txt', content: 'Authorization: Bearer ' + secret } },
    ] });
    chat.activeArtifactId = workId;
    chat.artifacts.push({
      id: workId, kind: 'design-project', projectId: workId, title: 'Design', createdAt: index, updatedAt: index,
    });
    const requestId = 'message-' + index;
    const turnId = pilotInputRequestId(chat.id, requestId);
    const result = await runPilotTurn({ chat }, {
      requestId, text: 'joint-prompt-' + index + ' Authorization: Bearer ' + secret,
      mediaPolicy: { version: 1, mode: index === 1 ? 'forbid' : 'ask' },
      approvalUiEnabled: index === 2 ? true : undefined,
    }, {
      owner, signal: AbortSignal.timeout(20000), persist: async () => {},
      readGame: async () => { throw new Error('Unexpected game lookup'); },
      sessions: {
        createPilotClient: () => client,
        ensureSession: async () => ({ sessionId, fresh: false, projects: [
          { studio: 'design', projectId: workId, shelfProjectId: config.project.shelfProjectId, access: 'rw', addedAt: index },
        ] }),
        sessionSummary: async () => '',
        mountAttachments: async () => {},
        rebuildSession: async () => { throw new Error('Unexpected session rebuild'); },
      },
    });
    assert.equal(result.state, 'idle');
    assert.deepEqual(sentContexts[index - 1], { ...owner, chatId: chat.id, turnId, workId });
    expected.push({ sessionId, workId, turnId, index });
  }
  assert.deepEqual(routes, ['inputs', 'controlled-inputs']);
  await worker.stop('SIGTERM');
  await obs.shutdown();
  assert.ok(sizes.length > 0 && Math.max(...sizes) <= 24576);
  for (const value of [secret, grant.token, key]) {
    assert.ok(!JSON.stringify([semantic, tempo, logs, worker.log]).includes(value), 'Credential in telemetry');
  }
  assert.ok(!JSON.stringify([tempo, logs, worker.log]).includes('joint-prompt-'));
  assert.equal(semantic.length, 8);
  assert.equal(semantic.filter(s => s.name === 'pilot.worker.turn').length, 2);
  for (const { index, sessionId, turnId, workId } of expected) {
    const traceId = String(index).repeat(32);
    const spans = semantic.filter(s => s.traceId === traceId);
    const turn = spans.find(s => s.name === 'pilot.worker.turn')!;
    assert.ok(turn && !turn.parentSpanId);
    assert.ok(tempo.some(s => s.traceId === traceId && s.spanId === turn.spanId));
    assert.equal(field(turn, 'session.id'), JSON.stringify([owner.workspaceId, chat.id]));
    assert.equal(field(turn, 'user.id'), owner.userId);
    for (const [name, value] of Object.entries({
      ...owner, chatId: chat.id, workId, turnId, pilotSessionId: sessionId,
      inputRequestId: turnId, requestId: 'http-' + index, environment: 'test',
    })) assert.equal(field(turn, 'langfuse.trace.metadata.' + name), value, name);
    const { rows } = await rig.pool.query('SELECT id FROM pilot_submissions WHERE storage_id = $1', [sessionId]);
    assert.equal(rows.length, 1);
    assert.equal(field(turn, 'langfuse.trace.metadata.inputId'), rows[0].id);
    assert.ok(field(turn, 'langfuse.observation.input')?.includes('[REDACTED]'));
    const children = spans.filter(s => s !== turn);
    assert.deepEqual(children.map(s => field(s, 'langfuse.observation.type')).sort(), ['generation', 'generation', 'tool']);
    for (const child of children) assert.equal(child.parentSpanId, turn.spanId);
    for (const generation of children.filter(s => s.name === 'pilot.model.request')) {
      assert.equal(field(generation, 'langfuse.observation.model.name'), 'mock-model-1');
      assert.ok(field(generation, 'langfuse.observation.input')?.includes('joint-prompt-' + index));
    }
    const write = children.find(s => s.name === 'write')!;
    assert.ok(field(write, 'langfuse.observation.input')?.includes('[REDACTED]'));
    console.info(routes[index - 1], traceId, turn.name, children.map(s => s.name), 'correlation and redaction verified');
  }
});

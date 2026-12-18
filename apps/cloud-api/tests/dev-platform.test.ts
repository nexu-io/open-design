import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { postgres, seedDesign, startDesign } from '../scripts/dev-platform.js';

const checkout = process.env.TEST_OD_PLATFORM_ROOT;

async function listen(server: Server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return 'http://127.0.0.1:' + address.port;
}

// Opt in with a built local platform checkout and Docker's postgres:16.
test('local Design startup, seeding and project reads never export to the terminal OTLP endpoint',
  { skip: !checkout, timeout: 90_000 }, async t => {
    const runtime = await import(pathToFileURL(resolve(checkout!, 'packages/dev-runtime/dist/index.js')).href);
    const requests: string[] = [];
    const collector = createServer((req, res) => {
      requests.push(req.method + ' ' + req.url);
      req.resume();
      res.end('{}');
    });
    const endpoint = await listen(collector);
    t.after(() => collector[Symbol.asyncDispose]());
    const previous = process.env;
    process.env = { ...previous, OTEL_EXPORTER_OTLP_ENDPOINT: endpoint, LENS_OTLP_SAMPLE_RATE: '1',
      OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: '', OTEL_EXPORTER_OTLP_HEADERS: '', TRACERT_ENABLED: 'false', SENTRY_ENABLED: 'false' };
    t.after(() => { process.env = previous; });

    const cleanup = new AsyncDisposableStack();
    try {
      const gateway = cleanup.use(createServer());
      const origin = await listen(gateway);
      const key = cleanup.use(runtime.createLocalDesignKey());
      const motion = cleanup.use(await runtime.startLocalMotionSession({ origin, appUserId: 'alice', workspaceId: 'team' }));
      const serviceUrl = await startDesign(origin, [key.verificationKey], cleanup, t.signal);
      const middleware = runtime.createDevGatewayMiddleware({
        product: 'design', serviceUrl, features: { platformSession: true },
        localDesign: { origin, signing: key.signing, motionUrl: motion.motionUrl },
        services: { product: '/motion-api', auth: '/auth' }, sharedSessionCookies: { motion: 'om_session' },
      });
      gateway.on('request', (req, res) => middleware(req, res, () => res.writeHead(404).end()));
      await seedDesign(origin, motion.cookie, t.signal);
      const get = async (path: string) => {
        const result = await fetch(origin + '/api/design/api/design/' + path, {
          headers: { cookie: motion.cookie }, signal: t.signal, redirect: 'error',
        });
        assert.equal(result.status, 200);
        return result.json();
      };
      const [project] = await get('workspaces/team/projects');
      assert.equal(project.title, 'Coastal notes');
      assert.equal((await get('projects/' + project.projectId)).projectId, project.projectId);
    } finally {
      await cleanup.disposeAsync();
    }
    // An implicitly owned Lens starts its shutdown flush on server close
    // without awaiting it. Keep the receiver alive through a full batch interval.
    if (!requests.length) {
      await once(collector, 'request', { signal: AbortSignal.timeout(5500) }).catch(error => {
        if (error.name !== 'AbortError') throw error;
      });
    }
    assert.deepEqual(requests, []);
  });

for (const scenario of [
  'failed run', 'interrupted run', 'timeout', 'already removed', 'removal failed', 'exit before disposal', 'terminal hangup',
]) {
  test('disposable PostgreSQL cleanup handles ' + scenario, async t => {
    const env = process.env;
    process.env = { DOCKER_HOST: 'unix:///local-test' };
    t.after(() => { process.env = env; });
    const cleanup = new AsyncDisposableStack();
    const before = process.listeners('exit');
    let name: string | undefined;
    const removals: string[][] = [];
    const timeout = Object.assign(new Error('docker run timed out'), { code: 'ETIMEDOUT' });
    const start = () => postgres(cleanup, args => {
      if (args[0] === 'run') {
        name = args[args.indexOf('--name') + 1];
        if (scenario === 'failed run') return { status: 1, stdout: '', stderr: 'unreachable' };
        if (scenario === 'interrupted run') return { status: null, signal: 'SIGHUP', stdout: '', stderr: '' };
        if (scenario === 'timeout') return { status: null, stdout: '', stderr: '', error: timeout };
      }
      if (args[0] === 'rm') {
        removals.push(args);
        if (scenario === 'terminal hangup' && removals.length === 1) {
          return { status: null, signal: 'SIGHUP', stdout: '', stderr: '' };
        }
        if (scenario === 'already removed') return { status: 1, stdout: '', stderr: 'No such container: ' + args[2] };
        if (scenario === 'removal failed') return { status: 1, stdout: '', stderr: 'unreachable' };
      }
      return { status: 0, stdout: '127.0.0.1:5432', stderr: '' };
    });
    if (scenario === 'failed run') assert.throws(start, /docker run failed/);
    else if (scenario === 'interrupted run') assert.throws(start, { signal: 'SIGHUP', message: /docker run.*SIGHUP/ });
    else if (scenario === 'timeout') assert.throws(start, error => error === timeout);
    else start();
    if (scenario === 'exit before disposal') {
      const exit = process.listeners('exit').find(listener => !before.includes(listener));
      assert.ok(exit);
      exit(0);
    }
    if (scenario === 'removal failed') await assert.rejects(cleanup.disposeAsync(), /Could not remove/);
    else await cleanup.disposeAsync();
    assert.ok(name?.startsWith('od-design-'));
    const remove = ['rm', '-f', name];
    assert.deepEqual(removals, scenario === 'failed run' ? [] : scenario === 'terminal hangup' ? [remove, remove] : [remove]);
    assert.deepEqual(process.listeners('exit'), before);
  });
}

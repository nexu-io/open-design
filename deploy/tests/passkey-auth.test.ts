import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const repoRoot = path.resolve(import.meta.dirname, '../..');
const passkeyDir = path.join(repoRoot, 'deploy/passkey-auth');
const composePasskeyPath = path.join(repoRoot, 'deploy/docker-compose.passkey.yml');
const sidecarDepsReady = existsSync(
  path.join(passkeyDir, 'node_modules/@simplewebauthn/server/package.json'),
);

test('docker-compose.passkey.yml enforces network/port isolation and security defaults', async () => {
  const src = await readFile(composePasskeyPath, 'utf8');
  assert.match(src, /ports:\s*!reset\s*\[\]/, 'must drop direct host port publishing on open-design');
  assert.match(src, /127\.0\.0\.1:\$\{OPEN_DESIGN_PASSKEY_PORT:-/, 'must bind auth proxy on loopback only');
  assert.match(src, /OPEN_DESIGN_PASSKEY_RP_ID:\?\s*OPEN_DESIGN_PASSKEY_RP_ID must be set/);
  assert.match(src, /OD_API_TOKEN:\?\s*OD_API_TOKEN must be set/);
  assert.match(src, /read_only:\s*true/);
  assert.match(src, /no-new-privileges:true/);
  assert.match(src, /open_design_passkey_data:\/data/);
});

test('deploy/passkey-auth/package.json pins exact dependency versions', async () => {
  const pkg = JSON.parse(await readFile(path.join(passkeyDir, 'package.json'), 'utf8')) as {
    dependencies?: Record<string, string>;
  };
  const deps = pkg.dependencies ?? {};
  assert.ok(Object.keys(deps).length > 0, 'dependencies must be non-empty');
  for (const [name, version] of Object.entries(deps)) {
    assert.match(
      version,
      /^\d+\.\d+\.\d+$/,
      `dependency ${name} must be pinned to an exact x.y.z version (got ${version})`,
    );
  }
});

test('deploy/passkey-auth/Dockerfile runs non-root and uses Node native TypeScript entrypoint', async () => {
  const dockerfile = await readFile(path.join(passkeyDir, 'Dockerfile'), 'utf8');
  assert.match(dockerfile, /^FROM node:24-alpine/m);
  assert.match(dockerfile, /^USER open-design-auth/m);
  assert.match(dockerfile, /CMD \["node", "\/app\/server\.ts"\]/);
});

test(
  'passkey-auth CLI and HTTP proxy integration tests',
  { skip: sidecarDepsReady ? false : 'deploy/passkey-auth dependencies are not installed' },
  async () => {
    const mod = await import('../passkey-auth/server.ts');
    const workDir = await mkdtemp(path.join(tmpdir(), 'od-passkey-test-'));
    const statePath = path.join(workDir, 'auth-state.json');
    const upstreamToken = 'test-upstream-bearer-token-0123456789';
    const rpId = 'od.example.com';
    const rpOrigin = `https://${rpId}`;

    const observedUpstream: Array<{
      method: string;
      url: string;
      authorization: string | undefined;
      cookie: string | undefined;
    }> = [];

    const upstream = http.createServer((req, res) => {
      observedUpstream.push({
        method: req.method || 'GET',
        url: req.url || '/',
        authorization: req.headers.authorization,
        cookie: req.headers.cookie,
      });
      if (req.url === '/api/projects') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ projects: [] }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('ok');
    });

    await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
    const upstreamPort = (upstream.address() as AddressInfo).port;

    const proxy = mod.createAuthProxyServer({
      rpId,
      rpOrigin,
      upstreamHost: '127.0.0.1',
      upstreamPort,
      statePath,
      odApiToken: upstreamToken,
    });
    await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
    const proxyPort = (proxy.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${proxyPort}`;

    try {
      // 1. CLI --generate-enroll stores only SHA-256 hash and blocks re-enroll once registered
      const enrollUrl = mod.generateEnrollmentUrl({ statePath, rpOrigin, ttlMinutes: 60 });
      assert.ok(enrollUrl.startsWith(`${rpOrigin}/_auth/enroll?token=`));
      const realToken = new URL(enrollUrl).searchParams.get('token') || '';
      assert.ok(realToken.length >= 32);

      const rawStateText = await readFile(statePath, 'utf8');
      assert.ok(!rawStateText.includes(realToken), 'raw enrollment token must never be persisted');
      const stateAfterGen = mod.readState(statePath);
      assert.equal(stateAfterGen.enroll?.tokenHash, mod.sha256Hex(realToken));
      assert.equal(stateAfterGen.enroll?.usedAt, null);

      // 2. Unauthenticated browser HTML -> 302 /_auth/login
      const rootResp = await fetch(`${baseUrl}/`, {
        headers: { Accept: 'text/html' },
        redirect: 'manual',
      });
      assert.equal(rootResp.status, 302);
      assert.equal(rootResp.headers.get('location'), '/_auth/login');

      // 3. Unauthenticated API & external Bearer/Basic attempts -> 401 JSON without WWW-Authenticate
      for (const headers of [
        {} as Record<string, string>,
        { Authorization: `Bearer ${upstreamToken}` },
        { Authorization: `Basic ${Buffer.from(`open-design:${upstreamToken}`).toString('base64')}` },
      ]) {
        const apiResp = await fetch(`${baseUrl}/api/projects`, { headers });
        assert.equal(apiResp.status, 401);
        assert.equal(apiResp.headers.get('www-authenticate'), null);
      }

      // 4. Login page and local WebAuthn JS bundle
      const loginResp = await fetch(`${baseUrl}/_auth/login`);
      assert.equal(loginResp.status, 200);
      const bundleResp = await fetch(`${baseUrl}/_auth/simplewebauthn-browser.js`);
      assert.equal(bundleResp.status, 200);

      // 5. Enrollment page & options validation
      const bogusGet = await fetch(`${baseUrl}/_auth/enroll?token=bogus-invalid-token`);
      assert.equal(bogusGet.status, 410);
      const bogusOpt = await fetch(`${baseUrl}/_auth/enroll/options`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: 'bogus-invalid-token' }),
      });
      assert.equal(bogusOpt.status, 410);

      const realGet = await fetch(`${baseUrl}/_auth/enroll?token=${encodeURIComponent(realToken)}`);
      assert.equal(realGet.status, 200);
      assert.equal(realGet.headers.get('cache-control'), 'no-store');
      assert.equal(realGet.headers.get('referrer-policy'), 'no-referrer');
      assert.equal(realGet.headers.get('x-frame-options'), 'DENY');

      const realOpt = await fetch(`${baseUrl}/_auth/enroll/options`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: realToken }),
      });
      assert.equal(realOpt.status, 200);
      const regOpts = (await realOpt.json()) as {
        rp?: { id?: string };
        challenge?: string;
        authenticatorSelection?: { authenticatorAttachment?: string };
      };
      assert.equal(regOpts.rp?.id, rpId);
      assert.ok(regOpts.challenge);
      assert.equal(regOpts.authenticatorSelection?.authenticatorAttachment, 'platform');

      // 6. Unauthenticated scoped preview asset passes without Authorization
      observedUpstream.length = 0;
      const scopedPreview = await fetch(`${baseUrl}/api/projects/p1/preview/scope123/index.html`);
      assert.equal(scopedPreview.status, 200);
      assert.equal(observedUpstream.at(-1)?.authorization, undefined);

      // 7. Enrolled credential + session & read-only preview cookies
      const rawSession = 'test-session-secret-123';
      const rawPreview = 'test-preview-secret-456';
      mod.writeStateAtomic(statePath, {
        version: 1,
        credential: {
          id: 'cred-1',
          publicKey: Buffer.from('mock').toString('base64'),
          counter: 0,
          transports: ['internal'],
          deviceType: 'singleDevice',
          backedUp: false,
          createdAt: Date.now(),
        },
        enroll: {
          tokenHash: null,
          createdAt: Date.now(),
          expiresAt: Date.now() + 60_000,
          usedAt: Date.now(),
        },
        sessions: [
          {
            sessionHash: mod.sha256Hex(rawSession),
            previewHash: mod.sha256Hex(rawPreview),
            createdAt: Date.now(),
            expiresAt: Date.now() + 60_000,
          },
        ],
      });

      // CLI refuses overwrite without --reset, and --reset wipes credential & sessions
      assert.throws(() => mod.generateEnrollmentUrl({ statePath, rpOrigin }));

      // Enrollment route returns 410 once a credential exists
      const enrolledGet = await fetch(`${baseUrl}/_auth/enroll?token=${encodeURIComponent(realToken)}`);
      assert.equal(enrolledGet.status, 410);

      // Valid __Host-od_session proxies with Bearer token & strips auth cookies/client Authorization
      observedUpstream.length = 0;
      const authedApi = await fetch(`${baseUrl}/api/projects`, {
        headers: {
          Cookie: `__Host-od_session=${rawSession}; other=kept`,
          Authorization: 'Bearer attacker-token',
        },
      });
      assert.equal(authedApi.status, 200);
      assert.equal(observedUpstream.at(-1)?.authorization, `Bearer ${upstreamToken}`);
      assert.equal(observedUpstream.at(-1)?.cookie, 'other=kept');

      // Valid __Secure-od_preview works strictly for GET/HEAD on /api/projects/:id/raw/*
      const previewCss = await fetch(`${baseUrl}/api/projects/p1/raw/site.css`, {
        headers: { Cookie: `__Secure-od_preview=${rawPreview}` },
      });
      assert.equal(previewCss.status, 200);
      const previewHead = await fetch(`${baseUrl}/api/projects/p1/raw/site.css`, {
        method: 'HEAD',
        headers: { Cookie: `__Secure-od_preview=${rawPreview}` },
      });
      assert.equal(previewHead.status, 200);
      const previewDelete = await fetch(`${baseUrl}/api/projects/p1/raw/site.css`, {
        method: 'DELETE',
        headers: { Cookie: `__Secure-od_preview=${rawPreview}` },
      });
      assert.equal(previewDelete.status, 401);
      const previewApiProjects = await fetch(`${baseUrl}/api/projects`, {
        headers: { Cookie: `__Secure-od_preview=${rawPreview}` },
      });
      assert.equal(previewApiProjects.status, 401);
      const previewRoot = await fetch(`${baseUrl}/`, {
        headers: { Accept: 'text/html', Cookie: `__Secure-od_preview=${rawPreview}` },
        redirect: 'manual',
      });
      assert.equal(previewRoot.status, 302);
      assert.equal(previewRoot.headers.get('location'), '/_auth/login');

      // 8. Logout revokes both session and preview cookies
      const logoutResp = await fetch(`${baseUrl}/_auth/logout`, {
        method: 'POST',
        headers: { Cookie: `__Host-od_session=${rawSession}` },
      });
      assert.equal(logoutResp.status, 200);
      const setCookies = logoutResp.headers.getSetCookie();
      assert.ok(setCookies.some((c) => c.startsWith('__Host-od_session=;') && c.includes('Max-Age=0')));
      assert.ok(setCookies.some((c) => c.startsWith('__Secure-od_preview=;') && c.includes('Max-Age=0')));
      const afterLogout = await fetch(`${baseUrl}/api/projects`, {
        headers: { Cookie: `__Host-od_session=${rawSession}` },
      });
      assert.equal(afterLogout.status, 401);
      const afterLogoutPreview = await fetch(`${baseUrl}/api/projects/p1/raw/site.css`, {
        headers: { Cookie: `__Secure-od_preview=${rawPreview}` },
      });
      assert.equal(afterLogoutPreview.status, 401);

      // 9. CLI subprocess --generate-enroll --reset clears existing credential & sessions
      const { stdout } = await execFileAsync(
        process.execPath,
        [path.join(passkeyDir, 'server.ts'), '--generate-enroll', '--reset'],
        {
          env: {
            ...process.env,
            AUTH_STATE_PATH: statePath,
            RP_ORIGIN: rpOrigin,
          },
        },
      );
      assert.match(stdout.trim(), /^https:\/\/od\.example\.com\/_auth\/enroll\?token=/);
      const resetState = mod.readState(statePath);
      assert.equal(resetState.credential, null);
      assert.equal(resetState.sessions.length, 0);
    } finally {
      await new Promise<void>((resolve) => proxy.close(() => resolve()));
      await new Promise<void>((resolve) => upstream.close(() => resolve()));
      await rm(workDir, { recursive: true, force: true });
    }
  },
);

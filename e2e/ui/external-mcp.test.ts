import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { text } from 'node:stream/consumers';
import { e2eWorkspaceRoot } from '@/tools-dev/runtime';
import { routeUnavailableVelaStatus, suppressWhatsNew } from '@/playwright/mock-factory';
import { expect, test } from '@/playwright/suite';
import { T } from '@/timeouts';

test('[P1] 10-01/06/17 blocks inline scripts after refresh and preserves a parallel draft', async ({ context, page }) => {
  const dirty = await context.newPage();
  await routeUnavailableVelaStatus(dirty);
  await suppressWhatsNew(dirty);
  const updated = '<p>new</p><script>document.body.dataset.executed = "yes"</script>';
  const projectId = 'chain-10';
  const path = 'index.html';
  const root = '/api/design/projects/' + projectId;
  const capabilities = {
    canWrite: true, canComment: false, canExport: true, canRestoreVersion: true,
    canPublish: true, canStopShare: true, canFork: true, canManageProject: true,
  };
  const workspace = { workspaceId: 'team', workspaceMemberId: 'member', memberStatus: 'active' };
  const manifest = [{ path, contentType: 'text/html', sizeBytes: 3 }];
  let revision = 1;
  const unexpected: string[] = [];
  const reads: string[] = [];
  await context.route('**/auth/session', route => route.fulfill({
    json: { authenticated: true, mode: 'oidc', credentialRevision: 'browser' },
  }));
  await context.route('**/api/workspace/context', route => route.fulfill({ json: { context: workspace } }));
  await context.route('**/api/design/**', async route => {
    const request = route.request();
    const { pathname, searchParams } = new URL(request.url());
    const state = { projectId, capabilities, headRevision: String(revision), currentVersionId: 'v' + revision,
      versionCount: revision, openCommentCount: 0, updatedAt: new Date(0).toISOString() };
    if (pathname === root + '/preview-token') {
      // Exercise the scoped, version-pinned file fallback on a host without a preview issuer.
      return route.fulfill({ status: 503, json: { error: 'SERVICE_UNAVAILABLE' } });
    }
    if (request.method() === 'GET') {
      if (pathname === root) return route.fulfill({ json: { ...state, ...workspace, ownerMemberId: 'member', title: 'Chain 10',
        isOwner: true, visibility: 'private', projectMode: 'editable', entryPath: path, filesManifest: manifest } });
      if (pathname === root + '/state') return route.fulfill({ json: state });
      if (pathname === root + '/comments') return route.fulfill({ json: [] });
      if (pathname === root + '/versions') return route.fulfill({ json: [
        { version_id: 'v2', shelf_revision: '2', source: 'agent', files_manifest: manifest, label: 'External edit' },
        { version_id: 'v1', shelf_revision: '1', source: 'manual', files_manifest: manifest, label: 'Before edit' },
      ] });
      if (pathname === root + '/file' && searchParams.get('filePath') === path) {
        const version = searchParams.get('versionId');
        if (version === 'v1' || version === 'v2') {
          reads.push(version);
          return route.fulfill({ contentType: 'text/html', body: version === 'v1' ? 'old' : updated });
        }
      }
    }
    unexpected.push(request.method() + ' ' + pathname);
    return route.fulfill({ status: 404, json: { error: 'NOT_FOUND' } });
  });

  const preview = page.frameLocator('iframe[sandbox="allow-same-origin"]').locator('body');
  await Promise.all([page, dirty].map(tab => tab.goto('/projects/' + projectId)));
  await expect(preview).toHaveText('old', { timeout: T.long });
  await expect(page.getByRole('button', { name: /MCP/i })).toHaveCount(0);
  await dirty.getByRole('button', { name: 'Code', exact: true }).click();
  const draft = dirty.getByRole('textbox', { name: 'Code' });
  await expect(draft).toHaveValue('old');
  await draft.fill('draft');
  await expect(dirty.getByRole('button', { name: 'Save', exact: true })).toBeEnabled();

  // Publish only after both views have loaded v1 and the editor has acknowledged the edit.
  const started = Date.now();
  revision = 2;
  await expect(preview).toHaveText('new', { timeout: T.long });
  // Wait for parsing to finish. The inline script must be present but inert in the real editor.
  await expect(preview.locator('script')).toHaveCount(1);
  await expect.poll(() => preview.evaluate(body => body.ownerDocument.readyState)).toBe('complete');
  expect(await preview.getAttribute('data-executed')).toBeNull();
  test.info().annotations.push({ type: 'clean refresh ms', description: String(Date.now() - started) });
  await expect(dirty.getByRole('main').getByRole('alert')).toContainText('Your draft is still here.', { timeout: T.long });
  await expect(draft).toHaveValue('draft');
  await expect(dirty.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Versions', exact: true }).click();
  await page.getByRole('button', { name: /Before edit/ }).click();
  await expect(preview).toHaveText('old');
  expect(reads.slice(-2)).toEqual(['v2', 'v1']);
  expect(unexpected).toEqual([]);
});

// The UI and od use the same loopback token collection. Only synthetic metadata
// crosses surfaces. No real sessions, provider accounts or remote services.
test('[P1] 10-02 one-time creation in each client, listing and revocation in the other', async ({ page }) => {
  const root = e2eWorkspaceRoot();
  test.skip(!existsSync(join(root, 'apps/cloud-api/src/auth/mcp-routes.ts')), 'E management route pending');
  expect(existsSync(join(root, 'apps/daemon/dist/cli.js')),
    'Missing od CLI build. Run pnpm --filter @open-design/daemon build before this test.').toBe(true);
  const projectId = 'chain-10';
  const project = '/api/design/projects/' + projectId;
  const collection = project + '/mcp-tokens';
  const workspace = { workspaceId: 'team', workspaceMemberId: 'member' };
  const session = randomBytes(32).toString('base64url');
  const tokens: { credentialId: string; revokedAt: string | null; scopes: string[] }[] = [];
  const secret = 'od_mcp_' + randomBytes(32).toString('base64url');
  const server = createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    if (req.headers.cookie !== 'od_session=' + session || req.headers.origin !== 'http://' + req.headers.host) {
      res.writeHead(401).end('{}');
      return;
    }
    if (req.headers['x-od-workspace-id'] !== workspace.workspaceId ||
        req.headers['x-od-workspace-member-id'] !== workspace.workspaceMemberId) {
      res.writeHead(403).end('{}');
      return;
    }
    if (req.url === collection && req.method === 'GET') {
      res.end(JSON.stringify({ tokens }));
      return;
    }
    if (req.url === collection && req.method === 'POST') {
      const { scopes } = JSON.parse(await text(req));
      const token = { ...workspace, projectId, credentialId: randomUUID(), scopes,
        createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 3600000).toISOString(), revokedAt: null };
      tokens.push(token);
      // The UI gets a harmless display marker, the CLI gets a synthetic format-valid value.
      res.writeHead(201).end(JSON.stringify({ token, bearer: tokens.length === 1 ? 'one-time-marker' : secret }));
      return;
    }
    const token = tokens.find(row => req.url === collection + '/' + row.credentialId);
    if (token && req.method === 'DELETE') {
      token.revokedAt ??= new Date().toISOString();
      res.end(JSON.stringify({ token }));
      return;
    }
    res.writeHead(404).end('{}');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No loopback listener');
    const origin = 'http://127.0.0.1:' + address.port;
    async function cli(action: string, ...args: string[]) {
      const child = spawn(process.execPath, [join(root, 'apps/daemon/bin/od.mjs'), 'design-mcp', action,
        projectId, ...args, '--session-fd', '3', '--json'], {
        timeout: T.medium, stdio: ['ignore', 'pipe', 'pipe', 'pipe', 'pipe'],
      });
      const done = once(child, 'close');
      const input = child.stdio[3]!;
      const output = child.stdio[4]!;
      if (!('end' in input) || !('read' in output)) throw new Error('Missing private pipes');
      input.end(JSON.stringify({ origin, session, ...workspace }));
      const [stdout, stderr, delivered, [status]] = await Promise.all([
        text(child.stdout!), text(child.stderr!), text(output), done,
      ]);
      expect(status, 'od design-mcp ' + action + ' failed or timed out. Check the daemon CLI build.').toBe(0);
      expect([session, secret, 'one-time-marker'].some(value => (stdout + stderr).includes(value))).toBe(false);
      expect(delivered.trim() === (action === 'create' ? secret : '')).toBe(true);
      return JSON.parse(stdout);
    }
    await page.route('**/auth/session', route => route.fulfill({
      json: { authenticated: true, mode: 'oidc', credentialRevision: 'browser' },
    }));
    await page.route('**/api/workspace/context', route => route.fulfill({
      json: { context: { ...workspace, memberStatus: 'active' } },
    }));
    await page.route('**/api/design/**', async route => {
      const req = route.request();
      const { pathname } = new URL(req.url());
      if (pathname === collection || pathname.startsWith(collection + '/')) {
        const headers = req.headers();
        const response = await fetch(origin + pathname, {
          method: req.method(), body: req.postData(), redirect: 'error',
          headers: { origin, cookie: 'od_session=' + session,
            'x-od-workspace-id': headers['x-od-workspace-id'] ?? '',
            'x-od-workspace-member-id': headers['x-od-workspace-member-id'] ?? '' },
        });
        return route.fulfill({ status: response.status, json: await response.json() });
      }
      if (pathname === project || pathname === project + '/state') {
        return route.fulfill({ headers: { 'X-OD-MCP-Enabled': '1' }, json: {
          ...workspace, projectId, ownerMemberId: 'member', isOwner: true, title: 'Chain 10', projectMode: 'editable',
          headRevision: '1', currentVersionId: 'v1', entryPath: 'index.html', filesManifest: [],
          capabilities: { canWrite: true, canComment: false }, versionCount: 1, openCommentCount: 0,
        } });
      }
      return route.fulfill({ json: [] });
    });
    await page.goto('/projects/' + projectId);
    const open = page.getByRole('button', { name: 'Connect external MCP' });
    const dialog = page.getByRole('dialog', { name: 'Connect external MCP' });
    await open.click();
    await dialog.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(dialog.getByText('one-time-marker')).toHaveCount(1);
    expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]).includes('one-time-marker'))).toBe(false);
    await dialog.getByRole('button', { name: 'Close' }).click();
    const listed = await cli('list');
    expect(listed.tokens).toHaveLength(1);
    const first = listed.tokens[0];
    expect(first.scopes).toEqual(['project.read']);
    const revoked = await cli('revoke', first.credentialId);
    expect(revoked.token.revokedAt).toBeTruthy();
    expect((await cli('revoke', first.credentialId)).token.revokedAt).toBe(revoked.token.revokedAt);
    const second = await cli('create', '--write', '--token-fd', '4');
    expect(second.token.scopes).toEqual(['project.read', 'project.write']);
    await open.click();
    const row = dialog.getByRole('article').filter({ hasText: second.token.credentialId });
    await expect(row).toBeVisible();
    await expect(dialog.getByText('one-time-marker')).toHaveCount(0);
    await row.getByRole('button', { name: 'Revoke' }).click();
    await expect(row).toContainText('Revoked');
    const final = await cli('list');
    expect(final.tokens).toHaveLength(2);
    expect(final.tokens.every((token: { revokedAt: string }) => !!token.revokedAt)).toBe(true);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

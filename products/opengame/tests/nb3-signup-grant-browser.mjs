// Run after build:studio with node --test tests/nb3-signup-grant-browser.mjs.
import assert from 'node:assert/strict';
import gameManifest from '../packages/game/open-design.json' with { type: 'json' };
import { runtimeProductTag } from '../shared/product-identity.ts';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';
import path from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';
import { buildOpenDesignPreviewModels } from '../shared/opendesign-preview-catalog.ts';
import { buildGatewayStatus } from '../src/services/model-gateway.ts';
import { OpenDesignModelGateway } from '../src/services/opendesign-adapter.ts';

const build = new URL('../studio/build/', import.meta.url);
const designSystem = new URL('../packages/design-system/', import.meta.url);
const types = { '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.json': 'application/json' };
const preview = buildOpenDesignPreviewModels().find(model => model.modelId === 'nano-banana-3-lite');
const grant = { status: 'active', remainingUsd: '0.08', expiresAt: new Date(Date.now() + 3_600_000).toISOString(), allowedModels: [preview.modelId] };
const prompt = 'A glass orchid on a neutral background';

test('NB3 Lite submits with missing or unavailable billing only with live catalog access, without advertising an unknown gift', { timeout: 120_000 }, async () => {
  const html = await readFile(new URL('index.html', build), 'utf8');
  const browser = await chromium.launch({
    executablePath: process.env.HYPERFRAMES_BROWSER_PATH || (process.platform === 'darwin'
      ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/bin/google-chrome'),
    headless: true,
  });
  try {
    for (const [scenario, theme, viewport] of [
      ['missing', 'light', { width: 1440, height: 900 }],
      ['failed', 'dark', { width: 430, height: 900 }],
      ['missing-unscoped', 'light', { width: 1440, height: 900 }],
      ['failed-grant-only', 'dark', { width: 430, height: 900 }],
      ['missing-no-live', 'dark', { width: 430, height: 900 }],
      ['none', 'light', { width: 1440, height: 900 }],
      ['active', 'dark', { width: 1440, height: 900 }],
    ]) {
      const noLive = scenario === 'missing-no-live';
      const failed = scenario.startsWith('failed');
      const unavailable = noLive || scenario === 'missing-unscoped' || scenario === 'failed-grant-only';
      // A live model alone does not authorize ordinary generation. Exercise
      // AMR's access marker through the same adapter used by the cloud API.
      const access = scenario === 'missing-unscoped' ? undefined
        : scenario === 'missing' || scenario === 'failed' ? 'catalog' : 'grant';
      const gateway = new OpenDesignModelGateway({
        apiUrl: 'https://amr.example.test', linkUrl: 'https://link.example.test', internalToken: 'fixture-token',
        billingSyncEnabled: true,
        fetcher: async url => {
          if (new URL(url).pathname === '/api/v1/media/models') {
            return Response.json({ models: noLive ? [] : [{
              model: preview.modelId, display_name: preview.label, kind: 'image', image_access: access,
              capabilities: { ...preview.nativeOptions, edits: true, max_input_images: 5 },
            }] });
          }
          if (failed) return Response.json({}, { status: 503 });
          return Response.json({
            membershipTier: 'free', totalAvailableCreditsUsd: '0',
            ...(!scenario.startsWith('missing') ? { signupGrant: scenario === 'none' ? null : grant } : {}),
          });
        },
      });
      const ctx = { workspaceId: 'fixture-workspace', appUserId: 'fixture-user' };
      const billing = await gateway.getBillingSummary(ctx);
      const models = await gateway.listMediaModels(ctx);
      const status = buildGatewayStatus(models, {}, billing);
      const expectedIds = unavailable || scenario === 'none' ? [] : [preview.id];
      assert.deepEqual(status.providers[0].entitledModelIds, expectedIds, scenario);
      assert.deepEqual(status.providers[0].signupGrantOnlyModelIds, scenario === 'active' ? [preview.id] : [], scenario);
      const submissions = [];
      let origin;
      const server = createServer((req, res) => {
        void (async () => {
          const pathname = new URL(req.url, origin).pathname;
          const send = (body, statusCode = 200, type = 'application/json') => {
            res.writeHead(statusCode, { 'Content-Type': type, 'Cache-Control': 'no-store' });
            res.end(type === 'application/json' ? JSON.stringify(body) : body);
          };
          if (pathname.startsWith('/editor-assets/') || pathname.startsWith('/design-system/')) {
            try {
              const dir = pathname.startsWith('/editor-assets/') ? build : designSystem;
              const relative = pathname.startsWith('/editor-assets/') ? '.' + pathname : pathname.slice('/design-system/'.length);
              return send(await readFile(new URL(relative, dir)), 200, types[path.extname(pathname)] || 'application/octet-stream');
            } catch { return send('', 404, 'text/plain'); }
          }
          if (pathname === '/auth/session') return send({ authenticated: true });
          if (pathname.endsWith('/account/summary')) {
            if (failed) return send({ error: 'Billing unavailable' }, 503);
            return send({
              authenticated: true, user: { id: 'fixture-user', planTier: 'free' },
              activeWorkspace: { id: 'fixture-workspace', name: 'Personal', role: 'owner' },
              billing,
            });
          }
          if (pathname.endsWith('/models/status')) return send(status);
          if (pathname.endsWith('/models/catalog')) return send({ provider: 'opendesign', mode: 'opendesign', models: noLive ? [preview] : models, defaults: {} });
          if (pathname.endsWith('/phase1/call')) {
            let raw = '';
            for await (const chunk of req) raw += chunk;
            const body = JSON.parse(raw);
            if (body.name === 'openmotion_assets_use' && body.arguments?.action === 'generate') {
              submissions.push(body.arguments);
              // Simulate the ordinary upstream balance admission response, not a gift override.
              return send({ error: 'Your balance is too low.', code: 'insufficient_balance' }, 402);
            }
          }
          if (pathname.startsWith('/motion-api/') || pathname.startsWith('/auth/')) {
            return send({ assets: [], jobs: [], projects: [], conversations: [], items: [], sessions: [], agents: [], providers: [], total: 0 });
          }
          return send(html.replace('</head>',
            runtimeProductTag(gameManifest.od.tracking.product) + '<meta name="openmotion-runtime" content="cloud-diskless"><meta name="openmotion-auth" content="session" data-one-tap="0"></head>'), 200, 'text/html');
        })().catch(() => { res.writeHead(500); res.end(); });
      });
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      origin = 'http://127.0.0.1:' + server.address().port;
      const context = await browser.newContext({ viewport, colorScheme: theme, locale: 'en-US', serviceWorkers: 'block' });
      try {
        await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
        await context.addCookies([{ name: 'od_bf_yearend_modal_seen_cloud', value: '1', url: origin }]);
        await context.addInitScript(theme => localStorage.setItem('hf-studio-ui-preferences', JSON.stringify({ theme })), theme);
        const page = await context.newPage();
        const pageErrors = [];
        page.on('pageerror', error => pageErrors.push(error.message));
        const accountResponse = page.waitForResponse(response => response.url().includes('/account/summary'));
        const gatewayResponse = page.waitForResponse(response => response.url().includes('/models/status'));
        await page.goto(origin + '/model-hub/nano-banana-3');
        await page.locator('.om-nb3-panel-cta, .om-hub-editorial-cta').first().waitFor();
        await Promise.all([accountResponse, gatewayResponse].map(async response => (await response).finished()));
        // Allow account and catalog hydration, including the follow-up billing read,
        // to commit before checking that a gift notice is absent.
        await page.waitForLoadState('networkidle');
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        const hero = page.locator('[data-hub="nano-banana-3"], .om-hub-editorial-title-block').first();
        if (scenario === 'active') await hero.getByText(/Shared signup gift remaining:/).waitFor();
        else if (scenario === 'none') await hero.getByText('No active signup gift remains.').waitFor();
        else {
          // A signed-in page must not replace an unavailable gift with the guest promotion.
          assert.doesNotMatch(await hero.innerText(), /Shared signup gift remaining:|Standard Free signup gift:|Signup gift status is unavailable/);
        }
        // Exercise the reported pinned-model route independently of hub model selection.
        await page.goto(origin + '/create/text-to-image?model=opendesign:nano-banana-3-lite');
        await page.waitForFunction(() => document.querySelector('button[aria-label="Generation model"]')?.textContent?.includes('Nano Banana 3 Lite'));
        await page.locator('textarea').first().fill(prompt);
        const submit = page.locator('.om-creation-submit-button');
        if (scenario === 'none') {
          await page.getByText('No active signup gift remains.', { exact: true }).waitFor();
          assert.equal(await submit.isDisabled(), true);
        } else if (unavailable) {
          await page.getByText('Nano Banana 3 Lite is not currently available for this workspace.', { exact: true }).waitFor();
          assert.equal(await submit.isDisabled(), true);
          assert.equal(await page.getByText(/Signup gift status is unavailable/).count(), 0);
          assert.equal(await page.getByRole('button', { name: 'Sync models', exact: true }).count(), 0);
        } else {
          await page.waitForFunction(() => !document.querySelector('.om-creation-submit-button')?.disabled);
          assert.equal(await page.getByText(/Signup gift status is unavailable/).count(), 0);
          assert.equal(await page.getByRole('button', { name: 'Sync models', exact: true }).count(), 0);
          const response = page.waitForResponse(res => res.url().endsWith('/phase1/call') && res.status() === 402);
          await submit.click();
          await response;
          assert.equal(submissions.length, 1, scenario);
          assert.equal(submissions[0].model, preview.id);
          assert.equal(submissions[0].prompt, prompt);
          assert.equal(Object.hasOwn(submissions[0], 'signupGrant'), false);
        }
        assert.equal(submissions.length, scenario === 'none' || unavailable ? 0 : 1, scenario);
        assert.deepEqual(pageErrors, []);
      } finally {
        await context.close();
        await new Promise(resolve => server.close(resolve));
      }
    }
  } finally {
    await browser.close();
  }
});

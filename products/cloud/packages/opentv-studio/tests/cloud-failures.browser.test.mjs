import assert from 'node:assert/strict';
import { before, after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const src = fileURLToPath(new URL('../web/src/', import.meta.url));
let browser, script;

before(async () => {
  const bundle = await build({
    stdin: {
      resolveDir: src, loader: 'tsx',
      contents: `
        import React from 'react';
        import { createRoot } from 'react-dom/client';
        import { ReactFlowProvider } from '@xyflow/react';
        import { NodeFrame } from './components/canvas/nodes/NodeFrame';
        import { initializeStore, useAppStore as store } from './store/useAppStore';
        import { switchWorkspace } from './api/cloud';
        import { getTranslations } from "./i18n";
        import { remakeErrorMessage } from "./api/remake";
        import { pollCloudResult, workflowJob } from './api/cloudJobs';
        import { api } from './api/client';
        switchWorkspace('workspace');
        const mount = initializeStore({ get: () => null, set() {} });
        mount.setLocale('en-US');
        store.setState({
          activeProjectId: 'p', activeCanvasId: 'a', route: 'workspace',
          loadAgentTasks: async () => {}, loadSessions: async () => {},
          openProjectIds: ['cached', 'p'], projects: [{ id: 'cached', activeCanvasId: 'a' }],
        });
        const row = { id: 'j', nodeId: 'n', runId: 'r', projectId: 'p', canvasId: 'a',
          status: 'failed', runCreatedAt: new Date().toISOString() };
        const send = props => store.getState().handleAppEvent({
          type: 'job:progress', payload: { job: workflowJob({ ...row, ...props }) },
        });
        api.getCanvas = async () => { throw Error('offline'); };
        api.listJobs = async projectId => [workflowJob({ ...row, projectId })];
        Object.assign(window, { store, api, row, workflowJob, send, mount, getTranslations, remakeErrorMessage, pollCloudResult });
        createRoot(document.querySelector('#root')).render(
          <ReactFlowProvider><NodeFrame id="n" nodeType={window.fixtureData?.nodeType ?? "image"} selected={false}
            data={window.fixtureData ?? {status:'completed',label:'Previous image'}}>
            <img alt="Previous result" src="data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs="/>
          </NodeFrame></ReactFlowProvider>);
      `,
    },
    tsconfig: src + '../tsconfig.json', bundle: true, write: false, format: 'esm',
    define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"production"' },
    loader: { '.css': 'empty', '.svg': 'empty' },
  });
  script = bundle.outputFiles[0].text;
  browser = await chromium.launch({ headless: true });
});
after(async () => browser?.close());

async function fixture(t, data, priorNotices) {
  const page = await browser.newPage();
  t.after(() => page.close());
  await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }));
  await page.goto('http://localhost/');
  if (data) await page.evaluate(value => { window.fixtureData = value; }, data);
  if (priorNotices) await page.evaluate(records => {
    sessionStorage.setItem(JSON.stringify(['opentv-run-notices', 'workspace']), JSON.stringify(records));
  }, priorNotices);
  await page.addScriptTag({ type: 'module', content: script });
  await page.locator('img[alt="Previous result"]').waitFor({ state: 'attached' });
  return page;
}

async function feedback(page) {
  // Allow the 200 ms run aggregation window to expire before asserting absence.
  await page.waitForTimeout(350);
  return page.evaluate(() => ({
    messages: window.store.getState().toasts.map(item => item.message),
    strip: document.querySelector('.otv-node-error-summary')?.textContent ?? '',
  }));
}

for (const [locale, expected] of [['en-US', 'Generation failed. Please try again.'], ['zh-CN', '生成失败，请重试']]) {
  test('provider diagnostics never reach the toast or node in ' + locale, async t => {
    const page = await fixture(t);
    await page.evaluate(locale => {
      window.mount.setLocale(locale);
      window.send({ errorCode: 'PRIVATE_CODE', errorMessage: '内部记录 incident-123 invalid API key FFmpeg' });
    }, locale);
    assert.deepEqual(await feedback(page), { messages: [expected], strip: expected });
    assert.equal(await page.getByTestId('node-retry-btn-n').count(), 1);
    assert.doesNotMatch(await page.locator('.otv-node-error-strip').innerText(), /incident-123|PRIVATE_CODE/);
  });
}

const staleNode = {
  status: 'error', label: 'Previous image', errorCode: 'INPUT_POLICY_REJECTED',
  errorMessage: 'private upstream trace 13579', lastJobId: 'j',
};

test('cold cloud canvas translates the graph code without showing diagnostics or guessing from text', async t => {
  const page = await fixture(t, staleNode);
  assert.equal(await page.getByTestId('node-edit-rejected-input').count(), 1);
  assert.doesNotMatch(await page.content(), /private upstream trace/);
  assert.equal((await feedback(page)).messages.length, 0);
});

test('a cloud retry hides the stale graph failure while queued, running and after success', async t => {
  const page = await fixture(t, staleNode);
  await page.evaluate(() => window.send({ errorCode: 'INPUT_POLICY_REJECTED' }));
  assert.equal(await page.getByTestId('node-edit-rejected-input').count(), 1);
  assert.equal((await feedback(page)).messages.length, 1);
  for (const status of ['queued', 'running', 'succeeded']) {
    await page.evaluate(status => window.send({
      id: 'retry', runId: 'retry', status, runCreatedAt: new Date().toISOString(),
    }), status);
    assert.deepEqual(await feedback(page), { messages: [], strip: '' }, status);
    assert.equal(await page.getByTestId('node-edit-rejected-input').count(), 0);
    assert.doesNotMatch(await page.content(), /private upstream trace/);
  }
});

test('defer a failure until its canvas is visible and clear the toast when leaving', async t => {
  const page = await fixture(t);
  await page.evaluate(() => window.send({ canvasId: 'b', errorCode: 'QUOTE_INVALID' }));
  assert.deepEqual(await feedback(page), { messages: [], strip: '' });
  await page.evaluate(() => window.store.setState({ activeCanvasId: 'b' }));
  const result = await feedback(page);
  assert.match(result.strip, /quote/i);
  assert.deepEqual(result.messages, [result.strip]);
  await page.evaluate(() => window.store.setState({ activeCanvasId: 'a' }));
  assert.deepEqual(await feedback(page), { messages: [], strip: '' });
  await page.evaluate(() => window.store.setState({ activeCanvasId: 'b' }));
  assert.deepEqual(await feedback(page), { messages: [], strip: result.strip });
});

test('skipping downstream work preserves the completed image without a failure marker', async t => {
  const page = await fixture(t);
  await page.evaluate(() => window.send({ status: 'skipped_upstream_failed', errorCode: 'UPSTREAM' }));
  assert.deepEqual(await feedback(page), { messages: [], strip: '' });
  assert.equal(await page.locator('img[alt="Previous result"]').count(), 1);
});

test('a late failure cannot cover a newer successful media job', async t => {
  const page = await fixture(t);
  await page.evaluate(() => {
    window.send({ id: 'new', runId: 'new', status: 'succeeded' });
    window.send({ runCreatedAt: new Date(0).toISOString() });
  });
  assert.deepEqual(await feedback(page), { messages: [], strip: '' });
});

test('closing the active tab reads jobs for the cached project', async t => {
  const page = await fixture(t);
  await page.evaluate(() => window.store.getState().closeProjectTab('p'));
  const result = await feedback(page);
  assert.match(result.strip, /Generation failed/);
  assert.deepEqual(result.messages, [result.strip]);
});

test('preserve structured recovery actions and distinguish input from output policy', async t => {
  const page = await fixture(t);
  for (const [code, selector] of [
    ['INSUFFICIENT_BALANCE', 'node-error-cta-insufficient_balance'],
    ['SESSION_EXPIRED', 'node-error-cta-auth_expired'],
    ['INPUT_POLICY_REJECTED', 'node-edit-rejected-input'],
    ['InputAudioSensitiveContentDetected', 'node-edit-rejected-input'],
    ['OutputTextSensitiveContentDetected', null],
    ['OutputImageSensitiveContentDetected.PrivacyInformation', null],
    ['OUTPUT_POLICY_REJECTED', null],
  ]) {
    await page.evaluate(code => {
      window.store.getState().clearToasts();
      window.send({ id: code, runId: code, errorCode: code, runCreatedAt: new Date().toISOString() });
    }, code);
    const result = await feedback(page);
    assert.equal(result.messages.length, 1);
    if (selector) assert.equal(await page.getByTestId(selector).count(), 1);
    else {
      assert.equal(await page.getByTestId('node-edit-rejected-input').count(), 0);
      assert.match(result.strip, /generated content did not pass/);
      assert.equal(result.strip, result.messages[0]);
    }
  }
});

for (const [errorCode, expected, recharge] of [
  ['moderation_service_unavailable', /Please try again/],
  ['safety_check_timeout', /Please try again/],
  ['moderation_rate_limit_exceeded', /Too many requests/],
  ['output_moderation_blocked', /generated content did not pass/],
  ['DataInspectionFailed', /content review/i],
  ['insufficient_credits', /Insufficient workspace credits/, true],
]) {
  test(errorCode + ' shows the safe recovery action without blaming the input', async t => {
    const page = await fixture(t);
    await page.evaluate(errorCode => window.send({ errorCode, errorMessage: 'Private vendor text' }), errorCode);
    const { messages, strip } = await feedback(page);
    assert.equal(await page.getByTestId('node-edit-rejected-input').count(), 0);
    assert.equal(await page.getByTestId('node-error-cta-insufficient_balance').count(), recharge ? 1 : 0);
    assert.match(strip, expected);
    assert.doesNotMatch(strip, /private|vendor/i);
    assert.doesNotMatch(messages.join(' '), /private|vendor/i);
    assert.equal(messages.length, 1);
    assert.match(messages[0], expected);
  });
}

for (const errorCode of ['rate_limit_exceeded', 'too_many_requests']) {
  test(errorCode + ' uses a safe retry message on the node and toast', async t => {
    const page = await fixture(t);
    await page.evaluate(errorCode => window.send({ errorCode, errorMessage: 'private provider text' }), errorCode);
    const { messages, strip } = await feedback(page);
    assert.match(strip, /Too many requests/);
    assert.doesNotMatch(strip, /private provider text/);
    assert.deepEqual(messages, [strip]);
  });
}

test('all Adapt jobs localize terminal codes and hide missing or unrecognized reasons', async t => {
  const page = await fixture(t);
  for (const locale of ['en-US', 'zh-CN']) {
    const messages = await page.evaluate(async locale => {
      const copy = window.getTranslations(locale).remake.studio.linkErrors;
      const results = [];
      for (const kind of ['adapt_analyze', 'adapt_regenerate_suggestions', 'adapt_draft_script',
        'adapt_replan', 'adapt_revise_shot', 'adapt_cast_generate']) {
        for (const snapshot of [
          { status: 'failed', errorMessage: null },
          { job: { status: 'failed', errorCode: 'UNKNOWN_ID', errorMessage: '内部编号 incident-123' } },
          { status: 'failed', errorCode: 'MODEL_TIMEOUT', errorMessage: 'private' },
        ]) {
          try {
            await window.pollCloudResult(async () => snapshot, { kind, jobId: 'j' }, new AbortController().signal);
          } catch (error) {
            results.push(window.remakeErrorMessage(error, 'unexpected fallback', copy));
          }
        }
      }
      return { results, timeout: copy.MODEL_TIMEOUT };
    }, locale);
    const generic = locale === 'en-US' ? 'Generation failed. Please try again.' : '生成失败，请重试';
    assert.deepEqual(messages.results, Array(6).fill([generic, generic, messages.timeout]).flat());
  }
});

test('a successful sibling keeps the failed take visible and retains the image until a new run', async t => {
  const page = await fixture(t);
  await page.evaluate(() => {
    window.send({ id: 'failed' });
    window.send({ id: 'successful', status: 'succeeded' });
  });
  const generic = 'Generation failed. Please try again.';
  assert.deepEqual(await feedback(page), { messages: [generic], strip: generic });
  assert.equal(await page.locator('img[alt="Previous result"]').count(), 1);
  await page.evaluate(() => window.send({ id: 'retry', runId: 'retry', status: 'succeeded' }));
  assert.equal((await feedback(page)).strip, '');
});

test('reconnecting preserves partial failures in either list order and leaves export feedback to the exporter', async t => {
  const page = await fixture(t);
  for (const reverse of [false, true]) {
    await page.evaluate(reverse => {
      const { api, row, workflowJob, store } = window;
      const rows = [
        { ...row, id: 'success', status: 'succeeded' },
        { ...row, id: 'failed' },
        { ...row, id: 'export', runId: 'export', nodeId: '__stitch__' },
      ];
      api.listJobs = async () => (reverse ? rows.reverse() : rows).map(workflowJob);
      store.getState().handleAppEvent({ type: 'connected' });
    }, reverse);
    const generic = 'Generation failed. Please try again.';
    assert.deepEqual(await feedback(page), { messages: [generic], strip: generic });
    assert.deepEqual(await page.evaluate(() => window.store.getState().jobs.map(j => j.id).sort()),
      ['export', 'failed', 'success']);
  }
});

test('graceful reconnect reconciles an active batch and preserves the failed take', async t => {
  const page = await fixture(t);
  await page.evaluate(() => {
    const { api, row, workflowJob, store } = window;
    store.setState({ jobs: [workflowJob({ ...row, status: 'running' })] });
    api.listJobs = async () => [row, { ...row, id: 'sibling', status: 'succeeded' }].map(workflowJob);
    store.getState().handleAppEvent({ type: 'connected', payload: { graceful: true } });
  });
  const generic = 'Generation failed. Please try again.';
  assert.deepEqual(await feedback(page), { messages: [generic], strip: generic });
});

test('film and interactive jobs leave notifications to their own views', async t => {
  const page = await fixture(t);
  await page.evaluate(() => {
    for (const nodeId of ['adapt-film/clip', 'interactive/scene']) {
      window.send({ id: nodeId, nodeId, runId: nodeId });
    }
  });
  assert.deepEqual(await feedback(page), { messages: [], strip: '' });
});

let routeScript;
async function routedFixture(t) {
  if (!routeScript) {
    const bundle = await build({
      stdin: {
        resolveDir: src, loader: 'tsx',
        contents: `
          import React from 'react';
          import { createRoot } from 'react-dom/client';
          import { createMemoryRouter, RouterProvider } from 'react-router';
          import { RootLayout } from './layouts/RootLayout';
          import { WorkspaceLayout } from './layouts/WorkspaceLayout';
          import { ProjectTabBar } from './components/chrome/ProjectTabBar';
          import { initializeStore, useAppStore as store } from './store/useAppStore';
          import { switchWorkspace } from './api/cloud';
          import { workflowJob } from './api/cloudJobs';
          import { api } from './api/client';
          switchWorkspace('workspace');
          initializeStore({ get: () => null, set() {} }).setLocale('en-US');
          const projects = ['p', 'q'].map(id => ({ id, name: id, activeCanvasId: 'b',
            canvases: ['a', 'b'].map(id => ({ id, name: id })) }));
          const canvas = (projectId, id) => ({ projectId, id, name: id, nodes: [], edges: [] });
          store.setState({
            projects, openProjectIds: ['p', 'q'], bootstrapped: true, projectsLoaded: true, agentDock: 'closed',
            route: 'workspace', activeProjectId: 'p', activeCanvasId: 'a', canvases: { 'p:a': canvas('p', 'a') },
            bootstrap: async () => {}, loadAgentTasks: async () => {}, loadSessions: async () => {},
            refreshProjectAssets: async () => {}, refreshCanvasMediaHealth: async () => {},
          });
          api.cloudFeatures = async () => ({ SingleMainShell: true, InteractiveStudio: true });
          api.getCanvas = async (pid, cid) => canvas(pid, cid);
          api.getProject = async pid => ({ project: projects.find(p => p.id === pid), canvases: [canvas(pid, 'b')] });
          api.listJobs = async () => [];
          // Mount the tab controls explicitly because the cloud shell normally supplies them.
          const router = createMemoryRouter([{ element: <RootLayout />, children: [{
            path: '/projects/:projectId/:mode/:canvasId?',
            element: <><ProjectTabBar /><WorkspaceLayout /></>,
          }] }], { initialEntries: ['/projects/p/canvas/a'] });
          const fail = canvasId => store.getState().handleAppEvent({ type: 'job:progress', payload: {
            job: workflowJob({ id: 'j', runId: 'r', projectId: 'p', canvasId, nodeId: 'n',
              status: 'failed', runCreatedAt: new Date().toISOString() }),
          } });
          Object.assign(window, { router, store, fail });
          createRoot(document.querySelector('#root')).render(<RouterProvider router={router} />);
        `,
      },
      tsconfig: src + '../tsconfig.json', bundle: true, write: false, format: 'esm',
      define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"production"' },
      logOverride: { 'ignored-bare-import': 'silent' },
      loader: { '.css': 'text', '.module.css': 'empty', '.svg': 'empty', '.png': 'empty' },
    });
    routeScript = bundle.outputFiles[0].text;
  }
  const page = await browser.newPage();
  t.after(() => page.close());
  page.setDefaultTimeout(4000);
  await page.route('**/*', route => route.request().isNavigationRequest()
    ? route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }) : route.abort());
  await page.goto('http://localhost/');
  await page.addScriptTag({ type: 'module', content: routeScript });
  await page.getByTestId('project-tab-bar').waitFor();
  return page;
}

async function visibleFailures(page) {
  await page.waitForTimeout(400);
  return page.locator('.otv-toast:visible').allTextContents();
}

for (const action of ['switch', 'close']) {
  test('the deferred failure stays visible after tab ' + action, async t => {
    const page = await routedFixture(t);
    await page.evaluate(() => window.fail('b'));
    assert.deepEqual(await visibleFailures(page), []);
    await page.getByRole('tab', { name: 'q', exact: true }).click();
    await page.waitForFunction(() => window.store.getState().activeProjectId === 'q');
    if (action === 'switch') {
      // A project summary without a canvas ID navigates twice as its default canvas loads.
      await page.evaluate(() => window.store.setState(state => ({
        projects: state.projects.map(p => p.id === 'p' ? { id: p.id, name: p.name } : p),
      })));
      await page.getByRole('tab', { name: 'p', exact: true }).click();
    } else {
      await page.getByRole('tab', { name: 'q', exact: true }).locator('.otv-tab-close').click();
    }
    await page.waitForFunction(() => window.router.state.location.pathname === '/projects/p/canvas/b');
    assert.deepEqual(await visibleFailures(page), ['Generation failed. Please try again.']);
  });
}

for (const mode of ['interactive', 'storyboard']) {
  test('the ' + mode + ' route defers failures until the canvas returns', async t => {
    const page = await routedFixture(t);
    await page.evaluate(mode => window.router.navigate('/projects/p/' + mode + '/a'), mode);
    await page.waitForFunction(mode => window.store.getState().viewMode === mode, mode);
    await page.evaluate(() => window.fail('a'));
    assert.deepEqual(await visibleFailures(page), []);
    await page.evaluate(() => window.router.navigate('/projects/p/canvas/a'));
    assert.deepEqual(await visibleFailures(page), ['Generation failed. Please try again.']);
    await page.evaluate(() => window.router.navigate('/projects/p/storyboard/a'));
    await page.evaluate(() => window.router.navigate('/projects/p/canvas/a'));
    assert.deepEqual(await visibleFailures(page), []);
  });
}

test('unconfirmed nodes keep the error strip geometry and match warning toast colors in both themes', async t => {
  const page = await fixture(t, { ...staleNode, errorCode: 'UPSTREAM_TASK_TIMEOUT' });
  await page.addStyleTag({ path: fileURLToPath(import.meta.resolve('open-design-ui/styles.css')) });
  for (const file of ['styles/tokens.css', 'styles/toast.css', 'components/canvas/workspace-panels.css']) {
    await page.addStyleTag({ path: src + file });
  }
  const themes = await page.evaluate(() => {
    document.documentElement.setAttribute('data-od-ui', '');
    const strip = document.querySelector('.otv-node-error-strip');
    const reference = document.createElement('div');
    reference.innerHTML = '<div class="otv-node-error-strip"></div>' +
      '<div class="otv-toast-stack"><div class="otv-toast" data-variant="warning"></div></div>';
    document.body.append(reference);
    const shape = el => {
      const s = getComputedStyle(el);
      return [s.borderRadius, s.borderWidth, s.borderStyle, s.padding, s.fontSize, s.lineHeight];
    };
    const colors = el => [getComputedStyle(el).color, getComputedStyle(el).backgroundColor];
    return ['light', 'dark'].map(theme => {
      document.documentElement.dataset.theme = theme;
      return { shape: shape(strip), error: shape(reference.firstElementChild),
        colors: colors(strip), toast: colors(reference.querySelector('.otv-toast')) };
    });
  });
  for (const { shape, error, colors, toast } of themes) {
    assert.deepEqual(shape, error);
    assert.deepEqual(colors, toast);
  }
  assert.notDeepEqual(themes[0].colors, themes[1].colors);
});

for (const [locale, expected] of [['en-US', 'Result not confirmed. Refresh to check before trying again.'],
  ['zh-CN', '结果未确认，请先刷新查看，再决定要不要重试']]) {
  test('unconfirmed outcomes survive reload and take precedence in mixed failures in ' + locale, async t => {
    const page = await fixture(t, { ...staleNode, errorCode: 'UPSTREAM_TASK_TIMEOUT' });
    await page.addStyleTag({ path: src + 'components/canvas/workspace-panels.css' });
    await page.addStyleTag({ content: '.otv-node { width: 220px }' });
    await page.evaluate(locale => window.mount.setLocale(locale), locale);
    assert.deepEqual(await feedback(page), { messages: [], strip: expected });
    assert.equal(await page.locator('.otv-node-error-strip').getAttribute('data-variant'), 'warning');
    const size = await page.locator('.otv-node-error-summary').evaluate(el => {
      const text = document.createRange();
      text.selectNodeContents(el);
      return { fits: el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight,
        lines: text.getClientRects().length };
    });
    assert.ok(size.fits);
    if (locale === 'zh-CN') assert.ok(size.lines > 0 && size.lines <= 2);
    await page.evaluate(() => {
      window.send({ id: 'other', nodeId: 'other', errorCode: 'invalid_request' });
      window.send({ errorCode: 'GENERATION_RESULT_UNCONFIRMED' });
    });
    assert.deepEqual(await feedback(page), { messages: [expected], strip: expected });
    assert.equal(await page.evaluate(() => window.store.getState().toasts[0].kind), 'warning');
    await page.evaluate(() => window.send({ id: 'retry', runId: 'second', status: 'running',
      runCreatedAt: new Date().toISOString() }));
    assert.equal((await feedback(page)).strip, '');
  });
}

const retryMessage = 'Generation failed. Please try again.';
const refreshMessage = 'Result not confirmed. Refresh to check before trying again.';

test('unconfirmed canvas warnings last 6000 ms while ordinary warnings last 4200 ms', async t => {
  const page = await fixture(t);
  const now = Date.now();
  await page.clock.install({ time: now });
  await page.clock.pauseAt(now + 10000);
  await page.evaluate(() => window.send({ errorCode: 'GENERATION_RESULT_UNCONFIRMED' }));
  await page.clock.runFor(200); // Flush the batch before timing both notices.
  await page.evaluate(() => window.store.getState().pushToast('Check your selection', 'warning'));
  const messages = () => page.evaluate(() => window.store.getState().toasts.map(toast => toast.message));
  await page.clock.runFor(4199);
  assert.equal((await messages()).length, 2);
  await page.clock.runFor(1);
  assert.deepEqual(await messages(), [refreshMessage]);
  await page.clock.runFor(1799);
  assert.deepEqual(await messages(), [refreshMessage]);
  await page.clock.runFor(1);
  assert.deepEqual(await messages(), []);
});

for (const sameNode of [false, true]) {
  for (const unknownFirst of [false, true]) {
    test('late failures across aggregation windows ' + (sameNode ? 'on one node' : 'on separate nodes') +
      (unknownFirst ? ' never downgrade a warning' : ' replace retry with refresh'), async t => {
      const page = await fixture(t);
      const sendFailure = async (id, nodeId, unknown) => {
        await page.evaluate(props => window.send(props), {
          id, nodeId, errorCode: unknown ? 'UPSTREAM_TASK_TIMEOUT' : 'invalid_request',
        });
        // Wait through a real aggregation window before delivering the next take.
        return feedback(page);
      };
      const noticeId = () => page.evaluate(() => window.store.getState().toasts[0]?.id);
      const first = await sendFailure('z', sameNode ? 'n' : 'other', unknownFirst);
      assert.deepEqual(first.messages, [unknownFirst ? refreshMessage : retryMessage]);
      const kind = () => page.evaluate(() => window.store.getState().toasts[0].kind);
      assert.equal(await kind(), unknownFirst ? 'warning' : 'error');
      const original = await noticeId();
      const second = await sendFailure('m', 'n', !unknownFirst);
      assert.deepEqual(second.messages, [refreshMessage]);
      assert.equal(await kind(), 'warning');
      assert.equal(second.strip, sameNode || !unknownFirst ? refreshMessage : retryMessage);
      const upgraded = await noticeId();
      assert.equal(original === upgraded, unknownFirst);
      // A smaller ID can replace the representative take without replacing the notice.
      const third = await sendFailure('a', sameNode ? 'n' : 'another', true);
      assert.deepEqual(third.messages, [refreshMessage]);
      assert.equal(await noticeId(), upgraded);
    });
  }
}

test('legacy boolean notices allow one upgrade and the upgraded record survives a reload', async t => {
  const record = [['r', { time: Date.now(), notified: true }]];
  const page = await fixture(t, undefined, record);
  await page.evaluate(() => window.send({ id: 'a', errorCode: 'invalid_request' }));
  assert.deepEqual((await feedback(page)).messages, []);
  await page.evaluate(() => window.send({ id: 'b', errorCode: 'UPSTREAM_TIMEOUT' }));
  assert.deepEqual((await feedback(page)).messages, [refreshMessage]);
  const saved = await page.evaluate(() => JSON.parse(sessionStorage.getItem(JSON.stringify(['opentv-run-notices', 'workspace']))));
  const reload = await fixture(t, undefined, saved);
  await reload.evaluate(() => {
    window.send({ id: 'a', errorCode: 'invalid_request' });
    window.send({ id: 'b', errorCode: 'UPSTREAM_TIMEOUT' });
  });
  assert.deepEqual(await feedback(reload), { messages: [], strip: refreshMessage });
  const pending = await fixture(t, undefined, [['r', { time: Date.now(), notified: false }]]);
  await pending.evaluate(() => window.send({ errorCode: 'invalid_request' }));
  assert.deepEqual((await feedback(pending)).messages, [retryMessage]);
});

const rejectedResolution = 'Resolution unavailable. Available options include 480p, 720p, 1080p. Adjust the settings and request a new quote.';

for (const locale of ['zh-CN', 'en-US']) {
  for (const errorCode of ['QUOTE_SPEC_UNAVAILABLE', 'INPUT_POLICY_REJECTED']) {
    test('narrow nodes show the full ' + errorCode + ' next to Retry in ' + locale, async t => {
      const page = await fixture(t, { ...staleNode, errorCode, errorMessage: rejectedResolution });
      await page.addStyleTag({ path: fileURLToPath(import.meta.resolve('open-design-ui/styles.css')) });
      for (const file of ['styles/tokens.css', 'components/canvas/workspace-panels.css']) {
        await page.addStyleTag({ path: src + file });
      }
      await page.addStyleTag({ content: '.otv-node { width: 220px }' });
      await page.evaluate(({ locale, errorCode }) => {
        document.documentElement.setAttribute('data-od-ui', '');
        window.mount.setLocale(locale);
        window.send({ errorCode, errorMessage: null });
      }, { locale, errorCode });
      const summary = page.locator('.otv-node-error-summary[data-wrap-error]');
      await summary.waitFor();
      await page.getByTestId('node-retry-btn-n').waitFor();
      if (errorCode === 'QUOTE_SPEC_UNAVAILABLE') assert.match(await summary.textContent(), /480p.*720p.*1080p/);
      for (const theme of ['light', 'dark']) {
        await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
        const size = await summary.evaluate(el => {
          const retry = document.querySelector('.otv-node-error-retry-btn');
          return { clipped: el.scrollHeight > el.clientHeight || el.scrollWidth > el.clientWidth,
            overlap: el.getBoundingClientRect().right > retry.getBoundingClientRect().left };
        });
        assert.deepEqual(size, { clipped: false, overlap: false }, theme);
      }
    });
  }
}

for (const nodeType of ['audio', 'text']) {
  test('a code-only ' + nodeType + ' failure retains the matching output rejection stage', async t => {
    const page = await fixture(t, { ...staleNode, nodeType, errorCode: 'CONTENT_POLICY_VIOLATION',
      errorMessage: 'output_policy_rejected' });
    await page.evaluate(() => window.send({ errorCode: 'CONTENT_POLICY_VIOLATION', errorMessage: null }));
    assert.equal((await feedback(page)).strip, 'The generated content did not pass safety checks. Adjust your prompt and try again.');
    await page.evaluate(() => window.send({ id: 'next', runId: 'next', errorCode: 'CONTENT_POLICY_VIOLATION',
      runCreatedAt: new Date().toISOString() }));
    assert.equal((await feedback(page)).strip, await page.evaluate(() => window.getTranslations('en-US').cloud.contentPolicy));
  });
}

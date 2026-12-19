import { mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test } from '@/playwright/suite';
import { ACTIVE_ARTIFACT_PREVIEW_SELECTOR } from '@/playwright/artifact-preview';
import type { Page } from '@playwright/test';

import { writeFakeVelaBin, seedVelaLoginConfig } from '@/amr';
import { runErrorCard } from '@/playwright/chat';
import { routeAgents, suppressWhatsNew, trackRunRequests } from '@/playwright/mock-factory';
import { T } from '@/timeouts';
import { createFakeAgentRuntimes } from '@/playwright/fake-agents';
import {
  AMR_PERSONAL_WORKSPACE_HEADERS,
  AMR_PERSONAL_WORKSPACE_ITEM,
  createProjectViaApi,
  expectWorkspaceReady,
  gotoEntryHome,
  gotoProject,
  openSettingsDialog,
  putAppConfig,
  seedBrowserConfig,
  sendPrompt,
  settingsSurface,
  STORAGE_KEY,
} from '@/playwright/amr';

let codexRuntime: Awaited<ReturnType<typeof createFakeAgentRuntimes>>['codex'];
const AMR_AGENT = {
  id: 'amr',
  name: 'OpenDesign AMR',
  bin: 'vela',
  available: true,
  version: 'test',
  models: [{ id: 'glm-5', label: 'glm-5' }],
};
const CLAUDE_AGENT = {
  id: 'claude',
  name: 'Claude Code',
  bin: 'claude',
  available: true,
  version: 'test',
  models: [{ id: 'default', label: 'Default' }],
};
const ANTIGRAVITY_AGENT = {
  id: 'antigravity',
  name: 'Antigravity',
  bin: 'antigravity',
  available: true,
  version: 'test',
  models: [{ id: 'default', label: 'Default' }],
};

async function openExecutionSettingsDialog(page: Page) {
  const settings = await openSettingsDialog(page);
  await settings.getByTestId('settings-nav-execution').click();
  return settings;
}

// Timeout-only configure: each test stubs its own catalogs/agents/status
// routes and creates its own project, so order independence holds and the
// file stays splittable across CI shards (a serial group cannot be split).
//
// This must stay a SINGLE call. `test.describe.configure` only overwrites the
// keys it is given, so a later `configure({ timeout })` cannot undo an earlier
// `configure({ mode: 'serial' })` — a second call reading as "timeout-only"
// left the whole file serial, where one failure skipped the eight cases behind
// it and reported them as "did not run" rather than as real results.
// `mode: 'serial'` is also forbidden outright by e2e/AGENTS.md's UI test
// stability rules (a serial group cannot be split across the sharded full pool
// and floors its wall time).
test.describe.configure({ timeout: T.xlong });

test.beforeEach(async ({ page }) => {
  await suppressWhatsNew(page);
});

async function stubCatalogsEmpty(page: Page) {
  await page.route('**/api/skills', async (route) => {
    await route.fulfill({ json: { skills: [] } });
  });
  await page.route('**/api/design-templates', async (route) => {
    await route.fulfill({ json: { designTemplates: [] } });
  });
  await page.route('**/api/design-systems', async (route) => {
    await route.fulfill({ json: { designSystems: [] } });
  });
}

async function stubRuntimeAgents(page: Page) {
  await routeAgents(page, [
    AMR_AGENT,
    {
      id: 'codex',
      name: 'Codex CLI',
      bin: 'codex',
      available: true,
      version: 'test',
      models: [{ id: 'default', label: 'Default' }],
    },
    CLAUDE_AGENT,
    ANTIGRAVITY_AGENT,
  ]);
}

function artifactPreview(page: Page) {
  return page.locator(ACTIVE_ARTIFACT_PREVIEW_SELECTOR).first();
}

function artifactPreviewFrame(page: Page) {
  return page.frameLocator(ACTIVE_ARTIFACT_PREVIEW_SELECTOR);
}

test.beforeAll(async () => {
  const runtimes = await createFakeAgentRuntimes(['codex', 'claude']);
  codexRuntime = runtimes.codex;
});

/*
 * 跑到一半死在钱上的那一轮,**屏幕上只有升级卡**,没有第二张白色通用报错卡。
 *
 * 产品 2026-09-02 裁决:「额度不足和额度耗尽,升级卡各只有一张,**不存在第二张
 * 白色通用报错卡**」(规格 `specs/current/chat-panel-decisions-sheet.md` 的 T60
 * 在 2026-09-07 再次复核确认继续有效)。落点是 `amr-guidance.ts` 里
 * `AMR_INSUFFICIENT_BALANCE` 那一格的 `suppressCard` —— 白卡连同它那颗〔充值〕
 * 一起让位,交给 `ProjectView` 补查钱包读数点亮的升级卡(T61:锚在那一轮下面)。
 *
 * ⚠️ **这条用例以前断言的是〔Top up〕+〔Retry〕,那是白卡上的按钮。** 它在
 * 2026-09-02 裁决之后仍然绿了一天多,原因不是产品还没改:补查当时走的是账号级
 * `/api/integrations/vela/wallet`,而这个夹具**没有 stub 那条路由**,读数落空 →
 * 走「升级卡画不出来就把白卡还回来」的兜底分支。OPEND-2597(`bd5ddea74e`)把补查
 * 钉到夹具真正 stub 的 `/api/workspace/billing` 之后,主分支才第一次被这条用例照到。
 *
 * ⚠️ **交棒不是删除**:钱包读不出确定数字时白卡(充值 + 重试)必须还回来 ——
 * 那是这一轮唯一的自救路径(T60)。那一档由组件级红测
 * `apps/web/tests/components/chat/w62-mid-run-balance-card.test.tsx` 钉着,
 * 这里不再搭一遍同样的浏览器现场(e2e/AGENTS.md「Keep browser witnesses at
 * cross-layer boundaries」)。
 */
test('[P0] @critical AMR insufficient-balance failures open a dialog and preserve the upgrade card, and a fresh send recovers', async ({ page }, testInfo) => {
  await stubCatalogsEmpty(page);
  await stubRuntimeAgents(page);
  const profile = 'local';
  await page.route('**/api/integrations/vela/status', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        loggedIn: true,
        profile,
        configPath: '/tmp/.amr/config.json',
        user: { id: 'balance-user', email: 'balance-ui@example.com', plan: 'free' },
      }),
    });
  });

  const opened: string[] = [];
  await page.route('**/api/amr/web-intent', async (route) => {
    const { target } = route.request().postDataJSON() as { target: string };
    await route.fulfill({ json: { url: `http://localhost:5173${target}` } });
  });
  await page.route('**/api/system/open-external', async (route) => {
    opened.push((route.request().postDataJSON() as { url: string }).url);
    await route.fulfill({ json: { ok: true } });
  });

  const amr = await setupAmrWorkspace(page, {
    assistantText: 'AMR balance retry recovered.',
    failBalanceAtPromptOnce: true,
    fundingCheck: 'available',
    profile,
    requireLoginConfig: false,
    selectedAgentId: 'amr',
  });

  await gotoProject(page, amr.projectId);
  await sendPrompt(page, 'AMR insufficient balance recovery smoke');

  const fundingDialog = page.getByTestId('amr-balance-dialog');
  await expect(fundingDialog).toBeVisible({ timeout: T.long });
  await testInfo.attach('funding-rejection-dialog', {
    body: await page.screenshot(), contentType: 'image/png',
  });
  await fundingDialog.getByRole('button', { name: /Not now|暂不需要|稍后|Later/i }).click();
  await expect(fundingDialog).toBeHidden();

  // 接手方在场:升级卡挂在死掉的那一轮下面,念的是那一刻的**工作区**钱包读数
  // (夹具 `accountBalanceUsd: '20.00'` 走 `/api/workspace/billing?scope=workspace`,
  // 不是账号钱包 —— OPEND-2597)。
  const upgradeCard = page.getByTestId('chat-upgrade-card');
  await expect(upgradeCard).toBeVisible({ timeout: T.long });
  await expect(upgradeCard).toContainText('$20.00');
  await testInfo.attach('funding-rejection-in-project', {
    body: await page.screenshot(), contentType: 'image/png',
  });

  // 让位的那一半:白卡和它那颗〔充值〕一个都不在。用精确定位 + `toHaveCount(0)`,
  // 不用否定式文本匹配 —— 后者在选择器写错时会永远为真。
  await expect(page.locator('[data-user-action-card="run-recovery"]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Top up|充值|儲值/i })).toHaveCount(0);

  // 死在钱上不锁死这条会话:再发一次照样跑得通(假 vela 只失败第一次)。
  // 这一轮没有〔重试〕可点 —— 白卡让位之后,重试这颗按钮跟着它一起走了。
  await sendPrompt(page, 'AMR insufficient balance recovery smoke, second attempt');
  await expect(page.getByText('AMR balance retry recovered.').first()).toBeVisible({ timeout: T.long });

  // 那张卡是**那一轮为什么停下来的凭据**(T61 ④):后面这一轮跑通了,它照旧钉在
  // 原处、读数也不改写。存档账本只增不删(`ChatPane.archiveLowBalanceTurnCard`)。
  await expect(upgradeCard).toBeVisible();
  await expect(upgradeCard).toContainText('$20.00');

  // 卡上那颗唯一的出口是真的通的 —— 个人档 owner 落在 plans 深链上,归因来源
  // 记 `chat_upgrade_card`(和白卡那颗〔充值〕的 `chat_error_recharge` 分开记,
  // 漏斗要读得出「卡」和「报错卡」各带来多少。
  await upgradeCard.getByRole('button').click();
  await expect
    .poll(() =>
        opened.find((href) => {
          const url = new URL(href);
          return (
            url.searchParams.get('od_origin') === 'open_design' &&
            url.searchParams.get('od_entry_source') === 'chat_upgrade_card'
          );
        }) ?? null,
    )
    .toBeTruthy();
});

// YANG-E2E-004/006, RUN-003/011/012: pre-send insufficiency must
// preserve the project draft. The earlier advisory-only expectation here was
// superseded by the current confirmed fundingCheck=insufficient contract.
test('[P0] @critical AMR project preflight retains text and files, rejects other-space recovery, and sends once manually', async ({ page }, testInfo) => {
  await stubRuntimeAgents(page);
  await page.route('**/api/integrations/vela/status', (route) => route.fulfill({ json: {
    loggedIn: true, profile: 'local',
    user: { id: 'funding-user', email: 'funding@example.test', plan: 'go' },
  } }));
  const amr = await setupAmrWorkspace(page, {
    selectedAgentId: 'amr', requireLoginConfig: false, fundingCheck: 'insufficient',
    accountBalanceUsd: '0', assistantText: 'Manual project funding retry completed.',
  });
  const runs = trackRunRequests(page);
  let releaseRun!: () => void;
  const heldRun = new Promise<void>(resolve => { releaseRun = resolve; });
  let runForwarded = false;
  await page.route('**/api/runs', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    await heldRun;
    runForwarded = true;
    await route.fallback();
  });
  try {
    let cancellations = 0;
    let runPosts = 0;
    let runWorkspaceId: string | undefined;
    page.on('request', (request) => {
      if (/\/api\/runs\/[^/]+\/cancel/.test(request.url())) cancellations++;
      if (new URL(request.url()).pathname === '/api/runs' && request.method() === 'POST') {
        runPosts++;
        runWorkspaceId = request.headers()['x-od-workspace-id'];
      }
    });
    const previousArtifact = '<!doctype html><html><body><h1>Existing project output stays intact</h1></body></html>';
    const written = await page.request.post(`/api/projects/${amr.projectId}/files`, {
      headers: { ...AMR_PERSONAL_WORKSPACE_HEADERS },
      data: { name: 'existing-output.html', content: previousArtifact, artifactManifest: {
        version: 1, kind: 'html', title: 'Existing project output', entry: 'existing-output.html',
        renderer: 'html', exports: ['html'],
      } },
    });
    expect(written.ok(), await written.text()).toBeTruthy();
    await gotoProject(page, amr.projectId);
    await page.goto(`/projects/${amr.projectId}/files/existing-output.html`, { waitUntil: 'domcontentloaded' });
    await expectWorkspaceReady(page);
    const existingOutput = artifactPreviewFrame(page).getByRole('heading', { name: 'Existing project output stays intact' });
    await expect(existingOutput).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/projects/${amr.projectId}/conversations/[^/]+/files/existing-output.html`));
    const originalProjectUrl = page.url();
    const input = page.getByTestId('chat-composer-input');
    const prompt = 'Retain this project draft until I explicitly send again';
    await input.fill(prompt);
    const uploaded = page.waitForResponse((response) =>
      response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/upload'));
    await page.getByTestId('chat-file-input').setInputFiles({
      name: 'funding-brief.txt', mimeType: 'text/plain', buffer: Buffer.from('Exact project attachment bytes.\n'),
    });
    expect((await uploaded).ok()).toBeTruthy();
    const attachment = page.getByTestId('staged-attachments').getByTitle('funding-brief.txt', { exact: true });
    await expect(attachment).toBeVisible();
    await expect(page.getByTestId('chat-send')).toBeEnabled();
    const funding = page.waitForResponse((response) =>
      new URL(response.url()).pathname === '/api/workspace/billing/preflight' && response.ok());
    const startedAt = Date.now();
    await input.press('Enter');
    expect((await funding).ok()).toBeTruthy();
    const dialog = page.getByTestId('amr-balance-dialog');
    await expect(dialog).toBeVisible({ timeout: T.long });
    const rejectionElapsedMs = Date.now() - startedAt;
    await expect(input).toHaveText(prompt);
    await expect(attachment).toBeVisible();
    await expect(page).toHaveURL(originalProjectUrl);
    await expect(existingOutput).toBeVisible();
    await expect(page.getByTestId('user-message')).toHaveCount(0);
    await expect(page.getByTestId('chat-run-error-card')).toHaveCount(0);
    await runs.expectNone();
    expect(runPosts).toBe(0);
    expect(runForwarded).toBe(false);
    const persistedAfterRejection = await page.request.get(
      `/api/projects/${amr.projectId}/conversations/${amr.conversationId}/messages`,
      { headers: { ...AMR_PERSONAL_WORKSPACE_HEADERS } },
    );
    expect(persistedAfterRejection.ok()).toBeTruthy();
    expect((await persistedAfterRejection.json()).messages).toEqual([]);
    await testInfo.attach('project-preflight-rejection', { body: await page.screenshot(), contentType: 'image/png' });
    await testInfo.attach('project-preflight-timing', { body: JSON.stringify({ rejectionElapsedMs,
      source: 'isolated browser and daemon, local fake Vela funding-check; no real AMR writer' }), contentType: 'application/json' });

    // Drive the real wallet watcher with exact HTTP identity witnesses. A
    // positive other-space response must not resolve the originating A dialog.
    let recoveredSpace: 'other' | 'origin' = 'other';
    await page.route('**/api/workspace/billing?*', async (route) => {
      const url = new URL(route.request().url());
      if (url.searchParams.get('includePreflight') !== '1') return route.fallback();
      const workspaceId = recoveredSpace === 'other' ? 'unrelated-space-B' : AMR_PERSONAL_WORKSPACE_ITEM.workspaceId;
      const workspaceMemberId = recoveredSpace === 'other' ? 'unrelated-member-B' : AMR_PERSONAL_WORKSPACE_ITEM.workspaceMemberId;
      const observedAt = new Date().toISOString();
      await route.fulfill({ json: {
        summary: null,
        workspaceBalance: { workspaceId, workspaceMemberId, balanceUsd: '10', billingScopeVersion: 2, updatedAt: observedAt, expiresAt: null },
        workspaceRuntime: { workspaceId, workspaceMemberId, status: 'fresh', revision: 'recovery', observedAt,
          hardExpiresAt: new Date(Date.now() + T.xlong).toISOString() },
        authoritativeWorkspaceRead: { workspaceId, workspaceMemberId, observedAt },
      } });
    });
    await page.clock.install();
    const opened: string[] = [];
    await page.route('**/api/amr/web-intent', async (route) => {
      const { target } = route.request().postDataJSON() as { target: string };
      await route.fulfill({ json: { url: `http://localhost:5173${target}` } });
    });
    await page.route('**/api/system/open-external', async (route) => {
      opened.push((route.request().postDataJSON() as { url: string }).url);
      await route.fulfill({ json: { ok: true } });
    });
    await page.getByTestId('amr-balance-dialog-plans').click();
    await expect.poll(() => opened.length).toBe(1);
    const otherRead = page.waitForResponse((response) => response.url().includes('includePreflight=1'));
    await page.clock.fastForward(T.short);
    await otherRead;
    await expect(dialog).toBeVisible();
    await expect(input).toHaveText(prompt);
    await expect(attachment).toBeVisible();
    await runs.expectNone();
    expect(runPosts).toBe(0);
    expect(runForwarded).toBe(false);
    await testInfo.attach('other-space-cannot-recover-project', { body: await page.screenshot(), contentType: 'image/png' });

    recoveredSpace = 'origin';
    const originRead = page.waitForResponse((response) => response.url().includes('includePreflight=1'));
    await page.clock.fastForward(T.short);
    await originRead;
    await expect(dialog).toBeHidden();
    await page.clock.fastForward(T.short * 2);
    await expect(input).toHaveText(prompt);
    await expect(attachment).toBeVisible();
    await runs.expectNone();
    expect(runPosts).toBe(0);
    expect(runForwarded).toBe(false);
    await expect(existingOutput).toBeVisible();
    const persistedAfterRecovery = await page.request.get(
      `/api/projects/${amr.projectId}/conversations/${amr.conversationId}/messages`,
      { headers: { ...AMR_PERSONAL_WORKSPACE_HEADERS } },
    );
    expect(persistedAfterRecovery.ok()).toBeTruthy();
    expect((await persistedAfterRecovery.json()).messages).toEqual([]);
    await testInfo.attach('recovered-project-awaits-manual-send', { body: await page.screenshot(), contentType: 'image/png' });

    // RUN-003 also requires a disconnected client to keep the rejected
    // draft parked when connectivity returns. Exercise the browser's real
    // network boundary here, then let the existing explicit send below prove
    // that reconnection did not grant consent to run the prompt.
    try {
      await page.context().setOffline(true);
      expect(await page.evaluate(() => navigator.onLine)).toBe(false);
      expect(await page.evaluate(async () => {
        try {
          await fetch('/api/health', { cache: 'no-store' });
          return true;
        } catch {
          return false;
        }
      })).toBe(false);
      await expect(input).toHaveText(prompt);
      await expect(attachment).toBeVisible();
      await expect(page).toHaveURL(originalProjectUrl);
      await runs.expectNone();
      expect(runPosts).toBe(0);
    } finally {
      await page.context().setOffline(false);
    }
    expect(await page.evaluate(() => navigator.onLine)).toBe(true);
    expect(await page.evaluate(async () => (await fetch('/api/health', { cache: 'no-store' })).ok)).toBe(true);
    await page.clock.fastForward(T.short * 2);
    await expect(input).toHaveText(prompt);
    await expect(attachment).toBeVisible();
    await expect(page).toHaveURL(originalProjectUrl);
    await runs.expectNone();
    expect(runPosts).toBe(0);

    await writeFakeVelaBin(join(amr.root, 'bin'), {
      sessionId: `manual-funding-${amr.projectId}`, requireLoginConfig: false, requireSetModel: false,
      fundingCheck: { status: 'available', workspaceMemberId: AMR_PERSONAL_WORKSPACE_ITEM.workspaceMemberId, balanceUsd: '10' },
      assistantText: 'Manual project funding retry completed.',
    });
    await expect(page.getByTestId('chat-send')).toBeEnabled();
    const createdRun = page.waitForResponse((response) =>
      new URL(response.url()).pathname === '/api/runs' && response.request().method() === 'POST');
    expect(runForwarded).toBe(false);
    releaseRun();
    await page.getByTestId('chat-send').click();
    const createdResponse = await createdRun;
    expect(createdResponse.status()).toBe(202);
    expect(runForwarded).toBe(true);
    expect(runPosts).toBe(1);
    const { runId } = await createdResponse.json();
    await expect.poll(async () => (await (await page.request.get(`/api/runs/${runId}`, { headers: { ...AMR_PERSONAL_WORKSPACE_HEADERS } })).json()).status,
      { timeout: T.long }).toBe('succeeded');
    await expect(page.getByText('Manual project funding retry completed.').first()).toBeVisible({ timeout: T.long });
    await runs.expectCount(1);
    expect(runs.bodies[0]?.currentPrompt).toBe(prompt);
    expect(runs.bodies[0]?.attachments).toContain('funding-brief.txt');
    expect(runWorkspaceId).toBe(AMR_PERSONAL_WORKSPACE_ITEM.workspaceId);
    expect(cancellations).toBe(0);
    await testInfo.attach('manual-project-send-network', { contentType: 'application/json', body: JSON.stringify({
      createStatus: createdResponse.status(), runCount: runs.bodies.length, currentPrompt: runs.bodies[0]?.currentPrompt,
      attachments: runs.bodies[0]?.attachments, workspaceId: runWorkspaceId, cancellations,
    }) });
  } finally {
    releaseRun();
    runs.dispose?.();
  }
});

test('[P0] @critical AMR auth failures return to the existing sign-in gate without auto-retry', async ({ page }) => {
  await stubCatalogsEmpty(page);
  await stubRuntimeAgents(page);
  let loggedIn = true;
  let loginRequested = false;
  await page.route('**/api/integrations/vela/status', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        loggedIn
          ? {
              loggedIn: true,
              profile: 'local',
              configPath: '/tmp/.amr/config.json',
              user: { id: 'user-1', email: 'ui-amr@example.com', plan: 'free' },
            }
          : {
              loggedIn: false,
              profile: 'local',
              configPath: '/tmp/.amr/config.json',
              user: null,
            },
      ),
    });
  });
  await page.route('**/api/integrations/vela/login', async (route) => {
    loginRequested = true;
    loggedIn = true;
    await route.fulfill({
      status: 202,
      contentType: 'application/json',
      body: JSON.stringify({ pid: 4242, startedAt: new Date().toISOString(), profile: 'local' }),
    });
  });

  const amr = await setupAmrWorkspace(page, {
    assistantText: 'AMR auth auto retry recovered.',
    failAuthAtPromptOnce: true,
    selectedAgentId: 'amr',
  });

  await gotoProject(page, amr.projectId);
  loggedIn = false;
  await sendPrompt(page, 'AMR auth failure recovery smoke');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page).toHaveURL(/\/onboarding$/, { timeout: T.long });
  await expect(page.getByRole('heading', { name: /Welcome to OpenDesign|欢迎使用 OpenDesign/i })).toBeVisible();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  expect(loginRequested).toBe(false);
});

test('[P0] @critical AMR model catalog invalid-key failures return to sign-in without auto-retry', async ({ page }) => {
  await stubCatalogsEmpty(page);
  await stubRuntimeAgents(page);
  let loggedIn = true;
  let loginRequested = false;
  await page.route('**/api/integrations/vela/status', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        loggedIn
          ? {
              loggedIn: true,
              profile: 'prod',
              configPath: '/tmp/.amr/config.json',
              user: { id: 'user-1', email: 'ui-amr@example.com', plan: 'free' },
            }
          : {
              loggedIn: false,
              profile: 'prod',
              configPath: '/tmp/.amr/config.json',
              user: null,
            },
      ),
    });
  });
  await page.route('**/api/integrations/vela/login', async (route) => {
    loginRequested = true;
    loggedIn = true;
    await route.fulfill({
      status: 202,
      contentType: 'application/json',
      body: JSON.stringify({ pid: 4243, startedAt: new Date().toISOString(), profile: 'prod' }),
    });
  });

  const amr = await setupAmrWorkspace(page, {
    assistantText: 'AMR model catalog auth retry recovered.',
    profile: 'prod',
    requireLoginConfig: false,
    selectedAgentId: 'amr',
  });
  const { conversationId, projectId } = amr;

  const userMsgId = `u-${projectId}`;
  const userMsgRes = await page.request.put(
    `/api/projects/${projectId}/conversations/${conversationId}/messages/${userMsgId}`,
    {
      headers: { ...AMR_PERSONAL_WORKSPACE_HEADERS },
      data: {
        role: 'user',
        content: 'please build with AMR',
        createdAt: Date.now() - 2_000,
      },
    },
  );
  expect(userMsgRes.ok(), `upsert user msg: ${await userMsgRes.text()}`).toBeTruthy();

  const assistantMsgId = `a-${projectId}`;
  const assistantMsgRes = await page.request.put(
    `/api/projects/${projectId}/conversations/${conversationId}/messages/${assistantMsgId}`,
    {
      headers: { ...AMR_PERSONAL_WORKSPACE_HEADERS },
      data: {
        role: 'assistant',
        content: '',
        agentId: 'amr',
        runId: `run-${projectId}`,
        runStatus: 'failed',
        createdAt: Date.now() - 1_000,
        startedAt: Date.now() - 1_000,
        preTurnFileNames: [],
        events: [
          {
            kind: 'status',
            label: 'error',
            detail: [
              'json-rpc id 2: AMR model catalog is unavailable.',
              'Error: list Link models: API request failed with status 401: invalid_api_key',
            ].join('\n'),
            code: 'AMR_AUTH_REQUIRED',
          },
        ],
      },
    },
  );
  expect(assistantMsgRes.ok(), `upsert assistant msg: ${await assistantMsgRes.text()}`).toBeTruthy();

  await gotoProject(page, projectId);
  loggedIn = false;
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page).toHaveURL(/\/onboarding$/, { timeout: T.long });
  await expect(page.getByRole('heading', { name: /Welcome to OpenDesign|欢迎使用 OpenDesign/i })).toBeVisible();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  expect(loginRequested).toBe(false);
});

test('[P0] @critical signed-out Cloud switching keeps the existing sign-in gate without auto-retry', async ({ page }) => {
  await stubCatalogsEmpty(page);
  await stubRuntimeAgents(page);
  let loggedIn = false;
  let loginRequested = false;
  await page.route('**/api/integrations/vela/status', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        loggedIn
          ? {
              loggedIn: true,
              profile: 'local',
              configPath: '/tmp/.amr/config.json',
              user: { id: 'switch-user', email: 'switch-amr@example.com', plan: 'free' },
            }
          : {
              loggedIn: false,
              profile: 'local',
              configPath: '/tmp/.amr/config.json',
              user: null,
            },
      ),
    });
  });
  await page.route('**/api/integrations/vela/login', async (route) => {
    loginRequested = true;
    loggedIn = true;
    await route.fulfill({
      status: 202,
      contentType: 'application/json',
      body: JSON.stringify({ pid: 4244, startedAt: new Date().toISOString(), profile: 'local' }),
    });
  });

  const amr = await setupAmrWorkspace(page, {
    assistantText: 'AMR promotion retry recovered.',
    requireLoginConfig: false,
    selectedAgentId: 'codex',
  });
  const { conversationId, projectId } = amr;
  const runRequests = trackRunRequests(page);

  const userMsgId = `u-switch-${projectId}`;
  const userMsgRes = await page.request.put(
    `/api/projects/${projectId}/conversations/${conversationId}/messages/${userMsgId}`,
    {
      headers: { ...AMR_PERSONAL_WORKSPACE_HEADERS },
      data: {
        role: 'user',
        content: 'please recover this failed non-AMR model run',
        createdAt: Date.now() - 2_000,
      },
    },
  );
  expect(userMsgRes.ok(), `upsert user msg: ${await userMsgRes.text()}`).toBeTruthy();

  const assistantMsgId = `a-switch-${projectId}`;
  const assistantMsgRes = await page.request.put(
    `/api/projects/${projectId}/conversations/${conversationId}/messages/${assistantMsgId}`,
    {
      headers: { ...AMR_PERSONAL_WORKSPACE_HEADERS },
      data: {
        role: 'assistant',
        content: '',
        agentId: 'codex',
        runId: `run-switch-${projectId}`,
        runStatus: 'failed',
        createdAt: Date.now() - 1_000,
        startedAt: Date.now() - 1_000,
        preTurnFileNames: [],
        events: [
          {
            kind: 'status',
            label: 'error',
            detail: 'The selected model quota is exhausted for this provider.',
            code: 'RATE_LIMITED',
          },
        ],
      },
    },
  );
  expect(assistantMsgRes.ok(), `upsert assistant msg: ${await assistantMsgRes.text()}`).toBeTruthy();

  await gotoProject(page, projectId);

  const card = runErrorCard(page);
  await expect(card.getByRole('button')).toHaveText([
    'Contact us', 'Export logs', 'Switch to OpenDesign Cloud',
  ]);
  await card.getByRole('button', { name: 'Switch to OpenDesign Cloud', exact: true }).click();

  // OPEND-3205 removes the Settings detour, not the existing authentication
  // gate. Keep the signed-out fixture and require explicit sign-in, with no run.
  await expect(page).toHaveURL(/\/onboarding$/, { timeout: T.medium });
  await expect(page.getByRole('heading', { name: /Welcome to OpenDesign|欢迎使用 OpenDesign/i })).toBeVisible();
  await expect
    .poll(async () => {
      const raw = await page.evaluate((key) => window.localStorage.getItem(key), STORAGE_KEY);
      return raw ? JSON.parse(raw).agentId : null;
    })
    .toBe('amr');
  expect(loginRequested).toBe(false);
  await runRequests.expectNone();
  await expect(page).toHaveURL(/\/onboarding$/);
  runRequests.dispose?.();
});

test('[P0] @critical Settings reopens AMR with the configured profile, account badge, and model catalog', async ({ page }) => {
  await stubCatalogsEmpty(page);
  await routeAgents(page, [
    CLAUDE_AGENT,
    {
      id: 'codex',
      name: 'Codex CLI',
      bin: 'codex',
      available: true,
      version: 'test',
      models: [{ id: 'default', label: 'Default' }],
    },
    AMR_AGENT,
    ANTIGRAVITY_AGENT,
  ]);
  const profile = 'test';
  await page.route('**/api/integrations/vela/status', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        loggedIn: true,
        profile,
        configPath: '/tmp/.amr/config.json',
        user: { id: 'settings-amr-user', email: 'settings-amr@example.com', plan: 'free' },
      }),
    });
  });

  await setupAmrWorkspace(page, {
    profile,
    selectedAgentId: 'amr',
    assistantText: 'AMR settings profile smoke',
  });

  await gotoEntryHome(page);
  const settings = await openExecutionSettingsDialog(page);
  const agentCards = settings.locator('[data-testid^="settings-agent-card-"]');
  await expect(agentCards.first()).toHaveAttribute('data-testid', 'settings-agent-card-amr');
  await settings.getByTestId('settings-agent-select-amr').click();
  await expect(settings.getByTestId('settings-agent-select-amr')).toContainText('settings-amr@example.com');
  await expect(settings.locator('.agent-card-amr-profile-badge')).toContainText(/test/i);

  await settings.getByRole('combobox', { name: 'Model', exact: true }).click();
  const modelPopover = page.getByTestId('settings-agent-model-popover-amr');
  await expect(modelPopover).toBeVisible();
  await expect(modelPopover.getByRole('option', { name: /glm-5/i })).toBeVisible();
  await page.keyboard.press('Escape');
  await settings.getByRole('button', { name: /Back to home/i }).click();
  await expect(settingsSurface(page)).toHaveCount(0);

  const reopened = await openExecutionSettingsDialog(page);
  await expect(reopened.getByTestId('settings-agent-select-amr')).toHaveAttribute('aria-pressed', 'true');
  await expect(reopened.getByTestId('settings-agent-select-amr')).toContainText('settings-amr@example.com');
  await expect(reopened.locator('.agent-card-amr-profile-badge')).toContainText(/test/i);
});

test('[P1] Settings AMR wallet fallback balance renders from the daemon wallet endpoint', async ({ page }) => {
  await stubCatalogsEmpty(page);
  await stubRuntimeAgents(page);
  const profile = 'test';
  let walletCalls = 0;
  const walletUrls: string[] = [];
  await page.route('**/api/integrations/vela/status', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        loggedIn: true,
        profile,
        configPath: '/tmp/.amr/config.json',
        user: { id: 'settings-wallet-user', email: 'settings-wallet@example.com', plan: 'free' },
      }),
    });
  });
  await page.route('**/api/integrations/vela/wallet**', async (route) => {
    walletCalls += 1;
    walletUrls.push(route.request().url());
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        status: 'available',
        profile,
        user: { id: 'settings-wallet-user', email: 'settings-wallet@example.com', plan: 'free' },
        balanceUsd: '1.0000',
        updatedAt: '2026-06-30T03:00:00.000Z',
        fetchedAt: '2026-06-30T03:00:00.000Z',
        stale: false,
        source: 'vela_api',
      }),
    });
  });

  await setupAmrWorkspace(page, {
    profile,
    selectedAgentId: 'amr',
    assistantText: 'AMR wallet refresh smoke',
    accountSummaryAvailable: false,
    workspaceBalanceAvailable: false,
  });

  await gotoEntryHome(page);
  const settings = await openExecutionSettingsDialog(page);
  await settings.getByTestId('settings-agent-select-amr').click();
  await expect(settings.getByTestId('settings-agent-select-amr')).toContainText('settings-wallet@example.com');
  await expect(settings.locator('.agent-card-amr-balance-value')).toContainText('$1.00');
  await expect(settings.locator('.agent-card-amr-wallet-refresh')).toHaveCount(0);
  expect(walletCalls).toBeGreaterThanOrEqual(1);
  expect(walletUrls.every((url) => new URL(url).searchParams.get('refresh') == null)).toBe(true);
});

test('[P1] Settings AMR upgrade opens the attributed plans URL for the active profile', async ({ page }) => {
  await stubCatalogsEmpty(page);
  await stubRuntimeAgents(page);
  const profile = 'test';
  await page.route('**/api/integrations/vela/status', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        loggedIn: true,
        profile,
        configPath: '/tmp/.amr/config.json',
        user: { id: 'settings-upgrade-user', email: 'settings-upgrade@example.com', plan: 'free' },
        account: { plan: 'free', balanceUsd: '0.50' },
      }),
    });
  });
  let openedUrl = '';
  await page.route('**/api/system/open-external', async (route) => {
    const body = route.request().postDataJSON() as { url?: string };
    openedUrl = body.url ?? '';
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true }),
    });
  });

  await setupAmrWorkspace(page, {
    profile,
    selectedAgentId: 'amr',
    assistantText: 'AMR settings upgrade smoke',
  });

  await gotoEntryHome(page);
  const settings = await openExecutionSettingsDialog(page);
  await settings.getByTestId('settings-agent-select-amr').click();
  await expect(settings.getByTestId('settings-agent-select-amr')).toContainText('settings-upgrade@example.com');

  await settings.getByTestId('settings-agent-card-amr-upgrade').click();

  await expect.poll(() => openedUrl).toBeTruthy();
  const url = new URL(openedUrl);
  // T54: generic Upgrade uses this profile's console plan surface.
  expect(url.origin).toBe('https://open-design.powerformer.net');
  expect(url.pathname).toBe('/cloud/dashboard');
  expect(url.searchParams.get('billing')).toBe('plan');
  expect(url.searchParams.get('workspaceId')).toBe(AMR_PERSONAL_WORKSPACE_ITEM.workspaceId);
  expect(url.searchParams.get('od_origin')).toBe('open_design');
  expect(url.searchParams.get('od_entry_source')).toBe('settings_amr_upgrade');
  expect(url.searchParams.get('od_entry_id')).toBeTruthy();
});

test('[P0] @critical Settings preserves AMR account, recharge shortcut, and model catalog after switching runtimes', async ({ page }) => {
  await stubCatalogsEmpty(page);
  await stubRuntimeAgents(page);
  const profile = 'test';
  await page.route('**/api/integrations/vela/status', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        loggedIn: true,
        profile,
        configPath: '/tmp/.amr/config.json',
        user: { id: 'settings-amr-user', email: 'settings-amr-switch@example.com', plan: 'free' },
      }),
    });
  });

  await page.addInitScript(() => {
    const opened: string[] = [];
    (window as Window & { __openedUrls?: string[] }).__openedUrls = opened;
    const originalOpen = window.open.bind(window);
    window.open = ((...args: Parameters<typeof window.open>) => {
      if (typeof args[0] === 'string') opened.push(args[0]);
      return originalOpen(...args);
    }) as typeof window.open;
  });

  await setupAmrWorkspace(page, {
    profile,
    selectedAgentId: 'amr',
    assistantText: 'AMR settings switch smoke',
  });

  await gotoEntryHome(page);
  const settings = await openExecutionSettingsDialog(page);
  await settings.getByTestId('settings-agent-select-amr').click();
  await expect(settings.getByTestId('settings-agent-select-amr')).toHaveAttribute('aria-pressed', 'true');
  await expect(settings.getByTestId('settings-agent-select-amr')).toContainText('settings-amr-switch@example.com');
  await expect(settings.locator('.agent-card-amr-profile-badge')).toContainText(/test/i);
  await expect(settings.getByRole('link', { name: /Manage|管理/i })).toBeVisible();

  await settings.getByRole('combobox', { name: 'Model', exact: true }).click();
  let modelPopover = page.getByTestId('settings-agent-model-popover-amr');
  await expect(modelPopover).toBeVisible();
  await expect(modelPopover.getByRole('option', { name: /glm-5/i })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(modelPopover).toHaveCount(0);

  await settings.getByTestId('settings-agent-select-codex').click();
  await expect(settings.getByTestId('settings-agent-select-codex')).toHaveAttribute('aria-pressed', 'true');
  await expect(settings.getByTestId('settings-agent-select-amr')).toContainText('OpenDesign');

  await settings.getByTestId('settings-agent-select-amr').click();
  await expect(settings.getByTestId('settings-agent-select-amr')).toHaveAttribute('aria-pressed', 'true');
  await expect(settings.getByTestId('settings-agent-select-amr')).toContainText('settings-amr-switch@example.com');
  await expect(settings.locator('.agent-card-amr-profile-badge')).toContainText(/test/i);
  const amrConsole = settings.getByRole('link', { name: /Manage|管理/i });
  await expect(amrConsole).toBeVisible();
  await expect(amrConsole).toHaveAttribute('href', /source=open_design/);

  await settings.getByRole('combobox', { name: 'Model', exact: true }).click();
  modelPopover = page.getByTestId('settings-agent-model-popover-amr');
  await expect(modelPopover).toBeVisible();
  await modelPopover.getByRole('option', { name: /glm-5/i }).click();

  await expect
    .poll(async () => {
      const raw = await page.evaluate((key) => window.localStorage.getItem(key), STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    })
    .toMatchObject({
      agentId: 'amr',
      agentModels: {
        amr: {
          model: expect.stringMatching(/glm-5/i),
        },
      },
    });
});

test('[P0] after an AMR failure the user can switch to Codex and complete a fresh run', async ({ page }) => {
  await stubCatalogsEmpty(page);
  await stubRuntimeAgents(page);
  // The user can still leave a failed Cloud run by selecting a local runtime;
  // keep the status response authenticated until that switch is complete so
  // the mandatory Cloud sign-in gate does not preempt the Settings action.
  await page.route('**/api/integrations/vela/status', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        loggedIn: true,
        profile: 'local',
        configPath: '/tmp/.amr/config.json',
        user: { id: 'switch-to-codex', email: 'switch-to-codex@example.com', plan: 'free' },
      }),
    });
  });

  const amr = await setupAmrWorkspace(page, {
    failAuthAtPrompt: true, selectedAgentId: 'amr', fundingCheck: 'available',
  });

  await gotoProject(page, amr.projectId);
  await sendPrompt(page, 'AMR auth failure before switch smoke');
  await expect(runErrorCard(page)).toContainText(
    /Sign in to see your projects and continue the conversation|AMR sign-in is required/i,
    { timeout: T.long },
  );
  const settings = await openExecutionSettingsDialog(page);
  await settings.getByTestId('settings-agent-select-codex').click();
  await expect
    .poll(async () => {
      const raw = await page.evaluate((key) => window.localStorage.getItem(key), STORAGE_KEY);
      return raw ? JSON.parse(raw).agentId : null;
    })
    .toBe('codex');
  await page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);

  await sendPrompt(page, 'Create a deterministic smoke artifact');
  await expect(artifactPreview(page)).toBeVisible({ timeout: 20_000 });
  await expect(
    artifactPreviewFrame(page).getByRole('heading', {
      name: 'Real Daemon Smoke',
    }),
  ).toBeVisible();
});

// G16: CLI failures offer only the Cloud switch; classification and raw diagnostics remain.
test('[P0] CLI upstream outages preserve guidance with only the Cloud switch', async ({ page }) => {
  await stubCatalogsEmpty(page);
  await stubRuntimeAgents(page);
  const root = join(tmpdir(), `open-design-upstream-ui-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  const runtimes = await createFakeAgentRuntimes({ root: join(root, 'agents'), runtimeIds: ['claude'] });
  const config = {
    mode: 'daemon',
    apiKey: '',
    baseUrl: '',
    model: '',
    agentId: 'claude',
    skillId: null,
    designSystemId: null,
    onboardingCompleted: true,
    privacyDecisionAt: 1,
    mediaProviders: {},
    agentModels: {
      claude: { model: 'default', reasoning: 'default' },
    },
    agentCliEnv: {
      claude: runtimes.claude.env,
    },
  };

  await seedBrowserConfig(page, config);
  await putAppConfig(page, config);

  const projectId = `upstream-ui-${Date.now()}`.replace(/[^A-Za-z0-9._-]/g, '-');
  const { conversationId } = await createProjectViaApi(page, projectId, 'Upstream outage recovery');

  const userMsgId = `u-${projectId}`;
  const userMsgRes = await page.request.put(
    `/api/projects/${projectId}/conversations/${conversationId}/messages/${userMsgId}`,
    {
      headers: { ...AMR_PERSONAL_WORKSPACE_HEADERS },
      data: {
        role: 'user',
        content: 'please build something',
        createdAt: Date.now() - 2_000,
      },
    },
  );
  expect(userMsgRes.ok(), `upsert user msg: ${await userMsgRes.text()}`).toBeTruthy();

  const assistantMsgId = `a-${projectId}`;
  const assistantMsgRes = await page.request.put(
    `/api/projects/${projectId}/conversations/${conversationId}/messages/${assistantMsgId}`,
    {
      headers: { ...AMR_PERSONAL_WORKSPACE_HEADERS },
      data: {
        role: 'assistant',
        content: '',
        agentId: 'claude',
        runId: `run-${projectId}`,
        runStatus: 'failed',
        createdAt: Date.now() - 1_000,
        startedAt: Date.now() - 1_000,
        preTurnFileNames: [],
        events: [
          {
            kind: 'status',
            label: 'error',
            detail: 'The model provider is temporarily unavailable.',
            code: 'UPSTREAM_UNAVAILABLE',
          },
        ],
      },
    },
  );
  expect(assistantMsgRes.ok(), `upsert assistant msg: ${await assistantMsgRes.text()}`).toBeTruthy();

  await gotoProject(page, projectId);

  const card = runErrorCard(page);
  await expect(card).toContainText('Model service unavailable', { timeout: T.long });
  await expect(card.getByTestId('chat-run-error-description')).toHaveText(
    'The upstream model service provider is experiencing temporary issues. Please try again shortly or switch to another model.',
  );
  await expect(card.getByRole('button')).toHaveText([
    'Contact us', 'Export logs', 'Switch to OpenDesign Cloud',
  ]);
  await expect(card.getByRole('button', { name: /^Retry$/i })).toHaveCount(0);
  await expect(card).not.toContainText('The model provider is temporarily unavailable.');
  await expect(page.getByText(/Model call failed/i)).toHaveCount(0);
});

test('[P1] zh-CN context-limit guidance offers only Cloud switching and keeps raw source off the card', async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.setItem('open-design:locale', 'zh-CN');
    window.localStorage.setItem('open-design:locale-source', 'manual');
  });
  await stubCatalogsEmpty(page);
  await stubRuntimeAgents(page);

  const config = {
    mode: 'daemon',
    apiKey: '',
    baseUrl: '',
    model: '',
    agentId: 'codex',
    skillId: null,
    designSystemId: null,
    onboardingCompleted: true,
    privacyDecisionAt: 1,
    mediaProviders: {},
    agentModels: {
      codex: { model: 'default', reasoning: 'default' },
    },
    agentCliEnv: {
      codex: codexRuntime.env,
    },
  };
  await seedBrowserConfig(page, config);
  await putAppConfig(page, config);

  const projectId = `prompt-too-large-ui-${Date.now()}`.replace(/[^A-Za-z0-9._-]/g, '-');
  const { conversationId } = await createProjectViaApi(page, projectId, 'Prompt too large guidance');

  const userMsgRes = await page.request.put(
    `/api/projects/${projectId}/conversations/${conversationId}/messages/u-${projectId}`,
    {
      headers: { ...AMR_PERSONAL_WORKSPACE_HEADERS },
      data: {
        role: 'user',
        content: 'please build with a very large attachment set',
        createdAt: Date.now() - 2_000,
      },
    },
  );
  expect(userMsgRes.ok(), `upsert user msg: ${await userMsgRes.text()}`).toBeTruthy();

  const rawDetail = 'context window exceeded: estimated 250000 tokens for this run.';
  const assistantMsgRes = await page.request.put(
    `/api/projects/${projectId}/conversations/${conversationId}/messages/a-${projectId}`,
    {
      headers: { ...AMR_PERSONAL_WORKSPACE_HEADERS },
      data: {
        role: 'assistant',
        content: '',
        agentId: 'codex',
        agentName: 'Codex CLI',
        runId: `run-${projectId}`,
        runStatus: 'failed',
        createdAt: Date.now() - 1_000,
        startedAt: Date.now() - 1_000,
        preTurnFileNames: [],
        events: [
          {
            kind: 'status',
            label: 'error',
            detail: rawDetail,
            code: 'AGENT_PROMPT_TOO_LARGE',
          },
        ],
      },
    },
  );
  expect(assistantMsgRes.ok(), `upsert assistant msg: ${await assistantMsgRes.text()}`).toBeTruthy();

  await gotoProject(page, projectId);

  const card = runErrorCard(page);
  await expect(card).toContainText('对话内容过长', { timeout: T.long });
  // L7 revision 96 approved context-limit wording; preserve the original code/detail fixture.
  await expect(card.getByTestId('chat-run-error-description')).toHaveText(
    '当前上下文已超出模型可处理的长度，请新建对话后再试。',
  );
  await expect(card.getByRole('button')).toHaveText([
    '联系我们', '导出日志', '切换到 OpenDesign Cloud',
  ]);
  await expect(card.getByRole('button', { name: '重试', exact: true })).toHaveCount(0);

  // 卡上不再有「错误详情」折叠(用户 2026-08-27):既没有那颗〔查看详情〕,
  // 上游原文也不出现在卡上的任何地方。
  await expect(card.getByRole('button', { name: /查看详情/ })).toHaveCount(0);
  await expect(card).not.toContainText(rawDetail);
});

// G16 replaces terminal/retry actions on this CLI error card with the single Cloud action.
test('[P0] antigravity rate limits keep classification and use only the Cloud switch', async ({ page }) => {
  await stubCatalogsEmpty(page);
  await stubRuntimeAgents(page);
  // This case owns the signed-in in-project switch. The signed-out gate is
  // covered separately above, without relying on another worker test's login.
  await page.route('**/api/integrations/vela/status*', async (route) => {
    await route.fulfill({ json: {
      loggedIn: true, profile: 'local',
      user: { id: 'antigravity-switch-user', email: 'antigravity-switch@example.com', plan: 'free' },
    } });
  });
  let oauthLaunchCalls = 0;
  await page.route('**/api/agents/antigravity/oauth-launch', async (route) => {
    oauthLaunchCalls += 1;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true }),
    });
  });

  const config = {
    mode: 'daemon',
    apiKey: '',
    baseUrl: '',
    model: '',
    agentId: 'antigravity',
    skillId: null,
    designSystemId: null,
    onboardingCompleted: true,
    privacyDecisionAt: 1,
    mediaProviders: {},
    agentModels: {
      antigravity: { model: 'default', reasoning: 'default' },
    },
  };

  await seedBrowserConfig(page, config);
  await putAppConfig(page, config);

  const projectId = `antigravity-ui-${Date.now()}`.replace(/[^A-Za-z0-9._-]/g, '-');
  const { conversationId } = await createProjectViaApi(page, projectId, 'Antigravity rate limit recovery');

  const userMsgId = `u-${projectId}`;
  const userMsgRes = await page.request.put(
    `/api/projects/${projectId}/conversations/${conversationId}/messages/${userMsgId}`,
    {
      headers: { ...AMR_PERSONAL_WORKSPACE_HEADERS },
      data: {
        role: 'user',
        content: 'please build something',
        createdAt: Date.now() - 2_000,
      },
    },
  );
  expect(userMsgRes.ok(), `upsert user msg: ${await userMsgRes.text()}`).toBeTruthy();

  const assistantMsgId = `a-${projectId}`;
  const assistantMsgRes = await page.request.put(
    `/api/projects/${projectId}/conversations/${conversationId}/messages/${assistantMsgId}`,
    {
      headers: { ...AMR_PERSONAL_WORKSPACE_HEADERS },
      data: {
        role: 'assistant',
        content: '',
        agentId: 'antigravity',
        runId: `run-${projectId}`,
        runStatus: 'failed',
        createdAt: Date.now() - 1_000,
        startedAt: Date.now() - 1_000,
        preTurnFileNames: [],
        events: [
          {
            kind: 'status',
            label: 'error',
            detail: 'Switch to another Antigravity model before retrying this run.',
            code: 'RATE_LIMITED',
          },
        ],
      },
    },
  );
  expect(assistantMsgRes.ok(), `upsert assistant msg: ${await assistantMsgRes.text()}`).toBeTruthy();

  await gotoProject(page, projectId);

  const originalUrl = page.url();
  const runRequests = trackRunRequests(page);
  const card = runErrorCard(page);
  await expect(card).toContainText('Model service is busy', { timeout: T.long });
  await expect(card).not.toContainText('Switch to another Antigravity model before retrying this run.');
  await expect(card.getByRole('button')).toHaveText([
    'Contact us', 'Export logs', 'Switch to OpenDesign Cloud',
  ]);
  await expect(card.getByRole('button', { name: /Switch model in terminal|^Retry$/i })).toHaveCount(0);
  await card.getByRole('button', { name: 'Switch to OpenDesign Cloud', exact: true }).click();
  await expect(page.getByText('Switched to OpenDesign Cloud. Please resend your task.', { exact: true })).toBeVisible();
  await expect(page).toHaveURL(originalUrl);
  await runRequests.expectNone();
  expect(oauthLaunchCalls).toBe(0);
  runRequests.dispose?.();
});

test('[P0] membership RPM limit after tool completion shows the reset time and allows retry', async ({ page }, testInfo) => {
  await stubRuntimeAgents(page);
  const amr = await setupAmrWorkspace(page, {
    selectedAgentId: 'amr',
    requireLoginConfig: false,
    membershipRpmFailureOnce: '[code=tier_limit_exceeded] membership rpm limit exceeded: 3/2 resets 2026-10-30T02:47:00Z',
    assistantText: 'Recovered after RPM reset.',
  });
  await gotoProject(page, amr.projectId);
  await sendPrompt(page, 'Exercise membership RPM rejection');
  const card = runErrorCard(page);
  await expect(card).toBeVisible({ timeout: T.long });
  await expect(card).toContainText('Too many requests');
  await expect(card).toContainText(/retry after .*47/i);
  await testInfo.attach('membership-rpm-reset', { body: await page.screenshot(), contentType: 'image/png' });
  await card.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(page.getByText('Recovered after RPM reset.', { exact: true }).first()).toBeVisible({ timeout: T.long });
});

async function setupAmrWorkspace(
  page: Page,
  options: {
    membershipRpmFailureOnce?: string;
    failAuthAtPrompt?: boolean;
    failAuthAtPromptOnce?: boolean;
    failBalanceAtPrompt?: boolean;
    failBalanceAtPromptOnce?: boolean;
    failModelListInvalidApiKey?: boolean;
    profile?: string;
    requireLoginConfig?: boolean;
    selectedAgentId: 'amr' | 'codex';
    seedLoginConfig?: boolean;
    assistantText?: string;
    accountSummaryAvailable?: boolean;
    accountBalanceUsd?: string;
    workspaceBalanceAvailable?: boolean;
    fundingCheck?: 'available' | 'insufficient' | 'unknown';
  },
) {
  await stubCatalogsEmpty(page);

  const root = join(tmpdir(), `open-design-amr-ui-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  const homeDir = join(root, 'home');
  const fakeVelaSessionId = `fake-amr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const velaBin = await writeFakeVelaBin(join(root, 'bin'), {
    sessionId: fakeVelaSessionId,
    ...(options.membershipRpmFailureOnce ? { membershipRpmFailureOnce: options.membershipRpmFailureOnce } : {}),
    ...(options.fundingCheck ? { fundingCheck: { status: options.fundingCheck,
      workspaceMemberId: AMR_PERSONAL_WORKSPACE_ITEM.workspaceMemberId } } : {}),
    ...(options.assistantText !== undefined ? { assistantText: options.assistantText } : {}),
    ...(options.failAuthAtPrompt !== undefined ? { failAuthAtPrompt: options.failAuthAtPrompt } : {}),
    ...(options.failAuthAtPromptOnce !== undefined ? { failAuthAtPromptOnce: options.failAuthAtPromptOnce } : {}),
    ...(options.failBalanceAtPrompt !== undefined ? { failBalanceAtPrompt: options.failBalanceAtPrompt } : {}),
    ...(options.failBalanceAtPromptOnce !== undefined
      ? { failBalanceAtPromptOnce: options.failBalanceAtPromptOnce }
      : {}),
    ...(options.failModelListInvalidApiKey !== undefined
      ? { failModelListInvalidApiKey: options.failModelListInvalidApiKey }
      : {}),
    ...(options.requireLoginConfig !== undefined ? { requireLoginConfig: options.requireLoginConfig } : {}),
    requireSetModel: false,
  });
  await mkdir(homeDir, { recursive: true });
  if (options.seedLoginConfig !== false) {
    await seedVelaLoginConfig(homeDir, { email: 'ui-amr@example.com', profile: options.profile ?? 'local' });
  }

  const config = {
    mode: 'daemon',
    apiKey: '',
    baseUrl: '',
    model: '',
    agentId: options.selectedAgentId,
    skillId: null,
    designSystemId: null,
    onboardingCompleted: true,
    privacyDecisionAt: 1,
    mediaProviders: {},
    agentModels: {
      amr: { model: 'default', reasoning: 'default' },
      codex: { model: 'default', reasoning: 'default' },
    },
    agentCliEnv: {
      amr: {
        VELA_BIN: velaBin,
        HOME: homeDir,
        OPENCODE_TEST_HOME: homeDir,
        VELA_LINK_URL: 'http://localhost:18081',
        VELA_RUNTIME_KEY: 'fake-runtime-key',
        FAKE_VELA_SESSION_ID: fakeVelaSessionId,
        ...(options.profile ? { OPEN_DESIGN_AMR_PROFILE: options.profile } : {}),
      },
      codex: codexRuntime.env,
    },
  };

  await seedBrowserConfig(page, config);
  await putAppConfig(page, config);

  const projectId = `amr-ui-${Date.now()}`.replace(/[^A-Za-z0-9._-]/g, '-');
  const { conversationId } = await createProjectViaApi(
    page,
    projectId,
    'AMR UI failure smoke',
    {
      accountBalanceUsd: options.accountBalanceUsd ?? '20.00',
      accountCredits: 2_000,
      accountPlan: 'free',
      ...(options.accountSummaryAvailable !== undefined
        ? { accountSummaryAvailable: options.accountSummaryAvailable }
        : {}),
      ...(options.workspaceBalanceAvailable !== undefined
        ? { workspaceBalanceAvailable: options.workspaceBalanceAvailable }
        : {}),
    },
  );
  return { projectId, conversationId, homeDir, root, velaBin };
}

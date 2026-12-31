import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import express from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAnalyticsService } from '../src/analytics.js';
import { readAppConfig, writeAppConfig } from '../src/app-config.js';
import {
  cancelVelaLogin,
  isVelaLoginSupervisorSettled,
  parseVelaAuthAttemptId,
  parseVelaLoginActivation,
  readVelaLoginStatus,
  spawnVelaLoginWithFallback,
} from '../src/integrations/vela.js';
import { isLocalSameOrigin } from '../src/origin-validation.js';
import { registerAttributionRoutes } from '../src/routes/attribution.js';
import { requestExpress } from './helpers/express-request.js';

// `vela login` is a device-authorization flow: it prints the activation URL and
// user code to stdout BEFORE it best-effort opens the browser, and warns on
// stderr when the auto-open failed (see apps/cli/internal/commands/login.go in
// the vela repo). The daemon spawns vela login headless (piped stdio) and the
// UI only ever showed a spinner, so when the browser failed to open the user
// had no URL to fall back to and stared at a 5-minute dead spinner. This parser
// recovers the URL/code/warning so the host can surface them. The expected
// stdout matches vela's exact `Fprintf` format strings.
describe('parseVelaLoginActivation', () => {
  const stdout =
    'Open this URL to continue:\n' +
    'https://app.openalternative.ai/device?user_code=AB12-CD34\n' +
    '\n' +
    'Code: AB12-CD34\n';

  it('extracts the activation URL and user code from vela login stdout', () => {
    const activation = parseVelaLoginActivation(stdout, '');
    expect(activation.activationUrl).toBe(
      'https://app.openalternative.ai/device?user_code=AB12-CD34',
    );
    expect(activation.userCode).toBe('AB12-CD34');
    expect(activation.browserOpenFailed).toBe(false);
  });

  it('flags browserOpenFailed when vela warns it could not open the browser', () => {
    const stderr =
      'Warning: could not open browser automatically: exec: "open": executable file not found in $PATH\n';
    const activation = parseVelaLoginActivation(stdout, stderr);
    expect(activation.activationUrl).toBe(
      'https://app.openalternative.ai/device?user_code=AB12-CD34',
    );
    expect(activation.browserOpenFailed).toBe(true);
  });

  it('does not mistake the user_code query param inside the URL for the Code line', () => {
    const activation = parseVelaLoginActivation(stdout, '');
    // The URL itself contains `user_code=AB12-CD34`; the parser must read the
    // code from the dedicated `Code:` line, not from the URL.
    expect(activation.userCode).toBe('AB12-CD34');
    expect(activation.activationUrl).not.toContain(' ');
  });

  it('returns nulls before vela has printed anything (slow CreateDeviceAuthorization)', () => {
    const activation = parseVelaLoginActivation('', '');
    expect(activation.activationUrl).toBeNull();
    expect(activation.userCode).toBeNull();
    expect(activation.browserOpenFailed).toBe(false);
  });
});

describe('parseVelaAuthAttemptId', () => {
  it('accepts only lowercase canonical UUIDv4 values', () => {
    expect(parseVelaAuthAttemptId({
      authAttemptId: '936da01f-9abd-4d9d-80c7-02af85c822a8',
    })).toBe('936da01f-9abd-4d9d-80c7-02af85c822a8');
    expect(parseVelaAuthAttemptId({
      authAttemptId: '936DA01F-9ABD-4D9D-80C7-02AF85C822A8',
    })).toBeNull();
  });
});

describe('Vela login acquisition passthrough', () => {
  const receiptMaxAge = 30 * 24 * 60 * 60 * 1000;
  const fiveMinutes = 5 * 60 * 1000;
  const openDesignReceipt = ['.open-design', 'install-attribution.json'];
  const velaReceipt = ['.config', 'vela', 'install-attribution.json'];
  const desktop = {
    token: 'odtoken_desktop_first',
    landingPage: 'open-design.ai/download/desktop',
    pageName: 'Desktop download',
    downloadSource: 'mac_where_froms',
    installCommand: 'desktop_installer_macos',
    utmSource: 'newsletter',
    utmMedium: 'email',
    utmCampaign: 'desktop-launch',
    utmContent: '/:hero',
    utmTerm: 'desktop editor',
  };
  const cli = {
    v: 1,
    downloadToken: 'odtoken_cli_first',
    sourcePage: 'https://open-design.ai/install/cli?token=secret#hash',
    installSource: 'CLI downloads',
    installCommand: 'npm:global',
    utmSource: 'community',
    utmMedium: 'referral',
    utmCampaign: 'cli-launch',
    utmContent: '/:cli',
    utmTerm: 'command line',
  };
  const desktopEnv = {
    OPEN_DESIGN_AMR_DOWNLOAD_TOKEN: 'odtoken_desktop_first',
    OPEN_DESIGN_AMR_LANDING_PAGE: 'open-design.ai/download/desktop',
    OPEN_DESIGN_AMR_INSTALL_SOURCE: 'Desktop download',
    OPEN_DESIGN_AMR_INSTALL_COMMAND: 'desktop_installer_macos',
    OPEN_DESIGN_AMR_UTM_SOURCE: 'newsletter',
    OPEN_DESIGN_AMR_UTM_MEDIUM: 'email',
    OPEN_DESIGN_AMR_UTM_CAMPAIGN: 'desktop-launch',
    OPEN_DESIGN_AMR_UTM_CONTENT: '/:hero',
    OPEN_DESIGN_AMR_UTM_TERM: 'desktop editor',
  };
  const cliEnv = {
    OPEN_DESIGN_AMR_DOWNLOAD_TOKEN: 'odtoken_cli_first',
    OPEN_DESIGN_AMR_LANDING_PAGE: 'open-design.ai/install/cli',
    OPEN_DESIGN_AMR_INSTALL_SOURCE: 'CLI downloads',
    OPEN_DESIGN_AMR_INSTALL_COMMAND: 'npm:global',
    OPEN_DESIGN_AMR_UTM_SOURCE: 'community',
    OPEN_DESIGN_AMR_UTM_MEDIUM: 'referral',
    OPEN_DESIGN_AMR_UTM_CAMPAIGN: 'cli-launch',
    OPEN_DESIGN_AMR_UTM_CONTENT: '/:cli',
    OPEN_DESIGN_AMR_UTM_TERM: 'command line',
  };
  const activationQuery = { deviceId: 'fixture-device', locale: 'zh-CN' };
  const cliQuery = {
    ...activationQuery,
    od_download_token: 'odtoken_cli_first',
    od_landing_page: 'open-design.ai/install/cli',
    od_install_source: 'CLI downloads',
    od_install_command: 'npm:global',
    utm_source: 'community',
    utm_medium: 'referral',
    utm_campaign: 'cli-launch',
    utm_content: '/:cli',
    utm_term: 'command line',
  };
  const desktopQuery = {
    ...activationQuery,
    od_download_token: 'odtoken_desktop_first',
    od_landing_page: 'open-design.ai/download/desktop',
    od_install_source: 'Desktop download',
    od_install_command: 'desktop_installer_macos',
    utm_source: 'newsletter',
    utm_medium: 'email',
    utm_campaign: 'desktop-launch',
    utm_content: '/:hero',
    utm_term: 'desktop editor',
  };

  let root: string;
  let home: string;
  let dataDir: string;
  let installationFile: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'od-vela-activation-'));
    home = join(root, 'home');
    dataDir = join(root, 'namespace');
    const installDir = join(root, 'channel');
    installationFile = join(installDir, 'installation.json');
    await mkdir(installDir, { recursive: true });
    vi.stubEnv('OD_INSTALLATION_DIR', installDir);
  });

  afterEach(async () => {
    try {
      await stopLogin();
    } finally {
      vi.useRealTimers();
      vi.unstubAllEnvs();
      await rm(root, { recursive: true, force: true });
    }
  });

  async function stopLogin() {
    cancelVelaLogin();
    await vi.waitFor(() => expect(isVelaLoginSupervisorSettled()).toBe(true));
  }

  async function writeReceipt(parts: string[], raw: string) {
    const file = join(home, ...parts);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, raw, 'utf8');
  }

  async function startLogin(pathname: string, inheritedEnv: NodeJS.ProcessEnv = {}) {
    const activationUrl = `https://fake-vela.example${pathname}?deviceId=fixture-device&locale=zh-CN`;
    const captureFile = join(root, 'child-login.json');
    const fixture = join(root, 'vela.mjs');
    // Capture the actual OS child environment and let the daemon parse stdout.
    await writeFile(fixture, `#!/usr/bin/env node
import { writeFileSync } from 'node:fs';
const args = process.argv.slice(2);
if (args[0] !== 'login') process.exit(2);
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  /^OPEN_DESIGN_AMR_(?:DOWNLOAD_TOKEN|LANDING_PAGE|INSTALL_|UTM_)/.test(key)));
writeFileSync(${JSON.stringify(captureFile)}, JSON.stringify({ args, env }));
console.log(${JSON.stringify(`Open this URL to continue:\n${activationUrl}\n\nCode: FIXTURE-CODE`)});
process.stdin.resume();
`, { mode: 0o700 });
    let bin = fixture;
    if (process.platform === 'win32') {
      bin = join(root, 'vela.cmd');
      await writeFile(bin, `@"${process.execPath}" "${fixture}" %*\r\n`);
    }

    const baseEnv = {
      HOME: home,
      USERPROFILE: home,
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      OPEN_DESIGN_AMR_PROFILE: 'local',
      ...inheritedEnv,
    };
    await spawnVelaLoginWithFallback({
      baseEnv,
      configuredEnv: { VELA_BIN: bin },
      dataDir,
      proxyApiUrl: 'http://127.0.0.1:17000/api/integrations/vela/api-proxy',
      waitForActivation: true,
    });
    const login = readVelaLoginStatus(baseEnv);
    expect(login).toMatchObject({ loggedIn: false, loginInFlight: true, profile: 'local', userCode: 'FIXTURE-CODE' });
    const url = new URL(login.activationUrl!);
    expect(url.origin).toBe('https://fake-vela.example');
    expect(url.pathname).toBe(pathname);
    const { args, env } = JSON.parse(await readFile(captureFile, 'utf8'));
    expect(args[0]).toBe('login');
    return { env, url };
  }

  it.each(['/cli/activate', '/cloud/cli/activate'])('forwards all desktop properties to the child and %s URL', async (pathname) => {
    const capturedAt = new Date().toISOString();
    await writeFile(installationFile, JSON.stringify({ acquisitionAttribution: { ...desktop, capturedAt } }));
    await writeReceipt(openDesignReceipt, JSON.stringify({ ...cli, capturedAt }));

    const { env, url } = await startLogin(pathname);

    expect(env).toEqual(desktopEnv);
    expect(Object.fromEntries(url.searchParams)).toEqual(desktopQuery);
  });

  it.each([
    { receipt: '.open-design', parts: openDesignReceipt, tokenless: false },
    { receipt: '.config/vela', parts: velaReceipt, tokenless: false },
    { receipt: '.config/vela', parts: velaReceipt, tokenless: true },
  ])('forwards the fresh CLI receipt from $receipt (tokenless desktop attribution: $tokenless)', async ({ parts, tokenless }) => {
    const capturedAt = new Date(Date.now() - receiptMaxAge + fiveMinutes).toISOString();
    await writeFile(installationFile, JSON.stringify({
      installationId: 'local-installation-id',
      ...(tokenless ? { acquisitionAttribution: { landingPage: desktop.landingPage, capturedAt } } : {}),
    }));
    await writeReceipt(parts, JSON.stringify({ ...cli, capturedAt }));

    const { env, url } = await startLogin('/cli/activate');

    expect.soft(env).toEqual(cliEnv);
    expect(Object.fromEntries(url.searchParams)).toEqual(cliQuery);
  });

  it('drops desktop and external CLI attribution after identity rotation and forwards new touches', async () => {
    const capturedAt = '2026-07-10T00:00:00.000Z';
    const acquisitionResetAt = '2026-07-10T00:00:00.001Z';
    const newCapturedAt = '2026-07-10T00:00:00.002Z';
    const originalReceipt = JSON.stringify({ ...cli, capturedAt });
    const receiptAtCutoff = JSON.stringify({ ...cli, capturedAt: acquisitionResetAt });
    const newDesktopToken = 'odtoken_desktop_after_reset';
    const newDesktopPage = 'open-design.ai/download/after-reset';
    const ledgerResponse = (landingPage: string) => Response.json({
      status: 'consumed',
      webDistinctId: 'fixture-browser',
      properties: {
        od_landing_page: landingPage,
        od_page_name: desktop.pageName,
        od_utm_source: desktop.utmSource,
        od_utm_medium: desktop.utmMedium,
        od_utm_campaign: desktop.utmCampaign,
        od_utm_content: desktop.utmContent,
        od_utm_term: desktop.utmTerm,
      },
    });
    const app = express();
    const origin = 'http://127.0.0.1:17000';
    registerAttributionRoutes(app, {
      analytics: createAnalyticsService({ dataDir, env: {} }),
      appConfig: { readAppConfig },
      http: { isLocalSameOrigin, resolvedPortRef: { current: 17000 } },
      paths: { RUNTIME_DATA_DIR: dataDir },
      env: { HOME: home, OD_ATTRIBUTION_LEDGER_URL: 'https://ledger.test/api/attribution' },
      fetchImpl: vi.fn<typeof fetch>()
        .mockResolvedValueOnce(ledgerResponse(desktop.landingPage))
        .mockResolvedValueOnce(ledgerResponse(newDesktopPage)),
    });
    const claim = async (token: string) => {
      const response = await requestExpress(app, `${origin}/api/attribution/claim`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token, source: desktop.downloadSource, platform: 'macos' }),
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ status: 'claimed', merged: true });
    };

    vi.setSystemTime(new Date(capturedAt));
    await writeReceipt(openDesignReceipt, originalReceipt);
    await writeAppConfig(dataDir, { installationId: 'before-delete', telemetry: { metrics: true } });
    await claim(desktop.token);
    expect(JSON.parse(await readFile(installationFile, 'utf8'))).toEqual({
      installationId: 'before-delete',
      acquisitionAttribution: { ...desktop, capturedAt },
      attributionClaimedAt: capturedAt,
      attributionClaimResultAt: capturedAt,
    });

    vi.setSystemTime(new Date(acquisitionResetAt));
    await writeReceipt(velaReceipt, receiptAtCutoff);
    await writeAppConfig(dataDir, { installationId: 'after-delete' });
    expect(JSON.parse(await readFile(installationFile, 'utf8'))).toEqual({
      installationId: 'after-delete', acquisitionResetAt,
    });
    const resetLogin = await startLogin('/cloud/cli/activate');
    expect(resetLogin.env).toEqual({});
    expect(Object.fromEntries(resetLogin.url.searchParams)).toEqual(activationQuery);
    await stopLogin();

    vi.setSystemTime(new Date(newCapturedAt));
    const freshReceipt = JSON.stringify({ ...cli, downloadToken: 'odtoken_cli_after_reset', capturedAt: newCapturedAt });
    await writeReceipt(velaReceipt, freshReceipt);
    const cliLogin = await startLogin('/cloud/cli/activate');
    expect(cliLogin.env).toEqual({ ...cliEnv, OPEN_DESIGN_AMR_DOWNLOAD_TOKEN: 'odtoken_cli_after_reset' });
    expect(Object.fromEntries(cliLogin.url.searchParams)).toEqual({ ...cliQuery, od_download_token: 'odtoken_cli_after_reset' });
    await stopLogin();

    await claim(newDesktopToken);
    const desktopLogin = await startLogin('/cloud/cli/activate');
    expect(desktopLogin.env).toEqual({
      ...desktopEnv, OPEN_DESIGN_AMR_DOWNLOAD_TOKEN: newDesktopToken, OPEN_DESIGN_AMR_LANDING_PAGE: newDesktopPage,
    });
    expect(Object.fromEntries(desktopLogin.url.searchParams)).toEqual({
      ...desktopQuery, od_download_token: newDesktopToken, od_landing_page: newDesktopPage,
    });
    expect(await readFile(join(home, ...openDesignReceipt), 'utf8')).toBe(originalReceipt);
    expect(await readFile(join(home, ...velaReceipt), 'utf8')).toBe(freshReceipt);
  });

  it.each(['expired', 'malformed JSON', 'unsupported version', 'missing'] as const)('reaches activation with receipt state %s and no acquisition variables', async (problem) => {
    const capturedAt = new Date(Date.now() - (problem === 'expired' ? receiptMaxAge + fiveMinutes : fiveMinutes)).toISOString();
    await writeFile(installationFile, JSON.stringify({ installationId: 'local-installation-id' }));
    if (problem !== 'missing') {
      const raw = problem === 'malformed JSON'
        ? '{"v":1,"downloadToken":'
        : JSON.stringify({ ...cli, v: problem === 'unsupported version' ? 2 : 1, capturedAt });
      for (const parts of [openDesignReceipt, velaReceipt]) await writeReceipt(parts, raw);
    }
    const pollutedEnv = Object.fromEntries(Object.keys(desktopEnv).map((key) => [key, 'undefined']));

    const { env, url } = await startLogin('/cloud/cli/activate', pollutedEnv);

    expect(env).toEqual({});
    expect(url.href).toBe('https://fake-vela.example/cloud/cli/activate?deviceId=fixture-device&locale=zh-CN');
  });
});

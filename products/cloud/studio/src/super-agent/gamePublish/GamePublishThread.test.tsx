// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../i18n/I18n';
import { setCloudFeatureOverridesForTest } from '../../utils/cloudFeatures';
import { setCachedCloudDisklessMode } from '../../utils/cloudRuntime';
import { GamePublishPanel } from './GamePublishPanel';
import { gamePublishActions, gamePublishSessionFor, resetGamePublishStore } from './gamePublishStore';

const sentEvents = vi.hoisted(() => [] as Array<{ event: string; properties: Record<string, unknown> }>);
vi.mock('../../motion/reporting', async importOriginal => {
  const actual = await importOriginal<typeof import('../../motion/reporting')>();
  return {
    ...actual,
    send: vi.fn((event: string, properties: Record<string, unknown>) => {
      sentEvents.push({ event, properties });
    }),
  };
});
const handoff = vi.fn();
vi.mock('../../motion/superAgentHandoff', () => ({ queueSuperAgentHandoff: (payload: unknown) => handoff(payload) }));
const startBgTask = vi.fn();
vi.mock('../backgroundSuperAgentTask', () => ({
  startBackgroundSuperAgentTask: (...args: unknown[]) => startBgTask(...args),
}));
const getChat = vi.fn();
const stopChat = vi.fn();
const deleteChat = vi.fn();
vi.mock('../superAgentClient', () => ({
  SILENT_PUBLISH_CHAT_PREFIX: '__opengame_publish_bg__:',
  trackSilentPublishChat: vi.fn(() => () => {}),
  getSuperAgentChat: (...args: unknown[]) => getChat(...args),
  stopSuperAgentChat: (...args: unknown[]) => stopChat(...args),
  deleteSuperAgentChat: (...args: unknown[]) => deleteChat(...args),
}));
const wx = vi.hoisted(() => ({
  state: vi.fn(),
  listCredentials: vi.fn(),
  saveKey: vi.fn(),
  setAppId: vi.fn(),
  confirm: vi.fn(),
  confirmUpload: vi.fn(),
  ipCheck: vi.fn(),
  preview: vi.fn(),
  upload: vi.fn(),
}));
vi.mock('./wechatClient', async importOriginal => ({
  ...(await importOriginal<typeof import('./wechatClient')>()),
  wechatClient: wx,
}));
const authMock = vi.hoisted(() => ({
  state: 'signed-out' as 'signed-in' | 'signed-out',
  startSignIn: vi.fn(),
}));
vi.mock('../../motion/AccountSettings', () => ({
  useAccountSummary: () => ({ account: { state: authMock.state }, error: null }),
}));
vi.mock('./useOpenDesignPublishSignIn', () => ({
  useOpenDesignPublishSignIn: () => ({
    account: { state: authMock.state },
    signedIn: authMock.state === 'signed-in',
    authorizing: false,
    signingIn: false,
    startSignIn: authMock.startSignIn,
  }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function settle() {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
  await new Promise(resolve => setTimeout(resolve, 0));
}

describe('GamePublish right-panel consolidation', () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    sentEvents.length = 0;
    resetGamePublishStore();
    handoff.mockReset();
    startBgTask.mockReset();
    startBgTask.mockResolvedValue({ ok: false, reason: 'no-agent' });
    getChat.mockReset();
    stopChat.mockReset();
    stopChat.mockResolvedValue({ ok: true });
    deleteChat.mockReset();
    deleteChat.mockResolvedValue({ ok: true });
    for (const fn of Object.values(wx)) fn.mockReset();
    wx.listCredentials.mockResolvedValue({ saved: [] });
    authMock.state = 'signed-out';
    authMock.startSignIn.mockReset();
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
    setCloudFeatureOverridesForTest(null);
    setCachedCloudDisklessMode(null);
    resetGamePublishStore();
    host.remove();
  });

  it('renders a single top stepper with clickable completed nodes, shows adapting state silently, and hides manual fix/bypass buttons on error', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/play/index.html')) {
        return new Response('<!DOCTYPE html><html><head><title>Farm</title></head><body><script>console.log(1)</script></body></html>', { headers: { 'content-type': 'text/html' } });
      }
      return new Response('missing', { status: 404 });
    }));

    gamePublishActions.open({ artifactId: 'game:farm', chatId: 'chat-1', gameId: 'farm', gameTitle: 'Farm' });
    gamePublishActions.setLinkToo('game:farm', false);
    gamePublishActions.choose('game:farm', 'xiaohongshu', { signedIn: false });
    await settle();

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GamePublishPanel artifactId="game:farm" />
        </I18nProvider>,
      );
    });

    // Only one top stepper exists; zero duplicate collapsed step rows below.
    expect(host.querySelectorAll('.om-gp-stepper-item')).toHaveLength(2);
    expect(host.querySelector('.om-gp-accordion')).toBeNull();
    expect(host.querySelector('.om-gp-step-row')).toBeNull();
    expect(host.textContent).toContain('farm-xiaohongshu.zip');
    expect(host.textContent).toContain('Download farm-xiaohongshu.zip');
    // Technical checks and ES2017 noise must stay hidden when there are no blocking errors.
    expect(host.textContent).not.toContain('ES2017');
    expect(host.textContent).not.toContain('Inline scripts');
    expect(host.textContent).not.toContain('index.html at the root');

    // Advance to Step 2, verify primary external console CTA + weakened confirmation button + no "Download again".
    await act(async () => {
      gamePublishActions.completeStep('game:farm');
    });
    expect(gamePublishSessionFor('game:farm')?.stepIndex).toBe(1);
    expect(host.querySelector('.om-gp-step-row')).toBeNull();
    expect(host.textContent).not.toContain('Download again');
    const primaryLink = host.querySelector('a.om-gp-primary') as HTMLAnchorElement | null;
    expect(primaryLink?.textContent).toContain('Open Builder Hub');
    const docLink = host.querySelector('a.om-gp-doc-link') as HTMLAnchorElement | null;
    expect(docLink?.textContent).toContain('Mini Tool docs');
    const submitBtn = [...host.querySelectorAll('button.om-gp-secondary')].find(btn => btn.textContent?.includes('I submitted it'));
    expect(submitBtn).toBeTruthy();

    // Click Step 1 in the top stepper to return, then jump back to Step 2 without re-downloading.
    const step1Btn = host.querySelector('.om-gp-stepper-btn') as HTMLButtonElement | null;
    expect(step1Btn).toBeTruthy();
    await act(async () => step1Btn!.click());
    expect(gamePublishSessionFor('game:farm')).toMatchObject({ stepIndex: 0, maxStepIndex: 1 });
    expect(host.textContent).toContain('farm-xiaohongshu.zip');
    expect(host.textContent).toContain('Continue to next step');
    // Step 2 node in the top stepper stays unlocked and clickable so the user can jump straight back.
    const step2Btn = host.querySelector('.om-gp-stepper-item[data-state="unlocked"] .om-gp-stepper-btn') as HTMLButtonElement | null;
    expect(step2Btn).toBeTruthy();
    await act(async () => step2Btn!.click());
    expect(gamePublishSessionFor('game:farm')?.stepIndex).toBe(1);
    // Return to Step 1 for the adapting/error test below.
    await act(async () => {
      gamePublishActions.editStep('game:farm', 0);
    });

    // While silent auto-adaptation is running, render calm adapting state with no manual fix buttons.
    let resolveBg!: (value: unknown) => void;
    startBgTask.mockImplementationOnce(() => new Promise(resolve => { resolveBg = resolve; }));
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/play/index.html')) {
        return new Response('<!DOCTYPE html><html><head><script src="https://cdn.example.com/app.js"></script></head><body></body></html>', { headers: { 'content-type': 'text/html' } });
      }
      return new Response('missing', { status: 404 });
    }));
    let buildPromise!: Promise<void>;
    await act(async () => {
      buildPromise = gamePublishActions.buildPackage('game:farm');
      for (let i = 0; i < 40; i += 1) {
        if (gamePublishSessionFor('game:farm')?.package?.state === 'adapting') break;
        await new Promise(resolve => setTimeout(resolve, 5));
      }
    });
    expect(host.textContent).toContain('Adapting for Xiaohongshu Mini Tool…');
    expect(host.textContent).not.toContain('Let Agent fix');
    expect(host.textContent).not.toContain('Download anyway');

    // Once auto-adapt fails/unavailable, surface plain guidance + Try again ONLY (no manual fix/bypass buttons).
    await act(async () => {
      resolveBg({ ok: false, reason: 'no-agent' });
      await buildPromise;
    });
    expect(host.textContent).toContain('1 issue(s) need fixing before upload');
    expect(host.textContent).toContain('cdn.example.com');
    expect(host.textContent).toContain('Move external scripts, fonts, or images into local game files');
    expect(host.textContent).toContain('Try again');
    expect(host.textContent).not.toContain('Let Agent fix');
    expect(host.textContent).not.toContain('Rebuild');
    expect(host.textContent).not.toContain('Download anyway');
    expect(handoff).not.toHaveBeenCalled();
  });

  it('completes Douyin Mini Game directly inside the right-hand panel without touching the Agent', async () => {
    gamePublishActions.open({ artifactId: 'game:dy', chatId: 'chat-1', gameId: 'dy', gameTitle: 'Runner' });
    gamePublishActions.setLinkToo('game:dy', false);
    gamePublishActions.choose('game:dy', 'douyin-minigame', { signedIn: false });

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GamePublishPanel artifactId="game:dy" />
        </I18nProvider>,
      );
    });

    expect(handoff).not.toHaveBeenCalled();
    expect(host.textContent).toContain('Configure Douyin ad unit IDs');
    const buildBtn = [...host.querySelectorAll('button.om-gp-primary')].find(btn => btn.textContent?.includes('Build package')) as HTMLButtonElement | undefined;
    expect(buildBtn).toBeTruthy();
    await act(async () => {
      buildBtn!.click();
      await settle();
    });
    expect(gamePublishSessionFor('game:dy')?.stepIndex).toBe(1);
    expect(host.textContent).toContain('Download the Douyin Mini Game package');
    expect(handoff).not.toHaveBeenCalled();
  });

  it('asks before the TapTap tile starts the Agent, and sends nothing when the user only wants the steps', async () => {
    gamePublishActions.open({ artifactId: 'game:tap', chatId: 'chat-1', gameId: 'tap', gameTitle: 'Runner' });
    gamePublishActions.setLinkToo('game:tap', false);
    gamePublishActions.choose('game:tap', 'taptap', { signedIn: false });

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GamePublishPanel artifactId="game:tap" />
        </I18nProvider>,
      );
    });
    const button = (label: string) => [...host.querySelectorAll('button')].find(btn => btn.textContent?.trim() === label);

    // Choosing the tile opens the confirmation card; the conversation is untouched.
    const offer = host.querySelector('[data-testid="game-publish-agent-offer"]');
    expect(offer?.textContent).toContain('Let the Agent publish this to TapTap?');
    expect(offer?.textContent).toContain('Publish “Runner” to TapTap');
    expect(offer?.querySelectorAll('ol li')).toHaveLength(3);
    expect(host.querySelectorAll('.om-gp-stepper-item')).toHaveLength(5);
    expect(handoff).not.toHaveBeenCalled();

    // "Just show me the steps": the first step shows and nothing is sent.
    await act(async () => button('Just show me the steps')!.click());
    expect(host.querySelector('[data-testid="game-publish-agent-offer"]')).toBeNull();
    expect(host.querySelector('.om-gp-step-card')).toBeTruthy();
    expect(handoff).not.toHaveBeenCalled();

    // The offer stays one click away, and only confirming it starts the Agent.
    await act(async () => button('Let the Agent publish it for me')!.click());
    expect(handoff).not.toHaveBeenCalled();
    await act(async () => button('Start with the Agent')!.click());
    expect(handoff).toHaveBeenCalledTimes(1);
    expect(handoff).toHaveBeenCalledWith(expect.objectContaining({ prompt: 'Publish “Runner” to TapTap', existingChatId: 'chat-1', autoSend: true }));
    expect(host.querySelector('[data-testid="game-publish-agent-offer"]')).toBeNull();
    expect(button('Let the Agent publish it for me')).toBeUndefined();
  });

  it('runs WeChat Mini Game as a 3-step workflow inside the right-hand panel without polluting the conversation', async () => {
    const blockedStatus = {
      gameId: 'wx-game',
      appid: 'wx0123456789abcdef',
      hasKey: true,
      keyRejected: false,
      project: { exists: false, hasGameJs: false, hasGameJson: false, totalBytes: 0, mainPackageLimitBytes: 4194304, portReady: false },
      steps: [
        { key: 'account', status: 'done', later: false },
        { key: 'appid', status: 'done', later: false },
        { key: 'key', status: 'done', later: false },
        { key: 'ip', status: 'todo', later: false },
        { key: 'port', status: 'todo', later: false },
        { key: 'preview', status: 'todo', later: false },
        { key: 'upload', status: 'todo', later: false },
        { key: 'testers', status: 'todo', later: false },
        { key: 'category', status: 'todo', later: true },
        { key: 'review', status: 'todo', later: true },
        { key: 'filing', status: 'todo', later: true },
        { key: 'release', status: 'todo', later: true },
      ],
      current: 'ip',
      ipCheck: { allowed: false, ip: '203.0.113.9', checkedAt: 'now' },
      preview: null,
      upload: null,
      uploadedVersion: null,
      nextVersion: '1.0.0',
    };
    const readyStatus = {
      ...blockedStatus,
      project: { exists: true, hasGameJs: true, hasGameJson: true, totalBytes: 512000, mainPackageLimitBytes: 4194304, portReady: true },
      steps: blockedStatus.steps.map(step => (['ip', 'port'].includes(step.key) ? { ...step, status: 'done' } : step)),
      current: 'preview',
      ipCheck: { allowed: true, checkedAt: 'now' },
    };
    wx.state.mockResolvedValueOnce(blockedStatus).mockResolvedValue(readyStatus);

    gamePublishActions.open({ artifactId: 'game:wx', chatId: 'chat-1', gameId: 'wx-game', gameTitle: 'Goose' });
    gamePublishActions.setLinkToo('game:wx', false);
    gamePublishActions.choose('game:wx', 'wechat', { signedIn: false });
    await settle();

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GamePublishPanel artifactId="game:wx" />
        </I18nProvider>,
      );
    });

    // WeChat stays inside the right-hand panel as a 3-step stepper without touching the Agent.
    expect(handoff).not.toHaveBeenCalled();
    expect(host.querySelectorAll('.om-gp-stepper-item')).toHaveLength(3);
    expect(host.textContent).toContain('Configure WeChat Mini Game');
    expect(host.textContent).toContain('203.0.113.9');
    expect(host.textContent).toContain('Copy IP');
    expect(host.textContent).toContain('I added it, check again');

    // Once setup and porting are complete, Step 3 unlocks with Preview code on the left and Upload on the right.
    await act(async () => {
      await gamePublishActions.refreshWechat('game:wx');
      gamePublishActions.setWechatStep('game:wx', 2);
    });
    expect(host.textContent).toContain('Preview & upload');
    const step3Buttons = [...host.querySelectorAll('.om-gp-step-actions-row button')];
    expect(step3Buttons).toHaveLength(2);
    expect(step3Buttons[0]?.className).toContain('om-gp-secondary');
    expect(step3Buttons[0]?.textContent).toContain('Create the preview code');
    expect(step3Buttons[1]?.className).toContain('om-gp-primary');
    expect(step3Buttons[1]?.textContent).toContain('Upload version 1.0.0');
    // Collapsible ad-unit section starts collapsed for ad-free games
    const adsDetails = host.querySelector('details.om-gp-wx-ads-box') as HTMLDetailsElement | null;
    expect(adsDetails).toBeTruthy();
    expect(adsDetails?.open).toBe(false);
    expect(host.textContent).toContain('Ad unit IDs (optional)');
    expect(host.textContent).toContain('Ad-free test');
  });

  it('auto-opens WeChat Step 3 ad unit IDs when placements exist and forwards them on preview', async () => {
    const step3Status = {
      gameId: 'wx-ads',
      appid: 'wx1234567890abcdef',
      hasKey: true,
      keyRejected: false,
      project: { exists: true, hasGameJs: true, hasGameJson: true, totalBytes: 12000, mainPackageLimitBytes: 4194304, portReady: true },
      steps: [
        'account', 'appid', 'key', 'ip', 'port', 'preview', 'upload', 'testers', 'category', 'review', 'filing', 'release',
      ].map(key => ({
        key,
        status: ['account', 'appid', 'key', 'ip', 'port'].includes(key) ? 'done' : 'todo',
        later: ['category', 'review', 'filing', 'release'].includes(key),
      })),
      current: 'preview',
      ipCheck: { allowed: true, checkedAt: 'now' },
      preview: null,
      upload: null,
      uploadedVersion: null,
      nextVersion: '1.0.0',
      adsConfig: {
        rewardedUnitId: 'adunit-wx-saved',
        declaredPlacements: [{ id: 'revive', kind: 'rewarded' }],
      },
    };
    wx.state.mockResolvedValue(step3Status);
    wx.preview.mockResolvedValue({
      ...step3Status,
      current: 'upload',
      preview: { createdAt: 'now', qrcodeUrl: '/motion-api/publish/wechat/preview-image/abc' },
    });

    gamePublishActions.open({ artifactId: 'game:wx-ads', chatId: 'chat-1', gameId: 'wx-ads', gameTitle: 'Ad Runner' });
    gamePublishActions.setLinkToo('game:wx-ads', false);
    gamePublishActions.choose('game:wx-ads', 'wechat', { signedIn: false });
    await settle();

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GamePublishPanel artifactId="game:wx-ads" />
        </I18nProvider>,
      );
    });

    const adsDetails = host.querySelector('details.om-gp-wx-ads-box') as HTMLDetailsElement | null;
    expect(adsDetails?.open).toBe(true);
    expect(host.textContent).toContain('1 configured');
    expect(host.textContent).toContain('revive');

    const previewBtn = [...host.querySelectorAll('.om-gp-step-actions-row button')].find(btn => btn.textContent?.includes('Create the preview code')) as HTMLButtonElement | undefined;
    expect(previewBtn).toBeTruthy();
    await act(async () => {
      previewBtn!.click();
      await settle();
    });
    expect(wx.preview).toHaveBeenCalledWith('wx-ads', {
      rewardedUnitId: 'adunit-wx-saved',
      interstitialUnitId: '',
      bannerUnitId: '',
    });
  });

  it('lets users upload the WeChat .key file before entering AppID, auto-fills AppID from filename, and advances on Next step', async () => {
    const baseSteps = (done: string[]) => [
      'account', 'appid', 'key', 'ip', 'port', 'preview', 'upload', 'testers', 'category', 'review', 'filing', 'release',
    ].map(key => ({
      key,
      status: done.includes(key) ? 'done' : 'todo',
      later: ['category', 'review', 'filing', 'release'].includes(key),
    }));
    const emptyStatus = {
      gameId: 'wx-fresh',
      appid: null,
      hasKey: false,
      keyRejected: false,
      project: { exists: false, hasGameJs: false, hasGameJson: false, totalBytes: 0, mainPackageLimitBytes: 4194304, portReady: false },
      steps: baseSteps([]),
      current: 'account',
      ipCheck: null,
      preview: null,
      upload: null,
      uploadedVersion: null,
      nextVersion: '1.0.0',
    };
    const savedStatus = {
      ...emptyStatus,
      appid: 'wxabcdef0123456789',
      hasKey: true,
      steps: baseSteps(['account', 'appid', 'key']),
      current: 'ip',
    };
    const ipOkStatus = {
      ...savedStatus,
      steps: baseSteps(['account', 'appid', 'key', 'ip']),
      current: 'port',
      ipCheck: { allowed: true, checkedAt: 'now' },
    };

    wx.state.mockResolvedValueOnce(emptyStatus).mockResolvedValue(savedStatus);
    wx.setAppId.mockResolvedValue({ ...emptyStatus, appid: 'wxabcdef0123456789' });
    wx.saveKey.mockResolvedValue({ appid: 'wxabcdef0123456789', hasKey: true, savedAt: 'now' });
    wx.ipCheck.mockResolvedValue(ipOkStatus);

    gamePublishActions.open({ artifactId: 'game:wx-fresh', chatId: 'chat-1', gameId: 'wx-fresh', gameTitle: 'Goose' });
    gamePublishActions.setLinkToo('game:wx-fresh', false);
    gamePublishActions.choose('game:wx-fresh', 'wechat', { signedIn: false });
    await settle();

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GamePublishPanel artifactId="game:wx-fresh" />
        </I18nProvider>,
      );
    });

    // Open WeChat console sits at the top as the primary CTA before AppID/key fields; Next step is visible and disabled at the bottom.
    const consoleTop = host.querySelector('.om-gp-wx-console a.om-gp-primary') as HTMLAnchorElement | null;
    expect(consoleTop?.textContent).toContain('Open WeChat console');
    const cardText = host.querySelector('.om-gp-step-card')?.textContent ?? '';
    expect(cardText.indexOf('Open WeChat console')).toBeLessThan(cardText.indexOf('AppID'));
    expect(cardText.indexOf('Upload key')).toBeLessThan(cardText.indexOf('Next step'));

    // Key picker is enabled before AppID is entered; Next step stays disabled until AppID and key are both ready.
    const chooseKeyBtn = [...host.querySelectorAll('button')].find(btn => btn.textContent?.includes('Choose the .key file')) as HTMLButtonElement | undefined;
    expect(chooseKeyBtn).toBeTruthy();
    expect(chooseKeyBtn!.disabled).toBe(false);
    const nextSecondary = [...host.querySelectorAll('button.om-gp-secondary')].find(btn => btn.textContent?.trim() === 'Next step') as HTMLButtonElement | undefined;
    expect(nextSecondary).toBeTruthy();
    expect(nextSecondary!.disabled).toBe(true);

    // Upload a standard WeChat key file first: AppID auto-fills from filename and Next step becomes the primary action.
    const fileInput = host.querySelector('input[type="file"]') as HTMLInputElement;
    const keyFile = new File(['-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----\n'], 'private.wxabcdef0123456789.key', { type: 'text/plain' });
    Object.defineProperty(fileInput, 'files', { value: [keyFile], configurable: true });
    await act(async () => {
      fileInput.dispatchEvent(new Event('change', { bubbles: true }));
      await settle();
    });

    expect(wx.setAppId).toHaveBeenCalledWith('wx-fresh', 'wxabcdef0123456789');
    expect(wx.saveKey).toHaveBeenCalledWith('wxabcdef0123456789', expect.stringContaining('PRIVATE KEY'));
    const appidInput = host.querySelector('input.om-gp-input') as HTMLInputElement;
    expect(appidInput.value).toBe('wxabcdef0123456789');
    expect(host.querySelector('.om-gp-wx-console a.om-gp-secondary')).toBeTruthy();

    const nextPrimary = host.querySelector('button.om-gp-primary') as HTMLButtonElement | null;
    expect(nextPrimary?.textContent).toContain('Next step');
    expect(nextPrimary?.disabled).toBe(false);

    await act(async () => {
      nextPrimary!.click();
      await settle();
    });
    expect(wx.ipCheck).toHaveBeenCalledWith('wx-fresh');
    expect(gamePublishSessionFor('game:wx-fresh')?.wechat?.selectedStep).toBe(1);
    expect(host.textContent).toContain('Port to Mini Game');
  });

  it('keeps a renamed .key file selected until the user enters AppID and clicks Next step', async () => {
    const baseSteps = (done: string[]) => [
      'account', 'appid', 'key', 'ip', 'port', 'preview', 'upload', 'testers', 'category', 'review', 'filing', 'release',
    ].map(key => ({
      key,
      status: done.includes(key) ? 'done' : 'todo',
      later: ['category', 'review', 'filing', 'release'].includes(key),
    }));
    const emptyStatus = {
      gameId: 'wx-renamed',
      appid: null,
      hasKey: false,
      keyRejected: false,
      project: { exists: false, hasGameJs: false, hasGameJson: false, totalBytes: 0, mainPackageLimitBytes: 4194304, portReady: false },
      steps: baseSteps([]),
      current: 'account',
      ipCheck: null,
      preview: null,
      upload: null,
      uploadedVersion: null,
      nextVersion: '1.0.0',
    };
    const savedStatus = {
      ...emptyStatus,
      appid: 'wx1122334455667788',
      hasKey: true,
      steps: baseSteps(['account', 'appid', 'key']),
      current: 'ip',
    };
    const ipOkStatus = {
      ...savedStatus,
      steps: baseSteps(['account', 'appid', 'key', 'ip']),
      current: 'port',
      ipCheck: { allowed: true, checkedAt: 'now' },
    };

    wx.state.mockResolvedValueOnce(emptyStatus).mockResolvedValue(savedStatus);
    wx.setAppId.mockResolvedValue({ ...emptyStatus, appid: 'wx1122334455667788' });
    wx.saveKey.mockResolvedValue({ appid: 'wx1122334455667788', hasKey: true, savedAt: 'now' });
    wx.ipCheck.mockResolvedValue(ipOkStatus);

    gamePublishActions.open({ artifactId: 'game:wx-renamed', chatId: 'chat-1', gameId: 'wx-renamed', gameTitle: 'Goose' });
    gamePublishActions.setLinkToo('game:wx-renamed', false);
    gamePublishActions.choose('game:wx-renamed', 'wechat', { signedIn: false });
    await settle();

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GamePublishPanel artifactId="game:wx-renamed" />
        </I18nProvider>,
      );
    });

    // Pick a renamed key file before filling AppID: stays selected without calling saveKey yet.
    const fileInput = host.querySelector('input[type="file"]') as HTMLInputElement;
    const keyFile = new File(['-----BEGIN RSA PRIVATE KEY-----\nxyz\n-----END RSA PRIVATE KEY-----\n'], 'my-upload.key', { type: 'text/plain' });
    Object.defineProperty(fileInput, 'files', { value: [keyFile], configurable: true });
    await act(async () => {
      fileInput.dispatchEvent(new Event('change', { bubbles: true }));
      await settle();
    });
    expect(wx.saveKey).not.toHaveBeenCalled();
    expect(host.textContent).toContain('Selected my-upload.key');

    // Now type AppID: Next step becomes enabled primary button and saves AppID + pending key + checks IP.
    const appidInput = host.querySelector('input.om-gp-input') as HTMLInputElement;
    const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      nativeSetter.call(appidInput, 'wx1122334455667788');
      appidInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const nextPrimary = host.querySelector('button.om-gp-primary') as HTMLButtonElement | null;
    expect(nextPrimary?.textContent).toContain('Next step');
    expect(nextPrimary?.disabled).toBe(false);

    await act(async () => {
      nextPrimary!.click();
      await settle();
    });
    expect(wx.setAppId).toHaveBeenCalledWith('wx-renamed', 'wx1122334455667788');
    expect(wx.saveKey).toHaveBeenCalledWith('wx1122334455667788', expect.stringContaining('PRIVATE KEY'));
    expect(wx.ipCheck).toHaveBeenCalledWith('wx-renamed');
    expect(gamePublishSessionFor('game:wx-renamed')?.wechat?.selectedStep).toBe(1);
  });

  it('shows ETA while WeChat porting runs and reports specific failure reasons with a Try again button', async () => {
    const baseSteps = [
      'account', 'appid', 'key', 'ip', 'port', 'preview', 'upload', 'testers', 'category', 'review', 'filing', 'release',
    ].map(key => ({
      key,
      status: ['account', 'appid', 'key', 'ip'].includes(key) ? 'done' : 'todo',
      later: ['category', 'review', 'filing', 'release'].includes(key),
    }));
    const oversizedStatus = {
      gameId: 'wx-big',
      appid: 'wx1122334455667788',
      hasKey: true,
      keyRejected: false,
      project: { exists: true, hasGameJs: true, hasGameJson: true, totalBytes: 6 * 1024 * 1024, mainPackageLimitBytes: 4 * 1024 * 1024, portReady: false },
      steps: baseSteps,
      current: 'port',
      ipCheck: { allowed: true, checkedAt: 'now' },
      preview: null,
      upload: null,
      uploadedVersion: null,
      nextVersion: '1.0.0',
    };
    wx.state.mockResolvedValue(oversizedStatus);

    let resolveRound1!: (value: unknown) => void;
    let resolveRound2!: (value: unknown) => void;
    startBgTask
      .mockImplementationOnce(() => new Promise(resolve => { resolveRound1 = resolve; }))
      .mockImplementationOnce(() => new Promise(resolve => { resolveRound2 = resolve; }))
      .mockResolvedValueOnce({ ok: true, chat: { id: 'temp-port-3', state: 'idle' } });

    gamePublishActions.open({ artifactId: 'game:wx-big', chatId: 'chat-1', gameId: 'wx-big', gameTitle: 'BigGame' });
    gamePublishActions.setLinkToo('game:wx-big', false);
    gamePublishActions.choose('game:wx-big', 'wechat', { signedIn: false });
    await settle();

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GamePublishPanel artifactId="game:wx-big" />
        </I18nProvider>,
      );
    });

    // Click Port to Mini Game and verify the waiting card shows Est. 1–5 min + uses hidden background chat prefix.
    const portBtn = host.querySelector('.om-gp-step-actions button.om-gp-primary') as HTMLButtonElement;
    let portPromise!: Promise<boolean>;
    await act(async () => {
      portPromise = gamePublishActions.portWechatGame('game:wx-big');
      await Promise.resolve();
    });
    expect(portBtn).toBeTruthy();
    expect(host.textContent).toContain('The Agent is porting the game');
    expect(host.textContent).toContain('Est. 1–5 min');
    expect(startBgTask).toHaveBeenCalledWith(expect.objectContaining({
      title: '__opengame_publish_bg__:wechat-port:wx-big',
      hiddenInstructions: expect.stringContaining('## Port a web game to a WeChat Mini Game'),
    }));
    const firstPortPrompt = String(startBgTask.mock.calls[0]?.[0]?.hiddenInstructions ?? '');
    expect(firstPortPrompt).not.toContain('One step per message');
    expect(firstPortPrompt).not.toContain('Choose the .key file');

    // Round 1 ends still oversized: automatically starts round 2 without user clicking Retry.
    await act(async () => {
      resolveRound1({ ok: true, chat: { id: 'temp-port-1', state: 'idle' } });
      await settle();
    });
    expect(startBgTask).toHaveBeenCalledTimes(2);
    expect(host.textContent).toContain('Main package is 6.00 MB (limit 4.00 MB) — automatically compressing and trimming assets…');

    // Rounds 2 & 3 still stay oversized (project hard blocker): primary CTA is Ask Agent to help fix, with no Try again button.
    await act(async () => {
      resolveRound2({ ok: true, chat: { id: 'temp-port-2', state: 'idle' } });
      await portPromise;
      await settle();
    });
    expect(startBgTask).toHaveBeenCalledTimes(3);
    expect(host.textContent).toContain('Porting failed');
    expect(host.textContent).toContain('Main package size is 6.00 MB, exceeding WeChat’s 4.00 MB limit.');
    const helpPrimary = host.querySelector('.om-gp-step-actions button.om-gp-primary') as HTMLButtonElement | null;
    expect(helpPrimary?.textContent).toContain('Ask Agent to help fix');
    expect(host.textContent).not.toContain('Try again');
    await act(async () => helpPrimary!.click());
    expect(handoff).toHaveBeenCalledWith(expect.objectContaining({
      existingChatId: 'chat-1',
      autoSend: true,
      hiddenInstructions: expect.stringContaining('6.00 MB'),
    }));

    // Transient / environment error (e.g. no local Agent) keeps Try again as primary CTA instead of Ask Agent to help fix.
    startBgTask.mockResolvedValueOnce({ ok: false, reason: 'no-agent' });
    await act(async () => {
      await gamePublishActions.portWechatGame('game:wx-big');
      await settle();
    });
    expect(host.querySelector('.om-gp-step-actions button.om-gp-primary')?.textContent).toContain('Try again');
    expect(host.textContent).not.toContain('Ask Agent to help fix');

    // Starting porting again exposes Cancel, which stops and deletes the hidden background task immediately.
    startBgTask.mockResolvedValueOnce({ ok: true, chat: { id: 'temp-port-cancel', state: 'running' } });
    let cancelledRun!: Promise<boolean>;
    await act(async () => {
      cancelledRun = gamePublishActions.portWechatGame('game:wx-big');
      await settle();
    });
    const cancelBtn = host.querySelector('button.om-gp-adapting-cancel') as HTMLButtonElement | null;
    expect(cancelBtn?.textContent?.trim()).toBe('Cancel');
    await act(async () => {
      cancelBtn!.click();
      await cancelledRun;
      await settle();
    });
    expect(stopChat).toHaveBeenCalledWith('temp-port-cancel');
    expect(deleteChat).toHaveBeenCalledWith('temp-port-cancel');
    expect(gamePublishSessionFor('game:wx-big')?.wechat?.busyAction).toBeUndefined();
  });

  it('renders a single live play-stats surface and routes share CTA cleanly for stopped and signed-out states', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.includes('/web-publish/game/') && method === 'GET') {
        return new Response(JSON.stringify({
          targetKind: 'game',
          targetId: 'stats-game',
          projectId: 'stats-game',
          title: 'Neon Runner',
          accountSignedIn: true,
          accountState: 'signed-in',
          freshness: 'fresh',
          fileCount: 2,
          totalBytes: 1024,
          bundledAssetCount: 0,
          entryPath: 'index.html',
          publications: [],
          deployments: [],
          active: {
            schemaVersion: 1,
            targetKind: 'game',
            targetId: 'stats-game',
            cloudProjectId: 'cp-1',
            projectId: 'stats-game',
            filePath: 'index.html',
            entryPath: 'index.html',
            name: 'Neon Runner',
            workspaceId: 'ws-1',
            ownerMemberId: 'm-1',
            resourceId: 'res-1',
            sourceFileId: 'sf-1',
            sourceKey: 'sk-1',
            slug: 'slug-1',
            version: 1,
            versionId: 'v-1',
            status: 'published',
            url: 'https://open-design.app/artifact/cp-1/slug-1?kind=game',
            publishedAt: Date.now(),
            updatedAt: Date.now(),
            fileCount: 2,
            totalBytes: 1024,
            contentFingerprint: 'fp-1',
            sourceRevision: '1',
            stats: {
              plays: 42,
              uniquePlayers: 19,
              last7dPlays: 12,
              last7dUniquePlayers: 8,
              avgDurationSec: 95,
              mobileRatio: 0.5,
              errorCount: 0,
              lastPlayedAt: Date.now(),
              updatedAt: Date.now(),
            },
            statsFetchedAt: Date.now(),
          },
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (url.includes('/web-publish/game/') && method === 'POST') {
        return new Response(JSON.stringify({
          ok: true,
          updated: true,
          url: 'https://open-design.app/artifact/cp-1/slug-1?kind=game',
          publication: { status: 'published', url: 'https://open-design.app/artifact/cp-1/slug-1?kind=game' },
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response('missing', { status: 404, statusText: method });
    });
    vi.stubGlobal('fetch', fetchMock);

    // 1. Live published state: GameShareStatsCard is the single stats surface (no duplicate WebPublishStatsStrip).
    authMock.state = 'signed-in';
    gamePublishActions.open({
      artifactId: 'game:stats-game',
      chatId: 'chat-1',
      gameId: 'stats-game',
      gameTitle: 'Neon Runner',
      link: { targetId: 'stats-game', title: 'Neon Runner' },
    });
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GamePublishPanel artifactId="game:stats-game" />
        </I18nProvider>,
      );
      await settle();
    });
    expect(host.querySelectorAll('[data-testid="game-share-stats-card"]')).toHaveLength(1);
    expect(host.querySelector('[data-testid="web-publish-stats"]')).toBeNull();
    expect(host.querySelector('[data-testid="web-publish-stats-empty"]')).toBeNull();
    expect(host.querySelector('[data-testid="game-share-kpi-plays"]')?.textContent).toContain('42');
    // Opening the panel performs a single status read for the card rather than duplicate reads in OpenDesignChoice.
    expect(fetchMock.mock.calls.filter(([u, init]) => String(u).includes('/web-publish/game/') && (init?.method ?? 'GET').toUpperCase() === 'GET')).toHaveLength(1);
    expect(host.textContent).toContain('Live on OpenDesign');

    // 2. Stopped share with onOpenShare provided: clicking CTA delegates to onOpenShare (Share popover) instead of firing publish.
    const onOpenShare = vi.fn();
    const stoppedStatus = {
      targetKind: 'game' as const,
      targetId: 'stats-game',
      projectId: 'stats-game',
      title: 'Neon Runner',
      accountSignedIn: true,
      accountState: 'signed-in' as const,
      freshness: 'fresh' as const,
      fileCount: 2,
      totalBytes: 1024,
      bundledAssetCount: 0,
      entryPath: 'index.html',
      publications: [],
      deployments: [],
      active: {
        schemaVersion: 1 as const,
        targetKind: 'game' as const,
        targetId: 'stats-game',
        cloudProjectId: 'cp-1',
        projectId: 'stats-game',
        filePath: 'index.html',
        entryPath: 'index.html',
        name: 'Neon Runner',
        workspaceId: 'ws-1',
        ownerMemberId: 'm-1',
        resourceId: 'res-1',
        sourceFileId: 'sf-1',
        sourceKey: 'sk-1',
        slug: 'slug-1',
        version: 1,
        versionId: 'v-1',
        status: 'stopped' as const,
        url: 'https://open-design.app/artifact/cp-1/slug-1?kind=game',
        publishedAt: Date.now(),
        updatedAt: Date.now(),
        fileCount: 2,
        totalBytes: 1024,
        contentFingerprint: 'fp-1',
        sourceRevision: '1',
      },
    };
    fetchMock.mockClear();
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GamePublishPanel
            artifactId="game:stats-game"
            shareStatus={stoppedStatus}
            onShareStatusChange={vi.fn()}
            onOpenShare={onOpenShare}
          />
        </I18nProvider>,
      );
      await settle();
    });
    const stoppedCard = host.querySelector('[data-testid="game-share-stats-card"]') as HTMLElement;
    expect(stoppedCard?.getAttribute('data-state')).toBe('stopped');
    expect(stoppedCard?.textContent).toContain('Resume existing link');
    // Stopped shares must not be labeled as live in OpenDesignChoice.
    expect(host.textContent).not.toContain('Live on OpenDesign');
    const openShareCta = stoppedCard.querySelector('button.om-game-share-card-cta') as HTMLButtonElement;
    expect(openShareCta).toBeTruthy();
    await act(async () => openShareCta.click());
    expect(onOpenShare).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls.some(([u, init]) => String(u).includes('/web-publish/game/') && (init?.method ?? 'GET').toUpperCase() === 'POST')).toBe(false);

    // 3. Standalone stopped share without onOpenShare: resumes with deployMode: 'resume' rather than 'publish'.
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GamePublishPanel
            artifactId="game:stats-game"
            shareStatus={stoppedStatus}
            onShareStatusChange={vi.fn()}
          />
        </I18nProvider>,
      );
      await settle();
    });
    const resumeCta = host.querySelector('[data-testid="game-share-stats-card"] button.om-game-share-card-cta') as HTMLButtonElement;
    await act(async () => {
      resumeCta.click();
      await settle();
    });
    const publishCall = fetchMock.mock.calls.find(([u, init]) => String(u).includes('/web-publish/game/') && (init?.method ?? 'GET').toUpperCase() === 'POST');
    expect(publishCall).toBeTruthy();
    expect(JSON.parse(String(publishCall?.[1]?.body))).toMatchObject({ deployMode: 'resume' });

    // 4. Standalone signed-out state without onOpenShare: triggers sign-in flow instead of failing publish.
    authMock.state = 'signed-out';
    authMock.startSignIn.mockClear();
    fetchMock.mockClear();
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GamePublishPanel
            artifactId="game:stats-game"
            shareStatus={{ ...stoppedStatus, accountSignedIn: false, accountState: 'signed-out', active: null }}
            onShareStatusChange={vi.fn()}
          />
        </I18nProvider>,
      );
      await settle();
    });
    const signInCta = host.querySelector('[data-testid="game-share-stats-card"] button.om-game-share-card-cta') as HTMLButtonElement;
    await act(async () => signInCta.click());
    expect(authMock.startSignIn).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls.some(([u, init]) => String(u).includes('/web-publish/game/') && (init?.method ?? 'GET').toUpperCase() === 'POST')).toBe(false);
  });

  it('hides GameShareStatsCard in cloud mode while still hydrating OpenDesignChoice link state once', async () => {
    setCachedCloudDisklessMode(true);
    let currentLinkStatus: 'published' | 'stopped' = 'published';
    const shareUrl = 'https://apps.open-design.ai/share/game/slug-cloud/index.html';
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.includes('/web-publish/game/') && method === 'GET') {
        return new Response(JSON.stringify({
          targetKind: 'game',
          targetId: 'cloud-stats-game',
          projectId: 'cloud-stats-game',
          title: 'Cloud Runner',
          accountSignedIn: true,
          accountState: 'signed-in',
          freshness: 'current',
          fileCount: 2,
          totalBytes: 1024,
          bundledAssetCount: 0,
          entryPath: 'index.html',
          publications: [],
          deployments: [],
          active: {
            schemaVersion: 1,
            targetKind: 'game',
            targetId: 'cloud-stats-game',
            cloudProjectId: 'cp-cloud',
            projectId: 'cloud-stats-game',
            filePath: 'index.html',
            entryPath: 'index.html',
            name: 'Cloud Runner',
            workspaceId: 'ws-1',
            ownerMemberId: 'm-1',
            resourceId: 'res-1',
            sourceFileId: 'sf-1',
            sourceKey: 'sk-1',
            slug: 'slug-cloud',
            version: 1,
            versionId: 'v-1',
            status: currentLinkStatus,
            url: currentLinkStatus === 'published' ? shareUrl : null,
            publishedAt: Date.now(),
            updatedAt: Date.now(),
            fileCount: 2,
            totalBytes: 1024,
            contentFingerprint: 'fp-cloud',
            sourceRevision: '1',
          },
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response('missing', { status: 404, statusText: method });
    });
    vi.stubGlobal('fetch', fetchMock);

    authMock.state = 'signed-in';
    gamePublishActions.open({
      artifactId: 'game:cloud-stats-game',
      chatId: 'chat-1',
      gameId: 'cloud-stats-game',
      gameTitle: 'Cloud Runner',
      link: { targetId: 'cloud-stats-game', title: 'Cloud Runner' },
    });
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GamePublishPanel artifactId="game:cloud-stats-game" />
        </I18nProvider>,
      );
      await settle();
    });

    expect(host.querySelector('[data-testid="game-share-stats-card"]')).toBeNull();
    expect(host.textContent).toContain('Live on OpenDesign');
    expect(host.textContent).not.toContain('Live play data');
    const getStatusCalls = fetchMock.mock.calls.filter(([u, init]) => String(u).includes('/web-publish/game/') && (init?.method ?? 'GET').toUpperCase() === 'GET');
    expect(getStatusCalls).toHaveLength(1);
    expect(String(getStatusCalls[0]?.[0])).not.toContain('refresh=1');

    // Stopped share still surfaces Resume existing link in OpenDesignChoice when GameShareStatsCard is hidden.
    currentLinkStatus = 'stopped';
    fetchMock.mockClear();
    gamePublishActions.open({
      artifactId: 'game:cloud-stopped-game',
      chatId: 'chat-1',
      gameId: 'cloud-stopped-game',
      gameTitle: 'Stopped Runner',
      link: { targetId: 'cloud-stopped-game', title: 'Stopped Runner' },
    });
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GamePublishPanel artifactId="game:cloud-stopped-game" />
        </I18nProvider>,
      );
      await settle();
    });

    expect(host.querySelector('[data-testid="game-share-stats-card"]')).toBeNull();
    expect(host.textContent).toContain('Resume existing link');
    expect(host.textContent).not.toContain('Live on OpenDesign');

    // Enabling the cloud feature flag restores GameShareStatsCard without code changes.
    setCloudFeatureOverridesForTest({ sharePlayStats: true });
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GamePublishPanel artifactId="game:cloud-stopped-game" />
        </I18nProvider>,
      );
      await settle();
    });
    expect(host.querySelector('[data-testid="game-share-stats-card"]')).toBeTruthy();
  });

  it('passes resolved accountState to copy_link events from PlatformStepControls and CompactLink', async () => {
    const shareUrl = 'https://open-design.app/artifact/p1/tg-slug?kind=game';
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).includes('/web-publish/game/') && (init?.method ?? 'GET').toUpperCase() === 'POST') {
        return new Response(JSON.stringify({ url: shareUrl, updated: true, publication: { status: 'published', url: shareUrl } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({
        targetKind: 'game',
        targetId: 'tg-game',
        projectId: 'tg-game',
        accountSignedIn: true,
        accountState: 'signed-in',
        freshness: 'fresh',
        fileCount: 2,
        totalBytes: 1024,
        bundledAssetCount: 0,
        publications: [],
        deployments: [],
        active: null,
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }));

    authMock.state = 'signed-in';
    gamePublishActions.open({
      artifactId: 'game:tg',
      chatId: 'chat-1',
      gameId: 'tg-game',
      gameTitle: 'TG Runner',
      link: { targetId: 'tg-game', filePath: 'index.html', title: 'TG Runner' },
    });
    gamePublishActions.choose('game:tg', 'telegram', { signedIn: true });
    await settle();

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GamePublishPanel artifactId="game:tg" />
        </I18nProvider>,
      );
      await settle();
    });

    // Step 1 renders CompactLink inside LinkStepBody.
    const step1Copy = [...host.querySelectorAll('button')].find(btn => btn.textContent?.includes('Copy link')) as HTMLButtonElement | undefined;
    expect(step1Copy).toBeTruthy();
    await act(async () => {
      step1Copy!.click();
      await settle();
    });

    // Advance to Step 2 where ActiveStepCard renders the reusable Telegram Copy link button.
    await act(async () => {
      gamePublishActions.completeStep('game:tg');
      await settle();
    });
    const step2Copy = host.querySelector('button.om-gp-help-btn') as HTMLButtonElement | null;
    expect(step2Copy?.textContent).toContain('Copy link');
    await act(async () => {
      step2Copy!.click();
      await settle();
    });

    const copyEvents = sentEvents.filter(entry => entry.event === 'web_publish_result' && entry.properties.action === 'copy_link');
    expect(copyEvents).toHaveLength(2);
    for (const entry of copyEvents) {
      expect(entry.properties).toMatchObject({
        publish_target: 'game',
        action: 'copy_link',
        outcome: 'success',
        copied: true,
        account_state: 'signed_in',
        is_guest: false,
      });
    }
  });

  it('builds CrazyGames Basic Launch quietly on choose() and triggers Kernel v2 Agent handoff on demand while switching SDK v3 button label', async () => {
    let integrated = false;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/play/index.html')) {
        return new Response(
          integrated
            ? '<!DOCTYPE html><html><head><title>CG</title><script src="https://sdk.crazygames.com/crazygames-sdk-v3.js"></script></head><body><canvas></canvas><script>async function boot(){window.CrazyGames.SDK.game.loadingStart();await window.CrazyGames.SDK.init();window.CrazyGames.SDK.game.loadingStop();window.CrazyGames.SDK.game.gameplayStart();window.CrazyGames.SDK.game.gameplayStop();const m=window.CrazyGames.SDK.game.settings.muteAudio;window.CrazyGames.SDK.ad.requestAd("midgame",{adStarted:()=>{},adFinished:()=>{},adError:()=>{}});}</script></body></html>'
            : '<!DOCTYPE html><html><head><title>CG</title></head><body><canvas></canvas></body></html>',
          { headers: { 'content-type': 'text/html' } },
        );
      }
      return new Response('missing', { status: 404 });
    }));

    gamePublishActions.open({ artifactId: 'game:cg', chatId: 'chat-cg', gameId: 'cg', gameTitle: 'CG Runner' });
    gamePublishActions.setLinkToo('game:cg', false);
    gamePublishActions.choose('game:cg', 'crazygames', { signedIn: false });
    await settle();

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GamePublishPanel artifactId="game:cg" />
        </I18nProvider>,
      );
    });

    expect(handoff).not.toHaveBeenCalled();
    expect(host.textContent).toContain('Ready for Basic Launch (no-SDK test)');
    const integrateBtn = host.querySelector('button.om-gp-help-btn') as HTMLButtonElement | null;
    expect(integrateBtn?.textContent).toContain('Let Agent integrate CrazyGames SDK v3');
    await act(async () => integrateBtn!.click());
    expect(handoff).toHaveBeenCalledTimes(1);
    const sdkPayload = handoff.mock.calls[0][0] as { prompt: string; hiddenInstructions: string };
    expect(sdkPayload).toMatchObject({
      prompt: 'Integrate CrazyGames SDK v3 and prepare “CG Runner” for CrazyGames',
      hiddenInstructions: expect.stringContaining('opendesign_catalog(kind="workflows", action="get", id="game/crazygames")'),
    });
    expect(sdkPayload.hiddenInstructions).not.toContain('publish-portal.mjs');
    expect(sdkPayload.hiddenInstructions).not.toMatch(/\bopenmotion_[a-z_]+/);

    integrated = true;
    await act(async () => {
      await gamePublishActions.buildPackage('game:cg');
      await settle();
    });
    expect(host.textContent).toContain('Full Launch SDK v3 integrated');
    const reviewBtn = host.querySelector('button.om-gp-help-btn') as HTMLButtonElement | null;
    expect(reviewBtn?.textContent).toContain('Ask Agent to review CrazyGames SDK v3');
  });

  it('maps audit.reasons accurately, scopes China checks to China channels, passes refresh=1 on Re-check, and surfaces fetch errors', async () => {
    const requestedUrls: string[] = [];
    let auditStatus = 200;
    let auditPayload: Record<string, unknown> = {
      status: 'template-risk',
      passed: false,
      checksPassed: 7,
      checksTotal: 8,
      reasons: ['external-web-font'],
    };
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/compliance-audit')) {
        requestedUrls.push(url);
        return new Response(JSON.stringify(auditPayload), {
          status: auditStatus,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({}), { status: 404 });
    }));

    gamePublishActions.open({
      artifactId: 'game:font-red',
      chatId: 'chat-1',
      gameId: 'font-red',
      gameTitle: 'Neon Pong',
    });
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <GamePublishPanel artifactId="game:font-red" />
        </I18nProvider>,
      );
      await settle();
    });

    // Platform list view requests general audit (no chinaStore=1) and maps external-web-font accurately
    expect(requestedUrls.at(-1)).toBe('/motion-api/games/font-red/compliance-audit');
    const redBanner = host.querySelector('[data-testid="game-publish-compliance-banner"]') as HTMLElement | null;
    expect(redBanner?.dataset.tone).toBe('danger');
    expect(redBanner?.textContent).toContain('版权风险警报');
    expect(redBanner?.textContent).toContain('检测到未授权或外链字体');
    expect(redBanner?.textContent).not.toContain('检测到模板素材');

    // Re-check appends refresh=1 to bypass backend cache
    const recheckBtn = redBanner?.querySelector('button.om-gp-compliance-recheck') as HTMLButtonElement | null;
    await act(async () => {
      recheckBtn!.click();
      await settle();
    });
    expect(requestedUrls.at(-1)).toBe('/motion-api/games/font-red/compliance-audit?refresh=1');

    // Non-blocking parallel requirement: platform tiles remain interactive even with red alert active
    const taptapTile = [...host.querySelectorAll('button, [role="radio"]')].find(el => el.textContent?.includes('TapTap')) as HTMLElement | undefined;
    expect(taptapTile).toBeTruthy();
    expect(taptapTile?.hasAttribute('disabled')).toBe(false);
    expect(taptapTile?.getAttribute('aria-disabled')).not.toBe('true');

    // Clicking into TapTap channel requests chinaStore=1
    auditPayload = { status: 'needs-compliance', passed: false, checksPassed: 8, checksTotal: 9, reasons: ['missing-health-game-notice'] };
    await act(async () => {
      taptapTile!.click();
      await settle();
    });
    expect(requestedUrls.at(-1)).toBe('/motion-api/games/font-red/compliance-audit?chinaStore=1');
    const cnBanner = host.querySelector('[data-testid="game-publish-compliance-banner"]') as HTMLElement | null;
    expect(cnBanner?.dataset.tone).toBe('warning');
    expect(cnBanner?.textContent).toContain('缺少健康忠告与适龄提示');

    // Fetch failure surfaces retryable error state instead of disappearing silently
    auditStatus = 500;
    gamePublishActions.open({
      artifactId: 'game:err-case',
      chatId: 'chat-1',
      gameId: 'err-case',
      gameTitle: 'Broken Audit',
    });
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <GamePublishPanel artifactId="game:err-case" />
        </I18nProvider>,
      );
      await settle();
    });
    const errBanner = host.querySelector('[data-testid="game-publish-compliance-banner"]') as HTMLElement | null;
    expect(errBanner?.dataset.tone).toBe('error');
    expect(errBanner?.textContent).toContain('合规检测暂不可用');

    // Clean game shows a compact one-line passed confirmation with Re-check
    auditStatus = 200;
    auditPayload = { status: 'clean', passed: true, checksPassed: 8, checksTotal: 8, reasons: [] };
    gamePublishActions.open({
      artifactId: 'game:clean-ok',
      chatId: 'chat-1',
      gameId: 'clean-ok',
      gameTitle: 'Astral Paw',
    });
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <GamePublishPanel artifactId="game:clean-ok" />
        </I18nProvider>,
      );
      await settle();
    });
    const cleanBanner = host.querySelector('[data-testid="game-publish-compliance-banner"]') as HTMLElement | null;
    expect(cleanBanner?.dataset.tone).toBe('success');
    expect(cleanBanner?.textContent).toContain('基础版权与技术检测已通过');
    expect(cleanBanner?.textContent).toContain('国内渠道将另检健康忠告与适龄提示');

    // Exact backend rule IDs (`cocos-runtime-dir` + `unauthorized-external-cdn-or-sdk`) prioritize template risk
    auditPayload = { status: 'template-risk', passed: false, checksPassed: 6, checksTotal: 8, reasons: ['cocos-runtime-dir', 'unauthorized-external-cdn-or-sdk'] };
    gamePublishActions.open({
      artifactId: 'game:cocos-real',
      chatId: 'chat-1',
      gameId: 'cocos-real',
      gameTitle: 'Cocos Remix',
    });
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <GamePublishPanel artifactId="game:cocos-real" />
        </I18nProvider>,
      );
      await settle();
    });
    const cocosBanner = host.querySelector('[data-testid="game-publish-compliance-banner"]') as HTMLElement | null;
    expect(cocosBanner?.dataset.tone).toBe('danger');
    expect(cocosBanner?.textContent).toContain('检测到模板素材');
  });

  it('hides China store tiles for global audience while keeping global platforms and playable ad networks visible', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({}), { status: 404 })));
    gamePublishActions.open({
      artifactId: 'game:global-list',
      chatId: 'chat-1',
      gameId: 'global-list',
      gameTitle: 'Star Drift',
    });

    (globalThis as { __OM_IP_COUNTRY__?: unknown }).__OM_IP_COUNTRY__ = 'US';
    try {
      await act(async () => {
        root.render(
          <I18nProvider initialLocale="en">
            <GamePublishPanel artifactId="game:global-list" />
          </I18nProvider>,
        );
        await settle();
      });

      const gameGroup = host.querySelector('section[aria-label="Game platforms"]');
      const gameLabels = [...(gameGroup?.querySelectorAll('[role="radio"]') ?? [])].map(el => el.getAttribute('aria-label'));
      expect(gameLabels).toEqual(['Playgama', 'CrazyGames', 'itch.io', 'Telegram Mini App', 'SUD OpenPaaS']);

      const adGroup = host.querySelector('section[aria-label="Playable ad networks"]');
      const adLabels = [...(adGroup?.querySelectorAll('[role="radio"]') ?? [])].map(el => el.getAttribute('aria-label'));
      expect(adLabels.length).toBe(9);
      expect(adLabels).toContain('Google Ads');
      expect(adLabels).toContain('Meta');

      // China channels stay hidden by default, with a collapsed recovery toggle for misclassified users.
      expect(host.querySelector('section[aria-label="China platforms"]')).toBeNull();
      const chinaToggle = host.querySelector('button.om-gp-china-toggle') as HTMLButtonElement | null;
      expect(chinaToggle?.textContent).toBe('Show China platforms (6)');
      expect(chinaToggle?.getAttribute('aria-expanded')).toBe('false');
      await act(async () => chinaToggle!.click());
      const chinaGroup = host.querySelector('section[aria-label="China platforms"]');
      const chinaLabels = [...(chinaGroup?.querySelectorAll('[role="radio"]') ?? [])].map(el => el.getAttribute('aria-label'));
      expect(chinaLabels).toEqual([
        'WeChat Mini Game',
        'Douyin Mini Game',
        'QQ Mini Game',
        'TapTap',
        'Xiaohongshu Mini Tool',
        'Douyin Interactive Space',
      ]);
      expect(chinaToggle?.textContent).toBe('Hide China platforms');
      await act(async () => chinaToggle!.click());
      expect(host.querySelector('section[aria-label="China platforms"]')).toBeNull();

      // Switching to Simplified Chinese reveals all channels directly without the disclosure toggle.
      await act(async () => {
        root.render(
          <I18nProvider key="zh-CN" initialLocale="zh-CN">
            <GamePublishPanel artifactId="game:global-list" />
          </I18nProvider>,
        );
        await settle();
      });
      expect(host.querySelector('button.om-gp-china-toggle')).toBeNull();
      const cnGameGroup = host.querySelector('section[aria-label="游戏平台"]');
      const cnLabels = [...(cnGameGroup?.querySelectorAll('[role="radio"]') ?? [])].map(el => el.getAttribute('aria-label'));
      expect(cnLabels.length).toBe(11);
      expect(cnLabels[0]).toBe('微信小游戏');
    } finally {
      delete (globalThis as { __OM_IP_COUNTRY__?: unknown }).__OM_IP_COUNTRY__;
    }
  });

  it('surfaces concrete compliance issue chips and separates base overview checks from China-store checks', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('/compliance-audit')) {
        if (url.includes('chinaStore=1')) {
          return Response.json({
            status: 'needs-compliance',
            passed: false,
            checksPassed: 7,
            checksTotal: 9,
            reasons: ['missing-health-game-notice', 'missing-cadpa-age-rating'],
          });
        }
        return Response.json({
          status: 'clean',
          passed: true,
          checksPassed: 8,
          checksTotal: 8,
          reasons: [],
        });
      }
      return new Response('missing', { status: 404 });
    }));

    gamePublishActions.open({ artifactId: 'game:garden', chatId: 'chat-1', gameId: 'garden', gameTitle: 'Garden', revision: '14' });
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GamePublishPanel artifactId="game:garden" />
        </I18nProvider>,
      );
      await settle();
    });

    const overviewBanner = host.querySelector('[data-testid="game-publish-compliance-banner"]');
    expect(overviewBanner?.getAttribute('data-tone')).toBe('success');
    expect(overviewBanner?.textContent).toContain('Base copyright & technical check passed');
    expect(overviewBanner?.textContent).toContain('China channels also check splash notice & age rating');

    await act(async () => {
      gamePublishActions.choose('game:garden', 'wechat', { signedIn: true });
      await settle();
    });

    const chinaBanner = host.querySelector('[data-testid="game-publish-compliance-banner"]');
    expect(chinaBanner?.getAttribute('data-tone')).toBe('warning');
    expect(chinaBanner?.textContent).toContain('China Store Compliance');
    const chips = [...host.querySelectorAll('.om-gp-compliance-reason-chip')].map(el => el.textContent);
    expect(chips).toEqual(['Missing Health Game Notice', 'Missing CADPA age rating']);
    expect(chinaBanner?.querySelector('.om-gp-compliance-btn')?.textContent).toContain('Auto-fix compliance items');
  });

  it('shows raw-emoji technical chip, binds audit.revision on unpinned previews, and triggers technical auto-fix CTA', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('/compliance-audit')) {
        return Response.json({
          revision: '14',
          status: 'needs-compliance',
          passed: false,
          checksPassed: 7,
          checksTotal: 8,
          reasons: ['raw-emoji-sprite-slop'],
        });
      }
      return new Response('missing', { status: 404 });
    }));

    // Intentionally omit session.revision (unpinned preview) to ensure audit.revision is bound on click.
    gamePublishActions.open({ artifactId: 'game:emoji', chatId: 'chat-1', gameId: 'emoji', gameTitle: 'My Garden' });
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GamePublishPanel artifactId="game:emoji" />
        </I18nProvider>,
      );
      await settle();
    });

    const banner = host.querySelector('[data-testid="game-publish-compliance-banner"]');
    expect(banner?.getAttribute('data-tone')).toBe('warning');
    const chips = [...host.querySelectorAll('.om-gp-compliance-reason-chip')].map(el => el.textContent);
    expect(chips).toEqual(['Raw emoji icons in scripts']);
    const fixBtn = banner?.querySelector('.om-gp-compliance-btn') as HTMLButtonElement | null;
    expect(fixBtn?.textContent).toContain('Auto-fix technical issues');

    await act(async () => {
      fixBtn?.click();
      await settle();
    });
    expect(handoff).toHaveBeenCalledTimes(1);
    expect(handoff.mock.calls[0]?.[0]?.prompt).toContain('Raw emoji icons in scripts');
  });

  it('derives accurate China headlines for non-splash WeChat/China rules and mixed failures', async () => {
    const cases: Array<{ id: string; reasons: string[]; expectedHeadline: string; expectedChips: string[] }> = [
      {
        id: 'wechat-4mb',
        reasons: ['wechat-package-exceeds-4mb'],
        expectedHeadline: 'China store compliance issues found',
        expectedChips: ['Package exceeds 4 MB limit'],
      },
      {
        id: 'cn-ui',
        reasons: ['insufficient-simplified-chinese-ui'],
        expectedHeadline: 'China store compliance issues found',
        expectedChips: ['Non-Simplified Chinese UI'],
      },
      {
        id: 'wx-lifecycle',
        reasons: ['wechat-missing-hide-show-lifecycle'],
        expectedHeadline: 'China store compliance issues found',
        expectedChips: ['WeChat Mini Game lifecycle gaps'],
      },
      {
        id: 'mixed-cn-tech',
        reasons: ['missing-health-game-notice', 'raw-emoji-sprite-slop'],
        expectedHeadline: 'China store compliance issues found',
        expectedChips: ['Missing Health Game Notice', 'Raw emoji icons in scripts'],
      },
    ];

    for (const tc of cases) {
      vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        if (url.includes('/compliance-audit')) {
          return Response.json({
            revision: '2',
            status: 'needs-compliance',
            passed: false,
            checksPassed: 7,
            checksTotal: 9,
            reasons: tc.reasons,
          });
        }
        return new Response('missing', { status: 404 });
      }));
      const artifactId = `game:${tc.id}`;
      gamePublishActions.open({ artifactId, chatId: 'chat-1', gameId: tc.id, gameTitle: tc.id, revision: '2' });
      gamePublishActions.choose(artifactId, 'wechat', { signedIn: true });
      await act(async () => {
        root.render(
          <I18nProvider key={tc.id} initialLocale="en">
            <GamePublishPanel artifactId={artifactId} />
          </I18nProvider>,
        );
        await settle();
      });
      const banner = host.querySelector('[data-testid="game-publish-compliance-banner"]');
      expect(banner?.querySelector('.om-gp-compliance-msg')?.textContent).toBe(tc.expectedHeadline);
      const chips = [...host.querySelectorAll('.om-gp-compliance-reason-chip')].map(el => el.textContent);
      expect(chips).toEqual(tc.expectedChips);
    }
  });
});

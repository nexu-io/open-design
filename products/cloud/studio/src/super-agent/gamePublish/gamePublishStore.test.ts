// @vitest-environment happy-dom
import { inflateRawSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { zipStore } from './gamePackage';
import { bindChatAccount } from '../../motion/chatOwner';
import { setCachedCloudDisklessMode } from '../../utils/cloudRuntime';
import { validProperties } from '../../../../tracking/core.ts';
import { studioEvents } from '../../../../tracking/events.ts';

const publish = vi.fn();
vi.mock('../../components/webPublishClient', async importOriginal => {
  const actual = await importOriginal<typeof import('../../components/webPublishClient')>();
  return {
    ...actual,
    webPublishClient: {
      ...actual.webPublishClient,
      publish: (...args: unknown[]) => publish(...args),
    },
  };
});

const wx = {
  state: vi.fn(),
  listCredentials: vi.fn(),
  saveKey: vi.fn(),
  setAppId: vi.fn(),
  confirm: vi.fn(),
  confirmUpload: vi.fn(),
  ipCheck: vi.fn(),
  preview: vi.fn(),
  upload: vi.fn(),
};
vi.mock('./wechatClient', async importOriginal => ({ ...(await importOriginal<typeof import('./wechatClient')>()), wechatClient: wx }));
const handoff = vi.fn();
vi.mock('../../motion/superAgentHandoff', () => ({ queueSuperAgentHandoff: (payload: unknown) => handoff(payload) }));
const sentEvents: Array<{ event: string; properties: Record<string, unknown> }> = [];
vi.mock('../../motion/reporting', async importOriginal => {
  const actual = await importOriginal<typeof import('../../motion/reporting')>();
  return {
    ...actual,
    send: vi.fn((event: string, properties: Record<string, unknown>) => {
      sentEvents.push({ event, properties });
    }),
  };
});
const startBgTask = vi.fn();
vi.mock('../backgroundSuperAgentTask', () => ({
  startBackgroundSuperAgentTask: (...args: unknown[]) => startBgTask(...args),
}));
const createHostedChat = vi.fn();
const startHostedTurn = vi.fn();
const getChat = vi.fn();
const stopChat = vi.fn();
const deleteChat = vi.fn();
const trackSilentChat = vi.fn(() => () => {});
vi.mock('../superAgentClient', () => ({
  SILENT_PUBLISH_CHAT_PREFIX: '__opengame_publish_bg__:',
  trackSilentPublishChat: (...args: unknown[]) => trackSilentChat(...args),
  createSuperAgentChat: (...args: unknown[]) => createHostedChat(...args),
  startSuperAgentTurn: (...args: unknown[]) => startHostedTurn(...args),
  getSuperAgentChat: (...args: unknown[]) => getChat(...args),
  stopSuperAgentChat: (...args: unknown[]) => stopChat(...args),
  deleteSuperAgentChat: (...args: unknown[]) => deleteChat(...args),
}));

async function readBlobText(blob: Blob, zipped: boolean): Promise<string> {
  if (!zipped) return blob.text();
  const zip = new Uint8Array(await blob.arrayBuffer());
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const decoder = new TextDecoder('utf-8');
  const parts: string[] = [];
  let offset = 0;
  while (offset + 30 <= zip.byteLength && view.getUint32(offset, true) === 0x04034b50) {
    const method = view.getUint16(offset + 8, true);
    const compSize = view.getUint32(offset + 18, true);
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);
    const raw = zip.subarray(offset + 30 + nameLen + extraLen, offset + 30 + nameLen + extraLen + compSize);
    const bytes = method === 8 ? new Uint8Array(inflateRawSync(raw)) : new Uint8Array(raw);
    parts.push(decoder.decode(bytes));
    offset += 30 + nameLen + extraLen + compSize;
  }
  return parts.join('\n');
}

const { WebPublishApiError } = await import('../../components/webPublishClient');
const { gamePublishActions, gamePublishSessionFor, copyGamePublishLink, resetGamePublishStore } = await import('./gamePublishStore');
const { PLAYABLE_NETWORKS } = await import('./playableNetworks');
const { ENABLED_PUBLISH_PLATFORMS, gamePublishPlatform, playableAdPlatform, sessionPublishPlatform } = await import('./platforms');
const { platformIcons } = await import('../../../../packages/design-system/platform-icons.js');

const GAME_HTML = '<!DOCTYPE html><html><head><title>Coin Jar</title><script src="game.js"></script></head><body><canvas></canvas><script>function openStore(id){window.open("https://example.com")}openStore("x")</script></body></html>';
const input = {
  artifactId: 'game:abc',
  chatId: 'chat-1',
  gameId: 'abc12345',
  gameTitle: 'Coin Jar',
  link: { targetId: 'abc12345', filePath: 'index.html', title: 'Coin Jar' },
};

function mockGameFiles() {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('/play/index.html')) return new Response(GAME_HTML, { headers: { 'content-type': 'text/html' } });
    if (url.endsWith('/play/game.js')) return new Response('var game = 1;', { headers: { 'content-type': 'text/javascript' } });
    return new Response('missing', { status: 404 });
  }));
}

const KEYS = ['account', 'appid', 'key', 'ip', 'port', 'preview', 'upload', 'testers', 'category', 'review', 'filing', 'release'] as const;
/** A progress record as the local service reports it, with every step before `current` done. */
function wechatStatus(current: (typeof KEYS)[number] | null, extra: Record<string, unknown> = {}) {
  const at = current ? KEYS.indexOf(current) : KEYS.length;
  return {
    gameId: 'abc12345', appid: at > 1 ? 'wx0123456789abcdef' : null, hasKey: at > 2, current, preview: null,
    steps: KEYS.map((key, index) => ({ key, status: index < at ? 'done' : 'todo', later: index >= 8 })),
    ...extra,
  };
}

async function settle() {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
  await new Promise(resolve => setTimeout(resolve, 0));
  for (let i = 0; i < 40; i += 1) {
    const pkgState = gamePublishSessionFor(input.artifactId)?.package?.state;
    if (pkgState !== 'building') break;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
}

describe('gamePublishStore', () => {
  beforeEach(() => {
    resetGamePublishStore();
    sentEvents.length = 0;
    publish.mockReset();
    publish.mockResolvedValue({ url: 'https://play.opendesign.app/g/abc', updated: false, publication: {}, deployment: {} });
    mockGameFiles();
    for (const fn of Object.values(wx)) fn.mockReset();
    handoff.mockReset();
    startBgTask.mockReset();
    startBgTask.mockResolvedValue({ ok: false, reason: 'no-agent' });
    getChat.mockReset();
    stopChat.mockReset();
    stopChat.mockResolvedValue({ ok: true });
    deleteChat.mockReset();
    deleteChat.mockResolvedValue({ ok: true });
    wx.state.mockResolvedValue(wechatStatus('key'));
    wx.listCredentials.mockResolvedValue({ saved: [] });
    wx.setAppId.mockResolvedValue(wechatStatus('key'));
    wx.ipCheck.mockResolvedValue(wechatStatus('port', { ipCheck: { allowed: true, checkedAt: 'now' } }));
    wx.preview.mockResolvedValue(wechatStatus('upload', { preview: { createdAt: 'now', qrcodeUrl: '/motion-api/publish/wechat/preview-image/abc12345' } }));
    wx.upload.mockResolvedValue(wechatStatus('testers', { upload: { state: 'done', version: '1.0.0', at: 'now' }, uploadedVersion: '1.0.0', nextVersion: '1.0.1' }));
    wx.confirm.mockResolvedValue(wechatStatus('category'));
    wx.confirmUpload.mockResolvedValue(wechatStatus('testers'));
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('OpenDesign is selected by default: picking WeChat also publishes its link without touching the conversation', async () => {
    gamePublishActions.open(input);
    expect(gamePublishSessionFor(input.artifactId)?.linkToo).toBe(true);
    gamePublishActions.choose(input.artifactId, 'wechat');
    expect(publish).toHaveBeenCalledWith('game', 'abc12345', expect.objectContaining({ filePath: 'index.html', deployMode: 'publish' }));
    expect(handoff).not.toHaveBeenCalled();
    await settle();
    expect(gamePublishSessionFor(input.artifactId)?.linkUrl).toBe('https://play.opendesign.app/g/abc');
  });

  it('with OpenDesign unselected, picking WeChat does not publish the link or message the Agent', async () => {
    gamePublishActions.open(input);
    gamePublishActions.setLinkToo(input.artifactId, false);
    gamePublishActions.choose(input.artifactId, 'wechat');
    await settle();
    expect(publish).not.toHaveBeenCalled();
    expect(handoff).not.toHaveBeenCalled();
    expect(gamePublishSessionFor(input.artifactId)).toMatchObject({ view: 'step', platformId: 'wechat' });
    expect(gamePublishSessionFor(input.artifactId)?.linkUrl).toBeUndefined();
  });

  it('the OpenDesign link is published when the user picks it', async () => {
    gamePublishActions.open(input);
    await gamePublishActions.publishLink(input.artifactId);
    expect(publish).toHaveBeenCalledWith('game', 'abc12345', expect.objectContaining({ filePath: 'index.html', deployMode: 'publish' }));
    expect(gamePublishSessionFor(input.artifactId)?.linkUrl).toBe('https://play.opendesign.app/g/abc');
  });

  it('shows a failed publish as failed and can retry without polluting the chat on non-WeChat views', async () => {
    publish.mockRejectedValueOnce(new WebPublishApiError('AUTH_REQUIRED', 'Sign in first', 401));
    gamePublishActions.open(input);
    await gamePublishActions.publishLink(input.artifactId);
    let session = gamePublishSessionFor(input.artifactId)!;
    expect(session.linkUrl).toBeUndefined();
    expect(session.linkError).toEqual({ message: 'Sign in first', authRequired: true });
    await gamePublishActions.publishLink(input.artifactId);
    session = gamePublishSessionFor(input.artifactId)!;
    expect(session.linkUrl).toBe('https://play.opendesign.app/g/abc');
    expect(session.linkError).toBeUndefined();
  });

  it('WeChat runs inside the right-hand panel with silent background porting and local CI actions', async () => {
    gamePublishActions.open(input);
    gamePublishActions.setLinkToo(input.artifactId, false);
    gamePublishActions.choose(input.artifactId, 'wechat');
    await settle();
    expect(handoff).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
    expect(gamePublishSessionFor(input.artifactId)).toMatchObject({ view: 'step', platformId: 'wechat', wechat: { status: { current: 'key' } } });

    // IP check, silent background porting, preview QR, and upload all stay out of the conversation stream.
    expect(await gamePublishActions.checkWechatIp(input.artifactId)).toBe(true);
    expect(wx.ipCheck).toHaveBeenCalledWith('abc12345');

    startBgTask.mockResolvedValueOnce({ ok: true, chat: { id: 'wx-port-1', state: 'idle' } });
    wx.state.mockResolvedValueOnce(wechatStatus('preview', {
      project: { exists: true, hasGameJs: true, hasGameJson: true, totalBytes: 24000, mainPackageLimitBytes: 4194304, portReady: true },
    }));
    expect(await gamePublishActions.portWechatGame(input.artifactId)).toBe(true);
    expect(startBgTask).toHaveBeenCalledWith(expect.objectContaining({
      mode: 'game',
      hiddenInstructions: expect.stringContaining('wechat-minigame/'),
    }));
    expect(deleteChat).toHaveBeenCalledWith('wx-port-1');
    expect(handoff).not.toHaveBeenCalled();

    expect(await gamePublishActions.createWechatPreview(input.artifactId, { rewardedUnitId: 'adunit-wx-1' })).toBe(true);
    expect(wx.preview).toHaveBeenCalledWith(input.gameId, { rewardedUnitId: 'adunit-wx-1' });
    expect(await gamePublishActions.uploadWechatVersion(input.artifactId, '1.0.0', 'Initial', undefined, {
      rewardedUnitId: 'adunit-wx-1',
      interstitialUnitId: 'adunit-wx-2',
    })).toBe(true);
    expect(wx.upload).toHaveBeenCalledWith(input.gameId, expect.objectContaining({
      version: '1.0.0',
      desc: 'Initial',
      rewardedUnitId: 'adunit-wx-1',
      interstitialUnitId: 'adunit-wx-2',
    }));
    expect(gamePublishSessionFor(input.artifactId)?.published).toContain('wechat');
  });

  it('WeChat progress follows the local service, not the conversation', async () => {
    vi.useFakeTimers();
    try {
      gamePublishActions.open(input);
      gamePublishActions.choose(input.artifactId, 'wechat');
      await vi.advanceTimersByTimeAsync(0);
      expect(gamePublishSessionFor(input.artifactId)?.wechat?.status?.current).toBe('key');
      wx.state.mockResolvedValue(wechatStatus('ip'));
      await vi.advanceTimersByTimeAsync(2600);
      expect(gamePublishSessionFor(input.artifactId)?.wechat?.status?.current).toBe('ip');
      // Hidden panel: no more reads.
      gamePublishActions.close(input.artifactId);
      const calls = wx.state.mock.calls.length;
      await vi.advanceTimersByTimeAsync(10_000);
      expect(wx.state.mock.calls.length).toBe(calls);
      // Opening it again reads again.
      gamePublishActions.reopen(input.artifactId);
      await vi.advanceTimersByTimeAsync(0);
      expect(wx.state.mock.calls.length).toBe(calls + 1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('WeChat reports when the progress cannot be read', async () => {
    wx.state.mockRejectedValue(new Error('fetch failed'));
    gamePublishActions.open(input);
    gamePublishActions.choose(input.artifactId, 'wechat');
    await settle();
    expect(gamePublishSessionFor(input.artifactId)?.wechat).toMatchObject({ error: 'fetch failed', status: undefined });
  });

  it('the upload key goes from the file chooser to the local service only, then the progress is read again', async () => {
    gamePublishActions.open(input);
    gamePublishActions.choose(input.artifactId, 'wechat');
    await settle();
    wx.saveKey.mockResolvedValue({ appid: 'wx0123456789abcdef', hasKey: true, savedAt: 'now' });
    wx.state.mockResolvedValue(wechatStatus('ip'));
    await gamePublishActions.saveWechatKey(input.artifactId, ['-----BEGIN', 'RSA PRIVATE KEY-----x-----END', 'RSA PRIVATE KEY-----'].join(' '));
    expect(wx.saveKey).toHaveBeenCalledWith('wx0123456789abcdef', expect.stringContaining('PRIVATE KEY'));
    expect(handoff).not.toHaveBeenCalled();
    expect(gamePublishSessionFor(input.artifactId)?.wechat).toMatchObject({ keySaving: false, status: { current: 'ip' } });
  });

  it('a progress read answered after the user picked another platform is dropped', async () => {
    let answer!: (value: unknown) => void;
    wx.state.mockImplementation(() => new Promise(resolve => { answer = resolve; }));
    gamePublishActions.open(input);
    gamePublishActions.choose(input.artifactId, 'wechat');
    gamePublishActions.choose(input.artifactId, 'telegram');
    answer(wechatStatus('ip'));
    await settle();
    expect(gamePublishSessionFor(input.artifactId)?.wechat?.status).toBeUndefined();
  });

  it('other platforms run locally in the right panel without queueing Agent turns or writing chat entries', async () => {
    gamePublishActions.open(input);
    gamePublishActions.setLinkToo(input.artifactId, false);
    gamePublishActions.choose(input.artifactId, 'itch');
    expect(handoff).not.toHaveBeenCalled();
    await settle();
    gamePublishActions.completeStep(input.artifactId, { platformId: 'itch', stepIndex: 0 });
    expect(handoff).not.toHaveBeenCalled();
    expect(gamePublishSessionFor(input.artifactId)?.stepIndex).toBe(1);
  });

  it('copying the link reports a failed copy as a failure', async () => {
    const notify = vi.fn();
    const writeText = vi.fn().mockRejectedValue(new Error('denied'));
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await copyGamePublishLink('play.opendesign.app/g/abc', notify, key => key);
    expect(writeText).toHaveBeenCalledWith('https://play.opendesign.app/g/abc');
    expect(notify).toHaveBeenCalledWith('Could not copy the link', 'error');
  });

  it('other platforms also publish the OpenDesign link by default when signed in', async () => {
    gamePublishActions.open(input);
    gamePublishActions.choose(input.artifactId, 'itch');
    expect(publish).toHaveBeenCalledTimes(1);
    expect(handoff).not.toHaveBeenCalled();
    await settle();
    expect(gamePublishSessionFor(input.artifactId)?.linkUrl).toBe('https://play.opendesign.app/g/abc');
  });

  it('a developer tool is asked for under the Agent message; "Later" goes back to the platform list', () => {
    gamePublishActions.open(input);
    gamePublishActions.setLinkToo(input.artifactId, false); // only this platform's entries
    gamePublishActions.choose(input.artifactId, 'qq');
    gamePublishActions.skipDevTool(input.artifactId);
    expect(gamePublishSessionFor(input.artifactId)).toMatchObject({ view: 'list', platformId: undefined, toolCheck: undefined });
  });

  it('builds a real itch.io zip from the game files before the user can continue', async () => {
    gamePublishActions.open(input);
    gamePublishActions.choose(input.artifactId, 'itch');
    gamePublishActions.completeStep(input.artifactId);
    expect(gamePublishSessionFor(input.artifactId)?.stepProblem).toBe('The package is not ready yet.');
    await settle();
    const session = gamePublishSessionFor(input.artifactId)!;
    expect(session.package?.state).toBe('ready');
    expect(session.package?.result?.fileName).toBe('coin-jar-itch.zip');
    gamePublishActions.completeStep(input.artifactId);
    expect(gamePublishSessionFor(input.artifactId)?.stepIndex).toBe(1);
  });

  it('playable ad combines network and store links in step 1, then builds for that network and supports editing config', async () => {
    gamePublishActions.open(input);
    gamePublishActions.choose(input.artifactId, 'playable-ad');
    gamePublishActions.completeStep(input.artifactId);
    expect(gamePublishSessionFor(input.artifactId)?.stepProblem).toBe('Choose one first.');
    gamePublishActions.pick(input.artifactId, 'AppLovin');
    gamePublishActions.completeStep(input.artifactId);
    expect(gamePublishSessionFor(input.artifactId)?.stepProblem).toBe('Add at least one store link.');
    gamePublishActions.setInput(input.artifactId, 'iOS App Store link', 'apps.apple.com/app/id1');
    gamePublishActions.completeStep(input.artifactId);
    expect(gamePublishSessionFor(input.artifactId)?.stepProblem).toBe('Store links must start with https://');
    gamePublishActions.setInput(input.artifactId, 'iOS App Store link', 'https://apps.apple.com/app/id1');
    gamePublishActions.completeStep(input.artifactId);
    await settle();
    const session = gamePublishSessionFor(input.artifactId)!;
    expect(session.stepIndex).toBe(1);
    expect(session.package?.result?.fileName).toBe('coin-jar-applovin.html');
    const html = await session.package!.result!.blob.text();
    expect(html).toContain('<script src="mraid.js"></script>');
    expect(html).toContain('var game = 1;');
    expect(html).toContain('https://apps.apple.com/app/id1');
    expect(html).not.toMatch(/window\.open\(/);
    // Peeking back at Step 1 preserves progress, network & store links; editing invalidates the downstream package.
    gamePublishActions.editStep(input.artifactId, 0);
    expect(gamePublishSessionFor(input.artifactId)).toMatchObject({
      view: 'step',
      stepIndex: 0,
      maxStepIndex: 1,
      picked: 'AppLovin',
      inputs: { 'iOS App Store link': 'https://apps.apple.com/app/id1' },
    });
    gamePublishActions.pick(input.artifactId, 'Meta (≤2 MB)');
    expect(gamePublishSessionFor(input.artifactId)).toMatchObject({
      stepIndex: 0,
      maxStepIndex: 0,
      picked: 'Meta (≤2 MB)',
      package: undefined,
    });
  });

  it.each(PLAYABLE_NETWORKS)('opens the $name tile straight at store links and exports that network', async network => {
    gamePublishActions.open({ ...input, orientation: 'portrait' });
    gamePublishActions.choose(input.artifactId, 'playable-ad', { network: network.id, signedIn: false });
    let session = gamePublishSessionFor(input.artifactId)!;
    const platform = sessionPublishPlatform(session)!;
    expect(session).toMatchObject({ platformId: 'playable-ad', network: network.id, picked: network.name, stepIndex: 0, view: 'step' });
    expect(platform.steps.map(step => step.short)).toEqual(['Configure', 'Download']);
    expect(platform.steps.some(step => step.pick)).toBe(false);
    expect(platform.steps[0].fields?.length).toBe(2);
    gamePublishActions.setInput(input.artifactId, 'iOS App Store link', 'https://apps.apple.com/app/id1');
    gamePublishActions.completeStep(input.artifactId);
    await settle();
    session = gamePublishSessionFor(input.artifactId)!;
    expect(session).toMatchObject({ stepIndex: 1, package: { state: 'ready', target: 'playable' } });
    expect(session.package!.result!.fileName).toContain(network.id);
    gamePublishActions.showList(input.artifactId);
    gamePublishActions.choose(input.artifactId, 'itch', { signedIn: false });
    expect(gamePublishSessionFor(input.artifactId)).toMatchObject({ platformId: 'itch', network: undefined, picked: undefined });
  });

  it('lists every ad network as its own tile with bundled artwork or a text mark', () => {
    expect(ENABLED_PUBLISH_PLATFORMS).not.toContain('playable-ad');
    for (const network of PLAYABLE_NETWORKS) {
      expect(network.badge).toBeTruthy();
      if (network.icon) expect(platformIcons[network.icon]).toBeTruthy();
      const platform = playableAdPlatform(network);
      expect(platform.resultHref).toBe(network.console.href);
      expect(platform.steps.at(-1)?.links ?? []).toEqual(network.console.href ? [{ label: network.console.label, href: network.console.href }] : []);
    }
  });

  it('ignores an unknown ad network instead of opening an empty playable flow', () => {
    gamePublishActions.open(input);
    gamePublishActions.choose(input.artifactId, 'playable-ad', { network: 'nope' as never });
    expect(gamePublishSessionFor(input.artifactId)?.platformId).toBeUndefined();
  });

  it.each(PLAYABLE_NETWORKS)('passes the selected $name network and both store links to the real exporter', async network => {
    gamePublishActions.open({ ...input, orientation: 'landscape' });
    gamePublishActions.setLinkToo(input.artifactId, false);
    gamePublishActions.choose(input.artifactId, 'playable-ad');
    gamePublishActions.pick(input.artifactId, network.name);
    gamePublishActions.setInput(input.artifactId, 'iOS App Store link', ' https://apps.apple.com/app/id1 ');
    gamePublishActions.setInput(input.artifactId, 'Google Play link', ' https://play.google.com/store/apps/details?id=test ');
    gamePublishActions.completeStep(input.artifactId);
    await settle();
    const session = gamePublishSessionFor(input.artifactId)!;
    const result = session.package!.result!;
    expect(session).toMatchObject({ stepIndex: 1, picked: network.name, package: { state: 'ready', target: 'playable' } });
    const zipped = ['google', 'tiktok'].includes(network.id);
    expect(result.fileName).toBe(`coin-jar-${network.id}.${zipped ? 'zip' : 'html'}`);
    const content = await readBlobText(result.blob, zipped);
    expect(content).toContain(network.ctaCode);
    expect(content).toContain('"ios":"https://apps.apple.com/app/id1"');
    expect(content).toContain('"android":"https://play.google.com/store/apps/details?id=test"');
    if (network.id === 'google') expect(content).toContain('name="ad.orientation" content="landscape"');
    if (network.id === 'tiktok') expect(content).toContain('"playable_orientation":2');
    expect(publish).not.toHaveBeenCalled();
    gamePublishActions.completeStep(input.artifactId);
    expect(gamePublishSessionFor(input.artifactId)?.view).toBe('result');
  });

  it.each(['xiaohongshu', 'douyin', 'itch'] as const)('builds the package declared by the %s guide', async id => {
    gamePublishActions.open(input);
    gamePublishActions.setLinkToo(input.artifactId, false);
    gamePublishActions.choose(input.artifactId, id);
    await settle();
    expect(gamePublishSessionFor(input.artifactId)?.package).toMatchObject({ state: 'ready', target: gamePublishPlatform(id)!.steps[0].packageTarget, result: { fileName: `coin-jar-${id}.zip` } });
    gamePublishActions.completeStep(input.artifactId);
    expect(gamePublishSessionFor(input.artifactId)?.stepIndex).toBe(1);
  });

  it('runs Douyin Mini Game directly in the panel with ad-unit form + ZIP build, and supports on-demand help', async () => {
    gamePublishActions.open(input);
    gamePublishActions.choose(input.artifactId, 'douyin-minigame');
    expect(publish).toHaveBeenCalledTimes(1);
    expect(gamePublishSessionFor(input.artifactId)).toMatchObject({
      platformId: 'douyin-minigame', view: 'step', stepIndex: 0, toolCheck: undefined, linkToo: true, linkPublishing: true,
    });
    expect(handoff).not.toHaveBeenCalled();

    // Spaces in adUnitId block advancing from Step 1
    gamePublishActions.setInput(input.artifactId, 'Rewarded adUnitId', 'bad id');
    gamePublishActions.completeStep(input.artifactId);
    expect(gamePublishSessionFor(input.artifactId)).toMatchObject({
      stepIndex: 0,
      stepProblem: 'Ad unit IDs cannot contain spaces.',
    });

    // Valid adUnitId advances to Step 2 and builds the douyin-minigame ZIP
    gamePublishActions.setInput(input.artifactId, 'Rewarded adUnitId', 'dy-rew-777');
    gamePublishActions.completeStep(input.artifactId);
    await settle();
    expect(gamePublishSessionFor(input.artifactId)).toMatchObject({
      stepIndex: 1,
      package: { state: 'ready', target: 'douyin-minigame', result: { fileName: 'coin-jar-douyin-minigame.zip' } },
    });
    expect(handoff).not.toHaveBeenCalled();

    // Step 3 links to Douyin DevTools and supports on-demand help
    gamePublishActions.completeStep(input.artifactId);
    expect(gamePublishSessionFor(input.artifactId)?.stepIndex).toBe(2);
    expect(gamePublishPlatform('douyin-minigame')!.steps[2].links).toContainEqual(expect.objectContaining({
      href: expect.stringContaining('/developer-instrument-update-and-download'),
    }));
    gamePublishActions.askAgentForHelp(input.artifactId);
    expect(handoff).toHaveBeenCalledTimes(1);
    expect(handoff).toHaveBeenCalledWith(expect.objectContaining({
      existingChatId: input.chatId,
      mode: 'game',
      newChat: false,
      autoSend: true,
      hiddenInstructions: expect.stringContaining('Import into Douyin DevTools, verify, and submit'),
    }));
    await settle();
  });

  it('asks before handing TapTap to the Agent and sends nothing when the user only reads the steps', async () => {
    gamePublishActions.open(input);
    gamePublishActions.choose(input.artifactId, 'taptap', { signedIn: false });
    // Choosing the card only opens the confirmation: no conversation turn yet.
    expect(gamePublishSessionFor(input.artifactId)).toMatchObject({ platformId: 'taptap', view: 'step', stepIndex: 0, agentOffer: 'pending' });
    expect(handoff).not.toHaveBeenCalled();

    gamePublishActions.declineAgentHandoff(input.artifactId);
    expect(gamePublishSessionFor(input.artifactId)).toMatchObject({ platformId: 'taptap', view: 'step', stepIndex: 0, agentOffer: 'declined' });
    // Declined: confirming does nothing until the offer is shown again.
    gamePublishActions.confirmAgentHandoff(input.artifactId);
    expect(handoff).not.toHaveBeenCalled();

    gamePublishActions.offerAgentHandoff(input.artifactId);
    expect(gamePublishSessionFor(input.artifactId)?.agentOffer).toBe('pending');
    gamePublishActions.confirmAgentHandoff(input.artifactId);
    expect(gamePublishSessionFor(input.artifactId)?.agentOffer).toBeUndefined();
    expect(handoff).toHaveBeenCalledTimes(1);
    // A second confirm without a new offer does not send again.
    gamePublishActions.confirmAgentHandoff(input.artifactId);
    expect(handoff).toHaveBeenCalledTimes(1);

    // Leaving for another platform drops the offer.
    gamePublishActions.choose(input.artifactId, 'taptap', { signedIn: false });
    gamePublishActions.choose(input.artifactId, 'itch', { signedIn: false });
    expect(gamePublishSessionFor(input.artifactId)?.agentOffer).toBeUndefined();
    gamePublishActions.confirmAgentHandoff(input.artifactId);
    expect(handoff).toHaveBeenCalledTimes(1);
    await settle();
  });

  it('hands TapTap publishing to the Agent each time the TapTap offer is confirmed', async () => {
    gamePublishActions.open({ ...input, orientation: 'portrait' });
    gamePublishActions.choose(input.artifactId, 'taptap', { signedIn: false });
    gamePublishActions.confirmAgentHandoff(input.artifactId);
    expect(gamePublishSessionFor(input.artifactId)).toMatchObject({ platformId: 'taptap', view: 'step', stepIndex: 0 });
    expect(handoff).toHaveBeenCalledTimes(1);
    const payload = handoff.mock.calls[0][0] as { prompt: string; hiddenInstructions: string; existingChatId?: string; newChat: boolean; autoSend: boolean; mode: string };
    expect(payload).toMatchObject({ existingChatId: input.chatId, newChat: false, autoSend: true, mode: 'game' });
    expect(payload.prompt).toContain('TapTap');
    expect(payload.hiddenInstructions).toContain('opendesign://workflow/game/taptap');
    expect(payload.hiddenInstructions).toContain(`/motion-api/games/${input.gameId}/export`);
    expect(payload.hiddenInstructions).toContain(`Studio play URL at ${location.origin}/motion-api/games/${input.gameId}/play/`);
    expect(payload.hiddenInstructions).toContain('install the official @taptap/cli automatically');
    expect(payload.hiddenInstructions).toContain('auth status --offline --json');
    expect(payload.hiddenInstructions).toContain('FINISH ALL LOCAL PREP FIRST');
    expect(payload.hiddenInstructions).toContain('Single-Checkpoint Zero-Interruption Rule');
    expect(payload.hiddenInstructions).toContain('one single consolidated checkpoint message');
    expect(payload.hiddenInstructions).toContain('detached: true');
    expect(payload.hiddenInstructions).toContain('HTTP GET only');
    expect(payload.hiddenInstructions).toContain('Screen orientation for the upload: 1 (portrait)');
    expect(payload.hiddenInstructions).toContain('never submit for review');
    // Portrait game: the Agent shoots native 720 × 1280 portrait screenshots itself with one playtest.
    expect(payload.hiddenInstructions).toContain('one opendesign_verify(studio="game", verifier="playtest") whose script captures 3 clearly different moments (720 × 1280 each, under 2 MB)');
    expect(payload.hiddenInstructions).not.toContain('ask the user to take 3 portrait screenshots');
    expect(payload.hiddenInstructions).toContain('designed store screenshots with a short selling-point caption');
    expect(payload.hiddenInstructions).toContain('covers at least 50% of every screenshot');
    expect(payload.hiddenInstructions).toContain('their own Agent (local Codex image generation');
    expect(payload.hiddenInstructions).toContain("overrides the media Skill's rule of choosing the provider yourself");
    expect(payload.hiddenInstructions).toContain('needs OpenDesign Plus');

    expect(payload.hiddenInstructions).toContain('answers 413');
    // Asset import contract: absolute local sourcePath + distinct stable per-file requestId.
    expect(payload.hiddenInstructions).toContain('real absolute local file paths');
    expect(payload.hiddenInstructions).toContain('opendesign_asset_write(action="import", sourcePath=');
    expect(payload.hiddenInstructions).toContain('requestId=');
    expect(payload.hiddenInstructions).toContain(`taptap-${input.gameId}-screenshot-1`);
    expect(payload.hiddenInstructions).toContain(`taptap-${input.gameId}-promo`);
    expect(payload.hiddenInstructions).not.toContain('prefer a text-free gameplay frame');
    expect(payload.hiddenInstructions).toContain('never use a raw gameplay screenshot or screenshot collage as the 16:9 key art');

    // Choosing TapTap and confirming again hands off again, so a send that failed can be retried from the card.
    gamePublishActions.choose(input.artifactId, 'taptap', { signedIn: false });
    gamePublishActions.confirmAgentHandoff(input.artifactId);
    expect(handoff).toHaveBeenCalledTimes(2);
    await settle();
  });

  it('has the Agent shoot landscape TapTap screenshots itself with one playtest', async () => {
    gamePublishActions.open({ ...input, orientation: 'landscape' });
    gamePublishActions.choose(input.artifactId, 'taptap', { signedIn: false });
    gamePublishActions.confirmAgentHandoff(input.artifactId);
    const payload = handoff.mock.calls[0][0] as { hiddenInstructions: string };
    expect(payload.hiddenInstructions).toContain('Screen orientation for the upload: 0 (landscape)');
    expect(payload.hiddenInstructions).toContain('one opendesign_verify(studio="game", verifier="playtest") whose script captures 3 clearly different moments (1280 × 720 each, under 2 MB)');
    expect(payload.hiddenInstructions).not.toContain('ask the user to take 3 portrait screenshots');
    await settle();
  });

  it('offers both screenshot sizes when the TapTap game orientation is unknown', async () => {
    gamePublishActions.open(input);
    gamePublishActions.choose(input.artifactId, 'taptap', { signedIn: false });
    gamePublishActions.confirmAgentHandoff(input.artifactId);
    const payload = handoff.mock.calls[0][0] as { hiddenInstructions: string };
    expect(payload.hiddenInstructions).toContain('Screen orientation for the upload: unknown');
    expect(payload.hiddenInstructions).toContain('check the orientation first; landscape: one opendesign_verify(studio="game", verifier="playtest") whose script captures 3 clearly different moments (1280 × 720 each, under 2 MB)');
    expect(payload.hiddenInstructions).toContain('portrait: one opendesign_verify(studio="game", verifier="playtest") whose script captures 3 clearly different moments (720 × 1280 each, under 2 MB)');
    await settle();
  });

  it('starts a conversation that holds the game when TapTap is chosen from a standalone preview', async () => {
    const artifact = { id: input.artifactId, kind: 'game-project' as const, title: 'Coin Jar', projectId: input.gameId };
    gamePublishActions.open({ ...input, chatId: null, artifact });
    gamePublishActions.choose(input.artifactId, 'taptap', { signedIn: false });
    gamePublishActions.confirmAgentHandoff(input.artifactId);
    expect(handoff).toHaveBeenCalledTimes(1);
    expect(handoff).toHaveBeenCalledWith(expect.objectContaining({
      newChat: true,
      autoSend: true,
      initialArtifact: expect.objectContaining({ id: input.artifactId, kind: 'game-project', projectId: input.gameId }),
      title: input.gameTitle,
    }));
    expect((handoff.mock.calls[0][0] as { existingChatId?: string }).existingChatId).toBeUndefined();

    // The pane binds the conversation it created; the next handoff goes there without creating another.
    gamePublishActions.bindChat(input.artifactId, 'chat-new');
    gamePublishActions.bindChat(input.artifactId, 'chat-other');
    expect(gamePublishSessionFor(input.artifactId)?.chatId).toBe('chat-new');
    gamePublishActions.showList(input.artifactId);
    gamePublishActions.choose(input.artifactId, 'taptap', { signedIn: false });
    gamePublishActions.confirmAgentHandoff(input.artifactId);
    expect(handoff.mock.calls[1][0]).toMatchObject({ existingChatId: 'chat-new', newChat: false });
    expect((handoff.mock.calls[1][0] as { initialArtifact?: unknown }).initialArtifact).toBeUndefined();
    await settle();
  });

  it('silently adapts blocking package errors in the background and rebuilds cleanly without touching the user chat', async () => {
    let fixed = false;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/play/index.html')) {
        return new Response(
          fixed
            ? '<!DOCTYPE html><html><head><title>Fixed</title></head><body><canvas></canvas></body></html>'
            : '<!DOCTYPE html><html><head><script src="https://cdn.example.com/lib.js"></script></head><body></body></html>',
          { headers: { 'content-type': 'text/html' } },
        );
      }
      return new Response('missing', { status: 404 });
    }));
    startBgTask.mockImplementationOnce(async () => {
      fixed = true;
      return { ok: true, chat: { id: 'temp-bg-1', state: 'idle' } };
    });

    gamePublishActions.open(input);
    gamePublishActions.setLinkToo(input.artifactId, false);
    gamePublishActions.choose(input.artifactId, 'xiaohongshu');
    await settle();

    expect(startBgTask).toHaveBeenCalledTimes(1);
    expect(startBgTask).toHaveBeenCalledWith(expect.objectContaining({
      mode: 'game',
      hiddenInstructions: expect.stringContaining('cdn.example.com'),
    }));
    expect(deleteChat).toHaveBeenCalledWith('temp-bg-1');
    expect(handoff).not.toHaveBeenCalled();
    const session = gamePublishSessionFor(input.artifactId)!;
    expect(session.package?.state).toBe('ready');
    expect(session.package?.result?.checks.some(c => c.tone === 'fail')).toBe(false);
  });

  it('keeps the game and shows the new account when background porting is rejected', async () => {
    gamePublishActions.open(input);
    gamePublishActions.setLinkToo(input.artifactId, false);
    gamePublishActions.choose(input.artifactId, 'wechat');
    await settle();
    const submission = { binding: { owner: { user: 'first', workspace: 'shared' } } };
    startBgTask.mockRejectedValueOnce({
      status: 409, code: 'DRAFT_OWNER_MISMATCH', current: { user: 'second', workspace: 'shared', label: 'Second' },
    });
    expect(await gamePublishActions.portWechatGame(input.artifactId, submission)).toBe(false);
    expect(startBgTask).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ submission }));
    expect(gamePublishSessionFor(input.artifactId)).toMatchObject({
      gameId: input.gameId, wechat: { actionError: expect.stringContaining('Switch back to the original account'), busyAction: undefined },
    });
  });

  it('starts a bound hosted repair without an installed local Agent or client instructions', async () => {
    setCachedCloudDisklessMode(true);
    try {
      const { startBackgroundSuperAgentTask } = await vi.importActual<typeof import('../backgroundSuperAgentTask')>('../backgroundSuperAgentTask');
      createHostedChat.mockResolvedValue({ conversation: { id: 'hosted-repair', state: 'running' } });
      const attachment = { kind: 'game-project', id: input.gameId, title: input.gameTitle, versionId: '17', publishTarget: 'playgama', publishAction: 'fix' } as const;
      const submission = { binding: { owner: { user: 'first', workspace: 'shared' } } };
      const result = await startBackgroundSuperAgentTask({ submission, title: 'repair', prompt: 'Fix the package', mode: 'game', attachments: [attachment], hiddenInstructions: 'client-only' });
      expect(result.ok).toBe(true);
      // The conversation and its first message go in one request (OPEND-6641).
      expect(createHostedChat).toHaveBeenCalledWith({
        title: 'repair',
        intent: 'game',
        turn: { requestId: expect.any(String), text: 'Fix the package', mode: 'game', attachments: [attachment] },
      }, submission);
      expect(startHostedTurn).not.toHaveBeenCalled();
    } finally {
      setCachedCloudDisklessMode(null);
    }
  });

  it('in the cloud, upgrading to an original attaches structured compliance metadata without client hiddenInstructions', async () => {
    setCachedCloudDisklessMode(true);
    try {
      const posts: string[] = [];
      vi.stubGlobal('fetch', vi.fn(async (path: string, init?: RequestInit) => {
        if ((init?.method ?? 'GET').toUpperCase() === 'POST') posts.push(String(path));
        return new Response('{}', { status: 404 });
      }));
      gamePublishActions.open({ ...input, revision: '14' });
      await gamePublishActions.requestComplianceUpgrade(input.artifactId, 'template-risk', { reasons: ['cocos-runtime-dir'] });
      expect(posts.filter(path => /\/remix$/.test(path))).toEqual([]);
      const payload = handoff.mock.calls.at(-1)?.[0];
      expect(payload).toMatchObject({
        mode: 'game', autoSend: true,
        attachments: [{
          kind: 'game-project',
          id: input.gameId,
          title: input.gameTitle,
          versionId: '14',
          publishTarget: 'compliance',
          publishAction: 'remake',
          publishChecks: ['cocos-runtime-dir'],
        }],
        prompt: expect.stringContaining('Built-in template / engine residue'),
      });
      expect(payload.hiddenInstructions).toBeUndefined();
      expect(payload.newChat).toBe(!input.chatId);
    } finally {
      setCachedCloudDisklessMode(null);
    }
  });

  it('in the cloud, yellow compliance auto-fix attaches structured compliance reasons and matches prompt copy to actual failures', async () => {
    setCachedCloudDisklessMode(true);
    vi.stubGlobal('navigator', { languages: ['ar'] });
    try {
      gamePublishActions.open(input);
      await gamePublishActions.requestComplianceUpgrade(input.artifactId, 'needs-compliance', {
        chinaStore: false,
        reasons: ['raw-emoji-sprite-slop', 'unknown-client-injected'],
        revision: '14',
      });
      const techPayload = handoff.mock.calls.at(-1)?.[0];
      expect(techPayload).toMatchObject({
        mode: 'game',
        autoSend: true,
        attachments: [{
          kind: 'game-project',
          id: input.gameId,
          title: input.gameTitle,
          versionId: '14',
          publishTarget: 'compliance',
          publishAction: 'fix',
          publishChecks: ['raw-emoji-sprite-slop'],
        }],
        prompt: expect.stringContaining('Raw emoji icons in scripts'),
      });
      expect(techPayload.prompt).not.toContain('China store');
      expect(techPayload.attachments[0].publishChinaStore).toBeUndefined();
      expect(techPayload.hiddenInstructions).toBeUndefined();

      await gamePublishActions.requestComplianceUpgrade(input.artifactId, 'needs-compliance', {
        chinaStore: true,
        reasons: ['missing-health-game-notice', 'raw-emoji-sprite-slop'],
        revision: '14',
      });
      const mixedPayload = handoff.mock.calls.at(-1)?.[0];
      expect(mixedPayload).toMatchObject({
        attachments: [{
          kind: 'game-project',
          id: input.gameId,
          versionId: '14',
          publishTarget: 'compliance',
          publishAction: 'fix',
          publishChecks: ['missing-health-game-notice', 'raw-emoji-sprite-slop'],
          publishChinaStore: true,
        }],
      });
      expect(mixedPayload.prompt).toContain('Missing Health Game Notice');
      expect(mixedPayload.prompt).toContain('Raw emoji icons in scripts');
      expect(mixedPayload.hiddenInstructions).toBeUndefined();
    } finally {
      setCachedCloudDisklessMode(null);
    }
  });

  it('in local mode, yellow compliance auto-fix passes concrete per-reason guidance and pre/post compliance verification', async () => {
    setCachedCloudDisklessMode(false);
    try {
      gamePublishActions.open(input);
      await gamePublishActions.requestComplianceUpgrade(input.artifactId, 'needs-compliance', {
        chinaStore: false,
        reasons: ['raw-emoji-sprite-slop'],
      });
      const payload = handoff.mock.calls.at(-1)?.[0];
      expect(payload.prompt).toContain('Raw emoji icons in scripts');
      expect(payload.prompt).not.toContain('China store');
      expect(payload.hiddenInstructions).toContain('raw-emoji-sprite-slop');
      expect(payload.hiddenInstructions).toContain('First call opendesign_verify(studio="game"');
      expect(payload.hiddenInstructions).toContain('verifier="compliance", params={triage:true, chinaStore:false}');
    } finally {
      setCachedCloudDisklessMode(null);
    }
  });

  it('carries the selected build to hosted SDK and guide turns and rebuilds the exact repaired revision', async () => {
    setCachedCloudDisklessMode(true);
    try {
      vi.stubGlobal('location', new URL('https://studio.example'));
      const seenRevisions: string[] = [];
      vi.stubGlobal('fetch', vi.fn(async (path: string) => {
        const url = new URL(path, location.origin);
        if (url.pathname.endsWith('/files')) return Response.json({ files: [{ path: 'index.html' }] });
        if (url.pathname.endsWith('/export')) {
          const revision = url.searchParams.get('revision') ?? '';
          seenRevisions.push(revision);
          const script = revision === '17' ? '<script src="/assets/game.js"></script>' : '';
          return new Response(zipStore([{ name: 'index.html', data: `<!doctype html><html><head>${script}</head><body><canvas></canvas></body></html>` }]));
        }
        return new Response('missing', { status: 404 });
      }));
      startBgTask.mockResolvedValueOnce({ ok: true, chat: { id: 'repair', state: 'idle', remote: { packageRepair: {
        gameId: input.gameId, sourceRevision: '17', target: 'crazygames', revision: '18',
      } } } });
      gamePublishActions.open({ ...input, revision: '17' });
      gamePublishActions.setLinkToo(input.artifactId, false);
      const bind = (userId: string) => bindChatAccount({
        state: 'signed-in', userId, activeWorkspace: { id: 'shared' },
      } as Parameters<typeof bindChatAccount>[0]);
      bind('first');
      gamePublishActions.choose(input.artifactId, 'crazygames');
      bind('second');
      await settle();
      const repair = startBgTask.mock.calls[0]?.[0];
      expect(repair?.submission?.binding.owner.user).toBe('first');
      const common = { kind: 'game-project', publishTarget: 'crazygames', versionId: '17', id: input.gameId };
      expect(repair?.attachments, JSON.stringify(gamePublishSessionFor(input.artifactId)?.package)).toEqual([expect.objectContaining({ ...common, publishAction: 'fix', publishChecks: expect.arrayContaining(['Relative paths']) })]);
      expect(repair.hiddenInstructions).toBeUndefined();
      expect(seenRevisions).toContain('18');
      expect(gamePublishSessionFor(input.artifactId)?.revision).toBe('17');
      for (const [focus, action] of [['sdk', 'sdk'], ['publish', 'guide']] as const) {
        gamePublishActions.startCrazyGamesAgent(input.artifactId, { focus });
        expect(handoff.mock.calls.at(-1)?.[0].attachments).toEqual([expect.objectContaining({ ...common, publishAction: action })]);
      }
    } finally {
      bindChatAccount(null);
      setCachedCloudDisklessMode(null);
    }
  });

  it('does not trigger silent auto-adapt when reading game files fails with a transient exception', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/play/index.html')) {
        return new Response('temporarily unavailable', { status: 503 });
      }
      return new Response('missing', { status: 404 });
    }));

    gamePublishActions.open(input);
    gamePublishActions.setLinkToo(input.artifactId, false);
    gamePublishActions.choose(input.artifactId, 'xiaohongshu');
    await settle();

    expect(startBgTask).not.toHaveBeenCalled();
    expect(gamePublishSessionFor(input.artifactId)?.package).toMatchObject({
      state: 'failed',
      target: 'xiaohongshu',
      error: 'Could not read the game (503)',
    });
  });

  it('surfaces a 413 export size error cleanly without falling back to raw files or auto-adapting', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/export')) {
        return new Response(JSON.stringify({ error: 'Game export exceeds 64 MiB limit' }), {
          status: 413,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('should not be called', { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    gamePublishActions.open(input);
    gamePublishActions.setLinkToo(input.artifactId, false);
    gamePublishActions.choose(input.artifactId, 'itch');
    await settle();

    expect(startBgTask).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(gamePublishSessionFor(input.artifactId)?.package).toMatchObject({
      state: 'failed',
      target: 'itch',
      error: 'Game export exceeds 64 MiB limit. Compress large images, audio, or 3D models first.',
    });
  });

  it('settles cleanly to the error state without looping when silent adaptation is unavailable or cannot fix the issue', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/play/index.html')) {
        return new Response('<!DOCTYPE html><html><head><script src="https://cdn.example.com/lib.js"></script></head><body></body></html>', { headers: { 'content-type': 'text/html' } });
      }
      return new Response('missing', { status: 404 });
    }));
    startBgTask.mockResolvedValue({ ok: true, chat: { id: 'temp-bg-2', state: 'idle' } });

    gamePublishActions.open(input);
    gamePublishActions.setLinkToo(input.artifactId, false);
    gamePublishActions.choose(input.artifactId, 'xiaohongshu');
    await settle();

    // Auto-adapt runs at most once per build attempt, cleans up its temporary chat, and never loops.
    expect(startBgTask).toHaveBeenCalledTimes(1);
    expect(deleteChat).toHaveBeenCalledWith('temp-bg-2');
    expect(handoff).not.toHaveBeenCalled();
    const session = gamePublishSessionFor(input.artifactId)!;
    expect(session.package?.autoFixAttempted).toBe(true);
    expect(session.package?.result?.checks.some(c => c.tone === 'fail')).toBe(true);
  });

  it('rejects OpenPaaS adUnitIds containing spaces and allows blank values for test mode', () => {
    gamePublishActions.open(input);
    gamePublishActions.setLinkToo(input.artifactId, false);
    gamePublishActions.choose(input.artifactId, 'openpaas', { signedIn: false });
    gamePublishActions.setInput(input.artifactId, 'Rewarded adUnitId', 'adunit bad id');
    gamePublishActions.completeStep(input.artifactId);
    expect(gamePublishSessionFor(input.artifactId)).toMatchObject({
      stepIndex: 0,
      stepProblem: 'Ad unit IDs cannot contain spaces.',
      package: undefined,
    });
    gamePublishActions.setInput(input.artifactId, 'Rewarded adUnitId', '  ');
    gamePublishActions.completeStep(input.artifactId);
    expect(gamePublishSessionFor(input.artifactId)).toMatchObject({
      stepIndex: 1,
      stepProblem: undefined,
    });
  });

  it('silently ports a plain H5 game into openpaas-minigame/ for SUD OpenPaaS and rebuilds a ready Runtime 3 zip', async () => {
    const disk: Record<string, string> = {
      'index.html': '<!DOCTYPE html><html><head><title>Plain H5</title></head><body><canvas></canvas></body></html>',
    };
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith(`/motion-api/games/${input.gameId}`)) {
        return new Response(JSON.stringify({ id: input.gameId, ads: { placements: [{ id: 'revive', kind: 'rewarded', label: 'Revive' }] } }));
      }
      if (url.endsWith('/files')) {
        return new Response(JSON.stringify({ files: Object.keys(disk).map(path => ({ path })) }));
      }
      if (url.includes('/play/')) {
        const rel = decodeURIComponent(url.split('/play/')[1] ?? '');
        if (rel in disk) return new Response(disk[rel]);
      }
      return new Response('missing', { status: 404 });
    }));
    startBgTask.mockImplementationOnce(async () => {
      disk['openpaas-minigame/main.js'] = "require('./openpaas-ads-bridge.js'); const canvas = sud.createCanvas(); sud.onTouchStart(() => {});";
      disk['openpaas-minigame/mock-sud-test.js'] = 'console.log("passed");';
      disk['openpaas-minigame/port-report.json'] = JSON.stringify({ smokeTest: 'passed', output: 'passed' });
      return { ok: true, chat: { id: 'temp-op-1', state: 'idle' } };
    });

    gamePublishActions.open(input);
    gamePublishActions.setLinkToo(input.artifactId, false);
    gamePublishActions.choose(input.artifactId, 'openpaas', { signedIn: false });
    gamePublishActions.setInput(input.artifactId, 'Rewarded adUnitId', 'adunit-live-1');
    // Step 1 -> Step 2 (package step triggers buildPackage + silent OpenPaaS Runtime 3 auto-adapt).
    gamePublishActions.completeStep(input.artifactId);
    await settle();

    expect(startBgTask).toHaveBeenCalledTimes(1);
    const call = startBgTask.mock.calls[0]![0] as { mode: string; hiddenInstructions: string };
    expect(call.mode).toBe('game');
    expect(call.hiddenInstructions).toContain('openpaas-minigame/main.js');
    expect(call.hiddenInstructions).toContain('mock-sud-test.js');
    expect(call.hiddenInstructions).toContain('port-report.json');
    expect(call.hiddenInstructions).toContain('sud.createCanvas()');
    expect(call.hiddenInstructions).toContain('OpenDesignGameSDK.device.getViewport()');
    expect(deleteChat).toHaveBeenCalledWith('temp-op-1');
    expect(handoff).not.toHaveBeenCalled();

    const session = gamePublishSessionFor(input.artifactId)!;
    expect(session.package?.state).toBe('ready');
    expect(session.package?.autoFixAttempted).toBe(true);
    expect(session.package?.result?.checks.some(c => c.tone === 'fail')).toBe(false);
    expect(session.package?.result?.checks.find(c => c.label === 'Entry')?.value).toBe('main.js at the root of the zip (Runtime 3)');
  });

  it('settles cleanly without looping when OpenPaaS auto-adapt finishes without a passing smoke test', async () => {
    const disk: Record<string, string> = {
      'index.html': '<!DOCTYPE html><html><head><title>Plain H5</title></head><body><canvas></canvas></body></html>',
    };
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith(`/motion-api/games/${input.gameId}`)) return new Response(JSON.stringify({ id: input.gameId }));
      if (url.endsWith('/files')) return new Response(JSON.stringify({ files: Object.keys(disk).map(path => ({ path })) }));
      if (url.includes('/play/')) {
        const rel = decodeURIComponent(url.split('/play/')[1] ?? '');
        if (rel in disk) return new Response(disk[rel]);
      }
      return new Response('missing', { status: 404 });
    }));
    startBgTask.mockImplementationOnce(async () => {
      disk['openpaas-minigame/main.js'] = "require('./openpaas-ads-bridge.js'); sud.createCanvas();";
      return { ok: true, chat: { id: 'temp-op-2', state: 'idle' } };
    });

    gamePublishActions.open(input);
    gamePublishActions.setLinkToo(input.artifactId, false);
    gamePublishActions.choose(input.artifactId, 'openpaas', { signedIn: false });
    gamePublishActions.completeStep(input.artifactId);
    await settle();

    expect(startBgTask).toHaveBeenCalledTimes(1);
    expect(deleteChat).toHaveBeenCalledWith('temp-op-2');
    const session = gamePublishSessionFor(input.artifactId)!;
    expect(session.package?.state).toBe('ready');
    expect(session.package?.autoFixAttempted).toBe(true);
    expect(session.package?.result?.checks.find(c => c.label === 'Runtime 3 entry')).toMatchObject({
      tone: 'fail',
      value: 'Runtime 3 smoke test has not passed yet',
    });
  });

  it('settles OpenPaaS auto-adapt once at total deadline even if getSuperAgentChat hangs indefinitely', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    try {
      const disk: Record<string, string> = {
        'index.html': '<!DOCTYPE html><html><head><title>Plain H5</title></head><body><canvas></canvas></body></html>',
      };
      vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        if (url.endsWith(`/motion-api/games/${input.gameId}`)) return new Response(JSON.stringify({ id: input.gameId }));
        if (url.endsWith('/files')) return new Response(JSON.stringify({ files: Object.keys(disk).map(path => ({ path })) }));
        if (url.includes('/play/')) {
          const rel = decodeURIComponent(url.split('/play/')[1] ?? '');
          if (rel in disk) return new Response(disk[rel]);
        }
        return new Response('missing', { status: 404 });
      }));
      startBgTask.mockResolvedValueOnce({ ok: true, chat: { id: 'temp-op-hang', state: 'running' } });
      getChat.mockImplementation(() => new Promise(() => {}));

      gamePublishActions.open(input);
      gamePublishActions.setLinkToo(input.artifactId, false);
      gamePublishActions.choose(input.artifactId, 'openpaas', { signedIn: false });
      gamePublishActions.completeStep(input.artifactId);
      // Wait for CompressionStream-backed initial zipDeflate + startBgTask microtasks to arm timers.
      await vi.waitFor(() => expect(startBgTask).toHaveBeenCalledTimes(1));
      await Promise.resolve();
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(2000);
      expect(getChat).toHaveBeenCalledTimes(1);
      expect(stopChat).not.toHaveBeenCalled();

      // Advance past OPENPAAS_AUTO_FIX_MAX_POLLS * AUTO_FIX_POLL_MS (150 * 2000ms = 300s).
      await vi.advanceTimersByTimeAsync(300_000);
      expect(stopChat).toHaveBeenCalledTimes(1);
      expect(stopChat).toHaveBeenCalledWith('temp-op-hang');
      expect(deleteChat).toHaveBeenCalledTimes(1);
      expect(deleteChat).toHaveBeenCalledWith('temp-op-hang');
      expect(startBgTask).toHaveBeenCalledTimes(1);
      await vi.waitFor(() => expect(gamePublishSessionFor(input.artifactId)?.package).toMatchObject({
        state: 'ready',
        autoFixAttempted: true,
      }));
    } finally {
      vi.useRealTimers();
    }
  });

  it('preserves a clean built package and unlocked step when navigating back and forward via editStep', async () => {
    gamePublishActions.open(input);
    gamePublishActions.setLinkToo(input.artifactId, false);
    gamePublishActions.choose(input.artifactId, 'xiaohongshu');
    await settle();
    const firstPkg = gamePublishSessionFor(input.artifactId)?.package;
    expect(firstPkg?.state).toBe('ready');
    // Cannot jump to Step 2 before Step 1 is completed.
    gamePublishActions.editStep(input.artifactId, 1);
    expect(gamePublishSessionFor(input.artifactId)?.stepIndex).toBe(0);
    gamePublishActions.completeStep(input.artifactId);
    expect(gamePublishSessionFor(input.artifactId)).toMatchObject({ stepIndex: 1, maxStepIndex: 1 });
    // Jumping back to Step 1 keeps maxStepIndex = 1 and the built zip, and allows jumping straight back to Step 2.
    gamePublishActions.editStep(input.artifactId, 0);
    expect(gamePublishSessionFor(input.artifactId)).toMatchObject({ stepIndex: 0, maxStepIndex: 1, package: firstPkg });
    gamePublishActions.editStep(input.artifactId, 1);
    expect(gamePublishSessionFor(input.artifactId)).toMatchObject({ stepIndex: 1, maxStepIndex: 1, package: firstPkg });
  });

  it('keeps QQ as a manual port with a developer tool check', async () => {
    gamePublishActions.open(input);
    gamePublishActions.setLinkToo(input.artifactId, false);
    gamePublishActions.choose(input.artifactId, 'qq');
    expect(gamePublishSessionFor(input.artifactId)?.toolCheck?.state).toBe('missing');
    gamePublishActions.confirmDevTool(input.artifactId);
    for (let step = 0; step < gamePublishPlatform('qq')!.steps.length; step++) gamePublishActions.completeStep(input.artifactId);
    await settle();
    expect(gamePublishSessionFor(input.artifactId)).toMatchObject({ view: 'result', package: undefined });
    expect(publish).not.toHaveBeenCalled();
  });

  it('requires a real OpenDesign link before proceeding to BotFather', async () => {
    gamePublishActions.open(input);
    gamePublishActions.setLinkToo(input.artifactId, false);
    gamePublishActions.choose(input.artifactId, 'telegram');
    gamePublishActions.completeStep(input.artifactId);
    expect(gamePublishSessionFor(input.artifactId)).toMatchObject({ stepIndex: 0, stepProblem: 'Publish the OpenDesign link first.', package: undefined });
    await gamePublishActions.publishLink(input.artifactId);
    gamePublishActions.completeStep(input.artifactId);
    expect(gamePublishSessionFor(input.artifactId)).toMatchObject({ stepIndex: 1, linkUrl: 'https://play.opendesign.app/g/abc' });
    expect(publish).toHaveBeenCalledWith('game', input.gameId, expect.objectContaining({ deployMode: 'publish' }));
  });

  it('controls left from another platform or step do nothing', () => {
    gamePublishActions.open(input);
    gamePublishActions.choose(input.artifactId, 'telegram');
    gamePublishActions.completeStep(input.artifactId, { platformId: 'wechat', stepIndex: 0 });
    expect(gamePublishSessionFor(input.artifactId)).toMatchObject({ platformId: 'telegram', view: 'step', stepIndex: 0 });
  });

  it('reopening returns to the step in progress', () => {
    gamePublishActions.open(input);
    gamePublishActions.choose(input.artifactId, 'douyin');
    gamePublishActions.close(input.artifactId);
    gamePublishActions.reopen(input.artifactId);
    expect(gamePublishSessionFor(input.artifactId)).toMatchObject({ open: true, view: 'step', platformId: 'douyin' });
  });

  it('forgets a deleted conversation so the next handoff starts a new one with the game', () => {
    gamePublishActions.open(input);
    gamePublishActions.open({ ...input, chatId: null });
    expect(gamePublishSessionFor(input.artifactId)?.chatId).toBe(input.chatId);
    gamePublishActions.unbindChat(input.chatId!);
    expect(gamePublishSessionFor(input.artifactId)?.chatId).toBeNull();
    gamePublishActions.choose(input.artifactId, 'taptap');
    gamePublishActions.confirmAgentHandoff(input.artifactId);
    expect((handoff.mock.calls.at(-1)![0] as { existingChatId?: string; newChat: boolean })).toMatchObject({ newChat: true });
    expect((handoff.mock.calls.at(-1)![0] as { existingChatId?: string }).existingChatId).toBeUndefined();
  });

  it('completes Douyin in the panel alone after opening the same game without its previous chat', async () => {
    publish.mockRejectedValueOnce(new Error('OpenDesign unavailable'));
    gamePublishActions.open(input);
    gamePublishActions.close(input.artifactId);
    gamePublishActions.open({ ...input, chatId: null });
    gamePublishActions.choose(input.artifactId, 'douyin-minigame');
    expect(gamePublishSessionFor(input.artifactId)).toMatchObject({ open: true, chatId: input.chatId, view: 'step', stepIndex: 0, linkPublishing: true });
    await settle();
    expect(gamePublishSessionFor(input.artifactId)).toMatchObject({ view: 'step', stepIndex: 0, linkError: { message: 'OpenDesign unavailable' } });
    gamePublishActions.completeStep(input.artifactId);
    await settle();
    expect(gamePublishSessionFor(input.artifactId)?.stepIndex).toBe(1);
    gamePublishActions.completeStep(input.artifactId);
    expect(gamePublishSessionFor(input.artifactId)?.stepIndex).toBe(2);
    gamePublishActions.completeStep(input.artifactId);
    expect(gamePublishSessionFor(input.artifactId)).toMatchObject({ view: 'result', published: ['douyin-minigame'] });
    expect(handoff).not.toHaveBeenCalled();
  });

  it('guest choosing a non-Telegram platform skips OpenDesign link publish and builds package cleanly', async () => {
    gamePublishActions.open(input);
    gamePublishActions.choose(input.artifactId, 'xiaohongshu', { signedIn: false });
    await settle();
    expect(publish).not.toHaveBeenCalled();
    expect(handoff).not.toHaveBeenCalled();
    const session = gamePublishSessionFor(input.artifactId)!;
    expect(session.linkToo).toBe(false);
    expect(session.linkError).toBeUndefined();
    expect(session.package).toMatchObject({ state: 'ready', target: 'xiaohongshu' });
  });

  it('guest choosing Telegram does not spam a failing link publish before sign-in', async () => {
    gamePublishActions.open(input);
    gamePublishActions.choose(input.artifactId, 'telegram', { signedIn: false });
    await settle();
    expect(publish).not.toHaveBeenCalled();
    expect(gamePublishSessionFor(input.artifactId)).toMatchObject({ view: 'step', platformId: 'telegram', stepIndex: 0 });
  });

  it('tracks a failed WeChat link publish in panel state and dismissLinkError clears it', async () => {
    publish.mockRejectedValue(new WebPublishApiError('AUTH_REQUIRED', 'Sign in first', 401));
    gamePublishActions.open(input);
    gamePublishActions.choose(input.artifactId, 'wechat');
    await settle();
    await gamePublishActions.publishLink(input.artifactId);
    expect(gamePublishSessionFor(input.artifactId)?.linkError).toEqual({ message: 'Sign in first', authRequired: true });
    gamePublishActions.dismissLinkError(input.artifactId);
    expect(gamePublishSessionFor(input.artifactId)).toMatchObject({ linkToo: false, linkError: undefined });
  });

  it('deferred link persists in session across close/reopen and resolves cleanly for signed-in, guest, and Telegram', async () => {
    gamePublishActions.open(input);
    gamePublishActions.choose(input.artifactId, 'xiaohongshu', { deferLink: true });
    expect(publish).not.toHaveBeenCalled();
    expect(gamePublishSessionFor(input.artifactId)).toMatchObject({ linkToo: true, linkDeferred: true });
    gamePublishActions.close(input.artifactId);
    gamePublishActions.reopen(input.artifactId);
    expect(gamePublishSessionFor(input.artifactId)?.linkDeferred).toBe(true);
    gamePublishActions.resolveDeferredLink(input.artifactId, true);
    await settle();
    expect(publish).toHaveBeenCalledTimes(1);
    expect(gamePublishSessionFor(input.artifactId)).toMatchObject({ linkDeferred: false, linkUrl: 'https://play.opendesign.app/g/abc' });

    // Guest resolution on a non-Telegram platform clears linkToo/linkError and does not publish.
    resetGamePublishStore();
    publish.mockClear();
    gamePublishActions.open(input);
    gamePublishActions.choose(input.artifactId, 'xiaohongshu', { deferLink: true });
    gamePublishActions.close(input.artifactId);
    gamePublishActions.reopen(input.artifactId);
    gamePublishActions.resolveDeferredLink(input.artifactId, false);
    await settle();
    expect(publish).not.toHaveBeenCalled();
    expect(gamePublishSessionFor(input.artifactId)).toMatchObject({ linkDeferred: false, linkToo: false, linkError: undefined });

    // Guest resolution on Telegram keeps linkToo true so LinkStep offers direct sign-in.
    resetGamePublishStore();
    publish.mockClear();
    gamePublishActions.open(input);
    gamePublishActions.choose(input.artifactId, 'telegram', { deferLink: true });
    gamePublishActions.close(input.artifactId);
    gamePublishActions.reopen(input.artifactId);
    gamePublishActions.resolveDeferredLink(input.artifactId, false);
    await settle();
    expect(publish).not.toHaveBeenCalled();
    expect(gamePublishSessionFor(input.artifactId)).toMatchObject({ linkDeferred: false, linkToo: true });
  });

  it('tracks OpenDesign link publishing and WeChat key saves inside panel state', async () => {
    let resolvePublish!: (value: { url: string; updated: boolean; publication: object; deployment: object }) => void;
    publish.mockImplementationOnce(() => new Promise(resolve => { resolvePublish = resolve; }));

    gamePublishActions.open(input);
    gamePublishActions.choose(input.artifactId, 'wechat');

    expect(gamePublishSessionFor(input.artifactId)?.linkPublishing).toBe(true);
    expect(gamePublishSessionFor(input.artifactId)?.linkUrl).toBeUndefined();

    resolvePublish({ url: 'https://play.opendesign.app/g/abc', updated: false, publication: {}, deployment: {} });
    await settle();
    expect(gamePublishSessionFor(input.artifactId)).toMatchObject({ linkPublishing: false, linkUrl: 'https://play.opendesign.app/g/abc' });

    wx.saveKey.mockResolvedValue({ appid: 'wx0123456789abcdef', hasKey: true, savedAt: 'now' });
    wx.state.mockResolvedValue(wechatStatus('ip'));
    await gamePublishActions.saveWechatKey(input.artifactId, ['-----BEGIN', 'RSA PRIVATE KEY-----x-----END', 'RSA PRIVATE KEY-----'].join(' '));
    expect(gamePublishSessionFor(input.artifactId)?.wechat?.status?.current).toBe('ip');
  });

  it('resolves a deferred OpenDesign link cleanly inside panel state', async () => {
    gamePublishActions.open(input);
    gamePublishActions.choose(input.artifactId, 'wechat', { deferLink: true });
    gamePublishActions.resolveDeferredLink(input.artifactId, true);
    await settle();
    expect(gamePublishSessionFor(input.artifactId)).toMatchObject({
      linkDeferred: false,
      linkUrl: 'https://play.opendesign.app/g/abc',
    });
  });

  it('emits schema-valid web_publish_result events for publishLink success, resume, failures, and copyGamePublishLink', async () => {
    gamePublishActions.open(input);
    await gamePublishActions.publishLink(input.artifactId, 'publish', { accountState: 'signed-in' });
    await gamePublishActions.publishLink(input.artifactId, 'resume', { accountState: 'signed-in' });

    publish.mockRejectedValueOnce(new WebPublishApiError('AUTH_REQUIRED', 'Sign in first', 401));
    await gamePublishActions.publishLink(input.artifactId, 'publish');

    publish.mockRejectedValueOnce(new WebPublishApiError('CONFLICT', 'Already busy', 409));
    await gamePublishActions.publishLink(input.artifactId, 'publish', { accountState: 'signed-in' });

    publish.mockRejectedValueOnce(new Error('Network down'));
    await gamePublishActions.publishLink(input.artifactId, 'publish', { accountState: 'signed-in' });

    // Sessions without a shareable link do not invoke the API or emit web_publish_result.
    gamePublishActions.open({ artifactId: 'game:nolink', chatId: 'chat-1', gameId: 'nolink', gameTitle: 'Draft' });
    await gamePublishActions.publishLink('game:nolink');

    const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('Clipboard denied'));
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    await copyGamePublishLink('play.opendesign.app/g/abc', undefined, key => key, 'signed-in');
    await copyGamePublishLink('play.opendesign.app/g/abc', undefined, key => key, 'signed-in');

    const publishEvents = sentEvents.filter(entry => entry.event === 'web_publish_result');
    expect(publishEvents).toHaveLength(7);
    for (const entry of publishEvents) {
      expect(validProperties(studioEvents, 'web_publish_result', entry.properties)).toBe(true);
      expect(entry.properties).not.toHaveProperty('url');
    }
    expect(publishEvents[0]!.properties).toMatchObject({
      publish_target: 'game',
      action: 'publish',
      outcome: 'success',
      copied: false,
      account_state: 'signed_in',
      is_guest: false,
    });
    expect(publishEvents[1]!.properties).toMatchObject({
      publish_target: 'game',
      action: 'resume',
      outcome: 'success',
      copied: false,
      account_state: 'signed_in',
    });
    expect(publishEvents[2]!.properties).toMatchObject({
      publish_target: 'game',
      action: 'publish',
      outcome: 'failure',
      error_kind: 'auth_required',
      account_state: 'signed_out',
      is_guest: true,
    });
    expect(publishEvents[3]!.properties).toMatchObject({
      publish_target: 'game',
      action: 'publish',
      outcome: 'failure',
      error_kind: 'conflict',
      account_state: 'signed_in',
    });
    expect(publishEvents[4]!.properties).toMatchObject({
      publish_target: 'game',
      action: 'publish',
      outcome: 'failure',
      error_kind: 'other',
      account_state: 'signed_in',
    });
    expect(publishEvents[5]!.properties).toMatchObject({
      publish_target: 'game',
      action: 'copy_link',
      outcome: 'success',
      copied: true,
      account_state: 'signed_in',
    });
    expect(publishEvents[6]!.properties).toMatchObject({
      publish_target: 'game',
      action: 'copy_link',
      outcome: 'failure',
      copied: false,
      account_state: 'signed_in',
    });
  });

  it('routes Xiaohongshu Agent help to the Kernel v2 xiaohongshu workflow without browser-script or legacy tool references', () => {
    resetGamePublishStore();
    handoff.mockClear();
    gamePublishActions.open({
      artifactId: 'game:xhs-help',
      chatId: 'chat-xhs',
      gameId: 'xhs-help',
      gameTitle: '星际冲刺',
      orientation: 'portrait',
    });
    gamePublishActions.choose('game:xhs-help', 'xiaohongshu');
    gamePublishActions.askAgentForHelp('game:xhs-help');

    expect(handoff).toHaveBeenCalledTimes(1);
    const payload = handoff.mock.calls[0]![0] as { hiddenInstructions: string; mode: string; existingChatId?: string };
    expect(payload.mode).toBe('game');
    expect(payload.existingChatId).toBe('chat-xhs');
    expect(payload.hiddenInstructions).toContain('opendesign://workflow/game/xiaohongshu');
    expect(payload.hiddenInstructions).toContain('opendesign_catalog(kind="workflows", action="get", id="game/xiaohongshu")');
    expect(payload.hiddenInstructions).toContain('/export?bundle=es2017');
    expect(payload.hiddenInstructions).toContain('不需要权限');
    expect(payload.hiddenInstructions).not.toContain('publish-portal.mjs');
    expect(payload.hiddenInstructions).not.toMatch(/\bopenmotion_[a-z_]+/);
  });

  it('builds CrazyGames Basic Launch quietly on choose() and routes on-demand SDK v3 and help actions via Kernel v2', async () => {
    gamePublishActions.open({ ...input, orientation: 'landscape' });
    gamePublishActions.setLinkToo(input.artifactId, false);
    gamePublishActions.choose(input.artifactId, 'crazygames', { signedIn: false });
    expect(handoff).not.toHaveBeenCalled();
    await settle();

    const session = gamePublishSessionFor(input.artifactId)!;
    expect(session).toMatchObject({
      platformId: 'crazygames',
      view: 'step',
      stepIndex: 0,
      package: { state: 'ready', target: 'crazygames', result: { fileName: 'coin-jar-crazygames.zip' } },
    });
    expect(validProperties(studioEvents, 'ui_click', {
      page_name: 'creative_studio',
      area: 'game_publish',
      element: 'choose_platform',
      studio_id: 'game',
      publish_platform: 'crazygames',
    })).toBe(true);

    gamePublishActions.startCrazyGamesAgent(input.artifactId, { focus: 'sdk' });
    expect(handoff).toHaveBeenCalledTimes(1);
    const sdkPayload = handoff.mock.calls[0]![0] as {
      prompt: string;
      hiddenInstructions: string;
      existingChatId?: string;
      newChat: boolean;
      autoSend: boolean;
      mode: string;
    };
    expect(sdkPayload).toMatchObject({
      existingChatId: input.chatId,
      newChat: false,
      autoSend: true,
      mode: 'game',
      prompt: 'Integrate CrazyGames SDK v3 and prepare “Coin Jar” for CrazyGames',
    });
    expect(sdkPayload.hiddenInstructions).toContain('opendesign://workflow/game/crazygames');
    expect(sdkPayload.hiddenInstructions).toContain('opendesign_catalog(kind="workflows", action="get", id="game/crazygames")');
    expect(sdkPayload.hiddenInstructions).toContain('coin-jar-crazygames.zip');
    expect(sdkPayload.hiddenInstructions).toContain('Ads are not allowed in basic launch');
    expect(sdkPayload.hiddenInstructions).toContain('1920 × 1080');
    expect(sdkPayload.hiddenInstructions).toContain('800 × 1200');
    expect(sdkPayload.hiddenInstructions).toContain('800 × 800');
    expect(sdkPayload.hiddenInstructions).toContain('Game engine = HTML5');
    expect(sdkPayload.hiddenInstructions).not.toContain('publish-portal.mjs');
    expect(sdkPayload.hiddenInstructions).not.toMatch(/\bopenmotion_[a-z_]+/);

    gamePublishActions.completeStep(input.artifactId);
    expect(gamePublishSessionFor(input.artifactId)?.stepIndex).toBe(1);
    gamePublishActions.askAgentForHelp(input.artifactId);
    expect(handoff).toHaveBeenCalledTimes(2);
    const helpPayload = handoff.mock.calls[1]![0] as { hiddenInstructions: string };
    expect(helpPayload.hiddenInstructions).toContain('opendesign://workflow/game/crazygames');
    expect(helpPayload.hiddenInstructions).not.toContain('publish-portal.mjs');

    // From a standalone preview (no chatId), requesting CrazyGames Agent help creates a conversation carrying the game artifact.
    handoff.mockClear();
    const standaloneArtifact = { id: 'game:cg-solo', kind: 'game-project' as const, title: 'Coin Jar', projectId: input.gameId };
    gamePublishActions.open({ ...input, artifactId: 'game:cg-solo', chatId: null, artifact: standaloneArtifact });
    gamePublishActions.choose('game:cg-solo', 'crazygames', { signedIn: false });
    expect(handoff).not.toHaveBeenCalled();
    gamePublishActions.startCrazyGamesAgent('game:cg-solo');
    expect(handoff).toHaveBeenCalledTimes(1);
    expect(handoff.mock.calls[0]![0]).toMatchObject({
      newChat: true,
      autoSend: true,
      title: input.gameTitle,
      initialArtifact: expect.objectContaining({ id: 'game:cg-solo', kind: 'game-project', projectId: input.gameId }),
    });
    expect((handoff.mock.calls[0]![0] as { existingChatId?: string }).existingChatId).toBeUndefined();
    await settle();
  });

  it('passes Kernel v2 crazygames workflow to silent auto-adapt when CrazyGames buildPackage hits blocking checks', async () => {
    let fixed = false;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/play/index.html')) {
        return new Response(
          fixed
            ? '<!DOCTYPE html><html><head><title>Coin Jar</title></head><body><img src="./assets/logo.png"></body></html>'
            : '<!DOCTYPE html><html><head><title>Coin Jar</title></head><body><img src="/assets/logo.png"></body></html>',
          { headers: { 'content-type': 'text/html' } },
        );
      }
      if (url.endsWith('/play/assets/logo.png')) return new Response(new Uint8Array([1, 2, 3]));
      return new Response('missing', { status: 404 });
    }));
    startBgTask.mockImplementationOnce(async () => {
      fixed = true;
      return { ok: true, chat: { id: 'temp-cg-bg-1', state: 'idle' } };
    });

    gamePublishActions.open(input);
    gamePublishActions.setLinkToo(input.artifactId, false);
    gamePublishActions.choose(input.artifactId, 'crazygames', { signedIn: false });
    await settle();

    expect(startBgTask).toHaveBeenCalledTimes(1);
    expect(startBgTask).toHaveBeenCalledWith(expect.objectContaining({
      mode: 'game',
      hiddenInstructions: expect.stringContaining('opendesign_catalog(kind="workflows", action="get", id="game/crazygames")'),
    }));
    expect(gamePublishSessionFor(input.artifactId)?.package?.result?.checks.some(c => c.tone === 'fail')).toBe(false);
  });
});

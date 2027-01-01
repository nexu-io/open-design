// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameCard } from '../../../shared/game-contract';
import { I18nProvider } from '../i18n/I18n';
import { gameApi, resolveGameFrameUrl } from '../motion/game/gameCatalogRuntime';
import { defaultSelection, finishAgentEdit, resetGameSkinsForTest, resolveRemixOutputRevision, startAgentEdit } from '../motion/game/gameSkins';
import { setPrivateSwrIdentity } from '../motion/swrCache';
import { setCachedCloudDisklessMode, setCloudAuthHint } from '../utils/cloudRuntime';
import { GameRemixFrame, GameRemixHost } from './GameRemixHost';

vi.mock('../motion/game/gameCatalogRuntime', async importOriginal => ({
  ...(await importOriginal<typeof import('../motion/game/gameCatalogRuntime')>()),
  resolveGameFrameUrl: vi.fn(async () => 'about:blank'),
}));
vi.mock('../motion/game/gameTracking', () => ({
  reportGameRemixShown: vi.fn(), reportGameRemixClick: vi.fn(), reportGameRemixResult: vi.fn(),
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const card: GameCard = {
  id: 'owned-abc', title: 'My game', description: '', controls: '', source: 'mine', status: 'ready',
  genre: 'casual', style: null, setting: null, multiplayer: false, maxPlayers: 1, cover: null,
  playUrl: '/motion-api/games/owned-abc/play/index.html', plays: 0, likes: 0, dislikes: 0, favorite: false,
  reaction: 0, createdAt: '', updatedAt: '', remixOf: 'custom-template', remixOfPublicationId: 'published-version',
  shelfProjectId: 'shelf-abc', shelfRevision: 'creation',
  remix: {
    skins: [{ id: 'original', name: 'Classic', thumb: 'classic.png' }, { id: 'sea', name: 'Sea', thumb: 'sea.png' }],
    params: [{ id: 'time', label: 'Time', min: 10, max: 120, step: 10, default: 40 }],
    heroAsset: 'pilot',
  },
};
const savedGame = { ...card, shelfRevision: 'saved-1', remixState: { skinId: 'sea', params: { time: 80 }, hero: 'heroes/blue.png', heroAsset: 'pilot' } };
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
function open(revision?: string, metadata: GameCard = card, reloadKey = 0, onNotify?: (message: string, tone?: 'info' | 'error') => void) {
  return act(async () => root.render(<I18nProvider initialLocale="en">
    <GameRemixHost
      artifact={{ kind: 'game-project', projectId: card.id, id: 'game:' + card.id, title: card.title, updatedAt: 0, createdAt: 0,
        url: card.playUrl + (revision ? '?revision=' + revision : '') }}
      gameMeta={metadata} isTrial={false} previewing canRemix={false} reloadKey={reloadKey} onNotify={onNotify}
    ><div data-testid="ordinary-preview" /></GameRemixHost>
  </I18nProvider>));
}

describe('editing an owned Shelf Remix', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    setCachedCloudDisklessMode(true);
    setPrivateSwrIdentity({ userId: 'player', workspaceId: 'workspace' });
    setCloudAuthHint('authenticated');
    resetGameSkinsForTest();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
    setCloudAuthHint(null);
    setPrivateSwrIdentity(null);
    setCachedCloudDisklessMode(null);
  });

  it.each([false, true])('matches the remix sandbox to the resolved preview origin (isolated=%s)', async isolated => {
    const template = { ...card.remix!, id: 'custom-template', templatePublicationId: 'fixture-publication' };
    const meta = document.createElement('meta');
    meta.name = 'openmotion-preview-origin';
    meta.content = 'https://preview.example.test';
    const settings = window.happyDOM.settings;
    const previous = settings.enableIframePageLoading;
    settings.enableIframePageLoading = false;
    if (isolated) document.head.append(meta);
    try {
      const origin = isolated ? meta.content : window.location.origin;
      const url = new URL(card.playUrl.replace(card.id, template.id), origin);
      vi.mocked(resolveGameFrameUrl).mockResolvedValueOnce(url.href);
      await act(async () => root.render(<I18nProvider initialLocale="en">
        <GameRemixFrame gameId={template.id} title="Preview" template={template}
          selection={defaultSelection(template)} revision="fixture" reloadKey={0} />
      </I18nProvider>));
      const frame = container.querySelector<HTMLIFrameElement>('[data-testid="game-skin-frame"]')!;
      expect(new URL(frame.src).origin).toBe(origin);
      expect(frame.sandbox.contains('allow-scripts')).toBe(true);
      expect(frame.sandbox.contains('allow-same-origin')).toBe(isolated);
    } finally {
      meta.remove();
      settings.enableIframePageLoading = previous;
    }
  });

  it('retries a pending public remix template grant after an account transition', async () => {
    const template = { ...card.remix!, id: 'custom-template', templatePublicationId: 'fixture-publication' };
    let retireFirst!: (reason: unknown) => void;
    const resolve = vi.mocked(resolveGameFrameUrl);
    resolve.mockClear();
    resolve.mockImplementationOnce(() => new Promise((_resolve, reject) => { retireFirst = reject; }));
    resolve.mockResolvedValueOnce('about:blank');
    await act(async () => root.render(<I18nProvider initialLocale="en">
      <GameRemixFrame gameId={template.id} title="Public template" template={template}
        selection={defaultSelection(template)} revision="fixture" reloadKey={0} />
    </I18nProvider>));
    expect(resolve).toHaveBeenCalledTimes(1);
    await act(async () => {
      setPrivateSwrIdentity({ userId: 'next-player', workspaceId: 'workspace' });
      retireFirst(new DOMException('Account changed', 'AbortError'));
    });
    expect(resolve).toHaveBeenCalledTimes(2);
    const frame = container.querySelector('[data-testid="game-skin-frame"]');
    expect(frame).toBeTruthy();
    expect(container.textContent).not.toContain('Could not load this theme.');
    await act(async () => window.dispatchEvent(new Event('motion:account-changed')));
    expect(container.querySelector('[data-testid="game-skin-frame"]')).toBe(frame);
    expect(resolve).toHaveBeenCalledTimes(2);
  });

  it('keeps the hero picker mounted across a same-workspace account refresh', async () => {
    const read = vi.spyOn(gameApi, 'remixState').mockResolvedValue(savedGame);
    await open();
    const picker = () => container.querySelector('[data-testid="remix-hero-upload"]');
    const original = picker();
    expect(original).toBeTruthy();
    await act(async () => window.dispatchEvent(new Event('motion:account-changed')));
    expect(read).toHaveBeenCalledTimes(2);
    expect(picker()).toBe(original);
  });

  it('reopens the current settings and saves edits to the exact project and loaded revision', async () => {
    const read = vi.spyOn(gameApi, 'remixState').mockResolvedValue(savedGame);
    const write = vi.spyOn(gameApi, 'saveRemixState').mockResolvedValue({ ...savedGame, shelfRevision: 'saved-2' });
    await open();
    expect(read).toHaveBeenCalledWith(card.id);
    expect(container.querySelector('[data-skin="sea"][role="radio"]')?.getAttribute('aria-checked')).toBe('true');
    expect(container.querySelector('[data-param="time"] output')?.textContent).toBe('80');
    expect(container.querySelector('[aria-label="Your picture"]')?.getAttribute('aria-checked')).toBe('true');
    expect(resolveGameFrameUrl).toHaveBeenCalledWith(card.id, expect.stringContaining('omRemixHost=1'), expect.objectContaining({
      kind: 'project', revision: 'saved-1', templatePublicationId: undefined,
    }));

    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-skin="original"][role="radio"]')!.click();
    });
    expect(write).toHaveBeenCalledWith(card.id, expect.objectContaining({ skinId: 'original', params: { time: 80 }, hero: 'heroes/blue.png' }), 'saved-1');
    await expect(resolveRemixOutputRevision(card.id, 'saved-1')).resolves.toBe('saved-2');
    await expect(resolveRemixOutputRevision(card.id, 'older-delivery')).resolves.toBe('older-delivery');
    await open('older-delivery');
    expect(container.querySelector('[data-testid="game-remix-panel"]')).toBeNull();
  });

  it('blocks output after a conflict and restores the new authoritative settings on reload', async () => {
    const changedElsewhere = { ...savedGame, shelfRevision: 'external', remixState: { ...savedGame.remixState, params: { time: 60 } } };
    vi.spyOn(gameApi, 'remixState').mockResolvedValueOnce(savedGame).mockResolvedValueOnce(changedElsewhere);
    vi.spyOn(gameApi, 'saveRemixState').mockRejectedValue(new Error('The game changed. Reopen Remix before saving.'));
    const notify = vi.fn();
    await open(undefined, card, 0, notify);
    await act(async () => container.querySelector<HTMLButtonElement>('[data-skin="original"][role="radio"]')!.click());
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('game changed'), 'error');
    await expect(resolveRemixOutputRevision(card.id)).rejects.toThrow('game changed');
    await open(undefined, card, 1, notify);
    expect(container.querySelector('[data-skin="sea"][role="radio"]')?.getAttribute('aria-checked')).toBe('true');
    expect(container.querySelector('[data-param="time"] output')?.textContent).toBe('60');
    await expect(resolveRemixOutputRevision(card.id)).resolves.toBeUndefined();
  });

  it('keeps an optimistic local edit when the viewer renders its cached metadata again', async () => {
    setCachedCloudDisklessMode(false);
    const local: GameCard = { ...savedGame, shelfProjectId: undefined, shelfRevision: undefined, updatedAt: 'before' };
    const write = vi.spyOn(gameApi, 'saveRemixState').mockResolvedValue({ ...local, updatedAt: 'after' });
    await open(undefined, local);
    const skin = () => container.querySelector<HTMLButtonElement>('[data-skin="original"][role="radio"]');
    await act(async () => skin()!.click());
    expect(write).toHaveBeenCalledTimes(1);
    await open(undefined, { ...local });
    expect(skin()?.getAttribute('aria-checked')).toBe('true');
  });

  it('drops a previous workspace response when the account changes while opening the editor', async () => {
    let finish!: (game: GameCard) => void;
    vi.spyOn(gameApi, 'remixState').mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
      .mockRejectedValue(new Error('Game not found'));
    await open();
    await act(async () => {
      setPrivateSwrIdentity({ userId: 'another-player', workspaceId: 'another-workspace' });
      window.dispatchEvent(new Event('motion:account-changed'));
      finish(savedGame);
    });
    expect(container.querySelector('[data-testid="game-remix-panel"]')).toBeNull();
    expect(container.querySelector('[data-testid="ordinary-preview"]')).not.toBeNull();
  });

  it('shows the drawing the Agent saved once its turn is over', async () => {
    const drawn = { ...savedGame, shelfRevision: 'drawn', remixState: { ...savedGame.remixState, skinId: 'ai-night' } };
    const read = vi.spyOn(gameApi, 'remixState').mockResolvedValueOnce(savedGame).mockResolvedValue(drawn);
    await open();
    const panel = () => container.querySelector('[data-testid="game-remix-panel"]');
    expect(panel()).not.toBeNull();
    await act(async () => startAgentEdit(card.id, { prompt: 'Draw a new theme for this game with AI: night', kind: 'draw' }));
    expect(panel()).toBeNull();
    await act(async () => finishAgentEdit(card.id));
    expect(read).toHaveBeenCalledTimes(2);
    expect(panel()).not.toBeNull();
    expect(resolveGameFrameUrl).toHaveBeenLastCalledWith(card.id, expect.any(String), expect.objectContaining({ revision: 'drawn' }));
  });

  it('keeps a deliberately selected older delivery in its ordinary preview', async () => {
    vi.spyOn(gameApi, 'remixState').mockResolvedValue(savedGame);
    const write = vi.spyOn(gameApi, 'saveRemixState');
    await open('historical-delivery');
    expect(container.querySelector('[data-testid="ordinary-preview"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="game-remix-panel"]')).toBeNull();
    expect(write).not.toHaveBeenCalled();
  });
});

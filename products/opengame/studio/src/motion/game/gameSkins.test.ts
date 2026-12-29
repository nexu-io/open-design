// @vitest-environment happy-dom
import type { GameCard } from '../../../../shared/game-contract';
import { writeStorage } from '../../gameHostBoundary/storage';
import { gameApi } from './gameCatalog';
import * as cloudRuntime from '../../utils/cloudRuntime';
import * as swrCache from '../swrCache';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildRemixCustomization, hydrateGameCopyFromServer, persistAgentHero, persistGameCopy, remixSaveAttempt, resolveRemixOutputRevision,
  aiThemesFor, allParams, baseSkinId, changedParams, defaultSelection, gamePlayFileUrl, getRemixState, heroPreviewUrl, isOriginalSelection, lookFor, playQuery, readRemixSpec,
  finishAgentEdit, recordGameCopy, resetGameSkinsForTest, saveAiTheme, setAiThemeThumb, setPendingMakeMine, setSkinSelection, startAgentEdit, updateGameCopy, type AiTheme,
} from './gameSkins';
import { remixTemplateFor } from './gameSkinTemplates';

const card = {
  id: 'demo', orientation: 'landscape' as const,
  remix: {
    skins: [
      { id: 'original', name: 'Classic', thumb: 'assets/a.png' },
      { id: 'sea', name: 'Sea', thumb: 'skins/sea/assets/a.png', hero: 'skins/sea/assets/car.png', heroes: [{ id: 'h1', name: 'Boat', src: 'heroes/h1.png' }, { id: 'h9', name: 'Escapes', src: '/etc/passwd' }] },
      { id: 'bad', name: 'Escapes', thumb: '../secret.png' },
    ],
    params: [
      { id: 'time', label: 'Time', unit: 's', min: 20, max: 180, step: 5, default: 60 },
      { id: 'gold', label: 'Value', unit: '×', min: 0.5, max: 5, step: 0.1, default: 1 },
      { id: 'broken', label: 'Broken', min: 5, max: 1, step: 1, default: 1 },
    ],
    heroAsset: 'car',
    heroAi: { enabled: true },
  },
};

describe('game remix spec', () => {
  beforeEach(() => { sessionStorage.clear(); localStorage.clear(); resetGameSkinsForTest(); });

  it('keeps well-formed looks and numbers and drops the rest', () => {
    const template = readRemixSpec(card)!;
    expect(template.skins.map(skin => skin.id)).toEqual(['original', 'sea']);
    expect(template.params.map(param => param.id)).toEqual(['time', 'gold']);
    expect(template.heroAsset).toBe('car');
    expect(template.skins[1].heroes).toEqual([{ id: 'h1', name: 'Boat', src: 'heroes/h1.png' }]);
    expect(template.heroAi).toEqual({ enabled: true });
    expect(heroPreviewUrl('copy-1', 'heroes/h1.png')).toBe('/motion-api/games/copy-1/play/heroes/h1.png');
    expect(heroPreviewUrl('copy-1', 'data:image/png;base64,AA')).toBe('data:image/png;base64,AA');
    expect(readRemixSpec({ id: 'plain', orientation: 'portrait' })).toBeNull();
    expect(readRemixSpec({ id: 'empty', orientation: 'portrait', remix: { skins: [card.remix.skins[0]], params: [] } })).toBeNull();
  });

  it('ignores broken JSON and invalid records when restoring a game session', () => {
    cloudRuntime.setCachedCloudDisklessMode(true);
    cloudRuntime.setCloudAuthHint('guest');
    try {
      writeStorage('local', 'og.remix-flow.copies.v2:cloud:guest', '{');
      writeStorage('local', 'og.remix-flow.ai-themes.v1:cloud:guest', '{"bad":null}');
      writeStorage('session', 'og.remix-flow.session.v3:cloud:guest', '{"selections":null,"agentEdits":[],"heroLibrary":{"bad":null}}');
      expect(getRemixState()).toMatchObject({ copies: {}, aiThemes: {}, selections: {}, agentEdits: {}, heroLibrary: {} });
    } finally {
      cloudRuntime.setCachedCloudDisklessMode(null);
      cloudRuntime.setCloudAuthHint(null);
      getRemixState();
    }
  });

  it('restores valid remix entries alongside incomplete selections, copies, themes, edits and heroes', () => {
    const selection = { skinId: 'sea', params: { time: 30 } };
    const copy = { ...selection, templateId: 'demo', createdAt: 1 };
    const theme = { id: 'ai-1', templateId: 'demo', name: 'Sky', prompt: 'Blue', assets: { car: 'blue.png' }, createdAt: 2 };
    const edit = { prompt: 'Swap', kind: 'swap', startedAt: 3 };
    const hero = { id: 'car', src: 'blue.png', kind: 'upload' };
    cloudRuntime.setCachedCloudDisklessMode(true);
    cloudRuntime.setCloudAuthHint('guest');
    try {
      writeStorage('session', 'og.remix-flow.session.v3:cloud:guest', JSON.stringify({
        selections: { demo: selection, empty: {}, bad: { ...selection, params: { time: '30' } } },
        agentEdits: { demo: edit, missing: {}, bad: { ...edit, startedAt: '3' } },
        heroLibrary: { demo: [null, {}, hero, { ...hero, kind: 'bad' }], bad: 42 },
        pendingMakeMine: {}, pendingFirstPrompt: [],
      }));
      writeStorage('local', 'og.remix-flow.copies.v2:cloud:guest', JSON.stringify({
        demo: copy, missing: { ...copy, createdAt: undefined }, bad: { ...copy, images: { car: 1 } },
      }));
      writeStorage('local', 'og.remix-flow.ai-themes.v1:cloud:guest', JSON.stringify({
        'ai-1': theme, missing: { templateId: 'demo' }, bad: { ...theme, assets: { car: {} } },
      }));
      const restored = getRemixState();
      expect(restored.selections).toEqual({ demo: selection });
      expect(restored.agentEdits).toEqual({ demo: edit });
      expect(restored.heroLibrary).toEqual({ demo: [hero] });
      expect(restored.copies).toEqual({ demo: copy });
      expect(restored.aiThemes).toEqual({ 'ai-1': theme });
      expect(restored.pendingMakeMine).toBeNull();
      expect(restored.pendingFirstPrompt).toBeNull();
    } finally {
      cloudRuntime.setCachedCloudDisklessMode(null);
      cloudRuntime.setCloudAuthHint(null);
      getRemixState();
    }
  });

  it('rejects writes from a tab whose persisted account scope was already cleared', () => {
    cloudRuntime.setCachedCloudDisklessMode(true);
    cloudRuntime.setCloudAuthHint('authenticated');
    swrCache.setPrivateSwrIdentity({ userId: 'user-a', workspaceId: 'ws-a' });
    try {
      getRemixState();
      localStorage.removeItem('om:swr:v1:private-scope');
      recordGameCopy('old-copy', { templateId: 'demo', skinId: 'original', params: {} });
      expect(localStorage.getItem('og.remix-flow.copies.v2:cloud:user-a:ws-a')).toBeNull();
    } finally {
      swrCache.setPrivateSwrIdentity(null);
      cloudRuntime.setCachedCloudDisklessMode(null);
      cloudRuntime.setCloudAuthHint(null);
      getRemixState();
      resetGameSkinsForTest();
    }
  });

  it('turns the pick into the query the game reads and the numbers it is sent live', () => {
    const template = readRemixSpec(card)!;
    const selection = { skinId: 'sea', params: { time: 120, gold: 1, unknown: 9 } };
    expect(changedParams(template, selection)).toEqual({ time: 120 });
    expect(allParams(template, selection)).toEqual({ time: 120, gold: 1 });
    expect(playQuery(template, selection)).toBe('skin=sea&time=120');
    expect(playQuery(template, defaultSelection(template))).toBe('');
    expect(playQuery(template, { skinId: 'missing', params: { time: 999 } })).toBe('time=180');
    expect(isOriginalSelection(template, defaultSelection(template))).toBe(true);
    expect(isOriginalSelection(template, { ...defaultSelection(template), hero: 'data:image/png;base64,AA' })).toBe(false);
    expect(gamePlayFileUrl('copy 1', 'skins/sea/assets/a.png')).toBe('/motion-api/games/copy%201/play/skins/sea/assets/a.png');
  });

  it('reads the looks the gold miner template declares in its card', () => {
    const template = remixTemplateFor('gold-miner')!;
    expect(template.skins.map(skin => skin.id)).toEqual(['original', 'sea', 'space', 'candy']);
    expect(template.params.map(param => param.id)).toEqual(['time', 'hook', 'swing', 'gold', 'goal', 'bombs']);
    expect(template.heroAsset).toBe('car');
    expect(template.skins.every(skin => skin.heroes?.length === 2 && skin.hero)).toBe(true);
    // A theme's thumbnail is a picture of a round in that theme: its scene with its own hero.
    expect(template.skins.every(skin => skin.thumb === `themes/${skin.id}.webp`)).toBe(true);
    expect(template.heroAi?.enabled).toBe(true);
    expect(remixTemplateFor('haunted-dorm-clash')).toBeNull();
  });

  it('remembers the pick per template and what each copy was made with', () => {
    setSkinSelection('demo', { skinId: 'sea', params: {} });
    recordGameCopy('copy-1', { templateId: 'demo', skinId: 'sea', params: {}, hero: 'data:image/png;base64,AA' });
    updateGameCopy('copy-1', { skinId: 'original', params: { time: 90 } });
    expect(getRemixState().selections.demo.skinId).toBe('sea');
    expect(getRemixState().copies['copy-1']).toMatchObject({ templateId: 'demo', skinId: 'original', params: { time: 90 } });
    expect(getRemixState().copies['copy-1'].hero).toBeUndefined();
    expect(JSON.parse(localStorage.getItem('og.remix-flow.copies.v2')!)['copy-1'].skinId).toBe('original');
  });

  it('reads the parts a drawn theme replaces and drops malformed ones', () => {
    const template = readRemixSpec({ ...card, remix: { ...card.remix, themeAi: { enabled: true, parts: [
      { asset: 'bg', role: 'scene', width: 1136, height: 640, clearTop: 0.11 },
      { asset: '../x', role: 'sky' },
      { asset: 'car', role: 'boss' as never },
      { asset: 'car', role: 'hero', clearTop: 0.9 },
    ] } } })!;
    expect(template.themeAi).toEqual({ enabled: true, parts: [{ asset: 'bg', role: 'scene', width: 1136, height: 640, clearTop: 0.11 }, { asset: 'car', role: 'hero' }] });
    expect(readRemixSpec(card)!.themeAi).toBeUndefined();
    expect(remixTemplateFor('gold-miner')!.themeAi?.parts.map(part => part.asset)).toEqual(['bg', 'sky', 'car']);
  });

  it('reads every picture of a drawn theme from the card, and the hero part follows heroAi unless it says otherwise', () => {
    const template = readRemixSpec({ ...card, remix: { ...card.remix, heroAi: { enabled: true, view: 'top-down', subject: 'vehicle' }, themeAi: { enabled: true, parts: [
      { asset: 'village', role: 'scene', file: 'assets/village.webp', width: 800, height: 450, describe: '  A moonlit village skyline  ' },
      { asset: 'roof', role: 'prop', file: '../x.webp', width: 360, height: 331, transparent: true, view: 'sideways' as never },
      { asset: 'car', role: 'hero', file: 'assets/car.webp' },
      { asset: 'fox', role: 'hero', view: 'side', subject: 'character' },
    ] } } })!;
    expect(template.themeAi!.parts).toEqual([
      { asset: 'village', role: 'scene', file: 'assets/village.webp', width: 800, height: 450, describe: 'A moonlit village skyline' },
      { asset: 'roof', role: 'prop', width: 360, height: 331, transparent: true },
      { asset: 'car', role: 'hero', file: 'assets/car.webp', view: 'top-down', subject: 'vehicle' },
      { asset: 'fox', role: 'hero', view: 'side', subject: 'character' },
    ]);
  });

  it('offers the remix panel to a template that only declares an AI theme', () => {
    const template = readRemixSpec({ id: 'only-theme', orientation: 'landscape', remix: { skins: [], params: [], themeAi: { enabled: true, parts: [{ asset: 'bg', role: 'scene' }] } } });
    expect(template?.themeAi?.parts).toHaveLength(1);
  });

  it('plays a drawn theme on the original files and shows it like any other look', () => {
    const template = readRemixSpec({ ...card, remix: { ...card.remix, themeAi: { enabled: true, parts: [{ asset: 'car', role: 'hero' }] } } })!;
    const theme: AiTheme = { id: 'ai-1', templateId: 'demo', name: 'Night market', prompt: 'Cyberpunk night market', assets: { bg: 'data:image/webp;base64,BG', car: 'data:image/png;base64,CAR' }, thumb: 'data:image/webp;base64,T', thumbFrom: 'pictures', createdAt: 1 };
    saveAiTheme(theme);
    expect(baseSkinId(template, 'ai-1')).toBe('original');
    expect(baseSkinId(template, 'sea')).toBe('sea');
    expect(baseSkinId(template, 'gone')).toBe('original');
    expect(lookFor(template, 'ai-1')).toMatchObject({ id: 'ai-1', name: 'Night market', thumbUrl: 'data:image/webp;base64,T', hero: 'data:image/png;base64,CAR' });
    expect(lookFor(template, 'sea')).toMatchObject({ id: 'sea', thumbUrl: '/motion-api/games/demo/play/skins/sea/assets/a.png', hero: 'skins/sea/assets/car.png' });
    // Another template's theme, or one that is gone, plays the original.
    expect(lookFor({ ...template, id: 'other' }, 'ai-1').id).toBe('original');
    expect(playQuery(template, { skinId: 'ai-1', params: {} })).toBe('');
    expect(isOriginalSelection(template, { skinId: 'ai-1', params: {} })).toBe(false);
    // A frame from the game replaces the stand-in thumbnail once, and survives a reload.
    setAiThemeThumb('ai-1', 'data:image/webp;base64,SHOT');
    setAiThemeThumb('ai-1', 'data:image/webp;base64,LATER');
    const stored = JSON.parse(localStorage.getItem('og.remix-flow.ai-themes.v1')!);
    expect(stored['ai-1']).toMatchObject({ thumb: 'data:image/webp;base64,SHOT', thumbFrom: 'game' });
  });

  it('keeps an Agent-redrawn hero in a copy made with a drawn theme until another theme is picked', () => {
    saveAiTheme({ id: 'ai-1', templateId: 'demo', name: 'N', prompt: 'N', assets: { car: 'data:,' }, createdAt: 1 });
    recordGameCopy('copy-1', { templateId: 'demo', skinId: 'ai-1', params: {} });
    startAgentEdit('copy-1', { prompt: 'swap', kind: 'swap' });
    finishAgentEdit('copy-1');
    expect(getRemixState().copies['copy-1'].agentHero).toBe(true);
    updateGameCopy('copy-1', { skinId: 'ai-1', params: { time: 90 } });
    expect(getRemixState().copies['copy-1'].agentHero).toBe(true);
    updateGameCopy('copy-1', { skinId: 'sea', params: {} });
    expect(getRemixState().copies['copy-1'].agentHero).toBeUndefined();
  });

  it('never drops a theme another tab stored meanwhile', () => {
    saveAiTheme({ id: 'ai-1', templateId: 'demo', name: 'N', prompt: 'N', assets: { bg: 'data:,' }, createdAt: 1 });
    const stored = JSON.parse(localStorage.getItem('og.remix-flow.ai-themes.v1')!);
    stored['ai-other'] = { id: 'ai-other', templateId: 'demo', name: 'O', prompt: 'O', assets: { bg: 'data:,' }, createdAt: 2 };
    localStorage.setItem('og.remix-flow.ai-themes.v1', JSON.stringify(stored));
    saveAiTheme({ id: 'ai-2', templateId: 'demo', name: 'M', prompt: 'M', assets: { bg: 'data:,' }, createdAt: 3 });
    expect(Object.keys(JSON.parse(localStorage.getItem('og.remix-flow.ai-themes.v1')!)).sort()).toEqual(['ai-1', 'ai-2', 'ai-other']);
  });

  it('follows another tab: a theme it evicted leaves this tab too', () => {
    saveAiTheme({ id: 'ai-1', templateId: 'demo', name: 'N', prompt: 'N', assets: { bg: 'data:,' }, createdAt: 1 });
    saveAiTheme({ id: 'ai-2', templateId: 'demo', name: 'M', prompt: 'M', assets: { bg: 'data:,' }, createdAt: 2 });
    const stored = JSON.parse(localStorage.getItem('og.remix-flow.ai-themes.v1')!);
    delete stored['ai-1'];
    localStorage.setItem('og.remix-flow.ai-themes.v1', JSON.stringify(stored));
    window.dispatchEvent(new StorageEvent('storage', { key: 'og.remix-flow.ai-themes.v1' }));
    expect(Object.keys(getRemixState().aiThemes)).toEqual(['ai-2']);
  });

  it('says when the browser could not keep a drawn theme', () => {
    expect(saveAiTheme({ id: 'ai-1', templateId: 'demo', name: 'N', prompt: 'N', assets: { bg: 'data:,' }, createdAt: 1 })).toBe(true);
    const setItem = localStorage.setItem.bind(localStorage);
    const spy = vi.spyOn(localStorage, 'setItem').mockImplementation((key: string, value: string) => {
      if (key === 'og.remix-flow.ai-themes.v1' && value.includes('ai-2')) throw new DOMException('full', 'QuotaExceededError');
      setItem(key, value);
    });
    try {
      expect(saveAiTheme({ id: 'ai-2', templateId: 'demo', name: 'M', prompt: 'M', assets: { bg: 'data:,' }, createdAt: 2 })).toBe(false);
    } finally { spy.mockRestore(); }
    expect(getRemixState().aiThemes['ai-2']).toBeTruthy();
    // A theme left out of storage for room leaves the list too, so it cannot be picked and lost on reload.
    expect(getRemixState().aiThemes['ai-1']).toBeUndefined();
  });

  it('drops a theme from the list when saving a thumbnail pushes it out of storage', () => {
    saveAiTheme({ id: 'ai-1', templateId: 'demo', name: 'N', prompt: 'N', assets: { bg: 'data:,' }, createdAt: 1 });
    saveAiTheme({ id: 'ai-2', templateId: 'demo', name: 'M', prompt: 'M', assets: { bg: 'data:,' }, createdAt: 2 });
    const setItem = localStorage.setItem.bind(localStorage);
    const spy = vi.spyOn(localStorage, 'setItem').mockImplementation((key: string, value: string) => {
      if (key === 'og.remix-flow.ai-themes.v1' && value.includes('ai-1') && value.includes('SHOT')) throw new DOMException('full', 'QuotaExceededError');
      setItem(key, value);
    });
    try { setAiThemeThumb('ai-2', 'data:image/webp;base64,SHOT'); } finally { spy.mockRestore(); }
    expect(getRemixState().aiThemes['ai-1']).toBeUndefined();
    expect(getRemixState().aiThemes['ai-2'].thumbFrom).toBe('game');
  });

  it('keeps the newest drawn themes per template, and always the ones a copy or the current pick uses', () => {
    const make = (n: number): AiTheme => ({ id: `ai-${n}`, templateId: 'demo', name: `T${n}`, prompt: `T${n}`, assets: { bg: 'data:,' }, createdAt: n });
    saveAiTheme(make(1));
    recordGameCopy('copy-1', { templateId: 'demo', skinId: 'ai-1', params: {} });
    for (let n = 2; n <= 9; n++) saveAiTheme(make(n));
    const ids = aiThemesFor('demo').map(theme => theme.id);
    expect(ids).toContain('ai-1');
    expect(ids.slice(0, 6)).toEqual(['ai-9', 'ai-8', 'ai-7', 'ai-6', 'ai-5', 'ai-4']);
    expect(ids).toHaveLength(7);
  });
});

describe('making a trial mine after signing in', () => {
  beforeEach(() => { sessionStorage.clear(); localStorage.clear(); resetGameSkinsForTest(); });

  it('keeps the drawing request asked from the trial with the pick across sign-in', () => {
    vi.spyOn(cloudRuntime, 'getCachedCloudDisklessMode').mockReturnValue(true);
    const auth = vi.spyOn(cloudRuntime, 'getCloudAuthHint').mockReturnValue('guest');
    vi.spyOn(swrCache, 'getPrivateSwrIdentity').mockReturnValue(null);
    getRemixState();
    setSkinSelection('demo', { skinId: 'sea', params: {} });
    setPendingMakeMine('demo', 'Draw a new hero for this game with AI: a cat');
    auth.mockReturnValue('authenticated');
    vi.spyOn(swrCache, 'getPrivateSwrIdentity').mockReturnValue('player-workspace');
    expect(getRemixState()).toMatchObject({
      pendingMakeMine: 'demo', pendingFirstPrompt: 'Draw a new hero for this game with AI: a cat', selections: { demo: { skinId: 'sea' } },
    });
    setPendingMakeMine(null);
    expect(getRemixState().pendingFirstPrompt).toBeNull();
    vi.restoreAllMocks();
  });

  it('does not carry an earlier drawing request to a later plain make-it-mine on another template', () => {
    vi.spyOn(cloudRuntime, 'getCachedCloudDisklessMode').mockReturnValue(true);
    const auth = vi.spyOn(cloudRuntime, 'getCloudAuthHint').mockReturnValue('guest');
    const identity = vi.spyOn(swrCache, 'getPrivateSwrIdentity').mockReturnValue(null);
    getRemixState();
    setSkinSelection('demo', { skinId: 'sea', params: {} });
    setPendingMakeMine('demo', 'Draw a new theme for this game with AI: night');
    auth.mockReturnValue('authenticated');
    identity.mockReturnValue('player-workspace');
    expect(getRemixState().pendingFirstPrompt).toBe('Draw a new theme for this game with AI: night');
    // The player leaves before that copy is made, then asks for a plain copy of another template.
    auth.mockReturnValue('guest');
    identity.mockReturnValue(null);
    getRemixState();
    setSkinSelection('other', { skinId: 'original', params: {} });
    setPendingMakeMine('other');
    auth.mockReturnValue('authenticated');
    identity.mockReturnValue('player-workspace');
    expect(getRemixState()).toMatchObject({ pendingMakeMine: 'other', pendingFirstPrompt: null });
    vi.restoreAllMocks();
  });
});

describe('persisted copy edits', () => {
  const game = {
    ...card, id: 'my-copy', remixOf: 'demo', source: 'mine', shelfProjectId: 'project', shelfRevision: 'r1',
    remixState: { skinId: 'sea', params: {}, assets: { sky: { src: 'remix-assets/sky.png', fit: 'cover' } } },
  } as GameCard;
  beforeEach(() => { sessionStorage.clear(); localStorage.clear(); resetGameSkinsForTest(); });

  it('carries independent image slots across numeric edits and isolates copy-local AI artwork', () => {
    const template = readRemixSpec(card)!;
    hydrateGameCopyFromServer(game);
    expect(buildRemixCustomization(template, { skinId: 'sea', params: { time: 90 } }, { copyId: game.id }))
      .toEqual({ skinId: 'sea', params: { time: 90 }, images: { sky: 'remix-assets/sky.png' } });
    expect(lookFor(template, 'sea', undefined, game.id).images).toEqual({ sky: 'remix-assets/sky.png' });
    const themeGame = { ...game, shelfRevision: 'r2', remixState: { ...game.remixState!, skinId: 'ai-blue' } };
    hydrateGameCopyFromServer(themeGame);
    const saved = getRemixState().copies[game.id];
    expect(buildRemixCustomization(template, saved, { copyId: game.id })).toEqual({
      skinId: 'original', themeId: 'ai-blue', images: { sky: 'remix-assets/sky.png' },
    });
    expect(aiThemesFor('demo', undefined, game.id)).toHaveLength(1);
    expect(aiThemesFor('demo', undefined, 'another')).toHaveLength(0);
    expect(localStorage.getItem('og.remix-flow.ai-themes.v1')).not.toContain('remix-assets');
    updateGameCopy(game.id, { skinId: 'sea', params: {} });
    expect(aiThemesFor('demo', undefined, game.id)).toHaveLength(0);
  });

  it('rejects queued edits when the active workspace changes before the queue starts', async () => {
    vi.spyOn(cloudRuntime, 'getCachedCloudDisklessMode').mockReturnValue(true);
    vi.spyOn(cloudRuntime, 'getCloudAuthHint').mockReturnValue('authenticated');
    const scope = vi.spyOn(swrCache, 'getPrivateSwrIdentity').mockReturnValue('first-workspace');
    const write = vi.spyOn(gameApi, 'saveRemixState');
    const read = vi.spyOn(gameApi, 'remixState');
    try {
      const edit = persistGameCopy(game, { params: { time: 50 } });
      const hero = persistAgentHero(game.id);
      scope.mockReturnValue('second-workspace');
      await expect(edit).rejects.toThrow('workspace changed');
      await expect(hero).rejects.toThrow('workspace changed');
      expect(write).not.toHaveBeenCalled();
      expect(read).not.toHaveBeenCalled();
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('waits for the latest queued edit, pins its saved revision, and preserves an unrelated delivery', async () => {
    let release!: () => void;
    let markStarted!: () => void;
    const started = new Promise<void>(resolve => { markStarted = resolve; });
    const gate = new Promise<void>(resolve => { release = resolve; });
    const write = vi.spyOn(gameApi, 'saveRemixState')
      .mockImplementationOnce(async () => { markStarted(); await gate; return { ...game, shelfRevision: 'r2' }; })
      .mockResolvedValueOnce({ ...game, shelfRevision: 'r3' });
    try {
      const first = persistGameCopy(game, { params: { time: 50 } });
      await started;
      const output = resolveRemixOutputRevision(game.id);
      const old = resolveRemixOutputRevision(game.id, 'delivery');
      const middle = persistGameCopy(game, { params: { time: 75 } });
      const last = persistGameCopy(game, { params: { time: 80 } });
      release();
      expect(await output).toBe('r3');
      expect(await old).toBe('delivery');
      await Promise.all([first, middle, last]);
      expect(write.mock.calls).toEqual([
        [game.id, { params: { time: 50 } }, 'r1'],
        [game.id, { params: { time: 80 } }, 'r2'],
      ]);
      expect(await resolveRemixOutputRevision(game.id)).toBeUndefined();
      expect(await resolveRemixOutputRevision(game.id, 'r1')).toBe('r3');
      hydrateGameCopyFromServer({ ...game, shelfRevision: 'unrelated' }, { openedAfter: remixSaveAttempt(game.id) });
      expect(await resolveRemixOutputRevision(game.id, 'r1')).toBe('r1');
    } finally { write.mockRestore(); }
  });

  it('blocks output through save failures until the player makes a fresh edit or explicitly reopens the current version', async () => {
    const write = vi.spyOn(gameApi, 'saveRemixState').mockRejectedValue(new Error('Revision changed'));
    const startingAttempt = remixSaveAttempt(game.id);
    try {
      await expect(persistGameCopy(game, { skinId: 'sea' })).rejects.toThrow('Revision changed');
      hydrateGameCopyFromServer(game, { openedAfter: startingAttempt });
      await expect(resolveRemixOutputRevision(game.id)).rejects.toThrow('Revision changed');
      hydrateGameCopyFromServer({ ...game, shelfRevision: 'r2' }, { openedAfter: remixSaveAttempt(game.id) });
      await expect(resolveRemixOutputRevision(game.id, 'r2')).resolves.toBe('r2');
      expect(getRemixState().copies[game.id].skinId).toBe('sea');
    } finally { write.mockRestore(); }
  });

  it('keeps output blocked when an automatic hero update follows a failed player selection', async () => {
    const read = vi.spyOn(gameApi, 'remixState').mockResolvedValue(game);
    const write = vi.spyOn(gameApi, 'saveRemixState')
      .mockRejectedValueOnce(new Error('Selection was not saved'))
      .mockResolvedValue({ ...game, shelfRevision: 'r2' });
    try {
      const selection = persistGameCopy(game, { params: { time: 90 } });
      const hero = persistAgentHero(game.id);
      const output = resolveRemixOutputRevision(game.id);
      await Promise.all([selection, hero, output].map(request =>
        expect(request).rejects.toThrow('Selection was not saved')));
      expect(read).not.toHaveBeenCalled();
      expect(write).toHaveBeenCalledTimes(1);
      await persistGameCopy(game, { params: { time: 90 }, agentHero: true });
      await expect(resolveRemixOutputRevision(game.id, 'r1')).resolves.toBe('r2');
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('saves the agent redraw against the revision that contains the changed hero file', async () => {
    const agent = { ...game, shelfRevision: 'r4', remixState: { ...game.remixState!, hero: 'old.png', skinId: 'ai-blue' } };
    const read = vi.spyOn(gameApi, 'remixState').mockResolvedValue(agent);
    const write = vi.spyOn(gameApi, 'saveRemixState').mockResolvedValue({ ...agent, shelfRevision: 'r5' });
    try {
      await persistAgentHero(game.id);
      expect(write).toHaveBeenCalledWith(game.id, {
        skinId: 'original', themeId: 'ai-blue', params: {}, images: { sky: 'remix-assets/sky.png' }, agentHero: true,
      }, 'r4');
    } finally { read.mockRestore(); write.mockRestore(); }
  });
});

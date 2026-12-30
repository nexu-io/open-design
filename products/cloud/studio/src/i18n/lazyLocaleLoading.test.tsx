// @vitest-environment happy-dom
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import React, { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EDITOR_I18N_NAMESPACES, LAZY_PAGE_I18N_MANIFEST, resolveInitialI18nNamespaces } from '../router/lazyPages';
import { ConversationRowContent, TASK_STATUS_LABELS } from '../super-agent/ConversationSidebar';
import { offlineMessage } from '../motion/modelPreviewSource';
import { repositorySupportLinks } from '../motion/githubRepository';
import { gameGenreLabels } from '../../../shared/game-contract';
import { HOME_COMMUNITY_I18N_NAMESPACES } from '../motion/homeRoutes';
import { importLocaleChunk } from './importLocaleChunk';
import navigationCopy from './studio-navigation-ui.json';
import {
  I18nProvider,
  LOCALE_STORAGE_KEY,
  ensureLocaleLoaded,
  ensureLocaleNamespaces,
  isLocaleLoaded,
  readLocale,
  sourceMessage,
  translate,
  useI18n,
} from './I18n';
import {
  I18N_NAMESPACES,
  NON_ENGLISH_LOCALES,
  isKnownMessage,
  isLocaleNamespaceLoaded,
  preloadAllLocales,
  resetLoadedLocalesForTest,
  type I18nNamespace,
  type Message,
} from './messages';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

async function flushAsync() {
  for (let i = 0; i < 6; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

describe('per-locale lazy i18n loading', () => {
  let root: Root;
  let host: HTMLDivElement;

  beforeEach(() => {
    resetLoadedLocalesForTest();
    localStorage.clear();
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['en-US']);
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-US');
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await preloadAllLocales();
  });

  it('recognizes all canonical keys with only the active core dictionary and shared metadata', async () => {
    const { knownMessageDeltas } = await import('virtual:openmotion-i18n/meta');
    const { hashMessageKey } = await import('./manifest');
    const { default: canonical } = await import('virtual:openmotion-i18n/locale/zh-CN');
    let hash = 0;
    const shared = new Set(knownMessageDeltas.map(delta => (hash += delta)));
    const omitted = Object.keys(canonical).filter(key => !shared.has(hashMessageKey(key)));
    expect(omitted).toContain('Preview');
    for (const locale of NON_ENGLISH_LOCALES) {
      const core = await importLocaleChunk(locale);
      expect(omitted.filter(key => !Object.hasOwn(core, key)), locale).toEqual([]);
    }
  });

  it('requires zero locale chunks for English and still resolves isKnownMessage and legacy Chinese backend strings', async () => {
    for (const locale of NON_ENGLISH_LOCALES) {
      expect(isLocaleLoaded(locale)).toBe(false);
    }
    expect(isLocaleLoaded('en')).toBe(true);
    await ensureLocaleLoaded('en');
    for (const locale of NON_ENGLISH_LOCALES) {
      expect(isLocaleLoaded(locale)).toBe(false);
    }

    // Known keys work without loading any locale chunk.
    expect(isKnownMessage('Preview')).toBe(true);
    expect(isKnownMessage('Please wait 30 seconds before exporting diagnostics again.')).toBe(true);
    expect(isKnownMessage('Not a real authored product key 12345')).toBe(false);

    // Legacy Chinese backend errors and Prism warnings still map to English source keys in `en` mode.
    expect(sourceMessage('模板缓存不可用，重新下载', 'en')).toBe('Template cache unavailable; downloading again');
    expect(sourceMessage('该产物不属于此会话', 'en')).toBe('This artifact does not belong to this session');
    expect(sourceMessage('会话不存在', 'en')).toBe('Session not found');
    expect(sourceMessage('产品宣传', 'en')).toBe('Product promotion');
    expect(translate('en', '模板更新失败，使用已缓存目录：HTTP 503')).toBe(
      'Template update failed; using cached catalogue: HTTP 503',
    );
    expect(translate('en', '{count} files', { count: 1 })).toBe('1 file');
  });

  it('loads only the requested locale chunk on startup and dynamically loads another locale on switch without unmounting state', async () => {
    await ensureLocaleLoaded('zh-CN');
    expect(isLocaleLoaded('zh-CN')).toBe(true);
    for (const other of NON_ENGLISH_LOCALES.filter(l => l !== 'zh-CN')) {
      expect(isLocaleLoaded(other), `${other} should stay unloaded`).toBe(false);
    }

    function Harness() {
      const { t, locale, setLocale } = useI18n();
      const [draft, setDraft] = useState('keep-me');
      return (
        <div>
          <span data-testid="locale">{locale}</span>
          <h1 data-testid="heading">{t('Preview')}</h1>
          <input value={draft} onChange={e => setDraft(e.target.value)} />
          <button data-testid="to-ja" onClick={() => setLocale('ja')}>ja</button>
          <button data-testid="to-en" onClick={() => setLocale('en')}>en</button>
        </div>
      );
    }

    act(() => root.render(<I18nProvider initialLocale="zh-CN"><Harness /></I18nProvider>));
    const input = host.querySelector('input')!;
    expect(host.querySelector('[data-testid="heading"]')?.textContent).toBe('预览');
    expect(isLocaleLoaded('ja')).toBe(false);

    act(() => host.querySelector<HTMLButtonElement>('[data-testid="to-ja"]')!.click());
    expect(localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('ja');
    expect(readLocale()).toBe('ja');
    await vi.waitFor(() => {
      expect(isLocaleLoaded('ja')).toBe(true);
      expect(host.querySelector('[data-testid="locale"]')?.textContent).toBe('ja');
    });
    await flushAsync();

    expect(isLocaleLoaded('de')).toBe(false);
    expect(isLocaleLoaded('fr')).toBe(false);
    expect(host.querySelector('[data-testid="heading"]')?.textContent).toBe('プレビュー');
    expect(host.querySelector('input')).toBe(input);
    expect(input.value).toBe('keep-me');

    // Legacy Chinese backend errors also localize properly into Japanese without needing other locales.
    expect(translate('ja', '模板缓存不可用，重新下载')).toBe(
      translate('ja', 'Template cache unavailable; downloading again'),
    );

    // Switching to English is immediate and keeps DOM identity.
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="to-en"]')!.click());
    expect(host.querySelector('[data-testid="locale"]')?.textContent).toBe('en');
    expect(host.querySelector('[data-testid="heading"]')?.textContent).toBe('Preview');
    expect(host.querySelector('input')).toBe(input);
  });

  it('hydrates an initially unloaded non-English locale passed straight to I18nProvider', async () => {
    expect(isLocaleLoaded('de')).toBe(false);
    function View() {
      const { t } = useI18n();
      return <p>{t('Undo')}</p>;
    }
    act(() => root.render(<I18nProvider initialLocale="de"><View /></I18nProvider>));
    await vi.waitFor(() => {
      expect(isLocaleLoaded('de')).toBe(true);
      expect(host.querySelector('p')?.textContent).toBe('Rückgängig');
    });
  });

  it('loads only the requested namespaces on startup and merges feature namespaces incrementally', async () => {
    await ensureLocaleNamespaces('zh-CN', ['core']);
    expect(isLocaleNamespaceLoaded('zh-CN', 'core')).toBe(true);
    for (const ns of I18N_NAMESPACES.filter(n => n !== 'core')) {
      expect(isLocaleNamespaceLoaded('zh-CN', ns), `zh-CN/${ns} should remain unloaded`).toBe(false);
    }

    // Core shell copy translates immediately, while keys from unloaded namespaces still register as known.
    expect(translate('zh-CN', 'Preview')).toBe('预览');
    const designMod = await import('virtual:openmotion-i18n/locale/zh-CN/design');
    const sampleDesignKey = Object.keys(designMod.default)[0];
    expect(sampleDesignKey).toBeTruthy();
    expect(isKnownMessage(sampleDesignKey)).toBe(true);

    // Loading a feature namespace merges cleanly without dropping already-loaded core translations.
    await ensureLocaleNamespaces('zh-CN', ['design']);
    expect(isLocaleNamespaceLoaded('zh-CN', 'core')).toBe(true);
    expect(isLocaleNamespaceLoaded('zh-CN', 'design')).toBe(true);
    expect(isLocaleNamespaceLoaded('zh-CN', 'skills')).toBe(false);
    expect(translate('zh-CN', 'Preview')).toBe('预览');
    expect(translate('zh-CN', sampleDesignKey)).toBe(
      typeof designMod.default[sampleDesignKey] === 'string'
        ? designMod.default[sampleDesignKey]
        : designMod.default[sampleDesignKey].other,
    );
  });

  it('localizes global sidebar task status badges, account menu labels, Explore footer Documentation, and PAT copy with only core loaded', async () => {
    await ensureLocaleNamespaces('zh-CN', ['core']);
    expect(isLocaleNamespaceLoaded('zh-CN', 'super-agent')).toBe(false);
    expect(isLocaleNamespaceLoaded('zh-CN', 'settings')).toBe(false);
    expect(isLocaleNamespaceLoaded('zh-CN', 'mcp')).toBe(false);

    // Every sidebar task status label must translate in zh-CN on routes that never load `super-agent` (e.g. /studios/motion, /explore).
    expect(translate('zh-CN', TASK_STATUS_LABELS.failed)).toBe('已停止');
    expect(translate('zh-CN', TASK_STATUS_LABELS.cancelled)).toBe('已取消');
    expect(translate('zh-CN', TASK_STATUS_LABELS.waiting)).toBe('等待确认');
    expect(translate('zh-CN', TASK_STATUS_LABELS.running)).not.toBe(TASK_STATUS_LABELS.running);
    expect(translate('zh-CN', TASK_STATUS_LABELS.completed)).not.toBe(TASK_STATUS_LABELS.completed);

    // Account menu lookup tables and Explore footer links also stay localized without loading `settings` or `mcp`.
    for (const label of ['Light', 'Dark', 'System', ...repositorySupportLinks.map(link => link.label)]) {
      expect(translate('zh-CN', label), label).not.toBe(label);
    }
    expect(translate('zh-CN', 'Dark')).toBe('深色');
    expect(translate('zh-CN', "What's new")).toBe('更新内容');
    expect(translate('zh-CN', 'Documentation')).toBe('文档');
    for (const label of ['About', 'Documentation', 'Privacy Policy', 'Terms of Service', 'Refund Policy', 'Report an issue']) {
      expect(translate('zh-CN', label), label).not.toBe(label);
    }

    // PAT description sentence translates in zh-CN and every other non-English locale from core.
    const patDescription = 'Use a Bearer token to connect external MCP Agents or evaluation runners when OAuth 2.1 is unavailable.';
    expect(translate('zh-CN', patDescription)).not.toBe(patDescription);
    expect(translate('zh-CN', patDescription)).toMatch(/Bearer|令牌/);
    for (const locale of NON_ENGLISH_LOCALES) {
      await ensureLocaleNamespaces(locale, ['core']);
      expect(translate(locale, patDescription), locale).not.toBe(patDescription);
      if (locale !== 'fr') {
        expect(translate(locale, 'Documentation'), locale).not.toBe('Documentation');
      }
    }

    const makeChat = (id: string, state: 'failed' | 'cancelled' | 'waiting') => ({
      id,
      title: `Task ${id}`,
      state,
      messageCount: 1,
      updatedAt: 1,
      createdAt: 1,
      pinned: false,
    }) as never;

    act(() => root.render(
      <I18nProvider initialLocale="zh-CN">
        <div>
          <ConversationRowContent item={makeChat('1', 'failed')} resultRead />
          <ConversationRowContent item={makeChat('2', 'cancelled')} resultRead />
          <ConversationRowContent item={makeChat('3', 'waiting')} resultRead />
        </div>
      </I18nProvider>,
    ));
    expect(host.querySelector('.om-sa-chat-status-badge[data-state="failed"]')?.textContent).toBe('已停止');
    expect(host.querySelector('.om-sa-chat-status-badge[data-state="cancelled"]')?.textContent).toBe('已取消');
    expect(host.querySelector('.om-sa-chat-status-badge[data-state="waiting"]')?.textContent).toBe('等待确认');
  });

  it('loads the featured model descriptions and Design shelf labels with Explore in every language', async () => {
    const keys = ['Generate with a model', 'Native 1080p video with references', 'Up to 1080p video, 4–30s',
      'High-fidelity images, up to 16 references', 'Fast, budget-friendly 720p video',
      'Latest Seedream, low-cost 1K/2K images', 'High-detail 1K/2K images and edits, up to 5 references', 'Design scenarios'] as const;
    for (const locale of NON_ENGLISH_LOCALES) {
      await ensureLocaleNamespaces(locale, LAZY_PAGE_I18N_MANIFEST['motion/ExploreStudios.tsx']);
      for (const key of keys) expect(translate(locale, key)).toBe(navigationCopy[locale][key]);
    }
  });

  it('renders localized game genre badges on a cold Explore visit', async () => {
    const { ExploreFableGames } = await import('../motion/ExploreStories');
    await ensureLocaleNamespaces('zh-CN', ['core', ...LAZY_PAGE_I18N_MANIFEST['motion/ExploreStudios.tsx']]);
    act(() => root.render(
      <I18nProvider initialLocale="zh-CN">
        <ExploreFableGames onOpenGame={() => {}} onOpenCollection={() => {}} />
      </I18nProvider>,
    ));

    const genres = Object.values(gameGenreLabels);
    const translated = genres.map(label => translate('zh-CN', label, undefined, 'game genre'));
    const badges = [...host.querySelectorAll('.om-fable-marquee-chip')];
    expect(badges.length).toBeGreaterThan(0);
    for (const badge of badges) {
      expect(translated).toContain(badge.textContent);
      expect(genres).not.toContain(badge.textContent);
    }
  });

  it('localizes Nano Banana 3 controls and feedback on a cold model hub route', async () => {
    const routeNamespaces = resolveInitialI18nNamespaces('/model-hub/nano-banana-3', '');
    const copyError = 'Could not copy. Select and copy the text manually.';

    await ensureLocaleNamespaces('de', ['core', ...routeNamespaces]);
    expect(translate('de', 'Architecture', {}, 'visual template category')).toBe('Architektur');
    expect(translate('de', 'Compare')).toBe('Vergleichen');
    expect(translate('de', copyError)).toBe('Kopieren fehlgeschlagen. Markieren und kopieren Sie den Text manuell.');

    await ensureLocaleNamespaces('ja', ['core', ...routeNamespaces]);
    expect(translate('ja', 'Zoom')).toBe('ズーム');
  });

  it('localizes the shared footer links with only the core namespace loaded', async () => {
    for (const locale of NON_ENGLISH_LOCALES) {
      await ensureLocaleNamespaces(locale, ['core']);
      for (const label of ['MCP · Connect Agent', 'Report an issue']) {
        expect(translate(locale, label), `${locale}: ${label}`).not.toBe(label);
      }
    }
  });

  it.each(['motion/AssetsPage.tsx', 'super-agent/SuperAgentWorkspace.tsx'] as const)(
    'translates the runtime offline GLB error on a cold %s route',
    async page => {
      const namespaces = LAZY_PAGE_I18N_MANIFEST[page];
      for (const locale of NON_ENGLISH_LOCALES) {
        await ensureLocaleNamespaces(locale, ['core', ...namespaces]);
        expect(isLocaleNamespaceLoaded(locale, 'model-hub')).toBe(false);
        expect(translate(locale, offlineMessage), locale).not.toBe(offlineMessage);
      }
    },
  );

  it('localizes the game asset description and copyable instructions using only the MCP route namespaces', async () => {
    const { mcpScenarios } = await import('../motion/mcpCapabilities');
    const scenario = mcpScenarios.find(item => item.id === 'browse-game-models')!;
    const namespaces = LAZY_PAGE_I18N_MANIFEST['motion/McpConnectionPage.tsx'];

    for (const locale of NON_ENGLISH_LOCALES) {
      await ensureLocaleNamespaces(locale, ['core', ...namespaces]);
      expect(isLocaleNamespaceLoaded(locale, 'super-agent')).toBe(false);
      expect(translate(locale, scenario.description), locale).not.toBe(scenario.description);
      const prompt = translate(locale, scenario.prompt);
      expect(prompt, locale).not.toBe(scenario.prompt);
      for (const identifier of ['opendesign_catalog', 'action=acquire_catalog', 'catalogId', 'params.conversationId', 'sourceUrl']) {
        expect(prompt, locale).toContain(identifier);
      }
    }
  });

  it('loads Motion delivery and read-only project publication copy in all Agent locales', async () => {
    const keys = [
      'Publish project preview', 'Edit latest project', 'Read-only video. Edits apply to the latest project.', 'Publish project preview & copy link',
      'Publishes a read-only browser preview of your current saved project. Viewers cannot edit it.',
      'Sign in to OpenDesign to publish a read-only browser preview of your current saved project.',
      'Read-only preview of the published project snapshot. Viewers cannot edit. Updating keeps this link.',
      'Updates this link with your current saved project.', 'Update preview link', 'Reopen previous snapshot',
      'Link disabled. Reopening restores the previously published snapshot on the same link. Publishing a new link uses your current saved project with a new address.',
      'Project preview link disabled', 'Project preview published and link copied', 'Project preview published. Copy the link below.',
      'Previous snapshot restored on the same link', 'Project preview updated on the same link', 'Publish new link',
    ];
    for (const locale of NON_ENGLISH_LOCALES) {
      await ensureLocaleNamespaces(locale, ['core', 'super-agent']);
      for (const key of keys) expect(translate(locale, key), locale).not.toBe(key);
      expect(translate(locale, 'Latest', {}, 'Motion export'), locale).not.toBe('Latest');
    }
    expect(translate('zh-CN', 'Latest', {}, 'Motion export')).toBe('最新版');
    expect(translate('zh-CN', 'Publish project preview')).toBe('发布工程预览');
  });

  it('translates chat conflicts before loading the Agent workspace', async () => {
    const { chatConflict } = await import('../utils/chatConflict');
    const current = { user: 'second', workspace: 'shared', label: 'CurrentUser' };
    for (const locale of NON_ENGLISH_LOCALES) {
      await ensureLocaleNamespaces(locale, ['core']);
      expect(isLocaleNamespaceLoaded(locale, 'super-agent')).toBe(false);
      const message = (code: string) => chatConflict({ status: 409, code, current }, (key, vars) => translate(locale, key, vars));
      const account = message('DRAFT_OWNER_MISMATCH');
      expect(account, locale).toBeTruthy();
      expect(account, locale).not.toContain(current.label);
      expect(account, locale).not.toBe('Account changed. Nothing was sent. Switch back to the original account to retry.');
      const workspace = message('DRAFT_WORKSPACE_MISMATCH');
      expect(workspace, locale).toBeTruthy();
      expect(workspace, locale).not.toBe('Your workspace changed. Refresh the page and send again.');
    }
  });

  it('localizes creation controls and modes with only Agent route namespaces loaded', async () => {
    const agentNamespaces = LAZY_PAGE_I18N_MANIFEST['super-agent/SuperAgentWorkspace.tsx'];
    for (const locale of NON_ENGLISH_LOCALES) {
      await ensureLocaleNamespaces(locale, ['core', ...agentNamespaces]);
      expect(isLocaleNamespaceLoaded(locale, 'scenario')).toBe(false);
      expect(isLocaleNamespaceLoaded(locale, 'design')).toBe(false);
      expect(translate(locale, 'Create audio'), locale).not.toBe('Create audio');
    }
    expect(translate('zh-CN', 'New task')).toBe('新任务');
    expect(translate('zh-CN', 'Image design')).toBe('图像设计');
    expect(translate('zh-CN', 'Prototype')).toBe('交互原型');
    expect(translate('zh-CN', 'Mobile App')).toBe('移动应用');
    expect(translate('zh-CN', 'Website clone')).toBe('网页复刻');
    expect(translate('zh-CN', 'Live artifact')).toBe('数据看板');
    expect(translate('zh-CN', 'WebGL')).toBe('WebGL');
  });

  it('localizes poster scenario copy in Design and Super Agent routes across all non-English locales', async () => {
    const designRouteNamespaces = LAZY_PAGE_I18N_MANIFEST['design/scenes/DesignScenePage.tsx'];
    const superAgentNamespaces = LAZY_PAGE_I18N_MANIFEST['super-agent/SuperAgentWorkspace.tsx'];
    const designKeys = [
      'Poster',
      'Promotional posters, key visuals and social visual cards.',
    ] as const;
    const superAgentKeys = [
      'Poster',
      'Slide deck',
      'Document',
      'Export PNG',
      'Describe the promotional poster, key visual, or social card layout you want to design…',
      'Product launch vertical poster',
      'Design a vertical 3:4 launch poster with bold editorial typography, high-contrast focal art, and clear event details.',
      'Social editorial cover card',
      'Create a shareable social cover card with one crisp headline, structured highlights, and clean safe margins.',
      'Exhibition & event key visual',
      'Design a print-ready exhibition poster with geometric grid composition, date/venue metadata, and strong color contrast.',
    ] as const;
    // True target-language cognates where "Poster" or "Document" matches the English source word.
    const cognates: Record<string, Set<string>> = {
      de: new Set(['Poster']),
      fr: new Set(['Document']),
      it: new Set(['Poster']),
      tr: new Set(['Poster']),
    };

    for (const locale of NON_ENGLISH_LOCALES) {
      resetLoadedLocalesForTest();
      await ensureLocaleNamespaces(locale, ['core', ...designRouteNamespaces]);
      expect(isLocaleNamespaceLoaded(locale, 'super-agent')).toBe(false);
      for (const key of designKeys) {
        const translated = translate(locale, key);
        expect(translated.trim(), `${locale} design: ${key}`).toBeTruthy();
        if (!cognates[locale]?.has(key)) {
          expect(translated, `${locale} design: ${key}`).not.toBe(key);
        }
      }

      resetLoadedLocalesForTest();
      await ensureLocaleNamespaces(locale, ['core', ...superAgentNamespaces]);
      expect(isLocaleNamespaceLoaded(locale, 'design')).toBe(false);
      for (const key of superAgentKeys) {
        const translated = translate(locale, key);
        expect(translated.trim(), `${locale} super-agent: ${key}`).toBeTruthy();
        if (!cognates[locale]?.has(key)) {
          expect(translated, `${locale} super-agent: ${key}`).not.toBe(key);
        }
      }
    }
  });

  it('loads only activated namespaces when switching languages', async () => {
    await ensureLocaleNamespaces('zh-CN', ['core', 'design']);
    expect(isLocaleNamespaceLoaded('zh-CN', 'skills')).toBe(false);

    function Harness() {
      const { t, locale, setLocale } = useI18n();
      return (
        <div>
          <span data-testid="locale">{locale}</span>
          <span data-testid="core">{t('Preview')}</span>
          <button data-testid="to-ja" onClick={() => setLocale('ja')}>ja</button>
        </div>
      );
    }

    act(() => root.render(<I18nProvider initialLocale="zh-CN"><Harness /></I18nProvider>));
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="to-ja"]')!.click());
    await flushAsync();

    expect(host.querySelector('[data-testid="locale"]')?.textContent).toBe('ja');
    expect(host.querySelector('[data-testid="core"]')?.textContent).toBe('プレビュー');
    expect(isLocaleNamespaceLoaded('ja', 'core')).toBe(true);
    expect(isLocaleNamespaceLoaded('ja', 'design')).toBe(true);
    expect(isLocaleNamespaceLoaded('ja', 'skills')).toBe(false);
    expect(isLocaleNamespaceLoaded('ja', 'mcp')).toBe(false);
    expect(isLocaleNamespaceLoaded('ja', 'game')).toBe(false);
    expect(isLocaleNamespaceLoaded('ja', 'editor')).toBe(false);
  });

  it('partitions zh-CN into strictly disjoint namespace chunks whose union matches the full dictionary', async () => {
    const fullMod = await import('virtual:openmotion-i18n/locale/zh-CN');
    const chunkImporters: Record<I18nNamespace, () => Promise<{ default: Readonly<Record<string, Message>> }>> = {
      core: () => import('virtual:openmotion-i18n/locale/zh-CN/core'),
      'super-agent': () => import('virtual:openmotion-i18n/locale/zh-CN/super-agent'),
      game: () => import('virtual:openmotion-i18n/locale/zh-CN/game'),
      mcp: () => import('virtual:openmotion-i18n/locale/zh-CN/mcp'),
      scenario: () => import('virtual:openmotion-i18n/locale/zh-CN/scenario'),
      'model-hub': () => import('virtual:openmotion-i18n/locale/zh-CN/model-hub'),
      skills: () => import('virtual:openmotion-i18n/locale/zh-CN/skills'),
      assets: () => import('virtual:openmotion-i18n/locale/zh-CN/assets'),
      settings: () => import('virtual:openmotion-i18n/locale/zh-CN/settings'),
      design: () => import('virtual:openmotion-i18n/locale/zh-CN/design'),
      editor: () => import('virtual:openmotion-i18n/locale/zh-CN/editor'),
    };
    const merged: Record<string, Message> = {};
    const duplicates: string[] = [];
    for (const ns of I18N_NAMESPACES) {
      const mod = await chunkImporters[ns]();
      for (const [key, value] of Object.entries(mod.default)) {
        if (Object.hasOwn(merged, key)) duplicates.push(`${ns}:${key}`);
        merged[key] = value;
      }
    }
    expect(duplicates).toEqual([]);
    expect(merged).toEqual(fullMod.default);
  });

  it('covers every translatable t() literal across the global shell and every lazy route with its declared namespaces', async () => {
    const chunkImporters: Record<I18nNamespace, () => Promise<{ default: Readonly<Record<string, Message>> }>> = {
      core: () => import('virtual:openmotion-i18n/locale/zh-CN/core'),
      'super-agent': () => import('virtual:openmotion-i18n/locale/zh-CN/super-agent'),
      game: () => import('virtual:openmotion-i18n/locale/zh-CN/game'),
      mcp: () => import('virtual:openmotion-i18n/locale/zh-CN/mcp'),
      scenario: () => import('virtual:openmotion-i18n/locale/zh-CN/scenario'),
      'model-hub': () => import('virtual:openmotion-i18n/locale/zh-CN/model-hub'),
      skills: () => import('virtual:openmotion-i18n/locale/zh-CN/skills'),
      assets: () => import('virtual:openmotion-i18n/locale/zh-CN/assets'),
      settings: () => import('virtual:openmotion-i18n/locale/zh-CN/settings'),
      design: () => import('virtual:openmotion-i18n/locale/zh-CN/design'),
      editor: () => import('virtual:openmotion-i18n/locale/zh-CN/editor'),
    };
    // Load every locale chunk concurrently; the AST assertions below then run against the resolved dictionaries.
    const [fullMod, jaCoreMod, ...namespaceMods] = await Promise.all([
      import('virtual:openmotion-i18n/locale/zh-CN'),
      import('virtual:openmotion-i18n/locale/ja/core'),
      ...I18N_NAMESPACES.map(ns => chunkImporters[ns]()),
    ]);
    const keySets = new Map<I18nNamespace, Set<string>>();
    I18N_NAMESPACES.forEach((ns, index) => {
      keySets.set(ns, new Set(Object.keys(namespaceMods[index].default)));
    });
    // Verify canonical cross-locale namespace parity: ja places every shared key in the exact same namespace as zh-CN.
    expect(Object.hasOwn(jaCoreMod.default, 'All sources')).toBe(true);
    expect(Object.hasOwn(jaCoreMod.default, 'Upload')).toBe(true);

    const studioSrcDir = path.resolve(import.meta.dirname, '..');
    const resolveExts = ['', '.ts', '.tsx', '.js', '.jsx', '/index.ts', '/index.tsx'];
    const jsToTsSwaps: readonly [RegExp, readonly string[]][] = [
      [/\.jsx$/i, ['.tsx', '.ts']],
      [/\.js$/i, ['.ts', '.tsx']],
    ];
    const resolveRel = (fromFile: string, spec: string): string | null => {
      if (!spec.startsWith('.')) return null;
      const base = path.resolve(path.dirname(fromFile), spec);
      for (const ext of resolveExts) {
        const candidate = base + ext;
        if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
      }
      for (const [pattern, replacements] of jsToTsSwaps) {
        if (!pattern.test(base)) continue;
        for (const replacement of replacements) {
          const candidate = base.replace(pattern, replacement);
          if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
        }
      }
      return null;
    };
    const isTypeOnlyImport = (clause: ts.ImportClause | undefined): boolean => {
      if (!clause) return false;
      if (clause.isTypeOnly) return true;
      if (clause.name) return false;
      const bindings = clause.namedBindings;
      if (!bindings || ts.isNamespaceImport(bindings)) return false;
      return bindings.elements.length > 0 && bindings.elements.every(el => el.isTypeOnly);
    };
    const isTypeOnlyExport = (node: ts.ExportDeclaration): boolean => {
      if (node.isTypeOnly) return true;
      const clause = node.exportClause;
      if (!clause || ts.isNamespaceExport(clause)) return false;
      return clause.elements.length > 0 && clause.elements.every(el => el.isTypeOnly);
    };
    interface ParsedFile {
      readonly imports: readonly string[];
      readonly keys: ReadonlySet<string>;
    }
    // Parse each unique file exactly once; every lazy target graph overlaps heavily with the others.
    const parsedFiles = new Map<string, ParsedFile>();
    const parseFile = (file: string): ParsedFile => {
      const cached = parsedFiles.get(file);
      if (cached) return cached;
      const source = readFileSync(file, 'utf8');
      const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, false, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
      const imports: string[] = [];
      for (const stmt of sf.statements) {
        let spec: string | null = null;
        if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier) && !isTypeOnlyImport(stmt.importClause)) {
          spec = stmt.moduleSpecifier.text;
        } else if (ts.isExportDeclaration(stmt) && stmt.moduleSpecifier && ts.isStringLiteral(stmt.moduleSpecifier) && !isTypeOnlyExport(stmt)) {
          spec = stmt.moduleSpecifier.text;
        }
        if (!spec) continue;
        const resolved = resolveRel(file, spec);
        if (resolved) imports.push(resolved);
      }
      const keys = new Set<string>();
      const extractStrings = (node: ts.Node) => {
        if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
          if (Object.hasOwn(fullMod.default, node.text)) keys.add(node.text);
          return;
        }
        ts.forEachChild(node, extractStrings);
      };
      const visit = (node: ts.Node) => {
        if (ts.isCallExpression(node) && node.arguments.length >= 1) {
          const expr = node.expression;
          const isT = (ts.isIdentifier(expr) && (expr.text === 't' || expr.text === 'translate'))
            || (ts.isPropertyAccessExpression(expr) && expr.name.text === 't');
          if (isT) {
            const arg = ts.isIdentifier(expr) && expr.text === 'translate' ? node.arguments[1] : node.arguments[0];
            if (arg) extractStrings(arg);
            const ctxArg = ts.isIdentifier(expr) && expr.text === 'translate' ? node.arguments[3] : node.arguments[2];
            if (
              arg && ctxArg
              && (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg))
              && (ts.isStringLiteral(ctxArg) || ts.isNoSubstitutionTemplateLiteral(ctxArg))
            ) {
              const contextualKey = `${arg.text} (${ctxArg.text})`;
              if (Object.hasOwn(fullMod.default, contextualKey)) keys.add(contextualKey);
            }
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
      const parsed: ParsedFile = { imports, keys };
      parsedFiles.set(file, parsed);
      return parsed;
    };
    const collectGraph = (entry: string): Set<string> => {
      const files = new Set<string>([entry]);
      const queue = [entry];
      while (queue.length > 0) {
        const current = queue.shift()!;
        if (!/\.(?:[cm]?[jt]sx?)$/i.test(current)) continue;
        for (const resolved of parseFile(current).imports) {
          if (files.has(resolved)) continue;
          files.add(resolved);
          queue.push(resolved);
        }
      }
      return files;
    };
    const collectTKeys = (file: string): ReadonlySet<string> => parseFile(file).keys;

    const coreKeys = keySets.get('core')!;
    const mainGraph = collectGraph(path.resolve(studioSrcDir, 'main.tsx'));
    const missing: string[] = [];
    for (const file of mainGraph) {
      if (!file.startsWith(studioSrcDir)) continue;
      for (const key of collectTKeys(file)) {
        if (!coreKeys.has(key)) missing.push(`shell(${path.relative(studioSrcDir, file)}): ${key}`);
      }
    }

    const lazyTargets: readonly (readonly [string, readonly I18nNamespace[]])[] = [
      ...(Object.entries(LAZY_PAGE_I18N_MANIFEST) as [string, readonly I18nNamespace[]][]),
      ['motion/HomeLanding.tsx', LAZY_PAGE_I18N_MANIFEST['motion/ExploreStudios.tsx']],
      ['motion/HomeCommunity.tsx', [...LAZY_PAGE_I18N_MANIFEST['motion/ExploreStudios.tsx'], ...HOME_COMMUNITY_I18N_NAMESPACES]],
      ['motion/ImageMegaMenu.tsx', []],
      ['motion/VideoMegaMenu.tsx', []],
      ['motion/AudioNavMenu.tsx', ['assets']],
      ['motion/Magi2LaunchModal.tsx', []],
      ['super-agent/ExecutionTimeline.tsx', ['super-agent', 'game', 'settings', 'assets']],
      ['super-agent/SupportingAssetsSection.tsx', ['super-agent', 'game', 'settings', 'assets']],
      ['super-agent/ArtifactBrowserPane.tsx', ['super-agent', 'game', 'settings', 'design', 'editor']],
      ['super-agent/ChangedFilesTree.tsx', ['super-agent', 'game', 'settings']],
      ['motion/ArtifactViewer.tsx', EDITOR_I18N_NAMESPACES],
      ['App.tsx', EDITOR_I18N_NAMESPACES],
      ['motion/ModelSettings.tsx', EDITOR_I18N_NAMESPACES],
      ['motion/MediaGenerator.tsx', EDITOR_I18N_NAMESPACES],
      ['motion/WorkspaceSearch.tsx', ['skills', 'scenario', 'design', 'game', 'assets', 'settings', 'super-agent', 'model-hub']],
      ['motion/WebBrowser.tsx', ['super-agent', 'game', 'settings', 'design', 'editor']],
    ];
    for (const [entryRel, routeNamespaces] of lazyTargets) {
      const allowed = new Set<string>(coreKeys);
      for (const ns of routeNamespaces) {
        for (const k of keySets.get(ns)!) allowed.add(k);
      }
      const graph = collectGraph(path.resolve(studioSrcDir, entryRel));
      for (const file of graph) {
        if (mainGraph.has(file) || !file.startsWith(studioSrcDir)) continue;
        for (const key of collectTKeys(file)) {
          if (!allowed.has(key)) missing.push(`${entryRel} -> ${path.relative(studioSrcDir, file)}: ${key}`);
        }
      }
    }
    expect(missing).toEqual([]);
  }, 30_000);
});

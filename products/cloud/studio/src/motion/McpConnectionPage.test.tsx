// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderPublicBaseMeta, resetPublicBaseCache } from '../../../shared/public-base';
import englishReadme from '../../../README.md?raw';
import chineseReadme from '../../../README.zh-CN.md?raw';
import { I18nProvider, languages, translate, type Locale } from '../i18n/I18n';
import { McpConnectionPage } from './McpConnectionPage';
import { setCloudFeatureOverridesForTest } from '../utils/cloudFeatures';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { formatMcpAgentPrompt, localizedMcpExample, mcpHeroBeats, mcpShowcaseModules } from './mcpShowcaseData';
import { mcpGalleryCards } from './mcpGallery';
import { mcpCapabilities } from './mcpCapabilities';
import { externalGameTools, hostedDesignImport } from '../../../shared/external-game-mcp';
import { externalBillingTools, externalMediaTools } from '../../../shared/external-media-mcp';
import { externalCatalogTools } from '../../../shared/external-social-catalog-mcp';
import { buildCloudIntegrationInfo, containerIntegration, gameRemixInstruction, manualConnection, setupPrompt, type IntegrationInfo } from '../../../shared/integration';

// Reporting is covered separately. Its lazy initialization/retries must not
// add transport requests to this page's discovery and read-only assertions.
const accountState = vi.hoisted(() => ({ state: 'signed-out', plan: '', balance: '' }));
vi.mock('./AccountSettings', async importOriginal => ({ ...await importOriginal<typeof import('./AccountSettings')>(), useAccountSummary: () => ({ account: accountState }) }));
vi.mock('./tracking', () => ({ trackMotion: vi.fn(async () => 'disabled') }));
vi.mock('./useWorkspace', () => ({ motionApi: async (path: string, options: RequestInit) => {
  const response = await fetch('/motion-api' + path, options);
  if (!response.ok) throw new Error('Unavailable');
  return response.json();
} }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const info = { name: 'OpenMotion', version: '1.2.3', previewUrl: 'http://127.0.0.1:4567', dataDirectory: '/fixture/data', templateSource: 'repository',
  transport: { type: 'stdio', command: 'node', args: ['/fixture/mcp.ts'], cwd: '/fixture', env: { APP_DATA_DIR: '/fixture/data' } }, tools: [{ name: 'openmotion_media_use', description: 'Media Use' }] };
let root: Root | undefined;
afterEach(() => { act(() => root?.unmount()); root = undefined; document.body.innerHTML = ''; vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find(node => (node.getAttribute('aria-label') || node.textContent?.trim()) === name)!;
const tab = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('[role=tab]')].find(node => node.textContent === name)!;
async function mount(locale: Locale = 'en', projectId?: string, inSettings = false) {
  const host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  const openLibrary = vi.fn(), openProviders = vi.fn();
  await act(async () => root!.render(<I18nProvider initialLocale={locale}><McpConnectionPage inSettings={inSettings} projectId={projectId} openLibrary={openLibrary} openProviders={openProviders} /></I18nProvider>));
  return { openLibrary, openProviders };
}

it.each(languages.filter(({ locale }) => locale !== 'en'))('localizes MCP copy in $label without changing setup targets', ({ locale }) => {
  const t = (message: string) => translate(locale, message);
  expect(t('Manual setup')).not.toBe('Manual setup');
  for (const module of mcpShowcaseModules) expect(t(module.title)).not.toBe(module.title);
  for (const label of ['Juicy Splash Poster', 'Ink Ribbon', 'Faceless explainer']) expect(t(label)).not.toBe(label);
  const examples = [
    ...mcpHeroBeats,
    ...mcpShowcaseModules.flatMap(module => module.slides),
    ...mcpGalleryCards,
  ];
  for (const { content } of examples) {
    const localized = localizedMcpExample(content, t);
    expect(localized.title, content.title).not.toBe(content.title);
    expect(localized.prompt, content.title).not.toBe(content.prompt);
  }

  const copyLanguage = locale === 'zh-CN' ? 'zh-CN' : 'en';
  for (const discovery of [info, containerIntegration(info as IntegrationInfo, 'openmotion')]) {
    const prompt = setupPrompt(discovery as IntegrationInfo, 'codex', copyLanguage, (message, values) => translate(locale, message, values));
    expect(prompt).not.toBe(setupPrompt(discovery as IntegrationInfo, 'codex', 'en'));
    expect(prompt).toContain('Codex');
    expect(prompt).toContain('https://github.com/nexu-io/openmotion#quick-start');
    expect(prompt).toContain('openmotion_get_project');
  }
});

it.each(languages)('shows and copies the localized pinned game remix prompt in $locale', async ({ locale }) => {
  const game = mcpCapabilities.find(item => item.id === 'game-studio')!;
  const t = (key: string) => translate(locale, key);
  const tools = game.tools.filter(name => ['openmotion_game_create', 'openmotion_game_get'].includes(name))
    .map(name => ({ name, description: name }));
  vi.stubGlobal('fetch', vi.fn(async (url: string) => Response.json(url.includes('template-catalog') ? { items: [] } : { ...info, tools })));
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  const previousUrl = location.href;
  history.replaceState(null, '', '/?page=mcp&example=game-studio');
  try { await mount(locale); } finally { history.replaceState(null, '', previousUrl); }

  const featured = document.querySelector('[data-mcp-featured-example="game-studio"]')!;
  const remix = t(gameRemixInstruction);
  const prompt = `${t(game.prompt)}\n\n${remix}`;
  if (locale !== 'en') {
    for (const key of [game.description, game.prompt, gameRemixInstruction]) expect(t(key)).not.toBe(key);
  }
  for (const token of ['openmotion_game_get', 'openmotion_game_create', 'action="remix"', 'templateId', 'templatePublicationId', 'requestId', 'game.id']) expect(remix).toContain(token);
  expect(featured.querySelector('h2')?.textContent).toBe(t('Game Studio'));
  expect(featured.querySelector('p')?.textContent).toBe(t(game.description));
  expect(featured.querySelector('pre')?.textContent).toBe(prompt);
  for (const key of ['Create a game', 'Game info']) expect(document.querySelector('.om-mcp-tool-grid')?.textContent).toContain(t(key));
  const copyButton = [...featured.querySelectorAll('button')].find(node => node.textContent?.trim() === t('Copy prompt'))!;
  await act(async () => copyButton.click());
  expect(copy.mock.lastCall?.[0].endsWith(prompt)).toBe(true);
});

it.each(['en', 'zh-CN'] as const)('copies a workspace-bound review read plan and exposes raw-data/action guidance in %s', async locale => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => Response.json(url.includes('template-catalog') ? { items: [] } : info)));
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  await mount(locale, 'review-project');
  const card = document.querySelector('[data-mcp-scenario="review-comments"]')!;
  const details = card.querySelector('details')!;
  await act(async () => details.querySelector('summary')!.click());
  expect(details.open).toBe(true);
  expect(details.textContent).toContain('HTML/CSS/JS');
  expect(details.textContent).toContain(locale === 'en' ? 'not screenshots' : '不是画面截图');
  const trigger = card.querySelector('button')!;
  await act(async () => trigger.click());
  const instruction = copy.mock.calls[0][0];
  for (const value of ['Project ID: review-project', info.dataDirectory, info.previewUrl, 'file.nextOffset', 'expectedCommentRevision=latestComment.revision', 'operation="delete"']) expect(instruction).toContain(value);
  const requests = JSON.parse(instruction.split('Read requests (JSON):\n')[1].split('\n\n')[0]);
  expect(requests[2]).toEqual({ name: 'openmotion_manage_project', arguments: { action: 'comments', operation: 'list', projectId: 'review-project' } });
  expect(instruction).toContain('ask which IDs');
  copy.mockRejectedValue(new Error('Clipboard unavailable'));
  await act(async () => trigger.click());
  expect(card.querySelector('textarea')?.value).toBe(instruction);
});

it('does not copy a review handoff without workspace discovery and recovers from discovery failure', async () => {
  let failed = true;
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url.includes('template-catalog') ? Response.json({ items: [] }) : failed ? new Response('', { status: 503 }) : Response.json(info)));
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  await mount();
  const card = document.querySelector('[data-mcp-scenario="review-comments"]')!;
  const trigger = card.querySelector<HTMLButtonElement>('.om-text-link')!;
  expect(trigger.disabled).toBe(true);
  expect(copy).not.toHaveBeenCalled();
  failed = false;
  await act(async () => card.querySelector<HTMLButtonElement>('button')!.click());
  expect(trigger.disabled).toBe(false);
  await act(async () => trigger.click());
  expect(copy.mock.calls[0][0]).toContain('Identify the project with me');
});

it('loads Docker discovery through the real hook and enables container setup, copying and downloads', async () => {
  const docker = containerIntegration(info as IntegrationInfo, 'openmotion');
  vi.stubGlobal('fetch', vi.fn(async (url: string) => Response.json(url.includes('template-catalog') ? { items: [] } : docker)));
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  await mount();
  await act(async () => button('Copy setup instructions for Codex').click());
  expect(copy).toHaveBeenLastCalledWith(expect.stringContaining('existing OpenMotion Docker deployment'));
  expect(copy).toHaveBeenLastCalledWith(expect.stringContaining('deploy/README.md'));
  expect(copy).toHaveBeenLastCalledWith(expect.stringContaining('welcome and video cards'));
  for (const [client, host] of [['Codex', 'codex'], ['Claude Code', 'claude'], ['DeepSeek Harness', 'deepseek'], ['Other MCP clients', 'mcp']] as const) {
    await act(async () => tab(client).click());
    expect(document.body.textContent).not.toContain('Could not load settings');
    expect(button('Manual setup').getAttribute('aria-expanded')).toBe('false');
    await act(async () => button('Manual setup').click());
    expect([...document.querySelectorAll('a')].find(link => link.textContent?.trim() === 'Connection guide')?.href).toContain('deploy/README.md');
    const code = document.querySelector('.om-mcp-manual-code')!;
    expect(code.textContent).not.toContain('docker');
    const full = manualConnection(docker, host, 'en');
    expect(button('Copy configuration').disabled).toBe(false);
    await act(async () => button('Copy configuration').click());
    expect(copy).toHaveBeenLastCalledWith(full);
    expect(code.textContent).not.toBe(full);
    await act(async () => button('View full configuration').click());
    expect(code.textContent).toBe(full);
    expect(document.querySelector('a[download]')?.getAttribute('href')).toBe('/connect/config?host=' + host);
  }
});

it.each(['en', 'zh-CN'] as const)('explains optional in-client MCP Apps and Studio playback in %s', async locale => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => Response.json(url.includes('template-catalog') ? { items: [] } : info)));
  await mount(locale);
  const faq = [...document.querySelectorAll<HTMLDetailsElement>('.om-mcp-faq details')]
    .find(item => item.querySelector('summary')?.textContent?.includes(locale === 'en' ? 'Can I see templates' : '看模板'))!;
  expect(faq).toBeDefined();
  await act(async () => faq.querySelector('summary')!.click());
  expect(faq.open).toBe(true);
  expect(faq.textContent).toContain('MCP Apps');
  expect(faq.textContent).toContain(locale === 'en' ? 'local library, editor and video links' : '本地模板库、编辑器和视频链接');
});

it.each(['zh-CN', 'en', 'ja'] as const)('links the FAQ and footer to the README community for %s', async locale => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(info)));
  await mount(locale);
  const readme = locale === 'zh-CN' ? chineseReadme : englishReadme;
  const channel = locale === 'zh-CN' ? '飞书群' : 'Discord';
  for (const selector of ['.om-mcp-contact', 'footer.om-capability-index']) {
    const link = Array.from(document.querySelectorAll<HTMLAnchorElement>(`${selector} a`)).find(
      item => item.textContent?.includes(channel) || item.getAttribute('aria-label') === channel,
    );
    expect(link).toBeDefined();
    expect(readme).toContain(`href="${link!.href}"`);
    expect(link!.target).toBe('_blank');
  }
});

it('switches the inline guide from the supported product grid', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(info)));
  await mount();
  const products = document.querySelector('.om-mcp-products')!;
  expect(products.previousElementSibling?.classList.contains('om-mcp-ambient-wrap')).toBe(true);
  expect(products.querySelectorAll('[data-client-id]')).toHaveLength(5);
  expect(products.querySelector('[data-client-id="codex"]')).toBeNull();
  await act(async () => products.querySelector<HTMLButtonElement>('[data-client-id="cursor"]')!.click());
  expect(products.querySelector('[data-client-id="cursor"]')).toBeNull();
  expect(products.querySelector('[data-client-id="codex"]')).not.toBeNull();
  expect(tab('Cursor').getAttribute('aria-selected')).toBe('true');
  expect(document.querySelector('h1')?.textContent).toContain('Cursor');
});

it('switches client-specific setup, copies example prompts and performs no mutations', async () => {
  await (await import('./reporting')).loadReportingTransport();
  const fetcher = vi.fn(async () => Response.json(info));
  vi.stubGlobal('fetch', fetcher);
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  const { openLibrary } = await mount();
  expect(document.querySelector('h1')?.textContent).toContain('Codex');
  expect([...document.querySelectorAll('.om-mcp-client-dock [role=tab]')].map(button => button.textContent)).toEqual([
    'Codex', 'Claude Code', 'Claude Desktop', 'Cursor', 'DeepSeek Harness', 'Other MCP clients',
  ]);
  const otherClients = tab('Other MCP clients');
  await act(async () => otherClients.click());
  const dockPlug = otherClients.querySelector('svg path');
  expect(dockPlug).not.toBeNull();
  expect(document.querySelector('#mcp-title .om-mcp-generic-icon svg path')?.getAttribute('d')).toBe(dockPlug?.getAttribute('d'));
  await act(async () => tab('Codex').click());
  await act(async () => button('Manual setup').click());
  expect(button('Manual setup').getAttribute('aria-expanded')).toBe('true');
  await act(async () => tab('Claude Code').click());
  expect(button('Manual setup').getAttribute('aria-expanded')).toBe('false');
  expect(document.querySelector('h1')?.textContent).toContain('Claude');
  expect(button('Copy setup instructions for Claude Code')).toBeDefined();
  await act(async () => tab('Claude Desktop').click());
  expect(tab('Claude Desktop').getAttribute('aria-selected')).toBe('true');
  expect(tab('Claude Desktop').querySelector('img')?.getAttribute('src')).toContain('/providers/claude-color.svg');
  expect(tab('Claude Code').querySelector('img')?.getAttribute('src')).toContain('/providers/claudecode-color.svg');
  expect(document.querySelector('h1')?.textContent).toContain('Claude Desktop');
  await act(async () => tab('Claude Code').click());
  await act(async () => button('Manual setup').click());
  expect(document.querySelector('pre')?.textContent).toContain('claude mcp add');
  expect(document.querySelector('a[download]')?.getAttribute('href')).toBe('/connect/config?host=claude');
  await act(async () => tab('Claude Desktop').click());
  expect(button('Configure Claude Desktop').getAttribute('aria-expanded')).toBe('false');
  await act(async () => button('Configure Claude Desktop').click());
  expect(button('Configure Claude Desktop').getAttribute('aria-expanded')).toBe('true');
  expect(document.querySelector('.om-mcp-manual-title')?.textContent).toBe('Merge the JSON into MCP settings, keep the other servers, then reload.');
  expect(document.querySelector('pre')?.textContent).toContain('"mcpServers"');
  expect(document.querySelector('pre')?.textContent).not.toContain('/fixture/data');
  await act(async () => tab('DeepSeek Harness').click());
  expect(document.querySelectorAll('.om-mcp-hero-cta-row > *')).toHaveLength(2);
  await act(async () => button('Manual setup').click());
  expect(document.querySelector('.om-mcp-manual-note a')?.getAttribute('href')).toContain('/integrations/dsh');
  await act(async () => tab('Claude Code').click());
  const galleryCopy = document.querySelector<HTMLButtonElement>('.om-mcp-demo-actions button')!;
  expect(galleryCopy.textContent).toBe('Copy prompt');
  await act(async () => galleryCopy.click());
  const example = copy.mock.calls[0][0];
  expect(example).toMatch(/^@OpenDesign Adapt template "Glean Agents Launch"/);
  expect(example).toContain('[OpenMotion template: motion-f6f244d1-c549-4081-8a5d-f0e1e3660044]');
  expect(example).not.toContain('openmotion#quick-start');
  for (const actions of document.querySelectorAll('.om-mcp-demo-actions')) {
    expect(actions.querySelectorAll('button')).toHaveLength(1);
  }
  await act(async () => button('Copy setup instructions for Claude Code').click());
  expect(copy.mock.calls[1][0]).toContain('Claude Code');
  expect(copy.mock.calls[1][0]).toContain('https://github.com/nexu-io/openmotion#quick-start');
  expect(copy.mock.calls[1][0]).not.toContain('127.0.0.1');
  expect(copy.mock.calls[1][0]).not.toContain(example);
  const feedback = [...document.querySelectorAll('.motion-feedback-layer [role=status]')].map(status => status.textContent);
  expect(feedback).toContain('Copied. Paste into Claude Code to finish setup.');
  expect(document.querySelector('.om-mcp-content [role=status]')).toBeNull();
  await act(async () => button('All 30+ templates').click()); expect(openLibrary).toHaveBeenCalledOnce();
  expect([...document.querySelectorAll('.om-mcp-entitlement-strip button')].map(node => node.textContent)).toEqual(['Sign in']);
  expect(tab('ChatGPT')).toBeUndefined();
  expect(document.querySelectorAll('#showcase .om-mcp-carousel-module')).toHaveLength(3);
  expect(document.querySelectorAll('#mcp-faq .om-mcp-faq-acc')).toHaveLength(6);
  expect(document.querySelector('#dev-drawer')?.getAttribute('data-open')).toBeNull();
  expect(fetcher).toHaveBeenCalledOnce();
  for (const [, init] of fetcher.mock.calls as unknown as [string, RequestInit][]) expect(init?.method ?? 'GET').toBe('GET');
});

it('explains unavailable remote connections for existing ChatGPT links', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(info)));
  const previousUrl = location.href;
  history.replaceState(null, '', '?page=mcp&host=chatgpt');
  try { await mount(); } finally { history.replaceState(null, '', previousUrl); }
  expect(document.body.textContent).toContain('Remote connection unavailable');
  expect(document.querySelector<HTMLButtonElement>('.om-mcp-demo-actions button')?.disabled).toBe(false);
  expect(document.querySelector('a[download]')).toBeNull();

});

it('preserves cloud connection, manual download and project-file guidance on the redesigned page', async () => {
  const cloud = buildCloudIntegrationInfo({ publicOrigin: 'https://motion.example.com', version: '1', workspaceId: 'w', authMode: 'oidc', tools: info.tools });
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(cloud)));
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  setCachedCloudDisklessMode(true);
  try {
    const { openProviders } = await mount('en', 'project');
    expect(document.querySelector('[data-mcp-endpoint]')?.textContent).toContain('https://motion.example.com/mcp');
    expect(document.querySelectorAll('[data-mcp-gallery-card]')).toHaveLength(10);
    expect(document.querySelector('[data-mcp-scenario="review-comments"]')).toBeNull();
    expect(document.querySelector('[data-mcp-scenario="scenario-workflows"]')).not.toBeNull();
    await act(async () => tab('ChatGPT').click());
    await act(async () => button('Manual setup').click());
    const download = document.querySelector<HTMLAnchorElement>('a[download="openmotion-chatgpt.json"]');
    expect(download?.getAttribute('href')).toContain('https%3A%2F%2Fmotion.example.com%2Fmcp');
    expect(button('Manage API tokens (PAT)')).toBeDefined();
    expect(document.querySelector('a[href$="/install.md"]')).toBeNull();
    await act(async () => (document.querySelector('#dev-drawer > button') as HTMLButtonElement).click());
    const card = document.querySelector('[data-mcp-scenario="project-file"]')!;
    await act(async () => card.querySelector('button')!.click());
    expect(copy.mock.calls[0][0]).toContain('openmotion_get_project({"projectId":"project","file":{"path":"index.html","mode":"sync"');
    const library = document.querySelector('[data-mcp-scenario="library"]')!;
    expect(library.textContent).toContain('audio_outcome_unknown');
    await act(async () => library.querySelector('button')!.click());
    expect(copy).toHaveBeenLastCalledWith(expect.stringMatching(/do not resume or poll it again.*409.*savePending.*retry_save/i));
    await act(async () => tab('Costs & local permissions').click());
    await act(async () => button('Model settings').click());
    expect(openProviders).toHaveBeenCalledOnce();
    await act(async () => tab('More troubleshooting Q&A').click());
    expect(document.querySelector('.om-mcp-dev-faq-list')?.textContent).toContain('audio_outcome_unknown');
    expect(document.querySelector('.om-mcp-dev-faq-list')?.textContent).not.toMatch(/open.source/i);
  } finally {
    setCloudFeatureOverridesForTest(null);
    setCachedCloudDisklessMode(null);
  }
});

it('hides scenario-workflows on the cloud MCP page when workflows is explicitly gated off', async () => {
  const cloud = buildCloudIntegrationInfo({ publicOrigin: 'https://motion.example.com', version: '1', workspaceId: 'w', authMode: 'oidc', tools: info.tools });
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(cloud)));
  setCachedCloudDisklessMode(true);
  setCloudFeatureOverridesForTest({ workflows: false });
  try {
    await mount('en', 'project');
    expect(document.querySelector('[data-mcp-scenario="scenario-workflows"]')).toBeNull();
  } finally {
    setCloudFeatureOverridesForTest(null);
    setCachedCloudDisklessMode(null);
  }
});

describe.each(['en', 'zh-CN'] as const)('cloud setup links in %s', locale => {
  it.each(['', '/studio', '/studio/_api/site'])('separates help and transport URLs with API prefix "%s"', async apiPrefix => {
    const publicOrigin = 'https://design.example.test';
    const legacyOrigin = 'https://motion.example.test';
    const cloud = buildCloudIntegrationInfo({ publicOrigin: legacyOrigin, version: '1', authMode: 'oidc', tools: info.tools });
    const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(cloud)));
    setCachedCloudDisklessMode(true);
    if (apiPrefix) {
      document.head.insertAdjacentHTML('beforeend', renderPublicBaseMeta({
        origin: publicOrigin, pagePrefix: '/studio', apiPrefix, authPrefix: '/studio', assetPrefix: '/assets',
      }));
    }
    resetPublicBaseCache();
    try {
      await mount(locale, 'project');
      const endpoint = legacyOrigin + '/mcp';
      const help = (apiPrefix ? publicOrigin + '/studio' : legacyOrigin) + '/mcp-setup';
      await act(async () => button(translate(locale, 'Copy setup instructions for {agent}', { agent: 'Codex' })).click());
      const primary = copy.mock.lastCall![0];
      await act(async () => document.querySelector<HTMLButtonElement>('#dev-drawer > button')!.click());
      await act(async () => document.querySelector<HTMLButtonElement>('[data-mcp-scenario="project-file"] button')!.click());
      const task = copy.mock.lastCall![0];
      expect(task).toContain('openmotion_get_project');
      for (const text of [primary, task]) {
        expect(text).toContain(endpoint);
        expect(text).toContain(help);
      }
      await act(async () => tab('Claude Code').click());
      await act(async () => button(translate(locale, 'Manual setup')).click());
      await act(async () => button(translate(locale, 'Copy configuration')).click());
      expect(copy.mock.lastCall![0]).toContain('claude mcp add');
      expect(copy.mock.lastCall![0]).toContain(endpoint);
    } finally {
      document.head.querySelector('meta[name="od-public-base"]')?.remove();
      resetPublicBaseCache();
      setCachedCloudDisklessMode(null);
    }
  });
});

describe('hosted OpenDesign MCP onboarding', () => {
  const origin = 'https://game.example.test';
  const examples = [
    ['Build and preview a design', 'Create a clean product launch landing page in Design Studio. Save it and open its private preview. If you can’t open my browser, give me a clickable Studio link.'],
    [hostedDesignImport.title, hostedDesignImport.prompt],
    ['Build and preview a playable game', 'Make a game where I catch falling stars. Save it and open its private preview in Game Studio. If you can’t open my browser, give me a clickable Studio link.'],
    ['Share a saved project', 'Publish the saved design or game version I selected and give me a public link anyone can view without signing in.'],
    ['Check the price before generating', 'Use openmotion_media_use action=models to pick a video model. With action=estimate, price a 5-second sunset clip at 720p. Show the settings, quantity, USD total and any expiry. Do not generate.'],
    ['Upload a local image', 'Upload my local cover.png to workspace Assets and return its assetId and versionId.'],
    ['Generate visual assets', 'List image models and use action=estimate for one editorial hero image. Show me the price and wait for my approval before generating and saving it to Assets. If it expires or settings change, quote again and ask again. On quote_unavailable, tell me and stop. Never assume it is free.'],
  ] as const;

  beforeEach(() => {
    vi.stubGlobal('__OM_SOURCE_PRODUCT__', 'opengame');
    setCachedCloudDisklessMode(true);
    const cloud = buildCloudIntegrationInfo({ product: 'opengame', publicOrigin: origin, version: '1.2.3', authMode: 'oidc', tools: [] });
    vi.stubGlobal('fetch', vi.fn(async (url: string) => url === '/motion-api/account/integration'
      ? Response.json(cloud) : new Response('', { status: 404 })));
  });
  afterEach(() => setCachedCloudDisklessMode(null));

  it.each([
    ['free', 'plus', '$16/mo'],
    ['go', 'plus', '$16/mo'],
    ['plus', 'pro', '$80/mo'],
    ['pro', 'max', '$160/mo'],
    ['max', null, '$10'],
    ['ultra_200', null, '$10'],
    ['ultra_300', null, '$10'],
    ['team', null, '$10'],
  ])('opens the correct billing action for %s', async (plan, target, price) => {
    Object.assign(accountState, { state: 'signed-in', plan, balance: '0.00', billingInterval: 'month' });
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    try {
      await mount();
      const cta = document.querySelector<HTMLButtonElement>('[data-testid="mcp-setup-topup-strip"] button')!;
      expect(cta.textContent).toContain(price);
      const strip = cta.parentElement!;
      expect(strip.textContent).toContain(target === 'plus' ? 'unlock multimodal' : target ? 'higher MCP media generation allowance' : 'pay-as-you-go balance');
      expect(strip.textContent).not.toMatch(/credits/i);
      const optional = strip.querySelectorAll('button')[1];
      expect(Boolean(optional)).toBe(plan === 'plus' || plan === 'pro');
      if (optional) {
        act(() => optional.click());
        const topup = new URL(String(open.mock.calls[0]?.[0]));
        expect(topup.searchParams.get('billing')).toBe('recharge');
        expect(topup.searchParams.get('rechargeAmount')).toBe('10');
        expect(topup.searchParams.has('plan')).toBe(false);
        open.mockClear();
      }
      act(() => cta.click());
      const url = new URL(String(open.mock.calls[0]?.[0]));
      expect(url.searchParams.get('billing')).toBe(target ? 'plan' : 'recharge');
      expect(url.searchParams.get('plan')).toBe(target);
      expect(url.searchParams.get('rechargeAmount')).toBe(target ? null : '10');
      expect(url.searchParams.get('od_mcp_client')).toBeTruthy();
    } finally {
      Object.assign(accountState, { state: 'signed-out', plan: '', balance: '', billingInterval: undefined });
    }
  });

  it('defaults yearly Plus users on /mcp-setup to $10 top-up with a secondary yearly Pro upgrade (never Plus $16/mo)', async () => {
    Object.assign(accountState, { state: 'signed-in', plan: 'plus', balance: '0.00', billingInterval: 'year', mediaEntitlement: 'included' });
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    try {
      await mount();
      const strip = document.querySelector('[data-testid="mcp-setup-topup-strip"]')!;
      const [primaryBtn, upgradeBtn] = strip.querySelectorAll('button');
      expect(primaryBtn?.textContent).toContain('$10');
      expect(strip.textContent).not.toContain('Plus');
      expect(upgradeBtn?.textContent).toContain('Upgrade to Pro');
      act(() => upgradeBtn!.click());
      const url = new URL(String(open.mock.calls[0]?.[0]));
      expect(url.searchParams.get('billing')).toBe('plan');
      expect(url.searchParams.get('plan')).toBe('pro');
      expect(url.searchParams.get('interval')).toBe('year');
    } finally {
      Object.assign(accountState, { state: 'signed-out', plan: '', balance: '', billingInterval: undefined, mediaEntitlement: undefined });
    }
  });

  it('hides the /mcp-setup billing CTA strip for Team non-owners and read-only workspaces', async () => {
    for (const activeWorkspace of [
      { id: 'ws-team', name: 'Design Squad', workspaceType: 'team', role: 'editor', effectiveWriteAccess: 'writable' },
      { id: 'ws-locked', name: 'Locked', workspaceType: 'personal', role: 'owner', effectiveWriteAccess: 'read_only' },
    ]) {
      Object.assign(accountState, {
        state: 'signed-in',
        plan: 'free',
        balance: '0.00',
        mediaEntitlement: 'not-included',
        activeWorkspace,
      });
      try {
        await mount();
        expect(document.querySelector('[data-testid="mcp-setup-topup-strip"]')).toBeNull();
      } finally {
        Object.assign(accountState, {
          state: 'signed-out',
          plan: '',
          balance: '',
          mediaEntitlement: undefined,
          activeWorkspace: undefined,
        });
      }
    }
  });

  it('shows the /mcp-setup strip when spendable walletBalanceUsd is depleted even if grant balance is non-zero', async () => {
    Object.assign(accountState, {
      state: 'signed-in',
      plan: 'plus',
      balance: '5.00',
      walletBalanceUsd: '0.00',
      hasWalletBalance: false,
      mediaEntitlement: 'included',
      billingUnavailable: false,
    });
    try {
      await mount();
      expect(document.querySelector('[data-testid="mcp-setup-topup-strip"]')).not.toBeNull();
    } finally {
      Object.assign(accountState, {
        state: 'signed-out',
        plan: '',
        balance: '',
        walletBalanceUsd: undefined,
        hasWalletBalance: undefined,
        mediaEntitlement: undefined,
        billingUnavailable: undefined,
      });
    }
  });

  it('hides the /mcp-setup strip when billing summary is unavailable', async () => {
    Object.assign(accountState, {
      state: 'signed-in',
      plan: 'unknown',
      balance: '0.00',
      billingUnavailable: true,
    });
    try {
      await mount();
      expect(document.querySelector('[data-testid="mcp-setup-topup-strip"]')).toBeNull();
    } finally {
      Object.assign(accountState, {
        state: 'signed-out',
        plan: '',
        balance: '',
        billingUnavailable: undefined,
      });
    }
  });

  it.each(languages)('names OpenDesign in supported product descriptions in $locale', async ({ locale }) => {
    await mount(locale);
    for (const id of ['claude', 'deepseek', 'cursor']) {
      const description = document.querySelector<HTMLElement>(`[data-client-id="${id}"] .om-plugins-mcp-card-desc`);
      expect(description?.textContent, id).toContain('OpenDesign');
      expect(description?.title, id).toBe(description?.textContent);
    }
  });

  it.each(['', '/studio', '/studio/_api/site'])('keeps the advertised MCP endpoint and OpenDesign heading with prefix "%s"', async prefix => {
    const publicOrigin = 'https://design.example.test';
    if (prefix) {
      document.head.insertAdjacentHTML('beforeend', renderPublicBaseMeta({
        origin: publicOrigin, pagePrefix: '/studio', apiPrefix: prefix, authPrefix: '/studio', assetPrefix: '/assets',
      }));
    }
    resetPublicBaseCache();
    try {
      const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
      await mount('en', 'project');
      const endpoint = origin + '/mcp';
      expect(document.querySelector('#mcp-title')?.textContent).toMatch(/OpenDesign\s*MCP/);
      expect(document.querySelector('[data-mcp-endpoint]')?.textContent).toContain('Streamable HTTP · ' + endpoint);
      for (const client of ['Codex', 'Claude Code']) {
        await act(async () => tab(client).click());
        await act(async () => button('Copy setup instructions for ' + client).click());
        expect(copy).toHaveBeenLastCalledWith(expect.stringContaining(endpoint));
        await act(async () => button('Manual setup').click());
        await act(async () => button('Copy configuration').click());
        expect(copy).toHaveBeenLastCalledWith(expect.stringContaining(endpoint));
      }
    } finally {
      document.head.querySelector('meta[name="od-public-base"]')?.remove();
      resetPublicBaseCache();
    }
  });

  it('guides the selected Agent through design, game, and media creation, share access, and conflict recovery', async () => {
    const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    await mount('en', 'project');
    expect(document.querySelector('#mcp-title')?.textContent).toContain('OpenDesign');
    expect(document.querySelector('#mcp-title')?.textContent).not.toContain('OpenGame');
    expect(document.body.textContent).toContain('Connect your Agent');
    expect(document.body.textContent).toContain('Start creating in Codex');
    const faq = [...document.querySelectorAll('h2, h3, [role="heading"]')]
      .find(title => /frequently asked questions|\bFAQ\b/i.test(title.textContent ?? ''))?.closest('section, [role="region"]');
    expect(faq?.textContent).toContain('without spending or reserving quota');
    expect(faq?.textContent).toContain('What if my Agent cannot connect?');
    expect(faq?.textContent).toContain('projects:read and projects:write');
    expect(faq?.textContent).toContain('open your project in OpenDesign Studio and review the current save on the right');
    expect(faq?.textContent).toContain('If your Agent cannot open a browser, it gives you a clickable Studio link');
    expect(faq?.textContent).toContain('Saving and previewing are private');
    expect(faq?.textContent).toContain('assets:write');
    expect(faq?.textContent).toContain('16 MiB');
    expect(faq?.textContent).toContain('confirm_upload');
    expect(faq?.textContent).toContain('check or retrieve saved results in Assets');
    expect(faq?.textContent).toContain('audio_outcome_unknown');
    expect(faq?.textContent).toContain(hostedDesignImport.help);
    expect(faq?.textContent).not.toContain('pause the batch');
    expect(faq?.textContent).toContain('anyone with the link can open it without signing in');
    expect(faq?.textContent).toContain('stop sharing to disable the link');
    expect(faq?.textContent).toContain('Resuming restores the same link and version');
    expect(faq?.textContent).toContain('Your private Studio preview stays available');
    expect(faq?.textContent).toContain('merge your edits with the latest changes');
    expect([...faq!.querySelectorAll('dt code')].map(node => node.textContent).sort()).toEqual(
      [...externalGameTools, ...externalMediaTools, ...externalBillingTools, ...externalCatalogTools].map(tool => tool.name).sort(),
    );
    for (const unrelated of ['Costs & local permissions', 'Prepare a platform version', 'Name project assets', 'openmotion_get_project']) {
      expect(document.body.textContent).not.toContain(unrelated);
    }

    await act(async () => tab('Claude Code').click());
    expect(document.body.textContent).toContain('Start creating in Claude Code');
    expect(document.body.textContent).not.toContain('Start creating in Codex');
    await act(async () => button('Manual setup').click());
    await act(async () => button('Copy configuration').click());
    expect(copy).toHaveBeenLastCalledWith(expect.stringContaining('claude mcp add --transport http --scope user opendesign'));
    expect(copy).toHaveBeenLastCalledWith(expect.stringContaining(`${origin}/mcp`));
    expect(copy.mock.lastCall![0]).toContain('Run claude, enter /mcp, and select opendesign to sign in.');
    expect(copy.mock.lastCall![0]).not.toContain('claude mcp login');
  });

  it.each(languages)('shows and copies interactive Claude Code sign-in from Settings in $locale', async ({ locale }) => {
    const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    await mount(locale, undefined, true);
    await act(async () => tab('Claude Code').click());
    await act(async () => button(translate(locale, 'Copy setup instructions for {agent}', { agent: 'Claude Code' })).click());
    const message = 'Run claude, enter /mcp, and select {server} to sign in.';
    const hint = translate(locale, message, { server: 'opendesign' });
    if (locale !== 'en') expect(hint).not.toBe(translate('en', message, { server: 'opendesign' }));
    expect(hint).toMatch(/claude.*\/mcp.*opendesign/);
    expect(copy.mock.lastCall![0]).toContain(hint);
    expect(copy.mock.lastCall![0]).not.toContain('claude mcp login');
    await act(async () => button(translate(locale, 'Manual setup')).click());
    const code = document.querySelector('.om-mcp-manual-code')?.textContent;
    expect(code).toContain(`claude mcp add --transport http --scope user opendesign '${origin}/mcp'\n# ${hint}`);
    expect(code).not.toContain('claude mcp login');
    await act(async () => button(translate(locale, 'Copy configuration')).click());
    expect(copy).toHaveBeenLastCalledWith(code);
  });

  it('uses the localized Agent heading above the hosted endpoint', async () => {
    await mount('zh-CN');
    const heading = document.querySelector('.om-mcp-media-steps li > h2');
    expect(heading?.textContent).toBe('1连接你的 Agent');
    expect(heading?.nextElementSibling?.textContent).toContain('Streamable HTTP');
  });

  it.each(languages)('copies price and consent instructions for hosted generation in $locale', async ({ locale }) => {
    const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    await mount(locale);
    const trigger = [...document.querySelectorAll<HTMLButtonElement>('.om-mcp-media-starter')]
      .find(node => node.textContent?.includes(translate(locale, 'Generate visual assets')));
    expect(trigger).toBeDefined();
    await act(async () => trigger!.click());
    const text = copy.mock.calls.at(-1)?.[0];
    const generation = examples.find(([title]) => title === 'Generate visual assets');
    expect(generation).toBeDefined();
    const prompt = generation![1];
    expect(text).toBe(translate(locale, prompt));
    if (locale !== 'en') expect(text).not.toEqual(prompt);
    expect(text).toMatch(/action=estimate.*quote_unavailable/);
    expect(document.querySelector('#mcp-faq')?.textContent).toContain('quote_unavailable');
  });

  it.each(examples)('copies the exact prompt for %s and offers it when clipboard access fails', async (label, prompt) => {
    const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    await mount();
    const trigger = [...document.querySelectorAll('button')].find(node =>
      node.getAttribute('aria-label')?.includes(label) || node.textContent?.includes(label));
    expect(trigger, label).toBeDefined();
    copy.mockRejectedValueOnce(new Error('Clipboard unavailable'));
    await act(async () => trigger!.click());
    expect([...document.querySelectorAll('textarea')].map(field => field.value)).toContain(prompt);
    await act(async () => trigger!.click());
    expect(copy).toHaveBeenCalledTimes(2);
    expect(copy).toHaveBeenLastCalledWith(prompt);
  });
});

it('uses the HTTP endpoint reported by workspace discovery when a guest visits /mcp-setup', async () => {
  const publicCloud = buildCloudIntegrationInfo({
    publicOrigin: 'https://motion.example.com',
    version: '1.0.0',
    authMode: 'oidc',
    tools: info.tools,
  });
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url === '/motion-api/integration') return Response.json(publicCloud);
    return new Response('', { status: 401 });
  }));
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  setCachedCloudDisklessMode(true);
  try {
    await mount('zh-CN');
    expect(document.querySelector('[data-mcp-endpoint]')?.textContent).toContain('https://motion.example.com/mcp');
    await act(async () => button('复制 Codex 安装指令').click());
    expect(copy).toHaveBeenLastCalledWith(expect.stringContaining('https://motion.example.com/install.md'));
    expect(copy).toHaveBeenLastCalledWith(expect.stringContaining('https://motion.example.com/mcp'));
    expect(copy).toHaveBeenLastCalledWith(expect.stringContaining('打开新的 Codex 聊天并发送创作需求'));
    expect(copy).toHaveBeenLastCalledWith(expect.stringContaining('https://motion.example.com/mcp-setup'));
    expect(copy).not.toHaveBeenLastCalledWith(expect.stringContaining('openmotion#quick-start'));
  } finally {
    setCachedCloudDisklessMode(null);
  }
});

it('explains the HTTPS requirement on an HTTP-only ChatGPT workspace', async () => {
  const cloud = buildCloudIntegrationInfo({ publicOrigin: 'http://127.0.0.1:4173', version: '1', workspaceId: 'w', authMode: 'dev', tools: info.tools });
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(cloud)));
  await mount();
  await act(async () => tab('ChatGPT').click());
  expect(document.querySelector('.om-mcp-unavailable h2')?.textContent).toBe('HTTPS required for ChatGPT Cloud');
  expect(document.querySelector('a[download]')).toBeNull();
  await act(async () => button('Use Codex instead').click());
  expect(tab('Codex').getAttribute('aria-selected')).toBe('true');
});

it('keeps example prompts available while setup discovery is unavailable and can retry', async () => {
  let broken = true;
  vi.stubGlobal('fetch', vi.fn(async () => broken ? Response.json({}, { status: 503 }) : Response.json(info)));
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  await mount();
  expect(button('Copy setup instructions for Codex').disabled).toBe(false);
  await act(async () => button('Copy setup instructions for Codex').click());
  expect(copy).toHaveBeenCalledWith(expect.stringContaining('https://github.com/nexu-io/openmotion#quick-start'));
  expect(copy.mock.calls[0][0]).not.toContain('127.0.0.1');
  expect(document.querySelector('.motion-feedback-layer [role=status]')?.textContent).toBe('Copied. Paste into Codex to finish setup.');
  expect(document.querySelector('.om-mcp-hero-top')?.textContent).not.toContain('Copied. Paste into Codex');
  copy.mockRejectedValueOnce(new Error('Clipboard unavailable'));
  await act(async () => button('Copy setup instructions for Codex').click());
  const instruction = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Connection instruction"]');
  expect(instruction?.readOnly).toBe(true);
  expect(instruction?.value).toBe(copy.mock.calls[1][0]);
  await act(async () => tab('Claude Code').click());
  expect(document.querySelector('textarea[aria-label="Connection instruction"]')).toBeNull();
  await act(async () => tab('Codex').click());
  await act(async () => button('Manual setup').click());
  expect(document.body.textContent).toContain('Could not load settings');
  expect(document.querySelector('a[download]')).toBeNull();
  expect(document.querySelectorAll('[data-mcp-gallery-card]')).toHaveLength(12);
  expect(document.body.textContent).toContain('Your visual MCP guide');
  broken = false;
  for (const retry of [...document.querySelectorAll<HTMLButtonElement>('button')].filter(node => node.textContent === 'Retry')) await act(async () => retry.click());
  expect(button('Copy setup instructions for Codex').disabled).toBe(false);
  expect(document.querySelectorAll('[data-mcp-gallery-card]')).toHaveLength(12);
});

it('aborts pending setup discovery when leaving the page', async () => {
  const reads: { path: string; signal: AbortSignal | null | undefined }[] = [];
  vi.stubGlobal('fetch', vi.fn((url: string, init: RequestInit) => {
    const path = new URL(url, 'http://localhost').pathname;
    // Tracking initialization can retry between tests; it is not owned by this page.
    if (path === '/motion-api/tracking') return Promise.resolve(Response.json({ enabled: false }));
    reads.push({ path, signal: init.signal });
    return new Promise(() => {});
  }));
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  await mount();
  expect(reads.map(read => read.path)).toEqual(['/motion-api/integration']);
  for (const { path, signal } of reads) expect(signal?.aborted, path).toBe(false);
  expect(button('Copy setup instructions for Codex').disabled).toBe(false);
  await act(async () => button('Copy setup instructions for Codex').click());
  expect(copy).toHaveBeenCalledWith(expect.stringContaining('https://github.com/nexu-io/openmotion#quick-start'));
  expect(document.querySelector('a[download]')).toBeNull();
  act(() => root!.unmount()); root = undefined;
  for (const { path, signal } of reads) expect(signal?.aborted, path).toBe(true);
});

it('shows all twelve curated examples, filters by section and previews video, brand showcase and prompt', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(info)));
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('Clipboard unavailable'));
  await mount();
  const gallery = document.querySelector('#gallery')!;
  expect(gallery.querySelectorAll('[data-mcp-gallery-card]')).toHaveLength(12);
  for (const [label, count] of [
    ['Product & AI launches (4)', 4],
    ['Brand & visual motion (3)', 3],
    ['Top Skills (3)', 3],
    ['Official Brand Kits (2)', 2],
  ] as const) {
    await act(async () => tab(label).click());
    expect(gallery.querySelectorAll('[data-mcp-gallery-card]')).toHaveLength(count);
  }
  expect([...gallery.querySelectorAll('.om-mcp-demo-kind')].map(label => label.textContent)).toEqual(['Brand Kit', 'Brand Kit']);
  expect(gallery.querySelector('.om-mcp-demo-duration')).toBeNull();
  await act(async () => button('Preview Apple official Brand Kit').click());
  const brandPreview = document.querySelector('[role=dialog]')!;
  expect(brandPreview.textContent).toContain('Apple official Brand Kit');
  expect(brandPreview.querySelector('iframe')?.getAttribute('src')).toContain('/motion-api/brand-kits/catalog/apple/showcase');
  await act(async () => button('Close').click());

  await act(async () => tab('Product & AI launches (4)').click());
  const gleanCover = button('Preview Glean Agents · Enterprise workflow launch');
  expect(gleanCover.querySelector('.om-mcp-demo-duration')?.textContent).toBe('1:01');
  await act(async () => gleanCover.click());
  const preview = document.querySelector('[role=dialog]')!;
  expect(preview.textContent).toContain('Glean Agents · Enterprise workflow launch');
  expect(preview.querySelector('video')?.getAttribute('src')).toContain('https://r.open-design.ai/files/');
  await act(async () => [...preview.querySelectorAll('button')].find(node => node.textContent === 'Copy Prompt')!.click());
  expect(preview.querySelector('textarea')?.value).toBe(copy.mock.calls[0][0]);
  expect([...preview.querySelectorAll('footer button')].map(node => node.textContent)).toEqual(['Copy Prompt']);
  await act(async () => preview.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click());
  expect(document.querySelector('[role=dialog]')).toBeNull();
});

it.each(['en', 'zh-CN'] as const)('copies the complete media onboarding flow in %s', async locale => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => Response.json(url.includes('template-catalog') ? { items: [] } : info)));
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  await mount(locale);
  const card = [...document.querySelectorAll('article')].find(node => node.querySelector('h3')?.textContent === (locale === 'en' ? 'Generate images, video, music and voice' : '生成图片、视频、音乐与配音'))!;
  await act(async () => card.querySelector('button')!.click());
  const instruction = copy.mock.calls[0][0];
  for (const entry of ['agent_media_upgrade_go', 'agent_media_upgrade_free', 'agent_media_signed_out', 'agent_media_key_rejected']) {
    expect(instruction).toContain('entry=' + entry);
  }
  expect(instruction).toContain('target=providers');
  expect(instruction).toContain(locale === 'en' ? 'Upgrade to Plus directly on the opened OpenDesign page' : '直接在已打开的模型供应商 → OpenDesign 页面点击「升级到 Plus」');
  expect(instruction).not.toContain('install.md');
  expect(instruction).not.toContain('quick-start');
  expect(instruction).toContain(locale === 'en' ? 'inspect again' : '再次检查配置');
  expect(instruction).toContain(locale === 'en' ? 'original request' : '原来的需求');
  expect(document.querySelector('.motion-feedback-layer [role=status]')?.textContent).toContain(translate(locale, 'Copied to clipboard'));
});

it.each(['en', 'zh-CN'] as const)('copies the maintained platform workflow with explicit source selection in %s', async locale => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => Response.json(url.includes('template-catalog') ? { items: [] } : info)));
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  await mount(locale);
  const card = [...document.querySelectorAll<HTMLElement>('.om-mcp-feature')].find(node => node.textContent?.includes(locale === 'en' ? 'Prepare a platform version' : '制作平台适配版本'))!;
  await act(async () => card.querySelector('button')!.click());
  const { platformExportExample } = await import('./mcpCapabilities');
  expect(copy.mock.calls[0][0]).toBe(platformExportExample(locale, info));
  expect(copy.mock.calls[0][0]).toContain('/fixture/data');
  expect(copy.mock.calls[0][0]).not.toContain('Project ID:');
  copy.mockRejectedValue(new Error('Denied'));
  await act(async () => card.querySelector('button')!.click());
  expect(card.querySelector('textarea')?.value).toBe(copy.mock.calls[1][0]);
  expect(document.querySelector('.motion-feedback-layer')).not.toBeNull();
});

it.each(['en', 'zh-CN', 'ja'] as const)('copies the asset naming scenario in %s with shared project safeguards', async locale => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => Response.json(url.includes('template-catalog') ? { items: [] } : info)));
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  await mount(locale);
  const title = { en: 'Name project assets', 'zh-CN': '整理素材名称', ja: '素材名を整理' }[locale];
  const card = [...document.querySelectorAll('article')].find(node => node.querySelector('h3')?.textContent === title)!;
  expect(card).toBeDefined();
  await act(async () => card.querySelector('button')!.click());
  expect(copy).toHaveBeenCalledOnce();
  const instruction = copy.mock.calls[0][0];
  for (const token of ['openmotion_get_project', 'namingLanguage', 'openmotion_edit_project', 'assetNames']) expect(instruction).toContain(token);
  if (locale === 'zh-CN') expect(instruction).toContain('保留已有可读名称');
});

it.each([
  ['en', 'Prefer the host’s video preview', 'never both for the same video'],
  ['zh-CN', '优先使用宿主自带的视频预览', '同一成片不同时展示两种预览'],
  ['ja', 'ホストの動画プレビューを優先', '同じ動画を両方に表示しません'],
] as const)('renders native-first final-video guidance in the real handbook component for %s', async (locale, priority, exclusive) => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => Response.json(url.includes('template-catalog') ? { items: [] } : info)));
  await mount(locale);
  const faq = [...document.querySelectorAll<HTMLDetailsElement>('.om-mcp-faq details')]
    .find(item => item.textContent?.includes(priority))!;
  expect(faq).toBeDefined();
  await act(async () => faq.querySelector('summary')!.click());
  expect(faq.open).toBe(true);
  expect(faq.textContent).toContain(exclusive);
  expect(faq.textContent).toContain('Codex');
  expect(faq.textContent).toContain('OpenMotion');
});

it.each(['en', 'zh-CN'] as const)('copies the Black Friday campaign workflow handoff with workspace context in %s', async locale => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => Response.json(url.includes('template-catalog') ? { items: [] } : info)));
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  await mount(locale);
  expect(document.querySelector('[data-mcp-scenario="scenario-workflows"]')).not.toBeNull();
  expect(document.querySelector('[data-mcp-scenario="design-embed-assets"]')).not.toBeNull();
  const card = document.querySelector('[data-mcp-scenario="scenario-black-friday"]')!;
  expect(card).not.toBeNull();
  expect(card.querySelector('h3')?.textContent).toBe(locale === 'en' ? 'Run the promo campaign workflow' : '运行电商大促工作流');
  await act(async () => card.querySelector('button')!.click());
  expect(copy).toHaveBeenCalledOnce();
  const instruction = copy.mock.calls[0][0];
  for (const token of ['openmotion_assets_use', 'action=scenario', 'openmotion_design_project', 'openmotion_design_edit', 'import_asset', 'openmotion_create_project', 'openmotion_open_preview', info.dataDirectory, info.previewUrl, `Reply and write visible copy in: ${locale}`]) {
    expect(instruction).toContain(token);
  }
  expect(document.querySelector('.motion-feedback-layer [role=status]')?.textContent).toContain(locale === 'en' ? 'Copied' : '已复制');
  copy.mockRejectedValue(new Error('Clipboard blocked'));
  await act(async () => card.querySelector('button')!.click());
  expect(card.querySelector('textarea')?.value).toBe(instruction);
});

it('uses a different case for every workflow step and feature slide', () => {
  const cases = [...mcpHeroBeats, ...mcpShowcaseModules.flatMap(module => module.slides)];
  const caseIds = cases.map(item => formatMcpAgentPrompt('Preview', item.target));
  const media = cases.map(item => item.video ?? item.image);
  expect(new Set(caseIds).size).toBe(cases.length);
  expect(new Set(media).size).toBe(cases.length);
});

it('plays the workflow clips through, then resumes rotation after manual selection', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(info)));
  vi.useFakeTimers();
  try {
    await mount();
    const steps = document.querySelectorAll<HTMLButtonElement>('.om-mcp-stage-step');
    const video = () => document.querySelector<HTMLVideoElement>('.om-mcp-stage-slide[data-active] video')!;
    await act(async () => steps[2].click());
    expect(video().getAttribute('aria-label')).toBe('BIOJUSS product showcase reel');

    await act(async () => { vi.advanceTimersByTime(6000); });
    expect(steps[2].getAttribute('aria-pressed')).toBe('true');
    await act(async () => { video().dispatchEvent(new Event('ended')); });
    expect(steps[3].getAttribute('aria-pressed')).toBe('true');
    expect(video().loop).toBe(false);

    await act(async () => { video().dispatchEvent(new Event('ended')); });
    expect(steps[0].getAttribute('aria-pressed')).toBe('true');
    expect(video().getAttribute('aria-label')).toBe('Selecting the Figma Motion template and writing a product launch brief');
    await act(async () => { video().dispatchEvent(new Event('ended')); });
    expect(steps[1].getAttribute('aria-pressed')).toBe('true');
    await act(async () => { vi.advanceTimersByTime(5500); });
    expect(steps[2].getAttribute('aria-pressed')).toBe('true');
  } finally {
    vi.useRealTimers();
  }
});

it.each([
  ['.om-mcp-stage-col', '.om-mcp-stage-prompt-copy'],
  ['#band-ecom', '.om-mcp-carousel-primary'],
])('offers the complete failed clipboard payload below %s and clears it on retry', async (section, selector) => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(info)));
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  copy.mockRejectedValueOnce(new Error('Clipboard unavailable'));
  await mount();
  const scope = document.querySelector(section)!;
  const trigger = scope.querySelector<HTMLButtonElement>(selector)!;
  await act(async () => trigger.click());
  const fallback = scope.querySelector('textarea');
  expect(fallback?.readOnly).toBe(true);
  expect(fallback?.value).toBe(copy.mock.calls[0][0]);
  expect(fallback?.value).toMatch(/\[OpenMotion template: motion-[\w-]+\]/);
  await act(async () => trigger.click());
  expect(copy.mock.calls[1][0]).toBe(copy.mock.calls[0][0]);
  expect(scope.querySelector('textarea')).toBeNull();
});

it('renders the 4-step hero stage, 3 feature carousels, standalone 6-item FAQ and collapsed developer drawer', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(info)));
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  await mount('zh-CN');
  expect(document.querySelector('.om-mcp-demo-actions button')?.textContent).toBe('复制 Prompt');
  expect(document.querySelectorAll('.om-mcp-stage-step')).toHaveLength(4);
  const step2 = document.querySelectorAll<HTMLButtonElement>('.om-mcp-stage-step')[1];
  await act(async () => step2.click());
  expect(document.querySelector('.om-mcp-stage-prompt-text')?.textContent).toContain('Framer 3.0');
  await act(async () => button('复制 prompt').click());
  expect(copy).toHaveBeenLastCalledWith(expect.stringContaining('@OpenDesign 基于「Framer 3.0 品牌与产品发布」'));

  const modules = document.querySelectorAll('#showcase .om-mcp-carousel-module');
  expect(modules).toHaveLength(3);
  const firstMod = modules[0];
  await act(async () => firstMod.querySelectorAll<HTMLButtonElement>('.om-mcp-carousel-tab')[1].click());
  expect(firstMod.querySelector('.om-mcp-carousel-title')?.textContent).toContain('Harvey II');
  await act(async () => firstMod.querySelector<HTMLButtonElement>('.om-mcp-carousel-primary')!.click());
  expect(copy).toHaveBeenLastCalledWith(expect.stringContaining('@OpenDesign 用「Harvey II」模板'));
  expect(copy).toHaveBeenLastCalledWith(expect.stringContaining('[OpenMotion template: motion-4cab572a-4d2a-4058-8a06-84cf3fda0df0]'));
  expect(firstMod.querySelector('.om-mcp-carousel-actions')?.textContent).toBe('已复制');

  const quickFaqItems = document.querySelectorAll<HTMLDetailsElement>('#mcp-faq .om-mcp-faq-acc');
  expect(quickFaqItems).toHaveLength(6);
  expect([...quickFaqItems].every(item => !item.open)).toBe(true);
  await act(async () => quickFaqItems[0].querySelector('summary')!.click());
  expect(quickFaqItems[0].open).toBe(true);

  const drawer = document.querySelector('#dev-drawer')!;
  expect(drawer.getAttribute('data-open')).toBeNull();
  await act(async () => drawer.querySelector<HTMLButtonElement>('.om-mcp-dev-toggle')!.click());
  expect(drawer.getAttribute('data-open')).toBe('true');
});

it('never renders DesktopConnectPanel on /mcp-setup in web or desktop hosts', async () => {
  const { buildCloudIntegrationInfo } = await import('../../../shared/integration');
  const { HOST_CAPABILITIES, hostErr } = await import('../../../shared/desktop-contract');
  const cloud = buildCloudIntegrationInfo({
    publicOrigin: 'https://app.open-design.ai',
    version: '1.2.3',
    workspaceId: 'ws-prod',
    authMode: 'oidc',
    oauth2Enabled: true,
    patEnabled: true,
    tools: info.tools,
  });

  const fetchMock = vi.fn(async (url: string) => {
    if (url.includes('template-catalog')) return Response.json({ items: [] });
    return Response.json(cloud);
  });
  vi.stubGlobal('fetch', fetchMock);

  // Ordinary web browser
  await mount();
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(document.querySelector('[data-desktop-connect-panel]')).toBeNull();
  expect(document.querySelector('[data-connect-script-form]')).toBeNull();
  expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/motion-api/connections'))).toBe(false);

  // Desktop host bridge present — still omitted from /mcp-setup
  window.__OPENMOTION_HOST__ = {
    info: vi.fn(async () => ({
      hostKind: 'desktop' as const,
      shellVersion: '1.0.0',
      contractVersion: '1.0.0',
      platform: 'darwin' as const,
      arch: 'arm64',
      releaseChannel: 'stable' as const,
      isPackaged: true,
    })),
    capabilities: vi.fn(async () => [
      { name: HOST_CAPABILITIES.ATOM_DETECT, version: '1.0.0', status: 'available' as const, methods: ['run'] },
      { name: HOST_CAPABILITIES.ATOM_EXEC, version: '1.0.0', status: 'available' as const, methods: ['run'] },
    ]),
    invoke: vi.fn(async () => hostErr('UNSUPPORTED', 'Unsupported')) as NonNullable<Window['__OPENMOTION_HOST__']>['invoke'],
    subscribe: () => () => {},
  };

  try {
    await mount();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(document.querySelector('[data-desktop-connect-panel]')).toBeNull();
    expect(document.querySelector('[data-connect-script-form]')).toBeNull();
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/motion-api/connections'))).toBe(false);
  } finally {
    delete window.__OPENMOTION_HOST__;
  }
});

it('matches cloud manual configuration instructions to each client transport and auth mode', async () => {
  const cloud = buildCloudIntegrationInfo({
    publicOrigin: 'https://app.open-design.ai',
    version: '1.2.3',
    workspaceId: 'ws-prod',
    authMode: 'oidc',
    oauth2Enabled: true,
    patEnabled: true,
    tools: info.tools,
  });
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.includes('template-catalog')) return Response.json({ items: [] });
    return Response.json(cloud);
  }));
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();

  await mount('en', 'project');

  // Claude Code uses canonical flag ordering matching install.md.
  await act(async () => tab('Claude Code').click());
  await act(async () => button('Manual setup').click());
  expect(document.querySelector('.om-mcp-manual-code')?.textContent).toContain(
    "claude mcp add --transport http --scope user openmotion 'https://app.open-design.ai/mcp'",
  );

  // Claude Desktop in cloud mode uses Settings -> Connectors -> Add custom connector (no openmotion.mcp.json).
  await act(async () => tab('Claude Desktop').click());
  await act(async () => button('Configure Claude Desktop').click());
  expect(document.querySelector('.om-mcp-manual-title')?.textContent).toContain(
    'Claude Desktop Settings -> Connectors -> Add custom connector',
  );
  expect(document.querySelector('.om-mcp-manual-code')?.textContent).toContain('Add custom connector');
  expect(document.querySelector('.om-mcp-manual-code')?.textContent).not.toContain('"mcpServers"');
  expect(document.querySelector('a[download]')).toBeNull();

  // Cursor / Other MCP clients with OAuth 2.1 do not tell users to provide OPENMOTION_TOKEN when JSON omits headers.
  await act(async () => tab('Cursor').click());
  await act(async () => button('Manual setup').click());
  expect(document.querySelector('.om-mcp-manual-title')?.textContent).toContain('OAuth 2.1');
  expect(document.querySelector('.om-mcp-manual-title')?.textContent).not.toContain('OPENMOTION_TOKEN');
  expect(document.querySelector('.om-mcp-manual-code')?.textContent).toContain('"url": "https://app.open-design.ai/mcp"');
  expect(document.querySelector('.om-mcp-manual-code')?.textContent).not.toContain('OPENMOTION_TOKEN');

  // Developer drawer task examples omit "Wait for my creative brief" so they don't contradict the appended task.
  await act(async () => (document.querySelector('#dev-drawer > button') as HTMLButtonElement).click());
  const card = document.querySelector('[data-mcp-scenario="create"]')!;
  await act(async () => card.querySelector('button')!.click());
  expect(copy).toHaveBeenLastCalledWith(expect.stringContaining('https://app.open-design.ai/install.md'));
  expect(copy).not.toHaveBeenLastCalledWith(expect.stringContaining('Wait for my creative brief'));
});

it('shows exact contract descriptions for MCP tools in zh-CN without misattributing scenario copy (OPEND-5678)', async () => {
  const cloud = buildCloudIntegrationInfo({
    publicOrigin: 'https://app.open-design.ai',
    version: '1.2.3',
    workspaceId: 'ws-prod',
    authMode: 'oidc',
    oauth2Enabled: true,
    patEnabled: true,
    tools: [
      { name: 'openmotion_get_template', description: 'Read one exact template ID and its TEMPLATE.md guidance.' },
      { name: 'openmotion_list_templates', description: 'Index templates from the cloud template catalog.' },
      { name: 'openmotion_open_preview', description: 'For video production, action=begin...' },
    ],
  });
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.includes('template-catalog')) return Response.json({ items: [] });
    return Response.json(cloud);
  }));
  await mount('zh-CN');
  await act(async () => (document.querySelector('#dev-drawer > button') as HTMLButtonElement).click());
  const chips = Object.fromEntries(
    [...document.querySelectorAll('.om-mcp-tool-chip')].map(el => [
      el.querySelector('code')?.textContent ?? '',
      el.querySelector('span')?.textContent ?? '',
    ]),
  );
  expect(chips.openmotion_get_template).toContain('templateId');
  expect(chips.openmotion_get_template).toContain('TEMPLATE.md');
  expect(chips.openmotion_get_template).not.toContain('Explore');
  expect(chips.openmotion_get_template).not.toContain('创作者');
  expect(chips.openmotion_list_templates).toContain('模板目录');
  expect(chips.openmotion_open_preview).toContain('预览');
});

it.each(['en', 'zh-CN'] as const)('shows local-to-cloud migration guidance on /mcp-setup in %s without cluttering ChatGPT or local stdio mode', async locale => {
  const cloud = buildCloudIntegrationInfo({
    publicOrigin: 'https://app.open-design.ai',
    version: '1.2.3',
    workspaceId: 'ws-prod',
    authMode: 'oidc',
    oauth2Enabled: true,
    patEnabled: true,
    tools: info.tools,
  });
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.includes('template-catalog')) return Response.json({ items: [] });
    return Response.json(cloud);
  }));
  await mount(locale);

  // Codex (default tab) shows hero upgrade hint + manual migration note + cloud FAQ entry.
  const heroHint = document.querySelector('[data-mcp-local-migration-hint]');
  expect(heroHint?.textContent).toContain(locale === 'en' ? 'legacy local MCP/plugin' : '旧本地 MCP/插件');
  await act(async () => button(locale === 'en' ? 'Manual setup' : '手动配置').click());
  const manualNote = document.querySelector('[data-mcp-manual-migration-note]');
  expect(manualNote?.textContent).toContain('codex mcp remove openmotion');

  const faqItem = [...document.querySelectorAll<HTMLDetailsElement>('#mcp-faq .om-mcp-faq-acc')]
    .find(item => item.querySelector('summary')?.textContent?.includes(
      locale === 'en' ? 'switch from local OpenMotion to Cloud' : '本地版 OpenMotion',
    ));
  expect(faqItem).toBeDefined();

  // Claude Desktop omits the "paste instruction" hero hint (its primary button opens manual setup) but keeps the manual migration note.
  await act(async () => tab('Claude Desktop').click());
  expect(document.querySelector('[data-mcp-local-migration-hint]')).toBeNull();
  await act(async () => button(locale === 'en' ? 'Configure Claude Desktop' : '配置 Claude Desktop').click());
  expect(document.querySelector('[data-mcp-manual-migration-note]')).not.toBeNull();

  // ChatGPT never had a local stdio install, so both hints stay hidden.
  await act(async () => tab('ChatGPT').click());
  expect(document.querySelector('[data-mcp-local-migration-hint]')).toBeNull();
  await act(async () => button(locale === 'en' ? 'Manual setup' : '手动配置').click());
  expect(document.querySelector('[data-mcp-manual-migration-note]')).toBeNull();
});

it.each(['setup', 'manual'])('locks the settings %s clipboard action until it settles and allows recovery', async mode => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(info)));
  const write = Promise.withResolvers<void>();
  const clipboard = vi.spyOn(navigator.clipboard, 'writeText').mockReturnValueOnce(write.promise).mockResolvedValue();
  await mount('en', undefined, true);
  if (mode === 'manual') await act(async () => button('Manual setup').click());
  const trigger = button(mode === 'manual' ? 'Copy configuration' : 'Copy setup instructions for Codex');
  await act(async () => { trigger.click(); trigger.click(); });
  expect(trigger.disabled).toBe(true);
  expect(trigger.getAttribute('aria-busy')).toBe('true');
  expect(clipboard).toHaveBeenCalledTimes(1);
  await act(async () => write.reject(new Error('Clipboard unavailable')));
  expect(trigger.disabled).toBe(false);
  expect(document.body.textContent).toContain('Could not copy. Select and copy the text manually.');
  if (mode === 'manual') expect(document.querySelector('.om-mcp-manual-code')?.hasAttribute('data-preview')).toBe(false);
  await act(async () => trigger.click());
  expect(clipboard).toHaveBeenCalledTimes(2);
  expect(trigger.textContent).toContain('Copied');
});

it('shows a single pending retry during MCP discovery and restores the configuration', async () => {
  const read = Promise.withResolvers<Response>();
  const retry = vi.fn(() => read.promise);
  let offline = true;
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.includes('template-catalog')) return Response.json({ items: [] });
    return offline ? new Response(null, { status: 503 }) : retry();
  }));
  await mount('en', undefined, true);
  await act(async () => button('Manual setup').click());
  offline = false;
  const trigger = button('Retry');
  await act(async () => { trigger.click(); trigger.click(); });
  expect(trigger.getAttribute('aria-busy')).toBe('true');
  expect(trigger.disabled).toBe(true);
  expect(retry).toHaveBeenCalledTimes(1);
  await act(async () => read.resolve(Response.json(info)));
  expect(button('Copy configuration').disabled).toBe(false);
});

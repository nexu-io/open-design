// @vitest-environment happy-dom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { Dialog } from '@base-ui/react/dialog';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PILOT_MODEL_AUTH_FAILED_MESSAGE } from '../../../shared/pilot-errors';
import type { SuperAgentArtifact, SuperAgentChat } from '../../../shared/super-agent';
import { I18nProvider, translate } from '../i18n/I18n';
import { ComposerMentionMenu } from './ComposerMentionMenu';
import { fetchWorkspaceResources } from './superAgentClient';
import { selectPrimaryDeliverableArtifact } from './ConversationStream';
import {
  formatPlaceholderTitle,
  getFollowUpPlaceholders,
  resolveChatFollowUpPlaceholder,
} from './followUpPlaceholders';
import { translate } from '../i18n/I18n';
import { ExecutionTimeline, formatConsumerChatError } from './ExecutionTimeline';
import { MediaPreviewLightbox } from './MediaPreviewLightbox';
import { SupportingAssetLightbox } from './SupportingAssetsSection';
import { StudioPortalProvider } from '../components/ui/PortalContainer';

vi.mock('../motion/gatewayClient', () => ({
  gatewayRequest: vi.fn(async () => ({ state: 'signed-out', consoleUrl: '' })),
}));

vi.mock('./superAgentClient', async () => {
  const actual = await vi.importActual<typeof import('./superAgentClient')>('./superAgentClient');
  return {
    ...actual,
    fetchSuperAgentWorkspaceFiles: vi.fn(async () => []),
    fetchWorkspaceResources: vi.fn(async () => ({
      items: [],
      counts: { assets: 0, designProjects: 0, motionProjects: 0, brandKits: 0, templates: 0, skills: 0, total: 0 },
    })),
  };
});

const flush = () =>
  act(async () => {
    await Promise.resolve();
    await new Promise(resolve => setTimeout(resolve, 10));
  });

let container: HTMLDivElement | null = null;
let root: Root | null = null;

afterEach(async () => {
  if (root) {
    await act(async () => {
      root!.unmount();
    });
    root = null;
  }
  container?.remove();
  container = null;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

function mount(element: React.ReactNode) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(element);
  });
}

function makeArtifact(overrides: Partial<SuperAgentArtifact> & Pick<SuperAgentArtifact, 'id' | 'kind' | 'title'>): SuperAgentArtifact {
  return {
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

describe('MediaPreviewLightbox and SupportingAssetLightbox', () => {
  const firstImage = makeArtifact({
    id: 'asset:img-1:v1',
    kind: 'asset-image',
    title: 'Neon City Hero',
    subtitle: 'account:gpt-image-2',
    assetId: 'img-1',
    versionId: 'v1',
    url: '/motion-api/assets/img-1/versions/v1/file',
  });
  const secondImage = makeArtifact({
    id: 'asset:img-2:v1',
    kind: 'asset-image',
    title: 'Arcade Boss Concept',
    subtitle: 'account:gpt-image-2',
    assetId: 'img-2',
    versionId: 'v1',
    url: '/motion-api/assets/img-2/versions/v1/file',
  });

  it('renders the lightbox backdrop inside a nested Dialog.Root, avoids initial focus flash, and omits duplicate counter text', async () => {
    const triggerButton = document.createElement('button');
    triggerButton.textContent = 'Open preview';
    document.body.appendChild(triggerButton);
    triggerButton.focus();

    mount(
      <I18nProvider initialLocale="en">
        <Dialog.Root open={false}>
          <MediaPreviewLightbox
            open
            onOpenChange={vi.fn()}
            artifact={firstImage}
            gallery={[firstImage, secondImage]}
            formatSubtitle={() => 'GPT Image 2'}
            resolveDownloadUrl={item => item.url}
            onDownload={vi.fn()}
            onOpenArtifactId={vi.fn()}
          />
        </Dialog.Root>
      </I18nProvider>,
    );
    await flush();

    // forceRender ensures the backdrop mounts even inside WorkspaceFrame's outer Dialog.Root.
    const backdrop = document.querySelector('.om-sa-lightbox-backdrop');
    expect(backdrop).toBeTruthy();

    // initialFocus={false} prevents focus flashing onto the left-arrow or close button on open.
    const popup = document.querySelector('.om-sa-lightbox-popup')!;
    expect(popup).toBeTruthy();
    expect(popup.contains(document.activeElement)).toBe(false);

    // Counter appears once in the top-right navigation control and is not duplicated in the subtitle.
    const counter = document.querySelector('.om-sa-lightbox-counter');
    expect(counter?.textContent?.trim()).toBe('1/2');
    const subtitle = document.querySelector('.om-sa-lightbox-sub');
    expect(subtitle?.textContent?.trim()).toBe('GPT Image 2');
    expect(subtitle?.textContent).not.toContain('1 / 2');
    expect(subtitle?.textContent).not.toContain('1/2');

    // Keyboard gallery navigation still works immediately while initialFocus={false}.
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    expect(document.querySelector('.om-sa-lightbox-counter')?.textContent?.trim()).toBe('2/2');
    expect(document.querySelector('.om-sa-lightbox-heading')?.textContent?.trim()).toBe('Arcade Boss Concept');
  });

  it('keeps media lightbox open/close/reopen portals inside the mounted product container', async () => {
    const product = document.createElement('div');
    product.dataset.odProduct = 'game';
    const portalRoot = document.createElement('div');
    product.appendChild(portalRoot);
    document.body.appendChild(product);
    let setOpen!: (value: boolean) => void;
    function Harness() {
      const [open, updateOpen] = useState(true);
      setOpen = updateOpen;
      return (
        <I18nProvider initialLocale="en">
          <StudioPortalProvider value={portalRoot}>
            <MediaPreviewLightbox
              open={open}
              onOpenChange={updateOpen}
              artifact={firstImage}
              gallery={[firstImage, secondImage]}
              formatSubtitle={() => 'GPT Image 2'}
              resolveDownloadUrl={item => item.url}
              onDownload={vi.fn()}
              onOpenArtifactId={vi.fn()}
            />
          </StudioPortalProvider>
        </I18nProvider>
      );
    }
    try {
      mount(<Harness />);
      await flush();
      await flush();
      expect(portalRoot.querySelector('.om-sa-lightbox-popup')?.closest('[data-od-product="game"]')).toBe(product);
      expect(document.body.querySelectorAll('.om-sa-lightbox-popup')).toHaveLength(1);
      await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Close preview"]')!.click());
      expect(portalRoot.querySelector('.om-sa-lightbox-popup')).toBeNull();
      await act(async () => setOpen(true));
      await flush();
      expect(portalRoot.querySelector('.om-sa-lightbox-popup')).toBeTruthy();
    } finally {
      product.remove();
    }
  });

  it('keeps SupportingAssetLightbox inside the mounted product container', async () => {
    const product = document.createElement('div');
    product.dataset.odProduct = 'game';
    const portalRoot = document.createElement('div');
    product.appendChild(portalRoot);
    document.body.appendChild(product);
    const onClose = vi.fn();
    let setVisible!: (value: boolean) => void;
    function Harness() {
      const [visible, updateVisible] = useState(true);
      setVisible = updateVisible;
      return (
        <I18nProvider initialLocale="en">
          <StudioPortalProvider value={portalRoot}>
            {visible && (
              <SupportingAssetLightbox
                artifact={firstImage}
                siblings={[firstImage, secondImage]}
                onSelectSibling={vi.fn()}
                onClose={() => { onClose(); updateVisible(false); }}
                onOpenArtifactId={vi.fn()}
              />
            )}
          </StudioPortalProvider>
        </I18nProvider>
      );
    }
    try {
      mount(<Harness />);
      await flush();
      expect(portalRoot.querySelector('.om-sa-lightbox-popup')?.closest('[data-od-product="game"]')).toBe(product);
      expect(document.body.querySelectorAll('.om-sa-lightbox-popup')).toHaveLength(1);
      await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Close preview"]')!.click());
      expect(onClose).toHaveBeenCalled();
      expect(portalRoot.querySelector('.om-sa-lightbox-popup')).toBeNull();
      await act(async () => setVisible(true));
      await flush();
      expect(portalRoot.querySelector('.om-sa-lightbox-popup')).toBeTruthy();
    } finally {
      product.remove();
    }
  });

  it('renders SupportingAssetLightbox backdrop inside a nested Dialog.Root', async () => {
    mount(
      <I18nProvider initialLocale="zh-CN">
        <Dialog.Root open={false}>
          <SupportingAssetLightbox
            artifact={firstImage}
            siblings={[firstImage, secondImage]}
            onSelectSibling={vi.fn()}
            onClose={vi.fn()}
            onOpenArtifactId={vi.fn()}
          />
        </Dialog.Root>
      </I18nProvider>,
    );
    await flush();

    expect(document.querySelector('.om-sa-lightbox-backdrop')).toBeTruthy();
    expect(document.querySelector('.om-sa-lightbox-popup')).toBeTruthy();
    expect(document.querySelector('.om-sa-lightbox-counter')?.textContent?.trim()).toBe('1 / 2');
  });
});

describe('selectPrimaryDeliverableArtifact', () => {
  it('prioritizes game, design, and motion projects over trailing supporting media assets', () => {
    const game = makeArtifact({ id: 'game:g1', kind: 'game-project', title: 'Star Drifter', projectId: 'g1' });
    const coverImg = makeArtifact({ id: 'asset:img-1', kind: 'asset-image', title: 'Cover Art', assetId: 'img-1' });
    const bgm = makeArtifact({ id: 'asset:aud-1', kind: 'asset-audio', title: 'Boss Theme', assetId: 'aud-1' });
    const readme = makeArtifact({ id: 'file:README.md', kind: 'workspace-file', title: 'README.md', filePath: 'README.md' });

    expect(selectPrimaryDeliverableArtifact([game, coverImg, bgm, readme])).toEqual(game);

    const design = makeArtifact({ id: 'design:d1', kind: 'design-project', title: 'Launch Deck', projectId: 'd1' });
    const motion = makeArtifact({ id: 'motion:m1', kind: 'motion-project', title: 'Teaser Reel', projectId: 'm1' });
    const video = makeArtifact({ id: 'asset:vid-1', kind: 'asset-video', title: 'Hero Clip', assetId: 'vid-1' });

    expect(selectPrimaryDeliverableArtifact([design, video])).toEqual(design);
    expect(selectPrimaryDeliverableArtifact([game, motion, coverImg])).toEqual(motion);
  });

  it('falls back to supporting media when no primary project deliverable exists and skips files, web, and catalogs', () => {
    const file = makeArtifact({ id: 'file:a.ts', kind: 'workspace-file', title: 'a.ts', filePath: 'a.ts' });
    const web = makeArtifact({ id: 'web:docs', kind: 'web', title: 'Docs', url: 'https://example.com' });
    const catalog = makeArtifact({ id: 'catalog:1', kind: 'model-catalog', title: 'Free 3D models' });
    const image = makeArtifact({ id: 'asset:img-1', kind: 'asset-image', title: 'Key Visual', assetId: 'img-1' });

    expect(selectPrimaryDeliverableArtifact([file, image, web, catalog])).toEqual(image);
    expect(selectPrimaryDeliverableArtifact([file, web, catalog])).toBeUndefined();
  });

  it('recognizes TV Studio canvas and interactive artifacts as primary deliverables and formats placeholders without double book brackets', () => {
    const tvCanvas = makeArtifact({
      id: 'tv:proj-1:canvas-1',
      kind: 'web',
      title: '《剑冢雨》 · 20s 国风仙侠动态漫剧',
      url: 'https://open-design.example/opentv-app/projects/proj-1/canvas/canvas-1?cloud=1&embed=studio',
    });
    const tvInteractive = makeArtifact({
      id: 'tv-interactive:proj-2:story-1',
      kind: 'web',
      title: '《金銮惊变》',
      url: 'https://open-design.example/opentv-app/projects/proj-2/interactive/canvas-2?story=story-1',
    });
    const tvInteractiveQueryOnly = makeArtifact({
      id: 'tv-interactive:proj-ig:story-1',
      kind: 'web',
      title: '《最后一通外卖》',
      url: '/opentv-app/projects/proj-ig/interactive?cloud=1&embed=studio&story=story-1',
    });
    const tvInteractiveAbsoluteQueryOnly = makeArtifact({
      id: 'tv-interactive:proj-ig2:story-2',
      kind: 'web',
      title: '《夜班电梯》',
      url: 'https://open-design.example/opentv-app/projects/proj-ig2/interactive?cloud=1&embed=studio&story=story-2',
    });
    const img = makeArtifact({ id: 'asset:img-1', kind: 'asset-image', title: 'Anchor', assetId: 'img-1' });
    const web = makeArtifact({ id: 'web:docs', kind: 'web', title: 'Docs', url: 'https://example.com' });

    expect(selectPrimaryDeliverableArtifact([tvCanvas, img, web])).toEqual(tvCanvas);
    expect(selectPrimaryDeliverableArtifact([tvInteractive, web])).toEqual(tvInteractive);
    expect(selectPrimaryDeliverableArtifact([tvInteractiveQueryOnly, web])).toEqual(tvInteractiveQueryOnly);
    expect(selectPrimaryDeliverableArtifact([tvInteractiveAbsoluteQueryOnly, web])).toEqual(tvInteractiveAbsoluteQueryOnly);

    const tZh = (msg: string, vals?: Record<string, string | number>) => translate('zh-CN', msg, vals);
    const tEn = (msg: string, vals?: Record<string, string | number>) => translate('en', msg, vals);

    const tvRotatingZh = getFollowUpPlaceholders('tv', tZh);
    expect(tvRotatingZh).toHaveLength(3);
    expect(tvRotatingZh.join(' ')).toContain('分镜');
    expect(tvRotatingZh.join(' ')).not.toContain('配色方案');

    const tvFollowUpZh = resolveChatFollowUpPlaceholder({
      activeMode: false,
      artifacts: [tvCanvas],
      chatTitle: tvCanvas.title,
      rotatingPlaceholder: undefined,
      t: tZh,
    });
    expect(tvFollowUpZh).toBe('继续调整《剑冢雨》的分镜、角色一致性、台词或节奏…');
    expect(tvFollowUpZh).not.toContain('《《');

    // Prefixed book-title brackets like `《剑冢雨》文字分镜与素材交付单` must never become `《《剑冢雨》...》`.
    expect(formatPlaceholderTitle('《剑冢雨》文字分镜与素材交付单')).toBe('剑冢雨 文字分镜与素材交付单');
    expect(formatPlaceholderTitle('《剑冢雨》')).toBe('剑冢雨');
    expect(formatPlaceholderTitle('"Neon Rain"')).toBe('Neon Rain');

    const docArtifact = makeArtifact({
      id: 'design:doc-1',
      kind: 'design-project',
      scenario: 'document',
      title: '《剑冢雨》文字分镜与素材交付单',
      projectId: 'doc-1',
    });
    const docFollowUpZh = resolveChatFollowUpPlaceholder({
      activeMode: false,
      artifacts: [docArtifact],
      chatTitle: docArtifact.title,
      rotatingPlaceholder: undefined,
      t: tZh,
    });
    expect(docFollowUpZh).toBe('继续提出对《剑冢雨 文字分镜与素材交付单》的修改建议，或追问细节…');
    expect(docFollowUpZh).not.toContain('《《');

    const tvFollowUpEn = resolveChatFollowUpPlaceholder({
      activeMode: false,
      artifacts: [tvCanvas],
      chatTitle: tvCanvas.title,
      rotatingPlaceholder: undefined,
      t: tEn,
    });
    expect(tvFollowUpEn).toContain('Continue tuning "剑冢雨" — adjust shots');
  });
});

describe('Design composer attachment menu', () => {
  function mountPicker() {
    const anchor = document.body.appendChild(document.createElement('div'));
    const onSelect = vi.fn();
    const onUploadFiles = vi.fn();
    const onRunCommand = vi.fn();
    vi.mocked(fetchWorkspaceResources).mockClear();
    mount(
      <I18nProvider initialLocale="en">
        <ComposerMentionMenu
          open
          source="design-attachments"
          anchorRef={{ current: anchor }}
          query=""
          selected={[{ kind: 'design-project', id: 'added', title: 'Already attached' }]}
          onQueryChange={vi.fn()}
          onSelectItem={onSelect}
          onUploadFiles={onUploadFiles}
          onUploadFolder={vi.fn()}
          onRunCommand={onRunCommand}
          onClose={vi.fn()}
        />
      </I18nProvider>,
    );
    return { onSelect, onUploadFiles, onRunCommand };
  }

  const parentMenu = () => document.querySelector<HTMLElement>('.om-sa-mention-menu[data-source="design-attachments"]')!;
  const submenu = () => document.querySelector<HTMLElement>('[data-composer-submenu]:not([data-closed])');
  const menu = () => submenu() ?? parentMenu();
  const rows = () => [...menu().querySelectorAll<HTMLButtonElement>('[role="option"]')];
  const button = (name: string) => [...menu().querySelectorAll<HTMLButtonElement>('button')].find(el => el.textContent === name)!;
  const click = async (el: HTMLButtonElement) => {
    await act(async () => el.click());
    await act(async () => { await vi.dynamicImportSettled(); });
    await flush();
  };

  const labels = () => rows().map(row => row.querySelector('strong')?.textContent);
  const originalRows = ['Local upload', 'From asset library', 'Brand Kit', 'Reference other projects', 'Skills & Workflows', 'Templates'];

  it('omits commands from the Design attachment menu and opens local upload without loading catalogs', async () => {
    const { onUploadFiles, onRunCommand } = mountPicker();
    await flush();
    expect(parentMenu().querySelector('input')).toBeNull();
    expect(labels()).toEqual(originalRows);
    await click(button('Local upload'));
    expect(onUploadFiles).toHaveBeenCalledOnce();
    expect(onRunCommand).not.toHaveBeenCalled();
    expect(fetchWorkspaceResources).not.toHaveBeenCalled();
  });

  it('attaches assets and brand kits from the shared Design menu', async () => {
    const { onSelect } = mountPicker();
    await flush();
    expect(labels()).toEqual(originalRows);
    expect(fetchWorkspaceResources).not.toHaveBeenCalled();
    const catalog = {
      counts: { assets: 2, designProjects: 0, motionProjects: 0, brandKits: 1, officialBrandKits: 0, motionTemplates: 0, designTemplates: 0, skills: 0, designSkills: 0, mediaProvidersAvailable: 0 },
      generatedAt: 1,
    };
    const asset = { kind: 'asset', id: 'poster', versionId: 'v1', title: 'Poster', modality: 'image' } as const;
    const kit = { kind: 'brand-kit' as const, id: 'studio', title: 'Studio', swatches: ['red', 'blue'] };
    vi.mocked(fetchWorkspaceResources)
      .mockResolvedValueOnce({ ...catalog, items: [asset], assetPage: { total: 2, nextOffset: 1 } })
      .mockResolvedValueOnce({ ...catalog, items: [{ kind: 'asset', id: 'clip', title: 'Clip', modality: 'video' }], assetPage: { total: 2, nextOffset: null } })
      .mockResolvedValueOnce({ ...catalog, items: [kit] });

    await click(button('From asset library'));
    expect(menu().querySelector('input')?.placeholder).toBe('Search assets…');
    expect(labels()).toEqual(['Poster']);
    await act(async () => { menu().querySelector('[role="listbox"]')!.dispatchEvent(new Event('scroll')); });
    await flush();
    expect(labels()).toEqual(['Poster', 'Clip']);
    await click(rows()[0]);
    expect(onSelect).toHaveBeenCalledWith(asset);

    await click(button('Brand Kit'));
    expect(menu().querySelector('input')?.placeholder).toBe('Search brand kits…');
    expect(labels()).toEqual(['Studio']);
    expect(menu().querySelectorAll('.om-sa-resource-swatches > span')).toHaveLength(2);
    await click(rows()[0]);
    expect(onSelect).toHaveBeenCalledWith(kit);
    expect(vi.mocked(fetchWorkspaceResources).mock.calls.map(([params]) => [params?.kind, params?.offset])).toEqual([
      ['asset', 0], ['asset', 1], ['brand-kit', 0],
    ]);
  });

  it('loads only the requested categories and reuses the existing attachment actions', async () => {
    const { onSelect } = mountPicker();
    await flush();
    const catalog = {
      counts: { assets: 0, designProjects: 0, motionProjects: 0, brandKits: 0, officialBrandKits: 0, motionTemplates: 0, designTemplates: 1, skills: 0, designSkills: 1, mediaProvidersAvailable: 0 },
      generatedAt: 1,
    };
    vi.mocked(fetchWorkspaceResources)
      .mockResolvedValueOnce({ ...catalog, items: [{ kind: 'workflow', id: 'launch', title: 'Launch' }] })
      .mockResolvedValueOnce({ ...catalog, items: [{ kind: 'design-skill', id: 'layout', title: 'Layout skill' }] })
      .mockResolvedValueOnce({ ...catalog, items: [{ kind: 'design-template', id: 'hero', title: 'Hero template' }] });
    await click(button('Skills & Workflows'));
    expect(labels()).toEqual(['Launch', 'Layout skill']);
    const input = menu().querySelector('input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'layout');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(labels()).toEqual(['Layout skill']);
    await click(rows()[0]);
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 'layout' }));
    await click(button('Templates'));
    expect(labels()).toEqual(['Hero template']);
    await click(rows()[0]);
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 'hero' }));
    expect(vi.mocked(fetchWorkspaceResources).mock.calls.map(([params]) => params?.kind)).toEqual(['workflow', 'skills', 'templates']);
  });

  it('opens project references beside the attachment menu and adds only a confirmed choice', async () => {
    const project = {
      entry: 'index.html', scenario: 'prototype', updatedAt: 400, createdAt: 100, source: 'blank',
      designSystemId: null, templateId: null, trashedAt: null, revision: '1', versionId: null, versionLabel: null,
    };
    const game = { genre: 'casual', status: 'ready', playUrl: '/play/game' };
    const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async url => {
      if (url === '/motion-api/design/projects') return Response.json({ projects: [
        { ...project, id: 'poster', title: 'Poster' },
        { ...project, id: 'added', title: 'Already attached' },
        { ...project, id: 'removed', title: 'Deleted design', trashedAt: 1 },
      ] });
      if (url === '/motion-api/projects') return Response.json({ projects: [
        { id: 'project', title: 'Sample', titleKey: 'OpenMotion Sample Video' },
        { id: 'film', title: 'My film', createdAt: 200 },
        { id: 'deleted', title: 'Deleted video', trashedAt: 1 },
      ] });
      if (url === '/cloud-api/games') return Response.json({ games: [
        { id: 'g1', ...game, title: 'My game', source: 'mine', updatedAt: new Date(300).toISOString() },
        { id: 'public', ...game, title: 'Community game', source: 'community' },
        { id: 'demo', ...game, title: 'Official game', source: 'template' },
      ] });
      throw new Error(String(url));
    });
    const { onSelect } = mountPicker();
    await flush();
    const root = menu();
    expect(fetcher).not.toHaveBeenCalled();
    expect(fetchWorkspaceResources).not.toHaveBeenCalled();
    await click(button('Reference other projects'));
    expect(parentMenu()).toBe(root);
    expect(submenu()).toBeTruthy();
    expect(root.querySelectorAll('[role="option"]')).toHaveLength(originalRows.length);
    expect(rows().map(row => row.querySelector('strong')?.textContent)).toEqual(['Poster', 'My game', 'My film']);
    expect(button('Reference project').disabled).toBe(true);
    await click(rows()[1]);
    expect(rows()[1].getAttribute('aria-selected')).toBe('true');
    await click(button('Cancel'));
    expect(submenu()).toBeNull();
    expect(parentMenu()).toBe(root);
    expect(labels()).toEqual(originalRows);
    expect(onSelect).not.toHaveBeenCalled();
    await click(button('Reference other projects'));
    expect(button('Reference project').disabled).toBe(true);
    const input = menu().querySelector('input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'film');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(rows()).toHaveLength(1);
    await act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    expect(onSelect).not.toHaveBeenCalled();
    await click(button('Reference project'));
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ kind: 'motion-project', id: 'film' }));
  });

  it('recovers from unavailable lists and backs out of empty results with Escape', async () => {
    const fetcher = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unavailable'));
    const { onSelect } = mountPicker();
    await flush();
    await click(button('Reference other projects'));
    expect(menu().textContent).toContain('Some projects could not be loaded.');
    fetcher.mockImplementation(async () => Response.json({ projects: [], games: [] }));
    await click(button('Retry'));
    expect(menu().textContent).toContain('No projects to reference yet.');
    await act(async () => { menu().querySelector('input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect(submenu()).toBeNull();
    expect(parentMenu()).toBeTruthy();
    expect(onSelect).not.toHaveBeenCalled();
  });
});

describe('ComposerMentionMenu command localization', () => {
  it('translates command feedback and saved compaction notices without changing the chat', async () => {
    const notice = 'Compacted 12 messages into a concise context summary. Your next message will continue seamlessly on a fresh thread.';
    const chat: SuperAgentChat = {
      id: 'compact', title: 'History', engine: 'codex', permissionMode: 'on-request',
      state: 'idle', createdAt: 1, updatedAt: 2, artifacts: [], approvals: [],
      messages: [
        { id: 'u1', role: 'user', text: 'My request', createdAt: 1 },
        { id: 'a1', role: 'assistant', text: notice, createdAt: 2, status: 'completed' },
      ],
    };
    mount(
      <I18nProvider initialLocale="zh-CN">
        <ExecutionTimeline chat={chat} busy={false} sending={false} onOpenArtifactId={vi.fn()}
          onPreviewAttachment={vi.fn()} onCopyText={vi.fn()} onApprove={vi.fn()} onContinue={vi.fn()} />
      </I18nProvider>,
    );
    await flush();
    expect(container?.textContent).toContain('已将 12 条消息整理为摘要。');
    expect(container?.textContent).not.toContain(notice);
    expect(chat.messages[1].text).toBe(notice);
    expect(translate('zh-CN', 'Start a conversation first to compact history.')).toBe('请先开始对话，再压缩上下文。');
    expect(translate('zh-CN', 'Start a conversation first to export its session log.')).toBe('请先开始对话，再导出会话日志。');
    expect(translate('zh-CN', 'Session feedback')).toBe('会话反馈');
    expect(translate('zh-CN', 'Feedback saved.')).toBe('反馈已保存。');
  });

  it('localizes Commands, Compact, and command descriptions in zh-CN while preserving English in en', async () => {
    const anchor = document.createElement('div');
    document.body.appendChild(anchor);
    const anchorRef = { current: anchor };

    mount(
      <I18nProvider initialLocale="zh-CN">
        <ComposerMentionMenu
          open
          source="slash"
          anchorRef={anchorRef}
          query=""
          selected={[]}
          onQueryChange={vi.fn()}
          onSelectItem={vi.fn()}
          onUploadFiles={vi.fn()}
          onUploadFolder={vi.fn()}
          onRunCommand={vi.fn()}
          onClose={vi.fn()}
        />
      </I18nProvider>,
    );
    await flush();

    const zhMenu = document.querySelector('.om-sa-mention-menu')!;
    expect(zhMenu).toBeTruthy();
    expect(zhMenu.textContent).toContain('命令');
    expect(zhMenu.textContent).toContain('压缩上下文');
    expect(zhMenu.textContent).toContain('压缩较早的对话历史');
    expect(zhMenu.textContent).toContain('导出');
    expect(zhMenu.textContent).toContain('将当前会话日志打包为 ZIP 下载');
    expect(zhMenu.textContent).toContain('反馈');
    expect(zhMenu.textContent).toContain('记录对本次会话的反馈意见');
    expect(zhMenu.textContent).not.toContain('Commands');
    expect(zhMenu.textContent).not.toContain('Compact');

    await act(async () => {
      root!.render(
        <I18nProvider key="en" initialLocale="en">
          <ComposerMentionMenu
            open
            source="slash"
            anchorRef={anchorRef}
            query=""
            selected={[]}
            onQueryChange={vi.fn()}
            onSelectItem={vi.fn()}
            onUploadFiles={vi.fn()}
            onUploadFolder={vi.fn()}
            onRunCommand={vi.fn()}
            onClose={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await flush();

    const enMenu = document.querySelector('.om-sa-mention-menu')!;
    expect(enMenu.textContent).toContain('Commands');
    expect(enMenu.textContent).toContain('Compact');
    expect(enMenu.textContent).toContain('Compact older conversation history');
  });
});

describe('formatConsumerChatError and interrupted session error banner', () => {
  it('does not instruct signed-in users to sign in again for a persisted Pilot model authentication failure', () => {
    const oldError = 'The cloud model could not verify your account. Sign in again, then try again.';
    const newError = 'The cloud model could not be authorized. Contact support if the problem persists.';
    const tEn = (msg: string) => translate('en', msg);
    const tZh = (msg: string) => translate('zh-CN', msg);
    expect(formatConsumerChatError(oldError, tEn)).toEqual({ summary: newError });
    expect(formatConsumerChatError(newError, tZh)).toEqual({ summary: '云端模型服务鉴权失败。如果问题持续，请联系支持。' });
  });

  it.each([
    PILOT_MODEL_AUTH_FAILED_MESSAGE,
    'The cloud model could not verify your account. Sign in again, then try again.',
  ])('renders the paused cloud model message even if a persisted error was classified as local auth: %s', async error => {
    const chat: SuperAgentChat = {
      id: 'pilot-auth-error',
      title: 'Cloud task',
      engine: 'codex',
      model: 'default',
      reasoning: 'default',
      permissionMode: 'on-request',
      state: 'failed',
      error,
      errorCode: 'AUTH_ERROR',
      createdAt: 1,
      updatedAt: 1,
      messages: [{ id: 'u1', role: 'user', text: 'Build a puzzle game', createdAt: 1 }],
      artifacts: [],
      approvals: [],
    };
    mount(
      <I18nProvider initialLocale="zh-CN">
        <ExecutionTimeline
          chat={chat}
          busy={false}
          sending={false}
          onOpenArtifactId={vi.fn()}
          onPreviewAttachment={vi.fn()}
          onCopyText={vi.fn()}
          onApprove={vi.fn()}
          onContinue={vi.fn()}
        />
      </I18nProvider>,
    );
    await flush();
    const errorCard = document.querySelector('.om-sa-error-card');
    expect(errorCard?.textContent).toContain('云端模型服务鉴权失败。如果问题持续，请联系支持。');
    expect(errorCard?.textContent).toContain('会话已暂停');
    expect(errorCard?.textContent).toContain('继续');
  });

  it('localizes known interrupted-session errors in zh-CN, preserves en, and passes custom errors through untouched', async () => {
    const interruptedError = 'Agent session was interrupted. Send a message to continue.';
    const turnInterruptedError = 'Agent interrupted the turn before finishing. Click Continue to resume.';
    const serverRestartError = 'Server restarted while the Agent was running. Click Continue to resume from where it left off.';
    const customError = 'Custom provider failure: HTTP 502 upstream gateway timeout';

    const tZh = (msg: string, values?: Record<string, string | number>) => translate('zh-CN', msg, values);
    const tEn = (msg: string, values?: Record<string, string | number>) => translate('en', msg, values);

    expect(formatConsumerChatError(interruptedError, tZh).summary).toBe('Agent 会话已中断，发送消息即可继续。');
    expect(formatConsumerChatError(interruptedError, tEn).summary).toBe(interruptedError);

    expect(formatConsumerChatError(turnInterruptedError, tZh).summary).toBe('Agent 在完成前中断了本轮回复，点击「继续」即可恢复。');
    expect(formatConsumerChatError(turnInterruptedError, tEn).summary).toBe(turnInterruptedError);

    expect(formatConsumerChatError(serverRestartError, tZh).summary).toBe('Agent 运行期间服务已重启，点击「继续」即可从中断处恢复。');
    expect(formatConsumerChatError(serverRestartError, tEn).summary).toBe(serverRestartError);

    expect(formatConsumerChatError(customError, tZh).summary).toBe(customError);
    expect(formatConsumerChatError(customError, tEn).summary).toBe(customError);

    const now = Date.now();
    const interruptedChat: SuperAgentChat = {
      id: 'chat-interrupted',
      title: 'Interrupted task',
      engine: 'codex',
      model: 'default',
      reasoning: 'default',
      permissionMode: 'on-request',
      state: 'failed',
      error: interruptedError,
      createdAt: now,
      updatedAt: now,
      messages: [{ id: 'u1', role: 'user', text: 'Build a puzzle game', createdAt: now }],
      artifacts: [],
      approvals: [],
    };

    mount(
      <I18nProvider initialLocale="zh-CN">
        <ExecutionTimeline
          chat={interruptedChat}
          busy={false}
          sending={false}
          onOpenArtifactId={vi.fn()}
          onPreviewAttachment={vi.fn()}
          onCopyText={vi.fn()}
          onApprove={vi.fn()}
          onContinue={vi.fn()}
        />
      </I18nProvider>,
    );
    await flush();

    const errorCard = document.querySelector('.om-sa-error-card')!;
    expect(errorCard).toBeTruthy();
    expect(errorCard.textContent).toContain('会话已暂停');
    expect(errorCard.textContent).toContain('Agent 会话已中断，发送消息即可继续。');
    expect(errorCard.textContent).not.toContain('Agent session was interrupted');
  });

  it('OPEND-8706: localizes truncated file-write & output-limit errors in zh-CN and labels the action button Retry', async () => {
    const writeTruncatedError = 'File writing was interrupted before completing, so the project files may be incomplete. Click Retry to continue.';
    const outputLimitError = 'The model hit its thinking/output token limit before producing a reply. Click Retry or simplify the request to continue.';
    const tZh = (msg: string, values?: Record<string, string | number>) => translate('zh-CN', msg, values);

    expect(formatConsumerChatError(writeTruncatedError, tZh).summary).toBe(
      '文件写入在完成前意外中断，项目文件可能不完整，点击「重试」即可继续。',
    );
    expect(formatConsumerChatError(outputLimitError, tZh).summary).toBe(
      '模型在生成回复前达到思考或输出长度上限，点击「重试」或精简需求后继续。',
    );

    const now = Date.now();
    const truncatedChat: SuperAgentChat = {
      id: 'chat-write-truncated',
      title: 'Portfolio build',
      engine: 'pilot',
      model: 'default',
      reasoning: 'default',
      permissionMode: 'on-request',
      state: 'failed',
      error: writeTruncatedError,
      createdAt: now,
      updatedAt: now,
      messages: [{ id: 'u1', role: 'user', text: 'Build a portfolio site', createdAt: now }],
      artifacts: [],
      approvals: [],
    };

    const onContinue = vi.fn();
    mount(
      <I18nProvider initialLocale="zh-CN">
        <ExecutionTimeline
          chat={truncatedChat}
          busy={false}
          sending={false}
          onOpenArtifactId={vi.fn()}
          onPreviewAttachment={vi.fn()}
          onCopyText={vi.fn()}
          onApprove={vi.fn()}
          onContinue={onContinue}
        />
      </I18nProvider>,
    );
    await flush();

    const errorCard = document.querySelector('.om-sa-error-card')!;
    expect(errorCard).toBeTruthy();
    expect(errorCard.textContent).toContain('文件写入在完成前意外中断，项目文件可能不完整，点击「重试」即可继续。');
    expect(errorCard.textContent).not.toContain('File writing was interrupted');
    const retryBtn = errorCard.querySelector<HTMLButtonElement>('.om-sa-continue-btn');
    expect(retryBtn?.textContent?.trim()).toBe('重试');
    await act(async () => {
      retryBtn?.click();
    });
    expect(onContinue).toHaveBeenCalledTimes(1);
  });

  it('visually separates the left chat header and right viewer tab bar in split-pane Studio view', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const css = fs.readFileSync(path.resolve(__dirname, './superAgent.css'), 'utf8');
    const leftHeadRule = css.match(/\.om-super-agent\[data-viewer-open\]:not\(\[data-viewer-expanded\]\)\s*>\s*\.om-sa-center-slot\s+\.om-sa-stream-head\s*\{[^}]*\}/)?.[0] ?? '';
    const rightBarRule = css.match(/\.om-super-agent\[data-viewer-open\]:not\(\[data-viewer-expanded\]\)\s*>\s*\.om-sa-viewer-slot\s+\.om-sa-viewer-tabs-bar\s*\{[^}]*\}/)?.[0] ?? '';
    const resizerRule = css.match(/\.om-sa-resizer\s*\{[^}]*\}/)?.[0] ?? '';
    expect(resizerRule).toContain('background: var(--sa-divider)');
    expect(leftHeadRule).toContain('min-height: 44px');
    expect(leftHeadRule).toContain('border-bottom: 1px solid var(--sa-divider)');
    expect(rightBarRule).toContain('min-height: 44px');
    expect(leftHeadRule).toContain('background: var(--motion-bg)');
    expect(rightBarRule).toContain('background: light-dark(var(--motion-panel), var(--motion-bg))');
    expect(rightBarRule).toContain('border-bottom: 1px solid var(--sa-divider)');
  });
});

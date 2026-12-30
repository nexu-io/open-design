// @vitest-environment happy-dom
import { act, useState, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiUrl } from '../../../../shared/api-paths';
import { readZipEntries } from '../../../../shared/browser-zip';
import type { HtmlCommunityItem } from '../../../../shared/html-community';
import { I18nProvider } from '../../i18n/I18n';
import { HtmlCommunityUploadDialog } from './HtmlCommunityUploadDialog';
import { HtmlUploadResultPanel } from './HtmlUploadResultPanel';
import { HtmlCommunityLayout } from './htmlCommunityLayout';
import { HtmlCommunityApiError, htmlCommunityClient } from './htmlCommunityClient';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function WorkspaceUploadDialog(props: ComponentProps<typeof HtmlCommunityUploadDialog>) {
  return (
    <HtmlCommunityLayout.Provider value="workspace">
      <HtmlCommunityUploadDialog {...props} />
    </HtmlCommunityLayout.Provider>
  );
}

function makeDeployedItem(): HtmlCommunityItem {
  return {
    id: 'sub-html-demo-123456',
    slug: 'ceremony-orbit-demo',
    title: 'Ceremony Orbit Demo',
    description: 'Interactive launch widget',
    category: 'web-apps',
    tags: ['interactive', 'demo'],
    sourceKind: 'user-published',
    deploymentMode: 'cloud',
    shareUrl: 'https://open-design.app/artifact/proj-1/slug-1',
    previewUrl: apiUrl('html-community/preview/html-demo/index.html'),
    coverUrl: null,
    authorId: 'creator-1',
    authorName: 'Creator',
    authorHandle: '@creator',
    authorAvatar: null,
    visibility: 'unlisted',
    moderationStatus: 'none',
    moderationReason: null,
    reviewedAt: null,
    allowRemix: true,
    qualityScore: 90,
    createdAt: 1_750_000_000_000,
    updatedAt: 1_750_000_000_000,
    publishedAt: 1_750_000_000_000,
    stats: {
      views: 0,
      plays: 0,
      likes: 0,
      remixes: 0,
      comments: 0,
      shares: 0,
      reactions: {},
    },
    webPublish: {
      targetKind: 'html',
      targetId: 'html-demo',
      slug: 'slug-1',
      version: 1,
      status: 'published',
      totalBytes: 1024,
      fileCount: 1,
    },
  };
}

async function flushMicrotasks(ticks = 6): Promise<void> {
  for (let i = 0; i < ticks; i++) {
    await Promise.resolve();
  }
}

describe('HtmlCommunityUploadDialog ceremony and launch choreography', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;
  let clipboardWrite: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    clipboardWrite = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: clipboardWrite },
      configurable: true,
    });
    vi.spyOn(htmlCommunityClient, 'fetchWorkspaceProjects').mockResolvedValue({ projects: [] });
  });

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root!.unmount();
      });
      root = null;
    }
    container.remove();
    vi.restoreAllMocks();
  });

  it.each([
    ['PUBLIC_LINK_QUOTA_EXCEEDED', 402, { limit: 30 }, '30 个公开链接'],
    ['DAILY_DEPLOY_QUOTA_EXCEEDED', 429, { limit: 10 }, '24 小时内最多新建 10 个作品'],
    ['BUNDLE_TOO_LARGE', 413, { maxBundleBytes: 20 * 1024 * 1024 }, '20 MiB'],
    ['PAYLOAD_TOO_LARGE', 413, {}, '文件包过大'],
    ['ZIP_TOO_LARGE', 413, {}, '文件包过大'],
  ] as const)('shows a localized publication message for %s', async (code, status, details, expected) => {
    const response = new HtmlCommunityApiError('Server message', status, code, undefined, details);
    vi.spyOn(htmlCommunityClient, 'uploadAndDeploy').mockRejectedValue(response);
    await act(async () => {
      root = createRoot(container);
      root.render(<I18nProvider initialLocale="zh-CN">
        <HtmlCommunityUploadDialog open initialHtml="<!doctype html><title>Sample</title><main>Example</main>"
          onClose={() => {}} onUploaded={() => {}} onOpenProfile={() => {}} />
      </I18nProvider>);
    });
    for (const label of ['下一步', '一键发布并拿链接']) {
      const button = Array.from(document.body.querySelectorAll('button')).find(btn => btn.textContent?.includes(label));
      expect(button, label).toBeDefined();
      await act(async () => { button!.click(); });
    }
    const alert = document.body.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain(expected);
    expect(alert?.textContent).not.toContain(response.message);
  });

  it('retains the standalone publish and back buttons for pasted HTML', async () => {
    await act(async () => {
      root = createRoot(container);
      root.render(<I18nProvider locale="en">
        <HtmlCommunityUploadDialog open initialHtml="<!doctype html><title>Sample</title><main>Example</main>"
          onClose={() => {}} onUploaded={() => {}} onOpenProfile={() => {}} />
      </I18nProvider>);
    });
    const next = Array.from(document.querySelectorAll('button')).find(btn => btn.textContent?.includes('Continue to Publish'));
    await act(async () => { next!.click(); });
    const footer = document.querySelector('.om-html-upload-footer');
    expect(footer?.textContent).toContain('Publish & Get Link');
    expect(footer?.textContent).toContain('Back');
    expect(document.querySelector('.om-html-step2-publish-cta')).toBeNull();
  });

  it('creates a separate publication after sharing an updated version', async () => {
    const original = makeDeployedItem();
    const creations = new Map([[original.id, original]]);
    const upload = vi.spyOn(htmlCommunityClient, 'uploadAndDeploy').mockImplementation(async body => {
      const id = body.updateSubmissionId ?? 'second';
      const item = { ...original, id, title: body.title ?? 'Untitled' };
      creations.set(id, item);
      return { item, submission: item, deployment: null, notice: '' };
    });
    function ProfileUpload() {
      const [target, setTarget] = useState<HtmlCommunityItem | null>(original);
      return <WorkspaceUploadDialog open updatingItem={target} onShareAnother={() => setTarget(null)}
        onClose={() => {}} onUploaded={() => {}} onOpenProfile={() => {}} />;
    }
    await act(async () => {
      root = createRoot(container);
      root.render(<I18nProvider locale="en"><ProfileUpload /></I18nProvider>);
    });
    const click = async (label: string) => {
      const button = Array.from(document.body.querySelectorAll('button')).find(btn => btn.textContent?.includes(label));
      expect(button, label).toBeDefined();
      await act(async () => { button!.click(); });
    };
    const publish = async () => {
      await click('Paste HTML');
      await click('Load sample page');
      await click('Continue to Publish');
      await click(document.body.textContent?.includes('Publish New Version') ? 'Publish New Version' : 'Publish Now');
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 450)); });
    };
    await publish();
    expect(upload.mock.calls[0]?.[0].updateSubmissionId).toBe(original.id);
    const updated = creations.get(original.id);
    const header = () => document.body.querySelector('.om-html-upload-header')?.textContent;
    expect(header()).toContain('Published successfully');
    expect(header()).not.toContain('Replace the bundle or HTML');
    await click('Share another');
    expect(header()).toContain('Share Your Creation');
    expect(header()).toContain('Turn any webpage into a shareable link in seconds');
    await publish();
    expect(upload).toHaveBeenCalledTimes(2);
    expect(upload.mock.calls[1]![0]).not.toHaveProperty('updateSubmissionId');
    expect(creations.get(original.id)).toBe(updated);
    expect(creations.size).toBe(2);
  });

  it('shows available upload sources and describes private access for the owner', async () => {
    await act(async () => {
      root = createRoot(container);
      root.render(<I18nProvider locale="en">
        <WorkspaceUploadDialog open onClose={() => {}} onUploaded={() => {}} onOpenProfile={() => {}} />
      </I18nProvider>);
    });
    const click = async (label: string) => {
      const button = Array.from(document.body.querySelectorAll('button')).find(btn => btn.textContent?.includes(label));
      expect(button, label).toBeDefined();
      await act(async () => { button!.click(); });
    };
    expect(document.body.textContent).not.toContain('My Projects');
    await click('Paste HTML');
    await click('Load sample page');
    await click('Continue to Publish');
    await click('Private · Only you');
    expect(document.body.textContent).toContain('Only you can view this creation.');
    expect(document.body.textContent).toContain('Private hosting is included in Plus.');
  });

  it('declines legacy local previews before sending a request', async () => {
    const send = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected request'));
    await expect(htmlCommunityClient.uploadAndDeploy({ allowLocalFallback: true, htmlContent: '<main>Preview</main>' }))
      .rejects.toMatchObject({ code: 'LOCAL_PREVIEW_ONLY' });
    expect(send).not.toHaveBeenCalled();
  });

  it('keeps the draft preview on device before publication and after a sign-in prompt', async () => {
    const upload = vi.spyOn(htmlCommunityClient, 'uploadAndDeploy')
      .mockRejectedValue(new HtmlCommunityApiError('Authentication required', 401, 'UNAUTHORIZED'));
    await act(async () => {
      root = createRoot(container);
      root.render(
        <I18nProvider locale="en">
          <WorkspaceUploadDialog open initialHtml="<!doctype html><title>Sample</title><main>Example</main>"
            onClose={() => {}} onUploaded={() => {}} onOpenProfile={() => {}} />
        </I18nProvider>,
      );
    });
    const button = (label: string) => Array.from(document.body.querySelectorAll('button')).find(btn => btn.textContent?.includes(label));
    await act(async () => { button('Continue to Publish')!.click(); });
    await act(async () => { document.querySelectorAll('summary').forEach(el => {
      if (el.textContent?.includes('Live cover preview')) el.click();
    }); });
    expect(document.querySelector('iframe[srcdoc]')).not.toBeNull();
    await act(async () => {
      button('Save local preview')?.click();
      await new Promise(resolve => setTimeout(resolve, 60));
    });
    expect(upload).not.toHaveBeenCalled();
    await act(async () => {
      button('Publish Now')!.click();
      await new Promise(resolve => setTimeout(resolve, 60));
    });
    expect(document.body.querySelector('.om-html-step2-error-bar [role="alert"]')?.textContent).toContain('Sign in to deploy to Cloud.');
    expect(document.body.textContent).not.toContain('Authentication required');
    expect(document.body.querySelector('.om-html-step2-form [role="alert"]')).toBeNull();
    expect(button('Sign in to Cloud')).toBeDefined();
    expect(button('Save local preview')).toBeUndefined();
    expect(upload).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])('shows the public copy notice only when enabled (%s)', async enabled => {
    const meta = document.createElement('meta');
    meta.name = 'html-community-seo';
    meta.content = 'enabled';
    if (enabled) document.head.append(meta);
    try {
      await act(async () => {
        root = createRoot(container);
        root.render(
          <I18nProvider locale="en">
            <HtmlCommunityUploadDialog open initialFiles={[new File(['<title>Orbit</title>'], 'index.html', { type: 'text/html' })]}
              onClose={() => {}} onUploaded={() => {}} onOpenProfile={() => {}} />
          </I18nProvider>,
        );
        await flushMicrotasks(12);
      });
      expect(document.body.textContent).toContain('Publish & Get Link');
      expect(document.body.textContent?.includes('generate search descriptions')).toBe(enabled);
      expect(document.body.textContent?.includes('may appear on the work page')).toBe(enabled);
    } finally {
      meta.remove();
    }
  });

  it('offers only the author preview after a private upload', async () => {
    const item = {
      ...makeDeployedItem(), id: 'sub-private', visibility: 'private' as const, snapshotRevision: 'first', entryPath: 'index.html',
      preflight: { ok: true, warnings: [], autoScore: 90, checkedAt: 1, fileCount: 1, totalBytes: 9 },
    };
    const url = 'https://preview.example.org/html-review/author?state=example';
    const issue = vi.spyOn(htmlCommunityClient, 'createAuthorPreview').mockResolvedValue({ url });
    const tab = { opener: window, location: { replace: vi.fn() } };
    vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    const render = (value: typeof item) => act(async () => root!.render(
      <I18nProvider initialLocale="en">
        <HtmlUploadResultPanel item={value} nextVersionNum={null} resultPreview={{ src: null, srcDoc: null }}
          coverTab="desktop" onSelectCoverTab={() => {}} onFireConfetti={() => {}} onViewProfile={() => {}} />
      </I18nProvider>,
    ));
    root = createRoot(container);
    await render(item);
    expect(container.textContent).not.toMatch(/Copy|Share|Scan on your phone/);
    expect(container.querySelector('a, .om-html-qr-card')).toBeNull();
    await act(async () => container.querySelector<HTMLButtonElement>('.om-html-link-box button')!.click());
    expect(issue).toHaveBeenCalledWith(item.id);
    expect(tab.location.replace).toHaveBeenCalledWith(url);
    await render({ ...item, snapshotRevision: '' });
    expect(container.textContent).toContain('Copy link');
  });

  it.each(['public', 'unlisted'] as const)('waits for server approval before showing %s links or previews', async visibility => {
    const item = { ...makeDeployedItem(), visibility, moderationStatus: 'pending' as const };
    vi.spyOn(htmlCommunityClient, 'uploadAndDeploy').mockResolvedValue({
      item, submission: item, deployment: null, notice: 'Live share link is active now.',
    });
    const onNotify = vi.fn();
    await act(async () => {
      root = createRoot(container);
      root.render(<I18nProvider initialLocale="zh-CN">
        <HtmlCommunityUploadDialog open initialHtml="<!doctype html><title>Sample</title><main>Example</main>"
          onNotify={onNotify} onClose={() => {}} onUploaded={() => {}} onOpenProfile={() => {}} />
      </I18nProvider>);
    });
    for (const label of ['下一步', '一键发布并拿链接']) {
      await act(async () => {
        Array.from(document.querySelectorAll('button')).find(b => b.textContent === label)!.click();
        await new Promise(resolve => setTimeout(resolve, 400));
      });
    }
    const panel = document.querySelector('.om-html-upload-popup[data-step="3"]')!;
    expect(panel.textContent).toContain('审核通过后才能访问');
    expect(panel.textContent).not.toMatch(/已上线|立即体验|复制链接|撒花分享/);
    expect(panel.querySelector('iframe, a, .om-html-qr-card, .om-html-live-beacon')).toBeNull();
    expect(onNotify).not.toHaveBeenCalled();
  });

  it('surfaces deploy errors in the top Step 2 Alert without firing a duplicate toast', async () => {
    const onNotify = vi.fn();
    vi.spyOn(htmlCommunityClient, 'uploadAndDeploy')
      .mockRejectedValue(new HtmlCommunityApiError('index.html contains a password input field.', 400, 'SAFETY_CHECK_FAILED'));
    await act(async () => {
      root = createRoot(container);
      root.render(
        <I18nProvider locale="en">
          <WorkspaceUploadDialog
            open
            initialHtml="<!doctype html><title>Sample</title><main>Example</main>"
            onClose={() => {}}
            onUploaded={() => {}}
            onOpenProfile={() => {}}
            onNotify={onNotify}
          />
        </I18nProvider>,
      );
    });
    const button = (label: string) => Array.from(document.body.querySelectorAll('button')).find(btn => btn.textContent?.includes(label));
    await act(async () => { button('Continue to Publish')!.click(); });
    await act(async () => {
      button('Publish Now')!.click();
      await new Promise(resolve => setTimeout(resolve, 60));
    });
    const errorBar = document.body.querySelector('.om-html-step2-error-bar [role="alert"]');
    expect(errorBar).not.toBeNull();
    expect(errorBar!.textContent).toContain('password input field');
    // The popup uses the preceding alert as its positioning anchor on short screens.
    expect(document.body.querySelector('.om-html-step2-error-bar ~ .om-html-upload-popup')).not.toBeNull();
    expect(onNotify).not.toHaveBeenCalled();
  });

  it('animates step connector, launches full-viewport confetti, and fires share confetti on Copy link', async () => {
    vi.spyOn(htmlCommunityClient, 'uploadAndDeploy').mockResolvedValue({
      item: makeDeployedItem(),
      deployment: null,
      notice: 'Deployed to cloud. Live share link is active now.',
    });

    const originalMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query.includes('prefers-reduced-motion'),
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }));

    try {
      await act(async () => {
        root = createRoot(container);
        root.render(
          <I18nProvider locale="en">
            <WorkspaceUploadDialog
              open
              onClose={() => {}}
              onUploaded={() => {}}
              onOpenProfile={() => {}}
            />
          </I18nProvider>,
        );
        await flushMicrotasks();
      });

      // Step 1 shows radar-wrapped drop medallion
      expect(document.body.querySelector('.om-html-drop-medallion-wrap')).not.toBeNull();

      // Switch to Paste HTML and advance to Step 2
      const pasteTab = Array.from(document.body.querySelectorAll('button')).find(btn => btn.textContent?.includes('Paste HTML'));
      expect(pasteTab).toBeDefined();
      await act(async () => {
        pasteTab!.click();
        await flushMicrotasks();
      });

      const sampleBtn = Array.from(document.body.querySelectorAll('button')).find(btn => btn.textContent?.includes('Load sample page'));
      expect(sampleBtn).toBeDefined();
      await act(async () => {
        sampleBtn!.click();
        await flushMicrotasks();
      });

      const continueBtn = Array.from(document.body.querySelectorAll('button')).find(btn => btn.textContent?.includes('Continue to Publish'));
      expect(continueBtn).toBeDefined();
      await act(async () => {
        continueBtn!.click();
        await flushMicrotasks();
      });

      // Step 2: first stepper connector fills and full-viewport micro confetti canvas mounts
      const filledConnectors = document.body.querySelectorAll('.om-html-upload-step-line-fill[data-filled="true"]');
      expect(filledConnectors.length).toBe(1);
      expect(document.body.querySelector('canvas.om-html-confetti-viewport[data-mode="micro"]')).not.toBeNull();

      // Publish & reach Step 3 celebration
      const publishBtn = Array.from(document.body.querySelectorAll('button')).find(btn => btn.textContent?.includes('Publish Now'));
      expect(publishBtn).toBeDefined();
      await act(async () => {
        publishBtn!.click();
        await new Promise(resolve => setTimeout(resolve, 60));
        await flushMicrotasks(12);
      });

      // Step 3 celebration hides the top stepper bar and renders full-viewport celebrate confetti, sheen, and Save QR
      expect(document.body.querySelector('.om-html-upload-steps')).toBeNull();
      const header = document.body.querySelector('.om-html-upload-header');
      expect(header?.querySelector('h2')?.textContent).toBe('Published successfully');
      expect(header?.textContent).toContain('Free cloud hosting');
      expect(header?.textContent).not.toContain('Turn any webpage into a shareable link in seconds');
      expect(document.body.querySelector('canvas.om-html-confetti-viewport[data-mode="celebrate"]')).not.toBeNull();
      expect(document.body.querySelector('.om-html-cover-sheen')).not.toBeNull();
      expect(document.body.querySelector('.om-html-live-beacon')).not.toBeNull();
      expect(document.body.querySelector('.om-html-celebrate-hero button')).toBeNull();
      expect(document.body.querySelector('.om-html-holo-card .om-html-link-url-row')).not.toBeNull();

      const saveQrBtn = Array.from(document.body.querySelectorAll('button')).find(btn => btn.textContent?.includes('Save QR'));
      expect(saveQrBtn).toBeDefined();

      // Profile link sits directly above the QR card; the footer groups Share another before Done
      const qrCard = document.body.querySelector('.om-html-qr-card');
      expect(qrCard?.previousElementSibling?.textContent).toContain('View in My Profile');
      const footerButtons = Array.from(document.body.querySelectorAll('.om-html-upload-footer button'));
      expect(footerButtons.map(btn => btn.textContent?.trim())).toEqual(['Share another', 'Done']);

      // Clicking Copy link triggers clipboard write, confirms on the button, and fires share confetti
      const copyBtn = document.body.querySelector<HTMLButtonElement>('.om-html-link-url-row button[aria-label="Copy link"]');
      expect(copyBtn).not.toBeNull();
      expect(document.body.textContent).not.toContain('Copy embed code');
      await act(async () => {
        copyBtn!.click();
        await flushMicrotasks();
      });

      expect(clipboardWrite).toHaveBeenCalledWith('https://open-design.app/artifact/proj-1/slug-1');
      expect(copyBtn!.getAttribute('aria-label')).toBe('Copied');
      expect(document.body.querySelector('canvas.om-html-confetti-viewport[data-mode="share"]')).not.toBeNull();
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });

  async function openWithFile(file: File) {
    await act(async () => {
      root = createRoot(container);
      root.render(
        <I18nProvider locale="en">
          <WorkspaceUploadDialog open initialFiles={[file]} onClose={() => {}} onUploaded={() => {}} onOpenProfile={() => {}} />
        </I18nProvider>,
      );
    });
  }

  it.each([
    ['index.html', false],
    ['site.zip', false],
    ['site/index.html', true],
  ] as const)('opens the correct replacement picker for a dropped %s', async (path, folder) => {
    const file = new File(['<!doctype html><title>Demo</title>'], path.split('/').pop()!);
    Object.defineProperty(file, 'webkitRelativePath', { value: path });
    await openWithFile(file);
    const source = document.body.querySelector('.om-html-step2-source')!;
    const pickFiles = vi.spyOn(source.querySelector<HTMLInputElement>('input[accept]')!, 'click').mockImplementation(() => {});
    const pickFolder = vi.spyOn(source.querySelector<HTMLInputElement>('input[webkitdirectory]')!, 'click').mockImplementation(() => {});
    const replace = Array.from(source.querySelectorAll('button')).find(btn => btn.textContent === 'Re-upload')!;
    await act(async () => { replace.click(); });
    expect(pickFiles).toHaveBeenCalledTimes(folder ? 0 : 1);
    expect(pickFolder).toHaveBeenCalledTimes(folder ? 1 : 0);
  });

  it('waits for file analysis and respects the category selected while it is running', async () => {
    const file = new File([], 'index.html');
    let finish!: (bytes: ArrayBuffer) => void;
    const pending = new Promise<ArrayBuffer>(resolve => { finish = resolve; });
    const read = vi.spyOn(file, 'arrayBuffer').mockReturnValue(pending);
    await openWithFile(file);
    const publish = document.body.querySelector<HTMLButtonElement>('.om-html-step2-publish-cta')!;
    expect(publish.disabled).toBe(true);
    const category = document.body.querySelector<HTMLButtonElement>('.om-html-cat-chip[data-category="games"]')!;
    await act(async () => {
      category.click();
      publish.click();
    });
    await act(async () => { finish(new TextEncoder().encode('<!doctype html><title>Pitch deck</title>').buffer); });
    expect(category.getAttribute('aria-pressed')).toBe('true');
    expect(publish.disabled).toBe(false);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('prunes unreferenced folder assets in Step 2 and uploads a deflated ZIP of referenced files only', async () => {
    const uploadSpy = vi.spyOn(htmlCommunityClient, 'uploadAndDeploy').mockResolvedValue({
      item: makeDeployedItem(),
      deployment: null,
      notice: 'Deployed to cloud. Live share link is active now.',
    });

    const originalMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query.includes('prefers-reduced-motion'),
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }));

    const initialFiles = [
      Object.defineProperty(
        new File(['<!doctype html><title>Pruned Folder</title><script src="./app.js"></script>'], 'index.html', { type: 'text/html' }),
        'webkitRelativePath',
        { value: 'site/index.html' },
      ),
      Object.defineProperty(
        new File(['console.log("used");'], 'app.js', { type: 'text/javascript' }),
        'webkitRelativePath',
        { value: 'site/app.js' },
      ),
      Object.defineProperty(
        new File([new Uint8Array(2048)], 'unused.png', { type: 'image/png' }),
        'webkitRelativePath',
        { value: 'site/unused.png' },
      ),
      Object.defineProperty(
        new File(['# Docs'], 'README.md', { type: 'text/markdown' }),
        'webkitRelativePath',
        { value: 'site/README.md' },
      ),
    ];

    try {
      await act(async () => {
        root = createRoot(container);
        root.render(
          <I18nProvider locale="en">
            <WorkspaceUploadDialog
              open
              initialFiles={initialFiles}
              onClose={() => {}}
              onUploaded={() => {}}
              onOpenProfile={() => {}}
            />
          </I18nProvider>,
        );
        await new Promise(resolve => setTimeout(resolve, 40));
        await flushMicrotasks(12);
      });

      const readyRows = Array.from(document.body.querySelectorAll('.om-html-ready-banner'));
      expect(readyRows.length).toBe(4);
      const summaryText = readyRows.map(el => el.textContent ?? '').join(' ');
      expect(summaryText).toContain('index.html');
      expect(summaryText).toContain('app.js');
      expect(summaryText).toContain('unused.png');
      expect(summaryText).toContain('README.md');
      expect(document.body.querySelector('.om-html-preflight-bar')?.textContent).toContain('Smart package');

      const publishBtn = Array.from(document.body.querySelectorAll('button')).find(btn => btn.textContent?.includes('Publish Now'));
      expect(publishBtn).toBeDefined();
      await act(async () => {
        publishBtn!.click();
        await new Promise(resolve => setTimeout(resolve, 60));
        await flushMicrotasks(12);
      });

      expect(uploadSpy).toHaveBeenCalledTimes(1);
      const sentPayload = uploadSpy.mock.calls[0]![0];
      expect(sentPayload.mode).toBe('zip');
      expect(typeof sentPayload.zipBase64).toBe('string');

      const zipBin = Uint8Array.from(atob(sentPayload.zipBase64!), c => c.charCodeAt(0));
      const unpacked = await readZipEntries(zipBin);
      expect([...unpacked.keys()].sort()).toEqual(['app.js', 'index.html']);
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });

  it('blocks continuing from MCP tab and never deploys stale file A after pasting B', async () => {
    const deployedItem = makeDeployedItem();
    const uploadSpy = vi.spyOn(htmlCommunityClient, 'uploadAndDeploy').mockResolvedValue({
      item: deployedItem,
      submission: deployedItem,
      deployment: null,
      notice: '',
    });
    const fileA = new File(['<!doctype html><title>File A</title><main>Payload A</main>'], 'file-a.html', { type: 'text/html' });

    await act(async () => {
      root = createRoot(container);
      root.render(
        <I18nProvider locale="en">
          <HtmlCommunityUploadDialog
            open
            initialFiles={[fileA]}
            onClose={() => {}}
            onUploaded={() => {}}
            onOpenProfile={() => {}}
          />
        </I18nProvider>,
      );
      await new Promise(resolve => setTimeout(resolve, 40));
      await flushMicrotasks(12);
    });

    const findBtn = (label: string) =>
      Array.from(document.body.querySelectorAll('button')).find(btn => btn.textContent?.includes(label));

    // Step 2 -> Back to Step 1 -> Paste HTML B
    await act(async () => { findBtn('Back')!.click(); });
    await act(async () => { findBtn('Paste HTML')!.click(); });
    const textarea = document.body.querySelector('textarea') as HTMLTextAreaElement | null;
    expect(textarea).not.toBeNull();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
      setter?.call(textarea, '<!doctype html><title>Pasted B</title><main>Payload B</main>');
      textarea!.dispatchEvent(new Event('input', { bubbles: true }));
    });

    // Switch to MCP tab: Continue to Publish must not be available
    await act(async () => { findBtn('Agent MCP')?.click(); });
    expect(findBtn('Continue to Publish')).toBeUndefined();

    // Return to Paste HTML tab, continue and publish: must deploy pasted B, never file A
    await act(async () => { findBtn('Paste HTML')!.click(); });
    await act(async () => { findBtn('Continue to Publish')!.click(); });
    await act(async () => {
      findBtn('Publish & Get Link')!.click();
      await new Promise(resolve => setTimeout(resolve, 450));
      await flushMicrotasks(12);
    });

    expect(uploadSpy).toHaveBeenCalledTimes(1);
    const payload = uploadSpy.mock.calls[0]![0];
    expect(payload.mode).toBe('html');
    expect(payload.htmlContent).toContain('Payload B');
    expect(payload.htmlContent).not.toContain('Payload A');
  });

  it('preserves manually entered title and description when replacing an uploaded HTML file', async () => {
    const deployedItem = makeDeployedItem();
    const uploadSpy = vi.spyOn(htmlCommunityClient, 'uploadAndDeploy').mockResolvedValue({
      item: deployedItem,
      submission: deployedItem,
      deployment: null,
      notice: '',
    });
    const firstFile = new File(['<!doctype html><title>first</title><main>First</main>'], 'first.html', { type: 'text/html' });
    const secondFile = new File(['<!doctype html><title>second</title><main>Second</main>'], 'second.html', { type: 'text/html' });

    await act(async () => {
      root = createRoot(container);
      root.render(
        <I18nProvider locale="en">
          <WorkspaceUploadDialog
            open
            initialFiles={[firstFile]}
            onClose={() => {}}
            onUploaded={() => {}}
            onOpenProfile={() => {}}
          />
        </I18nProvider>,
      );
      await new Promise(resolve => setTimeout(resolve, 40));
      await flushMicrotasks(12);
    });

    const moreSummary = document.body.querySelector<HTMLElement>('.om-html-upload-more summary');
    if (moreSummary) {
      await act(async () => { moreSummary.click(); });
    }
    const titleInput = document.body.querySelector<HTMLInputElement>('input.om-html-warm-input[placeholder*="title"]');
    const descInput = document.body.querySelector<HTMLInputElement>('input.om-html-warm-input[placeholder*="What does this HTML creation do"]');
    expect(titleInput).not.toBeNull();
    expect(descInput).not.toBeNull();

    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(titleInput, 'Manual Title');
      titleInput!.dispatchEvent(new Event('input', { bubbles: true }));
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(descInput, 'Manual Description');
      descInput!.dispatchEvent(new Event('input', { bubbles: true }));
    });

    // Replace the uploaded file via the hidden re-upload input
    const reuploadInput = document.body.querySelector<HTMLInputElement>('input[type="file"][accept*=".html"]');
    expect(reuploadInput).not.toBeNull();
    await act(async () => {
      Object.defineProperty(reuploadInput!, 'files', { value: [secondFile], configurable: true });
      reuploadInput!.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise(resolve => setTimeout(resolve, 40));
      await flushMicrotasks(12);
    });

    expect(titleInput!.value).toBe('Manual Title');
    expect(descInput!.value).toBe('Manual Description');

    const publishBtn = Array.from(document.body.querySelectorAll('button')).find(btn => btn.textContent?.includes('Publish Now'));
    await act(async () => {
      publishBtn!.click();
      await new Promise(resolve => setTimeout(resolve, 450));
      await flushMicrotasks(12);
    });

    expect(uploadSpy).toHaveBeenCalledTimes(1);
    expect(uploadSpy.mock.calls[0]![0].title).toBe('Manual Title');
    expect(uploadSpy.mock.calls[0]![0].description).toBe('Manual Description');
  });
});

it('offers only connection instructions to external clients', async () => {
  const { buildHtmlCommunityMcpSnippets } = await import('./htmlCommunityMcp');
  const snippets = buildHtmlCommunityMcpSnippets(null, null);
  expect(snippets.local).toBe('');
  expect(snippets.remote).toContain(snippets.endpoint);
  expect(snippets.cli).toContain(snippets.endpoint);
  expect(JSON.stringify(snippets)).not.toMatch(/opendesign_(catalog|publish)|opendesign:\/\/workflow/);
});

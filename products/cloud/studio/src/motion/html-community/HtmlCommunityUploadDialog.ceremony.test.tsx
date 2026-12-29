// @vitest-environment happy-dom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiUrl } from '../../../../shared/api-paths';
import { readZipEntries } from '../../../../shared/browser-zip';
import type { HtmlCommunityItem } from '../../../../shared/html-community';
import { I18nProvider } from '../../i18n/I18n';
import { HtmlCommunityUploadDialog } from './HtmlCommunityUploadDialog';
import { HtmlUploadResultPanel } from './HtmlUploadResultPanel';
import { HtmlCommunityApiError, htmlCommunityClient } from './htmlCommunityClient';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

  it.each(['Paste HTML', 'Agent MCP & CLI'])('replaces the file picker with %s and restores it on Back', async source => {
    await act(async () => {
      root = createRoot(container);
      root.render(<I18nProvider locale="en">
        <HtmlCommunityUploadDialog open onClose={() => {}} onUploaded={() => {}} onOpenProfile={() => {}} />
      </I18nProvider>);
    });
    const button = (label: string) => Array.from(document.querySelectorAll('button')).find(b => b.textContent === label);
    await act(async () => button(source)!.click());
    expect(document.querySelector('.om-html-drop-card')).toBeNull();
    expect(document.querySelector('.om-html-alt-divider')).toBeNull();
    if (source === 'Agent MCP & CLI') {
      const code = document.querySelector('pre')!;
      expect(code.classList.contains('om-html-mcp-code-wrap')).toBe(true);
      expect(button('Continue to Publish')).toBeUndefined();
      await act(async () => button('Copy')!.click());
      expect(clipboardWrite).toHaveBeenCalledWith(code.textContent);
    } else {
      expect(document.querySelector('.om-html-paste-preview-stage')).not.toBeNull();
      expect(button('Continue to Publish')).toBeDefined();
    }
    await act(async () => button('Back')!.click());
    expect(document.querySelector('.om-html-drop-card')).not.toBeNull();
    expect(document.querySelector('.om-html-alt-panel')).toBeNull();
  });

  it('stays on the paste step for plain text and accepts the corrected fragment immediately', async () => {
    await act(async () => {
      root = createRoot(container);
      root.render(<I18nProvider initialLocale="zh-CN">
        <HtmlCommunityUploadDialog open initialHtml="hello world not html"
          onClose={() => {}} onUploaded={() => {}} onOpenProfile={() => {}} />
      </I18nProvider>);
    });
    const dialog = document.querySelector('.om-html-upload-popup')!;
    const next = Array.from(dialog.querySelectorAll('button')).find(b => b.textContent === '下一步')!;
    await act(async () => next.click());
    expect(dialog.getAttribute('data-step')).toBe('1');
    expect(dialog.querySelector('[role="alert"]')?.textContent).toContain('至少一个有效的 HTML 标签');
    expect(dialog.querySelector('iframe')).toBeNull();
    const editor = dialog.querySelector('textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(editor, '<div></div>');
      editor.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(dialog.querySelector('[role="alert"]')).toBeNull();
    await act(async () => next.click());
    expect(dialog.getAttribute('data-step')).toBe('2');
    expect(dialog.querySelector('iframe')?.getAttribute('srcdoc')).toContain('<div></div>');
  });

  it.each([false, true])('refreshes the file title unless manually edited (%s)', async edited => {
    await act(async () => {
      root = createRoot(container);
      root.render(<I18nProvider locale="en">
        <HtmlCommunityUploadDialog open onClose={() => {}} onUploaded={() => {}} onOpenProfile={() => {}} />
      </I18nProvider>);
    });
    const choose = async (name: string) => {
      const picker = document.querySelector<HTMLInputElement>('input[type="file"][accept]')!;
      Object.defineProperty(picker, 'files', { value: [new File(['<!doctype html><main>Orbit</main>'], name, { type: 'text/html' })] });
      await act(async () => {
        picker.dispatchEvent(new Event('change', { bubbles: true }));
        await flushMicrotasks();
      });
      return document.querySelector<HTMLInputElement>('input[placeholder="Give your page a friendly title"]')!;
    };
    const title = await choose('Sunrise.html');
    expect(title.value).toBe('Sunrise');
    if (edited) {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(title, 'My title');
        title.dispatchEvent(new Event('input', { bubbles: true }));
      });
      expect(title.value).toBe('My title');
    }
    await act(async () => Array.from(document.querySelectorAll('button')).find(b => b.textContent === 'Switch file')!.click());
    expect((await choose('Sunset.html')).value).toBe(edited ? 'My title' : 'Sunset');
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
      return <HtmlCommunityUploadDialog open updatingItem={target} onShareAnother={() => setTarget(null)}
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
      await click(document.body.textContent?.includes('Publish New Version') ? 'Publish New Version' : 'Publish & Get Link');
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 450)); });
    };
    await publish();
    expect(upload.mock.calls[0]?.[0].updateSubmissionId).toBe(original.id);
    const updated = creations.get(original.id);
    await click('Share another');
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
        <HtmlCommunityUploadDialog open onClose={() => {}} onUploaded={() => {}} onOpenProfile={() => {}} />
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
      .mockRejectedValue(new HtmlCommunityApiError('Sign in to publish', 401, 'AUTH_REQUIRED'));
    await act(async () => {
      root = createRoot(container);
      root.render(
        <I18nProvider locale="en">
          <HtmlCommunityUploadDialog open initialHtml="<!doctype html><title>Sample</title><main>Example</main>"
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
      button('Publish & Get Link')!.click();
      await new Promise(resolve => setTimeout(resolve, 60));
    });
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

  it.each([
    ['en', 'Copy share link', 'Share link copied'],
    ['zh-CN', '复制分享链接', '分享链接已复制'],
  ] as const)('copies the full share URL from the result actions in %s', async (locale, label, feedback) => {
    const item = { ...makeDeployedItem(), shareUrl: '/share/html/ceremony-orbit-demo/' };
    await act(async () => {
      root = createRoot(container);
      root.render(
        <I18nProvider initialLocale={locale}>
          <HtmlUploadResultPanel
            item={item} nextVersionNum={null} resultPreview={{ src: null, srcDoc: null }}
            coverTab="desktop" onSelectCoverTab={() => {}} onFireConfetti={() => {}}
          />
        </I18nProvider>,
      );
    });
    const action = container.querySelector<HTMLButtonElement>('.om-html-share-actions button')!;
    const initialLabel = action.textContent;
    await act(async () => { action.click(); });
    expect(clipboardWrite).toHaveBeenCalledExactlyOnceWith(new URL(item.shareUrl, window.location.origin).href);
    expect(initialLabel).toBe(label);
    expect(container.querySelector('.om-html-share-momentum')?.textContent).toContain(feedback);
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
          coverTab="desktop" onSelectCoverTab={() => {}} onFireConfetti={() => {}} />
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

  it('animates step connector, launches full-viewport confetti, and activates share momentum on Copy link', async () => {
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
            <HtmlCommunityUploadDialog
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
      const publishBtn = Array.from(document.body.querySelectorAll('button')).find(btn => btn.textContent?.includes('Publish & Get Link'));
      expect(publishBtn).toBeDefined();
      await act(async () => {
        publishBtn!.click();
        await new Promise(resolve => setTimeout(resolve, 60));
        await flushMicrotasks(12);
      });

      // Step 3 celebration renders full-viewport celebrate confetti, sheen, Save QR, and unshared momentum prompt
      expect(document.body.querySelector('canvas.om-html-confetti-viewport[data-mode="celebrate"]')).not.toBeNull();
      expect(document.body.querySelector('.om-html-cover-sheen')).not.toBeNull();
      expect(document.body.querySelector('.om-html-live-beacon')).not.toBeNull();

      const saveQrBtn = Array.from(document.body.querySelectorAll('button')).find(btn => btn.textContent?.includes('Save QR'));
      expect(saveQrBtn).toBeDefined();

      const momentum = document.body.querySelector('.om-html-share-momentum');
      expect(momentum).not.toBeNull();
      expect(momentum!.getAttribute('data-shared')).toBeNull();

      // Clicking Copy link triggers clipboard write, updates momentum banner, and fires share confetti
      const copyBtn = Array.from(document.body.querySelectorAll('button')).find(btn => btn.textContent?.includes('Copy link'));
      expect(copyBtn).toBeDefined();
      expect(document.body.textContent).not.toContain('Copy embed code');
      await act(async () => {
        copyBtn!.click();
        await flushMicrotasks();
      });

      expect(clipboardWrite).toHaveBeenCalledWith('https://open-design.app/artifact/proj-1/slug-1');
      expect(momentum!.getAttribute('data-shared')).toBe('true');
      expect(momentum!.textContent).toContain('Link copied!');
      expect(document.body.querySelector('canvas.om-html-confetti-viewport[data-mode="share"]')).not.toBeNull();

      // Pop confetti button fires full celebrate burst again
      const popBtn = Array.from(document.body.querySelectorAll('button')).find(btn => btn.textContent?.includes('Pop confetti'));
      expect(popBtn).toBeDefined();
      await act(async () => {
        popBtn!.click();
        await flushMicrotasks();
      });
      expect(document.body.querySelector('canvas.om-html-confetti-viewport[data-mode="celebrate"]')).not.toBeNull();
    } finally {
      window.matchMedia = originalMatchMedia;
    }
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
            <HtmlCommunityUploadDialog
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

      const summaryText = document.body.textContent ?? '';
      expect(summaryText).toContain('Smart package: kept 2 of 4 files');
      expect(summaryText).toContain('skipped 2 unused');
      expect(summaryText).toContain('unused.png');
      expect(summaryText).toContain('README.md');

      const publishBtn = Array.from(document.body.querySelectorAll('button')).find(btn => btn.textContent?.includes('Publish & Get Link'));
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
});

it('offers only connection instructions to external clients', async () => {
  const { buildHtmlCommunityMcpSnippets } = await import('./htmlCommunityMcp');
  const snippets = buildHtmlCommunityMcpSnippets(null, null);
  expect(snippets.local).toBe('');
  expect(snippets.remote).toContain(snippets.endpoint);
  expect(snippets.cli).toContain(snippets.endpoint);
  expect(JSON.stringify(snippets)).not.toMatch(/opendesign_(catalog|publish)|opendesign:\/\/workflow/);
});

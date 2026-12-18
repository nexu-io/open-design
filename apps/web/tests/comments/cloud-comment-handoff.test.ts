// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildDesignCommentBatchHandoff,
  captureCloudPreviewPng,
  estimatePngDataUrlBytes,
  isCloudCommentStale,
  MAX_CLOUD_COMMENT_BATCH_IDS,
  MAX_CLOUD_COMMENT_POINTS_PER_MARK,
  MAX_CLOUD_COMMENT_TOTAL_POINTS,
  readCloudCommentAnchorMeta,
  resolveCloudCommentPreviewUrl,
  sanitizePenMarks,
} from '../../src/comments/cloud-comment-handoff';
import { installWorkbenchHost, type WorkbenchHost } from '../../src/platform/hosted-runtime';
import type { DesignCommentRecord } from '../../src/providers/design-cloud-client';

afterEach(() => {
  installWorkbenchHost(undefined as unknown as WorkbenchHost);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function makeComment(overrides: Partial<DesignCommentRecord> = {}): DesignCommentRecord {
  const commentId = overrides.commentId ?? 'c-1';
  return {
    projectId: 'proj-1',
    commentId,
    authorMemberId: 'm-1',
    authorAppUserId: 'u-1',
    authorDisplayName: 'Ada',
    filePath: 'index.html',
    anchor: {
      selector: '#hero',
      elementId: 'hero',
      label: 'Hero Title',
      position: { x: 10, y: 20, width: 300, height: 60 },
    },
    body: 'Increase heading contrast',
    status: 'open',
    shelfRevision: '2',
    sourceRevision: '2',
    hasPreview: true,
    previewUrl: `/api/design/projects/proj-1/comments/${commentId}/preview?workspaceId=ws-1`,
    isStale: false,
    createdAt: '2026-12-17T08:00:00Z',
    updatedAt: '2026-12-17T08:00:00Z',
    canManage: true,
    ...overrides,
  };
}

describe('cloud-comment-handoff protocol helpers (WP3)', () => {
  it('builds DesignCommentBatchHandoff with anchor, unresolved-only filtering, drawing summary, conditional previewUrl, and trailing-slash-safe MFE prefix', () => {
    installWorkbenchHost({
      apiPrefix: '/apps/design/',
      assetPrefix: '/apps/design/__od_frame',
      snapshot: {
        locale: 'en',
        locales: ['en'],
        tokens: {},
        account: { state: 'authenticated' },
      },
      subscribe: () => () => {},
      setLocale: () => {},
      signIn: () => {},
      openSettings: () => {},
      setLeaveGuard: () => {},
    } as never);

    const openRow = makeComment({ commentId: 'c-open', sourceRevision: '1', shelfRevision: '1' });
    const drawingRow = makeComment({
      commentId: 'c-draw',
      status: 'pending_review',
      body: 'Adjust curve',
      anchor: {
        selector: 'body',
        annotation: { marks: [{ kind: 'pen', points: [{ x: 0.1, y: 0.2 }, { x: 0.4, y: 0.5 }] }] },
        region: { x: 40, y: 80, width: 120, height: 44 },
        label: 'Draw (1)',
      },
    });
    const textOnlyRow = makeComment({
      commentId: 'c-text',
      body: 'Overall palette looks warm',
      filePath: '',
      anchor: {},
      hasPreview: false,
    });
    const resolvedRow = makeComment({ commentId: 'c-done', status: 'resolved' });

    const handoff = buildDesignCommentBatchHandoff({
      workspaceId: 'ws-1',
      projectId: 'proj-1',
      projectRevision: '3',
      comments: [openRow, drawingRow, textOnlyRow, resolvedRow],
      selectedIds: ['c-open', 'c-draw', 'c-text', 'c-done'],
    });

    expect(handoff).not.toBeNull();
    expect(handoff!.kind).toBe('design_comment_batch_handoff');
    expect(handoff!.commentIds).toEqual(['c-open', 'c-draw', 'c-text']);
    expect(handoff!.items[0]).toMatchObject({
      commentId: 'c-open',
      isStale: true,
      selector: '#hero',
      anchor: openRow.anchor,
      previewUrl: '/apps/design/api/design/projects/proj-1/comments/c-open/preview?workspaceId=ws-1',
    });
    expect(handoff!.items[1]!.anchor).toEqual(drawingRow.anchor);
    // Pure text-only comment without visual anchor omits previewUrl
    expect(handoff!.items[2]!.previewUrl).toBeUndefined();
    expect(handoff!.prompt).toContain('[based on earlier revision]');
    expect(handoff!.prompt).toContain('[1 drawing mark(s)]');
    expect(handoff!.prompt).not.toContain('c-done');
  });

  it('caps batch handoff at MAX_CLOUD_COMMENT_BATCH_IDS (50)', () => {
    const comments = Array.from({ length: 65 }, (_, i) => makeComment({ commentId: `c-${i}` }));
    const handoff = buildDesignCommentBatchHandoff({
      workspaceId: 'ws-1',
      projectId: 'proj-1',
      projectRevision: '2',
      comments,
      selectedIds: comments.map(c => c.commentId),
    });
    expect(handoff!.commentIds).toHaveLength(MAX_CLOUD_COMMENT_BATCH_IDS);
  });

  it('strictly blocks backslash, protocol-relative, external, traversal, and arbitrary same-origin paths in preview URLs', () => {
    for (const bad of [
      'https://evil.example/track.png',
      '//evil.example/track.png',
      '/\\evil.example/track.png',
      '\\\\evil.example/track.png',
      '/auth/logout',
      '/api/design/projects/proj-1/comments/../evil/preview',
      '/api/design/projects/proj-1/file?filePath=index.html',
      '/api/design/projects/proj-1/comments/c-1/preview\u007f',
    ]) {
      expect(resolveCloudCommentPreviewUrl(makeComment({ previewUrl: bad })), `reject ${bad}`).toBeUndefined();
    }

    const withoutUrl = makeComment({ previewUrl: undefined });
    const built = resolveCloudCommentPreviewUrl(withoutUrl, {
      buildCommentPreviewUrl: (pid, cid) => `/api/design/projects/${pid}/comments/${cid}/preview?workspaceId=ws-1`,
    });
    expect(built).toBe('/api/design/projects/proj-1/comments/c-1/preview?workspaceId=ws-1');
  });

  it('detects stale revisions, enforces exact <= 512 per-stroke and <= 1500 total point budgets, and measures PNG bytes', () => {
    expect(isCloudCommentStale({ isStale: false, sourceRevision: '2', shelfRevision: '2' }, '5')).toBe(true);
    expect(isCloudCommentStale({ isStale: false, sourceRevision: '5', shelfRevision: '5' }, '5')).toBe(false);
    expect(isCloudCommentStale({ isStale: true, sourceRevision: '5', shelfRevision: '5' }, '5')).toBe(true);

    const meta = readCloudCommentAnchorMeta(makeComment({
      anchor: {
        scroll: { x: 10, y: 240 },
        viewport: { width: 1280, height: 800 },
        annotation: { marks: [{ kind: 'pen', points: [{ x: 0.1, y: 0.2 }, { x: 0.3, y: 0.4 }] }] },
      },
    }));
    expect(meta.hasMarks).toBe(true);
    expect(meta.scroll).toEqual({ x: 10, y: 240 });

    const hugeStroke = Array.from({ length: 2000 }, (_, i) => ({ x: i / 1500, y: -0.2 + i / 1500 }));
    const multiStrokes = Array.from({ length: 10 }, () => ({ kind: 'pen' as const, points: hugeStroke }));
    const sanitized = sanitizePenMarks(multiStrokes);
    let total = 0;
    for (const s of sanitized) {
      expect(s.points.length).toBeLessThanOrEqual(MAX_CLOUD_COMMENT_POINTS_PER_MARK);
      expect(s.points.every(pt => pt.x >= 0 && pt.x <= 1 && pt.y >= 0 && pt.y <= 1)).toBe(true);
      total += s.points.length;
    }
    expect(total).toBeLessThanOrEqual(MAX_CLOUD_COMMENT_TOTAL_POINTS);
    // Total serialized JSON stays well under WP1's 64 KB limit
    expect(JSON.stringify({ annotation: { marks: sanitized } }).length).toBeLessThan(60 * 1024);

    expect(estimatePngDataUrlBytes('data:image/png;base64,AAAA')).toBe(3);
    expect(estimatePngDataUrlBytes('data:image/svg+xml;base64,AAAA')).toBe(Number.POSITIVE_INFINITY);
  });

  it('OPEND-7719 preserves local styles in cascade order, scroll and the original body transform without fetching assets', async () => {
    const doc = document.implementation.createHTMLDocument();
    Object.defineProperty(doc, 'URL', { value: 'about:srcdoc' });
    doc.head.innerHTML = '<link rel="stylesheet" href="blob:http://localhost/portfolio">' +
      '<style>h1 { margin: 4px } p { background: image-set("https://evil.example/tracker" 1x) }</style>' +
      '<link rel="stylesheet" href="https://evil.example/theme.css">';
    doc.body.innerHTML = '<main><h1>Selected work</h1></main>';
    doc.body.style.transform = 'translateY(7px)';
    doc.documentElement.setAttribute('onload', 'bad()');
    doc.body.setAttribute('style', doc.body.style.cssText + '; background: url(https://evil.example/a)');
    const sheet = new CSSStyleSheet();
    sheet.insertRule('main { margin: 12vh auto; padding: 2rem; font: 1.25rem system-ui; background: url(https://evil.example/b) }');
    sheet.insertRule('@media (min-width: 800px) { main { color: red; background: url(https://evil.example/c) } }');
    const link = doc.querySelector('link')!;
    Object.defineProperty(link, 'sheet', { value: sheet });
    const inline = new CSSStyleSheet();
    inline.insertRule('h1 { margin: 4px }');
    inline.insertRule('p { background: image-set("https://evil.example/tracker" 1x) }');
    Object.defineProperty(doc.querySelector('style')!, 'sheet', { value: inline });
    const iframe = { contentDocument: doc, clientWidth: 940, clientHeight: 597,
      contentWindow: { scrollX: 12, scrollY: 64 } } as HTMLIFrameElement;
    let svg = '';
    vi.stubGlobal('Image', class {
      onload?: () => void;
      set src(url: string) { svg = decodeURIComponent(url); this.onload?.(); }
    });
    const ctx = { drawImage: vi.fn(), save: vi.fn(), restore: vi.fn(), fillRect: vi.fn(), strokeRect: vi.fn() };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,AAAA');
    const box = { x: 25, y: 116, width: 255, height: 75 };
    expect(await captureCloudPreviewPng(iframe, { box })).toBeTruthy();
    expect(svg).toMatch(/margin: 12vh auto.*padding: 2rem.*margin: 4px/s);
    expect(svg).toMatch(/@media.*color: red/s);
    expect(svg).toContain('translateY(7px)');
    expect(svg).toContain('x="-12" y="-64"');
    expect(svg).not.toMatch(/<link|evil.example|blob:|onload=|image-set/i);
    expect(ctx.strokeRect).toHaveBeenCalledWith(25 * (880 / 940), 116 * (559 / 597), 255 * (880 / 940), 75 * (559 / 597));
    expect(doc.querySelector('link')).toBe(link);
    expect(sheet.cssRules[0]!.cssText).toContain('evil.example');

    vi.mocked(HTMLCanvasElement.prototype.toDataURL).mockReturnValue('data:image/png;base64,' + 'A'.repeat(700_000));
    expect(await captureCloudPreviewPng(iframe, { box })).toBeUndefined();
    expect(ctx.drawImage).toHaveBeenCalledTimes(3);
  });

  it('rejects opaque and over-budget stylesheets before rasterization', async () => {
    const doc = document.implementation.createHTMLDocument();
    Object.defineProperty(doc, 'URL', { value: 'about:srcdoc' });
    doc.head.innerHTML = '<link rel="stylesheet" href="style.css">';
    const iframe = { contentDocument: doc } as HTMLIFrameElement;
    const image = vi.fn();
    vi.stubGlobal('Image', image);
    const link = doc.querySelector('link')!;
    for (const sheet of [
      { get cssRules() { throw new DOMException('opaque', 'SecurityError'); } },
      { cssRules: [{ type: CSSRule.STYLE_RULE, cssText: 'a'.repeat(1_500_001) }] },
    ]) {
      Object.defineProperty(link, 'sheet', { configurable: true, value: sheet });
      expect(await captureCloudPreviewPng(iframe)).toBeUndefined();
    }
    expect(image).not.toHaveBeenCalled();
  });

  it('captureCloudPreviewPng enforces about:srcdoc guard, strips scripts/handlers/external imgs, and falls back gracefully', async () => {
    // 1. Non-about:srcdoc iframe is strictly rejected
    const badIframe = document.createElement('iframe');
    const badDoc = new DOMParser().parseFromString('<html><body><p>Hi</p></body></html>', 'text/html');
    Object.defineProperty(badDoc, 'URL', { value: 'https://host.example/app', configurable: true });
    Object.defineProperty(badIframe, 'contentDocument', { value: badDoc, configurable: true });
    expect(await captureCloudPreviewPng(badIframe)).toBeUndefined();

    // 2. Valid about:srcdoc iframe strips scripts, on* handlers, SVG data URLs, and external imgs before SVG encoding
    const goodIframe = document.createElement('iframe');
    const goodDoc = new DOMParser().parseFromString(
      '<html><body><script>alert(1)</script><div onclick="evil()" data-od-visual-outline="hover"></div>' +
      '<img src="https://evil.example/a.png" /><img src="data:image/svg+xml;base64,PHN2Zz4=" /><h1 id="t">Safe</h1></body></html>',
      'text/html',
    );
    Object.defineProperty(goodDoc, 'URL', { value: 'about:srcdoc', configurable: true });
    Object.defineProperty(goodIframe, 'contentDocument', { value: goodDoc, configurable: true });

    let capturedSvgSrc = '';
    let clearedOnError = false;
    class MockImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(val: string) {
        if (val) {
          capturedSvgSrc = val;
          queueMicrotask(() => this.onerror?.());
        } else {
          clearedOnError = true;
        }
      }
    }
    vi.stubGlobal('Image', MockImage);

    const res = await captureCloudPreviewPng(goodIframe);
    expect(res).toBeUndefined();
    expect(clearedOnError).toBe(true);
    const decodedSvg = decodeURIComponent(capturedSvgSrc.replace(/^data:image\/svg\+xml;charset=utf-8,/, ''));
    expect(decodedSvg).toContain('Safe');
    expect(decodedSvg).not.toContain('<script');
    expect(decodedSvg).not.toContain('onclick');
    expect(decodedSvg).not.toContain('data-od-visual-outline');
    expect(decodedSvg).not.toContain('evil.example');
    expect(decodedSvg).not.toContain('data:image/svg+xml');
  });
});

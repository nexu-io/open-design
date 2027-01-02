// @vitest-environment happy-dom
import { Blob as NodeBlob } from 'node:buffer';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  buildInteractivePreviewSrcDoc,
  buildStaticPreviewSrcDoc,
  fitFixedDeckStageInDoc,
  projectScripts,
  renderPreviewMarkup,
  STATIC_PREVIEW_STYLE_ATTR,
  stripDocumentCspMetas,
} from '../../../packages/opendesign-studio/src/components/cloud/preview-stylesheets';
import { previewScreenshotGeometry, requestPreviewScreenshot, visiblePreviewRect } from '../../../packages/opendesign-studio/src/components/cloud/preview-screenshot';
import { CloudSpeakerNotes, type DirtySpeakerNotesMap } from '../../../packages/opendesign-studio/src/components/cloud/CloudSpeakerNotes';
import {
  installWorkbenchHost,
  workbenchHost,
  type WorkbenchHost,
} from '../../../packages/opendesign-studio/src/platform/hosted-runtime';
import { I18nProvider } from '../i18n/I18n';
import { OpenDesignToolbarProvider } from './openDesignToolbar';
import { CloudWorkspace, preloadCloudProjectSession } from '../../../packages/opendesign-studio/src/components/cloud/CloudWorkspace';
import { OpenDesignLocaleProvider } from '../../../packages/opendesign-studio/src/i18n';
import { OpenDesignRouterProvider } from '../../../packages/opendesign-studio/src/router';
import { createDesignCloudClient } from '../../../packages/opendesign-studio/src/providers/design-cloud-client';
import {
  collectPreviewSlideElements,
  estimateHtmlSlideCount,
  extractSpeakerNotesFromHtml,
  focusPreviewSlide,
  sourcesDifferOnlyInSpeakerNotes,
  upsertSpeakerNotesInHtml,
} from '../../../packages/opendesign-studio/src/runtime/speaker-notes';
import { hasVisibleBodyContent, isVisualOutlineNode } from '../../../packages/opendesign-studio/src/edit-mode/cloud-visual-engine';
import { bytesToPreviewAssetUrl } from '../../../packages/opendesign-studio/src/components/cloud/usePreviewAssets';
import { rewriteProjectAssetRefsToRawUrls } from '../../../packages/opendesign-studio/src/components/file-viewer-preview-assets';

const activeRoots: Array<{ root: Root; container: HTMLElement }> = [];
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(() => preloadCloudProjectSession());

afterEach(async () => {
  vi.unstubAllGlobals();
  while (activeRoots.length > 0) {
    const entry = activeRoots.pop()!;
    await act(async () => {
      entry.root.unmount();
    });
    entry.container.remove();
  }
});

async function flushUi(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await new Promise(resolve => setTimeout(resolve, 0));
  });
}

function setTextareaValue(textarea: HTMLTextAreaElement, value: string): void {
  const descriptor = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value');
  descriptor?.set?.call(textarea, value);
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
  textarea.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('OPEND-7955 static scriptless preview visibility', () => {
  const policy = "default-src 'none'; style-src 'unsafe-inline' blob:; img-src data: blob:; font-src data: blob:; base-uri 'none'";

  it('injects static reveal fallback CSS without relaxing CSP or mutating source HTML', () => {
    const sourceHtml = [
      '<!doctype html><html><head><style>',
      '.reveal { opacity: 0; transform: translateY(18px); filter: blur(6px); }',
      '.reveal.is-in { opacity: 1; transform: none; filter: none; }',
      '</style></head><body>',
      '<section class="wrap hero reveal"><h1>Calmer infrastructure</h1></section>',
      '<script>document.querySelectorAll(".reveal").forEach(el => el.classList.add("is-in"));</script>',
      '</body></html>',
    ].join('\n');

    const srcDoc = buildStaticPreviewSrcDoc(sourceHtml, policy);
    expect(srcDoc).toContain(`<meta http-equiv="Content-Security-Policy" content="${policy}">`);
    expect(srcDoc).toContain(`<style ${STATIC_PREVIEW_STYLE_ATTR}="1">`);
    expect(srcDoc).toContain('html:root body .reveal');
    expect(srcDoc).toContain('html:root body [data-reveal]');
    // Ensure style is injected right before </body>, after author styles, without !important.
    const styleIdx = srcDoc.indexOf(`<style ${STATIC_PREVIEW_STYLE_ATTR}="1">`);
    const bodyCloseIdx = srcDoc.indexOf('</body>');
    expect(styleIdx).toBeGreaterThan(srcDoc.indexOf('</style>'));
    expect(styleIdx).toBeLessThan(bodyCloseIdx);
    const injectedStyle = srcDoc.slice(styleIdx, bodyCloseIdx);
    expect(injectedStyle).not.toContain('!important');
  });

  it('ignores </body> tokens inside script strings when inserting static preview CSS', () => {
    const sourceHtml = '<html><head></head><body><script>const s = "</body>";</script><main class="reveal">Hi</main></body></html>';
    const srcDoc = buildStaticPreviewSrcDoc(sourceHtml, policy);
    const styleIdx = srcDoc.indexOf(`<style ${STATIC_PREVIEW_STYLE_ATTR}="1">`);
    expect(styleIdx).toBeGreaterThan(srcDoc.indexOf('</main>'));
    expect(styleIdx).toBeLessThan(srcDoc.lastIndexOf('</body>'));
  });

  it('neutralizes executable script tags in static srcdoc previews without shifting DOM positions or touching data scripts', () => {
    const sourceHtml = [
      '<html><head>',
      '<script type="application/json" id="seed">{"a":1}</script>',
      '<script type="module" src="./app.js"></script>',
      '</head><body>',
      '<script>window.__ran = true;</script>',
      '<main class="reveal">Hi</main>',
      '</body></html>',
    ].join('');
    const srcDoc = buildStaticPreviewSrcDoc(sourceHtml, policy);
    expect(srcDoc).toContain('<script type="application/json" id="seed">{"a":1}</script>');
    expect(srcDoc).toContain('<script type="text/plain" data-od-static-script="1">window.__ran = true;</script>');
    expect(srcDoc).not.toContain('src="./app.js"');
    expect(srcDoc).toContain('<script type="text/plain" data-od-static-script="1"></script>');
  });

  it('marks the injected static preview style element as non-visual-editable', () => {
    const styleEl = document.createElement('style');
    styleEl.setAttribute(STATIC_PREVIEW_STYLE_ATTR, '1');
    expect(isVisualOutlineNode(styleEl)).toBe(true);
  });
});

describe('OPEND-7956 speaker notes slide count and preview synchronization', () => {
  it('counts whole slide class tokens and ignores slide-chrome / slide-inner helpers', () => {
    const html = [
      '<html><head><style>.slide { height: 100vh; }</style></head><body>',
      '<div class="deck">',
      '  <section class="slide paper"><div class="slide-chrome">1</div><div class="slide-inner">A</div></section>',
      '  <section class="slide ink"><div class="slide-chrome">2</div><div class="slide-inner">B</div></section>',
      '  <section class="slide paper"><div class="slide-chrome">3</div><div class="slide-inner">C</div></section>',
      '</div>',
      '<script>const fake = "<section class=\\"slide\\"></section>";</script>',
      '</body></html>',
    ].join('\n');
    expect(estimateHtmlSlideCount(html)).toBe(3);
  });

  it('scrolls the preview iframe window to the selected slide in stacked decks', () => {
    const doc = document.implementation.createHTMLDocument('deck');
    doc.body.innerHTML = Array.from({ length: 10 }, (_, idx) =>
      `<section class="slide paper" data-idx="${idx + 1}">Slide ${idx + 1}</section>`,
    ).join('');

    const slides = collectPreviewSlideElements(doc);
    expect(slides).toHaveLength(10);

    slides.forEach((slide, idx) => {
      slide.getBoundingClientRect = () => ({
        x: 0,
        y: 24 + idx * 289,
        top: 24 + idx * 289,
        left: 0,
        right: 1280,
        bottom: 24 + (idx + 1) * 289,
        width: 1280,
        height: 265,
        toJSON: () => ({}),
      });
    });

    const scrollTo = vi.fn();
    Object.defineProperty(doc, 'defaultView', {
      configurable: true,
      value: {
        scrollX: 0,
        scrollY: 0,
        scrollTo,
        getComputedStyle: () => ({
          position: 'relative',
          display: 'block',
          visibility: 'visible',
          opacity: '1',
          overflowY: 'visible',
          overflow: 'visible',
        }),
      },
    });

    // Slide 7 (0-based index 6) -> top = 24 + 6 * 289 = 1758
    expect(focusPreviewSlide(doc, 6)).toBe(true);
    expect(scrollTo).toHaveBeenCalledWith(0, 1758);

    // Returning to Slide 1 (index 0, top <= 48) scrolls cleanly back to 0
    scrollTo.mockClear();
    expect(focusPreviewSlide(doc, 0)).toBe(true);
    expect(scrollTo).toHaveBeenCalledWith(0, 0);
  });

  it('activates the target slide in overlaid single-active-slide decks', () => {
    const doc = document.implementation.createHTMLDocument('overlay-deck');
    doc.body.innerHTML = [
      '<section class="slide active" data-slide-id="1">S1</section>',
      '<section class="slide" data-slide-id="2">S2</section>',
      '<section class="slide" data-slide-id="3">S3</section>',
    ].join('');

    const slides = collectPreviewSlideElements(doc);
    Object.defineProperty(doc, 'defaultView', {
      configurable: true,
      value: {
        scrollX: 0,
        scrollY: 0,
        scrollTo: vi.fn(),
        getComputedStyle: (el: Element) => ({
          position: 'absolute',
          display: 'flex',
          visibility: el.classList.contains('active') ? 'visible' : 'hidden',
          opacity: el.classList.contains('active') ? '1' : '0',
          overflowY: 'hidden',
          overflow: 'hidden',
        }),
      },
    });

    expect(focusPreviewSlide(doc, 2)).toBe(true);
    expect(slides[0]!.classList.contains('active')).toBe(false);
    expect(slides[0]!.hasAttribute('data-od-preview-active-slide')).toBe(false);
    expect(slides[2]!.classList.contains('active')).toBe(true);
    expect(slides[2]!.getAttribute('data-od-preview-active-slide')).toBe('1');
  });

  it('translates horizontal flex-track decks (kami-deck / zhangzara) and scrolls horizontal overflow decks (simple-deck)', () => {
    const doc = document.implementation.createHTMLDocument('kami-deck');
    doc.body.innerHTML = `<div id="deck">${Array.from({ length: 10 }, (_, idx) =>
      `<section class="slide" data-idx="${idx + 1}">Slide ${idx + 1}</section>`,
    ).join('')}</div>`;
    const deck = doc.getElementById('deck') as HTMLElement;
    const slides = collectPreviewSlideElements(doc);
    slides.forEach((slide, idx) => {
      Object.defineProperty(slide, 'offsetLeft', { configurable: true, value: idx * 1280 });
      Object.defineProperty(slide, 'offsetWidth', { configurable: true, value: 1280 });
      slide.getBoundingClientRect = () => ({
        x: idx * 1280, y: 0, left: idx * 1280, right: (idx + 1) * 1280,
        top: 0, bottom: 720, width: 1280, height: 720, toJSON: () => ({}),
      });
    });
    Object.defineProperty(doc, 'defaultView', {
      configurable: true,
      value: {
        innerWidth: 1280,
        scrollX: 0,
        scrollY: 0,
        scrollTo: vi.fn(),
        getComputedStyle: (el: Element) => ({
          position: 'relative',
          display: el === deck ? 'flex' : 'block',
          flexDirection: el === deck ? 'row' : 'column',
          visibility: 'visible',
          opacity: '1',
          overflow: 'hidden',
          overflowX: 'hidden',
          overflowY: 'hidden',
        }),
      },
    });

    expect(focusPreviewSlide(doc, 6)).toBe(true);
    expect(deck.style.transform).toBe('translate3d(-7680px, 0, 0)');
    expect(focusPreviewSlide(doc, 0)).toBe(true);
    expect(deck.style.transform).toBe('translate3d(0, 0, 0)');
  });

  it('clears multi-class active+visible tokens and activates display:none slides in overlaid decks', () => {
    const doc = document.implementation.createHTMLDocument('fs-deck');
    doc.body.innerHTML = [
      '<section class="slide active visible">S1</section>',
      '<section class="slide">S2</section>',
      '<section class="slide">S3</section>',
    ].join('');
    const slides = collectPreviewSlideElements(doc);
    Object.defineProperty(doc, 'defaultView', {
      configurable: true,
      value: {
        scrollX: 0,
        scrollY: 0,
        scrollTo: vi.fn(),
        getComputedStyle: (el: Element) => ({
          position: 'absolute',
          display: el.classList.contains('active') ? 'flex' : 'none',
          visibility: el.classList.contains('active') || el.classList.contains('visible') ? 'visible' : 'hidden',
          opacity: el.classList.contains('active') || el.classList.contains('visible') ? '1' : '0',
          overflow: 'hidden',
          overflowY: 'hidden',
        }),
      },
    });

    expect(focusPreviewSlide(doc, 2)).toBe(true);
    expect(slides[0]!.classList.contains('active')).toBe(false);
    expect(slides[0]!.classList.contains('visible')).toBe(false);
    expect(slides[0]!.getAttribute('data-od-preview-inactive-slide')).toBe('1');
    expect(slides[2]!.classList.contains('active')).toBe(true);
    expect(slides[2]!.classList.contains('visible')).toBe(true);
    expect(slides[2]!.getAttribute('data-od-preview-active-slide')).toBe('1');

    // Also handle display:none decks where NO slide initially has an active class (huashu-slides).
    const hiddenDoc = document.implementation.createHTMLDocument('huashu-deck');
    hiddenDoc.body.innerHTML = '<section class="slide">S1</section><section class="slide">S2</section>';
    const hiddenSlides = collectPreviewSlideElements(hiddenDoc);
    Object.defineProperty(hiddenDoc, 'defaultView', {
      configurable: true,
      value: {
        scrollX: 0,
        scrollY: 0,
        scrollTo: vi.fn(),
        getComputedStyle: () => ({
          position: 'absolute',
          display: 'none',
          visibility: 'visible',
          opacity: '1',
          overflow: 'hidden',
          overflowY: 'hidden',
        }),
      },
    });
    expect(focusPreviewSlide(hiddenDoc, 1)).toBe(true);
    expect(hiddenSlides[1]!.classList.contains('active')).toBe(true);
    expect(hiddenSlides[1]!.getAttribute('data-od-preview-show-block')).toBe('1');
  });

  it('translates vertical transform-track decks inside overflow:hidden parents and resets smooth horizontal scrollers (79/79 deck parity)', () => {
    // Vertical transform-track deck (e.g. html-ppt-zhangzara-8-bit-orbit).
    const vDoc = document.implementation.createHTMLDocument('vertical-track');
    vDoc.body.innerHTML = `<div class="deck"><div class="slides-container">${Array.from({ length: 8 }, (_, idx) =>
      `<section class="slide">V${idx + 1}</section>`,
    ).join('')}</div></div>`;
    const deck = vDoc.querySelector('.deck') as HTMLElement;
    const track = vDoc.querySelector('.slides-container') as HTMLElement;
    const vSlides = collectPreviewSlideElements(vDoc);
    vSlides.forEach((slide, idx) => {
      Object.defineProperty(slide, 'offsetTop', { configurable: true, value: idx * 760 });
      Object.defineProperty(slide, 'offsetHeight', { configurable: true, value: 760 });
      slide.getBoundingClientRect = () => ({
        x: 0, y: idx * 760, left: 0, right: 900, top: idx * 760, bottom: (idx + 1) * 760, width: 900, height: 760, toJSON: () => ({}),
      });
    });
    Object.defineProperty(vDoc, 'defaultView', {
      configurable: true,
      value: {
        innerHeight: 760,
        scrollX: 0,
        scrollY: 0,
        scrollTo: vi.fn(),
        getComputedStyle: (el: Element) => ({
          position: 'relative',
          display: el === track ? 'block' : 'flex',
          flexDirection: 'column',
          visibility: 'visible',
          opacity: '1',
          overflow: el === deck || el === vDoc.body ? 'hidden' : 'visible',
          overflowY: el === deck || el === vDoc.body ? 'hidden' : 'visible',
        }),
      },
    });
    expect(focusPreviewSlide(vDoc, 6)).toBe(true);
    expect(track.style.transform).toBe('translate3d(0, -4560px, 0)');
    expect(focusPreviewSlide(vDoc, 0)).toBe(true);
    expect(track.style.transform).toBe('translate3d(0, 0, 0)');

    // Horizontal smooth-scrolling deck (e.g. weekly-update) clears scrollBehavior before scrolling.
    const hDoc = document.implementation.createHTMLDocument('horizontal-smooth');
    hDoc.body.innerHTML = `<div class="deck">${Array.from({ length: 8 }, (_, idx) =>
      `<section class="slide">H${idx + 1}</section>`,
    ).join('')}</div>`;
    const hDeck = hDoc.querySelector('.deck') as HTMLElement;
    Object.defineProperty(hDeck, 'scrollWidth', { configurable: true, value: 7200 });
    Object.defineProperty(hDeck, 'clientWidth', { configurable: true, value: 900 });
    hDeck.getBoundingClientRect = () => ({
      x: 0, y: 0, left: 0, right: 900, top: 0, bottom: 760, width: 900, height: 760, toJSON: () => ({}),
    });
    const hSlides = collectPreviewSlideElements(hDoc);
    hSlides.forEach((slide, idx) => {
      slide.getBoundingClientRect = () => ({
        x: idx * 900, y: 0, left: idx * 900, right: (idx + 1) * 900, top: 0, bottom: 760, width: 900, height: 760, toJSON: () => ({}),
      });
    });
    Object.defineProperty(hDoc, 'defaultView', {
      configurable: true,
      value: {
        scrollX: 0,
        scrollY: 0,
        scrollTo: vi.fn(),
        getComputedStyle: (el: Element) => ({
          position: 'relative',
          display: el === hDeck ? 'flex' : 'block',
          flexDirection: 'row',
          visibility: 'visible',
          opacity: '1',
          overflow: el === hDeck ? 'auto' : 'visible',
          overflowX: el === hDeck ? 'auto' : 'visible',
          overflowY: 'hidden',
          scrollBehavior: el === hDeck ? 'smooth' : 'auto',
        }),
      },
    });
    expect(focusPreviewSlide(hDoc, 6)).toBe(true);
    expect(hDeck.style.scrollBehavior).toBe('auto');
    expect(hDeck.scrollLeft).toBe(5400);

    // Static fallback CSS enforces instant transitions/animations and visible undefined <deck-stage>.
    const srcDoc = buildStaticPreviewSrcDoc('<deck-stage><section>1</section></deck-stage>', "default-src 'none'");
    expect(srcDoc).toContain('animation: none;');
    expect(srcDoc).toContain('html:root body deck-stage');
    expect(srcDoc).toContain('visibility: visible;');
  });
});

describe('OPEND-7957 speaker notes per-slide draft retention', () => {
  const fiveSlideDeck = [
    '<!doctype html><html><body><div class="deck">',
    '<section class="slide">1</section>',
    '<section class="slide">2</section>',
    '<section class="slide">3</section>',
    '<section class="slide">4</section>',
    '<section class="slide">5</section>',
    '</div><script type="application/json" id="speaker-notes">["", "Saved note 2"]</script></body></html>',
  ].join('');

  it('keeps the loaded deck on the first save and lets a cleared note override an inline note', () => {
    const inline = '<body><section class="slide">A<aside class="notes">Original</aside></section>\n\n</body>';
    const updated = upsertSpeakerNotesInHtml(inline, ['Revised']);
    expect(sourcesDifferOnlyInSpeakerNotes(inline, updated)).toBe(true);
    expect(sourcesDifferOnlyInSpeakerNotes(inline, updated.replace('>A<', '>B<'))).toBe(false);
    expect(extractSpeakerNotesFromHtml(inline)).toEqual(['Original']);
    expect(extractSpeakerNotesFromHtml(upsertSpeakerNotesInHtml(updated, ['']))).toEqual([]);
  });

  it('opens inline, saves on blur, retains failed drafts across pages and respects read-only access', async () => {
    const save = vi.fn(async (_html: string) => true).mockResolvedValueOnce(false);
    function Deck({ index, readOnly, html }: { index: number; readOnly: boolean; html: string }) {
      const [drafts, setDrafts] = useState<DirtySpeakerNotesMap>({});
      return <OpenDesignLocaleProvider locale="zh-CN">
        <CloudSpeakerNotes html={html} slideCount={5} slideIndex={index} readOnly={readOnly}
          dirtyDrafts={drafts} onDirtyDraftsChange={setDrafts} onSave={save} />
      </OpenDesignLocaleProvider>;
    }
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    activeRoots.push({ root, container });
    const render = async (index: number, readOnly = false, html = fiveSlideDeck) => {
      await act(async () => root.render(<Deck index={index} readOnly={readOnly} html={html} />));
    };
    const preview = () => container.querySelector<HTMLElement>('[role="textbox"]')!;
    const editor = () => container.querySelector<HTMLTextAreaElement>('textarea[aria-label="演讲者备注"]');
    await render(0, true);
    expect(preview().textContent).toBe('这一页还没有演讲者备注。');
    await act(async () => preview().click());
    expect(editor()).toBeNull();

    await render(0);
    await act(async () => preview().click());
    expect(editor()?.placeholder).toBe('为这一页添加演讲者备注...');
    await act(async () => editor()!.blur());
    expect(save).not.toHaveBeenCalled();
    await act(async () => preview().click());
    await act(async () => setTextareaValue(editor()!, 'First draft'));
    await act(async () => editor()!.blur());
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('无法保存');
    await render(1);
    expect(preview().textContent).toBe('Saved note 2');
    await render(0);
    expect(preview().textContent).toBe('First draft');
    await render(2);
    await act(async () => {
      preview().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    await act(async () => setTextareaValue(editor()!, 'Third draft'));
    await render(2, false, fiveSlideDeck.replace('Saved note 2', 'Remote note 2'));
    expect(editor()?.value).toBe('Third draft');
    await act(async () => editor()!.blur());
    expect(save).toHaveBeenCalledTimes(2);
    expect(extractSpeakerNotesFromHtml(save.mock.calls[1]![0])).toEqual(['First draft', 'Remote note 2', 'Third draft']);
    expect(container.querySelector('[role="status"]')?.textContent).toBe('已保存');
  });

  it('shows notes below a deck by default, follows only its own preview and guards unsaved drafts', async () => {
    const projectId = 'proj_notes_panel_7957';
    const workspaceId = 'ws_personal_7957';
    const confirmMock = vi.fn(() => false);
    vi.stubGlobal('confirm', confirmMock);

    const deckHtml = [
      '<!doctype html><html><body><div class="deck">',
      '<section class="slide">S1</section>',
      '<section class="slide">S2</section>',
      '<section class="slide">S3</section>',
      '</div></body></html>',
    ].join('');

    const caps = {
      canWrite: true, canComment: true, canFork: true, canRestoreVersion: true,
      canExport: true, canPublish: true, canStopShare: true, canManageProject: true,
    };
    const manifest = [
      { path: 'index.html', sizeBytes: deckHtml.length, blobSha256: 'a'.repeat(64), contentType: 'text/html; charset=utf-8' },
      { path: 'notes.md', sizeBytes: 10, blobSha256: 'b'.repeat(64), contentType: 'text/markdown; charset=utf-8' },
    ];
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url, 'http://127.0.0.1:5173');
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'GET' && url.pathname === `/api/design/projects/${projectId}`) {
        return new Response(JSON.stringify({
          projectId, workspaceId, ownerMemberId: 'mem_1', visibility: 'private', projectMode: 'editable',
          isOwner: true, capabilities: caps, title: 'Deck 7957', description: '', templateId: 'deck-guizang-editorial',
          entryPath: 'index.html', headRevision: '1', currentVersionId: 'ver_1',
          createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), filesManifest: manifest,
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (method === 'GET' && url.pathname === `/api/design/projects/${projectId}/state`) {
        return new Response(JSON.stringify({
          projectId, headRevision: '1', currentVersionId: 'ver_1', updatedAt: new Date().toISOString(),
          versionCount: 1, openCommentCount: 0, capabilities: caps,
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (method === 'GET' && url.pathname === `/api/design/projects/${projectId}/comments`) {
        return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (method === 'GET' && url.pathname === `/api/design/projects/${projectId}/file`) {
        const fp = url.searchParams.get('filePath');
        return new Response(fp === 'notes.md' ? '# Other' : deckHtml, {
          status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' },
        });
      }
      if (method === 'POST' && url.pathname === `/api/design/projects/${projectId}/preview-token`) {
        return new Response(JSON.stringify({ error: { code: 'PREVIEW_UNAVAILABLE' } }), { status: 503 });
      }
      return new Response('{}', { status: 404 });
    });
    vi.stubGlobal('fetch', mockFetch);

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    activeRoots.push({ root, container });

    const context = {
      workspaceId, workspaceName: 'Personal', workspaceType: 'personal' as const,
      workspaceMemberId: 'mem_1', role: 'owner' as const, memberStatus: 'active' as const,
      lifecycleState: 'active' as const, effectiveWriteAccess: 'writable' as const,
      permissions: { canShareProjects: true, canWriteSyncedFiles: true },
    };

    await act(async () => {
      root.render(
        <OpenDesignLocaleProvider locale="zh-CN">
          <OpenDesignRouterProvider route={{ kind: 'project', projectId, fileName: 'index.html' }} onNavigate={() => {}}>
            <CloudWorkspace
              context={context}
              workspaceMemberId="mem_1"
              pilotEnabled={false}
              select={async () => {}}
              logout={async () => {}}
              refreshSession={async () => {}}
            />
          </OpenDesignRouterProvider>
        </OpenDesignLocaleProvider>,
      );
    });
    await flushUi();
    await flushUi();

    const iframe = container.querySelector('iframe')!;
    const notes = () => container.querySelector<HTMLElement>('[data-testid="cloud-speaker-notes-panel"]');
    expect(container.querySelector('[data-testid="cloud-speaker-notes-toggle"]')).toBeNull();
    expect(notes()?.previousElementSibling?.contains(iframe)).toBe(true);
    expect(iframe.getAttribute('sandbox')).toBe('allow-scripts');
    expect(iframe.srcdoc).toContain('data-od-preview-slides');
    expect(notes()?.textContent).toContain('第 1 / 3 页');

    const report = async (index: number, source = iframe.contentWindow, origin = 'null') => {
      await act(async () => {
        window.dispatchEvent(new MessageEvent('message', { source, origin, data: { type: 'od:preview-slide', index } }));
      });
    };
    await report(1, window);
    await report(1, iframe.contentWindow, 'https://example.org');
    await report(37);
    await report(-1);
    expect(notes()?.textContent).toContain('第 1 / 3 页');
    await report(1);
    expect(notes()?.textContent).toContain('第 2 / 3 页');
    await act(async () => notes()!.querySelector<HTMLElement>('[role="textbox"]')!.click());
    const ta = container.querySelector('textarea[aria-label="演讲者备注"]') as HTMLTextAreaElement;
    await act(async () => { setTextareaValue(ta, 'Persisted across mode change'); });
    const switchMode = async (name: string) => {
      const tab = Array.from(container.querySelectorAll<HTMLElement>('[role="tab"]')).find(el => el.textContent?.includes(name));
      await act(async () => tab!.click());
      await flushUi();
    };
    await switchMode('代码');
    expect(notes()).toBeNull();
    await switchMode('预览');
    expect(notes()?.textContent).toContain('第 2 / 3 页');
    expect(notes()?.textContent).toContain('Persisted across mode change');

    // Clicking another file in the sidebar while Speaker Notes has unsaved drafts must prompt before discarding.
    const otherFileBtn = Array.from(container.querySelectorAll('button')).find(btn => btn.textContent?.includes('notes.md')) as HTMLButtonElement | undefined;
    expect(otherFileBtn).toBeTruthy();
    await act(async () => { otherFileBtn!.click(); });
    expect(confirmMock).toHaveBeenCalledTimes(1);
    // Because user clicked Cancel (false), we remain on index.html with the draft intact.
    expect(notes()?.textContent).toContain('Persisted across mode change');
  });
});

describe('OPEND-7958 cloud client archive endpoints use /api/design/* prefix', () => {
  it('routes negotiate, blob upload, finalize, and delete through /api/design/workspaces/:id/archives/*', async () => {
    const calls: Array<{ url: string; method: string }> = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      calls.push({ url, method: init?.method ?? 'GET' });
      return new Response(JSON.stringify({ ok: true, status: 'ready_to_finalize', missing: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', mockFetch);

    const client = createDesignCloudClient('ws_team_1');

    await client.negotiateArchive({
      sourceProjectId: 'p1',
      title: 'Demo',
      files: [{ path: 'index.html', sha256: 'a'.repeat(64), sizeBytes: 12 }],
    });
    await client.uploadArchiveBlob('a'.repeat(64), new Uint8Array([1, 2, 3]), { contentType: 'text/html' });
    await client.finalizeArchive({
      sourceProjectId: 'p1',
      title: 'Demo',
      files: [{ path: 'index.html', sha256: 'a'.repeat(64), sizeBytes: 12 }],
    });
    await client.deleteImportedCloudProject('proj_99');

    expect(calls.map(c => `${c.method} ${new URL(c.url, 'http://127.0.0.1:5173').pathname}`)).toEqual([
      'POST /api/design/workspaces/ws_team_1/archives/negotiate',
      `PUT /api/design/workspaces/ws_team_1/archives/blobs/${'a'.repeat(64)}`,
      'POST /api/design/workspaces/ws_team_1/archives/finalize',
      'DELETE /api/design/workspaces/ws_team_1/archives/projects/proj_99',
    ]);
  });
});

describe('OPEND-7989 source edit, externalRevision sync, reload, and version history consistency', () => {
  const fullCapabilities = {
    canWrite: true,
    canComment: true,
    canFork: true,
    canRestoreVersion: true,
    canExport: true,
    canPublish: true,
    canStopShare: true,
    canManageProject: true,
  };

  function createCloudBackendMock() {
    const projectId = 'proj_7989_ui';
    const workspaceId = 'ws_personal_7989';
    const versions: Array<{
      version_id: string;
      project_id: string;
      shelf_revision: string;
      source: 'init' | 'manual' | 'agent';
      label: string;
      summary: string;
      restored_from_version_id: null;
      request_id: string;
      created_by_app_user_id: string;
      created_by_member_id: string;
      files_manifest: Array<{ path: string; sizeBytes: number; blobSha256: string; contentType: string }>;
      created_at: string;
      html: string;
    }> = [];

    function pushVersion(source: 'init' | 'manual' | 'agent', html: string) {
      const rev = String(versions.length + 1);
      const versionId = `ver_${rev}`;
      const manifest = [
        { path: 'index.html', sizeBytes: html.length, blobSha256: rev.repeat(64).slice(0, 64), contentType: 'text/html; charset=utf-8' },
        { path: 'styles.css', sizeBytes: 18, blobSha256: 'b'.repeat(64), contentType: 'text/css; charset=utf-8' },
      ];
      versions.push({
        version_id: versionId,
        project_id: projectId,
        shelf_revision: rev,
        source,
        label: `v${rev}`,
        summary: source,
        restored_from_version_id: null,
        request_id: `req_${rev}`,
        created_by_app_user_id: 'usr_1',
        created_by_member_id: 'mem_1',
        files_manifest: manifest,
        created_at: new Date().toISOString(),
        html,
      });
      return versions.at(-1)!;
    }

    pushVersion('init', '<!doctype html><html><body><h1>Initial Title</h1></body></html>');

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const url = new URL(rawUrl, 'http://127.0.0.1:5173');
      const method = (init?.method ?? 'GET').toUpperCase();
      const current = versions.at(-1)!;

      if (method === 'GET' && url.pathname === `/api/design/projects/${projectId}`) {
        return new Response(JSON.stringify({
          projectId,
          workspaceId,
          ownerMemberId: 'mem_1',
          visibility: 'private',
          projectMode: 'editable',
          isOwner: true,
          capabilities: fullCapabilities,
          title: 'Fixture Project',
          description: '',
          templateId: null,
          entryPath: 'index.html',
          headRevision: current.shelf_revision,
          currentVersionId: current.version_id,
          createdAt: current.created_at,
          updatedAt: current.created_at,
          filesManifest: current.files_manifest,
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }

      if (method === 'GET' && url.pathname === `/api/design/projects/${projectId}/state`) {
        return new Response(JSON.stringify({
          projectId,
          headRevision: current.shelf_revision,
          currentVersionId: current.version_id,
          updatedAt: current.created_at,
          versionCount: versions.length,
          openCommentCount: 0,
          capabilities: fullCapabilities,
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }

      if (method === 'GET' && url.pathname === `/api/design/projects/${projectId}/versions`) {
        const ordered = [...versions].reverse().map(({ html: _html, ...row }) => row);
        return new Response(JSON.stringify(ordered), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }

      if (method === 'GET' && url.pathname === `/api/design/projects/${projectId}/comments`) {
        return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }

      if (method === 'GET' && url.pathname === `/api/design/projects/${projectId}/file`) {
        const reqVersionId = url.searchParams.get('versionId');
        const reqPath = url.searchParams.get('filePath');
        const ver = (reqVersionId ? versions.find(v => v.version_id === reqVersionId) : current) ?? current;
        const body = reqPath === 'styles.css' ? 'h1 { color: #222; }' : ver.html;
        return new Response(body, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      }

      if (method === 'POST' && url.pathname === `/api/design/projects/${projectId}/preview-token`) {
        return new Response(JSON.stringify({ error: { code: 'PREVIEW_UNAVAILABLE', message: 'Fallback to /file' } }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (method === 'POST' && url.pathname === `/api/design/projects/${projectId}/snapshot`) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { puts?: Array<{ path: string; content: string }>; source?: 'manual' | 'visual' };
        const putHtml = body.puts?.find(p => p.path === 'index.html')?.content ?? current.html;
        const next = pushVersion(body.source === 'visual' ? 'manual' : 'manual', putHtml);
        // An HTML-only snapshot retains the other project files.
        next.files_manifest = [next.files_manifest[0]!, ...current.files_manifest.slice(1)];
        const { html: _html, ...versionRow } = next;
        return new Response(JSON.stringify({
          applied: true,
          idempotentReplay: false,
          versionId: next.version_id,
          revision: next.shelf_revision,
          version: versionRow,
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }

      return new Response(JSON.stringify({ error: { code: 'NOT_FOUND', message: url.pathname } }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    return { projectId, workspaceId, versions, pushVersion, mockFetch };
  }

  function createWorkspace(backend: ReturnType<typeof createCloudBackendMock>) {
    const refreshSession = async () => {};
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    activeRoots.push({ root, container });

    const context = {
      workspaceId: backend.workspaceId,
      workspaceName: 'Personal',
      workspaceType: 'personal' as const,
      workspaceMemberId: 'mem_1',
      role: 'owner' as const,
      memberStatus: 'active' as const,
      lifecycleState: 'active' as const,
      effectiveWriteAccess: 'writable' as const,
      permissions: { canShareProjects: true, canWriteSyncedFiles: true },
    };

    const renderWorkspace = async (externalRevision: string, externalReloadKey: number) => {
      await act(async () => {
        root.render(
          <OpenDesignLocaleProvider locale="en">
            <OpenDesignRouterProvider
              route={{ kind: 'project', projectId: backend.projectId, fileName: 'index.html' }}
              onNavigate={() => {}}
            >
              <OpenDesignToolbarProvider>
                <CloudWorkspace
                  context={context}
                  workspaceMemberId="mem_1"
                  pilotEnabled={false}
                  externalRevision={externalRevision}
                  externalReloadKey={externalReloadKey}
                  select={async () => {}}
                  logout={async () => {}}
                  refreshSession={refreshSession}
                />
              </OpenDesignToolbarProvider>
            </OpenDesignRouterProvider>
          </OpenDesignLocaleProvider>,
        );
      });
      await flushUi();
      await flushUi();
    };

    return { container, renderWorkspace };
  }

  async function mediaWorkspace(html: string, paths: string[]) {
    const backend = createCloudBackendMock();
    const version = backend.pushVersion('agent', html);
    for (const path of paths) {
      version.files_manifest.push({
        path, sizeBytes: 50 * 1024 * 1024, blobSha256: 'a'.repeat(64),
        contentType: path.endsWith('.ogg') ? 'audio/ogg' : 'application/octet-stream',
      });
    }
    const reads: URL[] = [];
    const signals: AbortSignal[] = [];
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), location.href);
      const file = url.searchParams.get('filePath');
      if (file && file !== 'index.html' && file !== 'styles.css') {
        reads.push(url);
        if (init?.signal) signals.push(init.signal);
        // Node's MessagePort can structured-clone a native Blob, unlike happy-dom's Blob.
        const response = new Response();
        response.blob = async () => new NodeBlob([new Uint8Array([1, 2, 3])], { type: 'application/octet-stream' });
        return response;
      }
      return backend.mockFetch(input, init);
    });
    const { container, renderWorkspace } = createWorkspace(backend);
    await renderWorkspace('2:100', 0);
    return { backend, version, reads, signals, container, renderWorkspace, frame: container.querySelector('iframe')! };
  }

  function loadMediaDocument(frame: HTMLIFrameElement, reads: URL[]) {
    const doc = new DOMParser().parseFromString(frame.srcdoc, 'text/html');
    const script = doc.querySelector('script[data-od-preview-media]');
    expect(script).not.toBeNull();

    // happy-dom does not run srcdoc. Exercise the injected receiver and the Studio sender together.
    const events = new EventTarget();
    const blobs: Blob[] = [];
    const urls = {
      createObjectURL(blob: Blob) { blobs.push(blob); return 'blob:null/' + blob.type; },
      revokeObjectURL: vi.fn(),
    };
    const parent = {
      postMessage(data: unknown, _origin: string, ports: MessagePort[]) {
        const host = frame.ownerDocument.defaultView!;
        const report = (overrides: MessageEventInit = {}) => host.dispatchEvent(new MessageEvent('message', {
          data, ports, source: frame.contentWindow, origin: 'null', ...overrides,
        }));
        const count = reads.length;
        report({ source: window });
        report({ origin: 'https://outside.test' });
        report({ data: { type: 'od:preview-media', id: 'stale' } });
        expect(reads).toHaveLength(count);
        report();
      },
    };
    const run = new Function('document', 'parent', 'URL', 'addEventListener', script!.textContent!);
    run(doc, parent, urls, events.addEventListener.bind(events));
    events.dispatchEvent(new Event('DOMContentLoaded'));
    return { doc, blobs, urls, events };
  }

  it('provides only referenced project media to the opaque preview, including legacy octet-stream files', async () => {
    const { backend, version, reads, container, renderWorkspace, frame } = await mediaWorkspace([
      '<video src="./assets/clip.MP4?v=1"></video><video src="/assets/clip.MP4"></video>',
      '<audio><source src="assets/song.ogg"></audio>',
      '<video src="../assets/unused.mp4"></video><video src="//outside.test/assets/unused.mp4"></video>',
      '<video src="assets/missing.mp4"></video><!-- <video src="assets/unused.mp4"></video> -->',
    ].join(''), ['assets/clip.MP4', 'assets/song.ogg', 'assets/unused.mp4']);
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
    expect(frame.srcdoc).toContain('media-src data: blob:');
    expect(frame.srcdoc).not.toMatch(/data:(video|audio)\//);
    const initialSrcDoc = frame.srcdoc;
    const { doc, blobs, urls, events } = loadMediaDocument(frame, reads);
    expect(doc.querySelector('video')?.getAttribute('src')).toBeNull();
    await vi.waitFor(() => expect(blobs).toHaveLength(2));
    expect(reads.map(url => url.searchParams.get('filePath')).sort()).toEqual(['assets/clip.MP4', 'assets/song.ogg']);
    for (const url of reads) {
      expect(url.pathname.split('/').at(-2)).toBe(backend.projectId);
      expect(url.searchParams.get('versionId')).toBe(version.version_id);
    }
    expect(Array.from(doc.querySelectorAll('video')).slice(0, 2).map(el => el.getAttribute('src')))
      .toEqual(['blob:null/video/mp4', 'blob:null/video/mp4']);
    expect(doc.querySelector('audio source')?.getAttribute('src')).toBe('blob:null/audio/ogg');
    expect(new Uint8Array(await blobs[0]!.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    await renderWorkspace('2:100', 0);
    expect(container.querySelector('iframe')?.srcdoc).toBe(initialSrcDoc);
    expect(reads).toHaveLength(2);
    events.dispatchEvent(new Event('pagehide'));
    expect(urls.revokeObjectURL).toHaveBeenCalledWith('blob:null/video/mp4');
    expect(urls.revokeObjectURL).toHaveBeenCalledWith('blob:null/audio/ogg');
  });

  it('does not reload a playing source when a project fallback arrives', async () => {
    const { frame, reads } = await mediaWorkspace(
      '<audio><source src="blob:null/playing"><source src="fallback.wav"></audio><audio><source src="fallback.wav"></audio>',
      ['fallback.wav'],
    );
    const { doc, blobs, events } = loadMediaDocument(frame, reads);
    const [playing, empty] = doc.querySelectorAll('audio');
    Object.defineProperties(playing!, {
      readyState: { value: 4 }, paused: { value: false }, currentTime: { value: 12 },
    });
    const reload = vi.spyOn(playing!, 'load');
    const start = vi.spyOn(empty!, 'load');
    await vi.waitFor(() => expect(blobs).toHaveLength(1));
    expect(playing!.lastElementChild?.getAttribute('src')).toBe('blob:null/audio/wav');
    expect(reload).not.toHaveBeenCalled();
    expect(start).toHaveBeenCalledOnce();
    events.dispatchEvent(new Event('pagehide'));
  });

  it('reconnects media when the local srcdoc reloads in the same frame', async () => {
    const { frame, reads, signals } = await mediaWorkspace('<video src="a.mp4"></video>', ['a.mp4']);
    const first = loadMediaDocument(frame, reads);
    await vi.waitFor(() => expect(first.blobs).toHaveLength(1));
    first.events.dispatchEvent(new Event('pagehide'));
    expect(first.urls.revokeObjectURL).toHaveBeenCalledWith('blob:null/video/mp4');
    const second = loadMediaDocument(frame, reads);
    await vi.waitFor(() => expect(second.doc.querySelector('video')?.getAttribute('src')).toBe('blob:null/video/mp4'));
    expect(reads).toHaveLength(2);
    expect(signals.map(signal => signal.aborted)).toEqual([true, false]);
    second.events.dispatchEvent(new Event('pagehide'));
  });

  it('keeps separate time fragments on one project media blob', async () => {
    const { frame, reads } = await mediaWorkspace(
      '<video src="a.mp4#t=2,3"></video><video><source src="/a.mp4?v=1#t=1,4"></video>', ['a.mp4'],
    );
    const { doc, blobs, events, urls } = loadMediaDocument(frame, reads);
    await vi.waitFor(() => expect(blobs).toHaveLength(1));
    expect(reads).toHaveLength(1);
    expect(doc.querySelector('video')?.getAttribute('src')).toBe('blob:null/video/mp4#t=2,3');
    expect(doc.querySelector('source')?.getAttribute('src')).toBe('blob:null/video/mp4#t=1,4');
    events.dispatchEvent(new Event('pagehide'));
    expect(urls.revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:null/video/mp4');
  });

  it('retains the media document across a speaker notes save with an unquoted source', async () => {
    const { frame, reads, signals, backend, container } = await mediaWorkspace(
      '<link rel="preload" href="styles.css" as="style"><body><section class="slide"><video src=a.mp4></video></section>'
        + '<section class="slide">End</section></body>',
      ['a.mp4'],
    );
    const initial = frame.srcdoc;
    const { blobs, events } = loadMediaDocument(frame, reads);
    await vi.waitFor(() => expect(blobs).toHaveLength(1));
    const panel = container.querySelector('[data-testid="cloud-speaker-notes-panel"]')!;
    async function saveNote(note: string) {
      await act(async () => panel.querySelector<HTMLElement>('[role="textbox"]')!.click());
      const editor = panel.querySelector('textarea')!;
      await act(async () => setTextareaValue(editor, note));
      await act(async () => editor.blur());
      await flushUi();
    }
    await saveNote('New note');
    const saved = backend.versions.at(-1)!;
    expect(saved.version_id).toBe('ver_3');
    expect(saved.html).toContain('New note');
    expect(saved.html).toContain('src=a.mp4');
    expect(saved.html).not.toContain('data-od-media');
    expect(container.querySelector('iframe')).toBe(frame);
    expect(frame.srcdoc).toBe(initial);
    expect(reads).toHaveLength(1);
    expect(signals[0]?.aborted).toBe(false);
    events.dispatchEvent(new Event('pagehide'));

    // A changed file at the same path must still start a new session.
    saved.files_manifest.find(file => file.path === 'a.mp4')!.blobSha256 = 'c'.repeat(64);
    await saveNote('Updated note');
    const updated = container.querySelector('iframe')!;
    expect(updated.srcdoc).not.toBe(initial);
    const next = loadMediaDocument(updated, reads);
    await vi.waitFor(() => expect(next.blobs).toHaveLength(1));
    expect(reads.at(-1)?.searchParams.get('versionId')).toBe('ver_4');
    next.events.dispatchEvent(new Event('pagehide'));
  });

  it('uses a fresh isolated runner only for interactive previews when Studio supplies an origin', async () => {
    const backend = createCloudBackendMock();
    vi.stubGlobal('fetch', backend.mockFetch);
    const { container, renderWorkspace } = createWorkspace(backend);
    const meta = document.createElement('meta');
    meta.name = 'openmotion-preview-origin';
    meta.content = 'https://preview.example.test';
    const devMeta = document.createElement('meta');
    devMeta.name = 'dev-design-preview-origin';
    devMeta.content = 'http://localhost:50123';
    const settings = window.happyDOM.settings;
    const interceptor = settings.fetch.interceptor;
    settings.fetch.interceptor = { beforeAsyncRequest: async ({ window }) => new window.Response('<!doctype html>') };
    document.head.append(meta);
    try {
      await renderWorkspace('1:100', 0);
      const frame = container.querySelector('iframe')!;
      expect(frame.src).toMatch(/^https:\/\/preview\.example\.test\/api\/design-preview-runner\.html#[a-f0-9-]+$/);
      expect(frame.hasAttribute('srcdoc')).toBe(false);
      expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
      await renderWorkspace('1:100', 1);
      const reopened = container.querySelector('iframe')!;
      expect(reopened.src).not.toBe(frame.src);

      // The project reloads itself: its frame reports an empty runner without the identifier.
      const report = async (id: string, source: Window | null, origin = 'null') => act(async () => {
        window.dispatchEvent(new MessageEvent('message', { data: { type: 'od:preview-runner', id }, source, origin }));
      });
      await report(new URL(reopened.src).hash.slice(1), reopened.contentWindow);
      await report('', window);
      await report('', reopened.contentWindow, 'https://untrusted.example.org');
      expect(container.querySelector('iframe')).toBe(reopened);
      await report('', reopened.contentWindow);
      const restarted = container.querySelector('iframe')!;
      expect(restarted).not.toBe(reopened);
      expect(restarted.src).toMatch(/design-preview-runner\.html#[a-f0-9-]+$/);
      expect(restarted.src).not.toBe(reopened.src);
      const comments = container.querySelector<HTMLButtonElement>('button[aria-label="Comments"]')!;
      await act(async () => comments.click());
      await flushUi();
      const inspection = container.querySelector('iframe')!;
      expect(inspection.getAttribute('sandbox')).toBe('allow-same-origin');
      expect(inspection.hasAttribute('src')).toBe(false);
      expect(inspection.srcdoc).toContain('Initial Title');
      await act(async () => comments.click());
      await flushUi();
      expect(container.querySelector('iframe')!.hasAttribute('src')).toBe(true);

      // A local Studio against a remote backend cannot use that backend's runner.
      meta.dataset.remoteDev = '';
      await renderWorkspace('1:100', 2);
      const local = container.querySelector('iframe')!;
      expect(local.getAttribute('sandbox')).toBe('allow-scripts');
      expect(local.hasAttribute('src')).toBe(false);
      expect(local.srcdoc).toContain('Initial Title');

      document.head.append(devMeta);
      await renderWorkspace('1:100', 3);
      const loopback = container.querySelector('iframe')!;
      expect(loopback.src).toMatch(/^http:\/\/localhost:50123\/api\/design-preview-runner\.html#[a-f0-9-]+$/);
      expect(loopback.getAttribute('sandbox')).toBe('allow-scripts');
      expect(loopback.hasAttribute('srcdoc')).toBe(false);
    } finally {
      devMeta.remove();
      meta.remove();
      settings.fetch.interceptor = interceptor;
    }
  });

  it('OPEND-9723 gates screenshots on the latest preview through overlapping reloads and a failed read', async () => {
    const backend = createCloudBackendMock();
    const reads: Array<(response: Response) => void> = [];
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes('/file?')) {
        return new Promise<Response>(resolve => reads.push(resolve));
      }
      return backend.mockFetch(input, init);
    });
    const { container, renderWorkspace } = createWorkspace(backend);
    const camera = () => container.querySelector<HTMLButtonElement>('[data-testid="cloud-preview-screenshot"]')!;
    const finishRead = async (text: string, status = 200) => {
      await act(async () => reads.shift()!(new Response(text, { status })));
      await flushUi();
    };

    await renderWorkspace('1:100', 0);
    expect(camera().disabled).toBe(true);
    await finishRead('<h1>Ready</h1>');
    expect(camera().disabled).toBe(false);
    const oldFrame = container.querySelector('iframe')!;

    await renderWorkspace('1:100', 1);
    expect(camera().disabled).toBe(true);
    await renderWorkspace('1:100', 2);
    await finishRead('<h1>Superseded</h1>');
    await act(async () => { oldFrame.dispatchEvent(new Event('load')); });
    expect(camera().disabled).toBe(true);
    expect(container.querySelector('iframe')).toBeNull();
    await finishRead('Unavailable', 503);
    expect(camera().disabled).toBe(true);
    const retry = Array.from(container.querySelectorAll('button')).find(btn => btn.textContent === 'Retry');
    await act(async () => retry!.click());
    expect(camera().disabled).toBe(true);
    await finishRead('<h1>Recovered</h1>');
    const frame = container.querySelector('iframe')!;
    expect(frame.srcdoc).toContain('Recovered');
    expect(camera().disabled).toBe(false);
    await act(async () => { frame.dispatchEvent(new Event('error')); });
    expect(camera().disabled).toBe(true);
    await act(async () => { frame.dispatchEvent(new Event('load')); });
    expect(camera().disabled).toBe(false);
  });

  it('OPEND-9587 opens the historical document instead of the first asset and reports missing entries', async () => {
    const backend = createCloudBackendMock();
    const [entry, css] = backend.versions[0]!.files_manifest;
    backend.versions[0]!.files_manifest = [css!];
    const previous = backend.pushVersion('agent', '<h1>Previous document</h1>');
    previous.files_manifest = [css!, { ...entry!, path: 'old/page.html' }];
    backend.pushVersion('agent', '<h1>Unavailable</h1>');
    backend.pushVersion('agent', '<h1>Current document</h1>');
    const reads: string[] = [];
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), 'http://localhost');
      if (url.pathname.endsWith('/file')) {
        const versionId = url.searchParams.get('versionId');
        reads.push(versionId + ':' + url.searchParams.get('filePath'));
        if (versionId === 'ver_3') return Promise.resolve(new Response('404 Not Found', { status: 404 }));
      }
      return backend.mockFetch(input, init);
    });
    const { container, renderWorkspace } = createWorkspace(backend);
    await renderWorkspace('4:400', 0);
    const selectVersion = async (number: number) => {
      await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Version history"]')!.click());
      await flushUi();
      const row = document.querySelector<HTMLElement>(`[role="menuitem"][aria-label^="Version ${number}"]`)!;
      await act(async () => row.click());
      await flushUi();
    };

    await selectVersion(2);
    expect(reads.at(-1)).toBe('ver_2:old/page.html');
    expect(container.querySelector('iframe')?.srcdoc).toContain('Previous document');
    await selectVersion(1);
    expect(container.querySelector('iframe')).toBeNull();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Could not load this version preview.');
    expect(reads).toEqual(['ver_4:index.html', 'ver_2:old/page.html']);
    await selectVersion(3);
    expect(reads.at(-1)).toBe('ver_3:index.html');
    expect(container.querySelector('iframe')).toBeNull();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Could not load this version preview.');
    expect(container.textContent).not.toContain('404 Not Found');
    await selectVersion(4);
    expect(container.querySelector('iframe')?.srcdoc).toContain('Current document');
  });

  it('OPEND-9587 keeps explicit file selections local to the version being viewed', async () => {
    const backend = createCloudBackendMock();
    for (const version of [backend.versions[0]!, backend.pushVersion('agent', '<h1>Current</h1>')]) {
      version.files_manifest.push({ ...version.files_manifest[0]!, path: 'secondary.html' });
    }
    vi.stubGlobal('fetch', backend.mockFetch);
    const { container, renderWorkspace } = createWorkspace(backend);
    await renderWorkspace('2:200', 0);
    const file = (name: string) => Array.from(container.querySelectorAll<HTMLButtonElement>('aside nav button')).find(btn => btn.textContent === name)!;
    await act(async () => file('secondary.html').click());
    expect(file('secondary.html').getAttribute('aria-current')).toBe('page');
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Version history"]')!.click());
    await flushUi();
    await act(async () => document.querySelector<HTMLElement>('[role="menuitem"][aria-label^="Version 1"]')!.click());
    await flushUi();
    expect(file('index.html').getAttribute('aria-current')).toBe('page');
    await act(async () => file('secondary.html').click());
    expect(file('secondary.html').getAttribute('aria-current')).toBe('page');
    await act(async () => file('index.html').click());
    const current = Array.from(container.querySelectorAll('button')).find(btn => btn.textContent === 'Current');
    await act(async () => current!.click());
    expect(file('secondary.html').getAttribute('aria-current')).toBe('page');
  });

  it('keeps preview, reload, reopen, and version history aligned across manual source edits and agent externalRevision updates', async () => {
    const backend = createCloudBackendMock();
    vi.stubGlobal('fetch', backend.mockFetch);

    const { container, renderWorkspace } = createWorkspace(backend);

    // Initial render shows v1 in preview iframe.
    await renderWorkspace('1:100', 0);
    const initialIframe = container.querySelector('iframe');
    expect(initialIframe?.getAttribute('srcdoc')).toContain('Initial Title');

    // Switch to Source tab, edit h1, and Save.
    const sourceTab = Array.from(container.querySelectorAll('button')).find(btn => btn.textContent?.includes('Code') || btn.textContent?.includes('Source'));
    expect(sourceTab).toBeTruthy();
    await act(async () => {
      sourceTab!.click();
    });
    await flushUi();

    const textarea = container.querySelector('textarea');
    expect(textarea?.value).toContain('Initial Title');
    await act(async () => {
      setTextareaValue(textarea!, '<!doctype html><html><body><h1>Edited H1 Manual</h1></body></html>');
    });
    await flushUi();

    const saveBtn = Array.from(container.querySelectorAll('button')).find(btn => btn.textContent?.trim() === 'Save');
    expect(saveBtn).toBeTruthy();
    await act(async () => {
      saveBtn!.click();
    });
    await flushUi();
    await flushUi();

    // Switch back to Preview tab -> must show Edited H1 Manual (not Initial Title).
    const previewTab = Array.from(container.querySelectorAll('button')).find(btn => btn.textContent?.includes('Preview'));
    expect(previewTab).toBeTruthy();
    await act(async () => {
      previewTab!.click();
    });
    await flushUi();
    expect(container.querySelector('iframe')?.getAttribute('srcdoc')).toContain('Edited H1 Manual');

    // Simulate agent committing v3 remotely and updating externalRevision -> preview immediately updates.
    backend.pushVersion('agent', '<!doctype html><html><body><h1>Agent H1 Update</h1></body></html>');
    await renderWorkspace('3:300', 0);
    await flushUi();
    expect(container.querySelector('iframe')?.getAttribute('srcdoc')).toContain('Agent H1 Update');

    // Simulate outer ArtifactBrowserPane Reload button incrementing externalReloadKey -> still shows v3.
    await renderWorkspace('3:300', 1);
    await flushUi();
    expect(container.querySelector('iframe')?.getAttribute('srcdoc')).toContain('Agent H1 Update');

    // The history menu is portaled outside the viewer and must not replace the preview.
    const historyBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Version history"]')!;
    await act(async () => historyBtn.click());
    await flushUi();
    await flushUi();
    const menu = document.querySelector('[role="menu"][data-menu-panel][aria-label="Version history"]')!;
    const rows = Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"]'));
    expect(rows.map(row => row.querySelector('strong')?.textContent)).toEqual(['Version 3', 'Version 2', 'Version 1']);
    expect(rows[0]!.getAttribute('aria-current')).toBe('true');
    expect(container.querySelector('iframe')?.getAttribute('srcdoc')).toContain('Agent H1 Update');
    await act(async () => rows[1]!.click());
    await flushUi();
    await flushUi();
    expect(historyBtn.getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelector('iframe')?.getAttribute('srcdoc')).toContain('Edited H1 Manual');
    const camera = () => container.querySelector<HTMLButtonElement>('[data-testid="cloud-preview-screenshot"]')!;
    expect(camera().disabled).toBe(true);
    const current = Array.from(container.querySelectorAll('button')).find(btn => btn.textContent === 'Current');
    await act(async () => current!.click());
    await flushUi();
    await flushUi();
    expect(container.querySelector('iframe')?.getAttribute('srcdoc')).toContain('Agent H1 Update');
    expect(camera().disabled).toBe(false);
    expect(backend.versions).toHaveLength(3);
  });
});

describe('OPEND-7990 single authoritative CSP and mutually exclusive interactive vs static preview sandboxes', () => {
  it('keeps interactive link clicks in srcdoc and respects author handlers', () => {
    const doc = document.implementation.createHTMLDocument('preview');
    const location = new URL('about:srcdoc');
    const navigate = vi.spyOn(location, 'href', 'set');
    const srcDoc = buildInteractivePreviewSrcDoc('<body></body>', "script-src 'unsafe-inline'");
    for (const [, script] of srcDoc.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
      new Function('addEventListener', 'location', script!)(doc.addEventListener.bind(doc), location);
    }
    const click = (markup: string, init: MouseEventInit = {}, handled = false) => {
      doc.body.innerHTML = markup;
      const target = Array.from(doc.body.querySelectorAll('*')).at(-1)!;
      if (handled) target.addEventListener('click', event => event.preventDefault());
      // A plain event avoids happy-dom opening links before the document listener runs.
      const event = Object.assign(new Event('click', { bubbles: true, cancelable: true }), init);
      target.dispatchEvent(event);
      return event.defaultPrevented;
    };
    for (const hash of ['#menu', '#menu', '#', '#', '#top', '#菜单', '#a%20b']) {
      navigate.mockClear();
      expect(click(`<a href="${hash}"><span>Go</span></a>`)).toBe(true);
      expect(navigate).toHaveBeenCalledExactlyOnceWith('about:srcdoc' + hash);
      expect(location.href).toBe(new URL('about:srcdoc' + hash).href);
    }
    expect(click('<svg><a href="#svg"><text>Go</text></a></svg>')).toBe(true);
    expect(location.hash).toBe('#svg');
    expect(click('<a href="other.html">Next</a>')).toBe(true);
    expect(click('<a href="https://example.com" target="_self">Visit</a>')).toBe(true);
    expect(click('<a href="#handled">Go</a>', {}, true)).toBe(true);
    expect(click('<button>Go</button>')).toBe(false);
    expect(click('<a href="#modified">Go</a>', { ctrlKey: true })).toBe(false);
    expect(click('<a href="file" download>Save</a>')).toBe(false);
    expect(click('<a href="javascript:void(0)">Run</a>')).toBe(false);
    expect(click('<a href="other.html" target="_blank">Open</a>')).toBe(false);
    expect(location.hash).toBe('#svg');

    location.href = 'https://preview.example.test/design/index.html?v=1#old';
    expect(click('<a href="#menu">Menu</a>')).toBe(true);
    expect(location.href).toBe('https://preview.example.test/design/index.html?v=1#menu');
  });

  it('strips author CSP meta tags so static and interactive srcdoc outputs always emit strictly one CSP meta', () => {
    const authorHtml = [
      '<!doctype html><html><head>',
      '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\';">',
      '<meta http-equiv="Content-Security-Policy-Report-Only" content="default-src \'self\'">',
      '</head><body>',
      '<button id="btn" onclick="document.body.dataset.clicked=\'yes\'">Test</button>',
      '<script>const example = "<meta http-equiv=\\"Content-Security-Policy\\" content=\\"foo\\">";</script>',
      '</body></html>',
    ].join('\n');

    const stripped = stripDocumentCspMetas(authorHtml);
    // Author <meta> tags removed, string literal inside <script> untouched.
    expect(stripped).not.toContain("script-src 'unsafe-inline'");
    expect(stripped).not.toContain('Content-Security-Policy-Report-Only');
    expect(stripped).toContain('const example = "<meta http-equiv=');

    const interactivePolicy = "default-src 'none'; script-src 'unsafe-inline' blob:; style-src 'unsafe-inline' blob:; img-src data: blob:; font-src data: blob:; media-src data: blob:; base-uri 'none'; form-action 'none'; connect-src 'none'";
    const interactiveDoc = buildInteractivePreviewSrcDoc(authorHtml, interactivePolicy);
    const interactiveMetaMatches = interactiveDoc.match(/<meta\b[^>]*http-equiv="Content-Security-Policy"/gi) ?? [];
    expect(interactiveMetaMatches).toHaveLength(1);
    expect(interactiveDoc).toContain(`content="${interactivePolicy}"`);
    expect(interactiveDoc).not.toContain(STATIC_PREVIEW_STYLE_ATTR);

    const staticPolicy = "default-src 'none'; style-src 'unsafe-inline' blob:; img-src data: blob:; font-src data: blob:; base-uri 'none'";
    const staticDoc = buildStaticPreviewSrcDoc(authorHtml, staticPolicy);
    const staticMetaMatches = staticDoc.match(/<meta\b[^>]*http-equiv="Content-Security-Policy"/gi) ?? [];
    expect(staticMetaMatches).toHaveLength(1);
    expect(staticDoc).toContain(`content="${staticPolicy}"`);
    expect(staticDoc).toContain(STATIC_PREVIEW_STYLE_ATTR);
  });

  it('inlines local project .js scripts safely during interactive preview rendering without leaving external src', () => {
    const html = '<!doctype html><html><head><script src="assets/deck-stage.js"></script></head><body><deck-stage></deck-stage></body></html>';
    const paths = new Set(['index.html', 'assets/deck-stage.js']);
    const scripts = projectScripts(html, 'index.html', paths);
    expect(scripts).toHaveLength(1);
    expect(scripts[0]!.path).toBe('assets/deck-stage.js');

    const rendered = renderPreviewMarkup(
      html,
      [],
      {
        urls: new Map(),
        cssByUrl: new Map(),
        jsByPath: new Map([['assets/deck-stage.js', 'window.__deckReady = true; const x = "</script>";']]),
      },
      chunk => chunk,
      scripts,
    );
    expect(rendered).toContain('data-inlined="assets/deck-stage.js"');
    expect(rendered).toContain('window.__deckReady = true;');
    expect(rendered).not.toContain('src="assets/deck-stage.js"');
    expect(rendered).toContain('<\\/script>');
  });

  it('hoists inlined classic <script defer src> tags to before </body> in document order (OPEND-8119)', () => {
    const html = [
      '<!doctype html><html><head>',
      '<script src="./assets/early.js"></script>',
      '<script defer src="./assets/data.js"></script>',
      '<script defer src="./assets/app.js"></script>',
      '<script type="module" defer src="./assets/mod.js"></script>',
      '</head><body><div id="root"></div></body></html>',
    ].join('');
    const paths = new Set(['index.html', 'assets/early.js', 'assets/data.js', 'assets/app.js', 'assets/mod.js']);
    const scripts = projectScripts(html, 'index.html', paths);
    expect(scripts.map(s => ({ path: s.path, defer: Boolean(s.defer) }))).toEqual([
      { path: 'assets/early.js', defer: false },
      { path: 'assets/data.js', defer: true },
      { path: 'assets/app.js', defer: true },
      { path: 'assets/mod.js', defer: true },
    ]);
    const rendered = renderPreviewMarkup(
      html,
      [],
      {
        urls: new Map(),
        cssByUrl: new Map(),
        jsByPath: new Map([
          ['assets/early.js', 'window.__early = 1;'],
          ['assets/data.js', 'const ITEMS = [1];'],
          ['assets/app.js', 'document.getElementById("root").textContent = String(ITEMS[0]);'],
          ['assets/mod.js', 'export const modOk = true;'],
        ]),
      },
      chunk => chunk,
      scripts,
      paths,
    );
    const earlyIdx = rendered.indexOf('data-inlined="assets/early.js"');
    const modIdx = rendered.indexOf('data-inlined="assets/mod.js"');
    const rootIdx = rendered.indexOf('<div id="root"></div>');
    const dataIdx = rendered.indexOf('data-inlined="assets/data.js" data-od-deferred="1"');
    const appIdx = rendered.indexOf('data-inlined="assets/app.js" data-od-deferred="1"');
    const bodyCloseIdx = rendered.lastIndexOf('</body>');
    expect(earlyIdx).toBeGreaterThan(0);
    expect(earlyIdx).toBeLessThan(rootIdx);
    expect(modIdx).toBeGreaterThan(0);
    expect(modIdx).toBeLessThan(rootIdx);
    expect(dataIdx).toBeGreaterThan(rootIdx);
    expect(appIdx).toBeGreaterThan(dataIdx);
    expect(appIdx).toBeLessThan(bodyCloseIdx);
  });

  it('uses sandbox="allow-scripts" (never combined with allow-same-origin) for default HTML preview and switches cleanly to static sandbox in Visual Edit', async () => {
    const projectId = 'proj_7990_csp';
    const workspaceId = 'ws_personal_7990';
    const fixtureHtml = [
      '<!doctype html><html><head>',
      '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\';">',
      '</head><body>',
      '<section id="test-group"><h1 id="test-title">Two<br>lines</h1><img id="test-image" alt="Demo"></section>',
      '<button id="test-btn">Test</button>',
      '<script>document.getElementById("test-btn").onclick = () => { window.__clicked = true; };</script>',
      '</body></html>',
    ].join('\n');

    const caps = {
      canWrite: true, canComment: true, canFork: true, canRestoreVersion: true,
      canExport: true, canPublish: true, canStopShare: true, canManageProject: true,
    };
    const manifest = [
      { path: 'index.html', sizeBytes: fixtureHtml.length, blobSha256: 'a'.repeat(64), contentType: 'text/html; charset=utf-8' },
    ];
    const note = {
      projectId, commentId: 'note-1', filePath: 'index.html', status: 'open', canManage: true,
      body: 'Make this button wider', authorMemberId: 'mem_1', authorDisplayName: 'Alex', hasPreview: true, isStale: true,
      anchor: { selector: '#test-btn', label: 'Automatic element label' },
    };
    let failSave = true;
    let revision = 1;
    const savedMarkup: string[] = [];
    let pauseSave: Promise<void> | undefined;
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url, 'http://127.0.0.1:5173');
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'POST' && url.pathname === `/api/design/projects/${projectId}/snapshot`) {
        if (failSave) return Response.json({ error: { code: 'SAVE_FAILED' } }, { status: 500 });
        savedMarkup.push(JSON.parse(String(init?.body)).puts[0].content);
        if (pauseSave) await pauseSave;
        revision++;
        return Response.json({
          applied: true, revision: String(revision), versionId: 'ver_' + revision,
          version: { files_manifest: manifest, created_at: new Date().toISOString() },
        });
      }
      if (method === 'GET' && url.pathname === `/api/design/projects/${projectId}`) {
        return new Response(JSON.stringify({
          projectId, workspaceId, ownerMemberId: 'mem_1', visibility: 'private', projectMode: 'editable',
          isOwner: true, capabilities: caps, title: 'Matrix Fixture', description: '', templateId: null,
          entryPath: 'index.html', headRevision: String(revision), currentVersionId: 'ver_' + revision,
          createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), filesManifest: manifest,
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (method === 'GET' && url.pathname === `/api/design/projects/${projectId}/state`) {
        return new Response(JSON.stringify({
          projectId, headRevision: String(revision), currentVersionId: 'ver_' + revision, updatedAt: new Date().toISOString(),
          versionCount: 1, openCommentCount: 0, capabilities: caps,
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (method === 'GET' && url.pathname === `/api/design/projects/${projectId}/comments`) {
        return Response.json([note, { ...note, commentId: 'note-2', body: 'Another comment' }]);
      }
      if (url.pathname === `/api/design/projects/${projectId}/comments/note-1`) {
        if (method === 'PATCH') return Response.json({ ...note, body: JSON.parse(String(init?.body)).body });
        if (method === 'DELETE') return Response.json({ commentId: note.commentId });
      }
      if (method === 'GET' && url.pathname === `/api/design/projects/${projectId}/file`) {
        return new Response(fixtureHtml, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      }
      if (method === 'POST' && url.pathname === `/api/design/projects/${projectId}/preview-token`) {
        return new Response(JSON.stringify({ error: { code: 'PREVIEW_UNAVAILABLE' } }), { status: 503 });
      }
      return new Response('{}', { status: 404 });
    });
    vi.stubGlobal('fetch', mockFetch);

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    activeRoots.push({ root, container });

    const context = {
      workspaceId, workspaceName: 'Personal', workspaceType: 'personal' as const,
      workspaceMemberId: 'mem_1', role: 'owner' as const, memberStatus: 'active' as const,
      lifecycleState: 'active' as const, effectiveWriteAccess: 'writable' as const,
      permissions: { canShareProjects: true, canWriteSyncedFiles: true },
    };

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <OpenDesignToolbarProvider>
            <OpenDesignLocaleProvider locale="zh-CN">
              <OpenDesignRouterProvider route={{ kind: 'project', projectId, fileName: 'index.html' }} onNavigate={() => {}}>
                <CloudWorkspace
                  context={context}
                  workspaceMemberId="mem_1"
                  pilotEnabled={false}
                  select={async () => {}}
                  logout={async () => {}}
                  refreshSession={async () => {}}
                />
              </OpenDesignRouterProvider>
            </OpenDesignLocaleProvider>
          </OpenDesignToolbarProvider>
        </I18nProvider>,
      );
    });
    await flushUi();
    await flushUi();

    // Default HTML preview -> interactive opaque sandbox with strictly one CSP permitting inline scripts.
    const iframe = container.querySelector('iframe') as HTMLIFrameElement | null;
    expect(iframe).not.toBeNull();
    expect(iframe!.getAttribute('data-preview-mode')).toBe('interactive');
    expect(iframe!.getAttribute('sandbox')).toBe('allow-scripts');
    expect(container.querySelector('[data-testid^="cloud-canvas-pin-"]')).toBeNull();
    const srcDoc = iframe!.getAttribute('srcdoc') ?? '';
    expect(srcDoc.match(/<meta\b[^>]*http-equiv="Content-Security-Policy"/gi) ?? []).toHaveLength(1);
    expect(srcDoc).toContain("script-src 'unsafe-inline' blob:");
    expect(container.querySelector('[data-testid="cloud-preview-scripts-paused"]')).toBeNull();

    // Closing properties keeps visual editing active until the toolbar toggle is pressed.
    const edit = container.querySelector<HTMLButtonElement>('button[aria-label="可视化手改"]')!;
    const historyTools = () => container.querySelector<HTMLElement>('[data-studio-toolbar] [data-testid="cloud-visual-history"]');
    const historyAction = (name: string) => historyTools()?.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`);
    expect(historyTools()).toBeNull();
    await act(async () => edit.click());
    await flushUi();
    const fullPanel = () => container.querySelector<HTMLElement>('[data-testid="cloud-visual-edit-panel"]');
    const quickBar = () => container.querySelector<HTMLElement>('[data-testid="cloud-visual-quick-bar"]');
    const quickFooter = () => container.querySelector<HTMLElement>('[data-testid="cloud-visual-quick-footer"]');
    const expand = () => act(async () => quickBar()!.querySelector<HTMLButtonElement>('button[aria-label="更多属性"]')!.click());
    const preview = container.querySelector('iframe')!;
    expect(preview.dataset.previewMode).toBe('static');
    expect(historyAction('撤销')?.disabled).toBe(true);
    expect(historyAction('重做')?.disabled).toBe(true);
    expect(fullPanel()).toBeNull();
    expect(quickBar()).toBeNull();
    expect(edit.getAttribute('aria-pressed')).toBe('true');

    // Provide the static iframe document explicitly since the test DOM doesn't load srcdoc.
    const editDoc = new DOMParser().parseFromString(fixtureHtml, 'text/html');
    Object.defineProperty(editDoc, 'URL', { value: 'about:srcdoc' });
    Object.defineProperty(preview, 'contentDocument', { value: editDoc, configurable: true });
    await act(async () => { preview.dispatchEvent(new Event('load')); });
    expect(quickBar()).toBeNull();
    await act(async () => editDoc.getElementById('test-title')!.click());
    expect(fullPanel()).toBeNull();
    expect(quickBar()!.querySelector('[aria-label="字号"]')).not.toBeNull();
    const bold = quickBar()!.querySelector<HTMLButtonElement>('button[aria-label="加粗"]')!;
    await act(async () => bold.click());
    expect(editDoc.getElementById('test-title')!.style.fontWeight).toBe('700');
    expect(historyAction('撤销')?.disabled).toBe(false);
    expect(quickFooter()?.childElementCount ?? 0).toBe(0);
    expect(bold.getAttribute('aria-pressed')).toBe('true');
    await expand();
    expect(fullPanel()!.querySelector('[aria-label="字重"]')?.textContent).toContain('700');
    expect(fullPanel()!.querySelector('[aria-label="撤销"]')).toBeNull();
    expect(historyAction('撤销')?.disabled).toBe(false);
    expect(quickBar()).toBeNull();
    expect(quickFooter()).toBeNull();
    await act(async () => {
      fullPanel()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(quickBar()!.querySelector('[aria-label="加粗"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(edit.getAttribute('aria-pressed')).toBe('true');
    await act(async () => editDoc.getElementById('test-image')!.click());
    expect(quickBar()!.querySelector('[data-testid="cloud-visual-image-upload"]')).not.toBeNull();
    expect(quickBar()!.querySelector('[aria-label="字号"]')).toBeNull();
    await act(async () => editDoc.getElementById('test-group')!.click());
    expect(quickBar()!.querySelector('[aria-label="内边距"]')).not.toBeNull();
    await expand();
    await act(async () => editDoc.getElementById('test-btn')!.click());
    expect(quickBar()!.querySelector('[aria-label="跳转链接"]')).not.toBeNull();
    expect(fullPanel()).toBeNull();
    await expand();
    const panel = fullPanel()!;
    expect(panel.parentElement?.parentElement).toBe(preview.parentElement);
    expect(quickBar()).toBeNull();
    expect(quickFooter()).toBeNull();
    expect(editDoc.head.textContent).toContain('cursor: pointer');
    expect(panel.querySelector('input[placeholder*="评论"]')).toBeNull();
    expect(panel.textContent).not.toContain(note.body);
    expect(container.querySelector('[data-testid^="cloud-canvas-pin-"]')).toBeNull();
    const field = panel.querySelector<HTMLTextAreaElement>('textarea[aria-label="文本内容"]')!;
    expect(field.dataset.formControl).toBe('boxed');
    expect(field.dataset.formDensity).toBe('regular');
    await act(async () => setTextareaValue(field, 'Unsaved label'));
    const backspace = new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true });
    await act(async () => { field.dispatchEvent(backspace); });
    expect(backspace.defaultPrevented).toBe(false);
    expect(editDoc.getElementById('test-btn')?.textContent).toBe('Unsaved label');

    await act(async () => panel.querySelector<HTMLButtonElement>('button[aria-label="关闭"]')!.click());
    await flushUi();
    expect(container.querySelector('[data-testid="cloud-visual-edit-panel"]')).toBeNull();
    expect(container.querySelector('iframe')).toBe(preview);
    expect(edit.getAttribute('aria-pressed')).toBe('true');
    expect(editDoc.head.textContent).toContain('cursor: pointer');
    expect(panel.querySelector('input[placeholder*="评论"]')).toBeNull();
    expect(panel.textContent).not.toContain(note.body);
    expect(quickBar()).not.toBeNull();
    expect(historyAction('撤销')?.disabled).toBe(false);
    await expand();
    expect(fullPanel()!.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe('Unsaved label');

    await act(async () => edit.click());
    await flushUi();
    expect(editDoc.head.textContent).not.toContain('cursor: pointer');
    expect(historyTools()).toBeNull();
    expect(container.querySelector('iframe')?.dataset.previewMode).toBe('interactive');
    expect(container.querySelector('iframe')?.getAttribute('srcdoc')).toContain('Unsaved label');
    expect(container.querySelector('iframe')?.getAttribute('srcdoc')).not.toContain('cursor: pointer');
    expect(edit.getAttribute('aria-pressed')).toBe('false');

    await act(async () => edit.click());
    await flushUi();
    // Re-enter with the edits and undo stack intact, but no implicit delete target.
    const reopened = container.querySelector('iframe')!;
    expect(reopened.srcdoc).toContain('Unsaved label');
    const reopenedDoc = new DOMParser().parseFromString(reopened.srcdoc, 'text/html');
    Object.defineProperty(reopenedDoc, 'URL', { value: 'about:srcdoc' });
    Object.defineProperty(reopened, 'contentDocument', { value: reopenedDoc, configurable: true });
    await act(async () => { reopened.dispatchEvent(new Event('load')); });
    expect(quickBar()).toBeNull();
    expect(fullPanel()).toBeNull();
    expect(historyAction('撤销')?.disabled).toBe(false);
    const deleteWithoutSelection = new KeyboardEvent('keydown', { key: 'Delete', cancelable: true });
    await act(async () => { reopenedDoc.onkeydown!(deleteWithoutSelection); });
    expect(deleteWithoutSelection.defaultPrevented).toBe(false);
    expect(reopenedDoc.getElementById('test-btn')?.textContent).toBe('Unsaved label');
    await act(async () => reopenedDoc.getElementById('test-title')!.click());
    expect(quickBar()).not.toBeNull();
    await act(async () => edit.click());
    await flushUi();

    // Ordinary HTML never shows notes. Comments still use the scriptless inspection sandbox.
    expect(container.querySelector('[data-testid="cloud-speaker-notes-toggle"]')).toBeNull();
    expect(container.querySelector('[data-testid="cloud-speaker-notes-panel"]')).toBeNull();
    expect(container.querySelector('iframe')?.srcdoc).not.toContain('data-od-preview-slides');
    const commentsToggle = container.querySelector<HTMLButtonElement>('button[aria-label="评论"]')!;
    await act(async () => commentsToggle.click());
    await flushUi();

    const staticIframe = container.querySelector('iframe') as HTMLIFrameElement | null;
    expect(staticIframe!.getAttribute('data-preview-mode')).toBe('static');
    expect(staticIframe!.getAttribute('sandbox')).toBe('allow-same-origin');
    const staticSrcDoc = staticIframe!.getAttribute('srcdoc') ?? '';
    expect(staticSrcDoc.match(/<meta\b[^>]*http-equiv="Content-Security-Policy"/gi) ?? []).toHaveLength(1);
    expect(staticSrcDoc).not.toContain('script-src');
    expect(container.querySelector('[data-testid="cloud-preview-scripts-paused"]')).toBeNull();

    const commentsDoc = new DOMParser().parseFromString(fixtureHtml, 'text/html');
    Object.defineProperty(commentsDoc, 'URL', { value: 'about:srcdoc' });
    Object.defineProperty(staticIframe!, 'contentDocument', { value: commentsDoc, configurable: true });
    const target = commentsDoc.getElementById('test-btn')!;
    target.id = 'changed-btn';
    await act(async () => { staticIframe!.dispatchEvent(new Event('load')); });
    const missingCard = container.querySelector('[data-testid="cloud-comment-card-note-1"]')!;
    expect(missingCard.textContent).toContain('原元素已删除或变更');
    expect(missingCard.textContent).not.toContain('基于旧版');
    target.id = 'test-btn';
    await act(async () => { staticIframe!.dispatchEvent(new Event('load')); });
    const pin = container.querySelector<HTMLElement>('[data-testid="cloud-canvas-pin-note-1"]')!;
    expect(pin.getAttribute('aria-label')).toContain('Alex');
    const pinColor = pin.querySelector<HTMLElement>('[data-slot="avatar"]')!.style.backgroundColor;
    expect(pinColor).toMatch(/^var\(--motion-(selected|success|warning|danger)\)$/);
    expect(pin.textContent).toBe('A');
    const card = container.querySelector<HTMLElement>('[data-testid="cloud-comment-card-note-1"]')!;
    expect(card.querySelector<HTMLElement>('[data-slot="avatar"]')!.style.backgroundColor).toBe(pinColor);
    expect(card.querySelector('[data-slot="avatar-fallback"]')?.textContent).toBe('A');
    expect(card.textContent).not.toContain('原元素已删除或变更');
    expect(card.textContent).not.toContain('基于旧版');
    expect(card.textContent).not.toContain(note.anchor.label);
    expect(card.querySelector('img[alt="评论快照"]')).toBeNull();
    await act(async () => card.click());
    await flushUi();
    let detail = container.querySelector('[data-testid="cloud-canvas-comment"]')!;
    expect(detail.textContent).toContain('Make this button wider');
    expect(detail.querySelector<HTMLElement>('[data-slot="avatar"]')!.style.backgroundColor).toBe(pinColor);
    expect(detail.querySelector('[data-slot="avatar-fallback"]')?.textContent).toBe('A');
    const sidebar = card.closest('aside')!;
    const collapse = sidebar.querySelector<HTMLButtonElement>('button[aria-label="收起评论区"]')!;
    await act(async () => collapse.click());
    expect(sidebar.hidden).toBe(true);
    expect(commentsToggle.getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelector('iframe')).toBe(staticIframe);
    expect(detail.isConnected).toBe(true);
    expect(pin.isConnected).toBe(true);
    const rail = container.querySelector('[data-testid="cloud-comment-rail"]')!;
    const avatar = rail.querySelector<HTMLButtonElement>('button[aria-label="Alex · Make this button wider"]')!;
    async function chooseAction(label: string) {
      await act(async () => detail.querySelector<HTMLButtonElement>('button[aria-label="更多操作"]')!.click());
      await flushUi();
      const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(el => el.textContent === label);
      await act(async () => item!.click());
      await flushUi();
    }
    expect(avatar.getAttribute('aria-current')).toBe('true');
    await chooseAction('编辑');
    expect(detail.querySelector('textarea')).not.toBeNull();
    await act(async () => detail.querySelector<HTMLButtonElement>('button[aria-label="关闭"]')!.click());
    expect(avatar.getAttribute('aria-current')).toBe('false');
    expect(sidebar.querySelector('textarea')).toBeNull();
    const otherPin = container.querySelector<HTMLButtonElement>('[data-testid="cloud-canvas-pin-note-2"]')!;
    await act(async () => otherPin.click());
    detail = container.querySelector('[data-testid="cloud-canvas-comment"]')!;
    expect(detail.textContent).toContain('Another comment');
    await chooseAction('编辑');
    expect(detail.querySelector('textarea')).not.toBeNull();
    await act(async () => avatar.click());
    expect(sidebar.querySelector('textarea')).toBeNull();
    expect(container.querySelector('[data-testid="cloud-canvas-comment"] button[aria-label="更多操作"]')).not.toBeNull();
    await flushUi();
    expect(sidebar.hidden).toBe(true);
    expect(avatar.getAttribute('aria-current')).toBe('true');
    expect(container.querySelector('[data-testid="cloud-canvas-comment"]')?.textContent).toContain(note.body);
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="展开评论区"]')!.click());
    expect(sidebar.hidden).toBe(false);
    expect(rail.isConnected).toBe(false);
    detail = container.querySelector('[data-testid="cloud-canvas-comment"]')!;
    expect(card.isConnected).toBe(true);
    const handoff = vi.fn((event: Event) => {
      event.preventDefault();
      return (event as CustomEvent).detail.commentIds;
    });
    container.addEventListener('od:design-comment-batch-handoff', handoff);
    await act(async () => detail.querySelector<HTMLButtonElement>('button[aria-label="发送给agent"]')!.click());
    expect(handoff).toHaveReturnedWith(['note-1']);
    await act(async () => detail.querySelector<HTMLButtonElement>('button[aria-label="关闭"]')!.click());
    expect(container.querySelector('[data-testid="cloud-canvas-comment"]')).toBeNull();
    await act(async () => pin.click());
    await flushUi();
    const popup = container.querySelector('[data-testid="cloud-canvas-comment"]')!;
    detail = popup;
    await chooseAction('编辑');
    const editor = popup.querySelector<HTMLTextAreaElement>('textarea[data-form-control="boxed"]')!;
    expect(editor.value).toBe(note.body);
    expect(card.querySelector('textarea')).toBeNull();
    act(() => setTextareaValue(editor, 'Use a wider button'));
    await act(async () => popup.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
    await flushUi();
    expect(popup.textContent).toContain('Use a wider button');
    expect(card.textContent).toContain('Use a wider button');
    await chooseAction('删除');
    expect(container.querySelector('[data-testid="cloud-canvas-comment"]')).toBeNull();
    expect(pin.isConnected).toBe(false);
    expect(card.isConnected).toBe(false);
    expect(commentsToggle.getAttribute('aria-pressed')).toBe('true');

    // Both drawing tools leave scrolling to the iframe and capture drags there.
    const tools = container.querySelectorAll<HTMLButtonElement>('[data-testid="cloud-annotate-toolbar"] button');
    const selectTool = (label: string) => act(async () => [...tools].find(b => b.textContent === label)!.click());
    const viewport = { clientWidth: { value: 640 }, clientHeight: { value: 480 } };
    Object.defineProperties(commentsDoc.documentElement, viewport);
    for (const [tool, shape] of [['框选', 'rect'], ['涂鸦', 'polyline']]) {
      await selectTool(tool);
      expect(container.querySelector('iframe')).toBe(staticIframe);
      const overlay = container.querySelector<SVGSVGElement>('[data-testid="cloud-annotate-svg-overlay"]')!;
      Object.defineProperties(overlay.parentElement!, viewport);
      const wheel = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 120 });
      commentsDoc.body.dispatchEvent(wheel);
      expect(wheel.defaultPrevented).toBe(false);
      const pointer = (type: string, x: number) => new PointerEvent(type, {
        bubbles: true, cancelable: true, pointerId: 1, button: 0, clientX: x, clientY: x,
      });
      await act(async () => {
        commentsDoc.body.dispatchEvent(pointer('pointerdown', 30));
        commentsDoc.body.dispatchEvent(pointer('pointermove', 100));
      });
      expect(overlay.querySelector(shape)).toBeTruthy();
      Object.defineProperty(overlay, 'getBBox', { configurable: true, value: () => new DOMRect(0, 0, 0.2, 0.2) });
      await act(async () => { commentsDoc.body.dispatchEvent(pointer('pointerup', 100)); });
      expect(container.querySelector('[data-testid="cloud-annotate-composer"]')).toBeTruthy();
      const win = staticIframe!.contentWindow!;
      for (const y of [120, 0]) {
        Object.defineProperty(win, 'scrollY', { configurable: true, value: y });
        await act(async () => { win.dispatchEvent(new Event('scroll')); });
        expect(overlay.style.transform).toBe(`translate(0px, ${-y}px)`);
      }
    }
    await selectTool('点选');
    expect(container.querySelector('[data-testid="cloud-annotate-svg-overlay"]')).toBeNull();
    expect(commentsDoc.head.textContent).not.toContain('crosshair');

    // Escape exits either mode without discarding visual edits.
    for (const trigger of [commentsToggle, edit]) {
      if (trigger === edit) await act(async () => edit.click());
      await flushUi();
      expect(trigger.getAttribute('aria-pressed')).toBe('true');
      await act(async () => {
        trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      });
      await flushUi();
      expect(trigger.getAttribute('aria-pressed')).toBe('false');
      expect(container.querySelector('iframe')?.getAttribute('data-preview-mode')).toBe('interactive');
      expect(container.querySelector('iframe')?.getAttribute('srcdoc')).toContain('Unsaved label');
    }
    await act(async () => commentsToggle.click());
    await flushUi();

    // Turning the mode off also removes the collapsed rail. Reopening starts expanded.
    const collapseAgain = container.querySelector<HTMLButtonElement>('button[aria-label="收起评论区"]')!;
    await act(async () => collapseAgain.click());
    await act(async () => commentsToggle.click());
    await flushUi();
    expect(container.querySelector('button[aria-label="展开评论区"]')).toBeNull();
    expect(container.querySelector('[data-testid="cloud-comment-stream"]')).toBeNull();
    await act(async () => commentsToggle.click());
    await flushUi();
    expect(container.querySelector('[data-testid="cloud-comment-stream"]')?.closest('aside')?.hidden).toBe(false);
    await act(async () => commentsToggle.click());
    await flushUi();
    const resumedIframe = container.querySelector('iframe') as HTMLIFrameElement | null;
    expect(resumedIframe!.getAttribute('data-preview-mode')).toBe('interactive');
    expect(resumedIframe!.getAttribute('sandbox')).toBe('allow-scripts');
    expect(container.querySelector('[data-testid="cloud-preview-scripts-paused"]')).toBeNull();
    // A failed autosave leaves edits intact. A successful retry keeps both history stacks.
    await act(async () => edit.click());
    await flushUi();
    const footerAction = (name: string) => [...quickFooter()!.querySelectorAll('button')]
      .find(btn => btn.getAttribute('aria-label') === name || btn.textContent === name);
    expect(footerAction('保存')).toBeUndefined();
    expect(footerAction('放弃')).toBeUndefined();
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 680)); });
    expect(footerAction('重试保存')).toBeDefined();
    failSave = false;
    await act(async () => footerAction('重试保存')!.click());
    await flushUi();
    expect(savedMarkup.at(-1)).toContain('Unsaved label');
    expect(edit.getAttribute('aria-pressed')).toBe('true');
    expect(footerAction('重试保存')).toBeUndefined();
    expect(historyAction('撤销')?.disabled).toBe(false);
    expect(document.querySelector('[data-toast-tone="info"]')).toBeNull();
    vi.useFakeTimers();
    try {
      const advanceSave = () => act(async () => { await vi.advanceTimersByTimeAsync(650); });
      await act(async () => historyAction('撤销')!.click());
      await advanceSave();
      expect(savedMarkup).toHaveLength(2);
      expect(savedMarkup.at(-1)).not.toContain('Unsaved label');
      await act(async () => historyAction('重做')!.click());
      await advanceSave();
      expect(savedMarkup).toHaveLength(3);
      expect(savedMarkup.at(-1)).toContain('Unsaved label');

      // Simulate the iframe document after redo. Undo the deletion before the server acknowledges it.
      const frame = container.querySelector('iframe')!;
      const doc = new DOMParser().parseFromString(savedMarkup.at(-1)!, 'text/html');
      Object.defineProperty(doc, 'URL', { value: 'about:srcdoc' });
      Object.defineProperty(frame, 'contentDocument', { value: doc, configurable: true });
      await act(async () => {
        frame.dispatchEvent(new Event('load'));
        doc.getElementById('test-btn')!.click();
      });
      let finishSave!: () => void;
      pauseSave = new Promise(resolve => { finishSave = resolve; });
      const deleteKey = new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true });
      await act(async () => { doc.onkeydown!(deleteKey); });
      expect(deleteKey.defaultPrevented).toBe(true);
      expect(doc.getElementById('test-btn')).toBeNull();
      await advanceSave();
      expect(savedMarkup).toHaveLength(4);
      expect(savedMarkup.at(-1)).not.toContain('Unsaved label');
      await act(async () => historyAction('撤销')!.click());
      await act(async () => { finishSave(); });
      await advanceSave();
      expect(savedMarkup).toHaveLength(5);
      expect(savedMarkup.at(-1)).toContain('Unsaved label');
      expect(historyAction('重做')?.disabled).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('hasVisibleBodyContent detects empty, comment-only, and non-visible HTML bodies (OPEND-7910 / EDIT-06)', () => {
    expect(hasVisibleBodyContent('')).toBe(false);
    expect(hasVisibleBodyContent('<!doctype html><html><body></body></html>')).toBe(false);
    expect(hasVisibleBodyContent('<html><body>   <!-- comment only -->  </body></html>')).toBe(false);
    expect(hasVisibleBodyContent('<html><body><style>body{color:red}</style><script>1</script><div hidden>x</div><p style="display:none">y</p></body></html>')).toBe(false);
    expect(hasVisibleBodyContent('<html><body><main><h1>Visible heading</h1></main></body></html>')).toBe(true);
    expect(hasVisibleBodyContent('<html><body>Direct visible text</body></html>')).toBe(true);
  });

  it('scales fixed 1920x1080 deck stages cleanly in interactive and script-paused preview panes', () => {
    const fixedDeckHtml = '<!doctype html><html><head><style>#stage{width:1920px;height:1080px}</style></head><body><div id="viewport"><div id="stage"><section class="slide">1</section><section class="slide">2</section></div></div></body></html>';
    const landingHtml = '<!doctype html><html><head><style>body{max-width:1280px}</style></head><body><main><h1>Landing</h1></main></body></html>';

    const interactiveDeck = buildInteractivePreviewSrcDoc(fixedDeckHtml, "default-src 'none'; script-src 'unsafe-inline'");
    expect(interactiveDeck).toContain('data-od-preview-stage-fit="1"');
    const interactiveLanding = buildInteractivePreviewSrcDoc(landingHtml, "default-src 'none'; script-src 'unsafe-inline'");
    expect(interactiveLanding).not.toContain('data-od-preview-stage-fit="1"');

    const staticDeck = buildStaticPreviewSrcDoc(fixedDeckHtml, "default-src 'none'; style-src 'unsafe-inline'");
    expect(staticDeck).toContain('[data-od-preview-fit-stage="1"]');

    const doc = document.implementation.createHTMLDocument('deck');
    doc.body.innerHTML = '<div id="viewport"><div id="stage"><section class="slide">1</section><section class="slide">2</section></div></div>';
    Object.defineProperty(doc.documentElement, 'clientWidth', { value: 520, configurable: true });
    Object.defineProperty(doc.documentElement, 'clientHeight', { value: 680, configurable: true });
    const stage = doc.getElementById('stage')!;
    Object.defineProperty(stage, 'offsetWidth', { value: 1920, configurable: true });
    Object.defineProperty(stage, 'offsetHeight', { value: 1080, configurable: true });

    expect(fitFixedDeckStageInDoc(doc)).toBe(true);
    expect(stage.getAttribute('data-od-preview-fit-stage')).toBe('1');
    expect(Number(doc.documentElement.style.getPropertyValue('--od-preview-stage-scale'))).toBeCloseTo(520 / 1920, 4);

    // Fixed-pixel 3:4 poster stage (e.g. 1080x1440 with body overflow: hidden) must also be detected & centered.
    const fixedPosterHtml = '<!doctype html><html><head><style>body{overflow:hidden;display:grid;place-items:center}.stage{width:1080px;height:1440px}</style></head><body><div class="stage" id="stage"><h1>Poster</h1></div></body></html>';
    expect(buildInteractivePreviewSrcDoc(fixedPosterHtml, "default-src 'none'; script-src 'unsafe-inline'")).toContain('data-od-preview-stage-fit="1"');
  });

  it('injects runtime asset map for JS-assigned local SVG/image paths in interactive srcdoc without relaxing CSP (OPEND-8105)', () => {
    const html = '<!doctype html><html><head></head><body><img id="av"><script>document.getElementById("av").src="./assets/portrait-a.svg";</script></body></html>';
    const assetUrls = new Map([
      ['assets/portrait-a.svg', 'data:image/svg+xml,%3Csvg%3E%3C/svg%3E'],
      ['assets/unused.png', 'data:image/png;base64,AAAA'],
    ]);
    const srcDoc = buildInteractivePreviewSrcDoc(html, "default-src 'none'; script-src 'unsafe-inline'; img-src data: blob:", {
      assetUrls,
      entryPath: 'index.html',
    });
    expect(srcDoc).toContain('data-od-preview-asset-map="1"');
    expect(srcDoc).toContain('"assets/portrait-a.svg":"data:image/svg+xml,%3Csvg%3E%3C/svg%3E"');
    expect(srcDoc).not.toContain('assets/unused.png');
  });

  it('inlines raster preview assets as data URLs for opaque-origin interactive srcdoc without corrupting query suffixes', async () => {
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).buffer;
    const dataUrl = await bytesToPreviewAssetUrl(pngBytes, 'image/png');
    expect(dataUrl.startsWith('data:image/png;base64,')).toBe(true);
    expect(dataUrl).not.toContain('blob:');

    const html = '<main><img src="./assets/hero.png?v=2" alt="Hero" /><div style="background-image:url(\'assets/hero.png?v=3\')"></div></main>';
    const rewritten = rewriteProjectAssetRefsToRawUrls(
      html,
      'index.html',
      new Set(['index.html', 'assets/hero.png']),
      () => dataUrl,
    );
    expect(rewritten).toContain(`src="${dataUrl}"`);
    expect(rewritten).toContain(`url('${dataUrl}')`);
    expect(rewritten).not.toContain('?v=2');
    expect(rewritten).not.toContain('?v=3');
  });

  it('injects a read-only in-memory fetch shim for project JSON/CSV data files in interactive srcdoc while keeping connect-src none', async () => {
    const policy = "default-src 'none'; script-src 'unsafe-inline' blob:; style-src 'unsafe-inline' blob:; img-src data: blob:; font-src data: blob:; media-src data: blob:; base-uri 'none'; form-action 'none'; connect-src 'none'";
    const dataFiles = new Map([
      ['data.json', { text: '{"gmv":653000000,"title":"NexusPay</script>"}', contentType: 'application/json; charset=utf-8' }],
    ]);
    const srcDoc = buildInteractivePreviewSrcDoc(
      '<html><head></head><body><div id="kpi"></div><script>fetch("./data.json?t=1")</script></body></html>',
      policy,
      { dataFiles, entryPath: 'index.html' },
    );
    expect(srcDoc).toContain("connect-src 'none'");
    expect(srcDoc).toContain('data-od-preview-data-shim="1"');
    expect(srcDoc).not.toContain('NexusPay</script>');
    expect(srcDoc).toContain('NexusPay\\u003c/script>');
    // Shim executes before author <script>.
    expect(srcDoc.indexOf('data-od-preview-data-shim="1"')).toBeLessThan(srcDoc.indexOf('fetch("./data.json?t=1")'));

    // Execute the shim in a mock window and verify fetch('./data.json?t=1') resolves to the inlined JSON
    // while external HTTPS URLs still delegate to the original fetch.
    const shimMatch = srcDoc.match(/<script data-od-preview-data-shim="1">([\s\S]*?)<\/script>/);
    expect(shimMatch).toBeTruthy();
    const delegated: string[] = [];
    const fakeWindow: Record<string, unknown> = {
      fetch: (url: string) => {
        delegated.push(url);
        return Promise.reject(new TypeError('blocked by CSP'));
      },
    };
    const runShim = new Function('window', 'Response', 'URL', 'XMLHttpRequest', shimMatch![1]);
    runShim(fakeWindow, Response, URL, undefined);
    const localResp = await (fakeWindow.fetch as typeof fetch)('./data.json?cache=no');
    expect(localResp.status).toBe(200);
    expect(await localResp.json()).toEqual({ gmv: 653000000, title: 'NexusPay</script>' });
    await expect((fakeWindow.fetch as typeof fetch)('https://evil.example/data.json')).rejects.toThrow('blocked by CSP');
    expect(delegated).toEqual(['https://evil.example/data.json']);
  });

  it('bundles local ES module imports (static, dynamic, transitive, and importmap) for opaque interactive srcdoc without relaxing CSP', () => {
    const policy = "default-src 'none'; script-src 'unsafe-inline' blob:; style-src 'unsafe-inline' blob:; img-src data: blob:; font-src data: blob:; media-src data: blob:; base-uri 'none'; form-action 'none'; connect-src 'none'";
    const markup = '<!doctype html><html><head><script type="importmap">{"imports":{"three":"./assets/three.module.js"}}</script></head><body><script type="module" src="./assets/app.js"></script></body></html>';
    const paths = new Set(['index.html', 'assets/app.js', 'assets/math.js', 'assets/three.module.js']);
    const jsByPath = new Map([
      ['assets/app.js', 'import { factor } from "./math.js";\nasync function init(){ const T = await import("./three.module.js"); return [factor, T]; }'],
      ['assets/math.js', 'export const factor = 2; // </script>'],
      ['assets/three.module.js', 'export const REVISION = "160";'],
    ]);
    const scripts = projectScripts(markup, 'index.html', paths);
    const body = renderPreviewMarkup(markup, [], { urls: new Map(), cssByUrl: new Map(), jsByPath }, html => html, scripts, paths);
    const srcDoc = buildInteractivePreviewSrcDoc(body, policy, { jsByPath, paths, entryPath: 'index.html' });

    expect(srcDoc).toContain("script-src 'unsafe-inline' blob:");
    expect(srcDoc).toContain("connect-src 'none'");
    expect(srcDoc).toContain('data-od-preview-module-map="1"');
    expect(srcDoc).toContain('@od-local/assets/math.js');
    expect(srcDoc).toContain('@od-local/assets/three.module.js');
    expect(srcDoc).toContain('"three":"@od-local/assets/three.module.js"');
    expect(srcDoc).not.toContain('// </script>');
    expect(srcDoc).toContain('\\u003c/script>');
    // Bootstrap importmap script must precede the inlined module script.
    expect(srcDoc.indexOf('data-od-preview-module-map="1"')).toBeLessThan(srcDoc.indexOf('data-inlined="assets/app.js"'));
  });

  it('defers iframe srcdoc until linked project stylesheets load and caches them across Code <-> Preview switches (no FOUC)', async () => {
    const projectId = 'proj_fouc_css';
    const workspaceId = 'ws_fouc';
    const html = '<!doctype html><html><head><link rel="stylesheet" href="./assets/deck.css" /></head><body><main class="deck"><h1>LATTICE</h1></main></body></html>';
    const deckCss = '.deck { background: #07131a; color: #f4f7f5; }';

    let resolveCss!: (resp: Response) => void;
    let cssFetchCount = 0;

    const caps = {
      canWrite: true, canComment: true, canFork: true, canRestoreVersion: true,
      canExport: true, canPublish: true, canStopShare: true, canManageProject: true,
    };
    const manifest = [
      { path: 'index.html', sizeBytes: html.length, blobSha256: '1'.repeat(64), contentType: 'text/html; charset=utf-8' },
      { path: 'assets/deck.css', sizeBytes: deckCss.length, blobSha256: '2'.repeat(64), contentType: 'text/css; charset=utf-8' },
    ];

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url, 'http://127.0.0.1:5173');
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'GET' && url.pathname === `/api/design/projects/${projectId}`) {
        return new Response(JSON.stringify({
          projectId, workspaceId, ownerMemberId: 'mem_1', visibility: 'private', projectMode: 'editable',
          isOwner: true, capabilities: caps, title: 'Deck FOUC Fixture', description: '', templateId: null,
          entryPath: 'index.html', headRevision: '1', currentVersionId: 'ver_1',
          createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), filesManifest: manifest,
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (method === 'GET' && url.pathname === `/api/design/projects/${projectId}/state`) {
        return new Response(JSON.stringify({
          projectId, headRevision: '1', currentVersionId: 'ver_1', updatedAt: new Date().toISOString(),
          versionCount: 1, openCommentCount: 0, capabilities: caps,
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (method === 'GET' && url.pathname === `/api/design/projects/${projectId}/comments`) {
        return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (method === 'GET' && url.pathname === `/api/design/projects/${projectId}/file`) {
        const filePath = url.searchParams.get('filePath');
        if (filePath === 'index.html') {
          return new Response(html, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
        }
        if (filePath === 'assets/deck.css') {
          cssFetchCount += 1;
          return await new Promise<Response>(resolve => {
            resolveCss = resolve;
          });
        }
      }
      if (method === 'POST' && url.pathname === `/api/design/projects/${projectId}/preview-token`) {
        return new Response(JSON.stringify({ error: { code: 'PREVIEW_UNAVAILABLE' } }), { status: 503 });
      }
      return new Response('{}', { status: 404 });
    });
    vi.stubGlobal('fetch', mockFetch);

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    activeRoots.push({ root, container });

    const context = {
      workspaceId, workspaceName: 'Personal', workspaceType: 'personal' as const,
      workspaceMemberId: 'mem_1', role: 'owner' as const, memberStatus: 'active' as const,
      lifecycleState: 'active' as const, effectiveWriteAccess: 'writable' as const,
      permissions: { canShareProjects: true, canWriteSyncedFiles: true },
    };

    await act(async () => {
      root.render(
        <OpenDesignLocaleProvider locale="zh-CN">
          <OpenDesignRouterProvider route={{ kind: 'project', projectId, fileName: 'index.html' }} onNavigate={() => {}}>
            <CloudWorkspace
              context={context}
              workspaceMemberId="mem_1"
              pilotEnabled={false}
              select={async () => {}}
              logout={async () => {}}
              refreshSession={async () => {}}
            />
          </OpenDesignRouterProvider>
        </OpenDesignLocaleProvider>,
      );
    });
    await flushUi();
    await flushUi();
    await flushUi();
    await flushUi();

    // While assets/deck.css is still in flight, do not render unstyled raw HTML into an iframe.
    expect(cssFetchCount).toBe(1);
    expect(container.querySelector('iframe')).toBeNull();
    expect(container.querySelector('[data-preview-loading="true"]')).not.toBeNull();

    // Resolve stylesheet -> iframe mounts once with inlined CSS.
    await act(async () => {
      resolveCss(new Response(deckCss, { status: 200, headers: { 'Content-Type': 'text/css; charset=utf-8' } }));
    });
    await flushUi();
    await flushUi();

    const firstIframe = container.querySelector('iframe') as HTMLIFrameElement | null;
    expect(firstIframe).not.toBeNull();
    expect(firstIframe!.getAttribute('srcdoc')).toContain('.deck { background: #07131a; color: #f4f7f5; }');
    expect(firstIframe!.getAttribute('srcdoc')).not.toContain('href="./assets/deck.css"');

    // Switch to Code view and back to Preview -> instant synchronous cache hit, zero re-fetch, zero loading flash.
    const codeTab = Array.from(container.querySelectorAll('button')).find(btn => btn.textContent?.includes('代码'));
    const previewTab = Array.from(container.querySelectorAll('button')).find(btn => btn.textContent?.includes('预览'));
    expect(codeTab).toBeTruthy();
    expect(previewTab).toBeTruthy();

    await act(async () => { codeTab!.click(); });
    await flushUi();
    expect(container.querySelector('textarea')?.value).toContain('LATTICE');

    await act(async () => { previewTab!.click(); });
    // Even before flushing extra ticks, cached CSS is immediately present on the restored iframe.
    const restoredIframe = container.querySelector('iframe') as HTMLIFrameElement | null;
    expect(restoredIframe).not.toBeNull();
    expect(container.querySelector('[data-preview-loading="true"]')).toBeNull();
    expect(restoredIframe!.getAttribute('srcdoc')).toContain('.deck { background: #07131a; color: #f4f7f5; }');
    expect(cssFetchCount).toBe(1);
  });
});

describe('OPEND-8284 fitFixedDeckStageInDoc scales <deck-stage> decks cleanly in narrow speaker-notes split panes', () => {
  it('applies uniform zoom scale when viewport width is narrower than <deck-stage> authored width and resets when wide', async () => {
    const { fitFixedDeckStageInDoc } = await import('../../../packages/opendesign-studio/src/components/cloud/preview-stylesheets');
    const doc = document.implementation.createHTMLDocument('deck');
    doc.body.innerHTML = '<deck-stage width="1920" height="1080"><section>Slide 1</section><section>Slide 2</section></deck-stage>';
    Object.defineProperty(doc.documentElement, 'clientWidth', { configurable: true, value: 420 });
    Object.defineProperty(doc.documentElement, 'clientHeight', { configurable: true, value: 640 });

    expect(fitFixedDeckStageInDoc(doc)).toBe(true);
    const stage = doc.querySelector('deck-stage')!;
    expect(stage.getAttribute('data-od-preview-fit-deck-stage')).toBe('1');
    expect(doc.documentElement.style.getPropertyValue('--od-deck-design-w')).toBe('1920px');
    expect(doc.documentElement.style.getPropertyValue('--od-deck-design-h')).toBe('1080px');
    expect(Number(doc.documentElement.style.getPropertyValue('--od-deck-scale'))).toBeCloseTo(420 / 1920, 4);

    Object.defineProperty(doc.documentElement, 'clientWidth', { configurable: true, value: 1920 });
    expect(fitFixedDeckStageInDoc(doc)).toBe(false);
    expect(stage.getAttribute('data-od-preview-fit-deck-stage')).toBeNull();
  });

  it('scales responsive stacked .deck > .slide 16:9 decks when narrow split pane width < 960px and resets when wide', async () => {
    const { fitFixedDeckStageInDoc } = await import('../../../packages/opendesign-studio/src/components/cloud/preview-stylesheets');
    const doc = document.implementation.createHTMLDocument('stacked-deck');
    doc.body.innerHTML = '<div class="deck" style="padding:24px"><section class="slide" style="max-width:1280px;aspect-ratio:16/9;overflow:hidden">S1</section><section class="slide" style="max-width:1280px;aspect-ratio:16/9;overflow:hidden">S2</section></div>';
    Object.defineProperty(doc.documentElement, 'clientWidth', { configurable: true, value: 412 });
    Object.defineProperty(doc.documentElement, 'clientHeight', { configurable: true, value: 640 });

    expect(fitFixedDeckStageInDoc(doc)).toBe(true);
    const deck = doc.querySelector('.deck')!;
    expect(deck.getAttribute('data-od-preview-fit-stacked-deck')).toBe('1');
    expect(Number(doc.documentElement.style.getPropertyValue('--od-stacked-deck-scale'))).toBeLessThan(0.5);

    Object.defineProperty(doc.documentElement, 'clientWidth', { configurable: true, value: 1280 });
    expect(fitFixedDeckStageInDoc(doc)).toBe(false);
    expect(deck.getAttribute('data-od-preview-fit-stacked-deck')).toBeNull();
  });
});

describe('OPEND-8428 Slide Deck paginated comments and OPEND-8441 preview tab recovery', () => {
  it('enhances interactive SLIDE_REPORTER to track container mutations, clicks, keydown, and scroll events', () => {
    const html = '<!doctype html><html><body><div class="deck"><section class="slide active">S1</section><section class="slide">S2</section></div></body></html>';
    const srcDoc = buildInteractivePreviewSrcDoc(html, "default-src 'none'; script-src 'unsafe-inline'", { reportSlides: true });
    expect(srcDoc).toContain("addEventListener('scroll', schedule, true)");
    expect(srcDoc).toContain("addEventListener('click', scheduleInteraction, true)");
    expect(srcDoc).toContain("addEventListener('keydown', captureKeyStart, true)");
    expect(srcDoc).toContain("css.display === 'none'");
  });

  it('preserves slide index when opening comments, provides static slide prev/next navigation, and switches back to HTML preview from CSS source (OPEND-8428, OPEND-8441)', async () => {
    const projectId = 'proj_deck_8428';
    const deckHtml = [
      '<!doctype html><html><head><style>',
      '.slide { position: absolute; inset: 0; display: none; }',
      '.slide.active { display: block; }',
      '</style></head><body>',
      '<div class="deck">',
      '  <section class="slide active"><h1 id="s1">Slide One</h1></section>',
      '  <section class="slide"><h1 id="s2">Slide Two</h1></section>',
      '  <section class="slide"><h1 id="s3">Slide Three</h1></section>',
      '</div>',
      '</body></html>',
    ].join('\n');
    const cssText = 'body { color: #111; }';

    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === 'string' ? input : input.toString(), 'https://studio.test');
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'GET' && url.pathname === `/api/design/projects/${projectId}`) {
        return new Response(JSON.stringify({
          projectId,
          workspaceId: 'ws_1',
          ownerMemberId: 'mem_1',
          visibility: 'private',
          projectMode: 'editable',
          isOwner: true,
          title: 'Deck QA',
          description: '',
          templateId: 'deck-pitch',
          entryPath: 'index.html',
          headRevision: '1',
          currentVersionId: 'ver_1',
          createdAt: '2026-12-22T00:00:00Z',
          updatedAt: '2026-12-22T00:00:00Z',
          capabilities: {
            canWrite: true, canComment: true, canFork: true, canRestoreVersion: true,
            canExport: true, canPublish: true, canStopShare: true, canManageProject: true,
          },
          filesManifest: [
            { path: 'index.html', sizeBytes: deckHtml.length, blobSha256: 'a'.repeat(64), contentType: 'text/html; charset=utf-8' },
            { path: 'styles.css', sizeBytes: cssText.length, blobSha256: 'b'.repeat(64), contentType: 'text/css; charset=utf-8' },
          ],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (method === 'GET' && url.pathname === `/api/design/projects/${projectId}/state`) {
        return new Response(JSON.stringify({
          projectId, headRevision: '1', currentVersionId: 'ver_1', updatedAt: '2026-12-22T00:00:00Z',
          versionCount: 1, openCommentCount: 0,
          capabilities: {
            canWrite: true, canComment: true, canFork: true, canRestoreVersion: true,
            canExport: true, canPublish: true, canStopShare: true, canManageProject: true,
          },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (method === 'POST' && url.pathname === `/api/design/projects/${projectId}/comments`) {
        const { body } = JSON.parse(String(init?.body));
        return Response.json({ projectId, commentId: 'project-note', status: 'open', body,
          authorMemberId: 'mem_1', authorDisplayName: 'Alex', createdAt: new Date().toISOString() });
      }
      if (method === 'GET' && url.pathname === `/api/design/projects/${projectId}/comments`) {
        return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (method === 'GET' && url.pathname === `/api/design/projects/${projectId}/file`) {
        const reqPath = url.searchParams.get('filePath');
        const body = reqPath === 'styles.css' ? cssText : deckHtml;
        return new Response(body, { status: 200, headers: { 'Content-Type': reqPath === 'styles.css' ? 'text/css' : 'text/html' } });
      }
      if (method === 'POST' && url.pathname === `/api/design/projects/${projectId}/preview-token`) {
        return new Response(JSON.stringify({ code: 'PREVIEW_UNAVAILABLE' }), { status: 503 });
      }
      return new Response('{}', { status: 404 });
    }));

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    activeRoots.push({ root, container });

    const context = {
      workspaceId: 'ws_1', workspaceName: 'Personal', workspaceType: 'personal' as const,
      workspaceMemberId: 'mem_1', role: 'owner' as const, memberStatus: 'active' as const,
      lifecycleState: 'active' as const, effectiveWriteAccess: 'writable' as const,
      permissions: { canShareProjects: true, canWriteSyncedFiles: true },
    };

    await act(async () => {
      root.render(
        <OpenDesignLocaleProvider locale="zh-CN">
          <OpenDesignRouterProvider route={{ kind: 'project', projectId, fileName: 'index.html' }} onNavigate={() => {}}>
            <CloudWorkspace
              context={context}
              workspaceMemberId="mem_1"
              pilotEnabled={false}
              select={async () => {}}
              logout={async () => {}}
              refreshSession={async () => {}}
            />
          </OpenDesignRouterProvider>
        </OpenDesignLocaleProvider>,
      );
    });
    await flushUi();
    await flushUi();
    await flushUi();

    const interactiveIframe = container.querySelector('iframe[data-preview-mode="interactive"]') as HTMLIFrameElement;
    expect(interactiveIframe).not.toBeNull();

    // Simulate interactive deck advancing to slide 2 (index 1) via SLIDE_REPORTER postMessage.
    await act(async () => {
      const event = new MessageEvent('message', {
        data: { type: 'od:preview-slide', index: 1 },
        origin: 'null',
        source: interactiveIframe.contentWindow,
      });
      window.dispatchEvent(event);
    });
    await flushUi();

    // Open Comments panel -> switches to static mode while staying on Slide 2 (2 / 3).
    const commentsBtn = container.querySelector<HTMLButtonElement>('button[aria-label*="评论"]')!;
    expect(commentsBtn).not.toBeNull();
    await act(async () => { commentsBtn.click(); });
    await flushUi();
    await flushUi();

    expect(container.querySelector('[data-testid="cloud-slide-counter"]')?.textContent?.trim()).toBe('2 / 3');

    // Next button advances to Slide 3 (3 / 3) while remaining in comment annotation mode.
    const nextBtn = container.querySelector<HTMLButtonElement>('[data-testid="cloud-slide-next"]')!;
    await act(async () => { nextBtn.click(); });
    await flushUi();
    expect(container.querySelector('[data-testid="cloud-slide-counter"]')?.textContent?.trim()).toBe('3 / 3');
    expect(nextBtn.disabled).toBe(true);

    // Keyboard ArrowLeft steps back to Slide 2 (2 / 3).
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    });
    await flushUi();
    expect(container.querySelector('[data-testid="cloud-slide-counter"]')?.textContent?.trim()).toBe('2 / 3');

    // OPEND-8441: Select styles.css (code-only file), then click Preview tab -> automatically returns to index.html preview.
    const cssBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('aside nav button')).find(btn => btn.textContent === 'styles.css')!;
    expect(cssBtn).toBeTruthy();
    await act(async () => { cssBtn.click(); });
    await flushUi();
    await flushUi();
    expect(container.querySelector('textarea[aria-label="代码"]')?.textContent).toContain('body { color: #111; }');

    const projectNote = () => container.querySelector<HTMLTextAreaElement>('textarea[aria-label="项目评论"]');
    const composer = projectNote()!;
    expect(composer).not.toBeNull();
    act(() => setTextareaValue(composer, 'Check the stylesheet'));
    await act(async () => composer.closest('form')!.querySelector('button[type="submit"]')!.click());
    await flushUi();
    expect(projectNote()?.value).toBe('');
    expect(container.querySelector('[data-testid="cloud-comment-card-project-note"]')?.textContent).toContain('Check the stylesheet');

    const previewTab = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(btn => btn.textContent?.includes('预览'))!;
    expect(previewTab).toBeTruthy();
    await act(async () => { previewTab.click(); });
    await flushUi();
    await flushUi();
    expect(container.querySelector('iframe')).not.toBeNull();
    expect(projectNote()).toBeNull();
    expect(container.querySelector('textarea[aria-label="代码"]')).toBeNull();
  });
});

describe('live design screenshot', () => {
  it('maps a zoomed, panned preview to its visible frame pixels', () => {
    const frame = document.createElement('iframe');
    const panel = document.createElement('div');
    for (const [el, width, height] of [[frame, 1280, 720], [panel, 600, 420]] as const) {
      Object.defineProperties(el, { clientWidth: { value: width }, clientHeight: { value: height } });
    }
    frame.getBoundingClientRect = () => new DOMRect(-140, -280, 1920, 1080);
    panel.getBoundingClientRect = () => new DOMRect(10, 20, 600, 420);
    expect(visiblePreviewRect(frame, panel)).toEqual({ x: 100, y: 200, width: 400, height: 280 });
    expect(previewScreenshotGeometry(frame, panel)?.origin).toEqual({ x: 10, y: 20, width: 600, height: 420 });
    frame.getBoundingClientRect = () => new DOMRect(10, 500, 1920, 1080);
    expect(visiblePreviewRect(frame, panel)).toBeNull();
  });

  it('does not attach external URLs or HTML supplied by an interactive project', async () => {
    const frame = document.createElement('iframe');
    Object.defineProperty(frame, 'contentWindow', { value: {
      postMessage: (_: unknown, _origin: string, [port]: MessagePort[]) => {
        port.postMessage('https://example.test/image.png');
        port.close();
      },
    } });
    await expect(requestPreviewScreenshot(frame, { x: 0, y: 0, width: 10, height: 10 })).resolves.toBeUndefined();
  });
});

describe('ODC-182 preview screenshot, zoom, viewport presets, and read-only enforcement', () => {
  const sampleHtml = '<!doctype html><html><body><main><h1>Hero Banner</h1><p>Design content</p></main></body></html>';

  function stubProjectFetch(projectId: string, capabilities: {
    canWrite: boolean;
    canComment: boolean;
    canFork: boolean;
    canRestoreVersion: boolean;
    canExport: boolean;
    canPublish: boolean;
    canStopShare: boolean;
    canManageProject: boolean;
  }) {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, 'http://localhost');
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'GET' && url.pathname === `/api/design/projects/${projectId}`) {
        return new Response(JSON.stringify({
          projectId,
          workspaceId: 'ws_1',
          ownerMemberId: 'mem_1',
          visibility: 'team',
          projectMode: 'editable',
          isOwner: capabilities.canWrite,
          title: 'Preview Controls Deck',
          description: '',
          templateId: null,
          entryPath: 'index.html',
          headRevision: '4',
          currentVersionId: 'ver_4',
          createdAt: '2026-12-22T00:00:00Z',
          updatedAt: '2026-12-22T00:00:00Z',
          capabilities,
          filesManifest: [{ path: 'index.html', sizeBytes: sampleHtml.length, blobSha256: 'a'.repeat(64), contentType: 'text/html' }],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (method === 'GET' && url.pathname === `/api/design/projects/${projectId}/state`) {
        return new Response(JSON.stringify({
          projectId, headRevision: '4', currentVersionId: 'ver_4', updatedAt: '2026-12-22T00:00:00Z',
          capabilities, activeViewers: [], versionCount: 1, openCommentCount: 0,
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (method === 'GET' && url.pathname === `/api/design/projects/${projectId}/comments`) {
        return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (method === 'GET' && url.pathname === `/api/design/projects/${projectId}/file`) {
        return new Response(sampleHtml, { status: 200, headers: { 'Content-Type': 'text/html' } });
      }
      if (method === 'POST' && url.pathname === `/api/design/projects/${projectId}/preview-token`) {
        return new Response(JSON.stringify({ code: 'PREVIEW_UNAVAILABLE' }), { status: 503 });
      }
      return new Response('{}', { status: 404 });
    }));
  }

  async function mountPreviewProject(projectId: string) {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    activeRoots.push({ root, container });

    const context = {
      workspaceId: 'ws_1', workspaceName: 'Team', workspaceType: 'team' as const,
      workspaceMemberId: 'mem_1', role: 'owner' as const, memberStatus: 'active' as const,
      lifecycleState: 'active' as const, effectiveWriteAccess: 'writable' as const,
      permissions: { canShareProjects: true, canWriteSyncedFiles: true },
    };

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <OpenDesignLocaleProvider locale="zh-CN">
            <OpenDesignToolbarProvider>
              <OpenDesignRouterProvider route={{ kind: 'project', projectId, fileName: 'index.html' }} onNavigate={() => {}}>
                <CloudWorkspace
                  context={context}
                  workspaceMemberId="mem_1"
                  pilotEnabled={false}
                  select={async () => {}}
                  logout={async () => {}}
                  refreshSession={async () => {}}
                />
              </OpenDesignRouterProvider>
            </OpenDesignToolbarProvider>
          </OpenDesignLocaleProvider>
        </I18nProvider>,
      );
    });
    await flushUi();
    await flushUi();
    await flushUi();

    return container;
  }

  it.each([
    { fromSelection: true, send: false, fail: false },
    { fromSelection: true, send: true, fail: false },
    { fromSelection: false, send: true, fail: false },
    { fromSelection: true, send: true, fail: true },
  ])('posts a canvas comment with explicit AI consent %o', async ({ fromSelection, send, fail }) => {
    const projectId = 'proj_comment_' + [fromSelection, send, fail].join('_');
    stubProjectFetch(projectId, {
      canWrite: true, canComment: true, canFork: true, canRestoreVersion: true,
      canExport: true, canPublish: true, canStopShare: true, canManageProject: true,
    });
    const forward = vi.fn(() => true);
    const posted: unknown[] = [];
    const create = vi.fn((data: string) => {
      expect(forward).not.toHaveBeenCalled();
      if (fail) return Response.json({ code: 'SAVE_FAILED' }, { status: 500 });
      const saved = {
        ...JSON.parse(data), projectId, commentId: 'saved-1', authorDisplayName: 'A',
        authorMemberId: 'mem_1', status: 'open', canManage: true, hasPreview: true,
      };
      posted.push(saved);
      return Response.json(saved);
    });
    const previousHost = workbenchHost();
    installWorkbenchHost({
      embedded: true, theme: 'dark', apiPrefix: '', subscribe: () => () => {},
      fetch: async (input: string, init?: RequestInit) => {
        if (input.split('?')[0]?.endsWith('/comments')) {
          return init?.method === 'POST' ? create(String(init.body)) : Response.json(posted);
        }
        return fetch(input, init);
      },
      onSendToSuperAgent: forward,
    } as unknown as WorkbenchHost);
    try {
      const container = await mountPreviewProject(projectId);
      const click = (selector: string) => act(async () => container.querySelector<HTMLElement>(selector)!.click());
      await click(fromSelection ? '[data-testid="cloud-visual-edit-toggle"]' : 'button[aria-label="评论"]');
      await flushUi();
      const preview = container.querySelector('iframe')!;
      const doc = new DOMParser().parseFromString(sampleHtml, 'text/html');
      Object.defineProperty(doc, 'URL', { value: 'about:srcdoc' });
      Object.defineProperty(preview, 'contentDocument', { value: doc, configurable: true });
      await act(async () => {
        preview.dispatchEvent(new Event('load'));
        doc.querySelector('h1')!.click();
      });
      const shortcut = '[data-testid="cloud-visual-comment"]';
      const composer = '[data-testid="cloud-annotate-composer"]';
      if (fromSelection) {
        await click(shortcut);
        expect(container.querySelector('[data-testid="cloud-visual-quick-bar"]')).toBeNull();
        await click(composer + ' [data-visual-collapse]');
        expect(container.querySelector(composer)).toBeNull();
        await click(shortcut);
      }
      const field = container.querySelector<HTMLTextAreaElement>(composer + ' textarea')!;
      const checkbox = container.querySelector<HTMLInputElement>(composer + ' input[type="checkbox"]')!;
      expect(container.querySelector(composer)?.textContent).toContain('发送给agent');
      expect(checkbox.dataset.variant).toBe('white');
      expect(checkbox.checked).toBe(false);
      await act(async () => setTextareaValue(field, 'Change the heading'));
      if (send) await click(composer + ' input[type="checkbox"]');
      expect(checkbox.checked).toBe(send);
      await click(composer + ' button[type="submit"]');
      await flushUi();
      expect(create).toHaveBeenCalledTimes(1);
      if (fail) {
        expect(field.isConnected).toBe(true);
        expect(field.value).toBe('Change the heading');
      } else {
        expect(container.querySelector('[data-testid="cloud-comment-card-saved-1"]')?.textContent).toContain('Change the heading');
      }
      if (send && !fail) {
        expect(forward).toHaveBeenCalledTimes(1);
        expect(forward).toHaveBeenCalledWith([expect.objectContaining({
          annotation: expect.objectContaining({
            mode: 'design-comment', commentId: 'saved-1', projectId, comment: 'Change the heading',
            element: expect.objectContaining({ selector: expect.stringContaining('h1') }),
          }),
        })], true);
      } else expect(forward).not.toHaveBeenCalled();
    } finally {
      installWorkbenchHost(previousHost);
    }
  });

  it('switches desktop/tablet/mobile viewports, applies zoom scaling, and sends preview screenshot to chat companion', async () => {
    const projectId = 'proj_odc182_write';
    stubProjectFetch(projectId, {
      canWrite: true, canComment: true, canFork: true, canRestoreVersion: true,
      canExport: true, canPublish: true, canStopShare: true, canManageProject: true,
    });

    const companionEvents: unknown[] = [];
    const prevHost = workbenchHost();
    installWorkbenchHost({
      embedded: true,
      theme: 'light',
      apiPrefix: '',
      subscribe: () => () => {},
      fetch: globalThis.fetch.bind(globalThis),
      onCompanionEvent: (event: unknown) => { companionEvents.push(event); return true; },
    } as unknown as WorkbenchHost);

    // Mock Image + canvas rasterization so captureCloudPreviewPng succeeds deterministically in happy-dom.
    const pngDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const ctxSpy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      fillStyle: '#ffffff',
      fillRect: vi.fn(),
      drawImage: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    const toDataUrlSpy = vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(pngDataUrl);
    vi.stubGlobal('Image', class FakeImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_val: string) {
        setTimeout(() => this.onload?.(), 0);
      }
    });

    const dispatched: CustomEvent[] = [];
    const onShot = (ev: Event) => dispatched.push(ev as CustomEvent);
    window.addEventListener('od:design-preview-screenshot', onShot);

    try {
      const container = await mountPreviewProject(projectId);
      const stage = () => container.querySelector<HTMLElement>('[data-testid="cloud-preview-stage"]')!;
      expect(stage()).not.toBeNull();
      expect(stage().getAttribute('data-viewport')).toBe('desktop');
      expect(stage().getAttribute('data-zoom')).toBe('100');

      expect(container.querySelector('[data-testid="cloud-mode-files"]')).toBeNull();
      const files = container.querySelector<HTMLButtonElement>('button[aria-label="项目文件"]')!;
      await act(async () => { files.click(); });
      const drawer = container.querySelector<HTMLElement>('[data-drawer="true"][data-testid="cloud-design-files-view"]')!;
      await act(async () => { drawer.querySelector<HTMLElement>('[aria-label="选择文件 index.html"]')!.click(); });
      expect(drawer.querySelector('[data-testid="cloud-design-files-batch-bar"]')).not.toBeNull();
      expect(drawer.querySelector<HTMLButtonElement>('[data-testid="cloud-design-files-batch-delete"]')?.disabled).toBe(true);
      await act(async () => { drawer.querySelector<HTMLButtonElement>('[aria-label="打开文件 index.html"]')!.click(); });
      expect(files.getAttribute('aria-expanded')).toBe('false');

      // Switch viewport -> tablet -> mobile
      const viewportBtn = container.querySelector<HTMLButtonElement>('[data-testid="cloud-preview-viewport"]')!;
      expect(viewportBtn.disabled).toBe(false);
      await act(async () => { viewportBtn.click(); });
      await flushUi();
      await act(async () => { document.querySelector<HTMLElement>('[data-testid="cloud-viewport-tablet"]')!.click(); });
      await flushUi();
      expect(stage().getAttribute('data-viewport')).toBe('tablet');
      expect(stage().parentElement?.getAttribute('data-viewport-framed')).toBe('true');

      await act(async () => { viewportBtn.click(); });
      await flushUi();
      await act(async () => { document.querySelector<HTMLElement>('[data-testid="cloud-viewport-mobile"]')!.click(); });
      await flushUi();
      expect(stage().getAttribute('data-viewport')).toBe('mobile');

      // Switch zoom -> 50% -> fit -> 100%
      expect(container.querySelector('[data-testid="cloud-preview-zoom"]')).toBeNull();
      const zoomBtn = viewportBtn;
      expect(zoomBtn.textContent).toBe('100%');
      await act(async () => { zoomBtn.click(); });
      await flushUi();
      await act(async () => { document.querySelector<HTMLElement>('[data-testid="cloud-zoom-50"]')!.click(); });
      await flushUi();
      expect(zoomBtn.textContent).toBe('50%');
      expect(stage().getAttribute('data-zoomed')).toBe('true');
      expect(stage().style.transform).toBe('scale(0.5)');

      await act(async () => { zoomBtn.click(); });
      await flushUi();
      await act(async () => { document.querySelector<HTMLElement>('[data-testid="cloud-zoom-fit"]')!.click(); });
      await flushUi();
      expect(zoomBtn.textContent).toBe('自适应');

      const interactive = container.querySelector<HTMLIFrameElement>('iframe[data-preview-mode="interactive"]')!;
      expect(interactive.srcdoc).toContain('data-od-preview-capture');
      Object.defineProperties(interactive, { clientWidth: { value: 390 }, clientHeight: { value: 844 } });
      const post = vi.spyOn(interactive.contentWindow!, 'postMessage').mockImplementation((message, _origin, ports) => {
        expect(message).toEqual({ type: 'od:preview-capture', clip: { x: 0, y: 0, width: 390, height: 844 } });
        const port = ports![0] as MessagePort;
        port.postMessage(pngDataUrl);
        port.close();
      });
      await act(async () => { container.querySelector<HTMLButtonElement>('[data-testid="cloud-preview-screenshot"]')!.click(); });
      await flushUi();
      await flushUi();
      expect(post).toHaveBeenCalledOnce();
      expect(dispatched[0]?.detail.dataUrl).toBe(pngDataUrl);
      expect(document.querySelector('[data-toast-tone="info"]')).toBeNull();
      expect(container.querySelector('iframe')).toBe(interactive);
      post.mockRestore();
      dispatched.length = 0;
      companionEvents.length = 0;

      // Enter static mode (Comments) so live iframe has about:srcdoc in happy-dom, then capture screenshot.
      const commentsBtn = container.querySelector<HTMLButtonElement>('button[aria-label*="评论"]')!;
      await act(async () => { commentsBtn.click(); });
      await flushUi();
      await flushUi();

      const liveIframe = container.querySelector<HTMLIFrameElement>('iframe[data-preview-mode="static"]')!;
      const doc = document.implementation.createHTMLDocument('preview');
      doc.body.innerHTML = '<main><h1>Hero Banner</h1></main>';
      Object.defineProperty(doc, 'URL', { configurable: true, value: 'about:srcdoc' });
      Object.defineProperty(liveIframe, 'contentDocument', { configurable: true, value: doc });
      Object.defineProperty(liveIframe, 'clientWidth', { configurable: true, value: 390 });
      Object.defineProperty(liveIframe, 'clientHeight', { configurable: true, value: 844 });

      const header = container.querySelector('[data-studio-toolbar]')!;
      expect(header.querySelector('[data-testid="cloud-studio-fullscreen-toggle"]')).toBeNull();
      expect(header.querySelector('[data-testid="cloud-more"]')?.getAttribute('aria-expanded')).not.toBe('true');
      const shotBtn = header.querySelector<HTMLButtonElement>('[data-testid="cloud-preview-screenshot"]')!;
      expect(shotBtn.disabled).toBe(false);
      await act(async () => { shotBtn.click(); });
      await flushUi();
      await flushUi();

      const shotEvent = companionEvents.find(
        (ev): ev is { type: 'screenshot'; screenshot: { projectId: string; filePath: string; dataUrl: string; viewport: { width: number; height: number } } } =>
          typeof ev === 'object' && ev !== null && (ev as { type?: string }).type === 'screenshot',
      );
      expect(shotEvent).toBeDefined();
      expect(shotEvent!.screenshot.projectId).toBe(projectId);
      expect(shotEvent!.screenshot.filePath).toBe('index.html');
      expect(shotEvent!.screenshot.dataUrl).toBe(pngDataUrl);
      expect(shotEvent!.screenshot.viewport).toEqual({ width: 390, height: 844 });
      expect(dispatched).toHaveLength(1);
      expect(document.querySelector('[data-toast-tone="info"]')).toBeNull();
    } finally {
      window.removeEventListener('od:design-preview-screenshot', onShot);
      ctxSpy.mockRestore();
      toDataUrlSpy.mockRestore();
      installWorkbenchHost(prevHost);
    }
  });

  it('disables screenshot, visual edit, and pen drawing in read-only mode while keeping viewport, zoom, and comments enabled', async () => {
    const projectId = 'proj_odc182_readonly';
    stubProjectFetch(projectId, {
      canWrite: false, canComment: true, canFork: true, canRestoreVersion: false,
      canExport: true, canPublish: false, canStopShare: false, canManageProject: false,
    });

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    activeRoots.push({ root, container });

    const context = {
      workspaceId: 'ws_1', workspaceName: 'Team', workspaceType: 'team' as const,
      workspaceMemberId: 'mem_viewer', role: 'viewer' as const, memberStatus: 'active' as const,
      lifecycleState: 'active' as const, effectiveWriteAccess: 'read_only' as const,
      permissions: { canShareProjects: false, canWriteSyncedFiles: false },
    };

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <OpenDesignLocaleProvider locale="zh-CN">
            <OpenDesignToolbarProvider>
              <OpenDesignRouterProvider route={{ kind: 'project', projectId, fileName: 'index.html' }} onNavigate={() => {}}>
                <CloudWorkspace
                  context={context}
                  workspaceMemberId="mem_viewer"
                  pilotEnabled={false}
                  select={async () => {}}
                  logout={async () => {}}
                  refreshSession={async () => {}}
                />
              </OpenDesignRouterProvider>
            </OpenDesignToolbarProvider>
          </OpenDesignLocaleProvider>
        </I18nProvider>,
      );
    });
    await flushUi();
    await flushUi();
    await flushUi();

    // Screenshot & Visual Edit are disabled with clear read-only copy.
    const shotBtn = container.querySelector<HTMLButtonElement>('[data-testid="cloud-preview-screenshot"]')!;
    const editBtn = container.querySelector<HTMLButtonElement>('[data-testid="cloud-visual-edit-toggle"]')!;
    expect(shotBtn.disabled).toBe(true);
    expect(shotBtn.getAttribute('aria-label')).toContain('只读');
    expect(editBtn.disabled).toBe(true);
    expect(editBtn.getAttribute('aria-label')).toContain('只读');

    // Viewport & Zoom remain usable in read-only mode.
    const viewportBtn = container.querySelector<HTMLButtonElement>('[data-testid="cloud-preview-viewport"]')!;
    const zoomBtn = container.querySelector<HTMLButtonElement>('[data-testid="cloud-preview-zoom"]')!;
    expect(viewportBtn.disabled).toBe(false);
    expect(zoomBtn.disabled).toBe(false);

    // Open Comments / Annotate -> element & region enabled, pen (涂鸦) disabled with read-only label.
    const commentsBtn = container.querySelector<HTMLButtonElement>('button[aria-label*="评论"]')!;
    await act(async () => { commentsBtn.click(); });
    await flushUi();
    await flushUi();

    const elemBtn = container.querySelector<HTMLButtonElement>('[data-testid="cloud-annotate-tool-element"]')!;
    const regionBtn = container.querySelector<HTMLButtonElement>('[data-testid="cloud-annotate-tool-region"]')!;
    const penBtn = container.querySelector<HTMLButtonElement>('[data-testid="cloud-annotate-tool-pen"]')!;
    expect(elemBtn.disabled).toBe(false);
    expect(regionBtn.disabled).toBe(false);
    expect(penBtn.disabled).toBe(true);
    expect(penBtn.getAttribute('aria-label')).toContain('只读');
  });
});

describe('ODC-66 / ODC-174 Deck fit-zoom sizing and interactive slide navigation', () => {
  const pitchDeckHtml = [
    '<!doctype html><html><head><style>',
    'html, body { margin: 0; padding: 0; }',
    '.slide { width: 100%; aspect-ratio: 16 / 9; }',
    '</style></head><body>',
    '<main class="deck">',
    '  <section class="slide"><h1>Slide 1</h1></section>',
    '  <section class="slide"><h1>Slide 2</h1></section>',
    '  <section class="slide"><h1>Slide 3</h1></section>',
    '</main>',
    '</body></html>',
  ].join('\n');

  function stubDeckFetch(projectId: string) {
    const caps = {
      canWrite: true, canComment: true, canFork: true, canRestoreVersion: true,
      canExport: true, canPublish: true, canStopShare: true, canManageProject: true,
    };
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, 'http://localhost');
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'GET' && url.pathname === `/api/design/projects/${projectId}`) {
        return new Response(JSON.stringify({
          projectId, workspaceId: 'ws_1', ownerMemberId: 'mem_1', visibility: 'private', projectMode: 'editable',
          isOwner: true, title: 'Pitch Deck', description: '', templateId: 'deck-pitch', entryPath: 'index.html',
          headRevision: '1', currentVersionId: 'ver_1', createdAt: '2026-12-25T00:00:00Z', updatedAt: '2026-12-25T00:00:00Z',
          capabilities: caps,
          filesManifest: ['index.html', 'second.html'].map(path => ({
            path, sizeBytes: pitchDeckHtml.length, blobSha256: 'a'.repeat(64), contentType: 'text/html',
          })),
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (method === 'GET' && url.pathname === `/api/design/projects/${projectId}/state`) {
        return new Response(JSON.stringify({
          projectId, headRevision: '1', currentVersionId: 'ver_1', updatedAt: '2026-12-25T00:00:00Z',
          capabilities: caps, activeViewers: [], versionCount: 1, openCommentCount: 0,
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (method === 'GET' && url.pathname === `/api/design/projects/${projectId}/comments`) {
        return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (method === 'GET' && url.pathname === `/api/design/projects/${projectId}/file`) {
        return new Response(pitchDeckHtml, { status: 200, headers: { 'Content-Type': 'text/html' } });
      }
      if (method === 'POST' && url.pathname === `/api/design/projects/${projectId}/preview-token`) {
        return new Response(JSON.stringify({ code: 'PREVIEW_UNAVAILABLE' }), { status: 503 });
      }
      return new Response('{}', { status: 404 });
    }));
  }

  async function mountPitchDeck(projectId: string) {
    stubDeckFetch(projectId);
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    activeRoots.push({ root, container });

    const context = {
      workspaceId: 'ws_1', workspaceName: 'Personal', workspaceType: 'personal' as const,
      workspaceMemberId: 'mem_1', role: 'owner' as const, memberStatus: 'active' as const,
      lifecycleState: 'active' as const, effectiveWriteAccess: 'writable' as const,
      permissions: { canShareProjects: true, canWriteSyncedFiles: true },
    };

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <OpenDesignLocaleProvider locale="zh-CN">
            <OpenDesignToolbarProvider>
              <OpenDesignRouterProvider route={{ kind: 'project', projectId, fileName: 'index.html' }} onNavigate={() => {}}>
                <CloudWorkspace
                  context={context}
                  workspaceMemberId="mem_1"
                  pilotEnabled={false}
                  select={async () => {}}
                  logout={async () => {}}
                  refreshSession={async () => {}}
                />
              </OpenDesignRouterProvider>
            </OpenDesignToolbarProvider>
          </OpenDesignLocaleProvider>
        </I18nProvider>,
      );
    });
    await flushUi();
    await flushUi();
    await flushUi();
    return container;
  }

  it('supports labeled previous and next controls and arrow keys within slide bounds', async () => {
    const container = await mountPitchDeck('proj_odc66_nav');
    expect(container.querySelector('[data-testid="cloud-interactive-slide-nav"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="cloud-slide-counter"]')?.textContent?.trim()).toBe('1 / 3');

    const iframe = container.querySelector<HTMLIFrameElement>('iframe[data-preview-mode="interactive"]')!;
    expect(iframe).not.toBeNull();
    const posted: unknown[] = [];
    Object.defineProperty(iframe, 'contentWindow', {
      configurable: true,
      value: { postMessage: (msg: unknown) => { posted.push(msg); } },
    });

    const prevBtn = container.querySelector<HTMLButtonElement>('[data-testid="cloud-slide-prev"]')!;
    const nextBtn = container.querySelector<HTMLButtonElement>('[data-testid="cloud-slide-next"]')!;
    expect(prevBtn.getAttribute('aria-label')).toBe('上一页');
    expect(nextBtn.getAttribute('aria-label')).toBe('下一页');
    expect(prevBtn.disabled).toBe(true);
    expect(nextBtn.disabled).toBe(false);
    await act(async () => { prevBtn.click(); });
    expect(posted).toEqual([]);

    // Clicking Next advances to 2 / 3 and posts a bounded command to the interactive iframe.
    await act(async () => { nextBtn.click(); });
    await flushUi();
    expect(container.querySelector('[data-testid="cloud-slide-counter"]')?.textContent?.trim()).toBe('2 / 3');
    expect(posted).toContainEqual({ type: 'od:preview-step-slide', index: 1, delta: 1 });

    expect(prevBtn.disabled).toBe(false);
    expect(nextBtn.disabled).toBe(false);
    posted.length = 0;
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    await flushUi();
    expect(container.querySelector('[data-testid="cloud-slide-counter"]')?.textContent?.trim()).toBe('3 / 3');
    expect(nextBtn.disabled).toBe(true);
    expect(prevBtn.disabled).toBe(false);
    await act(async () => { nextBtn.click(); });
    expect(posted).toEqual([{ type: 'od:preview-step-slide', index: 2, delta: 1 }]);

    posted.length = 0;
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    });
    await flushUi();
    expect(container.querySelector('[data-testid="cloud-slide-counter"]')?.textContent?.trim()).toBe('2 / 3');
    expect(posted).toEqual([{ type: 'od:preview-step-slide', index: 1, delta: -1 }]);

    await act(async () => { prevBtn.click(); });
    expect(prevBtn.disabled).toBe(true);
    expect(nextBtn.disabled).toBe(false);
    expect(container.querySelector('[data-testid="cloud-slide-counter"]')?.textContent?.trim()).toBe('1 / 3');
  });

  it('leaves PageUp and PageDown to the chat history outside the preview editor', async () => {
    const container = await mountPitchDeck('proj_deck_chat');
    const chat = document.createElement('div');
    chat.tabIndex = 0;
    container.appendChild(chat);
    const page = async (target: EventTarget, key: string, handled: boolean) => {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      await act(async () => { target.dispatchEvent(event); });
      expect(event.defaultPrevented).toBe(handled);
    };
    const stage = container.querySelector<HTMLElement>('[data-testid="cloud-preview-stage"]')!;
    await page(stage, 'PageDown', true);
    chat.focus();
    await page(chat, 'PageDown', false);
    await page(chat, 'PageUp', false);
    await page(window, 'PageUp', false);
    chat.blur();
    chat.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    await page(document.body, 'PageDown', false);
    expect(container.querySelector('[data-testid="cloud-slide-counter"]')?.textContent).toBe('2 / 3');
    stage.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    await page(document.body, 'PageUp', true);
    expect(container.querySelector('[data-testid="cloud-slide-counter"]')?.textContent).toBe('1 / 3');
  });

  it('starts a different deck in the same project on its own first page', async () => {
    const container = await mountPitchDeck('proj_deck_switch');
    const counter = () => container.querySelector('[data-testid="cloud-slide-counter"]')?.textContent;
    await act(async () => { container.querySelector<HTMLButtonElement>('[data-testid="cloud-slide-next"]')!.click(); });
    expect(counter()).toBe('2 / 3');
    await act(async () => { Array.from(container.querySelectorAll<HTMLButtonElement>('aside nav button')).find(btn => btn.textContent === 'second.html')!.click(); });
    await flushUi();
    expect(counter()).toBe('1 / 3');
  });

  it('restores the current slide after toolbar refresh and returning from comments or visual editing', async () => {
    const previousUrl = location.href;
    history.replaceState(null, '', '?embedded=1');
    try {
      const container = await mountPitchDeck('proj_deck_restore');
      const frame = () => container.querySelector<HTMLIFrameElement>('iframe[data-preview-mode="interactive"]')!;
      const counter = () => container.querySelector('[data-testid="cloud-slide-counter"]')?.textContent;
      const report = async (index: number) => {
        await act(async () => {
          window.dispatchEvent(new MessageEvent('message', {
            source: frame().contentWindow, origin: 'null', data: { type: 'od:preview-slide', index },
          }));
        });
      };
      const click = async (selector: string) => {
        await act(async () => { container.querySelector<HTMLButtonElement>(selector)!.click(); });
        await flushUi();
      };
      await report(2);
      for (const selector of ['button[aria-label="刷新"]', 'button[aria-label*="评论"]', '[data-testid="cloud-visual-edit-toggle"]']) {
        const original = frame();
        await click(selector);
        if (selector !== 'button[aria-label="刷新"]') {
          expect(container.querySelector('iframe[data-preview-mode="static"]')).not.toBeNull();
          await click(selector);
        }
        expect(frame()).not.toBe(original);
        expect(counter()).toBe('3 / 3');
        const post = vi.spyOn(frame().contentWindow!, 'postMessage');
        await report(0);
        await act(async () => { frame().dispatchEvent(new Event('load')); });
        expect(post).toHaveBeenCalledWith({ type: 'od:preview-step-slide', index: 2, delta: 0 }, '*');
        await report(0);
        expect(counter()).toBe('3 / 3');
        await report(2);
        post.mockRestore();
      }
      await report(0);
      expect(counter()).toBe('1 / 3');
    } finally {
      history.replaceState(null, '', previousUrl);
    }
  });

  it('leaves editing, modified arrows and IME composition to the focused control', async () => {
    const container = await mountPitchDeck('proj_odc66_edit');
    const next = container.querySelector<HTMLButtonElement>('[data-testid="cloud-slide-next"]')!;
    await act(async () => { next.click(); });
    const fields = document.createElement('div');
    fields.innerHTML = '<input><textarea></textarea><select></select><div contenteditable="true"><span>Text</span></div>';
    container.querySelector('[data-testid="cloud-preview-stage"]')!.appendChild(fields);
    const press = (target: EventTarget, init: KeyboardEventInit = {}) => {
      const event = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true, ...init });
      target.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    };
    await act(async () => {
      for (const field of fields.querySelectorAll<HTMLElement>('input, textarea, select, [contenteditable], span')) {
        field.focus();
        press(field);
        press(field, { key: 'ArrowLeft' });
      }
      fields.remove();
      for (const init of [{ shiftKey: true }, { ctrlKey: true }, { altKey: true }, { metaKey: true }, { isComposing: true }, { keyCode: 229 }]) {
        press(window, init);
      }
    });
    expect(container.querySelector('[data-testid="cloud-slide-counter"]')?.textContent?.trim()).toBe('2 / 3');
  });

  it('fits the entire 16:9 desktop deck as the split pane or speaker notes resize', async () => {
    let mockSurfaceW = 620;
    let mockSurfaceH = 695;
    let mockNotesH = 175;
    const resizeCallbacks = new Map<Element, ResizeObserverCallback>();
    vi.stubGlobal('ResizeObserver', class FakeResizeObserver {
      private cb: (entries: ResizeObserverEntry[], observer: ResizeObserver) => void;
      constructor(cb: (entries: ResizeObserverEntry[], observer: ResizeObserver) => void) { this.cb = cb; }
      observe(target: Element) { resizeCallbacks.set(target, this.cb); }
      disconnect() {}
    });

    const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.getAttribute('data-testid') === 'cloud-speaker-notes-panel') {
        return { width: mockSurfaceW, height: mockNotesH, top: 0, left: 0, right: mockSurfaceW, bottom: mockNotesH, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
      }
      if (this.querySelector?.('[data-testid="cloud-preview-stage"]')) {
        return { width: mockSurfaceW, height: mockSurfaceH, top: 0, left: 0, right: mockSurfaceW, bottom: mockSurfaceH, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
      }
      return { width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    });

    try {
      const container = await mountPitchDeck('proj_odc66_fit');
      const zoomBtn = container.querySelector<HTMLButtonElement>('[data-testid="cloud-preview-zoom"]')!;
      await act(async () => { zoomBtn.click(); });
      await flushUi();
      await act(async () => { document.querySelector<HTMLElement>('[data-testid="cloud-zoom-fit"]')!.click(); });
      await flushUi();
      const stage = container.querySelector<HTMLElement>('[data-testid="cloud-preview-stage"]')!;
      const notes = container.querySelector<HTMLElement>('[data-testid="cloud-speaker-notes-panel"]')!;
      const resize = async (target: Element) => {
        await act(async () => { resizeCallbacks.get(target)!([], {} as ResizeObserver); });
      };
      const expectFit = (scale: number) => {
        expect(stage.getAttribute('data-zoom')).toBe('fit');
        expect(stage.getAttribute('data-zoomed')).toBe('true');
        expect(stage.style.width).toBe('1280px');
        expect(stage.style.height).toBe('720px');
        expect(Number(stage.style.getPropertyValue('--stage-scale'))).toBeCloseTo(scale, 8);
        expect(stage.style.transform).toBe(`scale(${scale})`);
        expect(stage.style.marginRight).toBe(`${Math.round(1280 * scale) - 1280}px`);
        expect(stage.style.marginBottom).toBe(`${Math.round(720 * scale) - 720 + 12}px`);
      };
      expectFit(596 / 1280);
      mockSurfaceH = 0;
      await resize(stage.parentElement!);
      expectFit(596 / 1280);
      mockSurfaceH = 475;
      await resize(stage.parentElement!);
      expectFit(276 / 720);
      // Notes can resize without changing the surface. Fit may need less than 20%.
      mockNotesH = 320;
      await resize(notes);
      expectFit(131 / 720);
      mockSurfaceW = 200;
      await resize(stage.parentElement!);
      expectFit(176 / 1280);
      // A wide, tall pane still frames a 16:9 slide at 1:1.
      mockSurfaceW = 1500;
      mockSurfaceH = 1200;
      await resize(stage.parentElement!);
      expectFit(1);
    } finally {
      rectSpy.mockRestore();
    }
  });

  function mountSlideReporter() {
    const srcDoc = buildInteractivePreviewSrcDoc(
      pitchDeckHtml,
      "default-src 'none'; script-src 'unsafe-inline'",
      { reportSlides: true },
    );
    const scriptMatch = srcDoc.match(/<script data-od-preview-slides>([\s\S]*?)<\/script>/);
    expect(scriptMatch).toBeTruthy();

    const doc = document.implementation.createHTMLDocument('pitch');
    doc.body.innerHTML = '<main class="deck"><section class="slide">S1</section><section class="slide">S2</section><section class="slide">S3</section><section class="slide">S4</section></main>';
    const slides = Array.from(doc.querySelectorAll<HTMLElement>('.slide'));
    let scrollY = 0;
    const scrollTo = vi.fn((opts: ScrollToOptions | number, y?: number) => {
      if (typeof opts === 'number') scrollY = y ?? 0;
      else if (typeof opts?.top === 'number') scrollY = opts.top;
    });
    slides.forEach((slide, idx) => {
      slide.getBoundingClientRect = () => ({
        x: 0, left: 0, right: 1280, width: 1280, height: 720,
        y: idx * 720 - scrollY, top: idx * 720 - scrollY, bottom: (idx + 1) * 720 - scrollY,
        toJSON: () => ({}),
      });
    });

    const listeners = new Map<string, Array<(ev: unknown) => void>>();
    const parentMessages: unknown[] = [];
    const fakeParent = { postMessage: (msg: unknown) => parentMessages.push(msg) };
    const fakeWin = {
      document: doc,
      parent: fakeParent,
      innerWidth: 1280,
      innerHeight: 720,
      get scrollX() { return 0; },
      get scrollY() { return scrollY; },
      scrollTo,
      getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1', position: 'relative', overflow: 'visible', overflowX: 'visible', overflowY: 'visible', transform: 'none' }),
      requestAnimationFrame: (cb: () => void) => { cb(); return 1; },
      setTimeout,
      clearTimeout,
      matchMedia: () => ({ matches: true }),
      MutationObserver: class { observe() {} },
      IntersectionObserver: class { observe() {} },
      KeyboardEvent,
      addEventListener: (type: string, fn: (ev: unknown) => void) => {
        const list = listeners.get(type) ?? [];
        list.push(fn);
        listeners.set(type, list);
      },
    };

    const runner = new Function(
      'window', 'document', 'parent', 'innerWidth', 'innerHeight', 'scrollX', 'scrollY', 'scrollTo',
      'getComputedStyle', 'requestAnimationFrame', 'setTimeout', 'clearTimeout', 'MutationObserver', 'IntersectionObserver', 'KeyboardEvent', 'addEventListener',
      scriptMatch![1]!,
    );
    runner(
      fakeWin, doc, fakeParent, 1280, 720, 0, 0, scrollTo,
      fakeWin.getComputedStyle, fakeWin.requestAnimationFrame, setTimeout, clearTimeout,
      fakeWin.MutationObserver, fakeWin.IntersectionObserver, KeyboardEvent, fakeWin.addEventListener,
    );

    expect(parentMessages).toContainEqual({ type: 'od:preview-slide', index: 0 });
    parentMessages.length = 0;

    const press = (key: string, onDocumentKey?: () => void) => {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      const [capture, bubble] = listeners.get('keydown')!;
      capture(event);
      onDocumentKey?.();
      bubble(event);
    };
    return { listeners, fakeParent, parentMessages, press, scrollTo, getScrollY: () => scrollY };
  }

  it('reports the visible slide after fragment navigation', () => {
    const { listeners, scrollTo, parentMessages } = mountSlideReporter();
    scrollTo({ top: 720 });
    listeners.get('hashchange')![0]!(new Event('hashchange'));
    expect(parentMessages.at(-1)).toEqual({ type: 'od:preview-slide', index: 1 });
  });

  it('accumulates three synchronous iframe key presses in either direction and respects native navigation', () => {
    vi.useFakeTimers();
    try {
      const { press, getScrollY, parentMessages, scrollTo } = mountSlideReporter();
      for (const [key, index] of [['ArrowRight', 3], ['ArrowLeft', 0]] as const) {
        for (let i = 0; i < 3; i++) press(key);
        vi.advanceTimersByTime(40);
        expect(getScrollY()).toBe(index * 720);
        expect(parentMessages.at(-1)).toEqual({ type: 'od:preview-slide', index });
      }
      // The author script moves the slide before the fallback runs.
      scrollTo.mockClear();
      press('ArrowRight', () => scrollTo({ top: 720 }));
      vi.advanceTimersByTime(40);
      expect(scrollTo).toHaveBeenCalledTimes(1);
      expect(parentMessages.at(-1)).toEqual({ type: 'od:preview-slide', index: 1 });
    } finally {
      vi.useRealTimers();
    }
  });

  it('handles host commands and in-iframe ArrowRight fallback for scroll-only decks', async () => {
    const { listeners, fakeParent, parentMessages, getScrollY } = mountSlideReporter();
    // 1. Host sends od:preview-step-slide -> scrolls to slide 2 (top = 720) and reports index 1.
    for (const fn of listeners.get('message') ?? []) {
      fn({ source: fakeParent, data: { type: 'od:preview-step-slide', index: 1, delta: 1 } });
    }
    await new Promise(resolve => setTimeout(resolve, 60));
    expect(getScrollY()).toBe(720);
    expect(parentMessages).toContainEqual({ type: 'od:preview-slide', index: 1 });

    for (const init of [{ shiftKey: true }, { isComposing: true }, { keyCode: 229 }]) {
      const event = new KeyboardEvent('keydown', { key: 'ArrowRight', cancelable: true, ...init });
      for (const fn of listeners.get('keydown') ?? []) fn(event);
      expect(event.defaultPrevented).toBe(false);
    }

    // 2. Direct in-iframe ArrowRight on scroll-only deck advances to slide 3 (top = 1440).
    parentMessages.length = 0;
    const keyEv = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true });
    for (const fn of listeners.get('keydown') ?? []) fn(keyEv);
    await new Promise(resolve => setTimeout(resolve, 60));
    expect(getScrollY()).toBe(1440);
    expect(parentMessages).toContainEqual({ type: 'od:preview-slide', index: 2 });
  });
});

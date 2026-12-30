// @vitest-environment happy-dom
import JSZip from 'jszip';
import { describe, expect, it, vi } from 'vitest';
import { cloudExportMenuItems } from '../../../packages/opendesign-studio/src/components/FileViewer';
import {
  buildPrintableHtmlDocument,
  buildPptxBlobFromFrames,
  createExportAbortError,
  isExportAbortError,
  nextFrameWithFallback,
  sanitizeExportBaseName,
  stripExternalStylesheetLinks,
  wrapMarkdownForExport,
} from '../../../packages/opendesign-studio/src/runtime/cloud-export';
import {
  buildImagePdfBytes,
  dataUrlToBytes,
  normalizePdfPageSizePt,
} from '../../../packages/opendesign-studio/src/runtime/pdf-writer';
import {
  collectPreviewSlideElements,
  estimateHtmlSlideCount,
  sourceLooksLikeExportableDeck,
} from '../../../packages/opendesign-studio/src/runtime/speaker-notes';

// Minimal valid 1x1 JPEG bytes for testing PDF/PPTX packaging without Canvas encoding.
const TINY_JPEG_BASE64 =
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';
const TINY_JPEG_DATA_URL = `data:image/jpeg;base64,${TINY_JPEG_BASE64}`;
const TINY_JPEG_BYTES = dataUrlToBytes(TINY_JPEG_DATA_URL);

describe('PDF 1.4 multi-page image writer', () => {
  it('normalizes 16:9 and A4 page aspect ratios cleanly in PDF points', () => {
    expect(normalizePdfPageSizePt(1920, 1080, 960)).toEqual({ widthPt: 960, heightPt: 540 });
    expect(normalizePdfPageSizePt(1280, Math.round(1280 * Math.SQRT2), 841.89)).toEqual({
      widthPt: 595.37,
      heightPt: 841.89,
    });
  });

  it('builds a spec-compliant multi-page PDF with exact xref byte offsets', () => {
    const bytes = buildImagePdfBytes(
      [
        { jpegBytes: TINY_JPEG_BYTES, widthPx: 1280, heightPx: 720 },
        { jpegBytes: TINY_JPEG_BYTES, widthPx: 1280, heightPx: 720 },
        { jpegBytes: TINY_JPEG_BYTES, widthPx: 1280, heightPx: 720 },
      ],
      { title: 'Deck Guizang Editorial', maxSidePt: 960 },
    );

    const text = new TextDecoder('latin1').decode(bytes);
    expect(text.startsWith('%PDF-1.4\n')).toBe(true);
    expect(text).toContain('/Count 3');
    expect(text).toContain('/MediaBox [0 0 960 540]');
    expect(text).toContain('/Filter /DCTDecode');
    expect(text).toContain('/Title (Deck Guizang Editorial)');
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);

    // Verify startxref points directly at "xref\n" and every xref entry matches its object byte offset.
    const startXrefMatch = /startxref\n(\d+)\n%%EOF/.exec(text);
    expect(startXrefMatch).not.toBeNull();
    const xrefOffset = Number(startXrefMatch![1]);
    expect(text.slice(xrefOffset, xrefOffset + 5)).toBe('xref\n');

    const xrefSection = text.slice(xrefOffset);
    const entryMatches = Array.from(xrefSection.matchAll(/^(\d{10}) 00000 n $/gm));
    expect(entryMatches).toHaveLength(12); // 3 root objects + 3 pages * 3 objects
    entryMatches.forEach((m, idx) => {
      const objId = idx + 1;
      const objOffset = Number(m[1]);
      expect(text.slice(objOffset, objOffset + `${objId} 0 obj\n`.length)).toBe(`${objId} 0 obj\n`);
    });
  });

  it('rejects empty page lists', () => {
    expect(() => buildImagePdfBytes([])).toThrow('zero pages');
  });
});

describe('PPTX packaging with pptxgenjs', () => {
  it('generates a valid .pptx zip with slides, media, and embedded speaker notes', async () => {
    const blob = await buildPptxBlobFromFrames(
      [
        { dataUrl: TINY_JPEG_DATA_URL, widthPx: 1280, heightPx: 720, note: 'Opening pitch hook' },
        { dataUrl: TINY_JPEG_DATA_URL, widthPx: 1280, heightPx: 720, note: 'Metrics breakdown' },
        { dataUrl: TINY_JPEG_DATA_URL, widthPx: 1280, heightPx: 720 },
      ],
      { title: 'Deck Guizang Editorial' },
    );

    const buf = new Uint8Array(await blob.arrayBuffer());
    // ZIP magic header "PK\x03\x04"
    expect(buf[0]).toBe(0x50);
    expect(buf[1]).toBe(0x4b);

    const zip = await JSZip.loadAsync(buf);
    const names = Object.keys(zip.files);
    expect(names).toContain('ppt/slides/slide1.xml');
    expect(names).toContain('ppt/slides/slide2.xml');
    expect(names).toContain('ppt/slides/slide3.xml');
    expect(names.some(n => n.startsWith('ppt/media/image'))).toBe(true);

    const note1 = await zip.file('ppt/notesSlides/notesSlide1.xml')?.async('string');
    const note2 = await zip.file('ppt/notesSlides/notesSlide2.xml')?.async('string');
    expect(note1).toContain('Opening pitch hook');
    expect(note2).toContain('Metrics breakdown');
  });
});

describe('Deck detection, print PDF sandbox hardening, and export menu gating', () => {
  it('detects stacked decks, overlaid decks, and <deck-stage> decks while excluding landing pages', () => {
    expect(sourceLooksLikeExportableDeck('<div class="deck"><section class="slide">1</section><section class="slide">2</section></div>')).toBe(true);
    expect(sourceLooksLikeExportableDeck('<deck-stage><section data-screen-label="01 Cover">A</section><section data-screen-label="02 Body">B</section></deck-stage>')).toBe(true);
    expect(estimateHtmlSlideCount('<deck-stage><section>1</section><section>2</section><section>3</section></deck-stage>')).toBe(3);
    expect(sourceLooksLikeExportableDeck('<html><body><main><section class="wrap hero reveal"><h1>Landing</h1></section><section class="block reveal">Body</section></main></body></html>')).toBe(false);

    const doc = document.implementation.createHTMLDocument('deck-stage');
    doc.body.innerHTML = '<deck-stage><section data-screen-label="01">One</section><section data-screen-label="02">Two</section></deck-stage>';
    expect(collectPreviewSlideElements(doc)).toHaveLength(2);
  });

  it('hardens vector print PDF wrapper with scriptless allow-same-origin iframe and script-src none CSP', () => {
    const wrapped = buildPrintableHtmlDocument(
      '<html><head><title>Test</title></head><body><section class="slide reveal">Hi</section><script>alert(1)</script></body></html>',
      'Deck Test',
      true,
    );
    expect(wrapped).toContain('sandbox="allow-same-origin"');
    expect(wrapped).not.toContain('allow-scripts');
    expect(wrapped).toContain("script-src &#39;none&#39;".replaceAll('&#39;', "'"));
    expect(wrapped).toContain('data-od-print-export');
    expect(wrapped).toContain('@page { size: 1280px 720px; margin: 0; }');
  });

  it('gates CloudExportMenuItems cleanly by capability, file type, and deck status', () => {
    const baseCaps = {
      canRead: true,
      canWrite: false,
      canComment: false,
      canExport: true,
      canPublish: false,
      canFork: false,
      canDelete: false,
      canRestoreVersion: false,
      canMove: false,
      canShare: false,
      canManageVisibility: false,
    };

    const deckItems = cloudExportMenuItems(baseCaps, { isHtml: true, isMarkdown: false, isDeck: true });
    expect(deckItems.find(i => i.format === 'png')?.enabled).toBe(true);
    expect(deckItems.find(i => i.format === 'jpg')?.enabled).toBe(true);
    expect(deckItems.find(i => i.format === 'pdf')?.enabled).toBe(true);
    expect(deckItems.find(i => i.format === 'print-pdf')?.enabled).toBe(true);
    expect(deckItems.find(i => i.format === 'pptx')?.enabled).toBe(true);

    const webItems = cloudExportMenuItems(baseCaps, { isHtml: true, isMarkdown: false, isDeck: false });
    expect(webItems.find(i => i.format === 'png')?.enabled).toBe(true);
    expect(webItems.find(i => i.format === 'jpg')?.enabled).toBe(true);
    expect(webItems.find(i => i.format === 'pdf')?.enabled).toBe(true);
    expect(webItems.find(i => i.format === 'pptx')).toMatchObject({
      enabled: false,
      disabledReason: 'deck-only',
    });

    const mdItems = cloudExportMenuItems(baseCaps, { isHtml: false, isMarkdown: true, isDeck: false });
    expect(mdItems.find(i => i.format === 'png')?.enabled).toBe(true);
    expect(mdItems.find(i => i.format === 'jpg')?.enabled).toBe(true);
    expect(mdItems.find(i => i.format === 'pdf')?.enabled).toBe(true);
    expect(mdItems.find(i => i.format === 'pptx')?.enabled).toBe(false);

    const nonVisualItems = cloudExportMenuItems(baseCaps, { isHtml: false, isMarkdown: false, isDeck: false });
    expect(nonVisualItems.find(i => i.format === 'png')).toMatchObject({ enabled: false, disabledReason: 'html-only' });
    expect(nonVisualItems.find(i => i.format === 'jpg')).toMatchObject({ enabled: false, disabledReason: 'html-only' });

    const deniedItems = cloudExportMenuItems({ ...baseCaps, canExport: false }, { isHtml: true, isDeck: true });
    expect(deniedItems.every(i => !i.enabled && i.disabledReason === 'forbidden')).toBe(true);
  });

  it.each([
    ['回归测试咖啡馆', '回归测试咖啡馆'],
    ['カフェのメニュー', 'カフェのメニュー'],
    ["Jane's Café & Co. (v2)", "Jane's Café & Co. (v2)"],
    ['_Hello-world_', '_Hello-world_'],
    ['مرحبا بالعالم', 'مرحبا بالعالم'],
    ['Plan/A:B?C', 'Plan_A_B_C'],
    ['<>:"/\\|?*\u0000\u001f', 'design'],
  ])('uses a portable export name for %j', (title, expected) => {
    expect(sanitizeExportBaseName(title)).toBe(expected);
  });

  it('sanitizes export filenames and wraps markdown cleanly', () => {
    expect(sanitizeExportBaseName('Deck Guizang Editorial.html')).toBe('Deck Guizang Editorial');
    expect(sanitizeExportBaseName('Poster Export.png')).toBe('Poster Export');
    expect(sanitizeExportBaseName('Banner.jpeg')).toBe('Banner');
    expect(sanitizeExportBaseName('演示文稿/2026:Q1?.html')).toBe('演示文稿_2026_Q1');
    const mdHtml = wrapMarkdownForExport('# Hello\n\nWorld', 'Spec');
    expect(mdHtml).toContain('<title>Spec</title>');
    expect(mdHtml).toContain('<h1');
    expect(mdHtml).toContain('World');
  });

  it('renders GFM tables with alignment while strictly escaping XSS payloads in markdown preview (ODC-67)', () => {
    const md = [
      '# Markdown Security Test',
      '',
      '| Col A | Col B | Col C |',
      '| :--- | :---: | ---: |',
      '| SafeCell | **BoldVal** | `a\\|b` |',
      '| <script>alert(1)</script> | <img src=x onerror=alert(2)> | [click](javascript:alert(3)) |',
    ].join('\n');
    const html = wrapMarkdownForExport(md, 'README.md');
    expect(html).toContain('<table><thead><tr>');
    expect(html).toContain('<th style="text-align:left">Col A</th>');
    expect(html).toContain('<th style="text-align:center">Col B</th>');
    expect(html).toContain('<th style="text-align:right">Col C</th>');
    expect(html).toContain('<td style="text-align:left">SafeCell</td>');
    expect(html).toContain('<td style="text-align:center"><strong>BoldVal</strong></td>');
    expect(html).toContain('<td style="text-align:right"><code>a|b</code></td>');
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('<img src=x onerror=alert(2)>');
    expect(html).toContain('&lt;img src=x onerror=alert(2)&gt;');
    expect(html).not.toContain('javascript:alert(3)');
  });
});

describe('OPEND-7997 deck export stall prevention, external font stripping, and abort safety', () => {
  it('strips remote Google Fonts / CDN stylesheet links and external @import rules while preserving inline styles and local assets', () => {
    const deckHtml = [
      '<!doctype html><html><head>',
      '<link rel="preconnect" href="https://fonts.googleapis.com">',
      '<link href="https://fonts.googleapis.com/css2?family=Newsreader&family=Noto+Serif+SC&display=swap" rel="stylesheet" />',
      '<link href="//cdn.example.com/theme.css" rel="stylesheet">',
      '<link href="styles/local.css" rel="stylesheet">',
      '<style>',
      '@import url("https://fonts.googleapis.com/css2?family=Inter");',
      '@font-face { font-family: LocalFont; src: url("data:font/woff2;base64,AAAA"); }',
      '.slide { color: #111; }',
      '</style>',
      '</head><body><section class="slide">Slide 5 — &minus;85% №1</section></body></html>',
    ].join('\n');

    const cleaned = stripExternalStylesheetLinks(deckHtml);
    expect(cleaned).not.toContain('fonts.googleapis.com');
    expect(cleaned).not.toContain('cdn.example.com');
    expect(cleaned).toContain('href="styles/local.css"');
    expect(cleaned).toContain('@font-face { font-family: LocalFont; src: url("data:font/woff2;base64,AAAA"); }');
    expect(cleaned).toContain('.slide { color: #111; }');
    expect(cleaned).toContain('Slide 5 — &minus;85% №1');
  });

  it('resolves nextFrameWithFallback promptly via timer even when off-screen requestAnimationFrame never fires', async () => {
    const cancelSpy = vi.fn();
    const hungWin = {
      requestAnimationFrame: vi.fn(() => 42),
      cancelAnimationFrame: cancelSpy,
    };

    const started = Date.now();
    await nextFrameWithFallback(hungWin, undefined, 25);
    const elapsed = Date.now() - started;

    expect(hungWin.requestAnimationFrame).toHaveBeenCalledTimes(1);
    expect(cancelSpy).toHaveBeenCalledWith(42);
    expect(elapsed).toBeLessThan(1000);
  });

  it('rejects nextFrameWithFallback and buildPptxBlobFromFrames cleanly with AbortError when cancelled', async () => {
    const abortController = new AbortController();
    const hungWin = {
      requestAnimationFrame: vi.fn(() => 99),
      cancelAnimationFrame: vi.fn(),
    };

    const pendingFrame = nextFrameWithFallback(hungWin, abortController.signal, 5_000);
    abortController.abort();
    await expect(pendingFrame).rejects.toSatisfy((err: unknown) => isExportAbortError(err));
    expect(hungWin.cancelAnimationFrame).toHaveBeenCalledWith(99);

    await expect(
      buildPptxBlobFromFrames(
        [{ dataUrl: TINY_JPEG_DATA_URL, widthPx: 1280, heightPx: 720 }],
        { title: 'Cancelled Deck', signal: abortController.signal },
      ),
    ).rejects.toSatisfy((err: unknown) => isExportAbortError(err));
    expect(isExportAbortError(createExportAbortError())).toBe(true);
  });
});

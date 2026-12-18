// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  applyVisualPatchToHtml,
  buildVisualCssPath,
  canRedoVisualHistory,
  canUndoVisualHistory,
  createStagedVisualAssetPath,
  createVisualHistory,
  cssColorToHex,
  describeVisualElement,
  formatVisualColorInput,
  inspectElementInHtml,
  isCssPropertyValueAccepted,
  isVisualHistoryDirty,
  materializeStagedVisualAssets,
  MAX_VISUAL_HISTORY_STEPS,
  normalizeVisualTarget,
  pushVisualSnapshot,
  redoVisualHistory,
  sanitizeVisualHref,
  sanitizeVisualImageSrc,
  stageUploadedVisualImage,
  undoVisualHistory,
  VISUAL_COALESCE_WINDOW_MS,
  VISUAL_OUTLINE_ATTR,
} from '../../src/edit-mode/cloud-visual-engine';

const SAMPLE_HTML = `<!doctype html>
<html>
  <head><title>Demo</title></head>
  <body>
    <main id="app">
      <section class="hero">
        <h1 id="headline">Launch Today</h1>
        <p>First copy</p>
        <p>Second copy</p>
        <a id="cta" href="https://open-design.ai"><span>Get Started</span></a>
        <button id="icon-btn"><svg viewBox="0 0 10 10"><path d="M0 0h10v10H0z" /></svg>Go</button>
        <img id="cover" src="assets/old.png" alt="Old Cover" />
        <svg id="logo" viewBox="0 0 10 10"><g><path id="p1" d="M0 0h10v10H0z" /></g></svg>
      </section>
    </main>
  </body>
</html>`;

describe('cloud visual edit history', () => {
  it('supports scoped coalesceKey, time-window expiry, undo reset, and 50-step cap', () => {
    let history = createVisualHistory('v0');
    expect(isVisualHistoryDirty(history)).toBe(false);
    expect(canUndoVisualHistory(history)).toBe(false);

    // Same element + same property within coalesce window merges into 1 undo step
    history = pushVisualSnapshot(history, 'v1', { coalesceKey: '#a:text', now: 1000 });
    history = pushVisualSnapshot(history, 'v1b', { coalesceKey: '#a:text', now: 1400 });
    expect(history.past).toEqual(['v0']);
    expect(history.present).toBe('v1b');
    expect(isVisualHistoryDirty(history)).toBe(true);

    // Different property on same element starts a new undo step
    history = pushVisualSnapshot(history, 'v2', { coalesceKey: '#a:color', now: 1500 });
    expect(history.past).toEqual(['v0', 'v1b']);

    // Different element starts a new undo step
    history = pushVisualSnapshot(history, 'v3', { coalesceKey: '#b:color', now: 1600 });
    expect(history.past).toEqual(['v0', 'v1b', 'v2']);

    // Same element + property AFTER coalesce timeout starts a new undo step
    history = pushVisualSnapshot(history, 'v4', {
      coalesceKey: '#b:color',
      now: 1600 + VISUAL_COALESCE_WINDOW_MS + 1,
    });
    expect(history.past).toEqual(['v0', 'v1b', 'v2', 'v3']);

    // Editing immediately after Undo MUST NOT overwrite the checkpoint we undid to
    history = undoVisualHistory(history);
    expect(history.present).toBe('v3');
    expect(canRedoVisualHistory(history)).toBe(true);
    history = pushVisualSnapshot(history, 'v3-alt', { coalesceKey: '#b:color', now: 4000 });
    expect(history.past).toEqual(['v0', 'v1b', 'v2', 'v3']);
    expect(history.present).toBe('v3-alt');

    history = undoVisualHistory(history);
    expect(history.present).toBe('v3');
    history = redoVisualHistory(history);
    expect(history.present).toBe('v3-alt');

    // Pushing caps past at MAX_VISUAL_HISTORY_STEPS
    for (let i = 0; i < MAX_VISUAL_HISTORY_STEPS + 10; i++) {
      history = pushVisualSnapshot(history, `step-${i}`);
    }
    expect(history.future).toEqual([]);
    expect(history.past).toHaveLength(MAX_VISUAL_HISTORY_STEPS);
  });
});

describe('URI, upload & CSS helpers', () => {
  it('enforces strict allowlists on href and image src (blocking SVG/XHTML/external/protocol-relative)', () => {
    for (const bad of [
      'javascript:alert(1)',
      '  Java\tScript:alert(1)',
      'vbscript:msgbox(1)',
      'data:text/html,<script>alert(1)</script>',
      'data:image/svg+xml,<svg onload=alert(1)>',
      'data:application/xhtml+xml,<html/>',
      'data:text/xml,<x/>',
      'file:///etc/passwd',
      'blob:https://example.com/123',
      '//evil.example/path',
      '/\\evil.example/path',
      '\\\\evil.example/path',
    ]) {
      expect(sanitizeVisualHref(bad), `href should reject ${bad}`).toBeNull();
    }
    expect(sanitizeVisualHref('https://example.com/a')).toBe('https://example.com/a');
    expect(sanitizeVisualHref('http://example.com')).toBe('http://example.com');
    expect(sanitizeVisualHref('mailto:hi@example.com')).toBe('mailto:hi@example.com');
    expect(sanitizeVisualHref('tel:+123456')).toBe('tel:+123456');
    expect(sanitizeVisualHref('/pricing')).toBe('/pricing');
    expect(sanitizeVisualHref('./about.html')).toBe('./about.html');
    expect(sanitizeVisualHref('#features')).toBe('#features');
    expect(sanitizeVisualHref('   ')).toBe('');

    for (const bad of [
      'javascript:alert(1)',
      'vbscript:x',
      'data:text/html,hi',
      'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
      'data:image/svg+xml,<svg onload=alert(1)>',
      'https://external.example/track.png',
      'http://external.example/track.png',
      'file:///etc/passwd',
      '//cdn.evil.example/a.png',
      '/\\cdn.evil.example/a.png',
      '\\\\cdn.evil.example/a.png',
    ]) {
      expect(sanitizeVisualImageSrc(bad), `imageSrc should reject ${bad}`).toBeNull();
    }
    expect(sanitizeVisualImageSrc('data:image/png;base64,abc==')).toBe('data:image/png;base64,abc==');
    expect(sanitizeVisualImageSrc('assets/visual-1.png')).toBe('assets/visual-1.png');
    expect(sanitizeVisualImageSrc('../assets/visual-1.webp')).toBe('../assets/visual-1.webp');
    expect(sanitizeVisualImageSrc('/assets/hero.jpg')).toBe('/assets/hero.jpg');
  });

  it('rejects SVG uploads and normalizes extension-only raster uploads without MIME type', async () => {
    const svgFile = new File(['<svg onload="alert(1)"></svg>'], 'evil.svg', { type: 'image/svg+xml' });
    await expect(stageUploadedVisualImage(svgFile)).rejects.toThrow(/PNG, JPG, WebP, GIF, and AVIF/i);

    const untypedSvg = new File(['<svg></svg>'], 'evil.svg', { type: '' });
    await expect(stageUploadedVisualImage(untypedSvg)).rejects.toThrow(/PNG, JPG, WebP, GIF, and AVIF/i);

    // File with empty MIME type (common on some OS drag/drop) still succeeds for .png
    const untypedPng = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'shot.png', { type: '' });
    const staged = await stageUploadedVisualImage(untypedPng);
    expect(staged.contentType).toBe('image/png');
    expect(staged.path).toMatch(/^assets\/visual-\d+-[a-z0-9-]+\.png$/i);
    expect(staged.dataUrl).toMatch(/^data:image\/png;base64,/);
  });

  it('validates CSSOM property values and normalizes colors', () => {
    expect(isCssPropertyValueAccepted('fontSize', '')).toBe(true);
    expect(isCssPropertyValueAccepted('fontSize', '24px')).toBe(true);
    expect(isCssPropertyValueAccepted('fontSize', '24p')).toBe(false);
    expect(cssColorToHex('#abc')).toBe('#aabbcc');
    expect(cssColorToHex('rgb(16, 32, 48)')).toBe('#102030');
    expect(formatVisualColorInput('rgba(0, 0, 0, 0)')).toBe('transparent');
    expect(formatVisualColorInput('rgb(255, 0, 128)')).toBe('#ff0080');
  });
});

describe('DOM targeting, duplicate IDs, container protection & HTML patching', () => {
  it('snaps SVG primitives to parent <svg>, skips overlay nodes in selectors, and builds 4-level ancestors', () => {
    const doc = new DOMParser().parseFromString(SAMPLE_HTML, 'text/html');
    const outline = doc.createElement('div');
    outline.setAttribute(VISUAL_OUTLINE_ATTR, 'hover');
    doc.body.prepend(outline);

    const pathEl = doc.getElementById('p1')!;
    expect(normalizeVisualTarget(pathEl)?.tagName.toLowerCase()).toBe('svg');
    expect(normalizeVisualTarget(outline)).toBeNull();

    const secondP = doc.querySelectorAll('p')[1]!;
    expect(buildVisualCssPath(secondP, doc)).toBe('#app > section:nth-of-type(1) > p:nth-of-type(2)');

    const described = describeVisualElement(secondP, doc)!;
    expect(described.isTextEditable).toBe(true);
    expect(described.ancestors.map(a => a.label)).toEqual(['main#app', 'section']);
  });

  it('disambiguates duplicate id elements so editing or deleting the 2nd element never touches the 1st', () => {
    const dupHtml = `<!doctype html><html><body><div><p id="dup">First</p><p id="dup">Second</p></div></body></html>`;
    const doc = new DOMParser().parseFromString(dupHtml, 'text/html');
    const ps = doc.querySelectorAll('p');
    const secondDescribed = describeVisualElement(ps[1]!, doc)!;
    expect(secondDescribed.elementId).toBeUndefined();
    expect(secondDescribed.selector).toContain(':nth-of-type(2)');

    // Even if a caller passes the duplicate elementId, resolveVisualTarget must fall through to selector
    const edited = applyVisualPatchToHtml(dupHtml, secondDescribed.selector, { text: 'Second Edited' }, 'dup');
    expect(edited.applied).toBe(true);
    expect(edited.html).toContain('<p id="dup">First</p>');
    expect(edited.html).toContain('<p id="dup">Second Edited</p>');

    const deleted = applyVisualPatchToHtml(dupHtml, secondDescribed.selector, { delete: true }, 'dup');
    expect(deleted.applied).toBe(true);
    expect(deleted.html).toContain('<p id="dup">First</p>');
    expect(deleted.html).not.toContain('Second');
  });

  it('protects container DOM trees from textContent destruction while allowing sole-text-node icon buttons', () => {
    const doc = new DOMParser().parseFromString(SAMPLE_HTML, 'text/html');
    const section = doc.querySelector('section')!;
    expect(describeVisualElement(section, doc)?.isTextEditable).toBe(false);
    const linkWithSpan = doc.getElementById('cta')!;
    expect(describeVisualElement(linkWithSpan, doc)?.isTextEditable).toBe(false);

    // Direct patch attempt on container refuses and preserves all child elements
    const refused = applyVisualPatchToHtml(SAMPLE_HTML, '#app > section:nth-of-type(1)', { text: 'Wipe' });
    expect(refused.applied).toBe(false);
    expect(refused.html).toBe(SAMPLE_HTML);

    // Icon button with sole direct text node stays text-editable and preserves <svg>
    const iconBtn = doc.getElementById('icon-btn')!;
    expect(describeVisualElement(iconBtn, doc)?.isTextEditable).toBe(true);
    const updatedBtn = applyVisualPatchToHtml(SAMPLE_HTML, '#icon-btn', { text: 'Launch ' }, 'icon-btn');
    expect(updatedBtn.applied).toBe(true);
    expect(updatedBtn.html).toContain('<svg viewBox="0 0 10 10">');
    expect(updatedBtn.html).toContain('</svg>Launch </button>');
  });

  it('patches text (preserving spaces/newlines), styles, links, images, and delete cleanly while stripping outline artifacts', () => {
    const dirtyHtml = SAMPLE_HTML.replace(
      '</body>',
      `<div ${VISUAL_OUTLINE_ATTR}="select"></div></body>`,
    );
    const r1 = applyVisualPatchToHtml(dirtyHtml, '#headline', {
      text: 'Ship Cloud\nv3 ',
      color: '#112233',
      backgroundColor: '#f5f5f5',
      fontSize: '36px',
      fontWeight: '700',
      textAlign: 'center',
      lineHeight: '1.2',
      padding: '12px',
      margin: '4px',
      borderRadius: '8px',
      opacity: '0.9',
    }, 'headline');
    expect(r1.applied).toBe(true);
    expect(r1.html).toMatch(/^<!doctype html>\n/i);
    expect(r1.html).toContain('Ship Cloud\nv3 ');
    expect(r1.html).not.toContain(VISUAL_OUTLINE_ATTR);

    // Clearing inline fontWeight does NOT leave stale value when re-inspecting
    const cleared = applyVisualPatchToHtml(r1.html, '#headline', { fontWeight: '' }, 'headline');
    const doc = new DOMParser().parseFromString(r1.html, 'text/html');
    const prev = describeVisualElement(doc.getElementById('headline')!, doc)!;
    expect(prev.text).toBe('Ship Cloud\nv3 ');
    expect(prev.styles.fontWeight).toBe('700');
    const reinspected = inspectElementInHtml(cleared.html, prev)!;
    expect(reinspected.styles.fontWeight).toBe('');

    // Reject dangerous link schemes without modifying HTML
    const badLink = applyVisualPatchToHtml(r1.html, '#cta', { href: 'data:image/svg+xml,<svg/>' }, 'cta');
    expect(badLink.applied).toBe(false);
    expect(badLink.html).toBe(r1.html);

    // Valid link and image edits
    const r2 = applyVisualPatchToHtml(r1.html, '#cta', { href: 'https://cloud.open-design.ai' }, 'cta');
    expect(r2.applied).toBe(true);
    expect(r2.html).toContain('href="https://cloud.open-design.ai"');

    const r3 = applyVisualPatchToHtml(r2.html, '#cover', { imageSrc: 'assets/new.png', imageAlt: 'Hero' }, 'cover');
    expect(r3.applied).toBe(true);
    expect(r3.html).toContain('src="assets/new.png"');
    expect(r3.html).toContain('alt="Hero"');

    // Delete removes element cleanly
    const deleted = applyVisualPatchToHtml(r3.html, '#cover', { delete: true }, 'cover');
    expect(deleted.applied).toBe(true);
    expect(deleted.html).not.toContain('id="cover"');
  });

  it('materializes only still-referenced staged visual image assets (including subdirectory relative paths)', () => {
    const { path, contentType } = createStagedVisualAssetPath('banner.webp', 'image/webp', 1700000000, 'abcd1234');
    expect(path).toBe('assets/visual-1700000000-abcd1234.webp');
    expect(contentType).toBe('image/webp');

    const html = `<img src="../assets/visual-kept.png" />`;
    const result = materializeStagedVisualAssets(
      html,
      [
        { path: 'assets/visual-kept.png', base64: 'AAA=', dataUrl: 'data:image/png;base64,AAA=', contentType: 'image/png' },
        { path: 'assets/visual-unused.png', base64: 'BBB=', dataUrl: 'data:image/png;base64,BBB=', contentType: 'image/png' },
      ],
      'pages/landing.html',
    );
    expect(result.html).toBe('<img src="../assets/visual-kept.png" />');
    expect(result.assetFiles).toEqual([
      { path: 'assets/visual-kept.png', content: 'AAA=', encoding: 'base64', contentType: 'image/png' },
    ]);
  });
});

import { mkdtempSync, rmSync, writeFileSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { importClaudeDesignZip } from '../src/design/index.js';

function buildZip(
  entries: { name: string; body: Buffer; method?: 0 | 8; falsifyCentralUncompressed?: boolean }[],
): Buffer {
  const localChunks: Buffer[] = [];
  const centralChunks: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const method = entry.method ?? 8;
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const compressed = method === 0 ? entry.body : deflateRawSync(entry.body);
    const crcBuf = Buffer.alloc(4);
    // CRC isn't validated by the importer; zero is fine for this test fixture.
    crcBuf.writeUInt32LE(0, 0);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0, 6); // flags
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(0, 10); // mod time
    local.writeUInt16LE(0, 12); // mod date
    crcBuf.copy(local, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(entry.body.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28); // extra len
    localChunks.push(local, nameBuf, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4); // version made by
    central.writeUInt16LE(20, 6); // version needed
    central.writeUInt16LE(0, 8); // flags
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    crcBuf.copy(central, 16);
    central.writeUInt32LE(compressed.length, 20);
    // The central directory may legitimately advertise uncompressedSize=0 even when
    // the local header has the real length (streaming zips with data descriptors).
    // Reproduce that case explicitly when requested.
    central.writeUInt32LE(
      entry.falsifyCentralUncompressed ? 0 : entry.body.length,
      24,
    );
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centralChunks.push(central, nameBuf);

    offset += local.length + nameBuf.length + compressed.length;
  }

  const localBlob = Buffer.concat(localChunks);
  const centralBlob = Buffer.concat(centralChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBlob.length, 12);
  eocd.writeUInt32LE(localBlob.length, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([localBlob, centralBlob, eocd]);
}

describe('importClaudeDesignZip', () => {
  it('imports zips that contain a zero-byte deflate entry without crashing on Node 24', async () => {
    // Regression: inflateRawSync rejects { maxOutputLength: 0 } on Node 24.
    const zip = buildZip([
      { name: 'index.html', body: Buffer.from('<html></html>') },
      { name: 'docs/empty.md', body: Buffer.alloc(0) },
    ]);
    const tmp = mkdtempSync(path.join(os.tmpdir(), 'cd-import-'));
    const zipPath = path.join(tmp, 'in.zip');
    const projectDir = path.join(tmp, 'proj');
    writeFileSync(zipPath, zip);
    try {
      const result = await importClaudeDesignZip(zipPath, projectDir);
      expect(result.entryFile).toBe('index.html');
      expect(result.files.sort()).toEqual(['docs/empty.md', 'index.html']);
      const empty = readFileSync(path.join(projectDir, 'docs/empty.md'));
      expect(empty.length).toBe(0);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('preserves the real payload when the central directory under-reports size to 0', async () => {
    // Streaming zips (data descriptor, flag bit 3) legitimately leave central
    // uncompressedSize = 0 while the payload carries real bytes. Earlier
    // attempts to "fast-path" those entries silently truncated valid files;
    // verify the actual deflated content is decoded and written through.
    const realBody = Buffer.from(
      '# streamed entry\n\n' + 'x'.repeat(4096) + '\n',
      'utf8',
    );
    const zip = buildZip([
      { name: 'index.html', body: Buffer.from('<html></html>') },
      {
        name: 'docs/streamed.md',
        body: realBody,
        falsifyCentralUncompressed: true,
      },
    ]);
    const tmp = mkdtempSync(path.join(os.tmpdir(), 'cd-import-'));
    const zipPath = path.join(tmp, 'in.zip');
    const projectDir = path.join(tmp, 'proj');
    writeFileSync(zipPath, zip);
    try {
      const result = await importClaudeDesignZip(zipPath, projectDir);
      expect(result.files).toContain('docs/streamed.md');
      const written = readFileSync(path.join(projectDir, 'docs/streamed.md'));
      expect(written.equals(realBody)).toBe(true);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('rejects entries that decode larger than MAX_FILE_BYTES even when central size is 0', async () => {
    // The central directory cannot be trusted to enforce the per-file ceiling
    // for streaming zips. Build a fixture whose decoded payload is just barely
    // beyond the limit and confirm we still fail closed.
    const oversized = Buffer.alloc(25 * 1024 * 1024 + 1, 0x61);
    const zip = buildZip([
      { name: 'index.html', body: Buffer.from('<html></html>') },
      {
        name: 'docs/oversize.bin',
        body: oversized,
        falsifyCentralUncompressed: true,
      },
    ]);
    const tmp = mkdtempSync(path.join(os.tmpdir(), 'cd-import-'));
    const zipPath = path.join(tmp, 'in.zip');
    const projectDir = path.join(tmp, 'proj');
    writeFileSync(zipPath, zip);
    try {
      await expect(importClaudeDesignZip(zipPath, projectDir)).rejects.toThrow();
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('accepts zips with more than the previous 500-file ceiling', async () => {
    // Regression: design-system exports commonly exceed 500 files.
    const entries = [{ name: 'index.html', body: Buffer.from('<html></html>') }];
    for (let i = 0; i < 600; i += 1) {
      entries.push({ name: `assets/icon-${i}.svg`, body: Buffer.from(`<svg>${i}</svg>`) });
    }
    const zip = buildZip(entries);
    const tmp = mkdtempSync(path.join(os.tmpdir(), 'cd-import-'));
    const zipPath = path.join(tmp, 'in.zip');
    const projectDir = path.join(tmp, 'proj');
    writeFileSync(zipPath, zip);
    try {
      const result = await importClaudeDesignZip(zipPath, projectDir);
      expect(result.entryFile).toBe('index.html');
      expect(readdirSync(path.join(projectDir, 'assets')).length).toBe(600);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('normalizes Claude Design canvas wheel handling so vertical scroll does not zoom', async () => {
    const designCanvas = `
function DCViewport() {
  const tf = { current: { x: 0, y: 0, scale: 1 } };
  const apply = () => {};
  const zoomAt = () => {};
  React.useEffect(() => {
    // Mouse-wheel vs trackpad-scroll heuristic. A physical wheel sends
    // line-mode deltas (Firefox) or large integer pixel deltas with no X
    // component (Chrome/Safari, typically multiples of 100/120). Trackpad
    // two-finger scroll sends small/fractional pixel deltas, often with
    // non-zero deltaX. ctrlKey is set by the browser for trackpad pinch.
    const isMouseWheel = (e) =>
      e.deltaMode !== 0 ||
      (e.deltaX === 0 && Number.isInteger(e.deltaY) && Math.abs(e.deltaY) >= 40);

    const onWheel = (e) => {
      e.preventDefault();
      if (isGesturing) return; // Safari: gesture* owns the pinch — discard concurrent wheels
      if ((e.ctrlKey || e.metaKey) && !isMouseWheel(e)) {
        // trackpad pinch, or ctrl/cmd + smooth-scroll mouse. Notched
        // wheels fall through to the fixed-step branch below.
        zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.01));
      } else if (isMouseWheel(e)) {
        // notched mouse wheel — fixed-ratio step per click
        zoomAt(e.clientX, e.clientY, Math.exp(-Math.sign(e.deltaY) * 0.18));
      } else {
        // trackpad two-finger scroll — pan
        tf.current.x -= e.deltaX;
        tf.current.y -= e.deltaY;
        apply();
      }
    };

    // Safari sends native gesture* events for trackpad pinch with a smooth
    // e.scale; preferring these over the ctrl+wheel fallback gives a much
    // better feel there. No-ops on other browsers. Safari also fires
    // ctrlKey wheel events during the same pinch — isGesturing makes
    // onWheel drop those entirely so they neither zoom nor pan.
    let gsBase = 1;
    let isGesturing = false;
    const onGestureStart = (e) => { e.preventDefault(); isGesturing = true; gsBase = tf.current.scale; };
    const onGestureChange = (e) => {
      e.preventDefault();
      zoomAt(e.clientX, e.clientY, (gsBase * e.scale) / tf.current.scale);
    };
    const onGestureEnd = (e) => { e.preventDefault(); isGesturing = false; };
  });
}
`;
    const zip = buildZip([
      { name: 'index.html', body: Buffer.from('<html><script src="design-canvas.jsx"></script></html>') },
      { name: 'design-canvas.jsx', body: Buffer.from(designCanvas) },
    ]);
    const tmp = mkdtempSync(path.join(os.tmpdir(), 'cd-import-'));
    const zipPath = path.join(tmp, 'in.zip');
    const projectDir = path.join(tmp, 'proj');
    writeFileSync(zipPath, zip);
    try {
      const result = await importClaudeDesignZip(zipPath, projectDir);
      expect(result.files).toContain('design-canvas.jsx');
      const written = readFileSync(path.join(projectDir, 'design-canvas.jsx'), 'utf8');
      expect(written).not.toContain('const isMouseWheel');
      expect(written).not.toContain('(gsBase * e.scale) / tf.current.scale');
      expect(written).toContain('const panByWheel = (e) =>');
      // The Cmd-zoom gate accepts ctrlKey too because Chromium/Firefox
      // synthesize wheel events with `ctrlKey: true` during a trackpad
      // pinch; without that, smooth pinch would fall through to
      // `panByWheel(e)` instead of zooming.
      expect(written).toContain('if (e.ctrlKey || e.metaKey)');
      // The rewritten Cmd-zoom path now keeps both ratios so a physical mouse
      // wheel does not shrink the canvas by ~63% per notch: the notched
      // detector matches deltaMode!==0 or large integer pixel deltas, and the
      // notched factor (Math.sign * 0.18) gives ~17% per click while trackpad
      // smooth scrolls keep the original deltaY * 0.01 ratio.
      expect(written).toContain('const isNotchedWheel = (e) =>');
      expect(written).toContain('Math.exp(-Math.sign(e.deltaY) * 0.18)');
      expect(written).toContain('Math.exp(-e.deltaY * 0.01)');
      expect(written).toContain("const limit = axis === 'y' ? 72 : 160;");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('warns and preserves source when the design-canvas wheel-handler shape drifts', async () => {
    // Same general layout as a real Claude Design canvas export, but with
    // tab indentation and a rephrased comment so neither rewrite regex
    // matches. The importer should leave the source untouched and emit a
    // console.warn that operators can grep when the zoom-on-scroll bug
    // reappears with a future canvas template.
    const driftedCanvas = `
function DCViewport() {
\tReact.useEffect(() => {
\t\t// Wheel routing: distinguish trackpad pan from notched mouse wheel zoom.
\t\tconst onWheel = (e) => {
\t\t\te.preventDefault();
\t\t};
\t});
}
`;
    const zip = buildZip([
      { name: 'index.html', body: Buffer.from('<html><script src="design-canvas.jsx"></script></html>') },
      { name: 'design-canvas.jsx', body: Buffer.from(driftedCanvas) },
    ]);
    const tmp = mkdtempSync(path.join(os.tmpdir(), 'cd-import-drift-'));
    const zipPath = path.join(tmp, 'in.zip');
    const projectDir = path.join(tmp, 'proj');
    writeFileSync(zipPath, zip);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const result = await importClaudeDesignZip(zipPath, projectDir);
      expect(result.files).toContain('design-canvas.jsx');
      const written = readFileSync(path.join(projectDir, 'design-canvas.jsx'), 'utf8');
      // Source must be preserved verbatim — no partial rewrite, no crash.
      expect(written).toBe(driftedCanvas);
      // And the importer must have logged so the regression is greppable.
      expect(warn).toHaveBeenCalledTimes(1);
      const firstCall = warn.mock.calls[0]?.[0];
      expect(typeof firstCall).toBe('string');
      expect(firstCall).toContain('[claude-design-import]');
      expect(firstCall).toContain('design-canvas.jsx');
    } finally {
      warn.mockRestore();
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('warns when only the gesture-handler regex drifts', async () => {
    // Real-world drift case: Anthropic ships a fresh wheel-handler block
    // (so `wheelBlock` still matches and gets normalized) but rewords the
    // Safari `gesture*` comment so `gestureBlock` misses. Without per-regex
    // tracking the previous warn() only fired when neither block matched,
    // which let this half-rewrite ship silently with the old Safari pinch
    // handlers still active over a normalized wheel path. Verify the warn
    // still fires and identifies the gesture handler as the missing one.
    const partialDriftCanvas = `
function DCViewport() {
  React.useEffect(() => {
    // Mouse-wheel vs trackpad-scroll heuristic. Keep this on the host so
    // an embedded export still routes Cmd+wheel through host zoom.
    const onWheel = (e) => {
      e.preventDefault();
    };

    // (Reworded) Safari trackpad pinch via native gesture* events.
    let isGesturing = false;
    const onGestureStart = (e) => { e.preventDefault(); isGesturing = true; };
    const onGestureChange = (e) => { e.preventDefault(); };
    const onGestureEnd = (e) => { e.preventDefault(); isGesturing = false; };
  });
}
`;
    const zip = buildZip([
      { name: 'index.html', body: Buffer.from('<html><script src="design-canvas.jsx"></script></html>') },
      { name: 'design-canvas.jsx', body: Buffer.from(partialDriftCanvas) },
    ]);
    const tmp = mkdtempSync(path.join(os.tmpdir(), 'cd-import-gesture-drift-'));
    const zipPath = path.join(tmp, 'in.zip');
    const projectDir = path.join(tmp, 'proj');
    writeFileSync(zipPath, zip);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const result = await importClaudeDesignZip(zipPath, projectDir);
      expect(result.files).toContain('design-canvas.jsx');
      const written = readFileSync(path.join(projectDir, 'design-canvas.jsx'), 'utf8');
      // Wheel block still matched, so the new pan/zoom handler is in place.
      expect(written).toContain('const panByWheel = (e) =>');
      expect(written).toContain('if (e.ctrlKey || e.metaKey)');
      // Gesture block missed, so the original (reworded) gesture handlers
      // are still present verbatim.
      expect(written).toContain('(Reworded) Safari trackpad pinch');
      // And the importer logged a warning naming the gesture handler as
      // the missing one, so future regex tweaks have to confront the drift.
      expect(warn).toHaveBeenCalled();
      const warnedLines = warn.mock.calls
        .map((args) => args[0])
        .filter((s): s is string => typeof s === 'string');
      const gestureWarn = warnedLines.find((line) =>
        line.includes('[claude-design-import]') && line.includes('gesture-handler'),
      );
      expect(gestureWarn).toBeDefined();
    } finally {
      warn.mockRestore();
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('preserves both files and rewrites HTML/CSS references when case-differing names collide (#10077)', async () => {
    const smallLogo = '<svg><title>small mark</title></svg>';
    const fullLogo = '<svg><title>full wordmark, a longer file</title></svg>';
    const zip = buildZip([
      {
        name: 'index.html',
        body: Buffer.from(
          '<html><head><link rel="stylesheet" href="styles.css"></head>' +
          '<body><img src="logo.svg"><img src="Logo.svg"></body></html>',
        ),
      },
      {
        name: 'styles.css',
        body: Buffer.from('.hero { background: url("./Logo.svg?v=1#mark"); }'),
      },
      {
        name: 'pages/about.html',
        body: Buffer.from('<html><img src="../Logo.svg"></html>'),
      },
      { name: 'logo.svg', body: Buffer.from(smallLogo) },
      { name: 'Logo.svg', body: Buffer.from(fullLogo) },
    ]);
    const tmp = mkdtempSync(path.join(os.tmpdir(), 'cd-import-case-'));
    const zipPath = path.join(tmp, 'case.zip');
    const projectDir = path.join(tmp, 'proj');
    writeFileSync(zipPath, zip);
    try {
      const result = await importClaudeDesignZip(zipPath, projectDir);
      expect(result.files).toHaveLength(5);
      expect(result.files).toContain('logo.svg');
      const fullLogoPath = result.files.find((f) => f !== 'logo.svg' && f.toLowerCase().startsWith('logo'));
      expect(fullLogoPath).toBeDefined();
      expect(readFileSync(path.join(projectDir, 'logo.svg'), 'utf8')).toBe(smallLogo);
      expect(readFileSync(path.join(projectDir, fullLogoPath!), 'utf8')).toBe(fullLogo);

      const indexHtml = readFileSync(path.join(projectDir, 'index.html'), 'utf8');
      expect(indexHtml).toContain('src="logo.svg"');
      expect(indexHtml).toContain(`src="${fullLogoPath}"`);

      const css = readFileSync(path.join(projectDir, 'styles.css'), 'utf8');
      expect(css).toContain(`url("./${fullLogoPath}?v=1#mark")`);

      const aboutHtml = readFileSync(path.join(projectDir, 'pages/about.html'), 'utf8');
      expect(aboutHtml).toContain(`src="../${fullLogoPath}"`);

      if (process.platform === 'win32') {
        expect(fullLogoPath).toBe('Logo-2.svg');
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('keeps duplicate and slash-equivalent ZIP entries without overwriting or redirecting existing links (#10077)', async () => {
    const zip = buildZip([
      {
        name: 'index.html',
        body: Buffer.from('<html><a href="docs/a.txt">first</a></html>'),
      },
      { name: 'docs/a.txt', body: Buffer.from('first content') },
      { name: 'docs\\a.txt', body: Buffer.from('second content') },
    ]);
    const tmp = mkdtempSync(path.join(os.tmpdir(), 'cd-import-dup-'));
    const zipPath = path.join(tmp, 'dup.zip');
    const projectDir = path.join(tmp, 'proj');
    writeFileSync(zipPath, zip);
    try {
      const result = await importClaudeDesignZip(zipPath, projectDir);
      expect(result.files).toEqual(['index.html', 'docs/a.txt', 'docs/a-2.txt']);
      expect(readFileSync(path.join(projectDir, 'docs/a.txt'), 'utf8')).toBe('first content');
      expect(readFileSync(path.join(projectDir, 'docs/a-2.txt'), 'utf8')).toBe('second content');
      expect(readFileSync(path.join(projectDir, 'index.html'), 'utf8')).toContain('href="docs/a.txt"');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it.skipIf(process.platform !== 'win32')('sanitizes Windows-invalid filename characters and rewrites references (#10077)', async () => {
    const planHtml = '<title>Q1 plan</title>';
    const zip = buildZip([
      {
        name: 'index.html',
        body: Buffer.from(
          '<html>' +
          '<a href="Q1: plan.html">plain</a>' +
          '<a href="Q1%3A%20plan.html">encoded</a>' +
          '<a href="Q1_ plan.html">existing</a>' +
          '<a href="https://example.com/a:b.html">ext</a>' +
          '<a href="#top">anchor</a>' +
          '</html>',
        ),
      },
      { name: 'Q1: plan.html', body: Buffer.from(planHtml) },
      { name: 'Q1_ plan.html', body: Buffer.from('<title>Underscore plan</title>') },
      { name: 'bad?*"|<>name.txt', body: Buffer.from('special chars ok') },
    ]);
    const tmp = mkdtempSync(path.join(os.tmpdir(), 'cd-import-win-chars-'));
    const zipPath = path.join(tmp, 'colon.zip');
    const projectDir = path.join(tmp, 'proj');
    writeFileSync(zipPath, zip);
    try {
      const result = await importClaudeDesignZip(zipPath, projectDir);
      expect(result.files.sort()).toEqual([
        'Q1_ plan-2.html',
        'Q1_ plan.html',
        'bad______name.txt',
        'index.html',
      ]);
      expect(readdirSync(projectDir).sort()).toEqual([
        'Q1_ plan-2.html',
        'Q1_ plan.html',
        'bad______name.txt',
        'index.html',
      ]);
      expect(readFileSync(path.join(projectDir, 'Q1_ plan.html'), 'utf8')).toBe('<title>Underscore plan</title>');
      expect(readFileSync(path.join(projectDir, 'Q1_ plan-2.html'), 'utf8')).toBe(planHtml);
      expect(readFileSync(path.join(projectDir, 'bad______name.txt'), 'utf8')).toBe('special chars ok');

      const indexHtml = readFileSync(path.join(projectDir, 'index.html'), 'utf8');
      expect(indexHtml).toContain('href="Q1_ plan-2.html"');
      expect(indexHtml).toContain('href="Q1_%20plan-2.html"');
      expect(indexHtml).toContain('href="Q1_ plan.html"');
      expect(indexHtml).toContain('href="https://example.com/a:b.html"');
      expect(indexHtml).toContain('href="#top"');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('reserves original filenames before allocating collision siblings (#10107)', async () => {
    const zip = buildZip([
      {
        name: 'index.html',
        body: Buffer.from(
          '<html><a href="docs/a.txt">a</a><a href="docs/a-2.txt">a-2</a></html>',
        ),
      },
      { name: 'docs/a.txt', body: Buffer.from('first a') },
      { name: 'docs/a.txt', body: Buffer.from('duplicate a') },
      { name: 'docs/a-2.txt', body: Buffer.from('real a-2') },
    ]);
    const tmp = mkdtempSync(path.join(os.tmpdir(), 'cd-import-reserve-'));
    const zipPath = path.join(tmp, 'reserve.zip');
    const projectDir = path.join(tmp, 'proj');
    writeFileSync(zipPath, zip);
    try {
      const result = await importClaudeDesignZip(zipPath, projectDir);
      expect(result.files.sort()).toEqual([
        'docs/a-2.txt',
        'docs/a-3.txt',
        'docs/a.txt',
        'index.html',
      ]);
      expect(readFileSync(path.join(projectDir, 'docs/a.txt'), 'utf8')).toBe('first a');
      expect(readFileSync(path.join(projectDir, 'docs/a-2.txt'), 'utf8')).toBe('real a-2');
      expect(readFileSync(path.join(projectDir, 'docs/a-3.txt'), 'utf8')).toBe('duplicate a');

      const indexHtml = readFileSync(path.join(projectDir, 'index.html'), 'utf8');
      expect(indexHtml).toContain('href="docs/a.txt"');
      expect(indexHtml).toContain('href="docs/a-2.txt"');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it.skipIf(process.platform !== 'win32')('encodes filename delimiters before appending suffixes and handles spaced/multiline HTML attributes (#10107)', async () => {
    const zip = buildZip([
      {
        name: 'index.html',
        body: Buffer.from(
          '<html>' +
          '<a href="Q1%3A%20plan%23draft.html?tab=1#sec">hash</a>' +
          '<a href = "Q1: plan.html">spaced</a>' +
          '<a href\n  =\n  "Q1: plan.html">multiline</a>' +
          '</html>',
        ),
      },
      { name: 'Q1: plan#draft.html', body: Buffer.from('<title>Draft</title>') },
      { name: 'Q1: plan.html', body: Buffer.from('<title>Plan</title>') },
    ]);
    const tmp = mkdtempSync(path.join(os.tmpdir(), 'cd-import-encode-ws-'));
    const zipPath = path.join(tmp, 'encode-ws.zip');
    const projectDir = path.join(tmp, 'proj');
    writeFileSync(zipPath, zip);
    try {
      const result = await importClaudeDesignZip(zipPath, projectDir);
      expect(result.files.sort()).toEqual([
        'Q1_ plan#draft.html',
        'Q1_ plan.html',
        'index.html',
      ]);
      const indexHtml = readFileSync(path.join(projectDir, 'index.html'), 'utf8');
      expect(indexHtml).toContain('href="Q1_%20plan%23draft.html?tab=1#sec"');
      expect(indexHtml).toContain('href = "Q1_ plan.html"');
      expect(indexHtml).toContain('href\n  =\n  "Q1_ plan.html"');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it.skipIf(process.platform !== 'win32')('preserves ZIP entry order for entryFile and files when entries are sanitized (#10107)', async () => {
    const zip = buildZip([
      { name: 'Q1: overview.html', body: Buffer.from('<title>Overview</title>') },
      { name: 'Notes.html', body: Buffer.from('<title>Notes</title>') },
    ]);
    const tmp = mkdtempSync(path.join(os.tmpdir(), 'cd-import-order-'));
    const zipPath = path.join(tmp, 'order.zip');
    const projectDir = path.join(tmp, 'proj');
    writeFileSync(zipPath, zip);
    try {
      const result = await importClaudeDesignZip(zipPath, projectDir);
      expect(result.entryFile).toBe('Q1_ overview.html');
      expect(result.files).toEqual(['Q1_ overview.html', 'Notes.html']);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it.skipIf(process.platform !== 'win32')('preserves non-UTF-8 bytes outside rewritten links and escapes apostrophes/brackets (#10107)', async () => {
    // Windows-1252 byte 0xE9 ('é') must not be corrupted into UTF-8 U+FFFD (EF BF BD).
    const win1252Html = Buffer.concat([
      Buffer.from('<html><p>caf', 'ascii'),
      Buffer.from([0xe9]),
      Buffer.from(
        '</p><a href=\'Q1%3A%20Bob%27s%20%281%29.html\'>plan</a>' +
        '<link rel="stylesheet" href="styles.css"></html>',
        'ascii',
      ),
    ]);
    const zip = buildZip([
      { name: 'index.html', body: win1252Html },
      {
        name: 'styles.css',
        body: Buffer.from('.bg { background: url(Q1%3A%20icon%20%281%29.svg); }'),
      },
      { name: "Q1: Bob's (1).html", body: Buffer.from('<title>Plan</title>') },
      { name: 'Q1: icon (1).svg', body: Buffer.from('<svg />') },
    ]);
    const tmp = mkdtempSync(path.join(os.tmpdir(), 'cd-import-latin1-'));
    const zipPath = path.join(tmp, 'latin1.zip');
    const projectDir = path.join(tmp, 'proj');
    writeFileSync(zipPath, zip);
    try {
      await importClaudeDesignZip(zipPath, projectDir);
      const writtenHtml = readFileSync(path.join(projectDir, 'index.html'));
      expect(writtenHtml.includes(Buffer.from([0xe9]))).toBe(true);
      expect(writtenHtml.includes(Buffer.from([0xef, 0xbf, 0xbd]))).toBe(false);
      expect(writtenHtml.toString('latin1')).toContain("href='Q1_%20Bob%27s%20%281%29.html'");

      const writtenCss = readFileSync(path.join(projectDir, 'styles.css'), 'utf8');
      expect(writtenCss).toContain('url(Q1_%20icon%20%281%29.svg)');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});

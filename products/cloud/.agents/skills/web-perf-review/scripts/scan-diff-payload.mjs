#!/usr/bin/env node
/**
 * scan-diff-payload.mjs
 * Universal, diff-first static frontend performance scanner and build artifact delta analyzer.
 * Zero external dependencies — uses only Node.js built-ins and git.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';

function parseArgs(argv) {
  const args = {
    repo: process.cwd(),
    base: null,
    head: 'WORKTREE',
    buildDir: null,
    baseBuildDir: null,
    entryHtml: 'index.html',
    allowHosts: [],
    json: null,
    quiet: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--repo') args.repo = path.resolve(argv[++i]);
    else if (a === '--base') args.base = argv[++i];
    else if (a === '--head') args.head = argv[++i];
    else if (a === '--build-dir') args.buildDir = path.resolve(argv[++i]);
    else if (a === '--base-build-dir') args.baseBuildDir = path.resolve(argv[++i]);
    else if (a === '--entry-html') args.entryHtml = argv[++i];
    else if (a === '--allow-host') args.allowHosts.push(argv[++i].toLowerCase());
    else if (a === '--json') args.json = path.resolve(argv[++i]);
    else if (a === '--quiet') args.quiet = true;
    else if (a === '--help' || a === '-h') {
      console.log(`Usage: node scan-diff-payload.mjs [options]
  --repo <dir>            Git repository path (default: cwd)
  --base <ref>            Base git ref (default: origin/main or HEAD~1)
  --head <ref|WORKTREE>   Head git ref or WORKTREE (default: WORKTREE)
  --build-dir <dir>       Production build output directory to inspect
  --base-build-dir <dir>  Optional baseline build output directory for delta
  --entry-html <relpath>  Entry HTML path inside build dir (default: index.html)
  --allow-host <host>     Repeatable first-party/CDN host excluded from external-media alerts
  --json <file>           Write structured JSON report to file
  --quiet                 Suppress human summary output`);
      process.exit(0);
    }
  }
  return args;
}

function git(repo, args, allowFail = false) {
  try {
    return execFileSync('git', ['-C', repo, ...args], {
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trimEnd();
  } catch (err) {
    if (allowFail) return null;
    throw err;
  }
}

function resolveDefaultBase(repo) {
  for (const candidate of ['origin/main', 'main', 'origin/master', 'master', 'HEAD~1']) {
    if (git(repo, ['rev-parse', '--verify', candidate], true)) {
      const mergeBase = git(repo, ['merge-base', candidate, 'HEAD'], true);
      if (mergeBase) {
        const headSha = git(repo, ['rev-parse', 'HEAD'], true);
        if (mergeBase !== headSha) return mergeBase;
        const dirty = git(repo, ['status', '--porcelain'], true);
        return dirty ? 'HEAD' : 'HEAD~1';
      }
      return candidate;
    }
  }
  return 'HEAD~1';
}

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.avif', '.gif', '.svg', '.ico', '.bmp']);
const VIDEO_EXTS = new Set(['.mp4', '.webm', '.mov', '.m4v', '.ogv']);
const FONT_EXTS = new Set(['.woff2', '.woff', '.ttf', '.otf', '.eot']);
const FRONTEND_CODE_EXTS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.astro', '.vue', '.svelte', '.html', '.css', '.scss', '.less']);

function isIgnoredForPerfSignals(filePath) {
  const norm = filePath.replace(/\\/g, '/');
  return (
    /(?:^|\/)(?:__tests__|tests?|fixtures?|mocks?|stories|scripts\/ci)\//.test(norm) ||
    /\.(?:test|spec|stories|d)\.[a-z]+$/i.test(norm) ||
    norm.startsWith('.agents/skills/') ||
    norm.startsWith('.github/') ||
    norm.endsWith('.md') ||
    norm.endsWith('.json') ||
    norm.endsWith('.lock')
  );
}

function getFileSizeAtRef(repo, ref, relPath) {
  if (ref === 'WORKTREE') {
    const abs = path.join(repo, relPath);
    if (!existsSync(abs)) return null;
    try {
      return statSync(abs).size;
    } catch {
      return null;
    }
  }
  const out = git(repo, ['cat-file', '-s', `${ref}:${relPath}`], true);
  return out !== null ? Number(out) : null;
}

function assertRefResolvable(repo, ref, flagName) {
  const sha = git(repo, ['rev-parse', '--verify', `${ref}^{commit}`], true)
    || git(repo, ['rev-parse', '--verify', ref], true);
  if (!sha) {
    throw new Error(`Invalid ${flagName} ref "${ref}": unable to resolve commit in ${repo}`);
  }
  return sha.slice(0, 10);
}

function collectDiffFiles(repo, base, head) {
  let raw = null;
  if (head === 'WORKTREE') {
    raw = git(repo, ['diff', '--name-status', '--no-renames', base], false);
  } else {
    // Prefer three-dot merge-base diff; fall back to two-dot only when commits share no merge-base
    raw = git(repo, ['diff', '--name-status', '--no-renames', `${base}...${head}`], true);
    if (raw === null) {
      raw = git(repo, ['diff', '--name-status', '--no-renames', base, head], false);
    }
  }
  const files = [];
  const seen = new Set();
  for (const line of (raw || '').split('\n')) {
    if (!line.trim()) continue;
    const [status, ...rest] = line.split('\t');
    const filePath = rest.join('\t');
    if (!filePath || seen.has(filePath)) continue;
    seen.add(filePath);
    files.push({ status: status[0], path: filePath });
  }
  if (head === 'WORKTREE') {
    const untracked = git(repo, ['ls-files', '--others', '--exclude-standard'], true) ?? '';
    for (const filePath of untracked.split('\n')) {
      if (!filePath.trim() || seen.has(filePath)) continue;
      seen.add(filePath);
      files.push({ status: 'A', path: filePath });
    }
  }
  return files;
}

function getUnifiedDiff(repo, base, head, targetFiles) {
  if (targetFiles.length === 0) return '';
  const args = head === 'WORKTREE'
    ? ['diff', '-U0', '--no-color', base, '--', ...targetFiles]
    : ['diff', '-U0', '--no-color', `${base}...${head}`, '--', ...targetFiles];
  let out = git(repo, args, true);
  if (out === null && head !== 'WORKTREE') {
    out = git(repo, ['diff', '-U0', '--no-color', base, head, '--', ...targetFiles], true) ?? '';
  }
  return out || '';
}

function parseAddedLinesByFile(diffText) {
  const byFile = new Map();
  let currentFile = null;
  let currentLine = 0;
  for (const line of diffText.split('\n')) {
    if (line.startsWith('+++ b/')) {
      currentFile = line.slice(6);
      if (!byFile.has(currentFile)) byFile.set(currentFile, []);
      continue;
    }
    const hunk = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunk) {
      currentLine = Number(hunk[1]);
      continue;
    }
    if (!currentFile) continue;
    if (line.startsWith('+') && !line.startsWith('+++')) {
      byFile.get(currentFile).push({ line: currentLine, text: line.slice(1) });
      currentLine++;
    }
  }
  return byFile;
}

function readFileAtRef(repo, ref, relPath) {
  if (ref === 'WORKTREE') {
    const abs = path.join(repo, relPath);
    if (!existsSync(abs)) return '';
    try {
      return readFileSync(abs, 'utf8');
    } catch {
      return '';
    }
  }
  return git(repo, ['show', `${ref}:${relPath}`], true) ?? '';
}

function findKeyframeLineRanges(cssText) {
  const ranges = [];
  const lines = cssText.split('\n');
  let inside = false;
  let depth = 0;
  let start = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!inside && /@keyframes\b/.test(line)) {
      inside = true;
      start = i + 1;
      depth = 0;
    }
    if (inside) {
      for (const ch of line) {
        if (ch === '{') depth++;
        else if (ch === '}') depth--;
      }
      if (depth <= 0 && line.includes('}')) {
        ranges.push([start, i + 1]);
        inside = false;
      }
    }
  }
  return ranges;
}

function lineInRanges(lineNo, ranges) {
  return ranges.some(([s, e]) => lineNo >= s && lineNo <= e);
}

function responsiveStem(relPath) {
  const ext = path.extname(relPath);
  const noExt = relPath.slice(0, -ext.length);
  const m = noExt.match(/^(.*)[-_](\d{3,4})w?$/);
  return m ? { stem: m[1], width: Number(m[2]) } : null;
}

// Generic public raw/social media hosts that are notoriously unoptimized or rate-limited for production UI hotlinking.
const GENERIC_HOTLINK_HOSTS = /(?:^|\.)(?:raw\.githubusercontent\.com|pbs\.twimg\.com|imgur\.com|i\.imgur\.com|giphy\.com)$/i;

function isAllowlistedHost(hostname, allowHosts) {
  const h = hostname.toLowerCase();
  if (h === 'localhost' || h === '127.0.0.1' || h === 'example.com') return true;
  return allowHosts.some((allowed) => h === allowed || h.endsWith(`.${allowed}`));
}

function scanDiffSignals(repo, base, head, files, allowHosts) {
  const dimensions = new Set();
  const mediaChanges = [];
  const codeSignals = [];
  const frontendSourceFiles = [];

  const rawMedia = [];
  const stemCounts = new Map();
  const deletedStems = new Set();
  const touchedMediaDirs = new Set();

  for (const f of files) {
    const ext = path.extname(f.path).toLowerCase();
    const norm = f.path.replace(/\\/g, '/');
    const isMedia = IMAGE_EXTS.has(ext) || VIDEO_EXTS.has(ext) || FONT_EXTS.has(ext);
    if (isMedia) {
      dimensions.add('media');
      const beforeBytes = f.status === 'A' ? 0 : (getFileSizeAtRef(repo, base, f.path) ?? 0);
      const afterBytes = f.status === 'D' ? 0 : (getFileSizeAtRef(repo, head, f.path) ?? 0);
      let kind = 'image';
      if (VIDEO_EXTS.has(ext)) kind = 'video';
      else if (FONT_EXTS.has(ext)) kind = 'font';
      rawMedia.push({ path: norm, status: f.status, kind, beforeBytes, afterBytes, deltaBytes: afterBytes - beforeBytes });
      if (f.status === 'D') {
        deletedStems.add(norm.slice(0, -ext.length));
        const delRs = responsiveStem(norm);
        if (delRs) deletedStems.add(delRs.stem);
      } else {
        touchedMediaDirs.add(path.posix.dirname(norm));
        const rs = responsiveStem(norm);
        if (rs) stemCounts.set(rs.stem, (stemCounts.get(rs.stem) || 0) + 1);
      }
      continue;
    }

    if (FRONTEND_CODE_EXTS.has(ext) && !isIgnoredForPerfSignals(norm) && f.status !== 'D') {
      frontendSourceFiles.push(norm);
      if (/\.(?:css|scss|less)$/.test(ext)) dimensions.add('motion');
      if (/(?:modal|dialog|popup|banner|hero|drawer|carousel|feed|gallery|popover|sheet)/i.test(norm)) {
        dimensions.add('lifecycle');
        dimensions.add('motion');
      }
      if (/(?:table|list|grid|search|filter|tabs|chart|dashboard|virtual|scroll)/i.test(norm)) {
        dimensions.add('interaction');
      }
      if (/(?:main|app|index|layout|router|entry|explore|page|home|head)/i.test(norm)) {
        dimensions.add('loading');
        dimensions.add('bundle');
      }
    }
  }

  // Also count untouched sibling media variants in the same directories at `head`
  // so adding e.g. hero-4096.png next to an existing hero-2048.png is recognized as a srcset variant.
  const touchedPaths = new Set(rawMedia.filter((m) => m.status !== 'D').map((m) => m.path));
  for (const dir of touchedMediaDirs) {
    let siblingFiles = [];
    if (head === 'WORKTREE') {
      const absDir = dir === '.' ? repo : path.join(repo, dir);
      if (existsSync(absDir)) {
        try {
          siblingFiles = readdirSync(absDir, { withFileTypes: true })
            .filter((e) => e.isFile())
            .map((e) => (dir === '.' ? e.name : `${dir}/${e.name}`));
        } catch {}
      }
    } else {
      const treeOut = git(repo, ['ls-tree', '--name-only', head, '--', dir === '.' ? '.' : `${dir}/`], true) ?? '';
      siblingFiles = treeOut.split('\n').filter(Boolean);
    }
    for (const sib of siblingFiles) {
      const normSib = sib.replace(/\\/g, '/');
      if (touchedPaths.has(normSib)) continue;
      if (!IMAGE_EXTS.has(path.extname(normSib).toLowerCase())) continue;
      const rs = responsiveStem(normSib);
      if (rs) stemCounts.set(rs.stem, (stemCounts.get(rs.stem) || 0) + 1);
    }
  }

  let netMediaBytes = 0;
  for (const m of rawMedia) {
    netMediaBytes += m.deltaBytes;
    const rs = responsiveStem(m.path);
    const isResponsiveVariant = Boolean(rs && ((stemCounts.get(rs.stem) || 0) >= 2 || deletedStems.has(rs.stem)));
    let severity = 'info';
    if (m.deltaBytes > 0) {
      // Static pre-screen candidate severities; confirm eager/above-fold/slot impact at runtime.
      if (m.kind === 'image' && m.afterBytes >= 500 * 1024) {
        severity = isResponsiveVariant ? 'P1-candidate' : 'P0-candidate';
      } else if (m.kind === 'image' && m.afterBytes >= 200 * 1024) {
        severity = isResponsiveVariant ? 'info' : 'P1-candidate';
      } else if (m.kind === 'video' && m.afterBytes >= 1024 * 1024) {
        severity = 'P0-candidate';
      } else if (m.kind === 'video' && m.afterBytes >= 500 * 1024) {
        severity = 'P1-candidate';
      } else if (m.kind === 'font' && m.afterBytes >= 150 * 1024) {
        severity = 'P1-candidate';
      }
    }
    mediaChanges.push({ ...m, isResponsiveVariant, severity });
  }

  const diffText = getUnifiedDiff(repo, base, head, frontendSourceFiles);
  const addedByFile = parseAddedLinesByFile(diffText);

  if (head === 'WORKTREE') {
    for (const f of files) {
      if (f.status === 'A' && frontendSourceFiles.includes(f.path.replace(/\\/g, '/')) && !addedByFile.has(f.path)) {
        const text = readFileAtRef(repo, 'WORKTREE', f.path);
        addedByFile.set(
          f.path,
          text.split('\n').map((t, idx) => ({ line: idx + 1, text: t })),
        );
      }
    }
  }

  for (const [file, addedLines] of addedByFile.entries()) {
    if (addedLines.length === 0) continue;
    const fullText = readFileAtRef(repo, head, file);
    const isStyle = /\.(?:css|scss|less)$/i.test(file);
    const keyframeRanges = isStyle ? findKeyframeLineRanges(fullText) : [];
    const fileHasRaf = /\brequestAnimationFrame\b/.test(fullText);
    const fileHasPauseGuard = /(?:visibilitychange|document\.hidden|IntersectionObserver|data-playing|prefers-reduced-motion|cancelAnimationFrame)/.test(fullText);
    const fileHasHighFreqEvent = /(?:pointermove|mousemove|scroll|requestAnimationFrame)/.test(fullText);
    const fileHasRectCache = /(?:rectRef|RectRef|heroRect|viewportRect|modalRect|cachedRect|invalidate\w*Rect)/i.test(fullText);
    const fileHasClearInterval = /\bclearInterval\s*\(/.test(fullText);
    const fileHasDisconnect = /\.disconnect\s*\(/.test(fullText);
    const fileHasRevokeObjectUrl = /\brevokeObjectURL\s*\(/.test(fullText);
    const fileHasPreventDefault = /\.preventDefault\s*\(/.test(fullText);

    let rafFlaggedInFile = false;
    let intervalFlaggedInFile = false;
    let observerFlaggedInFile = false;
    let objectUrlFlaggedInFile = false;
    let waterfallFlaggedInFile = false;
    const addedFetchLines = [];

    for (const { line, text } of addedLines) {
      const trimmed = text.trim();
      if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*')) continue;

      // 1. Stacked drop-shadow
      const dropShadowCount = (text.match(/drop-shadow\s*\(/g) || []).length;
      if (dropShadowCount >= 2) {
        dimensions.add('motion');
        codeSignals.push({
          severity: 'P0',
          rule: 'stacked-drop-shadow',
          dimension: 'motion',
          file,
          line,
          detail: `${dropShadowCount} stacked drop-shadow() filters in one rule`,
        });
      }

      // 2. feTurbulence / mix-blend-mode
      if (/<feTurbulence\b/i.test(text)) {
        dimensions.add('motion');
        codeSignals.push({
          severity: 'P0',
          rule: 'svg-fe-turbulence',
          dimension: 'motion',
          file,
          line,
          detail: 'SVG <feTurbulence> filter can cause expensive per-frame rasterization over animated layers',
        });
      }
      if (/mix-blend-mode\s*:\s*(?!normal\b)/i.test(text)) {
        dimensions.add('motion');
        codeSignals.push({
          severity: 'P1',
          rule: 'mix-blend-mode',
          dimension: 'motion',
          file,
          line,
          detail: 'mix-blend-mode forces compositor readback when layered over animated content',
        });
      }

      // 3. backdrop-filter
      if (/backdrop-filter\s*:\s*(?!none\b)/i.test(text)) {
        dimensions.add('motion');
        codeSignals.push({
          severity: 'P1',
          rule: 'backdrop-filter',
          dimension: 'motion',
          file,
          line,
          detail: 'backdrop-filter incurs GPU blur cost, especially over animated or scrolling layers',
        });
      }

      // 4. Non-compositor animation inside @keyframes
      if (isStyle && lineInRanges(line, keyframeRanges)) {
        const badProp = text.match(/\b(letter-spacing|padding(?:-(?:top|right|bottom|left))?|margin(?:-(?:top|right|bottom|left))?|width|height|min-height|top|left|box-shadow)\s*:|filter\s*:[^;]*blur\(/i);
        if (badProp) {
          dimensions.add('motion');
          codeSignals.push({
            severity: 'P1',
            rule: 'non-compositor-keyframe',
            dimension: 'motion',
            file,
            line,
            detail: `Animates layout/paint property (${badProp[0].trim()}) inside @keyframes instead of transform/opacity`,
          });
        }
      }

      // 5. External media URLs (P0 for known raw/social hotlink hosts; P1 for other external media URLs)
      const urlMatches = text.match(/https?:\/\/[^\s"'`)>]+/g) || [];
      for (const u of urlMatches) {
        let host = '';
        try { host = new URL(u).hostname; } catch { continue; }
        if (isAllowlistedHost(host, allowHosts)) continue;
        const isGenericHotlink = GENERIC_HOTLINK_HOSTS.test(host);
        const isMediaUrl = /\.(?:png|jpe?g|gif|mp4|webm|mov|webp)(?:\?|$)/i.test(u) || isGenericHotlink;
        if (isMediaUrl) {
          dimensions.add('media');
          dimensions.add('loading');
          codeSignals.push({
            severity: isGenericHotlink ? 'P0' : 'P1',
            rule: isGenericHotlink ? 'third-party-media-hotlink' : 'external-media-url',
            dimension: 'media',
            file,
            line,
            detail: isGenericHotlink
              ? `Unoptimized public hotlink host (${u.slice(0, 90)}) — replace with owned CDN or sized WebP/AVIF derivative`
              : `External media URL (${u.slice(0, 90)}) — verify sizing, poster fallback, and lazy/on-demand loading`,
          });
        }
      }

      // 6. font-display: block
      if (/font-display\s*:\s*block\b/i.test(text)) {
        dimensions.add('cls');
        dimensions.add('loading');
        codeSignals.push({
          severity: 'P1',
          rule: 'font-display-block',
          dimension: 'loading',
          file,
          line,
          detail: 'font-display: block delays text paint; prefer swap/optional with fallback metrics',
        });
      }

      // 7. Mutating inherited CSS variable inside a rAF file
      if (fileHasRaf && /\.style\.setProperty\(\s*['"]--/.test(text)) {
        dimensions.add('motion');
        codeSignals.push({
          severity: 'P1',
          rule: 'css-var-mutation-with-raf',
          dimension: 'motion',
          file,
          line,
          detail: 'Mutating inherited CSS custom property in a rAF file can trigger subtree style recalculation every frame',
        });
      }

      // 8. getBoundingClientRect in high-frequency handler file (skip when file already caches rect)
      if (fileHasHighFreqEvent && !fileHasRectCache && /\.getBoundingClientRect\s*\(/.test(text)) {
        dimensions.add('motion');
        dimensions.add('interaction');
        codeSignals.push({
          severity: 'P1',
          rule: 'layout-read-near-event',
          dimension: 'motion',
          file,
          line,
          detail: 'getBoundingClientRect() in a pointer/scroll/rAF file without apparent rect caching',
        });
      }

      // 9. requestAnimationFrame added without visible pause/visibility lifecycle guard
      if (!rafFlaggedInFile && /\brequestAnimationFrame\s*\(/.test(text)) {
        dimensions.add('motion');
        dimensions.add('lifecycle');
        if (!fileHasPauseGuard) {
          rafFlaggedInFile = true;
          codeSignals.push({
            severity: 'P1',
            rule: 'raf-without-pause-guard',
            dimension: 'lifecycle',
            file,
            line,
            detail: 'requestAnimationFrame added without visibilitychange/IntersectionObserver/cancelAnimationFrame guard in file',
          });
        }
      }

      // 10. <video preload="auto">
      if (/<video\b/i.test(text)) {
        dimensions.add('media');
        dimensions.add('lifecycle');
        if (/preload=["']auto["']/i.test(text)) {
          codeSignals.push({
            severity: 'P1',
            rule: 'video-preload-auto',
            dimension: 'media',
            file,
            line,
            detail: '<video preload="auto"> downloads video eagerly; prefer poster + preload="none"/"metadata"',
          });
        }
      }

      // 11. Explicit eager image loading
      if (/loading=["']eager["']/i.test(text)) {
        dimensions.add('media');
        dimensions.add('loading');
      }

      // 12. Uncleaned timers, DOM observers, or ObjectURLs (common SPA memory/CPU leaks)
      if (!intervalFlaggedInFile && /\bsetInterval\s*\(/.test(text) && !fileHasClearInterval) {
        intervalFlaggedInFile = true;
        dimensions.add('lifecycle');
        codeSignals.push({
          severity: 'P1',
          rule: 'uncleaned-interval',
          dimension: 'lifecycle',
          file,
          line,
          detail: 'setInterval() added with no clearInterval() in the file — verify unmount/hide cleanup',
        });
      }
      if (!observerFlaggedInFile && /\bnew\s+(?:ResizeObserver|MutationObserver|IntersectionObserver)\s*\(/.test(text) && !fileHasDisconnect) {
        observerFlaggedInFile = true;
        dimensions.add('lifecycle');
        codeSignals.push({
          severity: 'P1',
          rule: 'uncleaned-observer',
          dimension: 'lifecycle',
          file,
          line,
          detail: 'DOM Observer created with no .disconnect() in the file — verify unmount cleanup',
        });
      }
      if (!objectUrlFlaggedInFile && /\bURL\.createObjectURL\s*\(/.test(text) && !fileHasRevokeObjectUrl) {
        objectUrlFlaggedInFile = true;
        dimensions.add('lifecycle');
        codeSignals.push({
          severity: 'P1',
          rule: 'unrevoked-object-url',
          dimension: 'lifecycle',
          file,
          line,
          detail: 'URL.createObjectURL() added with no revokeObjectURL() in the file — verify blob memory cleanup',
        });
      }

      // 13. Non-passive scroll/touch listener (when file does not call preventDefault)
      if (/\.addEventListener\(\s*['"](?:scroll|wheel|touchstart|touchmove)['"]/.test(text) && !/passive\s*:/.test(text) && !fileHasPreventDefault) {
        dimensions.add('interaction');
        codeSignals.push({
          severity: 'P1',
          rule: 'non-passive-scroll-listener',
          dimension: 'interaction',
          file,
          line,
          detail: 'Scroll/touch listener added without { passive: true } (and no preventDefault() detected)',
        });
      }

      // 14. Potential sequential fetch waterfall (3+ consecutive `await fetch(` within 20 lines)
      if (/\bawait\s+fetch\s*\(/.test(text)) {
        dimensions.add('loading');
        addedFetchLines.push(line);
        const recent = addedFetchLines.filter((l) => line - l <= 20);
        if (!waterfallFlaggedInFile && recent.length >= 3) {
          waterfallFlaggedInFile = true;
          codeSignals.push({
            severity: 'P1',
            rule: 'serial-fetch-waterfall',
            dimension: 'loading',
            file,
            line: recent[0],
            detail: `${recent.length} sequential await fetch() calls within 20 lines — parallelize independent requests with Promise.all()`,
          });
        }
      }
    }
  }

  const severityRank = { P0: 0, P1: 1, P2: 2, info: 3 };
  const groupedMap = new Map();
  for (const s of codeSignals) {
    const key = `${s.file}::${s.rule}`;
    const prev = groupedMap.get(key) ?? { ...s, count: 0, lines: [] };
    prev.count++;
    prev.lines.push(s.line);
    if (severityRank[s.severity] < severityRank[prev.severity]) prev.severity = s.severity;
    groupedMap.set(key, prev);
  }
  const groupedSignals = [...groupedMap.values()].sort(
    (a, b) => severityRank[a.severity] - severityRank[b.severity] || b.count - a.count,
  );

  return {
    applicableDimensions: [...dimensions].sort(),
    frontendFileCount: frontendSourceFiles.length,
    netMediaBytes,
    mediaChanges,
    codeSignals,
    groupedSignals,
  };
}

function normalizeChunkKey(relPath) {
  return relPath
    .replace(/([._-])[A-Za-z0-9_-]{7,12}(\.(?:js|mjs|css|woff2?|png|webp|avif|svg|jpg|jpeg))$/i, '$1[hash]$2')
    .replace(/([._-])[a-f0-9]{8,32}(\.(?:js|mjs|css|woff2?|png|webp|avif|svg|jpg|jpeg))$/i, '$1[hash]$2');
}

function classifyBuildFile(relPath) {
  const ext = path.extname(relPath).toLowerCase();
  if (ext === '.map') return 'sourcemap';
  if (ext === '.js' || ext === '.mjs' || ext === '.cjs') return 'js';
  if (ext === '.css') return 'css';
  if (ext === '.html' || ext === '.htm') return 'html';
  if (IMAGE_EXTS.has(ext)) return 'image';
  if (VIDEO_EXTS.has(ext)) return 'video';
  if (FONT_EXTS.has(ext)) return 'font';
  return 'other';
}

function walkFiles(dir, prefix = '') {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(abs, rel));
    else if (entry.isFile()) out.push({ rel, abs });
  }
  return out;
}

function parseEntryHtmlAssets(htmlText, entryHtmlRel) {
  const refs = [];
  const seen = new Set();
  const baseDir = path.posix.dirname(entryHtmlRel);
  const addRef = (href, kind) => {
    if (!href || /^https?:\/\/|^data:|^\/\//i.test(href)) return;
    const clean = href.split(/[?#]/)[0];
    const resolved = clean.startsWith('/')
      ? clean.slice(1)
      : path.posix.normalize(baseDir === '.' ? clean : path.posix.join(baseDir, clean));
    if (!seen.has(resolved)) {
      seen.add(resolved);
      refs.push({ rel: resolved, kind });
    }
  };
  for (const m of htmlText.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi)) {
    addRef(m[1], 'script');
  }
  for (const m of htmlText.matchAll(/<link\b[^>]*>/gi)) {
    const tag = m[0];
    const rel = tag.match(/\brel=["']([^"']+)["']/i)?.[1]?.toLowerCase() ?? '';
    const href = tag.match(/\bhref=["']([^"']+)["']/i)?.[1] ?? '';
    if (rel === 'modulepreload') addRef(href, 'modulepreload');
    else if (rel === 'stylesheet') addRef(href, 'stylesheet');
    else if (rel === 'preload') addRef(href, 'preload');
  }
  return refs;
}

function analyzeBuildDir(buildDir, entryHtmlRel) {
  if (!buildDir || !existsSync(buildDir)) return null;
  const files = walkFiles(buildDir);
  const totals = {
    fileCount: 0,
    sourcemapCount: 0,
    byKind: {
      js: { count: 0, rawBytes: 0, gzipBytes: 0 },
      css: { count: 0, rawBytes: 0, gzipBytes: 0 },
      image: { count: 0, rawBytes: 0, gzipBytes: 0 },
      video: { count: 0, rawBytes: 0, gzipBytes: 0 },
      font: { count: 0, rawBytes: 0, gzipBytes: 0 },
      html: { count: 0, rawBytes: 0, gzipBytes: 0 },
      other: { count: 0, rawBytes: 0, gzipBytes: 0 },
    },
  };

  const fileIndex = new Map();
  const logicalChunks = new Map();

  for (const { rel, abs } of files) {
    const kind = classifyBuildFile(rel);
    if (kind === 'sourcemap') {
      totals.sourcemapCount++;
      continue;
    }
    const buf = readFileSync(abs);
    const rawBytes = buf.length;
    const compressible = kind === 'js' || kind === 'css' || kind === 'html' || rel.endsWith('.svg') || rel.endsWith('.json');
    const gzipBytes = compressible ? gzipSync(buf, { level: 6 }).length : rawBytes;

    totals.fileCount++;
    totals.byKind[kind].count++;
    totals.byKind[kind].rawBytes += rawBytes;
    totals.byKind[kind].gzipBytes += gzipBytes;

    const info = { rel, kind, rawBytes, gzipBytes };
    fileIndex.set(rel, info);

    if (kind === 'js' || kind === 'css') {
      const logical = normalizeChunkKey(rel);
      const prev = logicalChunks.get(logical) ?? { logical, kind, rawBytes: 0, gzipBytes: 0, files: [] };
      prev.rawBytes += rawBytes;
      prev.gzipBytes += gzipBytes;
      prev.files.push(rel);
      logicalChunks.set(logical, prev);
    }
  }

  let entryGraph = null;
  const entryAbs = path.join(buildDir, entryHtmlRel);
  if (existsSync(entryAbs)) {
    const htmlText = readFileSync(entryAbs, 'utf8');
    const refs = parseEntryHtmlAssets(htmlText, entryHtmlRel);
    const entryItems = [];
    let rawBytes = 0;
    let gzipBytes = 0;
    let jsGzipBytes = 0;
    let cssGzipBytes = 0;
    for (const ref of refs) {
      const hit = fileIndex.get(ref.rel);
      if (!hit) continue;
      rawBytes += hit.rawBytes;
      gzipBytes += hit.gzipBytes;
      if (hit.kind === 'js') jsGzipBytes += hit.gzipBytes;
      if (hit.kind === 'css') cssGzipBytes += hit.gzipBytes;
      entryItems.push({ ...hit, refKind: ref.kind, logical: normalizeChunkKey(hit.rel) });
    }
    entryGraph = {
      entryHtml: entryHtmlRel,
      assetCount: entryItems.length,
      rawBytes,
      gzipBytes,
      jsGzipBytes,
      cssGzipBytes,
      items: entryItems.sort((a, b) => b.gzipBytes - a.gzipBytes),
    };
  }

  const largestAssets = [...fileIndex.values()]
    .filter((f) => f.kind === 'image' || f.kind === 'video' || f.kind === 'font' || f.kind === 'js')
    .sort((a, b) => b.rawBytes - a.rawBytes)
    .slice(0, 10);

  return { buildDir, totals, entryGraph, logicalChunks: Object.fromEntries(logicalChunks), largestAssets };
}

function compareBuilds(baseBuild, headBuild) {
  if (!baseBuild || !headBuild) return null;
  const chunkDeltas = [];
  const allKeys = new Set([...Object.keys(baseBuild.logicalChunks), ...Object.keys(headBuild.logicalChunks)]);
  for (const key of allKeys) {
    const b = baseBuild.logicalChunks[key];
    const h = headBuild.logicalChunks[key];
    const beforeGzip = b?.gzipBytes ?? 0;
    const afterGzip = h?.gzipBytes ?? 0;
    const deltaGzip = afterGzip - beforeGzip;
    if (Math.abs(deltaGzip) >= 1024) {
      chunkDeltas.push({
        logical: key,
        kind: h?.kind ?? b?.kind,
        beforeRaw: b?.rawBytes ?? 0,
        afterRaw: h?.rawBytes ?? 0,
        beforeGzip,
        afterGzip,
        deltaGzip,
      });
    }
  }
  chunkDeltas.sort((a, b) => Math.abs(b.deltaGzip) - Math.abs(a.deltaGzip));

  const entryDelta = baseBuild.entryGraph && headBuild.entryGraph
    ? {
        beforeRawBytes: baseBuild.entryGraph.rawBytes,
        afterRawBytes: headBuild.entryGraph.rawBytes,
        deltaRawBytes: headBuild.entryGraph.rawBytes - baseBuild.entryGraph.rawBytes,
        beforeGzipBytes: baseBuild.entryGraph.gzipBytes,
        afterGzipBytes: headBuild.entryGraph.gzipBytes,
        deltaGzipBytes: headBuild.entryGraph.gzipBytes - baseBuild.entryGraph.gzipBytes,
        beforeJsGzipBytes: baseBuild.entryGraph.jsGzipBytes,
        afterJsGzipBytes: headBuild.entryGraph.jsGzipBytes,
        deltaJsGzipBytes: headBuild.entryGraph.jsGzipBytes - baseBuild.entryGraph.jsGzipBytes,
        beforeCssGzipBytes: baseBuild.entryGraph.cssGzipBytes,
        afterCssGzipBytes: headBuild.entryGraph.cssGzipBytes,
        deltaCssGzipBytes: headBuild.entryGraph.cssGzipBytes - baseBuild.entryGraph.cssGzipBytes,
        beforeAssetCount: baseBuild.entryGraph.assetCount,
        afterAssetCount: headBuild.entryGraph.assetCount,
      }
    : null;

  const byKindDelta = {};
  for (const kind of Object.keys(headBuild.totals.byKind)) {
    const bk = baseBuild.totals.byKind[kind];
    const hk = headBuild.totals.byKind[kind];
    byKindDelta[kind] = {
      beforeCount: bk.count,
      afterCount: hk.count,
      beforeRawBytes: bk.rawBytes,
      afterRawBytes: hk.rawBytes,
      deltaRawBytes: hk.rawBytes - bk.rawBytes,
      beforeGzipBytes: bk.gzipBytes,
      afterGzipBytes: hk.gzipBytes,
      deltaGzipBytes: hk.gzipBytes - bk.gzipBytes,
    };
  }

  return {
    fileCountDelta: headBuild.totals.fileCount - baseBuild.totals.fileCount,
    beforeFileCount: baseBuild.totals.fileCount,
    afterFileCount: headBuild.totals.fileCount,
    entryDelta,
    byKindDelta,
    topChunkDeltas: chunkDeltas.slice(0, 15),
  };
}

function fmtKB(bytes) {
  if (Math.abs(bytes) >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function fmtSignedKB(bytes) {
  return `${bytes >= 0 ? '+' : ''}${fmtKB(bytes)}`;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const base = args.base || resolveDefaultBase(args.repo);
  const baseSha = assertRefResolvable(args.repo, base, '--base');
  const headSha = args.head === 'WORKTREE'
    ? `${assertRefResolvable(args.repo, 'HEAD', 'HEAD')}+worktree`
    : assertRefResolvable(args.repo, args.head, '--head');

  const files = collectDiffFiles(args.repo, base, args.head);
  const diffScan = scanDiffSignals(args.repo, base, args.head, files, args.allowHosts);
  const headBuild = analyzeBuildDir(args.buildDir, args.entryHtml);
  const baseBuild = analyzeBuildDir(args.baseBuildDir, args.entryHtml);
  const buildComparison = compareBuilds(baseBuild, headBuild);

  const report = {
    schemaVersion: 4,
    timestamp: new Date().toISOString(),
    repo: args.repo,
    base,
    baseSha,
    head: args.head,
    headSha,
    changedFileCount: files.length,
    ...diffScan,
    headBuild: headBuild ? { totals: headBuild.totals, entryGraph: headBuild.entryGraph, largestAssets: headBuild.largestAssets } : null,
    buildComparison,
  };

  if (args.json) {
    writeFileSync(args.json, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  }

  if (!args.quiet) {
    console.log(`=== Web Perf Static Diff Scan (${baseSha} -> ${headSha}) ===`);
    console.log(`Changed files: ${files.length} (frontend source: ${diffScan.frontendFileCount}, media/fonts: ${diffScan.mediaChanges.length})`);
    const dimSummary = diffScan.applicableDimensions.length
      ? diffScan.applicableDimensions.join(', ')
      : (diffScan.frontendFileCount === 0 && diffScan.mediaChanges.length === 0
        ? 'none (skip heavy perf audit)'
        : 'general frontend change (no high-risk static patterns matched; review changed frontend files)');
    console.log(`Applicable dimensions: ${dimSummary}`);

    if (diffScan.mediaChanges.length > 0) {
      console.log(`\nMedia / Font changes (net ${fmtSignedKB(diffScan.netMediaBytes)}; *-candidate = static pre-screen, verify eager/slot usage at runtime):`);
      for (const m of diffScan.mediaChanges.sort((a, b) => Math.abs(b.deltaBytes) - Math.abs(a.deltaBytes)).slice(0, 15)) {
        const tag = m.isResponsiveVariant ? ' [srcset]' : '';
        console.log(`  [${m.severity}] ${m.path}${tag}: ${fmtKB(m.beforeBytes)} -> ${fmtKB(m.afterBytes)} (${fmtSignedKB(m.deltaBytes)})`);
      }
    }

    if (diffScan.groupedSignals.length > 0) {
      console.log(`\nDiff code signals (${diffScan.codeSignals.length} hits across ${diffScan.groupedSignals.length} rules):`);
      for (const g of diffScan.groupedSignals.slice(0, 20)) {
        const loc = g.count === 1
          ? `${g.file}:${g.lines[0]}`
          : `${g.file} (x${g.count}, L${g.lines.slice(0, 3).join(', L')}${g.lines.length > 3 ? ', ...' : ''})`;
        console.log(`  [${g.severity}] ${loc} (${g.rule}): ${g.detail}`);
      }
      if (diffScan.groupedSignals.length > 20) {
        console.log(`  ... and ${diffScan.groupedSignals.length - 20} more grouped rules (see --json output)`);
      }
    } else if (diffScan.applicableDimensions.length > 0 || diffScan.frontendFileCount > 0) {
      console.log('\nDiff code signals: 0 high-risk static patterns found.');
    }

    if (headBuild?.entryGraph) {
      const eg = headBuild.entryGraph;
      console.log(`\nBuild entry graph (${eg.entryHtml}): ${eg.assetCount} assets, ${fmtKB(eg.rawBytes)} raw / ${fmtKB(eg.gzipBytes)} gzip (JS ${fmtKB(eg.jsGzipBytes)}, CSS ${fmtKB(eg.cssGzipBytes)})`);
    }

    if (buildComparison) {
      console.log('\nBuild comparison (base -> head):');
      console.log(`  Total files: ${buildComparison.beforeFileCount} -> ${buildComparison.afterFileCount} (${buildComparison.fileCountDelta >= 0 ? '+' : ''}${buildComparison.fileCountDelta})`);
      if (buildComparison.entryDelta) {
        const ed = buildComparison.entryDelta;
        console.log(`  Entry graph gzip: ${fmtKB(ed.beforeGzipBytes)} -> ${fmtKB(ed.afterGzipBytes)} (${fmtSignedKB(ed.deltaGzipBytes)}) | JS ${fmtSignedKB(ed.deltaJsGzipBytes)}, CSS ${fmtSignedKB(ed.deltaCssGzipBytes)}`);
      }
      if (buildComparison.topChunkDeltas.length > 0) {
        console.log('  Top chunk deltas (gzip):');
        for (const c of buildComparison.topChunkDeltas.slice(0, 8)) {
          console.log(`    ${c.logical}: ${fmtKB(c.beforeGzip)} -> ${fmtKB(c.afterGzip)} (${fmtSignedKB(c.deltaGzip)})`);
        }
      }
    }
  }
}

main();

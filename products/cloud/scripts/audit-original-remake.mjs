#!/usr/bin/env node
/**
 * Clean-Room Original Remake Compliance Self-Audit & Provenance Verifier (v2 — 8 Pillars).
 * Uses Node built-ins + repo-vendored Acorn tokenizer (zero external hard dependencies;
 * optionally uses local `sharp` for perceptual image dHash when installed).
 *
 * Scans a target game directory (or .zip archive) against 8 verification pillars:
 *   1. Third-party compiled engine & SDK residue detection (Cocos, Unity, Laya, Egret, sharded .part0, etc.)
 *   2. SHA-256 byte-duplicate comparison against templates/games/ and optional --source-dir / --source-zip
 *   3. Commercial font licensing & unauthorized external CDN/SDK URL detection
 *   4. Protected / high-risk IP & reference template title scan
 *   5. provenance.json 100% file coverage, schema, and optional digest verification
 *   6. JS AST / Token structural similarity check (catches renamed-variable code clones via vendored Acorn)
 *   7. Perceptual image dHash similarity check (catches resized/recompressed/re-encoded template sprites)
 *   8. Mini-game store & platform review readiness (<= 4 MiB main package, no eval/new Function, no stub/dead UI)
 *
 * Emits machine-readable JSON and a human-readable COMMERCIAL_AUDIT.md checklist
 * (with explicit non-legal-guarantee disclaimer).
 */

import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { lstat, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import { tokenizer as acornTokenizer } from '../shared/vendor/acorn.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_REPO_ROOT = path.resolve(__dirname, '..');

const NON_PUBLISHABLE_TOP_DIRS = new Set([
  'design',
  'trailer',
  'publish',
  'assets-raw',
  'node_modules',
  '.git',
  'wechat-minigame',
]);

const NON_PUBLISHABLE_FILES = new Set([
  'game.json',
  'template.json',
  'kit.json',
  'provenance.json',
  'COMMERCIAL_AUDIT.md',
  'serve.mjs',
  'package.json',
  'package-lock.json',
  '.DS_Store',
  'Thumbs.db',
]);

const TEXT_EXTENSIONS = new Set([
  '.html', '.htm', '.css', '.js', '.mjs', '.cjs', '.json', '.svg',
  '.txt', '.md', '.csv', '.xml', '.yaml', '.yml', '.glsl', '.vert', '.frag',
]);

const CODE_AND_MARKUP_EXTENSIONS = new Set([
  '.html', '.htm', '.css', '.js', '.mjs', '.cjs', '.json', '.svg',
]);

const JS_EXTENSIONS = new Set(['.js', '.mjs', '.cjs']);
const RASTER_IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.avif', '.gif']);
const FONT_EXTENSIONS = new Set(['.ttf', '.otf', '.woff', '.woff2', '.eot', '.ttc']);

const AST_SHINGLE_K = 16;
const AST_MIN_TOKENS = 60;
const AST_MIN_MATCHED_SHINGLES = 18;
const AST_CONTAINMENT_THRESHOLD = 0.20;
const AST_MAX_TEMPLATE_REF_BYTES = 350 * 1024;
const AST_MAX_EXPLICIT_REF_BYTES = 2.5 * 1024 * 1024;
const AST_MAX_TOKENS_PER_FILE = 25000;
const MINIFIED_BUNDLE_MIN_BYTES = 60 * 1024;
const MINIFIED_BUNDLE_AVG_LINE_CHARS = 350;

const DHASH_MAX_HAMMING = 6; // <= 6/64 bits (~>=90.6% structural visual similarity)
const DHASH_MIN_IMAGE_BYTES = 1200;
const DHASH_MIN_LUMA_STDDEV = 5.0; // Ignore near-solid single-color textures/placeholders

const WECHAT_MAIN_PACKAGE_MAX_BYTES = 4 * 1024 * 1024; // 4 MiB
const MAX_ZIP_ENTRIES = 5000;
const MAX_ZIP_ENTRY_BYTES = 32 * 1024 * 1024; // 32 MiB per archive entry
const MAX_ZIP_TOTAL_BYTES = 128 * 1024 * 1024; // 128 MiB cumulative extracted cap
const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;

const ALLOWED_ORIGINS = new Set([
  'original-authored',
  'original-procedural',
  'original-generated-ai',
  'open-source-licensed',
  'cc0-public-domain',
  'system-safe',
]);

const APPROVED_FONT_LICENSE_RE = /\b(?:SIL\s*OFL|OFL-?1\.1|Apache-?2\.0|MIT|CC0(?:-1\.0)?|BSD-[23]-Clause|GPL.*font\s+exception|Commercial-Licensed-Explicit|OS-provided|system-safe)\b/i;

const XML_NAMESPACE_PREFIXES = [
  'http://www.w3.org/',
  'https://www.w3.org/',
  'http://ns.adobe.com/',
  'http://purl.org/',
];

const BUILTIN_HIGH_RISK_IP_TERMS = [
  // Survivor / horde-action commercial titles & source templates
  '末日特工队',
  '弹壳特攻队',
  'Doomsday Survivor',
  'doomsday-survivor',
  'Survivor.io',
  '吸血鬼幸存者',
  'Vampire Survivors',
  '向僵尸开炮',
  // Viral mini-game titles
  '羊了个羊',
  '抓大鹅',
  '植物大战僵尸',
  'Plants vs. Zombies',
  'Plants vs Zombies',
  '保卫萝卜',
  '开心消消乐',
  '合成大西瓜',
  '猛鬼宿舍',
  '咸鱼之王',
  '寻道大千',
  '弓箭传说',
  'Archero',
  '背包乱斗',
  'Backpack Battles',
  '俄罗斯方块',
  'Tetris',
  '割绳子',
  'Cut the Rope',
  '祖玛',
  'Zuma',
  '愤怒的小鸟',
  'Angry Birds',
  '水果忍者',
  'Fruit Ninja',
  '地铁跑酷',
  'Subway Surfers',
  '神庙逃亡',
  'Temple Run',
  'Flappy Bird',
  // Major protected franchises / studios
  '超级马里奥',
  '马力欧',
  'Super Mario',
  '宝可梦',
  '皮卡丘',
  'Pokemon',
  'Pikachu',
  '龙猫',
  'Totoro',
  'Baymax',
  '迪士尼',
  'Disney',
  '任天堂',
  'Nintendo',
  'PopCap',
  'Habby',
];

const DISCLAIMER_ZH =
  '本报告由 OpenGame 原创商业重制自动化体检脚本（`scripts/audit-original-remake.mjs`）生成，仅作为原创代码重构、资产溯源整理、软著材料准备与微信小游戏/商店提审前的技术自查辅助清单，**不构成法律意见、版权鉴定或商用合规兜底承诺**。最终知识产权归属、商业授权核验、软著/版号/备案申报及平台审核合规责任均由发行主体自行承担。';

const DISCLAIMER_EN =
  'This report is generated by OpenGame\'s automated Clean-Room Original Remake self-audit CLI (`scripts/audit-original-remake.mjs`) strictly as a technical provenance and pre-submission checklist aid. It does NOT constitute legal advice, copyright clearance, or a commercial compliance warranty. Final IP clearance, licensing verification, registration, and store compliance remain the publisher\'s responsibility.';

function normalizeRelPath(rel) {
  return String(rel ?? '').replace(/\\/g, '/').replace(/^\.\/+/, '');
}

function sha256Buffer(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

export function isPublishablePath(relPath) {
  const norm = normalizeRelPath(relPath);
  if (!norm) return false;
  const segments = norm.split('/');
  if (segments.some(seg => seg.startsWith('.') && seg !== '.well-known')) return false;
  if (NON_PUBLISHABLE_TOP_DIRS.has(segments[0])) return false;
  if (segments[0] === 'assets' && segments[1] === 'playtests') return false;
  if (segments.length === 1 && NON_PUBLISHABLE_FILES.has(segments[0])) return false;
  return true;
}

function isTextFile(relPath) {
  return TEXT_EXTENSIONS.has(path.posix.extname(relPath).toLowerCase());
}

function isCodeOrMarkupFile(relPath) {
  return CODE_AND_MARKUP_EXTENSIONS.has(path.posix.extname(relPath).toLowerCase());
}

function isJsFile(relPath) {
  return JS_EXTENSIONS.has(path.posix.extname(relPath).toLowerCase());
}

function isRasterImageFile(relPath) {
  return RASTER_IMAGE_EXTENSIONS.has(path.posix.extname(relPath).toLowerCase());
}

function isLikelyVendorLibrary(relPath) {
  const lower = relPath.toLowerCase();
  return lower.startsWith('vendor/')
    || lower.includes('/vendor/')
    || /(?:^|\/)(?:three(?:\.module)?(?:\.min)?|gsap(?:\.min)?|phaser(?:\.min)?|pixi(?:\.min)?|babylon(?:\.min)?|system\.bundle|polyfills\.bundle)\.js$/.test(lower);
}

/**
 * Pure Node zero-dependency ZIP reader (Store + Deflate).
 * Returns Map<relativePath, Buffer>.
 */
export function readZipArchive(buffer) {
  const files = new Map();
  const minOffset = Math.max(0, buffer.length - 65557);
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= minOffset; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('Invalid ZIP archive: End of Central Directory signature not found');
  }
  const cdEntries = buffer.readUInt16LE(eocdOffset + 10);
  if (cdEntries > MAX_ZIP_ENTRIES) {
    throw new Error(`Invalid ZIP archive: entry count (${cdEntries}) exceeds limit (${MAX_ZIP_ENTRIES})`);
  }
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);

  let cursor = cdOffset;
  let totalExtractedBytes = 0;
  for (let idx = 0; idx < cdEntries; idx++) {
    if (cursor + 46 > buffer.length || buffer.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error('Invalid ZIP archive: corrupt Central Directory entry');
    }
    const method = buffer.readUInt16LE(cursor + 10);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const nameLen = buffer.readUInt16LE(cursor + 28);
    const extraLen = buffer.readUInt16LE(cursor + 30);
    const commentLen = buffer.readUInt16LE(cursor + 32);
    const localHeaderOffset = buffer.readUInt32LE(cursor + 42);
    const rawName = buffer.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8');
    cursor += 46 + nameLen + extraLen + commentLen;

    if (rawName.endsWith('/') || rawName.endsWith('\\')) continue;
    if (rawName.includes('\0')) {
      throw new Error('Invalid ZIP archive: entry name contains NUL byte');
    }
    const cleanName = normalizeRelPath(rawName);
    if (
      !cleanName
      || cleanName.startsWith('/')
      || /^[a-zA-Z]:/.test(cleanName)
      || cleanName.split('/').includes('..')
    ) {
      throw new Error(`Invalid ZIP archive: unsafe traversal path "${rawName}"`);
    }

    if (uncompressedSize > MAX_ZIP_ENTRY_BYTES) {
      throw new Error(`Invalid ZIP archive: entry "${cleanName}" exceeds ${MAX_ZIP_ENTRY_BYTES} byte limit`);
    }
    if (localHeaderOffset + 30 > buffer.length || buffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error(`Invalid ZIP archive: corrupt local header for ${cleanName}`);
    }
    const localNameLen = buffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    if (dataStart + compressedSize > buffer.length) {
      throw new Error(`Invalid ZIP archive: truncated payload for ${cleanName}`);
    }
    const compressed = buffer.subarray(dataStart, dataStart + compressedSize);
    let data;
    if (method === 0) {
      if (compressed.length > MAX_ZIP_ENTRY_BYTES) {
        throw new Error(`Invalid ZIP archive: entry "${cleanName}" exceeds ${MAX_ZIP_ENTRY_BYTES} byte limit`);
      }
      data = Buffer.from(compressed);
    } else if (method === 8) {
      try {
        data = inflateRawSync(compressed, { maxOutputLength: MAX_ZIP_ENTRY_BYTES });
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        throw new Error(`Invalid ZIP archive: decompression failed or exceeded size limit for "${cleanName}" (${msg})`);
      }
    } else {
      throw new Error(`Unsupported ZIP compression method ${method} for ${cleanName}`);
    }
    totalExtractedBytes += data.length;
    if (totalExtractedBytes > MAX_ZIP_TOTAL_BYTES) {
      throw new Error(`Invalid ZIP archive: cumulative extracted size exceeds ${MAX_ZIP_TOTAL_BYTES} byte limit`);
    }
    files.set(cleanName, data);
  }
  return files;
}

/**
 * Recursively load all files from a directory into Map<relativePath, Buffer>.
 */
async function readDirectoryFiles(rootDir) {
  const files = new Map();
  async function walk(relPrefix) {
    const absDir = relPrefix ? path.join(rootDir, relPrefix) : rootDir;
    const entries = (await readdir(absDir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.name === '.git' || entry.name === 'node_modules') continue;
      const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      const abs = path.join(rootDir, rel);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        await walk(rel);
      } else if (entry.isFile()) {
        files.set(normalizeRelPath(rel), await readFile(abs));
      }
    }
  }
  await walk('');
  return files;
}

async function loadTargetFiles(targetPath) {
  const info = await lstat(targetPath);
  if (info.isDirectory()) {
    return { kind: 'directory', files: await readDirectoryFiles(targetPath) };
  }
  if (info.isFile() && targetPath.toLowerCase().endsWith('.zip')) {
    const raw = await readFile(targetPath);
    return { kind: 'zip', files: readZipArchive(raw) };
  }
  throw new Error(`Target must be a directory or .zip archive: ${targetPath}`);
}

/**
 * Tokenize JS into normalized structural tokens (variable/function/literal names stripped)
 * and build a set of 16-gram hashes to catch renamed-variable code clones.
 */
function extractNormalizedJsShingles(sourceText, k = AST_SHINGLE_K) {
  const cleanSource = sourceText.replace(/^#![^\n]*\n/, '');

  function collectTokens(sourceType) {
    const tokens = [];
    let errored = false;
    try {
      const iter = acornTokenizer(cleanSource, { ecmaVersion: 'latest', sourceType });
      for (const tok of iter) {
        if (tokens.length >= AST_MAX_TOKENS_PER_FILE) break;
        const lbl = tok.type?.label;
        if (!lbl || lbl === 'eof') continue;
        tokens.push(lbl);
      }
    } catch {
      errored = true;
    }
    return { tokens, errored };
  }

  let best = collectTokens('module');
  if (best.errored) {
    const scriptPass = collectTokens('script');
    if (scriptPass.tokens.length > best.tokens.length || (!scriptPass.errored && best.errored)) {
      best = scriptPass;
    }
  }

  const labels = best.tokens;
  const shingles = new Set();
  if (labels.length < k) return { tokenCount: labels.length, shingles };
  for (let i = 0; i <= labels.length - k; i++) {
    const key = labels.slice(i, i + k).join(' ');
    shingles.add(createHash('sha1').update(key).digest('hex').slice(0, 16));
  }
  return { tokenCount: labels.length, shingles };
}

/**
 * Reassemble sharded JS bundles (`app.part0.js`, `app.part1.js` -> virtual `app.js`)
 * so AST similarity indexes complete sharded template bundles cleanly.
 */
function collectReassembledShardedJs(filesMap) {
  const groups = new Map();
  for (const [rel, buf] of filesMap) {
    const m = /^(.+?)\.part(\d+)\.(js|mjs|cjs)$/i.exec(rel);
    if (!m) continue;
    const stem = `${m[1]}.${m[3]}`;
    const idx = Number.parseInt(m[2], 10);
    let list = groups.get(stem);
    if (!list) {
      list = [];
      groups.set(stem, list);
    }
    list.push({ idx, buf });
  }
  const combined = [];
  for (const [stem, parts] of groups) {
    if (parts.length < 2) continue;
    parts.sort((a, b) => a.idx - b.idx);
    combined.push({ relPath: `${stem} [reassembled]`, buf: Buffer.concat(parts.map(p => p.buf)) });
  }
  return combined;
}

/**
 * Optional local `sharp` loader for 64-bit horizontal dHash perceptual image fingerprinting.
 */
let sharpLoaderPromise = null;
async function loadOptionalSharp() {
  if (!sharpLoaderPromise) {
    sharpLoaderPromise = import('sharp').then(m => m.default ?? m).catch(() => null);
  }
  return sharpLoaderPromise;
}

async function computeImageDHash(sharpFn, buffer) {
  if (!sharpFn || !buffer || buffer.length < DHASH_MIN_IMAGE_BYTES) return null;
  try {
    const { data, info } = await sharpFn(buffer)
      .grayscale()
      .resize(9, 8, { fit: 'fill' })
      .raw()
      .toBuffer({ resolveWithObject: true });
    if (!data || info.width !== 9 || info.height !== 8) return null;

    // Filter out near-solid / flat-color placeholders to avoid false visual matches
    let mean = 0;
    for (let i = 0; i < data.length; i++) mean += data[i];
    mean /= data.length;
    let variance = 0;
    for (let i = 0; i < data.length; i++) {
      const diff = data[i] - mean;
      variance += diff * diff;
    }
    if (Math.sqrt(variance / data.length) < DHASH_MIN_LUMA_STDDEV) return null;

    let hash = 0n;
    let bit = 0n;
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const left = data[y * 9 + x];
        const right = data[y * 9 + x + 1];
        if (left < right) hash |= (1n << bit);
        bit++;
      }
    }
    return hash;
  } catch {
    return null;
  }
}

function hammingDistance64(a, b) {
  let x = a ^ b;
  let count = 0;
  while (x > 0n) {
    x &= x - 1n;
    count++;
  }
  return count;
}

/**
 * Strip JS single-line and block comments cleanly using Acorn's onComment spans
 * so static security/stub checks don't false-positive on comments.
 */
function stripJsComments(sourceText) {
  const commentRanges = [];
  const cleanSource = sourceText.replace(/^#![^\n]*\n/, '');
  try {
    const iter = acornTokenizer(cleanSource, {
      ecmaVersion: 'latest',
      sourceType: 'module',
      onComment: (_block, _text, start, end) => commentRanges.push([start, end]),
    });
    for (const _tok of iter) { /* exhaust tokens to collect comments */ }
  } catch {
    return cleanSource.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');
  }
  if (!commentRanges.length) return cleanSource;
  let out = '';
  let last = 0;
  for (const [start, end] of commentRanges) {
    out += cleanSource.slice(last, start) + ' ';
    last = end;
  }
  out += cleanSource.slice(last);
  return out;
}

const templatesRootIndexCache = new Map();

export function clearTemplatesIndexCache() {
  templatesRootIndexCache.clear();
}

async function computeTemplatesRootSignature(absTemplatesRoot) {
  const entries = (await readdir(absTemplatesRoot, { withFileTypes: true }))
    .filter(e => e.isDirectory() && !e.name.startsWith('.'))
    .sort((a, b) => a.name.localeCompare(b.name));
  const parts = [];
  for (const entry of entries) {
    const st = await lstat(path.join(absTemplatesRoot, entry.name)).catch(() => null);
    parts.push(`${entry.name}:${st ? Math.round(st.mtimeMs) : 0}`);
  }
  return parts.join('|');
}

async function getCachedTemplatesRootIndex(templatesRoot, sharpFn) {
  const absRoot = path.resolve(templatesRoot);
  const tplStat = await lstat(absRoot).catch(() => null);
  if (!tplStat?.isDirectory()) return null;
  const signature = await computeTemplatesRootSignature(absRoot);
  const cacheKey = `${absRoot}|sharp=${Boolean(sharpFn)}`;
  const existing = templatesRootIndexCache.get(cacheKey);
  if (existing && existing.signature === signature) {
    return existing.promise;
  }

  const promise = (async () => {
    const hashEntries = [];
    const astDocs = [];
    const imageEntries = [];
    let indexedFiles = 0;

    const entries = (await readdir(absRoot, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      const tplDir = path.join(absRoot, entry.name);
      const tplFiles = await readDirectoryFiles(tplDir);
      const sourceLabel = `templates/games/${entry.name}`;
      let imgCount = 0;
      for (const [rel, buf] of tplFiles) {
        if (buf.length >= 32 && rel !== 'game.json') {
          hashEntries.push({ digest: sha256Buffer(buf), sourceLabel, relPath: rel });
          if (isJsFile(rel) && !isLikelyVendorLibrary(rel) && buf.length >= 180 && buf.length <= AST_MAX_TEMPLATE_REF_BYTES) {
            const { tokenCount, shingles } = extractNormalizedJsShingles(buf.toString('utf8'));
            if (tokenCount >= AST_MIN_TOKENS && shingles.size >= AST_MIN_MATCHED_SHINGLES) {
              astDocs.push({ sourceLabel, label: `${sourceLabel}/${rel}`, tokenCount, shingles });
            }
          }
          indexedFiles++;
        }
        if (sharpFn && imgCount < 4 && isRasterImageFile(rel) && buf.length >= DHASH_MIN_IMAGE_BYTES) {
          const dhash = await computeImageDHash(sharpFn, buf);
          if (dhash !== null) {
            imageEntries.push({ sourceLabel, label: `${sourceLabel}/${rel}`, dhash });
            imgCount++;
          }
        }
      }
    }
    return { absRoot, hashEntries, astDocs, imageEntries, indexedFiles };
  })();

  if (templatesRootIndexCache.size >= 8) {
    const oldest = templatesRootIndexCache.keys().next().value;
    if (oldest) templatesRootIndexCache.delete(oldest);
  }
  templatesRootIndexCache.set(cacheKey, { signature, promise });
  promise.catch(() => {
    if (templatesRootIndexCache.get(cacheKey)?.promise === promise) {
      templatesRootIndexCache.delete(cacheKey);
    }
  });
  return promise;
}

/**
 * Build reference indexes for:
 *   - SHA-256 exact file matching
 *   - AST normalized JS token-shingle matching
 *   - Perceptual image dHash matching
 *   - Dynamic source template title/id blocklist
 */
async function buildReferenceIndex({ targetAbsPath, templatesRoot, sourceDir, sourceZip, sharpFn }) {
  const hashIndex = new Map();
  const astRefShingleIndex = new Map(); // shingle -> Set<refDocId>
  const astRefDocs = []; // { id, label }
  const imageRefEntries = []; // { label, dhash }
  const dynamicBlockedTerms = new Set();
  const referenceSources = [];

  function recordHash(digest, sourceLabel, relPath) {
    let list = hashIndex.get(digest);
    if (!list) {
      list = [];
      hashIndex.set(digest, list);
    }
    if (list.length < 5) list.push({ sourceLabel, relPath });
  }

  function recordAstShingles(label, tokenCount, shingles) {
    const docId = astRefDocs.length;
    astRefDocs.push({ id: docId, label, tokenCount });
    for (const sh of shingles) {
      let set = astRefShingleIndex.get(sh);
      if (!set) {
        set = new Set();
        astRefShingleIndex.set(sh, set);
      }
      if (set.size < 8) set.add(docId);
    }
  }

  function recordAstDoc(sourceLabel, relPath, buf, maxBytes = AST_MAX_TEMPLATE_REF_BYTES) {
    if (!isJsFile(relPath) || isLikelyVendorLibrary(relPath)) return;
    if (buf.length < 180 || buf.length > maxBytes) return;
    const { tokenCount, shingles } = extractNormalizedJsShingles(buf.toString('utf8'));
    if (tokenCount < AST_MIN_TOKENS || shingles.size < AST_MIN_MATCHED_SHINGLES) return;
    recordAstShingles(`${sourceLabel}/${relPath}`, tokenCount, shingles);
  }

  async function recordImagesFromMap(sourceLabel, filesMap, maxImages = 120) {
    if (!sharpFn) return;
    let counted = 0;
    for (const [rel, buf] of filesMap) {
      if (counted >= maxImages) break;
      if (!isRasterImageFile(rel) || buf.length < DHASH_MIN_IMAGE_BYTES) continue;
      const dhash = await computeImageDHash(sharpFn, buf);
      if (dhash !== null) {
        imageRefEntries.push({ label: `${sourceLabel}/${rel}`, dhash });
        counted++;
      }
    }
  }

  function extractSourceTerms(filesMap, fallbackLabel) {
    const gameJsonBuf = filesMap.get('game.json');
    if (gameJsonBuf) {
      try {
        const meta = JSON.parse(gameJsonBuf.toString('utf8'));
        for (const candidate of [meta.id, meta.title, meta.i18n?.['zh-CN']?.title]) {
          if (typeof candidate === 'string' && candidate.trim().length >= 3) {
            dynamicBlockedTerms.add(candidate.trim());
          }
        }
      } catch {}
    }
    const indexHtmlBuf = filesMap.get('index.html');
    if (indexHtmlBuf) {
      const html = indexHtmlBuf.toString('utf8');
      const titleMatch = /<title>([^<]{2,80})<\/title>/i.exec(html);
      if (titleMatch) {
        const t = titleMatch[1].trim();
        if (t && !/^(?:game|index|document|app|demo|canvas|untitled)$/i.test(t)) {
          dynamicBlockedTerms.add(t);
        }
      }
    }
    if (fallbackLabel && fallbackLabel.length >= 4 && !/^(?:source|template|game|demo)$/i.test(fallbackLabel)) {
      dynamicBlockedTerms.add(fallbackLabel);
    }
  }

  // 1. Repository templates/games/* (process-level cached with in-flight coalescing)
  if (templatesRoot) {
    const cachedTpl = await getCachedTemplatesRootIndex(templatesRoot, sharpFn);
    if (cachedTpl) {
      const resolvedTarget = path.resolve(targetAbsPath);
      const selfLabel = path.dirname(resolvedTarget) === cachedTpl.absRoot
        ? `templates/games/${path.basename(resolvedTarget)}`
        : null;
      let indexedFiles = 0;
      for (const item of cachedTpl.hashEntries) {
        if (selfLabel && item.sourceLabel === selfLabel) continue;
        recordHash(item.digest, item.sourceLabel, item.relPath);
        indexedFiles++;
      }
      for (const doc of cachedTpl.astDocs) {
        if (selfLabel && doc.sourceLabel === selfLabel) continue;
        recordAstShingles(doc.label, doc.tokenCount, doc.shingles);
      }
      for (const img of cachedTpl.imageEntries) {
        if (selfLabel && img.sourceLabel === selfLabel) continue;
        imageRefEntries.push({ label: img.label, dhash: img.dhash });
      }
      referenceSources.push({ label: templatesRoot, kind: 'templates-root', indexedFiles });
    }
  }

  // 2. Explicit --source-dir
  if (sourceDir) {
    const absSource = path.resolve(sourceDir);
    const srcFiles = await readDirectoryFiles(absSource);
    const label = `source-dir:${path.basename(absSource)}`;
    let indexedFiles = 0;
    for (const [rel, buf] of srcFiles) {
      if (buf.length < 32) continue;
      recordHash(sha256Buffer(buf), label, rel);
      recordAstDoc(label, rel, buf, AST_MAX_EXPLICIT_REF_BYTES);
      indexedFiles++;
    }
    for (const joined of collectReassembledShardedJs(srcFiles)) {
      recordAstDoc(label, joined.relPath, joined.buf, AST_MAX_EXPLICIT_REF_BYTES);
    }
    await recordImagesFromMap(label, srcFiles, 250);
    extractSourceTerms(srcFiles, path.basename(absSource));
    referenceSources.push({ label: absSource, kind: 'source-dir', indexedFiles });
  }

  // 3. Explicit --source-zip
  if (sourceZip) {
    const absZip = path.resolve(sourceZip);
    const rawZip = await readFile(absZip);
    const zipFiles = readZipArchive(rawZip);
    const label = `source-zip:${path.basename(absZip)}`;
    let indexedFiles = 0;
    for (const [rel, buf] of zipFiles) {
      if (buf.length < 32) continue;
      recordHash(sha256Buffer(buf), label, rel);
      recordAstDoc(label, rel, buf, AST_MAX_EXPLICIT_REF_BYTES);
      indexedFiles++;
    }
    for (const joined of collectReassembledShardedJs(zipFiles)) {
      recordAstDoc(label, joined.relPath, joined.buf, AST_MAX_EXPLICIT_REF_BYTES);
    }
    await recordImagesFromMap(label, zipFiles, 250);
    extractSourceTerms(zipFiles, path.basename(absZip, path.extname(absZip)));
    referenceSources.push({ label: absZip, kind: 'source-zip', indexedFiles });
  }

  return {
    hashIndex,
    astRefShingleIndex,
    astRefDocs,
    imageRefEntries,
    dynamicBlockedTerms: [...dynamicBlockedTerms],
    referenceSources,
  };
}

/**
 * Check 1: Third-party compiled engine & SDK residue detection.
 */
function runEngineResidueCheck(allFiles) {
  const findings = [];
  const groupedHits = new Map();

  function addGroupHit(ruleId, label, filePath, remediation) {
    let entry = groupedHits.get(ruleId);
    if (!entry) {
      entry = { ruleId, label, remediation, files: [] };
      groupedHits.set(ruleId, entry);
    }
    entry.files.push(filePath);
  }

  for (const [rel, buf] of allFiles) {
    if (!isPublishablePath(rel)) continue;
    const lower = rel.toLowerCase();

    if (lower.startsWith('cocos-js/')) {
      addGroupHit(
        'cocos-runtime-dir',
        'Cocos Creator compiled runtime directory (`cocos-js/`)',
        rel,
        'Remove compiled Cocos runtime completely and rebuild clean modular JS/Canvas code from scratch.',
      );
      continue;
    }
    if (/^assets\/[^/]+\/(?:import|native)\//.test(lower)) {
      addGroupHit(
        'cocos-uuid-asset-bundles',
        'Cocos Creator UUID asset bundle structure (`assets/*/import` or `assets/*/native`)',
        rel,
        'Do not reuse compiled Cocos asset bundles; author fresh original art/audio assets.',
      );
    }
    if (lower === 'src/settings.json' || lower === 'src/system.bundle.js' || lower === 'src/import-map.json' || lower === 'src/polyfills.bundle.js' || lower === 'src/chunks/bundle.js') {
      addGroupHit(
        'cocos-src-scaffolding',
        'Cocos Creator compiled loader/settings scaffolding (`src/settings.json`, `system.bundle.js`, etc.)',
        rel,
        'Remove compiled Cocos boot scripts and settings; author a clean native entry point.',
      );
    }
    if (lower === 'application.js') {
      const text = buf.toString('utf8');
      if (/cc\.|cocos|system\.import|src\/settings\.json/i.test(text)) {
        addGroupHit(
          'cocos-application-bootstrap',
          'Cocos Creator `application.js` engine bootstrap',
          rel,
          'Remove compiled Cocos `application.js` bootstrap.',
        );
      }
    }
    if (/\.part\d+(?:\.[a-z0-9]+)?$/i.test(lower)) {
      addGroupHit(
        'sharded-binary-chunks',
        'Engine-sharded binary/font/script fragments (`*.part0`, `*.part1`, etc.)',
        rel,
        'Remove sharded template blobs and replace with clean original assets or system-safe fonts.',
      );
    }
    if (/(?:^|\/)(?:tyqsdkbundle|kssdk|ttsdk|bytedancesdk|adsdk|minigamesdk)(?:\/|$)/i.test(lower)) {
      addGroupHit(
        'third-party-sdk-bundle',
        'Bundled third-party distribution/ad SDK folder (`tyqSDKBundle` or similar)',
        rel,
        'Strip all leftover third-party ad/platform SDK bundles before commercial release.',
      );
    }
    if (/(?:^|\/)(?:spine(?:\.wasm|\.asm|-[a-f0-9]+)?\.(?:wasm|js|bin)|meshopt_decoder\.wasm)/i.test(lower)) {
      addGroupHit(
        'compiled-third-party-wasm',
        'Compiled third-party engine/Spine/meshopt runtime binaries',
        rel,
        'Remove compiled template WASM/Spine runtimes; author clean original animation code.',
      );
    }
    if (/(?:^|\/)build\/[^/]+\.(?:framework\.js|loader\.js|data|wasm)(?:\.br|\.gz)?$/i.test(lower)) {
      addGroupHit(
        'unity-webgl-build',
        'Unity WebGL compiled output (`Build/*.framework.js`, `*.loader.js`, `*.data`)',
        rel,
        'Detach from compiled Unity WebGL template and rewrite clean original HTML5 source.',
      );
    }
    if (/(?:^|\/)(?:laya\.core|laya\.webgl|egret\.min|egret\.web\.min|c2runtime|c3runtime)\.js$/i.test(lower)) {
      addGroupHit(
        'other-compiled-engine',
        'Third-party compiled engine runtime (`Laya` / `Egret` / `Construct`)',
        rel,
        'Remove compiled template engine runtime and rewrite clean original code.',
      );
    }
    if (isJsFile(lower) && !isLikelyVendorLibrary(lower) && buf.length >= MINIFIED_BUNDLE_MIN_BYTES) {
      const text = buf.toString('utf8');
      const lineCount = (text.match(/\n/g)?.length ?? 0) + 1;
      const avgLineLen = text.length / lineCount;
      if (avgLineLen >= MINIFIED_BUNDLE_AVG_LINE_CHARS) {
        addGroupHit(
          'minified-non-vendor-bundle',
          'Large minified/opaque non-vendor JS bundle (not clean human-authored source code)',
          rel,
          'Do not ship pre-compiled minified template bundles; author readable modular ES source files suitable for audit and software-copyright filing.',
        );
      }
    }

    if (lower === 'index.html') {
      const text = buf.toString('utf8');
      if (/Cocos3dGameContainer|Cocos2dGameContainer|_virtual_cc-|createUnityInstance/i.test(text)) {
        addGroupHit(
          'html-engine-container',
          'HTML entry references compiled engine container/chunk loader (`Cocos3dGameContainer` / `_virtual_cc-` / `createUnityInstance`)',
          rel,
          'Write a fresh minimal `index.html` targeting your own canvas/UI.',
        );
      }
    }
    if (lower === 'src/settings.json') {
      const text = buf.toString('utf8');
      if (/"CocosEngine"\s*:|"projectBundles"\s*:/i.test(text)) {
        addGroupHit(
          'cocos-settings-signature',
          '`src/settings.json` declares `"CocosEngine"` / `"projectBundles"`',
          rel,
          'Remove `src/settings.json` and all Cocos project bundle metadata.',
        );
      }
    }
  }

  for (const entry of groupedHits.values()) {
    findings.push({
      checkId: 'engine-compile-residue',
      severity: 'fail',
      rule: entry.ruleId,
      file: entry.files[0],
      matchedCount: entry.files.length,
      samples: entry.files.slice(0, 6),
      detail: `${entry.label} (${entry.files.length} file${entry.files.length === 1 ? '' : 's'})`,
      remediation: entry.remediation,
    });
  }

  const totalFlaggedFiles = new Set([...groupedHits.values()].flatMap(g => g.files)).size;
  return {
    id: 'engine-compile-residue',
    title: 'Third-Party Engine Compile Residue',
    titleZh: '第三方引擎编译残余检测',
    passed: findings.length === 0,
    metrics: { flaggedRuleGroups: findings.length, flaggedFiles: totalFlaggedFiles },
    findings,
  };
}

/**
 * Check 2: SHA-256 byte-duplicate detection against templates/games and optional reference source.
 */
function runSha256DedupCheck(allFiles, referenceIndex) {
  const findings = [];
  let hashedFiles = 0;

  for (const [rel, buf] of allFiles) {
    if (!isPublishablePath(rel)) continue;
    if (buf.length < 32) continue;
    hashedFiles++;
    const digest = sha256Buffer(buf);
    const matches = referenceIndex.hashIndex.get(digest);
    if (matches && matches.length > 0) {
      // Allow legitimate open-source vendored runtimes (e.g. vendor/three.module.min.js) when they only match
      // another vendored library, while still catching non-vendor template code copied into vendor/.
      if (isLikelyVendorLibrary(rel) && matches.every(m => isLikelyVendorLibrary(m.relPath))) {
        continue;
      }
      const first = matches[0];
      findings.push({
        checkId: 'sha256-dedup',
        severity: 'fail',
        rule: 'sha256-exact-duplicate',
        file: rel,
        sha256: digest,
        matchedSource: `${first.sourceLabel}/${first.relPath}`,
        detail: `Exact SHA-256 duplicate of ${first.sourceLabel}/${first.relPath} (${digest.slice(0, 12)}…)`,
        remediation: 'Delete the copied template file and author an original replacement from scratch.',
      });
    }
  }

  return {
    id: 'sha256-dedup',
    title: 'SHA-256 Template File Deduplication',
    titleZh: 'SHA-256 模板文件查重',
    passed: findings.length === 0,
    metrics: {
      hashedPublishableFiles: hashedFiles,
      duplicateFiles: findings.length,
      referenceSources: referenceIndex.referenceSources.length,
    },
    findings,
  };
}

/**
 * Check 3: Font commercial licensing & unauthorized external CDN / SDK URL scan.
 */
function runFontsAndExternalsCheck(allFiles, provenance) {
  const findings = [];
  const fontFiles = [];
  const externalHits = [];

  const provFileMap = new Map();
  if (provenance && Array.isArray(provenance.files)) {
    for (const item of provenance.files) {
      if (item && typeof item.path === 'string') provFileMap.set(normalizeRelPath(item.path), item);
    }
  }
  const LICENSE_FILE_BASENAME_RE = /^(?:LICENSE|OFL|NOTICE)(?:\.[a-z0-9]+)?$/i;
  const hasLicenseNoticeForFont = (fontRel) => {
    const fontDir = path.posix.dirname(fontRel);
    return [...allFiles.keys()].some(p => {
      if (!LICENSE_FILE_BASENAME_RE.test(path.posix.basename(p))) return false;
      const top = p.split('/')[0];
      if (top === '.git' || top === 'node_modules' || top === 'publish') return false;
      const dir = path.posix.dirname(p);
      return dir === '.' || dir === fontDir || fontRel.startsWith(`${dir}/`) || isPublishablePath(p);
    });
  };

  for (const [rel, buf] of allFiles) {
    if (!isPublishablePath(rel)) continue;
    const lower = rel.toLowerCase();
    const ext = path.posix.extname(lower);

    if (/\.(?:ttf|otf|woff2?|eot|ttc)\.part\d+$/i.test(lower)) {
      fontFiles.push(rel);
      findings.push({
        checkId: 'fonts-and-externals',
        severity: 'fail',
        rule: 'sharded-unlicensed-font',
        file: rel,
        detail: `Sharded font binary detected (${rel}) without verifiable commercial license.`,
        remediation: 'Remove sharded template fonts; use OS system font stacks or an explicitly licensed SIL OFL/Apache font.',
      });
      continue;
    }

    if (FONT_EXTENSIONS.has(ext)) {
      fontFiles.push(rel);
      const provEntry = provFileMap.get(rel);
      const licenseStr = String(provEntry?.license ?? '');
      const hasApprovedLicense = APPROVED_FONT_LICENSE_RE.test(licenseStr);
      if (!provEntry || !hasApprovedLicense) {
        findings.push({
          checkId: 'fonts-and-externals',
          severity: 'fail',
          rule: 'unlicensed-font-binary',
          file: rel,
          detail: `Bundled font file (${rel}) lacks an explicit commercial-safe open-source license declaration in provenance.json.`,
          remediation: 'Switch to OS system-safe font stacks, or declare a verified SIL OFL 1.1 / Apache 2.0 / MIT license in provenance.json and include its LICENSE file.',
        });
      } else if (!hasLicenseNoticeForFont(rel)) {
        findings.push({
          checkId: 'fonts-and-externals',
          severity: 'fail',
          rule: 'missing-font-license-notice',
          file: rel,
          detail: `Bundled font file (${rel}) declares "${licenseStr}" but no LICENSE / OFL notice file is included in the project.`,
          remediation: 'Bundle the upstream font LICENSE / OFL.txt file in the project directory.',
        });
      }
    }

    if (isCodeOrMarkupFile(rel)) {
      if (isLikelyVendorLibrary(rel)) continue;
      const rawText = buf.toString('utf8');
      const text = isJsFile(rel)
        ? stripJsComments(rawText)
        : rawText.replace(/<!--[\s\S]*?-->/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ');
      const urlMatches = text.match(/https?:\/\/[A-Za-z0-9._~:/?#[\]@!$&'()*+,;=%-]+/g) ?? [];
      const seenUrls = new Set();
      for (const rawUrl of urlMatches) {
        const url = rawUrl.replace(/[),.;'"]+$/, '');
        if (XML_NAMESPACE_PREFIXES.some(prefix => url.startsWith(prefix))) continue;
        if (/^https?:\/\/(?:localhost|127\.0\.0\.1)(?::(?:\d+|\$[^/]*))?(?:\/|$)/i.test(url)) continue;
        if (seenUrls.has(url)) continue;
        seenUrls.add(url);
        externalHits.push({ file: rel, url });
      }

      if (/@font-face\s*\{[^}]*https?:\/\//is.test(text)) {
        findings.push({
          checkId: 'fonts-and-externals',
          severity: 'fail',
          rule: 'external-web-font',
          file: rel,
          detail: `@font-face rule loads an external remote font URL in ${rel}.`,
          remediation: 'Remove external @font-face URLs and rely on system-safe font stacks or locally bundled OFL fonts.',
        });
      }
    }
  }

  for (const hit of externalHits) {
    const isKnownRiskCdnOrSdk = /(?:googleapis|gstatic|jsdelivr|unpkg|cloudflare|googlesyndication|doubleclick|pangolin|bytetos|umeng|growingio|cnzz|baidu|qq\.com|weixin|git\.io|github\.com)/i.test(hit.url);
    findings.push({
      checkId: 'fonts-and-externals',
      severity: 'fail',
      rule: isKnownRiskCdnOrSdk ? 'unauthorized-external-cdn-or-sdk' : 'external-runtime-url',
      file: hit.file,
      url: hit.url,
      detail: `External URL detected in publishable file ${hit.file}: ${hit.url}`,
      remediation: 'Keep the commercial remake 100% self-contained with zero third-party CDNs, external fonts, or ad SDK links.',
    });
  }

  return {
    id: 'fonts-and-externals',
    title: 'Font Licensing & External CDN/SDK Hygiene',
    titleZh: '字体商用授权与外链/SDK 检查',
    passed: findings.length === 0,
    metrics: {
      bundledFontFiles: fontFiles.length,
      externalUrlFindings: externalHits.length,
    },
    findings,
  };
}

/**
 * Check 4: High-risk protected IP & reference template name scan.
 */
function runProtectedIpScan(allFiles, dynamicBlockedTerms = []) {
  const findings = [];
  const termSet = new Set([...BUILTIN_HIGH_RISK_IP_TERMS, ...dynamicBlockedTerms]);
  const terms = [...termSet].filter(Boolean);

  const compiledTerms = terms.map(term => {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const isAsciiWord = /^[A-Za-z0-9 ._-]+$/.test(term);
    const regex = isAsciiWord
      ? new RegExp(`(?<![A-Za-z0-9])${escaped}(?![A-Za-z0-9])`, 'i')
      : new RegExp(escaped, 'i');
    return { term, regex };
  });

  let scannedFiles = 0;
  for (const [rel, buf] of allFiles) {
    if (!isPublishablePath(rel)) continue;
    for (const { term, regex } of compiledTerms) {
      if (regex.test(rel)) {
        findings.push({
          checkId: 'protected-ip-scan',
          severity: 'fail',
          rule: 'protected-ip-in-path',
          file: rel,
          matchedTerm: term,
          detail: `File path "${rel}" contains protected/source IP term "${term}".`,
          remediation: 'Rename all files, directories, and identifiers to 100% original naming.',
        });
      }
    }
    if (!isTextFile(rel)) continue;
    scannedFiles++;
    const text = buf.toString('utf8');
    const hitTermsInFile = new Set();
    for (const { term, regex } of compiledTerms) {
      if (hitTermsInFile.has(term.toLowerCase())) continue;
      if (regex.test(text)) {
        hitTermsInFile.add(term.toLowerCase());
        findings.push({
          checkId: 'protected-ip-scan',
          severity: 'fail',
          rule: 'protected-ip-in-content',
          file: rel,
          matchedTerm: term,
          detail: `Publishable file "${rel}" mentions protected/source IP term "${term}".`,
          remediation: 'Remove all references to protected commercial IPs or source template titles/IDs.',
        });
      }
    }
  }

  return {
    id: 'protected-ip-scan',
    title: 'Protected IP & Source Title Scan',
    titleZh: '高危 IP 与原模板受保护名称扫描',
    passed: findings.length === 0,
    metrics: {
      scannedTextFiles: scannedFiles,
      checkedTerms: compiledTerms.length,
      ipHits: findings.length,
    },
    findings,
  };
}

/**
 * Check 5: provenance.json 100% publishable file coverage & integrity verification.
 */
function runProvenanceCheck(allFiles, provenance, provenanceParseError, { requireProvenance = true } = {}) {
  const findings = [];
  const publishableFiles = [...allFiles.keys()].filter(isPublishablePath).sort();

  if (provenanceParseError) {
    findings.push({
      checkId: 'provenance-coverage',
      severity: 'fail',
      rule: 'invalid-provenance-json',
      file: 'provenance.json',
      detail: `Failed to parse provenance.json: ${provenanceParseError}`,
      remediation: 'Provide a valid UTF-8 JSON manifest at project root (`provenance.json`).',
    });
    return {
      id: 'provenance-coverage',
      title: 'Asset Provenance Coverage (`provenance.json`)',
      titleZh: '资产溯源清单覆盖率（`provenance.json`）',
      passed: false,
      metrics: { publishableFiles: publishableFiles.length, coveredFiles: 0, coveragePercent: 0, danglingEntries: 0 },
      findings,
    };
  }

  if (!provenance) {
    if (!requireProvenance) {
      return {
        id: 'provenance-coverage',
        title: 'Asset Provenance Coverage (`provenance.json`)',
        titleZh: '资产溯源清单覆盖率（`provenance.json`）',
        passed: true,
        skipped: true,
        metrics: { mode: 'triage-no-provenance', publishableFiles: publishableFiles.length, coveredFiles: 0, coveragePercent: 0, danglingEntries: 0 },
        findings: [],
      };
    }
    findings.push({
      checkId: 'provenance-coverage',
      severity: 'fail',
      rule: 'missing-provenance-json',
      file: 'provenance.json',
      detail: 'Missing required `provenance.json` asset provenance manifest at project root.',
      remediation: 'Generate `provenance.json` covering 100% of publishable files with explicit origin and license.',
    });
    return {
      id: 'provenance-coverage',
      title: 'Asset Provenance Coverage (`provenance.json`)',
      titleZh: '资产溯源清单覆盖率（`provenance.json`）',
      passed: false,
      metrics: { publishableFiles: publishableFiles.length, coveredFiles: 0, coveragePercent: 0, danglingEntries: 0 },
      findings,
    };
  }

  if (provenance.schemaVersion !== 1 || !provenance.project?.id || !provenance.project?.title || !Array.isArray(provenance.files)) {
    findings.push({
      checkId: 'provenance-coverage',
      severity: 'fail',
      rule: 'invalid-provenance-schema',
      file: 'provenance.json',
      detail: 'provenance.json must declare schemaVersion: 1, project.{id, title}, and a files[] array.',
      remediation: 'Fix provenance.json top-level metadata to match the Clean-Room Original Remake schema.',
    });
  }

  const entryMap = new Map();
  if (Array.isArray(provenance.files)) {
    for (const entry of provenance.files) {
      if (!entry || typeof entry.path !== 'string' || !entry.path.trim()) {
        findings.push({
          checkId: 'provenance-coverage',
          severity: 'fail',
          rule: 'malformed-provenance-entry',
          file: 'provenance.json',
          detail: 'Found provenance.json files[] entry missing a valid `path`.',
          remediation: 'Ensure every entry in provenance.json.files has a relative `path`.',
        });
        continue;
      }
      const norm = normalizeRelPath(entry.path);
      if (entryMap.has(norm)) {
        findings.push({
          checkId: 'provenance-coverage',
          severity: 'fail',
          rule: 'duplicate-provenance-entry',
          file: norm,
          detail: `Duplicate provenance.json entry for "${norm}".`,
          remediation: 'Deduplicate file entries in provenance.json.',
        });
        continue;
      }
      entryMap.set(norm, entry);
    }
  }

  let coveredFiles = 0;
  for (const rel of publishableFiles) {
    const entry = entryMap.get(rel);
    if (!entry) {
      findings.push({
        checkId: 'provenance-coverage',
        severity: 'fail',
        rule: 'uncovered-publishable-file',
        file: rel,
        detail: `Publishable file "${rel}" is missing from provenance.json.`,
        remediation: 'Add an explicit provenance.json entry with origin and license for every publishable file.',
      });
      continue;
    }

    const origin = String(entry.origin ?? '').trim();
    const license = String(entry.license ?? '').trim();
    const category = String(entry.category ?? '').trim();
    let entryValid = true;

    if (!ALLOWED_ORIGINS.has(origin)) {
      entryValid = false;
      findings.push({
        checkId: 'provenance-coverage',
        severity: 'fail',
        rule: 'invalid-provenance-origin',
        file: rel,
        detail: `File "${rel}" has disallowed/unrecognized origin "${origin || '(empty)'}". Allowed: ${[...ALLOWED_ORIGINS].join(', ')}.`,
        remediation: 'Verify asset originality and assign a recognized clean origin in provenance.json.',
      });
    }
    if (!license) {
      entryValid = false;
      findings.push({
        checkId: 'provenance-coverage',
        severity: 'fail',
        rule: 'missing-provenance-license',
        file: rel,
        detail: `File "${rel}" is missing a \`license\` declaration in provenance.json.`,
        remediation: 'Specify the exact license (e.g., Proprietary-Creator-Original, MIT, CC0-1.0, SIL OFL 1.1).',
      });
    }
    if (!category) {
      entryValid = false;
      findings.push({
        checkId: 'provenance-coverage',
        severity: 'fail',
        rule: 'missing-provenance-category',
        file: rel,
        detail: `File "${rel}" is missing a \`category\` (code/art/audio/font/config/doc) in provenance.json.`,
        remediation: 'Add a clear asset category to the provenance.json entry.',
      });
    }
    const declaredSha = typeof entry.sha256 === 'string' ? entry.sha256.trim().toLowerCase() : '';
    if (!declaredSha || !SHA256_HEX_RE.test(declaredSha)) {
      entryValid = false;
      findings.push({
        checkId: 'provenance-coverage',
        severity: 'fail',
        rule: 'missing-provenance-sha256',
        file: rel,
        detail: `File "${rel}" is missing a valid 64-character hex \`sha256\` digest in provenance.json.`,
        remediation: 'Compute and declare the exact SHA-256 digest for every entry in provenance.json (or use openmotion_game_compliance_audit fileDigests).',
      });
    } else {
      const actual = sha256Buffer(allFiles.get(rel));
      if (declaredSha !== actual) {
        entryValid = false;
        findings.push({
          checkId: 'provenance-coverage',
          severity: 'fail',
          rule: 'provenance-sha256-mismatch',
          file: rel,
          detail: `File "${rel}" SHA-256 mismatch (manifest: ${declaredSha.slice(0, 12)}…, actual: ${actual.slice(0, 12)}…).`,
          remediation: 'Recompute and update the SHA-256 digest in provenance.json after editing the file.',
        });
      }
    }
    if (entryValid) coveredFiles++;
  }

  let danglingEntries = 0;
  const publishableSet = new Set(publishableFiles);
  for (const rel of entryMap.keys()) {
    if (!publishableSet.has(rel)) {
      danglingEntries++;
      findings.push({
        checkId: 'provenance-coverage',
        severity: 'fail',
        rule: 'dangling-provenance-entry',
        file: rel,
        detail: `provenance.json lists "${rel}" which does not exist as a publishable file on disk.`,
        remediation: 'Remove stale or non-publishable entries from provenance.json.',
      });
    }
  }

  const coveragePercent = publishableFiles.length === 0
    ? 0
    : Math.round((coveredFiles / publishableFiles.length) * 10000) / 100;

  if (publishableFiles.length === 0) {
    findings.push({
      checkId: 'provenance-coverage',
      severity: 'fail',
      rule: 'empty-project',
      file: '.',
      detail: 'No publishable game files found in target directory.',
      remediation: 'Point the audit script to a built game project directory containing index.html and game files.',
    });
  }

  return {
    id: 'provenance-coverage',
    title: 'Asset Provenance Coverage (`provenance.json`)',
    titleZh: '资产溯源清单覆盖率（`provenance.json`）',
    passed: findings.length === 0 && coveragePercent === 100,
    metrics: { publishableFiles: publishableFiles.length, coveredFiles, coveragePercent, danglingEntries },
    findings,
  };
}

/**
 * Check 6: JS AST / Token structural similarity check (simulates platform anti-clone AST machine review).
 * Catches copied code even after renaming every identifier/string/comment.
 */
function runAstCodeSimilarityCheck(allFiles, referenceIndex) {
  const findings = [];
  let scannedJsFiles = 0;
  let maxOverlapPct = 0;

  for (const [rel, buf] of allFiles) {
    if (!isPublishablePath(rel) || !isJsFile(rel) || isLikelyVendorLibrary(rel)) continue;
    if (buf.length < 180) continue;
    const { tokenCount, shingles } = extractNormalizedJsShingles(buf.toString('utf8'));
    if (tokenCount < AST_MIN_TOKENS || shingles.size < AST_MIN_MATCHED_SHINGLES) continue;
    scannedJsFiles++;

    const hitsByRefDoc = new Map();
    for (const sh of shingles) {
      const refDocs = referenceIndex.astRefShingleIndex.get(sh);
      if (!refDocs) continue;
      for (const docId of refDocs) {
        hitsByRefDoc.set(docId, (hitsByRefDoc.get(docId) ?? 0) + 1);
      }
    }

    let bestDocId = -1;
    let bestHits = 0;
    for (const [docId, count] of hitsByRefDoc) {
      if (count > bestHits) {
        bestHits = count;
        bestDocId = docId;
      }
    }
    if (bestDocId < 0) continue;
    const containment = bestHits / shingles.size;
    const pct = Math.round(containment * 1000) / 10;
    if (pct > maxOverlapPct) maxOverlapPct = pct;

    if (bestHits >= AST_MIN_MATCHED_SHINGLES && containment >= AST_CONTAINMENT_THRESHOLD) {
      const refDoc = referenceIndex.astRefDocs[bestDocId];
      findings.push({
        checkId: 'ast-code-similarity',
        severity: 'fail',
        rule: 'ast-structural-clone',
        file: rel,
        matchedSource: refDoc.label,
        overlapPercent: pct,
        matchedShingles: bestHits,
        detail: `Structural JS AST/token similarity ${pct}% (${bestHits}/${shingles.size} normalized ${AST_SHINGLE_K}-grams) against ${refDoc.label} — exceeds ${Math.round(AST_CONTAINMENT_THRESHOLD * 100)}% clean-room threshold.`,
        remediation: 'Rewrite this script independently from design/gameplay-spec.md in a clean context; do not copy/rename template functions.',
      });
    }
  }

  return {
    id: 'ast-code-similarity',
    title: 'JS AST / Token Structural Similarity',
    titleZh: 'JS 语法树 / Token 结构查重（防改名抄代码）',
    passed: findings.length === 0,
    metrics: {
      scannedJsFiles,
      indexedRefJsFiles: referenceIndex.astRefDocs.length,
      maxOverlapPct,
      flaggedFiles: findings.length,
    },
    findings,
  };
}

/**
 * Check 7: Perceptual Image dHash Similarity (catches resized/recompressed/re-encoded template art).
 */
async function runImagePerceptualCheck(allFiles, referenceIndex, sharpFn, explicitlyDisabled = false) {
  if (!sharpFn) {
    return {
      id: 'image-perceptual-dedup',
      title: 'Perceptual Image Similarity (dHash)',
      titleZh: '图片感知哈希查重（dHash 防缩放换皮贴图）',
      passed: true,
      skipped: true,
      metrics: {
        mode: explicitlyDisabled ? 'skipped-by-flag' : 'skipped-no-sharp',
        scannedImages: 0,
        indexedRefImages: 0,
        nearDuplicates: 0,
      },
      findings: [],
    };
  }

  const findings = [];
  let scannedImages = 0;
  let closestHamming = 64;

  for (const [rel, buf] of allFiles) {
    if (!isPublishablePath(rel) || !isRasterImageFile(rel)) continue;
    if (buf.length < DHASH_MIN_IMAGE_BYTES) continue;
    const dhash = await computeImageDHash(sharpFn, buf);
    if (dhash === null) continue;
    scannedImages++;

    let bestDist = 64;
    let bestRef = null;
    for (const ref of referenceIndex.imageRefEntries) {
      const dist = hammingDistance64(dhash, ref.dhash);
      if (dist < bestDist) {
        bestDist = dist;
        bestRef = ref;
      }
    }
    if (bestDist < closestHamming) closestHamming = bestDist;

    if (bestRef && bestDist <= DHASH_MAX_HAMMING) {
      const simPct = Math.round(((64 - bestDist) / 64) * 1000) / 10;
      findings.push({
        checkId: 'image-perceptual-dedup',
        severity: 'fail',
        rule: 'image-perceptual-clone',
        file: rel,
        matchedSource: bestRef.label,
        hammingDistance: bestDist,
        similarityPercent: simPct,
        detail: `Visual perceptual match (${simPct}%, dHash Hamming=${bestDist}/64) with ${bestRef.label}.`,
        remediation: 'Replace with 100% original artwork (freshly generated or hand-authored); do not resize/re-encode template sprites.',
      });
    }
  }

  return {
    id: 'image-perceptual-dedup',
    title: 'Perceptual Image Similarity (dHash)',
    titleZh: '图片感知哈希查重（dHash 防缩放换皮贴图）',
    passed: findings.length === 0,
    metrics: {
      mode: 'sharp-dhash-64',
      scannedImages,
      indexedRefImages: referenceIndex.imageRefEntries.length,
      closestHamming: scannedImages && referenceIndex.imageRefEntries.length ? closestHamming : null,
      nearDuplicates: findings.length,
    },
    findings,
  };
}

/**
 * Check 8: Mini-Game Platform & Store Review Technical Readiness (WeChat / TapTap hard gates).
 */
function runPlatformReadinessCheck(allFiles, publishableBytes) {
  const findings = [];
  const hasIndexHtml = allFiles.has('index.html');

  if (!hasIndexHtml) {
    findings.push({
      checkId: 'platform-review-readiness',
      severity: 'fail',
      rule: 'missing-entry-html',
      file: 'index.html',
      detail: 'Missing root `index.html` entry point.',
      remediation: 'Provide a clean `index.html` entry point at project root.',
    });
  }

  if (publishableBytes > WECHAT_MAIN_PACKAGE_MAX_BYTES) {
    findings.push({
      checkId: 'platform-review-readiness',
      severity: 'fail',
      rule: 'exceeds-4mb-minigame-budget',
      file: '.',
      detail: `Total publishable package size (${formatBytes(publishableBytes)}) exceeds WeChat Mini Game 4.00 MB main package limit.`,
      remediation: 'Optimize art to WebP, synthesize/compress audio, and remove unused assets so the main package stays <= 4 MB.',
    });
  }

  const forbiddenRuntimeChecks = [
    {
      rule: 'forbidden-eval',
      re: /(?:(?:^|[^\w.$])eval\s*\((?![^)]*\)\s*\{)|\(\s*0\s*,\s*eval\s*\)\s*\(|\b(?:window|self|globalThis)\s*(?:\.\s*eval|\[\s*['"]eval['"]\s*\])\s*\()/,
      label: 'Dynamic direct or indirect `eval()` call (blocked by WeChat Mini Game & strict CSP)',
    },
    { rule: 'forbidden-new-function', re: /\bnew\s+Function\s*\(/, label: 'Dynamic `new Function()` constructor (blocked by WeChat Mini Game & strict CSP)' },
    { rule: 'forbidden-document-write', re: /\bdocument\.write\s*\(/, label: '`document.write()` usage (incompatible with mini-game runtimes)' },
  ];

  const stubUiChecks = [
    { rule: 'stub-ui-placeholder', re: /敬请期待|coming\s+soon|TODO:|FIXME:/i, label: 'Unfinished placeholder / dead-feature marker (`敬请期待` / `coming soon` / `TODO`)' },
    { rule: 'blocking-browser-alert', re: /(?:^|[^\w.$])(?:(?:window|self|globalThis)\s*\.\s*)?alert\s*\((?![^)]*\)\s*\{)/, label: 'Blocking `alert()` dialog (fails mini-game & mobile store review)' },
  ];

  const isWechatRuntimeSource = (rel) =>
    rel.startsWith('wechat-minigame/')
    && !/(?:^|\/)(?:mock-[^/]+\.(?:js|mjs|cjs)|[^/]+\.(?:test|spec)\.[a-z]+)$/i.test(rel.slice('wechat-minigame/'.length));

  let scannedCodeFiles = 0;
  for (const [rel, buf] of allFiles) {
    if (!isPublishablePath(rel) && !isWechatRuntimeSource(rel)) continue;
    const ext = path.posix.extname(rel).toLowerCase();
    if (!['.js', '.mjs', '.cjs', '.html', '.htm'].includes(ext)) continue;
    if (isLikelyVendorLibrary(rel)) continue;
    // Skip checking huge compiled third-party engine files already caught by Check 1
    if (rel.startsWith('cocos-js/') || /^assets\/[^/]+\/(?:import|native)\//.test(rel)) continue;
    scannedCodeFiles++;

    const raw = buf.toString('utf8');
    const codeNoComments = isJsFile(rel) ? stripJsComments(raw) : raw.replace(/<!--[\s\S]*?-->/g, ' ');

    for (const check of forbiddenRuntimeChecks) {
      if (check.re.test(codeNoComments)) {
        findings.push({
          checkId: 'platform-review-readiness',
          severity: 'fail',
          rule: check.rule,
          file: rel,
          detail: `${check.label} detected in ${rel}.`,
          remediation: 'Remove dynamic code execution (`eval`/`new Function`/`document.write`) so the game passes WeChat Mini Game & CSP review.',
        });
      }
    }

    for (const check of stubUiChecks) {
      if (check.re.test(codeNoComments)) {
        findings.push({
          checkId: 'platform-review-readiness',
          severity: 'fail',
          rule: check.rule,
          file: rel,
          detail: `${check.label} detected in ${rel}.`,
          remediation: 'Remove unfinished placeholder text, dead buttons, and browser `alert()` dialogs before store submission.',
        });
      }
    }

    if (isJsFile(rel)) {
      const emojiMatches = codeNoComments.match(/\p{Emoji_Presentation}/gu) ?? [];
      // Strictly non-entity HUD/toolbar toggle glyphs (mute/audio, lock, retry, check/cross, +/-)
      // so ordinary UI control buttons do not trip raw-emoji-sprite-slop while gameplay/medal/item emojis still fail.
      const uiControlGlyphs = new Set([
        '🔇', '🔊', '🔈', '🔉',
        '🔒', '🔓', '🔁', '🔄', '❓', '❔',
        '🚫', '❌', '✅', '➕', '➖',
      ]);
      const distinctEmojis = [...new Set(emojiMatches.filter(glyph => !uiControlGlyphs.has(glyph)))];
      if (distinctEmojis.length >= 4) {
        findings.push({
          checkId: 'platform-review-readiness',
          severity: 'fail',
          rule: 'raw-emoji-sprite-slop',
          file: rel,
          detail: `Detected ${distinctEmojis.length} distinct raw OS emoji glyphs in ${rel} (${distinctEmojis.slice(0, 8).join(' ')}) — violates No-Emoji-Slop visual craft standard.`,
          remediation: 'Replace raw OS emoji sprites/tile icons with bespoke multi-layered Canvas 2D vector artwork or original raster art so visuals stay crisp across OS and WeChat Mini Game.',
        });
      }
    }
  }

  return {
    id: 'platform-review-readiness',
    title: 'Mini-Game Store & Review Technical Readiness',
    titleZh: '小游戏上架过审工程预检（4MB/禁eval/零假按钮）',
    passed: findings.length === 0,
    metrics: {
      publishableBytes,
      within4MbBudget: publishableBytes <= WECHAT_MAIN_PACKAGE_MAX_BYTES,
      scannedCodeFiles,
      readinessFindings: findings.length,
    },
    findings,
  };
}

const CHINA_HEALTH_NOTICE_TITLE = '健康游戏忠告';
const CHINA_HEALTH_NOTICE_LINE1 = '抵制不良游戏，拒绝盗版游戏。注意自我保护，谨防受骗上当。';
const CHINA_HEALTH_NOTICE_LINE2 = '适度游戏益脑，沉迷游戏伤身。合理安排时间，享受健康生活。';
const CHINA_HEALTH_NOTICE_48 = CHINA_HEALTH_NOTICE_LINE1 + CHINA_HEALTH_NOTICE_LINE2;
const CHINA_FORBIDDEN_COPY_CHECKS = [
  {
    rule: 'forbidden-real-currency-symbol',
    re: /(?:[￥¥]\s*\d|\b(?:RMB|CNY|USD)\s*\d|\bUS\$\s*\d+(?:\.\d{1,2})?|\$\s*\d+\.\d{2}(?!\w)|\$\s*\d+(?:\.\d{1,2})?\s*(?:USD|dollars?|美元|元)\b)/i,
    label: 'Real currency symbol (`￥`/`¥`/`RMB`/`USD`/`$X.XX`) in game UI/copy (rejected by Douyin & WeChat for non-IAP games)',
  },
  { rule: 'forbidden-inducement-copy', re: /分享到群|分享复活|免费领红包|领现金|提现|折版|最高级/, label: 'Forbidden inducement-share, cash-out, or advertising-law superlative copy' },
];

function decodeUnicodeEscapes(str) {
  return str.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function runChinaStoreComplianceCheck(allFiles) {
  const findings = [];
  const indexBuf = allFiles.get('index.html');
  const indexText = indexBuf ? indexBuf.toString('utf8') : '';

  let jsUiText = '';
  for (const [rel, buf] of allFiles) {
    if (!isPublishablePath(rel)) continue;
    if (isLikelyVendorLibrary(rel)) continue;
    if (isJsFile(rel)) {
      jsUiText += '\n' + stripJsComments(buf.toString('utf8'));
    }
  }
  const clientUiText = indexText + jsUiText;

  // 1. Mandatory Health Game Notice heading + exact 48 characters on opening UI
  const hasHealthTitle = clientUiText.includes(CHINA_HEALTH_NOTICE_TITLE);
  const normalizedUi = clientUiText.replace(/\s+/g, '');
  const hasHealth48 = normalizedUi.includes(CHINA_HEALTH_NOTICE_LINE1) && normalizedUi.includes(CHINA_HEALTH_NOTICE_LINE2);
  if (!hasHealthTitle || !hasHealth48) {
    findings.push({
      checkId: 'china-store-readiness',
      severity: 'fail',
      rule: 'missing-health-game-notice',
      file: 'index.html',
      detail: `Opening/title UI is missing ${!hasHealthTitle ? 'heading 「健康游戏忠告」' : ''}${!hasHealthTitle && !hasHealth48 ? ' and ' : ''}${!hasHealth48 ? 'exact 48-character 《健康游戏忠告》 text' : ''}.`,
      remediation: `Render visible heading 「${CHINA_HEALTH_NOTICE_TITLE}」 and exact text 「${CHINA_HEALTH_NOTICE_48}」 on the opening/title screen.`,
    });
  }

  // 2. Clickable CADPA Age Rating Badge (8+ / 12+ / 16+) & explanation text
  const hasCadpaTier = /(?:8\+|12\+|16\+)/.test(clientUiText);
  const hasCadpaLabel = /适龄提示/.test(clientUiText);
  const hasCadpaModalCopy = /周岁/.test(clientUiText);
  if (!hasCadpaTier || !hasCadpaLabel || !hasCadpaModalCopy) {
    findings.push({
      checkId: 'china-store-readiness',
      severity: 'fail',
      rule: 'missing-cadpa-age-rating',
      file: 'index.html',
      detail: 'Title UI is missing a clickable CADPA age-rating badge (8+/12+/16+) with age-rating explanation modal (`适龄提示` + `周岁` copy).',
      remediation: 'Add a clickable CADPA 8+/12+/16+ badge on the opening screen that opens a modal explaining the age rating.',
    });
  }

  // 3. Simplified Chinese UI check (prevent English-only rejection on China stores; counts DOM + Canvas-rendered JS UI)
  const titleMatch = /<title>([\s\S]*?)<\/title>/i.exec(indexText);
  const hasChineseTitle = Boolean(titleMatch && /\p{Script=Han}/u.test(titleMatch[1]));
  const indexVisibleText = indexText.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ');
  const hanCount = ((indexVisibleText + '\n' + jsUiText).match(/\p{Script=Han}/gu) ?? []).length;
  if (!hasChineseTitle || hanCount < 20) {
    findings.push({
      checkId: 'china-store-readiness',
      severity: 'fail',
      rule: 'insufficient-simplified-chinese-ui',
      file: 'index.html',
      detail: `China store build requires Simplified Chinese title & UI (found ${hanCount} Chinese characters across visible HTML and client JS UI).`,
      remediation: 'Localize HTML <title>, primary CTA buttons, HUD labels, and settlement screens into Simplified Chinese.',
    });
  }

  const isWechatRuntimeFile = (rel) =>
    rel.startsWith('wechat-minigame/')
    && !rel.slice('wechat-minigame/'.length).split('/').some(seg => seg.startsWith('.'))
    && !/(?:^|\/)(?:mock-[^/]+\.(?:js|mjs|cjs)|[^/]+\.(?:test|spec)\.[a-z]+)$/i.test(rel.slice('wechat-minigame/'.length));

  // 4. Forbidden real currency symbols or inducement-share/ad-law phrases (Web + WeChat runtime sources)
  for (const [rel, buf] of allFiles) {
    if (!isPublishablePath(rel) && !isWechatRuntimeFile(rel)) continue;
    if (isLikelyVendorLibrary(rel)) continue;
    if (!['.html', '.htm', '.js', '.mjs'].includes(path.posix.extname(rel).toLowerCase())) continue;
    const raw = buf.toString('utf8');
    const clean = isJsFile(rel) ? stripJsComments(raw) : raw.replace(/<!--[\s\S]*?-->/g, ' ');
    for (const check of CHINA_FORBIDDEN_COPY_CHECKS) {
      if (check.re.test(clean)) {
        findings.push({
          checkId: 'china-store-readiness',
          severity: 'fail',
          rule: check.rule,
          file: rel,
          detail: `${check.label} detected in ${rel}.`,
          remediation: 'Remove real currency symbols and banned inducement/superlative phrases from all player-facing UI.',
        });
      }
    }
  }

  // 5. WeChat Mini Game runtime compliance (when wechat-minigame/game.js exists)
  const wxGameBuf = allFiles.get('wechat-minigame/game.js');
  const wxJsonBuf = allFiles.get('wechat-minigame/game.json');
  let wechatChecked = false;
  let wechatBytes = 0;
  if (wxGameBuf) {
    wechatChecked = true;
    // Strip JS comments before compliance checks so commenting keywords cannot bypass Pillar 9
    const wxText = stripJsComments(decodeUnicodeEscapes(wxGameBuf.toString('utf8')));
    const wxNorm = wxText.replace(/\s+/g, '');
    for (const [rel, buf] of allFiles) {
      if (isWechatRuntimeFile(rel)) {
        wechatBytes += buf.length;
      }
    }
    if (wechatBytes > WECHAT_MAIN_PACKAGE_MAX_BYTES) {
      findings.push({
        checkId: 'china-store-readiness',
        severity: 'fail',
        rule: 'wechat-package-exceeds-4mb',
        file: 'wechat-minigame/game.js',
        detail: `WeChat Mini Game runtime bundle (${formatBytes(wechatBytes)}) exceeds 4.00 MB main package ceiling.`,
        remediation: 'Compress wechat-minigame/images/ to lean WebP and keep game.js minimal.',
      });
    }
    if (!wxJsonBuf || !/"deviceOrientation"\s*:\s*"(?:portrait|landscape)"/.test(wxJsonBuf.toString('utf8'))) {
      findings.push({
        checkId: 'china-store-readiness',
        severity: 'fail',
        rule: 'wechat-invalid-game-json',
        file: 'wechat-minigame/game.json',
        detail: 'Missing or invalid wechat-minigame/game.json `deviceOrientation` ("portrait" or "landscape").',
        remediation: 'Provide valid wechat-minigame/game.json with deviceOrientation.',
      });
    }
    if (!wxText.includes('getMenuButtonBoundingClientRect')) {
      findings.push({
        checkId: 'china-store-readiness',
        severity: 'fail',
        rule: 'wechat-missing-capsule-safe-area',
        file: 'wechat-minigame/game.js',
        detail: 'wechat-minigame/game.js does not call wx.getMenuButtonBoundingClientRect() to avoid top-right WeChat capsule overlap.',
        remediation: 'Read wx.getMenuButtonBoundingClientRect() and offset HUD below the capsule safe area.',
      });
    }
    if (!wxText.includes('onHide') || !wxText.includes('onShow')) {
      findings.push({
        checkId: 'china-store-readiness',
        severity: 'fail',
        rule: 'wechat-missing-hide-show-lifecycle',
        file: 'wechat-minigame/game.js',
        detail: 'wechat-minigame/game.js is missing wx.onHide / wx.onShow lifecycle handlers (required to pause gameplay & audio in background).',
        remediation: 'Register wx.onHide to pause active gameplay & suspend audio, and wx.onShow to resume cleanly.',
      });
    }
    if (!wxText.includes('onAudioInterruptionBegin') || !wxText.includes('onAudioInterruptionEnd')) {
      findings.push({
        checkId: 'china-store-readiness',
        severity: 'fail',
        rule: 'wechat-missing-audio-interruption',
        file: 'wechat-minigame/game.js',
        detail: 'wechat-minigame/game.js is missing wx.onAudioInterruptionBegin / End handlers (required for incoming calls / WeChat voice playback).',
        remediation: 'Handle wx.onAudioInterruptionBegin and wx.onAudioInterruptionEnd in audio engine.',
      });
    }
    const wxHas48 = wxNorm.includes(CHINA_HEALTH_NOTICE_LINE1) && wxNorm.includes(CHINA_HEALTH_NOTICE_LINE2);
    if (!wxText.includes(CHINA_HEALTH_NOTICE_TITLE) || !wxHas48 || !/适龄提示/.test(wxText)) {
      findings.push({
        checkId: 'china-store-readiness',
        severity: 'fail',
        rule: 'wechat-missing-splash-compliance',
        file: 'wechat-minigame/game.js',
        detail: 'wechat-minigame/game.js title overlay is missing 「健康游戏忠告」+48 chars or clickable 「适龄提示」 badge.',
        remediation: 'Draw Health Game Notice heading + 48 characters and clickable CADPA 8+/12+ badge on WeChat Canvas title screen.',
      });
    }
  }

  return {
    id: 'china-store-readiness',
    title: 'China Mini-Game & TapTap Store Compliance Pre-Check',
    titleZh: '中国区平台（微信/TapTap/抖音）合规界面与生命周期预检',
    passed: findings.length === 0,
    metrics: {
      hasHealthNoticeTitle: hasHealthTitle,
      hasHealthNotice48: hasHealth48,
      hasCadpaBadgeAndModal: hasCadpaTier && hasCadpaLabel && hasCadpaModalCopy,
      hasChineseUi: hasChineseTitle && hanCount >= 20,
      wechatChecked,
      wechatBytes,
      findingsCount: findings.length,
    },
    findings,
  };
}

/**
 * Run the full 8-pillar (or 9-pillar with `chinaStore: true`) Clean-Room Original Remake audit programmatically.
 */
export async function auditOriginalRemake(options) {
  const targetPath = path.resolve(options.targetDir);
  const templatesRoot = options.includeTemplates === false
    ? null
    : path.resolve(options.templatesRoot ?? path.join(DEFAULT_REPO_ROOT, 'templates/games'));
  const sourceDir = options.sourceDir ? path.resolve(options.sourceDir) : null;
  const sourceZip = options.sourceZip ? path.resolve(options.sourceZip) : null;
  const sharpFn = options.disableImageDHash ? null : await loadOptionalSharp();

  const loaded = await loadTargetFiles(targetPath);
  const allFiles = loaded.files;

  let provenance = null;
  let provenanceParseError = null;
  const provBuf = allFiles.get('provenance.json');
  if (provBuf) {
    try {
      provenance = JSON.parse(provBuf.toString('utf8'));
    } catch (error) {
      provenanceParseError = error instanceof Error ? error.message : String(error);
    }
  }

  const publishableFiles = [...allFiles.keys()].filter(isPublishablePath).sort();
  let totalPublishableBytes = 0;
  const fileDigests = {};
  for (const rel of publishableFiles) {
    const buf = allFiles.get(rel);
    totalPublishableBytes += buf.length;
    fileDigests[rel] = sha256Buffer(buf);
  }

  const referenceIndex = await buildReferenceIndex({
    targetAbsPath: targetPath,
    templatesRoot,
    sourceDir,
    sourceZip,
    sharpFn,
  });

  const requireProvenance = options.triage ? false : options.requireProvenance !== false;
  const checks = [
    runEngineResidueCheck(allFiles),
    runSha256DedupCheck(allFiles, referenceIndex),
    runFontsAndExternalsCheck(allFiles, provenance),
    runProtectedIpScan(allFiles, referenceIndex.dynamicBlockedTerms),
    runProvenanceCheck(allFiles, provenance, provenanceParseError, { requireProvenance }),
    runAstCodeSimilarityCheck(allFiles, referenceIndex),
    await runImagePerceptualCheck(allFiles, referenceIndex, sharpFn, Boolean(options.disableImageDHash)),
    runPlatformReadinessCheck(allFiles, totalPublishableBytes),
  ];
  if (options.chinaStore) {
    checks.push(runChinaStoreComplianceCheck(allFiles));
  }

  const failedChecks = checks.filter(c => !c.passed);
  const skippedChecks = checks.filter(c => c.skipped === true);
  const totalFindings = checks.reduce((sum, c) => sum + c.findings.length, 0);

  return {
    schemaVersion: 2,
    auditedAt: new Date().toISOString(),
    target: {
      path: targetPath,
      kind: loaded.kind,
      totalFiles: allFiles.size,
      publishableFiles: publishableFiles.length,
      publishableBytes: totalPublishableBytes,
    },
    project: provenance?.project ?? null,
    references: referenceIndex.referenceSources,
    passed: failedChecks.length === 0,
    summary: {
      checksTotal: checks.length,
      checksPassed: checks.length - failedChecks.length - skippedChecks.length,
      checksSkipped: skippedChecks.length,
      checksFailed: failedChecks.length,
      totalFindings,
    },
    disclaimer: {
      zh: DISCLAIMER_ZH,
      en: DISCLAIMER_EN,
    },
    fileDigests,
    checks,
    provenanceInventory: Array.isArray(provenance?.files)
      ? provenance.files.map(item => ({
          path: normalizeRelPath(String(item.path ?? '')),
          category: String(item.category ?? ''),
          origin: String(item.origin ?? ''),
          license: String(item.license ?? ''),
          authorOrTool: String(item.authorOrTool ?? ''),
          notes: String(item.notes ?? ''),
          bytes: allFiles.get(normalizeRelPath(String(item.path ?? '')))?.length ?? 0,
          sha256: allFiles.has(normalizeRelPath(String(item.path ?? '')))
            ? sha256Buffer(allFiles.get(normalizeRelPath(String(item.path ?? ''))))
            : null,
        }))
      : [],
  };
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Render human-readable COMMERCIAL_AUDIT.md report suitable for creators, soft-copyright prep,
 * and pre-submission store self-checks.
 */
export function renderAuditMarkdown(report) {
  const total = report.summary.checksTotal;
  const skipped = report.summary.checksSkipped ?? 0;
  const statusBadge = report.passed
    ? (skipped > 0
        ? `⚠️ **PASS (WITH ${skipped} SKIPPED) — ${report.summary.checksPassed}/${total} 项通过，${skipped} 项跳过（请检查可选依赖）**`
        : `✅ **PASS — 全部 ${total} 项原创商业重制自查通过**`)
    : `❌ **FAIL — 发现 ${report.summary.totalFindings} 项阻断风险（${report.summary.checksFailed}/${total} 项检查未通过），禁止直接商用上架**`;

  const lines = [];
  lines.push('# 资产溯源与商用合规自查清单 (`COMMERCIAL_AUDIT.md`)');
  lines.push('');
  lines.push(`> **自查结论**：${statusBadge}`);
  lines.push(`> **体检时间**：\`${report.auditedAt}\``);
  if (report.project) {
    lines.push(`> **项目名称**：${report.project.titleZh ? `${report.project.titleZh} / ` : ''}${report.project.title} (\`${report.project.id}\`)`);
    if (report.project.remakeMethod) {
      lines.push(`> **构建方式**：\`${report.project.remakeMethod}\``);
    }
  }
  lines.push(`> **发布包体规模**：${report.target.publishableFiles} 个发布文件 / ${formatBytes(report.target.publishableBytes)}（目录总计 ${report.target.totalFiles} 个文件）`);
  lines.push('');
  lines.push('---');
  lines.push('');
  lines.push('## ⚠️ 免责声明（非法律兜底承诺）');
  lines.push('');
  lines.push(`> ${report.disclaimer.zh}`);
  lines.push('>');
  lines.push(`> *${report.disclaimer.en}*`);
  lines.push('');
  lines.push('---');
  lines.push('');
  lines.push(`## 1. ${total} 项自动化体检总览`);
  lines.push('');
  lines.push('| # | 检查项 | 状态 | 阻断项数 | 关键指标 |');
  lines.push('| :---: | :--- | :---: | :---: | :--- |');

  report.checks.forEach((check, idx) => {
    const icon = check.skipped ? '⚠️ SKIPPED' : (check.passed ? '✅ PASS' : '❌ FAIL');
    const metricText = Object.entries(check.metrics)
      .map(([k, v]) => `${k}=${v}`)
      .join(', ');
    lines.push(`| ${idx + 1} | ${check.titleZh} (${check.title}) | ${icon} | ${check.findings.length} | \`${metricText}\` |`);
  });

  lines.push('');
  lines.push('## 2. 分项检查明细');
  lines.push('');

  for (const check of report.checks) {
    lines.push(`### ${check.skipped ? '⚠️' : (check.passed ? '✅' : '❌')} ${check.titleZh} (\`${check.id}\`)`);
    lines.push('');
    if (check.skipped) {
      lines.push(`- 已跳过（\`${check.metrics?.mode ?? 'skipped'}\`）；正式发版前请在具备本地 \`sharp\` 依赖的环境重新执行以启用图片感知哈希查重。`);
    } else if (check.passed) {
      lines.push('- 未发现阻断项，检查通过。');
    } else {
      const cap = 20;
      const shown = check.findings.slice(0, cap);
      for (const f of shown) {
        const sampleSuffix = Array.isArray(f.samples) && f.samples.length > 1
          ? ` — 示例: ${f.samples.map(s => `\`${s}\``).join(', ')}`
          : '';
        lines.push(`- **[FAIL · \`${f.rule}\`]** \`${f.file}\`：${f.detail}${sampleSuffix}`);
        lines.push(`  - 整改建议：${f.remediation}`);
      }
      if (check.findings.length > cap) {
        lines.push(`- …其余 ${check.findings.length - cap} 项已省略，请查看完整 JSON 报告获取全量列表。`);
      }
    }
    lines.push('');
  }

  lines.push('## 3. 发布资产溯源台账（供软著与提审自查留档）');
  lines.push('');
  if (report.provenanceInventory.length > 0) {
    lines.push('| 发布文件路径 | 类别 | 来源类型 | 许可声明 | 大小 | SHA-256 (前12位) | 说明 |');
    lines.push('| :--- | :---: | :---: | :--- | ---: | :---: | :--- |');
    for (const item of report.provenanceInventory) {
      const hashShort = item.sha256 ? `\`${item.sha256.slice(0, 12)}\`` : '—';
      lines.push(`| \`${item.path}\` | ${item.category} | \`${item.origin}\` | ${item.license} | ${formatBytes(item.bytes)} | ${hashShort} | ${item.notes || item.authorOrTool || '—'} |`);
    }
  } else {
    lines.push('_未检测到有效的 `provenance.json` 资产台账。请补齐后重新运行体检脚本。_');
  }
  lines.push('');

  lines.push('## 4. 软著申请与微信小游戏上架人工复核清单');
  lines.push('');
  lines.push('自动化脚本覆盖引擎残余、SHA-256 查重、AST 代码结构查重、图片感知哈希、字体外链、高危 IP、资产台账及小游戏工程硬门槛；正式商用发行前，请发行方人工确认以下事项：');
  lines.push('');
  lines.push('- [ ] **视觉与玩法原创复核**：人工核验封面、主角、敌人、UI 排版及微创新机制与市面已发行作品存在显著区分，不构成实质性相似。');
  lines.push('- [ ] **AI 生成素材权属确认**：若包含 AI 生成美术/音乐，请核对所用模型服务商的商业使用条款并保留生成记录。');
  lines.push('- [ ] **字体授权复核**：确认未在封面/内嵌图片中使用未经商业授权的字库（如非免费商用黑体/综艺体等）。');
  lines.push('- [ ] **软件著作权材料准备**：基于本工程干净模块化源码整理前/后 30 页鉴别代码与原创设计文档（`design/remake-plan.md`）。');
  lines.push('- [ ] **平台资质与内容合规**：完成微信小游戏 ICP 备案、游戏类目资质、《健康游戏忠告》、适龄提示及隐私协议（如后续接入广告/内购 SDK 需另行合规审核）。');
  lines.push('');

  return lines.join('\n');
}

/**
 * Refresh sha256 digests ONLY on entries already declared in provenance.json.
 * Never invents entries, origins, or licenses for undeclared files.
 */
export async function refreshProvenanceHashes(targetDir) {
  const absDir = path.resolve(targetDir);
  const provPath = path.join(absDir, 'provenance.json');
  const raw = await readFile(provPath, 'utf8');
  const prov = JSON.parse(raw);
  if (!prov || !Array.isArray(prov.files)) {
    throw new Error('provenance.json must contain a files[] array to refresh hashes');
  }
  const allFiles = await readDirectoryFiles(absDir);
  let updated = 0;
  for (const entry of prov.files) {
    if (!entry || typeof entry.path !== 'string') continue;
    const norm = normalizeRelPath(entry.path);
    const buf = allFiles.get(norm);
    if (!buf) continue;
    const digest = sha256Buffer(buf);
    if (entry.sha256 !== digest) {
      entry.sha256 = digest;
      updated++;
    }
  }
  await writeFile(provPath, JSON.stringify(prov, null, 2) + '\n', 'utf8');
  return { updated, totalEntries: prov.files.length };
}

function parseCliArgs(argv) {
  const opts = {
    targetDir: null,
    sourceDir: null,
    sourceZip: null,
    templatesRoot: null,
    includeTemplates: true,
    disableImageDHash: false,
    chinaStore: false,
    triage: false,
    allowSkipped: false,
    refreshHashes: false,
    outMd: null,
    outJson: null,
    jsonStdout: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--source-dir') opts.sourceDir = argv[++i];
    else if (arg === '--source-zip') opts.sourceZip = argv[++i];
    else if (arg === '--templates-root') opts.templatesRoot = argv[++i];
    else if (arg === '--no-templates') opts.includeTemplates = false;
    else if (arg === '--no-image-dhash') opts.disableImageDHash = true;
    else if (arg === '--china-store') opts.chinaStore = true;
    else if (arg === '--triage') opts.triage = true;
    else if (arg === '--allow-skipped') opts.allowSkipped = true;
    else if (arg === '--refresh-hashes') opts.refreshHashes = true;
    else if (arg === '--out-md') opts.outMd = argv[++i];
    else if (arg === '--out-json') opts.outJson = argv[++i];
    else if (arg === '--json') opts.jsonStdout = true;
    else if (arg === '-h' || arg === '--help') {
      console.log(`Usage: node scripts/audit-original-remake.mjs <target-dir-or-zip> [options]

Options:
  --source-dir <dir>       Compare against an extracted reference template directory
  --source-zip <zip>       Compare against a reference template .zip archive
  --templates-root <dir>   Override built-in templates/games directory
  --no-templates           Skip scanning repository templates/games/
  --no-image-dhash         Skip sharp perceptual image dHash comparison
  --china-store            Enable Pillar 9 China store audit (Health Notice, CADPA 8+/12+, Chinese UI, WeChat lifecycle)
  --triage                 Audit-first triage mode for scratch games without provenance.json yet
  --allow-skipped          Do not exit non-zero when an optional pillar (e.g. sharp image dHash) is skipped
  --refresh-hashes         Update sha256 on ALREADY declared provenance.json entries before auditing
  --out-md <file>          Write human-readable COMMERCIAL_AUDIT.md report
  --out-json <file>        Write machine-readable JSON audit report
  --json                   Print JSON report to stdout
`);
      process.exit(0);
    } else if (!arg.startsWith('-') && !opts.targetDir) {
      opts.targetDir = arg;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (!opts.targetDir) {
    throw new Error('Missing required <target-dir-or-zip> argument. Pass --help for usage.');
  }
  return opts;
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.refreshHashes) {
    const res = await refreshProvenanceHashes(opts.targetDir);
    if (!opts.jsonStdout) {
      console.log(`[audit-original-remake] Refreshed sha256 on ${res.updated}/${res.totalEntries} declared provenance.json entries.`);
    }
  }
  const report = await auditOriginalRemake(opts);

  if (opts.outMd) {
    const absMd = path.resolve(opts.outMd);
    await mkdir(path.dirname(absMd), { recursive: true });
    await writeFile(absMd, renderAuditMarkdown(report), 'utf8');
  }
  if (opts.outJson) {
    const absJson = path.resolve(opts.outJson);
    await mkdir(path.dirname(absJson), { recursive: true });
    await writeFile(absJson, JSON.stringify(report, null, 2) + '\n', 'utf8');
  }

  const skippedBlocks = !opts.allowSkipped && !opts.triage && report.summary.checksSkipped > 0;
  if (opts.jsonStdout) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    const badge = report.passed && !skippedBlocks ? 'PASS' : 'FAIL';
    const skipNote = report.summary.checksSkipped ? `, ${report.summary.checksSkipped} skipped` : '';
    console.log(`[audit-original-remake] ${badge} (${report.summary.checksPassed}/${report.summary.checksTotal} checks passed${skipNote}, ${report.summary.totalFindings} blocking findings)`);
    for (const check of report.checks) {
      const mark = check.skipped ? '⚠' : (check.passed ? '✔' : '✖');
      console.log(`  ${mark} ${check.id}: ${check.findings.length} finding(s) ${JSON.stringify(check.metrics)}`);
    }
    if (skippedBlocks) {
      console.error('[audit-original-remake] Blocked: one or more required pillars were skipped (install sharp or pass --allow-skipped).');
    }
    if (opts.outMd) console.log(`  → Written Markdown report: ${path.resolve(opts.outMd)}`);
    if (opts.outJson) console.log(`  → Written JSON report: ${path.resolve(opts.outJson)}`);
  }

  if (!report.passed || skippedBlocks) {
    process.exitCode = 1;
  }
}

function isExecutedDirectly() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(__filename);
  } catch {
    return path.resolve(process.argv[1]) === __filename;
  }
}

if (isExecutedDirectly()) {
  main().catch(error => {
    console.error(`[audit-original-remake] ERROR: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  });
}

import { downloadGameFile } from '../gameDownload';
/**
 * Builds real packages in the browser from the game's own files:
 *  - prefers `/motion-api/games/:id/export` for platform zips so workspace library assets
 *    (`/motion-api/assets/.../media`) and Studio play URLs are rewritten into `_shared-assets/...`
 *    and bundled cleanly;
 *  - falls back to `/files` + `/play/:path` or `/play/index.html` inlining when `/export` is
 *    unavailable (404/405/501), never silently falling back on 413 or server export errors;
 *  - wraps TapTap H5 zips inside one top-level folder (TapTap rejects index.html at the root);
 *  - splits inline scripts into files for Xiaohongshu;
 *  - builds playable ads per network (store button rewritten to the network CTA, network files added).
 * Every check result is measured on the file the user downloads.
 */
import { TAPTAP_ZIP_LIMIT } from '../../../../shared/taptap-publish';
import { fetchHostedChannelPackage } from './hostedChannelPackage';
import { getGameFetch } from '../../gameHostBoundary/api';
import { parse, type Literal, type Node } from 'acorn';
import {
  buildMiniGameAdsConfig,
  buildMiniGameBridgeScript,
  countConfiguredMiniGameUnits,
  injectMiniGameBridgeHtml,
  MINIGAME_ADS_CONFIG_FILE, MINIGAME_BRIDGE_SCRIPT_FILE,
} from '../../../../shared/game-sdk/minigame-bridge';
import {
  buildOpenPaaSAdsConfig,
  buildOpenPaaSBridgeScript,
  injectOpenPaaSBridgeHtml,
  OPENPAAS_ADS_CONFIG_FILE, OPENPAAS_BRIDGE_SCRIPT_FILE,
  type OpenPaaSExportUnits,
} from '../../../../shared/game-sdk/openpaas-bridge';
import {
  classifyOpenPaaSRuntime3Port,
  countConfiguredOpenPaaSUnits,
  inspectOpenPaaSMainJs,
  inspectOpenPaaSPortGraph,
  isModuleScriptForPath,
  OPENPAAS_IGNORED_ENTRY_RE,
  OPENPAAS_PORT_PREFIX_RE,
  openPaaSRuntime3Check,
  parseOpenPaaSSmokePassed,
  restoreOpenPaaSVfsRequires,
  type OpenPaaSMainJsInspection,
  type OpenPaaSRuntime3Status,
} from '../../../../shared/game-sdk/openpaas-port';
import type { GameAdPlacement } from '../../../../shared/game-sdk/schema';
import { hasExecutableBridgeScript } from '../../../../packages/opengame-sdk/src/bridges/common';

export {
  classifyOpenPaaSRuntime3Port,
  inspectOpenPaaSMainJs,
  type OpenPaaSMainJsInspection,
  type OpenPaaSRuntime3Status,
};
import {
  buildPlaygamaBridgeConfig,
  buildPlaygamaOpenGameBridgeScript,
  findNonAsciiPlaygamaPaths,
  findPlaygamaExternalHosts,
  hasOrderedPlaygamaBridgeScripts,
  hasPlaygamaAdHooks,
  injectPlaygamaBridgeHtml,
  isValidJsonObject,
  resolvePlaygamaInterstitialDelay,
  stripPlaygamaExternalSocialMeta,
  PLAYGAMA_ADAPTER_SCRIPT_FILE,
  PLAYGAMA_BRIDGE_CONFIG_FILE,
  PLAYGAMA_MAX_ARCHIVE_MB,
} from '../../../../shared/game-sdk/playgama-bridge';
import { playableNetwork, type PlayableNetwork } from './playableNetworks';
import {
  buildCrazyGamesPackageFromLoaded,
  CRAZYGAMES_INITIAL_LIMIT_MB,
  CRAZYGAMES_STUDIO_EXPORT_LIMIT_MB,
  CRAZYGAMES_TOTAL_LIMIT_MB,
} from './crazygamesPackage';

export type GamePackageTarget = 'itch' | 'douyin' | 'douyin-minigame' | 'xiaohongshu' | 'taptap' | 'taptap-store' | 'playgama' | 'crazygames' | 'openpaas' | 'playable';

export interface GamePackageCheck {
  /** English source key. */
  label: string;
  /** English source key, translated with `vars`. */
  value: string;
  vars?: Record<string, string | number>;
  /** Actionable recovery hint shown when this check fails (English source key). */
  fix?: string;
  fixVars?: Record<string, string | number>;
  tone: 'ok' | 'warn' | 'fail';
  /** Shown under a ready package as something the user must act on when uploading (failures are always shown). */
  notice?: boolean;
}

export interface GamePackageResult {
  fileName: string;
  bytes: number;
  limitBytes?: number;
  checks: GamePackageCheck[];
  blob: Blob;
}

export interface LoadedGameHtml {
  html: string;
  /** Local files that were inlined. */
  inlined: number;
  /** Local references that could not be read. */
  missing: string[];
}

// ---- Zip (store, no compression) ----

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i += 1) crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** Zip archive with stored (uncompressed) entries and UTF-8 names. */
export function zipStore(files: Array<{ name: string; data: Uint8Array | string }>): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder();
  const entries = files.map(file => {
    const name = encoder.encode(file.name);
    const data = typeof file.data === 'string' ? encoder.encode(file.data) : file.data;
    return { name, data, crc: crc32(data) };
  });
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const DOS_DATE = (0 << 9) | (1 << 5) | 1; // 1980-01-01
  for (const entry of entries) {
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true);
    local.setUint16(8, 0, true);
    local.setUint16(10, 0, true);
    local.setUint16(12, DOS_DATE, true);
    local.setUint32(14, entry.crc, true);
    local.setUint32(18, entry.data.length, true);
    local.setUint32(22, entry.data.length, true);
    local.setUint16(26, entry.name.length, true);
    local.setUint16(28, 0, true);
    chunks.push(new Uint8Array(local.buffer), entry.name, entry.data);
    const dir = new DataView(new ArrayBuffer(46));
    dir.setUint32(0, 0x02014b50, true);
    dir.setUint16(4, 20, true);
    dir.setUint16(6, 20, true);
    dir.setUint16(8, 0x0800, true);
    dir.setUint16(10, 0, true);
    dir.setUint16(12, 0, true);
    dir.setUint16(14, DOS_DATE, true);
    dir.setUint32(16, entry.crc, true);
    dir.setUint32(20, entry.data.length, true);
    dir.setUint32(24, entry.data.length, true);
    dir.setUint16(28, entry.name.length, true);
    dir.setUint32(42, offset, true);
    central.push(new Uint8Array(dir.buffer), entry.name);
    offset += 30 + entry.name.length + entry.data.length;
  }
  const centralSize = central.reduce((sum, part) => sum + part.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  const parts = [...chunks, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(new ArrayBuffer(parts.reduce((sum, part) => sum + part.length, 0)));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

const ALREADY_COMPRESSED_EXT = /\.(?:png|jpe?g|webp|gif|avif|mp3|ogg|m4a|aac|mp4|webm|woff2|zip|gz|br)$/i;
const DEFLATE_MIN_BYTES = 128;

async function deflateRaw(bytes: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream !== 'function') return null;
  try {
    const stream = new CompressionStream('deflate-raw');
    const writer = stream.writable.getWriter();
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    void writer.write(copy).then(() => writer.close(), () => {});
    const chunks: Uint8Array[] = [];
    const reader = stream.readable.getReader();
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.byteLength;
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.byteLength; }
    return out;
  } catch {
    return null;
  }
}

async function decompressStream(bytes: Uint8Array, format: 'deflate-raw' | 'gzip'): Promise<Uint8Array> {
  if (typeof DecompressionStream !== 'function') {
    throw new Error(`Cannot decompress ${format} stream (DecompressionStream unavailable)`);
  }
  const stream = new DecompressionStream(format);
  const writer = stream.writable.getWriter();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  let writeError: unknown;
  const writePromise = writer.write(copy).then(() => writer.close()).catch(err => {
    writeError = err;
  });
  const chunks: Uint8Array[] = [];
  const reader = stream.readable.getReader();
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
  }
  await writePromise;
  if (writeError !== undefined) throw writeError;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.byteLength; }
  return out;
}

async function inflateRaw(bytes: Uint8Array): Promise<Uint8Array> {
  return decompressStream(bytes, 'deflate-raw');
}

/**
 * Reads a standard (non-ZIP64) ZIP archive containing stored (method 0) or Deflate (method 8)
 * entries via its End of Central Directory and Central Directory headers, verifying CRC-32 and
 * rejecting path-traversal entry names.
 */
export async function unzipArchive(bytes: Uint8Array): Promise<Map<string, Uint8Array>> {
  if (bytes.byteLength < 22) throw new Error('Invalid ZIP archive: file is truncated');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const minEocd = Math.max(0, bytes.byteLength - 22 - 0xffff);
  let eocdOffset = -1;
  for (let pos = bytes.byteLength - 22; pos >= minEocd; pos -= 1) {
    if (view.getUint32(pos, true) !== 0x06054b50) continue;
    const commentLen = view.getUint16(pos + 20, true);
    if (pos + 22 + commentLen === bytes.byteLength) {
      eocdOffset = pos;
      break;
    }
  }
  if (eocdOffset < 0) throw new Error('Invalid ZIP archive: missing end-of-central-directory record');

  const diskNumber = view.getUint16(eocdOffset + 4, true);
  const cdStartDisk = view.getUint16(eocdOffset + 6, true);
  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  if (diskNumber !== 0 || cdStartDisk !== 0) {
    throw new Error('Invalid ZIP archive: multi-disk archives are not supported');
  }
  if (totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    throw new Error('Invalid ZIP archive: ZIP64 archives are not supported');
  }
  if (cdOffset + cdSize > eocdOffset) {
    throw new Error('Invalid ZIP archive: central directory exceeds archive bounds');
  }

  const decoder = new TextDecoder('utf-8');
  const files = new Map<string, Uint8Array>();
  let cdPos = cdOffset;
  const cdEnd = cdOffset + cdSize;
  for (let i = 0; i < totalEntries; i += 1) {
    if (cdPos + 46 > cdEnd || view.getUint32(cdPos, true) !== 0x02014b50) {
      throw new Error('Invalid ZIP archive: malformed central directory entry');
    }
    const flags = view.getUint16(cdPos + 8, true);
    if (flags & 0x0001) throw new Error('Invalid ZIP archive: encrypted entries are not supported');
    const method = view.getUint16(cdPos + 10, true);
    const expectedCrc = view.getUint32(cdPos + 16, true);
    const compSize = view.getUint32(cdPos + 20, true);
    const uncompSize = view.getUint32(cdPos + 24, true);
    const nameLen = view.getUint16(cdPos + 28, true);
    const extraLen = view.getUint16(cdPos + 30, true);
    const commentLen = view.getUint16(cdPos + 32, true);
    const localOffset = view.getUint32(cdPos + 42, true);
    const nextCdPos = cdPos + 46 + nameLen + extraLen + commentLen;
    if (nextCdPos > cdEnd) throw new Error('Invalid ZIP archive: central directory entry exceeds bounds');

    const rawName = decoder.decode(bytes.subarray(cdPos + 46, cdPos + 46 + nameLen));
    cdPos = nextCdPos;
    if (rawName.includes('\0')) throw new Error(`Invalid ZIP archive: unsafe entry name "${rawName}"`);
    const normalized = rawName.replace(/\\/g, '/').replace(/^(?:\.\/|\/)+/, '');
    if (!normalized || normalized.endsWith('/')) continue;
    if (normalized.split('/').some(seg => !seg || seg === '.' || seg === '..')) {
      throw new Error(`Invalid ZIP archive: unsafe entry path "${rawName}"`);
    }

    if (localOffset + 30 > cdOffset || view.getUint32(localOffset, true) !== 0x04034b50) {
      throw new Error(`Invalid ZIP archive: missing local file header for "${normalized}"`);
    }
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > cdOffset) {
      throw new Error(`Invalid ZIP archive: entry data out of bounds for "${normalized}"`);
    }
    const compressed = bytes.subarray(dataStart, dataEnd);
    let data: Uint8Array;
    if (method === 0) {
      data = compressed.slice();
    } else if (method === 8) {
      data = await inflateRaw(compressed);
    } else {
      throw new Error(`Invalid ZIP archive: unsupported compression method ${method} for "${normalized}"`);
    }
    if (data.byteLength !== uncompSize) {
      throw new Error(`Invalid ZIP archive: size mismatch for "${normalized}"`);
    }
    if (crc32(data) !== expectedCrc) {
      throw new Error(`Invalid ZIP archive: CRC mismatch for "${normalized}"`);
    }
    files.set(normalized, data);
  }
  return files;
}

/** Zip archive using Deflate (method 8) when CompressionStream is available and shrinks the file, falling back to store (method 0). */
export async function zipDeflate(files: Array<{ name: string; data: Uint8Array | string }>): Promise<Uint8Array<ArrayBuffer>> {
  const encoder = new TextEncoder();
  const prepared: Array<{ name: Uint8Array; method: number; crc: number; compressed: Uint8Array; rawSize: number }> = [];
  for (const file of files) {
    const name = encoder.encode(file.name);
    const raw = typeof file.data === 'string' ? encoder.encode(file.data) : file.data;
    const crc = crc32(raw);
    let method = 0;
    let payload = raw;
    if (!ALREADY_COMPRESSED_EXT.test(file.name) && raw.byteLength > DEFLATE_MIN_BYTES) {
      const deflated = await deflateRaw(raw);
      if (deflated && deflated.byteLength < raw.byteLength) {
        method = 8;
        payload = deflated;
      }
    }
    prepared.push({ name, method, crc, compressed: payload, rawSize: raw.byteLength });
  }
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const DOS_DATE = (0 << 9) | (1 << 5) | 1; // 1980-01-01
  for (const entry of prepared) {
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true);
    local.setUint16(8, entry.method, true);
    local.setUint16(10, 0, true);
    local.setUint16(12, DOS_DATE, true);
    local.setUint32(14, entry.crc, true);
    local.setUint32(18, entry.compressed.byteLength, true);
    local.setUint32(22, entry.rawSize, true);
    local.setUint16(26, entry.name.byteLength, true);
    local.setUint16(28, 0, true);
    chunks.push(new Uint8Array(local.buffer), entry.name, entry.compressed);
    const dir = new DataView(new ArrayBuffer(46));
    dir.setUint32(0, 0x02014b50, true);
    dir.setUint16(4, 20, true);
    dir.setUint16(6, 20, true);
    dir.setUint16(8, 0x0800, true);
    dir.setUint16(10, entry.method, true);
    dir.setUint16(12, 0, true);
    dir.setUint16(14, DOS_DATE, true);
    dir.setUint32(16, entry.crc, true);
    dir.setUint32(20, entry.compressed.byteLength, true);
    dir.setUint32(24, entry.rawSize, true);
    dir.setUint16(28, entry.name.byteLength, true);
    dir.setUint32(42, offset, true);
    central.push(new Uint8Array(dir.buffer), entry.name);
    offset += 30 + entry.name.byteLength + entry.compressed.byteLength;
  }
  const centralSize = central.reduce((sum, part) => sum + part.byteLength, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, prepared.length, true);
  end.setUint16(10, prepared.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  const parts = [...chunks, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(new ArrayBuffer(parts.reduce((sum, part) => sum + part.byteLength, 0)));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.byteLength; }
  return out;
}

// ---- Reading the game ----

const ASSET_REF = /(["'`(])((?:\.{1,2}\/)*[\w\-.]+(?:\/[\w\-.]+)*\.(?:png|jpe?g|gif|webp|svg|mp3|ogg|wav|m4a|json|woff2?|ttf|otf)(?:\?[^"'`()\s]*)?)(["'`)])/gi;
const MODULE_DATA_PREFIX = 'data:text/javascript;base64,';

/** Parse syntax, not text: comments, strings, regexes and template text are not imports. */
function moduleReferences(source: string): Array<{ start: number; end: number; ref: string }> {
  let program: Node;
  // A file that is not JavaScript (or uses syntax acorn does not know) keeps its text; it has no imports to follow.
  try { program = parse(source, { ecmaVersion: 'latest', sourceType: 'module' }); } catch { return []; }
  const pending: Node[] = [program];
  const refs: Array<{ start: number; end: number; ref: string }> = [];
  while (pending.length) {
    const node = pending.pop()!;
    if (['ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration', 'ImportExpression'].includes(node.type)) {
      const literal = (node as Node & { source?: Literal }).source;
      if (literal?.type === 'Literal' && typeof literal.value === 'string') refs.push({ start: literal.start, end: literal.end, ref: literal.value });
    }
    for (const value of Object.values(node)) {
      const children = Array.isArray(value) ? value : [value];
      for (const child of children) if (child && typeof child === 'object' && typeof child.type === 'string') pending.push(child as Node);
    }
  }
  return refs.sort((a, b) => b.start - a.start);
}

/** Where `import.meta.url` appears; `new URL('./x.png', import.meta.url)` also names a file next to the module. */
function importMetaUrlUses(source: string): Array<{ start: number; end: number; asset?: string }> {
  let program: Node;
  try { program = parse(source, { ecmaVersion: 'latest', sourceType: 'module' }); } catch { return []; }
  type Loose = Node & { object?: Loose; meta?: { name?: string }; property?: { name?: string }; computed?: boolean; callee?: Loose & { name?: string }; arguments?: Loose[]; value?: unknown };
  const isMetaUrl = (node?: Loose) => node?.type === 'MemberExpression' && !node.computed && node.object?.type === 'MetaProperty'
    && node.object.meta?.name === 'import' && node.property?.name === 'url';
  const uses: Array<{ start: number; end: number; asset?: string }> = [];
  const pending: Loose[] = [program as Loose];
  while (pending.length) {
    const node = pending.pop()!;
    const [first, second] = node.arguments ?? [];
    if (node.type === 'NewExpression' && node.callee?.type === 'Identifier' && node.callee.name === 'URL'
      && first?.type === 'Literal' && typeof first.value === 'string' && isMetaUrl(second) && node.arguments!.length === 2) {
      uses.push({ start: node.start, end: node.end, asset: first.value });
      continue;
    }
    if (isMetaUrl(node)) { uses.push({ start: node.start, end: node.end }); continue; }
    for (const value of Object.values(node)) {
      const children = Array.isArray(value) ? value : [value];
      for (const child of children) if (child && typeof child === 'object' && typeof child.type === 'string') pending.push(child as Loose);
    }
  }
  return uses.sort((a, b) => b.start - a.start);
}

const JSON_MODULE_DATA_PREFIX = 'data:application/json;base64,';

/** Where string and template text sit in a module, so paths written in comments are not treated as files. */
function stringRanges(source: string): Array<[number, number]> | null {
  let program: Node;
  try { program = parse(source, { ecmaVersion: 'latest', sourceType: 'module' }); } catch { return null; }
  const ranges: Array<[number, number]> = [];
  const pending: Node[] = [program];
  while (pending.length) {
    const node = pending.pop()!;
    if ((node.type === 'Literal' && typeof (node as Literal).value === 'string') || node.type === 'TemplateElement') ranges.push([node.start, node.end]);
    for (const value of Object.values(node)) {
      const children = Array.isArray(value) ? value : [value];
      for (const child of children) if (child && typeof child === 'object' && typeof child.type === 'string') pending.push(child as Node);
    }
  }
  return ranges;
}

function encodeModule(source: string, id: string, json = false): string {
  // Distinct source URLs remain distinct modules even when their contents are identical.
  return (json ? JSON_MODULE_DATA_PREFIX : MODULE_DATA_PREFIX) + bytesToBase64(new TextEncoder().encode(source)) + `#${encodeURIComponent(id)}`;
}

function isJsonModuleUri(uri: string) { return uri.startsWith(JSON_MODULE_DATA_PREFIX); }

function decodeModule(uri: string): string {
  const prefix = isJsonModuleUri(uri) ? JSON_MODULE_DATA_PREFIX : MODULE_DATA_PREFIX;
  return new TextDecoder().decode(Uint8Array.from(atob(uri.slice(prefix.length).split('#')[0]), char => char.charCodeAt(0)));
}

/** Keep playable rewrites/checks aware of code that now lives inside data URLs. */
function mapEmbeddedModules(html: string, transform: (source: string) => string): string {
  return html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi, (tag, attrs: string, content: string) => {
    if (!/\bdata-game-package-modules(?:\s|=|$)/.test(attrs)) return tag;
    const map = JSON.parse(content) as { imports: Record<string, string> };
    for (const [id, uri] of Object.entries(map.imports)) if (!isJsonModuleUri(uri)) map.imports[id] = encodeModule(transform(decodeModule(uri)), id);
    return `<script${attrs}>${JSON.stringify(map)}</script>`;
  });
}

const EXCLUDED_GAME_PATH = /^(?:publish|trailer|design|wechat-minigame|openpaas-minigame|assets\/playtests|assets-raw)(?:\/|$)|^game\.json$/i;
interface LoadedOpenPaaSPort {
  files: Map<string, Uint8Array>;
  missing: string[];
  smokePassed: boolean;
}

async function loadOpenPaaSPortDirectory(gameId: string, fetchImpl: typeof fetch): Promise<LoadedOpenPaaSPort | null> {
  const listRes = await fetchImpl(`/motion-api/games/${encodeURIComponent(gameId)}/files`, { cache: 'no-store' }).catch(() => null);
  if (!listRes?.ok) return null;
  let payload: unknown;
  try { payload = await listRes.json(); } catch { return null; }
  const listed = (payload as { files?: unknown })?.files;
  if (!Array.isArray(listed)) return null;
  const listedRevision = typeof (payload as { revision?: unknown })?.revision === 'string'
    ? (payload as { revision: string }).revision.trim()
    : '';

  const targets: Array<{ full: string; rel: string }> = [];
  for (const item of listed) {
    const full = typeof item === 'object' && item && typeof (item as { path?: unknown }).path === 'string'
      ? (item as { path: string }).path
      : '';
    const match = OPENPAAS_PORT_PREFIX_RE.exec(full);
    if (!match) continue;
    const rel = match[1].replace(/^\/+/, '');
    if (!rel || rel.split('/').includes('..')) continue;
    const lower = rel.toLowerCase();
    if (lower === 'port-report.json') {
      targets.push({ full, rel: 'port-report.json' });
      continue;
    }
    if (OPENPAAS_IGNORED_ENTRY_RE.test(rel)) continue;
    if (lower === OPENPAAS_BRIDGE_SCRIPT_FILE || lower === OPENPAAS_ADS_CONFIG_FILE) continue;
    targets.push({ full, rel });
  }
  // Require a root `main.js` inside `openpaas-minigame/` so stale reports or leftover assets
  // cannot shadow a valid dual-runtime root `main.js`.
  if (!targets.some(item => item.rel === 'main.js')) return null;

  const base = `/motion-api/games/${encodeURIComponent(gameId)}/play/`;
  const files = new Map<string, Uint8Array>();
  const missing: string[] = [];
  const CONCURRENCY = 16;
  let cursor = 0;

  const worker = async () => {
    while (cursor < targets.length) {
      const next = targets[cursor++];
      try {
        const res = await fetchImpl(atRevision(`${base}${encodeGameRelPath(next.full)}`, listedRevision || undefined), { cache: 'no-store' });
        if (!res.ok) { missing.push(next.full); continue; }
        files.set(next.rel, new Uint8Array(await res.arrayBuffer()));
      } catch {
        missing.push(next.full);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, targets.length) }, () => worker()));

  const decoder = new TextDecoder('utf-8');
  const reportBytes = files.get('port-report.json');
  for (const rel of [...files.keys()]) {
    if (OPENPAAS_IGNORED_ENTRY_RE.test(rel)) files.delete(rel);
  }
  const smokePassed = parseOpenPaaSSmokePassed(reportBytes, files, decoder);
  return { files, missing, smokePassed };
}

const PART_FILE_RE = /^(.*)\.part(\d+)$/;
const CHUNK_MAP_RE = /\bvar\s+MAP\s*=\s*(\{[^;\n]*\})\s*;/;

function parseChunkMap(html: string): Record<string, string[]> {
  const match = CHUNK_MAP_RE.exec(html);
  if (!match) return {};
  try {
    const parsed = JSON.parse(match[1]) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, string[]> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (Array.isArray(value) && value.every(item => typeof item === 'string')) out[key] = value;
    }
    return out;
  } catch {
    return {};
  }
}

function clearChunkMapInHtml(html: string): string {
  return html.replace(CHUNK_MAP_RE, 'var MAP={};');
}

function concatBytes(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.byteLength; }
  return out;
}

/** Reassembles split `.part0` / `.part1` template files back into their real file paths. */
export function reassemblePartFiles(entries: Map<string, Uint8Array>): number {
  const groups = new Map<string, Array<{ index: number; key: string; bytes: Uint8Array }>>();
  for (const [key, bytes] of entries) {
    const match = PART_FILE_RE.exec(key);
    if (!match) continue;
    const base = match[1];
    const index = Number(match[2]);
    const list = groups.get(base) ?? [];
    list.push({ index, key, bytes });
    groups.set(base, list);
  }
  let reassembled = 0;
  for (const [base, parts] of groups) {
    parts.sort((a, b) => a.index - b.index);
    entries.set(base, concatBytes(parts.map(part => part.bytes)));
    for (const part of parts) entries.delete(part.key);
    reassembled += 1;
  }
  if (reassembled > 0 && entries.has('index.html')) {
    const html = new TextDecoder('utf-8').decode(entries.get('index.html')!);
    entries.set('index.html', new TextEncoder().encode(clearChunkMapInHtml(html)));
  }
  return reassembled;
}

function encodeGameRelPath(relative: string): string {
  return relative.split('/').map(segment => encodeURIComponent(segment)).join('/');
}

function isLocal(ref: string | null): ref is string {
  return Boolean(ref) && !/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(ref!);
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

function loadError(file: string, status: number) {
  if (status === 403) return new Error(`Access denied while reading ${file} (403). Sign in with the account that owns this game.`);
  if (status === 404) return new Error(`Game file or revision not found: ${file} (404). Restore the file or select an available revision and retry.`);
  return new Error(`Could not read ${file} (${status}).`);
}

function atRevision(url: string, revision?: string) {
  if (!revision) return url;
  const target = new URL(url, location.origin);
  target.searchParams.set('revision', revision);
  return url.startsWith('/') ? target.pathname + target.search : target.toString();
}

type LoaderArgs = [revision?: string, fetchImpl?: typeof fetch] | [fetchImpl?: typeof fetch, revision?: string];

export function gameReader(gameId: string, ...[first, second]: LoaderArgs) {
  const base = `/motion-api/games/${encodeURIComponent(gameId)}`;
  let pinnedRevision = typeof first === 'string' ? first : typeof second === 'string' ? second : undefined;
  const fetchImpl = typeof first === 'function' ? first : typeof second === 'function' ? second : getGameFetch()!;
  const play = new URL(base + '/play/', location.origin);
  const readAsset = async (ref: string) => {
    const url = new URL(ref, play);
    if (url.origin !== play.origin || !url.pathname.startsWith(play.pathname)) {
      throw new Error(`File is outside the game directory: ${ref}`);
    }
    return fetchImpl(atRevision(url.pathname + url.search, pinnedRevision), { cache: 'no-store' });
  };
  async function inventory(): Promise<Array<{ path: string; bytes: number }>> {
    const response = await fetchImpl(atRevision(base + '/files', pinnedRevision), { cache: 'no-store' });
    if (!response.ok) throw loadError('game directory', response.status);
    const payload = (await response.json()) as { files: Array<{ path: string; bytes: number }>; revision?: string };
    if (!pinnedRevision && typeof payload.revision === 'string' && payload.revision.trim()) {
      pinnedRevision = payload.revision.trim();
    }
    return payload.files;
  }
  async function readFile(path: string) {
    const response = await readAsset(path.split('/').map(encodeURIComponent).join('/'));
    if (!response.ok) throw loadError(path, response.status);
    return response;
  }
  return { inventory, readAsset, readFile };
}

/** TapTap requires one top-level folder. Count its UTF-8 names and both ZIP headers for every entry. */
export async function buildTaptapPackage(gameId: string, slug: string, revision?: string): Promise<GamePackageResult> {
  const reader = gameReader(gameId, revision);
  const files = (await reader.inventory()).filter(file =>
    !EXCLUDED_GAME_PATH.test(file.path)
    && !file.path.split('/').some(part => part.startsWith('.')));
  if (!files.some(file => file.path === 'index.html')) throw loadError('index.html', 404);
  if (files.length > 65535) throw new Error('Too many files for a ZIP. Remove unused game assets and retry.');
  const encoder = new TextEncoder();
  const folder = slug.replace(/[^a-z0-9-]/gi, '-') || 'game';
  let size = files.reduce((total, file) => total + 76 + 2 * encoder.encode(folder + '/' + file.path).length, 22);
  const checkSize = (bytes: number) => {
    if (bytes > TAPTAP_ZIP_LIMIT) throw new Error('The H5 package exceeds 64 MiB. Compress large game assets and retry.');
  };
  checkSize(files.reduce((total, file) => total + file.bytes, size));
  const entries = [];
  for (const file of files) {
    const response = await reader.readFile(file.path);
    checkSize(size + Number(response.headers.get('Content-Length') || 0));
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    const stream = response.body?.getReader();
    if (stream) {
      try {
        for (;;) {
          const { done, value } = await stream.read();
          if (done) break;
          size += value.length;
          checkSize(size);
          chunks.push(new Uint8Array(value));
        }
      } finally {
        await stream.cancel();
      }
    }
    const data = new Uint8Array(await new Blob(chunks).arrayBuffer());
    entries.push({ name: folder + '/' + file.path, data });
  }
  const data = zipStore(entries);
  return { fileName: folder + '-taptap.zip', bytes: data.length, limitBytes: TAPTAP_ZIP_LIMIT,
    checks: [{ label: 'Package size', value: '{size}', vars: { size: formatBytes(data.length) }, tone: 'ok' }],
    blob: new Blob([data], { type: 'application/zip' }) };
}

export function gamePackageFetch(gameId: string, ...[first, second]: LoaderArgs): typeof fetch {
  const revision = typeof first === 'string' ? first : typeof second === 'string' ? second : undefined;
  const read = typeof first === 'function' ? first : typeof second === 'function' ? second : getGameFetch()!;
  if (!revision) return read;
  const root = '/motion-api/games/' + encodeURIComponent(gameId) + '/';
  return async (input, init) => {
    const url = new URL(String(input), location.origin);
    if (url.origin !== location.origin || !url.pathname.startsWith(root)) {
      throw new Error('File is outside the game directory: ' + url.pathname);
    }
    return read(atRevision(String(input), revision), init);
  };
}

/** Reads the game's index.html and inlines the local files it references (including stitched `.partN` chunks). */
export async function loadGameHtml(gameId: string, ...args: LoaderArgs): Promise<LoadedGameHtml> {
  const fetchImpl = gamePackageFetch(gameId, ...args);
  const base = `/motion-api/games/${encodeURIComponent(gameId)}/play/`;
  const res = await fetchImpl(`${base}index.html`, { cache: 'no-store' });
  if (!res.ok) {
    if (res.status === 403 || res.status === 404) throw loadError('index.html', res.status);
    throw new Error(`Could not read the game (${res.status})`);
  }
  const source = await res.text();
  const chunkMap = parseChunkMap(source);
  const pageUrl = new URL(`${base}index.html`, location.origin);
  const directoryUrl = new URL('.', pageUrl).href;
  const missing = new Set<string>();
  let inlined = 0;

  const isExcludedGameUrl = (targetUrl: URL): boolean => {
    if (!targetUrl.href.startsWith(directoryUrl)) return false;
    const rawRel = targetUrl.href.slice(directoryUrl.length).split('?')[0] ?? '';
    let decodedRel = rawRel;
    try { decodedRel = decodeURIComponent(rawRel); } catch { /* keep raw */ }
    const normalizedRel = decodedRel.replace(/\\/g, '/').replace(/^\/+/, '');
    return EXCLUDED_GAME_PATH.test(normalizedRel);
  };

  const readChunkedBytes = async (ref: string): Promise<{ bytes: Uint8Array; type: string } | 'excluded' | null> => {
    const normalized = ref.replace(/^\.\//, '');
    const parts = chunkMap[ref] ?? chunkMap[normalized] ?? chunkMap[`./${normalized}`];
    if (!parts?.length) return null;
    const dir = normalized.includes('/') ? normalized.slice(0, normalized.lastIndexOf('/') + 1) : '';
    const buffers: Uint8Array[] = [];
    for (const part of parts) {
      const partUrl = new URL(`${dir}${part}`, new URL(base, location.origin));
      if (!partUrl.href.startsWith(directoryUrl) || isExcludedGameUrl(partUrl)) return 'excluded';
      const partRes = await fetchImpl(partUrl.toString());
      if (!partRes.ok) return null;
      buffers.push(new Uint8Array(await partRes.arrayBuffer()));
    }
    const type = normalized.endsWith('.json')
      ? 'application/json'
      : normalized.endsWith('.svg')
        ? 'image/svg+xml'
        : normalized.endsWith('.mp3')
          ? 'audio/mpeg'
          : normalized.endsWith('.wav')
            ? 'audio/wav'
            : 'application/octet-stream';
    return { bytes: concatBytes(buffers), type };
  };

  const fileName = (url: URL) => url.href.startsWith(directoryUrl) ? url.href.slice(directoryUrl.length) : url.href;
  const reads = new Map<string, Promise<Response | null>>();
  const read = (url: URL) => {
    // Fragments do not participate in HTTP requests; queries do.
    const request = new URL(url);
    request.hash = '';
    let result = reads.get(request.href);
    if (!result) {
      result = (async () => {
        try {
          if (isExcludedGameUrl(request)) {
            missing.add(fileName(request));
            return null;
          }
          const chunked = await readChunkedBytes(fileName(request));
          if (chunked === 'excluded') {
            missing.add(fileName(request));
            return null;
          }
          let file: Response;
          if (chunked) {
            file = new Response(new Uint8Array(chunked.bytes), { headers: { 'content-type': chunked.type } });
          } else {
            const response = await fetchImpl(request.href);
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            // Buffer once so modules and assets shared by multiple references can reuse the response.
            file = new Response(await response.arrayBuffer(), { headers: response.headers });
          }
          inlined += 1;
          return file;
        } catch {
          missing.add(fileName(request));
          return null;
        }
      })();
      reads.set(request.href, result);
    }
    return result;
  };
  const readText = async (ref: string) => (await read(new URL(ref, pageUrl)))?.clone().text() ?? null;
  const readDataUri = async (ref: string) => {
    const file = (await read(new URL(ref, pageUrl)))?.clone();
    if (!file) return null;
    const type = file.headers.get('content-type')?.split(';')[0] || 'application/octet-stream';
    return `data:${type};base64,${bytesToBase64(new Uint8Array(await file.arrayBuffer()))}`;
  };
  const inlineAssets = async (text: string, context: 'module' | 'html' | 'text' = 'text') => {
    // Only string literals count in JavaScript; an unparseable file keeps the plain-text fallback.
    const ranges = context === 'module' ? stringRanges(text) : null;
    // Script bodies are handled before serialization, so their comments must not be scanned again.
    const scripts = context === 'html' ? [...text.matchAll(/<script\b([^>]*)>[\s\S]*?<\/script\s*>/gi)].filter(script => {
      const type = /\btype\s*=\s*["']([^"']*)["']/i.exec(script[1])?.[1];
      return !type || /^(?:module|(?:text|application)\/javascript)$/i.test(type);
    }) : [];
    const matches = [...text.matchAll(ASSET_REF)].filter(match => (!ranges
      || ranges.some(([start, end]) => match.index! >= start - 1 && match.index! + match[0].length <= end + 1))
      && !scripts.some(script => match.index! >= script.index! && match.index! < script.index! + script[0].length));
    for (const match of matches.reverse()) {
      const uri = await readDataUri(match[2]);
      if (uri) text = text.slice(0, match.index) + match[1] + uri + match[3] + text.slice(match.index! + match[0].length);
    }
    return text;
  };

  const doc = new DOMParser().parseFromString(source, 'text/html');
  // Reserve identities before walking dependencies so cycles and shared imports keep native ESM semantics.
  let prefix = '@openmotion/game-package/';
  while (source.includes(prefix)) prefix += '_';
  const modules = new Map<string, { id: string; source: string; json: boolean }>();
  // The game's own import maps decide what a specifier means before any file is read.
  const gameMaps = Array.from(doc.querySelectorAll('script[type="importmap"]')).flatMap(script => {
    try { return [JSON.parse(script.textContent || '{}') as { imports?: Record<string, string>; scopes?: Record<string, Record<string, string>> }]; } catch { return []; }
  });
  const mapKey = (key: string) => /^(?:\.{1,2}\/|\/)/.test(key) ? new URL(key, pageUrl).href : key;
  const lookup = (table: Record<string, string> | undefined, specifiers: string[]) => {
    if (!table) return null;
    let prefix: [number, string] | null = null;
    for (const [rawKey, target] of Object.entries(table)) {
      const key = mapKey(rawKey);
      for (const specifier of specifiers) {
        if (specifier === key) return target;
        if (key.endsWith('/') && specifier.startsWith(key) && (!prefix || key.length > prefix[0])) prefix = [key.length, target + specifier.slice(key.length)];
      }
    }
    return prefix?.[1] ?? null;
  };
  const resolveMapped = (ref: string, parent: URL) => {
    const specifiers = /^(?:\.{1,2}\/|\/)/.test(ref) ? [ref, new URL(ref, parent).href] : [ref];
    for (const map of gameMaps) {
      const scopes = Object.entries(map.scopes ?? {}).map(([scope, table]) => [new URL(scope, pageUrl).href, table] as const).sort((a, b) => b[0].length - a[0].length);
      for (const [scope, table] of scopes) if (parent.href.startsWith(scope)) { const target = lookup(table, specifiers); if (target != null) return target; }
      const target = lookup(map.imports, specifiers);
      if (target != null) return target;
    }
    return null;
  };
  const rewriteModule = async (text: string, parent: URL): Promise<string> => {
    for (const { start, end, ref } of moduleReferences(text)) {
      // Map first: a name such as '#logic' is only meaningful through the game's import map.
      const relative = isLocal(ref) && /^(?:\.{1,2}\/|\/)/.test(ref);
      const mapped = resolveMapped(ref, parent);
      // An unmapped bare name still resolves through the game's top-level imports at runtime.
      if (!relative && mapped == null) continue;
      // A mapped data: or remote target is already loadable as is; a local one is bundled like any module.
      const replacement = mapped != null && !isLocal(mapped) ? mapped : await addModule(new URL(mapped ?? ref, mapped != null ? pageUrl : parent));
      text = text.slice(0, start) + JSON.stringify(replacement) + text.slice(end);
    }
    // Keep import.meta.url a valid base that points where the file sat relative to the page.
    const metaUrl = `new URL(${JSON.stringify(fileName(parent))}, document.baseURI).href`;
    for (const { start, end, asset } of importMetaUrlUses(text)) {
      // A file named next to the module is read from the module's directory, not the page's.
      // Directories ('.', './levels/') only need a base; scripts are not resources to embed.
      const file = asset != null && isLocal(asset) && /[^/.]\.[a-z0-9]+(?:[?#].*)?$/i.test(asset) && !/\.m?js(?:[?#].*)?$/i.test(asset);
      const target = asset != null ? new URL(asset, parent) : null;
      const uri = file && target ? await readDataUri(target.href).then(data => data && data + target.hash) : null;
      const replacement = uri ? `new URL(${JSON.stringify(uri)})` : asset != null ? `new URL(${JSON.stringify(asset)}, ${metaUrl})` : `(${metaUrl})`;
      text = text.slice(0, start) + replacement + text.slice(end);
    }
    // Resource strings such as image.src load against the page, not the module file.
    return inlineAssets(text, 'module');
  };
  const addModule = async (url: URL): Promise<string> => {
    const existing = modules.get(url.href);
    if (existing) return existing.id;
    const module = { id: `${prefix}${modules.size + 1}`, source: '', json: /\.json$/i.test(url.pathname) };
    modules.set(url.href, module);
    const text = await readText(url.href);
    // Missing files still get an identity so failed exports remain structurally inspectable.
    module.source = text == null ? '' : module.json ? text : await rewriteModule(text, url);
    return module.id;
  };
  for (const script of Array.from(doc.querySelectorAll('script'))) {
    const src = script.getAttribute('src');
    const type = script.getAttribute('type')?.toLowerCase();
    if (type === 'module') {
      if (src && !isLocal(src)) continue;
      script.textContent = src
        ? `import ${JSON.stringify(await addModule(new URL(src, pageUrl)))};`
        : (await rewriteModule(script.textContent ?? '', pageUrl)).replace(/<\/script/gi, '<\\/script');
      script.removeAttribute('src');
      continue;
    }
    if (src && !isLocal(src)) continue;
    if (!src && type && !/^(?:text|application)\/javascript$/.test(type)) continue;
    const text = src ? await readText(src) : script.textContent ?? '';
    if (text == null) continue;
    script.removeAttribute('src');
    script.textContent = (await inlineAssets(text, 'module')).replace(/<\/script/gi, '<\\/script');
  }
  for (const link of Array.from(doc.querySelectorAll('link[rel~="stylesheet"][href]'))) {
    const href = link.getAttribute('href');
    if (!isLocal(href)) continue;
    const css = await readText(href);
    if (css == null) continue;
    const style = doc.createElement('style');
    style.textContent = css;
    link.replaceWith(style);
  }
  for (const element of Array.from(doc.querySelectorAll('img[src], audio[src], video[src], source[src], link[rel~="icon"][href]'))) {
    const attr = element.hasAttribute('src') ? 'src' : 'href';
    const ref = element.getAttribute(attr);
    if (!isLocal(ref)) continue;
    const uri = await readDataUri(ref);
    if (uri) element.setAttribute(attr, uri);
  }
  if (modules.size) {
    const map = doc.createElement('script');
    map.type = 'importmap';
    map.setAttribute('data-game-package-modules', '');
    map.textContent = JSON.stringify({ imports: Object.fromEntries([...modules.values()].map(module => [module.id, encodeModule(module.source, module.id, module.json)])) });
    // Import maps must precede every module entry, including entries in <head>.
    doc.head.prepend(map);
  }
  const html = await inlineAssets(`<!DOCTYPE html>\n${doc.documentElement.outerHTML}`, 'html');
  return { html, inlined, missing: [...missing] };
}

export interface LoadedGameDirectory {
  files: Map<string, Uint8Array>;
  html: string;
  fileCount: number;
  missing: string[];
}

const OFFLINE_EXPORT_HELPER_SIGNATURES: Record<string, readonly string[]> = {
  'serve.mjs': ["import http from 'node:http';", "console.log('Game server running at ' + url);"],
  'start-mac.command': ['#!/bin/bash', 'node serve.mjs --open', 'python3 -m http.server 8765'],
  'start-windows.bat': ['@echo off', 'node serve.mjs --open', 'py -m http.server 8765'],
  'play-readme.txt': ['Play this game locally\n======================\nBrowsers block ES modules', 'double-click Start-Mac.command'],
};

const STUDIO_TEXT_FILE_RE = /\.(?:html?|css|m?js|cjs|json|svg|webmanifest)$/i;
const JS_TEXT_FILE_RE = /\.(?:m?js|cjs)$/i;
const UNRESOLVED_STUDIO_URL_RE = /(?<![A-Za-z0-9._:/-])(?:https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?)?\/(?:motion-api|api)\/(?:assets\/(?:[A-Za-z0-9_-]+|\$\{[^}]+\})\/versions\/(?:[A-Za-z0-9_-]+|\$\{[^}]+\})\/(?:file|media)(?:\?(?:\$\{[^}]+\}|[^"'`\s)\\<>])*)?|games\/(?:[^/"'`\s)\\<>]+)\/play\/(?:\$\{[^}]+\}|[^"'`\s)\\<>])+)/g;

/**
 * Parses JS (as ES module, falling back to classic script) to find string/template literal ranges
 * plus comment ranges so unresolved-URL checks catch interpolated template URLs while ignoring comments.
 */
function jsLiteralAndCommentRanges(source: string): { literals: Array<[number, number]>; comments: Array<[number, number]> } | null {
  const comments: Array<[number, number]> = [];
  const parseWith = (sourceType: 'module' | 'script') => {
    comments.length = 0;
    return parse(source, {
      ecmaVersion: 'latest',
      sourceType,
      onComment: (_isBlock, _text, start, end) => { comments.push([start, end]); },
    });
  };
  let program: Node;
  try { program = parseWith('module'); } catch {
    try { program = parseWith('script'); } catch { return null; }
  }
  const literals: Array<[number, number]> = [];
  const pending: Node[] = [program];
  while (pending.length) {
    const node = pending.pop()!;
    if ((node.type === 'Literal' && typeof (node as Literal).value === 'string') || node.type === 'TemplateLiteral') {
      literals.push([node.start, node.end]);
    }
    for (const value of Object.values(node)) {
      const children = Array.isArray(value) ? value : [value];
      for (const child of children) if (child && typeof child === 'object' && typeof child.type === 'string') pending.push(child as Node);
    }
  }
  return { literals, comments };
}

/**
 * Scans packaged text files for Studio-local URLs (`/motion-api/assets/.../media`,
 * `/api/assets/.../media`, `/motion-api/games/.../play/...`) that would fail after upload.
 */
export function findUnresolvedStudioUrls(entries: Iterable<{ name: string; data: Uint8Array | string }>): string[] {
  const decoder = new TextDecoder('utf-8');
  const found = new Set<string>();
  for (const entry of entries) {
    if (!STUDIO_TEXT_FILE_RE.test(entry.name)) continue;
    const text = typeof entry.data === 'string' ? entry.data : decoder.decode(entry.data);
    UNRESOLVED_STUDIO_URL_RE.lastIndex = 0;
    const matches = [...text.matchAll(UNRESOLVED_STUDIO_URL_RE)];
    if (!matches.length) continue;
    const parsed = JS_TEXT_FILE_RE.test(entry.name) ? jsLiteralAndCommentRanges(text) : null;
    for (const match of matches) {
      const start = match.index!;
      const end = start + match[0].length;
      if (parsed) {
        const inLiteral = parsed.literals.some(([s, e]) => start >= s && end <= e);
        const inComment = parsed.comments.some(([s, e]) => start < e && end > s);
        if (!inLiteral || inComment) continue;
      }
      found.add(match[0]);
    }
  }
  return [...found];
}

interface VfsPackManifest {
  packs: Array<[name: string, bytes: number, compressed: number, tier: number]>;
  dirs: string[];
  entries: Array<[dirIdx: number, fileName: string, packIdx: number, offset: number, length: number, mimeIdx: number]>;
}

export interface VfsPackedEntry {
  name: string;
  data: Uint8Array;
}

/**
 * Reads entries packed inside `_om_packs/p*.ompack` (generated by `/export` when a game has >40 files)
 * using `_om_packs/vfs.js`. Validates manifest structure, referenced packs, and entry slices rather than
 * silently swallowing manifest mismatches.
 */
export async function readVfsPackedEntries(
  files: ReadonlyMap<string, Uint8Array>,
  filter?: (relPath: string) => boolean,
): Promise<VfsPackedEntry[]> {
  const vfsBytes = files.get('_om_packs/vfs.js');
  if (!vfsBytes) return [];
  const decoder = new TextDecoder('utf-8');
  const vfsSource = decoder.decode(vfsBytes);
  const manifestMatch = /\bvar V=(\{[\s\S]*?\});\s*\n?\s*var P=V\.packs\b/.exec(vfsSource);
  if (!manifestMatch) {
    throw new Error('Malformed VFS manifest in _om_packs/vfs.js');
  }
  let manifest: VfsPackManifest;
  try {
    manifest = JSON.parse(manifestMatch[1]) as VfsPackManifest;
  } catch (error) {
    throw new Error(`Invalid VFS manifest JSON in _om_packs/vfs.js: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!Array.isArray(manifest?.packs) || !Array.isArray(manifest?.dirs) || !Array.isArray(manifest?.entries)) {
    throw new Error('Invalid VFS manifest structure in _om_packs/vfs.js');
  }

  const wantedEntries: Array<{ name: string; packIdx: number; offset: number; length: number }> = [];
  const neededPacks = new Set<number>();
  for (const entry of manifest.entries) {
    if (!Array.isArray(entry) || entry.length < 5) {
      throw new Error('Invalid VFS manifest entry tuple in _om_packs/vfs.js');
    }
    const [dirIdx, fileName, packIdx, offset, length] = entry;
    if (
      typeof dirIdx !== 'number'
      || !Number.isInteger(dirIdx)
      || dirIdx < 0
      || dirIdx >= manifest.dirs.length
      || typeof fileName !== 'string'
      || !fileName
      || typeof packIdx !== 'number'
      || !Number.isInteger(packIdx)
      || packIdx < 0
      || packIdx >= manifest.packs.length
      || typeof offset !== 'number'
      || typeof length !== 'number'
      || offset < 0
      || length < 0
    ) {
      throw new Error(`Invalid VFS entry metadata for ${String(fileName)}`);
    }
    const dir = manifest.dirs[dirIdx];
    const relPath = dir ? `${dir}/${fileName}` : fileName;
    if (filter && !filter(relPath)) continue;
    wantedEntries.push({ name: relPath, packIdx, offset, length });
    neededPacks.add(packIdx);
  }
  if (!wantedEntries.length) return [];

  const decodedPacks = new Map<number, Uint8Array>();
  for (const packIdx of neededPacks) {
    const packMeta = manifest.packs[packIdx];
    if (!Array.isArray(packMeta) || typeof packMeta[0] !== 'string' || !packMeta[0]) {
      throw new Error(`Invalid VFS pack metadata at index ${packIdx}`);
    }
    const [packName, , compressed] = packMeta;
    const rawPack = files.get(`_om_packs/${packName}`);
    if (!rawPack) {
      throw new Error(`Missing VFS pack _om_packs/${packName}`);
    }
    decodedPacks.set(packIdx, compressed ? await decompressStream(rawPack, 'gzip') : rawPack);
  }

  const out: VfsPackedEntry[] = [];
  for (const item of wantedEntries) {
    const pack = decodedPacks.get(item.packIdx)!;
    if (item.offset + item.length > pack.byteLength) {
      throw new Error(`VFS entry "${item.name}" exceeds pack ${item.packIdx} bounds`);
    }
    out.push({ name: item.name, data: pack.subarray(item.offset, item.offset + item.length) });
  }
  return out;
}

/**
 * Inspects text files packed inside `_om_packs/p*.ompack` (generated by `/export` when a game has
 * >40 files) so unresolved Studio asset/play URLs inside packed JSON/SVG/JS assets cannot bypass preflight.
 */
async function findUnresolvedStudioUrlsInVfsPacks(files: ReadonlyMap<string, Uint8Array>): Promise<string[]> {
  try {
    const scanEntries = await readVfsPackedEntries(files, relPath => STUDIO_TEXT_FILE_RE.test(relPath));
    return findUnresolvedStudioUrls(scanEntries);
  } catch (error) {
    // Fail loudly when actual `.ompack` payloads exist alongside an unreadable VFS manifest;
    // a stub `_om_packs/vfs.js` without pack blobs has no packed entries to scan.
    const hasPackFiles = [...files.keys()].some(name => name.startsWith('_om_packs/') && name.endsWith('.ompack'));
    if (hasPackFiles) throw error;
    return [];
  }
}

/** Thrown when `/motion-api/games/:id/export` rejects a bundle over Studio's 64 MiB export cap (HTTP 413). */
export class GameExportTooLargeError extends Error {
  readonly status = 413;
  readonly limitBytes = CRAZYGAMES_STUDIO_EXPORT_LIMIT_MB * 1024 * 1024;
  constructor(message: string) {
    super(message);
    this.name = 'GameExportTooLargeError';
  }
}

async function readErrorMessage(res: Response): Promise<string | null> {
  try {
    const contentType = res.headers.get('content-type') ?? '';
    if (!contentType.includes('json')) return null;
    const payload = await res.json() as { error?: unknown };
    return typeof payload?.error === 'string' && payload.error.trim() ? payload.error.trim() : null;
  } catch {
    return null;
  }
}

async function listGameOwnedPaths(gameId: string, fetchImpl: typeof fetch): Promise<Set<string> | null> {
  const listRes = await fetchImpl(`/motion-api/games/${encodeURIComponent(gameId)}/files`, { cache: 'no-store' }).catch(() => null);
  if (!listRes?.ok) return null;
  try {
    const payload = await listRes.json() as { files?: unknown };
    if (!Array.isArray(payload?.files)) return null;
    const owned = new Set<string>();
    for (const item of payload.files) {
      if (typeof item === 'object' && item && typeof (item as { path?: unknown }).path === 'string') {
        const normalized = (item as { path: string }).path.replace(/\\/g, '/').replace(/^(?:\.\/|\/)+/, '');
        if (normalized) owned.add(normalized.toLowerCase());
      }
    }
    return owned;
  } catch {
    return null;
  }
}

/**
 * Loads the self-contained game export via `/motion-api/games/:id/export`, where the server
 * resolves workspace library assets (`/motion-api/assets/.../media`) into `_shared-assets/...`
 * and rewrites same-project Studio play URLs into relative paths.
 *
 * - Strips export-injected offline-play helpers (`serve.mjs`, `Start-Mac.command`,
 *   `Start-Windows.bat`, `PLAY-README.txt`) unless the game itself owns a non-generated file at
 *   that path in `/files`.
 * - Returns `null` only when `/export` is genuinely absent (`405`/`501`, non-JSON/empty `404` from
 *   legacy mocks, or `404` `"Unknown game endpoint"`), so legacy mocks can fall back to
 *   `loadGameDirectory` / `loadGameHtml`.
 * - Throws on `413` (>64 MiB, or >`PLAYGAMA_MAX_ARCHIVE_MB` for Playgama), `GAME_NOT_FOUND` / server-side
 *   `ENOENT` `404`, and all other non-OK export responses so packaging never silently falls back to raw
 *   files with broken Studio URLs.
 */
export async function loadGameExport(
  gameId: string,
  fetchImpl: typeof fetch = getGameFetch()!,
  options: { target?: GamePackageTarget; bundle?: 'default' | 'es2017' } = {},
): Promise<LoadedGameDirectory | null> {
  const isPlaygama = options.target === 'playgama';
  const params = new URLSearchParams();
  if (isPlaygama) params.set('target', 'playgama');
  if (options.bundle === 'es2017') params.set('bundle', 'es2017');
  const qs = params.toString();
  const query = qs ? `?${qs}` : '';
  const limitMb = isPlaygama ? PLAYGAMA_MAX_ARCHIVE_MB : 64;
  const res = await fetchImpl(`/motion-api/games/${encodeURIComponent(gameId)}/export${query}`, { cache: 'no-store' });
  if (res.status === 405 || res.status === 501) return null;
  if (res.status === 404) {
    const detail = await readErrorMessage(res);
    if (!detail || /^unknown game endpoint$/i.test(detail)) return null;
    throw new Error(detail);
  }
  if (res.status === 413) {
    const detail = await readErrorMessage(res);
    throw new GameExportTooLargeError(detail
      ? `${detail}. Compress large images, audio, or 3D models first.`
      : `Game export exceeds ${limitMb} MiB limit. Compress large images, audio, or 3D models first.`);
  }
  if (!res.ok) {
    const detail = await readErrorMessage(res);
    throw new Error(detail || `Could not export the game (${res.status})`);
  }

  const archiveBytes = new Uint8Array(await res.arrayBuffer());
  const files = await unzipArchive(archiveBytes);
  const ownedPaths = await listGameOwnedPaths(gameId, fetchImpl);
  const decoder = new TextDecoder('utf-8');

  for (const rel of [...files.keys()]) {
    if (EXCLUDED_GAME_PATH.test(rel)) {
      files.delete(rel);
      continue;
    }
    const lower = rel.toLowerCase();
    const signatures = OFFLINE_EXPORT_HELPER_SIGNATURES[lower];
    if (!signatures) continue;
    const isGeneratedHelper = () => {
      const text = decoder.decode(files.get(rel)!);
      return signatures.every(sig => text.includes(sig));
    };
    if (ownedPaths !== null) {
      if (!ownedPaths.has(lower) || isGeneratedHelper()) files.delete(rel);
    } else if (isGeneratedHelper()) {
      files.delete(rel);
    }
  }

  if (!files.has('index.html')) {
    throw new Error('Game export is missing index.html');
  }

  // Keep VFS-packed games intact: their chunk map references entries packed inside `_om_packs/`.
  const hasVfs = files.has('_om_packs/vfs.js');
  if (!hasVfs) {
    reassemblePartFiles(files);
  }
  const missing = hasVfs ? await findUnresolvedStudioUrlsInVfsPacks(files) : [];
  const html = decoder.decode(files.get('index.html')!);
  return { files, html, fileCount: files.size, missing };
}

/**
 * Loads the complete playable directory via `/motion-api/games/:id/files` + `/play/:path`,
 * reassembling `.partN` chunks so multi-file Cocos / Three.js games package completely intact.
 * Returns `null` when the file-inventory endpoint is unavailable so callers can fall back to `loadGameHtml`.
 */
export async function loadGameDirectory(gameId: string, ...args: LoaderArgs): Promise<LoadedGameDirectory | null> {
  const fetchImpl = gamePackageFetch(gameId, ...args);
  const listRes = await fetchImpl(`/motion-api/games/${encodeURIComponent(gameId)}/files`, { cache: 'no-store' }).catch(() => null);
  if (listRes && !listRes.ok && args.some(value => typeof value === 'string')) throw loadError('game directory', listRes.status);
  if (!listRes?.ok) return null;
  let payload: unknown;
  try { payload = await listRes.json(); } catch { return null; }
  const listed = (payload as { files?: unknown })?.files;
  if (!Array.isArray(listed)) return null;
  const listedRevision = typeof (payload as { revision?: unknown })?.revision === 'string'
    ? (payload as { revision: string }).revision.trim()
    : '';
  const paths = listed
    .map(item => (typeof item === 'object' && item && typeof (item as { path?: unknown }).path === 'string' ? (item as { path: string }).path : ''))
    .filter(rel => Boolean(rel) && !EXCLUDED_GAME_PATH.test(rel));
  if (!paths.includes('index.html')) return null;

  const base = `/motion-api/games/${encodeURIComponent(gameId)}/play/`;
  const files = new Map<string, Uint8Array>();
  const missing: string[] = [];
  const CONCURRENCY = 16;
  let cursor = 0;

  const worker = async () => {
    while (cursor < paths.length) {
      const rel = paths[cursor++];
      try {
        const res = await fetchImpl(atRevision(`${base}${encodeGameRelPath(rel)}`, listedRevision || undefined), { cache: 'no-store' });
        if (!res.ok) { missing.push(rel); continue; }
        files.set(rel, new Uint8Array(await res.arrayBuffer()));
      } catch {
        missing.push(rel);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, paths.length) }, () => worker()));
  if (!files.has('index.html')) return null;

  reassemblePartFiles(files);
  const html = new TextDecoder('utf-8').decode(files.get('index.html')!);
  return { files, html, fileCount: files.size, missing };
}

// ---- Playable ads ----

export interface PlayableBuildInput {
  html: string;
  network: PlayableNetwork;
  ios?: string;
  android?: string;
  orientation?: 'portrait' | 'landscape';
  /** Text of the download button added when the game has no store button of its own. */
  buttonText: string;
}

export interface PlayableRewrite {
  html: string;
  /** openStore / window.open calls routed to the network CTA. */
  rewrites: number;
  injectedButton: boolean;
}

const MRAID_REQUIRED = new Set(['mraid', 'applovin', 'liftoff']);
const GOOGLE_EXIT_API = 'https://tpc.googlesyndication.com/pagead/gadgets/html5/api/exitapi.js';

function escapeHtml(text: string) {
  return text.replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char]!));
}

/** Routes the game's store button to the network CTA and adds the files the network asks for. */
export function rewritePlayableHtml(input: PlayableBuildInput): PlayableRewrite {
  const { network } = input;
  let rewrites = 0;
  const rewriteCalls = (source: string) => source
    .replace(/\bfunction\s+openStore\s*\(/g, () => { rewrites += 1; return 'function __omGameOpenStore('; })
    .replace(/\bwindow\.open\s*\(/g, () => { rewrites += 1; return 'window.__omCta('; });
  const rewriteModuleCalls = (source: string) => {
    let program: Node;
    try { program = parse(source, { ecmaVersion: 'latest', sourceType: 'module' }); } catch { return source; }
    const bodies: Node[] = [];
    const pending: Node[] = [program];
    while (pending.length) {
      const node = pending.pop()!;
      if (node.type === 'FunctionDeclaration' && (node as Node & { id?: { name: string } }).id?.name === 'openStore') {
        bodies.push((node as Node & { body: Node }).body);
        continue;
      }
      for (const value of Object.values(node)) {
        for (const child of Array.isArray(value) ? value : [value]) {
          if (child && typeof child === 'object' && typeof child.type === 'string') pending.push(child as Node);
        }
      }
    }
    // Keep the binding, export and async modifier intact for callers in other modules.
    for (const body of bodies.sort((a, b) => b.start - a.start)) {
      rewrites += 1;
      source = source.slice(0, body.start) + '{return window.__omCta();}' + source.slice(body.end);
    }
    return source.replace(/\bwindow\.open\s*\(/g, () => { rewrites += 1; return 'window.__omCta('; });
  };
  let html = mapEmbeddedModules(input.html, rewriteModuleCalls)
    .split(/(<script\b[^>]*>[\s\S]*?<\/script\s*>)/gi)
    .map(fragment => {
      const script = /^<script\b([^>]*)>([\s\S]*?)<\/script\s*>$/i.exec(fragment);
      if (!script) return rewriteCalls(fragment);
      const [, attrs, content] = script;
      if (/\btype\s*=\s*["']module["']/i.test(attrs)) return `<script${attrs}>${rewriteModuleCalls(content)}</script>`;
      if (/\btype\s*=\s*["']importmap["']/i.test(attrs)) return fragment;
      return `<script${attrs}>${rewriteCalls(content)}</script>`;
    }).join('');

  const store = JSON.stringify({ ios: input.ios ?? '', android: input.android ?? '' }).replace(/</g, '\\u003c');
  const shim = `<script>(function(){var s=${store};window.__omStoreUrl=function(){return /android/i.test(navigator.userAgent)?(s.android||s.ios):(s.ios||s.android)};window.__omCta=function(){var url=window.__omStoreUrl();try{${network.ctaCode}}catch(e){}window.__omCtaCount=(window.__omCtaCount||0)+1;};window.openStore=function(){window.__omCta();};})();</script>`;
  const headParts: string[] = [];
  if (MRAID_REQUIRED.has(network.id)) headParts.push('<script src="mraid.js"></script>');
  if (network.id === 'google') {
    headParts.push(`<meta name="ad.orientation" content="${input.orientation ?? 'portrait'}">`);
    headParts.push(`<script type="text/javascript" src="${GOOGLE_EXIT_API}"></script>`);
  }
  headParts.push(shim);
  html = /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, match => `${match}${headParts.join('')}`) : `${headParts.join('')}${html}`;

  const injectedButton = rewrites === 0;
  if (injectedButton) {
    const button = `<button id="om-cta" type="button" style="position:fixed;left:50%;transform:translateX(-50%);bottom:max(48px,calc(env(safe-area-inset-bottom) + 36px));z-index:2147483647;min-height:44px;padding:12px 28px;border:0;border-radius:24px;font-weight:700" onclick="window.__omCta()">${escapeHtml(input.buttonText)}</button>`;
    html = /<\/body>/i.test(html) ? html.replace(/<\/body>/i, `${button}</body>`) : `${html}${button}`;
  }
  return { html, rewrites, injectedButton };
}

function externalHosts(html: string, allowed: string[], extraTexts: string[] = []): string[] {
  const hosts = new Set<string>();
  const addUrl = (raw: string) => {
    if (allowed.includes(raw)) return;
    try { hosts.add(new URL(raw).host); } catch { hosts.add(raw); }
  };
  for (const match of html.matchAll(/\b(?:src|href)\s*=\s*["'](https?:\/\/[^"']+)["']/gi)) {
    addUrl(match[1]);
  }
  for (const text of [html, ...extraTexts]) {
    for (const match of text.matchAll(/url\(\s*["']?(https?:\/\/[^"')\s]+)["']?\s*\)/gi)) {
      addUrl(match[1]);
    }
    for (const match of text.matchAll(/\b(?:import|export)\s*(?:[^;\n]*\bfrom\s*)?["'](https?:\/\/[^"']+)["']/gi)) {
      addUrl(match[1]);
    }
    for (const match of text.matchAll(/\bimport\s*\(\s*["'](https?:\/\/[^"']+)["']\s*\)/gi)) {
      addUrl(match[1]);
    }
  }
  return [...hosts];
}

export function buildPlayable(loaded: LoadedGameHtml, input: Omit<PlayableBuildInput, 'html' | 'network'> & { networkName: string; slug: string }): GamePackageResult {
  const network = playableNetwork(input.networkName);
  if (!network) throw new Error('Unknown ad network');
  const rewrite = rewritePlayableHtml({ ...input, html: loaded.html, network });
  const html = rewrite.html;
  let inspectedSource = html;
  mapEmbeddedModules(html, source => { inspectedSource += `\n${source}`; return source; });
  const zipped = network.id === 'google' || network.id === 'tiktok';
  const files: Array<{ name: string; data: string }> = [{ name: 'index.html', data: html }];
  if (network.id === 'tiktok') files.push({ name: 'config.json', data: JSON.stringify({ playable_orientation: input.orientation === 'landscape' ? 2 : 1, playable_languages: ['zh', 'en'] }) });
  const data = zipped ? zipStore(files) : new TextEncoder().encode(html);
  const limitBytes = network.limitMb * 1024 * 1024;
  const hasMraidScript = /<script[^>]+src=["'][^"']*mraid\.js["']/i.test(html);
  const checks: GamePackageCheck[] = [
    {
      label: 'Package size',
      value: '{size} of {limit} MB',
      vars: { size: formatBytes(data.length), limit: network.limitMb },
      ...(data.length > limitBytes
        ? {
          fix: 'Compress or remove large images, audio, or assets so the package stays under {limit} MB.',
          fixVars: { limit: network.limitMb },
        }
        : {}),
      tone: data.length <= limitBytes ? 'ok' : 'fail',
    },
    rewrite.injectedButton
      ? { label: 'Store button', value: 'The game had no store button; added one that calls {cta}', vars: { cta: network.cta }, tone: 'ok' }
      : { label: 'Store button', value: 'Routed {count} store call(s) to {cta}', vars: { count: rewrite.rewrites, cta: network.cta }, tone: 'ok' },
    { label: 'Store links', value: 'iOS: {ios} · Android: {android}', vars: { ios: input.ios || '—', android: input.android || '—' }, tone: input.ios && input.android ? 'ok' : 'warn' },
    loaded.missing.length
      ? {
        label: 'Local files',
        value: '{count} file(s) could not be read: {files}',
        vars: { count: loaded.missing.length, files: loaded.missing.join(', ') },
        fix: 'Restore the missing file(s) or fix broken relative paths in index.html, then rebuild.',
        tone: 'fail',
      }
      : { label: 'Local files', value: 'Inlined {count} file(s) into the package', vars: { count: loaded.inlined }, tone: 'ok' },
  ];
  const external = externalHosts(html, network.id === 'google' ? [GOOGLE_EXIT_API] : []);
  checks.push(external.length
    ? {
      label: 'External resources',
      value: 'Still loads from {hosts}',
      vars: { hosts: external.join(', ') },
      fix: 'Move external scripts, fonts, or images into local game files so the package runs offline.',
      tone: 'fail',
    }
    : { label: 'External resources', value: network.id === 'google' ? 'None besides exitapi.js' : 'None', tone: 'ok' });
  if (MRAID_REQUIRED.has(network.id)) {
    checks.push({
      label: 'mraid.js',
      value: hasMraidScript ? 'Added as the first script' : 'Missing',
      ...(!hasMraidScript ? { fix: 'Ensure index.html has a valid <head> tag and rebuild so mraid.js can be injected.' } : {}),
      tone: hasMraidScript ? 'ok' : 'fail',
    });
  } else {
    checks.push({
      label: 'mraid.js',
      value: hasMraidScript ? 'Present, but this network does not allow it' : 'Not included',
      ...(hasMraidScript ? { fix: 'Remove references to mraid.js from the game HTML so {network} accepts the package.', fixVars: { network: network.name } } : {}),
      tone: hasMraidScript ? 'fail' : 'ok',
    });
  }
  if (network.id === 'google') checks.push({ label: 'Google tags', value: 'Added ad.orientation and exitapi.js', tone: 'ok' });
  if (network.id === 'tiktok') {
    checks.push({ label: 'config.json', value: 'Included in the zip', tone: 'ok' });
    checks.push({ label: 'TikTok SDK', value: 'Not added; add it as the TikTok console asks', tone: 'warn' });
  }
  if (network.id === 'mintegral') {
    const hooks = ['gameReady', 'gameEnd', 'gameRetry'].filter(hook => !inspectedSource.includes(hook));
    checks.push(hooks.length
      ? { label: 'Mintegral hooks', value: 'Not called by the game: {hooks}', vars: { hooks: hooks.join(', ') }, tone: 'warn' }
      : { label: 'Mintegral hooks', value: 'gameReady, gameEnd and gameRetry are called', tone: 'ok' });
  }
  if (network.id === 'moloco') {
    const xhr = inspectedSource.includes('XMLHttpRequest');
    checks.push({
      label: 'XMLHttpRequest',
      value: xhr ? 'Found; Moloco does not allow it' : 'Not used',
      ...(xhr ? { fix: 'Remove XMLHttpRequest calls from the game code so Moloco accepts the package.' } : {}),
      tone: xhr ? 'fail' : 'ok',
    });
  }
  if (network.extra) checks.push({ label: 'Extra assets', value: '{asset} (upload it in the ad console)', vars: { asset: network.extra }, tone: 'warn' });
  const fileName = `${input.slug}-${network.id}.${zipped ? 'zip' : 'html'}`;
  return { fileName, bytes: data.length, limitBytes, checks, blob: new Blob([data], { type: zipped ? 'application/zip' : 'text/html' }) };
}

// ---- Platform zips ----

const XIAOHONGSHU_COMPRESS_LIMIT_MB = 8;
const XIAOHONGSHU_RECOMMENDED_MB = 2;
const XIAOHONGSHU_UNCOMPRESSED_LIMIT_MB = 30;
const XIAOHONGSHU_MAX_FILES = 500;
const XIAOHONGSHU_MAX_TEXT_FILE_BYTES = 2 * 1024 * 1024;
const XIAOHONGSHU_MAX_TOTAL_TEXT_BYTES = 5 * 1024 * 1024;
const XIAOHONGSHU_ALLOWED_EXT_RE = /\.(?:html|css|js|png|jpe?g|gif|webp|svg|woff2?|json)$/i;
const XIAOHONGSHU_TEXT_BUDGET_RE = /\.(?:html|css|js|json)$/i;

function readTagAttr(attrs: string, name: string): string | null {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const match = attrs.match(re);
  return match ? (match[1] ?? match[2] ?? match[3] ?? '') : null;
}

function splitUrlSuffix(raw: string): { pathPart: string; suffix: string } {
  const idx = raw.search(/[?#]/);
  return idx >= 0 ? { pathPart: raw.slice(0, idx), suffix: raw.slice(idx) } : { pathPart: raw, suffix: '' };
}

function resolveDirRelPath(fromFile: string, rawPath: string): string | null {
  const clean = rawPath.trim();
  if (!clean || !isLocal(clean)) return null;
  const fromParts = fromFile.split('/').slice(0, -1);
  const rawParts = (clean.startsWith('/') ? clean.slice(1) : [...fromParts, clean].join('/')).split('/');
  const out: string[] = [];
  for (const part of rawParts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (!out.length) return null;
      out.pop();
      continue;
    }
    try { out.push(decodeURIComponent(part)); } catch { out.push(part); }
  }
  return out.length ? out.join('/') : null;
}

function stripHtmlCommentsAndContainers(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<style\b[\s\S]*?<\/style\s*>/gi, '');
}

function countHtmlInlineHandlers(html: string): number {
  const cleaned = stripHtmlCommentsAndContainers(html);
  let count = 0;
  for (const tag of cleaned.matchAll(/<[a-zA-Z][^\s/>]*\s+((?:"[^"]*"|'[^']*'|[^>])*)\/?>/g)) {
    const attrs = tag[1] ?? '';
    for (const attr of attrs.matchAll(/([a-zA-Z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
      const name = attr[1];
      const value = attr[2] ?? attr[3] ?? attr[4] ?? '';
      if (/^on[a-z]/i.test(name)) count += 1;
      else if (/^(?:href|action|formaction|xlink:href)$/i.test(name) && /^\s*javascript:/i.test(value)) count += 1;
    }
  }
  return count;
}

function htmlScriptMatchesOutsideComments(html: string) {
  const commentRanges = [...html.matchAll(/<!--[\s\S]*?-->/g)].map(m => [m.index!, m.index! + m[0].length] as const);
  return [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)].filter(m => {
    const start = m.index ?? 0;
    return !commentRanges.some(([s, e]) => start >= s && start < e);
  });
}

/** Moves inline scripts into files, as Xiaohongshu Mini Tools require. */
export function splitInlineScripts(
  html: string,
  takenNames: ReadonlySet<string> = new Set(),
): { html: string; scripts: Array<{ name: string; data: string }>; inlineHandlers: number } {
  if (typeof DOMParser === 'undefined') {
    const scripts: Array<{ name: string; data: string }> = [];
    const used = new Set(takenNames);
    let seq = 1;
    let out = '';
    let cursor = 0;
    for (const match of htmlScriptMatchesOutsideComments(html)) {
      const start = match.index ?? 0;
      const end = start + match[0].length;
      const attrs = match[1] ?? '';
      if (readTagAttr(attrs, 'src') !== null) continue;
      const type = (readTagAttr(attrs, 'type') ?? '').trim().toLowerCase();
      if (type && !/^(?:text\/javascript|module|application\/javascript)$/i.test(type)) continue;
      let name = `script-${seq++}.js`;
      while (used.has(name)) name = `script-${seq++}.js`;
      used.add(name);
      scripts.push({ name, data: match[2] ?? '' });
      out += html.slice(cursor, start) + `<script${attrs} src="${name}"></script>`;
      cursor = end;
    }
    out += html.slice(cursor);
    return { html: out, scripts, inlineHandlers: countHtmlInlineHandlers(out) };
  }

  const doc = new DOMParser().parseFromString(html, 'text/html');
  const scripts: Array<{ name: string; data: string }> = [];
  const used = new Set(takenNames);
  let seq = 1;
  for (const script of Array.from(doc.querySelectorAll('script:not([src])'))) {
    const type = script.getAttribute('type');
    if (type && !/^(?:text\/javascript|module|application\/javascript)$/i.test(type)) continue;
    let name = `script-${seq++}.js`;
    while (used.has(name)) name = `script-${seq++}.js`;
    used.add(name);
    scripts.push({ name, data: script.textContent ?? '' });
    script.textContent = '';
    script.setAttribute('src', name);
  }
  const inlineHandlers = Array.from(doc.querySelectorAll('*')).reduce(
    (sum, element) => sum + element.getAttributeNames().filter(name => /^on/i.test(name)).length,
    0,
  );
  return { html: `<!DOCTYPE html>\n${doc.documentElement.outerHTML}`, scripts, inlineHandlers };
}

const PLATFORM_LIMIT_MB: Partial<Record<GamePackageTarget, number>> = { douyin: 8, 'douyin-minigame': 8, xiaohongshu: 8, playgama: PLAYGAMA_MAX_ARCHIVE_MB };

interface PlaygamaZipMeta {
  bridgeSdkOk: boolean;
  configValid: boolean;
  nonAsciiPaths: string[];
  externalHosts: string[];
  hasAdHooks: boolean;
}

function preparePlaygamaZipEntries(
  rawHtml: string,
  extraFiles: ReadonlyMap<string, Uint8Array | string>,
  metadata?: { gameId?: string; placements?: readonly GameAdPlacement[] } | Record<string, unknown>,
): { html: string; entries: Array<{ name: string; data: Uint8Array | string }>; meta: PlaygamaZipMeta } {
  const html = injectPlaygamaBridgeHtml(stripPlaygamaExternalSocialMeta(rawHtml));
  const entries: Array<{ name: string; data: Uint8Array | string }> = [{ name: 'index.html', data: html }];
  const decoder = new TextDecoder('utf-8');
  const adSources: string[] = [html];
  const textEntries: Array<{ name: string; content: string }> = [{ name: 'index.html', content: html }];
  let hasConfig = false;
  let configValid = true;
  let hasAdapter = false;
  let embeddedGameMeta: unknown;

  for (const [rel, raw] of extraFiles) {
    if (rel === 'index.html') continue;
    entries.push({ name: rel, data: raw });
    if (rel === PLAYGAMA_BRIDGE_CONFIG_FILE) {
      hasConfig = true;
      const cfgText = typeof raw === 'string' ? raw : decoder.decode(raw);
      configValid = isValidJsonObject(cfgText);
    } else if (rel === PLAYGAMA_ADAPTER_SCRIPT_FILE) {
      hasAdapter = true;
    } else if (rel === 'game.json') {
      try {
        embeddedGameMeta = JSON.parse(typeof raw === 'string' ? raw : decoder.decode(raw));
      } catch {
        embeddedGameMeta = undefined;
      }
    } else if (/\.(?:html?|css|m?js|cjs)$/i.test(rel)) {
      const decoded = typeof raw === 'string' ? raw : decoder.decode(raw);
      adSources.push(decoded);
      textEntries.push({ name: rel, content: decoded });
    }
  }

  if (!hasConfig) {
    const minimumDelayBetweenInterstitial = resolvePlaygamaInterstitialDelay(metadata)
      ?? resolvePlaygamaInterstitialDelay(embeddedGameMeta);
    entries.push({
      name: PLAYGAMA_BRIDGE_CONFIG_FILE,
      data: buildPlaygamaBridgeConfig({ minimumDelayBetweenInterstitial }),
    });
  }
  if (!hasAdapter) {
    const scopeId = metadata && typeof (metadata as { gameId?: unknown }).gameId === 'string'
      ? (metadata as { gameId: string }).gameId
      : embeddedGameMeta && typeof (embeddedGameMeta as { id?: unknown }).id === 'string'
        ? (embeddedGameMeta as { id: string }).id
        : undefined;
    entries.push({
      name: PLAYGAMA_ADAPTER_SCRIPT_FILE,
      data: buildPlaygamaOpenGameBridgeScript({
        gameId: scopeId,
        placements: metadata && (
          Array.isArray((metadata as { placements?: unknown }).placements)
          || Boolean((metadata as { ads?: unknown }).ads)
          || Boolean((metadata as { sdk?: unknown }).sdk)
        )
          ? metadata
          : embeddedGameMeta,
      }),
    });
    hasAdapter = true;
  }

  return {
    html,
    entries,
    meta: {
      bridgeSdkOk: hasOrderedPlaygamaBridgeScripts(html) && hasAdapter,
      configValid,
      nonAsciiPaths: findNonAsciiPlaygamaPaths(entries.map(e => e.name)),
      externalHosts: findPlaygamaExternalHosts(textEntries),
      hasAdHooks: hasPlaygamaAdHooks(adSources),
    },
  };
}

const XHS_PROTOCOL_RELATIVE_RE = /^\/\/((?:[a-z0-9-]+(?:\.[a-z0-9-]+)+|(?:\d{1,3}\.){3}\d{1,3}|\[[0-9a-f:.]+\]|localhost)(?::\d+)?)(?:[/?#]|$)/i;

function isXmlNamespaceUri(url: string): boolean {
  const lower = url.trim().toLowerCase().replace(/\/+$/, '');
  return lower === 'http://www.w3.org/2000/svg'
    || lower === 'https://www.w3.org/2000/svg'
    || lower === 'http://www.w3.org/1999/xlink'
    || lower === 'https://www.w3.org/1999/xlink'
    || lower === 'http://www.w3.org/xml/1998/namespace'
    || lower === 'https://www.w3.org/xml/1998/namespace'
    || lower === 'http://www.w3.org/2000/xmlns'
    || lower === 'https://www.w3.org/2000/xmlns'
    || lower === 'http://www.w3.org/1999/xhtml'
    || lower === 'https://www.w3.org/1999/xhtml'
    || lower === 'http://www.w3.org/1998/math/mathml'
    || lower === 'https://www.w3.org/1998/math/mathml'
    || lower.startsWith('http://www.w3.org/1999/02/22-rdf-syntax-ns')
    || lower.startsWith('http://www.w3.org/2000/01/rdf-schema')
    || lower.startsWith('http://purl.org/dc/')
    || lower.startsWith('http://ns.adobe.com/')
    || lower.startsWith('http://creativecommons.org/ns')
    || lower.startsWith('http://www.inkscape.org/namespaces/')
    || lower.startsWith('http://sodipodi.sourceforge.net/dtd/')
    || lower.startsWith('http://www.bohemiancoding.com/sketch/ns');
}

function extractRemoteHost(
  rawUrl: string,
  options: {
    allowWs?: boolean;
    ignoreXmlNamespaces?: boolean;
    allowBareSchemePrefix?: boolean;
    allowTemplateInterpolation?: boolean;
  } = {},
): string | null {
  const clean = rawUrl.trim();
  if (!clean) return null;
  const schemeRe = options.allowWs ? /^(?:https?|wss?):\/\//i : /^https?:\/\//i;
  let normalized: string | null = null;
  if (schemeRe.test(clean)) {
    if (options.allowBareSchemePrefix && /^(?:https?|wss?):\/\/$/i.test(clean)) {
      return clean.toLowerCase();
    }
    normalized = clean;
  } else if (clean.startsWith('//')) {
    if (options.allowBareSchemePrefix && clean === '//') {
      return '//';
    }
    if (XHS_PROTOCOL_RELATIVE_RE.test(clean)) {
      normalized = `https:${clean}`;
    }
  }
  if (!normalized) return null;
  if (options.ignoreXmlNamespaces && isXmlNamespaceUri(normalized)) return null;
  try {
    const parsed = new URL(normalized);
    return parsed.host || null;
  } catch {
    if (options.allowTemplateInterpolation && normalized.includes('${')) {
      const m = /^(?:https?|wss?):\/\/([^/?#\s"'`]+)/i.exec(normalized);
      return m?.[1] || null;
    }
    return null;
  }
}

function collectCssExternalHosts(
  css: string,
  hosts: Set<string>,
  options: { ignoreXmlNamespaces?: boolean } = {},
): void {
  const cleaned = css.replace(/\/\*[\s\S]*?\*\//g, ' ');
  for (const match of cleaned.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"'\s]+))\s*\)/gi)) {
    const raw = match[1] ?? match[2] ?? match[3] ?? '';
    const host = extractRemoteHost(raw, options);
    if (host) hosts.add(host);
  }
  for (const match of cleaned.matchAll(/@import\s+(?:"([^"]*)"|'([^']*)')/gi)) {
    const raw = match[1] ?? match[2] ?? '';
    const host = extractRemoteHost(raw, options);
    if (host) hosts.add(host);
  }
}

function collectJsonExternalHosts(jsonText: string, hosts: Set<string>): void {
  const visit = (value: unknown) => {
    if (typeof value === 'string') {
      const host = extractRemoteHost(value, { allowWs: true, ignoreXmlNamespaces: true });
      if (host) hosts.add(host);
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    if (value && typeof value === 'object') {
      for (const item of Object.values(value as Record<string, unknown>)) visit(item);
    }
  };
  try {
    visit(JSON.parse(jsonText));
  } catch {
    for (const match of jsonText.matchAll(/"((?:\\.|[^"\\])*)"/g)) {
      const raw = (match[1] ?? '').replace(/\\\//g, '/');
      const host = extractRemoteHost(raw, { allowWs: true, ignoreXmlNamespaces: true });
      if (host) hosts.add(host);
    }
  }
}

function inspectXiaohongshuJs(source: string): {
  es2017ScriptOk: boolean;
  hasModuleSyntax: boolean;
  usesDynamicEval: boolean;
  networkHosts: string[];
} {
  let hasModuleSyntax = false;
  let usesDynamicEval = false;
  let program: Node | null = null;
  let es2017ScriptOk = true;

  try {
    program = parse(source, { ecmaVersion: 2017, sourceType: 'script' });
  } catch {
    es2017ScriptOk = false;
    try {
      program = parse(source, { ecmaVersion: 2017, sourceType: 'module' });
      hasModuleSyntax = true;
    } catch {
      try {
        program = parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
      } catch {
        try {
          program = parse(source, { ecmaVersion: 'latest', sourceType: 'script' });
        } catch {
          program = null;
        }
      }
    }
  }

  const networkHosts = new Set<string>();

  if (program) {
    type AstNode = Node & {
      callee?: AstNode;
      object?: AstNode;
      property?: AstNode;
      computed?: boolean;
      arguments?: AstNode[];
      source?: AstNode;
      value?: unknown;
      name?: string;
      meta?: { name?: string };
      operator?: string;
      left?: AstNode;
      right?: AstNode;
      consequent?: AstNode;
      alternate?: AstNode;
      expressions?: AstNode[];
      quasis?: Array<AstNode & { value?: { cooked?: string | null; raw?: string } }>;
    };

    const memberPropName = (node?: AstNode): string | null => {
      if (!node || node.type !== 'MemberExpression') return null;
      if (!node.computed && node.property?.type === 'Identifier') return node.property.name ?? null;
      if (node.computed && node.property?.type === 'Literal' && typeof node.property.value === 'string') return node.property.value;
      return null;
    };

    const isGlobalReceiver = (node?: AstNode): boolean =>
      node?.type === 'Identifier' && (node.name === 'window' || node.name === 'globalThis' || node.name === 'self');

    const collectExprHosts = (
      expr: AstNode | undefined,
      allowWs: boolean,
      allowConcatPrefix = false,
    ): void => {
      if (!expr) return;
      if (expr.type === 'Literal' && typeof expr.value === 'string') {
        const host = extractRemoteHost(expr.value, { allowWs, allowBareSchemePrefix: allowConcatPrefix });
        if (host) networkHosts.add(host);
        return;
      }
      if (expr.type === 'TemplateLiteral') {
        const quasis = expr.quasis ?? [];
        const hasExpr = (expr.expressions?.length ?? 0) > 0;
        const first = quasis[0]?.value?.cooked ?? quasis[0]?.value?.raw ?? '';
        const direct = extractRemoteHost(first, { allowWs, allowBareSchemePrefix: hasExpr || allowConcatPrefix });
        if (direct) {
          networkHosts.add(direct);
          return;
        }
        if (hasExpr && first.trim()) {
          const trimmed = first.trim();
          if (trimmed.startsWith('//') && /^\/\/[a-z0-9._-]+$/i.test(trimmed)) {
            const joined = quasis.map(q => q.value?.cooked ?? q.value?.raw ?? '').join('${expr}');
            const host = extractRemoteHost(`https:${joined}`, { allowWs, allowTemplateInterpolation: true });
            if (host) networkHosts.add(host);
          } else if ((allowWs ? /^(?:https?|wss?):\/\//i : /^https?:\/\//i).test(trimmed)) {
            const joined = quasis.map(q => q.value?.cooked ?? q.value?.raw ?? '').join('${expr}');
            const host = extractRemoteHost(joined, { allowWs, allowTemplateInterpolation: true });
            if (host) networkHosts.add(host);
          }
        }
        return;
      }
      if (expr.type === 'BinaryExpression' && expr.operator === '+') {
        collectExprHosts(expr.left, allowWs, true);
        return;
      }
      if (expr.type === 'ConditionalExpression') {
        collectExprHosts(expr.consequent, allowWs, allowConcatPrefix);
        collectExprHosts(expr.alternate, allowWs, allowConcatPrefix);
        return;
      }
      if (expr.type === 'LogicalExpression') {
        collectExprHosts(expr.left, allowWs, allowConcatPrefix);
        collectExprHosts(expr.right, allowWs, allowConcatPrefix);
        return;
      }
      if (expr.type === 'SequenceExpression' && expr.expressions?.length) {
        collectExprHosts(expr.expressions[expr.expressions.length - 1], allowWs, allowConcatPrefix);
      }
    };

    const pending: AstNode[] = [program as AstNode];
    while (pending.length) {
      const node = pending.pop()!;
      if (
        node.type === 'ImportDeclaration'
        || node.type === 'ExportNamedDeclaration'
        || node.type === 'ExportDefaultDeclaration'
        || node.type === 'ExportAllDeclaration'
        || node.type === 'ImportExpression'
        || (node.type === 'MetaProperty' && node.meta?.name === 'import')
      ) {
        hasModuleSyntax = true;
        if (node.source) collectExprHosts(node.source, false);
      }
      if (
        (node.type === 'CallExpression' && node.callee?.type === 'Identifier' && (node.callee.name === 'eval' || node.callee.name === 'Function'))
        || (node.type === 'NewExpression' && node.callee?.type === 'Identifier' && node.callee.name === 'Function')
      ) {
        usesDynamicEval = true;
      }
      if (node.type === 'CallExpression' || node.type === 'NewExpression') {
        const args = node.arguments ?? [];
        const callee = node.callee;
        if (callee?.type === 'Identifier') {
          const fn = callee.name;
          if (node.type === 'CallExpression' && (fn === 'fetch' || fn === 'sendBeacon')) {
            collectExprHosts(args[0], false);
          } else if (fn === 'WebSocket') {
            collectExprHosts(args[0], true);
          } else if (fn === 'EventSource' || fn === 'Request') {
            collectExprHosts(args[0], false);
          } else if (node.type === 'NewExpression' && fn === 'URL') {
            collectExprHosts(args[0], true);
            collectExprHosts(args[1], true);
          } else if (node.type === 'CallExpression' && fn === 'importScripts') {
            for (const arg of args) collectExprHosts(arg, false);
          }
        } else if (callee?.type === 'MemberExpression') {
          const prop = memberPropName(callee);
          if (node.type === 'CallExpression' && prop === 'open' && args.length >= 2) {
            collectExprHosts(args[1], false);
          } else if (node.type === 'CallExpression' && prop === 'sendBeacon') {
            collectExprHosts(args[0], false);
          } else if (isGlobalReceiver(callee.object)) {
            if (node.type === 'CallExpression' && prop === 'fetch') {
              collectExprHosts(args[0], false);
            } else if (prop === 'WebSocket') {
              collectExprHosts(args[0], true);
            } else if (prop === 'EventSource' || prop === 'Request') {
              collectExprHosts(args[0], false);
            } else if (node.type === 'NewExpression' && prop === 'URL') {
              collectExprHosts(args[0], true);
              collectExprHosts(args[1], true);
            }
          }
        }
      }
      if (node.type === 'Literal' && typeof node.value === 'string' && /\burl\s*\(/i.test(node.value)) {
        collectCssExternalHosts(node.value, networkHosts, { ignoreXmlNamespaces: true });
      } else if (node.type === 'TemplateElement') {
        const txt = (node.value as { cooked?: string | null; raw?: string } | undefined)?.cooked
          ?? (node.value as { raw?: string } | undefined)?.raw
          ?? '';
        if (/\burl\s*\(/i.test(txt)) {
          collectCssExternalHosts(txt, networkHosts, { ignoreXmlNamespaces: true });
        }
      }
      for (const value of Object.values(node)) {
        for (const child of Array.isArray(value) ? value : [value]) {
          if (child && typeof child === 'object' && typeof (child as AstNode).type === 'string') {
            pending.push(child as AstNode);
          }
        }
      }
    }
  } else {
    // Fallback scanner when JS fails to parse: strip comments outside strings/templates.
    const stripped = source.replace(
      /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,
      match => (match.startsWith('/') ? ' ' : match),
    );
    for (const m of stripped.matchAll(/\b(?:fetch|WebSocket|EventSource|sendBeacon|URL|Request)\s*\(\s*(["'`])([^"'`]+)\1/gi)) {
      const host = extractRemoteHost(m[2] ?? '', { allowWs: true });
      if (host) networkHosts.add(host);
    }
    for (const m of stripped.matchAll(/\.open\s*\(\s*["'`][^"'`]+["'`]\s*,\s*(["'`])([^"'`]+)\1/gi)) {
      const host = extractRemoteHost(m[2] ?? '', { allowWs: false });
      if (host) networkHosts.add(host);
    }
    for (const m of stripped.matchAll(/\b(?:import|export)\s*(?:[^;\n]*\bfrom\s*)?(["'])([^"']+)\1|\bimport\s*\(\s*(["'`])([^"'`]+)\3/gi)) {
      const host = extractRemoteHost(m[2] ?? m[4] ?? '', { allowWs: false });
      if (host) networkHosts.add(host);
    }
  }

  return {
    es2017ScriptOk: es2017ScriptOk || (hasModuleSyntax && (() => {
      try { parse(source, { ecmaVersion: 2017, sourceType: 'module' }); return true; } catch { return false; }
    })()),
    hasModuleSyntax,
    usesDynamicEval,
    networkHosts: [...networkHosts],
  };
}

function collectSvgExternalHosts(svgText: string, hosts: Set<string>): void {
  const noComments = svgText.replace(/<!--[\s\S]*?-->/g, ' ');
  for (const pi of noComments.matchAll(/<\?xml-stylesheet\b([\s\S]*?)\?>/gi)) {
    const href = readTagAttr(pi[1] ?? '', 'href');
    const host = href ? extractRemoteHost(href, { ignoreXmlNamespaces: true }) : null;
    if (host) hosts.add(host);
  }
  for (const styleMatch of noComments.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) {
    const css = (styleMatch[1] ?? '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
    collectCssExternalHosts(css, hosts, { ignoreXmlNamespaces: true });
  }
  for (const scriptMatch of noComments.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    const attrs = scriptMatch[1] ?? '';
    const body = (scriptMatch[2] ?? '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
    if (
      readTagAttr(attrs, 'src') === null
      && readTagAttr(attrs, 'href') === null
      && readTagAttr(attrs, 'xlink:href') === null
      && body.trim()
    ) {
      for (const host of inspectXiaohongshuJs(body).networkHosts) hosts.add(host);
    }
  }
  const markupOnly = noComments
    .replace(/<script\b([^>]*)>[\s\S]*?<\/script\s*>/gi, '<script$1></script>')
    .replace(/<style\b([^>]*)>[\s\S]*?<\/style\s*>/gi, '<style$1></style>');
  for (const tag of markupOnly.matchAll(/<[a-zA-Z][^\s/>]*\s+((?:"[^"]*"|'[^']*'|[^>])*)\/?>/g)) {
    const attrs = tag[1] ?? '';
    for (const attr of attrs.matchAll(/([a-zA-Z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+))/g)) {
      const name = attr[1].toLowerCase();
      const value = (attr[2] ?? attr[3] ?? attr[4] ?? '').trim();
      if (!value || name === 'xmlns' || name.startsWith('xmlns:')) continue;
      if (name === 'href' || name === 'xlink:href' || name === 'src' || name === 'data' || name === 'poster') {
        const host = extractRemoteHost(value, { ignoreXmlNamespaces: true });
        if (host) hosts.add(host);
      } else if (name === 'style' || /\burl\s*\(/i.test(value)) {
        collectCssExternalHosts(value, hosts, { ignoreXmlNamespaces: true });
      }
    }
  }
}

function collectHtmlExternalHosts(html: string, hosts: Set<string>): void {
  const noComments = html.replace(/<!--[\s\S]*?-->/g, ' ');
  for (const styleMatch of noComments.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) {
    collectCssExternalHosts(styleMatch[1] ?? '', hosts);
  }
  for (const scriptMatch of noComments.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    const attrs = scriptMatch[1] ?? '';
    const body = scriptMatch[2] ?? '';
    if (readTagAttr(attrs, 'src') !== null || !body.trim()) continue;
    const type = (readTagAttr(attrs, 'type') ?? '').trim().toLowerCase();
    if (!type || /^(?:text\/javascript|module|application\/javascript)$/i.test(type)) {
      for (const host of inspectXiaohongshuJs(body).networkHosts) hosts.add(host);
    } else if (type === 'application/json' || type === 'importmap') {
      collectJsonExternalHosts(body, hosts);
    }
  }
  const markupOnly = noComments
    .replace(/<script\b([^>]*)>[\s\S]*?<\/script\s*>/gi, '<script$1></script>')
    .replace(/<style\b([^>]*)>[\s\S]*?<\/style\s*>/gi, '<style$1></style>');
  for (const tag of markupOnly.matchAll(/<([a-zA-Z][^\s/>]*)\s+((?:"[^"]*"|'[^']*'|[^>])*)\/?>/g)) {
    const tagName = tag[1].toLowerCase();
    const attrs = tag[2] ?? '';
    for (const attr of attrs.matchAll(/([a-zA-Z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+))/g)) {
      const name = attr[1].toLowerCase();
      const value = (attr[2] ?? attr[3] ?? attr[4] ?? '').trim();
      if (!value || name === 'xmlns' || name.startsWith('xmlns:')) continue;
      if (
        name === 'src'
        || name === 'href'
        || name === 'xlink:href'
        || name === 'poster'
        || name === 'data'
        || name === 'action'
        || name === 'formaction'
      ) {
        const host = extractRemoteHost(value, { ignoreXmlNamespaces: name === 'xlink:href' || tagName === 'svg' });
        if (host) hosts.add(host);
      } else if (name === 'srcset' || name === 'imagesrcset') {
        for (const item of value.split(',')) {
          const candidate = item.trim().split(/\s+/)[0] ?? '';
          const host = extractRemoteHost(candidate);
          if (host) hosts.add(host);
        }
      } else if (name === 'style') {
        collectCssExternalHosts(value, hosts);
      } else if (tagName === 'meta' && name === 'content') {
        const directHost = extractRemoteHost(value);
        if (directHost) {
          hosts.add(directHost);
        } else {
          const refreshUrl = /(?:^|;)\s*url\s*=\s*([^\s;]+)/i.exec(value)?.[1];
          const refreshHost = refreshUrl ? extractRemoteHost(refreshUrl) : null;
          if (refreshHost) hosts.add(refreshHost);
        }
      } else if (/\burl\s*\(/i.test(value)) {
        collectCssExternalHosts(value, hosts, { ignoreXmlNamespaces: true });
      }
    }
  }
}

function xiaohongshuExternalHosts(sources: {
  htmlTexts: readonly string[];
  cssTexts: readonly string[];
  svgTexts: readonly string[];
  jsonTexts: readonly string[];
  jsNetworkHosts: readonly string[];
}): string[] {
  const hosts = new Set<string>();
  for (const html of sources.htmlTexts) collectHtmlExternalHosts(html, hosts);
  for (const css of sources.cssTexts) collectCssExternalHosts(css, hosts);
  for (const svg of sources.svgTexts) collectSvgExternalHosts(svg, hosts);
  for (const json of sources.jsonTexts) collectJsonExternalHosts(json, hosts);
  for (const host of sources.jsNetworkHosts) hosts.add(host);
  return [...hosts];
}

function collectMissingRefsForXiaohongshu(entries: ReadonlyArray<{ name: string; data: Uint8Array | string }>): string[] {
  const decoder = new TextDecoder('utf-8');
  const fileSet = new Set(entries.map(e => e.name));
  const missing = new Set<string>();
  const checkRel = (fromFile: string, ref: string | null) => {
    if (!ref || !isLocal(ref)) return;
    const { pathPart } = splitUrlSuffix(ref);
    const rel = resolveDirRelPath(fromFile, pathPart);
    if (!rel || !fileSet.has(rel)) missing.add(rel ?? pathPart);
  };
  for (const entry of entries) {
    const text = typeof entry.data === 'string' ? entry.data : null;
    if (/\.html?$/i.test(entry.name)) {
      const rawHtml = text ?? decoder.decode(entry.data as Uint8Array);
      const htmlNoComments = rawHtml.replace(/<!--[\s\S]*?-->/g, ' ');
      const htmlForTags = htmlNoComments
        .replace(/<script\b([^>]*)>[\s\S]*?<\/script\s*>/gi, '<script$1></script>')
        .replace(/<style\b([^>]*)>[\s\S]*?<\/style\s*>/gi, '<style$1></style>');
      for (const m of htmlForTags.matchAll(/<(?:img|audio|video|source|track|script)\b([^>]*)>/gi)) {
        checkRel(entry.name, readTagAttr(m[1] ?? '', 'src'));
      }
      for (const m of htmlForTags.matchAll(/<link\b([^>]*)>/gi)) {
        const attrs = m[1] ?? '';
        const relAttr = (readTagAttr(attrs, 'rel') ?? '').toLowerCase();
        if (relAttr.includes('stylesheet') || relAttr.includes('icon')) {
          checkRel(entry.name, readTagAttr(attrs, 'href'));
        }
      }
      for (const m of htmlNoComments.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) {
        const css = (m[1] ?? '').replace(/\/\*[\s\S]*?\*\//g, ' ');
        for (const u of css.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s"']+))\s*\)/gi)) {
          checkRel(entry.name, u[1] ?? u[2] ?? u[3] ?? null);
        }
      }
    } else if (/\.css$/i.test(entry.name)) {
      const css = (text ?? decoder.decode(entry.data as Uint8Array)).replace(/\/\*[\s\S]*?\*\//g, ' ');
      for (const u of css.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s"']+))\s*\)/gi)) {
        checkRel(entry.name, u[1] ?? u[2] ?? u[3] ?? null);
      }
    }
  }
  return [...missing];
}

function evaluateXiaohongshuChecks(
  entries: ReadonlyArray<{ name: string; data: Uint8Array | string }>,
  compressedBytes: number,
  missing: string[],
  splitScriptCount: number,
  inlinedCount: number,
): { checks: GamePackageCheck[]; limitBytes: number } {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder('utf-8');
  const compressLimitBytes = XIAOHONGSHU_COMPRESS_LIMIT_MB * 1024 * 1024;
  const uncompressedLimitBytes = XIAOHONGSHU_UNCOMPRESSED_LIMIT_MB * 1024 * 1024;
  let uncompressedBytes = 0;
  let totalTextBytes = 0;
  let finalHtml = '';
  const htmlTexts: string[] = [];
  const cssTexts: string[] = [];
  const svgTexts: string[] = [];
  const jsonTexts: string[] = [];
  const jsEntries: Array<{ name: string; code: string }> = [];
  const oversizedTextFiles: string[] = [];
  const unsupportedFiles: string[] = [];
  let htmlEntryCount = 0;

  for (const entry of entries) {
    const byteLen = typeof entry.data === 'string' ? encoder.encode(entry.data).byteLength : entry.data.byteLength;
    uncompressedBytes += byteLen;
    if (/\.html?$/i.test(entry.name)) htmlEntryCount += 1;
    if (XIAOHONGSHU_TEXT_BUDGET_RE.test(entry.name)) {
      totalTextBytes += byteLen;
      if (byteLen > XIAOHONGSHU_MAX_TEXT_FILE_BYTES) oversizedTextFiles.push(entry.name);
    }
    if (!XIAOHONGSHU_ALLOWED_EXT_RE.test(entry.name)) {
      unsupportedFiles.push(entry.name);
    }
    if (/\.html?$/i.test(entry.name)) {
      const htmlText = typeof entry.data === 'string' ? entry.data : decoder.decode(entry.data);
      if (entry.name === 'index.html') finalHtml = htmlText;
      htmlTexts.push(htmlText);
    } else if (/\.(?:m?js|cjs)$/i.test(entry.name)) {
      const code = typeof entry.data === 'string' ? entry.data : decoder.decode(entry.data);
      jsEntries.push({ name: entry.name, code });
    } else if (/\.css$/i.test(entry.name)) {
      cssTexts.push(typeof entry.data === 'string' ? entry.data : decoder.decode(entry.data));
    } else if (/\.svg$/i.test(entry.name)) {
      svgTexts.push(typeof entry.data === 'string' ? entry.data : decoder.decode(entry.data));
    } else if (/\.json$/i.test(entry.name)) {
      jsonTexts.push(typeof entry.data === 'string' ? entry.data : decoder.decode(entry.data));
    }
  }

  const checks: GamePackageCheck[] = [
    {
      label: 'Package size',
      value: '{size} of {limit} MB',
      vars: { size: formatBytes(compressedBytes), limit: XIAOHONGSHU_COMPRESS_LIMIT_MB },
      ...(compressedBytes > compressLimitBytes
        ? {
          fix: 'Compress or remove large images, audio, or assets so the package stays under {limit} MB.',
          fixVars: { limit: XIAOHONGSHU_COMPRESS_LIMIT_MB },
        }
        : {}),
      tone: compressedBytes <= compressLimitBytes ? 'ok' : 'fail',
    },
  ];

  if (compressedBytes > XIAOHONGSHU_RECOMMENDED_MB * 1024 * 1024 && compressedBytes <= compressLimitBytes) {
    checks.push({
      label: 'Cold start size',
      value: '{size} exceeds the 2 MB recommended size for fast startup',
      vars: { size: formatBytes(compressedBytes) },
      fix: 'Downscale oversized images or re-encode audio to keep the ZIP under 2 MB when possible.',
      tone: 'warn',
      notice: true,
    });
  }

  checks.push({
    label: 'Uncompressed size',
    value: uncompressedBytes > uncompressedLimitBytes
      ? '{size} exceeds the {limit} MB uncompressed limit'
      : '{size} of {limit} MB',
    vars: { size: formatBytes(uncompressedBytes), limit: XIAOHONGSHU_UNCOMPRESSED_LIMIT_MB },
    ...(uncompressedBytes > uncompressedLimitBytes
      ? {
        fix: 'Compress or remove oversized assets so uncompressed files stay under {limit} MB.',
        fixVars: { limit: XIAOHONGSHU_UNCOMPRESSED_LIMIT_MB },
      }
      : {}),
    tone: uncompressedBytes <= uncompressedLimitBytes ? 'ok' : 'fail',
  });

  if (oversizedTextFiles.length > 0 || totalTextBytes > XIAOHONGSHU_MAX_TOTAL_TEXT_BYTES) {
    checks.push({
      label: 'Text budget',
      value: oversizedTextFiles.length > 0
        ? '{files} exceeds the 2 MB per-file text budget'
        : 'Combined text files ({size}) exceed the 5 MB limit',
      vars: oversizedTextFiles.length > 0
        ? { files: oversizedTextFiles.slice(0, 3).join(', ') }
        : { size: formatBytes(totalTextBytes) },
      fix: 'Keep each HTML/CSS/JS/JSON file under 2 MB and total text files under 5 MB; keep images as separate files instead of Base64 in JS.',
      tone: 'fail',
    });
  }

  const unsafePaths = entries
    .filter(e => e.name.includes('\\') || e.name.startsWith('/') || e.name.split('/').includes('..'))
    .map(e => e.name);
  const hasSingleRootIndex = entries.some(e => e.name === 'index.html') && htmlEntryCount === 1;
  checks.push(hasSingleRootIndex && !unsafePaths.length
    ? { label: 'Entry', value: 'index.html at the root of the zip', tone: 'ok' }
    : {
      label: 'Entry',
      value: !hasSingleRootIndex
        ? 'index.html must sit at the root of the zip'
        : 'Unsupported ZIP entry paths: {files}',
      ...(unsafePaths.length ? { vars: { files: unsafePaths.slice(0, 3).join(', ') } } : {}),
      fix: 'Keep exactly one index.html directly at the zip root with forward-slash relative paths only.',
      tone: 'fail',
    });

  const hasVfsPacks = entries.some(e => /^_om_packs\//i.test(e.name) || /\.ompack$/i.test(e.name));
  if (hasVfsPacks) {
    checks.push({
      label: 'Unsupported files',
      value: 'VFS .ompack packs and vfs.js are not supported on Xiaohongshu',
      fix: 'Export with ?bundle=es2017 (VFS disabled) and keep total files at 500 or fewer.',
      tone: 'fail',
    });
  } else if (unsupportedFiles.length > 0) {
    checks.push({
      label: 'Unsupported files',
      value: 'Builder Hub rejects unsupported file type(s): {files}',
      vars: { files: unsupportedFiles.slice(0, 3).join(', ') },
      fix: 'Use only .html, .css, .js, images (.png/.jpg/.webp/.gif/.svg), .woff/.woff2, and .json; convert audio to Web Audio synthesis or Base64 JS modules under 1 MB each.',
      tone: 'fail',
    });
  }

  if (entries.length > XIAOHONGSHU_MAX_FILES) {
    checks.push({
      label: 'File count',
      value: '{count} files exceed the {limit} file limit',
      vars: { count: entries.length, limit: XIAOHONGSHU_MAX_FILES },
      fix: 'Merge small JSON or asset files so the package has 500 files or fewer.',
      tone: 'fail',
    });
  }

  let remainingInlineScripts = 0;
  let hasModuleTag = false;
  let hasImportMapTag = false;
  for (const match of htmlScriptMatchesOutsideComments(finalHtml)) {
    const attrs = match[1] ?? '';
    const src = readTagAttr(attrs, 'src');
    const type = (readTagAttr(attrs, 'type') ?? '').trim().toLowerCase();
    if (type === 'importmap') {
      hasImportMapTag = true;
      continue;
    }
    if (type === 'module') hasModuleTag = true;
    if (src === null && (!type || /^(?:text\/javascript|module|application\/javascript)$/i.test(type))) {
      remainingInlineScripts += 1;
    }
  }
  const hasModulePreload = /<link\b[^>]*rel\s*=\s*(?:"[^"]*\bmodulepreload\b[^"]*"|'[^']*\bmodulepreload\b[^']*'|modulepreload)/i.test(
    stripHtmlCommentsAndContainers(finalHtml),
  );
  const inlineHandlers = countHtmlInlineHandlers(finalHtml);

  checks.push(remainingInlineScripts > 0
    ? {
      label: 'Inline scripts',
      value: '{count} inline script(s) left; Builder Hub rejects inline scripts',
      vars: { count: remainingInlineScripts },
      fix: 'Move every inline <script> block into an external .js file referenced by src.',
      tone: 'fail',
    }
    : { label: 'Inline scripts', value: 'Moved {count} script(s) into files', vars: { count: splitScriptCount }, tone: 'ok' });

  if (inlineHandlers > 0) {
    checks.push({
      label: 'Inline event handlers',
      value: '{count} onclick-style attribute(s) left; Builder Hub may reject them',
      vars: { count: inlineHandlers },
      fix: 'Replace inline on* attributes (like onclick) with addEventListener in an external .js file.',
      tone: 'fail',
    });
  }

  const badEs2017: string[] = [];
  const dynamicEvalFiles: string[] = [];
  const jsNetworkHosts: string[] = [];
  let hasModuleSyntax = false;
  for (const js of jsEntries) {
    const audit = inspectXiaohongshuJs(js.code);
    if (!audit.es2017ScriptOk) badEs2017.push(js.name);
    if (audit.hasModuleSyntax) hasModuleSyntax = true;
    if (audit.usesDynamicEval) dynamicEvalFiles.push(js.name);
    jsNetworkHosts.push(...audit.networkHosts);
  }

  const hasEsModules = hasModuleTag || hasImportMapTag || hasModulePreload || hasModuleSyntax;
  checks.push(hasEsModules
    ? {
      label: 'ES modules',
      value: 'Module scripts or import maps are not allowed in Xiaohongshu Mini Tools',
      fix: 'Bundle ES modules and import maps into classic ES2017 scripts without type="module" or importmap.',
      tone: 'fail',
    }
    : { label: 'ES modules', value: 'Classic script bundle', tone: 'ok' });

  checks.push(badEs2017.length > 0
    ? {
      label: 'ES2017',
      value: '{count} script(s) use syntax newer than ES2017: {files}',
      vars: { count: badEs2017.length, files: badEs2017.slice(0, 3).join(', ') },
      fix: 'Export through /export?bundle=es2017 or rewrite syntax like ?., ??, catch {}, and object spread to ES2017.',
      tone: 'fail',
    }
    : { label: 'ES2017', value: 'Verified {count} ES2017 script(s)', vars: { count: jsEntries.length }, tone: 'ok' });

  if (dynamicEvalFiles.length > 0) {
    checks.push({
      label: 'Dynamic code',
      value: 'eval or new Function found in {files}',
      vars: { files: dynamicEvalFiles.slice(0, 3).join(', ') },
      fix: 'Replace eval() and new Function() with static functions or JSON data.',
      tone: 'fail',
    });
  }

  checks.push(missing.length
    ? {
      label: 'Local files',
      value: '{count} file(s) could not be read: {files}',
      vars: { count: missing.length, files: missing.slice(0, 3).join(', ') },
      fix: 'Restore the missing file(s) or fix broken relative paths in index.html, then rebuild.',
      tone: 'fail',
    }
    : { label: 'Local files', value: 'Inlined {count} file(s) into the package', vars: { count: inlinedCount }, tone: 'ok' });

  const external = xiaohongshuExternalHosts({
    htmlTexts,
    cssTexts,
    svgTexts,
    jsonTexts,
    jsNetworkHosts,
  });
  checks.push(external.length
    ? {
      label: 'External resources',
      value: 'Still loads from {hosts}',
      vars: { hosts: external.join(', ') },
      fix: 'Move external scripts, fonts, or images into local game files so the package runs offline.',
      tone: 'fail',
    }
    : { label: 'External resources', value: 'None', tone: 'ok' });

  return { checks, limitBytes: compressLimitBytes };
}

function platformZipChecks(
  target: Exclude<GamePackageTarget, 'playable' | 'taptap-store'>,
  bytes: number,
  html: string,
  fileCount: number,
  missing: string[],
  splitInfo?: { scripts: number; inlineHandlers: number },
  options: PlatformPackageOptions & { folder?: string; playgama?: PlaygamaZipMeta } = {},
): { checks: GamePackageCheck[]; limitBytes?: number } {
  const checks: GamePackageCheck[] = [];
  const limitMb = PLATFORM_LIMIT_MB[target];
  checks.push(limitMb
    ? {
      label: 'Package size',
      value: '{size} of {limit} MB',
      vars: { size: formatBytes(bytes), limit: limitMb },
      ...(bytes > limitMb * 1024 * 1024
        ? {
          fix: 'Compress or remove large images, audio, or assets so the package stays under {limit} MB.',
          fixVars: { limit: limitMb },
        }
        : {}),
      tone: bytes <= limitMb * 1024 * 1024 ? 'ok' : 'fail',
    }
    : { label: 'Package size', value: '{size}', vars: { size: formatBytes(bytes) }, tone: 'ok' });
  if (target === 'taptap') {
    checks.push({ label: 'Entry', value: '{folder}/index.html: one game folder at the root of the zip', vars: { folder: options.folder ?? '' }, tone: 'ok' });
    checks.push(options.orientation
      ? { label: 'Screen orientation', value: options.orientation === 'portrait' ? 'Portrait: choose portrait when uploading' : 'Landscape: choose landscape when uploading', tone: 'ok', notice: true }
      : { label: 'Screen orientation', value: 'Unknown: choose the one the game is built for when uploading', tone: 'warn', notice: true });
  } else if (target === 'playgama') {
    const pg = options.playgama;
    checks.push(pg && !pg.configValid
      ? {
        label: 'Entry',
        value: 'playgama-bridge-config.json is invalid JSON',
        fix: 'Fix playgama-bridge-config.json so it is a valid JSON object, then rebuild.',
        tone: 'fail',
      }
      : { label: 'Entry', value: 'index.html and playgama-bridge-config.json at the root of the zip', tone: 'ok' });
    checks.push(pg?.bridgeSdkOk
      ? { label: 'Playgama Bridge SDK', value: 'Injected Bridge SDK v2 and OpenGame adapter in <head>', tone: 'ok' }
      : {
        label: 'Playgama Bridge SDK',
        value: 'Missing Playgama Bridge SDK script',
        fix: 'Ensure index.html has a valid <head> tag and rebuild so Bridge SDK can be injected.',
        tone: 'fail',
      });
    checks.push(pg && pg.nonAsciiPaths.length > 0
      ? {
        label: 'File names',
        value: '{count} file(s) use non-ASCII names: {files}',
        vars: { count: pg.nonAsciiPaths.length, files: pg.nonAsciiPaths.slice(0, 3).join(', ') },
        fix: 'Rename non-ASCII file paths to Latin/ASCII characters, then rebuild.',
        tone: 'fail',
      }
      : { label: 'File names', value: 'All file names use ASCII characters', tone: 'ok' });
  } else if (target === 'openpaas' && (options.openpaasRuntime3Status === 'ready-port' || options.openpaasRuntime3Status === 'ready-root')) {
    checks.push({ label: 'Entry', value: 'main.js at the root of the zip (Runtime 3)', tone: 'ok' });
  } else if (target === 'openpaas' && options.openpaasFromPortDir) {
    if (options.openpaasRuntime3Status !== 'missing-entry') {
      checks.push({ label: 'Entry', value: 'main.js at the root of the zip (Runtime 3)', tone: 'ok' });
    }
  } else {
    checks.push({ label: 'Entry', value: 'index.html at the root of the zip', tone: 'ok' });
  }
  if (splitInfo) {
    checks.push({ label: 'Inline scripts', value: 'Moved {count} script(s) into files', vars: { count: splitInfo.scripts }, tone: 'ok' });
    if (splitInfo.inlineHandlers) {
      checks.push({ label: 'Inline event handlers', value: '{count} onclick-style attribute(s) left; Builder Hub may reject them', vars: { count: splitInfo.inlineHandlers }, tone: 'warn' });
    }
    checks.push({ label: 'ES2017', value: 'Not converted; Builder Hub checks it on upload', tone: 'warn' });
  }
  if (target === 'openpaas') {
    const bridgeIncluded = Boolean(options.openpaasBridgeIncluded);
    checks.push(bridgeIncluded
      ? { label: 'OpenPaaS Ads bridge', value: 'openpaas-ads-bridge.js and publish/ads-config.json included', tone: 'ok' }
      : { label: 'OpenPaaS Ads bridge', value: 'Missing openpaas-ads-bridge.js or publish/ads-config.json', tone: 'fail' });
    checks.push(openPaaSRuntime3Check(options.openpaasRuntime3Status ?? 'missing-entry'));
    const configuredCount = options.openpaasConfiguredCount ?? 0;
    checks.push(configuredCount > 0
      ? { label: 'OpenPaaS ad units', value: '{count} ad unit ID(s) bound', vars: { count: configuredCount }, tone: 'ok', notice: true }
      : { label: 'OpenPaaS ad units', value: 'No adUnitId set yet: ad calls stay disabled until configured', tone: 'warn', notice: true });
  }
  if (target === 'douyin-minigame') {
    const bridgeIncluded = Boolean(options.minigameBridgeIncluded);
    checks.push(bridgeIncluded
      ? { label: 'Douyin SDK bridge', value: 'opengame-minigame-bridge.js and publish/ads-config.json included', tone: 'ok' }
      : { label: 'Douyin SDK bridge', value: 'Missing opengame-minigame-bridge.js or publish/ads-config.json', tone: 'fail' });
    const configuredCount = options.minigameConfiguredCount ?? 0;
    checks.push(configuredCount > 0
      ? { label: 'Douyin ad units', value: '{count} ad unit ID(s) bound', vars: { count: configuredCount }, tone: 'ok', notice: true }
      : { label: 'Douyin ad units', value: 'No adUnitId set yet: ad calls stay disabled until configured', tone: 'warn', notice: true });
  }
  checks.push(missing.length
    ? {
      label: 'Local files',
      value: '{count} file(s) could not be read: {files}',
      vars: { count: missing.length, files: missing.slice(0, 3).join(', ') },
      fix: 'Restore the missing file(s) or fix broken relative paths in index.html, then rebuild.',
      tone: 'fail',
    }
    : { label: 'Local files', value: 'Inlined {count} file(s) into the package', vars: { count: fileCount }, tone: 'ok' });
  const external = target === 'playgama'
    ? (options.playgama?.externalHosts ?? [])
    : target === 'openpaas' && options.openpaasFromPortDir
      ? (options.openpaasExternalHosts ?? [])
      : [...new Set([...externalHosts(html, []), ...(options.openpaasExternalHosts ?? [])])];
  checks.push(external.length
    ? {
      label: 'External resources',
      value: 'Still loads from {hosts}',
      vars: { hosts: external.join(', ') },
      ...(target === 'itch' || target === 'taptap' ? {} : { fix: 'Move external scripts, fonts, or images into local game files so the package runs offline.' }),
      tone: target === 'itch' || target === 'taptap' ? 'warn' : 'fail',
    }
    : { label: 'External resources', value: target === 'playgama' ? 'None besides Playgama Bridge SDK' : 'None', tone: 'ok' });
  if (target === 'playgama') {
    checks.push(options.playgama?.hasAdHooks
      ? { label: 'In-game ads', value: 'Interstitial or rewarded ad calls detected', tone: 'ok' }
      : { label: 'In-game ads', value: 'No ad calls detected yet; add OpenDesignGameSDK.ads.showInterstitial() at pauses before submitting', tone: 'warn', notice: true });
  }
  return { checks, limitBytes: limitMb ? limitMb * 1024 * 1024 : undefined };
}

export function buildPlatformZip(
  loaded: LoadedGameHtml,
  target: Exclude<GamePackageTarget, 'playable' | 'taptap' | 'taptap-store' | 'openpaas' | 'douyin-minigame'>,
  slug: string,
  options?: { placements?: readonly GameAdPlacement[] },
): GamePackageResult {
  let html = loaded.html;
  let files: Array<{ name: string; data: Uint8Array | string }> = [{ name: 'index.html', data: loaded.html }];
  let splitCount = 0;
  let playgama: PlaygamaZipMeta | undefined;
  if (target === 'xiaohongshu') {
    const split = splitInlineScripts(loaded.html);
    html = split.html;
    files = [{ name: 'index.html', data: split.html }, ...split.scripts];
    splitCount = split.scripts.length;
  } else if (target === 'playgama') {
    const prepared = preparePlaygamaZipEntries(loaded.html, new Map(), {
      ...options,
      gameId: slug,
    });
    html = prepared.html;
    files = prepared.entries;
    playgama = prepared.meta;
  }
  const data = zipStore(files);
  const { checks, limitBytes } = target === 'xiaohongshu'
    ? evaluateXiaohongshuChecks(files, data.length, loaded.missing, splitCount, loaded.inlined)
    : platformZipChecks(target, data.length, html, loaded.inlined, loaded.missing, undefined, { playgama });
  return { fileName: `${slug}-${target}.zip`, bytes: data.length, limitBytes, checks, blob: new Blob([data], { type: 'application/zip' }) };
}

/**
 * Builds a complete, Deflate-compressed platform zip from `/motion-api/games/:id/export`
 * (bundling `_shared-assets/...` and rewriting local Studio URLs), falling back to raw directory
 * or single-HTML inlining only when `/export` is unavailable (`404`/`405`/`501`).
 */
export interface PlatformPackageOptions {
  orientation?: 'portrait' | 'landscape';
  placements?: readonly GameAdPlacement[];
  openpaasUnits?: OpenPaaSExportUnits;
  openpaasConfiguredCount?: number;
  openpaasBridgeIncluded?: boolean;
  openpaasRuntime3Status?: OpenPaaSRuntime3Status;
  openpaasFromPortDir?: boolean;
  openpaasExternalHosts?: string[];
  minigameUnits?: OpenPaaSExportUnits;
  minigameConfiguredCount?: number;
  minigameBridgeIncluded?: boolean;
}

async function loadGameAdsPlacements(gameId: string, fetchImpl: typeof fetch): Promise<readonly GameAdPlacement[]> {
  try {
    const res = await fetchImpl(`/motion-api/games/${encodeURIComponent(gameId)}`, { cache: 'no-store' });
    if (!res.ok) return [];
    interface GameMetaPayload {
      ads?: { placements?: GameAdPlacement[] };
      sdk?: { ads?: { placements?: GameAdPlacement[] } };
    }
    const data = await res.json() as GameMetaPayload & { game?: GameMetaPayload };
    const placements = data?.sdk?.ads?.placements
      ?? data?.ads?.placements
      ?? data?.game?.sdk?.ads?.placements
      ?? data?.game?.ads?.placements;
    return Array.isArray(placements) ? placements : [];
  } catch {
    return [];
  }
}

/** Folder name inside the TapTap zip: ASCII, as the upload preflight lists it. */
export function taptapFolderName(slug: string): string {
  return slug.replace(/[^a-z0-9-]/gi, '-').replace(/^-+|-+$/g, '') || 'game';
}

/**
 * TapTap H5 (`taptap-cli upload-h5-package`, https://developer.taptap.cn/v3/cli/command-reference/): the zip root holds
 * exactly one game folder with index.html directly inside it; index.html at the root fails parsing with
 * INVALID_ROOT_DIRECTORY. TapTap publishes no H5 size limit (checked 2026-11-30); its upload preflight reports problems.
 */
function inTaptapFolder(entries: Array<{ name: string; data: Uint8Array | string }>, folder: string) {
  return [{ name: `${folder}/`, data: new Uint8Array() }, ...entries.map(entry => ({ name: `${folder}/${entry.name}`, data: entry.data }))];
}

export async function buildPlatformPackage(
  gameId: string,
  target: Exclude<GamePackageTarget, 'playable' | 'taptap-store'>,
  slug: string,
  fetchImpl: typeof fetch = getGameFetch()!,
  options: PlatformPackageOptions = {},
): Promise<GamePackageResult> {
  if (target === 'crazygames') {
    let exported: LoadedGameDirectory | null;
    try {
      exported = await loadGameExport(gameId, fetchImpl);
    } catch (error) {
      if (error instanceof GameExportTooLargeError) {
        throw new GameExportTooLargeError(
          `Game export exceeds Studio’s ${CRAZYGAMES_STUDIO_EXPORT_LIMIT_MB} MiB export cap (CrazyGames Full Launch allows up to ${CRAZYGAMES_TOTAL_LIMIT_MB} MB total with <= ${CRAZYGAMES_INITIAL_LIMIT_MB} MB initial download). Compress large images, audio, or 3D models to export from Studio, or package the project directory externally.`,
        );
      }
      throw error;
    }
    const loaded = exported ?? (await loadGameDirectory(gameId, fetchImpl)) ?? (await loadGameHtml(gameId, fetchImpl));
    return buildCrazyGamesPackageFromLoaded(slug, loaded);
  }
  const folder = target === 'taptap' ? taptapFolderName(slug) : undefined;
  let openpaasBundle: { bridgeJs: string; configJson: string; configuredCount: number } | undefined;
  let douyinMinigameBundle: { bridgeJs: string; configJson: string; configuredCount: number } | undefined;
  if (target === 'openpaas') {
    const placements = await loadGameAdsPlacements(gameId, fetchImpl);
    const config = buildOpenPaaSAdsConfig({ placements, ...(options.openpaasUnits ?? {}) });
    openpaasBundle = {
      bridgeJs: buildOpenPaaSBridgeScript({ placements, ...(options.openpaasUnits ?? {}) }),
      configJson: `${JSON.stringify(config, null, 2)}\n`,
      configuredCount: countConfiguredOpenPaaSUnits(config),
    };
  } else if (target === 'douyin-minigame') {
    const placements = options.placements ?? await loadGameAdsPlacements(gameId, fetchImpl);
    const bridgeOptions = {
      platform: 'douyin' as const,
      gameId,
      placements,
      ...(options.minigameUnits ?? {}),
    };
    const config = buildMiniGameAdsConfig(bridgeOptions);
    douyinMinigameBundle = {
      bridgeJs: buildMiniGameBridgeScript(bridgeOptions),
      configJson: `${JSON.stringify(config, null, 2)}\n`,
      configuredCount: countConfiguredMiniGameUnits(config),
    };
  }
  const checkOptions = {
    ...options,
    folder,
    openpaasConfiguredCount: openpaasBundle?.configuredCount,
    openpaasBridgeIncluded: Boolean(openpaasBundle),
    minigameConfiguredCount: douyinMinigameBundle?.configuredCount,
    minigameBridgeIncluded: Boolean(douyinMinigameBundle),
  };
  if (openpaasBundle) {
    const portDir = await loadOpenPaaSPortDirectory(gameId, fetchImpl);
    if (portDir) {
      const entries: Array<{ name: string; data: Uint8Array | string }> = [
        { name: OPENPAAS_BRIDGE_SCRIPT_FILE, data: openpaasBundle.bridgeJs },
        { name: OPENPAAS_ADS_CONFIG_FILE, data: openpaasBundle.configJson },
      ];
      for (const [rel, bytes] of portDir.files) {
        const lower = rel.toLowerCase();
        if (lower === OPENPAAS_BRIDGE_SCRIPT_FILE || lower === OPENPAAS_ADS_CONFIG_FILE) continue;
        entries.push({ name: rel, data: bytes });
      }
      const { status, missingRequires, externalHosts: portExternalHosts } = classifyOpenPaaSRuntime3Port(portDir.files, portDir.smokePassed);
      const entryNames = new Set(entries.map(item => item.name));
      const verifiedPortOptions = {
        ...checkOptions,
        openpaasFromPortDir: true,
        openpaasRuntime3Status: status,
        openpaasExternalHosts: portExternalHosts,
        openpaasBridgeIncluded: entryNames.has(OPENPAAS_BRIDGE_SCRIPT_FILE)
          && entryNames.has(OPENPAAS_ADS_CONFIG_FILE),
      };
      const missing = [...new Set([...portDir.missing, ...missingRequires, ...findUnresolvedStudioUrls(entries)])];
      const data = await zipDeflate(entries);
      const { checks, limitBytes } = platformZipChecks(target, data.length, '', entries.length, missing, undefined, verifiedPortOptions);
      return { fileName: `${slug}-${target}.zip`, bytes: data.length, limitBytes, checks, blob: new Blob([data], { type: 'application/zip' }) };
    }
  }
  const exportOptions = target === 'xiaohongshu' ? { target, bundle: 'es2017' as const } : { target };
  const directory = (await loadGameExport(gameId, fetchImpl, exportOptions)) ?? (await loadGameDirectory(gameId, fetchImpl));
  if (directory) {
    let entries: Array<{ name: string; data: Uint8Array | string }> = [];
    let html = directory.html;
    let splitCount = 0;
    let playgama: PlaygamaZipMeta | undefined;
    if (target === 'xiaohongshu') {
      const taken = new Set(directory.files.keys());
      const hasInline = htmlScriptMatchesOutsideComments(html).some(m => {
        const attrs = m[1] ?? '';
        if (readTagAttr(attrs, 'src') !== null) return false;
        const type = (readTagAttr(attrs, 'type') ?? '').trim().toLowerCase();
        return !type || /^(?:text\/javascript|module|application\/javascript)$/i.test(type);
      });
      if (hasInline) {
        const split = splitInlineScripts(html, taken);
        html = split.html;
        entries.push({ name: 'index.html', data: html });
        for (const script of split.scripts) entries.push({ name: script.name, data: script.data });
        splitCount = split.scripts.length;
      } else {
        entries.push({ name: 'index.html', data: html });
        splitCount = [...directory.files.keys()].filter(name => /^script-\d+\.js$/i.test(name)).length;
      }
      for (const [rel, bytes] of directory.files) {
        if (rel === 'index.html') continue;
        entries.push({ name: rel, data: bytes });
      }
    } else if (target === 'playgama') {
      const needsPlaygamaMeta = !directory.files.has(PLAYGAMA_BRIDGE_CONFIG_FILE)
        || !directory.files.has(PLAYGAMA_ADAPTER_SCRIPT_FILE);
      const placements = options.placements ?? (
        needsPlaygamaMeta ? await loadGameAdsPlacements(gameId, fetchImpl) : undefined
      );
      const prepared = preparePlaygamaZipEntries(
        html,
        directory.files,
        {
          gameId,
          ...(placements && placements.length > 0 ? { placements } : {}),
        },
      );
      html = prepared.html;
      entries = prepared.entries;
      playgama = prepared.meta;
    } else if (openpaasBundle) {
      // Restore loose CommonJS dependencies that the browser VFS pack optimizer moved into `_om_packs/`
      // so a dual-runtime root `main.js` can still `require('./levels.json')` directly on Runtime 3.
      if (directory.files.has('_om_packs/vfs.js') && directory.files.has('main.js') && !isModuleScriptForPath(html, './main.js')) {
        const initialGraph = inspectOpenPaaSPortGraph(directory.files);
        if (initialGraph && initialGraph.missingRequirePairs.length > 0) {
          const rawDir = await loadGameDirectory(gameId, fetchImpl);
          if (rawDir) restoreOpenPaaSVfsRequires(directory.files, rawDir.files, initialGraph);
        }
      }
      html = injectOpenPaaSBridgeHtml(html);
      entries.push({ name: 'index.html', data: html });
      entries.push({ name: OPENPAAS_BRIDGE_SCRIPT_FILE, data: openpaasBundle.bridgeJs });
      entries.push({ name: OPENPAAS_ADS_CONFIG_FILE, data: openpaasBundle.configJson });
      for (const [rel, bytes] of directory.files) {
        const lower = rel.toLowerCase();
        if (lower === 'index.html' || lower === OPENPAAS_BRIDGE_SCRIPT_FILE || lower === OPENPAAS_ADS_CONFIG_FILE) continue;
        entries.push({ name: rel, data: bytes });
      }
    } else if (douyinMinigameBundle) {
      html = injectMiniGameBridgeHtml(html);
      entries.push({ name: 'index.html', data: html });
      entries.push({ name: MINIGAME_BRIDGE_SCRIPT_FILE, data: douyinMinigameBundle.bridgeJs });
      entries.push({ name: MINIGAME_ADS_CONFIG_FILE, data: douyinMinigameBundle.configJson });
      for (const [rel, bytes] of directory.files) {
        const lower = rel.toLowerCase();
        if (lower === 'index.html' || lower === MINIGAME_BRIDGE_SCRIPT_FILE || lower === MINIGAME_ADS_CONFIG_FILE) continue;
        entries.push({ name: rel, data: bytes });
      }
    } else {
      entries.push({ name: 'index.html', data: html });
      for (const [rel, bytes] of directory.files) {
        if (rel === 'index.html') continue;
        entries.push({ name: rel, data: bytes });
      }
    }
    let openpaasRuntime3Status: OpenPaaSRuntime3Status | undefined;
    let openpaasRootLoadsBridge = false;
    let openpaasRootMissingRequires: string[] = [];
    let openpaasRootExternalHosts: string[] = [];
    if (target === 'openpaas') {
      const rootMain = directory.files.get('main.js');
      if (rootMain && !isModuleScriptForPath(html, './main.js')) {
        const graph = inspectOpenPaaSPortGraph(directory.files);
        if (
          graph
          && graph.mainCheck.validSyntax
          && !graph.hasModuleSyntaxError
          && !graph.mainCheck.hasEsmSyntax
          && !graph.hasModuleEsmSyntax
          && graph.loadsBridgeBeforeCanvas
          && graph.usesSudApi
        ) {
          openpaasRootMissingRequires = graph.missingRequires;
          openpaasRootExternalHosts = graph.externalHosts;
          openpaasRuntime3Status = graph.missingRequires.length === 0 ? 'ready-root' : 'smoke-unverified';
          openpaasRootLoadsBridge = true;
        } else {
          openpaasRuntime3Status = 'missing-entry';
        }
      } else {
        openpaasRuntime3Status = 'missing-entry';
      }
    }
    const entryNames = new Set(entries.map(item => item.name));
    const verifiedCheckOptions = {
      ...checkOptions,
      playgama,
      openpaasRuntime3Status,
      openpaasExternalHosts: target === 'openpaas' ? openpaasRootExternalHosts : undefined,
      openpaasBridgeIncluded: target === 'openpaas'
        && entryNames.has(OPENPAAS_BRIDGE_SCRIPT_FILE)
        && entryNames.has(OPENPAAS_ADS_CONFIG_FILE)
        && hasExecutableBridgeScript(html, `./${OPENPAAS_BRIDGE_SCRIPT_FILE}`)
        && (openpaasRuntime3Status !== 'ready-root' || openpaasRootLoadsBridge),
      minigameBridgeIncluded: target === 'douyin-minigame'
        && entryNames.has(MINIGAME_BRIDGE_SCRIPT_FILE)
        && entryNames.has(MINIGAME_ADS_CONFIG_FILE)
        && hasExecutableBridgeScript(html, `./${MINIGAME_BRIDGE_SCRIPT_FILE}`),
    };
    const missing = [
      ...new Set([
        ...directory.missing,
        ...openpaasRootMissingRequires,
        ...findUnresolvedStudioUrls(entries),
        ...(target === 'xiaohongshu' ? collectMissingRefsForXiaohongshu(entries) : []),
      ]),
    ];
    const data = await zipDeflate(folder ? inTaptapFolder(entries, folder) : entries);
    const { checks, limitBytes } = target === 'xiaohongshu'
      ? evaluateXiaohongshuChecks(entries, data.length, missing, splitCount, directory.fileCount)
      : platformZipChecks(target, data.length, html, directory.fileCount, missing, undefined, verifiedCheckOptions);
    return { fileName: `${slug}-${target}.zip`, bytes: data.length, limitBytes, checks, blob: new Blob([data], { type: 'application/zip' }) };
  }

  const loaded = await loadGameHtml(gameId, fetchImpl);
  let html = loaded.html;
  let files: Array<{ name: string; data: Uint8Array | string }> = [{ name: 'index.html', data: loaded.html }];
  let splitCount = 0;
  let playgama: PlaygamaZipMeta | undefined;
  if (target === 'xiaohongshu') {
    const split = splitInlineScripts(loaded.html);
    html = split.html;
    files = [{ name: 'index.html', data: split.html }, ...split.scripts];
    splitCount = split.scripts.length;
  } else if (target === 'playgama') {
    const placements = options.placements ?? await loadGameAdsPlacements(gameId, fetchImpl);
    const prepared = preparePlaygamaZipEntries(
      loaded.html,
      new Map(),
      {
        gameId,
        ...(placements.length > 0 ? { placements } : {}),
      },
    );
    html = prepared.html;
    files = prepared.entries;
    playgama = prepared.meta;
  } else if (openpaasBundle) {
    html = injectOpenPaaSBridgeHtml(html);
    files = [
      { name: 'index.html', data: html },
      { name: OPENPAAS_BRIDGE_SCRIPT_FILE, data: openpaasBundle.bridgeJs },
      { name: OPENPAAS_ADS_CONFIG_FILE, data: openpaasBundle.configJson },
    ];
  } else if (douyinMinigameBundle) {
    html = injectMiniGameBridgeHtml(html);
    files = [
      { name: 'index.html', data: html },
      { name: MINIGAME_BRIDGE_SCRIPT_FILE, data: douyinMinigameBundle.bridgeJs },
      { name: MINIGAME_ADS_CONFIG_FILE, data: douyinMinigameBundle.configJson },
    ];
  }
  const fileNames = new Set(files.map(item => item.name));
  const verifiedFallbackOptions = {
    ...checkOptions,
    playgama,
    openpaasRuntime3Status: target === 'openpaas' ? ('missing-entry' as OpenPaaSRuntime3Status) : undefined,
    openpaasBridgeIncluded: target === 'openpaas'
      && fileNames.has(OPENPAAS_BRIDGE_SCRIPT_FILE)
      && fileNames.has(OPENPAAS_ADS_CONFIG_FILE)
      && hasExecutableBridgeScript(html, `./${OPENPAAS_BRIDGE_SCRIPT_FILE}`),
    minigameBridgeIncluded: target === 'douyin-minigame'
      && fileNames.has(MINIGAME_BRIDGE_SCRIPT_FILE)
      && fileNames.has(MINIGAME_ADS_CONFIG_FILE)
      && hasExecutableBridgeScript(html, `./${MINIGAME_BRIDGE_SCRIPT_FILE}`),
  };
  const missing = [...new Set([...loaded.missing, ...findUnresolvedStudioUrls(files)])];
  const data = await zipDeflate(folder ? inTaptapFolder(files, folder) : files);
  const { checks, limitBytes } = target === 'xiaohongshu'
    ? evaluateXiaohongshuChecks(files, data.length, missing, splitCount, loaded.inlined)
    : platformZipChecks(target, data.length, html, loaded.inlined, missing, undefined, verifiedFallbackOptions);
  return { fileName: `${slug}-${target}.zip`, bytes: data.length, limitBytes, checks, blob: new Blob([data], { type: 'application/zip' }) };
}

/** Async playable ad builder using Deflate compression for zipped networks (Google Ads / TikTok). */
export async function buildPlayablePackage(
  gameId: string,
  input: Omit<PlayableBuildInput, 'html' | 'network'> & { networkName: string; slug: string },
  fetchImpl: typeof fetch = getGameFetch()!,
): Promise<GamePackageResult> {
  const loaded = await loadGameHtml(gameId, fetchImpl);
  const network = playableNetwork(input.networkName);
  if (!network) throw new Error('Unknown ad network');
  const zipped = network.id === 'google' || network.id === 'tiktok';
  const result = buildPlayable(loaded, input);
  if (!zipped) return result;
  const rewrite = rewritePlayableHtml({ ...input, html: loaded.html, network });
  const files: Array<{ name: string; data: string }> = [{ name: 'index.html', data: rewrite.html }];
  if (network.id === 'tiktok') {
    files.push({ name: 'config.json', data: JSON.stringify({ playable_orientation: input.orientation === 'landscape' ? 2 : 1, playable_languages: ['zh', 'en'] }) });
  }
  const data = await zipDeflate(files);
  const limitBytes = network.limitMb * 1024 * 1024;
  const checks = result.checks.map(check => (
    check.label === 'Package size'
      ? {
        ...check,
        vars: { size: formatBytes(data.length), limit: network.limitMb },
        tone: (data.length <= limitBytes ? 'ok' : 'fail') as GamePackageCheck['tone'],
        ...(data.length <= limitBytes ? { fix: undefined, fixVars: undefined } : {}),
      }
      : check
  ));
  return { ...result, bytes: data.length, checks, blob: new Blob([data], { type: 'application/zip' }) };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

export function gameSlug(title: string, gameId: string): string {
  const ascii = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return ascii || `game-${gameId.slice(0, 8)}`;
}

/** Saves the package with the browser's download. */
export function downloadPackage(result: Pick<GamePackageResult, 'blob' | 'fileName'>) {
  const url = URL.createObjectURL(result.blob);
  downloadGameFile(url, result.fileName);
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function buildHostedChannelPackage(gameId: string, params: URLSearchParams): Promise<GamePackageResult> {
  return fetchHostedChannelPackage('/motion-api/games/' + encodeURIComponent(gameId) + '/export', params);
}

/**
 * Repository-agnostic product identity resolution.
 *
 * OpenMotion and OpenGame share identical source code; product identity is derived from the
 * distribution/runtime boundary rather than a hardcoded constant:
 *   Node:    APP_PRODUCT env -> shared/build-info.json (`product`) -> GITHUB_REPOSITORY
 *            -> .git remote URL (origin, then upstream; supports git worktrees) -> 'openmotion'
 *   Browser: window.__OM_SOURCE_PRODUCT__ (injected by editor-server.ts) -> __OM_BUILD_PRODUCT__
 *            (defined by Vite from the Node resolver) -> 'openmotion'
 */
import { RuntimeEnv } from './runtime-env.ts';
declare const __OD_MOUNTED_PRODUCT__: ProductId | undefined;
declare const __OM_BUILD_PRODUCT__: string | undefined;

export type ProductId = 'openmotion' | 'opengame';

// Shared by both products for preferences written before product-specific storage.
export const LEGACY_STORAGE_NAMESPACE = 'openmotion' as const;
export const GAME_PRODUCT_ID = 'opengame' as const;
const VALID_PRODUCTS = new Set<string>([LEGACY_STORAGE_NAMESPACE, GAME_PRODUCT_ID]);

export function runtimeProductTag(product: ProductId): string {
  return `<script type="application/json" id="__OM_SOURCE_PRODUCT__">${JSON.stringify(product).replaceAll('<', '\\u003c')}</script>`;
}

export function parseProductId(value: unknown): ProductId | undefined {
  if (typeof value !== 'string') return undefined;
  const normalized = value.trim().toLowerCase();
  return VALID_PRODUCTS.has(normalized) ? normalized as ProductId : undefined;
}

export function productIdFromRepositoryRef(value: string | null | undefined): ProductId | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const withoutQueryOrHash = trimmed.split(/[?#]/, 1)[0] ?? '';
  const withoutTrailingSlash = withoutQueryOrHash.replace(/\/+$/, '');
  const withoutGitSuffix = withoutTrailingSlash.replace(/\.git$/i, '');
  const segment = withoutGitSuffix.split(/[/:]/).pop()?.trim().toLowerCase() ?? '';
  if (/^(?:agi-)?opengame$/.test(segment)) return 'opengame';
  if (/^(?:agi-)?openmotion$/.test(segment)) return 'openmotion';
  return undefined;
}

export function parseGitConfigRemoteUrls(configText: string): { origin?: string; upstream?: string } {
  const remotes: { origin?: string; upstream?: string } = {};
  let currentRemote: 'origin' | 'upstream' | undefined;
  for (const rawLine of configText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith(';')) continue;
    if (line.startsWith('[')) {
      const match = /^\[remote\s+"([^"]+)"\]$/i.exec(line);
      const name = match?.[1]?.toLowerCase();
      currentRemote = name === 'origin' || name === 'upstream' ? name : undefined;
      continue;
    }
    if (!currentRemote) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim().toLowerCase();
    if (key !== 'url') continue;
    const url = line.slice(eqIndex + 1).trim();
    if (url && !remotes[currentRemote]) remotes[currentRemote] = url;
  }
  return remotes;
}

type NodeFsLike = {
  readFileSync(filePath: string, encoding: 'utf8'): string;
  statSync(filePath: string): { isDirectory(): boolean; isFile(): boolean };
};
type NodePathLike = {
  dirname(filePath: string): string;
  join(...paths: string[]): string;
  resolve(...paths: string[]): string;
};
type NodeUrlLike = {
  fileURLToPath(url: URL | string): string;
};
type NodeProcessLike = {
  env?: Record<string, string | undefined>;
  getBuiltinModule?: (specifier: string) => unknown;
};

function readNodeBuiltins(): { proc: NodeProcessLike; fs: NodeFsLike; path: NodePathLike; url: NodeUrlLike } | null {
  const proc = (globalThis as { process?: NodeProcessLike }).process;
  if (!proc || typeof proc.getBuiltinModule !== 'function') return null;
  const fs = proc.getBuiltinModule('node:fs') as NodeFsLike | undefined;
  const path = proc.getBuiltinModule('node:path') as NodePathLike | undefined;
  const url = proc.getBuiltinModule('node:url') as NodeUrlLike | undefined;
  if (!fs || !path || !url) return null;
  return { proc, fs, path, url };
}

function readGitConfigTexts(rootDir: string, fs: NodeFsLike, path: NodePathLike): string[] {
  const gitEntry = path.join(rootDir, '.git');
  let info: { isDirectory(): boolean; isFile(): boolean };
  try {
    info = fs.statSync(gitEntry);
  } catch {
    return [];
  }
  const candidates: string[] = [];
  if (info.isDirectory()) {
    candidates.push(path.join(gitEntry, 'config'));
  } else if (info.isFile()) {
    try {
      const pointer = fs.readFileSync(gitEntry, 'utf8');
      const match = /^gitdir:\s*(.+)$/im.exec(pointer);
      if (match?.[1]) {
        const gitDir = path.resolve(rootDir, match[1].trim());
        candidates.push(path.join(gitDir, 'config'));
        try {
          const commonDirRaw = fs.readFileSync(path.join(gitDir, 'commondir'), 'utf8').trim();
          if (commonDirRaw) {
            candidates.push(path.join(path.resolve(gitDir, commonDirRaw), 'config'));
          }
        } catch { /* Standard non-worktree gitfile has no commondir. */ }
      }
    } catch { /* Ignore unreadable .git file. */ }
  }
  const contents: string[] = [];
  for (const configPath of candidates) {
    try {
      contents.push(fs.readFileSync(configPath, 'utf8'));
    } catch { /* Ignore missing config candidate. */ }
  }
  return contents;
}

export function resolveNodeProductId(options: {
  env?: Record<string, string | undefined>;
  rootDir?: string;
} = {}): ProductId {
  const builtins = readNodeBuiltins();
  const env = options.env ?? builtins?.proc.env ?? {};

  const fromEnv = parseProductId(new RuntimeEnv(env).get('product'));
  if (fromEnv) return fromEnv;

  const rootDir = options.rootDir
    ?? (builtins ? builtins.path.resolve(builtins.path.dirname(builtins.url.fileURLToPath(import.meta.url)), '..') : undefined);

  if (builtins && rootDir) {
    try {
      const buildInfo = JSON.parse(builtins.fs.readFileSync(builtins.path.join(rootDir, 'shared', 'build-info.json'), 'utf8')) as { product?: unknown };
      const fromBuildInfo = parseProductId(buildInfo?.product);
      if (fromBuildInfo) return fromBuildInfo;
    } catch { /* Build metadata is optional during local development. */ }
  }

  const fromGithubRepo = productIdFromRepositoryRef(env.GITHUB_REPOSITORY);
  if (fromGithubRepo) return fromGithubRepo;

  if (builtins && rootDir) {
    for (const configText of readGitConfigTexts(rootDir, builtins.fs, builtins.path)) {
      const remotes = parseGitConfigRemoteUrls(configText);
      const fromOrigin = productIdFromRepositoryRef(remotes.origin);
      if (fromOrigin) return fromOrigin;
      const fromUpstream = productIdFromRepositoryRef(remotes.upstream);
      if (fromUpstream) return fromUpstream;
    }
  }

  return 'openmotion';
}

let cachedNodeProductId: ProductId | undefined;

export function currentProductId(): ProductId {
  if (typeof __OD_MOUNTED_PRODUCT__ !== 'undefined') return __OD_MOUNTED_PRODUCT__;
  if (typeof window !== 'undefined') {
    const injected = parseProductId((globalThis as { __OM_SOURCE_PRODUCT__?: unknown }).__OM_SOURCE_PRODUCT__);
    if (injected) return injected;
    const fromBuild = typeof __OM_BUILD_PRODUCT__ !== 'undefined' ? parseProductId(__OM_BUILD_PRODUCT__) : undefined;
    if (fromBuild) return fromBuild;
    return 'openmotion';
  }
  const proc = (globalThis as { process?: NodeProcessLike }).process;
  const fromEnv = parseProductId(new RuntimeEnv(proc?.env ?? {}).get('product'));
  if (fromEnv) return fromEnv;
  if (!cachedNodeProductId) cachedNodeProductId = resolveNodeProductId();
  return cachedNodeProductId;
}

export const PRODUCT_ID: ProductId = currentProductId();
export const PRODUCT_UTM_SOURCE: ProductId = PRODUCT_ID;

export type MonetizationShortlinkTarget = 'd' | 'r' | 'p';
export type MonetizationModality = 'image' | 'video' | 'audio' | 'all';
export type PlacementContextKind = 'tpl' | 'hub' | 'skl';

export type PlacementContextOptions = {
  /** Explicit 5th-segment context kind (`tpl`, `hub`, or `skl`). */
  contextKind?: PlacementContextKind;
  /** Explicit 5th-segment raw context ID. */
  contextId?: string | null;
  /** Convenience aliases resolved in priority order: explicit context -> templateId -> gameId -> hubId -> skillId. */
  templateId?: string | null;
  gameId?: string | null;
  hubId?: string | null;
  skillId?: string | null;
  /** Optional 6th-segment sub-gate / slot identifier (e.g. `hero`, `failure_topup`, `handoff_card`). */
  subGate?: string | null;
};

export type MonetizationShortlinkInput = {
  target: MonetizationShortlinkTarget;
  entryId: string;
  product?: ProductId;
  channel?: string | null;
  host?: string | null;
  touchpoint?: string | null;
  studioId?: string | null;
  modality?: string | null;
  /** Optional environment console base URL (e.g. OPENDESIGN_CONSOLE_URL) overriding the default production host. */
  consoleUrl?: string | null;
  placementId?: string | null;
  templateId?: string | null;
  gameId?: string | null;
  hubId?: string | null;
  skillId?: string | null;
  subGate?: string | null;
};

export type DecodedMonetizationShortlink = {
  version: 'v1';
  target: MonetizationShortlinkTarget;
  entryId: string;
  product: ProductId;
  channel: string;
  host: string;
  touchpoint: string;
  studioId: string;
  modality: MonetizationModality;
  placementId: string;
  destinationUrl: string;
};

const SHORTLINK_ORIGIN = 'https://open-design.ai';
const SHORTLINK_PREFIX = `${SHORTLINK_ORIGIN}/t/`;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const B64URL_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const B64URL_DECODE = new Int16Array(128).fill(-1);
for (let i = 0; i < B64URL_ALPHABET.length; i++) {
  B64URL_DECODE[B64URL_ALPHABET.charCodeAt(i)] = i;
}

const VALID_MODALITIES = new Set<string>(['image', 'video', 'audio', 'all']);
const VALID_TARGETS = new Set<string>(['d', 'r', 'p']);
const SAFE_SHORTLINK_SEGMENT = /^[a-z0-9][a-z0-9_-]{0,63}$/;

function bytesToBase64Url(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const has1 = i + 1 < bytes.length;
    const has2 = i + 2 < bytes.length;
    const b1 = has1 ? bytes[i + 1] : 0;
    const b2 = has2 ? bytes[i + 2] : 0;
    out += B64URL_ALPHABET[b0 >> 2];
    out += B64URL_ALPHABET[((b0 & 0x03) << 4) | (b1 >> 4)];
    if (has1) out += B64URL_ALPHABET[((b1 & 0x0f) << 2) | (b2 >> 6)];
    if (has2) out += B64URL_ALPHABET[b2 & 0x3f];
  }
  return out;
}

function base64UrlToBytes(input: string): Uint8Array | null {
  if (!input || input.length % 4 === 1) return null;
  const fullGroups = Math.floor(input.length / 4);
  const rem = input.length % 4;
  const byteLength = fullGroups * 3 + (rem === 2 ? 1 : rem === 3 ? 2 : 0);
  const out = new Uint8Array(byteLength);
  let outIdx = 0;
  for (let i = 0; i < input.length; i += 4) {
    const c0 = input.charCodeAt(i);
    const c1 = input.charCodeAt(i + 1);
    const v0 = c0 < 128 ? B64URL_DECODE[c0] : -1;
    const v1 = c1 < 128 ? B64URL_DECODE[c1] : -1;
    if (v0 < 0 || v1 < 0) return null;
    const remaining = input.length - i;
    if (remaining === 2) {
      if ((v1 & 0x0f) !== 0) return null;
      out[outIdx++] = (v0 << 2) | (v1 >> 4);
      break;
    }
    const c2 = input.charCodeAt(i + 2);
    const v2 = c2 < 128 ? B64URL_DECODE[c2] : -1;
    if (v2 < 0) return null;
    if (remaining === 3) {
      if ((v2 & 0x03) !== 0) return null;
      out[outIdx++] = (v0 << 2) | (v1 >> 4);
      out[outIdx++] = ((v1 & 0x0f) << 4) | (v2 >> 2);
      break;
    }
    const c3 = input.charCodeAt(i + 3);
    const v3 = c3 < 128 ? B64URL_DECODE[c3] : -1;
    if (v3 < 0) return null;
    out[outIdx++] = (v0 << 2) | (v1 >> 4);
    out[outIdx++] = ((v1 & 0x0f) << 4) | (v2 >> 2);
    out[outIdx++] = ((v2 & 0x03) << 6) | v3;
  }
  return out;
}

function uuidToBase64Url(entryId: string): string {
  if (!UUID_PATTERN.test(entryId)) {
    throw new Error('INVALID_ENTRY_UUID');
  }
  const hex = entryId.replace(/-/g, '').toLowerCase();
  const bytes = new Uint8Array(16);
  for (let i = 0; i < 16; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytesToBase64Url(bytes);
}

function base64UrlToUuid(encoded: string): string | null {
  if (encoded.length !== 22) return null;
  const bytes = base64UrlToBytes(encoded);
  if (!bytes || bytes.length !== 16) return null;
  let hex = '';
  for (let i = 0; i < 16; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function sanitizeSegment(raw: string | undefined | null, fallback: string, maxLength: number): string {
  const cleaned = (raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/_{2,}/g, '_')
    .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '')
    .slice(0, maxLength)
    .replace(/[^a-z0-9]+$/g, '');
  return cleaned || fallback;
}

function normalizeModality(raw: string | undefined | null): MonetizationModality {
  const cleaned = (raw ?? '').trim().toLowerCase();
  return VALID_MODALITIES.has(cleaned) ? cleaned as MonetizationModality : 'all';
}

export function attributedEntryIdFor(product: ProductId, uuid: string): string {
  return product === 'openmotion' ? uuid : `${product}-${uuid}`;
}

export function attributedEntryId(uuid: string): string {
  return attributedEntryIdFor(currentProductId(), uuid);
}

const MAX_PLACEMENT_ID_LENGTH = 128;
const PLACEMENT_PREFIX_MIN_LENGTH = 8;
const PLACEMENT_SUBGATE_MAX_LENGTH = 24;
const PLACEMENT_SUBGATE_MIN_LENGTH = 8;

function sanitizeContextSlug(raw: string | undefined | null): string {
  return (raw ?? '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/_{2,}/g, '_')
    .replace(/^[^a-zA-Z0-9]+|[^a-zA-Z0-9]+$/g, '');
}

function resolvePlacementContextSegment(context?: PlacementContextOptions | null): { kind: PlacementContextKind; slug: string } | null {
  if (!context) return null;
  if (context.contextKind && context.contextId) {
    const slug = sanitizeContextSlug(context.contextId);
    if (slug) return { kind: context.contextKind, slug };
  }
  const candidates: Array<[PlacementContextKind, string | null | undefined]> = [
    ['tpl', context.templateId],
    ['tpl', context.gameId],
    ['hub', context.hubId],
    ['skl', context.skillId],
  ];
  for (const [kind, raw] of candidates) {
    const slug = sanitizeContextSlug(raw);
    if (slug) return { kind, slug };
  }
  return null;
}

function trimSegmentTo(segment: string, maxLength: number): string {
  if (segment.length <= maxLength) return segment;
  const trimmed = segment.slice(0, maxLength).replace(/[^a-zA-Z0-9]+$/g, '');
  return trimmed || segment.slice(0, maxLength).replace(/[^a-zA-Z0-9_-]+$/g, '');
}

export function buildPlacementId(
  channel?: string | null,
  hostOrSurface?: string | null,
  studioId?: string | null,
  modality?: string | null,
  context?: PlacementContextOptions | null,
): string {
  const base = [
    sanitizeSegment(channel, 'unknown', 31),
    sanitizeSegment(hostOrSurface, 'unknown', 31),
    sanitizeSegment(studioId, 'unknown', 31),
    sanitizeSegment(modality, 'all', 31),
  ];
  const ctx = resolvePlacementContextSegment(context);
  if (!ctx) {
    const joined = base.join('__');
    return joined.length <= MAX_PLACEMENT_ID_LENGTH
      ? joined
      : joined.slice(0, MAX_PLACEMENT_ID_LENGTH).replace(/[^a-z0-9]+$/g, '');
  }

  let ctxSegment = `${ctx.kind}_${ctx.slug}`;
  let subGate = context?.subGate ? sanitizeSegment(context.subGate, '', PLACEMENT_SUBGATE_MAX_LENGTH) : '';
  const assemble = () => [...base, ctxSegment, ...(subGate ? [subGate] : [])].join('__');
  let joined = assemble();
  if (joined.length <= MAX_PLACEMENT_ID_LENGTH) return joined;

  // Priority 1: compress surface/host first, then channel, studioId, and modality, so the context segment stays intact.
  const shrinkOrder = [1, 0, 2, 3] as const;
  for (const index of shrinkOrder) {
    if (joined.length <= MAX_PLACEMENT_ID_LENGTH) break;
    const current = base[index]!;
    if (current.length <= PLACEMENT_PREFIX_MIN_LENGTH) continue;
    const excess = joined.length - MAX_PLACEMENT_ID_LENGTH;
    const targetLen = Math.max(PLACEMENT_PREFIX_MIN_LENGTH, current.length - excess);
    base[index] = trimSegmentTo(current, targetLen) || current.slice(0, PLACEMENT_PREFIX_MIN_LENGTH);
    joined = assemble();
  }

  // Priority 2: compress or drop the optional 6th subGate segment before touching the 5th context segment.
  if (joined.length > MAX_PLACEMENT_ID_LENGTH && subGate) {
    const excess = joined.length - MAX_PLACEMENT_ID_LENGTH;
    if (subGate.length - excess >= PLACEMENT_SUBGATE_MIN_LENGTH) {
      subGate = trimSegmentTo(subGate, subGate.length - excess);
    } else {
      // Drop subGate only when needed to keep the tpl_/hub_/skl_ context segment intact.
      subGate = '';
    }
    joined = assemble();
  }

  // Priority 3: trim only the slug portion of the 5th segment, always preserving the `tpl_`/`hub_`/`skl_` prefix.
  if (joined.length > MAX_PLACEMENT_ID_LENGTH) {
    const prefix = `${ctx.kind}_`;
    const otherLen = [...base, ...(subGate ? [subGate] : [])].join('__').length + 2;
    const maxCtxLen = Math.max(prefix.length + 1, MAX_PLACEMENT_ID_LENGTH - otherLen);
    const maxSlugLen = Math.max(1, maxCtxLen - prefix.length);
    const trimmedSlug = trimSegmentTo(ctx.slug, maxSlugLen) || ctx.slug.slice(0, maxSlugLen);
    ctxSegment = `${prefix}${trimmedSlug}`;
    joined = assemble();
  }

  return joined.length <= MAX_PLACEMENT_ID_LENGTH
    ? joined
    : joined.slice(0, MAX_PLACEMENT_ID_LENGTH).replace(/[^a-zA-Z0-9]+$/g, '');
}

export function cleanBillingUrl(target: MonetizationShortlinkTarget, consoleUrl?: string | null): string {
  const defaultDest =
    target === 'd'
      ? 'https://open-design.ai/cloud/dashboard?billing=plan'
      : target === 'r'
        ? 'https://open-design.ai/cloud/dashboard?billing=recharge'
        : 'https://open-design.ai/pricing/';
  const trimmed = consoleUrl?.trim();
  if (!trimmed || /[\u0000-\u001f\u007f]/.test(trimmed)) return defaultDest;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return defaultDest;
    if (parsed.username || parsed.password) return defaultDest;
    if (target === 'p') return new URL('/pricing/', parsed.origin).href;
    // Collapse repeated slashes so inputs like `https://host//evil.test` cannot trigger protocol-relative origin swaps.
    const normalizedPath = parsed.pathname.replace(/\/+/g, '/').replace(/\/+$/, '');
    const pathname =
      normalizedPath === '/dashboard' || normalizedPath.endsWith('/dashboard')
        ? normalizedPath
        : `${normalizedPath}/dashboard`;
    const dest = new URL(parsed.origin);
    dest.pathname = pathname;
    dest.searchParams.set('billing', target === 'd' ? 'plan' : 'recharge');
    if (dest.origin !== parsed.origin) return defaultDest;
    return dest.href;
  } catch {
    return defaultDest;
  }
}

export function directAttributedBillingUrl(
  input: MonetizationShortlinkInput,
  nowIso: string = new Date().toISOString(),
): string {
  if (!VALID_TARGETS.has(input.target)) {
    throw new Error('INVALID_SHORTLINK_TARGET');
  }
  if (!UUID_PATTERN.test(input.entryId)) {
    throw new Error('INVALID_ENTRY_UUID');
  }
  const product: ProductId = input.product && VALID_PRODUCTS.has(input.product) ? input.product : currentProductId();
  const normalizedEntryId = input.entryId.toLowerCase();
  const url = new URL(cleanBillingUrl(input.target, input.consoleUrl));
  url.searchParams.set('od_origin', product);
  url.searchParams.set('od_entry_id', attributedEntryIdFor(product, normalizedEntryId));
  url.searchParams.set('od_entry_source', sanitizeSegment(input.touchpoint, 'unknown', 64));
  url.searchParams.set('od_entry_at', nowIso);
  const customPlacementId = input.placementId?.trim();
  const safePlacementId = customPlacementId && /^[A-Za-z0-9_-]{1,128}$/.test(customPlacementId)
    ? customPlacementId
    : undefined;
  url.searchParams.set(
    'od_placement_id',
    safePlacementId ?? buildPlacementId(input.channel, input.host, input.studioId, input.modality, {
      templateId: input.templateId,
      gameId: input.gameId,
      hubId: input.hubId,
      skillId: input.skillId,
      subGate: input.subGate,
    }),
  );
  return url.toString();
}

export function encodeMonetizationShortlink(input: MonetizationShortlinkInput): string {
  if (!VALID_TARGETS.has(input.target)) {
    throw new Error('INVALID_SHORTLINK_TARGET');
  }
  const product: ProductId = input.product && VALID_PRODUCTS.has(input.product) ? input.product : currentProductId();
  const uuidB64Url = uuidToBase64Url(input.entryId);
  const channel = sanitizeSegment(input.channel, 'unknown', 31);
  const host = sanitizeSegment(input.host, 'unknown', 31);
  const touchpoint = sanitizeSegment(input.touchpoint, 'unknown', 64);
  const studioId = sanitizeSegment(input.studioId, 'unknown', 31);
  const modality = normalizeModality(input.modality);
  const plaintext = ['v1', input.target, uuidB64Url, product, channel, host, touchpoint, studioId, modality].join('|');
  const encoded = bytesToBase64Url(new TextEncoder().encode(plaintext));
  return `${SHORTLINK_PREFIX}${encoded}`;
}

export function decodeMonetizationShortlink(tokenOrUrl: string): DecodedMonetizationShortlink | null {
  if (typeof tokenOrUrl !== 'string' || !tokenOrUrl) return null;
  let token = tokenOrUrl;
  if (tokenOrUrl.startsWith('https://') || tokenOrUrl.startsWith('http://')) {
    try {
      const parsed = new URL(tokenOrUrl);
      if (parsed.origin !== SHORTLINK_ORIGIN || parsed.search || parsed.hash || !parsed.pathname.startsWith('/t/')) {
        return null;
      }
      token = parsed.pathname.slice(3);
      if (!token || token.includes('/')) return null;
    } catch {
      return null;
    }
  }
  const bytes = base64UrlToBytes(token);
  if (!bytes) return null;
  let plaintext: string;
  try {
    plaintext = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
  const parts = plaintext.split('|');
  if (parts.length !== 9) return null;
  const [version, target, uuidB64Url, product, channel, host, touchpoint, studioId, modality] = parts;
  if (version !== 'v1') return null;
  if (!VALID_TARGETS.has(target)) return null;
  const entryId = base64UrlToUuid(uuidB64Url);
  if (!entryId) return null;
  if (!VALID_PRODUCTS.has(product)) return null;
  if (!SAFE_SHORTLINK_SEGMENT.test(channel) || !SAFE_SHORTLINK_SEGMENT.test(host) || !SAFE_SHORTLINK_SEGMENT.test(touchpoint) || !SAFE_SHORTLINK_SEGMENT.test(studioId)) {
    return null;
  }
  if (!VALID_MODALITIES.has(modality)) return null;
  const typedTarget = target as MonetizationShortlinkTarget;
  return {
    version: 'v1',
    target: typedTarget,
    entryId,
    product: product as ProductId,
    channel,
    host,
    touchpoint,
    studioId,
    modality: modality as MonetizationModality,
    placementId: buildPlacementId(channel, host, studioId, modality),
    destinationUrl: cleanBillingUrl(typedTarget),
  };
}

export function mcpAccountRecoveryUrl(
  hookId: 'mcp_balance_low' | 'mcp_plan_upgrade',
  product: ProductId = PRODUCT_ID,
): string {
  const placementId =
    hookId === 'mcp_balance_low'
      ? 'local_app__mcp__all__media__mcp_402'
      : 'local_app__mcp__all__media__mcp_plan_gate';
  return `https://apps.open-design.ai/account?hook_id=${hookId}&od_origin=${product}&od_placement_id=${placementId}`;
}

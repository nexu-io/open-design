import { LEGACY_API_PREFIX } from '../../../shared/api-paths.ts';
import { OPENDESIGN_BRAND } from '../brand.ts';
import { fetchWithRetryAfter } from '../crypto.ts';
import { CHANNEL_STATIC_COPY, channelMessages } from '../i18n.ts';
import type { DecryptedChannel, OutboundChannelMessage } from '../types.ts';

export type UploadedFeishuImage = { imageKey: string; alt: string };
export type FeishuUploadFileType = 'mp4' | 'opus' | 'pdf' | 'doc' | 'xls' | 'ppt' | 'stream';
export type FeishuFileMessageType = 'media' | 'audio' | 'file';

export type UploadedFeishuFile = {
  fileKey: string;
  filename: string;
  fileType: FeishuUploadFileType;
  msgType: FeishuFileMessageType;
  imageKey?: string;
  fallbackSource?: {
    bytes: Buffer;
    filename: string;
    mimeType: string;
  };
};

const FEISHU_MAX_MARKDOWN_TABLES = 2;
const FEISHU_MAX_TABLE_DATA_ROWS = 5;
const FEISHU_MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const FEISHU_MAX_FILE_BYTES = 30 * 1024 * 1024;

const FEISHU_IMAGE_EXT_BY_MIME: Readonly<Record<string, string>> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/bmp': '.bmp',
  'image/tiff': '.tiff',
  'image/x-icon': '.ico',
  'image/heic': '.heic',
};

const FEISHU_IMAGE_MIME_BY_EXT: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  ico: 'image/x-icon',
  heic: 'image/heic',
};

function normalizeFeishuImageUpload(
  filename: string,
  mimeType?: string,
): { filename: string; mimeType: string } {
  const trimmedName = (filename || '').trim() || 'image';
  const extMatch = /\.([a-z0-9]{2,5})$/i.exec(trimmedName);
  const rawExt = extMatch?.[1]?.toLowerCase() ?? '';
  const cleanedMime = (mimeType || '').split(';')[0]?.trim().toLowerCase() ?? '';
  const resolvedMime = (cleanedMime && FEISHU_IMAGE_EXT_BY_MIME[cleanedMime])
    ? (cleanedMime === 'image/jpg' ? 'image/jpeg' : cleanedMime)
    : (FEISHU_IMAGE_MIME_BY_EXT[rawExt] ?? 'image/png');
  const expectedExt = FEISHU_IMAGE_EXT_BY_MIME[resolvedMime] ?? '.png';
  const extMime = rawExt ? FEISHU_IMAGE_MIME_BY_EXT[rawExt] : undefined;
  const resolvedFilename = extMime === resolvedMime
    ? trimmedName
    : `${trimmedName.replace(/\.[a-z0-9]{2,5}$/i, '') || 'image'}${expectedExt}`;
  return { filename: resolvedFilename, mimeType: resolvedMime };
}

export function feishuBaseUrl(domain?: 'feishu' | 'lark'): string {
  return domain === 'lark'
    ? ['https://open', 'larksuite', 'com'].join('.')
    : ['https://open', 'feishu', 'cn'].join('.');
}

export function isChineseFeishuText(text: string): boolean {
  return /[\u4e00-\u9fff]/.test(text);
}

function splitMarkdownTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((cell) => cell.trim());
}

function isMarkdownTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|') || !trimmed.includes('-')) return false;
  const cells = splitMarkdownTableRow(trimmed);
  return cells.length >= 2 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

function formatTableAsBullets(headerCells: string[], rows: string[][]): string {
  return rows
    .map((cells) => {
      const first = cells[0]?.trim() || '—';
      const rest: string[] = [];
      for (let i = 1; i < Math.max(headerCells.length, cells.length); i += 1) {
        const value = cells[i]?.trim();
        if (!value) continue;
        const label = headerCells[i]?.trim();
        rest.push(label ? `${label}: ${value}` : value);
      }
      return rest.length > 0 ? `• **${first}** — ${rest.join(' · ')}` : `• **${first}**`;
    })
    .join('\n');
}

function enforceFeishuTableLimits(text: string): string {
  const lines = text.split('\n');
  const out: string[] = [];
  let inFence = false;
  let keptTables = 0;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      out.push(line);
      i += 1;
      continue;
    }

    if (
      !inFence
      && line.includes('|')
      && i + 1 < lines.length
      && isMarkdownTableSeparator(lines[i + 1]!)
    ) {
      const headerCells = splitMarkdownTableRow(line);
      const sepLine = lines[i + 1]!;
      const dataLines: string[] = [];
      let j = i + 2;
      while (j < lines.length) {
        const candidate = lines[j]!;
        if (/^\s*```/.test(candidate) || !candidate.trim() || !candidate.includes('|')) break;
        dataLines.push(candidate);
        j += 1;
      }

      if (dataLines.length > 0) {
        if (keptTables < FEISHU_MAX_MARKDOWN_TABLES && dataLines.length <= FEISHU_MAX_TABLE_DATA_ROWS) {
          keptTables += 1;
          out.push(line, sepLine, ...dataLines);
        } else {
          const rows = dataLines.map((rowLine) => splitMarkdownTableRow(rowLine));
          out.push(formatTableAsBullets(headerCells, rows));
        }
        i = j;
        continue;
      }
    }

    out.push(line);
    i += 1;
  }

  return out.join('\n');
}

function rewriteMarkdownImagesOutsideFences(
  text: string,
  opts?: { hasUploadedImages?: boolean },
): string {
  const legacyAssetsSegment = `${LEGACY_API_PREFIX}/assets/`;
  const parts = (text || '').split(/(```[\s\S]*?```)/g);
  return parts
    .map((part, idx) => {
      if (idx % 2 === 1) return part;
      return part.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (full, altRaw: string, urlRaw: string) => {
        const url = urlRaw.trim();
        const alt = altRaw.trim();
        if (url.startsWith('img_')) {
          return full;
        }
        const isWorkspaceFileContent = /\/(?:motion-api|cloud-api|api)\/super-agent\/file-content(?:[?#]|$)/i.test(url);
        const isLocalAsset = url.includes(legacyAssetsSegment)
          || url.includes('/cloud-api/assets/')
          || isWorkspaceFileContent
          || /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\//i.test(url);
        if (opts?.hasUploadedImages && isLocalAsset) {
          return '';
        }
        if (isWorkspaceFileContent) {
          return `🖼️ ${alt || 'Image'}`;
        }
        if (/^https?:\/\//i.test(url)) {
          return `[🖼️ ${alt || CHANNEL_STATIC_COPY.feishuViewImage}](${url})`;
        }
        return `🖼️ ${alt || 'Image'}`;
      });
    })
    .join('');
}

/**
 * Rewrites Markdown image syntax and enforces Feishu Card 2.0 table limits before placing
 * content into an interactive card, preventing ErrCode 11310 and ErrCode 230099.
 */
export function sanitizeFeishuCardMarkdown(
  text: string,
  opts?: { hasUploadedImages?: boolean },
): string {
  const imageSafe = rewriteMarkdownImagesOutsideFences(text, opts);
  const tableSafe = enforceFeishuTableLimits(imageSafe);
  return tableSafe.replace(/\n{3,}/g, '\n\n').trim();
}

function hasRichFeishuMarkdown(text: string): boolean {
  const raw = (text || '').trim();
  if (!raw) return false;
  if (/```[\s\S]*?```/.test(raw)) return true;
  const lines = raw.split('\n');
  let listLines = 0;
  let inFence = false;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    if (/^#{1,4}\s+\S/.test(line.trim())) return true;
    if (/^>\s+\S/.test(line.trim())) return true;
    if (line.includes('|') && i + 1 < lines.length && isMarkdownTableSeparator(lines[i + 1]!)) {
      return true;
    }
    if (/^(?:[-*•]|\d+\.)\s+\S/.test(line.trim())) {
      listLines += 1;
      if (listLines >= 3) return true;
    }
  }
  return false;
}

export function shouldUseFeishuCard(
  message: OutboundChannelMessage,
  uploadedImageCount = 0,
): boolean {
  const hasSafeLinks = Boolean(message.links?.some((link) => /^https?:\/\//i.test(link.url)));
  const hasSafePortals = Boolean(message.brandPortals?.some((link) => /^https?:\/\//i.test(link.url)));
  return Boolean(
    message.forceCard
    || message.title
    || message.subtitle
    || message.footer
    || uploadedImageCount > 0
    || hasSafeLinks
    || hasSafePortals
    || (message.actions && message.actions.length > 0)
    || hasRichFeishuMarkdown(message.text),
  );
}

function feishuHeaderTemplate(tone?: OutboundChannelMessage['cardTone']): string {
  switch (tone) {
    case 'working':
      return 'wathet';
    case 'done':
      return 'green';
    case 'error':
      return 'red';
    case 'approval':
      return 'orange';
    default:
      return 'indigo';
  }
}

function feishuStatusTag(
  tone: OutboundChannelMessage['cardTone'],
  statusLabel: string | undefined,
  isZh: boolean,
): { text: string; color: string } | null {
  const copy = channelMessages(isZh);
  const custom = statusLabel?.trim();
  const color = tone === 'working'
    ? 'wathet'
    : tone === 'done'
      ? 'green'
      : tone === 'approval'
        ? 'orange'
        : tone === 'error'
          ? 'red'
          : 'blue';
  if (custom) {
    return { text: custom.slice(0, 20), color };
  }
  switch (tone) {
    case 'working':
      return { text: copy.statusWorking, color: 'wathet' };
    case 'done':
      return { text: copy.statusDone, color: 'green' };
    case 'approval':
      return { text: copy.statusConfirm, color: 'orange' };
    case 'error':
      return { text: copy.statusAttention, color: 'red' };
    case 'info':
      return { text: copy.statusInfo, color: 'blue' };
    default:
      return null;
  }
}

function feishuDefaultTitle(
  tone: OutboundChannelMessage['cardTone'],
  isZh: boolean,
): string {
  const copy = channelMessages(isZh);
  switch (tone) {
    case 'working':
      return `${OPENDESIGN_BRAND.name} · ${copy.feishuTitleWorking}`;
    case 'approval':
      return `${OPENDESIGN_BRAND.name} · ${copy.feishuTitleApproval}`;
    case 'error':
      return `${OPENDESIGN_BRAND.name} · ${copy.feishuTitleError}`;
    default:
      return OPENDESIGN_BRAND.name;
  }
}

function extractFileExtension(filename: string): string {
  const trimmed = (filename || '').trim();
  const dotIdx = trimmed.lastIndexOf('.');
  if (dotIdx <= 0 || dotIdx === trimmed.length - 1) return '';
  return trimmed.slice(dotIdx + 1).toLowerCase();
}

export function resolveFeishuFileType(filename: string, mimeType: string): FeishuUploadFileType {
  const ext = extractFileExtension(filename);
  const rawMime = (mimeType || '').toLowerCase();
  const cleanMime = rawMime.split(';')[0]?.trim() ?? '';
  if (ext === 'mp4' || cleanMime === 'video/mp4') return 'mp4';
  if (ext === 'opus' || cleanMime === 'audio/opus' || (cleanMime === 'audio/ogg' && rawMime.includes('opus'))) {
    return 'opus';
  }
  if (ext === 'pdf' || cleanMime === 'application/pdf') return 'pdf';
  if (ext === 'doc' || ext === 'docx' || cleanMime.includes('word')) return 'doc';
  if (ext === 'xls' || ext === 'xlsx' || cleanMime.includes('spreadsheet') || cleanMime.includes('excel')) return 'xls';
  if (ext === 'ppt' || ext === 'pptx' || cleanMime.includes('presentation') || cleanMime.includes('powerpoint')) return 'ppt';
  return 'stream';
}

export function resolveFeishuFileMessageType(fileType: FeishuUploadFileType): FeishuFileMessageType {
  if (fileType === 'mp4') return 'media';
  if (fileType === 'opus') return 'audio';
  return 'file';
}

const FEISHU_FILE_EXT_BY_MIME: Readonly<Record<string, string>> = {
  ...FEISHU_IMAGE_EXT_BY_MIME,
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
  'audio/opus': '.opus',
  'audio/mpeg': '.mp3',
  'audio/wav': '.wav',
  'audio/mp4': '.m4a',
  'audio/ogg': '.ogg',
  'application/pdf': '.pdf',
  'application/msword': '.doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.ms-excel': '.xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'application/vnd.ms-powerpoint': '.ppt',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx',
};

const FEISHU_DEFAULT_EXT_BY_FILE_TYPE: Readonly<Partial<Record<FeishuUploadFileType, string>>> = {
  mp4: '.mp4',
  opus: '.opus',
  pdf: '.pdf',
  doc: '.docx',
  xls: '.xlsx',
  ppt: '.pptx',
};

/**
 * Feishu error codes that indicate auth/permission/rate-limit/size/target errors rather than
 * media format incompatibility; retrying with a `stream` upload would either fail identically
 * or waste bandwidth.
 */
const FEISHU_NON_FALLBACK_ERROR_CODES = new Set<number>([
  99991661, // missing token
  99991663, // invalid/expired tenant_access_token
  99991664, // invalid app_access_token
  99991668, // invalid user_access_token
  99991671, // insufficient app permissions
  99991672, // missing required API scope
  99991400, // legacy rate limit
  99991403, // forbidden
  234006, // file exceeds 30MB size limit
  234007, // bot disabled / app unavailable
  230002, // bot not in chat
  230006, // bot capability disabled
  230011, // reply target not found or recalled
  230013, // bot has no permission to send to target
]);

function shouldFallbackToStream(attempt: { status?: number; code?: number }): boolean {
  // Never re-upload or send a second copy on transport/timeout errors (status undefined) or 5xx,
  // where Feishu may have already accepted the first message, nor on auth/permission/rate-limit/target errors.
  if (attempt.status === undefined) return false;
  if (attempt.status >= 500 || attempt.status === 401 || attempt.status === 403 || attempt.status === 429) {
    return false;
  }
  if (attempt.code !== undefined && FEISHU_NON_FALLBACK_ERROR_CODES.has(attempt.code)) {
    return false;
  }
  return true;
}

function normalizeFeishuFileName(
  filename: string,
  fileType: FeishuUploadFileType,
  mimeType: string,
): string {
  const trimmed = (filename || '').trim() || 'file';
  if (fileType === 'mp4') {
    if (/^[^.].*\.mp4$/i.test(trimmed)) return trimmed;
    const stem = trimmed.replace(/^\.mp4$/i, '').trim();
    return `${stem || 'video'}.mp4`;
  }
  if (fileType === 'opus') {
    if (/^[^.].*\.opus$/i.test(trimmed)) return trimmed;
    if (/\.ogg$/i.test(trimmed)) {
      const stem = trimmed.slice(0, -4).trim();
      return `${stem || 'audio'}.opus`;
    }
    const stem = trimmed.replace(/^\.opus$/i, '').trim();
    return `${stem || 'audio'}.opus`;
  }
  if (extractFileExtension(trimmed)) return trimmed;
  const cleanMime = (mimeType || '').split(';')[0]?.trim().toLowerCase() ?? '';
  const inferredExt = FEISHU_FILE_EXT_BY_MIME[cleanMime] ?? FEISHU_DEFAULT_EXT_BY_FILE_TYPE[fileType] ?? '.bin';
  return `${trimmed}${inferredExt}`;
}

export function buildFeishuCardPayload(
  message: OutboundChannelMessage,
  uploadedImages: readonly UploadedFeishuImage[] = [],
): Record<string, unknown> {
  const sanitizedText = sanitizeFeishuCardMarkdown(message.text, {
    hasUploadedImages: uploadedImages.length > 0,
  });
  const isZh = isChineseFeishuText(`${message.title ?? ''} ${message.subtitle ?? ''} ${message.text}`);
  const copy = channelMessages(isZh);
  const hasExplicitTitle = Boolean(message.title?.trim());
  const resolvedTitle = message.title?.trim() || feishuDefaultTitle(message.cardTone, isZh);
  const resolvedSubtitle = message.subtitle?.trim()
    || (!hasExplicitTitle
      ? `${OPENDESIGN_BRAND.slogan} · ${copy.brandTagline}`
      : undefined);
  const tag = feishuStatusTag(message.cardTone, message.statusLabel, isZh)
    ?? (!hasExplicitTitle ? { text: OPENDESIGN_BRAND.name, color: 'blue' } : null);

  const elements: Array<Record<string, unknown>> = [
    { tag: 'markdown', content: sanitizedText || ' ' },
  ];

  for (const img of uploadedImages) {
    elements.push({
      tag: 'img',
      img_key: img.imageKey,
      alt: { tag: 'plain_text', content: (img.alt || 'Image').slice(0, 60) },
      scale_type: 'fit_horizontal',
      preview: true,
    });
  }

  const actions = (message.actions ?? []).slice(0, 3);
  const safeLinks = (message.links ?? []).filter((link) => /^https?:\/\//i.test(link.url)).slice(0, 4);

  if (actions.length > 0 || safeLinks.length > 0) {
    elements.push({ tag: 'hr' });
  }

  if (actions.length > 0) {
    elements.push({
      tag: 'column_set',
      flex_mode: 'none',
      horizontal_spacing: '8px',
      columns: actions.map((act) => ({
        tag: 'column',
        width: 'auto',
        vertical_align: 'center',
        elements: [
          {
            tag: 'button',
            text: { tag: 'plain_text', content: act.label.slice(0, 30) },
            type: act.kind === 'approve' || act.kind === 'deploy' || act.kind === 'pairing_approve' ? 'primary' : 'danger',
            behaviors: [
              {
                type: 'callback',
                value: {
                  kind: act.kind,
                  targetId: act.id,
                  ...(act.sessionId ? { sessionId: act.sessionId } : {}),
                  chatId: message.chatId,
                  group: Boolean(message.contextMeta?.feishuGroup),
                  ...(message.threadId ? { threadId: message.threadId } : {}),
                  locale: copy.localeCode,
                },
              },
            ],
          },
        ],
      })),
    });
  }

  if (safeLinks.length > 0) {
    // Keep up to 3 links on a single left-aligned row (1x3), and split 4+ into compact rows of 2.
    const formatButtonLabel = (raw: string): string => {
      const cleaned = raw.trim();
      return cleaned.length > 24 ? `${cleaned.slice(0, 23)}…` : cleaned;
    };
    const rowSize = safeLinks.length <= 3 ? safeLinks.length : 2;
    for (let rowStart = 0; rowStart < safeLinks.length; rowStart += rowSize) {
      const row = safeLinks.slice(rowStart, rowStart + rowSize);
      elements.push({
        tag: 'column_set',
        flex_mode: 'none',
        horizontal_align: 'left',
        horizontal_spacing: '8px',
        columns: row.map((link, offset) => {
          const idx = rowStart + offset;
          return {
            tag: 'column',
            width: 'auto',
            vertical_align: 'center',
            elements: [
              {
                tag: 'button',
                text: { tag: 'plain_text', content: formatButtonLabel(link.label) },
                type:
                  idx === 0
                  && actions.length === 0
                  && (message.cardTone === 'done' || message.cardTone === 'approval')
                    ? 'primary'
                    : 'default',
                behaviors: [
                  {
                    type: 'open_url',
                    default_url: link.url,
                    pc_url: link.url,
                    ios_url: link.url,
                    android_url: link.url,
                  },
                ],
              },
            ],
          };
        }),
      });
    }
  }

  const footerLines: string[] = [];
  const footer = message.footer?.trim();
  if (footer) {
    footerLines.push(`<font color='grey'>${footer.slice(0, 220)}</font>`);
  }
  const safePortals = (message.brandPortals ?? [])
    .filter((portal) => /^https?:\/\//i.test(portal.url))
    .slice(0, 6);
  if (safePortals.length > 0) {
    const portalLinks = safePortals
      .map((portal) => `[${portal.label.replace(/[[\]]/g, '').trim()}](${portal.url})`)
      .join(' · ');
    footerLines.push(`<font color='grey'>${OPENDESIGN_BRAND.name} · ${OPENDESIGN_BRAND.slogan}</font> · ${portalLinks}`);
  }
  if (footerLines.length > 0) {
    elements.push({
      tag: 'markdown',
      content: footerLines.join('\n'),
    });
  }

  const header: Record<string, unknown> = {
    title: { tag: 'plain_text', content: resolvedTitle.slice(0, 80) },
    ...(resolvedSubtitle
      ? { subtitle: { tag: 'plain_text', content: resolvedSubtitle.slice(0, 100) } }
      : {}),
    template: feishuHeaderTemplate(message.cardTone),
    ...(tag
      ? {
          text_tag_list: [
            {
              tag: 'text_tag',
              text: { tag: 'plain_text', content: tag.text },
              color: tag.color,
            },
          ],
        }
      : {}),
  };

  return {
    schema: '2.0',
    config: { wide_screen_mode: true, update_multi: true, width_mode: 'fill' },
    ...(header ? { header } : {}),
    body: {
      direction: 'vertical',
      elements,
    },
  };
}

async function uploadFeishuImage(
  channel: DecryptedChannel,
  token: string,
  bytes: Buffer,
  filename: string,
  mimeType: string | undefined,
  fetchImpl: typeof fetch,
): Promise<string | null> {
  if (bytes.byteLength === 0 || bytes.byteLength > FEISHU_MAX_IMAGE_BYTES) return null;
  const normalized = normalizeFeishuImageUpload(filename, mimeType);
  const base = feishuBaseUrl(channel.config.domain);
  const form = new FormData();
  form.append('image_type', 'message');
  form.append('image', new Blob([new Uint8Array(bytes)], { type: normalized.mimeType }), normalized.filename);
  const res = await fetchImpl(`${base}/open-apis/im/v1/images`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  const data = (await res.json().catch(() => {
    /* fail-open: non-JSON upload error falls back to null */
    return {};
  })) as { code?: number; msg?: string; data?: { image_key?: string } };
  if (!res.ok || data.code !== 0 || !data.data?.image_key) {
    console.warn('[channels/feishu] Image upload failed', {
      channelId: channel.id,
      status: res.status,
      code: data.code,
      msg: data.msg,
      filename: normalized.filename,
      mimeType: normalized.mimeType,
      bytes: bytes.byteLength,
    });
    return null;
  }
  return data.data.image_key;
}

type FeishuFileUploadAttemptResult = {
  ok: boolean;
  fileKey?: string;
  status?: number;
  code?: number;
  msg?: string;
  canFallbackToStream?: boolean;
};

async function uploadFeishuFile(
  channel: DecryptedChannel,
  token: string,
  bytes: Buffer,
  filename: string,
  mimeType: string,
  fileType: FeishuUploadFileType,
  fetchImpl: typeof fetch,
  durationMs?: number,
): Promise<FeishuFileUploadAttemptResult> {
  if (bytes.byteLength === 0 || bytes.byteLength > FEISHU_MAX_FILE_BYTES) {
    console.warn('[channels/feishu] File upload skipped due to invalid size', {
      channelId: channel.id,
      filename,
      fileType,
      bytes: bytes.byteLength,
      maxBytes: FEISHU_MAX_FILE_BYTES,
    });
    return { ok: false, msg: 'invalid_size', canFallbackToStream: false };
  }
  const normalizedName = normalizeFeishuFileName(filename, fileType, mimeType);
  const base = feishuBaseUrl(channel.config.domain);
  const form = new FormData();
  form.append('file_type', fileType);
  form.append('file_name', normalizedName);
  if (
    (fileType === 'mp4' || fileType === 'opus')
    && typeof durationMs === 'number'
    && Number.isFinite(durationMs)
    && durationMs > 0
  ) {
    const roundedMs = Math.round(durationMs);
    if (roundedMs > 0) {
      form.append('duration', String(roundedMs));
    }
  }
  form.append(
    'file',
    new Blob([new Uint8Array(bytes)], { type: mimeType || 'application/octet-stream' }),
    normalizedName,
  );
  try {
    const res = await fetchImpl(`${base}/open-apis/im/v1/files`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
    const data = (await res.json().catch(() => {
      /* fail-open: non-JSON upload error falls back to status check */
      return {};
    })) as { code?: number; msg?: string; data?: { file_key?: string } };
    if (!res.ok || data.code !== 0 || !data.data?.file_key) {
      console.warn('[channels/feishu] File upload failed', {
        channelId: channel.id,
        status: res.status,
        code: data.code,
        msg: data.msg,
        fileType,
        filename: normalizedName,
        mimeType,
        bytes: bytes.byteLength,
      });
      return {
        ok: false,
        status: res.status,
        code: data.code,
        msg: data.msg,
        canFallbackToStream: shouldFallbackToStream({ status: res.status, code: data.code }),
      };
    }
    return { ok: true, fileKey: data.data.file_key };
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : String(error);
    console.warn('[channels/feishu] File upload request error', {
      channelId: channel.id,
      fileType,
      filename: normalizedName,
      mimeType,
      bytes: bytes.byteLength,
      error: errMsg,
    });
    return { ok: false, msg: errMsg, canFallbackToStream: false };
  }
}

export async function uploadFeishuMedia(
  channel: DecryptedChannel,
  token: string,
  message: OutboundChannelMessage,
  fetchImpl: typeof fetch,
): Promise<{ uploadedImages: UploadedFeishuImage[]; uploadedFiles: UploadedFeishuFile[] }> {
  const uploadedImages: UploadedFeishuImage[] = [];
  const uploadedFiles: UploadedFeishuFile[] = [];
  if (!message.media || message.media.length === 0) {
    return { uploadedImages, uploadedFiles };
  }
  for (const item of message.media) {
    if (!item.bytes) continue;
    if (item.kind === 'image' && item.bytes.byteLength <= FEISHU_MAX_IMAGE_BYTES) {
      const imageKey = await uploadFeishuImage(
        channel,
        token,
        item.bytes,
        item.filename,
        item.mimeType,
        fetchImpl,
      ).catch(() => {
        /* fail-open: degrade gracefully to text/link reply if image upload fails */
        return null;
      });
      if (imageKey) {
        uploadedImages.push({ imageKey, alt: item.filename || 'Image' });
      }
      continue;
    }

    const fileType = resolveFeishuFileType(item.filename, item.mimeType);
    const primaryUpload = await uploadFeishuFile(
      channel,
      token,
      item.bytes,
      item.filename,
      item.mimeType,
      fileType,
      fetchImpl,
      item.durationMs,
    );
    if (primaryUpload.ok && primaryUpload.fileKey) {
      const msgType = resolveFeishuFileMessageType(fileType);
      let coverImageKey: string | undefined;
      if (msgType === 'media' && item.coverImageBytes && item.coverImageBytes.byteLength > 0) {
        const uploadedCoverKey = await uploadFeishuImage(
          channel,
          token,
          item.coverImageBytes,
          `${item.filename || 'video'}-cover`,
          item.coverImageMimeType,
          fetchImpl,
        ).catch(() => {
          /* fail-open: video message still delivers cleanly without custom cover image */
          return null;
        });
        if (uploadedCoverKey) coverImageKey = uploadedCoverKey;
      }
      uploadedFiles.push({
        fileKey: primaryUpload.fileKey,
        filename: item.filename,
        fileType,
        msgType,
        ...(coverImageKey ? { imageKey: coverImageKey } : {}),
        ...(msgType !== 'file'
          ? {
              fallbackSource: {
                bytes: item.bytes,
                filename: item.filename,
                mimeType: item.mimeType,
              },
            }
          : {}),
      });
      continue;
    }

    if (fileType !== 'stream' && primaryUpload.canFallbackToStream) {
      const streamFallback = await uploadFeishuFile(
        channel,
        token,
        item.bytes,
        item.filename,
        item.mimeType,
        'stream',
        fetchImpl,
      );
      if (streamFallback.ok && streamFallback.fileKey) {
        console.warn('[channels/feishu] Degraded failed typed upload to stream file', {
          channelId: channel.id,
          filename: item.filename,
          primaryFileType: fileType,
          status: primaryUpload.status,
          code: primaryUpload.code,
          msg: primaryUpload.msg,
        });
        uploadedFiles.push({
          fileKey: streamFallback.fileKey,
          filename: item.filename,
          fileType: 'stream',
          msgType: 'file',
        });
      }
    }
  }
  return { uploadedImages, uploadedFiles };
}

type FeishuMessageSendAttemptResult = {
  ok: boolean;
  messageId?: string;
  status?: number;
  code?: number;
  msg?: string;
  canFallbackToStream?: boolean;
};

function buildFeishuFileMessageContent(file: Pick<UploadedFeishuFile, 'fileKey' | 'msgType' | 'imageKey'>): string {
  if (file.msgType === 'media') {
    return JSON.stringify({
      file_key: file.fileKey,
      ...(file.imageKey ? { image_key: file.imageKey } : {}),
    });
  }
  return JSON.stringify({ file_key: file.fileKey });
}

async function postFeishuFileMessage(
  endpoint: string,
  useReply: boolean,
  chatId: string,
  token: string,
  msgType: FeishuFileMessageType,
  content: string,
  fetchImpl: typeof fetch,
  replyInThread: boolean,
): Promise<FeishuMessageSendAttemptResult> {
  const body = useReply
    ? {
        msg_type: msgType,
        content,
        ...(replyInThread ? { reply_in_thread: true } : {}),
      }
    : {
        receive_id: chatId,
        msg_type: msgType,
        content,
      };
  try {
    const res = await fetchWithRetryAfter(fetchImpl, endpoint, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => {
      /* fail-open: non-JSON response handled via HTTP status below */
      return {};
    })) as { code?: number; msg?: string; data?: { message_id?: string } };
    if (!res.ok || data.code !== 0) {
      return {
        ok: false,
        status: res.status,
        code: data.code,
        msg: data.msg,
        canFallbackToStream: shouldFallbackToStream({ status: res.status, code: data.code }),
      };
    }
    return { ok: true, messageId: data.data?.message_id };
  } catch (error) {
    return {
      ok: false,
      msg: error instanceof Error ? error.message : String(error),
      canFallbackToStream: false,
    };
  }
}

export async function sendFeishuFiles(
  endpoint: string,
  useReply: boolean,
  chatId: string,
  token: string,
  files: ReadonlyArray<UploadedFeishuFile>,
  fetchImpl: typeof fetch,
  replyInThread = false,
  channel?: DecryptedChannel,
): Promise<void> {
  for (const file of files) {
    const primary = await postFeishuFileMessage(
      endpoint,
      useReply,
      chatId,
      token,
      file.msgType,
      buildFeishuFileMessageContent(file),
      fetchImpl,
      replyInThread,
    );
    if (primary.ok) continue;

    console.warn('[channels/feishu] File message delivery failed', {
      ...(channel?.id ? { channelId: channel.id } : {}),
      chatId,
      filename: file.filename,
      fileType: file.fileType,
      msgType: file.msgType,
      status: primary.status,
      code: primary.code,
      msg: primary.msg,
    });

    if (
      file.msgType === 'file'
      || !primary.canFallbackToStream
      || !file.fallbackSource
      || !channel
    ) {
      continue;
    }

    const fallbackUpload = await uploadFeishuFile(
      channel,
      token,
      file.fallbackSource.bytes,
      file.fallbackSource.filename,
      file.fallbackSource.mimeType,
      'stream',
      fetchImpl,
    );
    if (!fallbackUpload.ok || !fallbackUpload.fileKey) continue;

    const fallbackSend = await postFeishuFileMessage(
      endpoint,
      useReply,
      chatId,
      token,
      'file',
      JSON.stringify({ file_key: fallbackUpload.fileKey }),
      fetchImpl,
      replyInThread,
    );
    if (!fallbackSend.ok) {
      console.warn('[channels/feishu] Fallback stream file delivery failed', {
        channelId: channel.id,
        chatId,
        filename: file.fallbackSource.filename,
        originalFileType: file.fileType,
        originalMsgType: file.msgType,
        status: fallbackSend.status,
        code: fallbackSend.code,
        msg: fallbackSend.msg,
      });
    }
  }
}

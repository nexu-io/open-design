import { LEGACY_API_PREFIX } from '../../../shared/api-paths.ts';
import { OPENDESIGN_BRAND } from '../brand.ts';
import { fetchWithRetryAfter } from '../crypto.ts';
import { CHANNEL_STATIC_COPY, channelMessages } from '../i18n.ts';
import type { DecryptedChannel, OutboundChannelMessage, OutboundMediaItem } from '../types.ts';
import { buildMediaDeliveryNoticeText, type ChannelMediaDeliveryNotice } from '../video-delivery.ts';

export type UploadedFeishuImage = { imageKey: string; alt: string };
export type UploadedFeishuFile = { fileKey: string; filename: string; kind: OutboundMediaItem['kind'] };
export type FailedFeishuMediaUpload = {
  kind: OutboundMediaItem['kind'];
  filename: string;
  viaFileUpload?: boolean;
};

const FEISHU_MAX_MARKDOWN_TABLES = 2;
const FEISHU_MAX_TABLE_DATA_ROWS = 5;
const FEISHU_MAX_IMAGE_BYTES = 10 * 1024 * 1024;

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

function resolveFeishuFileType(filename: string, mimeType: string): string {
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';
  const mime = (mimeType || '').toLowerCase();
  if (ext === 'mp4' || mime.startsWith('video/mp4')) return 'mp4';
  if (ext === 'opus' || mime.includes('opus')) return 'opus';
  if (ext === 'pdf' || mime === 'application/pdf') return 'pdf';
  if (ext === 'doc' || ext === 'docx' || mime.includes('word')) return 'doc';
  if (ext === 'xls' || ext === 'xlsx' || mime.includes('spreadsheet') || mime.includes('excel')) return 'xls';
  if (ext === 'ppt' || ext === 'pptx' || mime.includes('presentation') || mime.includes('powerpoint')) return 'ppt';
  return 'stream';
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

async function uploadFeishuFile(
  channel: DecryptedChannel,
  token: string,
  bytes: Buffer,
  filename: string,
  mimeType: string,
  fetchImpl: typeof fetch,
): Promise<string | null> {
  const base = feishuBaseUrl(channel.config.domain);
  const form = new FormData();
  form.append('file_type', resolveFeishuFileType(filename, mimeType));
  form.append('file_name', filename);
  form.append('file', new Blob([new Uint8Array(bytes)], { type: mimeType || 'application/octet-stream' }), filename);
  const res = await fetchImpl(`${base}/open-apis/im/v1/files`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  const data = (await res.json().catch(() => {
    /* fail-open: non-JSON upload error falls back to null */
    return {};
  })) as { code?: number; msg?: string; data?: { file_key?: string } };
  if (!res.ok || data.code !== 0 || !data.data?.file_key) {
    console.warn('[channels/feishu] File upload failed', {
      channelId: channel.id,
      status: res.status,
      code: data.code,
      msg: data.msg,
      filename,
      mimeType,
      bytes: bytes.byteLength,
    });
    return null;
  }
  return data.data.file_key;
}

export async function uploadFeishuMedia(
  channel: DecryptedChannel,
  token: string,
  message: OutboundChannelMessage,
  fetchImpl: typeof fetch,
): Promise<{
  uploadedImages: UploadedFeishuImage[];
  uploadedFiles: UploadedFeishuFile[];
  failedUploads: FailedFeishuMediaUpload[];
}> {
  const uploadedImages: UploadedFeishuImage[] = [];
  const uploadedFiles: UploadedFeishuFile[] = [];
  const failedUploads: FailedFeishuMediaUpload[] = [];
  if (!message.media || message.media.length === 0) {
    return { uploadedImages, uploadedFiles, failedUploads };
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
      } else {
        failedUploads.push({ kind: item.kind, filename: item.filename || 'image' });
      }
    } else {
      const fileKey = await uploadFeishuFile(channel, token, item.bytes, item.filename, item.mimeType, fetchImpl).catch(() => {
        /* fail-open: degrade gracefully to text/link reply if file upload fails */
        return null;
      });
      if (fileKey) {
        uploadedFiles.push({ fileKey, filename: item.filename, kind: item.kind });
      } else {
        failedUploads.push({ kind: item.kind, filename: item.filename || 'attachment', viaFileUpload: true });
      }
    }
  }
  return { uploadedImages, uploadedFiles, failedUploads };
}

export function withFeishuUploadFailureNotice(
  message: OutboundChannelMessage,
  failedUploads: readonly FailedFeishuMediaUpload[],
): OutboundChannelMessage {
  if (failedUploads.length === 0) return message;
  const isZh = isChineseFeishuText(`${message.title ?? ''} ${message.subtitle ?? ''} ${message.text}`);
  const notices: ChannelMediaDeliveryNotice[] = failedUploads
    .filter((item) => item.kind !== 'image' || item.viaFileUpload)
    .map((item) => ({
      reason: 'upload_failed',
      kind: item.kind,
      filename: item.filename,
    }));
  const noticeText = buildMediaDeliveryNoticeText(notices, isZh);
  if (!noticeText) return message;
  const base = (message.text || '').trim();
  return {
    ...message,
    text: base ? `${base}\n\n${noticeText}` : noticeText,
  };
}

export async function sendFeishuFiles(
  endpoint: string,
  useReply: boolean,
  chatId: string,
  token: string,
  files: ReadonlyArray<UploadedFeishuFile>,
  fetchImpl: typeof fetch,
  replyInThread = false,
): Promise<FailedFeishuMediaUpload[]> {
  const failedFiles: FailedFeishuMediaUpload[] = [];
  for (const file of files) {
    const body = useReply
      ? {
          msg_type: 'file',
          content: JSON.stringify({ file_key: file.fileKey }),
          ...(replyInThread ? { reply_in_thread: true } : {}),
        }
      : { receive_id: chatId, msg_type: 'file', content: JSON.stringify({ file_key: file.fileKey }) };
    try {
      const res = await fetchWithRetryAfter(fetchImpl, endpoint, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => {
        /* fail-open: non-JSON response handled via HTTP status below */
        return {};
      })) as { code?: number; msg?: string };
      if (!res.ok || (data.code !== undefined && data.code !== 0)) {
        failedFiles.push({ kind: file.kind, filename: file.filename, viaFileUpload: true });
        console.warn('[channels/feishu] File message send failed', {
          filename: file.filename,
          status: res.status,
          code: data.code,
          msg: data.msg,
        });
      }
    } catch (error) {
      failedFiles.push({ kind: file.kind, filename: file.filename, viaFileUpload: true });
      console.warn('[channels/feishu] File message send threw', {
        filename: file.filename,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return failedFiles;
}

export async function sendFeishuMediaFailureFollowUp(
  endpoint: string,
  useReply: boolean,
  chatId: string,
  token: string,
  referenceMessage: OutboundChannelMessage,
  failedFiles: ReadonlyArray<FailedFeishuMediaUpload>,
  fetchImpl: typeof fetch,
  replyInThread = false,
): Promise<void> {
  if (failedFiles.length === 0) return;
  const isZh = isChineseFeishuText(
    `${referenceMessage.title ?? ''} ${referenceMessage.subtitle ?? ''} ${referenceMessage.text}`,
  );
  const noticeText = buildMediaDeliveryNoticeText(
    failedFiles.map((item) => ({
      reason: 'upload_failed',
      kind: item.kind,
      filename: item.filename,
    })),
    isZh,
  );
  if (!noticeText) return;
  const body = useReply
    ? { msg_type: 'text', content: JSON.stringify({ text: noticeText }), ...(replyInThread ? { reply_in_thread: true } : {}) }
    : { receive_id: chatId, msg_type: 'text', content: JSON.stringify({ text: noticeText }) };
  await fetchWithRetryAfter(fetchImpl, endpoint, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).catch(() => {
    /* fail-open: supplementary delivery-failure notice is best-effort */
  });
}

import type { AssetKind } from '@shared/types';

export const MAX_COMPOSER_FILES = 30;
export const MAX_UPLOAD_FILE_BYTES = 50 * 1024 * 1024;
export const MAX_COMPOSER_TOTAL_BYTES = 100 * 1024 * 1024;

const COMPOSER_ALLOWED_EXTENSIONS = new Set([
  // Images (SVG intentionally excluded to prevent XSS)
  'png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'bmp',
  // Video
  'mp4', 'mov', 'webm', 'm4v', 'mkv', 'avi',
  // Audio
  'mp3', 'wav', 'm4a', 'aac', 'ogg', 'opus', 'flac',
  // Scripts, subtitles, and creative docs (XML/HTML intentionally excluded)
  'txt', 'md', 'markdown', 'csv', 'fountain', 'srt', 'vtt', 'lrc', 'ass', 'ssa',
  'pdf', 'doc', 'docx', 'rtf', 'json', 'yaml', 'yml',
  // 3D assets
  'glb', 'gltf', 'obj', 'stl', '3mf',
]);

const COMPOSER_BLOCKED_EXTENSIONS = new Set([
  'svg', 'svgz', 'xml', 'xhtml', 'htm', 'html', 'mhtml',
  'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx',
  'exe', 'dll', 'bat', 'cmd', 'msi', 'com', 'scr', 'ps1', 'vbs', 'wsf',
  'app', 'dmg', 'pkg', 'deb', 'rpm', 'sh', 'bash', 'zsh', 'bin', 'run',
  'apk', 'ipa', 'so', 'dylib', 'jar', 'class', 'elf', 'sys', 'drv',
]);

const COMPOSER_BLOCKED_MIMES = new Set([
  'image/svg+xml',
  'text/html',
  'text/xml',
  'application/xml',
  'application/xhtml+xml',
  'text/javascript',
  'application/javascript',
  'application/x-javascript',
  'text/ecmascript',
  'application/ecmascript',
  'application/x-sh',
  'application/x-shellscript',
  'text/x-shellscript',
]);

function isBlockedComposerMime(mime: string): boolean {
  if (!mime) return false;
  if (COMPOSER_BLOCKED_MIMES.has(mime)) return true;
  if (mime.endsWith('+xml')) return true;
  if (mime.includes('svg') || mime.includes('html') || mime.includes('javascript') || mime.includes('ecmascript')) {
    return true;
  }
  return /(?:^|[/-])x-?(?:sh|bash|zsh|shell|shellscript)$/.test(mime);
}

const COMPOSER_SAFE_IMAGE_MIMES = new Set([
  'image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif', 'image/bmp',
]);

const COMPOSER_SAFE_TEXT_MIMES = new Set([
  'text/plain', 'text/markdown', 'text/csv', 'text/vtt', 'text/srt',
]);

export const COMPOSER_FILE_ACCEPT = [
  '.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif', '.bmp',
  'video/*',
  'audio/*',
  '.txt', '.md', '.markdown', '.csv', '.fountain', '.srt', '.vtt', '.lrc', '.ass', '.ssa',
  '.pdf', '.doc', '.docx', '.rtf', '.json', '.yaml', '.yml',
  '.glb', '.gltf', '.obj', '.stl', '.3mf',
].join(',');

function extractFileExtension(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? name;
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return '';
  return base.slice(dot + 1).toLowerCase();
}

export function isSupportedComposerFile(file: { name: string; type?: string }): boolean {
  const mime = (file.type || '').split(';')[0].trim().toLowerCase();
  if (isBlockedComposerMime(mime)) {
    return false;
  }
  const ext = extractFileExtension(file.name);
  if (ext && COMPOSER_BLOCKED_EXTENSIONS.has(ext)) return false;
  if (ext && COMPOSER_ALLOWED_EXTENSIONS.has(ext)) return true;
  if (ext) return false;
  if (!mime) return false;
  if (COMPOSER_SAFE_IMAGE_MIMES.has(mime) || mime.startsWith('video/') || mime.startsWith('audio/')) {
    return true;
  }
  if (mime === 'application/pdf' || mime === 'application/json') return true;
  if (COMPOSER_SAFE_TEXT_MIMES.has(mime)) {
    return true;
  }
  return false;
}

export function filterSupportedComposerFiles<T extends { name: string; type?: string }>(
  files: readonly T[],
): { accepted: T[]; rejected: T[] } {
  const accepted: T[] = [];
  const rejected: T[] = [];
  for (const file of files) {
    if (isSupportedComposerFile(file)) accepted.push(file);
    else rejected.push(file);
  }
  return { accepted, rejected };
}

type MinimalFsEntry = {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  file?: (success: (file: File) => void, error?: (err: unknown) => void) => void;
  createReader?: () => {
    readEntries: (success: (entries: MinimalFsEntry[]) => void, error?: (err: unknown) => void) => void;
  };
};

export async function collectDroppedFiles(dataTransfer: DataTransfer | null): Promise<File[]> {
  if (!dataTransfer) return [];
  const items = dataTransfer.items ? Array.from(dataTransfer.items) : [];
  const entries = items
    .map((item) => {
      const getter = (item as unknown as { webkitGetAsEntry?: () => MinimalFsEntry | null }).webkitGetAsEntry;
      return typeof getter === 'function' ? getter.call(item) : null;
    })
    .filter((entry): entry is MinimalFsEntry => Boolean(entry));

  if (entries.length > 0) {
    const collected: File[] = [];
    const readAllEntries = async (
      reader: NonNullable<MinimalFsEntry['createReader']> extends () => infer R ? R : never,
    ): Promise<MinimalFsEntry[]> => {
      const out: MinimalFsEntry[] = [];
      while (true) {
        const batch = await new Promise<MinimalFsEntry[]>((resolve) => {
          reader.readEntries(
            (list) => resolve(list),
            () => resolve([]),
          );
        });
        if (!batch.length) break;
        out.push(...batch);
      }
      return out;
    };

    const walk = async (entry: MinimalFsEntry, prefix = ''): Promise<void> => {
      if (collected.length >= MAX_COMPOSER_FILES) return;
      if (entry.isFile && typeof entry.file === 'function') {
        const file = await new Promise<File | null>((resolve) => {
          entry.file!(
            (f) => resolve(f),
            () => resolve(null),
          );
        });
        if (file) {
          if (file.name.startsWith('.')) return;
          const nextName = prefix ? `${prefix}/${file.name}` : file.name;
          collected.push(
            nextName !== file.name
              ? new File([file], nextName, { type: file.type, lastModified: file.lastModified })
              : file,
          );
        }
        return;
      }
      if (entry.isDirectory && typeof entry.createReader === 'function') {
        if (entry.name.startsWith('.') || entry.name === 'node_modules') return;
        const reader = entry.createReader();
        const children = await readAllEntries(reader);
        const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
        for (const child of children) {
          if (collected.length >= MAX_COMPOSER_FILES) break;
          await walk(child, nextPrefix);
        }
      }
    };

    for (const entry of entries) {
      if (collected.length >= MAX_COMPOSER_FILES) break;
      await walk(entry);
    }
    if (collected.length > 0) return collected;
  }

  return dataTransfer.files ? Array.from(dataTransfer.files).slice(0, MAX_COMPOSER_FILES) : [];
}

export function extractClipboardFiles(clipboardData: DataTransfer | null): File[] {
  if (!clipboardData) return [];
  if (clipboardData.files && clipboardData.files.length > 0) {
    return Array.from(clipboardData.files).slice(0, MAX_COMPOSER_FILES);
  }
  const files: File[] = [];
  if (clipboardData.items) {
    for (const item of Array.from(clipboardData.items)) {
      if (item.kind === 'file') {
        const f = item.getAsFile();
        if (f) files.push(f);
      }
    }
  }
  return files.slice(0, MAX_COMPOSER_FILES);
}

export function formatFileSize(bytes?: number): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function middleTruncateFilename(name: string, maxLen = 28): string {
  if (name.length <= maxLen) return name;
  const keepStart = Math.ceil((maxLen - 1) * 0.6);
  const keepEnd = Math.max(4, maxLen - 1 - keepStart);
  return `${name.slice(0, keepStart)}…${name.slice(-keepEnd)}`;
}

export type FileVisualKind = 'image' | 'video' | 'audio' | 'code' | 'document' | 'archive' | 'model3d' | 'file';

export function getFileVisualKind(name: string, mimeType?: string, kind?: AssetKind): FileVisualKind {
  const lower = name.toLowerCase();
  const mime = (mimeType || '').toLowerCase();
  if (kind === 'image' || mime.startsWith('image/') || /\.(png|jpe?g|webp|gif|avif|svg|bmp)$/i.test(lower)) {
    return 'image';
  }
  if (kind === 'video' || mime.startsWith('video/') || /\.(mp4|mov|webm|m4v|mkv|avi)$/i.test(lower)) {
    return 'video';
  }
  if (kind === 'audio' || mime.startsWith('audio/') || /\.(mp3|wav|m4a|aac|ogg|opus|flac)$/i.test(lower)) {
    return 'audio';
  }
  if (kind === 'model3d' || /\.(glb|gltf|obj|stl|3mf)$/i.test(lower)) {
    return 'model3d';
  }
  if (/\.(zip|tar|gz|rar|7z)$/i.test(lower) || mime.includes('zip')) {
    return 'archive';
  }
  if (/\.(json|ya?ml|xml|toml|ts|tsx|js|jsx|mjs|cjs|py|sh|html?|css|scss|sql)$/i.test(lower)) {
    return 'code';
  }
  if (
    kind === 'script' ||
    mime.startsWith('text/') ||
    /\.(txt|md|markdown|csv|fountain|srt|vtt|lrc|ass|ssa|pdf|docx?|xlsx?|pptx?)$/i.test(lower)
  ) {
    return 'document';
  }
  return 'file';
}

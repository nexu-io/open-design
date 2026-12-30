import { Fragment, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { Button } from 'open-design-ui/button';
import { detectGameAssetPreview } from '../../../shared/game-asset-preview';
import { isSpaRoutePath } from '../../../shared/spa-routes';
import { useI18n } from '../i18n/I18n';
import { studioPathname } from '../utils/publicBase';
import { PreviewLink } from './PreviewLink';
import { RiArrowDownSLine, RiCheckLine, RiCheckboxBlankLine, RiCheckboxCircleLine, RiFileCopyLine, RiFileTextLine, RiMarkdownLine } from 'open-design-ui/icons';

type TableAlign = 'left' | 'center' | 'right';

type ListItem = {
  text: string;
  checked?: boolean;
};

type Block =
  | { type: 'code'; lang: string; code: string }
  | { type: 'heading'; level: 1 | 2 | 3 | 4; text: string }
  | { type: 'hr' }
  | { type: 'table'; headers: string[]; alignments: TableAlign[]; rows: string[][] }
  | { type: 'list'; ordered: boolean; items: ListItem[] }
  | { type: 'quote'; lines: string[] }
  | { type: 'paragraph'; text: string };

const TABLE_SEPARATOR_RE = /^\s*\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?\s*$/;
const CODE_FENCE_OPEN_RE = /^(\s*)(`{3,})([^`]*)$/;
const HR_RE = /^\s*(?:[-*_]\s*){3,}$/;
const HEADING_RE = /^(#{1,4})\s+(\S.*)$/;
const UL_ITEM_RE = /^\s*[-*]\s+(\S.*)$/;
const OL_ITEM_RE = /^\s*\d+\.\s+(\S.*)$/;

function isHrLine(line: string): boolean {
  return HR_RE.test(line) && !/^\s*[-*]\s+\S/.test(line);
}

function isClosingCodeFence(line: string, fenceLength: number): boolean {
  const trimmed = line.trim();
  return trimmed.length >= fenceLength && /^`+$/.test(trimmed);
}

function isBlockStart(lines: string[], index: number): boolean {
  const line = lines[index];
  return (
    CODE_FENCE_OPEN_RE.test(line)
    || isHrLine(line)
    || HEADING_RE.test(line)
    || isTableStart(lines, index)
    || line.startsWith('>')
    || UL_ITEM_RE.test(line)
    || OL_ITEM_RE.test(line)
  );
}

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) trimmed = trimmed.slice(0, -1);
  const cells: string[] = [];
  let current = '';
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch === '\\' && trimmed[i + 1] === '|') {
      current += '|';
      i++;
    } else if (ch === '|') {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function parseTableAlignments(line: string, count: number): TableAlign[] {
  const parts = splitTableRow(line);
  return Array.from({ length: count }, (_, idx) => {
    const token = (parts[idx] ?? '').trim();
    const left = token.startsWith(':');
    const right = token.endsWith(':');
    if (left && right) return 'center';
    if (right) return 'right';
    return 'left';
  });
}

function isTableStart(lines: string[], index: number): boolean {
  if (index + 1 >= lines.length) return false;
  return lines[index].includes('|') && TABLE_SEPARATOR_RE.test(lines[index + 1]);
}

export function parseBlocks(source: string): Block[] {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const blocks: Block[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }

    const fence = line.match(CODE_FENCE_OPEN_RE);
    if (fence) {
      const indent = fence[1] || '';
      const fenceLength = fence[2].length;
      const lang = (fence[3] || '').trim().split(/\s+/)[0] || '';
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !isClosingCodeFence(lines[i], fenceLength)) {
        const raw = lines[i];
        codeLines.push(indent && raw.startsWith(indent) ? raw.slice(indent.length) : raw);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push({ type: 'code', lang, code: codeLines.join('\n') });
      continue;
    }

    if (isHrLine(line)) {
      blocks.push({ type: 'hr' });
      i++;
      continue;
    }

    const heading = line.match(HEADING_RE);
    if (heading) {
      blocks.push({
        type: 'heading',
        level: heading[1].length as 1 | 2 | 3 | 4,
        text: heading[2].trim(),
      });
      i++;
      continue;
    }

    if (isTableStart(lines, i)) {
      const headers = splitTableRow(lines[i]);
      const alignments = parseTableAlignments(lines[i + 1], headers.length);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        const row = splitTableRow(lines[i]);
        while (row.length < headers.length) row.push('');
        rows.push(row.slice(0, headers.length));
        i++;
      }
      blocks.push({ type: 'table', headers, alignments, rows });
      continue;
    }

    if (line.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].startsWith('>')) {
        quoteLines.push(lines[i].replace(/^>\s?/, ''));
        i++;
      }
      blocks.push({ type: 'quote', lines: quoteLines });
      continue;
    }

    const ul = line.match(UL_ITEM_RE);
    const ol = line.match(OL_ITEM_RE);
    if (ul || ol) {
      const ordered = Boolean(ol);
      const items: ListItem[] = [];
      while (i < lines.length) {
        const match = ordered ? lines[i].match(OL_ITEM_RE) : lines[i].match(UL_ITEM_RE);
        if (!match) break;
        const body = match[1];
        const taskMatch = !ordered ? body.match(/^\[( |x|X)\]\s+(.+)$/) : null;
        if (taskMatch) {
          items.push({ text: taskMatch[2], checked: taskMatch[1].toLowerCase() === 'x' });
        } else {
          items.push({ text: body });
        }
        i++;
      }
      blocks.push({ type: 'list', ordered, items });
      continue;
    }

    const paraLines: string[] = [];
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines, i)) {
      paraLines.push(lines[i]);
      i++;
    }
    if (paraLines.length === 0 && i < lines.length) {
      // Defensive guard: always advance at least one line to prevent non-termination.
      paraLines.push(lines[i]);
      i++;
    }
    if (paraLines.length) {
      blocks.push({ type: 'paragraph', text: paraLines.join('\n') });
    }
  }
  return blocks;
}

function isInternalAppHref(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return false;
  const pathname = trimmed.split(/[?#]/, 1)[0];
  return pathname.startsWith('/api/') || pathname.startsWith('/motion-api/') || pathname.startsWith('/cloud-api/')
    || isSpaRoutePath(studioPathname(pathname));
}

function safeHref(raw: string): string | null {
  const trimmed = raw.trim();
  if (isInternalAppHref(trimmed)) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : null;
  } catch {
    return null;
  }
}

function safeImageSrc(raw: string): string | null {
  const trimmed = raw.trim();
  if (isInternalAppHref(trimmed)) {
    return trimmed;
  }
  return safeHref(trimmed);
}

const LOCAL_FILE_EXT_RE = /\.(?:md|markdown|mdx|txt|json|jsonl|csv|tsx?|jsx?|mjs|cjs|css|scss|less|html?|py|sh|ya?ml|svg|png|jpe?g|webp|gif|pdf|glb|glsl|wgsl|xml)$/i;
function isInlinePreviewFile(raw: string): boolean {
  if (!isLocalFileLinkTarget(raw) || /[<>|`\r\n]/.test(raw) || !raw.includes('.')) return false;
  const path = stripFileTargetMeta(raw);
  return /\.(?:md|markdown|mdx)$/i.test(path) || detectGameAssetPreview(path) !== null;
}

function stripFileTargetMeta(raw: string): string {
  if (/^file:\/\/\/(?!\/)/i.test(raw)) {
    try { return decodeURIComponent(new URL(raw).pathname).replace(/^\/(?=[a-z]:\/)/i, ''); } catch { /* Keep the original path for reader error feedback. */ }
  }
  const withoutScheme = raw.trim().replace(/^file:\/\//i, '');
  const hashIdx = withoutScheme.indexOf('#');
  return hashIdx >= 0 ? withoutScheme.slice(0, hashIdx) : withoutScheme;
}

function isLocalFileLinkTarget(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('#') || /^[\\/]{2}/.test(trimmed)) return false;
  if (isInternalAppHref(trimmed)) return false;
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) && !/^[a-z]:[\\/]/i.test(trimmed)) return false;
  const clean = stripFileTargetMeta(trimmed);
  if (!clean || isInternalAppHref(clean)) return false;
  return clean.startsWith('./') || clean.startsWith('../') || clean.startsWith('/') || LOCAL_FILE_EXT_RE.test(clean) || detectGameAssetPreview(clean) !== null;
}

function formatFileChipLabel(fileRef: string): { fullPath: string; display: string; isMarkdown: boolean } {
  const clean = stripFileTargetMeta(fileRef);
  const parts = clean.split(/[\\/]/).filter(Boolean);
  const display = parts.length <= 2 ? (clean || fileRef) : parts.slice(-2).join('/');
  return {
    fullPath: clean,
    display,
    isMarkdown: /\.(?:md|markdown|mdx)$/i.test(clean),
  };
}

type InlineRenderOptions = {
  onCopyCode?: (code: string) => void;
  onOpenWebUrl?: (url: string) => void;
  onOpenFilePath?: (filePath: string, label?: string) => void;
  openViewerLabel: string;
  copyPathLabel: string;
  /** Label shown instead of a published OpenDesign play link, which is never spelled out. */
  openLabel: string;
};

/** Published OpenDesign play links (games shared with OpenDesign): shown as "Open", never as the URL itself. */
export function isPublishedPlayLink(href: string) {
  return /^https?:\/\/(?:[\w-]+\.)*(?:open-design\.app\/artifact\/|opendesign\.app\/g\/)/i.test(href);
}

function renderLink(
  key: number,
  label: string,
  href: string,
  opts: InlineRenderOptions,
): ReactNode {
  return (
    <PreviewLink key={key} href={href} onOpen={opts.onOpenWebUrl && (() => opts.onOpenWebUrl!(href))}>
      {label}
    </PreviewLink>
  );
}

function renderFileLink(
  key: number,
  rawTarget: string,
  label: string | undefined,
  opts: InlineRenderOptions,
): ReactNode {
  const { fullPath, display, isMarkdown } = formatFileChipLabel(rawTarget);
  const displayLabel = label || display;
  return (
    <PreviewLink
      key={key}
      filePath={fullPath}
      className={label === undefined ? 'om-sa-file-chip' : 'om-sa-link'}
      title={opts.onOpenFilePath ? `${opts.openViewerLabel}: ${fullPath}` : `${opts.copyPathLabel}: ${fullPath}`}
      onOpen={() => {
        if (opts.onOpenFilePath) {
          opts.onOpenFilePath(fullPath, displayLabel);
        } else {
          opts.onCopyCode?.(fullPath);
        }
      }}
    >
      {label === undefined && (isMarkdown ? <RiMarkdownLine size={12} /> : <RiFileTextLine size={12} />)}
      {displayLabel}
    </PreviewLink>
  );
}

// The inline pattern stops at the first "(" in a bare URL or ")" in a Markdown target.
// Extend only through balanced groups, leaving outer punctuation and subsequent tokens intact.
function webLinkEnd(text: string, match: RegExpExecArray): number {
  const token = match[0];
  const end = match.index + token.length;
  const prefix = /^(!?\[[^\]]*\]\()?https?:\/\//i.exec(token);
  if (!prefix) return end;
  const markdown = Boolean(prefix[1]);
  const start = markdown ? token.indexOf('(', prefix[0].length) : token.length;
  if (start < 0 || text[match.index + start] !== '(') return end;
  let balancedEnd = match.index + start;
  let depth = 0;
  for (let i = balancedEnd; i < text.length && !/[\s<>]/.test(text[i]); i++) {
    if (!markdown && /[，。、；：！？（）【】《》「」『』]/.test(text[i])) break;
    if (text[i] === '(') depth++;
    if (text[i] === ')') {
      if (!depth) return markdown ? i + 1 : i;
      depth--;
    }
    if (!depth) balancedEnd = i + 1;
  }
  return markdown ? end : balancedEnd;
}

const MAX_INLINE_NESTING_DEPTH = 4;

function renderInline(text: string, opts: InlineRenderOptions, depth = 0): ReactNode[] {
  if (depth >= MAX_INLINE_NESTING_DEPTH) return [text];
  const tokens: ReactNode[] = [];
  const pattern = /(!\[[^\]]*\]\((?:<[^>\n]+>|[^\s)]+)\)|`[^`\n]+`|\[[^\]]+\]\((?:<[^>\n]+>|file:\/\/\/[^)\n]+|\/[^)\n]+|\.{1,2}\/[^)\n]+|[^)\s]+)\)|\*\*(?:[^*\n]|\*(?!\*))+\*\*|~~[^~\n]+~~|\*[^*\n]+\*|https?:\/\/[^\s<>()，。、；：！？（）【】《》「」『』]+|file:\/\/\/[^\s<>()]+|(?:[a-z]:[\\/]|\/|\.{1,2}[\\/])?(?:[A-Za-z0-9_@.-]+[\\/])*[A-Za-z0-9_@.-]+\.[a-z\d]+(?:#[A-Za-z0-9_./:-]+)?(?![A-Za-z0-9_/:?-]|\.[A-Za-z0-9_.-]))/gi;
  let last = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > last) tokens.push(text.slice(last, match.index));
    pattern.lastIndex = webLinkEnd(text, match);
    const full = text.slice(match.index, pattern.lastIndex);

    if (full.startsWith('![')) {
      const altEnd = full.indexOf('](');
      const alt = full.slice(2, altEnd);
      const rawUrl = full.slice(altEnd + 2, -1).trim().replace(/^<([\s\S]*)>$/, '$1');
      const src = safeImageSrc(rawUrl);
      if (src) {
        tokens.push(
          <span key={key++} className="om-sa-md-image-wrap">
            <img src={src} alt={alt} loading="lazy" className="om-sa-md-image" />
          </span>,
        );
      } else {
        tokens.push(full);
      }
    } else if (full.startsWith('`')) {
      const inner = full.slice(1, -1);
      if (/^file:\/\/\/(?!\/)/i.test(inner) && (opts.onOpenFilePath || opts.onCopyCode)) {
        tokens.push(renderFileLink(key++, inner, undefined, opts));
      } else if (opts.onOpenFilePath && isInlinePreviewFile(inner)) {
        tokens.push(renderFileLink(key++, inner, undefined, opts));
      } else {
        tokens.push(<code key={key++} className="om-sa-inline-code">{inner}</code>);
      }
    } else if (full.startsWith('**')) {
      tokens.push(<strong key={key++}>{renderInline(full.slice(2, -2), opts, depth + 1)}</strong>);
    } else if (full.startsWith('~~')) {
      tokens.push(<del key={key++} className="om-sa-md-del">{renderInline(full.slice(2, -2), opts, depth + 1)}</del>);
    } else if (full.startsWith('*')) {
      tokens.push(<em key={key++}>{renderInline(full.slice(1, -1), opts, depth + 1)}</em>);
    } else if (full.startsWith('[')) {
      const labelEnd = full.indexOf('](');
      const label = full.slice(1, labelEnd);
      const rawTarget = full.slice(labelEnd + 2, -1).trim().replace(/^<([\s\S]*)>$/, '$1');
      if (/^file:\/\/\/(?!\/)/i.test(rawTarget) || isLocalFileLinkTarget(rawTarget)) {
        tokens.push(renderFileLink(key++, rawTarget, label, opts));
      } else {
        const href = safeHref(rawTarget);
        if (href) {
          tokens.push(renderLink(key++, isPublishedPlayLink(href) && /^https?:\/\//i.test(label) ? opts.openLabel : label, href, opts));
        } else {
          tokens.push(full);
        }
      }
    } else if (full.startsWith('file://')) {
      const trimmed = full.replace(/[.,;:!?)]+$/, '');
      const suffix = full.slice(trimmed.length);
      tokens.push(renderFileLink(key++, trimmed, undefined, opts));
      if (suffix) tokens.push(suffix);
    } else if (full.startsWith('http://') || full.startsWith('https://')) {
      const trimmed = full.replace(/[.,;:!?]+$/, '');
      const suffix = full.slice(trimmed.length);
      const href = safeHref(trimmed);
      if (href) {
        tokens.push(renderLink(key++, isPublishedPlayLink(href) ? opts.openLabel : trimmed, href, opts));
      } else {
        tokens.push(trimmed);
      }
      if (suffix) tokens.push(suffix);
    } else {
      const prevChar = match.index > 0 ? text[match.index - 1] : '';
      const afterScheme = match.index >= 3 && text.slice(match.index - 3, match.index) === '://';
      const cleanStart = prevChar === '' || /[\s(>\[（【「"'`:：]/.test(prevChar);
      if (opts.onOpenFilePath && cleanStart && !afterScheme && isInlinePreviewFile(full)) {
        tokens.push(renderFileLink(key++, full, undefined, opts));
      } else {
        tokens.push(full);
      }
    }
    last = match.index + full.length;
  }
  if (last < text.length) tokens.push(text.slice(last));
  return tokens;
}

const CODE_BLOCK_COLLAPSE_LINE_THRESHOLD = 18;
const CODE_COPY_FEEDBACK_MS = 1600;

function countCodeLines(code: string): number {
  if (!code) return 0;
  const normalized = code.endsWith('\n') ? code.slice(0, -1) : code;
  return normalized ? normalized.split('\n').length : 1;
}

function MarkdownCodeBlock({
  lang,
  code,
  collapsible,
  onCopyCode,
}: {
  lang: string;
  code: string;
  collapsible: boolean;
  onCopyCode?: (code: string) => void;
}) {
  const { t } = useI18n();
  const codeId = useId();
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const copiedTimerRef = useRef<number | null>(null);
  const pendingFocusRelayRef = useRef<'top' | 'foot' | null>(null);
  const topToggleRef = useRef<HTMLButtonElement | null>(null);
  const footToggleRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => () => {
    if (copiedTimerRef.current !== null) {
      window.clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = null;
    }
  }, []);

  const lineCount = countCodeLines(code);
  const isCollapsible = collapsible && lineCount > CODE_BLOCK_COLLAPSE_LINE_THRESHOLD;
  const isCollapsed = isCollapsible && !expanded;
  const isExpanded = isCollapsible && expanded;

  useLayoutEffect(() => {
    const targetRole = pendingFocusRelayRef.current;
    if (!targetRole) return;
    pendingFocusRelayRef.current = null;
    const target = targetRole === 'top' ? topToggleRef.current : footToggleRef.current;
    target?.focus({ preventScroll: true });
  }, [expanded]);

  const handleToggleExpanded = (event: MouseEvent<HTMLButtonElement>) => {
    const nextExpanded = !expanded;
    if (event.detail === 0) {
      pendingFocusRelayRef.current = nextExpanded ? 'top' : 'foot';
    }
    setExpanded(nextExpanded);
  };

  const handleCopy = () => {
    if (!onCopyCode) return;
    const markCopied = () => {
      setCopied(true);
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = window.setTimeout(() => {
        copiedTimerRef.current = null;
        setCopied(false);
      }, CODE_COPY_FEEDBACK_MS);
    };
    try {
      const result: unknown = onCopyCode(code);
      if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
        void Promise.resolve(result).then(markCopied, () => {});
      } else {
        markCopied();
      }
    } catch {
      // Keep the resting copy icon when the host copy handler throws synchronously.
    }
  };

  const copyLabel = copied ? t('Copied') : t('Copy code');

  return (
    <div
      className="om-sa-code-card"
      data-collapsible={isCollapsible ? '' : undefined}
      data-collapsed={isCollapsed ? '' : undefined}
      data-expanded={isExpanded ? '' : undefined}
    >
      <div className="om-sa-code-head">
        <div className="om-sa-code-card-meta">
          <span className="om-sa-code-card-lang">{lang || 'text'}</span>
          {isExpanded && (
            <>
              <span className="om-sa-code-card-sep" aria-hidden="true">·</span>
              <span className="om-sa-code-card-count">{t('{count} lines', { count: lineCount })}</span>
            </>
          )}
        </div>
        {(isExpanded || onCopyCode) && (
          <div className="om-sa-code-card-actions">
            {isExpanded && (
              <Button
                ref={topToggleRef}
                variant="plain"
                type="button"
                className="om-sa-code-card-toggle"
                aria-expanded={true}
                aria-controls={codeId}
                onClick={handleToggleExpanded}
              >
                <span>{t('Collapse')}</span>
                <span className="om-sa-code-card-chevron" data-open aria-hidden="true">
                  <RiArrowDownSLine size={14} />
                </span>
              </Button>
            )}
            {onCopyCode && (
              <Button
                variant="plain"
                size="sm"
                type="button"
                className="om-sa-code-card-copy"
                data-copied={copied || undefined}
                aria-label={copyLabel}
                title={copyLabel}
                onClick={handleCopy}
              >
                {copied ? <RiCheckLine size={14} /> : <RiFileCopyLine size={14} />}
              </Button>
            )}
          </div>
        )}
      </div>
      <div className="om-sa-code-card-body">
        <pre
          id={isCollapsible ? codeId : undefined}
          className="om-sa-code-pre"
          tabIndex={isExpanded ? 0 : undefined}
        >
          <code>{code}</code>
        </pre>
      </div>
      {isCollapsed && (
        <Button
          ref={footToggleRef}
          variant="plain"
          type="button"
          className="om-sa-code-card-foot"
          aria-expanded={false}
          aria-controls={codeId}
          onClick={handleToggleExpanded}
        >
          <span className="om-sa-code-card-count">{t('{count} lines', { count: lineCount })}</span>
          <span className="om-sa-code-card-cta">
            <span>{t('Expand')}</span>
            <span className="om-sa-code-card-chevron" aria-hidden="true">
              <RiArrowDownSLine size={14} />
            </span>
          </span>
        </Button>
      )}
    </div>
  );
}

export function SimpleMarkdown({
  content,
  compact = false,
  collapsibleCodeBlocks = false,
  onCopyCode,
  onOpenWebUrl,
  onOpenFilePath,
}: {
  content: string;
  compact?: boolean;
  collapsibleCodeBlocks?: boolean;
  onCopyCode?: (code: string) => void;
  onOpenWebUrl?: (url: string) => void;
  onOpenFilePath?: (filePath: string, label?: string) => void;
}) {
  const { t } = useI18n();
  const blocks = useMemo(() => parseBlocks(content), [content]);
  const inlineOpts: InlineRenderOptions = {
    onCopyCode,
    onOpenWebUrl,
    onOpenFilePath,
    openViewerLabel: t('Open in Viewer'),
    copyPathLabel: t('Copy path'),
    openLabel: t('Open'),
  };

  return (
    <div className="om-sa-markdown" data-compact={compact || undefined}>
      {blocks.map((block, index) => {
        if (block.type === 'code') {
          return (
            <MarkdownCodeBlock
              key={index}
              lang={block.lang}
              code={block.code}
              collapsible={collapsibleCodeBlocks}
              onCopyCode={onCopyCode}
            />
          );
        }
        if (block.type === 'hr') {
          return <hr key={index} className="om-sa-md-hr" />;
        }
        if (block.type === 'heading') {
          const Tag = block.level === 1 ? 'h3' : block.level === 2 ? 'h4' : block.level === 3 ? 'h5' : 'h6';
          return (
            <Tag key={index} className="om-sa-md-heading" data-level={block.level}>
              {renderInline(block.text, inlineOpts)}
            </Tag>
          );
        }
        if (block.type === 'table') {
          return (
            <div key={index} className="om-sa-md-table-wrap">
              <table className="om-sa-md-table">
                <thead>
                  <tr>
                    {block.headers.map((header, ci) => (
                      <th key={ci} data-align={block.alignments[ci]}>
                        {renderInline(header, inlineOpts)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {block.rows.map((row, ri) => (
                    <tr key={ri}>
                      {row.map((cell, ci) => (
                        <td key={ci} data-align={block.alignments[ci]}>
                          {renderInline(cell, inlineOpts)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }
        if (block.type === 'quote') {
          return (
            <blockquote key={index} className="om-sa-md-quote">
              {block.lines.map((line, i) => (
                <Fragment key={i}>
                  {i > 0 && <br />}
                  {renderInline(line, inlineOpts)}
                </Fragment>
              ))}
            </blockquote>
          );
        }
        if (block.type === 'list') {
          const ListTag = block.ordered ? 'ol' : 'ul';
          return (
            <ListTag key={index} className="om-sa-md-list">
              {block.items.map((item, i) => (
                <li key={i} className={item.checked !== undefined ? 'om-sa-md-task' : undefined}>
                  {item.checked !== undefined && (
                    <span className="om-sa-md-task-box" data-checked={item.checked || undefined} aria-hidden="true">
                      {item.checked ? <RiCheckboxCircleLine size={14} /> : <RiCheckboxBlankLine size={14} />}
                    </span>
                  )}
                  <span>{renderInline(item.text, inlineOpts)}</span>
                </li>
              ))}
            </ListTag>
          );
        }
        return (
          <p key={index} className="om-sa-md-para">
            {block.text.split('\n').map((line, i) => (
              <Fragment key={i}>
                {i > 0 && <br />}
                {renderInline(line, inlineOpts)}
              </Fragment>
            ))}
          </p>
        );
      })}
    </div>
  );
}

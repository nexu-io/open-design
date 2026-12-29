import React, {
  Fragment,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react';
import RiArrowDownSLine from 'open-design-ui/icons/arrow-down-s-line';
import RiCheckLine from 'open-design-ui/icons/check-line';
import RiCheckboxBlankCircleLine from 'open-design-ui/icons/checkbox-blank-circle-line';
import RiCheckboxCircleLine from 'open-design-ui/icons/checkbox-circle-line';
import RiExternalLinkLine from 'open-design-ui/icons/external-link-line';
import RiFileCopyLine from 'open-design-ui/icons/file-copy-line';
import RiFileTextLine from 'open-design-ui/icons/file-text-line';
import { Button } from 'open-design-ui/button';
import { useAppStore } from '@/store/useAppStore';

export interface SimpleMarkdownProps {
  text: string;
  projectId?: string | null;
  compact?: boolean;
  collapsibleCodeBlocks?: boolean;
  isZh?: boolean;
  onCopyCode?: (code: string) => void;
}

type TableAlign = 'left' | 'center' | 'right';

type ListItem = {
  text: string;
  checked?: boolean;
};

export type MarkdownBlock =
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
const UL_ITEM_RE = /^\s*[-*•]\s+(\S.*)$/;
const OL_ITEM_RE = /^\s*\d+\.\s+(\S.*)$/;

const CODE_BLOCK_COLLAPSE_LINE_THRESHOLD = 18;
const CODE_COPY_FEEDBACK_MS = 1600;

function isHrLine(line: string): boolean {
  return HR_RE.test(line) && !/^\s*[-*]\s+\S/.test(line);
}

function isClosingCodeFence(line: string, fenceLength: number): boolean {
  const trimmed = line.trim();
  return trimmed.length >= fenceLength && /^`+$/.test(trimmed);
}

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) trimmed = trimmed.slice(0, -1);
  const cells: string[] = [];
  let current = '';
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (ch === '\\' && trimmed[i + 1] === '|') {
      current += '|';
      i += 1;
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

function isBlockStart(lines: string[], index: number): boolean {
  const line = lines[index];
  return (
    CODE_FENCE_OPEN_RE.test(line)
    || isHrLine(line)
    || HEADING_RE.test(line)
    || isTableStart(lines, index)
    || line.trimStart().startsWith('>')
    || UL_ITEM_RE.test(line)
    || OL_ITEM_RE.test(line)
  );
}

export function parseMarkdownBlocks(source: string): MarkdownBlock[] {
  const lines = (source || '').replace(/\r\n/g, '\n').split('\n');
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i += 1;
      continue;
    }

    const fence = line.match(CODE_FENCE_OPEN_RE);
    if (fence) {
      const indent = fence[1] || '';
      const fenceLength = fence[2].length;
      const lang = (fence[3] || '').trim().split(/\s+/)[0] || '';
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !isClosingCodeFence(lines[i], fenceLength)) {
        const raw = lines[i];
        codeLines.push(indent && raw.startsWith(indent) ? raw.slice(indent.length) : raw);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push({ type: 'code', lang, code: codeLines.join('\n') });
      continue;
    }

    if (isHrLine(line)) {
      blocks.push({ type: 'hr' });
      i += 1;
      continue;
    }

    const heading = line.trimStart().match(HEADING_RE);
    if (heading) {
      blocks.push({
        type: 'heading',
        level: heading[1].length as 1 | 2 | 3 | 4,
        text: heading[2].trim(),
      });
      i += 1;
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
        i += 1;
      }
      blocks.push({ type: 'table', headers, alignments, rows });
      continue;
    }

    if (line.trimStart().startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trimStart().startsWith('>')) {
        quoteLines.push(lines[i].trimStart().replace(/^>\s?/, ''));
        i += 1;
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
        i += 1;
      }
      blocks.push({ type: 'list', ordered, items });
      continue;
    }

    const paraLines: string[] = [];
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines, i)) {
      paraLines.push(lines[i]);
      i += 1;
    }
    if (paraLines.length === 0 && i < lines.length) {
      paraLines.push(lines[i]);
      i += 1;
    }
    if (paraLines.length) {
      blocks.push({ type: 'paragraph', text: paraLines.join('\n') });
    }
  }
  return blocks;
}

function isInternalAppHref(raw: string): boolean {
  const trimmed = raw.trim();
  return trimmed.startsWith('/api/');
}

function safeHref(raw: string): string | null {
  const trimmed = raw.trim();
  if (isInternalAppHref(trimmed)) return trimmed;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : null;
  } catch {
    return null;
  }
}

function safeImageSrc(raw: string): string | null {
  const trimmed = raw.trim();
  if (isInternalAppHref(trimmed)) return trimmed;
  return safeHref(trimmed);
}

function parseWorkspaceFileRef(raw: string): { relPath: string; line?: number } | null {
  const trimmed = raw.trim().replace(/^file:\/\//i, '').replace(/^\.?\//, '');
  const match = /^((?:assets|canvases)\/[A-Za-z0-9_.\-/]+|project\.json)(?::(\d+))?$/.exec(trimmed);
  if (!match) return null;
  return {
    relPath: match[1],
    line: match[2] ? Number(match[2]) : undefined,
  };
}

function countCodeLines(code: string): number {
  if (!code) return 0;
  const normalized = code.endsWith('\n') ? code.slice(0, -1) : code;
  return normalized ? normalized.split('\n').length : 1;
}

const MarkdownCodeBlock = React.memo<{
  lang: string;
  code: string;
  collapsible: boolean;
  isZh: boolean;
  onCopyCode?: (code: string) => void;
}>(({ lang, code, collapsible, isZh, onCopyCode }) => {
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

  const lineCount = useMemo(() => countCodeLines(code), [code]);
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
      if (onCopyCode) {
        onCopyCode(code);
      } else {
        void navigator.clipboard?.writeText(code);
      }
      markCopied();
    } catch {
      // ignore clipboard errors
    }
  };

  const copyLabel = copied
    ? (isZh ? '已复制' : 'Copied')
    : (isZh ? '复制代码' : 'Copy code');

  return (
    <div
      className="otv-md-code-card"
      data-collapsible={isCollapsible ? '' : undefined}
      data-collapsed={isCollapsed ? '' : undefined}
      data-expanded={isExpanded ? '' : undefined}
    >
      <div className="otv-md-code-head">
        <div className="otv-md-code-meta">
          <span className="otv-md-code-lang">{lang || 'text'}</span>
          {isExpanded && (
            <>
              <span className="otv-md-code-sep" aria-hidden="true">·</span>
              <span className="otv-md-code-count">
                {isZh ? `${lineCount} 行` : `${lineCount} lines`}
              </span>
            </>
          )}
        </div>
        <div className="otv-md-code-actions">
          {isExpanded && (
            <Button
              ref={topToggleRef}
              variant="plain"
              type="button"
              className="otv-md-code-toggle"
              aria-expanded={true}
              aria-controls={codeId}
              onClick={handleToggleExpanded}
            >
              <span>{isZh ? '收起' : 'Collapse'}</span>
              <span className="otv-md-code-chevron" data-open aria-hidden="true">
                <RiArrowDownSLine size={13} />
              </span>
            </Button>
          )}
          <Button
            variant="plain"
            size="sm"
            type="button"
            className="otv-md-code-copy"
            data-copied={copied || undefined}
            aria-label={copyLabel}
            title={copyLabel}
            onClick={handleCopy}
          >
            {copied ? <RiCheckLine size={13} /> : <RiFileCopyLine size={13} />}
          </Button>
        </div>
      </div>

      <div className="otv-md-code-body">
        <pre
          id={isCollapsible ? codeId : undefined}
          className="otv-md-pre"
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
          className="otv-md-code-foot"
          aria-expanded={false}
          aria-controls={codeId}
          onClick={handleToggleExpanded}
        >
          <span className="otv-md-code-count">
            {isZh ? `${lineCount} 行` : `${lineCount} lines`}
          </span>
          <span className="otv-md-code-cta">
            <span>{isZh ? '展开' : 'Expand'}</span>
            <span className="otv-md-code-chevron" aria-hidden="true">
              <RiArrowDownSLine size={13} />
            </span>
          </span>
        </Button>
      )}
    </div>
  );
});
MarkdownCodeBlock.displayName = 'MarkdownCodeBlock';

export const SimpleMarkdown = React.memo<SimpleMarkdownProps>(({
  text,
  projectId,
  compact = false,
  collapsibleCodeBlocks = true,
  isZh = true,
  onCopyCode,
}) => {
  const openFilePreview = useAppStore((s) => s.openFilePreview);
  const activeProjectId = useAppStore((s) => s.activeProjectId);
  const resolvedProjectId = projectId ?? activeProjectId;

  const blocks = useMemo(() => parseMarkdownBlocks(text), [text]);

  const renderInline = (line: string, keyPrefix: string): ReactNode[] => {
    const tokens: ReactNode[] = [];
    const pattern =
      /(!\[[^\]]*\]\((?:<[^>\n]+>|[^\s)]+)\)|`[^`\n]+`|\[[^\]]+\]\((?:<[^>\n]+>|[^\s)]+)\)|\*\*[^*\n]+\*\*|~~[^~\n]+~~|\*[^*\n]+\*|https?:\/\/[^\s<>()]+|(?:(?:assets|canvases)\/[A-Za-z0-9_.\-/]+|project\.json)(?::\d+)?)/gi;

    let last = 0;
    let match: RegExpExecArray | null;
    let key = 0;

    while ((match = pattern.exec(line)) !== null) {
      if (match.index > last) {
        tokens.push(line.slice(last, match.index));
      }
      const full = match[0];

      if (full.startsWith('![')) {
        const altEnd = full.indexOf('](');
        const alt = full.slice(2, altEnd);
        const rawUrl = full.slice(altEnd + 2, -1).trim().replace(/^<([\s\S]*)>$/, '$1');
        const src = safeImageSrc(rawUrl);
        if (src) {
          tokens.push(
            <span key={`${keyPrefix}-img-${key++}`} className="otv-md-image-wrap">
              <img src={src} alt={alt} loading="lazy" className="otv-md-image" />
            </span>,
          );
        } else {
          tokens.push(full);
        }
      } else if (full.startsWith('`')) {
        const inner = full.slice(1, -1);
        const fileRef = parseWorkspaceFileRef(inner);
        if (fileRef && resolvedProjectId) {
          tokens.push(
            <Button
              variant="plain"
              key={`${keyPrefix}-fc-${key++}`}
              type="button"
              className="otv-md-file-chip"
              onClick={() => openFilePreview(resolvedProjectId, fileRef.relPath, fileRef.line)}
              title={fileRef.relPath}
            >
              <RiFileTextLine size={11} />
              <span>{inner}</span>
            </Button>,
          );
        } else {
          tokens.push(
            <code key={`${keyPrefix}-ic-${key++}`} className="otv-md-inline-code">
              {inner}
            </code>,
          );
        }
      } else if (full.startsWith('**')) {
        tokens.push(<strong key={`${keyPrefix}-b-${key++}`}>{full.slice(2, -2)}</strong>);
      } else if (full.startsWith('~~')) {
        tokens.push(
          <del key={`${keyPrefix}-d-${key++}`} className="otv-md-del">
            {full.slice(2, -2)}
          </del>,
        );
      } else if (full.startsWith('*')) {
        tokens.push(<em key={`${keyPrefix}-i-${key++}`}>{full.slice(1, -1)}</em>);
      } else if (full.startsWith('[')) {
        const labelEnd = full.indexOf('](');
        const label = full.slice(1, labelEnd);
        const rawTarget = full.slice(labelEnd + 2, -1).trim().replace(/^<([\s\S]*)>$/, '$1');
        const fileRef = parseWorkspaceFileRef(rawTarget);
        if (fileRef && resolvedProjectId) {
          tokens.push(
            <Button
              variant="plain"
              key={`${keyPrefix}-fl-${key++}`}
              type="button"
              className="otv-md-file-chip"
              onClick={() => openFilePreview(resolvedProjectId, fileRef.relPath, fileRef.line)}
              title={fileRef.relPath}
            >
              <RiFileTextLine size={11} />
              <span>{label}</span>
            </Button>,
          );
        } else {
          const href = safeHref(rawTarget);
          if (href) {
            tokens.push(
              <a
                key={`${keyPrefix}-a-${key++}`}
                href={href}
                target="_blank"
                rel="noreferrer noopener"
                className="otv-md-link"
              >
                <span>{label}</span>
                <RiExternalLinkLine size={11} />
              </a>,
            );
          } else {
            tokens.push(<span key={`${keyPrefix}-s-${key++}`}>{label}</span>);
          }
        }
      } else if (full.startsWith('http://') || full.startsWith('https://')) {
        const trimmed = full.replace(/[.,;:!?)]+$/, '');
        const suffix = full.slice(trimmed.length);
        const href = safeHref(trimmed);
        if (href) {
          tokens.push(
            <a
              key={`${keyPrefix}-url-${key++}`}
              href={href}
              target="_blank"
              rel="noreferrer noopener"
              className="otv-md-link"
            >
              <span>{trimmed}</span>
              <RiExternalLinkLine size={11} />
            </a>,
          );
        } else {
          tokens.push(trimmed);
        }
        if (suffix) tokens.push(suffix);
      } else {
        const fileRef = parseWorkspaceFileRef(full);
        if (fileRef && resolvedProjectId) {
          tokens.push(
            <Button
              variant="plain"
              key={`${keyPrefix}-pf-${key++}`}
              type="button"
              className="otv-md-file-chip"
              onClick={() => openFilePreview(resolvedProjectId, fileRef.relPath, fileRef.line)}
              title={fileRef.relPath}
            >
              <RiFileTextLine size={11} />
              <span>{full}</span>
            </Button>,
          );
        } else {
          tokens.push(full);
        }
      }

      last = match.index + full.length;
    }

    if (last < line.length) {
      tokens.push(line.slice(last));
    }
    return tokens;
  };

  return (
    <div className={`otv-md ${compact ? 'is-compact' : ''}`} data-compact={compact || undefined}>
      {blocks.map((block, index) => {
        if (block.type === 'code') {
          return (
            <MarkdownCodeBlock
              key={index}
              lang={block.lang}
              code={block.code}
              collapsible={collapsibleCodeBlocks}
              isZh={isZh}
              onCopyCode={onCopyCode}
            />
          );
        }
        if (block.type === 'hr') {
          return <hr key={index} className="otv-md-hr" />;
        }
        if (block.type === 'heading') {
          const Tag = block.level === 1 ? 'h3' : block.level === 2 ? 'h4' : block.level === 3 ? 'h5' : 'h6';
          return (
            <Tag key={index} className={`otv-md-h otv-md-h${block.level}`} data-level={block.level}>
              {renderInline(block.text, `h-${index}`)}
            </Tag>
          );
        }
        if (block.type === 'table') {
          return (
            <div key={index} className="otv-md-table-wrap">
              <table className="otv-md-table">
                <thead>
                  <tr>
                    {block.headers.map((header, ci) => (
                      <th key={ci} data-align={block.alignments[ci]}>
                        {renderInline(header, `th-${index}-${ci}`)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {block.rows.map((row, ri) => (
                    <tr key={ri}>
                      {row.map((cell, ci) => (
                        <td key={ci} data-align={block.alignments[ci]}>
                          {renderInline(cell, `td-${index}-${ri}-${ci}`)}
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
            <blockquote key={index} className="otv-md-quote">
              {block.lines.map((line, i) => (
                <Fragment key={i}>
                  {i > 0 && <br />}
                  {renderInline(line, `q-${index}-${i}`)}
                </Fragment>
              ))}
            </blockquote>
          );
        }
        if (block.type === 'list') {
          const ListTag = block.ordered ? 'ol' : 'ul';
          return (
            <ListTag key={index} className="otv-md-list">
              {block.items.map((item, i) => (
                <li key={i} className={item.checked !== undefined ? 'otv-md-task' : undefined}>
                  {item.checked !== undefined && (
                    <span
                      className="otv-md-task-box"
                      data-checked={item.checked || undefined}
                      aria-hidden="true"
                    >
                      {item.checked ? <RiCheckboxCircleLine size={13} /> : <RiCheckboxBlankCircleLine size={13} />}
                    </span>
                  )}
                  <span>{renderInline(item.text, `li-${index}-${i}`)}</span>
                </li>
              ))}
            </ListTag>
          );
        }
        return (
          <p key={index} className="otv-md-p">
            {block.text.split('\n').map((line, i) => (
              <Fragment key={i}>
                {i > 0 && <br />}
                {renderInline(line, `p-${index}-${i}`)}
              </Fragment>
            ))}
          </p>
        );
      })}
    </div>
  );
});
SimpleMarkdown.displayName = 'SimpleMarkdown';

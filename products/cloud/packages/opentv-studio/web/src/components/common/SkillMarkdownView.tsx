import type { ReactNode } from 'react';
import { parseSkillFrontmatter } from '@shared/skill-catalog';

interface SkillMarkdownViewProps {
  content: string;
  filePath?: string;
}

type MdBlock =
  | { type: 'heading'; level: 1 | 2 | 3 | 4; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'code'; lang: string; text: string }
  | { type: 'quote'; lines: string[] }
  | { type: 'list'; ordered: boolean; items: Array<{ text: string; children: string[] }> }
  | { type: 'table'; headers: string[]; rows: string[][] }
  | { type: 'hr' };

function isSafeHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((cell) => cell.trim());
}

function isTableSeparatorLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('-')) return false;
  return /^\|?(\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?$/.test(trimmed);
}

function parseMarkdownBlocks(source: string): MdBlock[] {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const blocks: MdBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? '';
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block
    const fenceMatch = trimmed.match(/^```([A-Za-z0-9_-]*)\s*$/);
    if (fenceMatch) {
      const lang = fenceMatch[1] ?? '';
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !(lines[i] ?? '').trim().startsWith('```')) {
        codeLines.push(lines[i] ?? '');
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push({ type: 'code', lang, text: codeLines.join('\n') });
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push({ type: 'hr' });
      i += 1;
      continue;
    }

    // Heading
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = Math.min(4, Math.max(1, headingMatch[1]!.length)) as 1 | 2 | 3 | 4;
      blocks.push({ type: 'heading', level, text: headingMatch[2]!.trim() });
      i += 1;
      continue;
    }

    // GFM Table
    if (
      trimmed.includes('|') &&
      i + 1 < lines.length &&
      isTableSeparatorLine(lines[i + 1] ?? '')
    ) {
      const headers = splitTableRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length) {
        const rowLine = lines[i] ?? '';
        if (!rowLine.trim() || !rowLine.includes('|')) break;
        rows.push(splitTableRow(rowLine));
        i += 1;
      }
      blocks.push({ type: 'table', headers, rows });
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && (lines[i] ?? '').trim().startsWith('>')) {
        quoteLines.push((lines[i] ?? '').trim().replace(/^>\s?/, ''));
        i += 1;
      }
      blocks.push({ type: 'quote', lines: quoteLines });
      continue;
    }

    // Unordered / Ordered list (with optional 2+ space nested sub-bullets)
    const ulStart = line.match(/^\s*[-*+]\s+(.+)$/);
    const olStart = line.match(/^\s*\d+\.\s+(.+)$/);
    if (ulStart || olStart) {
      const ordered = Boolean(olStart);
      const items: Array<{ text: string; children: string[] }> = [];
      while (i < lines.length) {
        const cur = lines[i] ?? '';
        if (!cur.trim()) {
          // Allow single blank line between list items if next line continues the same list
          const next = lines[i + 1] ?? '';
          const nextContinues = ordered
            ? /^\s*\d+\.\s+/.test(next)
            : /^\s*[-*+]\s+/.test(next);
          if (nextContinues) {
            i += 1;
            continue;
          }
          break;
        }
        const nestedMatch = cur.match(/^(\s{2,})(?:[-*+]|\d+\.)\s+(.+)$/);
        if (nestedMatch && items.length > 0) {
          items[items.length - 1]!.children.push(nestedMatch[2]!.trim());
          i += 1;
          continue;
        }
        const itemMatch = ordered
          ? cur.match(/^\s*\d+\.\s+(.+)$/)
          : cur.match(/^\s*[-*+]\s+(.+)$/);
        if (itemMatch) {
          items.push({ text: itemMatch[1]!.trim(), children: [] });
          i += 1;
          continue;
        }
        // Continuation line indented under previous item
        if (/^\s{2,}\S/.test(cur) && items.length > 0) {
          items[items.length - 1]!.text += ` ${cur.trim()}`;
          i += 1;
          continue;
        }
        break;
      }
      blocks.push({ type: 'list', ordered, items });
      continue;
    }

    // Paragraph (join contiguous plain lines until next block starter)
    const paraLines: string[] = [trimmed];
    i += 1;
    while (i < lines.length) {
      const next = lines[i] ?? '';
      const nextTrim = next.trim();
      if (
        !nextTrim ||
        nextTrim.startsWith('```') ||
        /^#{1,4}\s+/.test(nextTrim) ||
        /^(-{3,}|\*{3,}|_{3,})$/.test(nextTrim) ||
        nextTrim.startsWith('>') ||
        /^\s*[-*+]\s+/.test(next) ||
        /^\s*\d+\.\s+/.test(next) ||
        (nextTrim.includes('|') && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1] ?? ''))
      ) {
        break;
      }
      paraLines.push(nextTrim);
      i += 1;
    }
    blocks.push({ type: 'paragraph', text: paraLines.join(' ') });
  }

  return blocks;
}

function renderInlineMarkdown(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const tokenRegex = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\)|\*[^*\n]+\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let partIdx = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    const key = `${keyPrefix}-${partIdx++}`;

    if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code key={key} className="otv-md-inline-code">
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(
        <strong key={key} className="otv-md-strong">
          {renderInlineMarkdown(token.slice(2, -2), key)}
        </strong>,
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push(<em key={key}>{token.slice(1, -1)}</em>);
    } else if (token.startsWith('[')) {
      const linkMatch = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      if (linkMatch) {
        const label = linkMatch[1]!;
        const href = linkMatch[2]!.trim();
        if (isSafeHttpUrl(href)) {
          nodes.push(
            <a
              key={key}
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="otv-md-link"
            >
              {label}
            </a>,
          );
        } else {
          nodes.push(
            <code key={key} className="otv-md-inline-code">
              {label}
            </code>,
          );
        }
      } else {
        nodes.push(token);
      }
    } else {
      nodes.push(token);
    }

    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

export function SkillMarkdownView({ content, filePath }: SkillMarkdownViewProps) {
  const isMarkdown = !filePath || filePath.toLowerCase().endsWith('.md');
  if (!isMarkdown) {
    return (
      <pre className="otv-code-block otv-skill-source-pre" data-testid="skill-source-preview">
        {content}
      </pre>
    );
  }

  const parsed = parseSkillFrontmatter(content);
  const blocks = parseMarkdownBlocks(parsed.body);

  return (
    <div className="otv-md-view" data-testid="skill-source-preview">
      {(parsed.name || parsed.description) && (
        <div className="otv-md-frontmatter" data-testid="skill-md-frontmatter">
          {parsed.name && <code className="otv-badge otv-badge-accent">{parsed.name}</code>}
          {parsed.description && <p className="otv-md-frontmatter-desc">{parsed.description}</p>}
        </div>
      )}

      {blocks.map((block, idx) => {
        const bKey = `md-${idx}`;
        switch (block.type) {
          case 'heading': {
            const inner = renderInlineMarkdown(block.text, bKey);
            if (block.level === 1) return <h1 key={bKey} className="otv-md-h1">{inner}</h1>;
            if (block.level === 2) return <h2 key={bKey} className="otv-md-h2">{inner}</h2>;
            if (block.level === 3) return <h3 key={bKey} className="otv-md-h3">{inner}</h3>;
            return <h4 key={bKey} className="otv-md-h4">{inner}</h4>;
          }
          case 'paragraph':
            return (
              <p key={bKey} className="otv-md-p">
                {renderInlineMarkdown(block.text, bKey)}
              </p>
            );
          case 'code':
            return (
              <div key={bKey} className="otv-md-code-wrap">
                {block.lang && <span className="otv-md-code-lang">{block.lang}</span>}
                <pre className="otv-code-block otv-md-code-pre">
                  <code>{block.text}</code>
                </pre>
              </div>
            );
          case 'quote':
            return (
              <blockquote key={bKey} className="otv-md-quote">
                {block.lines.map((line, qIdx) => (
                  <p key={`${bKey}-q-${qIdx}`} className="otv-md-p">
                    {renderInlineMarkdown(line, `${bKey}-q-${qIdx}`)}
                  </p>
                ))}
              </blockquote>
            );
          case 'list': {
            const ListTag = block.ordered ? 'ol' : 'ul';
            return (
              <ListTag key={bKey} className={block.ordered ? 'otv-md-ol' : 'otv-md-ul'}>
                {block.items.map((item, liIdx) => (
                  <li key={`${bKey}-li-${liIdx}`} className="otv-md-li">
                    <span>{renderInlineMarkdown(item.text, `${bKey}-li-${liIdx}`)}</span>
                    {item.children.length > 0 && (
                      <ul className="otv-md-ul otv-md-ul-nested">
                        {item.children.map((child, cIdx) => (
                          <li key={`${bKey}-li-${liIdx}-c-${cIdx}`} className="otv-md-li">
                            {renderInlineMarkdown(child, `${bKey}-li-${liIdx}-c-${cIdx}`)}
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                ))}
              </ListTag>
            );
          }
          case 'table':
            return (
              <div key={bKey} className="otv-md-table-wrap">
                <table className="otv-md-table">
                  <thead>
                    <tr>
                      {block.headers.map((h, hIdx) => (
                        <th key={`${bKey}-th-${hIdx}`}>
                          {renderInlineMarkdown(h, `${bKey}-th-${hIdx}`)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {block.rows.map((row, rIdx) => (
                      <tr key={`${bKey}-tr-${rIdx}`}>
                        {block.headers.map((_, cIdx) => (
                          <td key={`${bKey}-td-${rIdx}-${cIdx}`}>
                            {renderInlineMarkdown(row[cIdx] ?? '', `${bKey}-td-${rIdx}-${cIdx}`)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          case 'hr':
            return <hr key={bKey} className="otv-md-hr" />;
        }
      })}
    </div>
  );
}

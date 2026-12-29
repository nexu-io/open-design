// Zero-dependency XSS-safe Markdown renderer for OpenDesign cloud document previews.

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeHref(raw: string): string | null {
  const trimmed = raw.trim();
  if (/^(?:https?:|mailto:|#|\/(?!\/))/i.test(trimmed)) return escapeHtml(trimmed);
  return null;
}

function renderInline(line: string): string {
  let out = escapeHtml(line);
  // Inline code first so backticks are not parsed as formatting.
  out = out.replace(/`([^`]+)`/g, '<code>$1</code>');
  // Links [label](url)
  out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, label: string, url: string) => {
    const href = safeHref(url);
    return href ? `<a href="${href}" target="_blank" rel="noopener noreferrer">${label}</a>` : label;
  });
  // Bold and italic
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  out = out.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  return out;
}

function splitTableCells(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) trimmed = trimmed.slice(0, -1);
  const cells: string[] = [];
  let current = '';
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i]!;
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

type TableAlign = 'left' | 'center' | 'right' | null;

function parseTableDelimiter(line: string): TableAlign[] | null {
  const trimmed = line.trim();
  if (!trimmed.includes('|')) return null;
  const rawCells = splitTableCells(trimmed);
  if (rawCells.length === 0) return null;
  const aligns: TableAlign[] = [];
  for (const cell of rawCells) {
    if (!/^:?-{3,}:?$/.test(cell)) return null;
    const left = cell.startsWith(':');
    const right = cell.endsWith(':');
    aligns.push(left && right ? 'center' : right ? 'right' : left ? 'left' : null);
  }
  return aligns;
}

export function renderMarkdownToSafeHtml(markdown: string): string {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const html: string[] = [];
  let inCode = false;
  let codeLang = '';
  let codeLines: string[] = [];
  let listType: 'ul' | 'ol' | null = null;

  const closeList = () => {
    if (listType) {
      html.push(`</${listType}>`);
      listType = null;
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i]!;
    const fence = /^```([a-zA-Z0-9_-]*)/.exec(rawLine.trim());
    if (fence) {
      if (!inCode) {
        closeList();
        inCode = true;
        codeLang = fence[1] ?? '';
        codeLines = [];
      } else {
        const cls = codeLang ? ` class="language-${escapeHtml(codeLang)}"` : '';
        html.push(`<pre><code${cls}>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
        inCode = false;
        codeLang = '';
        codeLines = [];
      }
      continue;
    }
    if (inCode) {
      codeLines.push(rawLine);
      continue;
    }

    const trimmed = rawLine.trim();
    if (!trimmed) {
      closeList();
      continue;
    }

    // GFM pipe tables: header row followed by delimiter row (`| --- | :---: | ---: |`).
    const nextLine = lines[i + 1];
    if (trimmed.includes('|') && nextLine !== undefined) {
      const aligns = parseTableDelimiter(nextLine);
      if (aligns) {
        const headers = splitTableCells(trimmed);
        if (headers.length === aligns.length) {
          closeList();
          const colCount = headers.length;
          const alignAttr = (idx: number) => {
            const align = aligns[idx];
            return align ? ` style="text-align:${align}"` : '';
          };
          const headHtml = headers
            .map((cell, idx) => `<th${alignAttr(idx)}>${renderInline(cell)}</th>`)
            .join('');
          const bodyRows: string[] = [];
          let j = i + 2;
          while (j < lines.length) {
            const rowTrimmed = lines[j]!.trim();
            if (!rowTrimmed || !rowTrimmed.includes('|') || /^```/.test(rowTrimmed)) break;
            const cells = splitTableCells(rowTrimmed);
            const padded = Array.from({ length: colCount }, (_, idx) => cells[idx] ?? '');
            bodyRows.push(
              `<tr>${padded.map((cell, idx) => `<td${alignAttr(idx)}>${renderInline(cell)}</td>`).join('')}</tr>`,
            );
            j++;
          }
          html.push(
            `<table><thead><tr>${headHtml}</tr></thead>${bodyRows.length > 0 ? `<tbody>${bodyRows.join('')}</tbody>` : ''}</table>`,
          );
          i = j - 1;
          continue;
        }
      }
    }

    const heading = /^(#{1,6})\s+(.+)$/.exec(trimmed);
    if (heading) {
      closeList();
      const level = heading[1]!.length;
      html.push(`<h${level}>${renderInline(heading[2]!)}</h${level}>`);
      continue;
    }

    if (/^(?:---+|\*\*\*+|___+)$/.test(trimmed)) {
      closeList();
      html.push('<hr />');
      continue;
    }

    const quote = /^>\s?(.*)$/.exec(trimmed);
    if (quote) {
      closeList();
      html.push(`<blockquote><p>${renderInline(quote[1]!)}</p></blockquote>`);
      continue;
    }

    const ul = /^[-*+]\s+(.+)$/.exec(trimmed);
    if (ul) {
      if (listType !== 'ul') {
        closeList();
        listType = 'ul';
        html.push('<ul>');
      }
      html.push(`<li>${renderInline(ul[1]!)}</li>`);
      continue;
    }

    const ol = /^\d+\.\s+(.+)$/.exec(trimmed);
    if (ol) {
      if (listType !== 'ol') {
        closeList();
        listType = 'ol';
        html.push('<ol>');
      }
      html.push(`<li>${renderInline(ol[1]!)}</li>`);
      continue;
    }

    closeList();
    html.push(`<p>${renderInline(trimmed)}</p>`);
  }

  if (inCode) {
    html.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
  }
  closeList();
  return html.join('\n');
}

/** Wraps XSS-safe rendered Markdown in a clean light-mode HTML document for live preview and export. */
export function wrapMarkdownDocument(markdown: string, title = 'Document'): string {
  const safeTitle = escapeHtml(title);
  const bodyHtml = renderMarkdownToSafeHtml(markdown);
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>${safeTitle}</title>
<style>
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 48px 56px;
    background: #ffffff;
    color: #18181b;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
    font-size: 15px;
    line-height: 1.7;
  }
  h1, h2, h3, h4 { margin: 1.4em 0 0.6em; line-height: 1.3; }
  h1 { font-size: 28px; border-bottom: 1px solid #e4e4e7; padding-bottom: 0.3em; }
  h2 { font-size: 22px; }
  p, ul, ol, pre, blockquote, table { margin: 0 0 1em; }
  pre, code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; background: #f4f4f5; border-radius: 4px; }
  code { padding: 0.15em 0.35em; font-size: 0.9em; }
  pre { padding: 14px 16px; overflow-x: auto; }
  pre code { background: transparent; padding: 0; }
  blockquote { border-left: 3px solid #d4d4d8; padding-left: 14px; color: #52525b; }
  table { border-collapse: collapse; width: 100%; }
  th, td { border: 1px solid #e4e4e7; padding: 8px 12px; text-align: left; }
  th { background: #fafafa; font-weight: 600; }
  img { max-width: 100%; height: auto; }
</style>
</head>
<body>${bodyHtml}</body>
</html>`;
}

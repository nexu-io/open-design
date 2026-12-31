import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { searchProjectFiles } from '../src/projects.js';

describe('searchProjectFiles snippets', () => {
  let root: string;
  let dir: string;
  const padding = 'x'.repeat(300);

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'od-search-'));
    dir = path.join(root, 'project');
    await mkdir(dir);
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it.each([
    ['index.html', '<p>' + padding + 'Find This Copy</p>', 'find this copy', 'Find This Copy</p>'],
    ['style.css', padding + '{color:Red}' + padding, 'color:red', '{color:Red}'],
    ['cross.html', 'x'.repeat(217) + 'Across' + padding, 'across', 'xAcrossx'],
    ['end.html', padding + 'Last', 'last', 'xLast'],
    ['first.html', padding + 'First' + padding + 'FIRST', 'first', 'xFirstx'],
    ['zh.html', padding + '查找这段文字', '这段', '查找这段文字'],
    ['emoji.html', '😀'.repeat(180) + '🔍Find' + '😀'.repeat(180), '🔍find', '😀🔍Find😀'],
    ['literal.js', 'aXb' + padding + 'A.b[0]+(x)?', 'a.b[0]+(x)?', 'A.b[0]+(x)?'],
    ['long.html', padding + 'A'.repeat(218) + '😀tail', 'a'.repeat(218) + '😀tail', 'A'.repeat(218) + '…'],
  ])('shows the first literal match in %s', async (file, content, query, expected) => {
    await writeFile(path.join(dir, file), content);
    const matches = await searchProjectFiles(root, 'project', query);
    expect(matches).toEqual([{ file, line: 1, snippet: expect.stringContaining(expected) }]);
    const snippet = matches[0]?.snippet;
    expect(snippet?.length).toBeLessThanOrEqual(221);
    expect(snippet).not.toMatch(/[\uD800-\uDFFF]/u);
  });

  it('preserves short lines and complete prefix matches, with safe cuts and one result per line', async () => {
    const file = 'copy.js';
    const prefix = 'x'.repeat(216) + 'Find';
    const beforeEmoji = 'Find' + 'x'.repeat(215);
    await writeFile(path.join(dir, file), ['skip', 'Find find', prefix + padding, beforeEmoji + '😀'].join('\n'));
    await writeFile(path.join(dir, 'other.html'), 'Find');
    const matches = await searchProjectFiles(root, 'project', 'find', { pattern: '*.js' });
    expect(matches).toEqual([
      { file, line: 2, snippet: 'Find find' },
      { file, line: 3, snippet: prefix + '…' },
      { file, line: 4, snippet: beforeEmoji + '…' },
    ]);
    expect(await searchProjectFiles(root, 'project', 'find', { pattern: '*.js', max: 1 }))
      .toEqual(matches.slice(0, 1));
  });
});

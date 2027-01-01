// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { SimpleMarkdown, parseBlocks } from './SimpleMarkdown';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('SimpleMarkdown parseBlocks termination and streaming safety', () => {
  it('terminates on incomplete streaming list and heading prefixes', () => {
    for (const prefix of ['1. ', '2. ', '10. ', '- ', '* ', '  - ', '# ', '## ', '### ', '#### ', '1.   ', '##   ']) {
      expect(parseBlocks(prefix)).toEqual([{ type: 'paragraph', text: prefix }]);
    }

    expect(parseBlocks('Intro\n\n1. ')).toEqual([
      { type: 'paragraph', text: 'Intro' },
      { type: 'paragraph', text: '1. ' },
    ]);

    expect(parseBlocks('1. First item\n2. ')).toEqual([
      { type: 'list', ordered: true, items: [{ text: 'First item' }] },
      { type: 'paragraph', text: '2. ' },
    ]);
  });

  it('handles fenced code blocks with info strings, special language tokens, and inline triple backticks', () => {
    expect(parseBlocks('```ts title=demo.ts\nconst x = 1;\n```')).toEqual([
      { type: 'code', lang: 'ts', code: 'const x = 1;' },
    ]);

    expect(parseBlocks('```c++\nint main() {}\n```')).toEqual([
      { type: 'code', lang: 'c++', code: 'int main() {}' },
    ]);

    expect(parseBlocks('````md\n```js\n1 + 1\n```\n````')).toEqual([
      { type: 'code', lang: 'md', code: '```js\n1 + 1\n```' },
    ]);

    expect(parseBlocks('```inline```')).toEqual([
      { type: 'paragraph', text: '```inline```' },
    ]);
  });

  it('terminates on every character-by-character streaming prefix of a rich markdown message', () => {
    const sample = [
      '## Step 4/5 · Verification',
      '',
      'Package ready: `embervale-crazygames.zip`.',
      '',
      '1. Download the archive and open QA Tool.',
      '2. Drag the archive in and test mute/pause.',
      '3. Reply when verification passes.',
      '',
      '- [x] Compliance check passed',
      '- [ ] Portal upload',
      '',
      '> Confirm commercial asset rights.',
      '',
      '| Check | Status |',
      '| --- | :---: |',
      '| Size | OK |',
      '',
      '---',
      '',
      '```ts title=sdk.ts',
      'window.CrazyGames?.SDK?.game?.gameplayStart();',
      '```',
      '',
      '```inline``` trailing text',
    ].join('\n');

    for (let len = 1; len <= sample.length; len += 1) {
      const blocks = parseBlocks(sample.slice(0, len));
      expect(Array.isArray(blocks)).toBe(true);
    }

    const finalBlocks = parseBlocks(sample);
    expect(finalBlocks.map(block => block.type)).toEqual([
      'heading',
      'paragraph',
      'list',
      'list',
      'quote',
      'table',
      'hr',
      'code',
      'paragraph',
    ]);
  });

  it('renders streaming markdown transitions cleanly in SimpleMarkdown without hanging', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => {
        root.render(createElement(SimpleMarkdown, { content: '**Step 4**\n\n1. ' }));
      });
      expect(host.textContent).toContain('Step 4');
      expect(host.textContent).toContain('1.');

      await act(async () => {
        root.render(createElement(SimpleMarkdown, { content: '**Step 4**\n\n1. Download ZIP' }));
      });
      const listItems = [...host.querySelectorAll('ol li')].map(item => item.textContent);
      expect(listItems).toEqual(['Download ZIP']);
    } finally {
      await act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });
});

function makeLines(count: number, prefix = 'line'): string {
  return Array.from({ length: count }, (_, idx) => `${prefix} ${idx + 1}`).join('\n');
}

describe('SimpleMarkdown collapsible code blocks', () => {
  it('keeps 18-line code blocks uncollapsed and collapses 19+ line blocks by default when enabled', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    try {
      const shortCode = makeLines(18);
      await act(async () => {
        root.render(createElement(SimpleMarkdown, {
          content: `\`\`\`ts\n${shortCode}\n\`\`\``,
          collapsibleCodeBlocks: true,
          onCopyCode: vi.fn(),
        }));
      });
      const shortCard = host.querySelector('.om-sa-code-card')!;
      expect(shortCard.hasAttribute('data-collapsible')).toBe(false);
      expect(shortCard.hasAttribute('data-collapsed')).toBe(false);
      expect(shortCard.querySelector('.om-sa-code-card-foot')).toBeNull();
      expect(shortCard.querySelector('.om-sa-code-card-count')).toBeNull();
      expect(shortCard.querySelector('.om-sa-code-card-toggle')).toBeNull();

      const longCode = makeLines(19);
      await act(async () => {
        root.render(createElement(SimpleMarkdown, {
          content: `\`\`\`svg\n${longCode}\n\`\`\``,
          collapsibleCodeBlocks: true,
          onCopyCode: vi.fn(),
        }));
      });
      const longCard = host.querySelector('.om-sa-code-card')!;
      expect(longCard.hasAttribute('data-collapsible')).toBe(true);
      expect(longCard.hasAttribute('data-collapsed')).toBe(true);
      expect(longCard.hasAttribute('data-expanded')).toBe(false);
      expect(longCard.querySelector('.om-sa-code-head .om-sa-code-card-count')).toBeNull();
      expect(longCard.querySelector('.om-sa-code-head .om-sa-code-card-toggle')).toBeNull();
      const foot = longCard.querySelector<HTMLButtonElement>('.om-sa-code-card-foot')!;
      expect(foot).toBeTruthy();
      expect(foot.getAttribute('aria-expanded')).toBe('false');
      expect(foot.textContent).toContain('19 lines');
      expect(foot.textContent).toContain('Expand');
      const pre = longCard.querySelector('pre.om-sa-code-pre')!;
      expect(pre.getAttribute('id')).toBe(foot.getAttribute('aria-controls'));
      expect(pre.hasAttribute('tabindex')).toBe(false);
    } finally {
      await act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });

  it('toggles single-entry expand/collapse and relays focus only for keyboard activation', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);

    try {
      const longCode = makeLines(32);
      await act(async () => {
        root.render(createElement(SimpleMarkdown, {
          content: `\`\`\`svg\n${longCode}\n\`\`\``,
          collapsibleCodeBlocks: true,
          onCopyCode: vi.fn(),
        }));
      });

      const foot = host.querySelector<HTMLButtonElement>('.om-sa-code-card-foot')!;
      // Pointer click (detail: 1) expands without stealing focus to the top toggle.
      await act(async () => {
        foot.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
      });
      const card = host.querySelector('.om-sa-code-card')!;
      expect(card.hasAttribute('data-expanded')).toBe(true);
      expect(card.hasAttribute('data-collapsed')).toBe(false);
      expect(card.querySelector('.om-sa-code-card-foot')).toBeNull();
      const topToggle = card.querySelector<HTMLButtonElement>('.om-sa-code-card-toggle')!;
      expect(topToggle).toBeTruthy();
      expect(topToggle.getAttribute('aria-expanded')).toBe('true');
      expect(card.querySelector('.om-sa-code-head')?.textContent).toContain('32 lines');
      expect(card.querySelector('.om-sa-code-head')?.textContent).toContain('Collapse');
      const pre = card.querySelector('pre.om-sa-code-pre')!;
      expect(pre.getAttribute('tabindex')).toBe('0');
      expect(pre.getAttribute('id')).toBe(topToggle.getAttribute('aria-controls'));
      expect(document.activeElement).not.toBe(topToggle);

      // Keyboard click (detail: 0) collapses and relays focus back to the footer toggle.
      await act(async () => {
        topToggle.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
      });
      expect(card.hasAttribute('data-collapsed')).toBe(true);
      const nextFoot = card.querySelector<HTMLButtonElement>('.om-sa-code-card-foot')!;
      expect(document.activeElement).toBe(nextFoot);

      // Keyboard click (detail: 0) on footer expands and relays focus to the top toggle.
      await act(async () => {
        nextFoot.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
      });
      const nextTopToggle = card.querySelector<HTMLButtonElement>('.om-sa-code-card-toggle')!;
      expect(document.activeElement).toBe(nextTopToggle);
    } finally {
      await act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });

  it('does not collapse code blocks when collapsibleCodeBlocks is omitted (document preview default)', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => {
        root.render(createElement(SimpleMarkdown, {
          content: `\`\`\`ts\n${makeLines(50)}\n\`\`\``,
          onCopyCode: vi.fn(),
        }));
      });
      const card = host.querySelector('.om-sa-code-card')!;
      expect(card.hasAttribute('data-collapsible')).toBe(false);
      expect(card.hasAttribute('data-collapsed')).toBe(false);
      expect(card.querySelector('.om-sa-code-card-foot')).toBeNull();
    } finally {
      await act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });

  it('collapses smoothly once streaming crosses 18 lines and preserves manual expansion during further chunks', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    try {
      // Streaming unclosed fence with 10 lines -> uncollapsed.
      await act(async () => {
        root.render(createElement(SimpleMarkdown, {
          content: `\`\`\`svg\n${makeLines(10)}`,
          collapsibleCodeBlocks: true,
        }));
      });
      let card = host.querySelector('.om-sa-code-card')!;
      expect(card.hasAttribute('data-collapsed')).toBe(false);

      // Streaming grows to 25 lines (still unclosed) -> collapses automatically.
      await act(async () => {
        root.render(createElement(SimpleMarkdown, {
          content: `\`\`\`svg\n${makeLines(25)}`,
          collapsibleCodeBlocks: true,
        }));
      });
      card = host.querySelector('.om-sa-code-card')!;
      expect(card.hasAttribute('data-collapsed')).toBe(true);
      expect(card.querySelector('.om-sa-code-card-foot')?.textContent).toContain('25 lines');

      // User manually expands mid-stream.
      await act(async () => {
        card.querySelector<HTMLButtonElement>('.om-sa-code-card-foot')!.click();
      });
      expect(card.hasAttribute('data-expanded')).toBe(true);

      // Stream continues to 40 lines and closes fence -> remains expanded.
      await act(async () => {
        root.render(createElement(SimpleMarkdown, {
          content: `\`\`\`svg\n${makeLines(40)}\n\`\`\``,
          collapsibleCodeBlocks: true,
        }));
      });
      card = host.querySelector('.om-sa-code-card')!;
      expect(card.hasAttribute('data-expanded')).toBe(true);
      expect(card.querySelector('.om-sa-code-head')?.textContent).toContain('40 lines');
    } finally {
      await act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });

  it('copies the complete code in collapsed and expanded states with timed check feedback and keeps multiple blocks independent', async () => {
    vi.useFakeTimers();
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const onCopyCode = vi.fn();
    try {
      const firstCode = makeLines(24, 'first');
      const secondCode = makeLines(22, 'second');
      await act(async () => {
        root.render(createElement(SimpleMarkdown, {
          content: `\`\`\`svg\n${firstCode}\n\`\`\`\n\n\`\`\`ts\n${secondCode}\n\`\`\``,
          collapsibleCodeBlocks: true,
          onCopyCode,
        }));
      });

      const cards = [...host.querySelectorAll('.om-sa-code-card')];
      expect(cards).toHaveLength(2);
      expect(cards[0].hasAttribute('data-collapsed')).toBe(true);
      expect(cards[1].hasAttribute('data-collapsed')).toBe(true);

      // Copy while collapsed sends the full code and flips to check icon.
      const copyBtn = cards[0].querySelector<HTMLButtonElement>('.om-sa-code-card-copy')!;
      await act(async () => {
        copyBtn.click();
      });
      expect(onCopyCode).toHaveBeenCalledWith(firstCode);
      expect(copyBtn.getAttribute('aria-label')).toBe('Copied');
      expect(copyBtn.querySelector('[data-odui-icon="check-line"]')).toBeTruthy();

      // Expanding the first card leaves the second card collapsed.
      await act(async () => {
        cards[0].querySelector<HTMLButtonElement>('.om-sa-code-card-foot')!.click();
      });
      expect(cards[0].hasAttribute('data-expanded')).toBe(true);
      expect(cards[1].hasAttribute('data-collapsed')).toBe(true);

      // Copy feedback resets after 1600ms.
      await act(async () => {
        vi.advanceTimersByTime(1600);
      });
      expect(copyBtn.getAttribute('aria-label')).toBe('Copy code');
      expect(copyBtn.querySelector('[data-odui-icon="file-copy-line"]')).toBeTruthy();

      // Copy while expanded also sends full code.
      await act(async () => {
        copyBtn.click();
      });
      expect(onCopyCode).toHaveBeenLastCalledWith(firstCode);
    } finally {
      await act(async () => {
        root.unmount();
      });
      host.remove();
      vi.useRealTimers();
    }
  });
});

describe('SimpleMarkdown web links', () => {
  const bridge = 'https://en.wikipedia.org/wiki/Broken_Bridge_(Hangzhou)';
  const example = 'https://example.com/a_(b)';
  const http3 = 'https://en.wikipedia.org/wiki/HTTP/3';
  const chineseBridge = 'https://zh.wikipedia.org/wiki/断桥_(杭州)';
  const explicit = `${chineseBridge}（旧称）`;
  const bare = (content: string, ...urls: string[]) => ({
    content, visibleText: content, links: urls.map(url => ({ label: url, url })),
  });

  it.each([
    bare(`来源：${bridge}`, bridge),
    bare('(https://example.com)', 'https://example.com'),
    bare(http3, http3),
    { content: `[HTTP/3](${http3})`, visibleText: 'HTTP/3', links: [{ label: 'HTTP/3', url: http3 }] },
    bare(`(see ${example}).`, example),
    bare(`（见 ${example}）。`, example),
    bare(`${example}(unfinished`, example),
    bare(`来源：${bridge}（英文维基）`, bridge),
    bare(`参考：${bridge}，以及说明`, bridge),
    bare(`参考：${bridge}、${chineseBridge}`, bridge, chineseBridge),
    bare('https://example.com/断桥【说明】', 'https://example.com/断桥'),
    { content: `[Bridge](${bridge}).`, visibleText: 'Bridge.', links: [{ label: 'Bridge', url: bridge }] },
    { content: '[Nested](https://example.com/a_(b(c))/d)', visibleText: 'Nested', links: [{ label: 'Nested', url: 'https://example.com/a_(b(c))/d' }] },
    { content: `[断桥](${explicit})`, visibleText: '断桥', links: [{ label: '断桥', url: explicit }] },
  ])('preserves link boundaries in $content', async ({ content, visibleText, links: expected }) => {
    const host = document.createElement('div');
    const root = createRoot(host);
    const onOpenWebUrl = vi.fn();
    try {
      await act(async () => root.render(<SimpleMarkdown content={content} onOpenWebUrl={onOpenWebUrl} />));
      const links = host.querySelectorAll('a');
      expect(links).toHaveLength(expected.length);
      expect(host.textContent).toBe(visibleText);
      expected.forEach(({ label, url }, index) => {
        const href = new URL(url).href;
        expect(links[index].getAttribute('href')).toBe(href);
        expect(links[index].textContent).toBe(label);
        links[index].click();
        expect(onOpenWebUrl).toHaveBeenNthCalledWith(index + 1, href);
      });
    } finally {
      await act(async () => root.unmount());
    }
  });

  it('keeps the full image URL and extension after balanced parentheses', async () => {
    const src = 'https://example.com/Broken_Bridge_(Hangzhou).png';
    const host = document.createElement('div');
    const root = createRoot(host);
    try {
      await act(async () => root.render(<SimpleMarkdown content={`![Broken Bridge](${src})`} />));
      const images = host.querySelectorAll('img');
      expect(images).toHaveLength(1);
      expect(images[0].getAttribute('src')).toBe(src);
      expect(images[0].alt).toBe('Broken Bridge');
      expect(host.textContent).toBe('');
    } finally {
      await act(async () => root.unmount());
    }
  });
});

describe('SimpleMarkdown nested inline formatting', () => {
  it('recursively renders inline code and emphasis inside bold, italic, and strikethrough spans without leaking raw backticks', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => {
        root.render(createElement(SimpleMarkdown, {
          content: [
            'Model: **`doubao-seedance-2-6`** and **flagship `seedream-5.0` with *emphasis* inside**.',
            '',
            'Italic *`byteplus-tts-2` voice* and deleted ~~`deprecated-model` option~~.',
          ].join('\n'),
        }));
      });

      const strongs = [...host.querySelectorAll('strong')];
      expect(strongs).toHaveLength(2);
      expect(strongs[0].querySelector('code.om-sa-inline-code')?.textContent).toBe('doubao-seedance-2-6');
      expect(strongs[0].textContent).toBe('doubao-seedance-2-6');
      expect(strongs[1].querySelector('code.om-sa-inline-code')?.textContent).toBe('seedream-5.0');
      expect(strongs[1].querySelector('em')?.textContent).toBe('emphasis');

      const ems = [...host.querySelectorAll('em')];
      expect(ems.some(el => el.querySelector('code.om-sa-inline-code')?.textContent === 'byteplus-tts-2')).toBe(true);

      const del = host.querySelector('del.om-sa-md-del');
      expect(del?.querySelector('code.om-sa-inline-code')?.textContent).toBe('deprecated-model');

      // Zero raw markdown backticks leaked into rendered text.
      expect(host.textContent).not.toContain('`');
    } finally {
      await act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });
});

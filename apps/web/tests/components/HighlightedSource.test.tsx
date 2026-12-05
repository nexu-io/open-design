// @vitest-environment jsdom

import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { HighlightedSource } from '../../src/components/HighlightedSource';
import { shikiLangForPath } from '../../src/runtime/code-lang';

const source = 'const answer = 42;\nconsole.log(answer);';

describe('HighlightedSource', () => {
  afterEach(cleanup);

  it('renders colored JavaScript tokens with Shiki', async () => {
    const root = document.documentElement;
    const previousTheme = root.getAttribute('data-theme');
    root.setAttribute('data-theme', 'light');

    try {
      const { container } = render(<HighlightedSource text={source} lang={shikiLangForPath('lib/main.JS')} />);
      await waitFor(() => {
        expect(container.querySelector('.shiki span[style*="color"]')).toHaveTextContent('const');
      });
      expect(container.querySelector('.shiki code')?.textContent).toBe(source);
      expect(container.querySelector('.code-viewer')).not.toBeInTheDocument();
    } finally {
      if (previousTheme === null) root.removeAttribute('data-theme');
      else root.setAttribute('data-theme', previousTheme);
    }
  });

  it('keeps the plain numbered gutter for a file with no supported language', () => {
    const lang = shikiLangForPath('notes.txt');
    expect(lang).toBeNull();
    const { container } = render(<HighlightedSource text={source} lang={lang} />);

    const plain = container.querySelector('pre.code-viewer');
    expect(plain?.querySelector('.gutter')?.textContent).toBe('1\n2');
    expect(plain?.querySelector('.lines')?.textContent).toBe(source);
    expect(container.querySelector('.shiki')).not.toBeInTheDocument();
  });
});

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const chatCss = readFileSync(new URL('../../src/styles/chat.css', import.meta.url), 'utf8');
const edgeCss = readFileSync(
  new URL('../../src/components/chat/ChatScrollEdge.module.css', import.meta.url),
  'utf8',
);

/** The `.chat-project-header { … }` block, without any descendant or pseudo rules. */
function headerBlock(): string {
  const match = chatCss.match(/\.chat-project-header\s*\{([\s\S]*?)\}/);
  if (!match) throw new Error('.chat-project-header rule missing from chat.css');
  return match[1]!;
}

describe('chat project header over the transcript', () => {
  it('is transparent and paints no glass cap of its own', () => {
    const block = headerBlock();
    expect(block).toMatch(/background:\s*transparent;/);
    expect(block).not.toMatch(/backdrop-filter/);
    expect(block).not.toMatch(/--glass-regular/);
    expect(chatCss).not.toMatch(/\.chat-project-header::after/);
  });
});

describe('ChatScrollEdge alpha scroll feather', () => {
  it('mounts a lightweight pointer-transparent sentinel with no backdrop-filter blur layers', () => {
    const block = edgeCss.match(/\.edge\s*\{([\s\S]*?)\}/)?.[1] ?? '';
    expect(block).toMatch(/position:\s*absolute;/);
    expect(block).toMatch(/pointer-events:\s*none;/);
    expect(edgeCss).not.toMatch(/backdrop-filter/);
  });

  it('fades the transcript top and bottom using global --scroll-fade-lg tokens without masking sibling controls', () => {
    expect(edgeCss).toMatch(
      /:global\(\.chat-log-viewport\):has\(> \.edge\) > :global\(\.chat-log\)\s*\{[\s\S]*?--scroll-fade-start:\s*0px;[\s\S]*?--scroll-fade-end:\s*0px;[\s\S]*?mask-image:\s*linear-gradient\([\s\S]*?var\(--scroll-fade-start\)[\s\S]*?var\(--scroll-fade-end\)/,
    );
    expect(edgeCss).toMatch(
      /:global\(\.chat-log-viewport\):has\(> \.edge\[data-active='true'\]\) > :global\(\.chat-log\)\s*\{\s*--scroll-fade-start:\s*var\(--scroll-fade-lg\);\s*\}/,
    );
    expect(edgeCss).toMatch(
      /:global\(\.chat-log-viewport\):has\(> \.edge\[data-active-bottom='true'\]\) > :global\(\.chat-log\)\s*\{\s*--scroll-fade-end:\s*calc\(var\(--scroll-fade-lg\) \+ 12px\);\s*\}/,
    );
  });

  it('respects reduced motion and reduced transparency', () => {
    expect(edgeCss).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{[\s\S]*?transition:\s*none;/);
    expect(edgeCss).toMatch(/@media \(prefers-reduced-transparency: reduce\)\s*\{[\s\S]*?mask-image:\s*none;/);
  });
});

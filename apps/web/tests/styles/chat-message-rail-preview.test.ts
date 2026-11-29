import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const chatCss = readFileSync(new URL('../../src/styles/chat.css', import.meta.url), 'utf8');
const chatRootCss = readFileSync(
  new URL('../../src/components/chat/ChatRoot.module.css', import.meta.url),
  'utf8',
);

describe('chat message rail preview card', () => {
  it('right-aligns to the transcript and uses an opaque white surface', () => {
    const previewRule = chatCss.match(/\.chat-message-rail__preview\s*\{([^}]*)\}/)?.[1];
    expect(previewRule).toBeTruthy();
    expect(previewRule).toMatch(/right:\s*16px;/);
    expect(previewRule).toMatch(/background:\s*var\(--chat-floating-card-bg\);/);
    expect(previewRule).toMatch(/color:\s*var\(--chat-floating-card-text\);/);
    expect(previewRule).not.toMatch(/linear-gradient|backdrop-filter/);

    // Dark landing: both scopes map the floating card to themed tokens —
    // the card stays opaque and readable instead of pinned to white.
    expect(chatRootCss.match(/--chat-floating-card-bg:\s*var\(--bg-panel\);/g)).toHaveLength(2);
    expect(chatRootCss.match(/--chat-floating-card-text:\s*var\(--text-strong\);/g)).toHaveLength(2);
  });
});

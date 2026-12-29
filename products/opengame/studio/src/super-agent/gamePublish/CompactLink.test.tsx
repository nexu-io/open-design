// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';

const sentEvents: Array<{ event: string; properties: Record<string, unknown> }> = [];
vi.mock('../../motion/reporting', async importOriginal => {
  const actual = await importOriginal<typeof import('../../motion/reporting')>();
  return {
    ...actual,
    send: vi.fn((event: string, properties: Record<string, unknown>) => {
      sentEvents.push({ event, properties });
    }),
  };
});

import { CompactLink } from './WechatProgress';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const URL = 'https://open-design.app/artifact/0f3c9a52-7b1e-4c55-9d0a-8e2f6b1a4c77/index.html?kind=game';

describe('CompactLink', () => {
  it('shows a published link only as Open and Copy link, never as text, and copies the full URL', async () => {
    sentEvents.length = 0;
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => { root.render(createElement(CompactLink, { url: URL, accountState: 'signed-in' })); });
    expect(host.textContent).not.toContain('open-design.app');
    expect(host.innerHTML.replace(/href="[^"]*"/, '')).not.toContain('open-design.app');
    const link = host.querySelector('a')!;
    expect(link.getAttribute('href')).toBe(URL);
    expect(link.getAttribute('target')).toBe('_blank');
    expect([...host.querySelectorAll('button')].map(item => item.textContent)).toEqual(['Copy link']);
    await act(async () => { host.querySelector('button')!.click(); });
    expect(writeText).toHaveBeenCalledWith(URL);
    expect(sentEvents.find(entry => entry.event === 'web_publish_result')?.properties).toMatchObject({
      publish_target: 'game',
      action: 'copy_link',
      outcome: 'success',
      copied: true,
      account_state: 'signed_in',
      is_guest: false,
    });
    await act(async () => { root.unmount(); });
  });
});

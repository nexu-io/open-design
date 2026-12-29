// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { send } from '../motion/reporting';
import { copyTextToClipboard } from '../utils/clipboard';
import { HostAppHandoff } from './HostAppHandoff';

vi.mock('../motion/reporting', () => ({ send: vi.fn() }));
vi.mock('../utils/clipboard', () => ({ copyTextToClipboard: vi.fn(async () => true) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;
const onCopied = vi.fn();
const onConfigure = vi.fn();

async function render(hostAgent: string, idea = '') {
  await act(async () => root.render(
    <I18nProvider><HostAppHandoff hostAgent={hostAgent} idea={idea} onCopied={onCopied} onConfigure={onConfigure} /></I18nProvider>,
  ));
}
const button = (label: string) => Array.from(container.querySelectorAll('button')).find(item => item.textContent?.includes(label));

describe('HostAppHandoff', () => {
  beforeEach(() => {
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    vi.mocked(send).mockClear();
    vi.mocked(copyTextToClipboard).mockClear();
    onCopied.mockClear();
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it('offers to continue in Codex with a copyable prompt that carries the current idea', async () => {
    await render('codex', 'A neon snake game');
    expect(container.textContent).toContain('Continue in Codex');
    expect(send).toHaveBeenCalledWith('studio_notice_shown', { notice: 'host_app_handoff' });
    await act(async () => button('Copy prompt for Codex')!.click());
    const prompt = vi.mocked(copyTextToClipboard).mock.calls[0][0];
    expect(prompt).toContain('OpenGame MCP');
    expect(prompt).toContain('A neon snake game');
    expect(onCopied).toHaveBeenCalledWith(true);
    expect(send).toHaveBeenCalledWith('ui_click', expect.objectContaining({ area: 'game_handoff', element: 'copy_host_prompt', target_agent: 'codex' }));
    // The idea text never reaches reports.
    expect(JSON.stringify(vi.mocked(send).mock.calls)).not.toContain('neon');
    const link = container.querySelector<HTMLAnchorElement>('a[href^="codex://new?prompt="]');
    expect(link).toBeTruthy();
  });

  it('names other apps without the Codex deep link and omits untracked targets', async () => {
    await render('cursor');
    expect(container.textContent).toContain('Continue in Cursor');
    expect(container.querySelector('a[href^="codex://"]')).toBeNull();
    await act(async () => button('Copy prompt for Cursor')!.click());
    const click = vi.mocked(send).mock.calls.find(call => call[0] === 'ui_click')![1] as Record<string, unknown>;
    expect(click).not.toHaveProperty('target_agent');
  });

  it('renders nothing for an unknown caller', async () => {
    await render('unknown');
    expect(container.textContent).toBe('');
  });
});

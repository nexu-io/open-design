// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import editorMessages from '../i18n/editor-loading-ui.json';
import type { Locale } from '../i18n/manifest';
import { showStartupFailure } from './startupFailure';

function bootShell() {
  document.body.innerHTML = '<div id="root"><div class="motion-loading" role="status"><span class="motion-loading-mark" role="progressbar" aria-label="OpenDesign"></span></div></div>';
  return document.querySelector<HTMLElement>('#root > .motion-loading')!;
}

afterEach(() => document.body.replaceChildren());

describe('startup failure recovery', () => {
  it('ends the static loading state and exposes a localized reload action', () => {
    const shell = bootShell();
    const reload = vi.fn();
    showStartupFailure(shell, 'zh-CN', reload);

    expect(shell.getAttribute('role')).toBe('alert');
    expect(shell.lang).toBe('zh-CN');
    expect(shell.querySelector('.motion-loading-mark')).toBeNull();
    const retry = shell.querySelector('button')!;
    expect(retry.type).toBe('button');
    expect(retry.textContent).toBe('加载失败 · 点击重新加载');
    retry.click();
    expect(retry.disabled).toBe(true);
    retry.click();
    expect(reload).toHaveBeenCalledOnce();
  });

  it('re-enables the manual reload action if the page stays open', () => {
    vi.useFakeTimers();
    try {
      const shell = bootShell();
      const reload = vi.fn();
      showStartupFailure(shell, 'en', reload);
      const retry = shell.querySelector('button')!;
      retry.click();
      vi.advanceTimersByTime(5000);
      retry.click();
      expect(reload).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not replace a newer loading boundary after the original shell is detached', () => {
    const original = bootShell();
    const replacement = original.cloneNode(true) as HTMLElement;
    original.replaceWith(replacement);
    showStartupFailure(original, 'en', vi.fn());
    expect(replacement.getAttribute('role')).toBe('status');
    expect(replacement.querySelector('.motion-loading-mark')).not.toBeNull();
  });

  it('keeps all emergency labels synchronized with the maintained dictionaries', () => {
    for (const [locale, labels] of Object.entries(editorMessages)) {
      const shell = bootShell();
      showStartupFailure(shell, locale as Locale, vi.fn());
      expect(shell.querySelector('button')?.textContent).toBe(labels['Failed to load · Click to reload']);
    }
  });
});

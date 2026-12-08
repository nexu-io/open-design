import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { WINDOWS_WINDOW_CHROME_CSS, windowsTitleBarOverlay } from '../../src/main/windows-window-chrome.js';

const runtime = readFileSync(new URL('../../src/main/runtime.ts', import.meta.url), 'utf8');

describe('Windows native caption overlay', () => {
  it('matches the renderer palette and tab strip height in both appearances', () => {
    const light = windowsTitleBarOverlay(false);
    const dark = windowsTitleBarOverlay(true);
    expect(light).toEqual({ color: '#f4f4f4', symbolColor: '#202020', height: 44 });
    expect(dark).toEqual({ color: '#3f3f3f', symbolColor: '#fafafa', height: 44 });
  });

  it('uses the native overlay only on Windows and updates it with native appearance', () => {
    expect(runtime).toContain('titleBarOverlay: windowsTitleBarOverlay(nativeTheme.shouldUseDarkColors)');
    expect(runtime).toContain('window.setTitleBarOverlay(windowsTitleBarOverlay(nativeTheme.shouldUseDarkColors))');
    expect(runtime).toContain('nativeTheme.removeListener("updated", syncTitleBarOverlay)');
    expect(WINDOWS_WINDOW_CHROME_CSS).toContain('env(titlebar-area-width, 100vw)');
    expect(WINDOWS_WINDOW_CHROME_CSS).toContain('html:not(.is-window-fullscreen)');
    expect(WINDOWS_WINDOW_CHROME_CSS).toContain('env(titlebar-area-height, 44px)');
    expect(WINDOWS_WINDOW_CHROME_CSS).toContain('background: color-mix(in srgb, var(--bg-panel) 50%, var(--bg-subtle))');
  });

  it('keeps rail buttons and popovers clickable in drag regions on both native platforms', () => {
    expect(WINDOWS_WINDOW_CHROME_CSS).toMatch(/\.app-chrome-header button,[\s\S]*?\.workspace-tabs-popover \* \{\s*-webkit-app-region: no-drag;/);
    expect(WINDOWS_WINDOW_CHROME_CSS).toContain('.modal-backdrop,');
    expect(runtime).toContain('${WINDOW_CHROME_INTERACTION_CSS}');
  });
});

// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EmptyState } from './EmptyState';

describe('EmptyState', () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
  });

  it('renders soft icon badge, title, description, and primary/tonal/quiet pill actions', () => {
    const onCreate = vi.fn();
    const onClear = vi.fn();
    act(() => {
      root.render(
        <EmptyState
          icon="search-line"
          title="No matching templates"
          description="Try another query or create from scratch."
          actions={[
            { label: 'Create with AI', icon: 'sparkling-line', emphasis: 'primary', onClick: onCreate },
            { label: 'Clear', emphasis: 'quiet', onClick: onClear },
          ]}
        />,
      );
    });

    const el = host.querySelector<HTMLElement>('.om-empty-state')!;
    expect(el.dataset.size).toBe('md');
    expect(el.dataset.tone).toBe('neutral');
    expect(el.getAttribute('role')).toBeNull();
    expect(host.querySelector('.om-empty-state-icon svg')).not.toBeNull();
    expect(host.querySelector('.om-empty-state-title')?.textContent).toBe('No matching templates');
    expect(host.querySelector('.om-empty-state-desc')?.textContent).toBe('Try another query or create from scratch.');

    const buttons = [...host.querySelectorAll<HTMLButtonElement>('.om-empty-state-btn')];
    expect(buttons).toHaveLength(2);
    expect(buttons[0].dataset.emphasis).toBe('primary');
    expect(buttons[1].dataset.emphasis).toBe('quiet');

    act(() => buttons[0].click());
    act(() => buttons[1].click());
    expect(onCreate).toHaveBeenCalledTimes(1);
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it('sets role="alert" automatically for error tone, supports heading semantics, and wires disabled actions', () => {
    const onRetry = vi.fn();
    const onClear = vi.fn();
    act(() => {
      root.render(
        <EmptyState
          size="sm"
          tone="error"
          titleAs="h2"
          icon="error-warning-line"
          title="Could not load resources"
          actions={[
            { label: 'Retry', onClick: onRetry },
            { label: 'Clear', emphasis: 'quiet', disabled: true, onClick: onClear },
          ]}
        />,
      );
    });

    const el = host.querySelector<HTMLElement>('.om-empty-state')!;
    expect(el.dataset.size).toBe('sm');
    expect(el.dataset.tone).toBe('error');
    expect(el.getAttribute('role')).toBe('alert');
    expect(host.querySelector('h2.om-empty-state-title')?.textContent).toBe('Could not load resources');
    const buttons = [...host.querySelectorAll<HTMLButtonElement>('.om-empty-state-btn')];
    expect(buttons[0].dataset.emphasis).toBe('tonal');
    expect(buttons[0].dataset.size).toBe('sm');
    expect(buttons[1].dataset.emphasis).toBe('quiet');
    expect(buttons[1].disabled).toBe(true);
  });

  it('keeps Option A borderless tonal empty-state styles in application.css and excludes .om-empty-state-btn from control-states hover overrides', () => {
    const appCss = readFileSync(
      path.resolve(import.meta.dirname, '../../../../packages/design-system/studio/application.css'),
      'utf8',
    );
    const controlStatesCss = readFileSync(
      path.resolve(import.meta.dirname, '../../../../packages/design-system/studio/control-states.css'),
      'utf8',
    );
    expect(appCss).toContain('.om-empty:not(.om-empty-state) > p');
    expect(appCss).toContain('.om-empty-state-icon');
    expect(appCss).toContain('.om-empty-state-btn[data-emphasis="tonal"]');
    expect(appCss).toContain('.om-empty-state-btn:is(:disabled, [aria-disabled="true"], [data-disabled])');
    expect(appCss).toContain('.om-empty :is(.om-button, button.om-button):not([data-primary])');
    expect(controlStatesCss).toContain('.om-empty-state-btn');
  });
});

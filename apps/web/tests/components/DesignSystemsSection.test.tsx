// @vitest-environment jsdom

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import postcss, { type Rule } from 'postcss';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DesignSystemSummary } from '@open-design/contracts';

import { DesignSystemsSection } from '../../src/components/DesignSystemsSection';
import { I18nProvider } from '../../src/i18n';
import {
  fetchDesignSystems,
  importLocalDesignSystem,
  updateDesignSystemDraft,
} from '../../src/providers/registry';
import type { AppConfig } from '../../src/types';

const memoryCss = readFileSync(resolve(process.cwd(), 'src/styles/viewer/memory.css'), 'utf8');
const memoryCssRoot = postcss.parse(memoryCss, { from: 'src/styles/viewer/memory.css' });

function topLevelRuleWithProperty(selector: string, property: string): Rule {
  const match = memoryCssRoot.nodes.find((node): node is Rule => {
    if (node.type !== 'rule') return false;
    if (!node.selectors.includes(selector)) return false;
    return node.nodes.some((child) => child.type === 'decl' && child.prop === property);
  });
  if (!match) throw new Error(`Missing CSS block for ${selector}`);
  return match;
}

function ruleValue(rule: Rule, property: string): string {
  const decl = rule.nodes.find(
    (node) => node.type === 'decl' && node.prop === property,
  );
  if (!decl || decl.type !== 'decl') throw new Error(`Missing CSS property ${property}`);
  return decl.value.trim();
}

const editable: DesignSystemSummary = {
  id: 'user:acme',
  title: 'Acme Design System',
  category: 'Custom',
  summary: 'Internal product system.',
  surface: 'web',
  source: 'user',
  status: 'draft',
  isEditable: true,
  updatedAt: '2026-05-13T03:19:00.000Z',
};

const builtIn: DesignSystemSummary = {
  id: 'linear',
  title: 'Linear',
  category: 'Productivity & SaaS',
  summary: 'Quiet issue-tracker system.',
  surface: 'web',
  source: 'built-in',
  status: 'published',
  isEditable: false,
};

vi.mock('../../src/providers/registry', async () => {
  const actual = await vi.importActual<typeof import('../../src/providers/registry')>(
    '../../src/providers/registry',
  );
  return {
    ...actual,
    fetchDesignSystems: vi.fn(async () => [editable, builtIn]),
    updateDesignSystemDraft: vi.fn(async () => ({ ...editable, title: 'Acme v2', body: '' })),
    importLocalDesignSystem: vi.fn(async () => ({
      error: { code: 'BAD_REQUEST', message: 'local project path must be absolute' },
    })),
  };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const cfg = { disabledDesignSystems: [] } as unknown as AppConfig;

describe('DesignSystemsSection rename (issue #2811)', () => {
  it('renames an editable design system through the internal component', async () => {
    render(<DesignSystemsSection cfg={cfg} setCfg={() => {}} />);

    const renameButton = await screen.findByRole('button', {
      name: /Rename Acme Design System/i,
    });
    fireEvent.click(renameButton);

    const input = screen.getByDisplayValue('Acme Design System');
    fireEvent.change(input, { target: { value: 'Acme v2' } });
    fireEvent.click(screen.getByRole('button', { name: /^Save$/ }));

    await waitFor(() => {
      expect(vi.mocked(updateDesignSystemDraft)).toHaveBeenCalledWith('user:acme', {
        title: 'Acme v2',
      }, null);
    });
  });

  it('notifies the parent after renaming a design system without changing its id', async () => {
    const onDesignSystemsChanged = vi.fn();
    render(
      <DesignSystemsSection
        cfg={cfg}
        setCfg={() => {}}
        onDesignSystemsChanged={onDesignSystemsChanged}
      />,
    );

    const renameButton = await screen.findByRole('button', {
      name: /Rename Acme Design System/i,
    });
    fireEvent.click(renameButton);

    const input = screen.getByDisplayValue('Acme Design System');
    fireEvent.change(input, { target: { value: 'Acme v2' } });
    fireEvent.click(screen.getByRole('button', { name: /^Save$/ }));

    await waitFor(() => {
      expect(onDesignSystemsChanged).toHaveBeenCalledWith('user:acme');
    });
  });

  it('keeps the rename modal open with the typed title when the update fails', async () => {
    vi.mocked(updateDesignSystemDraft).mockResolvedValueOnce(null);
    render(<DesignSystemsSection cfg={cfg} setCfg={() => {}} />);

    const renameButton = await screen.findByRole('button', {
      name: /Rename Acme Design System/i,
    });
    fireEvent.click(renameButton);

    const input = screen.getByDisplayValue('Acme Design System');
    fireEvent.change(input, { target: { value: 'Acme v2' } });
    fireEvent.click(screen.getByRole('button', { name: /^Save$/ }));

    // A failed update must not close the modal; the typed title stays for retry.
    await screen.findByText(/Rename failed/i);
    expect(screen.getByDisplayValue('Acme v2')).toBeTruthy();
  });

  it('ignores a stale rename completion when a newer rename session is open', async () => {
    const editableB: DesignSystemSummary = { ...editable, id: 'user:beta', title: 'Beta System' };
    vi.mocked(fetchDesignSystems).mockResolvedValueOnce([editable, editableB, builtIn]);
    let resolveFirst!: (value: null) => void;
    vi.mocked(updateDesignSystemDraft).mockImplementationOnce(
      () =>
        new Promise<null>((resolve) => {
          resolveFirst = resolve;
        }),
    );

    render(<DesignSystemsSection cfg={cfg} setCfg={() => {}} />);

    // Session 1: rename Acme and submit; the PATCH stays pending.
    fireEvent.click(await screen.findByRole('button', { name: /Rename Acme Design System/i }));
    fireEvent.change(screen.getByDisplayValue('Acme Design System'), { target: { value: 'Acme v2' } });
    fireEvent.click(screen.getByRole('button', { name: /^Save$/ }));

    // Cancel Acme and open a rename for Beta before the first PATCH resolves.
    fireEvent.click(screen.getByRole('button', { name: /^Cancel$/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Rename Beta System/i }));
    expect(screen.getByDisplayValue('Beta System')).toBeTruthy();

    // The stale Acme request now fails; it must not touch Beta's modal.
    resolveFirst(null);
    await Promise.resolve();
    await Promise.resolve();

    expect(screen.getByDisplayValue('Beta System')).toBeTruthy();
    expect(screen.queryByText(/Rename failed/i)).toBeNull();
  });

  it('offers no Rename for built-in (read-only) design systems', async () => {
    render(<DesignSystemsSection cfg={cfg} setCfg={() => {}} />);
    await screen.findByText('Linear');
    expect(screen.queryByRole('button', { name: /Rename Linear/i })).toBeNull();
  });

  it('localizes a BAD_REQUEST import error in a Chinese UI and keeps the raw detail secondary (issue #2686)', async () => {
    render(
      <I18nProvider initial="zh-CN">
        <DesignSystemsSection cfg={cfg} setCfg={() => {}} />
      </I18nProvider>,
    );

    fireEvent.click(await screen.findByRole('button', { name: /添加设计系统/ }));
    fireEvent.change(screen.getByPlaceholderText('/path/to/project'), {
      target: { value: 'relative/path' },
    });
    fireEvent.click(screen.getByRole('button', { name: /从项目导入/ }));

    // The primary error line is the localized string, not the daemon's
    // raw English message.
    const summary = await screen.findByText('导入失败：请求无效。请检查路径或 URL 后重试。');
    const errorBox = summary.closest('.library-install-error');
    expect(errorBox).toBeTruthy();
    expect(errorBox!.querySelector(':scope > span')).toBe(summary);

    // The raw daemon detail stays available, but only inside the
    // secondary <details> disclosure (never nested in a <p>).
    const details = errorBox!.querySelector('details');
    expect(details).toBeTruthy();
    expect(details!.closest('p')).toBeNull();
    expect(details!.textContent).toContain('local project path must be absolute');
  });

  it('localizes an INTERNAL_ERROR import error in a Chinese UI (issue #2686)', async () => {
    vi.mocked(importLocalDesignSystem).mockResolvedValueOnce({
      error: { code: 'INTERNAL_ERROR', message: 'could not allocate design system id' },
    });
    render(
      <I18nProvider initial="zh-CN">
        <DesignSystemsSection cfg={cfg} setCfg={() => {}} />
      </I18nProvider>,
    );

    fireEvent.click(await screen.findByRole('button', { name: /添加设计系统/ }));
    fireEvent.change(screen.getByPlaceholderText('/path/to/project'), {
      target: { value: '/abs/path' },
    });
    fireEvent.click(screen.getByRole('button', { name: /从项目导入/ }));

    await screen.findByText('导入失败：发生内部错误。请重试。');
    const details = document.querySelector('.library-install-error details');
    expect(details).toBeTruthy();
    expect(details!.textContent).toContain('could not allocate design system id');
  });

  it('falls back to the raw daemon message for unknown import error codes (issue #2686)', async () => {
    vi.mocked(importLocalDesignSystem).mockResolvedValueOnce({
      error: { code: 'UNRECOGNIZED_CODE', message: 'short and stout' },
    });
    render(<DesignSystemsSection cfg={cfg} setCfg={() => {}} />);

    fireEvent.click(await screen.findByRole('button', { name: /Add design system/ }));
    fireEvent.change(screen.getByPlaceholderText('/path/to/project'), {
      target: { value: '/abs/path' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Import from project/ }));

    await screen.findByText('short and stout');
    // The raw message is already the summary, so no disclosure is rendered.
    expect(document.querySelector('.library-install-error details')).toBeNull();
  });

  it('keeps segmented control columns in sync with rendered buttons', async () => {
    render(<DesignSystemsSection cfg={cfg} setCfg={() => {}} />);

    await screen.findByText('Linear');

    for (const selector of [
      '.library-install-form .library-import-source-control',
      '.library-install-form .library-import-mode-control',
    ]) {
      const control = document.querySelector(selector);
      expect(control).toBeTruthy();

      const buttonCount = control!.querySelectorAll('button').length;
      expect(buttonCount).toBeGreaterThan(0);

      const gridTemplateColumns = ruleValue(
        topLevelRuleWithProperty(selector, 'grid-template-columns'),
        'grid-template-columns',
      );
      const repeatMatch = /^repeat\((\d+),\s*auto\)$/.exec(gridTemplateColumns);

      expect(repeatMatch).toBeTruthy();
      expect(Number(repeatMatch![1])).toBe(buttonCount);
    }
  });
});

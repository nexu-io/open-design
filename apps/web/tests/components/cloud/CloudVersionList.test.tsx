// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CloudVersionList } from '../../../src/components/cloud/CloudVersionList';
import { I18nProvider } from '../../../src/i18n';
import type { DesignVersionRecord } from '../../../src/providers/design-cloud-client';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const row: DesignVersionRecord = {
  version_id: 'v4', project_id: 'p', shelf_revision: '4', source: 'manual',
  label: 'Hero', summary: 'index.html', restored_from_version_id: null, request_id: null,
  created_by_member_id: 'dollgnu0tvwcp4h2pfy1riz3', created_by_app_user_id: 'user4',
  files_manifest: [], created_at: '2026-12-18T09:32:47Z',
};
const sources = ['manual', 'visual', 'restore', 'agent', 'init', 'fork', 'import'] as const;
const props = { history: [row], versionId: 'v4', disabled: false, onSelect: vi.fn() };

it.each([
  ['zh-CN', ['代码保存', '可视化编辑', '版本回退', 'AI 编辑', '初始版本', '复制', '导入']],
  ['en', ['Code save', 'Visual edit', 'Restored', 'AI edit', 'Initial', 'Copy', 'Import']],
] as const)('labels all sources in %s and formats local time with seconds on hover', (locale, labels) => {
  const history = sources.map((source, i) => ({ ...row, source, version_id: String(i), shelf_revision: String(i) }));
  render(<I18nProvider initial={locale}><CloudVersionList {...props} history={history} /></I18nProvider>);
  const date = new Date(row.created_at);
  screen.getAllByRole('button').forEach((button, i) => {
    expect(button.textContent).toContain(labels[i]);
    expect(button.textContent).toContain('Hero');
    expect(button.textContent).not.toContain('index.html');
    const time = button.querySelector('time')!;
    expect(time.dateTime).toBe(row.created_at);
    expect(time.textContent).toContain(date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }));
    expect(time.title).toContain('2026');
    expect(time.title).toContain(date.toLocaleTimeString(locale, { hourCycle: 'h23' }));
  });
});

it('prefers the version name, then the signed project author, self, or a short member label', () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 503 })));
  const history = [
    { ...row, created_by_display_name: '  林夕  ' },
    { ...row, version_id: 'v3', created_by_display_name: ' ' },
    { ...row, version_id: 'v2', created_by_member_id: 'me', created_by_display_name: null },
    { ...row, version_id: 'v1', created_by_member_id: 'missing-member-2814', created_at: 'invalid', label: '' },
  ];
  render(<I18nProvider initial="zh-CN"><CloudVersionList {...props} history={history} memberId="me"
    authors={[{ authorMemberId: row.created_by_member_id, authorDisplayName: '阿青' },
      { authorMemberId: 'missing-member-2814', authorDisplayName: 'missing-member-2814' }]} /></I18nProvider>);
  const buttons = screen.getAllByRole('button');
  for (const [i, name] of ['林夕', '阿青', '你', '成员 · 2814'].entries()) {
    expect(buttons[i]?.textContent).toContain(name);
  }
  expect(buttons[3]?.textContent).toContain('index.html');
  expect(buttons[3]?.querySelector('time')).toBeNull();
  expect(document.body.textContent).not.toMatch(/Invalid Date|missing-member|dollgnu|user4/);
});

it('selects the exact row, follows the preview and blocks clicks while disabled', () => {
  const previous = { ...row, shelf_revision: '3', version_id: 'v3' };
  const history = [row, previous];
  const view = (versionId: string, disabled: boolean) => <I18nProvider initial="en">
    <CloudVersionList {...props} history={history} versionId={versionId} disabled={disabled} />
  </I18nProvider>;
  const { rerender } = render(view('v4', false));
  const current = screen.getByRole('button', { name: /Version 4/, current: true });
  const other = screen.getByRole('button', { name: /Version 3/, current: false });
  fireEvent.click(other);
  expect(props.onSelect).toHaveBeenCalledWith(previous);
  rerender(view('v3', true));
  expect(other.getAttribute('aria-current')).toBe('true');
  expect(current.getAttribute('aria-current')).toBe('false');
  fireEvent.click(current);
  expect(props.onSelect).toHaveBeenCalledTimes(1);
});

it('resolves a previous membership by account, without relabelling another author', async () => {
  const fetcher = vi.fn().mockResolvedValue(Response.json({ loggedIn: true, user: { id: 'user4', name: 'Nora' } }));
  vi.stubGlobal('fetch', fetcher);
  const history = [row, { ...row, version_id: 'v1', created_by_app_user_id: 'other', created_by_member_id: 'other-8172' }];
  render(<I18nProvider initial="en"><CloudVersionList {...props} history={history} memberId="new" /></I18nProvider>);
  expect(await screen.findByText('Nora')).toBeTruthy();
  expect(screen.getByText('Member · 8172')).toBeTruthy();
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it('keeps loading and empty states distinct and skips the profile for named versions', () => {
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  const view = (history?: DesignVersionRecord[]) => <I18nProvider initial="zh-CN">
    <CloudVersionList {...props} history={history} memberId="me" />
  </I18nProvider>;
  const { rerender } = render(view());
  expect(screen.getByText(/正在加载版本/)).toBeTruthy();
  rerender(view([]));
  expect(screen.getByText(/暂无版本/)).toBeTruthy();
  rerender(view([{ ...row, created_by_display_name: 'Lin' }]));
  expect(screen.getByText('Lin')).toBeTruthy();
  expect(fetcher).not.toHaveBeenCalled();
});

// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { HtmlCommunityItem } from '../../../../shared/html-community';
import { htmlCommunityClient } from '../html-community/htmlCommunityClient';
import { I18nProvider } from '../../i18n/I18n';
import { isLiveCloudPublication, ProfilePublicationList } from './ProfilePublicationList';

const uploaded = { snapshotRevision: 'first', entryPath: 'index.html', preflight: { ok: true, warnings: [], autoScore: 90, checkedAt: 1, fileCount: 1, totalBytes: 9 } };

function publication(moderationStatus: HtmlCommunityItem['moderationStatus'], submit = vi.fn(), overrides: Partial<HtmlCommunityItem> = {}) {
  const item = {
    id: 'sub-garden', title: 'Garden', category: 'web-apps', deploymentMode: 'cloud',
    visibility: 'private', moderationStatus, moderationReason: 'Review decision', updatedAt: Date.now(),
    shareUrl: 'https://share.example.test/garden', stats: { views: 1, plays: 0, likes: 0 },
    ...overrides,
  } as HtmlCommunityItem;
  const noop = vi.fn();
  return (
    <I18nProvider locale="en">
      <ProfilePublicationList tab="links" loading={false} items={[item]} busyId={null} copiedId={null}
        onOpenUpload={noop} onOpenHtmlCommunity={noop} onOpenDetail={noop} onCopyShareUrl={noop}
        onShowQr={noop} onUpdateVersion={noop} onToggleShareShell={noop} onSubmitCommunity={submit}
        onWithdraw={noop} onDelete={noop} onRemixItem={noop} />
    </I18nProvider>
  );
}

it('shows the takedown and review note without a dead link or forbidden owner actions', () => {
  const blocked = renderToStaticMarkup(publication('taken_down'));
  expect(blocked).toContain('Taken down');
  expect(blocked).toContain('Review decision');
  expect(blocked).not.toMatch(/Link only|share\.example|<button|More actions|Cloud Link/);
  const active = renderToStaticMarkup(publication('none'));
  expect(active).toContain('Link only');
  expect(active).toContain('More actions');
  expect(active).toContain('share.example');
});

it('requires explicit consent before making a private submission public', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const submit = vi.fn();
  const click = async (label: string) => {
    const node = [...document.querySelectorAll<HTMLElement>('button,[role="menuitem"]')]
      .find(el => el.textContent?.trim() === label || el.getAttribute('aria-label') === label);
    expect(node, label).toBeTruthy();
    await act(async () => node!.click());
  };
  try {
    await act(async () => root.render(publication('none', submit)));
    for (const decision of ['Cancel', 'Make public and submit']) {
      await click('More actions');
      await click('Submit to Community');
      expect(submit).not.toHaveBeenCalled();
      await click(decision);
    }
    expect(submit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 'sub-garden' }));
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('excludes taken-down works from the live cloud filter', () => {
  const item = { deploymentMode: 'cloud', moderationStatus: 'taken_down' } as HtmlCommunityItem;
  expect(isLiveCloudPublication(item)).toBe(false);
  expect(isLiveCloudPublication({ ...item, moderationStatus: 'approved' })).toBe(true);
});

it('opens a private publication from its card and closes the blank tab on failure', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const tab = { close: vi.fn(), location: { replace: vi.fn() } };
  const url = 'https://preview.example.org/html-review#example';
  vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
  const issue = vi.spyOn(htmlCommunityClient, 'createAuthorPreview')
    .mockResolvedValueOnce({ url }).mockRejectedValueOnce(new Error('Unavailable'));
  try {
    await act(async () => root.render(publication('none', vi.fn(), uploaded)));
    expect(host.textContent).not.toContain('share.example');
    const card = host.querySelector<HTMLButtonElement>('button.om-profile-card-main')!;
    await act(async () => card.click());
    expect(issue).toHaveBeenCalledWith('sub-garden');
    expect(tab.location.replace).toHaveBeenCalledWith(url);
    await act(async () => card.click());
    expect(tab.close).toHaveBeenCalledOnce();
    expect(document.body.textContent).toContain('Private preview unavailable.');
    expect(host.querySelector('.om-profile-link-card')!.textContent).not.toContain('Private preview unavailable.');
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it('keeps the original link on a private submission without uploaded files', () => {
  for (const snapshot of [{}, { ...uploaded, preflight: { ...uploaded.preflight, fileCount: 0 } }]) {
    const host = document.createElement('div');
    host.innerHTML = renderToStaticMarkup(publication('none', vi.fn(), snapshot));
    expect(host.querySelector<HTMLAnchorElement>('a.om-profile-card-main')?.href).toBe('https://share.example.test/garden');
  }
});

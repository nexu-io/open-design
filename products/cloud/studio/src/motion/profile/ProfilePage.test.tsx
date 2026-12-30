// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { HtmlUserProfileResponse } from '../../../../shared/html-community';
import { I18nProvider } from '../../i18n/I18n';
import { translate } from '../../i18n/messages';
import { HtmlCommunityApiError, htmlCommunityClient } from '../html-community/htmlCommunityClient';
import { ProfilePage } from './ProfilePage';

const profile: HtmlUserProfileResponse = {
  account: { signedIn: true, name: 'Orbit' },
  profile: {
    viewerId: 'author', displayName: 'Orbit', handle: 'orbit', bio: '', updatedAt: 1,
    likedIds: [], bookmarkedIds: [], notInterestedIds: [], reactions: {}, engagements: [],
    follows: { authors: [], categories: [], topics: [] },
  },
  publications: [], savedItems: [], likedItems: [],
  metrics: {
    publishedCount: 0, cloudLiveCount: 0, approvedCommunityCount: 0, pendingReviewCount: 0,
    totalViews: 0, totalLikes: 0, totalRemixes: 0, totalComments: 0,
  },
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function mount(onNotify = vi.fn()) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.createElement('div');
  const root = createRoot(container);
  await act(async () => root.render(<I18nProvider initialLocale="zh-CN">
    <ProfilePage onNotify={onNotify} onOpenHtmlCommunity={() => {}} onRemixItem={() => {}} />
  </I18nProvider>));
  return { container, cleanup: () => act(async () => root.unmount()) };
}

it('shows translated review filters in the profile', async () => {
  vi.spyOn(htmlCommunityClient, 'fetchProfile').mockResolvedValue(profile);
  const { container, cleanup } = await mount();
  try {
    expect(container.querySelector('.om-profile-filters')?.textContent).toContain('等待审核');
    for (const locale of ['zh-CN', 'ja', 'ko', 'de', 'fr', 'ru', 'es', 'pt-BR', 'it', 'tr'] as const) {
      for (const key of ['Pending review', 'Could not load your profile.']) {
        expect(translate(locale, key)).not.toBe(key);
      }
    }
  } finally { await cleanup(); }
});

it('offers a retry instead of account details when a profile request fails', async () => {
  const load = vi.spyOn(htmlCommunityClient, 'fetchProfile')
    .mockRejectedValueOnce(new HtmlCommunityApiError('Unavailable', 502, 'UNAVAILABLE'))
    .mockResolvedValue(profile);
  const { container, cleanup } = await mount();
  try {
    const error = container.querySelector('[role="alert"]');
    expect(error?.textContent).toContain('无法加载个人主页');
    expect(container.querySelector('.om-profile-toolbar')).toBeNull();
    expect(container.textContent).not.toContain('登录');
    const retry = error?.querySelector('button');
    expect(retry?.textContent).toContain('重试');
    await act(async () => retry!.click());
    expect(load).toHaveBeenCalledTimes(2);
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.querySelector<HTMLInputElement>('.om-profile-name-input')?.value).toBe('Orbit');
  } finally { await cleanup(); }
});

it('submits the displayed publication version and asks for a refresh on conflict', async () => {
  const list = await import('./ProfilePublicationList');
  const renderList = vi.spyOn(list, 'ProfilePublicationList').mockReturnValue(<></>);
  const submit = vi.spyOn(htmlCommunityClient, 'submitExisting')
    .mockRejectedValue(new HtmlCommunityApiError('Server message', 409, 'SUBMISSION_CHANGED'));
  vi.spyOn(htmlCommunityClient, 'fetchProfile').mockResolvedValue(profile);
  const notify = vi.fn();
  const { cleanup } = await mount(notify);
  try {
    const item = { id: 'sub-orbit', title: 'Orbit', snapshotRevision: 'first', updatedAt: 123 } as HtmlUserProfileResponse['publications'][number];
    await act(async () => { renderList.mock.calls.at(-1)![0].onSubmitCommunity(item); });
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({ snapshotRevision: 'first', updatedAt: 123 }));
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('刷新'), 'error');
    for (const locale of ['zh-CN', 'ja', 'ko', 'de', 'fr', 'ru', 'es', 'pt-BR', 'it', 'tr'] as const) {
      const key = 'This work has changed. Refresh the page and check the latest version before submitting.';
      expect(translate(locale, key)).not.toBe(key);
    }
  } finally { await cleanup(); }
});

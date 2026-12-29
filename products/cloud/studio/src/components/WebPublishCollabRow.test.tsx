// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import type { CloudAccountSummary } from '../motion/cloudAccountTypes';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { cleanupMounted, mountHost } from './ui/mountHost.testHelpers';
import { WebPublishCollabRow } from './WebPublishCollabRow';

function makeAccount(overrides: Partial<CloudAccountSummary> = {}): CloudAccountSummary {
  return {
    state: 'signed-in',
    consoleUrl: 'https://account.example.test',
    activeWorkspace: {
      id: 'ws-1',
      slug: 'personal',
      name: 'Personal',
      role: 'owner',
      externalWorkspaceId: 'ext-ws-1',
    },
    ...overrides,
  };
}

describe('WebPublishCollabRow', () => {
  afterEach(() => {
    cleanupMounted();
    setCachedCloudDisklessMode(null);
    vi.restoreAllMocks();
  });

  it('hides in non-cloud local mode and when activeWorkspace is absent', () => {
    setCachedCloudDisklessMode(false);
    mountHost(
      <I18nProvider initialLocale="en">
        <WebPublishCollabRow account={makeAccount()} workId="w-1" studio="design" workType="design" />
      </I18nProvider>,
    );
    expect(document.querySelector('[data-testid="web-publish-invite-row"]')).toBeNull();

    cleanupMounted();
    setCachedCloudDisklessMode(true);
    mountHost(
      <I18nProvider initialLocale="en">
        <WebPublishCollabRow account={makeAccount({ activeWorkspace: null })} workId="w-1" studio="design" workType="design" />
      </I18nProvider>,
    );
    expect(document.querySelector('[data-testid="web-publish-invite-row"]')).toBeNull();
  });

  it('renders for solo hosted workspaces, hides when memberCount >= 2, and opens the invite URL', () => {
    setCachedCloudDisklessMode(true);
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(null);

    mountHost(
      <I18nProvider initialLocale="en">
        <WebPublishCollabRow account={makeAccount()} workId="w-1" studio="design" workType="design" />
      </I18nProvider>,
    );
    const row = document.querySelector('[data-testid="web-publish-invite-row"]');
    expect(row).not.toBeNull();
    const button = row!.querySelector('button')!;
    act(() => button.click());
    expect(openSpy).toHaveBeenCalledWith(
      'https://account.example.test/team?workspaceId=ext-ws-1&invite=auto&workspaceScope=invite&source=publish_popover',
      '_blank',
      'noopener,noreferrer',
    );

    cleanupMounted();
    openSpy.mockClear();
    mountHost(
      <I18nProvider initialLocale="en">
        <WebPublishCollabRow account={makeAccount()} workId="w-1" studio="design" workType="design" copied />
      </I18nProvider>,
    );
    const highlighted = document.querySelector('[data-testid="web-publish-invite-row"]');
    expect(highlighted?.getAttribute('data-highlighted')).toBe('true');
    act(() => highlighted!.querySelector('button')!.click());
    expect(openSpy).toHaveBeenCalledWith(
      'https://account.example.test/team?workspaceId=ext-ws-1&invite=auto&workspaceScope=invite&source=publish_copied',
      '_blank',
      'noopener,noreferrer',
    );

    cleanupMounted();
    mountHost(
      <I18nProvider initialLocale="en">
        <WebPublishCollabRow
          account={makeAccount({
            activeWorkspace: {
              id: 'ws-1',
              slug: 'team',
              name: 'Team',
              role: 'owner',
              externalWorkspaceId: 'ext-ws-1',
              memberCount: 2,
            },
          })}
          workId="w-1"
          studio="design"
          workType="design"
        />
      </I18nProvider>,
    );
    expect(document.querySelector('[data-testid="web-publish-invite-row"]')).toBeNull();
  });

  it('stays hidden when suppressed by a higher-priority commercial upsell in the same popover', () => {
    setCachedCloudDisklessMode(true);
    mountHost(
      <I18nProvider initialLocale="en">
        <WebPublishCollabRow
          account={makeAccount({ plan: 'free' })}
          workId="w-1"
          studio="design"
          workType="design"
          suppressed
        />
      </I18nProvider>,
    );
    expect(document.querySelector('[data-testid="web-publish-invite-row"]')).toBeNull();
  });
});

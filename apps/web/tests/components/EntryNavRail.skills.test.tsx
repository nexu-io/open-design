// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EntryNavRail } from '../../src/components/EntryNavRail';
import { I18nProvider, type Locale } from '../../src/i18n';
import { workspaceContextFixture } from '../helpers/workspace-context';

afterEach(cleanup);

function renderRail(workspaceType: 'personal' | 'team' | null, locale: Locale = 'en') {
  const onOpenSkills = vi.fn();
  const context = workspaceType && workspaceContextFixture({
    workspaceType,
    workspaceId: 'workspace',
    workspaceMemberId: 'member',
  });
  render(
    <I18nProvider initial={locale}>
      <EntryNavRail
        view="home"
        onViewChange={vi.fn()}
        onNewProject={vi.fn()}
        onOpenSkills={onOpenSkills}
        open
        context={context}
      />
    </I18nProvider>,
  );
  return onOpenSkills;
}

describe('EntryNavRail Skills shortcut', () => {
  it.each([['zh-CN', '技能'], ['ar', 'المهارات']] as const)(
    'uses the localized tab label for the button and its accessible name in %s',
    (locale, label) => {
      const onOpenSkills = renderRail('personal', locale);
      const button = screen.getByRole('button', { name: label });
      expect(button.textContent).toBe(label);
      fireEvent.click(button);
      expect(onOpenSkills).toHaveBeenCalledOnce();
    },
  );

  it.each(['team', null] as const)('keeps the %s workspace rail unchanged', (workspaceType) => {
    renderRail(workspaceType);
    expect(screen.queryByTestId('entry-nav-skills')).toBeNull();
  });
});

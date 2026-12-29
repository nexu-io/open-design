import type { ReactNode } from 'react';
import { Button } from 'open-design-ui/button';
import type { Translate } from '../i18n/I18n';
import { initializeWorkspaceHistory, workspaceHistoryIndex, writeWorkspaceHistory } from '../utils/workspaceHistory';
import { resolveStudioEntryPatch } from './studioEntryRouting';
import { workspacePageHref, type WorkspacePagePatch } from './workspacePageRouting';

export function navigateToStudioEntry(patch: WorkspacePagePatch | null) {
  if (!patch) return;
  const target = new URL(workspacePageHref(location.href, patch), location.href);
  initializeWorkspaceHistory();
  const index = workspaceHistoryIndex();
  writeWorkspaceHistory(target, false, {
    page: index === null ? null : { href: location.href, index },
    settings: null,
    selectedAgentMode: patch.selectedAgentMode ?? null,
  });
}

export function TvProjectsEmptyState({
  icon,
  filtered,
  opentvCloudEnabled,
  t,
}: {
  icon: ReactNode;
  filtered: boolean;
  opentvCloudEnabled: boolean;
  t: Translate;
}) {
  return (
    <div className="om-empty om-asset-empty">
      {icon}
      <h2 className="om-subtitle">
        {filtered
          ? t('No matching Short Drama projects')
          : t('No Short Drama projects yet')}
      </h2>
      {!filtered && (
        <Button
          size="sm"
          variant="primary"
          onClick={() => navigateToStudioEntry(
            resolveStudioEntryPatch('tv', {
              cloudDiskless: false,
              designStudioEnabled: false,
              opendesignCloudEnabled: false,
              gameStudioEnabled: false,
              opentvCloudEnabled,
              openAdsEnabled: false,
            }),
          )}
        >
          {t('Create in Short Drama Studio')}
        </Button>
      )}
    </div>
  );
}

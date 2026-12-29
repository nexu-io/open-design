import { Button } from 'open-design-ui/button';
import { useSyncExternalStore } from 'react';
import { useI18n } from '../i18n/I18n';
import { getLastSavedStudioProjectId, subscribeStudioSaves } from '../utils/studioSaveState';
import { reportCreativeClick } from './exploreTracking';
import { useWorkspaceChrome } from './WorkspaceChromeContext';
import type { SavedProject } from './useWorkspace';
import { RiArrowRightLine } from 'open-design-ui/icons';

const isSample = (project: SavedProject) =>
  project.id === 'project' && project.titleKey === 'OpenMotion Sample Video';

function resumeTarget(projects: SavedProject[], savedId: string | null, activeId: string | null) {
  const own = projects.filter(project => !isSample(project));
  if (!own.length) return projects.find(isSample);
  const saved = own.find(project => project.id === savedId);
  if (saved) return saved;
  // For projects without observed edit history, prefer the latest visit and use
  // the active project to break ties in older catalogs that lack timestamps.
  const time = (project: SavedProject) => project.openedAt ?? project.createdAt ?? 0;
  return own.reduce((latest, project) =>
    time(project) > time(latest) || (time(project) === time(latest) && project.id === activeId)
      ? project : latest);
}

export function MotionEditorLink({ onOpen, disabled, legacy = false }: {
  onOpen: (projectId: string) => void;
  disabled: boolean;
  legacy?: boolean;
}) {
  const { t } = useI18n();
  const { workspace, guestMode, startGuestSignIn } = useWorkspaceChrome();
  const savedId = useSyncExternalStore(subscribeStudioSaves, getLastSavedStudioProjectId);
  const target = guestMode ? undefined : resumeTarget(workspace.projects, savedId, workspace.status?.projectId ?? workspace.activeProjectId);
  if (!target && !(guestMode && startGuestSignIn)) return null;

  const label = !target ? t('Open Motion Editor')
    : isSample(target) ? t('Edit sample') : t('Continue editing “{title}”', { title: target.title });
  return (
    <div className={legacy ? 'om-motion-hero-actions' : 'om-sa-motion-landing-actions'}>
      <Button
        variant="plain"
        type="button"
        className={legacy ? 'om-home-link max-w-full' : 'om-sa-motion-landing-link max-w-full'}
        disabled={disabled}
        onClick={() => {
          reportCreativeClick('creative_studio', 'studio_bar', 'open_editor', { studio: 'motion' });
          if (target) onOpen(target.id);
          else startGuestSignIn?.({ action: 'open_editor' });
        }}
      >
        <span className="truncate">{label}</span>
        <RiArrowRightLine size={14} />
      </Button>
    </div>
  );
}

import { Button } from 'open-design-ui/button';
import { RiArrowGoBackLine, RiCheckLine, RiDeleteBinLine, RiLayout2Line, RiMoreLine } from 'open-design-ui/icons';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { designPreviewHref, type DesignProject } from '../../../shared/design-project';
import { Menu, MenuItem, MenuSeparator } from '../components/ui/Menu';
import { designClient } from '../design/designClient';
import { ScaledPreviewThumb } from '../design/ScaledPreviewThumb';
import { useI18n, type Translate } from '../i18n/I18n';
import { isKnownCloudGuest } from '../utils/cloudRuntime';
import {
  designScenarioLabel,
  formatRelativeTime,
  MotionProjectThumb,
  useWorkspaceScopeVersion,
  type AssetCardSize,
  type StudioProjectSelection,
} from './StudioProjectsSection';
import { getPrivateSwrIdentity, subscribePrivateCacheInvalidation } from './swrCache';
import { motionApi, type ProjectCatalog, type SavedProject } from './useWorkspace';

function useTrashedProjectsList<T>(
  active: boolean,
  workspaceKey: string,
  loader: () => Promise<T[]>,
) {
  const scopeVersion = useWorkspaceScopeVersion(workspaceKey);
  const [state, setState] = useState<{ scopeVersion: number; projects: T[] }>({
    scopeVersion,
    projects: [],
  });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => subscribePrivateCacheInvalidation(() => {
    setState(current => ({ scopeVersion: current.scopeVersion, projects: [] }));
    if (getPrivateSwrIdentity()) setAttempt(v => v + 1);
  }), []);
  useEffect(() => {
    setState(current => (
      current.scopeVersion === scopeVersion ? current : { scopeVersion, projects: [] }
    ));
  }, [scopeVersion]);
  useEffect(() => {
    if (!active || isKnownCloudGuest()) {
      setState({ scopeVersion, projects: [] });
      return;
    }
    let cancelled = false;
    void loader()
      .then(list => {
        if (!cancelled) setState({ scopeVersion, projects: list });
      })
      .catch(() => {
        if (!cancelled) setState({ scopeVersion, projects: [] });
      });
    return () => { cancelled = true; };
  }, [active, attempt, loader, scopeVersion]);
  return {
    projects: state.scopeVersion === scopeVersion ? state.projects : [],
    refresh: useCallback(() => setAttempt(v => v + 1), []),
  };
}

const loadTrashedDesignProjects = async (): Promise<DesignProject[]> => {
  const res = await designClient.listProjects({ trashed: true });
  return Array.isArray(res.projects) ? res.projects : [];
};

const loadTrashedMotionProjects = async (): Promise<SavedProject[]> => {
  const data = await motionApi<ProjectCatalog & { trashedProjects?: SavedProject[] }>('/projects', {
    suppressAuthRecovery: true,
  });
  if (Array.isArray(data?.trashedProjects)) return data.trashedProjects;
  return Array.isArray(data?.projects) ? data.projects.filter(item => Boolean(item.trashedAt)) : [];
};

export function useTrashedDesignProjects(active: boolean, workspaceKey = '') {
  return useTrashedProjectsList(active, workspaceKey, loadTrashedDesignProjects);
}

export function useTrashedMotionProjects(active: boolean, workspaceKey = '') {
  return useTrashedProjectsList(active, workspaceKey, loadTrashedMotionProjects);
}

function TrashedProjectCardMenu({
  onRestore,
  onDeletePermanently,
  t,
}: {
  onRestore: () => void;
  onDeletePermanently: () => void;
  t: Translate;
}) {
  return (
    <Menu
      modal={false}
      side="bottom"
      align="end"
      aria-label={t('More actions')}
      className="om-selection-panel om-menu-panel"
      trigger={
        <Button
          size="sm"
          variant="plain"
          type="button"
          className="om-project-card-more"
          aria-label={t('More actions')}
          onClick={event => event.stopPropagation()}
        >
          <RiMoreLine size={16} />
        </Button>
      }
    >
      <MenuItem onClick={onRestore}>
        <span className="om-menu-label">
          <RiArrowGoBackLine size={15} />
          {t('Restore')}
        </span>
      </MenuItem>
      <MenuSeparator />
      <MenuItem tone="danger" onClick={onDeletePermanently}>
        <span className="om-menu-label">
          <RiDeleteBinLine size={15} />
          {t('Delete permanently')}
        </span>
      </MenuItem>
    </Menu>
  );
}

function TrashedProjectCardsSection<T extends { id: string; title: string }>({
  projects,
  ariaLabel,
  heading,
  cardSize = 'md',
  readOnly = false,
  selection,
  onQuickToggleSelect,
  onRestore,
  onDeletePermanently,
  renderPreview,
  getSubtitle,
  getTypePill,
}: {
  projects: T[];
  ariaLabel: string;
  heading: string;
  cardSize?: AssetCardSize;
  readOnly?: boolean;
  selection?: StudioProjectSelection;
  onQuickToggleSelect?: (projectId: string) => void;
  onRestore: (project: T) => void;
  onDeletePermanently: (project: T) => void;
  renderPreview: (project: T) => ReactNode;
  getSubtitle: (project: T) => string;
  getTypePill: (project: T) => string;
}) {
  const { t } = useI18n();
  if (!projects.length) return null;
  const selecting = Boolean(selection?.active);
  const canSelect = !readOnly && Boolean(selection || onQuickToggleSelect);
  return (
    <section className="om-trashed-design-section" aria-label={ariaLabel}>
      <h2 className="om-subtitle">{heading}</h2>
      <div className="om-asset-grid" data-card-size={cardSize} role="list">
        {projects.map(project => {
          const isSelected = Boolean(selection?.isSelected(project.id));
          const toggleSelect = () => {
            if (!canSelect) return;
            if (selecting && selection) selection.onToggle(project.id);
            else if (onQuickToggleSelect) onQuickToggleSelect(project.id);
            else selection?.onToggle(project.id);
          };
          return (
            <div
              key={project.id}
              className="om-asset-tile om-card"
              role="listitem"
              data-project-card=""
              data-selectable={canSelect ? 'true' : undefined}
              data-selected={isSelected ? 'true' : undefined}
            >
              <Button
                variant="plain"
                className="om-nav-item om-asset-open"
                aria-label={project.title}
                aria-pressed={canSelect ? isSelected : undefined}
                onClick={toggleSelect}
              >
                {renderPreview(project)}
                <span className="om-asset-tile-caption">
                  <strong title={project.title}>{project.title}</strong>
                  <span className="om-muted">{getSubtitle(project)}</span>
                  <span className="om-asset-tile-meta">
                    <span className="om-asset-type-pill">{getTypePill(project)}</span>
                  </span>
                </span>
              </Button>
              {canSelect && (
                <Button
                  variant="plain"
                  type="button"
                  className="om-asset-hover-check"
                  data-checked={isSelected ? 'true' : undefined}
                  data-always-visible={selecting || isSelected ? 'true' : undefined}
                  aria-label={isSelected ? t('Deselect asset') : t('Select asset')}
                  aria-pressed={isSelected}
                  onClick={event => {
                    event.stopPropagation();
                    toggleSelect();
                  }}
                >
                  {isSelected && <RiCheckLine size={13} />}
                </Button>
              )}
              {!readOnly && !selecting && (
                <TrashedProjectCardMenu
                  onRestore={() => onRestore(project)}
                  onDeletePermanently={() => onDeletePermanently(project)}
                  t={t}
                />
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function TrashedDesignProjectsSection({
  projects,
  cardSize = 'md',
  readOnly = false,
  selection,
  onQuickToggleSelect,
  onRestore,
  onDeletePermanently,
}: {
  projects: DesignProject[];
  cardSize?: AssetCardSize;
  readOnly?: boolean;
  selection?: StudioProjectSelection;
  onQuickToggleSelect?: (projectId: string) => void;
  onRestore: (project: DesignProject) => void;
  onDeletePermanently: (project: DesignProject) => void;
}) {
  const { t } = useI18n();
  return (
    <TrashedProjectCardsSection
      projects={projects}
      ariaLabel={t('Deleted design projects')}
      heading={t('Deleted design projects ({count})', { count: projects.length })}
      cardSize={cardSize}
      readOnly={readOnly}
      selection={selection}
      onQuickToggleSelect={onQuickToggleSelect}
      onRestore={onRestore}
      onDeletePermanently={onDeletePermanently}
      renderPreview={project => {
        const previewSrc = designPreviewHref(project, project.entry);
        return (
          <span className="om-asset-preview om-media-surface" data-kind="design">
            {previewSrc ? (
              <ScaledPreviewThumb
                src={previewSrc}
                title={project.title}
                active
                viewport={project.scenario === 'deck' ? { width: 1280, height: 720 } : undefined}
                className="om-asset-design-thumb"
              />
            ) : (
              <RiLayout2Line size={30} />
            )}
          </span>
        );
      }}
      getSubtitle={project => {
        const timeLabel = formatRelativeTime(project.trashedAt ?? project.updatedAt ?? project.createdAt, t);
        return `${t('Design Studio')}${timeLabel ? ` · ${timeLabel}` : ''}`;
      }}
      getTypePill={project => `# ${designScenarioLabel(project.scenario, t)}`}
    />
  );
}

export function TrashedMotionProjectsSection({
  projects,
  cardSize = 'md',
  readOnly = false,
  selection,
  onQuickToggleSelect,
  onRestore,
  onDeletePermanently,
}: {
  projects: SavedProject[];
  cardSize?: AssetCardSize;
  readOnly?: boolean;
  selection?: StudioProjectSelection;
  onQuickToggleSelect?: (projectId: string) => void;
  onRestore: (project: SavedProject) => void;
  onDeletePermanently: (project: SavedProject) => void;
}) {
  const { t } = useI18n();
  return (
    <TrashedProjectCardsSection
      projects={projects}
      ariaLabel={t('Deleted Motion projects')}
      heading={t('Deleted Motion projects ({count})', { count: projects.length })}
      cardSize={cardSize}
      readOnly={readOnly}
      selection={selection}
      onQuickToggleSelect={onQuickToggleSelect}
      onRestore={onRestore}
      onDeletePermanently={onDeletePermanently}
      renderPreview={project => <MotionProjectThumb project={project} isTeamWorkspace={false} active />}
      getSubtitle={project => {
        const timeLabel = formatRelativeTime(project.trashedAt ?? project.openedAt ?? project.createdAt, t);
        return `Motion Studio${timeLabel ? ` · ${timeLabel}` : ''}`;
      }}
      getTypePill={() => '# Motion'}
    />
  );
}

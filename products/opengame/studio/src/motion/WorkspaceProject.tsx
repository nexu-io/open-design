import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { Tooltip } from "../components/ui/Tooltip";
import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n/I18n';
import { useWorkspaceChrome } from './WorkspaceFrame';
import { reportEdit } from './editorTracking';
import { SettingsDialog } from './settingsPrimitives';
import type { RenameConflictInfo } from './useWorkspace';

export function WorkspaceProject() {
  const { t } = useI18n();
  const { workspace, switchingDisabled } = useWorkspaceChrome();
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState('');
  const [conflict, setConflict] = useState<RenameConflictInfo | null>(null);
  const [resolving, setResolving] = useState(false);
  const project = workspace.projects.find(item => item.id === workspace.status?.projectId);
  const agentLocked = Boolean(
    workspace.status?.activeAgentTurn && (!project || workspace.status.projectId === project.id),
  );
  const inputRef = useRef<HTMLInputElement>(null);
  const editingRef = useRef(false);
  const savingRef = useRef(false);
  const resolvingRef = useRef(false);
  const expectedTitleRef = useRef<string | undefined>(undefined);
  const displayedTitle = !agentLocked && (editing || conflict) ? conflict?.localTitle ?? title : project?.title || '';
  const finishEditing = () => {
    editingRef.current = false;
    expectedTitleRef.current = undefined;
    setEditing(false);
    setConflict(null);
  };

  useEffect(() => {
    if (conflict && project && conflict.projectId !== project.id) {
      finishEditing();
    }
  }, [conflict, project]);

  useEffect(() => {
    if (!agentLocked) return;
    // Discard an ordinary unfinished rename, but keep a genuine title conflict for an explicit choice.
    if (!conflict && editingRef.current) finishEditing();
    if (document.activeElement === inputRef.current) inputRef.current?.blur();
  }, [agentLocked, conflict]);

  const saveTitle = async () => {
    if (!editingRef.current || savingRef.current || conflict) return;
    if (agentLocked) { finishEditing(); return; }
    const nextTitle = title.trim() || t('Untitled');
    if (!project || nextTitle === project.title) { finishEditing(); return; }
    const expectedTitle = expectedTitleRef.current ?? project.persistedTitle ?? project.title;
    savingRef.current = true;
    try {
      // The committed rename, not each keystroke; the title itself is never reported.
      const renamed = Boolean(await workspace.rename(project.id, nextTitle, {
        expectedTitle,
        suppressConflictError: true,
        onAgentActive: finishEditing,
        onConflict: info => {
          // A title conflict may arrive after the status poll cancelled inline editing.
          // Keep its draft and original comparison title until the user makes a choice.
          editingRef.current = true;
          expectedTitleRef.current = expectedTitle;
          setTitle(nextTitle);
          setEditing(true);
          setConflict(info ?? {
            projectId: project.id,
            localTitle: nextTitle,
            cloudTitle: null,
            expectedTitle,
          });
        },
      }));
      reportEdit('project_rename', 'header', renamed, project.id);
      if (renamed) finishEditing();
    }
    finally { savingRef.current = false; }
  };

  const refreshedProjectTitle = project?.persistedTitle ?? project?.title ?? '';
  const resolvedCloudTitle = conflict
    ? (conflict.cloudTitle ?? (refreshedProjectTitle && refreshedProjectTitle !== conflict.expectedTitle ? refreshedProjectTitle : ''))
    : '';
  const hasKnownCloudTitle = Boolean(conflict && resolvedCloudTitle);

  const handleUseCloud = () => {
    if (resolvingRef.current || !hasKnownCloudTitle) return;
    workspace.clearError?.();
    finishEditing();
  };

  const handleKeepLocal = async () => {
    if (!conflict || !hasKnownCloudTitle || resolvingRef.current || agentLocked) return;
    resolvingRef.current = true;
    setResolving(true);
    try {
      const renamed = Boolean(await workspace.rename(conflict.projectId, conflict.localTitle, {
        expectedTitle: resolvedCloudTitle,
        suppressConflictError: true,
        onConflict: next => {
          setConflict(next ?? {
            projectId: conflict.projectId,
            localTitle: conflict.localTitle,
            cloudTitle: null,
            expectedTitle: resolvedCloudTitle,
          });
        },
      }));
      reportEdit('project_rename', 'header', renamed, conflict.projectId);
      if (renamed) {
        workspace.clearError?.();
        finishEditing();
      }
    } finally {
      resolvingRef.current = false;
      setResolving(false);
    }
  };

  const tooltipLabel = agentLocked
    ? t('Super Agent is updating this project. Wait for the run to finish before renaming.')
    : project?.title || t('Untitled');
  return <>
    <span className="motion-project-control om-app-project-title" data-agent-locked={agentLocked ? 'true' : undefined}>
      <span className="motion-project-name-measure" aria-hidden="true">{displayedTitle || t(project ? 'Untitled' : 'Connecting…')}</span>
      <Tooltip label={tooltipLabel} wrap><Input
        ref={inputRef}
        className="absolute inset-0 size-full min-w-0 rounded-none border-0 bg-transparent shadow-none ring-0 focus-within:ring-0"
        inputClassName="om-inline-input motion-project-name-input"
        maxLength={100}
        aria-label={t('Project name')}
        value={displayedTitle}
        placeholder={t(project ? 'Untitled' : 'Connecting…')}
        disabled={workspace.busy || switchingDisabled || agentLocked || !project}
        onFocus={() => {
          if (editingRef.current || agentLocked) return;
          expectedTitleRef.current = project ? (project.persistedTitle ?? project.title) : undefined;
          setTitle(project?.title || '');
          editingRef.current = true;
          setEditing(true);
        }}
        onChange={event => {
          if (agentLocked) return;
          if (!editingRef.current) {
            expectedTitleRef.current = project ? (project.persistedTitle ?? project.title) : undefined;
            editingRef.current = true;
            setEditing(true);
          }
          setTitle(event.target.value);
        }}
        onBlur={() => void saveTitle()}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter') {
            event.preventDefault();
            event.currentTarget.blur();
          }
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            finishEditing();
            event.currentTarget.blur();
          }
        }}
      /></Tooltip>
    </span>
    {conflict && <SettingsDialog
      title={t('Project name conflict')}
      onClose={() => {
        if (resolvingRef.current) return;
        if (agentLocked) finishEditing();
        else setConflict(null);
      }}
      returnFocus={inputRef.current}
    >
      <div className="om-project-edit-form" data-testid="project-rename-conflict-dialog">
        <p className="om-muted">{t('This project was renamed elsewhere before your change was saved. Choose which name to keep.')}</p>
        <div className="om-label">
          <span>{t('Your local draft')}</span>
          <span className="om-field" data-testid="rename-conflict-local">{conflict.localTitle}</span>
        </div>
        <div className="om-label">
          <span>{t('Cloud version')}</span>
          <span className="om-field" data-testid="rename-conflict-cloud">{resolvedCloudTitle || t('Loading…')}</span>
        </div>
        {agentLocked && <p className="om-muted">{tooltipLabel}</p>}
        <div className="om-settings-actions">
          <Button size="sm"
            variant="ghost"
            type="button"
            className="om-button h-auto"
            disabled={resolving || !hasKnownCloudTitle}
            onClick={handleUseCloud}
          >{t('Use cloud version')}</Button>
          <Button size="sm"
            variant="ghost"
            type="button"
            className="om-button h-auto"
            data-primary
            disabled={resolving || !hasKnownCloudTitle || agentLocked}
            onClick={() => void handleKeepLocal()}
          >{t(resolving ? 'Saving…' : 'Keep local version')}</Button>
        </div>
      </div>
    </SettingsDialog>}
  </>;
}


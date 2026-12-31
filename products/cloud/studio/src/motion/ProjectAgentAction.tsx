import { IconButton } from 'open-design-ui/icon-button';
import { RiAttachment2 } from 'open-design-ui/icons';
import { useCloudDisklessMode } from '../utils/cloudRuntime';
import { useExternalAgentSetupAvailable } from '../utils/cloudFeatures';
import { Popover } from '@base-ui/react/popover';
import { useEffect, useRef, useState } from 'react';
import { projectAgentPrompt } from '../../../shared/project-agent-prompt';
import { useStudioShellContext } from '../contexts/StudioContext';
import { Button } from 'open-design-ui/button';
import { Tooltip } from '../components/ui';
import { StudioToastViewport } from '../components/StudioToastViewport';
import { useToast } from '../hooks/useToast';
import { useI18n } from '../i18n/I18n';
import { useIntegrationInfo } from './useIntegrationInfo';
import { useMotionHistoryOperation } from './MotionHistoryState';
import { getSuperAgentMotionEmbedConfig, requestMotionAttachToSuperAgent } from './superAgentMotionBridge';
import { useWorkspaceChrome } from './WorkspaceChromeContext';
import { SettingsError, SettingsLoading } from './settingsPrimitives';
import { RiArrowRightUpLine, RiCloseLine, RiSparklingLine } from 'open-design-ui/icons';

export function ProjectAgentAction() {
  const externalAgentSetup = useExternalAgentSetupAvailable();
  const cloud = useCloudDisklessMode();
  const { t } = useI18n();
  const { projectId, waitForPendingDomEditSaves, writeBlockedReason } = useStudioShellContext();
  const { workspace, switchingDisabled, settingsOpen, openInSuperAgent } = useWorkspaceChrome();
  const history = useMotionHistoryOperation();
  const [open, setOpen] = useState(false);
  const [hasOpened, setHasOpened] = useState(false);
  const [openingAgent, setOpeningAgent] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const currentProject = workspace.status?.projectId === projectId ? projectId : '';
  const latestProjectRef = useRef(currentProject);
  latestProjectRef.current = currentProject;
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const canCopy = Boolean(currentProject && !workspace.busy && !history.busy && !writeBlockedReason);
  const attachDisabled = !canCopy || switchingDisabled || settingsOpen;
  const askAgentDisabled = attachDisabled || openingAgent;
  const disabledReason = openingAgent
    ? t('Opening Agent…')
    : writeBlockedReason
      ? t(writeBlockedReason)
      : history.busy
        ? t('Updating version…')
        : workspace.busy
          ? t('Loading project…')
          : settingsOpen
            ? t('Close Settings to continue')
            : !currentProject
              ? t('Waiting for project to finish loading')
              : switchingDisabled
                ? t('Busy with an active operation')
                : undefined;
  const project = workspace.projects.find(item => item.id === currentProject);
  const projectTitle = project?.title || workspace.status?.projectTitle || t('Untitled');
  useEffect(() => setOpen(false), [projectId, settingsOpen]);

  if (getSuperAgentMotionEmbedConfig()) {
    const attachLabel = t(cloud ? 'Add the element to the chat for editing' : 'Attach to chat');
    const attach = {
      className: 'om-sa-motion-header-attach-btn',
      disabled: attachDisabled,
      'aria-label': attachLabel,
      onClick: () => requestMotionAttachToSuperAgent({ mode: 'selection', sendImmediately: false }),
    };
    return (
      <Tooltip label={attachDisabled && disabledReason ? disabledReason : cloud ? attachLabel : t('Attach selection to Super Agent')} wrap={Boolean(attachDisabled && disabledReason)}>
        {cloud
          ? <IconButton {...attach} variant="plain" size="sm" data-icon-only icon={<RiAttachment2 size={16} />} />
          : <Button {...attach} variant="plain" size="sm">{t('Attach to chat')}</Button>}
      </Tooltip>
    );
  }

  const handleOpenInAgent = async () => {
    if (!openInSuperAgent || !canCopy || switchingDisabled || settingsOpen || openingAgent) return;
    const targetProject = currentProject;
    const targetTitle = projectTitle;
    const targetSessionId = workspace.status?.sessionId;
    setOpeningAgent(true);
    try {
      await waitForPendingDomEditSaves();
      if (!mountedRef.current || latestProjectRef.current !== targetProject) return;
      openInSuperAgent({
        prompt: '',
        mode: 'motion',
        title: targetTitle,
        initialArtifact: {
          id: `motion:${targetProject}`,
          kind: 'motion-project',
          title: targetTitle,
          projectId: targetProject,
          ...(targetSessionId ? { sessionId: targetSessionId } : {}),
        },
        attachments: [
          {
            id: targetProject,
            kind: 'motion-project',
            title: targetTitle,
          },
        ],
      });
    } catch {
      // Keep the user in the editor if flushing pending edits fails.
    } finally {
      if (mountedRef.current) setOpeningAgent(false);
    }
  };

  const askAgentButton = openInSuperAgent ? (
    <Tooltip label={askAgentDisabled && disabledReason ? disabledReason : t('Ask Agent')} wrap={Boolean(askAgentDisabled && disabledReason)}>
      <Button
        variant="plain"
        size="sm"
        className="inline-flex items-center gap-1.5"
        disabled={askAgentDisabled}
        loading={openingAgent}
        aria-label={t('Ask Agent')}
        onClick={() => void handleOpenInAgent()}
      >
        <RiSparklingLine size={13} />
        <span>{t('Ask Agent')}</span>
      </Button>
    </Tooltip>
  ) : null;

  if (!externalAgentSetup) return askAgentButton;
  return <>
    {askAgentButton}
    <Popover.Root modal={false} open={open} onOpenChange={next => {
    if (next) setHasOpened(true);
    setOpen(next);
  }}>
    <Tooltip label={t('MCP')}>
      <Popover.Trigger render={<Button size="sm" ref={trigger} className="motion-project-agent-trigger"
        aria-label={t('MCP')}>
        {t('MCP')}
      </Button>} />
    </Tooltip>
    <Popover.Portal keepMounted>
      <Popover.Positioner side="bottom" align="end" sideOffset={8} collisionPadding={16} positionMethod="fixed" className="z-150">
        <Popover.Popup finalFocus={trigger} aria-describedby={undefined}
          className="hf-floating-motion flex w-[min(320px,calc(100vw-32px))] max-h-[var(--available-height)] flex-col overflow-y-auto rounded-xl border border-border bg-surface text-text-1 shadow-menu outline-none"
          onKeyDown={event => event.stopPropagation()}>
          <div className="flex items-center justify-between gap-3 px-4 pt-3">
            <Popover.Title className="text-step-14 font-semibold text-text-1">{t('MCP')}</Popover.Title>
            <Popover.Close render={<Button variant="ghost" size="xs" aria-label={t('Close')} icon={<RiCloseLine size={16} />} />} />
          </div>
          {hasOpened && <ProjectAgentContent key={`${currentProject}:${canCopy}`} projectId={currentProject} canCopy={canCopy} onClose={() => setOpen(false)} onCopyFailure={() => setOpen(true)} />}
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  </Popover.Root>
  </>;
}

function ProjectAgentContent({ projectId, canCopy, onClose, onCopyFailure }: { projectId: string; canCopy: boolean; onClose: () => void; onCopyFailure: () => void }) {
  const { t, locale } = useI18n();
  const { workspace, openConnections } = useWorkspaceChrome();
  const { waitForPendingDomEditSaves } = useStudioShellContext();
  const { info, failed, retry, retrying } = useIntegrationInfo();
  const toast = useToast();
  const [copying, setCopying] = useState(false);
  const [manualCopy, setManualCopy] = useState('');
  const alive = useRef(true), busy = useRef(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const project = workspace.projects.find(item => item.id === projectId);
  const title = project?.title || workspace.status?.projectTitle || t('Untitled');

  async function copy() {
    if (!canCopy || !info || busy.current) return;
    busy.current = true; setCopying(true); setManualCopy('');
    try {
      await waitForPendingDomEditSaves();
      if (!alive.current) return;
      const prompt = projectAgentPrompt(info, { id: projectId, title }, locale);
      try {
        await navigator.clipboard.writeText(prompt);
        if (alive.current) toast.showToast(t('Instruction copied. Return to the conversation to continue.'), 'info', 'feedback');
      } catch {
        if (!alive.current) return;
        setManualCopy(prompt);
        onCopyFailure();
        toast.showToast(t('Could not copy. Select and copy the text manually.'), 'error', 'feedback');
      }
    } catch {
      if (alive.current) toast.showToast(t('Could not save the project. Resolve pending edits and try again.'), 'error', 'feedback');
    } finally {
      busy.current = false;
      if (alive.current) setCopying(false);
    }
  }

  return <>
    <div className="flex min-w-0 flex-col gap-2 px-4 pt-1 pb-4">
      {projectId && <div className="flex min-w-0 items-center gap-2 text-step-12">
        <span className="shrink-0 text-text-3">{t('Current project')}</span>
        <span className="min-w-0 truncate font-medium text-text-1" title={title}>{title}</span>
      </div>}
      <div className="flex flex-col items-start gap-1">
        <p className="text-step-12 leading-relaxed text-text-2">{t('Copy the instruction to another conversation to continue editing this project.')}</p>
        <Button variant="ghost" size="xs" className="-ml-1 px-1 font-normal underline underline-offset-2" onClick={() => { onClose(); openConnections('project_agent'); }}>
          {t('Connection help')}<RiArrowRightUpLine size={12} />
        </Button>
      </div>
      {failed ? <SettingsError retry={retry} loading={retrying} /> : !info ? <SettingsLoading /> : null}
      {manualCopy && <textarea className="om-field min-h-32 w-full resize-y text-step-11" aria-label={t('Project instruction')}
        readOnly value={manualCopy} onFocus={event => event.currentTarget.select()} />}
    </div>
    <div className="motion-project-handoff-actions flex items-center gap-2 border-t border-border px-4 py-3">
      <Button variant="primary" size="xs" className="motion-project-handoff-button" disabled={!canCopy || !info} loading={copying} onClick={() => void copy()}>
        {t(copying ? 'Saving…' : 'Copy instruction')}
      </Button>
    </div>
    <StudioToastViewport {...toast} />
  </>;
}

import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { DrawerIntent, GuestSettings, GuestView } from './useOdiGuestLogin';
import { Button } from 'open-design-ui/button';
import { IconButton } from 'open-design-ui/icon-button';
import {
  CHANNEL_PLATFORM_CATALOG,
  type ChannelPlatform,
} from '../../../../shared/channels';
import {
  DEFAULT_PERSONAL_AGENT_PERSONA,
  isStockPersonalAgentPersona,
  type PersonalAgentHistoryHit,
  type PersonalAgentMemoryScope,
  type PersonalAgentScheduleCreateInput,
  type PersonalAgentSchedulePatchInput,
  type PersonalAgentScheduledTask,
  type PersonalAgentSessionAction,
  type PersonalAgentStateSnapshot,
} from '../../../../shared/personal-agent';
import { Tooltip } from '../../components/ui/Tooltip';
import { useDialogBehavior } from '../../components/ui/useDialogBehavior';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import { ChannelPlatformIcon } from '../ChannelPlatformIcon';
import { Toggle } from '../settingsPrimitives';
import { trackV2ElementClicked } from '../trackingV2';
import {
  collectDrawerFiles,
  type DrawerFileItem,
  type DrawerTab,
} from './drawerHelpers';
import { PersonalAgentDrawerActivityTab } from './PersonalAgentDrawerActivityTab';
import { PersonalAgentDrawerFilesTab } from './PersonalAgentDrawerFilesTab';
import { PersonalAgentDrawerMemoryTab } from './PersonalAgentDrawerMemoryTab';
import { PersonalAgentSchedulesView } from './PersonalAgentSchedulesView';
import { DEFAULT_STOCK_PERSONA_TEMPLATE } from './personalAgentHelpers';

export type { DrawerTab } from './drawerHelpers';

export type PersonalAgentDrawerProps = {
  displayName: string;
  isPaused: boolean;
  proactivePushEnabled: boolean;
  showProactiveUpdates: boolean;
  drawerDraft?: DrawerIntent | null;
  onGuestView?: (tab: GuestView) => void;
  savingSettings?: boolean;
  onSaveSettings?: (patch: GuestSettings) => void;
  drawerTab: DrawerTab;
  onChangeTab: (tab: DrawerTab) => void;
  onClose: () => void;
  state: PersonalAgentStateSnapshot | null;
  connectedPlatforms: Map<ChannelPlatform, number>;
  busySessionId: string | null;
  nameDraft: string;
  onNameDraftChange: (value: string) => void;
  onRenameCommit: () => void;
  onToggleProactivePush: (enabled: boolean) => void;
  onResumePaused?: () => void;
  onSavePersona: (persona: string) => Promise<void>;
  onChatToAdjustPersona: () => void;
  onSessionAction: (chatId: string, action: PersonalAgentSessionAction) => void;
  onOpenChat: (chatId: string) => void;
  onAddMemory: (scope: PersonalAgentMemoryScope, key: string, content: string) => Promise<boolean>;
  onDeleteMemory: (id: string) => Promise<boolean>;
  onPickPlatform: (platform: ChannelPlatform) => void;
  onManageChannels: () => void;
  onCopyLink: (url: string) => void;
  onOpenInternal: (path: string) => void;
  compacting?: boolean;
  onCompactContext?: (focus?: string) => Promise<void>;
  onSearchArchive?: (query: string, platform?: string) => Promise<PersonalAgentHistoryHit[]>;
  onExportArchive?: () => Promise<void>;
  onDeleteArchivedMessage?: (messageId: string) => Promise<boolean>;
  onJumpToMessage?: (messageId: string) => void;
  schedules: PersonalAgentScheduledTask[];
  scheduleComposerOpen: boolean;
  onToggleScheduleComposer: (open: boolean) => void;
  onCreateSchedule: (input: PersonalAgentScheduleCreateInput) => Promise<boolean | void>;
  onUpdateSchedule: (id: string, patch: PersonalAgentSchedulePatchInput) => Promise<void>;
  onRunScheduleNow: (id: string) => Promise<void>;
  onDeleteSchedule: (id: string) => Promise<void>;
};

export function PersonalAgentDrawer({
  displayName,
  isPaused,
  proactivePushEnabled,
  showProactiveUpdates,
  drawerDraft,
  onGuestView,
  savingSettings,
  onSaveSettings,
  drawerTab,
  onChangeTab,
  onClose,
  state,
  connectedPlatforms,
  busySessionId,
  nameDraft,
  onNameDraftChange,
  onRenameCommit,
  onToggleProactivePush,
  onResumePaused,
  onSavePersona,
  onChatToAdjustPersona,
  onSessionAction,
  onOpenChat,
  onAddMemory,
  onDeleteMemory,
  onPickPlatform,
  onManageChannels,
  onCopyLink,
  onOpenInternal,
  compacting = false,
  onCompactContext,
  onSearchArchive,
  onExportArchive,
  onDeleteArchivedMessage,
  onJumpToMessage,
  schedules,
  scheduleComposerOpen,
  onToggleScheduleComposer,
  onCreateSchedule,
  onUpdateSchedule,
  onRunScheduleNow,
  onDeleteSchedule,
}: PersonalAgentDrawerProps) {
  const { t } = useI18n();
  const guestEmpty = onGuestView && drawerTab !== 'customize' ? (
    <div className="om-pa-drawer-empty">
      <p className="om-pa-muted-empty">
        {{
          activity: t('Sign in to track each task and pick up where you left off.'),
          files: t('Sign in to find and download the files Odi created for you.'),
          memory: t('Sign in so Odi can remember your preferences across conversations.'),
          schedules: t('Sign in to manage your follow-ups and review past results.'),
        }[drawerTab]}
      </p>
      <Button variant="plain" type="button" className="om-pa-save-btn" onClick={() => onGuestView(drawerTab)}>
        {t('Sign in')}
      </Button>
    </div>
  ) : null;
  const settingsDraft = drawerDraft?.tab === 'customize' ? drawerDraft.input : undefined;
  const [draftName, setDraftName] = useState(settingsDraft?.name ?? nameDraft);
  const [draftPush, setDraftPush] = useState(settingsDraft?.proactivePushEnabled ?? proactivePushEnabled);
  const [editingPersona, setEditingPersona] = useState(Boolean(settingsDraft?.persona));
  const rawPersona = state?.profile.persona || DEFAULT_PERSONAL_AGENT_PERSONA;
  const isStockPersona = isStockPersonalAgentPersona(rawPersona, displayName);
  const personaText = isStockPersona
    ? t(DEFAULT_STOCK_PERSONA_TEMPLATE, { name: displayName })
    : rawPersona;
  const [personaDraft, setPersonaDraft] = useState(settingsDraft?.persona ?? personaText);
  const changes: GuestSettings = {};
  if (draftName.trim() !== nameDraft) changes.name = draftName.trim();
  if (editingPersona && personaDraft.trim() !== personaText.trim()) changes.persona = personaDraft.trim();
  if (showProactiveUpdates && draftPush !== proactivePushEnabled) changes.proactivePushEnabled = draftPush;
  const [personaBusy, setPersonaBusy] = useState(false);

  const tabsId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const tabsRef = useRef<HTMLDivElement | null>(null);
  const [tabEdges, setTabEdges] = useState({ left: false, right: false });

  useDialogBehavior({
    open: true,
    onClose,
    containerRef: dialogRef,
  });

  const measureTabEdges = useCallback(() => {
    const el = tabsRef.current;
    if (!el) return;
    const left = el.clientWidth > 0 && el.scrollLeft > 1;
    const right = el.clientWidth > 0 && el.scrollWidth - el.clientWidth - el.scrollLeft > 1;
    const focused = typeof document !== 'undefined' ? document.activeElement : null;
    if (
      focused?.getAttribute('aria-controls') === tabsId
      && ((focused.getAttribute('data-edge') === 'left' && !left)
        || (focused.getAttribute('data-edge') === 'right' && !right))
    ) {
      el.focus({ preventScroll: true });
    }
    setTabEdges((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
  }, [tabsId]);

  useLayoutEffect(() => {
    const el = tabsRef.current;
    if (!el) return;
    let frame = 0;
    const scheduleMeasure = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        measureTabEdges();
      });
    };
    const onWheel = (event: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth + 1) return;
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      event.preventDefault();
      el.scrollLeft += event.deltaY;
      measureTabEdges();
    };
    el.addEventListener('scroll', scheduleMeasure, { passive: true });
    el.addEventListener('wheel', onWheel, { passive: false });
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(scheduleMeasure) : null;
    if (observer) {
      observer.observe(el);
      if (el.parentElement) observer.observe(el.parentElement);
      for (const child of el.children) observer.observe(child);
    }
    measureTabEdges();
    return () => {
      if (frame) cancelAnimationFrame(frame);
      observer?.disconnect();
      el.removeEventListener('scroll', scheduleMeasure);
      el.removeEventListener('wheel', onWheel);
    };
  }, [measureTabEdges, displayName]);

  useLayoutEffect(() => {
    const el = tabsRef.current;
    if (!el || el.clientWidth <= 0) return;
    const activeTab = el.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    if (!activeTab) return;
    const bounds = el.getBoundingClientRect();
    const target = activeTab.getBoundingClientRect();
    const prefersReduced = typeof window !== 'undefined'
      && typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let delta = 0;
    if (target.left < bounds.left) delta = target.left - bounds.left;
    else if (target.right > bounds.right) delta = target.right - bounds.right;
    if (delta !== 0) {
      if (typeof el.scrollBy === 'function') {
        el.scrollBy({ left: delta, behavior: prefersReduced ? 'auto' : 'smooth' });
      } else {
        el.scrollLeft += delta;
      }
    }
    measureTabEdges();
  }, [drawerTab, measureTabEdges]);

  const scrollTabs = useCallback((direction: -1 | 1) => {
    const el = tabsRef.current;
    if (!el) return;
    const step = Math.max(120, Math.round(el.clientWidth * 0.72));
    const prefersReduced = typeof window !== 'undefined'
      && typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (typeof el.scrollBy === 'function') {
      el.scrollBy({ left: direction * step, behavior: prefersReduced ? 'auto' : 'smooth' });
    } else {
      el.scrollLeft += direction * step;
    }
    measureTabEdges();
  }, [measureTabEdges]);

  const filesList = useMemo(() => collectDrawerFiles(state, t), [state, t]);

  const filesBySessionId = useMemo(() => {
    const map = new Map<string, DrawerFileItem[]>();
    for (const file of filesList) {
      if (!file.sessionId) continue;
      const list = map.get(file.sessionId);
      if (list) list.push(file);
      else map.set(file.sessionId, [file]);
    }
    return map;
  }, [filesList]);

  const sessionById = useMemo(
    () => new Map((state?.sessions ?? []).map((s) => [s.chatId, s])),
    [state?.sessions],
  );

  const openFile = (file: DrawerFileItem) => {
    if (file.internalPath) {
      onOpenInternal(file.internalPath);
    } else {
      window.open(file.url, '_blank', 'noopener,noreferrer');
    }
  };

  const downloadFile = (file: DrawerFileItem) => {
    if (!file.downloadUrl) return;
    trackV2ElementClicked(
      {
        page: 'chat',
        scene: 'odi',
        area: 'odi_drawer',
        element: 'odi_artifact_download',
      },
      { studio: 'odi', workType: 'none' },
    );
    const anchor = document.createElement('a');
    anchor.href = file.downloadUrl;
    anchor.download = file.title || '';
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  };

  const handlePersonaCommit = async () => {
    const trimmed = personaDraft.trim();
    if (!trimmed || personaBusy) return;
    if (isStockPersona && trimmed === personaText.trim()) {
      setEditingPersona(false);
      return;
    }
    setPersonaBusy(true);
    try {
      await onSavePersona(trimmed);
      setEditingPersona(false);
    } finally {
      setPersonaBusy(false);
    }
  };

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      tabIndex={-1}
      className="om-pa-drawer"
      aria-label={displayName}
    >
      <div className="om-pa-drawer-header">
        <div className="om-pa-drawer-tabs-rail">
          {tabEdges.left && (
            <IconButton
              size="sm"
              className="om-pa-drawer-tabs-arrow"
              data-edge="left"
              aria-controls={tabsId}
              icon={<RemixIcon name="arrow-right-s-line" mirrored size={14} />}
              aria-label={t('Scroll tabs left')}
              onClick={() => scrollTabs(-1)}
            />
          )}
          <div className="om-pa-drawer-tabs-shell">
            <div
              id={tabsId}
              ref={tabsRef}
              className="om-pa-drawer-tabs"
              role="tablist"
              tabIndex={-1}
              data-fade-left={tabEdges.left ? 'true' : undefined}
              data-fade-right={tabEdges.right ? 'true' : undefined}
            >
              {([
                { id: 'activity', label: t('Activity') },
                { id: 'files', label: t('Files') },
                { id: 'memory', label: t('Memory') },
                { id: 'schedules', label: t('Follow up') },
                { id: 'customize', label: t('Customize') },
              ] as const).map((tab) => (
                <Button
                  key={tab.id}
                  variant="plain"
                  type="button"
                  role="tab"
                  aria-selected={drawerTab === tab.id}
                  className="om-pa-drawer-tab"
                  data-active={drawerTab === tab.id ? 'true' : undefined}
                  onClick={() => onChangeTab(tab.id)}
                >
                  {tab.label}
                </Button>
              ))}
            </div>
          </div>
          {tabEdges.right && (
            <IconButton
              size="sm"
              className="om-pa-drawer-tabs-arrow"
              data-edge="right"
              aria-controls={tabsId}
              icon={<RemixIcon name="arrow-right-s-line" size={14} />}
              aria-label={t('Scroll tabs right')}
              onClick={() => scrollTabs(1)}
            />
          )}
        </div>
        <span className="om-pa-drawer-close">
          <Tooltip label={t('Close')} side="left">
            <IconButton
              icon={<RemixIcon name="close-line" size={15} />}
              aria-label={t('Close')}
              onClick={onClose}
            />
          </Tooltip>
        </span>
      </div>

      {onGuestView && (drawerTab === 'activity' || drawerTab === 'files' || drawerTab === 'memory') && (
        <div className="om-pa-drawer-body">{guestEmpty}</div>
      )}

      {!onGuestView && drawerTab === 'activity' && (
        <PersonalAgentDrawerActivityTab
          state={state}
          busySessionId={busySessionId}
          filesBySessionId={filesBySessionId}
          sessionById={sessionById}
          onOpenChat={onOpenChat}
          onSessionAction={onSessionAction}
          onOpenFile={openFile}
          onChangeTab={onChangeTab}
        />
      )}

      {!onGuestView && drawerTab === 'files' && (
        <PersonalAgentDrawerFilesTab
          filesList={filesList}
          onOpenFile={openFile}
          onDownloadFile={downloadFile}
          onOpenChat={onOpenChat}
          onOpenInternal={onOpenInternal}
          onCopyLink={onCopyLink}
        />
      )}

      {!onGuestView && drawerTab === 'memory' && (
        <PersonalAgentDrawerMemoryTab
          state={state}
          compacting={compacting}
          onAddMemory={onAddMemory}
          onDeleteMemory={onDeleteMemory}
          onCompactContext={onCompactContext}
          onSearchArchive={onSearchArchive}
          onExportArchive={onExportArchive}
          onDeleteArchivedMessage={onDeleteArchivedMessage}
          onJumpToMessage={onJumpToMessage}
        />
      )}

      {drawerTab === 'schedules' && (
        <PersonalAgentSchedulesView
          guestEmpty={guestEmpty}
          schedules={schedules}
          composerOpen={scheduleComposerOpen}
          onToggleComposer={onToggleScheduleComposer}
          onCreate={onCreateSchedule}
          onUpdate={onUpdateSchedule}
          onRunNow={onRunScheduleNow}
          onDelete={onDeleteSchedule}
          onOpenChat={onOpenChat}
        />
      )}

      {drawerTab === 'customize' && (
        <div className="om-pa-drawer-body">
          {isPaused && onResumePaused && (
            <div className="om-pa-setting-card" data-paused-card="true">
              <div className="om-pa-setting-row">
                <span className="om-pa-setting-label om-pa-ch-row-lead">
                  <span className="om-pa-state-dot" data-state="idle" aria-hidden="true" />
                  <span>{t('Paused')}</span>
                </span>
                <Button
                  variant="plain"
                  type="button"
                  className="om-pa-action-btn"
                  onClick={onResumePaused}
                >
                  {t('Resume')}
                </Button>
              </div>
            </div>
          )}

          {/* Warm Persona card editable directly or via chat */}
          <div className="om-pa-setting-card om-pa-persona-card">
            <div className="om-pa-setting-row">
              <span className="om-pa-setting-label">{t('Persona')}</span>
              <Tooltip label={editingPersona ? t('Close') : t('Edit persona')} side="left">
                <IconButton
                  icon={<RemixIcon name={editingPersona ? 'close-line' : 'edit-line'} size={13} />}
                  aria-label={t('Edit persona')}
                  onClick={() => {
                    setPersonaDraft(personaText);
                    setEditingPersona((prev) => !prev);
                  }}
                />
              </Tooltip>
            </div>
            {editingPersona ? (
              <div className="om-pa-persona-editor">
                <textarea
                  className="om-pa-sched-textarea"
                  rows={4}
                  value={personaDraft}
                  aria-label={t('Persona')}
                  onChange={(e) => setPersonaDraft(e.target.value)}
                />
                {!onSaveSettings && <div className="om-pa-persona-editor-foot">
                  <Button
                    variant="plain"
                    type="button"
                    className="om-pa-save-btn"
                    disabled={personaBusy || !personaDraft.trim()}
                    onClick={() => void handlePersonaCommit()}
                  >
                    {t('Save')}
                  </Button>
                </div>}
              </div>
            ) : (
              <p className="om-pa-persona-prose">{personaText}</p>
            )}
            <Tooltip label={t('Chat to adjust persona')} description={t('Change how {name} responds in chat', { name: displayName })} side="left">
              <Button
                variant="plain"
                type="button"
                className="om-pa-persona-chat-btn"
                onClick={onChatToAdjustPersona}
              >
                <RemixIcon name="chat-1-line" size={13} />
                <span>{t('Chat to adjust persona')}</span>
              </Button>
            </Tooltip>
          </div>

          <div className="om-pa-setting-card">
            <span className="om-pa-setting-label">{t('Assistant name')}</span>
            <input
              type="text"
              className="om-pa-field-input"
              value={onSaveSettings ? draftName : nameDraft}
              aria-label={t('Edit assistant name')}
              onChange={(e) => (onSaveSettings ? setDraftName : onNameDraftChange)(e.target.value)}
              onBlur={onSaveSettings ? undefined : onRenameCommit}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur();
              }}
            />
          </div>

          {showProactiveUpdates && (
            <div className="om-pa-setting-card">
              <div className="om-pa-setting-row">
                <span className="om-pa-setting-label">{t('Proactive updates')}</span>
                <Toggle
                  label={t('Proactive updates')}
                  checked={onSaveSettings ? draftPush : proactivePushEnabled}
                  onChange={onSaveSettings ? setDraftPush : onToggleProactivePush}
                />
              </div>
            </div>
          )}

          {onSaveSettings && (
            <div className="om-pa-persona-editor-foot">
              <Button
                variant="plain"
                type="button"
                className="om-pa-save-btn"
                disabled={savingSettings || !draftName.trim() || (editingPersona && !personaDraft.trim()) || !Object.keys(changes).length}
                onClick={() => onSaveSettings(changes)}
              >
                {t('Save')}
              </Button>
            </div>
          )}

          <div className="om-pa-setting-card">
            <span className="om-pa-setting-label">{t('Connected messaging apps')}</span>
            <div className="om-pa-list">
              {CHANNEL_PLATFORM_CATALOG.map((spec) => {
                const count = connectedPlatforms.get(spec.id) ?? 0;
                return (
                  <Button
                    key={spec.id}
                    variant="plain"
                    type="button"
                    className="om-pa-ch-row"
                    onClick={() => onPickPlatform(spec.id)}
                  >
                    <span className="om-pa-ch-row-lead">
                      <ChannelPlatformIcon platform={spec.id} size={18} badge />
                      <span>{t(spec.name)}</span>
                    </span>
                    <span className="om-pa-ch-row-meta" data-connected={count > 0 ? 'true' : undefined}>
                      {count > 0 ? (
                        <>
                          <span className="om-pa-state-dot" data-state="connected" aria-hidden="true" />
                          <span>{t('Connected')}</span>
                        </>
                      ) : (
                        <span>{t('Not connected')}</span>
                      )}
                    </span>
                  </Button>
                );
              })}
            </div>
            <Tooltip label={t('Manage all channels')} description={t('Connect Feishu, Discord, or Slack bots')} side="left">
              <Button variant="plain" type="button" className="om-pa-ch-manage-btn" onClick={onManageChannels}>
                <span>{t('Manage all channels')}</span>
                <RemixIcon name="arrow-right-s-line" size={14} />
              </Button>
            </Tooltip>
          </div>
        </div>
      )}
    </div>
  );
}

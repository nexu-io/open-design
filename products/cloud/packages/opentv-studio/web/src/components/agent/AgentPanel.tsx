import { BRAND } from '@shared/brand';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '@/store/useI18n';
import { normalizeTrackingAgentId, normalizeTrackingModelId } from '@shared/tracking-config';
import { trackUiClick } from '@/tracking/tracert';
import { useElementViewed } from '@/tracking/useElementViewed';
import RiAddLine from 'open-design-ui/icons/add-line';
import RiArrowDownSLine from 'open-design-ui/icons/arrow-down-s-line';
import RiArrowRightLine from 'open-design-ui/icons/arrow-right-line';
import RiArrowRightSLine from 'open-design-ui/icons/arrow-right-s-line';
import RiArrowUpLine from 'open-design-ui/icons/arrow-up-line';
import RiAtLine from 'open-design-ui/icons/at-line';
import RiAttachment2 from 'open-design-ui/icons/attachment-2';
import RiBrainLine from 'open-design-ui/icons/brain-line';
import RiCloseLine from 'open-design-ui/icons/close-line';
import RiCompass3Line from 'open-design-ui/icons/compass-3-line';
import RiDeleteBinLine from 'open-design-ui/icons/delete-bin-line';
import RiDownload2Line from 'open-design-ui/icons/download-2-line';
import RiEqualizerLine from 'open-design-ui/icons/equalizer-line';
import RiFileUploadLine from 'open-design-ui/icons/file-upload-line';
import RiFilmLine from 'open-design-ui/icons/film-line';
import RiFlowChart from 'open-design-ui/icons/flow-chart';
import RiFolderOpenLine from 'open-design-ui/icons/folder-open-line';
import RiFolderUploadLine from 'open-design-ui/icons/folder-upload-line';
import RiGroupLine from 'open-design-ui/icons/group-line';
import RiLayoutRightLine from 'open-design-ui/icons/layout-right-line';
import RiLoader4Line from 'open-design-ui/icons/loader-4-line';
import RiMagicLine from 'open-design-ui/icons/magic-line';
import RiPictureInPicture2Line from 'open-design-ui/icons/picture-in-picture-2-line';
import RiPlayLine from 'open-design-ui/icons/play-line';
import RiShieldCheckLine from 'open-design-ui/icons/shield-check-line';
import RiSlashCommands2 from 'open-design-ui/icons/slash-commands-2';
import RiSparkling2Line from 'open-design-ui/icons/sparkling-2-line';
import RiStackLine from 'open-design-ui/icons/stack-line';
import RiStopFill from 'open-design-ui/icons/stop-fill';
import RiSubtractLine from 'open-design-ui/icons/subtract-line';
import RiUpload2Line from 'open-design-ui/icons/upload-2-line';
import RiUserLine from 'open-design-ui/icons/user-line';
import { CompactContextIcon } from '@/components/common/ToolIcons';
import type {
  AgentChoiceCardResponse,
  AgentFollowUpMode,
  AgentPermissionMode,
} from '@shared/agent-types';
import {
  getAgentModelItems,
  resolveLegacyCanvasId,
  sessionBelongsToCanvas,
  summarizeAgentSession,
  summarizeChoiceCardSelections,
} from '@shared/agent-utils';
import { hasTextHistory } from '@shared/agent-session-utils';
import { buildAssetUrl } from '@shared/asset-urls';
import { DEFAULT_MODEL_BY_MODALITY } from '@shared/model-presets';
import { isModelAvailable } from '@shared/model-capabilities';
import type {
  AgentExecutionMode,
  AgentExplicitSettings,
  AgentSession,
  AssetKind,
  AssetRef,
  LocalAgentInfo,
  MentionItem,
} from '@shared/types';
import { publicSkillTrackingId } from '@shared/skill-catalog';
import { api } from '@/api/client';
import { GenerationModelMentions } from './GenerationModelMentions';
import { stripTrailingMentionTrigger } from '../home/superAgentHandoff';
import { ComposerAttachmentTray, FileKindIcon } from '@/components/common/ComposerAttachmentTray';
import {
  AGENT_INLINE_COMPOSER_POPOVERS,
  dismissComposerPopovers,
  isAnyComposerPopoverOpen,
  setComposerPopoverOpen,
  toggleComposerPopover,
  type AgentComposerPopover,
} from '@/components/common/composerPopover';
import { useAgentTextModels } from '../../store/useAgentTextModels';
import { agentDraftKey, agentDraftScope, canvasKey, useAppStore } from '@/store/useAppStore';
import { useSkillsStore } from '@/store/useSkillsStore';
import { hasPendingSelection, resolveAgentSend, saveAgentSelection } from '@/store/agentSend';
import {
  MAX_COMPOSER_FILES,
  MAX_UPLOAD_FILE_BYTES,
  collectDroppedFiles,
  extractClipboardFiles,
  formatFileSize,
} from '@/utils/composerFiles';
import { hasConfiguredRemoteProvider } from '../../utils/providerReadiness';
import { SelectDropdown } from '../common/SelectDropdown';
import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { Popover, PopoverContent, PopoverTrigger } from 'open-design-ui/popover';
import { PortalContainer } from '../../productRoot';
import { AgentModelPicker } from './AgentModelPicker';
import {
  ApprovalCard,
  ExecutionTimeline,
  type AgentAuthRecoveryInfo,
  type AgentChoiceCardDraft,
} from './ExecutionTimeline';
import { TextService, textServiceId, useTextTarget } from './TextService';
import { FilePreviewModal } from './FilePreviewModal';
import { SessionDrawer } from './SessionDrawer';
import { useReadTaskResults } from './useReadTaskResults';
import { LazyStyle } from '@/components/common/LazyStyle';
import { canvasTaskKey, CanvasContinuation, type CanvasTask } from './CanvasContinuation';
import agentPanelCss from './agent-panel.css?inline';
import slashSkillsCss from '../home/slash-skills.css?inline';

type MentionTab = 'node' | 'entity' | 'model' | 'file';

const EMPTY_SESSIONS: AgentSession[] = [];

function canonicalAgentId(raw?: string): string {
  if (!raw || raw === 'builtin' || raw === 'native') return 'opentv-native';
  return raw;
}

// Keep the original destination even when an upload finishes after a tab switch.
function useCanvasDraftField<T extends string | MentionItem[] | AssetRef[]>(key: string, initial: T) {
  const [fields, setFields] = useState<Record<string, T>>({});
  const update = useCallback(
    (next: React.SetStateAction<T>) => {
      setFields((prev) => ({
        ...prev,
        [key]: typeof next === 'function' ? next(prev[key] ?? initial) : next,
      }));
    },
    [key, initial],
  );
  return [fields[key] ?? initial, update] as const;
}

export const AgentPanel: React.FC<{ dock: 'sidebar' | 'floating' }> = ({ dock }) => {
  const t = useI18n();
  const locale = useAppStore((s) => s.locale);
  const activeProjectId = useAppStore((s) => s.activeProjectId);
  const activeCanvasId = useAppStore((s) => s.activeCanvasId);
  const projects = useAppStore((s) => s.projects);
  const canvas = useAppStore((s) => s.getActiveCanvas());
  const models = useAppStore((s) => s.models);
  const allLocalAgents = useAppStore((s) => s.allLocalAgents);
  const localAgents = useAppStore((s) => s.localAgents);
  const sessions = useAppStore((s) =>
    activeProjectId ? s.sessions[activeProjectId] ?? EMPTY_SESSIONS : EMPTY_SESSIONS,
  );
  const activeSessionId = useAppStore((s) =>
    activeProjectId && activeCanvasId
      ? s.activeSessionId[canvasKey(activeProjectId, activeCanvasId)] ?? ''
      : '',
  );
  const selectedNodeIds = useAppStore((s) => s.selectedNodeIds);
  const agentDock = useAppStore((s) => s.agentDock);
  const setAgentDock = useAppStore((s) => s.setAgentDock);
  const providers = useAppStore((s) => s.providers);
  const accountStatus = useAppStore((s) => s.accountStatus);
  const setSelectedNodeIds = useAppStore((s) => s.setSelectedNodeIds);
  const uploadAsset = useAppStore((s) => s.uploadAsset);
  const userSettings = useAppStore((s) => s.userSettings);
  const savingPermission = useAppStore((s) => s.savingPermission);
  const updateUserSettings = useAppStore((s) => s.updateUserSettings);
  const agentTasks = useAppStore((s) => s.agentTasks);
  const pendingAgentMention = useAppStore((s) => s.pendingAgentMention);
  const queueAgentMention = useAppStore((s) => s.queueAgentMention);
  const skills = useSkillsStore((s) => s.skills);
  const skillsLoaded = useSkillsStore((s) => s.skillsLoaded);
  const skillsLoading = useSkillsStore((s) => s.skillsLoading);
  const skillsError = useSkillsStore((s) => s.skillsError);
  const refreshSkills = useSkillsStore((s) => s.refreshSkills);
  const trackSkillMarketplaceAction = useSkillsStore((s) => s.trackSkillMarketplaceAction);
  const openModal = useAppStore((s) => s.openModal);
  const pushToast = useAppStore((s) => s.pushToast);

  const loadSessions = useAppStore((s) => s.loadSessions);
  const refreshProjectAssets = useAppStore((s) => s.refreshProjectAssets);
  const openFilePreview = useAppStore((s) => s.openFilePreview);
  const createSession = useAppStore((s) => s.createSession);
  const updateAgentSession = useAppStore((s) => s.updateAgentSession);
  const startAgentTurn = useAppStore((s) => s.startAgentTurn);
  const stopAgentSession = useAppStore((s) => s.stopAgentSession);
  const approveAgentAction = useAppStore((s) => s.approveAgentAction);
  const updateQueuedAgentMessage = useAppStore((s) => s.updateQueuedAgentMessage);
  const deleteQueuedAgentMessage = useAppStore((s) => s.deleteQueuedAgentMessage);
  const sendQueuedAgentMessageNow = useAppStore((s) => s.sendQueuedAgentMessageNow);
  const compactAgentSession = useAppStore((s) => s.compactAgentSession);
  const lastAgentSelection = useAppStore((s) => s.lastAgentSelection);
  const rememberAgentSelection = useAppStore((s) => s.rememberAgentSelection);

  const isZh = locale === 'zh-CN';
  const activeProject = projects.find((p) => p.id === activeProjectId) ?? null;
  const legacyCanvasId = useMemo(
    () => resolveLegacyCanvasId(activeProject?.canvases),
    [activeProject?.canvases],
  );
  const canvasSessions = useMemo(() => {
    if (!activeCanvasId) return EMPTY_SESSIONS;
    return sessions.filter((s) => sessionBelongsToCanvas(s, activeCanvasId, legacyCanvasId));
  }, [sessions, activeCanvasId, legacyCanvasId]);

  const activeSession = useMemo(() => {
    if (!canvasSessions.length) return null;
    return canvasSessions.find((s) => s.id === activeSessionId) ?? canvasSessions[0];
  }, [canvasSessions, activeSessionId]);

  const { markRead, isUnread } = useReadTaskResults(agentTasks);

  // A setup retry can create a session before the server accepts the turn.
  // Keep the originating composer until confirmation, so rejection and acceptance use one draft.
  const setup = useAppStore(s => {
    const pending = s.modal?.kind === 'provider-setup' ? s.modal.pendingAction : undefined;
    return pending?.kind === 'agent-message' && pending.delivery === 'turn' &&
      pending.projectId === activeProjectId && pending.canvasId === activeCanvasId ? pending : undefined;
  });
  // A session can arrive before account status. Its verified owner already
  // identifies the user and workspace, including when the account refreshes.
  const composerKey = (setup?.originScope ?? activeSession?.accountOwner ?? agentDraftScope(accountStatus)) +
    agentDraftKey(activeProjectId, activeCanvasId ?? undefined, setup ? setup.originSessionId : activeSession?.id);
  const [input, setInput] = useCanvasDraftField<string>(composerKey, setup?.draft.content ?? activeSession?.localDraft?.content ?? '');
  const [sending, setSending] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [mentions, setMentions] = useCanvasDraftField<MentionItem[]>(composerKey, setup?.draft.mentions ?? activeSession?.localDraft?.mentions ?? []);
  const [attachments, setAttachments] = useCanvasDraftField<AssetRef[]>(composerKey, setup?.draft.attachments ?? activeSession?.localDraft?.attachments ?? []);
  const draftKey = agentDraftKey(activeProjectId, canvas?.id, activeSession?.id);
  const rejected = useAppStore((s) => s.rejectedTurns[draftKey]);
  const [explicitSelection, setSelection] = useState<{ key: string; values: AgentExplicitSettings }>();
  const choices = explicitSelection?.key === draftKey ? explicitSelection.values : {};
  const setChoices = (values: AgentExplicitSettings) => setSelection({ key: draftKey, values });
  const [uploadingFiles, setUploadingFiles] = useState(false);
  const [draggingFiles, setDraggingFiles] = useState(false);
  const [activePopover, setActivePopover] = useState<AgentComposerPopover | null>(null);
  const attachOpen = activePopover === 'attach';
  const mentionOpen = activePopover === 'mention';
  const slashOpen = activePopover === 'slash';
  const settingsOpen = activePopover === 'settings';
  const closePopovers = useCallback(() => setActivePopover(null), []);
  const closeSettingsPopover = useCallback(
    () => setActivePopover((cur) => setComposerPopoverOpen(cur, 'settings', false)),
    [],
  );
  const [projectFiles, setProjectFiles] = useState<
    Array<{
      relativePath: string;
      name: string;
      kind: AssetKind;
      mimeType: string;
      sizeBytes?: number;
      url?: string;
    }>
  >([]);
  const [mentionTab, setMentionTab] = useState<MentionTab>('node');
  const [slashQuery, setSlashQuery] = useState('');
  const portalContainer = React.use(PortalContainer);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [queueOpen, setQueueOpen] = useState(true);
  const [followUpMode, setFollowUpMode] = useState<AgentFollowUpMode>('queue');
  const [editingQueueId, setEditingQueueId] = useState<string | null>(null);
  const [editingQueueText, setEditingQueueText] = useState('');
  const [draftMode, setDraftMode] = useState<AgentExecutionMode>('auto');

  const [tasks, setTasks] = useState<Record<string, CanvasTask | undefined>>({});
  const setTask = useCallback((key: string, task?: CanvasTask) => {
    setTasks(current => ({ ...current, [key]: task }));
  }, []);
  const taskKey = canvasTaskKey(activeSession, accountStatus);
  const task = tasks[taskKey];
  const createdByAgent = !!activeProject?.canvases.find(ref => ref.id === activeCanvasId)?.agentSourceCanvasId;

  const activeChoiceCardDraftRef = useRef<AgentChoiceCardDraft | null>(null);
  const streamRef = useRef<HTMLDivElement>(null);
  const isNearBottomRef = useRef(true);
  const scrollRafRef = useRef<number | null>(null);
  const sendingRef = useRef(false);
  const composerRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const panelDragDepthRef = useRef(0);
  const attachmentsRef = useRef<AssetRef[]>([]);
  attachmentsRef.current = attachments;

  // Draft agent/model/reasoning before a session exists
  const persistedDefault = lastAgentSelection ?? userSettings.defaultAgent;
  const defaultAgentId = canonicalAgentId(persistedDefault?.agentId);
  const defaultReasoning = persistedDefault?.reasoning;

  const currentAgentId = canonicalAgentId(activeSession?.agentId ?? defaultAgentId);
  const selection = useAgentTextModels(
    currentAgentId,
    activeSession?.modelId ?? persistedDefault?.modelId,
    undefined,
    'session',
  );
  const currentModelId = selection.selectedModelId;
  const [serviceChoice, setServiceChoice] = useState<{ sessionId: string; modelId: string }>();
  const setActiveSession = useAppStore(s => s.setActiveSession);
  const bound = currentAgentId === 'opentv-native' ? activeSession?.textTarget : undefined;
  const liveTarget = useTextTarget(bound?.providerId);
  const paused = currentAgentId === 'opentv-native' && !!activeSession && (
    bound ? liveTarget !== undefined && liveTarget?.id !== bound.id
      : !!(activeSession.textOnly || activeSession.state !== 'running' && hasTextHistory(activeSession))
  );
  const switching = !!serviceChoice && serviceChoice.sessionId === activeSession?.id;
  const isolated = !!activeSession?.textOnly || paused || switching;
  const signedIn = useAppStore((s) => s.accountStatus?.signedIn);
  const needsSelection = currentAgentId === 'opentv-native' && !!activeSession?.modelId && !currentModelId;
  const previewModelId =
    needsSelection && !signedIn
      ? selection.textModels.find(
          (m) => m.id === activeSession?.modelId && m.providerKind === 'atlascloud',
        )?.id
      : undefined;
  const currentReasoning = activeSession?.reasoning ?? defaultReasoning;
  const currentMode: AgentExecutionMode = activeSession?.mode ?? draftMode;
  const currentPermissionMode: AgentPermissionMode =
    (activeSession ? activeSession.permissionMode : userSettings.permissionMode) ?? 'auto';

  const discoveredAgents = allLocalAgents.length > 0 ? allLocalAgents : localAgents;

  const activeAgentInfo = useMemo<LocalAgentInfo | undefined>(() => {
    if (currentAgentId === 'opentv-native') {
      return {
        id: 'opentv-native',
        label: isZh ? `${BRAND.displayName} 智能导演` : `${BRAND.displayName} Native`,
        bin: 'builtin',
        installed: true,
        builtin: true,
        supportsMcp: true,
        auth: 'ready',
        models: models.filter((m) => m.modality === 'text').map((m) => m.id),
      };
    }
    return discoveredAgents.find((a) => a.id === currentAgentId);
  }, [currentAgentId, discoveredAgents, models, isZh]);

  const engineLabel = activeAgentInfo?.label || currentAgentId;

  const authRecovery = useMemo<AgentAuthRecoveryInfo>(() => {
    const alts: Array<{ id: string; label: string }> = [];
    if (currentAgentId !== 'opentv-native') {
      alts.push({
        id: 'opentv-native',
        label: isZh ? `${BRAND.displayName} 智能导演` : `${BRAND.displayName} Native`,
      });
    }
    for (const ag of discoveredAgents) {
      if (ag.id !== currentAgentId && ag.installed && ag.auth !== 'missing') {
        alts.push({ id: ag.id, label: ag.label });
      }
    }
    const inferredLoginCmd =
      activeAgentInfo?.id === 'codex'
        ? 'codex login'
        : activeAgentInfo?.id === 'claude' || activeAgentInfo?.id === 'openclaude'
          ? 'claude login'
          : activeAgentInfo?.id === 'gemini'
            ? 'gemini auth login'
            : activeAgentInfo?.loginHint && /^[a-z0-9_-]+\s+\S+/i.test(activeAgentInfo.loginHint.trim())
              ? activeAgentInfo.loginHint.trim()
              : undefined;
    return {
      agentLabel: engineLabel,
      loginCommand: inferredLoginCmd,
      loginHint: activeAgentInfo?.loginHint,
      alternatives: alts,
    };
  }, [currentAgentId, discoveredAgents, engineLabel, activeAgentInfo, isZh]);

  useEffect(() => {
    if (activeProjectId && activeCanvasId) {
      void loadSessions(activeProjectId, activeCanvasId);
    }
  }, [activeProjectId, activeCanvasId, loadSessions]);

  // Clear transient canvas-scoped composer state when switching canvases or projects
  useEffect(() => {
    closePopovers();
    setDrawerOpen(false);
    setEditingQueueId(null);
    setEditingQueueText('');
    setDraftMode(createdByAgent ? 'canvas-only' : 'auto');
  }, [activeProjectId, activeCanvasId, createdByAgent, closePopovers]);

  const scheduleScrollToBottom = useCallback((force = false) => {
    if (force) isNearBottomRef.current = true;
    if (!isNearBottomRef.current) return;
    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = window.requestAnimationFrame(() => {
      scrollRafRef.current = null;
      const el = streamRef.current;
      if (!el || !isNearBottomRef.current) return;
      el.scrollTop = el.scrollHeight;
    });
  }, []);

  const handleStreamScroll = useCallback(() => {
    const el = streamRef.current;
    if (!el) return;
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    isNearBottomRef.current = distFromBottom < 96;
  }, []);

  useEffect(() => {
    return () => {
      if (scrollRafRef.current !== null) {
        window.cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
    };
  }, []);

  // Reset choice card draft & snap scroll when switching sessions
  useEffect(() => {
    activeChoiceCardDraftRef.current = null;
    scheduleScrollToBottom(true);
  }, [activeSession?.id, scheduleScrollToBottom]);

  // Mark active session completed turn as read when viewed
  useEffect(() => {
    if (activeSession && agentDock !== 'closed' && activeSession.state !== 'running') {
      markRead(summarizeAgentSession(activeSession));
    }
  }, [activeSession, agentDock, markRead]);

  useEffect(() => {
    setSelection((prev) => (prev?.key === draftKey ? prev : undefined));
  }, [draftKey]);

  useEffect(() => {
    if (!rejected || sending) return;
    // A first send can create a session and change the draft key before it fails.
    // Restore its settings only when the composer still holds the submitted draft.
    const empty = !input && !mentions.length && !attachments.length;
    const unchanged =
      input === rejected.content &&
      (mentions === rejected.mentions || (!mentions.length && !rejected.mentions?.length)) &&
      (attachments === rejected.attachments || (!attachments.length && !rejected.attachments?.length));
    if (empty) {
      setInput(rejected.content);
      setMentions(rejected.mentions ?? []);
      setAttachments(rejected.attachments ?? []);
    }
    if (empty || unchanged) {
      setSelection({ key: draftKey, values: rejected.explicitSettings ?? {} });
      if (rejected.followUpMode) setFollowUpMode(rejected.followUpMode);
    }
    useAppStore.setState(({ rejectedTurns }) => {
      const remaining = { ...rejectedTurns };
      delete remaining[draftKey];
      return { rejectedTurns: remaining };
    });
  }, [draftKey, rejected, sending, input, mentions, attachments, setInput, setMentions, setAttachments]);

  // Coalesced sticky auto-scroll during streaming (never fights user scroll-up)
  const lastMsgLen = activeSession?.messages.at(-1)?.content.length ?? 0;
  useEffect(() => {
    scheduleScrollToBottom(false);
  }, [
    activeSession?.messages.length,
    lastMsgLen,
    activeSession?.turnActivity?.phase,
    activeSession?.approvals?.length,
    activeSession?.state,
    scheduleScrollToBottom,
  ]);

  // Set webkitdirectory attribute for folder upload input
  useEffect(() => {
    if (folderInputRef.current) {
      folderInputRef.current.setAttribute('webkitdirectory', '');
    }
  }, []);

  // Load live project files when the file tab in mention popover opens
  useEffect(() => {
    if (!mentionOpen || mentionTab !== 'file' || !activeProjectId) return;
    let cancelled = false;
    api
      .listProjectFiles(activeProjectId)
      .then((files) => {
        if (!cancelled) setProjectFiles(files);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [mentionOpen, mentionTab, activeProjectId]);

  // Reset attachments when switching projects
  useEffect(() => {
    setAttachments([]);
    setProjectFiles([]);
  }, [activeProjectId]);

  // Dismiss inline composer popovers on outside click and all popovers/drawer on Escape.
  // Portaled settings Popover manages its own outside-press dismissal so clicks inside PopoverContent stay intact.
  useEffect(() => {
    const isInlineOpen = isAnyComposerPopoverOpen(activePopover, AGENT_INLINE_COMPOSER_POPOVERS);
    if (!isInlineOpen && !drawerOpen && activePopover === null) return;
    const onDown = (e: MouseEvent) => {
      if (isInlineOpen && composerRef.current && !composerRef.current.contains(e.target as Node)) {
        setActivePopover((cur) => dismissComposerPopovers(cur, AGENT_INLINE_COMPOSER_POPOVERS));
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setActivePopover(null);
        setDrawerOpen(false);
      }
    };
    if (isInlineOpen) window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      if (isInlineOpen) window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [activePopover, drawerOpen]);

  const unreadCount = useMemo(() => {
    const curProjectTasks = sessions.map((s) => summarizeAgentSession(s, activeProject?.name));
    const allMap = new Map<string, ReturnType<typeof summarizeAgentSession>>();
    for (const t of agentTasks) allMap.set(`${t.projectId}:${t.id}`, t);
    for (const t of curProjectTasks) allMap.set(`${t.projectId}:${t.id}`, t);
    let count = 0;
    for (const t of allMap.values()) {
      if (isUnread(t)) count += 1;
    }
    return count;
  }, [sessions, agentTasks, activeProject?.name, isUnread]);

  const mentionCandidates = useMemo<Record<Exclude<MentionTab, 'model'>, MentionItem[]>>(() => {
    const nodes = (canvas?.nodes ?? []).map<MentionItem>((n) => ({
      kind: 'node',
      id: n.id,
      label: n.data.label,
      sublabel: n.type,
      value: `@node:${n.id}`,
      nodeType: n.type,
    }));

    const entities = (activeProject?.entities ?? []).map<MentionItem>((e) => ({
      kind: 'entity',
      id: e.id,
      label: e.name,
      sublabel: e.kind,
      value: `@entity:${e.id}`,
    }));

    const fileList: MentionItem[] =
      projectFiles.length > 0
        ? projectFiles.map((f) => ({
            kind: 'file',
            id: f.relativePath,
            label: f.name,
            sublabel: [f.relativePath, formatFileSize(f.sizeBytes)].filter(Boolean).join(' · '),
            value: f.relativePath,
            relativePath: f.relativePath,
          }))
        : [
            {
              kind: 'file',
              id: 'project.json',
              label: 'project.json',
              sublabel: isZh ? '项目配置与设定集' : 'Project metadata',
              value: 'project.json',
              relativePath: 'project.json',
            },
            ...(activeProject?.canvases ?? []).map<MentionItem>((c) => ({
              kind: 'file',
              id: c.file,
              label: c.name || c.file,
              sublabel: c.file,
              value: c.file,
              relativePath: c.file,
            })),
          ];

    return { node: nodes, entity: entities, file: fileList };
  }, [canvas?.nodes, activeProject, projectFiles, isZh]);

  const slashCommands = useMemo(
    () => [
      {
        cmd: '/plan',
        icon: <RiCompass3Line size={13} aria-hidden="true" />,
        label: isZh ? '切换方案规划模式' : 'Switch to Plan mode',
        action: 'mode:plan',
      },
      {
        cmd: '/ask',
        icon: <RiShieldCheckLine size={13} aria-hidden="true" />,
        label: isZh ? '开启逐步确认操作模式' : 'Enable step-by-step approvals',
        action: 'perm:on-request',
      },
      {
        cmd: '/compact',
        icon: <CompactContextIcon size={13} aria-hidden="true" />,
        label: isZh ? '压缩当前会话上下文' : 'Summarize & compact context',
        action: 'compact',
      },
      {
        cmd: '/export',
        icon: <RiDownload2Line size={13} aria-hidden="true" />,
        label: isZh ? '导出 Markdown 剧本与记录' : 'Download Markdown transcript',
        action: 'export',
      },
      {
        cmd: '/story',
        icon: <RiFilmLine size={13} aria-hidden="true" />,
        label: isZh ? '创建古风短剧分镜工作流' : 'Create short-drama workflow',
        text: isZh
          ? '为我策划一部 4 个镜头的古风短剧分镜，先和我分步确认风格、节奏和配音方案，再搭建完整画布。'
          : 'Plan a 4-shot drama storyboard, walk me through style, pacing, and voiceover choices step by step, then build the workflow.',
      },
      {
        cmd: '/storyboard',
        icon: <RiMagicLine size={13} aria-hidden="true" />,
        label: isZh ? '检查画布并补全下游节点' : 'Inspect canvas & complete pipeline',
        text: isZh
          ? '检查当前画布节点与人物设定，给出清晰的分步执行计划，并补全缺失的分镜生图、生视频和配音剪辑链路。'
          : 'Inspect existing canvas nodes and characters, lay out a step-by-step plan, and wire missing media nodes.',
      },
    ],
    [isZh],
  );

  const selectedNodes = (canvas?.nodes ?? []).filter((n) => selectedNodeIds.includes(n.id));
  const mediaSources = providers
    .filter(
      (provider) =>
        provider.kind !== 'openai-compatible' ||
        models.some((model) => model.providerId === provider.id && model.modality !== 'text' && isModelAvailable(model)),
    )
    .map((provider) => {
      const ready =
        provider.enabled &&
        (provider.kind === 'opendesign-account'
          ? accountStatus?.signedIn
          : provider.kind === 'local-video' || hasConfiguredRemoteProvider(null, [provider]));
      return {
        value: provider.id,
        label: ready ? provider.name : provider.name + (isZh ? ' · 未配置' : ' · Not configured'),
        disabled: !ready,
      };
    });

  const changeSession = async (patch: {
    mode?: AgentExecutionMode;
    permissionMode?: AgentPermissionMode;
  }) => {
    if (!activeProjectId || !activeCanvasId || updating || sending) return;
    if (patch.mode === 'auto' && currentMode !== 'auto' && createdByAgent &&
      !await useAppStore.getState().requestConfirmation(isZh
        ? `允许在「${canvas?.name}」生成媒体？整图运行仍需另行选择。`
        : `Allow media generation in ${canvas?.name}? Running the whole canvas still requires a separate choice.`)) return;
    const values = { ...choices };
    if (patch.mode) {
      values.mode = patch.mode;
      if (patch.mode === 'plan' || values.executionScope === 'all') delete values.executionScope;
    }
    if (!activeSession) {
      if (patch.mode) setDraftMode(patch.mode);
      if (patch.permissionMode) void updateUserSettings({ permissionMode: patch.permissionMode });
      setChoices(values);
      return;
    }
    setUpdating(true);
    try {
      const session = await updateAgentSession(activeProjectId, activeSession.id, patch);
      if (session) setChoices(values);
    } finally {
      setUpdating(false);
    }
  };

  const modelsLoaded = useAppStore((s) => s.modelsLoaded);
  const modelsStatus = useAppStore((s) => s.modelsStatus);
  const modelsLoading = modelsStatus !== 'error' && (!modelsLoaded || modelsStatus === 'loading' || modelsStatus === 'idle');

  const latestCtxRef = useRef({
    activeProjectId,
    activeCanvasId,
    activeSession,
    currentAgentId,
    currentModelId,
    currentReasoning,
    currentMode,
    currentPermissionMode,
    followUpMode,
    mentions,
    attachments,
    selectedNodeIds,
    discoveredAgents,
    choices,
    selectedNodes,
    mediaSources,
    draftKey,
    taskKey,
    task,
    setInput,
    setMentions,
    setAttachments,
    canUseModel: selection.canUseModel,
    signedIn,
    needsSelection,
    modelsLoading,
    isolated,
    isZh,
  });
  latestCtxRef.current = {
    activeProjectId,
    activeCanvasId,
    activeSession,
    currentAgentId,
    currentModelId,
    currentReasoning,
    currentMode,
    currentPermissionMode,
    followUpMode,
    mentions,
    attachments,
    selectedNodeIds,
    discoveredAgents,
    choices,
    selectedNodes,
    mediaSources,
    draftKey,
    taskKey,
    task,
    setInput,
    setMentions,
    setAttachments,
    canUseModel: selection.canUseModel,
    signedIn,
    needsSelection,
    modelsLoading,
    isolated,
    isZh,
  };

  const handleModelPickerSelect = useCallback(
    async (next: { agentId: string; modelId: string; reasoning?: string }) => {
      if (next.agentId !== 'opentv-native') {
        void rememberAgentSelection({
          agentId: next.agentId,
          modelId: next.modelId,
          reasoning: next.reasoning,
        });
      }
      const ctx = latestCtxRef.current;
      const switchingEngine = next.agentId !== ctx.currentAgentId;
      const safeAgent = normalizeTrackingAgentId(next.agentId);
      const safeModel = normalizeTrackingModelId(next.modelId);
      if (switchingEngine) {
        trackUiClick('agent_panel', 'select_agent', {
          option_value: safeAgent,
          ...(safeModel ? { model_id: safeModel } : {}),
          ...(ctx.activeProjectId ? { work_id: ctx.activeProjectId } : {}),
          ...(ctx.activeSession?.id ? { chat_id: ctx.activeSession.id } : {}),
        });
      }
      if (next.modelId !== ctx.currentModelId || !switchingEngine) {
        trackUiClick('agent_panel', 'select_model', {
          option_value: safeAgent,
          ...(safeModel ? { model_id: safeModel } : {}),
          ...(ctx.activeProjectId ? { work_id: ctx.activeProjectId } : {}),
          ...(ctx.activeSession?.id ? { chat_id: ctx.activeSession.id } : {}),
        });
      }
      if (!switchingEngine && next.agentId === 'opentv-native' && ctx.activeSession &&
          ctx.activeSession.textTarget && textServiceId(next.modelId) !== ctx.activeSession.textTarget.providerId) {
        // Enter can arrive before React commits the service-switch confirmation.
        latestCtxRef.current = { ...ctx, isolated: true };
        setServiceChoice({ sessionId: ctx.activeSession.id, modelId: next.modelId });
        return;
      }
      const nextAgentLabel =
        next.agentId === 'opentv-native'
          ? ctx.isZh
            ? `${BRAND.displayName} 智能导演`
            : `${BRAND.displayName} Native`
          : ctx.discoveredAgents.find((a) => a.id === next.agentId)?.label || next.agentId;

      if (ctx.activeProjectId && ctx.activeCanvasId) {
        await saveAgentSelection(
          ctx.activeProjectId,
          ctx.activeCanvasId,
          ctx.activeSession?.id,
          next,
          (id) =>
            id
              ? updateAgentSession(ctx.activeProjectId!, id, {
                  agentId: next.agentId,
                  modelId: next.modelId,
                  reasoning: next.reasoning ?? '',
                })
              : createSession(ctx.activeProjectId!, {
                  agentId: next.agentId,
                  modelId: next.modelId,
                  reasoning: next.reasoning,
                  mode: ctx.currentMode,
                  permissionMode: ctx.currentPermissionMode,
                  canvasId: ctx.activeCanvasId ?? undefined,
                }),
        );
        if (ctx.activeSession && switchingEngine && ctx.activeSession.messages.length > 0) {
          pushToast(
            ctx.isZh
              ? `已切换至 ${nextAgentLabel}，下一轮将自动携带对话上下文`
              : `Switched to ${nextAgentLabel} — conversation context will carry over`,
            'info',
          );
        }
      } else if (ctx.activeProjectId && ctx.activeSession) {
        await updateAgentSession(ctx.activeProjectId, ctx.activeSession.id, {
          agentId: next.agentId,
          modelId: next.modelId,
          reasoning: next.reasoning ?? '',
        });
        if (switchingEngine && ctx.activeSession.messages.length > 0) {
          pushToast(
            ctx.isZh
              ? `已切换至 ${nextAgentLabel}，下一轮将自动携带对话上下文`
              : `Switched to ${nextAgentLabel} — conversation context will carry over`,
            'info',
          );
        }
      } else if (ctx.activeProjectId) {
        await createSession(ctx.activeProjectId, {
          agentId: next.agentId,
          modelId: next.modelId,
          reasoning: next.reasoning,
          mode: ctx.currentMode,
          permissionMode: ctx.currentPermissionMode,
          canvasId: ctx.activeCanvasId ?? undefined,
        });
      }
    },
    [updateAgentSession, createSession, pushToast, rememberAgentSelection],
  );

  const handleQuickSwitchAgent = useCallback(
    async (targetAgentId: string) => {
      const ctx = latestCtxRef.current;
      const target =
        targetAgentId === 'opentv-native'
          ? undefined
          : ctx.discoveredAgents.find((a) => a.id === targetAgentId);
      const items = target ? getAgentModelItems(target) : [];
      const nextModel =
        targetAgentId === 'opentv-native'
          ? DEFAULT_MODEL_BY_MODALITY.text
          : items[0]?.id || 'default';
      await handleModelPickerSelect({
        agentId: targetAgentId,
        modelId: nextModel,
      });
    },
    [handleModelPickerSelect],
  );

  const handleUpdateMode = async (nextMode: AgentExecutionMode) => {
    setDraftMode(nextMode);
    if (activeProjectId && activeSession) {
      await updateAgentSession(activeProjectId, activeSession.id, { mode: nextMode });
    }
  };

  const handleUpdatePermissionMode = async (nextPerm: AgentPermissionMode) => {
    trackUiClick('agent_panel', 'toggle_permission', {
      option_value: nextPerm,
      ...(activeProjectId ? { work_id: activeProjectId } : {}),
      ...(activeSession?.id ? { chat_id: activeSession.id } : {}),
    });
    closeSettingsPopover();
    if (activeProjectId && activeSession) {
      await updateAgentSession(activeProjectId, activeSession.id, { permissionMode: nextPerm });
    } else {
      await updateUserSettings({ permissionMode: nextPerm });
    }
  };

  const handleFilesUpload = useCallback(
    async (fileInput: FileList | File[] | null) => {
      const ctx = latestCtxRef.current;
      const incoming = fileInput ? Array.from(fileInput) : [];
      if (!incoming.length || !ctx.activeProjectId || uploadingFiles) return;
      if ((ctx.activeSession?.approvals?.length ?? 0) > 0) return;

      const availableSlots = Math.max(0, MAX_COMPOSER_FILES - attachmentsRef.current.length);
      if (availableSlots === 0) {
        pushToast(
          ctx.isZh
            ? `最多可同时附加 ${MAX_COMPOSER_FILES} 个文件`
            : `Up to ${MAX_COMPOSER_FILES} files can be attached`,
          'warning',
        );
        return;
      }

      const validFiles: File[] = [];
      let skippedEmpty = 0;
      let skippedLarge = 0;
      let skippedLimit = 0;
      for (const file of incoming) {
        if (!file.size) {
          skippedEmpty += 1;
          continue;
        }
        if (file.size > MAX_UPLOAD_FILE_BYTES) {
          skippedLarge += 1;
          continue;
        }
        if (validFiles.length >= availableSlots) {
          skippedLimit += 1;
          continue;
        }
        validFiles.push(file);
      }

      if (skippedLarge > 0) {
        pushToast(
          ctx.isZh ? '部分文件超过 50 MB 限制，已跳过' : 'Skipped files exceeding 50 MB limit',
          'warning',
        );
      } else if (skippedEmpty > 0) {
        pushToast(ctx.isZh ? '空文件无法上传，已跳过' : 'Skipped empty file(s)', 'warning');
      } else if (skippedLimit > 0) {
        pushToast(
          ctx.isZh
            ? `最多可同时附加 ${MAX_COMPOSER_FILES} 个文件，超出部分已忽略`
            : `Up to ${MAX_COMPOSER_FILES} files can be attached; extra files were skipped`,
          'warning',
        );
      }

      if (!validFiles.length) return;
      setActivePopover((cur) => dismissComposerPopovers(cur, ['attach', 'mention']));
      setUploadingFiles(true);
      try {
        const uploaded: AssetRef[] = [];
        for (const file of validFiles) {
          const item = await api.uploadAsset(ctx.activeProjectId, file);
          uploaded.push(item);
        }
        void refreshProjectAssets(ctx.activeProjectId);
        setAttachments((prev) => {
          const next = [...prev];
          for (const item of uploaded) {
            if (!next.some((existing) => existing.relativePath === item.relativePath)) {
              next.push(item);
            }
          }
          return next.slice(0, MAX_COMPOSER_FILES);
        });
        const ta = composerRef.current?.querySelector<HTMLTextAreaElement>('textarea');
        requestAnimationFrame(() => ta?.focus());
      } catch (err) {
        pushToast(
          err instanceof Error
            ? err.message
            : ctx.isZh
              ? '上传文件失败'
              : 'Failed to upload file',
          'error',
        );
      } finally {
        setUploadingFiles(false);
        if (fileInputRef.current) fileInputRef.current.value = '';
        if (folderInputRef.current) folderInputRef.current.value = '';
      }
    },
    [uploadingFiles, pushToast, refreshProjectAssets],
  );

  const handleSendText = useCallback(
    async (
      textToSend: string,
      extra?: {
        clearInput?: boolean;
        retry?: AgentSession['messages'][number];
        choiceCardResponse?: AgentChoiceCardResponse;
      },
    ): Promise<boolean> => {
      const ctx = latestCtxRef.current;
      if (ctx.isolated) return false;
      const trimmed = textToSend.trim();
      const currentAttachments = extra?.clearInput !== false ? ctx.attachments : extra.retry?.attachments ?? [];
      if ((!trimmed && currentAttachments.length === 0) || !ctx.activeProjectId || !ctx.activeCanvasId) return false;
      if ((ctx.activeSession?.approvals?.length ?? 0) > 0) return false;
      if (sendingRef.current) return false;
      const turnChoices = { ...ctx.choices };
      if (ctx.currentMode === 'plan') delete turnChoices.executionScope;
      if (turnChoices.executionScope === 'selected' && !ctx.selectedNodes.length) {
        pushToast(ctx.isZh ? '请先选择本轮允许运行的节点。' : 'Select nodes to allow for this turn.', 'warning');
        return false;
      }
      const pending = hasPendingSelection(canvasKey(ctx.activeProjectId, ctx.activeCanvasId));
      if (!pending && ctx.activeSession && !ctx.currentModelId) {
        const signIn = ctx.signedIn === false && ctx.activeSession.modelId?.startsWith('opendesign:');
        pushToast(
          ctx.modelsLoading
            ? ctx.isZh
              ? '正在加载模型…'
              : 'Loading models…'
            : signIn
              ? ctx.isZh
                ? '请先登录 OpenDesign 账号。'
                : 'Sign in to OpenDesign first.'
              : ctx.needsSelection
                ? ctx.isZh
                  ? '请先选择可用模型。'
                  : 'Select an available model first.'
                : ctx.isZh
                  ? '暂无可用模型，请在设置中检查模型配置。'
                  : 'No models available. Check model settings.',
          'warning',
        );
        return false;
      }
      if (!pending && ctx.activeSession && !ctx.canUseModel()) return false;

      let finalContent =
        trimmed ||
        (ctx.isZh
          ? `请查看并处理我上传的文件（${currentAttachments.map((a) => a.name).join('、')}）。`
          : `Please inspect and work with my attached file(s): ${currentAttachments.map((a) => a.name).join(', ')}.`);
      let finalChoiceResponse = extra?.choiceCardResponse;

      // Merge dirty ChoiceCard draft if the user customized card options and typed extra notes in composer
      if (!finalChoiceResponse && extra?.clearInput !== false) {
        const draft = activeChoiceCardDraftRef.current;
        if (draft?.isDirty) {
          const items = summarizeChoiceCardSelections(draft.card, draft.selections);
          if (items.length > 0) {
            const summaryLines = items.map(
              (item) => `- ${item.groupLabel}: ${item.optionLabels.join(', ')}`,
            );
            finalContent = [
              ctx.isZh ? '按以下确认方案继续：' : 'Proceed with these choices:',
              ...summaryLines,
              '',
              ctx.isZh ? `补充说明：${finalContent}` : `Additional notes: ${finalContent}`,
            ].join('\n');
            finalChoiceResponse = {
              cardId: draft.card.id,
              selections: draft.selections,
              usedDefaults: false,
            };
            activeChoiceCardDraftRef.current = null;
          }
        }
      }

      const clearDraft = () => {
        setSelection((prev) => (prev?.key === ctx.draftKey ? undefined : prev));
        if (extra?.clearInput === false) return;
        if (ctx.task) setTask(ctx.taskKey);
        ctx.setInput((value) => (value === textToSend ? '' : value));
        ctx.setMentions((value) => (value === ctx.mentions ? [] : value));
        ctx.setAttachments([]);
        closePopovers();
      };

      const currentMentions = extra?.clearInput !== false ? ctx.mentions : extra.retry?.mentions ?? [];
      const explicitSettings = Object.values(turnChoices).some(Boolean) ? turnChoices : undefined;

      // Snap to bottom and immediately apply 0ms optimistic turn update before network round-trip.
      scheduleScrollToBottom(true);
      sendingRef.current = true;
      setSending(true);
      setSelection(undefined);
      try {
        const accepted = await startAgentTurn(
          ctx.activeProjectId,
          ctx.activeSession?.id,
          {
            content: finalContent,
            reasoning: ctx.currentReasoning,
            mode: ctx.currentMode,
            permissionMode: ctx.currentPermissionMode,
            followUpMode: ctx.followUpMode,
            mentions: currentMentions,
            attachments: currentAttachments.length ? currentAttachments : undefined,
            selectedNodeIds: ctx.selectedNodeIds,
            explicitSettings,
            choiceCardResponse: finalChoiceResponse,
            canvasId: ctx.activeCanvasId,
          },
          { implicitModelId: ctx.currentModelId, onSetupAccepted: clearDraft, resumeRevision: ctx.task?.filled ? ctx.task.revision : undefined },
        );
        if (accepted) clearDraft();
        return accepted;
      } finally {
        sendingRef.current = false;
        setSending(false);
      }
    },
    [startAgentTurn, scheduleScrollToBottom, setTask],
  );

  const handleCopyText = useCallback(
    (text: string) => {
      void navigator.clipboard?.writeText(text);
      pushToast(latestCtxRef.current.isZh ? '已复制到剪贴板' : 'Copied to clipboard', 'info');
    },
    [pushToast],
  );

  const handleChoiceSubmit = useCallback(
    (summaryText: string, choiceCardResponse: AgentChoiceCardResponse) =>
      handleSendText(summaryText, { clearInput: false, choiceCardResponse }),
    [handleSendText],
  );

  const handleChoiceCardDraftChange = useCallback((draft: AgentChoiceCardDraft | null) => {
    activeChoiceCardDraftRef.current = draft;
  }, []);

  const handleContinueTurn = useCallback(
    (promptText: string) => {
      const last = latestCtxRef.current.activeSession?.messages.at(-1);
      const retry = last?.role === 'user' && last.omitFromContext ? last : undefined;
      void handleSendText(retry?.content ?? promptText, { clearInput: false, retry });
    },
    [handleSendText],
  );

  const handleSwitchAgentCallback = useCallback(
    (agentId: string) => {
      void handleQuickSwitchAgent(agentId);
    },
    [handleQuickSwitchAgent],
  );

  const handleSignInAgent = useCallback(() => {
    openModal('settings', 'local');
  }, [openModal]);

  const handleDockedApprove = useCallback(
    async (approvalId: string, decision: 'approve' | 'deny' | 'session', alwaysAllow?: boolean) => {
      const ctx = latestCtxRef.current;
      if (!ctx.activeProjectId || !ctx.activeSession) return;
      await approveAgentAction(
        ctx.activeProjectId,
        ctx.activeSession.id,
        approvalId,
        decision,
        alwaysAllow,
      );
    },
    [approveAgentAction],
  );

  const addMention = useCallback((item: MentionItem) => {
    setMentions((prev) =>
      prev.some((m) => m.kind === item.kind && m.id === item.id) ? prev : [...prev, item],
    );
    if (item.kind === 'model') {
      setInput(stripTrailingMentionTrigger);
    } else {
      const token = item.kind === 'file' ? `@file:${item.label} ` : `${item.value} `;
      setInput((prev) =>
        prev.endsWith('@') ? `${prev.slice(0, -1)}${token}` : `${prev}${prev ? ' ' : ''}${token}`,
      );
    }
    setActivePopover((cur) => setComposerPopoverOpen(cur, 'mention', false));
  }, []);

  useEffect(() => {
    if (!pendingAgentMention) return;
    addMention(pendingAgentMention);
    queueAgentMention(null);
    const ta = composerRef.current?.querySelector<HTMLTextAreaElement>('textarea');
    ta?.focus();
  }, [pendingAgentMention, addMention, queueAgentMention]);

  useEffect(() => {
    if (slashOpen && !skillsLoaded && !skillsLoading && !skillsError) {
      void refreshSkills();
    }
  }, [slashOpen, skillsLoaded, skillsLoading, skillsError, refreshSkills]);

  const filteredSlashSkills = useMemo(() => {
    const enabled = skills.filter((s) => s.enabled);
    const q = slashQuery.trim().toLowerCase();
    if (!q) return enabled;
    return enabled.filter(
      (s) =>
        s.slashCommand.toLowerCase().includes(q) ||
        s.id.toLowerCase().includes(q) ||
        s.titleZh.toLowerCase().includes(q) ||
        s.titleEn.toLowerCase().includes(q) ||
        s.tags.some((tag) => tag.toLowerCase().includes(q)),
    );
  }, [skills, slashQuery]);

  const applySlashSkill = (skill: (typeof skills)[number]) => {
    setMentions((prev) =>
      prev.some((m) => m.kind === 'skill' && m.id === skill.id)
        ? prev
        : [
            ...prev,
            {
              kind: 'skill',
              id: skill.id,
              label: isZh ? skill.titleZh : skill.titleEn,
              sublabel: skill.slashCommand,
              value: skill.slashCommand,
            },
          ],
    );
    trackSkillMarketplaceAction('mount_skill', {
      skill_id: publicSkillTrackingId(skill),
      source: 'agent_slash',
    });
    setInput((prev) => prev.replace(/(^|\s)\/[a-z0-9-]*$/i, '$1'));
    setSlashQuery('');
    setActivePopover((cur) => setComposerPopoverOpen(cur, 'slash', false));
  };

  const applySlashCommand = async (cmd: (typeof slashCommands)[number]) => {
    setActivePopover((cur) => setComposerPopoverOpen(cur, 'slash', false));
    setSlashQuery('');
    if (cmd.action === 'mode:plan') {
      await changeSession({ mode: 'plan' });
      setInput('');
      return;
    }
    if (cmd.action === 'perm:on-request') {
      await changeSession({ permissionMode: 'on-request' });
      setInput('');
      return;
    }
    if (cmd.action === 'compact' && activeProjectId && activeSession) {
      await compactAgentSession(activeProjectId, activeSession.id);
      setInput('');
      return;
    }
    if (cmd.action === 'export' && activeProjectId && activeSession) {
      window.open(api.getAgentSessionExportUrl(activeProjectId, activeSession.id), '_blank');
      setInput('');
      return;
    }
    if (cmd.text) {
      setInput(cmd.text);
    }
  };

  const panelVisible = Boolean(activeProjectId && agentDock !== 'closed');
  const isAgentEmpty = Boolean(
    panelVisible &&
      (!activeSession || (activeSession.messages.length === 0 && activeSession.errorCode !== 'QUEUE_BLOCKED')),
  );

  useElementViewed(
    panelVisible,
    panelVisible ? `agent_panel:${activeProjectId}:${agentDock}` : null,
    'agent_panel',
    'panel',
    { option_value: agentDock, ...(activeProjectId ? { work_id: activeProjectId } : {}) },
  );
  useElementViewed(
    isAgentEmpty,
    isAgentEmpty ? `agent_panel:empty:${activeProjectId}:${activeCanvasId ?? 'none'}` : null,
    'agent_panel',
    'empty_state',
    activeProjectId ? { work_id: activeProjectId } : undefined,
  );
  useElementViewed(
    panelVisible && drawerOpen,
    panelVisible && drawerOpen ? `agent_panel:sessions:${activeProjectId}` : null,
    'agent_panel',
    'session_drawer',
    activeProjectId ? { work_id: activeProjectId } : undefined,
  );
  useElementViewed(
    panelVisible && settingsOpen,
    panelVisible && settingsOpen ? `agent_panel:settings:${activeProjectId}` : null,
    'agent_panel',
    'settings_popover',
    activeProjectId ? { work_id: activeProjectId } : undefined,
  );

  if (!activeProjectId) return null;

  const isRunning = activeSession?.state === 'running';
  const pendingApprovals = activeSession?.approvals ?? [];
  const activeApproval = pendingApprovals[0] ?? null;
  const hasPendingApproval = Boolean(activeApproval);
  const queuedMessages = activeSession?.queuedMessages ?? [];
  const hasNonDefaultSettings =
    currentMode !== 'auto' ||
    currentPermissionMode === 'on-request' ||
    Boolean(choices.executionScope) ||
    Boolean(choices.requiredProviderId);
  const panelClass = dock === 'floating' ? 'otv-agent-floating' : 'otv-agent-sidebar';
  const sessionScopeLabel =
    currentAgentId === 'opentv-native' ? (isZh ? '本地' : 'Local') : engineLabel;

  const starterPrompts = useMemo(
    () =>
      isZh
        ? [
            {
              title: '从一句话策划分镜脚本',
              prompt:
                '策划一部 16:9 赛博古风短片《赛博长安》，先和我分步确认视觉风格、镜头节奏和配音方案，再搭建剧本、角色设定、分镜画面、动态视频与成片剪辑工作流。',
            },
            {
              title: '创建角色与场景视觉设定',
              prompt:
                '分析当前项目中的人物与场景，提取核心外观与氛围描述为角色与场景设定卡，确保多镜头画面一致。',
            },
            {
              title: '补全画布并批量生成镜头',
              prompt:
                '检查当前画布缺失的下游分镜与画面提示词，列出清晰步骤并逐步补全画面、视频与配音链路。',
            },
            {
              title: '读取本地剧本与素材目录',
              prompt:
                '整理当前项目目录中的剧本、参考图与音视频素材，梳理可用资产并给出下一步制作方案。',
            },
          ]
        : [
            {
              title: 'Plan a storyboard from one idea',
              prompt:
                'Plan a 16:9 short film workflow — confirm visual style, pacing, and voiceover choices with me first, then build the script, character sheets, keyframes, video clips, and final cut.',
            },
            {
              title: 'Create character & scene sheets',
              prompt:
                'Review the project and create reusable character and scene visual cards for consistent multi-shot generation.',
            },
            {
              title: 'Complete canvas & generate shots',
              prompt:
                'Inspect current canvas nodes, outline a clear step-by-step plan, and wire missing image, video, and audio steps.',
            },
            {
              title: 'Import local scripts & media',
              prompt:
                'Inspect local project scripts, reference images, and media assets, then recommend a production workflow.',
            },
          ],
    [isZh],
  );

  return (
    <aside
      className={panelClass}
      inert={agentDock === 'closed'}
      aria-label={`${BRAND.displayName} Agent`}
      data-testid="agent-panel"
      data-dragging={draggingFiles || undefined}
      onDragEnter={(e) => {
        if (hasPendingApproval) return;
        if (!Array.from(e.dataTransfer?.types ?? []).includes('Files')) return;
        e.preventDefault();
        panelDragDepthRef.current += 1;
        setDraggingFiles(true);
      }}
      onDragOver={(e) => {
        if (hasPendingApproval) return;
        if (!Array.from(e.dataTransfer?.types ?? []).includes('Files')) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        if (!draggingFiles) setDraggingFiles(true);
      }}
      onDragLeave={() => {
        panelDragDepthRef.current = Math.max(0, panelDragDepthRef.current - 1);
        if (panelDragDepthRef.current === 0) setDraggingFiles(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        panelDragDepthRef.current = 0;
        setDraggingFiles(false);
        if (hasPendingApproval) return;
        void collectDroppedFiles(e.dataTransfer).then((files) => {
          void handleFilesUpload(files);
        });
      }}
    >
      <LazyStyle id="agent-panel" css={agentPanelCss} />
      <LazyStyle id="otv-slash-skills" css={slashSkillsCss} />
      {draggingFiles && (
        <div className="otv-agent-drop-overlay" aria-hidden="true">
          <RiUpload2Line size={24} />
          <strong>
            {isZh ? '松开即可将文件或文件夹附加到对话' : 'Drop files or folders to attach'}
          </strong>
        </div>
      )}
      {/* Header */}
      <div className="otv-agent-header">
        <div className="otv-agent-header-row">
          <Button
            variant="plain"
            type="button"
            className="otv-session-trigger-btn otv-editor-toggle"
            aria-expanded={drawerOpen}
            data-testid="agent-session-trigger"
            onClick={() => {
              if (!drawerOpen) {
                trackUiClick('agent_panel', 'open_session_drawer', { work_id: activeProjectId });
              }
              setDrawerOpen((v) => !v);
            }}
            title={isZh ? '切换会话 / 查看全部任务' : 'Switch session / All tasks'}
          >
            {isRunning ? (
              <span className="otv-state-dot is-running" />
            ) : hasPendingApproval ? (
              <span className="otv-state-dot is-waiting" />
            ) : null}
            <span className="otv-truncate">
              {activeSession?.title || (isZh ? '新对话' : 'New Chat')}
            </span>
            <span className="otv-session-scope-pill">{sessionScopeLabel}</span>
            {unreadCount > 0 && !isRunning && !hasPendingApproval && (
              <span className="otv-unread-badge" title={t.agentStatus.unread(unreadCount)}>
                {t.agentStatus.unread(unreadCount)}
              </span>
            )}
            <RiArrowDownSLine size={12} className="otv-session-trigger-chevron" aria-hidden="true" />
          </Button>

          <div className="otv-agent-head-btns">
            <Button
              variant="plain"
              className="otv-icon-action"
              onClick={() => {
                trackUiClick('agent_panel', 'create_session', { work_id: activeProjectId });
                if (isolated && activeSession) {
                  setServiceChoice({ sessionId: activeSession.id, modelId: activeSession.modelId });
                } else if (selection.canUseModel()) {
                  void createSession(activeProjectId, {
                    agentId: currentAgentId,
                    modelId: currentModelId,
                    reasoning: currentReasoning,
                    mode: currentMode,
                    permissionMode: currentPermissionMode,
                    canvasId: activeCanvasId ?? undefined,
                  });
                }
              }}
              title={isZh ? '新建会话' : 'New session'}
              aria-label={isZh ? '新建会话' : 'New session'}
            >
              <RiAddLine size={15} />
            </Button>
            {activeSession && activeSession.messages.length > 0 && (
              <>
                <Button
                  variant="plain"
                  className="otv-icon-action"
                  onClick={() => {
                    trackUiClick('agent_panel', 'compact_session', {
                      work_id: activeProjectId,
                      chat_id: activeSession.id,
                    });
                    void compactAgentSession(activeProjectId, activeSession.id);
                  }}
                  title={isZh ? '压缩上下文' : 'Compact context'}
                  aria-label={isZh ? '压缩上下文' : 'Compact context'}
                >
                  <CompactContextIcon size={13} />
                </Button>
                <a
                  className="otv-icon-action"
                  href={api.getAgentSessionExportUrl(activeProjectId, activeSession.id)}
                  download={`session-${activeSession.id}.md`}
                  onClick={() => {
                    trackUiClick('agent_panel', 'export_session_md', {
                      work_id: activeProjectId,
                      chat_id: activeSession.id,
                    });
                  }}
                  title={isZh ? '导出 Markdown' : 'Export Markdown'}
                >
                  <RiDownload2Line size={13} />
                </a>
              </>
            )}
            <Button
              variant="plain"
              className="otv-icon-action"
              onClick={() => {
                const nextDock = agentDock === 'floating' ? 'sidebar' : 'floating';
                trackUiClick('agent_panel', 'toggle_dock', {
                  option_value: nextDock,
                  work_id: activeProjectId,
                });
                setAgentDock(nextDock);
              }}
              title={
                agentDock === 'floating'
                  ? isZh
                    ? '停靠右侧分栏'
                    : 'Dock Sidebar'
                  : isZh
                    ? '切换悬浮窗口'
                    : 'Float Window'
              }
              aria-label={
                agentDock === 'floating'
                  ? isZh
                    ? '停靠右侧分栏'
                    : 'Dock Sidebar'
                  : isZh
                    ? '切换悬浮窗口'
                    : 'Float Window'
              }
            >
              {agentDock === 'floating' ? (
                  <RiLayoutRightLine size={14} />
                ) : (
                  <RiPictureInPicture2Line size={14} />
                )}
            </Button>
            <Button
              variant="plain"
              className="otv-icon-action"
              onClick={() => {
                trackUiClick('agent_panel', 'toggle_dock', {
                  option_value: 'closed',
                  work_id: activeProjectId,
                });
                setAgentDock('closed');
              }}
              title={isZh ? '收起对话面板' : 'Collapse panel'}
              aria-label={isZh ? '收起对话面板' : 'Collapse panel'}
            >
              <RiSubtractLine size={14} />
            </Button>
          </div>
        </div>

        {drawerOpen && (
          <SessionDrawer
            open={drawerOpen}
            onClose={() => setDrawerOpen(false)}
            activeProjectId={activeProjectId}
            activeCanvasId={activeCanvasId}
            activeSessionId={activeSession?.id || ''}
            isZh={isZh}
            isUnread={isUnread}
          />
        )}
      </div>

      {currentAgentId === 'opentv-native' && accountStatus?.reauthRequired && (
        <Button variant="secondary" size="sm" onClick={() => openModal('settings', 'account')}>
          {isZh ? '授权已过期，重新登录后请手动发送' : 'Session expired. Sign in, then send manually.'}
        </Button>
      )}
      {/* Main timeline or empty state */}
      <div
        ref={streamRef}
        className="otv-agent-stream"
        data-scroll-reveal
        onScroll={handleStreamScroll}
      >
        {isolated && activeSession && activeSession.messages.length === 0 ? (
          <div className="otv-agent-empty">
            {isZh ? '空白对话，不会自动读取项目资料。' : 'Blank chat. Project content stays private.'}
          </div>
        ) : !activeSession || (activeSession.messages.length === 0 && activeSession.errorCode !== 'QUEUE_BLOCKED') ? (
          <div className="otv-agent-empty" data-testid="agent-empty-state">
            <div className="otv-agent-hero-icon" aria-hidden="true">
              <RiSparkling2Line size={18} />
            </div>
            <div className="otv-agent-empty-title">
              {isZh ? '让创作 Agent 帮你完成影视全流程' : 'Create films end-to-end with your AI Director'}
            </div>
            <div className="otv-agent-starter-list">
              {starterPrompts.map((p, idx) => (
                <Button
                  variant="plain"
                  key={idx}
                  type="button"
                  className="otv-agent-prompt-card"
                  title={p.prompt}
                  onClick={() => {
                    trackUiClick('agent_panel', 'starter_prompt', {
                      option_value: currentMode,
                      position: idx + 1,
                      ...(activeProjectId ? { work_id: activeProjectId } : {}),
                      ...(activeSession?.id ? { chat_id: activeSession.id } : {}),
                    });
                    void handleSendText(p.prompt, { clearInput: false });
                  }}
                >
                  <span className="otv-agent-prompt-lead">
                    <span className="otv-agent-prompt-dot" aria-hidden="true" />
                    <span className="otv-agent-prompt-title otv-truncate">{p.title}</span>
                  </span>
                  <RiArrowRightLine size={13} className="otv-agent-prompt-arrow" aria-hidden="true" />
                </Button>
              ))}
            </div>
          </div>
        ) : (
          <ExecutionTimeline
            session={activeSession}
            isZh={isZh}
            sending={sending}
            hideApprovals
            engineLabel={engineLabel}
            authRecovery={authRecovery}
            onChoiceSubmit={handleChoiceSubmit}
            onChoiceCardDraftChange={handleChoiceCardDraftChange}
            onContinueTurn={handleContinueTurn}
            onSwitchAgent={handleSwitchAgentCallback}
            onSignInAgent={handleSignInAgent}
            onCopyText={handleCopyText}
          />
        )}
      </div>

      {/* Docked Step-by-Step Approval Panel above composer */}
      {activeSession && activeApproval && (
        <div className="otv-approval-dock" role="region" aria-label={isZh ? '待确认步骤' : 'Pending confirmation'}>
          <ApprovalCard
            key={activeApproval.id}
            approval={activeApproval}
            projectId={activeProjectId}
            sessionId={activeSession.id}
            isZh={isZh}
            queueIndex={0}
            queueTotal={pendingApprovals.length}
            sending={sending}
            onApprove={handleDockedApprove}
          />
        </div>
      )}

      {/* Composer */}
      {isolated && activeSession && activeCanvasId ? (
        <TextService key={activeSession.id} session={activeSession} canvasId={activeCanvasId} isZh={isZh}
          paused={paused} switchTo={switching ? serviceChoice.modelId : undefined}
          onSwitch={modelId => setServiceChoice(modelId === undefined ? undefined : { sessionId: activeSession.id, modelId })}
          models={selection.textModels} nodes={canvas?.nodes ?? []} draft={{ content: input, mentions, attachments }}
          setInput={setInput} onReturn={activeSession.returnSessionId && canvasSessions.some(s => s.id === activeSession.returnSessionId)
            ? () => setActiveSession(activeProjectId, activeSession.returnSessionId!, activeCanvasId) : undefined} />
      ) : (
      <div ref={composerRef} className="otv-agent-composer">
        {canvas && (
          <CanvasContinuation
            key={taskKey}
            canvas={canvas}
            session={activeSession}
            task={task}
            setTask={setTask}
            fill={text => setInput(prev => prev ? prev + '\n' + text : text)}
            zh={isZh}
          />
        )}
        {/* Collapsible Queued Follow-ups Panel */}
        {queuedMessages.length > 0 && activeSession && (
          <div className="otv-queue-panel">
            <Button
              variant="plain"
              type="button"
              className="otv-queue-toggle-head"
              aria-expanded={queueOpen}
              onClick={() => setQueueOpen((v) => !v)}
            >
              <span className="otv-queue-toggle-left">
                {queueOpen ? <RiArrowDownSLine size={13} /> : <RiArrowRightSLine size={13} />}
                <span>
                  {isZh
                    ? `待发送队列 (${queuedMessages.length})`
                    : `Queued messages (${queuedMessages.length})`}
                </span>
              </span>
              <span className="otv-queue-mode-hint">
                {followUpMode === 'steer'
                  ? isZh
                    ? '即时插话'
                    : 'Steer'
                  : isZh
                    ? '依次执行'
                    : 'Queued'}
              </span>
            </Button>

            {queueOpen && (
              <div className="otv-queue-list">
                {queuedMessages.map((q) => (
                  <div key={q.id} className="otv-queue-item">
                    {editingQueueId === q.id ? (
                      <Input
                        size="mini"
                        type="text"
                        className="otv-session-rename-input"
                        inputClassName="otv-session-rename-field"
                        value={editingQueueText}
                        autoFocus
                        onChange={(e) => setEditingQueueText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            void updateQueuedAgentMessage(
                              activeProjectId,
                              activeSession.id,
                              q.id,
                              editingQueueText,
                            );
                            setEditingQueueId(null);
                          }
                          if (e.key === 'Escape') setEditingQueueId(null);
                        }}
                        onBlur={() => {
                          void updateQueuedAgentMessage(
                            activeProjectId,
                            activeSession.id,
                            q.id,
                            editingQueueText,
                          );
                          setEditingQueueId(null);
                        }}
                      />
                    ) : (
                      <span
                        className="otv-queue-text otv-truncate"
                        onClick={() => {
                          setEditingQueueId(q.id);
                          setEditingQueueText(q.content);
                        }}
                        title={q.content}
                      >
                        {q.content}
                      </span>
                    )}
                    <div className="otv-queue-actions">
                      <Button
                        variant="plain"
                        className="otv-icon-action"
                        onClick={() =>
                          void sendQueuedAgentMessageNow(activeProjectId, activeSession.id, q.id)
                        }
                        title={isZh ? '立即发送（打断当前步骤）' : 'Send now'}
                        aria-label={isZh ? '立即发送' : 'Send now'}
                      >
                        <RiPlayLine size={11} />
                      </Button>
                      <Button
                        variant="plain"
                        className="otv-icon-action is-danger"
                        onClick={() =>
                          void deleteQueuedAgentMessage(activeProjectId, activeSession.id, q.id)
                        }
                        title={isZh ? '删除' : 'Remove'}
                        aria-label={isZh ? '删除' : 'Remove'}
                      >
                        <RiDeleteBinLine size={11} />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Context mention popover */}
        {mentionOpen && (
          <div className="otv-mention-popover">
            <div className="otv-mention-tabs">
              {(
                [
                  { id: 'node', icon: <RiFlowChart size={12} aria-hidden="true" />, label: isZh ? '节点' : 'Nodes' },
                  { id: 'entity', icon: <RiGroupLine size={12} aria-hidden="true" />, label: isZh ? '人物/场景' : 'Characters' },
                  { id: 'model', icon: <RiBrainLine size={12} aria-hidden="true" />, label: isZh ? '生成模型' : 'Generation models' },
                  { id: 'file', icon: <RiFolderOpenLine size={12} aria-hidden="true" />, label: isZh ? '文件' : 'Files' },
                ] as const
              ).map((tab) => (
                <Button
                  variant="plain"
                  key={tab.id}
                  type="button"
                  className={`otv-mention-tab ${mentionTab === tab.id ? 'is-active' : ''}`}
                  onClick={() => setMentionTab(tab.id)}
                >
                  {tab.icon}
                  <span>{tab.label}</span>
                </Button>
              ))}
            </div>
            <div className="otv-mention-list">
              {mentionTab === 'file' && (
                <Button
                  variant="plain"
                  type="button"
                  className="otv-picker-row otv-mention-upload-row"
                  disabled={uploadingFiles || hasPendingApproval}
                  onClick={() => {
                    setActivePopover((cur) => setComposerPopoverOpen(cur, 'mention', false));
                    fileInputRef.current?.click();
                  }}
                >
                  <span className="otv-picker-row-lead">
                    <RiFileUploadLine size={13} aria-hidden="true" />
                    <span className="otv-truncate">
                      {isZh ? '上传本地文件…' : 'Upload local files…'}
                    </span>
                  </span>
                </Button>
              )}
              {mentionTab === 'model' ? (
                <GenerationModelMentions isZh={isZh} onSelect={addMention} />
              ) : mentionCandidates[mentionTab].length === 0 ? (
                <div className="otv-mention-empty">
                  {isZh ? '暂无可引用项' : 'No items'}
                </div>
              ) : (
                mentionCandidates[mentionTab].map((item) => (
                  <Button
                    variant="plain"
                    key={`${item.kind}:${item.id}`}
                    type="button"
                    className="otv-picker-row"
                    onClick={() => addMention(item)}
                  >
                    <span className="otv-picker-row-lead">
                      <span className="otv-picker-row-icon" aria-hidden="true">
                        {item.kind === 'node' ? (
                          <RiFlowChart size={13} />
                        ) : item.kind === 'entity' ? (
                          <RiUserLine size={13} />
                        ) : (
                          <FileKindIcon name={item.label} size={13} />
                        )}
                      </span>
                      <span className="otv-truncate">{item.label}</span>
                    </span>
                    {item.sublabel && (
                      <span className="otv-mention-sublabel">{item.sublabel}</span>
                    )}
                  </Button>
                ))
              )}
            </div>
          </div>
        )}

        {/* Attachment menu popover */}
        {attachOpen && (
          <div
            className="otv-mention-popover otv-slash-popover"
            role="menu"
            aria-label={isZh ? '附加文件与项目资源' : 'Attach files and project resources'}
          >
            <Button
              variant="plain"
              type="button"
              role="menuitem"
              className="otv-picker-row"
              data-testid="agent-upload-files-btn"
              onClick={() => {
                setActivePopover((cur) => setComposerPopoverOpen(cur, 'attach', false));
                fileInputRef.current?.click();
              }}
            >
              <span className="otv-picker-row-lead">
                <RiFileUploadLine size={13} aria-hidden="true" />
                <span className="otv-truncate">{isZh ? '上传文件' : 'Upload files'}</span>
              </span>
            </Button>
            <Button
              variant="plain"
              type="button"
              role="menuitem"
              className="otv-picker-row"
              data-testid="agent-upload-folder-btn"
              onClick={() => {
                setActivePopover((cur) => setComposerPopoverOpen(cur, 'attach', false));
                folderInputRef.current?.click();
              }}
            >
              <span className="otv-picker-row-lead">
                <RiFolderUploadLine size={13} aria-hidden="true" />
                <span className="otv-truncate">{isZh ? '上传文件夹' : 'Upload folder'}</span>
              </span>
            </Button>
            <Button
              variant="plain"
              type="button"
              role="menuitem"
              className="otv-picker-row"
              data-testid="agent-browse-project-files-btn"
              onClick={() => {
                setMentionTab('file');
                setActivePopover('mention');
              }}
            >
              <span className="otv-picker-row-lead">
                <RiFolderOpenLine size={13} aria-hidden="true" />
                <span className="otv-truncate">{isZh ? '引用项目文件' : 'Browse project files'}</span>
              </span>
            </Button>
          </div>
        )}

        {/* Quick command popover */}
        {slashOpen && (
          <div className="otv-mention-popover otv-slash-popover otv-agent-commands">
            {slashCommands.map((cmd) => (
              <Button
                variant="plain"
                key={cmd.cmd}
                type="button"
                className="otv-picker-row"
                data-slash-cmd={cmd.cmd}
                onClick={() => void applySlashCommand(cmd)}
              >
                <span className="otv-picker-row-lead">
                  {cmd.icon}
                  <span className="otv-truncate">{cmd.label}</span>
                </span>
              </Button>
            ))}
            {filteredSlashSkills.length > 0 && (
              <>
                <div className="otv-slash-section-label">{isZh ? '技能广场' : 'Skills'}</div>
                {filteredSlashSkills.map((skill) => (
                  <Button
                    variant="plain"
                    key={skill.id}
                    type="button"
                    className="otv-picker-row"
                    data-testid={`agent-slash-skill-${skill.id}`}
                    onClick={() => applySlashSkill(skill)}
                  >
                    <span className="otv-picker-row-lead">
                      <RiMagicLine size={13} aria-hidden="true" />
                      <span className="otv-truncate">
                        {isZh ? skill.titleZh : skill.titleEn}
                      </span>
                    </span>
                    <span className="otv-mention-sublabel">{skill.slashCommand}</span>
                  </Button>
                ))}
              </>
            )}
          </div>
        )}

        <Popover
          open={settingsOpen}
          onOpenChange={(open) => {
            if (open) {
              trackUiClick('agent_panel', 'open_settings', { work_id: activeProjectId });
            }
            setActivePopover((cur) => setComposerPopoverOpen(cur, 'settings', open));
          }}
        >
          <PopoverContent
            container={portalContainer}
            anchor={composerRef}
            placement="top"
            collisionAvoidance={{ side: 'none', align: 'shift' }}
            sideOffset={8}
            arrow={false}
            positionerClassName="otv-od-positioner"
            className="otv-composer-settings-popover"
            aria-label={isZh ? '执行与确认设置' : 'Execution & confirmation settings'}
          >
            <div className="otv-composer-settings-group">
              <div className="otv-composer-settings-label">
                {isZh ? '操作确认方式' : 'Confirmation mode'}
              </div>
              <div className="otv-composer-seg">
                <Button
                  variant="plain"
                  type="button"
                  disabled={!activeSession && savingPermission}
                  className="otv-composer-seg-btn"
                  data-active={currentPermissionMode === 'on-request' || undefined}
                  onClick={() => void handleUpdatePermissionMode('on-request')}
                >
                  {t.agentStatus.step}
                </Button>
                <Button
                  variant="plain"
                  type="button"
                  disabled={!activeSession && savingPermission}
                  className="otv-composer-seg-btn"
                  data-active={currentPermissionMode === 'auto' || undefined}
                  onClick={() => void handleUpdatePermissionMode('auto')}
                >
                  {t.agentStatus.auto}
                </Button>
              </div>
              <p className="otv-composer-settings-hint">
                {currentPermissionMode === 'on-request'
                  ? isZh
                    ? '搭建节点、修改画布或生成素材前逐一展示详情并等待确认。'
                    : 'Pause and show a plain-language summary before each canvas or media action.'
                  : isZh
                    ? '自动执行已授权的步骤。额外扣费或删除操作可能需要确认。'
                    : 'Run authorized steps automatically. Additional charges or deletions may require confirmation.'}
              </p>
            </div>

            <div className="otv-composer-settings-group">
              <div className="otv-composer-settings-label">
                {isZh ? '工作模式' : 'Workflow mode'}
              </div>
              <div className="otv-composer-seg">
                {(
                  [
                    { id: 'auto', label: isZh ? '完整执行' : 'Full' },
                    { id: 'plan', label: isZh ? '仅做规划' : 'Plan only' },
                    { id: 'canvas-only', label: isZh ? '仅搭画布' : 'Canvas only' },
                  ] as const
                ).map((item) => (
                  <Button
                    key={item.id}
                    variant="plain"
                    type="button"
                    className="otv-composer-seg-btn"
                    data-composer-mode={item.id}
                    data-active={currentMode === item.id || undefined}
                    onClick={() => {
                      trackUiClick('agent_panel', 'switch_agent_mode', {
                        option_value: item.id,
                        ...(activeProjectId ? { work_id: activeProjectId } : {}),
                        ...(activeSession?.id ? { chat_id: activeSession.id } : {}),
                      });
                      closeSettingsPopover();
                      void changeSession({ mode: item.id });
                    }}
                  >
                    {item.label}
                  </Button>
                ))}
              </div>
            </div>

            <div className="otv-composer-settings-group">
              <div className="otv-composer-settings-label">
                {isZh ? '运行中追加消息' : 'While running'}
              </div>
              <div className="otv-composer-seg">
                <Button
                  variant="plain"
                  type="button"
                  className="otv-composer-seg-btn"
                  data-active={followUpMode === 'queue' || undefined}
                  onClick={() => {
                    trackUiClick('agent_panel', 'switch_followup_mode', {
                      option_value: 'queue',
                      work_id: activeProjectId,
                    });
                    setFollowUpMode('queue');
                    closeSettingsPopover();
                  }}
                >
                  {isZh ? '排队依次执行' : 'Queue'}
                </Button>
                <Button
                  variant="plain"
                  type="button"
                  className="otv-composer-seg-btn"
                  data-active={followUpMode === 'steer' || undefined}
                  onClick={() => {
                    trackUiClick('agent_panel', 'switch_followup_mode', {
                      option_value: 'steer',
                      work_id: activeProjectId,
                    });
                    setFollowUpMode('steer');
                    closeSettingsPopover();
                  }}
                >
                  {isZh ? '立即插话调整' : 'Steer'}
                </Button>
              </div>
            </div>

            <div className="otv-composer-settings-group">
              <div className="otv-composer-settings-label">
                {isZh ? '本轮运行范围' : 'Execution scope'}
              </div>
              <SelectDropdown
                size="sm"
                placement="top-start"
                testId="agent-scope"
                value={choices.executionScope ?? ''}
                disabled={currentMode === 'plan' || sending || updating}
                ariaLabel={isZh ? '本轮运行范围' : 'Execution scope for this turn'}
                options={[
                  { value: '', label: isZh ? '按任务指定节点' : 'Task-specific nodes' },
                  { value: 'selected', label: isZh ? '仅限选中节点' : 'Selected nodes only', disabled: !selectedNodes.length },
                  { value: 'all', label: isZh ? '本轮允许整图运行（可能产生费用）' : 'Allow full workflow this turn (may incur charges)', shortLabel: isZh ? '本轮允许整图' : 'Allow all this turn', disabled: currentMode !== 'auto' },
                ]}
                onValueChange={(value) => {
                  setChoices({ ...choices, executionScope: value === 'all' || value === 'selected' ? value : undefined });
                  closeSettingsPopover();
                }}
              />
              {canvas && (
                <p className="otv-composer-settings-hint" data-testid="agent-canvas-scope" title={canvas.id}>
                  {canvas.name} · {currentMode === 'canvas-only' ? (isZh ? '仅修改画布' : 'Canvas only')
                    : currentMode === 'plan' ? (isZh ? '仅做规划' : 'Plan only')
                    : choices.executionScope === 'all' ? (isZh ? '可运行整图' : 'Whole canvas')
                    : choices.executionScope === 'selected' ? (isZh ? '仅运行选中节点' : 'Selected nodes only')
                    : (isZh ? '可运行任务指定节点' : 'Task-specific nodes')}
                </p>
              )}
            </div>

            <div className="otv-composer-settings-group">
              <div className="otv-composer-settings-label">
                {isZh ? '本轮媒体来源' : 'Media provider'}
              </div>
              <SelectDropdown
                size="sm"
                placement="top-end"
                testId="agent-media-source"
                value={choices.requiredProviderId ?? ''}
                disabled={sending || updating}
                ariaLabel={isZh ? '本轮媒体来源' : 'Media provider for this turn'}
                options={[{ value: '', label: isZh ? '默认' : 'Default' }, ...mediaSources]}
                onValueChange={(value) => {
                  setChoices({ ...choices, requiredProviderId: value || undefined });
                  closeSettingsPopover();
                }}
              />
            </div>
          </PopoverContent>

        {/* Active context chips: mode indicators, selected nodes, mentions */}
          <div className="otv-agent-chips-row">
            <PopoverTrigger
              render={<Button variant="plain" type="button" />}
              data-permission-mode={currentPermissionMode}
              className={`otv-mode-status-chip${currentPermissionMode === 'on-request' ? ' is-confirm' : ''}`}
              title={t.agentStatus.change}
            >
              <RiShieldCheckLine size={11} />
              <span>{currentPermissionMode === 'on-request' ? t.agentStatus.step : t.agentStatus.auto}</span>
            </PopoverTrigger>
            {currentMode !== 'auto' && (
              <PopoverTrigger
                render={<Button variant="plain" type="button" />}
                className="otv-mode-status-chip"
                title={isZh ? '点击切换工作模式' : 'Click to change mode'}
              >
                <span>
                  {currentMode === 'plan'
                    ? isZh
                      ? '规划模式'
                      : 'Plan mode'
                    : isZh
                      ? '仅搭画布'
                      : 'Canvas only'}
                </span>
              </PopoverTrigger>
            )}
            {choices.executionScope && (
              <PopoverTrigger
                render={<Button variant="plain" type="button" />}
                className="otv-mode-status-chip"
                data-testid="agent-scope-chip"
                data-value={choices.executionScope}
                title={isZh ? '点击调整本轮运行范围' : 'Click to adjust execution scope'}
              >
                <span>
                  {choices.executionScope === 'all'
                    ? isZh
                      ? '本轮允许整图'
                      : 'Full workflow'
                    : isZh
                      ? '仅限选中节点'
                      : 'Selected only'}
                </span>
              </PopoverTrigger>
            )}
            {choices.requiredProviderId && (
              <PopoverTrigger
                render={<Button variant="plain" type="button" />}
                className="otv-mode-status-chip"
                title={isZh ? '点击调整本轮媒体来源' : 'Click to adjust media provider'}
              >
                <span>
                  {mediaSources.find((s) => s.value === choices.requiredProviderId)?.label ?? choices.requiredProviderId}
                </span>
              </PopoverTrigger>
            )}
            {selectedNodes.length > 0 && (
              <span className="otv-user-mention-tag">
                <RiStackLine size={10} />
                <span>
                  {isZh
                    ? `已选 ${selectedNodes.length} 个节点`
                    : `${selectedNodes.length} nodes`}
                </span>
              </span>
            )}
            {selectedNodes.map(n => (
              <span key={n.id} className="otv-user-mention-tag">
                <RiStackLine size={10} />
                <span>{n.data.label}</span>
                <Button variant="plain" type="button" className="otv-icon-action"
                  aria-label={isZh ? '移除节点引用' : 'Detach node'}
                  onClick={() => setSelectedNodeIds(selectedNodeIds.filter(id => id !== n.id))}>
                  <RiCloseLine size={10} />
                </Button>
              </span>
            ))}
            {attachments.map((att, idx) => (
              <span key={att.relativePath + idx} className="otv-user-mention-tag">
                <span>{att.name}</span>
                <Button variant="plain" type="button" className="otv-icon-action"
                  aria-label={isZh ? '移除附件' : 'Remove attachment'}
                  onClick={() => setAttachments(prev => prev.filter((_, i) => i !== idx))}>
                  <RiCloseLine size={10} />
                </Button>
              </span>
            ))}
            {mentions.map((m) => (
              <span key={`${m.kind}:${m.id}`} className="otv-user-mention-tag">
                {m.kind === 'node' ? (
                  <RiFlowChart size={10} aria-hidden="true" />
                ) : m.kind === 'entity' ? (
                  <RiUserLine size={10} aria-hidden="true" />
                ) : m.kind === 'model' ? (
                  <RiBrainLine size={10} aria-hidden="true" />
                ) : m.kind === 'skill' ? (
                  <RiMagicLine size={10} aria-hidden="true" />
                ) : (
                  <FileKindIcon name={m.label} size={10} />
                )}
                <span>{m.label}</span>
                <Button
                  variant="plain"
                  type="button"
                  className="otv-chip-remove-btn"
                  aria-label={isZh ? '移除引用' : 'Remove mention'}
                  onClick={() =>
                    setMentions((prev) =>
                      prev.filter((x) => !(x.kind === m.kind && x.id === m.id)),
                    )
                  }
                >
                  <RiCloseLine size={10} />
                </Button>
              </span>
            ))}
          </div>

        <div
          className="otv-agent-composer-box"
          data-composer-mode={currentMode}
          data-approval-locked={hasPendingApproval || undefined}
        >
          {hasPendingApproval && (
            <div className="otv-composer-lock-notice" role="status">
              <RiShieldCheckLine size={13} aria-hidden="true" />
              <span>
                {isZh
                  ? '请先确认上方待执行步骤后再发送新消息。'
                  : 'Confirm or skip the pending step above before sending a new message.'}
              </span>
            </div>
          )}

          <ComposerAttachmentTray
            compact
            isZh={isZh}
            uploading={uploadingFiles}
            items={attachments.map((att) => ({
              id: att.relativePath,
              name: att.name,
              kind: att.kind,
              mimeType: att.mimeType,
              sizeBytes: att.sizeBytes,
              previewUrl: buildAssetUrl(activeProjectId, att),
            }))}
            onPreview={(item) => openFilePreview(activeProjectId, item.id)}
            onRemove={(relPath) =>
              setAttachments((prev) => prev.filter((item) => item.relativePath !== relPath))
            }
            onClear={() => setAttachments([])}
          />

          <input
            ref={fileInputRef}
            type="file"
            multiple
            hidden
            data-testid="agent-file-input"
            onChange={(e) => {
              void handleFilesUpload(e.currentTarget.files);
            }}
          />
          <input
            ref={folderInputRef}
            type="file"
            multiple
            hidden
            data-testid="agent-folder-input"
            onChange={(e) => {
              void handleFilesUpload(e.currentTarget.files);
            }}
          />
          <textarea
            rows={2}
            value={input}
            disabled={hasPendingApproval}
            onChange={(e) => {
              const val = e.target.value;
              setInput(val);
              if (val.endsWith('@')) {
                setActivePopover('mention');
                setSlashQuery('');
              } else {
                const slashMatch = /(?:^|\s)\/([a-z0-9-]*)$/i.exec(val);
                if (slashMatch) {
                  setSlashQuery(slashMatch[1] ?? '');
                  setActivePopover('slash');
                } else if (slashOpen) {
                  setActivePopover((cur) => setComposerPopoverOpen(cur, 'slash', false));
                  setSlashQuery('');
                }
              }
            }}
            onPaste={(e) => {
              if (hasPendingApproval) return;
              const pasted = extractClipboardFiles(e.clipboardData);
              if (pasted.length > 0) {
                e.preventDefault();
                void handleFilesUpload(pasted);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                if ((input.trim() || attachments.length > 0) && !hasPendingApproval && !uploadingFiles) {
                  trackUiClick('agent_panel', 'send_message', {
                    option_value: currentMode,
                    trigger: 'enter',
                    ...(activeProjectId ? { work_id: activeProjectId } : {}),
                    ...(activeSession?.id ? { chat_id: activeSession.id } : {}),
                  });
                  void handleSendText(input);
                }
              }
            }}
            placeholder={
              hasPendingApproval
                ? isZh
                  ? '等待确认上方步骤…'
                  : 'Waiting for step confirmation above…'
                : isZh
                  ? '描述你的需求，支持拖放或粘贴文件…'
                  : 'Message Agent, or drop / paste files…'
            }
          />

          <div className="otv-agent-composer-toolbar" data-testid="agent-composer-toolbar">
            <div className="otv-agent-composer-left">
              <Button
                variant="plain"
                className="otv-icon-action otv-editor-toggle"
                disabled={hasPendingApproval || uploadingFiles}
                data-testid="agent-attach-btn"
                onClick={() => {
                  if (!attachOpen) {
                    trackUiClick('agent_panel', 'open_attach_menu', { work_id: activeProjectId });
                  }
                  setActivePopover((cur) => toggleComposerPopover(cur, 'attach'));
                }}
                title={isZh ? '附加文件或文件夹' : 'Attach files or folders'}
                aria-label={isZh ? '附加文件或文件夹' : 'Attach files or folders'}
                aria-expanded={attachOpen}
              >
                {uploadingFiles ? (
                    <RiLoader4Line size={14} className="otv-spin" />
                  ) : (
                    <RiAttachment2 size={14} />
                  )}
              </Button>
              <Button
                variant="plain"
                className="otv-icon-action otv-editor-toggle"
                disabled={hasPendingApproval}
                data-testid="agent-context-btn"
                onClick={() => {
                  if (!mentionOpen) {
                    trackUiClick('agent_panel', 'open_mention', { work_id: activeProjectId });
                  }
                  setActivePopover((cur) => toggleComposerPopover(cur, 'mention'));
                }}
                title={isZh ? '引用画布节点、角色或生成模型' : 'Reference nodes, characters, or generation models'}
                aria-label={isZh ? '引用画布节点、角色或生成模型' : 'Reference nodes, characters, or generation models'}
                aria-expanded={mentionOpen}
              >
                <RiAtLine size={14} />
              </Button>
              <Button
                variant="plain"
                className="otv-icon-action otv-editor-toggle"
                disabled={hasPendingApproval}
                data-testid="agent-commands-btn"
                onClick={() => {
                  if (!slashOpen) {
                    trackUiClick('agent_panel', 'open_slash', { work_id: activeProjectId });
                  }
                  setSlashQuery('');
                  setActivePopover((cur) => toggleComposerPopover(cur, 'slash'));
                }}
                title={isZh ? '快捷指令' : 'Quick commands'}
                aria-label={isZh ? '快捷指令' : 'Quick commands'}
                aria-expanded={slashOpen}
              >
                <RiSlashCommands2 size={14} />
              </Button>
              <AgentModelPicker
                agentId={currentAgentId}
                modelId={currentModelId || previewModelId || ''}
                reasoning={currentReasoning}
                align="start"
                compact
                isZh={isZh}
                testId="agent-composer-model-picker"
                trackingArea="agent_panel"
                disabled={sending || updating}
                onOpen={closePopovers}
                onSelect={handleModelPickerSelect}
              />
            </div>

            <div className="otv-agent-composer-right">
              <PopoverTrigger
                render={<Button variant="plain" type="button" />}
                className={`otv-composer-settings-btn ${settingsOpen ? 'is-open' : ''}`}
                data-has-badge={hasNonDefaultSettings || undefined}
                title={isZh ? '确认策略与工作模式' : 'Confirmation & workflow settings'}
                aria-label={isZh ? '确认策略与工作模式' : 'Confirmation & workflow settings'}
              >
                <RiEqualizerLine size={13} />
              </PopoverTrigger>

              {isRunning && !input.trim() && attachments.length === 0 ? (
                <Button
                  variant="secondary"
                  size="xs"
                  type="button"
                  className="otv-agent-composer-send-btn otv-composer-stop-btn"
                  data-testid="agent-composer-send-btn"
                  onClick={() => {
                    if (!activeSession) return;
                    trackUiClick('agent_panel', 'stop_turn', {
                      option_value: currentMode,
                      ...(activeProjectId ? { work_id: activeProjectId } : {}),
                      chat_id: activeSession.id,
                    });
                    void stopAgentSession(activeProjectId, activeSession.id);
                  }}
                  title={isZh ? '停止当前执行' : 'Stop'}
                  aria-label={isZh ? '停止当前执行' : 'Stop'}
                >
                  <RiStopFill size={10} />
                </Button>
              ) : (
                <Button
                  variant="primary"
                  size="xs"
                  type="button"
                  className="otv-agent-composer-send-btn otv-turn-action"
                  data-testid="agent-composer-send-btn"
                  disabled={
                    (!input.trim() && attachments.length === 0) ||
                    hasPendingApproval ||
                    sending ||
                    updating ||
                    uploadingFiles ||
                    !currentModelId ||
                    !canvas
                  }
                  onClick={() => {
                    trackUiClick('agent_panel', 'send_message', {
                      option_value: currentMode,
                      trigger: 'button',
                      ...(activeProjectId ? { work_id: activeProjectId } : {}),
                      ...(activeSession?.id ? { chat_id: activeSession.id } : {}),
                    });
                    void handleSendText(input);
                  }}
                  title={isZh ? '发送消息 (Enter)' : 'Send (Enter)'}
                  aria-label={isZh ? '发送消息' : 'Send'}
                >
                  <RiArrowUpLine size={14} />
                </Button>
              )}
            </div>
          </div>
        </div>
        </Popover>
      </div>
      )}

      <FilePreviewModal isZh={isZh} />
    </aside>
  );
};

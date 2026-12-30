import { toPublic } from '../../../../../../shared/public-base.ts';
import { ComposerSources } from './ComposerSources';
import { adaptationInput, detectReference, isScript } from './homeAdapt';
import { validateVideo } from '../remake/adapt-input';
import { useRemakeCapabilities } from '../remake/useRemakeCapabilities';
import { useLinkPreview } from '../remake/useLinkPreview';
import { isApiMounted } from '../../api/transport';
import { remakeApi, remakeErrorMessage } from '../../api/remake';
import { cloudEnabled, isCloud, isCloudGuest, requestHostAuth } from '@/api/cloud';
import agentPanelCss from '../agent/agent-panel.css?inline';
import { appendCloudMentionContext, launchCloudPrompt, stripTrailingMentionTrigger } from './cloudLaunch';
import { use, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import RiAddLine from 'open-design-ui/icons/add-line';
import RiArrowUpLine from 'open-design-ui/icons/arrow-up-line';
import RiAtLine from 'open-design-ui/icons/at-line';
import RiAttachment2 from 'open-design-ui/icons/attachment-2';
import RiBrainLine from 'open-design-ui/icons/brain-line';
import RiCloseLine from 'open-design-ui/icons/close-line';
import RiCompass3Line from 'open-design-ui/icons/compass-3-line';
import RiEqualizerLine from 'open-design-ui/icons/equalizer-line';
import RiFileZipLine from 'open-design-ui/icons/file-zip-line';
import RiFilmLine from 'open-design-ui/icons/film-line';
import RiFolderAddLine from 'open-design-ui/icons/folder-add-line';
import RiFolderFill from 'open-design-ui/icons/folder-fill';
import RiFolderOpenLine from 'open-design-ui/icons/folder-open-line';
import RiFolderUploadLine from 'open-design-ui/icons/folder-upload-line';
import RiMagicLine from 'open-design-ui/icons/magic-line';
import RiShieldCheckLine from 'open-design-ui/icons/shield-check-line';
import RiSlashCommands2 from 'open-design-ui/icons/slash-commands-2';
import RiStackLine from 'open-design-ui/icons/stack-line';
import RiUpload2Line from 'open-design-ui/icons/upload-2-line';
import { Button } from 'open-design-ui/button';
import { PortalContainer } from '../../productRoot';
import { Dropdown, DropdownContent, DropdownItem, DropdownTrigger } from 'open-design-ui/dropdown';
import { useLocation, useNavigate } from 'react-router';
import type { AgentPermissionMode } from '@shared/agent-types';
import { getAgentModelItems } from '@shared/agent-utils';
import {
  HOME_IMPORT_ACCEPT,
  PROJECT_IMPORT_ACCEPT,
  deriveImportProjectName,
  partitionHomeImportFiles,
} from '@shared/asset-drop';
import { normalizeTrackingAgentId, normalizeTrackingModelId } from '@shared/tracking-config';
import type { AgentExecutionMode, AspectRatio, MentionItem } from '@shared/types';
import { publicSkillTrackingId } from '@shared/skill-catalog';
import { adaptationTarget, buildWorkspacePath, pathToHomeTab } from '../../router/paths';
import { useAgentTextModels } from '../../store/useAgentTextModels';
import { agentDraftScope, homeDraftKey, useAppStore } from '../../store/useAppStore';
import { useSkillsStore } from '../../store/useSkillsStore';
import { LazyStyle } from '@/components/common/LazyStyle';
import slashSkillsCss from './slash-skills.css?inline';
import { useI18n } from '../../store/useI18n';
import { createHomeDraftTracking } from '../../tracking/homeDraft';
import { trackDraftEdited, trackUiClick } from '../../tracking/tracert';
import { useElementViewed } from '../../tracking/useElementViewed';
import { spawnLocalFilesToCanvas } from '../../utils/importFilesToCanvas';
import { needsProviderSetupForAgent } from '../../utils/providerReadiness';
import { useExampleReplacement } from '../common/useExampleReplacement';
import { AgentModelPicker } from '../agent/AgentModelPicker';
import { GenerationModelMentions } from '../agent/GenerationModelMentions';
import { useProjectActions } from '../chrome/ProjectActions';
import { useTvProjects } from '../../store/useTvProjects';
import { ComposerAttachmentTray, type ComposerAttachmentItem } from '../common/ComposerAttachmentTray';
import {
  HOME_INLINE_COMPOSER_POPOVERS,
  HOME_SETTINGS_POPOVERS,
  dismissComposerPopovers,
  isAnyComposerPopoverOpen,
  setComposerPopoverOpen,
  toggleComposerPopover,
  type HomeComposerPopover,
} from '../common/composerPopover';
import {
  COMPOSER_FILE_ACCEPT,
  MAX_COMPOSER_FILES,
  MAX_UPLOAD_FILE_BYTES,
  collectDroppedFiles,
  extractClipboardFiles,
  getFileVisualKind,
  isSupportedComposerFile,
} from '../../utils/composerFiles';
import { FeaturedTemplateWall } from './FeaturedTemplateWall';
import { HomeExamples } from './HomeExamples';
import { HomeSeedanceBanner } from './HomeSeedanceBanner';
import { useHostDraft } from '../../utils/hostDraft';
import { isStudioEmbed } from '../../utils/studioEmbed';
import { RecentProjects } from './RecentProjects';

type StagedLocalFile = ComposerAttachmentItem & { file: File };

function canonicalAgentId(raw?: string): string {
  if (!raw || raw === 'builtin' || raw === 'native') return 'opentv-native';
  return raw;
}

export function HomeView() {
  const t = useI18n();
  const navigate = useNavigate();
  const locale = useAppStore((s) => s.locale);
  const isZh = locale === 'zh-CN';
  const defaultAspectRatio = useAppStore((s) => s.defaultAspectRatio);
  const { busy, readOnly, setCreating, openingCaseId, setOpeningCaseId, handleQuickNew } = useProjectActions();
  const projects = useTvProjects();
  const writeDisabled = busy || readOnly;
  const readOnlyTitle = isZh ? '当前工作区为只读状态，暂不支持新建或编辑' : 'This workspace is read-only';
  const allLocalAgents = useAppStore((s) => s.allLocalAgents);
  const localAgents = useAppStore((s) => s.localAgents);
  const cloudAgentModels = useAppStore((s) => s.cloudAgentModels);
  const cloudDefaultAgentModelId = useAppStore((s) => s.cloudDefaultAgentModelId);
  const accountStatus = useAppStore((s) => s.accountStatus);
  const providers = useAppStore((s) => s.providers);
  const bootstrapped = useAppStore((s) => s.bootstrapped);
  const defaultAgentSetting = useAppStore((s) => s.userSettings.defaultAgent);
  const lastAgentSelection = useAppStore((s) => s.lastAgentSelection);
  const rememberAgentSelection = useAppStore((s) => s.rememberAgentSelection);
  const createProject = useAppStore((s) => s.createProject);
  const importing = useAppStore(s => s.jobs.find(j => j.kind === 'import' && !j.finishedAt));
  const importProjectZip = useAppStore((s) => s.importProjectZip);
  const openModal = useAppStore((s) => s.openModal);
  const pushToast = useAppStore((s) => s.pushToast);

  const discoveredAgents = allLocalAgents.length > 0 ? allLocalAgents : localAgents;
  const skills = useSkillsStore((s) => s.skills);
  const skillsLoaded = useSkillsStore((s) => s.skillsLoaded);
  const skillsLoading = useSkillsStore((s) => s.skillsLoading);
  const skillsError = useSkillsStore((s) => s.skillsError);
  const refreshSkills = useSkillsStore((s) => s.refreshSkills);
  const pendingSkillIds = useSkillsStore((s) => s.pendingSkillIds);
  const clearPendingSkills = useSkillsStore((s) => s.clearPendingSkills);
  const trackSkillMarketplaceAction = useSkillsStore((s) => s.trackSkillMarketplaceAction);

  const drafts = useAppStore((s) => s.preferences);
  const [cloudSelectedModelId, setCloudSelectedModelId] = useState<string>(() => {
    try {
      return drafts.get('opentv.cloud.agentModelId') ?? '';
    } catch {
      return '';
    }
  });
  const effectiveCloudModel = useMemo(() => {
    if (!cloudAgentModels.length) return null;
    return (
      cloudAgentModels.find((m) => m.id === cloudSelectedModelId)
      ?? cloudAgentModels.find((m) => m.id === cloudDefaultAgentModelId)
      ?? cloudAgentModels[0]
    );
  }, [cloudAgentModels, cloudSelectedModelId, cloudDefaultAgentModelId]);
  const handleSelectCloudModel = useCallback((next: { agentId: string; modelId: string; reasoning?: string }) => {
    setCloudSelectedModelId(next.modelId);
    try {
      drafts.set('opentv.cloud.agentModelId', next.modelId);
    } catch {
      // ignore storage quota errors
    }
    trackUiClick('home_composer', 'open_agent_picker', { model_id: next.modelId });
  }, [drafts]);
  const location = useLocation();
  const accountScope = agentDraftScope(accountStatus);
  const embedded = isCloud() && isStudioEmbed() && window.self !== window.top;
  const canAdapt = !isCloud() || cloudEnabled('AdaptStudio');
  const [adaptChoice, setAdaptChoice] = useState<{ key: string; active: boolean }>();
  const choiceKey = JSON.stringify([accountScope, location.key]);
  const choice = adaptChoice?.key === choiceKey ? adaptChoice.active : undefined;
  const fromBookmark = embedded && canAdapt && pathToHomeTab(location.pathname) === 'remake';
  const target = fromBookmark && choice === undefined ? adaptationTarget(location.search) : undefined;
  // Opening a saved adaptation must never inherit or clear a separate home draft.
  const scope = target ? JSON.stringify([accountScope, target.analysisId, target.runId]) : accountScope;
  const storageKey = target ? undefined : homeDraftKey(accountStatus);
  const [texts, updateTexts] = useState<Record<string, string>>({});
  // Show the submitted draft while setup awaits confirmation without copying it to the signed-in account.
  const setupPrompt = useAppStore(s => s.modal?.kind === 'provider-setup' && s.modal.pendingAction?.kind === 'home-launch'
    ? s.modal.pendingAction.draft.content : undefined);
  const savedPrompt = useMemo(() => {
    try { return storageKey && drafts.get(storageKey); }
    catch { return null; }
  }, [drafts, storageKey]);
  const prompt = texts[scope] ?? savedPrompt ?? '';
  const [draftTracking] = useState(createHomeDraftTracking);
  const composingRef = useRef<boolean>(false);
  const setPrompt = useCallback((next: React.SetStateAction<string>) => {
    const value = typeof next === 'function' ? next(prompt) : next;
    // Acceptance may arrive after navigation unmounted the composer.
    try { if (storageKey) drafts.set(storageKey, value); }
    catch { /* Keep editing in memory if storage is full or disabled. */ }
    updateTexts(prev => ({ ...prev, [scope]: value }));
  }, [scope, storageKey, drafts, prompt]);
  const example = useExampleReplacement(scope, { title: '', text: prompt }, next => setPrompt(next.text));
  const markDraftEditedIfNeeded = (value: string) => {
    if (composingRef.current) return;
    const draftId = draftTracking.edit(scope, value, stagedFiles.length);
    if (draftId) trackDraftEdited('home_composer', 'text', { page: 'home', draft_id: draftId });
  };
  const [files, updateFiles] = useState<Record<string, StagedLocalFile[]>>({});
  const stagedFiles = files[scope] ?? [];
  // Saved text is still found in storage after this page closes. Files are not kept.
  useHostDraft('home', Boolean(prompt.trim()) || stagedFiles.length > 0);
  const script = stagedFiles.find(item => isScript(item.file));
  const otherFiles = stagedFiles.filter(item => item !== script && !item.previewUrl);
  useEffect(() => {
    draftTracking.filesChanged(scope, prompt, stagedFiles.length);
  }, [draftTracking, scope, prompt, stagedFiles.length]);
  const setStagedFiles = useCallback((next: React.SetStateAction<StagedLocalFile[]>) => {
    updateFiles(prev => ({ ...prev, [scope]: typeof next === 'function' ? next(prev[scope] ?? []) : next }));
  }, [scope]);
  const [analyzing, setAnalyzing] = useState(false);
  const cloud = isCloud();
  const scrape = !cloud && cloudEnabled('YtDlpScrape');
  const capabilities = useRemakeCapabilities(scrape, !cloud && canAdapt && /https?:\/\//i.test(prompt));
  const reference = detectReference(prompt, stagedFiles.map(item => item.file), cloud ? 'upload' : capabilities.validationMode);
  const adaptActive = useRef(false);
  useEffect(() => {
    adaptActive.current = true;
    return () => { adaptActive.current = false; };
  }, []);
  const adapting = canAdapt && (choice ?? (fromBookmark || reference.auto));
  const chatAdaptation = embedded && adapting;
  const previewLink = !embedded && adapting && !stagedFiles.length && !isApiMounted() && scrape ? reference.link : null;
  const preview = useLinkPreview(previewLink);
  const adaptCopy = t.remake.studio;
  const changeAdapt = () => {
    setAdaptChoice({ key: choiceKey, active: !adapting });
    composerInputRef.current?.focus();
  };
  const launchStandaloneAdaptation = async (files: File[]) => {
    setCreating(true);
    setAnalyzing(true);
    try {
      if (reference.url && capabilities.loading) return;
      if (reference.url && !reference.link) {
        const issue = reference.issue;
        pushToast(issue === 'unsupported' ? t.cloud.unsupportedPage : issue === 'bilibili' ? t.cloud.bilibiliPage
          : issue === 'directOnly' ? t.cloud.directOnly : t.home.sourceError, 'warning');
        return;
      }
      const source = await adaptationInput(prompt, files, aspectRatio, capabilities.validationMode);
      if (!source) {
        pushToast(cloud ? t.home.cloudSourceError : t.home.sourceError, 'warning');
        return;
      }
      if (previewLink && !preview.preview) {
        await preview.prepare();
        return;
      }
      trackUiClick('remake', 'analyze_reference', {
        option_value: source.input.videoUrl ? 'link' : source.input.videoFile ? 'upload' : 'story',
      });
      const { analysis } = await remakeApi.analyzeReference({
        ...source.input, previewId: preview.consume(),
      }, { locale });
      if (!adaptActive.current || scope !== agentDraftScope(useAppStore.getState().accountStatus)) return;
      setPrompt('');
      clearStagedFiles();
      void navigate('/remake?' + new URLSearchParams({ session: analysis.id }), {
        state: { adaptationDirection: source.direction },
      });
    } catch (error) {
      pushToast(remakeErrorMessage(error, adaptCopy.failed, adaptCopy.linkErrors), 'error');
    } finally {
      setAnalyzing(false);
      setCreating(false);
    }
  };
  const composerPlaceholder = target ? t.home.adaptResumePlaceholder : adapting
    ? stagedFiles.length ? t.home.adaptDirection : cloud ? t.home.cloudAdaptPlaceholder : t.home.adaptPlaceholder
    : cloud ? t.home.cloudComposerPlaceholder : t.home.composerPlaceholder;
  const launchLabel = chatAdaptation ? t.home.adaptSend : adapting
    ? previewLink && !preview.preview ? adaptCopy.previewLink : adaptCopy.submit
    : t.home.composerLaunch;
  const [composerDragging, setComposerDragging] = useState(false);
  const [isImportDragOver, setIsImportDragOver] = useState(false);
  const [executionMode, setExecutionMode] = useState<AgentExecutionMode>('auto');
  const [localPermissionMode, setLocalPermissionMode] = useState<AgentPermissionMode | null>(null);
  const userPermissionMode = useAppStore((s) => s.userSettings.permissionMode);
  const defaultPermissionMode: AgentPermissionMode = isCloud() ? 'on-request' : 'auto';
  const permissionMode: AgentPermissionMode = localPermissionMode ?? userPermissionMode ?? defaultPermissionMode;
  const setPermissionMode = setLocalPermissionMode;
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>(() => defaultAspectRatio);
  const [references, updateReferences] = useState<Record<string, MentionItem[]>>({});
  const mentions = references[scope] ?? [];
  const setMentions = useCallback((next: React.SetStateAction<MentionItem[]>) => {
    updateReferences(prev => ({ ...prev, [scope]: typeof next === 'function' ? next(prev[scope] ?? []) : next }));
  }, [scope]);
  const [activePopover, setActivePopover] = useState<HomeComposerPopover | null>(null);
  const attachOpen = activePopover === 'attach';
  const mentionOpen = activePopover === 'mention';
  const slashOpen = activePopover === 'slash';
  const settingsOpen = isAnyComposerPopoverOpen(activePopover, HOME_SETTINGS_POPOVERS);
  const settingsAnchor: 'chip' | 'button' = activePopover === 'settings-chip' ? 'chip' : 'button';
  const closePopovers = useCallback(() => setActivePopover(null), []);
  const closeSettingsPopover = useCallback(
    () => setActivePopover((cur) => dismissComposerPopovers(cur, HOME_SETTINGS_POPOVERS)),
    [],
  );
  const portalContainer = use(PortalContainer);
  const [mentionTab, setMentionTab] = useState<'model' | 'file'>('model');
  const [slashQuery, setSlashQuery] = useState('');
  useElementViewed(
    settingsOpen,
    settingsOpen ? 'home_composer:settings_popover' : null,
    'home_composer',
    'settings_popover',
  );

  const persistedAgent = lastAgentSelection ?? defaultAgentSetting;
  const requestedAgentId = canonicalAgentId(persistedAgent?.agentId);
  const selectedAgentInfo =
    requestedAgentId === 'opentv-native'
      ? undefined
      : discoveredAgents.find((a) => a.id === requestedAgentId && a.installed);
  const selectedAgentId =
    requestedAgentId === 'opentv-native'
      ? 'opentv-native'
      : discoveredAgents.length === 0
        ? requestedAgentId
        : selectedAgentInfo
          ? selectedAgentInfo.id
          : 'opentv-native';

  const persistedModelId =
    canonicalAgentId(persistedAgent?.agentId) === selectedAgentId
      ? persistedAgent?.modelId
      : undefined;

  const { selectedModelId: nativeOrCliFallbackModelId, canUseModel } = useAgentTextModels(
    selectedAgentId,
    persistedModelId,
    undefined,
    'session',
  );
  const selectedModelId = useMemo(() => {
    if (selectedAgentId === 'opentv-native') {
      return bootstrapped && nativeOrCliFallbackModelId
        ? nativeOrCliFallbackModelId
        : persistedModelId || nativeOrCliFallbackModelId;
    }
    return (
      persistedModelId ||
      (selectedAgentInfo ? getAgentModelItems(selectedAgentInfo)[0]?.id : undefined) ||
      nativeOrCliFallbackModelId ||
      'default'
    );
  }, [
    selectedAgentId,
    bootstrapped,
    nativeOrCliFallbackModelId,
    persistedModelId,
    selectedAgentInfo,
  ]);

  const selectedReasoning = useMemo(() => {
    if (canonicalAgentId(persistedAgent?.agentId) !== selectedAgentId) {
      return undefined;
    }
    if (
      selectedAgentId === 'opentv-native' &&
      persistedModelId &&
      selectedModelId &&
      selectedModelId !== persistedModelId
    ) {
      return undefined;
    }
    return persistedAgent?.reasoning;
  }, [persistedAgent, selectedAgentId, persistedModelId, selectedModelId]);

  const handlePickerSelect = useCallback(
    (next: { agentId: string; modelId: string; reasoning?: string }) => {
      const targetId = canonicalAgentId(next.agentId);
      const safeAgent = normalizeTrackingAgentId(targetId);
      const safeModel = normalizeTrackingModelId(next.modelId);
      if (targetId !== selectedAgentId) {
        trackUiClick('home_composer', 'select_agent', {
          option_value: safeAgent,
          ...(safeModel ? { model_id: safeModel } : {}),
        });
      }
      if (next.modelId !== selectedModelId || targetId === selectedAgentId) {
        trackUiClick('home_composer', 'select_model', {
          option_value: safeAgent,
          ...(safeModel ? { model_id: safeModel } : {}),
        });
      }
      void rememberAgentSelection({
        agentId: targetId,
        modelId: next.modelId,
        reasoning: next.reasoning,
      });
    },
    [rememberAgentSelection, selectedAgentId, selectedModelId],
  );

  const modelsLoaded = useAppStore((s) => s.modelsLoaded);
  const modelsStatus = useAppStore((s) => s.modelsStatus);
  const modelsLoading = modelsStatus !== 'error' && (!modelsLoaded || modelsStatus === 'loading' || modelsStatus === 'idle');
  const noModels = isZh
    ? '暂无可用模型，请在设置中检查模型配置。'
    : 'No models available. Check model settings.';
  const zipInputRef = useRef<HTMLInputElement | null>(null);
  const filesInputRef = useRef<HTMLInputElement | null>(null);
  const attachFilesInputRef = useRef<HTMLInputElement | null>(null);
  const attachFolderInputRef = useRef<HTMLInputElement | null>(null);
  const composerCardRef = useRef<HTMLDivElement | null>(null);
  const composerInputRef = useRef<HTMLTextAreaElement | null>(null);
  const importDragDepthRef = useRef(0);
  const composerDragDepthRef = useRef(0);
  const filesByAccount = useRef(files);
  filesByAccount.current = files;
  const stagedFilesRef = useRef<StagedLocalFile[]>([]);
  stagedFilesRef.current = stagedFiles;

  // Dismiss Home composer popovers on outside click or Escape (parity with internal AgentPanel).
  // Portaled attach Dropdown manages its own outside-press dismissal so clicks inside its portal menu work reliably.
  useEffect(() => {
    if (activePopover === null) return;
    const isInlineOpen = isAnyComposerPopoverOpen(activePopover, HOME_INLINE_COMPOSER_POPOVERS);
    const onDown = (e: MouseEvent) => {
      if (isInlineOpen && composerCardRef.current && !composerCardRef.current.contains(e.target as Node)) {
        setActivePopover((cur) => dismissComposerPopovers(cur, HOME_INLINE_COMPOSER_POPOVERS));
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setActivePopover(null);
      }
    };
    if (isInlineOpen) window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      if (isInlineOpen) window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [activePopover]);

  const slashCommands = useMemo(
    () => [
      {
        cmd: '/plan',
        icon: <RiCompass3Line size={13} aria-hidden="true" />,
        label: isZh ? '切换方案规划模式' : 'Switch to Plan mode',
        action: 'mode:plan' as const,
      },
      {
        cmd: '/ask',
        icon: <RiShieldCheckLine size={13} aria-hidden="true" />,
        label: isZh ? '开启逐步确认操作模式' : 'Enable step-by-step approvals',
        action: 'perm:on-request' as const,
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
        label: isZh ? '策划多镜分镜并搭建链路' : 'Plan storyboard & wire pipeline',
        text: isZh
          ? '围绕我的创意拆解分镜与人物视觉设定，列出清晰步骤并逐步补全画面、视频与配音剪辑链路。'
          : 'Break down my idea into shots and character visual sheets, outline clear steps, and wire image, video, and audio nodes.',
      },
    ],
    [isZh],
  );

  const addMention = (item: MentionItem) => {
    const safeModel = item.kind === 'model' ? normalizeTrackingModelId(item.id) : undefined;
    trackUiClick('home_composer', 'select_mention', {
      option_value: item.kind,
      ...(safeModel ? { model_id: safeModel } : {}),
    });
    if (!mentions.some((m) => m.kind === item.kind && m.id === item.id)) {
      setMentions((prev) => [...prev, item]);
    }
    setPrompt(stripTrailingMentionTrigger);
    setActivePopover((cur) => setComposerPopoverOpen(cur, 'mention', false));
    requestAnimationFrame(() => composerInputRef.current?.focus());
  };

  // Load skills lazily when slash picker opens or a pending skill is mounted from Marketplace
  useEffect(() => {
    if ((slashOpen || pendingSkillIds.length > 0) && !skillsLoaded && !skillsLoading && !skillsError) {
      void refreshSkills();
    }
  }, [slashOpen, pendingSkillIds.length, skillsLoaded, skillsLoading, skillsError, refreshSkills]);

  useEffect(() => {
    if (pendingSkillIds.length === 0 || !skillsLoaded) return;
    setMentions((prev) => {
      const next = [...prev];
      for (const id of pendingSkillIds) {
        const skill = skills.find((s) => s.id === id && s.enabled);
        if (!skill || next.some((m) => m.kind === 'skill' && m.id === skill.id)) continue;
        next.push({
          kind: 'skill',
          id: skill.id,
          label: isZh ? skill.titleZh : skill.titleEn,
          sublabel: skill.slashCommand,
          value: skill.slashCommand,
        });
      }
      return next;
    });
    clearPendingSkills();
    requestAnimationFrame(() => composerInputRef.current?.focus());
  }, [pendingSkillIds, skillsLoaded, skills, isZh, clearPendingSkills]);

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
      source: 'home_slash',
    });
    setPrompt((prev) => prev.replace(/(^|\s)\/[a-z0-9-]*$/i, '$1'));
    setSlashQuery('');
    setActivePopover((cur) => setComposerPopoverOpen(cur, 'slash', false));
    requestAnimationFrame(() => composerInputRef.current?.focus());
  };

  const applySlashCommand = (cmd: (typeof slashCommands)[number]) => {
    trackUiClick('home_composer', 'select_slash', {
      option_value: cmd.cmd.replace(/^\//, ''),
    });
    setActivePopover((cur) => setComposerPopoverOpen(cur, 'slash', false));
    setSlashQuery('');
    if ('action' in cmd && cmd.action === 'mode:plan') {
      setExecutionMode('plan');
      setPrompt((prev) => (prev.trim() === '/' ? '' : prev));
      return;
    }
    if ('action' in cmd && cmd.action === 'perm:on-request') {
      setPermissionMode('on-request');
      setPrompt((prev) => (prev.trim() === '/' ? '' : prev));
      return;
    }
    if ('text' in cmd && cmd.text) {
      setPrompt(cmd.text);
      requestAnimationFrame(() => composerInputRef.current?.focus());
    }
  };

  const hasModeChip = executionMode !== 'auto' || permissionMode !== defaultPermissionMode;
  const hasNonDefaultSettings = hasModeChip || aspectRatio !== defaultAspectRatio;

  useEffect(() => {
    if (attachFolderInputRef.current) {
      attachFolderInputRef.current.setAttribute('webkitdirectory', '');
    }
  }, []);

  useEffect(() => {
    return () => {
      for (const item of Object.values(filesByAccount.current).flat()) {
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      }
    };
  }, []);

  const stageComposerFiles = (fileList: FileList | File[] | null) => {
    const incoming = fileList ? Array.from(fileList) : [];
    if (writeDisabled || !incoming.length) return;
    const isZh = locale === 'zh-CN';
    const next = [...stagedFilesRef.current];
    let skippedUnsupported = 0;
    const unsupportedNames: string[] = [];
    let skippedEmpty = 0;
    let skippedTooLarge = 0;
    let skippedCap = 0;

    for (const file of incoming) {
      if (!isSupportedComposerFile(file)) {
        skippedUnsupported += 1;
        if (unsupportedNames.length < 2) unsupportedNames.push(file.name);
        continue;
      }
      const previousScript = isScript(file) ? next.findIndex(item => isScript(item.file)) : -1;
      if (previousScript < 0 && next.length >= MAX_COMPOSER_FILES) {
        skippedCap += 1;
        continue;
      }
      if (!file.size) {
        skippedEmpty += 1;
        continue;
      }
      if (file.size > MAX_UPLOAD_FILE_BYTES && (!canAdapt || validateVideo(file))) {
        skippedTooLarge += 1;
        continue;
      }
      const dupKey = `${file.name}:${file.size}:${file.lastModified}`;
      if (previousScript >= 0) next.splice(previousScript, 1);
      else if (next.some((item) => item.id === dupKey)) continue;
      const kind = getFileVisualKind(file.name, file.type);
      next.push({
        id: dupKey,
        file,
        name: file.name,
        mimeType: file.type || undefined,
        sizeBytes: file.size,
        previewUrl: kind === 'image' || kind === 'video' ? URL.createObjectURL(file) : undefined,
      });
    }

    setStagedFiles(next);
    for (const item of next) {
      if (stagedFilesRef.current.includes(item)) continue;
      const updateDetail = (detail: string) => setStagedFiles(prev => prev.map(entry =>
        entry.file === item.file ? { ...entry, detail } : entry));
      if (isScript(item.file) && item.file.size <= 1024 * 1024) {
        void item.file.text().then(text => updateDetail(text.trim().length + t.home.charUnit)).catch(() => {});
      } else if (item.previewUrl && getFileVisualKind(item.name, item.mimeType) === 'video') {
        const video = document.createElement('video');
        video.preload = 'metadata';
        video.onloadedmetadata = () => {
          const seconds = Math.round(video.duration);
          if (Number.isFinite(seconds)) updateDetail(Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0'));
          video.removeAttribute('src');
          video.load();
        };
        video.src = item.previewUrl;
      }
    }
    if (skippedUnsupported > 0) {
      const sample = unsupportedNames.join('、');
      const suffix = skippedUnsupported > unsupportedNames.length ? (isZh ? ' 等' : ', etc.') : '';
      pushToast(
        isZh
          ? `不支持的文件格式（${sample}${suffix}），仅支持图片、视频、音频、剧本或常见文档`
          : `Unsupported file type (${sample}${suffix}). Upload images, videos, audio, scripts, or documents.`,
        'warning',
      );
    } else if (skippedTooLarge > 0) {
      pushToast(isZh ? '部分文件超过 50 MB 限制，已跳过' : 'Skipped files exceeding 50 MB limit', 'warning');
    } else if (skippedEmpty > 0) {
      pushToast(isZh ? '空文件无法上传，已跳过' : 'Skipped empty file(s)', 'warning');
    } else if (skippedCap > 0) {
      pushToast(
        isZh ? `最多可同时附加 ${MAX_COMPOSER_FILES} 个文件` : `Up to ${MAX_COMPOSER_FILES} files can be attached`,
        'warning',
      );
    }
    requestAnimationFrame(() => composerInputRef.current?.focus());
  };

  const removeStagedFile = (id: string) => {
    setStagedFiles((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((item) => item.id !== id);
    });
  };

  const clearStagedFiles = () => {
    setStagedFiles((prev) => {
      for (const item of prev) {
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      }
      return [];
    });
  };

  const handleComposerLaunch = async () => {
    const trimmedPrompt = prompt.trim();
    const filesToUpload = stagedFiles.map((s) => s.file);
    if (writeDisabled || (reference.url && capabilities.loading) || (!target && !trimmedPrompt && filesToUpload.length === 0)) return;
    if (isCloudGuest()) {
      requestHostAuth('/', 'studio_generate');
      return;
    }
    if (cloud && adapting && /https?:\/\//i.test(trimmedPrompt)) {
      pushToast(t.home.cloudUploadRequired, 'warning');
      return;
    }
    if (adapting && !embedded) {
      closePopovers();
      await launchStandaloneAdaptation(filesToUpload);
      return;
    }
    if (filesToUpload.some(file => file.size > MAX_UPLOAD_FILE_BYTES && (!chatAdaptation || validateVideo(file)))) {
      pushToast(t.home.largeVideo, 'warning');
      return;
    }
    const safeModel = normalizeTrackingModelId(selectedModelId);
    const draftId = draftTracking.id(scope);
    trackUiClick('home_composer', 'launch_prompt', {
      page: 'home',
      option_value: normalizeTrackingAgentId(selectedAgentId),
      draft_id: draftId,
      ...(filesToUpload.length > 0 ? { attachment_count: filesToUpload.length } : {}),
      ...(safeModel ? { model_id: safeModel } : {}),
    });
    const effectivePrompt =
      trimmedPrompt ||
      (isZh
        ? `请查看并处理我上传的文件（${filesToUpload.map((f) => f.name).join('、')}）。`
        : `Please inspect and work with my attached file(s): ${filesToUpload.map((f) => f.name).join(', ')}.`);
    closePopovers();
    if (isCloud()) {
      const listingHistory = !target && !filesToUpload.length && trimmedPrompt === t.home.adaptHistoryPrompt;
      if (chatAdaptation && !target && !listingHistory) {
        trackUiClick('remake', 'analyze_reference', {
          option_value: filesToUpload.some(file => !validateVideo(file)) ? 'upload' : 'story',
        });
      }
      const baseCloudPrompt = chatAdaptation ? trimmedPrompt : effectivePrompt;
      const cloudPrompt = appendCloudMentionContext(baseCloudPrompt, mentions, t.home.preferredModelsLabel);
      await launchCloudPrompt({
        prompt: cloudPrompt,
        projectTitle: baseCloudPrompt,
        adaptation: chatAdaptation ? {
          target,
          list: listingHistory,
          introduction: listingHistory ? '' : target ? t.home.adaptResumePrompt : t.home.adaptPrompt,
          multipleVideos: t.home.adaptOneVideo,
          invalidVideo: t.remake.studio.invalidFile,
          uploadError: t.cloud.failed,
          scriptLabel: t.home.adaptScriptLabel,
          invalidSource: t.home.cloudSourceError,
        } : undefined,
        files: filesToUpload.length > 0 ? filesToUpload : undefined,
        aspectRatio,
        executionMode,
        permissionMode,
        ...(effectiveCloudModel ? { modelId: effectiveCloudModel.id } : {}),
        createProject,
        navigate,
        setCreating,
        fallbackError: t.cloud.failed,
        onSuccess: () => {
          setPrompt('');
          setMentions([]);
          clearStagedFiles();
          setAdaptChoice(fromBookmark ? { key: choiceKey, active: false } : undefined);
          draftTracking.reset(scope);
        },
        onError: msg => pushToast(msg, 'error'),
      });
      return;
    }
    const activeMentions = mentions.length > 0 ? mentions : undefined;
    const explicitSettings =
      lastAgentSelection && lastAgentSelection.agentId === selectedAgentId
        ? {
            agentId: selectedAgentId,
            modelId:
              lastAgentSelection.modelId === selectedModelId ? selectedModelId : undefined,
          }
        : undefined;
    const { userSettings } = useAppStore.getState();
    const effectivePermissionMode =
      localPermissionMode ?? userSettings.permissionMode ?? 'auto';
    const effectiveReasoning = selectedReasoning ?? userSettings.defaultAgent?.reasoning;
    const options = {
      permissionMode: effectivePermissionMode,
      reasoning: effectiveReasoning,
    };
    if (needsProviderSetupForAgent(selectedAgentId, accountStatus, providers, bootstrapped)) {
      useAppStore.setState({
        modal: {
          kind: 'provider-setup',
          pendingAction: {
            kind: 'home-launch',
            draftId,
            draft: {
              content: effectivePrompt,
              mode: executionMode,
              permissionMode: effectivePermissionMode,
              reasoning: effectiveReasoning,
              mentions: activeMentions,
              explicitSettings,
            },
            files: filesToUpload.length ? filesToUpload : undefined,
            agentId: selectedAgentId,
            modelId: selectedModelId || undefined,
            reasoning: effectiveReasoning,
            mode: executionMode,
            permissionMode: effectivePermissionMode,
            aspectRatio,
            mentions: activeMentions,
            onAccepted: () => {
              setPrompt('');
              draftTracking.reset(scope);
            },
          },
        },
      });
      return;
    }
    if (!canUseModel()) return;
    if (selectedAgentId === 'opentv-native' && !selectedModelId) {
      return pushToast(
        modelsLoading ? (isZh ? '正在加载模型…' : 'Loading models…') : noModels,
        'warning',
      );
    }
    closePopovers();
    setCreating(true);
    try {
      const firstStem = filesToUpload[0]?.name.replace(/\.[^.]+$/, '') || '';
      const shortTitle = (trimmedPrompt || firstStem).replace(/\s+/g, ' ').slice(0, 18);
      const created = await createProject({
        name: shortTitle || (isZh ? 'AI 创作项目' : 'AI Studio Project'),
        kind: 'short-drama',
        aspectRatio,
        description: effectivePrompt,
        initialPrompt: effectivePrompt,
        draftId,
        initialFiles: filesToUpload.length ? filesToUpload : undefined,
        launchAgent: true,
        agentId: selectedAgentId,
        modelId: selectedModelId || 'default',
        explicitSettings,
        reasoning: effectiveReasoning,
        mode: executionMode,
        permissionMode: effectivePermissionMode,
        mentions: activeMentions,
      });
      setPrompt('');
      draftTracking.reset(scope);
      setMentions([]);
      clearStagedFiles();
      const cid =
        useAppStore.getState().activeCanvasId ?? created.activeCanvasId ?? created.canvases?.[0]?.id;
      void navigate(buildWorkspacePath(created.id, 'canvas', cid));
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to launch project', 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleZipChange = async (file: File | undefined) => {
    if (!file || busy) return;
    if (isCloudGuest()) {
      requestHostAuth('/', 'studio_generate');
      return;
    }
    setCreating(true);
    try {
      const imported = await importProjectZip(file);
      const cid =
        useAppStore.getState().activeCanvasId ??
        imported.activeCanvasId ??
        imported.canvases?.[0]?.id;
      void navigate(buildWorkspacePath(imported.id, 'canvas', cid));
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Import failed', 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleImportFiles = async (fileList: FileList | File[] | null) => {
    const files = fileList ? Array.from(fileList) : [];
    if (busy || files.length === 0) return;
    if (isCloudGuest()) {
      requestHostAuth('/', 'studio_generate');
      return;
    }

    const { zipFile, validEntries, unsupportedNames } = partitionHomeImportFiles(files);
    if (zipFile) {
      await handleZipChange(zipFile);
      return;
    }

    if (validEntries.length === 0) {
      const preview = unsupportedNames.slice(0, 3).join(locale === 'zh-CN' ? '、' : ', ');
      pushToast(
        locale === 'zh-CN'
          ? `不支持的文件格式：${preview}${unsupportedNames.length > 3 ? ' 等' : ''}（支持图片、视频、音频、文本、3D 模型）`
          : `Unsupported format: ${preview} (supports image, video, audio, text, 3D)`,
        'warning',
      );
      return;
    }

    setCreating(true);
    try {
      const projectName = deriveImportProjectName(validEntries, locale);
      const created = await createProject({
        name: projectName,
        kind: 'short-drama',
        aspectRatio: defaultAspectRatio,
      });
      const cid =
        useAppStore.getState().activeCanvasId ?? created.activeCanvasId ?? created.canvases?.[0]?.id;
      if (!cid) {
        throw new Error(locale === 'zh-CN' ? '无法创建画布' : 'Failed to initialize canvas');
      }

      let resolveGate!: () => void;
      const createdGate = new Promise<void>((resolve) => {
        resolveGate = resolve;
      });
      const importPromise = spawnLocalFilesToCanvas({
        projectId: created.id,
        canvasId: cid,
        files: validEntries.map((entry) => entry.file),
        flowOrigin: { x: 300, y: 210 },
        isZh: locale === 'zh-CN',
        onNodesCreated: (ids) => {
          void navigate(buildWorkspacePath(created.id, 'canvas', cid));
          if (ids.length > 0) {
            pushToast(
              locale === 'zh-CN'
                ? `已导入 ${ids.length} 个文件为画布节点`
                : `Imported ${ids.length} file(s) as canvas nodes`,
              'success',
            );
          }
          resolveGate();
        },
      })
        .catch((err) => {
          pushToast(
            err instanceof Error
              ? err.message
              : locale === 'zh-CN'
                ? '导入文件失败'
                : 'Failed to import files',
            'error',
          );
        })
        .finally(() => {
          resolveGate();
        });
      void importPromise;
      await createdGate;
    } catch (err) {
      pushToast(
        err instanceof Error
          ? err.message
          : locale === 'zh-CN'
            ? '导入文件失败'
            : 'Failed to import files',
        'error',
      );
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="otv-home-view" data-testid="home-view">
      {isCloud() && <LazyStyle id="otv-agent-panel" css={agentPanelCss} />}
      <section className="otv-home-agent-band" aria-label={t.home.composerAgentBadge}>
        <div className="otv-home-agent-inner">
          <div
            ref={composerCardRef}
            className="otv-composer-card"
            data-dragging={composerDragging || undefined}
            onDragEnter={(e) => {
              if (!Array.from(e.dataTransfer?.types ?? []).includes('Files')) return;
              e.preventDefault();
              composerDragDepthRef.current += 1;
              setComposerDragging(true);
            }}
            onDragOver={(e) => {
              if (!Array.from(e.dataTransfer?.types ?? []).includes('Files')) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = 'copy';
              if (!composerDragging) setComposerDragging(true);
            }}
            onDragLeave={() => {
              composerDragDepthRef.current = Math.max(0, composerDragDepthRef.current - 1);
              if (composerDragDepthRef.current === 0) setComposerDragging(false);
            }}
            onDrop={(e) => {
              e.preventDefault();
              composerDragDepthRef.current = 0;
              setComposerDragging(false);
              void collectDroppedFiles(e.dataTransfer).then((files) => stageComposerFiles(files));
            }}
          >
            {composerDragging && (
              <div className="otv-composer-drop-overlay" aria-hidden="true">
                <RiUpload2Line size={20} />
                <span>{t.home.composerDropHint}</span>
              </div>
            )}
            <div className="otv-source-row">
              <ComposerSources key={scope} busy={writeDisabled} add={stageComposerFiles} script={script}
                items={stagedFiles.filter(item => item.previewUrl)} remove={removeStagedFile} />
              <div className="otv-source-text">
                <ComposerAttachmentTray
                  readOnly={writeDisabled}
                  items={otherFiles}
                  isZh={isZh}
                  onRemove={removeStagedFile}
                  onClear={() => setStagedFiles(prev => prev.filter(item => !otherFiles.includes(item)))}
                />
                {(adapting || executionMode !== 'auto' || mentions.length > 0) && (
                  <div className="otv-agent-chips-row otv-home-chips-row">
                    {adapting && (
                      <Button type="button" variant="plain" className="otv-source-intent" disabled={busy}
                        data-testid="home-exit-adaptation" aria-label={t.home.cancelAdapt} onClick={changeAdapt}>
                        <RiFilmLine size={13} />{target ? t.home.adaptResume : t.app.adaptDrama}<RiCloseLine size={12} />
                      </Button>
                    )}
                    {chatAdaptation && !target && !prompt.trim() && !stagedFiles.length && (
                      <Button type="button" variant="plain" className="otv-mode-status-chip" disabled={writeDisabled}
                        onClick={() => {
                          setPrompt(t.home.adaptHistoryPrompt);
                          composerInputRef.current?.focus();
                        }}>
                        {t.home.adaptHistory}
                      </Button>
                    )}
                    {executionMode !== 'auto' && (
                      <Button
                        variant="plain"
                        type="button"
                        className="otv-mode-status-chip"
                        onClick={() => {
                          setActivePopover((cur) => toggleComposerPopover(cur, 'settings-chip'));
                        }}
                        title={isZh ? '点击切换工作模式' : 'Click to change mode'}
                      >
                        <span>
                          {executionMode === 'plan'
                            ? isZh
                              ? '规划模式'
                              : 'Plan mode'
                            : isZh
                              ? '仅搭画布'
                              : 'Canvas only'}
                        </span>
                      </Button>
                    )}
                    {mentions.map((m) => (
                      <span
                        key={`${m.kind}:${m.id}`}
                        className="otv-user-mention-tag"
                        data-testid={m.kind === 'skill' ? `home-mounted-skill-${m.id}` : undefined}
                      >
                        {m.kind === 'skill' ? (
                          <RiMagicLine size={10} aria-hidden="true" />
                        ) : (
                          <RiBrainLine size={10} aria-hidden="true" />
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
                )}
                {reference.link && <span className="otv-source-link">
                  {preview.preview?.cover ? <img src={preview.preview.cover} alt="" /> : <RiFilmLine size={13} />}
                  {preview.preview?.title || new URL(reference.link).hostname}
                </span>}
                <textarea
                  readOnly={writeDisabled}
                  ref={composerInputRef}
                  rows={1}
                  aria-label={composerPlaceholder}
                  placeholder={composerPlaceholder}
                  value={setupPrompt ?? prompt}
                  onCompositionStart={() => {
                    composingRef.current = true;
                  }}
                  onCompositionEnd={(e) => {
                    composingRef.current = false;
                    markDraftEditedIfNeeded(e.currentTarget.value);
                  }}
                  onChange={(e) => {
                    const val = e.target.value;
                    example.recordEdit({ title: '', text: val });
                    setPrompt(val);
                    markDraftEditedIfNeeded(val);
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
                    const pasted = extractClipboardFiles(e.clipboardData);
                    if (pasted.length > 0) {
                      e.preventDefault();
                      stageComposerFiles(pasted);
                    }
                  }}
                  onKeyDown={(e) => {
                    example.onKeyDown(e);
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      void handleComposerLaunch();
                    }
                  }}
                  data-testid="home-composer-input"
                />
                {analyzing && <span role="status">{t.home.adapting}</span>}
                {preview.error && <span role="alert">{adaptCopy.linkErrors[preview.error as keyof typeof adaptCopy.linkErrors] ?? adaptCopy.failed}</span>}
              </div>
            </div>
            <div className="otv-composer-controls">
              <div
                className="otv-composer-settings"
                role="group"
                aria-label={t.home.creationSettings}
              >
                <Dropdown
                  modal={false}
                  open={attachOpen}
                  onOpenChange={(open) => {
                    if (open) trackUiClick('home_composer', 'open_import_menu');
                    setActivePopover((cur) => setComposerPopoverOpen(cur, 'attach', open));
                  }}
                >
                  <DropdownTrigger
                    render={
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="rounded-full"
                        disabled={writeDisabled}
                        title={readOnly ? readOnlyTitle : (cloudEnabled('LocalFileSystem') ? t.home.importLocalTitle : t.home.uploadLocalTitle)}
                        aria-label={cloudEnabled('LocalFileSystem') ? t.home.importLocalTitle : t.home.uploadLocalTitle}
                        data-testid="home-import-menu"
                        icon={<RiAddLine size={20} aria-hidden="true" />}
                      />
                    }
                  />
                  <DropdownContent container={portalContainer} placement="bottom-start" positionerClassName="otv-od-positioner">
                    <DropdownItem
                      data-testid="home-attach-files"
                      onClick={() => {
                        trackUiClick('home_composer', 'attach_files', { trigger: 'composer_menu' });
                        attachFilesInputRef.current?.click();
                      }}
                    >
                      <RiAttachment2 size={15} aria-hidden="true" />
                      {t.home.attachFilesMenuItem}
                    </DropdownItem>
                    {cloudEnabled('LocalFileSystem') && (
                      <DropdownItem
                        data-testid="home-attach-folder"
                        onClick={() => {
                          trackUiClick('home_composer', 'attach_folder', { trigger: 'composer_menu' });
                          attachFolderInputRef.current?.click();
                        }}
                      >
                        <RiFolderUploadLine size={15} aria-hidden="true" />
                        {t.home.attachFolderMenuItem}
                      </DropdownItem>
                    )}
                    <DropdownItem
                      data-testid="home-import-files"
                      onClick={() => {
                        trackUiClick('home_composer', 'import_files_to_canvas', {
                          trigger: 'composer_menu',
                        });
                        filesInputRef.current?.click();
                      }}
                    >
                      <RiStackLine size={15} aria-hidden="true" />
                      {cloudEnabled('LocalFileSystem') ? t.home.importFilesMenuItem : t.home.uploadFilesMenuItem}
                    </DropdownItem>
                    {cloudEnabled('LocalFileSystem') && (
                      <DropdownItem
                        data-testid="link-folder-btn"
                        onClick={() => {
                          trackUiClick('home_composer', 'link_folder');
                          openModal('link-folder');
                        }}
                      >
                        <RiFolderAddLine size={15} aria-hidden="true" />
                        {t.home.linkFolder}
                      </DropdownItem>
                    )}
                    <DropdownItem
                      data-testid="home-import-zip"
                      onClick={() => {
                        trackUiClick('home_composer', 'import_zip');
                        zipInputRef.current?.click();
                      }}
                    >
                      <RiFileZipLine size={15} aria-hidden="true" />
                      {t.home.importZip}
                    </DropdownItem>
                  </DropdownContent>
                </Dropdown>
                <input
                  ref={attachFilesInputRef}
                  type="file"
                  accept={COMPOSER_FILE_ACCEPT}
                  multiple
                  hidden
                  data-testid="home-attach-files-input"
                  onChange={(e) => {
                    stageComposerFiles(e.currentTarget.files);
                    e.currentTarget.value = '';
                  }}
                />
                <input
                  ref={attachFolderInputRef}
                  type="file"
                  multiple
                  hidden
                  data-testid="home-attach-folder-input"
                  onChange={(e) => {
                    stageComposerFiles(e.currentTarget.files);
                    e.currentTarget.value = '';
                  }}
                />
                <input
                  ref={zipInputRef}
                  type="file"
                  accept={PROJECT_IMPORT_ACCEPT}
                  hidden
                  onChange={(e) => {
                    void handleZipChange(e.currentTarget.files?.[0]);
                    e.currentTarget.value = '';
                  }}
                />
                <Button
                  type="button"
                  variant="plain"
                  className="otv-icon-action otv-editor-toggle"
                  aria-expanded={mentionOpen}
                  disabled={busy}
                  onClick={() => {
                    if (!mentionOpen) trackUiClick('home_composer', 'open_mention');
                    setActivePopover((cur) => toggleComposerPopover(cur, 'mention'));
                  }}
                  title={
                    isZh
                      ? cloudEnabled('LocalFileSystem')
                        ? '引用生成模型或附加本地文件'
                        : '引用生成模型或附加素材文件'
                      : 'Reference a generation model or attach a file'
                  }
                  aria-label={
                    isZh
                      ? cloudEnabled('LocalFileSystem')
                        ? '引用生成模型或附加本地文件'
                        : '引用生成模型或附加素材文件'
                      : 'Reference a generation model or attach a file'
                  }
                  data-testid="home-mention-btn"
                >
                  <RiAtLine size={14} />
                </Button>
                <Button
                  type="button"
                  variant="plain"
                  className="otv-icon-action otv-editor-toggle"
                  aria-expanded={slashOpen}
                  disabled={busy}
                  onClick={() => {
                    if (!slashOpen) trackUiClick('home_composer', 'open_slash');
                    setSlashQuery('');
                    setActivePopover((cur) => toggleComposerPopover(cur, 'slash'));
                  }}
                  title={isZh ? '快捷指令' : 'Quick commands'}
                  aria-label={isZh ? '快捷指令' : 'Quick commands'}
                  data-testid="home-slash-btn"
                >
                  <RiSlashCommands2 size={14} />
                </Button>
                {!isCloud() && <AgentModelPicker
                  agentId={selectedAgentId} modelId={selectedModelId || 'default'} reasoning={selectedReasoning}
                  side="bottom" align="start" disabled={busy} isZh={isZh} testId="home-agent-picker"
                  trackingArea="home_composer" onOpen={() => {
                    closePopovers();
                    void useAppStore.getState().refreshAgents();
                  }} onSelect={handlePickerSelect}
                />}
                {isCloud() && effectiveCloudModel && (
                  <AgentModelPicker
                    cloudMode
                    agentId="cloud"
                    modelId={effectiveCloudModel.id}
                    side="bottom"
                    align="start"
                    disabled={busy}
                    isZh={isZh}
                    testId="home-cloud-model-picker"
                    trackingArea="home_composer"
                    onOpen={closePopovers}
                    onSelect={handleSelectCloudModel}
                  />
                )}
              </div>

              <div className="otv-composer-right">
                <Button
                  variant="plain"
                  type="button"
                  className={`otv-composer-settings-btn ${settingsOpen ? 'is-open' : ''}`}
                  data-has-badge={hasNonDefaultSettings || undefined}
                  data-testid="home-composer-settings-btn"
                  disabled={busy}
                  onClick={() => {
                    if (!settingsOpen) trackUiClick('home_composer', 'open_settings');
                    setActivePopover((cur) => toggleComposerPopover(cur, 'settings-button'));
                  }}
                  title={isZh ? '确认策略、工作模式与画面比例' : 'Confirmation, workflow mode & ratio'}
                  aria-label={isZh ? '确认策略、工作模式与画面比例' : 'Confirmation, workflow mode & ratio'}
                  aria-expanded={settingsOpen}
                >
                  <RiEqualizerLine size={14} />
                </Button>
                <Button
                  variant="plain"
                  type="button"
                  data-permission-mode={permissionMode}
                  className={`otv-mode-status-chip${permissionMode === 'on-request' ? ' is-confirm' : ''}`}
                  onClick={() => {
                    setActivePopover((cur) => toggleComposerPopover(cur, 'settings-button'));
                  }}
                  title={t.agentStatus.change}
                >
                  <RiShieldCheckLine size={11} />
                  <span>{permissionMode === 'on-request' ? t.agentStatus.step : t.agentStatus.auto}</span>
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  className="rounded-full"
                  disabled={writeDisabled || (!!reference.url && capabilities.loading) || (!target && !prompt.trim() && stagedFiles.length === 0)}
                  aria-busy={busy || undefined}
                  onClick={() => void handleComposerLaunch()}
                  title={readOnly ? readOnlyTitle : launchLabel}
                  aria-label={launchLabel}
                  icon={<RiArrowUpLine size={17} aria-hidden="true" />}
                  data-testid="home-composer-launch"
                />
              </div>
            </div>

            {/* @ Mention popover (downward on Home) */}
            {mentionOpen && (
              <div className="otv-mention-popover otv-home-popover" data-testid="home-mention-popover">
                <div className="otv-mention-tabs">
                  <Button
                    variant="plain"
                    type="button"
                    className={`otv-mention-tab ${mentionTab === 'model' ? 'is-active' : ''}`}
                    onClick={() => setMentionTab('model')}
                  >
                    <RiBrainLine size={12} aria-hidden="true" />
                    <span>{isZh ? '生成模型' : 'Generation models'}</span>
                  </Button>
                  <Button
                    variant="plain"
                    type="button"
                    className={`otv-mention-tab ${mentionTab === 'file' ? 'is-active' : ''}`}
                    onClick={() => setMentionTab('file')}
                  >
                    <RiFolderOpenLine size={12} aria-hidden="true" />
                    <span>{isZh ? '本地文件' : 'Local files'}</span>
                  </Button>
                </div>
                <div className="otv-mention-list">
                  {mentionTab === 'file' ? (
                    <>
                      <Button
                        variant="plain"
                        type="button"
                        className="otv-picker-row"
                        onClick={() => {
                          setActivePopover((cur) => setComposerPopoverOpen(cur, 'mention', false));
                          trackUiClick('home_composer', 'attach_files', { trigger: 'mention_popover' });
                          attachFilesInputRef.current?.click();
                        }}
                      >
                        <span className="otv-home-mention-lead">
                          <RiAttachment2 size={13} aria-hidden="true" />
                          <span className="otv-truncate">{t.home.attachFilesMenuItem}</span>
                        </span>
                      </Button>
                      <Button
                        variant="plain"
                        type="button"
                        className="otv-picker-row"
                        onClick={() => {
                          setActivePopover((cur) => setComposerPopoverOpen(cur, 'mention', false));
                          trackUiClick('home_composer', 'attach_folder', { trigger: 'mention_popover' });
                          attachFolderInputRef.current?.click();
                        }}
                      >
                        <span className="otv-home-mention-lead">
                          <RiFolderUploadLine size={13} aria-hidden="true" />
                          <span className="otv-truncate">{t.home.attachFolderMenuItem}</span>
                        </span>
                      </Button>
                    </>
                  ) : (
                    <GenerationModelMentions isZh={isZh} onSelect={addMention} />
                  )}
                </div>
              </div>
            )}

            {/* Slash command popover (downward on Home) */}
            {slashOpen && (
              <div
                className="otv-mention-popover otv-slash-popover otv-home-popover"
                data-testid="home-slash-popover"
              >
                <LazyStyle id="otv-slash-skills" css={slashSkillsCss} />
                {slashCommands.map((cmd) => (
                  <Button
                    variant="plain"
                    key={cmd.cmd}
                    type="button"
                    className="otv-picker-row"
                    onClick={() => applySlashCommand(cmd)}
                  >
                    <span className="otv-home-mention-lead">
                      {cmd.icon}
                      <span className="otv-truncate">{cmd.label}</span>
                    </span>
                  </Button>
                ))}
                {filteredSlashSkills.length > 0 && (
                  <>
                    <div className="otv-slash-section-label">{t.app.skills}</div>
                    {filteredSlashSkills.map((skill) => (
                      <Button
                        variant="plain"
                        key={skill.id}
                        type="button"
                        className="otv-picker-row"
                        data-testid={`home-slash-skill-${skill.id}`}
                        onClick={() => applySlashSkill(skill)}
                      >
                        <span className="otv-home-mention-lead">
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

            {/* Confirmation & workflow settings popover anchored near the clicked trigger */}
            {settingsOpen && (
              <div
                className={`otv-composer-settings-popover otv-home-popover ${
                  settingsAnchor === 'chip' ? 'otv-home-popover--chip' : 'otv-home-popover--end'
                }`}
                role="dialog"
                aria-label={isZh ? '执行与确认设置' : 'Execution & confirmation settings'}
                data-testid="home-composer-settings-popover"
              >
                <div className="otv-composer-settings-group">
                  <div className="otv-composer-settings-label">
                    {isZh ? '操作确认方式' : 'Confirmation mode'}
                  </div>
                  <div className="otv-composer-seg">
                    <Button
                      variant="plain"
                      type="button"
                      className="otv-composer-seg-btn"
                      data-active={permissionMode === 'on-request' || undefined}
                      onClick={() => {
                        trackUiClick('home_composer', 'toggle_permission', { option_value: 'on-request' });
                        setPermissionMode('on-request');
                        closeSettingsPopover();
                      }}
                    >
                      {t.agentStatus.step}
                    </Button>
                    <Button
                      variant="plain"
                      type="button"
                      className="otv-composer-seg-btn"
                      data-active={permissionMode === 'auto' || undefined}
                      onClick={() => {
                        trackUiClick('home_composer', 'toggle_permission', { option_value: 'auto' });
                        setPermissionMode('auto');
                        closeSettingsPopover();
                      }}
                    >
                      {t.agentStatus.auto}
                    </Button>
                  </div>
                  <p className="otv-composer-settings-hint">
                    {permissionMode === 'on-request'
                      ? isZh
                        ? '搭建节点、修改画布或生成素材前逐一展示详情并等待确认。'
                        : 'Pause and show a plain-language summary before each canvas or media action.'
                      : isZh
                        ? '按计划连续自动执行所有工具步骤，无需中途弹窗确认。'
                        : 'Run all canvas and media actions continuously without pausing.'}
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
                        data-active={executionMode === item.id || undefined}
                        onClick={() => {
                          trackUiClick('home_composer', 'switch_agent_mode', { option_value: item.id });
                          setExecutionMode(item.id);
                          closeSettingsPopover();
                        }}
                      >
                        {item.label}
                      </Button>
                    ))}
                  </div>
                </div>

                <div className="otv-composer-settings-group">
                  <div className="otv-composer-settings-label">
                    {isZh ? '画面比例' : 'Aspect ratio'}
                  </div>
                  <div className="otv-composer-seg">
                    {(['9:16', '16:9', '1:1'] as const).map((ratio) => (
                      <Button
                        key={ratio}
                        variant="plain"
                        type="button"
                        className="otv-composer-seg-btn"
                        data-active={aspectRatio === ratio || undefined}
                        onClick={() => {
                          trackUiClick('home_composer', 'select_aspect_ratio', { option_value: ratio });
                          setAspectRatio(ratio);
                          closeSettingsPopover();
                        }}
                      >
                        {ratio}
                      </Button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>

          {!target && (
            <HomeExamples adapting={adapting} onAdapt={canAdapt ? changeAdapt : undefined} prompt={prompt} inputRef={composerInputRef} example={example} busy={busy} />
          )}
        </div>
      </section>

      {!isCloudGuest() && <section className="otv-home-hero-grid" data-projects={projects.length} aria-label={t.app.home}>
        {isStudioEmbed() && (
          <div className="otv-projects-heading">
            <strong>{t.home.recentProjects}</strong>
            <a href={toPublic('/assets?tab=tv&view=projects')} target="_parent">{t.home.viewAllProjects} ›</a>
          </div>
        )}
        <Button
          type="button"
          variant="plain"
          className="otv-hero-card otv-hero-card--canvas"
          disabled={writeDisabled}
          title={readOnly ? readOnlyTitle : undefined}
          onClick={() => {
            trackUiClick('project_create', 'create_blank', { trigger: 'home_quick_new' });
            void handleQuickNew();
          }}
          data-testid="new-canvas-card"
        >
          <span className="otv-hero-plus-tile" aria-hidden="true">
            <RiAddLine size={22} />
          </span>
          <span className="otv-hero-title">{t.home.newCanvasTitle}</span>
        </Button>

        <div
          className="otv-hero-drop-wrap"
          data-drag-over={isImportDragOver || undefined}
          onDragEnter={(e) => {
            if (!Array.from(e.dataTransfer?.types ?? []).includes('Files')) return;
            e.preventDefault();
            importDragDepthRef.current += 1;
            setIsImportDragOver(true);
          }}
          onDragOver={(e) => {
            if (!Array.from(e.dataTransfer?.types ?? []).includes('Files')) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
            if (!isImportDragOver) setIsImportDragOver(true);
          }}
          onDragLeave={() => {
            importDragDepthRef.current = Math.max(0, importDragDepthRef.current - 1);
            if (importDragDepthRef.current === 0) setIsImportDragOver(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            importDragDepthRef.current = 0;
            setIsImportDragOver(false);
            void handleImportFiles(e.dataTransfer?.files ?? null);
          }}
        >
          <Button
            type="button"
            variant="plain"
            className="otv-hero-card otv-hero-card--import"
            disabled={writeDisabled}
            onClick={() => {
              trackUiClick('home_composer', 'import_files_to_canvas', { trigger: 'hero_card' });
              filesInputRef.current?.click();
            }}
            title={readOnly ? readOnlyTitle : (cloudEnabled('Sculta3D') ? t.home.importFilesHint : t.home.uploadFilesHint)}
            data-testid="import-files-card"
          >
            <span className="otv-hero-folder-icon" aria-hidden="true">
              <RiFolderFill size={32} />
              <span className="otv-hero-folder-sheets" />
            </span>
            <span className="otv-hero-title">
              {isImportDragOver
                ? (cloudEnabled('LocalFileSystem') ? t.home.importFilesDropHint : t.home.uploadFilesDropHint)
                : (
                <>
                  <span className="otv-hero-long-title">
                    {cloudEnabled('LocalFileSystem') ? t.home.importFilesTitle : t.home.uploadFilesTitle}
                  </span>
                  <span className="otv-hero-short-title">
                    {cloudEnabled('LocalFileSystem')
                      ? (isZh ? '导入文件' : 'Import')
                      : (isZh ? '上传素材' : 'Upload')}
                  </span>
                </>
              )}
            </span>
          </Button>
          <input
            ref={filesInputRef}
            type="file"
            multiple
            accept={HOME_IMPORT_ACCEPT}
            hidden
            data-testid="home-import-files-input"
            onChange={(e) => {
              void handleImportFiles(e.currentTarget.files);
              e.currentTarget.value = '';
            }}
          />
        </div>
        {projects.length > 0 && <RecentProjects projects={projects} />}
      </section>}

      <HomeSeedanceBanner busy={busy} openingCaseId={openingCaseId} onOpeningChange={setOpeningCaseId} />
      <FeaturedTemplateWall busy={busy} openingCaseId={openingCaseId} onOpeningChange={setOpeningCaseId} />
    </div>
  );
}

import { ModalDialog, ModalTitle } from './ModalDialog';
import { useEffect, useState } from 'react';
import RiCloseLine from 'open-design-ui/icons/close-line';
import { Button } from 'open-design-ui/button';
import type {
  AgentExecutionMode,
  AgentPermissionMode,
  AspectRatio,
  AssetRef,
  MentionItem,
  NodeType,
} from '@shared/types';
import type { WorkflowScope } from '@shared/workflow-scope';
import { navigateApp } from '../../router/navigation';
import { buildWorkspacePath } from '../../router/paths';
import { resolveAgentSend, setupModelId, setupSession, type SetupDraft, type SetupLocation } from '../../store/agentSend';
import { api, type AgentTurnInput } from '../../api/client';
import { interactiveLaunchPrompt, useAppStore, type AppState } from '../../store/useAppStore';
import { useI18n } from '../../store/useI18n';
import { isOpenDesignAccountEnabled, needsProviderSetupForAgent } from '../../utils/providerReadiness';
import { createTrackingEntryId, trackUiClick } from '../../tracking/tracert';
import { useElementViewed } from '../../tracking/useElementViewed';

export type ProviderSetupPendingAction = ({ projectId: string; canvasId: string; revision?: string } & (
  | {
      kind: 'run-node';
      nodeId: string;
      overrides?: Record<string, unknown>;
      nodeType?: NodeType;
      nodeTitle?: string;
      providerName?: string;
      forceSetup?: boolean;
    }
  | {
      kind: 'run-workflow';
      scope: WorkflowScope;
      providerName?: string;
      forceSetup?: boolean;
    }))
  | {
      kind: 'home-launch';
      intent?: 'interactive_drama';
      draftId?: string;
      draft: SetupDraft;
      files?: File[];
      agentId: string;
      modelId?: string;
      reasoning?: string;
      mode?: AgentExecutionMode;
      permissionMode?: AgentPermissionMode;
      aspectRatio?: AspectRatio;
      mentions?: MentionItem[];
      onAccepted?: () => void;
    }
  | {
      kind: 'agent-message';
      projectId: string;
      canvasId: string;
      revision?: string;
      delivery?: 'turn' | 'message';
      sessionId?: string;
      originSessionId?: string;
      originScope: string;
      rememberSession: (sessionId: string) => void;
      draft: SetupDraft;
      agentId: string;
      onAccepted?: () => void;
      modelId?: string;
    };

type HomeRetry = SetupLocation & { attachments: AssetRef[]; submission?: AgentTurnInput; complete?: () => void };

export async function prepareHomeLaunch(
  action: Extract<ProviderSetupPendingAction, { kind: 'home-launch' }>,
  retry: HomeRetry | undefined,
  remember: (next: HomeRetry) => void,
  store: Pick<AppState, 'createProject' | 'prepareProject'>,
  fallbackName: string,
) {
  if (retry && action.intent === 'interactive_drama') return retry;
  let destination = retry;
  if (!destination) {
    const prompt = action.draft.content;
    const input = {
      name: prompt.replace(/\s+/g, ' ').slice(0, 18) || fallbackName,
      kind: 'short-drama', aspectRatio: action.aspectRatio ?? '9:16', description: prompt,
      initialPrompt: prompt, initialViewMode: action.intent === 'interactive_drama' ? 'interactive' : 'canvas',
      draftId: action.draftId, intent: action.intent,
    } as const;
    if (action.intent === 'interactive_drama') {
      const { project, targetCanvasId, uploadedAttachments, complete } = await store.prepareProject({
        ...input, initialFiles: action.files,
      });
      destination = { projectId: project.id, canvasId: targetCanvasId, attachments: uploadedAttachments, complete };
      remember(destination);
      return destination;
    }
    const project = await store.createProject(input);
    destination = { projectId: project.id, canvasId: project.activeCanvasId, attachments: [] };
    remember(destination);
  }
  // Checkpoint each successful upload so a partial failure can resume at the next file.
  for (const file of action.files?.slice(destination.attachments.length) ?? []) {
    const asset = await api.uploadAsset(destination.projectId, file);
    destination = { ...destination, attachments: [...destination.attachments, asset] };
    remember(destination);
  }
  return destination;
}

interface ProviderSetupModalProps {
  pendingAction?: ProviderSetupPendingAction;
}

export function ProviderSetupModal({ pendingAction }: ProviderSetupModalProps) {
  const t = useI18n();
  const locale = useAppStore((s) => s.locale);
  const isZh = locale === 'zh-CN';
  const accountStatus = useAppStore((s) => s.accountStatus);
  const waitingOAuth = useAppStore(s => s.loginPolling);
  const canLogin = useAppStore(s => s.canLogin);
  const providers = useAppStore((s) => s.providers);
  const loginOpenDesign = useAppStore((s) => s.loginOpenDesign);
  const openSettings = useAppStore((s) => s.openSettings);
  const closeModal = useAppStore((s) => s.closeModal);
  const runNode = useAppStore((s) => s.runNode);
  const runWorkflow = useAppStore((s) => s.runWorkflow);
  const startAgentTurn = useAppStore((s) => s.startAgentTurn);
  const sendAgentMessage = useAppStore((s) => s.sendAgentMessage);
  const pushToast = useAppStore((s) => s.pushToast);
  const activeProjectId = useAppStore((s) => s.activeProjectId);

  const [entryId] = useState<string>(() => createTrackingEntryId());
  const setupTrigger =
    pendingAction?.kind === 'home-launch'
      ? 'home_launch'
      : pendingAction?.kind === 'agent-message'
        ? 'agent_message'
        : pendingAction?.kind === 'run-node'
          ? 'run_node'
          : pendingAction?.kind === 'run-workflow'
            ? 'run_workflow'
            : 'manual';
  const setupWorkId =
    pendingAction && 'projectId' in pendingAction ? pendingAction.projectId : activeProjectId ?? undefined;
  const [viewKey] = useState<string>(() => `provider_setup:${setupTrigger}:${entryId}`);

  useElementViewed(true, viewKey, 'provider_setup', 'modal', {
    trigger: setupTrigger,
    hook_id: 'provider_setup_gate',
    entry_id: entryId,
    ...(setupWorkId ? { work_id: setupWorkId } : {}),
  });

  const dismissWithTracking = () => {
    if (resuming) return;
    trackUiClick('provider_setup', 'dismiss', {
      trigger: setupTrigger,
      hook_id: 'provider_setup_gate',
      entry_id: entryId,
      ...(setupWorkId ? { work_id: setupWorkId } : {}),
    });
    closeModal();
  };

  const [signingIn, setSigningIn] = useState(false);
  const [resuming, setResuming] = useState(false);
  // Keep a created project/session for an explicit retry after a rejected turn.
  const [homeRetry, setHomeRetry] = useState<HomeRetry>();
  const replay = pendingAction?.kind === 'agent-message' || pendingAction?.kind === 'home-launch' ? pendingAction : undefined;
  const modelsStatus = useAppStore(s => s.modelsStatus);
  const location = replay?.kind === 'agent-message' ? replay : homeRetry;
  const modelId = useAppStore(s => replay && setupModelId(s, replay, location));
  const changed = modelId === null;
  const failedModels = !!replay && modelsStatus === 'error';
  const loadingModels = !!replay && (modelsStatus === 'loading' || modelsStatus === 'idle');
  const blocked = !!replay && !modelId;
  const [wasSignedInOnOpen] = useState(() => isOpenDesignAccountEnabled(accountStatus, providers));
  const [initialCheckedAt] = useState(() => accountStatus?.checkedAt);
  const [signInInitiated, setSignInInitiated] = useState(false);

  // Keep global shortcuts (Escape, Cmd/Ctrl+,) from dismissing or replacing
  // the modal while a replay is in flight, and route normal Escape through handleDismiss
  // so keyboard dismissals record the same dismiss event as clicking Close/backdrop.
  useEffect(() => {
    const guard = (e: KeyboardEvent) => {
      const isMod = e.metaKey || e.ctrlKey;
      if (resuming) {
        if (e.key === 'Escape' || (isMod && e.key === ',')) {
          e.preventDefault();
          e.stopImmediatePropagation();
        }
        return;
      }
      if (e.key === 'Escape' && !e.defaultPrevented && !e.isComposing) {
        e.preventDefault();
        e.stopImmediatePropagation();
        trackUiClick('provider_setup', 'dismiss', {
          trigger: setupTrigger,
          hook_id: 'provider_setup_gate',
          entry_id: entryId,
          ...(setupWorkId ? { work_id: setupWorkId } : {}),
        });
        closeModal();
      }
    };
    window.addEventListener('keydown', guard, true);
    return () => window.removeEventListener('keydown', guard, true);
  }, [closeModal, entryId, resuming, setupTrigger, setupWorkId]);

  const forceSetup =
    pendingAction && 'forceSetup' in pendingAction && Boolean(pendingAction.forceSetup);
  const openDesignReady = isOpenDesignAccountEnabled(accountStatus, providers);
  const reauthenticated =
    openDesignReady &&
    (!wasSignedInOnOpen ||
      (signInInitiated && !signingIn && accountStatus?.checkedAt !== initialCheckedAt));
  const providerName = pendingAction && 'providerName' in pendingAction ? pendingAction.providerName : undefined;
  const ark = providerName === 'Volcengine Ark';
  const isSignedIn = !ark && (!forceSetup || reauthenticated) && openDesignReady;
  const byokReady = pendingAction?.kind === 'agent-message' && providers.length > 0 && !!accountStatus &&
    !needsProviderSetupForAgent(pendingAction.agentId, accountStatus, providers, true);
  const ready = isSignedIn || byokReady;
  const showLocalH3Shortcut =
    !pendingAction ||
    pendingAction.kind === 'run-workflow' ||
    (pendingAction.kind === 'run-node' && pendingAction.nodeType === 'video');

  const handleOpenDesignSignIn = async () => {
    setSignInInitiated(true);
    setSigningIn(true);
    try {
      await loginOpenDesign({ hookId: 'provider_setup_gate', entryId });
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : isZh ? '启动登录失败' : 'Failed to start sign-in',
        'error',
      );
    } finally {
      setSigningIn(false);
    }
  };

  const handleContinueGenerate = async () => {
    if (resuming || blocked) return;
    trackUiClick('provider_setup', 'continue_after_ready', {
      trigger: setupTrigger,
      hook_id: 'provider_setup_gate',
      entry_id: entryId,
      ...(setupWorkId ? { work_id: setupWorkId } : {}),
    });
    if (!pendingAction) {
      closeModal();
      return;
    }

    try {
      const current = useAppStore.getState();
      if (pendingAction.kind !== 'home-launch' && (current.activeProjectId !== pendingAction.projectId || current.activeCanvasId !== pendingAction.canvasId ||
          current.getActiveCanvas()?.revision !== pendingAction.revision)) {
        closeModal();
        pushToast(isZh ? '画布已改变，请确认后重新运行。' : 'Canvas changed. Check your target before running again.', 'warning');
        return;
      }
      if (pendingAction.kind === 'run-node') {
        closeModal();
        await runNode(pendingAction.nodeId, pendingAction.overrides);
        return;
      }
      if (pendingAction.kind === 'run-workflow') {
        closeModal();
        await runWorkflow(pendingAction.scope);
        return;
      }
      if (!modelId) return;
      setResuming(true);
      const home = pendingAction.kind === 'home-launch';
      const prepared = home
        ? await prepareHomeLaunch(pendingAction, homeRetry, setHomeRetry, current, t.app.newProject)
        : undefined;
      const destination = prepared ?? location;
      if (!destination) return;
      const { projectId, canvasId } = destination;
      const state = useAppStore.getState();
      if (setupModelId(state, pendingAction, destination) !== modelId) {
        pushToast(t.agentFeedback.sendFailed, 'warning');
        return;
      }
      const expected = setupSession(state, destination);
      const draft = {
        ...pendingAction.draft, canvasId, modelId, agentId: pendingAction.agentId,
        ...(home && pendingAction.intent === 'interactive_drama'
          ? { content: interactiveLaunchPrompt(pendingAction.draft.content, locale) } : {}),
        ...(prepared?.attachments.length
          ? { attachments: [...(pendingAction.draft.attachments ?? []), ...prepared.attachments] } : {}),
      };
      const target = await resolveAgentSend(projectId, canvasId, expected, draft, {
        implicitModelId: modelId, launchAgentId: home ? pendingAction.agentId : undefined,
        resumeRevision: home ? undefined : pendingAction.revision,
      });
      if (!target) {
        pushToast(t.agentFeedback.sendFailed, 'warning');
        return;
      }
      if (prepared) setHomeRetry({ ...prepared, sessionId: target.session.id, submission: draft });
      else if (!home) pendingAction.rememberSession(target.session.id);
      const accepted = !home && pendingAction.delivery === 'message'
        ? await sendAgentMessage(projectId, target.session.id, draft, pendingAction.onAccepted, target.revision)
        : await startAgentTurn(projectId, target.session.id, draft, { resumeRevision: target.revision, retryOf: homeRetry?.submission });
      if (!accepted) return;
      prepared?.complete?.();
      pendingAction.onAccepted?.();
      closeModal();
      if (home) {
        state.setAgentDock('sidebar');
        navigateApp(buildWorkspacePath(projectId, pendingAction.intent === 'interactive_drama' ? 'interactive' : 'canvas', canvasId));
      }
    } catch (err) {
      pushToast(
        err instanceof Error
          ? err.message
          : isZh
            ? '继续执行失败，请重试'
            : 'Failed to continue. Please try again.',
        'error',
      );
    } finally {
      setResuming(false);
    }
  };

  const modalTitle = ready && !isSignedIn ? t.agentFeedback.providerReady : isSignedIn
    ? isZh
      ? '已登录 OpenDesign'
      : 'Signed in to OpenDesign'
    : pendingAction?.kind === 'home-launch'
      ? isZh
        ? '登录后开始创作'
        : 'Sign in to start creating'
      : pendingAction?.kind === 'agent-message'
        ? isZh
          ? '登录后继续对话'
          : 'Sign in to continue'
        : pendingAction?.kind === 'run-workflow'
          ? isZh
            ? '登录后运行工作流'
            : 'Sign in to run workflow'
          : pendingAction?.kind === 'run-node'
            ? isZh
              ? '登录后运行当前节点'
              : 'Sign in to run this node'
            : isZh
              ? '连接模型以开始创作'
              : 'Connect models to start creating';

  const targetSummary =
    pendingAction?.kind === 'run-workflow'
      ? 'nodeIds' in pendingAction.scope
        ? isZh ? `指定的 ${pendingAction.scope.nodeIds.length} 个节点` : `${pendingAction.scope.nodeIds.length} specified nodes`
        : isZh ? '当前整集工作流' : 'Current workflow'
      : pendingAction?.kind === 'home-launch'
        ? isZh
          ? '你的创作指令'
          : 'your prompt'
        : pendingAction?.kind === 'agent-message'
          ? isZh
            ? '你的对话指令'
            : 'your message'
          : pendingAction?.nodeTitle
            ? isZh
              ? `节点「${pendingAction.nodeTitle}」`
              : `"${pendingAction.nodeTitle}"`
            : isZh
              ? '当前节点'
              : 'the current node';

  const secondaryDismissLabel =
    !pendingAction || pendingAction.kind === 'home-launch'
      ? isZh
        ? '返回首页'
        : 'Back to Home'
      : isZh
        ? '先回画布看看'
        : 'Back to Canvas';

  const modalSubtitle = ready
    ? pendingAction
      ? isZh
        ? `${targetSummary}已保留，确认后将立即继续。`
        : `We kept ${targetSummary}. Confirm below to continue right away.`
      : isZh
        ? '账号已连接，现在可以随时调用多模态模型。'
        : 'Your account is connected. You can run multimodal models anytime.'
    : pendingAction
      ? isZh
        ? `完成登录后将保留${targetSummary}，可直接继续运行。`
        : `Sign in to keep ${targetSummary} and continue right away.`
      : isZh
        ? '登录账号即可直接调用创作模型，无需手动配置密钥。'
        : 'Sign in to run creative models right away without managing keys.';

  return (
    <ModalDialog
      onDismiss={dismissWithTracking}
      onSettingsShortcut={openSettings}
      className="otv-modal otv-setup-modal"
      testId="provider-setup-modal"
      busy={resuming}
    >
        <div className="otv-modal-header otv-setup-header">
          <div className="otv-setup-header-text">
            <ModalTitle id="provider-setup-title" className="otv-modal-title otv-setup-title">
              {providerName && !isSignedIn
                ? isZh ? `请配置${ark ? '火山方舟（Volcengine Ark）' : providerName} API Key` : `Set up your ${providerName} API key`
                : modalTitle}
            </ModalTitle>
            <p className="otv-setup-subtitle">{providerName && !isSignedIn
              ? isZh ? `${targetSummary}的参数已保留。请在模型供应商设置中启用该渠道并填写密钥，再运行原节点。`
                : `Your settings for ${targetSummary} are saved. Enable the provider and add its key, then retry.`
              : ready && blocked
                ? changed ? t.agentFeedback.destinationChanged
                  : failedModels ? t.agentFeedback.modelsFailed
                  : loadingModels ? t.app.loading : t.app.modelSelectionUnavailable
                : modalSubtitle}</p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={resuming}
            aria-label={t.app.close}
            icon={<RiCloseLine size={16} aria-hidden="true" />}
            onClick={dismissWithTracking}
          />
        </div>

        <div className="otv-modal-body otv-setup-body">
          {ready ? (
            <div className="otv-setup-ready" data-testid="provider-setup-ready">
              <div className="otv-setup-ready-account">
                <span className="otv-badge otv-badge-success">
                  {isSignedIn ? t.app.signedIn : t.app.localKeys}
                </span>
                <strong className="otv-setup-ready-name">
                  {isSignedIn && (accountStatus?.displayName || accountStatus?.email || 'OpenDesign Cloud')}
                </strong>
              </div>
              <div className="otv-setup-ready-actions">
                {failedModels && !changed && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="md"
                    disabled={resuming}
                    onClick={() => void useAppStore.getState().refreshModels({ refresh: true, manual: true })}
                    data-testid="provider-setup-reload-btn"
                  >
                    {t.agentFeedback.reloadModels}
                  </Button>
                )}
                <Button
                  type="button"
                  variant="primary"
                  size="md"
                  loading={resuming || loadingModels}
                  aria-busy={resuming || loadingModels}
                  disabled={blocked || resuming}
                  onClick={() => void handleContinueGenerate()}
                  data-testid="provider-setup-continue-btn"
                >
                  <span>
                    {pendingAction
                      ? isZh
                        ? '确认并继续'
                        : 'Confirm & Continue'
                      : isZh
                        ? '开始使用'
                        : 'Done'}
                  </span>
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="md"
                  disabled={resuming}
                  onClick={dismissWithTracking}
                >
                  <span>{secondaryDismissLabel}</span>
                </Button>
              </div>
            </div>
          ) : (
            <>
              {/* Primary Path: OpenDesign Account (flat on modal surface, no nested box) */}
              {!ark && <div
                className="otv-setup-primary"
                data-testid="provider-setup-opendesign-card"
              >
                <div className="otv-setup-primary-actions">
                  <Button
                    type="button"
                    variant="primary"
                    size="md"
                    className="w-full"
                    disabled={!canLogin}
                    title={canLogin ? undefined : t.app.hostSignInUnavailable}
                    loading={signingIn}
                    onClick={() => void handleOpenDesignSignIn()}
                    data-testid="provider-setup-signin-btn"
                  >
                    <span>
                      {waitingOAuth
                        ? isZh
                          ? '等待浏览器完成登录…'
                          : 'Waiting for browser sign-in…'
                        : isZh
                          ? '一键登录 OpenDesign'
                          : 'Sign in with OpenDesign'}
                    </span>
                  </Button>

                  <p className="otv-setup-primary-hint">
                    {isZh
                      ? '免配 Key，1 个账号调用全模态模型，可随时与自有 Key 混用'
                      : 'Zero-key access to all modalities; mix with your own keys anytime.'}
                  </p>
                </div>
              </div>}

              {/* Secondary Paths */}
              {!ark && <div className="otv-setup-divider" role="separator">
                <span>{isZh ? '或其他方法' : 'Or use another option'}</span>
              </div>}

              <div className="otv-setup-alt-list">
                <div className="otv-setup-alt-row" data-testid="provider-setup-byok-card">
                  <div className="otv-setup-alt-info">
                    <span className="otv-setup-alt-title">
                      {isZh ? '自带 API Key（BYOK）' : 'Bring Your Own Key (BYOK)'}
                    </span>
                    <p className="otv-setup-alt-sub">
                      {isZh
                        ? '密钥仅存本机，按所选模型商原价直连计费'
                        : 'Keys stay on your machine; billed directly by your model provider'}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      trackUiClick('provider_setup', 'open_byok', {
                        trigger: setupTrigger,
                        hook_id: 'provider_setup_gate',
                        entry_id: entryId,
                        ...(setupWorkId ? { work_id: setupWorkId } : {}),
                      });
                      if (pendingAction?.kind !== 'agent-message') closeModal();
                      openSettings('providers');
                    }}
                    data-testid="provider-setup-byok-btn"
                  >
                    <span>{isZh ? '去配置' : 'Configure'}</span>
                  </Button>
                </div>

                {!ark && showLocalH3Shortcut && (
                  <div className="otv-setup-alt-row">
                    <div className="otv-setup-alt-info">
                      <span className="otv-setup-alt-title">
                        {isZh ? '本机运行视频模型' : 'Run video model locally'}
                      </span>
                      <p className="otv-setup-alt-sub">
                        {isZh
                          ? '需独立显卡或 Apple Silicon，本地推理免云端费用'
                          : 'Requires a local GPU or Apple Silicon; no cloud API fee'}
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        trackUiClick('provider_setup', 'open_local_h3', {
                          trigger: setupTrigger,
                          hook_id: 'provider_setup_gate',
                          entry_id: entryId,
                          ...(setupWorkId ? { work_id: setupWorkId } : {}),
                        });
                        closeModal();
                        openSettings('local-h3');
                      }}
                      data-testid="provider-setup-local-h3-btn"
                    >
                      <span>{isZh ? '去启用' : 'Set up'}</span>
                    </Button>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
    </ModalDialog>
  );
}

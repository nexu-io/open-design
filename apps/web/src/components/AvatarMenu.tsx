import { requestAmrModelCatalog } from '../runtime/amr-funding-feedback';
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { getResolvedDeviceId } from '../analytics/client';
import { amrHandoffDeviceId, attributedAmrUrl, recordAmrEntry } from '../analytics/amr-attribution';
import { useAnalytics } from '../analytics/provider';
import { useT } from '../i18n';
import { AgentIcon } from './AgentIcon';
import { modelProviderIconSrc } from './modelProviderIcon';
import { RemixIcon } from './RemixIcon';
import {
  agentModelIsSelectable,
  defaultAgentModelId,
  effectiveAgentModelChoice,
} from './agentModelSelection';
import {
  matchesModelSearch,
  modelVersionLabel,
  orderModelOptionsByAvailability,
  sharedProviderPrefix,
  withoutSharedProviderPrefix,
} from './modelOptions';
import {
  mergeProviderModelOptions,
  providerModelsCacheKey,
} from './providerModelsCache';
import { KNOWN_PROVIDERS } from '../state/config';
import { SUGGESTED_MODELS_BY_PROTOCOL } from '../state/apiProtocols';
import { fetchProviderModels } from '../providers/provider-models';
import {
  canReachWorkspaceBillingEntrance,
  workspaceBillingAuthorityContext,
} from '@open-design/contracts';
import type { AgentInfo, AppConfig, ExecMode, ProviderModelOption } from '../types';
import {
  canUpgradeVelaPlan,
  fetchVelaLoginStatus,
  type VelaLoginStatus,
} from '../providers/daemon';
import { openExternalUrl } from '../providers/registry';
import { amrPlansUrlForWorkspace } from '../runtime/amr-guidance';
import { isMacPlatform } from '../utils/platform';
import {
  useWorkspaceBillingResponse,
  useWorkspaceContext,
  workspaceBillingSummaryForContext,
} from '../collab/useWorkspaceContext';
import {
  projectWorkspaceContext,
  projectWorkspaceScopeReady,
  type ProjectWorkspaceScopeState,
} from '../collab/useProjectWorkspaceScope';

interface Props {
  config: AppConfig;
  agents: AgentInfo[];
  daemonLive: boolean;
  onModeChange: (mode: ExecMode) => void;
  onAgentChange: (id: string) => void;
  onAgentModelChange: (
    id: string,
    choice: { model?: string; reasoning?: string; serviceTier?: string },
  ) => void;
  onApiModelChange?: (model: string) => void;
  providerModelsCache?: Record<string, ProviderModelOption[]>;
  onOpenSettings: (section?: 'execution') => void;
  onRefreshAgents: () => void;
  onBack?: () => void;
  placement?: 'down' | 'up';
  /** Fired when the dropdown transitions from closed to open. */
  onOpen?: () => void;
  /**
   * A monotonically advancing counter that asks this popover to open.
   *
   * The error card's 'switch model' action has to reach in from outside — the
   * delivered design says it "opens the model picker directly"
   * (`error-ux-design.md:130`, S08). This is a one-way request, not control of
   * the open state: the popover still opens and closes on its own the rest of
   * the time, and a re-render that does not advance the counter does nothing,
   * so a menu the user just dismissed does not spring back.
   */
  openSignal?: number;
  /**
   * Project detail supplies its daemon-authoritative persisted workspace
   * scope. Other surfaces omit it and continue using the ambient navigation
   * workspace.
   */
  projectWorkspaceScope?: ProjectWorkspaceScopeState;
}

/**
 * Compact runtime control. Click opens a dropdown with the OpenDesign account
 * and the model picker for the active agent. Execution wiring that is not a
 * per-message choice (execution mode, which CLI agent, PATH rescan, BYOK
 * provider setup) lives in Settings → Execution; this popover keeps the
 * active agent's model and reasoning choices close to the composer.
 */
export function AvatarMenu({
  config,
  agents,
  onAgentChange,
  onAgentModelChange,
  onApiModelChange,
  providerModelsCache,
  onOpenSettings,
  onBack,
  placement = 'down',
  onOpen,
  projectWorkspaceScope,
  openSignal,
}: Props) {
  const t = useT();
  const analytics = useAnalytics();
  // recvqfYKutwWlQ: gate the AMR upgrade entry on billing permission below,
  // not just plan tier — a team member without `canManageBilling` (owner-only)
  // can't act on an upgrade even when the tier itself is upgradeable.
  const {
    context: ambientWorkspaceContext,
    loading: ambientWorkspaceContextLoading,
  } = useWorkspaceContext();
  const workspaceContext = projectWorkspaceScope
    ? projectWorkspaceContext(projectWorkspaceScope.scope)
    : ambientWorkspaceContext;
  const workspaceContextLoading = projectWorkspaceScope
    ? projectWorkspaceScope.loading ||
      !projectWorkspaceScopeReady(projectWorkspaceScope.scope)
    : ambientWorkspaceContextLoading;
  const workspaceBillingResponse = useWorkspaceBillingResponse(
    projectWorkspaceScope
      ? {
          context: workspaceContext,
          loading: workspaceContextLoading,
          revision: `${projectWorkspaceScope.scope?.projectId ?? 'unknown'}:${
            projectWorkspaceScope.scope?.workspaceId ?? 'unbound'
          }`,
        }
      : undefined,
  );
  const [open, setOpen] = useState(false);
  const [modelQuery, setModelQuery] = useState('');
  // Toggle that reports the closed→open transition (for analytics) without
  // firing on close.
  function toggleOpen() {
    if (!open && config.mode === 'daemon' && config.agentId === 'amr') requestAmrModelCatalog();
    setOpen((v) => {
      if (!v) onOpen?.();
      return !v;
    });
  }
  /*
   * Honour an outside open request. Keyed on the counter's value rather than
   * its truthiness so that repeated requests all land, and guarded by the last
   * value seen so an ordinary re-render never reopens a dismissed menu.
   */
  const lastOpenSignalRef = useRef(openSignal);
  useEffect(() => {
    if (openSignal === undefined) return;
    if (lastOpenSignalRef.current === openSignal) return;
    lastOpenSignalRef.current = openSignal;
    setOpen((wasOpen) => {
      if (!wasOpen) onOpen?.();
      return true;
    });
  }, [openSignal, onOpen]);
  // The model filter is per-open: a closed popover reopens on the full list.
  useEffect(() => {
    if (!open) setModelQuery('');
  }, [open]);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const [popoverStyle, setPopoverStyle] = useState<CSSProperties | null>(null);

  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (wrapRef.current?.contains(target) || popoverRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;

    const updatePosition = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;

      const margin = 16;
      const gap = 8;
      // The popover stays inside the composer shell it belongs to: its left
      // and right bounds are the shell's own edges (viewport margin as the
      // outer floor), and it right-aligns to the trigger so a narrow shell
      // never pushes the menu past the card. Outside a shell (no
      // `.composer-shell` ancestor) it falls back to the viewport bounds.
      const composer = triggerRef.current?.closest('.composer-shell')?.getBoundingClientRect();
      const minLeft = Math.max(margin, composer?.left ?? margin);
      const maxRight = Math.min(window.innerWidth - margin, composer?.right ?? window.innerWidth - margin);
      const width = Math.min(208, Math.max(0, maxRight - minLeft));
      const left = Math.min(
        Math.max(composer ? rect.right - width : rect.left, minLeft),
        maxRight - width,
      );

      if (placement === 'up') {
        // The model list is unbounded (an agent can expose 30+ models), so the
        // popover has to stay inside the viewport or the active row scrolls off
        // the top of the screen and becomes unreachable.
        const available = Math.max(160, rect.top - margin - gap);
        setPopoverStyle({
          position: 'fixed',
          top: 'auto',
          bottom: Math.max(margin, window.innerHeight - rect.top + gap),
          left,
          right: 'auto',
          width,
          maxHeight: Math.min(520, available),
          overflowY: 'auto',
          zIndex: 1000,
        });
        return;
      }

      const top = rect.bottom + gap;
      const available = Math.max(160, window.innerHeight - top - margin);
      setPopoverStyle({
        position: 'fixed',
        top,
        bottom: 'auto',
        left,
        right: 'auto',
        width,
        maxHeight: Math.min(520, available),
        overflowY: 'auto',
        zIndex: 1000,
      });
    };

    updatePosition();
    // The composer shell grows and shrinks with the draft (auto-height editor,
    // attachment band), which moves the trigger without a window resize.
    const composer = triggerRef.current?.closest('.composer-shell');
    const resizeObserver = composer ? new ResizeObserver(updatePosition) : null;
    if (composer) resizeObserver?.observe(composer);
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      resizeObserver?.disconnect();
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open, placement]);

  const currentAgent = useMemo(
    () => agents.find((a) => a.id === config.agentId) ?? null,
    [agents, config.agentId],
  );
  const currentAgentModelOptions = useMemo(() => {
    const models = currentAgent?.models ?? [];
    if (currentAgent?.id !== 'amr') return models;
    return orderModelOptionsByAvailability(models);
  }, [currentAgent]);

  // A provider prefix shared by the whole catalog is context, not identity —
  // dropped from the row labels below so the ellipsised half stays the part
  // that tells the rows apart.
  const agentSharedProviderPrefix = sharedProviderPrefix(
    currentAgentModelOptions.map((m) => m.label),
  );

  const amrAgent = useMemo(
    () => agents.find((a) => a.id === 'amr' && a.available) ?? null,
    [agents],
  );
  const amrAvailable = amrAgent !== null;
  const amrProfile = config.agentCliEnv?.amr?.OPEN_DESIGN_AMR_PROFILE;

  // Fetch the live login status when the popover opens so plan-gated model
  // rows route to the signed-in profile's workspace-scoped plans page (see
  // openAmrUpgrade).
  const [amrAccount, setAmrAccount] = useState<VelaLoginStatus | null>(null);
  useEffect(() => {
    if (!open || !amrAvailable) {
      setAmrAccount(null);
      return;
    }
    let cancelled = false;
    setAmrAccount(null);
    void fetchVelaLoginStatus()
      .then((status) => {
        if (!cancelled) setAmrAccount(status);
      })
      .catch(() => {
        if (!cancelled) setAmrAccount(null);
      });
    return () => {
      cancelled = true;
    };
  }, [open, amrAvailable]);
  /*
   * The plan tier of the workspace in scope, read through the ONE projection
   * that is allowed to answer that question.
   *
   * This used to read the exact billing SNAPSHOT directly, which is the same
   * source `workspaceBillingSummaryForContext` consults first — but only the
   * first. The projection also carries a fallback that was approved and is
   * load-bearing: when a TEAM workspace has no authorized snapshot, a
   * team-namespaced account tier may stand in for it (a personal tier may not,
   * because it describes the account's own subscription and cannot name a team
   * workspace's plan). Reading the snapshot directly walked around that
   * fallback, and there was no third source to catch the fall.
   *
   * The snapshot goes missing for reasons that have nothing to do with the
   * viewer's entitlements: A answers the snapshot route 409
   * `billing_workspace_snapshot_unsupported` while `/wallet/balance` still
   * answers 200; a rolling deploy leaves an old API pod 404/405-ing the route
   * for a few minutes; a local vela CLI predates `--workspace-id`. The daemon
   * then omits the `workspaceSnapshot` key entirely. On this surface that
   * turned into `scopedPlanId: null`, `canUpgradeVelaPlan(null) === false`, and
   * a veto landing BEFORE `canReachWorkspaceBillingEntrance` ever got asked —
   * so a team owner clicked a plan-gated model and nothing happened at all.
   *
   * Ordering is unchanged where it matters: the projection consults the
   * snapshot FIRST, so a present snapshot still outranks the account tier.
   *
   * It is a pure function of the response this component already holds, so the
   * corrected tier lands on the same render frame — there is no second async
   * hop that would paint the wrong identity first and fix it later.
   */
  const scopedWorkspaceBilling = workspaceBillingSummaryForContext(
    workspaceBillingResponse,
    workspaceContext,
  );
  const scopedPlanId =
    workspaceContext?.workspaceType === 'team'
      ? scopedWorkspaceBilling?.membershipTier?.trim() || null
      : workspaceContext?.workspaceType === 'personal'
        ? workspaceBillingResponse?.summary?.membershipTier?.trim() || null
        : null;
  const amrPlanId = projectWorkspaceScope
    ? scopedPlanId
    : scopedPlanId ?? (amrAccount?.loggedIn
      ? amrAccount.account?.plan?.trim() || null
      : null);
  const amrResolvedProfile = amrAccount?.profile ?? amrProfile;
  const financialWorkspaceId =
    !workspaceContextLoading && workspaceContext?.workspaceId.trim()
      ? workspaceContext.workspaceId
      : null;
  const amrPlansUrl = amrPlansUrlForWorkspace(
    amrResolvedProfile,
    financialWorkspaceId,
  );
  /*
   * Whether the viewer may be shown a billing entrance at all.
   *
   * This asked `workspaceContext.permissions.canManageBilling` directly, and got
   * both halves of the question wrong on a project page:
   *
   *  - It bypassed {@link canReachWorkspaceBillingEntrance}, whose FIRST line
   *    exempts a non-team workspace. `canManageBilling` is `readable && isOwner`
   *    — a TEAM question about spending money that is not only yours. A personal
   *    workspace has no second member, so asking it there only deletes the
   *    person's own way to pay. (The comment that used to sit here claimed
   *    personal workspaces were unaffected. They were affected from the day it
   *    landed, because of the second half.)
   *  - On a project page `workspaceContext` is the project's SCOPE, and the
   *    daemon's scope fast path publishes a placeholder `role: 'member'` for
   *    every caller — see `resolveLocalProjectWorkspaceScope`. So
   *    `canManageBilling` was false even for the workspace owner, and
   *    `openAmrUpgrade` returned early: a plan-gated model kept its "upgrade to
   *    use this" tooltip and did nothing at all when clicked.
   *
   * `workspaceBillingAuthorityContext` is the one sanctioned way to answer a
   * money question from a scope context: it adopts the real role, and ONLY the
   * role, from the shell's authority when that authority names the same
   * principal — never a different workspace's, and never anything else about it.
   */
  const billingEntranceContext = projectWorkspaceScope
    ? workspaceBillingAuthorityContext(workspaceContext, ambientWorkspaceContext)
    : workspaceContext;
  const amrCanUpgrade =
    !!amrAccount?.loggedIn &&
    canUpgradeVelaPlan(amrPlanId?.replace(/^team[_-]/i, '')) &&
    billingEntranceContext !== null &&
    canReachWorkspaceBillingEntrance(billingEntranceContext) &&
    amrPlansUrl !== null;
  const openAmrTarget = (
    targetUrl: string | null,
    source: 'avatar_amr_upgrade',
  ) => {
    if (!targetUrl) return;
    const attribution = recordAmrEntry(analytics.track, source, new Date(), {
      metricsConsent: config.telemetry?.metrics === true,
    });
    const deviceId = amrHandoffDeviceId({
      metricsConsent: config.telemetry?.metrics === true,
      resolvedDeviceId: getResolvedDeviceId(),
      installationId: config.installationId,
    });
    setOpen(false);
    void openExternalUrl(attributedAmrUrl(targetUrl, attribution, deviceId));
  };
  // Plan-gated models stay visible but are not selectable; clicking one routes
  // to the plans page instead of silently choosing a model the run would reject.
  const openAmrUpgrade = () => {
    if (!amrCanUpgrade) return;
    openAmrTarget(amrPlansUrl, 'avatar_amr_upgrade');
  };

  // Resolve the user's model + reasoning pick for the active agent. Falls
  // back to the agent's declared default when the saved effort is absent or
  // belongs to a different model route.
  const currentChoice =
    (config.agentId && config.agentModels?.[config.agentId]) || {};
  const normalizedCurrentChoice = effectiveAgentModelChoice(currentAgent, currentChoice) ?? currentChoice;
  const currentModelId =
    normalizedCurrentChoice.model ?? defaultAgentModelId(currentAgent);
  const activeReasoningOptions =
    currentAgent?.models?.find((model) => model.id === currentModelId)?.reasoningOptions ??
    currentAgent?.reasoningOptions;
  const currentReasoningId =
    activeReasoningOptions?.some(
      (option) => option.id === normalizedCurrentChoice.reasoning,
    )
      ? normalizedCurrentChoice.reasoning!
      : activeReasoningOptions?.find((option) => option.default)?.id ??
        activeReasoningOptions?.[0]?.id ?? null;
  const currentModelOption = currentAgent?.models?.find(
    (m) => m.id === currentModelId,
  ) ?? null;
  const currentModelLabel = currentModelOption?.label;
  const currentServiceTierOptions = currentModelOption?.serviceTierOptions ?? [];
  const currentServiceTierId = currentServiceTierOptions.some(
    (tier) => tier.id === currentChoice.serviceTier,
  )
    ? currentChoice.serviceTier!
    : 'default';
  const apiModelLabel = config.model?.trim() || null;

  // BYOK catalogue for the composer popover. The popover is the model picker
  // for the ACTIVE execution mode, so BYOK mode offers a selectable provider
  // catalogue writing through `onApiModelChange`, exactly like daemon mode
  // offers the agent catalogue through `onAgentModelChange` (regression
  // #6142 collapsed this into a read-only readout). Models come from the
  // shared Settings cache when the host passes one, with a local discovery
  // fetch as fallback so surfaces without cache wiring still get the live
  // catalogue; the curated suggested list seeds the merge either way.
  const apiProtocol = config.apiProtocol ?? 'anthropic';
  const byokProvider = useMemo(
    () =>
      KNOWN_PROVIDERS.find(
        (provider) =>
          provider.protocol === apiProtocol &&
          (config.apiProviderBaseUrl
            ? provider.baseUrl === config.apiProviderBaseUrl
            : false),
      ) ?? KNOWN_PROVIDERS.find((provider) => provider.protocol === apiProtocol),
    [apiProtocol, config.apiProviderBaseUrl],
  );
  const byokModelsKey = providerModelsCacheKey(
    apiProtocol,
    config.baseUrl ?? '',
    config.apiKey ?? '',
    config.apiVersion ?? '',
  );
  const [discoveredByokModels, setDiscoveredByokModels] = useState<
    Record<string, ProviderModelOption[]>
  >({});
  const fetchedByokModels =
    providerModelsCache?.[byokModelsKey] ??
    discoveredByokModels[byokModelsKey] ??
    [];

  useEffect(() => {
    if (!open || config.mode !== 'api') return;
    if (fetchedByokModels.length > 0) return;
    if (apiProtocol === 'azure' || apiProtocol === 'ollama') return;
    const baseUrl = config.baseUrl?.trim() ?? '';
    if (!/^https?:\/\//i.test(baseUrl)) return;
    // AIHubMix's catalogue is public; every other protocol needs a key.
    if (apiProtocol !== 'aihubmix' && !(config.apiKey ?? '').trim()) return;
    const key = byokModelsKey;
    let cancelled = false;
    void fetchProviderModels({
      protocol: apiProtocol,
      baseUrl,
      apiKey: config.apiKey ?? '',
    })
      .then((result) => {
        if (cancelled || !result.ok || !result.models?.length) return;
        setDiscoveredByokModels((current) => ({
          ...current,
          [key]: result.models ?? [],
        }));
      })
      .catch(() => {
        // Non-fatal: the list falls back to the suggested seed models.
      });
    return () => {
      cancelled = true;
    };
  }, [
    open,
    config.mode,
    apiProtocol,
    config.baseUrl,
    config.apiKey,
    byokModelsKey,
    fetchedByokModels.length,
  ]);

  const byokModelOptions = mergeProviderModelOptions(
    fetchedByokModels,
    byokProvider?.preferredModels.length
      ? byokProvider.preferredModels
      : SUGGESTED_MODELS_BY_PROTOCOL[apiProtocol] ?? [],
  );

  // Selected-model readout shown inside the trigger (left of the Send button).
  // Hidden by default in CSS; composer-row contexts opt it in.
  const triggerModelLabel =
    config.mode === 'api'
      ? apiModelLabel
      : config.mode === 'daemon'
        ? currentModelId
          ? modelVersionLabel(currentModelId, currentModelLabel ?? currentModelId)
          : currentModelLabel ?? null
        : null;
  // Model id backing the readout — used to resolve the provider brand mark that
  // replaces the model-name text in the composer trigger.
  const triggerModelId =
    config.mode === 'api'
      ? config.model?.trim() || null
      : config.mode === 'daemon'
        ? currentModelId
        : null;
  const triggerModelIconSrc = modelProviderIconSrc(triggerModelId);
  // Whether the daemon-mode popover can offer a real model radio list. When it
  // can't (agent unavailable, or its model catalog is empty — e.g. the AMR
  // member account before the vela catalog resolves), the popover falls back
  // to a static current-model row so it never opens as an empty shell.
  const hasSelectableModels = Boolean(
    currentAgent &&
      currentAgent.available &&
      ((currentAgent.models && currentAgent.models.length > 0) ||
        (currentAgent.reasoningOptions && currentAgent.reasoningOptions.length > 0)),
  );

  // Search filter for the model lists below (project composer agent menu).
  // Matches id and label with the same rule the shared `SearchableModelSelect`
  // uses, so a query means the same thing on every model picker.
  const normalizedModelQuery = modelQuery.trim().toLowerCase();
  const matchesQuery = (model: { id: string; label: string }) =>
    !normalizedModelQuery || matchesModelSearch(model, normalizedModelQuery);
  const customAgentModelOption =
    currentAgent?.models &&
    currentModelId &&
    !currentAgent.models.some((m) => m.id === currentModelId)
      ? {
          id: currentModelId,
          label: `${currentModelId} ${t('avatar.customSuffix')}`,
        }
      : null;
  const visibleAgentModelOptions = [
    ...currentAgentModelOptions,
    ...(customAgentModelOption ? [customAgentModelOption] : []),
  ].filter(matchesQuery);
  const customByokModelOption =
    config.model && !byokModelOptions.some((m) => m.id === config.model)
      ? {
          id: config.model,
          label: `${config.model} ${t('avatar.customSuffix')}`,
        }
      : null;
  const visibleByokModelOptions = [
    ...byokModelOptions,
    ...(customByokModelOption ? [customByokModelOption] : []),
  ].filter(matchesQuery);

  return (
    <div className={`avatar-menu avatar-menu--${placement}`} ref={wrapRef}>
      <button
        ref={triggerRef}
        type="button"
        className="avatar-agent-trigger"
        data-testid="avatar-agent-trigger"
        onClick={toggleOpen}
        aria-haspopup="menu"
        aria-expanded={open}
        data-tooltip={t('avatar.title')}
        title={t('avatar.title')}
        aria-label={t('avatar.title')}
      >
        {config.mode === 'daemon' && currentAgent ? (
          <AgentIcon id={currentAgent.id} size={20} />
        ) : (
          <RemixIcon name="link" size={20} />
        )}
        {triggerModelLabel ? (
          <span className="avatar-agent-trigger__model">
            {triggerModelIconSrc ? (
              <img
                className="avatar-agent-trigger__model-logo"
                src={triggerModelIconSrc}
                alt={triggerModelLabel}
                width={18}
                height={18}
              />
            ) : (
              triggerModelLabel
            )}
          </span>
        ) : null}
        <RemixIcon name="arrow-down-s-line" size={14} />
      </button>
      {open && popoverStyle ? createPortal(
        <div
          ref={popoverRef}
          className="avatar-popover"
          role="dialog"
          aria-label={t('avatar.title')}
          style={popoverStyle}
        >
          {config.mode === 'daemon' ? (
            <>
              {hasSelectableModels && currentAgent ? (
                <div className="avatar-model-section">
                  {currentAgent.models && currentAgent.models.length > 0 ? (
                    <div className="avatar-select-row">
                      <span className="avatar-select-label">
                        {t('avatar.modelLabel')}
                      </span>
                      <input
                        type="search"
                        className="ds-picker-search avatar-model-search"
                        value={modelQuery}
                        placeholder={t('newproj.modelSearch')}
                        aria-label={t('newproj.modelSearch')}
                        data-testid="avatar-model-search"
                        onChange={(event) => setModelQuery(event.target.value)}
                      />
                      {visibleAgentModelOptions.length === 0 ? (
                        <div
                          className="avatar-model-empty"
                          data-testid="avatar-model-empty"
                        >
                          {t('homeHero.footer.noMatches')}
                        </div>
                      ) : null}
                      <div
                        className="avatar-model-list"
                        role="radiogroup"
                        aria-label={t('avatar.modelLabel')}
                        data-testid="avatar-model-list"
                      >
                        {visibleAgentModelOptions.map((model) => {
                          const active = model.id === currentModelId;
                          // Same gate the home composer's compact list asks —
                          // one definition of "locked", derived from what the
                          // config will actually keep, so the two surfaces
                          // cannot drift apart again.
                          const locked = !agentModelIsSelectable(
                            currentAgent,
                            model.id,
                          );
                          return (
                            <button
                              key={model.id}
                              type="button"
                              role="radio"
                              aria-checked={active}
                              aria-disabled={locked ? 'true' : undefined}
                              /* Rows ellipsise to a shared prefix; keep the
                                 full name or the applicable reason on hover. */
                              title={locked
                                ? t(amrCanUpgrade ? 'settings.amrModelUpgradeHint' : 'chat.runError.title.modelUnavailable')
                                : model.label}
                              className={`avatar-model-option${active ? ' is-active' : ''}${
                                locked ? ' is-locked' : ''
                              }`}
                              data-testid={`avatar-model-option-${model.id}`}
                              onClick={() => {
                                if (locked) {
                                  openAmrUpgrade();
                                  return;
                                }
                                onAgentModelChange(currentAgent.id, {
                                  model: model.id,
                                  serviceTier: undefined,
                                });
                                // Selection made — dismiss the popover right away.
                                setOpen(false);
                              }}
                            >
                              <span
                                className="avatar-model-option-logo"
                                aria-hidden="true"
                              >
                                {(() => {
                                  const src = modelProviderIconSrc(model.id);
                                  return src ? (
                                    <img
                                      src={src}
                                      alt=""
                                      width={16}
                                      height={16}
                                    />
                                  ) : (
                                    <AgentIcon id={currentAgent.id} size={16} />
                                  );
                                })()}
                              </span>
                              <span className="avatar-model-option-label">
                                {withoutSharedProviderPrefix(
                                  modelVersionLabel(model.id, model.label),
                                  agentSharedProviderPrefix,
                                )}
                              </span>
                              {locked ? (
                                <RemixIcon
                                  name="lock-line"
                                  size={14}
                                  className="avatar-model-option-check"
                                />
                              ) : active ? (
                                <RemixIcon
                                  name="check-line"
                                  size={14}
                                  className="avatar-model-option-check"
                                />
                              ) : null}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}
                  {activeReasoningOptions &&
                  activeReasoningOptions.length > 0 &&
                  currentReasoningId ? (
                    <label className="avatar-select-row">
                      <span className="avatar-select-label">
                        {t('avatar.reasoningLabel')}
                      </span>
                      <select
                        className="avatar-select"
                        value={currentReasoningId}
                        onChange={(event) =>
                          onAgentModelChange(currentAgent.id, {
                            reasoning: event.target.value,
                          })
                        }
                      >
                        {activeReasoningOptions.map((option) => (
                          <option key={option.id} value={option.id}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : null}
                  {currentServiceTierOptions.length > 0 ? (
                    <label className="avatar-select-row">
                      <span className="avatar-select-label">
                        {t('avatar.serviceTierLabel')}
                      </span>
                      <select
                        className="avatar-select"
                        value={currentServiceTierId}
                        onChange={(event) =>
                          onAgentModelChange(currentAgent.id, {
                            serviceTier:
                              event.target.value === 'default'
                                ? undefined
                                : event.target.value,
                          })
                        }
                      >
                        <option value="default">{t('common.default')}</option>
                        {currentServiceTierOptions.map((tier) => (
                          <option key={tier.id} value={tier.id}>
                            {tier.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : null}
                </div>
              ) : currentModelLabel ? (
                <div className="avatar-model-section">
                  <div className="avatar-select-row">
                    <span className="avatar-select-label">
                      {t('avatar.modelLabel')}
                    </span>
                    <div className="avatar-static-value">
                      {currentModelId
                        ? modelVersionLabel(currentModelId, currentModelLabel)
                        : currentModelLabel}
                    </div>
                  </div>
                </div>
              ) : currentAgent ? (
                <div className="avatar-model-section">
                  <div className="avatar-select-row">
                    <span className="avatar-select-label">
                      {t('avatar.codeAgent')}
                    </span>
                    <div className="avatar-static-value">{currentAgent.name}</div>
                  </div>
                </div>
              ) : (
                <div className="avatar-model-section">
                  <div className="avatar-select-row">
                    <div className="avatar-static-value">
                      {t('avatar.noAgentSelected')}
                    </div>
                  </div>
                </div>
              )}
            </>
          ) : null}

          {config.mode === 'api' ? (
            byokModelOptions.length > 0 ? (
              <div className="avatar-model-section">
                <div className="avatar-select-row">
                  <span className="avatar-select-label">
                    {t('avatar.modelLabel')}
                  </span>
                  <input
                    type="search"
                    className="ds-picker-search avatar-model-search"
                    value={modelQuery}
                    placeholder={t('newproj.modelSearch')}
                    aria-label={t('newproj.modelSearch')}
                    data-testid="avatar-model-search"
                    onChange={(event) => setModelQuery(event.target.value)}
                  />
                  {visibleByokModelOptions.length === 0 ? (
                    <div
                      className="avatar-model-empty"
                      data-testid="avatar-model-empty"
                    >
                      {t('homeHero.footer.noMatches')}
                    </div>
                  ) : null}
                  <div
                    className="avatar-model-list"
                    role="radiogroup"
                    aria-label={t('avatar.modelLabel')}
                    data-testid="avatar-model-list"
                  >
                    {visibleByokModelOptions.map((model) => {
                      const active = model.id === config.model;
                      return (
                        <button
                          key={model.id}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          title={model.label}
                          className={`avatar-model-option${active ? ' is-active' : ''}`}
                          data-testid={`avatar-model-option-${model.id}`}
                          onClick={() => {
                            onApiModelChange?.(model.id);
                            // Selection made — dismiss the popover right away.
                            setOpen(false);
                          }}
                        >
                          <span
                            className="avatar-model-option-logo"
                            aria-hidden="true"
                          >
                            {(() => {
                              const src = modelProviderIconSrc(model.id);
                              return src ? (
                                <img src={src} alt="" width={16} height={16} />
                              ) : (
                                <RemixIcon name="link" size={16} />
                              );
                            })()}
                          </span>
                          <span className="avatar-model-option-label">
                            {model.label}
                          </span>
                          {active ? (
                            <RemixIcon
                              name="check-line"
                              size={14}
                              className="avatar-model-option-check"
                            />
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            ) : apiModelLabel ? (
              // Never an empty shell: with no catalogue to offer (e.g. Azure
              // deployments are free-form names), keep the current model
              // visible as a readout.
              <div className="avatar-model-section">
                <div className="avatar-select-row">
                  <span className="avatar-select-label">
                    {t('avatar.modelLabel')}
                  </span>
                  <div className="avatar-static-value">{apiModelLabel}</div>
                </div>
              </div>
            ) : null
          ) : null}

          {/* The one link out to 设置 → 执行. #5517's popover has no such entry,
              but #5517 also never moved CLI switching out of this popover — we
              did (2026-07-21), so without this the place that switching moved TO
              is unreachable from here. Pinned to the bottom of the scroll port
              like the home switcher's, so a long model list cannot scroll it
              away. */}
          <button
            type="button"
            className="avatar-item avatar-item--pinned"
            data-testid="avatar-open-execution-settings"
            onClick={() => {
              setOpen(false);
              onOpenSettings('execution');
            }}
          >
            <span className="avatar-item-icon" aria-hidden>
              <RemixIcon name="settings-3-line" size={15} />
            </span>
            <span>{t('inlineSwitcher.openFullSettings')}</span>
          </button>

          {onBack ? (
            <>
              <button
                type="button"
                className="avatar-item"
                onClick={() => {
                  setOpen(false);
                  onBack();
                }}
              >
                <span className="avatar-item-icon" aria-hidden>
                  <RemixIcon name="arrow-left-line" size={15} />
                </span>
                <span>{t('avatar.backToProjects')}</span>
              </button>
            </>
          ) : null}
        </div>,
        document.body,
      ) : null}
    </div>
  );
}

import { usePendingAction } from './usePendingAction';
import { buildCursorDeeplink, DSH_PLUGIN_URL } from './mcpInstallLinks';
import { MCP_PLAN_MONTHLY_PRICES, nextMcpSubscription } from '../../../shared/external-media-mcp';
import { Collapsible } from '@base-ui/react/collapsible';
import { Button } from 'open-design-ui/button';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { buildPlacementId, currentProductId } from '../../../shared/product-identity';
import { buildCloudSubscriptionUrl, getHostedSubscriptionAccount, type HostedSubscriptionAccount } from './accountOffer';
import { resolveWorkspaceBillingNotice } from './monetization/monetizationGateBus';
import { claudeDesktopManualConnection, integrationConfig, isHostedOpenDesignIntegration, isStreamableHttpTransport, manualConnection, setupGuideUrl, setupPrompt, transcriptExamplePrompt } from '../../../shared/integration';
import { clipMoveExample, projectEditExample } from '../../../shared/clip-move-guide';
import { projectFileExample } from '../../../shared/project-file-guide';
import { reviewCommentsPrompt } from '../../../shared/review-comments';
import { findScenario, scenarioAgentPrompt } from '../../../shared/scenarios';
import { findTechniqueStudio } from '../../../shared/studio-catalog';
import { brand, designSystemAsset } from '../../../packages/design-system/index.js';
import { Tabs, TabsIndicator, TabsList, Tab } from '../components/ui/Tabs';
import { Skeleton } from '../components/ui/Skeleton';
import { StudioToastViewport } from '../components/StudioToastViewport';
import { copyTextToClipboard } from '../utils/clipboard';
import { useToast } from '../hooks/useToast';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { useCloudFeatureEnabled } from '../utils/cloudFeatures';
import { useCommunityLink } from './CommunityLink';
import { HorizontalRail } from './HorizontalRail';
import { McpClientGrid } from './McpClientGrid';
import { McpClientAvatar } from './McpClientAvatar';
import { McpDeveloperDrawer } from './McpDeveloperDrawer';
import { McpFeatureCarousels } from './McpFeatureCarousels';
import { McpHeroAmbientCanvas } from './McpHeroAmbientCanvas';
import { McpHeroShowcaseStage } from './McpHeroShowcaseStage';
import { McpHostedGameFaq, McpHostedGameSteps } from './McpHostedGameGuide';
import { McpManualConfiguration } from './McpManualConfiguration';
import { McpTemplateShowcase } from './McpTemplateShowcase';
import { McpTiltCard } from './McpTiltCard';
import { mcpCapabilities, mcpScenarios, platformExportExample, searchRecoveryExample } from './mcpCapabilities';
import { cloudMcpBenefits, cloudMcpCapabilities, cloudMcpFaq } from './mcpCloudGuide';
import { mcpClients as clients, supportsConnection, supportsLocalConnection, type McpClient } from './mcpClients';
import { readMcpGalleryPosition } from './mcpGallery';
import { mcpAdvantagePillars, mcpQuickFaq, type McpCaseTarget } from './mcpShowcaseData';
import { SiteFooter, type SiteFooterNavigation } from './SiteFooter';
import * as tracking from './pageTracking';
import { trackV2ElementClicked } from './trackingV2';
import { sanitizeSnakeEnum } from '../../../tracking/v2/contract.ts';
import { SettingsError, SettingsLoading } from './settingsPrimitives';
import { localizedSkillPrompt, motionSkills, skillShotPrompt, studioSkillDefaults } from './skillCatalog';
import { useIntegrationInfo } from './useIntegrationInfo';
import { readWorkspacePage, type WorkspacePage } from './workspacePageRouting';
import type { WorkspaceChrome } from './WorkspaceChromeContext';
import { useAccountSummary } from './AccountSettings';
import { hasEntitlementModalListeners, openEntitlementModal, useCloudWebMode } from './entitlementModalBus';
import { McpPostCopyUpsellCard } from './monetization/McpPostCopyUpsellCard';
import { isDesktopApp } from '../utils/platformHost';
import '../../../packages/design-system/studio/mcp.css';
import './McpConnectionPage.css';
import { RiArrowDownSLine, RiArrowLeftLine, RiArrowRightSLine, RiArrowRightUpLine, RiFileCopyLine, RiInformationLine, RiPlugLine } from 'open-design-ui/icons';

const cloudFaqQuestions = new Set<string>([
  'Which Agents are supported?', 'How do I switch from local OpenMotion to Cloud?', 'Does connecting start generation or spend money?',
  'Do I need an OpenMotion API key or third-party BYOK keys?', 'Can ChatGPT Cloud connect to this workspace?',
  'How do I import my own files into a cloud project?', 'Can I transcribe recordings and make multilingual platform videos?',
]);
const cloudQuickFaq = cloudMcpFaq.filter(([q]) => cloudFaqQuestions.has(q)).map(([questionKey, answerKey]) => ({ id: questionKey, questionKey, answerKey }));

export function McpConnectionPage({
  openLibrary: openLibraryRaw,
  openProviders: openProvidersRaw,
  previewsEnabled = true,
  route,
  onRouteChange,
  entry = 'direct_link',
  hasProject = false,
  projectId,
  breadcrumb,
  inSettings = false,
  footerNav,
}: {
  openLibrary: WorkspaceChrome['openLibrary'];
  openProviders: (provider?: string) => void;
  previewsEnabled?: boolean;
  route?: WorkspacePage;
  onRouteChange?: (patch: Partial<WorkspacePage>) => void;
  entry?: tracking.McpEntry;
  hasProject?: boolean;
  projectId?: string;
  breadcrumb?: ReactNode;
  inSettings?: boolean;
  footerNav?: SiteFooterNavigation;
}) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const { showToast } = toast;
  const community = useCommunityLink();
  const { info, setupHelpUrl, failed, retry, retrying } = useIntegrationInfo();
  const wasRetrying = useRef(false);
  useEffect(() => {
    if (wasRetrying.current && !retrying && failed) {
      showToast(t('Could not load settings'), 'error');
    }
    wasRetrying.current = retrying;
  }, [retrying, failed, showToast, t]);
  const brandKitEnabled = useCloudFeatureEnabled('brandKit');
  const opentvCloudEnabled = useCloudFeatureEnabled('opentvCloud');
  const modelProvidersEnabled = useCloudFeatureEnabled('modelProviders');
  const httpTransport = isStreamableHttpTransport(info?.transport) ? info.transport : null;
  const cloudWeb = useCloudWebMode();
  const hostedGame = cloudWeb && (info ? isHostedOpenDesignIntegration(info) : currentProductId() === 'opengame');
  const loadingHostedSetup = hostedGame && !info && !failed;
  const clientGridId = useId();
  const primaryClients = httpTransport || hostedGame ? clients : clients.filter(supportsLocalConnection);
  const [manualScenario, setManualScenario] = useState<{ id: string; text: string } | null>(null);
  const [postCopyCount, setPostCopyCount] = useState(0);
  const [localRoute, setLocalRoute] = useState(() => readWorkspacePage(location.search, location.hash, location.pathname));
  const setup = usePendingAction();
  const exampleCopy = usePendingAction();
  const [setupResult, setSetupResult] = useState<{ clientId: McpClient; fallbackPrompt?: string; copied?: boolean } | null>(null);

  const { client: clientId, setup: setupMode } = route ?? localRoute;
  const changeRoute = (patch: Partial<WorkspacePage>) => {
    if (onRouteChange) onRouteChange(patch);
    else setLocalRoute(previous => ({ ...previous, ...patch }));
  };
  const setClientId = (nextClient: McpClient) => changeRoute({ client: nextClient, setup: 'agent' });
  const client = clients.find(item => item.id === clientId) ?? clients[0];
  const clientKey = client.id as tracking.McpClient;
  const manualOpen = setupMode === 'manual';
  const manualPanelId = useId();
  const desktop = client.id === 'desktop';
  const agent = t(client.name);
  const feedback = setupResult?.clientId === client.id ? setupResult : null;
  const setupCopied = feedback?.copied;

  // One page view per opening, with the control that opened it and the client tab it opened on.
  useEffect(() => { tracking.reportMcpPageView(entry, clientKey, hasProject); }, []);

  useEffect(() => {
    if (!setupResult?.copied) return;
    const timer = window.setTimeout(() => {
      setSetupResult(current => current === setupResult ? { ...setupResult, copied: false } : current);
    }, 1800);
    return () => window.clearTimeout(timer);
  }, [setupResult]);

  const click = (
    area: Parameters<typeof tracking.reportMcpClick>[0],
    element: Parameters<typeof tracking.reportMcpClick>[1],
    fields: Parameters<typeof tracking.reportMcpClick>[2] = {},
  ) => tracking.reportMcpClick(area, element, { mcp_client: clientKey, ...fields });

  const openLibrary = (area: 'mcp_templates' | 'mcp_footer') => (trigger?: HTMLElement) => {
    click(area, 'open_library');
    openLibraryRaw(trigger);
  };
  const openSkill = (area: 'mcp_templates' | 'mcp_footer', skillId: string) => {
    click(area, 'open_detail', { capability: skillId });
    changeRoute({ settings: null, skills: true, skill: skillId, templates: false, template: null });
  };
  const openCaseTarget = (target: Exclude<McpCaseTarget, { kind: 'template' }>) => {
    const area = 'mcp_templates';
    if (target.kind === 'skill') {
      openSkill(area, target.skillId);
      return;
    }
    click(area, 'open_detail', { capability: target.brandKitId });
    changeRoute({ settings: 'brand-kit', brandKit: 'official', templates: false, template: null });
  };
  const openProviders = (area: 'mcp_resources' | 'mcp_footer') => () => {
    click(area, 'manage_providers');
    openProvidersRaw();
  };
  const docLink = (area: 'mcp_resources' | 'mcp_footer', doc: 'mcp_tools' | 'skills' | 'agent_adapters' | 'docs_home' | 'repository') => () =>
    click(area, 'view_documentation', { doc_id: doc });

  const page = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const { account } = useAccountSummary({ eager: !inSettings });
  const signedOut = account?.state === 'signed-out';
  const rawSpendableBalance = account?.walletBalanceUsd ?? account?.balance;
  const parsedBalance =
    rawSpendableBalance != null ? Number(String(rawSpendableBalance).replace(/[^0-9.-]/g, '')) : Number.NaN;
  const zeroBalance =
    account?.hasWalletBalance === false ||
    (Number.isFinite(parsedBalance) && parsedBalance <= 0);
  const { isTeamNonOwner } = resolveWorkspaceBillingNotice(account);
  const workspaceReadOnly = account?.activeWorkspace?.effectiveWriteAccess === 'read_only';
  const showBilling = cloudWeb && !isDesktopApp() && account?.state === 'signed-in' &&
    !account.billingUnavailable && !isTeamNonOwner && !workspaceReadOnly &&
    (zeroBalance || account.mediaEntitlement === 'not-included');
  const isYearlyPaid = account?.billingInterval === 'year' && account?.mediaEntitlement !== 'not-included';
  const baseNextPlan = nextMcpSubscription(account?.plan, account?.mediaEntitlement);
  const nextPlan = isYearlyPaid ? null : baseNextPlan;
  const yearlyUpgradePlan = isYearlyPaid ? baseNextPlan : null;
  const upgradeTargetPlan = nextPlan ?? yearlyUpgradePlan;
  const upgradeLabel =
    upgradeTargetPlan === 'max'
      ? t('Upgrade to Max')
      : upgradeTargetPlan === 'pro'
        ? t('Upgrade to Pro')
        : t('Upgrade to Plus');
  function openBilling(target: typeof baseNextPlan) {
    const entryId = crypto.randomUUID();
    click('mcp_setup', target ? 'manage_subscription' : 'recharge', { mcp_client: clientKey });
    const rawAccount = account as HostedSubscriptionAccount | null;
    const checkoutUrl = buildCloudSubscriptionUrl(
      {
        hookId: target ? 'studio_free_gate' : 'balance_gate_topup',
        entryId,
        studioId: 'none',
        modality: 'all',
      },
      rawAccount ?? getHostedSubscriptionAccount(),
      {
        requireAuth: true,
        billing: target ? 'plan' : 'recharge',
        ...(target
          ? {
              plan: target,
              interval: account?.billingInterval === 'year' ? ('year' as const) : ('month' as const),
            }
          : { rechargeAmount: 10 as const }),
        placementOverride: buildPlacementId('cloud_web', 'mcp_setup', clientKey, 'all'),
        mcpClient: clientKey,
      },
    );
    const win = window.open(checkoutUrl, '_blank');
    if (win) win.opener = null;
  }
  const monthlyPrice = nextPlan ? MCP_PLAN_MONTHLY_PRICES[nextPlan] : MCP_PLAN_MONTHLY_PRICES.plus;
  const [galleryPosition] = useState(readMcpGalleryPosition);
  const example = (route ?? localRoute).mcpExample;
  const availableCloudTools = new Set(info?.tools.map(tool => tool.name));
  const matchedExample = example && (opentvCloudEnabled || example !== 'tv')
    ? (httpTransport ? [...cloudMcpCapabilities, ...mcpScenarios, ...mcpCapabilities] : [...mcpScenarios, ...mcpCapabilities])
      .find(item => item.id === example && (!httpTransport || item.tools.every(tool => availableCloudTools.has(tool))))
    : undefined;

  useEffect(() => {
    if (galleryPosition) {
      const cover = page.current?.querySelector<HTMLElement>(`[data-mcp-gallery-card="${galleryPosition.cardId}"] .om-mcp-demo-cover`);
      if (cover) {
        cover.focus({ preventScroll: true });
        cover.scrollIntoView({ block: 'center' });
        return;
      }
    }
    const gallery = location.hash === '#gallery' && page.current?.querySelector<HTMLElement>('#mcp-templates');
    if (gallery) {
      gallery.scrollIntoView({ block: 'start' });
      return;
    }
    const card = example && document.getElementById('mcp-example-' + example);
    if (card && page.current?.contains(card)) {
      card.focus({ preventScroll: true });
      card.scrollIntoView({ block: 'center' });
    } else if (!inSettings) {
      heading.current?.focus({ preventScroll: true });
    }
  }, [example, galleryPosition, inSettings]);

  const scrollTo = (id: string) => {
    click('mcp_footer', 'scroll_to_section', { section_id: id });
    const section = page.current?.querySelector<HTMLElement>(`#${id}`);
    if (!section) return;
    const target = section.querySelector<HTMLElement>('h2, button') ?? section;
    if (target.matches('h1, h2')) target.tabIndex = -1;
    target.focus({ preventScroll: true });
    section.scrollIntoView({ block: 'start' });
  };

  const supported = supportsConnection(client, info);
  const language = locale === 'zh-CN' ? 'zh-CN' : 'en';
  const prompt = setupPrompt(info, client.host, language, t, { setupHelpUrl }).replace('MCP / CLI', agent);
  const taskSetupPrompt = setupPrompt(info, client.host, language, t, { waitForBrief: false, setupHelpUrl }).replace('MCP / CLI', agent);
  const examplePrompt = supported
    ? taskSetupPrompt
    : setupPrompt(info, 'mcp', language, t, { waitForBrief: false, setupHelpUrl }).replace('MCP / CLI', t('your Agent'));
  const manual = info
    ? desktop
      ? claudeDesktopManualConnection(info, language)
      : manualConnection(info, client.host, language, t)
    : '';
  const cursorDeeplink = client.id === 'cursor' ? buildCursorDeeplink(info) : null;
  const cloudConfig = info && httpTransport && supported && !desktop ? integrationConfig(info, client.host) : null;
  const downloadConfig = cloudConfig
    ? { href: `data:${cloudConfig.contentType},${encodeURIComponent(cloudConfig.text)}`, filename: cloudConfig.filename }
    : httpTransport && desktop
      ? null
      : { href: `/connect/config?host=${client.host}`, filename: true as const };

  type CopyReport = {
    kind: Parameters<typeof tracking.reportMcpCopyResult>[0];
    capability?: string;
    template?: string;
    includesSetup?: boolean;
  };

  async function copy(text: string, report: CopyReport, successMessage = t('Copied to clipboard')) {
    const extra = { setup: setupMode, capability: report.capability, template: report.template, includesSetup: report.includesSetup };
    try {
      if (!(await copyTextToClipboard(text))) throw new Error('Clipboard copy failed');
      showToast(successMessage, 'info', 'feedback');
      setPostCopyCount(count => count + 1);
      tracking.reportMcpCopyResult(report.kind, 'clipboard_written', clientKey, extra);
      return true;
    } catch {
      showToast(t('Could not copy. Select and copy the text manually.'), 'error', 'feedback');
      tracking.reportMcpCopyResult(report.kind, 'failed', clientKey, extra);
      return false;
    }
  }

  const capabilityPrompt = (item: { prompt: string; remixPrompt?: string }) =>
    item.remixPrompt ? `${t(item.prompt)}\n\n${t(item.remixPrompt)}` : t(item.prompt);

  const copyCapability = async (item: (typeof mcpCapabilities)[number] | (typeof cloudMcpCapabilities)[number] | (typeof mcpScenarios)[number]) => {
    let instruction: string;
    const studio = findTechniqueStudio(item.id === 'spatial-scene' ? '3d' : item.id);
    if (studio) {
      const skill = motionSkills.find(entryItem => entryItem.id === studio.techniques[0])!;
      instruction = localizedSkillPrompt(skill, studioSkillDefaults(studio.id), locale, setupGuideUrl(info), t, Boolean(httpTransport)) + '\n\n' + t(item.prompt);
    } else if (item.id === 'studio-shot') {
      const explainer = findTechniqueStudio('explainer')!;
      const starterSkill = motionSkills.find(entryItem => entryItem.id === explainer.techniques[0])!;
      instruction = [examplePrompt, t(item.prompt), skillShotPrompt(starterSkill, studioSkillDefaults(explainer.id), t)].join('\n\n');
    } else if (item.id === 'review-comments') {
      instruction = reviewCommentsPrompt({ projectId, dataDirectory: info?.dataDirectory, previewUrl: info?.previewUrl });
    } else if (item.id === 'project-file') {
      instruction = [examplePrompt, t(item.prompt), projectFileExample(projectId)].join('\n\n');
    } else if (item.id === 'clip-move' || item.id === 'project-edit') {
      instruction = [examplePrompt, t(item.prompt), item.id === 'clip-move' ? clipMoveExample : projectEditExample].join('\n\n');
    } else if (item.id === 'transcript') {
      instruction = `${examplePrompt}\n\n${transcriptExamplePrompt(info, locale)}`;
    } else if (item.id === 'scenario-black-friday') {
      instruction = `${examplePrompt}\n\n${scenarioAgentPrompt(findScenario('black-friday')!, { locale, integration: info })}`;
    } else if (item.id === 'scenario-workflows' || item.id === 'scenario-agent-writeback') {
      instruction = `${examplePrompt}\n\n${t(item.prompt)}`;
    } else if (item.id === 'anime-opening' || item.id === 'signup-credit') {
      instruction = [examplePrompt, t(item.prompt)].join('\n\n');
    } else if (item.id === 'search-recovery') {
      instruction = `${examplePrompt}\n\n${searchRecoveryExample(t)}`;
    } else if (item.id === 'platform-export') {
      instruction = platformExportExample(locale, info ?? undefined);
    } else {
      const includesSetup = item.id !== 'media';
      const prompt = capabilityPrompt(item);
      await copy(includesSetup ? `${examplePrompt}\n\n${prompt}` : prompt, { kind: 'capability_example', capability: item.id, includesSetup });
      return;
    }
    setManualScenario(null);
    try {
      if (!(await copyTextToClipboard(instruction))) throw new Error('Clipboard copy failed');
      showToast(t('Copied. Paste into your Agent.'), 'info', 'feedback');
      setPostCopyCount(count => count + 1);
      tracking.reportMcpCopyResult('capability_example', 'clipboard_written', clientKey, {
        capability: item.id,
        includesSetup: item.id !== 'platform-export' && item.id !== 'review-comments',
      });
    } catch {
      setManualScenario({ id: item.id, text: instruction });
      showToast(t('Could not copy. Select and copy the text manually.'), 'error', 'feedback');
      tracking.reportMcpCopyResult('capability_example', 'failed', clientKey, {
        capability: item.id,
        includesSetup: item.id !== 'platform-export' && item.id !== 'review-comments',
      });
    }
  };

  function handleSelectPrimaryTab(value: string) {
    const nextId = primaryClients.find(item => item.id === value)?.id;
    if (!nextId) return;
    if (client.id === nextId) return;
    setClientId(nextId);
    setSetupResult(null);
    click('mcp_client', 'client_tab', { mcp_client: nextId });
  }

  async function handlePrimarySetup() {
    if (!supported) return;
    if (desktop) {
      handleToggleManual();
      return;
    }
    if (cursorDeeplink) {
      trackV2ElementClicked(
        {
          page: 'settings',
          scene: 'mcp',
          area: 'mcp_connect',
          element: 'cursor_deeplink',
          option_value: sanitizeSnakeEnum(clientKey),
        },
        { studio: 'none', workType: 'none' },
      );
      const link = document.createElement('a');
      link.href = cursorDeeplink;
      link.style.display = 'none';
      document.body.appendChild(link);
      try {
        link.click();
      } catch {
        if (!manualOpen) handleToggleManual();
        showToast(t('Remote connection unavailable'), 'error', 'feedback');
        return;
      } finally {
        link.remove();
      }
      showToast(t('Cursor install prompt triggered. If Cursor did not open, click Manual setup to copy the JSON.'), 'info', 'feedback');
      // Custom protocols have no completion event. Suppress duplicate launch prompts.
      await new Promise(resolve => window.setTimeout(resolve, 2000));
      return;
    }
    const copyMessage = client.id === 'mcp'
      ? t('Copied. Paste into your Agent to finish setup.')
      : t('Copied. Paste into {agent} to finish setup.', { agent });
    const copied = await copy(prompt, { kind: 'connection_instruction' }, copyMessage);
    setSetupResult({ clientId: client.id, copied, fallbackPrompt: copied ? undefined : prompt });
  }

  function handleToggleManual() {
    const nextSetup = manualOpen ? 'agent' : 'manual';
    click('mcp_setup', 'setup_method', { setup_method: nextSetup });
    changeRoute({ setup: nextSetup });
  }

  const heroClientDisplay = client.id === 'mcp' ? t('MCP client') : agent;
  const primaryCtaLabel = desktop
    ? t('Configure {agent}', { agent })
    : cursorDeeplink
      ? t('Install OpenDesign in {agent}', { agent })
      : client.id === 'mcp'
        ? t('Copy Agent setup instruction')
        : t('Copy setup instructions for {agent}', { agent });
  const primaryCtaIcon = desktop ? 'arrow-down-s-line' : cursorDeeplink ? 'arrow-right-up-line' : 'file-copy-line';

  const [heroLine1Before, heroLine1After = ''] = t('In {agent}', { agent: '__AGENT__' }).split('__AGENT__');
  const [heroLine2Before, heroLine2After = ''] = t(hostedGame ? 'Connect to {brand} MCP' : 'Create editable videos with {brand}', { brand: '__BRAND__' }).split('__BRAND__');
  const [entitlementBefore, entitlementAfter] = t('Sign in with OpenDesign to view {details}.', { details: '__DETAILS__' }).split('__DETAILS__');
  const Container = inSettings ? 'section' : 'main';
  const renderSetup = (controls: ReactNode) => hostedGame ? (
    <McpHostedGameSteps key={client.id} agent={agent} tools={availableCloudTools} enabled={Boolean(httpTransport && supported)}
      onCopy={(text, capability) => copy(text, { kind: 'starter', capability, includesSetup: false }, t('Copied. Paste into your Agent.'))}>
      {failed ? <SettingsError retry={retry} loading={retrying} /> : info && !httpTransport ? (
        <p className="om-muted">{t('Remote connection unavailable')}</p>
      ) : controls}
    </McpHostedGameSteps>
  ) : controls;

  return (
    <Tabs
      value={client.id}
      onValueChange={handleSelectPrimaryTab}
      render={
        <Container
          ref={page}
          className="om-mcp-page"
          data-media-guide={hostedGame || undefined}
          data-in-settings={inSettings || undefined}
          aria-labelledby="mcp-title"
          onKeyDown={event => event.stopPropagation()}
        />
      }
    >
      {breadcrumb}

      {!inSettings && signedOut && (
        <div className="om-mcp-entitlement-strip">
          <span className="om-mcp-entitlement-dot" aria-hidden="true" />
          <span>{entitlementBefore}<strong>{t('available models and usage')}</strong>{entitlementAfter}</span>
          <Button variant="plain" className="om-mcp-entitlement-cta" onClick={() => {
            click('mcp_resources', 'sign_in');
            if (cloudWeb && !isDesktopApp() && hasEntitlementModalListeners()) {
              openEntitlementModal({ mode: 'guest', hookId: 'mcp_oauth' });
              return;
            }
            changeRoute({ settings: 'account', assets: false, skills: false, templates: false });
          }}>
            {t('Sign in')}
            <RiArrowRightSLine size={15} aria-hidden="true" />
          </Button>
        </div>
      )}

      {!inSettings && showBilling && (
        <div className="om-mcp-entitlement-strip" data-testid="mcp-setup-topup-strip">
          <span className="om-mcp-entitlement-dot" aria-hidden="true" />
          {nextPlan === 'plus' && <span>{t('Upgrade to OpenDesign Plus to unlock multimodal image, video, voice, and music generation in MCP.')}</span>}
          {(nextPlan === 'pro' || nextPlan === 'max') && (
            <span>{t('Upgrade to {plan} for higher MCP media generation allowance.', { plan: nextPlan === 'pro' ? 'Pro' : 'Max' })}</span>
          )}
          {!nextPlan && <span>{t('Ready to generate media via MCP? Top up $10 pay-as-you-go balance (Alipay / WeChat Pay / Card, no subscription lock-in).')}</span>}
          <Button
            variant="plain"
            className="om-mcp-entitlement-cta"
            onClick={() => openBilling(nextPlan)}
          >
            {nextPlan
              ? account?.billingInterval === 'year'
                ? upgradeLabel
                : `${upgradeLabel} · $${monthlyPrice}/mo`
              : t('Top up $10')}
            <RiArrowRightSLine size={15} aria-hidden="true" />
          </Button>
          {(nextPlan === 'pro' || nextPlan === 'max') && (
            <Button variant="plain" className="om-mcp-entitlement-cta" onClick={() => openBilling(null)}>
              {t('Optional pay-as-you-go top-up: $10')}
            </Button>
          )}
          {yearlyUpgradePlan && (
            <Button variant="plain" className="om-mcp-entitlement-cta" onClick={() => openBilling(yearlyUpgradePlan)}>
              {upgradeLabel}
            </Button>
          )}
        </div>
      )}

      {/* Full-bleed Hero Ambient Matrix Zone: 5-Tab Client Dock + Spacious H1 + Dual Equal-Height CTA */}
      <div className="om-mcp-ambient-wrap">
        <McpHeroAmbientCanvas clientId={clientId} />

        <div className="om-mcp-client-subbar">
          <HorizontalRail label="Agent client" viewportClassName="om-mcp-client-viewport" selection={client.id} plainArrows>
            <TabsList className="om-mcp-client-dock" aria-label={t('Agent client')}>
              {primaryClients.map(item => (
                <Tab value={item.id} key={item.id} className="om-mcp-client-tab">
                  <span className="om-mcp-client-ico"><McpClientAvatar client={item} inDock /></span>
                  <span>{t(item.name)}</span>
                </Tab>
              ))}
              <TabsIndicator className="om-mcp-tab-indicator" aria-hidden="true" />
            </TabsList>
          </HorizontalRail>
        </div>

        <div className="om-mcp-content om-mcp-hero-inner">
          <section className="om-mcp-hero-top" aria-label={t('Agent setup')}>
            <h1 id="mcp-title" ref={heading} tabIndex={-1} className="om-mcp-hero-h1">
              <span className="om-mcp-h1-line">
                {heroLine1Before.trim() ? <span>{heroLine1Before.trim()}</span> : null}
                <span className="om-mcp-h1-name">
                  <span className="om-mcp-h1-logo" aria-hidden="true"><McpClientAvatar client={client} /></span>
                  <span className="om-mcp-h1-agent">{heroClientDisplay}</span>
                </span>
                {heroLine1After.trim() ? <span>{heroLine1After.trim()}</span> : null}
              </span>
              <span className="om-mcp-h1-line">
                {heroLine2Before.trim() ? <span>{heroLine2Before.trim()}</span> : null}
                <span className="om-mcp-h1-name">
                  <span className="om-mcp-h1-logo om-mcp-h1-od" aria-hidden="true">
                    <img src={designSystemAsset(brand.loadingMark)} alt="" />
                  </span>
                  <span>OpenDesign</span>
                </span>
                {heroLine2After.trim() ? <span>{heroLine2After.trim()}</span> : null}
              </span>
            </h1>
            {hostedGame && <p className="om-muted om-mcp-media-lead">{t('Build design projects and playable games, share live links, and generate images, videos, and audio in your workspace.')}</p>}
            {renderSetup(<>
            {loadingHostedSetup && <div className="om-mcp-media-endpoint-loading" role="status" aria-label={t('Loading settings…')}><Skeleton className="size-full" /></div>}
            {httpTransport && (
              <div className="om-settings-tags om-mcp-hero-endpoint" data-mcp-endpoint>
                <span className="om-badge" data-active="true">Streamable HTTP · {httpTransport.url}</span>
                <span className="om-badge">
                  {httpTransport.auth.mode === 'dev'
                    ? t('Local Dev Mode')
                    : [httpTransport.auth.oauth2 && 'OAuth 2.1', httpTransport.auth.pat && 'PAT'].filter(Boolean).join(' · ')}
                </span>
              </div>
            )}

            {!supported && !loadingHostedSetup ? (
              <div className="om-card om-mcp-unavailable om-mcp-unavailable-hero">
                <RiInformationLine size={28} />
                <h2>{t(httpTransport ? 'HTTPS required for ChatGPT Cloud' : 'Remote connection unavailable')}</h2>
                <p>{t(httpTransport
                  ? 'ChatGPT Cloud requires a public HTTPS Streamable HTTP /mcp endpoint with OAuth 2.1 enabled. Use Codex, Claude Code, Cursor or DeepSeek Harness with this local HTTP endpoint, or deploy OpenMotion behind HTTPS.'
                  : 'ChatGPT cloud cannot connect to this local workspace. Choose a local Agent above.')}</p>
                <pre className="om-code-block">{manual}</pre>
                <Button size="sm"
                  variant="ghost"
                  className="om-button h-auto"
                  onClick={() => {
                    click('mcp_setup', 'use_local_agent');
                    setClientId('codex');
                  }}
                >
                  {t(httpTransport ? 'Use Codex instead' : 'Use a local Agent')}
                </Button>
              </div>
            ) : (
              <>
                {hostedGame && !desktop && !manualOpen && <p className="om-muted">{t('Send this instruction to your Agent to register the Streamable HTTP /mcp server and verify your workspace.')}</p>}
                <div className="om-mcp-hero-cta-row">
                  <Button
                    variant="plain"
                    className="om-mcp-btn-primary"
                    aria-label={primaryCtaLabel}
                    aria-expanded={desktop ? manualOpen : undefined}
                    aria-controls={desktop ? manualPanelId : undefined}
                    loading={loadingHostedSetup || setup.pending === client.id}
                    disabled={setup.pending !== null || (hostedGame && !httpTransport)}
                    data-copied={setupCopied || undefined}
                    onClick={() => void setup.run(client.id, handlePrimarySetup)}
                  >
                    <span>{setupCopied ? t('Copied to clipboard') : primaryCtaLabel}</span>
                    {!setupCopied && !loadingHostedSetup && !setup.pending && <RemixIcon name={primaryCtaIcon} size={16} />}
                  </Button>
                  {!desktop && (
                    <Button
                      variant="plain"
                      className="om-mcp-btn-secondary"
                      loading={loadingHostedSetup}
                      aria-expanded={manualOpen}
                      aria-controls={manualPanelId}
                      onClick={handleToggleManual}
                    >
                      {t('Manual setup')}
                    </Button>
                  )}
                </div>

                {httpTransport && !hostedGame && client.host !== 'chatgpt' && !desktop && (
                  <p className="om-mcp-hero-note" data-mcp-local-migration-hint>
                    <RiInformationLine size={14} aria-hidden="true" />
                    <span>{t('Upgrading from local OpenMotion? Paste the instruction above—your Agent will remove the legacy local MCP/plugin and switch to Cloud (local project files stay intact).')}</span>
                  </p>
                )}

                <McpPostCopyUpsellCard triggerCount={postCopyCount} account={account} clientKey={clientKey} />

                {feedback?.fallbackPrompt && (
                  <div className="om-mcp-manual-pop">
                    <textarea
                      className="om-field w-full"
                      aria-label={t('Connection instruction')}
                      rows={5}
                      readOnly
                      value={feedback.fallbackPrompt}
                      onFocus={event => event.currentTarget.select()}
                    />
                  </div>
                )}

                <Collapsible.Root open={manualOpen}>
                  <Collapsible.Panel id={manualPanelId} className="om-mcp-manual-reveal" inert={!manualOpen}>
                    {manualOpen && <div className="om-mcp-manual-pop">
                      {failed ? (
                        <SettingsError retry={retry} loading={retrying} />
                      ) : !info ? (
                        <SettingsLoading />
                      ) : (
                        <McpManualConfiguration
                          key={client.id}
                          host={client.host}
                          streamableHttp={Boolean(httpTransport)}
                          desktop={desktop}
                          oauth2={Boolean(httpTransport?.auth.oauth2)}
                          value={manual}
                          onCopy={value => copy(value, { kind: 'manual_config' })}
                        >
                          {downloadConfig && (
                            <a
                              className="om-mcp-manual-link"
                              href={downloadConfig.href}
                              download={downloadConfig.filename}
                              onClick={() => click('mcp_setup', 'download_config', { setup_method: 'manual' })}
                            >
                              {t('Download configuration')}
                            </a>
                          )}
                          {!httpTransport && (
                            <a
                              className="om-mcp-manual-link"
                              href={setupGuideUrl(info)}
                              target="_blank"
                              rel="noreferrer"
                              onClick={() => click('mcp_setup', 'connection_guide', { setup_method: 'manual' })}
                            >
                              <span>{t('Connection guide')}</span>
                              <RiArrowRightUpLine size={14} />
                            </a>
                          )}
                          {httpTransport?.auth.pat && (
                            <Button
                              variant="plain"
                              className="om-mcp-manual-link"
                              onClick={() => {
                                trackV2ElementClicked(
                                  {
                                    page: 'settings',
                                    scene: 'mcp',
                                    area: 'mcp_connect',
                                    element: 'manage_api_tokens',
                                    nav_target: 'account',
                                  },
                                  { studio: 'none', workType: 'none' },
                                );
                                changeRoute({ settings: 'account', assets: false, skills: false, templates: false });
                              }}
                            >
                              {t('Manage API tokens (PAT)')}
                            </Button>
                          )}
                        </McpManualConfiguration>
                      )}

                      {httpTransport && !hostedGame && client.host !== 'chatgpt' && (
                        <div className="om-mcp-manual-note" data-mcp-manual-migration-note>
                          <span>{t('Switching from local OpenMotion? Remove any legacy local stdio MCP entry or local Codex plugin first (for example, codex mcp remove openmotion) before applying the setup above. Local project files stay intact.')}</span>
                        </div>
                      )}

                      {!hostedGame && !httpTransport && client.host === 'deepseek' && (
                        <div className="om-mcp-manual-note">
                          <span>{t('Optional: embed the Studio editor right inside DeepSeek Harness with the standalone host plugin (remove the plain MCP entry above first).')}</span>
                          <a href={DSH_PLUGIN_URL} target="_blank" rel="noreferrer">
                            <span>{t('DSH workspace plugin')}</span>
                            <RiArrowRightUpLine size={14} />
                          </a>
                        </div>
                      )}

                      {!hostedGame && !httpTransport && client.id === 'desktop' && (
                        <div className="om-mcp-manual-note">
                          <span>{t('Note: Claude Desktop has no local terminal access — keep your local OpenDesign service running before merging this JSON.')}</span>
                        </div>
                      )}
                    </div>}
                  </Collapsible.Panel>
                </Collapsible.Root>
              </>
            )}
            </>)}
          </section>
        </div>
      </div>

      {!inSettings && (
        <section className="om-mcp-products om-mcp-content" aria-labelledby={clientGridId}>
          <h2 id={clientGridId}>{t('MCP supported products')}</h2>
          <McpClientGrid
            supportedClients={primaryClients.filter(item => item.id !== client.id)}
            isHttpTransport={Boolean(httpTransport || hostedGame)}
            onSelect={id => {
              handleSelectPrimaryTab(id);
              heading.current?.focus({ preventScroll: true });
              page.current?.scrollTo({ top: 0 });
            }}
          />
        </section>
      )}

      {/* Main Content Container */}
      {hostedGame && <McpHostedGameFaq tools={availableCloudTools} onOpen={index => click('mcp_faq', 'faq_open', { faq_index: index })} />}
      {!hostedGame && <div className="om-mcp-content">
        {matchedExample && (
          <section
            id={`mcp-example-${matchedExample.id}`}
            tabIndex={-1}
            className="om-card om-card-stack"
            data-mcp-featured-example={matchedExample.id}
            aria-label={t(matchedExample.title)}
          >
            <div className="om-settings-row">
              <div className="om-control-row">
                <span className="om-badge" data-active="true">
                  {agent} · {cloudWeb || isDesktopApp() ? 'OpenDesign MCP' : 'OpenMotion MCP'}
                </span>
                {'tag' in matchedExample && typeof matchedExample.tag === 'string' && matchedExample.tag ? <span className="om-badge">{t(matchedExample.tag)}</span> : null}
              </div>
              <Button
                variant="plain"
                className="om-nav-item"
                onClick={() => changeRoute({ explore: true, settings: null, mcpExample: null })}
              >
                <RiArrowLeftLine size={15} aria-hidden="true" />
                {t('Back to Explore')}
              </Button>
            </div>
            <h2 className="om-subtitle">{t(matchedExample.title)}</h2>
            <p className="om-muted">{t(matchedExample.description)}</p>
            <pre className="om-code-block">{capabilityPrompt(matchedExample)}</pre>
            <div className="om-control-row">
              <Button size="sm"
                variant="ghost"
                className="om-button h-auto"
                data-primary
                icon={<RiFileCopyLine size={15} aria-hidden="true" />}
                loading={exampleCopy.pending === matchedExample.id}
                disabled={exampleCopy.pending !== null}
                onClick={() => void exampleCopy.run(matchedExample.id, () => copyCapability(matchedExample))}
              >
                {t('Copy prompt')}
              </Button>
              <Button size="sm"
                variant="ghost"
                className="om-button h-auto"
                onClick={() => heading.current?.scrollIntoView({ block: 'start', behavior: 'smooth' })}
              >
                <RiPlugLine size={15} aria-hidden="true" />
                {t('Configure {agent}', { agent })}
              </Button>
            </div>
          </section>
        )}

        {/* Hero Lower: Left 4-Step Rail + Right Visual Stage + Full-Width Prompt Bar */}
        <McpHeroShowcaseStage
          enabled={previewsEnabled}
          onCopyPrompt={text => copy(text, { kind: 'starter', capability: 'hero-stage', includesSetup: false })}
        />

        {/* 3 Higgsfield-Style Centered Cinematic Feature Carousels */}
        <McpFeatureCarousels
          enabled={previewsEnabled}
          brandKitEnabled={brandKitEnabled}
          onCopy={(slideId, text) => copy(text, { kind: 'capability_example', capability: slideId, includesSetup: false })}
        />

        {/* 12-Card Scenario Template Gallery */}
        <McpTemplateShowcase
          enabled={previewsEnabled}
          brandKitEnabled={brandKitEnabled}
          initialCategory={galleryPosition?.category ?? 'all'}
          openLibrary={openLibrary('mcp_templates')}
          onOpenTarget={openCaseTarget}
          onCategory={value => click('mcp_templates', 'category_select', { option: value })}
          onPreview={id => click('mcp_templates', 'open_detail', { capability: id })}
          onCopy={(id, instruction) => copy(instruction, { kind: 'capability_example', capability: id, includesSetup: false })}
        />

        {/* 3 Advantage Pillar Cards */}
        <section className="om-mcp-section" id="why" aria-labelledby="mcp-why-heading">
          <div className="om-mcp-sec-head">
            <h2 id="mcp-why-heading">{t('Why choose OpenDesign MCP')}</h2>
          </div>
          <div className="om-mcp-pillars">
            {mcpAdvantagePillars.map(pillar => (
              <McpTiltCard key={pillar.num}>
                <article className="om-mcp-pillar">
                  <div className="om-mcp-pillar-num">{pillar.num}</div>
                  <h3>{t(httpTransport && pillar.num === '03' ? cloudMcpBenefits[2].title : pillar.titleKey)}</h3>
                  <p>{t(httpTransport && pillar.num === '03' ? cloudMcpBenefits[2].description : pillar.bodyKey)}</p>
                </article>
              </McpTiltCard>
            ))}
          </div>
        </section>

        {/* Standalone 6-Item High-Frequency FAQ Accordion */}
        <section className="om-mcp-section" id="mcp-faq" aria-labelledby="mcp-faq-heading">
          <div className="om-mcp-faq-layout">
            <div className="om-mcp-faq-intro">
              <h2 id="mcp-faq-heading">{t('Frequently asked questions')}</h2>
              <p>{t(httpTransport
                ? 'Connect, create, save and reuse—all in one guide.'
                : 'Quick answers on setup, billing boundaries, local privacy and editable multi-track projects.')}</p>
              <div className="om-mcp-contact">
                <a className="om-text-link" href={community.href} target="_blank" rel="noopener noreferrer" onClick={() => click('mcp_faq', 'community')}>
                  {community.label}
                  <RiArrowRightUpLine size={14} />
                </a>
                <a className="om-text-link" data-quiet href={`https://github.com/nexu-io/openmotion/issues/new/choose`} target="_blank" rel="noreferrer" onClick={() => click('mcp_faq', 'report_issue')}>
                  {t('Report an issue')}
                  <RiArrowRightUpLine size={14} />
                </a>
              </div>
            </div>

            <div className="om-mcp-faq-acc-list">
              {(httpTransport ? cloudQuickFaq : mcpQuickFaq).map((item, idx) => (
                <details
                  key={item.id}
                  className="om-mcp-faq-acc"
                  onToggle={event => {
                    if (event.currentTarget.open) click('mcp_faq', 'faq_open', { faq_index: idx + 1 });
                  }}
                >
                  <summary>
                    <span>{t(item.questionKey)}</span>
                    <RiArrowDownSLine size={18} />
                  </summary>
                  <p className="om-mcp-faq-ans">{t(item.answerKey)}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        {/* Collapsed Developer Technical Reference Drawer (zero info loss) */}
        <McpDeveloperDrawer
          info={info}
          failed={failed}
          retry={retry}
          retrying={retrying}
          supported={supported}
          deepLinkExample={example}
          manualScenario={manualScenario}
          copying={exampleCopy.pending}
          onCopyCapability={item => exampleCopy.run(item.id, () => copyCapability(item))}
          onOpenProviders={openProviders('mcp_resources')}
          onDocLink={doc => docLink('mcp_resources', doc)()}
          onToggleTools={expanded => click('mcp_capabilities', 'tool_list_open', { expanded })}
          onFaqOpen={faqIndex => click('mcp_faq', 'faq_open', { faq_index: faqIndex })}
        />
      </div>}

      {!inSettings && !hostedGame && (
        <SiteFooter
          active={false}
          onNavigate={footerNav?.onNavigate}
          onChooseStudio={footerNav?.onChooseStudio}
          onModelHub={footerNav?.onModelHub}
          onOpenAgent={footerNav?.onOpenAgent}
          onBrandKit={footerNav?.onBrandKit}
          onMcp={() => scrollTo('mcp-title')}
          onStartScenario={footerNav?.onStartScenario}
          onOpenScenarioHub={footerNav?.onOpenScenarioHub}
          onOpenLibrary={openLibrary('mcp_footer')}
          onOpenProviders={modelProvidersEnabled ? openProviders('mcp_footer') : undefined}
          onTrack={(element, target) => {
            if (element === 'template_library' || element === 'open_providers' || element === 'open_mcp') return;
            const sectionId = target?.studio ?? target?.scene ?? target?.navTarget;
            click('mcp_footer', element, sectionId ? { section_id: sectionId } : {});
          }}
        />
      )}

      <StudioToastViewport {...toast} />
    </Tabs>
  );
}

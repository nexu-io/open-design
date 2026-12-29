import { mcpConfigPreview } from '../../utils/mcpConfigPreview';
import { OPENTV_GITHUB_REPOSITORY } from '../../utils/githubRepository';
import { BRAND } from '@shared/brand';
import { TelemetrySettings } from './TelemetrySettings';
import { UpdateStatusLine } from '../updates/UpdateStatusLine';
import { StoragePanel } from './StoragePanel';
import { BUILD_VERSION } from '@shared/app-version';
import { API_ENV } from '@shared/api-environment';
import { apiEnvironment, appUpdates, diagnostics, getHost } from '../../host';
import { desktopAppVersion } from './desktopVersion';
import { CommunityChat } from '../common/CommunityChat';
import { ConfirmBillingWorkspace } from '../common/ConfirmBillingWorkspace';
import { TvUserAvatar } from '../chrome/TvUserAvatar';
import { WorkspaceBillingActions } from '../common/WorkspaceBillingActions';
import { useScopedTimeout } from '../common/useScopedTimeout';
import { useEffect, useMemo, useState } from 'react';
import RiArrowRightUpLine from 'open-design-ui/icons/arrow-right-up-line';
import RiCheckLine from 'open-design-ui/icons/check-line';
import RiDownload2Line from 'open-design-ui/icons/download-2-line';
import RiFileCopyLine from 'open-design-ui/icons/file-copy-line';
import RiFileVideoLine from 'open-design-ui/icons/file-video-line';
import RiLoginBoxLine from 'open-design-ui/icons/login-box-line';
import RiLogoutBoxRLine from 'open-design-ui/icons/logout-box-r-line';
import RiRefreshLine from 'open-design-ui/icons/refresh-line';
import { Alert } from 'open-design-ui/alert';
import { Badge } from 'open-design-ui/badge';
import { Button, buttonClasses, buttonSizes } from 'open-design-ui/button';
import { DarkMode } from 'open-design-ui/dark-mode';
import { Tabs, TabsList, TabsTrigger } from 'open-design-ui/tabs';
import { isModelAvailable } from '@shared/model-capabilities';
import type { AspectRatio, ModelModality } from '@shared/types';
import { api } from '../../api/client';
import { defaultModelChoices, modelKey, pinnedKey } from '../../platform/models';
import { showAccountAction, showPricing, planLabel, useAppStore, type ThemeMode } from '../../store/useAppStore';
import { useI18n } from '../../store/useI18n';
import {
  trackUiClick,
} from '../../tracking/tracert';
import { getClientDiagnosticsSnapshot } from '../../diagnostics/clientDiagnostics';
import { normalizeTrackingAgentId } from '@shared/tracking-config';
import type { CanvasInputMode, CanvasScrollbarMode } from '../../utils/canvasInput';
import {
  formatPlanTierLabel,
  pendingPlanLabel,
  formatUsd,
  formatWorkspaceOptionLabel,
  formatWorkspaceScope,
} from '../../utils/accountBilling';
import { AttributedOutboundLink } from '../common/AttributedOutboundLink';
import { AgentModelPicker } from '../agent/AgentModelPicker';
import { McpClientAvatar, ModelAvatar, ProviderAvatar } from '../common/BrandIcons';
import { HostedBillingSummary } from '../common/HostedBillingSummary';
import { LanguageSelect } from '../common/LanguageSelect';
import { SelectDropdown } from '../common/SelectDropdown';
import { UsageView } from '../home/UsageView';
import { LocalIntegrationCleanup } from './LocalIntegrationCleanup';
import { LocalAgentsSection } from './LocalAgentsSection';
import { LocalH3Card } from './LocalH3Card';
import { ModelProvidersSection } from './ModelProvidersSection';
import { OpenSkydiveSettingsSection } from './OpenSkydiveSettingsSection';
import { LazyStyle } from '../common/LazyStyle';
import settingsCss from '@/components/settings/settingsStyles';
import { SettingsNavRail } from './SettingsNavRail';
import { sendUpdateReadyAction, updateReadyText, useUpdateReady } from '../updates/updateReady';

export function SettingsCenter() {
  const locale = useAppStore((s) => s.locale);
  const t = useI18n();
  const isZh = locale === 'zh-CN';
  const theme = useAppStore((s) => s.theme);
  const section = useAppStore(s => s.settingsSection === 'openskydive' && s.runtimeConfig.killSwitches?.openSkydive === false ? 'account' : s.settingsSection);
  const setSettingsSection = useAppStore((s) => s.setSettingsSection);
  const closeSettings = useAppStore((s) => s.closeSettings);

  const setTheme = useAppStore((s) => s.setTheme);
  const health = useAppStore((s) => s.health);
  const accountStatus = useAppStore((s) => s.accountStatus);
  const loginPolling = useAppStore((s) => s.loginPolling);
  const loginIncomplete = useAppStore((s) => s.loginIncomplete);
  const plan = formatPlanTierLabel(useAppStore(planLabel), isZh);
  const accountAction = useAppStore(showAccountAction);
  const pricing = useAppStore(showPricing);
  const summary = useAppStore((s) => s.billing);
  const standalone = useAppStore((s) => s.standalone);
  const defaults = useAppStore((s) => s.modelDefaults);
  const models = useAppStore((s) => s.models);
  const providers = useAppStore((s) => s.providers);
  const accountLocked = accountStatus?.credentialError === 'KEYCHAIN_UNAVAILABLE';
  const keychainLocked = accountLocked || providers.some(p => p.credentialError === 'KEYCHAIN_UNAVAILABLE');
  const refreshProviders = useAppStore(s => s.refreshProviders);
  const mcpConfig = useAppStore((s) => s.mcpConfig);
  const userSettings = useAppStore((s) => s.userSettings);

  const defaultAspectRatio = useAppStore((s) => s.defaultAspectRatio);
  const defaultResolution = useAppStore((s) => s.defaultResolution);
  const canvasInputMode = useAppStore((s) => s.canvasInputMode);
  const canvasScrollbarMode = useAppStore((s) => s.canvasScrollbarMode);

  const setCanvasInputMode = useAppStore((s) => s.setCanvasInputMode);
  const setCanvasScrollbarMode = useAppStore((s) => s.setCanvasScrollbarMode);
  const refreshAccount = useAppStore((s) => s.refreshAccount);
  const selectOpenDesignWorkspace = useAppStore((s) => s.selectOpenDesignWorkspace);
  const loginOpenDesign = useAppStore((s) => s.loginOpenDesign);
  const logoutOpenDesign = useAppStore((s) => s.logoutOpenDesign);
  const updateUserSettings = useAppStore((s) => s.updateUserSettings);
  const setDefaultModel = useAppStore((s) => s.setDefaultModel);
  const setDefaultAgent = useAppStore((s) => s.setDefaultAgent);
  const openModal = useAppStore((s) => s.openModal);
  const pushToast = useAppStore((s) => s.pushToast);

  const [accountBusy, setAccountBusy] = useState(false);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [exportingDiagnostics, setExportingDiagnostics] = useState(false);
  const host = getHost();
  const [appVersion, setAppVersion] = useState<string>();
  useEffect(() => {
    let active = true;
    void desktopAppVersion(host).then(version => {
      if (active) setAppVersion(version);
    });
    return () => { active = false; };
  }, [host]);
  const version = host.surface === 'desktop' ? appVersion ?? health?.version : BUILD_VERSION;
  const canCheckUpdates = host.surface === 'desktop' && host.available(appUpdates);
  useEffect(() => {
    if (canCheckUpdates) return host.subscribe(appUpdates, 'checking', value => setCheckingUpdates(value === true));
  }, [canCheckUpdates, host]);

  const updateReady = useUpdateReady();
  const readyText = updateReadyText(locale);
  const [restartingUpdate, setRestartingUpdate] = useState(false);
  const restartUpdate = async (version: string) => {
    if (restartingUpdate) return;
    setRestartingUpdate(true);
    try {
      await sendUpdateReadyAction('restart', version, 'settings');
    } finally {
      // The main process may refuse while jobs run. Allow a later retry.
      schedule(() => setRestartingUpdate(false), 1500);
    }
  };

  const checkForUpdates = async () => {
    setCheckingUpdates(true);
    const result = await host.invoke(appUpdates, 'checkForUpdates').catch(() => ({ ok: false }));
    setCheckingUpdates(false);
    if (!result.ok) {
      pushToast(isZh ? '无法启动更新检查，请重试。' : 'Could not start the update check. Try again.', 'error');
    }
  };

  const schedule = useScopedTimeout();
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [activeMcpClient, setActiveMcpClient] = useState<string>('claude');
  const copyText = async (text: string, id: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      pushToast(t.plugins.copyFailed, 'error');
      return;
    }
    setCopiedId(id);
    pushToast(isZh ? '已复制到剪贴板' : 'Copied to clipboard', 'success');
    schedule(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
  };

  const downloadDiagnostics = async () => {
    if (exportingDiagnostics) return;
    setExportingDiagnostics(true);
    try {
      const snapshot = getClientDiagnosticsSnapshot({ locale, theme });
      if (host.surface === 'desktop' && host.available(diagnostics)) {
        const result = await host.invoke(diagnostics, 'export', { client: snapshot });
        if (!result.ok) throw new Error('Export failed');
        return;
      }
      const { blob, filename } = await api.exportDiagnosticsZip(snapshot);
      const url = URL.createObjectURL(blob);
      try {
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
      } finally {
        URL.revokeObjectURL(url);
      }
      pushToast(isZh ? `已导出诊断压缩包：${filename}` : `Exported diagnostic archive: ${filename}`, 'success');
    } catch {
      pushToast(isZh ? '导出诊断日志失败，请重试。' : 'Failed to export diagnostic archive. Please try again.', 'error');
    } finally {
      setExportingDiagnostics(false);
    }
  };

  const modelsByModality = useMemo(
    () => defaultModelChoices(models, standalone ? providers : undefined),
    [models, providers, standalone],
  );

  const handleAccountLogin = async () => {
    setAccountBusy(true);
    try {
      await loginOpenDesign({ hookId: 'settings_account_signin' });
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Login failed', 'error');
    } finally {
      setAccountBusy(false);
    }
  };

  const renderMainContent = () => {
    if (section === 'providers') {
      return <ModelProvidersSection />;
    }
    if (section === 'local-h3') {
      return (
        <div className="otv-sc-page">
          <div className="otv-sc-page-inner">
            <div className="otv-sc-page-header otv-sc-page-header--with-icon">
              <ProviderAvatar providerId="minimax" size="lg" />
              <div>
                <h1 className="otv-sc-page-title">
                  {isZh ? '本地视频 · MiniMax H3' : 'Local Video · MiniMax H3'}
                </h1>
                <p className="otv-sc-page-desc">
                  {isZh
                    ? '零 API 费用在本机 GPU / Apple Silicon 上运行 MiniMax H3（FreeVideo / ComfyUI / SGLang / h3.c），支持硬件自动体检与一键脚本启动。'
                    : 'Run MiniMax H3 locally at $0/s on NVIDIA GPU or Apple Silicon via FreeVideo, ComfyUI, SGLang, or h3.c with automatic hardware checks and one-click scripts.'}
                </p>
              </div>
            </div>
            <LocalH3Card />
          </div>
        </div>
      );
    }
    if (section === 'openskydive') {
      return <OpenSkydiveSettingsSection />;
    }
    if (section === 'local') {
      return <LocalAgentsSection />;
    }

    if (section === 'account') {
      const accountAvatarSeed =
        accountStatus?.displayName ||
        accountStatus?.email ||
        accountStatus?.userId ||
        'opendesign-user';
      const accountAvatarUrl =
        (accountStatus as { avatarUrl?: string | null } | null)?.avatarUrl ?? null;
      const scope = formatWorkspaceScope(accountStatus, isZh);
      const billing = accountStatus?.billing;
      const workspaces = accountStatus?.workspaces ?? [];
      const activeWorkspaceId =
        accountStatus?.workspaceId ??
        accountStatus?.activeWorkspace?.workspaceId ??
        workspaces[0]?.workspaceId ??
        '';

      return (
        <div className="otv-sc-page">
          <div className="otv-sc-page-inner">
            <div className="otv-sc-page-header">
              <h1 className="otv-sc-page-title">{isZh ? '账号' : 'Account'}</h1>
              <p className="otv-sc-page-desc">
                {isZh
                  ? '登录 OpenDesign 账号后，可一键使用所有内置 Agent 与多模态模型，并同步个人或团队工作区余额；不登录也可完全使用本地 BYOK 供应商。'
                  : 'Sign in with OpenDesign to unlock cloud Agents, multimodal models, and personal or team workspace balances, or stay local with your own API keys.'}
              </p>
            </div>

            <div className="otv-sc-card">
              <div className="otv-sc-row">
                <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--od-space-12)', minWidth: 0, flex: '1 1 auto' }}>
                  {accountStatus?.signedIn ? (
                    <TvUserAvatar
                      size={40}
                      tone="self"
                      seed={accountAvatarSeed}
                      src={accountAvatarUrl}
                      alt={accountStatus.displayName || accountStatus.email || BRAND.displayName}
                    />
                  ) : (
                    <ProviderAvatar providerId="opendesign" size="lg" />
                  )}
                  <div className="otv-sc-row-info">
                    <div className="otv-sc-detail-title-row">
                      <span className="otv-sc-row-label">
                        {accountStatus?.signedIn
                          ? accountStatus.displayName || accountStatus.email || 'OpenDesign User'
                          : loginPolling
                            ? (isZh ? '正在同步登录状态…' : 'Checking sign-in status…')
                            : accountStatus?.reauthRequired
                              ? (isZh ? '授权已失效，请重新登录' : 'Authorization expired. Sign in again.')
                              : (isZh ? '未登录 OpenDesign' : 'Not signed in')}
                      </span>
                      <span
                        className={
                          accountStatus?.signedIn
                            ? 'otv-sc-pill otv-sc-pill--success'
                            : 'otv-sc-pill'
                        }
                      >
                        {accountStatus?.signedIn
                          ? isZh
                            ? '已连接'
                            : 'Connected'
                          : isZh
                            ? '本地 BYOK 模式'
                            : 'Local BYOK'}
                      </span>
                      {plan && <span className="otv-sc-pill">{plan}</span>}
                    </div>
                    <div className="otv-sc-row-desc">
                      {accountStatus?.signedIn
                        ? [
                            accountStatus.email,
                            accountStatus.connectorVersion
                              ? `vela CLI ${accountStatus.connectorVersion}`
                              : undefined,
                          ]
                            .filter(Boolean)
                            .join(' · ')
                        : loginIncomplete
                          ? (isZh ? '登录未完成，请重试。' : 'Sign-in incomplete. Please try again.')
                          : isZh
                            ? '使用 OpenDesign 浏览器授权（无需手动复制 API Key）'
                            : 'Authorize in your browser via OpenDesign OAuth without managing API keys.'}
                    </div>
                  </div>
                </div>

                <div className="otv-sc-row-actions">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    loading={accountBusy}
                    data-testid="account-refresh-btn"
                    icon={accountBusy ? undefined : <RiRefreshLine size={13} aria-hidden="true" />}
                    onClick={async () => {
                      setAccountBusy(true);
                      const updated = await refreshAccount(true);
                      setAccountBusy(false);
                      if (updated?.signedIn && (updated.billing || !updated.billingSyncWarning)) {
                        const nextScope = formatWorkspaceScope(updated, isZh);
                        const balText = updated.billing
                          ? ` · ${formatUsd(updated.billing.balanceUsd)}`
                          : '';
                        pushToast(
                          isZh
                            ? `已同步：${nextScope.displayName}${balText}`
                            : `Synced: ${nextScope.displayName}${balText}`,
                          'success',
                        );
                      }
                    }}
                  >
                    <span>{isZh ? '刷新' : 'Refresh'}</span>
                  </Button>
                  {accountStatus?.signedIn || accountLocked ? (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={!accountAction || accountBusy}
                      title={accountAction ? undefined : t.app.hostSignOutUnavailable}
                      icon={<RiLogoutBoxRLine size={13} aria-hidden="true" />}
                      onClick={() => void logoutOpenDesign()}
                    >
                      <span>{isZh ? '退出登录' : 'Sign out'}</span>
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      disabled={!accountAction}
                      title={accountAction ? undefined : t.app.hostSignInUnavailable}
                      loading={accountBusy}
                      data-testid="opendesign-login"
                      icon={accountBusy ? undefined : <RiLoginBoxLine size={13} aria-hidden="true" />}
                      onClick={() => void handleAccountLogin()}
                    >
                      <span>{isZh ? '登录 OpenDesign' : 'Sign in'}</span>
                    </Button>
                  )}
                </div>
              </div>

              {standalone && accountStatus?.signedIn && (
                <div className="otv-sc-row" data-testid="account-workspace-row">
                  <div className="otv-sc-row-info">
                    <div className="otv-sc-detail-title-row">
                      <span className="otv-sc-row-label">
                        {isZh ? '计费工作区' : 'Billing workspace'}
                      </span>
                      <span
                        className={scope.isTeam ? 'otv-sc-pill otv-sc-pill--accent' : 'otv-sc-pill'}
                        data-testid="account-workspace-badge"
                      >
                        {scope.isTeam
                          ? isZh
                            ? `团队 · ${scope.displayName}`
                            : `Team · ${scope.displayName}`
                          : scope.kindLabel}
                      </span>
                    </div>
                    <div className="otv-sc-row-desc">
                      {accountStatus.workspaceConfirmationRequired ? <ConfirmBillingWorkspace disabled={accountBusy} /> : scope.isTeam
                        ? isZh
                          ? `当前所有 OpenDesign 生成与模型权限均归属团队工作区「${scope.displayName}」，独立于个人空间余额。`
                          : `OpenDesign generations and model access are billed to team workspace “${scope.displayName}”, separate from personal balance.`
                        : workspaces.some((w) => w.workspaceType === 'team')
                          ? isZh
                            ? '当前使用个人空间余额；若已在 OpenDesign 网页端切换到团队工作区，可在此直接选择并同步余额与模型。'
                            : 'Currently using your personal workspace. Switch to any team workspace here to sync its balance and models.'
                          : isZh
                            ? '当前使用个人空间余额；如新加入团队工作区，可点击上方「刷新」同步列表。'
                            : 'Currently using your personal workspace. Click Refresh after joining a team workspace.'}
                    </div>
                  </div>
                  <div className="otv-sc-row-actions">
                    {workspaces.length > 0 ? (
                      <SelectDropdown
                        size="lg"
                        placement="bottom-end"
                        disabled={accountBusy}
                        style={{ minWidth: 210, maxWidth: 270 }}
                        value={activeWorkspaceId}
                        testId="account-workspace-select"
                        ariaLabel={isZh ? '切换计费工作区' : 'Switch billing workspace'}
                        onValueChange={async (nextWorkspaceId) => {
                          if (!nextWorkspaceId || nextWorkspaceId === activeWorkspaceId) return;
                          setAccountBusy(true);
                          const updated = await selectOpenDesignWorkspace(nextWorkspaceId);
                          setAccountBusy(false);
                          if (updated) {
                            const nextScope = formatWorkspaceScope(updated, isZh);
                            const balText = updated.billing
                              ? ` (${formatUsd(updated.billing.balanceUsd)})`
                              : '';
                            pushToast(
                              isZh
                                ? `已切换至${nextScope.kindLabel}「${nextScope.displayName}」${balText}`
                                : `Switched to ${nextScope.kindLabel}: ${nextScope.displayName}${balText}`,
                              'success',
                            );
                          }
                        }}
                        options={workspaces.map((ws) => ({
                          value: ws.workspaceId,
                          label: formatWorkspaceOptionLabel(ws, isZh),
                        }))}
                      />
                    ) : (
                      <span className="otv-sc-pill">{scope.displayName}</span>
                    )}
                  </div>
                </div>
              )}

              {!standalone && accountStatus?.signedIn && (
                <HostedBillingSummary balanceTestId="account-cloud-balance" />
              )}
              {standalone && accountStatus?.signedIn && (
                <div className="otv-sc-row" data-testid="account-balance-row">
                  <div className="otv-sc-row-info">
                    <div className="otv-sc-detail-title-row">
                      <span className="otv-sc-row-label">
                        {isZh ? '云端可用余额' : 'Cloud available balance'}
                      </span>
                      <span className="otv-sc-pill">
                        {scope.isTeam
                          ? isZh
                            ? `${scope.displayName} 余额`
                            : `${scope.displayName} wallet`
                          : isZh
                            ? '个人空间余额'
                            : 'Personal wallet'}
                      </span>
                    </div>
                    <div className="otv-sc-row-desc">
                      {billing ? (
                        [
                          billing.subscriptionCreditsUsd !== undefined
                            ? isZh
                              ? `套餐额度 ${formatUsd(billing.subscriptionCreditsUsd)}`
                              : `Subscription ${formatUsd(billing.subscriptionCreditsUsd)}`
                            : undefined,
                          billing.rechargeCreditsUsd !== undefined
                            ? isZh
                              ? `非订阅/充值额度 ${formatUsd(billing.rechargeCreditsUsd)}`
                              : `Non-subscription ${formatUsd(billing.rechargeCreditsUsd)}`
                            : undefined,
                          billing.planStatus
                            ? isZh
                              ? `状态：${billing.planStatus}`
                              : `Status: ${billing.planStatus}`
                            : undefined,
                          isZh ? '与画布本地项目估算花费独立统计' : 'Separate from local project estimates',
                        ]
                          .filter(Boolean)
                          .join(' · ')
                      ) : accountStatus.billingSyncWarning ? (
                        isZh
                          ? '暂时无法同步云端余额，请检查网络后点击「刷新」重试'
                          : 'Could not sync cloud balance. Check connectivity and click Refresh.'
                      ) : (
                        isZh
                          ? '点击上方「刷新」同步当前工作区云端余额与套餐信息'
                          : 'Click Refresh above to sync live workspace balance and plan.'
                      )}
                    </div>
                  </div>
                  <div
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'flex-end',
                      gap: 'var(--od-space-2)',
                      flexShrink: 0,
                    }}
                  >
                    <span
                      data-testid="account-cloud-balance"
                      style={{
                        fontSize: 'var(--od-text-section)',
                        fontWeight: 600,
                        fontVariantNumeric: 'tabular-nums',
                        color: 'var(--otv-text-1)',
                      }}
                    >
                      {billing ? formatUsd(billing.balanceUsd) : '—'}
                    </span>
                    <span className="otv-sc-row-desc">
                      {scope.isTeam
                        ? isZh
                          ? `团队 · ${scope.displayName}`
                          : `Team · ${scope.displayName}`
                        : isZh
                          ? 'OpenDesign 云端余额'
                          : 'OpenDesign cloud balance'}
                    </span>
                  </div>
                </div>
              )}

              {standalone && (!accountStatus?.signedIn || pricing) && (
              <div className="otv-sc-row">
                <div className="otv-sc-row-info">
                  <div className="otv-sc-row-label">
                    {isZh ? 'OpenDesign Go 控制台' : 'OpenDesign Go Console'}
                  </div>
                  <div className="otv-sc-row-desc">
                    {isZh
                      ? '前往官网查看账号额度、云端余额与会员套餐方案'
                      : 'Open OpenDesign Go to view account quotas, cloud balance, and subscription plans.'}
                  </div>
                </div>
                <WorkspaceBillingActions>
                  <AttributedOutboundLink
                    targetKind={accountStatus?.signedIn ? 'billing_plan' : 'go'}
                    hookId="settings_account_console"
                    area="settings_account"
                    element={accountStatus?.signedIn ? 'open_console' : 'open_go'}
                    variant="secondary"
                    size="sm"
                    testId="settings-opendesign-go-link"
                    icon={<RiArrowRightUpLine size={13} aria-hidden="true" />}
                  >
                    <span>
                      {accountStatus?.signedIn
                        ? isZh
                          ? '管理套餐与余额'
                          : 'Manage billing'
                        : isZh
                          ? '访问 OpenDesign Go'
                          : 'Open OpenDesign Go'}
                    </span>
                  </AttributedOutboundLink>
                </WorkspaceBillingActions>
              </div>
              )}

              <div className="otv-sc-row">
                <div className="otv-sc-row-info">
                  <div className="otv-sc-row-label">{isZh ? '模型供应商' : 'Model providers'}</div>
                  <div className="otv-sc-row-desc">
                    {isZh
                      ? '查看官方账号模型或配置 AtlasCloud / fal.ai / OpenRouter 等自定义供应商'
                      : 'Manage OpenDesign cloud models alongside your own AtlasCloud, fal.ai, and OpenRouter keys.'}
                  </div>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setSettingsSection('providers')}
                >
                  <span>{isZh ? '前往配置' : 'Open providers'}</span>
                </Button>
              </div>
            </div>
          </div>
        </div>
      );
    }

    if (section === 'usage') {
      const scope = formatWorkspaceScope(accountStatus, isZh);
      const usageHeadline = !accountStatus
        ? pendingPlanLabel(isZh)
        : accountStatus.signedIn
          ? `${plan ? `OpenDesign ${plan}` : pendingPlanLabel(isZh)} · ${scope.displayName}`
          : isZh
            ? `${BRAND.displayName} 开源社区版`
            : `${BRAND.displayName} Open Source`;
      const usageSubdesc = accountStatus?.signedIn
        ? accountStatus.billing
          ? isZh
            ? `当前计费工作区：${scope.kindLabel}「${scope.displayName}」· 云端可用余额 ${formatUsd(accountStatus.billing.balanceUsd)}（下方本地项目估算花费独立统计）。`
            : `Active billing scope: ${scope.kindLabel} “${scope.displayName}” · Cloud balance ${formatUsd(accountStatus.billing.balanceUsd)} (tracked separately from local project estimates below).`
          : isZh
            ? `已连接 ${accountStatus.email ?? 'OpenDesign'}（${scope.kindLabel}），点击下方刷新同步最新云端余额。`
            : `Connected as ${accountStatus.email ?? 'OpenDesign'} (${scope.kindLabel}). Refresh below to sync cloud balance.`
        : isZh
          ? '本地无限画布、MCP 与 BYOK 永久免费；升级 OpenDesign 会员可享 365 天无限额度与高速队列。'
          : 'Local canvas, MCP, and BYOK are free forever. Upgrade to OpenDesign for unlimited flagship quotas.';

      return (
        <div className="otv-sc-page">
          <div className="otv-sc-page-inner otv-sc-page-inner--wide">
            <div className="otv-sc-page-header">
              <h1 className="otv-sc-page-title">
                {isZh ? '订阅与用量' : 'Subscription & usage'}
              </h1>
              <p className="otv-sc-page-desc">
                {t.usage.subtitle}
              </p>
            </div>

            {pricing && (
            <div className="otv-sc-card">
              <div className="otv-sc-row">
                <div className="otv-sc-row-info">
                  <div className="otv-sc-row-label" data-testid="settings-usage-plan-label">
                    {standalone ? usageHeadline : plan || t.app.memberCenter}
                  </div>
                  <div className="otv-sc-row-desc">{standalone ? accountStatus && usageSubdesc : `${t.app.balance} · ${summary.balance || '—'}`}</div>
                </div>
                <div className="otv-sc-row-actions">
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    onClick={() => openModal('pricing', undefined, 'settings_usage_pricing')}
                  >
                    <span>{isZh ? '查看会员方案' : 'View plans'}</span>
                  </Button>
                </div>
                {standalone && (
                <div className="otv-sc-row-actions">
                  <WorkspaceBillingActions>
                    <AttributedOutboundLink
                      targetKind={accountStatus?.signedIn ? 'billing_plan' : 'pricing'}
                      hookId="settings_subscription_manage"
                      area="settings_usage"
                      element="manage_subscription"
                      variant="secondary"
                      size="sm"
                      testId="settings-subscription-plans-link"
                      icon={<RiArrowRightUpLine size={13} aria-hidden="true" />}
                    >
                      <span>
                        {accountStatus?.signedIn
                          ? isZh
                            ? '管理订阅'
                            : 'Manage subscription'
                          : isZh
                            ? '官网套餐详情'
                            : 'Official pricing'}
                      </span>
                    </AttributedOutboundLink>
                    {accountStatus?.signedIn && (
                      <AttributedOutboundLink
                        targetKind="billing_recharge"
                        hookId="settings_subscription_recharge"
                        area="settings_usage"
                        element="open_recharge"
                        variant="secondary"
                        size="sm"
                        testId="settings-subscription-recharge-link"
                        icon={<RiArrowRightUpLine size={13} aria-hidden="true" />}
                      >
                        <span>{isZh ? '充值余额' : 'Top up balance'}</span>
                      </AttributedOutboundLink>
                    )}
                  </WorkspaceBillingActions>
                </div>
                )}
              </div>
            </div>
            )}

            <UsageView embedded />
          </div>
        </div>
      );
    }

    if (section === 'defaults') {
      const modalityRows: Array<{ id: ModelModality; titleZh: string; titleEn: string; descZh: string; descEn: string }> = [
        {
          id: 'text',
          titleZh: '文本与剧本模型',
          titleEn: 'Text & script model',
          descZh: '用于分镜策划、角色提取与内置导演 Agent 对话',
          descEn: 'Used for scriptwriting, shotlists, entity extraction, and the built-in Director Agent.',
        },
        {
          id: 'image',
          titleZh: '图片生成模型',
          titleEn: 'Image generation model',
          descZh: '用于角色三视图、场景参考与关键帧出图',
          descEn: 'Used for character sheets, scene references, and storyboard keyframes.',
        },
        {
          id: 'video',
          titleZh: '视频生成模型',
          titleEn: 'Video generation model',
          descZh: '用于图生视频、首尾帧镜头与短剧片段生成',
          descEn: 'Used for image-to-video shots, first/last frame transitions, and drama clips.',
        },
        {
          id: 'audio',
          titleZh: '配音与音乐模型',
          titleEn: 'Audio & voice model',
          descZh: '用于旁白配音、角色对话与背景配乐',
          descEn: 'Used for voiceovers, character dialogue, and background music.',
        },
      ];

      return (
        <div className="otv-sc-page">
          <div className="otv-sc-page-inner">
            <div className="otv-sc-page-header">
              <h1 className="otv-sc-page-title">
                {isZh ? '默认 Agent 与模型' : 'Default Agent & models'}
              </h1>
              <p className="otv-sc-page-desc">
                {isZh
                  ? '为各项能力选择默认供应商与模型。账号模型与本地 BYOK 密钥可以协同工作。'
                  : 'Choose a default Agent and model for each capability. Account models and BYOK keys work together.'}
              </p>
            </div>

            {/* Default Agent Card */}
            <div className="otv-sc-card">
              <div className="otv-sc-card-head">
                <div>
                  <h2 className="otv-sc-card-title">{isZh ? '默认 Agent' : 'Default Agent'}</h2>
                  <p className="otv-sc-card-sub">
                    {isZh
                      ? '新建项目与自然语言生成短剧时优先使用的导演 Agent'
                      : 'Preferred Agent when creating new projects or running natural-language drama builds.'}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setSettingsSection('local')}
                >
                  <span>{isZh ? '管理 Agent' : 'Manage Agents'}</span>
                </Button>
              </div>
              <div className="otv-sc-row">
                <div className="otv-sc-row-info">
                  <div className="otv-sc-row-label">{isZh ? '当前默认 Agent 与模型' : 'Active default Agent & model'}</div>
                  <div className="otv-sc-row-desc">
                    {isZh
                      ? '支持内置导演 Agent 以及本机已安装的 Antigravity / Codex / Claude Code 等，可同时预设默认模型与思考强度'
                      : 'Choose the built-in Director or any installed local CLI Agent, along with its default model and thinking effort.'}
                  </div>
                </div>
                <AgentModelPicker
                  agentId={
                    !userSettings.defaultAgent?.agentId ||
                    userSettings.defaultAgent.agentId === 'builtin' ||
                    userSettings.defaultAgent.agentId === 'native'
                      ? 'opentv-native'
                      : userSettings.defaultAgent.agentId
                  }
                  modelId={userSettings.defaultAgent?.modelId || 'default'}
                  reasoning={userSettings.defaultAgent?.reasoning}
                  side="bottom"
                  align="end"
                  isZh={isZh}
                  testId="settings-default-agent-picker"
                  onSelect={async (next) => {
                    await setDefaultAgent(next.agentId, next.modelId, next.reasoning);
                    trackUiClick('settings_models', 'set_default_agent', {
                      agent_id: normalizeTrackingAgentId(next.agentId),
                    });
                    pushToast(isZh ? '已更新默认 Agent 与模型' : 'Default Agent & model updated', 'success');
                  }}
                />
              </div>
            </div>

            {/* Default Models Card */}
            <div className="otv-sc-card">
              <div className="otv-sc-card-head">
                <div>
                  <h2 className="otv-sc-card-title">{isZh ? '默认多模态模型' : 'Default multimodal models'}</h2>
                  <p className="otv-sc-card-sub">
                    {isZh
                      ? '新建节点时自动预选的默认模型，也可在单个节点上随时覆盖'
                      : 'Pre-selected on newly created nodes. You can still override per node at any time.'}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setSettingsSection('providers')}
                >
                  <span>{isZh ? '浏览全部模型' : 'Browse providers'}</span>
                </Button>
              </div>

              {modalityRows.map((row) => {
                const list = modelsByModality[row.id];
                const saved = userSettings.defaultModels?.[row.id];
                const currentVal = defaults[row.id] ?? (standalone ? pinnedKey(row.id, saved) : undefined) ?? saved ?? '';
                const savedUnavailable = !!currentVal && !list.some(m => modelKey(m) === currentVal && isModelAvailable(m));
                return (
                  <div key={row.id} className="otv-sc-row">
                    <div className="otv-sc-row-info">
                      <div className="otv-sc-row-label">{isZh ? row.titleZh : row.titleEn}</div>
                      <div className="otv-sc-row-desc">{isZh ? row.descZh : row.descEn}</div>
                    </div>
                    <SelectDropdown
                      size="sm"
                      placement="bottom-end"
                      style={{ minWidth: 200, maxWidth: 300 }}
                      value={savedUnavailable ? '' : currentVal}
                      searchableModel={{
                        defaultId: currentVal,
                        historyKey: `settings-default-${row.id}`,
                        collapseUnavailable: true,
                      }}
                      placeholder={
                        !list.some(isModelAvailable)
                          ? isZh ? '暂无可用模型' : 'No available models'
                          : savedUnavailable
                            ? isZh ? '当前默认不可用，请重新选择' : 'Default unavailable — select one'
                            : isZh ? '选择模型' : 'Select a model'
                      }
                      testId={`default-model-${row.id}`}
                      ariaLabel={isZh ? row.titleZh : row.titleEn}
                      onValueChange={async (val) => {
                        const model = list.find((m) => modelKey(m) === val);
                        if (!model || !(await setDefaultModel(model))) return;
                        trackUiClick('settings_models', 'set_default_model', {
                          modality: row.id,
                        });
                        pushToast(t.app.defaultModelSaved, 'success');
                      }}
                      options={list.map((m) => {
                        const available = isModelAvailable(m);
                        const source = m.providerKind === 'opendesign-account' ? 'OpenDesign' : m.providerId;
                        const reason = m.disabledReason || m.unavailableReason;
                        const status = available ? '' : isZh ? ' · 不可用' : ' · Unavailable';
                        return {
                          value: modelKey(m),
                          disabled: !available,
                          icon: <ModelAvatar modelId={m.id} providerId={m.providerId} size="xs" />,
                          label: `${m.displayName || m.name} (${source})${status}${!available && reason ? ` (${reason})` : ''}`,
                        };
                      })}
                    />
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      );
    }

    if (section === 'mcp') {
      const clients = mcpConfig?.clients ?? [];
      const selectedClient = clients.find((c) => c.id === activeMcpClient) ?? clients[0];
      const mcpToolCount = mcpConfig?.tools?.length;

      return (
        <div className="otv-sc-page">
          <div className="otv-sc-page-inner">
            <div className="otv-sc-page-header">
              <h1 className="otv-sc-page-title">
                {isZh ? 'MCP · 连接 Agent' : 'MCP · Connect Agent'}
              </h1>
              <p className="otv-sc-page-desc">
                {isZh
                  ? `将 ${BRAND.displayName} 的 ${mcpToolCount == null ? '' : `${mcpToolCount} 个 `}Headless 项目、画布、资源与导出工具暴露给外部 Codex、Claude Code、Antigravity、Cursor、WorkBuddy 或 DeepSeek。`
                  : `Connect Codex, Claude Code, Antigravity, Cursor, WorkBuddy, or DeepSeek to ${BRAND.displayName}’s ${mcpToolCount == null ? '' : `${mcpToolCount} `}Headless MCP tools.`}
              </p>
            </div>

            <div className="otv-sc-card">
              <div className="otv-sc-row">
                <div className="otv-sc-row-info">
                  <div className="otv-sc-row-label">Streamable HTTP Endpoint</div>
                  <div className="otv-sc-row-desc" style={{ fontFamily: 'var(--otv-font-mono)' }}>
                    {mcpConfig?.endpoint}
                  </div>
                  <div className="otv-sc-row-desc">{t.plugins.privateConfig} {t.plugins.httpSession}</div>
                </div>
                <Button type="button" variant="secondary" size="sm"
                  icon={copiedId === 'endpoint' ? <RiCheckLine size={13} aria-hidden="true" /> : <RiFileCopyLine size={13} aria-hidden="true" />}
                  disabled={!selectedClient?.httpConfigText}
                  onClick={() => selectedClient?.httpConfigText && void copyText(selectedClient.httpConfigText, 'endpoint')}
                >
                  <span>{t.plugins.copyConfig} · {selectedClient?.name}</span>
                </Button>
              </div>
              <div className="otv-sc-row">
                <div className="otv-sc-row-info">
                  <div className="otv-sc-row-label">Stdio Command</div>
                  <div className="otv-sc-row-desc" style={{ fontFamily: 'var(--otv-font-mono)' }}>
                    {mcpConfig?.stdioCommand ?? 'npm run mcp'}
                  </div>
                </div>
                <Button type="button" variant="secondary" size="sm"
                  icon={copiedId === 'stdio' ? <RiCheckLine size={13} aria-hidden="true" /> : <RiFileCopyLine size={13} aria-hidden="true" />}
                  onClick={() => copyText(mcpConfig?.stdioCommand ?? 'npm run mcp', 'stdio')}
                >
                  <span>{isZh ? '复制' : 'Copy'}</span>
                </Button>
              </div>
            </div>

            {clients.length > 0 && (
              <div className="otv-sc-card">
                <div className="otv-sc-card-head">
                  <div className="otv-sc-detail-ident">
                    <McpClientAvatar clientId={selectedClient?.id} hostId={selectedClient?.hostId} size="md" />
                    <div>
                      <h2 className="otv-sc-card-title">{isZh ? '客户端配置片段' : 'Client configuration'}</h2>
                      <p className="otv-sc-card-sub">
                        {selectedClient?.pathHint || (isZh ? '粘贴到对应 Agent 的 MCP 配置文件中' : 'Paste into your Agent MCP config file.')}
                      </p>
                    </div>
                  </div>
                  {selectedClient && (
                    <Button type="button" variant="secondary" size="sm"
                      icon={copiedId === selectedClient.id ? <RiCheckLine size={13} aria-hidden="true" /> : <RiFileCopyLine size={13} aria-hidden="true" />}
                      onClick={() => copyText(selectedClient.configText, selectedClient.id)}
                    >
                      <span>{isZh ? '复制配置' : 'Copy snippet'}</span>
                    </Button>
                  )}
                </div>
                <div className="otv-sc-card-pad">
                  <Tabs
                    variant="pill"
                    size="sm"
                    value={selectedClient?.id ?? ''}
                    onValueChange={(value) => setActiveMcpClient(String(value))}
                    className="otv-od-tabs-wrap"
                    style={{ alignSelf: 'flex-start' }}
                  >
                    <TabsList aria-label={isZh ? 'MCP 客户端' : 'MCP clients'}>
                      {clients.map((c) => (
                        <TabsTrigger key={c.id} value={c.id}>
                          <McpClientAvatar clientId={c.id} hostId={c.hostId} size="xs" />
                          <span>{c.name}</span>
                        </TabsTrigger>
                      ))}
                    </TabsList>
                  </Tabs>
                  {selectedClient && <pre className="otv-sc-code">{mcpConfigPreview(selectedClient.configText)}</pre>}
                </div>
              </div>
            )}

            {mcpConfig?.tools && mcpConfig.tools.length > 0 && (
              <div className="otv-sc-card">
                <details>
                  <summary
                    className="otv-sc-row"
                    style={{ cursor: 'pointer', listStyle: 'none' }}
                  >
                    <div className="otv-sc-row-info">
                      <div className="otv-sc-row-label">
                        {isZh ? `可用 MCP 工具（${mcpConfig.tools.length}）` : `Available MCP tools (${mcpConfig.tools.length})`}
                      </div>
                      <div className="otv-sc-row-desc">
                        {isZh ? '展开查看画布读写、节点连线、多模态生成与 FFmpeg 合成工具清单' : 'Expand to inspect all canvas, workflow, multimodal, and FFmpeg tools.'}
                      </div>
                    </div>
                    <Badge count={mcpConfig.tools.length} variant="neutral" size="sm" />
                  </summary>
                  <div
                    className="otv-sc-card-pad"
                    style={{ borderTop: '1px solid var(--otv-border-subtle)', flexDirection: 'row', flexWrap: 'wrap', gap: 'var(--od-space-6)' }}
                  >
                    {mcpConfig.tools.map((t) => (
                      <span key={t.name} className="otv-sc-pill" style={{ fontFamily: 'var(--otv-font-mono)' }}>
                        {t.name}
                      </span>
                    ))}
                  </div>
                </details>
              </div>
            )}
          </div>
        </div>
      );
    }

    if (section === 'general') {
      return (
        <div className="otv-sc-page">
          <div className="otv-sc-page-inner">
            <div className="otv-sc-page-header">
              <h1 className="otv-sc-page-title">{isZh ? '通用' : 'General'}</h1>
            </div>

            {getHost().available(apiEnvironment) && (
              <div className="otv-sc-card" data-testid="settings-api-environment">
                <div className="otv-sc-row">
                  <div className="otv-sc-row-info">
                    <div className="otv-sc-row-label">{isZh ? 'API 环境' : 'API environment'}</div>
                    <div className="otv-sc-row-desc">
                      {isZh ? '切换后将重启并要求重新登录。Prod 会真实扣款。' : 'Switching requires a restart and a new sign-in. Prod charges are real.'}
                    </div>
                  </div>
                  <SelectDropdown
                    size="sm"
                    placement="bottom-end"
                    value={API_ENV}
                    ariaLabel={isZh ? 'API 环境' : 'API environment'}
                    onValueChange={async environment => {
                      try {
                        const result = await getHost().invoke(apiEnvironment, 'switchApiEnvironment', { environment });
                        if (result.ok) return;
                      } catch { /* IPC unavailable */ }
                      pushToast(isZh ? '无法切换环境' : 'Could not switch environments', 'error');
                    }}
                    options={[{ value: 'test', label: 'Test' }, { value: 'prod', label: 'Prod' }]}
                  />
                </div>
              </div>
            )}

            {/* Language & Connect Agent */}
            <div className="otv-sc-card">
              <div className="otv-sc-row">
                <div className="otv-sc-row-info">
                  <div className="otv-sc-row-label">{isZh ? '界面语言' : 'Language'}</div>
                  <div className="otv-sc-row-desc">
                    {isZh ? '工作区与设置界面的显示语言' : 'Display language for the workspace.'}
                  </div>
                </div>
                <LanguageSelect />
              </div>

              <div className="otv-sc-row">
                <div className="otv-sc-row-info">
                  <div className="otv-sc-row-label">{isZh ? '连接 Agent' : 'Connect Agent'}</div>
                  <div className="otv-sc-row-desc">
                    {isZh
                      ? '将你常用的本地编码或导演 Agent 连接到当前工作区'
                      : 'Connect your preferred local Agent to this workspace.'}
                  </div>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setSettingsSection('local')}
                >
                  <span>{isZh ? '配置连接' : 'Set up connection'}</span>
                </Button>
              </div>
              {host.surface === 'desktop' && <LocalIntegrationCleanup isZh={isZh} />}
            </div>

            <StoragePanel />

            {/* Follow-ups */}
            <div className="otv-sc-card">
              <div className="otv-sc-card-head otv-sc-card-head--borderless">
                <h2 className="otv-sc-card-title">{isZh ? '追问行为' : 'Follow-ups'}</h2>
              </div>
              <div className="otv-sc-row">
                <div className="otv-sc-row-info">
                  <div className="otv-sc-row-label">{isZh ? '运行中发送新指令时' : 'Follow-up behavior'}</div>
                  <div className="otv-sc-row-desc">
                    {isZh
                      ? 'Agent 正在执行时，选择排队等待或即时转向当前任务。'
                      : 'Queue follow-ups while the Agent runs or steer the current run immediately.'}
                  </div>
                </div>
                <SelectDropdown
                  size="sm"
                  placement="bottom-end"
                  style={{ minWidth: 170 }}
                  value={userSettings.followUpBehavior ?? 'steer'}
                  ariaLabel={isZh ? '运行中发送新指令时' : 'Follow-up behavior'}
                  onValueChange={(val) =>
                    void updateUserSettings({ followUpBehavior: val as 'steer' | 'queue' })
                  }
                  options={[
                    { value: 'steer', label: isZh ? '即时转向 (Steer)' : 'Steer' },
                    { value: 'queue', label: isZh ? '排队执行 (Queue)' : 'Queue' },
                  ]}
                />
              </div>
            </div>

            {/* Auto-generate multimodal assets */}
            <div className="otv-sc-card">
              <div className="otv-sc-row">
                <div className="otv-sc-row-info">
                  <div className="otv-sc-row-label">
                    {isZh ? '自动生成多模态素材' : 'Auto-generate multimodal assets'}
                  </div>
                  <div className="otv-sc-row-desc">
                    {isZh
                      ? '在 Agent 编排任务中自动调用图片、视频与音频模型。关闭后每次生成前会先请求确认。'
                      : 'Automatically generate AI images, video, and audio in tasks. Turn off to confirm before each generation.'}
                  </div>
                </div>
                <Button
                  type="button"
                  variant="plain"
                  role="switch"
                  aria-checked={userSettings.autoGenerateMultimodal ?? true}
                  aria-label={isZh ? '自动生成多模态素材' : 'Auto-generate multimodal assets'}
                  className="otv-sc-switch"
                  onClick={() =>
                    void updateUserSettings({
                      autoGenerateMultimodal: !(userSettings.autoGenerateMultimodal ?? true),
                    })
                  }
                >
                  <span className="otv-sc-switch-thumb" />
                </Button>
              </div>
            </div>

            {/* Canvas defaults */}
            <div className="otv-sc-card">
              <div className="otv-sc-card-head otv-sc-card-head--borderless">
                <h2 className="otv-sc-card-title">{isZh ? '画布默认参数' : 'Canvas defaults'}</h2>
              </div>
              <div className="otv-sc-row">
                <div className="otv-sc-row-info">
                  <div className="otv-sc-row-label">{isZh ? '默认画幅比例' : 'Default aspect ratio'}</div>
                  <div className="otv-sc-row-desc">
                    {isZh ? '新建短剧与漫剧项目时默认采用的画面比例' : 'Aspect ratio applied to new drama and comic projects.'}
                  </div>
                </div>
                <SelectDropdown
                  size="sm"
                  placement="bottom-end"
                  style={{ minWidth: 170 }}
                  value={defaultAspectRatio}
                  ariaLabel={isZh ? '默认画幅比例' : 'Default aspect ratio'}
                  onValueChange={(val) =>
                    void updateUserSettings({ defaultAspectRatio: val as AspectRatio })
                  }
                  options={[
                    { value: '9:16', label: `9:16 (${isZh ? '竖屏短剧' : 'Vertical Drama'})` },
                    { value: '16:9', label: `16:9 (${isZh ? '横屏电影' : 'Widescreen'})` },
                    { value: '1:1', label: `1:1 (${isZh ? '方形' : 'Square'})` },
                    { value: '4:3', label: '4:3' },
                    { value: '3:4', label: '3:4' },
                  ]}
                />
              </div>
              <div className="otv-sc-row">
                <div className="otv-sc-row-info">
                  <div className="otv-sc-row-label">{isZh ? '默认分辨率' : 'Default resolution'}</div>
                </div>
                <SelectDropdown
                  size="sm"
                  placement="bottom-end"
                  style={{ minWidth: 170 }}
                  value={defaultResolution}
                  ariaLabel={isZh ? '默认分辨率' : 'Default resolution'}
                  onValueChange={(val) =>
                    void updateUserSettings({ defaultResolution: val as '720p' | '1080p' })
                  }
                  options={[
                    { value: '720p', label: `720p (${isZh ? '极速预览' : 'Fast'})` },
                    { value: '1080p', label: `1080p (${isZh ? '高清成片' : 'Full HD'})` },
                  ]}
                />
              </div>
              <div className="otv-sc-row">
                <div className="otv-sc-row-info">
                  <div className="otv-sc-row-label">{isZh ? '画布交互设备' : 'Canvas input device'}</div>
                </div>
                <SelectDropdown
                  size="sm"
                  placement="bottom-end"
                  style={{ minWidth: 170 }}
                  value={canvasInputMode}
                  ariaLabel={isZh ? '画布交互设备' : 'Canvas input device'}
                  testId="canvas-input-mode-select"
                  onValueChange={(val) => setCanvasInputMode(val as CanvasInputMode)}
                  options={[
                    { value: 'auto', label: isZh ? '自动识别' : 'Auto' },
                    { value: 'trackpad', label: isZh ? '触控板优先' : 'Trackpad' },
                    { value: 'mouse', label: isZh ? '鼠标滚轮缩放' : 'Mouse' },
                  ]}
                />
              </div>
              <div className="otv-sc-row">
                <div className="otv-sc-row-info">
                  <div className="otv-sc-row-label">{isZh ? '画布滚动条' : 'Canvas scrollbars'}</div>
                </div>
                <SelectDropdown
                  size="sm"
                  placement="bottom-end"
                  style={{ minWidth: 170 }}
                  value={canvasScrollbarMode}
                  ariaLabel={isZh ? '画布滚动条' : 'Canvas scrollbars'}
                  testId="canvas-scrollbar-mode-select"
                  onValueChange={(val) => setCanvasScrollbarMode(val as CanvasScrollbarMode)}
                  options={[
                    { value: 'auto', label: isZh ? '平移时显示' : 'Show while panning' },
                    { value: 'always', label: isZh ? '始终显示' : 'Always show' },
                    { value: 'hidden', label: isZh ? '隐藏' : 'Hidden' },
                  ]}
                />
              </div>
            </div>

            {/* Keyboard shortcuts */}
            <div className="otv-sc-card">
              <div className="otv-sc-card-head otv-sc-card-head--borderless">
                <h2 className="otv-sc-card-title">{isZh ? '快捷键' : 'Keyboard shortcuts'}</h2>
              </div>
              <div className="otv-sc-row">
                <span className="otv-sc-row-label">{isZh ? '打开设置' : 'Open settings'}</span>
                <span className="otv-sc-kbd">⌘ / Ctrl + ,</span>
              </div>
              <div className="otv-sc-row">
                <span className="otv-sc-row-label">{isZh ? '撤销 / 重做画布操作' : 'Undo / Redo canvas'}</span>
                <span className="otv-sc-kbd">⌘ / Ctrl + Z</span>
              </div>
              <div className="otv-sc-row">
                <span className="otv-sc-row-label">{isZh ? '关闭弹窗或返回工作区' : 'Close dialog or go back'}</span>
                <span className="otv-sc-kbd">Esc</span>
              </div>
            </div>
          </div>
        </div>
      );
    }

    if (section === 'appearance') {
      const themeOptions: Array<{ id: ThemeMode; labelZh: string; labelEn: string }> = [
        { id: 'light', labelZh: '浅色', labelEn: 'Light' },
        { id: 'dark', labelZh: '深色', labelEn: 'Dark' },
        { id: 'system', labelZh: '跟随系统', labelEn: 'System' },
      ];

      return (
        <div className="otv-sc-page">
          <div className="otv-sc-page-inner">
            <div className="otv-sc-page-header">
              <h1 className="otv-sc-page-title">{isZh ? '外观' : 'Appearance'}</h1>
              <p className="otv-sc-page-desc">
                {isZh ? `自定义 ${BRAND.displayName} 工作区的显示主题。` : `Customize how ${BRAND.displayName} looks on this device.`}
              </p>
            </div>

            <div className="otv-sc-card">
              <div className="otv-sc-card-head otv-sc-card-head--borderless">
                <div>
                  <h2 className="otv-sc-card-title">{isZh ? '主题' : 'Theme'}</h2>
                  <p className="otv-sc-card-sub">
                    {isZh
                      ? '选择界面配色风格，或自动跟随系统外观切换。'
                      : 'Choose how the workspace looks, or follow your system preference.'}
                  </p>
                </div>
                <DarkMode
                  size="sm"
                  showLabels
                  value={theme}
                  onValueChange={(mode) => setTheme(mode)}
                  aria-label={isZh ? '外观模式' : 'Appearance mode'}
                  labels={
                    isZh
                      ? { system: '跟随系统', light: '浅色', dark: '深色' }
                      : { system: 'System', light: 'Light', dark: 'Dark' }
                  }
                />
              </div>

              <div className="otv-sc-theme-grid">
                {themeOptions.map((opt) => {
                  const active = theme === opt.id;
                  return (
                    <Button
                      key={opt.id}
                      type="button"
                      variant="plain"
                      className="otv-sc-theme-card"
                      data-active={active ? 'true' : 'false'}
                      data-testid={`settings-theme-${opt.id}`}
                      onClick={() => setTheme(opt.id)}
                    >
                      <div className="otv-sc-theme-preview">
                        {opt.id === 'system' ? (
                          <>
                            <div className="otv-sc-theme-preview-half otv-sc-theme-preview--light">
                              <div className="otv-sc-theme-bar" />
                              <div className="otv-sc-theme-block" />
                            </div>
                            <div className="otv-sc-theme-preview-half otv-sc-theme-preview--dark">
                              <div className="otv-sc-theme-bar" />
                              <div className="otv-sc-theme-block" />
                            </div>
                          </>
                        ) : (
                          <div
                            className={`otv-sc-theme-preview-half ${
                              opt.id === 'light'
                                ? 'otv-sc-theme-preview--light'
                                : 'otv-sc-theme-preview--dark'
                            }`}
                          >
                            <div className="otv-sc-theme-bar" />
                            <div className="otv-sc-theme-block" />
                          </div>
                        )}
                      </div>
                      <div className="otv-sc-theme-card-foot">
                        <span>{isZh ? opt.labelZh : opt.labelEn}</span>
                        {active && <RiCheckLine size={14} aria-hidden="true" />}
                      </div>
                    </Button>
                  );
                })}
              </div>
            </div>

            <div className="otv-sc-card">
              <div className="otv-sc-card-head otv-sc-card-head--borderless">
                <div>
                  <h2 className="otv-sc-card-title">{isZh ? '无障碍与动效' : 'Accessibility'}</h2>
                  <p className="otv-sc-card-sub">
                    {isZh
                      ? `${BRAND.displayName} 自动遵循系统「减弱动态效果」与高对比度焦点设置。`
                      : `${BRAND.displayName} automatically respects your operating system reduced-motion and focus preferences.`}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      );
    }

    if (section === 'privacy') {
      return (
        <div className="otv-sc-page">
          <div className="otv-sc-page-inner">
            <div className="otv-sc-page-header">
              <h1 className="otv-sc-page-title">{isZh ? '隐私与数据' : 'Privacy & data'}</h1>
              <p className="otv-sc-page-desc">
                {isZh
                  ? '所有项目文件夹、画布 JSON 与生成素材默认保存在你的本地磁盘，密钥绝不会上传。'
                  : 'All project folders, canvas JSON files, and generated media stay on your local disk.'}
              </p>
            </div>

            <TelemetrySettings />

            <div className="otv-sc-card">
              <div className="otv-sc-row">
                <div className="otv-sc-row-info">
                  <div className="otv-sc-row-label">{isZh ? '导出诊断包' : 'Diagnostic bundle'}</div>
                  <div className="otv-sc-row-desc">
                    {isZh
                      ? '下载脱敏后的系统状态、已配置供应商（不含密钥）与本地 Agent 报告，便于反馈问题。'
                      : 'Download a redacted ZIP containing health, Agent discovery, and job logs for bug reports. API keys are stripped.'}
                  </div>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={exportingDiagnostics}
                  onClick={() => { void downloadDiagnostics(); }}
                >
                  <RiDownload2Line size={13} aria-hidden="true" />
                  <span>
                    {exportingDiagnostics
                      ? (isZh ? '正在导出…' : 'Exporting…')
                      : (isZh ? '导出诊断 ZIP' : 'Export diagnostic ZIP')}
                  </span>
                </Button>
              </div>

              <div className="otv-sc-row">
                <div className="otv-sc-row-info">
                  <div className="otv-sc-row-label">{isZh ? '本地项目目录' : 'Local projects directory'}</div>
                  <div className="otv-sc-row-desc" style={{ fontFamily: 'var(--otv-font-mono)' }}>
                    {health?.projectsDir || '~/.opentv/projects'}
                  </div>
                </div>
              </div>
              {health && (
                <>
                  <div className="otv-sc-row">
                    <div className="otv-sc-row-info">
                      <div className="otv-sc-row-label">{isZh ? '视频导出' : 'Video export'}</div>
                    </div>
                    <span className={`otv-sc-pill otv-sc-pill--${health.ffmpegAvailable ? 'success' : 'warning'}`}>
                      <RiFileVideoLine size={11} />
                      <span>{health.ffmpegAvailable
                        ? (isZh ? 'FFmpeg 已就绪' : 'FFmpeg Ready')
                        : (isZh ? '缺少 FFmpeg' : 'FFmpeg missing')}</span>
                    </span>
                  </div>
                  {!health.ffmpegAvailable && (
                    <div className="otv-sc-card-pad" style={{ paddingTop: 0 }}>
                      <Alert
                        variant="warning"
                        className="w-full rounded-xl"
                        description={
                          isZh
                            ? '请安装 FFmpeg 并重启应用以启用成片合成；当前仍可正常创建和编辑画布项目。'
                            : 'Install FFmpeg and restart the app to enable MP4 stitching. You can still create and edit projects.'
                        }
                      />
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      );
    }

    if (section === 'help') {
      return (
        <div className="otv-sc-page">
          <div className="otv-sc-page-inner">
            <div className="otv-sc-page-header">
              <h1 className="otv-sc-page-title">{isZh ? '帮助' : 'Help'}</h1>
              <p className="otv-sc-page-desc">
                {isZh ? '文档、问题排查与社区支持入口。' : 'Documentation, troubleshooting, and community support.'}
              </p>
            </div>

            <div className="otv-sc-card">
              {[
                {
                  href: `${OPENTV_GITHUB_REPOSITORY}#readme`,
                  label: isZh ? `${BRAND.displayName} 使用指南与案例` : `${BRAND.displayName} Guide & Examples`,
                  description: isZh ? '了解短剧/漫剧无限画布管线、1/10 成本模型选型与 MCP 接入方式' : 'Learn infinite-canvas drama pipelines, 1/10th-cost model routing, and MCP setup.',
                },
                {
                  href: `${OPENTV_GITHUB_REPOSITORY}/issues`,
                  label: isZh ? '提交 Issue / 反馈建议' : 'Report an issue',
                  description: isZh ? '在 GitHub 上提交 Bug 报告或新模型适配需求' : 'File a bug report or request new multimodal model integrations on GitHub.',
                },
              ].map(({ href, label, description }) => (
                <a key={href} href={href} target="_blank" rel="noreferrer"
                  className="otv-sc-row"
                  style={{ textDecoration: 'none', color: 'inherit' }}
                >
                  <div className="otv-sc-row-info">
                    <div className="otv-sc-row-label">{label}</div>
                    <div className="otv-sc-row-desc">{description}</div>
                  </div>
                  <RiArrowRightUpLine size={15} color="var(--otv-text-3)" />
                </a>
              ))}
              <div className="otv-sc-row">
                <span className="otv-sc-row-label">{t.app.community}</span>
                <CommunityChat />
              </div>

              {host.surface === 'desktop' && host.available(diagnostics) && (
                <div className="otv-sc-row">
                  <div className="otv-sc-row-info">
                    <div className="otv-sc-row-label">{isZh ? '桌面应用日志' : 'Desktop logs'}</div>
                  </div>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={async () => {
                      const result = await host.invoke(diagnostics, 'openLogs');
                      if (!result.ok) pushToast(isZh ? '无法打开日志文件夹。' : 'Unable to open the logs folder.', 'error');
                    }}
                  >
                    {isZh ? '打开日志文件夹' : 'Open logs folder'}
                  </Button>
                </div>
              )}
              <div className="otv-sc-row">
                <div className="otv-sc-row-info">
                  <div className="otv-sc-row-label">{isZh ? '下载诊断日志' : 'Export diagnostic ZIP'}</div>
                  <div className="otv-sc-row-desc">
                    {isZh ? '提交问题时可附上脱敏后的诊断压缩包' : 'Attach a redacted diagnostics archive when reporting an issue.'}
                  </div>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={exportingDiagnostics}
                  onClick={() => { void downloadDiagnostics(); }}
                >
                  <RiDownload2Line size={13} aria-hidden="true" />
                  <span>
                    {exportingDiagnostics
                      ? (isZh ? '正在导出…' : 'Exporting…')
                      : (isZh ? '导出 ZIP' : 'Export ZIP')}
                  </span>
                </Button>
              </div>
            </div>
          </div>
        </div>
      );
    }

    // About OpenTV
    return (
      <div className="otv-sc-page">
        <div className="otv-sc-page-inner">
          <div className="otv-sc-page-header">
            <h1 className="otv-sc-page-title">{isZh ? `关于 ${BRAND.displayName}` : `About ${BRAND.displayName}`}</h1>
          </div>

          <div className="otv-sc-card">
            <div className="otv-sc-about-hero">
              <div className="otv-sc-about-logo" aria-label={BRAND.displayName}>
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="-16 -16 323 323"
                  width={34}
                  height={34}
                  style={{ display: 'block' }}
                >
                  <path
                    fillRule="evenodd"
                    clipRule="evenodd"
                    d="M145.5 0C225.857 0 291 65.1426 291 145.5C291 225.857 225.857 291 145.5 291H19.3581C8.64385 291 0.000681982 282.358 0.000616442 271.644C0.000417939 239.193 1.50624e-09 174.523 0 145.5C0 65.1426 65.1426 5.2069e-06 145.5 0ZM145.501 29.1004C81.2147 29.1004 29.1004 81.2147 29.1004 145.501C29.1005 209.786 81.2147 261.9 145.501 261.9C209.786 261.9 261.9 209.786 261.9 145.501C261.9 81.2147 209.786 29.1004 145.501 29.1004Z"
                    fill="currentColor"
                  />
                  <path
                    d="M116.4 92L199.6 139.5Q210 145.5 199.6 151.5L116.4 199Q106 205 106 193V98Q106 86 116.4 92Z"
                    fill="currentColor"
                  />
                </svg>
              </div>
              <h2 className="otv-sc-page-title" style={{ marginTop: 'var(--od-space-4)' }}>{BRAND.displayName} Studio</h2>
              <p className="otv-sc-page-desc">
                {isZh
                  ? 'OpenDesign 无限画布 AI 短剧、漫剧与影视创作工作室'
                  : 'Infinite-canvas AI short drama, motion comic & film production studio by OpenDesign'}
              </p>
              {version && <span className="otv-sc-pill">v{version}</span>}
              {canCheckUpdates && <UpdateStatusLine />}
              {updateReady && (
                <div className="otv-sc-row" data-testid="settings-update-ready" role="status">
                  <span className="otv-sc-row-label">{readyText.status(updateReady.version)}</span>
                  <Button
                    type="button" variant="primary" size="sm"
                    data-testid="settings-update-restart"
                    disabled={restartingUpdate}
                    aria-busy={restartingUpdate}
                    onClick={() => void restartUpdate(updateReady.version)}
                  >
                    {readyText.restart}
                  </Button>
                </div>
              )}
              {canCheckUpdates && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={checkingUpdates}
                  aria-busy={checkingUpdates}
                  onClick={checkForUpdates}
                >
                  {checkingUpdates
                    ? (isZh ? '检查中…' : 'Checking…')
                    : (isZh ? '检查更新' : 'Check for Updates')}
                </Button>
              )}
            </div>
          </div>

          <div className="otv-sc-card">
            <div className="otv-sc-row">
              <span className="otv-sc-row-label">{isZh ? '运行时环境' : 'Runtime'}</span>
              <span className="otv-sc-row-desc" style={{ fontFamily: 'var(--otv-font-mono)' }}>
                Local Node + ReactFlow + FFmpeg + MCP
              </span>
            </div>
            <div className="otv-sc-row">
              <span className="otv-sc-row-label">{isZh ? '开源协议' : 'License'}</span>
              <span className="otv-sc-row-desc">Apache License 2.0</span>
            </div>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="otv-sc" data-testid="settings-modal">
      {settingsCss && <LazyStyle id="settings-center" css={settingsCss} />}
      <SettingsNavRail
        windowsUpdates={canCheckUpdates && host.platform === 'win32'}
        section={section}
        onSelectSection={setSettingsSection}
        onClose={closeSettings}
      />

      {/* Main Content Area */}
      <main className="otv-sc-main">
        {keychainLocked && (
          <div className="otv-sc-row otv-sc-keychain-alert" role="alert">
            <span>{t.settings.credentialStore[host.platform]}</span>
            <Button variant="secondary" size="sm" type="button"
              onClick={() => void Promise.all([refreshProviders(), refreshAccount(true)])}>
              <span>{isZh ? '重试' : 'Retry'}</span>
            </Button>
          </div>
        )}
        {renderMainContent()}
      </main>
    </div>
  );
}

import { use, useState } from 'react';
import RiBuilding2Line from 'open-design-ui/icons/building-2-line';
import RiLoginBoxLine from 'open-design-ui/icons/login-box-line';
import RiLogoutBoxRLine from 'open-design-ui/icons/logout-box-r-line';
import RiRefreshLine from 'open-design-ui/icons/refresh-line';
import RiSettings3Line from 'open-design-ui/icons/settings-3-line';
import RiUser3Line from 'open-design-ui/icons/user-3-line';
import RiVipDiamondLine from 'open-design-ui/icons/vip-diamond-line';
import { Avatar } from 'open-design-ui/avatar';
import { Button } from 'open-design-ui/button';
import { Divider } from 'open-design-ui/divider';
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from 'open-design-ui/popover';
import { pricingLabels } from '../../i18n/pricing';
import { PortalContainer } from '../../productRoot';
import { showAccountAction, showPricing, useAppStore } from '../../store/useAppStore';
import { trackUiClick } from '../../tracking/tracert';
import { useElementViewed } from '../../tracking/useElementViewed';
import { useI18n } from '../../store/useI18n';
import {
  formatCompactUsd,
  formatPlanTierLabel,
  formatUsd,
  formatWorkspaceOptionLabel,
  formatWorkspaceScope,
} from '../../utils/accountBilling';
import { canOpenPricingPage } from '../billing/Billing';
import { ConfirmBillingWorkspace } from '../common/ConfirmBillingWorkspace';
import { HostedBillingSummary } from '../common/HostedBillingSummary';
import { SelectDropdown } from '../common/SelectDropdown';
import { TvUserAvatar } from './TvUserAvatar';
import './global-account-menu.css';

export function GlobalAccountMenu() {
  const t = useI18n();
  const locale = useAppStore((s) => s.locale);
  const project = useAppStore((s) => s.getActiveProject());
  const accountStatus = useAppStore((s) => s.accountStatus);
  const accountAction = useAppStore(showAccountAction);
  const pricing = useAppStore(showPricing);
  const standalone = useAppStore((s) => s.standalone);
  const openPricingPage = useAppStore((s) => s.openPricingPage);
  const showWallet = pricing && canOpenPricingPage(standalone);
  const pricingLabel = showWallet ? pricingLabels[locale] : t.workspace.openMembership;
  const hostBalance = useAppStore((s) => (!s.standalone && s.billing.available ? s.billing.balance : null));
  const openModal = useAppStore((s) => s.openModal);
  const refreshAccount = useAppStore((s) => s.refreshAccount);
  const selectOpenDesignWorkspace = useAppStore((s) => s.selectOpenDesignWorkspace);
  const loginOpenDesign = useAppStore((s) => s.loginOpenDesign);
  const logoutOpenDesign = useAppStore((s) => s.logoutOpenDesign);
  const pushToast = useAppStore((s) => s.pushToast);
  const portalContainer = use(PortalContainer);

  const [menuOpen, setMenuOpen] = useState(false);
  const [billingBusy, setBillingBusy] = useState(false);

  useElementViewed(
    menuOpen,
    menuOpen ? `canvas_header:billing:${project?.id ?? 'global'}` : null,
    'canvas_header',
    'billing_popover',
    project?.id ? { work_id: project.id } : undefined,
  );

  const isZh = locale === 'zh-CN';
  const scope = formatWorkspaceScope(accountStatus, isZh);
  const planLabel = formatPlanTierLabel(accountStatus?.plan ?? accountStatus?.billing?.planTier, isZh);
  const cloudBilling = standalone ? accountStatus?.billing : undefined;
  const workspaces = accountStatus?.workspaces ?? [];
  const activeWorkspaceId =
    accountStatus?.workspaceId ??
    accountStatus?.activeWorkspace?.workspaceId ??
    workspaces[0]?.workspaceId ??
    '';
  const projectSpendUsd = project?.totalCostUsd ?? 0;

  const avatarSeed =
    accountStatus?.displayName ||
    accountStatus?.email ||
    accountStatus?.userId ||
    'opendesign-user';
  const avatarUrl =
    (accountStatus as { avatarUrl?: string | null } | null)?.avatarUrl ?? null;

  const triggerTitle =
    accountStatus?.signedIn && hostBalance
      ? `${accountStatus.email ?? accountStatus.displayName ?? t.app.signedIn} · ${hostBalance}`
      : accountStatus?.signedIn && cloudBilling
        ? t.workspace.cloudBalanceTooltip(
            scope.kindLabel,
            scope.displayName,
            formatUsd(cloudBilling.balanceUsd),
            formatUsd(projectSpendUsd),
          )
        : t.workspace.projectSpendTooltip(formatUsd(projectSpendUsd));

  const triggerAria =
    accountStatus?.signedIn && hostBalance
      ? `${t.workspace.accountMenu} · ${hostBalance}`
      : accountStatus?.signedIn && cloudBilling
        ? t.workspace.inspectCloudBalance
        : t.workspace.inspectProjectSpend;

  const openMembership = () => {
    setMenuOpen(false);
    if (showWallet) return openPricingPage('canvas_header_pricing');
    trackUiClick('canvas_header', 'open_pricing', {
      hook_id: 'canvas_header_pricing',
      nav_target: standalone ? 'settings' : 'modal',
      ...(project ? { work_id: project.id } : {}),
    });
    openModal(
      standalone ? 'settings' : 'pricing',
      standalone ? 'account' : undefined,
      'canvas_header_pricing',
    );
  };

  return (
    <div className="otv-row1-account-group" data-testid="global-account-menu">
      {(!standalone || pricing) && <Button
        type="button"
        variant="ghost"
        size="xs"
        className="otv-row1-membership-btn"
        icon={<RiVipDiamondLine size={13} aria-hidden="true" />}
        onClick={openMembership}
        disabled={!pricing}
        title={pricing ? pricingLabel : t.app.hostBillingUnavailable}
        aria-label={pricingLabel}
        data-testid="open-pricing-btn"
      >
        <span className="otv-row1-btn-label">{pricingLabel}</span>
      </Button>}

      {!accountStatus?.signedIn && (
        <Button
          type="button"
          variant="secondary"
          size="xs"
          className="otv-row1-signin-btn"
          icon={<RiLoginBoxLine size={12} aria-hidden="true" />}
          disabled={!accountAction}
          title={accountAction ? t.workspace.signInShort : t.app.hostSignInUnavailable}
          aria-label={t.workspace.signInShort}
          data-testid="canvas-header-signin-btn"
          onClick={() => void loginOpenDesign({ hookId: 'canvas_avatar_signin' })}
        >
          <span className="otv-row1-btn-label">{t.workspace.signInShort}</span>
        </Button>
      )}

      <Popover
        open={menuOpen}
        onOpenChange={(nextOpen) => {
          if (nextOpen) {
            trackUiClick('canvas_header', 'open_billing', {
              ...(project ? { work_id: project.id } : {}),
            });
          }
          setMenuOpen(nextOpen);
        }}
      >
        <PopoverTrigger
          render={
            <Button
              type="button"
              variant="plain"
              className="otv-row1-account-pill"
              data-testid="canvas-cost-pill"
              title={triggerTitle}
              aria-label={triggerAria}
            >
              {accountStatus?.signedIn ? (
                <TvUserAvatar
                  size={20}
                  tone="self"
                  seed={avatarSeed}
                  src={avatarUrl}
                  data-icon-tooltip={t.workspace.accountMenu}
                  aria-label={t.workspace.accountMenu}
                />
              ) : (
                <Avatar
                  size={20}
                  variant="neutral"
                  icon={<RiUser3Line size={12} />}
                  data-icon-tooltip={t.workspace.accountMenu}
                  aria-label={t.workspace.accountMenu}
                />
              )}
              {accountStatus?.signedIn && hostBalance ? (
                <span className="otv-row1-cost-amount">{hostBalance}</span>
              ) : accountStatus?.signedIn && cloudBilling ? (
                <>
                  {scope.isTeam && <span className="otv-row1-team-name">{scope.shortBadge}</span>}
                  <span className="otv-row1-cost-amount">
                    {formatCompactUsd(cloudBilling.balanceUsd)}
                  </span>
                </>
              ) : (
                <span className="otv-row1-cost-amount otv-row1-btn-label">
                  {formatUsd(projectSpendUsd)}
                </span>
              )}
            </Button>
          }
        />
        <PopoverContent
          placement="bottom-end"
          arrow={false}
          sideOffset={6}
          container={portalContainer}
          positionerClassName="otv-od-positioner"
          className="otv-popover otv-row1-billing-popover"
          data-testid="canvas-billing-popover"
        >
          <div className="otv-row1-account-summary">
            <div className="otv-row1-billing-head">
              <div className="otv-row1-billing-title-group">
                <PopoverTitle className="otv-row1-account-name">
                  {accountStatus?.signedIn
                    ? accountStatus.displayName || accountStatus.email
                    : t.app.byokMode}
                </PopoverTitle>
                {planLabel && <span className="otv-badge">{planLabel}</span>}
              </div>
              {standalone && accountStatus?.signedIn && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={billingBusy}
                  data-testid="canvas-refresh-balance-btn"
                  title={t.workspace.refreshBalance}
                  aria-label={t.workspace.refreshBalance}
                  icon={<RiRefreshLine size={12} aria-hidden="true" />}
                  onClick={async () => {
                    trackUiClick('canvas_header', 'refresh_balance', {
                      ...(project ? { work_id: project.id } : {}),
                    });
                    setBillingBusy(true);
                    await refreshAccount(true);
                    setBillingBusy(false);
                  }}
                />
              )}
            </div>
            <div className="otv-subtle otv-row1-billing-meta">
              {accountStatus?.signedIn ? accountStatus.email : 'AtlasCloud / Local Keys'}
            </div>
          </div>

          {!standalone && accountStatus?.signedIn && (
            <HostedBillingSummary balanceTestId="canvas-popover-cloud-balance" />
          )}

          {standalone && accountStatus?.signedIn && (
            <div className="otv-row1-billing-card">
              <div className="otv-row1-billing-head">
                <span
                  className={scope.isTeam ? 'otv-badge otv-badge-accent' : 'otv-badge'}
                  data-testid="canvas-popover-workspace-badge"
                >
                  <RiBuilding2Line size={11} aria-hidden="true" />
                  <span className="otv-tab-label" title={scope.displayName}>
                    {scope.isTeam
                      ? `${t.workspace.teamPrefix} · ${scope.displayName}`
                      : scope.kindLabel}
                  </span>
                </span>
                <span
                  data-testid="canvas-popover-cloud-balance"
                  className="otv-row1-billing-balance"
                >
                  {cloudBilling ? formatUsd(cloudBilling.balanceUsd) : '—'}
                </span>
              </div>
              <div className="otv-subtle otv-row1-billing-meta">
                {accountStatus.workspaceConfirmationRequired ? (
                  <ConfirmBillingWorkspace disabled={billingBusy} />
                ) : cloudBilling ? (
                  cloudBilling.subscriptionCreditsUsd !== undefined ||
                  cloudBilling.rechargeCreditsUsd !== undefined ? (
                    t.workspace.creditsBreakdown(
                      formatUsd(cloudBilling.subscriptionCreditsUsd ?? 0),
                      formatUsd(cloudBilling.rechargeCreditsUsd ?? 0),
                    )
                  ) : (
                    t.workspace.billedToWorkspace(scope.kindLabel, scope.displayName)
                  )
                ) : (
                  t.workspace.cloudBalanceUnavailable
                )}
              </div>

              {workspaces.length > 1 && (
                <SelectDropdown
                  size="md"
                  placement="bottom-start"
                  disabled={billingBusy}
                  value={activeWorkspaceId}
                  testId="canvas-workspace-select"
                  ariaLabel={t.workspace.switchWorkspace}
                  onValueChange={async (nextWorkspaceId) => {
                    if (!nextWorkspaceId || nextWorkspaceId === activeWorkspaceId) return;
                    trackUiClick('canvas_header', 'switch_workspace', {
                      ...(project ? { work_id: project.id } : {}),
                    });
                    setBillingBusy(true);
                    const updated = await selectOpenDesignWorkspace(nextWorkspaceId);
                    setBillingBusy(false);
                    if (updated) {
                      const nextScope = formatWorkspaceScope(updated, isZh);
                      const balText = updated.billing
                        ? ` (${formatUsd(updated.billing.balanceUsd)})`
                        : '';
                      pushToast(
                        t.workspace.switchedWorkspaceToast(
                          nextScope.kindLabel,
                          nextScope.displayName,
                          balText,
                        ),
                        'success',
                      );
                    }
                  }}
                  options={workspaces.map((ws) => ({
                    value: ws.workspaceId,
                    label: formatWorkspaceOptionLabel(ws, isZh),
                  }))}
                />
              )}
            </div>
          )}

          <div className="otv-row1-spend-block">
            <div className="otv-row1-billing-head">
              <span className="otv-row1-spend-label">{t.workspace.projectSpendLabel}</span>
              <span data-testid="canvas-popover-project-spend" className="otv-row1-spend-value">
                {formatUsd(projectSpendUsd)}
              </span>
            </div>
            <span className="otv-subtle otv-row1-billing-meta">{t.workspace.projectSpendHint}</span>
          </div>

          <div className="otv-row1-billing-actions">
            <Button
              type="button"
              variant="secondary"
              size="md"
              className="otv-row1-billing-action-btn"
              onClick={() => {
                setMenuOpen(false);
                trackUiClick('canvas_header', 'open_usage_settings', {
                  ...(project ? { work_id: project.id } : {}),
                });
                openModal('settings', 'usage');
              }}
            >
              <span>{t.workspace.usageAndBilling}</span>
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="md"
              className="otv-row1-billing-action-btn"
              onClick={() => {
                setMenuOpen(false);
                trackUiClick('canvas_header', 'open_account_settings', {
                  ...(project ? { work_id: project.id } : {}),
                });
                openModal('settings', 'account');
              }}
            >
              <span>{t.workspace.accountShort}</span>
            </Button>
          </div>

          <Divider hairline="subtle" />

          <div className="otv-row1-account-links">
            <Button
              type="button"
              variant="plain"
              className="otv-nav-item"
              onClick={() => {
                setMenuOpen(false);
                trackUiClick('canvas_header', 'open_budget_models', {
                  ...(project ? { work_id: project.id } : {}),
                  trigger: 'account_menu',
                });
                openModal('settings', 'models');
              }}
            >
              <RiSettings3Line size={14} aria-hidden="true" />
              <span>{t.app.settings}</span>
            </Button>
            {accountAction &&
              (accountStatus?.signedIn ? (
                <Button
                  type="button"
                  variant="plain"
                  className="otv-nav-item"
                  onClick={() => {
                    setMenuOpen(false);
                    void logoutOpenDesign();
                  }}
                >
                  <RiLogoutBoxRLine size={14} aria-hidden="true" />
                  <span>{t.app.signOut}</span>
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="plain"
                  data-testid="canvas-menu-signin-btn"
                  className="otv-nav-item"
                  onClick={() => {
                    setMenuOpen(false);
                    void loginOpenDesign({ hookId: 'canvas_avatar_signin' });
                  }}
                >
                  <RiLoginBoxLine size={14} aria-hidden="true" />
                  <span>{t.app.signIn}</span>
                </Button>
              ))}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}

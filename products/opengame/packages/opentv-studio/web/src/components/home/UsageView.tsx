import { useEffect, useMemo, useState } from 'react';
import RiArrowDownSLine from 'open-design-ui/icons/arrow-down-s-line';
import RiArrowRightLine from 'open-design-ui/icons/arrow-right-line';
import RiArrowRightSLine from 'open-design-ui/icons/arrow-right-s-line';
import RiArrowUpSLine from 'open-design-ui/icons/arrow-up-s-line';
import RiBuilding2Line from 'open-design-ui/icons/building-2-line';
import RiRefreshLine from 'open-design-ui/icons/refresh-line';
import RiSearchLine from 'open-design-ui/icons/search-line';
import RiVipCrown2Line from 'open-design-ui/icons/vip-crown-2-line';
import RiVipDiamondLine from 'open-design-ui/icons/vip-diamond-line';
import RiWallet3Line from 'open-design-ui/icons/wallet-3-line';
import { useNavigate } from 'react-router';
import type { UsageAnalyticsSummary, UsageCostSources } from '@shared/types';
import { buildWorkspacePath } from '../../router/paths';
import { showPricing, planLabel as selectPlan, useAppStore } from '../../store/useAppStore';
import { useI18n } from '../../store/useI18n';
import { trackUiClick } from '../../tracking/tracert';
import { selectUsageProjects } from '../../utils/usageProjectList';
import { Button } from 'open-design-ui/button';
import { Checkbox } from 'open-design-ui/checkbox';
import { Input } from 'open-design-ui/input';
import { HostedBillingSummary } from '../common/HostedBillingSummary';
import { LazyStyle } from '../common/LazyStyle';
import { SelectDropdown } from '../common/SelectDropdown';
import usageProjectListCss from './usage-project-list.css?inline';
import {
  formatPlanTierLabel,
  pendingPlanLabel,
  formatUsd,
  formatWorkspaceOptionLabel,
  formatWorkspaceScope,
} from '../../utils/accountBilling';
import {
  aggregateUsageModels,
  buildUsageModelLookup,
} from '../../utils/usageModelDisplay';

const MODALITY_VIZ_COLORS = [
  'var(--otv-viz-1)',
  'var(--otv-viz-2)',
  'var(--otv-viz-3)',
  'var(--otv-viz-4)',
];

const localUsd = new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', minimumFractionDigits: 4, maximumFractionDigits: 6,
});

function localCost(cost: number, sources: UsageCostSources) {
  if (!cost && sources.unknownCostCount && sources.settledCostUsd === undefined) return '—';
  return localUsd.format(cost);
}

function costDetails(sources: UsageCostSources, total: number, isZh: boolean) {
  const { settledCostUsd, unknownCostCount } = sources;
  const parts: string[] = [];
  if (settledCostUsd !== undefined) {
    parts.push(`${isZh ? '已结算' : 'Settled'} ${localUsd.format(settledCostUsd)}`);
    const estimate = Number((total - settledCostUsd).toFixed(6));
    if (estimate > 0) parts.push(`${isZh ? '预估' : 'Estimated'} ${localUsd.format(estimate)}`);
  }
  if (unknownCostCount) {
    parts.push(isZh ? `${unknownCostCount} 次费用未知` : `Unknown cost for ${unknownCostCount} ${unknownCostCount === 1 ? 'run' : 'runs'}`);
  }
  return parts.join(' · ');
}

function formatModalityLabel(mod: string, isZh: boolean): string {
  switch (mod.toLowerCase()) {
    case 'video':
      return isZh ? '视频生成' : 'Video';
    case 'image':
      return isZh ? '图片生成' : 'Image';
    case 'audio':
      return isZh ? '音频与配音' : 'Audio';
    case 'text':
      return isZh ? '剧本与对话' : 'Text';
    case '3d':
      return isZh ? '3D 生成' : '3D';
    default:
      return mod;
  }
}

export function UsageView({ embedded = false }: { embedded?: boolean }) {
  const t = useI18n();
  const navigate = useNavigate();
  const locale = useAppStore((s) => s.locale);
  const isZh = locale === 'zh-CN';
  const usageAnalytics = useAppStore((s) => s.usageAnalytics);
  const accountStatus = useAppStore((s) => s.accountStatus);
  const projects = useAppStore((s) => s.projects);
  const models = useAppStore((s) => s.models);
  const refreshUsageAnalytics = useAppStore((s) => s.refreshUsageAnalytics);
  const refreshAccount = useAppStore((s) => s.refreshAccount);
  const selectOpenDesignWorkspace = useAppStore((s) => s.selectOpenDesignWorkspace);
  const pushToast = useAppStore((s) => s.pushToast);
  const openModal = useAppStore((s) => s.openModal);
  const [cloudBusy, setCloudBusy] = useState(false);

  useEffect(() => {
    void refreshUsageAnalytics();
  }, [refreshUsageAnalytics]);

  const modelLookup = useMemo(() => buildUsageModelLookup(models), [models]);

  const summary: UsageAnalyticsSummary = usageAnalytics ?? {
    totalCostUsd: projects.reduce((acc, p) => acc + (p.totalCostUsd ?? 0), 0),
    totalGenerations: 0,
    estimatedSeedanceBaselineUsd: 0,
    totalSavingsUsd: 0,
    savingsPercent: 0,
    byProject: projects.map((p) => ({
      projectId: p.id,
      projectName: p.name,
      costUsd: p.totalCostUsd ?? 0,
      generations: 0,
    })),
    byModality: {},
    byModel: [],
  };

  const modalityEntries = Object.entries(summary.byModality).sort(
    (a, b) => b[1].costUsd - a[1].costUsd,
  );
  const modalityTotalCost = modalityEntries.reduce((acc, [, s]) => acc + s.costUsd, 0);

  const [projectQuery, setProjectQuery] = useState('');
  const [hideZero, setHideZero] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const projectList = useMemo(
    () => selectUsageProjects(summary.byProject, { query: projectQuery, hideZero, expanded }),
    [summary.byProject, projectQuery, hideZero, expanded],
  );

  const aggregatedModels = useMemo(
    () => aggregateUsageModels(summary.byModel, summary.byModelModality, modelLookup, isZh),
    [summary.byModel, summary.byModelModality, modelLookup, isZh],
  );
  const topModels = aggregatedModels.slice(0, 10);
  const maxModelCost = topModels.reduce((m, r) => Math.max(m, r.costUsd), 0);

  const pricing = useAppStore(showPricing);
  const scope = formatWorkspaceScope(accountStatus, isZh);
  const planLabel = formatPlanTierLabel(accountStatus?.plan ?? accountStatus?.billing?.planTier, isZh);
  const billing = accountStatus?.billing;
  const workspaces = accountStatus?.workspaces ?? [];
  const activeWorkspaceId =
    accountStatus?.workspaceId ??
    accountStatus?.activeWorkspace?.workspaceId ??
    workspaces[0]?.workspaceId ??
    '';

  const plan = useAppStore(selectPlan);
  const standalone = useAppStore(s => s.standalone);
  const tierLabel = !standalone
    ? formatPlanTierLabel(plan, isZh) ?? t.app.memberCenter
    : !accountStatus
      ? pendingPlanLabel(isZh)
      : accountStatus.signedIn
        ? `${planLabel ? `OpenDesign ${planLabel}` : pendingPlanLabel(isZh)} · ${scope.shortBadge}`
        : isZh
          ? '开源本地版'
          : 'Local Studio';

  const showCloudBalance = standalone && accountStatus?.signedIn;
  const handleRefreshAll = async () => {
    setCloudBusy(true);
    try {
      await Promise.all([
        refreshUsageAnalytics(),
        accountStatus?.signedIn ? refreshAccount(true) : Promise.resolve(null),
      ]);
    } finally {
      setCloudBusy(false);
    }
  };

  return (
    <div className="otv-usage-root" data-testid="usage-view">
      {!embedded && (
        <div className="otv-page-header" data-testid="usage-page-header">
          <div className="otv-page-header-copy">
            <h1 className="otv-page-title">{t.usage.title}</h1>
            <p className="otv-page-subtitle">{t.usage.subtitle}</p>
          </div>
          <div className="otv-page-header-actions" data-testid="usage-header-actions">
            {pricing && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="otv-btn-gold"
                data-testid="usage-member-center-btn"
                icon={<RiVipDiamondLine size={14} aria-hidden="true" />}
                onClick={() => {
                  trackUiClick('usage', 'open_pricing', { hook_id: 'settings_usage_pricing' });
                  openModal('pricing', undefined, 'settings_usage_pricing');
                }}
              >
                <span>{t.app.memberCenter}</span>
              </Button>
            )}
            {!showCloudBalance && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                loading={cloudBusy}
                data-testid="usage-refresh-btn"
                icon={cloudBusy ? undefined : <RiRefreshLine size={14} aria-hidden="true" />}
                onClick={() => void handleRefreshAll()}
              >
                <span>{t.app.refresh}</span>
              </Button>
            )}
          </div>
        </div>
      )}

      {/* OpenDesign Cloud Workspace & Live Balance (Separate from Local Project Estimates) */}
      {!standalone && accountStatus?.signedIn && pricing && (
        <section className="otv-modality-panel" data-testid="usage-cloud-billing-card">
          <HostedBillingSummary balanceTestId="usage-cloud-balance" />
        </section>
      )}
      {showCloudBalance && (
        <section className="otv-modality-panel" data-testid="usage-cloud-billing-card">
          <div className="otv-section-head otv-usage-cloud-head">
            <div className="otv-usage-cloud-title">
              <h2 className="otv-section-title">
                <RiWallet3Line size={14} aria-hidden="true" />
                <span>{isZh ? 'OpenDesign 云端工作区与余额' : 'OpenDesign Cloud Workspace & Balance'}</span>
              </h2>
              <span className="otv-badge" data-testid="usage-workspace-badge" title={scope.displayName}>
                <RiBuilding2Line size={11} aria-hidden="true" />
                <span>{scope.kindLabel}</span>
              </span>
              {planLabel && <span className="otv-badge">{planLabel}</span>}
            </div>
            {workspaces.length > 0 && (
              <SelectDropdown
                size="sm"
                variant="outline"
                placement="bottom-end"
                disabled={cloudBusy}
                className="otv-usage-workspace-select"
                value={activeWorkspaceId}
                testId="usage-workspace-select"
                ariaLabel={isZh ? '切换计费工作区' : 'Switch billing workspace'}
                onValueChange={async (nextWorkspaceId) => {
                  if (!nextWorkspaceId || nextWorkspaceId === activeWorkspaceId) return;
                  setCloudBusy(true);
                  const updated = await selectOpenDesignWorkspace(nextWorkspaceId);
                  setCloudBusy(false);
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
            )}
          </div>

          <div className="otv-kpi-strip">
            <div className="otv-kpi-cell">
              <span className="otv-kpi-label">
                {scope.isTeam
                  ? isZh
                    ? `云端可用余额（${scope.displayName}）`
                    : `Cloud Balance (${scope.displayName})`
                  : isZh
                    ? '云端可用余额（个人空间）'
                    : 'Cloud Balance (Personal)'}
              </span>
              <div className="otv-usage-balance">
                <span className="otv-kpi-value" data-testid="usage-cloud-balance" aria-live="polite">
                  {billing ? formatUsd(billing.balanceUsd) : '—'}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  loading={cloudBusy}
                  data-testid="usage-refresh-cloud-btn"
                  aria-label={t.workspace.refreshBalance}
                  icon={<RiRefreshLine size={16} aria-hidden="true" />}
                  onClick={() => void handleRefreshAll()}
                />
              </div>
              <span className="otv-kpi-sub">
                {billing
                  ? isZh
                    ? 'OpenDesign 云端实时可用余额（独立于本地估算）'
                    : 'Live OpenDesign cloud balance (separate from local estimates)'
                  : accountStatus.billingSyncWarning
                    ? isZh
                      ? '云端余额暂未同步，请点击「刷新余额」重试'
                      : 'Balance sync failed — click Refresh balance'
                    : isZh
                      ? '点击「刷新余额」拉取实时额度'
                      : 'Click Refresh balance to sync live quota'}
              </span>
            </div>

            <div className="otv-kpi-cell">
              <span className="otv-kpi-label">
                {isZh ? '当前计费主体' : 'Active Billing Scope'}
              </span>
              <div className="otv-kpi-value" style={{ fontSize: 'var(--od-text-lg)' }}>
                {scope.displayName}
              </div>
              <span className="otv-kpi-sub">
                {scope.isTeam
                  ? isZh
                    ? `团队共享计费${accountStatus.workspaceRole ? ` · ${accountStatus.workspaceRole}` : ''}`
                    : `Team billing${accountStatus.workspaceRole ? ` · ${accountStatus.workspaceRole}` : ''}`
                  : isZh
                    ? `个人账号 · ${accountStatus.email ?? 'OpenDesign'}`
                    : `Personal · ${accountStatus.email ?? 'OpenDesign'}`}
              </span>
            </div>

            <div className="otv-kpi-cell">
              <span className="otv-kpi-label">
                {isZh ? '套餐与余额构成' : 'Plan & Balance Breakdown'}
              </span>
              <div className="otv-kpi-value" style={{ fontSize: 'var(--od-text-lg)' }}>
                {planLabel ?? pendingPlanLabel(isZh)}
              </div>
              <span className="otv-kpi-sub">
                {billing &&
                (billing.subscriptionCreditsUsd !== undefined ||
                  billing.rechargeCreditsUsd !== undefined)
                  ? isZh
                    ? `套餐 ${formatUsd(billing.subscriptionCreditsUsd ?? 0)} · 非订阅/充值 ${formatUsd(billing.rechargeCreditsUsd ?? 0)}`
                    : `Plan ${formatUsd(billing.subscriptionCreditsUsd ?? 0)} · Balance ${formatUsd(billing.rechargeCreditsUsd ?? 0)}`
                  : billing?.planStatus
                    ? isZh
                      ? `订阅状态：${billing.planStatus}${billing.billingInterval ? ` (${billing.billingInterval})` : ''}`
                      : `Status: ${billing.planStatus}${billing.billingInterval ? ` (${billing.billingInterval})` : ''}`
                    : isZh
                      ? '按当前所选工作区权限计费'
                      : 'Billed under active workspace permissions'}
              </span>
            </div>
          </div>
        </section>
      )}

      {/* Top Executive KPI Strip + Black-Card Savings Pass */}
      <div className="otv-usage-top-grid">
        <div className="otv-kpi-strip">
          <div className="otv-kpi-cell">
            <span className="otv-kpi-label">{t.usage.totalSpend}</span>
            <div className="otv-kpi-value" data-testid="usage-local-spend">
              {localCost(summary.totalCostUsd, summary)}
            </div>
            <span className="otv-kpi-sub">
              {usageAnalytics && (costDetails(summary, summary.totalCostUsd, isZh) || (isZh ? '暂无结算回执' : 'No settlement receipts'))}
            </span>
          </div>

          <div className="otv-kpi-cell">
            <span className="otv-kpi-label">{t.usage.totalGenerations}</span>
            <div className="otv-kpi-value">{summary.totalGenerations}</div>
            <span className="otv-kpi-sub">
              {isZh ? '多模态生成调用' : 'Total generation runs'}
            </span>
          </div>

          <div className="otv-kpi-cell">
            <span className="otv-kpi-label">{t.usage.seedanceBaseline}</span>
            <div className="otv-kpi-value">
              {localUsd.format(summary.estimatedSeedanceBaselineUsd)}
            </div>
            <span className="otv-kpi-sub">
              {isZh ? '旗舰基准同等用量' : 'Equivalent flagship cost'}
            </span>
          </div>
        </div>

        <div className="otv-savings-pass">
          <div className="otv-savings-pass-top">
            <span className="otv-member-eyebrow">
              <RiVipCrown2Line size={12} />
              <span>{t.usage.totalSavings}</span>
            </span>
            <span className="otv-savings-pass-pct">
              {summary.savingsPercent.toFixed(1)}%
            </span>
          </div>

          <div className="otv-savings-pass-value-row">
            <span className="otv-savings-pass-value">
              {localUsd.format(summary.totalSavingsUsd)}
            </span>
          </div>

          <div className="otv-savings-pass-foot">
            <span>{tierLabel}</span>
            {pricing && (<Button variant="plain"
              type="button"
              className="otv-savings-pass-link"
              onClick={() => {
                trackUiClick('usage', 'open_pricing', { hook_id: 'settings_usage_pricing' });
                openModal('pricing', undefined, 'settings_usage_pricing');
              }}
            >
              <span>{isZh ? '查看会员权益' : 'View privileges'}</span>
              <RiArrowRightLine size={12} />
            </Button>)}
          </div>
        </div>
      </div>

      {/* Modality Distribution — Segmented Proportion Bar + Clean Legend */}
      <section className="otv-modality-panel">
        <div className="otv-section-head">
          <h2 className="otv-section-title">{t.usage.byModality}</h2>
          {modalityEntries.length > 0 && (
            <span className="otv-section-meta">
              {isZh
                ? `共 ${modalityEntries.length} 类创作模态`
                : `${modalityEntries.length} creative modalities`}
            </span>
          )}
        </div>

        {modalityEntries.length === 0 ? (
          <div className="otv-muted" style={{ fontSize: 'var(--od-text-sm)' }}>{t.usage.noData}</div>
        ) : (
          <>
            <div className="otv-modality-track" aria-hidden="true">
              {modalityEntries.map(([mod, stats], idx) => {
                const share =
                  modalityTotalCost > 0
                    ? Math.max((stats.costUsd / modalityTotalCost) * 100, 1.5)
                    : 100 / modalityEntries.length;
                return (
                  <div
                    key={mod}
                    className="otv-modality-seg"
                    style={{
                      flexGrow: share,
                      background: MODALITY_VIZ_COLORS[idx % MODALITY_VIZ_COLORS.length],
                    }}
                  />
                );
              })}
            </div>

            <div className="otv-modality-legend">
              {modalityEntries.map(([mod, stats], idx) => {
                const details = costDetails(stats, stats.costUsd, isZh);
                const pct =
                  modalityTotalCost > 0
                    ? ((stats.costUsd / modalityTotalCost) * 100).toFixed(1)
                    : '0.0';
                return (
                  <div key={mod} className="otv-modality-item">
                    <div className="otv-modality-item-head">
                      <span
                        className="otv-modality-dot"
                        style={{
                          background: MODALITY_VIZ_COLORS[idx % MODALITY_VIZ_COLORS.length],
                        }}
                      />
                      <span>{formatModalityLabel(mod, isZh)}</span>
                    </div>
                    <div className="otv-modality-item-val">
                      {localCost(stats.costUsd, stats)}
                    </div>
                    <div className="otv-modality-item-meta">
                      {isZh ? `${stats.count} 次 · ${pct}%` : `${stats.count} runs · ${pct}%`}
                    </div>
                    {details && <div className="otv-modality-item-meta">{details}</div>}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </section>

      {/* Hairline-Divided Spend Ledgers */}
      <div className="otv-grid-2">
        <section className="otv-ledger-panel" aria-label={t.usage.byProject}>
          <div className="otv-section-head">
            <h2 className="otv-section-title">{t.usage.byProject}</h2>
            {projectList.canExpand ? (
              <Button
                variant="ghost"
                size="xs"
                type="button"
                aria-expanded={expanded}
                onClick={() => setExpanded(value => !value)}
              >
                {expanded
                  ? t.usage.collapseProjects
                  : t.usage.showAllProjects.replace('{count}', String(projectList.count))}
                {expanded ? <RiArrowUpSLine aria-hidden="true" /> : <RiArrowDownSLine aria-hidden="true" />}
              </Button>
            ) : !projectList.onlyZeroCost && (
              <span className="otv-section-meta">
                {projectList.count === 1
                  ? t.usage.oneProject
                  : t.usage.projectCount.replace('{count}', String(projectList.count))}
              </span>
            )}
          </div>

          {summary.byProject.length > 0 && (
            <div className="otv-filter-bar otv-usage-project-filters">
              <Input
                type="search"
                className="otv-usage-project-search"
                prefix={<RiSearchLine size={14} className="otv-subtle" aria-hidden="true" />}
                aria-label={t.usage.searchProjects}
                placeholder={t.usage.searchProjects}
                value={projectQuery}
                onChange={event => {
                  setProjectQuery(event.target.value);
                  setExpanded(false);
                }}
              />
              <Checkbox
                checked={hideZero}
                onChange={event => {
                  setHideZero(event.target.checked);
                  setExpanded(false);
                }}
              >
                {t.usage.hideZeroCost}
              </Checkbox>
            </div>
          )}

          {projectList.rows.length === 0 ? (
            <div className="otv-muted" role="status" style={{ fontSize: 'var(--od-text-sm)' }}>
              {!summary.byProject.length
                ? t.usage.noData
                : projectList.onlyZeroCost ? t.usage.zeroCostHidden : t.home.noMatches}
            </div>
          ) : (
            <div className="otv-ledger-list">
              {projectList.rows.map((row) => {
                const details = costDetails(row, row.costUsd, isZh);
                const ratio = projectList.maxCost > 0 ? (row.costUsd / projectList.maxCost) * 100 : 0;
                return (
                  <Button variant="plain"
                    key={row.projectId}
                    type="button"
                    className="otv-ledger-row otv-ledger-row--interactive"
                    onClick={() => {
                      const proj = projects.find((p) => p.id === row.projectId);
                      void navigate(
                        buildWorkspacePath(
                          row.projectId,
                          'canvas',
                          proj?.activeCanvasId ?? proj?.canvases?.[0]?.id,
                        ),
                      );
                    }}
                  >
                    <div className="otv-ledger-main">
                      <span className="otv-ledger-title" title={row.projectName}>{row.projectName}</span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--od-space-10)' }}>
                        <span className="otv-ledger-sub">
                          {row.generations === 1
                            ? t.usage.oneRun
                            : t.usage.runCount.replace('{count}', String(row.generations))}
                        </span>
                        {ratio > 0 && (
                          <span className="otv-ledger-bar-track" aria-hidden="true">
                            <span
                              className="otv-ledger-bar-fill"
                              style={{ width: `${Math.max(ratio, 4)}%`, display: 'block' }}
                            />
                          </span>
                        )}
                      </div>
                      {details && <span className="otv-kpi-sub">{details}</span>}
                    </div>
                    <div className="otv-ledger-right">
                      <span className="otv-ledger-cost">{localCost(row.costUsd, row)}</span>
                      <RiArrowRightSLine size={14} className="otv-ledger-chevron" />
                    </div>
                  </Button>
                );
              })}
            </div>
          )}
        </section>

        <section className="otv-ledger-panel">
          <div className="otv-section-head">
            <h2 className="otv-section-title">{t.usage.byModel}</h2>
            <span className="otv-section-meta">
              {isZh ? '按预估成本排序' : 'Ranked by estimated cost'}
            </span>
          </div>

          {topModels.length === 0 ? (
            <div className="otv-muted" style={{ fontSize: 'var(--od-text-sm)' }}>{t.usage.noData}</div>
          ) : (
            <div className="otv-ledger-list">
              {topModels.map((m) => {
                const details = costDetails(m, m.costUsd, isZh);
                const ratio = maxModelCost > 0 ? (m.costUsd / maxModelCost) * 100 : 0;
                return (
                  <div key={m.key} className="otv-ledger-row" title={m.modelIds.join(', ')}>
                    <div className="otv-ledger-main">
                      <span className="otv-ledger-title">{m.friendlyName}</span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--od-space-10)' }}>
                        <span className="otv-ledger-sub">{m.categoryHint}</span>
                        {ratio > 0 && (
                          <span className="otv-ledger-bar-track" aria-hidden="true">
                            <span
                              className="otv-ledger-bar-fill"
                              style={{ width: `${Math.max(ratio, 4)}%`, display: 'block' }}
                            />
                          </span>
                        )}
                      </div>
                      {details && <span className="otv-kpi-sub">{details}</span>}
                    </div>
                    <div className="otv-ledger-right">
                      <span className="otv-ledger-count">
                        {isZh ? `${m.count} 次` : `${m.count}x`}
                      </span>
                      <span className="otv-ledger-cost">{localCost(m.costUsd, m)}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
      <LazyStyle id="usage-project-list" css={usageProjectListCss} />
    </div>
  );
}

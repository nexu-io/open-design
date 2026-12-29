import { planLabel, useAppStore } from '../../store/useAppStore';
import { useI18n } from '../../store/useI18n';
import { formatPlanTierLabel } from '../../utils/accountBilling';

// billing@1 supplies display text. It need not represent USD or a vela workspace.
export function HostedBillingSummary({ balanceTestId }: { balanceTestId: string }) {
  const t = useI18n();
  const workspace = useAppStore(s => s.accountStatus?.workspaceName);
  const billing = useAppStore(s => s.billing);
  const plan = useAppStore(planLabel);
  const isZh = useAppStore(s => s.locale === 'zh-CN');
  if (!billing.available) return null;
  return (
    <div className="otv-kpi-strip">
      <div className="otv-kpi-cell">
        <span className="otv-kpi-label">{workspace || (isZh ? '套餐方案' : 'Plan')}</span>
        <div className="otv-kpi-value">{formatPlanTierLabel(plan, isZh) ?? '—'}</div>
      </div>
      <div className="otv-kpi-cell">
        <span className="otv-kpi-label">{t.app.balance}</span>
        <div className="otv-kpi-value" data-testid={balanceTestId}>{billing.balance || '—'}</div>
      </div>
    </div>
  );
}

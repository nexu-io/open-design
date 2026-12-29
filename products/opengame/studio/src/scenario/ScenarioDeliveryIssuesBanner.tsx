import { Button } from 'open-design-ui/button';
import { scenarioDeliveryIssues } from '../../../shared/scenario-delivery';
import type { ScenarioBundleReceipt, ScenarioRun } from '../../../shared/scenario-runs';
import type { ScenarioDefinition } from '../../../shared/scenarios';
import { useI18n } from '../i18n/I18n';

const ISSUE_STATE_LABELS: Record<string, string> = {
  failed: 'Failed',
  cancelled: 'Cancelled',
  pending: 'In progress',
  missing: 'missing',
  review: 'Needs verification',
};

export function ScenarioDeliveryIssuesBanner({
  run,
  scenario,
  exportReport,
  onOpenStep,
}: {
  run: ScenarioRun;
  scenario: ScenarioDefinition;
  exportReport: { runId: string; bundle: ScenarioBundleReceipt } | null;
  onOpenStep: (stepId: string) => void;
}) {
  const { t } = useI18n();
  const report = exportReport?.runId === run.id ? exportReport.bundle : null;
  const issues = report?.issues
    ?? scenarioDeliveryIssues(run, scenario).filter(
      issue => issue.state === 'failed' || issue.state === 'cancelled' || issue.state === 'review',
    );
  if (!issues.length && !report?.partial) return null;
  return (
    <section className="om-step-inline-error" role="alert" aria-label={t('Workflow failures and delivery status')}>
      <strong>
        {report?.partial
          ? t('Partial export: this is not a complete kit')
          : t('Some workflow steps did not succeed')}
      </strong>
      {issues.map(issue => (
        <div key={issue.stepId}>
          <span>
            {t(issue.title)} · {t(ISSUE_STATE_LABELS[issue.state] ?? issue.state)}
            {issue.message ? ` · ${issue.message}` : ''}
          </span>
          <Button variant="plain" size="sm" onClick={() => onOpenStep(issue.stepId)}>
            {t('Open step')}
          </Button>
        </div>
      ))}
    </section>
  );
}

import { useMemo } from 'react';
import { Button } from 'open-design-ui/button';
import { RiArrowDownSLine, RiCheckLine } from 'open-design-ui/icons';
import { describeSuperAgentApproval, type SuperAgentApproval } from '../../../shared/super-agent';
import { sanitizeSnakeEnum } from '../../../tracking/v2/contract.ts';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { isLocalMcpApprovalId } from '../local-agent/localAgentProjection';
import { useLocalAgentCopy } from '../local-agent/useLocalAgentCopy';
import { trackV2ElementClicked } from '../motion/trackingV2';

function approvalKindIcon(kind: SuperAgentApproval['kind']): string {
  switch (kind) {
    case 'command':
      return 'terminal-box-fill';
    case 'file':
      return 'file-code-line';
    case 'generation':
      return 'sparkling-line';
    default:
      return 'shield-check-line';
  }
}

export function ApprovalCard({
  approval,
  sending,
  onApprove,
}: {
  approval: SuperAgentApproval;
  sending: boolean;
  onApprove: (approvalId: string, accepted: boolean, alwaysAllow?: boolean) => void;
}) {
  const { t } = useI18n();
  const { t: tLocal } = useLocalAgentCopy();
  const isLocalMcp = isLocalMcpApprovalId(approval.id);
  const tr = isLocalMcp ? tLocal : t;
  const display = useMemo(() => describeSuperAgentApproval(approval), [approval]);
  const heading = display.headingFallback ? tr(display.headingFallback) : tr(display.headingKey);
  const summaryText = display.summaryText ? tr(display.summaryText) : tr(display.summaryKey, display.summaryVars);
  const approveLabel = isLocalMcp ? tLocal('Authorize & continue') : t('Approve');
  const declineLabel = isLocalMcp ? tLocal('Continue without MCP') : t('Decline');

  return (
    <section className="om-sa-approval" aria-label={heading}>
      <div className="om-sa-approval-head">
        <span className="om-sa-approval-icon" data-kind={approval.kind}>
          <RemixIcon name={approvalKindIcon(approval.kind)} size={17} />
        </span>
        <div className="om-sa-approval-copy">
          <div className="om-sa-approval-title-row">
            <h3 className="om-sa-approval-title">{heading}</h3>
            {display.target && (
              <span className="om-sa-approval-target" title={display.target}>
                {display.target}
              </span>
            )}
          </div>
          <p className="om-sa-approval-summary">{summaryText}</p>
        </div>
      </div>

      {display.technicalDetail && (
        <details className="om-sa-approval-details">
          <summary className="om-sa-approval-details-toggle">
            <span>{t('View details')}</span>
            <RiArrowDownSLine size={14} />
          </summary>
          <pre className="om-sa-approval-pre">{display.technicalDetail}</pre>
        </details>
      )}

      <div className="om-sa-approval-actions">
        <Button
          variant="plain"
          className="om-sa-approval-btn"
          data-primary
          disabled={sending}
          onClick={() => {
            if (!isLocalMcp) {
              trackV2ElementClicked(
                {
                  page: 'chat',
                  area: 'agent_approval',
                  element: 'approve_action',
                  option_value: sanitizeSnakeEnum(approval.kind),
                },
                { studio: 'super_agent' },
              );
            }
            onApprove(approval.id, true);
          }}
        >
          <RiCheckLine size={15} />
          <span>{approveLabel}</span>
        </Button>
        {!approval.singleUse && (
          <Button
            variant="plain"
            className="om-sa-approval-btn"
            disabled={sending}
            onClick={() => {
              trackV2ElementClicked(
                {
                  page: 'chat',
                  area: 'agent_approval',
                  element: 'always_allow_action',
                  option_value: sanitizeSnakeEnum(approval.kind),
                },
                { studio: 'super_agent' },
              );
              onApprove(approval.id, true, true);
            }}
          >
            <span>{t('Always allow')}</span>
          </Button>
        )}
        <Button
          variant="plain"
          className="om-sa-approval-btn"
          data-quiet
          disabled={sending}
          onClick={() => {
            if (!isLocalMcp) {
              trackV2ElementClicked(
                {
                  page: 'chat',
                  area: 'agent_approval',
                  element: 'reject_action',
                  option_value: sanitizeSnakeEnum(approval.kind),
                },
                { studio: 'super_agent' },
              );
            }
            onApprove(approval.id, false);
          }}
        >
          <span>{declineLabel}</span>
        </Button>
      </div>
    </section>
  );
}

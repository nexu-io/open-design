import type { PublishApprovalRequired } from './publish-approval.ts';

const elicitationKey = 'publish_approval';

export function publishApprovalMcpResult(value: unknown, capabilities: unknown) {
  if (!value || typeof value !== 'object' || (value as PublishApprovalRequired).code !== 'PUBLISH_APPROVAL_REQUIRED') return;
  const { approvalId, approvalUrl, message } = value as PublishApprovalRequired;
  const elicitation = (capabilities as { elicitation?: { url?: object } } | undefined)?.elicitation;
  if (elicitation?.url) {
    return {
      resultType: 'input_required' as const,
      inputRequests: {
        [elicitationKey]: {
          method: 'elicitation/create' as const,
          params: { mode: 'url' as const, url: approvalUrl, message: 'Review the publication request in Studio, then retry this call.' },
        },
      },
      requestState: approvalId,
    };
  }
  return {
    isError: true,
    content: [{ type: 'text' as const, text: message + '\n' + approvalUrl + '\nApproval ID: ' + approvalId }],
    structuredContent: value as PublishApprovalRequired,
  };
}

export function publishApprovalRetry(params: { requestState?: unknown; inputResponses?: unknown; droppedInputResponseKeys?: unknown }) {
  const responses = params.inputResponses as Record<string, { action?: string }> | undefined;
  const action = responses?.[elicitationKey]?.action;
  if (typeof params.requestState !== 'string') return;
  if (action === 'accept') return { approvalId: params.requestState };
  if (action === 'decline' || action === 'cancel') return { cancelled: true };
  if (Array.isArray(params.droppedInputResponseKeys) && params.droppedInputResponseKeys.includes(elicitationKey)) return { cancelled: true };
}

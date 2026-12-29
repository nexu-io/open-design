import type { HtmlPublishIntent, PublishApprovalRequired, PublishApprovals } from '../../../shared/publish-approval.ts';
import type { AuthContext } from '../../contracts/auth.ts';
import { CloudError } from '../../contracts/errors.ts';
import { cloudPublicationGate, cloudPublishIdentity } from '../publish-approval.ts';

export type HtmlApprovalRequest = HtmlPublishIntent['parameters'] & {
  auth: AuthContext;
  action: HtmlPublishIntent['action'];
  submissionId: string;
  approvalId?: unknown;
};

export type HtmlApprovalResult =
  | { status: 'approved' }
  | { status: 'required'; result: PublishApprovalRequired };

export function createHtmlApprovalGate(approvals: PublishApprovals | undefined, origin: string) {
  return async function requireHtmlApproval(request: HtmlApprovalRequest): Promise<HtmlApprovalResult> {
    const { auth, action, submissionId, contentHash, visibility, approvalId, title } = request;
    const gate = cloudPublicationGate(approvals, auth, 'html');
    if (!auth.userId || !auth.workspaceId || auth.authMethod === 'dev_bypass') {
      throw new CloudError('UNAUTHORIZED', 'Sign in to request HTML publication.', { applied: false });
    }
    if (typeof submissionId !== 'string' || !submissionId.trim()
      || typeof contentHash !== 'string' || !/^[a-f0-9]{64}$/.test(contentHash)
      || (title !== undefined && typeof title !== 'string')
      || !['publish', 'submit', 'withdraw'].includes(action)
      || !['public', 'unlisted', 'private'].includes(visibility)) {
      throw new CloudError('INVALID_ARGUMENT', 'Invalid HTML publication request.', { applied: false });
    }

    const result = await gate.require(origin, {
      ...cloudPublishIdentity(auth), kind: 'html', ownerId: auth.appUserId ?? auth.userId, action, project: submissionId,
      parameters: { title, visibility, contentHash },
    }, approvalId);
    return result ? { status: 'required', result } : { status: 'approved' };
  };
}

import { sha256Canonical } from '../../shared/idempotency-key.ts';
import { htmlPublishTool } from '../../shared/html-community-mcp.ts';
import { validateInput } from '../../shared/phase1-tools.ts';
import type { AccountPlanSource } from '../services/account-plan.ts';
import { resolveHtmlCloudViewer } from '../services/html-community/viewer.ts';
import { requireToolScopes } from './tool-scopes.ts';
import type { HtmlAgentUploads } from '../services/html-community/agent-upload.ts';
import type { createHtmlApprovalGate } from '../services/html-community/agent-approval.ts';
import type { UploadAndDeployInput } from '../services/html-community/upload-deploy.ts';
import {
  HTML_COMMUNITY_CATEGORIES,
  type HtmlCommunityCategory,
  type HtmlCommunityVisibility,
} from '../../shared/html-community.ts';
import type { AuthContext } from '../contracts/auth.ts';
import { CloudError } from '../contracts/errors.ts';
import { HtmlCommunityError, type HtmlCommunityService } from '../services/html-community/service.ts';
import type { HtmlCloudViewer } from '../services/html-community/ports.ts';

type Args = Record<string, unknown>;

function mapHtmlCommunityError(err: unknown): never {
  if (err instanceof HtmlCommunityError) {
    throw new CloudError(
      err.status === 401
        ? 'UNAUTHORIZED'
        : err.status === 402 || err.status === 429
          ? 'QUOTA_EXCEEDED'
          : err.status === 403
            ? 'FORBIDDEN'
            : err.status === 409
              ? 'REVISION_CONFLICT'
              : err.status === 404
              ? 'NOT_FOUND'
              : 'INVALID_ARGUMENT',
      err.message,
      { status: err.status, applied: false, details: { legacyCode: err.code, ...err.details } },
    );
  }
  throw err;
}

function asCategory(value: unknown): HtmlCommunityCategory | undefined {
  return typeof value === 'string' && (HTML_COMMUNITY_CATEGORIES as readonly string[]).includes(value)
    ? (value as HtmlCommunityCategory)
    : undefined;
}

/**
 * Handles `opendesign_catalog(kind="html_community", action="search"|"list"|"get")`.
 * Strictly read-only public OpenDesign Explore discovery.
 */
export async function dispatchHtmlCommunityCatalog(
  auth: AuthContext,
  service: HtmlCommunityService,
  args: Args,
  account: AccountPlanSource,
): Promise<Args> {
  const viewer = await resolveHtmlCloudViewer(auth, account);
  const action = String(args.action ?? 'search');
  try {
    if (action === 'get') {
      const id = typeof args.id === 'string' ? args.id.trim() : '';
      if (!id) {
        throw new CloudError('INVALID_ARGUMENT', 'id is required for html_community get.', { status: 400, applied: false });
      }
      const detail = await service.getItem(viewer, id);
      return { kind: 'html_community', ...detail };
    }

    const category = asCategory(args.category) ?? 'all';
    const limit = typeof args.limit === 'number' && Number.isFinite(args.limit) ? Math.min(60, Math.max(1, args.limit)) : 12;
    const feed = await service.getFeed(viewer, {
      category,
      query: typeof args.query === 'string' ? args.query : undefined,
      limit,
      cursor: typeof args.cursor === 'string' ? args.cursor : null,
    });
    return {
      kind: 'html_community',
      total: feed.total,
      nextCursor: feed.nextCursor,
      items: feed.items,
      hotTopics: feed.hotTopics,
    };
  } catch (err) {
    return mapHtmlCommunityError(err);
  }
}

export interface HtmlAgentPorts {
  uploads: HtmlAgentUploads;
  resolveViewer(auth: AuthContext): Promise<HtmlCloudViewer>;
  requireApproval: ReturnType<typeof createHtmlApprovalGate>;
}

function invalid(message: string): never {
  throw new CloudError('INVALID_ARGUMENT', message, { status: 400, applied: false });
}

function requiredString(value: unknown, name: string) {
  if (typeof value !== 'string' || !value.trim()) invalid('Provide params.' + name + '.');
  return value.trim();
}

async function changePublication(
  auth: AuthContext, viewer: HtmlCloudViewer, service: HtmlCommunityService, agent: HtmlAgentPorts,
  action: 'publish' | 'submit' | 'withdraw', params: Args, approvalId: unknown,
) {
  const submissionId = action === 'publish' && params.submissionId === undefined
    ? undefined : requiredString(params.submissionId, 'submissionId');
  const current = submissionId ? await service.getOwnedSubmission(viewer, submissionId) : undefined;
  const uploadId = action === 'publish' ? requiredString(params.uploadId, 'uploadId') : undefined;
  const staged = uploadId ? await agent.uploads.inspectUpload(viewer, uploadId) : undefined;
  const visibility: HtmlCommunityVisibility = action === 'submit' ? 'public'
    : action === 'withdraw' ? 'unlisted' : (params.visibility as HtmlCommunityVisibility | undefined) ?? 'unlisted';
  const title = action === 'publish' && params.title !== undefined
    ? requiredString(params.title, 'title') : current?.title ?? 'Untitled HTML';
  const revision = current && sha256Canonical(current);
  const decision = await agent.requireApproval({
    auth, action, submissionId: current?.id ?? uploadId!, visibility, approvalId, title,
    contentHash: sha256Canonical({ owner: viewer.userId, revision, params, upload: staged?.contentHash }),
  });
  if (decision.status === 'required') {
    // Keep the browser handoff intact for clients that retry the approved request.
    return auth.authMethod === 'pilot_turn'
      ? { ...decision.result, error: { code: 'FORBIDDEN', status: 403, message: decision.result.message } }
      : decision.result;
  }

  if (action === 'submit') return service.updateSubmissionSettings(viewer, current!.id, { visibility }, revision, 'submit');
  if (action === 'withdraw') return service.withdrawSubmission(viewer, current!.id, revision);
  const upload = await agent.uploads.consumeUpload(viewer, uploadId!);
  if (upload.contentHash !== staged?.contentHash) {
    throw new CloudError('REVISION_CONFLICT', 'Upload changed. Request approval again.', { applied: false });
  }
  const { description, category, tags, showShareShell, allowRemix } = params as UploadAndDeployInput;
  return service.uploadAndDeploy(viewer, {
    submissionId: current?.id, title, visibility, files: upload.files,
    description, category, tags, showShareShell, allowRemix,
  }, revision);
}

export async function dispatchHtmlCommunityPublish(
  auth: AuthContext, service: HtmlCommunityService, args: Args, account: AccountPlanSource, agent?: HtmlAgentPorts,
): Promise<Args> {
  const { target, approvalId } = args;
  const params = (args.params ?? {}) as Args;
  const action = args.action === 'deploy' ? 'publish' : args.action;
  const read = action === 'list' || action === 'status' || action === 'deploy_status';
  if (!read && action !== 'publish' && action !== 'submit' && action !== 'withdraw' && action !== 'prepare_upload') {
    invalid('Unsupported html_community action.');
  }
  if (!read && !agent) {
    throw new CloudError('FORBIDDEN', 'Confirm changes to HTML publications in Studio.', {
      status: 403, applied: false, details: { legacyCode: 'CLOUD_PUBLISH_REQUIRES_STUDIO_APPROVAL' },
    });
  }
  requireToolScopes(auth, read ? ['projects:read'] : ['projects:write']);
  validateInput(htmlPublishTool.inputSchema, args);
  const viewer = await (agent?.resolveViewer(auth) ?? resolveHtmlCloudViewer(auth, account));
  if (!viewer.signedIn || !viewer.userId || auth.authMethod === 'preview_token' || auth.authMethod === 'dev_bypass') {
    throw new CloudError('UNAUTHORIZED', 'Sign in to manage HTML publications.', { status: 401, applied: false });
  }
  try {
    if (read) {
      if (params.submissionId !== undefined) {
        return { target, submission: await service.getOwnedSubmission(viewer, requiredString(params.submissionId, 'submissionId')) };
      }
      const { profile, publications, metrics } = await service.getProfile(viewer);
      return { target, targetKind: 'html', profile, publications, metrics };
    }
    if (action === 'prepare_upload') {
      const { kind, sizeBytes } = params;
      if ((kind !== 'html' && kind !== 'zip') || typeof sizeBytes !== 'number' || !Number.isSafeInteger(sizeBytes)) {
        invalid('Provide params.kind and params.sizeBytes.');
      }
      const ticket = await agent!.uploads.createUpload(viewer, { kind, sizeBytes, filename: requiredString(params.filename, 'filename') }, auth);
      return { target, ...ticket };
    }
    return await changePublication(auth, viewer, service, agent!, action, params, approvalId);
  } catch (err) {
    return mapHtmlCommunityError(err);
  }
}

export function isHtmlCommunityPublishCall(name: string, args: Args): boolean {
  return name === 'opendesign_publish' && (args.target === 'html_community'
    || (args.target === 'cloud_web' && (args.params as Args | undefined)?.targetKind === 'html'));
}

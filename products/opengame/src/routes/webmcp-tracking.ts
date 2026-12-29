import { webMcpToolNames } from '../../tracking/events.ts';
import {
  normalizeToolName,
  sanitizeV2EntityId,
  sanitizeV2Uuid,
  type V2ToolCallFinishedProps,
} from '../../tracking/v2/contract.ts';
import {
  V2_CLIENT_OUTCOMES,
  V2_FAILURE_CATEGORIES,
  V2_STUDIOS,
  V2_TOOL_FAILURE_CODES,
  type V2CanonicalToolName,
  type V2Studio,
} from '../../tracking/v2/enums.ts';

const allowedFields = new Set([
  'call_id', 'tool_name', 'outcome', 'duration_ms', 'failure_code', 'failure_category', 'work_id', 'studio',
]);

const webMcpAliases: Partial<Record<typeof webMcpToolNames[number], V2CanonicalToolName>> = {
  openmotion_capability_discover: 'opendesign_search',
  openmotion_capability_run: 'opendesign_media',
  openmotion_job_manage: 'opendesign_media',
  openmotion_list_versions: 'project_manage',
  openmotion_restore_version: 'project_manage',
  openmotion_design_project: 'project_manage',
  openmotion_design_edit: 'opendesign_edit',
  openmotion_design_comments: 'opendesign_edit',
  openmotion_studio_frame: 'opendesign_inspect',
  openmotion_studio_inspect: 'opendesign_inspect',
  openmotion_studio_look: 'opendesign_inspect',
  openmotion_studio_seek: 'opendesign_studio_action',
  openmotion_studio_select: 'opendesign_studio_action',
};

export function parseWebMcpTrackingReport(raw: unknown): { props: V2ToolCallFinishedProps; studio: V2Studio } | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const body = raw as Record<string, unknown>;
  if (Object.keys(body).some(key => !allowedFields.has(key))) return null;

  const callId = typeof body.call_id === 'string' ? sanitizeV2Uuid(body.call_id) : undefined;
  const tool = webMcpToolNames.find(value => value === body.tool_name);
  const outcome = V2_CLIENT_OUTCOMES.find(value => value === body.outcome);
  const studio = body.studio === undefined ? 'motion' : V2_STUDIOS.find(value => value === body.studio);
  const duration = body.duration_ms;
  if (!callId || !tool || !outcome || !studio ||
    typeof duration !== 'number' || !Number.isInteger(duration) || duration < 0 || duration > 86_400_000) return null;

  const workId = typeof body.work_id === 'string' ? sanitizeV2EntityId(body.work_id) : undefined;
  const code = V2_TOOL_FAILURE_CODES.find(value => value === body.failure_code);
  const category = V2_FAILURE_CATEGORIES.find(value => value === body.failure_category);
  if ((body.work_id !== undefined && !workId) ||
    (body.failure_code !== undefined && !code) || (body.failure_category !== undefined && !category)) return null;
  if (outcome === 'failure' ? !code || !category : code || category) return null;

  return {
    studio,
    props: {
      tool_call_id: callId,
      tool_name: webMcpAliases[tool] ?? normalizeToolName(tool),
      outcome,
      duration_ms: duration,
      caller: 'user',
      is_internal_probe: false,
      ...(workId ? { work_id: workId } : {}),
      ...(code && category ? { failure_code: code, failure_category: category } : {}),
    },
  };
}

import { assetUseTool } from '../../shared/cloud-asset-tools.ts';
import { isStableRequestId } from '../../shared/project-validation.ts';
import type { AuthContext } from '../contracts/auth.ts';
import type { MediaProjectAttribution } from '../services/media-tracking-attribution.ts';

const drawingFields = new Set([
  'action', 'requestId', 'modality', 'mode', 'model', 'prompt', 'parameters', 'name', 'references',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// Hero and Theme draw before a project exists. Keep this UI hint outside tool arguments.
// It only selects a workbench. Admission still requires the authenticated workspace rollout.
export function resolveGameMediaWorkbench(
  auth: AuthContext,
  body: { name?: unknown; arguments?: unknown; channel?: unknown; mediaWorkbench?: unknown },
): 'game' | undefined {
  if (auth.entry !== 'web' || auth.authMethod !== 'session_cookie' || auth.pilotTurn ||
      body.channel !== 'gui' || body.name !== assetUseTool.name || body.mediaWorkbench !== 'game') {
    return undefined;
  }
  const args = body.arguments;
  if (!isRecord(args) || args.action !== 'generate' || args.modality !== 'image' || args.mode !== 'text-to-image' ||
      typeof args.model !== 'string' || !args.model.trim() || typeof args.prompt !== 'string' || !args.prompt.trim() ||
      !isRecord(args.parameters) || (args.name !== undefined && typeof args.name !== 'string') ||
      (args.references !== undefined && !Array.isArray(args.references)) ||
      !Object.keys(args).every(key => drawingFields.has(key))) {
    return undefined;
  }
  return isStableRequestId(args.requestId) ? 'game' : undefined;
}

export function canUseGameMediaSdk(
  unifiedCloud: boolean,
  project: MediaProjectAttribution | null,
  workbench?: 'game',
): boolean {
  return !unifiedCloud || (project ? project.studio === 'game' : workbench === 'game');
}

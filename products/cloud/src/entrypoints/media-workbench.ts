import { assetUseTool } from '../../shared/cloud-asset-tools.ts';
import { mediaWorkbench, type MediaWorkbench, type MediaWorkbenchRoute } from '../../shared/media-workbench.ts';
import { isStableRequestId } from '../../shared/project-validation.ts';
import type { AuthContext } from '../contracts/auth.ts';
import type { MediaProjectAttribution } from '../services/media-tracking-attribution.ts';
import type { MediaSdkProduct } from '../services/model-gateway.ts';

const drawingFields = new Set([
  'action', 'requestId', 'modality', 'mode', 'model', 'prompt', 'parameters', 'name', 'references',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// Keep direct composer hints outside the tool arguments and the generation request hash.
// Admission still requires the authenticated workspace rollout.
interface WorkbenchRequest {
  name?: unknown;
  arguments?: unknown;
  channel?: unknown;
  mediaWorkbench?: unknown;
}

export function resolveMediaWorkbench(auth: AuthContext, body: WorkbenchRequest): MediaWorkbench | undefined {
  if (auth.entry !== 'web' || auth.authMethod !== 'session_cookie' || auth.pilotTurn ||
      body.channel !== 'gui' || body.name !== assetUseTool.name) {
    return undefined;
  }
  const args = body.arguments;
  if (!isRecord(args) || args.action !== 'generate' || !isStableRequestId(args.requestId)) return undefined;
  if (body.mediaWorkbench !== 'game') {
    if (args.projectId != null || args.gameId != null || args.chatId != null || args.turnId != null ||
        args.studio != null || args.workType != null) return undefined;
    return mediaWorkbench(body.mediaWorkbench, args.modality);
  }

  // Hero and Theme draw before a Game project exists.
  if (args.modality !== 'image' || args.mode !== 'text-to-image' ||
      typeof args.model !== 'string' || !args.model.trim() || typeof args.prompt !== 'string' || !args.prompt.trim() ||
      !isRecord(args.parameters) || (args.name !== undefined && typeof args.name !== 'string') ||
      (args.references !== undefined && !Array.isArray(args.references)) ||
      !Object.keys(args).every(key => drawingFields.has(key))) {
    return undefined;
  }
  return 'game';
}

// An invalid Design hint must never fall through to Game, even on standalone deployments
// where older clients without any hint still use the Game rollout.
export function mediaWorkbenchRoute(auth: AuthContext, body: WorkbenchRequest): MediaWorkbenchRoute | undefined {
  const workbench = resolveMediaWorkbench(auth, body);
  if (workbench) return workbench;
  const hint = body.mediaWorkbench;
  return hint === 'design' || hint === 'cinema' || hint === 'sound' ? 'legacy' : undefined;
}

export function dramaAdSdkProduct(
  unifiedCloud: boolean,
  projectId: string | null,
  modality: string,
): MediaSdkProduct | undefined {
  return unifiedCloud && !projectId && (modality === 'image' || modality === 'video') ? 'design' : undefined;
}

export function mediaSdkProduct(
  unifiedCloud: boolean,
  project: MediaProjectAttribution | null,
  workbench?: MediaWorkbenchRoute,
): MediaSdkProduct | undefined {
  if (workbench === 'design' || workbench === 'cinema' || workbench === 'sound') {
    return unifiedCloud && !project ? 'design' : undefined;
  }
  if (workbench !== undefined && workbench !== 'game') return undefined;
  const game = project ? project.studio === 'game' : workbench === 'game';
  return game ? 'game' : undefined;
}

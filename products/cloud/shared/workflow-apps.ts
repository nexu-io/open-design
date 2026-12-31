/**
 * Re-exports the canonical Workflow Apps contracts from `packages/workflow-apps-contracts`
 * alongside the legacy `/motion-api/apps` path helpers used by `opengame-api` during the
 * standalone cutover window.
 */
import { dramaCastMembers } from './drama-ad-cues.ts';
import { dramaSpeakerName } from './drama-ad-timeline.ts';

export * from '../packages/workflow-apps-contracts/src/index.ts';

const WORKFLOW_APPS_API_SEGMENTS = ['motion-api', 'apps'] as const;
const WORKFLOW_ASSETS_API_SEGMENTS = ['motion-api', 'assets'] as const;

export function workflowAppsApiPath(suffix = ''): string {
  const root = `/${WORKFLOW_APPS_API_SEGMENTS.join('/')}`;
  if (!suffix) return root;
  return `${root}${suffix.startsWith('/') ? suffix : `/${suffix}`}`;
}

export function workflowAssetContentPath(assetId: string, versionId: string, download = false): string {
  const base = `/${WORKFLOW_ASSETS_API_SEGMENTS.join('/')}/${encodeURIComponent(assetId)}/versions/${encodeURIComponent(versionId)}/file`;
  return download ? `${base}?download=1` : base;
}

/** Preview hints only. A listener mentioned in a cue need not be visible. */
export function extractDramaScriptSpeakers(rawPrefix: string): string[] {
  const primary = dramaSpeakerName(rawPrefix);
  if (!primary) return [];
  // Only collect addressees from a direct speech cue. A gaze, prop or movement
  // direction (e.g. turning to camera) is not another cast member.
  const address = /^(?:对着?|跟|向着?)(.+?)(?:说道|说到|喊道|问道|回答道|说|问|喊)$/u.exec(
    rawPrefix.trim().slice(primary.length),
  );
  if (!address) return dramaCastMembers(primary);
  const others = address[1]
    .split(/[和与跟、，,]+/u)
    .map(dramaSpeakerName)
    .filter((name) => name && !/^(?:镜头|摄像机|画面|观众|大家)$/u.test(name));
  return [...new Set([primary, ...others])];
}

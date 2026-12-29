/**
 * Process-level owner-scoped resolver registry, per-turn memoized reader, and explicit-override
 * filter for Cloud Pilot workspace default media models (Settings -> `workspaces.default_models`).
 */
import type { WorkspaceDefaultModelEntry } from '../../../shared/agent-turn-context.ts';
import type { CloudDataOwner } from '../../../shared/cloud-data-dir.ts';
import type { PilotMediaPolicy, SuperAgentContextTag } from '../../../shared/super-agent.ts';

export type PilotWorkspaceDefaultModelsResolver = (options?: {
  signal?: AbortSignal;
}) => Promise<readonly WorkspaceDefaultModelEntry[]>;

export type OwnerWorkspaceDefaultModelsResolver = (
  owner: CloudDataOwner,
  options?: { signal?: AbortSignal },
) => Promise<readonly WorkspaceDefaultModelEntry[]>;

let processOwnerResolver: OwnerWorkspaceDefaultModelsResolver | undefined;

/** Binds the cloud API's process-level owner-scoped resolver (invoked with each store's verified owner). */
export function setProcessWorkspaceDefaultMediaModelsResolver(
  resolver: OwnerWorkspaceDefaultModelsResolver | undefined,
): void {
  processOwnerResolver = resolver;
}

/** Resolves the workspace-default reader for a Cloud Pilot store's verified local owner. */
export function resolvePilotTurnWorkspaceDefaults(
  owner: CloudDataOwner | undefined,
): PilotWorkspaceDefaultModelsResolver | undefined {
  const resolver = processOwnerResolver;
  if (!resolver || !owner) return undefined;
  return options => resolver(owner, options);
}

/**
 * Memoizes workspace default resolution once per Pilot turn so `session_missing` rebuilds reuse
 * identical L4 context, skips resolution when paid media is forbidden, and fails open on errors.
 */
export function createTurnWorkspaceDefaultsReader(
  resolver: PilotWorkspaceDefaultModelsResolver | undefined,
  mediaPolicy: PilotMediaPolicy,
  signal: AbortSignal,
): () => Promise<readonly WorkspaceDefaultModelEntry[]> {
  let cached: Promise<readonly WorkspaceDefaultModelEntry[]> | undefined;
  return () => {
    if (mediaPolicy.mode === 'forbid' || !resolver) return Promise.resolve([]);
    cached ??= resolver({ signal }).catch(() => {
      // fail-open: workspace default media models are advisory L4 hints and must never block a turn
      return [];
    });
    return cached;
  };
}

/**
 * Removes any modality from workspace defaults that the user explicitly overrode in the composer
 * (including an explicit `'Auto'` selection), preserving the precedence:
 * explicit user message > explicit composer selection > saved & entitled workspace default > Pilot fallback.
 */
export function filterWorkspaceDefaultModels(
  defaults: readonly WorkspaceDefaultModelEntry[] | undefined,
  turnOptions: readonly SuperAgentContextTag[],
): WorkspaceDefaultModelEntry[] {
  if (!defaults?.length) return [];
  const overridden = new Set<'image' | 'video' | 'audio'>();
  for (const tag of turnOptions) {
    if (tag.source !== 'explicit') continue;
    if (tag.optionKey === 'imageModelId') overridden.add('image');
    else if (tag.optionKey === 'videoModelId') overridden.add('video');
    else if (tag.optionKey === 'audioModelId') overridden.add('audio');
    else if (tag.optionKey === 'modelId') {
      overridden.add('image');
      overridden.add('video');
      overridden.add('audio');
    }
  }
  return defaults.filter(entry => !overridden.has(entry.modality));
}

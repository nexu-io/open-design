import { isCanonicalProjectId, type ProjectStore } from './store.ts';

export type ProjectAccess = (id: string) => boolean;

class AssetAccessError extends Error {
  readonly reason: 'missing' | 'cross_project';

  constructor(reason: 'missing' | 'cross_project') {
    super('Asset not found');
    this.reason = reason;
  }
}

// Only single-project tools can explain a scope mismatch. Never query the
// source to determine whether it exists or belongs to the same account.
export function singleProjectInputs(projectId: string, allowed?: ProjectAccess): ProjectAccess {
  return id => {
    if (id !== projectId) throw new AssetAccessError('cross_project');
    return allowed?.(id) ?? true;
  };
}

export function unresolvedInputReason(error: unknown) {
  return error instanceof AssetAccessError ? error.reason : 'unreadable';
}

export function resolveInputAsset(store: ProjectStore, owner: string, relativePath: string, canAccessProject?: ProjectAccess) {
  if (!isCanonicalProjectId(owner) || (canAccessProject && !canAccessProject(owner))) {
    throw new AssetAccessError('missing');
  }
  return store.resolveAssetAbsolutePath(owner, relativePath);
}

import { useState } from 'react';

export function useWorkspaceScopeVersion(workspaceKey: string): number {
  const [scope, setScope] = useState(() => ({
    key: workspaceKey,
    hydrated: workspaceKey !== '',
    version: 0,
  }));
  let activeVersion = scope.version;
  if (scope.key !== workspaceKey) {
    const isInitialHydration = !scope.hydrated && scope.key === '' && workspaceKey !== '';
    const nextVersion = isInitialHydration ? scope.version : scope.version + 1;
    activeVersion = nextVersion;
    setScope({
      key: workspaceKey,
      hydrated: scope.hydrated || workspaceKey !== '',
      version: nextVersion,
    });
  }
  return activeVersion;
}

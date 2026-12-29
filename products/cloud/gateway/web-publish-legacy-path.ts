import path from 'node:path';

export function legacyDesignStateFilePath(dataDirectory: string, targetId: string): string | null {
  // Legacy records are keyed by one filename. Reject traversal and encoded or
  // platform-specific separators before constructing the path.
  if (!/^[A-Za-z0-9_-]+$/.test(targetId)) return null;
  const root = path.resolve(dataDirectory, 'design-projects', 'deployments');
  const candidate = path.resolve(root, `${targetId}.json`);
  const relative = path.relative(root, candidate);
  if (relative.startsWith('..') || path.isAbsolute(relative)) return null;
  return candidate;
}

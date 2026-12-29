import path from 'node:path';

export function resolveSafeSubpath(rootDir: string, relativePath: string): string | null {
  const cleaned = relativePath.replace(/^\/+/, '');
  if (!cleaned || cleaned.includes('\\') || /[\x00-\x1f]/.test(cleaned)) {
    return null;
  }
  const parts = cleaned.split('/');
  if (parts.some((p) => !p || p === '.' || p === '..')) {
    return null;
  }
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(resolvedRoot, cleaned);
  if (resolvedTarget !== resolvedRoot && !resolvedTarget.startsWith(resolvedRoot + path.sep)) {
    return null;
  }
  return resolvedTarget;
}

export function matchesIfNoneMatch(headerValue: string | null | undefined, etag: string): boolean {
  if (!headerValue) return false;
  const trimmed = headerValue.trim();
  if (trimmed === '*') return true;
  const normalizedTarget = etag.replace(/^W\//i, '');
  return trimmed.split(',').some((candidate) => {
    const token = candidate.trim();
    return token === etag || token.replace(/^W\//i, '') === normalizedTarget;
  });
}

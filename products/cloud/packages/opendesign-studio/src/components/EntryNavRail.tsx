// Workspace console URL helpers used by CloudWorkspaceSwitcher.
export function teamConsoleUrl(base: string | null | undefined, path = ''): string | null {
  if (!base?.trim()) return null;
  try {
    const url = new URL(path, base.endsWith('/') ? base : `${base}/`);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * Resolves the AMR `/team?workspace=create` deep link from a workspace settings base URL
 * (e.g. `https://open-design.ai/cloud/settings?workspaceId=...` -> `https://open-design.ai/cloud/team?workspace=create`).
 */
export function teamCreateConsoleUrl(base: string | null | undefined): string | null {
  if (!base?.trim()) return null;
  try {
    const url = new URL(base.trim());
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    url.pathname = url.pathname.replace(/\/(?:settings|team)\/?$/, '').replace(/\/?$/, '/team');
    url.search = new URLSearchParams({ workspace: 'create', source: 'workspace_switcher' }).toString();
    url.hash = '';
    return url.href;
  } catch {
    return null;
  }
}

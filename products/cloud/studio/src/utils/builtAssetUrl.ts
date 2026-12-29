/**
 * Built file URLs (`experimental.renderBuiltUrl` in studio/vite.config.ts; no Node or Vite imports so tests can load it). CSS references stay relative to their stylesheet so the same files load from the origin root or
 * from the merged-site asset prefix. Script references resolve at runtime through the hook the public base installs
 * (`installPublicBaseRouting` in ./publicBase.ts); without it they are the same root-relative paths as
 * before. HTML keeps the default root-relative paths, which the server rewrites for merged-site documents.
 */
export function renderStudioBuiltUrl(filename: string, { hostType }: { hostType: 'js' | 'css' | 'html' }) {
  if (hostType === 'css') return { relative: true };
  if (hostType === 'js') {
    const file = JSON.stringify(filename);
    return { runtime: `(globalThis.__odAssetUrl?globalThis.__odAssetUrl(${file}):${JSON.stringify(`/${filename}`)})` };
  }
  return undefined;
}

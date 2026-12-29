import { DEFAULT_OPENTV_PORT } from '../../../../packages/opentv-shared/ports.ts';
import { readRuntimeState, resolveRuntimeStatePath } from './runtime-state.ts';
import { sessionProfile } from './session.ts';

// Desktop HTTP links require Electron's header injector. Only published
// project links have an equivalent external activation protocol.
interface PreviewTarget { projectId?: string; canvasId?: string; activeCanvasId?: string; view?: string }

export function desktopLink(profile: string | undefined, { projectId, canvasId, activeCanvasId }: PreviewTarget) {
  if (canvasId && canvasId !== activeCanvasId) return;
  if (!projectId || !/^[a-zA-Z0-9_-]{1,128}$/.test(projectId) || profile === 'development') return;
  const scheme = profile?.startsWith('candidate-') ? 'opendesign-tv-candidate' : 'opendesign-tv';
  return scheme + '://open?project=' + projectId;
}

export async function studioPreview(
  env: NodeJS.ProcessEnv,
  opts: PreviewTarget,
  studioOrigin?: string,
  dshPanel = false,
): Promise<string | undefined> {
  if (env.OPENTV_DESKTOP_APP === '1') return desktopLink(sessionProfile(undefined, env), opts);
  const configured = env.OPENTV_SERVER_URL?.trim().replace(/\/+$/, '');
  const explicit = (dshPanel || env.OPENTV_HOST === 'dsh') && studioOrigin ? studioOrigin : configured || studioOrigin;
  const runtime = studioOrigin ? null : await readRuntimeState(resolveRuntimeStatePath(env));
  if (runtime?.apiToken && (!explicit || explicit === runtime.origin)) return desktopLink(runtime.mcpProfile, opts);
  const origin = (explicit || runtime?.origin)?.replace(/\/+$/, '') ||
    'http://127.0.0.1:' + (Number(env.PORT) || DEFAULT_OPENTV_PORT);
  if (opts.projectId) {
    const base = `${origin}/projects/${encodeURIComponent(opts.projectId)}/canvas`;
    return opts.canvasId
      ? `${base}/${encodeURIComponent(opts.canvasId)}?canvasId=${encodeURIComponent(opts.canvasId)}`
      : base;
  }
  const viewPaths: Record<string, string> = {
    home: '/',
    projects: '/projects',
    assets: '/assets',
    plugins: '/plugins',
    featured: '/featured',
    settings: '/settings/providers',
    canvas: '/',
  };
  return `${origin}${viewPaths[opts.view ?? 'home'] ?? '/'}`;
}

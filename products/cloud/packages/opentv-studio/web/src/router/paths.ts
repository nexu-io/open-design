import type { AdaptWorkflowResult } from '../../../../../packages/opentv-shared/remake-types.ts';
import type { ProjectAdaptationMeta } from '../../../../../packages/opentv-shared/types.ts';

export type HomeTab =
  | 'home'
  | 'remake'
  | 'interactive'
  | 'projects'
  | 'assets'
  | 'mcp'
  | 'plugins'
  | 'usage'
  | 'pricing'
  | 'academy'
  | 'featured'
  | 'challenge'
  | 'skills';

export type ViewMode = 'canvas' | 'storyboard' | 'interactive';

export const HOME_TAB_PATHS: Record<HomeTab, string> = {
  home: '/',
  remake: '/remake',
  interactive: '/interactive',
  projects: '/projects',
  assets: '/assets',
  mcp: '/mcp-hub',
  plugins: '/plugins',
  usage: '/usage',
  pricing: '/pricing',
  academy: '/academy',
  featured: '/featured',
  challenge: '/challenge',
  skills: '/skills',
};

const PATH_TO_HOME_TAB: Record<string, HomeTab> = Object.fromEntries(
  (Object.entries(HOME_TAB_PATHS) as Array<[HomeTab, string]>).map(([tab, path]) => [path, tab]),
) as Record<string, HomeTab>;

export function normalizePathname(pathname: string): string {
  if (!pathname || pathname === '/') return '/';
  const collapsed = pathname.replace(/\/+$/, '');
  return collapsed.startsWith('/') ? collapsed : `/${collapsed}`;
}

export function homeTabToPath(tab: HomeTab): string {
  return HOME_TAB_PATHS[tab] ?? '/';
}

export function pathToHomeTab(pathname: string): HomeTab | null {
  const normalized = normalizePathname(pathname);
  return PATH_TO_HOME_TAB[normalized] ?? null;
}

export function buildProjectPath(projectId: string): string {
  return `/projects/${encodeURIComponent(projectId)}`;
}

export function buildTemplatePreviewPath(templateId: string): string {
  return `/templates/${encodeURIComponent(templateId)}/preview`;
}

export function buildSettingsPath(section?: string): string {
  if (section && section.trim().length > 0) {
    return `/settings/${encodeURIComponent(section.trim())}`;
  }
  return '/settings';
}

export function buildWorkspacePath(
  projectId: string,
  viewMode: ViewMode = 'canvas',
  canvasId?: string | null,
): string {
  const base = `${buildProjectPath(projectId)}/${viewMode}`;
  if (canvasId && canvasId.trim().length > 0) {
    return `${base}/${encodeURIComponent(canvasId)}`;
  }
  return base;
}

export function buildAdaptStoryboardPath(
  workflow: Pick<AdaptWorkflowResult, 'projectId' | 'canvasId' | 'runId'>,
  session?: string,
  fallbackRun?: string | null,
): string {
  const path = buildWorkspacePath(workflow.projectId, 'storyboard', workflow.canvasId);
  // Rebuilding a draft can create a new run, distinct from the draft still in memory.
  const run = workflow.runId ?? fallbackRun;
  if (!session || !run) return path;
  return path + '?' + new URLSearchParams({ from: 'remake', session, run });
}

const validAdaptationId = /^[a-zA-Z0-9_-]{4,80}$/;

export interface AdaptationTarget {
  analysisId: string;
  runId?: string;
}

// Old bookmarks used "adapt" for an analysis. Never put raw query text into a turn.
export function adaptationTarget(search: string): AdaptationTarget | undefined {
  const params = new URLSearchParams(search);
  const analysisId = params.get('session') || params.get('adapt');
  const runId = params.get('run');
  if (!analysisId || !validAdaptationId.test(analysisId) || (runId && !validAdaptationId.test(runId))) return;
  return { analysisId, ...(runId ? { runId } : {}) };
}

export function storyboardAdaptReturnPath(
  search: string,
  canvasId: string | null,
  meta?: ProjectAdaptationMeta,
): string | null {
  const params = new URLSearchParams(search);
  // Bookmarks created before the return link carry no query. A known
  // adaptation canvas still identifies its exact source and run.
  const linked = params.get('from') === 'remake';
  if (!linked && (params.has('from') || params.has('session') || params.has('run') || meta?.canvasId !== canvasId)) return null;
  const session = linked ? params.get('session') : meta?.sourceAnalysisId;
  const run = linked ? params.get('run') : meta?.runId;
  if (!canvasId || !session || !run) return null;
  if (!validAdaptationId.test(session) || !validAdaptationId.test(run)) return null;
  // Migrated workflows can predate project metadata. Otherwise only return to this canvas's run.
  if (meta && (meta.sourceAnalysisId !== session || meta.runId !== run ||
      (meta.canvasId && meta.canvasId !== canvasId))) return null;
  return homeTabToPath('remake') + '?' + new URLSearchParams({ session, run });
}

export interface ParsedWorkspaceRoute {
  projectId: string;
  viewMode: ViewMode | null;
  canvasId?: string;
}

function safeDecode(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

export function parseWorkspacePath(pathname: string): ParsedWorkspaceRoute | null {
  const normalized = normalizePathname(pathname);
  const parts = normalized.split('/').filter(Boolean);
  if (parts[0] !== 'projects' || parts.length < 2 || parts.length > 4) {
    return null;
  }

  const projectId = safeDecode(parts[1]);
  if (!projectId) return null;

  if (parts.length === 2) {
    return { projectId, viewMode: null };
  }

  const modeSegment = parts[2];
  if (modeSegment !== 'canvas' && modeSegment !== 'storyboard' && modeSegment !== 'interactive') {
    return null;
  }

  if (parts.length === 3) {
    return { projectId, viewMode: modeSegment };
  }

  const canvasId = safeDecode(parts[3]);
  if (!canvasId) return null;
  return { projectId, viewMode: modeSegment, canvasId };
}

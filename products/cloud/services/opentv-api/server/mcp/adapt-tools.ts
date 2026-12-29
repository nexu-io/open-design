import { BRAND } from '../../../../packages/opentv-shared/brand.ts';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { AdaptService } from '../remake/adapt.ts';
import { RemakeService } from '../remake/service.ts';
import type { ProjectStore } from '../projects/store.ts';
import type { McpDeps, McpToolDefinition } from './tools.ts';

const adaptServiceByStore = new WeakMap<ProjectStore, AdaptService>();

export function resolveMcpAdaptService(deps: McpDeps): AdaptService {
  if (deps.adaptService) return deps.adaptService;
  const cached = adaptServiceByStore.get(deps.projectStore);
  if (cached) return cached;
  const remake = new RemakeService(deps.projectStore, deps.providers, deps.tracker);
  const adapt = new AdaptService(deps.projectStore, deps.providers, remake, { tracker: deps.tracker });
  adaptServiceByStore.set(deps.projectStore, adapt);
  return adapt;
}

async function getScopedAnalysisId(deps: McpDeps): Promise<string | null> {
  const projectId = deps.projectScope?.id ?? deps.turn?.binding.projectId;
  if (projectId === undefined) return null;
  const project = await deps.projectStore.getProject(projectId);
  return project.adaptationMeta?.sourceAnalysisId ?? null;
}

function assertUnscopedForAdaptationMutation(deps: McpDeps, action: string): void {
  if (deps.projectScope || deps.turn) {
    throw new Error(`${action} is not permitted in project-scoped mode.`);
  }
}

export interface CreateAdaptMcpToolsDeps {
  validateExternalMediaPath: (
    rawPath: string,
    options: { allowedExtensions: Set<string>; projectsRoot: string },
  ) => Promise<{ realPath: string }>;
  videoExtensions: Set<string>;
}

export function createAdaptMcpTools(helpers: CreateAdaptMcpToolsDeps): McpToolDefinition[] {
  return [
    {
      name: 'opentv_adapt_analyze',
      title: 'Analyze Reference Into Reusable Adaptation Source',
      description:
        `Break down a reference short-drama URL, local video file, built-in sample, or story text using the shared ${BRAND.displayName} breakdown SOP and automatic episode-selection agent. Persists a read-only reusable source in .adaptations/ (visible in /remake) and automatically reuses an exact prior breakdown unless force=true.`,
      inputShape: {
        videoUrl: z.string().url().optional(),
        filePath: z.string().min(1).optional(),
        sampleId: z.string().min(1).optional(),
        storyText: z.string().min(1).optional(),
        title: z.string().min(1).max(160).optional(),
        startSec: z.number().finite().nonnegative().optional(),
        endSec: z.number().finite().positive().optional(),
        aspectRatio: z.enum(['9:16', '16:9', '1:1']).optional(),
        force: z.boolean().optional(),
      },
      handler: async (args, deps) => {
        assertUnscopedForAdaptationMutation(deps, 'Creating a new adaptation source');
        const sources = [args.videoUrl, args.filePath, args.sampleId, args.storyText].filter(
          (v) => typeof v === 'string' && v.trim().length > 0,
        );
        if (sources.length !== 1) {
          throw new Error('Provide exactly one of videoUrl, filePath, sampleId, or storyText.');
        }

        let videoFile: { filename: string; buffer: Buffer } | undefined;
        if (args.filePath) {
          const validated = await helpers.validateExternalMediaPath(String(args.filePath), {
            allowedExtensions: helpers.videoExtensions,
            projectsRoot: deps.projectStore.projectsRoot,
          });
          videoFile = {
            filename: path.basename(validated.realPath),
            buffer: await readFile(validated.realPath),
          };
        }

        const adapt = resolveMcpAdaptService(deps);
        const { analysis, reused } = await adapt.analyzeReference({
          ...(args.videoUrl ? { videoUrl: String(args.videoUrl) } : {}),
          ...(videoFile ? { videoFile } : {}),
          ...(args.sampleId ? { sampleId: String(args.sampleId) } : {}),
          ...(args.storyText ? { storyText: String(args.storyText) } : {}),
          ...(args.title ? { title: String(args.title) } : {}),
          ...(typeof args.startSec === 'number' ? { startSec: args.startSec } : {}),
          ...(typeof args.endSec === 'number' ? { endSec: args.endSec } : {}),
          ...(args.aspectRatio ? { aspectRatio: args.aspectRatio as '9:16' | '16:9' | '1:1' } : {}),
          ...(args.force ? { force: true } : {}),
        });
        return { analysis, reused };
      },
    },
    {
      name: 'opentv_adapt_list_sources',
      title: 'List Reusable Adaptation Sources',
      description:
        'List persisted reference short-drama sources in .adaptations/ along with each source title, adaptation run count, latest run id, and stage (identical to the /remake UI source list).',
      inputShape: {},
      readOnlyHint: true,
      handler: async (_args, deps) => {
        const adapt = resolveMcpAdaptService(deps);
        const allowedId = await getScopedAnalysisId(deps);
        if ((deps.projectScope || deps.turn) && !allowedId) return { sources: [], totalCount: 0 };
        const sources = await adapt.listSessions(allowedId ?? undefined);
        return { sources, totalCount: sources.length };
      },
    },
    {
      name: 'opentv_adapt_get_source',
      title: 'Get Adaptation Source & Versions',
      description:
        'Load a persisted reference short-drama source by analysisId, including its read-only breakdown analysis, all 1-to-N adaptation runs, and the selected run draft and workflow.',
      inputShape: {
        analysisId: z.string().min(1),
        runId: z.string().min(1).optional(),
      },
      readOnlyHint: true,
      handler: async (args, deps) => {
        const analysisId = String(args.analysisId);
        if (deps.projectScope || deps.turn) {
          const allowedId = await getScopedAnalysisId(deps);
          if (!allowedId || allowedId !== analysisId) {
            throw new Error('Cross-project adaptation source access is not permitted in project-scoped mode.');
          }
        }
        const adapt = resolveMcpAdaptService(deps);
        const detail = await adapt.getSession(
          analysisId,
          args.runId ? String(args.runId) : undefined,
        );
        return { ...detail };
      },
    },
    {
      name: 'opentv_adapt_draft_script',
      title: 'Create or Duplicate Adaptation Script Version',
      description:
        'Create a new 1-to-N adaptation script version (runId) under a persisted reference source using the shared screenwriting & director SOP and dynamic video-model timing—or pass duplicateFromRunId to fork an existing version without overwriting prior work.',
      inputShape: {
        analysisId: z.string().min(1),
        suggestionId: z.string().min(1).optional(),
        useCustomOnly: z.boolean().optional(),
        customDirection: z.string().max(4000).optional(),
        targetStyle: z.string().max(240).optional(),
        videoModel: z.string().min(1).optional(),
        shotCount: z.number().int().min(4).max(12).optional(),
        aspectRatio: z.enum(['9:16', '16:9', '1:1']).optional(),
        duplicateFromRunId: z.string().min(1).optional(),
      },
      handler: async (args, deps) => {
        assertUnscopedForAdaptationMutation(deps, 'Creating an adaptation script version');
        const analysisId = String(args.analysisId);
        const adapt = resolveMcpAdaptService(deps);
        if (args.duplicateFromRunId) {
          const draft = await adapt.duplicateRun(analysisId, String(args.duplicateFromRunId));
          return { draft, duplicatedFromRunId: String(args.duplicateFromRunId) };
        }
        const draft = await adapt.draftScript({
          analysisId,
          ...(args.suggestionId ? { suggestionId: String(args.suggestionId) } : {}),
          ...(args.useCustomOnly ? { useCustomOnly: true } : {}),
          ...(args.customDirection ? { customDirection: String(args.customDirection) } : {}),
          ...(args.targetStyle ? { targetStyle: String(args.targetStyle) } : {}),
          ...(args.videoModel ? { videoModel: String(args.videoModel) } : {}),
          ...(typeof args.shotCount === 'number' ? { shotCount: args.shotCount } : {}),
          ...(args.aspectRatio ? { aspectRatio: args.aspectRatio as '9:16' | '16:9' | '1:1' } : {}),
        });
        return { draft };
      },
    },
    {
      name: 'opentv_adapt_build_workflow',
      title: `Build ${BRAND.displayName} Workflow Project From Adaptation Version`,
      description:
        `Compile an adaptation version (runId) into a full editable ${BRAND.displayName} short-drama project and canvas DAG with adaptationMeta and portable ZIP snapshot, and set it as the active MCP project/canvas.`,
      inputShape: {
        analysisId: z.string().min(1),
        runId: z.string().min(1).optional(),
        imageModel: z.string().min(1).optional(),
        videoModel: z.string().min(1).optional(),
        audioModel: z.string().min(1).optional(),
        audioSyncMode: z.enum(['native', 'tts']).optional(),
        burnSubtitles: z.boolean().optional(),
        aspectRatio: z.enum(['9:16', '16:9', '1:1']).optional(),
      },
      handler: async (args, deps) => {
        assertUnscopedForAdaptationMutation(deps, 'Building a new adaptation project');
        const adapt = resolveMcpAdaptService(deps);
        const workflow = await adapt.buildWorkflow({
          analysisId: String(args.analysisId),
          ...(args.runId ? { runId: String(args.runId) } : {}),
          ...(args.imageModel ? { imageModel: String(args.imageModel) } : {}),
          ...(args.videoModel ? { videoModel: String(args.videoModel) } : {}),
          ...(args.audioModel ? { audioModel: String(args.audioModel) } : {}),
          ...(args.audioSyncMode ? { audioSyncMode: args.audioSyncMode as 'native' | 'tts' } : {}),
          ...(typeof args.burnSubtitles === 'boolean' ? { burnSubtitles: args.burnSubtitles } : {}),
          ...(args.aspectRatio ? { aspectRatio: args.aspectRatio as '9:16' | '16:9' | '1:1' } : {}),
        }, {
          caller: deps.turn ? 'agent' : 'external_mcp',
          ctx: deps.trackingContext,
        });
        if (deps.state) {
          deps.state.currentProjectId = workflow.projectId;
          deps.state.currentCanvasId = workflow.canvasId;
        }
        await deps.onProjectCreated?.(workflow.projectId);
        return { workflow };
      },
    },
  ];
}

import { requireToolScopes as requireScopes } from './tool-scopes.ts';
import { assetMediaUrl } from '../../shared/asset-library.ts';
import { validateAssetDisplayName } from '../../shared/asset-names.ts';
import { isDesignCatalogId } from '../../shared/design-catalog.ts';
import { designRoutes } from '../../shared/design-project.ts';
import { resolveAcquireGameKitRequest } from '../../shared/game-runtime-kit.ts';
import { normalizeGameKernelArgs } from '../../shared/opendesign-kernel-tools.ts';
import { normalizeMotionKernelArgs, normalizePilotAssetReadArgs, normalizePilotAssetWriteArgs } from './pilot-kernel-arg-normalization.ts';
import { isUuid } from '../../shared/project-validation.ts';
import { validateInput } from '../../shared/phase1-tools.ts';
import { ToolInputError } from '../../shared/tool-input-error.ts';
import {
  explorePreview,
  providerSettingsPreview,
  resolveProviderSetupEntry,
  templateLibraryPreview,
} from '../../shared/workspace-url.ts';
import type { PilotTurnClaims } from '../auth/pilot-turn-token.ts';
import { hasMinRole, type AuthContext } from '../contracts/auth.ts';
import { CloudError, featureDeferredP2, isCloudError } from '../contracts/errors.ts';
import { pilotDesignReadSchema, pilotTurnToolsByName } from './pilot-game-kernel.ts';
import { buildTvInteractiveEmbedPath, readValidTvInteractiveStoryId } from '../../shared/tv-studio-host.ts';
import { presentTvAsset } from './pilot-tv-asset-present.ts';
import { buildTvEmbedPath, summarizeTvCanvasRecord, tvActorFromAuth } from './pilot-tv-kernel.ts';
import type { CloudAssetIndexCall, McpDispatchContext, McpDomainPorts } from './tool-dispatcher.ts';

type Args = Record<string, unknown>;

const BUILTIN_PROP_KIT_RE = /^opengame-kits:[a-z0-9_-]+\/[a-z0-9_-]+$/;
const DESIGN_SYSTEM_CATALOG_PREFIX = 'design-system:';
const SAFE_GAME_ASSET_PATH_RE = /^assets\/(?:[a-zA-Z0-9._-]+\/)*[a-zA-Z0-9._-]+$/;
const WORKSPACE_SURFACE_FORBIDDEN_FIELDS = [
  'projectId',
  'canvasId',
  'storyId',
  'sessionId',
  'assetId',
  'versionId',
  'animation',
  'expectedRevision',
  'expectedVersionId',
] as const;

function isPlainRecord(value: unknown): value is Args {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function outputsNotAProjectError(
  studio: 'design' | 'game' | 'motion' | 'tv',
  context: 'project_read' | 'present' | 'publish',
): CloudError {
  const studioLabel =
    studio === 'game' ? 'game' : studio === 'design' ? 'design' : studio === 'motion' ? 'Motion' : 'TV';
  const example =
    context === 'present'
      ? 'opendesign_asset_write(action="import", params={ source: "conversation_outputs", path: "assets/example.png" }) followed by opendesign_present(target="artifact", assetId="<assetId>")'
      : context === 'publish'
        ? `opendesign_project_read(studio="${studio}", action="list")`
        : studio === 'design'
          ? 'opendesign_project_read(studio="design", action="list") or opendesign_project_write(studio="design", action="create", requestId="create-design-1", title="My Project", scenario="prototype")'
          : studio === 'game'
            ? 'opendesign_project_read(studio="game", action="list") or opendesign_project_write(studio="game", action="create", requestId="create-game-1", prompt="...")'
            : `opendesign_project_read(studio="${studio}", action="list")`;
  return new CloudError(
    'FORBIDDEN',
    `OUTPUTS_NOT_A_PROJECT: "_outputs" is the conversation outputs folder for standalone media and loose files, not a ${studioLabel} project. Example: ${example}.`,
    {
      status: 403,
      applied: false,
      details: { legacyCode: 'project_not_mounted', studio, projectId: '_outputs' },
    },
  );
}

function assertPilotWritable(auth: AuthContext): void {
  if (!hasMinRole(auth, 'editor') || (auth.effectiveWriteAccess !== undefined && auth.effectiveWriteAccess !== 'writable')) {
    throw new CloudError('FORBIDDEN', 'This workspace is read-only.', { status: 403, applied: false });
  }
}

function resolveCoverPreviewUrl(gameId: string, cover: unknown): string | undefined {
  if (typeof cover !== 'string') return undefined;
  const trimmed = cover.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith('/')) return trimmed;
  if (/^https?:\/\//i.test(trimmed)) return undefined;
  const clean = trimmed.startsWith('./') ? trimmed.slice(2) : trimmed;
  if (clean.split('/').some(part => !part || part === '.' || part === '..')) return undefined;
  return `/motion-api/games/${encodeURIComponent(gameId)}/play/${clean.split('/').map(encodeURIComponent).join('/')}`;
}

function normalizeGameAssetPath(rawPath: unknown): string {
  if (typeof rawPath !== 'string' || !rawPath.trim()) {
    throw new ToolInputError('Pass a project-relative asset path under assets/ (e.g. "assets/hero.png").', 'params', 'invalid_format');
  }
  const trimmed = rawPath.trim().replace(/\\/g, '/');
  const clean = trimmed.startsWith('./') ? trimmed.slice(2) : trimmed;
  if (
    clean.startsWith('/')
    || clean.split('/').some(part => !part || part === '.' || part === '..')
    || !SAFE_GAME_ASSET_PATH_RE.test(clean)
  ) {
    throw new ToolInputError(
      `Invalid asset path "${rawPath}". Use a relative ASCII path under assets/ without "..".`,
      'params',
      'invalid_format',
    );
  }
  return clean;
}

export async function handlePilotPresent(
  ctx: McpDispatchContext,
  ports: McpDomainPorts,
  publicOrigin: string,
  rawArgs: Args,
  claims: PilotTurnClaims,
  mapGameError: (error: unknown) => unknown,
): Promise<{ result: Args; workId?: string }> {
  const def = pilotTurnToolsByName.get('opendesign_present')!;
  const input = (rawArgs.studio === 'motion' ? normalizeMotionKernelArgs : normalizeGameKernelArgs)('opendesign_present', rawArgs) as Args;
  validateInput(def.inputSchema, input);

  const origin = publicOrigin.replace(/\/+$/, '');
  const target = String(input.target);

  if (target === 'workspace_surface') {
    const surface = typeof input.surface === 'string' ? input.surface : undefined;
    if (!surface) {
      throw new ToolInputError('surface ("explore"|"templates"|"providers") is required for target="workspace_surface".', 'surface', 'missing');
    }
    if (input.entry !== undefined && surface !== 'providers') {
      throw new ToolInputError('entry is only supported when surface="providers".', 'entry', 'invalid_combination');
    }
    for (const forbidden of WORKSPACE_SURFACE_FORBIDDEN_FIELDS) {
      if (input[forbidden] !== undefined) {
        throw new ToolInputError(`${forbidden} is not supported for target="workspace_surface".`, forbidden, 'invalid_combination');
      }
    }
    requireScopes(ctx.auth, ['projects:read']);
    const embedded = typeof input.embedded === 'boolean' ? input.embedded : undefined;
    const presentation = typeof input.presentation === 'string' ? input.presentation : undefined;
    if (surface === 'providers') {
      const entry = resolveProviderSetupEntry(typeof input.entry === 'string' ? input.entry : undefined);
      const preview = providerSettingsPreview(origin, {
        embedded,
        presentation,
        entry,
        modelProvidersEnabled: false,
      });
      return { result: { ...preview, surface: 'providers', entry } };
    }
    if (surface === 'explore') {
      return { result: { ...explorePreview(origin, { embedded, presentation }), surface: 'explore' } };
    }
    return { result: { ...templateLibraryPreview(origin, { embedded, presentation }), surface: 'templates' } };
  }

  // target === 'artifact'
  if (input.surface !== undefined || input.entry !== undefined) {
    throw new ToolInputError('surface and entry are only supported for target="workspace_surface".', input.surface !== undefined ? 'surface' : 'entry', 'invalid_combination');
  }

  const now = Date.now();
  const projectId = typeof input.projectId === 'string' ? input.projectId.trim() || undefined : undefined;
  const assetId = typeof input.assetId === 'string' ? input.assetId.trim() : undefined;
  if (assetId === '') throw new ToolInputError('assetId cannot be blank.', 'assetId', 'invalid_format');
  if (assetId && input.studio !== 'tv') {
    if (projectId) {
      throw new ToolInputError(
        'INVALID_COMBINATION: Only TV canvas outputs accept both projectId and assetId. For workspace assets use opendesign_present(target="artifact", assetId="<assetId>").',
        'projectId',
        'invalid_combination',
      );
    }
    if (!isUuid(assetId)) {
      throw new ToolInputError('Workspace assetId must be a UUID.', 'assetId', 'invalid_format');
    }
    requireScopes(ctx.auth, ['assets:read']);
    if (!ports.assets) {
      throw new CloudError('SERVICE_UNAVAILABLE', 'Asset library service is not wired', { status: 503, applied: false });
    }
    const requestedVersionId = typeof input.versionId === 'string' && input.versionId.trim() ? input.versionId.trim() : undefined;
    const animation = typeof input.animation === 'string' && input.animation.trim() ? input.animation.trim() : undefined;
    let detail: Args;
    try {
      detail = await ports.assets.handleAssetsUse(
        ctx.auth,
        { action: 'get', assetId, ...(requestedVersionId ? { versionId: requestedVersionId } : {}) },
        { compatAlias: false, entrySurface: 'studio' },
      );
    } catch (error) {
      if (!isCloudError(error) || (error.code !== 'ASSET_NOT_FOUND' && error.status !== 404)) throw error;
      throw new CloudError(
        error.code,
        `${error.message} If this is a TV Studio canvas/node output, call opendesign_present(target="artifact", studio="tv", projectId="<projectId>", assetId="${assetId}").`,
        { status: error.status, applied: false, details: error.details, cause: error },
      );
    }
    const asset = isPlainRecord(detail.asset) ? detail.asset : undefined;
    const resolvedVersionId =
      requestedVersionId
      ?? (typeof asset?.currentVersionId === 'string' && asset.currentVersionId.trim() ? asset.currentVersionId.trim() : undefined);
    if (!asset || !resolvedVersionId) {
      throw new CloudError('NOT_FOUND', `Asset '${assetId}' has no presentable version.`, { status: 404, applied: false });
    }
    const versions = Array.isArray(asset.versions) ? asset.versions : [];
    const matchedVersion =
      (isPlainRecord(detail.version) ? detail.version : undefined)
      ?? versions.find(item => isPlainRecord(item) && item.id === resolvedVersionId) as Args | undefined;
    const modality = typeof asset.modality === 'string' && asset.modality.trim() ? asset.modality.trim() : 'image';
    const mimeType = typeof matchedVersion?.mimeType === 'string' ? matchedVersion.mimeType : undefined;
    const model = typeof matchedVersion?.model === 'string' && matchedVersion.model.trim() ? matchedVersion.model.trim() : undefined;
    const title = typeof asset.name === 'string' && asset.name.trim() ? asset.name.trim() : assetId;
    const url = assetMediaUrl(assetId, resolvedVersionId);
    const artifact: Args = {
      id: animation ? `asset-clip:${assetId}:${resolvedVersionId}:${animation}` : `asset:${assetId}:${resolvedVersionId}`,
      kind: `asset-${modality}`,
      title,
      subtitle: model || modality,
      assetId,
      versionId: resolvedVersionId,
      ...(modality === 'video' && isPlainRecord(matchedVersion?.project) && typeof matchedVersion.project.exportJobId === 'string'
        ? { sourceExportJobId: matchedVersion.project.exportJobId } : {}),
      ...(modality === 'video' && typeof matchedVersion?.duration === 'number' && Number.isFinite(matchedVersion.duration) && matchedVersion.duration > 0
        ? { durationSec: matchedVersion.duration } : {}),
      ...(animation ? { animation } : {}),
      ...(mimeType ? { mimeType } : {}),
      url,
      downloadUrl: `${url}?download=1`,
      createdAt: now,
      updatedAt: now,
    };
    return {
      result: {
        presented: true,
        target: 'artifact',
        assetId,
        versionId: resolvedVersionId,
        asset,
        previewUrl: url,
        artifact,
      },
    };
  }

  const sessionId = typeof input.sessionId === 'string' && input.sessionId.trim() ? input.sessionId.trim() : undefined;
  if (!projectId && !sessionId && !assetId) {
    throw new ToolInputError('projectId, sessionId, or assetId is required for target="artifact".', 'projectId', 'missing');
  }

  const studio = typeof input.studio === 'string' ? input.studio : sessionId && !projectId ? 'motion' : undefined;
  if (!studio) {
    throw new ToolInputError('Explicit studio ("game" | "design" | "motion" | "tv") is required with projectId.', 'studio', 'missing');
  }
  requireScopes(ctx.auth, ['projects:read']);

  if (projectId === '_outputs' && (studio === 'design' || studio === 'game' || studio === 'motion' || studio === 'tv')) {
    throw outputsNotAProjectError(studio, 'present');
  }

  if (studio === 'tv') {
    if (!projectId) {
      throw new ToolInputError('projectId is required for opendesign_present(target="artifact", studio="tv").', 'projectId', 'missing');
    }
    const requestedCanvasId = typeof input.canvasId === 'string' && input.canvasId.trim() ? input.canvasId.trim() : undefined;
    const rawRequestedStoryId = typeof input.storyId === 'string' && input.storyId.trim() ? input.storyId.trim() : undefined;
    if (assetId) {
      if (rawRequestedStoryId) {
        throw new ToolInputError('INVALID_COMBINATION: Choose either a TV media assetId or a storyId.', 'storyId', 'invalid_combination');
      }
      return presentTvAsset(ports.pilotTv, tvActorFromAuth(ctx.auth), projectId, assetId, requestedCanvasId);
    }
    const requestedStoryId = rawRequestedStoryId ? readValidTvInteractiveStoryId(rawRequestedStoryId) : undefined;
    if (rawRequestedStoryId && !requestedStoryId) {
      throw new ToolInputError(
        `Invalid storyId "${rawRequestedStoryId}" for opendesign_present(target="artifact", studio="tv").`,
        'storyId',
        'invalid_format',
      );
    }

    const presentInteractiveStory = (story: {
      id: string;
      title?: string;
      revision?: string;
      sourceCanvasId?: string;
    }) => {
      const storyCanvasId = requestedCanvasId || story.sourceCanvasId;
      const finalEmbedPath = buildTvInteractiveEmbedPath(projectId, {
        storyId: story.id,
        ...(storyCanvasId ? { canvasId: storyCanvasId } : {}),
        ...(story.revision ? { revision: story.revision } : {}),
      });
      const previewUrl = `${origin}${finalEmbedPath}`;
      const storyTitle = story.title?.trim() || projectId;
      const artifact: Args = {
        id: `tv-interactive:${projectId}:${story.id}`,
        kind: 'web',
        title: storyTitle,
        subtitle: 'TV Interactive Story',
        projectId,
        storyId: story.id,
        ...(storyCanvasId ? { canvasId: storyCanvasId } : {}),
        ...(story.revision ? { revision: story.revision } : {}),
        url: previewUrl,
        embedPath: finalEmbedPath,
        createdAt: now,
        updatedAt: now,
      };
      return {
        workId: projectId,
        result: {
          presented: true,
          target: 'artifact',
          studio: 'tv',
          projectId,
          storyId: story.id,
          ...(storyCanvasId ? { canvasId: storyCanvasId } : {}),
          ...(story.revision ? { revision: story.revision } : {}),
          embedPath: finalEmbedPath,
          previewUrl,
          artifact,
        },
      };
    };

    if (requestedStoryId) {
      if (ports.pilotTv?.getInteractiveStory) {
        const story = await ports.pilotTv.getInteractiveStory(tvActorFromAuth(ctx.auth), {
          projectId,
          storyId: requestedStoryId,
        });
        if (!story) {
          throw new CloudError(
            'NOT_FOUND',
            `Interactive story "${requestedStoryId}" was not found for TV project "${projectId}".`,
            { status: 404, applied: false },
          );
        }
        return presentInteractiveStory(story);
      }
      throw new CloudError('SERVICE_UNAVAILABLE', 'TV interactive story bridge is not configured.', { status: 503, applied: false });
    }

    let resolvedCanvasId = requestedCanvasId;
    let title = projectId;
    let revision: string | undefined;
    let compactSummary: string | undefined;
    let embedPath: string | undefined;

    if (ports.pilotTv) {
      const record = await ports.pilotTv.getCanvas(tvActorFromAuth(ctx.auth), {
        projectId,
        ...(requestedCanvasId ? { canvasId: requestedCanvasId } : {}),
      });
      const canvasNodes = Array.isArray(record.graph?.nodes) ? record.graph.nodes : [];
      const hasAuthoredCanvasNodes = canvasNodes.some(node => node?.id !== 'node-initial-prompt');
      if (!requestedCanvasId && !hasAuthoredCanvasNodes && ports.pilotTv.listInteractiveStories) {
        const listed = await ports.pilotTv.listInteractiveStories(tvActorFromAuth(ctx.auth), { projectId }).catch(() => {
          // fail-open: fall back to presenting the TV canvas if interactive story listing fails
          return null;
        });
        const latestStory = listed?.stories?.[0];
        if (latestStory && readValidTvInteractiveStoryId(latestStory.id)) {
          return presentInteractiveStory({
            ...latestStory,
            sourceCanvasId: latestStory.sourceCanvasId || record.canvasId,
          });
        }
      }
      resolvedCanvasId = record.canvasId;
      title = record.name || projectId;
      revision = record.revision;
      embedPath = record.embedPath || buildTvEmbedPath(record.projectId, record.canvasId);
      compactSummary = summarizeTvCanvasRecord(record).compactSummary;
    } else if (requestedCanvasId) {
      embedPath = buildTvEmbedPath(projectId, requestedCanvasId);
    } else {
      throw new CloudError('SERVICE_UNAVAILABLE', 'TV Studio service bridge is not configured.', { status: 503, applied: false });
    }

    const finalCanvasId = resolvedCanvasId!;
    const finalEmbedPath = embedPath || buildTvEmbedPath(projectId, finalCanvasId);
    const previewUrl = `${origin}${finalEmbedPath}`;
    // Matches `isTvCanvasArtifact` (`kind === 'web'` + `/opentv-app/projects/.../canvas/...`) in Studio's TV canvas tab.
    const artifact: Args = {
      id: `tv:${projectId}:${finalCanvasId}`,
      kind: 'web',
      title,
      subtitle: 'TV Studio',
      projectId,
      canvasId: finalCanvasId,
      ...(revision ? { revision } : {}),
      url: previewUrl,
      embedPath: finalEmbedPath,
      createdAt: now,
      updatedAt: now,
    };
    return {
      workId: projectId,
      result: {
        presented: true,
        target: 'artifact',
        studio: 'tv',
        projectId,
        canvasId: finalCanvasId,
        ...(revision ? { revision } : {}),
        ...(compactSummary ? { compactSummary } : {}),
        embedPath: finalEmbedPath,
        previewUrl,
        artifact,
      },
    };
  }

  if (studio === 'game') {
    if (!projectId) {
      throw new ToolInputError('projectId is required for opendesign_present(target="artifact", studio="game").', 'projectId', 'missing');
    }
    if (!ports.pilotGames) {
      throw new CloudError('SERVICE_UNAVAILABLE', 'Game storage is unavailable.', { status: 503, applied: false });
    }
    let rawGame: unknown;
    try {
      rawGame = await ports.pilotGames.callGameTool(claims, {
        gameId: projectId,
        name: 'openmotion_game_get',
        args: { id: projectId },
        write: false,
        revisions: ctx.shelfRevisions ?? {},
      });
    } catch (error) {
      throw mapGameError(error);
    }
    const game = isPlainRecord(rawGame) ? rawGame : {};
    const revision = typeof game.revision === 'string' && game.revision.trim() ? game.revision.trim() : undefined;
    const basePlayUrl = `/motion-api/games/${encodeURIComponent(projectId)}/play/index.html`;
    const playUrl = revision ? `${basePlayUrl}?revision=${encodeURIComponent(revision)}` : basePlayUrl;
    const coverPreviewUrl = resolveCoverPreviewUrl(projectId, game.cover);
    const status = typeof game.status === 'string' ? game.status : undefined;
    const buildPhase =
      status === 'ready' || status === 'published'
        ? 'ready'
        : status === 'building'
          ? 'building'
          : 'playable_preview';
    const genre = typeof game.genre === 'string' && game.genre.trim() ? game.genre.trim() : 'casual';
    const playableAd = game.playableAd === true;
    const updatedAtText = typeof game.updatedAt === 'string' && game.updatedAt.trim() ? game.updatedAt.trim() : undefined;
    const artifact: Args = {
      id: revision ? `game:${projectId}@${revision}` : `game:${projectId}`,
      kind: 'game-project',
      title: typeof game.title === 'string' && game.title.trim() ? game.title.trim() : projectId,
      subtitle: `${genre} · ${playableAd ? 'Playable ad' : 'Game Studio'}`,
      playableAd,
      projectId,
      scenario: game.orientation === 'portrait' ? 'portrait' : 'landscape',
      revision: updatedAtText ?? revision ?? String(now),
      buildPhase,
      playableRevision: revision ?? updatedAtText ?? String(now),
      url: playUrl,
      ...(coverPreviewUrl ? { previewUrl: coverPreviewUrl } : {}),
      createdAt: now,
      updatedAt: now,
    };
    return {
      workId: projectId,
      result: {
        presented: true,
        target: 'artifact',
        studio: 'game',
        projectId,
        game,
        previewUrl: `${origin}/studios/game?game=${encodeURIComponent(projectId)}`,
        artifact,
      },
    };
  }

  if (studio === 'design') {
    if (!projectId) {
      throw new ToolInputError('projectId is required for opendesign_present(target="artifact", studio="design").', 'projectId', 'missing');
    }
    const getDesign = ports.pilotGames?.getDesign;
    if (!getDesign) {
      throw new CloudError('SERVICE_UNAVAILABLE', 'Design storage is unavailable.', { status: 503, applied: false });
    }
    let rawDesign: unknown;
    try {
      rawDesign = await getDesign(claims, projectId, { syncAgentChange: true });
    } catch (error) {
      throw mapGameError(error);
    }
    const design = isPlainRecord(rawDesign) ? rawDesign : {};
    const entry = typeof design.entry === 'string' && design.entry.trim() ? design.entry.trim() : 'index.html';
    if (design.isStarterPlaceholder === true) {
      const mountPath = isPlainRecord(design.mount) && typeof design.mount.path === 'string'
        ? design.mount.path
        : `/workspace/projects/${projectId}/`;
      throw new CloudError(
        'INVALID_ARGUMENT',
        `DESIGN_STARTER_PLACEHOLDER: Design project "${projectId}" still contains the unmodified blank starter ${entry} placeholder and cannot be presented as a completed deliverable. Write your actual deliverable files into ${mountPath}${entry} first, then retry opendesign_present(target="artifact", studio="design", projectId="${projectId}").`,
        {
          status: 422,
          applied: false,
          details: {
            legacyCode: 'DESIGN_STARTER_PLACEHOLDER',
            projectId,
            entry,
            mountPath,
          },
        },
      );
    }
    const revision = typeof design.revision === 'string' ? design.revision : '';
    const previewBase = typeof design.previewBase === 'string' && design.previewBase.trim() ? design.previewBase.trim() : undefined;
    const baseRawUrl = previewBase ? `${previewBase}${entry}` : designRoutes.raw(projectId, entry);
    const rawUrl = revision ? `${baseRawUrl}${baseRawUrl.includes('?') ? '&' : '?'}rev=${encodeURIComponent(revision)}` : baseRawUrl;
    const scenario = typeof design.scenario === 'string' && design.scenario.trim() ? design.scenario.trim() : undefined;
    const artifact: Args = {
      id: `design:${projectId}`,
      kind: 'design-project',
      title: typeof design.title === 'string' && design.title.trim() ? design.title.trim() : 'Design Project',
      ...(scenario ? { subtitle: scenario, scenario } : {}),
      projectId,
      entry,
      revision,
      url: rawUrl,
      createdAt: now,
      updatedAt: now,
    };
    return {
      workId: projectId,
      result: {
        presented: true,
        target: 'artifact',
        studio: 'design',
        projectId,
        previewUrl: rawUrl,
        artifact,
      },
    };
  }

  // studio === 'motion'
  if (!ports.projects) {
    throw new CloudError('SERVICE_UNAVAILABLE', 'Project service is not wired', { status: 503, applied: false });
  }
  const openArgs: Args = {
    action: 'open',
    ...(projectId ? { projectId } : {}),
    ...(sessionId ? { sessionId } : !projectId && ctx.boundSessionId ? { sessionId: ctx.boundSessionId } : {}),
    ...(typeof input.embedded === 'boolean' ? { embedded: input.embedded } : {}),
    ...(typeof input.presentation === 'string' ? { presentation: input.presentation } : {}),
    ...(typeof input.expectedRevision === 'string' ? { expectedRevision: input.expectedRevision } : {}),
    ...(typeof input.expectedVersionId === 'string' ? { expectedVersionId: input.expectedVersionId } : {}),
  };
  const opened = await ports.projects.openPreview(ctx.auth, openArgs);
  const resolvedProjectId =
    (typeof opened.projectId === 'string' && opened.projectId.trim() ? opened.projectId.trim() : undefined)
    ?? projectId;
  const resolvedSessionId =
    (typeof opened.sessionId === 'string' && opened.sessionId.trim() ? opened.sessionId.trim() : undefined)
    ?? sessionId;
  const projectRecord = isPlainRecord(opened.project) ? opened.project : undefined;
  const title =
    (typeof projectRecord?.title === 'string' && projectRecord.title.trim() ? projectRecord.title.trim() : undefined)
    ?? (typeof opened.title === 'string' && opened.title.trim() ? opened.title.trim() : undefined)
    ?? 'Motion Project';
  const revision = typeof opened.revision === 'string' ? opened.revision : undefined;
  const artifact = resolvedProjectId
    ? {
        id: `motion:${resolvedProjectId}`,
        kind: 'motion-project',
        title,
        subtitle: 'Motion Studio',
        projectId: resolvedProjectId,
        ...(resolvedSessionId ? { sessionId: resolvedSessionId } : {}),
        ...(revision ? { revision } : {}),
        createdAt: now,
        updatedAt: now,
      }
    : undefined;
  return {
    workId: resolvedProjectId,
    result: {
      ...opened,
      presented: true,
      target: 'artifact',
      studio: 'motion',
      ...(resolvedProjectId ? { projectId: resolvedProjectId } : {}),
      ...(artifact ? { artifact } : {}),
    },
  };
}

export async function handlePilotAssetRead(
  ctx: McpDispatchContext,
  ports: McpDomainPorts,
  rawArgs: Args,
): Promise<{ result: Args; isMultimodalRead?: boolean }> {
  const rawParams = isPlainRecord(rawArgs.params) ? rawArgs.params : undefined;
  const tvProjectId =
    (rawArgs.studio === 'tv' || rawParams?.studio === 'tv')
      ? ((typeof rawArgs.projectId === 'string' && rawArgs.projectId.trim())
          || (typeof rawParams?.projectId === 'string' && rawParams.projectId.trim())
          || undefined)
      : undefined;
  if (tvProjectId && ports.pilotTv?.getCanvasOutputs) {
    requireScopes(ctx.auth, ['assets:read']);
    const canvasId =
      (typeof rawArgs.canvasId === 'string' && rawArgs.canvasId.trim())
      || (typeof rawParams?.canvasId === 'string' && rawParams.canvasId.trim())
      || undefined;
    const rawNodeId =
      (typeof rawArgs.nodeId === 'string' && rawArgs.nodeId.trim())
      || (typeof rawParams?.nodeId === 'string' && rawParams.nodeId.trim())
      || undefined;
    const rawNodeIds = Array.isArray(rawParams?.nodeIds)
      ? rawParams.nodeIds.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
      : rawNodeId
        ? [rawNodeId]
        : undefined;
    const tvOutputs = await ports.pilotTv.getCanvasOutputs(tvActorFromAuth(ctx.auth), {
      projectId: tvProjectId,
      ...(canvasId ? { canvasId } : {}),
      ...(rawNodeIds?.length ? { nodeIds: rawNodeIds } : {}),
    });
    const assets = tvOutputs.outputs.flatMap(node =>
      node.assets.map(asset => ({
        assetId: asset.assetId,
        nodeId: node.nodeId,
        nodeLabel: node.label,
        modality: asset.kind,
        status: node.status,
        model: node.model,
        aspectRatio: node.aspectRatio,
        name: asset.name ?? asset.assetId,
        ...(asset.url ? { url: asset.url } : {}),
        ...(asset.sizeBytes !== undefined ? { sizeBytes: asset.sizeBytes } : {}),
      })),
    );
    return {
      result: {
        studio: 'tv',
        projectId: tvOutputs.projectId,
        canvasId: tvOutputs.canvasId,
        revision: tvOutputs.revision,
        assets,
        outputs: tvOutputs.outputs,
        total: assets.length,
      },
    };
  }

  const def = pilotTurnToolsByName.get('opendesign_asset_read')!;
  const args = normalizePilotAssetReadArgs(rawArgs);
  validateInput(def.inputSchema, args);
  requireScopes(ctx.auth, ['assets:read']);

  const action = String(args.action);
  if (action === 'brand_kit_list') {
    return { result: { items: [], total: 0, cloudMode: 'p1_readonly' } };
  }
  if (action === 'brand_kit_get') {
    const kitId = typeof args.kitId === 'string' && args.kitId.trim() ? args.kitId.trim() : undefined;
    if (!kitId) {
      throw new ToolInputError('kitId is required for action="brand_kit_get".', 'kitId', 'missing');
    }
    throw new CloudError('NOT_FOUND', `Brand kit '${kitId}' not found (Brand Kits are unavailable in cloud).`, {
      status: 404,
      applied: false,
    });
  }

  if (!ports.assets) {
    throw new CloudError('SERVICE_UNAVAILABLE', 'Asset library service is not wired', { status: 503, applied: false });
  }

  if (action === 'list') {
    // Cloud workspace assets table currently indexes image, video, and audio; return an empty list cleanly for 3d.
    if (args.modality === '3d') {
      return { result: { assets: [], total: 0, nextOffset: null } };
    }
    const result = await ports.assets.handleAssetsUse(
      ctx.auth,
      {
        action: 'list',
        ...(typeof args.modality === 'string' ? { modality: args.modality } : {}),
        ...(typeof args.source === 'string' ? { source: args.source } : {}),
        ...(typeof args.query === 'string' ? { query: args.query } : {}),
        ...(typeof args.offset === 'number' ? { offset: args.offset } : {}),
        ...(typeof args.limit === 'number' ? { limit: args.limit } : {}),
      },
      { compatAlias: false, entrySurface: 'studio' },
    );
    return { result };
  }

  const assetId = typeof args.assetId === 'string' && args.assetId.trim() ? args.assetId.trim() : undefined;
  if (!assetId) {
    throw new ToolInputError(`assetId is required for action="${action}".`, 'assetId', 'missing');
  }
  const versionId = typeof args.versionId === 'string' && args.versionId.trim() ? args.versionId.trim() : undefined;

  if (action === 'get') {
    const result = await ports.assets.handleAssetsUse(
      ctx.auth,
      { action: 'get', assetId, ...(versionId ? { versionId } : {}) },
      { compatAlias: false, entrySurface: 'studio' },
    );
    return { result };
  }

  // action === 'read'
  let resolvedVersionId = versionId;
  if (!resolvedVersionId) {
    const detail = await ports.assets.handleAssetsUse(
      ctx.auth,
      { action: 'get', assetId },
      { compatAlias: false, entrySurface: 'studio' },
    );
    const asset = isPlainRecord(detail.asset) ? detail.asset : undefined;
    resolvedVersionId = typeof asset?.currentVersionId === 'string' && asset.currentVersionId.trim()
      ? asset.currentVersionId.trim()
      : undefined;
    if (!resolvedVersionId) {
      throw new CloudError('NOT_FOUND', `Asset '${assetId}' has no readable version.`, { status: 404, applied: false });
    }
  }

  const readResult = await ports.assets.handleAssetsUse(
    ctx.auth,
    {
      action: 'read',
      assetId,
      versionId: resolvedVersionId,
      ...(Array.isArray(args.timestamps) ? { timestamps: args.timestamps } : {}),
    },
    { compatAlias: false, entrySurface: 'studio' },
  );
  return { result: readResult, isMultimodalRead: Array.isArray(readResult.content) };
}

export async function handlePilotAssetWrite(
  ctx: McpDispatchContext,
  ports: McpDomainPorts,
  rawArgs: Args,
  claims: PilotTurnClaims,
  mapGameError: (error: unknown) => unknown,
): Promise<{ result: Args; workId?: string }> {
  // Reject host filesystem paths explicitly before schema validation so agents get clear cloud guidance.
  const rawParams = isPlainRecord(rawArgs.params) ? rawArgs.params : undefined;
  if (rawArgs.sourcePath !== undefined || rawParams?.sourcePath !== undefined) {
    throw new CloudError(
      'INVALID_ARGUMENT',
      'LOCAL_PATH_UNSUPPORTED_IN_CLOUD: Local host filesystem import is unavailable in cloud. Register mounted game assets via params.projectId + params.path (under assets/), or pass params.url with requestId for public HTTPS media.',
      { status: 400, applied: false, details: { legacyCode: 'LOCAL_PATH_UNSUPPORTED_IN_CLOUD' } },
    );
  }

  const def = pilotTurnToolsByName.get('opendesign_asset_write')!;
  const args = normalizePilotAssetWriteArgs(rawArgs);
  validateInput(def.inputSchema, args);

  const action = String(args.action);
  const params = isPlainRecord(args.params) ? args.params : {};

  if (action === 'brand_kit_write') {
    requireScopes(ctx.auth, ['assets:write']);
    assertPilotWritable(ctx.auth);
    throw featureDeferredP2('brand_kit_website_capture');
  }

  if (action === 'update') {
    requireScopes(ctx.auth, ['assets:write']);
    assertPilotWritable(ctx.auth);
    const assetId = typeof args.assetId === 'string' && args.assetId.trim() ? args.assetId.trim() : undefined;
    if (!assetId) {
      throw new ToolInputError('assetId is required for action="update".', 'assetId', 'missing');
    }
    const name = typeof args.name === 'string' ? args.name : typeof params.name === 'string' ? params.name : undefined;
    const trashed = typeof params.trashed === 'boolean' ? params.trashed : undefined;
    const currentVersionId = typeof params.currentVersionId === 'string' ? params.currentVersionId : undefined;
    if (name === undefined && trashed === undefined && currentVersionId === undefined) {
      throw new ToolInputError('Provide name, params.trashed, or params.currentVersionId to update an asset.', 'params', 'missing');
    }
    if (!ports.assets) {
      throw new CloudError('SERVICE_UNAVAILABLE', 'Asset library service is not wired', { status: 503, applied: false });
    }
    const result = await ports.assets.handleAssetsUse(
      ctx.auth,
      {
        action: 'update',
        assetId,
        changes: {
          ...(name !== undefined ? { name } : {}),
          ...(trashed !== undefined ? { trashed } : {}),
          ...(currentVersionId !== undefined ? { currentVersionId } : {}),
        },
      },
      { compatAlias: false, entrySurface: 'studio' },
    );
    return { result };
  }

  if (action === 'import') {
    const assetId =
      typeof args.assetId === 'string' && args.assetId.trim()
        ? args.assetId.trim()
        : typeof params.assetId === 'string' && params.assetId.trim()
          ? params.assetId.trim()
          : undefined;
    const projectId =
      typeof params.projectId === 'string' && params.projectId.trim()
        ? params.projectId.trim()
        : typeof params.gameId === 'string' && params.gameId.trim()
          ? params.gameId.trim()
          : undefined;
    const publicUrl =
      typeof params.url === 'string' && params.url.trim()
        ? params.url.trim()
        : typeof params.sourceUrl === 'string' && params.sourceUrl.trim()
          ? params.sourceUrl.trim()
          : undefined;

    if (typeof params.gameId === 'string' && params.gameId.trim() && params.gameId.trim() !== projectId) {
      throw new ToolInputError('Conflicting projectId and gameId.', 'params', 'invalid_format');
    }
    const outputs = params.source === 'conversation_outputs';
    const checkJobId = params.checkJobId;
    if (checkJobId !== undefined && (
      typeof checkJobId !== 'string' || !/^shelfidx__[a-f0-9]{64}$/.test(checkJobId)
      || (!outputs && !projectId) || publicUrl || assetId || !params.path || params.paths !== undefined
    )) {
      throw new ToolInputError('Receipt checks require one mounted asset path and a Shelf index job ID.', 'params', 'invalid_format');
    }
    if (outputs && (projectId || assetId || publicUrl || !params.path || params.paths !== undefined)) {
      throw new ToolInputError('Conversation outputs require a single params.path without a project ID.', 'params', 'invalid_format');
    }
    // Import an existing workspace library asset (e.g. a saved rendered video) into a Motion project.
    if (assetId && projectId) {
      requireScopes(ctx.auth, ['assets:read', 'projects:write']);
      assertPilotWritable(ctx.auth);
      const requestId = typeof args.requestId === 'string' && args.requestId.trim() ? args.requestId.trim() : undefined;
      if (!requestId) {
        throw new ToolInputError('requestId is required when importing a library asset into a Motion project.', 'requestId', 'missing');
      }
      if (!ports.importAssets || !ports.assets) {
        throw new CloudError('SERVICE_UNAVAILABLE', 'Motion project asset import is unavailable.', { status: 503, applied: false });
      }
      let versionId =
        typeof params.versionId === 'string' && params.versionId.trim() ? params.versionId.trim() : undefined;
      const detail = await ports.assets.handleAssetsUse(
        ctx.auth,
        { action: 'get', assetId, ...(versionId ? { versionId } : {}) },
        { compatAlias: false, entrySurface: 'studio' },
      );
      const asset = isPlainRecord(detail.asset) ? detail.asset : undefined;
      if (!asset || asset.trashed === true || typeof asset.trashedAt === 'number') {
        throw new CloudError('NOT_FOUND', `Asset '${assetId}' is not available for import.`, { status: 404, applied: false });
      }
      if (!versionId) {
        versionId =
          typeof asset.currentVersionId === 'string' && asset.currentVersionId.trim()
            ? asset.currentVersionId.trim()
            : undefined;
      }
      if (!versionId) {
        throw new CloudError('NOT_FOUND', `Asset '${assetId}' has no importable version.`, { status: 404, applied: false });
      }
      const name =
        typeof args.name === 'string' && args.name.trim()
          ? args.name.trim()
          : typeof params.name === 'string' && params.name.trim()
            ? params.name.trim()
            : undefined;
      let imported;
      try {
        imported = await ports.importAssets.importItems(ctx.auth, {
          projectId,
          requestId,
          items: [
            {
              itemId: `library-${assetId}-${versionId}`,
              source: { kind: 'library_asset', assetId, versionId },
              ...(name ? { name } : {}),
            },
          ],
        });
      } catch (error) {
        if (isCloudError(error) && (error.status === 404 || error.code === 'PROJECT_NOT_FOUND' || error.code === 'NOT_FOUND')) {
          throw new CloudError(
            error.code,
            `${error.message} Note: opendesign_asset_write(action="import", assetId, params.projectId) imports into Motion projects; for TV canvas nodes, bind library assetId directly via opendesign_studio_action(studio="tv", action="bind_node_asset", projectId, params={ nodeId, assetId }).`,
            { status: error.status, applied: error.applied, details: error.details },
          );
        }
        throw error;
      }
      return { result: imported as unknown as Args, workId: projectId };
    }

    if (outputs || projectId) {
      requireScopes(ctx.auth, ['assets:read', 'assets:write', 'projects:read']);
      assertPilotWritable(ctx.auth);
      const revisions = ctx.shelfRevisions ?? {};
      let call: CloudAssetIndexCall;
      if (!projectId) {
        const outputPath = normalizeGameAssetPath(params.path);
        if (outputPath.split('/').some(part => part.startsWith('.'))) {
          throw new ToolInputError('Conversation outputs must use a visible assets/ path.', 'params', 'invalid_format');
        }
        call = { outputPath, revisions };
      } else {
        if (projectId === '_outputs') {
          throw new ToolInputError(
            'OUTPUTS_NOT_A_PROJECT: "_outputs" is the conversation outputs folder, not a projectId. Example: opendesign_asset_write(action="import", params={ source: "conversation_outputs", path: "assets/example.png" }).',
            'params',
            'invalid_format',
          );
        }
        let paths: string[] | undefined;
        if (params.paths !== undefined) {
          if (!Array.isArray(params.paths) || params.paths.length === 0 || params.paths.length > 100) {
            throw new ToolInputError('params.paths must be a non-empty array of 1–100 game-relative assets/ paths.', 'params', 'invalid_format');
          }
          paths = params.paths.map(normalizeGameAssetPath);
        } else if (params.path !== undefined) {
          paths = [normalizeGameAssetPath(params.path)];
        }
        call = { gameId: projectId, ...(paths ? { paths } : {}), revisions };
      }
      if (typeof checkJobId === 'string') call.checkJobId = checkJobId;
      const displayName = args.name ?? params.name;
      if (!checkJobId && displayName !== undefined && (call.outputPath || call.paths?.length === 1)) {
        try { call.displayName = validateAssetDisplayName(displayName); }
        catch { throw new ToolInputError('Invalid asset display name.', 'name', 'invalid_format'); }
      }
      const indexGameAssets = ports.pilotGames?.indexGameAssets;
      if (!indexGameAssets) {
        throw new CloudError('SERVICE_UNAVAILABLE', 'Workspace asset indexing is unavailable.', { status: 503, applied: false });
      }
      try {
        const result = await indexGameAssets(claims, call);
        return { result, ...(projectId ? { workId: projectId } : {}) };
      } catch (error) {
        throw mapGameError(error);
      }
    }

    if (publicUrl) {
      requireScopes(ctx.auth, ['assets:write']);
      assertPilotWritable(ctx.auth);
      const requestId = typeof args.requestId === 'string' && args.requestId.trim() ? args.requestId.trim() : undefined;
      if (!requestId) {
        throw new ToolInputError('requestId is required when importing from a public HTTPS URL.', 'requestId', 'missing');
      }
      const fallbackName = (() => {
        try {
          const base = new URL(publicUrl).pathname.split('/').filter(Boolean).pop();
          return base && base.length <= 200 ? base : 'imported-asset';
        } catch {
          return 'imported-asset';
        }
      })();
      const name =
        typeof args.name === 'string' && args.name.trim()
          ? args.name.trim()
          : typeof params.name === 'string' && params.name.trim()
            ? params.name.trim()
            : fallbackName;
      const importFromPublicUrl = ports.assets?.importFromPublicUrl;
      if (!importFromPublicUrl) {
        throw new CloudError('SERVICE_UNAVAILABLE', 'Public URL asset import is unavailable.', { status: 503, applied: false });
      }
      const expectedModality =
        params.expectedModality === 'image' || params.expectedModality === 'video' || params.expectedModality === 'audio'
          ? params.expectedModality
          : undefined;
      const result = await importFromPublicUrl(ctx.auth, {
        url: publicUrl,
        name,
        requestId,
        ...(expectedModality ? { expectedModality } : {}),
        ...(typeof params.targetProjectId === 'string' ? { targetProjectId: params.targetProjectId } : {}),
        ...(typeof args.assetId === 'string' ? { targetAssetId: args.assetId } : {}),
        ...(typeof params.parentVersionId === 'string' ? { parentVersionId: params.parentVersionId } : {}),
      });
      return { result };
    }

    throw new ToolInputError(
      'Cloud asset import requires assetId + params.projectId + requestId (import a library asset into a Motion project), params.projectId (with optional params.path/paths under assets/ to register mounted game assets), or params.url (public HTTPS URL + requestId).',
      'params',
      'missing',
    );
  }

  // action === 'acquire_catalog'
  const catalogId =
    typeof args.catalogId === 'string' && args.catalogId.trim()
      ? args.catalogId.trim()
      : typeof params.catalogId === 'string' && params.catalogId.trim()
        ? params.catalogId.trim()
        : undefined;

  const gameKitRequest = resolveAcquireGameKitRequest(catalogId, params);
  if (gameKitRequest) {
    requireScopes(ctx.auth, ['assets:write', 'projects:write']);
    assertPilotWritable(ctx.auth);
    const gameId =
      typeof params.projectId === 'string' && params.projectId.trim()
        ? params.projectId.trim()
        : typeof params.gameId === 'string' && params.gameId.trim()
          ? params.gameId.trim()
          : undefined;
    if (!gameId) {
      throw new ToolInputError(
        'Pass the target mounted game as params.projectId to install a built-in game-kit runtime kit.',
        'params',
        'missing',
      );
    }
    if (!ports.pilotGames) {
      throw new CloudError('SERVICE_UNAVAILABLE', 'Game storage is unavailable.', { status: 503, applied: false });
    }
    const expectedRevision =
      typeof params.expectedRevision === 'string' && params.expectedRevision.trim()
        ? params.expectedRevision.trim()
        : typeof params.revision === 'string' && params.revision.trim()
          ? params.revision.trim()
          : undefined;
    let installed: unknown;
    try {
      installed = await ports.pilotGames.callGameTool(claims, {
        gameId,
        name: 'openmotion_game_install_runtime_kit',
        args: {
          id: gameId,
          kitIds: gameKitRequest.kitIds,
          ...(expectedRevision ? { expectedRevision } : {}),
        },
        write: true,
        revisions: ctx.shelfRevisions ?? {},
      });
    } catch (error) {
      throw mapGameError(error);
    }
    const record = isPlainRecord(installed) ? installed : { result: installed ?? null };
    return { result: { catalogId: gameKitRequest.catalogId, projectId: gameId, ...record }, workId: gameId };
  }

  if (!catalogId) {
    throw new ToolInputError('catalogId is required for action="acquire_catalog".', 'catalogId', 'missing');
  }

  if (BUILTIN_PROP_KIT_RE.test(catalogId)) {
    requireScopes(ctx.auth, ['assets:write', 'projects:write']);
    assertPilotWritable(ctx.auth);
    const gameId =
      typeof params.projectId === 'string' && params.projectId.trim()
        ? params.projectId.trim()
        : typeof params.gameId === 'string' && params.gameId.trim()
          ? params.gameId.trim()
          : '_outputs';
    if (!ports.pilotGames) {
      throw new CloudError('SERVICE_UNAVAILABLE', 'Game storage is unavailable.', { status: 503, applied: false });
    }
    const palette = typeof params.palette === 'string' && params.palette.trim() ? params.palette.trim() : undefined;
    let imported: unknown;
    try {
      imported = await ports.pilotGames.callGameTool(claims, {
        gameId,
        name: 'openmotion_game_import_game_prop',
        args: {
          ...(gameId === '_outputs' ? { source: 'conversation_outputs' } : { id: gameId }),
          catalogId,
          ...(palette ? { palette } : {}),
        },
        write: true,
        revisions: ctx.shelfRevisions ?? {},
      });
    } catch (error) {
      throw mapGameError(error);
    }
    const record = isPlainRecord(imported) ? imported : { result: imported ?? null };
    if (gameId === '_outputs') return { result: { catalogId, source: 'conversation_outputs', ...record } };
    return { result: { catalogId, projectId: gameId, ...record }, workId: gameId };
  }

  if (catalogId.startsWith(DESIGN_SYSTEM_CATALOG_PREFIX)) {
    const designSystemId = catalogId.slice(DESIGN_SYSTEM_CATALOG_PREFIX.length).trim();
    if (!isDesignCatalogId(designSystemId)) {
      throw new ToolInputError(
        `Invalid design system catalogId "${catalogId}". Use "design-system:<id>".`,
        'catalogId',
        'invalid_format',
      );
    }
    requireScopes(ctx.auth, ['projects:write']);
    assertPilotWritable(ctx.auth);
    const projectId =
      typeof params.projectId === 'string' && params.projectId.trim()
        ? params.projectId.trim()
        : undefined;
    if (!projectId) {
      throw new ToolInputError(
        'Pass the target mounted Design project as params.projectId to apply a design system.',
        'params',
        'missing',
      );
    }
    const applyDesignSystem = ports.pilotGames?.applyDesignSystem;
    if (!applyDesignSystem) {
      throw new CloudError('SERVICE_UNAVAILABLE', 'Design storage is unavailable.', { status: 503, applied: false });
    }
    const requestId =
      typeof args.requestId === 'string' && args.requestId.trim()
        ? args.requestId.trim()
        : undefined;
    if (
      params.expectedRevision !== undefined
      && (typeof params.expectedRevision !== 'string' || !params.expectedRevision.trim())
    ) {
      throw new ToolInputError(
        'params.expectedRevision must be a non-empty string when provided.',
        'params',
        'invalid_format',
      );
    }
    const expectedRevision =
      typeof params.expectedRevision === 'string' && params.expectedRevision.trim()
        ? params.expectedRevision.trim()
        : undefined;
    let applied: Record<string, unknown>;
    try {
      applied = await applyDesignSystem(claims, {
        projectId,
        designSystemId,
        ...(requestId ? { requestId } : {}),
        ...(expectedRevision ? { expectedRevision } : {}),
        revisions: ctx.shelfRevisions ?? {},
      });
    } catch (error) {
      throw mapGameError(error);
    }
    const files = Array.isArray(applied.files) ? applied.files : [];
    const revision =
      typeof applied.revision === 'string' && applied.revision.trim()
        ? applied.revision.trim()
        : undefined;
    const linkedEntry =
      typeof applied.linkedEntry === 'string' || applied.linkedEntry === null
        ? applied.linkedEntry
        : undefined;
    return {
      result: {
        catalogId: `${DESIGN_SYSTEM_CATALOG_PREFIX}${designSystemId}`,
        projectId,
        designSystemId,
        files,
        ...(linkedEntry !== undefined ? { linkedEntry } : {}),
        ...(revision ? { revision } : {}),
      },
      workId: projectId,
    };
  }

  throw new ToolInputError(
    `Catalog item "${catalogId}" cannot be acquired directly in cloud. Use opengame-kits:<category>/<name> for standalone props, game-kit:<id> or design-system:<id> with params.projectId, or action="import" with params.url for downloadable public HTTPS assets.`,
    'catalogId',
    'invalid_enum',
  );
}

export async function handlePilotProjectReadExtra(
  ctx: McpDispatchContext,
  ports: McpDomainPorts,
  rawArgs: Args,
  claims: PilotTurnClaims,
  mapGameError: (error: unknown) => unknown,
): Promise<{ result: Args; workId?: string }> {
  const def = pilotTurnToolsByName.get('opendesign_project_read')!;
  const design = rawArgs.studio === 'design';
  if (design && typeof rawArgs.action === 'string' && rawArgs.action !== 'get' && rawArgs.action !== 'list') {
    throw new ToolInputError(
      `UNSUPPORTED_ACTION: opendesign_project_read(studio="design") only supports action="list" or action="get" (got "${rawArgs.action}"). Example: opendesign_project_read(studio="design", action="list").`,
      'action',
      'invalid_enum',
    );
  }
  const input = design ? rawArgs : normalizeGameKernelArgs('opendesign_project_read', rawArgs) as Args;
  validateInput(design ? pilotDesignReadSchema : def.inputSchema, input);
  requireScopes(ctx.auth, ['projects:read']);

  if (design) {
    const designAction = String(input.action || 'get');
    if (designAction === 'list') {
      if (input.projectId !== undefined) {
        throw new ToolInputError(
          'INVALID_COMBINATION: Omit projectId when listing design projects (use action="get" to read a specific project). Example: opendesign_project_read(studio="design", action="list").',
          'projectId',
          'invalid_combination',
        );
      }
      const listDesigns = ports.pilotGames?.listDesigns;
      if (!listDesigns) {
        throw new CloudError('SERVICE_UNAVAILABLE', 'Design listing is unavailable.', { status: 503, applied: false });
      }
      try {
        const result = await listDesigns(claims, {
          ...(typeof input.limit === 'number' ? { limit: input.limit } : {}),
          ...(typeof input.cursor === 'string' ? { cursor: input.cursor } : {}),
        });
        return { result };
      } catch (error) {
        throw mapGameError(error);
      }
    }
    if (input.limit !== undefined || input.cursor !== undefined) {
      throw new ToolInputError(
        'limit and cursor are only supported for action="list".',
        input.limit !== undefined ? 'limit' : 'cursor',
        'invalid_combination',
      );
    }
    const id = typeof input.projectId === 'string' ? input.projectId.trim() : '';
    if (!id) throw new ToolInputError('A mounted design projectId is required.', 'projectId', 'missing');
    if (id === '_outputs') {
      throw outputsNotAProjectError('design', 'project_read');
    }
    const getDesign = ports.pilotGames?.getDesign;
    if (!getDesign) {
      throw new CloudError('SERVICE_UNAVAILABLE', 'Design storage is unavailable.', { status: 503, applied: false });
    }
    try {
      const { studio, projectId, access, mount } = await getDesign(claims, id);
      return { result: { studio, projectId, access, mount }, workId: id };
    } catch (error) {
      throw mapGameError(error);
    }
  }

  const action = String(input.action);
  if (action === 'list') {
    if (input.projectId !== undefined) {
      throw new ToolInputError(
        'INVALID_COMBINATION: Omit projectId when listing games. Example: opendesign_project_read(studio="game", action="list").',
        'projectId',
        'invalid_combination',
      );
    }
    const listGames = ports.pilotGames?.listGames;
    if (!listGames) {
      throw new CloudError('SERVICE_UNAVAILABLE', 'Game listing is unavailable.', { status: 503, applied: false });
    }
    try {
      const result = await listGames(claims, {
        ...(typeof input.limit === 'number' ? { limit: input.limit } : {}),
        ...(typeof input.cursor === 'string' ? { cursor: input.cursor } : {}),
      });
      return { result };
    } catch (error) {
      throw mapGameError(error);
    }
  }

  // action === 'versions'
  const projectId = typeof input.projectId === 'string' && input.projectId.trim() ? input.projectId.trim() : undefined;
  if (!projectId) {
    throw new ToolInputError('projectId is required for opendesign_project_read(studio="game", action="versions").', 'projectId', 'missing');
  }
  if (projectId === '_outputs') {
    throw outputsNotAProjectError('game', 'project_read');
  }
  const getGameVersions = ports.pilotGames?.getGameVersions;
  if (!getGameVersions) {
    throw new CloudError('SERVICE_UNAVAILABLE', 'Game version inspection is unavailable.', { status: 503, applied: false });
  }
  try {
    const result = await getGameVersions(claims, {
      gameId: projectId,
      revisions: ctx.shelfRevisions ?? {},
    });
    return { result, workId: projectId };
  } catch (error) {
    throw mapGameError(error);
  }
}

export async function handlePilotPublishCloudWeb(
  ctx: McpDispatchContext,
  ports: McpDomainPorts,
  rawArgs: Args,
  claims: PilotTurnClaims,
  mapGameError: (error: unknown) => unknown,
): Promise<{ result: Args; workId?: string }> {
  const input = normalizeGameKernelArgs('opendesign_publish', rawArgs) as Args;
  const rawAction = typeof input.action === 'string' ? input.action : undefined;
  if (rawAction === 'publish' || rawAction === 'deploy' || rawAction === 'unpublish') {
    throw new CloudError(
      'FORBIDDEN',
      'Creating, updating, or stopping public HTTPS links requires user confirmation in Studio\'s Publish/Share panel and cannot be invoked directly from a Pilot turn.',
      { status: 403, applied: false, details: { legacyCode: 'CLOUD_PUBLISH_REQUIRES_STUDIO_APPROVAL' } },
    );
  }

  const def = pilotTurnToolsByName.get('opendesign_publish')!;
  validateInput(def.inputSchema, input);

  const action = String(input.action);
  const studio = typeof input.studio === 'string' ? input.studio : 'game';
  const projectId = typeof input.projectId === 'string' && input.projectId.trim() ? input.projectId.trim() : undefined;
  if (!projectId) {
    throw new ToolInputError(`Pass the ${studio === 'design' ? 'design project' : 'game'} as projectId.`, 'projectId', 'missing');
  }

  if (action !== 'status' && action !== 'deploy_status') {
    throw new ToolInputError(
      `UNSUPPORTED_ACTION: Unsupported cloud_web action "${action}". Use "status" or "deploy_status" to inspect live link status. Example: opendesign_publish(target="cloud_web", studio="${studio}", action="status", projectId="${projectId}").`,
      'action',
      'invalid_enum',
    );
  }

  requireScopes(ctx.auth, ['projects:read']);
  if (projectId === '_outputs' && (studio === 'design' || studio === 'game')) {
    throw outputsNotAProjectError(studio, 'publish');
  }
  if (studio === 'design') {
    if (!ports.designPublication) {
      throw new CloudError('SERVICE_UNAVAILABLE', 'Design publication service is unavailable.', { status: 503, applied: false });
    }
    const getDesign = ports.pilotGames?.getDesign;
    if (!getDesign) {
      throw new CloudError('SERVICE_UNAVAILABLE', 'Design storage is unavailable.', { status: 503, applied: false });
    }
    try {
      await getDesign(claims, projectId);
    } catch (error) {
      throw mapGameError(error);
    }
    const status = await ports.designPublication.status(ctx.auth, projectId, undefined, { allowPilotTurn: true });
    return {
      workId: projectId,
      result: {
        studio: 'design',
        target: 'cloud_web',
        ...(status as unknown as Args),
      },
    };
  }
  if (!ports.gamePublication) {
    throw new CloudError('SERVICE_UNAVAILABLE', 'Game publication service is unavailable.', { status: 503, applied: false });
  }
  // Scope cloud_web status reads to games mounted in the current Pilot conversation when listing is wired.
  if (ports.pilotGames?.listGames) {
    let listed: Args;
    try {
      listed = await ports.pilotGames.listGames(claims, { limit: 200 });
    } catch (error) {
      throw mapGameError(error);
    }
    const mountedGames = Array.isArray(listed.games) ? listed.games : [];
    const isMounted = mountedGames.some(
      entry => isPlainRecord(entry) && (entry.projectId === projectId || entry.id === projectId),
    );
    if (!isMounted) {
      const hint = projectId === '_outputs'
        ? 'It refers to the conversation outputs folder (_outputs), not a game project. Call opendesign_project_write(action="create", studio="game", requestId=..., prompt=...) first.'
        : mountedGames.length === 0
          ? '0 game projects are currently mounted. Call opendesign_project_write(action="create", studio="game", requestId=..., prompt=...) first.'
          : 'Call opendesign_project_read(action="list", studio="game") to see mounted game project IDs.';
      throw new CloudError('FORBIDDEN', `Game ${projectId} is not mounted in this conversation. ${hint}`, {
        status: 403,
        applied: false,
        details: { legacyCode: 'project_not_mounted' },
      });
    }
  }

  const status = await ports.gamePublication.status(ctx.auth, projectId);
  return {
    workId: projectId,
    result: {
      studio: 'game',
      target: 'cloud_web',
      ...(status as unknown as Args),
    },
  };
}

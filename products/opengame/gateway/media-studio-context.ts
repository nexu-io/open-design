import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { WorkspaceStore } from '../workspace.ts';

export type ResolvedMediaStudioContext = {
  studioId: string;
  templateId?: string;
  gameId?: string;
  hubId?: string;
};

export type MediaStudioAttributionFields = {
  templateId?: string;
  gameId?: string;
  hubId?: string;
};

const SAFE_MEDIA_STUDIO_IDS = new Set(['game', 'motion', 'design', 'assets', 'unknown']);
const SAFE_MEDIA_ENTITY_ID_RE = /^[A-Za-z0-9_.-]{1,128}$/;

function validMediaEntityId(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '.' || trimmed === '..' || !SAFE_MEDIA_ENTITY_ID_RE.test(trimmed)) return undefined;
  return trimmed;
}

function readLocalGameMetadata(rootDirectory: string, candidateId: string): { source?: string; remixOf?: string | null } | null {
  if (!validMediaEntityId(candidateId)) return null;
  const gamesRoot = path.resolve(rootDirectory, 'games');
  const gameMetaPath = path.resolve(gamesRoot, candidateId, 'game.json');
  if (!gameMetaPath.startsWith(gamesRoot + path.sep) || !existsSync(gameMetaPath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(gameMetaPath, 'utf8')) as { source?: unknown; remixOf?: unknown };
    return {
      source: typeof parsed.source === 'string' ? parsed.source : undefined,
      remixOf: typeof parsed.remixOf === 'string' ? parsed.remixOf : null,
    };
  } catch {
    // fail-open: corrupt or partial local game.json falls back to studio-level attribution
    return {};
  }
}

export function pickMediaAttributionFields(source: MediaStudioAttributionFields): MediaStudioAttributionFields {
  return {
    ...(source.templateId ? { templateId: source.templateId } : {}),
    ...(source.gameId ? { gameId: source.gameId } : {}),
    ...(source.hubId ? { hubId: source.hubId } : {}),
  };
}

export function pickMediaContextArgs(args: Record<string, unknown>): Record<string, unknown> {
  return {
    ...(args.projectId !== undefined ? { projectId: args.projectId } : {}),
    ...(args.studioId !== undefined ? { studioId: args.studioId } : {}),
    ...(args.gameId !== undefined ? { gameId: args.gameId } : {}),
    ...(args.templateId !== undefined ? { templateId: args.templateId } : {}),
    ...(args.hubId !== undefined ? { hubId: args.hubId } : {}),
  };
}

export function resolveMediaStudioContext(
  store: WorkspaceStore,
  args: Record<string, unknown> = {},
  options?: { projectId?: string; defaultStudioId?: string },
): ResolvedMediaStudioContext {
  const rootDirectory = (store.workspaceStore ?? store).directory;
  const rawStudio = typeof args.studioId === 'string' ? args.studioId.trim().toLowerCase() : undefined;
  const explicitStudio = rawStudio && SAFE_MEDIA_STUDIO_IDS.has(rawStudio) ? rawStudio : undefined;
  let templateId = validMediaEntityId(args.templateId);
  const gameId = validMediaEntityId(args.gameId);
  const hubId = validMediaEntityId(args.hubId);
  const projectId = validMediaEntityId(options?.projectId ?? args.projectId);

  if (gameId) {
    const gameMeta = readLocalGameMetadata(rootDirectory, gameId);
    const isBlankMineGame = gameMeta?.source === 'mine' && !validMediaEntityId(gameMeta.remixOf);
    if (!templateId) {
      templateId = gameMeta?.source === 'mine' ? validMediaEntityId(gameMeta.remixOf) : gameId;
    }
    return {
      studioId: explicitStudio ?? 'game',
      ...(templateId ? { templateId } : {}),
      ...(!isBlankMineGame || templateId ? { gameId } : {}),
      ...(hubId ? { hubId } : {}),
    };
  }

  if (projectId) {
    try {
      const motionProject = store.projectCatalog().projects.find(p => p.id === projectId);
      if (motionProject) {
        const projectTemplateId = validMediaEntityId(motionProject.templateId);
        return {
          studioId: explicitStudio ?? 'motion',
          ...(templateId ?? projectTemplateId ? { templateId: templateId ?? projectTemplateId } : {}),
          ...(hubId ? { hubId } : {}),
        };
      }
    } catch {
      // fail-open: unreadable project catalog continues probing local game/design stores
    }

    const gameMeta = readLocalGameMetadata(rootDirectory, projectId);
    if (gameMeta) {
      const isBlankMineGame = gameMeta.source === 'mine' && !validMediaEntityId(gameMeta.remixOf);
      if (!templateId) {
        templateId = gameMeta.source === 'mine' ? validMediaEntityId(gameMeta.remixOf) : projectId;
      }
      return {
        studioId: explicitStudio ?? 'game',
        ...(templateId ? { templateId } : {}),
        ...(!isBlankMineGame || templateId ? { gameId: projectId } : {}),
        ...(hubId ? { hubId } : {}),
      };
    }

    const designsRoot = path.resolve(rootDirectory, 'designs');
    const designDir = path.resolve(designsRoot, projectId);
    if (designDir.startsWith(designsRoot + path.sep) && existsSync(designDir)) {
      return {
        studioId: explicitStudio ?? 'design',
        ...(templateId ? { templateId } : {}),
        ...(hubId ? { hubId } : {}),
      };
    }
  }

  return {
    studioId: explicitStudio ?? options?.defaultStudioId ?? 'unknown',
    ...(templateId ? { templateId } : {}),
    ...(hubId ? { hubId } : {}),
  };
}

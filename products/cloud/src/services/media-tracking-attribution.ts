/**
 * OpenDesign Tracking v2 attribution resolver for `/api/media/generate`.
 *
 * Cleanly separates all three media-generation entry buckets using canonical v2 fields:
 * 1. Direct UI / API / External MCP standalone generation -> `caller = user | external_client`, `work_type = none`
 * 2. SuperAgent standalone conversation media -> `caller = own_agent`, `work_type = none`, `studio = super_agent`
 * 3. In-project media asset generation -> `caller = user | own_agent | external_client`, `work_id = <id>`,
 *    `work_type = game | motion | prototype | ppt | website | design`
 */
import { and, eq } from 'drizzle-orm';
import { designScenarioToV2WorkType } from '../../shared/cloud-tracking-bridge.ts';
import { normalizeStudio, normalizeWorkType } from '../../tracking/v2/contract.ts';
import type { V2Caller, V2Studio, V2WorkType } from '../../tracking/v2/enums.ts';
import { agentChatProjects } from '../db/schema/agent-conversations.ts';
import { designProjects } from '../db/schema/design-projects.ts';
import { workspaceGames } from '../db/schema/games.ts';
import { projects } from '../db/schema/projects.ts';

export interface MediaProjectAttribution {
  readonly workType: V2WorkType;
  readonly studio: V2Studio;
}

export interface MediaGenerateAttributionInput {
  readonly caller: V2Caller;
  readonly isPilotTurn: boolean;
  readonly projectId: string | null;
  readonly explicitStudio?: unknown;
  readonly explicitWorkType?: unknown;
  readonly resolvedProject?: MediaProjectAttribution | null;
}

export interface MediaGenerateAttributionResult {
  readonly studio: V2Studio;
  readonly workType: V2WorkType;
}

export interface CloudProjectAttributionLookupInput {
  readonly workspaceId: string;
  readonly userId: string;
  readonly projectId: string;
  readonly chatId?: string | null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function workTypeFromExplicitStudio(studio: V2Studio): V2WorkType | null {
  if (studio === 'game') return 'game';
  if (studio === 'motion' || studio === 'tv') return 'motion';
  if (studio === 'design') return 'design';
  return null;
}

/**
 * Resolves a project's canonical OpenDesign v2 `studio` and `work_type` from cloud stores for ANY caller
 * (`user`, `external_client`, or `own_agent` Pilot turn).
 *
 * Lookup order:
 * 1. Conversation project binding (`agent_chat_projects`) when `chatId` is available
 * 2. Design Studio store (`design_projects`) — maps scenario to `ppt` | `prototype` | `website` | `design`
 * 3. Game Studio store (`games`) — maps to `game`
 * 4. Motion Studio store (`projects`, UUID-only) — maps to `motion`
 *
 * Best-effort: returns `null` when no store matches or the database is unavailable.
 */
export async function resolveCloudProjectMediaAttribution(
  // Accept Drizzle DB instances and lightweight test doubles that implement `.select(...)`.
  db: { select?: (...args: any[]) => any } | null | undefined,
  input: CloudProjectAttributionLookupInput,
): Promise<MediaProjectAttribution | null> {
  if (!db || typeof db.select !== 'function') return null;
  const queryDb = db as { select: (...args: any[]) => any };
  const projectId = input.projectId.trim();
  if (!projectId) return null;

  const lookupDesignProject = async (): Promise<MediaProjectAttribution | null> => {
    const [designRow] = await queryDb
      .select({ data: designProjects.data })
      .from(designProjects)
      .where(
        and(
          eq(designProjects.workspaceId, input.workspaceId),
          eq(designProjects.userId, input.userId),
          eq(designProjects.projectId, projectId),
        ),
      )
      .limit(1);
    if (!designRow || designRow.data?.trashedAt) return null;
    const scenario = typeof designRow.data?.scenario === 'string' ? designRow.data.scenario : undefined;
    return {
      workType: designScenarioToV2WorkType(scenario),
      studio: 'design',
    };
  };

  try {
    // 1. Check active conversation project binding first when chatId is present.
    const chatId = typeof input.chatId === 'string' && input.chatId.trim() ? input.chatId.trim() : null;
    if (chatId) {
      const [bound] = await queryDb
        .select({ studio: agentChatProjects.studio })
        .from(agentChatProjects)
        .where(
          and(
            eq(agentChatProjects.workspaceId, input.workspaceId),
            eq(agentChatProjects.userId, input.userId),
            eq(agentChatProjects.chatId, chatId),
            eq(agentChatProjects.projectId, projectId),
          ),
        )
        .limit(1);
      if (bound?.studio === 'game') {
        return { workType: 'game', studio: 'game' };
      }
      if (bound?.studio === 'motion') {
        return { workType: 'motion', studio: 'motion' };
      }
      if (bound?.studio === 'tv') {
        return { workType: 'motion', studio: 'tv' };
      }
      if (bound?.studio === 'design') {
        return (await lookupDesignProject()) ?? { workType: 'design', studio: 'design' };
      }
    }

    // 2. Direct lookup across cloud project stores so user & external_client calls resolve accurately too.
    const designAttr = await lookupDesignProject();
    if (designAttr) return designAttr;

    const [gameRow] = await queryDb
      .select({ gameId: workspaceGames.gameId })
      .from(workspaceGames)
      .where(
        and(
          eq(workspaceGames.workspaceId, input.workspaceId),
          eq(workspaceGames.userId, input.userId),
          eq(workspaceGames.gameId, projectId),
        ),
      )
      .limit(1);
    if (gameRow) {
      return { workType: 'game', studio: 'game' };
    }

    if (UUID_RE.test(projectId)) {
      const [motionRow] = await queryDb
        .select({ id: projects.id })
        .from(projects)
        .where(and(eq(projects.workspaceId, input.workspaceId), eq(projects.id, projectId)))
        .limit(1);
      if (motionRow) {
        return { workType: 'motion', studio: 'motion' };
      }
    }
  } catch {
    // Best-effort project work_type lookup; never block media generation submission.
  }

  return null;
}

/**
 * Resolves the canonical OpenDesign v2 `studio` and `work_type` for a `/api/media/generate` job
 * without blindly defaulting cloud Agent turns to `game`.
 */
export function resolveMediaGenerateTrackingAttribution(
  input: MediaGenerateAttributionInput,
): MediaGenerateAttributionResult {
  const hasExplicitStudio =
    typeof input.explicitStudio === 'string' && input.explicitStudio.trim().length > 0;
  const normalizedExplicitStudio = hasExplicitStudio
    ? normalizeStudio(input.explicitStudio as string)
    : null;
  const hasExplicitWorkType =
    typeof input.explicitWorkType === 'string' && input.explicitWorkType.trim().length > 0;

  let workType: V2WorkType;
  if (hasExplicitWorkType) {
    workType = normalizeWorkType(input.explicitWorkType as string);
  } else if (input.projectId) {
    workType =
      input.resolvedProject?.workType ??
      (normalizedExplicitStudio ? workTypeFromExplicitStudio(normalizedExplicitStudio) : null) ??
      'motion';
  } else {
    // Standalone generation (no bound project): always `none`, including Pilot SuperAgent turns.
    workType = 'none';
  }

  let studio: V2Studio;
  if (normalizedExplicitStudio) {
    studio = normalizedExplicitStudio;
  } else if (input.projectId && input.resolvedProject) {
    studio = input.resolvedProject.studio;
  } else if (input.isPilotTurn || input.caller === 'own_agent') {
    studio =
      workType === 'game'
        ? 'game'
        : workType === 'motion'
          ? 'motion'
          : workType === 'prototype' || workType === 'ppt' || workType === 'website' || workType === 'design'
            ? 'design'
            : 'super_agent';
  } else if (input.projectId) {
    studio = 'motion';
  } else {
    studio = 'none';
  }

  return { studio, workType };
}

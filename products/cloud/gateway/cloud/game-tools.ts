/**
 * Game tools for the cloud Pilot Agent (OPEND-6188).
 *
 * In the cloud a game's files live in Shelf, and the Agent writes them in its Pilot sandbox. Before each MCP call
 * Pilot commits the sandbox to new Shelf revisions and names them in `X-Shelf-Revisions` (a JSON object keyed by Shelf
 * project ID; `X-Shelf-Revision` when one project is mounted); the tools here run against exactly the revision of the
 * game they act on. A turn may act only on the games its conversation has mounted, and write only the writable ones
 * (OPEND-6489):
 *
 * - `get` reads the revision from Shelf.
 * - `validate`, `compliance_audit` and `publish` copy the revision into a temporary snapshot laid out like a
 *   local workspace (`<tmp>/games/<id>/`, with the game's metadata) and run the same game-projects operations the
 *   local MCP uses against it. The snapshot is removed afterwards.
 * - `capture_cover` takes no screenshot (OPEND-6125): the Agent screenshots the game with its sandbox browser and
 *   saves `assets/cover.png`, which Pilot's commit puts in the revision. The tool checks the file is there and not blank, and points
 *   the game's cover at it.
 * - `set_status` and `update_meta` change the game record through the local MCP code path.
 * - `trailer` starts a trailer of the committed revision, or reads its progress (OPEND-6533): the revision is recorded
 *   on worker-render and rendered with the cloud export, and the MP4 is kept in Shelf beside the game.
 *
 * Reading files, simulating logic and playtesting are not offered here (OPEND-6301): the Agent reads the mounted
 * project directory and plays the game in its own sandbox.
 */
import { shelfGameTuning } from './shelf/game-tuning.ts';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import type { CloudAssetIndexCall } from '../../src/mcp/tool-dispatcher.ts';
import type { PilotShelfRevisions, PilotTurnClaims } from '../../src/auth/pilot-turn-token.ts';
import type { ChatProjectRecord, ChatProjectStores } from '../../src/contracts/agent-chat-projects.ts';
import { GameBundleFiles, type GameFileLocation } from '../../src/services/game-bundle-files.ts';
import { designProjectsFor, type DesignProjects } from '../../design-projects.ts';
import { isUnmodifiedDesignStarterPlaceholder, normalizeDesignScenario, type DesignProjectDetail } from '../../shared/design-project.ts';
export { isUnmodifiedDesignStarterPlaceholder };
import { analyzeImageFrame, copyGameRevision, dispatchGameTool, GameError, gameProjectsFor, validateSelfTestReportInput, type GameProjects, type GameRevisionCopy } from '../../game-projects.ts';
import { projectMountPath } from '../../shared/agent-projects.ts';
import { isCloudDataOwner, type CloudDataOwner } from '../../shared/cloud-data-dir.ts';
import type { GameSelfTestReport } from '../../shared/game-contract.ts';
import type { GameRuntimeKitId } from '../../shared/game-runtime-kit.ts';
import { remixStateCustomization } from '../../shared/game-remix-inject.ts';
import type { WorkspaceStore } from '../../workspace.ts';
import { superAgentConversations } from '../super-agent.ts';
import { playableFilesDigest } from './pilot/delivery.ts';
import { PilotSessionError, type PilotProjectMount } from './pilot/sessions.ts';
import { listShelfFilesAt, loadShelfSdk, verifyShelfRevision, type ShelfClient, type ShelfFileEntry } from './shelf/client.ts';
import { gameMediaFiles, libraryAccessFor } from './shelf/library-index.ts';
import { chatOutputsShelfProject, namedOutputFiles, OUTPUTS_MOUNT } from './shelf/outputs.ts';

export const CLOUD_GAME_TOOL_NAMES = [
  'openmotion_game_get',
  'openmotion_game_search_game_props',
  'openmotion_game_import_game_prop',
  'openmotion_game_install_runtime_kit',
  'openmotion_game_tune',
  'openmotion_game_customize',
  'openmotion_game_validate',
  'openmotion_game_compliance_audit',
  'openmotion_game_capture_cover',
  'openmotion_game_set_status',
  'openmotion_game_update_meta',
  'openmotion_game_publish',
  'openmotion_game_trailer',
] as const;

export type CloudGameToolCall = {
  gameId: string;
  name: string;
  args: Record<string, unknown>;
  /** Whether the operation changes the game; a read-only mount refuses it. */
  write: boolean;
  revisions: PilotShelfRevisions;
};

/** A game the Agent creates, or copies from one its conversation has mounted (OPEND-6489). */
export type CloudGameCreateCall = {
  action: 'create' | 'duplicate';
  /** The Agent's request ID: repeating the call returns the same game and mounts it again. */
  requestId: string;
  /** The game to copy; `duplicate` only. */
  sourceGameId?: string;
  /** The brief of a new game; `create` only. */
  fields?: {
    prompt?: string;
    title?: string;
    genre?: string;
    style?: string;
    setting?: string;
    orientation?: string;
    playableAd?: boolean;
    runtimeKits?: GameRuntimeKitId[];
  };
};

export type CloudGameCreated = {
  studio: 'game';
  projectId: string;
  title: string;
  status: string;
  mount: { path: string; writable: boolean };
  /** Present and true when this turn already created a game and this call returned it instead of creating another. */
  alreadyExists?: true;
  /** Guidance telling the Agent to continue working on the existing game of this turn. */
  note?: string;
};

/** A design project the Agent creates for its conversation (OPEND-6489). */
export type CloudDesignCreateCall = {
  /** The Agent's request ID: repeating the call returns the same project and mounts it again. */
  requestId: string;
  title?: string;
  scenario?: string;
  templateId?: string;
  designSystemId?: string;
};

export type CloudDesignCreated = {
  studio: 'design';
  projectId: string;
  title: string;
  scenario: string;
  entry: string;
  mount: { path: string; writable: boolean };
};

export type CloudDesignApplySystemCall = {
  projectId: string;
  designSystemId: string;
  requestId?: string;
  expectedRevision?: string;
  revisions: PilotShelfRevisions;
};

export type CloudDesignAppliedSystem = {
  studio: 'design';
  projectId: string;
  designSystemId: string;
  files: string[];
  linkedEntry: string | null;
  revision: string;
};

type ProjectMounter = (
  owner: CloudDataOwner,
  claims: PilotTurnClaims,
  project: Pick<ChatProjectRecord, 'projectId' | 'shelfProjectId' | 'access'>,
  options?: { remount?: boolean },
) => Promise<PilotProjectMount>;

export type CloudGameToolsOptions = {
  /** The owner's workspace store, the one the cloud bridge serves their requests from. */
  storeFor(owner: CloudDataOwner): Promise<WorkspaceStore>;
  shelf: ShelfClient | undefined;
  /** The projects each conversation has mounted; a turn may act only on these. */
  projects: ChatProjectStores | undefined;
  /** Mounts a project into the turn's Pilot session; by default with the turn's own grant. */
  mountProject?: ProjectMounter;
  /** How long Shelf may wait for the named revision to become visible. */
  revisionWaitMs?: number;
  /** How long a concurrent `create` waits for an in-flight `create` in the same turn before returning 503. */
  turnCreateWaitMs?: number;
  /** Backoff before retrying once when dynamic mount/remount collides with a concurrent shell command (`mount_conflict`). */
  mountConflictRetryMs?: number;
  /** Where revision snapshots are created; the system temporary directory by default. */
  tmpDir?: string;
};

export type CloudGameTools = {
  isPilotTurnActive(claims: PilotTurnClaims): Promise<boolean>;
  /** Stops the turn the token names while it still runs; the conversation shows `reason` (OPEND-6489). */
  stopPilotTurn(claims: PilotTurnClaims, reason: string): Promise<void>;
  callGameTool(claims: PilotTurnClaims, call: CloudGameToolCall): Promise<unknown>;
  /**
   * Creates or copies a game for the turn's conversation, records it there as writable and mounts it into the
   * running Pilot session. A failed mount keeps the game and the record, so repeating the call mounts it again.
   */
  createGame(claims: PilotTurnClaims, call: CloudGameCreateCall): Promise<CloudGameCreated>;
  /** Creates a design project for the turn's conversation, records it there as writable and mounts it, as `createGame`. */
  createDesign(claims: PilotTurnClaims, call: CloudDesignCreateCall): Promise<CloudDesignCreated>;
  /** Lists the games mounted in this Pilot conversation with their current metadata and mount access. */
  listGames(claims: PilotTurnClaims, options?: { limit?: number; cursor?: string }): Promise<Record<string, unknown>>;
  /** Lists the design projects mounted in this Pilot conversation with their current metadata and mount access. */
  listDesigns(claims: PilotTurnClaims, options?: { limit?: number; cursor?: string }): Promise<Record<string, unknown>>;
  /** Returns current Shelf revision info for a mounted game. */
  getGameVersions(
    claims: PilotTurnClaims,
    call: { gameId: string; revisions: PilotShelfRevisions },
  ): Promise<Record<string, unknown>>;
  /** Reads metadata for a design project mounted in this Pilot conversation. */
  getDesign(claims: PilotTurnClaims, projectId: string, options?: { syncAgentChange?: boolean }): Promise<Record<string, unknown>>;
  /** Applies a catalog design system directly into a mounted writable Design project in Shelf. */
  applyDesignSystem(claims: PilotTurnClaims, call: CloudDesignApplySystemCall): Promise<CloudDesignAppliedSystem>;
  /** Indexes mounted game assets or a single conversation output in the workspace library. */
  indexGameAssets(
    claims: PilotTurnClaims,
    call: CloudAssetIndexCall,
  ): Promise<Record<string, unknown>>;
};

/** Pilot commits before each call, so the revision is normally visible at once; this bounds replication lag. */
export const DEFAULT_REVISION_WAIT_MS = 10_000;
/** Bounded wait for a concurrent same-turn game creation on another replica (within the 30s Shelf/lock timeout). */
export const DEFAULT_TURN_CREATE_WAIT_MS = 10_000;
/** Dedicated turn-create key namespace, disjoint from `og-agent:<chatId>:<requestId>` used by duplicate and other callers. */
function turnCreateKey(chatId: string, turnId: string): string {
  return `og-agent-turn-create:${createHash('sha256').update(`${chatId}\n${turnId}`).digest('hex')}`;
}
/** The same bounds game exports use. */
const MAX_SNAPSHOT_FILES = 5000;
const MAX_SNAPSHOT_BYTES = 64 * 1024 * 1024;
const MAX_SCREENSHOT_BYTES = 16 * 1024 * 1024;
/** Where the Agent saves the cover it screenshots in its sandbox; the same path the local capture writes. */
const COVER_PATH = 'assets/cover.png';

const fail = (message: string, status: number, code: string) => new GameError(message, status, code, false);

function revisionUnavailable(revision: string) {
  return fail(`Shelf revision ${revision} is not available yet; retry the call.`, 503, 'shelf_revision_unavailable');
}

/** Maps a Shelf failure while pinning or listing a revision: a missing or unreachable revision is retryable. */
function shelfFailure(error: unknown, revision: string): unknown {
  const { ShelfError } = loadShelfSdk();
  if (!(error instanceof ShelfError)) return error;
  if (error.code === 'not_found' || error.code === 'unavailable' || error.code === 'conflict') return revisionUnavailable(revision);
  return fail(`Shelf request failed (${error.code})`, 502, 'shelf_error');
}

// A different file at either path means the whole pair must go into a separate folder.
async function missingPropFiles(
  shelf: ShelfClient,
  projectId: string,
  revision: string,
  folder: string,
  contents: ReadonlyMap<string, Buffer>,
) {
  const puts = [];
  for (const [name, body] of contents) {
    const path = `${folder}/${name}`;
    try {
      const file = await shelf.read({ projectId, path, revision, range: 'bytes=0-' + body.length });
      verifyShelfRevision(revision, file.revision ?? '');
      if (file.status !== 'ok' || !body.equals(file.body)) return null;
    } catch (error) {
      if ((error as { code?: string }).code !== 'not_found') throw error;
      puts.push({ path, body });
    }
  }
  return puts;
}

export function createCloudGameTools(options: CloudGameToolsOptions): CloudGameTools {
  const { storeFor, shelf, projects } = options;
  const mountProject: ProjectMounter = options.mountProject ?? (async (owner, claims, project, mountOpts) =>
    superAgentConversations(await storeFor(owner)).mountPilotProject(
      claims.chatId,
      claims.turnId,
      project,
      undefined,
      Boolean(mountOpts?.remount),
    ));
  const waitMs = options.revisionWaitMs ?? DEFAULT_REVISION_WAIT_MS;
  const turnCreateWaitMs = options.turnCreateWaitMs ?? DEFAULT_TURN_CREATE_WAIT_MS;
  const mountConflictRetryMs = options.mountConflictRetryMs ?? 1_200;

  async function mountWithConflictRetry(
    owner: CloudDataOwner,
    claims: PilotTurnClaims,
    project: Pick<ChatProjectRecord, 'projectId' | 'shelfProjectId' | 'access'>,
    mountOpts?: { remount?: boolean },
  ): Promise<PilotProjectMount> {
    try {
      return await mountProject(owner, claims, project, mountOpts);
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code;
      if (code !== 'mount_conflict') throw error;
      if (mountConflictRetryMs > 0) {
        await new Promise(resolve => setTimeout(resolve, mountConflictRetryMs));
      }
      return await mountProject(owner, claims, project, mountOpts);
    }
  }

  /**
   * Refreshes the running Pilot sandbox mount after a server-side Shelf commit (e.g. applyDesignSystem,
   * installRuntimeKits, importBuiltInProp, customize save, tune commit) so Pilot's FUSE mount and baseRevision
   * stay synced with Shelf HEAD instead of hitting stale lockless mount failures on the next tool call
   * (OPEND-8585, OPEND-8628).
   *
   * Strictly passes `{ remount: true }` without `force: true` so uncommitted local sandbox edits are never
   * overwritten; treats remount refusal/failure as non-fatal because the Shelf commit is already durable.
   */
  async function remountAfterShelfCommit(
    owner: CloudDataOwner,
    claims: PilotTurnClaims,
    project: Pick<ChatProjectRecord, 'projectId' | 'shelfProjectId' | 'access'>,
    meta: { tool: string; prevRevision?: string; nextRevision?: string },
  ): Promise<void> {
    // Idempotent no-op writes (e.g. prop/kit already byte-identical in Shelf) do not advance Shelf HEAD.
    if (meta.nextRevision && meta.prevRevision && meta.nextRevision === meta.prevRevision) {
      return;
    }
    try {
      await mountWithConflictRetry(owner, claims, project, { remount: true });
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code;
      const msg = error instanceof Error ? error.message : String(error);
      // Offline/synthetic unit tests or already-ended turns have no active Pilot session to remount.
      if (
        code === 'pilot_turn_ended'
        || code === 'pilot_unavailable'
        || code === 'ENOENT'
        || code === 'not_found'
        || code === 'CONVERSATION_NOT_FOUND'
        || msg === 'CONVERSATION_NOT_FOUND'
      ) {
        return;
      }
      // Best-effort post-commit refresh: never drop a durable Shelf commit receipt or retry with force=true
      // when Pilot refuses remount (e.g. 409 mount_conflict / open_write_handles on concurrent local edits).
      console.warn('[cloud-game-tools] Post-commit Pilot remount skipped/failed; keeping committed Shelf result', {
        chatId: claims.chatId,
        turnId: claims.turnId,
        projectId: project.projectId,
        shelfProjectId: project.shelfProjectId ?? null,
        tool: meta.tool,
        prevRevision: meta.prevRevision ?? null,
        nextRevision: meta.nextRevision ?? null,
        code: typeof code === 'string' ? code : null,
        error: msg,
      });
    }
  }
  // Shelf-bound games only: the data directory argument is used for games kept on disk, never here.
  const bundles = shelf ? new GameBundleFiles(tmpdir(), shelf) : undefined;

  const ownerOf = (claims: PilotTurnClaims) => ({ workspaceId: claims.workspaceId, userId: claims.userId });

  /**
   * Builds an actionable 403 `project_not_mounted` error so the model can recover immediately when it passes
   * `_outputs`, the conversation's outputs Shelf project ID, or any unmounted ID instead of creating a real project.
   */
  async function notMountedError(
    owner: CloudDataOwner,
    chatId: string,
    studio: 'game' | 'design',
    requestedId: string,
    mountedProjects: readonly ChatProjectRecord[],
  ): Promise<GameError> {
    const label = studio === 'game' ? 'Game' : 'Design project';
    const createHint = studio === 'game'
      ? 'opendesign_project_write(action="create", studio="game", requestId=..., prompt=...)'
      : 'opendesign_project_write(action="create", studio="design", requestId=..., title=..., scenario=...)';
    let isOutputsId = requestedId === OUTPUTS_MOUNT;
    if (!isOutputsId && requestedId) {
      const store = await storeFor(owner).catch(() => null);
      const chat = store ? await superAgentConversations(store).get(chatId).catch(() => null) : null;
      if (chatOutputsShelfProject(chat) === requestedId) isOutputsId = true;
    }
    if (isOutputsId) {
      return fail(
        `OUTPUTS_NOT_A_PROJECT: ${label} ${requestedId} is not mounted in this conversation: it refers to the conversation outputs folder (${OUTPUTS_MOUNT}), which is only for standalone media and loose files, not a ${studio} project. To index standalone media in ${OUTPUTS_MOUNT}, call opendesign_asset_write(action="import", params={ source: "conversation_outputs", path: "assets/<file>" }); otherwise call ${createHint} first to create and mount a real ${studio} project, copy or write your files into the returned mount path, then retry.`,
        403,
        'project_not_mounted',
      );
    }
    const mountedCount = mountedProjects.filter(project => project.studio === studio).length;
    if (mountedCount === 0) {
      return fail(
        `${label} ${requestedId} is not mounted in this conversation (0 ${studio} projects are currently mounted). Call ${createHint} first to create and mount a real ${studio} project, write your files into the returned mount path, then retry.`,
        403,
        'project_not_mounted',
      );
    }
    return fail(
      `${label} ${requestedId} is not mounted in this conversation. Call opendesign_project_read(action="list", studio="${studio}") to see mounted ${studio} project IDs, or create a new one with ${createHint}.`,
      403,
      'project_not_mounted',
    );
  }

  /**
   * Records a project the Agent created as one its conversation edits and mounts it into the running session. A
   * failed mount keeps the project and the record, so repeating the call with the same request ID mounts it again.
   */
  async function addAndMount(
    owner: CloudDataOwner,
    claims: PilotTurnClaims,
    project: Omit<ChatProjectRecord, 'addedAt'>,
    label: string,
  ): Promise<{ path: string; writable: boolean }> {
    const record = await projects!.forOwner(owner).add(claims.chatId, project);
    try {
      const mount = await mountWithConflictRetry(owner, claims, record);
      return { path: mount.path, writable: mount.writable };
    } catch (error) {
      if (error instanceof PilotSessionError) {
        throw fail(`${label} was created but could not be mounted: ${error.message} Repeat the call with the same requestId.`, 503, error.code);
      }
      throw error;
    }
  }

  /** Waits until Shelf shows `revision` for a Shelf project. */
  async function waitForShelfRevision(shelfProjectId: string, revision: string): Promise<void> {
    if (typeof revision !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/.test(revision)) {
      throw fail('A valid Shelf revision is required', 400, 'invalid_revision');
    }
    if (!shelf) throw fail('Shelf storage is not configured', 503, 'shelf_unavailable');
    try {
      const visible = await shelf.getRevision({ projectId: shelfProjectId, atLeast: revision, waitMs });
      // Revisions are opaque: when Shelf answers with another one, confirm the requested revision can be read.
      if (visible.revision !== revision) await shelf.list({ projectId: shelfProjectId, revision, limit: 1 });
    } catch (error) {
      throw shelfFailure(error, revision);
    }
  }

  async function writableOutputsProject(store: WorkspaceStore, chatId: string) {
    const chat = await superAgentConversations(store).get(chatId);
    const id = chatOutputsShelfProject(chat);
    if (!id || !chat.remote?.session?.mounts?.some(mount =>
      mount.projectId === OUTPUTS_MOUNT && mount.shelfProjectId === id && mount.access === 'rw'
    )) throw fail('Conversation outputs are not mounted writable.', 403, 'project_not_mounted');
    return { id, chat };
  }

  async function acquireOutputProp(owner: CloudDataOwner, claims: PilotTurnClaims, call: CloudGameToolCall) {
    if (!shelf) throw fail('Shelf storage is not configured', 503, 'shelf_unavailable');
    const { id: projectId } = await writableOutputsProject(await storeFor(owner), claims.chatId);
    const baseRevision = call.revisions.byProject ? call.revisions.byProject[projectId] : call.revisions.single;
    if (!baseRevision) throw fail('No Shelf revision was sent for conversation outputs.', 400, 'shelf_revision_required');
    await waitForShelfRevision(projectId, baseRevision);
    const { localKitBundle } = await import('../game-prop-catalog.ts');
    const { catalogId, palette } = call.args;
    const bundle = await localKitBundle(catalogId, palette);
    const category = String(catalogId).slice('opengame-kits:'.length).split('/')[0];
    const root = `assets/opengame-kits/${category}`;

    // Keep a second prop or palette in its own folder so it cannot replace an earlier attribution or edited file.
    try {
      for (const folder of [root, `${root}/${bundle.folder}`]) {
        const puts = await missingPropFiles(shelf, projectId, baseRevision, folder, bundle.contents);
        if (!puts) continue;
        let revision = baseRevision;
        if (puts.length) {
          const requestId = 'og-output-prop:' + createHash('sha256').update(JSON.stringify([projectId, baseRevision, folder, bundle.folder])).digest('hex');
          revision = (await shelf.commit({ projectId, requestId, baseRevision, puts })).revision;
          await remountAfterShelfCommit(owner, claims, { projectId: OUTPUTS_MOUNT, shelfProjectId: projectId, access: 'rw' },
            { tool: 'import_game_prop', prevRevision: baseRevision, nextRevision: revision });
        }
        return { path: folder + '/' + bundle.name, provenancePath: folder + '/provenance.json', revision,
          semanticSlots: bundle.semanticSlots, movableNodes: bundle.movableNodes };
      }
    } catch (error) {
      throw shelfFailure(error, baseRevision);
    }
    throw fail('The output prop files have been edited. Move them before retrying.', 409, 'revision_conflict');
  }

  /** Waits until Shelf shows `revision` for the game and returns the game's Shelf project. */
  async function pinRevision(games: GameProjects, gameId: string, revision: string): Promise<string> {
    if (typeof revision !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/.test(revision)) {
      throw fail('A valid Shelf revision is required', 400, 'invalid_revision');
    }
    const projectId = await games.getShelfBinding(gameId);
    if (!projectId) throw fail('This game has no Shelf project, so its files cannot be read at a revision', 409, 'game_not_on_shelf');
    await waitForShelfRevision(projectId, revision);
    return projectId;
  }

  async function listRevision(location: GameFileLocation, revision: string) {
    try {
      return await bundles!.list(location, revision);
    } catch (error) {
      throw shelfFailure(error, revision);
    }
  }

  /** Copies the revision and the game's metadata into a temporary workspace the game-projects operations can use. */
  async function materialize(games: GameProjects, location: GameFileLocation, revision: string): Promise<GameRevisionCopy> {
    const metadata = await games.readMetadata(location.id);
    const files = await listRevision(location, revision);
    if (files.length > MAX_SNAPSHOT_FILES) throw fail('Too many game files', 413, 'GAME_TOO_LARGE');
    if (files.reduce((sum, file) => sum + file.bytes, 0) > MAX_SNAPSHOT_BYTES) throw fail('Game files exceed 64 MiB', 413, 'GAME_TOO_LARGE');
    return copyGameRevision({
      gameId: location.id, metadata, files, runtimeRoot: games.runtimeRoot, tmpDir: options.tmpDir, tenantKey: games.executionTenantKey(),
      read: async relative => {
        try { return await bundles!.read(location, relative, revision); }
        catch (error) { throw shelfFailure(error, revision); }
      },
    });
  }

  /** Points the game's cover at the screenshot the Agent saved in this revision. */
  async function captureCover(games: GameProjects, location: GameFileLocation, revision: string) {
    let saved;
    try {
      saved = await shelf!.stat({ projectId: location.shelfProjectId, path: COVER_PATH, revision });
    } catch (error) {
      throw shelfFailure(error, revision);
    }
    if (!saved) {
      throw fail(`No ${COVER_PATH} in this revision. Screenshot the running game in your sandbox browser and save it to ${projectMountPath(location.id, 'rw')}${COVER_PATH} first.`, 404, 'GAME_COVER_NOT_FOUND');
    }
    let bytes: Buffer;
    try {
      bytes = await bundles!.read(location, COVER_PATH, revision);
    } catch (error) {
      throw shelfFailure(error, revision);
    }
    // A screenshot taken before the game paints is one flat color, and an undecodable/oversized file cannot verify the cover.
    const frame = await analyzeImageFrame(bytes);
    if (!frame) {
      throw fail(
        `${COVER_PATH} is not a readable image. Screenshot the running game in your sandbox browser and save a valid PNG, JPEG, WebP, AVIF, or GIF to ${projectMountPath(location.id, 'rw')}${COVER_PATH} first.`,
        400,
        'GAME_COVER_INVALID',
      );
    }
    if (frame.isBlank) {
      throw fail(`${COVER_PATH} is blank/monochrome (${(frame.dominantRatio * 100).toFixed(2)}% uniform ${frame.dominantColor}). Wait until the game has drawn its scene, then screenshot it again.`, 422, 'GAME_BLANK_SCREEN');
    }
    try {
      // updateMeta accepts only an image of cover size, as it does for local covers. It checks the bytes read at this
      // revision: the game's latest revision may already differ.
      return { game: await games.updateMeta(location.id, { cover: COVER_PATH }, { coverBytes: bytes }), cover: COVER_PATH };
    } catch (error) {
      if (error instanceof GameError && error.status === 400 && !error.code) throw fail(error.message, 400, 'GAME_COVER_INVALID');
      throw error;
    }
  }

  /** Validates and records a self-test report and 1–3 gameplay screenshots against the pinned Shelf revision. */
  async function recordCloudSelfTest(
    games: GameProjects,
    location: GameFileLocation,
    revision: string,
    rawReport: unknown,
  ) {
    const parsed = validateSelfTestReportInput(rawReport);
    let shelfListing;
    try {
      shelfListing = await listShelfFilesAt(shelf!, location.shelfProjectId!, undefined, revision);
    } catch (error) {
      throw shelfFailure(error, revision);
    }
    const present = new Set(shelfListing.files.map(file => file.path));
    for (const shot of parsed.screenshots) {
      if (!present.has(shot)) {
        throw fail(
          `No ${shot} in this revision. Save gameplay screenshots under ${projectMountPath(location.id, 'rw')}assets/ before reporting them.`,
          404,
          'GAME_SCREENSHOT_NOT_FOUND',
        );
      }
      let bytes: Buffer;
      try {
        bytes = await bundles!.read(location, shot, revision, MAX_SCREENSHOT_BYTES, MAX_SCREENSHOT_BYTES);
      } catch (error) {
        if ((error as { status?: number; code?: string })?.status === 413 || (error as { code?: string })?.code === 'QUOTA_EXCEEDED') {
          throw fail(`${shot} exceeds the 16 MiB screenshot size limit.`, 413, 'GAME_SCREENSHOT_TOO_LARGE');
        }
        throw shelfFailure(error, revision);
      }
      const frame = await analyzeImageFrame(bytes);
      if (!frame) {
        throw fail(
          `${shot} is not a readable image. Capture a valid PNG, JPEG, WebP, AVIF, or GIF screenshot after the game draws its scene.`,
          400,
          'GAME_SCREENSHOT_INVALID',
        );
      }
      if (frame.isBlank) {
        throw fail(
          `${shot} is blank/monochrome (${(frame.dominantRatio * 100).toFixed(2)}% uniform ${frame.dominantColor}). Capture screenshots after the game draws its scene.`,
          422,
          'GAME_BLANK_SCREEN',
        );
      }
    }
    const stored = await games.readMetadata(location.id);
    const effectiveShots = parsed.hasExplicitScreenshotList
      ? parsed.screenshots
      : (Array.isArray(stored.gameplayScreenshots) ? stored.gameplayScreenshots : []);
    const playableDigest = playableFilesDigest(shelfListing.files, {
      cover: typeof stored.cover === 'string' ? stored.cover : undefined,
      gameplayScreenshots: effectiveShots,
    });
    const updated = await games.recordSelfTestReport(location.id, rawReport as GameSelfTestReport, {
      playableSourceDigest: playableDigest,
      shelfRevision: revision,
    });
    return {
      ...(updated.selfTestVerification ? { selfTestVerification: updated.selfTestVerification } : {}),
      ...(updated.gameplayScreenshots ? { gameplayScreenshots: updated.gameplayScreenshots } : {}),
    };
  }

  return {
    async isPilotTurnActive(claims) {
      const owner = ownerOf(claims);
      if (!isCloudDataOwner(owner)) return false;
      const store = await storeFor(owner);
      let chat;
      try {
        chat = await superAgentConversations(store).get(claims.chatId);
      } catch (error) {
        if ((error as Error).message === 'CONVERSATION_NOT_FOUND') return false;
        throw error;
      }
      // A turn that has ended keeps its input recorded until the next message settles it (OPEND-6671).
      const input = chat.state === 'running' ? chat.remote?.activeInput : undefined;
      return Boolean(input && !input.stopRequested && input.requestId === claims.turnId);
    },

    async stopPilotTurn(claims, reason) {
      const owner = ownerOf(claims);
      if (!isCloudDataOwner(owner)) return;
      const conversations = superAgentConversations(await storeFor(owner));
      let chat;
      try {
        chat = await conversations.get(claims.chatId);
      } catch (error) {
        if ((error as Error).message === 'CONVERSATION_NOT_FOUND') return;
        throw error;
      }
      const input = chat.remote?.activeInput;
      if (!input || input.stopRequested || input.requestId !== claims.turnId) return;
      // Asks Pilot to cancel the input, also when another process runs the turn.
      await conversations.stop(claims.chatId, reason, 'cancelled');
    },

    async createGame(claims, call) {
      const owner = ownerOf(claims);
      if (!isCloudDataOwner(owner)) throw fail('Invalid workspace', 400, 'INVALID_WORKSPACE');
      if (!projects) throw fail('Conversation projects are unavailable.', 503, 'projects_unavailable');
      if (!shelf) throw fail('Shelf storage is not configured', 503, 'shelf_unavailable');
      const table = projects.forOwner(owner);
      const store = await storeFor(owner);
      const games = gameProjectsFor(store.directory);
      const chatRefShareId = claims.chatId
        ? (
            await superAgentConversations(store)
              .get(claims.chatId)
              // fail-open: missing chat metadata must not block game creation
              .catch(() => null)
          )?.refShareId
        : undefined;
      let created;
      let alreadyExists = false;
      if (call.action === 'duplicate') {
        // Scoped to the conversation, so a request ID repeated in another conversation never returns this game.
        const requestId = `og-agent:${claims.chatId}:${call.requestId}`;
        const sourceId = String(call.sourceGameId ?? '');
        const mountedList = await table.list(claims.chatId);
        const source = mountedList.find(project => project.studio === 'game' && project.projectId === sourceId);
        if (!source) throw await notMountedError(owner, claims.chatId, 'game', sourceId, mountedList);
        created = await games.remix(sourceId, {
          requestId,
          ...(chatRefShareId ? { refShareId: chatRefShareId } : {}),
        });
      } else {
        if (!claims.chatId || !claims.turnId) throw fail('Invalid turn claims', 400, 'INVALID_TURN');
        const { title, prompt, ...brief } = call.fields ?? {};
        const turnCreated = await games.createForTurn(
          {
            ...brief,
            prompt: prompt ?? title ?? '',
            multiplayer: false,
            ...(chatRefShareId ? { refShareId: chatRefShareId } : {}),
          } as never,
          title,
          { turnKey: turnCreateKey(claims.chatId, claims.turnId), callerRequestId: call.requestId, waitMs: turnCreateWaitMs },
        );
        created = turnCreated;
        alreadyExists = turnCreated.alreadyExists;
      }
      const { game } = created;
      const shelfProjectId = await games.getShelfBinding(game.id);
      if (!shelfProjectId) throw fail('The new game has no Shelf project yet; retry the call.', 503, 'game_not_on_shelf');
      const mount = await addAndMount(owner, claims, { studio: 'game', projectId: game.id, shelfProjectId, access: 'rw' }, `Game ${game.id}`);
      return {
        studio: 'game',
        projectId: game.id,
        title: game.title,
        status: game.status,
        mount,
        ...(alreadyExists
          ? {
              alreadyExists: true as const,
              note: `A game (${game.id}) was already created in this turn; no new game was created. Continue working on ${game.id} at ${mount.path}.`,
            }
          : {}),
      };
    },

    async createDesign(claims, call) {
      const owner = ownerOf(claims);
      if (!isCloudDataOwner(owner)) throw fail('Invalid workspace', 400, 'INVALID_WORKSPACE');
      if (!projects) throw fail('Conversation projects are unavailable.', 503, 'projects_unavailable');
      if (!shelf) throw fail('Shelf storage is not configured', 503, 'shelf_unavailable');
      const designs = designProjectsFor((await storeFor(owner)).directory);
      // Scoped to the conversation, and hashed to fit the design service's request ID length.
      const requestId = `og-agent:${createHash('sha256').update(`${claims.chatId}\n${call.requestId}`).digest('hex')}`;
      const { requestId: _requestId, scenario, ...fields } = call;
      const normalizedScenario = normalizeDesignScenario(scenario);
      const project = await designs.create({
        ...fields,
        ...(normalizedScenario !== undefined ? { scenario: normalizedScenario } : scenario !== undefined ? { scenario } : {}),
        requestId,
      });
      const shelfProjectId = await designs.shelfProject(project.id);
      if (!shelfProjectId) throw fail('The new design project has no Shelf project yet; retry the call.', 503, 'design_not_on_shelf');
      const mount = await addAndMount(owner, claims, { studio: 'design', projectId: project.id, shelfProjectId, access: 'rw' }, `Design project ${project.id}`);
      return { studio: 'design', projectId: project.id, title: project.title, scenario: project.scenario, entry: project.entry, mount };
    },

    async listGames(claims, listOptions = {}) {
      const owner = ownerOf(claims);
      if (!isCloudDataOwner(owner)) throw fail('Invalid workspace', 400, 'INVALID_WORKSPACE');
      if (!projects) throw fail('Conversation projects are unavailable.', 503, 'projects_unavailable');
      const mounted = (await projects.forOwner(owner).list(claims.chatId)).filter(item => item.studio === 'game');
      const store = await storeFor(owner);
      const games = gameProjectsFor(store.directory);
      const start = typeof listOptions.cursor === 'string' && /^\d+$/.test(listOptions.cursor) ? Number(listOptions.cursor) : 0;
      const safeLimit =
        typeof listOptions.limit === 'number' && Number.isFinite(listOptions.limit)
          ? Math.max(1, Math.min(200, Math.floor(listOptions.limit)))
          : undefined;
      const sliced = safeLimit !== undefined ? mounted.slice(start, start + safeLimit) : mounted.slice(start);
      const nextCursor = safeLimit !== undefined && start + safeLimit < mounted.length ? String(start + safeLimit) : null;
      const items = await Promise.all(
        sliced.map(async record => {
          const card = await games.get(record.projectId).catch(() => null);
          return {
            ...(card ?? { id: record.projectId }),
            id: record.projectId,
            projectId: record.projectId,
            access: record.access,
            mount: {
              path: projectMountPath(record.projectId, record.access),
              writable: record.access === 'rw',
            },
          };
        }),
      );
      return {
        studio: 'game',
        total: mounted.length,
        games: items,
        nextCursor,
      };
    },

    async getGameVersions(claims, call) {
      const owner = ownerOf(claims);
      if (!isCloudDataOwner(owner)) throw fail('Invalid workspace', 400, 'INVALID_WORKSPACE');
      if (!projects) throw fail('Conversation projects are unavailable.', 503, 'projects_unavailable');
      const mountedList = await projects.forOwner(owner).list(claims.chatId);
      const mounted = mountedList.find(project => project.studio === 'game' && project.projectId === call.gameId);
      if (!mounted) throw await notMountedError(owner, claims.chatId, 'game', call.gameId, mountedList);
      const store = await storeFor(owner);
      const games = gameProjectsFor(store.directory);
      const shelfProjectId = mounted.shelfProjectId ?? await games.getShelfBinding(call.gameId);
      let revision = call.revisions.byProject
        ? (shelfProjectId ? call.revisions.byProject[shelfProjectId] : undefined)
        : call.revisions.single;
      if (!revision && shelfProjectId && shelf) {
        try {
          revision = (await shelf.getRevision({ projectId: shelfProjectId })).revision;
        } catch (error) {
          throw shelfFailure(error, 'latest');
        }
      }
      return {
        studio: 'game',
        projectId: call.gameId,
        versioningSupported: false,
        currentRevision: revision ?? null,
        versions: revision ? [{ versionId: revision, revision, current: true }] : [],
      };
    },

    async listDesigns(claims, listOptions = {}) {
      const owner = ownerOf(claims);
      if (!isCloudDataOwner(owner)) throw fail('Invalid workspace', 400, 'INVALID_WORKSPACE');
      if (!projects) throw fail('Conversation projects are unavailable.', 503, 'projects_unavailable');
      const mounted = (await projects.forOwner(owner).list(claims.chatId)).filter(item => item.studio === 'design');
      const store = await storeFor(owner);
      const designs = designProjectsFor(store.directory);
      const start = typeof listOptions.cursor === 'string' && /^\d+$/.test(listOptions.cursor) ? Number(listOptions.cursor) : 0;
      const safeLimit =
        typeof listOptions.limit === 'number' && Number.isFinite(listOptions.limit)
          ? Math.max(1, Math.min(200, Math.floor(listOptions.limit)))
          : undefined;
      const sliced = safeLimit !== undefined ? mounted.slice(start, start + safeLimit) : mounted.slice(start);
      const nextCursor = safeLimit !== undefined && start + safeLimit < mounted.length ? String(start + safeLimit) : null;
      const items = await Promise.all(
        sliced.map(async record => {
          const detail = await designs.get(record.projectId).catch(() => null);
          return {
            id: record.projectId,
            projectId: record.projectId,
            ...(detail ? { title: detail.title, scenario: detail.scenario, entry: detail.entry, revision: detail.revision } : {}),
            access: record.access,
            mount: {
              path: projectMountPath(record.projectId, record.access),
              writable: record.access === 'rw',
            },
          };
        }),
      );
      return {
        studio: 'design',
        total: mounted.length,
        projects: items,
        nextCursor,
      };
    },

    async getDesign(claims, projectId, options) {
      const owner = ownerOf(claims);
      if (!isCloudDataOwner(owner)) throw fail('Invalid workspace', 400, 'INVALID_WORKSPACE');
      if (!projects) throw fail('Conversation projects are unavailable.', 503, 'projects_unavailable');
      const mountedList = await projects.forOwner(owner).list(claims.chatId);
      const mounted = mountedList.find(project => project.studio === 'design' && project.projectId === projectId);
      if (!mounted) throw await notMountedError(owner, claims.chatId, 'design', projectId, mountedList);
      const store = await storeFor(owner);
      const designs = designProjectsFor(store.directory);
      let detail: DesignProjectDetail;
      let contentChanged: boolean | undefined;
      if (options?.syncAgentChange && mounted.access === 'rw') {
        try {
          const recorded = await designs.recordAgentChange(projectId, '', {
            chatId: claims.chatId, pilotRequestId: claims.turnId,
          });
          detail = recorded.project;
          // Presentation reports edits saved by this call. Turn completion also considers earlier saves.
          contentChanged = Boolean(recorded.version && recorded.contentChanged);
        } catch {
          detail = await designs.get(projectId);
        }
      } else {
        detail = await designs.get(projectId);
      }
      const isStarterPlaceholder = await isUnmodifiedDesignStarterPlaceholder(designs, detail);
      return {
        studio: 'design',
        projectId: detail.id,
        title: detail.title,
        scenario: detail.scenario,
        entry: detail.entry,
        revision: detail.revision,
        ...(detail.previewBase ? { previewBase: detail.previewBase } : {}),
        ...(contentChanged !== undefined ? { contentChanged } : {}),
        isStarterPlaceholder,
        access: mounted.access,
        mount: {
          path: projectMountPath(projectId, mounted.access),
          writable: mounted.access === 'rw',
        },
      };
    },

    async applyDesignSystem(claims, call) {
      const owner = ownerOf(claims);
      if (!isCloudDataOwner(owner)) throw fail('Invalid workspace', 400, 'INVALID_WORKSPACE');
      if (!projects) throw fail('Conversation projects are unavailable.', 503, 'projects_unavailable');
      if (!shelf) throw fail('Shelf storage is not configured', 503, 'shelf_unavailable');
      const mountedList = await projects.forOwner(owner).list(claims.chatId);
      const mounted = mountedList.find(project => project.studio === 'design' && project.projectId === call.projectId);
      if (!mounted) throw await notMountedError(owner, claims.chatId, 'design', call.projectId, mountedList);
      if (mounted.access !== 'rw') throw fail(`Design project ${call.projectId} is mounted read-only.`, 403, 'project_read_only');
      const store = await storeFor(owner);
      const designs = designProjectsFor(store.directory);
      const shelfProjectId = mounted.shelfProjectId ?? await designs.shelfProject(call.projectId);
      if (!shelfProjectId) throw fail('This design project has no Shelf project yet; retry the call.', 409, 'design_not_on_shelf');
      const incomingRevision = call.revisions.byProject
        ? call.revisions.byProject[shelfProjectId]
        : call.revisions.single;
      const explicitExpectedRevision =
        typeof call.expectedRevision === 'string' && call.expectedRevision.trim()
          ? call.expectedRevision.trim()
          : undefined;
      if (incomingRevision) {
        await waitForShelfRevision(shelfProjectId, incomingRevision);
      }
      if (explicitExpectedRevision && incomingRevision && explicitExpectedRevision !== incomingRevision) {
        throw fail(
          `Expected revision ${explicitExpectedRevision}, current revision is ${incomingRevision}`,
          409,
          'VERSION_CONFLICT',
        );
      }
      const expectedRevision = explicitExpectedRevision ?? incomingRevision;
      const scopedRequestId = call.requestId
        ? `og-agent:${createHash('sha256').update(`${claims.chatId}\n${call.projectId}\n${call.requestId}`).digest('hex')}`
        : undefined;
      const applied = await designs.applyDesignSystem(call.projectId, call.designSystemId, {
        ...(scopedRequestId ? { requestId: scopedRequestId } : {}),
        ...(expectedRevision ? { expectedRevision } : {}),
        source: 'agent',
      });
      await remountAfterShelfCommit(
        owner,
        claims,
        {
          projectId: call.projectId,
          shelfProjectId,
          access: mounted.access,
        },
        { tool: 'apply_design_system', prevRevision: incomingRevision, nextRevision: applied.revision },
      );
      return {
        studio: 'design',
        projectId: applied.project.id,
        designSystemId: applied.designSystemId,
        files: applied.files,
        linkedEntry: applied.linkedEntry,
        revision: applied.revision,
      };
    },

    async indexGameAssets(claims, call) {
      const owner = ownerOf(claims);
      if (!isCloudDataOwner(owner)) throw fail('Invalid workspace', 400, 'INVALID_WORKSPACE');
      const store = await storeFor(owner);
      const games = gameProjectsFor(store.directory);
      const outputs = call.outputPath !== undefined;
      let shelfProjectId: string;
      let mountedStudio: 'game' | 'design' | undefined;
      let outputProject: Awaited<ReturnType<typeof writableOutputsProject>> | undefined;
      if (outputs) {
        outputProject = await writableOutputsProject(store, claims.chatId);
        shelfProjectId = outputProject.id;
      } else {
        if (!projects) throw fail('Conversation projects are unavailable.', 503, 'projects_unavailable');
        const mountedList = await projects.forOwner(owner).list(claims.chatId);
        const mounted = mountedList.find(
          project => (project.studio === 'game' || project.studio === 'design') && project.projectId === call.gameId,
        );
        if (!mounted) throw await notMountedError(owner, claims.chatId, 'game', call.gameId, mountedList);
        mountedStudio = mounted.studio === 'design' ? 'design' : 'game';
        if (mountedStudio === 'design') {
          const designs = designProjectsFor(store.directory);
          const id = mounted.shelfProjectId ?? await designs.shelfProject(call.gameId);
          if (!id) throw fail('This design project has no Shelf project, so its assets cannot be indexed.', 409, 'design_not_on_shelf');
          shelfProjectId = id;
        } else {
          const id = await games.getShelfBinding(call.gameId);
          if (mounted.shelfProjectId && mounted.shelfProjectId !== id) {
            throw fail('The mounted game binding changed.', 403, 'project_not_mounted');
          }
          if (!id) throw fail('This game has no Shelf project, so its assets cannot be indexed.', 409, 'game_not_on_shelf');
          shelfProjectId = id;
        }
      }
      const library = libraryAccessFor(store.directory);
      if (!library) throw fail('Workspace asset indexing is unavailable.', 503, 'library_unavailable');
      if (!shelf) throw fail('Shelf storage is not configured', 503, 'shelf_unavailable');
      const revision = call.revisions.byProject
        ? call.revisions.byProject[shelfProjectId]
        : call.revisions.single;
      if (!revision) throw fail(`No Shelf revision was sent for ${call.gameId ?? OUTPUTS_MOUNT}.`, 400, 'shelf_revision_required');
      const paths = outputs ? [call.outputPath] : call.paths;
      if (!outputs || call.checkJobId) await waitForShelfRevision(shelfProjectId, revision);
      // Authorize the current mount and revision, but resolve checks from the job even if the path is gone.
      let selected: ShelfFileEntry[] = [];
      let checkPath: string | undefined;
      if (call.checkJobId) {
        if (paths?.length !== 1 || !paths[0]) throw fail('Receipt checks require one asset path.', 400, 'INVALID_ARGUMENT');
        checkPath = paths[0];
      } else {
        try {
          const listed = await listShelfFilesAt(shelf, shelfProjectId, undefined, revision, 'assets/');
          selected = gameMediaFiles(listed.files);
        } catch (error) {
          throw shelfFailure(error, revision);
        }
      }
      if (!call.checkJobId && paths && paths.length > 0) {
        const byPath = new Map(selected.map(file => [file.path, file]));
        const missing = paths.filter(p => !byPath.has(p));
        if (missing.length > 0) {
          throw fail(`Asset file(s) not found in this Shelf revision: ${missing.join(', ')}`, 404, 'ASSET_FILE_NOT_FOUND');
        }
        selected = paths.map(p => byPath.get(p)!);
      }
      const card = outputs || mountedStudio === 'design' ? null : await games.get(call.gameId).catch(() => null);
      const indexed = await library.index({
        projectId: shelfProjectId,
        revision,
        files: call.displayName && selected.length === 1
          ? [{ ...selected[0], displayName: call.displayName }]
          : outputProject ? namedOutputFiles(outputProject.chat, selected) : selected,
        ...(call.checkJobId ? { checkJobId: call.checkJobId, checkPath } : {}),
        ...(outputs || mountedStudio === 'design'
          ? { source: 'generated' as const }
          : { source: 'game' as const, game: { id: call.gameId, title: card?.title || call.gameId } }),
      });
      if (!indexed || typeof indexed !== 'object' || !('queued' in indexed) || typeof indexed.queued !== 'number') {
        throw fail('No library index acknowledgement.', 503, 'library_unavailable');
      }
      return {
        ...(outputs ? { source: 'conversation_outputs' } : { studio: mountedStudio ?? 'game', projectId: call.gameId }),
        revision,
        indexedPaths: checkPath ? [checkPath] : selected.map(file => file.path),
        queued: indexed.queued,
        ...('receipts' in indexed && Array.isArray(indexed.receipts) ? { receipts: indexed.receipts } : {}),
      };
    },

    async callGameTool(claims, call) {
      const owner = ownerOf(claims);
      if (!isCloudDataOwner(owner)) throw fail('Invalid workspace', 400, 'INVALID_WORKSPACE');
      if (!(CLOUD_GAME_TOOL_NAMES as readonly string[]).includes(call.name)) throw fail(`Unknown game tool: ${call.name}`, 404, 'unknown_tool');
      if (call.write && call.name === 'openmotion_game_import_game_prop' && call.gameId === OUTPUTS_MOUNT
        && call.args.source === 'conversation_outputs') {
        return acquireOutputProp(owner, claims, call);
      }
      if (!projects) throw fail('Conversation projects are unavailable.', 503, 'projects_unavailable');
      const { gameId } = call;
      const mountedList = await projects.forOwner(owner).list(claims.chatId);
      const mounted = mountedList.find(project => project.studio === 'game' && project.projectId === gameId);
      if (!mounted) throw await notMountedError(owner, claims.chatId, 'game', gameId, mountedList);
      if (call.write && mounted.access !== 'rw') throw fail(`Game ${gameId} is mounted read-only.`, 403, 'project_read_only');
      const store = await storeFor(owner);
      const games = gameProjectsFor(store.directory);
      const args = { ...call.args, id: gameId };
      const tool = call.name.replace(/^openmotion_game_/, '');

      // Changes to the game record need no files: they take the local MCP code path.
      if (tool === 'set_status' || tool === 'update_meta') return dispatchGameTool(call.name, args, store.directory);

      const shelfProjectId = mounted.shelfProjectId ?? await games.getShelfBinding(gameId);
      // A per-project map replaces the single revision, which may belong to another mounted project.
      const headerRevision = call.revisions.byProject ? (shelfProjectId ? call.revisions.byProject[shelfProjectId] : undefined) : call.revisions.single;
      const explicitRevision = tool === 'install_runtime_kit'
        && typeof call.args.expectedRevision === 'string'
        && call.args.expectedRevision.trim()
        ? call.args.expectedRevision.trim()
        : undefined;
      const revision = explicitRevision ?? headerRevision;
      if (!revision) throw fail(`No Shelf revision was sent for game ${gameId}.`, 400, 'shelf_revision_required');
      const projectId = await pinRevision(games, gameId, revision);
      const location: GameFileLocation = { id: gameId, workspaceId: owner.workspaceId, ownerUserId: owner.userId, shelfProjectId: projectId };
      if (tool === 'search_game_props') {
        const { searchGameProps } = await import('../game-prop-catalog.ts');
        return { ...await searchGameProps(call.args.query), revision };
      }
      if (tool === 'import_game_prop') {
        const res = await games.importBuiltInProp(gameId, call.args.catalogId, call.args.palette, revision);
        await remountAfterShelfCommit(
          owner,
          claims,
          { projectId: gameId, shelfProjectId: projectId, access: mounted.access },
          { tool, prevRevision: revision, nextRevision: res.revision },
        );
        return res;
      }
      if (tool === 'install_runtime_kit') {
        const res = await games.installRuntimeKits(gameId, call.args.kitIds ?? call.args.catalogId, revision);
        await remountAfterShelfCommit(
          owner,
          claims,
          { projectId: gameId, shelfProjectId: projectId, access: mounted.access },
          { tool, prevRevision: revision, nextRevision: res.revision },
        );
        return res;
      }
      if (tool === 'customize') {
        if (call.args.subAction === 'get') {
          const card = await games.getRemixState(gameId);
          if (card.shelfRevision !== revision) throw fail('The game has changed since this turn committed.', 409, 'revision_conflict');
          return { ...card, customization: remixStateCustomization(card.remixState, card.remix) };
        }
        if (call.args.subAction !== 'save' || call.args.shelfRevision !== revision) {
          throw fail('Save requires the current Shelf revision.', 409, 'revision_conflict');
        }
        const res = await games.updateRemixState(gameId, call.args.customization, revision);
        await remountAfterShelfCommit(
          owner,
          claims,
          { projectId: gameId, shelfProjectId: projectId, access: mounted.access },
          { tool, prevRevision: revision, nextRevision: res.shelfRevision },
        );
        return res;
      }
      if (tool === 'tune') {
        const tuning = await shelfGameTuning(games, shelf!, projectId, revision);
        if (call.args.action === 'commit' && !call.args.patch) throw fail('Supply the tuning patch to commit', 400, 'invalid_patch');
        const res = await tuning.toolAction({ ...args, expectedRevision: revision } as Parameters<typeof tuning.toolAction>[0]);
        if (call.args.action === 'commit') {
          const nextRevision = (res as { state?: { shelfRevision?: string } } | null)?.state?.shelfRevision;
          await remountAfterShelfCommit(
            owner,
            claims,
            { projectId: gameId, shelfProjectId: projectId, access: mounted.access },
            { tool, prevRevision: revision, nextRevision },
          );
        }
        return res;
      }
      if (tool === 'get') {
        const files = await listRevision(location, revision);
        return { ...await games.get(gameId), hasLogicModule: files.some(file => file.path === 'logic.js'), files, revision };
      }
      if (tool === 'capture_cover') return { ...await captureCover(games, location, revision), revision };
      if (tool === 'trailer') {
        if (call.args.action === 'start') return { ...await games.startTrailer(gameId, { mode: call.args.mode === 'playable_fail_close' ? 'playable_fail_close' : 'default' }), revision };
        if (call.args.action === 'status') return { ...await games.trailer(gameId), revision };
        throw fail('Trailer action must be start or status', 400, 'invalid_action');
      }

      const snapshot = await materialize(games, location, revision);
      try {
        switch (tool) {
          case 'compliance_audit': return { ...await snapshot.service.complianceAuditReport(gameId, args as Parameters<GameProjects['complianceAuditReport']>[1]), revision };
          case 'validate': {
            if (call.args.selfTestReport !== undefined) validateSelfTestReportInput(call.args.selfTestReport);
            const validation = await snapshot.service.validate(gameId);
            if (call.args.selfTestReport !== undefined) {
              const recorded = await recordCloudSelfTest(games, location, revision, call.args.selfTestReport);
              return { ...validation, ...recorded, revision };
            }
            return { ...validation, revision };
          }
          default: return { ...await games.publish(gameId, snapshot.service), revision };
        }
      } finally {
        await snapshot.dispose();
      }
    },
  };
}

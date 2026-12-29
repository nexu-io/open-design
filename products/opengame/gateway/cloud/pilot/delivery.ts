/**
 * Decides whether a completed Pilot turn delivered a playable game (OPEND-6092).
 *
 * A changed Shelf file list with a game page identifies an immutable playable delivery. When Pilot reported the
 * revision it committed for the game's project at the end of the turn, that revision is read rather than the
 * latest one, which may already hold someone else's later change (OPEND-6489).
 */
import { createHash } from 'node:crypto';
import type { SuperAgentMessage } from '../../../shared/super-agent.ts';
import { listShelfFilesAt, SHELF_ATTACHMENTS_DIR, SHELF_GAME_ENTRY, type ShelfClient, type ShelfFileEntry } from '../shelf/client.ts';
import { gameMediaFiles, type LibraryIndexer } from '../shelf/library-index.ts';

export type PilotDeliveryGames = {
  withShelfDeliveryLock<T>(gameId: string, check: () => Promise<T>): Promise<T>;
  /** The game's Shelf project and the file-list digest recorded at its last delivery. */
  shelfProject(gameId: string): Promise<{
    projectId: string;
    filesDigest?: string;
    cover?: string;
    gameplayScreenshots?: readonly string[];
  } | undefined>;
  /** Records the new digest and, when playable, the delivered revision. Readiness is left to validation. */
  recordShelfDelivery(
    gameId: string,
    filesDigest: string,
    playable: boolean,
    revision: string,
    playableDigest?: string,
  ): Promise<{ title?: string } | undefined>;
};

export type PilotDelivery =
  /** The files changed and the game page exists: the game is playable and gets a delivery card. */
  | 'delivered'
  /** The files did not change this turn. */
  | 'unchanged'
  /** The files changed but the game page is missing. */
  | 'no-entry'
  /** The file list could not be read; the next completed turn compares again. */
  | 'unreadable'
  /** The game keeps its files in the game folder (no Shelf project); the local checks apply. */
  | 'not-in-shelf';

export const PILOT_DELIVERY_NOTICES = {
  unreadable: "The game files could not be read just now, so this turn's changes are not in the game yet. They will be checked again after your next message.",
  'no-entry': `This turn did not produce a playable game: ${SHELF_GAME_ENTRY} is missing from the game files.`,
  presentFailed: 'Delivery failed: no playable or previewable project card was created this turn. Ask the Agent to create a new project and deliver again.',
} as const;

type PresentArtifactStudio = 'game' | 'design';

function isPresentToolName(rawName: unknown): boolean {
  if (typeof rawName !== 'string') return false;
  const trimmed = rawName.trim();
  return trimmed === 'opendesign_present' || trimmed.endsWith('__opendesign_present');
}

function parsePresentArtifactStudio(
  inputPreview: unknown,
  fallbackText?: unknown,
): PresentArtifactStudio | undefined {
  if (typeof inputPreview === 'string' && inputPreview.trim()) {
    try {
      const parsed = JSON.parse(inputPreview) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0) {
        if (parsed.target !== 'artifact') return undefined;
        return parsed.studio === 'game' || parsed.studio === 'design' ? parsed.studio : undefined;
      }
    } catch {
      // Fall through to output/summary fallback when preview JSON was truncated.
    }
  }
  if (typeof fallbackText === 'string' && fallbackText.trim()) {
    if (/\bDesign project\b|studio["'=:\s]+design\b/i.test(fallbackText)) return 'design';
    if (/\bGame\b|studio["'=:\s]+game\b|project_not_mounted/i.test(fallbackText)) return 'game';
  }
  return undefined;
}

/**
 * Returns true when a completed Pilot turn had a failed `opendesign_present(target="artifact", studio="game"|"design")`
 * call and produced no playable/previewable artifact card for that studio during this turn (OPEND-6890).
 */
export function shouldNotifyPilotPresentFailure(input: {
  turnMessages: readonly Pick<SuperAgentMessage, 'role' | 'text' | 'toolEvent'>[];
  deliveredGameCount: number;
  deliveredDesignCount: number;
  presentedArtifactIds?: ReadonlySet<string>;
}): boolean {
  const existingDeliveryNotices = new Set<string>([
    PILOT_DELIVERY_NOTICES.presentFailed,
    PILOT_DELIVERY_NOTICES['no-entry'],
    PILOT_DELIVERY_NOTICES.unreadable,
  ]);
  if (input.turnMessages.some(msg => msg.role === 'assistant' && existingDeliveryNotices.has(msg.text))) {
    return false;
  }
  const failedStudios = new Set<PresentArtifactStudio>();
  const succeededStudios = new Set<PresentArtifactStudio>();
  const persistedArtifactIds = new Set<string>(input.presentedArtifactIds ?? []);
  for (const msg of input.turnMessages) {
    const ev = msg.role === 'tool' ? msg.toolEvent : undefined;
    if (!ev) continue;
    if (ev.status === 'completed' && typeof ev.artifactId === 'string' && ev.artifactId.trim()) {
      persistedArtifactIds.add(ev.artifactId.trim());
    }
    if (!isPresentToolName(ev.tool)) continue;
    const studio = parsePresentArtifactStudio(ev.inputPreview, ev.summary || ev.outputPreview);
    if (!studio) continue;
    if (ev.status === 'failed' || ev.status === 'blocked') {
      failedStudios.add(studio);
    } else if (ev.status === 'completed') {
      succeededStudios.add(studio);
    }
  }
  if (!failedStudios.size) return false;
  for (const studio of failedStudios) {
    if (succeededStudios.has(studio)) continue;
    if (studio === 'game') {
      const hasGameCard = input.deliveredGameCount > 0
        || [...persistedArtifactIds].some(id => id.startsWith('game:'));
      if (!hasGameCard) return true;
    } else if (studio === 'design') {
      const hasDesignCard = input.deliveredDesignCount > 0
        || [...persistedArtifactIds].some(id => id.startsWith('design:'));
      if (!hasDesignCard) return true;
    }
  }
  return false;
}

export type ShelfDigestExclusions = {
  cover?: string | null;
  gameplayScreenshots?: readonly string[];
};

const COVER_CAPTURE_PATH_RE = /^assets\/cover\.(?:png|jpe?g|webp|avif|gif|svg|ico)$/i;
const PLAYTEST_SCREENSHOT_PATH_RE = /^assets\/playtest(?:s(?:\/|$)|(?:[-_.][^/]+)?\.(?:png|jpe?g|webp|avif|gif)$)/i;
const NON_PLAYABLE_AUX_PATH_RE = /^(?:game\.json|tuning\.json|trailer|design|exports|publish|wechat-minigame|openpaas-minigame|assets\/playtests|assets-raw)(?:\/|$)/i;

function normalizeShelfRelativePath(value: string): string {
  return value.trim().replace(/\\/g, '/').replace(/^\.\//, '');
}

function excludedScreenshotSet(options?: ShelfDigestExclusions): Set<string> | undefined {
  if (!options?.cover && !options?.gameplayScreenshots?.length) return undefined;
  const set = new Set<string>();
  if (typeof options.cover === 'string' && options.cover.trim() && !/^(?:[a-z]+:|\/)/i.test(options.cover)) {
    set.add(normalizeShelfRelativePath(options.cover));
  }
  for (const shot of options.gameplayScreenshots ?? []) {
    if (typeof shot === 'string' && shot.trim()) set.add(normalizeShelfRelativePath(shot));
  }
  return set.size ? set : undefined;
}

/** True for cover captures and playtest screenshots that must not cause spurious delivery or self-test loops. */
export function isScreenshotArtifactPath(filePath: string, options?: ShelfDigestExclusions): boolean {
  const normalized = normalizeShelfRelativePath(filePath);
  if (COVER_CAPTURE_PATH_RE.test(normalized) || PLAYTEST_SCREENSHOT_PATH_RE.test(normalized)) return true;
  return excludedScreenshotSet(options)?.has(normalized) ?? false;
}

/** True for files outside the playable game runtime (attachments, cover/playtest screenshots, tuning, exports, ports). */
export function isNonPlayableShelfPath(filePath: string, options?: ShelfDigestExclusions): boolean {
  const normalized = normalizeShelfRelativePath(filePath);
  if (!normalized || normalized.startsWith(`${SHELF_ATTACHMENTS_DIR}/`)) return true;
  if (normalized.split('/').some(part => part.startsWith('.'))) return true;
  if (NON_PLAYABLE_AUX_PATH_RE.test(normalized)) return true;
  return isScreenshotArtifactPath(normalized, options);
}

/**
 * A digest of a file list that changes when any game file is added, removed or rewritten. Attachments copied into the
 * project before a turn and cover / playtest screenshot captures do not count as playable deliveries.
 */
export function shelfFilesDigest(files: readonly ShelfFileEntry[], options?: ShelfDigestExclusions): string {
  const excluded = excludedScreenshotSet(options);
  const hash = createHash('sha256');
  for (const file of files) {
    const normalized = normalizeShelfRelativePath(file.path);
    if (normalized.startsWith(`${SHELF_ATTACHMENTS_DIR}/`)) continue;
    if (normalized.split('/').some(part => part.startsWith('.'))) continue;
    if (COVER_CAPTURE_PATH_RE.test(normalized) || PLAYTEST_SCREENSHOT_PATH_RE.test(normalized) || excluded?.has(normalized)) continue;
    hash.update(`${file.path}\t${file.size}\t${file.etag}\n`);
  }
  return hash.digest('hex');
}

/**
 * Deterministic digest of playable game files only, used to bind `GameSelfTestVerification` to the playable source
 * without invalidating self-tests when `assets/cover.png`, `assets/playtest-shot-*.png`, `tuning.json`, or channel
 * export directories change afterwards.
 */
export function playableFilesDigest(files: readonly ShelfFileEntry[], options?: ShelfDigestExclusions): string {
  const hash = createHash('sha256');
  const sorted = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  for (const file of sorted) {
    if (isNonPlayableShelfPath(file.path, options)) continue;
    hash.update(`${file.path}\t${file.size}\t${file.etag}\n`);
  }
  return hash.digest('hex');
}

type PilotDeliveryInput = {
  gameId: string;
  games: PilotDeliveryGames;
  shelf: Pick<ShelfClient, 'list'> | null;
  signal?: AbortSignal;
  log?: (message: string, detail?: Record<string, unknown>) => void;
  /** Puts the game's changed media into the library (OPEND-6234); its failure never affects the delivery. */
  indexLibrary?: LibraryIndexer;
  /** Observe the exact file list already fetched for this turn without affecting game promotion. */
  onFiles?: (project: ShelfDigestExclusions & { projectId: string; filesDigest?: string }, revision: string, files: readonly ShelfFileEntry[]) => void;
  /** Immutable version of a changed, playable project after recording its delivery. */
  onDelivered?: (revision: string) => void;
  /** The revision Pilot committed for the game's Shelf project this turn; the latest one when absent. */
  revision?: string;
};

async function recordLatestDelivery(input: PilotDeliveryInput) {
  const { gameId, games, shelf } = input;
  const log = input.log ?? (() => {});
  let project;
  try {
    project = await games.shelfProject(gameId);
  } catch (error) {
    log('Could not verify the Shelf project for this game', { gameId, error: (error as Error)?.message });
    return 'unreadable';
  }
  if (!project) return 'not-in-shelf';
  if (!shelf) return 'unreadable';
  let files: ShelfFileEntry[];
  let revision: string;
  try {
    ({ files, revision } = await listShelfFilesAt(shelf, project.projectId, input.signal, input.revision));
    if (!revision?.trim()) return 'unreadable';
  } catch (error) {
    log('Could not list the game files in Shelf', { gameId, projectId: project.projectId, error: (error as Error)?.message });
    return 'unreadable';
  }
  try {
    input.onFiles?.(project, revision, files);
  } catch {
    // An unavailable measurement must not block promotion of a playable game.
    log('Could not observe Pilot media delivery', { gameId });
  }
  const digest = shelfFilesDigest(files, project);
  if (digest === project.filesDigest) return 'unchanged';
  const playable = files.some(file => file.path === SHELF_GAME_ENTRY);
  const playableDigest = playableFilesDigest(files, project);
  const card = await games.recordShelfDelivery(gameId, digest, playable, revision, playableDigest);
  if (!card) return 'unchanged';
  return { projectId: project.projectId, revision, files, playable, card, exclusions: project };
}

export async function checkPilotDelivery(input: PilotDeliveryInput): Promise<PilotDelivery> {
  const { gameId, games } = input;
  const recorded = await games.withShelfDeliveryLock(gameId, () => recordLatestDelivery(input));
  if (typeof recorded === 'string') return recorded;
  const { projectId, revision, files, playable, card, exclusions } = recorded;
  const media = gameMediaFiles(files).filter(
    file => !file.path.split('/').some(part => part.startsWith('.')) && !isScreenshotArtifactPath(file.path, exclusions),
  );
  if (input.indexLibrary && media.length) {
    await input.indexLibrary({
      projectId,
      revision,
      files: media,
      source: 'game',
      game: { id: gameId, title: card.title || gameId },
    }).catch(error => input.log?.('Could not index the game media into the library', { gameId, error: (error as Error)?.message }));
  }
  if (playable) input.onDelivered?.(revision);
  return playable ? 'delivered' : 'no-entry';
}

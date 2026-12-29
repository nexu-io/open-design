/**
 * Projects a cloud Agent conversation works on (OPEND-6489).
 *
 * A conversation can work on any number of projects. The Agent creates them during a turn, or the user opens or
 * attaches them; each one is recorded for the conversation and mounted into its Pilot session. The record decides
 * which projects the Agent's tool calls may touch.
 *
 * The sandbox layout is shared with Pilot and with the instructions and Skills the Agent reads:
 * - `/workspace/projects/<projectId>/` holds a project the Agent may write;
 * - `/workspace/refs/<projectId>/` holds a read-only reference;
 * - `/workspace/exports/` holds exported files (slides, PDF, images) of the active project.
 * The directory name is the project's own ID, the same one the turn context and tool calls use; the Shelf project
 * ID only selects storage and never appears in a path.
 */

/** A studio a cloud Agent project belongs to; the same IDs as `STUDIO_SPECS`. */
export type StudioId = 'game' | 'design' | 'motion' | 'tv';

export const AGENT_PROJECT_STUDIOS: readonly StudioId[] = Object.freeze(['game', 'design', 'motion', 'tv']);

/** What kind of artifact a project is. Design projects split into slides, documents, posters and prototypes. */
export type ProjectCategory = 'game' | 'motion' | 'tv' | 'slides' | 'document' | 'poster' | 'prototype';

export const PROJECT_CATEGORIES: readonly ProjectCategory[] = Object.freeze([
  'game',
  'motion',
  'tv',
  'slides',
  'document',
  'poster',
  'prototype',
]);

/**
 * How the user started the conversation (studio or fine-grained composer mode).
 * Passed in `<opendesign_turn_context><entry_mode>` as a default prior rather than a hard lock.
 */
export type EntryMode =
  | 'super-agent'
  | 'game'
  | 'motion'
  | 'tv'
  | 'design'
  | 'slides'
  | 'document'
  | 'poster'
  | 'website'
  | 'visualization'
  | 'coding'
  | 'research'
  | 'image'
  | 'audio'
  | 'brand';

export const ENTRY_MODES: readonly EntryMode[] = Object.freeze([
  'super-agent',
  'game',
  'motion',
  'tv',
  'design',
  'slides',
  'document',
  'poster',
  'website',
  'visualization',
  'coding',
  'research',
  'image',
  'audio',
  'brand',
]);

export function isEntryMode(value: unknown): value is EntryMode {
  return typeof value === 'string' && (ENTRY_MODES as readonly string[]).includes(value);
}

/** One project, by its OpenGame ID and its Shelf project. */
export type ProjectRef = {
  studio: StudioId;
  projectId: string;
  shelfProjectId: string;
};

/** Read-write for the conversation owner's own projects; read-only for references. */
export type ProjectAccess = 'rw' | 'ro';

/** Whose project a read-only reference is: the user's own, or a frozen published snapshot of someone else's. */
export type ReferenceOwnership = 'owned' | 'public_snapshot';

/** The sandbox root that holds every mounted project. */
export const SANDBOX_WORKSPACE_ROOT = '/workspace';
/** Writable projects. */
export const SANDBOX_PROJECTS_DIR = '/workspace/projects';
/** Read-only references. */
export const SANDBOX_REFS_DIR = '/workspace/refs';
/** Exported files of the active project. */
export const SANDBOX_EXPORTS_DIR = '/workspace/exports';

/** A project ID usable as a sandbox directory name. */
const MOUNT_NAME = /^[A-Za-z0-9_-]{1,128}$/;

export function isMountableProjectId(projectId: string): boolean {
  return MOUNT_NAME.test(projectId);
}

/** The sandbox directory of a mounted project, with a trailing slash. */
export function projectMountPath(projectId: string, access: ProjectAccess): string {
  if (!isMountableProjectId(projectId)) throw new Error(`Project ID cannot name a sandbox directory: ${projectId}`);
  return `${access === 'rw' ? SANDBOX_PROJECTS_DIR : SANDBOX_REFS_DIR}/${projectId}/`;
}

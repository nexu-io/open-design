import { publicToolName } from './public-names.mjs';

/**
 * Super Agent project soft lock (OPEND-6424). The local server and the cloud phase-1 bridge share the
 * classification below so a browser window or an external MCP client cannot rename, trash or import
 * into a Motion project while an Agent turn owns it.
 */

export const PROJECT_AGENT_ACTIVE_MESSAGE =
  'Super Agent is updating this project. Wait for the run to finish before editing.';
export const PROJECT_AGENT_ACTIVE_RENAME_MESSAGE =
  'Super Agent is updating this project. Wait for the run to finish before renaming.';

export type ActiveMotionProjectTurn = { chatId: string; state: 'running' | 'waiting' };

/** Phase-1 Motion tools that write into a project and therefore obey the Super Agent soft lock. */
const PHASE1_MOTION_WRITE_TOOLS = new Set([
  'openmotion_edit_project',
  'openmotion_restore_version',
  'openmotion_import_assets',
]);
const PHASE1_MOTION_MANAGE_WRITE_ACTIONS = new Set(['rename', 'trash', 'restore', 'delete']);
/** Canonical asset tools plus the `openmotion_assets` compatibility alias both reach the same handler. */
const PHASE1_MOTION_ASSETS_TOOLS = new Set(['openmotion_assets_use', 'openmotion_assets']);
/**
 * Asset actions that commit project files: `import_to_project` calls `importAssets.importItems` (the action
 * Studio's asset-library import sends) and `install_component` calls `installMotionComponent`.
 */
const PHASE1_MOTION_ASSETS_WRITE_ACTIONS = new Set(['import_to_project', 'install_component']);
// The local runtime also supports applying an existing transcript with the captions command.
const PHASE1_MOTION_CAPTION_WRITE_COMMANDS = new Set(['captions', 'caption_add', 'caption_update', 'caption_toggle']);

/**
 * Decides whether a phase-1 call mutates a Motion project. The name must already be normalized with
 * `publicToolName` so legacy `motion_*` aliases from an older Studio bundle cannot skip the lock.
 */
export function isPhase1MotionWriteTool(toolName: string, toolArgs: Record<string, unknown>): boolean {
  if (PHASE1_MOTION_WRITE_TOOLS.has(toolName)) return true;
  const action = typeof toolArgs.action === 'string' ? toolArgs.action : '';
  if (PHASE1_MOTION_ASSETS_TOOLS.has(toolName)) {
    if (action === 'transcript') {
      const transcript = phase1MotionToolArguments(toolArgs.transcript);
      return typeof transcript.command === 'string' && PHASE1_MOTION_CAPTION_WRITE_COMMANDS.has(transcript.command);
    }
    return PHASE1_MOTION_ASSETS_WRITE_ACTIONS.has(action);
  }
  return toolName === 'openmotion_manage_project' && PHASE1_MOTION_MANAGE_WRITE_ACTIONS.has(action);
}

/** Canonical tool name of a phase-1 call body; empty when the caller sent no usable name. */
export function phase1MotionToolName(name: unknown): string {
  return typeof name === 'string' ? publicToolName(name) : '';
}

/** Phase-1 call arguments as a plain record; malformed bodies degrade to an empty argument set. */
export function phase1MotionToolArguments(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

/** Project a write targets: caption operations use the nested transcript project first. */
export function phase1MotionWriteProjectId(toolName: string, argsObj: Record<string, unknown>, activeProjectId: string): string {
  if (PHASE1_MOTION_ASSETS_TOOLS.has(toolName) && argsObj.action === 'transcript') {
    const transcript = phase1MotionToolArguments(argsObj.transcript);
    return String(transcript.projectId ?? argsObj.projectId ?? '') || activeProjectId;
  }
  const explicit = typeof argsObj.projectId === 'string' ? argsObj.projectId.trim() : '';
  return explicit || activeProjectId;
}

/** Message for a blocked write, naming rename specifically because Studio shows it inline. */
export function phase1MotionWriteMessage(argsObj: Record<string, unknown>): string {
  return argsObj.action === 'rename' ? PROJECT_AGENT_ACTIVE_RENAME_MESSAGE : PROJECT_AGENT_ACTIVE_MESSAGE;
}

/**
 * Body for a blocked write. `activeAgentTurn` stays at the top level for the local Studio bundle, while
 * `details.activeAgentTurn` matches the cloud `CloudError` envelope so both clients read one shape.
 */
export function projectAgentActiveBody(activeAgentTurn: ActiveMotionProjectTurn, message: string = PROJECT_AGENT_ACTIVE_MESSAGE) {
  return {
    code: 'PROJECT_AGENT_ACTIVE',
    error: message,
    applied: false,
    activeAgentTurn,
    details: { activeAgentTurn },
  };
}

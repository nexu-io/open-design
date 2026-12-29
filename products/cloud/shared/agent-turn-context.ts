/**
 * The per-turn state block (L4) appended to each OpenDesign Agent turn (OPEND-6489).
 *
 * `<opendesign_turn_context>` tells the Agent how the conversation started, whether clarification is restricted
 * for this turn, which options the user picked (genre, style and the like) and which projects are mounted where.
 * Every turn appends a fresh block and older blocks stay untouched in history, so the latest block is authoritative.
 * The block is shallow semantic XML within TURN_CONTEXT_MAX_BYTES. When it would not fit, descriptions are cut
 * first, then controls and optional GUI hints; the entry mode, clarification guard, projects, titles, mounts, statuses and
 * screenshots are always kept.
 */
import type { EntryMode, ProjectCategory, ReferenceOwnership, StudioId } from './agent-projects.ts';
import type { SuperAgentContextTag, SuperAgentMessage } from './super-agent.ts';
import type { GameSelfTestOutcome } from './game-contract.ts';

/** Upper bound for the whole block, in UTF-8 bytes. */
export const TURN_CONTEXT_MAX_BYTES = 6144;
/** At most this many referenced projects are listed. */
export const TURN_CONTEXT_MAX_REFERENCES = 5;
/** At most this many screenshots are listed per project. */
export const TURN_CONTEXT_MAX_SCREENSHOTS = 3;
const TITLE_MAX_BYTES = 120;
const CONTROLS_MAX_BYTES = 160;

/**
 * Optional per-turn clarification guard emitted only when clarification or Choice Card rendering must be restricted.
 * Omitted on normal card-capable Turn 1 so the Agent decides freely per L1 instructions.
 * - `forbid`: ask zero clarifying questions and emit no Choice Card (evals, follow-up turns, active projects,
 *   templates/remixes, attachments, coding, or post-clarification turns).
 * - `no_card`: host cannot render a Choice Card (CLI/external clients or hosts without Choice Card UI); never emit
 *   a Choice Card block and only ask 1 short sentence on zero category cue in `super-agent` mode.
 */
export type TurnContextClarification = 'forbid' | 'no_card';

export type TurnClarificationGuardInput = {
  /** Hard-forbid conditions where asking any clarifying question is disallowed. */
  isEval?: boolean;
  failFastOnApproval?: boolean;
  isDirectTrack?: boolean;
  isCoding?: boolean;
  isPublishTurn?: boolean;
  hasActiveOrReferencedProjects?: boolean;
  hasAttachments?: boolean;
  isFollowUpTurn?: boolean;
  hasCompactedHistory?: boolean;
  /** Whether the client can render an interactive Choice Card. */
  supportsChoiceCard?: boolean;
};

/**
 * Resolves the optional L4 `<clarification>` guard shared across Cloud and Local turns:
 * - `forbid` for any hard-locked direct condition (evals, failFast, direct track, coding, publish, existing projects, attachments, follow-ups);
 * - `no_card` when the client cannot render Choice Cards;
 * - `undefined` (omitted from L4) on normal card-capable Turn 1 so the Agent decides freely per L1.
 */
export function resolveTurnClarificationGuard(input: TurnClarificationGuardInput): TurnContextClarification | undefined {
  if (
    input.isEval
    || input.failFastOnApproval
    || input.isDirectTrack
    || input.isCoding
    || input.isPublishTurn
    || input.hasActiveOrReferencedProjects
    || input.hasAttachments
    || input.isFollowUpTurn
    || input.hasCompactedHistory
  ) {
    return 'forbid';
  }
  return input.supportsChoiceCard === true ? undefined : 'no_card';
}

export type TurnContextProject = {
  studio: StudioId;
  category: ProjectCategory;
  id: string;
  title: string;
  /** The mounted directory path (sandbox or local workspace). Omitted when not directly mounted. */
  mount?: { path: string; writable: boolean; ownership?: ReferenceOwnership };
  status?: string;
  selfTest?: GameSelfTestOutcome;
  controls?: string;
  /** Project-relative paths; listed only when the project is mounted. */
  screenshots?: readonly string[];
  description?: string;
};

/** At most this many options are listed. */
export const TURN_CONTEXT_MAX_OPTIONS = 64;
export const TURN_CONTEXT_MAX_OPTION_LENGTH = 2048;

export type WorkspaceDefaultModelEntry = {
  readonly modality: 'image' | 'video' | 'audio';
  /** Unprefixed AMR/Pilot model ID (e.g. `gpt-image-2.6-sunburst`). */
  readonly modelId: string;
  /** Optional display label from the live catalog (e.g. `GPT Image 2.6 Sunburst`). */
  readonly label?: string;
};

export type TurnContext = {
  /** Selected studio or fine-grained composer mode (default prior, never a hard lock over explicit user prompts). */
  entryMode: EntryMode;
  /** Optional clarification restriction; omitted on normal card-capable Turn 1. */
  clarification?: TurnContextClarification;
  /** The composer options sent with this turn, as the user saw them (e.g. "Platformer", "Pixel art", "9:16"). */
  options?: readonly SuperAgentContextTag[];
  /** Saved & live-entitled workspace default media models (Settings -> Default model), excluding explicitly overridden modalities. */
  workspaceDefaults?: readonly WorkspaceDefaultModelEntry[];
  active?: TurnContextProject;
  /** In order of relevance; the first TURN_CONTEXT_MAX_REFERENCES are listed, sorted by ID. */
  references?: readonly TurnContextProject[];
  /**
   * The folder of the conversation's outputs project (OPEND-6755). Writable while the conversation has no project the
   * Agent may write: files saved there are shown in the conversation and their media listed in the library.
   * Read-only once it has one, holding what the Agent made earlier.
   */
  outputs?: { path: string; access: 'rw' | 'ro' };
};

const encoder = new TextEncoder();

function bytes(text: string): number {
  return encoder.encode(text).length;
}

/** Cuts `text` to at most `maxBytes` UTF-8 bytes without splitting a character. */
function clip(text: string, maxBytes: number): string {
  if (bytes(text) <= maxBytes) return text;
  let out = '';
  let used = 0;
  for (const char of text) {
    used += bytes(char);
    if (used > maxBytes) break;
    out += char;
  }
  return out;
}

function escape(text: string): string {
  return text.replaceAll('\0', '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

function joinPath(mount: string, relative: string): string {
  return `${mount.replace(/\/+$/, '')}/${relative.replace(/^\/+/, '')}`;
}

type Optional = { controls?: string; description?: string };

function renderProject(tag: 'active_project' | 'project', project: TurnContextProject, optional: Optional, indent: string): string {
  const inner = `${indent}  `;
  const lines = [`${indent}<${tag} studio="${escape(project.studio)}" category="${escape(project.category)}" id="${escape(project.id)}">`,
    `${inner}<title>${escape(clip(project.title, TITLE_MAX_BYTES))}</title>`];
  const { mount } = project;
  if (mount) {
    const ownership = !mount.writable && mount.ownership ? ` access="${escape(mount.ownership)}"` : '';
    lines.push(`${inner}<mount writable="${mount.writable}"${ownership}>${escape(mount.path)}</mount>`);
  }
  if (project.status) lines.push(`${inner}<status>${escape(project.status)}</status>`);
  if (project.selfTest) lines.push(`${inner}<self_test>${escape(project.selfTest)}</self_test>`);
  if (optional.controls) lines.push(`${inner}<controls>${escape(optional.controls)}</controls>`);
  const screenshots = mount ? (project.screenshots ?? []).slice(0, TURN_CONTEXT_MAX_SCREENSHOTS) : [];
  if (screenshots.length) lines.push(`${inner}<screenshots>${escape(screenshots.map(item => joinPath(mount!.path, item)).join(', '))}</screenshots>`);
  if (optional.description) lines.push(`${inner}<description>${escape(optional.description)}</description>`);
  lines.push(`${indent}</${tag}>`);
  return lines.join('\n');
}

const IMPLICIT_MEDIA_MODEL_OPTION_KEYS = new Set(['imageModelId', 'videoModelId', 'audioModelId', 'modelId']);

function isUnselectedDefaultMediaOption(tag: SuperAgentContextTag): boolean {
  if ((tag.source ?? 'default') === 'explicit') return false;
  const key = tag.optionKey;
  if (!key) return false;
  return IMPLICIT_MEDIA_MODEL_OPTION_KEYS.has(key)
    || key.startsWith('imageParams.')
    || key.startsWith('videoParams.')
    || key.startsWith('audioParams.');
}

/** A mode chip's display label may describe its default engine. Only the actual mode ID was selected. */
export function composerTurnOptions(message?: Pick<SuperAgentMessage, 'mode' | 'contextTags'>): SuperAgentContextTag[] {
  return (message?.contextTags ?? [])
    .filter(tag => !isUnselectedDefaultMediaOption(tag))
    .map(tag => {
      if (tag.kind !== 'mode' || tag.source !== 'explicit') return tag;
      return message?.mode ? { ...tag, label: message.mode } : { ...tag, source: 'default' };
    });
}

/** Normalizes a model string, returning undefined for empty values or `'default'`. */
export function explicitTurnModel(model?: string): string | undefined {
  const trimmed = typeof model === 'string' ? model.trim() : '';
  return trimmed && trimmed !== 'default' ? trimmed.slice(0, 300) : undefined;
}

/** Appends rendered composer options to `parts` when at least one option survives filtering. */
export function appendTurnComposerOptions(
  parts: string[],
  message?: Pick<SuperAgentMessage, 'mode' | 'contextTags'>,
): void {
  if (!message?.contextTags?.length) return;
  const rendered = renderComposerOptions(composerTurnOptions(message));
  if (rendered) parts.push(rendered);
}

/** GUI selections are facts about this turn. Legacy tags have no record of a deliberate choice. */
export function renderComposerOptions(tags: readonly SuperAgentContextTag[], maxBytes = TURN_CONTEXT_MAX_BYTES): string {
  const groups: string[] = [];
  let remaining = maxBytes;
  for (const [source, name] of [['explicit', 'requested_options'], ['default', 'default_options']] as const) {
    const items: string[] = [];
    const wrapperBytes = bytes(`<${name}></${name}>`);
    for (const tag of tags.slice(0, TURN_CONTEXT_MAX_OPTIONS)) {
      if ((tag.source ?? 'default') !== source) continue;
      const label = tag.label.replaceAll('\0', '').trim().slice(0, TURN_CONTEXT_MAX_OPTION_LENGTH);
      if (!label) continue;
      const key = tag.kind === 'mode' ? 'mode' : tag.optionKey;
      const value = key === 'designSystemId' && typeof tag.designSystemId === 'string' && tag.designSystemId.trim()
        ? tag.designSystemId.trim().slice(0, TURN_CONTEXT_MAX_OPTION_LENGTH)
        : label;
      const item = `<option${key ? ` key="${escape(key)}"` : ''}>${escape(value)}</option>`;
      const size = bytes(item) + (items.length ? 0 : wrapperBytes);
      if (size > remaining) continue;
      items.push(item);
      remaining -= size;
    }
    if (items.length) groups.push(`<${name}>${items.join('')}</${name}>`);
  }
  return groups.join('');
}

const WORKSPACE_DEFAULT_MODALITY_ORDER = ['image', 'video', 'audio'] as const;
const VALID_WORKSPACE_DEFAULT_MODEL_ID = /^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,179}$/;

function renderWorkspaceDefaults(entries?: readonly WorkspaceDefaultModelEntry[]): string {
  if (!entries?.length) return '';
  const byModality = new Map<'image' | 'video' | 'audio', WorkspaceDefaultModelEntry>();
  for (const entry of entries) {
    const modelId = entry.modelId.replaceAll('\0', '').trim();
    if (!VALID_WORKSPACE_DEFAULT_MODEL_ID.test(modelId)) continue;
    if (!byModality.has(entry.modality)) {
      byModality.set(entry.modality, { ...entry, modelId });
    }
  }
  const items: string[] = [];
  for (const modality of WORKSPACE_DEFAULT_MODALITY_ORDER) {
    const entry = byModality.get(modality);
    if (!entry) continue;
    const label = entry.label ? clip(entry.label.replaceAll('\0', '').trim(), TITLE_MAX_BYTES) : '';
    items.push(
      label
        ? `<model modality="${modality}" id="${escape(entry.modelId)}">${escape(label)}</model>`
        : `<model modality="${modality}" id="${escape(entry.modelId)}" />`,
    );
  }
  if (!items.length) return '';
  return `<workspace_default_models>Saved Settings defaults verified for this account. Precedence: explicit user message &gt; explicit requested_options (including Auto) &gt; workspace defaults &gt; discovery fallback. Pass exact id as model to opendesign_capability_run after confirming compatibility with opendesign_discover; not authorization to generate or spend.${items.join('')}</workspace_default_models>`;
}

let scopedWorkspaceDefaults: readonly WorkspaceDefaultModelEntry[] | undefined;

/**
 * Runs a synchronous turn-context render with `workspaceDefaults` injected inside `head()`
 * so the block participates in `TURN_CONTEXT_MAX_BYTES` budgeting through a single render path.
 */
export function withTurnContextWorkspaceDefaults<T>(
  entries: readonly WorkspaceDefaultModelEntry[] | undefined,
  render: () => T,
): T {
  const previous = scopedWorkspaceDefaults;
  scopedWorkspaceDefaults = entries;
  try {
    return render();
  } finally {
    scopedWorkspaceDefaults = previous;
  }
}

/** Renders the L4 block for one turn. */
export function renderTurnContext(context: TurnContext): string {
  const tags = context.options ?? [];
  let options = renderComposerOptions(tags);
  let workspaceDefaults = renderWorkspaceDefaults(context.workspaceDefaults ?? scopedWorkspaceDefaults);
  const head = () => [
    `<entry_mode>${escape(context.entryMode)}</entry_mode>`,
    ...(context.clarification ? [`<clarification>${escape(context.clarification)}</clarification>`] : []),
    ...(options ? [options] : []),
    ...(workspaceDefaults ? [workspaceDefaults] : []),
    ...(context.outputs?.access === 'rw'
      ? [`<outputs path="${escape(context.outputs.path)}">Save standalone images, audio, video and other loose files you make for the user in this folder, not in another sandbox directory: the user sees them in the conversation and in Assets. This folder is NOT a game or design project and cannot be passed as projectId; to build a game or design project when no &lt;active_project&gt; is mounted, create one first with opendesign_project_write(action="create").</outputs>`]
      : context.outputs
        ? [`<outputs path="${escape(context.outputs.path)}" access="ro">Files you made for the user earlier in this conversation, read-only.</outputs>`]
        : []),
  ];
  const references = (context.references ?? []).slice(0, TURN_CONTEXT_MAX_REFERENCES)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const projects = [...(context.active ? [context.active] : []), ...references];
  const optional: Optional[] = projects.map(project => ({
    controls: project.controls ? clip(project.controls.replaceAll('\0', ''), CONTROLS_MAX_BYTES) : undefined,
    description: project.description?.replaceAll('\0', '') || undefined,
  }));
  const render = () => {
    if (!projects.length) return `<opendesign_turn_context>${head().join('')}</opendesign_turn_context>`;
    const lines = ['<opendesign_turn_context>', ...head().map(line => `  ${line}`)];
    let index = 0;
    if (context.active) lines.push(renderProject('active_project', context.active, optional[index++], '  '));
    if (references.length) {
      lines.push('  <referenced_projects>');
      for (const reference of references) lines.push(renderProject('project', reference, optional[index++], '    '));
      lines.push('  </referenced_projects>');
    }
    lines.push('</opendesign_turn_context>');
    return lines.join('\n');
  };

  // Shorten descriptions from the last project backwards, then drop controls the same way.
  for (const field of ['description', 'controls'] as const) {
    for (let index = optional.length - 1; index >= 0; index--) {
      const value = optional[index][field];
      if (!value) continue;
      if (bytes(render()) <= TURN_CONTEXT_MAX_BYTES) return render();
      if (field === 'controls') {
        optional[index][field] = undefined;
        continue;
      }
      // Escaping can make the rendered text longer than the value, so cut again until the block fits or nothing is left.
      let kept = value;
      for (let over = bytes(render()) - TURN_CONTEXT_MAX_BYTES; kept && over > 0; over = bytes(render()) - TURN_CONTEXT_MAX_BYTES) {
        kept = clip(kept, bytes(kept) - over);
        optional[index][field] = kept || undefined;
      }
    }
  }
  if (bytes(render()) > TURN_CONTEXT_MAX_BYTES && workspaceDefaults) workspaceDefaults = '';
  const over = bytes(render()) - TURN_CONTEXT_MAX_BYTES;
  if (over > 0 && options) options = renderComposerOptions(tags, bytes(options) - over);
  return render();
}

/**
 * Server-side safety net for cloud Pilot Design HTML turns (OPEND-8324).
 *
 * When a Design HTML turn finishes with zero mounted Design projects yet the Agent still wrote a
 * standalone web deliverable (`index.html` + companion CSS/JS/JSON/assets) into the conversation's
 * `_outputs` Shelf project, promote those committed files into a real Design project, bind it as
 * writable (`rw`) to the conversation's project store, and let `deliverPilotDesigns` present the
 * deliverable preview card and auto-open the Artifact Browser.
 */
import { createHash } from 'node:crypto';
import type { EntryMode } from '../../../shared/agent-projects.ts';
import { designCatalog } from '../../../shared/design-catalog.ts';
import type { DesignScenarioId } from '../../../shared/design-project.ts';
import type { SuperAgentChat, SuperAgentMessage } from '../../../shared/super-agent.ts';
import { isTvStudioArtifact } from '../../../shared/tv-studio-host.ts';
import type { ChatProjectRecord, ChatProjectStore } from '../../../src/contracts/agent-chat-projects.ts';
import { listShelfFilesAt, type ShelfClient } from '../shelf/client.ts';
import { chatOutputsShelfProject } from '../shelf/outputs.ts';
import { conversationEntryMode, resolveTurnDesignScenario, resolveTurnDesignSystemIds } from './input.ts';

const RECOVERABLE_DESIGN_ENTRY_MODES = new Set<EntryMode>([
  'super-agent',
  'design',
  'slides',
  'document',
  'poster',
  'website',
  'visualization',
]);

const NON_HTML_TURN_MODES = new Set<string>(['image', 'audio', 'motion', 'video', 'media', 'game', 'coding']);

const MAX_PROMOTE_FILES = 200;
const MAX_PROMOTE_BYTES = 32 * 1024 * 1024;

const GENERIC_HTML_TITLES = new Set([
  'document',
  'untitled',
  'index',
  'page',
  'app',
  'vite app',
  'opendesign',
  'open design',
]);

const IGNORED_DESIGN_DIRS = new Set(['node_modules', '.git', '__MACOSX', 'dist', 'build', '.next']);
const SKIPPED_OUTPUT_PREFIXES = ['_review/', 'playtests/', '.openmotion/'];

export type PromotedDesignProjectsPort = {
  create(input: {
    requestId: string;
    scenario?: string;
    title?: string;
    templateId?: string | null;
    designSystemId?: string | null;
  }): Promise<{ id: string; revision: string }>;
  shelfProject(id: string): Promise<string | undefined>;
};

export function isDesignOutputsRecoveryEligible(input: {
  chat: Pick<SuperAgentChat, 'projectKind' | 'intent' | 'messages' | 'artifacts'>;
  turnUserMessage?: SuperAgentMessage;
  mountedProjects: readonly ChatProjectRecord[];
  turnArtifactIds?: ReadonlySet<string>;
  presentedArtifactIds?: ReadonlySet<string>;
}): boolean {
  if (input.mountedProjects.some(project => project.studio === 'design' || project.studio === 'game')) {
    return false;
  }
  const activeTurnIds = new Set<string>([
    ...(input.turnArtifactIds ?? []),
    ...(input.presentedArtifactIds ?? []),
  ]);
  for (const artifact of input.chat.artifacts) {
    if (!activeTurnIds.has(artifact.id)) continue;
    if (
      artifact.kind === 'design-project'
      || artifact.kind === 'game-project'
      || artifact.kind === 'motion-project'
      || isTvStudioArtifact(artifact)
    ) {
      return false;
    }
  }
  const mode = input.turnUserMessage?.mode;
  if (typeof mode === 'string' && NON_HTML_TURN_MODES.has(mode)) return false;
  const hasExplicitImageFormat = (input.turnUserMessage?.contextTags ?? []).some(
    tag => tag.optionKey === 'designFormat' && /image|图像/i.test(tag.label),
  );
  if (hasExplicitImageFormat) return false;

  const scenario = resolveTurnDesignScenario(input.chat, input.turnUserMessage);
  if (scenario) return true;
  const entryMode = conversationEntryMode(input.chat);
  return RECOVERABLE_DESIGN_ENTRY_MODES.has(entryMode);
}

export function extractHtmlTitle(html: string): string | undefined {
  const match = /<title\b[^>]*>([\s\S]{1,240}?)<\/title>/i.exec(html);
  if (!match) return undefined;
  const cleaned = match[1]
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || GENERIC_HTML_TITLES.has(cleaned.toLowerCase())) return undefined;
  return cleaned.slice(0, 80);
}

function resolveRecoveryScenario(
  chat: Pick<SuperAgentChat, 'projectKind' | 'intent' | 'messages'>,
  turnUserMessage?: SuperAgentMessage,
): DesignScenarioId {
  const explicit = resolveTurnDesignScenario(chat, turnUserMessage);
  if (explicit) return explicit;
  const entryMode = conversationEntryMode(chat);
  switch (entryMode) {
    case 'slides':
      return 'deck';
    case 'document':
      return 'document';
    case 'poster':
      return 'poster';
    case 'visualization':
      return 'live-artifact';
    default:
      return 'prototype';
  }
}

function resolveRecoveryTitle(
  html: string,
  chat: Pick<SuperAgentChat, 'title'>,
  turnUserMessage?: SuperAgentMessage,
): string {
  const fromHtml = extractHtmlTitle(html);
  if (fromHtml) return fromHtml;
  const fromChat = chat.title?.replace(/\s+/g, ' ').trim();
  if (fromChat && fromChat.toLowerCase() !== 'new chat' && fromChat !== '新对话') {
    return fromChat.slice(0, 80);
  }
  const fromPrompt = turnUserMessage?.text?.replace(/\s+/g, ' ').trim();
  if (fromPrompt) return fromPrompt.slice(0, 80);
  return 'Design Project';
}

function isEligiblePromotedOutputPath(filePath: string): boolean {
  if (!filePath || filePath.includes('\0') || filePath.includes('\\') || filePath.startsWith('/')) return false;
  const parts = filePath.split('/');
  if (parts.some(part => !part || part === '.' || part === '..' || part.startsWith('.') || IGNORED_DESIGN_DIRS.has(part))) {
    return false;
  }
  const lower = filePath.toLowerCase();
  return !SKIPPED_OUTPUT_PREFIXES.some(prefix => lower.startsWith(prefix));
}

export async function promoteOutputsHtmlToDesignProject(deps: {
  chat: Pick<SuperAgentChat, 'id' | 'title' | 'projectKind' | 'intent' | 'messages' | 'artifacts' | 'remote'>;
  turnUserMessage?: SuperAgentMessage;
  pilotRequestId?: string;
  revisions?: Readonly<Record<string, string>>;
  mountedProjects: readonly ChatProjectRecord[];
  turnArtifactIds?: ReadonlySet<string>;
  presentedArtifactIds?: ReadonlySet<string>;
  canWrite?: () => Promise<boolean>;
  shelf: Pick<ShelfClient, 'list' | 'read' | 'commit'> | null;
  designs: PromotedDesignProjectsPort;
  chatProjects: Pick<ChatProjectStore, 'add'>;
  resolveSystemId?: (raw: string) => string | undefined;
  log?: (message: string, detail?: Record<string, unknown>) => void;
}): Promise<ChatProjectRecord | null> {
  if (!deps.shelf) return null;
  if (!isDesignOutputsRecoveryEligible({
    chat: deps.chat,
    turnUserMessage: deps.turnUserMessage,
    mountedProjects: deps.mountedProjects,
    turnArtifactIds: deps.turnArtifactIds,
    presentedArtifactIds: deps.presentedArtifactIds,
  })) {
    return null;
  }
  const outputsShelfProjectId = chatOutputsShelfProject(deps.chat);
  const committedRevision = outputsShelfProjectId ? deps.revisions?.[outputsShelfProjectId] : undefined;
  if (!outputsShelfProjectId || !committedRevision) return null;

  if (deps.canWrite && !(await deps.canWrite().catch(() => false))) return null;

  const listed = await listShelfFilesAt(deps.shelf, outputsShelfProjectId, undefined, committedRevision);
  const eligible = listed.files.filter(file => isEligiblePromotedOutputPath(file.path));
  const indexEntry = eligible.find(file => file.path === 'index.html');
  if (!indexEntry || indexEntry.size <= 0) return null;
  if (eligible.length > MAX_PROMOTE_FILES) return null;
  const totalBytes = eligible.reduce((sum, file) => sum + file.size, 0);
  if (totalBytes <= 0 || totalBytes > MAX_PROMOTE_BYTES) return null;

  const indexRead = await deps.shelf.read({
    projectId: outputsShelfProjectId,
    path: 'index.html',
    revision: committedRevision,
  });
  if (indexRead.status !== 'ok') return null;
  const indexBytes = Buffer.from(indexRead.body);
  const indexHtml = indexBytes.toString('utf8');
  if (!indexHtml.trim() || !/<(?:!doctype|html|head|body|div|main|section|article|canvas|svg|script|style)\b/i.test(indexHtml)) {
    return null;
  }

  const puts: Array<{ path: string; body: Buffer }> = [{ path: 'index.html', body: indexBytes }];
  for (const file of eligible) {
    if (file.path === 'index.html') continue;
    const read = await deps.shelf.read({
      projectId: outputsShelfProjectId,
      path: file.path,
      revision: committedRevision,
    });
    if (read.status !== 'ok') continue;
    puts.push({ path: file.path, body: Buffer.from(read.body) });
  }

  const resolveSystemId = deps.resolveSystemId ?? (raw => designCatalog().system(raw)?.id);
  const scenario = resolveRecoveryScenario(deps.chat, deps.turnUserMessage);
  const title = resolveRecoveryTitle(indexHtml, deps.chat, deps.turnUserMessage);
  const designSystemIds = resolveTurnDesignSystemIds(deps.turnUserMessage, resolveSystemId);
  const designSystemId = designSystemIds[0];

  const turnKey = deps.pilotRequestId || deps.turnUserMessage?.id || committedRevision;
  const createRequestId = `og-outputs-promote:${createHash('sha256').update(`${deps.chat.id}\n${turnKey}`).digest('hex')}`;
  const created = await deps.designs.create({
    requestId: createRequestId,
    scenario,
    title,
    ...(designSystemId ? { designSystemId } : {}),
  });
  const targetShelfProjectId = await deps.designs.shelfProject(created.id);
  if (!targetShelfProjectId) return null;

  const commitRequestId = `og-outputs-promote-files:${createHash('sha256').update(`${created.id}\n${committedRevision}`).digest('hex')}`;
  await deps.shelf.commit({
    projectId: targetShelfProjectId,
    requestId: commitRequestId,
    baseRevision: created.revision,
    puts,
  });

  const record = await deps.chatProjects.add(deps.chat.id, {
    studio: 'design',
    projectId: created.id,
    shelfProjectId: targetShelfProjectId,
    access: 'rw',
  });
  deps.log?.('Promoted standalone _outputs HTML deliverable into a mounted Design project', {
    chatId: deps.chat.id,
    projectId: created.id,
    scenario,
    fileCount: puts.length,
    designSystemId: designSystemId ?? null,
  });
  return record;
}

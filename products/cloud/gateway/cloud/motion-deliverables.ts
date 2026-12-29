import type { ServerResponse } from 'node:http';
import type { CloudDataOwner } from '../../shared/cloud-data-dir.ts';
import { extractExportVerificationDurationSec, parseArtifactTimestampMs } from '../../shared/export-spec.ts';
import type { SuperAgentArtifact, SuperAgentChat } from '../../shared/super-agent.ts';
import { chatStreamSnapshot, chatStreamUpdate, type ChatStreamState } from '../../shared/super-agent-stream.ts';
import { currentMotionProjectScope, runWithMotionProjectScope } from './motion-projects.ts';

type MotionDeliverableMeta = Pick<SuperAgentArtifact,
  'archiveAssetId' | 'archiveVersionId' | 'durationSec' | 'sourceExportJobId' | 'exportAvailable'>;
export type MotionMetaMap = Map<string, MotionDeliverableMeta>;
export type MotionMetaResolver = (owner: CloudDataOwner, artifacts: readonly SuperAgentArtifact[]) => Promise<MotionMetaMap>;
type Lookup = (artifacts: readonly SuperAgentArtifact[]) => Promise<MotionMetaMap>;
const lookups = new Map<string, Lookup>();

export function setMotionDeliverableLookup(directory: string, lookup?: Lookup) {
  if (lookup) lookups.set(directory, lookup);
  else lookups.delete(directory);
}

function motionDeliverableLookupFor(directory: string) {
  return lookups.get(directory);
}

function motionMetaKey(card: SuperAgentArtifact): string | undefined {
  if (card.kind === 'motion-export' && card.jobId) return 'export:' + card.jobId;
  if (card.kind === 'asset-video' && card.assetId && card.versionId) return 'asset:' + card.assetId + ':' + card.versionId;
}

type DisplayMetaCacheEntry = {
  signature: string;
  expires: number;
  meta: MotionMetaMap;
  pending?: Promise<MotionMetaMap>;
  latestStream?: SuperAgentChat;
};

function mergeDisplayMotionMeta(
  chat: SuperAgentChat,
  meta: MotionMetaMap | undefined,
  owner: string | undefined,
): SuperAgentChat {
  const restricted = owner !== undefined;
  if (!meta?.size && !restricted) return chat;
  return {
    ...chat,
    artifacts: chat.artifacts.map(card => {
      const key = motionMetaKey(card);
      const fields = key ? meta?.get(key) : undefined;
      // Stored cards can predate the requesting user's scope. Only expose verified metadata on restricted reads.
      if (card.kind === 'motion-export' && (fields?.exportAvailable === false || (restricted && !fields?.exportAvailable))) {
        const display = { ...card, exportAvailable: false };
        delete display.archiveAssetId;
        delete display.archiveVersionId;
        delete display.durationSec;
        return restricted ? display : { ...display, ...fields };
      }
      if (restricted && card.kind === 'asset-video') {
        const display = { ...card };
        delete display.sourceExportJobId;
        delete display.durationSec;
        return { ...display, ...fields };
      }
      return fields ? { ...card, ...fields } : card;
    }),
  };
}

export class MotionDisplayMetaCache {
  private readonly entries = new Map<string, DisplayMetaCacheEntry>();
  private readonly getDirectory: () => string;
  private readonly onResolved: (chatId: string, latest: SuperAgentChat, owner: string | undefined) => void;

  constructor(
    getDirectory: () => string,
    onResolved: (chatId: string, latest: SuperAgentChat, owner: string | undefined) => void,
  ) {
    this.getDirectory = getDirectory;
    this.onResolved = onResolved;
  }

  has(key: string): boolean {
    return this.entries.has(key);
  }

  deleteChat(id: string): void {
    for (const key of this.entries.keys()) {
      if (key === id || key.startsWith(id + ':')) this.entries.delete(key);
    }
  }

  private lookup(chat: SuperAgentChat, owner: string | undefined): DisplayMetaCacheEntry | undefined {
    const lookup = motionDeliverableLookupFor(this.getDirectory());
    if (!lookup) return;
    const cards = chat.artifacts.filter(card => motionMetaKey(card));
    const signature = cards.map(motionMetaKey).sort().join('|');
    // The service is bound to one workspace and user. OAuth requests further restrict project visibility.
    const key = owner === undefined ? chat.id : chat.id + ':' + owner;
    const cached = this.entries.get(key);
    if (!signature) {
      this.entries.delete(key);
      return;
    }
    if (cached?.signature === signature && (cached.pending || cached.expires > Date.now())) return cached;
    const entry: DisplayMetaCacheEntry = { signature, expires: 0, meta: cached?.meta ?? new Map() };
    this.entries.delete(key);
    if (this.entries.size >= 128) this.entries.delete(this.entries.keys().next().value!);
    this.entries.set(key, entry);
    entry.pending = Promise.resolve().then(() =>
      runWithMotionProjectScope(owner === undefined ? undefined : { restrictToOwnerUserId: owner }, () => lookup(cards)),
    ).catch(() => new Map()).then(meta => {
      entry.meta = meta;
      entry.expires = Date.now() + 15_000;
      entry.pending = undefined;
      const latest = entry.latestStream;
      entry.latestStream = undefined;
      if (latest && this.entries.get(key) === entry) this.onResolved(chat.id, latest, owner);
      return meta;
    });
    return entry;
  }

  async enrichChat(chat: SuperAgentChat): Promise<SuperAgentChat> {
    const owner = currentMotionProjectScope()?.restrictToOwnerUserId;
    const entry = this.lookup(chat, owner);
    return mergeDisplayMotionMeta(chat, entry?.pending ? await entry.pending : entry?.meta, owner);
  }

  streamSnapshot(snapshot: SuperAgentChat, owner: string | undefined): SuperAgentChat {
    const entry = this.lookup(snapshot, owner);
    if (entry?.pending) entry.latestStream = snapshot;
    return mergeDisplayMotionMeta(snapshot, entry?.meta, owner);
  }
}

export type ScopedStreamSubscriber = {
  owner?: string;
  initializing: boolean;
  latest?: SuperAgentChat;
};

export async function initializeScopedStreamSubscriber(params: {
  res: ServerResponse;
  set: Map<ServerResponse, ScopedStreamSubscriber>;
  subscriber: ScopedStreamSubscriber;
  getInitial: () => Promise<SuperAgentChat>;
  prepareLive: (chat: SuperAgentChat) => SuperAgentChat;
  enrich: (chat: SuperAgentChat) => Promise<SuperAgentChat>;
  existingStreamState: () => ChatStreamState | undefined;
  clearStreamState: () => void;
}): Promise<SuperAgentChat | null> {
  const { res, set, subscriber } = params;
  let snapshot = await params.getInitial();
  do {
    if (res.destroyed || !set.has(res)) return null;
    if (subscriber.latest) {
      const latest = subscriber.latest;
      snapshot = params.prepareLive(latest);
      subscriber.latest = undefined;
    }
    snapshot = await params.enrich(snapshot);
  } while (subscriber.latest);
  if (res.destroyed || !set.has(res)) return null;
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store',
    Connection: 'keep-alive',
  });
  const streamState = params.existingStreamState();
  if (streamState && streamState.fields.get('artifacts') === JSON.stringify(snapshot.artifacts)) {
    res.write(`id: ${streamState.eventId}\nevent: chat\ndata: ${chatStreamSnapshot(streamState)}\n\n`);
  } else {
    params.clearStreamState();
    res.write(`event: chat\ndata: ${JSON.stringify(snapshot)}\n\n`);
  }
  subscriber.initializing = false;
  return snapshot;
}

export function deliverScopedLocalStream(params: {
  set: Map<ServerResponse, ScopedStreamSubscriber>;
  states: Map<string | undefined, ChatStreamState>;
  snapshot: SuperAgentChat;
  only?: { owner?: string };
  prepareDisplay: (snapshot: SuperAgentChat, owner: string | undefined) => SuperAgentChat;
  nextEventId: () => string;
}): void {
  const { set, states, snapshot, only } = params;
  const payloads = new Map<string | undefined, string>();
  for (const [res, subscriber] of set) {
    const { owner } = subscriber;
    if (only && only.owner !== owner) continue;
    if (res.destroyed) {
      set.delete(res);
      continue;
    }
    if (subscriber.initializing) {
      subscriber.latest = snapshot;
      continue;
    }
    // One patch base per visibility scope, independent of the writer's request context.
    let payload = payloads.get(owner);
    if (!payload) {
      const display = params.prepareDisplay(snapshot, owner);
      const { state, update } = chatStreamUpdate(states.get(owner), display, params.nextEventId());
      states.set(owner, state);
      payload = `id: ${state.eventId}\nevent: ${update.event}\ndata: ${update.data}\n\n`;
      payloads.set(owner, payload);
    }
    if (res.writableLength < 2 * 1024 * 1024) res.write(payload);
  }
}

export function recordMotionExportRequest(
  chat: SuperAgentChat, turnId: string | undefined, jobId: unknown,
): void {
  if (!turnId || typeof jobId !== 'string' || !jobId) return;
  const index = chat.messages.findIndex(message => message.role === 'user' && message.id === turnId);
  if (index < 0) return;
  const message = chat.messages[index];
  const jobs = message.motionExportJobIds ?? [];
  if (!jobs.includes(jobId)) chat.messages[index] = { ...message, motionExportJobIds: [...jobs, jobId] };
}

// Older clients saved the successful tool exchange but not the requesting message's job IDs.
// Never infer ownership from a timestamp, a poll, or an incomplete preview.
function legacyMotionExportOrigin(messages: SuperAgentChat['messages'], jobId: string) {
  let turnId: string | undefined;
  for (const message of messages) {
    if (message.role === 'user') turnId = message.id;
    const event = message.toolEvent;
    if (message.role !== 'tool' || event?.status !== 'completed' || event.tool !== 'opendesign_studio_action'
      || !event.inputPreview || !event.outputPreview?.includes(jobId)) continue;
    try {
      const result = JSON.parse(event.outputPreview);
      if (result?.studio === 'motion' && result.replayed === false && result.job?.id === jobId
        && JSON.parse(event.inputPreview)?.action === 'export') return turnId;
    } catch (error) {
      // Only a truncated or malformed JSON preview is expected here.
      if (!(error instanceof SyntaxError)) throw error;
    }
  }
}

export function resolveMotionExportToolArtifact(params: {
  messages: SuperAgentChat['messages'];
  chatArtifacts: readonly SuperAgentArtifact[];
  turnArtifactIds?: ReadonlySet<string>;
  turnUserMessageId?: string;
  turnStartedAt: number;
  readOnly: boolean;
  replayed: boolean;
  isCloudPilotTurn: boolean;
  now: number;
  projectId?: string;
  projectTitle?: string;
  job: {
    id: string;
    projectId?: string;
    createdAt?: number | string;
    mediaDurationSec?: number;
    verification?: unknown;
    archive?: { assetId?: unknown; versionId?: unknown };
  };
}): {
  id: string;
  deliveredMotionProjectId?: string;
  late: boolean;
  isCurrentTurnExport: boolean;
  hasTimestampedCurrentTurnExport: boolean;
  artifact: SuperAgentArtifact;
} | null {
  const { chatArtifacts, turnArtifactIds, turnUserMessageId, turnStartedAt, readOnly, isCloudPilotTurn, now, job } = params;
  const id = `export:${job.id}`;
  const existing = chatArtifacts.find(item => item.id === id);
  const requestedAt = parseArtifactTimestampMs(job.createdAt);
  const historical = params.replayed || (readOnly && (requestedAt === undefined || requestedAt < turnStartedAt));
  const origin = params.messages.find(message =>
    message.role === 'user' && message.motionExportJobIds?.includes(job.id),
  )?.id ?? (!existing && historical ? legacyMotionExportOrigin(params.messages, job.id) : undefined);
  const late = origin !== undefined && origin !== turnUserMessageId;
  const isHistoricalRequery = (existing && (
    (existing.originTurnMessageId && turnUserMessageId && existing.originTurnMessageId !== turnUserMessageId)
    || !turnArtifactIds?.has(existing.id)
  )) || (!origin && historical);
  const durationSec = typeof job.mediaDurationSec === 'number' && Number.isFinite(job.mediaDurationSec) && job.mediaDurationSec > 0
    ? job.mediaDurationSec : extractExportVerificationDurationSec(job.verification);
  const meta = {
    ...(typeof job.archive?.assetId === 'string' && job.archive.assetId
      && typeof job.archive?.versionId === 'string' && job.archive.versionId
      ? { archiveAssetId: job.archive.assetId, archiveVersionId: job.archive.versionId } : {}),
    ...(durationSec ? { durationSec } : {}),
  };
  if (isHistoricalRequery) {
    if (existing) Object.assign(existing, meta);
    return null;
  }
  const encodedJobId = encodeURIComponent(job.id);
  const deliveredMotionProjectId = job.projectId ?? params.projectId;
  const title = params.projectId === deliveredMotionProjectId ? params.projectTitle : undefined;
  return {
    id,
    deliveredMotionProjectId,
    late,
    isCurrentTurnExport: Boolean(deliveredMotionProjectId && job.id && (requestedAt === undefined || requestedAt >= turnStartedAt)),
    hasTimestampedCurrentTurnExport: Boolean(job.id && requestedAt !== undefined && requestedAt >= turnStartedAt),
    artifact: {
      id,
      ...meta,
      originTurnMessageId: existing?.originTurnMessageId ?? origin ?? turnUserMessageId,
      kind: 'motion-export',
      title: `${title || 'Motion'} · MP4`,
      subtitle: 'Exported MP4',
      jobId: job.id,
      exportRequestedAt: job.createdAt,
      projectId: deliveredMotionProjectId,
      ...(isCloudPilotTurn
        ? { url: `/motion-api/exports/${encodedJobId}/view`, downloadUrl: `/motion-api/exports/${encodedJobId}/download` }
        : { downloadUrl: `/api/exports/${encodedJobId}/file` }),
      mimeType: 'video/mp4',
      createdAt: now,
      updatedAt: now,
    },
  };
}

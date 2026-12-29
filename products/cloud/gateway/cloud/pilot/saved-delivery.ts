import { designScenarioToV2WorkType, type PilotDeliveryKind } from '../../../shared/cloud-tracking-bridge.ts';
import type { SuperAgentArtifact } from '../../../shared/super-agent.ts';
import type { ShelfFileEntry } from '../shelf/client.ts';
import { shelfFilesDigest, type ShelfDigestExclusions } from './delivery.ts';
import type { PilotMediaJobUpdate } from './events.ts';

interface SubmittedMedia {
  kind: PilotMediaJobUpdate['modality'];
  role?: PilotMediaJobUpdate['outputRole'];
  card?: { id: string; url: string };
  slotCard?: SuperAgentArtifact;
  file?: { path: string; bytes?: number; gameId?: string; committed?: boolean; overwritten?: boolean; updatedAt?: number };
}

/** In-memory evidence only. A new presentation timestamp alone cannot prove a new delivery. */
export interface PilotDeliveryEvidence {
  committed?: Readonly<Record<string, string>>;
  candidates: Map<string, string>;
  media: Map<string, SubmittedMedia>;
  priorUrls: Set<string | undefined>;
  mediaOnlyGames?: Set<string>;
  projectAttempted?: boolean;
  savedArtifacts?: readonly SuperAgentArtifact[];
}

// Only the Motion entry is known to be rendered. Follow subsequent writes based on that exact revision.
export function isMotionContentEdit(
  result: { revision?: string; changedFiles?: unknown; replayed?: boolean },
  args: Record<string, unknown>,
  authoredRevision?: string,
  includeScenes = false,
): boolean {
  if (result.replayed || !result.revision || result.revision === args.expectedRevision || !Array.isArray(result.changedFiles)) return false;
  // Preview may follow edits to individual scenes. Saved delivery still requires the entry.
  const compositions = result.changedFiles.filter(path =>
    path === 'index.html' || (includeScenes && typeof path === 'string' && path.endsWith('.html')));
  if (!compositions.length) return Boolean(authoredRevision && authoredRevision === args.expectedRevision);
  return compositions.some(path => {
    // Semantic edits report the changed composition without a full file payload.
    const entry = Array.isArray(args.files) && args.files.find(file => file?.path === path);
    return !entry || (typeof entry.content === 'string' && entry.content.trim().length > 0);
  });
}

/** A request can have multiple calls (polling, retries) but only its original job establishes the role. */
export function submittedMedia(evidence: PilotDeliveryEvidence, update: PilotMediaJobUpdate, startedAt: number): SubmittedMedia | undefined {
  if (!update.jobId || (update.createdAt !== undefined && update.createdAt < startedAt)) return;
  let job = evidence.media.get(update.jobId);
  if (!job && update.submitted) {
    job = { kind: update.modality, role: update.outputRole };
    evidence.media.set(update.jobId, job);
  }
  return job;
}

/** A component can replace a poster without ever producing its own card. Repeated polls are not writes. */
export function recordMediaFile(
  evidence: PilotDeliveryEvidence, job: SubmittedMedia, update: PilotMediaJobUpdate, gameId: string | undefined, path: string,
) {
  if (job.file) return;
  job.file = { path, gameId, bytes: update.bytes, updatedAt: update.updatedAt };
  for (const other of evidence.media.values()) {
    const file = other.file;
    if (other === job || !file || file.gameId !== gameId || file.path !== path || file.overwritten) continue;
    if (file.updatedAt && update.updatedAt && file.updatedAt > update.updatedAt) job.file.overwritten = true;
    else file.overwritten = true;
  }
}

export function declaredMediaKinds(evidence: PilotDeliveryEvidence): PilotDeliveryKind[] {
  return [...new Set([...evidence.media.values()].filter(job => job.role === 'deliverable').map(job => job.kind))];
}

/** Use the committed game listing, including its original digest, before the game records the new revision. */
export function confirmGameMedia(
  evidence: PilotDeliveryEvidence,
  gameId: string,
  project: ShelfDigestExclusions & { projectId: string; filesDigest?: string },
  revision: string,
  files: readonly ShelfFileEntry[],
) {
  const previews: SuperAgentArtifact[] = [];
  if (evidence.committed?.[project.projectId] !== revision) return previews;
  const paths = new Set<string>();
  for (const { file, slotCard } of evidence.media.values()) {
    if (!file || file.gameId !== gameId || file.overwritten) continue;
    const saved = files.find(item => item.path === file.path);
    if (!saved) continue;
    paths.add(file.path);
    file.committed = saved.size > 0 && (file.bytes === undefined || saved.size === file.bytes);
    if (file.committed && slotCard) previews.push(slotCard);
  }
  // Adding only a loose poster to a ready game must not also count as a newly authored game.
  if (paths.size && project.filesDigest && shelfFilesDigest(files.filter(file => !paths.has(file.path)), project) === project.filesDigest) {
    (evidence.mediaOnlyGames ??= new Set()).add(gameId);
  }
  return previews;
}

/** Match only this turn's writes to the exact cards retained after trimming and conflict resolution. */
export function savedPilotDeliveryKinds(evidence: PilotDeliveryEvidence, outputsProjectId: string | undefined, projectWork: boolean) {
  const kinds = new Set<PilotDeliveryKind>();
  for (const card of evidence.savedArtifacts ?? []) {
    const token = evidence.candidates.get(card.id);
    if (!token) continue;
    if (card.kind === 'game-project') {
      if (card.buildPhase === 'ready' && card.playableRevision === token && card.url) kinds.add('game');
    } else if (card.kind === 'design-project' && card.revision === token && card.url) {
      const type = designScenarioToV2WorkType(typeof card.scenario === 'string' ? card.scenario : undefined);
      kinds.add(type === 'ppt' || type === 'prototype' ? type : 'design');
    } else if (card.kind === 'motion-project' && card.projectId && card.revision === token) {
      kinds.add('motion');
    } else if (card.kind === 'motion-export' && card.jobId === token && card.downloadUrl) {
      kinds.add('motion');
    }
  }
  const confirmed = new Set<PilotDeliveryKind>();
  for (const { card, file, role, kind } of evidence.media.values()) {
    if (!card || !file || file.overwritten) continue;
    if (!(file.gameId ? file.committed : outputsProjectId && evidence.committed?.[outputsProjectId])) continue;
    if (!evidence.savedArtifacts?.some(item => item.id === card.id && item.kind === `asset-${kind}` && item.url === card.url)) continue;
    if (role === 'deliverable') {
      confirmed.add(kind);
      kinds.add(kind);
    } else if (role === undefined && !file.gameId && !evidence.projectAttempted && !projectWork) {
      kinds.add(kind);
    }
  }
  return { kinds: [...kinds], confirmedKinds: [...confirmed] };
}

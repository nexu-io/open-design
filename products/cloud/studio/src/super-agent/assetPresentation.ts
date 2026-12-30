import { motionExportOrderTimestampMs } from '../../../shared/export-spec';
import { isPromptExcerpt } from '../../../shared/asset-names';
import { resolveMotionExportDownloadUrl, resolveMotionExportPlayUrl } from './motionExportUrls';
import type { SuperAgentCreationModeId } from './ModeResourceShowcase';
import type { SuperAgentArtifact, SuperAgentChat, SuperAgentIntent, SuperAgentResourceAttachment } from '../../../shared/super-agent';

export function modeChatIntent(mode?: SuperAgentCreationModeId | null): SuperAgentIntent | undefined {
  if (mode === 'game') return 'game';
  if (mode === 'design') return 'design';
  if (mode === 'research') return 'research';
  if (mode === 'visualization') return 'visualization';
  if (mode === 'tv') return 'tv';
  if (mode === 'motion' || mode === 'media') return 'video';
  return undefined;
}

export const assetKindForModality = {
  image: 'asset-image', video: 'asset-video', audio: 'asset-audio', '3d': 'asset-3d',
} as const;

export function isMediaArtifact(kind: SuperAgentArtifact['kind']): kind is typeof assetKindForModality[keyof typeof assetKindForModality] {
  return kind === 'asset-image' || kind === 'asset-video' || kind === 'asset-audio' || kind === 'asset-3d';
}

export function mediaDownloadExtension(kind: SuperAgentArtifact['kind']): string {
  if (kind === 'motion-export' || kind === 'asset-video') return 'mp4';
  if (kind === 'asset-audio') return 'mp3';
  if (kind === 'asset-3d') return 'glb';
  return 'png';
}

export function presentedAssetIds(chat: SuperAgentChat) {
  const ids = new Set<string>();
  for (const message of chat.messages) {
    if (message.role !== 'assistant' || !message.id.startsWith('presentation:')) continue;
    for (const id of message.artifactIds ?? []) if (message.id === `presentation:${id}`) ids.add(id);
  }
  return ids;
}

export function mediaArtifactAttachment(artifact: SuperAgentArtifact): SuperAgentResourceAttachment | null {
  if (!artifact.assetId || !isMediaArtifact(artifact.kind)) return null;
  return {
    id: artifact.assetId,
    kind: 'asset',
    title: artifact.title,
    subtitle: artifact.subtitle,
    modality: ({ 'asset-image': 'image', 'asset-video': 'video', 'asset-audio': 'audio', 'asset-3d': '3d' } as const)[artifact.kind],
    versionId: artifact.versionId,
    previewUrl: artifact.url,
  };
}

const PROJECT_ARTIFACT_KINDS = new Set<SuperAgentArtifact['kind']>([
  'game-project',
  'design-project',
  'motion-project',
]);

const PROJECT_ARTIFACT_ID_RE = /^(?:game|design|motion):([^@]+?)(?:@(\d+))?$/;

function projectArtifactGroupKey(artifact: SuperAgentArtifact): string | null {
  if (!PROJECT_ARTIFACT_KINDS.has(artifact.kind)) return null;
  const direct = artifact.projectId?.trim();
  if (direct) return `${artifact.kind}:${direct}`;
  const match = PROJECT_ARTIFACT_ID_RE.exec(artifact.id);
  return match?.[1] ? `${artifact.kind}:${match[1]}` : null;
}

function projectArtifactReadinessRank(artifact: SuperAgentArtifact): number {
  if (artifact.buildPhase === 'ready') return 3;
  if (artifact.buildPhase === 'playable_preview') return 2;
  if (artifact.buildPhase === 'building') return 0;
  return 1;
}

function projectArtifactTimestamp(artifact: SuperAgentArtifact): number {
  return Math.max(
    typeof artifact.presentedAt === 'number' ? artifact.presentedAt : 0,
    artifact.updatedAt || 0,
    artifact.createdAt || 0,
  );
}

function projectArtifactRevisionNumber(artifact: SuperAgentArtifact): number | null {
  const raw = artifact.playableRevision?.trim() || PROJECT_ARTIFACT_ID_RE.exec(artifact.id)?.[2];
  if (!raw || !/^\d+$/.test(raw)) return null;
  const parsed = Number.parseInt(raw, 10);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function isPreferredProjectArtifact(
  candidate: SuperAgentArtifact,
  candidateIndex: number,
  current: SuperAgentArtifact,
  currentIndex: number,
): boolean {
  const candRank = projectArtifactReadinessRank(candidate);
  const currRank = projectArtifactReadinessRank(current);
  if (candRank !== currRank) return candRank > currRank;

  const candPresented = typeof candidate.presentedAt === 'number' ? 1 : 0;
  const currPresented = typeof current.presentedAt === 'number' ? 1 : 0;
  if (candPresented !== currPresented) return candPresented > currPresented;

  const candTs = projectArtifactTimestamp(candidate);
  const currTs = projectArtifactTimestamp(current);
  if (candTs !== currTs) return candTs > currTs;

  const candRev = projectArtifactRevisionNumber(candidate);
  const currRev = projectArtifactRevisionNumber(current);
  if (candRev !== null && currRev !== null && candRev !== currRev) return candRev > currRev;

  return candidateIndex > currentIndex;
}

function isArtifactAtLeastAsNew(
  newer: SuperAgentArtifact,
  newerIndex: number,
  older: SuperAgentArtifact,
  olderIndex: number,
): boolean {
  const newerTs = projectArtifactTimestamp(newer);
  const olderTs = projectArtifactTimestamp(older);
  if (newerTs !== olderTs) return newerTs > olderTs;
  const newerRev = projectArtifactRevisionNumber(newer);
  const olderRev = projectArtifactRevisionNumber(older);
  if (newerRev !== null && olderRev !== null && newerRev !== olderRev) return newerRev > olderRev;
  return newerIndex > olderIndex;
}

/**
 * Drops superseded `building` placeholder cards (e.g. `game:<id>@1` with `buildPhase: "building"`)
 * when a newer or equally recent card exists for the same project, while preserving distinct
 * completed cross-turn snapshots (`@1` ready in turn 1 and `@4` ready in turn 2) and any newer
 * active `building` card created in a follow-up turn.
 */
export function collapseSupersededProjectArtifacts(artifacts: readonly SuperAgentArtifact[]): {
  artifacts: SuperAgentArtifact[];
  replaced: Map<string, string>;
} {
  const byProject = new Map<string, Array<{ item: SuperAgentArtifact; index: number }>>();
  for (let index = 0; index < artifacts.length; index += 1) {
    const item = artifacts[index];
    if (item.kind !== 'game-project') continue;
    const key = projectArtifactGroupKey(item);
    if (!key) continue;
    const list = byProject.get(key);
    if (list) list.push({ item, index });
    else byProject.set(key, [{ item, index }]);
  }

  const replaced = new Map<string, string>();
  for (const group of byProject.values()) {
    if (group.length < 2) continue;
    for (const entry of group) {
      if (entry.item.buildPhase !== 'building' || typeof entry.item.presentedAt === 'number') continue;
      let superseding: { item: SuperAgentArtifact; index: number } | null = null;
      for (const other of group) {
        if (other.index === entry.index) continue;
        if (!isArtifactAtLeastAsNew(other.item, other.index, entry.item, entry.index)) continue;
        if (!isPreferredProjectArtifact(other.item, other.index, entry.item, entry.index)) continue;
        if (!superseding || isPreferredProjectArtifact(other.item, other.index, superseding.item, superseding.index)) {
          superseding = other;
        }
      }
      if (superseding) {
        replaced.set(entry.item.id, superseding.item.id);
      }
    }
  }

  return {
    artifacts: replaced.size ? artifacts.filter(item => !replaced.has(item.id)) : [...artifacts],
    replaced,
  };
}

function normalizedMediaStem(value?: string | null): string {
  if (!value) return '';
  const cleaned = value.split(/[?#]/)[0] ?? value;
  const base = cleaned.split('/').pop() ?? cleaned;
  return base.replace(/\.[a-z0-9]{2,5}$/i, '').trim().toLowerCase();
}

function mediaArtifactStems(item: SuperAgentArtifact): string[] {
  const stems: string[] = [];
  const push = (raw?: string | null) => {
    const stem = normalizedMediaStem(raw);
    if (stem && !stems.includes(stem)) stems.push(stem);
  };
  push(item.filePath);
  push(item.title);
  if (item.url && !item.url.startsWith('data:') && !item.url.startsWith('blob:')) {
    push(item.url);
  }
  return stems;
}

function looksLikeRawFilenameTitle(title?: string | null): boolean {
  const trimmed = title?.trim() ?? '';
  if (!trimmed) return true;
  return /^[a-z0-9][a-z0-9._-]*$/i.test(trimmed) && (trimmed.includes('-') || trimmed.includes('_') || trimmed === trimmed.toLowerCase());
}

/**
 * Collapses temporary workspace `pilot-asset:` media cards when an archived Assets Library
 * card (`asset:<assetId>:...`) exists for the same media asset (matched by `assetId` or any
 * shared normalized filename/title stem), returning both the merged artifact list and a
 * `replaced` ID map so open preview tabs redirect onto the single canonical library tab
 * instead of showing duplicate localized-title and filename tabs (OPEND-8473, OPEND-8466).
 */
export function collapseArchivedPilotMediaArtifacts(
  artifacts: readonly SuperAgentArtifact[],
): {
  artifacts: SuperAgentArtifact[];
  replaced: Map<string, string>;
} {
  const replaced = new Map<string, string>();
  if (artifacts.length < 2) return { artifacts: [...artifacts], replaced };

  const archivedByAssetId = new Map<string, SuperAgentArtifact>();
  const archivedByKindAndStem = new Map<string, SuperAgentArtifact>();
  const pilotMatchedArchived = new Map<string, SuperAgentArtifact>();
  const pilotByArchivedId = new Map<string, SuperAgentArtifact>();

  for (const item of artifacts) {
    if (!isMediaArtifact(item.kind)) continue;
    if (item.assetId && item.id.startsWith('asset:')) {
      archivedByAssetId.set(`${item.kind}:${item.assetId}`, item);
      for (const stem of mediaArtifactStems(item)) {
        archivedByKindAndStem.set(`${item.kind}:${stem}`, item);
      }
    }
  }
  if (archivedByAssetId.size === 0 && archivedByKindAndStem.size === 0) {
    return { artifacts: [...artifacts], replaced };
  }

  for (const item of artifacts) {
    if (!isMediaArtifact(item.kind) || !item.id.startsWith('pilot-asset:')) continue;
    let matched: SuperAgentArtifact | undefined;
    if (item.assetId) {
      matched = archivedByAssetId.get(`${item.kind}:${item.assetId}`);
    }
    if (!matched) {
      for (const stem of mediaArtifactStems(item)) {
        matched = archivedByKindAndStem.get(`${item.kind}:${stem}`);
        if (matched) break;
      }
    }
    if (matched) {
      replaced.set(item.id, matched.id);
      pilotMatchedArchived.set(item.id, matched);
      if (!pilotByArchivedId.has(matched.id)) {
        pilotByArchivedId.set(matched.id, item);
      }
    }
  }
  if (replaced.size === 0) return { artifacts: [...artifacts], replaced };

  const out: SuperAgentArtifact[] = [];
  for (const item of artifacts) {
    if (pilotMatchedArchived.has(item.id)) continue;
    const pairedPilot = pilotByArchivedId.get(item.id);
    if (pairedPilot) {
      const nextPreviewUrl = item.previewUrl || pairedPilot.previewUrl;
      const nextFilePath = item.filePath || pairedPilot.filePath;
      const preferPilotTitle = Boolean(
        pairedPilot.title?.trim()
        && looksLikeRawFilenameTitle(item.title)
        && !looksLikeRawFilenameTitle(pairedPilot.title),
      );
      if (
        nextPreviewUrl !== item.previewUrl
        || nextFilePath !== item.filePath
        || preferPilotTitle
      ) {
        out.push({
          ...item,
          ...(nextPreviewUrl ? { previewUrl: nextPreviewUrl } : {}),
          ...(nextFilePath ? { filePath: nextFilePath } : {}),
          ...(preferPilotTitle ? { title: pairedPilot.title } : {}),
        });
        continue;
      }
    }
    out.push(item);
  }
  return { artifacts: out, replaced };
}

export function dedupeArchivedPilotMediaArtifacts(
  artifacts: readonly SuperAgentArtifact[],
): SuperAgentArtifact[] {
  return collapseArchivedPilotMediaArtifacts(artifacts).artifacts;
}

/**
 * Collapses duplicate project-version artifacts (e.g. `game:<id>@1` and `game:<id>@4`) that land
 * within the same turn so each project renders at most one deliverable card per turn while
 * preserving per-turn snapshots across different turns. Also deduplicates temporary workspace
 * `pilot-asset:` media files superseded by an archived library `asset:` card in the same turn.
 */
export function dedupeTurnProjectArtifacts(artifacts: readonly SuperAgentArtifact[]): SuperAgentArtifact[] {
  if (artifacts.length < 2) return [...artifacts];
  const winnerByKey = new Map<string, { item: SuperAgentArtifact; index: number }>();
  for (let index = 0; index < artifacts.length; index += 1) {
    const item = artifacts[index];
    const key = projectArtifactGroupKey(item);
    if (!key) continue;
    const existing = winnerByKey.get(key);
    if (!existing || isPreferredProjectArtifact(item, index, existing.item, existing.index)) {
      winnerByKey.set(key, { item, index });
    }
  }

  const emittedKeys = new Set<string>();
  const result: SuperAgentArtifact[] = [];
  for (const item of artifacts) {
    const key = projectArtifactGroupKey(item);
    if (!key) {
      result.push(item);
      continue;
    }
    if (emittedKeys.has(key)) continue;
    emittedKeys.add(key);
    result.push(winnerByKey.get(key)!.item);
  }
  return dedupeArchivedPilotMediaArtifacts(result);
}

// Older Pilot jobs used the first 72 characters of the model prompt as a title.
// Only replace that exact synthetic value, never a user title or a library name.
export function labelPromptArtifacts(artifacts: SuperAgentArtifact[], t: (key: string) => string) {
  const counts = new Map<string, number>();
  return artifacts.map(item => {
    if (!item.id.startsWith('pilot-asset:') || !isPromptExcerpt(item.title, item.prompt)) return item;
    const label = item.kind === 'asset-image' ? 'Image' : item.kind === 'asset-video' ? 'Video'
      : item.kind !== 'asset-audio' ? undefined
      : item.capabilityId === 'music' ? 'Music' : item.capabilityId === 'sound-effects' ? 'SFX' : 'Audio';
    if (!label) return item;
    const number = (counts.get(label) ?? 0) + 1;
    counts.set(label, number);
    return { ...item, title: t(label) + ' ' + number };
  });
}

export function presentChatArtifacts(artifacts: SuperAgentArtifact[], messages: SuperAgentChat['messages'] = []) {
  artifacts = visibleMotionArtifacts(artifacts, messages);
  const { artifacts: withoutSupersededProjects, replaced } = collapseSupersededProjectArtifacts(artifacts);
  const { artifacts: dedupedMedia, replaced: replacedMedia } = collapseArchivedPilotMediaArtifacts(withoutSupersededProjects);
  for (const [oldId, nextId] of replacedMedia) {
    replaced.set(oldId, nextId);
  }
  return { artifacts: dedupedMedia, replaced };
}

export type MotionExportVersionMeta = { versionNumber: number; totalVersions: number; isLatest: boolean };

function motionExportsByProject(artifacts: readonly SuperAgentArtifact[]) {
  const groups = new Map<string, SuperAgentArtifact[]>();
  for (const card of artifacts) {
    if (card.kind !== 'motion-export' || !card.projectId) continue;
    const group = groups.get(card.projectId) ?? [];
    group.push(card);
    groups.set(card.projectId, group);
  }
  for (const group of groups.values()) {
    group.sort((a, b) => motionExportOrderTimestampMs(a) - motionExportOrderTimestampMs(b));
  }
  return groups;
}

export function computeMotionExportVersionMeta(artifacts: readonly SuperAgentArtifact[]) {
  const versions = new Map<string, MotionExportVersionMeta>();
  for (const group of motionExportsByProject(artifacts).values()) {
    group.forEach(({ id }, index) => versions.set(id, {
      versionNumber: index + 1, totalVersions: group.length, isLatest: index === group.length - 1,
    }));
  }
  return versions;
}

export function resolveMotionExportTurnOwnership(
  artifacts: readonly SuperAgentArtifact[],
  artifactsById: ReadonlyMap<string, SuperAgentArtifact>,
  rawTurns: ReadonlyArray<{
    user?: { id?: string };
    rest: ReadonlyArray<{ toolEvent?: { artifactId?: string }; artifactIds?: readonly string[] }>;
  }>,
): Map<string, number> {
  const exportTurns = new Map<string, number>();
  const turnByMessage = new Map(rawTurns.map((group, index) => [group.user?.id, index]));
  for (const artifact of artifacts) {
    if (artifact.kind !== 'motion-export' || !artifact.originTurnMessageId) continue;
    const origin = turnByMessage.get(artifact.originTurnMessageId);
    if (origin !== undefined) exportTurns.set(artifact.id, origin);
  }
  // Older cards may appear in several status reads. The first explicit reference wins over a later update.
  rawTurns.forEach((group, index) => {
    for (const message of group.rest) {
      for (const id of [message.toolEvent?.artifactId, ...(message.artifactIds ?? [])]) {
        if (id && artifactsById.get(id)?.kind === 'motion-export' && !exportTurns.has(id)) exportTurns.set(id, index);
      }
    }
  });
  return exportTurns;
}

const PRIMARY_DELIVERABLE_KINDS = new Set<SuperAgentArtifact['kind']>([
  'game-project',
  'design-project',
  'motion-project',
  'motion-export',
]);
const SUPPORTING_DELIVERABLE_KINDS = new Set<SuperAgentArtifact['kind']>([
  'asset-image',
  'asset-audio',
  'asset-video',
  'asset-3d',
]);

export function partitionTurnDeliverables(
  deliverableArtifacts: SuperAgentArtifact[],
  failedExportIds: ReadonlySet<string> | undefined,
  cloud: boolean,
) {
  const primaryArtifacts = deliverableArtifacts.filter(artifact => PRIMARY_DELIVERABLE_KINDS.has(artifact.kind));
  const hasPrimaryProject = primaryArtifacts.length > 0;
  const heroDeliverables = hasPrimaryProject
    ? [
        ...primaryArtifacts,
        ...deliverableArtifacts.filter(
          artifact => !PRIMARY_DELIVERABLE_KINDS.has(artifact.kind) && !SUPPORTING_DELIVERABLE_KINDS.has(artifact.kind),
        ),
      ]
    : deliverableArtifacts;
  const supportingAssets = hasPrimaryProject
    ? filterDuplicateTurnExportAssets(
        heroDeliverables,
        deliverableArtifacts.filter(artifact => SUPPORTING_DELIVERABLE_KINDS.has(artifact.kind)),
        failedExportIds,
        cloud,
      )
    : [];
  return { primaryArtifacts, hasPrimaryProject, heroDeliverables, supportingAssets };
}

export function filterDuplicateTurnExportAssets(
  turnDeliverables: readonly SuperAgentArtifact[],
  turnSupportingAssets: SuperAgentArtifact[],
  failedExportIds: ReadonlySet<string> = new Set(),
  cloud = false,
): SuperAgentArtifact[] {
  const exports = turnDeliverables.filter(card => card.kind === 'motion-export'
    && card.exportAvailable !== false && !failedExportIds.has(card.id)
    && (resolveMotionExportPlayUrl(card, cloud) || resolveMotionExportDownloadUrl(card, cloud)));
  if (!exports.length) return turnSupportingAssets;
  return turnSupportingAssets.filter(asset => !exports.some(card => matchesExportArchive(card, asset)));
}

export function matchesExportArchive(card: SuperAgentArtifact, asset: SuperAgentArtifact) {
  if (asset.kind !== 'asset-video' || card.kind !== 'motion-export') return false;
  const hasSource = Boolean(asset.sourceExportJobId?.trim() && card.jobId?.trim());
  const hasArchive = Boolean(card.archiveAssetId?.trim() && card.archiveVersionId?.trim()
    && asset.assetId?.trim() && asset.versionId?.trim());
  const sameSource = hasSource && asset.sourceExportJobId === card.jobId;
  const sameArchive = hasArchive && card.archiveAssetId === asset.assetId && card.archiveVersionId === asset.versionId;
  if (hasSource && hasArchive && sameSource !== sameArchive) return false;
  return sameSource || sameArchive;
}

// Each render is a separate result. Its archived library card is a second handle
// to that render, even if it arrives later or in a different message.
export function canvasExportMap(artifacts: SuperAgentArtifact[]) {
  const results = new Map<string, SuperAgentArtifact>();
  const versions = computeMotionExportVersionMeta(artifacts);
  const videos = artifacts.filter(a => a.kind === 'asset-video');
  for (const card of artifacts) {
    if (card.kind !== 'motion-export') continue;
    const archive = videos.find(video => matchesExportArchive(card, video));
    const pinned = card.archiveAssetId && card.archiveVersionId;
    const assetId = pinned ? card.archiveAssetId : archive?.assetId;
    const versionId = pinned ? card.archiveVersionId : archive?.versionId;
    if (card.exportAvailable === false && !versionId) continue;
    const version = versions.get(card.id);
    const result = {
      ...card,
      ...(assetId && versionId ? { assetId, versionId } : {}),
      ...(version && version.totalVersions > 1 ? { title: card.title + ' · V' + version.versionNumber } : {}),
    };
    results.set(card.id, result);
    if (archive) results.set(archive.id, result);
  }
  return results;
}

// Older conversations retain a project card even after a successful archive.
// Use the acknowledged project state, never its display name or a pending request.
function visibleMotionArtifacts(artifacts: SuperAgentArtifact[], messages: SuperAgentChat['messages']) {
  if (!artifacts.some(card => card.kind === 'motion-project')) return artifacts;
  const archived = new Set<string>();
  for (const { toolEvent: event } of messages) {
    if (event?.status !== 'completed' || event.tool !== 'opendesign_project_write' || !event.outputPreview) continue;
    let result;
    try {
      result = JSON.parse(event.outputPreview);
    } catch {
      // Truncated previews cannot prove an archive.
      continue;
    }
    if (result?.studio !== 'motion' || typeof result.projectId !== 'string') continue;
    if (result.trashed === true) archived.add(result.projectId);
    if (result.trashed === false) archived.delete(result.projectId);
  }
  return archived.size
    ? artifacts.filter(card => card.kind !== 'motion-project' || !card.projectId || !archived.has(card.projectId))
    : artifacts;
}

// The caller has already assigned each card to one user turn. A different
// project or turn must retain its own primary export.
export function groupTurnMotionExports(cards: SuperAgentArtifact[]) {
  const exports = motionExportsByProject(cards);
  const emitted = new Set<string>();
  const history = new Map<string, SuperAgentArtifact[]>();
  const visible: SuperAgentArtifact[] = [];
  const projects = new Map(cards.filter(c => c.kind === 'motion-project' && c.projectId).map(c => [c.projectId, c]));
  for (const card of cards) {
    const key = card.projectId;
    if (!key || !exports.has(key) || (card.kind !== 'motion-project' && card.kind !== 'motion-export')) {
      visible.push(card);
      continue;
    }
    if (emitted.has(key)) continue;
    emitted.add(key);
    const group = exports.get(key)!;
    const latest = group[group.length - 1];
    visible.push(latest);
    const project = projects.get(key);
    if (project) visible.push(project);
    if (group.length > 1) history.set(latest.id, group.slice(0, -1).reverse());
  }
  return { visible, history };
}

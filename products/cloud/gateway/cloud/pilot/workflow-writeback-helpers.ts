/**
 * Pure helper rules for Cloud Pilot workflow writeback (`gateway/cloud/pilot/workflow-writeback.ts`).
 *
 * Isolates reference-only asset tool filtering and e-commerce (`black-friday`) standalone AIGC
 * PDP/banner poster step routing so the main writeback orchestrator stays focused and maintainable.
 */
import type { PoolItem, PoolRef, ScenarioRun } from '../../../shared/scenario-runs.ts';
import type { ScenarioDefinition } from '../../../shared/scenarios.ts';
import type { SuperAgentMessage } from '../../../shared/super-agent.ts';

const PDP_BANNER_LABEL_RE = /(?:^|[-_\s/])(pdp|detail|banner|spec|callout|feature|infographic|landing|storefront|wide)(?:[-_\s/.]|$)/i;
const IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|gif|avif)$/i;
const VIDEO_EXT_RE = /\.(?:mp4|mov|m4v|webm|mkv)$/i;
const AUDIO_EXT_RE = /\.(?:mp3|wav|m4a|aac|ogg|opus|flac)$/i;

export function inferModalityFromPath(filePath: string | undefined): 'image' | 'video' | 'audio' | undefined {
  if (!filePath) return undefined;
  if (IMAGE_EXT_RE.test(filePath)) return 'image';
  if (VIDEO_EXT_RE.test(filePath)) return 'video';
  if (AUDIO_EXT_RE.test(filePath)) return 'audio';
  return undefined;
}

export function labelFromPath(filePath: string): string {
  const base = filePath.split('/').pop()?.trim() || filePath;
  return base.slice(0, 120);
}

export function turnMessagesSinceUser(
  messages: readonly SuperAgentMessage[],
  turnUserMessageId?: string,
  turnStartedAt?: number,
): SuperAgentMessage[] {
  if (turnUserMessageId) {
    const idx = messages.findIndex(item => item.role === 'user' && item.id === turnUserMessageId);
    if (idx >= 0) return messages.slice(idx + 1);
  }
  if (typeof turnStartedAt === 'number' && turnStartedAt > 0) {
    return messages.filter(item => item.createdAt >= turnStartedAt);
  }
  return [];
}

export type WorkflowWritebackPoolEntry = {
  ref: Extract<PoolRef, { type: 'asset' }>;
  label?: string;
  stepId: string | null;
  source: PoolItem['source'];
};

/**
 * Returns true for read-only asset inspections and public-URL reference imports so raw scraped
 * product reference photos are not falsely recorded as generated campaign deliverables.
 */
export function isReferenceOnlyAssetToolEvent(toolEvent: NonNullable<SuperAgentMessage['toolEvent']>): boolean {
  const rawName = (
    typeof toolEvent.tool === 'string' && toolEvent.tool.trim()
      ? toolEvent.tool
      : typeof (toolEvent as { name?: unknown }).name === 'string'
        ? String((toolEvent as { name?: unknown }).name)
        : ''
  ).trim().toLowerCase();
  if (!rawName) return false;
  if (rawName === 'opendesign_asset_read' || rawName.endsWith('__opendesign_asset_read')) {
    return true;
  }
  if (rawName === 'opendesign_asset_write' || rawName.endsWith('__opendesign_asset_write')) {
    const rawInput = toolEvent.inputPreview;
    if (typeof rawInput !== 'string' || !rawInput.trim()) return false;
    try {
      const parsed = JSON.parse(rawInput) as Record<string, unknown>;
      const params = parsed.params && typeof parsed.params === 'object' ? (parsed.params as Record<string, unknown>) : undefined;
      if (
        parsed.action === 'import'
        && (
          typeof params?.url === 'string'
          || typeof params?.sourceUrl === 'string'
          || typeof parsed.url === 'string'
          || typeof parsed.sourceUrl === 'string'
        )
      ) {
        return true;
      }
    } catch {
      if (/"action"\s*:\s*"import"/i.test(rawInput) && /"(?:sourceUrl|url)"\s*:\s*"https?:\/\//i.test(rawInput)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * On e-commerce AIGC kits (`black-friday`), when `detail-page` is active without an HTML Design
 * project, routes a generated PDP/banner/feature poster image to `detail-page`:
 * - When `product-images` is also active, always keeps at least one generated image on `product-images`
 *   (whether already in the run pool from an earlier pass/turn or in the current batch).
 * - When `product-images` is skipped, routes unassigned generated images directly to `detail-page`.
 */
export function assignBlackFridayDetailPosterStep(
  scenario: ScenarioDefinition,
  currentRun: ScenarioRun,
  poolEntries: readonly WorkflowWritebackPoolEntry[],
  hasTurnDesignProject: boolean,
  imageEntries?: ReadonlySet<WorkflowWritebackPoolEntry>,
): void {
  if (
    scenario.id !== 'black-friday'
    || hasTurnDesignProject
    || !currentRun.steps['detail-page']
    || currentRun.steps['detail-page'].status === 'skipped'
    || Boolean(currentRun.steps['detail-page'].links.designProjectId)
  ) {
    return;
  }

  const productImagesSkipped = currentRun.steps['product-images']?.status === 'skipped';
  if (productImagesSkipped) {
    for (const entry of poolEntries) {
      if (entry.stepId === null && (imageEntries ? imageEntries.has(entry) : inferModalityFromPath(entry.label) === 'image')) {
        entry.stepId = 'detail-page';
      }
    }
    return;
  }

  const productImageEntries = poolEntries.filter(entry => entry.stepId === 'product-images');
  const hasExistingProductImage = currentRun.pool.some(
    item => item.stepId === 'product-images' && item.kind === 'image' && item.source !== 'upload',
  );
  if (productImageEntries.length < 2 && !(hasExistingProductImage && productImageEntries.length >= 1)) {
    return;
  }
  const hasExistingDetailPoster = currentRun.pool.some(
    item => item.stepId === 'detail-page' && item.source !== 'upload',
  );
  const matchedBanner = productImageEntries.find(entry => entry.label && PDP_BANNER_LABEL_RE.test(entry.label));
  if (hasExistingDetailPoster) {
    // On follow-up regeneration turns, still route explicitly PDP/banner-named posters to `detail-page`
    // while leaving ordinary product visuals on `product-images`.
    if (matchedBanner) {
      matchedBanner.stepId = 'detail-page';
    }
    return;
  }
  const targetForDetailPoster = matchedBanner ?? productImageEntries[productImageEntries.length - 1];
  if (targetForDetailPoster) {
    targetForDetailPoster.stepId = 'detail-page';
  }
}

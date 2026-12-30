/**
 * Compact L4 dynamic workflow context and tolerant summary parser for Cloud Pilot OpenAds / Scenario runs.
 *
 * Keeps L1/L2 system instructions at 0 added bytes and preserves 100% static MCP tool schemas for
 * Prompt Cache stability, while passing verified run facts, selected deliverables, mounted product
 * asset paths, and flexible product-URL reading guidance per turn within a strict 4,096-byte UTF-8 cap.
 */
import { isUuid } from '../../../shared/project-validation.ts';
import { SCENARIO_LIMITS, type PoolItem, type PoolRef, type ScenarioRun, type SocialPost } from '../../../shared/scenario-runs.ts';
import {
  socialPlatforms,
  type ScenarioDefinition,
  type SocialPlatformId,
} from '../../../shared/scenarios.ts';
import type { SuperAgentContextTag, SuperAgentResourceAttachment } from '../../../shared/super-agent.ts';
import type { WorkflowChannelPack } from '../../../shared/workflow-channel.ts';
import { buildCompactEcommerceRule, buildEcommerceKitGuidance } from './workflow-ecommerce.ts';
import { extractLastWorkflowSummaryBody, WORKFLOW_SUMMARY_FENCE } from '../../../shared/workflow-summary.ts';

export const WORKFLOW_CONTEXT_TAG = 'opendesign_workflow_context';
export { WORKFLOW_SUMMARY_FENCE };
export const WORKFLOW_CONTEXT_MAX_BYTES = 4096;
export const WORKFLOW_POOL_MOUNT_LIMIT = 6;

const PRODUCT_REF_TAGS = new Set(['product', 'product-photo', 'reference', 'brand-ref', 'hero-product']);
const EXPLICIT_PRODUCT_PHOTO_TAGS = new Set(['product', 'product-photo', 'hero-product']);

const COMPACT_PRODUCT_URL_REDLINE =
  'Anti-bot & honesty redline: If product photos/screenshots are attached/mounted, use them first and skip blocked URLs; otherwise, if a product URL is blocked or lacks verifiable product facts, stop immediately (overriding delivery/clarification defaults) without substitute generic art or fabricated facts, and in 1–2 plain jargon-free sentences ask for a product screenshot/photo or key info.';

type AssetPoolItem = PoolItem & { ref: Extract<PoolRef, { type: 'asset' }> };

function workflowPoolAssetPriority(item: AssetPoolItem): number {
  const hasProductTag = Array.isArray(item.tags)
    && item.tags.some(tag => typeof tag === 'string' && PRODUCT_REF_TAGS.has(tag.trim().toLowerCase()));
  const isImage = item.kind === 'image';
  if (isImage && (item.source === 'upload' || hasProductTag)) return 0;
  if (item.source === 'upload' || item.source === 'workspace') return isImage ? 1 : 2;
  if (item.pinned && isImage) return 3;
  if (item.pinned) return 4;
  return isImage ? 5 : 6;
}

/**
 * Ranks asset pool entries so user-uploaded and product-tagged reference photos always take
 * priority over older generated deliverables, breaking ties by pinned state and recency.
 */
export function prioritizeWorkflowPoolAssets(pool: readonly PoolItem[], limit: number): AssetPoolItem[] {
  if (limit <= 0) return [];
  const indexed: Array<{ item: AssetPoolItem; index: number; priority: number; addedAt: number }> = [];
  for (let index = 0; index < pool.length; index += 1) {
    const item = pool[index];
    if (item.ref.type !== 'asset') continue;
    const assetItem = item as AssetPoolItem;
    indexed.push({
      item: assetItem,
      index,
      priority: workflowPoolAssetPriority(assetItem),
      addedAt: typeof assetItem.addedAt === 'number' && Number.isFinite(assetItem.addedAt) ? assetItem.addedAt : 0,
    });
  }
  indexed.sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    if (a.item.pinned !== b.item.pinned) return a.item.pinned ? -1 : 1;
    if (a.addedAt !== b.addedAt) return b.addedAt - a.addedAt;
    return b.index - a.index;
  });
  return indexed.slice(0, limit).map(entry => entry.item);
}

export type BoundWorkflowAttachment = {
  scenarioId: string;
  runId: string;
};

/**
 * Extracts a single unambiguous saved workflow run binding from user message attachments.
 * A template-only workflow attachment without a UUID `runId` or multiple conflicting workflows returns null.
 */
export function extractBoundWorkflowAttachment(
  messages: readonly { role: string; id?: string; attachments?: readonly SuperAgentResourceAttachment[] }[],
  preferredUserMessageId?: string,
): BoundWorkflowAttachment | null {
  const inspect = (attachments: readonly SuperAgentResourceAttachment[] | undefined): BoundWorkflowAttachment | null | undefined => {
    const workflows = attachments?.filter(item => item.kind === 'workflow');
    if (!workflows?.length) return undefined;
    if (workflows.length !== 1) return null;
    const only = workflows[0];
    if (!only.id || !only.runId || !isUuid(only.runId)) return null;
    return { scenarioId: only.id, runId: only.runId };
  };

  if (preferredUserMessageId) {
    const target = messages.find(item => item.role === 'user' && item.id === preferredUserMessageId);
    const hit = inspect(target?.attachments);
    if (hit !== undefined) return hit;
  }

  for (let idx = messages.length - 1; idx >= 0; idx -= 1) {
    const msg = messages[idx];
    if (msg.role !== 'user') continue;
    const hit = inspect(msg.attachments);
    if (hit !== undefined) return hit;
  }
  return null;
}

function clipText(text: string, maxChars: number): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxChars) return normalized;
  return `${normalized.slice(0, Math.max(0, maxChars - 1)).trimEnd()}...`;
}

function isPublicHttpUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (!host || !host.includes('.') || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) {
      return false;
    }
    if (/^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|0\.)/.test(host)) return false;
    return true;
  } catch {
    // fail-open: invalid URL syntax fails validation and is rejected as non-public.
    return false;
  }
}

function wrapContext(payload: Record<string, unknown>, pretty: boolean): string {
  const body = pretty ? JSON.stringify(payload, null, 2) : JSON.stringify(payload);
  return `<${WORKFLOW_CONTEXT_TAG}>\n${body}\n</${WORKFLOW_CONTEXT_TAG}>`;
}

function fitsBudget(text: string): boolean {
  return Buffer.byteLength(text, 'utf8') <= WORKFLOW_CONTEXT_MAX_BYTES;
}

function shrinkBrief(
  brief: Record<string, string | string[]>,
  urlMax: number,
  textMax: number,
  listItems: number,
  listItemMax: number,
): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const [key, value] of Object.entries(brief)) {
    if (Array.isArray(value)) {
      const clipped = value.slice(0, listItems).map(item => clipText(item, listItemMax)).filter(Boolean);
      if (clipped.length) out[key] = clipped;
    } else if (value.trim()) {
      out[key] = clipText(value, key === 'pageUrl' ? urlMax : textMax);
    }
  }
  return out;
}

const PRIORITY_BRIEF_KEYS = new Set(['pageUrl', 'productName', 'brandName', 'idea', 'salePrice', 'originalPrice', 'visualStyle', 'aspect']);

export type PilotWorkflowContextInput = {
  scenario: ScenarioDefinition;
  run: ScenarioRun;
  designStudioEnabled: boolean;
  locale?: string;
  /** Validated channel pack scope passed via the workflow attachment (e.g. 'quick-hero' single-poster mode). */
  workflowChannel?: WorkflowChannelPack;
  /** Maps `${assetId}:${versionId}` to the mounted read-only path inside the Pilot sandbox. */
  poolAssetPaths?: ReadonlyMap<string, string>;
  /** Optional explicit composer tags (e.g. Marketing Studio channel pack and style presets). */
  contextTags?: readonly SuperAgentContextTag[];
};

function isQuickHeroWorkflow(
  scenario: ScenarioDefinition,
  workflowChannel?: WorkflowChannelPack,
): boolean {
  return scenario.id === 'black-friday' && workflowChannel === 'quick-hero';
}

function extractWorkflowOptionHints(tags: readonly SuperAgentContextTag[] | undefined): string[] {
  if (!tags?.length) return [];
  const seen = new Set<string>();
  const hints: string[] = [];
  for (const tag of tags) {
    if (tag.kind !== 'mode' && tag.kind !== 'param') continue;
    const label = typeof tag.label === 'string' ? clipText(tag.label, 120) : '';
    if (!label || seen.has(label.toLowerCase())) continue;
    seen.add(label.toLowerCase());
    hints.push(label);
    if (hints.length >= 4) break;
  }
  return hints;
}

type WorkflowDeliverableDescriptor = { id: string; title: string; type: string; format?: string };

function mapScenarioDeliverables(
  scenario: ScenarioDefinition,
  designStudioEnabled: boolean,
  run?: ScenarioRun,
  workflowChannel?: WorkflowChannelPack,
): {
  selectedDeliverables: WorkflowDeliverableDescriptor[];
  skippedSteps: string[];
  unavailableSteps: string[];
} {
  const isEcommerceMediaKit = scenario.id === 'black-friday';
  const singlePoster = isQuickHeroWorkflow(scenario, workflowChannel);
  const deliverableSteps = scenario.steps.filter(step => step.type !== 'brief');
  const skippedSteps: string[] = [];
  const unavailableSteps: string[] = [];
  const selectedDeliverables: WorkflowDeliverableDescriptor[] = [];

  for (const step of deliverableSteps) {
    const state = run?.steps[step.id];
    if (state?.status === 'skipped' || (singlePoster && step.id !== 'product-images')) {
      skippedSteps.push(step.id);
      continue;
    }
    if (isEcommerceMediaKit) {
      if (step.id === 'product-images') {
        selectedDeliverables.push(
          singlePoster
            ? {
                id: step.id,
                title: 'Single hero visual poster (1 image)',
                type: 'image',
                format: 'aigc-hero-poster',
              }
            : {
                id: step.id,
                title: 'E-commerce campaign posters & product visuals',
                type: 'image',
                format: 'aigc-image-set',
              },
        );
        continue;
      }
      if (step.id === 'detail-page') {
        selectedDeliverables.push({
          id: step.id,
          title: 'Storefront hero banner & selling-point poster',
          type: 'image',
          format: 'aigc-poster-banner',
        });
        continue;
      }
      if (step.id === 'sales-film') {
        selectedDeliverables.push({
          id: step.id,
          title: 'AIGC promotional short video',
          type: 'video',
          format: 'aigc-video',
        });
        continue;
      }
      if (step.type === 'social-pack') {
        selectedDeliverables.push({
          id: step.id,
          title: step.title,
          type: step.type,
          format: 'social-copy',
        });
        continue;
      }
    }
    if (step.type === 'web-page' && !designStudioEnabled) {
      unavailableSteps.push(step.id);
      continue;
    }
    selectedDeliverables.push({ id: step.id, title: step.title, type: step.type });
  }
  return { selectedDeliverables, skippedSteps, unavailableSteps };
}

/**
 * Builds a compact L4 `<opendesign_workflow_context>` block for an unbound (template-only) workflow
 * attachment when no saved ScenarioRun `runId` exists (e.g. cloud guest or fail-open quick launch).
 */
export function buildPilotWorkflowTemplateContext(input: {
  scenario: ScenarioDefinition;
  designStudioEnabled: boolean;
  workflowChannel?: WorkflowChannelPack;
  contextTags?: readonly SuperAgentContextTag[];
}): string {
  const { scenario, designStudioEnabled, workflowChannel, contextTags } = input;
  const isEcommerceMediaKit = scenario.id === 'black-friday';
  const singlePoster = isQuickHeroWorkflow(scenario, workflowChannel);
  const { selectedDeliverables, skippedSteps, unavailableSteps } = mapScenarioDeliverables(
    scenario,
    designStudioEnabled,
    undefined,
    workflowChannel,
  );
  const selectedOptions = extractWorkflowOptionHints(contextTags);
  const hasActiveProductImages = isEcommerceMediaKit && selectedDeliverables.some(item => item.id === 'product-images');
  const hasActiveDetailPoster = isEcommerceMediaKit && selectedDeliverables.some(item => item.id === 'detail-page');
  const hasActiveVideoStep = selectedDeliverables.some(item => item.type === 'video');
  const hasActiveSocialStep = selectedDeliverables.some(item => item.type === 'social-pack');

  const guidance: string[] = [
    "Match the user's language across all replies, ad copy, poster text, scripts, and captions.",
    'Fact & URL redline: If user-uploaded product photos or page screenshots are attached, ground deliverables directly in them and skip inaccessible URLs; otherwise if a product URL hits a login wall, CAPTCHA, rate limit, anti-bot block, empty shell, or yields no verifiable product photo or facts, stop immediately (overriding delivery and clarification defaults) without generating substitute/generic campaign artwork or fabricating prices, specs, sales, or reviews, and reply in 1–2 plain jargon-free sentences asking the user to paste or upload a product photo or page screenshot (or key product info).',
    ...(isEcommerceMediaKit
      ? [
          'Product refs: Save useful product photos from any product URL under hidden /workspace/projects/_outputs/.refs/ (excluded from deliverables) and pass their exact paths as reference_images.',
          buildEcommerceKitGuidance({
            hasActiveProductImages,
            hasActiveDetailPoster,
            hasActiveVideoStep,
            hasActiveSocialStep,
            singlePoster,
            boundRun: false,
          }),
        ]
      : []),
    ...(skippedSteps.length > 0
      ? ['Deliverable scope: Produce only the steps listed in deliverables and skip everything in skipped.']
      : []),
    ...(unavailableSteps.length > 0
      ? ['Deliverable scope: Note honestly that steps in unavailableDeliverables are unavailable in this environment.']
      : []),
  ];

  const payload: Record<string, unknown> = {
    workflow: scenario.id,
    title: scenario.title,
    designStudioAvailable: designStudioEnabled,
    ...(workflowChannel ? { channelPack: workflowChannel } : {}),
    ...(selectedOptions.length ? { selectedOptions } : {}),
    deliverables: selectedDeliverables,
    ...(skippedSteps.length ? { skipped: skippedSteps } : {}),
    ...(unavailableSteps.length ? { unavailableDeliverables: unavailableSteps } : {}),
    guidance,
  };
  let wrapped = wrapContext(payload, true);
  if (fitsBudget(wrapped)) return wrapped;
  wrapped = wrapContext(payload, false);
  if (fitsBudget(wrapped)) return wrapped;

  const compactEcommerceRule = isEcommerceMediaKit
    ? buildCompactEcommerceRule({
        hasActiveProductImages,
        hasActiveDetailPoster,
        hasActiveVideoStep,
        hasActiveSocialStep,
        singlePoster,
      })
    : null;
  const compactPayload: Record<string, unknown> = {
    workflow: scenario.id,
    title: scenario.title,
    designStudioAvailable: designStudioEnabled,
    ...(workflowChannel ? { channelPack: workflowChannel } : {}),
    deliverables: selectedDeliverables,
    ...(skippedSteps.length ? { skipped: skippedSteps } : {}),
    guidance: [
      "Match the user's language across all replies, ad copy, poster text, scripts, and captions.",
      COMPACT_PRODUCT_URL_REDLINE,
      ...(compactEcommerceRule ? [compactEcommerceRule] : []),
    ],
  };
  return wrapContext(compactPayload, false);
}

/**
 * Builds a strictly bounded (<= WORKFLOW_CONTEXT_MAX_BYTES UTF-8) L4 `<opendesign_workflow_context>` block
 * for a bound cloud workflow run, carrying the user's locale directive, verified brief/deliverables,
 * mounted pool photo paths, and flexible product-URL inspection guidance.
 */
export function buildPilotWorkflowContext(input: PilotWorkflowContextInput): string {
  const { scenario, run, designStudioEnabled, workflowChannel, poolAssetPaths, contextTags } = input;
  const effectiveLocale = (input.locale || run.locale || 'en').trim();
  const isEcommerceMediaKit = scenario.id === 'black-friday';
  const singlePoster = isQuickHeroWorkflow(scenario, workflowChannel);

  const brief: Record<string, string | string[]> = {};
  for (const [key, value] of Object.entries(run.brief ?? {})) {
    if (Array.isArray(value)) {
      const cleaned = value.map(item => clipText(String(item), 160)).filter(Boolean).slice(0, 8);
      if (cleaned.length) brief[key] = cleaned;
    } else if (typeof value === 'string' && value.trim()) {
      brief[key] = clipText(value, key === 'pageUrl' ? 400 : 320);
    }
  }

  const { selectedDeliverables, skippedSteps, unavailableSteps } = mapScenarioDeliverables(
    scenario,
    designStudioEnabled,
    run,
    workflowChannel,
  );

  let selectedOptions = extractWorkflowOptionHints(contextTags);

  type ExistingAssetEntry = { label?: string; kind: string; assetId: string; versionId: string; path?: string };
  const prioritizedPool = prioritizeWorkflowPoolAssets(run.pool, 10);
  let existingAssets: ExistingAssetEntry[] = prioritizedPool
    .map(item => {
      const ref = item.ref;
      const sandboxPath = poolAssetPaths?.get(`${ref.assetId}:${ref.versionId}`);
      return {
        label: clipText(item.label, 80),
        kind: item.kind,
        assetId: ref.assetId,
        versionId: ref.versionId,
        ...(sandboxPath ? { path: sandboxPath } : {}),
      };
    });

  const hasUrl = typeof brief.pageUrl === 'string' && brief.pageUrl.trim().length > 0;
  const mountedProductPhotoKeys = new Set(
    prioritizedPool
      .filter(item => {
        if (item.kind !== 'image' || item.source !== 'upload') return false;
        const hasProductTag = Array.isArray(item.tags)
          && item.tags.some(tag => typeof tag === 'string' && EXPLICIT_PRODUCT_PHOTO_TAGS.has(tag.trim().toLowerCase()));
        if (!hasProductTag) return false;
        const sandboxPath = poolAssetPaths?.get(`${item.ref.assetId}:${item.ref.versionId}`);
        return typeof sandboxPath === 'string' && sandboxPath.trim().length > 0;
      })
      .map(item => `${item.ref.assetId}:${item.ref.versionId}`),
  );
  const hasVisibleMountedProductPhoto = (assets: readonly ExistingAssetEntry[]) =>
    assets.some(entry => typeof entry.path === 'string' && entry.path.trim().length > 0 && mountedProductPhotoKeys.has(`${entry.assetId}:${entry.versionId}`));
  const hasActiveProductImages = isEcommerceMediaKit && selectedDeliverables.some(item => item.id === 'product-images');
  const hasActiveDetailPoster = isEcommerceMediaKit && selectedDeliverables.some(item => item.id === 'detail-page');
  const hasActiveVideoStep = selectedDeliverables.some(item => item.type === 'video');
  const hasActiveSocialStep = selectedDeliverables.some(item => item.type === 'social-pack');
  const missingCoreBrief = !brief.productName || !brief.brandName || !brief.productDescription;
  const needsSummarySync = hasActiveSocialStep || missingCoreBrief;

  const localeRule = `Author all user-facing replies, ad copy, poster text, scripts, and captions in ${effectiveLocale}, matching the user's language.`;
  const redlineRule = hasUrl
    ? COMPACT_PRODUCT_URL_REDLINE
    : 'Fact redline: Ground all deliverables strictly in supplied product facts and reference images; never fabricate prices, promotions, sales figures, specs, or buyer reviews.';

  const ecommerceDeliverableRules: string[] = isEcommerceMediaKit
    ? [
        buildEcommerceKitGuidance({
          hasActiveProductImages,
          hasActiveDetailPoster,
          hasActiveVideoStep,
          hasActiveSocialStep,
          singlePoster,
          aspect: typeof brief.aspect === 'string' ? brief.aspect : undefined,
          boundRun: true,
        }),
      ]
    : [];

  const summaryRule = `Silent board sync (auto-hidden from chat): Append one fenced \`\`\`${WORKFLOW_SUMMARY_FENCE} JSON block at the very end with no heading or intro line: {"brief":{"productName":...,"brandName":...,"productDescription":...,"idea":...,"salePrice":...,"originalPrice":...}${hasActiveSocialStep ? ',"socialPosts":[{"platform":"x"|"instagram"|"tiktok"|"douyin"|"xiaohongshu"|"linkedin","title":...,"text":...,"hashtags":[...]}]' : ''}}.`;

  const scopeRule = unavailableSteps.length > 0
    ? 'Deliverable scope: Produce only the steps listed in deliverables and skip everything in skipped. Note honestly that steps in unavailableDeliverables are unavailable in this environment.'
    : 'Deliverable scope: Produce only the steps listed in deliverables and skip everything in skipped.';

  const buildFullGuidance = (assets: readonly ExistingAssetEntry[]) => {
    const mounted = hasVisibleMountedProductPhoto(assets);
    const fullUrlRefRule = isEcommerceMediaKit
      ? mounted
        ? 'Product refs: User-uploaded product photos are already mounted in existingAssets; use them as the primary visual reference_images and skip fetching inaccessible URLs.'
        : 'Product refs: Save useful product photos from brief.pageUrl under hidden /workspace/projects/_outputs/.refs/ (excluded from deliverables) and pass their exact paths as reference_images so generated posters and videos match the real product; skip any host-blocked image honestly.'
      : mounted
        ? 'Product photo reference: User-uploaded product photos are already mounted in existingAssets; use them as the primary visual reference and skip inaccessible URLs.'
        : 'Product photo reference: Import useful product photos into the workspace asset library via public-URL asset import so downstream stills and video preserve the real product appearance; skip any host-blocked image and note it honestly.';
    return [
      localeRule,
      ...(hasUrl
        ? [
            mounted
              ? 'Product URL guidance: Uploaded product photos are already mounted in existingAssets; ground visuals directly in them, use brief.pageUrl only optionally for verifiable facts (flexible guidance, not a rigid checklist), and skip brief.pageUrl without blocking generation if it is inaccessible.'
              : 'Product URL guidance: Use your available web/browser capabilities to inspect brief.pageUrl before generating deliverables, exercising judgment on which product facts matter most for the requested campaign (flexible guidance, not a rigid checklist). Helpful facts for promo videos and e-commerce visual kits typically include 3-5 multi-angle/detail/usage product photos, product title/brand/key specs, overview and core selling points, target audience and usage scenarios, actual listed price/offers if present, and sales volume or 2-3 real buyer review highlights. Ignore unrelated recommended items.',
            fullUrlRefRule,
            redlineRule,
          ]
        : [redlineRule]),
      ...ecommerceDeliverableRules,
      scopeRule,
      ...(needsSummarySync ? [summaryRule] : []),
    ];
  };

  const payload: Record<string, unknown> = {
    workflow: scenario.id,
    title: scenario.title,
    runId: run.id,
    locale: effectiveLocale,
    designStudioAvailable: designStudioEnabled,
    ...(workflowChannel ? { channelPack: workflowChannel } : {}),
    ...(selectedOptions.length ? { selectedOptions } : {}),
    brief,
    deliverables: selectedDeliverables,
    ...(skippedSteps.length ? { skipped: skippedSteps } : {}),
    ...(unavailableSteps.length ? { unavailableDeliverables: unavailableSteps } : {}),
    ...(existingAssets.length ? { existingAssets } : {}),
    guidance: buildFullGuidance(existingAssets),
  };

  let wrapped = wrapContext(payload, true);
  if (fitsBudget(wrapped)) return wrapped;

  // Stage 1: switch to compact JSON without whitespace.
  wrapped = wrapContext(payload, false);
  if (fitsBudget(wrapped)) return wrapped;

  // Stage 2: shrink brief values and cap assets to 5.
  let compactBrief = shrinkBrief(brief, 300, 120, 4, 80);
  payload.brief = compactBrief;
  if (existingAssets.length > 5) {
    existingAssets = existingAssets.slice(0, 5);
    payload.existingAssets = existingAssets;
    payload.guidance = buildFullGuidance(existingAssets);
  }
  wrapped = wrapContext(payload, false);
  if (fitsBudget(wrapped)) return wrapped;

  // Stage 3: tighten brief values further, strip asset labels, keep at most 3 assets (never clip sandbox paths), tighten guidance.
  compactBrief = shrinkBrief(compactBrief, 240, 64, 3, 40);
  payload.brief = compactBrief;
  if (existingAssets.length) {
    existingAssets = existingAssets.slice(0, 3).map(({ kind, assetId, versionId, path }) => ({
      kind,
      assetId,
      versionId,
      ...(path ? { path } : {}),
    }));
    payload.existingAssets = existingAssets;
  }
  const compactEcommerceRule = isEcommerceMediaKit
    ? buildCompactEcommerceRule({
        hasActiveProductImages,
        hasActiveDetailPoster,
        hasActiveVideoStep,
        hasActiveSocialStep,
        singlePoster,
        aspect: typeof brief.aspect === 'string' ? brief.aspect : undefined,
      })
    : null;
  const compactSummaryRule = needsSummarySync
    ? `Silent \`\`\`${WORKFLOW_SUMMARY_FENCE} JSON at end (no intro, auto-hidden) with brief${hasActiveSocialStep ? ' and socialPosts' : ''}.`
    : null;
  const buildCompactGuidance = (assets: readonly ExistingAssetEntry[]) => [
    localeRule,
    ...(hasUrl
      ? [
          hasVisibleMountedProductPhoto(assets)
            ? 'Mounted product photos in existingAssets are the primary visual reference; use brief.pageUrl only optionally for verifiable facts and skip it without blocking generation if inaccessible.'
            : isEcommerceMediaKit
              ? 'Inspect brief.pageUrl with web/browser tools as needed (photos, title/specs, selling points, audience/scenarios, listed price/offers, sales/reviews); save ref photos under /workspace/projects/_outputs/.refs/ for reference_images.'
              : 'Inspect brief.pageUrl with your web/browser tools as needed (photos, title/specs, selling points, audience/scenarios, listed price/offers, sales/reviews); import useful photos via public-URL import.',
        ]
      : []),
    redlineRule,
    ...(compactEcommerceRule ? [compactEcommerceRule] : []),
    ...(compactSummaryRule ? [compactSummaryRule] : []),
  ];
  payload.guidance = buildCompactGuidance(existingAssets);
  wrapped = wrapContext(payload, false);
  if (fitsBudget(wrapped)) return wrapped;

  // Stage 4: iteratively drop non-priority brief keys, selectedOptions, then remaining brief keys / assets.
  if (selectedOptions.length) {
    selectedOptions = [];
    delete payload.selectedOptions;
    wrapped = wrapContext(payload, false);
    if (fitsBudget(wrapped)) return wrapped;
  }
  const dropOrder = [
    ...Object.keys(compactBrief).filter(key => !PRIORITY_BRIEF_KEYS.has(key)),
    ...Object.keys(compactBrief).filter(key => PRIORITY_BRIEF_KEYS.has(key) && key !== 'pageUrl' && key !== 'productName'),
  ];
  for (const key of dropOrder) {
    delete compactBrief[key];
    wrapped = wrapContext(payload, false);
    if (fitsBudget(wrapped)) return wrapped;
  }
  while (existingAssets.length > 0 && !fitsBudget(wrapped)) {
    existingAssets.pop();
    if (existingAssets.length === 0) delete payload.existingAssets;
    payload.guidance = buildCompactGuidance(existingAssets);
    wrapped = wrapContext(payload, false);
  }
  if (fitsBudget(wrapped)) return wrapped;

  // Stage 5: drop remaining brief keys except pageUrl/productName clipped tightly, then reduce to core metadata.
  const minimalBrief: Record<string, string> = {};
  if (typeof compactBrief.pageUrl === 'string') minimalBrief.pageUrl = clipText(compactBrief.pageUrl, 200);
  if (typeof compactBrief.productName === 'string') minimalBrief.productName = clipText(compactBrief.productName, 80);
  const minimalPayload: Record<string, unknown> = {
    workflow: scenario.id,
    runId: run.id,
    locale: effectiveLocale,
    designStudioAvailable: designStudioEnabled,
    ...(workflowChannel ? { channelPack: workflowChannel } : {}),
    ...(Object.keys(minimalBrief).length ? { brief: minimalBrief } : {}),
    deliverables: selectedDeliverables.map(({ id, type, format }) => ({ id, type, ...(format ? { format } : {}) })),
    guidance: [localeRule, ...(compactEcommerceRule ? [compactEcommerceRule] : []), redlineRule],
  };
  wrapped = wrapContext(minimalPayload, false);
  if (fitsBudget(wrapped)) return wrapped;

  delete minimalPayload.brief;
  const finalRedline = hasUrl ? COMPACT_PRODUCT_URL_REDLINE : redlineRule;
  minimalPayload.guidance = compactEcommerceRule
    ? [localeRule, compactEcommerceRule, finalRedline]
    : [localeRule, finalRedline];
  return wrapContext(minimalPayload, false);
}

export type ParsedWorkflowSummary = {
  brief?: Record<string, string | string[]>;
  socialPosts?: SocialPost[];
};

const VALID_PLATFORM_IDS = new Set<SocialPlatformId>(socialPlatforms.map(item => item.id));
const PLATFORM_ASPECT_BY_ID = new Map<SocialPlatformId, string>(socialPlatforms.map(item => [item.id, item.aspect]));

function normalizeSocialPlatform(raw: unknown): SocialPlatformId {
  if (typeof raw !== 'string') return 'instagram';
  const lowered = raw.trim().toLowerCase().replace(/[\s_]+/g, '');
  if (VALID_PLATFORM_IDS.has(lowered as SocialPlatformId)) return lowered as SocialPlatformId;
  if (lowered === 'twitter' || lowered === 'x/twitter' || lowered === 'weibo') return 'x';
  if (lowered === 'ig' || lowered === 'reels' || lowered === 'instagramreels' || lowered === 'facebook' || lowered === 'fb' || lowered === 'meta') return 'instagram';
  if (lowered === 'red' || lowered === 'rednote' || lowered === 'xhs' || lowered === 'wechat' || lowered === 'weixin') return 'xiaohongshu';
  if (lowered === 'kuaishou' || lowered === 'bilibili') return 'douyin';
  if (lowered === 'shorts' || lowered === 'youtube' || lowered === 'youtubeshorts') return 'tiktok';
  return 'instagram';
}

/**
 * Extracts and validates the optional fenced `opendesign-workflow-summary` JSON block from an assistant reply.
 * Tolerates minor formatting issues and drops unknown or unsafe fields without throwing.
 */
export function parseWorkflowSummaryBlock(
  assistantText: string,
  scenario: ScenarioDefinition,
): ParsedWorkflowSummary | null {
  const lastBody = extractLastWorkflowSummaryBody(assistantText);
  if (!lastBody) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(lastBody);
  } catch {
    try {
      // Tolerate trailing commas before closing brackets/braces.
      parsed = JSON.parse(lastBody.replace(/,\s*([}\]])/g, '$1'));
    } catch {
      // fail-open: optional summary block is unparseable; other deterministic asset/project writebacks still run.
      return null;
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const obj = parsed as Record<string, unknown>;

  const fieldsById = new Map(scenario.briefFields.map(field => [field.id, field]));
  const nestedBrief = obj.brief && typeof obj.brief === 'object' && !Array.isArray(obj.brief)
    ? (obj.brief as Record<string, unknown>)
    : undefined;
  // Tolerate both nested `{ brief: { productName, ... } }` and flat top-level `{ productName, ... }`.
  const mergedBriefCandidates: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (key === 'brief' || key === 'socialPosts' || key === 'posts') continue;
    if (fieldsById.has(key)) mergedBriefCandidates[key] = value;
  }
  if (nestedBrief) {
    Object.assign(mergedBriefCandidates, nestedBrief);
  }
  const rawBrief = Object.keys(mergedBriefCandidates).length > 0 ? mergedBriefCandidates : undefined;
  let brief: Record<string, string | string[]> | undefined;

  if (rawBrief) {
    const cleaned: Record<string, string | string[]> = {};
    for (const [key, value] of Object.entries(rawBrief)) {
      const field = fieldsById.get(key);
      if (!field) continue;
      if (field.kind === 'list' || field.kind === 'multi') {
        const list = Array.isArray(value)
          ? value
          : typeof value === 'string'
            ? value.split(/\r?\n|[,;]/g)
            : [];
        const items = list
          .map(item => (typeof item === 'string' ? item.trim() : ''))
          .filter(Boolean)
          .slice(0, 20)
          .map(item => item.slice(0, SCENARIO_LIMITS.briefValue));
        if (items.length) cleaned[key] = items;
      } else {
        const str = typeof value === 'string'
          ? value.trim()
          : typeof value === 'number' && Number.isFinite(value)
            ? String(value)
            : '';
        if (!str) continue;
        if (field.kind === 'url' && !isPublicHttpUrl(str)) continue;
        cleaned[key] = str.slice(0, Math.min(field.maxLength ?? SCENARIO_LIMITS.briefValue, SCENARIO_LIMITS.briefValue));
      }
    }
    if (Object.keys(cleaned).length > 0) brief = cleaned;
  }

  const rawPosts = Array.isArray(obj.socialPosts)
    ? obj.socialPosts
    : Array.isArray(obj.posts)
      ? obj.posts
      : undefined;
  let socialPosts: SocialPost[] | undefined;

  if (rawPosts) {
    const cleanedPosts: SocialPost[] = [];
    for (const entry of rawPosts.slice(0, 12)) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const post = entry as Record<string, unknown>;
      const text = typeof post.text === 'string'
        ? post.text.trim()
        : typeof post.body === 'string'
          ? post.body.trim()
          : '';
      if (!text) continue;
      const platform = normalizeSocialPlatform(post.platform);
      const title = typeof post.title === 'string' && post.title.trim() ? post.title.trim().slice(0, 160) : undefined;
      const hashtags = Array.isArray(post.hashtags)
        ? post.hashtags
            .map(tag => (typeof tag === 'string' ? tag.trim().replace(/^#+/, '') : ''))
            .filter(Boolean)
            .slice(0, 15)
        : [];
      const link = typeof post.link === 'string' && isPublicHttpUrl(post.link.trim()) ? post.link.trim() : undefined;
      const aspect = typeof post.aspect === 'string' && /^\d+:\d+$/.test(post.aspect.trim())
        ? post.aspect.trim()
        : (PLATFORM_ASPECT_BY_ID.get(platform) ?? '4:5');
      cleanedPosts.push({
        id: `post-${cleanedPosts.length + 1}`,
        platform,
        ...(title ? { title } : {}),
        text: text.slice(0, 4000),
        hashtags,
        mediaPoolItemIds: [],
        ...(link ? { link } : {}),
        aspect,
      });
    }
    if (cleanedPosts.length > 0) socialPosts = cleanedPosts;
  }

  if (!brief && !socialPosts) return null;
  return { ...(brief ? { brief } : {}), ...(socialPosts ? { socialPosts } : {}) };
}

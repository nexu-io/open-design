import crypto from 'node:crypto';
import { desc, inArray } from 'drizzle-orm';
import type { CloudTrackingHandle } from '../cloud-tracking.ts';
import type { Database } from '../db/client.ts';
import {
  trackingTurnRuns,
  trackingWorks,
  workFeedback,
  workUsableMilestones,
} from '../db/schema/tracking-v2.ts';
import {
  V2_WORK_SUB_CATEGORIES,
  type V2CorrectionKind,
  type V2IntentStage,
  type V2LabelFailureType,
  type V2SampleReason,
  type V2WorkSubCategory,
} from '../../tracking/v2/enums.ts';
import type { TurnColdArchiveRecord } from './turn-cold-archive.ts';

const VALID_WORK_SUB_CATEGORIES: ReadonlySet<string> = new Set(V2_WORK_SUB_CATEGORIES);

function normalizeWorkSubCategory(value: unknown): V2WorkSubCategory | undefined {
  return typeof value === 'string' && VALID_WORK_SUB_CATEGORIES.has(value)
    ? (value as V2WorkSubCategory)
    : undefined;
}

const QUERY_CHUNK_SIZE = 500;
const DEFAULT_ABANDONED_AFTER_MS = 24 * 60 * 60_000;

function chunkValues<T>(items: readonly T[], size = QUERY_CHUNK_SIZE): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

function toTimestampMs(value: Date | string | null | undefined): number {
  if (!value) return Number.NaN;
  return value instanceof Date ? value.getTime() : Date.parse(value);
}

export interface EnrichTurnArchiveRecordsInput {
  readonly db: Database;
  readonly records: readonly TurnColdArchiveRecord[];
  /** Evaluation timestamp for the >24h session abandonment check. Defaults to `new Date()`. */
  readonly now?: Date;
  /** Inactivity window after a creation chat's last turn before flagging abandoned. Defaults to 24h. */
  readonly abandonedAfterMs?: number;
}

/**
 * Enriches cold-archive turn records with stratified-sampling signals before offline labeling:
 * 1. `has_negative_feedback`: latest non-cleared `work_feedback` row per `turn_id` has `rating === 'negative'`.
 * 2. `is_abandoned_session`: creation chat (`work_id IS NOT NULL`), not already usable before the chat,
 *    last turn across `tracking_turn_runs` is > 24h before evaluation time, and no `work_usable_milestones`
 *    row exists for the chat's work(s).
 */
export async function enrichTurnArchiveRecordsForLabeling(
  input: EnrichTurnArchiveRecordsInput,
): Promise<TurnColdArchiveRecord[]> {
  if (input.records.length === 0) return [];

  const nowMs = (input.now ?? new Date()).getTime();
  const abandonedAfterMs = input.abandonedAfterMs ?? DEFAULT_ABANDONED_AFTER_MS;

  const turnIds = [...new Set(input.records.map((r) => r.turn_id).filter(Boolean))];
  const chatIds = [...new Set(input.records.map((r) => r.chat_id).filter(Boolean))];

  // 1. Latest turn/work feedback state per turn_id (ignore export-scene score rows and rating-less non-clear rows)
  const latestFeedbackByTurn = new Map<
    string,
    { action: string; rating: string | null; updatedMs: number; createdMs: number }
  >();
  for (const chunk of chunkValues(turnIds)) {
    const rows = await input.db
      .select({
        turnId: workFeedback.turnId,
        feedbackScene: workFeedback.feedbackScene,
        action: workFeedback.action,
        rating: workFeedback.rating,
        updatedAt: workFeedback.updatedAt,
        createdAt: workFeedback.createdAt,
      })
      .from(workFeedback)
      .where(inArray(workFeedback.turnId, chunk))
      .orderBy(desc(workFeedback.updatedAt), desc(workFeedback.createdAt));

    for (const row of rows) {
      if (!row.turnId) continue;
      if (row.feedbackScene === 'export') continue;
      if (row.action !== 'clear' && !row.rating) continue;
      const updatedMs = toTimestampMs(row.updatedAt);
      const createdMs = toTimestampMs(row.createdAt);
      const prev = latestFeedbackByTurn.get(row.turnId);
      const isNewer =
        !prev ||
        (Number.isFinite(updatedMs) &&
          (!Number.isFinite(prev.updatedMs) ||
            updatedMs > prev.updatedMs ||
            (updatedMs === prev.updatedMs &&
              Number.isFinite(createdMs) &&
              (!Number.isFinite(prev.createdMs) || createdMs > prev.createdMs))));
      if (isNewer) {
        latestFeedbackByTurn.set(row.turnId, {
          action: row.action,
          rating: row.rating ?? null,
          updatedMs,
          createdMs,
        });
      }
    }
  }

  const negativeFeedbackTurnIds = new Set<string>();
  for (const [turnId, state] of latestFeedbackByTurn.entries()) {
    if (state.action !== 'clear' && state.rating === 'negative') {
      negativeFeedbackTurnIds.add(turnId);
    }
  }

  // 2. Session-level creation/abandonment aggregation across all turns in tracking_turn_runs
  interface ChatSummary {
    workIds: Set<string>;
    wasUsableBefore: boolean;
    wasUsableAfter: boolean;
    lastTurnMs: number;
  }
  const chatSummaries = new Map<string, ChatSummary>();

  for (const chunk of chunkValues(chatIds)) {
    const runRows = await input.db
      .select({
        chatId: trackingTurnRuns.chatId,
        workId: trackingTurnRuns.workId,
        isWorkUsableBeforeTurn: trackingTurnRuns.isWorkUsableBeforeTurn,
        status: trackingTurnRuns.status,
        startedAt: trackingTurnRuns.startedAt,
        heartbeatAt: trackingTurnRuns.heartbeatAt,
        settledAt: trackingTurnRuns.settledAt,
      })
      .from(trackingTurnRuns)
      .where(inArray(trackingTurnRuns.chatId, chunk));

    for (const row of runRows) {
      let summary = chatSummaries.get(row.chatId);
      if (!summary) {
        summary = {
          workIds: new Set<string>(),
          wasUsableBefore: false,
          wasUsableAfter: false,
          lastTurnMs: Number.NEGATIVE_INFINITY,
        };
        chatSummaries.set(row.chatId, summary);
      }
      if (row.workId) summary.workIds.add(row.workId);
      if (row.isWorkUsableBeforeTurn) summary.wasUsableBefore = true;

      const candidateTimestamps = [
        toTimestampMs(row.startedAt),
        toTimestampMs(row.heartbeatAt),
        row.status !== 'lost' ? toTimestampMs(row.settledAt) : Number.NaN,
      ];
      for (const ts of candidateTimestamps) {
        if (Number.isFinite(ts) && ts > summary.lastTurnMs) {
          summary.lastTurnMs = ts;
        }
      }
    }
  }

  // Merge archive record metadata for chats that exist in tracking_turn_runs (handles Turn 1 where
  // work_id was created mid-turn before settlement backfill).
  for (const record of input.records) {
    const summary = chatSummaries.get(record.chat_id);
    if (!summary) continue;
    if (record.work_id) summary.workIds.add(record.work_id);
    if (record.is_work_usable_before_turn) summary.wasUsableBefore = true;
    if (record.is_usable_after_turn) summary.wasUsableAfter = true;
    const occurredMs = toTimestampMs(record.occurred_at);
    if (Number.isFinite(occurredMs) && occurredMs > summary.lastTurnMs) {
      summary.lastTurnMs = occurredMs;
    }
  }

  const candidateAbandonedChats = new Map<string, Set<string>>();
  const candidateWorkIds = new Set<string>();
  for (const [chatId, summary] of chatSummaries.entries()) {
    if (summary.workIds.size === 0) continue;
    if (summary.wasUsableBefore || summary.wasUsableAfter) continue;
    if (!Number.isFinite(summary.lastTurnMs) || nowMs - summary.lastTurnMs <= abandonedAfterMs) {
      continue;
    }
    candidateAbandonedChats.set(chatId, summary.workIds);
    for (const workId of summary.workIds) {
      candidateWorkIds.add(workId);
    }
  }

  // 3. Exclude any creation chat whose work has reached a usable milestone
  const usableWorkIds = new Set<string>();
  for (const chunk of chunkValues([...candidateWorkIds])) {
    const milestoneRows = await input.db
      .select({
        workId: workUsableMilestones.workId,
      })
      .from(workUsableMilestones)
      .where(inArray(workUsableMilestones.workId, chunk));

    for (const row of milestoneRows) {
      if (row.workId) usableWorkIds.add(row.workId);
    }
  }

  const abandonedChatIds = new Set<string>();
  for (const [chatId, workIds] of candidateAbandonedChats.entries()) {
    let hasUsableWork = false;
    for (const workId of workIds) {
      if (usableWorkIds.has(workId)) {
        hasUsableWork = true;
        break;
      }
    }
    if (!hasUsableWork) {
      abandonedChatIds.add(chatId);
    }
  }

  // 4. Attach authoritative work_sub_category from tracking_works so offline turn_labeled
  // stays consistent with the works dimension table instead of relying purely on prompt regexes.
  const allWorkIds = [...new Set(input.records.map((r) => r.work_id).filter((id): id is string => Boolean(id)))];
  const workSubCategoryByWorkId = new Map<string, V2WorkSubCategory>();
  for (const chunk of chunkValues(allWorkIds)) {
    const workRows = await input.db
      .select({
        workId: trackingWorks.workId,
        workSubCategory: trackingWorks.workSubCategory,
      })
      .from(trackingWorks)
      .where(inArray(trackingWorks.workId, chunk));

    for (const row of workRows) {
      const subCategory = normalizeWorkSubCategory(row.workSubCategory);
      if (row.workId && subCategory) {
        workSubCategoryByWorkId.set(row.workId, subCategory);
      }
    }
  }

  return input.records.map((record) => {
    // Preserve an explicit turn-level work_sub_category persisted at turn finish (e.g. an Image Artwork turn
    // in a chat that also holds an earlier deck project); otherwise backfill from tracking_works.
    const workSubCategory =
      normalizeWorkSubCategory(record.work_sub_category) ??
      (record.work_id ? workSubCategoryByWorkId.get(record.work_id) : undefined);
    return {
      ...record,
      ...(workSubCategory ? { work_sub_category: workSubCategory } : {}),
      has_negative_feedback:
        negativeFeedbackTurnIds.has(record.turn_id) || Boolean(record.has_negative_feedback),
      is_abandoned_session:
        abandonedChatIds.has(record.chat_id) || Boolean(record.is_abandoned_session),
    };
  });
}

export interface TurnLabelClassification {
  intent_stage: V2IntentStage;
  work_sub_category?: V2WorkSubCategory;
  is_correction: boolean;
  correction_kind?: V2CorrectionKind;
  failure_type: V2LabelFailureType;
  has_unmet_template_need: boolean;
  label_confidence?: number;
}

export interface TurnClassifier {
  readonly modelId: string;
  classify(record: TurnColdArchiveRecord): Promise<TurnLabelClassification>;
}

export interface TurnSelectionDecision {
  selected: boolean;
  sampleReason?: V2SampleReason;
  sampleWeight?: number;
}

function deterministicUnitHash(seed: string): number {
  const buf = crypto.createHash('sha256').update(seed).digest();
  const int32 = buf.readUInt32BE(0);
  return int32 / 0x100000000;
}

/**
 * Stratified sampling policy (Section 7 / v2 spec):
 * - Errors/lost turns -> 100% forced (`error_forced`, weight 1)
 * - Negative feedback turns -> 100% forced (`feedback_forced`, weight 1)
 * - Abandoned creation sessions -> 100% forced (`abandoned_forced`, weight 1)
 * - Healthy success turns -> deterministic random sample at `successSampleRate` (weight = 1 / rate)
 */
export function selectTurnForLabeling(
  record: TurnColdArchiveRecord,
  options?: { successSampleRate?: number; seedSalt?: string },
): TurnSelectionDecision {
  if (record.outcome === 'failure' || record.outcome === 'lost') {
    return { selected: true, sampleReason: 'error_forced', sampleWeight: 1 };
  }
  if (record.has_negative_feedback) {
    return { selected: true, sampleReason: 'feedback_forced', sampleWeight: 1 };
  }
  if (record.is_abandoned_session) {
    return { selected: true, sampleReason: 'abandoned_forced', sampleWeight: 1 };
  }

  const rawRate = options?.successSampleRate;
  const rate =
    typeof rawRate === 'number' && Number.isFinite(rawRate)
      ? Math.max(0.01, Math.min(1, rawRate))
      : 0.1;
  const roll = deterministicUnitHash(`${options?.seedSalt ?? 'v2'}:${record.turn_id}`);
  if (roll < rate) {
    return {
      selected: true,
      sampleReason: 'random_sample',
      sampleWeight: Math.max(1, Number((1 / rate).toFixed(4))),
    };
  }
  return { selected: false };
}

/**
 * Deterministic rule-based baseline classifier for offline turn labeling (also acts as
 * fallback when an LLM classifier is not configured in local/test runs).
 */
export const heuristicTurnClassifier: TurnClassifier = {
  modelId: 'heuristic-v2-baseline',
  async classify(record: TurnColdArchiveRecord): Promise<TurnLabelClassification> {
    const text = record.redacted_user_intent.toLowerCase();
    const isCorrection =
      record.turn_index > 1 &&
      /(?:fix|bug|broken|error|wrong|doesn't work|not working|修复|报错|不对|改一下|没法玩|打不开|重做)/i.test(text);

    let intentStage: V2IntentStage = 'new_build';
    if (record.turn_index > 1 && (record.is_work_usable_before_turn || record.work_id)) {
      intentStage = /(?:how|what|why|explain|怎么|为什么|介绍|咨询)/i.test(text) && !record.is_work_modified
        ? 'consult'
        : 'revise';
    } else if (/(?:how|what|why|explain|怎么|为什么|介绍)/i.test(text) && !record.is_work_modified) {
      intentStage = 'consult';
    }

    let correctionKind: V2CorrectionKind | undefined;
    if (isCorrection) {
      if (/(?:bug|broken|error|crash|报错|打不开|没法玩|not working)/i.test(text)) {
        correctionKind = 'not_working';
      } else if (/(?:color|style|font|layout|ui|visual|画面|样式|颜色|丑|布局)/i.test(text)) {
        correctionKind = 'visual_issue';
      } else if (/(?:wrong|not what|不是我要|方向不对)/i.test(text)) {
        correctionKind = 'wrong_direction';
      } else {
        correctionKind = 'other';
      }
    }

    let failureType: V2LabelFailureType = 'none';
    if (record.outcome === 'failure' || record.outcome === 'lost') {
      failureType = record.failure_stage === 'tool' ? 'tool_error' : 'incomplete';
    } else if (record.has_negative_feedback) {
      failureType = correctionKind === 'wrong_direction' ? 'misunderstanding' : 'quality';
    } else if (record.is_abandoned_session && !record.is_usable_after_turn) {
      failureType = 'incomplete';
    }

    let workSubCategory: V2WorkSubCategory | undefined = normalizeWorkSubCategory(record.work_sub_category);
    if (!workSubCategory) {
      if (record.work_type === 'game') {
        if (/(?:puzzle|match|2048|sudoku|益智|消除|解谜)/i.test(text)) workSubCategory = 'puzzle';
        else if (/(?:shoot|bullet|space|射击|飞机)/i.test(text)) workSubCategory = 'shooter';
        else if (/(?:platform|jump|mario|跑酷|跳跃)/i.test(text)) workSubCategory = 'platformer';
        else if (/(?:card|chess|poker|卡牌|棋)/i.test(text)) workSubCategory = 'card_board';
        else if (/(?:tower|strategy|rts|塔防|策略)/i.test(text)) workSubCategory = 'strategy';
        else if (/(?:rpg|dungeon|冒险|角色扮演)/i.test(text)) workSubCategory = 'rpg';
        else workSubCategory = 'arcade';
      } else if (record.work_type === 'motion') {
        if (/(?:promo|launch|product|宣传|发布)/i.test(text)) workSubCategory = 'product_promo';
        else if (/(?:chart|data|数据)/i.test(text)) workSubCategory = 'data_story';
        else if (/(?:short|tiktok|reels|短视频)/i.test(text)) workSubCategory = 'social_short';
        else workSubCategory = 'explainer';
      } else if (record.work_type === 'ppt') {
        workSubCategory = 'deck';
      } else if (record.work_type === 'website') {
        workSubCategory = /(?:clone|rebuild|复刻|克隆|还原.*网)/i.test(text) ? 'web_clone' : 'landing_page';
      } else if (record.work_type === 'prototype') {
        if (/(?:mobile[\s-]*app|ios|android|phone|手机端|移动应用|小程序界面)/i.test(text)) workSubCategory = 'mobile_app';
        else if (/(?:webgl|shader|3d|three\.?js|粒子)/i.test(text)) workSubCategory = 'webgl';
        else if (/(?:live[\s-]*artifact|data\.json|实时数据|动态数据看板)/i.test(text)) workSubCategory = 'live_artifact';
        else workSubCategory = 'prototype';
      } else if (record.work_type === 'design') {
        if (/(?:resume|report|document|cv|paper|简历|报告|文档|排印)/i.test(text)) workSubCategory = 'document';
        else if (/(?:poster|banner|cover|海报|横幅|封面)/i.test(text)) workSubCategory = 'poster_banner';
        else workSubCategory = 'image_design';
      } else if (record.studio === 'design' && record.work_type === 'none') {
        workSubCategory = 'image_design';
      }
    }

    const hasUnmetTemplateNeed = /(?:template|模板|没有.*模板|缺少.*模板)/i.test(text);

    return {
      intent_stage: intentStage,
      ...(workSubCategory ? { work_sub_category: workSubCategory } : {}),
      is_correction: isCorrection,
      ...(correctionKind ? { correction_kind: correctionKind } : {}),
      failure_type: failureType,
      has_unmet_template_need: hasUnmetTemplateNeed,
      label_confidence: 0.75,
    };
  },
};

export interface RunOfflineTurnLabelingInput {
  records: readonly TurnColdArchiveRecord[];
  cloudTracking: CloudTrackingHandle;
  labelVersion: string;
  classifier?: TurnClassifier;
  successSampleRate?: number;
}

export interface RunOfflineTurnLabelingResult {
  scanned: number;
  selected: number;
  emitted: number;
}

/**
 * Runs the P1 offline daily turn-labeling batch over cold-archive records,
 * emitting `turn_labeled` with `emitter = 'offline'`, original turn `occurred_at`,
 * and deterministic `event_id = hash(turn_id, label_version)`.
 */
export async function runOfflineTurnLabelingBatch(
  input: RunOfflineTurnLabelingInput,
): Promise<RunOfflineTurnLabelingResult> {
  const classifier = input.classifier ?? heuristicTurnClassifier;
  let selected = 0;
  let emitted = 0;

  for (const record of input.records) {
    const decision = selectTurnForLabeling(record, {
      successSampleRate: input.successSampleRate,
    });
    if (!decision.selected || !decision.sampleReason || !decision.sampleWeight) {
      continue;
    }
    selected += 1;

    const result = await classifier.classify(record);
    const ok = input.cloudTracking.trackTurnLabeled(
      {
        accountId: null,
        workspaceId: null,
        workspaceType: record.workspace_type,
        anonymousKey: record.anon_session_key || record.turn_id,
        studio: record.studio,
        workType: record.work_type,
        surface: 'cloud_web',
      },
      {
        turn_id: record.turn_id,
        chat_id: record.chat_id,
        ...(record.work_id ? { work_id: record.work_id } : {}),
        intent_stage: result.intent_stage,
        ...(result.work_sub_category ? { work_sub_category: result.work_sub_category } : {}),
        is_correction: result.is_correction,
        ...(result.is_correction && result.correction_kind
          ? { correction_kind: result.correction_kind }
          : {}),
        failure_type: result.failure_type,
        has_unmet_template_need: result.has_unmet_template_need,
        label_version: input.labelVersion,
        label_model_id: classifier.modelId,
        ...(result.label_confidence !== undefined
          ? { label_confidence: result.label_confidence }
          : {}),
        sample_reason: decision.sampleReason,
        sample_weight: decision.sampleWeight,
      },
      { occurredAt: record.occurred_at },
    );
    if (ok) emitted += 1;
  }

  return {
    scanned: input.records.length,
    selected,
    emitted,
  };
}

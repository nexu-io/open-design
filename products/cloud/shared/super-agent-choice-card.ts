import { parseTvInteractiveSelection } from './tv-interactive-handoff.ts';
import type { TurnContextClarification } from './agent-turn-context.ts';

export type SuperAgentInteractionTrack = 'direct' | 'creative-align';

export function isSuperAgentInteractionTrack(value: unknown): value is SuperAgentInteractionTrack {
  return value === 'direct' || value === 'creative-align';
}

export type SuperAgentChoiceOption = {
  id: string;
  label: string;
  description?: string;
};

export type SuperAgentChoiceGroup = {
  id: string;
  label: string;
  selectionMode: 'single' | 'multi';
  options: SuperAgentChoiceOption[];
  /** Valid option IDs pre-selected by default (always non-empty). */
  defaultOptionIds: string[];
};

export type SuperAgentConceptArtOption = {
  enabled: boolean;
  /** Strictly opt-in: always defaults to unchecked. */
  defaultChecked: false;
  label: string;
  description?: string;
};

export type SuperAgentChoiceCardSubmission = {
  selections: Record<string, string[]>;
  generateConceptArt: boolean;
  usedDefaults: boolean;
  submittedAt: number;
};

export type SuperAgentChoiceCard = {
  id: string;
  title: string;
  subtitle?: string;
  /** Up to 3 single/multi-select option groups, each with pre-selected defaults. */
  groups: SuperAgentChoiceGroup[];
  /** Strictly opt-in concept art toggle; omitted when paidGenerationPolicy === 'forbid' or media is unavailable. */
  conceptArtOption?: SuperAgentConceptArtOption;
  defaultActionLabel: string;
  confirmActionLabel?: string;
  /** Persisted once Turn 2 is submitted from this card so it renders resolved and cannot double-submit. */
  submitted?: SuperAgentChoiceCardSubmission;
};

export type SuperAgentChoiceCardResponse = {
  cardId: string;
  selections: Record<string, string[]>;
  generateConceptArt?: boolean;
  usedDefaults?: boolean;
};

export const MAX_CHOICE_CARD_GROUPS = 3;
export const MAX_CHOICE_CARD_OPTIONS_PER_GROUP = 6;
export const DEFAULT_CHOICE_CARD_ACTION_LABEL = 'Start with defaults';
export const DEFAULT_CONCEPT_ART_LABEL = 'Generate 1 concept art anchor first';

const REFERENCE_URL_RE = /\bhttps?:\/\/[^\s<>()]+/i;

export function hasReferenceUrl(text: string): boolean {
  return typeof text === 'string' && REFERENCE_URL_RE.test(text);
}

export function canAlignTvPrompt(prompt: string, hiddenInstructions?: string): boolean {
  return !!prompt.trim() && !hasReferenceUrl(prompt) && !!parseTvInteractiveSelection(hiddenInstructions);
}

const CREATIVE_ALIGN_MODES = new Set(['game', 'design', 'website', 'deck', 'document', 'motion']);
const CREATIVE_ALIGN_INTENTS = new Set(['game', 'design', 'website', 'slides', 'video']);

export type ResolveTurnTrackInput = {
  requestedTrack?: SuperAgentInteractionTrack;
  requestedSupportsChoiceCard?: boolean;
  chatInteractionTrack?: SuperAgentInteractionTrack;
  failFastOnApproval?: boolean;
  isFollowUpTurn: boolean;
  hasExternalHandoff: boolean;
  isTemplateOrRemix: boolean;
  hasAttachments: boolean;
  hasExistingArtifacts: boolean;
  isCoding: boolean;
  resolvedIntent?: string;
  mode?: string;
  promptText: string;
  hiddenInstructions?: string;
  hasOriginalRemakeIntent?: boolean;
};

export type ResolvedTurnTrack = {
  interactionTrack: SuperAgentInteractionTrack;
  supportsChoiceCard: boolean;
  lockReason?: string;
};

/**
 * Authoritatively resolves the session/turn interaction track.
 * Locks to `direct` + `supportsChoiceCard: false` for eval/failFast runs, non-interactive
 * clients, follow-up turns, external MCP handoffs, templates/remixes, attachments/URLs,
 * and coding/ineligible modes so zero blocking questions can occur there.
 * Classic-game direct execution is decided by the Agent per L1 rather than static title regexes.
 */
export function resolveSuperAgentTurnTrack(input: ResolveTurnTrackInput): ResolvedTurnTrack {
  if (input.failFastOnApproval === true) {
    return { interactionTrack: 'direct', supportsChoiceCard: false, lockReason: 'fail_fast_on_approval' };
  }
  if (input.requestedTrack === 'direct') {
    return { interactionTrack: 'direct', supportsChoiceCard: false, lockReason: 'explicit_direct' };
  }
  if (input.requestedTrack !== 'creative-align' && input.chatInteractionTrack === 'direct') {
    return { interactionTrack: 'direct', supportsChoiceCard: false, lockReason: 'chat_locked_direct' };
  }
  if (input.isFollowUpTurn) {
    return { interactionTrack: 'direct', supportsChoiceCard: false, lockReason: 'follow_up_turn' };
  }
  if (input.hasExternalHandoff) {
    return { interactionTrack: 'direct', supportsChoiceCard: false, lockReason: 'external_handoff' };
  }
  if (input.isTemplateOrRemix) {
    return { interactionTrack: 'direct', supportsChoiceCard: false, lockReason: 'template_or_remix' };
  }
  if (input.hasExistingArtifacts) {
    return { interactionTrack: 'direct', supportsChoiceCard: false, lockReason: 'existing_artifact' };
  }
  if (input.hasAttachments) {
    return { interactionTrack: 'direct', supportsChoiceCard: false, lockReason: 'has_attachments' };
  }
  if (input.hasOriginalRemakeIntent) {
    return { interactionTrack: 'direct', supportsChoiceCard: false, lockReason: 'original_remake' };
  }
  if (hasReferenceUrl(input.promptText)) {
    return { interactionTrack: 'direct', supportsChoiceCard: false, lockReason: 'reference_url' };
  }
  if (input.isCoding) {
    return { interactionTrack: 'direct', supportsChoiceCard: false, lockReason: 'coding_mode' };
  }
  const interactiveTv = input.mode === 'tv' && canAlignTvPrompt(input.promptText, input.hiddenInstructions);
  if (input.mode && !CREATIVE_ALIGN_MODES.has(input.mode) && !interactiveTv) {
    return { interactionTrack: 'direct', supportsChoiceCard: false, lockReason: 'ineligible_mode' };
  }
  if (
    !input.mode
    && input.resolvedIntent
    && input.resolvedIntent !== 'chat'
    && !CREATIVE_ALIGN_INTENTS.has(input.resolvedIntent)
  ) {
    return { interactionTrack: 'direct', supportsChoiceCard: false, lockReason: 'ineligible_intent' };
  }
  if (input.requestedSupportsChoiceCard !== true) {
    return { interactionTrack: 'direct', supportsChoiceCard: false, lockReason: 'client_no_choice_card' };
  }
  return { interactionTrack: 'creative-align', supportsChoiceCard: true };
}

/**
 * Maps a resolved turn track into the minimal L4 `<clarification>` guard:
 * - omitted (`undefined`) on normal card-capable Turn 1 so the Agent decides freely per L1;
 * - `no_card` when the client cannot render Choice Cards;
 * - `forbid` for all hard-locked direct turns (evals, failFast, explicit direct, follow-ups, templates/remixes, attachments, coding/ineligible modes).
 */
export function resolveTurnContextClarification(resolved: ResolvedTurnTrack): TurnContextClarification | undefined {
  if (resolved.interactionTrack === 'creative-align' && resolved.supportsChoiceCard) return undefined;
  if (resolved.lockReason === 'client_no_choice_card') return 'no_card';
  return 'forbid';
}

function cleanText(value: unknown, maxLen: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.replace(/\s+/g, ' ').trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, maxLen);
}

function cleanId(value: unknown, fallback: string, maxLen = 64): string {
  if (typeof value === 'string') {
    const cleaned = value.trim().replace(/[^\w.:-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, maxLen);
    if (cleaned) return cleaned;
  }
  return fallback;
}

function allocateUniqueId(baseId: string, used: Set<string>, startSuffix: number, maxLen = 60): string {
  let candidate = baseId;
  let suffix = startSuffix;
  while (used.has(candidate)) {
    const tail = `-${suffix}`;
    candidate = `${baseId.slice(0, Math.max(1, maxLen - tail.length))}${tail}`;
    suffix += 1;
  }
  used.add(candidate);
  return candidate;
}

export function sanitizeSuperAgentChoiceCard(
  raw: unknown,
  options: { allowConceptArt: boolean; fallbackId?: string },
): SuperAgentChoiceCard | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const title = cleanText(obj.title, 120);
  if (!title) return undefined;

  const rawGroups = Array.isArray(obj.groups) ? obj.groups : [];
  const groups: SuperAgentChoiceGroup[] = [];
  const usedGroupIds = new Set<string>();

  for (let gi = 0; gi < rawGroups.length && groups.length < MAX_CHOICE_CARD_GROUPS; gi += 1) {
    const rawGroup = rawGroups[gi];
    if (!rawGroup || typeof rawGroup !== 'object' || Array.isArray(rawGroup)) continue;
    const g = rawGroup as Record<string, unknown>;
    const label = cleanText(g.label ?? g.title, 80);
    if (!label) continue;

    const rawOptions = Array.isArray(g.options) ? g.options : [];
    const optionsList: SuperAgentChoiceOption[] = [];
    const usedOptionIds = new Set<string>();

    for (let oi = 0; oi < rawOptions.length && optionsList.length < MAX_CHOICE_CARD_OPTIONS_PER_GROUP; oi += 1) {
      const rawOpt = rawOptions[oi];
      let optIdRaw: unknown;
      let optLabelRaw: unknown;
      let optDescRaw: unknown;
      if (typeof rawOpt === 'string') {
        optLabelRaw = rawOpt;
      } else if (rawOpt && typeof rawOpt === 'object' && !Array.isArray(rawOpt)) {
        const o = rawOpt as Record<string, unknown>;
        optIdRaw = o.id ?? o.value;
        optLabelRaw = o.label ?? o.title ?? o.name;
        optDescRaw = o.description ?? o.hint;
      } else {
        continue;
      }
      const optLabel = cleanText(optLabelRaw, 80);
      if (!optLabel) continue;
      const optId = allocateUniqueId(cleanId(optIdRaw, `opt-${oi + 1}`, 60), usedOptionIds, oi + 1, 60);
      const description = cleanText(optDescRaw, 140);
      optionsList.push({
        id: optId,
        label: optLabel,
        ...(description ? { description } : {}),
      });
    }

    if (optionsList.length < 2) continue;

    const groupId = allocateUniqueId(cleanId(g.id, `group-${groups.length + 1}`, 60), usedGroupIds, groups.length + 1, 60);

    const selectionMode: 'single' | 'multi' =
      g.selectionMode === 'multi' || g.multi === true || g.multiple === true ? 'multi' : 'single';

    const validIds = new Set(optionsList.map(opt => opt.id));
    const rawDefaults: unknown[] = Array.isArray(g.defaultOptionIds)
      ? g.defaultOptionIds
      : Array.isArray(g.defaults)
        ? g.defaults
        : typeof g.defaultOptionId === 'string'
          ? [g.defaultOptionId]
          : typeof g.default === 'string'
            ? [g.default]
            : [];
    const matchedDefaults: string[] = [];
    for (const candidate of rawDefaults) {
      if (typeof candidate !== 'string') continue;
      const trimmed = candidate.trim();
      const matched = validIds.has(trimmed)
        ? trimmed
        : optionsList.find(opt => opt.id === cleanId(trimmed, '', 60) || opt.label.toLowerCase() === trimmed.toLowerCase())?.id;
      if (matched && !matchedDefaults.includes(matched)) {
        matchedDefaults.push(matched);
      }
    }
    const defaultOptionIds = matchedDefaults.length > 0
      ? (selectionMode === 'single' ? [matchedDefaults[0]] : matchedDefaults)
      : [optionsList[0].id];

    groups.push({
      id: groupId,
      label,
      selectionMode,
      options: optionsList,
      defaultOptionIds,
    });
  }

  if (groups.length === 0) return undefined;

  const id = cleanId(obj.id, options.fallbackId || 'choice-card', 80);
  const subtitle = cleanText(obj.subtitle, 240);
  const defaultActionLabel = cleanText(obj.defaultActionLabel, 60) ?? DEFAULT_CHOICE_CARD_ACTION_LABEL;
  const confirmActionLabel = cleanText(obj.confirmActionLabel, 60);

  let conceptArtOption: SuperAgentConceptArtOption | undefined;
  if (
    options.allowConceptArt
    && obj.conceptArtOption
    && typeof obj.conceptArtOption === 'object'
    && !Array.isArray(obj.conceptArtOption)
  ) {
    const rawConcept = obj.conceptArtOption as Record<string, unknown>;
    if (rawConcept.enabled !== false) {
      const label = cleanText(rawConcept.label, 120) ?? DEFAULT_CONCEPT_ART_LABEL;
      const description = cleanText(rawConcept.description, 180);
      conceptArtOption = {
        enabled: true,
        defaultChecked: false,
        label,
        ...(description ? { description } : {}),
      };
    }
  }

  return {
    id,
    title,
    ...(subtitle ? { subtitle } : {}),
    groups,
    ...(conceptArtOption ? { conceptArtOption } : {}),
    defaultActionLabel,
    ...(confirmActionLabel ? { confirmActionLabel } : {}),
  };
}

const CHOICE_CARD_FENCE_TAGS = ['opendesign-choice-card', 'openmotion-choice-card', 'choice-card'] as const;
const CHOICE_CARD_COMPLETE_FENCE_RE = /```(?:opendesign-choice-card|openmotion-choice-card|choice-card)[ \t]*\r?\n([\s\S]*?)```/gi;
const CHOICE_CARD_OPEN_TAIL_RE = /```(?:opendesign-choice-card|openmotion-choice-card|choice-card)(?:[ \t]*\r?\n[\s\S]*)?$/i;
const CHOICE_CARD_FENCE_START_RE = /```(?:opendesign-choice-card|openmotion-choice-card|choice-card)(?:[ \t]*\r?\n|$)/i;

/**
 * Returns true when `text` contains a complete or actively streaming choice-card fence
 * (`opendesign-choice-card`, `openmotion-choice-card`, or `choice-card`).
 */
export function hasStreamingChoiceCardFence(text: string): boolean {
  return Boolean(text && text.includes('```') && CHOICE_CARD_FENCE_START_RE.test(text));
}

function isChoiceCardFenceTagPrefix(rawTag: string): boolean {
  const lower = rawTag.toLowerCase();
  if (!lower) return true;
  return CHOICE_CARD_FENCE_TAGS.some(tag => tag.startsWith(lower));
}

function stripTrailingPartialOpeningFence(text: string): string {
  const tripleMatch = /```([a-zA-Z0-9_-]*)[ \t]*$/.exec(text);
  if (tripleMatch && isChoiceCardFenceTagPrefix(tripleMatch[1])) {
    const prefix = text.slice(0, tripleMatch.index);
    const priorFences = prefix.match(/```/g)?.length ?? 0;
    if (priorFences % 2 === 0) {
      return prefix;
    }
  }
  const backtickStartMatch = /(?:^|\r?\n)[ \t]*`{1,2}$/.exec(text);
  if (backtickStartMatch) {
    const prefix = text.slice(0, backtickStartMatch.index);
    const priorFences = prefix.match(/```/g)?.length ?? 0;
    if (priorFences % 2 === 0) {
      return prefix;
    }
  }
  return text;
}

function normalizeStrippedProse(text: string): string {
  return text.replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Strips any complete, open, or partial streaming `opendesign-choice-card` fenced block
 * (including trailing partial opening fence prefixes like ```` ``` ```` or ```` ```open ````)
 * from assistant text so raw fence syntax or JSON never flashes while streaming.
 */
export function stripStreamingChoiceCardFence(text: string): string {
  if (!text || !text.includes('`')) return text;
  const withoutComplete = text.replace(CHOICE_CARD_COMPLETE_FENCE_RE, '');
  const withoutTail = withoutComplete.replace(CHOICE_CARD_OPEN_TAIL_RE, '');
  const withoutPartial = stripTrailingPartialOpeningFence(withoutTail);
  if (withoutPartial === text) return text;
  return normalizeStrippedProse(withoutPartial);
}

/**
 * Extracts and sanitizes at most one structured `SuperAgentChoiceCard` from assistant output
 * while stripping all complete, unclosed, or partial `opendesign-choice-card` fenced blocks
 * from the visible prose (including truncated/interrupted Turn 1 outputs).
 */
export function extractSuperAgentChoiceCardFromText(
  rawText: string,
  options: { allowChoiceCard: boolean; allowConceptArt: boolean; fallbackId?: string },
): { text: string; choiceCard?: SuperAgentChoiceCard } {
  if (!rawText || !rawText.includes('```')) {
    return { text: rawText };
  }

  let parsedCard: SuperAgentChoiceCard | undefined;
  let matchedAny = false;
  let stripped = rawText.replace(CHOICE_CARD_COMPLETE_FENCE_RE, (_full, body: string) => {
    matchedAny = true;
    if (options.allowChoiceCard && !parsedCard && typeof body === 'string') {
      const trimmedJson = body.trim();
      if (trimmedJson) {
        try {
          const parsed = JSON.parse(trimmedJson);
          parsedCard = sanitizeSuperAgentChoiceCard(parsed, {
            allowConceptArt: options.allowConceptArt,
            fallbackId: options.fallbackId,
          });
        } catch {
          // Malformed JSON block is stripped cleanly without crashing turn finalization.
        }
      }
    }
    return '';
  });

  if (CHOICE_CARD_OPEN_TAIL_RE.test(stripped)) {
    matchedAny = true;
    stripped = stripped.replace(CHOICE_CARD_OPEN_TAIL_RE, '');
  }

  const partialMatch = /```([a-zA-Z0-9_-]+)[ \t]*$/.exec(stripped);
  if (partialMatch && isChoiceCardFenceTagPrefix(partialMatch[1])) {
    const prefix = stripped.slice(0, partialMatch.index);
    const priorFences = prefix.match(/```/g)?.length ?? 0;
    if (priorFences % 2 === 0) {
      matchedAny = true;
      stripped = prefix;
    }
  }

  if (!matchedAny) {
    return { text: rawText };
  }

  return {
    text: normalizeStrippedProse(stripped),
    ...(parsedCard ? { choiceCard: parsedCard } : {}),
  };
}

export function resolveChoiceCardDefaultSelections(card: SuperAgentChoiceCard): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  for (const group of card.groups) {
    result[group.id] = [...group.defaultOptionIds];
  }
  return result;
}

export function sanitizeChoiceCardSelections(
  card: SuperAgentChoiceCard,
  rawSelections: Record<string, string[]> | undefined,
): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  for (const group of card.groups) {
    const validIds = new Set(group.options.map(opt => opt.id));
    const incoming = Array.isArray(rawSelections?.[group.id]) ? rawSelections![group.id] : [];
    const filtered = incoming.filter((id, idx) => typeof id === 'string' && validIds.has(id) && incoming.indexOf(id) === idx);
    if (group.selectionMode === 'single') {
      result[group.id] = filtered.length > 0 ? [filtered[0]] : [group.defaultOptionIds[0]];
    } else {
      result[group.id] = filtered;
    }
  }
  return result;
}

export function summarizeChoiceCardSelections(
  card: SuperAgentChoiceCard,
  selections: Record<string, string[]>,
): Array<{ groupId: string; groupLabel: string; optionLabels: string[] }> {
  const items: Array<{ groupId: string; groupLabel: string; optionLabels: string[] }> = [];
  for (const group of card.groups) {
    const pickedIds = selections[group.id] ?? group.defaultOptionIds;
    const labels = pickedIds
      .map(id => group.options.find(opt => opt.id === id)?.label)
      .filter((label): label is string => Boolean(label));
    if (labels.length > 0) {
      items.push({
        groupId: group.id,
        groupLabel: group.label,
        optionLabels: labels,
      });
    }
  }
  return items;
}

/**
 * Locates the assistant message carrying `cardId` and the originating user message immediately
 * preceding it so Turn 2 Choice Card submissions preserve the Turn 1 Studio mode and context.
 */
export function findChoiceCardOriginTurn<T extends { role: string; choiceCard?: { id: string } }>(
  messages: readonly T[],
  cardId: string,
): { cardMessage?: T; originUser?: T; isLatestTurn?: boolean } {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const candidate = messages[i];
    if (candidate?.role === 'assistant' && candidate.choiceCard?.id === cardId) {
      const isLatestTurn = !messages.slice(i + 1).some(msg => msg?.role === 'user');
      for (let j = i - 1; j >= 0; j -= 1) {
        if (messages[j]?.role === 'user') {
          return { cardMessage: candidate, originUser: messages[j], isLatestTurn };
        }
      }
      return { cardMessage: candidate, isLatestTurn };
    }
  }
  return {};
}

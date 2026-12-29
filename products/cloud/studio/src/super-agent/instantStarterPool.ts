/**
 * Zero-token Turn-1 instant starter response pool (Plan X).
 *
 * When a user accepts a placeholder via Tab or picks Random inspiration and sends
 * the prompt completely unmodified (no custom edits, no user attachments), we
 * immediately render either:
 *   - Layer B: an existing bundled repository deliverable (Design HTML template,
 *     Motion local MP4 starter, or bundled playable Game) inside the native
 *     Artifact Browser Pane with simulated execution steps and a native ChoiceCard
 *     offering one-click customization; or
 *   - Layer A: a rotating pure-text brainstorming reply + native ChoiceCard for
 *     cold-start ideation prompts.
 *
 * Hard redline: any user edit, custom prompt, attached user file, or Turn-2
 * customization handoff ALWAYS goes through the real login / balance / backend flow.
 */
import { designRoutes, type DesignScenarioId } from '../../../shared/design-project';
import type {
  SuperAgentArtifact,
  SuperAgentChat,
  SuperAgentChoiceCard,
  SuperAgentMessage,
  SuperAgentResourceAttachment,
} from '../../../shared/super-agent';
import { sanitizeSnakeEnum, sanitizeV2EntityId } from '../../../tracking/v2/contract.ts';
import type { V2Page, V2PageScene, V2Studio, V2WorkType } from '../../../tracking/v2/enums.ts';
import { isLocale } from '../i18n/manifest';
import { translate, type Translate } from '../i18n/messages';
import {
  INSTANT_BINDINGS,
  LAYER_A_POOL,
  type InstantStarterDeliverable,
  type LayerATextVariant,
} from './instantStarterCatalog';
export type { InstantStarterDeliverable } from './instantStarterCatalog';
import {
  HOME_PLACEHOLDER_PROMPTS,
  MOTION_PLACEHOLDER_PROMPTS,
  RANDOM_INSPIRATIONS,
  getHomePlaceholderPrompts,
  getMotionPlaceholderPrompts,
  getStudioRandomInspirations,
  type PromptStarterStudio,
} from './studioPromptStarters';
import type { SuperAgentCreationModeId } from './ModeResourceShowcase';

const INSTANT_STARTER_CHAT_ID = '__instant_starter_preview__';

export function isInstantStarterChat(chat: Pick<SuperAgentChat, 'id'> | null | undefined): boolean {
  return chat?.id === INSTANT_STARTER_CHAT_ID;
}

export type InstantStarterMatch = {
  id: string;
  studio: PromptStarterStudio;
  layer: 'A' | 'B';
  deliverable: InstantStarterDeliverable;
};

function makeStarterTr(localeOrIsZh: string | boolean, translateFn?: Translate): (key: string) => string {
  if (translateFn) return (key: string) => translateFn(key);
  const raw = typeof localeOrIsZh === 'boolean' ? (localeOrIsZh ? 'zh-CN' : 'en') : localeOrIsZh;
  const target = isLocale(raw) ? raw : (raw.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en');
  return (key: string) => translate(target, key);
}

function normPrompt(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

/**
 * Resolves an unmodified preset placeholder or random inspiration string to its
 * 0-token instant starter binding across Home, Game, Motion, and Design studios.
 */
export function resolveInstantStarterMatch(input: {
  text: string;
  studio: PromptStarterStudio | null;
  locale: string;
  translateFn?: Translate;
}): InstantStarterMatch | null {
  const normalized = normPrompt(input.text);
  if (!normalized || !input.studio) return null;
  const supported = input.studio === 'default' || input.studio === 'game' || input.studio === 'motion' || input.studio === 'design';
  if (!supported) return null;

  const tr = makeStarterTr(input.locale, input.translateFn);
  // Also precompute localized home/motion/default arrays so every non-English locale matches seamlessly.
  const homeLocalized = getHomePlaceholderPrompts(input.locale, tr);
  const defaultInspLocalized = getStudioRandomInspirations('default', input.locale, tr);
  const motionPhLocalized = getMotionPlaceholderPrompts(tr);

  for (const spec of INSTANT_BINDINGS) {
    if (spec.studio !== input.studio && !(input.studio === 'default' && spec.studio === 'default')) continue;
    const candidates = new Set<string>([normPrompt(spec.canonicalEn), normPrompt(tr(spec.canonicalEn))]);
    if (spec.canonicalZh) candidates.add(normPrompt(spec.canonicalZh));

    const homeIdx = HOME_PLACEHOLDER_PROMPTS.indexOf(spec.canonicalEn);
    if (homeIdx >= 0 && homeLocalized[homeIdx]) candidates.add(normPrompt(homeLocalized[homeIdx]));
    const defaultInspIdx = RANDOM_INSPIRATIONS.default.en.indexOf(spec.canonicalEn);
    if (defaultInspIdx >= 0 && defaultInspLocalized[defaultInspIdx]) candidates.add(normPrompt(defaultInspLocalized[defaultInspIdx]));
    const motionIdx = MOTION_PLACEHOLDER_PROMPTS.indexOf(spec.canonicalEn);
    if (motionIdx >= 0 && motionPhLocalized[motionIdx]) candidates.add(normPrompt(motionPhLocalized[motionIdx]));

    if (candidates.has(normalized)) {
      return {
        id: spec.id,
        studio: spec.studio,
        layer: spec.deliverable.kind === 'text' ? 'A' : 'B',
        deliverable: spec.deliverable,
      };
    }
  }
  return null;
}

export type InstantStarterTrackingMeta = {
  /** Controlled snake_case starter ID shared 1:1 across pick -> send -> customize. */
  starterId: string;
  /** Canonical v2 workspace studio (`super_agent` | `game` | `motion` | `design`). */
  studio: V2Studio;
  /** Canonical v2 deliverable work_type (`ppt` | `website` | `design` | `motion` | `game` | `none`). */
  workType: V2WorkType;
  /** Optional bundled template/game entity ID (Layer B only; undefined for Layer A text). */
  templateId?: string;
  layer: 'A' | 'B';
};

export type InstantStarterRunOrigin = {
  entryId: string;
  page: V2Page;
  scene?: V2PageScene;
};

/**
 * Resolves orthogonal Tracking v2 metadata (`studio`, `work_type`, `template_id`, `starterId`)
 * for an instant starter match without leaking any raw prompt text.
 */
export function resolveInstantStarterTrackingMeta(match: InstantStarterMatch): InstantStarterTrackingMeta {
  const studio: V2Studio =
    match.studio === 'game' || match.studio === 'motion' || match.studio === 'design'
      ? match.studio
      : 'super_agent';
  const starterId = sanitizeSnakeEnum(match.id) ?? 'instant_starter';
  const d = match.deliverable;
  if (d.kind === 'game') {
    return {
      starterId,
      studio,
      workType: 'game',
      templateId: sanitizeV2EntityId(d.gameId),
      layer: match.layer,
    };
  }
  if (d.kind === 'motion') {
    return {
      starterId,
      studio,
      workType: 'motion',
      templateId: sanitizeV2EntityId(d.templateId),
      layer: match.layer,
    };
  }
  if (d.kind === 'design') {
    const workType: V2WorkType =
      d.scenario === 'deck'
        ? 'ppt'
        : d.scenario === 'prototype' || d.scenario === 'live-artifact'
          ? 'website'
          : 'design';
    return {
      starterId,
      studio,
      workType,
      templateId: sanitizeV2EntityId(d.templateId),
      layer: match.layer,
    };
  }
  return {
    starterId,
    studio,
    workType: 'none',
    layer: match.layer,
  };
}

/**
 * Builds a single-underscore snake_case `option_value` (`<=128` chars) combining
 * starter ID + controlled customization action (never raw user text).
 */
export function formatInstantCustomizeOptionValue(starterId: string, action?: string): string {
  const cleanStarter = sanitizeSnakeEnum(starterId) ?? 'instant_starter';
  const cleanAction = sanitizeSnakeEnum(action) ?? 'default';
  const combined = `${cleanStarter}_${cleanAction}`;
  if (combined.length <= 128) return combined;
  return combined.slice(0, 128).replace(/_+$/, '') || cleanStarter;
}

export type InstantStarterHandoff = {
  prompt: string;
  modeId?: SuperAgentCreationModeId;
  contextInstructions?: string;
  supportsChoiceCard?: boolean;
  projectTemplate?: { kind: 'design-template' | 'motion-template'; id: string; title: string; scenario?: DesignScenarioId };
  gameTemplateId?: string;
  /** Paired Tracking v2 context linking send -> preview view -> customize click -> AMR signin_finished. */
  tracking?: InstantStarterTrackingMeta & {
    entryId: string;
    originPage: V2Page;
    originScene?: V2PageScene;
  };
};

/**
 * Builds the real Turn-2 customization handoff payload when the user clicks
 * confirm on an instant starter ChoiceCard or types a follow-up request.
 */
export function resolveInstantStarterHandoff(input: {
  match: InstantStarterMatch;
  isZh: boolean;
  translateFn?: Translate;
  choiceOptionId?: string;
  customFollowUpText?: string;
  variantIndex?: number;
}): InstantStarterHandoff {
  const { match, isZh, translateFn, choiceOptionId, customFollowUpText, variantIndex = 0 } = input;
  const d = match.deliverable;
  const customTrimmed = (customFollowUpText ?? '').trim();
  const tr = makeStarterTr(isZh, translateFn);

  if (d.kind === 'text') {
    const variants = LAYER_A_POOL[d.poolKey];
    const variant = variants[variantIndex % variants.length] ?? variants[0];
    // Free-form requests typed without selecting a preset option stay uncommitted to any preset,
    // while carrying the displayed numbered options so Pilot can resolve references like "the second one".
    if (!choiceOptionId && customTrimmed) {
      const optionsContext = variant.options
        .map((opt, idx) => `${idx + 1}. ${tr(opt.labelEn)} — ${tr(opt.promptEn)}`)
        .join('\n');
      return {
        prompt: customTrimmed,
        contextInstructions: `The user is replying to these numbered starter options without selecting a preset card:\n${optionsContext}`,
        supportsChoiceCard: true,
      };
    }
    const picked = variant.options.find(opt => opt.id === choiceOptionId) ?? variant.options[0];
    const basePrompt = tr(picked.promptEn);
    return {
      prompt: customTrimmed && customTrimmed !== basePrompt ? `${basePrompt}\n${customTrimmed}` : basePrompt,
      modeId: picked.modeId,
    };
  }

  const baseCustomize = tr(d.customizePromptEn);
  let angleNote = '';
  if (choiceOptionId === 'customize_style') {
    angleNote = tr('Focus on refreshing the visual style and color palette.');
  } else if (choiceOptionId === 'customize_structure') {
    angleNote = tr('Focus on expanding sections and refining interactive details.');
  }
  const combinedPrompt = customTrimmed || [baseCustomize, angleNote].filter(Boolean).join(' ');

  if (d.kind === 'design') {
    return {
      prompt: combinedPrompt,
      modeId: 'design',
      projectTemplate: {
        kind: 'design-template',
        id: d.templateId,
        title: tr(d.titleEn),
        scenario: d.scenario,
      },
    };
  }
  if (d.kind === 'motion') {
    return {
      prompt: combinedPrompt,
      modeId: 'motion',
      projectTemplate: {
        kind: 'motion-template',
        id: d.templateId,
        title: tr(d.titleEn),
      },
    };
  }
  return {
    prompt: combinedPrompt,
    modeId: 'game',
    gameTemplateId: d.gameId,
  };
}

export function buildInstantStarterArtifact(
  match: InstantStarterMatch,
  isZh: boolean,
  now: number,
  translateFn?: Translate,
): SuperAgentArtifact | null {
  const tr = makeStarterTr(isZh, translateFn);
  const d = match.deliverable;
  if (d.kind === 'text') return null;

  if (d.kind === 'design') {
    return {
      id: `instant-design:${d.templateId}`,
      kind: 'design-project',
      title: tr(d.titleEn),
      subtitle: tr('Instant template preview · 0 cost'),
      scenario: d.scenario,
      entry: 'example.html',
      url: designRoutes.catalogTemplatePreview(d.templateId, 'example.html'),
      createdAt: now,
      updatedAt: now,
      presentedAt: now,
    };
  }

  if (d.kind === 'motion') {
    return {
      id: `instant-motion:${d.templateId}`,
      kind: 'asset-video',
      title: tr(d.titleEn),
      subtitle: tr('Instant Motion preview · 0 cost'),
      url: d.videoUrl,
      mimeType: 'video/mp4',
      createdAt: now,
      updatedAt: now,
      presentedAt: now,
    };
  }

  return {
    id: `instant-game:${d.gameId}`,
    kind: 'game-project',
    projectId: d.gameId,
    title: tr(d.titleEn),
    subtitle: tr('Playable template · 0 cost'),
    scenario: d.orientation,
    url: `bundled:${d.gameId}`,
    createdAt: now,
    updatedAt: now,
    presentedAt: now,
  };
}

function buildLayerBChoiceCard(
  match: InstantStarterMatch,
  locale: string,
  isGuest: boolean,
  translateFn?: Translate,
): SuperAgentChoiceCard {
  const tr = makeStarterTr(locale, translateFn);
  const ctaLabel = isGuest
    ? (tr('Sign in to customize (free starter credits)'))
    : (tr('Customize my own version'));
  return {
    id: `instant-choice:${match.id}`,
    title: tr('Like this ready-made base? Customize it for yourself'),
    subtitle: isGuest
      ? (tr('This instant preview used 0 credits. Sign in with free starter credits to personalize it.'))
      : (tr('This instant preview used 0 credits. Pick a customization focus or describe changes below.')),
    groups: [
      {
        id: 'customize_focus',
        label: tr('Customization focus'),
        selectionMode: 'single',
        defaultOptionIds: ['customize_brand'],
        options: [
          {
            id: 'customize_brand',
            label: tr('Swap in my own brand, topic & content'),
            description: tr('Keep this proven layout and replace copy or data'),
          },
          {
            id: 'customize_style',
            label: tr('Refresh visual style & color palette'),
            description: tr('Restyle colors, typography, and visual mood'),
          },
          {
            id: 'customize_structure',
            label: tr('Expand sections or gameplay mechanics'),
            description: tr('Add new sections, scenes, or mechanics on top'),
          },
        ],
      },
    ],
    defaultActionLabel: ctaLabel,
    confirmActionLabel: ctaLabel,
  };
}

function buildLayerAChoiceCard(
  match: InstantStarterMatch,
  variant: LayerATextVariant,
  locale: string,
  isGuest: boolean,
  translateFn?: Translate,
): SuperAgentChoiceCard {
  const tr = makeStarterTr(locale, translateFn);
  const ctaLabel = isGuest
    ? (tr('Sign in (free credits) & build selected'))
    : (tr('Start building selected direction'));
  return {
    id: `instant-choice:${match.id}`,
    title: tr(variant.cardTitleEn),
    subtitle: isGuest
      ? (tr('Turn-1 ideation is free. Sign in for free starter credits to build your pick.'))
      : (tr(variant.cardSubtitleEn)),
    groups: [
      {
        id: 'starter_direction',
        label: tr('Recommended starting direction'),
        selectionMode: 'single',
        defaultOptionIds: [variant.options[0].id],
        options: variant.options.map(opt => ({
          id: opt.id,
          label: tr(opt.labelEn),
          description: tr(opt.descEn),
        })),
      },
    ],
    defaultActionLabel: ctaLabel,
    confirmActionLabel: ctaLabel,
  };
}

export function buildInstantStarterChatSnapshot(input: {
  promptText: string;
  match: InstantStarterMatch;
  phase: 'loading' | 'ready';
  locale: string;
  translateFn?: Translate;
  isGuest: boolean;
  variantIndex?: number;
  now: number;
  artifact?: SuperAgentArtifact | null;
}): SuperAgentChat {
  const { promptText, match, phase, locale, translateFn, isGuest, variantIndex = 0, now, artifact = null } = input;
  const tr = makeStarterTr(locale, translateFn);
  const d = match.deliverable;

  const userMsg: SuperAgentMessage = {
    id: 'instant-user-1',
    role: 'user',
    text: promptText,
    createdAt: now,
    status: 'completed',
  };

  const messages: SuperAgentMessage[] = [userMsg];

  if (d.kind === 'text') {
    const variants = LAYER_A_POOL[d.poolKey];
    const variant = variants[variantIndex % variants.length] ?? variants[0];
    if (phase === 'loading') {
      messages.push({
        id: 'instant-tool-1',
        role: 'tool',
        text: tr('Drafting high-impact starter directions…'),
        createdAt: now + 10,
        status: 'streaming',
        toolEvent: {
          callId: 'instant-step-1',
          tool: 'starter_ideas',
          label: tr('Curating 3 quick, high-impact starter ideas…'),
          status: 'running',
          startedAt: now,
        },
      });
    } else {
      messages.push({
        id: 'instant-assistant-1',
        role: 'assistant',
        text: tr(variant.replyEn),
        createdAt: now + 450,
        status: 'completed',
        choiceCard: buildLayerAChoiceCard(match, variant, locale, isGuest, translateFn),
      });
    }
  } else {
    const stepLabel = tr(d.stepEn);
    messages.push({
      id: 'instant-tool-1',
      role: 'tool',
      text: stepLabel,
      createdAt: now + 10,
      status: phase === 'loading' ? 'streaming' : 'completed',
      toolEvent: {
        callId: 'instant-step-1',
        tool: d.kind === 'design' ? 'instant_design_preview' : d.kind === 'motion' ? 'instant_motion_preview' : 'instant_game_preview',
        label: stepLabel,
        status: phase === 'loading' ? 'running' : 'completed',
        startedAt: now,
        ...(phase === 'ready' ? { finishedAt: now + 520 } : {}),
        ...(artifact ? { artifactId: artifact.id } : {}),
      },
    });
    if (phase === 'ready') {
      messages.push({
        id: 'instant-assistant-1',
        role: 'assistant',
        text: tr(d.replyEn),
        createdAt: now + 650,
        status: 'completed',
        ...(artifact ? { artifactIds: [artifact.id] } : {}),
        choiceCard: buildLayerBChoiceCard(match, locale, isGuest, translateFn),
      });
    }
  }

  return {
    id: INSTANT_STARTER_CHAT_ID,
    title: promptText.slice(0, 48),
    intent: d.intent,
    engine: 'OpenDesign',
    permissionMode: 'on-request',
    createdAt: now,
    updatedAt: now + (phase === 'ready' ? 650 : 10),
    state: phase === 'loading' ? 'running' : 'idle',
    messages,
    artifacts: artifact ? [artifact] : [],
    ...(artifact ? { activeArtifactId: artifact.id } : {}),
    approvals: [],
  };
}

/** Optional attachment context when handing off a Layer-B instant preview into real generation. */
export function buildInstantStarterTemplateAttachment(
  handoff: InstantStarterHandoff,
): SuperAgentResourceAttachment | null {
  if (!handoff.projectTemplate) return null;
  if (handoff.projectTemplate.kind === 'design-template') {
    return {
      id: handoff.projectTemplate.id,
      kind: 'design-template',
      title: handoff.projectTemplate.title,
      scenario: handoff.projectTemplate.scenario,
    };
  }
  return {
    id: handoff.projectTemplate.id,
    kind: 'motion-template',
    title: handoff.projectTemplate.title,
  };
}

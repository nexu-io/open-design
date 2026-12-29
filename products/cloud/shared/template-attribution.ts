import type { PlacementContextKind, PlacementContextOptions } from './product-identity.ts';

/** Explicit copy metadata; never infer it from a channel or the last copy. */
export const templateEntries = ['website', 'editor'] as const;
export type TemplateEntry = typeof templateEntries[number];
export const copyAttemptPattern = '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-4[0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$';

const mediaContextIdSchema = { type: 'string', pattern: '^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$' } as const;

export const mediaStudioContextSchemaProperties = {
  studioId: { enum: ['game', 'motion', 'design', 'assets', 'unknown'] },
  gameId: mediaContextIdSchema,
  templateId: mediaContextIdSchema,
  hubId: mediaContextIdSchema,
} as const;

export type TemplateAttributionKind = PlacementContextKind;

/**
 * Lightweight template/hub/skill attribution context persisted across multi-hop Studio
 * interactions (detail -> remix -> chat/gate -> checkout) with a strict 24-hour TTL.
 */
export interface TemplateAttributionContext {
  kind: TemplateAttributionKind;
  id: string;
  gameId?: string;
  templateId?: string;
  hubId?: string;
  skillId?: string;
  hookOrigin?: string;
  setAt: number;
}

export const TEMPLATE_ATTRIBUTION_TTL_MS = 24 * 60 * 60 * 1000;
export const TEMPLATE_ATTRIBUTION_STORAGE_KEY = 'opendesign.templateAttribution.v1';

const TEMPLATE_ATTR_ID_RE = /^[A-Za-z0-9_.-]{1,128}$/;

function normalizeTemplateAttributionId(value?: string | null): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed && TEMPLATE_ATTR_ID_RE.test(trimmed) ? trimmed : undefined;
}

export function isTemplateAttributionExpired(context: Pick<TemplateAttributionContext, 'setAt'>, now = Date.now()): boolean {
  return !Number.isFinite(context.setAt) || now - context.setAt > TEMPLATE_ATTRIBUTION_TTL_MS || context.setAt > now + 60_000;
}

export function buildTemplateAttributionContext(
  input: {
    gameId?: string | null;
    templateId?: string | null;
    hubId?: string | null;
    skillId?: string | null;
    hookOrigin?: string | null;
  },
  now = Date.now(),
): TemplateAttributionContext | null {
  const templateId = normalizeTemplateAttributionId(input.templateId);
  const gameId = normalizeTemplateAttributionId(input.gameId);
  const hubId = normalizeTemplateAttributionId(input.hubId);
  const skillId = normalizeTemplateAttributionId(input.skillId);
  const hookOrigin = normalizeTemplateAttributionId(input.hookOrigin);

  if (templateId || gameId) {
    return {
      kind: 'tpl',
      id: templateId ?? gameId!,
      ...(gameId ? { gameId } : {}),
      ...(templateId ? { templateId } : {}),
      ...(hookOrigin ? { hookOrigin } : {}),
      setAt: now,
    };
  }
  if (hubId) {
    return {
      kind: 'hub',
      id: hubId,
      hubId,
      ...(hookOrigin ? { hookOrigin } : {}),
      setAt: now,
    };
  }
  if (skillId) {
    return {
      kind: 'skl',
      id: skillId,
      skillId,
      ...(hookOrigin ? { hookOrigin } : {}),
      setAt: now,
    };
  }
  return null;
}

export function parseTemplateAttributionContext(raw: unknown, now = Date.now()): TemplateAttributionContext | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const candidate = raw as Partial<TemplateAttributionContext>;
  if (typeof candidate.setAt !== 'number' || isTemplateAttributionExpired({ setAt: candidate.setAt }, now)) {
    return null;
  }
  const built = buildTemplateAttributionContext(
    {
      gameId: candidate.gameId,
      templateId: candidate.templateId,
      hubId: candidate.hubId,
      skillId: candidate.skillId,
      hookOrigin: candidate.hookOrigin,
    },
    candidate.setAt,
  );
  if (built) return built;
  const fallbackId = normalizeTemplateAttributionId(candidate.id);
  if (!fallbackId) return null;
  if (candidate.kind === 'hub') return { kind: 'hub', id: fallbackId, hubId: fallbackId, setAt: candidate.setAt };
  if (candidate.kind === 'skl') return { kind: 'skl', id: fallbackId, skillId: fallbackId, setAt: candidate.setAt };
  if (candidate.kind === 'tpl') return { kind: 'tpl', id: fallbackId, templateId: fallbackId, setAt: candidate.setAt };
  return null;
}

export function toPlacementContext(
  context?: {
    gameId?: string | null;
    templateId?: string | null;
    hubId?: string | null;
    skillId?: string | null;
    subGate?: string | null;
  } | null,
): PlacementContextOptions | undefined {
  if (!context) return undefined;
  if (!context.templateId && !context.gameId && !context.hubId && !context.skillId && !context.subGate) {
    return undefined;
  }
  return {
    ...(context.templateId ? { templateId: context.templateId } : {}),
    ...(context.gameId ? { gameId: context.gameId } : {}),
    ...(context.hubId ? { hubId: context.hubId } : {}),
    ...(context.skillId ? { skillId: context.skillId } : {}),
    ...(context.subGate ? { subGate: context.subGate } : {}),
  };
}

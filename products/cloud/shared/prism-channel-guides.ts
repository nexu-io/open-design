import { CHANNEL_PLATFORMS, type ChannelPlatform } from './channels.ts';
import seedGuidesJson from './prism-channel-guides-seed.json' with { type: 'json' };
import { matchesPrismPublication, prismCatalogUrl, prismPublicOrigin } from './prism-publication.ts';
import { runtimeEnv } from './runtime-env.ts';
import { catalogLocale } from './template-locale.ts';

export const CHANNEL_SETUP_GUIDES_RESOURCE_ID = 'ada78771-216b-4f24-b793-d447137a382c';

export type PrismChannelGuideCommand = {
  label?: string;
  command: string;
};

export type PrismChannelGuideStep = {
  stepNumber: number;
  title: string;
  description: string;
  note?: string;
  imageUrl?: string;
  imageAlt?: string;
  commands?: PrismChannelGuideCommand[];
  checklist?: string[];
};

export type PrismChannelGuideMode = {
  id: string;
  label: string;
  badge?: string;
  intro?: string;
  steps: PrismChannelGuideStep[];
};

export type PrismPlatformSetupGuide = {
  title: string;
  summary: string;
  pitfallCallout?: string;
  modes: PrismChannelGuideMode[];
};

export type ChannelSetupGuideResponse = {
  platform: ChannelPlatform;
  locale: string;
  resourceId: string;
  source: 'prism' | 'seed-fallback';
  publicationId?: string;
  guide: PrismPlatformSetupGuide | null;
};

type SupportedGuideLocale = 'zh-CN' | 'en-US';

type PrismGuidePublication = {
  resourceId: string;
  environment: string;
  channel: string;
  publicationId: string;
  defaultLocale?: string;
  content: Record<string, unknown>;
};

const PUBLICATION_ID_PATTERN = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const CACHE_TTL_MS = 5 * 60_000;
const FETCH_TIMEOUT_MS = 8_000;
const MAX_GUIDE_BYTES = 2 * 1024 * 1024;
const ALLOWED_IMAGE_URL_PREFIXES = [
  `${prismPublicOrigin('prod')}/files/`,
  `${prismPublicOrigin('dev')}/files/`,
] as const;

const SEED_GUIDES = seedGuidesJson as Record<SupportedGuideLocale, Partial<Record<ChannelPlatform, PrismPlatformSetupGuide>>>;

let cachedPublication: { key: string; publication: PrismGuidePublication; expiresAt: number } | undefined;

const LOCALE_KEY_MAP: Readonly<Record<string, SupportedGuideLocale>> = {
  zh: 'zh-CN',
  'zh-cn': 'zh-CN',
  'zh-hans': 'zh-CN',
  'zh-hant': 'zh-CN',
  'zh-hk': 'zh-CN',
  'zh-sg': 'zh-CN',
  'zh-tw': 'zh-CN',
};

function normalizeGuideLocale(locale?: string): SupportedGuideLocale {
  if (typeof locale !== 'string') return 'en-US';
  const cleaned = locale.trim().toLowerCase();
  const base = cleaned.split(/[-_]/)[0] ?? '';
  return LOCALE_KEY_MAP[cleaned] ?? LOCALE_KEY_MAP[base] ?? 'en-US';
}

function resolvePrismGuidesEnvironment(explicit?: 'dev' | 'prod'): 'dev' | 'prod' {
  if (explicit === 'dev' || explicit === 'prod') return explicit;
  const configured = (runtimeEnv.raw('prismEnv') ?? 'prod').trim().toLowerCase();
  if (configured === 'dev' || configured === 'prod') return configured;
  return 'prod';
}

function sanitizeImageUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return undefined;
    const href = parsed.href;
    return ALLOWED_IMAGE_URL_PREFIXES.some((prefix) => href.startsWith(prefix)) ? href : undefined;
  } catch {
    // fail-open: drop malformed optional screenshot URLs without failing the guide payload
    return undefined;
  }
}

function sanitizeCommand(raw: unknown): PrismChannelGuideCommand | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  if (typeof item.command !== 'string' || !item.command.trim()) return null;
  return {
    ...(typeof item.label === 'string' && item.label.trim() ? { label: item.label.trim() } : {}),
    command: item.command.trim(),
  };
}

function sanitizeStep(raw: unknown, index: number): { step: PrismChannelGuideStep; imageRejected: boolean } | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  if (typeof item.title !== 'string' || !item.title.trim()) return null;
  if (typeof item.description !== 'string' || !item.description.trim()) return null;
  const stepNumber = typeof item.stepNumber === 'number' && Number.isFinite(item.stepNumber) && item.stepNumber > 0
    ? Math.floor(item.stepNumber)
    : index + 1;
  const hasRawImageUrl = typeof item.imageUrl === 'string' && item.imageUrl.trim().length > 0;
  const imageUrl = sanitizeImageUrl(item.imageUrl);
  const imageRejected = hasRawImageUrl && !imageUrl;
  const commands = Array.isArray(item.commands)
    ? item.commands.map(sanitizeCommand).filter((entry): entry is PrismChannelGuideCommand => entry !== null)
    : undefined;
  const checklist = Array.isArray(item.checklist)
    ? item.checklist.filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0)
    : undefined;
  return {
    imageRejected,
    step: {
      stepNumber,
      title: item.title.trim(),
      description: item.description.trim(),
      ...(typeof item.note === 'string' && item.note.trim() ? { note: item.note.trim() } : {}),
      ...(imageUrl ? { imageUrl } : {}),
      ...(imageUrl && typeof item.imageAlt === 'string' && item.imageAlt.trim() ? { imageAlt: item.imageAlt.trim() } : {}),
      ...(commands && commands.length > 0 ? { commands } : {}),
      ...(checklist && checklist.length > 0 ? { checklist } : {}),
    },
  };
}

function sanitizeGuideWithMeta(raw: unknown): { guide: PrismPlatformSetupGuide; rejectedImageSteps: Set<string> } | null {
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  if (typeof record.title !== 'string' || !record.title.trim()) return null;
  if (typeof record.summary !== 'string' || !record.summary.trim()) return null;
  if (!Array.isArray(record.modes)) return null;
  const modes: PrismChannelGuideMode[] = [];
  const rejectedImageSteps = new Set<string>();
  for (const rawMode of record.modes) {
    if (!rawMode || typeof rawMode !== 'object') continue;
    const mode = rawMode as Record<string, unknown>;
    if (typeof mode.id !== 'string' || !mode.id.trim()) continue;
    if (typeof mode.label !== 'string' || !mode.label.trim()) continue;
    if (!Array.isArray(mode.steps)) continue;
    const modeId = mode.id.trim();
    const steps: PrismChannelGuideStep[] = [];
    for (let idx = 0; idx < mode.steps.length; idx += 1) {
      const parsed = sanitizeStep(mode.steps[idx], idx);
      if (!parsed) continue;
      if (parsed.imageRejected) {
        rejectedImageSteps.add(`${modeId}:${parsed.step.stepNumber}`);
      }
      steps.push(parsed.step);
    }
    if (steps.length === 0) continue;
    modes.push({
      id: modeId,
      label: mode.label.trim(),
      ...(typeof mode.badge === 'string' && mode.badge.trim() ? { badge: mode.badge.trim() } : {}),
      ...(typeof mode.intro === 'string' && mode.intro.trim() ? { intro: mode.intro.trim() } : {}),
      steps,
    });
  }
  if (modes.length === 0) return null;
  return {
    rejectedImageSteps,
    guide: {
      title: record.title.trim(),
      summary: record.summary.trim(),
      ...(typeof record.pitfallCallout === 'string' && record.pitfallCallout.trim()
        ? { pitfallCallout: record.pitfallCallout.trim() }
        : {}),
      modes,
    },
  };
}

function extractPlatformGuideWithMeta(
  localePayload: unknown,
  platform: ChannelPlatform,
): { guide: PrismPlatformSetupGuide; rejectedImageSteps: Set<string> } | null {
  if (!localePayload || typeof localePayload !== 'object') return null;
  const record = localePayload as Record<string, unknown>;
  const platforms = record.platforms && typeof record.platforms === 'object'
    ? (record.platforms as Record<string, unknown>)
    : record;
  return sanitizeGuideWithMeta(platforms[platform]);
}

function mergeMissingStepImages(
  guide: PrismPlatformSetupGuide,
  fallbackGuide: PrismPlatformSetupGuide | null | undefined,
  rejectedImageSteps?: ReadonlySet<string>,
): PrismPlatformSetupGuide {
  if (!fallbackGuide) return guide;
  const fallbackByModeStep = new Map<string, { imageUrl: string; imageAlt?: string }>();
  for (const mode of fallbackGuide.modes) {
    for (const step of mode.steps) {
      if (step.imageUrl) {
        fallbackByModeStep.set(`${mode.id}:${step.stepNumber}`, {
          imageUrl: step.imageUrl,
          ...(step.imageAlt ? { imageAlt: step.imageAlt } : {}),
        });
      }
    }
  }
  if (fallbackByModeStep.size === 0) return guide;
  return {
    ...guide,
    modes: guide.modes.map((mode) => ({
      ...mode,
      steps: mode.steps.map((step) => {
        const key = `${mode.id}:${step.stepNumber}`;
        if (step.imageUrl || rejectedImageSteps?.has(key)) return step;
        const fallback = fallbackByModeStep.get(key);
        if (!fallback) return step;
        return {
          ...step,
          imageUrl: fallback.imageUrl,
          ...(step.imageAlt ? {} : fallback.imageAlt ? { imageAlt: fallback.imageAlt } : {}),
        };
      }),
    })),
  };
}

async function fetchGuidePublication(environment: 'dev' | 'prod', fetchImpl: typeof fetch): Promise<PrismGuidePublication> {
  const url = prismCatalogUrl(environment, CHANNEL_SETUP_GUIDES_RESOURCE_ID);
  const response = await fetchImpl(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`Prism channel-setup-guides HTTP ${response.status}`);
  }
  const text = await response.text();
  if (new TextEncoder().encode(text).byteLength > MAX_GUIDE_BYTES) {
    throw new Error('Prism channel-setup-guides payload too large');
  }
  const pub = JSON.parse(text) as PrismGuidePublication;
  if (
    !pub
    || !matchesPrismPublication(pub, environment, CHANNEL_SETUP_GUIDES_RESOURCE_ID)
    || !PUBLICATION_ID_PATTERN.test(pub.publicationId)
    || !pub.content
    || typeof pub.content !== 'object'
    || Array.isArray(pub.content)
  ) {
    throw new Error('Invalid Prism channel-setup-guides publication');
  }
  return pub;
}

export async function loadPrismChannelSetupGuide(options: {
  platform: ChannelPlatform;
  locale?: string;
  environment?: 'dev' | 'prod';
  fetchImpl?: typeof fetch;
}): Promise<ChannelSetupGuideResponse> {
  const platform: ChannelPlatform = (CHANNEL_PLATFORMS as readonly string[]).includes(options.platform)
    ? options.platform
    : 'feishu';
  const normalizedLocale = normalizeGuideLocale(options.locale);
  const environment = resolvePrismGuidesEnvironment(options.environment);
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const cacheKey = `${environment}:${CHANNEL_SETUP_GUIDES_RESOURCE_ID}`;

  let pub: PrismGuidePublication | undefined;
  if (cachedPublication && cachedPublication.key === cacheKey && cachedPublication.expiresAt > Date.now()) {
    pub = cachedPublication.publication;
  } else {
    try {
      pub = await fetchGuidePublication(environment, fetchImpl);
      cachedPublication = { key: cacheKey, publication: pub, expiresAt: Date.now() + CACHE_TTL_MS };
    } catch {
      // fail-open: live Prism publication may be awaiting approval or temporarily unreachable; serve seed fallback
      return {
        platform,
        locale: normalizedLocale,
        resourceId: CHANNEL_SETUP_GUIDES_RESOURCE_ID,
        source: 'seed-fallback',
        guide: SEED_GUIDES[normalizedLocale]?.[platform] ?? null,
      };
    }
  }

  const available = Object.keys(pub.content);
  const chosenLocale = available.length > 0
    ? catalogLocale(available, normalizedLocale, pub.defaultLocale || 'en-US')
    : normalizedLocale;
  const defaultEntry = extractPlatformGuideWithMeta(pub.content[pub.defaultLocale || 'en-US'], platform);
  const chosenEntry = extractPlatformGuideWithMeta(pub.content[chosenLocale], platform) ?? defaultEntry;
  const seedGuide = SEED_GUIDES[normalizedLocale]?.[platform] ?? SEED_GUIDES['en-US']?.[platform] ?? null;
  const guide = chosenEntry
    ? mergeMissingStepImages(
        mergeMissingStepImages(chosenEntry.guide, defaultEntry?.guide, chosenEntry.rejectedImageSteps),
        seedGuide,
        chosenEntry.rejectedImageSteps,
      )
    : seedGuide;

  return {
    platform,
    locale: normalizedLocale,
    resourceId: CHANNEL_SETUP_GUIDES_RESOURCE_ID,
    source: chosenEntry ? 'prism' : 'seed-fallback',
    ...(chosenEntry ? { publicationId: pub.publicationId } : {}),
    guide,
  };
}

export function resetPrismChannelGuidesCacheForTests(): void {
  cachedPublication = undefined;
}

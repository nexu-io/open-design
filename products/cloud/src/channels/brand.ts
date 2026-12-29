import type { PublicBase } from '../../shared/public-base.ts';
import { publicLocation } from '../infra/merged-site.ts';
import {
  CHANNEL_LINK_ALIASES,
  CHANNEL_MESSAGES_EN,
  CHANNEL_MESSAGES_ZH,
  CHANNEL_PATTERNS,
  channelMessages,
} from './i18n.ts';
import type { OutboundLinkItem } from './types.ts';

export const OPENDESIGN_BRAND = {
  name: 'OpenDesign',
  slogan: 'Open. by design',
  taglineZh: CHANNEL_MESSAGES_ZH.brandTagline,
  taglineEn: CHANNEL_MESSAGES_EN.brandTagline,
  ossPositioningZh: CHANNEL_MESSAGES_ZH.ossPositioning,
  ossPositioningEn: CHANNEL_MESSAGES_EN.ossPositioning,
  websiteUrl: 'https://open-design.ai',
  cloudAppUrl: 'https://apps.open-design.ai',
  goUrl: 'https://go.open-design.ai',
  githubOpenDesignUrl: 'https://github.com/nexu-io/open-design',
  discordUrl: 'https://discord.com/invite/M7NnHS9gNa',
} as const;

export function isGreetingOrCapabilityPrompt(text: string): boolean {
  const trimmed = (text || '').trim();
  if (!trimmed) return false;
  if (/^\/help(?:@[a-zA-Z0-9_]+)?(?:\s|$)/i.test(trimmed)) return true;
  const cleaned = trimmed
    .replace(/^(?:@[^\s]+\s*)+/, '')
    .replace(CHANNEL_PATTERNS.odiPrefix, '')
    .trim();
  if (!cleaned) return true;
  if (CHANNEL_PATTERNS.greetingEn.test(cleaned)) {
    return true;
  }
  if (CHANNEL_PATTERNS.greetingZh.test(cleaned)) {
    return true;
  }
  if (CHANNEL_PATTERNS.helloOdi.test(trimmed)) {
    return true;
  }
  return false;
}

function safeOriginBase(publicOrigin: string): string {
  const trimmed = (publicOrigin || '').trim().replace(/\/+$/, '');
  if (/^https?:\/\/[^/\s]+/i.test(trimmed)) {
    return trimmed;
  }
  return OPENDESIGN_BRAND.cloudAppUrl;
}

/**
 * Translates internal or engineering-oriented link labels (e.g. "Open session",
 * "Open in Super Agent", "Open Conversation") into calm, product-grade labels
 * tailored for external messaging channels.
 */
export function humanizeChannelLinkLabel(
  label: string,
  url: string,
  isZh: boolean,
  opts?: { taskContext?: boolean },
): string {
  const trimmed = (label || '').trim();
  const lower = trimmed.toLowerCase();
  const copy = channelMessages(isZh);
  const taskLabel = opts?.taskContext ? copy.linkViewTask : copy.linkViewOpenDesignTasks;

  if (CHANNEL_LINK_ALIASES.taskLabels.has(lower)) {
    return taskLabel;
  }
  if (CHANNEL_LINK_ALIASES.inspectLabels.has(lower)) {
    return copy.linkViewTaskDetails;
  }
  if (lower === 'open studio') {
    return copy.linkOpenStudio;
  }
  if (lower === 'open deliverable') {
    return copy.linkViewOutput;
  }
  if (lower === CHANNEL_LINK_ALIASES.gameStudioLower) {
    return copy.linkGameStudio;
  }
  if (lower === CHANNEL_LINK_ALIASES.motionEditorLower) {
    return copy.linkMotionStudio;
  }
  if (lower === 'preview website / design' || lower === 'preview design') {
    return copy.linkPreviewDesign;
  }
  const dlImageMatch = /^download image(?:\s+#?(\d+))?$/.exec(lower);
  if (dlImageMatch) {
    return dlImageMatch[1] ? `${copy.linkDownloadImage} ${dlImageMatch[1]}` : copy.linkDownloadImage;
  }
  const dlVideoMatch = /^download video(?:\s+#?(\d+))?$/.exec(lower);
  if (dlVideoMatch) {
    return dlVideoMatch[1] ? `${copy.linkDownloadVideo} ${dlVideoMatch[1]}` : copy.linkDownloadVideo;
  }
  const dlAudioMatch = /^download audio(?:\s+#?(\d+))?$/.exec(lower);
  if (dlAudioMatch) {
    return dlAudioMatch[1] ? `${copy.linkDownloadAudio} ${dlAudioMatch[1]}` : copy.linkDownloadAudio;
  }
  if (lower.startsWith('download ')) {
    // Avoid leaking raw English "Download <very long asset title>" on localized channel cards (OPEND-8922).
    const rest = trimmed.slice('download '.length).trim();
    if (/\.(?:mp4|webm|mov)(?:$|\s)/i.test(rest) || /\bvideo\b/i.test(rest)) {
      return copy.linkDownloadVideo;
    }
    if (/\.(?:mp3|wav|m4a|ogg)(?:$|\s)/i.test(rest) || /\b(?:audio|voice|sound)\b/i.test(rest)) {
      return copy.linkDownloadAudio;
    }
    if (/\.(?:png|jpe?g|webp|gif)(?:$|\s)/i.test(rest) || /\b(?:image|poster|banner|cover|photo|illustration)\b/i.test(rest)) {
      return copy.linkDownloadImage;
    }
    const shortRest = rest.length > 12 ? `${rest.slice(0, 11)}…` : rest;
    return shortRest ? `${copy.linkDownloadPrefix} ${shortRest}` : copy.linkViewOutput;
  }
  if (!trimmed && /\/agent(?:\/|$)/i.test(url)) {
    return taskLabel;
  }
  if (!trimmed && /\/channels(?:\/|$)/i.test(url)) {
    return copy.linkManageChannels;
  }
  if (!trimmed && /\/odi(?:\/|$)/i.test(url)) {
    return copy.linkOpenOdi;
  }
  return trimmed;
}

/**
 * Builds the concise, editorial OpenDesign studio & open-source portal strip shown
 * at the bottom of welcome, guide, and deliverable cards.
 */
export function buildOpenDesignStudioPortals(
  publicOrigin: string,
  isZh: boolean,
  mergedSiteBase?: PublicBase | null,
): OutboundLinkItem[] {
  const origin = safeOriginBase(publicOrigin);
  const normalizedOrigin = (() => {
    try {
      return new URL(origin).origin;
    } catch {
      return origin;
    }
  })();
  const copy = channelMessages(isZh);
  const target = (path: string) =>
    mergedSiteBase ? publicLocation(`${origin}${path}`, mergedSiteBase, normalizedOrigin) : `${origin}${path}`;
  const portals: OutboundLinkItem[] = [
    { label: copy.portalStudio, url: target('/explore') },
    { label: copy.portalGame, url: target('/game') },
    { label: copy.portalDesign, url: target('/design') },
    { label: copy.portalMotion, url: target('/motion') },
  ];
  if (!mergedSiteBase && origin !== OPENDESIGN_BRAND.cloudAppUrl) {
    portals.push({
      label: copy.portalCloudShort,
      url: OPENDESIGN_BRAND.cloudAppUrl,
    });
  }
  portals.push({
    label: 'GitHub',
    url: OPENDESIGN_BRAND.githubOpenDesignUrl,
  });
  return portals;
}

/**
 * Subtle 2-link signature for mid-thread conversational replies so cards stay
 * unmistakably OpenDesign without feeling promotional or noisy.
 */
export function buildOpenDesignMinimalPortals(
  isZh: boolean,
  mergedSiteBase?: PublicBase | null,
): OutboundLinkItem[] {
  const copy = channelMessages(isZh);
  const cloudUrl = mergedSiteBase
    ? `${mergedSiteBase.origin}${mergedSiteBase.pagePrefix}/agent`
    : OPENDESIGN_BRAND.cloudAppUrl;
  return [
    { label: copy.portalCloudMinimal, url: cloudUrl },
    { label: 'GitHub', url: OPENDESIGN_BRAND.githubOpenDesignUrl },
  ];
}

/**
 * Deduplicates primary task/output links and appends clean OpenDesign Cloud and
 * GitHub entry buttons while respecting a tight button limit (default 3–4).
 */
export function buildOpenDesignCtaLinks(
  publicOrigin: string,
  isZh: boolean,
  primaryLinks: readonly OutboundLinkItem[],
  opts?: { includeCloud?: boolean; maxButtons?: number; mergedSiteBase?: PublicBase | null },
): OutboundLinkItem[] {
  const origin = safeOriginBase(publicOrigin);
  const copy = channelMessages(isZh);
  const maxButtons = opts?.maxButtons ?? 4;
  const out: OutboundLinkItem[] = [];
  const seen = new Set<string>();
  const add = (label: string, url: string | undefined) => {
    if (!url || !/^https?:\/\//i.test(url) || seen.has(url) || out.length >= maxButtons) return;
    seen.add(url);
    out.push({ label, url });
  };

  for (const link of primaryLinks) {
    add(link.label, link.url);
  }
  if (opts?.includeCloud !== false && !opts?.mergedSiteBase && origin !== OPENDESIGN_BRAND.cloudAppUrl) {
    add(copy.portalCloudFull, OPENDESIGN_BRAND.cloudAppUrl);
  }
  add(
    copy.portalGithub,
    OPENDESIGN_BRAND.githubOpenDesignUrl,
  );
  return out;
}

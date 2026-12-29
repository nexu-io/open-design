/**
 * Pure merged-site URL rewriter for outbound channel messages (Feishu, Discord,
 * Slack). Reuses the Personal Agent appOrigin rewriting primitives so outbound
 * cards, action links, brand portals, and inline text links point to the
 * configured merged host (e.g. `https://open-design.ai/studio/...`) while
 * leaving third-party URLs and standalone deployments untouched.
 */
import type { PublicBase } from '../../shared/public-base.ts';
import {
  rewriteAppOriginUrlForMergedSite,
  rewriteAppOriginUrlsInTextForMergedSite,
} from '../personal-agent/merged-site-urls.ts';
import type { OutboundChannelMessage, OutboundLinkItem } from './types.ts';

function rewriteOutboundLinks(
  links: readonly OutboundLinkItem[] | undefined,
  base: PublicBase,
  appOrigin: string,
): OutboundLinkItem[] | undefined {
  if (!links || links.length === 0) return links as OutboundLinkItem[] | undefined;
  let changed = false;
  const next = links.map((item) => {
    const url = rewriteAppOriginUrlForMergedSite(item.url, base, appOrigin);
    if (url === item.url) return item;
    changed = true;
    return { ...item, url };
  });
  return changed ? next : (links as OutboundLinkItem[]);
}

/**
 * Rewrites absolute `appOrigin` URLs in `message.text`, `message.links`, and
 * `message.brandPortals` to the merged host's public URLs. Returns `message`
 * unchanged when `mergedSiteBase` or `appOrigin` is unset or nothing changes.
 */
export function rewriteOutboundChannelMessageForMergedSite(
  message: OutboundChannelMessage,
  mergedSiteBase: PublicBase | null | undefined,
  appOrigin: string | null | undefined,
): OutboundChannelMessage {
  if (!mergedSiteBase || !appOrigin?.trim()) return message;
  const nextText = typeof message.text === 'string'
    ? rewriteAppOriginUrlsInTextForMergedSite(message.text, mergedSiteBase, appOrigin)
    : message.text;
  const nextLinks = rewriteOutboundLinks(message.links, mergedSiteBase, appOrigin);
  const nextPortals = rewriteOutboundLinks(message.brandPortals, mergedSiteBase, appOrigin);
  if (
    nextText === message.text
    && nextLinks === message.links
    && nextPortals === message.brandPortals
  ) {
    return message;
  }
  return {
    ...message,
    text: nextText,
    ...(nextLinks !== undefined ? { links: nextLinks } : {}),
    ...(nextPortals !== undefined ? { brandPortals: nextPortals } : {}),
  };
}

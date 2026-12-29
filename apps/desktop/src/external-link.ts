import { accessOrigin, cloud } from "./cloud.js";
import { BlockList, isIP } from "node:net";
import { studioRole } from "./project-route.js";
import { paymentUrl } from "./payment.js";

// URL parsing canonicalizes shorthand, integer and hexadecimal IPv4 addresses.
// Keep this check local: the user's browser owns DNS resolution and redirects.
// Prefix length followed by the significant network octets.
const reservedV4 = [
  [8, 0], [8, 10], [10, 100, 64], [8, 127], [16, 169, 254], [12, 172, 16],
  [24, 192, 0, 0], [24, 192, 0, 2], [24, 192, 88, 99], [16, 192, 168],
  [15, 198, 18], [24, 198, 51, 100], [24, 203, 0, 113], [3, 224],
] as const;
function publicIPv4(host: string): boolean {
  const address = host.split(".").reduce((value, octet) => (value << 8) | Number(octet), 0);
  return !reservedV4.some(([bits, a, b = 0, c = 0]) => {
    const mask = -1 << (32 - bits);
    return (address & mask) === ((a << 24) | (b << 16) | (c << 8));
  });
}

const reservedV6 = new BlockList();
const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");
reservedV6.addSubnet("2001::", 23, "ipv6");
reservedV6.addSubnet("2001:db8::", 32, "ipv6");
reservedV6.addSubnet("2002::", 16, "ipv6");
reservedV6.addSubnet("3fff::", 20, "ipv6");

function publicHost(host: string): boolean {
  if (host.startsWith("[")) {
    const address = host.slice(1, -1);
    return globalV6.check(address, "ipv6") && !reservedV6.check(address, "ipv6");
  }
  if (isIP(host) === 4) return publicIPv4(host);
  if (!host.includes(".") || host.length > 253 || /(?:^|\.)(?:localhost|local|internal|lan|home\.arpa|invalid)$/.test(host)) return false;
  return host.split(".").every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
}

// Chromium resolves dot segments before sending navigation events. Check
// the original href attribute too when a main-frame anchor is available.
function safeWebsitePath(raw: string): boolean {
  const path = raw.replace(/^(?:https?:)?\/\/[^/?#]*/i, "").split(/[?#]/, 1)[0]!;
  return !/%2f|%5c|\\|\/\/|(?:\.|%2e){2}/i.test(path);
}

function publicWebsitePage(raw: string, url: URL): boolean {
  if (url.port || url.search || !safeWebsitePath(raw)) return false;
  let route: string;
  try { route = decodeURIComponent(url.pathname).toLowerCase(); }
  catch { return false; }
  if (/[%?#\x00-\x1f\x7f]/.test(route) || /^\/(?:studio|api|auth|oauth|pricing)(?:\/|$)/.test(route)) return false;
  if (/^\/(?:zh|ja|ko|de|fr|ru|es|pt-br|it|tr)\/pricing(?:\/|$)/.test(route)) return false;
  return !/^\/cloud(?:\/|$)/.test(route) || /^\/cloud(?:\/dashboard)?\/?$/.test(route);
}

export interface BrowserTarget { url: string; billing: boolean }

export function browserTarget(raw: string): BrowserTarget | undefined {
  // Never send a rejected sign-in or billing handoff through the ordinary path.
  const billing = paymentUrl(raw);
  if (billing) return { url: billing, billing: true };
  if (raw.length > 2048 || /[\\\x00-\x20\x7f]/.test(raw) || /^https?:\/\/[^/?#]*@/i.test(raw)) return;
  const url = URL.parse(raw);
  if (!url || url.username || url.password || url.href.length > 2048) return;
  if (url.hostname === new URL(accessOrigin).hostname || /\/auth\/upgrade-handoff\/?$/i.test(url.pathname)) return;
  if (cloud !== "local" && (!/^https:\/\//i.test(raw) || !publicHost(url.hostname))) return;
  if (studioRole(raw) === "preview" && safeWebsitePath(raw)) {
    // The browser signs in independently. Only the file selector may cross.
    const file = url.pathname.endsWith("/raw") && url.searchParams.get("path");
    url.search = "";
    url.hash = "";
    if (file) url.searchParams.set("path", file);
    return { url: url.href, billing: false };
  }
  // Only sanitized project previews can leave a non-production editor.
  if (cloud !== "production") return;
  if (url.hostname === "apps.open-design.ai" || (url.hostname === "open-design.ai" && !publicWebsitePage(raw, url))) return;
  return { url: url.href, billing: false };
}

export interface LinkClick {
  href?: string;
  websiteHref?: string;
  button?: number;
  finished?: number;
}

export function matchesClick(target: BrowserTarget, click: LinkClick | undefined, activeButton: number | undefined,
  noReferrer: boolean, ambiguousAt?: number): boolean {
  if (!click) return false;
  if (target.billing) {
    // Preserve the delayed Studio billing probe and its stricter checks for
    // noreferrer links or frames sharing the same document referrer.
    if ((noReferrer && click.href !== undefined) ||
        (ambiguousAt !== undefined && click.finished !== undefined && ambiguousAt > click.finished)) {
      return click.href !== undefined && paymentUrl(click.href) === target.url;
    }
    return true;
  }
  if (click.websiteHref !== undefined && !safeWebsitePath(click.websiteHref)) return false;
  if (click.href !== undefined) return browserTarget(click.href)?.url === target.url;
  // window.open reaches the main process synchronously during dispatch.
  return activeButton !== undefined && click.button === activeButton;
}

import { BlockList, isIP } from "node:net";
import { paymentUrl } from "./payment.js";

// URL parsing canonicalizes shorthand, integer and hexadecimal IPv4 addresses.
// Keep this check local: the user's browser owns DNS resolution and redirects.
const reserved = new BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 3],
] as const) reserved.addSubnet(address, prefix);
const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");
reserved.addSubnet("2001::", 23, "ipv6");
reserved.addSubnet("2001:db8::", 32, "ipv6");
reserved.addSubnet("2002::", 16, "ipv6");
reserved.addSubnet("3fff::", 20, "ipv6");

function publicHost(host: string): boolean {
  if (host.startsWith("[")) {
    const address = host.slice(1, -1);
    return globalV6.check(address, "ipv6") && !reserved.check(address, "ipv6");
  }
  if (isIP(host) === 4) return !reserved.check(host);
  if (!host.includes(".") || host.length > 253 || /(?:^|\.)(?:localhost|local|internal|lan|home\.arpa|invalid)$/.test(host)) return false;
  return host.split(".").every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
}

export interface BrowserTarget { url: string; billing: boolean }

export function browserTarget(raw: string): BrowserTarget | undefined {
  // Never send a rejected sign-in or billing handoff through the ordinary path.
  const billing = paymentUrl(raw);
  if (billing) return { url: billing, billing: true };
  if (raw.length > 2048 || !/^https:\/\//i.test(raw) || /[\\\x00-\x20\x7f]/.test(raw) || /^https:\/\/[^/?#]*@/i.test(raw)) return;
  const url = URL.parse(raw);
  if (!url || url.username || url.password || url.href.length > 2048 || !publicHost(url.hostname) ||
      url.hostname === "open-design.ai" || url.hostname === "apps.open-design.ai") return;
  return { url: url.href, billing: false };
}

export interface LinkClick {
  href?: string;
  button: boolean;
  started: number;
  taskEnd?: number;
  finished?: number;
}

export function matchesClick(target: BrowserTarget, click: LinkClick | undefined, popupAt: number | undefined,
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
  if (click.href !== undefined) return browserTarget(click.href)?.url === target.url;
  // window.open synchronously enters the main process during dispatch.
  return click.button && popupAt !== undefined && popupAt >= click.started &&
    (click.taskEnd === undefined || popupAt < click.taskEnd);
}

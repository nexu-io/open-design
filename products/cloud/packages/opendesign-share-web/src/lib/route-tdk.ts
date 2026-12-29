import type { Locale } from "./i18n-locale-packs";
import {
  BRAND_TITLE,
  ROUTE_TDK_BY_LOCALE,
  type RouteTdk,
  type RouteTdkId,
} from "./route-tdk-locales";

export type { RouteTdk, RouteTdkId } from "./route-tdk-locales";
export { ROUTE_TDK_BY_LOCALE } from "./route-tdk-locales";

export interface MetaElementLike {
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
}

export interface HeadElementLike<
  TMeta extends MetaElementLike = MetaElementLike,
> {
  querySelector(selector: string): TMeta | null;
  appendChild(node: TMeta): unknown;
}

export interface DocumentLike<TMeta extends MetaElementLike = MetaElementLike> {
  title: string;
  head: HeadElementLike<TMeta> | null;
  createElement(tagName: "meta"): TMeta;
}

export const DEFAULT_CLOUD_TDK: RouteTdk = ROUTE_TDK_BY_LOCALE["en-US"].default;

const EXACT_ROUTE_ID: Record<string, RouteTdkId> = {
  "/docs": "docs",
  "/terms": "terms",
  "/privacy": "privacy",
  "/reset": "reset",
  "/pricing/embed": "pricingEmbed",
  "/forgot-password": "forgotPassword",
  "/register": "register",
  "/verify-email": "verifyEmail",
  "/reset-password": "resetPassword",
  "/cli/activate": "cliActivate",
  "/dashboard": "dashboard",
  "/api-keys": "apiKeys",
  "/team": "team",
  "/usage-records": "usageRecords",
  "/billing-records": "billingRecords",
  "/settings": "settings",
  "/account": "account",
  "/workspace/models": "workspaceModels",
  "/usage": "usageGuide",
  "/wallet": "wallet",
  "/wallet/recovery": "walletRecovery",
};

function normalizeCloudPathname(rawPathname: string): string {
  const withoutOrigin = rawPathname.trim() || "/";
  const withLeadingSlash = withoutOrigin.startsWith("/")
    ? withoutOrigin
    : `/${withoutOrigin}`;
  const withoutBase = withLeadingSlash.replace(
    /^\/(?:cloud|amr)(?=\/|$)/iu,
    "",
  );
  const collapsed = withoutBase.replace(/\/+$/u, "");
  return (collapsed || "/").toLowerCase();
}

export function resolveRouteTdkId(pathname: string, search = ""): RouteTdkId {
  const normalized = normalizeCloudPathname(pathname);

  if (normalized === "/login") {
    const mode = new URLSearchParams(search).get("mode")?.trim().toLowerCase();
    return mode === "forgot" ? "forgotPassword" : "login";
  }

  const exact = EXACT_ROUTE_ID[normalized];
  if (exact) return exact;

  if (/^\/artifact(?:\/.*)?$/u.test(normalized)) {
    return "artifact";
  }
  if (/^\/r\/[^/]+$/u.test(normalized)) {
    return "reset";
  }
  if (/^\/reset-password\/[^/]+$/u.test(normalized)) {
    return "resetPassword";
  }
  if (/^\/workspace-invites\/continuations\/[^/]+$/u.test(normalized)) {
    return "workspaceInviteContinuation";
  }
  if (/^\/workspace-invites\/[^/]+$/u.test(normalized)) {
    return "workspaceInvite";
  }
  if (/^\/billing-records\/operations\/[^/]+$/u.test(normalized)) {
    return "billingOperation";
  }

  return "default";
}

function getLocaleCatalog(locale: Locale = "en-US") {
  return ROUTE_TDK_BY_LOCALE[locale] ?? ROUTE_TDK_BY_LOCALE["en-US"];
}

export function formatSharedArtifactTitle(
  artifactName?: string | null,
  locale: Locale = "en-US",
): string {
  const trimmed = artifactName?.trim();
  return trimmed
    ? `${trimmed} | ${BRAND_TITLE}`
    : getLocaleCatalog(locale).artifact.title;
}

export function resolveSharedArtifactTdk(
  artifactName?: string | null,
  locale: Locale = "en-US",
): RouteTdk {
  return {
    ...getLocaleCatalog(locale).artifact,
    title: formatSharedArtifactTitle(artifactName, locale),
  };
}

export function resolveRouteTdk(
  pathname: string,
  search = "",
  locale: Locale = "en-US",
): RouteTdk {
  const id = resolveRouteTdkId(pathname, search);
  return getLocaleCatalog(locale)[id];
}

function upsertMetaTag<TMeta extends MetaElementLike>(
  doc: DocumentLike<TMeta>,
  name: "description" | "keywords",
  content: string,
) {
  if (!doc.head) return;
  let element = doc.head.querySelector(`meta[name="${name}"]`);
  if (!element) {
    element = doc.createElement("meta");
    element.setAttribute("name", name);
    doc.head.appendChild(element);
  }
  element.setAttribute("content", content);
}

export function applyDocumentTdk<TMeta extends MetaElementLike>(
  tdk: RouteTdk,
  doc?: DocumentLike<TMeta>,
) {
  if (doc) {
    doc.title = tdk.title;
    upsertMetaTag(doc, "description", tdk.description);
    upsertMetaTag(doc, "keywords", tdk.keywords);
    return;
  }
  if (typeof document === "undefined") return;
  document.title = tdk.title;
  upsertMetaTag<Element>(document, "description", tdk.description);
  upsertMetaTag<Element>(document, "keywords", tdk.keywords);
}

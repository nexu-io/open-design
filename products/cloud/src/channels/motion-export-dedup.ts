import { LEGACY_API_PREFIX } from '../../shared/api-paths.ts';
import { assetMediaUrl } from '../../shared/asset-library.ts';
import type { ChannelArtifactSummary, OutboundLinkItem } from './types.ts';

const INTERNAL_WORKSPACE_FILE_CONTENT_RE = /\/(?:motion-api|cloud-api|api)\/super-agent\/file-content(?:[?#]|$)/i;
const CLOUD_ASSETS_FILE_PATH_RE = /^\/cloud-api\/assets\/([a-zA-Z0-9_-]+)\/versions\/([a-zA-Z0-9_-]+)\/(?:file|media)$/i;
const IMAGE_EXTENSION_RE = /\.(?:png|jpe?g|webp|gif|bmp|tiff?|heic)(?:[?#]|$)/i;

export type MotionExportDedupLike = {
  kind: string;
  projectId?: string;
};

/**
 * Keeps only the latest `motion-export` artifact per `projectId` (last occurrence in array order)
 * so earlier self-test or preview renders are never delivered alongside the final export.
 * Exports without a `projectId`, exports from distinct `projectId`s, and all non-export artifacts
 * are preserved in their original relative order.
 */
export function deduplicateMotionExportArtifacts<T extends MotionExportDedupLike>(
  artifacts: readonly T[],
): T[] {
  const lastMotionExportIndexByProject = new Map<string, number>();
  for (let i = 0; i < artifacts.length; i += 1) {
    const art = artifacts[i];
    const projectId = art?.projectId?.trim();
    if (art?.kind === 'motion-export' && projectId) {
      lastMotionExportIndexByProject.set(projectId, i);
    }
  }
  if (lastMotionExportIndexByProject.size === 0) {
    return [...artifacts];
  }
  return artifacts.filter((art, idx) => {
    const projectId = art.projectId?.trim();
    if (art.kind !== 'motion-export' || !projectId) return true;
    return lastMotionExportIndexByProject.get(projectId) === idx;
  });
}

export function absoluteUrl(raw: string | undefined, publicOrigin: string, previewOrigin?: string): string | undefined {
  if (!raw) return undefined;
  if (/^https?:\/\//i.test(raw)) return raw;
  if (/^[/\\]{2}/.test(raw)) return undefined;
  const base = raw.startsWith('/design-preview/') || raw.startsWith('/share/')
    ? (previewOrigin || publicOrigin)
    : publicOrigin;
  try {
    return new URL(raw, base).toString();
  } catch {
    // fail-open: invalid relative URL degrades to undefined
    return undefined;
  }
}

export function isInternalWorkspaceFileContentUrl(url: string | undefined): boolean {
  return Boolean(url && INTERNAL_WORKSPACE_FILE_CONTENT_RE.test(url));
}

export function canonicalizeLibraryAssetUrl(rawUrl: string | undefined, publicOrigin: string): string | undefined {
  if (!rawUrl) return undefined;
  let expectedOrigin: string | null = null;
  try {
    expectedOrigin = new URL(publicOrigin).origin;
  } catch {
    expectedOrigin = null;
  }
  const isRelative = /^\/(?![/\\])/.test(rawUrl);
  const baseOrigin = expectedOrigin ?? 'http://localhost';
  try {
    const parsed = new URL(rawUrl, baseOrigin);
    if (isRelative) {
      if (parsed.origin !== baseOrigin) return rawUrl;
    } else if (!expectedOrigin || parsed.origin !== expectedOrigin) {
      return rawUrl;
    }
    const match = CLOUD_ASSETS_FILE_PATH_RE.exec(parsed.pathname);
    if (!match) return rawUrl;
    const nextPath = `${LEGACY_API_PREFIX}/assets/${match[1]}/versions/${match[2]}/file`;
    return isRelative
      ? `${nextPath}${parsed.search}${parsed.hash}`
      : `${parsed.origin}${nextPath}${parsed.search}${parsed.hash}`;
  } catch {
    // fail-open: preserve unparseable URL candidates for downstream validation
    return rawUrl;
  }
}

export function isImageFileArtifact(artifact: ChannelArtifactSummary): boolean {
  if (/^image\/(?!svg\+xml)/i.test(artifact.mimeType ?? '')) return true;
  for (const candidate of [artifact.filePath, artifact.downloadUrl, artifact.previewUrl, artifact.url]) {
    if (candidate && IMAGE_EXTENSION_RE.test(candidate)) return true;
  }
  return false;
}

export function disambiguateRepeatedLinkLabels(links: readonly OutboundLinkItem[]): OutboundLinkItem[] {
  const totals = new Map<string, number>();
  for (const link of links) {
    totals.set(link.label, (totals.get(link.label) ?? 0) + 1);
  }
  const seen = new Map<string, number>();
  return links.map((link) => {
    const total = totals.get(link.label) ?? 0;
    if (total <= 1) return link;
    const next = (seen.get(link.label) ?? 0) + 1;
    seen.set(link.label, next);
    return { ...link, label: `${link.label} ${next}` };
  });
}

export function collectArtifactUrls(
  art: ChannelArtifactSummary,
  publicOrigin: string,
  previewOrigin?: string,
): string[] {
  const urls: string[] = [];
  for (const candidate of [art.downloadUrl, art.previewUrl, art.url]) {
    const normalized = canonicalizeLibraryAssetUrl(candidate, publicOrigin);
    const abs = absoluteUrl(normalized, publicOrigin, previewOrigin);
    if (abs) urls.push(abs);
  }
  if (art.assetId && art.versionId) {
    const libAbs = absoluteUrl(
      `${assetMediaUrl(art.assetId, art.versionId)}?download=1`,
      publicOrigin,
      previewOrigin,
    );
    if (libAbs) urls.push(libAbs);
  }
  return urls;
}

export function buildArtifactLinkIndex(
  rawArtifacts: readonly ChannelArtifactSummary[],
  keptArtifacts: readonly ChannelArtifactSummary[],
  publicOrigin: string,
  previewOrigin?: string,
): {
  artifactKindByUrl: Map<string, string>;
  supersededExportUrls: Set<string>;
} {
  const keptSet = new Set(keptArtifacts);
  const artifactKindByUrl = new Map<string, string>();
  for (const art of keptArtifacts) {
    for (const abs of collectArtifactUrls(art, publicOrigin, previewOrigin)) {
      artifactKindByUrl.set(abs, art.kind);
    }
  }
  const supersededExportUrls = new Set<string>();
  for (const art of rawArtifacts) {
    if (keptSet.has(art)) continue;
    for (const abs of collectArtifactUrls(art, publicOrigin, previewOrigin)) {
      if (!artifactKindByUrl.has(abs)) supersededExportUrls.add(abs);
    }
  }
  return { artifactKindByUrl, supersededExportUrls };
}

export type CatalogPageEnvelopeLike = {
  warning?: unknown;
  catalogVersion?: unknown;
  total?: unknown;
  catalogReady?: unknown;
};

export function hasValidCatalogPageEnvelope(page: CatalogPageEnvelopeLike | null | undefined): boolean {
  return Boolean(page && typeof page === 'object')
    && (page!.warning == null || typeof page!.warning === 'string')
    && (page!.catalogVersion == null || typeof page!.catalogVersion === 'string')
    && (page!.total == null || (typeof page!.total === 'number' && Number.isFinite(page!.total) && page!.total >= 0))
    && (page!.catalogReady == null || typeof page!.catalogReady === 'boolean');
}

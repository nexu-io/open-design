import { useEffect, useRef, useState } from 'react';
import type { SocialTemplateCard, SocialTemplatePage } from '../../../shared/social-templates';
import { hasValidCatalogPageEnvelope } from '../../../shared/catalog-page-envelope';
import { readSwrCache, writeSwrCache } from '../motion/swrCache';
import { motionApi } from '../motion/useWorkspace';

export type SocialTemplatesSnapshot = {
  items: SocialTemplateCard[];
  catalogVersion?: string;
  catalogReady?: boolean;
  warning?: string;
  partial?: boolean;
};

function socialTemplatesCacheKey(locale: string): string {
  return `social-templates:${locale}`;
}

function validSocialTemplateItems(items: SocialTemplateCard[] | undefined): boolean {
  return Array.isArray(items) && items.every(item =>
    typeof item?.id === 'string'
    && typeof item.title === 'string'
    && typeof item.tagline === 'string'
    && typeof item.summary === 'string'
    && typeof item.coverUrl === 'string'
    && typeof item.aspectRatio === 'string'
    && Array.isArray(item.tags) && item.tags.every(tag => typeof tag === 'string')
    && Boolean(item.inputForm && typeof item.inputForm.ctaLabel === 'string' && Array.isArray(item.inputForm.fields)),
  );
}

function validSocialTemplatePage(
  page: {
    items?: SocialTemplateCard[];
    warning?: unknown;
    catalogVersion?: unknown;
    total?: unknown;
    catalogReady?: unknown;
  } | null | undefined,
): boolean {
  return hasValidCatalogPageEnvelope(page) && validSocialTemplateItems(page?.items);
}

export function readCachedSocialTemplates(locale: string): SocialTemplatesSnapshot | null {
  const cached = readSwrCache<SocialTemplatesSnapshot>('public', socialTemplatesCacheKey(locale));
  if (!cached || !validSocialTemplatePage(cached) || cached.catalogReady === false || cached.partial) return null;
  return cached;
}

function writeCachedSocialTemplates(locale: string, snapshot: SocialTemplatesSnapshot): void {
  writeSwrCache('public', socialTemplatesCacheKey(locale), snapshot);
}

export class SocialTemplateCatalogNotReady extends Error {
  constructor(readonly page: SocialTemplatePage) {
    super('Social templates are warming up.');
  }
}

export async function loadSocialTemplates(
  locale: string,
  signal: AbortSignal,
  onFirstPage?: (page: SocialTemplatePage) => void,
  { firstPageSize = 24, firstPageOnly = false } = {},
): Promise<SocialTemplatesSnapshot> {
  const items = new Map<string, SocialTemplateCard>();
  let offset = 0;
  let version: string | undefined;
  while (true) {
    const query = new URLSearchParams({
      limit: String(offset === 0 ? firstPageSize : 60),
      offset: String(offset),
      locale,
    });
    const page = await motionApi<SocialTemplatePage>(`/social-templates?${query}`, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
    });
    signal.throwIfAborted();
    if (!validSocialTemplatePage(page)) throw new Error('Invalid social template catalogue');
    if (page.catalogReady === false) throw new SocialTemplateCatalogNotReady({ ...page, catalogReady: false });
    if (offset === 0) version = page.catalogVersion;
    else if (version !== page.catalogVersion) throw new Error('Social template catalogue changed mid-load');
    for (const item of page.items) items.set(item.id, item);
    if (page.next == null) {
      if (typeof page.total === 'number' && items.size !== page.total) {
        throw new Error('Incomplete social template catalogue');
      }
      const snapshot: SocialTemplatesSnapshot = {
        items: [...items.values()],
        catalogVersion: page.catalogVersion,
        catalogReady: true,
        warning: page.warning,
      };
      writeCachedSocialTemplates(locale, snapshot);
      return snapshot;
    }
    if (offset === 0) {
      onFirstPage?.(page);
      if (firstPageOnly) {
        return {
          items: [...items.values()],
          catalogVersion: page.catalogVersion,
          catalogReady: true,
          warning: page.warning,
          partial: true,
        };
      }
    }
    if (!Number.isSafeInteger(page.next) || page.next <= offset) throw new Error('Invalid social template cursor');
    offset = page.next;
  }
}

export function useSocialTemplates(
  locale: string,
  enabled = true,
  { showFirstPage = false, firstPageOnly = false, firstPageSize = 24 } = {},
) {
  const [loaded, setLoaded] = useState<{
    locale: string;
    items: SocialTemplateCard[];
    catalogVersion?: string;
    fromCache?: boolean;
    partial?: boolean;
  } | null>(() => {
    const cached = readCachedSocialTemplates(locale);
    return cached ? { locale, items: cached.items, catalogVersion: cached.catalogVersion, fromCache: true } : null;
  });
  const cachedNow = loaded?.locale === locale ? null : readCachedSocialTemplates(locale);
  const catalog = loaded?.locale === locale ? loaded.items : cachedNow?.items ?? null;
  const freshLoaded = Boolean(
    loaded?.locale === locale
    && !loaded.fromCache
    && (!loaded.partial || firstPageOnly),
  );
  const [first, setFirst] = useState<{ locale: string; page: SocialTemplatePage } | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const recovering = useRef<string | null>(null);
  const hasVisibleCatalog = useRef(Boolean(catalog));
  hasVisibleCatalog.current = Boolean(catalog);

  useEffect(() => {
    if (!enabled || freshLoaded) return;
    const controller = new AbortController();
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const key = socialTemplatesCacheKey(locale);

    async function load() {
      try {
        const result = await loadSocialTemplates(
          locale,
          controller.signal,
          showFirstPage && !hasVisibleCatalog.current ? page => setFirst({ locale, page }) : undefined,
          { firstPageOnly, firstPageSize },
        );
        if (!controller.signal.aborted) {
          recovering.current = null;
          setLoaded(previous => {
            if (
              result.partial
              && previous?.locale === locale
              && !previous.partial
              && previous.catalogVersion !== undefined
              && previous.catalogVersion === result.catalogVersion
            ) {
              return { ...previous, fromCache: false };
            }
            return {
              locale,
              items: result.items,
              catalogVersion: result.catalogVersion,
              fromCache: false,
              partial: result.partial,
            };
          });
          setFailed(false);
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof SocialTemplateCatalogNotReady) {
          recovering.current = key;
          if (showFirstPage && !hasVisibleCatalog.current) {
            setFirst(previous =>
              error.page.offset > 0 && previous?.locale === locale
                ? { ...previous, page: { ...previous.page, catalogReady: false } }
                : { locale, page: error.page },
            );
          }
        }
        if (!hasVisibleCatalog.current || recovering.current === key) setFailed(true);
        if (recovering.current === key) retryTimer = setTimeout(load, 5000);
      }
    }

    setFailed(false);
    void load();
    return () => {
      controller.abort();
      clearTimeout(retryTimer);
    };
  }, [locale, enabled, attempt, freshLoaded, showFirstPage, firstPageOnly, firstPageSize]);

  return {
    catalog,
    firstPage: first?.locale === locale ? first.page : null,
    failed,
    retry: () => setAttempt(value => value + 1),
  };
}

import { useState, useEffect, useMemo } from "react";
import type { RegistryItem } from "@hyperframes/core/registry";
import {
  BLOCK_CATEGORIES,
  type BlockCategory,
  resolveBlockCategory,
} from "../utils/blockCategories";
import { studioApiFetch } from "../utils/studioApiFetch";
import { useI18n } from "../i18n/I18n";

type CatalogItem = RegistryItem & {
  category: BlockCategory;
  compositionFile?: string;
};

let catalogCache: CatalogItem[] | null = null;
let catalogRequest: Promise<CatalogItem[]> | null = null;

function loadCatalog(): Promise<CatalogItem[]> {
  catalogRequest ??= studioApiFetch("/api/registry/blocks")
    .then((response) => {
      if (!response.ok) throw new Error("Failed to load catalog");
      return response.json() as Promise<RegistryItem[] | { blocks: RegistryItem[] }>;
    })
    .then((body) => {
      const items = Array.isArray(body) ? body : body.blocks;
      catalogCache = items
        .map((item) => ({ ...item, category: resolveBlockCategory(item.tags) }))
        .sort((a, b) => {
          const aIndex = BLOCK_CATEGORIES.findIndex((category) => category.id === a.category);
          const bIndex = BLOCK_CATEGORIES.findIndex((category) => category.id === b.category);
          return (aIndex === -1 ? 99 : aIndex) - (bIndex === -1 ? 99 : bIndex);
        });
      return catalogCache;
    })
    .catch((error: unknown) => {
      catalogRequest = null;
      throw error;
    });
  return catalogRequest;
}

export function cachedMotionComponent(name: string) {
  return catalogCache?.find(item => item.name === name && item.compositionFile);
}

export function useBlockCatalog() {
  const { t } = useI18n();
  const [blocks, setBlocks] = useState<CatalogItem[]>(() => catalogCache ?? []);
  const [loading, setLoading] = useState(catalogCache === null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<BlockCategory | null>(null);

  // fallow-ignore-next-line complexity
  useEffect(() => {
    if (catalogCache) return;
    let cancelled = false;
    (async () => {
      try {
        const items = await loadCatalog();
        if (cancelled) return;
        setBlocks(items);
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Failed to load catalog");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const filteredBlocks = useMemo(() => {
    let result = blocks;
    if (category) {
      result = result.filter((b) => b.category === category);
    }
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      const matchingCategories = new Set(
        BLOCK_CATEGORIES.filter((item) =>
          [item.id, item.label, t(item.label)].some((label) => label.toLowerCase().includes(q)),
        ).map((item) => item.id),
      );
      result = result.filter(
        (b) =>
          b.title.toLowerCase().includes(q) ||
          b.description.toLowerCase().includes(q) ||
          b.category.toLowerCase().includes(q) ||
          matchingCategories.has(b.category) ||
          b.tags?.some((tag) => tag.toLowerCase().includes(q)),
      );
    }
    return result;
  }, [blocks, category, search, t]);

  return {
    blocks,
    loading,
    error,
    search,
    setSearch,
    category,
    setCategory,
    filteredBlocks,
  };
}

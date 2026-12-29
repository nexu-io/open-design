import { isCloud } from '@/api/cloud';
import { productMediaUrl } from '../../api/transport';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { AssetItem, ProjectMetadata } from '@shared/types';
import { api } from '../../api/client';
import { FEATURED_CANVAS_CASES } from '../../data/featuredCases';
import { useAppStore } from '../../store/useAppStore';

const defaultCovers = [
  '/stills/project-studio.webp',
  '/stills/project-film.webp',
  '/stills/project-storyboard.webp',
];

export function defaultProjectCover(index: number) {
  return defaultCovers[index % defaultCovers.length];
}

type CoverImages = { generated?: AssetItem; other?: AssetItem };

function mergeCoverAssets(prev: Map<string, CoverImages>, assets: readonly AssetItem[]): Map<string, CoverImages> {
  if (!assets.length) return prev;
  const next = new Map(prev);
  for (const asset of assets) {
    if (asset.kind !== 'image') continue;
    const entry = { ...(next.get(asset.projectId) ?? {}) };
    const key = asset.source === 'generated' ? 'generated' : 'other';
    if (!entry[key] || asset.createdAt < entry[key].createdAt) entry[key] = asset;
    next.set(asset.projectId, entry);
  }
  return next;
}

const COVER_BATCH_SIZE = 100;

export function useProjectCovers(
  projects: ProjectMetadata[],
  targetProjects?: readonly ProjectMetadata[],
) {
  const [images, setImages] = useState(new Map<string, CoverImages>());
  const fetchedIdsRef = useRef(new Set<string>());
  const templates = useAppStore(s => s.templates);
  const cloud = isCloud();

  const targetIdsKey = useMemo(() => {
    if (!cloud) return '';
    const source = targetProjects ?? projects;
    const unique = [...new Set(source.map(p => p.id).filter(Boolean))].sort();
    return unique.join(',');
  }, [cloud, projects, targetProjects]);

  useEffect(() => {
    let active = true;
    if (!cloud) {
      // Desktop / standalone mode: fetch image metadata once for all local projects.
      void api.listAssets(undefined, 'image').then(assets => {
        if (!active) return;
        setImages(prev => mergeCoverAssets(prev, assets));
      }).catch(() => { /* Saved covers and template artwork are still available offline. */ });
      return () => { active = false; };
    }

    if (!targetIdsKey) return undefined;
    const requested = targetIdsKey.split(',').filter(Boolean);
    const missing = requested.filter(id => !fetchedIdsRef.current.has(id));
    if (!missing.length) return undefined;

    let settled = false;
    for (const id of missing) fetchedIdsRef.current.add(id);
    const chunks: string[][] = [];
    for (let i = 0; i < missing.length; i += COVER_BATCH_SIZE) {
      chunks.push(missing.slice(i, i + COVER_BATCH_SIZE));
    }

    void Promise.all(
      chunks.map(chunk => api.listAssets(undefined, 'image', { projectIds: chunk, coversOnly: true })),
    ).then(batches => {
      if (!active) return;
      settled = true;
      const merged = batches.flat();
      if (merged.length > 0) {
        setImages(prev => mergeCoverAssets(prev, merged));
      }
    }).catch(() => {
      for (const id of missing) fetchedIdsRef.current.delete(id);
    });

    return () => {
      active = false;
      if (!settled) {
        for (const id of missing) fetchedIdsRef.current.delete(id);
      }
    };
  }, [cloud, targetIdsKey]);

  return useMemo(() => {
    const covers = new Map<string, string[]>();
    // Allocate placeholders before filtering so search and sort don't change a project's cover.
    let nextPlaceholder = 0;
    const ordered = [...projects].sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? '') || (a.id ?? '').localeCompare(b.id ?? ''));
    for (const project of ordered) {
      const { generated, other } = images.get(project.id) ?? {};
      const saved = project.coverAssetPath;
      const source = templates.find(t => t.id === project.sourceTemplateId);
      // Older projects may have only the template title, sometimes without the genre suffix.
      const title = project.name.split(' · ')[0].replaceAll('’', "'");
      const template = FEATURED_CANVAS_CASES.find(item => project.sourceTemplateId
        ? item.serverTemplateId === project.sourceTemplateId
        : [item.titleZh, item.titleEn].some(name => name.split(' · ')[0] === title)
          || project.description?.includes(`《${item.titleZh}》`));
      const candidates = [
        generated && api.getAssetFileUrl(project.id, generated),
        saved && api.getAssetFileUrl(project.id, saved),
        other && api.getAssetFileUrl(project.id, other),
        source?.coverImageUrl,
        template?.coverImage,
      ].filter((url): url is string => !!url);
      const placeholder = defaultProjectCover(nextPlaceholder);
      if (!candidates.length) nextPlaceholder++;
      covers.set(project.id, [...new Set([...candidates, placeholder])]);
    }
    return covers;
  }, [projects, images, templates]);
}

export function ProjectCover({
  sources,
  loading = 'lazy',
}: {
  sources: string[];
  loading?: 'lazy' | 'eager';
}) {
  const [failed, setFailed] = useState<string[]>([]);
  const src = sources.find(url => !failed.includes(url));
  if (!src) return null;
  const template = FEATURED_CANVAS_CASES.find(item => item.coverImage === src);
  return (
    <img key={src} src={productMediaUrl(src)} alt="" loading={loading} decoding="async"
      style={{ objectPosition: template?.coverPosition }}
      onError={() => setFailed(previous => [...previous, src])} />
  );
}

import type { Modality } from '../../../shared/gateway';
import type { CreativeStudio } from '../../../shared/studio-catalog';

export const WORKSPACE_STUDIO_ICONS: Partial<Record<string, string>> = {
  ads: 'ads-studio-line',
  motion: 'film-ai-line',
  design: 'pencil-ruler-2-line',
  tv: 'clapperboard-line',
};

/** Same studios, same order as the cloud sidebar. Design Studio stays routable but is not listed yet. */
export const SIDEBAR_STUDIO_ORDER: readonly string[] = [
  'ads',
  'tv',
  'motion',
  'game',
  'cinema',
  'shorts',
  'marketing',
  'explainer',
];

export const SIDEBAR_STUDIO_LABELS: Partial<Record<string, string>> = {
  ads: 'Marketing & Ads',
  tv: 'Film & Drama',
  motion: 'Motion Studio',
  design: 'Design Studio',
  game: 'Game Studio',
};

export const WORKSPACE_SIDEBAR_MEDIA_ORDER: readonly Modality[] = ['video', 'image', 'audio'];

export const SIDEBAR_MODALITY_ICONS: Record<Modality, string> = {
  image: 'image-line',
  video: 'film-line',
  audio: 'voiceprint-line',
};

export function cachedMenuLoader<T>(importer: () => Promise<{ default: T }>) {
  let pending: Promise<{ default: T }> | null = null;
  return () => {
    if (!pending) {
      pending = importer().catch(error => {
        pending = null;
        throw error;
      });
    }
    return pending;
  };
}

export type WorkspaceStudioEntry = { kind: 'studio'; studio: CreativeStudio } | { kind: 'short-drama' };

export function buildWorkspaceStudioEntries(
  workspacePrimaryStudios: readonly CreativeStudio[],
  includeShortDrama: boolean,
): WorkspaceStudioEntry[] {
  const entries: WorkspaceStudioEntry[] = [];
  const adsStudio = workspacePrimaryStudios.find(studio => studio.id === 'ads');
  if (adsStudio) entries.push({ kind: 'studio', studio: adsStudio });
  if (includeShortDrama) entries.push({ kind: 'short-drama' });
  for (const studio of workspacePrimaryStudios) {
    if (studio.id !== 'ads') entries.push({ kind: 'studio', studio });
  }
  return entries;
}

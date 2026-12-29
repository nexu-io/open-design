import { useEffect, useMemo, useState } from 'react';
import type { SuperAgentArtifact } from '../../../shared/super-agent';
import { isTvStudioArtifact } from '../../../shared/tv-studio-host';
import type { Translate } from '../i18n/I18n';

const PRIMARY_PROJECT_ARTIFACT_KINDS = new Set<SuperAgentArtifact['kind']>([
  'game-project',
  'design-project',
  'motion-project',
]);

export function isTvDeliverableArtifact(
  artifact?: Partial<Pick<SuperAgentArtifact, 'kind' | 'url'>> | null,
): boolean {
  return isTvStudioArtifact(artifact);
}

/**
 * Normalizes a deliverable or chat title before interpolating into quoted or
 * bracketed follow-up placeholders (e.g. `《{title}》` or `"{title}"`) so
 * titles like `《剑冢雨》文字分镜与素材交付单` never render double brackets.
 */
export function formatPlaceholderTitle(raw: string | undefined, maxLength = 18): string {
  let label = (raw || '').split('·')[0].trim();
  if (!label) return '';
  label = label
    .replace(/^[《「『“"«](.*)[》」』”"»]$/, '$1')
    .replace(/^《([^《》]+)》\s*(.+)$/, '$1 $2')
    .replace(/[《》]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!label) return '';
  return label.length > maxLength ? `${label.slice(0, maxLength)}…` : label;
}

/**
 * Selects the primary deliverable for follow-up composer copy.
 * Prioritizes primary project deliverables (including TV Studio canvas/interactive
 * artifacts) over supporting generated media, falling back to media/other
 * deliverables when no primary project exists.
 */
export function selectPrimaryDeliverableArtifact(
  artifacts: readonly SuperAgentArtifact[],
): SuperAgentArtifact | undefined {
  for (let i = artifacts.length - 1; i >= 0; i -= 1) {
    if (PRIMARY_PROJECT_ARTIFACT_KINDS.has(artifacts[i].kind) || isTvDeliverableArtifact(artifacts[i])) {
      return artifacts[i];
    }
  }
  for (let i = artifacts.length - 1; i >= 0; i -= 1) {
    const kind = artifacts[i].kind;
    if (kind !== 'workspace-file' && kind !== 'web' && kind !== 'model-catalog') {
      return artifacts[i];
    }
  }
  return undefined;
}

export function getFollowUpPlaceholders(modeId: string | null | undefined, t: Translate): string[] {
  if (modeId === 'tv') {
    return [
      t('Refine character look, shot pacing, or camera movement…'),
      t('Swap voiceover tone, dialogue lines, or background music…'),
      t('Adjust a single shot or quote the next production stage…'),
    ];
  }
  if (modeId === 'design') {
    return [
      t('Find reference visuals or color palettes for this design…'),
      t('Switch this page to dark mode…'),
      t('Add mobile responsiveness and micro-interactions…'),
      t('Refine typography hierarchy and button contrast…'),
    ];
  }
  if (modeId === 'motion') {
    return [
      t('Speed up the intro transition with snappier easing…'),
      t('Swap the soundtrack and adjust caption timing…'),
      t('Adapt the ending scene to vertical 9:16…'),
    ];
  }
  if (modeId === 'game') {
    return [
      t('Add level difficulty progression and combo effects…'),
      t('Tighten player controls and collision feedback…'),
      t('Add sound effects and a victory summary modal…'),
    ];
  }
  return [
    t('Describe your next refinement or iteration…'),
    t('Try a different visual style or palette…'),
    t('Polish copy, layout details, or export format…'),
  ];
}

export function useRotatingFollowUpPlaceholder(params: {
  active: boolean;
  chatId: string | undefined;
  isRunning: boolean;
  modeId: string | null | undefined;
  t: Translate;
}): string | undefined {
  const { active, chatId, isRunning, modeId, t } = params;
  const placeholders = useMemo(() => getFollowUpPlaceholders(modeId, t), [modeId, t]);
  const [index, setIndex] = useState(0);
  useEffect(() => {
    setIndex(0);
  }, [chatId, modeId]);
  useEffect(() => {
    if (!active || !chatId || isRunning || placeholders.length <= 1) return;
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return;
    const timer = window.setInterval(() => {
      setIndex(prev => (prev + 1) % placeholders.length);
    }, 6000);
    return () => window.clearInterval(timer);
  }, [active, chatId, isRunning, placeholders.length]);
  return placeholders.length > 0 ? placeholders[index % placeholders.length] : undefined;
}

export function resolveChatFollowUpPlaceholder(params: {
  activeMode: boolean;
  artifacts: readonly SuperAgentArtifact[];
  chatTitle: string | undefined;
  rotatingPlaceholder: string | undefined;
  t: Translate;
}): string | undefined {
  const { activeMode, artifacts, chatTitle, rotatingPlaceholder, t } = params;
  if (!activeMode) {
    const primaryDeliverable = selectPrimaryDeliverableArtifact(artifacts);
    if (primaryDeliverable) {
      const shortTitle = formatPlaceholderTitle(primaryDeliverable.title || chatTitle);
      if (shortTitle) {
        if (primaryDeliverable.kind === 'game-project') {
          return t('Continue tuning "{title}" — adjust controls, visuals, levels, or difficulty…', { title: shortTitle });
        }
        if (isTvDeliverableArtifact(primaryDeliverable)) {
          return t('Continue tuning "{title}" — adjust shots, character consistency, dialogue, or pacing…', { title: shortTitle });
        }
        return t('Describe changes for "{title}", or ask a follow-up…', { title: shortTitle });
      }
    }
  }
  return rotatingPlaceholder;
}

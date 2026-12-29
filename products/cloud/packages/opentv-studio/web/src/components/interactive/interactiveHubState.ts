/**
 * Pure loading/hero state derivation for InteractiveHubView (OPEND-8521).
 * Prevents CLS layout jumps and hero CTA bait-and-switch while GET /interactive/stories is in flight.
 */

export interface InteractiveHubStoriesState {
  readonly storiesLoading: boolean;
  readonly showMyStoriesSection: boolean;
  readonly showResumeSkeleton: boolean;
  readonly featuredCtaVariant: 'primary' | 'secondary';
}

export function deriveInteractiveHubStoriesState(
  stories: readonly unknown[] | undefined,
  loadError: boolean,
): InteractiveHubStoriesState {
  const storiesLoading = stories === undefined && !loadError;
  const hasStories = Array.isArray(stories) && stories.length > 0;
  return {
    storiesLoading,
    showMyStoriesSection: storiesLoading || loadError || hasStories,
    showResumeSkeleton: storiesLoading,
    // Keep featured CTA secondary while loading so it never flashes primary black then flips to secondary.
    featuredCtaVariant: storiesLoading || hasStories ? 'secondary' : 'primary',
  };
}

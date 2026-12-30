import type { ShowcaseTabGlideState } from '../components/useShowcaseTabGlide';

export function ShowcaseTabGlide({ pill }: { pill: ShowcaseTabGlideState | null }) {
  return pill && (
    <span
      className="om-sa-showcase-tab-glide"
      data-featured={pill.featured || undefined}
      data-instant={pill.instant || undefined}
      aria-hidden="true"
      style={{
        transform: `translate3d(${pill.x}px, ${pill.y}px, 0)`,
        width: `${pill.width}px`,
        height: `${pill.height}px`,
      }}
    />
  );
}

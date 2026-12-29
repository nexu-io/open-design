type MotionScene = 'explain' | 'launch' | 'social' | 'logo' | 'type';

/**
 * Minimal architectural line-and-accent glyphs for Motion Studio.
 * Matches Design Studio's 24x24 / 1.6px optical stroke language: monochrome at rest
 * and highlighting a single balanced focal element via `--scene-icon-accent` when selected.
 */
export function MotionSceneIcon({ scene }: { scene: MotionScene }) {
  const accent = 'var(--scene-icon-accent, currentColor)';
  return (
    <svg
      width="100%"
      height="100%"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {scene === 'explain' && (
        <>
          <rect x="2.6" y="5.6" width="12.6" height="12.8" rx="2.6" />
          <path d="M15.2 10.3 19.7 7.6Q21.2 6.7 21.2 8.4v7.2q0 1.7-1.5.8l-4.5-2.7" />
          <path d="M7.4 9.6 12 12l-4.6 2.4V9.6Z" fill={accent} stroke="none" />
        </>
      )}
      {scene === 'launch' && (
        <>
          <path d="M8.8 11.4C11.2 6.8 15.4 4.2 20.2 3.8c-.4 4.8-3 9-7.6 11.4L8.8 11.4Z" />
          <path d="M10 9.6 6.8 10.1 5.9 12M14.4 14 13.9 17.2 12 18.1" opacity="0.72" />
          <circle cx="14.9" cy="9.1" r="1.2" fill="currentColor" stroke="none" opacity="0.72" />
          <path d="M9.4 14.6C7.3 14.1 5 15.9 3.6 20.4c4.5-1.4 6.3-3.7 5.8-5.8Z" fill={accent} stroke="none" />
        </>
      )}
      {scene === 'social' && (
        <>
          <path d="M12.2 3.2H7.6A2.4 2.4 0 0 0 5.2 5.6v12.8a2.4 2.4 0 0 0 2.4 2.4h6.8a2.4 2.4 0 0 0 2.4-2.4v-6.4" />
          <line x1="8.8" y1="17.6" x2="13.2" y2="17.6" opacity="0.72" />
          <path d="M17.2 4.1c-1.1-1.1-2.9-.8-3.4.6-.4 1.3.4 2.8 3.4 4.8 3-2 3.8-3.5 3.4-4.8-.5-1.4-2.3-1.7-3.4-.6Z" fill={accent} stroke="none" />
        </>
      )}
      {scene === 'logo' && (
        <>
          <path d="M12.6 4.2H7.2A2.8 2.8 0 0 0 4.4 7v10a2.8 2.8 0 0 0 2.8 2.8h10A2.8 2.8 0 0 0 20 17v-5.4" />
          <circle cx="12.2" cy="12" r="3.4" opacity="0.72" />
          <path d="M18.2 2.4 19.1 5l2.6.9-2.6.9-.9 2.6-.9-2.6-2.6-.9 2.6-.9.9-2.6Z" fill={accent} stroke="none" />
        </>
      )}
      {scene === 'type' && (
        <>
          <path d="M3.6 18.8 8.9 5.2l5.3 13.6" />
          <line x1="5.6" y1="14.4" x2="12.2" y2="14.4" />
          <line x1="15.2" y1="8.4" x2="20.8" y2="8.4" stroke={accent} />
          <line x1="16.5" y1="12.2" x2="20.8" y2="12.2" stroke={accent} />
          <line x1="16" y1="16" x2="19.5" y2="16" opacity="0.72" />
        </>
      )}
    </svg>
  );
}

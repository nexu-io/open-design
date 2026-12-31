import { useId } from 'react';
import { RemixIcon } from '../icons/RemixIcons';

const SVG_BASE = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.75,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true as const,
};

/**
 * Multi-part linear SVG icons for the primary workspace sidebar rail.
 * Each icon separates semantic parts for pure-CSS hover micro-animations
 * (inspired by motionimo.xyz), with strict clipPaths and decluttered geometry
 * so strokes never poke outside frames or visually clump at 16-18px.
 */
export function SidebarAnimatedIcon({ name, size = 18 }: { name: string; size?: number }) {
  const uid = useId().replace(/:/g, '');
  const common = { ...SVG_BASE, width: size, height: size };

  switch (name) {
    case 'sparkling-square-line':
      return (
        <svg {...common} className="om-sidebar-anim-icon om-ic-create" data-sidebar-icon={name}>
          <rect className="om-ic-frame" x="3.5" y="3.5" width="17" height="17" rx="4.5" />
          <path
            className="om-ic-star"
            d="M12 7.4 13.3 10.7 16.6 12 13.3 13.3 12 16.6 10.7 13.3 7.4 12 10.7 10.7Z"
            fill="currentColor"
            stroke="none"
          />
        </svg>
      );

    case 'global-line':
      return (
        <svg {...common} className="om-sidebar-anim-icon om-ic-explore" data-sidebar-icon={name}>
          <defs>
            <clipPath id={`${uid}-globe`}>
              <circle cx="12" cy="12" r="8.5" />
            </clipPath>
          </defs>
          <circle cx="12" cy="12" r="8.5" />
          <g clipPath={`url(#${uid}-globe)`}>
            <path d="M3.5 12h17" />
            <ellipse className="om-ic-meridian" cx="12" cy="12" rx="3.8" ry="8.5" />
          </g>
        </svg>
      );

    case 'folder-open-line':
      return (
        <svg {...common} className="om-sidebar-anim-icon om-ic-assets" data-sidebar-icon={name}>
          <path d="M3.5 9.5V7a2 2 0 0 1 2-2h3.8l1.7 2h7.5a2 2 0 0 1 2 2v1" />
          <path
            className="om-ic-folder-front"
            d="M3.5 9.5h17v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-8Z"
          />
        </svg>
      );

    case 'plug-line':
      return (
        <svg {...common} className="om-sidebar-anim-icon om-ic-mcp" data-sidebar-icon={name}>
          <g className="om-ic-plug-head">
            <path d="M9 3.5v4.5M15 3.5v4.5" />
            <path d="M6.5 8h11v3a5.5 5.5 0 0 1-11 0V8Z" />
            <path className="om-ic-cord" d="M12 16.8v3.7" />
          </g>
        </svg>
      );

    case 'gamepad-line':
      return (
        <svg {...common} className="om-sidebar-anim-icon om-ic-game" data-sidebar-icon={name}>
          <rect x="2.5" y="6" width="19" height="12" rx="6" />
          <path className="om-ic-dpad" d="M6.8 12h3.6M8.6 10.2v3.6" />
          <circle className="om-ic-ab-1" cx="15.6" cy="12" r="1.45" fill="currentColor" stroke="none" />
        </svg>
      );

    case 'ads-studio-line':
      return (
        <svg {...common} className="om-sidebar-anim-icon om-ic-marketing" data-sidebar-icon={name}>
          <rect x="4.5" y="3.5" width="15" height="17" rx="1.6" />
          <path className="om-ic-bag-handle" d="M8.5 7v1.5a3.5 3.5 0 0 0 7 0V7" />
        </svg>
      );

    case 'film-ai-line':
      return (
        <svg {...common} className="om-sidebar-anim-icon om-ic-motion" data-sidebar-icon={name}>
          <defs>
            <clipPath id={`${uid}-motion-rail`}>
              <rect x="4.2" y="5.4" width="2.6" height="13.2" />
            </clipPath>
          </defs>
          <path d="M13 4.5H5.5a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V11" />
          <path d="M7.5 4.5v15" />
          <g clipPath={`url(#${uid}-motion-rail)`}>
            <g className="om-ic-motion-ticks">
              <path d="M3.5 9.5h4M3.5 14.5h4M3.5 19.5h4" strokeLinecap="butt" />
            </g>
          </g>
          <path
            className="om-ic-motion-star"
            d="M17.6 3.4 18.55 5.45 20.6 6.4 18.55 7.35 17.6 9.4 16.65 7.35 14.6 6.4 16.65 5.45Z"
            fill="currentColor"
            stroke="none"
          />
        </svg>
      );

    case 'pencil-ruler-2-line':
      return (
        <svg {...common} className="om-sidebar-anim-icon om-ic-design" data-sidebar-icon={name}>
          <path className="om-ic-baseline" d="M12.5 19.5h7" />
          <path
            className="om-ic-pencil"
            d="M16.2 4.3a2 2 0 0 1 2.9 2.9L8.3 18l-3.8 1 1-3.8L16.2 4.3Z"
          />
        </svg>
      );

    case 'drama-slate-line':
    case 'clapperboard-line':
      return (
        <svg {...common} className="om-sidebar-anim-icon om-ic-drama" data-sidebar-icon={name}>
          <g className="om-ic-clap-top">
            <path d="M20.2 6.4 3.5 11l-.8-2.3a1.8 1.8 0 0 1 1.2-2.2l13.2-3.7a1.8 1.8 0 0 1 2.2 1.2l.9 2.4Z" />
            <path d="m6.8 5.6 2.8 3.6M12.6 4l2.8 3.6" />
          </g>
          <path d="M3.5 11h17v7.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2V11Z" />
        </svg>
      );

    case 'image-line':
      return (
        <svg {...common} className="om-sidebar-anim-icon om-ic-image" data-sidebar-icon={name}>
          <defs>
            <clipPath id={`${uid}-img-inner`}>
              <rect x="3.5" y="3.5" width="17" height="17" rx="3" />
            </clipPath>
          </defs>
          <rect x="3.5" y="3.5" width="17" height="17" rx="3" />
          <g clipPath={`url(#${uid}-img-inner)`}>
            <circle className="om-ic-sun" cx="9" cy="9" r="1.8" fill="currentColor" stroke="none" />
            <path className="om-ic-hills" d="m22 17-5.5-5.5a1.6 1.6 0 0 0-2.3 0L5.2 20.5" />
          </g>
        </svg>
      );

    case 'film-line':
      return (
        <svg {...common} className="om-sidebar-anim-icon om-ic-video" data-sidebar-icon={name}>
          <rect x="3.5" y="4.5" width="17" height="15" rx="3.2" />
          <path
            className="om-ic-play"
            d="M10.2 9.2 15.2 12l-5 2.8V9.2Z"
            fill="currentColor"
            stroke="none"
          />
        </svg>
      );

    case 'voiceprint-line':
      return (
        <svg {...common} strokeWidth={1.9} className="om-sidebar-anim-icon om-ic-audio" data-sidebar-icon={name}>
          <line className="om-ic-bar-1" x1="4" y1="10" x2="4" y2="14" />
          <line className="om-ic-bar-2" x1="8" y1="7.5" x2="8" y2="16.5" />
          <line className="om-ic-bar-3" x1="12" y1="5.5" x2="12" y2="18.5" />
          <line className="om-ic-bar-4" x1="16" y1="8" x2="16" y2="16" />
          <line className="om-ic-bar-5" x1="20" y1="10.5" x2="20" y2="13.5" />
        </svg>
      );

    default:
      return <RemixIcon name={name} size={size} />;
  }
}

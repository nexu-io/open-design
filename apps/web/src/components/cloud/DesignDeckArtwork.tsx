// Adapted from opengame DesignModuleDeck (ad8845725e).
import type { Scene } from './design-landing-catalog';

const DECK_INK_SOFT = 'color-mix(in srgb, var(--studio-strong) 34%, transparent)';
const DECK_INK_FAINT = 'color-mix(in srgb, var(--studio-strong) 18%, transparent)';
const DECK_STROKE_LIGHT = 'color-mix(in srgb, var(--studio-strong) 78%, transparent)';
const DECK_STROKE_FRAME = 'color-mix(in srgb, var(--studio-strong) 26%, transparent)';
const DECK_ACCENT_SOFT = 'color-mix(in srgb, var(--studio-accent) 28%, transparent)';
const DECK_ALT_ACCENT = 'color-mix(in srgb, var(--studio-accent) 55%, var(--studio-strong))';

/**
 * Bespoke multi-tone illustrated glyphs styled for the unified Design Studio dark tray.
 * Uses design-system CSS tokens so glyphs stay compliant with the colour ratchet and theme-aware.
 */
export function DesignDeckArtwork({ id }: { id: Scene }) {
  switch (id) {
    case 'image':
      return (
        <svg viewBox="0 0 48 36" fill="none" aria-hidden="true">
          <rect x="4" y="6" width="22" height="22" rx="5" transform="rotate(-7 4 6)" fill="var(--studio-panel)" stroke={DECK_STROKE_FRAME} strokeWidth="1.2" />
          <circle cx="12" cy="14" r="2.2" fill="var(--studio-muted)" />
          <path d="M7.5 23.5L13 17.5L17.5 21.5L21 18L24.5 22.5" stroke="var(--studio-muted)" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
          <rect x="19" y="7" width="24" height="22" rx="5.5" transform="rotate(4 19 7)" fill="var(--studio-strong)" stroke={DECK_STROKE_LIGHT} strokeWidth="1.1" />
          <circle cx="27" cy="14.5" r="2.5" fill="var(--studio-accent)" />
          <path d="M21.5 25L27.5 18.5L32.5 23L36 19.5L40.5 24.5" stroke="var(--studio-bg)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M39.5 4.5L40.7 7.3L43.5 8.5L40.7 9.7L39.5 12.5L38.3 9.7L35.5 8.5L38.3 7.3L39.5 4.5Z" fill="var(--studio-accent)" />
        </svg>
      );
    case 'prototype':
      return (
        <svg viewBox="0 0 48 36" fill="none" aria-hidden="true">
          <rect x="6" y="5" width="32" height="24" rx="5" fill="var(--studio-panel)" stroke={DECK_STROKE_FRAME} strokeWidth="1.25" />
          <circle cx="11" cy="9.5" r="1.2" fill="var(--studio-muted)" />
          <circle cx="14.8" cy="9.5" r="1.2" fill="var(--studio-muted)" />
          <circle cx="18.6" cy="9.5" r="1.2" fill="var(--studio-muted)" />
          <line x1="6.5" y1="13" x2="37.5" y2="13" stroke={DECK_INK_FAINT} strokeWidth="1" />
          <rect x="10" y="16" width="11" height="9.5" rx="2.2" fill="var(--studio-strong)" />
          <rect x="23.5" y="16" width="11" height="4" rx="1.6" fill="var(--studio-accent)" />
          <rect x="23.5" y="22" width="8.5" height="3.5" rx="1.5" fill={DECK_INK_SOFT} />
          <path d="M34 19.5L42 23.5L37.8 25.2L36.2 29.5L34 19.5Z" fill="var(--studio-accent)" stroke="var(--studio-bg)" strokeWidth="1.1" strokeLinejoin="round" />
        </svg>
      );
    case 'mobile-app':
      return (
        <svg viewBox="0 0 48 36" fill="none" aria-hidden="true">
          <rect x="9" y="7" width="15" height="23" rx="3.5" transform="rotate(-7 9 7)" fill="var(--studio-inset)" stroke={DECK_INK_FAINT} strokeWidth="1.1" />
          <rect x="23" y="7" width="15" height="23" rx="3.5" transform="rotate(7 23 7)" fill="var(--studio-inset)" stroke={DECK_INK_FAINT} strokeWidth="1.1" />
          <rect x="15.5" y="3.5" width="17" height="29" rx="4.5" fill="var(--studio-panel)" stroke={DECK_INK_SOFT} strokeWidth="1.3" />
          <rect x="21.5" y="6.2" width="5" height="1.4" rx="0.7" fill={DECK_INK_SOFT} />
          <rect x="18.2" y="10" width="11.6" height="8.5" rx="2" fill="var(--studio-strong)" />
          <rect x="18.2" y="20.5" width="7" height="2.4" rx="1.2" fill={DECK_INK_SOFT} />
          <rect x="18.2" y="24.5" width="11.6" height="4.5" rx="2.25" fill="var(--studio-accent)" />
        </svg>
      );
    case 'deck':
      return (
        <svg viewBox="0 0 48 36" fill="none" aria-hidden="true">
          <rect x="11" y="4.5" width="30" height="20" rx="4" fill="var(--studio-inset)" stroke={DECK_INK_FAINT} strokeWidth="1.1" />
          <rect x="6" y="9" width="32" height="21" rx="4.5" fill="var(--studio-strong)" stroke={DECK_STROKE_LIGHT} strokeWidth="1" />
          <rect x="10" y="13.5" width="11" height="2.4" rx="1.2" fill="var(--studio-bg)" />
          <rect x="10" y="17.8" width="8" height="2" rx="1" fill="var(--studio-muted)" />
          <rect x="24" y="21" width="3" height="5" rx="1" fill="var(--studio-bg)" />
          <rect x="28.5" y="17.5" width="3" height="8.5" rx="1" fill="var(--studio-accent)" />
          <rect x="33" y="14.5" width="3" height="11.5" rx="1" fill={DECK_ALT_ACCENT} />
          <rect x="30" y="4" width="13.5" height="7" rx="3.5" fill="var(--studio-accent)" />
          <path d="M33.2 8.7V6.3H34.4C35 6.3 35.3 6.6 35.3 7.1C35.3 7.6 35 7.9 34.4 7.9H33.2M36.6 8.7V6.3H37.8C38.4 6.3 38.7 6.6 38.7 7.1C38.7 7.6 38.4 7.9 37.8 7.9H36.6M39.9 6.3H41.9M40.9 6.3V8.7" stroke="var(--studio-bg)" strokeWidth="0.95" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'document':
      return (
        <svg viewBox="0 0 48 36" fill="none" aria-hidden="true">
          <rect x="16" y="4" width="21" height="26" rx="4" transform="rotate(6 16 4)" fill="var(--studio-panel)" stroke={DECK_STROKE_FRAME} strokeWidth="1.2" />
          <rect x="11" y="5" width="22" height="26.5" rx="4.5" fill="var(--studio-strong)" />
          <rect x="15" y="10" width="9" height="2.5" rx="1.2" fill="var(--studio-accent)" />
          <rect x="15" y="15.2" width="14" height="2" rx="1" fill="var(--studio-bg)" />
          <rect x="15" y="19.4" width="14" height="2" rx="1" fill="var(--studio-muted)" />
          <rect x="15" y="23.6" width="10" height="2" rx="1" fill="var(--studio-muted)" fillOpacity="0.65" />
          <circle cx="33.5" cy="25.5" r="5" fill="var(--studio-accent)" stroke="var(--studio-bg)" strokeWidth="1.5" />
          <path d="M31.3 25.5L32.8 27L35.8 23.9" stroke="var(--studio-bg)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'poster':
      return (
        <svg viewBox="0 0 48 36" fill="none" aria-hidden="true">
          <rect x="13" y="3.5" width="22" height="29" rx="4" fill="var(--studio-panel)" stroke={DECK_STROKE_FRAME} strokeWidth="1.25" />
          <rect x="16" y="6.5" width="16" height="12" rx="2.4" fill="var(--studio-strong)" />
          <circle cx="21" cy="11.2" r="2.1" fill="var(--studio-accent)" />
          <path d="M17.5 17L21.5 13L25 16L27.5 13.8L30.5 17" stroke="var(--studio-bg)" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" />
          <rect x="16" y="21" width="12.5" height="2.6" rx="1.2" fill="var(--studio-strong)" />
          <rect x="16" y="25.4" width="16" height="2" rx="1" fill={DECK_INK_SOFT} />
          <rect x="16" y="28.8" width="9" height="1.8" rx="0.9" fill={DECK_ALT_ACCENT} />
        </svg>
      );
    case 'web-clone':
      return (
        <svg viewBox="0 0 48 36" fill="none" aria-hidden="true">
          <rect x="5" y="7" width="22" height="17" rx="4" fill="var(--studio-panel)" stroke={DECK_STROKE_FRAME} strokeWidth="1.2" />
          <line x1="5.5" y1="12" x2="26.5" y2="12" stroke={DECK_INK_FAINT} strokeWidth="1" />
          <rect x="8.5" y="15" width="9" height="5.5" rx="1.4" fill={DECK_INK_SOFT} />
          <rect x="21" y="13" width="22" height="17" rx="4" fill="var(--studio-strong)" />
          <line x1="21.5" y1="18" x2="42.5" y2="18" stroke="var(--studio-border)" strokeWidth="1" />
          <rect x="24.5" y="20.8" width="10" height="5.5" rx="1.4" fill="var(--studio-bg)" />
          <rect x="36.2" y="20.8" width="3.8" height="5.5" rx="1.4" fill="var(--studio-accent)" />
          <path d="M29 7.5C33.5 6.8 36.8 8.4 37.8 11.4" stroke="var(--studio-accent)" strokeWidth="1.8" strokeLinecap="round" />
          <path d="M35.2 10.7L38 11.8L38.9 9" stroke="var(--studio-accent)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'live-artifact':
      return (
        <svg viewBox="0 0 48 36" fill="none" aria-hidden="true">
          <rect x="6" y="5.5" width="36" height="25" rx="5.5" fill="var(--studio-panel)" stroke={DECK_STROKE_FRAME} strokeWidth="1.25" />
          <rect x="11" y="20" width="4" height="6.5" rx="1.3" fill={DECK_INK_SOFT} />
          <rect x="17.5" y="16.5" width="4" height="10" rx="1.3" fill="var(--studio-strong)" />
          <rect x="24" y="18.5" width="4" height="8" rx="1.3" fill={DECK_INK_SOFT} />
          <rect x="30.5" y="13" width="4" height="13.5" rx="1.3" fill="var(--studio-accent)" />
          <path d="M11 16.5L18.5 12L25.5 14.5L35 9.2" stroke="var(--studio-accent)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="35.5" cy="9" r="2.6" fill="var(--studio-accent)" stroke="var(--studio-bg)" strokeWidth="1.2" />
        </svg>
      );
    case 'webgl':
      return (
        <svg viewBox="0 0 48 36" fill="none" aria-hidden="true">
          <ellipse cx="24" cy="18.5" rx="16.5" ry="6.8" transform="rotate(-16 24 18.5)" stroke={DECK_ALT_ACCENT} strokeWidth="1.35" strokeOpacity="0.85" />
          <path d="M24 5.5L34.5 11.5V23.5L24 29.5L13.5 23.5V11.5L24 5.5Z" fill="var(--studio-panel)" stroke={DECK_STROKE_LIGHT} strokeWidth="1.35" strokeLinejoin="round" />
          <path d="M24 5.5L34.5 11.5L24 17.5L13.5 11.5L24 5.5Z" fill="var(--studio-strong)" fillOpacity="0.92" />
          <path d="M24 17.5L34.5 11.5V23.5L24 29.5V17.5Z" fill={DECK_ACCENT_SOFT} />
          <line x1="24" y1="17.5" x2="24" y2="29.5" stroke={DECK_STROKE_LIGHT} strokeWidth="1.25" />
          <circle cx="37.5" cy="12" r="2.4" fill="var(--studio-accent)" />
          <circle cx="11.5" cy="23.5" r="2" fill={DECK_ALT_ACCENT} />
        </svg>
      );
  }
}

import type { ReactNode } from 'react';

interface IconProps {
  size: number;
  className?: string;
}

function ToolGlyph({ size, className, children }: IconProps & { children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

export function VideoExtendIcon(props: IconProps) {
  return (
    <ToolGlyph {...props}>
      <path d="M17 7V4H2v16h15v-3M13 12h9m-3.5-3.5L22 12l-3.5 3.5" />
      <path d="M7 8v8l5-4Z" fill="currentColor" stroke="none" />
    </ToolGlyph>
  );
}

export function VideoStitchIcon(props: IconProps) {
  return (
    <ToolGlyph {...props}>
      <path d="M9 5H2v14h7m6 0h7V5h-7M7 9l3 3-3 3m10-6-3 3 3 3" />
    </ToolGlyph>
  );
}

export function ComicIcon(props: IconProps) {
  return (
    <ToolGlyph {...props}>
      <rect x="2.5" y="3" width="19" height="18" rx="1.5" />
      <path d="M13 3 8 21M11 12h10M6 7h1m8 10h2" />
    </ToolGlyph>
  );
}

export function CharacterViewsIcon(props: IconProps) {
  return (
    <ToolGlyph {...props}>
      <circle cx="12" cy="8.5" r="3.4" />
      <path d="M6.5 19q0-4.5 5.5-4.5t5.5 4.5M5.5 6a3.2 3.2 0 0 0 0 6m13-6a3.2 3.2 0 0 1 0 6M1.5 18q0-3 3-3M22.5 18q0-3-3-3" />
    </ToolGlyph>
  );
}

export function DirectorChairIcon(props: IconProps) {
  return (
    <ToolGlyph {...props}>
      <path d="M5 3v10h14V3M5 4h14M5 9h14M3 12h2m14 0h2M6 13l12 8M18 13 6 21" />
    </ToolGlyph>
  );
}

export function ModelAssetIcon(props: IconProps) {
  return (
    <ToolGlyph {...props}>
      <path d="M18 9V7l-5-5H4v19h5M12 2v6h6M16 10l5 3v6l-5 3-5-3v-6l5-3Zm-5 3 5 3 5-3m-5 3v6" />
    </ToolGlyph>
  );
}

export function DuplicateIcon(props: IconProps) {
  return (
    <ToolGlyph {...props}>
      <path d="M8 7V3h13v14h-4" />
      <rect x="3" y="7" width="14" height="14" rx="1" />
      <path d="M7 14h6m-3-3v6" />
    </ToolGlyph>
  );
}

export function CompactContextIcon(props: IconProps) {
  return (
    <ToolGlyph {...props}>
      <path d="m8 2 4 4 4-4M3 10h18M3 14h18M8 22l4-4 4 4" />
    </ToolGlyph>
  );
}

export function OverwriteConfigIcon(props: IconProps) {
  return (
    <ToolGlyph {...props}>
      <path d="M19 10V7l-5-5H4v20h15v-4M13 2v6h6M23 14H9m4-4-4 4 4 4" />
    </ToolGlyph>
  );
}

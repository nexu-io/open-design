import { BRAND } from '@shared/brand';
import type { CSSProperties } from 'react';

export interface OpenTvMarkProps {
  size?: number;
  className?: string;
  title?: string;
  decorative?: boolean;
  style?: CSSProperties;
}

export function OpenTvMark({
  size = 20,
  className,
  title = BRAND.displayName,
  decorative = true,
  style,
}: OpenTvMarkProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="-16 -16 323 323"
      width={size}
      height={size}
      className={className}
      style={style}
      aria-hidden={decorative ? 'true' : undefined}
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : title}
    >
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M145.5 0C225.857 0 291 65.1426 291 145.5C291 225.857 225.857 291 145.5 291H19.3581C8.64385 291 0.000681982 282.358 0.000616442 271.644C0.000417939 239.193 1.50624e-09 174.523 0 145.5C0 65.1426 65.1426 5.2069e-06 145.5 0ZM145.501 29.1004C81.2147 29.1004 29.1004 81.2147 29.1004 145.501C29.1005 209.786 81.2147 261.9 145.501 261.9C209.786 261.9 261.9 209.786 261.9 145.501C261.9 81.2147 209.786 29.1004 145.501 29.1004Z"
        fill="currentColor"
      />
      <path
        d="M116.4 92L199.6 139.5Q210 145.5 199.6 151.5L116.4 199Q106 205 106 193V98Q106 86 116.4 92Z"
        fill="currentColor"
      />
    </svg>
  );
}

import React from 'react';
import RiScanLine from 'open-design-ui/icons/scan-line';

export const RatioGlyph: React.FC<{ ratio: string; size?: number }> = ({
  ratio,
  size = 13,
}) => {
  const match = /^(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)$/.exec(ratio.trim());
  if (!match) {
    return <RiScanLine size={size} aria-hidden="true" />;
  }
  const wRatio = Number(match[1]);
  const hRatio = Number(match[2]);
  if (!Number.isFinite(wRatio) || !Number.isFinite(hRatio) || wRatio <= 0 || hRatio <= 0) {
    return <RiScanLine size={size} aria-hidden="true" />;
  }
  const aspect = wRatio / hRatio;
  const w = Math.max(5, Math.round(size * Math.min(aspect, 1)));
  const h = Math.max(5, Math.round(size / Math.max(aspect, 1)));
  return (
    <span
      className="otv-ratio-box"
      style={{ width: size + 2, height: size + 2 }}
      aria-hidden="true"
    >
      <span className="otv-ratio-rect" style={{ width: w, height: h }} />
    </span>
  );
};

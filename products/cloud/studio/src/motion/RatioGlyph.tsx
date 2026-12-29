import { RiRulerLine } from 'open-design-ui/icons';

export function RatioGlyph({ label, size = 14 }: { label: string; size?: number }) {
  const match = label.match(/(\d+):(\d+)/);
  if (!match) return <RiRulerLine size={size} />;
  const ratio = Number(match[1]) / Number(match[2]);
  const w = Math.max(5, Math.round(size * Math.min(ratio, 1)));
  const h = Math.max(5, Math.round(size / Math.max(ratio, 1)));
  return (
    <span className="om-ratio-box" style={{ width: size + 2, height: size + 2 }} aria-hidden="true">
      <span className="om-ratio-rect" style={{ width: w, height: h }} />
    </span>
  );
}

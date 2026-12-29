export type IconPathNode = string | {
  readonly d: string;
  readonly transform?: string;
  readonly fill?: string;
  readonly stroke?: string;
  readonly strokeWidth?: string;
  readonly strokeLinecap?: 'butt' | 'round' | 'square' | 'inherit';
  readonly strokeLinejoin?: 'miter' | 'round' | 'bevel' | 'inherit';
  readonly fillRule?: 'nonzero' | 'evenodd' | 'inherit';
  readonly clipRule?: 'nonzero' | 'evenodd' | 'inherit';
  readonly opacity?: string;
};

export type IconGlyphData = string | {
  readonly transform?: string;
  readonly paths: readonly IconPathNode[];
};

/** Shared zero-map glyph renderer so Remix and Motion icon callers stay chunk-isolated. */
export function renderGlyphNodes(glyph: IconGlyphData) {
  if (typeof glyph === 'string') return <path d={glyph} />;
  const nodes = glyph.paths.map((node, index) =>
    typeof node === 'string'
      ? <path key={index} d={node} />
      : <path key={index} {...node} />,
  );
  return glyph.transform ? <g transform={glyph.transform}>{nodes}</g> : <>{nodes}</>;
}

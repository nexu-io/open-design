export function LazyStyle({ id, css }: { id: string; css: string }) {
  return <style data-otv-style={id}>{css}</style>;
}

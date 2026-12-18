// Some directory names end in an extra closing bracket after the price.
// A nested price can legitimately end with two, so check the prefix first.
export function workspaceLabel(name: string): string {
  const price = /（US\$\d+\.\d{2}））$/.exec(name);
  if (!price) return name;
  let depth = 0;
  for (const char of name.slice(0, price.index)) {
    if (char === '（') depth++;
    if (char === '）') depth--;
    if (depth < 0) return name;
  }
  return depth === 0 ? name.slice(0, -1) : name;
}

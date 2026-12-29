// Match a double-wrapped price or a price with one extra closing bracket.
// A nested price can legitimately end with two, so check the prefix first.
export function workspaceLabel(name: string): string {
  const price = /（?(（US\$\d+\.\d{2}）)）$/.exec(name);
  if (!price) return name;
  const prefix = name.slice(0, price.index);
  let depth = 0;
  for (const char of prefix) {
    if (char === '（') depth++;
    if (char === '）') depth--;
    if (depth < 0) return name;
  }
  return depth === 0 ? prefix + price[1] : name;
}

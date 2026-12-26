export const domains = {
  language: ["zh", "en"], theme: ["light", "dark"],
  network: ["online", "offline", "reconnect", "proxy", "wrong-date"],
  window: ["normal", "minimized", "maximized", "fullscreen"],
  directory: ["normal", "readonly", "stalled", "full"],
  entry: ["cold", "resume", "link"], windows: ["1", "2"], accessibility: ["off", "on"],
};
export const seed = 20261226;

export function generate() {
  let state = seed;
  const random = n => Math.floor(((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32) * n);
  const fields = Object.keys(domains);
  const pending = new Set();
  const key = (a, x, b, y) => [a, x, b, y].join(":");
  for (const [i, a] of fields.entries()) for (const b of fields.slice(i + 1))
    for (const x of domains[a]) for (const y of domains[b]) pending.add(key(a, x, b, y));
  const rows = [];
  while (pending.size) {
    const [first, x, second, y] = pending.values().next().value.split(":");
    let best, hits = [];
    for (let i = 0; i < 512; i++) {
      const row = Object.fromEntries(fields.map(a => [a, domains[a][random(domains[a].length)]]));
      row[first] = x;
      row[second] = y;
      const covered = [];
      for (const [j, a] of fields.entries()) for (const b of fields.slice(j + 1)) {
        const pair = key(a, row[a], b, row[b]);
        if (pending.has(pair)) covered.push(pair);
      }
      if (covered.length > hits.length) { best = row; hits = covered; }
    }
    hits.forEach(pair => pending.delete(pair));
    rows.push(best);
  }
  return rows;
}

export const platforms = ["linux-x64", "darwin-arm64", "darwin-x64", "win32-x64"] as const;
export { default as flows } from "./flows.json" with { type: "json" };
export type Row = Record<string, string>;
export type Model = {
  axes: Record<string, readonly string[]>;
  exclusions: { when: Row; reason: string }[];
};
export const desktop: Model = {
  axes: {
    login: ["valid", "expired", "reauth", "switched"],
    windows: ["1", "2", "3"], draft: ["none", "unsent"],
    activity: ["idle", "download", "update", "switch", "quit", "jobs"],
    network: ["online", "offline", "reconnect", "proxy"],
    language: ["zh", "en"], theme: ["light", "dark"], platform: platforms,
    window: ["normal", "minimized", "fullscreen"],
    directory: ["normal", "readonly", "stalled", "full"], entry: ["cold", "resume", "link"],
  },
  // Login denotes a completed authentication during this network state.
  exclusions: ["reauth", "switched"].flatMap(login =>
    ["offline", "proxy"].map(network => ({
      when: { login, network }, reason: "New authentication requires connectivity. Disconnection after login is a separate transition.",
    }))),
};

export function invalidReason(model: Model, row: Row) {
  return model.exclusions.find(rule => Object.entries(rule.when).every(([k, v]) => row[k] === v))?.reason;
}

function validate(model: Model, partial: Row) {
  for (const [key, values] of Object.entries(model.axes)) {
    if (!values.length || new Set(values).size !== values.length) throw Error("Empty or duplicate domain " + key);
  }
  for (const { when, reason } of [...model.exclusions, { when: partial, reason: "-" }]) {
    if (!reason.trim()) throw Error("Missing exclusion reason");
    for (const [k, v] of Object.entries(when)) {
      if (!Object.hasOwn(model.axes, k) || !model.axes[k]!.includes(v)) throw Error("Unknown assignment " + k);
    }
  }
}

// Lazy DFS. A pair is feasible iff some full assignment extends it.
export function* combinations(model: Model, partial: Row = {}): Generator<Row> {
  validate(model, partial);
  const keys = Object.keys(model.axes).filter(k => !Object.hasOwn(partial, k));
  function* extend(row: Row, i: number): Generator<Row> {
    if (invalidReason(model, row)) return;
    const key = keys[i];
    if (key === undefined) yield row;
    else for (const value of model.axes[key]!) yield* extend({ ...row, [key]: value }, i + 1);
  }
  yield* extend(partial, 0);
}

function pairs(model: Model, row?: Row) {
  const keys = Object.keys(model.axes);
  const result = new Map<string, Row>();
  for (const [i, a] of keys.entries()) for (const b of keys.slice(i + 1)) {
    for (const x of row ? [row[a]!] : model.axes[a]!) for (const y of row ? [row[b]!] : model.axes[b]!) {
      const pair = { [a]: x, [b]: y };
      if (row || !combinations(model, pair).next().done) result.set(JSON.stringify(pair), pair);
    }
  }
  return result;
}

export function coverage(model: Model, rows: Row[]) {
  validate(model, {});
  const missing = pairs(model);
  const witnesses: { pair: Row; row: number }[] = [];
  const total = missing.size;
  for (const [i, row] of rows.entries()) {
    validate(model, row);
    if (invalidReason(model, row) || Object.keys(row).length !== Object.keys(model.axes).length)
      throw Error("Invalid or incomplete coverage row");
    for (const [key, pair] of pairs(model, row)) {
      if (missing.delete(key)) witnesses.push({ pair, row: i + 1 });
    }
  }
  return { total, covered: total - missing.size, witnesses, missing: [...missing.values()] };
}

export function pairwise(model: Model = desktop, seed = 20261226) {
  validate(model, {});
  if (Object.keys(model.axes).length < 2) return [...combinations(model)];
  const remaining = pairs(model);
  const rows: Row[] = [];
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  }
  while (remaining.size) {
    let row = remaining.values().next().value!;
    const keys = Object.keys(model.axes).filter(k => !Object.hasOwn(row, k));
    while (keys.length) {
      const key = keys.splice(Math.floor(random() * keys.length), 1)[0]!;
      let best = -1;
      let choice: Row | undefined;
      for (const v of model.axes[key]!) {
        const candidate = { ...row, [key]: v };
        if (combinations(model, candidate).next().done) continue;
        let score = random();
        for (const [other, value] of Object.entries(row)) {
          if (remaining.has(JSON.stringify({ [key]: v, [other]: value })) ||
              remaining.has(JSON.stringify({ [other]: value, [key]: v }))) score++;
        }
        if (score > best) { best = score; choice = candidate; }
      }
      if (!choice) throw Error("Cannot extend feasible pair");
      row = choice;
    }
    for (const key of pairs(model, row).keys()) remaining.delete(key);
    rows.push(row);
  }
  return rows;
}

// This projection has no network axis, so none of the network exclusions apply.
export const riskModel: Model = {
  axes: Object.fromEntries(["login", "windows", "draft", "activity"].map(k => [k, desktop.axes[k]!])),
  exclusions: [],
};

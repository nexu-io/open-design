export const platforms = ["linux-x64", "darwin-arm64", "darwin-x64", "win32-x64"] as const;
export const flows = {
  login: "登录", project: "项目", generate: "生成", download: "下载", update: "更新",
  account: "账号", quit: "退出", recover: "恢复", install: "安装", uninstall: "卸载", native: "原生功能",
};
export type Row = Record<string, string>;
export type Model = {
  axes: Record<string, readonly string[]>;
  exclusions: { when: Row; reason: string }[];
};
export const desktop: Model = {
  axes: {
    login: ["valid", "expired", "same-account", "changed-account"],
    windows: ["1", "2", "3"], draft: ["none", "unsent"],
    activity: ["idle", "download", "update", "switch", "quit", "running"],
    network: ["online", "offline", "recovered", "proxy-certificate"],
    language: ["zh", "en"], theme: ["light", "dark"], platform: platforms,
    windowState: ["normal", "minimized", "fullscreen"],
    directory: ["normal", "unwritable", "hung", "full"], entry: ["cold", "resume", "deep-link"],
  },
  // Login denotes a completed authentication during this network state.
  exclusions: ["same-account", "changed-account"].flatMap(login =>
    ["offline", "proxy-certificate"].map(network => ({
      when: { login, network }, reason: "当前网络无法完成新的在线认证，认证后断网另作时序测试",
    }))),
};

export function invalidReason(model: Model, row: Row) {
  return model.exclusions.find(rule => Object.entries(rule.when).every(([k, v]) => row[k] === v))?.reason;
}

function validate(model: Model, partial: Row) {
  for (const [key, values] of Object.entries(model.axes)) {
    if (!values.length || new Set(values).size !== values.length) throw Error("维度为空或重复 " + key);
  }
  for (const { when, reason } of [...model.exclusions, { when: partial, reason: "-" }]) {
    if (!reason.trim()) throw Error("缺少互斥理由");
    for (const [k, v] of Object.entries(when)) {
      if (!Object.hasOwn(model.axes, k) || !model.axes[k]!.includes(v)) throw Error("未知取值 " + k);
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
  const missing = pairs(model);
  const total = missing.size;
  for (const row of rows) {
    validate(model, row);
    if (invalidReason(model, row) || Object.keys(row).length !== Object.keys(model.axes).length)
      throw Error("无效或不完整的覆盖用例");
    for (const key of pairs(model, row).keys()) missing.delete(key);
  }
  return { total, covered: total - missing.size, missing: [...missing.values()] };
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
      if (!choice) throw Error("无法扩展有效搭配");
      row = choice;
    }
    for (const key of pairs(model, row).keys()) remaining.delete(key);
    rows.push(row);
  }
  return rows;
}

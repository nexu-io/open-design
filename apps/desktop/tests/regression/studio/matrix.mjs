import assert from "node:assert/strict";
const dimensions = {
  login: ["valid", "expired", "reauth", "switched"],
  windows: ["1", "2", "3"],
  draft: ["none", "unsent"],
  activity: ["idle", "download", "update", "switch", "quit", "jobs"],
};
export const matrix = dimensions.login.flatMap((login, i) =>
  dimensions.activity.map((activity, j) => ({
    login,
    activity,
    windows: String(1 + ((i + j) % 3)),
    draft: dimensions.draft[(i + j) % 2],
  })),
);
for (const [a, values] of Object.entries(dimensions))
  for (const [b, others] of Object.entries(dimensions)) {
    if (a >= b) continue;
    for (const x of values)
      for (const y of others)
        assert(
          matrix.some((r) => r[a] === x && r[b] === y),
          a + x + b + y,
        );
  }

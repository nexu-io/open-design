export const WIDTH = 1280;
export const HEIGHT = 720;
export const COUNT = 9;

export const PALETTE = {
  sky: ["#306b77", "#75bdab", "#e7d48a"],
  field: ["#b7d865", "#70ad52", "#356f3d"],
  bark: ["#c58b50", "#825137", "#463226"],
  soil: ["#76452d", "#402b26", "#241d22"],
  hit: "#ffe38c",
  penalty: "#ff9b83",
  empty: "#e3e7a3",
};

export const RULES = {
  basePoints: 100,
  goldPoints: 200,
  bombPenalty: 200,
  critterPenalty: 100,
  bombSeconds: 2,
  feverHits: 5,
  feverSeconds: 5,
  riseSeconds: .15,
  sinkSeconds: .17,
  recovery: .16,
};

// Wave strings prescribe the cast. A dot splits waves and a plus spawns a pair.
export const STAGES = [
  { name: "Daisy Glade", time: 25, goal: 1050, every: .98, stay: 1.55, waves: "m.m.m.g.m.c.m.m" },
  { name: "Clover Crossing", time: 26, goal: 1550, every: .89, stay: 1.43, waves: "m.m+c.g.m.b.m.m+m.c" },
  { name: "Puddle Lane", time: 27, goal: 2150, every: .82, stay: 1.32, waves: "m.m+b.m.m+c.g.m+m.b.g+c" },
  { name: "Bramble Bend", time: 27, goal: 2650, every: .75, stay: 1.24, waves: "m+c.m+b.g.m+m.c.m+b.g.m+m" },
  { name: "Honey Hill", time: 28, goal: 3350, every: .69, stay: 1.16, waves: "g+c.m+m.m+b.g.m+c.m+m.b.g+m" },
  { name: "Firefly Hollow", time: 28, goal: 4150, every: .64, stay: 1.10, waves: "m+b.g+m.c.m+m.b+c.g.m+m.m+b" },
  { name: "Thistle Run", time: 29, goal: 4950, every: .59, stay: 1.02, waves: "m+c.g+b.m+m.b.m+g.c+m.m+m.g+b" },
  { name: "Foxglove Ridge", time: 29, goal: 5850, every: .55, stay: .97, waves: "m+b.g+c.m+m.m+b.g+m.c+b.g+m.m+m" },
  { name: "Golden Orchard", time: 30, goal: 6750, every: .52, stay: .92, waves: "g+m.b+c.m+b.g+m.c+m.m+m.g+b.g+m" },
  { name: "Midway Finals", time: 30, goal: 7800, every: .48, stay: .87, waves: "m+b.g+m.c+m.m+m.g+b.m+g.b+c.g+m" },
];

export const TARGETS = { m: "mole", g: "gold", b: "bomb", c: "critter" };

export function burrows(compact) {
  const columns = compact ? [290, 640, 990] : [563, 818, 1073];
  return [272, 436, 600].flatMap((y, row) =>
    columns.map(x => ({ x, y, scale: [.88, 1, 1.11][row] }))
  );
}

export function exposure(target) {
  if (!target) return 0;
  const fraction = Math.min(1, target.age / RULES.riseSeconds, (target.life - target.age) / RULES.sinkSeconds);
  return Math.max(0, fraction) * (2 - Math.max(0, fraction));
}

export function isMole(kind) {
  return kind === "mole" || kind === "gold";
}

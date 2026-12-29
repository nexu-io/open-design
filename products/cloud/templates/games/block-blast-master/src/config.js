export const SIZE = 8;
export const RULES = {
  handSize: 3,
  pointsPerBlock: 5,
  pointsPerLine: 100,
  comboBonus: 40,
  extraLineBonus: 60,
  maxFrameTime: 1 / 30,
  touchLift: 0.85,
};

export const PALETTES = [
  { light: "#ffe9ad", base: "#d99a55", dark: "#763d31", edge: "#ffc478" },
  { light: "#b9ffeb", base: "#3fc5ae", dark: "#185768", edge: "#7cf8dc" },
  { light: "#ebcfff", base: "#ac78e6", dark: "#4c387e", edge: "#dabbff" },
  { light: "#ffd3bf", base: "#ec866e", dark: "#844257", edge: "#ffb69a" },
  { light: "#bceaff", base: "#54a8de", dark: "#2c4d8f", edge: "#91d9ff" },
];

const forms = {
  dot: ["#"],
  duo: ["##"],
  post: ["#", "#"],
  bar: ["###"],
  mast: ["#", "#", "#"],
  square: ["##", "##"],
  hook: ["#.", "##"],
  elbow: [".#", "##"],
  long: ["####"],
  tall: ["#", "#", "#", "#"],
  tee: ["###", ".#."],
  bend: ["#.", "#.", "##"],
  stair: [".##", "##."],
  step: ["##.", ".##"],
  wide: ["###", "###"],
  tower: ["##", "##", "##"],
  beam: ["#####"],
  spire: ["#", "#", "#", "#", "#"],
  slab: ["###", "###", "###"],
};

export const SHAPES = Object.fromEntries(Object.entries(forms).map(([id, rows]) => [
  id, {
    id,
    width: rows[0].length,
    height: rows.length,
    cells: rows.flatMap((row, y) => [...row].flatMap((cell, x) => cell === "#" ? [[x, y]] : [])),
  },
]));

const easy = ["duo", "post", "bar", "mast", "square", "hook", "elbow", "long", "tall"];
const medium = [...easy, "tee", "bend", "stair", "step", "wide", "tower"];
const hard = [...medium, "beam", "spire", "slab"];

export const STAGES = [
  {
    name: "First Spark", goal: 1, opening: ["duo", "hook", "square"], pool: easy,
    rows: ["........", "........", "........", "........", "........", "........", ".......#", "###..###"],
  },
  {
    name: "Cross Grain", goal: 2, opening: ["duo", "bar", "square"], pool: easy,
    rows: ["........", "........", "........", "........", "..#.....", "..#.....", "##..####", "####...#"],
  },
  {
    name: "Double Cut", goal: 2, opening: ["tall", "tee", "elbow"], pool: easy,
    rows: ["#......#", "##.....#", "##.....#", "#......#", ".......#", "........", "........", "..####.."],
  },
  {
    name: "Copper Steps", goal: 3, opening: ["stair", "bar", "hook"], pool: medium,
    rows: ["........", "........", "........", "......#.", ".....##.", "....###.", "###..###", "##..####"],
  },
  {
    name: "Twin Rails", goal: 3, opening: ["tower", "duo", "tee"], pool: medium,
    rows: ["..##....", "..##....", "..##....", "........", "........", "........", "..##....", "..##..##"],
  },
  {
    name: "Afterglow", goal: 4, opening: ["wide", "mast", "step"], pool: medium,
    rows: ["........", ".#......", ".##.....", "..##....", "...##...", "....##..", "###...##", "###...##"],
  },
  {
    name: "Bright Circuit", goal: 4, opening: ["spire", "bend", "square"], pool: hard,
    rows: ["..##....", "........", "......#.", ".....##.", "....##..", "######.#", "........", "....##.."],
  },
  {
    name: "Fault Line", goal: 5, opening: ["elbow", "beam", "tower"], pool: hard,
    rows: ["#......#", "##....##", "#......#", "........", ".....###", "......##", "######.#", "##....##"],
  },
  {
    name: "Neon Foundry", goal: 6, opening: ["wide", "long", "tall"], pool: hard,
    rows: ["##....##", "#......#", "........", "###...##", "###...##", ".#.....#", ".#...###", "..####.."],
  },
  {
    name: "Masterwork", goal: 7, opening: ["slab", "tee", "tower"], pool: hard,
    rows: ["##.....#", "#......#", "##....##", "###...##", "###...##", "###...##", ".###....", "..####.."],
  },
];

export const ENDLESS = { name: "Endless", goal: 0, pool: [...hard, "dot"], opening: [], rows: [] };

// Each character is a grid cell. An arrow can leave only if its entire lane is empty.
export const DIRECTIONS = {
  "^": { dx: 0, dy: -1, angle: -Math.PI / 2, color: 0, label: "up" },
  ">": { dx: 1, dy: 0, angle: 0, color: 1, label: "right" },
  "v": { dx: 0, dy: 1, angle: Math.PI / 2, color: 2, label: "down" },
  "<": { dx: -1, dy: 0, angle: Math.PI, color: 3, label: "left" },
};

export const PALETTES = [
  { light: "#aef5dd", face: "#63d9b8", edge: "#2e9e84", ink: "#164e46", spark: "#86f4cd" },
  { light: "#e5d8ff", face: "#beaaf6", edge: "#8d73ce", ink: "#483878", spark: "#d5c6ff" },
  { light: "#ffe5ad", face: "#ffc574", edge: "#cf8d47", ink: "#754824", spark: "#ffcc7e" },
  { light: "#caf5ff", face: "#8bdbe9", edge: "#4eacc8", ink: "#215466", spark: "#a3ebff" },
];

export const RULES = {
  focusLives: 3,
  basePoints: 100,
  chainPoints: 25,
  maxChainBonus: 5,
  hintDuration: 2.4,
  maxDelta: 0.05,
};

export const LEVELS = [
  { name: "First Steps", rows: ["..^..", ".<v^.", "..v.."] },
  { name: "Side by Side", rows: ["v^..", "v^<^", ".<>v", "..>v"] },
  { name: "Windmill", rows: [">>.>.", "v^.v.", ".v>v.", ".>.vv", ".>.>v"] },
  { name: "Ripple", rows: ["..>v.", ".>>>^", ">v^>^", "^v^v.", ".<<.."] },
  { name: "Lantern", rows: ["..vv..", ".<<<<.", ">>>>>^", "^<>>>v", ".^<<^.", "..<<.."] },
  { name: "Crosscurrents", rows: [">>>.>^", "vv.vv^", "vv^<v^", "vv^<<^", ">v^.>^", ">>.>>^"] },
  { name: "Double Loop", rows: [
    "v<<<<<<", "v<...vv", "v<<<<<<", ".>>>>>.", "v^^^^<<", "v^...<<", "v^^v^<<",
  ] },
  { name: "Woven Paths", rows: [
    ">>>.>>^", ">>>.>>^", "<>>^>>>", ".>>^^^.", "<<<<<<<", ">>>.>^^", ">^^.^^^",
  ] },
  { name: "Still Water", rows: [
    "..^<<<..", ".v<<<<<.", ">v^^v^vv", "<v^..^v<", ">v^..^vv", ">v^^v^v>", ".v<<<<<.", "..^^<<..",
  ] },
  { name: "Quiet Labyrinth", rows: [
    ">>>v>vv^", "^<<v^>v^", ">^>..>v^", "^^v>^vv^", "v<<<<<<^", "vv>..vv^", ">>>>>>v^", "<<<<<<>^",
  ] },
];

export const TITLE_BOARD = {
  name: "Preview",
  rows: [".^>.", "<v^>", "^>v.", ".<.."],
};

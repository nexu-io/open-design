export const FIELD = { width: 400, height: 711, top: 112, margin: 23 };
export const PILOT = {
  hull: 5, speed: 440, radius: 8, maxPower: 4, comboTime: 3.2,
  fireDelay: [0.24, 0.20, 0.17, 0.15], laserSpeed: 560, invulnerability: 1.55,
};
export const PALETTE = {
  ice: "#84eaff", white: "#ecfaff", violet: "#a68aff", plasma: "#ff658e",
  core: "#6dfdea", repair: "#aff88a", gold: "#ffcf84",
};
export const ENEMIES = {
  scout: { hull: 2, radius: 15, points: 100, speed: 78, color: "#ff8265" },
  dart: { hull: 3, radius: 15, points: 160, speed: 107, color: "#f586ff" },
  gunship: { hull: 7, radius: 23, points: 320, speed: 47, color: "#ffba68" },
  cruiser: { hull: 12, radius: 27, points: 500, speed: 39, color: "#b7a4ff" },
};
// Each flight sets its ship, lanes (fractions of the field), maneuver and optional guaranteed drop.
const flight = (ship, lanes, route, drop) => ({ ship, lanes, route, drop });
export const STAGES = [
  { name: "Perihelion Gate", brief: "Break the picket line and recover your first weapon core.", accent: "#77d9ff", boss: "Warden", hull: 105, tempo: 1, pattern: "fan", flights: [
    flight("scout", [.27,.50,.73], "line", "core"), flight("scout", [.18,.35,.65,.82], "weave"),
    flight("gunship", [.50], "line", "repair"), flight("scout", [.30,.50,.70], "sweep", "core"),
  ] },
  { name: "Glacier Relay", brief: "Cross the relay before its interceptors close the lanes.", accent: "#83f4ff", boss: "Rime", hull: 126, tempo: 1.10, pattern: "cross", flights: [
    flight("dart", [.22,.40,.60,.78], "sweep", "core"), flight("scout", [.16,.34,.50,.66,.84], "line"),
    flight("gunship", [.31,.69], "weave", "repair"), flight("dart", [.20,.50,.80], "weave", "core"),
  ] },
  { name: "Ember Run", brief: "Slip through gunship volleys along the burning rim.", accent: "#ffab77", boss: "Cinder", hull: 145, tempo: 1.18, pattern: "rain", flights: [
    flight("gunship", [.27,.73], "sweep", "core"), flight("dart", [.17,.36,.64,.83], "line"),
    flight("scout", [.18,.34,.50,.66,.82], "weave", "repair"), flight("gunship", [.23,.50,.77], "line", "core"),
  ] },
  { name: "Violet Drift", brief: "Track weaving squadrons inside a charged nebula.", accent: "#bc93ff", boss: "Vesper", hull: 164, tempo: 1.27, pattern: "spiral", flights: [
    flight("dart", [.20,.36,.50,.64,.80], "weave", "core"), flight("cruiser", [.50], "sweep"),
    flight("scout", [.16,.30,.44,.56,.70,.84], "sweep", "repair"), flight("gunship", [.25,.50,.75], "weave", "core"),
  ] },
  { name: "Iron Meridian", brief: "Punch through the cruisers guarding the fleet’s supply line.", accent: "#e4ad86", boss: "Bastion", hull: 182, tempo: 1.35, pattern: "cross", flights: [
    flight("cruiser", [.29,.71], "line", "core"), flight("dart", [.14,.28,.50,.72,.86], "sweep"),
    flight("gunship", [.22,.50,.78], "weave", "repair"), flight("cruiser", [.24,.50,.76], "line", "core"),
    flight("dart", [.20,.38,.62,.80], "weave"),
  ] },
  { name: "Spectral Reach", brief: "Dodge spiraling plasma beyond the last friendly beacon.", accent: "#6fffd6", boss: "Phantom", hull: 204, tempo: 1.42, pattern: "spiral", flights: [
    flight("dart", [.15,.30,.44,.56,.70,.85], "weave", "core"), flight("gunship", [.20,.50,.80], "sweep"),
    flight("cruiser", [.32,.68], "weave", "repair"), flight("dart", [.17,.33,.50,.67,.83], "line", "core"),
    flight("gunship", [.24,.50,.76], "line"),
  ] },
  { name: "Crimson Veil", brief: "Watch for overlapping plasma curtains and armored escorts.", accent: "#ff7797", boss: "Harbinger", hull: 224, tempo: 1.51, pattern: "rain", flights: [
    flight("gunship", [.19,.39,.61,.81], "line", "core"), flight("dart", [.16,.32,.48,.64,.80], "sweep"),
    flight("cruiser", [.21,.50,.79], "weave", "repair"), flight("scout", [.13,.27,.41,.59,.73,.87], "weave", "core"),
    flight("cruiser", [.30,.70], "sweep"),
  ] },
  { name: "Event Horizon", brief: "Break the command fleet before it seals the jump corridor.", accent: "#a8a9ff", boss: "Oblivion", hull: 254, tempo: 1.60, pattern: "all", flights: [
    flight("dart", [.13,.27,.41,.59,.73,.87], "weave", "core"), flight("cruiser", [.25,.50,.75], "sweep"),
    flight("gunship", [.16,.36,.64,.84], "line", "repair"), flight("dart", [.14,.30,.50,.70,.86], "sweep", "core"),
    flight("cruiser", [.18,.39,.61,.82], "weave"), flight("gunship", [.23,.50,.77], "weave", "core"),
  ] },
];

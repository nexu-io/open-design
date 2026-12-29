export const FIELD = { width: 390, height: 694, x: 195, y: 347, edge: 181 };
export const RULES = {
  maxBlades: 9,
  playerSpeed: 122,
  dashSpeed: 405,
  dashTime: 0.23,
  dashCooldown: 1.15,
  pickupRange: 17,
  ringTick: 0.7,
  ringGrace: 3,
  maxFrameTime: 0.05,
  simulationStep: 1 / 120,
};

export const PALETTE = {
  steel: "#f4fff8",
  jade: "#7ff7c9",
  gold: "#ffcf78",
  ring: "#ffd292",
  rival: ["#fa8267", "#d994ff", "#ffd063", "#74caff"],
};

// The formation is selected per round. Entries are distinct rival behaviors.
export const STAGES = [
  { name: "First Steel", roster: ["guard", "guard"], speed: 0.78, blades: 1, hp: 2, time: 20, radius: 108, pickups: 12, formation: 0 },
  { name: "Copper Gate", roster: ["guard", "hunter", "guard"], speed: 0.84, blades: 2, hp: 2, time: 21, radius: 102, pickups: 13, formation: 0.5 },
  { name: "Ember Court", roster: ["hunter", "scout", "guard"], speed: 0.88, blades: 2, hp: 3, time: 22, radius: 96, pickups: 14, formation: 1.3 },
  { name: "Crossed Steel", roster: ["scout", "guard", "hunter", "scout"], speed: 0.92, blades: 2, hp: 3, time: 23, radius: 91, pickups: 14, formation: 0.2 },
  { name: "Gilded Trial", roster: ["warden", "scout", "hunter", "guard"], speed: 0.96, blades: 3, hp: 3, time: 24, radius: 86, pickups: 15, formation: 0.9 },
  { name: "Ash Circle", roster: ["hunter", "guard", "warden", "scout", "hunter"], speed: 1, blades: 3, hp: 3, time: 25, radius: 81, pickups: 15, formation: 1.5 },
  { name: "Iron Chorus", roster: ["warden", "scout", "warden", "hunter", "guard"], speed: 1.04, blades: 3, hp: 4, time: 26, radius: 76, pickups: 16, formation: 0.35 },
  { name: "Sundown Siege", roster: ["hunter", "warden", "hunter", "scout", "warden"], speed: 1.08, blades: 4, hp: 4, time: 27, radius: 72, pickups: 16, formation: 1.1 },
  { name: "Crown's Edge", roster: ["warden", "hunter", "scout", "warden", "hunter", "guard"], speed: 1.12, blades: 4, hp: 4, time: 28, radius: 68, pickups: 17, formation: 0.7 },
  { name: "The Last Blade", roster: ["warden", "hunter", "warden", "scout", "warden", "hunter", "scout"], speed: 1.17, blades: 5, hp: 5, time: 29, radius: 64, pickups: 18, formation: 1.7 },
];

export const MODES = {
  tournament: { health: 6, speed: 1, multiplier: 1 },
  blitz: { health: 5, speed: 1.16, multiplier: 1.5 },
};

export const RIVALS = {
  guard: { pace: 65, reach: 41, sway: 0.7, dash: Infinity },
  hunter: { pace: 83, reach: 31, sway: 0.85, dash: 4.8 },
  scout: { pace: 92, reach: 49, sway: 1.2, dash: 5.7 },
  warden: { pace: 72, reach: 36, sway: 0.46, dash: 3.8 },
};

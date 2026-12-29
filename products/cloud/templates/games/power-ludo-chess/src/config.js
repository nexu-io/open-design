export const SIZE = 440;
export const GRID = 11;
export const HOME = 5;
export const ENERGY_CAP = 6;
export const STARTS = [25, 5];
export const TRACK = Array.from({ length: 40 }, (_, i) => {
  if (i < 10) return [i, 0];
  if (i < 20) return [10, i - 10];
  if (i < 30) return [30 - i, 10];
  return [0, 40 - i];
});
export const FINISH = TRACK.length + HOME - 1;

export const FLEETS = [
  { name: 'Skyward', light: '#b2faff', color: '#38dce8', deep: '#126b9e', ink: '#082532' },
  { name: 'Ember', light: '#ffe2a8', color: '#ffab59', deep: '#b34837', ink: '#492017' },
];

export const CARDS = {
  turbo: { label: 'Turbo', hint: '+3 movement', cost: 2, color: '#ffce68', boost: 3 },
  shield: { label: 'Shield', hint: 'Block one hit', cost: 2, color: '#6eeef4' },
  pulse: { label: 'Pulse', hint: 'Strike within 3 tiles', cost: 3, color: '#dfb4ff', range: 3 },
};

export const STAGES = [
  { name: 'First Flight', rule: 'Launch drill', brief: 'Two aircraft. Launch on any roll.', fleet: 2, launch: 1, energy: 4, rivalEnergy: 1, ai: 0, starts: [[-1, -1], [-1, -1]], pads: [2, 12, 22, 32], headwind: [] },
  { name: 'Crosswind', rule: 'Wind pockets', brief: 'Headwind tiles push aircraft back two spaces.', fleet: 2, launch: 3, energy: 3, rivalEnergy: 2, ai: 1, starts: [[8, -1], [8, -1]], pads: [4, 14, 24, 34], headwind: [9, 29] },
  { name: 'Flash Circuit', rule: 'Fast start', brief: 'Both fleets start in the air. Charge pads are plentiful.', fleet: 2, launch: 3, energy: 4, rivalEnergy: 3, ai: 1, starts: [[16, 3], [14, 5]], pads: [1, 8, 15, 21, 28, 35], headwind: [] },
  { name: 'Triple Wing', rule: 'Three aircraft', brief: 'Bring three aircraft home before Ember does.', fleet: 3, launch: 3, energy: 3, rivalEnergy: 3, ai: 1, starts: [[13, 5, -1], [12, 5, -1]], pads: [3, 13, 23, 33], headwind: [6, 26] },
  { name: 'Close Quarters', rule: 'Extended Pulse', brief: 'Pulse strikes up to five tiles away on this route.', fleet: 2, launch: 3, energy: 4, rivalEnergy: 4, ai: 2, range: 5, starts: [[22, 9], [23, 8]], pads: [1, 11, 21, 31], headwind: [7, 27] },
  { name: 'Thunderhead', rule: 'Heavy weather', brief: 'Four wind pockets. A shield can block the pushback.', fleet: 3, launch: 3, energy: 4, rivalEnergy: 4, ai: 2, starts: [[24, 12, -1], [22, 13, -1]], pads: [4, 14, 24, 34], headwind: [1, 10, 21, 30] },
  { name: 'Hot Pursuit', rule: 'Ember leads', brief: 'Ember starts ahead. Time your strikes to catch up.', fleet: 2, launch: 4, energy: 5, rivalEnergy: 3, ai: 2, starts: [[13, 6], [27, 14]], pads: [2, 16, 22, 36], headwind: [12, 32] },
  { name: 'Power Surge', rule: 'Double charge', brief: 'Every charge pad supplies two energy.', fleet: 3, launch: 3, energy: 4, rivalEnergy: 5, ai: 2, charge: 2, starts: [[26, 13, 6], [28, 16, 6]], pads: [2, 8, 16, 22, 28, 36], headwind: [11, 31] },
  { name: 'Blackout', rule: 'Scarce energy', brief: 'Only two charge pads. Sixes still restore energy.', fleet: 3, launch: 4, energy: 2, rivalEnergy: 4, ai: 2, starts: [[28, 15, 4], [31, 17, 6]], pads: [13, 33], headwind: [3, 9, 23, 29] },
  { name: 'Ace Squadron', rule: 'Final showdown', brief: 'Ember has a head start and a fully charged deck.', fleet: 3, launch: 4, energy: 5, rivalEnergy: 6, ai: 2, charge: 2, range: 5, starts: [[29, 18, 7], [35, 21, 10]], pads: [6, 16, 26, 36], headwind: [1, 11, 21, 31] },
];

export const TIMING = { cpu: 0.65, roll: 0.38, move: 0.38, pass: 0.69 };

export const trackIndex = (side, progress) => (STARTS[side] + progress) % TRACK.length;
export const cellCenter = ([col, row]) => [30 + col * 38, 30 + row * 38];

export function planePoint(side, slot, progress) {
  if (progress < 0) return [side ? 324 : 116, 163 + slot * 51];
  if (progress < TRACK.length) return cellCenter(TRACK[trackIndex(side, progress)]);
  const lane = Math.min(progress - TRACK.length, HOME - 1);
  return cellCenter(side ? [4, lane + 1] : [6, 9 - lane]);
}

export const WIDTH = 390;
export const HEIGHT = 844;
export const FRONT = { enemy: 206, ally: 602 };

export const RULES = {
  supplyCap: 100, startingSupply: 62, income: 8, commandRate: 6,
  deployDelay: 0.65, fieldLimit: 8, ward: 480, waveLength: 22,
  volleyCost: 42, volleyDamage: 69, rallyCost: 52, rallyHeal: 47, rallyTime: 7,
};

export const PALETTE = {
  ally: { bright: '#a9fff1', cloth: '#2e9c8f', dark: '#133c3e' },
  enemy: { bright: '#ffcf93', cloth: '#bd5940', dark: '#52292e' },
  gold: '#f4d398', stone: '#182c30', ink: '#070e15',
};

export const LANES = ['West', 'Center', 'East'];

export const UNITS = {
  knight: { name: 'Knight', role: 'Vanguard', cost: 25, hp: 152, damage: 26, range: 24, speed: 37, interval: 0.88, accent: '#8bdcd7' },
  archer: { name: 'Archer', role: 'Ranged', cost: 28, hp: 67, damage: 21, range: 101, speed: 39, interval: 0.82, accent: '#cae7a3' },
  siege: { name: 'Siege', role: 'Gatebreaker', cost: 43, hp: 112, damage: 35, range: 83, speed: 25, interval: 1.5, accent: '#f0b97c' },
};

export const MODES = {
  campaign: { name: 'Campaign', health: 1, power: 1, tempo: 1 },
  veteran: { name: 'Veteran', health: 1.18, power: 1.13, tempo: 0.86 },
};

// Each wave lists lane and unit pairs. Later waves repeat the authored formations with reinforcements.
const K = 'knight';
const A = 'archer';
const S = 'siege';
export const STAGES = [
  { name: 'Ashen Gate', region: 'The Ember March', tint: '#f69b54', hp: 270, power: 0.74, tempo: 1.25, brief: 'Break the outpost before its scattered patrols regroup.',
    waves: [[[1,K],[1,A],[0,K]], [[2,K],[2,A],[1,K]], [[0,K],[1,A],[2,K],[1,S]]] },
  { name: 'Briar Crossing', region: 'The Thornwood', tint: '#b5c981', hp: 320, power: 0.81, tempo: 1.12, brief: 'Cover the flanks as enemy archers cross the old road.',
    waves: [[[0,A],[2,A],[2,K]], [[0,K],[0,A],[2,K],[1,S]], [[2,K],[1,A],[0,K],[2,A]]] },
  { name: 'Copper Bastion', region: 'The Ember March', tint: '#f39e65', hp: 375, power: 0.85, tempo: 1.02, brief: 'Intercept siege wagons advancing down the center.',
    waves: [[[1,K],[1,S],[0,A],[2,A]], [[1,S],[1,K],[0,K],[2,A]], [[0,S],[1,S],[2,K],[0,A]]] },
  { name: 'Moonwater Ford', region: 'The Lowlands', tint: '#8dbfd5', hp: 410, power: 0.89, tempo: 0.98, brief: 'Expect alternating pushes on either bank.',
    waves: [[[0,K],[0,A],[0,S],[2,K]], [[2,K],[2,A],[2,S],[0,K]], [[1,S],[0,A],[2,A],[1,K]]] },
  { name: 'Cinder Steps', region: 'The Black Ridge', tint: '#f27965', hp: 445, power: 0.94, tempo: 0.96, brief: 'Hold three roads through a fast-moving assault.',
    waves: [[[0,K],[2,K],[1,K],[1,A],[0,A]], [[2,A],[0,S],[1,K],[0,K],[2,S]], [[1,S],[0,K],[2,K],[1,A],[2,A]]] },
  { name: 'Gloam Watch', region: 'The Hollow', tint: '#bf9bda', hp: 480, power: 0.98, tempo: 0.92, brief: 'Drive back the ranged screen before its siege crews arrive.',
    waves: [[[2,A],[1,A],[0,A],[2,S],[0,K]], [[1,S],[2,S],[1,K],[2,A],[0,K]], [[0,A],[1,K],[0,S],[2,K],[1,A]]] },
  { name: 'Frostiron Keep', region: 'The Pale North', tint: '#a2d4e5', hp: 525, power: 1.02, tempo: 0.90, brief: 'Armored columns protect the road to the gate.',
    waves: [[[1,K],[0,K],[2,K],[1,K],[1,S]], [[0,K],[0,S],[2,K],[2,A],[1,S]], [[2,K],[1,K],[0,K],[1,S],[0,A]]] },
  { name: 'Sunken Crown', region: 'The Lowlands', tint: '#7bd1be', hp: 555, power: 1.05, tempo: 0.88, brief: 'Watch for siege crews slipping through thinly held lanes.',
    waves: [[[2,S],[0,S],[1,K],[0,A],[2,A]], [[1,A],[1,S],[1,K],[0,S],[2,K]], [[0,K],[0,S],[2,S],[2,A],[1,S]]] },
  { name: 'Crimson Causeway', region: 'The Red Strait', tint: '#e67a84', hp: 590, power: 1.09, tempo: 0.84, brief: 'Break concentrated assaults before committing to the gate.',
    waves: [[[2,K],[2,A],[2,S],[2,K],[0,A]], [[0,K],[0,S],[0,A],[0,K],[1,A]], [[1,K],[1,S],[2,S],[0,S],[1,A]]] },
  { name: 'Citadel of Dusk', region: 'The Last Dominion', tint: '#fabf77', hp: 650, power: 1.14, tempo: 0.80, brief: 'Shatter the last stronghold under a full legion assault.',
    waves: [[[1,K],[0,S],[2,S],[1,A],[1,S]], [[0,K],[2,K],[1,S],[0,A],[2,A],[0,S]], [[0,S],[1,S],[2,S],[0,K],[2,K],[1,A]]] },
];

export function laneX(lane, y) {
  return WIDTH / 2 + (lane - 1) * (60 + (y - FRONT.enemy) * 0.123);
}

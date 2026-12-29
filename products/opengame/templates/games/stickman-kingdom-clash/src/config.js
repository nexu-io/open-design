export const FIELD = {
  width: 1280, height: 720, lanes: [470, 543, 613],
  gates: [123, 1157], spawn: [186, 1094],
};

export const RULES = {
  gateHp: 420, supplyCap: 120, supplyPerSecond: 6, supplyPerStage: 1.05, killSupply: 6,
  rallyCost: 26, rallyDuration: 5, rallyCooldown: 12, rallyPower: 1.55,
  comboWindow: 4.2, orderDelay: 0.28, maxStep: 0.04,
};

export const TROOPS = {
  blade: { name: 'Vanguard', role: 'Fast melee', cost: 24, hp: 79, damage: 19, range: 31, speed: 107, cycle: 0.67, reach: 0.20, bulk: 1 },
  bow: { name: 'Longbow', role: 'Ranged support', cost: 36, hp: 54, damage: 14, range: 172, speed: 83, cycle: 0.91, reach: 0.30, bulk: 0.94 },
  guard: { name: 'Bulwark', role: 'Heavy shield', cost: 47, hp: 178, damage: 28, range: 34, speed: 65, cycle: 0.96, reach: 0.32, bulk: 1.19 },
};

export const PALETTE = {
  ally: { lit: '#d8ffdc', cloth: '#3ddd9b', dark: '#1c725e', ink: '#0b2828' },
  foe: { lit: '#ffe1c6', cloth: '#f47467', dark: '#ad3c50', ink: '#36182c' },
  gold: '#ffce74',
};

// Each wave is a set of [lane index, troop type] orders, played in sequence and repeated.
export const STAGES = [
  { name: 'Ember Causeway', scene: 'Outpost', brief: 'Break the gate before the Ember host reaches yours.', clock: 3.8, hp: 265, power: 0.76, supply: 77, waves: [[[1,'blade']], [[0,'blade']], [[2,'blade']], [[1,'bow']]] },
  { name: 'Ashen Crossing', scene: 'Marchlands', brief: 'Archers hold the flanks. Send shields to cover the approach.', clock: 3.45, hp: 300, power: 0.83, supply: 79, waves: [[[0,'bow']], [[2,'blade']], [[1,'blade'],[0,'blade']], [[2,'bow']], [[1,'guard']]] },
  { name: 'Thornwall', scene: 'Marchlands', brief: 'Bulwarks lead the charge. Cover more than one road.', clock: 3.2, hp: 335, power: 0.89, supply: 81, waves: [[[1,'guard']], [[0,'blade'],[2,'blade']], [[1,'bow']], [[2,'guard']], [[0,'bow']]] },
  { name: 'Red Lanterns', scene: 'Border Keep', brief: 'Here the enemy fires from behind a wall of shields.', clock: 3.05, hp: 365, power: 0.95, supply: 84, waves: [[[0,'guard'],[0,'bow']], [[2,'blade']], [[1,'bow'],[2,'bow']], [[1,'guard']], [[0,'blade'],[2,'blade']]] },
  { name: 'The Iron Toll', scene: 'Border Keep', brief: 'Reinforcements come in pairs. Save Rally for an opening.', clock: 3.2, hp: 395, power: 1, supply: 87, waves: [[[0,'blade'],[2,'blade']], [[1,'guard'],[1,'bow']], [[0,'bow'],[2,'bow']], [[2,'guard']], [[1,'blade'],[0,'blade']]] },
  { name: 'Dusk Bastion', scene: 'High Citadel', brief: 'A protected center gives your flanks room to push.', clock: 2.8, hp: 425, power: 1.04, supply: 90, waves: [[[1,'guard'],[1,'bow']], [[2,'blade'],[2,'bow']], [[0,'guard']], [[1,'guard'],[1,'blade']], [[0,'bow'],[2,'blade']]] },
  { name: 'Furnace Road', scene: 'High Citadel', brief: 'Win space early. The Furnace guard attacks in bursts.', clock: 2.9, hp: 455, power: 1.07, supply: 93, waves: [[[0,'guard'],[0,'bow']], [[1,'blade'],[2,'blade']], [[2,'guard'],[2,'bow'],[1,'blade']], [[0,'blade']], [[0,'bow'],[1,'guard']]] },
  { name: 'Watch of Cinders', scene: 'Inner Realm', brief: 'Longbows cover every road. March behind your shields.', clock: 2.6, hp: 485, power: 1.1, supply: 96, waves: [[[0,'bow'],[1,'bow'],[2,'bow']], [[1,'guard'],[1,'blade']], [[0,'guard'],[0,'bow']], [[2,'guard'],[2,'bow']], [[1,'bow'],[2,'blade']]] },
  { name: 'Crown’s Approach', scene: 'Inner Realm', brief: 'Match the heavier first wave and attack where it thins.', clock: 3.15, hp: 520, power: 1.13, supply: 115, waves: [[[0,'guard'],[1,'guard'],[2,'guard']], [[0,'bow'],[2,'bow']], [[0,'blade'],[1,'blade'],[2,'blade']], [[1,'guard'],[1,'bow']], [[2,'guard'],[0,'bow']]] },
  { name: 'The Ember Throne', scene: 'Royal Siege', brief: 'The full Ember army guards the throne. Make every order count.', clock: 3.05, hp: 560, power: 1.16, supply: 120, waves: [[[1,'guard'],[1,'bow'],[2,'blade']], [[0,'guard'],[0,'bow'],[2,'bow']], [[0,'blade'],[1,'blade'],[2,'guard']], [[1,'guard'],[1,'bow']], [[0,'guard'],[2,'blade'],[2,'bow']]] },
];

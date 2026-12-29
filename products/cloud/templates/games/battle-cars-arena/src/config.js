export const WIDTH = 400;
export const HEIGHT = 711;
export const ARENA = { left: 58, right: 342, top: 116, bottom: 614, corner: 63 };

export const PALETTE = {
  player: '#26e1cb', ember: '#ffae56', scrap: '#ffd06e', danger: '#ff6556',
};

export const RIGS = {
  runner: { hp: 38, speed: 128, radius: 15, color: '#ff7553', damage: 12 },
  gunner: { hp: 54, speed: 94, radius: 17, color: '#bd8aff', damage: 14, fire: 1.85 },
  bruiser: { hp: 92, speed: 84, radius: 21, color: '#f7ba56', damage: 22 },
  monster: { hp: 315, speed: 115, radius: 30, color: '#ff5157', damage: 30, fire: 1.15 },
};

export const STAGES = [
  { name: 'First Contact', groups: [['runner', 'runner'], ['runner']] },
  { name: 'Dust Devils', groups: [['runner', 'runner', 'runner'], ['gunner']] },
  { name: 'Crossfire', groups: [['gunner', 'runner'], ['runner', 'gunner'], ['runner']] },
  { name: 'Heavy Metal', groups: [['bruiser', 'runner'], ['gunner', 'bruiser']] },
  { name: 'Gravel King', groups: [['monster'], ['runner', 'runner']] },
  { name: 'Redline', groups: [['runner', 'runner', 'bruiser'], ['gunner', 'runner', 'gunner']] },
  { name: 'Steel Stampede', groups: [['bruiser', 'bruiser', 'runner'], ['bruiser', 'gunner']] },
  { name: 'Kill Switch', groups: [['gunner', 'gunner', 'runner'], ['bruiser', 'gunner', 'runner'], ['bruiser']] },
  { name: 'Double Trouble', groups: [['monster', 'gunner'], ['monster', 'runner']] },
  { name: 'King of the Pit', groups: [['bruiser', 'gunner', 'runner'], ['monster', 'runner', 'gunner'], ['monster']] },
];

export const MODES = {
  circuit: { label: 'Circuit', enemyDamage: 1, enemyHp: 1 },
  mayhem: { label: 'Mayhem', enemyDamage: 1.25, enemyHp: 1.15 },
};

export const UPGRADES = {
  armor: { name: 'Chassis Armor', description: 'More hull and instant repairs', cost: 3 },
  turrets: { name: 'Twin Turrets', description: 'Two barrels, faster fire', cost: 3 },
  saw: { name: 'Saw Bumper', description: 'Shred rigs on impact', cost: 3 },
  rockets: { name: 'Rocket Salvo', description: 'Bigger blasts, quicker reload', cost: 3 },
};

export const TUNING = {
  hp: 120, driveSpeed: 230, boostSpeed: 380, boostTime: 0.48, boostCooldown: 2.3,
  shockRadius: 84,
  cannonDelay: 0.39, rocketCooldown: 4.2, maxUpgrade: 3, startingScrap: 3,
};

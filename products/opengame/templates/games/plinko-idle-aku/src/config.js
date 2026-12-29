export const BOARD = { width: 640, height: 544, left: 43, right: 597, bottom: 511, radius: 7 };
export const SIMULATION = { step: 1 / 120, maxFrame: 0.05, maxBalls: 64, cooldown: 0.23 };
export const STORAGE_SLOT = 'plinko-workshop-v2';

export const PALETTES = [
  { chamber: '#193a30', shade: '#091b18', glow: '#aee1aa', edge: '#96bb87' },
  { chamber: '#253c48', shade: '#101d26', glow: '#9ee5ec', edge: '#86bebe' },
  { chamber: '#492e38', shade: '#21131d', glow: '#ffbfa3', edge: '#c18e87' },
  { chamber: '#393651', shade: '#161626', glow: '#d5beff', edge: '#ae9fc9' },
  { chamber: '#483923', shade: '#21190f', glow: '#f9d58c', edge: '#c7a76f' },
];

export const STAGES = [
  { name: 'Fern Hollow', goal: 160, rows: 7, spacing: 65, gravity: 430, draft: 0, layout: 'classic', palette: 0, rewards: [20, 12, 7, 4, 3, 4, 7, 12, 20] },
  { name: 'Riverglass', goal: 300, rows: 7, spacing: 66, gravity: 455, draft: 20, layout: 'wave', palette: 1, rewards: [28, 16, 9, 5, 4, 5, 9, 16, 28] },
  { name: 'Copper Orchard', goal: 510, rows: 8, spacing: 63, gravity: 475, draft: -24, layout: 'split', palette: 2, rewards: [34, 18, 11, 7, 5, 7, 11, 18, 34] },
  { name: 'Moonwell', goal: 780, rows: 8, spacing: 62, gravity: 490, draft: 35, layout: 'taper', palette: 3, rewards: [42, 19, 15, 9, 6, 9, 15, 19, 42] },
  { name: 'Honey Circuit', goal: 1150, rows: 8, spacing: 65, gravity: 515, draft: 10, layout: 'pockets', palette: 4, rewards: [50, 24, 17, 11, 8, 11, 17, 24, 50] },
  { name: 'Bracken Switch', goal: 1600, rows: 9, spacing: 62, gravity: 540, draft: -39, layout: 'wave', palette: 0, rewards: [58, 29, 19, 14, 10, 14, 19, 29, 58] },
  { name: 'Glacier Vault', goal: 2200, rows: 9, spacing: 61, gravity: 570, draft: 46, layout: 'split', palette: 1, rewards: [70, 33, 23, 17, 13, 17, 23, 33, 70] },
  { name: 'Ember Run', goal: 3000, rows: 9, spacing: 64, gravity: 600, draft: -49, layout: 'pockets', palette: 2, rewards: [80, 39, 27, 21, 16, 21, 27, 39, 80] },
  { name: 'Violet Dynamo', goal: 4000, rows: 10, spacing: 62, gravity: 630, draft: 57, layout: 'taper', palette: 3, rewards: [95, 48, 31, 24, 20, 24, 31, 48, 95] },
  { name: 'Crownworks', goal: 5400, rows: 10, spacing: 64, gravity: 660, draft: -64, layout: 'wave', palette: 4, rewards: [120, 58, 38, 29, 24, 29, 38, 58, 120] },
];

export const UPGRADES = [
  { id: 'batch', name: 'Extra balls', cost: 18, growth: 2.65, cap: 4, description: 'One more marble per release' },
  { id: 'gravity', name: 'Gravity', cost: 13, growth: 2.2, cap: 5, description: 'Marbles fall faster' },
  { id: 'auto', name: 'Auto drop', cost: 30, growth: 2.5, cap: 5, description: 'Automatically release marbles more often' },
  { id: 'boost', name: 'Multiplier', cost: 25, growth: 2.35, cap: 6, description: 'Increase every bucket payout by 50% of base' },
];

export const ACHIEVEMENTS = [
  { id: 'first', name: 'First Landing', description: 'Collect a bucket payout', stat: 'landed', target: 1 },
  { id: 'collector', name: 'Marble Collector', description: 'Land 50 marbles', stat: 'landed', target: 50 },
  { id: 'edge', name: 'On the Edge', description: 'Hit 10 outer buckets', stat: 'edges', target: 10 },
  { id: 'fortune', name: 'Small Fortune', description: 'Earn 1,000 lifetime gold', stat: 'earned', target: 1000 },
  { id: 'engineer', name: 'Engineer', description: 'Buy 10 upgrades', stat: 'bought', target: 10 },
  { id: 'reborn', name: 'Fresh Start', description: 'Prestige once', stat: 'prestige', target: 1 },
];

export function createPegs(stage) {
  const pegs = [];
  for (let row = 0; row < stage.rows; row += 1) {
    const columns = row % 2 ? 8 : 7;
    for (let column = 0; column < columns; column += 1) {
      const middle = column - (columns - 1) / 2;
      if (stage.layout === 'split' && row % 3 === 1 && Math.abs(middle) <= 0.5) continue;
      if (stage.layout === 'pockets' && row % 3 === 2 && (column === 1 || column === columns - 2)) continue;
      const wave = stage.layout === 'wave' ? Math.sin(row * 0.83) * 21 : 0;
      const taper = stage.layout === 'taper' ? 0.76 + row * 0.24 / (stage.rows - 1) : 1;
      pegs.push({ x: 320 + middle * stage.spacing * taper + wave, y: 125 + row * 306 / (stage.rows - 1), r: row % 3 === 2 ? 7 : 6, row });
    }
  }
  return pegs;
}

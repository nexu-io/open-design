export const COLORS = {
  mint: { name: 'Mint', hex: 0x29ffd1 },
  rose: { name: 'Rose', hex: 0xff4e91 },
  gold: { name: 'Gold', hex: 0xffca52 },
  rival: { name: 'Violet', hex: 0xaa75ff },
};

export const RULES = {
  lane: 2.15,
  roadWidth: 7.1,
  steerRange: 3.02,
  startMass: 6,
  maxMass: 34,
  wallMass: 10,
  steerSpeed: 13,
  hitInterval: 0.11,
  renderDistance: 65,
};

// Each row reads left, middle, right. + matches the runner, x is the wrong
// color, # is a brick wall, ! is a sweeper and * is a prism. A named row
// is a full-width color gate. Every crowd is three runners deep.
export const STAGES = [
  { name: 'First Flight', color: 'mint', speed: 9.0, armor: 92, spacing: 9,
    rows: ['x+x', 'x+.', '+.x', 'x+#', 'rose', '.+x', 'x*+', '.#+', 'x+.'] },
  { name: 'Coral Circuit', color: 'rose', speed: 9.6, armor: 110, spacing: 9,
    rows: ['++x', '.+x', 'x.+', 'x+#', 'mint', '+*x', '!.+', '#+x', 'gold', 'x+.'] },
  { name: 'Sunrail', color: 'gold', speed: 10.1, armor: 123, spacing: 8.8,
    rows: ['x++', '+.x', '*+.', '#+x', 'rose', '.+!', 'x.+', '+#x', 'mint', '!+*', '+x.'] },
  { name: 'Switchback', color: 'mint', speed: 10.5, armor: 138, spacing: 8.5,
    rows: ['x+x', '+.x', 'x.+', 'x#+', 'gold', '+*x', '!+x', 'x.+', 'rose', '#+.', '+x!', 'x*+'] },
  { name: 'Brick District', color: 'rose', speed: 10.9, armor: 150, spacing: 8.3,
    rows: ['x+x', '++x', 'x*+', '###', 'mint', 'x++', '+#!', '#+x', 'gold', '##+', '+*x', 'x+#'] },
  { name: 'Neon Divide', color: 'gold', speed: 11.3, armor: 161, spacing: 8.1,
    rows: ['x+x', '+!x', 'x.+', 'rose', '!+x', 'x*+', '#!+', 'mint', '+x!', 'x+#', 'gold', '+*x', '!x+'] },
  { name: 'Overdrive', color: 'mint', speed: 11.7, armor: 173, spacing: 7.9,
    rows: ['x++', '+!x', 'x*+', '#+!', 'rose', 'x+!', '+x#', 'gold', '!+x', 'x!+', '+#x', 'mint', 'x*+', '!+#'] },
  { name: 'Skyline Clash', color: 'rose', speed: 12.0, armor: 182, spacing: 7.8,
    rows: ['x+x', 'x++', '!+x', 'mint', '+*x', '##+', '!+x', 'gold', 'x+#', '+x!', 'rose', 'x!+', '#+!', '+*x'] },
  { name: 'Prism Gauntlet', color: 'gold', speed: 12.4, armor: 194, spacing: 7.7,
    rows: ['x+x', '+*x', 'x+!', 'mint', 'x*+', '!#+', 'rose', '+x!', 'x+#', '!+*', 'gold', 'x!+', '#+!', '+*x', 'x+#'] },
  { name: 'Colossus Run', color: 'mint', speed: 12.8, armor: 208, spacing: 7.5,
    rows: ['x+x', 'x++', '+*x', '###', 'gold', '!+x', 'x!+', '+#x', 'rose', 'x*+', '#+!', 'mint', '+!x', 'x+#', 'gold', '!+*'] },
];

export const scaleFor = (mass) => 0.88 + Math.max(0, mass - RULES.startMass) * 0.042;
export const sweeperX = (item, time) => item.x + Math.sin(time * 3.4 + item.z) * 0.48;

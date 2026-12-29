export const RULES = Object.freeze({
  comboTime: 1.65,
  maxCombo: 8,
  swipeDistance: 26,
  maxDelta: 0.05,
  columns: 4,
});

export const TOOLS = [
  { name: 'Sledge', short: 'Heavy single hit', damage: 3, cooldown: 0.32, color: '#ffb264' },
  { name: 'Bat', short: 'Sweeps nearby props', damage: 1, cooldown: 0.17, color: '#69ead3' },
  { name: 'Mallet', short: 'Extra damage to glass', damage: 2, cooldown: 0.23, color: '#bfa7ff' },
];

export const PROPS = {
  vase:  { name: 'Ceramic vase', hp: 1, points: 100, color: '#fa7751', sound: 'glass' },
  crate: { name: 'Wood crate', hp: 2, points: 140, color: '#e5a052', sound: 'wood' },
  tv:    { name: 'Tube TV', hp: 3, points: 220, color: '#5fc9b8', sound: 'metal' },
  clock: { name: 'Alarm clock', hp: 1, points: 110, color: '#fac66a', sound: 'metal' },
  drum:  { name: 'Steel drum', hp: 4, points: 300, color: '#e75753', sound: 'metal' },
  lamp:  { name: 'Desk lamp', hp: 2, points: 160, color: '#abcafb', sound: 'glass' },
  safe:  { name: 'Steel safe', hp: 5, points: 400, color: '#a592e3', sound: 'metal' },
};

export const LEVELS = [
  { name: 'First Shift', seconds: 28, layout: 'vase clock crate tv lamp vase' },
  { name: 'Lost & Found', seconds: 27, layout: 'lamp vase tv clock crate lamp clock' },
  { name: 'Boxed In', seconds: 26, layout: 'crate crate clock vase tv crate lamp crate' },
  { name: 'Static Shock', seconds: 25, layout: 'tv clock tv vase lamp tv crate clock' },
  { name: 'Heavy Metal', seconds: 24, layout: 'drum vase crate tv clock drum lamp crate' },
  { name: 'Night Audit', seconds: 23, layout: 'safe clock lamp safe tv crate vase drum clock' },
  { name: 'Glass Works', seconds: 22, layout: 'lamp vase lamp tv vase lamp vase crate tv vase' },
  { name: 'Overtime', seconds: 21, layout: 'drum crate safe vase tv drum lamp safe clock tv' },
  { name: 'Lockdown', seconds: 20, layout: 'safe tv drum safe lamp drum crate tv safe clock vase' },
  { name: 'Final Wreck', seconds: 19, layout: 'safe tv lamp drum crate safe tv crate drum lamp safe drum' },
];

export function layoutFor(level) {
  const kinds = LEVELS[level].layout.split(' ');
  const rows = Math.ceil(kinds.length / RULES.columns);
  return kinds.map((kind, id) => {
    const row = Math.floor(id / RULES.columns);
    const columns = Math.min(RULES.columns, kinds.length - row * RULES.columns);
    return {
      id, kind, row, hp: PROPS[kind].hp, maxHp: PROPS[kind].hp,
      x: (id % RULES.columns - (columns - 1) / 2) * 1.82,
      z: (rows - 1 - row) * 1.81 - 1.58,
      y: 0.31 + row * 0.48,
    };
  });
}

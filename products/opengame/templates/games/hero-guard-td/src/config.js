export const FIELD = {
  edge: 5.65, spawn: -13.8, gate: 5.75, heroLine: 3.9,
  gateHealth: 120, heroSpeed: 12, boltSpeed: 29, buildCost: 26, pulseCost: 60
};

export const PALETTE = {
  fog: 0x284c53, ground: 0x233f39, stone: 0x667c77, road: 0x60716a,
  brass: 0xf7bf6b, magic: 0x81ffe0, ember: 0xff7a64, violet: 0xe488ff
};

export const ENEMIES = {
  r: { name: 'Raider', hp: 36, speed: 2.45, attack: 5, gold: 6, score: 100, size: .88, color: 0x885458 },
  f: { name: 'Skirmisher', hp: 24, speed: 3.65, attack: 4, gold: 5, score: 90, size: .69, color: 0xa56b43 },
  b: { name: 'Bulwark', hp: 112, speed: 1.65, attack: 12, gold: 12, score: 230, size: 1.15, color: 0x635d88 },
  w: { name: 'Hexcaller', hp: 65, speed: 1.93, attack: 9, gold: 9, score: 170, size: .94, color: 0x4f7681, reach: 3.15 },
  c: { name: 'Siege Warden', hp: 310, speed: 1.18, attack: 21, gold: 24, score: 650, size: 1.55, color: 0x633d68 }
};

// Each string is a wave. Spaces allow extra time between formations.
export const STAGES = [
  { name: 'Briar Gate',    region: 'The Greenward',  hint: 'Hold the road against the first raiders.', power: 1,     gap: 1.05, tint: 0x5a8877, waves: ['r r rrr', 'rr f ff rr', 'ff rb rrr b'] },
  { name: 'Foxglove Ford', region: 'The Greenward',  hint: 'Fast skirmishers test both flanks.',      power: 1.02,  gap: .91,  tint: 0x638774, waves: ['fr ff rrr', 'fff rr ffr', 'bf fff brr f'] },
  { name: 'Mosswatch',     region: 'The Greenward',  hint: 'Bulwarks march behind smaller raiders.',  power: 1.04,  gap: .91,  tint: 0x759477, waves: ['rr b frfr', 'br rr bfrr', 'bb ffr brb'] },
  { name: 'Lantern Bog',   region: 'The Duskfen',    hint: 'Hexcallers strike from a distance.',     power: 1.06,  gap: .85,  tint: 0x63678a, waves: ['rw ffr br', 'ww fr wrbf', 'brw fff wbr'] },
  { name: 'Hollow Keep',   region: 'The Duskfen',    hint: 'Break the first Siege Warden.',          power: 1.08,  gap: .82,  tint: 0x715f88, waves: ['bf wff rbr', 'wrb ffb wwf', 'frfc wrr bff'] },
  { name: 'Ashen Crossing',region: 'The Cinderwild', hint: 'Armored lines shelter rushing packs.',   power: 1.10,  gap: .77,  tint: 0x9d725b, waves: ['fbb ffr wff', 'brw ffr bbw', 'cbf rrww fbf'] },
  { name: 'Embervault',    region: 'The Cinderwild', hint: 'Survive two waves of siege engines.',    power: 1.13,  gap: .75,  tint: 0xa57a5c, waves: ['brf wfb bff', 'rcc ff wbr', 'fbb wwff cbr'] },
  { name: 'Frostglass',    region: 'The Pale March', hint: 'The Frost March brings dense volleys.',   power: 1.16,  gap: .69,  tint: 0x608a9b, waves: ['ffw bbff wrf', 'bww fff wbbr', 'cwb bff cwf'] },
  { name: 'Starless Wall', region: 'The Pale March', hint: 'Overlapping charges reach the wall.',    power: 1.19,  gap: .65,  tint: 0x657995, waves: ['bwff bffw br', 'cwff bbrw cf', 'bwbcc fwffb'] },
  { name: 'Crownfall',     region: 'The Pale March', hint: 'Meet the full force of the siege.',      power: 1.23,  gap: .61,  tint: 0x7978a0, waves: ['cfff bwwb fr', 'cbb wffw bcf', 'cwfb cbwb cff'] }
];

export const CARDS = [
  { id: 'power', name: 'Sunsteel Tips', desc: '+40% base bolt damage', icon: 'bolt', color: 'gold' },
  { id: 'haste', name: 'Windstring', desc: 'Shoot 23% faster', icon: 'bow', color: 'mint' },
  { id: 'split', name: 'Forked Flight', desc: '+1 bolt in every volley', icon: 'fork', color: 'mint' },
  { id: 'frost', name: 'Rime Sigil', desc: 'Bolts slow enemies for 2s', icon: 'pulse', color: 'mint' },
  { id: 'flare', name: 'Cinderburst', desc: 'Hero bolts splash nearby foes', icon: 'pulse', color: 'gold' },
  { id: 'mason', name: 'Gatewright', desc: '+25 max health and repair 45', icon: 'gate', color: 'gold' },
  { id: 'siege', name: 'Siege Guild', desc: '+50% base turret damage and 26 supply', icon: 'tower', color: 'gold' },
  { id: 'charge', name: 'Stormheart', desc: '+35 Rally charge and stronger blasts', icon: 'pulse', color: 'mint' }
];

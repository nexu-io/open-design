export const RULES = {
  health: 110,
  mana: 4,
  maxMana: 6,
  recovery: 0.78,
  windup: 1.05,
  guardWindow: 1.35,
  guardReduction: 0.78,
  frostDelay: 0.85,
  bladeBonus: 6,
  wardBonus: 20,
  restore: 32,
  comboWindow: 3.5,
};

export const SKILLS = {
  strike: { name: 'Strike', key: '1', damage: 16, cost: 0, color: '#f6d58f', rune: 'M5 19l3 3m-5 1l5-5m0 1L20 7l2-5-5 2L5 16m-2-2l7 7' },
  ember: { name: 'Ember', key: '2', damage: 30, cost: 2, color: '#ff9b76', rune: 'M13 2c2 6-4 6-3 11 2 0 3-2 4-4 3 3 5 5 5 8a7 7 0 1 1-14 0c0-4 4-8 8-15Z' },
  frost: { name: 'Frost', key: '3', damage: 20, cost: 2, color: '#9bdcf9', rune: 'M12 2v20M3.3 7l17.4 10m0-10L3.3 17M8 4l4 3 4-3m-8 16l4-3 4 3M4 11l4-1-1-4m13 7-4 1 1 4m0-12-1 4 4 1M7 18l1-4-4-1' },
  guard: { name: 'Guard', key: '4', damage: 0, cost: 0, color: '#b7a7fc', rune: 'M12 2c3 3 6 4 9 5v4c0 6-5 9-9 11-4-2-9-5-9-11V7c3-1 6-2 9-5Zm0 5v10m-4-5h8' },
};

export const CHAMPION = { cloth: '#276f70', edge: '#8de0ca', metal: '#3c565d', light: '#d2f3dc', blade: '#a8fff1', crest: 'sun' };
const ash = { cloth: '#772f42', edge: '#ee886a', metal: '#5b3844', light: '#ffd3a4', blade: '#ffc091', crest: 'horn' };
const jade = { cloth: '#48612d', edge: '#a4db75', metal: '#3d5446', light: '#d2ecc2', blade: '#c5fc83', crest: 'sun' };
const frost = { cloth: '#365985', edge: '#82bff9', metal: '#43576d', light: '#d6effe', blade: '#b8ddff', crest: 'crown' };
const dusk = { cloth: '#523971', edge: '#c598ee', metal: '#473856', light: '#e9c5ff', blade: '#edb1ff', crest: 'horn' };

export const STAGES = [
  { name: 'The Cinder Gate', rival: 'Ash Vanguard', move: 'Cinder Cleave', hp: 72, power: 15, tempo: 2.55, tint: '#d78454', armor: ash, story: 'An exiled captain keeps the gate. One duel buys passage.' },
  { name: 'Briarwatch', rival: 'Thorn Warden', move: 'Briar Thrust', hp: 96, power: 17, tempo: 2.36, tint: '#83bd64', armor: jade, story: 'Steel has gone missing in the woods. The warden wears it all.' },
  { name: 'Glasswater Steps', rival: 'Mirror Knight', move: 'Glassbreaker', hp: 114, power: 20, tempo: 2.22, tint: '#75c5d6', armor: frost, story: 'The river shows two champions. Only one reflection can leave.' },
  { name: 'The Violet Court', rival: 'Dusk Envoy', move: 'Nightfall', hp: 132, power: 22, tempo: 2.12, tint: '#b989e5', armor: dusk, story: 'The queen sent a champion in her place. The court awaits your answer.' },
  { name: 'Embervault', rival: 'Forge Regent', move: 'Molten Arc', hp: 153, power: 25, tempo: 2.04, tint: '#ee8b5a', armor: ash, story: 'Every sword in the arena was forged here. The regent kept the finest.' },
  { name: 'Hollow Grove', rival: 'Rootbound King', move: 'Crown of Thorns', hp: 174, power: 28, tempo: 1.94, tint: '#96c979', armor: jade, story: 'A king beneath the roots rises to defend his ancient crown.' },
  { name: 'Winter Bastion', rival: 'Rime Marshal', move: 'Whiteout', hp: 194, power: 31, tempo: 1.84, tint: '#91befa', armor: frost, story: 'At the snowbound keep, the marshal’s blade is the only thing still moving.' },
  { name: 'The Veil', rival: 'Wraith Duelist', move: 'Veil Rend', hp: 214, power: 33, tempo: 1.74, tint: '#cf92dd', armor: dusk, story: 'The Veil remembers every fallen blade. Tonight it gives one back.' },
  { name: 'Sunken Throne', rival: 'Crestfallen Heir', move: 'Crown Splitter', hp: 239, power: 36, tempo: 1.64, tint: '#e4b468', armor: ash, story: 'The last heir guards a throne with no kingdom.' },
  { name: 'The Gilded Ring', rival: 'Auric Sovereign', move: 'Solar Verdict', hp: 272, power: 39, tempo: 1.5, tint: '#f6d486', armor: { ...ash, cloth: '#926231', edge: '#ffd88a', crest: 'crown' }, story: 'Ten challengers entered the ring. One sovereign still stands.' },
];

export const UPGRADES = {
  blade: { name: 'Hone blade', detail: '+' + RULES.bladeBonus + ' melee damage', cost: 2 },
  ward: { name: 'Reinforce armor', detail: '+' + RULES.wardBonus + ' max health', cost: 2 },
  focus: { name: 'Attune focus', detail: '+1 starting mana', cost: 2 },
};

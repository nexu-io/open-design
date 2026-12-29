export const WORLD = { width: 390, height: 720 };
export const STORAGE_SLOT = 'catl.progress.v2';
export const RULES = {
  maxDt: 1 / 30, playerSpeed: 151, maxFoes: 76, maxGems: 120,
  comboTime: 2.5, dashCooldown: 3.4, dashTime: .19, dashSpeed: 405,
};
export const COLORS = {
  ink: '#211631', cream: '#fff4dd', gold: '#ffce65', pink: '#ff7794',
  mint: '#79f2c2', blue: '#80dbff', purple: '#c79bff',
};

export const STAGES = [
  { name: 'Last Light', subtitle: 'A warm-up before the swarm.', time: 46, rate: 1.25, speed: 1, health: 1, elite: 0, tint: '#5e3a74', boss: 'The Puff King' },
  { name: 'Peach Crossing', subtitle: 'The first runners join the pack.', time: 52, rate: 1.14, speed: 1.04, health: 1.08, elite: .05, tint: '#83496a', boss: 'Captain Mallow' },
  { name: 'Moonmilk Market', subtitle: 'Heavier foes squeeze the lanes.', time: 56, rate: 1.07, speed: 1.07, health: 1.16, elite: .11, tint: '#675079', boss: 'The Milk Baron' },
  { name: 'Velvet Alley', subtitle: 'Fast packs attack from both sides.', time: 60, rate: .99, speed: 1.12, health: 1.2, elite: .08, tint: '#51317b', boss: 'Velvet Fang' },
  { name: 'Neon Rooftops', subtitle: 'Elites arrive with the first wave.', time: 64, rate: .93, speed: 1.14, health: 1.3, elite: .17, tint: '#3b4c80', boss: 'Static Rex' },
  { name: 'Sardine Docks', subtitle: 'Tough shells protect the swarm.', time: 68, rate: .87, speed: 1.17, health: 1.39, elite: .21, tint: '#326073', boss: 'Admiral Brine' },
  { name: 'Carousel Ruins', subtitle: 'Quick feet keep you out of corners.', time: 72, rate: .81, speed: 1.22, health: 1.46, elite: .22, tint: '#734c7d', boss: 'Madame Whirl' },
  { name: 'Star Jelly Fields', subtitle: 'Little room, lots of loot.', time: 76, rate: .76, speed: 1.25, health: 1.55, elite: .25, tint: '#51408a', boss: 'Jelly Nova' },
  { name: 'Dawnless Garden', subtitle: 'The toughest packs hunt together.', time: 82, rate: .7, speed: 1.29, health: 1.64, elite: .28, tint: '#364b76', boss: 'The Thorn Crown' },
  { name: 'The Ninth Life', subtitle: 'One last swarm before sunrise.', time: 90, rate: .62, speed: 1.34, health: 1.75, elite: .3, tint: '#854867', boss: 'Midnight Monarch' },
];

export const CATS = [
  { id: 'miso', name: 'Miso', cost: 0, fur: '#ffab61', shade: '#e46b60', perk: 'Well-rounded starter', hp: 100, speed: 1, weapon: 'claw' },
  { id: 'banana', name: 'Banana', cost: 24, fur: '#ffde6c', shade: '#e7a950', perk: 'Extra health', hp: 130, speed: .98, weapon: 'claw' },
  { id: 'crying', name: 'Crying', cost: 48, fur: '#c6e7ff', shade: '#779fda', perk: 'Starts with an orbiting bell', hp: 100, speed: 1, weapon: 'orbit' },
  { id: 'boba', name: 'Boba', cost: 72, fur: '#ffd3ab', shade: '#b8796e', perk: 'Starts with a shockwave', hp: 105, speed: 1, weapon: 'pulse' },
  { id: 'comet', name: 'Comet', cost: 105, fur: '#e1b6ff', shade: '#ad75d4', perk: 'Moves 13% faster', hp: 95, speed: 1.13, weapon: 'claw' },
];

export const UPGRADES = [
  { id: 'claw', name: 'Flick Shot', glyph: 'bolt', color: 'gold', descriptions: ['Fires at the nearest foe.', 'Sharper claws and a quicker shot.', 'Fires two piercing shots.', 'Evolves into Starclaw Barrage.'] },
  { id: 'orbit', name: 'Bell Orbit', glyph: 'orbit', color: 'mint', descriptions: ['An orbiting bell hits nearby foes.', 'Adds a second bell.', 'Bigger bells, wider orbit.', 'Evolves into Saturn Bells.'] },
  { id: 'pulse', name: 'Purr Pulse', glyph: 'pulse', color: 'pink', descriptions: ['A periodic blast pushes foes back.', 'A larger, stronger blast.', 'Pulses more often with more force.', 'Evolves into Supernova Purr.'] },
  { id: 'magnet', name: 'Fish Magnet', glyph: 'fish', color: 'mint', descriptions: ['Pulls gems from farther away.', 'Extends pickup range again.', 'Doubles your base pickup range.'] },
  { id: 'speed', name: 'Zoomies', glyph: 'bolt', color: 'purple', descriptions: ['Move 9% faster.', 'Move another 9% faster.', 'Move another 9% faster.'] },
  { id: 'heal', name: 'Second Helping', glyph: 'heart', color: 'pink', descriptions: ['Heal 38% of your maximum health.'] },
];
export const EVOLUTIONS = { claw: 'Starclaw Barrage', orbit: 'Saturn Bells', pulse: 'Supernova Purr' };

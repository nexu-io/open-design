(() => {
  'use strict';

  const stages = [
    { name: 'Ashfall Outpost', seconds: 30, rate: 1.02, packs: ['crawler', 'crawler', 'runner'], tint: '#ffad63', boss: 'Ashback' },
    { name: 'Breach Point', seconds: 35, rate: .96, packs: ['runner', 'crawler', 'runner', 'spitter'], tint: '#f6a473', boss: 'Rift Hound' },
    { name: 'Neon Runoff', seconds: 40, rate: .92, packs: ['spitter', 'crawler', 'runner', 'spitter'], tint: '#83f9d0', boss: 'Acid Crown' },
    { name: 'Iron Orchard', seconds: 44, rate: .86, packs: ['brute', 'crawler', 'runner', 'runner'], tint: '#f1cd89', boss: 'Ironmaw' },
    { name: 'Red Basin', seconds: 48, rate: .81, packs: ['runner', 'brute', 'runner', 'spitter'], tint: '#ff8171', boss: 'Heat Fang' },
    { name: 'Static Foundry', seconds: 52, rate: .76, packs: ['spitter', 'spitter', 'crawler', 'brute'], tint: '#a9baff', boss: 'Coil Warden' },
    { name: 'Ghost Transit', seconds: 56, rate: .71, packs: ['runner', 'runner', 'spitter', 'brute'], tint: '#9eeeff', boss: 'Pale Rush' },
    { name: 'Cinder Crown', seconds: 60, rate: .66, packs: ['brute', 'runner', 'spitter', 'brute'], tint: '#ffc266', boss: 'Ember King' },
    { name: 'Black Horizon', seconds: 66, rate: .61, packs: ['spitter', 'brute', 'runner', 'spitter'], tint: '#daabff', boss: 'Null Giant' },
    { name: 'Last Light', seconds: 72, rate: .56, packs: ['brute', 'runner', 'brute', 'spitter', 'runner'], tint: '#ffd88c', boss: 'Dawn Eater' },
  ];

  const enemies = {
    crawler: { radius: 15, hp: 23, speed: 58, damage: 10, xp: 3, score: 45, color: '#ff925f', dark: '#783831' },
    runner: { radius: 12, hp: 17, speed: 114, damage: 9, xp: 3, score: 60, color: '#f5ca76', dark: '#826039' },
    spitter: { radius: 16, hp: 34, speed: 49, damage: 12, xp: 5, score: 90, color: '#b193ff', dark: '#573777' },
    brute: { radius: 22, hp: 66, speed: 34, damage: 17, xp: 7, score: 120, color: '#ff7894', dark: '#793453' },
    boss: { radius: 35, hp: 525, speed: 42, damage: 22, xp: 24, score: 1500, color: '#ff7a8d', dark: '#812e4c' },
  };

  const upgrades = [
    { id: 'volley', name: 'Scatter Volley', icon: '⋮', text: 'Fire an extra round in every volley.', evolve: 'Evolved · Rounds pierce a second target.', max: 5 },
    { id: 'power', name: 'Hot Chamber', icon: '✦', text: 'Add damage to every shot.', evolve: 'Evolved · Every shot carries extra heat.', max: 5 },
    { id: 'haste', name: 'Cycler', icon: '»', text: 'Shorten the time between volleys.', evolve: 'Evolved · The fastest fire cycle.', max: 5 },
    { id: 'blade', name: 'Orbit Blades', icon: '◇', text: 'Add a spinning blade that cuts nearby foes.', evolve: 'Evolved · Blades reach farther out.', max: 4 },
    { id: 'bomb', name: 'Nova Mines', icon: '⊕', text: 'Launch timed blasts into the horde.', evolve: 'Evolved · Nova blasts cover a wider area.', max: 4 },
    { id: 'magnet', name: 'Flux Core', icon: '∩', text: 'Pull experience gems in from farther away.', evolve: 'Evolved · Larger pickup field.', max: 3 },
    { id: 'guard', name: 'Field Armor', icon: '+', text: 'Increase maximum health and recover 30 HP.', evolve: 'Evolved · Maximum armor capacity.', max: 3 },
  ];

  window.BulletStorm = {
    stages, enemies, upgrades,
    palette: { light: '#fff5cf', amber: '#ffb958', ember: '#fc764f', mint: '#82ffdb', blue: '#2ba9b1' },
    rules: { width: 390, height: 694, playerRadius: 13, speed: 222, hp: 100, maxEnemies: 84, maxGems: 110, maxStep: .033, chargeTime: 28 },
  };
})();

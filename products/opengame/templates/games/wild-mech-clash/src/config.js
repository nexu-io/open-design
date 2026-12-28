export const FIELD = { width: 390, height: 800, left: 32, right: 358, top: 250, bottom: 632 };
export const PLAYER = { hp: 120, speed: 173, guardSpeed: .55, missileCooldown: 3.2, comboWindow: 1.8 };
export const COLORS = { player: '#51e3fa', gold: '#ffce79', danger: '#ff695d', white: '#f0f7ff' };
export const ENEMIES = {
  raider: { hp: 62, speed: 87, reach: 58, tell: .43, rest: 1.17, damage: 14, scale: .86, color: '#ff9160' },
  gunner: { hp: 55, speed: 71, reach: 182, tell: .62, rest: 1.55, damage: 17, scale: .9, color: '#e397ff' },
  brute: { hp: 110, speed: 55, reach: 81, tell: .78, rest: 1.6, damage: 25, scale: 1.1, color: '#ffd075' },
  warden: { hp: 184, speed: 67, reach: 136, tell: .68, rest: 1.27, damage: 26, scale: 1.27, color: '#ff6167' }
};

// Each row in a wave is deployed as one squad. x and z use the arena coordinate system.
export const STAGES = [
  { name: 'Ember Gate', tint: '#e08452', waves: [[['raider', 195, 325]], [['raider', 111, 318], ['raider', 278, 350]]] },
  { name: 'Rust Basin', tint: '#e8a86f', waves: [[['raider', 108, 315], ['gunner', 280, 300]], [['brute', 190, 305], ['raider', 300, 406]]] },
  { name: 'Glass Flats', tint: '#88bbec', waves: [[['gunner', 82, 305], ['gunner', 308, 305]], [['raider', 83, 397], ['brute', 194, 310], ['gunner', 311, 350]]] },
  { name: 'Ash Convoy', tint: '#cba38d', waves: [[['brute', 96, 331], ['brute', 296, 331]], [['gunner', 192, 281], ['raider', 72, 410], ['raider', 317, 410]], [['warden', 195, 320]]] },
  { name: 'Ion Divide', tint: '#a88dfe', storm: 6.3, waves: [[['raider', 65, 371], ['gunner', 190, 287], ['raider', 322, 371]], [['brute', 195, 304], ['gunner', 82, 375], ['gunner', 307, 375]]] },
  { name: 'Coil Foundry', tint: '#ff785a', waves: [[['warden', 195, 312], ['raider', 295, 361]], [['brute', 93, 320], ['gunner', 298, 323], ['raider', 92, 443]], [['warden', 195, 309], ['gunner', 313, 347]]] },
  { name: 'Dead Signal', tint: '#70d6c1', storm: 5.7, waves: [[['gunner', 90, 304], ['brute', 181, 367], ['gunner', 303, 313]], [['raider', 59, 389], ['warden', 178, 310], ['raider', 329, 393]]] },
  { name: 'Iron Crown', tint: '#efab5e', waves: [[['warden', 96, 333], ['warden', 296, 333]], [['brute', 195, 290], ['gunner', 68, 353], ['gunner', 322, 353]], [['warden', 198, 308], ['brute', 92, 388], ['brute', 300, 388]]] },
  { name: 'Red Horizon', tint: '#ff626e', storm: 5.2, waves: [[['brute', 86, 323], ['raider', 297, 374], ['gunner', 247, 280]], [['warden', 112, 309], ['warden', 279, 309], ['gunner', 195, 389]], [['warden', 194, 295], ['gunner', 70, 365], ['gunner', 320, 365]]] }
];

export const UPGRADES = {
  armor: { label: 'Reinforced Hull', description: '+32 max armor' },
  damage: { label: 'Overclocked Core', description: '+20% weapon damage' }
};

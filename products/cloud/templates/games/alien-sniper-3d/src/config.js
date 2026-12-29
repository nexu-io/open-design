export const RULES = {
  trust: 3,
  headshot: 250,
  stun: 120,
  boss: 450,
  civilianPenalty: 100,
  comboWindow: 4.5,
  comboCap: 4,
  slowMotionDuration: .72,
  slowMotionRate: .32,
  fireCooldown: .19,
  maxFrameTime: .05,
};

export const PALETTES = {
  market: { deck: 0x8173a0, tile: 0x988cb3, trim: 0x55f0d6, accent: 0xff8b73, roof: 0xffcc73 },
  garden: { deck: 0x537d78, tile: 0x73938c, trim: 0xa8ffad, accent: 0xe774a7, roof: 0xffc372 },
  terminal: { deck: 0x596c9d, tile: 0x7791b4, trim: 0x56e6ff, accent: 0xffa269, roof: 0xdc91fe },
  skyline: { deck: 0x745991, tile: 0xa082b5, trim: 0xd7ff79, accent: 0xf87996, roof: 0x8aeffc },
};

// Actor rows are [x, depth, pace]. A pace of zero parks an actor in place.
export const MISSIONS = [
  { name: 'Sunset Market', district: 'market', time: 65, ammo: 9, aliens: [[-2.55, .4, 0], [2.5, -1.9, .58]], civilians: [[.2, 1.8, .55], [-.45, -2.5, 0], [3.7, 1.5, 0]] },
  { name: 'Lantern Terrace', district: 'market', time: 60, ammo: 10, aliens: [[-3.4, -1.7, .78], [.85, -.1, .55], [3.4, 1.55, 0]], civilians: [[-1.55, 2.5, .64], [1.45, -2.7, .4], [3.6, -2.5, 0], [-3.75, .9, 0]] },
  { name: 'Cloud Gardens', district: 'garden', time: 59, ammo: 12, aliens: [[-3.1, -.8, .9], [.15, .6, .8], [2.8, -2.4, .74], [2.7, 2.2, 0]], civilians: [[-1.35, -2.6, .56], [-1.8, 2.7, .7], [1.05, -1.7, .65], [3.8, .15, 0]] },
  { name: 'Transit Plaza', district: 'terminal', time: 56, ammo: 12, aliens: [[-2.9, 2, 1.15], [-.75, -1.3, .9], [2.55, .6, .88], [3.1, -2.65, .71]], civilians: [[-3.2, -2.5, .82], [-1.15, 2.75, .8], [1.15, 1.6, .45], [2, -1, .55], [3.9, 2.8, 0]] },
  { name: 'Dockside Visitor', district: 'terminal', time: 57, ammo: 13, aliens: [[-2.9, .2, 1.15], [.55, -1.6, .89], [2.9, 1.9, 1.04]], civilians: [[-3.25, -2.5, .6], [-.9, 2.7, 1], [1.3, .8, .68], [3.3, -1.1, .8]], boss: { hp: 2, pace: 1.05 } },
  { name: 'Orchid Walk', district: 'garden', time: 52, ammo: 13, aliens: [[-3.1, -2.2, 1.1], [-2.2, 1.3, 1.28], [0, -.3, .97], [2.15, -1.65, 1.05], [3.1, 2.3, .88]], civilians: [[-3.8, -.15, .69], [-1.2, 2.6, .9], [.5, -2.85, .8], [1.45, 1.65, .86], [3.55, -.3, .7]] },
  { name: 'Skyline Promenade', district: 'skyline', time: 50, ammo: 13, aliens: [[-3.05, .25, 1.28], [-1.25, -2.7, 1.14], [-.35, 2.3, 1.2], [1.75, -.65, 1.15], [3.3, 1.45, 1.1]], civilians: [[-2.8, 2.5, .96], [-2.6, -1.5, .95], [.65, 1.2, 1.07], [1.75, -2.6, .87], [3.2, -.7, .96], [3.9, 2.8, 0]] },
  { name: 'Neon Flyby', district: 'skyline', time: 54, ammo: 15, aliens: [[-3.1, .9, 1.32], [-1.3, -1.9, 1.08], [.5, 2.3, 1.15], [2.85, -.8, 1.18]], civilians: [[-3.35, -2.5, .78], [-2, 2.9, 1], [.5, -.35, 1.04], [2.45, 2.15, .9], [3.45, -2.7, .6]], boss: { hp: 3, pace: 1.38 } },
  { name: 'Rush Hour', district: 'market', time: 49, ammo: 15, aliens: [[-3.1, -2.7, 1.4], [-2.8, 1.75, 1.4], [-.3, -.9, 1.24], [.35, 2.65, 1.3], [2.45, -.9, 1.22], [3.35, 2.1, 1.05]], civilians: [[-3.5, -.2, 1.15], [-1.85, 2.8, 1.04], [-.8, -1.9, 1.2], [1.4, .5, 1.04], [2.75, -2.55, 1.1], [3.5, .5, .86]] },
  { name: 'Mothership Watch', district: 'skyline', time: 54, ammo: 17, aliens: [[-3.15, -1.15, 1.46], [-2.5, 2.2, 1.45], [.1, -.6, 1.37], [1.65, 2.4, 1.42], [2.8, -1.9, 1.46]], civilians: [[-3.25, 0, .92], [-1.3, -2.6, 1.23], [-.95, 2.9, 1.22], [1.75, -.3, 1.16], [3.45, 2.85, .83], [3.45, .5, .94]], boss: { hp: 4, pace: 1.62 } },
];

export const WARDROBE = [0xff8172, 0x59d1e4, 0xffc650, 0xbb9cf6, 0x567df6, 0xf08ab6];
export const SKIN = [0xe7a371, 0x8a513b, 0xfbc99e, 0xba7658];

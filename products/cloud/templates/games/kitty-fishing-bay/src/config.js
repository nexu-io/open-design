export const WIDTH = 432;
export const SURFACE = 222;
export const HOOK = { startX: 304, startDepth: 9, radius: 13, steerSpeed: 350, dropSpeed: 510 };
export const depthInMeters = depth => Math.round(Math.max(0, depth - HOOK.startDepth) / 4);
export const STORAGE_SLOT = 'kitty-fishing-bay.record.v1';

export const FISH = {
  tang:   { name: 'Sun Tang',      value: 10, size: 17, speed: 42, light: '#ffe78b', body: '#ffad46', dark: '#d65b3a', shape: 'oval' },
  clown:  { name: 'Clownfish',     value: 15, size: 19, speed: 50, light: '#ffb98a', body: '#ff7655', dark: '#ba3d53', shape: 'banded' },
  wrasse: { name: 'Mint Wrasse',   value: 20, size: 22, speed: 62, light: '#bbffe7', body: '#59e1bf', dark: '#127c94', shape: 'slender' },
  angel:  { name: 'Orchid Angel',  value: 30, size: 23, speed: 52, light: '#ffd0fa', body: '#eb8be2', dark: '#7751b6', shape: 'angel', rare: true },
  koi:    { name: 'Golden Koi',    value: 45, size: 25, speed: 72, light: '#fff6b4', body: '#ffbf53', dark: '#df6841', shape: 'slender', rare: true },
  moon:   { name: 'Moonfin',       value: 60, size: 27, speed: 77, light: '#f6fbff', body: '#98aaf9', dark: '#565dbb', shape: 'angel', rare: true }
};

export const LEVELS = [
  { name: 'Sunny Shoals',    depth: 370, goal: 55,  casts: 3, capacity: 5, reel: 142, current: 0,  jellies: 0, school: ['tang', 'clown', 'tang', 'wrasse', 'angel'], hue: '#77e6da' },
  { name: 'Coral Garden',    depth: 490, goal: 100,  casts: 3, capacity: 5, reel: 160, current: 9,  jellies: 0, school: ['clown', 'tang', 'wrasse', 'clown', 'angel'], hue: '#81edc9' },
  { name: 'Turtle Channel',  depth: 585, goal: 145, casts: 3, capacity: 5, reel: 171, current: 25, jellies: 0, school: ['wrasse', 'tang', 'clown', 'wrasse', 'angel'], hue: '#76d8f1' },
  { name: 'Jelly Lagoon',    depth: 670, goal: 190, casts: 3, capacity: 6, reel: 193, current: 12, jellies: 2, school: ['tang', 'clown', 'wrasse', 'angel', 'koi'], hue: '#f8b9eb' },
  { name: 'Amber Reef',      depth: 780, goal: 240, casts: 3, capacity: 6, reel: 209, current: 29, jellies: 2, school: ['clown', 'wrasse', 'wrasse', 'angel', 'koi'], hue: '#ffd185' },
  { name: 'Sapphire Drift',  depth: 895, goal: 285, casts: 3, capacity: 6, reel: 225, current: 48, jellies: 2, school: ['tang', 'wrasse', 'angel', 'angel', 'koi'], hue: '#86c8ff' },
  { name: 'Pearl Grotto',    depth: 980, goal: 365, casts: 3, capacity: 6, reel: 235, current: 32, jellies: 3, school: ['clown', 'wrasse', 'angel', 'koi', 'moon'], hue: '#c9c8ff' },
  { name: 'Indigo Shelf',    depth: 1080, goal: 420, casts: 3, capacity: 7, reel: 251, current: 54, jellies: 3, school: ['wrasse', 'angel', 'clown', 'koi', 'moon'], hue: '#aba9ff' },
  { name: 'Moonlit Trench',  depth: 1185, goal: 490, casts: 3, capacity: 7, reel: 269, current: 62, jellies: 4, school: ['clown', 'angel', 'koi', 'koi', 'moon'], hue: '#c4b8ff' },
  { name: 'Captain’s Deep',  depth: 1320, goal: 575, casts: 3, capacity: 7, reel: 286, current: 72, jellies: 4, school: ['wrasse', 'angel', 'koi', 'moon', 'moon'], hue: '#ffbfac' }
];

export const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

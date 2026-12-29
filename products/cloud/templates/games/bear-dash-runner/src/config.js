export const VIEW = { width: 1280, height: 720, ground: 543, lead: 278 };
export const RUN = {
  speed: 326, gravity: 1760, jump: 655, airJump: 580, spring: 875,
  drop: 1080, dashTime: 0.32, health: 3, coyote: 0.09, buffer: 0.12,
  boostTime: { magnet: 8, shield: 14, rush: 5 },
};

export const ITEMS = {
  jar: { color: '#ffc25d', points: 100, sound: 'jar' },
  comb: { color: '#ffe88c', points: 35, sound: 'comb' },
  magnet: { color: '#e99df9', label: 'Magnet' },
  shield: { color: '#8ef0db', label: 'Shield' },
  rush: { color: '#ffca66', label: 'Honey rush' },
};

// Each piece gives the distance to the next landmark, then its props and river gap.
export const PIECES = {
  jars: { length: 390, props: [['jar', 110, 42], ['comb', 165, 44], ['jar', 220, 42]] },
  log: { length: 425, props: [['log', 198], ['jar', 190, 112], ['comb', 248, 95]] },
  creek: { length: 455, gap: [180, 128], props: [['comb', 150, 74], ['jar', 225, 117], ['comb', 300, 72]] },
  spring: { length: 475, gap: [184, 154], props: [['spring', 124], ['comb', 190, 144], ['jar', 252, 176], ['comb', 313, 151]] },
  crates: { length: 440, props: [['crate', 174], ['crate', 220], ['comb', 178, 104], ['jar', 228, 124]] },
  bee: { length: 440, props: [['bee', 218, 114], ['jar', 128, 41], ['comb', 184, 40], ['jar', 270, 46]] },
  wide: { length: 510, gap: [145, 202], props: [['comb', 124, 105], ['jar', 243, 164], ['jar', 337, 100]] },
  bluff: { length: 515, ledge: [165, 178, 88], props: [['spring', 112], ['jar', 216, 132], ['comb', 282, 133], ['bee', 380, 122]] },
  bridge: { length: 500, gap: [110, 280], bridge: [108, 284], props: [['jar', 160, 40], ['crate', 255], ['jar', 333, 48]] },
  bend: { length: 540, gap: [320, 146], props: [['log', 120], ['spring', 253], ['comb', 333, 146], ['jar', 393, 176], ['comb', 464, 104]] },
  swarm: { length: 510, props: [['bee', 160, 132], ['bee', 300, 147], ['log', 224], ['jar', 232, 102]] },
  magnet: { length: 405, props: [['magnet', 88, 42], ['jar', 151, 106], ['comb', 222, 140], ['jar', 289, 102]] },
  shield: { length: 385, props: [['shield', 94, 42], ['bee', 250, 90], ['jar', 293, 50]] },
  rush: { length: 420, props: [['rush', 95, 42], ['crate', 209], ['crate', 254], ['jar', 323, 43]] },
};

export const STAGES = [
  { name: 'Honeywood Trail', tint: '#ffd78b', pace: 0, route: 'jars log creek spring magnet crates bridge bee jars' },
  { name: 'Brookside Bridges', tint: '#a8e8df', pace: 6, route: 'jars bridge creek shield log bridge wide bee crates' },
  { name: 'Mushroom Hollow', tint: '#f9b7a6', pace: 10, route: 'jars spring bluff bend magnet spring wide crates bee' },
  { name: 'Bumblebend', tint: '#f8d67b', pace: 16, route: 'jars bee shield swarm creek bee bridge rush swarm wide' },
  { name: 'Amber Crossing', tint: '#ffbc75', pace: 20, route: 'jars crates rush bridge bend crates creek bluff bridge wide' },
  { name: 'Fernlight Ridge', tint: '#a6e4ad', pace: 24, route: 'jars bluff magnet wide spring bluff swarm bend creek crates' },
  { name: 'Kingfisher Run', tint: '#a0dfea', pace: 28, route: 'jars creek bridge wide shield bend spring bee wide bridge' },
  { name: 'The Honey Heist', tint: '#fbd394', pace: 32, route: 'jars rush crates swarm magnet bridge crates wide rush bend bluff' },
  { name: 'Firefly Falls', tint: '#d5c0f7', pace: 38, route: 'jars wide bluff shield swarm bend spring bridge wide swarm creek' },
  { name: 'Sunbeam Summit', tint: '#ffc297', pace: 45, route: 'jars bend bridge swarm wide magnet bluff rush crates spring swarm wide bridge' },
];

export const ENDLESS = {
  name: 'Endless Grove', tint: '#a2e6c0', pace: 8,
  routes: [
    'log creek spring magnet crates bee',
    'bridge shield swarm wide bluff jars',
    'bend rush crates spring bee creek',
    'bluff log bridge magnet wide swarm',
  ],
};

export const SHAPES = {
  log: { width: 52, height: 33 },
  crate: { width: 37, height: 38 },
  bee: { width: 34, height: 24 },
  spring: { width: 51, height: 34 },
};

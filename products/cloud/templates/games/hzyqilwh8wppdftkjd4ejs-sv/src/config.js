export const FIELD = {
  width: 360, height: 640, ceiling: 45, floor: 600,
  playerX: 110, playerY: 286, radius: 13,
  gravity: 780, flap: -274, maxFall: 410, step: 1 / 120,
  pipeWidth: 53, firstPipe: 447,
};

export const STAGES = [
  { name: 'First Air', gap: 214, speed: 124, spacing: 214, sway: 0, path: [0, -.25, .25, -.2], goals: [3, 4, 5, 6, 7] },
  { name: 'Red Strip', gap: 205, speed: 129, spacing: 208, sway: 0, path: [-.3, .44, -.4, .25, 0], goals: [4, 5, 6, 7, 8] },
  { name: 'Updraft', gap: 195, speed: 134, spacing: 208, sway: 0, path: [.48, .1, -.44, -.58, -.12, .36], goals: [4, 6, 7, 8, 9] },
  { name: 'Switchback', gap: 188, speed: 140, spacing: 206, sway: 12, path: [-.42, .45, -.38, .52, .15], goals: [5, 6, 7, 9, 10] },
  { name: 'Crosswind', gap: 180, speed: 145, spacing: 206, sway: 22, path: [.27, -.39, -.1, .42, -.35, .38], goals: [5, 7, 8, 9, 11] },
  { name: 'Black Rail', gap: 173, speed: 151, spacing: 200, sway: 25, path: [-.58, -.14, .45, .57, -.11, -.49], goals: [6, 7, 9, 10, 12] },
  { name: 'Sky Slalom', gap: 166, speed: 157, spacing: 200, sway: 32, path: [.56, -.49, .43, -.51, .53, -.2], goals: [6, 8, 10, 11, 13] },
  { name: 'Pressure Line', gap: 162, speed: 163, spacing: 195, sway: 37, path: [-.63, .28, .59, -.37, -.55, .38], goals: [7, 8, 10, 12, 14] },
  { name: 'Afterburn', gap: 155, speed: 171, spacing: 194, sway: 43, path: [.61, -.37, .52, -.55, -.2, .54], goals: [7, 9, 11, 13, 15] },
  { name: 'Final Circuit', gap: 149, speed: 179, spacing: 198, sway: 42, path: [-.61, .41, -.43, .58, -.34, .48, -.51], goals: [8, 10, 12, 14, 16] },
];

export const VARIANTS = [
  { name: 'Classic', gap: 195, speed: 141, spacing: 207, sway: 0, ramp: 1.6, hint: 'Speed climbs with every gate.' },
  { name: 'Rush', gap: 183, speed: 182, spacing: 220, sway: 0, ramp: 2, hint: 'Fast gates from the first pass.' },
  { name: 'Pendulum', gap: 183, speed: 149, spacing: 209, sway: 47, ramp: 1.5, hint: 'Every gate moves.' },
  { name: 'Needle', gap: 146, speed: 148, spacing: 202, sway: 10, ramp: 1.4, hint: 'Tight openings, steady speed.' },
  { name: 'Boost Lab', gap: 192, speed: 148, spacing: 204, sway: 17, ramp: 1, loot: 2, hint: 'A boost in every other gate.' },
  { name: 'Glider', gap: 210, speed: 133, spacing: 206, sway: 14, ramp: 1.5, glide: true, hint: 'Lower gravity for long glides.' },
];

export const POWERS = {
  shield: { label: 'SHIELD', mark: 'S', color: '#f6c956', duration: 0 },
  shrink: { label: 'SHRINK', mark: '−', color: '#b8e6a1', duration: 7 },
  ghost: { label: 'GHOST', mark: 'G', color: '#e0c4ff', duration: 5 },
  slow: { label: 'SLOW', mark: '≪', color: '#addfff', duration: 7 },
  double: { label: 'DOUBLE', mark: '2×', color: '#ffe08a', duration: 10 },
  invincible: { label: 'INVINCIBLE', mark: 'I', color: '#ffac89', duration: 6 },
  freeze: { label: 'FREEZE', mark: 'F', color: '#bbf2ff', duration: 2.2 },
  float: { label: 'FLOAT', mark: '~', color: '#cde5ac', duration: 6 },
  five: { label: 'FIVE TIMES', mark: '5×', color: '#ffbbd3', duration: 9 },
};

export const SKINS = [
  { id: 'bingle', name: 'Bingle Red', cost: 0, light: '#ff9470', mid: '#e44131', dark: '#8e211d' },
  { id: 'sundae', name: 'Sunburst', cost: 8, light: '#fff3a5', mid: '#efac35', dark: '#a45012' },
  { id: 'lagoon', name: 'Lagoon', cost: 16, light: '#adf5e5', mid: '#32b2a2', dark: '#186366' },
  { id: 'violet', name: 'Periwinkle', cost: 28, light: '#e9d8ff', mid: '#9b76e4', dark: '#59409d' },
  { id: 'noir', name: 'Midnight', cost: 45, light: '#b2bfd4', mid: '#536279', dark: '#1c2437' },
];

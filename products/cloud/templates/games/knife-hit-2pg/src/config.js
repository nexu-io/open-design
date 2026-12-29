export const TAU = Math.PI * 2;
export const IMPACT_ANGLE = Math.PI / 2;
export const FLIGHT_TIME = 0.16;
export const MAX_FRAME = 0.05;
export const CLEARANCE = 0.19;
export const SCORE_AFTER_THROWS = 12;

export const PLAYERS = [
  { name: 'Player 1', color: '#ffbd65', dark: '#854321' },
  { name: 'Player 2', color: '#7eecda', dark: '#246a69' },
];

export const MODES = {
  duel: { name: 'Best of 3', wins: 2 },
  quick: { name: 'Single round', wins: 1 },
};

// Rotation is defined in radians. Wave strength above speed allows reversals.
// The pegs are fixed blade positions, measured in degrees around the target.
export const LEVELS = [
  { name: 'Ember Grove',   hint: 'Steady spin',       speed: 1.25, wave: 0,    guide: [20, 145, 260],            tone: '#ffb568' },
  { name: 'Copper Creek', hint: 'Reverse spin',      speed: -1.5, wave: 0,    guide: [15, 115, 220, 303],       tone: '#f6a779' },
  { name: 'Cinder Pass',  hint: 'Shifting speed',    speed: 1.7,  wave: 0.6,  guide: [34, 108, 215, 296],       tone: '#ffc38f' },
  { name: 'Moon Timber',  hint: 'Quick turns',       speed: 1.0,  wave: 2.05, guide: [18, 72, 158, 232, 300],   tone: '#aabdf6' },
  { name: 'Ironbark',     hint: 'Tight gaps',         speed: -1.9, wave: 0.48, guide: [14, 65, 125, 198, 257, 314], tone: '#e69762' },
  { name: 'Glass Ridge',  hint: 'Sudden reversals',   speed: -1.2, wave: 2.5,  guide: [15, 80, 143, 228, 299],   tone: '#8de4e0' },
  { name: 'Wildfire',     hint: 'Fast surges',        speed: 2.5,  wave: 1.02, guide: [5, 62, 123, 184, 243, 304], tone: '#ff977f' },
  { name: 'Hollow Peak',  hint: 'Fast reverse spin', speed: -2.7, wave: 0.95, guide: [18, 72, 119, 176, 224, 275, 326], tone: '#d2baff' },
  { name: 'Thunder Knot', hint: 'Stop and reverse',  speed: 0.9,  wave: 3.85, guide: [8, 65, 112, 166, 218, 271, 322], tone: '#8ac8ff' },
  { name: 'Last Light',   hint: 'Fast reversals',     speed: -1.4, wave: 4.15, guide: [0, 47, 89, 136, 181, 224, 271, 316], tone: '#ffd08d' },
];

export const wrap = angle => ((angle % TAU) + TAU) % TAU;

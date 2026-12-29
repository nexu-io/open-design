export const VIEW = { width: 390, height: 693 };
export const RULES = {
  lives: 3,
  chordSeconds: .12,
  frameLimit: .05,
  leadIn: .55,
  metres: 20,
  shotFlight: .55,
  strikeSweep: 1.65,
};

export const PALETTE = {
  mint: '#72fbd1', ice: '#d7fff4', sun: '#ffdc80', coral: '#ff846f',
  ink: '#07171e', turf: '#14674e', turfDark: '#0a302e', line: '#e4fff2',
};

export const MODES = {
  juggle: {
    name: 'Juggle', goal: 'Touches', controls: ['LEFT FOOT', 'RIGHT FOOT'],
    guide: 'Match the call when the ball reaches the ring. Tap both for a double touch.',
  },
  dribble: {
    name: 'Dribble', goal: 'Defenders beaten', controls: ['CUT LEFT', 'CUT RIGHT'],
    guide: 'Take the open lane at the tackle line. Tap both to vault a low tackle.',
  },
  strike: {
    name: 'Strike', goal: 'Goals', controls: ['CURL LEFT', 'CURL RIGHT'],
    guide: 'Hit the lit pocket as the aim marker crosses it. Tap both for a high strike.',
  },
};

export const STAGES = [
  { name: 'First Touch', mode: 'juggle', beat: 1.24, window: .28, pattern: ['left', 'right', 'left', 'right'] },
  { name: 'Two-Foot Rhythm', mode: 'juggle', beat: 1.12, window: .23, pattern: ['right', 'left', 'both', 'right', 'both'] },
  { name: 'Freestyle Final', mode: 'juggle', beat: .94, window: .18, pattern: ['both', 'left', 'right', 'right', 'both', 'left', 'both'] },
  { name: 'Open Lane', mode: 'dribble', beat: 1.32, window: .31, pattern: ['left', 'right', 'left', 'both'] },
  { name: 'Press Break', mode: 'dribble', beat: 1.18, window: .25, pattern: ['right', 'both', 'right', 'left', 'both'] },
  { name: 'Last Defender', mode: 'dribble', beat: 1, window: .21, pattern: ['left', 'both', 'right', 'left', 'right', 'both', 'right'] },
  { name: 'Corner Practice', mode: 'strike', beat: 1.06, window: .25, sweep: .84, pattern: ['left', 'right', 'left'] },
  { name: 'Over the Wall', mode: 'strike', beat: 1.06, window: .21, sweep: 1, pattern: ['both', 'right', 'left', 'both'] },
  { name: 'Keeper’s Duel', mode: 'strike', beat: 1.06, window: .17, sweep: 1.15, pattern: ['right', 'both', 'left', 'right', 'left'] },
  { name: 'The Final Kick', mode: 'strike', beat: 1.06, window: .135, sweep: 1.3, pattern: ['both', 'left', 'both', 'right', 'left', 'right', 'both'] },
];

export const CALLS = {
  juggle: { left: 'LEFT FOOT', right: 'RIGHT FOOT', both: 'BOTH FEET' },
  dribble: { left: 'OPEN LEFT', right: 'OPEN RIGHT', both: 'VAULT TACKLE' },
  strike: { left: 'LEFT CORNER', right: 'RIGHT CORNER', both: 'HIGH CENTER' },
};

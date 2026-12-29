export const FIELD = { width: 360, height: 640, margin: 18, breach: 574 };

export const SHIP = {
  hull: 3, speed: 560, keyboardSpeed: 315, radius: 11,
  startY: 535, minY: 284, maxY: 556, shotSpeed: 540
};

export const STRAINS = {
  drifter: { radius: 16, hp: 2, speed: 58, score: 100, sway: 17, colors: ['#acfff6', '#35d7c1', '#14636e', '#0c294d'], lobes: 8 },
  split: { radius: 24, hp: 6, speed: 48, score: 220, sway: 16, colors: ['#ffe6fa', '#ff68ba', '#a6389d', '#401d65'], lobes: 9, splits: true },
  shell: { radius: 22, hp: 11, speed: 40, score: 320, sway: 9, colors: ['#fff7c5', '#ffba53', '#b15a3c', '#502a53'], lobes: 8 },
  dart: { radius: 13, hp: 3, speed: 88, score: 160, sway: 30, colors: ['#fff0ff', '#b49dff', '#655dc5', '#292556'], lobes: 6 },
  fragment: { radius: 10, hp: 1, speed: 75, score: 60, sway: 0, colors: ['#ffdff9', '#ff91d5', '#b63e94', '#471756'], lobes: 6 },
  core: { radius: 35, hp: 38, speed: 30, score: 1100, sway: 21, colors: ['#fff4e4', '#ff797b', '#be3e72', '#452057'], lobes: 12, splits: true }
};

export const BUFFS = {
  rapid: { label: 'OVERDRIVE', color: '#ffe09a', duration: 6 },
  shield: { label: 'SHIELD', color: '#9afdf0', duration: 8 },
  repair: { label: 'REPAIR', color: '#ffa5d1', duration: 0 }
};

// A dot leaves a lane empty. Rows enter from the top at the listed interval.
const legend = { d: 'drifter', s: 'split', a: 'shell', f: 'dart', c: 'core' };
export const LEVELS = [
  { name: 'First Contact', interval: 1.34, rows: ['..d..', '.d.d.', '..s..', 'd...d', '.d.d.', '..s..'] },
  { name: 'Twin Culture', interval: 1.22, rows: ['.d.d.', 's...d', 'd...s', '..f..', '.s.s.', 'd.d.d'] },
  { name: 'Glass Colony', interval: 1.22, rows: ['.s.d.', '..a..', 'f...f', '.d.sd', 'd...s', '..a..', '.f.f.'] },
  { name: 'Quick Bloom', interval: 1.03, rows: ['f...f', '.f.f.', '..a..', 'd.s.d', 'f...s', 's...f', 'f.f.f'] },
  { name: 'Amber Shell', interval: 1.13, rows: ['.a.a.', '..f..', 's...s', '.d.d.', 'a...a', '.f.f.', '..c..'] },
  { name: 'Spore Cascade', interval: .98, rows: ['s...s', '..f..', '.s.s.', 'd.a.d', 'f...f', '.a.s.', 's...a', '..s..'] },
  { name: 'Crimson Core', interval: 1.03, rows: ['.a.a.', 'f...s', '..c..', '.d.d.', 's...f', '.a.a.', 'f.f.f', '..s..'] },
  { name: 'Double Outbreak', interval: .94, rows: ['f.a.f', 's...s', '.f.f.', '.c...', 'd...a', '...c.', 'a...d', '.s.s.', 'f.f.f'] },
  { name: 'Last Barrier', interval: .89, rows: ['a...a', '.f.f.', '..c..', 's...f', '.a.a.', 'f...s', '.c.c.', 'd.a.d', '.s.s.'] },
  { name: 'Patient Zero', interval: .85, rows: ['f.a.f', 's...s', '.c.c.', '..f..', 'a...a', '.s.s.', 'f.c.f', 's...s', '.a.a.', '..c..'] }
].map(level => ({
  ...level,
  formations: level.rows.map(row => Array.from(row, (cell, lane) => ({
    type: legend[cell], x: FIELD.width * (.14 + .18 * lane)
  })).filter(cell => cell.type))
}));

export const PHASES = {
  title: 'ready', playing: 'playing', paused: 'paused', refit: 'paused', victory: 'win', gameover: 'loss'
};

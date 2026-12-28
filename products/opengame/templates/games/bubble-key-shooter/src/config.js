export const FIELD = Object.freeze({
  width: 414,
  height: 736,
  columns: 10,
  radius: 20,
  rowPitch: Math.sqrt(3) * 20,
  firstX: 27,
  firstY: 96,
  floor: 563,
  cannonX: 207,
  cannonY: 651,
  muzzle: 47,
  shotSpeed: 860,
  turnSpeed: 2.15,
  aimLimit: Math.PI * 0.40,
  match: 3,
  popPoints: 40,
  dropPoints: 75,
});

export const PALETTE = {
  R: { light: '#ffb5af', body: '#f35872', dark: '#8a204b', mark: 'heart' },
  Y: { light: '#fff6ae', body: '#ffca53', dark: '#b16a24', mark: 'sun' },
  G: { light: '#c0ffbc', body: '#57d99e', dark: '#1c795f', mark: 'leaf' },
  B: { light: '#b2f8ff', body: '#4ebeea', dark: '#23599f', mark: 'wave' },
  P: { light: '#f4c9ff', body: '#b984f5', dark: '#623698', mark: 'diamond' },
  O: { light: '#ffdab3', body: '#fb965b', dark: '#a84529', mark: 'ring' },
};

// Even rows have ten slots, odd rows have nine. A dot leaves a slot open.
export const STAGES = [
  { name: 'Shore Break', misses: 6, rows: [
    '..RRYYGG..', '.RRYYGG..', '..R.Y.G...',
  ] },
  { name: 'Shell Steps', misses: 6, rows: [
    '.BBRRYYGG.', 'BBRRYYGG.', '.B.R.Y.GG.', 'BB.....G.',
  ] },
  { name: 'Coral Arch', misses: 5, rows: [
    '..RRYYBB..', '.RRYYBB..', '.RR....BB.', 'GG.....GG', 'GG.....GG.',
  ] },
  { name: 'Tide Pools', misses: 5, rows: [
    'YYBBPPGGRR', 'YYBBPGGRR', '.YB.PP.GR.', '..BB.PP..', '..BB.PP...',
  ] },
  { name: 'Palm Split', misses: 5, rows: [
    'GGBB..PPRR', 'GBB..PPRR', 'GGYY..OORR', '.YY...OO.', '..YY..OO..', '..Y....O.',
  ] },
  { name: 'Reef Run', misses: 4, rows: [
    'RRGGYYBBPP', 'RRGYYBBPP', '.GGYYBBPP.', 'OOYY..RRG', 'OOY...RRGG', '.O....RG.',
  ] },
  { name: 'Lagoon Gate', misses: 4, rows: [
    'BBPPOOGGYY', 'BBPPOGGYY', 'RR......GG', 'RR.....GG', '.RR....GG.', '.YY....BB', '..YY...BB.',
  ] },
  { name: 'Sunken Steps', misses: 4, rows: [
    'OOBBRRGGPP', 'OOBRRGGPP', '.OBRRGGP..', '.YYRRG...','..YYOO....', '...OO....', '...OBB....', '....BB...',
  ] },
  { name: 'Neon Current', misses: 3, rows: [
    'RRYYPPBBOO', 'RYYPPBBOO', 'GGYYPPBBOO', 'GG.RR.OO.', '.GG.RR.BB.', '..GG..BB.', '...PPBBB..', '...PP....',
  ] },
  { name: 'Midnight Reef', misses: 3, rows: [
    'PPOORRYYGG', 'PPOORYYGG', 'BB..RR..OO', 'BB..YY.OO', '.BB.YY.OO.', '.PP.GG.BB', '..PPGG.BB.', '..RR.OO..', '...R.O....',
  ] },
];

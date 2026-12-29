export const FIELD = Object.freeze({
  width: 390, height: 694, left: 14, right: 376, roof: 105,
  radius: 16.5, diameter: 36, rowStep: 31.18, columns: 10,
  launchX: 195, launchY: 600, dangerY: 522,
  shotSpeed: 760, maxAngle: 1.22, matchSize: 3,
});

export const SCORING = Object.freeze({ pop: 100, drop: 180, bank: 75, maxMultiplier: 5 });

export const FRUIT = Object.freeze({
  S: { name: 'Strawberry', light: '#ffb0b4', mid: '#ff537b', dark: '#a7115a', ink: '#ffecd1' },
  M: { name: 'Mango', light: '#fff1a4', mid: '#ffbe39', dark: '#bf5814', ink: '#fff5ce' },
  L: { name: 'Lime', light: '#defe9a', mid: '#88db40', dark: '#287d39', ink: '#f5ffd5' },
  B: { name: 'Blueberry', light: '#a6edff', mid: '#42aaff', dark: '#2448aa', ink: '#d9faff' },
  G: { name: 'Grape', light: '#efc3ff', mid: '#b56af6', dark: '#6427ab', ink: '#f7e1ff' },
  O: { name: 'Orange', light: '#ffd2a0', mid: '#ff8a44', dark: '#ba4026', ink: '#fff1b4' },
});

// Each string is a row. Odd rows indent half a cell and have nine slots.
export const LEVELS = [
  { name: 'First Squeeze', misses: 6, opening: 'SMLSM', rows: [
    '.SSMMMLLL.', '.SSMMLLL.', '..SMMMLL..', '..SS.LL..', '..BB......',
  ] },
  { name: 'Berry Cove', misses: 6, opening: 'BSSMB', rows: [
    'SSSBBBBMMM', 'SSBB.BMMM', '.SBB.BBMM.', '..BSSMB..', '...SSMM...',
  ] },
  { name: 'Lime Lagoon', misses: 5, opening: 'MLBLS', rows: [
    'LLSSMMBBLL', 'LLSSMBBLL', '.LSSMBBL..', '.LSMMBLL.', '..LL.BB...', '..MM.BB..',
  ] },
  { name: 'Grape Escape', misses: 5, opening: 'GBSLG', rows: [
    'GGSSBBLLGG', 'GGSSBLLGG', '.GS.B..GG.', '.GGGBBLL.', '..SS.BLL..', '..SS.BB..',
  ] },
  { name: 'Citrus Reef', misses: 5, opening: 'OBMLO', rows: [
    'OOLLMMBBOO', 'OOLLMBBOO', '.OLLMBBBO.', '..MLLBB..', '..OMM.LL..', '..OO.LL..',
  ] },
  { name: 'Juice Junction', misses: 5, opening: 'LSGOB', rows: [
    'SOGGBBMMLS', 'SSGGBBMML', '.SGG.BMM..', '.SLOBMOO.', '..LL.BGO..', '..SS.GG..', '...SSGG...',
  ] },
  { name: 'Island Hop', misses: 4, opening: 'GBMSL', rows: [
    'SS..BB..LL', 'SSB.BBLLL', '.SSBB.LLL.', '..GMOLG..', '..GGMMGG..', '.BBGMMSS.', '.BBB..SSS.',
  ] },
  { name: 'Rainbow Tides', misses: 4, opening: 'BMSLGO', rows: [
    'SSMMLLBBGG', 'SMM.LBBGG', '.OOMLLBGG.', '.OOOLBBG.', '..GB.OOS..', '..GBMMSS.', '..GBMMSS..', '....M....',
  ] },
  { name: 'Orchard Rush', misses: 4, opening: 'SOBGML', rows: [
    'GGBOOSMLLL', 'GBBOOSMLL', '.GB.OOMLL.', '.GGSSOMM.', '..GBSMMO..', '.BBBSLLO.', '..BBL.LOO.', '..SS..GG.',
  ] },
  { name: 'The Big Squeeze', misses: 4, opening: 'GOLBMS', rows: [
    'OSGGBBLSMO', 'OSGGBLSMO', 'OOSGBLSMMO', '.OSMBLBO.', '..SGMLOO..', '.SBGMLOO.', '.SSBBGLLL.', '..MBBGG..', '...MMGG...',
  ] },
];

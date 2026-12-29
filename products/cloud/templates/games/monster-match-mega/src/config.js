export const RULES = {
  frameLimit: 0.05,
  cascadeDelay: 0.24,
  comboWindow: 2.6,
  maxCombo: 5,
  pointsPerTile: 100,
};

export const MONSTERS = [
  { name: 'Melon', light: '#ffc4ef', base: '#f26fb4', shade: '#b8296d', ink: '#501840' },
  { name: 'Sprout', light: '#f3ffac', base: '#bee65a', shade: '#599825', ink: '#263919' },
  { name: 'Splash', light: '#c3fbff', base: '#63dcea', shade: '#2377ac', ink: '#103957' },
  { name: 'Ember', light: '#ffecad', base: '#ffba4e', shade: '#c46324', ink: '#5a2c23' },
  { name: 'Boo', light: '#ede0ff', base: '#b48bfa', shade: '#6643bf', ink: '#35225b' },
  { name: 'Poppy', light: '#ffdbc8', base: '#ff866f', shade: '#c34354', ink: '#66283e' },
];

export const MODES = {
  pop: { name: 'Pop', label: 'POP GROUPS', help: 'Tap a group of 2+ matching monsters. Bigger groups score more.', stat: 'POPS', unit: 'MONSTERS', accent: '#f7a8d8' },
  link: { name: 'Connect', label: 'CONNECT PAIRS', help: 'Tap two matching monsters. A clear path can turn up to twice.', stat: 'LINKS', unit: 'PAIRS', accent: '#90e9fa' },
  classic: { name: 'Classic', label: 'MATCH THREE', help: 'Swipe neighbors or tap them in order to line up 3 or more.', stat: 'MATCHES', unit: 'MONSTERS', accent: '#d9fc83' },
};

// Digits are monster colors, dots are empty cells. Connect paths may use the outside rim.
export const LEVELS = [
  { mode: 'pop', name: 'Jelly Patch', goal: 22, moves: 10, grid: [
    '001122', '001122', '330011', '330011', '223300', '223300',
  ] },
  { mode: 'pop', name: 'Sugar Tumble', goal: 37, moves: 13, grid: [
    '0021344', '0221134', '3100244', '3110223', '4233440', '4223340', '0011220',
  ] },
  { mode: 'pop', name: 'Prism Pile', goal: 46, moves: 19, grid: [
    '50122440', '55123200', '11003445', '21203355', '22115542', '33001542', '34452110', '04452230',
  ] },
  { mode: 'link', name: 'Twin Tide', goal: 12, moves: 15, grid: [
    '001122', '334400', '123023', '123023',
  ] },
  { mode: 'link', name: 'Moon Maze', goal: 18, moves: 20, grid: [
    '012340', '012340', '230015', '235515', '442233', '001155',
  ] },
  { mode: 'link', name: 'Neon Nest', goal: 24, moves: 25, grid: [
    '01234012', '01234034', '45235145', '45235123', '32001120', '34015545',
  ] },
  { mode: 'classic', name: 'Triple Scoop', goal: 24, moves: 12, colors: 4, grid: [
    '010232', '202313', '131020', '023132', '310203', '132031',
  ] },
  { mode: 'classic', name: 'Sugar Rush', goal: 39, moves: 14, colors: 5, grid: [
    '0121314', '2302032', '1413240', '0324101', '2130414', '1402023', '3214332',
  ] },
  { mode: 'classic', name: 'Midnight Mix', goal: 52, moves: 16, colors: 6, grid: [
    '01213145', '23020325', '14132401', '05241015', '21304142', '14025230', '32143325', '50231443',
  ] },
];

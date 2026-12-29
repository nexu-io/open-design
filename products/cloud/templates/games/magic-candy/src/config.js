export const GAME = {
  comboSeconds: 4.5,
  pairPoints: 100,
  comboPoints: 40,
  stagePoints: 500,
  maxFrameSeconds: 0.05,
};

// Each candy has its own silhouette and stamped mark, as well as a distinct hue.
export const CANDIES = [
  { light: '#ffc1de', face: '#f75fa2', deep: '#9f245e', shape: 'round', mark: 'heart' },
  { light: '#ffe9b7', face: '#ffad53', deep: '#a94824', shape: 'square', mark: 'ring' },
  { light: '#c7fff1', face: '#54dfc2', deep: '#187a70', shape: 'diamond', mark: 'star' },
  { light: '#ded1ff', face: '#a487ff', deep: '#5c3ba6', shape: 'hex', mark: 'moon' },
  { light: '#fff6a3', face: '#e8d052', deep: '#8d6d1b', shape: 'round', mark: 'sun' },
  { light: '#c2e7ff', face: '#59baff', deep: '#265f9e', shape: 'square', mark: 'drop' },
  { light: '#ffe1d3', face: '#ff775f', deep: '#ad383c', shape: 'hex', mark: 'bolt' },
  { light: '#edffbc', face: '#a3e365', deep: '#417b36', shape: 'diamond', mark: 'leaf' },
  { light: '#ffd0fa', face: '#d971da', deep: '#832b82', shape: 'diamond', mark: 'cross' },
  { light: '#e3e9ff', face: '#8698ed', deep: '#4857ab', shape: 'hex', mark: 'bars' },
];

// Routes start at column,row (zero-based), followed by steps. Only the endpoints
// are shown in play. The stored routes document a complete solution for editors.
const DRAFTS = [
  ['Sugar Lesson', 3, 24, '00RR 01R 02RRU'],
  ['Taffy Turn', 4, 32, '01UR 20RDD 11RDL 02DRRR'],
  ['Secret Center', 4, 33, '01URR 30DD 11RDL 02D 13RR'],
  ['Marmalade Bend', 5, 42, '01URR 30RDDD 11RRDD 04UURR 23LDRRR'],
  ['Caramel Corners', 5, 46, '00RRD 30RDL 02UR 12RRRD 03DRR 13RRDR'],
  ['Bonbon Garden', 6, 58, '01URD 20RRRDD 21RRDL 04UURR 05RUURR 34RRUL 24DRRR'],
  ['Twilight Tangle', 6, 63, '00RRD 30RRDDD 11LDRR 31RDL 05UURR 34URDRDL 24LDRR'],
  ['Prism Parade', 7, 76, '00RRRD 40RRDDL 03UURR 32RUR 04RUUR 15RUURR 44RUR 05DRRRUU 55LDRRUU'],
  ['Sugar Labyrinth', 7, 82, '01URR 30RRR 11RRRDDD 51RDL 04UURRR 13RRDLDRR 53RDLD 05DRUU 26RRRRU'],
  ['Midnight Confection', 8, 106, '11LURRR 40RRR 34UULURR 51RRDLL 05UUURD 42DDRD 23DDDRURD 53RRDDD 14DDLDRRRR 64DDLDRR'],
];

export const LEVELS = DRAFTS.map(([name, size, seconds, routes]) => ({
  name,
  size,
  seconds,
  routes: routes.split(' ').map((route) => {
    const steps = { U: -size, D: size, L: -1, R: 1 };
    let cell = Number(route[1]) * size + Number(route[0]);
    return [cell, ...Array.from(route.slice(2), (step) => (cell += steps[step]))];
  }),
}));

export const MODES = {
  puzzle: { label: 'Puzzle', rule: 'Join each pair and fill every tile.' },
  rush: { label: 'Rush', rule: 'Fill the board before time runs out.' },
};

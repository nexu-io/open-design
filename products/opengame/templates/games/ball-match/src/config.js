export const RULES = {
  columns: 6,
  rows: 7,
  minChain: 3,
  orbChain: 6,
  blastRadius: 1.5,
  chargeSize: 15,
  relaxedMoves: 5,
  fallGravity: 44,
};

export const COLORS = [
  { name: 'Berry', hex: '#f13178', light: '#ffafcb' },
  { name: 'Lemon', hex: '#f6b315', light: '#fff0a1' },
  { name: 'Mint', hex: '#05bd92', light: '#9dfede' },
  { name: 'Sky', hex: '#2299ee', light: '#a5efff' },
  { name: 'Grape', hex: '#8c4af7', light: '#d9baff' },
  { name: 'Melon', hex: '#f66734', light: '#ffcc96' },
];

// Digits index the palette. Each opening is read from top to bottom.
const openings = [
  ['002311', '002311', '400335', '442235', '512204', '511004', '352442'],
  ['113025', '141225', '441350', '001355', '032211', '352204', '355044'],
  ['250033', '225331', '421531', '440511', '005240', '503244', '513220'],
  ['440125', '404155', '334152', '233004', '212504', '211534', '550033'],
  ['055314', '054311', '223410', '032440', '332120', '351225', '551030'],
  ['334050', '233550', '420501', '442112', '012320', '011324', '552344'],
];

export const STAGES = [
  { name: 'First Fizz', moves: 13, goals: [[0, 12], [2, 10]], opening: 0, shift: 0 },
  { name: 'Lemon Loop', moves: 14, goals: [[1, 15], [4, 12]], opening: 1, shift: 0 },
  { name: 'Blue Swirl', moves: 15, goals: [[3, 16], [5, 14]], opening: 2, shift: 0 },
  { name: 'Soda Spiral', moves: 17, goals: [[4, 15], [1, 14], [0, 12]], opening: 3, shift: 0 },
  { name: 'Peach Rush', moves: 17, goals: [[5, 17], [2, 15], [3, 13]], opening: 4, shift: 0 },
  { name: 'Midnight Pop', moves: 18, goals: [[3, 19], [4, 16], [0, 14]], opening: 5, shift: 0 },
  { name: 'Sugar Current', moves: 18, goals: [[2, 20], [3, 18], [4, 15]], opening: 0, shift: 2, mirror: true },
  { name: 'Prism Party', moves: 19, goals: [[5, 20], [1, 19], [2, 16]], opening: 1, shift: 1, mirror: true },
  { name: 'Bubble Bloom', moves: 19, goals: [[4, 21], [1, 19], [0, 18]], opening: 2, shift: 4, mirror: true },
  { name: 'Candy Cyclone', moves: 20, goals: [[1, 20], [2, 19], [4, 16], [5, 15]], opening: 3, shift: 1, mirror: true },
  { name: 'Glass Garden', moves: 20, goals: [[3, 21], [4, 20], [0, 18], [2, 17]], opening: 4, shift: 3, mirror: true },
  { name: 'Grand Pop', moves: 21, goals: [[0, 22], [1, 20], [3, 19], [5, 18]], opening: 5, shift: 2, mirror: true },
];

export function openingFor(stage) {
  return openings[stage.opening].flatMap(line => {
    const row = [...line];
    if (stage.mirror) row.reverse();
    return row.map(digit => (Number(digit) + stage.shift) % COLORS.length);
  });
}

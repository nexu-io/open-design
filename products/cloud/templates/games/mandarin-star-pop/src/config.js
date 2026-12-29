export const VIEW = { width: 405, height: 720 };
export const BOARD = { left: 25, top: 247, width: 355, height: 350 };
export const RULES = {
  minimumGroup: 2,
  pointsPerStarSquared: 5,
  clearBonus: 250,
  settleSeconds: 0.27,
  maxFrameSeconds: 0.05,
};

// Each tile has a distinct seal as well as its own color.
export const PALETTE = [
  { light: '#ffb485', face: '#ef6657', shade: '#a92d3b', edge: '#631e2b', ink: '#ffe4b8' },
  { light: '#a8edac', face: '#58bb84', shade: '#22795c', edge: '#124937', ink: '#e9ffd0' },
  { light: '#ffe59b', face: '#edb84b', shade: '#a96325', edge: '#694019', ink: '#fff4c6' },
  { light: '#a5e8f1', face: '#5ca8d7', shade: '#3865a4', edge: '#283b72', ink: '#e5f9ff' },
  { light: '#e5b9f5', face: '#aa77d3', shade: '#704598', edge: '#472d66', ink: '#fff0ff' },
];

// Rows are authored top to bottom. R/J/G/B/V map to the palette above; dots are empty.
export const LEVELS = [
  { rank: 'Court Clerk', target: 480, decree: 'Your desk comes with a brush and an alarming pile of paperwork.',
    rows: ['RRJJGG', 'RRJJGG', 'RJJBGG', 'GGRBBJ', 'GGRBBJ', 'JJRRBG', 'JJRRBG'] },
  { rank: 'Seal Keeper', target: 660, decree: 'You may now stamp the paperwork instead of writing it.',
    rows: ['RRGJJB', 'RBGJJB', 'JBBGGR', 'JBRGGR', 'GRRRJB', 'GJJJBB', 'GGJBJJ', 'RRGGBB'] },
  { rank: 'Court Scribe', target: 850, decree: 'The emperor requests shorter memos. This decree took six pages.',
    rows: ['RRBGJJB', 'JBBRGJB', 'JGRRGGV', 'GGRVJJV', 'GJVVJBB', 'RRVBBGG', 'RBBGGJJ', 'BRRGJJB'] },
  { rank: 'County Magistrate', target: 1050, decree: 'Every village goat is now officially your problem.',
    rows: ['RR.BJJG', 'GBBJJRG', 'GRRBGGB', 'JJRVGGB', 'JRVVVBJ', 'VVBRRJJ', 'VJBGGRR', 'JJBBGGR'] },
  { rank: 'Palace Treasurer', target: 1250, decree: 'The imperial budget balances if nobody counts the lanterns.',
    rows: ['RRGVJJBB', 'RBBVGJBR', 'JJBVGGRR', 'JGGRRVBJ', 'BGRJJVVJ', 'BBGJBVGG', 'RVVBBGRR', 'RRVVGBRJ'] },
  { rank: 'Court Censor', target: 1450, decree: 'You may criticize everyone. Please begin with the paperwork.',
    rows: ['RR.BVJ.G', 'RBBVVJJG', 'JBRRBGGB', 'JGRBGGVB', 'GGVBRRVJ', 'BVVJRRJJ', 'BBJJBVGG', 'RRJGGBVR', 'RRGGVVRR'] },
  { rank: 'Deputy Minister', target: 1650, decree: 'The committee has appointed you to chair another committee.',
    rows: ['GGJBRRVV', 'GJJBBRVJ', 'RBBJJVGG', 'RVBJJBGG', 'RVVGRRJJ', 'JGGVBBJR', 'JJGGBBVR', 'BGVRRGVV', 'BBVRRGVV'] },
  { rank: 'Grand Minister', target: 1850, decree: 'Congratulations. Even your tea now has an assistant.',
    rows: ['VVBGRRJJ', 'VBBGJRJG', 'BGRRJJGG', 'BGVRRBVV', 'JGVBBBVJ', 'JRRVGGJB', 'BRVVGJJB', 'BBJGGVVR', 'GJJGVRRR'] },
  { rank: 'Grand Councillor', target: 2050, decree: 'The emperor values your advice, especially when it agrees with his.',
    rows: ['.VRJGBV.', 'VVRRBBVG', 'JBRJBBGG', 'JBBJJGRV', 'GGVRRBRV', 'GRVGJBBJ', 'RRBGJGVJ', 'RJJBGGRR', 'VVJBGVRR'] },
  { rank: 'Chancellor', target: 2300, decree: 'The court salutes you. The paperwork salutes you, too.',
    rows: ['RRVJBVGG', 'RBVJBGGR', 'JBBVRRRG', 'JGJVRVGG', 'GGJJBBVJ', 'RVBGBBVJ', 'RVBGJJRJ', 'VVGGJBRR', 'VVGRBBRR'] },
];

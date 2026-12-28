export const RULES = {
  laneWidth: 2.65,
  steering: 12,
  hull: 3,
  maxPower: 5,
  maxCharge: 3,
  boostDistance: 20,
  boostSpeed: 1.22,
  firstRow: 25,
  finishRunout: 19,
  baseSpeed: 13,
  speedStep: 1.05,
};

export const PALETTE = {
  asphalt: 0x18212d, concrete: 0x323e4b, steel: 0x75879c,
  rubber: 0x191d24, lime: 0xdfff4f, pickup: 0x55f4da,
  gate: 0xffb34d, hazard: 0xff6350, fog: 0x090f1c,
};

// Left, center, right. + = gear, X = spike strip, 1–5 = barrier rating, . = open.
const course = (name, briefing, spacing, rows) => ({ name, briefing, spacing, rows: rows.split(' ') });
export const STAGES = [
  course('Shakedown', 'Collect gears to power up. Match the number on a barrier to smash it.', 19,
    '.+. .1. +.X 2.. X.+ ..3 .+. .4X X.+ 4X5'),
  course('Switchback', 'Weave across the strip to line up your hits.', 18.5,
    '+.. 1.+ X.2 .+. +2X 3X. .X+ X.4 +4X 5X4 X5.'),
  course('Hot Lap', 'Fill all three boost segments, then swipe up or press Space.', 18,
    '.+X .1+ .X2 +.. 3.X X+. .4X +X. 5.4 X5X .+. 5X5'),
  course('Crossfire', 'Watch both outside lanes before you commit.', 17.5,
    'X+. +X. 2.X .+X X3. ..+ 4X. X.5 +X. 5.X .X5 X5X'),
  course('Underpass', 'Steel barriers come sooner. Look two rows ahead.', 17,
    '.++ X2. +.X 3X+ X.4 +X. 5.X .5X X.5 +.X 5X. X5X .55'),
  course('Redline', 'Use the open lane to skip a barrier above your power.', 16.5,
    '+.X 4+. X2+ .X3 +4X 5X. .X+ X55 5.X .+X X5. 5X5 X.5'),
  course('Blind Corner', 'Gear and danger alternate sides through the middle sector.', 16.5,
    '.+X X1+ +X3 4X. X.+ .4X 5X+ X.5 +X5 5.X X5X .X+ 5X5 X5.'),
  course('Foundry', 'Keep your hull intact through packed rows of steel.', 16,
    '++X X+2 3X+ X4. ..5 +X. 5.X X5X .X5 +X5 5.. X5X 5X. .55'),
  course('Overdrive', 'Bank your boost before the final chain of barriers.', 16,
    '+X. 1.+ .X2 X+3 4X+ X.5 +5X 5.X X55 5X+ .5X X.5 55X X5X 5X5'),
  course('Master Circuit', 'The fastest run. Thread the spikes and break the final wall.', 15.5,
    'X+. +1X 2X+ .3X X+4 5X. X5+ .X5 55X X5X 5.X .X5 X55 5X5 X5X 555'),
];

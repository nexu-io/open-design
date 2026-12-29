export const FIELD = {
  width: 432,
  height: 768,
  top: 104,
  bottom: 660,
  shipX: 109,
  shipRadius: 13,
  steering: 565,
  trackerLockRange: 114,
  step: 1 / 60,
  maxFrame: 0.05,
  points: 10,
  rewindSeconds: 3,
  rewindRate: 2,
  chargePerPass: 0.20,
};

export const PALETTE = {
  ink: '#070a18',
  cyan: '#61f6ff',
  ice: '#d6ffff',
  blue: '#5476ff',
  violet: '#ac83ff',
  pink: '#ff638c',
  amber: '#ffc277',
  red: '#ff3f64',
};

const lanes = [166, 273, 382, 491, 598];
const encounters = {
  B: { type: 'block', width: 48, height: 106 },
  S: { type: 'sine', width: 46, height: 88 },
  T: { type: 'tracker', width: 50, height: 72 },
  G: { type: 'gate', width: 38 },
};

// Each code chooses an obstacle and its vertical lane. A gate's lane is its opening.
function stage(name, briefing, speed, interval, gap, phrase) {
  const patterns = phrase.split(' ').map((code, index) => ({
    ...encounters[code[0]],
    lane: lanes[Number(code[1]) - 1],
    at: 0.9 + index * interval,
    polarity: index % 2 ? -1 : 1,
  }));
  return { name, briefing, speed, gap, patterns };
}

export const STAGES = [
  stage('First Signal', 'Find your line through static barriers.', 174, 1.39, 165,
    'B3 B2 B4 B1 B4 B2 B5 B3 B4 B2'),
  stage('Pulse Alley', 'Sine movers sweep across your flight path.', 184, 1.31, 160,
    'B3 S2 B5 S4 B2 S3 S4 B1 S2 B4 S3'),
  stage('Glass Current', 'Read the rhythm of consecutive sweeps.', 194, 1.26, 155,
    'S3 S4 B2 S2 S4 B3 S2 S3 B5 S4 S2 B3'),
  stage('Ghost Lock', 'Trackers follow your altitude until they lock.', 200, 1.20, 150,
    'B2 T3 S4 T2 B4 T4 S2 T3 B5 T2 S4 T3'),
  stage('Piston Row', 'Slip through the openings as the pistons move.', 207, 1.25, 152,
    'G3 B3 G2 S4 G4 B2 G3 T2 G2 B4 G4 G3'),
  stage('Red Shift', 'Switch lanes between trackers and closing gates.', 215, 1.15, 143,
    'S3 T2 G4 B2 T4 G2 S3 T3 G3 S4 G4 T2 G2'),
  stage('Prism Fold', 'Sweeps lead into tighter piston openings.', 223, 1.10, 134,
    'G3 S2 S4 G2 T4 G4 S3 G3 T2 G4 S2 G2 T3 G3'),
  stage('Night Relay', 'Fast alternating hazards leave little room to coast.', 230, 1.07, 128,
    'T3 G2 S4 G4 T2 G3 S2 T4 G2 S3 G4 T2 G2 T3 G3'),
  stage('Zero Hour', 'Chain sharp lane changes through the last relay.', 239, 1.04, 119,
    'G2 T3 G4 S2 G3 T4 G2 S4 G4 T2 G3 S2 G4 T3 G2 G3'),
  stage('Last Transmission', 'Fly the full gauntlet at maximum speed.', 248, 1.00, 110,
    'S3 G4 T2 G2 G4 T4 G3 S2 G4 G2 T3 G3 S4 G2 T4 G4 G2 G3'),
];

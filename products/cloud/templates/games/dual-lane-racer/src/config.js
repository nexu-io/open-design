export const TRACK = {
  width: 400,
  height: 800,
  horizon: 326,
  carY: 540,
  lanes: [[91, 163], [237, 309]],
};

export const RULES = {
  maxStep: 1 / 30,
  laneShift: 0.19,
  contact: 0.09,
  hitWidth: 28,
  firstGate: 2.65,
  finishDelay: 0.78,
  fuelPoints: 100,
  comboPoints: 15,
  comboCap: 12,
};

export const COLORS = {
  cyan: { light: '#e1fcff', mid: '#3cecff', dark: '#08729e', shade: '#0d2b57' },
  pink: { light: '#ffe5f3', mid: '#ff5bac', dark: '#a22172', shade: '#411843' },
  fuel: '#ffe67c',
  hazard: '#ff8869',
};

// Each beat is left highway / right highway. a/b = fuel, A/B = barrier, - = empty.
// Letters a/A mark the left lane of that highway. Combine letters for a two-object gate.
export const STAGES = [
  { name: 'Sunset Run', beat: 1.10, sight: 2.25, speed: 118, gates: 'a/b -/B b/- -/a A/- a/B -/b b/- B/a a/- -/b b/a' },
  { name: 'Neon Entry', beat: 1.02, sight: 2.15, speed: 128, gates: 'a/b b/- -/a a/B B/b b/- -/A A/a a/B b/b a/a -/B b/b' },
  { name: 'Cross Pulse', beat: 0.95, sight: 2.08, speed: 140, gates: 'a/b A/a b/b a/B -/a B/- b/b a/a A/B b/b -/a B/- a/b b/a' },
  { name: 'Slipstream', beat: 0.89, sight: 2.00, speed: 153, gates: 'a/b aB/A b/a a/b B/a aB/bA b/a A/B b/b a/- -/a B/b b/a a/b b/a' },
  { name: 'Night Split', beat: 0.83, sight: 1.92, speed: 167, gates: 'b/a a/B aB/bA b/a A/b a/aB b/b B/A a/a b/A aB/bA b/aB A/b b/a a/b b/a' },
  { name: 'Overpass', beat: 0.77, sight: 1.84, speed: 182, gates: 'a/b bA/aB a/b b/a A/B aB/bA b/a -/b aB/a bA/B A/b a/a B/- b/b a/a bA/bA a/b' },
  { name: 'Heatwave', beat: 0.72, sight: 1.76, speed: 198, gates: 'b/b aB/aB bA/bA a/a b/aB B/b a/b aB/aB b/bA a/a A/A b/b a/b B/a bA/bA a/aB b/b a/a' },
  { name: 'Afterimage', beat: 0.67, sight: 1.69, speed: 215, gates: 'aB/bA bA/aB a/b b/a A/B b/b a/a bA/bA aB/aB b/a B/A a/b aB/aB bA/bA A/B a/b b/a aB/bA bA/aB' },
  { name: 'Redline', beat: 0.61, sight: 1.60, speed: 233, gates: 'a/b b/a aB/bA bA/aB A/A aB/aB b/b a/a B/B bA/bA aB/aB b/a a/b bA/aB aB/bA b/a A/B a/b bA/aB aB/bA' },
  { name: 'Highway Zero', beat: 0.55, sight: 1.52, speed: 252, gates: 'bA/aB aB/bA bA/aB a/a b/b aB/aB bA/bA B/A b/a a/b bA/aB aB/bA A/B a/a b/b aB/aB bA/bA aB/aB b/a a/b bA/aB aB/bA' },
];

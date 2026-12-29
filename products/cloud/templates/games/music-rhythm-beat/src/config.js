export const RULES = {
  perfectWindow: 0.065,
  goodWindow: 0.145,
  goodAccuracy: 0.7,
  clearAccuracy: 0.65,
  countInBeats: 4,
  endHold: 0.66,
  comboStep: 10,
  maxMultiplier: 3,
};

export const LANES = [
  { color: '#48eaff', light: '#d7fcff', ink: '#117aa2', key: 'D', pitch: 0 },
  { color: '#a88aff', light: '#ede2ff', ink: '#5948b5', key: 'F', pitch: 3 },
  { color: '#ff70c7', light: '#ffddf3', ink: '#a9327b', key: 'J', pitch: 7 },
  { color: '#ffd17e', light: '#fff2c9', ink: '#b87825', key: 'K', pitch: 12 },
];

export const FIELD = {
  spawn: 0.18,
  hit: 0.81,
  end: 0.94,
  topWidth: 0.68,
  hitWidth: 0.91,
};

// A bar spans four beats. Use 8 characters for eighths or 16 for sixteenths.
// 1–4 are lanes, A–D are two-lane chords, and a dot is a rest.
const CHORDS = { A: [0, 2], B: [1, 3], C: [0, 3], D: [1, 2] };

export const STAGES = [
  { name: 'City Circuit', bpm: 96, difficulty: 'Warm-up', root: 45, accent: '#65f3ff', approach: 1.72, groove: 'pulse',
    bars: ['1...2...', '3...4...', '1.2.3.4.', '4...2.1.'], order: '01012320' },
  { name: 'Glass Avenue', bpm: 104, difficulty: 'Easy', root: 48, accent: '#7cf9d7', approach: 1.62, groove: 'pulse',
    bars: ['1..23...', '4..32.1.', '2.3..4..', '4.3.2.1.'], order: '01201321' },
  { name: 'Midnight Metro', bpm: 112, difficulty: 'Easy', root: 46, accent: '#71baff', approach: 1.54, groove: 'garage',
    bars: ['1.23..4.', '2..34.1.', '4.3..21.', '1.A.2.4.'], order: '01021230' },
  { name: 'Violet Static', bpm: 120, difficulty: 'Medium', root: 43, accent: '#bb91ff', approach: 1.45, groove: 'garage',
    bars: ['12..34..', '4.2.13..', 'B...A.2.', '3.41.2.4'], order: '01201323' },
  { name: 'Voltage Bloom', bpm: 126, difficulty: 'Medium', root: 47, accent: '#ff8bcf', approach: 1.36, groove: 'club',
    bars: ['1.3.24.2', '4.2.31.3', 'A.2.B.3.', '12.34.2C'], order: '01021323' },
  { name: 'Zero Gravity', bpm: 132, difficulty: 'Hard', root: 42, accent: '#72e8ff', approach: 1.27, groove: 'club',
    bars: ['C.23.41.', '4.321.2.', 'D.14.B3.', '1.2.3..414..23..'], order: '01201323' },
  { name: 'Prism Break', bpm: 138, difficulty: 'Hard', root: 48, accent: '#ffca89', approach: 1.18, groove: 'breaks',
    bars: ['12.4B.31', '43.2A.24', '1..24.3.2.3.4.1.', 'D.1C.4A.'], order: '01201323' },
  { name: 'Laser Current', bpm: 144, difficulty: 'Expert', root: 44, accent: '#ff8bb4', approach: 1.1, groove: 'breaks',
    bars: ['A.2413.B', 'C31.D24.', '1.2.34..2.3.41..', '4.3.12..B.2.34..'], order: '01213203' },
  { name: 'Blacklight Drive', bpm: 150, difficulty: 'Expert', root: 45, accent: '#caa1ff', approach: 1.03, groove: 'drive',
    bars: ['A2.3B1.4', 'C.14D.23', '1.23..4.D.3.21..', '4.32..1.C.2.34..'], order: '0123132033' },
  { name: 'Neon Overdrive', bpm: 156, difficulty: 'Master', root: 41, accent: '#ffad8c', approach: 0.96, groove: 'drive',
    bars: ['A.23C.41B.32D.14', 'C.4.321.B.1.234.', 'D12.A43.', '1.234.32C.412.3.'], order: '0123012323' },
];

export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function compileStage(stage) {
  const beat = 60 / stage.bpm;
  const firstBeat = beat * RULES.countInBeats;
  const bars = [...stage.order].map(index => stage.bars[Number(index)]);
  const notes = bars.flatMap((bar, measure) => [...bar].flatMap((slot, step) => {
    if (slot === '.') return [];
    const time = firstBeat + beat * (measure * 4 + step * 4 / bar.length);
    return (CHORDS[slot] ?? [Number(slot) - 1]).map(lane => ({ lane, time, judged: false }));
  }));
  return { beat, firstBeat, musicEnd: firstBeat + bars.length * 4 * beat, notes };
}

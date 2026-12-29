export const FIELD = {
  width: 360,
  rail: 174,
  layer: 29,
  hover: 44,
  settle: 0.16,
  maxFrame: 0.04,
};

export const PALETTES = {
  aurora: [193, 213, 246, 272, 301, 161],
  orchid: [260, 283, 306, 331, 228],
  prism: [172, 212, 253, 294, 335, 41],
  ember: [8, 25, 44, 337, 291],
  voltage: [163, 187, 207, 95, 246],
};

export const STAGES = [
  { name: 'First Light', layers: 6, width: 160, speed: 112, ramp: 7, perfect: 9, palette: 'aurora' },
  { name: 'Night Shift', layers: 7, width: 152, speed: 132, ramp: 8, perfect: 8, palette: 'orchid' },
  { name: 'Prism Rise', layers: 8, width: 148, speed: 149, ramp: 8, perfect: 8, palette: 'prism' },
  { name: 'Side Current', layers: 9, width: 144, speed: 161, ramp: 9, perfect: 7, palette: 'voltage', pulse: .16 },
  { name: 'Afterburn', layers: 10, width: 138, speed: 177, ramp: 10, perfect: 7, palette: 'ember' },
  { name: 'Violet Run', layers: 11, width: 132, speed: 188, ramp: 11, perfect: 6, palette: 'orchid', pulse: .18 },
  { name: 'Glass Signal', layers: 12, width: 126, speed: 202, ramp: 12, perfect: 6, palette: 'aurora', pulse: .21 },
  { name: 'Arc Flash', layers: 13, width: 120, speed: 217, ramp: 13, perfect: 5, palette: 'voltage', pulse: .23 },
  { name: 'Redline', layers: 14, width: 114, speed: 230, ramp: 14, perfect: 5, palette: 'ember', pulse: .25 },
  { name: 'Zenith', layers: 15, width: 108, speed: 249, ramp: 15, perfect: 4, palette: 'prism', pulse: .30 },
];

export const stageNumber = (index) => String(index + 1).padStart(2, '0');

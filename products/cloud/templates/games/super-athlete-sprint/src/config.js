export const VIEW = { maxPixelRatio: 2 };
export const PALETTE = {
  night: '#161932', violet: '#523e77', gold: '#ffd571', cream: '#fff3dd',
  coral: '#ff766e', aqua: '#84ffe0', ink: '#221936',
  athletes: [
    { top: '#a577f3', dark: '#493581', trim: '#e5cdff', skin: '#97563f', light: '#e3a477', hair: '#2b172b' },
    { top: '#ffb24d', dark: '#a94737', trim: '#fff0a3', skin: '#c87455', light: '#ffc697', hair: '#261a34' },
    { top: '#4ed3c5', dark: '#235666', trim: '#c6fff5', skin: '#874635', light: '#c98158', hair: '#19172e' }
  ]
};
export const ATHLETICS = {
  countdown: 2.4,
  cadence: .255,
  cadenceTolerance: .077,
  minimumTap: .12,
  hurdleLead: .35,
  throwLead: .29,
  approach: 1.15
};

export const EVENTS = {
  sprint: { name: 'Sprint', hint: 'Tap STRIDE in rhythm. Beat both rivals to the line.' },
  hurdles: { name: 'Hurdles', hint: 'Build speed, then tap JUMP when the timing bar lights up.' },
  throw: { name: 'Discus', hint: 'Build speed, then tap RELEASE when the timing bar lights up.' }
};

// Race lengths and rival speeds are in meters and meters per second.
export const STAGES = [
  { name: 'Opening Dash', mode: 'sprint', length: 60, opponents: [7.4, 8.0], hue: '#ff956d' },
  { name: 'First Flight', mode: 'hurdles', length: 65, opponents: [7.0, 7.6], hurdles: [21, 37, 53], window: .17, hue: '#ffa66f' },
  { name: 'Discus Debut', mode: 'throw', length: 30, target: 37, window: .18, hue: '#ff9c75' },
  { name: 'Sunset Straight', mode: 'sprint', length: 85, opponents: [8.2, 8.8], hue: '#ff877c' },
  { name: 'Rapid Rails', mode: 'hurdles', length: 80, opponents: [7.9, 8.5], hurdles: [19, 33, 47, 61, 72], window: .145, hue: '#ff7f82' },
  { name: 'High Arc', mode: 'throw', length: 37, target: 47, window: .145, hue: '#ea8ca8' },
  { name: 'Stadium 100', mode: 'sprint', length: 100, opponents: [9.2, 9.6], hue: '#e581af' },
  { name: 'Twilight Barriers', mode: 'hurdles', length: 100, opponents: [8.6, 9.25], hurdles: [20, 33, 46, 59, 72, 86], window: .125, hue: '#b78cf2' },
  { name: 'Golden Circle', mode: 'throw', length: 43, target: 56, window: .12, hue: '#a49aff' },
  { name: 'Championship Final', mode: 'hurdles', length: 110, opponents: [9.0, 9.5], hurdles: [21, 34, 47, 60, 73, 86, 99], window: .11, hue: '#ffa671' }
];

export const clamp = (n, low = 0, high = 1) => Math.max(low, Math.min(high, n));

export const MAX_LETTERS = 28;
export const COMBO_WINDOW = 0.85;
export const MAX_FRAME = 0.05;
export const MAX_PARTICLES = 1800;

export const PALETTES = {
  dawn: ['#9ffbf1', '#91aaff', '#d7b0ff', '#fff1bd'],
  rose: ['#ffacd9', '#ffa692', '#ffd28a', '#fff2ce'],
  tide: ['#76fff3', '#84c6ff', '#9ef9ba', '#e0ffff'],
  orbit: ['#c0a4ff', '#f0afff', '#929aff', '#ffdbfb'],
  solar: ['#ffbf7f', '#ff8a9b', '#ffe798', '#fff7d2'],
};

// Motion scales the drift. Pattern names select the shape of each burst.
export const STAGES = [
  { name: 'First Light', palette: 'dawn', motion: 0.24, pattern: 'bloom', hint: 'Tap the glowing letters.' },
  { name: 'Rose Hour', palette: 'rose', motion: 0.34, pattern: 'willow', hint: 'Catch the letters as they sway.' },
  { name: 'Blue Lagoon', palette: 'tide', motion: 0.47, pattern: 'ring', hint: 'Follow the gentle sideways drift.' },
  { name: 'Violet Orbit', palette: 'orbit', motion: 0.61, pattern: 'spiral', hint: 'Find the rhythm of the drifting letters.' },
  { name: 'Golden Hour', palette: 'solar', motion: 0.74, pattern: 'willow', hint: 'Tap in quick succession to build a combo.' },
  { name: 'Aurora Drift', palette: 'tide', motion: 0.9, pattern: 'spiral', hint: 'Track the swaying rows as they cross.' },
  { name: 'Comet Choir', palette: 'dawn', motion: 1.06, pattern: 'comet', hint: 'Catch the letters as they arc across the sky.' },
  { name: 'Lavender Storm', palette: 'orbit', motion: 1.22, pattern: 'ring', hint: 'Watch for the quick changes in direction.' },
  { name: 'Afterglow', palette: 'rose', motion: 1.39, pattern: 'comet', hint: 'Follow the outer letters as they drift.' },
  { name: 'Midnight Finale', palette: 'solar', motion: 1.58, pattern: 'finale', hint: 'Burst every letter to finish the show.' },
];

export const WISHES = [
  'More nights like this', 'Let good things grow', 'A little more wonder', 'Find my way home',
  'A sky full of chances', 'Keep looking up', 'Brave enough to begin', 'See the ocean again',
];

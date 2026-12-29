export const FIELD = { width: 360, height: 640 };
export const PILOT = { speed: 310, hull: 3, bombs: 2, maxBombs: 3, maxWeapon: 3, fireRate: 0.15 };
export const ENEMIES = {
  scout: { hp: 2, radius: 13, speed: 58, fireRate: 2.65, points: 110, color: '#ffad70' },
  sweep: { hp: 3, radius: 17, speed: 47, fireRate: 2.1, points: 180, color: '#ff729a' },
  gunship: { hp: 8, radius: 23, speed: 34, fireRate: 1.65, points: 360, color: '#cba5ff' },
};

export const PALETTE = {
  pilot: '#77f4ff',
  hot: '#fff1bf',
  enemy: '#ff5f9a',
  spread: '#87f9ff',
  bomb: '#ffc478',
  repair: '#a7ffbc',
};

// Wave entries are [arrival in seconds, hull type, formation, optional center lane].
export const STAGES = [
  { name: 'Dusk Patrol', boss: 'Sunset Carrier', pattern: 'fan', tint: '#ffa778', hp: 44, pace: 0.8,
    waves: [[0.8, 'scout', 'arrow'], [4, 'scout', 'line'], [7.5, 'sweep', 'pair'], [11, 'gunship', 'solo'], [14, 'scout', 'arrow']] },
  { name: 'Neon Crossing', boss: 'Violet Armada', pattern: 'cross', tint: '#cba5ff', hp: 54, pace: 0.87,
    waves: [[0.8, 'sweep', 'pair'], [3.8, 'scout', 'arrow', 0.32], [6.2, 'scout', 'arrow', 0.68], [9.8, 'gunship', 'pair'], [13.5, 'sweep', 'line']] },
  { name: 'Solar Divide', boss: 'Helios Freighter', pattern: 'rings', tint: '#ffc876', hp: 64, pace: 0.94,
    waves: [[0.7, 'scout', 'line'], [3.6, 'gunship', 'solo', 0.26], [5.8, 'gunship', 'solo', 0.74], [8.4, 'sweep', 'arrow'], [12.2, 'gunship', 'pair'], [15, 'scout', 'line']] },
  { name: 'Glass Horizon', boss: 'Prism Dreadnought', pattern: 'lanes', tint: '#86e5ff', hp: 76, pace: 1,
    waves: [[0.7, 'sweep', 'arrow'], [3.8, 'sweep', 'line'], [7, 'gunship', 'solo'], [8.8, 'scout', 'arrow', 0.29], [11.4, 'scout', 'arrow', 0.71], [14.6, 'gunship', 'pair']] },
  { name: 'Ember Corridor', boss: 'Wildfire Bastion', pattern: 'fan', tint: '#ff8670', hp: 90, pace: 1.07,
    waves: [[0.7, 'gunship', 'pair'], [3.9, 'sweep', 'arrow', 0.28], [5.8, 'sweep', 'arrow', 0.72], [9.1, 'scout', 'line'], [12, 'gunship', 'line'], [16, 'sweep', 'pair']] },
  { name: 'Ion Wake', boss: 'Ion Leviathan', pattern: 'cross', tint: '#b6adff', hp: 105, pace: 1.14,
    waves: [[0.7, 'sweep', 'line'], [3.6, 'gunship', 'arrow'], [7.1, 'scout', 'line'], [9.4, 'gunship', 'solo', 0.26], [10.5, 'gunship', 'solo', 0.74], [13.6, 'sweep', 'arrow'], [17, 'scout', 'line']] },
  { name: 'Crimson Reach', boss: 'Red Tempest', pattern: 'rings', tint: '#ff83a0', hp: 120, pace: 1.21,
    waves: [[0.6, 'gunship', 'arrow'], [3.4, 'sweep', 'pair'], [6.1, 'sweep', 'line'], [9, 'gunship', 'pair'], [11.3, 'scout', 'arrow', 0.3], [13.4, 'scout', 'arrow', 0.7], [17, 'gunship', 'line']] },
  { name: 'Storm Meridian', boss: 'Cyclone Forge', pattern: 'lanes', tint: '#97eed6', hp: 138, pace: 1.28,
    waves: [[0.6, 'sweep', 'arrow', 0.26], [2.4, 'sweep', 'arrow', 0.74], [5.2, 'gunship', 'line'], [8.6, 'sweep', 'line'], [11.4, 'gunship', 'pair'], [14, 'sweep', 'arrow'], [17.3, 'gunship', 'arrow']] },
  { name: 'Midnight Siege', boss: 'Obsidian Crown', pattern: 'cross', tint: '#e6adff', hp: 156, pace: 1.35,
    waves: [[0.6, 'gunship', 'pair'], [3.2, 'sweep', 'line'], [5.7, 'gunship', 'arrow'], [8.8, 'gunship', 'solo', 0.27], [10.2, 'gunship', 'solo', 0.73], [12.8, 'sweep', 'line'], [15.4, 'gunship', 'line'], [18.6, 'sweep', 'arrow']] },
  { name: 'Last Light', boss: 'Thunder Sovereign', pattern: 'final', tint: '#ffe192', hp: 180, pace: 1.43,
    waves: [[0.6, 'gunship', 'line'], [3.2, 'sweep', 'arrow', 0.28], [5.2, 'sweep', 'arrow', 0.72], [7.6, 'gunship', 'pair'], [10.1, 'sweep', 'line'], [13, 'gunship', 'arrow'], [16, 'sweep', 'line'], [18.8, 'gunship', 'line']] },
];

export const FORMATIONS = {
  solo: [[0, 0]],
  pair: [[-73, 0], [73, 0]],
  arrow: [[0, 0], [-42, -24], [42, -24]],
  line: [[-104, 0], [-52, -15], [0, -25], [52, -15], [104, 0]],
};

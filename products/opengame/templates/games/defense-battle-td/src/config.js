export const FIELD = { width: 390, height: 694 };
export const RULES = {
  maxDt: 0.05, lives: 15, maxRank: 3, waveBonus: 28,
  upgradeCosts: [0, 60, 96], comboWindow: 2.3,
};

export const TOWERS = {
  bolt: { name: 'Bolt', role: 'Rapid fire', cost: 68, range: 91, damage: 22, cadence: 0.55, color: '#f9c074', dark: '#a04a37' },
  mortar: { name: 'Mortar', role: 'Splash damage', cost: 96, range: 114, damage: 52, cadence: 1.5, splash: 44, color: '#ff926e', dark: '#a53e49' },
  frost: { name: 'Frost', role: 'Slows enemies', cost: 77, range: 82, damage: 15, cadence: 0.83, slow: 2, color: '#a1edea', dark: '#327991' },
};

export const RAIDERS = {
  r: { name: 'Raider', hp: 100, speed: 43, bounty: 13, size: 11, color: '#ec846d', dark: '#5d3448', leak: 1 },
  s: { name: 'Runner', hp: 68, speed: 70, bounty: 12, size: 9, color: '#fbc468', dark: '#7a4651', leak: 1 },
  a: { name: 'Armored', hp: 225, speed: 31, bounty: 21, size: 14, color: '#c49ae8', dark: '#51436c', leak: 2, armor: 0.24 },
  b: { name: 'Siege boss', hp: 980, speed: 24, bounty: 86, size: 20, color: '#ff9d65', dark: '#5b3a57', leak: 5, armor: 0.18 },
};

export const HEROES = {
  flare: { name: 'Sunburst', role: 'Blast a crowd', color: '#ffe39a', cooldown: 22, radius: 75, damage: 124 },
  freeze: { name: 'Deep Freeze', role: 'Freeze the raid', color: '#a1edf5', cooldown: 29, damage: 21, freeze: 3.6 },
};

export const BIOMES = {
  meadow: { rim: '#b9cc72', grass: '#86ac66', shade: '#4a7a61', cliff: '#527072', road: '#d9b27f', edge: '#876653', fleck: '#e0dc8c', leaf: '#3c8060' },
  amber: { rim: '#ead68c', grass: '#b4b670', shade: '#747751', cliff: '#7a625d', road: '#e5b287', edge: '#9d6658', fleck: '#ffe6a0', leaf: '#9a7552' },
  frost: { rim: '#d7e5cc', grass: '#9ebeb1', shade: '#5b9091', cliff: '#527481', road: '#dfc5a7', edge: '#8f7b75', fleck: '#ebf6dd', leaf: '#528780' },
  dusk: { rim: '#d5b7a0', grass: '#9e9a87', shade: '#666d79', cliff: '#504d67', road: '#e5ae8b', edge: '#915f63', fleck: '#eccca4', leaf: '#776380' },
};

// Each pair is a column and row. Routes use control points; plots use tile centers.
export const STAGES = [
  { name: 'Greenwatch', biome: 'meadow', gold: 228, threat: 1, route: [[0,-1],[0,1],[5,1],[5,3],[1,3],[1,5],[6,5],[6,7]], plots: [[1,0],[3,0],[2,2],[4,2],[6,2],[0,4],[2,4],[4,4],[3,6],[5,6]], waves: ['rrrrrr','rssrrssrr','arrrasrr','ssarrssarrr','rrasrbss'] },
  { name: 'Mill Crossing', biome: 'meadow', gold: 237, threat: 1.04, route: [[6,-1],[6,1],[2,1],[2,3],[5,3],[5,5],[0,5],[0,7]], plots: [[3,0],[5,0],[1,1],[3,2],[5,2],[1,3],[2,4],[4,4],[6,4],[1,6],[3,6]], waves: ['rrrssrr','ssrssrsss','arrasrar','srassrassrr','aarrbssar'] },
  { name: 'Copper Hollow', biome: 'amber', gold: 248, threat: 1.10, route: [[1,-1],[1,0],[5,0],[5,2],[0,2],[0,4],[4,4],[4,6],[6,6],[6,7]], plots: [[0,0],[2,1],[4,1],[6,1],[1,3],[3,3],[5,3],[1,5],[3,5],[5,5],[3,6]], waves: ['rrrssrar','ssrrsasss','aarssarr','ssssaararss','arraabssar'] },
  { name: 'Sunken Road', biome: 'amber', gold: 251, threat: 1.15, route: [[5,-1],[5,1],[1,1],[1,3],[6,3],[6,5],[2,5],[2,7]], plots: [[1,0],[3,0],[6,1],[0,2],[2,2],[4,2],[5,4],[3,4],[1,4],[4,6],[1,6]], waves: ['rsssrrrr','sassrssrr','arasarssa','sssraassras','aarsbarrss'] },
  { name: 'Glacier Step', biome: 'frost', gold: 266, threat: 1.20, route: [[0,-1],[0,2],[4,2],[4,0],[6,0],[6,4],[1,4],[1,6],[4,6],[4,7]], plots: [[1,0],[3,0],[1,1],[3,1],[5,1],[2,3],[4,3],[0,4],[2,5],[4,5],[6,5],[0,6]], waves: ['rssrsrar','arassrsr','sasassraa','rrasarsasrr','ssaarrassrsa','asarbssaar'] },
  { name: 'White Ravine', biome: 'frost', gold: 276, threat: 1.25, route: [[6,-1],[6,2],[3,2],[3,0],[0,0],[0,4],[5,4],[5,6],[2,6],[2,7]], plots: [[4,0],[1,1],[2,1],[5,1],[1,3],[3,3],[5,3],[1,5],[3,5],[4,5],[6,5],[1,6]], waves: ['rrassrsa','sssasssrar','aarrassara','aasssarars','sasaarssrasr','aarsbssaasr'] },
  { name: 'Ember Orchard', biome: 'amber', gold: 283, threat: 1.30, route: [[2,-1],[2,1],[6,1],[6,3],[0,3],[0,5],[4,5],[4,7]], plots: [[1,0],[4,0],[1,1],[0,2],[2,2],[4,2],[5,2],[1,4],[3,4],[5,4],[2,6],[5,6]], waves: ['srrasrrss','assssararr','arrassaars','assbrsss','sasarsasaar','asrsaabssass'] },
  { name: 'Twilight Weir', biome: 'dusk', gold: 295, threat: 1.36, route: [[4,-1],[4,0],[0,0],[0,2],[5,2],[5,4],[2,4],[2,6],[6,6],[6,7]], plots: [[5,0],[1,1],[3,1],[5,1],[1,3],[3,3],[6,3],[1,5],[3,5],[5,5],[0,6]], waves: ['rasrrassr','ssassrsaar','aaassarsas','ssasbrars','aarsasrsass','aarbssarbs'] },
  { name: 'Moonstone Pass', biome: 'dusk', gold: 303, threat: 1.43, route: [[0,-1],[0,1],[6,1],[6,3],[3,3],[3,5],[0,5],[0,7]], plots: [[2,0],[4,0],[6,0],[0,2],[2,2],[4,2],[5,2],[1,3],[0,4],[2,4],[4,4],[1,6]], waves: ['arssrrass','aassrsassa','asasasrras','ssabrasass','aasssaaaras','aarsbrsasra','assbarsassb'] },
  { name: 'Last Light Keep', biome: 'dusk', gold: 319, threat: 1.50, route: [[6,-1],[6,0],[1,0],[1,2],[5,2],[5,4],[0,4],[0,6],[3,6],[3,7]], plots: [[0,0],[3,1],[5,1],[0,2],[2,3],[4,3],[6,3],[6,4],[1,5],[3,5],[5,5],[4,6]], waves: ['arssassarr','ssassarsaar','aararsasars','sarsbssaras','aaassraassas','aabssarasaas','bsasarsaasbr'] },
];

export function tile([column, row]) {
  return { x: 43 + column * 50.6, y: 174 + row * 54 };
}

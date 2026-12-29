export const RULES = {
  speed: 5.8, islandX: 10.4, islandZ: 9.2, spawn: [0, 6.5],
  harvestRadius: 1.34, buildRadius: 1.18, harvestTime: 0.34,
  incubation: 3.2, comboWindow: 3.4, visitorInterval: 3.5,
};

export const PALETTE = {
  sea: '#42d8c4', shallows: '#91edce', turf: '#70b84e', turfSide: '#458552',
  sand: '#ffe0a0', earth: '#bd7b52', trail: '#e9bf77', amber: '#ffb446',
  frond: '#a7ed68', leaf: '#218b63', leafLight: '#54c57b', bark: '#a76546',
};

export const PLOTS = [
  { name: 'Fern Paddock', species: 'Sprout', kind: 'longneck', x: -5.15, z: -2.9, gate: [-4.35, -.65], color: '#69cd78' },
  { name: 'Sunstone Pen', species: 'Topaz', kind: 'triceratops', x: 5.15, z: -2.9, gate: [4.35, -.65], color: '#ffae50' },
  { name: 'Tidepool Nest', species: 'Ripple', kind: 'longneck', x: -4.7, z: 3.9, gate: [-3.45, 2.05], color: '#62d3da' },
  { name: 'Orchid Hollow', species: 'Fig', kind: 'stegosaur', x: 4.7, z: 3.9, gate: [3.45, 2.05], color: '#cf8ddb' },
];

export const DEPOSITS = [
  [-1.8, 5.3, 'frond'], [1.8, 5.3, 'amber'],
  [-7.2, 1.05, 'amber'], [7.2, 1.05, 'frond'],
  [-1.65, -3.9, 'frond'], [1.7, -3.9, 'amber'],
  [-3, -6.55, 'amber'], [3.05, -6.55, 'frond'],
  [-8.25, -2.3, 'frond'], [8.25, -2.3, 'amber'],
];

export const LEVELS = [
  { name: 'First Hatch', biome: 'Shellshore', plots: [0], deposits: [0, 1, 2, 4], cost: [2, 2], time: 100, recovery: 2.4 },
  { name: 'Golden Neighbors', biome: 'Sunstone Bay', plots: [0, 1], deposits: [0, 1, 2, 3, 4, 5], cost: [3, 2], time: 105, recovery: 3 },
  { name: 'The Nursery', biome: 'Tidepool Coast', plots: [2, 0], deposits: [0, 1, 2, 3, 6, 7], cost: [3, 3], time: 105, recovery: 3.5 },
  { name: 'Orchid Trail', biome: 'Orchid Grove', plots: [3, 1], deposits: [0, 1, 4, 5, 8, 9], cost: [4, 3], time: 100, recovery: 4 },
  { name: 'Over the Ridge', biome: 'Amber Ridge', plots: [0, 1, 2], deposits: [0, 1, 2, 3, 6, 7], cost: [4, 3], time: 115, recovery: 4.5 },
  { name: 'Fern Convoy', biome: 'Fernwater', plots: [0, 2, 3], deposits: [0, 1, 3, 5, 6, 8], cost: [3, 5], time: 115, recovery: 5 },
  { name: 'Deep Amber', biome: 'Sunfall Cape', plots: [1, 3, 2], deposits: [0, 2, 3, 5, 7, 9], cost: [5, 4], time: 110, recovery: 5.5 },
  { name: 'Park Crossing', biome: 'Turquoise Reach', plots: [2, 1, 3, 0], deposits: [0, 1, 2, 3, 4, 5, 8, 9], cost: [5, 4], time: 125, recovery: 5.5 },
  { name: 'Wild Coast', biome: 'Wildfern Atoll', plots: [3, 0, 2, 1], deposits: [2, 3, 4, 5, 6, 7, 8, 9], cost: [5, 5], time: 120, recovery: 6 },
  { name: 'Jurassic Jubilee', biome: 'Jubilee Island', plots: [0, 3, 1, 2], deposits: [0, 1, 2, 3, 6, 7], cost: [6, 5], time: 120, recovery: 6 },
];

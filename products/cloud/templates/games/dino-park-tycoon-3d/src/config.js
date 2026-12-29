export const RULES = {
  speed: 6.3,
  islandX: 10.4,
  islandZ: 8.4,
  pickupRadius: 1.02,
  padRadius: 1.28,
  buildHold: 0.62,
  resourceRespawn: 5,
  incomePeriod: 5,
  comboWindow: 2.3,
  spawn: [0, 6],
};

export const PALETTE = {
  ocean: 0x176f79, foam: 0xb7f7d2, sand: 0xeac27e,
  cliff: 0xa0654e, grass: 0x81bf55, trail: 0xf4d79c,
  coin: 0xffcf4d, supply: 0x71dbe6,
  habitats: [0xbde85b, 0x69ded0, 0xf2a671],
};

export const HABITATS = [
  { name: 'Fern Nursery', species: 'Triceratops', position: [-5.6, 1.7], home: [-7.4, -0.5] },
  { name: 'Amber Ridge', species: 'Stegosaurus', position: [5.6, 1.7], home: [7.3, -0.5] },
  { name: 'Cloud Basin', species: 'Brachiosaurus', position: [0, -4.1], home: [2.3, -5.65] },
];

// Each plan lists habitat indices in build order. A repeated index upgrades that habitat.
export const LEVELS = [
  { name: 'First Hatch',  terrain: 'Fern Atoll',    time: 88,  plan: [0, 1, 0],    bills: [[5, 3], [7, 4], [8, 5]], seed: 1 },
  { name: 'Amber Trails', terrain: 'Sunstone Key',  time: 93,  plan: [1, 0, 1],    bills: [[6, 4], [8, 4], [9, 6]], seed: 4 },
  { name: 'Cloud Eggs',   terrain: 'Cloud Basin',   time: 100, plan: [2, 0, 2],    bills: [[7, 4], [8, 6], [10, 6]], seed: 7 },
  { name: 'Three Nests',   terrain: 'Palm Reach',    time: 105, plan: [0, 2, 1],    bills: [[7, 5], [9, 5], [11, 7]], seed: 2 },
  { name: 'Long Necks',   terrain: 'Jade Lagoon',   time: 120, plan: [2, 1, 2, 0], bills: [[8, 5], [9, 6], [11, 7], [11, 7]], seed: 8 },
  { name: 'Supply Run',   terrain: 'Trade Wind Bay',time: 115, plan: [1, 2, 0, 1], bills: [[8, 6], [10, 7], [11, 8], [12, 8]], seed: 5 },
  { name: 'Twin Giants',  terrain: 'Twin Peaks',    time: 114, plan: [2, 0, 2, 0], bills: [[9, 6], [11, 7], [12, 8], [12, 8]], seed: 3 },
  { name: 'Fossil Rush',  terrain: 'Fossil Sands',  time: 110, plan: [0, 1, 2, 1], bills: [[9, 7], [11, 8], [13, 8], [13, 9]], seed: 6 },
  { name: 'Park Summit',  terrain: 'Crown Island',  time: 128, plan: [1, 2, 0, 2, 1], bills: [[10, 7], [11, 8], [13, 9], [14, 9], [15, 10]], seed: 9 },
  { name: 'A Dino Empire',terrain: 'Emerald Crown', time: 140, plan: [2, 0, 1, 2, 0, 1], bills: [[10, 8], [12, 8], [13, 9], [14, 10], [15, 10], [16, 11]], seed: 10 },
];

// Trails spread arrivals between the three pads and loop back to the dock.
export const TRAILS = [
  [-1.4, 5.7], [1.5, 5.5], [-3.2, 5.0], [3.6, 4.7], [-4.9, 3.6], [5.3, 3.6],
  [-3.5, 2.2], [3.6, 2.0], [-2.1, 0.6], [2.1, 0.5], [0, 2.9], [0, 0.7],
  [-4.7, -0.5], [4.4, -0.8], [-3.3, -2.8], [3.6, -2.7], [-1.6, -3.4],
  [1.8, -3.4], [-0.6, -1.6], [1.0, -5.7], [-6.9, 3.6], [7.1, 3.2],
  [-6.1, -2.5], [5.9, -2.7],
];

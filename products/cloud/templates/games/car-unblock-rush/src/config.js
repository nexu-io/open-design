export const VIEW = { width: 450, height: 800 };
export const RULES = { hearts: 3, scorePerCar: 100, comboBonus: 25 };

// Coordinates are authored against the 714 × 1280 background in the 450 × 800 view.
export const LOT = { x: 114, y: 281, size: 222 };
export const ROAD = { north: 137, east: 369, south: 676, west: 81 };
export const DIRECTIONS = [
  { x: 0, y: -1, angle: 0, name: 'north' },
  { x: 1, y: 0, angle: Math.PI / 2, name: 'east' },
  { x: 0, y: 1, angle: Math.PI, name: 'south' },
  { x: -1, y: 0, angle: -Math.PI / 2, name: 'west' },
];

export const VEHICLES = {
  coupe: { name: 'Compact Coupe', paint: ['#ffb077', '#ee6547', '#9d2c2a'], width: .66, round: .31 },
  taxi: { name: 'Yellow Taxi', paint: ['#ffeb8a', '#f5b82a', '#ae6516'], width: .69, round: .23 },
  van: { name: 'Delivery Van', paint: ['#b4f2d4', '#4fc4a5', '#238575'], width: .71, round: .19 },
  bus: { name: 'City Bus', paint: ['#a5d9ff', '#4b8de3', '#285694'], width: .75, round: .15 },
  police: { name: 'Police Cruiser', paint: ['#75a9d0', '#345d90', '#202d54'], width: .69, round: .24 },
  sport: { name: 'Sports Car', paint: ['#f1b2ff', '#a566df', '#623692'], width: .72, round: .36 },
};

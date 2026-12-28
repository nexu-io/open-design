export const BOARD = {
  columns: [-2.12, 0, 2.12],
  shelves: [5.28, 3.6, 1.92],
  floor: 0.42,
  lift: 0.53,
  stack: 0.57,
  handle: 0.72,
};

export const PALETTE = {
  frame: '#31837b',
  frameLight: '#76c5a1',
  wall: '#b8e2be',
  inset: '#8bbfa5',
  brass: '#ffc660',
  copper: '#b97136',
  ivory: '#fff0bf',
  water: '#51cbff',
  ember: '#ff693e',
  stone: '#8497b5',
  crate: '#b67842',
  safe: '#69d995',
};

export const PETS = {
  puppy: { name: 'Puppy', coat: '#eead60', accent: '#aa6442', muzzle: '#fff0cf', band: '#4ebbb1' },
  kitten: { name: 'Kitten', coat: '#a9a0dc', accent: '#7a6eaa', muzzle: '#f8deee', band: '#f5a766' },
  bunny: { name: 'Bunny', coat: '#f4e4d8', accent: '#ed9fa8', muzzle: '#fff6e4', band: '#72b57b' },
};

const pin = (id, lane, row, cargo, outlet = lane) => ({ id, lane, row, cargo, outlet });
const stage = (name, tip, pins, basins, solution) => ({ name, tip, pins, basins, solution });

export const LEVELS = [
  stage('First Rescue', 'Blue water cools the lava. Open its pin before the puppy’s.', [
    pin('kitten', 0, 1, 'kitten'), pin('puppy', 1, 1, 'puppy'), pin('water', 2, 1, 'water', 1),
  ], [{}, { heat: 1 }, {}], ['water', 'puppy', 'kitten']),
  stage('Crate Escape', 'A falling stone breaks a crate. Drop the stone before the bunny.', [
    pin('kitten', 0, 1, 'kitten'), pin('bunny', 1, 0, 'bunny'), pin('stone', 1, 2, 'stone'),
  ], [{}, { crates: 1 }, {}], ['stone', 'bunny', 'kitten']),
  stage('Double Duty', 'Trace the curved chutes. Each tool has its own landing spot.', [
    pin('puppy', 0, 0, 'puppy'), pin('water', 1, 0, 'water', 0),
    pin('stone', 1, 2, 'stone', 2), pin('bunny', 2, 0, 'bunny'),
  ], [{ heat: 1 }, {}, { crates: 1 }], ['stone', 'water', 'puppy', 'bunny']),
  stage('Spare Splash', 'Water can stop a falling ember, even in a cool exit.', [
    pin('water', 0, 1, 'water', 1), pin('puppy', 1, 0, 'puppy'),
    pin('ember', 1, 2, 'ember'), pin('kitten', 2, 1, 'kitten'),
  ], [{}, {}, {}], ['water', 'ember', 'puppy', 'kitten']),
  stage('Stone Overhead', 'Keep the pets above the stone until it lands.', [
    pin('stone', 0, 0, 'stone'), pin('puppy', 0, 2, 'puppy'),
    pin('kitten', 1, 1, 'kitten'), pin('bunny', 2, 0, 'bunny'),
    pin('water', 2, 2, 'water', 1),
  ], [{}, { heat: 1 }, {}], ['puppy', 'stone', 'water', 'kitten', 'bunny']),
  stage('Hold the Line', 'A closed lower pin can hold anything that falls onto it.', [
    pin('puppy', 0, 0, 'puppy'), pin('kitten', 0, 2, 'kitten'),
    pin('stone', 1, 1, 'stone', 0), pin('water', 2, 1, 'water', 0), pin('bunny', 2, 0, 'bunny'),
  ], [{ heat: 1, crates: 1 }, {}, {}], ['water', 'stone', 'puppy', 'kitten', 'bunny']),
  stage('Hot Stack', 'One splash cools one ember. The middle exit is already hot.', [
    pin('waterLeft', 0, 1, 'water', 1), pin('kitten', 0, 0, 'kitten'),
    pin('puppy', 1, 0, 'puppy'), pin('ember', 1, 1, 'ember'),
    pin('bunny', 2, 0, 'bunny'), pin('waterRight', 2, 1, 'water', 1),
  ], [{}, { heat: 1 }, {}], ['waterLeft', 'waterRight', 'ember', 'puppy', 'kitten', 'bunny']),
  stage('Safe Landing', 'The lower left pin sends its cargo down the curved chute.', [
    pin('puppy', 0, 0, 'puppy'), pin('bunny', 0, 2, 'bunny', 1),
    pin('water', 1, 1, 'water'), pin('stone', 2, 2, 'stone', 1), pin('kitten', 2, 0, 'kitten'),
  ], [{ heat: 1 }, { heat: 1, crates: 1 }, {}], ['water', 'stone', 'puppy', 'bunny', 'kitten']),
  stage('Crossed Signals', 'A crossing chute can change an exit after a pet is safe.', [
    pin('water', 0, 0, 'water', 2), pin('bunny', 0, 2, 'bunny'),
    pin('kitten', 1, 0, 'kitten'), pin('stone', 1, 2, 'stone'),
    pin('puppy', 2, 0, 'puppy'), pin('ember', 2, 2, 'ember', 0),
  ], [{}, { crates: 1 }, { heat: 1 }], ['stone', 'kitten', 'bunny', 'ember', 'water', 'puppy']),
  stage('Everyone Home', 'Plan a route for all three pets. Watch what stacks on each pin.', [
    pin('kitten', 0, 0, 'kitten', 1), pin('splash', 0, 2, 'water', 2),
    pin('puppy', 1, 0, 'puppy'), pin('bunny', 1, 2, 'bunny', 2),
    pin('water', 2, 0, 'water', 1), pin('stone', 2, 1, 'stone'), pin('spare', 2, 2, 'water'),
  ], [{}, { heat: 1 }, { heat: 2, crates: 1 }], ['splash', 'spare', 'stone', 'water', 'puppy', 'bunny', 'kitten']),
];

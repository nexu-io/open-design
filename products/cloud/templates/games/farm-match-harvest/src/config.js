export const BOARD_SIZE = 7;
export const SOIL = 'soil';
export const CROPS = [
  { id: 'carrot', name: 'Carrots', colors: ['#ffdd73', '#fb922e', '#c74714'] },
  { id: 'pumpkin', name: 'Pumpkins', colors: ['#ffe187', '#ffab32', '#bd4b11'] },
  { id: 'apple', name: 'Apples', colors: ['#ff9d82', '#ed504c', '#a62746'] },
  { id: 'pear', name: 'Pears', colors: ['#edf68a', '#b7d848', '#56822b'] },
  { id: 'berry', name: 'Blueberries', colors: ['#dcd5ff', '#937bdf', '#503783'] },
  { id: 'radish', name: 'Radishes', colors: ['#ffd9ee', '#f488b4', '#b93d71'] },
];
export const PALETTE = {
  sky: '#819b62', grass: '#415b33', night: '#162d21',
  frame: ['#e1b77b', '#895831', '#57321f'], bed: ['#385638', '#233c2b'],
  cells: ['#53734a', '#476743'], soil: ['#ac7952', '#8c5d3b'],
  gold: '#ffe19a', mint: '#e4f5b4',
};
export const TIMING = { swap: 0.15, harvest: 0.25, fall: 0.29, hint: 4.5 };
export const POINTS = { crop: 60, soil: 90 };
export const BOOSTERS = {
  row: { icon: '↔', name: 'Row sweep' },
  column: { icon: '↕', name: 'Column sweep' },
  bloom: { icon: '✦', name: 'Harvest bloom' },
  basket: { icon: '✧', name: 'Rainbow basket' },
};

// A dot is a planted cell, # is a gap, and ~ is soil to till by matching on it.
export const STAGES = [
  { name: 'First Light', field: 'The kitchen garden', seed: 117, moves: 25, crops: 5,
    goals: { carrot: 12, apple: 12 } },
  { name: 'Pumpkin Patch', field: 'The sunny allotment', seed: 238, moves: 24, crops: 5,
    goals: { pumpkin: 17, pear: 16 }, rows: ['#.....#','.......','.......','.......','.......','.......','#.....#'] },
  { name: 'Orchard Lane', field: 'Two orchard trails', seed: 332, moves: 25, crops: 5,
    goals: { apple: 18, pear: 15, berry: 12 }, rows: ['.......','...#...','.......','.......','.......','...#...','.......'] },
  { name: 'Berry Crossing', field: 'The river crossing', seed: 476, moves: 24, crops: 5,
    goals: { berry: 20, carrot: 16, pumpkin: 12 }, rows: ['##...##','#.....#','.......','.......','.......','#.....#','##...##'] },
  { name: 'Fresh Furrows', field: 'The first tilled beds', seed: 559, moves: 26, crops: 5,
    goals: { carrot: 18, pear: 16, soil: 8 }, rows: ['.......','.......','..~~~..','..~.~..','..~~~..','.......','.......'] },
  { name: 'Radish Run', field: 'The winding garden', seed: 679, moves: 27, crops: 6,
    goals: { radish: 15, apple: 17, soil: 8 }, rows: ['#......','#.~~...','..~....','..~.~..','....~..','...~~.#','......#'] },
  { name: 'Clover Fields', field: 'Four pocket gardens', seed: 719, moves: 27, crops: 6,
    goals: { radish: 17, berry: 17, soil: 10 }, rows: ['#..~..#','..~.~..','.~...~.','.......','.~...~.','..~.~..','#..~..#'] },
  { name: 'Golden Rows', field: 'The terraced fields', seed: 864, moves: 26, crops: 6,
    goals: { pumpkin: 20, pear: 19, soil: 11 }, rows: ['##...##','#..~..#','..~~~..','.~~~~~.','..~~...','#.....#','##...##'] },
  { name: 'Sunset Market', field: 'The market garden', seed: 949, moves: 27, crops: 6,
    goals: { apple: 21, carrot: 21, radish: 18, soil: 12 }, rows: ['...#...','.~~.~~.','..~.~..','#.....#','..~.~..','.~~.~~.','...#...'] },
  { name: 'Harvest Fair', field: 'The fairground terraces', seed: 1046, moves: 28, crops: 6,
    goals: { pumpkin: 24, berry: 22, radish: 21, soil: 16 }, rows: ['#..~..#','.~~.~~.','..~~~..','~.~#~.~','..~~~..','..~....','#.....#'] },
];

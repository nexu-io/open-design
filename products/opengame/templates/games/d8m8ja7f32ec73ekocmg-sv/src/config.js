export const WORLD = {
  width: 390, runnerX: 83, ground: .76, unitsPerMeter: 8,
  gravity: 1440, jump: 460, airJump: 420, slideTime: .61
};

export const HEROES = [
  { name: 'Skyline', color: '#a9dcff', backdrop: '#85b3cd' },
  { name: 'Solar', color: '#ffd477', backdrop: '#247998' },
  { name: 'Coral', color: '#ff9b86', backdrop: '#da8780' },
  { name: 'Rose', color: '#f1bde7', backdrop: '#be9cb6' },
  { name: 'Mint', color: '#e9f87a', backdrop: '#efd652' }
];

export const PALETTES = [
  { sky: '#9cd6d0', ridge: '#487f70', woods: '#29634d', earth: '#143d35', verge: '#75bd61', light: '#dff8a0', tint: '#b2dc80' },
  { sky: '#f7ca86', ridge: '#9a625a', woods: '#62534b', earth: '#3c3637', verge: '#c89758', light: '#ffe8a7', tint: '#e8ac66' },
  { sky: '#86aecb', ridge: '#546e88', woods: '#354d70', earth: '#24344e', verge: '#6c8eac', light: '#c9eaff', tint: '#8dadec' },
  { sky: '#caa9e7', ridge: '#826889', woods: '#584562', earth: '#342a40', verge: '#ad8aa9', light: '#f1d5ff', tint: '#bc8acc' }
];

// Each route beat is [gap in world pixels, obstacle type].
export const STAGES = [
  { name: 'Fern Valley', speed: 205, palette: 0, beats: [[415,'log'],[270,'gate'],[235,'log'],[260,'stack'],[260,'gate'],[260,'log']] },
  { name: 'Sunlit Pass', speed: 216, palette: 1, beats: [[410,'log'],[235,'log'],[235,'gate'],[228,'gate'],[245,'stack'],[228,'log'],[230,'gate']] },
  { name: 'Blue Ridge', speed: 228, palette: 2, beats: [[430,'gate'],[242,'stack'],[235,'log'],[230,'gate'],[216,'log'],[238,'stack'],[215,'gate'],[245,'log']] },
  { name: 'Bramble Run', speed: 240, palette: 0, beats: [[420,'log'],[220,'gate'],[220,'log'],[225,'stack'],[220,'gate'],[214,'log'],[218,'gate'],[240,'stack'],[217,'log']] },
  { name: 'Amber Switchback', speed: 250, palette: 1, beats: [[440,'gate'],[225,'gate'],[225,'log'],[217,'stack'],[222,'gate'],[212,'log'],[221,'stack'],[216,'gate'],[207,'log'],[212,'gate']] },
  { name: 'Violet Hollow', speed: 260, palette: 3, beats: [[415,'stack'],[232,'log'],[219,'gate'],[216,'stack'],[220,'gate'],[212,'gate'],[215,'log'],[221,'stack'],[205,'log'],[212,'gate']] },
  { name: 'Cloudbreak', speed: 272, palette: 2, beats: [[435,'log'],[212,'gate'],[220,'stack'],[219,'log'],[204,'gate'],[213,'gate'],[209,'log'],[217,'stack'],[208,'gate'],[212,'log'],[218,'stack']] },
  { name: 'Cinder Trail', speed: 282, palette: 1, beats: [[445,'gate'],[214,'stack'],[214,'gate'],[207,'log'],[209,'log'],[211,'gate'],[213,'stack'],[249,'log'],[205,'gate'],[210,'stack'],[207,'gate'],[205,'log']] },
  { name: 'Wispwood', speed: 294, palette: 3, beats: [[450,'stack'],[212,'gate'],[203,'log'],[206,'gate'],[215,'stack'],[259,'log'],[198,'gate'],[201,'gate'],[207,'log'],[214,'stack'],[201,'gate'],[198,'log'],[203,'stack']] },
  { name: 'Summit Rush', speed: 306, palette: 0, beats: [[465,'gate'],[209,'stack'],[274,'log'],[195,'gate'],[204,'stack'],[197,'gate'],[195,'log'],[199,'log'],[193,'gate'],[205,'stack'],[195,'gate'],[190,'log'],[201,'stack'],[195,'gate']] }
];

export const OBSTACLES = {
  log: { width: 41, bottom: 0, top: 35, call: 'JUMP' },
  stack: { width: 50, bottom: 0, top: 63, call: 'JUMP' },
  gate: { width: 44, bottom: 30, top: 104, call: 'SLIDE' }
};

export const ENDLESS = { name: 'Endless Trail', palette: 0, speed: 215 };
export const STORAGE_SLOT = 'opengame.parkour-heroes.records.v2';

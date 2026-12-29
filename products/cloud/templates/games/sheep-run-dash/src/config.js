export const VIEW = { width: 396, height: 704, ground: 547, runnerX: 91 };
export const PHYSICS = {
  gravity: 1460, jumpSpeed: 540, airSpeed: 500, airDelay: 0.085,
  bodyHalf: 15, step: 1 / 120, maxFrame: 0.05,
  comboWindow: 2.6, cloverPoints: 50, clearPoints: 20, finishPoints: 200,
};
export const COLORS = {
  sky: ['#8cc8de', '#f8edbd', '#88bc89'],
  grass: ['#c6e983', '#77b75f', '#326d62'],
  dirt: ['#efc682', '#c68756', '#825c4b'],
  clover: ['#e3ff9d', '#72d463', '#298a62'],
  ink: '#243e37', cream: '#fff4ca', gold: '#ffd675',
};
export const OBSTACLES = {
  f: { kind: 'fence', width: 37, height: 42, rate: 0 },
  b: { kind: 'bale', width: 49, height: 46, rate: 18 },
  w: { kind: 'wolf', width: 56, height: 53, rate: 30 },
  t: { kind: 'tall', width: 44, height: 123, rate: 0 },
};

// Each beat is [gap from the previous obstacle, obstacle code, clover route].
// Routes: g = ground, a = first-jump arc, d = high double-jump arc.
export const LEVELS = [
  { name: 'Clover Lane', speed: 185, tint: '#f8e4a0', beats: [[475,'f','a'], [365,'f','a'], [375,'b','a'], [390,'f','a'], [335,'b','g'], [405,'f','a'], [330,'b','a']] },
  { name: 'Hayfield Hop', speed: 196, tint: '#ffd399', beats: [[475,'b','a'], [345,'f','a'], [320,'b','a'], [355,'b','g'], [335,'f','a'], [345,'f','a'], [325,'b','a'], [340,'b','a']] },
  { name: 'Wolf’s Hollow', speed: 205, tint: '#bce8cb', beats: [[485,'w','a'], [335,'f','g'], [300,'b','a'], [375,'w','a'], [320,'f','a'], [315,'b','a'], [365,'w','a'], [335,'f','a']] },
  { name: 'High Hedge', speed: 215, tint: '#e6efb5', beats: [[495,'t','d'], [405,'f','a'], [340,'b','g'], [390,'t','d'], [400,'w','a'], [335,'f','a'], [345,'b','a'], [390,'t','d']] },
  { name: 'Buttercup Bend', speed: 224, tint: '#f4d2ab', beats: [[485,'b','a'], [345,'w','a'], [310,'f','a'], [380,'t','d'], [410,'b','a'], [315,'f','g'], [330,'w','a'], [375,'t','d'], [405,'f','a']] },
  { name: 'Pine Pass', speed: 234, tint: '#a7d5dc', beats: [[510,'w','a'], [360,'t','d'], [420,'b','a'], [290,'f','a'], [370,'w','a'], [385,'t','d'], [410,'w','a'], [310,'b','a'], [350,'f','g']] },
  { name: 'Honey Hill', speed: 244, tint: '#ffcc80', beats: [[510,'b','a'], [285,'f','a'], [415,'t','d'], [425,'t','d'], [410,'w','a'], [300,'b','a'], [340,'f','g'], [385,'t','d'], [420,'b','a'], [300,'w','a']] },
  { name: 'Moonmint Meadow', speed: 252, tint: '#c6bbe7', beats: [[520,'t','d'], [425,'w','a'], [310,'w','a'], [330,'f','g'], [390,'t','d'], [425,'b','a'], [305,'f','a'], [395,'t','d'], [430,'w','a'], [300,'b','a']] },
  { name: 'Golden Ridge', speed: 261, tint: '#ffc494', beats: [[520,'w','a'], [325,'b','a'], [410,'t','d'], [445,'t','d'], [435,'w','a'], [310,'f','a'], [335,'b','g'], [400,'t','d'], [440,'w','a'], [320,'f','a'], [415,'t','d']] },
  { name: 'Pasture Crown', speed: 270, tint: '#f3c5ba', beats: [[535,'t','d'], [440,'w','a'], [305,'b','a'], [320,'w','a'], [410,'t','d'], [440,'f','a'], [410,'t','d'], [445,'t','d'], [440,'w','a'], [320,'b','a'], [320,'f','a'], [410,'t','d']] },
];

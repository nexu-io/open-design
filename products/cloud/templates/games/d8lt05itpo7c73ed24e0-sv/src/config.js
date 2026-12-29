export const FIELD = { width: 396, height: 704, ceiling: 125, floor: 622 };
export const FLIGHT = { x: 96, startY: 366, radius: 13, rise: 1110, fall: 970, maxSpeed: 345 };
export const RULES = { step: 1 / 120, firstGate: 490, comboTime: 1.25, coin: 25, prism: 100 };
export const STORAGE_SLOT = 'amama.v2.best';

export const PALETTES = [
  { sky: '#231440', mist: '#ca3a97', rail: '#87ebff', hot: '#ff70bc' },
  { sky: '#122443', mist: '#4c55db', rail: '#8ff8ff', hot: '#fa75d6' },
  { sky: '#301335', mist: '#e54e61', rail: '#ffbdac', hot: '#ff78b8' },
  { sky: '#18183d', mist: '#8f4ef2', rail: '#abd2ff', hot: '#ff81df' },
  { sky: '#10293c', mist: '#178f9e', rail: '#90ffe4', hot: '#fc77c2' },
];

// Gate height is measured from its edge. Trail coordinates are relative to the gate.
export const FORMATIONS = {
  glide: { span: 265, trail: [[-70, 368], [-35, 355], [0, 350], [35, 355], [70, 368]] },
  rise: { span: 288, floor: [120, 84], trail: [[-70, 464], [-37, 421], [0, 377], [38, 336], [75, 307]] },
  dip: { span: 281, roof: [113, 120], trail: [[-70, 304], [-35, 347], [0, 392], [36, 434], [73, 460]] },
  crown: { span: 307, floor: [194, 106], trail: [[-72, 344], [-36, 306], [0, 273, true], [36, 306], [72, 344]] },
  vault: { span: 300, roof: [186, 112], trail: [[-72, 385], [-36, 416], [0, 453, true], [36, 416], [72, 385]] },
  slit: { span: 325, floor: [170, 133], roof: [172, 133], trail: [[-76, 344], [-38, 358], [0, 375], [38, 392], [76, 406]] },
  upper: { span: 318, floor: [225, 96], roof: [92, 96], trail: [[-74, 377], [-37, 338], [0, 300, true], [37, 287], [74, 306]] },
  lower: { span: 323, floor: [96, 103], roof: [224, 103], trail: [[-74, 373], [-37, 406], [0, 443, true], [37, 464], [74, 451]] },
  weave: { span: 346, floor: [214, 83, -51], roof: [215, 83, 62], trail: [[-79, 315], [-42, 329], [-4, 371, true], [37, 417], [81, 437]] },
  switchback: { span: 355, floor: [241, 84, 62], roof: [233, 84, -56], trail: [[-79, 447], [-42, 420], [-3, 378, true], [35, 335], [75, 308]] },
};

export const STAGES = [
  { name: 'First Light', speed: 185, ramp: 1.9, palette: 0, gates: ['glide', 'rise', 'glide', 'rise', 'crown', 'glide', 'rise'] },
  { name: 'Afterglow', speed: 202, ramp: 2.1, palette: 1, gates: ['glide', 'dip', 'rise', 'dip', 'crown', 'vault', 'rise', 'glide'] },
  { name: 'Pink Circuit', speed: 216, ramp: 2.4, palette: 2, gates: ['rise', 'crown', 'dip', 'slit', 'rise', 'vault', 'slit', 'crown'] },
  { name: 'Low Orbit', speed: 229, ramp: 2.6, palette: 3, gates: ['dip', 'vault', 'lower', 'glide', 'slit', 'dip', 'crown', 'lower', 'rise'] },
  { name: 'Glass Current', speed: 242, ramp: 2.8, palette: 4, gates: ['crown', 'upper', 'slit', 'vault', 'lower', 'crown', 'slit', 'upper', 'vault'] },
  { name: 'Crossfade', speed: 250, ramp: 3, palette: 0, gates: ['slit', 'weave', 'dip', 'switchback', 'upper', 'vault', 'weave', 'lower', 'slit'] },
  { name: 'Pulse Drive', speed: 265, ramp: 3.1, palette: 2, gates: ['upper', 'lower', 'switchback', 'slit', 'weave', 'crown', 'lower', 'upper', 'switchback'] },
  { name: 'Night Prism', speed: 278, ramp: 3.2, palette: 1, gates: ['vault', 'weave', 'slit', 'switchback', 'crown', 'lower', 'upper', 'weave', 'switchback', 'slit'] },
  { name: 'Ultraviolet', speed: 288, ramp: 3.5, palette: 4, gates: ['switchback', 'lower', 'upper', 'weave', 'slit', 'switchback', 'lower', 'weave', 'upper', 'switchback'] },
  { name: 'Last Horizon', speed: 300, ramp: 4, palette: 3, gates: ['weave', 'upper', 'switchback', 'slit', 'lower', 'upper', 'weave', 'switchback', 'lower', 'slit', 'weave', 'switchback'] },
];

export const FIELD = {
  width: 360,
  height: 640,
  playerY: 477,
  radius: 12,
  margin: 17,
  response: 11,
  maxStep: 1 / 120,
  maxFrame: 1 / 30,
  firstGateY: 116,
  gateHeight: 24,
  toothDepth: 9,
  cleanTolerance: 15,
};

export const PALETTE = {
  sky: '#10223b',
  violet: '#554975',
  ice: '#bdfaff',
  pearl: '#fbffff',
  pink: '#ffad9d',
  gold: '#ffe0a5',
  wallDark: '#602c50',
  wallLight: '#ffd0cb',
};

export const STORAGE_SLOT = 'fragile-glass-dash.v2';

// Gate tuples are [center x, motion amplitude, spike flag]. Speed and spacing use field units.
export const STAGES = [
  { name: 'First Light', speed: 145, gap: 132, spacing: 174, gates: [[180,0,0],[110,0,0],[239,0,0],[167,0,1],[108,0,1],[226,0,1]] },
  { name: 'Silica Bend', speed: 162, gap: 122, spacing: 176, gates: [[122,0,1],[210,0,0],[251,0,1],[175,0,1],[97,0,0],[154,0,1],[239,0,1]] },
  { name: 'Prism Drift', speed: 179, gap: 115, spacing: 178, gates: [[180,38,0],[116,21,1],[214,36,0],[243,22,1],[141,39,0],[104,18,1],[211,38,1]] },
  { name: 'Rose Fault', speed: 193, gap: 107, spacing: 178, gates: [[236,22,1],[113,18,1],[161,35,0],[250,16,1],[193,36,1],[105,20,1],[145,30,0],[224,24,1]] },
  { name: 'Mirror Current', speed: 207, gap: 104, spacing: 182, gates: [[108,24,0],[248,20,1],[115,30,1],[237,32,0],[170,44,1],[98,22,1],[188,48,0],[244,20,1]] },
  { name: 'Shiverline', speed: 222, gap: 99, spacing: 186, gates: [[182,46,1],[101,27,1],[145,39,1],[248,26,0],[226,43,1],[120,30,1],[88,17,0],[185,43,1],[263,17,1]] },
  { name: 'Splinterfall', speed: 236, gap: 95, spacing: 190, gates: [[256,23,1],[107,26,1],[191,54,1],[252,19,1],[135,47,0],[92,19,1],[177,51,1],[254,20,1],[153,43,1]] },
  { name: 'Cold Refraction', speed: 250, gap: 92, spacing: 198, gates: [[104,31,1],[193,54,0],[255,24,1],[147,45,1],[99,23,1],[229,40,1],[256,20,0],[164,57,1],[104,24,1],[227,43,1]] },
  { name: 'Razorlight', speed: 265, gap: 88, spacing: 203, gates: [[227,54,1],[103,25,1],[248,32,1],[146,53,1],[91,20,0],[171,56,1],[262,20,1],[151,54,1],[96,24,1],[248,28,1]] },
  { name: 'Last Facet', speed: 283, gap: 84, spacing: 211, gates: [[98,26,1],[233,40,1],[257,23,1],[126,43,1],[184,61,1],[96,25,1],[238,37,1],[259,21,1],[181,63,1],[100,23,1],[215,51,1]] },
];

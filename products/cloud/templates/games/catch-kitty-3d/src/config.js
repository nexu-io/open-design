export const TRAY_SIZE = 7;
export const BOOSTERS = { undo: 2, shuffle: 2, magnet: 1 };
export const MATCH_POINTS = 150;
export const TYPES = {
  O: { name: 'Marmalade kitten', color: 0xff9d48, light: 0xffe2a5, shape: 'cat' },
  L: { name: 'Lavender kitten', color: 0xaa86f6, light: 0xe9d6ff, shape: 'cat' },
  M: { name: 'Mint kitten', color: 0x60d8b7, light: 0xd3ffdf, shape: 'cat' },
  P: { name: 'Strawberry kitten', color: 0xf4779b, light: 0xffc7d9, shape: 'cat' },
  Y: { name: 'Cherry yarn', color: 0xee466a, light: 0xff9caa, shape: 'yarn' },
  B: { name: 'Blue fish', color: 0x51bfe8, light: 0xbaf4ff, shape: 'fish' },
  C: { name: 'Honey biscuit', color: 0xe99443, light: 0xffda83, shape: 'cookie' },
  D: { name: 'Lemon bell', color: 0xffce48, light: 0xfff4ab, shape: 'bell' },
  G: { name: 'Garden mouse', color: 0x97ce59, light: 0xe4ffa6, shape: 'mouse' },
};

// The recipe lists pieces from the floor upward. Layer counts split the recipe
// into rows of supported pieces. Each kind appears in multiples of three.
export const LEVELS = [
  { name: 'First Pounce', mix: 'OLOMYBOMLBYMLYB', layers: [11, 4], seed: 13 },
  { name: 'Yarn Party', mix: 'YOPLYLOPBMYLOBPMBM', layers: [12, 6], seed: 34 },
  { name: 'Snack Stash', mix: 'COBYMLCPOBLYCPMBYLMPO', layers: [14, 7], seed: 54 },
  { name: 'Bell Parade', mix: 'ODLPBMCYBLDOCMYPDBOLMYCP', layers: [15, 9], seed: 78 },
  { name: 'Garden Guests', mix: 'GOLBMYDCPOGYBDMLCPGOLYDCBMP', layers: [15, 9, 3], seed: 91 },
  { name: 'Catnap Club', mix: 'OLOPLYMGOBDCLYMPYBCDOGOGDBMCPO', layers: [15, 10, 5], seed: 127 },
  { name: 'The Toy Chest', mix: 'BPGLBMYCCODLPDOMYOGBCMPLPYGPDPBBB', layers: [15, 11, 7], seed: 156 },
  { name: 'Midnight Mischief', mix: 'YCLBGYOPPMLDCOGMYBPODLGCBMDLLLCCYYYC', layers: [15, 12, 9], seed: 201 },
  { name: 'Kitten Carnival', mix: 'OGDMPLYOBCPGDMLOBCYMGCDYBLOPGMDDDMGOOGM', layers: [15, 13, 11], seed: 251 },
  { name: 'The Grand Tumble', mix: 'MPBYYLDCGOPLBMGYCOBDLCPGODMYBLLYBPPMYBMPML', layers: [15, 15, 12], seed: 302 },
];

// A five by three lattice fits the woven floor. Upper layers favor the middle.
export const PILE_SLOTS = [
  [-2, -1.45], [-1, -1.55], [0, -1.62], [1, -1.55], [2, -1.45],
  [-2.18, 0], [-1.08, 0], [0, 0], [1.08, 0], [2.18, 0],
  [-2, 1.45], [-1, 1.55], [0, 1.62], [1, 1.55], [2, 1.45],
];

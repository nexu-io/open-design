export const SETTINGS = {
  maxDelta: 0.05,
  chances: 3,
  hitRadius: 34,
  points: 100,
  comboPoints: 25,
  comboLimit: 5,
  settleSeconds: 0.36,
  particleCount: 18,
};

export const TOOLS = {
  scope: { label: 'Listen', name: 'Stethoscope', verb: 'Listen', color: 0x166d61, duration: .62 },
  scanner: { label: 'Scan', name: 'Scanner', verb: 'Scan', color: 0xffa653, duration: .54 },
  wipe: { label: 'Clean', name: 'Wipe', verb: 'Clean', color: 0x88d9df, duration: .71 },
  balm: { label: 'Soothe', name: 'Balm', verb: 'Soothe', color: 0xaf97eb, duration: .8 },
  patch: { label: 'Bandage', name: 'Bandage', verb: 'Bandage', color: 0xffaa85, duration: .65 },
};

export const SPOTS = {
  forehead: { name: 'forehead', position: [0, 2.87, .64] },
  cheek: { name: 'cheek', position: [.4, 2.47, .58] },
  chest: { name: 'chest', position: [0, 1.51, .4] },
  left: { name: 'left hand', position: [-.88, .93, .51] },
  right: { name: 'right hand', position: [.88, .93, .51] },
  knee: { name: 'knee', position: [-.36, .58, .69] },
  otherKnee: { name: 'other knee', position: [.36, .58, .69] },
};

export const PALETTES = [
  { skin: 0xc9825f, blush: 0xd56563, hair: 0x442d35, shirt: 0xf29d77, trim: 0xffd69e, pants: 0x48776e },
  { skin: 0xe9af84, blush: 0xe57e73, hair: 0x623e27, shirt: 0x77ae9b, trim: 0xd7f395, pants: 0x556b89 },
  { skin: 0x9b5e41, blush: 0xc06e58, hair: 0x292944, shirt: 0xeeaa69, trim: 0xf9e5a9, pants: 0x576f81 },
  { skin: 0xf4c4a4, blush: 0xec8d87, hair: 0xa64c39, shirt: 0xa595d8, trim: 0xf6d4ad, pants: 0x55756d },
  { skin: 0xb57452, blush: 0xc9655d, hair: 0x2e363a, shirt: 0x72a9ca, trim: 0xc9eeec, pants: 0x706496 },
];

const caseFile = (patient, condition, palette, time, ...treatments) => ({
  patient, condition, palette, time,
  steps: treatments.map(([tool, spot]) => ({ tool, spot })),
});

export const LEVELS = [
  caseFile('Milo', 'Skatepark scrape', 0, 38, ['wipe', 'knee'], ['patch', 'knee']),
  caseFile('Pip', 'Hiccups that won’t quit', 1, 38, ['scope', 'chest'], ['scanner', 'forehead'], ['balm', 'cheek']),
  caseFile('Nori', 'Sticky science experiment', 2, 40, ['scanner', 'right'], ['wipe', 'right'], ['wipe', 'left'], ['patch', 'left']),
  caseFile('Jun', 'Rosy cheeks after recess', 3, 39, ['scanner', 'forehead'], ['scope', 'chest'], ['wipe', 'cheek'], ['balm', 'cheek']),
  caseFile('Tess', 'Two muddy knees', 4, 42, ['wipe', 'knee'], ['wipe', 'otherKnee'], ['balm', 'knee'], ['patch', 'knee'], ['patch', 'otherKnee']),
  caseFile('Remy', 'A garden of itchy spots', 0, 43, ['scanner', 'left'], ['wipe', 'left'], ['balm', 'left'], ['wipe', 'cheek'], ['balm', 'cheek']),
  caseFile('Sol', 'A tumble off the scooter', 2, 43, ['scope', 'chest'], ['scanner', 'forehead'], ['wipe', 'right'], ['patch', 'right'], ['wipe', 'knee'], ['patch', 'knee']),
  caseFile('Kit', 'Glitter everywhere', 1, 43, ['scanner', 'cheek'], ['wipe', 'cheek'], ['wipe', 'left'], ['wipe', 'right'], ['balm', 'cheek'], ['patch', 'right']),
  caseFile('Rue', 'The great playground pile-up', 3, 44, ['scanner', 'forehead'], ['scope', 'chest'], ['wipe', 'knee'], ['patch', 'knee'], ['wipe', 'otherKnee'], ['balm', 'otherKnee'], ['patch', 'otherKnee']),
  caseFile('Ari', 'The last patient of the shift', 4, 46, ['scope', 'chest'], ['scanner', 'forehead'], ['wipe', 'cheek'], ['balm', 'cheek'], ['wipe', 'left'], ['patch', 'left'], ['wipe', 'right'], ['patch', 'right']),
];

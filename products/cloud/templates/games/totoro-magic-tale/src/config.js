// Lowercase runes carry acorns. A # is a rooted bramble. A dot is an empty cell.
export const STAGES = [
  { name: 'Fern Hollow', moves: 7, spirit: 1, map: [
    'LLDDM', 'LlDDM', 'mMLLd', 'MMlLD', 'DDMMM',
  ] },
  { name: 'Dewdrop Path', moves: 7, spirit: 1, map: [
    'DDlLL', 'dmLMM', 'DDmML', 'LmDLL', 'LDdMM',
  ] },
  { name: 'Bramble Gate', moves: 7, spirit: 1, map: [
    'DdllL', 'D##LM', 'mMMMD', 'LL#dD', 'LLMMM',
  ] },
  { name: 'Amber Glade', moves: 8, spirit: 1, map: [
    'lLDDaA', 'MLD#AA', 'mMALLD', 'D#ALdD', 'DDAAML', 'LLaMML',
  ] },
  { name: 'Mothlight Grove', moves: 8, spirit: 1, map: [
    'aADMml', 'ADDMML', 'LL#LDD', 'LMA#dD', 'MMaLAL', 'DDALLL',
  ] },
  { name: 'Moonroot Steps', moves: 8, spirit: 1, map: [
    'LDLaAM', 'lDDAAM', 'DLL#dD', 'DM#ADL', 'AaMM#L', 'ADMmlL',
  ] },
  { name: 'Thistle Bridge', moves: 9, spirit: 1, map: [
    'aALDDmM', 'A#LDDLl', 'DMM#aAL', 'dMMAA#D', 'LldLMMd', 'LDDM#AL', 'DAAMALL',
  ] },
  { name: 'Firefly Fen', moves: 9, spirit: 1, map: [
    'mMADlLD', 'LDADLLd', 'lD#M#AA', 'DAaMMLL', 'DADL#LD', 'M#DLADd', 'MMMaaLL',
  ] },
  { name: 'The Old Garden', moves: 9, spirit: 1, map: [
    'lADLmmA', 'LADA#AA', 'MD#AlLD', 'mDDML#D', 'ADaM#La', 'AAALDLM', 'DD#LDMM',
  ] },
  { name: 'Heart of the Wood', moves: 9, spirit: 1, map: [
    'ADlMDmL', 'aDLLDML', 'D#MA#Aa', 'dMMaALL', 'AL#LD#M', 'AAL#DDM', 'mMDAlLA',
  ] },
];

export const SPELL = {
  minimumGroup: 2,
  chargeGroup: 5,
  maxCharges: 2,
  runePoints: 30,
  acornPoints: 90,
  bramblePoints: 110,
  moveBonus: 100,
};

export const RUNE = {
  L: { name: 'Leaf', light: '#b9f29a', face: '#57b580', shade: '#23634e', ink: '#e1ffc5' },
  D: { name: 'Dew', light: '#a6f4f2', face: '#4faab6', shade: '#245867', ink: '#d0ffff' },
  M: { name: 'Moon', light: '#ded1ff', face: '#a38ad8', shade: '#574982', ink: '#f1ddff' },
  A: { name: 'Ember', light: '#ffe7a1', face: '#dc9a60', shade: '#915340', ink: '#fff2bc' },
};

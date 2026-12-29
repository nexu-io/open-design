export const RULES = {
  traySize: 7,
  matchSize: 3,
  comboWindow: 6,
  maxCombo: 5,
  matchPoints: 100,
  comboPoints: 50,
};

export const SPECIES = {
  clown:  { name: 'Clownfish', color: 0xff751f, accent: 0xffd14b },
  tang:   { name: 'Blue tang', color: 0x346df6, accent: 0xc3ef52 },
  puffer: { name: 'Pufferfish', color: 0xffc049, accent: 0xffeb9a },
  octo:   { name: 'Octopus', color: 0xe644a0, accent: 0xff9ad8 },
  turtle: { name: 'Sea turtle', color: 0x65bd42, accent: 0xc7f06f },
  ray:    { name: 'Manta ray', color: 0x7869e9, accent: 0xc8a8ff },
  star:   { name: 'Sea star', color: 0xff656a, accent: 0xffbd86 },
  shell:  { name: 'Pearl shell', color: 0x51d9bc, accent: 0xd3fff0 },
};

// Each slash separates a depth layer, with one letter per match of three.
const speciesCodes = { C: 'clown', B: 'tang', P: 'puffer', O: 'octo', T: 'turtle', R: 'ray', S: 'star', H: 'shell' };
export const LEVELS = [
  { name: 'Coral Cove',    seconds: 58, seed: 104, waves: 'CBP/OCT' },
  { name: 'Bubble Bay',    seconds: 62, seed: 215, waves: 'BCSO/PTR' },
  { name: 'Kelp Garden',   seconds: 66, seed: 326, waves: 'TBRP/OHSC' },
  { name: 'Pearl Lagoon',  seconds: 70, seed: 437, waves: 'HSOB/TCRP/HS' },
  { name: 'Sunken Reef',   seconds: 73, seed: 548, waves: 'RPCT/BOSH/CTR' },
  { name: 'Tidal Tunnel',  seconds: 72, seed: 659, waves: 'TPHC/ROSB/HTPR' },
  { name: 'Moonlit Shoal', seconds: 75, seed: 760, waves: 'OBSR/PTHC/BSOR/HT' },
  { name: 'Glass Trench',  seconds: 74, seed: 871, waves: 'RHPT/CSBO/THPC/ROH' },
  { name: 'Phantom Reef',  seconds: 73, seed: 982, waves: 'SBRC/OTHP/RBTO/SHPC' },
  { name: 'The Deep',      seconds: 70, seed: 993, waves: 'THRO/SBCP/OBRH/PCST' },
].map(level => ({
  ...level,
  groups: level.waves.split('/').map(wave => Array.from(wave, code => speciesCodes[code])),
}));

export const PALETTE = {
  deep: 0x073948,
  foam: 0xb9fff6,
  gold: 0xffdc82,
};

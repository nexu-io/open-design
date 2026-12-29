export const WORLD = {
  width: 390,
  columns: 7,
  tile: 50,
  left: 20,
  metersPerRow: 5,
  gravity: 970,
  maxFall: 580,
  digInterval: 0.145,
  comboWindow: 1.1,
};

export const STORAGE_SLOT = 'dig-deeper.best.v2';

export const MATERIALS = {
  s: { hits: 1, points: 10 },
  h: { hits: 2, points: 25 },
  g: { hits: 1, points: 90, gem: 1 },
  j: { hits: 2, points: 140, gem: 1 },
  '#': { hits: Infinity, points: 0 },
};

export const PALETTES = [
  { sky: '#271a29', rock: ['#915656', '#633740', '#3a2636'], rim: '#e49a68', gem: '#77ffd5', rare: '#ffb9f0' },
  { sky: '#2c1a27', rock: ['#a86150', '#703d43', '#422733'], rim: '#f3a476', gem: '#84f6dc', rare: '#ffbb89' },
  { sky: '#201b33', rock: ['#745077', '#513953', '#31283e'], rim: '#d196aa', gem: '#91eeff', rare: '#f5aaff' },
  { sky: '#151f34', rock: ['#4a6b89', '#354963', '#252c44'], rim: '#94d4dc', gem: '#a4ffe7', rare: '#ffd1fb' },
  { sky: '#2e1929', rock: ['#9b4d5b', '#663144', '#392237'], rim: '#ed8f86', gem: '#9bf2ef', rare: '#ffe08c' },
];

// Each string is one row, from the surface to the lift.
// s soil, h hard rock, g gem, j gem in hard rock, # bedrock, . air.
export const LEVELS = [
  { name: 'Lantern Shaft', quota: 2, palette: 0, rows: [
    'sssgsss', 'sssgsss', 'sgsssgh', 'hssgssh', 'ssgsshs', 'shsssjs',
    'sgshsss', 'hssgssh', 'sshssgs', 'sssgsss',
  ] },
  { name: 'Copper Run', quota: 3, palette: 1, rows: [
    'sssgssh', 'sghshss', 'sshgsss', 'hsshsjs', 'ssgsshs', 'jshsgss',
    'shs.hsh', 'sgssshs', 'hssjssh', 'shgshss', 'ssshsgs', 'sgsgssh',
  ] },
  { name: 'Split Seam', quota: 4, palette: 2, rows: [
    'shsgshs', 'sgs.sgs', 'hsh#hsh', 'sjh#hgs', 'shg#shs', 'gss#sjs',
    'shs#shs', 'sghshgs', 'hssjssh', 'ss#.#ss', 'shsgshs', 'sgsgsgs',
  ] },
  { name: 'Quartz Gallery', quota: 5, palette: 3, rows: [
    'hssjssh', 'ssg.gss', 'shs.hsh', 'gsjhjsg', 'hss#ssh', 'shg#gss',
    'jsh.hsj', 'sssgsss', '##hsh##', 'sshgshs', 'jsshsjs', 'shg.gsh',
    'hssjssh', 'gshshsg',
  ] },
  { name: 'Ember Drift', quota: 5, palette: 4, rows: [
    'hgjshss', 'shs#sgs', 'ssg#hjs', 'jsh#sgh', 'hsghshs', 'ss...ss',
    'sjsghjs', '#hhshh#', 'jsg#gsh', 'hsh#hjs', 'sgs.sgs', 'hssjssh',
    'ss#g#ss', 'gshshsg', 'hjsjsjh',
  ] },
  { name: 'Violet Fault', quota: 6, palette: 2, rows: [
    'hshjhsj', 'sgs#hgs', 'hjs#sjh', 'shg#ghs', 'hss.shh', 'jshghsj',
    '##hsh##', 'sgjhjgs', 'hsh#hsh', 'jsj#jsj', 'shs.shs', 'hggsggh',
    'sg.#.gs', 'hsh#hsh', 'sgjhjgs', 'hjhghjh',
  ] },
  { name: 'Flooded Vault', quota: 6, palette: 3, rows: [
    'sjhjhjs', 'hss.ssh', '##hgh##', 'jsghgsj', 'h#hsh#h', 'g#sjh#g',
    'hsshssh', 'sgj#jgs', 'hsh#hsh', 'jhg#ghj', 'shs.shs', 'hg.j.gh',
    'jsghgsj', '#shghs#', '#gsjsg#', 'hhshshh', 'sjgjgjs',
  ] },
  { name: 'Rust Labyrinth', quota: 7, palette: 1, rows: [
    'hssjssh', 'j#hsh#j', 'g#sjs#g', 'hsh.shh', '#gjhjg#', 'sh#h#hs',
    'jh#g#hj', 'gh#j#hg', 'sghshgs', 'hjs#sjh', 'hgg#hgh', 'jsj#jsj',
    'hsh.shh', '#gjhjg#', 'sghshgs', 'hj#j#jh', 'shsgshs', 'gjjhjgg',
  ] },
  { name: 'Garnet Chasm', quota: 8, palette: 4, rows: [
    'sjhjhjs', 'hgh#hgh', 'jsh#hsj', 'hgj#jgh', 'shs#shs', 'jh...hj',
    'hgjhjgh', '#hhjhh#', 'j#hsh#j', 'h#gjg#h', 'hshshsh', 'jg.#.gj',
    'hsh#hsh', 'jhj#jhj', 'hgh#hgh', 'sjh.hjs', '##gjg##', 'hjhjhjh',
    'gjgsgjg', 'hshjshh',
  ] },
  { name: 'The Deep Crown', quota: 9, palette: 2, rows: [
    'hjhjhjh', 'jgh#hgj', 'hsh#hsh', 'jhj#jhj', 'hgh#hgh', 'jh...hj',
    '#hjhjh#', 'hj#j#jh', 'hg#g#gh', 'jh#j#hj', 'jghshgj', '##hjh##',
    'shjhjhs', 'hgh#hgh', 'jhj#jhj', 'hsh#hsh', 'jgj#jgj', 'hhg.ghh',
    'g##j##g', 'hjhjhjh', 'gjghgjg', 'hjjgjjh',
  ] },
];

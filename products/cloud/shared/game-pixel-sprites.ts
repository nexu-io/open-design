/**
 * Shared retro 16x16 pixel avatar sprites, bounds-centered viewBoxes, and standalone SVG renderer
 * ported from PR #423 (`feat(game): add For You hub, creator persona, profile sharing`) for
 * Studio React components and published static Creator Profile HTML pages.
 */

export const GAME_PIXEL_AVATAR_IDS = [
  'slime',
  'knight',
  'dragon',
  'ghost',
  'astronaut',
  'cat-mage',
  'cyber-ninja',
  'arcade',
  'mimic',
  'robo-duck',
  'star-fox',
  'mushroom',
  'shiba',
  'cool-penguin',
  'frog-king',
  'panda',
  'alien-dj',
  'wizard-owl',
  'octo-captain',
  'bunny-pop',
  'tiger-cub',
  'axolotl',
  'corgi-pilot',
  'koala',
] as const;
export type GamePixelAvatarId = typeof GAME_PIXEL_AVATAR_IDS[number];

/** Expressive character portraits prioritized for creator and community avatars (excludes inanimate objects). */
export const PLAYFUL_CHARACTER_AVATAR_IDS: readonly GamePixelAvatarId[] = [
  'shiba',
  'cat-mage',
  'astronaut',
  'frog-king',
  'cool-penguin',
  'panda',
  'alien-dj',
  'star-fox',
  'bunny-pop',
  'tiger-cub',
  'axolotl',
  'corgi-pilot',
  'octo-captain',
  'wizard-owl',
  'cyber-ninja',
  'knight',
  'robo-duck',
  'dragon',
  'koala',
  'slime',
  'ghost',
  'mushroom',
] as const;

export const GAME_AVATAR_BACKDROPS = ['mint', 'sky', 'amber', 'rose', 'violet', 'slate'] as const;
export type GameAvatarBackdrop = typeof GAME_AVATAR_BACKDROPS[number];

export const PIXEL_AVATAR_LABELS: Record<GamePixelAvatarId, string> = {
  slime: 'Bouncy Slime',
  knight: 'Pixel Knight',
  dragon: 'Crimson Drake',
  ghost: 'Arcade Ghost',
  astronaut: 'Star Voyager',
  'cat-mage': 'Cat Mage',
  'cyber-ninja': 'Cyber Ninja',
  arcade: 'Retro Cabinet',
  mimic: 'Loot Chest',
  'robo-duck': 'Robo Duck',
  'star-fox': 'Nebula Fox',
  mushroom: 'Spore Cap',
  shiba: 'Shiba Pup',
  'cool-penguin': 'Cool Penguin',
  'frog-king': 'Crown Frog',
  panda: 'Bamboo Panda',
  'alien-dj': 'Neon Alien',
  'wizard-owl': 'Owl Sage',
  'octo-captain': 'Captain Octo',
  'bunny-pop': 'Pixel Bunny',
  'tiger-cub': 'Arcade Tiger',
  axolotl: 'Pink Axolotl',
  'corgi-pilot': 'Corgi Pilot',
  koala: 'Chill Koala',
};

export type PixelSpriteSpec = {
  palette: Record<string, string>;
  rows: readonly string[];
};

// 12 original 16x16 retro pixel-art sprites encoded as compact character grids.
// Every sprite is 100% original artwork (zero third-party commercial game IP).
export const PIXEL_SPRITES: Record<GamePixelAvatarId, PixelSpriteSpec> = {
  slime: {
    palette: { '.': '#18241d', g: '#4ade80', d: '#22c55e', h: '#bbf7d0', w: '#ffffff', e: '#0f172a' },
    rows: [
      '................',
      '......dddd......',
      '....ddggggdd....',
      '...dghggggggd...',
      '..dghhgggggggd..',
      '..dggggggggggd..',
      '.dggggggggggggd.',
      '.dgggegggggeggd.',
      '.dgggewgggewggd.',
      '.dgggeegggeeggd.',
      '.dggggggggggggd.',
      '.dggggdggdggggd.',
      '..dddddddddddd..',
      '................',
      '................',
      '................',
    ],
  },
  knight: {
    palette: { s: '#94a3b8', l: '#e2e8f0', d: '#475569', r: '#ef4444', k: '#0f172a', g: '#fbbf24' },
    rows: [
      '......rrrr......',
      '.....rrrrrr.....',
      '....dddddddd....',
      '...dlllllllld...',
      '...dlssssssld...',
      '...dlkkkkkkld...',
      '...dlkgggkkld...',
      '...dlssssssld...',
      '....dddddddd....',
      '...dssssssssd...',
      '..dlsdssssdsld..',
      '..dlsdssssdsld..',
      '...dddddddddd...',
      '....ddd..ddd....',
      '................',
      '................',
    ],
  },
  dragon: {
    palette: { r: '#ef4444', d: '#b91c1c', o: '#f97316', y: '#fde047', k: '#1e1b18', w: '#fef2f2' },
    rows: [
      '..y..........y..',
      '..ry........yr..',
      '...rrddddddrr...',
      '..drrrrrrrrrrd..',
      '..drryrrrryrrd..',
      '..drrkrrrrkrrd..',
      '..drrrrrrrrrrd..',
      '...drrooooorrd..',
      '..drrryyyyrrrd..',
      '..wrrdyyyydrrw..',
      '...dddyyyyddd...',
      '....drrddrrd....',
      '...ddrr..rrdd...',
      '................',
      '................',
      '................',
    ],
  },
  ghost: {
    palette: { w: '#f8fafc', s: '#cbd5e1', b: '#94a3b8', e: '#1e293b', p: '#fb7185' },
    rows: [
      '.....wwwwww.....',
      '...wwwwwwwwww...',
      '..wwwwwwwwwwww..',
      '..wwwwwwwwwwww..',
      '.wwwwwwwwwwwwww.',
      '.wwweewwwweewww.',
      '.wwweewwwweewww.',
      '.wwpwwwwwwwwpww.',
      '.wwwwwwwwwwwwww.',
      '.wwwwswwwwswwww.',
      '.wwwwswwwwswwww.',
      '.wwwwwwwwwwwwww.',
      '.www.wwwww.wwww.',
      '.ww...www...ww..',
      '................',
      '................',
    ],
  },
  astronaut: {
    palette: { w: '#f8fafc', s: '#cbd5e1', v: '#38bdf8', d: '#0284c7', h: '#bae6fd', r: '#fb7185' },
    rows: [
      '....wwwwwwww....',
      '...wwwwwwwwww...',
      '..wwddddddddww..',
      '..wdvhhhhhhvdw..',
      '..wdvvvvvvvvdw..',
      '..wdvvvvvvvvdw..',
      '..wwddddddddww..',
      '...wwwwwwwwww...',
      '..sswwrwwrwwss..',
      '..sswwwwwwwwss..',
      '..sswwwsswwwss..',
      '...wwwwwwwwww...',
      '....www..www....',
      '................',
      '................',
      '................',
    ],
  },
  'cat-mage': {
    palette: { p: '#7c3aed', l: '#a78bfa', y: '#fbbf24', f: '#fef3c7', e: '#1e1b4b', k: '#f472b6' },
    rows: [
      '.......pp.......',
      '......pppp......',
      '.....pppppp.....',
      '....pyyyyyyp....',
      '..pppppppppppp..',
      '...fllffffllf...',
      '...ffffffffff...',
      '...ffeffffeff...',
      '...ffffkkffff...',
      '....ffffffff....',
      '...pppllllppp...',
      '...pppppppppp...',
      '....pppppppp....',
      '................',
      '................',
      '................',
    ],
  },
  'cyber-ninja': {
    palette: { n: '#1e293b', s: '#334155', c: '#22d3ee', h: '#a5f3fc', r: '#f43f5e', f: '#fed7aa' },
    rows: [
      '....nnnnnnnn....',
      '...nnnnnnnnnn...',
      '...rrrrrrrrrr...',
      '..rrnnnnnnnnnn..',
      '..rnffffffffnr..',
      '...nccccccccn...',
      '...nhcccccchn...',
      '...nnnnnnnnnn...',
      '..ssnnnnnnnnss..',
      '..ssnnccccnnss..',
      '...snnnnnnnns...',
      '...nnnnnnnnnn...',
      '....nnn..nnn....',
      '................',
      '................',
      '................',
    ],
  },
  arcade: {
    palette: { d: '#312e81', p: '#6366f1', c: '#38bdf8', s: '#0f172a', y: '#facc15', r: '#ef4444' },
    rows: [
      '...pppppppppp...',
      '..pyyyyyyyyyyp..',
      '..pppppppppppp..',
      '..pdssssssssdp..',
      '..pdsccssccsdp..',
      '..pdssccccssdp..',
      '..pdssssssssdp..',
      '..pppppppppppp..',
      '..pprrppppyypp..',
      '..pppppppppppp..',
      '..pddddddddddp..',
      '..pddddddddddp..',
      '..pddddddddddp..',
      '..dddddddddddd..',
      '................',
      '................',
    ],
  },
  mimic: {
    palette: { w: '#92400e', l: '#d97706', g: '#fbbf24', y: '#fef08a', k: '#1c1917', t: '#f8fafc' },
    rows: [
      '...gggggggggg...',
      '..glwwwwwwwwlg..',
      '..gwwwwwwwwwwg..',
      '..gggggggggggg..',
      '..ktttkkkktttk..',
      '..kkkkkkkkkkkk..',
      '..ktttkkkktttk..',
      '..gggggyyggggg..',
      '..glwwgyygwwlg..',
      '..glwwwwwwwwlg..',
      '..glwwwwwwwwlg..',
      '..gggggggggggg..',
      '................',
      '................',
      '................',
      '................',
    ],
  },
  'robo-duck': {
    palette: { y: '#facc15', o: '#f97316', s: '#94a3b8', c: '#22d3ee', k: '#0f172a', w: '#fef9c3' },
    rows: [
      '......ssss......',
      '.....yyyyyy.....',
      '....yyyyyyyy....',
      '...yyywyyccyy...',
      '...yyyyyyccyy...',
      '...yyyyyooooo...',
      '....yyyyyooo....',
      '...ssyyyyyyss...',
      '..syyyyyyyyyys..',
      '..syyyyssyyyys..',
      '...ssssssssss...',
      '.....oo..oo.....',
      '....ooo..ooo....',
      '................',
      '................',
      '................',
    ],
  },
  'star-fox': {
    palette: { o: '#f97316', d: '#c2410c', w: '#fff7ed', k: '#1c1917', c: '#38bdf8' },
    rows: [
      '..oo........oo..',
      '..ooo......ooo..',
      '..owoo....oowo..',
      '...oooooooooo...',
      '..oooooooooooo..',
      '..ookooookoooo..',
      '..owooooooooow..',
      '...wwwoookwww...',
      '....wwwwwwww....',
      '...ccoooooocc...',
      '...ccwwwwwwcc...',
      '....dddddddd....',
      '................',
      '................',
      '................',
      '................',
    ],
  },
  mushroom: {
    palette: { r: '#ef4444', d: '#dc2626', w: '#ffffff', c: '#fef3c7', e: '#1c1917', p: '#fca5a5' },
    rows: [
      '.....rrrrrr.....',
      '...rrwwrrwwrr...',
      '..rrwwwrrwwwrr..',
      '..rrrrrrrrrrrr..',
      '.rwwrrrrrrrrwwr.',
      '.rwwrrrrrrrrwwr.',
      '.dddddddddddddd.',
      '...cccccccccc...',
      '...cccecccecc...',
      '...cccecccecc...',
      '...ccpccccpcc...',
      '....cccccccc....',
      '.....cccccc.....',
      '................',
      '................',
      '................',
    ],
  },
  shiba: {
    palette: { y: '#f59e0b', l: '#fcd34d', w: '#fffbeb', k: '#1e1b18', r: '#ef4444', p: '#fb7185' },
    rows: [
      '..yy........yy..',
      '..yly......yly..',
      '..yyyyyyyyyyyy..',
      '.yyyyyyyyyyyyyy.',
      '.yylyyyyyyylyyy.',
      '.yykyyyyyyykyyy.',
      '.yywwwwwwwwwwyy.',
      '..wwwwkwwkwwww..',
      '..wwwwwwwwwwww..',
      '...wwwwppwwww...',
      '....wwwppwww....',
      '...rrrrrrrrrr...',
      '...yyywwwwyyy...',
      '....yywwwwyy....',
      '................',
      '................',
    ],
  },
  'cool-penguin': {
    palette: { n: '#1e293b', s: '#475569', w: '#f8fafc', k: '#020617', c: '#38bdf8', o: '#f97316' },
    rows: [
      '....nnnnnnnn....',
      '...nnssssssnn...',
      '..nnnnnnnnnnnn..',
      '..nnwwwwwwwwnn..',
      '.nkkkkkkkkkkkkn.',
      '.nkccckkkkccckn.',
      '.nnkkkkkkkkkknn.',
      '..nnwwwooowwnn..',
      '..nnwwwoowwwnn..',
      '..nnnnwwwwnnnn..',
      '..snnnwwwwnnns..',
      '..snnnwwwwnnns..',
      '...nnnnnnnnnn...',
      '....oo....oo....',
      '................',
      '................',
    ],
  },
  'frog-king': {
    palette: { g: '#22c55e', h: '#86efac', y: '#facc15', r: '#ef4444', e: '#0f172a', p: '#fb7185' },
    rows: [
      '....yy.yy.yy....',
      '....yyyyyyyy....',
      '....yyryyryy....',
      '..gggghhhhgggg..',
      '..ghghggggghgh..',
      '.gggggggggggggg.',
      '.ggegggggggeggg.',
      '.ggpggggggggpgg.',
      '.gggggggggggggg.',
      '..ggghhhhhhggg..',
      '..ggghhhhhhggg..',
      '...gggggggggg...',
      '....gg....gg....',
      '................',
      '................',
      '................',
    ],
  },
  panda: {
    palette: { w: '#f8fafc', k: '#0f172a', s: '#cbd5e1', p: '#fb7185', e: '#38bdf8', g: '#22c55e' },
    rows: [
      '..kkk......kkk..',
      '..kkkwwwwwwkkk..',
      '...wwwwwwwwww...',
      '..wwwwwwwwwwww..',
      '.wwwkkkwwkkkwww.',
      '.wwkewkwwkewkww.',
      '.wwwkkkwwkkkwww.',
      '..wwwwwkkwwwww..',
      '..wwpwwwwwwpww..',
      '...wwwwwwwwww...',
      '..ggssssssssgg..',
      '..kkkkwwwwkkkk..',
      '...kkkwwwwkkk...',
      '................',
      '................',
      '................',
    ],
  },
  'alien-dj': {
    palette: { g: '#4ade80', d: '#16a34a', e: '#0f172a', w: '#ffffff', m: '#ec4899', c: '#22d3ee' },
    rows: [
      '.......cc.......',
      '.......gg.......',
      '....mmggggmm....',
      '...mmggggggmm...',
      '..mmggggggggmm..',
      '.mmgeeggggeegmm.',
      '.mmgewggggewgmm.',
      '.mmgeeggggeegmm.',
      '..mmggggggggmm..',
      '...mggddddggm...',
      '....dddddddd....',
      '...ddddccdddd...',
      '....dddddddd....',
      '................',
      '................',
      '................',
    ],
  },
  'wizard-owl': {
    palette: { p: '#7c3aed', l: '#c4b5fd', w: '#f8fafc', y: '#facc15', k: '#1e1b4b', o: '#f97316' },
    rows: [
      '..pp........pp..',
      '..ppllllllllpp..',
      '...pppppppppp...',
      '..ppwwwwwwwwpp..',
      '.ppwykwwwwkywpp.',
      '.ppwyywwwwyywpp.',
      '.ppwwwwookwwwpp.',
      '..ppwwwoowwwpp..',
      '..ppplllllllppp.',
      '..ppppllllpppp..',
      '...pppppppppp...',
      '....oo....oo....',
      '................',
      '................',
      '................',
      '................',
    ],
  },
  'octo-captain': {
    palette: { c: '#fb7185', d: '#e11d48', w: '#f8fafc', n: '#1e293b', g: '#facc15', k: '#0f172a' },
    rows: [
      '....wwwwwwww....',
      '...wwwwwgwwww...',
      '...nnnnnnnnnn...',
      '..cccccccccccc..',
      '..cccccccccccc..',
      '.ccckcccccckccc.',
      '.cccccccccccccc.',
      '.ccccddddddcccc.',
      '..cccccccccccc..',
      '..cc.cc..cc.cc..',
      '.cc..cc..cc..cc.',
      '.c...cc..cc...c.',
      '................',
      '................',
      '................',
      '................',
    ],
  },
  'bunny-pop': {
    palette: { w: '#fff1f2', s: '#fecdd3', p: '#f472b6', k: '#1e293b', y: '#facc15', c: '#38bdf8' },
    rows: [
      '...ww......ww...',
      '...wp......pw...',
      '...wp......pw...',
      '...wp......pw...',
      '...wwwyyyywww...',
      '..wwwwwwwwwwww..',
      '..wwkwwwwwwkww..',
      '..sswwwppwwwss..',
      '...wwwwwwwwww...',
      '....cccccccc....',
      '...wwccccccww...',
      '...wwwwwwwwww...',
      '....ss....ss....',
      '................',
      '................',
      '................',
    ],
  },
  'tiger-cub': {
    palette: { o: '#f97316', y: '#fdba74', k: '#1c1917', w: '#fff7ed', p: '#fb7185', g: '#22c55e' },
    rows: [
      '..kk........kk..',
      '..koyyoooooyok..',
      '..ookokkkkokoo..',
      '.oooooooooooooo.',
      '.okoooyyyyooook.',
      '.oogkooooookgoo.',
      '.ooowwwwwwwwooo.',
      '..owwwkwwkwwwo..',
      '..owwwwppwwwwo..',
      '...ywwwwwwwwy...',
      '..ooookkkkoooo..',
      '...ooooyyoooo...',
      '....oo....oo....',
      '................',
      '................',
      '................',
    ],
  },
  axolotl: {
    palette: { p: '#f472b6', l: '#fbcfe8', m: '#db2777', k: '#1e1b4b', w: '#ffffff', r: '#be185d' },
    rows: [
      '................',
      '.m..pppppppp..m.',
      'mm.pppppppppp.mm',
      '.m.ppllllllpp.m.',
      'mm.pkppppppkp.mm',
      '.m.pwppppppwp.m.',
      '...ppprrrrppp...',
      '...ppllllllpp...',
      '....pppppppp....',
      '...pppppppppp...',
      '...pppllllppp...',
      '....pp....pp....',
      '................',
      '................',
      '................',
      '................',
    ],
  },
  'corgi-pilot': {
    palette: { o: '#ea580c', w: '#fef3c7', b: '#78350f', c: '#38bdf8', h: '#bae6fd', k: '#1c1917' },
    rows: [
      '..bb........bb..',
      '..bbbbbbbbbbbb..',
      '..bccccbbccccb..',
      '.bbcchhbbhccbb..',
      '.bboooooooooobb.',
      '.oookooooookooo.',
      '.ooowwwwwwwwooo.',
      '..owwwkwwkwwwo..',
      '..owwwwwwwwwwo..',
      '...bbbbbbbbbb...',
      '...oooowwoooo...',
      '...oooowwoooo...',
      '....oo....oo....',
      '................',
      '................',
      '................',
    ],
  },
  koala: {
    palette: { s: '#94a3b8', l: '#cbd5e1', w: '#f8fafc', k: '#1e293b', p: '#fda4af', g: '#4ade80' },
    rows: [
      '.sss........sss.',
      'sllsssssssssslls',
      'sllsssssssssslls',
      '.ssssssssssssss.',
      '..ssskssssksss..',
      '..sswskkkkswss..',
      '..ssspkkkkpsss..',
      '...ssskkkksss...',
      '....slllllls....',
      '...gsssssssss...',
      '..ggsssssssss...',
      '...ssllllllss...',
      '....ss....ss....',
      '................',
      '................',
      '................',
    ],
  },
};

function computeSpriteViewBox(spec: PixelSpriteSpec, pad: number): string {
  let minX = 16;
  let maxX = -1;
  let minY = 16;
  let maxY = -1;
  spec.rows.forEach((row, y) => {
    [...row].forEach((cell, x) => {
      if (cell !== '.' && spec.palette[cell]) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    });
  });
  if (maxX < minX || maxY < minY) {
    return '0 0 16 16';
  }
  const contentW = maxX - minX + 1;
  const contentH = maxY - minY + 1;
  const span = Math.max(contentW, contentH);
  const viewSize = span + pad * 2;
  const viewX = minX - (span - contentW) / 2 - pad;
  const viewY = minY - (span - contentH) / 2 - pad;
  const fmt = (value: number) => Number(value.toFixed(3));
  return `${fmt(viewX)} ${fmt(viewY)} ${fmt(viewSize)} ${fmt(viewSize)}`;
}

const SPRITE_VIEWBOXES: Record<GamePixelAvatarId, string> = Object.fromEntries(
  (Object.entries(PIXEL_SPRITES) as Array<[GamePixelAvatarId, PixelSpriteSpec]>).map(([id, spec]) => [
    id,
    computeSpriteViewBox(spec, 1.5),
  ]),
) as Record<GamePixelAvatarId, string>;

/** Shade a hex pixel color into a rich arcade-violet-tinted voxel side wall for crisp 3D extrusion. */
function shadeVoxelHex(hex: string, factor: number, violetMix: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return hex;
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  const mixR = r * (1 - violetMix) + 32 * violetMix;
  const mixG = g * (1 - violetMix) + 10 * violetMix;
  const mixB = b * (1 - violetMix) + 56 * violetMix;
  const clamp = (value: number) => Math.max(0, Math.min(255, Math.round(value)));
  const hex2 = (value: number) => clamp(value).toString(16).padStart(2, '0');
  return `#${hex2(mixR * factor)}${hex2(mixG * factor)}${hex2(mixB * factor)}`;
}

/** Render a compact run-length-compressed pixel rectangle run (reduces SVG DOM nodes by ~65%). */
export type PixelSpriteRect = {
  x: number;
  y: number;
  w: number;
  fill: string;
  shadeMid: string;
  shadeDeep: string;
};

const SPRITE_RECTS: Record<GamePixelAvatarId, readonly PixelSpriteRect[]> = Object.fromEntries(
  (Object.entries(PIXEL_SPRITES) as Array<[GamePixelAvatarId, PixelSpriteSpec]>).map(([id, spec]) => {
    const rects: PixelSpriteRect[] = [];
    spec.rows.forEach((row, y) => {
      let x = 0;
      while (x < row.length) {
        const cell = row[x];
        const fill = cell !== '.' ? spec.palette[cell] : undefined;
        if (!fill) {
          x += 1;
          continue;
        }
        let end = x + 1;
        while (end < row.length && row[end] === cell) {
          end += 1;
        }
        rects.push({
          x,
          y,
          w: end - x,
          fill,
          shadeMid: shadeVoxelHex(fill, 0.64, 0.18),
          shadeDeep: shadeVoxelHex(fill, 0.42, 0.28),
        });
        x = end;
      }
    });
    return [id, rects];
  }),
) as unknown as Record<GamePixelAvatarId, readonly PixelSpriteRect[]>;

/** Return horizontal run-length compressed `<rect>` runs for a sprite (with precomputed 3D voxel shades). */
export function pixelSpriteRects(avatarId: GamePixelAvatarId): readonly PixelSpriteRect[] {
  return SPRITE_RECTS[avatarId] ?? SPRITE_RECTS.slime;
}

/** Return a symmetric square SVG viewBox centered tightly around a sprite's visible pixels. */
export function pixelSpriteViewBox(avatarId: GamePixelAvatarId): string {
  return SPRITE_VIEWBOXES[avatarId] ?? SPRITE_VIEWBOXES.slime;
}

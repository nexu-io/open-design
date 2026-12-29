export const WIDTH = 1280;
export const HEIGHT = 720;
export const MAX_DT = 0.05;
export const STITCH_POINTS = 30;
export const BLOOM_POINTS = 120;
export const FINISH_POINTS = 220;
export const MOVES = { up: [0, -1], right: [1, 0], down: [0, 1], left: [-1, 0] };

export const ISLANDS = [
  { name: 'Cloverbank', felt: ['#f0ceff', '#bb8ae0', '#655171'], thread: '#ffcf8c' },
  { name: 'Buttercup Cay', felt: ['#ffdaa6', '#d69b78', '#7c4d60'], thread: '#ffe096' },
  { name: 'Thimble Moss', felt: ['#cde9ad', '#83b686', '#42635b'], thread: '#ffd6ab' },
  { name: 'Aster Reach', felt: ['#dacfef', '#8989c7', '#514f81'], thread: '#ffb9c3' },
  { name: 'Ribbon Fen', felt: ['#ffd4df', '#d891ac', '#794c73'], thread: '#ffdb98' },
  { name: 'Moonspool', felt: ['#cadcf4', '#8ca5d3', '#505782'], thread: '#ffd1e5' },
  { name: 'Golden Selvedge', felt: ['#ffe6af', '#d8ad72', '#825e66'], thread: '#ffd88a' },
];

// Space = open water, . = felt, _ = gap, ~ = deep gap, # = bramble.
// S = start, F = bloom, G = pennant, digits = units of yarn in a spool.
export const LEVELS = [
  { name: 'First Stitches', island: 0, capacity: 2, yarn: 1,
    hint: 'Stitch across gaps, gather yarn, and bring every bloom to the pennant.',
    map: ['    .G ', ' S._2_ ', ' .   . ', ' .   . ', ' ._ F. ', '       '] },
  { name: 'Clover Crossing', island: 0, capacity: 2, yarn: 1,
    hint: 'Follow the spools to keep enough yarn for the crossing.',
    map: ['    .G ', ' S._2_ ', ' _   . ', ' ._1_. ', ' F ..F ', '       '] },
  { name: 'A Bigger Basket', island: 1, capacity: 3, yarn: 2,
    hint: 'Your bigger basket holds 3 yarn. Pick up what you can carry.',
    map: ['       ', ' S.3_ .', '  _ _ F', ' F.___.', '    _  ', '  G..  '] },
  { name: 'The Moss Labyrinth', island: 2, capacity: 3, yarn: 2,
    hint: 'Bramble patches block the way. Spend yarn where it opens a useful route.',
    map: ['  .G   ', ' S.#_F ', ' ._  2 ', ' #.##. ', ' F_2_. ', '       '] },
  { name: 'The Aster Hook', island: 3, capacity: 4, yarn: 2, hook: true,
    hint: 'Your new hook crosses deep blue gaps for 2 yarn.',
    map: ['       ', ' S.~3_ ', ' .    G', ' ~ 2_..', ' F_._ F', '       '] },
  { name: 'Two Tides', island: 3, capacity: 4, yarn: 3, hook: true,
    hint: 'Watch the deep gaps. A spool can hold yarn for a return trip.',
    map: [' .F~.G ', ' _ # _ ', ' S.~4. ', ' . _ # ', ' _.2~F ', '       '] },
  { name: 'The Mend', island: 4, capacity: 4, yarn: 2, hook: true, rewind: true,
    hint: 'Your mending needle rewinds your last move once per attempt.',
    map: ['       ', ' S.~F. ', ' _  #~ ', ' 3. _G ', ' ._2_. ', '  F    '] },
  { name: 'Moonlight Detour', island: 5, capacity: 4, yarn: 2, hook: true, rewind: true,
    hint: 'Plan your return before crossing to the outer blooms.',
    map: ['   .~F ', ' S._3  ', ' .#  _ ', ' ~2_.. ', ' .  #~ ', ' F._.G '] },
  { name: 'Golden Knots', island: 6, capacity: 5, yarn: 3, hook: true, rewind: true,
    hint: 'Your travel basket holds 5 yarn. Save some for the final deep gap.',
    map: ['   .~F ', ' S._4_ ', ' .#  . ', ' _ .~G ', ' F~3 # ', ' ._..F '] },
  { name: 'The Last Thread', island: 6, capacity: 5, yarn: 3, hook: true, rewind: true,
    hint: 'Leave a trail you can retrace. All three blooms open the final pennant.',
    map: ['  F~._2 ', ' S._  ~ ', ' #_3#.F ', ' F. ~_  ', '  ._4~G ', '        '] },
];

export function tileAt(level, x, z) {
  return level.map[z]?.[x] ?? ' ';
}

export function yarnCost(level, tile) {
  if (tile === '_') return 1;
  if (tile === '~') return level.hook ? 2 : Infinity;
  return tile === ' ' || tile === '#' ? Infinity : 0;
}

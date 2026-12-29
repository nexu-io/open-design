export const FIELD = { width: 396, height: 704, cell: 43, top: 214 };
export const RULES = { points: 5, perfectBonus: 500 };
export const PALETTE = {
  R: ['#fff1df', '#ff8bb8', '#fa427a', '#6d133d'],
  B: ['#e7ffff', '#70e3ff', '#258bfc', '#173874'],
  G: ['#f3ffda', '#a9ff8f', '#40cf7a', '#155e45'],
  Y: ['#fffbd0', '#ffe483', '#ffa830', '#814317'],
  V: ['#faebff', '#d5a0ff', '#9759f4', '#47238b'],
};

// Rows are written top to bottom. A dot is empty. Colors match the palette initials.
export const STAGES = [
  { name: 'First Light', target: 700, rows: [
    'RRBBYY', 'RRBBYY', 'GGRRBB', 'GGRRBB', 'YYGGRR', 'YYGGRR',
  ] },
  { name: 'Twinkle Lane', target: 850, rows: [
    'RRGGBB', 'RBGGBB', 'RBRRYY', 'BBRRGY', 'YYBBGY', 'YYBBGG',
  ] },
  { name: 'Candy Orbit', target: 950, rows: [
    'RRVGGYY', 'RBVGGBY', 'BBVVBBY', 'YYRRVVV', 'YGRRRGG', 'YGGBBGG',
  ] },
  { name: 'Moonbow', target: 1100, rows: [
    'RRGG.BB', 'RYGGVBB', 'YYRVVBR', 'YYRGRRR', 'BBBGVYY', 'GBVVVYY', 'GGBBRRV',
  ] },
  { name: 'Comet Trail', target: 1250, rows: [
    '..YYB...', '.RRYBBV.', 'GRVYGGBB', 'GGVVGRRB', 'BBRYGRVV', 'BGRYYGVV', 'GGVBBGYY',
  ] },
  { name: 'Prism Drift', target: 1400, rows: [
    'B..RR..Y', 'B.GRVY.Y', 'BGGVVYGY', 'RYBBRRGB', 'RYGBBVVB', 'VVGRYVGG', 'VBRRYYBG',
  ] },
  { name: 'Aurora Run', target: 1550, rows: [
    'G.RVVB.Y', 'GGRVGBYY', 'RRYBGGBV', 'RYBBRYVV', 'VGRRYGBB', 'VGGBBGRY', 'YYVBRRRY',
  ] },
  { name: 'Deep Space', target: 1700, rows: [
    'VRY..BGR', 'VBYRGYGR', 'GVVRGYBY', 'GBYYBBBY', 'RRGRVVVG', 'YBGGVRRG', 'YBBRVVRB', 'RRGGRRBB',
  ] },
  { name: 'Nova Bloom', target: 1850, rows: [
    'Y.GVVB.R', 'YBGYVBRR', 'VBGYRGYY', 'VVRRRGGG', 'RYYVBRVB', 'RRGVBVVB', 'GBGRYGRV', 'GGBRYYVV',
  ] },
  { name: 'Supernova', target: 2000, rows: [
    'RBBVGBYY', 'RBGVYBRY', 'GGYYYRRY', 'VGRVGRBV', 'VBRVGBBV', 'YBVGBVGR', 'YRVGBRGG', 'YRRRBRVV',
  ] },
];

export const VIEW = { width: 360, height: 640, horizon: 293, baseline: 522, laneWidth: 68 };

export const RULES = {
  lives: 3,
  lookahead: 360,
  firstRow: 242,
  finishGap: 95,
  jumpTime: .72,
  jumpHeight: 87,
  laneResponse: 18,
  recovery: 1.05,
  comboCap: 5,
  treatPoints: 100,
  clearance: { p: 13, h: 35, x: Infinity },
};

export const PALETTE = {
  sky: ['#93d4dd', '#fff3bd', '#81b77c', '#386e53'],
  road: ['#ecd498', '#dba86d', '#c58b59'],
  edge: '#fff1ab',
  turf: ['#93b658', '#386f4c'],
  hurdle: ['#ffe4a2', '#dd8d4d', '#864d37'],
  water: ['#dafaed', '#70c5ce', '#3c899b'],
  hedge: ['#c6db69', '#77a94d', '#306449'],
  treat: ['#fffbe0', '#ffdb82', '#cf8645'],
  coat: ['#ffe0a1', '#e69853', '#aa5937'],
  cream: ['#fff9df', '#f7dfae'],
  ink: '#502e29',
  spark: ['#fff8ce', '#ffd170', '#ff9967', '#d5ed9a'],
};

// Each three-character row reads left to right: bone (b), puddle (p), hurdle (h), hedge (x), or empty (.).
const trail = (name, speed, gap, rows) => ({ name, speed, gap, rows: rows.split(' ') });

export const STAGES = [
  trail('Sunbeam Lane', 102, 166, '.b. bbb .p. b.b bpb .b. h.. .bb .p. bbb .h. b.b .b.'),
  trail('Daisy Bend', 108, 162, 'b.. .b. ..b b.p .hb pb. .bb h.h .b. b.p pb. .hp bbb'),
  trail('Duck Pond', 114, 160, '.b. ppp .b. ppb bpp .bb p.p .h. bbb pph b.p hbb .b.'),
  trail('Picnic Hill', 119, 155, 'bbb h.b .bp b.h h.h .b. phb bhp .b. hpp ppb b.h bbb'),
  trail('Fern Hollow', 125, 152, '.b. x.b bx. .bx bbb xp. .hx xbh pbx .b. x.x .p. bbb'),
  trail('Brook Crossing', 130, 149, '.bb ppp bx. xpb bxp .bb hhh bbb .hx pxb bpx ppp .b.'),
  trail('Maple Mile', 136, 146, 'b.b xbh hxb .bp hph .b. phx xhp bbb bxh xhb .x. b.b'),
  trail('Wildflower Way', 142, 143, 'bbb ppp x.b bhx hxb bb. x.x php .b. xbh hbx ppp bbb'),
  trail('High Meadow', 148, 141, '.b. hhh pbx xpb bxp .b. xhx b.b pxh hxb bpx hhh bbb'),
  trail('Golden Sprint', 154, 138, 'bbb xpx x.h hxb pxh .b. hhh bpb xhb hpx bxp xhx ppp bbb'),
];

export const ENDLESS = {
  name: 'Endless Dash',
  speed: 116,
  gap: 146,
  maxSpeed: 176,
  acceleration: .019,
  rows: [
    ['bbb', '.p.', 'b.h', 'hb.', 'p.b', 'b.p'],
    ['x.b', '.bx', 'h.h', 'ppb', 'bx.', 'hxb'],
    ['hhh', 'xpx', 'hbx', 'bxh', 'phx', 'ppp'],
  ],
};

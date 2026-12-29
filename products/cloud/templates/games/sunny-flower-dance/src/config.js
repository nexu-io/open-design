export const FIELD = {
  width: 432, height: 768, horizon: 226, feet: 599, sight: 870,
  firstRow: 355, rowGap: 220, finishGap: 160,
  lanes: [-1, 0, 1], edge: 1.24, steering: 13,
  gravity: 1240, jump: 505, springLift: 94, hearts: 3, mercy: 1,
};

export const PALETTE = {
  deep: '#0a2120', pine: '#103630', mint: '#a1e9ad',
  cream: '#fff5cd', gold: '#ffc148', orange: '#e66c24',
  rose: '#ffaaa8', violet: '#c6a2ff',
};

const stage = (name, hint, speed, accent, chart) => ({
  name, hint, speed, accent, rows: chart.split(' '),
});

// Rows run from left to right. o = sunlight, + = high sunlight, t = thorn,
// b = tall bramble, p = bounce pad, s = moving thorn, . = open lane.
export const STAGES = [
  stage('First Light', 'Find your footing among the sunbeams.', 182, '#f9be59',
    '.o. o.. ..o .t. oto t.o .p. .+. o.o .o.'),
  stage('Daisy Shuffle', 'Pick a lane or hop over the thorns.', 192, '#f9ae5e',
    'o.. to. .ot t.o o.t .t. .+. p.o .t+ o.b ..o'),
  stage('Bramble Boogie', 'Sway around the tall brambles.', 204, '#efa28e',
    '.o. bo. .ob tob o.b .bt b.o op. .+. tb+ o.o'),
  stage('Pollen Pop', 'Bounce pads lift you to high sunlight.', 214, '#ffd170',
    'opo .+. b.o p.b +.o .pb b+. t.o ..p o.+ bto .o.'),
  stage('Hedge Hop', 'Time your hops through alternating traps.', 225, '#acce83',
    'o.b tbo obt .+. bto p.b +ot tob ob. .bt b.o .o.'),
  stage('Honey Hustle', 'Moving thorns sweep across the lanes.', 234, '#f5b16f',
    '.o. os. b.o .so t.b o.s .po b+. so. obt ..s .o.'),
  stage('Twilight Twist', 'Read the moving thorns between brambles.', 243, '#c4acee',
    'o.b .so bto .b+ s.o bp. t+. o.b .so obt s.o b.+'),
  stage('Petal Panic', 'Chain spring jumps through the thicket.', 252, '#f197af',
    'bpo .+b pob +bt .so bt. o.p to+ .sb opb .+. b.o'),
  stage('Moonflower Mix', 'Watch both sides as the rhythm picks up.', 262, '#9de6cf',
    '.o. sb. ots b.o .pb .+t bso ob. po. +bt .so b.o t.o'),
  stage('Golden Encore', 'Give the garden one last golden groove.', 274, '#ffcc61',
    'o.b .so bop tb+ ost .pb b+t ob. s.o bpo .+b tbo obs .o.'),
];

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

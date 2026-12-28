export const RULES = Object.freeze({
  width: 400,
  fixedStep: 1 / 120,
  maxFrame: 0.05,
  playerSize: 26,
  gravity: 1520,
  cubeJump: 472,
  triangleJump: 438,
  airJump: 380,
  padJump: 595,
  orbJump: 500,
  buffer: 0.1,
  coyote: 0.07,
  leadIn: 2,
  leadOut: 2,
});

export const PALETTES = {
  ion:    { sky: '#101433', floor: '#111e38', light: '#66f3ff', danger: '#ff568c', player: '#ffc267' },
  rose:   { sky: '#281332', floor: '#301935', light: '#ff9de4', danger: '#ff705d', player: '#ffee99' },
  mint:   { sky: '#082925', floor: '#15382f', light: '#77ffbd', danger: '#ff8585', player: '#ffd371' },
  violet: { sky: '#20153f', floor: '#291d48', light: '#bd9cff', danger: '#ff658d', player: '#ffe18e' },
  amber:  { sky: '#2d1c25', floor: '#392431', light: '#ffc080', danger: '#ff668c', player: '#82fff0' },
};

export const PIECES = Object.freeze({
  '.': 'Clear', s: 'Spike', d: 'Double spike', b: 'Block', h: 'Tall block',
  p: 'Pit', j: 'Launch pad', o: 'Air orb', g: 'Gem', t: 'Form gate',
  q: 'Shield', l: 'Pulse gate', x: 'Boss pulse',
});

// Each character is one beat. Spaces mark phrases and have no effect on timing.
const TRACKS = [
  ['First Light',   'ion',    110, 120, 'Tap before a spike. Follow the lit beat marks.',    '.g.s ..s. g.s. ..b. g.s. .g..'],
  ['Afterglow',     'rose',   115, 123, 'Land on blocks or jump over them.',                 '.s.g .b.. gd.. s.g. .b.s ..gd .s..'],
  ['Gap Theory',    'mint',   118, 127, 'Jump before the floor falls away.',                 '.s.g .p.. g.b. .p.g .d.. p.g. .s.p ..g.'],
  ['Spring Circuit','amber',  122, 130, 'Launch pads bounce you automatically.',             '.s.g .jp. g.d. .j.. g.p. .jd. g.b. .p..'],
  ['Orbit Shift',   'violet', 125, 132, 'Tap near a ring in midair for a boost.',              '.s.o p.g. .d.o p.g. .j.. g.b. .o.p .g.s'],
  ['Prism Run',     'ion',    129, 135, 'Cross the form gate to unlock an extra air jump.',   '.t.g .h.. g.p. .d.h ..g. p.s. .h.g .p.s .g..'],
  ['Voltage Bloom', 'mint',   133, 137, 'Pulse gates flash just before they fire.',          '.q.g .l.. g.d. .t.h .p.g .l.s .j.. g.l. .h.p ..g.'],
  ['Hot Relay',     'amber',  137, 140, 'A shield absorbs one hit. Pits still end the run.', '.g.q .d.h .p.g .t.l ..p. g.h. .l.d .j.p g.s. .h.l .g..'],
  ['Night Signal',  'violet', 141, 142, 'Mix air jumps and orb boosts to keep the rhythm.',   '.t.g .h.p g.l. .o.d .p.g .h.l .q.s .j.p g.h. .l.o p.g. .d..'],
  ['Final Pulse',   'rose',   146, 146, 'Jump when the boss targets the floor ahead.',        '.t.g .l.h .q.p g.x. .d.g .x.. p.h. .x.g .j.p .h.x ..g. d.x. .g..'],
];

export function makeLevel(name, palette, bpm, spacing, hint, pattern) {
  const beats = [...pattern.replace(/\s/g, '')];
  const objects = beats.flatMap((kind, beat) => kind === '.' ? [] : [{
    kind,
    x: (beat + RULES.leadIn) * spacing,
    beat: beat + RULES.leadIn,
  }]);
  return {
    name, palette, bpm, spacing, hint, pattern, objects,
    speed: spacing * bpm / 60,
    finish: (beats.length + RULES.leadIn + RULES.leadOut) * spacing,
    gems: objects.filter(({ kind }) => kind === 'g').length,
  };
}

export const LEVELS = TRACKS.map((track) => makeLevel(...track));

export function shape(kind) {
  switch (kind) {
    case 's': return { width: 36, height: 32 };
    case 'd': return { width: 66, height: 35 };
    case 'b': return { width: 52, height: 39 };
    case 'h': return { width: 46, height: 69 };
    case 'p': return { width: 99, height: 0 };
    case 'j': return { width: 42, height: 9 };
    case 'l': return { width: 38, height: 48 };
    case 'x': return { width: 80, height: 36 };
    default: return { width: 26, height: 26 };
  }
}

export const pickupHeight = { g: 29, o: 76, q: 29 };

export function pulseState(object, playerX, spacing) {
  const contact = object.x - playerX;
  if (contact > spacing * 1.45 || contact < -shape(object.kind).width / 2 - 16) return 'idle';
  return contact > spacing * 0.27 ? 'warning' : 'active';
}

export function levelHint(level, run) {
  const ahead = level.objects.find((object) => object.x >= run.x - 4 && object.x < run.x + level.spacing * 1.7);
  const prompts = {
    p: 'Jump the gap', j: 'Pad launches on contact', o: 'Tap near the ring in midair',
    t: 'Triangle can jump again in midair', q: 'Collect a shield', l: 'Jump over the pulse',
    x: 'Jump over the boss pulse',
  };
  if (ahead && prompts[ahead.kind]) return prompts[ahead.kind];
  if (run.x < level.spacing * 4) return 'Tap or press Space to jump';
  return '';
}

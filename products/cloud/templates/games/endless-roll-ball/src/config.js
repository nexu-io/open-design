// Distance is measured in track units. Each marker's spacing is from the previous marker.
const turn = (spacing, lane) => ({ spacing, kind: 'turn', lane });
const gap = (spacing, length) => ({ spacing, kind: 'jump', length });

export const RULES = {
  laneSpacing: 1.77,
  bankLength: 5.8,
  runout: 15,
  jumpRunout: 1.6,
  jumpHeight: 1.05,
  anticipation: 7,
  perfectRatio: .41,
  chainCap: 10,
  maxDelta: .034,
};

const mint = { edge: '#65ffd0', face: '#234653', core: '#caffec', gap: '#ffb86f' };
const blue = { edge: '#70ddff', face: '#283c69', core: '#e2fbff', gap: '#ffd987' };
const rose = { edge: '#ffa4ec', face: '#513460', core: '#fff0ff', gap: '#ffd487' };

const stages = [
  ['First Light', 10, .88, .67, mint, [
    turn(16, 1), turn(14, 0), gap(15, 4), turn(15, -1), gap(15, 4.5), turn(16, 0),
  ]],
  ['Glassline', 11, .83, .61, blue, [
    gap(17, 4), turn(13, -1), turn(13, 0), turn(13, 1), gap(14, 5), turn(13, 0), gap(15, 5),
  ]],
  ['Sidewinder', 12, .79, .57, mint, [
    turn(16, -1), turn(12, 1), turn(13, 0), gap(14, 5), turn(13, -1), gap(13, 5.5), turn(14, 1), turn(13, 0),
  ]],
  ['Prism Drop', 13, .75, .54, rose, [
    gap(17, 5), gap(13, 5.5), turn(13, 1), gap(12, 6), turn(13, -1), turn(12, 0), gap(13, 6), turn(13, 1),
  ]],
  ['Pulse Coil', 14, .72, .49, blue, [
    turn(17, 1), turn(12, -1), gap(12, 6), turn(13, 0), gap(12, 5), turn(12, 1), turn(12, -1), gap(14, 6.5), turn(13, 0),
  ]],
  ['Cold Circuit', 15, .68, .46, mint, [
    gap(17, 6), turn(13, -1), gap(12, 6.5), turn(13, 1), gap(12, 5.5), gap(12, 6), turn(13, 0), turn(12, -1), gap(13, 6.5),
  ]],
  ['Neon Divide', 16, .64, .43, rose, [
    turn(17, -1), turn(11, 1), gap(12, 7), gap(13, 6), turn(13, -1), turn(11, 0), gap(12, 7), turn(13, 1), gap(12, 7), turn(13, 0),
  ]],
  ['Voltage Run', 17, .61, .40, blue, [
    gap(18, 7), turn(13, 1), turn(11, -1), gap(12, 7.5), turn(13, 0), gap(12, 6.5), turn(13, -1), turn(11, 1), gap(12, 7.5), gap(13, 6),
  ]],
  ['Afterimage', 18, .57, .37, rose, [
    turn(17, 1), gap(11, 7), turn(13, 0), turn(11, -1), gap(11, 7.5), gap(13, 8), turn(13, 1), gap(11, 7), turn(13, -1), turn(11, 0), gap(11, 8),
  ]],
  ['Overdrive', 19, .54, .34, mint, [
    gap(18, 8), turn(13, -1), turn(11, 1), gap(11, 7.5), turn(13, -1), gap(11, 8), gap(13, 7), turn(13, 1), turn(11, 0), gap(11, 8.5), turn(13, -1), gap(11, 8.5),
  ]],
];

export const LEVELS = stages.map(([name, speed, width, tapSeconds, palette, markers]) => {
  let z = 0;
  let x = 0;
  const features = markers.map(({ spacing, kind, lane, length }) => {
    z += spacing;
    const to = kind === 'turn' ? lane * RULES.laneSpacing : x;
    const feature = { kind, z, from: x, to, end: z + (length ?? RULES.bankLength) };
    x = to;
    return feature;
  });
  return { name, speed, width, tapSeconds, palette, features, finish: features.at(-1).end + RULES.runout };
});

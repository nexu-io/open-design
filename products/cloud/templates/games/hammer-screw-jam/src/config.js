export const WIDTH = 390;
export const HEIGHT = 760;
export const STEP_LIMIT = 1 / 30;
export const HIT_RADIUS = 24;
export const PARKING_X = [103, 149, 195, 241, 287];

export const MATERIALS = {
  teal:  { face: ['#a5f4e7', '#48b9af', '#237479'], edge: '#153f49', grain: '#d9fff3' },
  blue:  { face: ['#c8defb', '#6897c6', '#3c6189'], edge: '#213a56', grain: '#e1f0ff' },
  steel: { face: ['#eff7f7', '#a2b5bc', '#67808b'], edge: '#364b5a', grain: '#faffff' },
  wood:  { face: ['#f9c482', '#cb8546', '#945426'], edge: '#673b23', grain: '#7d421b', wood: true },
  oak:   { face: ['#ffe2a1', '#ddb475', '#ad7740'], edge: '#74502c', grain: '#996235', wood: true },
};

// A–E are columns and 1–6 are rows. Each plate lists its drilled eyelets
// from end to end. Plates later in a stage sit in front of earlier ones.
// Extra sockets are empty; a solid plate can cover them until it drops.
const layouts = [
  ['First Turn', 4, 2, '', '', [
    ['wood', 'A3 E3'], ['teal', 'C2 C4'],
  ]],
  ['Cross Brace', 7, 2, 'A5 E2 B2', '', [
    ['oak', 'A3 C3 E3'], ['blue', 'C2 C4'], ['teal', 'A5 E5'],
  ]],
  ['Pinwheel', 8, 2, 'B3 D4', 'D2', [
    ['wood', 'A2 E2'], ['steel', 'B1 B5'], ['oak', 'A4 E4'], ['teal', 'D2 D5'],
  ]],
  ['Switchback', 9, 2, 'B3 D4 C5', 'C4', [
    ['oak', 'A2 E2'], ['blue', 'B2 B5'], ['wood', 'A5 E5'],
    ['steel', 'C2 C4'], ['teal', 'A3 E3'],
  ]],
  ['The Wedge', 10, 2, 'C2 B3 D4 C5', 'C3', [
    ['wood', 'A1 E5'], ['steel', 'A5 E1'], ['oak', 'A2 E2'],
    ['blue', 'B2 B5'], ['teal', 'A4 E4'],
  ]],
  ['Dead Center', 14, 2, 'B3 D3 B5 D5 E4', 'B2 D4', [
    ['oak', 'A3 C3 E3'], ['blue', 'B1 B2 B4'], ['wood', 'D2 D4 D6'],
    ['steel', 'A5 E5'], ['teal', 'A2 E2'], ['blue', 'C1 C5'],
  ]],
  ['Over & Under', 13, 2, 'B2 D2 B4 D4 C5', 'C3 D5', [
    ['wood', 'A1 E5'], ['blue', 'A5 E1'], ['oak', 'A3 C3 E3'],
    ['steel', 'D2 D5'], ['wood', 'A4 E4'], ['teal', 'B1 B5'],
  ]],
  ['Double Lock', 14, 2, 'B2 D2 B4 D4 B6 D6', 'C2 C4', [
    ['wood', 'A2 C2 E2'], ['oak', 'A4 C4 E4'], ['steel', 'B1 B5'],
    ['blue', 'D1 D5'], ['wood', 'A6 E6'], ['teal', 'C1 C6'],
  ]],
  ['Steel Trap', 15, 2, 'B3 D3 B5 D5 C2 C4', 'D2 A4', [
    ['oak', 'A2 E2'], ['wood', 'A4 E4'], ['steel', 'A1 E5'],
    ['blue', 'A5 E1'], ['oak', 'D2 D6'], ['steel', 'A4 A6'],
    ['teal', 'A3 E3'],
  ]],
  ['Final Assembly', 17, 2, 'B2 D2 B3 D3 B5 D5 B6 D6 C4', 'C2 D4 C6', [
    ['wood', 'A2 C2 E2'], ['blue', 'A1 E5'], ['oak', 'A5 E1'],
    ['steel', 'B1 B4'], ['wood', 'D4 D6'], ['blue', 'A6 C6 E6'],
    ['steel', 'C1 C5'], ['teal', 'A3 E3'],
  ]],
];

const cells = (value) => value ? value.split(' ') : [];
const coordinates = (id) => ({
  x: 65 + (id.charCodeAt(0) - 65) * 65,
  y: 207 + (Number(id[1]) - 1) * 65,
});

function makeStage([name, moves, parking, extras, blanks, layout]) {
  const empty = new Set(cells(blanks));
  const sockets = PARKING_X.map((x, index) => ({
    id: 'P' + (index + 1), x, y: 149, occupied: index >= parking,
  }));
  const anchors = new Set(layout.flatMap(([, ids]) => cells(ids)));
  for (const id of new Set([...anchors, ...cells(extras)])) {
    sockets.push({ id, ...coordinates(id), occupied: anchors.has(id) && !empty.has(id) });
  }

  const plates = layout.map(([material, ids], index) => {
    const anchors = cells(ids);
    const start = coordinates(anchors[0]);
    const end = coordinates(anchors.at(-1));
    const length = Math.hypot(end.x - start.x, end.y - start.y);
    return {
      id: index, material, anchors, length,
      x: (start.x + end.x) / 2, y: (start.y + end.y) / 2,
      angle: Math.atan2(end.y - start.y, end.x - start.x),
      radius: MATERIALS[material].wood ? 23 : 21,
    };
  });
  return { name, moves, sockets, plates };
}

export const STAGES = layouts.map(makeStage);

// A separate workpiece for the animated title screen.
export const SHOWCASE = makeStage(['Showcase', 0, 2, '', '', [
  ['oak', 'A2 E2'], ['blue', 'B1 B5'], ['wood', 'A4 E4'],
  ['steel', 'A5 E1'], ['teal', 'C2 D3'],
]]);

export const RULES = {
  maxDelta: 0.05,
  hitRadius: 0.38,
  sampleStride: 0.12,
  bonusCount: 200,
  storageSlot: 'one-stroke-dots:v2',
};

export const COLORS = {
  ink: '#101628',
  panel: '#151c33',
  tile: '#303957',
  tileEdge: '#566184',
  tileLit: '#594352',
  dot: '#a3afcc',
  glow: '#ffac62',
  line: '#ffd08a',
  core: '#fff1cc',
  danger: '#ff8b92',
};

export const STAGES = [
  ['First Light', 'A short climb to the first spark.', 'a3 c3 c1'],
  ['Switchback', 'Follow the turns around the gap.', 'a1 d1 d2 b2 b4 d4'],
  ['Sunroom', 'A rectangle with room to get turned around.', 'a1 c1 c2 a2 a3 c3 c4 a4'],
  ['Crosswinds', 'Plan your exit from the upper terrace.', 'b4 b2 a2 a1 e1 e2 c2 c4 e4 e5 a5'],
  ['Daybreak', 'Watch the small pockets along the rim.', 'b2 e2 e1 a1 a5 d5 d4 b4 b3 e3 e5'],
  ['Cloud Steps', 'Give the two ledges a way back.', 'a5 a3 d3 d2 b2 b1 f1 f3 e3 e4 b4 b5 f5 f6 c6'],
  ['Amber Crown', 'The center offers several tempting shortcuts.', 'a3 a1 f1 f6 a6 a4 e4 e2 b2 b3 d3'],
  ['Golden Hour', 'Pick a direction before entering the middle.', 'c4 c3 e3 e5 b5 b2 f2 f6 a6 a1 g1 g6'],
  ['Afterglow', 'Read each narrow turn before committing.', 'c4 e4 e3 b3 b6 f6 f2 a2 a7 g7 g1 c1'],
  ['Last Light', 'Make space for every corner of the board.', 'd4 e4 e5 c5 c3 f3 f6 b6 b2 g2 g7 a7 a1 h1 h8 b8'],
];

function expandRoute(notation) {
  const points = notation.split(' ').map(([col, row]) => [
    col.charCodeAt(0) - 97, Number(row) - 1,
  ]);
  const route = [points[0]];
  for (const [x, y] of points.slice(1)) {
    let [cx, cy] = route.at(-1);
    if (cx !== x && cy !== y) throw new Error('Stage segments must follow grid lines.');
    while (cx !== x || cy !== y) {
      cx += Math.sign(x - cx);
      cy += Math.sign(y - cy);
      route.push([cx, cy]);
    }
  }
  return route;
}

function makeStage(name, hint, route) {
  const minX = Math.min(...route.map(([x]) => x));
  const minY = Math.min(...route.map(([, y]) => y));
  const cells = route.map(([x, y]) => ({ x: x - minX, y: y - minY }));
  const cols = Math.max(...cells.map(({ x }) => x)) + 1;
  const rows = Math.max(...cells.map(({ y }) => y)) + 1;
  const lookup = new Map(cells.map(({ x, y }, i) => [y * cols + x, i]));
  function indexAt(x, y) {
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x >= cols || y < 0 || y >= rows) return undefined;
    return lookup.get(y * cols + x);
  }
  const neighbors = cells.map(({ x, y }) => [
    indexAt(x + 1, y), indexAt(x - 1, y), indexAt(x, y + 1), indexAt(x, y - 1),
  ].filter(i => i !== undefined));
  return { name, hint, cells, cols, rows, indexAt, neighbors };
}

const story = STAGES.map(([name, hint, route]) => makeStage(name, hint, expandRoute(route)));

function puzzleShape(stage) {
  return Array.from({ length: stage.cols * stage.rows }, (_, i) => {
    const cell = stage.indexAt(i % stage.cols, Math.floor(i / stage.cols));
    return cell === 0 ? 's' : cell === undefined ? '.' : '#';
  }).join('');
}

function buildArchive() {
  let seed = 179629;
  const random = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const used = new Set();
  const archive = [];
  for (let attempt = 0; attempt < 20000 && archive.length < RULES.bonusCount; attempt++) {
    const size = 5 + Math.floor(archive.length / 50);
    const target = 12 + Math.floor(archive.length / 8);
    const route = [[Math.floor(random() * size), Math.floor(random() * size)]];
    const visited = new Set([route[0].join(',')]);
    while (route.length < target) {
      const [x, y] = route.at(-1);
      const choices = [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]
        .filter(([cx, cy]) => cx >= 0 && cy >= 0 && cx < size && cy < size && !visited.has(`${cx},${cy}`));
      if (!choices.length) break;
      const next = choices[Math.floor(random() * choices.length)];
      route.push(next);
      visited.add(next.join(','));
    }
    if (route.length < target) continue;
    const name = `Archive ${String(archive.length + 1).padStart(3, '0')}`;
    const stage = makeStage(name, 'Read the shape. Find a path through every tile.', route);
    if (stage.neighbors.filter(cells => cells.length > 2).length < 4) continue;
    const shape = puzzleShape(stage);
    if (used.has(shape)) continue;
    used.add(shape);
    archive.push(stage);
  }
  return archive;
}

export const CAMPAIGNS = { story, archive: buildArchive() };

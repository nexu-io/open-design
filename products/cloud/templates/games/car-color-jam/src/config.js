export const PALETTE = {
  r: { name: 'Coral', paint: 0xf34c61, mark: '●', note: 523 },
  y: { name: 'Amber', paint: 0xffbc37, mark: '◆', note: 659 },
  b: { name: 'Blue', paint: 0x3287f6, mark: '■', note: 587 },
  g: { name: 'Mint', paint: 0x32cda0, mark: '▲', note: 698 },
  p: { name: 'Violet', paint: 0xa377f2, mark: '✦', note: 784 },
  o: { name: 'Orange', paint: 0xff8f4d, mark: '✚', note: 880 },
};

export const DIRECTIONS = {
  '^': { x: 0, z: -1, angle: 0, name: 'north' },
  '>': { x: 1, z: 0, angle: -Math.PI / 2, name: 'east' },
  'v': { x: 0, z: 1, angle: Math.PI, name: 'south' },
  '<': { x: -1, z: 0, angle: Math.PI / 2, name: 'west' },
};

export const RULES = {
  carSeats: 2,
  busSeats: 3,
  riderPoints: 100,
  departurePoints: 125,
  comboPoints: 75,
  dispatchSeconds: 0.7,
  departureSeconds: 0.44,
  queuePreview: 8,
};

export const LOT = {
  step: 1.52,
  gridZ: 1.5,
  bayZ: -3.36,
  bayStep: 1.88,
};

export function gridPosition(vehicle, stage) {
  return {
    x: (vehicle.col - (stage.width - 1) / 2) * LOT.step,
    z: LOT.gridZ + (vehicle.row - (stage.height - 1) / 2) * LOT.step,
  };
}

export function bayPosition(index, count) {
  return { x: (index - (count - 1) / 2) * LOT.bayStep, z: LOT.bayZ };
}

// Lowercase vehicles are cars, uppercase vehicles are buses. Directions use ^ > v <.
// The queue lists vehicle IDs in seating order. A suffix splits that vehicle's seats
// across separate arrivals, for example "0:1 2 0" seats one rider from vehicle 0 first.
function stage(name, bays, rows, queueOrder) {
  const cells = rows.map(row => row.split(' '));
  const vehicles = cells.flatMap((row, rowIndex) => row.flatMap(([paint, direction], col) => {
    if (paint === '.') return [];
    const color = paint.toLowerCase();
    const seats = paint === color ? RULES.carSeats : RULES.busSeats;
    return [{ row: rowIndex, col, color, direction, seats }];
  })).map((vehicle, id) => ({ ...vehicle, id }));
  const remaining = vehicles.map(vehicle => vehicle.seats);
  const queue = queueOrder.split(' ').filter(Boolean).flatMap(entry => {
    const [id, limit] = entry.split(':').map(Number);
    const count = limit ?? remaining[id];
    remaining[id] -= count;
    return Array(count).fill(vehicles[id].color);
  });
  if (remaining.some(Boolean)) throw new Error(`Seat count mismatch in ${name}`);
  return { name, bays, width: cells[0].length, height: rows.length, vehicles, queue };
}

export const STAGES = [
  stage('First Pickup', 3, [
    '. r^ b^ y^ .',
    'g< y^ r^ b^ p>',
  ], '0 2 4 1 5 6 3 7'),
  stage('Cross Street', 3, [
    'g< b^ . y^ r>',
    '. R< g^ B> .',
  ], '2 4 0 5 3 1 6'),
  stage('Rush Hour', 3, [
    'r< G^ y^ b^ .',
    'b< r^ P^ g> y>',
    '. p^ Y> . .',
  ], '2:1 7 8 2 6 9 10 0 4 1 5 3'),
  stage('Double Stop', 3, [
    '. P^ r^ g^ .',
    'y< b< G^ y> b>',
    '. R^ p^ B^ .',
  ], '1:1 5:1 5 1 9 0 3 4 8 7 6 2 10'),
  stage('Market Loop', 3, [
    'B< p^ y^ b^ O>',
    'r< G< o^ y> r>',
    '. P^ g^ R^ .',
  ], '3:1 2:1 9 2 3 7 5 11 8:1 0 8 1 12 10 6 4'),
  stage('Long Weekend', 3, [
    '. B^ o^ r^ .',
    'p< Y^ g^ O^ b>',
    'G< o^ P^ r^ y>',
    '. b^ R^ g^ .',
  ], '8:1 7 8 0 4:1 3:1 1 3 4 5 2 10 12 6 11 15 14 9 13'),
  stage('Night Shuttle', 3, [
    'g< P^ o^ y^ R>',
    'b< r^ G^ Y> p>',
    'O< b^ p^ B^ g>',
    '. y^ o^ r^ .',
  ], '9:1 10:1 0 10 9 4 1 5 8:1 14 8 6 11 15 2 3 13 7 12 17 16'),
  stage('Gridlock', 3, [
    'R< y^ B^ g^ p>',
    'o< P^ r^ Y^ b>',
    'G< b^ O^ p^ y>',
    'r< g^ Y^ B^ o>',
  ], '14:1 9:1 3 9 14 4 1 2 0 10 7:2 12:1 8 12 7 15 5 19 13 18 17 6 11 16'),
  stage('Last Connection', 3, [
    'b< O^ p^ R^ g>',
    'Y< g^ r^ B^ O>',
    'r< P^ y^ G^ p>',
    'b< o^ B^ y^ R>',
  ], '1:1 5:1 14 5 1 6 0 4 19:1 3:1 11 3 19 2 15 7 12 17 9 10 8 13 18 16'),
  stage('Grand Terminal', 3, [
    'P< r^ y^ B^ O>',
    'b< G^ P^ r^ Y>',
    'O< b^ G^ p^ r>',
    'y< R^ b^ O^ g>',
    'B< p^ Yv gv R>',
  ], '22:1 24:1 23 24 22 2 15 20 10 1 0 14:1 3:1 8 3 14 13 9 4 5 18 7 6 19 12 11 17 16 21'),
];

export function dispatchRoute(vehicle, stage) {
  const direction = DIRECTIONS[vehicle.direction];
  const bay = bayPosition(vehicle.bay, stage.bays);
  const edgeX = direction.x * 4.55;
  const outerX = vehicle.x > 0 ? 4.55 : -4.55;
  const start = { x: vehicle.x, z: vehicle.z };
  const approach = { x: bay.x, z: bay.z + 0.94 };
  if (direction.x) return [start, { x: edgeX, z: vehicle.z }, { x: edgeX, z: approach.z }, approach, bay];
  if (direction.z < 0) return [start, { x: vehicle.x, z: approach.z }, approach, bay];
  return [start, { x: vehicle.x, z: 5.45 }, { x: outerX, z: 5.45 }, { x: outerX, z: approach.z }, approach, bay];
}

export function routePoint(route, progress) {
  const lengths = route.slice(1).map((p, i) => Math.hypot(p.x - route[i].x, p.z - route[i].z));
  let distance = Math.max(0, Math.min(1, progress)) * lengths.reduce((sum, length) => sum + length, 0);
  for (let i = 0; i < lengths.length; i++) {
    const length = lengths[i];
    if (length && distance <= length) {
      const fraction = distance / length;
      const from = route[i];
      const to = route[i + 1];
      return { x: from.x + (to.x - from.x) * fraction, z: from.z + (to.z - from.z) * fraction,
        angle: Math.atan2(from.x - to.x, from.z - to.z) };
    }
    distance -= length;
  }
  return { ...route.at(-1), angle: 0 };
}

// A vehicle is [front column, front row, heading index, length in cells].
// Headings run clockwise from north. Name, board size and vehicles are the only
// data needed to remix a stage. The game verifies every layout by replaying it.
const lots = [
  ['First Shift', 4, [[0, 1, 2, 2], [1, 0, 3, 2], [2, 2, 1, 2], [3, 1, 1, 2]]],
  ['Side Street', 4, [[0, 2, 2, 3], [1, 1, 3, 2], [2, 0, 1, 2], [3, 1, 2, 2], [3, 3, 2, 2]]],
  ['Morning Rush', 5, [[0, 0, 3, 3], [0, 2, 2, 2], [1, 2, 0, 2], [1, 4, 1, 2], [3, 3, 3, 2]]],
  ['Taxi Rank', 5, [[0, 0, 0, 3], [1, 2, 3, 2], [3, 0, 1, 2], [3, 2, 0, 2], [3, 4, 3, 2], [4, 1, 2, 2]]],
  ['Cross Traffic', 5, [[0, 0, 3, 2], [0, 1, 0, 2], [1, 2, 3, 2], [2, 3, 1, 3], [3, 0, 3, 2], [3, 4, 3, 2], [4, 1, 0, 3]]],
  ['Market Day', 5, [[0, 2, 2, 3], [1, 4, 2, 2], [2, 0, 3, 3], [2, 2, 0, 2], [3, 1, 1, 2], [3, 4, 1, 2], [4, 1, 0, 2], [4, 3, 0, 2]]],
  ['Double Parked', 5, [[0, 1, 0, 2], [0, 4, 2, 2], [1, 0, 1, 2], [2, 1, 1, 2], [2, 3, 2, 2], [3, 2, 2, 2], [3, 4, 1, 2], [4, 0, 1, 3], [4, 2, 0, 3]]],
  ['Depot Run', 6, [[0, 2, 2, 3], [0, 5, 3, 3], [1, 0, 3, 2], [1, 3, 2, 2], [3, 0, 3, 2], [3, 2, 1, 2], [4, 1, 0, 2], [4, 5, 1, 2], [5, 5, 2, 3]]],
  ['Rush Hour', 6, [[0, 0, 3, 3], [0, 1, 0, 2], [0, 3, 0, 2], [1, 5, 1, 2], [3, 1, 1, 2], [3, 3, 1, 2], [3, 4, 3, 3], [4, 0, 3, 2], [4, 1, 0, 2], [5, 3, 2, 3]]],
  ['City Center', 6, [[0, 0, 0, 3], [1, 0, 3, 2], [1, 2, 2, 2], [1, 5, 2, 2], [2, 3, 2, 3], [3, 4, 3, 2], [3, 5, 1, 2], [4, 0, 3, 2], [4, 1, 0, 3], [5, 1, 0, 2], [5, 4, 0, 2]]],
  ['Gridlock', 6, [[0, 5, 2, 2], [1, 1, 0, 2], [1, 4, 2, 2], [1, 5, 3, 3], [2, 0, 1, 3], [2, 2, 2, 2], [3, 1, 0, 3], [4, 0, 1, 2], [4, 3, 0, 2], [4, 5, 3, 2], [5, 1, 2, 2], [5, 4, 2, 3]]],
  ['The Last Lot', 6, [[0, 0, 3, 2], [0, 1, 0, 2], [0, 4, 0, 2], [1, 2, 0, 2], [2, 1, 1, 2], [2, 4, 3, 3], [3, 2, 1, 2], [3, 5, 1, 3], [4, 0, 1, 3], [4, 2, 2, 2], [5, 1, 2, 2], [5, 5, 2, 3]]],
];

export const LEVELS = lots.map(([name, size, vehicles], index) => {
  const short = ['coupe', 'taxi', 'police', 'sport'];
  const long = ['van', 'bus'];
  let shortIndex = index;
  let longIndex = index;
  const cars = vehicles.map(([x, y, direction, length], carIndex) => ({
    id: carIndex + 1,
    x, y, direction, length,
    kind: length === 3 ? long[longIndex++ % long.length] : short[shortIndex++ % short.length],
  }));
  return { name, size, cars };
});

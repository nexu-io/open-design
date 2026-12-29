export const BOARD = { width: 390, height: 720 };
export const COLORS = {
  R: { name: 'Coral', light: '#ffb0a5', main: '#fa695e', dark: '#a92e42', mark: 'circle' },
  G: { name: 'Mint', light: '#a0fce1', main: '#37d7a7', dark: '#0c7768', mark: 'diamond' },
  Y: { name: 'Gold', light: '#fff1a7', main: '#ffc64f', dark: '#a65b24', mark: 'triangle' },
  B: { name: 'Sky', light: '#acdfff', main: '#61b9ff', dark: '#2857ac', mark: 'square' },
  P: { name: 'Lilac', light: '#f0cdff', main: '#b995fb', dark: '#6946a9', mark: 'cross' },
};

export const RULES = {
  arrival: .43,
  boarding: .16,
  departure: .27,
  passengerPoints: 25,
  busPoints: 100,
  streakPoints: 30,
  maxStreak: 5,
};

// Each lane lists buses from the exit back. R3 is a three-seat coral bus.
// Passenger groups read from the front of the queue; spaces only aid editing.
export const LEVELS = [
  { name: 'First Departure', bays: 3, lanes: ['R2 Y2', 'G2 B2', 'B2 G2', 'Y2 R2'], queue: 'RR GG BB YY BB GG YY RR' },
  { name: 'Across the Lane', bays: 3, lanes: ['B2 R2', 'Y2 B2', 'G2 R2'], queue: 'GG RR BB YY RR BB' },
  { name: 'Split Fares', bays: 3, lanes: ['Y3 G2', 'R3 B2', 'B2 R2'], queue: 'R YY RR BB Y GG RR BB' },
  { name: 'Platform Shuffle', bays: 3, lanes: ['R2 B3', 'Y2 P2', 'G2 R3', 'P2 Y2'], queue: 'PP BBB GG R YY RR PP RR YY' },
  { name: 'Two-Bay Terminal', bays: 2, lanes: ['G2 R3', 'Y2 B3', 'P2 R2', 'B2 G2'], queue: 'YY BBB GG RR PP R BB GG RR' },
  { name: 'Crossed Lines', bays: 3, lanes: ['G3 P2 B2', 'B2 R3 G2', 'Y2 B2 P2', 'R2 Y2'], queue: 'RR YY GG R G RR PP BB YY BB GG PP BB' },
  { name: 'Festival Traffic', bays: 3, lanes: ['P3 R2 G3', 'G2 B3 Y2', 'B2 P2 R3', 'Y3 G2 B2'], queue: 'GG PP BB P RR YY BBB GG Y PP RRR GGG YY BB' },
  { name: 'Rush Hour', bays: 2, lanes: ['B2 P2 G2', 'G3 R3 B2', 'Y2 G2 P2', 'P2 B3 R2'], queue: 'GG PP G BBB RR R YY GG PP BB GG BB RR PP' },
  { name: 'Night Connections', bays: 3, lanes: ['P3 B3 Y2 R2', 'Y2 R3 G2 B2', 'B2 G3 P2 Y3', 'R2 Y2 B2 P2'], queue: 'RR PP YY P RRR B GGG B GG BB P YY P BBB YY YYY RR BB PP' },
  { name: 'Last Bus Out', bays: 2, lanes: ['R3 B2 Y2 P2', 'G2 Y3 R2 B3', 'P2 G3 B2 R2', 'B3 P3 G2 Y2'], queue: 'RR GG R BB Y PP YY GGG RR B YY BB PP P BB PP GG RR BBB YY' },
];

export function busPosition(lane, row, laneCount) {
  return { x: 60 + (lane + .5) * 270 / laneCount, y: 462 + row * 54 };
}

export function bayPosition(slot, count) {
  return { x: 195 + (slot - (count - 1) / 2) * 87, y: 321 };
}

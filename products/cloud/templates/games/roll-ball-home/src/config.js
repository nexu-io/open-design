export const PHYSICS = {
  radius: 0.36,
  acceleration: 24,
  grip: 4.6,
  braking: 8.5,
  topSpeed: 5.2,
  gravity: 15,
  edgeGrace: 0.08,
  attempts: 3,
};

export const PALETTES = [
  { deck: 0x317a8a, face: 0x163e59, trim: 0x57e9e4, lamp: 0x8fffee },
  { deck: 0x446aab, face: 0x222f61, trim: 0x84a8ff, lamp: 0xb9d3ff },
  { deck: 0x87549c, face: 0x462855, trim: 0xe29df8, lamp: 0xffc5f8 },
];

const pad = (x, d, width, length, height = 0) => ({
  x, from: d - length / 2, to: d + length / 2, width, low: height, high: height, type: 'pad',
});
const lane = (x, from, to, width, low = 0, high = low, options = {}) => ({
  x, from, to, width, low, high, type: low === high ? 'lane' : 'ramp', ...options,
});
const point = (x, d) => ({ x, z: -d });
const plate = (id, x, d, duration = 0) => ({ id, ...point(x, d), duration });
const sweeper = (x, d, range, period, phase = 0) => ({ ...point(x, d), range, period, phase });

// Track distance increases away from the player. Heights are measured at the near and far edges.
export const LEVELS = [
  {
    name: 'First Light', tip: 'Drag in any direction. Follow the lights home.',
    start: point(0, 0), goal: point(0, 10),
    track: [pad(0, 0, 4.2, 3), lane(0, 1.5, 4, 2.55), lane(0, 4, 7, 2.55, 0, 0.9), pad(0, 9, 4.9, 4, 0.9)],
    gems: [point(0, 2.9), point(0, 5.4), point(0, 8.2)],
  },
  {
    name: 'Switchback', tip: 'Slow down at each turn. Release to brake.',
    start: point(-1.65, 0), goal: point(-0.8, 10.8),
    track: [pad(-1.65, 0, 3.4, 2.5), lane(-1.65, 1.25, 3.6, 1.8), pad(0, 4.5, 5.7, 1.8), lane(1.75, 5.4, 7.3, 1.65), pad(0.45, 8.25, 4.7, 1.9), lane(-0.8, 9.2, 10, 1.6), pad(-0.8, 11, 3.25, 2)],
    gems: [point(-1.65, 3), point(1.75, 4.5), point(0.2, 8.25)],
  },
  {
    name: 'Bridge Circuit', tip: 'Roll onto the amber switch to build the bridge.',
    start: point(0, 0), goal: point(0, 11.2),
    track: [pad(0, 0, 3.8, 3), lane(0, 1.5, 3.1, 1.9), pad(0, 4.25, 5.6, 2.3), lane(0, 5.4, 8.6, 1.9, 0, 0, { switchId: 'bridge' }), pad(0, 10.2, 3.7, 3.2)],
    switches: [plate('bridge', -1.85, 4.3)],
    gems: [point(1.8, 4.3), point(0, 7), point(0, 9.6)],
  },
  {
    name: 'Copper Rise', tip: 'Bank around the raised turn, then ride the long ramp down.',
    start: point(-1.5, 0), goal: point(1.55, 12),
    track: [pad(-1.5, 0, 3.3, 2.8), lane(-1.5, 1.4, 5.2, 1.95, 0, 1.75), pad(0, 6.15, 5.3, 1.9, 1.75), lane(1.55, 7.1, 10.9, 1.85, 1.75, 0.35), pad(1.55, 12, 3.3, 2.2, 0.35)],
    gems: [point(-1.5, 3.9), point(0, 6.15), point(1.55, 9.6)],
  },
  {
    name: 'Pendulum', tip: 'Watch the moving bumper and cross behind it.',
    start: point(0, 0), goal: point(0, 11.4),
    track: [pad(0, 0, 3.55, 2.8), lane(0, 1.4, 3.7, 1.8), pad(0, 5.9, 4.7, 4.4), lane(0, 8.1, 10.35, 1.7), pad(0, 11.45, 3.6, 2.2)],
    bumpers: [sweeper(0, 5.35, 1.65, 2.7), sweeper(0, 7.05, 1.55, 2.9, 2)],
    checkpoint: point(0, 4.35),
    gems: [point(0, 2.8), point(1.45, 6.2), point(0, 9.2)],
  },
  {
    name: 'Signal Rush', tip: 'The bridge stays open for four seconds. Roll as soon as it lights.',
    start: point(-1.3, 0), goal: point(1.3, 12.15),
    track: [pad(-1.3, 0, 3.35, 2.9), lane(-1.3, 1.45, 3.5, 1.8), pad(0, 4.55, 5, 2.1), lane(1.3, 5.6, 9.5, 1.65, 0, 0, { switchId: 'pulse' }), pad(1.3, 11.15, 3.55, 3.3)],
    switches: [plate('pulse', 0.25, 4.82, 4)],
    gems: [point(-1.3, 2.7), point(1.3, 7.55), point(1.3, 10.4)],
  },
  {
    name: 'Sky Gap', tip: 'Hold forward up the launch ramp. Keep the ball centered.',
    start: point(0, 0), goal: point(0, 12),
    track: [pad(0, 0, 4, 3), lane(0, 1.5, 3.7, 2.2), lane(0, 3.7, 6.5, 2.2, 0, 1.65, { launch: true }), pad(0, 9.4, 3.55, 3.4, 0.45), pad(0, 12, 4.1, 1.8, 0.45)],
    gems: [point(0, 2.7), point(0, 5.55), point(0, 9.65)],
  },
  {
    name: 'Twin Relays', tip: 'Two switches power two bridges. The green pad saves your place.',
    start: point(-0.5, 0), goal: point(1.6, 13.6),
    track: [pad(-0.5, 0.45, 4.4, 3.5), lane(-1.35, 2.2, 4.6, 1.6, 0, 0, { switchId: 'one' }), pad(0, 6.1, 5.2, 3), lane(1.6, 7.6, 11.6, 1.65, 0, 0, { switchId: 'two' }), pad(1.6, 13, 3.65, 2.8)],
    switches: [plate('one', 0.9, 1.35), plate('two', -1.45, 6.55)],
    checkpoint: point(0.75, 6.2), bumpers: [sweeper(0.1, 5.35, 1.35, 3.2)],
    gems: [point(-1.35, 3.55), point(1.65, 6.8), point(1.6, 12.2)],
  },
  {
    name: 'High Wire', tip: 'Tap and release for small corrections on the narrow turns.',
    start: point(1.5, 0), goal: point(-1.45, 13.1),
    track: [pad(1.5, 0, 3.4, 2.7), lane(1.5, 1.35, 4.4, 1.35, 0, 1.4), pad(0, 5.15, 4.6, 1.5, 1.4), lane(-1.45, 5.9, 7.8, 1.28, 1.4), pad(-0.65, 8.65, 3.4, 1.7, 1.4), lane(0.45, 9.5, 11.6, 1.32, 1.4, 0.3), pad(-0.5, 12.65, 4.25, 2.1, 0.3)],
    gems: [point(1.5, 3.5), point(-1.45, 7.2), point(0.45, 10.7)],
  },
  {
    name: 'Home Run', tip: 'Power the bridge, dodge the bumper, then commit to the jump.',
    start: point(0, 0), goal: point(0, 16.15),
    track: [pad(0, 0.3, 4.7, 3.5), lane(0, 2.05, 4.7, 1.65, 0, 0, { switchId: 'final' }), pad(0, 6, 4.5, 2.6), lane(0, 7.3, 8.1, 2.05), lane(0, 8.1, 11, 2.05, 0, 1.8, { launch: true }), pad(0, 14, 3.6, 3.4, 0.45), pad(0, 16.05, 4.5, 2, 0.45)],
    switches: [plate('final', -1.35, 0.85)],
    checkpoint: point(0, 6.85), bumpers: [sweeper(0, 5.75, 1.55, 2.7, 1)],
    gems: [point(0, 3.4), point(0, 9.95), point(0, 14.55)],
  },
];

export const TAU = Math.PI * 2;
export const TRACK = { width: 390, height: 830, x: 195, y: 415, rx: 103, ry: 155, laneOffset: 15 };
export const RULES = {
  health: 3,
  tapSeconds: 0.36,
  laneResponse: 16,
  collisionReach: 0.0105,
  collisionLane: 0.68,
  pickupLane: 0.62,
  crashGrace: 0.85,
  distanceScore: 400,
  dodgeScore: 65,
  pickupScore: 90,
  finishScore: 300,
};

export const PALETTE = {
  sky: ['#161e47', '#48264f', '#a74444', '#191226'],
  road: '#17192c',
  ink: '#0c1022',
  text: '#fcf1f4',
  muted: '#b6abc3',
  driver: '#e2ff72',
  hazard: '#ff775e',
  pickup: '#fff3a6',
};

// I and O block the inner and outer lanes. A dot is a gap.
// S and T slide across the lane divider with opposite timing.
export const STAGES = [
  { name: 'Sunset Loop', speed: 0.116, accent: '#ffad83', laps: ['I.O.II.O'] },
  { name: 'Afterglow', speed: 0.124, accent: '#ff94aa', laps: ['IO.I.OI'] },
  { name: 'Copper Run', speed: 0.129, accent: '#ffc878', laps: ['IIO.OI.', 'OIOI.O'] },
  { name: 'Violet Shift', speed: 0.135, accent: '#bd9dff', laps: ['IOO.II.O', 'OOI.IOI'] },
  { name: 'Heat Mirage', speed: 0.141, accent: '#ff9a70', laps: ['IS.OI.O', 'OTI.OIS'] },
  { name: 'Night Current', speed: 0.148, accent: '#82e8ff', laps: ['SIOI.TOI', 'OTIIOS.O'] },
  { name: 'Pulse Circuit', speed: 0.154, accent: '#f29cf7', laps: ['TIOOS.IO', 'IOSIOT.O', 'OIT.SIOI'] },
  { name: 'Redline', speed: 0.161, accent: '#ff857b', laps: ['IOITIOSO', 'OISOTIOI', 'TIOSIOOI'] },
  { name: 'Solar Crown', speed: 0.168, accent: '#ffe296', laps: ['SIOOITIO', 'OTIOSOII', 'IOSTIOIS'] },
  { name: 'Last Light', speed: 0.176, accent: '#e2ff72', laps: ['ITIOSOII', 'OISOITIO', 'TIOISOTI'] },
];

export function trackPoint(progress, lane = 0) {
  // The starting grid is on the lower half of the right-hand bend.
  const angle = progress * TAU + 0.48;
  const radiusX = TRACK.rx + lane * TRACK.laneOffset;
  const radiusY = TRACK.ry + lane * TRACK.laneOffset;
  return {
    x: TRACK.x + Math.cos(angle) * radiusX,
    y: TRACK.y + Math.sin(angle) * radiusY,
    angle: Math.atan2(Math.cos(angle) * radiusY, -Math.sin(angle) * radiusX),
  };
}

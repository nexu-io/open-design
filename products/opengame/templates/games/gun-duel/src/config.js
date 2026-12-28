export const VIEW = { width: 1280, height: 720, floor: 562 };
export const RULES = {
  shields: 3,
  intro: 0.58,
  recovery: 0.96,
  perfect: 0.24,
  swipeDistance: 26,
  maxDelta: 0.05,
};

export const COLORS = {
  player: '#65edff',
  rival: '#ff9858',
  hot: '#fff1c9',
  dark: '#101822',
};

export const STAGES = [
  { name: 'First Light', rival: 'Scout', rounds: 3, window: 1.18, waits: [1.15, 1.52, 1.31], feints: [], tint: '#ffb276' },
  { name: 'Copper Mile', rival: 'Sparks', rounds: 3, window: 1.0, waits: [1.32, 1.52, 1.0], feints: [], tint: '#ffa269' },
  { name: 'Switchyard', rival: 'Switch', rounds: 3, window: 0.90, waits: [1.64, 0.98, 1.70, 1.27], feints: [0], tint: '#ffd163' },
  { name: 'Glass District', rival: 'Mirage', rounds: 4, window: 0.85, waits: [1.18, 1.74, 1.35, 1.59], feints: [1], tint: '#c3aaff' },
  { name: 'Relay Tower', rival: 'Relay', rounds: 4, window: 0.77, waits: [1.75, 1.09, 1.6, 1.40, 1.82], feints: [0, 4], tint: '#74f2e0' },
  { name: 'Static Row', rival: 'Glitch', rounds: 4, window: 0.69, waits: [1.40, 1.82, 1.02, 1.67, 1.33], feints: [1, 3], tint: '#8dceff' },
  { name: 'Afterburn', rival: 'Ember', rounds: 5, window: 0.62, waits: [0.95, 1.68, 1.28, 1.75, 1.52], feints: [1, 3, 4], tint: '#ff825e' },
  { name: 'Dead Air', rival: 'Echo', rounds: 5, window: 0.56, waits: [1.84, 1.0, 1.69, 1.46, 1.26, 1.76], feints: [0, 2, 5], tint: '#c496ff' },
  { name: 'Cold Circuit', rival: 'Zero', rounds: 5, window: 0.50, waits: [1.64, 1.76, 1.03, 1.54, 1.70, 1.21], feints: [0, 1, 3, 4], tint: '#76e9ff' },
  { name: 'The Last Signal', rival: 'Apex', rounds: 6, window: 0.45, waits: [1.78, 1.05, 1.65, 1.79, 1.07, 1.56, 1.73], feints: [0, 2, 3, 5, 6], tint: '#ffbc6e' },
];

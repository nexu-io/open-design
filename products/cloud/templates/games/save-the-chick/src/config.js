export const VIEW = { width: 396, height: 704 };
export const LANES = [77, 198, 319];
export const ROWS = [224, 318, 412, 506];
export const RELEASE_Y = 151;
export const COOP_Y = 597;
export const RULES = {
  gravity: 870,
  maxFallSpeed: 440,
  railTime: 0.36,
  landingSpeed: 110,
  rescuePoints: 100,
  comboPoints: 35,
  comboSeconds: 3.4,
  step: 1 / 120,
  maxFrame: 0.05,
};
export const COLORS = {
  ink: '#233b35',
  cream: '#fff3d3',
  leaf: '#76b765',
  moss: '#35694d',
  sun: '#ffcc5d',
  honey: '#eb9140',
  teal: '#3caa96',
  deepTeal: '#236c63',
  berry: '#cc665b',
  clay: '#a7503d',
  wood: '#a7734b',
};

const fork = (id, row, lane, ...slots) => ({ id, type: 'fork', row, lane, slots });
const rail = (row, lane, out) => ({ type: 'rail', row, lane, slots: [out] });
const slider = (id, type, row, ...slots) => ({ id, type, row, lane: slots[0], slots });
const fox = (row, lane) => ({ type: 'fox', row, lane });
const spikes = (row, lane) => ({ type: 'spikes', row, lane });

// Lanes count from the left, starting at zero. Each scripted rescue lists the
// absolute lane settings to apply before releasing the indicated chick.
export const STAGES = [
  {
    name: 'First Flight', chicks: [0], coop: 1,
    hint: 'Tap the green ramp to aim at the coop. Then pull the rope.',
    fixtures: [fork('ramp', 0, 0, 0, 1), spikes(2, 0)],
    plan: [{ chick: 0, set: { ramp: 1 } }],
  },
  {
    name: 'Fox on the Lookout', chicks: [2], coop: 1,
    hint: 'Drag the wooden gate over the fox before releasing the chick.',
    fixtures: [fox(1, 2), slider('gate', 'gate', 1, 1, 2), rail(2, 2, 1)],
    plan: [{ chick: 0, set: { gate: 2 } }],
  },
  {
    name: 'Bramble Bridge', chicks: [0, 2], coop: 1,
    hint: 'Slide the plank over the brambles. Send both chicks down the middle.',
    fixtures: [rail(0, 0, 1), rail(0, 2, 1), spikes(2, 1), slider('bridge', 'bridge', 2, 0, 1)],
    plan: [{ chick: 0, set: { bridge: 1 } }, { chick: 1 }],
  },
  {
    name: 'The Long Way Round', chicks: [1], coop: 1,
    hint: 'Take the high path around the fox, then turn back toward home.',
    fixtures: [fork('upper', 0, 1, 0, 2), fox(1, 0), fork('lower', 2, 2, 2, 1), spikes(3, 2)],
    plan: [{ chick: 0, set: { upper: 2, lower: 1 } }],
  },
  {
    name: 'Meet in the Middle', chicks: [0, 2], coop: 2,
    hint: 'Set both ramps toward the plank. Follow the last rail to the coop.',
    fixtures: [fork('west', 1, 0, 0, 1), fork('east', 1, 2, 2, 1), fox(2, 0), fox(2, 2),
      spikes(2, 1), slider('bridge', 'bridge', 2, 2, 1), rail(3, 1, 2)],
    plan: [{ chick: 0, set: { west: 1, east: 1, bridge: 1 } }, { chick: 1 }],
  },
  {
    name: 'Double Trouble', chicks: [0, 2], coop: 1,
    hint: 'One gate, two foxes. Get one chick home before moving the gate.',
    fixtures: [fox(1, 0), fox(1, 2), slider('gate', 'gate', 1, 1, 0, 2), rail(2, 0, 1), rail(2, 2, 1)],
    plan: [{ chick: 0, set: { gate: 0 } }, { chick: 1, set: { gate: 2 } }],
  },
  {
    name: 'Crowded Crossing', chicks: [0, 1, 2], coop: 2,
    hint: 'Bring the flock together, then send them around the brambles.',
    fixtures: [fork('gather', 0, 0, 0, 1), rail(0, 2, 1), fork('turn', 1, 1, 0, 2),
      spikes(2, 0), fox(2, 2), slider('gate', 'gate', 2, 1, 2), fork('last', 3, 2, 1, 2)],
    plan: [{ chick: 0, set: { gather: 1, turn: 2, gate: 2, last: 2 } }, { chick: 1 }, { chick: 2 }],
  },
  {
    name: 'Crosswind', chicks: [0, 2], coop: 0,
    hint: 'One chick can take the bridge. The other needs the gate and a way back.',
    fixtures: [rail(0, 2, 1), rail(1, 1, 2), spikes(2, 0), fox(3, 2),
      slider('bridge', 'bridge', 2, 2, 0), slider('gate', 'gate', 3, 1, 2), rail(3, 2, 0)],
    plan: [{ chick: 0, set: { bridge: 0 } }, { chick: 1, set: { gate: 2 } }],
  },
  {
    name: 'The Escape Route', chicks: [0, 2], coop: 1,
    hint: 'Avoid the two outer lanes up high. Look for a safe switchback below.',
    fixtures: [fork('west', 0, 0, 0, 1), fork('east', 0, 2, 2, 1), spikes(1, 0), spikes(1, 2),
      fork('bend', 1, 1, 0, 2), spikes(2, 0), fox(2, 2), slider('gate', 'gate', 2, 1, 2),
      fork('home', 3, 2, 2, 1)],
    plan: [{ chick: 0, set: { west: 1, east: 1, bend: 2, gate: 2, home: 1 } }, { chick: 1 }],
  },
  {
    name: 'Home Before Dusk', chicks: [0, 1, 2], coop: 1,
    hint: 'Pair the middle chick with an outer chick. Move both shields for the last one.',
    fixtures: [fork('middle', 0, 1, 2, 0), fox(1, 0), fox(1, 2), slider('gate', 'gate', 1, 1, 0, 2),
      spikes(2, 0), spikes(2, 2), slider('bridge', 'bridge', 2, 1, 0, 2),
      rail(3, 0, 1), rail(3, 2, 1)],
    plan: [{ chick: 0, set: { gate: 0, bridge: 0 } }, { chick: 1, set: { gate: 2, bridge: 2 } },
      { chick: 2 }],
    par: 4,
  },
];

export const FIELD = { width: 400, height: 711 };
export const CANNON = { x: 200, y: 587, angleLimit: 0.65, defaultPower: 0.67 };
export const STEP = 1 / 120;
export const COLORS = {
  ink: '#102d36', aqua: '#7dffe5', lime: '#dbff75', gold: '#ffd776',
  coral: '#ff765e', cream: '#fff5da', shadow: '#123338'
};

const fort = (x, y, hp = 3) => ({ kind: 'fort', x, y, hp });
const crate = (x, y) => ({ kind: 'crate', x, y, hp: 1 });
const barrel = (x, y) => ({ kind: 'barrel', x, y, hp: 1 });
const gate = (x, y, factor) => ({ x, y, factor });

// Positions are in portrait canvas units. Every cluster is independently editable.
export const LEVELS = [
  { name: 'Palm Point', waves: 5, targets: [fort(200, 285), crate(200, 346), barrel(245, 323)], gates: [gate(200, 430, 2)] },
  { name: 'Twin Breakers', waves: 6, targets: [fort(128, 258), fort(272, 258), barrel(102, 299), crate(269, 320)], gates: [gate(164, 421, 2), gate(238, 421, 2)] },
  { name: 'Powder Pier', waves: 5, targets: [fort(151, 256, 4), fort(247, 253, 4), crate(145, 308), barrel(202, 286), crate(255, 307)], gates: [gate(200, 431, 3)] },
  { name: 'Crosscurrent', waves: 7, targets: [fort(91, 248, 4), fort(308, 248, 4), fort(203, 304), barrel(229, 319), crate(111, 315)], gates: [gate(147, 397, 2), gate(252, 458, 3)] },
  { name: 'Long Reef', waves: 7, targets: [fort(106, 208, 5), fort(200, 197, 5), fort(294, 208, 5), crate(181, 265), barrel(258, 260)], gates: [gate(164, 434, 2), gate(236, 434, 2)] },
  { name: 'Crate Lagoon', waves: 7, targets: [fort(113, 260, 5), fort(286, 258, 5), fort(201, 211, 5), crate(96, 318), crate(308, 323), barrel(150, 302), barrel(250, 300)], gates: [gate(155, 418, 3), gate(245, 418, 3)] },
  { name: 'Triple Tide', waves: 8, targets: [fort(86, 227, 6), fort(312, 227, 6), fort(200, 226, 7), crate(134, 302), crate(270, 304), barrel(202, 283)], gates: [gate(143, 407, 2), gate(256, 407, 2), gate(200, 483, 3)] },
  { name: 'Fort Sunburst', waves: 9, targets: [fort(87, 229, 6), fort(312, 228, 6), fort(200, 199, 8), fort(203, 305, 7), barrel(146, 278), barrel(256, 277), crate(82, 315), crate(316, 315)], gates: [gate(148, 425, 3), gate(251, 425, 3), gate(200, 486, 2)] }
];

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

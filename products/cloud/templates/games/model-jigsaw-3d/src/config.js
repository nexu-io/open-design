export const RULES = {
  points: 100, comboBonus: 25, completionBonus: 250,
  comboSeconds: 10, dragThreshold: 7, orbitSpeed: 0.012, maxStep: 0.05,
};

export const COLORS = {
  ivory: '#fff1d2', custard: '#f6bc55', coral: '#f67457', terracotta: '#bf5341',
  mint: '#8ad4b3', moss: '#6b9b4b', forest: '#376655', teal: '#469c99',
  aqua: '#80d8de', navy: '#365575', berry: '#cf657b', rose: '#ffabb4',
  lavender: '#b3a1e2', cocoa: '#7b4e3b', gold: '#ffe2a0', stone: '#8091a4',
};

const part = (kind, label, x, y, z, scale = 1, angle = 0) => ({
  kind, label, x, y, z, scale, angle,
});

export const LEVELS = [
  {
    name: 'Sunbeam Bakery', subtitle: 'A warm loaf and a little sunshine.', ground: 'mint', rim: 'forest', base: 'bakery',
    parts: [
      part('roof', 'Tiled roof', -.42, 1.61, -.35, 1.14),
      part('awning', 'Striped canopy', -.42, 1.14, .58),
      part('oven', 'Bread stand', 1.38, 0, -.42, .87, -.13),
      part('tree', 'Citrus tree', -1.47, 0, 1.06, .91),
    ],
  },
  {
    name: 'Pebble Pond', subtitle: 'A quiet morning by the water.', ground: 'aqua', rim: 'teal', base: 'pond',
    parts: [
      part('bridge', 'Footbridge', .08, 0, .04, 1.02),
      part('lotus', 'Pink water lily', 1.27, 0, 1.18, 1.07),
      part('duck', 'Duckling', -.12, 0, 1.38, .83, .5),
      part('reeds', 'Cattails', -1.43, 0, -.91, 1.16),
      part('stone', 'Pebble stack', 1.42, 0, -1.03, 1.03),
    ],
  },
  {
    name: 'Candy Camper', subtitle: 'A sweet stop along the coast.', ground: 'gold', rim: 'terracotta', base: 'camp',
    parts: [
      part('camper', 'Mint camper', -.25, 0, -.63, 1.05),
      part('awning', 'Camper shade', -.22, .73, -.02, .84),
      part('sign', 'Roadside sign', 1.56, 0, -.91),
      part('stool', 'Picnic stool', 1.28, 0, .93, .8),
      part('plant', 'Potted cactus', -1.41, 0, 1.11),
    ],
  },
  {
    name: 'Moon Moth House', subtitle: 'A tiny observatory after dark.', ground: 'lavender', rim: 'navy', base: 'moon',
    parts: [
      part('tower', 'Observatory tower', -.28, 0, -.43, 1.14),
      part('dome', 'Star dome', -.28, 1.39, -.43, 1.04),
      part('telescope', 'Telescope', 1.24, 0, .57, 1.08, .25),
      part('crystal', 'Amethyst cluster', -1.48, 0, .94, .95),
      part('mushroom', 'Moon caps', 1.37, 0, -1.14, .75),
      part('lamp', 'Path lantern', -.35, 0, 1.38, .78),
    ],
  },
  {
    name: 'Marigold Market', subtitle: 'Everything fresh from the garden.', ground: 'gold', rim: 'cocoa', base: 'market',
    parts: [
      part('stall', 'Market counter', -.69, 0, -.53, 1.16),
      part('awning', 'Market canopy', -.69, 1.26, -.02, 1.1),
      part('oven', 'Bread crate', .83, 0, .27, .9),
      part('flowers', 'Marigold bucket', -1.38, 0, .94),
      part('sign', 'Market sign', 1.53, 0, -1.14, .92),
      part('cart', 'Garden cart', 1.08, 0, 1.25, .94, -.4),
      part('plant', 'Potted cactus', -.42, 0, 1.38, .63),
    ],
  },
  {
    name: 'Cloudpost Station', subtitle: 'Last collection before the clouds roll in.', ground: 'mint', rim: 'teal', base: 'post',
    parts: [
      part('house', 'Post office', -.44, 0, -.48, 1.01),
      part('roof', 'Post office roof', -.44, 1.15, -.48, 1.15),
      part('mail', 'Parcel box', 1.14, 0, -.83, 1.15),
      part('cart', 'Delivery wagon', 1.15, 0, .92, .95, -.34),
      part('tree', 'Citrus tree', -1.55, 0, -.9, .7),
      part('lamp', 'Path lantern', -1.36, 0, 1.02, .82),
      part('flowers', 'Wildflower pot', -.23, 0, 1.29, .82),
    ],
  },
  {
    name: 'Coral Signal', subtitle: 'A little harbor with a big light.', ground: 'aqua', rim: 'navy', base: 'harbor',
    parts: [
      part('tower', 'Lighthouse shaft', -.91, 0, -.46, 1.07),
      part('beacon', 'Beacon room', -.91, 1.31, -.46, 1.04),
      part('boat', 'Coral sailboat', 1.14, 0, -.48, 1.04, .24),
      part('reeds', 'Sea grass', -1.52, 0, 1.18, .8),
      part('duck', 'Harbor duck', .92, 0, 1.37, .66),
      part('stone', 'Breakwater', -1.52, 0, -1.3, .78),
      part('crate', 'Mooring crate', -.23, 0, .99, .92),
      part('lamp', 'Jetty light', .45, 0, -.99, .74),
    ],
  },
  {
    name: 'Apricot Express', subtitle: 'A miniature railway in the hills.', ground: 'mint', rim: 'forest', base: 'rail',
    parts: [
      part('train', 'Apricot engine', -.12, 0, .24, 1.06, .27),
      part('cart', 'Cargo wagon', 1.42, 0, -.03, .87, .27),
      part('house', 'Station house', -.62, 0, -1.04, .76),
      part('roof', 'Station roof', -.62, .87, -1.04, .88),
      part('sign', 'Station sign', 1.19, 0, -1.18, .94),
      part('tree', 'Citrus tree', -1.58, 0, .9, .73),
      part('crate', 'Cargo crate', .64, 0, 1.23, .93),
      part('flowers', 'Platform planter', -.6, 0, 1.28, .75),
      part('lamp', 'Platform light', -1.52, 0, -.67, .77),
    ],
  },
  {
    name: 'Lantern Festival', subtitle: 'Stay until the last lantern is lit.', ground: 'lavender', rim: 'berry', base: 'festival',
    parts: [
      part('stall', 'Festival counter', -.27, 0, -.55, 1.2),
      part('roof', 'Pavilion roof', -.27, 1.28, -.55, 1.33),
      part('tree', 'Citrus tree', -1.49, 0, -.93, .75),
      part('lamp', 'Tall lantern', 1.49, 0, -.91, 1.06),
      part('lotus', 'Paper lotus', -.45, 0, 1.29, .93),
      part('mushroom', 'Rose parasols', 1.45, 0, .47, .84),
      part('cart', 'Treat wagon', .78, 0, 1.26, .88, -.28),
      part('crystal', 'Festival crystals', -1.48, 0, .81, .69),
      part('sign', 'Welcome sign', .48, 0, -.97, .78),
      part('stool', 'Festival stool', -.48, 0, .45, .66),
    ],
  },
];

export function trayOrder(level, count) {
  return Array.from({ length: count }, (_, index) => index)
    .sort((a, b) => Math.sin((a + 1) * 17 + level * 31) - Math.sin((b + 1) * 17 + level * 31));
}

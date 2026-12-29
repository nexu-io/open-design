export const FIELD_WIDTH = 390;
export const TAU = Math.PI * 2;
export const PHYSICS = {
  gravity: 930,
  hopSpeed: 458,
  hopCooldown: 0.115,
  ballRadius: 8,
  railWidth: 15,
  fallDistance: 116,
  step: 1 / 120,
};

export const PALETTE = [
  { name: 'Lime', face: '#d9ff74', light: '#f8ffcf', shade: '#688823' },
  { name: 'Orchid', face: '#fb77cf', light: '#ffe1f6', shade: '#a13582' },
  { name: 'Ice', face: '#78eaff', light: '#dbfaff', shade: '#247eac' },
  { name: 'Violet', face: '#a897ff', light: '#e6deff', shade: '#5648ba' },
];

export const GOLD = '#ffd994';

// A wheel is [radius, distance from launch pad, rotation speed, angle offset,
// matching color index, sequence for one half-turn]. The other half mirrors it.
export const LEVELS = [
  { name: 'First Light', wheels: [[59, 139, .53, 0, 0, '012'], [61, 144, -.58, .25, 2, '201']] },
  { name: 'Counterturn', wheels: [[61, 143, -.69, 0, 1, '120'], [66, 151, .66, -.33, 0, '021'], [59, 142, -.73, .29, 2, '210']] },
  { name: 'Afterglow', wheels: [[67, 151, .77, -.12, 2, '203'], [61, 146, .83, .37, 3, '312'], [65, 150, -.87, .48, 1, '102']] },
  { name: 'Prism Shift', wheels: [[60, 143, .78, -.06, 0, '0213'], [63, 151, -.85, .32, 3, '3012'], [68, 155, .81, .55, 2, '2301']] },
  { name: 'Cross Current', wheels: [[63, 145, -.91, .11, 1, '1302'], [69, 151, .88, -.46, 3, '3210'], [57, 139, -1, .54, 0, '0321'], [66, 151, .93, .31, 2, '2130']] },
  { name: 'Long Arc', wheels: [[74, 158, .89, -.05, 2, '2031'], [68, 157, -.99, .46, 1, '1230'], [76, 160, .94, .82, 3, '3102'], [60, 145, -1.03, -.31, 0, '0132']] },
  { name: 'Neon Drift', wheels: [[66, 151, -1.05, .19, 3, '3120'], [71, 156, 1.01, -.42, 0, '0231'], [56, 145, -1.11, .65, 1, '1320'], [69, 156, 1.05, .44, 2, '2013']] },
  { name: 'Fast Lane', wheels: [[60, 144, 1.09, -.19, 1, '1203'], [65, 155, -1.06, .39, 2, '2130'], [58, 143, 1.08, .68, 0, '0312'], [72, 160, -1.05, -.29, 3, '3021']] },
  { name: 'Night Shift', wheels: [[71, 157, -1.09, .16, 2, '2310'], [63, 152, 1.12, -.48, 3, '3201'], [59, 145, -1.10, .77, 1, '1032'], [76, 161, 1.05, .29, 0, '0123'], [61, 150, -1.08, -.11, 2, '2103']] },
  { name: 'Spectrum Run', wheels: [[64, 153, 1.11, -.14, 0, '0231'], [74, 158, -1.08, .37, 3, '3102'], [55, 145, 1.12, .83, 2, '2013'], [67, 155, -1.10, -.48, 1, '1320'], [73, 160, 1.11, .62, 3, '3012']] },
];

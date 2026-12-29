export const VIEW = { width: 1280, height: 720, riderX: 291, lanes: [385, 497, 609] };

export const RULES = {
  maxHealth: 3,
  gravity: 1100,
  jumpSpeed: 398,
  laneEase: 16,
  slideTime: 0.69,
  boostTime: 1.75,
  boostFactor: 1.3,
  invulnerability: 0.95,
  gapClearance: 27,
  gapRespawn: 0.46,
  comboTime: 3.8,
  fixedStep: 1 / 120,
  maxDelta: 0.05,
};

const palettes = {
  dawn: { sky: '#508170', haze: '#f9d999', shadow: '#183728', earth: '#705945', turf: '#a4c260', accent: '#ffe09e' },
  creek: { sky: '#527b80', haze: '#b9e8dd', shadow: '#173c35', earth: '#526361', turf: '#92c17f', accent: '#baf8df' },
  ridge: { sky: '#a16a59', haze: '#ffcea0', shadow: '#412b2c', earth: '#7c4d3e', turf: '#d1a166', accent: '#ffd18e' },
  night: { sky: '#3a5676', haze: '#b3cad5', shadow: '#202b44', earth: '#464760', turf: '#87a7ad', accent: '#d0efff' },
};

// Format: distance in meters, lane (top/middle/bottom), obstacle.
const stages = [
  ['Pinebreak', 218, 24, 'dawn', '18 m boost; 30 m crate; 45 m crate; 58 m barrier; 58 t boost; 72 t crate; 86 * gap; 108 t boost; 121 t beam; 121 m crate; 140 b crate; 156 m barrier; 156 b boost; 174 b beam; 191 * gap; 206 m crate'],
  ['Split Creek', 248, 26, 'creek', '16 m crate; 29 m beam; 42 m boost; 57 t barrier; 57 m barrier; 57 b crate; 72 b crate; 84 * gap; 106 t boost; 117 t beam; 132 b barrier; 132 m crate; 151 m boost; 165 m beam; 165 t barrier; 182 * gap; 204 b crate; 215 t boost; 229 t crate'],
  ['Sunrail', 275, 28, 'ridge', '16 m boost; 32 m barrier; 32 t crate; 49 b beam; 60 t crate; 76 * gap; 99 t boost; 112 t beam; 112 b barrier; 128 m crate; 145 m barrier; 145 b boost; 158 b beam; 176 * gap; 196 m crate; 210 m beam; 210 t barrier; 227 b boost; 244 b barrier; 244 t crate; 258 * gap'],
  ['Fern Furnace', 294, 30, 'dawn', '17 m beam; 29 t boost; 43 t crate; 60 * gap; 83 m crate; 97 t barrier; 97 m beam; 97 b boost; 115 b crate; 129 b barrier; 129 t crate; 145 t beam; 162 * gap; 186 m boost; 200 m barrier; 200 b crate; 219 b beam; 233 * gap; 256 t boost; 269 t crate; 281 m beam'],
  ['Glasswater', 320, 32, 'creek', '16 m crate; 30 m barrier; 30 b boost; 47 b beam; 62 * gap; 85 t crate; 99 t boost; 112 t barrier; 112 m beam; 129 m crate; 147 * gap; 169 b boost; 181 b beam; 194 t crate; 209 t barrier; 209 b barrier; 209 m boost; 228 * gap; 250 m beam; 266 b crate; 281 t boost; 299 * gap'],
  ['Copper Switch', 338, 34, 'ridge', '20 m boost; 35 t barrier; 35 m beam; 35 b crate; 51 b crate; 70 * gap; 91 t boost; 104 t barrier; 104 m crate; 104 b beam; 122 m boost; 142 * gap; 164 t beam; 178 b crate; 192 b boost; 205 b barrier; 205 t beam; 223 * gap; 245 m crate; 260 m beam; 260 b barrier; 277 t boost; 290 t crate; 309 * gap; 329 b crate'],
  ['Moonline', 354, 36, 'night', '20 m beam; 35 t boost; 49 t crate; 64 * gap; 87 b boost; 102 b beam; 117 b barrier; 117 t crate; 134 t beam; 148 * gap; 172 m crate; 186 t barrier; 186 m barrier; 186 b boost; 205 * gap; 228 b beam; 242 t crate; 257 t boost; 273 t beam; 273 m barrier; 296 * gap; 320 m crate; 335 m beam; 335 t boost'],
  ['Overgrowth', 376, 38, 'dawn', '18 m boost; 34 m barrier; 34 b crate; 48 b beam; 66 * gap; 91 t crate; 105 t beam; 105 m boost; 122 m barrier; 122 b boost; 140 * gap; 164 b beam; 178 b crate; 194 t boost; 210 t barrier; 210 m beam; 226 * gap; 248 m boost; 264 m beam; 264 b barrier; 282 t crate; 298 * gap; 322 b crate; 335 b boost; 350 b beam; 363 t crate'],
  ['Ember Drop', 408, 40, 'ridge', '20 m crate; 34 m beam; 51 t boost; 68 * gap; 94 t barrier; 94 m crate; 94 b beam; 111 m boost; 126 m beam; 145 * gap; 169 b crate; 185 b boost; 202 b barrier; 202 t beam; 220 * gap; 246 t crate; 262 t beam; 262 m boost; 279 m barrier; 279 b crate; 298 * gap; 323 b beam; 342 t boost; 358 t crate; 373 * gap; 399 m crate'],
  ['Crown Run', 448, 42, 'night', '20 m boost; 35 m beam; 35 t barrier; 52 b crate; 68 * gap; 94 b boost; 109 b barrier; 109 m beam; 109 t crate; 128 t beam; 145 * gap; 170 m crate; 186 m boost; 200 m barrier; 200 b beam; 216 t crate; 231 * gap; 255 t boost; 271 t beam; 271 m crate; 289 b boost; 307 * gap; 333 b barrier; 333 t boost; 352 t crate; 367 t beam; 367 m barrier; 384 * gap; 410 m boost; 426 m beam; 426 b crate; 438 t crate'],
];

const laneIndex = { t: 0, m: 1, b: 2, '*': -1 };

export const LEVELS = stages.map(([name, length, speed, theme, layout], index) => ({
  name, length, speed, palette: palettes[theme],
  obstacles: layout.split('; ').map((placement) => {
    const [distance, lane, type] = placement.split(' ');
    const width = type === 'gap' ? 7 + Math.floor(index * 0.5) : 0;
    return { z: Number(distance), lane: laneIndex[lane], type, width };
  }),
}));

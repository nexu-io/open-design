import { JUDGING_SECONDS, POSES, WARDROBE } from './config.js';

const TAU = Math.PI * 2;
const paths = new Map();
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const metallic = { base: '#edb77c', shadow: '#9b5375', light: '#fff0c9' };

function path(ctx, data, fill, stroke, width = 1) {
  if (!paths.has(data)) paths.set(data, new Path2D(data));
  const shape = paths.get(data);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill(shape);
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    ctx.stroke(shape);
  }
}

function gradient(ctx, x, y, x2, y2, stops) {
  const result = ctx.createLinearGradient(x, y, x2, y2);
  stops.forEach(([stop, color]) => result.addColorStop(stop, color));
  return result;
}

function sheen(ctx, x, y, x2, y2, colors) {
  return gradient(ctx, x, y, x2, y2, [[0, colors.light], [.43, colors.base], [1, colors.shadow]]);
}

function oval(ctx, x, y, rx, ry, fill, rotation = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, rotation, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
}

function star(ctx, x, y, radius, color, wide = .65) {
  ctx.beginPath();
  ctx.moveTo(x, y - radius);
  ctx.quadraticCurveTo(x + radius * .12, y - radius * .12, x + radius * wide, y);
  ctx.quadraticCurveTo(x + radius * .12, y + radius * .12, x, y + radius);
  ctx.quadraticCurveTo(x - radius * .12, y + radius * .12, x - radius * wide, y);
  ctx.quadraticCurveTo(x - radius * .12, y - radius * .12, x, y - radius);
  ctx.fillStyle = color;
  ctx.fill();
}

const hairBack = [
  'M68 69 Q67 41 109 34 Q154 37 157 80 L165 133 Q156 163 127 153 L96 156 Q60 153 58 128 Z',
  'M110 31 C56 31 61 78 54 118 Q44 168 30 200 Q55 225 94 199 Q126 228 176 203 Q153 176 163 132 C154 82 160 33 110 31 Z',
  'M70 57 C15 24 12 114 22 158 Q20 173 8 184 Q59 181 65 119 L155 101 Q150 179 206 186 Q187 159 194 124 C207 53 164 37 149 58 Z',
  'M74 60 C33 53 54 8 85 16 Q110 -6 133 17 C163 8 185 51 148 65 Q161 116 155 138 Q117 156 68 139 Q54 124 74 60 Z',
  'M106 32 C55 34 58 82 49 121 S66 178 29 189 Q25 227 86 212 Q116 236 160 210 Q205 209 186 180 C155 163 179 117 160 78 Q151 25 106 32 Z',
  'M109 27 C56 28 44 72 53 108 Q45 158 77 163 L144 159 Q176 143 167 110 C176 61 148 32 109 27 Z',
  'M122 42 C177 0 211 45 189 106 Q176 150 205 153 C159 170 146 128 148 112 L66 133 Q51 84 66 54 Q81 33 122 42 Z',
  'M105 31 C63 26 51 59 56 98 Q51 126 72 139 L146 136 Q174 124 164 92 C168 51 146 28 105 31 Z',
];

const bangs = [
  'M61 98 Q45 38 104 34 Q161 28 161 95 Q150 131 151 133 Q134 111 133 68 Q93 107 61 98 Z',
  'M63 117 C46 59 72 31 109 34 C153 34 173 62 156 116 Q145 84 119 64 Q103 92 74 105 L73 126 Z',
  'M62 108 C47 66 66 36 111 36 Q165 30 158 107 Q136 100 127 71 Q119 98 94 96 Q98 90 99 77 Q83 103 62 108 Z',
  'M60 105 Q52 55 85 39 Q120 16 149 53 Q167 66 156 106 Q138 76 113 63 Q91 92 60 105 Z',
  'M60 119 Q43 63 78 41 Q106 25 126 41 Q162 38 161 95 Q153 112 146 117 Q149 89 119 67 Q91 109 66 108 Z',
  'M59 100 Q54 47 93 36 Q141 20 159 73 Q165 91 151 109 Q144 90 129 73 Q107 95 84 91 L69 112 Z',
  'M61 111 Q43 59 89 38 Q110 29 135 42 Q166 54 156 111 Q136 92 118 62 Q91 92 61 111 Z',
  'M59 97 Q44 45 83 35 L78 27 Q119 25 139 40 Q172 56 157 96 Q132 99 123 74 Q104 96 74 88 L76 101 Z',
];

const skirts = [
  'M90 184 C73 213 43 237 28 290 Q39 309 70 304 Q89 321 113 313 Q133 322 156 306 Q187 306 194 288 C182 243 147 215 130 184 Z',
  'M90 183 Q68 218 76 250 Q74 280 62 301 Q110 318 158 301 Q146 272 145 242 Q151 215 130 183 Z',
  'M90 183 Q79 205 83 239 Q89 270 49 308 Q75 303 111 321 Q139 305 175 308 Q135 269 137 239 Q144 207 130 183 Z',
  'M91 183 Q68 218 39 243 Q34 264 51 269 L78 271 Q108 286 135 272 Q167 274 185 254 Q175 233 131 183 Z',
  'M91 183 C69 215 61 249 42 296 Q60 322 111 310 Q158 324 178 296 C156 239 154 215 129 183 Z',
  'M90 183 Q71 218 67 258 Q61 293 30 307 Q75 315 111 294 Q159 313 193 303 Q156 274 153 240 Q151 209 130 183 Z',
  'M90 183 Q65 216 51 254 Q29 291 52 302 Q73 303 86 315 Q105 311 111 318 Q131 313 142 313 Q157 302 176 301 Q191 290 169 252 Q150 205 130 183 Z',
  'M90 183 Q80 210 60 236 Q48 256 53 276 Q81 294 111 285 Q150 292 173 275 Q174 248 154 222 L130 183 Z',
];

const embroidery = [
  'M35 292 Q76 278 111 304 Q143 279 186 292',
  'M59 284 Q111 306 161 284 M59 289 Q111 311 161 289',
  'M60 298 Q87 282 111 310 Q134 284 169 298 M83 254 Q112 271 140 252',
  'M43 250 Q81 274 113 261 Q146 272 178 250',
  'M47 291 Q74 304 111 294 Q147 304 173 291 M58 269 Q82 284 111 273 Q137 284 162 269',
  'M41 293 Q76 304 111 278 Q143 304 180 288',
  'M45 286 Q60 267 75 294 Q91 283 111 307 Q131 283 148 291 Q162 269 179 285',
  'M56 266 Q107 288 167 265 M54 271 Q111 293 171 270',
];

function ribbon(ctx, colors) {
  path(ctx, 'M0 0 C-16 -4 -30 -24 -31 -10 Q-38 7 -29 11 Q-17 15 0 3 Q21 17 29 11 Q37 6 32 -12 C27 -24 13 -3 0 0 Z',
    sheen(ctx, -26, -12, 22, 12, colors), colors.shadow, 1.4);
  path(ctx, 'M-4 1 Q-18 17 -17 26 L-11 21 L-6 25 Q-4 13 2 4 Q7 19 17 24 L16 16 L23 18 Q15 5 5 0 Z', colors.base, colors.shadow);
  oval(ctx, 1, 0, 5, 6, colors.light);
}

function accessory(ctx, item) {
  const metal = sheen(ctx, -15, -16, 18, 8, metallic);
  switch (item.shape) {
    case 0:
    case 3:
      if (item.shape === 3) ctx.scale(.82, .9);
      ribbon(ctx, item);
      break;
    case 1:
    case 4:
      path(ctx, 'M-25 -5 L-17 9 Q0 17 17 9 L26 -6 L12 -2 L7 -13 L0 -23 L-8 -11 L-13 -2 Z', metal, '#813d66', 1.4);
      path(ctx, 'M0 -15 L6 -6 L0 1 L-6 -6 Z', sheen(ctx, -4, -12, 6, 2, item), '#b77085');
      for (const x of [-16, -9, 0, 9, 16]) oval(ctx, x, 8 + (17 - Math.abs(x)) * .2, 2.2, 2, item.light);
      break;
    case 2:
      path(ctx, 'M0 14 C-14 13 -29 1 -23 -10 Q-19 -16 -13 -10 Q-12 -23 0 -13 Q12 -23 13 -10 Q25 -19 25 -6 C25 5 10 13 0 14 Z',
        sheen(ctx, -12, -14, 12, 14, item), item.shadow, 1.5);
      for (const x of [-1, 1]) {
        ctx.save();
        ctx.scale(x, 1);
        path(ctx, 'M0 12 Q12 2 14 -9 M0 11 Q4 0 3 -12', null, '#fff4e7bb', 1.5);
        ctx.restore();
      }
      oval(ctx, 0, 7, 4.6, 4.6, '#fff8e6');
      break;
    case 5:
      path(ctx, 'M5 -21 C-23 -21 -24 17 1 17 Q15 18 21 6 C3 14 -9 -8 5 -21 Z', metal, item.shadow, 1.5);
      star(ctx, 12, -9, 10, item.light);
      star(ctx, 21, 0, 4, item.base);
      break;
    case 6:
      for (let i = 0; i < 6; i += 1) {
        const angle = i * TAU / 6;
        oval(ctx, Math.cos(angle) * 11, Math.sin(angle) * 11, 13, 6, i % 2 ? item.light : item.base, angle);
      }
      oval(ctx, 0, 0, 5, 5, '#ffdfa9');
      break;
    case 7:
      path(ctx, 'M-22 7 C-30 -2 -13 -16 7 -16 Q25 -17 25 -3 Q19 10 -22 7 Z', sheen(ctx, -17, -17, 13, 10, item), item.shadow, 1.4);
      path(ctx, 'M-20 7 Q5 10 21 2 L17 8 Q-3 14 -20 10 Z', item.shadow);
      star(ctx, 11, -4, 5, item.light);
      break;
  }
}

function shoe(ctx, item) {
  const height = [5, 11, 7, 3, 12, 20, 9, 4][item.shape];
  ctx.save();
  ctx.scale(1, 1 + height / 28);
  path(ctx, 'M-3 -6 Q2 -5 4 0 Q9 3 14 4 Q18 6 16 10 Q7 14 -5 10 L-8 12 L-12 11 L-11 -3 Q-8 -8 -3 -6 Z',
    sheen(ctx, -7, -7, 10, 11, item), item.shadow, 1.1);
  path(ctx, 'M-10 8 Q4 12 16 8 M-8 -2 Q1 1 4 -1', null, '#fff1dcbd', 1.1);
  if (item.shape === 0 || item.shape === 4) {
    oval(ctx, 7, 5, 4.3, 2, item.light, -.4);
    oval(ctx, 11, 5, 3.8, 2, item.light, .4);
  } else {
    star(ctx, 9, 5, 4.4, item.light);
  }
  ctx.restore();
}

function gown(ctx, item, textile) {
  path(ctx, skirts[item.shape], sheen(ctx, 69, 196, 147, 308, item), item.shadow, 2.5);
  ctx.save();
  path(ctx, skirts[item.shape]);
  ctx.clip(paths.get(skirts[item.shape]));
  ctx.save();
  if (item.shape === 3 || item.shape === 7) {
    ctx.translate(0, 184);
    ctx.scale(1, item.shape === 3 ? .68 : .8);
    ctx.translate(0, -184);
  }
  path(ctx, 'M110 183 Q79 231 59 310 Q90 286 109 310 Q126 298 160 307 Q136 224 110 183 Z',
    sheen(ctx, 75, 210, 124, 308, item));
  path(ctx, 'M106 189 Q77 249 43 286 Q63 264 76 257 Q59 283 55 300 M113 187 Q148 250 176 287 Q151 271 141 259 Q152 281 156 304',
    null, '#ffe7f674', 2);
  path(ctx, 'M114 193 Q106 261 111 308 M99 188 Q78 226 73 269 M124 191 Q146 227 149 267',
    null, '#50255435', 2);
  if (textile) {
    ctx.globalAlpha = .58;
    for (let i = 0; i < 34; i += 1) {
      const x = 41 + (i * 39) % 139;
      const y = 208 + (i * 17) % 100;
      if (i % 6 === 0) star(ctx, x, y, 3.9, item.light);
      else oval(ctx, x, y, 1.25, 1.25, item.light);
    }
  }
  ctx.restore();
  path(ctx, embroidery[item.shape], null, item.shadow + '94', 3.4);
  path(ctx, embroidery[item.shape], null, item.light + 'e0', 1.35);
  ctx.restore();

  path(ctx, skirts[item.shape], null, '#fff2ef73', 2.3);
  const bodice = 'M84 147 Q96 144 111 157 Q126 144 139 147 L132 166 Q124 180 131 189 Q112 205 89 189 Q95 179 89 166 Z';
  path(ctx, bodice, sheen(ctx, 95, 149, 132, 189, item), item.shadow, 1.7);
  path(ctx, 'M85 148 Q101 149 111 158 Q124 148 138 148 M90 188 Q110 197 131 188 M100 158 Q104 177 106 187 M122 158 Q117 177 115 187',
    null, '#fff4e7a0', 1.6);
  path(ctx, 'M94 182 Q110 189 128 182 L130 188 Q111 198 91 188 Z',
    sheen(ctx, 99, 181, 122, 196, item), item.shadow, .75);
  oval(ctx, 111, 190, 5, 6, metallic.base);
  star(ctx, 111, 190, 4, '#fff5dd');
}

function eyelashes(ctx, eyeColor, blink) {
  path(ctx, 'M-13 0 Q-2 -13 13 -4 Q8 11 -4 11 Q-10 9 -13 0 Z', '#fffcf5');
  oval(ctx, 0, 1, 7.3, 9, gradient(ctx, -3, -6, 3, 11, [[0, '#372346'], [.55, eyeColor], [1, '#deb7ed']]));
  oval(ctx, 0, 0, 3.4, 5.5, '#352342');
  oval(ctx, -3, -4, 2.8, 2.6, '#fff');
  oval(ctx, 3, 4, 1.3, 1.5, '#fff6fe');
  path(ctx, 'M-16 -4 Q-12 -1 -11 -2 Q-1 -11 13 -4 M-13 0 Q-18 -1 -19 -4', null, '#4b2a4f', 2);
  if (blink) {
    path(ctx, 'M-14 -7 Q0 -15 13 -7 L14 1 Q-1 3 -13 1 Z', blink);
    path(ctx, 'M-15 -1 Q0 6 13 -2', null, '#4b2a4f', 2);
  }
}

function princess(ctx, pieces, portrait, time) {
  const { hair, dress, shoes, accessory: jewel } = pieces;
  const skin = sheen(ctx, 83, 73, 144, 157, { light: '#fff3df', base: portrait.skin, shadow: portrait.shade });
  const hairFill = sheen(ctx, 74, 40, 157, 155, hair);
  path(ctx, hairBack[hair.shape], hairFill, hair.shadow, 2.6);
  ctx.save();
  ctx.clip(paths.get(hairBack[hair.shape]));
  path(ctx, 'M46 149 C74 106 40 75 100 36 M152 45 C169 81 131 138 176 201 M62 200 Q94 150 81 90',
    null, '#fff0f540', 4);
  path(ctx, 'M52 150 C80 101 54 70 106 36 M156 49 C174 81 137 141 182 197',
    null, '#46234945', 2);
  ctx.restore();

  path(ctx, 'M83 257 Q96 246 108 261 L108 324 Q106 334 98 335 Q89 335 89 326 Z M111 259 Q125 245 139 258 L132 325 Q131 338 122 338 Q115 335 115 327 Z',
    skin, portrait.shade, 1.3);
  for (const [x, direction] of [[98, -1], [124, 1]]) {
    ctx.save();
    ctx.translate(x, 329);
    ctx.scale(.9 * direction, .9);
    shoe(ctx, shoes);
    ctx.restore();
  }
  path(ctx, 'M96 129 L124 128 L124 138 Q127 144 139 145 Q151 145 152 158 Q161 178 178 184 Q184 182 189 179 Q195 179 192 183 L185 189 Q177 194 170 191 Q152 186 140 170 L81 170 Q66 192 45 204 L44 212 Q42 215 39 214 L35 206 Q35 202 39 198 Q57 182 67 157 Q70 146 86 144 Q96 142 96 129 Z',
    skin, portrait.shade, 1.45);
  gown(ctx, dress, true);
  for (const [x, angle] of [[78, .45], [143, -.45]]) {
    oval(ctx, x, 154, 13, 9, sheen(ctx, x - 6, 148, x + 9, 159, dress), angle);
    oval(ctx, x - 2, 151, 6.4, 1.5, '#fff5f88d', angle);
  }

  oval(ctx, 70, 107, 8, 12, skin, -.34);
  oval(ctx, 151, 107, 8, 12, skin, .34);
  path(ctx, 'M70 86 Q74 51 111 52 Q149 52 151 87 L149 108 Q147 130 123 142 Q112 149 100 142 Q75 131 71 109 Z',
    skin, portrait.shade, 1.2);
  oval(ctx, 84, 117, 9, 4, '#df71856e', -.14);
  oval(ctx, 137, 117, 9, 4, '#df71856e', .14);
  path(ctx, 'M83 91 Q91 86 100 90 M122 90 Q131 86 140 91', null, hair.shadow, 1.55);
  const blink = time % 5.4 > 5.27 ? portrait.skin : null;
  for (const [x, direction] of [[91, 1], [130, -1]]) {
    ctx.save();
    ctx.translate(x, 104);
    ctx.scale(direction, 1);
    eyelashes(ctx, portrait.eyes, blink);
    ctx.restore();
  }
  path(ctx, 'M110 116 Q107 118 111 119', null, portrait.shade);
  path(ctx, 'M103 126 Q111 129 119 125 Q115 134 109 132 Q105 131 103 126 Z', '#b85472');
  path(ctx, 'M106 127 Q112 129 117 126', null, '#ffd3d8', 1.2);
  path(ctx, bangs[hair.shape], sheen(ctx, 83, 38, 138, 112, hair), hair.shadow, 2);
  ctx.save();
  ctx.clip(paths.get(bangs[hair.shape]));
  path(ctx, 'M60 86 Q88 77 109 43 Q131 78 160 83 M63 91 Q96 73 111 44 Q122 69 152 93',
    null, '#fff1ee69', 2.2);
  path(ctx, 'M68 60 Q76 43 98 44 M131 45 Q150 49 154 66', null, '#fff4f0aa', 3.7);
  ctx.restore();
  for (const x of [75, 147]) {
    oval(ctx, x, 118, 2.2, 2.2, metallic.light);
    star(ctx, x, 125, 4.5, jewel.light);
  }
  path(ctx, 'M99 146 Q111 160 124 146', null, '#fff1c7bd', 1.5);
  star(ctx, 111, 154, 4.4, jewel.light);
  ctx.save();
  const crown = jewel.shape === 1 || jewel.shape === 4;
  ctx.translate(crown ? 110 : 145, crown ? 42 : 60);
  if (!crown) ctx.rotate(.38);
  ctx.scale(.66, .66);
  accessory(ctx, jewel);
  ctx.restore();
}

export function drawThumbnail(canvas, id, item) {
  const ctx = canvas.getContext('2d');
  ctx.scale(2, 2);
  ctx.translate(17, 16);
  if (id === 'hair') {
    ctx.scale(.225, .225);
    ctx.translate(-110, -91);
    ctx.save();
    ctx.beginPath();
    ctx.rect(32, 16, 157, 145);
    ctx.clip();
    path(ctx, hairBack[item.shape], sheen(ctx, 78, 35, 138, 140, item), item.shadow, 3);
    oval(ctx, 110, 97, 27, 33, '#e3a98f');
    path(ctx, bangs[item.shape], sheen(ctx, 79, 36, 140, 109, item), item.shadow, 3);
    ctx.restore();
  } else if (id === 'dress') {
    ctx.scale(.175, .175);
    ctx.translate(-110, -232);
    gown(ctx, item, false);
  } else if (id === 'shoes') {
    ctx.scale(.75, .75);
    ctx.translate(-2, -3);
    shoe(ctx, item);
  } else {
    ctx.scale(.47, .47);
    accessory(ctx, item);
  }
}

function diamondFrame(ctx, w, h, stageY) {
  const cx = w / 2;
  const left = w * .1;
  const right = w - left;
  const tip = Math.max(38, stageY * .075);
  const edge = gradient(ctx, left, tip, right, stageY, [[0, '#ffdda8'], [.3, '#fff5d6'], [.65, '#b26d8f'], [1, '#ffdda8']]);
  for (const inset of [0, 5]) {
    ctx.beginPath();
    ctx.moveTo(left + inset, stageY + 3);
    ctx.lineTo(left + inset, tip + 100);
    ctx.bezierCurveTo(left + inset, tip + 42, cx - 31, tip + 33, cx, tip + inset);
    ctx.bezierCurveTo(cx + 31, tip + 33, right - inset, tip + 42, right - inset, tip + 100);
    ctx.lineTo(right - inset, stageY + 3);
    ctx.strokeStyle = edge;
    ctx.lineWidth = inset ? 1 : 2.4;
    ctx.stroke();
    if (!inset) {
      ctx.fillStyle = gradient(ctx, cx, tip, cx, h, [[0, '#ffe8f43d'], [.64, '#fff2fc09'], [1, '#693f7f27']]);
      ctx.fill();
    }
  }
  star(ctx, cx, tip + 4, 14, '#ffebc3');
  star(ctx, cx, tip + 4, 6, '#fff7ef');
  for (const x of [left, right]) {
    oval(ctx, x, tip + 146, 7.5, 4, '#edb594');
    star(ctx, x, stageY - 37, 9, '#ffe4bf');
  }
}

function curtains(ctx, w, h, level) {
  for (const flip of [false, true]) {
    ctx.save();
    if (flip) {
      ctx.translate(w, 0);
      ctx.scale(-1, 1);
    }
    ctx.scale(w / 390, h / 844);
    const silk = gradient(ctx, 0, 70, 79, 125, [[0, level.dark], [.4, '#663b75'], [.7, '#b16696'], [1, '#f5afc4']]);
    path(ctx, 'M0 0 H110 C109 64 70 106 24 164 Q12 185 29 202 C22 249 19 287 0 320 Z', silk, '#e4a6b65f', 1.3);
    path(ctx, 'M13 0 C23 53 18 113 13 153 M39 0 C49 60 35 114 20 155 M70 0 C74 63 46 125 22 159 M93 0 Q88 91 28 157',
      null, '#562b666b', 2.4);
    path(ctx, 'M0 158 Q18 171 29 158 L31 165 Q16 179 0 168 Z', '#f7ce9c');
    path(ctx, 'M27 166 Q43 180 34 199 M29 164 Q45 177 44 189', null, '#ffe5b9', 1.5);
    star(ctx, 36, 202, 6, '#ffe1b4');
    ctx.restore();
  }
}

function flowers(ctx, w, y) {
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.translate(side < 0 ? 25 : w - 25, y - 9);
    ctx.scale(-side, 1);
    for (let i = 0; i < 7; i += 1) {
      const x = (i * 31 % 47) - 23;
      const height = (i * 17 % 51) + 9;
      ctx.beginPath();
      ctx.moveTo(3, 9);
      ctx.quadraticCurveTo(x - 4, -8, x, -height);
      ctx.strokeStyle = '#44656e';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      oval(ctx, x + 5, -height + 8, 8, 3.5, '#82b9a7', -.68);
      const petal = i % 2 ? '#ffe2ca' : '#efadc9';
      for (let j = 0; j < 5; j += 1) {
        const angle = j * TAU / 5;
        oval(ctx, x + Math.cos(angle) * 4, -height + Math.sin(angle) * 4, 4.8, 2.9, petal, angle);
      }
      oval(ctx, x, -height, 2.5, 2.4, '#fff9d3');
    }
    ctx.restore();
  }
}

function podium(ctx, w, y) {
  const x = w / 2;
  const width = Math.min(w * .36, 166);
  ctx.save();
  ctx.shadowColor = '#47336791';
  ctx.shadowBlur = 14;
  oval(ctx, x, y + 17, width + 3, 19, '#4d3963');
  ctx.restore();
  oval(ctx, x, y + 12, width, 20, sheen(ctx, x, y - 7, x, y + 32, metallic));
  oval(ctx, x, y + 5, width, 18, gradient(ctx, x, y - 18, x, y + 20, [[0, '#59416f'], [.7, '#b37da4'], [1, '#f5c7d1']]));
  oval(ctx, x, y + 3, width - 3, 14, '#f8dcce9c');
  oval(ctx, x, y + 2, width - 5, 12, '#b687b1');
  oval(ctx, x, y - 1, width * .62, 6, '#59477458');
  star(ctx, x, y + 23, 6, '#fff1ce');
}

const featured = { hair: WARDROBE.hair[3], dress: WARDROBE.dress[8], shoes: WARDROBE.shoes[11], accessory: WARDROBE.accessory[19] };

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const backdrop = new Image();
  backdrop.src = './assets/bg.jpg';
  let w = 390;
  let h = 844;
  let ratio = 1;
  let time = 0;
  let shake = 0;
  let flash = 0;
  let particles = [];
  let popup = null;

  function resize() {
    const rect = canvas.getBoundingClientRect();
    w = rect.width || 390;
    h = rect.height || 844;
    ratio = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(w * ratio);
    canvas.height = Math.round(h * ratio);
  }

  function burst(type, data) {
    if (['start', 'restart', 'select_stage', 'next_level', 'home', 'refit'].includes(type)) {
      particles = [];
      popup = null;
      shake = flash = 0;
      return;
    }
    if (type === 'submit') {
      flash = motion.matches ? 0 : .62;
      return;
    }
    if (type !== 'equip' && type !== 'win' && type !== 'loss') return;
    const win = type === 'win';
    const gain = data.gain || 0;
    if (type === 'equip' && gain) popup = { text: gain > 0 ? '+' + gain + (data.streak > 1 ? '  ·  ' + data.streak + '× streak' : ' fit') : gain + ' fit', age: 0 };
    if (type === 'loss') shake = motion.matches ? 0 : .24;
    if (win) {
      shake = motion.matches ? 0 : .3;
      flash = motion.matches ? 0 : .48;
      popup = { text: data.score + ' points', age: 0 };
    }
    if (motion.matches) return;
    const count = win ? 54 : type === 'loss' ? 10 : 18;
    for (let i = 0; i < count; i += 1) {
      const angle = Math.random() * TAU;
      const speed = 28 + Math.random() * (win ? 173 : 104);
      particles.push({
        x: 0, y: 0, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 45,
        life: .32 + Math.random() * (win ? 1.4 : .56), size: 1.2 + Math.random() * 5,
        color: i % 3 === 0 ? '#fff4be' : (data.item?.light ?? '#ffd4e9'), confetti: win && i % 3 === 2,
      });
    }
    if (particles.length > 160) particles = particles.slice(-160);
  }

  function draw(view, dt, regions) {
    if (view.phase !== 'paused') time += dt;
    if (view.phase === 'paused') dt = 0;
    const { level, phase } = view;
    const ready = phase === 'ready';
    const top = ready ? Math.min(72, h * .12) : regions.top + 9;
    const bottom = regions.bottom - (ready ? 30 : 27);
    const scale = Math.max(.1, Math.min(w * .86 / 220, (bottom - top) / 350));
    const stageY = bottom - 2;
    const center = w / 2;
    const heroY = bottom - 348 * scale;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);

    ctx.fillStyle = gradient(ctx, 0, 0, 0, h, [[0, level.dark], [.53, level.sky], [1, '#643c72']]);
    ctx.fillRect(0, 0, w, h);
    if (backdrop.complete && backdrop.naturalWidth) {
      const cover = Math.max(w / backdrop.naturalWidth, h / backdrop.naturalHeight);
      const bw = backdrop.naturalWidth * cover;
      const bh = backdrop.naturalHeight * cover;
      ctx.globalAlpha = .72;
      ctx.drawImage(backdrop, (w - bw) / 2, (h - bh) / 2, bw, bh);
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = gradient(ctx, 0, 0, 0, h, [[0, '#311e5aa8'], [.29, level.sky + '5e'], [.61, '#c863a647'], [1, '#251133e8']]);
    ctx.fillRect(0, 0, w, h);
    const spot = ctx.createRadialGradient(center, heroY + 130 * scale, 5, center, heroY + 155 * scale, w * .62);
    spot.addColorStop(0, '#fff4dfaf');
    spot.addColorStop(.58, '#ffd7e16b');
    spot.addColorStop(1, '#ffcee700');
    ctx.fillStyle = spot;
    ctx.fillRect(0, 0, w, h);
    diamondFrame(ctx, w, h, stageY);
    curtains(ctx, w, h, level);

    for (let i = 0; i < 40; i += 1) {
      const t = motion.matches ? 0 : time;
      const x = ((i * 103) % 311) / 311 * w + Math.sin(t * .49 + i) * 8;
      const y = 48 + ((i * 71 + t * (7 + i % 9)) % Math.max(40, stageY - 56));
      ctx.globalAlpha = .35 + Math.sin(t * 1.12 + i) * .27;
      if (i % 4 === 0) star(ctx, x, y, 3 + i % 8, '#fff7dd');
      else oval(ctx, x, y, 1.4 + i % 3, 1.4 + i % 3, '#ffe5ed');
    }
    ctx.globalAlpha = 1;
    flowers(ctx, w, stageY);
    podium(ctx, w, stageY);

    shake = Math.max(0, shake - dt);
    flash = Math.max(0, flash - dt * 2);
    const turn = view.judging && !motion.matches ? 1 - Math.sin(view.judging / JUDGING_SECONDS * Math.PI) * .25 : 1;
    const float = motion.matches ? 0 : Math.sin(time * 1.8) * 1.65;
    ctx.save();
    ctx.translate(center + Math.sin(time * 108) * shake * 17, heroY + float);
    ctx.scale(scale * turn, scale);
    ctx.translate(-110, 0);
    const pieces = ready ? featured : Object.fromEntries(Object.entries(view.look).map(([id, value]) => [id, WARDROBE[id][value]]));
    princess(ctx, pieces, POSES[view.index % POSES.length], motion.matches ? 0 : time);
    ctx.restore();

    for (const p of particles) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 110 * dt;
      ctx.globalAlpha = Math.max(0, Math.min(1, p.life * 2));
      const x = center + p.x;
      const y = heroY + 145 * scale + p.y;
      if (p.confetti) oval(ctx, x, y, p.size, p.size * .36, p.color, p.life * 8);
      else star(ctx, x, y, p.size, p.color);
    }
    particles = particles.filter(p => p.life > 0);
    ctx.globalAlpha = 1;

    if (flash) {
      ctx.fillStyle = 'rgba(255,239,218,' + flash * .4 + ')';
      ctx.fillRect(0, 0, w, h);
    }
    if (popup) {
      popup.age += dt;
      ctx.globalAlpha = Math.min(1, 2.6 * (1.1 - Math.min(1.1, popup.age)));
      ctx.font = '800 19px system-ui';
      ctx.textAlign = 'center';
      ctx.strokeStyle = '#4f2965';
      ctx.lineWidth = 3;
      const y = stageY - 21 - (motion.matches ? 0 : popup.age * 28);
      ctx.strokeText(popup.text, center, y);
      ctx.fillStyle = '#fff1c8';
      ctx.fillText(popup.text, center, y);
      ctx.globalAlpha = 1;
      if (popup.age > 1.1) popup = null;
    }
  }

  return { resize, draw, burst };
}

import { ACTION_POINTS, ECONOMY, GOODS, PALETTE, VILLAGERS, WORLD } from './config.js';

const TAU = 2 * Math.PI;
const clamp = value => Math.min(1, Math.max(0, value));
const gradient = (c, y, end, ...colors) => {
  const fill = c.createLinearGradient(0, y, 0, end);
  colors.forEach((color, index) => fill.addColorStop(index / (colors.length - 1), color));
  return fill;
};
function ellipse(c, x, y, rx, ry, color, angle = 0) {
  c.beginPath();
  c.ellipse(x, y, rx, ry, angle, 0, TAU);
  c.fillStyle = color;
  c.fill();
}
function path(c, shape, fill, stroke, width = 1) {
  const p = typeof shape === 'string' ? new Path2D(shape) : shape;
  if (fill) {
    c.fillStyle = fill;
    c.fill(p);
  }
  if (stroke) {
    c.strokeStyle = stroke;
    c.lineWidth = width;
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.stroke(p);
  }
}
function round(c, x, y, w, h, radius, color) {
  const box = new Path2D();
  box.roundRect(x, y, w, h, radius);
  path(c, box, color);
}
function at(c, x, y, scale, draw) {
  c.save();
  c.translate(x, y);
  c.scale(scale, scale);
  draw();
  c.restore();
}

export function drawGlyph(c, id, x, y, scale = 1, ink = PALETTE.ink) {
  at(c, x, y, scale, () => {
    if (id === 'mango') {
      ellipse(c, 0, 1, 8.7, 11, gradient(c, -11, 12, '#ffe888', '#ffa23e', '#e36539'), .46);
      path(c, 'M1 -8Q4 -17 12 -12Q9 -7 1 -8Z', '#3c8250');
      path(c, 'M-5 0Q-5 -5 -1 -7', null, '#fff2ab', 1.7);
    } else if (id === 'coconut') {
      ellipse(c, 0, 1, 9.3, 9.8, gradient(c, -9, 11, '#b4cf6a', '#75924b', '#765540'), -.25);
      path(c, 'M-6 -2Q-3 -8 4 -6M2 -5L6 -1', null, '#e4e79b', 1.6);
      path(c, 'M-1 -9Q-3 -12 -6 -12', null, '#6b553c', 1.5);
    } else if (id === 'fish') {
      path(c, 'M6 0L13 -6L12 4L13 7L6 3Z', '#5598a1');
      ellipse(c, -1, 0, 10, 6.3, gradient(c,-7,7,'#b2f0df','#6ec3cc','#467f99'), -.12);
      path(c, 'M-1 2L3 7L5 1M-4 -4Q0 -5 4 -3', null, '#ddfff1', 1.4);
      ellipse(c, -7, -1.1, 1.25, 1.25, ink);
    } else if (['bowl', 'stew', 'feast'].includes(id)) {
      ellipse(c, 0, 8, 10.5, 2.5, '#b9977869');
      path(c, 'M-11 -2Q-9 9 0 9Q9 9 11 -2Z', gradient(c,-2,9,'#e7a46f','#b75e49'));
      ellipse(c, 0, -2, 11, 4, '#f9e0a7');
      ellipse(c, 0, -2, 8.8, 2.6, id === 'stew' ? '#f5c478' : '#cb864c');
      ellipse(c, -4, -3, 3.2, 2.2, id === 'bowl' ? '#ffcf68' : '#f7e8cf', -.4);
      ellipse(c, 2, -4, 4, 2, id === 'stew' ? '#fcdf9c' : '#f99879', .3);
      path(c, 'M-1 -3Q1 -9 7 -6Q5 -2 -1 -3Z', '#538949');
      path(c, 'M-5 -8Q-8 -10 -5 -13M3 -8Q0 -10 4 -13', null, '#c68d67', 1);
    } else if (id === 'shell') {
      path(c, 'M0 10Q-3 11 -5 7Q-15 3 -11 -4Q-11 -8 -6 -7Q-3 -12 0 -9Q4 -12 7 -7Q11 -8 12 -3Q14 3 5 7Q2 11 0 10Z', gradient(c,-10,11,'#ffedaa','#ffc06e','#d78a57'));
      path(c, 'M-2 6L-7 -4M0 5L0 -6M2 6L8 -4', null, '#fff0b3', 1.4);
    } else if (id === 'pause') {
      round(c, -6, -8, 4, 16, 1.8, ink);
      round(c, 2, -8, 4, 16, 1.8, ink);
    } else if (id === 'sound' || id === 'muted') {
      path(c, 'M-10 -3H-6L-1 -8V8L-6 3H-10Z', ink);
      path(c, id === 'sound' ? 'M3 -4Q8 0 3 4M6 -7Q14 0 6 7' : 'M4 -3L10 3M10 -3L4 3', null, ink, 1.6);
    } else if (id === 'sunrise') {
      ellipse(c, 0, -2, 8, 8, '#f7a057');
      path(c, 'M-16 2Q-12 -2 -8 2T0 2T8 2T16 2M-12 7Q-8 3 -4 7T4 7T12 7M-6 12Q-2 8 2 12T10 12', null, ink, 1.4);
      path(c, 'M0 -15V-18M-9 -12L-12 -15M9 -12L12 -15', null, '#d77945', 1.5);
    } else {
      path(c, 'M-10 1Q-6 -7 0 -3Q5 -10 10 -3Q10 1 5 4L3 10H-3L-5 4Z', '#72a151');
      ellipse(c, 0, -2, 4, 4, '#ec826e');
      ellipse(c, 0, -2, 1.6, 1.6, '#ffdd7a');
    }
  });
}

export function drawPortrait(c, who, x, y, scale = 1) {
  const { skin, shirt, hair } = VILLAGERS[who];
  at(c, x, y, scale, () => {
    ellipse(c, 0, 0, 23.8, 23.8, gradient(c,-24,24,'#ffe5a9','#e9b37c'));
    ellipse(c, 0, 16, 16.5, 7.5, shirt);
    ellipse(c, 0, -5, 13, 14, hair);
    ellipse(c, 0, 1, 10, 11, skin);
    path(c, 'M-11 -2Q-12 -11 -5 -14Q6 -18 12 -8Q5 -6 -3 -9Q-6 -5 -11 -2Z', hair);
    ellipse(c, -3.6, 0, 1.15, 1.1, '#35272b');
    ellipse(c, 3.6, 0, 1.15, 1.1, '#35272b');
    ellipse(c, -6, 4, 2, 1, '#ed8d796d');
    ellipse(c, 6, 4, 2, 1, '#ed8d796d');
    path(c, 'M-2 5Q0 7 2 5', null, '#753e40', 1.1);
    if (who === 'nana') {
      path(c, 'M-7 0a3 3 0 1 0 6 0a3 3 0 1 0 -6 0M1 0a3 3 0 1 0 6 0a3 3 0 1 0 -6 0M-1 0H1', null, '#724a43', .7);
    }
  });
}

const coast = 'M36 316C17 295 33 268 53 252C45 226 77 202 107 194C110 165 150 145 188 151C220 135 259 151 274 175C308 183 329 208 318 235C337 253 332 280 313 297C306 321 270 346 241 348C222 375 163 386 121 371C77 375 45 354 36 316Z';
const meadow = 'M45 309C29 290 43 270 64 252C56 226 85 211 119 202C120 168 157 152 191 161C220 145 255 157 266 182C300 190 316 208 307 235C328 257 312 281 296 292C289 317 257 331 229 337C205 361 165 371 126 358C86 362 51 342 45 309Z';

function island(c, time) {
  c.save();
  c.translate(0, 15);
  path(c, coast, '#65d8cf79', '#c3fff2b2', 3);
  c.translate(0, -6);
  path(c, coast, '#4dbaa7a5');
  c.translate(0, -9);
  path(c, coast, gradient(c, 189, 378, '#ffeab8', '#f5cb8e', '#d98e65'), '#ffefd0', 2);
  c.restore();
  path(c, meadow, gradient(c, 150, 363, '#c1e26f', '#93c25e', '#71a75e'), '#e6eb9d', 2.4);
  path(c, 'M235 336Q217 302 245 275Q262 247 236 223Q220 206 198 209M242 275Q274 293 298 272M231 337Q216 363 184 386M241 277Q184 299 148 261', null, '#e8cd8e', 15);
  path(c, 'M235 336Q217 302 245 275Q262 247 236 223Q220 206 198 209M242 275Q274 293 298 272M231 337Q216 363 184 386M241 277Q184 299 148 261', null, '#f4dda2', 10);
  for (let i = 0; i < 30; i += 1) {
    const x = 66 + (i * 53) % 229;
    const y = 224 + (i * 43) % 106;
    if (x > 272 && y > 286) continue;
    path(c, `M${x} ${y}q-4 -5 -6 -4m6 4q1 -6 4 -6`, null, i % 3 ? '#659c5b80' : '#e9eb9a99', 1.5);
  }
  for (let i = 0; i < 7; i += 1) {
    const x = 54 + i * 31;
    const y = 362 + Math.sin(i * 1.6) * 13;
    ellipse(c, x, y, 3.1 + i % 3, 1.8, '#e9a877');
    ellipse(c, x - .9, y - .6, 1.5, .65, '#ffedc1');
  }
  for (let i = 0; i < 12; i += 1) {
    const x = (i * 107 + time * (4 + i % 3)) % 420 - 15;
    const y = 145 + (i * 79) % 289;
    if (x > 32 && x < 325 && y > 157 && y < 396) continue;
    const a = .3 + .25 * Math.sin(time * 1.7 + i);
    ellipse(c, x, y, 8 + i % 5, 1.1, `rgba(223,255,244,${a})`);
  }
}

function palm(c, x, y, size, t) {
  at(c, x, y, size, () => {
    ellipse(c, 0, 0, 21, 5.5, '#326f4c35', -.16);
    path(c, 'M-4 0Q0 -30 12 -52L18 -53Q6 -24 4 1Z', gradient(c, -55, 2, '#805539', '#d7a161', '#93603d'));
    path(c, 'M-1 -8l6 2m-4 -11 6 2m-3 -12 6 2m-2 -12 5 2', null, '#734b3c', 1.4);
    c.translate(15, -52);
    c.rotate(Math.sin(t * 1.8 + x) * .055);
    const fronds = ['M0 0Q-15 -31 -35 -11Q-16 -15 0 4Z', 'M0 0Q-4 -32 15 -37Q12 -14 0 4Z',
      'M0 0Q14 -30 34 -17Q16 -16 0 5Z', 'M0 1Q31 -14 40 6Q19 -3 4 6Z',
      'M0 1Q24 2 23 26Q15 11 2 5Z', 'M0 0Q-26 -13 -34 13Q-15 5 0 5Z'];
    fronds.forEach((p, i) => path(c, p, gradient(c,-37,26,'#c5e876', i % 2 ? '#63af64' : '#77bc5f', '#33836b'), '#487f51', .6));
    ellipse(c, 2, 2, 4, 3.6, '#895d3e');
    ellipse(c, -3, 4, 3.1, 3.1, '#c39453');
  });
}

function cottage(c, t, cooking) {
  ellipse(c, 182, 215, 92, 15, '#3c795440', -.03);
  path(c, 'M108 199L231 209L268 183L265 202L234 226L105 215Z', '#ae794e');
  path(c, 'M109 196L230 206L266 181L268 190L234 215L105 205Z', '#e5ba7e');
  path(c, 'M111 153L231 163V206L111 196Z', gradient(c,151,207,'#fff5ca','#f6ca86'));
  path(c, 'M231 163L263 139V181L231 206Z', gradient(c,140,208,'#f9d5a0','#cb9c68'));
  path(c, 'M99 154L143 116L258 126L237 172Z', gradient(c,116,173,'#ffc097','#f18c76','#c95c57'), '#ab5358', 1.5);
  path(c, 'M143 116L235 115L272 142L237 172L258 126Z', gradient(c,113,171,'#ffd7a0','#f5a37d','#bc5d57'), '#ad5657', 1.6);
  path(c, 'M105 151L235 168L266 143M117 140L243 154M130 128L251 141M143 117L259 127M235 117L265 140', null, '#ffcf9d', 1.8);
  path(c, 'M99 155L236 173L271 144', null, '#964f51', 4);
  path(c, 'M152 121L152 103L164 101L169 107V123Z', '#c57b61', '#a46654', 1.3);
  path(c, 'M150 102L164 99L170 104L156 107Z', '#ffd19b');
  round(c, 123, 167, 25, 21, 3, '#b67a55');
  round(c, 126, 169, 19, 16, 2, '#6e9f93');
  path(c, 'M136 170V184M127 177H144', null, '#ffedb9', 1.7);
  round(c, 179, 171, 25, 32, 5, '#a56e51');
  round(c, 183, 175, 17, 28, 4, '#346d65');
  round(c, 186, 178, 11, 9, 2, '#c3dabc');
  ellipse(c, 195, 193, 1.5, 1.5, '#ffda83');
  path(c, 'M114 192L168 198M208 201L228 204M238 189L258 174M231 211L261 190', null, '#a86d4b', 1.2);
  for (let i = 0; i < 4; i += 1) {
    const age = (t * (cooking ? .9 : .43) + i / 4) % 1;
    ellipse(c, 157 + age * 20 + Math.sin(age * 6) * 5, 97 - age * 33, 3 + age * 6, 2 + age * 4, `rgba(255,245,214,${(1-age) * .68})`, -.3);
  }
}

function plotTile(c, plot, active, time) {
  at(c, plot.x, plot.y, 1, () => {
    const bed = 'M-38 1Q-43 -4 -35 -9L-6 -23Q0 -26 7 -23L38 -11Q45 -8 38 -1L7 18Q1 21 -6 18Z';
    c.save();
    c.translate(0, 5);
    path(c, bed, active ? '#8e6245' : '#65834d', '#4d774e66', 2);
    c.restore();
    path(c, bed, active ? gradient(c,-25,19,'#e1b47c','#bc8156','#9b624a') : '#83a85e', active ? '#ffe2a4' : '#a5c979', 2);
    path(c, 'M-30 -5L2 10M-20 -10L12 4M-8 -16L23 -2', null, active ? '#69463571' : '#689352', 1.5);
    if (!active) {
      path(c, 'M-7 3q3 -7 7 0m0 0q2 -9 8 -6', null, '#c1d987', 2);
      return;
    }
    const ready = plot.left === 0;
    const progress = plot.left < 0 ? 0 : 1 - plot.left / GOODS[plot.crop].time;
    if (plot.left >= 0) {
      const size = .42 + .58 * progress;
      ellipse(c, 0, 3, 16 * size, 4 * size, '#6745386e');
      at(c, 0, 0, size, () => {
        path(c, 'M-2 2Q0 -10 -2 -20L3 -21Q2 -10 4 2Z', '#955f39');
        const leaves = plot.crop === 'mango' ? '#71b856' : '#499969';
        ellipse(c, -8, -17, 10, 7, leaves, -.43);
        ellipse(c, 6, -17, 12, 7, leaves, .4);
        ellipse(c, -1, -24, 11, 7.4, '#aad669', -.12);
        path(c, 'M-11 -20Q-5 -27 2 -26M2 -21Q8 -23 13 -19', null, '#e0ec91', 1.35);
        if (ready) {
          drawGlyph(c, plot.crop, -9, -15, .47);
          drawGlyph(c, plot.crop, 9, -11, .52);
        }
      });
    } else {
      path(c, 'M-4 -1Q-5 -10 4 -10Q6 -4 -4 -1Z', '#e4da9a');
      path(c, 'M-5 2Q-2 -3 2 -6', null, '#816245', 1.4);
    }
    if (ready) {
      const y = -33 + Math.sin(time * 4 + plot.x) * 2;
      path(c, `M-4 ${y}l4 -4 4 4 -4 4Z`, '#fff1a1', '#fff9ce', .8);
    }
  });
}

function dock(c, time, fishLeft) {
  path(c, 'M276 308L310 294L355 319L322 339Z', '#563e3e44');
  path(c, 'M278 300L310 284L353 310V319L321 338L278 309Z', '#996847');
  path(c, 'M278 300L310 284L353 310L321 330Z', gradient(c,284,332,'#f6d295','#bf854e'), '#ffdea6', 1.5);
  path(c, 'M285 296L329 325M293 292L337 321M301 288L345 316', null, '#8e624a', 1.3);
  for (const [x, y] of [[283,301],[310,286],[321,329],[352,310]]) {
    round(c, x - 2, y - 6, 5, 16, 2, '#926147');
    ellipse(c, x + .5, y - 5, 2.6, 1.4, '#ffe7af');
  }
  const away = Math.sin(Math.PI * clamp(fishLeft / ECONOMY.fishTime)) * 17;
  c.save();
  c.translate(322 + away, 341 + away * .45 + Math.sin(time * 3) * 2);
  ellipse(c, 1, 6, 35, 8, '#216e8075', -.19);
  path(c, 'M-30 -2Q-7 -11 28 -13Q25 0 12 8Q-13 15 -26 7Z', gradient(c,-13,13,'#f5b28d','#e97669','#9c5c62'), '#833f50', 1.4);
  path(c, 'M-30 -2Q-8 -17 28 -13Q9 3 -23 3Z', '#f8d19c', '#fff1c4', 1.6);
  path(c, 'M-9 -9L1 -1M8 -12L16 -7', null, '#ad7550', 2.4);
  path(c, 'M1 -5V-28M2 -26Q14 -29 20 -23Q11 -20 2 -21Z', '#fff1c5', '#e4aa6e', 1.5);
  c.restore();
}

function gardenDecor(c, count, time) {
  for (let i = 0; i < count; i += 1) {
    const x = [280, 274, 262][i];
    const y = [238, 263, 292][i];
    ellipse(c, x, y + 8, 16, 4, '#51784555');
    if (!i) {
      path(c, 'M267 236V246M290 231V241M265 228L288 222V230L265 236Z', '#e6a265', '#965646', 1.7);
      path(c, 'M265 235L288 229L295 232L272 240Z', '#ffce89', '#a36747', 1);
    } else if (i === 1) {
      for (const offset of [-7, 7]) {
        path(c, `M${x + offset - 5} ${y}h10l-2 8h-6Z`, '#d7805b');
        drawGlyph(c, 'decor', x + offset, y - 1, .53);
      }
    } else {
      path(c, 'M247 300V269Q264 285 281 270V294', null, '#865e47', 2);
      for (let k = 0; k < 3; k += 1) {
        const x = 253 + k * 11;
        const y = 278 + (k === 1 ? 2 : 0) + Math.sin(time * 3 + k);
        ellipse(c, x, y, 5, 6, '#ffd47778');
        ellipse(c, x, y, 3.2, 4.7, k === 1 ? '#ffd47f' : '#fd9a78');
      }
    }
  }
}

function chip(c, text, x, y, theme = 'dark') {
  c.font = '800 11px system-ui';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  const w = c.measureText(text).width + 16;
  round(c, x - w/2, y - 9, w, 19, 8, '#17454532');
  round(c, x - w/2, y - 10, w, 18, 8, theme === 'light' ? '#ffe8ab' : '#1b5756');
  c.fillStyle = theme === 'light' ? PALETTE.ink : PALETTE.cream;
  c.fillText(text, x, y - 1);
}

export class BayRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.c = canvas.getContext('2d');
    this.image = new Image();
    this.image.src = './assets/bg.jpg';
    this.particles = [];
    this.popups = [];
    this.shake = 0;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.time = 0;
  }

  resize(top, bottom) {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    if (this.canvas.width !== Math.round(w * ratio) || this.canvas.height !== Math.round(h * ratio)) {
      this.canvas.width = Math.round(w * ratio);
      this.canvas.height = Math.round(h * ratio);
    }
    const scale = Math.min(w / WORLD.width, Math.max(1, h - top - bottom) / WORLD.height);
    this.view = { w, h, ratio, scale, x: (w - scale * WORLD.width) / 2, y: (h + top - bottom - scale * WORLD.height) / 2 };
  }

  resetEffects() {
    this.particles.length = 0;
    this.popups.length = 0;
    this.shake = 0;
  }

  effect({ kind, message, point }) {
    if (kind === 'loss') return;
    const big = ['win', 'deliver', 'decorate'].includes(kind);
    const quiet = ['hint', 'cook', 'plant'].includes(kind);
    const color = kind === 'fish' ? PALETTE.foam : big ? PALETTE.gold : PALETTE.leaf;
    this.popups = this.popups.filter(popup => Math.hypot(popup.x - point.x, popup.y + 30 - point.y) > 22);
    this.popups.push({ x: point.x, y: point.y - 30, message, color: quiet ? PALETTE.cream : color, age: 0 });
    if (this.reduced || quiet) return;
    this.shake = big ? .24 : .06;
    for (let i = 0; i < (big ? 27 : 10); i += 1) {
      const angle = i * 2.4;
      const speed = 32 + Math.random() * (big ? 115 : 68);
      this.particles.push({ x: point.x, y: point.y - 8, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 45,
        life: .35 + Math.random() * .55, color: i % 3 ? color : PALETTE.coral, size: 1.5 + Math.random() * 3 });
    }
  }

  background() {
    const c = this.c;
    const { w, h } = this.view;
    c.fillStyle = gradient(c,0,h,'#70cedd','#bfead7','#71d5d2','#f9d2a6');
    c.fillRect(0, 0, w, h);
    if (this.image.naturalWidth) {
      const cover = Math.max(w / this.image.naturalWidth, h / this.image.naturalHeight);
      const width = this.image.naturalWidth * cover;
      const height = this.image.naturalHeight * cover;
      c.drawImage(this.image, (w - width) / 2, (h - height) / 2, width, height);
    }
    c.fillStyle = gradient(c,0,h,'#fff3c922','#f2fff200','#238f9b20','#1a635c45');
    c.fillRect(0, 0, w, h);
  }

  draw(game, dt) {
    const c = this.c;
    const { ratio, scale, x, y } = this.view;
    const staticScene = this.reduced || game.phase === 'paused';
    if (!staticScene) this.time += dt;
    const t = this.time;
    c.setTransform(ratio, 0, 0, ratio, 0, 0);
    this.background();
    c.translate(x, y);
    c.scale(scale, scale);
    this.shake = Math.max(0, this.shake - dt);
    c.translate(Math.sin(this.shake * 90) * this.shake * 13, Math.cos(this.shake * 81) * this.shake * 8);
    island(c, t);
    palm(c, 81, 230, .72, t);
    palm(c, 269, 183, .8, t);
    palm(c, 304, 218, .59, t);
    cottage(c, t, game.kitchen);
    gardenDecor(c, game.decor, t);
    game.plots.forEach((plot, i) => plotTile(c, plot, i < game.stage.plots, t));
    palm(c, 70, 331, .7, t);
    dock(c, t, game.fishLeft);
    const order = game.order;
    if (order) {
      ellipse(c, 177, 394, 25, 7, '#216f7666');
      drawPortrait(c, order.who, 177, 391 + Math.sin(t * 2.4) * 1.6, .75);
    }
    if (game.phase === 'playing' || game.phase === 'paused') {
      game.plots.slice(0, game.stage.plots).forEach(plot => {
        const tag = plot.left === 0 ? 'Harvest' : plot.left < 0 ? 'Plant ' + GOODS[plot.crop].name : Math.ceil(plot.left) + 's';
        chip(c, tag, plot.x, plot.y + 13, plot.left === 0 ? 'light' : 'dark');
      });
      chip(c, game.fishLeft ? 'Boat · ' + Math.ceil(game.fishLeft) + 's' : 'Fresh catch', 319, 361, game.fishLeft ? 'dark' : 'light');
      chip(c, game.kitchen ? 'Cooking · ' + Math.ceil(game.kitchen.left) + 's' : 'Kitchen', 224, 204);
      chip(c, 'Decor', 302, 250);
      if (order) chip(c, game.has(order.needs) ? 'Order ready' : VILLAGERS[order.who].name, 177, 413, game.has(order.needs) ? 'light' : 'dark');
    }
    this.drawEffects(staticScene && !this.reduced ? 0 : dt);
  }

  drawEffects(dt) {
    const c = this.c;
    this.particles = this.particles.filter(p => p.life > 0);
    for (const p of this.particles) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 152 * dt;
      c.globalAlpha = clamp(p.life * 3);
      ellipse(c, p.x, p.y, p.size, p.size * .63, p.color, p.life * 8);
    }
    c.font = '900 13px system-ui';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    this.popups = this.popups.filter(p => p.age < 1.45);
    for (const p of this.popups) {
      p.age += dt;
      const x = Math.min(319, Math.max(68, p.x));
      const y = p.y - (this.reduced ? 0 : p.age * 24);
      c.globalAlpha = clamp((1.45 - p.age) * 3);
      c.lineJoin = 'round';
      c.lineWidth = 3.5;
      c.strokeStyle = '#214d46';
      c.strokeText(p.message, x, y);
      c.fillStyle = p.color;
      c.fillText(p.message, x, y);
    }
    c.globalAlpha = 1;
  }
}

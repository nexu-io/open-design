import { SCENES } from './config.js';

export function gradient(ctx, x0, y0, x1, y1, ...colors) {
  const fill = ctx.createLinearGradient(x0, y0, x1, y1);
  colors.forEach((color, index) => fill.addColorStop(index / (colors.length - 1), color));
  return fill;
}

export function polygon(ctx, color, ...points) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) ctx.lineTo(...point);
  ctx.closePath();
  ctx.fill();
}

export function ellipse(ctx, color, x, y, rx, ry = rx) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
}

function ridge(ctx, color, points) {
  polygon(ctx, color, [0, 96], ...points, [120, 96]);
}

function peak(ctx, x, y, width, color, snow) {
  polygon(ctx, color, [x - width, 77], [x - width * .43, y + 17], [x, y], [x + width * .55, y + 21], [x + width, 77]);
  polygon(ctx, '#241e4840', [x, y], [x + width * .55, y + 21], [x + width, 77], [x + 1, 77]);
  if (snow) polygon(ctx, snow, [x - width * .43, y + 17], [x, y], [x + width * .55, y + 21], [x + width * .19, y + 14], [x + 1, y + 17], [x - width * .24, y + 10]);
}

function house(ctx, x, y, w, h, front, roof) {
  ctx.fillStyle = front;
  ctx.fillRect(x, y, w, h);
  polygon(ctx, roof, [x - 1, y], [x + w * .48, y - w * .33], [x + w + 1, y]);
  ctx.fillStyle = '#423151a8';
  ctx.fillRect(x + w * .39, y + h * .35, w * .22, h * .38);
}

function palm(ctx, x, y, size, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size, size);
  polygon(ctx, color, [-2, 0], [1, -21], [4, -25], [2, 0]);
  for (const a of [-1.2, -.63, .08, .77, 1.36]) {
    ctx.save();
    ctx.translate(3, -24);
    ctx.rotate(a);
    polygon(ctx, color, [0, 0], [-4, -5], [-3, -11], [0, -15], [2, -8]);
    ctx.restore();
  }
  ctx.restore();
}

function balloon(ctx, x, y, size, color) {
  ellipse(ctx, color, x, y, size, size * 1.18);
  ellipse(ctx, '#fff2c34f', x - size * .29, y - size * .17, size * .25, size * .77);
  polygon(ctx, color, [x - size * .59, y + size * .90], [x + size * .59, y + size * .90], [x + 1, y + size * 1.62], [x - 1, y + size * 1.62]);
  ctx.fillStyle = '#4b365c';
  ctx.fillRect(x - 1.2, y + size * 1.62, 2.4, 1.6);
}

const landmarks = {
  fuji(ctx) {
    peak(ctx, 62, 24, 57, '#635a9f', '#fff1e1');
    ridge(ctx, '#292650', [[0, 68], [22, 71], [45, 74], [77, 72], [102, 68], [120, 69]]);
    for (let i = 0; i < 14; i++) ellipse(ctx, i % 2 ? '#fcb3c2' : '#db7fa7', 4 + (i * 13) % 28, 19 + (i * 11) % 25, 4, 2.6);
    polygon(ctx, '#3a294c', [0, 19], [25, 35], [9, 32], [0, 28]);
  },
  coast(ctx) {
    ridge(ctx, '#39747f', [[0, 45], [28, 53], [54, 76], [0, 81]]);
    ridge(ctx, '#476a68', [[0, 50], [26, 63], [44, 77], [0, 80]]);
    for (let i = 0; i < 12; i++) {
      house(ctx, 1 + (i * 11) % 36, 48 + (i * 7) % 23, 7, 6 + i % 4, ['#f5b58d', '#ffdda2', '#e38781'][i % 3], '#9d5363');
    }
    polygon(ctx, '#fff2cc', [76, 77], [86, 58], [87, 77]);
    polygon(ctx, '#ffd5a6', [74, 79], [93, 79], [89, 82], [78, 82]);
  },
  paris(ctx) {
    for (let i = 0; i < 15; i++) house(ctx, i * 8, 65 + (i * 7) % 11, 10, 14, i % 2 ? '#9c7899' : '#ab7b98', '#605783');
    polygon(ctx, '#47365b', [60, 22], [62, 39], [66, 59], [74, 76], [68, 76], [62, 67], [56, 67], [50, 76], [44, 76], [53, 59], [58, 39]);
    ctx.fillStyle = '#f9c791';
    ctx.fillRect(53, 59, 14, 1.4);
    ctx.fillRect(56, 50, 8, 1.1);
    ctx.fillRect(58, 65, 3, 1.3);
  },
  atlas(ctx) {
    peak(ctx, 33, 33, 50, '#a15c78', '#ffe3bb');
    peak(ctx, 73, 29, 47, '#a8637c', '#ffead2');
    ridge(ctx, '#cb856e', [[0, 65], [18, 55], [54, 70], [82, 63], [120, 73]]);
    for (let i = 0; i < 6; i++) house(ctx, 43 + i * 9, 72 - i % 3 * 4, 12, 13, '#e1a278', '#a56065');
  },
  arctic(ctx) {
    ctx.lineWidth = 3;
    for (let i = 0; i < 5; i++) {
      ctx.strokeStyle = i % 2 ? '#a0ffe356' : '#6fffcf6e';
      ctx.beginPath();
      ctx.moveTo(0, 20 + i * 3);
      ctx.bezierCurveTo(42, 4 + i * 3, 77, 46 + i * 2, 120, 18 + i * 2);
      ctx.stroke();
    }
    peak(ctx, 27, 43, 45, '#476386', '#b0d4df');
    peak(ctx, 94, 36, 52, '#527994', '#b6d8df');
    ridge(ctx, '#243d69', [[0, 75], [35, 71], [64, 78], [90, 72], [120, 73]]);
  },
  canyon(ctx) {
    ridge(ctx, '#a9566e', [[0, 55], [10, 50], [39, 50], [48, 57], [50, 73], [72, 74], [79, 48], [91, 40], [120, 40]]);
    ridge(ctx, '#763853', [[0, 61], [33, 62], [48, 76], [64, 82], [83, 69], [88, 56], [120, 55]]);
    polygon(ctx, '#febf90', [61, 75], [74, 75], [57, 85], [67, 96], [45, 96], [38, 85]);
  },
  cairo(ctx) {
    peak(ctx, 46, 35, 45, '#e7ad78');
    peak(ctx, 86, 48, 34, '#e0a470');
    ridge(ctx, '#d9926c', [[0, 75], [32, 71], [66, 78], [93, 76], [120, 79]]);
    palm(ctx, 103, 85, .65, '#63475b');
  },
  bali(ctx) {
    peak(ctx, 69, 38, 56, '#5f8392');
    ridge(ctx, '#4f8879', [[0, 61], [31, 53], [52, 63], [77, 63], [120, 78]]);
    ridge(ctx, '#2b6167', [[0, 78], [39, 74], [80, 69], [120, 80]]);
    for (let i = 0; i < 4; i++) {
      const y = 74 - 8 * i;
      const w = 18 - 3 * i;
      polygon(ctx, '#30384f', [61 - w, y], [61 - w * .42, y - 4], [61, y - 11], [61 + w * .42, y - 4], [61 + w, y]);
    }
    palm(ctx, 16, 86, 1.05, '#1c505c');
    palm(ctx, 104, 89, .89, '#1c505c');
  },
  rio(ctx) {
    ridge(ctx, '#508883', [[0, 58], [16, 52], [34, 61], [64, 77], [73, 76], [84, 48], [90, 43], [100, 45], [112, 59], [120, 62]]);
    ridge(ctx, '#356a71', [[0, 65], [25, 66], [46, 77], [87, 82], [120, 71]]);
    polygon(ctx, '#f1bd92', [0, 83], [33, 82], [53, 89], [91, 93], [0, 96]);
    palm(ctx, 20, 93, .84, '#244959');
    palm(ctx, 6, 95, .59, '#244959');
  },
  cap(ctx) {
    for (let i = 0; i < 9; i++) {
      const x = i * 15 + 1;
      const y = 58 + (i * 13) % 19;
      polygon(ctx, i % 2 ? '#b77b8a' : '#d3948b', [x - 7, 89], [x - 2, y + 7], [x + 2, y], [x + 6, y + 11], [x + 10, 91]);
    }
    balloon(ctx, 37, 30, 8, '#fa987e');
    balloon(ctx, 77, 34, 5, '#ffd687');
    balloon(ctx, 57, 46, 3.5, '#efc096');
  },
  alps(ctx) {
    peak(ctx, 33, 37, 47, '#7898b9', '#deebeb');
    peak(ctx, 72, 21, 51, '#546993', '#f0f6ef');
    peak(ctx, 112, 34, 44, '#6684a8', '#f0f6ef');
    ridge(ctx, '#394b70', [[0, 70], [32, 67], [65, 77], [94, 69], [120, 74]]);
    for (let i = 0; i < 9; i++) {
      const x = i * 14;
      const y = 82 - (i * 7) % 10;
      polygon(ctx, '#263b5a', [x - 4, y], [x, y - 13], [x + 4, y]);
    }
  },
  venice(ctx) {
    for (let i = 0; i < 10; i++) {
      const x = i * 13;
      const y = 56 - (i * 9) % 16;
      house(ctx, x, y, 14, 75 - y, ['#de9c9a', '#f7bb98', '#b87b98'][i % 3], '#78618d');
    }
    ellipse(ctx, '#ac779d', 63, 42, 10, 9);
    ctx.fillStyle = '#c38aa2';
    ctx.fillRect(53, 42, 20, 19);
    polygon(ctx, '#282e58', [45, 84], [52, 87], [78, 87], [87, 81], [84, 89], [52, 90]);
  },
};

export function makeIllustration(scene) {
  const canvas = document.createElement('canvas');
  canvas.width = 360;
  canvas.height = 288;
  const ctx = canvas.getContext('2d');
  ctx.scale(3, 3);
  const [, sky, horizon, distant, ground, sun] = SCENES[scene];
  ctx.fillStyle = gradient(ctx, 0, 0, 0, 78, sky, horizon);
  ctx.fillRect(0, 0, 120, 96);
  ellipse(ctx, '#ffe1b22c', 83, 33, 16);
  ellipse(ctx, sun, 83, 33, 10);
  for (let i = 0; i < 7; i++) {
    const x = (i * 29 + 9) % 130;
    const y = 17 + (i * 17) % 27;
    ellipse(ctx, '#fff2d334', x, y, 5 + i % 4 * 3, .55 + i % 3 * .63);
  }
  ridge(ctx, distant, [[0, 54], [18, 53], [38, 60], [53, 52], [72, 57], [99, 47], [120, 56]]);
  ctx.fillStyle = gradient(ctx, 0, 62, 0, 96, ground, sky);
  ctx.fillRect(0, 62, 120, 34);
  for (let i = 0; i < 20; i++) {
    const y = 64 + (i * 11) % 32;
    ellipse(ctx, i % 2 ? '#ffd8ab3b' : '#ffe6bd66', (i * 31 + 16) % 125, y, 2 + (y - 61) * .24, .42);
  }
  landmarks[scene](ctx);
  for (let i = 0; i < 800; i++) {
    const x = (i * 1597 % 3583) / 30;
    const y = (i * 1153 % 2879) / 30;
    ctx.fillStyle = i % 2 ? '#ffefd325' : '#21152d23';
    ctx.fillRect(x, y, .27, .27);
  }
  return canvas;
}

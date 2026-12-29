const pastries = ['croissant', 'espresso', 'tart', 'sushi', 'burger', 'icecream'];

function oval(ctx, x, y, rx, ry, fill, rotation = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, rotation, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
}

function path(ctx, data, fill, outline, width = 1.35) {
  const shape = new Path2D(data);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill(shape);
  }
  if (outline) {
    ctx.strokeStyle = outline;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke(shape);
  }
}

function glaze(ctx, top, bottom, from = 10, to = 56) {
  const gradient = ctx.createLinearGradient(0, from, 0, to);
  gradient.addColorStop(0, top);
  gradient.addColorStop(1, bottom);
  return gradient;
}

const drawings = {
  croissant(ctx) {
    path(ctx, 'M7 35Q6 24 18 20Q22 10 32 12Q42 9 48 20Q59 23 58 37Q57 47 48 51L42 53Q39 53 42 48Q48 43 43 38Q32 46 21 38Q15 43 22 48Q26 54 19 52Q8 49 7 35Z',
      glaze(ctx, '#ffd47b', '#bc5a25'), '#7a381e', 1.7);
    path(ctx, 'M13 29Q13 26 19 24Q17 33 22 38Q16 41 16 46Q9 41 13 29Z', '#e68a38');
    path(ctx, 'M44 23Q54 25 54 35Q55 42 47 46Q49 40 43 37Z', '#e48a35');
    path(ctx, 'M20 20Q21 16 26 15Q31 21 28 28Q25 34 24 39Q19 36 18 31Q16 25 20 20Z',
      glaze(ctx, '#ffdb83', '#e88b32'), '#b85d25');
    path(ctx, 'M38 15Q45 15 48 23Q51 31 43 39Q40 41 37 41Q41 33 38 15Z',
      glaze(ctx, '#ffdb83', '#e88b32'), '#b85d25');
    path(ctx, 'M26 14Q32 10 38 14Q43 20 41 32L38 42Q32 45 25 40L23 30Q22 20 26 14Z',
      glaze(ctx, '#ffe395', '#ec8c32'), '#b85d25');
    path(ctx, 'M26 19Q30 15 36 16M22 22Q20 27 21 30M44 22Q47 26 46 29', null, '#fff2bc', 2);
    path(ctx, 'M27 36Q31 38 36 36M11 34L13 37M49 39L52 35', null, '#a44923', 1.1);
  },
  espresso(ctx) {
    oval(ctx, 31, 49, 25, 7, '#7f3f33');
    oval(ctx, 31, 47, 25, 7, '#f0ae79');
    oval(ctx, 31, 46, 17, 4, '#b66c58');
    path(ctx, 'M44 24C63 18 64 37 49 41H43V35H49C57 34 57 27 50 29L45 31Z',
      '#e48d65', '#78392b', 1.5);
    path(ctx, 'M10 24Q9 44 24 48H37Q51 44 51 24Z',
      glaze(ctx, '#fba683', '#b94f3e', 24, 48), '#78392b', 1.7);
    path(ctx, 'M15 30Q15 39 21 42', null, '#ffcdac', 2.1);
    oval(ctx, 30.5, 24, 20.5, 9, '#7a392a');
    oval(ctx, 30.5, 24, 19, 7.4, '#ffe0ad');
    oval(ctx, 30.5, 24, 16, 5.8, '#9c4b2b');
    oval(ctx, 30, 24.4, 12.9, 4.6, '#c47b43');
    path(ctx, 'M30 28Q20 24 25 22Q28 21 30 23Q33 20 36 22Q41 24 30 28Z', '#ffe7b7');
    path(ctx, 'M25 15Q22 11 27 8M35 14Q31 11 36 6', null, '#fff3d1', 1.6);
  },
  tart(ctx) {
    path(ctx, 'M8 32Q9 24 32 23Q55 23 57 32L52 47Q49 55 32 55Q13 55 11 47Z',
      glaze(ctx, '#ffd184', '#cc6b37', 28, 55), '#8e3e2c', 1.6);
    for (let i = 12; i <= 54; i += 6) {
      path(ctx, `M${i} 37Q${i + (32 - i) / 12} 44 ${i + (32 - i) / 6} 50`, null, '#a04c32', 1);
    }
    oval(ctx, 32.5, 33, 23, 10, '#ffd99a');
    oval(ctx, 32, 32, 20.3, 7.5, '#aa3653');
    const berries = [[19, 30, 7, '#f86e82'], [26, 22, 8, '#e4496b'], [36, 21, 8, '#fb8191'],
      [45, 28, 7, '#d0375c'], [30, 32, 7, '#ee5476'], [39, 33, 6.5, '#fd8193']];
    for (const [x, y, r, color] of berries) {
      oval(ctx, x, y, r + .7, r + .4, '#902d4c');
      oval(ctx, x, y - .6, r, r - .6, color);
      oval(ctx, x - 2, y - 2.4, 2.1, 1.1, '#ffb6ad', -.45);
      oval(ctx, x + 2.4, y + 1.6, .8, .8, '#a63154');
    }
    path(ctx, 'M32 19Q27 14 22 14Q25 21 32 21Q38 18 40 12Q34 13 32 19Z', '#7db363', '#466535', 1);
  },
  sushi(ctx) {
    path(ctx, 'M10 27L11 45Q11 54 31 55Q51 55 54 45L54 26Z',
      glaze(ctx, '#497850', '#193c34', 23, 53), '#1c392c', 1.6);
    path(ctx, 'M14 35L15 44Q17 48 21 48M46 36L44 48M50 34L49 44', null, '#80a975', 1.55);
    oval(ctx, 32, 26, 22.4, 15, '#1f4d3d');
    oval(ctx, 32, 25.4, 19.5, 12.1, '#fff0ce');
    for (const [x, y] of [[18, 23], [21, 29], [24, 18], [41, 19], [44, 26], [37, 33], [27, 33], [19, 26], [40, 31]]) {
      oval(ctx, x, y, 1.5, .65, '#d8bf94', -.3);
    }
    path(ctx, 'M23 24Q27 18 33 20L35 28L28 32Q24 30 23 24Z', '#ef8959', '#c75c46', .8);
    path(ctx, 'M27 23L32 25M25 26L30 28', null, '#ffc99b', 1.25);
    path(ctx, 'M34 20L40 21L42 26L36 31L33 27Z', '#94c268', '#61854a', .9);
    path(ctx, 'M34 23L39 24L36 28Z', '#517752');
  },
  burger(ctx) {
    path(ctx, 'M9 43Q9 55 22 56H43Q54 55 55 44Z', glaze(ctx, '#ffca6f', '#c47233', 43, 57), '#7e3b25', 1.65);
    path(ctx, 'M9 40Q10 35 20 36H46Q56 36 56 42Q56 48 47 48H18Q8 48 9 40Z',
      glaze(ctx, '#9f5337', '#623627', 39, 48), '#60302a');
    path(ctx, 'M9 34H55L51 41L42 39L36 46L29 39L20 41Z', '#ffcd59', '#c98034', 1);
    path(ctx, 'M10 31Q29 29 55 31L55 36Q38 40 10 36Z', '#e76047', '#a13d32', 1);
    path(ctx, 'M9 27Q22 23 53 25L57 33Q53 37 47 33Q42 37 36 34Q30 38 24 33Q19 37 14 34Q6 36 8 31Z',
      '#72a258', '#487248', 1.1);
    path(ctx, 'M8 28Q9 11 25 9Q42 5 51 18Q58 25 55 29Q51 33 16 31Q8 31 8 28Z',
      glaze(ctx, '#ffd484', '#e18b3d', 9, 34), '#894227', 1.65);
    path(ctx, 'M14 22Q16 16 23 15', null, '#ffe7ab', 2);
    for (const [x, y, angle] of [[24, 18, -.6], [31, 13, .2], [38, 17, .5], [44, 21, .6], [29, 23, -.6], [36, 23, -.2], [18, 24, -.45]]) {
      oval(ctx, x, y, 1.8, .75, '#fff0b9', angle);
    }
  },
  icecream(ctx) {
    path(ctx, 'M17 34L29 57Q32 62 35 57L48 34Z',
      glaze(ctx, '#ffc575', '#c77844', 31, 60), '#914d37', 1.6);
    ctx.save();
    ctx.clip(new Path2D('M18 35L31 58H34L47 35Z'));
    for (let i = 16; i <= 44; i += 6) {
      path(ctx, `M${i} 34L${i + 20} 56M${i} 34L${i - 20} 56`, null, '#a35d42', .85);
    }
    ctx.restore();
    path(ctx, 'M13 31Q10 26 16 22Q17 10 30 9Q42 6 47 18Q52 21 51 26Q57 30 51 35Q46 38 42 35Q39 40 34 36Q28 41 23 36Q11 40 13 31Z',
      glaze(ctx, '#fff3eb', '#ea9abb', 8, 39), '#96547d', 1.6);
    path(ctx, 'M18 26Q26 20 35 25Q44 29 48 24M15 31Q19 32 22 30M22 18Q25 13 30 14', null, '#fff5e3', 1.8);
    oval(ctx, 34, 10, 5.5, 5.5, '#a43d5d');
    oval(ctx, 33, 9, 4.5, 4.1, '#eb6b83');
    oval(ctx, 31.5, 8, 1.5, .7, '#ffd0bf', -.5);
    path(ctx, 'M35 7Q36 3 40 3', null, '#7f6139', 1.4);
    path(ctx, 'M21 27L24 28M37 30L40 31M43 19L45 20', null, '#b9699a', 1.2);
  },
  rocket(ctx) {
    path(ctx, 'M22 36Q12 37 12 48L25 45M37 36Q48 36 48 47L36 44', '#ef9962', '#834c32', 1.9);
    path(ctx, 'M24 45Q20 51 30 60Q43 51 36 45Z', '#fbab50', '#9b542c', 1.35);
    path(ctx, 'M28 47Q26 51 31 55Q36 51 33 47Z', '#fff0a3');
    path(ctx, 'M22 43Q17 28 31 10Q45 24 40 43Q31 49 22 43Z',
      glaze(ctx, '#fbf6d9', '#70beaa'), '#315d50', 1.8);
    path(ctx, 'M22 24Q25 16 31 10Q37 16 40 24Q31 27 22 24Z', '#db6656', '#8a493b', 1.1);
    path(ctx, 'M28 42L28 30Q30 26 33 30L34 42M25 37Q24 29 31 28Q39 30 37 37L33 42H29Z', null, '#396d60', 1.1);
    path(ctx, 'M26 26L25 30', null, '#fffbe1', 1.7);
  },
  bomb(ctx) {
    path(ctx, 'M40 25Q41 12 51 14Q55 16 54 20', null, '#713f2b', 3.2);
    path(ctx, 'M47 13L46 8M54 12L58 8M57 17L62 16M56 22L61 25', null, '#fae18f', 2.1);
    path(ctx, 'M36 23L39 18L47 21L46 28Z', '#c4814e', '#6b3d30', 1.4);
    oval(ctx, 30, 37, 21, 19.5, '#73372e');
    oval(ctx, 30, 36, 19.5, 18, glaze(ctx, '#fa9b6c', '#ad423a', 21, 55));
    path(ctx, 'M15 37Q15 28 23 25', null, '#ffd6a0', 2.7);
    path(ctx, 'M19 36H41V45H19Z', '#ffc977', '#984335', 1.5);
    path(ctx, 'M24 41H28M32 41H36', null, '#ab5135', 1.7);
    path(ctx, 'M19 49Q29 55 41 48', null, '#862f30', 1.1);
  },
  rainbow(ctx) {
    const colors = ['#e77284', '#f6b96b', '#ffe49b', '#8fc8a2', '#9ab7e6', '#b790d7'];
    ctx.lineWidth = 4.5;
    for (let i = 0; i < colors.length; i++) {
      ctx.beginPath();
      ctx.arc(32, 39, 22 - i * 3.25, Math.PI, Math.PI * 2);
      ctx.strokeStyle = colors[i];
      ctx.stroke();
    }
    path(ctx, 'M11 43Q4 43 5 37Q5 32 11 33Q10 27 17 27Q22 25 26 32Q32 30 34 35Q37 28 43 31Q47 24 53 30Q58 31 57 36Q62 38 59 43Q57 47 49 46H18Q13 47 11 43Z',
      glaze(ctx, '#fff6d9', '#dfbce2', 27, 47), '#87588f', 1.55);
    path(ctx, 'M15 43L17 53Q32 57 49 52L51 44Q33 47 15 43Z',
      glaze(ctx, '#f9e8e0', '#bc8dd1', 42, 57), '#87588f', 1.5);
    path(ctx, 'M21 49Q32 51 43 49M13 37L16 35M45 35L48 33', null, '#fff5df', 1.65);
  },
};

export function makeArt() {
  const sprites = new Map();
  for (const [name, draw] of Object.entries(drawings)) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 192;
    const ctx = canvas.getContext('2d');
    ctx.scale(3, 3);
    oval(ctx, 32, 54, 25, 5, 'rgba(77, 35, 22, .14)');
    draw(ctx);
    sprites.set(name, canvas);
  }
  return (ctx, key, x, y, size) => {
    const sprite = sprites.get(pastries[key] || key);
    if (sprite) ctx.drawImage(sprite, x - size / 2, y - size / 2, size, size);
  };
}

import { FISH, SURFACE, WIDTH, clamp } from './config.js';

const TAU = Math.PI * 2;
const art = new Image();
art.src = './assets/bg.jpg';

export function createRenderer(canvas, reducedMotion) {
  const c = canvas.getContext('2d');
  const particles = [];
  const labels = [];
  let height = 768;
  let camera = 0;
  let impact = 0;
  let clock = 0;

  function resize() {
    const bounds = canvas.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const scale = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(bounds.width * scale);
    canvas.height = Math.round(bounds.height * scale);
    height = WIDTH * bounds.height / bounds.width;
  }

  function linear(x, y, x2, y2, ...colors) {
    const paint = c.createLinearGradient(x, y, x2, y2);
    colors.forEach((color, i) => paint.addColorStop(i / (colors.length - 1), color));
    return paint;
  }

  function ellipse(x, y, rx, ry, paint, rotation = 0) {
    c.beginPath();
    c.ellipse(x, y, rx, ry, rotation, 0, TAU);
    c.fillStyle = paint;
    c.fill();
  }

  function shape(paint, draw) {
    c.beginPath();
    draw(c);
    c.closePath();
    c.fillStyle = paint;
    c.fill();
  }

  function stroke(paint, width, draw) {
    c.beginPath();
    draw(c);
    c.strokeStyle = paint;
    c.lineWidth = width;
    c.stroke();
  }

  function pill(x, y, w, h, radius, fill) {
    shape(fill, p => p.roundRect(x, y, w, h, radius));
  }

  function cloud(x, y, scale) {
    c.save();
    c.translate(x, y);
    c.scale(scale, scale);
    c.globalAlpha = 0.72;
    ellipse(0, 0, 33, 8, '#fff6df');
    ellipse(-13, -4, 14, 9, '#fff6df');
    ellipse(8, -10, 17, 15, '#fff6df');
    ellipse(31, 0, 18, 6, '#fff6df');
    c.restore();
  }

  function sky(surface) {
    c.fillStyle = linear(0, Math.min(surface - SURFACE, 0), 0, surface + 10, '#65bdcf', '#b4e6dd', '#ffdfaa');
    c.fillRect(0, 0, WIDTH, surface + 12);
    c.save();
    c.translate(0, surface - SURFACE);
    const sun = c.createRadialGradient(337, 65, 14, 337, 65, 85);
    sun.addColorStop(0, '#fff3b8');
    sun.addColorStop(0.26, '#ffeda3');
    sun.addColorStop(1, '#ffdda000');
    ellipse(337, 65, 86, 86, sun);
    ellipse(337, 65, 31, 31, '#fff0b9');
    cloud(70 + Math.sin(clock * 0.15) * 12, 97, 1.1);
    cloud(273 + Math.sin(clock * 0.12) * 14, 118, 0.68);
    shape('#84beb0', p => {
      p.moveTo(0, 172); p.quadraticCurveTo(33, 147, 67, 181); p.quadraticCurveTo(103, 195, 143, 206);
      p.lineTo(0, 226);
    });
    shape('#5e9f9a', p => {
      p.moveTo(0, 189); p.quadraticCurveTo(39, 185, 65, 205); p.quadraticCurveTo(115, 213, 147, 219);
      p.lineTo(0, 225);
    });
    shape('#91bdb0', p => {
      p.moveTo(315, 220); p.quadraticCurveTo(364, 199, 385, 181); p.quadraticCurveTo(403, 162, 432, 174);
      p.lineTo(432, 230);
    });
    for (let i = 0; i < 4; i++) {
      const x = 323 + i * 17 + Math.sin(clock * 0.5 + i) * 8;
      const y = 117 + i * 6;
      stroke('#548c91', 1.4, p => {
        p.moveTo(x - 5, y); p.quadraticCurveTo(x - 1, y - 3, x, y + 1); p.quadraticCurveTo(x + 2, y - 3, x + 6, y - 1);
      });
    }
    c.restore();
  }

  function ocean(surface, tint) {
    const top = Math.max(0, surface);
    c.save();
    c.beginPath();
    c.moveTo(0, surface);
    for (let x = 0; x <= WIDTH; x += 8) c.lineTo(x, surface + Math.sin(x / 30 + clock * 1.65) * 3);
    c.lineTo(WIDTH, height + 16);
    c.lineTo(0, height + 16);
    c.closePath();
    c.clip();
    c.fillStyle = linear(0, top, 0, height + 8, '#26a7ad', '#146882', '#06374e');
    c.fillRect(-12, top - 7, WIDTH + 24, height + 20);
    if (art.complete && art.naturalWidth) {
      const area = height - top + 18;
      const scale = Math.max(WIDTH / art.naturalWidth, area / art.naturalHeight) * 1.08;
      const w = art.naturalWidth * scale;
      const h = art.naturalHeight * scale;
      const drift = clamp(camera / 1200, 0, 1);
      c.drawImage(art, (WIDTH - w) / 2, top - 9 + (area - h) * (0.24 + drift * 0.71), w, h);
    }
    const darkness = Math.round(clamp(camera / 1350, 0, 0.6) * 100);
    c.fillStyle = linear(0, top, 0, height, `rgba(10,52,87,${darkness / 100})`, 'rgba(7,47,75,.08)', `rgba(1,26,52,${0.53 + darkness / 160})`);
    c.fillRect(0, top - 7, WIDTH, height + 15);

    if (camera < 580) {
      c.globalCompositeOperation = 'screen';
      c.globalAlpha = (1 - camera / 580) * 0.15;
      for (let i = 0; i < 5; i++) {
        const start = 138 + i * 69 + Math.sin(clock * 0.54 + i) * 14;
        shape(linear(0, top, 0, top + 465, tint, '#74eacf00'), p => {
          p.moveTo(start, top - 4); p.lineTo(start + 13, top - 4);
          p.lineTo(start - 78, top + 474); p.lineTo(start - 161, top + 474);
        });
      }
      c.globalCompositeOperation = 'source-over';
    }
    for (let i = 0; i < 31; i++) {
      const range = height - top + 27;
      const y = top + ((i * 71 - clock * (9 + i % 4) - camera * 0.3) % range + range) % range;
      const x = (i * 79 + 40) % WIDTH + Math.sin(clock + i) * 9;
      c.globalAlpha = 0.12 + (i % 4) * 0.07;
      const r = 0.8 + i % 4 * 0.62;
      stroke('#cdfff5', 0.8, p => p.arc(x, y, r, 0, TAU));
      ellipse(x - r / 3, y - r / 3, 0.65, 0.65, '#ffffff');
    }
    c.restore();

    if (surface > -8) {
      stroke('#d2fff0c7', 2, p => {
        p.moveTo(0, surface);
        for (let x = 0; x <= WIDTH; x += 4) p.lineTo(x, surface + Math.sin(x / 30 + clock * 1.65) * 3);
      });
      for (let i = 0; i < 8; i++) {
        const x = (i * 97 + clock * 10) % (WIDTH + 60) - 30;
        ellipse(x, surface + 8 + i % 3 * 4, 13 + (i % 5) * 6, 1.2, '#c9fff070');
      }
    }
  }

  function cat() {
    const fur = linear(0, -125, 0, -38, '#fff3cf', '#ffc46e', '#d77846');
    ellipse(-9, -40, 42, 33, fur, -0.08);
    shape(fur, p => {
      p.moveTo(-51, -86); p.quadraticCurveTo(-55, -118, -42, -130);
      p.quadraticCurveTo(-29, -132, -13, -110); p.quadraticCurveTo(2, -114, 14, -110);
      p.quadraticCurveTo(35, -135, 44, -126); p.quadraticCurveTo(51, -115, 44, -83);
      p.bezierCurveTo(61, -51, 11, -42, -8, -44); p.bezierCurveTo(-42, -44, -62, -62, -51, -86);
    });
    shape('#ed8f82', p => { p.moveTo(-45, -94); p.quadraticCurveTo(-47, -113, -41, -120); p.quadraticCurveTo(-32, -122, -23, -107); });
    shape('#ed8f82', p => { p.moveTo(23, -105); p.quadraticCurveTo(38, -123, 40, -116); p.lineTo(38, -94); });
    ellipse(-10, -65, 31, 17, '#fff0cf');
    ellipse(-35, -72, 8, 4, '#f39182');
    ellipse(31, -72, 7, 4, '#f39182');
    const blink = reducedMotion ? 1 : Math.sin(clock * 1.34 + 2.5) > 0.985 ? 0.15 : 1;
    for (const x of [-23, 22]) {
      ellipse(x, -82, 4.6, 7 * blink, '#2f2832', 0.06);
      if (blink === 1) ellipse(x + 1.1, -84.4, 1.45, 1.65, '#ffffff');
    }
    shape('#bb6164', p => {
      p.moveTo(-5, -75); p.quadraticCurveTo(1, -78, 7, -75); p.quadraticCurveTo(2, -67, -1, -70);
    });
    stroke('#75464a', 1.45, p => {
      p.moveTo(0, -71); p.lineTo(0, -66); p.quadraticCurveTo(-4, -61, -9, -65);
      p.moveTo(0, -66); p.quadraticCurveTo(5, -61, 9, -65);
    });
    stroke('#a86b58', 1.1, p => {
      p.moveTo(-41, -72); p.lineTo(-54, -75); p.moveTo(-42, -68); p.lineTo(-55, -66);
      p.moveTo(38, -72); p.lineTo(51, -75); p.moveTo(39, -68); p.lineTo(52, -66);
    });
    shape('#d65049', p => {
      p.moveTo(-38, -52); p.quadraticCurveTo(-1, -37, 32, -50); p.lineTo(26, -35);
      p.quadraticCurveTo(0, -22, -32, -39); p.lineTo(-50, -30); p.lineTo(-46, -51);
    });
    ellipse(39, -35, 12, 10, fur, -0.45);
    c.save();
    c.translate(-3, -111);
    c.rotate(-0.12);
    ellipse(0, -7, 37, 14, 'rgba(58,39,43,.22)');
    shape(linear(0, -31, 0, 6, '#fff9e6', '#b7d9d0'), p => {
      p.moveTo(-36, 0); p.quadraticCurveTo(-44, -33, 2, -30); p.quadraticCurveTo(42, -29, 34, 2);
    });
    ellipse(0, 0, 40, 8, '#20475a');
    ellipse(0, -12, 7, 7, '#1b596c');
    stroke('#ffdf8b', 1.3, p => {
      p.moveTo(0, -17); p.lineTo(0, -7); p.moveTo(-3, -13); p.lineTo(3, -13);
      p.moveTo(-4, -10); p.quadraticCurveTo(0, -5, 4, -10);
    });
    c.restore();
  }

  function boat(surface) {
    const bob = reducedMotion ? 0 : Math.sin(clock * 1.7) * 3.6;
    const x = 199;
    c.save();
    c.translate(x, surface + bob);
    ellipse(0, 11, 112, 13, '#004c6473');
    stroke('#e3ffed8f', 2, p => {
      p.moveTo(-127, 7); p.quadraticCurveTo(-60, 24, 13, 18); p.quadraticCurveTo(102, 18, 131, 4);
    });
    stroke('#71453d', 5, p => { p.moveTo(-71, -30); p.lineTo(-75, -127); });
    shape(linear(-79, -124, -116, -90, '#ffe88b', '#f19d45'), p => {
      p.moveTo(-75, -126); p.quadraticCurveTo(-92, -122, -116, -119); p.lineTo(-106, -106);
      p.lineTo(-116, -96); p.quadraticCurveTo(-94, -102, -74, -103);
    });
    ellipse(-27, -24, 95, 15, '#754236');
    cat();
    stroke('#694239', 4.2, p => { p.moveTo(35, -28); p.quadraticCurveTo(63, -72, 106, -84); });
    stroke('#ffe1a0', 1.25, p => { p.moveTo(37, -30); p.quadraticCurveTo(64, -72, 106, -84); });
    ellipse(48, -42, 7, 7, '#b36f43');
    ellipse(48, -43, 3, 3, '#f7d57b');
    shape(linear(0, -27, 0, 15, '#f9b767', '#b9653b', '#874238'), p => {
      p.moveTo(-117, -28); p.quadraticCurveTo(-13, -10, 122, -29);
      p.quadraticCurveTo(104, 18, 49, 17); p.lineTo(-61, 17); p.quadraticCurveTo(-97, 14, -117, -28);
    });
    stroke('#7b413861', 1.6, p => {
      p.moveTo(-102, -5); p.quadraticCurveTo(3, 8, 108, -7);
      p.moveTo(-90, 6); p.quadraticCurveTo(-3, 18, 95, 4);
    });
    stroke('#ffce7d', 5.5, p => { p.moveTo(-117, -27); p.quadraticCurveTo(-13, -11, 122, -28); });
    for (const pin of [-89, -65, 64, 89]) ellipse(pin, -9, 2.1, 2.1, '#7c4d41');
    ellipse(-3, -3, 16, 15, '#f9d6a7');
    ellipse(-3, -3, 12.6, 12, '#317881');
    ellipse(-3, -3, 10, 9, '#225365');
    stroke('#ace0d7', 1.5, p => p.arc(-3, -2, 7, 3.5, 5.2));
    c.restore();
    return { x: x + 106, y: surface - 84 + bob };
  }

  function fishArt(x, y, fish, size, dir, wave) {
    const long = fish.shape === 'slender' ? 1.15 : 1;
    const tall = fish.shape === 'angel' ? 0.76 : fish.shape === 'slender' ? 0.51 : 0.67;
    c.save();
    c.translate(x, y);
    c.scale(dir * size, size);
    c.rotate(Math.sin(clock * 3.1 + wave) * 0.09);
    if (fish.rare) {
      const glow = c.createRadialGradient(0, 0, 0.3, 0, 0, 1.64);
      glow.addColorStop(0, fish.light + '75'); glow.addColorStop(1, fish.light + '00');
      ellipse(0, 0, 1.64, 1.64, glow);
      const angle = clock * 1.1 + wave;
      ellipse(Math.cos(angle) * 1.29, Math.sin(angle) * 1.02, 0.055, 0.09, '#fff3cb');
    }
    ellipse(-0.06, 0.28, 1.05, tall * 0.85, '#022c4a67');
    const flick = Math.cos(clock * 10 + wave) * 0.17;
    shape(linear(-0.8, -0.65, -1.2, 0.7, fish.light, fish.dark), p => {
      p.moveTo(-0.65, 0); p.quadraticCurveTo(-0.93, -0.32, -1.5 + flick, -0.48);
      p.quadraticCurveTo(-1.25 + flick, 0, -1.47 + flick, 0.49); p.quadraticCurveTo(-0.94, 0.4, -0.65, 0.11);
    });
    const crown = fish.shape === 'angel' ? 1.19 : 0.76;
    shape(linear(0, -1, 0, 0, fish.light, fish.dark), p => {
      p.moveTo(-0.68, -0.28); p.quadraticCurveTo(-0.66, -crown, 0.15, -crown);
      p.quadraticCurveTo(0.07, -0.67, 0.56, -0.31);
      p.moveTo(-0.7, 0.29); p.quadraticCurveTo(-0.26, crown, 0.19, tall);
      p.lineTo(0.35, 0.29);
    });
    c.save();
    c.beginPath();
    c.ellipse(0, 0, long, tall, 0, 0, TAU);
    c.clip();
    ellipse(0, 0, long, tall, linear(0, -tall, 0, tall, fish.light, fish.body, fish.dark));
    if (fish.shape === 'banded') {
      for (const cx of [-0.48, 0.17]) {
        stroke(fish.dark, 0.26, p => { p.moveTo(cx - 0.16, -0.8); p.quadraticCurveTo(cx + 0.31, -0.03, cx, 0.76); });
        stroke('#fff3de', 0.17, p => { p.moveTo(cx - 0.16, -0.8); p.quadraticCurveTo(cx + 0.31, -0.03, cx, 0.76); });
      }
    } else {
      stroke('#ffffff73', 0.065, p => { p.moveTo(-0.7, -0.13); p.quadraticCurveTo(-0.07, -0.38, 0.47, -0.24); });
      ellipse(-0.23, 0.18, 0.31, 0.1, fish.dark + '94', -0.32);
    }
    ellipse(0.52, -0.12, 0.188, 0.206, '#fff0cb');
    ellipse(0.56, -0.1, 0.131, 0.147, '#18334e');
    ellipse(0.6, -0.155, 0.043, 0.045, '#ffffff');
    ellipse(0.75, 0.23, 0.075, 0.034, fish.dark, -0.25);
    ellipse(0.03, -tall * 0.64, 0.36, 0.065, '#ffffff79', -0.07);
    c.restore();
    c.restore();
  }

  function jellies(game, surface) {
    for (const jelly of game.state.jellies) {
      const { x, depth } = game.jellyPosition(jelly);
      const y = surface + depth;
      if (y < -42 || y > height + 42) continue;
      c.save();
      c.globalAlpha = jelly.touched ? 0.34 : 0.85;
      for (let line = -2; line <= 2; line++) {
        const sx = x + line * 6;
        stroke('#f4a8ed', 1.6, p => {
          p.moveTo(sx, y); p.bezierCurveTo(sx + 11, y + 11, sx - 8, y + 14, sx + Math.sin(clock * 4 + line) * 6, y + 26);
        });
      }
      shape(linear(x, y - 22, x, y + 7, '#ffe0f9', '#eba1dc', '#8b72cc'), p => {
        p.moveTo(x - 21, y + 2); p.bezierCurveTo(x - 19, y - 24, x + 17, y - 31, x + 21, y + 2);
        p.quadraticCurveTo(x + 18, y + 10, x - 21, y + 2);
      });
      ellipse(x - 6, y - 11, 7, 2.4, '#fff4fb9c', -0.27);
      ellipse(x + 2, y + 1, 12, 2.5, '#9c62a38e');
      c.restore();
    }
  }

  function tackle(game, surface, rod) {
    const { hook, mode, cargo, immune } = game.state;
    const idle = mode === 'idle' || mode === 'landing';
    const y = idle ? surface + hook.depth + 6 + Math.sin(clock * 2.2) * 2 : surface + hook.depth;
    const x = idle ? rod.x : hook.x;
    stroke('#012c497a', 3.3, p => { p.moveTo(rod.x + 1, rod.y); p.quadraticCurveTo(rod.x + 12, (y + rod.y) / 2, x + 1, y); });
    stroke('#fff4c6da', 1.35, p => { p.moveTo(rod.x, rod.y); p.quadraticCurveTo(rod.x + 11, (y + rod.y) / 2, x, y); });
    if (y < -20 || y > height + 25) return;
    if (mode === 'reeling') {
      c.save();
      c.globalAlpha = immune ? 0.48 : 1;
      for (let i = 0; i < cargo.length; i++) {
        const side = i % 2 ? 1 : -1;
        const item = cargo[i];
        const bx = x + side * (20 + Math.floor(i / 2) * 8) + Math.sin(clock * 4 + i) * 3;
        const by = y + 13 + Math.floor(i / 2) * 15;
        fishArt(bx, by, FISH[item.kind], item.size * 0.65, -side, item.wave);
      }
      c.restore();
      canvasFocus(x, y, game.state.cargo.length >= game.stage().capacity);
    }
    if (idle) {
      ellipse(x, y - 3, 5.5, 8, '#fff0bd');
      shape('#ef745e', p => { p.moveTo(x - 5.5, y - 2); p.quadraticCurveTo(x, y + 13, x + 5.5, y - 2); });
    } else {
      ellipse(x, y, 4.7, 4.7, '#fff0af');
      stroke('#02374b', 5, p => { p.moveTo(x, y + 3); p.lineTo(x, y + 11); p.bezierCurveTo(x, y + 22, x + 15, y + 19, x + 13, y + 9); });
      stroke('#f9e1a3', 2.6, p => { p.moveTo(x, y + 3); p.lineTo(x, y + 11); p.bezierCurveTo(x, y + 22, x + 15, y + 19, x + 13, y + 9); });
    }
  }

  function canvasFocus(x, y, full) {
    c.save();
    c.globalAlpha = 0.65 + Math.sin(clock * 6) * 0.15;
    const color = full ? '#ffd087' : '#baffeb';
    stroke(color, 1.8, p => {
      for (const side of [-1, 1]) {
        p.moveTo(x + side * 25, y - 8); p.lineTo(x + side * 31, y);
        p.lineTo(x + side * 25, y + 8);
      }
    });
    c.restore();
  }

  function react(event) {
    if (event.type === 'phase' && event.fresh) {
      particles.length = labels.length = 0;
      impact = 0;
    }
    if (!['cast', 'reel', 'catch', 'land', 'sting'].includes(event.type)) return;
    const { type, x, depth, species } = event;
    const color = species?.light ?? (type === 'sting' ? '#f3a7ec' : '#dbfff1');
    const count = reducedMotion ? 3 : type === 'land' ? 22 : type === 'catch' ? 15 : 10;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * TAU;
      const speed = 24 + Math.random() * 108;
      particles.push({ x, y: SURFACE + depth, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 25,
        life: 0.42 + Math.random() * 0.47, size: 1.5 + Math.random() * 3.5, color });
    }
    if (!reducedMotion && (type === 'land' || type === 'sting' || species?.rare)) impact = 1;
    if (type === 'catch') labels.push({
      x: clamp(x, 84, WIDTH - 84), y: SURFACE + depth - 18,
      text: `+${species.value}  ${species.name}`,
      sub: event.combo > 1 ? `${event.combo} FISH ON THE LINE` : species.rare ? 'RARE CATCH' : '',
      color, life: 1.15
    });
    if (type === 'sting' && event.lost) labels.push({ x: clamp(x, 88, WIDTH - 88), y: SURFACE + depth, text: 'Fish slipped away!', color, life: 1.1 });
    if (type === 'land' && event.total > 0) labels.push({ x: clamp(x, 90, WIDTH - 90), y: SURFACE + 83,
      text: `+${event.total} banked`, sub: event.bonus ? `+${event.bonus} COMBO BONUS` : '', color: '#ffdf95', life: 1.15 });
  }

  function effects(dt) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) { particles.splice(i, 1); continue; }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 65 * dt;
      c.globalAlpha = clamp(p.life * 2, 0, 1);
      ellipse(p.x, p.y - camera, p.size, p.size * 0.73, p.color);
    }
    for (let i = labels.length - 1; i >= 0; i--) {
      const label = labels[i];
      label.life -= dt;
      if (label.life <= 0) { labels.splice(i, 1); continue; }
      label.y -= dt * (reducedMotion ? 7 : 42);
      c.globalAlpha = clamp(label.life * 3, 0, 1);
      c.textAlign = 'center';
      c.lineJoin = 'round';
      c.fillStyle = label.color;
      c.strokeStyle = '#07374d';
      c.lineWidth = 4;
      c.font = '800 18px system-ui';
      c.strokeText(label.text, label.x, label.y - camera);
      c.fillText(label.text, label.x, label.y - camera);
      if (label.sub) {
        c.font = '800 10px system-ui';
        c.strokeText(label.sub, label.x, label.y - camera + 16);
        c.fillText(label.sub, label.x, label.y - camera + 16);
      }
    }
    c.globalAlpha = 1;
  }

  function gauge(game) {
    if (game.state.phase !== 'playing' || !['dropping', 'reeling'].includes(game.state.mode)) return;
    const stats = game.stats();
    const y = height * 0.44;
    const length = Math.min(144, height * 0.19);
    const progress = game.state.hook.depth / game.stage().depth;
    pill(WIDTH - 23, y, 12, length, 6, '#052b43b0');
    pill(WIDTH - 19, y + 4, 4, length - 8, 2, '#b6eee858');
    ellipse(WIDTH - 17, y + 5 + progress * (length - 10), 5, 5, '#fff1b2');
    c.font = '800 10px system-ui';
    c.textAlign = 'right';
    c.fillStyle = '#ddfff4';
    c.fillText(`${stats.depth} m`, WIDTH - 10, y + length + 15);
  }

  function render(game, dt) {
    if (!canvas.width || !canvas.height) return;
    if (game.state.phase !== 'paused') clock += dt;
    const { hook, phase } = game.state;
    const target = phase === 'title' ? 0 : Math.max(0, SURFACE + hook.depth - Math.min(height * 0.54, 430));
    if (phase !== 'paused') {
      camera += (target - camera) * Math.min(1, dt * (reducedMotion ? 24 : 9));
      impact = Math.max(0, impact - dt * 3.6);
    }
    const jolt = Math.sin(impact * 35) * impact * 4;
    c.setTransform(canvas.width / WIDTH, 0, 0, canvas.height / height, 0, 0);
    c.fillStyle = '#0b425c';
    c.fillRect(0, 0, WIDTH, height);
    c.save();
    c.translate(jolt, 0);
    const surface = SURFACE - camera;
    if (surface > -12) sky(surface);
    ocean(surface, game.stage().hue);
    for (const fish of game.state.fish) {
      if (fish.caught) continue;
      const y = surface + game.viewDepth(fish);
      if (y > -40 && y < height + 40) fishArt(fish.x, y, FISH[fish.kind], fish.size, fish.dir, fish.wave);
    }
    jellies(game, surface);
    const rod = surface > -28 ? boat(surface) : { x: 305, y: surface - 84 };
    if (phase !== 'title') tackle(game, surface, rod);
    effects(phase === 'paused' ? 0 : dt);
    c.restore();
    gauge(game);
  }

  return { resize, render, react };
}

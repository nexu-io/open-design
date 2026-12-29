import { COLORS, FLOOR, HEIGHT, WIDTH } from './config.js';

const TAU = Math.PI * 2;

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const backdrop = document.createElement('canvas');
  backdrop.width = WIDTH;
  backdrop.height = HEIGHT;
  let g = backdrop.getContext('2d');
  const background = new Image();
  const particles = [];
  const labels = [];
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let shake = 0;
  let last = 0;

  function linear(y, end, ...colors) {
    const gradient = g.createLinearGradient(0, y, 0, end);
    colors.forEach((color, i) => gradient.addColorStop(i / (colors.length - 1), color));
    return gradient;
  }

  function box(x, y, w, h, r, fill) {
    g.beginPath();
    g.roundRect(x, y, w, h, r);
    g.fillStyle = fill;
    g.fill();
  }

  function polygon(points, fill, stroke) {
    g.beginPath();
    g.moveTo(...points[0]);
    for (const point of points.slice(1)) g.lineTo(...point);
    g.closePath();
    g.fillStyle = fill;
    g.fill();
    if (stroke) {
      g.strokeStyle = stroke;
      g.stroke();
    }
  }

  function ring(x, y, radius, color, width = 1) {
    g.beginPath();
    g.arc(x, y, radius, 0, TAU);
    g.strokeStyle = color;
    g.lineWidth = width;
    g.stroke();
    g.lineWidth = 1;
  }

  function glow(x, y, radius, color) {
    const gradient = g.createRadialGradient(x, y, 0, x, y, radius);
    gradient.addColorStop(0, color);
    gradient.addColorStop(1, 'transparent');
    g.fillStyle = gradient;
    g.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  }

  function bake() {
    g = backdrop.getContext('2d');
    g.fillStyle = linear(0, HEIGHT, '#213f44', '#102b38', '#08101b');
    g.fillRect(0, 0, WIDTH, HEIGHT);
    if (background.naturalWidth) {
      const scale = Math.max(WIDTH / background.naturalWidth, HEIGHT / background.naturalHeight);
      const w = background.naturalWidth * scale;
      const h = background.naturalHeight * scale;
      g.globalAlpha = 0.25;
      g.drawImage(background, (WIDTH - w) / 2, (HEIGHT - h) / 2, w, h);
      g.globalAlpha = 1;
    }
    glow(480, 181, 344, '#94d8c34f');
    glow(21, 331, 181, '#db905e55');
    glow(960, 330, 188, '#50c9ed49');

    for (const [x, y, scale] of [[105, 69, .7], [290, 45, .86], [661, 45, .86], [866, 67, .7]]) {
      g.save();
      g.translate(x, y);
      g.scale(scale, scale);
      g.fillStyle = linear(0, 440, '#243f47', '#19353e', '#0d1e2a');
      g.fillRect(-18, 0, 36, 495);
      box(-23, 0, 46, 12, 2, '#4e6461');
      box(-23, 18, 46, 8, 2, '#2c4e54');
      box(-13, 31, 2, 443, 1, '#82b0a727');
      box(11, 31, 5, 443, 1, '#06243170');
      for (let joint = 60; joint < 470; joint += 70) box(-18, joint, 36, 2, 1, '#0a2938a0');
      g.restore();
    }

    for (const [x, tint] of [[60, '#ffc57c'], [900, '#86e3ff']]) {
      g.fillStyle = '#112a34';
      g.fillRect(x - 42, 82, 84, 372);
      g.beginPath();
      g.ellipse(x, 272, 35, 144, 0, 0, TAU);
      g.strokeStyle = '#568b8670';
      g.stroke();
      box(x - 12, 272, 24, 32, 4, '#092431');
      box(x - 8, 275, 16, 19, 5, tint);
      glow(x, 281, 54, tint + '60');
      polygon([[x - 13, 272], [x, 255], [x + 13, 272]], '#b99162');
    }

    for (let i = 0; i < 15; i++) {
      const x = i * 68 - 12;
      const height = 22 + (i * 29 % 60);
      polygon([[x, 454], [x + 8, 454 - height], [x + 22, 446 - height], [x + 61, 454]], '#091f2b88');
    }

    const vignette = g.createRadialGradient(480, 235, 150, 480, 250, 520);
    vignette.addColorStop(0, '#01051000');
    vignette.addColorStop(1, '#040b17b8');
    g.fillStyle = vignette;
    g.fillRect(0, 0, WIDTH, HEIGHT);
    g = ctx;
  }

  background.onload = bake;
  background.src = './assets/bg.jpg';
  bake();

  function glyph(element, x, y, size, color) {
    g.save();
    g.translate(x, y);
    g.scale(size, size);
    g.beginPath();
    if (element === 'fire') {
      g.moveTo(-.05, -.94);
      g.bezierCurveTo(.67, -.44, .92, .38, .48, .71);
      g.bezierCurveTo(.13, 1.06, -.78, .83, -.72, .22);
      g.quadraticCurveTo(-.72, -.04, -.42, -.26);
      g.quadraticCurveTo(-.4, .1, -.24, -.02);
      g.quadraticCurveTo(.06, -.43, -.05, -.94);
    } else if (element === 'water') {
      g.moveTo(0, -.93);
      g.bezierCurveTo(.3, -.5, .78, .02, .72, .39);
      g.bezierCurveTo(.66, 1, -.66, 1, -.72, .39);
      g.bezierCurveTo(-.78, .02, -.3, -.5, 0, -.93);
    } else {
      g.moveTo(0, -1);
      g.lineTo(.8, 0);
      g.lineTo(0, 1);
      g.lineTo(-.8, 0);
    }
    g.closePath();
    g.fillStyle = color;
    g.fill();
    g.restore();
  }

  function scenery(time, title) {
    g.drawImage(backdrop, 0, 0);
    const cx = 480;
    const cy = title ? 202 : 217;
    glow(cx, cy, 238, '#a0dfc529');
    for (const radius of [84, 122, 127, 159, 163]) ring(cx, cy, radius, '#e7ca892c', radius === 122 ? 2 : 1);
    for (let i = 0; i < 36; i++) {
      const angle = i * TAU / 36 + time * .025;
      const r = i % 3 === 0 ? 151 : 155;
      g.beginPath();
      g.moveTo(cx + Math.cos(angle) * r, cy + Math.sin(angle) * r);
      g.lineTo(cx + Math.cos(angle) * 159, cy + Math.sin(angle) * 159);
      g.strokeStyle = '#f0ca8270';
      g.stroke();
    }
    for (let i = 0; i < 44; i++) {
      const x = (i * 137 + time * (5 + i % 4)) % WIDTH;
      const y = (i * 73 % 405) + Math.sin(time + i) * 11;
      const alpha = .17 + .21 * (1 + Math.sin(time * 1.3 + i)) / 2;
      g.globalAlpha = alpha;
      box(x, y, i % 7 ? 1.6 : 3, i % 7 ? 1.6 : 3, 1, i % 3 ? '#ffdc9e' : '#8cebf5');
    }
    g.globalAlpha = 1;
  }

  function masonry(x, y, width, height, floor = false) {
    if (width <= 0) return;
    box(x, y + 5, width, height, 3, '#030914aa');
    box(x, y, width, height, 3, linear(y, y + height, '#507673', '#29474f', '#182c3c'));
    g.save();
    g.beginPath();
    g.rect(x, y + 5, width, height - 5);
    g.clip();
    const rows = floor ? 3 : 1;
    for (let row = 0; row < rows; row++) {
      const by = y + 8 + row * 27;
      for (let bx = x - (row % 2) * 21; bx < x + width; bx += 42) {
        box(bx + 2, by, 39, floor ? 24 : 9, 2, (Math.floor(bx / 42) + row) % 2 ? '#8fb1a119' : '#0c1c302c');
        box(bx + 4, by, 34, 1, 0, '#aed1b335');
      }
    }
    g.restore();
    box(x, y, width, 4, 2, linear(y, y + 4, '#c2c49a', '#52776d'));
    if (floor) box(x, y + 77, width, 2, 0, '#c8955738');
  }

  function poolArt(pool, time) {
    const { x, width, element } = pool;
    const p = COLORS[element];
    box(x - 2, FLOOR, width + 4, 58, 1, '#090e1a');
    glow(x + width / 2, FLOOR + 4, width * .88, p.glow + '66');
    g.save();
    g.beginPath();
    g.rect(x, FLOOR - 4, width, 47);
    g.clip();
    g.beginPath();
    g.moveTo(x, FLOOR + 1);
    for (let i = 0; i <= width; i += 3) g.lineTo(x + i, FLOOR + 2 + Math.sin(i * .13 + time * 4) * 2);
    g.lineTo(x + width, FLOOR + 41);
    g.lineTo(x, FLOOR + 41);
    g.closePath();
    g.fillStyle = linear(FLOOR, FLOOR + 42, p.light, p.mid, p.ink ?? p.dark);
    g.fill();
    for (let i = 0; i < 7; i++) {
      const px = x + (i * 37 + time * (7 + i)) % width;
      box(px, FLOOR + 7 + (i * 13 % 29), 10 + i % 3 * 7, 1.5, 1, p.light + '83');
    }
    g.restore();
    for (let i = 0; i < 4; i++) {
      const rise = (time * .55 + i / 4) % 1;
      g.globalAlpha = (1 - rise) * .85;
      ring(x + 11 + (i * 31 % (width - 15)), FLOOR - 3 - rise * 29, 1.3 + rise * 2.5, p.light);
    }
    g.globalAlpha = 1;
  }

  function doorArt(door, element, unlocked, docked) {
    const { x, y } = door;
    const p = COLORS[element];
    if (unlocked) glow(x, y - 32, 69, p.glow + '76');
    const arch = (radius, base) => {
      g.beginPath();
      g.moveTo(x - radius, base);
      g.lineTo(x - radius, y - 42);
      g.arc(x, y - 42, radius, Math.PI, TAU);
      g.lineTo(x + radius, base);
      g.closePath();
    };
    arch(20, y);
    g.fillStyle = linear(y - 63, y, '#d4bd88', '#575859', '#262c3c');
    g.fill();
    arch(15, y - 4);
    g.fillStyle = unlocked ? linear(y - 56, y, p.light, p.mid, p.dark) : '#0b1728';
    g.fill();
    g.strokeStyle = unlocked ? p.light : '#657178';
    g.stroke();
    glyph(element, x, y - 35, 9, unlocked ? p.light : p.glow);
    if (docked) ring(x, y - 35, 12, p.light);
    box(x - 22, y - 4, 44, 4, 2, unlocked ? p.light : '#9d8b68');
  }

  function gateArt(gate, lever, time) {
    const { x, y, width, lift, relay, relayY, latched } = gate;
    const p = COLORS[lever.element];
    const openY = FLOOR - (FLOOR - y) * lift;
    g.save();
    g.beginPath();
    g.rect(x - 8, y, width + 16, FLOOR - y + 1);
    g.clip();
    if (openY > y + 1) {
      box(x + 1, y, width - 2, openY - y, 2, '#091524');
      box(x + 4, y, width - 8, openY - y, 1, p.dark);
      for (let py = y + 22; py < openY; py += 21) {
        polygon([[x + 4, py], [x + width / 2, py + 7], [x + width - 4, py], [x + width / 2, py + 12]], p.glow + '93');
      }
      box(x + 1, openY - 4, width - 2, 4, 1, p.glow);
    }
    g.restore();
    box(x - 6, y - 14, width + 12, 19, 4, linear(y - 14, y + 5, '#d9bc83', '#605150', '#262d3f'));
    glyph(lever.element, x + width / 2, y - 5, 6, gate.open ? p.light : p.glow);
    box(x - 4, FLOOR - 4, width + 8, 4, 2, '#8e845f');
    if (relay) {
      const yy = relayY - 30 + Math.sin(time * 3) * 3;
      box(relay - 8, relayY - 8, 16, 8, 2, '#657d73');
      glow(relay, yy, 27, (latched ? p.glow : '#d9c08f') + '62');
      glyph('void', relay, yy, 9, latched ? p.light : '#c0ad87');
      ring(relay, yy, 13, latched ? p.glow : '#c0ad875e');
    }
  }

  function leverArt(lever, linked) {
    const { element, x, y, on, plate } = lever;
    const p = COLORS[element];
    const lit = on || linked.latched;
    glow(x, y - 8, lit ? 30 : 21, p.glow + (lit ? '75' : '38'));
    box(x - 17, y - 6, 34, 7, 2, linear(y - 6, y + 1, '#ba9d69', '#61544e'));
    if (plate) {
      box(x - 13, y - (on ? 8 : 11), 26, 5, 2, lit ? p.light : p.mid);
      glyph(element, x, y - 19, 5, p.light);
      return;
    }
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(x, y - 7);
    g.lineTo(x + (on ? 9 : -9), y - 22);
    g.strokeStyle = '#c7ad80';
    g.lineWidth = 5;
    g.stroke();
    g.lineWidth = 1;
    g.lineCap = 'butt';
    const tip = x + (on ? 9 : -9);
    ring(tip, y - 23, 7, p.glow, 2);
    glyph(element, tip, y - 23, 5, p.light);
  }

  function gemArt(gem, time) {
    const { element, x } = gem;
    const y = gem.y + Math.sin(time * 3.2 + x) * 3;
    const p = COLORS[element];
    const w = 7 + Math.abs(Math.sin(time * 2 + x)) * 5;
    glow(x, y, 27, p.glow + '57');
    polygon([[x, y - 13], [x + w, y - 3], [x, y + 13], [x - w, y - 3]], p.mid, p.light);
    polygon([[x, y - 13], [x - w, y - 3], [x, y + 3]], p.light);
    polygon([[x, y + 3], [x + w, y - 3], [x, y + 13]], p.dark);
    box(x - 2, y - 6, 4, 2, 1, '#fff5d5');
  }

  function heroArt(hero, active, time, title) {
    const p = COLORS[hero.element];
    const bounce = hero.grounded ? Math.sin(time * (Math.abs(hero.vx) > 10 ? 19 : 4) + hero.x) * 1.5 : 0;
    const step = hero.grounded ? Math.sin(time * 18) * Math.min(3, Math.abs(hero.vx) / 75) : 2;
    g.save();
    g.translate(hero.x, hero.y);
    g.globalAlpha = hero.docked ? .65 : 1;
    g.beginPath();
    g.ellipse(0, 0, 18, 4, 0, 0, TAU);
    g.fillStyle = '#040813a6';
    g.fill();
    glow(0, -22, 37, p.glow + '55');
    g.translate(0, -bounce);
    box(-11, -7 + step, 9, 8, 3, p.ink);
    box(2, -7 - step, 9, 8, 3, p.ink);
    box(-13, -30, 26, 25, 9, linear(-29, -4, p.glow, p.mid, p.dark));
    box(-17, -26, 7, 13, 3, p.dark);
    box(10, -26, 7, 13, 3, p.dark);
    box(-13, -39, 26, 23, 8, linear(-39, -16, p.light, p.glow, p.mid));
    box(-10, -33, 20, 13, 5, linear(-33, -20, '#30445a', p.ink));
    box(-8, -37, 11, 2, 1, '#ffffffaa');
    for (const eye of [-5, 3]) box(eye + hero.facing * 1.1, -29, 3, 4, 1, p.light);
    glyph(hero.element, 0, -12, 4, p.light);
    if (active) {
      const y = -52 + Math.sin(time * 5) * 2;
      polygon([[-5, y - 3], [5, y - 3], [0, y + 3]], p.light);
    }
    if (title) ring(0, -27, 28, p.glow + '36');
    g.restore();
  }

  function effect(kind, data) {
    if (kind === 'begin') {
      particles.length = 0;
      labels.length = 0;
      shake = 0;
      return;
    }
    if (!data || !Number.isFinite(data.x)) return;
    const { x, y, element, points, combo } = data;
    const p = COLORS[element] ?? COLORS.gold;
    const burst = ['gem', 'relay', 'gate', 'loss', 'win', 'dock'].includes(kind);
    const count = reducedMotion ? 3 : kind === 'win' ? 65 : burst ? 23 : 8;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * TAU;
      const speed = 22 + Math.random() * (burst ? 175 : 54);
      const life = .23 + Math.random() * (burst ? .65 : .21);
      particles.push({
        x, y: y - (kind === 'gem' ? 0 : 8), vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 32, life, max: life, color: i % 3 ? p.glow : p.light,
        size: i % 4 === 0 ? 4 : 2,
      });
    }
    if (particles.length > 260) particles.splice(0, particles.length - 260);
    if (kind === 'gem' || kind === 'relay') {
      labels.push({ x, y: y - 19, color: p.light, text: kind === 'relay' ? 'RELAY SET' : `+${points}${combo > 1 ? `  ×${combo}` : ''}`, life: 1.05 });
    }
    if (!reducedMotion) shake = Math.max(shake, kind === 'loss' ? 10 : kind === 'gate' ? 4 : kind === 'gem' ? 2 : 0);
  }

  function draw(state, seconds) {
    const dt = Math.min(.04, Math.max(0, seconds - last));
    last = seconds;
    const time = reducedMotion ? 0 : seconds;
    const sx = canvas.width / WIDTH;
    const sy = canvas.height / HEIGHT;
    g.setTransform(sx, 0, 0, sy, 0, 0);
    scenery(time, state.phase === 'title');
    g.save();
    if (shake > .15) g.translate(Math.sin(time * 120) * shake, Math.cos(time * 115) * shake * .4);
    shake *= Math.exp(-dt * 15);

    let cursor = 0;
    for (const pool of state.stage.pools) {
      masonry(cursor, FLOOR, pool.x - cursor, HEIGHT - FLOOR, true);
      poolArt(pool, time);
      cursor = pool.x + pool.width;
    }
    masonry(cursor, FLOOR, WIDTH - cursor, HEIGHT - FLOOR, true);
    const unlocked = state.gates.every((gate) => gate.open);
    for (const element of ['fire', 'water']) doorArt(state.stage.doors[element], element, unlocked, state.heroes[element].docked);
    for (const ledge of state.stage.ledges) masonry(ledge.x, ledge.y, ledge.width, ledge.height);
    for (const gate of state.gates) gateArt(gate, state.levers.find((lever) => lever.id === gate.id), time);
    for (const lever of state.levers) leverArt(lever, state.gates.find((gate) => gate.id === lever.id));
    for (const gem of state.gems) if (!gem.taken) gemArt(gem, time);
    const title = state.phase === 'title';
    for (const element of ['fire', 'water']) heroArt(state.heroes[element], !title && state.active === element, time, title);

    for (let i = particles.length - 1; i >= 0; i--) {
      const particle = particles[i];
      particle.life -= dt;
      if (particle.life <= 0) {
        particles.splice(i, 1);
        continue;
      }
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += 205 * dt;
      g.globalAlpha = particle.life / particle.max;
      box(particle.x, particle.y, particle.size, particle.size, 1, particle.color);
    }
    for (let i = labels.length - 1; i >= 0; i--) {
      const label = labels[i];
      label.life -= dt;
      if (label.life <= 0) {
        labels.splice(i, 1);
        continue;
      }
      label.y -= 29 * dt;
      g.globalAlpha = Math.min(1, label.life * 2.5);
      g.font = '800 17px system-ui';
      g.textAlign = 'center';
      g.lineWidth = 4;
      g.strokeStyle = '#192333';
      g.strokeText(label.text, label.x, label.y);
      g.fillStyle = label.color;
      g.fillText(label.text, label.x, label.y);
    }
    g.restore();
  }

  return { draw, effect };
}

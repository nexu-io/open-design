import { BREACH, ENEMIES, HEIGHT, PALETTE, SLOTS, TIERS, WIDTH } from './config.js';

const { acid, pale, muted, mint, ember, danger, cyan } = PALETTE;
const hostile = { color: '#b66a52', dark: '#582f31', light: '#f9b47e' };
const tracks = { color: '#444b42', dark: '#151e1e', light: '#828c75' };
const steel = { color: '#687465', dark: '#303b39', light: '#a5b095' };
const hazard = { color: '#d6b758', dark: '#79603a', light: '#ffed9c' };

export function createRenderer(canvas, reduceMotion) {
  const ctx = canvas.getContext('2d');
  const bg = new Image();
  bg.src = './assets/bg.jpg';
  let pixelWidth = 0;
  let pixelHeight = 0;
  let particles = [];
  let flares = [];
  let labels = [];
  let shake = 0;
  let alert = 0;

  const observer = new ResizeObserver(([entry]) => {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    pixelWidth = canvas.width = Math.max(1, Math.round(entry.contentRect.width * dpr));
    pixelHeight = canvas.height = Math.max(1, Math.round(entry.contentRect.height * dpr));
  });
  observer.observe(canvas);

  function gradient(y1, y2, stops) {
    const fill = ctx.createLinearGradient(0, y1, 0, y2);
    stops.forEach(([offset, color]) => fill.addColorStop(offset, color));
    return fill;
  }

  function polygon(points, fill, stroke) {
    ctx.beginPath();
    for (const [i, [x, y]] of points.entries()) {
      if (!i) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
  }

  function line(x, y, toX, toY, color, width = 1) {
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(toX, toY);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  }

  function ellipse(x, y, rx, ry, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  function box(x, y, w, h, radius, fill, stroke) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
  }

  function text(value, x, y, color, size = 9, align = 'left', weight = 750) {
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.font = weight + ' ' + size + 'px system-ui, sans-serif';
    ctx.fillText(value, x, y);
  }

  function glow(x, y, radius, color) {
    const fill = ctx.createRadialGradient(x, y, 0, x, y, radius);
    fill.addColorStop(0, color);
    fill.addColorStop(1, 'transparent');
    ctx.fillStyle = fill;
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  }

  function backdrop(title, time) {
    ctx.fillStyle = gradient(0, HEIGHT, [[0, '#172c34'], [.53, '#77684b'], [1, '#101d1b']]);
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    if (bg.complete && bg.naturalWidth) {
      const scale = Math.max(WIDTH / bg.naturalWidth, HEIGHT / bg.naturalHeight);
      const w = bg.naturalWidth * scale;
      const h = bg.naturalHeight * scale;
      ctx.drawImage(bg, (WIDTH - w) / 2, (HEIGHT - h) / 2, w, h);
    }
    ctx.fillStyle = title
      ? gradient(0, HEIGHT, [[0, '#081217d9'], [.30, '#121e23a6'], [.51, '#26363345'], [.73, '#111b17bf'], [1, '#0c1517']])
      : gradient(0, HEIGHT, [[0, '#101b1bf2'], [.38, '#1f2b26b8'], [.68, '#17231ff4'], [1, '#101a19']]);
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    if (title) {
      glow(260, 360, 210, '#c5cf6740');
      glow(38, 310, 130, '#70b2a72d');
      for (let i = 0; i < 30; i++) {
        const x = (i * 83.37 + time * (3 + i % 5)) % 400;
        const y = 215 + (i * 35.7 - time * (7 + i % 3) + 50000) % 290;
        ctx.globalAlpha = .16 + (1 + Math.sin(time * 1.8 + i)) * .17;
        ellipse(x, y, i % 4 === 0 ? 1.7 : .8, .8, i % 3 === 0 ? acid : ember);
      }
      ctx.globalAlpha = 1;
    }
  }

  function tank(x, y, tier, scale, angle, options = {}) {
    const { enemy = false, flash = 0, recoil = 0, hero = false } = options;
    const paint = enemy ? hostile : TIERS[tier - 1];
    const heading = enemy ? Math.PI : hero ? angle : angle * .26;
    const turret = enemy ? heading : angle;
    const half = 13 + tier * .95;
    const length = 19 + tier * .85;
    const steelTint = flash ? { color: '#f5c59d', light: '#fff4d7', dark: '#ae6455' } : paint;

    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    ellipse(1, 5, half + 9, length * .66, '#05090c38');
    ellipse(1, 3, half + 6, length * .49, '#04080659');

    function project(px, py, pz, rotation) {
      const cos = Math.cos(rotation);
      const sin = Math.sin(rotation);
      return [px * cos - py * sin, (px * sin + py * cos) * .72 - pz * .82];
    }

    function prism(px, py, w, l, low, high, material, rotation = heading, bevel = 2) {
      const x1 = px - w / 2, x2 = px + w / 2;
      const y1 = py - l / 2, y2 = py + l / 2;
      const b = Math.min(bevel, w * .28, l * .28);
      const shape = [[x1 + b, y1], [x2 - b, y1], [x2, y1 + b], [x2, y2 - b],
        [x2 - b, y2], [x1 + b, y2], [x1, y2 - b], [x1, y1 + b]];
      const top = shape.map(([u, v]) => project(u, v, high, rotation));
      const base = shape.map(([u, v]) => project(u, v, low, rotation));
      ctx.lineWidth = .55;
      for (let i = 0; i < top.length; i++) {
        const j = (i + 1) % top.length;
        if (top[i][0] <= top[j][0]) continue;
        polygon([top[i], top[j], base[j], base[i]], i < 5 ? material.dark : '#24322c', '#0c1412');
      }
      const topY = top.map((point) => point[1]);
      polygon(top, gradient(Math.min(...topY), Math.max(...topY), [
        [0, material.light], [.26, material.color], [.82, material.color], [1, material.dark],
      ]), '#101a16');
      line(...top[0], ...top[1], '#f9ffcf80', .53);
      return top;
    }

    const sides = Math.sin(heading) < 0 ? [1, -1] : [-1, 1];
    for (const side of sides) {
      prism(side * half, 0, 9, length * 2, 0, 6, tracks, heading, 3);
      for (let i = -3; i <= 3; i++) {
        const v = i * (length - 6) / 3;
        line(...project(side * half - 3.6, v, 6.3, heading),
          ...project(side * half + 3.6, v, 6.3, heading), '#151e1ccf', .85);
      }
    }
    prism(0, 0, half * 2 + 2, length * 1.74, 4, 10, steelTint, heading, 4);
    prism(0, -1, half * 1.61, length * 1.58, 9, 13, steelTint, heading, 5);
    for (const side of sides) {
      prism(side * (half - 1.5), 6, 4.2, length * .98, 9, 13.5, steelTint, heading);
      const [hx, hy] = project(side * (half - 5), -length * .66, 13.8, heading);
      ellipse(hx, hy, 1.7, 1.05, enemy ? danger : '#f6f4bb');
    }
    prism(0, length * .54, half * 1.13, 6.5, 12, 14.5, tracks, heading);
    for (let i = -2; i <= 2; i++) {
      line(...project(i * 2.4, length * .54 - 2.4, 14.7, heading),
        ...project(i * 2.4, length * .54 + 2.4, 14.7, heading), '#c2c99e70', .6);
    }

    const heavy = tier >= 3;
    const turretWidth = half * (heavy ? 1.42 : 1.24);
    const tube = 22 + tier * 3.6;
    const barrelY = -tube / 2 - 5 + recoil * 4;
    const barrel = enemy ? hazard : tier === 4 ? steelTint : steel;
    prism(0, -2 + recoil * 2, turretWidth, heavy ? 21 : 17, 13, 19, steelTint, turret, 4);
    if (tier === 4) {
      for (const offset of [-3.05, 3.05]) {
        prism(offset, barrelY, 3.7, tube, 17.6, 22, barrel, turret, 1.15);
        line(...project(offset, -11, 22.2, turret),
          ...project(offset, barrelY - tube / 2 + 1, 22.2, turret), '#eaff91', .95);
      }
      prism(0, barrelY - tube * .43, 11.2, 5.5, 17, 22.8, steel, turret, 1.6);
    } else {
      prism(0, barrelY, 3.2 + tier * 1.25, tube, 17, 21, barrel, turret, 1.1);
      prism(0, barrelY - tube * .43, 4.2 + tier * 1.7, 5.5, 16, 22, barrel, turret, 1.2);
    }
    prism(0, -1 + recoil, turretWidth * .88, heavy ? 17 : 13, 17, 23, steelTint, turret, 4);
    prism(heavy ? -3 : 0, 2, 7.4, 5.5, 22, 24.6, steel, turret, 1.7);
    const [boltX, boltY] = project(heavy ? -3 : 0, 2, 25, turret);
    ellipse(boltX, boltY, 1.15, .68, paint.light);

    if (hero || tier === 4) {
      const antenna = project(half * .5, 8, 13, heading);
      const tip = project(half * .5 + 1.5, 8, 28, heading);
      line(...antenna, ...tip, '#b9c4ac', .56);
      ellipse(...tip, .8, .8, ember);
      if (hero) {
        for (let i = 0; i < 3; i++) {
          line(...project(4.4 + i * 1.2, 2, 23.4, turret),
            ...project(4.4 + i * 1.2, 6, 23.4, turret), '#eef4dd', .62);
        }
      }
    }
    ctx.restore();
  }

  function titleScene(time) {
    backdrop(true, time);
    ctx.save();
    ctx.translate(213, 353);
    ctx.strokeStyle = '#d9f58729';
    ctx.lineWidth = 1;
    for (const radius of [77, 108, 128]) {
      ctx.beginPath();
      ctx.ellipse(0, 0, radius, radius * .73, -.13, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.setLineDash([3, 9]);
    ctx.beginPath();
    ctx.ellipse(0, 0, 142, 103, -.13, time * .1, Math.PI * 1.68 + time * .1);
    ctx.strokeStyle = '#d8f59066';
    ctx.stroke();
    ctx.restore();
    for (let i = 0; i < 7; i++) {
      line(200 + (i - 3) * 29, 430, 200 + (i - 3) * 85, 549, '#b4d08125');
      line(15, 438 + i * i * 3.3, 385, 438 + i * i * 3.3, '#a5c57226');
    }
    ellipse(205, 408, 135, 39, '#080e10a1');
    polygon([[75, 406], [205, 371], [330, 398], [329, 412], [224, 460], [76, 423]],
      '#161f20', '#81946d51');
    polygon([[75, 406], [205, 371], [330, 398], [224, 446]],
      gradient(373, 447, [[0, '#738069'], [.62, '#343f36'], [1, '#414b38']]), '#bbc99b74');
    line(76, 409, 224, 450, '#a8c37871', 1.6);
    line(224, 450, 329, 402, '#a8c37871', 1.6);
    for (let i = 0; i < 7; i++) {
      const x = 93 + i * 8;
      const y = 415 + i * 2.25;
      line(x, y, x + 4, y - 4, '#ebcb6c8c', 2);
    }
    const y = 383 + Math.sin(time * 1.65) * 2;
    tank(207, y, 4, 3.55, -.78 + Math.sin(time * .72) * .045, { hero: true });
  }

  function arena(time) {
    box(20, 111, 360, 410, 15, gradient(111, 521, [[0, '#1d302dab'], [.63, '#1e2a25dc'], [1, '#25342a']]), '#a3be9b40');
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(20, 111, 360, 410, 15);
    ctx.clip();
    for (const x of [88, 200, 312]) {
      const road = gradient(128, BREACH, [[0, '#60726045'], [.52, '#667b543a'], [1, '#66795475']]);
      polygon([[x - 34, 123], [x + 34, 123], [x + 48, BREACH], [x - 48, BREACH]], road, '#9db48431');
      for (let i = 0; i < 14; i++) {
        const y = 124 + i * 23.7;
        const w = 34 + i * 1.04;
        line(x - w, y, x + w, y, '#a8b99425');
        line(x - w, y, x - w + 5, y, '#bacd9b64');
        line(x + w - 5, y, x + w, y, '#bacd9b64');
        if (i % 2 === 0) line(x, y + 2, x, y + 10, '#d1dc9d43');
      }
      polygon([[x - 17, 121], [x, 130], [x + 17, 121], [x + 17, 125], [x, 135], [x - 17, 125]], '#cfb16a59');
    }
    for (const x of [25, 144, 256, 375]) {
      for (let i = 0; i < 14; i++) {
        const y = 133 + i * 22;
        box(x - 2, y, 4, 12, 1, i % 3 ? '#94ad843d' : '#c3d29872');
      }
    }
    const sweep = 153 + (Math.sin(time * .53) + 1) * 113;
    line(21, sweep, 380, sweep, '#c1ed9d10');
    ctx.restore();
    ctx.fillStyle = gradient(436, 461, [[0, '#d2b85e00'], [1, '#d2b85e14']]);
    ctx.fillRect(21, 436, 358, 25);
    ctx.setLineDash([6, 5]);
    line(24, BREACH, 376, BREACH, '#d2b85e7a');
    ctx.setLineDash([]);
    box(27, 436, 79, 15, 3, '#2a2e22');
    text('DEFENSE LINE', 34, 446.5, '#dfcd87', 8.4);
  }

  function deck(state, input) {
    box(20, 525, 360, 110, 11, gradient(525, 635, [[0, '#293930'], [1, '#1c2823']]), '#9db68d45');
    text('FACTORY BAY', 31, 538, pale, 9.4);
    text(state.cash + ' SCRAP', 368, 538, acid, 9.4, 'right');
    SLOTS.forEach((slot, i) => {
      const { x, y, w, h } = slot;
      const tankHere = state.slots[i];
      const front = i < 3;
      const source = state.slots[input.selected];
      const eligible = i !== input.selected && source && tankHere?.tier === source.tier && source.tier < TIERS.length;
      const selected = i === input.selected;
      const hover = i === input.over || i === input.cursor;
      const edge = hover || selected ? acid : eligible ? '#bbd36aa6' : front ? '#a9c3878a' : '#a4ba9447';
      box(x - w / 2, y - h / 2, w, h, 5, front ? '#354135' : '#28362e', edge);
      box(x - w / 2 + 3, y - h / 2 + 3, w - 6, h - 6, 4,
        gradient(y - h / 2, y + h / 2, [[0, '#0d19184f'], [1, '#779a6e22']]));
      if (front) {
        const left = x - w / 2;
        for (let d = 0; d < 4; d++) {
          line(left + 3 + d * 4, y + h / 2 - 3, left + 6 + d * 4, y + h / 2 - 6, '#c0bd6866');
        }
        text('F' + (i + 1), x + w / 2 - 7, y + h / 2 - 6, muted, 8.5, 'right');
      }
      if (!tankHere || input.drag?.from === i) {
        line(x - 4, y, x + 4, y, '#b4c6a95c');
        line(x, y - 4, x, y + 4, '#b4c6a95c');
        return;
      }
      tank(x, y + 5, tankHere.tier, front ? .76 : .65, tankHere.angle, { recoil: tankHere.recoil });
      box(x - w / 2 + 5, y - h / 2 + 5, 16, 11, 2.5, '#101b18d6');
      text('T' + tankHere.tier, x - w / 2 + 13, y - h / 2 + 13, tankHere.tier === 4 ? acid : pale, 7.3, 'center');
    });
  }

  function combat(state) {
    for (const enemy of state.enemies) {
      const size = ENEMIES[enemy.kind].size;
      tank(enemy.x, enemy.y, enemy.kind === 'c' ? 3 : enemy.kind === 'h' ? 2 : 1,
        size * .83, 0, { enemy: true, flash: enemy.flash });
      const x = enemy.x - 12 * size;
      box(x, enemy.y + 16 * size, 24 * size, 3, 1, '#1b191a');
      box(x, enemy.y + 16 * size, 24 * size * (enemy.hp / enemy.maxHp), 3, 1, danger);
    }
    for (const shot of state.shots) {
      const tint = shot.tier === 4 ? cyan : '#ffeaa7';
      const length = shot.tier === 4 ? 55 : 12 + shot.tier * 3;
      const tx = shot.x - Math.sin(shot.angle) * length;
      const ty = shot.y + Math.cos(shot.angle) * length;
      line(tx, ty, shot.x, shot.y, shot.tier === 4 ? '#8df6ff55' : '#ffb45b65', shot.tier === 4 ? 8 : 5);
      line(tx, ty, shot.x, shot.y, tint, shot.tier === 4 ? 2.6 : 1.8);
    }
  }

  function banner(state) {
    if (!state.waiting) return;
    box(122, 125, 156, 24, 5, '#182420ec', '#a9c97161');
    const title = state.time < 5 ? 'DEPLOY ARMOR' : 'NEXT WAVE';
    text(title + '   /   ' + Math.ceil(Math.max(0, state.timer)) + 's', 200, 141, acid, 10, 'center');
  }

  function burst(x, y, tint, amount, speed) {
    for (let i = 0; i < amount; i++) {
      const angle = Math.random() * Math.PI * 2;
      const v = speed * (.25 + Math.random() * .75);
      const life = .21 + Math.random() * .45;
      particles.push({ x, y, tint, vx: Math.cos(angle) * v, vy: Math.sin(angle) * v, life, duration: life, size: .6 + Math.random() * 2.3 });
    }
  }

  function addLabel(value, x, y, color) {
    labels.push({ value, x, y, color, life: .87 });
  }

  function event(effect) {
    const { type, x, y, tier } = effect;
    const motion = reduceMotion.matches;
    if (type === 'start') {
      particles = [];
      labels = [];
      flares = [];
      shake = alert = 0;
    } else if (type === 'merge') {
      burst(x, y - 7, acid, motion ? 5 : 24, 105);
      flares.push({ x, y: y - 7, color: acid, life: .36, duration: .36, radius: 34 });
      addLabel(TIERS[tier - 1].name.toUpperCase(), x, y - 18, acid);
      if (!motion) shake = Math.max(shake, 1.8);
    } else if (type === 'kill' || type === 'breach') {
      const color = type === 'breach' ? danger : ember;
      burst(x, y, color, motion ? 5 : effect.heavy ? 29 : 17, 112);
      flares.push({ x, y, color, life: .37, duration: .37, radius: effect.heavy ? 50 : 30 });
      if (type === 'kill') {
        const combo = effect.combo >= 2 ? '  ×' + effect.combo : '';
        addLabel('+' + effect.points + combo, x, y - 17, combo ? acid : pale);
      } else {
        alert = .35;
        addLabel('ARMOR HIT', x, y - 15, danger);
      }
      if (!motion) shake = Math.max(shake, type === 'breach' || effect.heavy ? 6 : 2.6);
    } else if (type === 'fire' || type === 'impact') {
      const color = tier === 4 ? cyan : '#ffdc88';
      flares.push({ x, y, color, life: .16, duration: .16, radius: tier === 4 ? 27 : 15 });
      if (type === 'impact' && !motion) burst(x, y, color, 6, 68);
    } else if (type === 'supply' || type === 'place') {
      burst(x, y, mint, motion ? 3 : 9, 55);
    }
  }

  function effects(dt) {
    particles = particles.filter((p) => (p.life -= dt) > 0);
    flares = flares.filter((f) => (f.life -= dt) > 0);
    labels = labels.filter((label) => (label.life -= dt) > 0);
    for (const f of flares) {
      const t = f.life / f.duration;
      ctx.globalAlpha = t * .75;
      glow(f.x, f.y, f.radius * (1.24 - .24 * t), f.color);
      ellipse(f.x, f.y, f.radius * .17 * t, f.radius * .17 * t, pale);
    }
    for (const p of particles) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 58 * dt;
      ctx.globalAlpha = p.life / p.duration;
      line(p.x, p.y, p.x - p.vx * .028, p.y - p.vy * .028, p.tint, p.size);
    }
    for (const label of labels) {
      const lift = reduceMotion.matches ? 0 : (.87 - label.life) * 36;
      ctx.globalAlpha = Math.min(1, label.life * 4);
      ctx.shadowColor = '#101610';
      ctx.shadowBlur = 5;
      text(label.value, Math.max(48, Math.min(352, label.x)), label.y - lift, label.color, 13, 'center', 900);
      ctx.shadowBlur = 0;
    }
    ctx.globalAlpha = 1;
  }

  function draw(state, input, time, dt) {
    if (!pixelWidth || !pixelHeight) return;
    ctx.setTransform(pixelWidth / WIDTH, 0, 0, pixelHeight / HEIGHT, 0, 0);
    ctx.clearRect(0, 0, WIDTH, HEIGHT);
    if (state.phase === 'title') {
      titleScene(reduceMotion.matches ? 0 : time);
      return;
    }
    const motion = reduceMotion.matches;
    const effectsDt = state.phase === 'paused' ? 0 : dt;
    backdrop(false, time);
    shake = Math.max(0, shake - effectsDt * 24);
    alert = Math.max(0, alert - effectsDt);
    ctx.save();
    if (!motion && shake) ctx.translate(Math.sin(time * 106) * shake, Math.cos(time * 91) * shake * .6);
    arena(motion ? 0 : time);
    combat(state);
    deck(state, input);
    banner(state);
    effects(effectsDt);
    if (input.drag) {
      const { from, x, y } = input.drag;
      const tankHere = state.slots[from];
      if (tankHere) tank(x, y + 3, tankHere.tier, .9, 0);
    }
    ctx.restore();
    if (alert) {
      ctx.fillStyle = 'rgba(255, 102, 71, ' + alert * .24 + ')';
      ctx.fillRect(0, 0, WIDTH, HEIGHT);
    }
  }

  return { draw, event };
}

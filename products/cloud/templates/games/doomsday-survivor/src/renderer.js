import { ENEMIES, FIELD, PALETTE } from './config.js';

const { width: W, height: H } = FIELD;
const { amber, mint, ice, danger, gold } = PALETTE;
const TAU = Math.PI * 2;

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const background = new Image();
  background.src = './assets/bg.jpg';
  const street = document.createElement('canvas');
  street.width = W * 2;
  street.height = H * 2;
  const effects = [];
  const debris = Array.from({ length: 145 }, (_, i) => [
    ((i * 171.43) % W), ((i * 91.31) % H), 1 + i % 5
  ]);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let shake = 0;
  let accent = '';

  function line(g, x, y, ex, ey, color, width = 1) {
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(ex, ey);
    g.lineWidth = width;
    g.strokeStyle = color;
    g.stroke();
  }

  function poly(g, points, color) {
    g.beginPath();
    g.moveTo(...points[0]);
    for (let i = 1; i < points.length; i += 1) g.lineTo(...points[i]);
    g.closePath();
    g.fillStyle = color;
    g.fill();
  }

  function ellipse(g, x, y, rx, ry, color) {
    g.beginPath();
    g.ellipse(x, y, rx, ry, 0, 0, TAU);
    g.fillStyle = color;
    g.fill();
  }

  function ring(g, x, y, radius, color, width = 1) {
    g.beginPath();
    g.arc(x, y, radius, 0, TAU);
    g.lineWidth = width;
    g.strokeStyle = color;
    g.stroke();
  }

  function rounded(g, x, y, w, h, r, color) {
    g.beginPath();
    g.roundRect(x, y, w, h, r);
    g.fillStyle = color;
    g.fill();
  }

  function vertical(g, y, end, ...colors) {
    const gradient = g.createLinearGradient(0, y, 0, end);
    colors.forEach((color, index) => gradient.addColorStop(index / (colors.length - 1), color));
    return gradient;
  }

  function glow(g, x, y, radius, color) {
    const light = g.createRadialGradient(x, y, 0, x, y, radius);
    light.addColorStop(0, color);
    light.addColorStop(1, '#0000');
    g.fillStyle = light;
    g.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  }

  function backdrop(g) {
    g.fillStyle = vertical(g, 0, H, '#173034', '#856449', '#142021', '#101818');
    g.fillRect(0, 0, W, H);
    if (!background.complete || !background.naturalWidth) return;
    const fit = Math.max(W / background.naturalWidth, H / background.naturalHeight);
    const w = background.naturalWidth * fit;
    const h = background.naturalHeight * fit;
    g.drawImage(background, (W - w) / 2, (H - h) / 2, w, h);
  }

  function streetArt(color) {
    const g = street.getContext('2d');
    g.setTransform(2, 0, 0, 2, 0, 0);
    backdrop(g);
    g.fillStyle = '#152323dc';
    g.fillRect(0, 0, W, H);
    g.fillStyle = vertical(g, 0, H, '#283633d6', '#33423cd4', '#1f302edc');
    g.fillRect(34, 0, W - 68, H);
    for (const x of [28, 390]) {
      g.fillStyle = '#192522';
      g.fillRect(x, 0, 4, H);
      g.fillStyle = '#9ea08d48';
      g.fillRect(x + 4, 0, 2, H);
    }
    for (let i = 0; i < H; i += 55) {
      line(g, 0, i, 31, i + 2, '#82928030');
      line(g, 391, i + 8, W, i + 4, '#82928030');
      line(g, W / 2, i, W / 2, i + 21, '#d2b87d45', 2);
    }
    for (let i = 0; i < 6; i += 1) {
      const y = 190 + i * 9;
      line(g, 47, y, W - 47, y, '#d4bea526', 4);
    }
    for (const [x, y, size] of debris) {
      line(g, x, y, x + size * 1.7, y + size * .25, size % 2 ? '#bbc2a732' : '#0c151770', size * .5);
    }
    for (const [x, y, width] of [[108, 300, 42], [297, 247, 36], [278, 537, 57], [144, 637, 45]]) {
      poly(g, [[x - width, y + 3], [x - width * .67, y - 6], [x + 7, y - 7],
        [x + width * .73, y - 2], [x + width, y + 4], [x + 8, y + 9]], '#1426279e');
      line(g, x - width * .72, y + 4, x + 7, y + 4, color + '43');
      line(g, x - 4, y, x + width * .64, y, '#b5d7c449');
      line(g, x - width * .4, y + 7, x + width * .5, y + 7, '#08131391');
    }
    for (const [x, y] of [[42, 255], [356, 316], [48, 511], [371, 581], [82, 707]]) {
      const inward = x < W / 2 ? 1 : -1;
      line(g, x, y, x + inward * 16, y + 12, '#101d1bbb', 1.4);
      line(g, x + inward * 16, y + 12, x + inward * 24, y + 8, '#101d1bbb', 1.4);
      line(g, x + inward * 24, y + 8, x + inward * 45, y + 26, '#101d1bbb', 1.4);
      line(g, x + inward * 16, y + 12, x + inward * 19, y + 25, '#101d1b9e');
    }
    for (const [x, y, direction] of [[108, 472, 1], [315, 638, -1]]) {
      g.save();
      g.translate(x, y);
      g.scale(1, direction);
      poly(g, [[0, -18], [15, -1], [5, -1], [5, 21], [-5, 21], [-5, -1], [-15, -1]], '#cdd3b82b');
      g.restore();
    }
    for (const [x, y] of [[35, 185], [385, 353], [31, 561], [390, 658]]) {
      glow(g, x, y, 94, color + '54');
      ellipse(g, x, y, 12, 5, '#0a1516');
      rounded(g, x - 6, y - 10, 12, 10, 3, '#283431');
      line(g, x - 4, y - 8, x + 4, y - 8, color, 2);
      line(g, x, y + 3, x + (x < W / 2 ? 21 : -21), y + 22, color + '42', 2);
    }
    for (const [x, y] of [[20, 316], [402, 458], [20, 659]]) {
      ellipse(g, x + 2, y + 20, 24, 9, '#081416aa');
      rounded(g, x - 15, y - 23, 29, 45, 8, '#172221');
      rounded(g, x - 13, y - 21, 25, 40, 7, '#484945');
      rounded(g, x - 9, y - 12, 17, 11, 3, '#97a9a178');
      rounded(g, x - 10, y + 5, 19, 8, 2, '#101d20');
      line(g, x - 9, y - 21, x + 7, y - 21, color + 'a0', 2);
    }
    const rim = g.createRadialGradient(W / 2, H / 2, 125, W / 2, H / 2, 450);
    rim.addColorStop(0, '#0000');
    rim.addColorStop(1, '#05090bd9');
    g.fillStyle = rim;
    g.fillRect(0, 0, W, H);
  }

  function actor(entity, scale = 1, shadow = true) {
    const zombie = Boolean(entity.type);
    const spec = ENEMIES[entity.type];
    const size = zombie ? spec.radius / 12 : 1;
    const bob = Math.sin(entity.walk || 0);
    ctx.save();
    ctx.translate(entity.x, entity.z);
    if (shadow) ellipse(ctx, 4, 8, 15 * size * scale, 9 * size * scale, '#040a0ba8');
    ctx.rotate(entity.angle);
    ctx.scale(size * scale, size * scale);
    if (!zombie && entity.invulnerable > 0 && Math.floor(entity.invulnerable * 22) % 2) ctx.globalAlpha = .58;
    const shell = zombie ? spec.shell : '#486965';
    const edge = zombie ? spec.skin : '#99d4c3';
    const dark = zombie ? '#302923' : '#142c30';

    for (const side of [-1, 1]) {
      const stride = bob * side * 4;
      rounded(ctx, -15 + stride, side * 6 - 3, 13, 6, 2, dark);
      line(ctx, -14 + stride, side * 6 - 2, -10 + stride, side * 6 - 2, '#ffffff29', 1);
      rounded(ctx, -4, side * 10 - 4, 10, 8, 3, shell);
      rounded(ctx, 3 + (zombie ? stride : 0), side * 10 - 2.5, zombie ? 11 : 9, 5, 2, edge);
      if (zombie) line(ctx, 11 + stride, side * 10 - 1, 16 + stride, side * 10 - 2, spec.skin, 1.5);
    }

    rounded(ctx, -9, -10, 17, 20, 6, vertical(ctx, -10, 10, edge, shell, dark));
    rounded(ctx, -11, -7, 7, 14, 2, dark);
    line(ctx, -9, -5, -9, 5, edge, 1);
    line(ctx, -2, -9, -5, 8, '#1b2828b0', 2);
    ellipse(ctx, 3, 0, zombie ? 7 : 8, zombie ? 6 : 7, dark);
    ellipse(ctx, 4, -.5, 6.5, 5.7, vertical(ctx, -6, 6, edge, shell, dark));
    if (zombie) {
      line(ctx, 8, -4.5, 9, -2, '#ffc09b', 1.4);
      line(ctx, 9, 2, 8, 4.5, '#ffc09b', 1.4);
      line(ctx, 3, -3, 0, -1, dark, 1);
    } else {
      rounded(ctx, 7, -5, 3, 10, 1, '#142524');
      line(ctx, 9, -4, 9, 4, mint, 1.6);
      rounded(ctx, 8, 4, 14, 4, 1, '#192426');
      line(ctx, 10, 4, 20, 4, '#b5c4af', 1);
      line(ctx, -5, -7, -2, -7, amber, 1.6);
    }
    if (entity.flash > 0) ellipse(ctx, 1, 0, 12, 10, '#ffdac8a0');
    ctx.restore();
  }

  function poster(time, color) {
    backdrop(ctx);
    ctx.fillStyle = vertical(ctx, 0, H, '#0c171b7a', '#101b1c0d', '#18221c34', '#081111');
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.translate(0, -32);
    const horizon = 352;
    poly(ctx, [[202, horizon], [226, horizon], [W + 68, H], [-66, H]], vertical(ctx, horizon, H, '#4a5348', '#263c36', '#101b1b'));
    poly(ctx, [[202, horizon], [117, 452], [-10, 578], [-10, 497]], '#152221');
    poly(ctx, [[226, horizon], [319, 424], [W, 473], [W, 626]], '#172524');
    line(ctx, 202, horizon, 5, 605, '#caa47b67', 2);
    line(ctx, 226, horizon, W - 13, 599, '#b6917266', 2);
    glow(ctx, 211, 368, 155, color + '77');
    for (const [x, y, size] of debris) {
      if (y < 368 || y > 665 || Math.abs(x - 214) > (y - horizon) * .9) continue;
      line(ctx, x, y, x + size * 2.4, y + 1, size % 2 ? '#d8bd8d49' : '#0c171aa0', size * .38);
    }
    for (const side of [-1, 1]) {
      for (let i = 0; i < 4; i += 1) {
        const x = 214 + side * (25 + i * 43);
        const y = 366 + i * 38;
        const lightY = y - (15 + i * 16);
        line(ctx, x, y, x, lightY, '#152222', 1 + i);
        line(ctx, x, lightY, x - side * (5 + i * 2), lightY, '#1d2727', 2);
        glow(ctx, x - side * 6, lightY + 2, 13 + i * 6, color + '9d');
        line(ctx, x - side * 5, lightY + 2, x - side * (7 + i * 2), lightY + 2, color, 1.5);
        line(ctx, x, y + 4, x + side * 6, y + 18, color + '50', 1 + i);
      }
    }
    for (let i = 0; i < 27; i += 1) {
      const y = horizon + 11 + (i * i * .39);
      const x = 213 + Math.sin(i * 61.3) * (y - horizon) * .74;
      ctx.globalAlpha = .55;
      actor({ x, z: y, type: ['walker', 'runner', 'brute'][i % 3], angle: 1.55 + Math.sin(i) * .55,
        walk: time * 5 + i }, .24 + (y - horizon) * .008);
      ctx.globalAlpha = 1;
    }
    const hero = { x: 208, z: 461 + Math.sin(time * 2.4) * 2, angle: -1.16, walk: Math.sin(time * 3) * .39 };
    glow(ctx, hero.x, hero.z + 10, 97, '#74f1bf77');
    ring(ctx, hero.x, hero.z + 7, 38, '#9bf2c65c', 1.5);
    ctx.save();
    ctx.translate(hero.x, hero.z);
    ctx.rotate(hero.angle);
    poly(ctx, [[27, 8], [129, -14], [129, 43]], '#ffc78022');
    line(ctx, 31, 8, 99, 8, '#ffd4974d');
    ctx.restore();
    actor(hero, 2.6);
    ctx.restore();
    for (let i = 0; i < 32; i += 1) {
      const x = (i * 97.27 + time * (3 + i % 6)) % W;
      const y = 224 + ((i * 31.13 - time * 12) % 316 + 316) % 316;
      ctx.globalAlpha = .15 + (Math.sin(time * 3 + i) + 1) * .18;
      ellipse(ctx, x, y, i % 4 ? 1 : 1.8, .9, i % 4 ? amber : mint);
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = vertical(ctx, 463, 740, '#08111100', '#08111177', '#081111');
    ctx.fillRect(0, 463, W, H - 463);
  }

  function spark(event, color, count, speed) {
    for (let i = 0; i < count; i += 1) {
      const a = Math.random() * TAU;
      const v = speed * (.3 + Math.random() * .7);
      effects.push({ x: event.x, z: event.z, vx: Math.cos(a) * v, vz: Math.sin(a) * v,
        life: .29 + Math.random() * .27, age: 0, color, type: 'spark' });
    }
  }

  function effect(event) {
    if (event.type === 'start') { effects.length = 0; shake = 0; }
    if (event.type === 'hit') spark(event, amber, 3, 68);
    if (event.type === 'kill') {
      spark(event, ENEMIES[event.enemy].skin, event.enemy === 'boss' ? 25 : 9, 132);
      effects.push({ ...event, life: .78, age: 0, color: gold, type: 'text',
        label: event.combo > 2 ? '+' + event.points + ' ×' + event.combo : '+' + event.points });
    }
    if (event.type === 'fire') effects.push({ ...event, age: 0, life: .09 });
    if (event.type === 'bomb' || event.type === 'rush') {
      effects.push({ ...event, age: 0, life: .55, color: event.type === 'bomb' ? ice : danger, type: 'wave' });
      spark(event, ice, 24, 245);
      shake = event.type === 'bomb' ? 11 : 4;
    }
    if (event.type === 'hurt') {
      spark(event, danger, 10, 160);
      effects.push({ ...event, age: 0, life: .38, type: 'damage' });
      shake = 6;
    }
    if (event.type === 'pickup') {
      spark(event, event.kind === 'xp' ? mint : amber, event.kind === 'xp' ? 3 : 12, 80);
      if (event.kind !== 'xp') {
        effects.push({ ...event, age: 0, life: .95, color: mint, type: 'text',
          label: { health: '+18 HP', bomb: '+1 PULSE', magnet: 'MAGNET' }[event.kind] });
      }
    }
    if (effects.length > 330) effects.splice(0, effects.length - 330);
  }

  function drawEffects(dt) {
    for (let i = effects.length - 1; i >= 0; i -= 1) {
      const fx = effects[i];
      fx.age += dt;
      const t = fx.age / fx.life;
      if (t >= 1) { effects.splice(i, 1); continue; }
      ctx.save();
      ctx.globalAlpha = 1 - t;
      if (fx.type === 'text') {
        ctx.font = '900 15px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.lineWidth = 3;
        ctx.strokeStyle = '#121b1a';
        ctx.fillStyle = fx.color;
        ctx.strokeText(fx.label, fx.x, fx.z - 17 - t * 31);
        ctx.fillText(fx.label, fx.x, fx.z - 17 - t * 31);
      } else if (fx.type === 'spark') {
        fx.x += fx.vx * dt;
        fx.z += fx.vz * dt;
        line(ctx, fx.x, fx.z, fx.x - fx.vx * .026, fx.z - fx.vz * .026, fx.color, 2);
      } else if (fx.type === 'fire') {
        const x = fx.x + Math.cos(fx.angle) * 22;
        const y = fx.z + Math.sin(fx.angle) * 22;
        glow(ctx, x, y, 27, '#ffc263c8');
        ellipse(ctx, x, y, 4, 3, '#ffedc1');
      } else if (fx.type === 'wave') {
        const radius = 8 + (fx.radius || 60) * (1 - (1 - t) ** 2);
        ring(ctx, fx.x, fx.z, radius, fx.color, 6 - 4 * t);
        ring(ctx, fx.x, fx.z, radius * .80, fx.color, 1);
      } else {
        const halo = ctx.createRadialGradient(W / 2, H / 2, 160, W / 2, H / 2, 436);
        halo.addColorStop(0, '#0000');
        halo.addColorStop(1, '#ff69439d');
        ctx.fillStyle = halo;
        ctx.fillRect(0, 0, W, H);
      }
      ctx.restore();
    }
  }

  function fit() {
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(canvas.clientWidth * ratio));
    const h = Math.max(1, Math.round(canvas.clientHeight * ratio));
    if (w !== canvas.width || h !== canvas.height) {
      canvas.width = w;
      canvas.height = h;
    }
    ctx.setTransform(w / W, 0, 0, h / H, 0, 0);
  }

  function render(s, stage, drones, time, dt, stick) {
    fit();
    if (s.phase === 'title') { poster(time, stage.accent); return; }
    if (accent !== stage.accent || (background.naturalWidth && !street.dataset.loaded)) {
      streetArt(stage.accent);
      accent = stage.accent;
      if (background.naturalWidth) street.dataset.loaded = 'true';
    }
    ctx.drawImage(street, 0, 0, W, H);
    ctx.save();
    if (!reduced.matches && shake > .1) {
      ctx.translate(Math.sin(time * 128) * shake * .58, Math.cos(time * 145) * shake * .52);
    }
    shake *= .80 ** (dt * 60);
    for (const drop of s.drops) {
      const color = { xp: mint, health: '#ff958b', bomb: amber, magnet: ice }[drop.kind];
      const y = drop.z + Math.sin(time * 6 + drop.x) * 1.5;
      const size = drop.kind === 'xp' ? 4 : 8;
      glow(ctx, drop.x, y, size * 3, color + '6d');
      poly(ctx, [[drop.x, y - size], [drop.x + size, y], [drop.x, y + size], [drop.x - size, y]], color);
      line(ctx, drop.x - size, y, drop.x, y - size, '#fcffdb', 1);
    }
    if (s.magnet > 0) ring(ctx, s.player.x, s.player.z, 30 + (time % .6) * 50, '#8bf0ffc0', 1.3);
    for (const drone of drones) {
      glow(ctx, drone.x, drone.z, 17, '#8df3cc8a');
      ellipse(ctx, drone.x, drone.z, 6, 4, mint);
      ellipse(ctx, drone.x, drone.z, 2, 2, '#e6fff6');
    }
    ring(ctx, s.player.x, s.player.z, 20, '#8ff2c78c', 1.5);
    const actors = [...s.enemies, s.player].sort((a, b) => a.z - b.z);
    for (const entity of actors) actor(entity);
    if (s.boss?.hp > 0) {
      const boss = s.boss;
      if (boss.rush > 4.65) ring(ctx, boss.x, boss.z, 31 + Math.sin(time * 17) * 3, danger, 2);
      rounded(ctx, boss.x - 24, boss.z - 33, 48, 4, 2, '#1e2524');
      rounded(ctx, boss.x - 24, boss.z - 33, Math.max(2, 48 * boss.hp / boss.maxHp), 4, 2, danger);
    }
    for (const b of s.bullets) {
      line(ctx, b.x - b.vx * 22, b.z - b.vz * 22, b.x, b.z, '#ff9c5987', 4);
      line(ctx, b.x - b.vx * 14, b.z - b.vz * 14, b.x, b.z, '#ffe8ae', 2);
    }
    drawEffects(dt);
    ctx.restore();
    if (stick) {
      ellipse(ctx, stick.x, stick.z, 39, 39, '#10191788');
      ring(ctx, stick.x, stick.z, 39, '#d2ecdb91', 1.4);
      ellipse(ctx, stick.x + stick.dx, stick.z + stick.dz, 15, 15, '#82e9bc96');
    }
  }

  return { render, effect };
}

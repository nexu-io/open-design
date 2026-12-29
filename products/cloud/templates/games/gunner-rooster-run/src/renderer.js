import { VIEW } from './config.js';

const { width: W, height: H, floor: FLOOR } = VIEW;
const TAU = Math.PI * 2;
const rand = Math.random;

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const background = new Image();
  background.src = './assets/bg.jpg';
  const particles = [];
  const popups = [];
  let shake = 0;

  function gradient(y, h, ...colors) {
    const paint = ctx.createLinearGradient(0, y, 0, y + h);
    colors.forEach((c, i) => paint.addColorStop(i / (colors.length - 1), c));
    return paint;
  }

  function draw(shape, fill, stroke, line = 2) {
    ctx.beginPath();
    shape();
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.lineWidth = line;
      ctx.strokeStyle = stroke;
      ctx.stroke();
    }
  }

  function plate(x, y, w, h, r, fill, stroke) {
    draw(() => ctx.roundRect(x, y, w, h, r), fill, stroke);
  }

  function oval(x, y, rx, ry, angle, fill, stroke, line) {
    draw(() => ctx.ellipse(x, y, rx, ry, angle, 0, TAU), fill, stroke, line);
  }

  function poly(points, fill, stroke, line) {
    draw(() => {
      ctx.moveTo(...points[0]);
      for (const point of points.slice(1)) ctx.lineTo(...point);
      ctx.closePath();
    }, fill, stroke, line);
  }

  const ink = '#172131';
  const iron = '#101c2b';
  const white = '#fff5da';

  function backdrop(game, time) {
    const { colors } = game.level;
    ctx.fillStyle = gradient(0, H, colors.sky, colors.haze, '#142133');
    ctx.fillRect(0, 0, W, H);
    if (background.naturalWidth) {
      const scale = Math.max(W / background.naturalWidth, H / background.naturalHeight);
      const w = background.naturalWidth * scale;
      const offset = 0.52 + game.camera / game.level.length * 0.18;
      ctx.drawImage(background, (W - w) * offset, 0, w, H);
    }
    ctx.fillStyle = gradient(0, H, '#10192a88', '#25394b00', '#14223733', '#0e1526');
    ctx.fillRect(0, 0, W, H);
    for (let i = 0; i < 28; i++) {
      const x = ((i * 71.21 + time * (5 + i % 3) - game.camera * 0.15) % W + W) % W;
      const y = 224 + (i * 43.8) % 335 - Math.sin(time * 1.2 + i) * 12;
      ctx.globalAlpha = 0.22 + (Math.sin(time * 2 + i) + 1) * 0.25;
      oval(x, y, i % 4 === 0 ? 1.8 : 0.9, 1, -0.3, colors.lamp);
    }
    ctx.globalAlpha = 1;
  }

  function terrain(game, left, right, time) {
    const { level } = game;
    const c = level.colors;
    for (const { x, w, y, ground } of level.terrain) {
      if (x + w < left || x > right) continue;
      const h = ground ? H - y + 30 : 25;
      plate(x, y + 5, w, h, 5, gradient(y, Math.min(h, 76), '#16222d', c.metal, iron), '#101522');
      for (let tile = Math.max(0, Math.floor((left - x) / 64)); tile * 64 < w && x + tile * 64 < right; tile++) {
        const tx = x + tile * 64;
        const tw = Math.min(64, x + w - tx);
        if (tw < 10) continue;
        plate(tx + 3, y + 12, tw - 6, ground ? 48 : 11, 3, '#121c2a77', '#14212a');
        if (ground) {
          poly([[tx + 7, y + 54], [tx + 19, y + 23], [tx + 26, y + 23], [tx + 14, y + 54]], '#6dacc019');
          plate(tx + tw - 21, y + 29, 12, 3, 1, c.edge + '65');
          plate(tx + tw - 21, y + 37, 12, 3, 1, c.edge + '35');
        }
      }
      plate(x, y, w, 10, 3, gradient(y, 10, c.edge, c.metal), '#172333');
      if (w > 24) {
        plate(x + 7, y + 2, w - 14, 1.5, 0.7, '#e6f5f76a');
        oval(x + 7, y + 6, 2, 2, 0, c.lamp);
        oval(x + w - 7, y + 6, 2, 2, 0, c.lamp);
      }
    }
    for (const [x, w] of level.pits) {
      if (x + w < left || x > right) continue;
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, FLOOR + 4, w, H - FLOOR);
      ctx.clip();
      ctx.fillStyle = gradient(FLOOR, 156, '#09101b', '#6c2537', '#e5684233');
      ctx.fillRect(x, FLOOR, w, H - FLOOR);
      for (let i = 0; i < 6; i++) {
        const vx = x + i * w / 5 + Math.sin(time * 4 + i) * 5;
        const vy = H - (time * (20 + i * 4) + i * 29) % 145;
        oval(vx, vy, 1.4, 5, 0, '#ffa34a88');
      }
      ctx.restore();
    }
    for (const [x, w] of level.spikes) {
      if (x + w < left || x > right) continue;
      const teeth = Math.round(w / 13);
      plate(x, FLOOR - 5, w, 6, 2, '#703747', ink);
      for (let i = 0; i < teeth; i++) {
        const span = w / teeth;
        const edge = x + i * span;
        poly([[edge, FLOOR - 3], [edge + span * 0.55, FLOOR - 20], [edge + span, FLOOR - 3]],
          gradient(FLOOR - 20, 17, '#fff5c0', '#f99075', '#7f394c'), '#442431', 1.4);
      }
    }
    const x = level.exit;
    if (x >= left - 50 && x <= right + 50) {
      const glow = ctx.createRadialGradient(x, FLOOR - 42, 2, x, FLOOR - 42, 60);
      glow.addColorStop(0, c.lamp + '70');
      glow.addColorStop(1, c.lamp + '00');
      oval(x, FLOOR - 42, 60, 60, 0, glow);
      plate(x - 26, FLOOR - 88, 52, 89, 10, gradient(FLOOR - 88, 89, c.edge, c.metal), ink);
      plate(x - 17, FLOOR - 79, 34, 79, 6, '#142438', c.lamp);
      ctx.save();
      ctx.globalAlpha = 0.5 + Math.sin(time * 5) * 0.2;
      poly([[x - 8, FLOOR - 59], [x + 8, FLOOR - 43], [x - 8, FLOOR - 27], [x - 8, FLOOR - 36],
        [x, FLOOR - 43], [x - 8, FLOOR - 50]], c.lamp);
      ctx.restore();
      plate(x - 11, FLOOR - 93, 22, 6, 3, c.lamp, ink);
    }
  }

  function feather(x, y, time) {
    ctx.save();
    ctx.translate(x, y + Math.sin(time * 4 + x * 0.04) * 3);
    ctx.rotate(0.48 + Math.sin(time * 3 + x) * 0.18);
    const glow = ctx.createRadialGradient(0, 0, 2, 0, 0, 17);
    glow.addColorStop(0, '#ffe49f85');
    glow.addColorStop(1, '#ffbc3800');
    oval(0, 0, 17, 17, 0, glow);
    draw(() => {
      ctx.moveTo(0, 11);
      ctx.bezierCurveTo(-12, 3, -6, -9, 3, -13);
      ctx.quadraticCurveTo(9, -8, 6, -2);
      ctx.lineTo(2, 0);
      ctx.lineTo(6, 0);
      ctx.quadraticCurveTo(4, 6, 0, 11);
    }, gradient(-13, 24, '#fff5b5', '#ffcb50', '#dc6b22'), '#a34c1f', 1);
    poly([[-1, 10], [0, -3], [3, -8], [1, 4], [1, 12]], '#fff0b0');
    ctx.restore();
  }

  function rooster(p, time, scale = 1, pose = false) {
    const walk = p.grounded ? Math.min(1, Math.abs(p.vx) / 200) : 0;
    const stride = Math.sin(time * 21) * 9 * walk;
    const bob = pose ? Math.sin(time * 3.4) * 1.6 : -Math.abs(stride) * 0.21;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.scale(scale * p.dir, scale);
    oval(1, 1, 34, 5, 0, '#070c178c');
    ctx.translate(0, bob);
    for (const [x, down] of [[-10, stride], [12, -stride]]) {
      const y = p.grounded ? -2 : -7;
      plate(x + down * 0.6, y - 11, 6, 13, 3, '#dc7b2e', ink);
      oval(x + down * 0.6 + 4, y, 8, 3.6, 0, '#ffbd68', ink, 1.7);
    }
    oval(-20, -24, 12, 26, -0.85, gradient(-48, 44, '#99e2bc', '#319a94', '#175869'), ink);
    oval(-24, -25, 9, 21, -1.19, gradient(-42, 33, '#76d9b5', '#368a8e', '#184958'), ink);
    oval(-20, -19, 8, 17, -1.40, gradient(-36, 27, '#62b5a9', '#245969'), ink);
    oval(0, -22, 25, 20, -0.12, gradient(-43, 41, '#fff5db', '#e8ba83', '#996c60'), ink, 2.5);
    plate(-12, -33, 8, 25, 3, '#75433b', ink);
    oval(17, -48, 16, 15, -0.24, gradient(-64, 31, '#fffae2', '#f6db9d', '#d59067'), ink, 2.4);
    draw(() => {
      ctx.moveTo(5, -56);
      ctx.bezierCurveTo(-1, -71, 4, -75, 9, -66);
      ctx.bezierCurveTo(8, -80, 17, -80, 20, -68);
      ctx.bezierCurveTo(26, -79, 32, -71, 26, -62);
      ctx.quadraticCurveTo(15, -65, 5, -56);
      ctx.closePath();
    }, gradient(-78, 23, '#ff9b78', '#e65053', '#a83555'), ink, 2.2);
    oval(26, -35, 5, 7, 0.3, '#dc5251', ink, 1.5);
    poly([[27, -53], [43, -46], [28, -40], [24, -45]], gradient(-53, 13, '#ffe592', '#dc782a'), ink, 1.8);
    poly([[26, -46], [42, -46], [29, -43]], '#a7502b');
    oval(22, -51, 6, 7, 0, '#fff9e8', ink, 1.3);
    oval(24, -51, 2.9, 4, 0, '#1b2635');
    oval(25, -53, 1, 1.5, 0, '#ffffff');
    poly([[15, -58], [29, -55], [29, -53], [16, -55]], '#433237');
    oval(8, -20, 17, 10, -0.3, gradient(-32, 25, '#f9db9e', '#ca8f67'), '#9b6553', 1.5);
    ctx.translate(-p.recoil * 5, 0);
    plate(14, -30, 23, 12, 4, gradient(-30, 12, '#86b8c1', '#26384c'), ink);
    plate(30, -32, 12, 16, 3, gradient(-32, 16, '#aecfd0', '#577b83', '#263649'), ink);
    plate(39, -30, 6, 11, 2, '#131b2a', '#7fb5b3');
    plate(0, -33, 29, 17, 5, gradient(-33, 17, '#70a4a9', '#43576a', '#233147'), ink);
    plate(2, -30, 21, 3, 1.5, '#bddde4');
    plate(13, -24, 11, 4, 1, '#ffcd60', '#4c3825');
    oval(4, -23, 2.4, 2.4, 0, '#73e7cb', ink, 1);
    ctx.restore();
  }

  function robot(enemy, time) {
    const { kind } = enemy;
    const sentry = kind === 'sentry';
    const hopper = kind === 'hopper';
    ctx.save();
    ctx.translate(enemy.x, enemy.y);
    ctx.scale(enemy.dir, 1);
    oval(0, 1, 19, 4, 0, '#10152299');
    const shell = enemy.flash > time ? '#fff6df' : sentry
      ? gradient(-35, 35, '#f5b27a', '#b76857', '#5a3a53')
      : hopper ? gradient(-35, 35, '#ecacae', '#a65c8b', '#533d70')
        : gradient(-35, 35, '#b8dba2', '#679b82', '#314953');
    if (sentry) {
      plate(-15, -11, 30, 12, 3, '#3d4054', ink);
      plate(-13, -43, 4, 12, 2, '#a2858d', ink);
      oval(-11, -43, 3, 3, 0, '#ffbf73');
    } else {
      plate(-16, -10, 12, 11, 4, '#526079', ink);
      plate(5, -10, 12, 11, 4, '#526079', ink);
      if (hopper) {
        oval(-12, -32, 5, 11, -0.36, shell, ink);
        oval(10, -31, 5, 11, 0.33, shell, ink);
      }
    }
    plate(-18, -33, 36, 28, 10, shell, ink);
    plate(-13, -29, 22, 3, 1.5, '#fff3d66e');
    plate(-9, -24, 25, 12, 5, '#2e2a42', ink);
    oval(7, -18, 3, 4, 0.2, sentry ? '#ffc484' : '#fceba5');
    if (!sentry) oval(-2, -18, 2, 3, 0.2, '#fceba5');
    if (sentry) plate(12, -26, 13, 8, 3, '#666476', ink);
    ctx.restore();
  }

  function effects(events, dt) {
    for (const { type, x, y, value, combo, dir } of events) {
      const colors = {
        feather: '#ffd369', kill: '#ffac76', fire: '#fff1b4', hit: '#ffc677',
        hurt: '#ff6e7c', land: '#c3d1be', jump: '#c3d1be', win: '#b7ffcf',
      };
      if (!colors[type]) continue;
      const count = { fire: 6, kill: 22, feather: 10, win: 45, hurt: 18 }[type] ?? 6;
      for (let i = 0; i < count && particles.length < 230; i++) {
        const angle = rand() * TAU;
        const speed = 24 + rand() * (type === 'win' ? 180 : 104);
        const life = 0.18 + rand() * (type === 'fire' ? 0.12 : 0.5);
        particles.push({ x, y, vx: Math.cos(angle) * speed + (dir || 0) * 110,
          vy: Math.sin(angle) * speed - 26, life, max: life, size: 1 + rand() * 3.4, color: colors[type] });
      }
      if (value) popups.push({ x, y: y - 8, label: combo > 1 ? '+' + value + ' ×' + combo : '+' + value,
        life: 0.75, color: colors[type] });
      if (type === 'hurt' || type === 'win' || type === 'kill') shake = Math.max(shake, type === 'hurt' ? 8 : 4);
    }
    shake = Math.max(0, shake - dt * 32);
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) { particles.splice(i, 1); continue; }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 155 * dt;
      ctx.globalAlpha = Math.min(1, p.life / p.max * 1.5);
      oval(p.x, p.y, p.size, p.size * 0.62, 0.45, p.color);
    }
    ctx.textAlign = 'center';
    ctx.font = '900 15px system-ui';
    for (let i = popups.length - 1; i >= 0; i--) {
      const popup = popups[i];
      popup.life -= dt;
      if (popup.life <= 0) { popups.splice(i, 1); continue; }
      popup.y -= dt * 41;
      ctx.globalAlpha = Math.min(1, popup.life * 4);
      ctx.lineWidth = 3;
      ctx.strokeStyle = ink;
      ctx.fillStyle = popup.color;
      ctx.strokeText(popup.label, popup.x, popup.y);
      ctx.fillText(popup.label, popup.x, popup.y);
    }
    ctx.globalAlpha = 1;
  }

  return {
    resize() {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = W * dpr;
      canvas.height = H * dpr;
    },
    reset() { particles.length = 0; popups.length = 0; shake = 0; },
    render(game, time, dt, events, reducedMotion) {
      ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
      backdrop(game, time);
      const title = game.phase === 'title';
      const camera = game.camera;
      const zoom = title ? 1 : 1.17;
      const left = camera - 24;
      const right = camera + W / zoom + 24;
      ctx.save();
      const tremor = reducedMotion ? 0 : shake;
      ctx.translate(0, title ? 0 : 524 - FLOOR * zoom);
      ctx.scale(zoom, zoom);
      ctx.translate(-camera + (rand() - 0.5) * tremor, (rand() - 0.5) * tremor * 0.7);
      terrain(game, left, right, time);
      if (title) {
        const spotlight = ctx.createRadialGradient(200, 454, 12, 200, 454, 146);
        spotlight.addColorStop(0, '#ffbd7866');
        spotlight.addColorStop(1, '#ffa66200');
        oval(200, 454, 146, 146, 0, spotlight);
        feather(90, 449, time);
        feather(316, 424, time + 1);
        rooster({ ...game.player, x: 194, y: FLOOR - 3 }, time, 2.38, true);
      } else {
        for (const f of game.level.feathers) if (!f.taken && f.x > left && f.x < right) feather(f.x, f.y, time);
        for (const e of game.level.enemies) if (e.hp > 0 && e.x > left && e.x < right) robot(e, game.time);
        for (const shot of game.shots) {
          const color = shot.hostile ? '#ff846f' : '#ffcc64';
          const spin = Math.atan2(shot.vy, shot.vx);
          oval(shot.x, shot.y, shot.hostile ? 12 : 16, 7, spin, color + '44');
          oval(shot.x, shot.y, shot.hostile ? 5 : 10, shot.hostile ? 3.6 : 2.2, spin, color);
          oval(shot.x, shot.y, 3, 1.4, spin, white);
        }
        const p = game.player;
        if (p.invulnerable > 0 && !reducedMotion && Math.floor(p.invulnerable * 14) % 2) ctx.globalAlpha = 0.48;
        if (p.y < H + 48) rooster(p, game.time);
        ctx.globalAlpha = 1;
        effects(events, game.phase === 'paused' ? 0 : dt);
      }
      ctx.restore();
    },
  };
}

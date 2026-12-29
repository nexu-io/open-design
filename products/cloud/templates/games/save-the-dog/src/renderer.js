import { FIELD, PALETTE as P, RULES } from './config.js';
import { clamp } from './game.js';

const { width: W, height: H, floor: FLOOR } = FIELD;
const TAU = Math.PI * 2;

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const background = new Image();
  background.src = './assets/bg.jpg';
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let particles = [];
  let labels = [];
  let shake = 0;
  let flash = 0;
  let time = 0;

  function resize() {
    const bounds = canvas.getBoundingClientRect();
    const scale = Math.min(2, devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(bounds.width * scale));
    canvas.height = Math.max(1, Math.round(bounds.height * scale));
  }

  function linear(x0, y0, x1, y1, ...stops) {
    const gradient = ctx.createLinearGradient(x0, y0, x1, y1);
    stops.forEach((color, index) => gradient.addColorStop(index / (stops.length - 1), color));
    return gradient;
  }

  function ellipse(x, y, rx, ry, fill, rotation = 0) {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, rotation, 0, TAU);
    ctx.fillStyle = fill;
    ctx.fill();
  }

  function line(points, width, color) {
    ctx.beginPath();
    points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.stroke();
  }

  function backgroundLayer() {
    if (background.complete && background.naturalWidth) {
      const cover = Math.max(W / background.naturalWidth, H / background.naturalHeight);
      const w = background.naturalWidth * cover;
      const h = background.naturalHeight * cover;
      ctx.drawImage(background, (W - w) / 2, (H - h) / 2, w, h);
    } else {
      ctx.fillStyle = linear(0, 0, 0, H, '#b3d9eb', '#82cfda', '#e6eab1', '#72a65d');
      ctx.fillRect(0, 0, W, H);
      ellipse(270, 109, 85, 85, '#ffefbf78');
      ellipse(37, 558, 238, 61, '#91bd74');
      ellipse(358, 574, 208, 67, '#57965e');
    }
    ctx.fillStyle = linear(0, 0, 0, H, '#fff3be32', '#d5fff000', '#cfffdf00', '#193b2580');
    ctx.fillRect(0, 0, W, H);
    const moteTime = reduced ? 0 : time;
    for (let i = 0; i < 24; i++) {
      const y = 82 + ((i * 87 - moteTime * (5 + i % 4)) % 484 + 484) % 484;
      const x = (i * 61 + 17) % W + Math.sin(moteTime + i) * 11;
      ellipse(x, y, 1.1 + i % 4 * .42, 1.1 + i % 4 * .42, i % 3 ? '#fff7c99a' : '#ffffffa0');
    }
  }

  function grass(y) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.bezierCurveTo(69, y - 5, 121, y - 2, 191, y);
    ctx.bezierCurveTo(270, y + 3, 341, y - 5, W, y);
    ctx.lineTo(W, H);
    ctx.lineTo(0, H);
    ctx.closePath();
    ctx.fillStyle = linear(0, y, 0, H, '#81ad57', '#3d7446', '#1a4735');
    ctx.fill();
    ctx.strokeStyle = '#e2ed8dba';
    ctx.lineWidth = 2;
    ctx.stroke();
    for (let i = 0; i < 51; i++) {
      const x = i * 17 % W;
      const base = y + 4 + (i * 29 % 70);
      const height = 3 + i % 8;
      line([[x - 3, base - height], [x, base], [x + 5, base - height - 2]], 1.25,
        i % 4 ? '#d5ef804e' : '#e5edb09c');
      if (i % 7 === 0) {
        ellipse(x - 4, base - 8, 3, 2, '#ffdb78');
        ellipse(x + 1, base - 10, 2, 3, '#fff4cc');
        ellipse(x - 1, base - 7, 2.1, 2.1, '#e0993c');
      }
    }
  }

  function rock([x, y, w, h]) {
    ctx.save();
    ctx.shadowColor = '#164f4272';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 8;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, [5, 5, 11, 11]);
    ctx.fillStyle = linear(0, y, 0, y + h, '#9dbda0', '#5d8772', '#31594e');
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    line([[x + 4, y + 5], [x + w - 4, y + 5]], 7, '#58844f');
    line([[x + 5, y + 2], [x + w - 5, y + 2]], 3, '#b9d976');
    for (let i = 0; i < w / 16 - 1; i++) {
      const px = x + 11 + i * 16;
      const py = y + 10 + i % 3 * 3;
      line([[px, py], [px + 4, py + 2], [px + 11, py + 1]], 1.4, '#c8d8ae50');
    }
    ctx.restore();
  }

  function hive([x, y, side]) {
    ctx.save();
    ctx.translate(x, y);
    line([[-side * 76, -31], [-side * 27, -31], [side * 8, -42]], 11, '#584833');
    line([[-side * 76, -34], [-side * 25, -34], [side * 8, -44]], 3.5, '#b99259');
    ellipse(-side * 21, -41, 13, 5, '#5a984f', -side * .35);
    ellipse(side * 13, -44, 12, 5, '#87ba61', -side * .53);
    line([[0, -35], [0, -17]], 5, '#977141');
    ctx.shadowColor = '#66482263';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 6;
    ellipse(0, 7, 27, 28, '#b25e25');
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    for (const [cy, rx, ry] of [[-13, 16, 8], [-5, 22, 9], [3, 27, 10], [12, 27, 10], [21, 23, 9], [28, 16, 6]]) {
      ellipse(0, cy, rx, ry, linear(-rx * .55, cy - ry, rx * .65, cy + ry, '#ffe69a', '#edac47', '#ae5628'));
      ellipse(-rx * .32, cy - ry * .44, rx * .32, 1.6, '#fff6b499', -.12);
    }
    ellipse(side * 7, 15, 10, 8, '#f5b54f');
    ellipse(side * 8, 15, 7.3, 6.5, '#64321e');
    ellipse(side * 8 + 1, 14, 4.3, 5, '#301e17');
    ctx.restore();
  }

  function pup(game) {
    const { x, y } = game.pup;
    const won = game.phase === 'victory';
    const hurt = game.phase === 'gameover';
    const t = reduced ? 0 : time;
    const bob = Math.sin(t * 4) * 1.6;
    ellipse(x + 3, y + 25, 34, 6, '#122c2370');
    ctx.save();
    ctx.translate(x, y + bob - (won ? Math.abs(Math.sin(t * 7)) * 7 : 0));
    const caramel = linear(-20, -23, 22, 26, '#ffe1a0', '#e8a45f', '#a66036');
    const fur = linear(-14, -26, 17, 25, '#fffbe1', '#ffe2a6', '#d58b52');
    const ears = linear(-20, -30, 26, 11, '#b88156', '#8b492f', '#4e3026');
    ctx.save();
    ctx.translate(27, 12);
    ctx.rotate(-.35 + Math.sin(t * (won ? 22 : 9)) * .47);
    line([[0, 7], [9, 0], [10, -12]], 10, caramel);
    line([[8, -6], [10, -12]], 6, '#ffe2a6');
    ctx.restore();
    ellipse(7, 11, 25, 16, caramel);
    ellipse(-15, 20, 9, 7, '#fff1c4');
    ellipse(12, 21, 9, 7, '#fff0c3');
    ellipse(1, 16, 9, 9, '#ffe9b7');
    ellipse(-5, 6, 19, 9, '#226458', .08);
    ellipse(-3, 11, 5.5, 5.5, '#f2a040');
    ellipse(-4, 9, 2.4, 1.2, '#fff3a1');
    ellipse(-20, -10, 11, 20, ears, .44);
    ellipse(19, -9, 10.5, 20, ears, -.48);
    ellipse(-20, -8, 4, 11, '#d59564', .44);
    ellipse(19, -7, 3.5, 10, '#bf7352', -.48);
    ellipse(-1, -10, 23, 20, fur);
    ellipse(10, -13, 11, 13, '#dd9858', -.27);
    ellipse(-10, -23, 9, 4, '#fffef0a0', -.31);
    ellipse(-14, -5, 4.4, 2.4, '#ed946f96');
    ellipse(15, -5, 4.2, 2.4, '#ec906eac');
    const eyeY = -12;
    const blink = !hurt && !won && time % 4.7 > 4.53;
    for (const ex of [-10, 10]) {
      if (blink || won || hurt) {
        line([[ex - 3, eyeY], [ex, eyeY + (won ? -3 : 2)], [ex + 3, eyeY]], 2.1, '#35231f');
      } else {
        ellipse(ex, eyeY, 3.3, 4.5, '#32231f');
        ellipse(ex - .9, eyeY - 1.35, 1.2, 1.2, '#fff9e8');
      }
    }
    ellipse(-1, 0, 12, 7.6, '#fff2cc');
    ellipse(-1, -2, 4.9, 3.5, '#382826');
    ellipse(-2.4, -3, 1.7, .9, '#fff2da9e');
    if (hurt) ellipse(-1, 5, 2.5, 2.7, '#523428');
    else {
      line([[-5, 3], [-2, 5], [2, 5], [4, 3]], 1.45, '#663e30');
      ellipse(0, 5, 2.5, 3.1, '#e5827b');
    }
    ctx.restore();
  }

  function beeSprite(bee, preview = false) {
    const { x, y, vx, vy, id } = bee;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(clamp(Math.atan2(vy, Math.abs(vx)), -.78, .78) * (vx < 0 ? -1 : 1));
    if (vx < 0) ctx.scale(-1, 1);
    const flap = reduced ? .6 : .33 + .67 * Math.abs(Math.sin(time * 45 + id * 2.3));
    const size = preview ? 1.17 : 1;
    ctx.scale(size, size);
    ellipse(-3, -6, 4, 9 * flap, '#efffffde', -.6);
    ellipse(1, -7, 3.5, 8 * flap, '#daf9fae3', .5);
    line([[-8, 0], [-12, 1], [-9, 3]], 2, '#794126');
    ellipse(-2, 1, 9, 7, linear(0, -5, 0, 8, '#fff09a', '#ffbd49', '#d27429'));
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(-2, 1, 9, 7, 0, 0, TAU);
    ctx.clip();
    line([[-8, -6], [-5, 0], [-7, 7]], 3.2, '#68402a');
    line([[-2, -7], [1, 0], [-1, 8]], 3, '#704227');
    ctx.restore();
    ellipse(5, 0, 5.4, 5.4, '#fcd265');
    ellipse(7, -.5, 2.15, 2.7, '#3c261c');
    ellipse(7.7, -.9, .7, .8, '#fff9dc');
    line([[5, -4], [2, -4.9]], 1.5, '#63381f');
    ctx.restore();
  }

  function shield(game) {
    if (!game.stroke.length) return;
    const solid = game.mode === 'defend';
    const points = game.stroke.map(({ x, y }) => [x, y]);
    if (points.length === 1) {
      ellipse(...points[0], 6, 6, P.shield);
      ellipse(...points[0], 2.6, 2.6, '#f5fff0');
      return;
    }
    ctx.save();
    ctx.shadowColor = solid ? '#2af1ca' : '#158c6e';
    ctx.shadowBlur = solid ? 14 : 6;
    line(points, 13, P.shieldEdge);
    ctx.shadowBlur = 0;
    line(points, 9.2, solid ? P.shield : '#7deec4');
    line(points.map(([x, y]) => [x, y - 1.7]), 2.8, '#e5fff0cc');
    if (!solid) {
      ellipse(...points.at(-1), 8.5, 8.5, '#9cffe356');
      ellipse(...points.at(-1), 4.2, 4.2, '#efffed');
    }
    ctx.restore();
  }

  function guide({ x, y }) {
    ctx.save();
    ctx.setLineDash([4, 7]);
    ctx.beginPath();
    ctx.moveTo(x - 50, y + 25);
    ctx.bezierCurveTo(x - 51, y - 79, x + 51, y - 79, x + 50, y + 25);
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#215c4699';
    ctx.stroke();
    ctx.restore();
    ellipse(x - 50, y + 23, 4.5, 4.5, '#286749');
    ellipse(x + 50, y + 23, 4.5, 4.5, '#286749');
  }

  function burst(x, y, color, count, gravity = 120) {
    if (reduced) count = Math.ceil(count / 3);
    for (let i = 0; i < count && particles.length < 200; i++) {
      const angle = Math.random() * TAU;
      const speed = 20 + Math.random() * (gravity ? 115 : 240);
      const life = .28 + Math.random() * (gravity ? .52 : 1.1);
      particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 20,
        size: 1.1 + Math.random() * 3.2, life, max: life, color, gravity });
    }
  }

  function effect({ type, x, y, points, combo }) {
    if (type === 'ink') burst(x, y, P.mint, 5);
    if (type === 'seal') {
      burst(x, y, P.mint, 19);
      flash = .14;
    }
    if (type === 'spawn') burst(x, y, P.gold, 4);
    if (type === 'bounce') {
      burst(x, y, combo > 2 ? P.gold : P.mint, 6);
      if (labels.length < 12 && (combo === 1 || combo % 3 === 0)) {
        labels.push({ x: clamp(x, 70, W - 70), y, life: .85, text: combo === 1 ? '+' + points : '×' + combo + ' COMBO' });
      }
      if (combo % 4 === 0) shake = Math.max(shake, 2.5);
    }
    if (type === 'sting') {
      burst(x, y, P.sting, 26);
      shake = 8;
    }
    if (type === 'win') {
      burst(x, y, P.gold, 38, 0);
      burst(x, y, P.mint, 30, 0);
      burst(x, y, P.cream, 25, 0);
    }
  }

  function effects(dt) {
    for (const p of particles) {
      p.life -= dt;
      if (p.life <= 0) continue;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += p.gravity * dt;
      ctx.globalAlpha = Math.min(1, p.life / p.max * 1.65);
      ellipse(p.x, p.y, p.size, p.size * .69, p.color, p.y);
    }
    particles = particles.filter(p => p.life > 0);
    for (const label of labels) {
      label.life -= dt;
      label.y -= dt * 27;
      ctx.globalAlpha = clamp(label.life * 2.8, 0, 1);
      ctx.font = '900 14px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = '#193a32';
      ctx.fillStyle = P.cream;
      ctx.strokeText(label.text, label.x, label.y - 12);
      ctx.fillText(label.text, label.x, label.y - 12);
    }
    labels = labels.filter(label => label.life > 0);
    ctx.globalAlpha = 1;
  }

  function render(game, dt, cursor) {
    time += dt;
    shake = Math.max(0, shake - dt * 28);
    flash = Math.max(0, flash - dt);
    ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    backgroundLayer();
    ctx.save();
    if (shake && !reduced) ctx.translate(Math.sin(time * 130) * shake, Math.cos(time * 140) * shake * .4);
    grass(FLOOR);
    for (const platform of game.stage.rocks || []) rock(platform);
    const title = game.phase === 'title';
    for (const [x, y, side] of game.stage.hives) hive([x, title && y < 321 ? y + 109 : y, side]);
    const showGuide = game.mode === 'draw' && !game.stroke.length && (game.level === 0 || title);
    if (showGuide) guide(game.pup);
    pup(game);
    if (game.mode === 'draw' && game.phase !== 'paused') {
      game.stage.hives.forEach(([x, y, side], group) => {
        for (let i = 0; i < (title ? 3 : 2); i++) {
          const t = (reduced ? 0 : time) * (1.1 + i * .22) + i * 2.5 + group;
          const centerY = title && y < 321 ? y + 109 : y;
          beeSprite({ id: i, x: x + side * (28 + i * 15 + Math.sin(t) * 20),
            y: centerY + 22 + i * 8 + Math.cos(t * 1.6) * 20, vx: side * Math.cos(t),
            vy: Math.sin(t) * .35 }, title);
        }
      });
    }
    for (const bee of game.bees) beeSprite(bee);
    shield(game);
    if (cursor && game.phase === 'playing' && game.mode === 'draw') {
      ellipse(cursor.x, cursor.y, 8, 8, '#1d5c58');
      ellipse(cursor.x, cursor.y, 5.7, 5.7, '#e3ffee');
      ellipse(cursor.x, cursor.y, 2.2, 2.2, '#2cb595');
    }
    if (flash > 0 && !reduced) {
      ctx.globalAlpha = flash;
      ctx.fillStyle = P.mint;
      ctx.fillRect(0, FIELD.ceiling, W, FLOOR - FIELD.ceiling);
      ctx.globalAlpha = 1;
    }
    effects(dt);
    ctx.restore();
  }

  function reset() {
    particles = [];
    labels = [];
    shake = 0;
    flash = 0;
  }

  resize();
  return { resize, render, effect, reset };
}

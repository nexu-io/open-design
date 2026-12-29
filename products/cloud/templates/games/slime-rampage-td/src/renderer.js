import { FIELD, RULES, SLIMES } from './config.js';

const { width: W, height: H, turretX, turretY, gateY } = FIELD;
const TAU = Math.PI * 2;
const ink = '#071914';
const lime = '#d8ff79';
const mint = '#80ffce';
const amber = '#ffcc63';
const decor = Array.from({ length: 36 }, (_, i) => ({
  x: (i * 89.51) % W, y: 34 + (i * 133.13) % 650, seed: i * 1.17
}));

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const bg = new Image();
  bg.src = './assets/bg.jpg';
  const bits = [], labels = [], rings = [], arcs = [];
  let shake = 0, recoil = 0;
  const fallback = ctx.createLinearGradient(0, 0, 0, H);
  fallback.addColorStop(0, '#102e32');
  fallback.addColorStop(.55, '#234b3d');
  fallback.addColorStop(1, '#071b14');
  const veil = ctx.createLinearGradient(0, 0, 0, H);
  veil.addColorStop(0, 'rgba(4,19,16,.79)');
  veil.addColorStop(.31, 'rgba(5,23,19,.24)');
  veil.addColorStop(.54, 'rgba(9,21,20,.16)');
  veil.addColorStop(.78, 'rgba(3,19,16,.64)');
  veil.addColorStop(1, '#071813');
  const edge = ctx.createRadialGradient(207, 340, 115, 207, 340, 390);
  edge.addColorStop(0, 'transparent');
  edge.addColorStop(1, 'rgba(3,15,14,.69)');

  function oval(x, y, rx, ry, fill, angle = 0) {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, angle, 0, TAU);
    ctx.fillStyle = fill;
    ctx.fill();
  }

  function line(points, color, thickness) {
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    for (const point of points.slice(1)) ctx.lineTo(...point);
    ctx.strokeStyle = color;
    ctx.lineWidth = thickness;
    ctx.stroke();
  }

  function diamond(x, y, size, color) {
    ctx.beginPath();
    ctx.moveTo(x, y - size);
    ctx.lineTo(x + size * .65, y);
    ctx.lineTo(x, y + size);
    ctx.lineTo(x - size * .65, y);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  }

  function round(x, y, w, h, r, fill, stroke, lineWidth = 1) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.lineWidth = lineWidth;
      ctx.strokeStyle = stroke;
      ctx.stroke();
    }
  }

  function background(time) {
    ctx.fillStyle = fallback;
    ctx.fillRect(0, 0, W, H);
    if (bg.naturalWidth) {
      const scale = Math.max(W / bg.naturalWidth, H / bg.naturalHeight);
      ctx.drawImage(bg, (W - bg.naturalWidth * scale) * .79, (H - bg.naturalHeight * scale) / 2,
        bg.naturalWidth * scale, bg.naturalHeight * scale);
    }
    ctx.fillStyle = veil;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = edge;
    ctx.fillRect(0, 0, W, H);
    for (const dot of decor) {
      ctx.globalAlpha = .17 + .28 * (.5 + .5 * Math.sin(time * 2 + dot.seed));
      diamond(dot.x + Math.sin(time + dot.seed) * 9, dot.y + Math.cos(time * .73 + dot.seed) * 8,
        1 + dot.seed % 2, dot.seed % 3 > 1.4 ? mint : lime);
    }
    ctx.globalAlpha = 1;
  }

  function slime(x, y, r, palette, squash, tilt, anger, time, flash = false) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(tilt);
    ctx.scale(1 + squash, 1 - squash);
    const gel = ctx.createRadialGradient(-r * .35, -r * .73, r * .09, 0, -r * .25, r * 1.27);
    [0, .32, .73, 1].forEach((stop, index) => gel.addColorStop(stop, palette[index]));
    ctx.beginPath();
    ctx.moveTo(-r * .99, r * .39);
    ctx.bezierCurveTo(-r * 1.02, -r * .06, -r * .73, -r * .84, -r * .21, -r * .93);
    ctx.bezierCurveTo(r * .40, -r * 1.08, r * .82, -r * .65, r * .99, r * .24);
    ctx.bezierCurveTo(r * 1.18, r * .89, r * .47, r * .96, -.04 * r, r * .93);
    ctx.bezierCurveTo(-r * .66, r * 1.01, -r * 1.13, r * .77, -r * .99, r * .39);
    ctx.closePath();
    ctx.fillStyle = flash ? '#f0fff3' : gel;
    ctx.fill();
    ctx.lineWidth = Math.max(1.7, r * .052);
    ctx.strokeStyle = palette[3];
    ctx.stroke();
    ctx.save();
    ctx.clip();
    oval(0, r * .87, r, r * .23, '#13332f40');
    oval(-r * .36, -r * .57, r * .31, r * .092, '#ffffffc4', -.48);
    oval(r * .48, -r * .55, r * .09, r * .043, '#ffffff96', .53);
    oval(r * .68, r * .52, r * .18, r * .061, '#ffffff57', -.37);
    oval(-r * .73, r * .43, r * .11, r * .046, '#ffdfbd90');
    oval(r * .74, r * .36, r * .11, r * .046, '#ffdfbd90');
    const blink = Math.sin(time * 1.73 + x) > .989 ? .1 : 1;
    for (const side of [-1, 1]) {
      const ex = r * side * .36;
      oval(ex, r * .106, r * .154, r * .211 * blink, '#112520', side * (anger ? .23 : -.1));
      oval(ex - r * .036, r * (.105 - .075 * blink), r * .053, r * .06 * blink, '#fbffe8');
      if (anger) line([[ex - r * .16, r * (-.19 + side * .10)], [ex + r * .16, r * (-.19 - side * .10)]], '#253b23', r * .062);
    }
    ctx.beginPath();
    ctx.moveTo(-r * .15, r * .38);
    ctx.quadraticCurveTo(0, r * (.44 - anger * .15), r * .15, r * .35);
    ctx.quadraticCurveTo(r * .05, r * .69, -r * .1, r * .49);
    ctx.fillStyle = '#25302c';
    ctx.fill();
    oval(r * .019, r * .486, r * .069, r * .026, '#f77883', -.13);
    ctx.restore();
    ctx.restore();
  }

  function crown(x, y, r) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(.12);
    ctx.beginPath();
    ctx.moveTo(-r * .51, 0);
    ctx.lineTo(-r * .66, -r * .52);
    ctx.lineTo(-r * .29, -r * .31);
    ctx.lineTo(0, -r * .7);
    ctx.lineTo(r * .28, -r * .32);
    ctx.lineTo(r * .62, -r * .53);
    ctx.lineTo(r * .49, 0);
    ctx.closePath();
    const gold = ctx.createLinearGradient(0, -r * .7, 0, 0);
    gold.addColorStop(0, '#fff397');
    gold.addColorStop(1, '#d98831');
    ctx.fillStyle = gold;
    ctx.fill();
    ctx.strokeStyle = '#5d401e';
    ctx.lineWidth = 2;
    ctx.stroke();
    diamond(0, -r * .25, r * .12, '#fffadd');
    ctx.restore();
  }

  function titleScene(time, level) {
    const glow = ctx.createRadialGradient(204, 335, 17, 204, 335, 186);
    glow.addColorStop(0, '#a4f14c38');
    glow.addColorStop(.54, '#66dfab22');
    glow.addColorStop(1, '#68e79700');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 190, W, 280);
    ctx.beginPath();
    ctx.ellipse(201, 380, 148, 24, 0, 0, TAU);
    ctx.strokeStyle = '#baf47d42';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(201, 380, 126, 19, 0, 0, TAU);
    ctx.strokeStyle = '#baf47d23';
    ctx.stroke();
    const cast = [
      [93, 321, 49, SLIMES.dart.palette, -.23, 1.1],
      [314, 330, 50, (level > 2 ? SLIMES.ember : SLIMES.bramble).palette, .22, 3.1],
      [201, 311, 87, SLIMES.jelly.palette, -.07, 0]
    ];
    for (const [x, base, r, palette, angle, seed] of cast) {
      const bob = Math.sin(time * 2.8 + seed);
      oval(x, base + r * .8, r * .83, r * .16, '#041a17a3');
      slime(x, base + bob * 8, r, palette, bob * .036, angle + Math.sin(time * 1.7 + seed) * .04,
        seed === 0 ? .75 : 0, time);
    }
    for (let i = 0; i < 9; i += 1) {
      const dot = decor[i];
      const size = 2 + Math.sin(time * 2 + i) * 1.9;
      const x = 38 + (dot.x * .83 + 19) % 325, y = 256 + dot.y % 117;
      diamond(x, y, size, i % 2 ? lime : mint);
    }
  }

  function arena(time) {
    ctx.fillStyle = '#122e282d';
    ctx.fillRect(22, 109, W - 44, gateY - 109);
    for (let i = 0; i < 5; i += 1) {
      const x = 51 + i * 75;
      ctx.setLineDash([2, 12]);
      line([[x, 117], [x, gateY - 11]], '#a2e6b438', 1);
      ctx.setLineDash([]);
      diamond(x, 109, 4, '#afe58b88');
    }
    const ground = ctx.createLinearGradient(0, gateY - 1, 0, H);
    ground.addColorStop(0, '#182c23');
    ground.addColorStop(1, '#0c211a');
    ctx.fillStyle = ground;
    ctx.fillRect(0, gateY, W, H - gateY);
    for (let i = 0; i < 5; i += 1) {
      const x = 14 + i * 78;
      round(x, gateY - 3, 67, 9, 2, '#1b352c', '#739a5c76');
      diamond(x + 33, gateY + 1, 3, '#b8ea73be');
    }
    oval(turretX, turretY + 6, 64, 31, '#05171188');
    ctx.beginPath();
    ctx.ellipse(turretX, turretY + 1, 61, 25, 0, 0, TAU);
    ctx.strokeStyle = '#76ce9e42';
    ctx.stroke();
    for (let i = 0; i < 10; i += 1) {
      diamond(19 + i * 41, 660, 2, 'rgba(112,226,164,' + (.16 + .08 * Math.sin(time * 4 + i)) + ')');
    }
  }

  function turret(game) {
    const angle = Math.atan2(game.cursor.y - turretY, game.cursor.x - turretX);
    const light = game.charge >= RULES.pulseCost ? amber : mint;
    ctx.save();
    ctx.translate(turretX, turretY);
    oval(0, 8, 40, 19, '#030b0bbf');
    round(-32, -7, 64, 22, 9, '#17352e', '#547868', 1.5);
    oval(0, -3, 29, 16, '#475b41');
    oval(0, -7, 25, 13, '#819e62');
    ctx.rotate(angle);
    const metal = ctx.createLinearGradient(0, -15, 0, 15);
    metal.addColorStop(0, '#c7e386');
    metal.addColorStop(.3, '#799a5f');
    metal.addColorStop(1, '#314a39');
    ctx.translate(-recoil * 7, 0);
    round(-15, -14, 42, 28, 8, metal, '#17271f', 2);
    round(14, -9, 24, 18, 5, '#a6ba79', '#34493c', 2);
    round(29, -10, 11, 20, 4, '#2d4844', '#82996b');
    round(-5, -6, 20, 12, 4, '#263f34', '#a3be77');
    round(0, -2, 10, 4, 2, light);
    line([[19, -4], [30, -4]], '#ecf8b0', 1.5);
    if (recoil > .15) diamond(43, 0, recoil * 10, '#edffbb');
    ctx.restore();
  }

  function enemyArt(enemy, time) {
    const { x, y, hop, spec, depth, hp, maxHp, seed, type } = enemy;
    const r = spec.radius;
    oval(x, depth + r * .76, r * (1 - hop * .012), 5 + r * .11, '#071c18a8');
    slime(x, y, r, spec.palette, (8 - hop) * .011, Math.sin(time * 4 + seed) * .105,
      type === 'jelly' ? .25 : 1, time, enemy.flash > 0);
    if (type === 'crown') crown(x, y - r * .69, r);
    if (hp < maxHp || type === 'crown') {
      round(x - r * .73, y + r + 9, r * 1.46, 4, 2, '#101f1b');
      round(x - r * .73, y + r + 9, r * 1.46 * hp / maxHp, 4, 2, spec.palette[0]);
    }
  }

  function coinArt(drop, time) {
    const spin = 3 + Math.abs(Math.cos(time * 7 + drop.x)) * 7;
    ctx.globalAlpha = drop.life > 1.8 ? 1 : .53 + Math.cos(time * 19) * .42;
    oval(drop.x, drop.y + 11, 10, 3, '#251b17a0');
    oval(drop.x, drop.y, spin + 2, 12, '#7b441e');
    oval(drop.x, drop.y - 1, spin, 10.5, '#eaa641');
    oval(drop.x - 1, drop.y - 2, spin * .72, 8.1, '#ffda71');
    diamond(drop.x, drop.y - 2, 4.4, '#a35f25');
    ctx.globalAlpha = 1;
  }

  function emit(event, reduced) {
    const { type, x, y, color, label } = event;
    if (type === 'fire') recoil = 1;
    if (type === 'pulse') {
      arcs.push({ nodes: [{ x: turretX, y: turretY - 15 }, ...event.nodes], life: .43 });
      for (const node of event.nodes) rings.push({ ...node, life: .52, max: .52, color: mint, range: 62 });
    }
    if (type === 'breach' || type === 'pulse' || event.heavy) shake = reduced ? 0 : type === 'breach' ? 9 : 5;
    if (type === 'pop' || type === 'breach' || type === 'hit' || type === 'fire' || type === 'coin') {
      const count = type === 'pop' ? 18 : type === 'breach' ? 13 : 5;
      for (let i = 0; i < count; i += 1) {
        const a = Math.random() * TAU, speed = 28 + Math.random() * (type === 'pop' ? 148 : 86);
        const life = .21 + Math.random() * .42;
        bits.push({ x, y, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, life, max: life,
          size: 1 + Math.random() * 4.8, color: color || (type === 'coin' ? amber : lime) });
      }
      if (type === 'pop' || type === 'breach') rings.push({ x, y, life: .42, max: .42, range: 43, color });
    }
    if (label) labels.push({ x, y, label, life: .84, color: type === 'coin' ? amber : '#f4ffe0' });
  }

  function effects(dt) {
    for (let i = bits.length - 1; i >= 0; i -= 1) {
      const bit = bits[i];
      bit.life -= dt;
      if (bit.life <= 0) { bits.splice(i, 1); continue; }
      bit.x += bit.vx * dt;
      bit.y += bit.vy * dt;
      bit.vy += dt * 145;
      ctx.globalAlpha = bit.life / bit.max;
      diamond(bit.x, bit.y, bit.size * (.5 + ctx.globalAlpha * .5), bit.color);
    }
    for (let i = rings.length - 1; i >= 0; i -= 1) {
      const ring = rings[i];
      ring.life -= dt;
      if (ring.life <= 0) { rings.splice(i, 1); continue; }
      ctx.globalAlpha = ring.life / ring.max;
      ctx.beginPath();
      ctx.arc(ring.x, ring.y, 5 + ring.range * (1 - ctx.globalAlpha), 0, TAU);
      ctx.lineWidth = 2 * ctx.globalAlpha + .5;
      ctx.strokeStyle = ring.color;
      ctx.stroke();
    }
    for (let i = arcs.length - 1; i >= 0; i -= 1) {
      const arc = arcs[i];
      arc.life -= dt;
      if (arc.life <= 0) { arcs.splice(i, 1); continue; }
      ctx.globalAlpha = Math.min(1, arc.life * 4);
      const points = [[arc.nodes[0].x, arc.nodes[0].y]];
      for (let j = 1; j < arc.nodes.length; j += 1) {
        const a = arc.nodes[j - 1], b = arc.nodes[j];
        for (let k = 1; k < 6; k += 1) {
          const s = k / 6;
          points.push([a.x + (b.x - a.x) * s + Math.sin(k * 7 + arc.life * 32) * 10, a.y + (b.y - a.y) * s]);
        }
        points.push([b.x, b.y]);
      }
      ctx.shadowBlur = 18;
      ctx.shadowColor = mint;
      line(points, '#6bf4be', 6);
      line(points, '#eefff4', 2);
      ctx.shadowBlur = 0;
    }
    ctx.font = '900 15px system-ui, sans-serif';
    ctx.textAlign = 'center';
    for (let i = labels.length - 1; i >= 0; i -= 1) {
      const tag = labels[i];
      tag.life -= dt;
      if (tag.life <= 0) { labels.splice(i, 1); continue; }
      const y = Math.max(117, tag.y - (1 - tag.life) * 43);
      ctx.globalAlpha = Math.min(1, tag.life * 4);
      ctx.lineWidth = 4;
      ctx.strokeStyle = ink;
      ctx.strokeText(tag.label, tag.x, y);
      ctx.fillStyle = tag.color;
      ctx.fillText(tag.label, tag.x, y);
    }
    ctx.globalAlpha = 1;
  }

  function draw(game, time, dt) {
    ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    background(time);
    if (game.phase === 'title') {
      titleScene(time, game.level);
      return;
    }
    recoil = Math.max(0, recoil - dt * 6);
    shake = Math.max(0, shake - dt * 28);
    ctx.save();
    ctx.translate(Math.sin(time * 119) * shake, Math.cos(time * 93) * shake * .55);
    arena(time);
    game.enemies.forEach(enemy => enemyArt(enemy, time));
    game.drops.forEach(drop => coinArt(drop, time));
    for (const shot of game.shots) {
      const end = [shot.x - shot.vx * 25, shot.y - shot.vy * 25];
      ctx.shadowBlur = 11;
      ctx.shadowColor = lime;
      line([end, [shot.x, shot.y]], '#baf567', 4);
      line([end, [shot.x, shot.y]], '#faffd9', 1.3);
      ctx.shadowBlur = 0;
    }
    const { x, y } = game.cursor;
    ctx.beginPath();
    ctx.arc(x, y, game.firing ? 9 : 12, 0, TAU);
    ctx.lineWidth = 1.3;
    ctx.strokeStyle = '#eeffbcbf';
    ctx.stroke();
    diamond(x, y, 2, '#eefea4');
    turret(game);
    effects(dt);
    ctx.restore();
  }

  return { draw, emit, reset() { bits.length = labels.length = rings.length = arcs.length = 0; shake = recoil = 0; } };
}

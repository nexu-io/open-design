import { FIELD, PALETTE, STAGES } from './config.js';

const TAU = Math.PI * 2;
const { width: W, height: H, x: CX, y: CY } = FIELD;
const polar = (r, a) => [r * Math.cos(a), r * Math.sin(a)];

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const scenery = document.createElement('canvas');
  scenery.width = W;
  scenery.height = H;
  const bg = scenery.getContext('2d');
  const image = new Image();
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const stars = Array.from({ length: 155 }, (_, i) => ({
    x: ((i * 179 + i * i * 23) % W), y: ((i * 109 + i * i * 41) % H),
    size: i % 13 === 0 ? 2 : .65, phase: i * 2.87,
  }));
  const particles = [], labels = [], rings = [];
  let time = 0, shake = 0, flare = 0, flash = 0, pixelScale = 1;

  function resize() {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const density = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(rect.width * density);
    canvas.height = Math.round(rect.height * density);
    pixelScale = canvas.width / W;
  }

  function paintScenery() {
    const sky = bg.createLinearGradient(0, 0, W, H);
    sky.addColorStop(0, '#0a1025');
    sky.addColorStop(.48, '#141638');
    sky.addColorStop(1, '#15102e');
    bg.fillStyle = sky;
    bg.fillRect(0, 0, W, H);
    if (image.naturalWidth) {
      const fit = Math.max(W / image.naturalWidth, H / image.naturalHeight);
      const w = image.naturalWidth * fit, h = image.naturalHeight * fit;
      bg.globalAlpha = .54;
      bg.drawImage(image, (W - w) / 2, (H - h) / 2, w, h);
      bg.globalAlpha = 1;
    }
    const haze = bg.createRadialGradient(886, 361, 0, 886, 361, 575);
    haze.addColorStop(0, '#34448470');
    haze.addColorStop(.57, '#221e5570');
    haze.addColorStop(1, '#07091dd9');
    bg.fillStyle = haze;
    bg.fillRect(0, 0, W, H);
    const shade = bg.createLinearGradient(0, 0, 0, H);
    shade.addColorStop(0, '#060919a8');
    shade.addColorStop(.37, '#080c253b');
    shade.addColorStop(.79, '#090d2338');
    shade.addColorStop(1, '#080b1bdd');
    bg.fillStyle = shade;
    bg.fillRect(0, 0, W, H);
  }

  image.onload = paintScenery;
  image.src = './assets/bg.jpg';
  paintScenery();

  function polygon(points, fill, stroke, thickness = 1) {
    ctx.beginPath();
    points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = thickness; ctx.stroke(); }
  }

  function arc(r, from, to, color, width = 1) {
    ctx.beginPath();
    ctx.arc(0, 0, r, from, to);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  }

  function line(x, y, x2, y2, color, width = 1) {
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x2, y2);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  }

  function diamond(x, y, r, color) {
    polygon([[x, y-r], [x+r*.72, y], [x, y+r], [x-r*.72, y]], color);
  }

  function orbit(x, y, title) {
    ctx.save();
    ctx.translate(x, y);
    const glow = ctx.createRadialGradient(0, 0, 14, 0, 0, 290);
    glow.addColorStop(0, '#63ffcc2e');
    glow.addColorStop(.42, '#347fbd20');
    glow.addColorStop(1, '#7561fd00');
    ctx.fillStyle = glow;
    ctx.fillRect(-290, -290, 580, 580);

    const radii = title ? [90, 130, 172, 216, 265] : [77, 114, 171, 245, 316];
    for (const r of radii) arc(r, 0, TAU, '#9faff32d');
    ctx.setLineDash([3, 8]);
    arc(title ? 190 : 102, 0, TAU, '#8aaaf259');
    ctx.setLineDash([]);
    for (let i = 0; i < 48; i += 1) {
      const a = TAU * i / 48;
      const r = title ? 216 : 245;
      line(...polar(r-3, a), ...polar(r+(i % 6 === 0 ? 9 : 3), a), '#aabcf651');
    }
    for (let i = 0; i < 4; i += 1) {
      const a = i * TAU / 4;
      line(...polar(54, a), ...polar(330, a), '#8b9fe027');
    }
    arc(title ? 172 : 114, time * .31, time * .31 + 1.5, '#72ffd483', 2);
    arc(title ? 216 : 171, -time * .2 + 2, -time * .2 + 3.08, '#b294fa85', 2);
    arc(title ? 265 : 316, time * .15 + 4, time * .15 + 5.38, '#88d5fa69', 2);
    for (let i = 0; i < 3; i += 1) {
      const a = time * (.32 + i * .15) + i * 2.3;
      const [ox, oy] = polar(radii[i + 1], a);
      ctx.shadowColor = i === 1 ? PALETTE.violet : PALETTE.mint;
      ctx.shadowBlur = 17;
      diamond(ox, oy, i === 1 ? 5 : 4, ctx.shadowColor);
    }
    ctx.restore();
  }

  function core(x, y, scale, angle, hp, title) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    const mint = hp < .38 ? PALETTE.rose : PALETTE.mint;
    const halo = ctx.createRadialGradient(0, 0, 0, 0, 0, 102);
    halo.addColorStop(0, '#9bfff3a1');
    halo.addColorStop(.47, hp < .38 ? '#ff5b8d50' : '#58eacc55');
    halo.addColorStop(1, '#61f6e000');
    ctx.fillStyle = halo;
    ctx.fillRect(-102, -102, 204, 204);

    ctx.rotate(time * .19);
    ctx.shadowColor = '#040718';
    ctx.shadowBlur = 22;
    ctx.shadowOffsetY = 9;
    for (let i = 0; i < 6; i += 1) {
      ctx.rotate(TAU / 6);
      const metal = ctx.createLinearGradient(41, -24, 69, 24);
      metal.addColorStop(0, '#d3e9ff');
      metal.addColorStop(.26, '#516490');
      metal.addColorStop(.52, '#263254');
      metal.addColorStop(1, '#10142d');
      polygon([[38,-24], [54,-18], [64,-8], [64,8], [54,19], [38,24], [46,5], [46,-5]], metal, '#8499c789');
      line(58, -5, 58, 5, i % 2 ? PALETTE.violet : mint, 2);
    }
    ctx.shadowOffsetY = 0;
    arc(48, 0, TAU, '#121d3a', 5);
    arc(51, 0, TAU, '#bffcf180', 1);
    ctx.shadowColor = mint;
    ctx.shadowBlur = 18 + flare * 24;
    const top = [Math.sin(time * .9) * 5, -37], bottom = [-top[0], 37];
    const left = [-31, -5], right = [31, 5], middle = [top[0] * 1.8, 2];
    polygon([top, right, bottom, left], '#54bcae', '#e7fff6', 1.6);
    polygon([top, middle, left], '#b6fff3');
    polygon([top, right, middle], '#58c6df');
    polygon([left, middle, bottom], '#51ddbe');
    polygon([middle, right, bottom], '#28798f');
    polygon([top, middle, bottom], '#e3ffed', '#d4fff2', .9);
    ctx.shadowBlur = 0;
    ctx.rotate(-time * .19);
    if (!title) {
      ctx.rotate(angle);
      const muzzle = ctx.createLinearGradient(45, -8, 72, 9);
      muzzle.addColorStop(0, '#759fc4');
      muzzle.addColorStop(.46, '#dcfff4');
      muzzle.addColorStop(1, '#3cb49c');
      polygon([[42,-7], [60,-8], [73,-4], [73,4], [60,8], [42,7]], muzzle, '#8dfce0');
      if (flare > 0) {
        ctx.globalAlpha = flare;
        diamond(76, 0, 12, PALETTE.white);
      }
    }
    ctx.restore();
  }

  function enemyShape(enemy) {
    const r = enemy.radius;
    ctx.save();
    ctx.translate(enemy.x, enemy.y);
    ctx.rotate(enemy.kind === 'rock' ? enemy.spin : enemy.angle);
    ctx.shadowColor = enemy.color;
    ctx.shadowBlur = enemy.flash > 0 ? 25 : 10;
    const face = ctx.createLinearGradient(-r, -r, r * .6, r);
    face.addColorStop(0, enemy.flash > 0 ? '#ffffff' : enemy.color);
    face.addColorStop(.48, enemy.kind === 'rock' ? '#675067' : '#353955');
    face.addColorStop(1, '#15162e');
    if (enemy.kind === 'rock') {
      const pts = Array.from({ length: 8 }, (_, i) => polar(r * (.82 + .16 * Math.cos(i * 5 + enemy.seed)), i * TAU / 8));
      polygon(pts, face, enemy.color);
      polygon([pts[0], pts[1], pts[2], [-4, 8], [3,-6]], '#190f2c66');
      polygon([pts[4], pts[5], pts[6], [1,-7], [-9,1]], '#fcca952e');
      line(...pts[5], -1, -7, '#fff0af94');
      line(-1, -7, 5, 4, enemy.color, 1.5);
      line(5, 4, ...pts[1], '#ffb786a5');
    } else {
      const heavy = enemy.kind === 'warden' || enemy.kind === 'frigate';
      const tail = ctx.createLinearGradient(-2.25*r, 0, -r*.33, 0);
      tail.addColorStop(0, '#00000000');
      tail.addColorStop(1, enemy.color);
      const pulse = .75 + .24 * Math.sin(time * 27 + enemy.seed);
      polygon([[-r*.4,-r*.16], [-r*2.16*pulse,0], [-r*.4,r*.16]], tail);
      polygon([[r*1.22,0], [r*.23,-r*.48], [-r*.65,-r], [-r*.96,-r*.74],
        [-r*.67,0], [-r*.96,r*.74], [-r*.65,r], [r*.23,r*.48]], face, enemy.color, 1.4);
      polygon([[r*.92,0], [-r*.37,-r*.27], [-r*.64,0], [-r*.37,r*.27]], '#171a3b', '#d9d2fa89');
      polygon([[r*.57,0], [-r*.25,-r*.14], [-r*.25,r*.14]], enemy.color);
      if (heavy) {
        for (const side of [-1, 1]) {
          line(-r*.66, side*r*.72, r*.21, side*r*.37, enemy.color, 2.5);
          diamond(-r*.44, side*r*.45, r*.15, '#f0eafa');
        }
      }
    }
    ctx.restore();
    if (enemy.hp < enemy.maxHp && enemy.maxHp >= 4) {
      line(enemy.x-r*.72, enemy.y-r-8, enemy.x+r*.72, enemy.y-r-8, '#1e2644', 3);
      line(enemy.x-r*.72, enemy.y-r-8, enemy.x-r*.72+1.44*r*enemy.hp/enemy.maxHp, enemy.y-r-8, enemy.color, 2);
    }
  }

  function burst(x, y, color, count, strength) {
    count = reduced ? Math.ceil(count / 3) : count;
    for (let i = 0; i < count && particles.length < 350; i += 1) {
      const angle = Math.random() * TAU;
      const speed = strength * (.22 + Math.random() * .83);
      const life = .23 + Math.random() * .5;
      particles.push({ x, y, dx: Math.cos(angle)*speed, dy: Math.sin(angle)*speed, color, life, max: life, size: 1 + Math.random()*3 });
    }
  }

  function event(type, item = {}) {
    if (type === 'fire') {
      flare = 1;
      const [x, y] = polar(75, item.angle);
      burst(CX + x, CY + y, PALETTE.mint, 5, 145);
    }
    if (type === 'hit') burst(item.x, item.y, item.color, 6, 130);
    if (type === 'destroy' || type === 'breach') {
      const breach = type === 'breach';
      burst(item.x, item.y, item.color, breach ? 39 : 27, breach ? 280 : 240);
      rings.push({ x: item.x, y: item.y, color: item.color, life: .4, max: .4, size: item.radius + 39 });
      labels.push({ x: item.x, y: item.y - 15, color: breach ? PALETTE.rose : item.color, life: .95,
        text: breach ? '−' + item.damage + ' CORE' : '+' + item.points + (item.combo > 1 ? '   ×' + item.combo : '') });
      shake = Math.max(shake, breach ? 12 : item.kind === 'warden' ? 8 : 3);
      if (breach) flash = .67;
    }
    if (type === 'victory' || type === 'upgrade') {
      rings.push({ x: CX, y: CY, color: PALETTE.mint, life: .75, max: .75, size: 250 });
      burst(CX, CY, PALETTE.mint, type === 'victory' ? 65 : 26, 280);
    }
  }

  function clear() {
    particles.length = labels.length = rings.length = 0;
    shake = flare = flash = 0;
  }

  function effects(dt) {
    for (const p of particles) {
      p.life -= dt;
      p.x += p.dx * dt;
      p.y += p.dy * dt;
      ctx.globalAlpha = Math.max(0, p.life / p.max);
      diamond(p.x, p.y, p.size, p.color);
    }
    for (const ring of rings) {
      ring.life -= dt;
      ctx.save();
      ctx.translate(ring.x, ring.y);
      ctx.globalAlpha = Math.max(0, ring.life / ring.max);
      arc(9 + ring.size * (1 - ring.life / ring.max), 0, TAU, ring.color, 2);
      ctx.restore();
    }
    ctx.font = '800 19px system-ui';
    ctx.textAlign = 'center';
    for (const label of labels) {
      label.life -= dt;
      label.y -= dt * 35;
      ctx.globalAlpha = Math.max(0, label.life * 1.55);
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#0a1126';
      ctx.strokeText(label.text, label.x, label.y);
      ctx.fillStyle = label.color;
      ctx.fillText(label.text, label.x, label.y);
    }
    for (const list of [particles, rings, labels]) {
      for (let i = list.length - 1; i >= 0; i -= 1) if (list[i].life <= 0) list.splice(i, 1);
    }
    ctx.globalAlpha = 1;
  }

  function readyScene(x, y, compact) {
    orbit(x, y, true);
    core(x, y, 1.27, 0, 1, true);
    for (let i = 0; i < 5; i += 1) {
      const a = i * TAU / 5 + time * (i % 2 ? .052 : -.073);
      const [dx, dy] = polar(161 + (i * 41) % 108, a);
      enemyShape({ x: x + dx, y: y + dy, kind: i % 2 ? 'scout' : 'rock',
        angle: a + Math.PI / 2, spin: a * 2, seed: i * 3, radius: i === 2 ? 24 : 15,
        color: i % 2 ? PALETTE.rose : PALETTE.amber });
    }
    if (!compact) {
      ctx.fillStyle = '#9ee5e0';
      ctx.font = '600 11px system-ui';
      ctx.textAlign = 'left';
      line(x+14, y+134, x+55, y+174, '#63d8c385');
      line(x+55, y+174, x+139, y+174, '#63d8c385');
      ctx.fillText('GALACTIC CORE', x+62, y+165);
    }
  }

  function draw(game, dt, compact) {
    time += dt * (reduced ? .45 : 1);
    shake = Math.max(0, shake - dt * 42);
    flash = Math.max(0, flash - dt * 2.3);
    flare = Math.max(0, flare - dt * 8.7);
    ctx.setTransform(pixelScale, 0, 0, canvas.height / H, 0, 0);
    ctx.drawImage(scenery, 0, 0);
    for (const star of stars) {
      ctx.globalAlpha = .26 + .21 * Math.sin(time * 1.6 + star.phase);
      ctx.fillStyle = star.size > 1 ? '#abdcff' : '#c0c7f2';
      ctx.fillRect(star.x, star.y, star.size, star.size);
    }
    ctx.globalAlpha = 1;

    if (game.phase === 'title') {
      readyScene(compact ? CX : 914, compact ? 347 : 356, compact);
      return;
    }

    ctx.save();
    if (!reduced) ctx.translate(Math.sin(time * 141) * shake, Math.cos(time * 127) * shake * .6);
    orbit(CX, CY, false);
    const [dx, dy] = polar(160, game.heading);
    ctx.setLineDash([3, 8]);
    line(CX + dx * .46, CY + dy * .46, CX + dx, CY + dy, '#a6ffec6b');
    ctx.setLineDash([]);
    for (const enemy of game.enemies) enemyShape(enemy);
    for (const shot of game.shots) {
      ctx.save();
      ctx.shadowColor = shot.color;
      ctx.shadowBlur = 15;
      ctx.lineCap = 'round';
      line(shot.x - shot.dx * 31, shot.y - shot.dy * 31, shot.x, shot.y, shot.color, 5);
      line(shot.x - shot.dx * 21, shot.y - shot.dy * 21, shot.x, shot.y, PALETTE.white, 2);
      ctx.restore();
    }
    core(CX, CY, .83, game.heading, game.hp / game.maxHp, false);
    effects(dt);
    ctx.restore();
    if (game.phase === 'playing' && game.cursor === 0 && game.spawnIn > .12) {
      ctx.fillStyle = '#d7fbff';
      ctx.font = '750 22px system-ui';
      ctx.textAlign = 'center';
      ctx.fillText(STAGES[game.selected].name.toUpperCase() + '   /   WAVE ' + (game.wave + 1), CX, 182);
    }
    if (flash && !reduced) {
      ctx.strokeStyle = 'rgba(255, 74, 123, ' + flash + ')';
      ctx.lineWidth = 14;
      ctx.strokeRect(0, 0, W, H);
    }
  }

  resize();
  return { draw, resize, event, clear };
}

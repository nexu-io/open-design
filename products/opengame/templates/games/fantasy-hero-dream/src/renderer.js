import { heroes } from './config.js';

const TAU = Math.PI * 2;

export function createRenderer(canvas, reducedMotion) {
  const c = canvas.getContext('2d', { alpha: false });
  const image = new Image();
  image.src = './assets/bg.jpg';
  let w = 1, h = 1, density = 1, time = 0, shake = 0, scene = 0;
  const particles = [];
  const flashes = [];
  const motes = Array.from({ length: 34 }, (_, i) => ({
    x: (i * .618034) % 1, y: (i * .381968) % 1, phase: i * 2.39996, size: 0.7 + i % 4 * .43,
  }));

  function resize() {
    w = canvas.clientWidth || 1;
    h = canvas.clientHeight || 1;
    density = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(w * density);
    canvas.height = Math.round(h * density);
  }

  function gradient(x, y, x2, y2, colors) {
    const g = c.createLinearGradient(x, y, x2, y2);
    colors.forEach((color, i) => g.addColorStop(i / (colors.length - 1), color));
    return g;
  }

  function polygon(points, color, stroke = '#151221', weight = 1.5) {
    c.beginPath();
    points.forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y));
    c.closePath();
    c.fillStyle = color;
    c.fill();
    if (stroke) {
      c.strokeStyle = stroke;
      c.lineWidth = weight;
      c.stroke();
    }
  }

  function ellipse(x, y, rx, ry, color) {
    c.beginPath();
    c.ellipse(x, y, rx, ry, 0, 0, TAU);
    c.fillStyle = color;
    c.fill();
  }

  function glow(x, y, radius, color) {
    const g = c.createRadialGradient(x, y, 0, x, y, radius);
    g.addColorStop(0, color);
    g.addColorStop(1, 'transparent');
    ellipse(x, y, radius, radius, g);
  }

  function diamond(x, y, sx, sy, color, stroke) {
    polygon([[x, y - sy], [x + sx, y], [x, y + sy], [x - sx, y]], color, stroke);
  }

  function line(points, color, width) {
    c.beginPath();
    points.forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y));
    c.strokeStyle = color;
    c.lineWidth = width;
    c.stroke();
  }

  function ring(x, y, radius, color, power = 1) {
    c.save();
    c.translate(x, y);
    c.scale(1, .30);
    c.strokeStyle = color;
    c.globalAlpha = power;
    for (const offset of [0, 6]) {
      c.beginPath();
      c.arc(0, 0, Math.max(1, radius - offset), 0, TAU);
      c.lineWidth = offset ? 1 : 2;
      c.stroke();
    }
    c.rotate(time * .3);
    for (let i = 0; i < 8; i++) {
      c.rotate(TAU / 8);
      diamond(radius, 0, 3, 5, color, null);
    }
    c.restore();
  }

  function backdrop(tint) {
    c.fillStyle = gradient(0, 0, w * .88, h, ['#201731', '#204046', '#41353a', '#111420']);
    c.fillRect(0, 0, w, h);
    if (image.complete && image.naturalWidth) {
      const scale = Math.max(w / image.naturalWidth, h / image.naturalHeight);
      const iw = image.naturalWidth * scale, ih = image.naturalHeight * scale;
      c.drawImage(image, (w - iw) * .64, (h - ih) * .5, iw, ih);
    } else {
      for (let i = 0; i < 8; i++) {
        const x = (i * 107) % w;
        polygon([[x - 33, h], [x - 11, h * .46], [x - 32, h * .25], [x + 8, h * .40], [x + 23, h * .29], [x + 5, h]], '#111d2970', null);
      }
    }
    c.fillStyle = gradient(0, 0, 0, h, ['#100e2c68', tint + '36', '#1013237e', '#10131f']);
    c.fillRect(0, 0, w, h);
    const rim = c.createRadialGradient(w * .53, h * .47, w * .18, w * .53, h * .48, h * .62);
    rim.addColorStop(0, '#090b1500');
    rim.addColorStop(1, '#090b15df');
    c.fillStyle = rim;
    c.fillRect(0, 0, w, h);
  }

  function figure(x, y, scale, index, active) {
    const hero = heroes[index];
    ellipse(x, y + 1, 31 * scale, 8 * scale, '#0b0c18a0');
    c.save();
    c.translate(x, y - Math.sin(time * 3 + index) * 1.6 * scale);
    c.scale(scale, scale);
    if (active) c.rotate(index === 0 ? .11 : -.08);
    const armor = gradient(-24, -57, 25, -14, ['#f4e9c7', '#9aaec4', '#3b4c68', '#171f36']);
    const clothColors = [
      ['#ca6174', '#6b2847', '#29182d'],
      ['#ae85e0', '#574483', '#28223f'],
      ['#84c7a4', '#366b61', '#192c3a'],
    ];
    const cloth = gradient(-32, -77, 30, -12, clothColors[index]);
    const wind = Math.sin(time * 4 + index) * 6;
    polygon([[-13, -62], [17, -67], [34 + wind, -7], [9, -13], [-5, -4], [-28 + wind, -8]], cloth);
    line([[-14, -49], [-24 + wind, -10], [-5, -7]], clothColors[index][0] + '99', 1.1);
    polygon([[-13, -34], [-1, -30], [-3, -4], [-13, -2], [-18, -5]], armor);
    polygon([[3, -30], [15, -34], [20, -5], [10, -1], [5, -4]], armor);
    polygon([[-14, -62], [14, -62], [19, -48], [11, -31], [-11, -31], [-20, -49]], index === 0 ? armor : cloth);
    line([[-13, -37], [0, -32], [12, -37]], '#debd80', 2);
    polygon([[-13, -87], [10, -91], [19, -78], [12, -64], [3, -60], [-11, -66], [-18, -78]], index === 0 ? armor : cloth);
    polygon([[-11, -79], [12, -81], [11, -71], [3, -66], [-8, -71]], gradient(-10, -81, 13, -62, ['#ffd9ae', '#c68175', '#5f405b']));
    if (index === 0) {
      polygon([[-16, -82], [-9, -91], [7, -93], [17, -83], [14, -75], [-1, -80], [-13, -75]], armor);
      polygon([[-17, -57], [-31, -48], [-29, -29], [-17, -20], [-6, -32], [-7, -51]], armor);
      line([[-17, -54], [-28, -47], [-26, -31], [-17, -24], [-9, -33]], '#e6c388', 1.2);
      diamond(-19, -40, 5, 9, '#ffe0a1', '#8f6352');
      polygon([[20, -40], [40, -82], [42, -97], [32, -88], [13, -44]], gradient(12, -44, 41, -83, ['#a0aabd', '#f9e8bf', '#fff9e2']));
      line([[17, -45], [35, -86], [42, -95]], '#ffffed', 1);
      line([[12, -47], [26, -40]], '#ffd688', 4);
    } else {
      polygon([[-18, -79], [-14, -94], [5, -103], [16, -91], [20, -76], [7, -85], [-3, -86]], cloth);
      line([[-15, -82], [-4, -89], [7, -88], [17, -81]], hero.color, 1.05);
      line([[21, -6], [31, -74]], '#432c43', 5);
      line([[22, -8], [32, -74]], '#cfaa7a', 1.8);
      glow(32, -82, 23, hero.color + '88');
      diamond(32, -82, 9, 14, hero.color, '#fbefdc');
      diamond(32, -83, 3, 8, '#fff6eb', null);
      line([[14, -56], [22, -45], [28, -53]], clothColors[index][0], 6);
    }
    if (index === 0) line([[-11, -79], [-4, -77], [0, -79], [9, -78]], '#302435', 1.5);
    else ellipse(5, -77, 1.6, 1.0, '#37283d');
    line([[-7, -62], [0, -58], [8, -62]], '#faf0cf85', 1.1);
    line([[-9, -28], [-11, -11]], hero.color + '77', 1.15);
    line([[10, -28], [13, -11]], hero.color + '77', 1.15);
    diamond(0, -54, 3, 5, hero.color, null);
    c.restore();
  }

  function foe(x, y, scale, level, attack, alive) {
    c.save();
    c.globalAlpha = alive ? 1 : .23;
    c.translate(x, y);
    const warning = attack > 0 && attack < .85;
    ellipse(0, 2, scale * 53, scale * 12, '#080c18bc');
    ring(0, 1, scale * 58, warning ? '#ff977b' : level.tint, warning ? .9 : .38);
    c.translate(0, Math.sin(time * 2.4) * 3 * scale);
    c.scale(scale, scale);
    const tint = level.tint;
    const plate = gradient(-50, -115, 55, -34, [tint, '#46506d', '#25263c', '#191625']);
    const core = gradient(-13, -95, 30, -44, ['#dbd1d0', tint, '#364558', '#1a192e']);
    const beast = level.kind === 'fang';
    const floating = level.kind === 'prism' || level.kind === 'sovereign';
    const armored = level.kind === 'knight';
    if (floating) {
      polygon([[-38, -94], [-26, -116], [-12, -100], [-24, -65], [-46, -45], [-68, -35]], plate);
      polygon([[38, -94], [26, -116], [12, -100], [24, -65], [46, -45], [68, -35]], plate);
      diamond(0, -59, 29, 47, core);
      for (const side of [-1, 1]) diamond(side * 48, -71 + Math.sin(time * 4 + side) * 5, 8, 20, tint, '#f9e8df');
    } else if (beast) {
      polygon([[-51, -72], [-33, -91], [-13, -81], [20, -81], [46, -59], [66, -71], [54, -45], [38, -37], [44, -9], [29, -5], [19, -33], [-17, -36], [-25, -5], [-40, -8], [-36, -41]], plate);
      polygon([[-68, -54], [-54, -80], [-57, -101], [-39, -83], [-28, -89], [-39, -57], [-57, -47]], core);
      line([[-62, -60], [-50, -61], [-45, -67]], '#fff3ca', 2);
    } else {
      polygon([[-25, -44], [-5, -39], [-10, -12], [-24, -5], [-36, -8]], plate);
      polygon([[7, -39], [26, -47], [37, -10], [23, -5], [13, -13]], plate);
      polygon([[-33, -97], [26, -100], [38, -72], [22, -38], [-22, -39], [-38, -71]], core);
      polygon([[-32, -95], [-48, -108], [-57, -83], [-52, -45], [-62, -25], [-40, -31], [-29, -57], [-20, -74]], plate);
      polygon([[32, -95], [48, -108], [57, -83], [52, -45], [62, -25], [40, -31], [29, -57], [20, -74]], plate);
      for (const side of [-1, 1]) {
        line([[side * 47, -102], [side * 53, -84], [side * 42, -64], [side * 45, -43]], tint, 1.3);
        line([[side * 29, -88], [side * 18, -74], [side * 12, -64], [side * 18, -50]], '#f3dac18f', 1.25);
        diamond(side * 44, -76, 2.6, 5, tint, null);
      }
      if (armored) {
        polygon([[46, -45], [61, -102], [59, -121], [51, -109], [40, -46]], armorGradient(tint));
        line([[35, -50], [52, -43]], '#e6c48e', 3);
      } else {
        polygon([[-14, -91], [-26, -111], [-23, -125], [-13, -110], [-2, -102]], plate);
        polygon([[14, -91], [29, -114], [22, -132], [20, -112], [4, -103]], plate);
      }
    }
    if (!beast) {
      polygon([[-15, -102], [0, -114], [15, -102], [17, -86], [6, -77], [-8, -79], [-18, -90]], plate);
      line([[-10, -94], [-4, -91], [0, -94], [8, -92], [12, -96]], '#fff0c2', 2);
    }
    const jewelX = beast ? -24 : 0;
    glow(jewelX, -63, 27, tint + '99');
    diamond(jewelX, -63, 7, 12, tint, '#f7e7d0');
    diamond(jewelX - 1, -66, 2, 4, '#fff2d1', null);
    c.restore();
  }

  function armorGradient(tint) {
    return gradient(40, -44, 61, -111, ['#422d4c', tint, '#ffe8bd']);
  }

  function portal(x, y, radius, tint) {
    glow(x, y, radius * 1.5, '#64cbb86b');
    c.save();
    c.translate(x, y);
    c.rotate(time * .17);
    for (const [offset, alpha] of [[0, .50], [8, .34], [17, .20]]) {
      c.globalAlpha = alpha;
      c.beginPath();
      c.arc(0, 0, radius - offset, 0, TAU);
      c.strokeStyle = tint;
      c.stroke();
    }
    c.globalAlpha = .75;
    for (let i = 0; i < 12; i++) {
      c.rotate(TAU / 12);
      diamond(radius, 0, 5, 2, tint, null);
    }
    c.restore();
    diamond(x, y, 12, 24, '#eaf2b9aa', '#f9e2a6');
    glow(x, y, 31, '#ffdc9190');
  }

  const layout = (title) => ({
    enemy: [w * .67, h * .52],
    heroes: title
      ? [[w * .50, h * .72], [w * .25, h * .68], [w * .73, h * .69]]
      : [[w * .43, h * .69], [w * .20, h * .70], [w * .67, h * .73]],
  });

  function emit(event) {
    if (event.type === 'begin') {
      particles.length = flashes.length = 0;
      shake = 0;
      scene = reducedMotion ? 0 : .4;
      return;
    }
    const { type, hero, damage, combo, healing, guarded, score } = event;
    if (!['strike', 'ally', 'ultimate', 'heal', 'enemy', 'clear', 'victory'].includes(type)) return;
    const points = layout(false);
    const friendly = type === 'enemy' || type === 'heal';
    const [x, foot] = friendly ? points.heroes[type === 'heal' ? 2 : 0] : points.enemy;
    const y = foot - 40;
    const color = type === 'enemy' ? '#ff9a91' : heroes[hero]?.color ?? '#ffdc90';
    const big = ['ultimate', 'clear', 'victory', 'heal'].includes(type);
    const count = reducedMotion ? 0 : big ? 25 : type === 'ally' ? 5 : 12;
    for (let i = 0; i < count; i++) {
      const a = Math.random() * TAU, speed = 22 + Math.random() * (big ? 154 : 94);
      particles.push({ x, y, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed - 26, life: .25 + Math.random() * .50, color });
    }
    const caption = damage === undefined ? '' : guarded ? 'GUARD −' + damage : (friendly ? '−' : '') + damage;
    const title = type === 'ultimate' || type === 'heal' ? heroes[hero].skill.toUpperCase()
      : type === 'victory' ? 'DAWN RESTORED' : type === 'clear' ? 'STAGE CLEAR' : combo > 1 ? combo + ' HIT COMBO' : '';
    flashes.push({ x, y, life: .86, color, big, type, caption: healing ? '+' + healing : caption, title, score });
    if (!reducedMotion && (big || type === 'enemy')) shake = big ? 5 : 2.5;
  }

  function effects(dt) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) { particles.splice(i, 1); continue; }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 90 * dt;
      c.globalAlpha = Math.min(1, p.life * 3);
      diamond(p.x, p.y, 2, 3, p.color, null);
    }
    c.globalAlpha = 1;
    for (let i = flashes.length - 1; i >= 0; i--) {
      const f = flashes[i];
      f.life -= dt;
      if (f.life <= 0) { flashes.splice(i, 1); continue; }
      const age = .86 - f.life;
      c.globalAlpha = Math.min(1, f.life * 2.5);
      if (!reducedMotion && age < .32) {
        glow(f.x, f.y, (f.big ? 48 : 23) + age * 85, f.color + '77');
        if (f.type === 'strike' || f.type === 'ultimate') {
          c.beginPath();
          c.ellipse(f.x, f.y, 30 + age * 86, 11 + age * 13, -.77, -.7, Math.PI + .5);
          c.strokeStyle = f.color;
          c.lineWidth = (f.big ? 6 : 3) * (1 - age / .32);
          c.stroke();
        }
      }
      c.textAlign = 'center';
      c.lineJoin = 'round';
      c.strokeStyle = '#171120';
      c.lineWidth = 4;
      c.fillStyle = f.color;
      const labelX = Math.min(w - 70, Math.max(70, f.x));
      const labelY = f.y - 15 - (reducedMotion ? 0 : age * 52);
      c.font = '700 23px Georgia, serif';
      c.strokeText(f.caption, labelX, labelY);
      c.fillText(f.caption, labelX, labelY);
      c.font = '750 10px system-ui, sans-serif';
      const titleY = labelY - (f.caption ? 22 : 0);
      c.strokeText(f.title, labelX, titleY);
      c.fillText(f.title, labelX, titleY);
      if (f.score && f.type !== 'ally') {
        const points = '+' + f.score + ' SCORE';
        c.fillStyle = '#ffe4ab';
        c.strokeText(points, labelX, labelY + 16);
        c.fillText(points, labelX, labelY + 16);
      }
    }
    c.globalAlpha = 1;
  }

  function draw(game, dt) {
    if (!reducedMotion) time += dt;
    const { state } = game;
    const title = state.phase === 'title';
    const level = game.level();
    const points = layout(title);
    const scale = Math.min(w / 390, h / 700);
    c.setTransform(density, 0, 0, density, 0, 0);
    backdrop(level.tint);
    for (const mote of motes) {
      const x = mote.x * w + Math.sin(time * .7 + mote.phase) * 14;
      const y = (mote.y * .75 + .14) * h + Math.cos(time + mote.phase) * 13;
      c.globalAlpha = .31 + .27 * Math.sin(time * 1.3 + mote.phase);
      glow(x, y, mote.size * 4, '#ffde88a0');
      ellipse(x, y, mote.size * .65, mote.size * .65, '#ffeab4');
    }
    c.globalAlpha = 1;
    c.save();
    c.translate(Math.sin(time * 104) * shake, Math.cos(time * 81) * shake * .55);
    shake = Math.max(0, shake - dt * 22);
    if (title) portal(w * .53, h * .48, w * .26, '#ffdd91');
    else foe(...points.enemy, scale * 1.27, level, state.phase === 'playing' ? state.attack : 1, state.enemy > 0);
    const floorY = h * (title ? .712 : .72);
    const floorTint = title ? '#f8d88d' : level.tint;
    ellipse(w * .47, floorY, w * .40, scale * 21, '#151a2690');
    ring(w * .47, floorY, w * .38, floorTint, .21);
    if (state.guard > 0) ring(w * .43, h * .72, scale * 118, heroes[2].color, .58);
    for (const i of title ? [1, 2, 0] : [0, 1, 2]) {
      figure(...points.heroes[i], scale * (title ? (i === 0 ? 1.45 : 1.20) : 1.03), i, !reducedMotion && state.swing > .12 && i === 0);
    }
    effects(dt);
    c.restore();
    if (scene > 0) {
      c.fillStyle = 'rgba(239,204,159,' + scene * .42 + ')';
      c.fillRect(0, 0, w, h);
      scene = Math.max(0, scene - dt * 1.4);
    }
  }

  resize();
  return { resize, draw, emit };
}

import { FIELD, ENEMIES } from './config.js';

const { width, height } = FIELD;
const tau = Math.PI * 2;

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const scene = document.createElement('canvas');
  scene.width = width;
  scene.height = height;
  const background = scene.getContext('2d');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const art = new Image();
  let particles = [];
  let bursts = [];
  let labels = [];
  let shake = 0;
  let flare = 0;
  let titleTime = 0;
  let scale = 1;

  function bakeBackground() {
    const base = background.createLinearGradient(0, 0, 0, height);
    base.addColorStop(0, '#19302d');
    base.addColorStop(0.54, '#163b35');
    base.addColorStop(1, '#101a20');
    background.fillStyle = base;
    background.fillRect(0, 0, width, height);
    if (art.naturalWidth) {
      const fit = Math.max(width / art.naturalWidth, height / art.naturalHeight);
      const w = art.naturalWidth * fit;
      const h = art.naturalHeight * fit;
      background.drawImage(art, (width - w) * 0.64, (height - h) / 2, w, h);
      background.fillStyle = '#061b21a8';
      background.fillRect(0, 0, width, height);
    }
    const light = background.createRadialGradient(220, 370, 6, 220, 420, 490);
    light.addColorStop(0, '#77e9aa2c');
    light.addColorStop(0.5, '#30675412');
    light.addColorStop(1, '#070e17ed');
    background.fillStyle = light;
    background.fillRect(0, 0, width, height);
    background.strokeStyle = '#a1dab21a';
    background.lineWidth = 1;
    for (let y = 74; y < height; y += 38) {
      for (let x = 10; x < width; x += 36) {
        background.beginPath();
        background.moveTo(x - 2, y);
        background.lineTo(x + 2, y);
        background.moveTo(x, y - 2);
        background.lineTo(x, y + 2);
        background.stroke();
      }
    }
  }
  art.onload = bakeBackground;
  art.src = './assets/bg.jpg';
  bakeBackground();

  function resize() {
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(canvas.clientWidth * ratio));
    canvas.height = Math.max(1, Math.round(canvas.clientHeight * ratio));
    scale = Math.min(canvas.width / width, canvas.height / height);
  }

  function polygon(points, fill, stroke, line = 1) {
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    for (const point of points.slice(1)) ctx.lineTo(...point);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.lineWidth = line;
      ctx.strokeStyle = stroke;
      ctx.stroke();
    }
  }

  function ellipse(x, y, rx, ry, fill) {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, tau);
    ctx.fillStyle = fill;
    ctx.fill();
  }

  function ring(x, y, radius, color, line = 1, start = 0, end = tau) {
    ctx.beginPath();
    ctx.arc(x, y, Math.max(0.1, radius), start, end);
    ctx.strokeStyle = color;
    ctx.lineWidth = line;
    ctx.stroke();
  }

  function gloss(top, bottom) {
    const gradient = ctx.createLinearGradient(-9, -16, 12, 19);
    gradient.addColorStop(0, top);
    gradient.addColorStop(1, bottom);
    return gradient;
  }

  function knight(x, y, size, facing, time, dash, safe) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(size, size);
    if (safe > 0 && !dash) {
      ring(0, 0, 22 + 1.5 * Math.sin(time * 19), '#dcffa69e', 1.5);
    }
    ellipse(0, 12, 24, 10, '#03080dbb');
    ctx.rotate(facing + Math.PI / 2);
    const sway = Math.sin(time * 7) * 3;
    const cloak = gloss('#407568', '#102238');
    polygon([[-10, -8], [11, -6], [19, 17], [10, 22 + sway], [2, 17], [-13, 26 - sway], [-20, 17]], cloak, '#091b24', 1.6);
    polygon([[-11, 5], [-7, 8], [-10, 21 - sway], [-15, 23 - sway]], '#80c4a895');
    polygon([[-16, -12], [-7, -15], [-3, -4], [-13, 5], [-20, 0]], gloss('#c9f2d0', '#427270'), '#1a333b', 1.5);
    polygon([[8, -15], [17, -12], [20, -2], [12, 4], [5, -4]], gloss('#dbffde', '#4a8e81'), '#1a333b', 1.5);
    polygon([[-7, -17], [0, -22], [8, -17], [11, -7], [6, 5], [0, 9], [-7, 5], [-11, -7]], gloss('#f5fff0', '#5d9992'), '#18393e', 1.6);
    polygon([[-8, -8], [0, -6], [9, -10], [6, -2], [0, 0], [-7, -2]], '#102c38');
    polygon([[-6, -6], [0, -4], [7, -7], [5, -4], [0, -2], [-5, -3]], '#e4ff91');
    polygon([[1, -29], [6, -34], [7, -45], [11, -36], [9, -22], [4, -16]], gloss('#eaff9c', '#639432'), '#30462b');
    polygon([[15, 8], [21, 11], [23, -16], [20, -24], [17, -18]], gloss('#fbffe1', '#86ce91'), '#355057', 1.4);
    polygon([[17, 9], [22, 10], [24, 15], [17, 14]], '#d8e49c', '#28434a');
    ctx.restore();
  }

  function monster(enemy, time, title = false) {
    const { x, y, radius, kind, face, flash, color, dark } = enemy;
    ctx.save();
    ctx.translate(x, y);
    const size = radius / 15;
    ctx.scale(size, size);
    const bob = Math.sin(time * 7 + x * 0.06) * 1.5;
    ellipse(0, 8, 18, 8, '#040811aa');
    ctx.translate(0, bob);
    ctx.rotate(face + Math.PI / 2);
    const boss = kind === 'crown';
    const armored = kind === 'shell' || boss;
    const wing = kind === 'wisp';
    const fill = flash > 0 ? '#efffdc' : gloss(color, dark);
    for (const side of [-1, 1]) {
      polygon([[side * 7, -8], [side * (armored ? 19 : 16), -15], [side * (wing ? 25 : 19), wing ? 1 : 9],
        [side * 12, wing ? 3 : 13], [side * 7, 4]], fill, '#151728', 1.25);
      polygon([[side * 7, -12], [side * (boss ? 16 : 12), boss ? -26 : -19],
        [side * 13, -7]], '#fff0bd', dark, 1);
      if (armored) polygon([[side * 7, 1], [side * 16, -4], [side * 15, 2], [side * 11, 7]], color, dark);
    }
    polygon([[0, -17], [10, -12], [15, -3], [12, 8], [7, 14], [-7, 14], [-12, 8], [-15, -3], [-10, -12]], fill, '#12222c', 1.45);
    polygon([[0, -13], [7, -7], [3, -3], [-7, -4], [-8, -8]], '#ffffde5e');
    polygon([[-10, 0], [-4, 2], [0, 6], [4, 2], [10, 0], [6, 10], [0, 12], [-6, 10]], '#211933');
    for (const side of [-1, 1]) ellipse(side * 5, 4, 2.5, 1.65, boss ? '#fff2ae' : '#fcffdb');
    ctx.restore();
    if (!title && enemy.warning) {
      ring(x, y, radius + 7 + Math.max(0, enemy.cast) * 20, '#ffc59ea8', 1.8);
    }
  }

  function flecks(time, strong) {
    for (let i = 0; i < 42; i++) {
      const x = (i * 107.3 + Math.sin(time * 0.42 + i) * 24 + width) % width;
      const y = (i * 67.9 - time * (5 + i % 7)) % height;
      const shine = (1 + Math.sin(i * 3 + time * 2)) / 2;
      ctx.globalAlpha = (0.18 + shine * 0.62) * (strong ? 1 : 0.56);
      ellipse(x, (y + height) % height, i % 5 ? 1 : 2, i % 5 ? 1 : 2, i % 5 ? '#adf5a8' : '#ffde93');
    }
    ctx.globalAlpha = 1;
  }

  function titleScene(time, hue) {
    const y = 418;
    const bloom = ctx.createRadialGradient(226, y - 30, 3, 225, y, 205);
    bloom.addColorStop(0, '#77ffc24c');
    bloom.addColorStop(0.45, '#54b99930');
    bloom.addColorStop(1, '#183f5300');
    ctx.fillStyle = bloom;
    ctx.fillRect(0, 210, width, 380);
    ctx.save();
    ctx.translate(225, y + 28);
    ctx.scale(1, 0.48);
    ring(0, 0, 138, '#9dfed142', 1.4);
    ring(0, 0, 124, '#d6ffd38c');
    ring(0, 0, 91, '#87f7ad3c');
    ring(0, 0, 130, hue, 2, time * 0.3, time * 0.3 + 0.65);
    ring(0, 0, 130, hue, 2, time * 0.3 + Math.PI, time * 0.3 + Math.PI + 0.65);
    for (let i = 0; i < 12; i++) {
      const a = i * tau / 12;
      ellipse(Math.cos(a) * 124, Math.sin(a) * 124, 2.5, 3.8, hue);
    }
    ctx.restore();
    const figures = [['wisp', 70, 369, 30], ['fang', 359, 373, 27], ['shell', 62, 466, 31], ['mite', 380, 458, 32]];
    for (const [kind, x, baseY, radius] of figures) {
      const rivalX = x + Math.sin(time * 0.67 + x) * 8;
      monster({ ...ENEMIES[kind], kind, x: rivalX, y: baseY, radius, face: Math.atan2(y - baseY, 225 - x) }, time, true);
    }
    const drift = Math.sin(time * 2.2) * 4;
    knight(225, y + drift, 3.25, -1.04, time, false, 0);
    for (let i = 0; i < 5; i++) {
      const a = time * 0.85 + i * tau / 5;
      const x = 225 + Math.cos(a) * 112;
      const py = 424 + Math.sin(a) * 64;
      ctx.save();
      ctx.translate(x, py);
      ctx.rotate(a);
      polygon([[0, -8], [4, 0], [0, 8], [-4, 0]], hue, '#edfcd3b0');
      ctx.restore();
    }
  }

  function effects(events) {
    for (const event of events) {
      const { type, x, y } = event;
      const count = { hit: 3, kill: 17, shot: 3, gem: 6, dash: 14, hurt: 20, level: 28, upgrade: 24, victory: 45 }[type] ?? 0;
      const color = event.color ?? (type === 'hurt' ? '#ff806e' : '#d9ffa0');
      for (let i = 0; i < count && particles.length < 380; i++) {
        const a = type === 'shot' ? event.angle + (Math.random() - 0.5) : Math.random() * tau;
        const speed = 25 + Math.random() * 118;
        const life = 0.17 + Math.random() * 0.46;
        particles.push({ x, y, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, life, max: life,
          size: 1 + Math.random() * 2.8, color });
      }
      if (type === 'kill' || type === 'gem') {
        if (labels.length >= 24) labels.shift();
        labels.push({ x, y, life: 0.72, color: type === 'gem' ? '#a6ffe0' : '#edffd3',
          value: type === 'gem' ? '+' + event.xp + ' XP' : '+' + event.points, big: false });
        if (type === 'kill' && event.combo > 1 && event.combo % 4 === 0) {
          labels.push({ x, y: y - 20, life: 0.95, color: '#fff0a0', value: 'COMBO ×' + event.combo, big: true });
        }
      }
      if (['nova', 'arc', 'dash', 'hurt', 'level', 'victory'].includes(type)) {
        const life = type === 'arc' ? 0.24 : 0.55;
        bursts.push({ ...event, life, max: life });
      }
      if (type === 'hurt' || type === 'nova' || type === 'victory') shake = Math.max(shake, type === 'hurt' ? 6 : 3.5);
      if (type === 'hurt') flare = 0.46;
    }
  }

  function drawEffects(dt) {
    for (const burst of bursts) {
      burst.life -= dt;
      const alpha = Math.max(0, burst.life / burst.max);
      ctx.globalAlpha = alpha;
      if (burst.type === 'arc') {
        ctx.beginPath();
        ctx.moveTo(burst.nodes[0].x, burst.nodes[0].y);
        for (let i = 1; i < burst.nodes.length; i++) {
          const a = burst.nodes[i - 1];
          const b = burst.nodes[i];
          ctx.lineTo((a.x + b.x) / 2 + 9, (a.y + b.y) / 2 - 10);
          ctx.lineTo(b.x, b.y);
        }
        ctx.lineWidth = 8;
        ctx.strokeStyle = '#bb8bff72';
        ctx.stroke();
        ctx.lineWidth = 2.4;
        ctx.strokeStyle = '#f1e2ff';
        ctx.stroke();
      } else {
        const radius = burst.radius ?? (burst.type === 'victory' ? 155 : 73);
        const spread = radius * (1 - alpha * alpha);
        const hue = burst.type === 'hurt' ? '#ff976d' : burst.bloom ? '#fff7ab' : '#9affbf';
        ellipse(burst.x, burst.y, Math.max(1, spread), Math.max(1, spread), hue + '17');
        ring(burst.x, burst.y, spread, hue, 2.8);
        ring(burst.x, burst.y, spread * 0.82, hue + '85');
      }
    }
    bursts = bursts.filter(p => p.life > 0);
    for (const p of particles) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      ctx.globalAlpha = Math.max(0, p.life / p.max);
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x, p.y, p.size, p.size);
    }
    particles = particles.filter(p => p.life > 0);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const label of labels) {
      label.life -= dt;
      label.y -= dt * 33;
      ctx.globalAlpha = Math.max(0, Math.min(1, label.life * 3));
      ctx.font = (label.big ? '900 17px' : '750 12px') + ' system-ui';
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#102229';
      ctx.strokeText(label.value, label.x, label.y);
      ctx.fillStyle = label.color;
      ctx.fillText(label.value, label.x, label.y);
    }
    labels = labels.filter(p => p.life > 0);
    ctx.globalAlpha = 1;
  }

  function playScene(game, dt, joystick) {
    const t = game.time;
    const p = game.player;
    for (const g of game.gems) {
      const bob = Math.sin(t * 5 + g.x) * 2;
      ellipse(g.x, g.y + 3, 8, 4, '#35dbad3d');
      polygon([[g.x, g.y - 6 + bob], [g.x + 5, g.y + bob], [g.x, g.y + 6 + bob], [g.x - 5, g.y + bob]], '#56eeb0', '#20685e');
      polygon([[g.x, g.y - 6 + bob], [g.x, g.y + 1 + bob], [g.x - 4, g.y + bob]], '#e5ffd0');
    }
    const ordered = [...game.enemies, p].sort((a, b) => a.y - b.y);
    for (const actor of ordered) {
      if (actor !== p) monster(actor, t);
      else {
        ring(p.x, p.y, 20, '#dfff9b90');
        ring(p.x, p.y, 24, '#b1ffe74d', 1, t, t + 1.9);
        if (p.dash > 0) {
          ctx.globalAlpha = 0.3;
          knight(p.x - Math.cos(p.facing) * 19, p.y - Math.sin(p.facing) * 19, 0.88, p.facing, t, false, 0);
          ctx.globalAlpha = 1;
        }
        knight(p.x, p.y, 1.04, p.facing, t, p.dash > 0, p.safe);
      }
    }
    for (const shot of game.shots) {
      ctx.save();
      ctx.translate(shot.x, shot.y);
      ctx.rotate(shot.angle);
      if (shot.hostile) {
        ellipse(-1, 0, 11, 7, '#ff70664b');
        ellipse(2, 0, 5, 4, '#f78981');
        ellipse(3, -1, 2.6, 2, '#fff4bb');
      } else {
        polygon([[-26, 0], [-7, -4], [6, 0], [-7, 4]], '#cfff7770');
        polygon([[-13, 0], [0, -2.2], [7, 0], [0, 2.2]], '#f0ffc3');
      }
      ctx.restore();
    }
    const blades = game.blades();
    if (blades.length) ring(p.x, p.y, 58, '#9ffbe83b');
    for (const blade of blades) {
      ctx.save();
      ctx.translate(blade.x, blade.y);
      ctx.rotate(blade.angle);
      polygon([[-7, 8], [-5, -6], [5, -14], [6, 3], [1, 10]], '#59d9bc', '#ccfff1', 1.2);
      polygon([[-4, 6], [-1, -6], [5, -12], [2, 4]], '#ecfff0');
      ctx.restore();
    }
    drawEffects(dt);
    if (joystick) {
      const { x, y, dx, dy } = joystick;
      ellipse(x, y, 25, 25, '#102b35af');
      ring(x, y, 25, '#b3ffdb8a');
      ellipse(x + dx * 25, y + dy * 25, 10, 10, '#d3ffbfc8');
    }
  }

  function draw(game, dt, joystick) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const cover = Math.max(canvas.width / width, canvas.height / height);
    const backdropWidth = width * cover;
    const backdropHeight = height * cover;
    ctx.drawImage(scene, (canvas.width - backdropWidth) / 2, (canvas.height - backdropHeight) / 2, backdropWidth, backdropHeight);
    ctx.setTransform(scale, 0, 0, scale, (canvas.width - width * scale) / 2, (canvas.height - height * scale) / 2);
    ctx.save();
    if (game.phase === 'title') {
      titleTime += reduced.matches ? 0 : dt;
      titleScene(titleTime, game.stage.hue);
      flecks(titleTime, true);
    } else {
      shake = Math.max(0, shake - dt * 25);
      flare = Math.max(0, flare - dt * 2);
      if (shake && !reduced.matches) ctx.translate(Math.sin(game.tick * 1.9) * shake, Math.cos(game.tick * 1.6) * shake);
      flecks(game.time, false);
      playScene(game, dt, joystick);
    }
    ctx.restore();
    if (game.phase !== 'title' && flare > 0) {
      const edge = ctx.createRadialGradient(225, 400, 150, 225, 400, 455);
      edge.addColorStop(0, '#fe686400');
      edge.addColorStop(1, 'rgba(250,85,68,' + flare + ')');
      ctx.fillStyle = edge;
      ctx.fillRect(0, 0, width, height);
    }
  }

  function reset() {
    particles = [];
    bursts = [];
    labels = [];
    shake = flare = 0;
  }

  function toField(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((clientX - rect.left) * canvas.width / rect.width - (canvas.width - width * scale) / 2) / scale,
      y: ((clientY - rect.top) * canvas.height / rect.height - (canvas.height - height * scale) / 2) / scale,
    };
  }

  resize();
  return { draw, effects, reset, resize, toField };
}

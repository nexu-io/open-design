import { PALETTES, VIEW } from './config.js';
import { boulderX, clamp } from './game.js';

const { width: W, height: H, ground: G, anchor } = VIEW;
const TAU = Math.PI * 2;
const fract = value => value - Math.floor(value);
const noise = n => fract(Math.sin(n * 127.1 + 29.7) * 43758.5453);
const wrap = (value, size) => ((value % size) + size) % size;

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const backdrop = new Image();
  backdrop.src = './assets/bg.jpg';
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const particles = [];
  const popups = [];
  let shake = 0;
  let lastTime = 0;

  function path(points, color, stroke, line = 1) {
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    for (const point of points.slice(1)) ctx.lineTo(...point);
    ctx.closePath();
    if (color) {
      ctx.fillStyle = color;
      ctx.fill();
    }
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = line;
      ctx.stroke();
    }
  }

  function oval(x, y, rx, ry, color, rotation = 0) {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, rotation, 0, TAU);
    ctx.fillStyle = color;
    ctx.fill();
  }

  function round(x, y, w, h, r, color) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fillStyle = color;
    ctx.fill();
  }

  function gradient(y, bottom, ...colors) {
    const fill = ctx.createLinearGradient(0, y, 0, bottom);
    colors.forEach((color, i) => fill.addColorStop(i / (colors.length - 1), color));
    return fill;
  }

  function leaf(x, y, length, width, angle, color, vein) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(length * .36, -width, length, 0);
    ctx.quadraticCurveTo(length * .45, width, 0, 0);
    ctx.fillStyle = color;
    ctx.fill();
    if (vein) {
      ctx.beginPath();
      ctx.moveTo(1, 0);
      ctx.quadraticCurveTo(length * .37, -width * .18, length * .87, 0);
      ctx.strokeStyle = vein;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.restore();
  }

  function plant(x, y, size, seed, bright) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(size, size);
    const colors = bright ? ['#265e45', '#568b4b', '#97be55'] : ['#102f2d', '#1c4c40', '#31614a'];
    for (let i = 0; i < 7; i++) {
      leaf(0, 4, 30 + 35 * noise(seed + i), 7 + 6 * noise(i + seed),
        -Math.PI + .12 + i * .47, colors[i % 3], i % 2 ? '#c4dc743e' : null);
    }
    ctx.restore();
  }

  function mistAndCliffs(p, camera, time) {
    ctx.fillStyle = gradient(0, H, p.sky, p.haze, p.near);
    ctx.fillRect(0, 0, W, H);
    if (backdrop.naturalWidth) {
      const scale = Math.max(W / backdrop.naturalWidth, H / backdrop.naturalHeight);
      const w = backdrop.naturalWidth * scale;
      const h = backdrop.naturalHeight * scale;
      ctx.globalAlpha = .51;
      ctx.drawImage(backdrop, (W - w) / 2, (H - h) * .42, w, h);
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = gradient(0, H, '#142c3b4a', '#e9d78a16', '#173e32a6');
    ctx.fillRect(0, 0, W, H);
    const sun = ctx.createRadialGradient(966, 181, 12, 966, 181, 320);
    sun.addColorStop(0, '#fff1b5b0');
    sun.addColorStop(.29, '#ffe1a14d');
    sun.addColorStop(1, '#ffe8b500');
    ctx.fillStyle = sun;
    ctx.fillRect(640, 0, 640, 510);

    for (let layer = 0; layer < 3; layer++) {
      const stride = 238 - layer * 20;
      const scroll = camera * (.13 + layer * .12);
      const first = Math.floor(scroll / stride) - 1;
      ctx.globalAlpha = .54 + layer * .16;
      for (let i = first; i < first + 9; i++) {
        const x = i * stride - scroll;
        const y = 260 + layer * 59 + noise(i + layer * 37) * 103;
        const w = stride * (.64 + noise(i + 91) * .47);
        path([[x - 44,H],[x - 10,y + 100],[x + 10,y + 26],[x + 56,y],[x + w * .72,y + 6],
          [x + w,y + 67],[x + w + 24,y + 155],[x + w + 78,H]], [p.haze,p.far,p.near][layer]);
        path([[x + 56,y + 2],[x + 36,y + 117],[x + 54,H],[x + 104,H],[x + 94,y + 46]],
          layer < 2 ? '#fff5b926' : '#a1c48624');
        path([[x + w * .72,y + 6],[x + w,y + 67],[x + w + 31,H],[x + w - 9,H],[x + w * .66,y + 76]],
          '#122b3542');
        if (layer === 1 && noise(i + 23) < .47) {
          const fall = x + 45;
          path([[fall,y + 9],[fall + 20,y + 12],[fall + 26,y + 250],[fall - 6,y + 250]],
            gradient(y, y + 250, '#d8ffe7ba', '#9bded449', '#a8efce00'));
          for (let j = 0; j < 3; j++) {
            const yy = y + wrap(time * (70 + j * 19) + j * 51, 205);
            round(fall + j * 7, yy, 2, 15, 1, '#e9ffe59e');
          }
        }
      }
      ctx.globalAlpha = 1;
    }

    for (let i = 0; i < 26; i++) {
      const x = wrap(noise(i + 19) * W + time * (5 + i % 6) - camera * .16, W);
      const y = wrap(noise(i + 60) * H - time * 9, H);
      const opacity = .33 + .31 * Math.sin(time * 1.8 + i);
      ctx.globalAlpha = opacity;
      oval(x, y, i % 4 === 0 ? 2.9 : 1.3, i % 4 === 0 ? 2.9 : 1.3, '#ffe7a0');
    }
    ctx.globalAlpha = 1;
  }

  function totem(x, y, s, palette, ceremonial = false) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(s, s);
    oval(0, 2, 87, 13, '#101c247f');
    path([[-57,0],[-52,-26],[44,-30],[62,-13],[64,0]], '#202f31', '#141f26', 3);
    path([[-50,-14],[-43,-41],[37,-44],[49,-25],[40,-15]], palette.stone);
    path([[-42,-26],[-36,-210],[-23,-224],[34,-229],[49,-211],[43,-35],[32,-22]],
      gradient(-230, 0, palette.light, palette.stone, '#25393a'), '#263439', 4);
    path([[28,-222],[47,-209],[43,-35],[30,-24],[21,-71]], '#27373c96');
    ctx.fillStyle = '#233d3770';
    for (let i = 0; i < 6; i++) {
      round(-33, -41 - i * 27, 3 + i % 3, 18, 2, '#28373577');
    }
    for (const yOffset of [-179, -103]) {
      ctx.save();
      ctx.translate(0, yOffset);
      path([[-45,-17],[-31,-35],[30,-36],[48,-20],[52,5],[33,27],[-26,29],[-51,10]],
        gradient(-36, 31, '#ecb16c', '#a86445', '#574645'), '#473d34', 3);
      path([[-41,-16],[-24,-25],[-8,-19],[0,-8],[-28,-9]], '#63453a');
      path([[41,-16],[24,-26],[8,-19],[1,-7],[29,-9]], '#63453a');
      path([[-36,-11],[-13,-10],[-25,2],[-37,0]], ceremonial ? '#ffe592' : '#bde589');
      path([[37,-11],[13,-10],[25,2],[37,0]], ceremonial ? '#ffe592' : '#bde589');
      path([[-2,-12],[-13,9],[0,15],[13,8]], '#ecaf6b');
      path([[-23,14],[-12,24],[12,24],[25,13],[4,17]], '#413b3d');
      round(-6, 18, 12, 3, 1, '#f4c97e');
      ctx.restore();
    }
    path([[-25,-229],[1,-263],[34,-233],[5,-219]], '#3c675b', '#263a3c', 3);
    path([[-10,-235],[2,-251],[17,-235],[3,-226]], '#ffd677');
    for (let i = 0; i < 3; i++) {
      leaf(-43, -202 + i * 7, 57, 12, 3.42 - i * .31, ['#aa583c','#ed9e58','#d6c158'][i], '#ffcf7866');
      leaf(44, -202 + i * 7, 55, 12, -.26 + i * .31, ['#aa583c','#ed9e58','#d6c158'][i], '#ffcf7866');
    }
    ctx.restore();
  }

  function canopy(camera, time) {
    for (let i = -1; i < 7; i++) {
      const x = i * 250 - wrap(camera * .52, 250) + 24;
      const long = 80 + noise(i + 11) * 98;
      const sway = Math.sin(time * 1.4 + i) * 8;
      ctx.beginPath();
      ctx.moveTo(x - 65, -20);
      ctx.quadraticCurveTo(x + 43, 23, x + sway, long);
      ctx.strokeStyle = '#203e31cc';
      ctx.lineWidth = 4;
      ctx.stroke();
      for (let k = 0; k < 5; k++) {
        leaf(x + 10 + sway * k / 5, k * long / 6, 28 + noise(i * 6 + k) * 39,
          8 + k, k % 2 ? 2.4 : .58, ['#2b5c3f','#426e3b','#71904e'][k % 3], '#c1d3873f');
      }
    }
  }

  function terrain(camera, gaps, p) {
    const segments = [];
    let start = camera - 28;
    for (const gap of gaps) {
      if (gap.x + gap.width < start) continue;
      if (gap.x > camera + W + 28) break;
      if (gap.x > start) segments.push([start, gap.x]);
      start = gap.x + gap.width;
    }
    segments.push([start, camera + W + 28]);

    for (const [from, to] of segments) {
      const left = from - camera;
      const right = to - camera;
      if (right <= left) continue;
      const lip = [[left,G],[right,G],[right - 3,G + 27],[right - 17,G + 41],
        [right - 8,G + 65],[right - 34,H + 12],[left + 26,H + 12],[left + 10,G + 65],
        [left + 17,G + 42],[left + 4,G + 25]];
      ctx.save();
      path(lip);
      ctx.clip();
      ctx.fillStyle = gradient(G, H, p.stone, '#39352e', '#142d29');
      ctx.fillRect(left - 1, G, right - left + 2, H - G);
      for (let i = Math.floor(from / 79); i <= Math.floor(to / 79); i++) {
        const x = i * 79 - camera;
        const n = noise(i);
        const slope = 37 + n * 22;
        path([[x,G + 14],[x + 74,G + 11],[x + 62,G + slope],[x + 24,G + slope + 10],[x - 4,G + 36]], p.light);
        path([[x + 16,G + 30],[x + 63,G + 28],[x + 62,G + slope],[x + 24,G + slope + 10]], '#614b4160');
        path([[x - 5,G + 59],[x + 29,G + 54],[x + 63,G + 71],[x + 57,G + 103],[x + 6,G + 112]], '#292d2a66');
        path([[x + 53,G + 65],[x + 90,G + 60],[x + 78,G + 117],[x + 60,G + 112]], '#cf9f5c3e');
        round(x + 8, G + 23, 22 + n * 19, 2, 1, '#fff1a255');
        if (n < .31) oval(x + 37, G + 55, 6, 4, p.moss);
      }
      ctx.fillStyle = gradient(G, G + 22, p.moss, '#52723e', '#345139');
      ctx.fillRect(left, G, right - left, 17);
      ctx.fillStyle = '#f6f9b685';
      ctx.fillRect(left, G + 1, right - left, 2);
      ctx.restore();

      for (let i = Math.ceil((from + 11) / 31); i * 31 < to - 10; i++) {
        const x = i * 31 - camera;
        const n = noise(i + 227);
        if (n < .52) continue;
        leaf(x, G + 3, 14 + n * 14, 4, -1.1 - n, p.moss);
        leaf(x, G + 3, 12 + n * 18, 4, -.47, '#679b4d');
      }
    }

    const nearScroll = camera * 1.13;
    for (let i = Math.floor(nearScroll / 106) - 1; i * 106 < nearScroll + W + 106; i++) {
      const x = i * 106 - nearScroll;
      plant(x, H + 3, .7 + noise(i + 547) * 1.5, i + 51, false);
    }
  }

  function boulder(x, y, t, palette, radius = 30) {
    const s = radius / 30;
    oval(x + 4, y + radius - 1, radius * 1.35, radius * .25, '#12231dcc');
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(s, s);
    ctx.rotate(t);
    const rim = [[-27,-15],[-13,-29],[9,-30],[27,-17],[31,5],[22,24],[5,30],[-18,25],[-30,9]];
    path(rim, gradient(-31, 31, palette.light, palette.stone, '#413e36'), '#2d3e37', 2);
    path([[-24,-12],[-13,-25],[6,-26],[18,-15],[5,-11],[-9,-14]], '#ffe0a465');
    path([[-29,8],[-14,1],[-7,13],[3,18],[-8,28],[-21,22]], '#403a3a6f');
    path([[8,-12],[21,-17],[29,-7],[25,12],[11,18],[3,8]], '#442f2860');
    path([[-19,-2],[-6,-9],[0,-4],[-5,5],[2,11]], null, '#40382f7f', 2);
    path([[7,17],[15,11],[24,13],[17,24],[4,26]], '#dba57474');
    ctx.restore();
    if (radius > 25) oval(x - radius * .35, y - radius * .38, radius * .21, radius * .07, '#fff4c088', -.65);
  }

  function vine(x, w, p, time) {
    const top = G - 116;
    const bottom = G - 33;
    for (let i = 0; i < 3; i++) {
      const xx = x + 18 + i * (w - 35) / 2;
      ctx.beginPath();
      ctx.moveTo(xx + 16, top - 75 + i * 19);
      ctx.quadraticCurveTo(xx - 24, top - 26, xx, top + 13);
      ctx.strokeStyle = '#355441';
      ctx.lineWidth = 6;
      ctx.stroke();
      leaf(xx - 1, top - 22, 38, 10, i % 2 ? 3.2 : -.6, '#54874b', '#d4e77460');
    }
    path([[x + 4,top + 19],[x + 19,top + 7],[x + w - 13,top + 2],[x + w,top + 25],
      [x + w - 9,bottom - 13],[x + 13,bottom - 12],[x,bottom - 27]],
      gradient(top, bottom, p.light, p.stone, '#363f32'), '#33463a', 3);
    for (let i = 0; i < 6; i++) {
      const xx = x + 7 + i * (w - 13) / 5;
      leaf(xx, top + 21, 28, 7, -.9 + Math.sin(time * 2 + i) * .17, p.moss);
      path([[xx - 3,bottom - 18],[xx + 8,bottom - 20],[xx + 3,bottom]], '#d2b275', '#514e37', 1);
    }
    const midpoint = x + w / 2;
    path([[midpoint - 13,top + 27],[midpoint + 13,top + 27],[midpoint + 13,top + 46],
      [midpoint,bottom - 20],[midpoint - 13,top + 46]], '#29463a');
    path([[midpoint - 7,top + 37],[midpoint,top + 43],[midpoint + 7,top + 37],
      [midpoint + 7,top + 42],[midpoint,top + 49],[midpoint - 7,top + 42]], '#ffe096');
  }

  function gem(x, y, t, relic, boost = 1) {
    const a = relic ? 17 : 9;
    const glint = Math.cos(t * 4.8 + x * .03);
    ctx.save();
    ctx.translate(x, y + Math.sin(t * 4 + x * .021) * 3);
    ctx.scale((.62 + .38 * Math.abs(glint)) * boost, boost);
    ctx.shadowColor = relic ? '#6afcca' : '#ffc649';
    ctx.shadowBlur = relic ? 21 : 10;
    path([[0,-a], [a * .83,-a * .2], [a * .62,a * .57], [0,a], [-a * .66,a * .53], [-a * .82,-a * .21]],
      relic ? '#65dfb0' : '#ffd472', relic ? '#c0ffe5' : '#fff2ae', 1.5);
    ctx.shadowBlur = 0;
    path([[0,-a], [a * .83,-a * .2], [0,1], [-a * .82,-a * .21]], relic ? '#acffe5' : '#ffedaf');
    path([[0,1], [a * .83,-a * .2], [a * .62,a * .57], [0,a]], relic ? '#208e7c' : '#c57a2d');
    path([[0,-a * .49], [a * .3,-a * .16], [0,a * .19], [-a * .28,-a * .14]], '#fff9d98f');
    ctx.restore();
  }

  function limb(points, color, size) {
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    for (const point of points.slice(1)) ctx.lineTo(...point);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = color;
    ctx.lineWidth = size;
    ctx.stroke();
  }

  function runner(x, y, t, { grounded = true, slide = 0, vy = 0, invulnerable = 0 } = {}, scale = 1) {
    const bob = grounded && !slide ? Math.sin(t * 19) * 2.7 : 0;
    if (invulnerable && Math.floor(invulnerable * 15) % 2) ctx.globalAlpha = .55;
    ctx.save();
    ctx.translate(x, y + bob);
    ctx.scale(scale, scale);
    const cycle = grounded ? Math.sin(t * 19) : .52;
    const crouch = slide > 0;
    const rise = grounded ? 0 : clamp(-vy / 23, -6, 10);
    if (crouch) {
      ctx.translate(3, -3);
      ctx.rotate(.87);
      ctx.scale(.94, .62);
    } else {
      ctx.rotate(.08);
    }
    const leg = grounded ? cycle * 19 : 15;
    limb([[-2,-23],[-leg * .53,-13],[-leg, -1 - Math.max(0, cycle * 7)]], '#27394a', 9);
    limb([[-leg - 3,-1 - Math.max(0, cycle * 7)],[-leg + 5, -2 - Math.max(0, cycle * 7)]], '#d3ae70', 5);
    limb([[3,-24],[leg * .65,-13],[leg,-1 - Math.max(0, -cycle * 7)]], '#435b62', 10);
    limb([[leg - 2,-2 - Math.max(0, -cycle * 7)],[leg + 8,-2 - Math.max(0, -cycle * 7)]], '#efcd82', 6);
    limb([[-4,-42],[-cycle * 12 - 5,-34],[-cycle * 16 + 5,-29 - rise]], '#9b5940', 8);
    path([[-11,-43],[8,-45],[14,-30],[8,-22],[-12,-24],[-14,-32]], gradient(-47,-22,'#94cb78','#438b6a','#255b52'), '#233f39', 2);
    limb([[-8,-43],[7,-33],[15,-35]], '#f6c56f', 3);
    path([[-12,-44],[-24,-41],[-39,-47 - cycle * 6],[-30,-35 - cycle * 5],[-38,-31],[-15,-35]],
      gradient(-52,-31,'#ffbf5a','#dc673a'));
    oval(6,-51,12,13,'#784939');
    oval(9,-52,11,11,gradient(-65,-42,'#ffd090','#d58a56'));
    path([[-3,-51],[-7,-58],[-4,-66],[5,-70],[18,-66],[22,-60],[17,-54],[8,-58],[3,-52]], '#313c40');
    path([[-5,-61],[3,-63],[22,-61],[20,-56],[2,-57]], '#e47e47');
    path([[-5,-61],[5,-62],[14,-61],[11,-58],[1,-58]], '#ffd16b');
    leaf(-2, -63, 20, 4, -2.16 - cycle * .09, '#ffc067', '#f8e5a8');
    oval(16,-53,2.1,2.1,'#203736');
    oval(16.7,-53.5,.65,.65,'#fff2cf');
    limb([[5,-41],[cycle * 13 + 5,-32],[cycle * 19 + 12,-38 - rise]], '#d49162', 7);
    oval(cycle * 19 + 12,-38 - rise,4.8,4.6,'#efb478');
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  function finishGate(x, p, time) {
    totem(x - 43, G, .67, p, true);
    totem(x + 48, G, .67, p, true);
    round(x - 64, G - 180, 129, 28, 6, '#254d42');
    path([[x-58,G-176],[x+60,G-176],[x+55,G-155],[x-54,G-155]], '#d7a855');
    ctx.font = '900 13px system-ui';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#303828';
    ctx.fillText('FINISH', x, G - 161);
    gem(x, G - 199, time, true);
  }

  function sign(x, y, label) {
    ctx.font = '850 12px system-ui';
    const width = ctx.measureText(label).width + 22;
    round(x - width / 2, y - 17, width, 24, 6, '#153c33e8');
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffe5a8';
    ctx.fillText(label, x, y, width - 8);
  }

  function draw(game, time) {
    const dt = Math.min(.04, Math.max(0, time - lastTime));
    lastTime = time;
    const title = game.phase === 'title';
    const paused = game.phase === 'paused';
    const clock = title ? time : game.time;
    const p = PALETTES[game.level.palette];
    const camera = title ? Math.sin(time * .23) * 14 : game.x - anchor;
    const move = title || !paused;
    const jolt = move && !reduced.matches ? shake : 0;
    if (move) shake = Math.max(0, shake - dt * 29);

    mistAndCliffs(p, camera, clock);
    ctx.save();
    ctx.translate(Math.sin(time * 93) * jolt, Math.cos(time * 71) * jolt * .58);
    canopy(camera, clock);

    if (title) {
      totem(1125 - camera, G, 1.63, p, true);
      totem(1010 - camera, G + 2, .91, p);
      plant(1190 - camera, G, 1.9, 13, true);
      plant(713 - camera, G, 1.45, 17, true);
      terrain(camera, [{ x: 590, width: 50 }], p);
      boulder(951 - camera, G - 41, clock * .55, p, 43);
      const jump = Math.max(0, Math.sin(time * 2.35 - 1.6));
      oval(813 - camera, G + 3, 35 - jump * 12, 7, '#152e278b');
      runner(813 - camera, G - jump * 49, clock * .77, { grounded: jump < .07, vy: -32 }, 2.2);
      gem(887 - camera, 377, clock, true, 1.48);
      gem(946 - camera, 352, clock, false, 1.3);
      gem(988 - camera, 381, clock, false, 1.25);
    } else {
      for (let i = Math.floor(camera / 490); i * 490 < camera + W + 220; i++) {
        const x = i * 490 + 85;
        if (game.gaps.some(gap => x > gap.x - 36 && x < gap.x + gap.width + 36)) continue;
        totem(x - camera, G, .54 + noise(i) * .42, p);
        plant(x + 48 - camera, G, 1.2, i, true);
      }
      terrain(camera, game.gaps, p);
      if (game.finish - camera < W + 90) finishGate(game.finish - camera, p, clock);
      for (const hazard of game.hazards) {
        const x = hazard.x - camera;
        if (x < -180 || x > W + 90) continue;
        if (hazard.type === 'rock') {
          const center = boulderX(hazard, clock);
          boulder(center - camera, G - 28, (center - hazard.x) / 28 + hazard.x, p);
        } else {
          vine(x, hazard.width, p, clock);
        }
      }
      for (const item of game.coins) {
        if (!item.taken && item.x - camera > -30 && item.x - camera < W + 30) {
          gem(item.x - camera, item.y, clock, item.relic);
        }
      }
      if (game.levelIndex === 0) {
        const [rock, vineHazard] = game.hazards;
        const gap = game.gaps[0];
        for (const [x, y, label] of [[rock.x,G - 145,'JUMP'], [vineHazard.x + 45,G - 142,'SLIDE'], [gap.x + gap.width / 2,G - 159,'DOUBLE JUMP']]) {
          if (x > game.x - 45 && x < game.x + 460) sign(x - camera, y, label);
        }
      }
      const overPit = game.gaps.some(gap => game.x > gap.x && game.x < gap.x + gap.width);
      if (!overPit && (game.grounded || game.y < G)) {
        const lift = clamp((G - game.y) / 150, 0, 1);
        oval(anchor, G + 4, 22 - lift * 10, 4, '#17282390');
      }
      runner(anchor, game.y, clock, game);
    }

    drawEffects(camera, move ? dt : 0);
    ctx.restore();

    const frame = ctx.createRadialGradient(W * .54, H * .43, H * .34, W * .54, H * .43, W * .66);
    frame.addColorStop(0, '#10271d00');
    frame.addColorStop(1, '#071e20a6');
    ctx.fillStyle = frame;
    ctx.fillRect(0, 0, W, H);
  }

  function drawEffects(camera, dt) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const part = particles[i];
      part.life -= dt;
      if (part.life <= 0) {
        particles.splice(i, 1);
        continue;
      }
      part.x += part.vx * dt;
      part.y += part.vy * dt;
      part.vy += 240 * dt;
      ctx.globalAlpha = Math.min(1, part.life / .28);
      oval(part.x - camera, part.y, part.r, part.r * .65, part.color, part.vx * .01);
    }
    for (let i = popups.length - 1; i >= 0; i--) {
      const popup = popups[i];
      popup.life -= dt;
      if (popup.life <= 0) {
        popups.splice(i, 1);
        continue;
      }
      popup.y -= dt * 33;
      ctx.globalAlpha = Math.min(1, popup.life / .24);
      ctx.fillStyle = popup.color;
      ctx.strokeStyle = '#1a312b';
      ctx.lineWidth = 4;
      ctx.font = '900 18px system-ui';
      ctx.textAlign = 'center';
      ctx.strokeText(popup.text, popup.x - camera, popup.y);
      ctx.fillText(popup.text, popup.x - camera, popup.y);
    }
    ctx.globalAlpha = 1;
  }

  function effect({ type, x, y, points, combo }) {
    const colors = {
      coin: '#ffd477', relic: '#a5ffe0', land: '#e5c58d', slide: '#d4b574',
      jump: '#e8d59b', double: '#a5ffe0', hit: '#ff8b62', win: '#ffdc7f',
    };
    const color = colors[type];
    if (!color) return;
    if (type === 'hit' || type === 'win') shake = type === 'hit' ? 8 : 4;
    if (points) {
      const text = type === 'relic' ? `RELIC +${points}` : combo % 5 === 0 ? `${combo} CHAIN  +${points}` : `+${points}`;
      popups.push({ x, y: y - 14, text, life: .75, color });
    }
    const count = reduced.matches ? 3 : type === 'relic' || type === 'win' ? 32 : type === 'hit' ? 21 : 8;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * TAU;
      const speed = 34 + Math.random() * 170;
      particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 38,
        life: .23 + Math.random() * .43, r: 1.5 + Math.random() * 3.5, color });
    }
  }

  return {
    draw, effect,
    reset() {
      popups.length = 0;
      particles.length = 0;
      shake = 0;
    },
  };
}

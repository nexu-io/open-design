import { BAD_TOOL_COST, CLIENTS, PALETTE, SECTIONS, SERVICES } from './config.js';

const TAU = Math.PI * 2;

export class SalonRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    this.clock = 0;
    this.particles = [];
    this.popups = [];
    this.shake = 0;
    this.compact = false;
    this.width = 1280;
    this.height = 720;
    this.cx = 0;
    this.cy = 0;
    this.zoom = 1;
  }

  resize(width, height) {
    const density = Math.min(devicePixelRatio || 1, 2);
    this.compact = width / height <= 1.25;
    this.width = this.compact ? 650 : 1280;
    this.height = this.width * height / width;
    this.canvas.width = Math.max(1, Math.round(width * density));
    this.canvas.height = Math.max(1, Math.round(height * density));
  }

  event(event) {
    if (event.type === 'reset' || event.type === 'customer') {
      this.particles.length = 0;
      this.popups.length = 0;
      this.shake = 0;
    }
    if (event.type === 'hit' || event.type === 'miss') {
      const [x, y] = SECTIONS[event.section];
      const service = SERVICES.find(({ id }) => id === event.service);
      const color = service?.color ?? '#ffa096';
      const label = event.type === 'miss' ? `−${BAD_TOOL_COST} sec` : `+${event.points}${event.combo >= 3 ? `  ·  ${event.combo}×` : ''}`;
      this.popups.push({ x, y: y - 22, life: 0.77, label, color });
      if (!this.reducedMotion.matches) this.burst(x, y, color, 9, event.service);
    }
    if (event.type === 'finish' && !this.reducedMotion.matches) {
      this.shake = event.service === 'style' ? 5 : 2.1;
      this.burst(0, -72, '#ffe8b5', 25, 'finish');
    }
  }

  burst(x, y, color, count, kind) {
    for (let index = 0; index < count; index += 1) {
      const angle = Math.random() * TAU;
      const speed = 35 + Math.random() * 135;
      const life = 0.32 + Math.random() * 0.43;
      this.particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 45, color, life, duration: life, size: 1.7 + Math.random() * 4, kind });
    }
  }

  animate(dt) {
    this.clock += dt;
    this.shake = Math.max(0, this.shake - dt * 16);
    for (const spark of this.particles) {
      spark.x += spark.vx * dt;
      spark.y += spark.vy * dt;
      spark.vy += 115 * dt;
      spark.life -= dt;
    }
    for (const popup of this.popups) {
      popup.y -= dt * 44;
      popup.life -= dt;
    }
    this.particles = this.particles.filter(({ life }) => life > 0);
    this.popups = this.popups.filter(({ life }) => life > 0);
  }

  locate(clientX, clientY, pending) {
    const rect = this.canvas.getBoundingClientRect();
    const x = ((clientX - rect.left) * this.width / rect.width - this.cx) / this.zoom;
    const y = ((clientY - rect.top) * this.height / rect.height - this.cy) / this.zoom;
    let nearest;
    let distance = 31;
    for (const index of pending) {
      const [sx, sy] = SECTIONS[index];
      const delta = Math.hypot(sx - x, sy - y);
      if (delta < distance) { nearest = index; distance = delta; }
    }
    return nearest;
  }

  gradient(x, y, endX, endY, ...colors) {
    const gradient = this.ctx.createLinearGradient(x, y, endX, endY);
    colors.forEach((color, index) => gradient.addColorStop(index / (colors.length - 1), color));
    return gradient;
  }

  path(data, fill, stroke, width = 1) {
    const path = new Path2D(data);
    const ctx = this.ctx;
    if (fill) { ctx.fillStyle = fill; ctx.fill(path); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.stroke(path); }
    return path;
  }

  oval(x, y, rx, ry, fill, stroke, width = 1) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.stroke(); }
  }

  spark(x, y, radius, color) {
    this.path(`M${x - radius} ${y} Q${x} ${y - radius * .17} ${x} ${y - radius} Q${x + radius * .17} ${y} ${x + radius} ${y} Q${x} ${y + radius * .17} ${x} ${y + radius} Q${x - radius * .17} ${y} ${x - radius} ${y}Z`, color);
  }

  backdrop() {
    const { ctx, width, height, cx, cy, zoom } = this;
    ctx.fillStyle = this.gradient(0, 0, 0, height, '#21162f', '#814c71', '#da8990');
    ctx.fillRect(0, 0, width, height);
    if (this.background.naturalWidth) {
      const scale = Math.max(width / this.background.width, height / this.background.height);
      const w = this.background.width * scale;
      const h = this.background.height * scale;
      ctx.drawImage(this.background, (width - w) * .5, (height - h) * .5, w, h);
    }
    ctx.fillStyle = this.gradient(0, 0, 0, height, '#20133373', '#431e3a38', '#170d24ed');
    ctx.fillRect(0, 0, width, height);
    const vignette = ctx.createRadialGradient(cx, cy, 90, cx, cy, Math.max(width, height) * .75);
    vignette.addColorStop(0, '#ffb79712');
    vignette.addColorStop(1, '#1b1029bd');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, width, height);

    const mirrorTop = cy - 211 * zoom;
    const mirrorBottom = cy + 225 * zoom;
    for (const side of [-1, 1]) {
      const x = cx + side * 220 * zoom;
      ctx.strokeStyle = '#ffe4c07d';
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(x, mirrorBottom); ctx.lineTo(x, mirrorTop + 95 * zoom); ctx.stroke();
      for (let bulb = 0; bulb < 5; bulb += 1) {
        const y = mirrorTop + (111 + bulb * 67) * zoom;
        const glow = ctx.createRadialGradient(x, y, 0, x, y, 28 * zoom);
        glow.addColorStop(0, '#ffd6ac72'); glow.addColorStop(1, '#ffc4a300');
        this.oval(x, y, 28 * zoom, 28 * zoom, glow);
        this.oval(x, y, 4.5 * zoom, 4.5 * zoom, '#ffedcd');
      }
    }
    this.path(`M${cx - 220 * zoom} ${mirrorTop + 96 * zoom} C${cx - 218 * zoom} ${mirrorTop - 38 * zoom} ${cx + 218 * zoom} ${mirrorTop - 38 * zoom} ${cx + 220 * zoom} ${mirrorTop + 96 * zoom}`, null, '#ffe4c07d', 1.5);
    const counterY = Math.min(height * .9, cy + 242 * zoom);
    ctx.fillStyle = this.gradient(0, counterY, 0, height, '#391f36c9', '#160d22');
    ctx.fillRect(0, counterY, width, height - counterY);
    ctx.fillStyle = this.gradient(0, counterY, width, counterY, '#b6788633', '#ffc4abb5', '#a56d8133');
    ctx.fillRect(0, counterY, width, 2);
    for (let index = 0; index < 17; index += 1) {
      const x = ((index * 133.7 + 12) % width);
      const y = ((index * 73.3 + 80) % Math.max(1, counterY));
      ctx.globalAlpha = this.reducedMotion.matches ? .43 : .38 + Math.sin(this.clock * 1.25 + index * 1.7) * .24;
      this.spark(x, y, 1.5 + (index % 4) * 1.3, index % 2 ? '#ffe5bc' : '#ffd1e7');
    }
    ctx.globalAlpha = 1;
  }

  hair(game, shade, front) {
    const { ctx } = this;
    const end = { bob: 87, layered: 132, long: 180 }[game.cut];
    const wave = { sleek: 0, waves: 16, curls: 29 }[game.style];
    const [dark, mid, light] = shade;
    const gloss = this.gradient(-153, -132, 145, 119, dark, mid, light, mid, dark);
    if (!front) {
      this.path(`M-147 -29 C-146 -147 -77 -190 -8 -178 C75 -189 145 -133 147 -26 C${156 + wave} 38 ${123 - wave} ${end - 4} 156 ${end} Q95 ${end + 32} 52 ${end - 16} L-66 ${end - 18} Q-117 ${end + 29} -158 ${end + 3} C${-121 + wave} ${end - 11} ${-158 - wave} 69 -147 -29Z`, gloss, dark, 3);
      for (const side of [-1, 1]) {
        ctx.save(); ctx.scale(side, 1);
        for (let strand = 0; strand < 6; strand += 1) {
          const x = 88 + strand * 8;
          const y = end + 9 - strand * 2;
          this.path(`M${x - 47} -149 C${x + 7} -107 ${x + 27} -45 ${x + 11} 1 S${x - wave} ${y - 25} ${x + wave * .4} ${y}`, null, strand % 2 ? '#fff1d835' : '#170c2a42', strand % 2 ? 1.1 : 3.5);
        }
        ctx.restore();
      }
      return;
    }
    const bangs = this.gradient(-126, -172, 92, 19, dark, mid, light, mid, dark);
    const silhouette = this.path(`M-147 -27 C-146 -131 -103 -179 -23 -182 C41 -195 110 -166 136 -104 C150 -69 145 -23 136 -5 C${147 + wave} 40 ${117 - wave} ${end - 29} 138 ${end - 7} Q102 ${end + 5} 102 ${end - 25} C${106 + wave} ${end - 45} 115 38 109 -1 C106 -51 92 -86 55 -111 C25 -75 -43 -75 -76 -49 C-95 -35 -103 -14 -105 14 C-113 47 ${-105 - wave} ${end - 29} -136 ${end - 5} C${-113 - wave} ${end - 45} -155 36 -147 -27Z`, bangs, dark, 2);
    if (game.treated.length && !game.finishDelay && (game.step === 0 || game.step === 2)) {
      const tint = game.step === 0 ? '#d2fff2' : PALETTE[game.order.color].shades[1];
      ctx.save();
      ctx.clip(silhouette);
      for (const section of game.treated) {
        const [x, y] = SECTIONS[section];
        const glow = ctx.createRadialGradient(x, y, 4, x, y, 62);
        glow.addColorStop(0, `${tint}${game.step === 0 ? '78' : 'ee'}`);
        glow.addColorStop(1, `${tint}00`);
        this.oval(x, y, 62, 62, glow);
      }
      ctx.restore();
    }
    this.path('M-134 -76 C-87 -131 -9 -112 55 -144 C20 -115 -40 -112 -83 -88 C-108 -76 -127 -60 -137 -42 Q-138 -60 -134 -76Z', this.gradient(-138, -109, 45, -106, '#fff3de00', '#fff3de5c', '#fff0d600'));
    for (let strand = 0; strand < 9; strand += 1) {
      const shift = strand * 6;
      this.path(`M${-133 + shift * .22} ${-30 - shift} C${-105 + shift * .8} ${-95 - shift} ${14 + shift * .9} ${-85 - shift} ${53 + shift * .65} ${-123 - shift * .58}`, null, strand % 2 ? '#fff0e540' : '#24122935', strand % 2 ? 1 : 1.8);
    }
    for (let strand = 0; strand < 5; strand += 1) {
      const x = 62 + strand * 7;
      this.path(`M${x} ${-118 - strand * 5} Q${x + 52} -100 ${116 + strand * 5} -13 C${128 + wave + strand * 2} 28 ${105 - wave + strand * 4} ${end - 35} ${113 + strand * 4} ${end - 12}`, null, strand % 2 ? '#fff0e546' : '#24122940', 1.6);
    }
  }

  portrait(game) {
    const { ctx } = this;
    const client = CLIENTS[game.order.client];
    const [light, middle, dark] = client.skin;
    const shade = PALETTE[game.color ?? (game.phase === 'title' ? game.order.color : client.base)].shades;
    const skin = this.gradient(-96, -96, 102, 96, middle, light, light, middle, dark);
    const cape = this.gradient(-211, 120, 178, 291, '#21172d', client.cape, '#b87b9c', client.cape, '#22162b');
    this.oval(0, 244, 236, 26, '#120b20a8');
    this.path('M-188 239 L-178 120 Q-172 85 -130 87 H133 Q173 90 181 124 L190 239Z', this.gradient(-183, 115, 183, 115, '#281b38', '#562d4e', '#ae6a82', '#452543', '#23172f'), '#bd819367', 2);
    this.hair(game, shade, false);
    this.path('M-198 236 Q-187 167 -147 148 C-126 137 -64 130 -47 114 L48 114 C74 133 119 136 146 148 Q188 164 200 236 Q129 256 0 260 Q-128 256 -198 236Z', cape, '#f6a8b55c', 2);
    this.path('M-56 66 Q-43 104 -51 115 Q-36 137 0 143 Q42 136 52 115 Q45 98 58 66Z', this.gradient(-31, 78, 31, 133, dark, middle, light), dark, 1.4);
    this.path('M-56 117 Q-2 156 56 117 L65 131 Q0 174 -65 131Z', this.gradient(-66, 128, 65, 128, '#5b365a', '#ebbbaf', '#ffddc0', '#68415d'));
    for (const side of [-1, 1]) {
      ctx.save(); ctx.scale(side, 1);
      this.path('M62 151 Q107 184 161 195 M89 150 Q143 164 181 202 M66 158 Q82 197 114 228', null, '#ffd0e033', 2);
      this.oval(95, 11, 13, 23, middle, dark);
      this.oval(99, 11, 4.5, 10, dark);
      ctx.restore();
    }
    this.path('M-98 -70 Q-78 -127 0 -129 Q81 -129 98 -73 L99 1 C97 45 82 68 56 92 Q24 121 0 120 Q-27 118 -56 92 C-86 67 -98 45 -100 3Z', skin, dark, 1.6);
    for (const side of [-1, 1]) {
      ctx.save(); ctx.scale(side, 1);
      const blush = ctx.createRadialGradient(64, 38, 0, 64, 38, 25);
      blush.addColorStop(0, '#e26c7b7a'); blush.addColorStop(1, '#e26c7b00');
      this.oval(64, 38, 27, 18, blush);
      this.path('M16 -32 Q42 -49 70 -34 Q72 -31 69 -30 Q45 -39 18 -28Z', shade[0]);
      const blinking = !this.reducedMotion.matches && this.clock % 5.2 > 5.04;
      if (blinking) {
        this.path('M19 -6 Q43 9 69 -7', null, '#462332', 3);
      } else {
        this.path('M17 -6 Q35 -26 64 -15 L72 -9 Q55 13 31 4Z', '#fff0e8', '#542d43', 1.5);
        this.oval(44, -7, 10, 12, client.eyes, '#38263c', 1.4);
        this.oval(44, -7, 4.8, 7, '#2b1b31');
        this.oval(47, -11, 3, 2.6, '#fff8df');
        this.oval(40, -3, 1.4, 1.4, '#ffe7d1');
        this.path('M17 -7 Q40 -28 68 -14 L77 -19 Q74 -11 69 -8 Q40 -24 17 -5Z', '#3b2138');
      }
      this.oval(97, 28, 5.2, 5.2, '#ffe0ac', '#77465a', 1);
      this.spark(98, 40, 8, '#ffd4a4');
      ctx.restore();
    }
    this.path('M4 0 Q1 22 -6 31 Q-4 36 6 33', null, dark, 1.5);
    this.oval(0, 31, 5, 1.8, '#ffefd274');
    this.path('M-21 61 Q-11 51 -2 55 L1 57 Q9 49 22 60 Q5 80 -16 67Z', this.gradient(0, 51, 0, 73, '#8c3d55', '#cd6576', '#a74b66'));
    this.path('M-18 61 Q1 65 18 60', null, '#713348', 1.4);
    this.path('M-7 67 Q3 69 9 66', null, '#ffc2acb3', 1.5);
    this.hair(game, shade, true);
    if (game.phase === 'title' || game.style === 'curls') {
      ctx.save(); ctx.translate(95, -87); ctx.rotate(0.43);
      this.path('M-26 -4 Q0 -10 23 -4 L23 2 Q0 9 -26 3Z', this.gradient(-24, -7, 23, 6, '#ba784b', '#fff0c0', '#d18b61'), '#692f42', 1);
      this.spark(16, -3, 7, '#fff6d6');
      ctx.restore();
    }
    this.spark(0, 185, 10, '#ffd9a4');
    this.path('M-16 193 Q0 203 16 193', null, '#f8c79f8a', 1);
  }

  targets(game) {
    const { ctx } = this;
    const color = game.service.color;
    for (const index of game.pending) {
      const [x, y] = SECTIONS[index];
      const active = index === game.focus;
      const locked = game.ordered && index !== game.pending[0];
      const radius = active ? 21 : 17;
      ctx.globalAlpha = locked ? .35 : 1;
      if (active && !this.reducedMotion.matches) {
        const pulse = 3 + (1 + Math.sin(this.clock * 5)) * 3;
        this.oval(x, y, radius + pulse, radius + pulse, null, `${color}77`);
      }
      this.oval(x + 1, y + 3, radius + 1, radius + 1, '#1d112d9c');
      this.oval(x, y, radius, radius, active ? '#3e264b' : '#2c1938c9', color, active ? 2 : 1.3);
      if (game.ordered) {
        ctx.font = '700 14px system-ui';
        ctx.fillStyle = color; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(String(game.totalSections - game.pending.length + game.pending.indexOf(index) + 1), x, y);
      } else {
        this.spark(x, y, active ? 9 : 6, color);
      }
      ctx.globalAlpha = 1;
    }
  }

  effects() {
    const { ctx } = this;
    for (const particle of this.particles) {
      const { x, y, size, color, kind } = particle;
      ctx.globalAlpha = particle.life / particle.duration;
      if (kind === 'wash') this.oval(x, y, size, size, '#bafeec33', '#cffff7', 1);
      else if (kind === 'cut') this.path(`M${x - size} ${y + size} l${size * 2} ${-size * 2}`, null, color, 1.5);
      else this.spark(x, y, size, color);
    }
    ctx.font = '800 16px system-ui';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const popup of this.popups) {
      ctx.globalAlpha = Math.min(1, popup.life * 4);
      ctx.strokeStyle = '#25122f'; ctx.lineWidth = 4;
      ctx.strokeText(popup.label, popup.x, popup.y);
      ctx.fillStyle = popup.color;
      ctx.fillText(popup.label, popup.x, popup.y);
    }
    ctx.globalAlpha = 1;
  }

  draw(game, dt) {
    this.animate(dt);
    const { ctx, width, height, canvas, compact } = this;
    const title = game.phase === 'title';
    this.cx = compact ? width * .5 : title ? width * .73 : width * .41;
    this.cy = compact ? height * (title ? .33 : .37) : height * .47;
    this.zoom = compact ? Math.min(1.24, height / (title ? 890 : 800)) : 1.12;
    ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
    this.backdrop();
    ctx.save();
    ctx.translate(this.cx + Math.sin(this.clock * 79) * this.shake, this.cy);
    ctx.scale(this.zoom, this.zoom);
    this.portrait(game);
    if (game.phase === 'playing') this.targets(game);
    this.effects();
    ctx.restore();
  }
}

(() => {
  'use strict';

  const { field, palettes, units } = Kingdoms;
  const { width: W, height: H } = field;
  const TAU = Math.PI * 2;
  const fract = value => value - Math.floor(value);
  const noise = n => fract(Math.sin(n * 127.1 + 71.7) * 43758.5453);

  class Renderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.background = new Image();
      this.background.src = './assets/bg.jpg';
      this.scenery = document.createElement('canvas');
      this.scenery.width = W;
      this.scenery.height = H;
      this.particles = [];
      this.rings = [];
      this.labels = [];
      this.embers = Array.from({ length: 65 }, (_, i) => ({
        x: noise(i + 12) * W, z: noise(i + 231) * H, size: 0.8 + noise(i + 394) * 2.6, speed: 9 + noise(i + 510) * 31,
      }));
      this.reset();
    }

    reset() {
      this.particles.length = 0;
      this.rings.length = 0;
      this.labels.length = 0;
      this.shake = 0;
      this.wave = null;
    }

    polygon(points, fill, stroke, width = 1) {
      const c = this.ctx;
      c.beginPath();
      c.moveTo(...points[0]);
      for (const point of points.slice(1)) c.lineTo(...point);
      c.closePath();
      c.fillStyle = fill;
      c.fill();
      if (stroke) {
        c.strokeStyle = stroke;
        c.lineWidth = width;
        c.stroke();
      }
    }

    line(points, color, width) {
      const c = this.ctx;
      c.beginPath();
      c.moveTo(...points[0]);
      for (const point of points.slice(1)) c.lineTo(...point);
      c.strokeStyle = color;
      c.lineWidth = width;
      c.stroke();
    }

    ellipse(x, y, rx, ry, color) {
      const c = this.ctx;
      c.beginPath();
      c.ellipse(x, y, rx, ry, 0, 0, TAU);
      c.fillStyle = color;
      c.fill();
    }

    linear(x, y, x2, y2, stops) {
      const gradient = this.ctx.createLinearGradient(x, y, x2, y2);
      for (const [at, color] of stops) gradient.addColorStop(at, color);
      return gradient;
    }

    radial(x, y, radius, stops) {
      const gradient = this.ctx.createRadialGradient(x, y, 0, x, y, radius);
      for (const [at, color] of stops) gradient.addColorStop(at, color);
      return gradient;
    }

    cover() {
      const c = this.ctx;
      c.fillStyle = this.linear(0, 0, W, H, [[0, '#181c20'], [0.52, '#543532'], [1, '#24201d']]);
      c.fillRect(0, 0, W, H);
      const img = this.background;
      if (!img.naturalWidth) return;
      const scale = Math.max(W / img.naturalWidth, H / img.naturalHeight);
      const width = img.naturalWidth * scale, height = img.naturalHeight * scale;
      c.drawImage(img, (W - width) / 2, (H - height) / 2, width, height);
    }

    backdrop(stage, title) {
      const loaded = Boolean(this.background.naturalWidth);
      if (this.lastStage === stage && this.lastTitle === title && this.lastLoad === loaded) return;
      this.lastStage = stage;
      this.lastTitle = title;
      this.lastLoad = loaded;
      const surface = this.ctx;
      this.ctx = this.scenery.getContext('2d');
      const c = this.ctx;
      this.cover();
      c.fillStyle = title
        ? this.linear(0, 0, W, 200, [[0, 'rgba(14,14,15,.96)'], [0.48, 'rgba(32,21,19,.91)'], [1, 'rgba(56,25,23,.73)']])
        : this.linear(0, 0, 0, H, [[0, 'rgba(17,22,25,.96)'], [0.35, 'rgba(26,28,31,.62)'], [0.62, 'rgba(39,27,28,.30)'], [1, 'rgba(18,19,22,.95)']]);
      c.fillRect(0, 0, W, H);
      if (title) this.titleBackdrop();
      else this.arenaBackdrop(stage);
      this.ctx = surface;
    }

    titleBackdrop() {
      const c = this.ctx;
      c.fillStyle = this.radial(938, 306, 450, [[0, '#cb634a83'], [0.55, '#913b324d'], [1, '#2e171200']]);
      c.fillRect(400, 0, 880, H);
      const sun = this.linear(0, 80, 0, 531, [[0, '#ffb07a'], [0.43, '#cb5342'], [1, '#6e2b2a']]);
      this.ellipse(928, 319, 216, 216, sun);
      c.beginPath();
      c.arc(928, 319, 226, 0, TAU);
      c.strokeStyle = '#e5ac774e';
      c.lineWidth = 1;
      c.stroke();
      c.save();
      c.beginPath();
      c.arc(928, 319, 216, 0, TAU);
      c.clip();
      for (let i = 0; i < 105; i++) {
        const y = 106 + noise(i + 803) * 435;
        const x = 685 + noise(i + 130) * 430;
        c.fillStyle = i % 2 ? '#2f18131b' : '#ffdaa827';
        c.fillRect(x, y, 18 + noise(i + 400) * 160, 1 + noise(i + 210) * 2.4);
      }
      c.restore();
      this.polygon([[0, 602], [465, 570], [606, 521], [646, 529], [728, 480], [786, 521], [874, 453], [946, 486], [1023, 434], [1083, 461], [1173, 409], [1280, 444], [1280, 720], [0, 720]], '#4b282ad4');
      this.polygon([[0, 643], [470, 614], [565, 566], [632, 578], [706, 552], [778, 596], [869, 554], [944, 566], [1032, 511], [1126, 543], [1215, 501], [1280, 524], [1280, 720], [0, 720]], '#231d21');
      for (const [x, y, w] of [[642, 555, 47], [747, 574, 35], [1189, 492, 65], [1118, 520, 36]]) this.tower(x, y, w, '#221d20');
      c.fillStyle = this.linear(0, 514, 0, H, [[0, '#130f1300'], [1, '#100f11']]);
      c.fillRect(0, 514, W, H - 514);
    }

    tower(x, y, w, color) {
      const c = this.ctx;
      c.fillStyle = color;
      c.fillRect(x - w * 0.34, y - w * 0.41, w * 0.68, w * 0.65);
      this.polygon([[x - w * 0.66, y - w * 0.38], [x - w * 0.27, y - w * 0.55], [x, y - w * 0.84], [x + w * 0.27, y - w * 0.55], [x + w * 0.66, y - w * 0.38]], color);
      c.fillStyle = '#ffd29050';
      c.fillRect(x - w * 0.08, y - w * 0.25, w * 0.16, w * 0.22);
    }

    arenaBackdrop(stage) {
      const c = this.ctx;
      c.fillStyle = this.radial(705, 195, 640, [[0, stage.tint + '6b'], [1, '#18172000']]);
      c.fillRect(0, 0, W, 540);
      this.ellipse(942, 162, 73, 73, stage.tint + '82');
      for (let pass = 0; pass < 2; pass++) {
        const ridge = [[0, 334]];
        for (let i = 0; i <= 32; i++) ridge.push([i * 40, 157 + pass * 43 + noise(i + pass * 41) * 83 + Math.sin(i * 0.48) * 27]);
        this.polygon([...ridge, [W, 340]], pass ? '#332f39' : '#3e3a46a8');
      }
      const wall = this.linear(0, 230, 0, 345, [[0, '#44393d'], [1, '#201f23']]);
      c.fillStyle = wall;
      c.fillRect(0, 252, W, 75);
      for (let i = -1; i < 25; i++) {
        const x = i * 57;
        c.fillStyle = wall;
        c.fillRect(x, 243, 32, 17);
        c.fillStyle = '#e9b28327';
        c.fillRect(x, 242, 32, 2);
      }
      for (const [x, w] of [[132, 152], [350, 89], [640, 225], [929, 90], [1145, 146]]) this.tower(x, 270, w, '#241f26');
      c.fillStyle = this.linear(0, 295, 0, 650, [[0, '#31262aeb'], [0.48, '#694d36a3'], [1, '#191b20ec']]);
      c.fillRect(0, 302, W, H - 302);
      this.polygon([[104, 308], [1176, 308], [1280, 602], [0, 602]], '#d4a66f0d', '#f6c88753');
      c.save();
      c.translate(640, 472);
      c.scale(1, 0.41);
      for (const r of [72, 89, 148, 154, 299, 480, 603]) {
        c.beginPath();
        c.arc(0, 0, r, 0, TAU);
        c.strokeStyle = r < 150 ? '#f5c28246' : '#381d2190';
        c.lineWidth = r === 154 ? 5 : 2;
        c.stroke();
      }
      for (let i = 0; i < 24; i++) {
        c.rotate(TAU / 24);
        this.line([[145, 0], [155, 0]], '#efb87576', 2);
      }
      c.fillStyle = '#f4c58831';
      c.textAlign = 'center';
      c.font = 'bold 95px system-ui';
      c.fillText('蜀', 0, 33);
      c.restore();
      for (let i = 0; i < 280; i++) {
        const x = noise(i + 399) * W, y = 314 + noise(i + 828) * 286;
        this.line([[x, y], [x + 1 + noise(i + 20) * 14, y + noise(i + 88) * 2]], i % 2 ? '#f6bf7624' : '#1e191c46', 1);
      }
      c.fillStyle = this.radial(640, 390, 735, [[0, '#140f1200'], [0.67, '#140f1211'], [1, '#140f12aa']]);
      c.fillRect(0, 0, W, H);
    }

    banner(x, y, size, time, color, glyph, dir = 1) {
      const c = this.ctx;
      c.save();
      c.translate(x, y);
      c.scale(size * dir, size);
      const sway = Math.sin(time * 2.7 + x * 0.045) * 9;
      this.line([[0, 7], [0, -132]], '#1a1518', 7);
      this.line([[-1, 7], [-1, -132]], '#c38b59', 1.8);
      this.polygon([[-5, -131], [0, -147], [5, -131]], '#ddb27a', '#3b2627', 1);
      const silk = this.linear(3, -124, 92, -60, [[0, '#371e28'], [0.38, color], [0.65, color], [1, '#301c28']]);
      this.polygon([[3, -125], [55, -122 + sway * 0.4], [101, -111 + sway], [79, -84 + sway], [99, -61 + sway], [45, -67 + sway * 0.4], [3, -70]], silk, '#e5aa756f');
      this.line([[7, -119], [55, -116 + sway * 0.4], [90, -107 + sway]], '#ffe2a567', 1.5);
      c.save();
      c.translate(39, -91 + sway * 0.3);
      c.scale(dir, 1);
      c.font = 'bold 27px system-ui';
      c.textAlign = 'center';
      c.fillStyle = '#f9cb92';
      c.fillText(glyph, 0, 0);
      c.restore();
      c.restore();
    }

    warrior(actor, time, scale, portrait = false) {
      const c = this.ctx;
      const hero = actor.kind === 'hero';
      const officer = actor.kind === 'officer';
      const colors = hero ? palettes.hero : officer ? palettes.officer : actor.kind === 'ally' ? palettes.ally : palettes.enemy;
      const stride = Math.sin(actor.gait) * actor.walk;
      const bob = Math.sin(time * 4 + actor.id) * 1.5 - Math.abs(stride) * 4;
      const wind = Math.sin(time * 4 + actor.id) * 5;
      if (!portrait) this.ellipse(actor.x, actor.z, 26 * scale, 8 * scale, '#150f16a8');
      c.save();
      c.translate(actor.x, actor.z);
      c.scale(actor.dir * scale, scale);
      c.lineCap = 'round';
      c.lineJoin = 'round';
      const body = this.linear(-19, -97, 27, -42, [[0, colors.light], [0.31, colors.mid], [0.71, colors.dark], [1, '#151921']]);
      const plate = this.linear(-9, -102, 12, -50, [[0, '#fff0bf'], [0.24, colors.trim], [0.57, '#745445'], [1, '#2a232a']]);
      if (hero || officer) {
        const cape = this.linear(-75, -74, 9, -17, [[0, hero ? '#347c76' : '#813f65'], [0.47, colors.cloth], [1, colors.dark]]);
        c.beginPath();
        c.moveTo(-8, -94 + bob);
        c.bezierCurveTo(-37, -75, -37, -32 + wind, -85 - wind, -23);
        c.quadraticCurveTo(-48, 2 + wind, -13, -13);
        c.quadraticCurveTo(9, -40, 7, -88);
        c.closePath();
        c.fillStyle = cape;
        c.fill();
        c.strokeStyle = '#161b24';
        c.lineWidth = 1.8;
        c.stroke();
        this.line([[-9, -88], [-31, -58], [-44, -33 + wind], [-72 - wind, -25]], colors.light + '80', 1.3);
        this.line([[-12, -71], [-24, -34 + wind], [-50, -16]], '#14252d9e', 2);
      }
      this.limb([[0, -46 + bob], [-11 - stride * 10, -23], [-15 - stride * 18, -3], [-4 - stride * 18, -3]], colors.dark, 8);
      this.limb([[3, -45 + bob], [16 + stride * 7, -25], [10 + stride * 17, -4], [23 + stride * 17, -4]], colors.mid, 9);
      this.line([[13 + stride * 7, -22], [10 + stride * 12, -9]], colors.trim, 1.7);
      this.polygon([[-16, -84 + bob], [13, -89 + bob], [24, -73 + bob], [15, -55 + bob], [12, -39 + bob], [-12, -43 + bob], [-20, -61 + bob]], actor.flash ? '#fff0ca' : body, '#151821', 2);
      this.polygon([[-17, -50 + bob], [16, -51 + bob], [20, -39 + bob], [4, -28 + bob], [-15, -37 + bob]], body, '#211b25', 1.1);
      for (let i = 0; i < 4; i++) this.line([[-12 + i * 7, -47 + bob], [-11 + i * 8, -37 + bob]], colors.trim + '93', 1);
      this.line([[-14, -53 + bob], [13, -54 + bob]], colors.trim, 2.3);
      this.polygon([[-7, -80 + bob], [11, -83 + bob], [15, -71 + bob], [6, -60 + bob], [-6, -65 + bob]], body, colors.light + '77');
      this.ellipse(5, -72 + bob, 3, 3, colors.trim);

      const head = -103 + bob;
      this.ellipse(1, head, 16, 16, '#141b23');
      this.ellipse(2.5, head - 2, 13.5, 13, this.linear(-8, head - 14, 15, head + 8, [[0, colors.mid], [0.47, '#29323b'], [1, '#10151e']]));
      this.polygon([[-17, head - 3], [-12, head - 14], [2, head - 18], [14, head - 12], [19, head - 4], [10, head - 7], [-12, head + 1]], body, '#1a1721', 1.6);
      this.line([[-13, head - 3], [1, head - 9], [15, head - 7]], colors.trim, 1.5);
      this.line([[4, head + 1], [11, head - 1]], '#fff3d0', 1.8);
      if (hero || officer) {
        c.beginPath();
        c.moveTo(-6, head - 13);
        c.quadraticCurveTo(-12, head - 35, -33 + wind, head - 25);
        c.quadraticCurveTo(-20, head - 22, -18, head - 11);
        c.closePath();
        c.fillStyle = hero ? '#c84e47' : colors.light;
        c.fill();
        this.line([[-8, head - 15], [-17, head - 24], [-27 + wind, head - 25]], '#f5ad81', 1);
      }

      let hand = [27 + stride * 5, -65 + bob];
      if (actor.windup) hand = [9, -85 + bob];
      if (actor.swing) hand = [50, -61 + bob];
      this.limb([[-10, -78 + bob], [-26, -60 + bob], [-14, -51 + bob]], colors.dark, 6);
      this.limb([[14, -77 + bob], [24, -65 + bob], hand], colors.mid, 7);
      this.ellipse(16, -77 + bob, 9, 6, plate);
      this.ellipse(hand[0], hand[1], 4.5, 4, colors.trim);

      if (actor.kind === 'shield') {
        const x = hand[0], y = hand[1];
        this.polygon([[x - 9, y - 19], [x + 13, y - 22], [x + 24, y - 9], [x + 17, y + 16], [x + 1, y + 25], [x - 13, y + 9]], plate, '#261e27', 2.6);
        this.polygon([[x - 5, y - 14], [x + 12, y - 17], [x + 18, y - 7], [x + 12, y + 12], [x + 2, y + 17], [x - 8, y + 7]], body, colors.trim);
        this.ellipse(x + 5, y, 4, 5, colors.trim);
      } else if (actor.kind === 'archer') {
        const [x, y] = hand;
        c.beginPath();
        c.moveTo(x - 7, y - 25);
        c.quadraticCurveTo(x + 27, y, x - 7, y + 25);
        c.strokeStyle = colors.trim;
        c.lineWidth = 3;
        c.stroke();
        this.line([[x - 7, y - 25], [x - 12, y], [x - 7, y + 25]], '#f1dac3', 1);
      } else {
        c.save();
        c.translate(...hand);
        c.rotate(portrait ? -0.24 : actor.swing ? 0.09 : actor.windup ? -0.87 : -0.38 + stride * 0.09);
        const spear = hero || officer || actor.kind === 'lancer';
        const reach = portrait ? 111 : spear ? 56 : 35;
        this.limb([[-(portrait ? 72 : 25), 0], [reach, 0]], '#a07758', spear ? 3.5 : 4);
        this.line([[-(portrait ? 71 : 24), -1.4], [reach, -1.4]], colors.trim, 1);
        this.polygon([[reach - 5, -5], [reach + 5, -6], [reach + (portrait ? 30 : 16), -1], [reach + 6, 7], [reach - 5, 4]], plate, '#221e27', 1.1);
        this.line([[reach - 2, 0], [reach + (portrait ? 26 : 13), -1]], '#fff4d7', 1.1);
        if (hero) this.polygon([[reach - 6, 1], [reach - 16, 11], [reach - 8, 24 + wind], [reach + 1, 15]], '#bc4f47');
        c.restore();
      }
      c.restore();
    }

    limb(points, color, thickness) {
      this.line(points, '#171821', thickness + 2.7);
      this.line(points, color, thickness);
    }

    title(time, stage) {
      const c = this.ctx;
      this.banner(1080, 571, 3.1, time, '#9e423a', stage.banner);
      this.banner(700, 607, 2.25, time + 1, '#32675d', '蜀', -1);
      this.ellipse(934, 659, 170, 24, '#100e12bd');
      this.warrior({ kind: 'hero', x: 997, z: 655, dir: -1, gait: 0, walk: 0, id: 0 }, time, 3.9, true);
      c.fillStyle = this.linear(0, 0, 540, 0, [[0, '#110f11a1'], [0.67, '#110f115d'], [1, '#110f1100']]);
      c.fillRect(0, 0, 540, H);
    }

    telegraph(actor) {
      const c = this.ctx;
      if (!actor.target) return;
      const t = 1 - actor.windup / units[actor.kind].windup;
      const d = Math.hypot(actor.target.x - actor.x, actor.target.z - actor.z) || 1;
      const reach = actor.kind === 'archer' ? d : units[actor.kind].reach + 10;
      const x = actor.x + (actor.target.x - actor.x) / d * reach;
      const z = actor.z + (actor.target.z - actor.z) / d * reach;
      c.save();
      c.globalAlpha = 0.3 + t * 0.6;
      this.line([[actor.x, actor.z], [x, z]], '#f45b49', actor.kind === 'archer' ? 2 : 5);
      this.ellipse(x, z, 5 + t * 5, 3 + t * 2, '#ff9e65');
      c.restore();
    }

    battle(game, time) {
      this.banner(149, 330, 1.32, time, '#3c7e69', '蜀');
      this.banner(1139, 331, 1.32, time, '#9e423a', game.stage.banner, -1);
      for (const drop of game.drops) {
        const lift = Math.sin(time * 6 + drop.x) * 4;
        this.ellipse(drop.x, drop.z, 17, 6, '#69e3a958');
        this.polygon([[drop.x, drop.z - 26 + lift], [drop.x + 9, drop.z - 16 + lift], [drop.x, drop.z - 6 + lift], [drop.x - 9, drop.z - 16 + lift]], '#a3ebad', '#e8ffe6', 2);
      }
      const actors = [game.hero, ...game.allies, ...game.enemies].filter(actor => actor.hp > 0).sort((a, b) => a.z - b.z);
      for (const actor of actors) this.telegraph(actor);
      for (const actor of actors) {
        const hero = actor.kind === 'hero';
        const scale = 0.67 + (actor.z - field.far) * 0.0008;
        if (hero) {
          this.ellipse(actor.x, actor.z, 29, 9, game.inspired > 0 ? '#efd18ba0' : '#84dfb364');
          this.ellipse(actor.x, actor.z, 21, 6, '#18272c');
        }
        this.warrior(actor, time, scale * (hero ? 1.31 : actor.kind === 'officer' ? 1.23 : 1));
        if (actor.kind === 'officer' || (!hero && (actor.flash || actor.hp < actor.maxHp))) this.unitHealth(actor, game.stage);
      }
      for (const arrow of game.arrows) {
        const dx = arrow.vx * 0.055;
        const dz = arrow.vz * 0.055;
        this.line([[arrow.x - dx, arrow.z - dz - 30], [arrow.x, arrow.z - 30]], '#ff795960', 6);
        this.line([[arrow.x - dx, arrow.z - dz - 30], [arrow.x, arrow.z - 30]], '#ffd6a8', 2);
      }
    }

    unitHealth(actor, stage) {
      const c = this.ctx;
      const officer = actor.kind === 'officer';
      const y = actor.z - (officer ? 131 : 105);
      c.fillStyle = '#16131c';
      c.fillRect(actor.x - 20, y, 40, 4);
      c.fillStyle = actor.kind === 'ally' ? '#8fd2a5' : '#e47763';
      c.fillRect(actor.x - 20, y, 40 * actor.hp / actor.maxHp, 4);
      if (officer) {
        c.font = '800 13px system-ui';
        c.textAlign = 'center';
        c.fillStyle = '#ffe0a0';
        c.fillText(stage.boss || 'Officer', actor.x, y - 5);
      }
    }

    burst(event, color, count, speed) {
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * TAU;
        const force = (0.25 + Math.random() * 0.75) * speed;
        const life = 0.19 + Math.random() * 0.49;
        this.particles.push({ x: event.x, y: event.z - 46, vx: Math.cos(angle) * force, vy: Math.sin(angle) * force * 0.8, color, life, max: life, size: 1 + Math.random() * 3 });
      }
    }

    events(events) {
      for (const event of events) {
        if (event.type === 'slash' || event.type === 'sweep' || event.type === 'rally') {
          this.rings.push({ ...event, life: 0.43 });
          this.burst(event, event.type === 'rally' ? '#a9efb8' : '#ffd49a', 13, 190);
        }
        if (event.type === 'hit' || event.type === 'block' || event.type === 'defeat') {
          this.burst(event, event.type === 'block' ? '#d2dce1' : '#ffad75', event.type === 'defeat' ? 24 : 10, event.heavy ? 320 : 170);
          this.shake = Math.max(this.shake, event.heavy ? 7 : 2.7);
        }
        let label;
        if (event.type === 'points') label = '+' + event.points;
        if (event.type === 'block') label = 'GUARD';
        if (event.type === 'heal') label = 'RECOVERED';
        if (event.type === 'rally') label = 'LEGION RALLY';
        if (event.type === 'slash' && event.combo > 1) label = event.combo + ' HIT CHAIN';
        if (label) this.labels.push({ x: event.x, y: event.z - 98, label, life: 0.88 });
        if (event.type === 'wave') this.wave = { text: 'WAVE ' + event.wave + ' / ' + event.total, life: 1.9 };
      }
    }

    effects(dt) {
      const c = this.ctx;
      for (const p of this.particles) {
        p.life -= dt;
        if (p.life <= 0) continue;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vy += dt * 190;
        c.globalAlpha = p.life / p.max;
        this.line([[p.x - p.vx * 0.024, p.y - p.vy * 0.024], [p.x, p.y]], p.color, p.size);
      }
      this.particles = this.particles.filter(p => p.life > 0);
      for (const ring of this.rings) {
        ring.life -= dt;
        if (ring.life <= 0) continue;
        const t = 1 - ring.life / 0.43;
        c.save();
        c.globalAlpha = (1 - t) * 0.88;
        const slash = ring.type === 'slash', rally = ring.type === 'rally';
        c.translate(ring.x, ring.z - (rally ? 0 : 44));
        c.scale(ring.dir, 0.49);
        for (let i = 0; i < 3; i++) {
          c.beginPath();
          const radius = (slash ? 58 + ring.combo * 16 : 94) + t * (slash ? 34 : 108) + i * 7;
          c.arc(0, 0, radius, slash ? -1.02 + t * 0.8 + i * 0.11 : t * 2, slash ? 0.22 + t * 0.92 + i * 0.11 : t * 2 + TAU - i * 0.55);
          c.strokeStyle = rally ? ['#e6ffda', '#a5e7ac', '#60a991'][i] : ['#fff2c7', '#ffc07c', '#df6a4d'][i];
          c.lineWidth = i === 0 ? 5 : 2;
          c.stroke();
        }
        c.restore();
      }
      this.rings = this.rings.filter(effect => effect.life > 0);
      c.textAlign = 'center';
      for (const label of this.labels) {
        label.life -= dt;
        if (label.life <= 0) continue;
        label.y -= dt * 40;
        c.globalAlpha = Math.min(1, label.life * 3);
        c.font = '900 18px system-ui';
        c.strokeStyle = '#2b1b24';
        c.lineWidth = 4;
        c.strokeText(label.label, label.x, label.y);
        c.fillStyle = '#ffe0a0';
        c.fillText(label.label, label.x, label.y);
      }
      this.labels = this.labels.filter(label => label.life > 0);
      c.globalAlpha = 1;
    }

    render(game, time, dt) {
      const c = this.ctx;
      const title = game.phase === 'title';
      this.backdrop(game.stage, title);
      this.shake = Math.max(0, this.shake - dt * 27);
      c.drawImage(this.scenery, 0, 0);
      c.save();
      if (this.shake) c.translate(Math.sin(time * 101) * this.shake, Math.cos(time * 87) * this.shake * 0.5);
      if (title) this.title(time, game.stage);
      else this.battle(game, time);
      this.effects(dt);
      for (const ember of this.embers) {
        const x = (ember.x + time * ember.speed * 0.63) % W;
        const y = H - ((ember.z + time * ember.speed) % H);
        c.globalAlpha = (0.27 + Math.sin(time * 2 + ember.z) * 0.2) * (title && x < 560 ? 0.26 : 1);
        this.ellipse(x, y, ember.size, ember.size * 0.65, '#ffc48c');
      }
      c.restore();
      if (this.wave && !title) {
        this.wave.life -= dt;
        if (this.wave.life > 0) {
          c.save();
          c.globalAlpha = Math.min(1, this.wave.life * 2.6);
          c.fillStyle = this.linear(426, 0, 854, 0, [[0, '#1e182000'], [0.5, '#1e1820e8'], [1, '#1e182000']]);
          c.fillRect(426, 200, 428, 43);
          c.fillStyle = '#ffdfaa';
          c.textAlign = 'center';
          c.font = '800 22px system-ui';
          c.fillText(this.wave.text, W / 2, 229);
          c.restore();
        }
      }
    }
  }

  Kingdoms.Renderer = Renderer;
})();

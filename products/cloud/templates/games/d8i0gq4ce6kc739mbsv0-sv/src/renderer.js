'use strict';

const SwordRenderer = (() => {
  const { width, height, floor } = SWORD.arena;
  const tau = Math.PI * 2;
  const repeat = (seed, span) => ((seed * 16807) % 2147483647 % 1009) / 1009 * span;

  function create(canvas) {
    const ctx = canvas.getContext('2d', { alpha: false });
    const assets = {};
    for (const [name, path] of Object.entries(SWORD.assets)) {
      if (!path) continue;
      const img = new Image();
      img.src = path;
      assets[name] = img;
    }
    const dust = [];
    const pops = [];
    let shake = 0;
    let pixelWidth = 0;
    let pixelHeight = 0;

    function gradient(y1, y2, ...colors) {
      const g = ctx.createLinearGradient(0, y1, 0, y2);
      colors.forEach((color, i) => g.addColorStop(i / (colors.length - 1), color));
      return g;
    }
    function shape(fill, ...points) {
      ctx.beginPath();
      ctx.moveTo(points[0], points[1]);
      for (let i = 2; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1]);
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
    }
    function oval(x, y, rx, ry, color, angle = 0) {
      ctx.beginPath();
      ctx.ellipse(x, y, rx, ry, angle, 0, tau);
      ctx.fillStyle = color;
      ctx.fill();
    }
    function line(color, weight, ...points) {
      ctx.beginPath();
      ctx.moveTo(points[0], points[1]);
      for (let i = 2; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1]);
      ctx.strokeStyle = color;
      ctx.lineWidth = weight;
      ctx.stroke();
    }
    function sprite(image, x, y, maxWidth, maxHeight) {
      if (!image?.naturalWidth) return false;
      const scale = Math.min(maxWidth / image.naturalWidth, maxHeight / image.naturalHeight);
      const w = image.naturalWidth * scale;
      const h = image.naturalHeight * scale;
      ctx.drawImage(image, x - w / 2, y - h, w, h);
      return true;
    }

    function gate(x, y, palette) {
      ctx.save();
      ctx.translate(x, y);
      if (!sprite(assets.scene, 0, 0, 142, 120)) {
        ctx.globalAlpha = .8;
        shape('#394c38', -45, 0, -42, -76, -34, -79, -33, 0);
        shape('#394c38', 34, 0, 33, -79, 41, -76, 45, 0);
        line(palette.trim, 1, -41, -75, -43, 0, -36, 0);
        line(palette.trim, 1, 39, -75, 42, 0);
        shape('#66452e', -53, -62, 53, -62, 53, -56, -53, -56);
        shape('#435a45', -71, -90, -43, -83, 43, -83, 71, -90, 62, -76, 38, -72, -38, -72, -62, -76);
        line('#f0d386', 1.3, -71, -90, -43, -83, 43, -83, 71, -90);
        shape('#88663b', -9, -78, 9, -78, 7, -57, -7, -57);
        shape('#edce7c', 0, -75, 4, -69, 0, -63, -4, -69);
        for (const side of [-1, 1]) {
          line('#4d4631', 1.3, side * 51, -75, side * 51, -45);
          oval(side * 51, -41, 4, 6, '#dffa89');
          oval(side * 51, -41, 7, 10, '#fceb6d45');
        }
      }
      ctx.restore();
    }

    function landscape(palette, time, title) {
      ctx.fillStyle = gradient(0, floor, palette.sky, '#fff5d4', palette.haze);
      ctx.fillRect(0, 0, width, height);
      const bg = assets.background;
      if (bg?.naturalWidth) {
        const s = Math.max(width / bg.naturalWidth, height / bg.naturalHeight);
        const w = bg.naturalWidth * s;
        const h = bg.naturalHeight * s;
        ctx.drawImage(bg, (width - w) / 2, (height - h) / 2, w, h);
      }
      ctx.fillStyle = gradient(0, floor, palette.sky + (title ? '44' : '57'), '#fff3d51c', palette.haze + '38');
      ctx.fillRect(0, 0, width, floor);
      const light = ctx.createRadialGradient(197, 325, 8, 197, 325, 135);
      light.addColorStop(0, '#fff6c39e');
      light.addColorStop(.58, '#fff0b536');
      light.addColorStop(1, '#fff0b500');
      ctx.fillStyle = light;
      ctx.fillRect(0, 190, width, 275);
      oval(196, 326, 42, 42, '#fff7cd83');
      const ridge = gradient(292, 475, palette.hill + '59', palette.haze + 'a6', palette.haze + '00');
      shape(ridge, 0, 392, 33, 378, 48, 357, 61, 356, 91, 320, 127, 371, 143, 374,
        177, 410, 202, 412, 254, 366, 273, 369, 304, 335, 322, 347, 338, 350, 390, 392, 390, 502, 0, 502);
      shape('#fff1c371', 48, 357, 61, 356, 91, 320, 127, 371, 105, 353, 92, 352, 85, 338, 64, 367);
      shape('#fff1c354', 273, 369, 304, 335, 322, 347, 338, 350, 324, 357, 308, 349, 289, 366);
      for (let layer = 0; layer < 3; layer++) {
        ctx.beginPath();
        ctx.moveTo(0, floor);
        const base = 425 + layer * 33;
        for (let x = 0; x <= width; x += 3) {
          ctx.lineTo(x, base + Math.sin(x / (64 - layer * 9) + layer * 2) * (23 - layer * 3) +
            Math.cos(x / 91 - layer * 3) * (20 - layer * 4));
        }
        ctx.lineTo(width, floor);
        ctx.fillStyle = [palette.haze + 'b8', palette.hill + '9a', palette.hill + 'cd'][layer];
        ctx.fill();
      }
      for (let i = 0; i < 17; i++) {
        const x = i * 25 + repeat(i + 8, 13) - 7;
        if (x > 106 && x < 284) continue;
        const y = 518 + repeat(i + 11, 20);
        const h = 14 + repeat(i + 109, 40);
        const fill = i % 2 ? '#466048b9' : '#59734fba';
        shape(fill, x - 4, y + 4, x - 4, y - h * .35, x - h * .28, y - h * .23, x - h * .16, y - h * .58,
          x - h * .20, y - h * .52, x, y - h, x + h * .22, y - h * .51,
          x + h * .13, y - h * .58, x + h * .28, y - h * .21, x + 4, y - h * .34, x + 4, y + 4);
      }
      gate(195, floor - 9, palette);
      ctx.fillStyle = gradient(floor - 6, height, palette.grass, palette.soil, '#14251f');
      ctx.fillRect(0, floor - 6, width, height - floor + 6);
      shape(gradient(floor - 7, floor + 12, '#f5d692', '#b28d58', '#6b6241'),
        0, floor - 4, 57, floor - 6, 144, floor - 5, 228, floor - 7, 319, floor - 5, width, floor - 7,
        width, floor + 5, 331, floor + 10, 260, floor + 6, 144, floor + 10, 52, floor + 8, 0, floor + 10);
      for (let i = 0; i < 76; i++) {
        const x = repeat(82 + i * 17, width);
        const y = floor + 1 + repeat(52 + i * 89, 130);
        if (y < floor + 12) {
          oval(x, y, 1 + repeat(i + 8, 5), .7, i % 2 ? '#514d33a8' : '#feebb9');
          continue;
        }
        const w = 4 + repeat(15 + i * 11, 16);
        shape(i % 2 ? '#e7b8661e' : '#0d19183d', x, y, x + w * .8, y - 3, x + w, y, x + w * .72, y + 2);
      }
      for (let i = 0; i < 25; i++) {
        const x = repeat(7 + i * 31, width);
        const y = ((repeat(50 + i * 29, floor) - time * (6 + i % 8)) % floor + floor) % floor;
        oval((x + Math.sin(time * .7 + i) * 12 + width) % width, y, 1 + (i % 4) * .22, .9, i % 3 ? '#ffffd6b5' : '#e8a342b5');
      }
    }

    function grass(time, palette) {
      for (let i = 0; i < 36; i++) {
        const x = i * 12 + repeat(i * 13 + 8, 7) - 10;
        const y = floor + 10 + repeat(48 + i * 11, 19);
        const h = 4 + repeat(88 + i * 7, 14);
        const swing = Math.sin(time * 2.3 + x / 25) * 3;
        shape(i % 2 ? palette.grass : '#4f7044', x - 4, y, x - 5 + swing, y - h, x, y - 5,
          x + 4 + swing, y - h * .75, x + 2, y - 3, x + 8, y - h * .55, x + 5, y);
        if (i % 5 === 1) {
          line('#799a52', 1, x + 2, y, x + 3 + swing, y - h - 4);
          oval(x + 3 + swing, y - h - 4, 2.1, 1.8, i % 2 ? '#ffe193' : '#fff7cc');
        }
      }
    }

    function blade(angle, warm) {
      ctx.save();
      ctx.translate(13, -31);
      ctx.rotate(angle);
      shape(gradient(0, -39, '#988a58', warm ? '#e6b877' : '#a8d1cb', '#ffffe2'),
        -3, -5, -3, -31, 0, -42, 4, -33, 3, -6);
      line('#fffcea', 1.3, 0, -40, 0, -7);
      ctx.fillStyle = '#f1c263';
      ctx.fillRect(-8, -7, 16, 3.5);
      ctx.fillStyle = '#422c26';
      ctx.fillRect(-2, -3, 4, 11);
      oval(0, 8, 2.8, 2, '#e2a750');
      ctx.restore();
    }

    function fighter(opts) {
      const { x, z, face, scale, time, hero, boss, kind, flash, stride, angle, tell } = opts;
      const bob = Math.sin(time * (stride ? 16 : 5)) * (stride ? 1.8 : .8);
      oval(x, floor + .7, (18 + (boss ? 9 : 0)) * scale, 4 * scale, '#1e261b63');
      ctx.save();
      ctx.translate(x, floor - z + bob);
      ctx.scale(face * scale, scale);
      const art = hero ? assets.player : assets.enemy;
      const strideOffset = stride ? Math.sin(time * 17) * 5 : 0;
      if (!sprite(art, 0, 2, boss ? 63 : 50, boss ? 71 : 62)) {
        const main = hero ? '#466b50' : { scout: '#745775', guard: '#865043', warden: '#4d6271', boss: '#9d503a' }[kind];
        const lit = hero ? '#9aac73' : { scout: '#b18ab3', guard: '#bb7c5a', warden: '#91a5a1', boss: '#e28c5c' }[kind];
        const deep = hero ? '#233735' : '#2b292e';
        const cloth = hero ? '#bc5038' : '#67394b';
        const metal = flash > 0 ? '#fff3af' : gradient(-66, -15, '#f5d494', lit, main, deep);
        shape(gradient(-42, 0, cloth, deep), -8, -46, -16, -39, -25 - bob, -25, -29 + bob, -12, -13, -18, -5, -14, 2, -36);
        line('#f5bb70a5', 1, -13, -44, -21 - bob, -29, -28 + bob, -14);
        for (const side of [-1, 1]) {
          const foot = side * (7 + strideOffset);
          shape(deep, side * 3 - 4, -24, side * 5 + 4, -22, foot + 5, -5, foot + 9, -3, foot + 9, 0, foot - 5, 0);
          shape(main, foot - 4, -11, foot + 5, -12, foot + 5, -6, foot - 4, -5);
        }
        shape(metal, -14, -44, -7, -48, 8, -48, 14, -42, 9, -24, 13, -17, -13, -17, -9, -26);
        shape(lit, -15, -45, -9, -47, -8, -37, -16, -37, -19, -40);
        shape('#d89d55', -10, -27, 10, -27, 11, -23, -10, -23);
        shape('#ffdb83', -2, -28, 3, -28, 5, -25, 2, -22, -3, -23, -4, -25);
        shape(metal, -13, -49, -14, -58, -10, -65, 1, -68, 10, -64, 15, -56, 10, -48, 5, -44, -6, -45);
        shape('#262e2c', -7, -58, 12, -58, 15, -54, 12, -51, -3, -51);
        shape(hero ? '#ffec9a' : '#ffbc76', 1, -56, 12, -56, 9, -53, 2, -53);
        line('#fff1b7', 1, -10, -62, 0, -67, 10, -62);
        line('#332b28', 1.4, -9, -56, -6, -48, 1, -47);
        if (hero) {
          shape(cloth, -12, -52, -17, -50, -29, -53 + bob * 2, -36, -48 + bob, -23, -44, -10, -47);
          line('#f09b62', 1, -34, -48 + bob, -24, -46, -12, -48);
        }
        if (boss) {
          shape('#f4c474', -11, -55, -21, -64, -25, -77, -16, -70, -8, -65, -3, -69, 2, -78, 7, -67, 13, -67, 20, -75, 18, -65, 12, -56);
          shape('#743a39', -2, -68, 2, -73, 6, -67, 2, -63);
        }
        shape(metal, 11, -44, 16, -41, 20, -32, 15, -28, 7, -38);
      }
      if (hero) blade(angle, false);
      else {
        oval(14, -30, boss ? 11 : 8, boss ? 12 : 10, gradient(-45, -20, '#f4ca82', '#9c6a41', '#3a3432'));
        oval(15, -31, 4, 4, tell ? '#fff8bd' : '#d89954');
        if (tell) oval(15, -31, 10 + Math.sin(time * 27) * 3, 10, '#ffd17168');
      }
      ctx.restore();
    }

    function enemyBar(enemy) {
      const boss = enemy.kind === 'boss';
      const w = boss ? 66 : 35;
      const y = floor - (boss ? 113 : 84);
      ctx.fillStyle = '#2c2926df';
      ctx.fillRect(enemy.x - w / 2 - 1, y - 1, w + 2, 5);
      ctx.fillStyle = gradient(y, y + 3, '#ffe09b', boss ? '#be4e45' : '#c56b42');
      ctx.fillRect(enemy.x - w / 2, y, w * enemy.hp / enemy.maxHp, 3);
      if (boss) {
        ctx.fillStyle = '#3e2929';
        ctx.textAlign = 'center';
        ctx.font = '850 9px system-ui';
        ctx.fillText('MUHAFIZ', enemy.x, y - 6);
      }
    }

    function arc(p) {
      const progress = 1 - Math.max(0, p.slash) / .25;
      ctx.save();
      ctx.translate(p.x, floor - p.z - 34);
      ctx.scale(p.face, 1);
      ctx.globalAlpha = Math.min(1, (1 - progress) * 1.7);
      const angle = -1.5 + progress * 2.95;
      ctx.beginPath();
      ctx.arc(4, 0, 70, angle - 1.24, angle);
      ctx.arc(4, 0, 54, angle, angle - 1.24, true);
      ctx.closePath();
      ctx.fillStyle = gradient(-64, 47, '#fff9dd', '#ffe69f', '#d68b4555');
      ctx.fill();
      ctx.beginPath();
      ctx.arc(4, 0, 70, angle - 1.16, angle);
      ctx.strokeStyle = '#fffce7';
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.restore();
    }

    function bolt(shot, t) {
      const y = floor - shot.z;
      const color = shot.friendly ? '#e8ffc3' : '#ffe3a3';
      ctx.save();
      ctx.translate(shot.x, y);
      ctx.scale(Math.sign(shot.vx), 1);
      oval(0, 0, shot.radius * 1.8, shot.radius * 1.35, shot.friendly ? '#d5f7a46d' : '#eb754357');
      shape(shot.friendly ? '#e6ffbcbe' : '#e38150cc', -24, 2 * Math.sin(t * 30), -4, -shot.radius, 4, -2, 6, 1, -4, shot.radius);
      oval(1, 0, shot.radius, shot.radius * .57, color);
      oval(3, -.8, 3, 1.6, '#fffde5');
      ctx.restore();
    }

    function feed(event) {
      const { kind, x, z = 0 } = event;
      if (kind === 'stage') {
        dust.length = 0;
        pops.length = 0;
        shake = 0;
        return;
      }
      if (x === undefined || kind === 'slash') return;
      const heavy = kind === 'defeat' || kind === 'parry' || kind === 'hurt' || kind === 'win';
      const light = kind === 'land' || kind === 'dash' || kind === 'jump' || kind === 'fire';
      const color = kind === 'hurt' ? '#ff8366' : kind === 'parry' || kind === 'win' ? '#f5ffbc' : '#ffe0a0';
      shake = Math.max(shake, kind === 'hurt' ? 5 : kind === 'parry' || kind === 'defeat' ? 3 : 0);
      for (let i = 0; i < (heavy ? 23 : light ? 7 : 12); i++) {
        const a = Math.random() * tau;
        const speed = 30 + Math.random() * (light ? 65 : 160);
        const life = .17 + Math.random() * .37;
        dust.push({ x, y: floor - z - 3, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed - 27, life, max: life, color });
      }
      if (event.points) {
        const label = kind === 'parry' ? 'SEKTİRME' : event.combo > 1 ? event.combo + '× SERİ' : '';
        pops.push({ x, y: floor - z - 17, life: .8, label, score: '+' + event.points });
      }
    }

    function effects(dt) {
      for (let i = dust.length - 1; i >= 0; i--) {
        const d = dust[i];
        d.life -= dt;
        if (d.life <= 0) { dust.splice(i, 1); continue; }
        d.vy += dt * 175;
        d.x += dt * d.vx;
        d.y += dt * d.vy;
        ctx.globalAlpha = d.life / d.max;
        line(d.color, 1.7, d.x, d.y, d.x - d.vx * .035, d.y - d.vy * .035);
      }
      for (let i = pops.length - 1; i >= 0; i--) {
        const p = pops[i];
        p.life -= dt;
        if (p.life <= 0) { pops.splice(i, 1); continue; }
        p.y -= dt * 51;
        ctx.globalAlpha = Math.min(1, p.life * 4);
        ctx.textAlign = 'center';
        ctx.font = '950 16px system-ui';
        ctx.fillStyle = '#fff2b0';
        ctx.strokeStyle = '#323328';
        ctx.lineWidth = 3;
        ctx.strokeText(p.score, p.x, p.y);
        ctx.fillText(p.score, p.x, p.y);
        ctx.font = '850 9px system-ui';
        ctx.strokeText(p.label, p.x, p.y + 12);
        ctx.fillText(p.label, p.x, p.y + 12);
      }
      ctx.globalAlpha = 1;
    }

    function render(state, idle, dt, chapter) {
      const w = Math.round(canvas.clientWidth * Math.min(2, window.devicePixelRatio || 1));
      const h = Math.round(canvas.clientHeight * Math.min(2, window.devicePixelRatio || 1));
      if (!w || !h) return;
      if (pixelWidth !== w || pixelHeight !== h) {
        pixelWidth = canvas.width = w;
        pixelHeight = canvas.height = h;
      }
      ctx.setTransform(w / width, 0, 0, h / height, 0, 0);
      const title = state.phase === 'title';
      const palette = title ? SWORD.palettes[SWORD.chapters[chapter].palette] : SWORD.levels[state.level - 1].palette;
      const time = title ? idle : state.time;
      landscape(palette, time, title);
      ctx.save();
      shake = Math.max(0, shake - dt * 24);
      if (shake) ctx.translate(Math.sin(idle * 113) * shake, Math.cos(idle * 93) * shake * .55);
      if (title) {
        fighter({ x: 98, z: 0, time, face: 1, hero: true, scale: 1.98, angle: .73 + Math.sin(time * 2) * .08 });
        fighter({ x: 294, z: 0, time: time + .7, face: -1, scale: 1.82, boss: true, kind: 'boss', tell: true });
        if (time % 3.9 < .38) arc({ x: 111, z: 6, face: 1, slash: .25 * (1 - (time % 3.9) / .38) });
      } else {
        const p = state.player;
        if (p.inv > 0 && p.dash <= 0 && Math.sin(time * 38) > 0) ctx.globalAlpha = .5;
        fighter({
          x: p.x, z: p.z, face: p.face, hero: true, scale: 1, time,
          stride: state.travel || p.dash > 0,
          angle: p.slash > 0 ? -.9 + (1 - p.slash / .25) * 3.25 : .73,
        });
        ctx.globalAlpha = 1;
        for (const e of state.enemies) {
          if (!e.hp) continue;
          const boss = e.kind === 'boss';
          const tell = e.reload <= e.type.tell;
          fighter({ x: e.x, z: 0, face: e.face, scale: boss ? 1.43 : .96, kind: e.kind, boss, time, flash: e.flash, stride: !tell, tell });
          enemyBar(e);
        }
        for (const shot of state.shots) bolt(shot, time);
        if (p.slash > 0) arc(p);
        effects(state.phase === 'paused' ? 0 : dt);
      }
      grass(time, palette);
      ctx.restore();
    }

    return { render, feed };
  }

  return { create };
})();

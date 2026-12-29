import { COATS, LEVELS, LOCATIONS, SKINS, VIEW, WARDS } from './config.js';

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const background = new Image();
  background.src = './assets/bg.jpg';
  let particles = [], popups = [], shake = 0, age = 0;
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const { width, height } = VIEW;

  function gradient(x, y, x2, y2, stops) {
    const fill = ctx.createLinearGradient(x, y, x2, y2);
    stops.forEach(([offset, color]) => fill.addColorStop(offset, color));
    return fill;
  }

  function box(x, y, w, h, r, color, stroke) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fillStyle = color;
    ctx.fill();
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.stroke();
    }
  }

  function shape(points, color, stroke) {
    ctx.beginPath();
    points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.stroke();
    }
  }

  function ellipse(x, y, rx, ry, color) {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, 2 * Math.PI);
    ctx.fillStyle = color;
    ctx.fill();
  }

  function label(value, x, y, size, color = '#ecf8f5', weight = 700, align = 'center') {
    ctx.fillStyle = color;
    ctx.font = `${weight} ${size}px system-ui, sans-serif`;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.fillText(value, x, y);
  }

  function cross(x, y, size, color) {
    box(x - size / 2, y - size / 6, size, size / 3, 1, color);
    box(x - size / 6, y - size / 2, size / 3, size, 1, color);
  }

  function icon(index, x, y, color) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    if (index === 0) cross(x, y, 12, color);
    if (index === 1) {
      ctx.beginPath();
      ctx.moveTo(x - 6, y - 2);
      ctx.bezierCurveTo(x - 7, y - 9, x - 2, y - 7, x, y - 5);
      ctx.bezierCurveTo(x + 8, y - 11, x + 8, y - 3, x + 5, y + 3);
      ctx.bezierCurveTo(x + 2, y + 11, x + 2, y + 1, x, y + 1);
      ctx.bezierCurveTo(x - 2, y + 1, x - 3, y + 11, x - 6, y - 2);
      ctx.stroke();
    }
    if (index === 2) {
      ctx.beginPath();
      ctx.moveTo(x - 7, y);
      ctx.quadraticCurveTo(x, y - 10, x + 7, y);
      ctx.quadraticCurveTo(x, y + 10, x - 7, y);
      ctx.stroke();
      ellipse(x, y, 2.6, 2.6, color);
    }
    if (index === 3) {
      ctx.beginPath();
      ctx.moveTo(x - 8, y);
      ctx.lineTo(x - 4, y);
      ctx.lineTo(x - 1, y - 5);
      ctx.lineTo(x + 2, y + 5);
      ctx.lineTo(x + 5, y);
      ctx.lineTo(x + 8, y);
      ctx.stroke();
    }
    ctx.restore();
  }

  function plant(x, y, color) {
    ellipse(x, y + 2, 10, 4, '#162e3f66');
    box(x - 6, y - 9, 12, 12, 3, gradient(x - 6, y, x + 6, y, [[0, '#dfc7bc'], [1, '#90758e']]));
    ellipse(x, y - 9, 6, 2.2, '#57485c');
    ctx.save();
    ctx.translate(x, y - 12);
    for (let i = 0; i < 5; i++) {
      ctx.save();
      ctx.rotate((i - 2) * 0.47);
      ellipse(0, -7 - i % 2 * 4, 3.2, 8, i % 2 ? color : '#2f927a');
      ctx.restore();
    }
    ctx.restore();
  }

  function person(x, y, id, doctor = false, movement = 0) {
    const skin = SKINS[Math.abs(id) % SKINS.length];
    const coat = doctor ? '#f2fbff' : COATS[Math.abs(id) % COATS.length];
    const bob = Math.sin(age * 4 + id * 1.7) * movement;
    ellipse(x, y + 1, 10, 3.8, '#10203366');
    ctx.save();
    ctx.translate(x, y + bob);
    box(-7, -7, 5, 8, 2, '#22324e');
    box(2, -7, 5, 8, 2, '#22324e');
    box(-10, -23, 20, 17, 7, gradient(-10, -20, 10, -9, [[0, coat], [1, doctor ? '#9ac9db' : '#607299']]));
    ellipse(0, -29, 9, 9.5, skin);
    ellipse(-7.7, -28, 2, 3, skin);
    ellipse(7.7, -28, 2, 3, skin);
    const hair = ['#493040', '#432d2c', '#593446', '#262b44'][Math.abs(id) % 4];
    ellipse(-1, -35, 8.6, 4.5, hair);
    ellipse(-7, -32, 2.5, 4, hair);
    if (id % 3 === 0) ellipse(3, -38, 4.4, 3, hair);
    ellipse(-3, -28, 1, 1.3, '#24293a');
    ellipse(3, -28, 1, 1.3, '#24293a');
    ellipse(0, -24, 1.6, 0.75, '#80475a');
    if (doctor) {
      shape([[-4, -21], [4, -21], [0, -14]], '#328c92');
      cross(5, -14, 5, '#39988c');
    } else if (id % 3 === 1) {
      box(-8, -30, 7, 4, 2, '#374461');
      box(1, -30, 7, 4, 2, '#374461');
      box(-2, -29, 4, 1, 0, '#374461');
    } else {
      ellipse(-5, -26, 1.6, 0.7, '#e9868d');
      ellipse(5, -26, 1.6, 0.7, '#e9868d');
    }
    ctx.restore();
  }

  function bed(x, y, ward, patient) {
    ellipse(x, y + 7, 21, 8, '#23435558');
    shape([[x - 22, y - 3], [x + 2, y - 14], [x + 24, y - 2], [x + 24, y + 4],
      [x, y + 16], [x - 22, y + 4]], '#4c778c');
    shape([[x - 22, y - 5], [x + 2, y - 16], [x + 24, y - 4], [x, y + 8]], '#e2f2f6');
    shape([[x - 9, y - 2], [x + 7, y - 9], [x + 24, y - 1], [x, y + 10]], ward.bright);
    shape([[x - 19, y - 6], [x - 9, y - 11], [x, y - 6], [x - 10, y - 1]], '#fff9f0');
    if (patient) {
      const skin = SKINS[patient.id % SKINS.length];
      ellipse(x - 9, y - 7, 5, 4, skin);
      ellipse(x - 12, y - 8, 3, 3.6, '#493040');
      box(x - 12, y + 13, 26, 4, 2, '#132841');
      box(x - 12, y + 13, Math.min(1, patient.progress) * 26, 4, 2, ward.light);
    }
  }

  function equipment(index, x, y, ward) {
    ellipse(x, y + 12, 16, 5, '#253c5550');
    box(x - 11, y - 1, 22, 13, 3, '#567e8d');
    box(x - 13, y - 12, 26, 15, 4, '#e9f8ff');
    box(x - 10, y - 10, 20, 10, 2, '#243b55');
    ctx.save();
    ctx.translate(x, y - 5);
    ctx.scale(0.62, 0.62);
    icon(index, 0, 0, ward.light);
    ctx.restore();
    box(x - 8, y + 6, 10, 2, 1, ward.light);
  }

  function roomArt(index, room, selected, demo, level) {
    const { x, y } = LOCATIONS[index], ward = WARDS[index];
    const open = demo || !!room.beds;
    const color = open ? ward : { light: '#92a9bf', bright: '#7e97ac', mid: '#415876', dark: '#303f61' };
    const available = index < level.wards;
    ctx.save();
    ctx.translate(x, y);
    ellipse(0, 35, 87, 35, '#050d226d');
    shape([[-85, 1], [0, 46], [85, 1], [85, 11], [0, 57], [-85, 11]], '#293953');
    shape([[0, 46], [85, 1], [85, 11], [0, 57]], color.dark);
    shape([[-85, 1], [0, -46], [85, 1], [0, 46]],
      gradient(0, -45, 0, 47, [[0, color.mid], [0.56, open ? '#d5edef' : '#5d7290'], [1, open ? '#9fbfcf' : '#455e7e']]),
      selected ? '#a4ffdb' : '#8ab4d770');
    for (let row = 0; row < 5; row++) {
      for (let col = 0; col < 5; col++) {
        if ((row + col) % 2) continue;
        const px = (col - row) * 17, py = -46 + (col + row) * 9.2;
        shape([[px, py], [px + 17, py + 9.2], [px, py + 18.4], [px - 17, py + 9.2]], '#ecffee23');
      }
    }
    shape([[-85, 1], [0, -46], [0, -79], [-85, -32]],
      gradient(-80, -50, 0, -35, [[0, color.mid], [1, color.dark]]));
    shape([[0, -79], [85, -32], [85, 1], [0, -46]],
      gradient(0, -68, 85, 0, [[0, color.mid], [1, color.dark]]));
    shape([[-85, -32], [0, -79], [85, -32], [79, -30], [0, -74], [-79, -30]], color.light);
    shape([[-85, -7], [0, -54], [85, -7], [85, 1], [0, -46], [-85, 1]], '#21355232');
    shape([[-73, -31], [-31, -54], [-31, -36], [-73, -13]], '#263f64', color.bright);
    shape([[-69, -30], [-35, -49], [-35, -38], [-69, -19]], open ? '#91d5e4' : '#637f9b');
    shape([[-65, -26], [-47, -36], [-53, -28], [-67, -20]], '#e3ffff72');
    shape([[14, -64], [44, -47], [44, -29], [14, -46]], color.dark, color.bright);
    cross(28, -47, 10, color.light);
    if (open) {
      plant(-65, 6, color.bright);
      equipment(index, 58, -2, ward);
      const beds = demo ? (index === 0 ? 2 : 1) : room.beds;
      for (let slot = 0; slot < beds; slot++) {
        bed(-23 + slot * 23, 7 + (slot % 2) * 15, ward,
          demo && slot === 0 ? { id: index, progress: 0.42 + Math.sin(age * 1.5 + index) * 0.24 } : room.treating[slot]);
      }
      for (let slot = 0; slot < (demo ? 1 : room.staff); slot++) {
        person(4 + slot * 20, -4 - slot % 2 * 12, index + slot + 4, true, reduceMotion.matches ? 0 : 1.5);
      }
      if (demo && index % 2 === 0) person(-48, 15, index + 6, false, reduceMotion.matches ? 0 : 1.3);
    } else {
      box(-20, -23, 40, 35, 10, '#21344bdd', color.bright);
      if (available) cross(0, -5, 15, color.light);
      else {
        ctx.strokeStyle = color.light;
        ctx.beginPath();
        ctx.arc(0, -6, 4, Math.PI, 0);
        ctx.stroke();
        box(-6, -6, 12, 10, 2, color.light);
      }
    }
    // The front-mounted enamel placard stays readable on every floor color.
    const plateColor = selected ? '#1e534f' : '#172b46';
    box(-64, 45, 128, 29, 9, '#060e247a');
    box(-64, 42, 128, 28, 9, gradient(0, 42, 0, 70, [[0, plateColor], [1, '#14243b']]),
      selected ? color.light : '#657e9894');
    icon(index, -48, 56, color.light);
    label(ward.name, -36, 56, 13, '#eff7ff', 750, 'left');
    if (open && !demo && room.fees) {
      const lift = reduceMotion.matches ? 0 : Math.sin(age * 5 + index) * 2;
      box(21, 37 + lift, 47, 26, 9, '#243041a0');
      box(21, 35 + lift, 47, 25, 9, gradient(0, 35, 0, 63, [[0, '#fff1ae'], [1, '#ffc46b']]));
      label(`$${room.fees}`, 44.5, 47 + lift, 12, '#493128', 850);
    } else if (!open && available) {
      label(`$${ward.cost}`, 45, 56, 10, color.light);
    }
    ctx.restore();
  }

  function lobby(game) {
    const queue = game.queue;
    const y = 502;
    box(24, y, 342, 67, 17, gradient(0, y, 0, y + 67, [[0, '#233950'], [1, '#12233b']]), '#5777908c');
    box(35, y + 10, 99, 46, 10, '#0f2038', '#324d65');
    label('WAITING ROOM', 46, y + 22, 8.5, '#b6cedf', 800, 'left');
    label(queue.length ? `${queue.length} waiting` : 'All clear', 46, y + 40, 13, '#f3f8fb', 760, 'left');
    for (let slot = 0; slot < 5; slot++) {
      const x = 154 + slot * 42, patient = queue[slot];
      box(x - 16, y + 13, 32, 40, 9, '#57789038');
      if (!patient) {
        box(x - 10, y + 32, 20, 8, 3, '#6b8ba25a');
        continue;
      }
      const patience = (patient.deadline - game.time) / (patient.deadline - patient.start);
      const color = patience < 0.32 ? '#ff9d94' : WARDS[patient.index].bright;
      person(x, y + 47, patient.id, false, reduceMotion.matches ? 0 : 1.4);
      box(x - 12, y + 53, 24, 3, 1.5, '#142235');
      box(x - 12, y + 53, 24 * Math.max(0, Math.min(1, patience)), 3, 1.5, color);
    }
  }

  function receive(event) {
    if (event.type === 'start') {
      particles = [];
      popups = [];
      shake = 0;
      return;
    }
    const { x, y } = LOCATIONS[event.index] || { x: 195, y: 330 };
    const ward = WARDS[event.index] || WARDS[0];
    const feedback = {
      cure: ['Cured!', ward.light],
      collect: [`+$${event.payout}${event.combo > 1 ? `  ×${event.combo}` : ''}`, '#ffe6a2'],
      build: ['Ward open', ward.light],
      upgrade: ['+1 bed', ward.light],
      hire: [`${event.doctor} hired`, ward.light],
      short: [`Need $${event.amount} more`, '#ffd2bb'],
      miss: ['Walkout', '#ffaaaa'],
      victory: ['Shift cleared', '#ffe6a2']
    }[event.type];
    if (!feedback) return;
    if (popups.length >= 10) popups.shift();
    popups.push({ text: feedback[0], color: feedback[1], x, y: y - 32, age: 0 });
    if (reduceMotion.matches || event.type === 'short') return;
    const count = event.type === 'victory' ? 55 : event.type === 'collect' ? 18 : 11;
    if (event.type === 'build' || event.type === 'collect' || event.type === 'victory') shake = 0.18;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2, speed = 22 + Math.random() * 78;
      particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 34,
        life: 0.38 + Math.random() * 0.43, size: 2 + Math.random() * 3,
        color: i % 3 ? feedback[1] : '#fff8df' });
    }
    if (particles.length > 160) particles.splice(0, particles.length - 160);
  }

  function draw(game, dt) {
    age += dt;
    shake = Math.max(0, shake - dt);
    ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
    ctx.fillStyle = gradient(0, 0, 0, height, [[0, '#223b61'], [0.5, '#102842'], [1, '#101a31']]);
    ctx.fillRect(0, 0, width, height);
    if (background.complete && background.naturalWidth) {
      const scale = Math.max(canvas.width / background.naturalWidth, canvas.height / background.naturalHeight);
      const w = background.naturalWidth * scale * width / canvas.width;
      const h = background.naturalHeight * scale * height / canvas.height;
      ctx.drawImage(background, (width - w) * 0.5, (height - h) * 0.5, w, h);
    }
    ctx.fillStyle = gradient(0, 0, 0, height, [[0, '#101e376a'], [0.48, '#172d458b'], [1, '#0a192ded']]);
    ctx.fillRect(0, 0, width, height);
    const halo = ctx.createRadialGradient(195, 304, 20, 195, 304, 235);
    halo.addColorStop(0, '#6da4ad52');
    halo.addColorStop(1, '#6da4ad00');
    ctx.fillStyle = halo;
    ctx.fillRect(0, 95, width, 450);

    ctx.save();
    if (shake) ctx.translate(Math.sin(age * 101) * shake * 12, Math.cos(age * 77) * shake * 8);
    const demo = game.phase === 'title';
    const level = LEVELS[game.level];
    game.rooms.forEach((room, index) => roomArt(index, room, game.selected === index, demo, level));
    if (!demo) lobby(game);
    particles = particles.filter(particle => {
      particle.life -= dt;
      if (particle.life <= 0) return false;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += dt * 150;
      ctx.globalAlpha = Math.min(1, particle.life * 3);
      box(particle.x, particle.y, particle.size, particle.size, 1, particle.color);
      return true;
    });
    popups = popups.filter(popup => {
      popup.age += dt;
      if (popup.age >= 1.2) return false;
      const y = popup.y - (reduceMotion.matches ? 0 : popup.age * 23);
      ctx.globalAlpha = Math.min(1, (1.2 - popup.age) * 3);
      const w = 24 + popup.text.length * 6.8;
      box(popup.x - w / 2, y - 10, w, 24, 8, '#101e36ee', popup.color);
      label(popup.text, popup.x, y + 2, 12, popup.color, 800);
      return true;
    });
    ctx.globalAlpha = 1;
    ctx.restore();
  }

  function resize() {
    const bounds = canvas.getBoundingClientRect();
    const ratio = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(bounds.width * ratio));
    canvas.height = Math.max(1, Math.round(bounds.height * ratio));
  }

  function hit(clientX, clientY) {
    const bounds = canvas.getBoundingClientRect();
    const x = (clientX - bounds.left) * width / bounds.width;
    const y = (clientY - bounds.top) * height / bounds.height;
    return LOCATIONS.findIndex(room => Math.abs(x - room.x) < 88 && y >= room.y - 75 && y <= room.y + 72);
  }

  return { draw, resize, hit, receive };
}

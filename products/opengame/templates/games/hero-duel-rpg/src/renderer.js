import { CHAMPION, RULES, SKILLS, STAGES } from './config.js';

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const backdrop = new Image();
  backdrop.src = './assets/bg.jpg';
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const sparks = [];
  const bursts = [];
  const labels = [];
  const motes = Array.from({ length: 36 }, (_, i) => ({
    x: ((i * 97 + 41) % 257) / 257,
    y: ((i * 53 + 13) % 199) / 199,
    size: 0.7 + (i % 5) * 0.3,
  }));
  let width = 0, height = 0, ratio = 0, time = 0, shake = 0, recoil = 0, rush = 0, ward = 0;
  let rivalRush = 0, heroRecoil = 0;
  let floor = 0, scale = 1, heroX = 0, rivalX = 0;

  function gradient(x1, y1, x2, y2, stops) {
    const fill = ctx.createLinearGradient(x1, y1, x2, y2);
    for (const [position, color] of stops) fill.addColorStop(position, color);
    return fill;
  }

  function path(points, fill, stroke, weight = 1) {
    ctx.beginPath();
    points.forEach(([x, y], i) => i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y));
    ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = weight; ctx.stroke(); }
  }

  function oval(x, y, rx, ry, fill, stroke) {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1; ctx.stroke(); }
  }

  function scene(tint, title) {
    ctx.fillStyle = gradient(0, 0, width, height, [[0, '#101520'], [0.55, '#16413e'], [1, '#10121c']]);
    ctx.fillRect(0, 0, width, height);
    if (backdrop.naturalWidth) {
      const sceneHeight = height * (title ? 0.86 : 0.80);
      const zoom = Math.max(width / backdrop.naturalWidth, sceneHeight / backdrop.naturalHeight);
      const w = backdrop.naturalWidth * zoom, h = backdrop.naturalHeight * zoom;
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, width, sceneHeight);
      ctx.clip();
      ctx.drawImage(backdrop, (width - w) * 0.60, (sceneHeight - h) / 2, w, h);
      ctx.restore();
      ctx.fillStyle = gradient(0, sceneHeight - height * 0.13, 0, sceneHeight, [[0, '#101a2700'], [1, '#0c141e']]);
      ctx.fillRect(0, sceneHeight - height * 0.13, width, height * 0.13);
    }

    ctx.fillStyle = gradient(0, 0, 0, height, [[0, '#090f16eb'], [0.32, title ? '#0b182596' : '#0b18255c'], [0.61, '#101a2730'], [0.86, '#090e17e6'], [1, '#090e17']]);
    ctx.fillRect(0, 0, width, height);
    const aura = ctx.createRadialGradient(width / 2, floor - 48 * scale, 8, width / 2, floor - 48 * scale, width * 0.68);
    aura.addColorStop(0, tint + '46');
    aura.addColorStop(1, tint + '00');
    ctx.fillStyle = aura;
    ctx.fillRect(0, 0, width, height);

    ctx.save();
    ctx.translate(width / 2, floor + 5 * scale);
    const ring = width * 0.43;
    oval(0, 0, ring, 37 * scale, '#0a15276e', '#efcc8b82');
    oval(0, 0, ring - 8, 32 * scale, null, '#f0d39457');
    oval(0, 0, ring * 0.72, 22 * scale, null, '#efcc8b52');
    for (let i = 0; i < 32; i++) {
      const a = i * Math.PI / 16;
      const x = Math.cos(a), y = Math.sin(a);
      path([[x * ring, y * 37 * scale], [x * (ring - (i % 4 ? 6 : 12)), y * 31 * scale]], null, '#f4d5a08d');
    }
    path([[0, -20 * scale], [ring * 0.50, 0], [0, 20 * scale], [-ring * 0.50, 0]], '#ead39213', '#ead39250');
    ctx.restore();

    for (const mote of motes) {
      const x = (mote.x * width + Math.sin(time * 0.44 + mote.y * 9) * 17 + width) % width;
      const y = ((mote.y - time * 0.021) % 1 + 1) % 1 * height;
      ctx.globalAlpha = 0.14 + 0.45 * (0.5 + Math.sin(time * 1.6 + mote.x * 25) / 2);
      oval(x, y, mote.size * 4, mote.size * 4, tint + '28');
      oval(x, y, mote.size, mote.size, '#fff1c0');
    }
    ctx.globalAlpha = 1;
  }

  function fighter(x, facing, armor, motion, defeated) {
    const y = floor;
    oval(x, y + 3 * scale, 43 * scale, 10 * scale, '#050816ad');
    const idle = Math.sin(time * 3 + (facing < 0 ? 1.3 : 0)) * (reduceMotion.matches ? 0 : 2.6);
    ctx.save();
    ctx.translate(x, y + idle);
    ctx.scale(scale * facing, scale);
    if (defeated) { ctx.rotate(-0.84); ctx.globalAlpha = 0.72; }
    else ctx.rotate(motion * 0.10);

    const metal = gradient(-28, -104, 27, -48, [[0, armor.light], [0.3, armor.metal], [0.5, '#182136'], [0.67, armor.metal], [1, '#101522']]);
    const cloth = gradient(-49, -70, 16, -8, [[0, armor.edge], [0.28, armor.cloth], [0.62, '#16172a'], [1, armor.cloth]]);
    const behind = -49 - Math.sin(time * 3.3) * 4;
    ctx.beginPath();
    ctx.moveTo(-13, -101);
    ctx.bezierCurveTo(-34, -100, -23, -39, behind, -9);
    ctx.quadraticCurveTo(-25, -13, -11, -22);
    ctx.lineTo(13, -8);
    ctx.quadraticCurveTo(1, -45, 11, -90);
    ctx.closePath();
    ctx.fillStyle = cloth;
    ctx.fill();
    ctx.strokeStyle = armor.edge + 'a0';
    ctx.stroke();
    path([[-17, -92], [-27, -40], [behind + 7, -16], [-27, -29], [-13, -79]], armor.edge + '40');

    path([[-9, -50], [6, -44], [-2, -21], [-14, -11], [-18, 0], [-41, 0], [-36, -7], [-27, -10], [-21, -34]], '#1c2536', armor.metal);
    path([[-19, -35], [-8, -32], [-13, -20], [-25, -12], [-29, -20]], metal, '#cbb385ab');
    path([[4, -52], [17, -55], [27, -30], [21, -12], [28, -7], [30, 0], [8, 0], [8, -14], [11, -27], [1, -37]], metal, '#b59c74ad');
    path([[11, -28], [24, -31], [22, -23], [15, -17], [11, -19]], armor.metal, armor.edge + 'bb');
    path([[11, -12], [20, -14], [25, -8], [27, -4], [11, -5]], '#283245', armor.light + '70');

    path([[-21, -93], [-1, -101], [17, -92], [21, -75], [9, -54], [-12, -52], [-18, -65]], metal, '#d7bd90cc', 1.4);
    path([[-15, -80], [0, -74], [18, -85], [14, -71], [1, -62], [-12, -65]], armor.cloth, armor.edge);
    path([[0, -84], [6, -78], [0, -70], [-6, -77]], armor.edge, armor.light, 0.8);
    path([[-15, -55], [12, -57], [15, -50], [-12, -46]], '#3d2f31', '#d7b67f');
    path([[-1, -55], [7, -56], [7, -49], [0, -48]], '#d7ac6b', '#fde2a1');

    path([[-12, -100], [-17, -112], [-13, -125], [0, -131], [15, -122], [19, -111], [14, -105], [11, -96], [1, -93]], metal, armor.light, 1.1);
    path([[-16, -114], [-5, -119], [15, -117], [22, -114], [15, -110], [3, -110], [-9, -107]], '#0b1325', armor.edge);
    path([[5, -115], [16, -115], [13, -113], [4, -113]], '#fff4ca');
    path([[-10, -107], [1, -106], [13, -109], [10, -100], [1, -96]], armor.metal, armor.light + '90');
    if (armor.crest === 'sun') {
      path([[-12, -123], [-29, -133], [-35, -147], [-23, -142], [-12, -146], [1, -131]], cloth, armor.edge);
      path([[-29, -138], [-18, -135], [-9, -130]], null, armor.light);
    } else {
      path([[-13, -120], [-23, -128], [-28, -143], [-18, -136], [-9, -133], [-3, -124]], metal, armor.edge);
      path([[4, -128], [11, -144], [13, -134], [20, -143], [20, -128], [15, -119]], armor.cloth, armor.edge);
    }

    ctx.save();
    ctx.translate(13, -87);
    ctx.rotate(-0.15 + motion * 0.77);
    path([[-9, -3], [7, -9], [20, -3], [23, 7], [12, 14], [-6, 9]], metal, armor.light, 1.4);
    path([[-5, 0], [7, -6], [18, -1], [20, 4], [9, 1]], armor.edge + '8f');
    path([[13, 10], [21, 6], [33, 21], [43, 19], [49, 27], [40, 32], [25, 31], [13, 22]], metal, armor.edge);
    ctx.translate(44, 24);
    ctx.rotate(-0.74);
    const blade = gradient(-5, 0, 6, 0, [[0, armor.edge], [0.42, '#efffff'], [0.52, '#f9ffff'], [1, armor.blade]]);
    ctx.shadowColor = armor.edge;
    ctx.shadowBlur = 11;
    path([[-5, -6], [-5, -53], [0, -67], [6, -53], [4, -6]], blade, '#e4ffff');
    ctx.shadowBlur = 0;
    path([[-12, -8], [-4, -11], [5, -10], [13, -7], [11, -3], [-11, -3]], '#dcb479', '#ffe4a1');
    path([[-2, -4], [3, -4], [3, 10], [-3, 10]], '#614737', '#b98e62');
    ctx.restore();
    ctx.restore();
  }

  function impact(x, y, color, type) {
    bursts.push({ x, y, color, type, life: 0.45 });
    const count = reduceMotion.matches ? 6 : 22;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * 2 * Math.PI;
      const speed = 38 + Math.random() * 185;
      sparks.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 28,
        size: 1 + Math.random() * 3, color, life: 0.22 + Math.random() * 0.43 });
    }
  }

  function events(items) {
    for (const event of items) {
      if (event.type === 'round') {
        sparks.length = bursts.length = labels.length = 0;
        recoil = rush = ward = shake = rivalRush = heroRecoil = 0;
      }
      if (event.type === 'hit') {
        const color = SKILLS[event.skill].color;
        if (event.skill === 'strike') rush = 0.38;
        recoil = 0.32;
        shake = event.skill === 'strike' ? 4 : 7;
        impact(rivalX, floor - 77 * scale, color, event.skill);
        labels.push({ x: rivalX, y: floor - 114 * scale, color, text: '−' + event.damage, life: 0.74 });
        if (event.combo > 1) labels.push({ x: width / 2, y: floor - 171 * scale, color: '#ffdd8d', text: event.combo + '× CHAIN', life: 0.85, small: true });
      }
      if (event.type === 'guard') ward = RULES.guardWindow;
      if (event.type === 'enemyHit') {
        rivalRush = 0.38;
        if (!event.guarded) heroRecoil = 0.28;
        shake = event.guarded ? 3 : 8;
        impact(heroX, floor - 76 * scale, event.guarded ? SKILLS.guard.color : '#ff896c', 'strike');
        labels.push({ x: heroX, y: floor - 114 * scale, color: '#ffd8be', text: '−' + event.damage, life: 0.74 });
        if (event.guarded) labels.push({ x: width / 2, y: floor - 151 * scale, color: '#c6baff', text: 'PARRY  +2 MANA', life: 0.85, small: true });
      }
      if (event.type === 'victory') impact(rivalX, floor - 65 * scale, '#ffdc90', 'victory');
    }
  }

  function render(state, dt) {
    const rect = canvas.getBoundingClientRect();
    const density = Math.min(window.devicePixelRatio || 1, 2);
    if (width !== rect.width || height !== rect.height || ratio !== density) {
      width = rect.width;
      height = rect.height;
      ratio = density;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }
    const title = state.phase === 'title';
    const stage = STAGES[state.level];
    const delta = state.phase === 'paused' ? 0 : dt;
    if (!reduceMotion.matches) time += delta;
    scale = Math.min(width / 386, height / 690);
    floor = height * (title ? 0.643 : 0.60);
    heroX = width * 0.26;
    rivalX = width * 0.75;

    rush = Math.max(0, rush - delta);
    recoil = Math.max(0, recoil - delta);
    rivalRush = Math.max(0, rivalRush - delta);
    heroRecoil = Math.max(0, heroRecoil - delta);
    ward = Math.max(0, ward - delta);
    shake = Math.max(0, shake - delta * 34);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    scene(stage.tint, title);
    ctx.save();
    if (shake && !reduceMotion.matches) ctx.translate(Math.sin(time * 112) * shake, Math.cos(time * 94) * shake * 0.7);
    if (state.windup && !title && state.phase !== 'victory' && state.phase !== 'gameover') {
      const size = 25 + Math.sin(time * 9) * 4;
      oval(rivalX, floor + 3, size * scale, 9 * scale, '#ff745235', '#ffad75');
    }
    if (ward && !title) {
      ctx.globalAlpha = Math.min(0.76, ward * 2);
      oval(heroX, floor - 61 * scale, 43 * scale, 65 * scale, '#a591f139', '#c8b8ff');
      oval(heroX, floor - 61 * scale, 48 * scale, 69 * scale, null, '#bca5f483');
      ctx.globalAlpha = 1;
    }
    const forward = Math.sin(rush / 0.38 * Math.PI);
    const approach = Math.sin(rivalRush / 0.38 * Math.PI);
    fighter(heroX + (forward * 38 - heroRecoil * 37) * scale, 1, CHAMPION, forward, state.phase === 'gameover');
    fighter(rivalX + (recoil * 28 - approach * 44) * scale, -1, stage.armor,
      !title && state.windup ? -0.58 : approach, state.phase === 'victory');

    for (const burst of bursts) {
      ctx.save();
      const advance = 1 - burst.life / 0.45;
      const radius = (14 + advance * 64) * scale;
      ctx.translate(burst.x, burst.y);
      ctx.globalAlpha = Math.max(0, 1 - advance);
      const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, radius);
      glow.addColorStop(0, '#fff8dd');
      glow.addColorStop(0.35, burst.color + '9f');
      glow.addColorStop(1, burst.color + '00');
      oval(0, 0, radius, radius, glow);
      ctx.rotate(-0.64);
      if (burst.type === 'strike') {
        ctx.beginPath();
        ctx.ellipse(0, 0, radius, radius * 0.36, 0, 0.18, Math.PI * 1.35);
        ctx.strokeStyle = burst.color;
        ctx.lineWidth = 4 * (1 - advance);
        ctx.stroke();
      } else if (burst.type === 'frost') {
        for (let i = 0; i < 6; i++) {
          ctx.rotate(Math.PI / 3);
          path([[3, 0], [radius * 0.49, -5], [radius, 0], [radius * 0.43, 7]], burst.color + '77', burst.color);
        }
      } else oval(0, 0, radius * 0.83, radius * 0.64, null, burst.color);
      ctx.restore();
    }
    for (const spark of sparks) {
      ctx.globalAlpha = Math.min(1, spark.life * 3);
      path([[spark.x - spark.size, spark.y], [spark.x, spark.y - spark.size * 2],
        [spark.x + spark.size, spark.y], [spark.x, spark.y + spark.size * 2]], spark.color);
      spark.x += spark.vx * delta;
      spark.y += spark.vy * delta;
      spark.vy += delta * 220;
    }
    for (const label of labels) {
      ctx.globalAlpha = Math.min(1, label.life * 4);
      ctx.font = label.small ? '800 12px system-ui' : '850 27px system-ui';
      ctx.textAlign = 'center';
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#111221';
      ctx.strokeText(label.text, label.x, label.y);
      ctx.fillStyle = label.color;
      ctx.fillText(label.text, label.x, label.y);
      label.y -= delta * 51;
    }
    ctx.restore();
    for (const list of [sparks, bursts, labels]) {
      for (let i = list.length - 1; i >= 0; i--) {
        list[i].life -= delta;
        if (list[i].life <= 0) list.splice(i, 1);
      }
    }
  }

  return { render, events };
}

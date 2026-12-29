import { COLORS, RULES, scaleFor, sweeperX } from './config.js';

export function createRenderer(THREE, canvas, world) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setClearColor(0x182943);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x182943);
  scene.fog = new THREE.FogExp2(0x354d71, 0.022);
  new THREE.TextureLoader().load('./assets/bg.jpg', (texture) => {
    texture.colorSpace = THREE.SRGBColorSpace;
    scene.background = texture;
    scene.backgroundIntensity = 0.74;
  });
  const camera = new THREE.PerspectiveCamera(44, 1, 0.1, 140);
  scene.add(new THREE.HemisphereLight(0xe5faff, 0x52739a, 2.05));
  const key = new THREE.DirectionalLight(0xfff1d9, 3.0);
  key.position.set(-6, 10, 7);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0x929dff, 2.65);
  rim.position.set(4, 6, -10);
  scene.add(rim);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.18;

  const box = new THREE.BoxGeometry();
  const ball = new THREE.SphereGeometry(1, 18, 12);
  const liteBall = new THREE.SphereGeometry(1, 10, 7);
  const capsule = new THREE.CapsuleGeometry(1, 1, 5, 12);
  const gem = new THREE.OctahedronGeometry(1);
  const ring = new THREE.TorusGeometry(1, 0.035, 6, 44);
  const shadowMap = document.createElement('canvas');
  shadowMap.width = shadowMap.height = 64;
  const pen = shadowMap.getContext('2d');
  const fade = pen.createRadialGradient(32, 32, 3, 32, 32, 31);
  fade.addColorStop(0, 'rgba(4,12,32,.60)');
  fade.addColorStop(0.46, 'rgba(4,12,32,.37)');
  fade.addColorStop(1, 'rgba(4,12,32,0)');
  pen.fillStyle = fade;
  pen.fillRect(0, 0, 64, 64);
  const shadowMaterial = new THREE.MeshBasicMaterial({
    map: new THREE.CanvasTexture(shadowMap), transparent: true, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2,
  });
  const plane = new THREE.PlaneGeometry();
  const satin = (color, roughness = 0.36, metalness = 0.12) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
  const glow = (color) => new THREE.MeshBasicMaterial({ color, toneMapped: false });
  const outfits = Object.fromEntries(Object.entries(COLORS).map(([id, value]) => [id, {
    suit: satin(value.hex, 0.23, 0.16),
    dark: satin(new THREE.Color(value.hex).multiplyScalar(0.47), 0.34),
    light: glow(new THREE.Color(value.hex).lerp(new THREE.Color(0xffffff), 0.44)),
    bright: glow(value.hex),
  }]));
  const road = satin(0x253766, 0.46);
  const roadAlt = satin(0x2d4276, 0.48);
  const support = satin(0x17264f);
  const rails = satin(0x5679a9, 0.27, 0.34);
  const paint = satin(0x8c9bc2);
  const lime = glow(0x91ffe7);
  const amber = glow(0xffb958);
  const signal = glow(0xff587c);
  const snow = satin(0xe5fbff);
  const visor = satin(0x101b36, 0.17, 0.35);
  const bricks = [satin(0xba4167), satin(0xe55d77), satin(0xaa3456), satin(0xff8c8d)];
  const towers = [satin(0x4d628c), satin(0x43527b), satin(0x607ca0)];
  const course = new THREE.Group();
  scene.add(course);
  const popups = world.querySelector('.popups');
  const stageGroup = new THREE.Group();
  course.add(stageGroup);
  const place = (parent, geometry, material, x, y, z, sx, sy, sz) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.scale.set(sx, sy, sz);
    parent.add(mesh);
    return mesh;
  };
  const block = (parent, material, x, y, z, w, h, d) => place(parent, box, material, x, y, z, w, h, d);
  const shadow = (parent, width, depth, z = 0) => {
    const mesh = place(parent, plane, shadowMaterial, 0, 0.018, z, width, depth, 1);
    mesh.rotation.x = -Math.PI / 2;
    return mesh;
  };

  function actor(full) {
    const root = new THREE.Group();
    const body = new THREE.Group();
    root.add(body);
    const atlas = full ? ball : liteBall;
    const suitParts = [];
    const darkParts = [];
    const lights = [];
    const bodyPart = (target, material, x, y, z, w, h, d, geometry = atlas) =>
      place(target, geometry, material, x, y, z, w, h, d);
    suitParts.push(bodyPart(body, null, 0, 0.99, 0, 0.34, 0.41, 0.24));
    darkParts.push(bodyPart(body, null, 0, 0.72, 0, 0.29, 0.16, 0.22));
    suitParts.push(bodyPart(body, null, 0, 1.63, 0, 0.335, 0.35, 0.30));
    bodyPart(body, visor, 0, 1.64, 0.22, 0.26, 0.14, 0.11);
    if (full) {
      lights.push(bodyPart(body, null, -0.09, 1.652, 0.323, 0.059, 0.017, 0.009));
      lights.push(bodyPart(body, null, 0.09, 1.652, 0.323, 0.059, 0.017, 0.009));
      lights.push(bodyPart(body, null, 0, 1.05, -0.23, 0.105, 0.13, 0.034, gem));
      darkParts.push(bodyPart(body, null, 0, 1.06, -0.21, 0.20, 0.235, 0.07));
    }
    const legs = [];
    const arms = [];
    for (const side of [-1, 1]) {
      const arm = new THREE.Group();
      arm.position.set(side * 0.32, 1.19, 0);
      arm.rotation.z = side * 0.21;
      body.add(arm);
      suitParts.push(bodyPart(arm, null, side * 0.025, -0.22, 0, full ? 0.126 : 0.111, 0.21, 0.12, full ? capsule : atlas));
      if (full) darkParts.push(bodyPart(arm, null, side * 0.031, -0.42, 0.018, 0.135, 0.13, 0.132));
      arms.push(arm);
      const leg = new THREE.Group();
      leg.position.set(side * 0.15, 0.73, 0);
      body.add(leg);
      darkParts.push(bodyPart(leg, null, 0, -0.25, 0, 0.125, 0.21, 0.125, full ? capsule : atlas));
      suitParts.push(bodyPart(leg, null, 0, -0.61, 0.065, 0.135, 0.105, 0.20));
      legs.push(leg);
    }
    shadow(root, 1.85, 1.36);
    return { root, body, arms, legs, suitParts, darkParts, lights, color: null };
  }

  function tint(model, color) {
    if (model.color === color) return;
    const materials = outfits[color];
    model.suitParts.forEach((mesh) => { mesh.material = materials.suit; });
    model.darkParts.forEach((mesh) => { mesh.material = materials.dark; });
    model.lights.forEach((mesh) => { mesh.material = materials.light; });
    model.color = color;
  }

  function pose(model, time, stride = 0, strike = 0) {
    const run = Math.sin(time);
    model.body.position.y = Math.abs(run) * 0.13 * stride;
    model.body.rotation.x = -0.13 * stride + strike * 0.24;
    model.legs[0].rotation.x = run * stride * 0.78;
    model.legs[1].rotation.x = -run * stride * 0.78;
    model.arms[0].rotation.x = -run * stride * 0.66 + strike * 0.59;
    model.arms[1].rotation.x = run * stride * 0.66 - strike * 1.8;
  }

  const player = actor(true);
  const boss = actor(true);
  tint(boss, 'rival');
  course.add(player.root, boss.root);
  const halo = place(player.root, ring, lime, 0, 0.045, 0, 0.72, 0.72, 0.72);
  halo.rotation.x = -Math.PI / 2;

  function gate(parent, color) {
    const material = outfits[color];
    for (const x of [-3.39, 3.39]) {
      block(parent, support, x, 1.6, 0, 0.31, 3.2, 0.43);
      block(parent, material.bright, x, 1.62, 0.235, 0.12, 2.85, 0.022);
    }
    block(parent, material.suit, 0, 3.19, 0, 7.06, 0.31, 0.42);
    block(parent, material.light, 0, 3.19, 0.22, 6.25, 0.055, 0.02);
    parent.userData.gateMaterial = new THREE.MeshBasicMaterial({
      color: COLORS[color].hex, opacity: 0.17, transparent: true, depthWrite: false,
    });
    block(parent, parent.userData.gateMaterial, 0, 1.58, 0, 6.5, 3.05, 0.04);
    block(parent, material.bright, 0, 0.026, 0, 6.7, 0.046, 0.23);
  }

  function prop(item) {
    if (item.kind === 'runner') {
      const model = actor(false);
      tint(model, item.color);
      model.root.scale.setScalar(0.70);
      return { node: model.root, actor: model };
    }
    const node = new THREE.Group();
    let rotor;
    if (item.kind === 'wall') {
      for (let row = 0; row < 4; row++) {
        const count = row % 2 === 0 ? 4 : 5;
        const width = 1.94 / count;
        for (let col = 0; col < count; col++) {
          block(node, bricks[(row * 3 + col) % bricks.length],
            -0.97 + (col + 0.5) * width, 0.19 + row * 0.32, 0, width - 0.045, 0.28, 0.31);
        }
      }
      shadow(node, 2.6, 1.0);
    } else if (item.kind === 'hazard') {
      block(node, support, 0, 0.14, 0, 1.48, 0.28, 0.82);
      block(node, amber, 0, 0.28, 0.30, 1.38, 0.045, 0.10);
      rotor = new THREE.Group();
      rotor.position.y = 0.60;
      node.add(rotor);
      block(rotor, visor, 0, 0, 0, 1.62, 0.19, 0.22);
      for (const side of [-1, 1]) {
        const blade = place(rotor, gem, bricks[3], side * 0.74, 0, 0, 0.29, 0.25, 0.23);
        blade.rotation.z = Math.PI / 4;
        block(rotor, signal, side * 0.52, 0.1, 0, 0.34, 0.022, 0.18);
      }
      place(node, ball, amber, 0, 0.63, 0, 0.16, 0.16, 0.16);
      shadow(node, 2.1, 1.5);
    } else if (item.kind === 'prism') {
      rotor = place(node, gem, outfits[item.color].suit, 0, 0.88, 0, 0.30, 0.51, 0.30);
      const base = place(node, ring, outfits[item.color].light, 0, 0.04, 0, 0.54, 0.54, 0.54);
      base.rotation.x = -Math.PI / 2;
      shadow(node, 1.5, 1.4);
    } else {
      gate(node, item.color);
    }
    return { node, rotor };
  }

  const courseTiles = [];
  const tileLength = 7;
  const makeTile = (index) => {
    const tile = new THREE.Group();
    const z = -index * tileLength;
    tile.position.z = z;
    block(tile, support, 0, -0.42, 0, 7.5, 0.74, 6.99);
    block(tile, index % 2 === 0 ? road : roadAlt, 0, -0.095, 0, RULES.roadWidth, 0.19, 6.98);
    for (const side of [-1, 1]) {
      const edge = side * 3.5;
      block(tile, rails, edge, 0.10, 0, 0.24, 0.24, 6.99);
      block(tile, lime, edge, 0.223, 0, 0.072, 0.024, 6.82);
      block(tile, paint, side * RULES.lane / 2, 0.008, 0, 0.036, 0.016, 1.7);
      block(tile, paint, side * RULES.lane / 2, 0.008, -2.75, 0.036, 0.016, 0.83);
      if (index % 2 !== 0) continue;
      const height = 4 + ((index * 7 + side * 11 + 40) % 8);
      const x = side * (6.6 + ((index * 3 + 22) % 5));
      const roof = index % 4 === 0 ? -0.7 : -1.65;
      block(tile, towers[Math.abs(index + side) % towers.length], x, roof - height / 2, 0, 2.2, height, 2.8);
      block(tile, rails, x, roof - 0.10, 0, 2.30, 0.23, 2.9);
      block(tile, side === -1 ? amber : lime, x, roof + 0.025, 0, 1.66, 0.053, 0.12);
      block(tile, visor, x, roof - 1.1, 1.415, 1.14, 0.55, 0.046);
      block(tile, side === -1 ? signal : lime, x, roof - 1.1, 1.447, 0.81, 0.087, 0.04);
    }
    stageGroup.add(tile);
    courseTiles.push(tile);
  };

  const arena = new THREE.Group();
  block(arena, support, 0, -0.23, -1.8, 9.5, 0.52, 12.8);
  block(arena, roadAlt, 0, -0.085, -1.8, 9.2, 0.18, 12.7);
  for (const side of [-1, 1]) {
    block(arena, rails, side * 4.52, 0.14, -1.8, 0.21, 0.29, 12.6);
    block(arena, amber, side * 4.52, 0.32, -1.8, 0.072, 0.09, 12.58);
    block(arena, support, side * 4.3, 1.15, -6.6, 0.55, 2.3, 0.55);
    block(arena, amber, side * 4.3, 1.15, -6.30, 0.20, 1.72, 0.06);
  }
  for (let cell = 0; cell < 18; cell++) {
    block(arena, (cell + Math.floor(cell / 9)) % 2 ? snow : visor,
      (cell % 9 - 4) * 0.76, 0.018, 2.80 - Math.floor(cell / 9) * 0.56, 0.76, 0.03, 0.56);
  }
  const courtRing = place(arena, ring, amber, 0, 0.023, -1.95, 2.25, 2.25, 2.25);
  courtRing.rotation.x = -Math.PI / 2;
  course.add(arena);

  const particleCount = 116;
  const debris = new THREE.InstancedMesh(box, satin(0xffffff, 0.38), particleCount);
  debris.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  debris.frustumCulled = false;
  scene.add(debris);
  const particles = Array.from({ length: particleCount }, () => ({ life: 0 }));
  const transform = new THREE.Object3D();
  const color = new THREE.Color();
  let cursor = 0;
  let time = 0;
  let titleTime = 0;
  let track;
  let props = [];
  let renderScale = 1;
  let shake = 0;
  let kick = 0;
  let recoil = 0;
  let knock = 0;
  let cameraX = 0;
  let width = 1;
  let height = 1;
  const target = new THREE.Vector3();
  const screenPoint = new THREE.Vector3();
  const floating = [];

  function resize() {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    if (!width || !height) return;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.65));
    renderer.setSize(width, height, false);
  }

  function rebuild(game) {
    track = game.track;
    stageGroup.clear();
    courseTiles.length = 0;
    for (let index = -2; index < Math.ceil((game.finish + 1) / tileLength); index++) makeTile(index);
    props = track.map((item) => {
      const entry = prop(item);
      entry.node.position.set(item.x, 0, -item.z);
      course.add(entry.node);
      return entry;
    });
    // Gates own a translucent material and are rebuilt with each run.
    arena.position.z = -game.finish - 1.6;
    boss.root.position.set(0, 0, -game.finish - 3.65);
    boss.root.scale.setScalar(1.55 + game.level * 0.068);
    knock = shake = kick = recoil = cameraX = 0;
    renderScale = 1;
    particles.forEach((particle) => { particle.life = 0; });
    for (const entry of floating.splice(0)) entry.node.remove();
  }

  function burst(event, count, tintValue, strength) {
    for (let i = 0; i < count; i++) {
      const particle = particles[cursor++ % particleCount];
      const duration = 0.36 + Math.random() * 0.57;
      Object.assign(particle, {
        life: duration, duration, x: event.x, y: 0.9, z: -event.z,
        vx: (Math.random() - 0.5) * strength,
        vy: 1.1 + Math.random() * strength * 0.62,
        vz: (Math.random() - 0.52) * strength,
        size: (0.05 + Math.random() * 0.14) * (event.type === 'smash' ? 1.7 : 1),
      });
      color.setHex(tintValue).multiplyScalar(0.74 + Math.random() * 0.5);
      debris.setColorAt((cursor - 1) % particleCount, color);
    }
    debris.instanceColor.needsUpdate = true;
  }

  function effect(event) {
    const tintValue = COLORS[event.color].hex;
    if (event.text) {
      const node = document.createElement('span');
      node.className = 'pop ' + (event.type === 'hurt' ? 'pop--hurt' : '');
      node.textContent = event.text;
      popups.append(node);
      floating.push({ node, x: event.x, z: -event.z, y: event.type === 'punch' ? 2.7 : 1.8, life: 0.76 });
    }
    const effects = {
      collect: [9, tintValue, 4], prism: [18, 0xffe28e, 6], gate: [24, tintValue, 8],
      smash: [30, 0xf87986, 8], hurt: [13, 0xff557b, 5], duel: [28, 0xffcb79, 9],
      punch: [event.critical ? 20 : 9, 0xffd694, 6], win: [62, tintValue, 12],
    };
    if (effects[event.type]) burst(event.type === 'punch' ? { ...event, x: 0, z: event.z + 2.45 } : event, ...effects[event.type]);
    if (event.type === 'punch') {
      kick = 1;
      recoil = 1;
      shake = event.critical ? 0.19 : 0.09;
    }
    if (event.type === 'smash' || event.type === 'hurt') shake = 0.23;
    if (event.type === 'win') knock = 0.001;
  }

  function updateEffects(dt) {
    particles.forEach((particle, index) => {
      particle.life -= dt;
      if (particle.life > 0) {
        particle.x += particle.vx * dt;
        particle.y += particle.vy * dt;
        particle.z += particle.vz * dt;
        particle.vy -= 11 * dt;
        transform.position.set(particle.x, particle.y, particle.z);
        transform.scale.setScalar(particle.size * Math.min(1, particle.life * 4));
        transform.rotation.set(index + time * 8, index * 2, time * 10);
      } else {
        transform.scale.setScalar(0);
      }
      transform.updateMatrix();
      debris.setMatrixAt(index, transform.matrix);
    });
    debris.instanceMatrix.needsUpdate = true;
    camera.updateMatrixWorld();
    for (let index = floating.length - 1; index >= 0; index--) {
      const entry = floating[index];
      entry.life -= dt;
      if (entry.life <= 0) {
        entry.node.remove();
        floating.splice(index, 1);
        continue;
      }
      screenPoint.set(entry.x, entry.y + (0.76 - entry.life) * 1.9, entry.z).project(camera);
      entry.node.style.left = (screenPoint.x * 0.5 + 0.5) * width + 'px';
      entry.node.style.top = (-screenPoint.y * 0.5 + 0.5) * height + 'px';
      entry.node.style.opacity = Math.min(1, entry.life * 4);
    }
  }

  function frame(game, dt, events) {
    if (track !== game.track) {
      for (const entry of props) {
        if (entry.node.userData.gateMaterial) entry.node.userData.gateMaterial.dispose();
        course.remove(entry.node);
      }
      rebuild(game);
    }
    events.forEach(effect);
    if (game.phase !== 'paused') time += dt;
    const motion = game.phase === 'paused' ? 0 : dt;
    const isTitle = game.phase === 'ready';
    const duel = game.section === 'boss';
    const leading = game.player.z;
    const position = -leading;
    titleTime = isTitle ? titleTime + motion : 0;
    kick = Math.max(0, kick - motion * 6);
    recoil = Math.max(0, recoil - motion * 5);
    shake = Math.max(0, shake - motion * 1.6);
    if (knock > 0) knock += motion;

    renderScale = THREE.MathUtils.damp(renderScale, isTitle ? 1.32 : scaleFor(game.player.mass), 10, motion);
    player.root.scale.setScalar(renderScale);
    player.root.position.set(game.player.x, 0, position - kick * 0.34);
    player.root.rotation.y = isTitle ? -0.33 + Math.sin(titleTime * 1.3) * 0.14 : Math.PI + (game.player.x - game.player.target) * 0.21;
    pose(player, isTitle ? titleTime * 4 : game.time * 14,
      isTitle ? 0.32 : game.phase === 'playing' && !duel ? 0.96 : 0, kick);
    tint(player, game.player.color);
    halo.material = outfits[game.player.color].light;
    halo.scale.setScalar(0.72 + Math.sin(time * 4) * 0.035);

    arena.visible = game.finish - leading < RULES.renderDistance;
    boss.root.visible = arena.visible;
    boss.root.position.set(knock * 1.15, knock ? Math.max(0, Math.sin(Math.min(1, knock) * Math.PI) * 1.9) : 0,
      -game.finish - 3.65 - recoil * 0.38 - knock * 4.6);
    boss.root.rotation.set(-knock * 3.1, -0.12, knock * 2.4);
    if (knock > 1.5) boss.root.visible = false;
    pose(boss, time * 5, 0.13, duel && game.phase === 'playing'
      ? Math.max(0, 1 - Math.abs(game.nextCounter - game.time) * 5) : 0);
    courseTiles.forEach((tile) => {
      const ahead = -tile.position.z - leading;
      tile.visible = ahead > -17 && ahead < RULES.renderDistance;
    });
    props.forEach((entry, index) => {
      const item = track[index];
      const ahead = item.z - leading;
      entry.node.visible = ahead > -7 && ahead < 45 && (!item.done || item.kind === 'gate');
      if (!entry.node.visible) return;
      if (entry.actor) pose(entry.actor, time * 5 + item.z, 0.20);
      if (item.kind === 'hazard') {
        entry.node.position.x = sweeperX(item, game.time);
        entry.rotor.rotation.y = time * 5.8 + item.z;
      }
      if (item.kind === 'prism') {
        entry.rotor.rotation.y = time * 2.7;
        entry.rotor.position.y = 0.93 + Math.sin(time * 4.1) * 0.16;
      }
    });

    cameraX = THREE.MathUtils.damp(cameraX, game.player.x * 0.38, 8, motion);
    const tremor = Math.sin(time * 86) * shake;
    if (isTitle) {
      camera.position.set(3.35 + Math.sin(titleTime * 0.63) * 0.32, 4.55, 9.35);
      target.set(0.02, 1.55, -3.2);
    } else if (duel) {
      const slide = THREE.MathUtils.smoothstep(game.time - game.bossStart, 0, 0.59);
      camera.position.set(cameraX + tremor + 4.5 * slide, 5.55 + 0.65 * slide, position + 10.1 - slide * 1.1);
      target.set(cameraX - 0.20 * slide, 1.40 + slide * 0.40, position - 2.4);
    } else {
      camera.position.set(cameraX + tremor, 5.55 + (renderScale - 1) * 0.8, position + 10.1 + (renderScale - 1) * 0.95);
      target.set(cameraX * 0.55, 1.40, position - 6.5);
    }
    camera.lookAt(target);
    updateEffects(motion);
    renderer.render(scene, camera);
  }

  return { frame, resize };
}

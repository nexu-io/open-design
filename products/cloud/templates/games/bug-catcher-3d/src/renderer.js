import { BUGS, FIELD, HABITATS } from './config.js';

export function createGarden(THREE, canvas, popupLayer) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-4, 4, 7, -7, 0.1, 70);
  const ray = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const world = new THREE.Group();
  const garden = new THREE.Group();
  const insects = new THREE.Group();
  const sparks = new THREE.Group();
  world.add(garden, insects, sparks);
  scene.add(world);
  scene.add(new THREE.HemisphereLight(0xfff9df, 0x666267, 2.15));
  const sun = new THREE.DirectionalLight(0xffe7ad, 2.35);
  sun.position.set(-4, 9, 5);
  scene.add(sun);
  const rim = new THREE.DirectionalLight(0xd4ffff, 1.15);
  rim.position.set(4, 4, -6);
  scene.add(rim);

  const ball = new THREE.SphereGeometry(1, 16, 12);
  const dome = new THREE.SphereGeometry(1, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2);
  const board = new THREE.CylinderGeometry(1, 0.92, 1, 64, 1, true);
  const disk = new THREE.CircleGeometry(1, 72).rotateX(-Math.PI / 2);
  const rod = new THREE.CylinderGeometry(1, 1, 1, 8);
  const cone = new THREE.ConeGeometry(1, 1, 9);
  const glint = new THREE.OctahedronGeometry(1);
  const ring = new THREE.RingGeometry(0.84, 1, 44);
  const materials = new Map();
  const stageMaterials = [];
  const props = [];
  const pool = new Map(Object.keys(BUGS).map(type => [type, []]));
  const active = new Map();
  const effects = [];
  const point = new THREE.Vector3();
  const from = new THREE.Vector3();
  const to = new THREE.Vector3();
  const vertical = new THREE.Vector3(0, 1, 0);
  let habitat;
  let width = 0;
  let height = 0;
  let shake = 0;
  let backdrop;

  new THREE.TextureLoader().load('./assets/bg.jpg', texture => {
    texture.colorSpace = THREE.SRGBColorSpace;
    backdrop = texture;
    scene.background = texture;
    resizeBackground();
  }, undefined, () => { /* The canvas gradient stays visible when the image is unavailable. */ });

  function resizeBackground() {
    if (!backdrop || !height) return;
    const ratio = (width / height) / (backdrop.image.width / backdrop.image.height);
    backdrop.repeat.set(Math.min(1, ratio), Math.min(1, 1 / ratio));
    backdrop.offset.set((1 - backdrop.repeat.x) / 2, (1 - backdrop.repeat.y) / 2);
    backdrop.updateMatrix();
  }

  function material(color, glossy = false) {
    const key = color + ':' + glossy;
    if (!materials.has(key)) {
      materials.set(key, glossy
        ? new THREE.MeshStandardMaterial({ color, roughness: 0.28, metalness: 0.20 })
        : new THREE.MeshLambertMaterial({ color }));
    }
    return materials.get(key);
  }

  function mesh(parent, geometry, surface, x, y, z, sx, sy, sz) {
    const object = new THREE.Mesh(geometry, surface);
    object.position.set(x, y, z);
    object.scale.set(sx, sy, sz);
    parent.add(object);
    return object;
  }

  function ellipsoid(parent, color, x, y, z, sx, sy, sz, glossy = false) {
    return mesh(parent, ball, material(color, glossy), x, y, z, sx, sy, sz);
  }

  function segment(parent, color, start, end, radius) {
    from.set(...start);
    to.set(...end).sub(from);
    const shaft = mesh(parent, rod, material(color), ...from.addScaledVector(to, 0.5).toArray(),
      radius, to.length(), radius);
    shaft.quaternion.setFromUnitVectors(vertical, to.normalize());
    return shaft;
  }

  function seedRandom(seed) {
    return () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  }

  function paintSurface(key, palette) {
    const tile = document.createElement('canvas');
    tile.width = tile.height = 512;
    const ctx = tile.getContext('2d');
    const random = seedRandom(442);
    ctx.fillStyle = palette.top;
    ctx.fillRect(0, 0, 512, 512);

    if (key === 'stump') {
      for (const [index, radius] of [21, 38, 61, 84, 113, 145, 181, 215, 245].entries()) {
        ctx.beginPath();
        for (let step = 0; step <= 144; step++) {
          const a = step / 144 * Math.PI * 2;
          const r = radius + Math.sin(a * 3 + index * 0.48) * (2 + radius * 0.02) + Math.cos(a * 7) * 2;
          ctx.lineTo(248 + Math.cos(a) * r, 258 + Math.sin(a) * r);
        }
        ctx.closePath();
        ctx.lineWidth = index % 3 === 0 ? 5 : 2.5;
        ctx.strokeStyle = index % 2 ? '#a9572e66' : '#fff0b393';
        ctx.stroke();
      }
      for (let i = 0; i < 16; i++) {
        const a = random() * Math.PI * 2;
        const inner = 168 + random() * 79;
        ctx.beginPath();
        ctx.moveTo(256 + Math.cos(a) * 258, 256 + Math.sin(a) * 258);
        ctx.lineTo(256 + Math.cos(a + 0.03) * inner, 256 + Math.sin(a + 0.03) * inner);
        ctx.strokeStyle = '#9a482d90';
        ctx.lineWidth = 2 + random() * 5;
        ctx.stroke();
      }
    }

    for (let i = 0; i < 2200; i++) {
      const x = random() * 512;
      const y = random() * 512;
      ctx.fillStyle = i % 3 ? '#fffbd01e' : '#325e3725';
      if (key === 'pond') {
        if (i > 140) break;
        ctx.fillRect(x, y, 4 + random() * 25, 1 + random() * 2);
      } else {
        ctx.fillRect(x, y, 1 + random() * 5, 1 + random() * 4);
      }
    }

    const texture = new THREE.CanvasTexture(tile);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
    const surface = new THREE.MeshLambertMaterial({ map: texture });
    stageMaterials.push(surface);
    return surface;
  }

  const shadeTile = document.createElement('canvas');
  shadeTile.width = shadeTile.height = 64;
  const shadeCtx = shadeTile.getContext('2d');
  const shadeGradient = shadeCtx.createRadialGradient(32, 32, 3, 32, 32, 32);
  shadeGradient.addColorStop(0, 'rgba(43,30,24,.58)');
  shadeGradient.addColorStop(0.52, 'rgba(43,30,24,.32)');
  shadeGradient.addColorStop(1, 'rgba(43,30,24,0)');
  shadeCtx.fillStyle = shadeGradient;
  shadeCtx.fillRect(0, 0, 64, 64);
  const shade = new THREE.MeshBasicMaterial({
    map: new THREE.CanvasTexture(shadeTile), transparent: true, depthWrite: false,
  });

  function flower(group, x, z, size, color, tall = false) {
    const y = tall ? size * 1.8 : size * 0.47;
    segment(group, '#42734d', [x, 0.01, z], [x, y, z], size * 0.055);
    for (let i = 0; i < 5; i++) {
      const angle = i * Math.PI * 0.4;
      const petal = ellipsoid(group, color, x + Math.sin(angle) * size * 0.43, y,
        z + Math.cos(angle) * size * 0.43, size * 0.27, size * 0.135, size * 0.45);
      petal.rotation.y = angle;
    }
    ellipsoid(group, '#f8ab2b', x, y + 0.047, z, size * 0.26, size * 0.14, size * 0.26);
    if (tall) {
      const leaf = ellipsoid(group, '#72a643', x + size * 0.23, y * 0.46, z, size * 0.14, size * 0.055, size * 0.33);
      leaf.rotation.set(0, 1, 0.4);
    }
  }

  function mushroom(x, z, size, color) {
    const top = 0.62 * size;
    const fungus = new THREE.Group();
    fungus.position.set(x, 0, z);
    garden.add(fungus);
    ellipsoid(fungus, '#fff0c2', 0, top * 0.5, 0, size * 0.19, top * 0.62, size * 0.18);
    ellipsoid(fungus, '#efc69e', 0, top, 0, size * 0.66, size * 0.11, size * 0.63);
    mesh(fungus, dome, material(color, true), 0, top, 0, size * 0.68, size * 0.52, size * 0.65);
    for (let i = 0; i < 8; i++) {
      const angle = i * 2.4;
      const radius = i ? 0.26 + (i % 3) * 0.13 : 0.08;
      const y = Math.sqrt(1 - (radius / 0.68) ** 2) * 0.52;
      ellipsoid(fungus, '#fff1d5', Math.cos(angle) * radius * size, top + y * size,
        Math.sin(angle) * radius * size, size * 0.073, size * 0.033, size * 0.067);
    }
    props.push(fungus);
  }

  function lily(x, z, size, rotation) {
    const pad = new THREE.Group();
    pad.position.set(x, 0, z);
    pad.rotation.y = rotation;
    garden.add(pad);
    const geometry = new THREE.CircleGeometry(size, 32, 0.22, Math.PI * 1.83).rotateX(-Math.PI / 2);
    stageMaterials.push(geometry);
    mesh(pad, geometry, material('#579e56'), 0, 0.027, 0, 1, 1, 1);
    mesh(pad, geometry, material('#9bca5f'), 0, 0.043, 0, 0.93, 1, 0.93);
    flower(pad, 0, -size * 0.18, size * 0.47, '#ffa3cd');
    props.push(pad);
  }

  function grass(x, z, size, color, angle) {
    const tuft = new THREE.Group();
    tuft.position.set(x, 0, z);
    tuft.rotation.y = angle;
    garden.add(tuft);
    for (let i = -1; i <= 1; i++) {
      const blade = ellipsoid(tuft, color, i * size * 0.15, size * 0.36, 0, size * 0.094,
        size * (i === 0 ? 0.56 : 0.43), size * 0.095);
      blade.rotation.z = i * -0.44;
    }
    props.push(tuft);
  }

  function buildHabitat(key) {
    if (key === habitat) return;
    habitat = key;
    garden.clear();
    props.length = 0;
    for (const item of stageMaterials.splice(0)) {
      item.map?.dispose();
      item.dispose();
    }

    const palette = HABITATS[key];
    const random = seedRandom(518);
    mesh(garden, disk, shade, 0.25, -0.98, 0.26, 4.58, 1, 5.1);
    mesh(garden, board, material(palette.edge), 0, -0.43, 0, 3.36, 0.88, 3.98);
    mesh(garden, board, material(palette.accent), 0, -0.092, 0, 3.4, 0.20, 4.015);
    mesh(garden, disk, paintSurface(key, palette), 0, 0.009, 0, 3.39, 1, 4.01);

    for (let i = 0; i < 36; i++) {
      const a = i * Math.PI / 18 + random() * 0.07;
      const x = Math.cos(a);
      const z = Math.sin(a);
      if (key === 'stump') {
        const sliver = ellipsoid(garden, i % 3 ? '#a36841' : '#6b412d', x * 3.26, -0.46, z * 3.83,
          0.13 + random() * 0.09, 0.26 + random() * 0.14, 0.13);
        sliver.rotation.z = (random() - 0.5) * 0.5;
      } else {
        ellipsoid(garden, i % 3 ? palette.edge : palette.accent, x * 3.23, -0.38, z * 3.84,
          0.23 + random() * 0.22, 0.25, 0.24 + random() * 0.2);
      }
      if (i % 3) continue;
      const size = 0.26 + random() * 0.23;
      if (key !== 'pond') grass(x * 3.15, z * 3.7, size, palette.leaf, a);
      if (i % 2 === 0 && key !== 'pond') {
        flower(garden, x * 2.99, z * 3.66, size * 0.78, palette.flower, key === 'meadow');
      }
    }

    if (key === 'stump') {
      mushroom(-2.02, -2.87, 0.76, '#f4794e');
      mushroom(-2.54, -2.31, 0.49, '#ffd46b');
      mushroom(2.14, 2.65, 0.58, '#d9894c');
      for (const [x, z, angle] of [[2.1, -2.9, 1.1], [2.55, -2.5, 1.8], [-1.85, 2.92, -1]]) {
        const leaf = ellipsoid(garden, '#71a747', x, 0.08, z, 0.3, 0.055, 0.65);
        leaf.rotation.y = angle;
      }
    } else if (key === 'fungi') {
      mushroom(-2.3, -2.56, 1.16, '#ac63d3');
      mushroom(-1.53, -3.23, 0.69, '#ff987c');
      mushroom(2.33, 2.52, 0.77, '#d85886');
      mushroom(2.75, 1.98, 0.47, '#9c6ad7');
    } else if (key === 'pond') {
      lily(-2.1, -2.6, 0.77, 2);
      lily(2.15, 2.44, 0.75, 4);
      lily(-2.42, 1.94, 0.52, 5);
      lily(2.27, -2.41, 0.6, 0);
      lily(0.22, 3.2, 0.44, 1);
      for (const [x, z] of [[2.54, -1.62], [-2.57, -1.7], [-1.2, 3.33]]) {
        grass(x, z, 0.77, '#43885a', x);
      }
    } else {
      for (const [x, z, size] of [[-2.15, -2.65, 0.53], [-1.59, -3.2, 0.4], [2.17, 2.47, 0.48],
        [2.63, 1.86, 0.33], [2.48, -2.29, 0.47], [-2.69, 1.64, 0.35]]) {
        flower(garden, x, z, size, '#fff4c4', true);
      }
    }
  }

  const wingMaterial = new THREE.MeshStandardMaterial({
    color: 0xc4fcff, transparent: true, opacity: 0.78, roughness: 0.34, depthWrite: false,
  });
  const invisibleHit = new THREE.MeshBasicMaterial({ visible: false });

  function makeBug(type) {
    const species = BUGS[type];
    const anchor = new THREE.Group();
    const body = new THREE.Group();
    const shadow = mesh(anchor, disk, shade, 0, 0.023, 0, 0.59, 1, 0.71);
    anchor.add(body);

    const dark = type === 'ant' ? '#7b3c36' : '#282843';
    const shell = species.color;
    const flyer = species.airborne;
    const legs = [];
    const wings = [];
    const front = type === 'dragonfly' ? 0.44 : 0.39;
    const head = ellipsoid(body, dark, 0, 0.23, front, 0.237, 0.191, 0.219, true);

    for (const side of [-1, 1]) {
      ellipsoid(head, '#ffffed', side * 0.57, 0.20, 0.75, 0.40, 0.53, 0.35);
      ellipsoid(head, '#221e39', side * 0.59, 0.16, 1.02, 0.21, 0.30, 0.17);
      segment(body, dark, [side * 0.11, 0.31, front + 0.12], [side * 0.25, 0.56, front + 0.28], 0.026);
      ellipsoid(body, shell, side * 0.25, 0.56, front + 0.28, 0.048, 0.047, 0.048, true);

      for (let i = 0; i < 3; i++) {
        const leg = new THREE.Group();
        leg.position.set(side * 0.19, 0.14, 0.22 - i * 0.25);
        const spread = i === 1 ? 0.33 : 0.26;
        const reach = (1 - i) * 0.16;
        segment(leg, dark, [0, 0, 0], [side * spread * 0.77, 0.045, reach], 0.031);
        segment(leg, dark, [side * spread * 0.77, 0.045, reach], [side * spread, -0.115, reach * 1.58], 0.025);
        body.add(leg);
        legs.push({ leg, side, phase: i * Math.PI });
      }

      if (flyer) {
        for (let i = 0; i < (type === 'dragonfly' ? 2 : 1); i++) {
          const hinge = new THREE.Group();
          hinge.position.set(side * 0.12, 0.33, 0.13 - i * 0.17);
          const length = type === 'dragonfly' ? 0.56 : 0.41;
          const wing = mesh(hinge, ball, wingMaterial, side * length * 0.7, 0.01, -0.10,
            length, 0.033, 0.126);
          wing.rotation.y = side * (0.23 + i * 0.29);
          body.add(hinge);
          wings.push({ hinge, side, offset: i * 0.7 });
        }
      }
    }

    if (type === 'ant' || flyer) {
      ellipsoid(body, shell, 0, 0.22, 0.09, 0.23, 0.19, 0.28, true);
      const tail = ellipsoid(body, shell, 0, 0.22, -0.36, type === 'dragonfly' ? 0.126 : 0.28,
        0.19, type === 'dragonfly' ? 0.61 : 0.39, true);
      if (type === 'wasp' || type === 'dragonfly') {
        for (let i = 0; i < 3; i++) {
          ellipsoid(tail, type === 'wasp' ? '#513653' : '#2b66a7', 0, 0.06, -0.65 + i * 0.50,
            1.01 * Math.sqrt(1 - (-0.65 + i * 0.50) ** 2), 0.94 * Math.sqrt(1 - (-0.65 + i * 0.50) ** 2), 0.11);
        }
      }
      if (type === 'wasp') {
        mesh(body, cone, material('#483451'), 0, 0.21, -0.80, 0.11, 0.34, 0.11).rotation.x = -Math.PI / 2;
        for (const side of [-1, 1]) {
          mesh(body, cone, material('#513653'), side * 0.26, 0.29, -0.29, 0.079, 0.21, 0.079).rotation.z = -side * 1.0;
        }
      }
    } else {
      ellipsoid(body, dark, 0, 0.15, -0.14, 0.43, 0.15, 0.54);
      ellipsoid(body, shell, 0, 0.23, -0.12, 0.423, 0.36, 0.543, true);
      ellipsoid(body, type === 'scarab' ? '#19777b' : dark, 0, 0.46, -0.12, 0.023, 0.137, 0.51);
      for (const side of [-1, 1]) {
        if (type === 'ladybug') {
          for (const [x, y, z, size] of [[0.20, 0.53, -0.12, 0.093], [0.26, 0.45, -0.38, 0.080], [0.19, 0.48, 0.15, 0.063]]) {
            const dot = ellipsoid(body, dark, side * x, y, z, size, size * 0.24, size);
            dot.rotation.z = -side * 0.46;
          }
        } else {
          const ridge = ellipsoid(body, type === 'scarab' ? '#85ffe0' : '#ffec8f',
            side * 0.23, 0.48, -0.13, 0.042, 0.064, 0.31, true);
          ridge.rotation.y = -side * 0.14;
        }
      }
      if (type === 'beetle') {
        for (const side of [-1, 1]) {
          const horn = mesh(body, cone, material('#d08a28', true), side * 0.12, 0.28, 0.61, 0.077, 0.31, 0.077);
          horn.rotation.x = 1.1;
          horn.rotation.z = -side * 0.35;
        }
      }
    }

    const hit = mesh(body, ball, invisibleHit, 0, 0.24, -0.07,
      type === 'dragonfly' ? 0.73 : 0.60, 0.55, type === 'dragonfly' ? 0.77 : 0.70);
    return { anchor, body, shadow, hit, legs, wings, type };
  }

  function resetBugs() {
    for (const entry of active.values()) {
      pool.get(entry.type).push(entry);
      entry.anchor.removeFromParent();
    }
    active.clear();
  }

  function syncBugs(game) {
    const live = new Set(game.bugs.map(bug => bug.id));
    for (const [id, entry] of active) {
      if (live.has(id)) continue;
      pool.get(entry.type).push(entry);
      entry.anchor.removeFromParent();
      active.delete(id);
    }

    for (const bug of game.bugs) {
      let entry = active.get(bug.id);
      if (!entry) {
        entry = pool.get(bug.type).pop() ?? makeBug(bug.type);
        entry.hit.userData.id = bug.id;
        active.set(bug.id, entry);
        insects.add(entry.anchor);
      }
      const time = bug.age;
      const airborne = BUGS[bug.type].airborne;
      const rise = Math.min(1, 0.40 + time * 5);
      entry.anchor.position.set(bug.x, 0, bug.z);
      entry.body.position.y = airborne ? 0.48 + Math.sin(time * 7 + bug.phase) * 0.19 : 0.015 + Math.abs(Math.sin(time * 13)) * 0.037;
      entry.body.rotation.set(0, bug.heading, Math.sin(time * 9 + bug.phase) * 0.10);
      entry.body.scale.setScalar(rise * (game.state === 'title' ? 1.1 : 1));
      entry.shadow.scale.set(airborne ? 0.46 : 0.59, 1, airborne ? 0.52 : 0.71);
      for (const { leg, side, phase } of entry.legs) leg.rotation.y = side * Math.sin(time * 17 + phase) * 0.46;
      for (const { hinge, side, offset } of entry.wings) hinge.rotation.z = side * Math.sin(time * 38 + offset) * 0.72;
    }
  }

  function project(x, y, z) {
    point.set(x, y, z).applyMatrix4(world.matrixWorld).project(camera);
    return { x: (point.x * 0.5 + 0.5) * width, y: (0.5 - point.y * 0.5) * height };
  }

  function burst(event, screenPoint) {
    const good = event.type === 'catch';
    const hazard = event.type === 'wasp';
    const color = hazard ? 0xff544c : good ? BUGS[event.bug.type].color : 0xfff8bb;
    const origin = event.bug ? new THREE.Vector3(event.bug.x, 0.41, event.bug.z)
      : new THREE.Vector3(screenPoint?.x ?? 0, 0.05, screenPoint?.z ?? 0);
    const surface = new THREE.MeshBasicMaterial({ color, transparent: true, side: THREE.DoubleSide, depthWrite: false });
    const swoosh = mesh(sparks, ring, surface, origin.x, origin.y, origin.z, 0.35, 0.35, 0.35);
    swoosh.rotation.x = -1.19;
    const pieces = [];
    if (event.bug) {
      const count = hazard ? 7 : 12;
      for (let i = 0; i < count; i++) {
        const angle = i / count * Math.PI * 2;
        const tint = i % 3 === 0 ? 0xfff6bc : color;
        const shard = mesh(sparks, glint, new THREE.MeshBasicMaterial({ color: tint, transparent: true }),
          origin.x, origin.y, origin.z, 0.10, 0.16, 0.10);
        pieces.push({ shard, dx: Math.cos(angle) * (1.5 + Math.random() * 1.8), dz: Math.sin(angle) * 2.5, dy: 1.75 + Math.random() * 2 });
      }
      shake = hazard ? 0.22 : Math.max(shake, 0.063);
    }

    let popup;
    if (event.bug) {
      popup = document.createElement('div');
      popup.className = hazard ? 'score-pop hazard' : 'score-pop';
      popup.textContent = hazard ? '−3 sec' : '+' + event.points;
      popupLayer.append(popup);
    }
    effects.push({ origin, swoosh, pieces, popup, age: 0, life: event.bug ? 0.69 : 0.26 });
  }

  function disposeEffect(effect) {
    effect.swoosh.removeFromParent();
    effect.swoosh.material.dispose();
    for (const { shard } of effect.pieces) {
      shard.removeFromParent();
      shard.material.dispose();
    }
    effect.popup?.remove();
  }

  function animateEffects(dt) {
    for (let i = effects.length - 1; i >= 0; i--) {
      const effect = effects[i];
      effect.age += dt;
      if (effect.age >= effect.life) {
        disposeEffect(effect);
        effects.splice(i, 1);
        continue;
      }
      const t = effect.age;
      const progress = t / effect.life;
      effect.swoosh.scale.setScalar(0.36 + Math.sqrt(progress) * 0.98);
      effect.swoosh.material.opacity = (1 - progress) ** 2;
      effect.swoosh.rotation.z += dt * 5;
      for (const { shard, dx, dy, dz } of effect.pieces) {
        shard.position.set(effect.origin.x + dx * t, effect.origin.y + dy * t - 3.6 * t * t, effect.origin.z + dz * t);
        shard.rotation.set(t * 5, t * 9, t * 7);
        shard.material.opacity = 1 - progress;
      }
      if (effect.popup) {
        const p = project(effect.origin.x, 0.88 + progress * 1.05, effect.origin.z);
        effect.popup.style.transform = 'translate(' + p.x + 'px,' + p.y + 'px) translate(-50%,-100%)';
        effect.popup.style.opacity = Math.min(1, (1 - progress) * 4);
      }
    }
  }

  const dustCount = 34;
  const dustData = new Float32Array(dustCount * 3);
  const dustSeeds = seedRandom(265);
  const dustOrigins = Array.from({ length: dustCount }, () => [dustSeeds() * 11 - 5.5,
    dustSeeds() * 5, dustSeeds() * 13 - 6.5]);
  const dustGeometry = new THREE.BufferGeometry();
  dustGeometry.setAttribute('position', new THREE.BufferAttribute(dustData, 3));
  const dust = new THREE.Points(dustGeometry, new THREE.PointsMaterial({
    color: 0xfff2bd, transparent: true, opacity: 0.65, size: 0.045, depthWrite: false,
  }));
  dust.frustumCulled = false;
  scene.add(dust);
  let elapsed = 0;
  const floor = new THREE.Plane(vertical, 0);
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

  function pick(x, y) {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height || x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return {};
    pointer.set((x - rect.left) / rect.width * 2 - 1, -(y - rect.top) / rect.height * 2 + 1);
    ray.setFromCamera(pointer, camera);
    const id = ray.intersectObjects(Array.from(active.values(), entry => entry.hit), false)[0]?.object.userData.id;
    const p = ray.ray.intersectPlane(floor, new THREE.Vector3());
    const inside = p && (p.x / (FIELD.x + 0.5)) ** 2 + (p.z / (FIELD.z + 0.5)) ** 2 <= 1;
    return { id, screenPoint: inside ? world.worldToLocal(p) : undefined };
  }

  function draw(game, dt) {
    const bounds = canvas.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    if (width !== bounds.width || height !== bounds.height) {
      width = bounds.width;
      height = bounds.height;
      renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.55));
      renderer.setSize(width, height, false);
      resizeBackground();
    }
    buildHabitat(game.stage.habitat);
    syncBugs(game);
    const title = game.state === 'title';
    const halfWidth = title ? 4.13 : 3.95;
    const halfHeight = halfWidth * height / width;
    const shift = title ? halfHeight * -0.06 : halfHeight * 0.04;
    camera.left = -halfWidth;
    camera.right = halfWidth;
    camera.top = halfHeight + shift;
    camera.bottom = -halfHeight + shift;
    camera.position.set(0, 10.8, 8.3);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();

    if (game.state !== 'paused') {
      elapsed += dt;
      shake = Math.max(0, shake - dt * 1.2);
      if (!reducedMotion.matches) {
        world.position.x = Math.sin(elapsed * 90) * shake;
        world.position.z = Math.cos(elapsed * 70) * shake * 0.45;
        props.forEach((prop, i) => { prop.rotation.z = Math.sin(elapsed * 1.7 + i * 1.8) * 0.058; });
      } else {
        world.position.set(0, 0, 0);
      }
      dustOrigins.forEach(([x, y, z], i) => {
        dustData[i * 3] = x + Math.cos(elapsed * 0.65 + i) * 0.6;
        dustData[i * 3 + 1] = y + Math.sin(elapsed * 0.53 + i * 2.2) * 0.37;
        dustData[i * 3 + 2] = z;
      });
      dustGeometry.attributes.position.needsUpdate = true;
      world.updateMatrixWorld();
      animateEffects(dt);
    }
    renderer.render(scene, camera);
  }

  function reset() {
    resetBugs();
    for (const effect of effects.splice(0)) disposeEffect(effect);
    shake = 0;
    world.position.set(0, 0, 0);
  }

  return { draw, pick, burst, reset };
}

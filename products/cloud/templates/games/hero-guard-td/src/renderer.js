import { ENEMIES, FIELD, PALETTE as P, STAGES } from './config.js';

export function createRenderer(THREE, canvas, captions) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x203b43);
  scene.fog = new THREE.FogExp2(P.fog, .024);
  const camera = new THREE.OrthographicCamera();
  const anchor = new THREE.Vector3(0, .2, -3.6);
  const base = new THREE.Vector3(0, 19, 18.5);
  const gl = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
  gl.setPixelRatio(Math.min(devicePixelRatio, 1.6));
  gl.outputColorSpace = THREE.SRGBColorSpace;
  gl.toneMapping = THREE.ACESFilmicToneMapping;
  gl.toneMappingExposure = 1.25;
  let width = 1, height = 1, art;
  let shake = 0, clock = 0, lastStage = -1, lastTick = -1, wasTitle = true;
  const ray = new THREE.Raycaster();
  const ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const hit = new THREE.Vector3();
  const point = new THREE.Vector3();
  const projected = new THREE.Vector3();
  const geo = {
    box: new THREE.BoxGeometry(1, 1, 1),
    round: new THREE.IcosahedronGeometry(1, 1),
    gem: new THREE.OctahedronGeometry(1),
    ball: new THREE.SphereGeometry(1, 12, 8),
    column: new THREE.CylinderGeometry(1, 1, 1, 10),
    taper: new THREE.CylinderGeometry(.7, 1, 1, 8),
    cone: new THREE.ConeGeometry(1, 1, 7),
    ring: new THREE.RingGeometry(.84, 1, 56),
    plane: new THREE.PlaneGeometry(1, 1)
  };
  const materials = new Map();
  const mat = (color, finish = 'stone') => {
    const id = finish + color;
    if (!materials.has(id)) {
      const polished = finish === 'metal';
      const glow = finish === 'light';
      materials.set(id, new THREE.MeshStandardMaterial({
        color, roughness: polished ? .26 : .82, metalness: polished ? .38 : .04,
        emissive: glow ? color : 0x000000, emissiveIntensity: glow ? 1.7 : 0
      }));
    }
    return materials.get(id);
  };
  const group = (parent, x = 0, y = 0, z = 0) => {
    const node = new THREE.Group();
    node.position.set(x, y, z);
    parent.add(node);
    return node;
  };
  const part = (parent, shape, color, x, y, z, sx, sy, sz, finish) => {
    const mesh = new THREE.Mesh(geo[shape], mat(color, finish));
    mesh.position.set(x, y, z);
    mesh.scale.set(sx, sy, sz);
    parent.add(mesh);
    return mesh;
  };
  let seed = 249;
  const random = () => {
    seed = Math.imul(seed, 1664525) + 1013904223 >>> 0;
    return seed / 4294967296;
  };
  const range = (lo, hi) => lo + random() * (hi - lo);
  const pick = list => list[Math.floor(random() * list.length)];
  const gold = P.brass, silver = 0xb5d0c7, black = 0x182d32, pine = 0x204a42;
  const stones = [0x475e57, 0x526963, 0x60736a, 0x687c6e, 0x75817a];
  const slabs = [0x68786d, 0x6d786b, P.road, 0x526b64, 0x76847a];
  const ivy = [0x2b6050, 0x3b7254, 0x598059, 0x487659, 0x305a48];

  scene.add(new THREE.HemisphereLight(0xb6edf2, 0x3e5142, 2.05));
  const sunlight = new THREE.DirectionalLight(0xffdeab, 2.4);
  sunlight.position.set(-8, 14, 4);
  scene.add(sunlight);
  const rim = new THREE.DirectionalLight(0x81f8e4, 1.65);
  rim.position.set(4, 9, -17);
  scene.add(rim);

  const shadowImage = document.createElement('canvas');
  shadowImage.width = shadowImage.height = 64;
  const brush = shadowImage.getContext('2d');
  const ink = brush.createRadialGradient(32, 32, 3, 32, 32, 31);
  ink.addColorStop(0, '#102222b8');
  ink.addColorStop(.55, '#10222273');
  ink.addColorStop(1, '#10222200');
  brush.fillStyle = ink;
  brush.fillRect(0, 0, 64, 64);
  const shadowTexture = new THREE.CanvasTexture(shadowImage);
  shadowTexture.colorSpace = THREE.SRGBColorSpace;
  const shadowMat = new THREE.MeshBasicMaterial({
    map: shadowTexture, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3
  });
  function shadow(parent, x, z, w, d) {
    const mesh = new THREE.Mesh(geo.plane, shadowMat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, .045, z);
    mesh.scale.set(w, d, 1);
    parent.add(mesh);
    return mesh;
  }

  const terrain = group(scene);
  part(terrain, 'box', P.ground, 0, -.41, -3.5, 48, .7, 40);
  part(terrain, 'box', 0x4c6258, 0, -.19, -4, 11.5, .28, 26);
  for (let row = 0; row < 26; row++) {
    const z = 8.7 - row * .96;
    for (let col = 0; col < 9; col++) {
      const x = (col - 4) * 1.28 + (row % 2 ? .2 : -.16);
      const slab = part(terrain, 'box', pick(slabs), x, -.09 + range(-.018, .018), z,
        range(1.16, 1.26), .18, range(.86, .94));
      slab.rotation.y = range(-.038, .038);
    }
    for (const side of [-1, 1]) {
      part(terrain, 'box', pick(stones), side * 5.93, -.015, z, .36, .27, .89).rotation.y = range(-.05, .05);
      if (row % 3 === 0) {
        part(terrain, 'gem', gold, side * 5.91, .129, z, .063, .017, .11, 'metal');
      }
    }
  }
  for (let i = 0; i < 112; i++) {
    const side = i % 2 ? 1 : -1;
    const x = side * range(6.4, 17);
    const z = range(-21, 9.5);
    const rock = part(terrain, 'round', pick(i % 3 ? ivy : stones), x, range(.05, .31), z,
      range(.3, 1.05), range(.2, .65), range(.35, 1.03));
    rock.rotation.y = range(0, 6);
    if (i % 3) continue;
    for (let j = 0; j < 4; j++) {
      const fern = part(terrain, 'cone', pick(ivy), x + range(-.25, .25), .36 + j * .065, z + range(-.3, .3), .12, .88, .10);
      fern.rotation.set(range(-.9, .9), 0, range(-.8, .8));
    }
  }

  function tree(x, z, scale) {
    const node = group(terrain, x, -.15, z);
    node.scale.setScalar(scale);
    part(node, 'taper', 0x34473d, 0, 1.8, 0, .36, 3.7, .39).rotation.z = .11;
    for (let i = 0; i < 3; i++) {
      const branch = part(node, 'taper', 0x35483d, (i - 1) * .54, 2.65, i % 2 * .37, .14, 1.6, .14);
      branch.rotation.z = (1 - i) * .58;
    }
    for (let i = 0; i < 9; i++) {
      const a = i * 2.4;
      const radius = i < 7 ? 1.25 : .58;
      const crown = part(node, 'round', pick(ivy), Math.cos(a) * radius, 3.4 + i * .14, Math.sin(a) * radius,
        range(.7, 1.22), range(.65, 1.15), range(.75, 1.3));
      crown.rotation.y = range(0, 6);
    }
  }
  for (const side of [-1, 1]) {
    for (let i = 0; i < 18; i++) tree(side * range(8.1, 18), range(-24, 8), range(.82, 1.65));
  }

  function walls(x, z, w, h) {
    const structure = group(terrain, x, 0, z);
    const count = Math.ceil(w / .65);
    for (let row = 0; row < h; row++) {
      for (let col = 0; col < count; col++) {
        const block = part(structure, 'box', pick(stones), ((col + .5) / count - .5) * w,
          (row + .5) * .42, 0, w / count - .035, .39, .76 + range(-.06, .06));
        block.rotation.y = range(-.045, .045);
      }
    }
    part(structure, 'box', 0x78948a, 0, h * .42, 0, w + .13, .18, 1.01);
  }

  function column(x, z, height, roof) {
    part(terrain, 'column', black, x, .23, z, 1.2, .46, 1.2);
    for (let i = 0; i < height; i++) {
      const ring = part(terrain, 'column', pick(stones), x, (i + .85) * .37, z, .86, .345, .86);
      ring.rotation.y = i * .29;
    }
    const y = height * .37 + .21;
    part(terrain, 'column', silver, x, y, z, 1.02, .16, 1.02);
    part(terrain, 'column', pine, x, y + .18, z, 1.06, .24, 1.06);
    if (roof) {
      part(terrain, 'cone', 0x387b77, x, y + 1.07, z, 1.18, 1.65, 1.18, 'metal').rotation.y = .3;
      part(terrain, 'column', gold, x, y + 1.93, z, .045, .44, .045, 'metal');
      part(terrain, 'gem', gold, x, y + 2.18, z, .14, .20, .14, 'metal');
    } else {
      for (let i = 0; i < 7; i++) {
        const a = i * Math.PI * 2 / 7;
        part(terrain, 'box', pick(stones), x + Math.cos(a) * .84, y + .37, z + Math.sin(a) * .84, .34, .35, .34).rotation.y = -a;
      }
    }
  }
  for (const side of [-1, 1]) {
    walls(side * 4.15, 7.25, 4.3, 4);
    column(side * 2.63, 7.18, 8, true);
    column(side * 6.48, 7.28, 5, false);
    for (let i = 0; i < 3; i++) {
      part(terrain, 'box', pick(stones), side * (3.5 + i * .85), 1.94, 7.23, .46, .42, .85);
    }
    column(side * 6.9, -13.8, 5, false);
    walls(side * 7.4, -15.2, 2.7, 3);
  }
  part(terrain, 'box', 0x243a3b, 0, 1.12, 7.48, 3.58, 2.2, .55);
  for (let i = -5; i <= 5; i++) {
    part(terrain, 'box', i % 2 ? 0x684b37 : 0x795940, i * .30, 1.16, 7.13, .276, 2.22, .28);
    part(terrain, 'box', gold, i * .30, .64, 6.96, .076, .076, .04, 'metal');
  }
  for (const y of [.66, 1.54]) part(terrain, 'box', 0x374743, 0, y, 6.96, 3.42, .13, .10, 'metal');
  for (let i = 0; i <= 12; i++) {
    const a = i * Math.PI / 12;
    const arch = part(terrain, 'box', pick(stones), Math.cos(a) * 1.82, 1.41 + Math.sin(a) * 1.21, 7.14, .40, .40, .82);
    arch.rotation.z = a;
  }
  part(terrain, 'gem', gold, 0, 2.65, 6.63, .22, .30, .08, 'metal');
  for (const side of [-1, 1]) {
    part(terrain, 'column', black, side * 6.02, .12, 2.6, .78, .26, .78);
    part(terrain, 'column', 0x54756d, side * 6.02, .255, 2.6, .65, .09, .65, 'metal');
    const socket = part(terrain, 'ring', P.magic, side * 6.02, .309, 2.6, .52, .52, 1, 'light');
    socket.rotation.x = -Math.PI / 2;
    part(terrain, 'gem', gold, side * 6.02, .31, 2.6, .24, .07, .24, 'metal');
  }

  // Bake static kit pieces into geometry/material batches to keep the live scene light.
  function bake(source) {
    source.updateMatrixWorld(true);
    const sets = new Map();
    source.traverse(mesh => {
      if (!mesh.isMesh) return;
      const key = mesh.geometry.id + '/' + mesh.material.id;
      if (!sets.has(key)) sets.set(key, []);
      sets.get(key).push(mesh);
    });
    for (const meshes of sets.values()) {
      const batch = new THREE.InstancedMesh(meshes[0].geometry, meshes[0].material, meshes.length);
      meshes.forEach((mesh, index) => batch.setMatrixAt(index, mesh.matrixWorld));
      scene.add(batch);
    }
    source.removeFromParent();
  }
  bake(terrain);
  shadow(scene, 0, 7.18, 15.6, 4.9);

  const flames = [];
  for (const [x, z] of [[-2.65, 6.19], [2.65, 6.19], [-6.25, -9], [6.25, -9], [-6.35, -2.6], [6.35, -2.6]]) {
    const stand = group(scene, x, 0, z);
    part(stand, 'taper', 0x362e29, 0, .54, 0, .12, 1.08, .12);
    part(stand, 'column', 0x7e5a39, 0, 1.04, 0, .26, .16, .26, 'metal');
    const flame = group(stand, 0, 1.2, 0);
    part(flame, 'gem', P.ember, 0, .18, 0, .17, .37, .16, 'light');
    part(flame, 'gem', gold, 0, .10, .04, .11, .24, .12, 'light');
    flames.push(flame);
  }

  function sentinel() {
    const root = group(scene);
    shadow(root, 0, 0, 2.45, 2.1);
    const body = group(root);
    const mantle = part(body, 'taper', 0x165249, 0, 1.04, .25, .58, 1.34, .31, 'metal');
    mantle.rotation.x = -.16;
    part(body, 'taper', 0x3c807c, 0, .85, 0, .48, .53, .36, 'metal');
    part(body, 'taper', 0xb8cfc2, 0, 1.20, -.08, .43, .54, .29, 'metal');
    part(body, 'gem', gold, 0, 1.19, -.36, .23, .24, .10, 'metal');
    part(body, 'column', black, 0, .77, 0, .46, .14, .31);
    part(body, 'box', gold, 0, .77, -.34, .21, .16, .10, 'metal');
    for (const sign of [-1, 1]) {
      part(body, 'box', 0x27494c, sign * .22, .35, 0, .26, .53, .33).rotation.z = sign * .15;
      part(body, 'round', silver, sign * .25, .21, -.15, .18, .22, .33, 'metal');
      part(body, 'round', gold, sign * .46, 1.30, -.04, .29, .23, .29, 'metal');
      part(body, 'box', 0x417d7a, sign * .50, 1.01, -.21, .22, .40, .23, 'metal').rotation.x = .7;
    }
    part(body, 'round', silver, 0, 1.64, -.04, .33, .34, .32, 'metal');
    part(body, 'box', black, 0, 1.61, -.324, .43, .13, .10, 'metal');
    part(body, 'box', P.magic, 0, 1.623, -.381, .27, .028, .022, 'light');
    part(body, 'gem', gold, 0, 1.90, -.09, .066, .23, .26, 'metal');
    part(body, 'cone', 0x40a88c, 0, 1.86, .27, .102, .56, .14, 'metal').rotation.x = -1.13;
    const bow = group(body, -.42, 1.12, -.60);
    bow.rotation.z = -.31;
    for (const sign of [-1, 1]) {
      part(bow, 'box', gold, 0, sign * .22, 0, .11, .48, .11, 'metal').rotation.x = sign * -.48;
      part(bow, 'box', gold, 0, sign * .51, .06, .075, .25, .075, 'metal').rotation.x = sign * .72;
      part(bow, 'gem', P.magic, 0, sign * .59, .126, .055, .09, .055, 'light');
    }
    part(bow, 'box', 0xfdf2cb, 0, 0, .144, .02, 1.13, .02);
    const halo = part(root, 'ring', P.magic, 0, .056, 0, .85, .85, 1, 'light');
    halo.rotation.x = -Math.PI / 2;
    return { root, body, bow };
  }

  function monster(type) {
    const kind = ENEMIES[type];
    const root = group(scene);
    root.scale.setScalar(kind.size);
    shadow(root, 0, 0, 2.5, 1.98);
    const body = group(root);
    const boss = type === 'c';
    const armored = boss || type === 'b';
    const eyes = type === 'w' ? P.magic : P.ember;
    const chest = part(body, 'round', kind.color, 0, .83, 0, armored ? .64 : .49, .64, .46, 'metal');
    part(body, 'taper', armored ? 0x4c425d : 0x48373b, 0, .62, 0, .46, .38, .44);
    part(body, 'round', kind.color, 0, 1.40, .20, .36, .35, .38, 'metal');
    part(body, 'box', 0x32272c, 0, 1.38, .525, .48, .18, .065);
    part(body, 'gem', eyes, 0, .93, .42, .17, .23, .073, 'light');
    const legs = [];
    const arms = [];
    for (const side of [-1, 1]) {
      const leg = group(body, side * .27, .47, 0);
      part(leg, 'box', 0x342b3e, 0, -.22, 0, .25, .52, .25).rotation.z = -side * .1;
      part(leg, 'round', kind.color, 0, -.37, .16, .18, .14, .25);
      legs.push(leg);
      const arm = group(body, side * .53, 1.05, 0);
      part(arm, 'round', kind.color, 0, -.22, .17, .20, .48, .20, 'metal').rotation.x = -.4;
      if (armored) {
        part(arm, 'round', 0x6d6686, 0, 0, 0, .31, .26, .31, 'metal');
        part(arm, 'cone', gold, side * .16, .28, 0, .12, .45, .12, 'metal').rotation.z = -side * .62;
      }
      if (side > 0) {
        part(arm, 'column', black, -.015, -.31, .39, .054, boss ? 1.45 : .75, .054);
        part(arm, 'gem', eyes, 0, boss ? .43 : .09, .39, boss ? .22 : .12, .26, .16, 'light');
      }
      arms.push(arm);
      part(body, 'gem', eyes, side * .14, 1.43, .59, .086, .043, .034, 'light').rotation.z = side * -.25;
      part(body, 'cone', armored ? gold : 0xbdb197, side * .31, 1.65, .16, .12, boss ? .65 : .4, .13, 'metal').rotation.z = -side * .65;
      part(body, 'cone', 0xdcc8ac, side * .22, 1.23, .53, .055, .20, .059).rotation.z = side * .2;
    }
    const bar = group(root, 0, boss ? 2.25 : 2.04);
    part(bar, 'box', black, 0, 0, 0, 1.04, .088, .04);
    const fill = part(bar, 'box', eyes, 0, 0, .031, 1, .045, .02, 'light');
    return { root, body, legs, arms, bar, fill, chest, tint: kind.color };
  }

  function turret(tower) {
    const root = group(scene, tower.x, .27, tower.z);
    const brace = group(root);
    part(brace, 'column', silver, 0, .13, 0, .67, .22, .67, 'metal');
    part(brace, 'taper', pine, 0, .55, 0, .57, .83, .57, 'metal');
    for (const x of [-.43, .43]) {
      part(brace, 'box', gold, x, .59, 0, .13, .87, .14, 'metal').rotation.z = x * .6;
    }
    const pivot = group(root, 0, 1.1);
    part(pivot, 'column', gold, 0, 0, 0, .55, .17, .55, 'metal');
    part(pivot, 'box', 0x9f7246, 0, .18, -.22, .26, .22, 1.12, 'metal');
    for (const side of [-1, 1]) {
      part(pivot, 'box', silver, side * .35, .2, -.44, .73, .13, .16, 'metal').rotation.y = side * -.45;
    }
    part(pivot, 'gem', P.magic, 0, .36, -.15, .17, .18, .23, 'light');
    return { root, pivot };
  }

  const hero = sentinel();
  const units = new Map();
  const previewEnemies = ['r', 'b', 'f', 'w'].map(monster);
  const turrets = new Map();
  const boltViews = [];
  const fx = [];
  const labels = [];
  let recoil = 0;
  const sparks = new THREE.BufferGeometry();
  const limit = 460;
  const sparkPositions = new Float32Array(limit * 3);
  const sparkColors = new Float32Array(limit * 3);
  sparks.setAttribute('position', new THREE.BufferAttribute(sparkPositions, 3).setUsage(THREE.DynamicDrawUsage));
  sparks.setAttribute('color', new THREE.BufferAttribute(sparkColors, 3).setUsage(THREE.DynamicDrawUsage));
  const motes = Array.from({ length: 52 }, () => [range(-16, 16), range(.8, 7), range(-21, 10), range(0, 7)]);
  const sparkMaterial = new THREE.PointsMaterial({
    map: makeSpark(), size: .19, vertexColors: true, transparent: true,
    blending: THREE.AdditiveBlending, depthWrite: false, opacity: .94
  });
  const points = new THREE.Points(sparks, sparkMaterial);
  points.frustumCulled = false;
  scene.add(points);

  function makeSpark() {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 32;
    const context = canvas.getContext('2d');
    const light = context.createRadialGradient(16, 16, 0, 16, 16, 16);
    light.addColorStop(0, '#ffffff');
    light.addColorStop(.3, '#ffffffc0');
    light.addColorStop(1, '#ffffff00');
    context.fillStyle = light;
    context.fillRect(0, 0, 32, 32);
    return new THREE.CanvasTexture(canvas);
  }

  function burst(event, color, count, force = 2.4, y = .8) {
    const tint = new THREE.Color(color);
    for (let i = 0; i < count && fx.length < limit - motes.length; i++) {
      const life = range(.19, .76);
      fx.push({
        x: event.x + range(-.17, .17), y: y + range(-.10, .2), z: event.z + range(-.17, .17),
        vx: range(-force, force), vy: range(.3, force * 1.5), vz: range(-force, force), life, max: life, tint
      });
    }
  }

  const rings = [];
  function ring(event, color, size) {
    const material = new THREE.MeshBasicMaterial({
      color, opacity: .88, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending
    });
    const mesh = new THREE.Mesh(geo.ring, material);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(event.x, .085, event.z);
    scene.add(mesh);
    rings.push({ mesh, life: .56, size });
  }

  function label(event, text, theme) {
    const el = document.createElement('span');
    el.textContent = text;
    el.className = 'float ' + theme;
    captions.append(el);
    labels.push({ el, x: event.x, z: event.z, life: .99 });
    if (labels.length > 16) labels.shift().el.remove();
  }

  function effects(events) {
    for (const event of events) {
      switch (event.type) {
        case 'shoot': recoil = 1; burst(event, P.magic, 6, 1.35, 1.2); break;
        case 'turret': burst(event, gold, 5, 1.2, 1.3); break;
        case 'hit': burst(event, gold, 7); break;
        case 'kill':
          burst(event, event.typeId === 'c' ? P.violet : P.magic, 29, 4.3);
          ring(event, P.magic, 1.44);
          label(event, event.combo >= 3 ? '+' + event.points + '  ×' + event.combo : '+' + event.points, 'loot');
          shake = Math.max(shake, event.typeId === 'c' ? .32 : .07);
          break;
        case 'breach':
          burst({ x: event.x, z: FIELD.gate + .45 }, P.ember, 20, 2.9, 1.12);
          ring(event, P.ember, 1.5);
          label({ x: event.x, z: FIELD.gate }, 'BREACH', 'danger');
          shake = .42;
          break;
        case 'pulse': ring(event, P.magic, 4.55); burst(event, P.magic, 87, 7); shake = .32; break;
        case 'build': ring(event, gold, 2); burst(event, gold, 26, 2.4); label(event, 'TURRET BUILT', 'loot'); break;
        case 'upgrade': ring(event, gold, 3.5); burst(event, gold, 44, 4); break;
      }
    }
  }

  function animateEffects(dt) {
    let count = 0;
    function sparkle(x, y, z, color, brightness) {
      const i = count++ * 3;
      sparkPositions.set([x, y, z], i);
      sparkColors.set([color.r * brightness, color.g * brightness, color.b * brightness], i);
    }
    for (const [x, y, z, phase] of motes) {
      const pulse = .55 + Math.sin(clock * 2.1 + phase) * .35;
      sparkle(x + Math.sin(clock * .65 + phase) * .44, y + Math.cos(clock + phase) * .31, z, moteColor, pulse);
    }
    for (let i = fx.length - 1; i >= 0; i--) {
      const p = fx[i];
      p.life -= dt;
      if (p.life <= 0) {
        fx.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.z += p.vz * dt;
      p.y += p.vy * dt;
      p.vy -= dt * 6;
      sparkle(p.x, Math.max(.08, p.y), p.z, p.tint, p.life / p.max * 1.7);
    }
    sparks.attributes.position.needsUpdate = sparks.attributes.color.needsUpdate = true;
    sparks.setDrawRange(0, count);
    for (let i = rings.length - 1; i >= 0; i--) {
      const wave = rings[i];
      wave.life -= dt;
      if (wave.life <= 0) {
        wave.mesh.removeFromParent();
        wave.mesh.material.dispose();
        rings.splice(i, 1);
        continue;
      }
      wave.mesh.scale.setScalar(.15 + wave.size * (1 - (wave.life / .56) ** 2));
      wave.mesh.material.opacity = wave.life / .56 * .8;
    }
    for (let i = labels.length - 1; i >= 0; i--) {
      const { el, x, z, life } = labels[i];
      if (life <= dt) {
        el.remove();
        labels.splice(i, 1);
        continue;
      }
      labels[i].life -= dt;
      projected.set(x, 2.1 + (1 - life) * 2.2, z).project(camera);
      const px = (projected.x + 1) * width / 2;
      const py = (1 - projected.y) * height / 2;
      el.style.transform = 'translate(' + px + 'px,' + py + 'px) translate(-50%,-50%)';
      el.style.opacity = Math.min(1, life * 3);
    }
  }

  const moteColor = new THREE.Color(0xa9ffca);
  function fitBackground() {
    if (!art?.image) return;
    const aspect = (width / height) / (art.image.width / art.image.height);
    art.repeat.set(Math.min(1, aspect), Math.min(1, 1 / aspect));
    art.offset.set((1 - art.repeat.x) * .76, (1 - art.repeat.y) * .55);
  }
  new THREE.TextureLoader().load('./assets/bg.jpg', texture => {
    texture.colorSpace = THREE.SRGBColorSpace;
    art = texture;
    scene.background = texture;
    scene.backgroundIntensity = .47;
    fitBackground();
  });

  function resize() {
    const rect = canvas.getBoundingClientRect();
    width = Math.max(1, rect.width);
    height = Math.max(1, rect.height);
    const aspect = width / height;
    const vertical = Math.max(23.7, 13.15 / aspect);
    camera.left = -vertical * aspect / 2;
    camera.right = -camera.left;
    camera.top = vertical / 2;
    camera.bottom = -camera.top;
    camera.near = .1;
    camera.far = 100;
    camera.updateProjectionMatrix();
    gl.setSize(width, height, false);
    fitBackground();
  }

  function render(game, dt, reducedMotion) {
    clock += dt;
    const title = game.phase === 'title';
    const passive = game.phase !== 'playing';
    if (game.stage !== lastStage || game.tick < lastTick || title !== wasTitle) {
      for (const view of units.values()) view.root.removeFromParent();
      for (const view of turrets.values()) view.root.removeFromParent();
      units.clear();
      turrets.clear();
      fx.length = 0;
      for (const { el } of labels.splice(0)) el.remove();
      for (const { mesh } of rings.splice(0)) {
        mesh.removeFromParent();
        mesh.material.dispose();
      }
      scene.fog.color.setHex(STAGES[game.stage].tint).multiplyScalar(.68);
      lastStage = game.stage;
    }
    lastTick = game.tick;
    wasTitle = title;
    shake = Math.max(0, shake - dt * 2.9);
    camera.position.copy(base);
    if (!reducedMotion) {
      camera.position.x += Math.sin(clock * 31) * shake + (title ? Math.sin(clock * .42) * .47 : 0);
      camera.position.y += Math.cos(clock * 39) * shake * .55;
    }
    camera.lookAt(anchor);
    camera.updateMatrixWorld();
    for (let i = 0; i < flames.length; i++) {
      flames[i].rotation.y = clock * 1.6 + i;
      flames[i].scale.y = 1 + Math.sin(clock * 14 + i) * .19;
    }
    recoil = Math.max(0, recoil - dt * 7);
    hero.root.position.set(title ? Math.sin(clock * .72) * .86 : game.hero.x, 0, title ? .55 : game.hero.z);
    const target = game.target(game.hero);
    const facing = target ? Math.atan2(hero.root.position.x - target.x, game.hero.z - target.z) : 0;
    hero.body.rotation.y += (facing - hero.body.rotation.y) * Math.min(1, dt * 14);
    hero.body.position.y = .018 + Math.sin(clock * (Math.abs(game.hero.goal - game.hero.x) > .15 ? 17 : 4)) * .048;
    hero.bow.position.z = -.6 + recoil * .18;

    function animateMonster(view, x, z, walk, phase, hp, flash, moving) {
      view.root.position.set(x, 0, z);
      view.body.position.y = Math.abs(Math.sin(walk)) * .10;
      view.body.rotation.z = Math.sin(walk) * .065;
      for (let i = 0; i < 2; i++) {
        const stride = Math.sin(walk + i * Math.PI);
        view.legs[i].rotation.x = moving ? stride * .59 : 0;
        view.arms[i].rotation.x = moving ? -stride * .32 : Math.max(0, 1 - phase * 4) * -1.55;
      }
      view.bar.visible = hp < 1;
      view.fill.scale.x = Math.max(0, hp);
      view.fill.position.x = -(1 - hp) / 2;
      if (flash) view.chest.material = mat(0xe9ae86, 'light');
      else view.chest.material = mat(view.tint, 'metal');
    }

    for (let i = 0; i < previewEnemies.length; i++) {
      const view = previewEnemies[i];
      view.root.visible = title;
      if (title) animateMonster(view, [-3.7, 2.2, 4.05, -.3][i], -10 + i * 1.82 + Math.sin(clock + i) * .52,
        clock * 5.2 + i, 1, 1, false, true);
    }
    const present = new Set();
    for (const enemy of game.enemies) {
      present.add(enemy.id);
      if (!units.has(enemy.id)) units.set(enemy.id, monster(enemy.type));
      animateMonster(units.get(enemy.id), enemy.x, enemy.z, game.time * ENEMIES[enemy.type].speed * 3.5 + enemy.id,
        enemy.cooldown, enemy.hp / enemy.maxHp, enemy.flash > 0, enemy.z < FIELD.gate - (ENEMIES[enemy.type].reach ?? 0) - enemy.id % 3 * .29);
    }
    for (const [id, view] of units) {
      if (present.has(id)) continue;
      view.root.removeFromParent();
      units.delete(id);
    }
    for (const tower of game.towers) {
      if (!turrets.has(tower.side)) turrets.set(tower.side, turret(tower));
      const view = turrets.get(tower.side);
      const aim = game.target(tower, false);
      if (aim) view.pivot.rotation.y = Math.atan2(tower.x - aim.x, tower.z - aim.z);
    }
    let boltCount = 0;
    for (const bolt of game.bolts) {
      if (bolt.lead > 0) continue;
      if (!boltViews[boltCount]) boltViews.push(part(scene, 'gem', P.magic, 0, 1, 0, .097, .083, .62, 'light'));
      const mesh = boltViews[boltCount++];
      mesh.visible = true;
      mesh.material = mat(bolt.turret ? gold : P.magic, 'light');
      mesh.position.set(bolt.x, bolt.turret ? 1.34 : 1.06, bolt.z);
      mesh.rotation.y = Math.atan2(bolt.target.x - bolt.x, bolt.target.z - bolt.z);
    }
    for (let i = boltCount; i < boltViews.length; i++) boltViews[i].visible = false;
    if (!passive || game.phase !== 'paused') effects(game.events.splice(0));
    animateEffects(game.phase === 'paused' ? 0 : dt);
    gl.render(scene, camera);
  }

  resize();
  return {
    resize, render,
    worldAt(x, y) {
      ray.setFromCamera(new THREE.Vector2(x / width * 2 - 1, 1 - y / height * 2), camera);
      return ray.ray.intersectPlane(ground, hit) ? { x: hit.x, z: hit.z } : null;
    },
    stats: () => ({ drawCalls: gl.info.render.calls, triangles: gl.info.render.triangles })
  };
}

import * as THREE from '../vendor/three.module.min.js';
import { PALETTE, FLIGHT } from './config.js';
import { courseZ } from './game.js';

const vec = (x, y, z) => new THREE.Vector3(x, y, z);
const solid = (color, roughness = 0.6, metalness = 0) =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness });
const randomFrom = seed => () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
};
const put = (parent, geometry, material, x = 0, y = 0, z = 0) => {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
};

function radialTexture(stops) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 96;
  const context = canvas.getContext('2d');
  const gradient = context.createRadialGradient(48, 48, 0, 48, 48, 48);
  for (const [offset, color] of stops) gradient.addColorStop(offset, color);
  context.fillStyle = gradient;
  context.fillRect(0, 0, 96, 96);
  return new THREE.CanvasTexture(canvas);
}

function peak(parent, x, tip, z, radius, height, rand, glacier = false) {
  const positions = [], colors = [];
  const sides = 9;
  const bands = [0, 0.2, 0.47, 0.71, 0.88, 1];
  const angles = Array.from({ length: sides }, (_, i) => (i + rand() * 0.35) * Math.PI * 2 / sides);
  const ridges = angles.map(() => 0.64 + rand() * 0.45);
  const layers = bands.map((band, layer) => angles.map((angle, i) => {
    const width = radius * ridges[i] * (1 - band) ** 0.88;
    const variation = layer === 0 || layer === 5 ? 0 : (rand() - 0.5) * 0.15;
    return vec(Math.cos(angle) * width, (band + variation - 1) * height, Math.sin(angle) * width);
  }));
  function face(a, b, c, tone, shade) {
    positions.push(...a, ...b, ...c);
    const color = new THREE.Color(tone).multiplyScalar(shade);
    for (let i = 0; i < 3; i++) colors.push(color.r, color.g, color.b);
  }
  for (let row = 0; row < bands.length - 1; row++) {
    for (let i = 0; i < sides; i++) {
      const next = (i + 1) % sides;
      const a = layers[row][i], b = layers[row + 1][i];
      const c = layers[row][next], d = layers[row + 1][next];
      const shade = 0.72 + rand() * 0.26;
      const base = glacier ? PALETTE.ice : PALETTE.rock;
      const snowLine = glacier ? 2 : 2 + (ridges[i] > 0.88 ? 1 : 0);
      face(a, b, c, row >= snowLine ? PALETTE.snow : base, shade);
      if (row < bands.length - 2) face(b, d, c, row + (i % 2) >= snowLine ? PALETTE.snow : base, shade + 0.12);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  put(parent, geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.89 }), x, tip, z);
}

function makePilot(scene) {
  const rig = new THREE.Group();
  scene.add(rig);
  const body = new THREE.Group();
  rig.add(body);
  const ball = new THREE.SphereGeometry(1, 16, 12);
  const suit = solid(PALETTE.suit, 0.32);
  const navy = solid(PALETTE.ink, 0.38);
  const snow = solid(PALETTE.snow, 0.29);
  const glass = solid(0x274c72, 0.12, 0.45);
  const lime = solid(PALETTE.canopy, 0.4);
  const shape = (material, x, y, z, w, h, d) => {
    const mesh = put(body, ball, material, x, y, z);
    mesh.scale.set(w, h, d);
    return mesh;
  };
  const limb = (a, b, width, material) => {
    const from = vec(...a), to = vec(...b);
    const middle = from.clone().lerp(to, 0.5);
    const mesh = shape(material, ...middle, width, from.distanceTo(to) / 2 + width * 0.55, width);
    mesh.quaternion.setFromUnitVectors(vec(0, 1, 0), to.sub(from).normalize());
  };
  shape(suit, 0, 0.07, 0, 0.43, 0.66, 0.27);
  shape(navy, 0, 0.1, 0.26, 0.36, 0.49, 0.2);
  shape(lime, 0, 0.12, 0.44, 0.22, 0.25, 0.055);
  shape(snow, 0, 0.79, -0.015, 0.33, 0.34, 0.32);
  shape(glass, 0, 0.79, -0.22, 0.30, 0.19, 0.153);
  shape(suit, 0, 0.95, 0.042, 0.08, 0.16, 0.27);
  for (const sign of [-1, 1]) {
    limb([sign * 0.33, 0.45, 0], [sign * 0.76, 0.16, -0.02], 0.17, suit);
    limb([sign * 0.76, 0.16, -0.02], [sign * 1.06, 0.49, -0.09], 0.14, suit);
    shape(navy, sign * 1.05, 0.48, -0.09, 0.146, 0.17, 0.13);
    limb([sign * 0.23, -0.4, 0], [sign * 0.36, -0.91, -0.04], 0.195, navy);
    limb([sign * 0.36, -0.91, -0.04], [sign * 0.52, -1.30, 0.29], 0.16, suit);
    shape(navy, sign * 0.53, -1.35, 0.2, 0.17, 0.22, 0.23);
  }

  const chute = new THREE.Group();
  rig.add(chute);
  const fabric = (u, v) => {
    const arch = 1 - u * u;
    const rib = 0.11 * Math.abs(Math.sin((u + 1) * Math.PI * 6));
    return vec(u * 4.9, 3.1 + 1.28 * arch + Math.sin(v * Math.PI) * 0.64 + rib,
      (v - 0.5) * (2.4 + arch * 0.9) + 0.65 * u * u);
  };
  const fabricPositions = [], fabricColors = [], stitch = [], ropes = [];
  for (let panel = 0; panel < 12; panel++) {
    const u = -1 + panel / 6;
    const end = u + 1 / 6;
    for (let v = 0; v < 8; v++) {
      const front = v / 8, back = (v + 1) / 8;
      const tone = panel === 0 || panel === 11 || v === 7 ? PALETTE.ink
        : panel === 2 || panel === 9 ? PALETTE.snow : PALETTE.canopy;
      const color = new THREE.Color(tone).multiplyScalar(panel % 2 ? 0.75 : 0.96);
      for (let rib = 0; rib < 3; rib++) {
        const left = THREE.MathUtils.lerp(u, end, rib / 3);
        const right = THREE.MathUtils.lerp(u, end, (rib + 1) / 3);
        const a = fabric(left, front), b = fabric(right, front), c = fabric(left, back), d = fabric(right, back);
        fabricPositions.push(...a, ...c, ...b, ...b, ...c, ...d);
        for (let i = 0; i < 6; i++) fabricColors.push(color.r, color.g, color.b);
        if (!rib) stitch.push(a.x, a.y + 0.02, a.z, c.x, c.y + 0.02, c.z);
      }
    }
  }
  for (const sign of [-1, 1]) {
    for (const anchor of [0.25, 0.50, 0.75, 1]) {
      for (const depth of [0.08, 0.92]) ropes.push(...fabric(anchor * sign, depth), sign * 0.85, 0.45, 0);
    }
  }
  const canopy = new THREE.BufferGeometry();
  canopy.setAttribute('position', new THREE.Float32BufferAttribute(fabricPositions, 3));
  canopy.setAttribute('color', new THREE.Float32BufferAttribute(fabricColors, 3));
  canopy.computeVertexNormals();
  put(chute, canopy, new THREE.MeshStandardMaterial({
    vertexColors: true, side: THREE.DoubleSide, roughness: 0.46, metalness: 0.08,
  }));
  for (const [data, color, opacity] of [[stitch, PALETTE.ink, 0.28], [ropes, PALETTE.snow, 0.72]]) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(data, 3));
    chute.add(new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color, transparent: true, opacity })));
  }
  return { rig, body, chute };
}

function makeRing(parent, ring, stage, index) {
  const group = new THREE.Group();
  group.position.set(ring.x, ring.altitude, courseZ(stage, ring.altitude) + ring.z);
  group.rotation.x = -Math.atan(1 / FLIGHT.travel);
  parent.add(group);
  const radius = stage.radius;
  const light = new THREE.MeshStandardMaterial({
    color: PALETTE.ring, emissive: 0xff8618, emissiveIntensity: 1.1, metalness: 0.25, roughness: 0.28,
  });
  put(group, new THREE.TorusGeometry(radius, 0.21, 9, 52), light);
  const trim = solid(0x392f65, 0.3, 0.25);
  put(group, new THREE.TorusGeometry(radius + 0.37, 0.105, 6, 52), trim);
  const flare = new THREE.MeshBasicMaterial({
    color: PALETTE.ring, transparent: true, opacity: 0.2, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  put(group, new THREE.TorusGeometry(radius, 0.56, 6, 44), flare);
  const rotor = new THREE.Group();
  group.add(rotor);
  const tag = new THREE.BoxGeometry(0.34, 0.85, 0.32);
  for (let n = 0; n < 8; n++) {
    const angle = n * Math.PI / 4;
    put(rotor, tag, n % 2 ? trim : light, Math.cos(angle) * (radius + 0.39),
      Math.sin(angle) * (radius + 0.39)).rotation.z = angle - Math.PI / 2;
  }
  rotor.rotation.z = index;
  return { group, light, flare, rotor };
}

function makeLanding(parent, stage, rand) {
  const z = courseZ(stage, 0) + stage.pad[1];
  const pad = new THREE.Group();
  pad.position.set(stage.pad[0], 0, z);
  parent.add(pad);
  const radius = stage.landingRadius;
  const base = solid(PALETTE.target, 0.44, 0.18);
  const cream = solid(PALETTE.snow, 0.6);
  const lime = solid(PALETTE.canopy, 0.35);
  const terrain = new THREE.MeshStandardMaterial({
    color: 0xaac8e0, roughness: 0.96, transparent: true,
    alphaMap: radialTexture([[0, '#fff'], [0.20, '#fff'], [0.59, '#898989'], [1, '#000']]),
  });
  const floor = put(parent, new THREE.PlaneGeometry(730, 730), terrain, 0, -0.37, z);
  floor.rotation.x = -Math.PI / 2;
  floor.renderOrder = -2;
  put(pad, new THREE.CylinderGeometry(radius + 0.55, radius + 0.7, 0.38, 48), base, 0, -0.28, 0);
  for (const [fraction, material, y] of [[1, cream, -0.045], [0.76, base, -0.033], [0.53, cream, -0.021],
    [FLIGHT.bullseyeRatio, lime, -0.009]]) {
    put(pad, new THREE.CircleGeometry(radius * fraction, 48), material, 0, y, 0).rotation.x = -Math.PI / 2;
  }
  const shadowTexture = radialTexture([[0, '#132648aa'], [0.45, '#1326486a'], [1, '#13264800']]);
  shadowTexture.colorSpace = THREE.SRGBColorSpace;
  const shadow = put(parent, new THREE.PlaneGeometry(5, 5), new THREE.MeshBasicMaterial({
    map: shadowTexture, transparent: true, depthWrite: false, opacity: 0.7,
  }));
  shadow.rotation.x = -Math.PI / 2;
  const mast = new THREE.CylinderGeometry(0.085, 0.12, 2.7, 6);
  const flag = new THREE.PlaneGeometry(1.55, 0.78);
  const banner = new THREE.MeshBasicMaterial({ color: PALETTE.canopy, side: THREE.DoubleSide });
  for (const sign of [-1, 1]) {
    put(pad, mast, base, (radius + 1.35) * sign, 1.1, 0);
    put(pad, flag, banner, (radius + 2.08) * sign, 1.96, 0);
  }

  const pines = new THREE.InstancedMesh(new THREE.ConeGeometry(1, 1, 6), solid(0x526f8d), 120);
  const snow = new THREE.InstancedMesh(new THREE.ConeGeometry(0.76, 0.73, 6), cream, 120);
  const pose = new THREE.Object3D();
  for (let i = 0; i < 120; i++) {
    const sign = i % 2 ? 1 : -1;
    const tall = 3 + rand() * 7;
    pose.position.set(sign * (16 + rand() ** 1.4 * 83), tall * 0.27, z + 36 - rand() * 118);
    pose.scale.set(tall * 0.23, tall, tall * 0.23);
    pose.rotation.y = rand() * Math.PI;
    pose.updateMatrix();
    pines.setMatrixAt(i, pose.matrix);
    pose.position.y += tall * 0.18;
    pose.updateMatrix();
    snow.setMatrixAt(i, pose.matrix);
  }
  parent.add(pines, snow);
  return { pad, shadow };
}

export function createRenderer(canvas, effects) {
  const webgl = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  webgl.setClearColor(PALETTE.sky);
  webgl.outputColorSpace = THREE.SRGBColorSpace;
  webgl.toneMapping = THREE.ACESFilmicToneMapping;
  webgl.toneMappingExposure = 1.22;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(PALETTE.sky);
  new THREE.TextureLoader().load('./assets/bg.jpg', texture => {
    texture.colorSpace = THREE.SRGBColorSpace;
    scene.background = texture;
  });
  scene.fog = new THREE.FogExp2(PALETTE.fog, 0.0035);
  scene.add(new THREE.HemisphereLight(0xd8edff, 0x465985, 2.45));
  const sun = new THREE.DirectionalLight(PALETTE.light, 2.65);
  sun.position.set(-45, 73, -10);
  scene.add(sun);
  const rim = new THREE.DirectionalLight(0x92cbff, 1.2);
  rim.position.set(11, 14, 35);
  scene.add(rim);
  const camera = new THREE.PerspectiveCamera(53, 1, 0.1, 760);
  const { rig, body, chute } = makePilot(scene);
  const sparkMax = 320;
  const sparkGeo = new THREE.BufferGeometry();
  const sparkPositions = new Float32Array(sparkMax * 3);
  const sparkColors = new Float32Array(sparkMax * 3);
  sparkGeo.setAttribute('position', new THREE.BufferAttribute(sparkPositions, 3).setUsage(THREE.DynamicDrawUsage));
  sparkGeo.setAttribute('color', new THREE.BufferAttribute(sparkColors, 3).setUsage(THREE.DynamicDrawUsage));
  const sparks = new THREE.Points(sparkGeo, new THREE.PointsMaterial({
    size: 0.44, transparent: true, opacity: 0.92, vertexColors: true, depthWrite: false,
    map: radialTexture([[0, '#fff'], [0.32, '#fffd'], [0.65, '#fff6'], [1, '#fff0']]),
  }));
  sparks.frustumCulled = false;
  scene.add(sparks);
  const powder = [], bursts = [];
  const random = randomFrom(8236);
  for (let i = 0; i < 124; i++) {
    powder.push({ x: (random() - 0.5) * 46, y: (random() - 0.5) * 40, z: (random() - 0.8) * 56, speed: 6 + random() * 12 });
  }
  const notices = [];
  const look = vec(0, 0, 0);
  const project = vec(0, 0, 0);
  let world, skyline, rings, landing, lastStage, lastTick, lastPhase, shake = 0, clock = 0, width = 0, height = 0;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  function clearEffects() {
    bursts.length = 0;
    for (const notice of notices) notice.el.remove();
    notices.length = 0;
    shake = 0;
  }

  function build(stage) {
    if (world) {
      const geometries = new Set(), materials = new Set();
      world.traverse(item => {
        if (item.isInstancedMesh) item.dispose();
        if (item.geometry) geometries.add(item.geometry);
        if (item.material) materials.add(item.material);
      });
      for (const geometry of geometries) geometry.dispose();
      for (const material of materials) { material.map?.dispose(); material.alphaMap?.dispose(); material.dispose(); }
      scene.remove(world);
    }
    world = new THREE.Group();
    scene.add(world);
    const rand = randomFrom(stage.height * stage.speed);
    for (let step = 0; step < 15; step++) {
      const altitude = stage.height + 9 - step * 28;
      for (const side of [-1, 1]) {
        const offset = 43 + rand() * 25;
        peak(world, side * offset, altitude + rand() * 27, courseZ(stage, altitude) - 17 + rand() * 13,
          offset - 20, 89 + rand() * 55, rand);
        if (step > 6) continue;
        const distant = 118 + rand() * 83;
        peak(world, side * distant, altitude + 36 + rand() * 39, courseZ(stage, altitude) - 75 - rand() * 42,
          65 + rand() * 36, 148 + rand() * 55, rand);
      }
    }
    skyline = new THREE.Group();
    world.add(skyline);
    peak(skyline, -23, stage.height - 17, -78, 36, 99, rand);
    peak(skyline, 31, stage.height - 9, -93, 40, 115, rand);
    peak(skyline, -9, stage.height - 27, -136, 28, 83, rand);
    peak(skyline, 18, stage.height - 30, -124, 32, 96, rand);
    for (const p of stage.peaks) {
      const z = courseZ(stage, p.altitude) + p.z;
      peak(world, p.x, p.altitude, z, p.width, 23, rand, true);
      peak(world, p.x, p.altitude - 17, z + 2.5, p.width * 1.8, p.altitude - 16, rand, true);
    }
    rings = stage.rings.map((ring, i) => makeRing(world, ring, stage, i));
    landing = makeLanding(world, stage, rand);
    clearEffects();
  }

  function alert(label, subtitle, at) {
    const el = document.createElement('div');
    el.className = 'flight-pop';
    el.textContent = label;
    if (subtitle) {
      const small = document.createElement('small');
      small.textContent = subtitle;
      el.append(small);
    }
    effects.append(el);
    notices.push({ el, at, life: 1.05 });
  }

  function burst(at, color, count) {
    for (let i = 0; i < count; i++) {
      if (bursts.length >= 180) bursts.shift();
      bursts.push({
        at: at.clone().add(vec((random() - 0.5) * 3, (random() - 0.5) * 2, (random() - 0.5) * 2)),
        speed: vec((random() - 0.5) * 14, (random() - 0.18) * 9, (random() - 0.5) * 11),
        color: new THREE.Color(color), life: 0.4 + random() * 0.62,
      });
    }
  }

  function playEffects(events, state) {
    for (const event of events) {
      if (event.type === 'ring') {
        const { ring } = event;
        const point = vec(ring.x, ring.altitude, courseZ(state.stage, ring.altitude) + ring.z);
        burst(point, PALETTE.ring, 30);
        alert(`+${event.points}`, event.combo > 1 ? `${event.combo}× COMBO` : 'RING CLEARED', point);
        shake = 0.19;
      } else if (event.type === 'canopy') {
        alert('CHUTE OPEN', 'LINE UP THE PAD', rig.position.clone());
        burst(rig.position, PALETTE.snow, 32);
        shake = 0.27;
      } else if (event.type === 'loss' || event.type === 'win') {
        burst(rig.position, event.type === 'win' ? PALETTE.canopy : PALETTE.snow, 85);
        shake = event.type === 'win' ? 0.44 : 0.67;
      }
    }
  }

  function resize() {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    if (width && height) {
      webgl.setPixelRatio(Math.min(devicePixelRatio, 1.75));
      webgl.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    }
  }
  new ResizeObserver(resize).observe(canvas);
  resize();

  function draw(state, dt, events) {
    const { stage, phase, tick } = state;
    if (stage !== lastStage) { build(stage); lastStage = stage; }
    if (tick < lastTick || (phase === 'ready' && lastPhase !== phase)) clearEffects();
    lastTick = tick;
    lastPhase = phase;
    const title = phase === 'ready';
    skyline.visible = title;
    const elapsed = phase === 'paused' || (title && reduced) ? 0 : dt;
    clock += elapsed;
    const time = clock;
    const x = title ? Math.sin(time * 0.48) * 1.6 : state.x;
    const altitude = title ? stage.height - 15 + Math.sin(time * 0.85) * 0.55 : Math.max(1.55, state.altitude);
    const z = courseZ(stage, title ? altitude : state.altitude) + (title ? -2 : state.z);
    const chuteOpen = title || state.canopy;
    rig.position.set(x, altitude, z);
    rig.rotation.z = title ? Math.sin(time * 0.85) * 0.12 + 0.12 : -state.vx * 0.008;
    rig.rotation.y = title ? -0.36 : -state.vx * 0.009;
    rig.scale.setScalar(title ? 1.06 : 1);
    body.rotation.x = chuteOpen ? -0.08 : -0.73;
    chute.visible = chuteOpen && phase !== 'win';
    if (chuteOpen && !title) {
      chute.scale.lerp(vec(1, 1, 1), 1 - Math.exp(-10 * elapsed));
    } else {
      chute.scale.setScalar(title ? 1 : 0.06);
    }
    chute.rotation.z = Math.sin(time * 2.5) * 0.035 + rig.rotation.z * 0.25;
    rings.forEach(({ group, light, flare, rotor }, i) => {
      group.visible = !state.marks[i] && state.altitude - stage.rings[i].altitude < 155;
      light.emissiveIntensity = 1.05 + Math.sin(time * 5 + i) * 0.3;
      flare.opacity = 0.16 + Math.sin(time * 5 + i) * 0.05;
      rotor.rotation.z += elapsed * 0.35;
    });

    playEffects(events, state);
    shake = Math.max(0, shake - elapsed * 1.85);
    const tremor = reduced ? 0 : Math.sin(time * 150) * shake;
    if (title) {
      camera.position.set(x * 0.27 + 3.5, altitude + 13.4, z + 27);
      look.set(-1.6, altitude - 5.2, z - 12);
    } else if (chuteOpen) {
      camera.position.set(x * 0.72 + tremor, altitude + 10.9 + tremor, z + 19);
      look.set(x * 0.47, altitude - 9, z - 11);
    } else {
      camera.position.set(x * 0.67 + tremor, altitude + 6.8 + tremor, z + 14.8);
      look.set(x * 0.52, altitude - 14, z - 19);
    }
    camera.lookAt(look);
    camera.updateMatrixWorld();
    landing.shadow.visible = state.altitude < 24;
    landing.shadow.position.set(x, 0.016, z);
    landing.shadow.material.opacity = Math.max(0, (24 - state.altitude) / 24) * 0.8;

    let count = 0;
    function particle(x, y, z, r, g, b) {
      const offset = count++ * 3;
      sparkPositions.set([x, y, z], offset);
      sparkColors.set([r, g, b], offset);
    }
    const stream = title ? 1.1 : chuteOpen ? 2.2 : 6.4;
    for (const p of powder) {
      const flow = (p.y + time * (p.speed * 0.48 + stream)) % 48;
      particle(p.x, altitude + flow - 22, z + p.z, 0.75, 0.88, 1);
    }
    for (let i = bursts.length - 1; i >= 0; i--) {
      const p = bursts[i];
      p.life -= elapsed;
      if (p.life <= 0) { bursts.splice(i, 1); continue; }
      p.at.addScaledVector(p.speed, elapsed);
      const fade = Math.min(1, p.life * 2.1);
      particle(...p.at, p.color.r * fade, p.color.g * fade, p.color.b * fade);
    }
    sparkGeo.setDrawRange(0, count);
    sparkGeo.attributes.position.needsUpdate = true;
    sparkGeo.attributes.color.needsUpdate = true;

    for (let i = notices.length - 1; i >= 0; i--) {
      const notice = notices[i];
      notice.life -= elapsed;
      if (notice.life <= 0) { notice.el.remove(); notices.splice(i, 1); continue; }
      project.copy(notice.at).project(camera);
      const px = project.z > 1 || Math.abs(project.x) > 0.72 ? width * 0.67 : (0.5 + project.x * 0.5) * width;
      const py = (0.5 - project.y * 0.5) * height;
      notice.el.style.left = `${Math.max(65, Math.min(width - 65, px + 28))}px`;
      notice.el.style.top = `${Math.max(height * 0.25, Math.min(height * 0.58, py)) - (1.05 - notice.life) * 45}px`;
      notice.el.style.opacity = Math.min(1, notice.life * 3);
    }
    webgl.render(scene, camera);
  }

  return { draw };
}

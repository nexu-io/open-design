import * as THREE from '../vendor/three.module.min.js';
import { PALETTES, RUN, STAGES } from './config.js';

const VISIBLE = 108;
const TILE = 13;
const ORANGE = 0xf78d36;
const STRIPE = 0xb94f26;
const CREAM = 0xffe2aa;
const TEAL = 0x2b8e89;
const dandelion = 0xffd26c;
const materials = new Map();
const cube = new THREE.BoxGeometry(1, 1, 1);
const orb = new THREE.SphereGeometry(1, 20, 14);
const tube = new THREE.CylinderGeometry(1, 1, 1, 14);
const cone = new THREE.ConeGeometry(1, 1, 3);
const sparkle = new THREE.OctahedronGeometry(1);

function paint(color) {
  if (!materials.has(color)) {
    materials.set(color, new THREE.MeshPhongMaterial({ color, shininess: 32, specular: 0x38302b }));
  }
  return materials.get(color);
}

function piece(parent, shape, color, x, y, z, width, height, depth) {
  const mesh = new THREE.Mesh(shape, typeof color === 'number' ? paint(color) : color);
  mesh.position.set(x, y, z);
  mesh.scale.set(width, height, depth);
  parent.add(mesh);
  return mesh;
}

function group(parent, x = 0, y = 0, z = 0) {
  const node = new THREE.Group();
  node.position.set(x, y, z);
  parent.add(node);
  return node;
}

function makeCat(parent) {
  const root = group(parent);
  const body = group(root);
  piece(body, orb, ORANGE, 0, 0.85, 0.09, 0.59, 0.61, 0.81);
  piece(body, orb, CREAM, 0, 0.65, -0.25, 0.45, 0.4, 0.49);
  for (const side of [-1, 1]) {
    for (let index = 0; index < 3; index++) {
      const mark = piece(body, orb, STRIPE, side * (0.50 - index * 0.018), 1.10, -0.02 + 0.26 * index, 0.085, 0.16, 0.048);
      mark.rotation.z = side * -0.55;
    }
  }
  const head = group(body, 0, 1.42, -0.50);
  piece(head, orb, ORANGE, 0, 0, 0, 0.60, 0.54, 0.49);
  for (const side of [-1, 1]) {
    const ear = group(head, side * 0.37, 0.38, 0.04);
    ear.rotation.z = -side * 0.21;
    piece(ear, cone, ORANGE, 0, 0.12, 0, 0.27, 0.53, 0.23).rotation.y = Math.PI;
    piece(ear, cone, 0xf9ac8e, 0, 0.11, -0.12, 0.15, 0.31, 0.07).rotation.y = Math.PI;
    piece(head, orb, CREAM, side * 0.18, -0.14, -0.39, 0.27, 0.20, 0.15);
    piece(head, orb, 0x472529, side * 0.24, 0.07, -0.414, 0.102, 0.125, 0.065);
    piece(head, orb, 0xfff9dd, side * 0.24 - 0.025, 0.112, -0.467, 0.028, 0.035, 0.018);
    for (let index = 0; index < 3; index++) {
      piece(head, cube, CREAM, side * 0.49, -0.11 - index * 0.055, -0.414, 0.27, 0.014, 0.014).rotation.z = side * (0.18 - index * 0.19);
    }
  }
  piece(head, orb, 0x743243, 0, -0.09, -0.529, 0.10, 0.071, 0.038);
  piece(head, orb, STRIPE, 0, 0.31, -0.372, 0.043, 0.14, 0.027).rotation.x = 0.45;
  for (const side of [-1, 1]) {
    piece(head, orb, STRIPE, side * 0.118, 0.33, -0.343, 0.034, 0.095, 0.028).rotation.z = side * 0.20;
  }

  piece(body, orb, TEAL, 0, 1.13, -0.36, 0.47, 0.16, 0.47);
  piece(body, orb, dandelion, 0, 1.01, -0.81, 0.097, 0.106, 0.071);
  const legs = [];
  for (const z of [-0.40, 0.42]) {
    for (const x of [-0.32, 0.32]) {
      const leg = group(body, x, 0.53, z);
      piece(leg, orb, ORANGE, 0, -0.14, 0, 0.17, 0.26, 0.17);
      piece(leg, orb, CREAM, 0, -0.32, -0.081, 0.20, 0.13, 0.23);
      legs.push(leg);
    }
  }

  const tail = group(body, 0, 0.78, 0.63);
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.02, 0.18, 0.29),
    new THREE.Vector3(0.07, 0.49, 0.53), new THREE.Vector3(0.11, 0.8, 0.54),
    new THREE.Vector3(0.13, 0.95, 0.39),
  ]);
  for (let i = 0; i < 10; i++) {
    const point = curve.getPoint(i / 9);
    const radius = 0.158 - i * 0.005;
    piece(tail, orb, i % 3 === 1 || i === 9 ? STRIPE : ORANGE, point.x, point.y, point.z, radius, radius, radius);
  }
  return { root, body, head, legs, tail };
}

function makeFish(parent) {
  const model = group(parent);
  piece(model, orb, dandelion, 0, 0, 0, 0.35, 0.22, 0.12);
  piece(model, cone, 0xffac4e, -0.32, 0, 0, 0.21, 0.33, 0.11).rotation.z = -Math.PI / 2;
  for (const side of [-1, 1]) {
    piece(model, orb, 0x854337, 0.16, 0.049, side * 0.105, 0.043, 0.043, 0.024);
    piece(model, orb, 0xfff0a8, -0.015, 0.03, side * 0.10, 0.027, 0.112, 0.029).rotation.z = -0.28;
  }
  return model;
}

function makeHazard(parent, kind) {
  const model = group(parent);
  if (kind === 'hurdle') {
    piece(model, cube, 0xa64a36, 0, 0.28, 0, 1.84, 0.54, 0.66);
    piece(model, cube, 0xf5a36d, 0, 0.57, 0, 1.96, 0.12, 0.73);
    for (const x of [-0.64, 0, 0.64]) {
      piece(model, cube, CREAM, x, 0.31, 0.344, 0.16, 0.39, 0.045).rotation.z = -0.42;
    }
  } else if (kind === 'gate') {
    for (const side of [-1, 1]) {
      piece(model, cube, TEAL, side * 0.94, 0.98, 0, 0.16, 1.96, 0.27);
      piece(model, cube, 0x275468, side * 0.94, 0.12, 0, 0.36, 0.24, 0.48);
    }
    piece(model, cube, TEAL, 0, 1.54, 0, 2.04, 0.55, 0.27);
    piece(model, cube, 0x93d5b6, 0, 1.85, 0, 2.15, 0.12, 0.36);
    for (const x of [-0.58, 0, 0.58]) {
      for (const side of [-1, 1]) {
        piece(model, cube, CREAM, x + side * 0.073, 1.53, 0.15, 0.064, 0.24, 0.025).rotation.z = side * 0.85;
      }
    }
  } else {
    piece(model, cube, 0x994c5d, 0, 1.10, 0, 1.94, 2.2, 1.21);
    for (const y of [0.15, 1.1, 2.07]) {
      piece(model, cube, 0xeb9b84, 0, y, 0, 2.05, 0.23, 1.29);
    }
    piece(model, cube, 0xf8ba91, 0, 1.1, 0.637, 0.15, 1.94, 0.042).rotation.z = -0.55;
    piece(model, cube, 0xf8ba91, 0, 1.1, 0.638, 0.15, 1.94, 0.042).rotation.z = 0.55;
  }
  return model;
}

function makeBuilding(parent, x, z, height, depth, base, roof) {
  const width = 3.5;
  piece(parent, cube, base, x, height / 2 - 2.9, z, width, height, depth);
  piece(parent, cube, roof, x, height - 2.89, z, width + 0.25, 0.24, depth + 0.30);
  const inner = x - Math.sign(x) * width / 2;
  piece(parent, cube, roof, x, height - 3.22, z, width + 0.11, 0.08, depth + 0.12);
  for (const y of [0.1, 1.42]) {
    if (y + 3.45 > height) continue;
    for (const offset of [-depth * 0.25, depth * 0.25]) {
      piece(parent, cube, 0xffdcb0, inner, y, z + offset, 0.12, 0.83, 0.75);
      piece(parent, cube, 0x557d86, inner - Math.sign(x) * 0.067, y + 0.02, z + offset, 0.04, 0.63, 0.55);
      piece(parent, cube, 0xffdcb0, inner - Math.sign(x) * 0.104, y + 0.02, z + offset, 0.05, 0.05, 0.55);
    }
  }
}

function shrub(parent, x, z, height, pink) {
  piece(parent, tube, 0xc47055, x, height + 0.19, z, 0.37, 0.38, 0.37);
  piece(parent, tube, 0xffac73, x, height + 0.38, z, 0.43, 0.11, 0.43);
  piece(parent, orb, pink ? 0xe59a87 : 0x589f7b, x, height + 0.63, z, 0.46, 0.47, 0.43);
  piece(parent, orb, pink ? 0xffb48b : 0xa4c67e, x - 0.20, height + 0.78, z + 0.04, 0.28, 0.30, 0.27);
}

function makeTile(parent, palette, theme, index) {
  const tile = group(parent);
  const rooftop = theme === 'terrace' || theme === 'golden';
  piece(tile, cube, palette.floor, 0, -0.44, 0, 8.65, 0.86, TILE);
  for (const x of [-RUN.laneWidth / 2, RUN.laneWidth / 2]) {
    for (const z of [-4.8, -1.55, 1.7, 4.95]) piece(tile, cube, palette.seam, x, 0.003, z, 0.051, 0.027, rooftop ? 2.91 : 1.15);
  }
  if (rooftop) {
    for (const z of [-5.6, -2.8, 0, 2.8, 5.6]) {
      for (const x of [-RUN.laneWidth, 0, RUN.laneWidth]) {
        piece(tile, cube, index % 2 ? 0xd18a70 : palette.seam, x, 0.001, z, 2.43, 0.018, 0.027);
      }
    }
  }
  for (const side of [-1, 1]) {
    const x = side * 4.37;
    piece(tile, cube, palette.seam, x, 0.08, 0, 0.45, 0.20, TILE);
    if (rooftop) {
      piece(tile, cube, palette.floor, x, 0.34, 0, 0.24, 0.60, TILE);
      piece(tile, cube, palette.edge, x, 0.64, 0, 0.42, 0.13, TILE);
    }
    shrub(tile, side * 4.91, -3.2, rooftop ? 0.1 : 0, (index + side) % 3 === 0);
    if ((index + side) % 2 === 0 || !rooftop) {
      const color = palette.facades[(index + side + 4) % 4];
      makeBuilding(tile, side * (rooftop ? 7.4 : 6.9), -1, rooftop ? 4 + index % 3 : 7 + index % 2, 7.6, color, palette.edge);
      if (rooftop) {
        const x = side * 6.6;
        const y = 1.23 + index % 3;
        piece(tile, cube, 0xb87166, x, y + 0.40, -2.1, 0.68, 0.83, 0.70);
        piece(tile, cube, palette.edge, x, y + 0.84, -2.1, 0.87, 0.15, 0.87);
      } else {
        for (let strip = -2; strip <= 2; strip++) {
          const awning = piece(tile, cube, strip % 2 ? CREAM : 0xe67c61, side * 4.71, 1.58, -1 + strip * 0.43, 1.06, 0.10, 0.43);
          awning.rotation.z = side * 0.23;
        }
      }
    }
  }
  batchTile(tile);
  return tile;
}

const tilePaint = new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 32, specular: 0x38302b });

function batchTile(tile) {
  const count = tile.children.reduce((sum, mesh) => sum + mesh.geometry.index.count, 0);
  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const vector = new THREE.Vector3();
  const normalMatrix = new THREE.Matrix3();
  let offset = 0;
  // Bake repeated scenery into one draw per tile. Shared prop geometry stays editable above.
  for (const mesh of tile.children) {
    mesh.updateMatrix();
    normalMatrix.getNormalMatrix(mesh.matrix);
    const { index, attributes } = mesh.geometry;
    const { r, g, b } = mesh.material.color;
    for (const vertex of index.array) {
      vector.fromBufferAttribute(attributes.position, vertex).applyMatrix4(mesh.matrix).toArray(positions, offset);
      vector.fromBufferAttribute(attributes.normal, vertex).applyNormalMatrix(normalMatrix).toArray(normals, offset);
      colors[offset++] = r;
      colors[offset++] = g;
      colors[offset++] = b;
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  tile.clear();
  tile.add(new THREE.Mesh(geometry, tilePaint));
}

function instanceSkyline(scene) {
  const count = 120;
  const material = new THREE.MeshLambertMaterial({ color: 0xffffff });
  const buildings = new THREE.InstancedMesh(cube, material, count);
  const transform = new THREE.Object3D();
  const colors = [0xe4ac96, 0xd5c3a5, 0x90b9bb, 0xc4c6bc, 0xf3d8a8];
  for (let index = 0; index < count; index++) {
    const side = index % 2 ? -1 : 1;
    const slot = Math.floor(index / 2);
    const height = 3 + index * 17 % 12;
    transform.position.set(side * (11 + slot * 31 % 36), height * 0.5 - 5.5, -32 - slot * 11 % 115);
    transform.scale.set(3 + index % 5, height, 3 + index * 3 % 5);
    transform.updateMatrix();
    buildings.setMatrixAt(index, transform.matrix);
    buildings.setColorAt(index, new THREE.Color(colors[index % colors.length]));
  }
  scene.add(buildings);
}

function softShadow(parent) {
  const art = document.createElement('canvas');
  art.width = art.height = 64;
  const ctx = art.getContext('2d');
  const shade = ctx.createRadialGradient(32, 32, 5, 32, 32, 31);
  shade.addColorStop(0, 'rgba(45,22,34,.66)');
  shade.addColorStop(1, 'rgba(45,22,34,0)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, 64, 64);
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({
    map: new THREE.CanvasTexture(art), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2,
  }));
  plane.rotation.x = -Math.PI / 2;
  parent.add(plane);
  return plane;
}

export function createRenderer(canvas, effects) {
  const webgl = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
  webgl.setClearColor(0xb6d9dd);
  webgl.outputColorSpace = THREE.SRGBColorSpace;
  webgl.toneMapping = THREE.ACESFilmicToneMapping;
  webgl.toneMappingExposure = 1.10;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xb6d9dd);
  const backdrop = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial({
    depthTest: false,
    depthWrite: false,
    fog: false,
  }));
  backdrop.position.z = -1;
  backdrop.renderOrder = -1000;
  backdrop.frustumCulled = false;
  backdrop.visible = false;
  const sky = new THREE.TextureLoader().load('./assets/bg.jpg', texture => {
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.repeat.y = 0.53;
    texture.offset.y = 0.44;
    scene.background = texture;
    backdrop.material.map = texture;
    backdrop.material.needsUpdate = true;
    backdrop.visible = true;
  });
  scene.fog = new THREE.FogExp2(PALETTES.terrace.fog, 0.016);
  scene.add(new THREE.HemisphereLight(0xfff6db, 0x9691a2, 1.6));
  const sunlight = new THREE.DirectionalLight(0xffdfaf, 2.14);
  sunlight.position.set(-6, 10, 5);
  scene.add(sunlight);
  const rim = new THREE.DirectionalLight(0xb9e9ff, 0.95);
  rim.position.set(4, 5, -7);
  scene.add(rim);
  instanceSkyline(scene);

  const camera = new THREE.PerspectiveCamera(54, 16 / 9, 0.1, 170);
  camera.add(backdrop);
  scene.add(camera);
  const cat = makeCat(scene);
  const catShade = softShadow(scene);
  const road = group(scene);
  const runway = group(scene);
  const finish = group(scene);
  for (const x of [-4.02, 4.02]) {
    piece(finish, cube, TEAL, x, 1.57, 0, 0.24, 3.14, 0.32);
    piece(finish, orb, dandelion, x, 3.63, 0, 0.15, 0.15, 0.15);
  }
  for (let i = 0; i < 16; i++) {
    piece(finish, cube, i % 2 ? TEAL : CREAM, i * 0.52 - 3.9, 3.21, 0, 0.53, 0.48, 0.19);
    piece(finish, cube, i % 2 ? CREAM : TEAL, i * 0.52 - 3.9, 2.96, 0, 0.53, 0.25, 0.19);
  }

  const worlds = new Map();
  const pools = { fish: [], hurdle: [], gate: [], crate: [] };
  const props = new Map();
  const particles = Array.from({ length: 65 }, () => {
    const mesh = piece(scene, sparkle, dandelion, 0, 0, 0, 1, 1, 1);
    mesh.visible = false;
    return { mesh, life: 0 };
  });
  const popups = [];
  const projected = new THREE.Vector3();
  let liveState;
  let time = 0;
  let shake = 0;
  let dustClock = 0;
  let aspect = 16 / 9;
  let viewportWidth = 0;
  let viewportHeight = 0;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  function clearEffects() {
    for (const particle of particles) {
      particle.life = 0;
      particle.mesh.visible = false;
    }
    for (const popup of popups) popup.node.remove();
    popups.length = 0;
    shake = 0;
  }

  function burst(x, y, z, color, count, force) {
    for (let index = 0; index < count; index++) {
      const particle = particles.find(candidate => candidate.life <= 0);
      if (!particle) break;
      const angle = Math.random() * Math.PI * 2;
      particle.life = 0.33 + Math.random() * 0.28;
      particle.vx = Math.cos(angle) * force * (0.5 + Math.random());
      particle.vz = Math.sin(angle) * force;
      particle.vy = (0.4 + Math.random()) * force;
      particle.size = 0.04 + Math.random() * 0.09;
      particle.mesh.material = paint(color);
      particle.mesh.position.set(x, y, z);
      particle.mesh.visible = true;
    }
  }

  function feedback(type, state, points) {
    if (type === 'start') {
      clearEffects();
      return;
    }
    if (type === 'hit') {
      shake = reduced ? 0 : 0.36;
      burst(state.x, 0.8, 0, 0xff897e, 15, 4);
    }
    if (type === 'slide') burst(state.x, 0.16, 0.65, 0xe9c4a2, 9, 1.7);
    if (type === 'jump') burst(state.x, 0.08, 0.50, 0xffddaa, 6, 1.5);
    if (type === 'win') burst(state.x, 1.3, -0.5, dandelion, 26, 5);
    if (type === 'fish' || type === 'dodge') {
      burst(state.x, 0.85 + state.y, 0, type === 'fish' ? dandelion : 0xa9f0cd, 10, 3);
      const node = document.createElement('div');
      node.className = 'popup';
      node.textContent = type === 'dodge' ? '+25  Clean dodge' : state.combo > 1 ? '+' + points + '  /  ' + state.combo + '× streak' : '+' + points;
      effects.append(node);
      popups.push({ node, x: state.x, y: 1.95 + state.y, life: 0.85 });
    }
  }

  function syncItems(items, distance) {
    const shown = new Set(items);
    for (const [item, node] of props) {
      if (!item.spent && item.z >= distance - 10 && shown.has(item)) continue;
      node.visible = false;
      pools[item.kind].push(node);
      props.delete(item);
    }
    for (const item of items) {
      const position = distance - item.z;
      if (item.spent || position < -VISIBLE || position > 10) continue;
      if (!props.has(item)) {
        const node = pools[item.kind].pop() ?? (item.kind === 'fish' ? makeFish(runway) : makeHazard(runway, item.kind));
        node.visible = true;
        props.set(item, node);
      }
      const node = props.get(item);
      const fish = item.kind === 'fish';
      node.position.set(item.x, fish ? 0.78 + Math.sin(4.5 * time + item.z * 0.2) * 0.12 : 0, position);
      if (fish) node.rotation.y = Math.sin(time * 2.3 + item.z) * 0.68;
    }
  }

  function render(state, dt) {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (width !== viewportWidth || height !== viewportHeight) {
      viewportWidth = width;
      viewportHeight = height;
      aspect = width / Math.max(1, height);
      webgl.setPixelRatio(Math.min(devicePixelRatio, 1.6));
      webgl.setSize(width, height, false);
      camera.aspect = aspect;
      camera.fov = aspect < 1.2 ? 61 : 50;
      camera.updateProjectionMatrix();
      const halfHeight = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
      backdrop.scale.set(halfHeight * aspect, halfHeight, 1);
      sky.repeat.x = Math.min(1, aspect * 0.66);
      sky.offset.x = (1 - sky.repeat.x) / 2;
    }
    if (liveState !== state) {
      clearEffects();
      liveState = state;
    }
    if (state.phase !== 'paused') time += dt;
    const intro = state.phase === 'title';
    const isRunning = state.phase === 'playing';
    const distance = intro ? Math.sin(time * 0.6) * 0.7 : state.distance;
    const theme = state.endless ? 'market' : STAGES[state.selection].theme;
    if (!worlds.has(theme)) {
      const layout = group(road);
      const tiles = Array.from({ length: 11 }, (_, index) => makeTile(layout, PALETTES[theme], theme, index));
      worlds.set(theme, { layout, tiles });
    }
    for (const [name, world] of worlds) world.layout.visible = name === theme;
    scene.fog.color.set(PALETTES[theme].fog);
    worlds.get(theme).tiles.forEach((tile, index) => {
      const span = TILE * 11;
      tile.position.z = ((distance + index * TILE) % span + span) % span - span + 25;
    });
    finish.visible = !intro && Number.isFinite(state.finish) && state.finish - distance < VISIBLE;
    if (finish.visible) finish.position.z = distance - state.finish;
    syncItems(state.items, distance);

    const cycle = time * 16;
    const sliding = state.slide > 0;
    const poseX = intro && aspect >= 1.15 ? 0.72 : state.x;
    const poseZ = intro ? 1.65 : 0;
    const stride = isRunning && !state.jump && !sliding ? 1 : 0;
    cat.root.position.set(poseX, state.y + (intro ? Math.sin(time * 4) * 0.026 : 0), poseZ);
    cat.root.scale.setScalar(intro ? 1.19 : 1);
    cat.root.rotation.y = intro ? 2.85 + Math.sin(time) * 0.13 : (state.x - (state.lane - 1) * RUN.laneWidth) * 0.15;
    cat.body.position.y = stride * Math.abs(Math.sin(cycle)) * 0.105;
    cat.body.scale.set(sliding ? 1.13 : 1, sliding ? 0.47 : 1, sliding ? 1.20 : 1);
    cat.head.rotation.x = intro ? Math.sin(time * 2.4) * 0.05 : state.jump ? -0.13 : 0;
    cat.tail.rotation.z = Math.sin(time * (intro ? 3 : 8)) * 0.34;
    cat.tail.rotation.x = sliding ? 0.78 : 0;
    cat.legs.forEach((leg, i) => { leg.rotation.x = (i === 0 || i === 3 ? 1 : -1) * Math.sin(cycle) * 0.66 * stride; });
    cat.root.visible = !(state.grace > 0 && isRunning && !reduced && Math.floor(time * 21) % 3 === 0);
    catShade.position.set(poseX, 0.02, poseZ);
    catShade.scale.set(2.6 + state.y, 2.45 + state.y, 1);
    catShade.material.opacity = 1 - state.y * 0.26;

    shake = Math.max(0, shake - dt);
    const tremor = shake * Math.sin(time * 96) * 0.43;
    if (intro) {
      const wide = aspect >= 1.15;
      camera.position.set(wide ? -4.1 : 0.2, wide ? 3.45 : 4.6, wide ? 7.1 : 8);
      camera.lookAt(wide ? -0.78 - (aspect - 1.15) * 0.57 : 0, wide ? 1.41 : -3.80, -1.75);
    } else {
      camera.position.set(state.x * 0.25 + tremor, 4.9 + state.y * 0.15, aspect < 1.2 ? 10.8 : 7.3);
      camera.lookAt(state.x * 0.15, 0.8 + state.y * 0.10, -5.8);
    }
    camera.updateMatrixWorld();

    const motionDt = state.phase === 'paused' ? 0 : dt;
    dustClock -= motionDt;
    if (stride && dustClock <= 0) {
      dustClock = 0.095;
      burst(state.x + (Math.random() - 0.5) * 0.55, 0.07, 0.65, 0xeec5a0, 1, 0.82);
    }
    for (const particle of particles) {
      if (particle.life <= 0) continue;
      particle.life -= motionDt;
      particle.mesh.visible = particle.life > 0;
      particle.vy -= motionDt * 8;
      particle.mesh.position.x += particle.vx * motionDt;
      particle.mesh.position.y += particle.vy * motionDt;
      particle.mesh.position.z += particle.vz * motionDt;
      particle.mesh.rotation.x += motionDt * 4;
      particle.mesh.scale.setScalar(Math.max(0, Math.min(particle.life * 4, 1)) * particle.size);
    }
    for (let i = popups.length - 1; i >= 0; i--) {
      const popup = popups[i];
      popup.life -= motionDt;
      if (popup.life <= 0) {
        popup.node.remove();
        popups.splice(i, 1);
        continue;
      }
      projected.set(popup.x, popup.y + (0.85 - popup.life) * 1.4, -0.25).project(camera);
      popup.node.style.left = (projected.x + 1) * 50 + '%';
      popup.node.style.top = (1 - projected.y) * 50 + '%';
      popup.node.style.opacity = Math.min(1, popup.life * 5);
    }

    // Draw the scene's texture through the basic material path. The built-in
    // BackgroundMaterial can fail to link on some SwiftShader builds.
    const background = scene.background;
    if (background.isTexture) scene.background = null;
    try {
      webgl.render(scene, camera);
    } finally {
      scene.background = background;
    }
  }

  return { render, feedback };
}

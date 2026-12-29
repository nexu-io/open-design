import * as THREE from '../vendor/three.module.min.js';
import { ARENA, FOES, PALETTES } from './config.js';

const TAU = Math.PI * 2;
const Y = new THREE.Vector3(0, 1, 0);
const dummy = new THREE.Object3D();
const point = new THREE.Vector3();

function stoneGeometry() {
  const outline = new THREE.Shape();
  outline.moveTo(-0.44, -0.44);
  outline.lineTo(0.44, -0.44);
  outline.lineTo(0.44, 0.44);
  outline.lineTo(-0.44, 0.44);
  outline.closePath();
  const shape = new THREE.ExtrudeGeometry(outline, { depth: 0.88, bevelEnabled: true, bevelSize: 0.06, bevelThickness: 0.06, bevelSegments: 1 });
  return shape.translate(0, 0, -0.44);
}

const GEO = {
  box: new THREE.BoxGeometry(),
  stone: stoneGeometry(),
  ball: new THREE.SphereGeometry(1, 14, 10),
  gem: new THREE.OctahedronGeometry(1),
  cone: new THREE.ConeGeometry(1, 1, 7),
  tube: new THREE.CylinderGeometry(1, 1, 1, 8),
  ring: new THREE.TorusGeometry(1, 0.04, 6, 32),
  flat: new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2),
};

const material = (color, roughness = 0.52, metalness = 0.06) =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness });
const light = (color) => new THREE.MeshBasicMaterial({ color });
const M = {
  leather: material(0x302434),
  cream: material(0xffd3a0),
  cyan: material(0x168996, 0.38, 0.24),
  teal: material(0x144457),
  cyanLight: light(0x8efff2),
  gold: material(0xffbf68, 0.32, 0.55),
  warm: light(0xffcd87),
  white: light(0xfff1c5),
  orange: light(0xff873e),
  red: light(0xff554b),
  dark: material(0x242138),
  bone: material(0xe9d4ad),
  eye: light(0xffa989),
  green: material(0x66c35a, 0.28),
  greenDark: material(0x2e773f, 0.32),
  greenLight: light(0xe1ffae),
  golem: material(0x6471a7, 0.37, 0.24),
  amethyst: light(0xb6adff),
  boss: material(0x644858, 0.39, 0.36),
  ruby: light(0xff7a88),
};

function mesh(parent, geo, mat, x, y, z, sx = 1, sy = 1, sz = 1) {
  const model = new THREE.Mesh(geo, mat);
  model.position.set(x, y, z);
  model.scale.set(sx, sy, sz);
  parent.add(model);
  return model;
}

function bar(parent, mat, from, to, thickness, geometry = GEO.tube) {
  const offset = new THREE.Vector3(...to).sub(new THREE.Vector3(...from));
  const model = mesh(parent, geometry, mat, ...from, thickness, offset.length(), thickness);
  model.position.addScaledVector(offset, 0.5);
  model.quaternion.setFromUnitVectors(Y, offset.normalize());
  return model;
}

function group(parent, x = 0, y = 0, z = 0) {
  const node = new THREE.Group();
  node.position.set(x, y, z);
  parent.add(node);
  return node;
}

function canvasTexture(size, paint) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  paint(canvas.getContext('2d'), size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function backgroundFallback() {
  return canvasTexture(128, (ctx, size) => {
    const gradient = ctx.createLinearGradient(0, 0, 0, size);
    gradient.addColorStop(0, '#211931');
    gradient.addColorStop(0.52, '#ad6b55');
    gradient.addColorStop(0.74, '#55374a');
    gradient.addColorStop(1, '#1b1728');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size, size);
  });
}

function shadowMaterial() {
  const map = canvasTexture(48, (ctx, size) => {
    const half = size / 2;
    const gradient = ctx.createRadialGradient(half, half, 1, half, half, half);
    gradient.addColorStop(0, 'rgba(13,9,25,.78)');
    gradient.addColorStop(0.56, 'rgba(13,9,25,.43)');
    gradient.addColorStop(1, 'rgba(13,9,25,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size, size);
  });
  return new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 });
}

function batchStatic(group, target) {
  const batches = new Map();
  group.updateMatrixWorld(true);
  group.traverse((object) => {
    if (!object.isMesh) return;
    const key = object.geometry.id + '/' + object.material.id;
    if (!batches.has(key)) batches.set(key, []);
    batches.get(key).push(object);
  });
  for (const entries of batches.values()) {
    const { geometry, material } = entries[0];
    const batch = new THREE.InstancedMesh(geometry, material, entries.length);
    entries.forEach((model, index) => batch.setMatrixAt(index, model.matrixWorld));
    target.add(batch);
  }
}

function buildRoom(target, stage) {
  const palette = PALETTES[stage.palette];
  const stone = material(palette.stone, 0.9);
  const trim = material(palette.trim, 0.72, 0.18);
  const shadow = material(palette.shadow, 0.86);
  const gold = material(new THREE.Color(palette.rune).lerp(new THREE.Color(0x594057), 0.43), 0.45, 0.45);
  const rune = light(palette.rune);
  const tiles = [-0.025, -0.012, 0, 0.012, 0.024].map((delta) => material(
    new THREE.Color(palette.stone).offsetHSL(0, 0, delta), 0.85,
  ));
  const architecture = new THREE.Group();
  const width = ARENA.halfWidth;
  const depth = ARENA.halfDepth;

  mesh(architecture, GEO.stone, shadow, 0, -0.82, 0, 12.9, 1.45, 17.8);
  mesh(architecture, GEO.stone, stone, 0, -0.30, 0, 12.25, 0.4, 16.9);
  mesh(architecture, GEO.stone, trim, 0, -0.76, 0, 13.0, 0.12, 17.9);

  for (let j = 0; j < 16; j++) {
    for (let i = 0; i < 11; i++) {
      const x = (i - 5) * 1.04;
      const z = (j - 7.5) * 1.02;
      const tint = (i * 11 + j * 23 + i * j * 3) % tiles.length;
      mesh(architecture, GEO.stone, tiles[tint], x, -0.075, z, 1.021, 0.15, 1.0);
      if ((i === 1 || i === 9) && j % 3 === 1) {
        mesh(architecture, GEO.box, gold, x, 0.006, z, 0.58, 0.018, 0.58).rotation.y = Math.PI / 4;
        mesh(architecture, GEO.box, shadow, x, 0.02, z, 0.46, 0.012, 0.46).rotation.y = Math.PI / 4;
        mesh(architecture, GEO.box, rune, x, 0.031, z, 0.14, 0.012, 0.14).rotation.y = Math.PI / 4;
      }
    }
  }
  for (const side of [-1, 1]) {
    const x = side * (width + 0.31);
    mesh(architecture, GEO.stone, shadow, x, 0.15, 0, 0.56, 0.5, 16.8);
    mesh(architecture, GEO.box, gold, side * (width - 0.06), 0.018, 0, 0.035, 0.02, 16.05);
    for (let i = 0; i < 13; i++) {
      const z = (i - 6) * 1.28;
      mesh(architecture, GEO.stone, i % 3 ? stone : trim, x, 0.4, z, 0.52, 0.46, 1.25);
      if (i % 3 === 0) mesh(architecture, GEO.stone, trim, x, 0.67, z, 0.52, 0.21, 0.62);
    }
    for (let i = 0; i < 5; i++) {
      const edge = side * (2.05 + i * 0.88);
      mesh(architecture, GEO.stone, stone, edge, 0.5, -depth, 0.84, 1.13, 0.7);
      mesh(architecture, GEO.stone, trim, edge, 1.08, -depth, 0.89, 0.2, 0.8);
    }
  }

  for (let i = 0; i < 24; i++) {
    const a = i * TAU / 24;
    const x = Math.sin(a) * 2.23;
    const z = Math.cos(a) * 2.23 + 0.6;
    mesh(architecture, GEO.box, i % 6 === 0 ? rune : gold, x, 0.018, z, i % 6 === 0 ? 0.13 : 0.34, 0.014, 0.036).rotation.y = -a;
  }
  mesh(architecture, GEO.box, gold, 0, 0.019, 0.6, 1.04, 0.018, 1.04).rotation.y = Math.PI / 4;
  mesh(architecture, GEO.box, shadow, 0, 0.031, 0.6, 0.93, 0.012, 0.93).rotation.y = Math.PI / 4;
  mesh(architecture, GEO.box, rune, 0, 0.041, 0.6, 0.28, 0.014, 0.28).rotation.y = Math.PI / 4;

  const torches = [];
  const addPillar = (x, z, scale) => {
    mesh(architecture, GEO.stone, shadow, x, 0.13 * scale, z, 1.19 * scale, 0.26 * scale, 1.19 * scale);
    mesh(architecture, GEO.stone, trim, x, 0.31 * scale, z, 1.01 * scale, 0.18 * scale, 1.01 * scale);
    mesh(architecture, GEO.stone, stone, x, 0.94 * scale, z, 0.81 * scale, 1.22 * scale, 0.81 * scale);
    mesh(architecture, GEO.stone, trim, x, 1.51 * scale, z, 0.96 * scale, 0.17 * scale, 0.96 * scale);
    mesh(architecture, GEO.stone, gold, x, 1.66 * scale, z, 0.88 * scale, 0.14 * scale, 0.88 * scale);
    mesh(architecture, GEO.box, rune, x, 1.01 * scale, z + 0.41 * scale, 0.15 * scale, 0.26 * scale, 0.028).rotation.z = Math.PI / 4;
    const torch = group(target, x, 1.94 * scale, z);
    mesh(torch, GEO.gem, rune, 0, 0, 0, 0.17 * scale, 0.34 * scale, 0.17 * scale);
    mesh(torch, GEO.gem, M.white, 0, 0.03, 0, 0.095 * scale, 0.22 * scale, 0.095 * scale);
    torches.push(torch);
  };
  stage.pillars.forEach(([x, z]) => addPillar(x, z, 1));
  [[-5.95, -7.7], [5.95, -7.7], [-5.95, 7.45], [5.95, 7.45]].forEach(([x, z]) => addPillar(x, z, 1.15));

  const gateZ = -8.22;
  mesh(architecture, GEO.stone, shadow, 0, 0.11, gateZ, 3.44, 0.25, 1.34);
  mesh(architecture, GEO.stone, gold, 0, 0.24, gateZ + 0.25, 2.9, 0.13, 0.69);
  for (const side of [-1, 1]) {
    const x = side * 1.43;
    mesh(architecture, GEO.stone, shadow, x, 1.23, gateZ, 0.7, 2.6, 0.86);
    for (let i = 0; i < 4; i++) mesh(architecture, GEO.stone, i % 2 ? stone : trim, x, 0.32 + i * 0.51, gateZ + 0.22, 0.67, 0.48, 0.67);
    mesh(architecture, GEO.box, rune, x - side * 0.22, 1.1, gateZ + 0.55, 0.057, 1.38, 0.052);
  }
  for (let i = 0; i <= 8; i++) {
    const a = i * Math.PI / 8;
    const x = Math.cos(a) * 1.43;
    const y = 2.23 + Math.sin(a) * 1.18;
    mesh(architecture, GEO.stone, i % 2 ? stone : trim, x, y, gateZ + 0.13, 0.64, 0.58, 0.81).rotation.z = a;
    mesh(architecture, GEO.box, gold, x * 0.86, y - Math.sin(a) * 0.18, gateZ + 0.55, 0.055, 0.34, 0.048).rotation.z = a;
  }
  mesh(architecture, GEO.gem, rune, 0, 3.51, gateZ + 0.59, 0.21, 0.31, 0.12);
  const portal = group(target, 0, 0, gateZ);
  const portalMat = new THREE.MeshBasicMaterial({ color: palette.rune, transparent: true, opacity: 0.14, depthWrite: false, side: THREE.DoubleSide });
  const opening = new THREE.Shape();
  opening.moveTo(-1.06, 0.28);
  opening.lineTo(1.06, 0.28);
  opening.lineTo(1.06, 2.2);
  opening.absellipse(0, 2.2, 1.06, 0.83, 0, Math.PI, false);
  opening.closePath();
  const portalGeo = new THREE.ShapeGeometry(opening, 12);
  mesh(portal, portalGeo, portalMat, 0, 0, 0.28);
  const bars = group(portal);
  for (let i = -2; i <= 2; i++) {
    mesh(bars, GEO.stone, shadow, i * 0.37, 1.56, 0.47, 0.11, 2.58 - Math.abs(i) * 0.17, 0.12);
  }
  mesh(bars, GEO.box, gold, 0, 1.15, 0.55, 1.86, 0.09, 0.09);
  mesh(bars, GEO.gem, rune, 0, 1.25, 0.6, 0.15, 0.21, 0.1);

  batchStatic(architecture, target);
  return { torches, portalMat, bars, materials: [stone, trim, shadow, gold, rune, portalMat, ...tiles], geometry: portalGeo };
}

function addBow(parent, x, y, z, mat, stringMat) {
  const bow = group(parent, x, y, z);
  const points = [[0, -0.46, 0], [0, -0.24, 0.15], [0, 0, 0.23], [0, 0.24, 0.15], [0, 0.46, 0]];
  for (let i = 1; i < points.length; i++) bar(bow, mat, points[i - 1], points[i], 0.046);
  bar(bow, stringMat, points[0], points.at(-1), 0.012);
  mesh(bow, GEO.gem, stringMat, 0, 0, 0.24, 0.055, 0.115, 0.055);
  return bow;
}

function makeArcher(parent) {
  const rig = group(parent);
  const left = group(rig, -0.15, 0.37, 0);
  const right = group(rig, 0.15, 0.37, 0);
  for (const leg of [left, right]) {
    mesh(leg, GEO.stone, M.leather, 0, -0.14, 0, 0.20, 0.35, 0.21);
    mesh(leg, GEO.stone, M.gold, 0, -0.29, 0.063, 0.2, 0.14, 0.32);
  }
  mesh(rig, GEO.stone, M.teal, 0, 0.62, 0, 0.56, 0.55, 0.35);
  mesh(rig, GEO.stone, M.gold, 0, 0.46, 0.013, 0.52, 0.078, 0.37);
  mesh(rig, GEO.gem, M.cyanLight, 0, 0.68, 0.197, 0.1, 0.13, 0.04);
  mesh(rig, GEO.ball, M.cyan, 0, 1.03, -0.033, 0.325, 0.33, 0.30);
  mesh(rig, GEO.cone, M.teal, 0, 1.26, -0.15, 0.225, 0.34, 0.22).rotation.x = -0.39;
  mesh(rig, GEO.ball, M.cream, 0, 0.99, 0.149, 0.197, 0.172, 0.16);
  for (const side of [-1, 1]) {
    mesh(rig, GEO.box, M.teal, side * 0.071, 1.005, 0.297, 0.053, 0.028, 0.02);
    mesh(rig, GEO.gem, M.gold, side * 0.285, 0.77, 0, 0.16, 0.135, 0.20);
    bar(rig, M.cyan, [side * 0.29, 0.7, 0], [side * 0.36, 0.62, 0.32], 0.085);
    mesh(rig, GEO.ball, M.cream, side * 0.36, 0.61, 0.34, 0.084, 0.085, 0.09);
  }
  const cape = mesh(rig, GEO.stone, M.cyan, 0, 0.54, -0.23, 0.49, 0.61, 0.049);
  cape.rotation.x = 0.24;
  bar(rig, M.gold, [-0.15, 0.55, -0.27], [0.17, 1, -0.24], 0.05);
  const bow = addBow(rig, 0.34, 0.68, 0.41, M.gold, M.cyanLight);
  return { rig, left, right, cape, bow };
}

function makeFoe(parent, type) {
  const rig = group(parent);
  if (type === 'slime') {
    const body = mesh(rig, GEO.ball, M.green, 0, 0.43, 0, 0.57, 0.52, 0.52);
    mesh(rig, GEO.ball, M.greenDark, 0, 0.24, -0.1, 0.59, 0.25, 0.51);
    mesh(rig, GEO.gem, M.greenLight, 0, 0.79, 0.035, 0.16, 0.26, 0.14);
    for (const side of [-1, 1]) {
      mesh(rig, GEO.ball, M.dark, side * 0.175, 0.52, 0.437, 0.087, 0.115, 0.06);
      mesh(rig, GEO.gem, M.greenLight, side * 0.171, 0.53, 0.483, 0.039, 0.051, 0.026);
    }
    return { rig, body, height: 1.27 };
  }
  if (type === 'skeleton') {
    for (const side of [-1, 1]) {
      bar(rig, M.bone, [side * 0.12, 0.58, 0], [side * 0.23, 0.15, 0.03], 0.064);
      mesh(rig, GEO.stone, M.gold, side * 0.23, 0.11, 0.1, 0.17, 0.14, 0.29);
      bar(rig, M.bone, [side * 0.24, 0.92, 0], [side * 0.35, 0.73, 0.3], 0.066);
    }
    mesh(rig, GEO.stone, M.leather, 0, 0.65, 0, 0.36, 0.43, 0.23);
    for (let i = 0; i < 3; i++) mesh(rig, GEO.stone, M.bone, 0, 0.7 + i * 0.085, 0.11, 0.38 - i * 0.016, 0.056, 0.18);
    mesh(rig, GEO.stone, M.bone, 0, 1.17, 0.017, 0.43, 0.42, 0.37);
    mesh(rig, GEO.stone, M.bone, 0, 0.99, 0.075, 0.29, 0.13, 0.28);
    for (const side of [-1, 1]) {
      mesh(rig, GEO.stone, M.dark, side * 0.10, 1.18, 0.203, 0.116, 0.1, 0.035);
      mesh(rig, GEO.box, M.eye, side * 0.10, 1.176, 0.226, 0.047, 0.032, 0.014);
    }
    addBow(rig, -0.36, 0.78, 0.38, M.gold, M.eye);
    return { rig, height: 1.62 };
  }
  const boss = type !== 'golem';
  const crown = type === 'sovereign';
  const scale = boss ? crown ? 1.67 : 1.45 : 1;
  const stone = boss ? M.boss : M.golem;
  const crystal = crown ? M.ruby : boss ? M.warm : M.amethyst;
  rig.scale.setScalar(scale);
  mesh(rig, GEO.stone, stone, 0, 0.68, 0, 0.8, 0.65, 0.61);
  mesh(rig, GEO.stone, M.dark, 0, 0.96, 0.04, 0.55, 0.33, 0.53);
  mesh(rig, GEO.gem, crystal, 0, 0.70, 0.32, 0.15, 0.22, 0.105);
  mesh(rig, GEO.stone, crystal, 0, 1.01, 0.31, 0.32, 0.055, 0.045);
  for (const side of [-1, 1]) {
    mesh(rig, GEO.stone, stone, side * 0.27, 0.16, 0.06, 0.32, 0.29, 0.48);
    mesh(rig, GEO.stone, boss ? M.gold : stone, side * 0.55, 0.83, 0, 0.43, 0.32, 0.52).rotation.z = side * 0.30;
    mesh(rig, GEO.stone, stone, side * 0.67, 0.45, 0.09, 0.30, 0.39, 0.34);
    mesh(rig, GEO.gem, crystal, side * 0.54, 0.9, 0.25, 0.09, 0.16, 0.067);
    if (boss) mesh(rig, GEO.cone, M.gold, side * 0.25, 1.28, 0, 0.12, 0.44, 0.12).rotation.z = -side * 0.33;
  }
  if (crown) mesh(rig, GEO.gem, M.ruby, 0, 1.42, 0.03, 0.15, 0.28, 0.12);
  return { rig, height: scale * (boss ? 1.75 : 1.31) };
}

function addActors(target, game, contactMaterial) {
  const player = makeArcher(group(target));
  player.shadow = mesh(target, GEO.flat, contactMaterial, 0, 0.028, 0, 0.81, 1, 0.67);
  player.ring = mesh(target, GEO.ring, M.cyanLight, 0, 0.045, 0, 0.47, 0.47, 0.47);
  player.ring.rotation.x = -Math.PI / 2;
  const enemies = game.enemies.map((enemy) => {
    const figure = makeFoe(group(target), enemy.type);
    figure.shadow = mesh(target, GEO.flat, contactMaterial, 0, 0.023, 0, enemy.radius * 1.52, 1, enemy.radius * 1.47);
    figure.warning = mesh(target, GEO.ring, M.orange, 0, 0.05, 0, 1, 1, 1);
    figure.warning.rotation.x = -Math.PI / 2;
    return figure;
  });
  return { player, enemies };
}

function instances(scene, geometry, mat, count) {
  const layer = new THREE.InstancedMesh(geometry, mat, count);
  layer.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  layer.frustumCulled = false;
  layer.count = 0;
  scene.add(layer);
  return layer;
}

function setInstance(layer, x, y, z, sx, sy, sz, rotation = 0, tilt = 0) {
  if (layer.count >= layer.instanceMatrix.count) return;
  dummy.position.set(x, y, z);
  dummy.rotation.set(tilt, rotation, 0, 'YXZ');
  dummy.scale.set(sx, sy, sz);
  dummy.updateMatrix();
  layer.setMatrixAt(layer.count++, dummy.matrix);
}

export class Renderer {
  constructor(canvas, effects) {
    this.canvas = canvas;
    this.effects = effects;
    this.scene = new THREE.Scene();
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
    this.gl.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.gl.outputColorSpace = THREE.SRGBColorSpace;
    this.gl.toneMapping = THREE.ACESFilmicToneMapping;
    this.gl.toneMappingExposure = 1.29;
    this.camera = new THREE.OrthographicCamera(-8, 8, 12, -12, 0.1, 90);
    this.fallback = backgroundFallback();
    this.scene.background = this.fallback;
    new THREE.TextureLoader().load('./assets/bg.jpg', (texture) => {
      texture.colorSpace = THREE.SRGBColorSpace;
      this.scene.background = texture;
      this.cropBackground();
      this.fallback.dispose();
    });
    this.scene.add(new THREE.HemisphereLight(0xffdfdb, 0x746cb5, 2.32));
    const sun = new THREE.DirectionalLight(0xffd9a3, 2.55);
    sun.position.set(-4, 10, -3);
    this.scene.add(sun);
    const fill = new THREE.DirectionalLight(0xb3c9ff, 1.65);
    fill.position.set(4, 5, 8);
    this.scene.add(fill);
    this.contact = shadowMaterial();
    this.shots = {
      fire: instances(this.scene, GEO.ball, M.orange, 200),
      core: instances(this.scene, GEO.gem, M.white, 200),
      tails: instances(this.scene, GEO.gem, M.red, 200),
      shafts: instances(this.scene, GEO.box, M.warm, 120),
      tips: instances(this.scene, GEO.cone, M.cyanLight, 120),
      feathers: instances(this.scene, GEO.gem, M.white, 120),
      sparks: instances(this.scene, GEO.gem, light(0xffffff), 360),
      motes: instances(this.scene, GEO.gem, M.warm, 50),
    };
    this.particles = [];
    this.popups = [];
    this.shake = 0;
    this.flash = 0;
    this.width = 0;
    this.height = 0;
    this.framing = 4.7;
    this.resize();
  }

  cropBackground() {
    const texture = this.scene.background;
    if (texture === this.fallback) return;
    const ratio = texture.image.width / texture.image.height;
    const crop = Math.min(1, (this.width / this.height) / ratio);
    texture.repeat.set(crop, 1);
    texture.offset.set((1 - crop) * 0.5, 0);
  }

  resize() {
    this.width = this.canvas.clientWidth;
    this.height = this.canvas.clientHeight;
    if (!this.width || !this.height) return;
    this.gl.setSize(this.width, this.height, false);
    const aspect = this.width / this.height;
    const halfWidth = Math.max(7.05, 10.75 * aspect);
    this.camera.left = -halfWidth;
    this.camera.right = halfWidth;
    this.camera.top = halfWidth / aspect;
    this.camera.bottom = -this.camera.top;
    this.camera.updateProjectionMatrix();
    this.cropBackground();
  }

  rebuild(game) {
    if (this.roomNode) {
      this.scene.remove(this.roomNode);
      this.roomNode.traverse((item) => {
        if (item.isInstancedMesh) item.dispose();
      });
      this.roomView.materials.forEach((mat) => mat.dispose());
      this.roomView.geometry.dispose();
    }
    this.roomNode = group(this.scene);
    this.roomView = buildRoom(this.roomNode, game.room);
    this.actors = addActors(this.roomNode, game, this.contact);
    this.roomPlayer = game.player;
    this.particles.length = 0;
    this.popups.forEach(({ element }) => element.remove());
    this.popups.length = 0;
    this.flash = this.shake = 0;
  }

  burst(event, color, count, speed, height) {
    for (let i = 0; i < count && this.particles.length < 350; i++) {
      const angle = Math.random() * TAU;
      const force = speed * (0.3 + Math.random() * 0.7);
      const life = 0.2 + Math.random() * 0.45;
      this.particles.push({
        x: event.x, z: event.z, y: height, vx: Math.sin(angle) * force, vz: Math.cos(angle) * force,
        vy: Math.random() * force, size: 0.035 + Math.random() * 0.065, life, max: life, color,
      });
    }
  }

  popup(event, text, className) {
    if (this.popups.length >= 20) this.popups.shift().element.remove();
    const element = document.createElement('span');
    element.className = 'combat-number ' + className;
    element.textContent = text;
    this.effects.append(element);
    this.popups.push({ element, x: event.x, z: event.z, time: 0 });
  }

  consume(events) {
    for (const event of events) {
      switch (event.type) {
        case 'shoot':
          this.burst({ x: event.x + Math.sin(event.angle) * 0.55, z: event.z + Math.cos(event.angle) * 0.55 }, 0x78ffe8, 5, 1.5, 0.68);
          break;
        case 'hit':
          this.burst(event, FOES[event.enemy].color, 5, 2.9, 0.66);
          this.popup(event, String(event.damage), 'hit-number');
          break;
        case 'kill':
          this.burst(event, FOES[event.enemy].color, 18, 4.8, 0.8);
          this.shake = Math.max(this.shake, FOES[event.enemy].radius > 0.8 ? 0.32 : 0.12);
          break;
        case 'hurt':
          this.burst(event, 0xff596b, 16, 4.2, 0.71);
          this.popup(event, '−' + event.damage, 'hurt-number');
          this.shake = 0.23;
          this.flash = 0.58;
          break;
        case 'bounce':
          this.burst(event, event.hostile ? 0xff884e : 0xffe7a1, 4, 1.85, 0.61);
          break;
        case 'enemyShot':
          this.burst(event, 0xff9644, 7, 2.1, 0.86);
          break;
        case 'clear':
          this.burst({ x: 0, z: -7.4 }, 0xffd18c, 32, 6.5, 1.4);
          break;
        case 'upgrade':
          this.burst(event, 0x8dffe7, 25, 5, 0.67);
          break;
      }
    }
  }

  updateActors(game, time) {
    const title = game.state === 'title';
    const { player, enemies } = this.actors;
    const hero = game.player;
    const run = hero.moving && game.state === 'playing';
    player.rig.visible = game.state !== 'gameover' && !(hero.invulnerable > 0 && Math.floor(hero.invulnerable * 22) % 2);
    const px = title ? hero.x + Math.sin(time * 0.8) * 0.23 : hero.x;
    player.rig.position.set(px, run ? Math.abs(Math.sin(time * 15)) * 0.10 : Math.sin(time * 4) * 0.022, hero.z);
    player.rig.rotation.set(run ? 0.15 : 0, title ? Math.PI - 0.25 + Math.sin(time * 1.3) * 0.25 : hero.angle, 0);
    player.left.rotation.x = run ? Math.sin(time * 15) * 0.75 : 0;
    player.right.rotation.x = -player.left.rotation.x;
    player.cape.rotation.x = 0.24 + (run ? 0.46 : 0.05) + Math.sin(time * 8) * 0.1;
    player.bow.rotation.z = -hero.recoil * 2.3;
    player.shadow.position.set(px, 0.03, hero.z);
    player.ring.position.set(px, 0.058, hero.z);
    player.ring.visible = game.state !== 'gameover';

    game.enemies.forEach((enemy, i) => {
      const figure = enemies[i];
      const alive = enemy.hp > 0;
      figure.rig.visible = figure.shadow.visible = alive;
      figure.warning.visible = alive && enemy.windup > 0;
      if (!alive) return;
      const phase = time * (enemy.type === 'slime' ? 5 : 3.2) + i * 1.92;
      const y = enemy.type === 'slime' ? Math.max(0, Math.sin(phase)) * 0.16 : Math.sin(phase) * 0.035;
      figure.rig.position.set(enemy.x, y, enemy.z);
      const spin = enemy.type === 'golem' && enemy.windup > 0 ? (0.46 - enemy.windup) * 18 : 0;
      figure.rig.rotation.y = enemy.angle + spin;
      figure.rig.rotation.z = enemy.hit * 1.42 + (enemy.type === 'slime' ? Math.sin(phase) * 0.10 : 0);
      if (figure.body) figure.body.scale.y = 0.50 + Math.sin(phase) * 0.085;
      figure.shadow.position.set(enemy.x, 0.033, enemy.z);
      figure.warning.position.set(enemy.x, 0.055, enemy.z);
      figure.warning.scale.setScalar(enemy.radius + 0.42 - enemy.windup * 0.42);
    });
  }

  render(game, dt, time) {
    if (!this.width || !this.height) return;
    if (this.roomPlayer !== game.player) this.rebuild(game);
    this.consume(game.events.splice(0));
    this.shake = Math.max(0, this.shake - dt * 1.15);
    this.flash = Math.max(0, this.flash - dt * 1.85);
    this.effects.style.setProperty('--damage-flash', this.flash);
    const title = game.state === 'title';
    const target = title ? 4.65 : -0.45;
    this.framing += (target - this.framing) * Math.min(1, dt * 5.5);
    const jitter = Math.sin(time * 79) * this.shake * 0.38;
    this.camera.position.set(jitter, 18, 15 - this.framing);
    this.camera.lookAt(0, 0.12, -this.framing);

    const open = game.state === 'victory';
    this.roomView.portalMat.opacity = open ? 0.58 + Math.sin(time * 4) * 0.10 : 0.16 + Math.sin(time * 2) * 0.04;
    this.roomView.bars.position.y += ((open ? 2.6 : 0) - this.roomView.bars.position.y) * Math.min(1, dt * 4.5);
    this.roomView.torches.forEach((torch, i) => {
      torch.rotation.y = time * 1.68 + i * 1.6;
      torch.scale.y = 0.88 + Math.sin(time * 9 + i * 2.1) * 0.15;
    });
    this.updateActors(game, time);
    const { fire, core, tails, shafts, tips, feathers, sparks, motes } = this.shots;
    Object.values(this.shots).forEach((layer) => { layer.count = 0; });
    for (const shot of game.projectiles) {
      const heading = Math.atan2(shot.vx, shot.vz);
      const dx = Math.sin(heading);
      const dz = Math.cos(heading);
      if (shot.hostile) {
        const radius = 0.15 + Math.sin(time * 30 + shot.z) * 0.024;
        setInstance(fire, shot.x, 0.63, shot.z, radius, radius, radius * 1.2, heading);
        setInstance(core, shot.x + dx * 0.076, 0.667, shot.z + dz * 0.076, 0.081, 0.076, 0.10, heading);
        setInstance(tails, shot.x - dx * 0.19, 0.63, shot.z - dz * 0.19, 0.10, 0.088, 0.31, heading);
      } else {
        setInstance(shafts, shot.x - dx * 0.23, 0.66, shot.z - dz * 0.23, 0.057, 0.055, 0.69, heading);
        setInstance(tips, shot.x + dx * 0.16, 0.66, shot.z + dz * 0.16, 0.095, 0.31, 0.095, heading, Math.PI / 2);
        setInstance(feathers, shot.x - dx * 0.49, 0.66, shot.z - dz * 0.49, 0.12, 0.064, 0.14, heading);
      }
    }

    for (const bit of this.particles) {
      bit.life -= dt;
      if (bit.life <= 0) continue;
      bit.x += bit.vx * dt;
      bit.y += bit.vy * dt;
      bit.z += bit.vz * dt;
      bit.vy -= 7.8 * dt;
      const size = bit.size * (bit.life / bit.max + 0.25);
      const index = sparks.count;
      setInstance(sparks, bit.x, Math.max(0.04, bit.y), bit.z, size, size * 1.26, size, time * 6);
      sparks.setColorAt(index, new THREE.Color(bit.color));
    }
    this.particles = this.particles.filter((bit) => bit.life > 0);
    if (sparks.instanceColor) sparks.instanceColor.needsUpdate = true;
    for (let i = 0; i < 33; i++) {
      const x = Math.sin(i * 19.12) * 6.8 + Math.sin(time * 0.55 + i) * 0.4;
      const z = Math.cos(i * 9.3) * 8.8;
      const y = (i * 0.73 + time * (0.2 + (i % 5) * 0.03)) % 3.4;
      const size = 0.017 + (Math.sin(time * 3.2 + i * 2.6) + 1) * 0.016;
      setInstance(motes, x, y, z, size, size * 1.55, size, time + i);
    }
    Object.values(this.shots).forEach((layer) => { layer.instanceMatrix.needsUpdate = true; });

    this.camera.updateMatrixWorld();
    const project = (x, y, z) => point.set(x, y, z).project(this.camera);
    for (const popup of this.popups) {
      popup.time += dt;
      if (popup.time > 0.65) {
        popup.element.remove();
        continue;
      }
      const p = project(popup.x, 1.25 + popup.time * 1.5, popup.z);
      popup.element.style.transform = 'translate(' + ((p.x + 1) * this.width / 2) + 'px,' + ((1 - p.y) * this.height / 2) + 'px) translate(-50%,-50%)';
      popup.element.style.opacity = Math.min(1, (0.65 - popup.time) * 5);
    }
    this.popups = this.popups.filter((popup) => popup.time <= 0.65);
    this.gl.render(this.scene, this.camera);
  }
}

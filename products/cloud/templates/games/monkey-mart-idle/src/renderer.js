import * as THREE from '../vendor/three.module.min.js';
import { CROPS, PALETTE as P, REGISTER, ROWS, STOCK_LIMIT } from './config.js';

const TAU = Math.PI * 2;
const sphereGeometry = new THREE.SphereGeometry(1, 16, 12);
const cubeGeometry = new THREE.BoxGeometry(1, 1, 1);
const discGeometry = new THREE.CylinderGeometry(1, 1, 1, 28);
const materials = new Map();

function enamel(color) {
  if (!materials.has(color)) materials.set(color, new THREE.MeshStandardMaterial({ color, roughness: 0.39, metalness: 0.025 }));
  return materials.get(color);
}

function mesh(parent, geometry, color, x, y, z, w, h, d, shades = true) {
  const item = new THREE.Mesh(geometry, enamel(color));
  item.position.set(x, y, z);
  item.scale.set(w, h, d);
  item.castShadow = shades;
  item.receiveShadow = true;
  parent.add(item);
  return item;
}

const ball = (p, c, x, y, z, w, h, d) => mesh(p, sphereGeometry, c, x, y, z, w, h, d);
const box = (p, c, x, y, z, w, h, d, shades) => mesh(p, cubeGeometry, c, x, y, z, w, h, d, shades);
const disc = (p, c, x, y, z, w, h, d) => mesh(p, discGeometry, c, x, y, z, w, h, d);

function group(parent, x = 0, y = 0, z = 0) {
  const item = new THREE.Group();
  item.position.set(x, y, z);
  parent.add(item);
  return item;
}

function roundedPath(width, depth, radius) {
  const x = width / 2;
  const z = depth / 2;
  const path = new THREE.Shape();
  path.moveTo(-x + radius, -z);
  path.lineTo(x - radius, -z);
  path.quadraticCurveTo(x, -z, x, -z + radius);
  path.lineTo(x, z - radius);
  path.quadraticCurveTo(x, z, x - radius, z);
  path.lineTo(-x + radius, z);
  path.quadraticCurveTo(-x, z, -x, z - radius);
  path.lineTo(-x, -z + radius);
  path.quadraticCurveTo(-x, -z, -x + radius, -z);
  return path;
}

function slab(parent, color, x, y, z, width, depth, height, radius = 0.22) {
  const bevel = Math.min(radius * 0.4, height * 0.4);
  const geometry = new THREE.ExtrudeGeometry(roundedPath(width, depth, radius), {
    depth: height - bevel * 2, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel,
    bevelSegments: 2, curveSegments: 5, steps: 1,
  });
  geometry.rotateX(-Math.PI / 2);
  return mesh(parent, geometry, color, x, y - height / 2 + bevel, z, 1, 1, 1);
}

function capsule(parent, color, a, b, radius) {
  const start = new THREE.Vector3(...a);
  const end = new THREE.Vector3(...b);
  const mid = start.clone().lerp(end, 0.5);
  const bar = ball(parent, color, mid.x, mid.y, mid.z, radius, start.distanceTo(end) / 2 + radius * 0.45, radius);
  bar.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), end.sub(start).normalize());
  return bar;
}

const peelCurve = new THREE.CatmullRomCurve3([
  new THREE.Vector3(-0.27, 0.12, 0), new THREE.Vector3(-0.16, 0.01, 0.045),
  new THREE.Vector3(0.03, -0.04, 0.08), new THREE.Vector3(0.22, 0.11, 0),
]);
const peel = new THREE.TubeGeometry(peelCurve, 10, 0.065, 7, false);
const curl = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([
  new THREE.Vector3(0.04, 0.42, -0.25), new THREE.Vector3(0.22, 0.35, -0.50),
  new THREE.Vector3(0.48, 0.51, -0.59), new THREE.Vector3(0.53, 0.76, -0.55),
  new THREE.Vector3(0.40, 0.86, -0.49), new THREE.Vector3(0.31, 0.76, -0.46),
]), 16, 0.048, 7, false);

function fruit(parent, crop, x, y, z, scale = 1) {
  const item = group(parent, x, y, z);
  item.scale.setScalar(scale);
  if (crop === 'banana') {
    for (let i = -1; i <= 1; i++) {
      const banana = mesh(item, peel, i === 0 ? 0xffdf56 : CROPS[crop].color, 0, i * 0.025, i * 0.11, 1, 1, 1);
      banana.rotation.z = i * 0.32;
    }
    ball(item, P.darkWood, 0.23, 0.11, 0, 0.055, 0.045, 0.05);
  } else if (crop === 'blueberry') {
    for (let i = 0; i < 3; i++) {
      const a = i * TAU / 3;
      ball(item, i % 2 ? 0x6251ac : CROPS[crop].color, Math.cos(a) * 0.12, 0.01 + i * 0.03, Math.sin(a) * 0.1, 0.13, 0.12, 0.13);
    }
  } else {
    const berry = crop === 'berry';
    ball(item, CROPS[crop].color, 0, 0.07, 0, berry ? 0.16 : 0.19, 0.18, 0.18);
    if (berry) {
      for (let i = 0; i < 4; i++) ball(item, P.cream, (i % 2 ? 1 : -1) * 0.068, i < 2 ? 0.04 : 0.13, 0.16, 0.016, 0.022, 0.011);
    }
    ball(item, P.leaf, 0.04, 0.25, 0, 0.11, 0.032, 0.054).rotation.z = 0.37;
  }
  return item;
}

function palm(parent, x, z, scale, offset, withFruit = false) {
  const root = group(parent, x, 0, z);
  root.scale.setScalar(scale);
  const lean = 0.16;
  capsule(root, P.darkWood, [0, 0.05, 0], [lean, 1.82, 0], 0.13);
  for (let i = 0; i < 5; i++) disc(root, P.wood, 0.025 * i, 0.32 * i + 0.28, 0, 0.143, 0.068, 0.143).rotation.z = -0.12;
  const leaves = group(root, lean, 1.88);
  for (let i = 0; i < 7; i++) {
    const branch = group(leaves);
    branch.rotation.y = TAU * i / 7 + offset;
    ball(branch, i % 2 ? P.leaf : P.leafLight, 0.50, 0.04, 0, 0.72, 0.13, 0.25).rotation.z = i % 2 ? -0.22 : 0.18;
    ball(branch, 0xaad466, 0.42, 0.15, 0, 0.42, 0.02, 0.021).rotation.z = i % 2 ? -0.22 : 0.18;
  }
  if (withFruit) {
    fruit(root, 'banana', -0.08, 1.55, 0.38, 1.12).rotation.z = -0.42;
    fruit(root, 'banana', 0.4, 1.46, 0.24, 0.89).rotation.y = -0.7;
  }
  return leaves;
}

function blossom(parent, x, y, z, color, scale) {
  for (let i = 0; i < 5; i++) {
    const a = i * TAU / 5;
    ball(parent, color, x + Math.cos(a) * scale, y, z + Math.sin(a) * scale, scale * 0.72, scale * 0.22, scale * 0.72);
  }
  ball(parent, P.gold, x, y + 0.015, z, scale * 0.54, scale * 0.34, scale * 0.54);
}

function signTexture(text) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#f9eccb';
  ctx.fillRect(0, 0, 512, 128);
  ctx.strokeStyle = '#e3b475';
  ctx.lineWidth = 5;
  ctx.strokeRect(13, 13, 486, 102);
  ctx.fillStyle = '#1e6250';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '900 55px system-ui';
  ctx.fillText(text, 256, 65, 454);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function sign(parent, text, x, y, z, width, height) {
  box(parent, P.darkWood, x, y, z, width + 0.12, height + 0.12, 0.14);
  const face = new THREE.Mesh(new THREE.PlaneGeometry(width, height), new THREE.MeshBasicMaterial({ map: signTexture(text) }));
  face.position.set(x, y, z + 0.08);
  parent.add(face);
}

function world(scene) {
  const stage = group(scene);
  slab(stage, 0x4c9270, 0, -0.55, 0, 11.9, 12.34, 0.95, 0.75);
  slab(stage, P.rim, 0, -0.13, 0, 11.98, 12.4, 0.32, 0.72);
  slab(stage, 0xddb780, 0, 0.017, 0, 10.98, 11.36, 0.11, 0.32);
  for (let z = 0; z < 10; z++) {
    for (let x = 0; x < 10; x++) {
      box(stage, (x + z) % 2 ? P.tileA : P.tileB, (x - 4.5) * 1.077, 0.066, (z - 4.5) * 1.115, 1.054, 0.035, 1.09, false);
    }
  }
  const canopy = group(stage, 0, 0, -5.18);
  for (const x of [-2.35, 2.35]) {
    box(canopy, P.teal, x, 1.23, 0, 0.21, 2.48, 0.22);
    slab(canopy, 0xbaf09d, x, 0.17, 0, 0.40, 0.39, 0.22);
    ball(canopy, P.gold, x, 2.76, 0, 0.17, 0.17, 0.17);
  }
  for (let i = 0; i < 11; i++) {
    const x = (i - 5) * 0.43;
    const stripe = slab(canopy, i % 2 ? P.cream : P.teal, x, 2.49, 0.12, 0.422, 1.32, 0.15, 0.09);
    stripe.rotation.x = 0.16;
    ball(canopy, i % 2 ? P.cream : P.teal, x, 2.375, 0.74, 0.215, 0.15, 0.11);
  }
  sign(canopy, 'CANOPY MARKET', 0, 2.10, 0.79, 3.14, 0.55);
  const swaying = [
    palm(stage, -4.63, -4.96, 0.88, 0.4),
    palm(stage, 4.90, -4.76, 1.02, -0.5),
  ];
  for (const x of [-5.14, 5.14]) {
    for (const z of [-4.45, -1.48, 1.56, 4.85]) {
      const planter = group(stage, x, 0, z);
      disc(planter, P.coral, 0, 0.26, 0, 0.31, 0.42, 0.30);
      disc(planter, P.wood, 0, 0.46, 0, 0.34, 0.12, 0.33);
      for (let j = -1; j <= 1; j++) ball(planter, j === 0 ? P.leafLight : P.leaf, j * 0.13, 0.58, 0, 0.12, 0.22, 0.12).rotation.z = -j * 0.54;
      if (z > 0) blossom(planter, 0, 0.81, 0, x > 0 ? 0xf8a8ac : P.cream, 0.072);
    }
  }
  for (let i = 0; i < 7; i++) {
    const x = (i - 3) * 0.55;
    const pennant = box(canopy, [P.gold, P.coral, P.leafLight][i % 3], x, 1.71 - Math.sin(i / 6 * Math.PI) * 0.18, 0.69, 0.20, 0.23, 0.045);
    pennant.rotation.z = (i - 3) * 0.07;
  }
  const till = group(stage, REGISTER.fixture.x, 0, REGISTER.fixture.z);
  slab(till, 0x278d7a, 0, 0.44, 0, 1.76, 1.0, 0.73, 0.23);
  slab(till, P.cream, 0, 0.85, 0, 1.89, 1.07, 0.15);
  slab(till, P.ink, -0.28, 0.99, 0.05, 0.62, 0.49, 0.16);
  const screen = box(till, 0x97e5be, -0.31, 1.12, -0.02, 0.42, 0.02, 0.19);
  screen.rotation.x = -0.36;
  for (let i = 0; i < 3; i++) box(till, P.cream, -0.47 + i * 0.14, 1.08, 0.19, 0.08, 0.04, 0.075);
  const bell = ball(till, P.gold, 0.51, 0.99, 0, 0.19, 0.13, 0.19);
  disc(till, P.darkWood, 0.51, 0.91, 0, 0.22, 0.048, 0.22);
  sign(till, 'CHECKOUT', 0, 0.48, 0.56, 1.38, 0.29);
  for (let i = 0; i < 5; i++) box(stage, i % 2 ? P.cream : P.teal, 4.31 + i * 0.20, 0.092, 5.05, 0.18, 0.025, 0.65, false);
  return { stage, swaying, bell };
}

function makeAisle(parent, crop, index) {
  const row = ROWS[index];
  const model = group(parent);
  const grove = group(model, row.grove.x, 0, row.grove.z);
  slab(grove, P.darkWood, 0, 0.17, 0, 1.58, 1.33, 0.20);
  slab(grove, 0x9f6647, 0, 0.25, 0, 1.52, 1.28, 0.14);
  slab(grove, 0x744c3c, 0, 0.33, 0, 1.3, 1.07, 0.06);
  let leaves;
  if (crop === 'banana') {
    leaves = palm(grove, 0, 0, 0.87, 0.25, true);
    leaves.parent.position.y = 0.32;
  } else {
    leaves = group(grove, 0, 0.42);
    for (let i = 0; i < 7; i++) {
      const a = i * TAU / 7;
      const x = Math.cos(a) * 0.45;
      const z = Math.sin(a) * 0.43;
      ball(leaves, i % 2 ? P.leaf : P.leafLight, x, 0.30, z, 0.34, 0.38, 0.31);
      fruit(leaves, crop, x * 1.16, 0.50 + (i % 3) * 0.11, z * 1.16, 1.05);
    }
    ball(leaves, P.leaf, 0, 0.46, 0, 0.48, 0.39, 0.48);
  }
  const stand = group(model, row.shelf.x, 0, row.shelf.z);
  slab(stand, P.darkWood, 0, 0.44, 0, 1.65, 1.38, 0.66);
  slab(stand, index === 0 ? P.coral : index === 1 ? P.teal : 0x876cb4, 0, 0.61, 0, 1.75, 1.49, 0.30);
  slab(stand, P.wood, 0, 0.78, 0, 1.70, 1.46, 0.12);
  for (const x of [-0.78, 0.78]) box(stand, P.cream, x, 0.88, 0, 0.07, 0.17, 1.43);
  for (const z of [-0.69, 0.69]) box(stand, P.cream, 0, 0.88, z, 1.55, 0.17, 0.075);
  const display = fruit(stand, crop, 0.23, 1.31, -0.66, 1.36);
  display.rotation.y = -0.15;
  capsule(stand, P.darkWood, [0.22, 0.78, -0.66], [0.22, 1.27, -0.66], 0.052);
  const produce = Array.from({ length: STOCK_LIMIT }, (_, i) => fruit(stand, crop, (i % 3 - 1) * 0.46, 0.94, i < 3 ? 0.28 : -0.23, 0.88));
  const closed = group(parent);
  for (const point of [row.grove, row.shelf]) {
    const pad = slab(closed, 0xd8bc91, point.x, 0.12, point.z, 1.62, 1.29, 0.09);
    pad.receiveShadow = true;
    const crate = group(closed, point.x, 0.31, point.z);
    crate.rotation.y = 0.16;
    box(crate, 0xac7656, 0, 0, 0, 0.93, 0.47, 0.77);
    for (const x of [-0.35, 0.35]) box(crate, 0xe7b57d, x, 0, 0.39, 0.11, 0.47, 0.065);
    box(crate, 0xe7b57d, 0, 0.05, 0.39, 0.84, 0.085, 0.064).rotation.z = -0.29;
  }
  return { model, leaves, closed, produce };
}

function makeMonkey(parent, outfit, manager = false) {
  const root = group(parent);
  const body = group(root);
  mesh(body, curl, P.fur, 0, 0, 0, 1, 1, 1);
  ball(body, P.fur, 0, 0.46, 0, 0.33, 0.35, 0.25);
  ball(body, outfit, 0, 0.46, 0.14, 0.27, 0.27, 0.16);
  if (manager) {
    ball(body, P.cream, 0.09, 0.53, 0.27, 0.083, 0.076, 0.028);
    ball(body, P.gold, 0.09, 0.535, 0.296, 0.039, 0.037, 0.012);
  }
  const legs = [-1, 1].map(side => {
    const leg = group(body, side * 0.15, 0.25);
    ball(leg, P.darkFur, 0, -0.095, 0.06, 0.128, 0.135, 0.15);
    return leg;
  });
  const arms = [-1, 1].map(side => {
    const arm = group(body, side * 0.29, 0.56);
    capsule(arm, P.fur, [0, 0, 0], [side * 0.08, -0.22, 0.05], 0.095);
    ball(arm, P.skin, side * 0.08, -0.23, 0.07, 0.086, 0.09, 0.086);
    return arm;
  });
  const head = group(body, 0, 0.84);
  ball(head, P.fur, 0, 0.10, 0, 0.386, 0.35, 0.33);
  for (const side of [-1, 1]) {
    ball(head, P.fur, side * 0.38, 0.104, 0.02, 0.148, 0.143, 0.095);
    ball(head, 0xe79272, side * 0.392, 0.105, 0.091, 0.094, 0.093, 0.039);
    ball(head, P.skin, side * 0.117, 0.10, 0.234, 0.191, 0.212, 0.13);
    ball(head, P.ink, side * 0.124, 0.142, 0.355, 0.041, 0.054, 0.021);
    ball(head, P.white, side * 0.124 - 0.012, 0.158, 0.373, 0.012, 0.013, 0.01);
  }
  ball(head, 0xffca9e, 0, -0.013, 0.26, 0.199, 0.116, 0.122);
  ball(head, P.darkFur, 0, 0.046, 0.371, 0.055, 0.034, 0.022);
  ball(head, 0x994e43, 0, -0.041, 0.369, 0.069, 0.029, 0.017);
  if (manager) {
    ball(head, outfit, 0, 0.347, 0.008, 0.329, 0.145, 0.278);
    ball(head, outfit, 0, 0.302, 0.242, 0.268, 0.044, 0.213);
    ball(head, P.gold, 0, 0.429, 0.194, 0.049, 0.043, 0.035);
  } else {
    ball(head, P.fur, -0.045, 0.424, 0, 0.105, 0.119, 0.091).rotation.z = -0.40;
    slab(body, outfit, -0.39, 0.22, 0.09, 0.25, 0.37, 0.22, 0.07);
  }
  const basket = group(root, 0, 0.5, -0.35);
  basket.visible = false;
  if (manager) {
    slab(basket, P.wood, 0, 0, 0, 0.66, 0.43, 0.24);
    slab(basket, P.gold, 0, 0.11, 0, 0.68, 0.45, 0.072);
  }
  const goods = manager ? Object.fromEntries(Object.keys(CROPS).map(crop => [
    crop, Array.from({ length: 6 }, (_, i) => fruit(basket, crop, (i % 3 - 1) * 0.17, 0.16 + Math.floor(i / 3) * 0.13, 0.035, 0.55)),
  ])) : {};
  return { root, body, head, legs, arms, basket, goods };
}

function pose(actor, person, time, offset = 0) {
  actor.root.position.set(person.x, 0.075, person.z);
  const turn = person.angle - actor.root.rotation.y;
  actor.root.rotation.y += Math.atan2(Math.sin(turn), Math.cos(turn)) * 0.22;
  const swing = person.moving ? Math.sin(time * 16 + offset) : Math.sin(time * 2.8 + offset) * 0.12;
  actor.body.position.y = person.moving ? Math.abs(swing) * 0.087 : Math.sin(time * 2.8 + offset) * 0.022;
  actor.head.rotation.z = swing * 0.07;
  actor.legs.forEach((leg, i) => { leg.rotation.x = swing * (i ? 0.66 : -0.66); });
  actor.arms.forEach((arm, i) => { arm.rotation.x = swing * (i ? -0.62 : 0.62); });
}

export function createRenderer(canvas, labelsRoot) {
  const gl = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  gl.outputColorSpace = THREE.SRGBColorSpace;
  gl.toneMapping = THREE.ACESFilmicToneMapping;
  gl.toneMappingExposure = 1.22;
  gl.shadowMap.enabled = true;
  gl.shadowMap.type = THREE.PCFSoftShadowMap;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xe7e8c4);
  new THREE.TextureLoader().load('./assets/bg.jpg', texture => {
    texture.colorSpace = THREE.SRGBColorSpace;
    scene.background = texture;
  });
  const camera = new THREE.OrthographicCamera(-8, 8, 8, -8, 0.1, 85);
  const sky = new THREE.HemisphereLight(0xfff4d7, 0x83aa82, 2.05);
  const sun = new THREE.DirectionalLight(0xffedca, 3.15);
  sun.position.set(-6, 12, 5);
  sun.castShadow = true;
  Object.assign(sun.shadow.camera, { left: -8.2, right: 8.2, top: 8.4, bottom: -8.4, near: 0.5, far: 32 });
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.normalBias = 0.032;
  sun.shadow.bias = -0.0002;
  const rim = new THREE.DirectionalLight(0xc3efe6, 1.35);
  rim.position.set(7, 6, -7);
  scene.add(sky, sun, rim);
  const { stage, swaying, bell } = world(scene);
  const market = group(stage);
  const actor = makeMonkey(stage, P.teal, true);
  const mascot = makeMonkey(stage, P.coral, true);
  mascot.root.scale.setScalar(1.58);
  const extras = Array.from({ length: 9 }, (_, i) => makeMonkey(stage, P.customers[i % P.customers.length]));
  const halo = new THREE.Mesh(new THREE.RingGeometry(0.47, 0.57, 36), new THREE.MeshBasicMaterial({ color: 0xf5b52d, side: THREE.DoubleSide }));
  halo.rotation.x = -Math.PI / 2;
  stage.add(halo);
  const glitter = new THREE.IcosahedronGeometry(1, 0);
  const flecks = Array.from({ length: 44 }, () => {
    const item = new THREE.Mesh(glitter, new THREE.MeshBasicMaterial());
    item.visible = false;
    stage.add(item);
    return { item, life: 0 };
  });
  const vector = new THREE.Vector3();
  const labels = [];
  const popups = [];
  let fixtures = [];
  let recipe;
  let width = 0;
  let height = 0;
  let viewTime = 0;
  let shake = 0;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  function label(className) {
    const node = document.createElement('span');
    node.className = className;
    labelsRoot.append(node);
    return node;
  }

  function build(state) {
    market.traverse(object => {
      if (object.geometry?.type === 'ExtrudeGeometry') object.geometry.dispose();
    });
    market.clear();
    labels.splice(0).forEach(node => node.remove());
    fixtures = state.aisles.map(aisle => {
      labels.push(label('fixture-label'));
      return makeAisle(market, aisle.crop, aisle.index);
    });
    labels.push(label('fixture-label checkout-label'));
    recipe = state.recipe;
  }

  function resize() {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const density = Math.min(devicePixelRatio || 1, 1.55);
    if ((w === width && h === height && density === gl.getPixelRatio()) || !w || !h) return;
    width = w;
    height = h;
    gl.setPixelRatio(density);
    gl.setSize(w, h, false);
    const aspect = w / h;
    const span = Math.max(15, 12.95 / aspect);
    camera.left = -span * aspect / 2;
    camera.right = span * aspect / 2;
    camera.top = span / 2;
    camera.bottom = -span / 2;
    camera.updateProjectionMatrix();
  }

  function position(node, x, y, z) {
    vector.set(x, y, z).project(camera);
    node.style.left = `${(vector.x * 0.5 + 0.5) * width}px`;
    node.style.top = `${(0.5 - vector.y * 0.5) * height}px`;
  }

  function effect(event) {
    const crop = CROPS[event.crop];
    const payout = event.type === 'sale';
    const milestone = event.type === 'unlock' || event.type === 'win';
    if (event.type === 'loss') return;
    const count = reduced ? 3 : milestone ? 17 : payout ? 10 : 4;
    let emitted = 0;
    for (const speck of flecks) {
      if (speck.life > 0) continue;
      const angle = emitted * 2.4;
      const force = 0.55 + Math.random() * (milestone ? 2.4 : 1.7);
      Object.assign(speck, { life: 0.52 + Math.random() * 0.31, vx: Math.cos(angle) * force, vz: Math.sin(angle) * force, vy: 1.7 + Math.random() * 2.2 });
      speck.item.position.set(event.x, 0.65, event.z);
      speck.item.scale.setScalar(0.055 + Math.random() * 0.075);
      speck.item.material.color.setHex(emitted % 3 === 0 ? P.cream : crop?.color ?? P.gold);
      speck.item.visible = true;
      if (++emitted >= count) break;
    }
    if (event.type === 'win') return;
    const node = label(`pop ${payout ? 'payout' : ''}`);
    node.textContent = payout ? `+${event.earned} coins${event.combo > 1 ? ` · ×${event.combo}` : ''}`
      : event.type === 'unlock' ? `${crop.name} open!` : event.type === 'harvest' ? '+1 picked' : '+1 stocked';
    popups.push({ node, life: payout || milestone ? 1.18 : 0.72, x: event.x, z: event.z, age: 0 });
    if (!reduced && (payout || milestone)) shake = milestone ? 0.17 : 0.075;
  }

  function clearEffects() {
    for (const entry of popups.splice(0)) entry.node.remove();
    for (const fleck of flecks) {
      fleck.life = 0;
      fleck.item.visible = false;
    }
    shake = 0;
  }

  function draw(state, hint, dt) {
    resize();
    if (recipe !== state.recipe) build(state);
    if (state.phase !== 'paused') viewTime += dt;
    shake = Math.max(0, shake - dt * 0.65);
    const title = state.phase === 'ready';
    const portrait = width / height < 0.8;
    const focus = title ? (portrait ? 0.85 : 0.2) : (portrait ? 0.48 : 0.1);
    const wobble = Math.sin(viewTime * 100) * shake;
    camera.position.set(wobble, 15 + focus, 14);
    camera.lookAt(wobble, focus, 0.15);
    camera.updateMatrixWorld();
    const play = state.phase !== 'ready';
    halo.visible = state.phase === 'playing';
    if (halo.visible) {
      halo.position.set(hint.x, 0.105, hint.z);
      halo.scale.setScalar(1 + Math.sin(viewTime * 5) * 0.09);
      halo.material.color.setHex(hint.type === 'stock' ? P.teal : P.gold);
    }
    swaying.forEach((leaves, i) => { leaves.rotation.z = Math.sin(viewTime * 1.7 + i) * 0.065; });
    bell.scale.y = 0.13 + shake * 0.24;
    actor.root.visible = play;
    if (play) {
      pose(actor, state.player, viewTime);
      actor.basket.visible = state.player.carry > 0;
      for (const [crop, goods] of Object.entries(actor.goods)) {
        goods.forEach((item, i) => { item.visible = state.player.bag === crop && state.player.carry > i; });
      }
    }
    mascot.root.visible = title;
    if (title) {
      pose(mascot, { x: -0.58, z: 0.65, angle: Math.sin(viewTime) * 0.22 + 0.15, moving: false }, viewTime);
      mascot.arms[1].rotation.x = -2.12 + Math.sin(viewTime * 4.2) * 0.32;
      mascot.arms[1].rotation.z = 0.42;
    }
    extras.forEach((extra, i) => {
      const preview = title && i < 3;
      const person = state.shoppers[i];
      extra.root.visible = preview || (play && Boolean(person));
      if (extra.root.visible) {
        pose(extra, preview ? {
          x: Math.sin(viewTime * 0.7 + i * 2.1) * 1.35 + (i - 1) * 1.55,
          z: Math.cos(viewTime * 0.8 + i * 1.2) * 0.52 + (i - 0.8) * 2,
          angle: Math.cos(viewTime * 0.7 + i * 2.1) > 0 ? 1.25 : -1.25, moving: true,
        } : person, viewTime, i * 2.4);
      }
    });
    state.aisles.forEach((aisle, i) => {
      const model = fixtures[i];
      const open = aisle.open || title;
      model.model.visible = open;
      model.closed.visible = !open;
      model.leaves.rotation.z = Math.sin(viewTime * 2.1 + i) * 0.075;
      model.produce.forEach((item, slot) => { item.visible = slot < (title ? 5 : aisle.stock); });
      const node = labels[i];
      node.hidden = !play;
      if (play) {
        node.textContent = open ? `${CROPS[aisle.crop].name} ${aisle.stock}/${STOCK_LIMIT}` : `Opens at ${aisle.cost}`;
        node.classList.toggle('closed', !open);
        position(node, ROWS[i].shelf.x, open ? 1.72 : 0.85, ROWS[i].shelf.z);
      }
    });
    const till = labels.at(-1);
    till.hidden = !play;
    if (play) {
      const line = state.shoppers.filter(s => s.task === 'queue').length;
      till.textContent = line ? `Checkout · ${line}` : 'Checkout';
      position(till, REGISTER.fixture.x, 1.31, REGISTER.fixture.z + 0.06);
    }
    const step = state.phase === 'paused' ? 0 : dt;
    for (const speck of flecks) {
      if (speck.life <= 0) continue;
      speck.life -= step;
      speck.item.visible = speck.life > 0;
      speck.vy -= step * 7.1;
      speck.item.position.x += speck.vx * step;
      speck.item.position.y += speck.vy * step;
      speck.item.position.z += speck.vz * step;
      speck.item.rotation.x += step * 7;
    }
    for (let i = popups.length - 1; i >= 0; i--) {
      const popup = popups[i];
      popup.age += step;
      if (popup.age >= popup.life) {
        popup.node.remove();
        popups.splice(i, 1);
      } else {
        popup.node.style.opacity = Math.min(1, (popup.life - popup.age) * 5);
        position(popup.node, popup.x, 1.24 + (reduced ? 0 : popup.age * 1.35), popup.z);
      }
    }
    gl.render(scene, camera);
  }

  return { draw, effect, clearEffects };
}

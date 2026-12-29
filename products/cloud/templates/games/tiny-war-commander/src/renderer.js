import * as THREE from '../vendor/three.module.min.js';
import { FIELD, LEVELS, PALETTE as P } from './config.js';

const TAU = Math.PI * 2;
const box = new THREE.BoxGeometry(1, 1, 1);
const ball = new THREE.SphereGeometry(1, 12, 8);
const crystal = new THREE.IcosahedronGeometry(1, 0);
const foliage = new THREE.IcosahedronGeometry(1, 1);
const disc = new THREE.CylinderGeometry(1, 1, 1, 32);
const tube = new THREE.CylinderGeometry(1, 1, 1, 10);
const ring = new THREE.RingGeometry(0.91, 1, 64);
ring.rotateX(-Math.PI / 2);
const arc = new THREE.RingGeometry(0.84, 1, 64);
arc.rotateX(-Math.PI / 2);

function makeMaterial(color, roughness = 0.48, metalness = 0.04) {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness });
}

const mat = {
  blue: makeMaterial(P.blue, 0.29), blueLight: makeMaterial(0x73ceff, 0.3),
  red: makeMaterial(P.red, 0.31), redLight: makeMaterial(P.redLight),
  cream: makeMaterial(P.cream), ink: makeMaterial(P.ink),
  grass: makeMaterial(P.grass, 0.95), darkGrass: makeMaterial(P.darkGrass, 0.94),
  rock: makeMaterial(P.rock, 0.91), cliff: makeMaterial(0x354c48),
  sand: makeMaterial(P.sand, 0.91), dirt: makeMaterial(0xc2a878, 0.96),
  steel: makeMaterial(0xa8baad, 0.42, 0.18), darkSteel: makeMaterial(0x4a5e59),
  boot: makeMaterial(0x253641), glass: makeMaterial(0x8ed8e7, 0.2, 0.2),
  gold: makeMaterial(0xffca64, 0.32, 0.15), bark: makeMaterial(0x8e6a49),
  leaf: makeMaterial(0x32795a, 0.75), leafLight: makeMaterial(0x66a653, 0.73),
  teal: makeMaterial(0x378e83, 0.58), olive: makeMaterial(0x778a45),
};

const plain = (color, opacity = 1) => new THREE.MeshBasicMaterial({
  color, transparent: opacity < 1, opacity, depthWrite: opacity === 1,
});
const fx = {
  shadow: plain(0x172d24, 0.24), foam: plain(0xb4ebca, 0.32), ripple: plain(0xb5f6dc, 0.26),
  red: plain(0xff7958, 0.85), blue: plain(0x75e6ff, 0.88), gold: plain(0xffd473, 0.88),
  tracer: plain(0xffe5a0),
};

function part(group, geometry, material, x, y, z, sx, sy, sz) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.scale.set(sx, sy, sz);
  group.add(mesh);
  return mesh;
}

function groupAt(parent, x, y, z) {
  const group = new THREE.Group();
  group.position.set(x, y, z);
  parent.add(group);
  return group;
}

function shadow(parent, x, z, width, depth, y = 0.045) {
  return part(parent, disc, fx.shadow, x, y, z, width, 0.004, depth);
}

function randomizer(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function shoreline(angle, seed) {
  const wave = 1 + 0.03 * Math.sin(angle * 5 + seed) + 0.035 * Math.cos(angle * 3 - seed);
  const x = Math.cos(angle);
  const z = Math.sin(angle);
  return [Math.sign(x) * Math.abs(x) ** 0.43 * 10.5 * wave, Math.sign(z) * Math.abs(z) ** 0.43 * 15.3 * wave];
}

function islandLayer(parent, seed, scale, y, thickness, material) {
  const shape = new THREE.Shape();
  for (let i = 0; i < 90; i++) {
    const [x, z] = shoreline(i / 90 * TAU, seed);
    if (i) shape.lineTo(x * scale, -z * scale);
    else shape.moveTo(x * scale, -z * scale);
  }
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: thickness, bevelEnabled: true, bevelThickness: 0.18, bevelSize: 0.22, bevelSegments: 1,
  });
  geometry.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.y = y - thickness - 0.18;
  parent.add(mesh);
}

function road(parent, start, end) {
  const dx = end.x - start.x;
  const dz = end.z - start.z;
  const lane = part(parent, box, mat.dirt, (start.x + end.x) / 2, 0.015, (start.z + end.z) / 2, 1.15, 0.025, Math.hypot(dx, dz));
  lane.rotation.y = Math.atan2(dx, dz);
  part(parent, disc, mat.dirt, end.x, 0.012, end.z, 0.58, 0.025, 0.58);
}

function palm(parent, x, z, size, angle) {
  shadow(parent, x + 0.55, z + 0.18, 0.81 * size, 0.36 * size);
  const tree = groupAt(parent, x, 0, z);
  tree.scale.setScalar(size);
  tree.rotation.y = angle;
  part(tree, tube, mat.bark, -0.1, 0.81, 0, 0.12, 1.69, 0.12).rotation.z = 0.18;
  for (let i = 0; i < 6; i++) {
    const frond = groupAt(tree, -0.25, 1.64, 0);
    frond.rotation.y = i * TAU / 6;
    part(frond, foliage, i % 2 ? mat.leaf : mat.leafLight, 0, 0, 0.48, 0.23, 0.1, 0.7).rotation.x = -0.2;
    part(frond, foliage, mat.leaf, 0, -0.16, 0.92, 0.16, 0.07, 0.43).rotation.x = 0.46;
  }
  part(tree, ball, mat.bark, -0.22, 1.53, -0.06, 0.14, 0.17, 0.16);
}

function crate(parent, x, y, z, size, material) {
  const group = groupAt(parent, x, y, z);
  group.scale.setScalar(size);
  part(group, box, material, 0, 0.4, 0, 0.92, 0.76, 0.86);
  for (const xOffset of [-0.31, 0.31]) {
    part(group, box, mat.ink, xOffset, 0.43, 0, 0.09, 0.85, 0.9);
  }
  part(group, box, mat.cream, 0, 0.48, 0.442, 0.27, 0.09, 0.024);
  return group;
}

function buildField(parent, game) {
  const rand = randomizer(1287 + game.level * 113);
  const terrain = groupAt(parent, 0, 0, 0);
  const sea = new THREE.Mesh(new THREE.PlaneGeometry(155, 155), plain(P.water, 0.66));
  sea.rotation.x = -Math.PI / 2;
  sea.position.y = -2.38;
  sea.renderOrder = -3;
  terrain.add(sea);

  islandLayer(terrain, game.level, 1.24, -2.17, 0.18, mat.teal);
  islandLayer(terrain, game.level, 1.13, -1.91, 0.24, mat.teal);
  islandLayer(terrain, game.level, 1.055, -1.42, 0.53, mat.cliff);
  islandLayer(terrain, game.level, 1.022, -0.77, 0.66, mat.rock);
  islandLayer(terrain, game.level, 1.016, -0.27, 0.59, mat.sand);
  islandLayer(terrain, game.level, 0.964, 0, 0.42, mat.grass);
  const open = [{ x: 0, z: FIELD.startZ }, ...game.supplies, ...game.flags];
  const route = [...open].sort((a, b) => b.z - a.z);
  route.slice(1).forEach((point, i) => road(terrain, route[i], point));
  for (let i = 0; i < 55; i++) {
    const angle = rand() * TAU;
    const [edgeX, edgeZ] = shoreline(angle, game.level);
    const spread = 0.67 + rand() * 0.27;
    const x = edgeX * spread;
    const z = edgeZ * spread;
    if (open.some(point => Math.hypot(x - point.x, z - point.z) < 3.05)) continue;
    if (i % 3 === 0) palm(terrain, x, z, 0.64 + rand() * 0.39, angle);
    else if (i % 3 === 1) {
      shadow(terrain, x + 0.14, z + 0.08, 0.72, 0.38);
      part(terrain, crystal, mat.rock, x, 0.18, z, 0.4 + rand() * 0.35, 0.28, 0.42).rotation.y = angle;
      part(terrain, crystal, mat.darkGrass, x + 0.34, 0.22, z + 0.12, 0.31, 0.24, 0.3);
    } else part(terrain, foliage, mat.darkGrass, x, 0.07, z, 0.65, 0.17, 0.35);
  }
  for (let i = 0; i < 20; i++) {
    const z = rand() * 33 - 16;
    const x = (i % 2 ? 1 : -1) * (12.3 + rand() * 5.5);
    const foam = part(terrain, disc, fx.foam, x, -2.075, z, 0.3 + rand() * 1.1, 0.006, 0.045 + rand() * 0.08);
    foam.rotation.y = rand() * 0.6;
  }
  for (let i = 0; i < 8; i++) {
    const x = (i % 2 ? -1 : 1) * (11.1 + rand() * 3.8);
    const z = rand() * 33 - 16;
    part(terrain, crystal, mat.cliff, x, -1.96, z, 0.36 + rand() * 0.7, 0.45, 0.45).rotation.y = rand() * TAU;
    part(terrain, ring, fx.ripple, x, -2.1, z, 0.98, 1, 0.72);
  }
  const dock = groupAt(terrain, 0, -0.17, 14.5);
  part(dock, box, mat.bark, 0, -0.16, 0.2, 2.55, 0.37, 3.1);
  for (let i = 0; i < 9; i++) part(dock, box, mat.sand, 0, 0.05, i * 0.34 - 1.1, 2.6, 0.1, 0.295);
  for (const x of [-1.11, 1.11]) {
    for (const z of [-0.85, 0.4, 1.58]) part(dock, tube, mat.bark, x, -0.35, z, 0.12, 1.18, 0.12);
  }
  return terrain;
}

function head(group, color, light, leader) {
  part(group, ball, mat.cream, 0, 0.96, 0.05, 0.27, 0.25, 0.258);
  part(group, ball, color, 0, 1.085, 0.012, 0.336, 0.202, 0.303);
  part(group, box, color, 0, 1.025, 0.191, 0.51, 0.075, 0.34);
  part(group, box, leader ? mat.gold : light, 0, 1.11, 0.268, 0.13, 0.065, 0.025);
  part(group, box, mat.ink, 0, 0.958, 0.276, 0.34, 0.09, 0.037);
  part(group, box, mat.glass, -0.04, 0.98, 0.298, 0.18, 0.026, 0.012);
}

function soldier(group, color, light, leader) {
  part(group, ball, color, 0, 0.55, 0, 0.3, 0.31, 0.21);
  part(group, box, light, 0, 0.63, 0.18, 0.32, 0.21, 0.09);
  part(group, box, mat.ink, 0, 0.45, 0.045, 0.48, 0.1, 0.39);
  part(group, box, color, 0, 0.64, -0.225, 0.3, 0.32, 0.18);
  for (const sign of [-1, 1]) {
    part(group, ball, color, sign * 0.3, 0.63, 0.025, 0.125, 0.16, 0.135);
    part(group, ball, mat.cream, sign * 0.29, 0.5, 0.17, 0.096, 0.098, 0.1);
  }
  part(group, box, mat.ink, 0.25, 0.56, 0.34, 0.14, 0.13, 0.47);
  part(group, box, mat.steel, 0.25, 0.56, 0.59, 0.07, 0.075, 0.18);
  const feet = [-1, 1].map(sign => part(group, ball, mat.boot, sign * 0.145, 0.18, 0.04, 0.125, 0.16, 0.18));
  head(group, color, light, leader);
  return feet;
}

function vehicle(group, color, light, tank) {
  const length = tank ? 0.77 : 0.66;
  const width = tank ? 0.53 : 0.44;
  for (const side of [-1, 1]) {
    for (const z of (tank ? [-0.49, -0.16, 0.16, 0.49] : [-0.41, 0.42])) {
      const wheel = part(group, tube, mat.boot, side * width, 0.24, z, 0.225, 0.19, 0.225);
      wheel.rotation.z = Math.PI / 2;
      part(group, tube, mat.steel, side * (width + 0.098), 0.24, z, 0.075, 0.03, 0.075).rotation.z = Math.PI / 2;
    }
    if (tank) part(group, box, mat.ink, side * width, 0.31, 0, 0.23, 0.18, 1.41);
  }
  part(group, box, color, 0, 0.43, 0, width * 2, 0.34, length * 2);
  part(group, box, light, 0, 0.62, 0.32, width * 1.66, 0.12, 0.56);
  part(group, box, mat.ink, 0, 0.4, length + 0.04, width * 1.72, 0.14, 0.13);
  for (const x of [-0.29, 0.29]) part(group, box, mat.cream, x, 0.55, length + 0.02, 0.14, 0.11, 0.045);
  if (tank) {
    part(group, disc, color, 0, 0.75, -0.09, 0.36, 0.28, 0.37);
    part(group, disc, light, 0, 0.91, -0.15, 0.22, 0.06, 0.22);
    part(group, tube, mat.ink, 0, 0.77, 0.44, 0.085, 0.73, 0.085).rotation.x = Math.PI / 2;
    part(group, tube, mat.steel, 0, 0.77, 0.81, 0.118, 0.14, 0.118).rotation.x = Math.PI / 2;
  } else {
    part(group, box, mat.ink, 0, 0.68, -0.05, 0.58, 0.1, 0.48);
    part(group, box, mat.glass, 0, 0.83, 0.19, 0.68, 0.29, 0.055).rotation.x = -0.25;
    part(group, ball, color, 0, 0.9, -0.11, 0.19, 0.16, 0.17);
    part(group, box, mat.ink, 0, 0.73, -0.35, 0.13, 0.15, 0.31);
  }
  return [];
}

function buildUnit(parent, unit) {
  const root = groupAt(parent, unit.x, 0.05, unit.z);
  const leader = unit.type === 'commander';
  const tank = unit.type === 'tank';
  const infantry = leader || unit.type === 'infantry';
  const color = mat[unit.team];
  const light = mat[unit.team + 'Light'];
  shadow(root, 0.12, 0.05, infantry ? 0.42 : 0.63, infantry ? 0.33 : 0.81, 0);
  const model = groupAt(root, 0, 0, 0);
  const feet = infantry ? soldier(model, color, light, leader) : vehicle(model, color, light, tank);
  if (leader) {
    model.scale.setScalar(1.29);
    part(root, ring, fx.blue, 0, 0.012, 0, 0.78, 1, 0.78);
    part(root, crystal, mat.gold, 0, 1.99, 0, 0.13, 0.19, 0.13);
  }
  return { root, model, feet };
}

function buildFlag(parent, flag, overlay, index) {
  const root = groupAt(parent, flag.x, 0, flag.z);
  shadow(root, 0.21, 0.16, 1.55, 1.24);
  part(root, disc, mat.dirt, 0, 0.048, 0, 2.45, 0.068, 2.45);
  part(root, disc, mat.rock, 0, 0.12, 0, 1.16, 0.21, 1.16);
  part(root, disc, mat.steel, 0, 0.276, 0, 0.98, 0.15, 0.98);
  part(root, disc, mat.darkSteel, 0, 0.37, 0, 0.59, 0.13, 0.59);
  const stripe = part(root, disc, mat.red, 0, 0.445, 0, 0.4, 0.045, 0.4);
  part(root, tube, mat.cream, 0, 1.48, 0, 0.06, 2.2, 0.06);
  part(root, ball, mat.gold, 0, 2.61, 0, 0.13, 0.13, 0.13);
  const clothGroup = groupAt(root, 0, 2.19, 0);
  clothGroup.rotation.y = -0.08;
  const clothShape = new THREE.Shape();
  clothShape.moveTo(0, 0.29);
  clothShape.lineTo(1.22, 0.26);
  clothShape.lineTo(0.95, 0);
  clothShape.lineTo(1.22, -0.28);
  clothShape.lineTo(0, -0.3);
  clothShape.closePath();
  const cloth = part(clothGroup, new THREE.ExtrudeGeometry(clothShape, { depth: 0.035, bevelEnabled: false }), mat.red, 0, 0, 0, 1, 1, 1);
  part(clothGroup, box, mat.cream, 0.43, -0.02, 0.045, 0.23, 0.23, 0.025).rotation.z = Math.PI / 4;
  const perimeter = part(root, ring, fx.red, 0, 0.086, 0, FIELD.captureRadius, 1, FIELD.captureRadius);
  const meter = part(root, arc.clone(), fx.blue, 0, 0.098, 0, FIELD.captureRadius, 1, FIELD.captureRadius);
  for (const side of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      const bag = part(root, ball, mat.sand, side * (1.56 + i * 0.15), 0.18, -0.61 + i * 0.42, 0.33, 0.17, 0.25);
      bag.rotation.y = side * 0.34;
    }
  }
  const label = document.createElement('span');
  label.className = 'map-label flag-label';
  label.textContent = String.fromCharCode(65 + index);
  overlay.append(label);
  return { root, stripe, clothGroup, cloth, perimeter, meter, label };
}

function buildSupply(parent, supply, overlay) {
  const root = groupAt(parent, supply.x, 0, supply.z);
  shadow(root, 0.13, 0.13, 1.1, 0.8);
  part(root, disc, mat.darkSteel, 0, 0.08, 0, 0.87, 0.17, 0.87);
  part(root, disc, mat.teal, 0, 0.2, 0, 0.71, 0.075, 0.71);
  const crates = groupAt(root, 0, 0.27, 0);
  crate(crates, -0.31, 0, 0.13, 0.63, mat.olive).rotation.y = -0.16;
  crate(crates, 0.38, 0, -0.14, 0.76, mat.gold).rotation.y = 0.23;
  const pulse = part(root, ring, fx.gold, 0, 0.076, 0, 1.35, 1, 1.35);
  const beacon = part(root, crystal, mat.gold, 0, 1.32, 0, 0.12, 0.23, 0.12);
  const label = document.createElement('span');
  label.className = 'map-label supply-label';
  label.textContent = '+' + supply.units.length;
  overlay.append(label);
  return { crates, beacon, pulse, label };
}

export function createRenderer(canvas, overlay) {
  const webgl = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' });
  webgl.outputColorSpace = THREE.SRGBColorSpace;
  webgl.toneMapping = THREE.ACESFilmicToneMapping;
  webgl.toneMappingExposure = 1.28;
  const scene = new THREE.Scene();
  let backgroundShaderFailed = false;
  webgl.debug.onShaderError = (gl, program, vertex, fragment) => {
    // Keep the same backdrop under the transparent canvas if this shader cannot link.
    if (gl.getShaderSource(fragment)?.includes('#define SHADER_NAME BackgroundMaterial')) {
      backgroundShaderFailed = true;
      return;
    }
    console.error('Battlefield shader failed to link:', gl.getProgramInfoLog(program),
      gl.getShaderInfoLog(vertex), gl.getShaderInfoLog(fragment));
  };
  const backdrop = new THREE.TextureLoader().load(new URL('../assets/bg.jpg', import.meta.url).href, texture => {
    webgl.initTexture(texture);
    scene.background = texture;
    scene.backgroundIntensity = 0.68;
  });
  backdrop.colorSpace = THREE.SRGBColorSpace;
  backdrop.generateMipmaps = false;
  backdrop.minFilter = THREE.LinearFilter;
  scene.add(new THREE.HemisphereLight(0xe2f9ff, 0x5f6c50, 2.07));
  const sun = new THREE.DirectionalLight(0xffe1a6, 2.55);
  sun.position.set(-9, 23, 13);
  scene.add(sun);
  const rim = new THREE.DirectionalLight(0x87ccff, 1.24);
  rim.position.set(5, 12, -15);
  scene.add(rim);
  const camera = new THREE.OrthographicCamera(-11, 11, 24, -24, 0.1, 150);
  const projection = new THREE.Vector3();
  const ray = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const hit = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const vector = new THREE.Vector3();
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let world, flagViews, supplyViews, unitViews, effects, marker, terrain;
  let width = 0;
  let height = 0;
  let shake = 0;

  function reset(game) {
    if (world) {
      for (const view of flagViews) {
        view.cloth.geometry.dispose();
        view.meter.geometry.dispose();
      }
      for (const child of terrain.children) {
        if (child.geometry?.type === 'ExtrudeGeometry' || child.geometry?.type === 'PlaneGeometry') child.geometry.dispose();
      }
      terrain.children[0].material.dispose();
      scene.remove(world);
    }
    world = groupAt(scene, 0, 0, 0);
    terrain = buildField(world, game);
    overlay.replaceChildren();
    flagViews = game.flags.map((flag, i) => buildFlag(world, flag, overlay, i));
    supplyViews = game.supplies.map(supply => buildSupply(world, supply, overlay));
    marker = groupAt(world, 0, 0.1, 0);
    part(marker, ring, fx.blue, 0, 0, 0, 0.47, 1, 0.47);
    part(marker, disc, fx.blue, 0, 0.02, 0, 0.075, 0.05, 0.075);
    unitViews = new Map();
    effects = [];
    shake = 0;
  }

  function positionLabel(label, x, y, z) {
    projection.set(x, y, z).project(camera);
    label.style.left = (0.5 + projection.x / 2) * width + 'px';
    label.style.top = (0.5 - projection.y / 2) * height + 'px';
  }

  function pop(event) {
    const label = document.createElement('span');
    label.className = 'float-label ' + event.kind;
    label.textContent = event.text;
    overlay.append(label);
    effects.push({ label, x: event.x, z: event.z, life: 1.75, max: 1.75 });
  }

  function effect(event) {
    if (event.kind === 'shot') {
      if (effects.length > 125) return;
      const tank = event.type === 'tank';
      const length = Math.hypot(event.toX - event.x, event.toZ - event.z);
      const mesh = part(world, tube, fx.tracer, (event.x + event.toX) / 2, 0.78, (event.z + event.toZ) / 2,
        tank ? 0.052 : 0.027, length, tank ? 0.052 : 0.027);
      mesh.quaternion.setFromUnitVectors(up, vector.set(event.toX - event.x, 0, event.toZ - event.z).normalize());
      effects.push({ mesh, life: 0.073, max: 0.073 });
      const flash = part(world, crystal, fx.gold, event.x, 0.84, event.z, 0.19, 0.17, 0.19);
      effects.push({ mesh: flash, life: 0.1, max: 0.1 });
      if (tank) shake = Math.max(shake, 0.075);
      return;
    }
    if (!(event.kind === 'capture' || event.kind === 'recruit' || event.kind === 'down')) return;
    const capture = event.kind === 'capture';
    const burst = event.kind !== 'down';
    const material = capture ? fx.blue : burst ? fx.gold : event.team === 'red' ? fx.red : fx.blue;
    const count = reduced ? 4 : burst ? 19 : 8;
    for (let i = 0; i < count; i++) {
      const angle = i * TAU / count;
      const speed = (1.1 + Math.random() * 3.6) * (burst ? 1.25 : 1);
      const size = 0.065 + Math.random() * 0.13;
      const mesh = part(world, crystal, material, event.x, 0.47, event.z, size, size, size);
      const life = 0.34 + Math.random() * 0.52;
      effects.push({ mesh, life, max: life, vx: Math.cos(angle) * speed, vz: Math.sin(angle) * speed, vy: 1.2 + Math.random() * 3.7 });
    }
    if (event.text) pop(event);
    if (capture) shake = 0.23;
  }

  function updateEffects(dt) {
    effects = effects.filter(item => {
      item.life -= dt;
      if (item.life <= 0) {
        if (item.mesh) world.remove(item.mesh);
        else item.label.remove();
        return false;
      }
      if (item.label) {
        positionLabel(item.label, item.x, 2.8 + (1 - item.life / item.max) * 2.65, item.z);
        item.label.style.opacity = Math.min(1, item.life * 2.4);
      }
      if (item.vx !== undefined) {
        item.mesh.position.x += item.vx * dt;
        item.mesh.position.z += item.vz * dt;
        item.mesh.position.y += item.vy * dt;
        item.vy -= dt * 7;
        item.mesh.scale.multiplyScalar(Math.exp(-dt * 1.9));
      }
      return true;
    });
  }

  function render(game, time, dt) {
    const clientWidth = canvas.clientWidth;
    const clientHeight = canvas.clientHeight;
    if (!clientWidth || !clientHeight) return;
    if (clientWidth !== width || clientHeight !== height) {
      width = clientWidth;
      height = clientHeight;
      webgl.setPixelRatio(Math.min(devicePixelRatio, 1.5));
      webgl.setSize(width, height, false);
    }
    const title = game.phase === 'title';
    const halfHeight = Math.max(title ? 18.8 : 16.2, (title ? 10.85 : 10.3) * height / width);
    const halfWidth = halfHeight * width / height;
    camera.left = -halfWidth;
    camera.right = halfWidth;
    camera.top = halfHeight;
    camera.bottom = -halfHeight;
    camera.updateProjectionMatrix();
    shake = Math.max(0, shake - dt * 0.68);
    const drift = title && !reduced ? Math.sin(time * 0.55) * 0.63 : 0;
    const jolt = reduced ? 0 : shake * Math.sin(time * 73);
    camera.position.set(2.35 + drift + jolt, 33, 25.3 + jolt);
    camera.lookAt(jolt, 0, title ? 0.15 : 0.2);
    camera.updateMatrixWorld();
    overlay.classList.toggle('preview', title);
    game.flags.forEach((flag, i) => {
      const view = flagViews[i];
      const color = flag.captured ? 'blue' : 'red';
      view.cloth.material = view.stripe.material = mat[color];
      view.perimeter.material = fx[color];
      view.clothGroup.rotation.y = -0.10 + (reduced ? 0 : Math.sin(time * 3 + i) * 0.27);
      view.meter.visible = !flag.captured && flag.progress > 0;
      view.meter.geometry.setDrawRange(0, 6 * Math.ceil(flag.progress * 64));
      view.label.classList.toggle('secured', flag.captured);
      view.label.classList.toggle('contested', flag.pressure < 0);
      positionLabel(view.label, flag.x - 0.05, 3.06, flag.z);
      const label = flag.captured ? '✓' : flag.progress > 0 ? Math.ceil(flag.progress * 100) + '%' : String.fromCharCode(65 + i);
      if (view.label.textContent !== label) view.label.textContent = label;
    });
    game.supplies.forEach((supply, i) => {
      const view = supplyViews[i];
      view.crates.visible = view.beacon.visible = view.pulse.visible = !supply.used;
      view.label.hidden = supply.used;
      view.beacon.rotation.y = time * 1.35;
      view.beacon.position.y = 1.17 + Math.sin(time * 3 + i) * 0.13;
      view.pulse.scale.set(1.28 + Math.sin(time * 2.6 + i) * 0.13, 1, 1.28 + Math.sin(time * 2.6 + i) * 0.13);
      if (!supply.used) positionLabel(view.label, supply.x, 1.66, supply.z);
    });
    const live = new Set();
    for (const unit of game.units) {
      live.add(unit.id);
      if (!unitViews.has(unit.id)) unitViews.set(unit.id, buildUnit(world, unit));
      const view = unitViews.get(unit.id);
      view.root.position.set(unit.x, 0.05, unit.z);
      view.model.rotation.y = unit.heading + (title ? Math.sin(time * 1.28 + unit.id) * 0.22 : 0);
      view.model.position.y = Math.sin(time * (unit.moving ? 19 : 2.6) + unit.id) * (unit.moving ? 0.077 : 0.023);
      view.model.rotation.x = unit.recoil * -0.085;
      view.feet.forEach((foot, i) => {
        foot.position.z = 0.04 + (unit.moving ? Math.sin(time * 17 + i * Math.PI + unit.id) * 0.18 : 0);
      });
    }
    for (const [id, view] of unitViews) {
      if (live.has(id)) continue;
      world.remove(view.root);
      unitViews.delete(id);
    }
    marker.visible = game.phase === 'playing' && game.target && Math.hypot(game.target.x - game.player.x, game.target.z - game.player.z) > 0.28;
    if (marker.visible) marker.position.set(game.target.x, 0.1, game.target.z);
    updateEffects(dt);
    webgl.render(scene, camera);
    if (backgroundShaderFailed && scene.background) {
      scene.background = null;
      backdrop.dispose();
      webgl.render(scene, camera);
    }
  }

  function aim(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    pointer.set((clientX - rect.left) / rect.width * 2 - 1, 1 - (clientY - rect.top) / rect.height * 2);
    ray.setFromCamera(pointer, camera);
    return ray.ray.intersectPlane(ground, hit);
  }

  return { reset, render, aim, effect };
}

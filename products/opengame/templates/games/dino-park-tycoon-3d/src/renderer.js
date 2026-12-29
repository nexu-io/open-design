import * as THREE from '../vendor/three.module.min.js';
import { HABITATS, PALETTE, RULES } from './config.js';
import { objective } from './game.js';

const TAU = Math.PI * 2;
const standard = new Map();
const geometry = {
  sphere: new THREE.SphereGeometry(1, 18, 12),
  rock: new THREE.IcosahedronGeometry(1, 0),
  box: new THREE.BoxGeometry(1, 1, 1),
  coin: new THREE.CylinderGeometry(1, 1, 0.24, 24),
};

function material(color, metalness = 0) {
  const signature = color + ':' + metalness;
  if (!standard.has(signature)) {
    standard.set(signature, new THREE.MeshStandardMaterial({ color, roughness: metalness ? 0.3 : 0.73, metalness }));
  }
  return standard.get(signature);
}

function mesh(parent, shape, color, x, y, z, sx = 1, sy = sx, sz = sx, metalness = 0) {
  const part = new THREE.Mesh(shape, material(color, metalness));
  part.position.set(x, y, z);
  part.scale.set(sx, sy, sz);
  parent.add(part);
  return part;
}

function group(parent, x = 0, y = 0, z = 0) {
  const result = new THREE.Group();
  result.position.set(x, y, z);
  parent.add(result);
  return result;
}

function batchTerrain(terrainGroup) {
  const batches = new Map();
  terrainGroup.updateMatrixWorld(true);
  terrainGroup.traverse(part => {
    if (!part.isMesh || part.material.transparent) return;
    const shape = part.geometry.index ? part.geometry.toNonIndexed() : part.geometry.clone();
    shape.applyMatrix4(part.matrixWorld);
    if (!batches.has(part.material)) batches.set(part.material, []);
    batches.get(part.material).push({ part, shape });
  });
  for (const [surface, entries] of batches) {
    if (entries.length < 2) {
      entries[0].shape.dispose();
      continue;
    }
    const length = entries.reduce((total, { shape }) => total + shape.attributes.position.array.length, 0);
    const position = new Float32Array(length);
    const normal = new Float32Array(length);
    let offset = 0;
    for (const { part, shape } of entries) {
      position.set(shape.attributes.position.array, offset);
      normal.set(shape.attributes.normal.array, offset);
      offset += shape.attributes.position.array.length;
      part.removeFromParent();
      shape.dispose();
    }
    const combined = new THREE.BufferGeometry();
    combined.setAttribute('position', new THREE.BufferAttribute(position, 3));
    combined.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
    terrainGroup.add(new THREE.Mesh(combined, surface));
  }
}

function tube(parent, points, color, radius) {
  const path = new THREE.CatmullRomCurve3(points.map(point => new THREE.Vector3(...point)));
  return mesh(parent, new THREE.TubeGeometry(path, Math.max(8, points.length * 4), radius, 7, false), color, 0, 0, 0);
}

function groundShape(rx, rz, phase = 0) {
  return Array.from({ length: 96 }, (_, i) => {
    const a = i * TAU / 96;
    const waviness = 1 + 0.028 * Math.cos(a * 5 + phase) + 0.021 * Math.sin(a * 3);
    return [Math.cos(a) * rx * waviness, Math.sin(a) * rz * waviness];
  });
}

function layer(parent, rx, rz, y, bottom, color, topColor, taper = 0.95) {
  const outline = groundShape(rx, rz);
  const vertices = [];
  for (let i = 0; i < outline.length; i += 1) {
    const [x, z] = outline[i];
    const [nx, nz] = outline[(i + 1) % outline.length];
    vertices.push(x, y, z, nx, y, nz, x * taper, bottom, z * taper,
      nx, y, nz, nx * taper, bottom, nz * taper, x * taper, bottom, z * taper);
  }
  const side = new THREE.BufferGeometry();
  side.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  side.computeVertexNormals();
  mesh(parent, side, color, 0, 0, 0);
  const surface = new THREE.Shape(outline.map(([x, z]) => new THREE.Vector2(x, -z)));
  const top = mesh(parent, new THREE.ShapeGeometry(surface), topColor, 0, y, 0);
  top.rotation.x = -Math.PI / 2;
  top.receiveShadow = true;
}

function ring(parent, x, y, z, radius, color, depth = 0.025, scaleZ = 1) {
  const result = mesh(parent, new THREE.TorusGeometry(radius, depth, 6, 64), color, x, y, z);
  result.rotation.x = -Math.PI / 2;
  result.scale.y = scaleZ;
  return result;
}

function shadow(parent, x, z, width, length, opacity = 0.22) {
  const result = new THREE.Mesh(new THREE.CircleGeometry(1, 24),
    new THREE.MeshBasicMaterial({ color: 0x21452f, transparent: true, opacity, depthWrite: false }));
  result.rotation.x = -Math.PI / 2;
  result.position.set(x, 0.052, z);
  result.scale.set(width, length, 1);
  parent.add(result);
}

function palm(parent, x, z, scale, spin) {
  shadow(parent, x + 0.34, z + 0.2, scale * 0.85, scale * 0.36);
  const tree = group(parent, x, 0, z);
  tree.rotation.y = spin;
  tree.scale.setScalar(scale);
  tube(tree, [[0, 0, 0], [0.13, 0.65, 0], [0.10, 1.35, 0], [-0.14, 2.16, 0]], 0x956147, 0.135);
  for (let i = 0; i < 7; i += 1) {
    const frond = group(tree, -0.14, 2.12, 0);
    frond.rotation.y = i * TAU / 7;
    const leaf = new THREE.BufferGeometry();
    leaf.setAttribute('position', new THREE.Float32BufferAttribute([
      0, 0, 0, 0.64, 0.43, 0, 0.58, 0.31, -0.28,
      0, 0, 0, 0.58, 0.31, 0.28, 0.64, 0.43, 0,
      0.64, 0.43, 0, 1.35, -0.10, 0, 0.58, 0.31, -0.28,
      0.58, 0.31, 0.28, 1.35, -0.10, 0, 0.64, 0.43, 0,
    ], 3));
    leaf.computeVertexNormals();
    mesh(frond, leaf, i % 2 ? 0x47953d : 0x76bd38, 0, 0, 0);
  }
  mesh(tree, geometry.sphere, 0xb48b47, 0, 2.04, 0.17, 0.17);
}

function fencing(parent, color, upgraded) {
  for (const sign of [-1, 1]) {
    for (let i = -1; i <= 1; i += 1) {
      mesh(parent, geometry.box, color, sign * 1.52, 0.28, i * 0.63, 0.11, 0.56, 0.11);
    }
    mesh(parent, geometry.box, color, sign * 1.52, 0.33, 0, 0.068, 0.095, 1.4);
    if (upgraded) mesh(parent, geometry.box, 0xffefac, sign * 1.52, 0.51, 0, 0.078, 0.08, 1.4);
  }
}

function dinosaur(parent, index) {
  const creature = group(parent);
  const skin = [0x8fc745, 0xed8857, 0x5cc8a8][index];
  const pale = [0xe8e99a, 0xffcc83, 0xc3eb9f][index];
  const dark = [0x648b3a, 0xb85748, 0x328a77][index];
  const part = (shape, color, ...size) => mesh(creature, shape, color, ...size);
  part(geometry.sphere, skin, 0, 0.69, -0.12, 0.58, 0.48, 0.92);
  part(geometry.sphere, pale, 0, 0.53, 0.14, 0.49, 0.30, 0.61);
  tube(creature, [[0, 0.64, -0.65], [0.03, 0.56, -1.18], [0.27, 0.50, -1.65]], skin, 0.14);
  part(geometry.sphere, dark, 0.28, 0.49, -1.65, 0.108, 0.093, 0.19);
  const legs = [];
  for (const x of [-0.36, 0.36]) {
    for (const z of [-0.55, 0.4]) {
      const leg = part(geometry.sphere, dark, x, 0.31, z, 0.19, 0.32, 0.20);
      legs.push(leg);
    }
  }
  const headY = index === 2 ? 2.0 : 0.91;
  if (index === 2) {
    tube(creature, [[0, 0.66, 0.43], [0, 1.27, 0.58], [0, 1.88, 0.75]], skin, 0.23);
  }
  if (index === 0) {
    part(geometry.sphere, dark, 0, 1.10, 0.49, 0.57, 0.59, 0.23);
    part(geometry.sphere, skin, 0, 1.12, 0.62, 0.44, 0.46, 0.15);
    for (const x of [-0.29, 0.29]) {
      part(new THREE.ConeGeometry(0.10, 0.42, 12), 0xffe9aa, x, 1.29, 0.87).rotation.x = 0.38;
    }
    part(new THREE.ConeGeometry(0.074, 0.23, 12), 0xffedb2, 0, 1.08, 1.35).rotation.x = 0.35;
  }
  if (index === 1) {
    for (let i = 0; i < 5; i += 1) {
      const size = 1 - Math.abs(i - 2) * 0.17;
      const plate = part(geometry.rock, i % 2 ? 0xe88637 : 0xffbc52, 0, 1.18 - (1 - size) * 0.55,
        0.36 - i * 0.34, 0.12, 0.49 * size, 0.30 * size);
      plate.rotation.z = 0.17;
    }
  }
  part(geometry.sphere, skin, 0, headY, 0.91, 0.37, 0.34, 0.50);
  part(geometry.sphere, pale, 0, headY - 0.085, 1.22, 0.32, 0.17, 0.31);
  for (const side of [-1, 1]) {
    part(geometry.sphere, 0xfdf4c7, side * 0.307, headY + 0.10, 1.07, 0.105);
    part(geometry.sphere, 0x213c36, side * 0.362, headY + 0.109, 1.10, 0.068);
    part(geometry.sphere, 0xffffff, side * 0.397, headY + 0.132, 1.12, 0.021);
  }
  creature.userData.legs = legs;
  return creature;
}

function explorer(parent) {
  const actor = group(parent);
  const part = (shape, color, ...size) => mesh(actor, shape, color, ...size);
  const legs = [-0.145, 0.145].map(x => part(geometry.sphere, 0x234a52, x, 0.20, 0, 0.125, 0.24, 0.14));
  part(geometry.sphere, 0x197e77, 0, 0.55, 0, 0.32, 0.34, 0.22);
  part(geometry.box, 0xc9813d, 0, 0.57, -0.22, 0.37, 0.41, 0.22);
  part(geometry.sphere, 0xffbc8a, 0, 0.99, 0.04, 0.29, 0.29, 0.27);
  part(geometry.sphere, 0xffd77d, 0, 1.19, 0.012, 0.42, 0.093, 0.38);
  part(geometry.sphere, 0xf7b758, 0, 1.28, 0, 0.27, 0.18, 0.25);
  for (const side of [-1, 1]) {
    part(geometry.sphere, 0x3f2e2b, side * 0.10, 1.018, 0.283, 0.028);
    part(geometry.sphere, 0xffbc8a, side * 0.30, 0.55, 0.04, 0.10, 0.24, 0.105);
  }
  actor.userData.legs = legs;
  return actor;
}

function volcano(parent) {
  const mountain = group(parent, -4.8, -0.1, -4.4);
  const bands = [[2.55, 0, 1.48, 0x607660], [1.48, 1.35, 0.78, 0x8b7060], [0.78, 2.75, 0.71, 0xd89e71]];
  for (let i = 0; i < bands.length; i += 1) {
    const [bottom, y, top, color] = bands[i];
    const height = [1.38, 1.43, 0.27][i];
    mesh(mountain, new THREE.CylinderGeometry(top, bottom, height, 10, 1, false), color, 0, y + height / 2, 0);
  }
  mesh(mountain, new THREE.CylinderGeometry(0.60, 0.60, 0.02, 16), 0xf27a3b, 0, 3.03, 0);
  tube(mountain, [[0.2, 2.97, 0.63], [0.27, 2.46, 0.88], [0.45, 2.1, 0.98], [0.47, 1.86, 1.1]], 0xec9a51, 0.077);
  return mountain;
}

function terrain(parent) {
  layer(parent, 11.95, 9.55, -1.08, -1.2, 0x339d98, 0x62bbb0, 1);
  layer(parent, 11.55, 9.12, -0.88, -1.16, 0xbcebc1, 0xb4e8be);
  layer(parent, 11.05, 8.83, -0.39, -0.95, PALETTE.cliff, PALETTE.sand);
  layer(parent, 10.66, 8.53, 0, -0.45, 0x608b3f, PALETTE.grass);
  const paths = [
    [[0, 7], [0.07, 5.1], [0, 3], [0, 0.7], [-0.6, -1.6], [0, -4.1]],
    [[-6.9, 3.6], [-5.6, 1.7], [-3.5, 2.2], [0, 2.9], [3.6, 2.0], [5.6, 1.7], [7.1, 3.2]],
    [[-5.6, 1.7], [-4.7, -0.5], [-3.3, -2.8], [0, -4.1], [3.6, -2.7], [4.4, -0.8], [5.6, 1.7]],
  ];
  for (const route of paths) {
    const path = new THREE.CatmullRomCurve3(route.map(([x, z]) => new THREE.Vector3(x, 0.025, z)));
    const vertices = [];
    const indices = [];
    for (let i = 0; i <= 64; i += 1) {
      const point = path.getPoint(i / 64);
      const tangent = path.getTangent(i / 64);
      const w = 0.39 + 0.10 * Math.sin(i * 0.21);
      vertices.push(point.x - tangent.z * w, point.y, point.z + tangent.x * w,
        point.x + tangent.z * w, point.y, point.z - tangent.x * w);
      if (i) indices.push(i * 2 - 2, i * 2, i * 2 - 1, i * 2 - 1, i * 2, i * 2 + 1);
    }
    const strip = new THREE.BufferGeometry();
    strip.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    strip.setIndex(indices);
    strip.computeVertexNormals();
    mesh(parent, strip, PALETTE.trail, 0, 0, 0).material.side = THREE.DoubleSide;
  }
  const dock = group(parent, 0, -0.39, 8.25);
  for (let i = 0; i < 9; i += 1) {
    mesh(dock, geometry.box, i % 2 ? 0xae784d : 0xc8945c, 0, 0, i * 0.23, 2.2, 0.15, 0.205);
  }
  for (const x of [-1.01, 1.01]) {
    for (const z of [0.22, 1.57]) mesh(dock, geometry.box, 0x835741, x, -0.13, z, 0.17, 0.85, 0.17);
  }
  const hut = group(parent, 4.9, 0, -4.5);
  shadow(hut, 0.13, 0.22, 1.12, 0.74);
  mesh(hut, geometry.box, 0xe3aa65, 0, 0.52, 0, 1.55, 1.02, 1.22);
  const roof = mesh(hut, new THREE.ConeGeometry(1.24, 0.72, 4), 0xd47145, 0, 1.30, 0);
  roof.rotation.y = Math.PI / 4;
  mesh(hut, geometry.box, 0x45634b, 0, 0.40, 0.616, 0.45, 0.76, 0.03);
  const palms = [[-8.4, 2.5, 1.04], [-8.4, -3.4, 1.18], [-6.6, -5.6, 0.89], [-2.4, -6.5, 1.06],
    [0.3, -7.2, 0.91], [5.9, -4.8, 1.23], [8.6, -2.6, 0.94], [8.7, 2.3, 1.06],
    [5.8, 5.2, 0.94], [-5.9, 5.2, 0.97], [-2.8, 6.6, 0.82], [3.2, 6.7, 0.76]];
  palms.forEach(([x, z, scale], i) => palm(parent, x, z, scale, i * 1.31));
  for (let i = 0; i < 44; i += 1) {
    const angle = i * 2.39996;
    const radius = 0.38 + ((i * 13) % 37) / 65;
    const x = Math.cos(angle) * radius * 10;
    const z = Math.sin(angle) * radius * 7.9;
    if (Math.abs(x) < 1.3 || HABITATS.some(h => Math.hypot(x - h.home[0], z - h.home[1]) < 1.8)) continue;
    const size = 0.14 + (i % 5) * 0.065;
    shadow(parent, x + 0.12, z + 0.1, size * 1.3, size * 0.74, 0.17);
    mesh(parent, geometry.rock, i % 4 ? [0x458846, 0x6aa642, 0x98c853][i % 3] : 0xa3a78c,
      x, size * 0.5, z, size * 1.5, size, size).rotation.y = angle;
    if (i % 3 === 0) mesh(parent, geometry.sphere, 0xffcf65, x, size * 1.35, z, 0.115, 0.054, 0.115);
  }
}

function waterBackdrop(scene) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext('2d');
  const wash = ctx.createRadialGradient(128, 128, 13, 128, 128, 126);
  wash.addColorStop(0, '#278c92');
  wash.addColorStop(0.51, '#60b8af');
  wash.addColorStop(0.72, '#9ad2bdbe');
  wash.addColorStop(1, '#a9d9c100');
  ctx.fillStyle = wash;
  ctx.fillRect(0, 0, 256, 256);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const water = new THREE.Mesh(new THREE.PlaneGeometry(50, 39),
    new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false }));
  water.rotation.x = -Math.PI / 2;
  water.position.y = -1.36;
  water.renderOrder = -1;
  scene.add(water);
  const ripples = [];
  for (let i = 0; i < 32; i += 1) {
    const angle = i * 2.39996;
    const radius = 1.11 + ((i * 7) % 19) / 52;
    const ripple = mesh(scene, geometry.sphere, i % 3 ? 0xb5e8cf : 0x84cabb,
      Math.cos(angle) * 11 * radius, -1.29, Math.sin(angle) * 8.7 * radius, 0.34 + (i % 4) * 0.15, 0.012, 0.038);
    ripples.push(ripple);
  }
  return ripples;
}

export function createRenderer(canvas, effects) {
  const gl = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  gl.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xb8d7cb);
  new THREE.TextureLoader().load('./assets/bg.jpg', texture => {
    texture.colorSpace = THREE.SRGBColorSpace;
    scene.background = texture;
  });
  const camera = new THREE.OrthographicCamera(-13, 13, 16, -16, 0.1, 130);
  const sun = new THREE.DirectionalLight(0xffedc7, 2.15);
  sun.position.set(-12, 23, 10);
  const rim = new THREE.DirectionalLight(0xa3e5f6, 0.7);
  rim.position.set(5, 8, -10);
  scene.add(new THREE.HemisphereLight(0xf8fff0, 0x739484, 1.85), sun, rim);
  const ripples = waterBackdrop(scene);
  const island = group(scene);
  const landscape = group(island);
  terrain(landscape);
  batchTerrain(landscape);
  const mountain = volcano(island);
  const smoke = Array.from({ length: 6 }, () => mesh(mountain, geometry.sphere, 0xf0dfba, 0, 3, 0, 0.24));
  const habitats = HABITATS.map(({ position: [x, z], home: [hx, hz] }, i) => {
    const platform = group(island, x, 0.035, z);
    const disk = new THREE.CylinderGeometry(1.08, 1.17, 0.13, 36);
    const base = mesh(platform, disk, 0x789c67, 0, 0.063, 0);
    const halo = ring(platform, 0, 0.151, 0, 0.84, PALETTE.habitats[i], 0.043);
    const beacon = group(platform, 0, 0, 0);
    mesh(beacon, new THREE.OctahedronGeometry(0.26), 0xe9ff83, 0, 1.20, 0);
    const flag = mesh(platform, geometry.box, 0xf9eeb1, -0.66, 0.136, 0, 0.14, 0.035, 1);
    flag.rotation.y = 0.6;
    const home = group(island, hx, 0, hz);
    ring(home, 0, 0.055, 0, 1.56, 0xc6d877, 0.045, 0.84);
    shadow(home, 0.12, 0.22, 1.21, 0.67);
    const egg = mesh(home, geometry.sphere, 0xffe8af, 0, 0.44, 0, 0.34, 0.47, 0.34);
    for (let s = 0; s < 5; s += 1) {
      const a = s * TAU / 5;
      mesh(egg, geometry.sphere, PALETTE.habitats[i], Math.sin(a) * 0.91, 0.23 * Math.cos(a * 2),
        Math.cos(a) * 0.92, 0.19, 0.14, 0.19);
    }
    const pen = group(home);
    fencing(pen, 0xbb824e, false);
    const enhanced = group(home);
    fencing(enhanced, 0xcf9d54, true);
    const dino = dinosaur(home, i);
    return { base, halo, beacon, egg, pen, enhanced, dino };
  });
  const actor = explorer(island);
  const actorShadow = group(island);
  shadow(actorShadow, 0, 0, 0.45, 0.30);
  const pickups = group(island);
  const particles = [];
  const labels = [];
  let visuals = [];
  let currentRun;
  let width = 1;
  let height = 1;
  let shake = 0;

  function resize() {
    width = Math.max(1, canvas.clientWidth);
    height = Math.max(1, canvas.clientHeight);
    gl.setPixelRatio(Math.min(devicePixelRatio || 1, 1.6));
    gl.setSize(width, height, false);
    const vertical = 13.35 * height / width;
    camera.top = vertical;
    camera.bottom = -vertical;
    camera.updateProjectionMatrix();
  }

  function sync(run) {
    currentRun = run;
    for (const entry of particles) entry.object.removeFromParent();
    for (const entry of labels) entry.element.remove();
    particles.length = labels.length = 0;
    shake = 0;
    pickups.clear();
    visuals = run.resources.map(({ position: [x, z], type }) => {
      const object = group(pickups, x, 0.42, z);
      if (type === 'coins') {
        mesh(object, geometry.coin, PALETTE.coin, 0, 0, 0, 0.22, 0.25, 0.22, 0.24).rotation.x = Math.PI / 2;
        mesh(object, geometry.coin, 0xf6aa34, 0, 0, 0.035, 0.15, 0.07, 0.15).rotation.x = Math.PI / 2;
        mesh(object, geometry.box, 0xffe882, 0, 0, 0.06, 0.05, 0.19, 0.02);
      } else {
        mesh(object, geometry.box, 0x54c5ce, 0, -0.02, 0, 0.34, 0.35, 0.34);
        mesh(object, geometry.box, 0xadeade, 0, 0.16, 0, 0.36, 0.075, 0.36);
        mesh(object, geometry.box, 0xf4e79e, 0, 0.019, 0.175, 0.08, 0.32, 0.023);
      }
      return object;
    });
  }

  function burst(event) {
    if (!event.position) return;
    const [x, z] = event.position;
    const big = event.type === 'hatch' || event.type === 'upgrade';
    const color = event.type === 'coins' ? PALETTE.coin : event.type === 'supplies' ? PALETTE.supply : 0xd8f481;
    const count = big ? 23 : event.type === 'income' ? 5 : 8;
    if (big && !matchMedia('(prefers-reduced-motion: reduce)').matches) shake = 0.27;
    for (let i = 0; i < count; i += 1) {
      const direction = i * TAU / count;
      const force = 0.8 + Math.random() * (big ? 3.1 : 1.35);
      const object = mesh(scene, geometry.rock, i % 4 ? color : 0xfff2bb, x, 0.53, z, big ? 0.123 : 0.075);
      particles.push({ object, life: 0.45 + Math.random() * 0.34, x: Math.cos(direction) * force,
        z: Math.sin(direction) * force, y: 1.5 + Math.random() * (big ? 4 : 2) });
    }
    const element = document.createElement('span');
    element.className = 'popup ' + event.type;
    element.textContent = big ? (event.type === 'hatch' ? event.habitat.species + ' hatched!' : 'Habitat upgraded!')
      : event.type === 'income' ? 'Park income' : '+' + event.value + (event.combo > 1 ? '  ×' + event.combo : '');
    effects.append(element);
    labels.push({ element, point: new THREE.Vector3(x, 1.15, z), life: big ? 1.6 : 0.91, age: 0 });
  }

  const projected = new THREE.Vector3();
  function screenPoint(point) {
    projected.copy(point).project(camera);
    return [(projected.x * 0.5 + 0.5) * width, (0.5 - projected.y * 0.5) * height];
  }

  function draw(run, time, dt) {
    if (run !== currentRun) sync(run);
    const title = run.phase === 'title';
    shake = Math.max(0, shake - dt);
    const vibration = shake * Math.sin(time * 77) * 0.75;
    const azimuth = title ? Math.sin(time * 0.24) * 0.095 : 0;
    camera.position.set(azimuth * 18 + vibration, 21.6, 21.0);
    camera.lookAt(vibration, 0, -0.72);
    camera.updateMatrixWorld();
    ripples.forEach((ripple, i) => { ripple.scale.x = 0.42 + 0.19 * Math.sin(time * 1.65 + i); });
    smoke.forEach((puff, i) => {
      const t = (time * 0.48 + i / smoke.length) % 1;
      puff.position.set(0.06 + 0.85 * t, 3.19 + t * 1.32, -0.12);
      puff.scale.setScalar(0.12 + Math.sin(t * Math.PI) * 0.25);
    });
    const target = title ? null : objective(run);
    habitats.forEach(({ base, halo, beacon, egg, pen, enhanced, dino }, i) => {
      const active = target?.index === i;
      const rank = title ? 1 : run.ranks[i];
      base.material = material(active ? (target.affordable ? 0x6caa39 : 0x426765) : 0x789c67);
      halo.scale.setScalar(active ? 1 + 0.08 * Math.sin(time * 5) : 0.87);
      beacon.visible = active;
      beacon.position.y = Math.sin(time * 4) * 0.18;
      beacon.rotation.y = time * 1.65;
      egg.visible = !rank;
      egg.rotation.z = Math.sin(time * 2.2 + i) * 0.09;
      pen.visible = rank === 1;
      enhanced.visible = rank > 1;
      dino.visible = Boolean(rank);
      const scale = (title ? 1.43 : rank > 1 ? 1.2 : 0.94) * (i === 2 ? 0.95 : 1);
      dino.scale.setScalar(scale);
      dino.rotation.y = [0.59, -0.62, -0.39][i] + Math.sin(time * 0.66 + i) * 0.16;
      dino.position.set(Math.sin(time * 0.72 + i) * 0.18, Math.abs(Math.sin(time * 2.4 + i)) * 0.06, 0);
    });
    visuals.forEach((visual, i) => {
      visual.visible = !title && !run.resources[i].delay;
      visual.position.y = 0.43 + Math.sin(time * 3.7 + i * 1.2) * 0.10;
      visual.rotation.y = time * (run.resources[i].type === 'coins' ? 2.6 : 1.1) + i;
    });
    const { x, z, facing, moving } = run.player;
    actor.visible = actorShadow.visible = !title;
    const walking = run.phase === 'playing' && moving;
    const pace = walking ? time * 15 : 0;
    actor.position.set(x, walking ? Math.abs(Math.sin(pace)) * 0.095 : 0, z);
    actor.rotation.y = facing;
    actor.userData.legs.forEach((leg, i) => { leg.position.z = Math.sin(pace + i * Math.PI) * 0.14; });
    actorShadow.position.set(x, 0, z);
    for (let i = particles.length - 1; i >= 0; i -= 1) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        p.object.removeFromParent();
        particles.splice(i, 1);
        continue;
      }
      p.object.position.x += p.x * dt;
      p.object.position.z += p.z * dt;
      p.object.position.y = Math.max(0.08, p.object.position.y + p.y * dt);
      p.object.rotation.x += 7 * dt;
      p.y -= 8 * dt;
    }
    for (let i = labels.length - 1; i >= 0; i -= 1) {
      const label = labels[i];
      label.age += dt;
      if (label.age >= label.life) {
        label.element.remove();
        labels.splice(i, 1);
        continue;
      }
      const [sx, sy] = screenPoint(label.point);
      label.element.style.transform = 'translate(' + sx + 'px,' + (sy - label.age * 28) + 'px) translate(-50%, -50%)';
      label.element.style.opacity = Math.min(1, (label.life - label.age) * 4);
    }
    gl.render(scene, camera);
  }

  return { resize, draw, burst };
}

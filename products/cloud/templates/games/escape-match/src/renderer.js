import * as THREE from '../vendor/three.module.min.js';
import { BOARD_Y, CELL, GEMS, SIZE, VIEW_HEIGHT, VIEW_WIDTH } from './config.js';
import { col, row } from './game.js';

const GOLD = 0xf8b858;
const TEAL = 0x52edc7;
const TOP = BOARD_Y + (SIZE - 1) * CELL / 2;
const LEFT = -(SIZE - 1) * CELL / 2;
const X = index => LEFT + col(index) * CELL;
const Y = index => TOP - row(index) * CELL;
const mat = (color, options = {}) => new THREE.MeshPhysicalMaterial({
  color, roughness: 0.43, metalness: 0.25, ...options,
});
const ink = (color, options = {}) => new THREE.MeshBasicMaterial({ color, ...options });
const sphere = new THREE.SphereGeometry(1, 24, 16);
const cube = new THREE.BoxGeometry(1, 1, 1);
const cone = new THREE.ConeGeometry(1, 1, 5);
const cylinder = new THREE.CylinderGeometry(1, 1, 1, 24);

function mesh(parent, geometry, material, x, y, z, sx = 1, sy = sx, sz = sx) {
  const part = new THREE.Mesh(geometry, material);
  part.position.set(x, y, z);
  part.scale.set(sx, sy, sz);
  parent.add(part);
  return part;
}

function rounded(width, height, radius, depth, bevel = 0.03) {
  const shape = new THREE.Shape();
  const x = width / 2, y = height / 2;
  shape.moveTo(-x + radius, -y);
  shape.lineTo(x - radius, -y);
  shape.quadraticCurveTo(x, -y, x, -y + radius);
  shape.lineTo(x, y - radius);
  shape.quadraticCurveTo(x, y, x - radius, y);
  shape.lineTo(-x + radius, y);
  shape.quadraticCurveTo(-x, y, -x, y - radius);
  shape.lineTo(-x, -y + radius);
  shape.quadraticCurveTo(-x, -y, -x + radius, -y);
  return new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 4 });
}

function arch(width, spring, bottom) {
  const shape = new THREE.Shape();
  shape.moveTo(-width, bottom);
  shape.lineTo(width, bottom);
  shape.lineTo(width, spring);
  shape.absarc(0, spring, width, 0, Math.PI);
  shape.lineTo(-width, bottom);
  return new THREE.ShapeGeometry(shape, 24);
}

function gemShape(sides, kind) {
  const vertices = [];
  const rings = [[0.69, -0.24], [1, -0.04], [0.92, 0.09], [0.58, 0.32]];
  for (let i = 0; i < rings.length; i++) {
    const [radius, depth] = rings[i];
    for (let side = 0; side < sides; side++) {
      const a = Math.PI / 2 + side * Math.PI * 2 / sides;
      const shaping = kind === 1 ? [1, 0.77] : kind === 3 ? [0.88, 1.1] : kind === 4 ? [0.78, 1.07] : kind === 5 ? [0.76, 1] : [1, 1];
      vertices.push([Math.cos(a) * radius * shaping[0], Math.sin(a) * radius * shaping[1], depth]);
    }
  }
  const faces = [];
  const add = (a, b, c, shade) => faces.push({ a, b, c, shade });
  for (let i = 0; i < sides; i++) {
    const next = (i + 1) % sides;
    for (let ring = 0; ring < rings.length - 1; ring++) {
      const a = ring * sides + i, b = ring * sides + next;
      const shade = (ring * 2 + i) % 3;
      add(a, b, b + sides, shade);
      add(a, b + sides, a + sides, shade);
    }
    add(3 * sides + i, 3 * sides + next, sides * rings.length, 3);
  }
  vertices.push([0, 0, 0.34]);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(faces.flatMap(({ a, b, c }) => [...vertices[a], ...vertices[b], ...vertices[c]]), 3));
  geometry.computeVertexNormals();
  let offset = 0;
  for (const { shade } of faces) {
    geometry.addGroup(offset, 3, shade);
    offset += 3;
  }
  // Vertex colors retain faceted lighting in a single draw call.
  const shades = [0.56, 0.77, 1, 0.91];
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(faces.flatMap(({ shade }) => Array(9).fill(shades[shade])), 3));
  geometry.clearGroups();
  return geometry;
}

function wallTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 896;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#101319';
  ctx.fillRect(0, 0, 512, 896);
  let seed = 61;
  const rand = () => ((seed = Math.imul(seed, 1664525) + 1013904223 | 0) >>> 0) / 4294967296;
  for (let r = 0; r < 18; r++) {
    for (let c = -1; c < 7; c++) {
      const x = c * 88 + r % 2 * 44, y = r * 53;
      const n = Math.floor(rand() * 11);
      const mortar = ctx.createLinearGradient(x, y, x, y + 51);
      mortar.addColorStop(0, `rgb(${34 + n},${41 + n},${48 + n})`);
      mortar.addColorStop(0.08, `rgb(${22 + n},${28 + n},${35 + n})`);
      mortar.addColorStop(1, `rgb(${13 + n},${21 + n},${27 + n})`);
      ctx.fillStyle = mortar;
      ctx.beginPath();
      ctx.roundRect(x + 2, y + 1, 84, 48, 4);
      ctx.fill();
    }
  }
  for (let i = 0; i < 22000; i++) {
    ctx.fillStyle = rand() > 0.5 ? '#9ea8a710' : '#00000024';
    ctx.fillRect(rand() * 512, rand() * 896, 1 + rand() * 3, 1 + rand() * 2);
  }
  for (const [x, y, tint] of [[63, 227, '#ee94535e'], [450, 227, '#ee94535e'], [260, 180, '#35736578']]) {
    const glow = ctx.createRadialGradient(x, y, 0, x, y, 200);
    glow.addColorStop(0, tint);
    glow.addColorStop(1, '#00000000');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, 512, 896);
  }
  const vignette = ctx.createRadialGradient(256, 315, 165, 256, 445, 490);
  vignette.addColorStop(0, '#090c1000');
  vignette.addColorStop(1, '#080a10f0');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, 512, 896);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function glowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 31);
  grad.addColorStop(0, '#ffffff');
  grad.addColorStop(0.2, '#ffffff9d');
  grad.addColorStop(1, '#ffffff00');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(canvas);
}

function aura(parent, texture, color, x, y, z, sx, sy, opacity, shadow = false) {
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
    color, map: texture, transparent: true, opacity, depthWrite: false,
    blending: shadow ? THREE.NormalBlending : THREE.AdditiveBlending,
  }));
  sprite.position.set(x, y, z);
  sprite.scale.set(sx, sy, 1);
  parent.add(sprite);
  return sprite;
}

function crown(parent, metal, stone, x, y, z, scale) {
  const group = new THREE.Group();
  parent.add(group);
  group.position.set(x, y, z);
  group.scale.setScalar(scale);
  mesh(group, rounded(0.90, 0.24, 0.05, 0.14), metal, 0, 0, 0);
  for (const [offset, height] of [[-0.36, 0.29], [0, 0.41], [0.36, 0.29]]) {
    mesh(group, cone, metal, offset, height / 2, 0.09, 0.15, height, 0.14);
    mesh(group, sphere, metal, offset, height, 0.09, 0.049);
  }
  mesh(group, new THREE.OctahedronGeometry(1), stone, 0, 0.05, 0.18, 0.11, 0.15, 0.07);
  return group;
}

function chamber(parent, glowMap) {
  const gold = mat(GOLD, { metalness: 0.48, roughness: 0.27 });
  const antique = mat(0x80613e);
  const basalt = mat(0x293740);
  const dark = mat(0x151c25);
  const green = mat(0x184039);
  const flame = ink(0xffb548);
  const hot = ink(0xffebad);

  mesh(parent, arch(2.05, 4.39, 2.1), basalt, 0, 0, -1.02);
  mesh(parent, arch(1.89, 4.38, 2.14), antique, 0, 0, -0.97);
  mesh(parent, arch(1.80, 4.37, 2.16), dark, 0, 0, -0.92);
  mesh(parent, arch(1.55, 4.35, 2.18), green, 0, 0, -0.89);
  aura(parent, glowMap, 0x42ebc0, 0, 4.28, -0.84, 3.35, 3.8, 0.35);
  for (let i = 0; i <= 12; i++) {
    const angle = i * Math.PI / 12;
    const block = mesh(parent, cube, i % 2 ? basalt : dark, 1.93 * Math.cos(angle), 4.39 + 1.93 * Math.sin(angle), -0.78, 0.28, 0.37, 0.16);
    block.rotation.z = angle - Math.PI / 2;
  }
  mesh(parent, new THREE.OctahedronGeometry(1), gold, 0, 6.34, -0.63, 0.17, 0.25, 0.18);

  const torches = [];
  for (const side of [-1, 1]) {
    const x = 2.84 * side;
    for (const [yy, w, h] of [[2.30, 0.75, 0.24], [2.53, 0.60, 0.17], [3.86, 0.34, 2.48], [5.17, 0.58, 0.16], [5.35, 0.72, 0.21]]) {
      mesh(parent, rounded(w, h, 0.05, 0.08), basalt, x, yy, -0.79);
    }
    for (const yy of [2.61, 3.20, 3.82, 4.45, 5.09]) mesh(parent, cube, dark, x, yy, -0.65, 0.35, 0.035, 0.05);
    mesh(parent, rounded(0.22, 0.72, 0.05, 0.08), antique, x, 4.03, -0.55);
    const lamp = mesh(parent, cone, antique, x, 4.23, -0.39, 0.29, 0.34, 0.21);
    lamp.rotation.z = Math.PI;
    mesh(parent, cube, gold, x, 4.40, -0.30, 0.54, 0.074, 0.27);
    const halo = aura(parent, glowMap, 0xf97a23, x, 4.70, -0.42, 2.25, 2.7, 0.50);
    const fire = mesh(parent, new THREE.OctahedronGeometry(1), flame, x, 4.62, -0.23, 0.16, 0.39, 0.12);
    const center = mesh(parent, new THREE.OctahedronGeometry(1), hot, x, 4.55, -0.10, 0.085, 0.24, 0.07);
    torches.push({ halo, fire, center });
  }

  for (const [y, w, depth] of [[2.36, 3.84, 0.15], [2.58, 3.25, 0.18], [2.77, 2.60, 0.22]]) {
    mesh(parent, rounded(w, 0.21, 0.07, depth), basalt, 0, y, -0.38);
    mesh(parent, cube, antique, 0, y + 0.09, -0.08, w - 0.20, 0.027, 0.06);
  }

  const gate = new THREE.Group();
  parent.add(gate);
  for (let i = -3; i <= 3; i++) {
    const x = i * 0.43, height = 2.63 - Math.abs(i) * 0.16;
    mesh(gate, rounded(0.075, height, 0.025, 0.025, 0.013), antique, x, 5.66 - height / 2, -0.42);
    mesh(gate, cone, gold, x, 5.74, -0.40, 0.067, 0.19, 0.065);
  }
  for (const y of [3.17, 5.35]) {
    mesh(gate, rounded(2.78, 0.10, 0.04, 0.05), dark, 0, y, -0.34);
    for (let i = -3; i <= 3; i++) mesh(gate, sphere, gold, i * 0.43, y, -0.23, 0.04);
  }

  const king = new THREE.Group();
  parent.add(king);
  const cloak = mat(0x912e47, { roughness: 0.55 });
  const suit = mat(0x286962, { roughness: 0.49 });
  const skin = mat(0xf2ac73, { metalness: 0, roughness: 0.52 });
  const lightSkin = mat(0xffc592, { metalness: 0, roughness: 0.5 });
  const hair = mat(0x5b2c25);
  const eyes = ink(0x171a25);
  const white = ink(0xffeed9);
  const jewel = mat(TEAL, { emissive: 0x096652, emissiveIntensity: 0.55 });
  const cape = mesh(king, cone, cloak, 0, -0.27, -0.17, 0.73, 1.30, 0.30);
  cape.rotation.z = -0.11;
  for (const s of [-1, 1]) {
    mesh(king, sphere, dark, s * 0.22, -0.77, 0.04, 0.18, 0.12, 0.24);
    mesh(king, sphere, cloak, s * 0.49, -0.17, 0, 0.18, 0.30, 0.19).rotation.z = s * 0.32;
    mesh(king, sphere, skin, s * 0.61, -0.36, 0.11, 0.12, 0.14, 0.10);
    mesh(king, sphere, gold, s * 0.47, 0.03, 0.09, 0.19, 0.12, 0.19);
  }
  mesh(king, sphere, suit, 0, -0.28, 0.02, 0.42, 0.48, 0.26);
  mesh(king, rounded(0.75, 0.10, 0.04, 0.10), antique, 0, -0.48, 0.19);
  mesh(king, new THREE.OctahedronGeometry(1), gold, 0, -0.47, 0.33, 0.11);
  mesh(king, rounded(0.54, 0.12, 0.07, 0.10), gold, 0, 0.02, 0.20);
  mesh(king, new THREE.OctahedronGeometry(1), jewel, 0, -0.08, 0.30, 0.093);
  mesh(king, sphere, hair, 0, 0.42, 0.01, 0.53, 0.52, 0.44);
  for (const s of [-1, 1]) mesh(king, sphere, skin, s * 0.43, 0.36, 0.15, 0.13, 0.17, 0.13);
  mesh(king, sphere, lightSkin, 0, 0.39, 0.15, 0.45, 0.43, 0.40);
  mesh(king, sphere, hair, -0.20, 0.70, 0.35, 0.35, 0.14, 0.22).rotation.z = 0.24;
  mesh(king, sphere, hair, 0.23, 0.70, 0.34, 0.27, 0.16, 0.20).rotation.z = -0.39;
  const pupils = [];
  for (const s of [-1, 1]) {
    mesh(king, sphere, hair, s * 0.17, 0.533, 0.527, 0.092, 0.025, 0.025).rotation.z = s * -0.18;
    pupils.push(mesh(king, sphere, eyes, s * 0.17, 0.413, 0.55, 0.047, 0.070, 0.031));
    pupils.push(mesh(king, sphere, white, s * 0.17 + 0.010, 0.433, 0.575, 0.013));
  }
  mesh(king, sphere, skin, 0, 0.341, 0.55, 0.078, 0.058, 0.050);
  mesh(king, sphere, hair, 0, 0.248, 0.51, 0.066, 0.027, 0.018);
  crown(king, gold, jewel, 0, 0.87, 0.16, 0.93);
  const spikeBank = [];
  for (let i = 0; i < 8; i++) {
    const x = (i - 3.5) * 0.39;
    const spike = mesh(parent, cone, i % 2 ? antique : gold, x, 2.89, 0.82, 0.11, 0.46, 0.11);
    spikeBank.push(spike);
  }
  return { king, pupils, torches, gate, spikeBank };
}

export class ChamberRenderer {
  constructor(canvas, effects) {
    this.canvas = canvas;
    this.effects = effects;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.webgl = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.webgl.outputColorSpace = THREE.SRGBColorSpace;
    this.webgl.toneMapping = THREE.ACESFilmicToneMapping;
    this.webgl.toneMappingExposure = 1.23;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x10151c);
    new THREE.TextureLoader().load('./assets/bg.jpg', texture => {
      texture.colorSpace = THREE.SRGBColorSpace;
      this.scene.background = texture;
    });
    this.camera = new THREE.OrthographicCamera(-VIEW_WIDTH / 2, VIEW_WIDTH / 2, VIEW_HEIGHT / 2, -VIEW_HEIGHT / 2, 0.1, 40);
    this.camera.position.z = 22;
    this.world = new THREE.Group();
    this.scene.add(this.world, new THREE.HemisphereLight(0xffedc7, 0x344479, 2.15));
    for (const [color, strength, coords] of [[0xffe3c2, 3.25, [-3, 7, 7]], [0x75bfff, 2.15, [5, 0, 5]]]) {
      const light = new THREE.DirectionalLight(color, strength);
      light.position.set(...coords);
      this.scene.add(light);
    }
    mesh(this.scene, new THREE.PlaneGeometry(VIEW_WIDTH + 0.3, VIEW_HEIGHT + 0.35),
      ink(0xffffff, { map: wallTexture(), toneMapped: false, transparent: true, opacity: 0.97 }), 0, 0, -3);
    this.glow = glowTexture();
    this.diorama = chamber(this.world, this.glow);
    this.gemMaterials = GEMS.map(({ color }) => mat(color, {
      vertexColors: true, metalness: 0.28, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.10,
      emissive: color, emissiveIntensity: 0.19,
    }));
    this.gemGeometry = GEMS.map(({ shape }, index) => gemShape(shape, index));
    this.gemLayer = new THREE.Group();
    this.world.add(this.gemLayer);
    this.gems = new Map();
    this.time = 0;
    this.shake = 0;
    this.gateLift = 0;
    this.particles = [];
    this.makeBoard();
    this.resize();
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);
  }

  makeBoard() {
    const frame = mat(0x493427);
    const trim = mat(0xa47748, { roughness: 0.31, metalness: 0.57 });
    const recess = mat(0x0d1726);
    this.boardGroup = new THREE.Group();
    this.world.add(this.boardGroup);
    const size = CELL * SIZE;
    aura(this.boardGroup, this.glow, 0x000000, 0, BOARD_Y - 0.19, -0.22, 12, 11, 0.82, true);
    mesh(this.boardGroup, rounded(size + 0.47, size + 0.47, 0.28, 0.15, 0.075), frame, 0, BOARD_Y, -0.49);
    mesh(this.boardGroup, rounded(size + 0.32, size + 0.32, 0.22, 0.06), trim, 0, BOARD_Y, -0.29);
    mesh(this.boardGroup, rounded(size + 0.16, size + 0.16, 0.20, 0.07), recess, 0, BOARD_Y, -0.21);
    const tile = rounded(0.87, 0.87, 0.13, 0.05, 0.017);
    const edge = rounded(0.90, 0.90, 0.14, 0.046, 0.018);
    const tileMats = [mat(0x23323b), mat(0x1c2934)];
    const hazardMats = [null, mat(0x75402e, { emissive: 0x3e1309, emissiveIntensity: 0.50 }), mat(0x924923, { emissive: 0x5c250d, emissiveIntensity: 0.58 })];
    const edging = [ink(0x5b482f), ink(0xed9b4d)];
    const spike = new THREE.OctahedronGeometry(1);
    this.tiles = [];
    for (let i = 0; i < SIZE * SIZE; i++) {
      const x = X(i), y = Y(i);
      const outline = mesh(this.boardGroup, edge, edging[0], x, y, -0.082);
      const base = mesh(this.boardGroup, tile, tileMats[(row(i) + col(i)) % 2], x, y, -0.033);
      const teeth = new THREE.Group();
      this.boardGroup.add(teeth);
      teeth.position.set(x + 0.26, y - 0.29, 0.43);
      for (const offset of [-0.08, 0.052]) mesh(teeth, spike, trim, offset, 0, 0, 0.057, 0.105, 0.048);
      this.tiles.push({ outline, base, teeth });
    }
    this.tileMats = tileMats;
    this.hazardMats = hazardMats;
    this.edging = edging;
    this.selection = mesh(this.world, new THREE.RingGeometry(0.39, 0.435, 4), ink(0xffda83, { side: THREE.DoubleSide }), 0, 0, 0.65, 1.47);
    this.selection.rotation.z = Math.PI / 4;
    this.selection.visible = false;
    this.hints = Array.from({ length: 2 }, () => {
      const marker = mesh(this.world, new THREE.RingGeometry(0.36, 0.395, 28), ink(0x8affdb, { transparent: true, opacity: 0.95, side: THREE.DoubleSide }), 0, 0, 0.7);
      marker.visible = false;
      return marker;
    });
    this.sparkGeometry = new THREE.BufferGeometry();
    this.sparkArray = new Float32Array(510 * 3);
    this.sparkColor = new Float32Array(510 * 3);
    this.sparkGeometry.setAttribute('position', new THREE.BufferAttribute(this.sparkArray, 3).setUsage(THREE.DynamicDrawUsage));
    this.sparkGeometry.setAttribute('color', new THREE.BufferAttribute(this.sparkColor, 3).setUsage(THREE.DynamicDrawUsage));
    this.sparkGeometry.setDrawRange(0, 0);
    this.sparks = new THREE.Points(this.sparkGeometry, new THREE.PointsMaterial({
      size: 0.14, map: this.glow, vertexColors: true, transparent: true, opacity: 0.97,
      depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    this.sparks.frustumCulled = false;
    this.world.add(this.sparks);
  }

  resize() {
    const width = this.canvas.clientWidth, height = this.canvas.clientHeight;
    if (width && height) {
      this.webgl.setPixelRatio(Math.min(devicePixelRatio, 1.65));
      this.webgl.setSize(width, height, false);
    }
  }

  hit(clientX, clientY) {
    const bounds = this.canvas.getBoundingClientRect();
    const x = ((clientX - bounds.left) / bounds.width - 0.5) * VIEW_WIDTH - this.world.position.x;
    const y = (0.5 - (clientY - bounds.top) / bounds.height) * VIEW_HEIGHT - this.world.position.y;
    const c = Math.round((x - LEFT) / CELL), r = Math.round((TOP - y) / CELL);
    return r >= 0 && r < SIZE && c >= 0 && c < SIZE ? r * SIZE + c : null;
  }

  reset() {
    for (const gem of this.gems.values()) this.gemLayer.remove(gem.group);
    this.gems.clear();
    this.particles.length = 0;
    this.effects.replaceChildren();
    this.shake = 0;
    this.gateLift = 0;
  }

  event(event) {
    if (event.type === 'clear') {
      const { cells, points, combo, detonated, breaks, spawned } = event;
      cells.forEach(({ index, color }) => this.burst(X(index), Y(index), GEMS[color].highlight, 9));
      for (const index of breaks) this.burst(X(index), Y(index), GOLD, 16);
      const x = cells.reduce((sum, gem) => sum + X(gem.index), 0) / cells.length;
      const y = cells.reduce((sum, gem) => sum + Y(gem.index), 0) / cells.length;
      const caption = detonated ? 'DETONATION' : spawned.length ? 'GEM CHARGED' : combo > 1 ? `CHAIN ×${combo}` : breaks.length ? 'TRAP BROKEN' : '';
      this.popup(x, y, `+${points.toLocaleString()}`, caption);
      this.shake = Math.min(0.14, 0.021 * combo + 0.014 * breaks.length + 0.045 * detonated);
    } else if (event.type === 'victory') {
      this.burst(0, 4.4, GOLD, 80);
      this.burst(0, 4.1, TEAL, 55);
    } else if (event.type === 'shuffle') {
      this.popup(0, BOARD_Y + 0.35, 'Board reshuffled');
    } else if (event.type === 'reject') {
      this.shake = 0.024;
    }
  }

  burst(x, y, tint, count) {
    const color = new THREE.Color(tint);
    for (let i = 0; i < count && this.particles.length < 510; i++) {
      const angle = Math.random() * Math.PI * 2, speed = 0.35 + Math.random() * 3.2;
      const life = 0.22 + Math.random() * 0.59;
      this.particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, life, max: life, color });
    }
  }

  popup(x, y, points, caption) {
    const item = document.createElement('div');
    item.className = 'popup';
    item.style.left = `${(x / VIEW_WIDTH + 0.5) * 100}%`;
    item.style.top = `${(0.5 - y / VIEW_HEIGHT) * 100}%`;
    item.textContent = points;
    if (caption) {
      const label = document.createElement('small');
      label.textContent = caption;
      item.prepend(label);
    }
    this.effects.append(item);
    setTimeout(() => item.remove(), 1050);
  }

  draw(game, dt, origins) {
    this.time += dt;
    const t = this.time;
    this.shake *= Math.exp(-10 * dt);
    this.world.position.set(this.reduced ? 0 : Math.sin(t * 82) * this.shake, this.reduced ? 0 : Math.cos(t * 93) * this.shake * 0.57, 0);
    const { king, pupils, torches, gate, spikeBank } = this.diorama;
    const rescued = game.phase === 'victory';
    this.gateLift = THREE.MathUtils.damp(this.gateLift, rescued ? 1 : 0, 5, dt);
    gate.position.y = this.gateLift * 2.15;
    gate.visible = this.gateLift < 0.96;
    const tension = 1 - game.remaining / game.stage.traps.length;
    king.position.set(0, 3.72 + (this.reduced ? 0 : Math.sin(t * 2.7) * 0.041 + Math.abs(Math.sin(t * 5.3)) * this.gateLift * 0.16), 0.28);
    king.rotation.y = this.reduced ? 0 : Math.sin(t * 1.7) * 0.12;
    for (const eye of pupils) eye.visible = this.reduced || t % 4.3 < 4.14;
    torches.forEach(({ fire, halo, center }, index) => {
      const flicker = this.reduced ? 0 : Math.sin(t * 12 + index * 4) + Math.sin(t * 19) * 0.45;
      fire.scale.y = 0.34 + flicker * 0.047;
      fire.rotation.z = flicker * 0.10;
      center.rotation.z = -flicker * 0.13;
      halo.material.opacity = 0.50 + flicker * 0.087;
    });
    spikeBank.forEach((spike, index) => {
      spike.scale.y = 0.11 + 0.39 * (1 - tension) + (this.reduced ? 0 : 0.035 * Math.sin(t * 3 + index));
      spike.visible = this.gateLift < 0.92;
    });

    const visible = new Set();
    game.board.forEach((gem, index) => {
      const { base, outline, teeth } = this.tiles[index];
      const armor = game.traps[index];
      base.material = this.hazardMats[armor] || this.tileMats[(row(index) + col(index)) % 2];
      outline.material = this.edging[Number(Boolean(armor))];
      teeth.visible = Boolean(armor);
      teeth.children[1].visible = armor > 1;
      if (!gem) return;
      visible.add(gem.id);
      let visual = this.gems.get(gem.id);
      if (!visual) {
        const group = new THREE.Group();
        this.gemLayer.add(group);
        group.position.set(X(index), origins?.has(gem.id) ? TOP - origins.get(gem.id) * CELL : Y(index), 0.29);
        const object = mesh(group, this.gemGeometry[gem.color], this.gemMaterials[gem.color], 0, 0, 0, 0.32, 0.34, 0.76);
        object.rotation.x = -0.21;
        const shadow = aura(group, this.glow, 0x000000, 0.04, -0.085, -0.05, 1.03, 0.91, 0.80, true);
        const glint = aura(group, this.glow, GEMS[gem.color].highlight, -0.105, 0.126, 0.28, 0.32, 0.25, 0.72);
        const charge = aura(group, this.glow, 0xffe2a2, 0, 0, 0.20, 1.25, 1.25, 0.82);
        const rune = mesh(group, new THREE.OctahedronGeometry(1), ink(0xfff1ba), 0, 0, 0.32, 0.085, 0.12, 0.035);
        visual = { group, object, glint, shadow, charge, rune, fading: 0 };
        this.gems.set(gem.id, visual);
      }
      const { group, object, glint, charge, rune } = visual;
      group.position.x = THREE.MathUtils.damp(group.position.x, X(index), 26, dt);
      group.position.y = THREE.MathUtils.damp(group.position.y, Y(index), 25, dt);
      object.rotation.z = this.reduced ? 0 : Math.sin(t * 1.6 + index * 0.83) * 0.065;
      glint.material.opacity = 0.53 + 0.27 * Math.pow(Math.max(0, Math.sin(t * 2.3 + index * 1.52)), 4);
      charge.visible = rune.visible = Boolean(gem.power);
      if (gem.power) {
        charge.material.opacity = 0.62 + 0.20 * Math.sin(t * 7);
        rune.scale.set(gem.power === 'row' ? 0.21 : 0.075, gem.power === 'column' ? 0.21 : 0.075, 0.035);
        rune.rotation.z = gem.power === 'blast' ? t * 2 : 0;
      }
    });
    for (const [id, visual] of this.gems) {
      if (visible.has(id)) continue;
      visual.fading += dt;
      visual.group.scale.setScalar(Math.max(0.01, 1 - visual.fading * 6.5));
      if (visual.fading >= 0.16) {
        this.gemLayer.remove(visual.group);
        visual.glint.material.dispose();
        visual.shadow.material.dispose();
        visual.charge.material.dispose();
        this.gems.delete(id);
      }
    }

    this.selection.visible = game.selected !== null && game.phase === 'playing';
    if (this.selection.visible) this.selection.position.set(X(game.selected), Y(game.selected), 0.63);
    this.hints.forEach((marker, index) => {
      marker.visible = Boolean(game.hint) && game.phase === 'playing';
      if (!marker.visible) return;
      marker.position.set(X(game.hint[index]), Y(game.hint[index]), 0.65);
      marker.material.opacity = this.reduced ? 0.9 : 0.58 + Math.sin(t * 8) * 0.35;
    });

    let count = 0;
    for (const p of this.particles) {
      p.life -= dt;
      if (p.life <= 0) continue;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy -= 3 * dt;
      const fade = Math.min(1, p.life / p.max * 2);
      this.sparkArray.set([p.x, p.y, 0.85], count * 3);
      this.sparkColor.set([p.color.r * fade, p.color.g * fade, p.color.b * fade], count * 3);
      this.particles[count++] = p;
    }
    this.particles.length = count;
    this.sparkGeometry.setDrawRange(0, count);
    this.sparkGeometry.attributes.position.needsUpdate = true;
    this.sparkGeometry.attributes.color.needsUpdate = true;
    this.webgl.render(this.scene, this.camera);
  }
}

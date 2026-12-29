import * as THREE from '../vendor/three.module.min.js';
import { STAGES } from './config.js';

const PI = Math.PI;
const GOLD = 0xffd56a;
const unit = new THREE.Vector3(1, 1, 1);
const sphere = new THREE.SphereGeometry(1, 20, 14);
const box = new THREE.BoxGeometry(1, 1, 1);
const cylinder = new THREE.CylinderGeometry(1, 1, 1, 24);
const coinFace = new THREE.CylinderGeometry(0.26, 0.26, 0.085, 24);
const coinRim = new THREE.TorusGeometry(0.224, 0.029, 8, 26);
const gem = new THREE.OctahedronGeometry(1);
const particleShape = new THREE.IcosahedronGeometry(1, 0);
const colors = new Map();

function material(color, roughness = 0.61, metalness = 0, glow = 0) {
  const id = [color, roughness, metalness, glow].join(',');
  if (!colors.has(id)) {
    colors.set(id, new THREE.MeshStandardMaterial({
      color, roughness, metalness, emissive: glow ? color : 0, emissiveIntensity: glow,
    }));
  }
  return colors.get(id);
}

function mesh(group, geometry, paint, x, y, z, sx = 1, sy = sx, sz = sx) {
  const object = new THREE.Mesh(geometry, paint);
  object.position.set(x, y, z);
  object.scale.set(sx, sy, sz);
  group.add(object);
  return object;
}

function ball(group, paint, x, y, z, sx, sy = sx, sz = sx) {
  return mesh(group, sphere, paint, x, y, z, sx, sy, sz);
}

function dropShadow() {
  const image = document.createElement('canvas');
  image.width = image.height = 64;
  const context = image.getContext('2d');
  const fade = context.createRadialGradient(32, 32, 2, 32, 32, 31);
  fade.addColorStop(0, 'rgba(7,16,23,.68)');
  fade.addColorStop(0.53, 'rgba(7,16,23,.33)');
  fade.addColorStop(1, 'rgba(7,16,23,0)');
  context.fillStyle = fade;
  context.fillRect(0, 0, 64, 64);
  const paint = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(image), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(2.15, 1.68), paint);
  shadow.rotation.x = -PI / 2;
  return shadow;
}

const slabs = new Map();
function slab(group, paint, y, width, depth, thickness, bevel) {
  const id = [width, depth, thickness, bevel].join(',');
  if (!slabs.has(id)) {
    const shape = new THREE.Shape();
    const w = width / 2 - bevel;
    const d = depth / 2 - bevel;
    shape.moveTo(-w, -d);
    shape.lineTo(w, -d);
    shape.lineTo(w, d);
    shape.lineTo(-w, d);
    shape.closePath();
    const geometry = new THREE.ExtrudeGeometry(shape, {
      depth: thickness - bevel * 2, bevelEnabled: true, bevelSize: bevel,
      bevelThickness: bevel, bevelSegments: 2, steps: 1,
    });
    geometry.rotateX(-PI / 2);
    geometry.translate(0, bevel - thickness, 0);
    slabs.set(id, geometry);
  }
  return mesh(group, slabs.get(id), paint, 0, y, 0);
}

function mushroom(group, x, y, z, size, color) {
  ball(group, material(0xffe1ad), x, y + size * 0.26, z, size * 0.17, size * 0.33, size * 0.17);
  ball(group, material(color, 0.35), x, y + size * 0.49, z, size * 0.43, size * 0.22, size * 0.4);
  ball(group, material(0xffdfb6), x + size * 0.12, y + size * 0.653, z + size * 0.11, size * 0.08, size * 0.036, size * 0.08);
  ball(group, material(0xffdfb6), x - size * 0.16, y + size * 0.643, z - size * 0.06, size * 0.07, size * 0.035, size * 0.07);
}

function sprig(group, palette, x, y, z, seed) {
  for (let i = 0; i < 3; i++) {
    const blade = ball(group, material(i === 1 ? palette.glow : palette.leaf), x + i * 0.09, y + 0.11 + Math.sin(seed + i) * 0.06, z,
      0.075, 0.2, 0.035);
    blade.rotation.z = (1 - i) * 0.58;
    blade.rotation.y = seed;
  }
}

function islandModel(island, palette, display = false) {
  const group = new THREE.Group();
  const { width, depth, id } = island;
  slab(group, material(palette.rock), -0.17, width * 0.91, depth * 0.93, 1.08, 0.22);
  slab(group, material(palette.rim), -0.11, width * 0.97, depth * 0.98, 0.47, 0.13);
  const top = slab(group, material(palette.turf, 0.83), 0, width, depth, 0.24, 0.105);
  top.receiveShadow = true;

  for (let i = 0; i < 8; i++) {
    const angle = i / 8 * PI * 2 + id * 0.59;
    const x = Math.cos(angle) * (width / 2 - 0.26);
    const z = Math.sin(angle) * (depth / 2 - 0.24);
    const rock = mesh(group, gem, material(i % 3 === 0 ? palette.rim : palette.rock), x, -0.58, z, 0.25, 0.61, 0.34);
    rock.rotation.set(i * 0.5, angle, 0.32);
    if (i % 3) sprig(group, palette, x, 0, z, angle);
    if (i % 3 === 0) mushroom(group, x, 0, z, 0.64 + (i % 2) * 0.24, i === 3 ? 0xff835d : 0xf0a16b);
  }
  const trail = island.spring ? palette.glow : 0xb9ae80;
  for (let i = 0; i < 3; i++) {
    const stone = mesh(group, cylinder, material(trail, 0.82), (i % 2 - 0.5) * 0.24, 0.013, (i - 1) * depth / 4, 0.57, 0.032, 0.31);
    stone.rotation.y = id + i;
    stone.receiveShadow = true;
  }
  if (island.spring || island.sway) {
    const rune = material(island.spring ? GOLD : 0x9ff6ff, 0.34, 0.25, 0.6);
    for (const side of [-1, 1]) {
      const marker = mesh(group, gem, rune, side * width * 0.34, -0.32, depth / 2 - 0.07, 0.24, 0.16, 0.08);
      marker.rotation.z = PI / 2;
    }
  }
  if (display) {
    for (const side of [-1, 1]) {
      for (let i = 0; i < 3; i++) {
        const boulder = mesh(group, gem, material(palette.rock), side * (1.85 + i * 0.17), 0.23 + i * 0.08, -0.96 + i * 0.32, 0.4, 0.68, 0.46);
        boulder.rotation.y = i * 1.7;
        ball(group, material(palette.leaf), side * (1.86 + i * 0.17), 0.63 + i * 0.08, -0.96 + i * 0.32, 0.29, 0.14, 0.27);
      }
    }
  }
  return group;
}

function createHero() {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const moss = material(0x15765c, 0.4);
  const suede = material(0x51313a, 0.65);
  const skin = material(0xffba80, 0.49);
  const blush = material(0xe67e55);
  const red = material(0xf56839, 0.39);
  const hair = material(0x503333, 0.48);
  const cream = material(0xffedd2);
  const brass = material(GOLD, 0.31, 0.55);
  const eyes = material(0x252036, 0.23);
  const belly = ball(body, moss, 0, 0.61, 0, 0.49, 0.49, 0.39);
  belly.castShadow = true;
  ball(body, material(0x32a47e), 0, 0.61, 0.29, 0.34, 0.38, 0.16);
  ball(body, suede, 0, 0.68, -0.29, 0.37, 0.34, 0.22);
  ball(body, material(0xba7546, 0.65), 0, 0.62, -0.43, 0.27, 0.2, 0.11);
  ball(body, brass, 0, 0.66, -0.535, 0.066, 0.069, 0.037);
  const feet = [];
  const arms = [];
  for (const side of [-1, 1]) {
    const foot = new THREE.Group();
    foot.position.set(side * 0.27, 0.2, 0);
    body.add(foot);
    ball(foot, suede, 0, -0.06, 0.095, 0.22, 0.15, 0.29);
    ball(foot, material(0xeab57b), 0, -0.136, 0.1, 0.22, 0.064, 0.3);
    feet.push(foot);
    const arm = new THREE.Group();
    arm.position.set(side * 0.39, 0.83, 0.01);
    arm.rotation.z = side * 0.35;
    body.add(arm);
    ball(arm, moss, 0, -0.15, 0, 0.16, 0.26, 0.16);
    ball(arm, skin, 0, -0.32, 0.02, 0.139, 0.15, 0.14);
    arms.push(arm);
    ball(body, skin, side * 0.443, 1.24, 0.028, 0.131, 0.17, 0.13);
    ball(body, blush, side * 0.482, 1.25, 0.103, 0.056, 0.098, 0.036);
  }
  const head = ball(body, skin, 0, 1.34, 0.075, 0.48, 0.46, 0.44);
  head.castShadow = true;
  ball(body, hair, 0, 1.53, -0.03, 0.496, 0.324, 0.425);
  for (const side of [-1, 1]) {
    ball(body, cream, side * 0.177, 1.385, 0.449, 0.116, 0.135, 0.077);
    ball(body, eyes, side * 0.168, 1.377, 0.517, 0.055, 0.079, 0.037);
    ball(body, cream, side * 0.164 - 0.022, 1.407, 0.548, 0.019);
    ball(body, blush, side * 0.307, 1.225, 0.397, 0.086, 0.049, 0.043);
    const brow = ball(body, hair, side * 0.189, 1.557, 0.418, 0.111, 0.035, 0.044);
    brow.rotation.z = -side * 0.16;
  }
  ball(body, skin, 0, 1.277, 0.508, 0.117, 0.09, 0.105);
  ball(body, hair, 0, 1.148, 0.449, 0.134, 0.064, 0.047);
  ball(body, cream, 0, 1.169, 0.482, 0.082, 0.022, 0.022);
  const cap = material(0x9cc953, 0.52);
  ball(body, cap, 0, 1.739, -0.013, 0.472, 0.23, 0.43);
  const brim = ball(body, moss, 0.03, 1.671, 0.29, 0.495, 0.063, 0.31);
  brim.rotation.z = -0.09;
  ball(body, brass, 0, 1.77, 0.371, 0.086, 0.08, 0.038);
  ball(body, red, 0, 0.992, 0.013, 0.414, 0.136, 0.383);
  ball(body, red, -0.34, 0.93, 0.217, 0.15, 0.139, 0.156);
  const scarf = ball(body, red, -0.39, 0.896, -0.3, 0.115, 0.12, 0.43);
  scarf.rotation.y = 0.38;
  ball(body, brass, 0.035, 0.7, 0.437, 0.076, 0.076, 0.037);
  return { root, body, arms, feet, scarf };
}

function makeCoin() {
  const group = new THREE.Group();
  const disk = mesh(group, coinFace, material(GOLD, 0.32, 0.64, 0.35), 0, 0, 0);
  disk.rotation.x = PI / 2;
  const rim = material(0xffedaa, 0.24, 0.43, 0.42);
  for (const side of [-1, 1]) {
    mesh(group, coinRim, rim, 0, 0, side * 0.047);
    mesh(group, gem, rim, 0, 0, side * 0.058, 0.094, 0.135, 0.036);
  }
  return group;
}

function makeEnemy(palette) {
  const group = new THREE.Group();
  const jelly = ball(group, material(palette.slime, 0.28), 0, 0.37, 0, 0.57, 0.42, 0.48);
  jelly.castShadow = true;
  for (const side of [-1, 1]) {
    ball(group, material(palette.slime, 0.38), side * 0.37, 0.16, 0.27, 0.23, 0.13, 0.2);
    ball(group, material(0xfff3d5), side * 0.2, 0.5, 0.36, 0.155, 0.16, 0.12);
    ball(group, material(0x33233f, 0.25), side * 0.17, 0.49, 0.469, 0.062, 0.084, 0.054);
    const horn = mesh(group, gem, material(0xffedc2), side * 0.36, 0.74, -0.08, 0.14, 0.24, 0.13);
    horn.rotation.z = -side * 0.39;
  }
  ball(group, material(0x59304a), 0, 0.31, 0.443, 0.13, 0.058, 0.041);
  return group;
}

function makeGate(palette) {
  const group = new THREE.Group();
  const light = material(palette.glow, 0.31, 0.3, 0.85);
  const ring = new THREE.TorusGeometry(1.07, 0.16, 8, 36, PI);
  mesh(group, ring, material(palette.rock, 0.48), 0, 1.3, -0.7);
  mesh(group, new THREE.TorusGeometry(0.89, 0.052, 8, 30, PI), light, 0, 1.3, -0.54);
  for (const side of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      const pillar = mesh(group, box, material(i % 2 ? palette.rim : palette.rock), side * 1.07, 0.25 + i * 0.43, -0.7, 0.44 + (i === 0) * 0.15, 0.41, 0.46);
      pillar.rotation.y = side * (i - 1) * 0.13;
    }
    mesh(group, gem, light, side * 1.06, 1.12, -0.41, 0.13, 0.21, 0.066);
  }
  const crystal = mesh(group, gem, light, 0, 2.58, -0.59, 0.22, 0.38, 0.2);
  return { group, crystal };
}

export class Renderer {
  constructor(canvas, effects) {
    this.effects = effects;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x142b36);
    this.camera = new THREE.OrthographicCamera(-4, 4, 8, -8, 0.1, 95);
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.65));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.25;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.scene.add(new THREE.HemisphereLight(0xfff1d4, 0x6087c6, 2.35));
    this.sun = new THREE.DirectionalLight(0xfff0c3, 2.65);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(1024, 1024);
    this.sun.shadow.camera.left = this.sun.shadow.camera.bottom = -8.2;
    this.sun.shadow.camera.right = this.sun.shadow.camera.top = 8.2;
    this.sun.shadow.camera.far = 30;
    this.sun.shadow.normalBias = 0.045;
    this.scene.add(this.sun, this.sun.target);
    const rim = new THREE.DirectionalLight(0x9eeaff, 1.5);
    rim.position.set(4, 4, -6);
    this.scene.add(rim);

    this.world = new THREE.Group();
    this.display = new THREE.Group();
    this.dust = new THREE.Group();
    this.scene.add(this.world, this.display, this.dust);
    this.hero = createHero();
    this.scene.add(this.hero.root);
    this.shadow = dropShadow();
    this.scene.add(this.shadow);
    this.effectsList = [];
    this.labels = [];
    this.motes = Array.from({ length: 32 }, (_, i) =>
      mesh(this.dust, particleShape, material(i % 4 === 0 ? 0xffdc83 : 0xb8f9a2, 0.6, 0, 1), 0, 0, 0, 0.025 + (i % 4) * 0.013));
    this.point = new THREE.Vector3();
    this.focus = new THREE.Vector3();
    this.time = 0;
    this.shake = 0;
    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    new THREE.TextureLoader().load('./assets/bg.jpg', texture => {
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.center.set(0.5, 0.5);
      this.texture = texture;
      this.scene.background = texture;
      this.cropBackground();
    });
  }

  cropBackground() {
    if (!this.texture || !this.width) return;
    const ratio = this.width / this.height / (this.texture.image.width / this.texture.image.height);
    this.texture.repeat.set(Math.min(1, ratio), Math.min(1, 1 / ratio));
    this.texture.offset.set(ratio < 1 ? (1 - ratio) * 0.24 : 0, 0);
  }

  resize(width, height) {
    if (width === this.width && height === this.height) return;
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.renderer.setSize(this.width, this.height, false);
    this.cropBackground();
  }

  load(game) {
    this.world.clear();
    this.display.clear();
    for (const item of this.effectsList) this.scene.remove(item.mesh);
    for (const item of this.labels) item.node.remove();
    this.effectsList.length = this.labels.length = 0;
    this.shake = 0;
    this.focus.set(0, 0, game.player.z);
    const palette = STAGES[game.level].palette;
    this.islands = game.platforms.map(island => {
      const model = islandModel(island, palette);
      this.world.add(model);
      return model;
    });
    this.coins = game.coins.map(() => {
      const coin = makeCoin();
      this.world.add(coin);
      return coin;
    });
    this.enemies = game.enemies.map(() => {
      const model = makeEnemy(palette);
      this.world.add(model);
      return model;
    });
    this.gate = makeGate(palette);
    this.islands[game.gate.id].add(this.gate.group);

    this.display.add(islandModel({ width: 5.35, depth: 3.85, id: 5 }, palette, true));
    this.titleCoins = Array.from({ length: 5 }, (_, i) => {
      const coin = makeCoin();
      const angle = (i / 4 - 0.5) * 2.7;
      coin.position.set(Math.sin(angle) * 2.62, 0.8 + (i % 2) * 0.63, -1.45 + Math.cos(angle) * 1.4);
      coin.scale.setScalar(0.95 + (i % 2) * 0.3);
      this.display.add(coin);
      return coin;
    });
    this.titleEnemy = makeEnemy(palette);
    this.titleEnemy.position.set(1.59, 0.02, 0.28);
    this.display.add(this.titleEnemy);
    mushroom(this.display, -1.73, 0, 0.72, 1.33, 0xf87a54);
    mushroom(this.display, -2.06, 0, 0.36, 0.86, 0xeaa257);
  }

  burst(event) {
    const { type, x, y, z, value } = event;
    const count = { coin: 10, jump: 5, land: 7, spring: 15, stomp: 19, hurt: 18, win: 46 }[type] || 0;
    const color = { jump: 0xeace9d, land: 0xb8db9b, spring: 0xb5ff7c, stomp: 0xc9ff81, hurt: 0xff8277 }[type] || GOLD;
    for (let i = 0; i < count; i++) {
      const size = 0.045 + Math.random() * 0.07;
      const model = mesh(this.scene, particleShape, material(color, 0.43, 0.15, 0.65), x, y + 0.15, z, size);
      const angle = i / count * PI * 2;
      const speed = 0.7 + Math.random() * (type === 'win' ? 5 : 2.4);
      this.effectsList.push({
        mesh: model, size, life: 0.35 + Math.random() * (type === 'win' ? 1.15 : 0.45),
        vx: Math.cos(angle) * speed, vz: Math.sin(angle) * speed, vy: 0.9 + Math.random() * 2.5,
      });
    }
    if (value || type === 'spring' || type === 'hurt') {
      const node = document.createElement('span');
      node.className = 'popup ' + type;
      node.textContent = value ? '+' + value : type === 'spring' ? 'Spring jump!' : '−1 heart';
      this.effects.append(node);
      this.labels.push({ node, x, y: y + 0.8, z, life: 0.82 });
    }
    if (!this.reducedMotion && ['stomp', 'hurt', 'spring', 'win'].includes(type)) {
      this.shake = type === 'hurt' ? 0.25 : 0.12;
    }
  }

  draw(game, dt) {
    this.time += dt;
    const title = game.phase === 'title';
    const player = game.player;
    const time = this.time;
    const { root, body, feet, arms, scarf } = this.hero;
    this.world.visible = !title;
    this.display.visible = title;
    const aspect = this.width / this.height;
    const halfWidth = Math.max(title ? 3.85 : 4.1, aspect * (title ? 5.95 : 6.9));
    const halfHeight = halfWidth / aspect;
    this.camera.left = -halfWidth;
    this.camera.right = halfWidth;
    this.camera.top = halfHeight;
    this.camera.bottom = -halfHeight;
    this.camera.updateProjectionMatrix();

    this.shake = Math.max(0, this.shake - dt * 1.4);
    const shake = Math.sin(time * 105) * this.shake;
    if (title) {
      this.camera.position.set(4.7 + Math.sin(time * 0.45) * 0.45, 4.2, 10.5);
      this.camera.lookAt(0, 0.82, 0);
      root.position.set(-0.22, 0.02, 0.14);
      root.rotation.y = 0.21 + Math.sin(time * 0.9) * 0.13;
      root.scale.setScalar(1.47);
      body.rotation.z = Math.sin(time * 2.1) * 0.04;
      body.position.y = Math.sin(time * 2.35) * 0.027;
      arms[0].rotation.z = -0.45 - (0.5 + Math.sin(time * 2.65) * 0.55) ** 2;
      arms[1].rotation.z = 0.38;
      for (const foot of feet) foot.rotation.x = 0;
      this.titleCoins.forEach((coin, i) => {
        coin.position.y = 0.79 + (i % 2) * 0.7 + Math.sin(time * 2.8 + i) * 0.19;
        coin.rotation.y = time * 2.1 + i;
      });
      this.titleEnemy.scale.set(1.16, 1.03 + Math.sin(time * 3.4) * 0.15, 1.12);
      this.titleEnemy.rotation.y = -0.15;
      this.shadow.position.set(-0.22, 0.031, 0.23);
      this.shadow.visible = true;
    } else {
      const viewDt = game.phase === 'paused' ? 0 : dt;
      this.focus.lerp(this.point.set(player.x * 0.38, Math.max(-0.4, player.y * 0.57), player.z), 1 - Math.exp(-12 * viewDt));
      this.camera.position.set(this.focus.x + shake, 8.6 + this.focus.y, this.focus.z + 9.65);
      this.camera.lookAt(this.focus.x, this.focus.y - 0.1, this.focus.z - 5.1);
      root.position.set(player.x, player.y, player.z);
      root.rotation.y = PI - player.vx * 0.073;
      root.scale.copy(unit);
      body.rotation.z = player.vx * 0.02;
      const running = player.platform !== null && game.phase === 'playing';
      body.position.y = running ? Math.abs(Math.sin(game.clock * 15)) * 0.085 : 0;
      feet.forEach((foot, i) => { foot.rotation.x = running ? Math.sin(game.clock * 17 + i * PI) * 0.65 : i ? -0.22 : 0.22; });
      arms.forEach((arm, i) => {
        arm.rotation.x = running ? Math.sin(game.clock * 17 + (1 - i) * PI) * 0.6 : -0.32;
        arm.rotation.z = (i ? 1 : -1) * (running ? 0.36 : 0.65);
      });
      this.islands.forEach((model, i) => {
        const island = game.platforms[i];
        model.visible = Math.abs(island.z - player.z) < 44;
        model.position.set(island.x, island.y, island.z);
      });
      this.coins.forEach((model, i) => {
        const coin = game.coins[i];
        model.visible = !coin.taken && Math.abs(coin.z - player.z) < 41;
        if (!model.visible) return;
        model.position.set(game.platforms[coin.platform].x + coin.offset, coin.y + Math.sin(game.clock * 4 + i * 0.67) * 0.085, coin.z);
        model.rotation.y = game.clock * 4 + i * 0.6;
      });
      this.enemies.forEach((model, i) => {
        const enemy = game.enemies[i];
        model.visible = enemy.alive && Math.abs(enemy.z - player.z) < 40;
        model.position.set(enemy.x, game.platforms[enemy.platform].y, enemy.z);
        const bounce = Math.sin(game.clock * 9 + i) * 0.14;
        model.scale.set(1 - bounce * 0.42, 1 + bounce, 1 - bounce * 0.42);
      });
      this.gate.crystal.rotation.y = game.clock * 2;
      const islandBelow = game.platforms.find(island => Math.abs(island.x - player.x) < island.width / 2
        && Math.abs(island.z - player.z) < island.depth / 2 && island.y <= player.y + 0.1);
      this.shadow.visible = Boolean(islandBelow);
      if (islandBelow) this.shadow.position.set(player.x, islandBelow.y + 0.027, player.z);
    }
    root.visible = title || game.invincible <= 0 || Math.floor(game.invincible * 12) % 2 === 0;
    scarf.rotation.x = Math.sin(time * (title ? 4 : 11)) * 0.14;
    const z = title ? 0 : this.focus.z - 2;
    this.sun.position.set(-5, 10, z + 4);
    this.sun.target.position.set(0, 0, z);
    this.motes.forEach((mote, i) => {
      mote.position.set(Math.sin(i * 3.68 + time * 0.34) * (2.5 + (i % 5) * 0.69), 0.3 + (i % 9) * 0.47 + Math.sin(time + i) * 0.5,
        (title ? 0 : this.focus.z - 10) + Math.cos(i * 7.26 + time * 0.23) * (title ? 3.5 : 13));
      mote.rotation.y = time + i;
    });
    this.updateEffects(game.phase === 'paused' ? 0 : dt);
    this.renderer.render(this.scene, this.camera);
  }

  updateEffects(dt) {
    for (let i = this.effectsList.length - 1; i >= 0; i--) {
      const item = this.effectsList[i];
      item.life -= dt;
      if (item.life <= 0) {
        this.scene.remove(item.mesh);
        this.effectsList.splice(i, 1);
        continue;
      }
      item.vy -= 3.9 * dt;
      item.mesh.position.x += item.vx * dt;
      item.mesh.position.y += item.vy * dt;
      item.mesh.position.z += item.vz * dt;
      item.mesh.rotation.x += 8 * dt;
      item.mesh.scale.setScalar(item.size * Math.min(1, item.life * 4));
    }
    this.camera.updateMatrixWorld();
    for (let i = this.labels.length - 1; i >= 0; i--) {
      const item = this.labels[i];
      item.life -= dt;
      if (item.life <= 0) {
        item.node.remove();
        this.labels.splice(i, 1);
        continue;
      }
      this.point.set(item.x, item.y + (0.82 - item.life) * 1.35, item.z).project(this.camera);
      item.node.style.left = (this.point.x * 0.5 + 0.5) * 100 + '%';
      item.node.style.top = (0.5 - this.point.y * 0.5) * 100 + '%';
      item.node.style.opacity = Math.min(1, item.life * 4);
    }
  }
}

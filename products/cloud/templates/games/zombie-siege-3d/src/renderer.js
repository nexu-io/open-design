import * as THREE from '../vendor/three.module.min.js';
import { ARENA, COLORS, ENEMIES, TAU } from './config.js';

const box = new THREE.BoxGeometry();
const cylinder = new THREE.CylinderGeometry(1, 1, 1, 16);
const joint = new THREE.SphereGeometry(1, 10, 8);
const oct = new THREE.CylinderGeometry(1, 1.03, 1, 8, 1);
const ring = new THREE.RingGeometry(0.93, 1, 40);
const ground = new THREE.PlaneGeometry(1, 1);
const material = (color, shininess = 28, emissive = 0) =>
  new THREE.MeshPhongMaterial({ color, shininess, emissive, emissiveIntensity: 0.72 });
const glow = color => new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide });
const palette = Object.fromEntries(Object.entries(COLORS).map(([name, color]) => [name, material(color)]));
const lights = Object.fromEntries(Object.entries(COLORS).map(([name, color]) => [name, glow(color)]));
const dark = material(0x121e26, 40);
const bolt = material(0x9eb6b8, 85);
const gold = material(0xd6a661, 58);
const armor = material(0x9adfd6, 52);
const jacket = material(0x356a78, 45);
const helmet = material(0xa8e5d9, 68);
const glass = material(0x215568, 95, 0x1f6976);
const enemySkin = [0x8d9c69, 0xcdb674, 0x788473].map(color => material(color));
const enemyCloth = [0x813c43, 0xb56543, 0x655270].map(color => material(color));
const enemyTypes = Object.keys(ENEMIES);

function part(parent, geometry, surface, x, y, z, w, h, d) {
  const mesh = new THREE.Mesh(geometry, surface);
  mesh.position.set(x, y, z);
  mesh.scale.set(w, h, d);
  parent.add(mesh);
  return mesh;
}

function flat(parent, geometry, surface, x, y, z, width, depth = width) {
  const mesh = part(parent, geometry, surface, x, y, z, width, depth, 1);
  mesh.rotation.x = -Math.PI / 2;
  return mesh;
}

function group(parent, x = 0, y = 0, z = 0) {
  const result = new THREE.Group();
  result.position.set(x, y, z);
  parent.add(result);
  return result;
}

function randomizer(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function paintedDeck() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1024;
  const pen = canvas.getContext('2d');
  const random = randomizer(861);
  pen.fillStyle = '#465764';
  pen.fillRect(0, 0, 1024, 1024);
  for (let i = 0; i < 23000; i++) {
    pen.fillStyle = i % 2 ? 'rgba(11,21,25,.2)' : 'rgba(194,191,156,.16)';
    pen.fillRect(random() * 1024, random() * 1024, 1 + random() * 4, 1 + random() * 3);
  }
  const cell = 64;
  for (let i = 0; i <= 1024; i += cell) {
    pen.fillStyle = '#334550';
    pen.fillRect(i, 0, 2, 1024);
    pen.fillRect(0, i, 1024, 2);
    pen.fillStyle = '#586772';
    pen.fillRect(i + 2, 0, 1, 1024);
    pen.fillRect(0, i + 2, 1024, 1);
  }
  pen.strokeStyle = '#8b977f';
  pen.lineWidth = 2;
  pen.strokeRect(56, 56, 912, 912);
  pen.setLineDash([18, 13]);
  pen.strokeStyle = '#97a579';
  pen.beginPath();
  pen.arc(512, 512, 270, 0, TAU);
  pen.stroke();
  pen.setLineDash([]);
  for (let lane = 0; lane < 8; lane++) {
    pen.save();
    pen.translate(512, 512);
    pen.rotate(lane * TAU / 8);
    pen.fillStyle = 'rgba(27,39,48,.62)';
    pen.fillRect(-45, -530, 90, 237);
    for (let i = -39; i <= 36; i += 12) {
      pen.fillStyle = (i + 39) % 24 ? '#252d32' : '#aa8351';
      pen.fillRect(i, -302, 7, 5);
    }
    pen.strokeStyle = 'rgba(221,200,138,.64)';
    pen.lineWidth = 1.5;
    pen.setLineDash([12, 14]);
    pen.beginPath();
    pen.moveTo(0, -530);
    pen.lineTo(0, -315);
    pen.stroke();
    pen.setLineDash([]);
    pen.fillStyle = '#c2a774';
    pen.font = 'bold 17px monospace';
    pen.textAlign = 'center';
    pen.fillText(String(lane + 1).padStart(2, '0'), 0, -360);
    pen.restore();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function vignette(visible) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const pen = canvas.getContext('2d');
  const wash = pen.createRadialGradient(32, 32, 1, 32, 32, 32);
  wash.addColorStop(0, visible);
  wash.addColorStop(1, 'rgba(0,0,0,0)');
  pen.fillStyle = wash;
  pen.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(canvas);
}

function character(parent, type, shadows) {
  const player = type === 'player';
  const index = enemyTypes.indexOf(type);
  const skin = player ? helmet : enemySkin[index];
  const cloth = player ? jacket : enemyCloth[index];
  const root = group(parent);
  const rig = group(root);
  const size = player ? 1 : ENEMIES[type].scale;
  rig.scale.setScalar(size);
  flat(root, ground, shadows, 0, 0.028, 0, size * 1.45);
  part(rig, box, cloth, 0, 0.66, 0, 0.49, 0.49, 0.34);
  part(rig, box, player ? armor : dark, 0, 0.74, 0.17, 0.39, 0.25, 0.09);
  part(rig, joint, skin, 0, 1.04, 0.045, 0.225, 0.217, 0.212);
  part(rig, box, player ? glass : dark, 0, 1.05, 0.23, 0.31, 0.092, 0.055);
  const legs = [];
  const arms = [];
  for (const side of [-1, 1]) {
    const leg = group(rig, side * 0.15, 0.44, 0);
    part(leg, box, dark, 0, -0.19, 0, 0.158, 0.33, 0.19);
    part(leg, box, cloth, 0, -0.37, 0.055, 0.17, 0.10, 0.28);
    legs.push(leg);
    const arm = group(rig, side * 0.295, 0.83, 0);
    part(arm, box, skin, 0, -0.18, 0.08, 0.16, 0.39, 0.19);
    if (!player) part(rig, box, lights.enemy, side * 0.08, 1.055, 0.266, 0.045, 0.035, 0.016);
    arms.push(arm);
  }
  if (player) {
    part(rig, box, armor, 0, 0.73, -0.21, 0.38, 0.38, 0.16);
    part(rig, box, lights.cyan, 0, 0.75, -0.303, 0.21, 0.07, 0.018);
    part(rig, box, dark, 0.2, 0.73, 0.36, 0.16, 0.15, 0.55);
    part(rig, box, bolt, 0.2, 0.77, 0.62, 0.095, 0.09, 0.29);
    flat(root, ring, lights.cyan, 0, 0.046, 0, 0.52);
  } else if (type === 'brute') {
    for (const side of [-1, 1]) part(rig, box, bolt, side * 0.31, 0.84, 0, 0.27, 0.23, 0.38);
  }
  return { root, rig, legs, arms };
}

function pose(model, actor, time, cycle) {
  model.root.position.set(actor.x, 0, actor.z);
  model.root.rotation.y = actor.angle;
  const stride = actor.moving ? Math.sin(time * cycle) : 0;
  model.rig.position.y = Math.abs(stride) * 0.053 + Math.sin(time * 4) * 0.012;
  model.legs[0].rotation.x = stride * 0.54;
  model.legs[1].rotation.x = -stride * 0.54;
  model.arms[0].rotation.x = -0.66 + stride * 0.45;
  model.arms[1].rotation.x = -1.02 - stride * 0.43;
}

export class SiegeRenderer {
  constructor(canvas, overlay) {
    this.canvas = canvas;
    this.overlay = overlay;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(COLORS.sky);
    new THREE.TextureLoader().load('./assets/bg.jpg', texture => {
      texture.colorSpace = THREE.SRGBColorSpace;
      this.scene.background = texture;
    });
    this.webgl = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
    this.webgl.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.65));
    this.webgl.outputColorSpace = THREE.SRGBColorSpace;
    this.camera = new THREE.OrthographicCamera();
    this.camera.near = 0.1;
    this.camera.far = 95;
    this.ray = new THREE.Raycaster();
    this.plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this.point = new THREE.Vector3();
    this.cursor = new THREE.Vector2();
    this.world = group(this.scene);
    this.scene.add(new THREE.HemisphereLight(0xd9f1ff, 0x627284, 1.45));
    this.sun = new THREE.DirectionalLight(0xffba83, 2.1);
    this.sun.position.set(-9, 15, -9);
    this.scene.add(this.sun);
    const rim = new THREE.DirectionalLight(0x69d9ff, 1.15);
    rim.position.set(10, 7, 13);
    this.scene.add(rim);
    this.shadow = new THREE.MeshBasicMaterial({
      map: vignette('rgba(0,8,15,.76)'), transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2,
    });
    this.fx = [];
    this.labels = [];
    this.models = new Map();
    this.drops = new Map();
    this.free = Object.fromEntries(enemyTypes.map(type => [type, []]));
    this.shake = this.flash = 0;
    this.seed = randomizer(4192);
    this.buildArena();
    this.hero = character(this.world, 'player', this.shadow);
    this.preview = Array.from({ length: 13 }, (_, i) =>
      character(this.world, enemyTypes[i % 5 === 0 ? 2 : i % 3 === 0 ? 1 : 0], this.shadow));
    this.resize();
  }

  buildArena() {
    const base = group(this.world);
    const deck = new THREE.MeshPhongMaterial({ map: paintedDeck(), shininess: 18 });
    part(base, box, palette.foundation, 0, -1.1, 0, 21.8, 1.75, 22.3);
    part(base, box, palette.steel, 0, -0.34, 0, 22.2, 0.56, 22.65);
    flat(base, ground, deck, 0, 0.003, 0, 22.05, 22.5);
    for (const side of [-1, 1]) {
      part(base, box, palette.trim, side * 10.91, -0.03, 0, 0.14, 0.13, 22.3);
      part(base, box, palette.trim, 0, -0.03, side * 11.18, 21.8, 0.13, 0.14);
      for (const pos of [-8, -4, 0, 4, 8]) {
        part(base, box, dark, side * 11.04, -0.67, pos, 0.29, 1.07, 1.38);
        part(base, box, lights.cyan, side * 11.22, -0.25, pos, 0.03, 0.07, 0.42);
        part(base, box, dark, pos, -0.69, side * 11.23, 1.48, 1.15, 0.28);
        part(base, box, lights.amber, pos, -0.24, side * 11.38, 0.47, 0.06, 0.03);
      }
    }

    const random = randomizer(92);
    for (const x of [-8, 8]) {
      for (const z of [-8.4, 8.4]) {
        const corner = group(base, x, 0, z);
        corner.rotation.y = Math.atan2(x, z);
        flat(corner, ground, this.shadow, 0, 0.025, 0, 4.3, 3.7);
        part(corner, box, dark, 0, 0.13, 0, 2.7, 0.26, 1.58);
        part(corner, box, palette.steel, 0, 0.46, 0, 2.18, 0.70, 1.18);
        part(corner, box, palette.trim, 0, 0.84, 0, 2.34, 0.11, 1.26);
        part(corner, box, lights.amber, 0, 0.53, -0.61, 0.46, 0.11, 0.028);
        for (let i = -2; i <= 2; i++) part(corner, box, dark, i * 0.32, 0.92, 0.07, 0.11, 0.08, 0.69);
        part(corner, cylinder, bolt, 0.86, 1.42, 0.36, 0.045, 1.1, 0.045);
        part(corner, joint, lights.enemy, 0.86, 1.96, 0.36, 0.087, 0.087, 0.087);
      }
    }
    for (let i = 0; i < 22; i++) {
      const a = i * TAU / 22 + random() * 0.12;
      const radius = 8.9 + random() * 1.2;
      const w = 0.13 + random() * 0.32;
      const x = Math.sin(a) * radius;
      const z = Math.cos(a) * radius;
      const debris = part(base, box, i % 4 ? palette.steel : gold, x, w * 0.3, z, w * 1.8, w * 0.6, w);
      debris.rotation.y = a;
    }

    const core = group(this.world);
    flat(core, ground, this.shadow, 0, 0.014, 0, 4.8);
    part(core, oct, dark, 0, 0.17, 0, 1.72, 0.34, 1.72);
    part(core, oct, palette.trim, 0, 0.43, 0, 1.35, 0.28, 1.35);
    part(core, oct, palette.steel, 0, 0.62, 0, 1.18, 0.18, 1.18);
    part(core, cylinder, dark, 0, 0.85, 0, 0.85, 0.41, 0.85);
    this.coreEnergy = part(core, cylinder, glass, 0, 1.2, 0, 0.64, 0.83, 0.64);
    this.coreBeacon = part(core, joint, lights.cyan, 0, 1.38, 0, 0.38, 0.59, 0.38);
    part(core, oct, bolt, 0, 1.65, 0, 0.76, 0.14, 0.76);
    this.coreRotor = group(core, 0, 0.73, 0);
    flat(this.coreRotor, ring, lights.cyan, 0, 0.004, 0, 1.08);
    for (let i = 0; i < 8; i++) {
      const angle = i * TAU / 8;
      const strut = group(core, Math.sin(angle) * 0.89, 0, Math.cos(angle) * 0.89);
      strut.rotation.y = angle;
      part(strut, box, palette.steel, 0, 0.95, 0, 0.18, 0.61, 0.19);
      part(strut, box, lights.cyan, 0, 1.1, 0.108, 0.065, 0.17, 0.024);
      if (i % 2 === 0) part(this.coreRotor, box, lights.amber, Math.sin(angle), 0, Math.cos(angle), 0.12, 0.07, 0.13);
    }
    flat(core, ring, lights.cyan, 0, 0.019, 0, 1.93);

    this.wallModels = Array.from({ length: 8 }, (_, i) => {
      const a = i * TAU / 8;
      const wall = group(this.world, Math.sin(a) * ARENA.wallRadius, 0, -Math.cos(a) * ARENA.wallRadius);
      wall.rotation.y = -a;
      part(wall, box, palette.steel, 0, 0.10, 0, 1.72, 0.2, 0.42);
      part(wall, box, lights.mint, 0, 0.21, 0, 1.28, 0.025, 0.065);
      const raised = group(wall);
      part(raised, box, dark, 0, 0.45, 0, 1.55, 0.67, 0.28);
      part(raised, box, palette.trim, 0, 0.72, 0, 1.6, 0.12, 0.34);
      for (const x of [-0.57, 0.57]) part(raised, box, armor, x, 0.43, -0.16, 0.25, 0.48, 0.13);
      return raised;
    });

    this.traps = Array.from({ length: 8 }, (_, i) => {
      const a = i * TAU / 8;
      const plate = group(this.world, Math.sin(a) * 4.9, 0, -Math.cos(a) * 4.9);
      plate.rotation.y = -a;
      part(plate, box, dark, 0, 0.055, 0, 1.43, 0.11, 0.54);
      for (const x of [-0.48, -0.16, 0.16, 0.48]) part(plate, box, lights.violet, x, 0.122, 0, 0.11, 0.035, 0.36);
      return plate;
    });
    this.pads = new Map();
  }

  makePad(zone) {
    const pad = group(this.world, zone.x, 0, zone.z);
    const accent = lights[zone.color];
    flat(pad, ground, this.shadow, 0, 0.02, 0, 2.8);
    part(pad, oct, dark, 0, 0.09, 0, 0.95, 0.18, 0.95);
    part(pad, oct, palette.steel, 0, 0.18, 0, 0.84, 0.10, 0.84);
    flat(pad, ring, accent, 0, 0.243, 0, 0.76);
    for (const x of [-0.53, 0.53]) part(pad, box, accent, x, 0.24, 0, 0.07, 0.045, 0.33);
    const device = group(pad, 0, 0.22);
    const turret = group(device, 0, 1.04);
    if (zone.id === 'tower') {
      part(device, oct, palette.steel, 0, 0.2, 0, 0.52, 0.37, 0.52);
      part(device, cylinder, bolt, 0, 0.61, 0, 0.23, 0.7, 0.23);
      part(turret, box, armor, 0, 0.13, 0, 0.7, 0.35, 0.64);
      part(turret, box, accent, 0, 0.11, 0.34, 0.28, 0.10, 0.08);
      for (const x of [-0.20, 0.20]) part(turret, box, bolt, x, 0.13, 0.59, 0.105, 0.10, 0.64);
    } else {
      part(device, box, palette.steel, 0, 0.21, 0, 0.89, 0.38, 0.60);
      part(device, box, palette.trim, 0, 0.43, 0, 0.91, 0.09, 0.65);
      part(device, box, accent, 0, 0.22, 0.314, 0.32, 0.09, 0.027);
    }
    const marks = Array.from({ length: 3 }, (_, i) =>
      part(pad, box, accent, (i - 1) * 0.22, 0.28, 0.59, 0.14, 0.04, 0.055));
    const label = document.createElement('div');
    label.className = 'pad-label';
    label.dataset.kind = zone.id;
    this.overlay.append(label);
    const model = { device, marks, turret, label };
    this.pads.set(zone.id, model);
    return model;
  }

  resize() {
    const { clientWidth: width, clientHeight: height } = this.canvas;
    this.width = width;
    this.height = height;
    if (!width || !height) return;
    this.webgl.setSize(width, height, false);
  }

  project(x, y, z) {
    this.point.set(x, y, z * this.world.scale.z).project(this.camera);
    return [(this.point.x + 1) * this.width / 2, (1 - this.point.y) * this.height / 2];
  }

  worldPoint(x, y) {
    const bounds = this.canvas.getBoundingClientRect();
    this.cursor.set((x - bounds.left) / bounds.width * 2 - 1, 1 - (y - bounds.top) / bounds.height * 2);
    this.ray.setFromCamera(this.cursor, this.camera);
    this.ray.ray.intersectPlane(this.plane, this.point);
    return { x: this.point.x, z: this.point.z / this.world.scale.z };
  }

  cameraFrame(title, dt, time) {
    const aspect = this.width / (this.height || 1);
    const portrait = aspect < 0.85;
    const height = portrait ? Math.max(22.1 / aspect, 27) : Math.max(27, 23 / aspect);
    this.world.scale.z = portrait ? 1.36 : 1.02;
    const width = height * aspect;
    this.camera.left = -width / 2;
    this.camera.right = width / 2;
    this.camera.top = height / 2;
    this.camera.bottom = -height / 2;
    this.camera.updateProjectionMatrix();
    this.shake = Math.max(0, this.shake - dt * 1.75);
    const x = title && !portrait && aspect > 1.25 ? -5.7 : 0;
    const z = title && portrait ? 4.7 : portrait ? 0.65 : 0.2;
    const sway = title ? Math.sin(time * 0.44) * 0.58 : 0;
    const jolt = this.shake * Math.sin(time * 102);
    this.camera.position.set(x + sway + jolt, 25, z + 16 - jolt * 0.4);
    this.camera.lookAt(x + jolt, 0, z);
    this.camera.updateMatrixWorld();
  }

  updateActors(game, time, title) {
    const { player } = game;
    pose(this.hero, title ? { ...player, x: Math.sin(time * 0.9) * 0.7, angle: Math.PI + Math.sin(time) * 0.75, moving: true } : player, time, 13);
    const live = new Set();
    for (const enemy of game.enemies) {
      live.add(enemy.id);
      let model = this.models.get(enemy.id);
      if (!model) {
        model = this.free[enemy.type].pop() || character(this.world, enemy.type, this.shadow);
        model.type = enemy.type;
        this.models.set(enemy.id, model);
      }
      model.root.visible = !title;
      const struck = game.time - enemy.hitAt < 0.105;
      pose(model, enemy, game.time + enemy.id * 0.22, enemy.type === 'runner' ? 16 : 9);
      model.rig.scale.setScalar(ENEMIES[enemy.type].scale * (struck ? 1.10 : 1));
    }
    for (const [id, model] of this.models) {
      if (live.has(id)) continue;
      model.root.visible = false;
      this.free[model.type].push(model);
      this.models.delete(id);
    }
    this.preview.forEach((model, i) => {
      model.root.visible = title;
      if (!title) return;
      const a = i * TAU / 13 + Math.sin(time * 0.48 + i) * 0.087;
      const r = 6.1 + (i % 4) * 1.09 + Math.sin(time * 0.9 + i) * 0.52;
      pose(model, { x: Math.sin(a) * r, z: Math.cos(a) * r, angle: a + Math.PI, moving: true }, time + i, 7);
    });

    for (const [drop, model] of this.drops) {
      if (title || !game.salvage.includes(drop)) {
        this.world.remove(model);
        this.drops.delete(drop);
      }
    }
    if (!title) for (const drop of game.salvage) {
      let model = this.drops.get(drop);
      if (!model) {
        model = group(this.world, drop.x, 0, drop.z);
        flat(model, ring, lights.amber, 0, 0.052, 0, 0.34);
        part(model, box, gold, 0, 0.31, 0, 0.27, 0.27, 0.27).rotation.z = 0.57;
        part(model, box, lights.amber, 0, 0.33, 0, 0.1, 0.30, 0.29);
        this.drops.set(drop, model);
      }
      model.position.y = Math.sin(time * 4.7 + drop.x) * 0.06 + 0.06;
      model.rotation.y = time * 1.6;
    }
  }

  addEffect(mesh, life, velocity = null, grow = 0) {
    this.fx.push({ mesh, life, remaining: life, velocity, grow });
  }

  flare(x, z, color, radius, life) {
    const surface = new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    const mesh = flat(this.world, ring, surface, x, 0.094, z, 0.3);
    this.addEffect(mesh, life, null, radius);
  }

  sparks(x, z, color, amount, speed = 3) {
    const surface = glow(color);
    for (let i = 0; i < amount; i++) {
      const angle = this.seed() * TAU;
      const size = 0.035 + this.seed() * 0.08;
      const mesh = part(this.world, box, surface, x, 0.53 + this.seed() * 0.45, z, size, size, size);
      const dx = Math.cos(angle) * speed * this.seed();
      const dz = Math.sin(angle) * speed * this.seed();
      this.addEffect(mesh, 0.27 + this.seed() * 0.32, new THREE.Vector3(dx, 1 + this.seed() * 2.3, dz));
    }
  }

  pop(text, x, z, kind) {
    const label = document.createElement('span');
    label.className = 'floater ' + kind;
    label.textContent = text;
    this.overlay.append(label);
    this.labels.push({ label, x, z, life: 0.83 });
  }

  event(evt) {
    const { x, z } = evt;
    switch (evt.type) {
      case 'shot': {
        const dx = evt.toX - x;
        const dz = evt.toZ - z;
        const length = Math.hypot(dx, dz);
        const y = evt.height * 0.73 + 0.19;
        const beam = part(this.world, box, evt.source === 'tower' ? lights.cyan : lights.amber,
          x + dx / 2, y, z + dz / 2, 0.047, 0.051, length);
        beam.rotation.y = evt.angle;
        this.addEffect(beam, 0.071);
        this.sparks(x + Math.sin(evt.angle) * 0.62, z + Math.cos(evt.angle) * 0.62, COLORS.amber, 2);
        break;
      }
      case 'hit':
        this.sparks(x, z, COLORS.amber, 3);
        break;
      case 'kill':
        this.sparks(x, z, COLORS.enemy, evt.brute ? 15 : 8, 4.1);
        this.pop('+' + evt.points + (evt.combo > 1 ? ' · ×' + evt.combo : ''), x, z, 'hit');
        this.shake = Math.max(this.shake, evt.brute ? 0.22 : 0.055);
        break;
      case 'impact':
        this.sparks(x, z, evt.core ? COLORS.enemy : COLORS.mint, 7);
        if (evt.core) {
          this.shake = 0.28;
          this.flash = 0.27;
        }
        break;
      case 'trap':
        this.flare(x, z, COLORS.violet, 1.02, 0.35);
        this.sparks(x, z, COLORS.violet, 5);
        break;
      case 'pulse':
        this.flare(x, z, COLORS.cyan, ARENA.pulseRadius, 0.57);
        this.sparks(x, z, COLORS.cyan, 18, 7);
        this.shake = 0.35;
        break;
      case 'build':
        this.flare(x, z, COLORS.mint, 2, 0.57);
        this.sparks(x, z, COLORS.mint, 13);
        this.pop('UPGRADE ' + evt.rank, x, z, 'gain');
        break;
      case 'collect':
        this.pop('+' + evt.value + ' SCRAP', x, z, 'gain');
        break;
    }
  }

  clear() {
    while (this.fx.length) this.removeEffect(this.fx.pop());
    for (const { label } of this.labels) label.remove();
    this.labels.length = 0;
    this.shake = this.flash = 0;
    for (const model of this.models.values()) {
      model.root.visible = false;
      this.free[model.type].push(model);
    }
    this.models.clear();
  }

  removeEffect({ mesh }) {
    this.world.remove(mesh);
    if (!Object.values(lights).includes(mesh.material)) {
      // Sparks share one material within their burst and do not allocate shader variants.
      if (mesh.geometry === ring) mesh.material.dispose();
    }
  }

  updateEffects(dt) {
    for (let i = this.fx.length - 1; i >= 0; i--) {
      const effect = this.fx[i];
      const { mesh, grow, life, velocity } = effect;
      effect.remaining -= dt;
      if (effect.remaining <= 0) {
        this.removeEffect(effect);
        this.fx.splice(i, 1);
        continue;
      }
      const ratio = effect.remaining / life;
      if (grow) {
        mesh.scale.set(grow * (1 - ratio) + 0.3, grow * (1 - ratio) + 0.3, 1);
        mesh.material.opacity = ratio;
      }
      if (velocity) {
        mesh.position.addScaledVector(velocity, dt);
        velocity.y -= dt * 8;
        mesh.rotation.x += dt * 10;
      }
    }
    for (let i = this.labels.length - 1; i >= 0; i--) {
      const item = this.labels[i];
      item.life -= dt;
      if (item.life <= 0) {
        item.label.remove();
        this.labels.splice(i, 1);
        continue;
      }
      const [x, y] = this.project(item.x, 1.1 + (0.83 - item.life) * 1.65, item.z);
      item.label.style.transform = `translate(${x}px,${y}px) translate(-50%,-50%)`;
      item.label.style.opacity = Math.min(1, item.life * 3.3);
    }
    this.flash = Math.max(0, this.flash - dt * 1.6);
    this.canvas.parentElement.style.setProperty('--impact', this.flash);
  }

  render(game, dt, time) {
    const title = game.phase === 'title';
    const liveTime = title ? time : game.time;
    this.cameraFrame(title, dt, time);
    this.sun.color.setHex(game.stage.tint);
    this.updateActors(game, liveTime, title);
    this.coreBeacon.scale.y = 0.59 + Math.sin(liveTime * 2.8) * 0.06;
    this.coreBeacon.material = game.core <= 30 ? lights.enemy : lights.cyan;
    this.coreRotor.rotation.y = liveTime * 0.52;
    this.wallModels.forEach((wall, i) => {
      wall.visible = title || game.walls[i] > 0;
      wall.scale.y = title ? 0.74 : Math.max(0.42, Math.min(1.25, 0.45 + game.walls[i] / 85));
    });
    this.traps.forEach(plate => { plate.visible = title || game.builds[1].rank > 0; });
    for (const zone of game.builds) {
      const pad = this.pads.get(zone.id) || this.makePad(zone);
      pad.device.visible = title || zone.rank > 0;
      pad.turret.rotation.y = zone.angle ?? (title ? Math.sin(time) : Math.PI);
      pad.marks.forEach((mark, i) => { mark.visible = title || i < zone.rank; });
      pad.label.hidden = !['playing', 'paused'].includes(game.phase);
      if (!pad.label.hidden) {
        const [x, y] = this.project(zone.x, zone.id === 'tower' && zone.rank ? 1.85 : 0.83, zone.z);
        pad.label.style.transform = `translate(${x}px,${y}px) translate(-50%,-100%)`;
        const selected = game.zone === zone;
        const maxed = zone.rank === zone.cost.length;
        const cost = zone.cost[zone.rank];
        const text = maxed ? zone.name + ' · MAX' : zone.name + ' · ' + cost;
        if (pad.label.textContent !== text) pad.label.textContent = text;
        pad.label.classList.toggle('near', selected);
        pad.label.classList.toggle('funded', maxed || game.scrap >= cost);
        pad.label.style.setProperty('--hold', selected && !game.builtHere ? game.hold : 0);
      }
    }
    this.updateEffects(dt);
    this.webgl.render(this.scene, this.camera);
  }
}

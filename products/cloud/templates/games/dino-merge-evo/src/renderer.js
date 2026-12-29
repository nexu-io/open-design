import * as THREE from '../vendor/three.module.min.js';
import { BOARD, DINOS, PALETTE, cellPosition } from './config.js';

const sphere = new THREE.SphereGeometry(1, 16, 12);
const cone = new THREE.ConeGeometry(1, 1, 8);
const rock = new THREE.IcosahedronGeometry(1, 0);
const box = new THREE.BoxGeometry(1, 1, 1);
const cylinder = new THREE.CylinderGeometry(1, 1, 1, 32);
const materials = new Map();
const up = new THREE.Vector3(0, 1, 0);

function matte(color, roughness = 0.58) {
  const id = color + '/' + roughness;
  if (!materials.has(id)) materials.set(id, new THREE.MeshStandardMaterial({ color, roughness }));
  return materials.get(id);
}

function mesh(parent, geometry, material, x, y, z, sx = 1, sy = 1, sz = 1) {
  const part = new THREE.Mesh(geometry, material);
  part.position.set(x, y, z);
  part.scale.set(sx, sy, sz);
  parent.add(part);
  return part;
}

function roundedBlock(width, depth, height, radius, material) {
  const shape = new THREE.Shape();
  const x = width / 2 - radius;
  const y = depth / 2 - radius;
  shape.moveTo(-x, -y);
  shape.lineTo(x, -y);
  shape.lineTo(x, y);
  shape.lineTo(-x, y);
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: height - radius * 2, bevelEnabled: true, bevelSegments: 2,
    bevelThickness: radius, bevelSize: radius, steps: 1,
  });
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(0, -(height - radius * 2) / 2, 0);
  const block = new THREE.Mesh(geometry, material);
  block.receiveShadow = true;
  return block;
}

function pointBetween(parent, geometry, material, start, end, radiusX, radiusZ = radiusX) {
  const a = new THREE.Vector3(...start);
  const b = new THREE.Vector3(...end);
  const direction = b.clone().sub(a);
  const center = a.lerp(b, 0.5);
  const part = mesh(parent, geometry, material, center.x, center.y, center.z,
    radiusX, direction.length(), radiusZ);
  part.quaternion.setFromUnitVectors(up, direction.normalize());
  return part;
}

function buildDino(tier) {
  const info = DINOS[tier - 1];
  const giant = info.look === 'rex' || info.look === 'ember';
  const hunter = giant || info.look === 'raptor';
  const skin = matte(info.skin, 0.46);
  const belly = matte(info.belly, 0.52);
  const crest = matte(info.crest, 0.5);
  const black = matte(0x211817, 0.55);
  const bone = matte(0xffe5b1, 0.42);
  const iris = matte(0xffba47, 0.32);
  const bodyY = hunter ? (giant ? 0.99 : 0.76) : 0.56;
  const bodyWidth = hunter ? 0.32 : 0.4;
  const model = new THREE.Group();
  const body = mesh(model, sphere, skin, 0, bodyY, -0.09, bodyWidth, 0.39, 0.63);
  body.castShadow = true;
  mesh(model, sphere, belly, 0, bodyY - 0.13, 0.02, bodyWidth * 0.9, 0.27, 0.49);
  const tail = new THREE.Group();
  tail.position.set(0, bodyY + 0.02, -0.49);
  model.add(tail);
  mesh(tail, sphere, skin, 0, -0.04, -0.20, bodyWidth * 0.75, 0.19, 0.44).rotation.x = -0.19;
  pointBetween(tail, cone, skin, [0, -0.11, -0.41], [0.08, 0.06, giant ? -1.18 : -0.92], 0.14);
  if (info.look === 'armor') mesh(tail, rock, crest, 0.075, 0.01, -0.83, 0.23, 0.18, 0.22);

  const legs = [];
  for (const side of [-1, 1]) {
    const leg = new THREE.Group();
    leg.position.set(side * bodyWidth * 0.78, bodyY - 0.02, -0.25);
    model.add(leg);
    legs.push(leg);
    mesh(leg, sphere, skin, 0, -bodyY * 0.28, 0.02, 0.17, bodyY * 0.42, 0.21).rotation.x = -0.25;
    mesh(leg, sphere, crest, 0, -bodyY * 0.66, -0.08, 0.096, bodyY * 0.31, 0.11);
    mesh(leg, sphere, skin, 0, -bodyY + 0.075, 0.025, 0.13, 0.09, 0.21);
    for (const toe of [-1, 0, 1]) {
      mesh(leg, sphere, bone, toe * 0.066, -bodyY + 0.05, 0.18, 0.028, 0.024, 0.071);
    }
    const front = new THREE.Group();
    front.position.set(side * bodyWidth * 0.76, bodyY - 0.08, 0.31);
    model.add(front);
    legs.push(front);
    if (hunter) {
      mesh(front, sphere, skin, 0, -0.085, 0.055, 0.068, 0.14, 0.078).rotation.x = -0.4;
      mesh(front, sphere, belly, 0, -0.16, 0.145, 0.054, 0.039, 0.102);
    } else {
      mesh(front, sphere, skin, 0, -0.22, 0.02, 0.13, 0.26, 0.14);
      mesh(front, sphere, belly, 0, -0.42, 0.075, 0.12, 0.08, 0.16);
    }
    for (let spot = 0; spot < 4; spot++) {
      const mark = mesh(model, sphere, crest, side * (bodyWidth * 0.94 - spot * 0.011),
        bodyY + 0.12 + (spot % 2) * 0.077, -0.38 + spot * 0.16, 0.031, 0.053, 0.068);
      mark.rotation.x = -0.34;
    }
  }

  const head = new THREE.Group();
  head.position.set(0, bodyY + (hunter ? 0.38 : 0.13), 0.42);
  model.add(head);
  mesh(model, sphere, skin, 0, bodyY + 0.17, 0.31, hunter ? 0.22 : 0.31, 0.34, 0.3);
  const skullWidth = giant ? 0.33 : hunter ? 0.214 : 0.28;
  const snoutLength = giant ? 0.42 : 0.27;
  const skull = mesh(head, sphere, skin, 0, 0.065, 0.02, skullWidth, giant ? 0.33 : 0.235, 0.33);
  skull.castShadow = true;
  const muzzle = mesh(head, sphere, skin, 0, 0.006, snoutLength * 0.62, skullWidth * 0.9, giant ? 0.19 : 0.133, snoutLength);
  muzzle.rotation.x = -0.1;
  mesh(head, sphere, black, 0, -0.103, snoutLength * 0.65, skullWidth * 0.86, 0.045, snoutLength * 0.86);
  const jaw = new THREE.Group();
  jaw.position.set(0, -0.121, 0.04);
  head.add(jaw);
  mesh(jaw, sphere, belly, 0, -0.044, snoutLength * 0.63, skullWidth * 0.84, 0.072, snoutLength * 0.9);

  for (const side of [-1, 1]) {
    mesh(head, sphere, black, side * skullWidth * 0.89, 0.109, 0.158, 0.064, 0.092, 0.09);
    mesh(head, sphere, iris, side * skullWidth * 1.02, 0.112, 0.167, 0.034, 0.061, 0.059);
    mesh(head, sphere, black, side * skullWidth * 1.09, 0.113, 0.176, 0.016, 0.044, 0.023);
    mesh(head, sphere, bone, side * skullWidth * 1.12, 0.137, 0.189, 0.01, 0.016, 0.015);
    mesh(head, sphere, crest, side * skullWidth * 0.89, 0.185, 0.136, 0.069, 0.054, 0.129).rotation.x = -0.31;
    mesh(head, sphere, black, side * skullWidth * 0.53, 0.095, snoutLength * 1.38, 0.023, 0.018, 0.029);
    if (hunter) {
      for (let tooth = 0; tooth < 4; tooth++) {
        const z = 0.16 + tooth * snoutLength * 0.29;
        const x = side * skullWidth * (0.77 - tooth * 0.1);
        pointBetween(head, cone, bone, [x, -0.086, z], [x, -0.145, z + 0.014], giant ? 0.028 : 0.02);
      }
    }
    if (info.look === 'horn') {
      mesh(head, sphere, crest, side * 0.175, 0.13, -0.14, 0.27, 0.39, 0.1).rotation.z = -side * 0.45;
      pointBetween(head, cone, bone, [side * 0.17, 0.2, 0.16], [side * 0.32, 0.42, 0.57], 0.085);
    }
  }

  if (info.look === 'horn') {
    pointBetween(head, cone, bone, [0, 0.07, 0.43], [0, 0.24, 0.54], 0.057);
  }
  if (info.look === 'plates' || giant) {
    for (let index = 0; index < 6; index++) {
      const z = 0.32 - index * 0.19;
      const size = (6 - index) * 0.022;
      const plate = mesh(model, rock, crest, 0, bodyY + 0.35 - index * 0.02, z,
        giant ? 0.095 : 0.11, size * (giant ? 1.6 : 2.8), 0.122);
      plate.rotation.x = -0.2 - index * 0.06;
    }
  }
  if (info.look === 'armor') {
    for (const side of [-1, 0, 1]) {
      for (let index = 0; index < 4; index++) {
        mesh(model, rock, crest, side * 0.28, bodyY + 0.35 - Math.abs(side) * 0.12,
          0.33 - index * 0.25, 0.19, 0.15, 0.17);
      }
    }
  }
  return { model, tail, head, jaw, legs };
}

function randomSource(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function shadowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const context = canvas.getContext('2d');
  const fade = context.createRadialGradient(32, 32, 2, 32, 32, 30);
  fade.addColorStop(0, 'rgba(15,22,15,.78)');
  fade.addColorStop(0.5, 'rgba(15,22,15,.38)');
  fade.addColorStop(1, 'rgba(15,22,15,0)');
  context.fillStyle = fade;
  context.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(canvas);
}

const flat = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
const ring = new THREE.RingGeometry(0.81, 1, 32).rotateX(-Math.PI / 2);
const barGeometry = new THREE.PlaneGeometry(1, 1);

export class Renderer {
  constructor(canvas, effects) {
    this.canvas = canvas;
    this.effects = effects;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x526b51);
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.gl.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.gl.outputColorSpace = THREE.SRGBColorSpace;
    this.gl.toneMapping = THREE.ACESFilmicToneMapping;
    this.gl.toneMappingExposure = 1.38;
    this.gl.shadowMap.enabled = true;
    this.gl.shadowMap.type = THREE.PCFSoftShadowMap;
    this.camera = new THREE.OrthographicCamera(-3, 3, 5, -5, 0.1, 40);
    this.clock = 0;
    this.shake = 0;
    this.units = new Map();
    this.popups = [];
    this.bursts = [];
    this.target = new THREE.Vector3();
    this.projected = new THREE.Vector3();
    this.ray = new THREE.Raycaster();
    this.floor = new THREE.Plane(up, -0.01);
    this.raisedFloor = new THREE.Plane(up, -0.42);
    this.intersection = new THREE.Vector3();
    this.pointer = new THREE.Vector2();
    this.shadowMat = new THREE.MeshBasicMaterial({
      map: shadowTexture(), transparent: true, opacity: 0.83, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2,
    });
    new THREE.TextureLoader().load('./assets/bg.jpg', texture => {
      texture.colorSpace = THREE.SRGBColorSpace;
      this.scene.background = texture;
    });
    this.light();
    this.makeBoard();
    this.makeShowcase();
    this.makeParticles();
  }

  light() {
    this.scene.add(new THREE.HemisphereLight(0xfff3cd, 0x5f7768, 2.05));
    const sun = new THREE.DirectionalLight(0xffe1ac, 2.8);
    sun.position.set(-3, 8, 5);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    Object.assign(sun.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5, near: 1, far: 20 });
    sun.shadow.normalBias = 0.034;
    sun.shadow.bias = -0.0003;
    this.scene.add(sun);
    const rim = new THREE.DirectionalLight(0xaeffe9, 2.25);
    rim.position.set(4, 3, -6);
    this.scene.add(rim);
  }

  makeBoard() {
    const { rows, columns, spacing, gap } = BOARD;
    this.board = new THREE.Group();
    this.scene.add(this.board);
    const width = columns * spacing + 0.43;
    const depth = (gap + (rows - 1) * spacing) * 2 + 1.35;
    for (const [height, y, color, bevel] of [[0.36, -0.42, 0x312c23, 0.15], [0.28, -0.2, 0x546043, 0.11]]) {
      const layer = roundedBlock(width, depth, height, bevel, matte(color));
      layer.position.y = y;
      this.board.add(layer);
    }
    const seam = roundedBlock(width + 0.035, depth + 0.035, 0.09, 0.036, matte(0x8d7950));
    seam.position.y = -0.355;
    this.board.add(seam);
    const divider = roundedBlock(width - 0.4, 0.33, 0.1, 0.04, matte(0x4c6750));
    divider.position.y = -0.02;
    this.board.add(divider);
    for (let slot = -4; slot <= 4; slot++) {
      const inset = mesh(this.board, box, matte(slot === 0 ? 0xffc56e : 0x99a77a, 0.37),
        slot * 0.44, 0.035, 0, 0.095, 0.015, 0.095);
      inset.rotation.y = Math.PI / 4;
    }
    this.cells = { ally: [], foe: [] };
    const colors = { ally: [0x456958, 0x537963], foe: [0x6d5944, 0x7b654d] };
    for (const side of ['ally', 'foe']) {
      const geometry = roundedBlock(spacing - 0.067, spacing - 0.067, 0.12, 0.055, matte(0xffffff)).geometry;
      const glowGeo = new THREE.RingGeometry(0.49, 0.51, 4, 1, Math.PI / 4).rotateX(-Math.PI / 2);
      for (let index = 0; index < columns * rows; index++) {
        const { x, z } = cellPosition(index, side);
        const material = matte(colors[side][(index + Math.floor(index / columns)) % 2]).clone();
        const tile = mesh(this.board, geometry, material, x, -0.058, z);
        tile.receiveShadow = true;
        const indicator = mesh(this.board, glowGeo, new THREE.MeshBasicMaterial({
          color: side === 'ally' ? PALETTE.friendly : PALETTE.hostile, transparent: true, opacity: 0.65,
        }), x, 0.013, z, 1.35, 1, 1.35);
        indicator.visible = false;
        this.cells[side].push({ tile, indicator });
        for (const corner of [-1, 1]) {
          mesh(this.board, box, matte(side === 'ally' ? 0x87aa7a : 0xb09970),
            x + corner * 0.39, 0.006, z + 0.4, 0.046, 0.012, 0.045);
        }
      }
    }
    this.decorate(this.board, false);
  }

  decorate(parent, showcase) {
    const random = randomSource(showcase ? 70 : 109);
    const count = showcase ? 29 : 22;
    for (let index = 0; index < count; index++) {
      const angle = index / count * Math.PI * 2 + random() * 0.2;
      const x = showcase ? Math.cos(angle) * (1.86 + random() * 0.36) : (index % 2 ? -1 : 1) * (2.48 + random() * 0.28);
      const z = showcase ? Math.sin(angle) * (1.33 + random() * 0.32) : (random() - 0.5) * 6.9;
      const height = 0.16 + random() * 0.31;
      const stone = mesh(parent, rock, matte(index % 3 ? 0x6b7659 : 0x9a9875),
        x, -0.25, z, height * 0.85, height, height * 0.85);
      stone.rotation.set(random(), random() * 6, random());
      if (index % 2 === 0) continue;
      for (let leaf = 0; leaf < 4; leaf++) {
        const azimuth = random() * Math.PI * 2;
        const spread = 0.19 + random() * 0.23;
        const y = (showcase && z < 0 ? 0.27 : 0.12) + random() * 0.42;
        const frond = mesh(parent, sphere, matte(leaf % 2 ? 0x4e853b : 0x739643, 0.66),
          x + Math.cos(azimuth) * spread * 0.45, y * 0.39 - 0.17, z + Math.sin(azimuth) * spread * 0.45, 0.085, y, 0.035);
        frond.quaternion.setFromUnitVectors(up, new THREE.Vector3(Math.cos(azimuth) * spread, y, Math.sin(azimuth) * spread).normalize());
      }
    }
  }

  makeShowcase() {
    this.showcase = new THREE.Group();
    this.scene.add(this.showcase);
    const base = roundedBlock(4.9, 3.5, 0.39, 0.18, matte(0x635940, 0.77));
    base.position.y = -0.39;
    this.showcase.add(base);
    const moss = roundedBlock(4.61, 3.2, 0.25, 0.11, matte(0x587049, 0.8));
    moss.position.y = -0.17;
    this.showcase.add(moss);
    this.decorate(this.showcase, true);
    this.hero = [
      { rig: buildDino(4), x: -0.24, z: -0.33, scale: 1.86, angle: 0.80 },
      { rig: buildDino(2), x: 1.02, z: 0.86, scale: 1.21, angle: -0.51 },
    ];
    for (const { rig, x, z, scale } of this.hero) {
      rig.model.position.set(x, -0.015, z);
      rig.model.scale.setScalar(scale);
      this.showcase.add(rig.model);
      mesh(this.showcase, flat, this.shadowMat, x, -0.034, z, 1.9 * scale, 1, 1.25 * scale);
    }
  }

  makeParticles() {
    this.particleCount = 180;
    this.particleMesh = new THREE.InstancedMesh(rock, new THREE.MeshBasicMaterial(), this.particleCount);
    this.particleMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.particleMesh.count = 0;
    this.particleMesh.frustumCulled = false;
    this.scene.add(this.particleMesh);
    this.particleTransform = new THREE.Object3D();
    this.particleColor = new THREE.Color();
    this.random = randomSource(509);
  }

  cameraFrame(title) {
    const width = this.canvas.clientWidth;
    const height = this.canvas.clientHeight;
    if (width !== this.width || height !== this.height) {
      this.width = width;
      this.height = height;
      this.gl.setSize(width, height, false);
    }
    const aspect = width / Math.max(1, height);
    const vertical = Math.max(title ? 8.7 : 9.85, (title ? 5.3 : 5.95) / aspect);
    this.camera.left = -vertical * aspect / 2;
    this.camera.right = -this.camera.left;
    this.camera.top = vertical / 2;
    this.camera.bottom = -this.camera.top;
    this.camera.updateProjectionMatrix();
    const viewY = title ? 4.6 : 7.2;
    const viewZ = title ? 8.7 : 7.7;
    const offset = Math.sin(this.clock * 91) * this.shake;
    this.camera.position.set(title ? Math.sin(this.clock * 0.55) * 0.68 : offset, viewY, viewZ);
    this.target.set(offset * 0.3, title ? 0.99 : 0.035, 0);
    this.camera.lookAt(this.target);
    this.camera.updateMatrixWorld();
  }

  cellAt(clientX, clientY, formation) {
    const rect = this.canvas.getBoundingClientRect();
    this.pointer.set((clientX - rect.left) / rect.width * 2 - 1, 1 - (clientY - rect.top) / rect.height * 2);
    this.ray.setFromCamera(this.pointer, this.camera);
    const ground = this.indexOn(this.floor);
    if (!formation || formation[ground]) return ground;
    const raised = this.indexOn(this.raisedFloor);
    return formation[raised] ? raised : ground;
  }

  indexOn(plane) {
    const point = this.ray.ray.intersectPlane(plane, this.intersection);
    if (!point) return -1;
    const { spacing, columns, rows, gap } = BOARD;
    const col = Math.round(point.x / spacing + (columns - 1) / 2);
    const row = Math.round((point.z - gap) / spacing);
    return col >= 0 && col < columns && row >= 0 && row < rows ? row * columns + col : -1;
  }

  addUnit(unit) {
    const rig = buildDino(unit.tier);
    const group = new THREE.Group();
    const color = unit.side === 'ally' ? PALETTE.friendly : PALETTE.hostile;
    const shadow = mesh(group, flat, this.shadowMat, 0, 0.018, 0, 1.23, 1, 1.13);
    shadow.renderOrder = 1;
    mesh(group, cylinder, matte(unit.side === 'ally' ? 0x2e5647 : 0x614233),
      0, 0.048, 0, 0.42, 0.072, 0.42);
    const teamRingMaterial = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.76 });
    mesh(group, ring, teamRingMaterial, 0, 0.087, 0, 0.4, 1, 0.4);
    rig.model.scale.setScalar(DINOS[unit.tier - 1].size * 0.61);
    rig.model.position.y = 0.092;
    group.add(rig.model);
    this.board.add(group);
    const bar = new THREE.Group();
    mesh(bar, barGeometry, new THREE.MeshBasicMaterial({ color: 0x1c281f, depthTest: false }), 0, 0, 0, 0.57, 0.085, 1).renderOrder = 5;
    const fill = mesh(bar, barGeometry, new THREE.MeshBasicMaterial({ color, depthTest: false }), 0, 0, 0.001, 0.52, 0.049, 1);
    fill.renderOrder = 6;
    group.add(bar);
    const tierDots = new THREE.Group();
    for (let index = 0; index < unit.tier; index++) {
      mesh(tierDots, rock, new THREE.MeshBasicMaterial({ color, depthTest: false }), (index - (unit.tier - 1) / 2) * 0.09,
        0, 0, 0.036, 0.045, 0.021).renderOrder = 4;
    }
    group.add(tierDots);
    return { ...rig, group, bar, fill, tierDots, tier: unit.tier, teamRingMaterial };
  }

  removeUnit(view) {
    this.board.remove(view.group);
    view.bar.children.forEach(part => part.material.dispose());
    view.tierDots.children.forEach(part => part.material.dispose());
    view.teamRingMaterial.dispose();
  }

  animateRig(rig, time, stride, strike = 0) {
    rig.tail.rotation.y = Math.sin(time * 3.3) * (0.15 + stride * 0.21);
    rig.jaw.rotation.x = 0.05 + Math.max(0, Math.sin(time * 1.3)) * 0.09 + strike * 0.37;
    rig.head.rotation.x = Math.sin(time * 2.5) * 0.065 - strike * 0.17;
    rig.head.rotation.y = Math.sin(time * 1.7) * 0.12;
    rig.legs.forEach((leg, index) => {
      leg.rotation.x = Math.sin(time * (stride ? 13 : 2) + index * Math.PI * 0.94) * (0.025 + stride * 0.38);
    });
  }

  updateUnits(game, dt, drag, keyboardCell) {
    const live = [...game.allies, ...game.foes].filter(unit => unit?.hp > 0);
    const ids = new Set(live.map(unit => unit.id));
    for (const [id, view] of this.units) {
      if (ids.has(id)) continue;
      this.removeUnit(view);
      this.units.delete(id);
    }
    for (const unit of live) {
      let view = this.units.get(unit.id);
      if (view?.tier !== unit.tier) {
        if (view) this.removeUnit(view);
        view = this.addUnit(unit);
        view.group.position.set(unit.x, 0, unit.z);
        this.units.set(unit.id, view);
      }
      const held = drag && game.allies[drag.from] === unit;
      const targetX = held ? drag.x : unit.x;
      const targetZ = held ? drag.z : unit.z;
      const motion = Math.hypot(view.group.position.x - targetX, view.group.position.z - targetZ);
      const blend = 1 - Math.exp(-dt * (held ? 30 : 15));
      view.group.position.x = THREE.MathUtils.lerp(view.group.position.x, targetX, blend);
      view.group.position.z = THREE.MathUtils.lerp(view.group.position.z, targetZ, blend);
      view.group.position.y = THREE.MathUtils.lerp(view.group.position.y, held ? 0.29 : 0, blend);
      const time = this.clock + unit.tier * 1.3 + unit.x * 0.3;
      const angle = game.scene === 'planning' ? (unit.side === 'ally' ? 1.95 : -0.38) : unit.angle;
      view.model.rotation.y = angle;
      view.model.position.set(Math.sin(angle) * unit.strike * 0.2, 0.09 + Math.sin(time * 3.6) * 0.038,
        Math.cos(angle) * unit.strike * 0.2);
      view.model.rotation.z = unit.hurt * 0.11;
      this.animateRig(view, time, Math.min(1, motion * 9), unit.strike);
      view.bar.visible = game.scene !== 'planning' && unit.hp < unit.maxHp;
      view.bar.position.set(0, 0.76 + unit.tier * 0.13, 0.03);
      view.bar.quaternion.copy(this.camera.quaternion);
      const ratio = unit.hp / unit.maxHp;
      view.fill.scale.x = 0.52 * ratio;
      view.fill.position.x = -0.26 * (1 - ratio);
      view.tierDots.visible = game.scene === 'planning';
      view.tierDots.position.set(0, 0.08, 0.43);
      view.tierDots.quaternion.copy(this.camera.quaternion);
    }
    const selection = drag?.from ?? game.selected;
    const tier = game.allies[selection]?.tier;
    this.cells.ally.forEach(({ tile, indicator }, index) => {
      const compatible = tier && game.allies[index]?.tier === tier && tier < DINOS.length;
      const highlighted = game.scene === 'planning' && (index === selection || compatible || drag?.to === index || index === keyboardCell);
      indicator.visible = Boolean(highlighted);
      indicator.material.opacity = index === selection || drag?.to === index || index === keyboardCell ? 1 : 0.57 + Math.sin(this.clock * 7) * 0.19;
      tile.material.emissive.setHex(highlighted ? 0x378b61 : 0x000000);
      tile.material.emissiveIntensity = index === selection ? 0.45 : 0.22;
    });
  }

  dragPoint(clientX, clientY) {
    const to = this.cellAt(clientX, clientY);
    const point = this.ray.ray.intersectPlane(this.floor, this.intersection) ?? { x: 0, z: 0 };
    return { x: THREE.MathUtils.clamp(point.x, -2.4, 2.4), z: THREE.MathUtils.clamp(point.z, 0.48, 3.35), to };
  }

  emit(x, z, color, count, force) {
    for (let index = 0; index < count && this.bursts.length < this.particleCount; index++) {
      const angle = this.random() * Math.PI * 2;
      const speed = (0.2 + this.random()) * force;
      const life = 0.3 + this.random() * 0.6;
      this.bursts.push({ x, z, y: 0.35 + this.random() * 0.35, color, life, max: life,
        vx: Math.cos(angle) * speed, vz: Math.sin(angle) * speed, vy: 0.85 + this.random() * force,
        size: 0.04 + this.random() * 0.067 });
    }
  }

  popup(unit, label, kind) {
    if (this.popups.length >= 15) return;
    const element = document.createElement('span');
    element.className = 'float ' + kind;
    element.textContent = label;
    this.effects.append(element);
    this.popups.push({ element, life: kind === 'merge' ? 1.25 : 0.64, age: 0, x: unit.x, z: unit.z });
  }

  handle(event) {
    switch (event.type) {
      case 'merge':
        this.emit(event.unit.x, event.unit.z, PALETTE.gold, 24, 2.05);
        this.emit(event.unit.x, event.unit.z, PALETTE.friendly, 13, 1.5);
        this.popup(event.unit, '+' + event.points + (event.combo > 1 ? '  ×' + event.combo : ''), 'merge');
        this.shake = 0.054;
        break;
      case 'hit':
        this.emit(event.target.x, event.target.z, PALETTE.hostile, 3, 1.13);
        if (event.unit.tier >= 3) {
          this.popup(event.target, '−' + event.damage, 'hit');
          this.shake = Math.max(this.shake, 0.029);
        }
        break;
      case 'fall':
        this.emit(event.unit.x, event.unit.z, PALETTE.gold, 12, 1.6);
        break;
      case 'start':
        this.bursts.length = 0;
        this.popups.forEach(({ element }) => element.remove());
        this.popups.length = 0;
        break;
    }
  }

  animateEffects(dt) {
    this.bursts = this.bursts.filter(particle => particle.life > dt && particle.y > 0);
    this.bursts.forEach((particle, index) => {
      particle.life -= dt;
      particle.vy -= dt * 5;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.z += particle.vz * dt;
      const size = particle.size * Math.sqrt(particle.life / particle.max);
      const transform = this.particleTransform;
      transform.position.set(particle.x, particle.y, particle.z);
      transform.rotation.set(this.clock * 4, particle.x * 5, particle.z);
      transform.scale.set(size, size * 1.35, size);
      transform.updateMatrix();
      this.particleMesh.setMatrixAt(index, transform.matrix);
      this.particleMesh.setColorAt(index, this.particleColor.setHex(particle.color));
    });
    this.particleMesh.count = this.bursts.length;
    this.particleMesh.instanceMatrix.needsUpdate = Boolean(this.bursts.length);
    if (this.particleMesh.instanceColor && this.bursts.length) this.particleMesh.instanceColor.needsUpdate = true;
    this.popups = this.popups.filter(popup => {
      popup.age += dt;
      const progress = popup.age / popup.life;
      if (progress >= 1) {
        popup.element.remove();
        return false;
      }
      this.projected.set(popup.x, 1.12 + progress * 0.93, popup.z).project(this.camera);
      popup.element.style.left = (this.projected.x + 1) * 50 + '%';
      popup.element.style.top = (1 - this.projected.y) * 50 + '%';
      popup.element.style.opacity = Math.min(1, (1 - progress) * 3);
      return true;
    });
  }

  render(game, dt, drag, keyboardCell = -1) {
    const title = game.scene === 'title';
    this.clock += dt;
    this.shake *= Math.exp(-dt * 19);
    this.cameraFrame(title);
    this.showcase.visible = title;
    this.board.visible = !title;
    if (title) {
      for (const { rig, angle } of this.hero) {
        rig.model.rotation.y = angle + Math.sin(this.clock * 1.05 + angle) * 0.1;
        this.animateRig(rig, this.clock + angle, 0);
      }
      if (this.random() < dt * 6) this.emit((this.random() - 0.5) * 4, (this.random() - 0.5) * 3, PALETTE.gold, 1, 0.32);
    } else {
      this.updateUnits(game, dt, drag, keyboardCell);
    }
    this.animateEffects(dt);
    this.gl.render(this.scene, this.camera);
  }
}

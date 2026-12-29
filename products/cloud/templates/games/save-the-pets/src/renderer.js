import * as THREE from '../vendor/three.module.min.js';
import { BOARD, PALETTE, PETS } from './config.js';
import { laneX, pinY } from './game.js';

const sphere = new THREE.SphereGeometry(1, 24, 16);
const pebble = new THREE.DodecahedronGeometry(1, 0);
const cylinder = new THREE.CylinderGeometry(1, 1, 1, 24);
const ring = new THREE.TorusGeometry(1, 0.23, 10, 32);
const chip = new THREE.IcosahedronGeometry(1, 0);
const boxes = new Map();
const materials = new Map();
const UP = new THREE.Vector3(0, 1, 0);

function material(color, metalness = 0, roughness = 0.39) {
  const id = [color, metalness, roughness].join();
  if (!materials.has(id)) materials.set(id, new THREE.MeshStandardMaterial({ color, metalness, roughness }));
  return materials.get(id);
}

function object(parent, geometry, surface, x, y, z, sx = 1, sy = 1, sz = 1) {
  const mesh = new THREE.Mesh(geometry, surface);
  mesh.position.set(x, y, z);
  mesh.scale.set(sx, sy, sz);
  parent.add(mesh);
  return mesh;
}

function group(parent, x = 0, y = 0, z = 0) {
  const node = new THREE.Group();
  node.position.set(x, y, z);
  parent.add(node);
  return node;
}

function box(parent, w, h, d, radius, color, x, y, z) {
  const id = [w, h, d, radius].join();
  if (!boxes.has(id)) {
    const [l, b, r, t] = [-w / 2, -h / 2, w / 2, h / 2];
    const s = new THREE.Shape();
    s.moveTo(l + radius, b);
    s.lineTo(r - radius, b); s.quadraticCurveTo(r, b, r, b + radius);
    s.lineTo(r, t - radius); s.quadraticCurveTo(r, t, r - radius, t);
    s.lineTo(l + radius, t); s.quadraticCurveTo(l, t, l, t - radius);
    s.lineTo(l, b + radius); s.quadraticCurveTo(l, b, l + radius, b);
    const bevel = Math.min(0.07, radius * 0.55, d * 0.32);
    const geometry = new THREE.ExtrudeGeometry(s, {
      depth: d - bevel * 2, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, curveSegments: 5,
    });
    geometry.translate(0, 0, -d / 2 + bevel);
    boxes.set(id, geometry);
  }
  return object(parent, boxes.get(id), material(color), x, y, z);
}

function oval(parent, color, x, y, z, sx, sy, sz) {
  return object(parent, sphere, material(color), x, y, z, sx, sy, sz);
}

function rod(parent, color, radius, a, b) {
  const start = new THREE.Vector3(...a);
  const direction = new THREE.Vector3(...b).sub(start);
  const p = start.addScaledVector(direction, 0.5);
  const mesh = object(parent, cylinder, material(color, 0.2), p.x, p.y, p.z, radius, direction.length(), radius);
  mesh.quaternion.setFromUnitVectors(UP, direction.normalize());
  return mesh;
}

function paintedTexture(width, height, paint) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  paint(canvas.getContext('2d'), width, height);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function pawnPrint(parent, x, y, z, color, scale = 1) {
  const stamp = group(parent, x, y, z);
  oval(stamp, color, 0, -0.13, 0, 0.25, 0.19, 0.07);
  for (const [tx, ty, tilt] of [[-0.25, 0.08, 0.42], [-0.09, 0.24, 0.16], [0.09, 0.24, -0.16], [0.25, 0.08, -0.42]]) {
    oval(stamp, color, tx, ty, 0, 0.081, 0.115, 0.05).rotation.z = tilt;
  }
  stamp.scale.setScalar(scale);
  return stamp;
}

function petModel(kind) {
  const root = new THREE.Group();
  const { coat, accent, muzzle, band } = PETS[kind];
  const nose = kind === 'puppy' ? '#614043' : '#c8798d';
  oval(root, coat, 0, -0.12, -0.05, 0.30, 0.32, 0.26);
  oval(root, muzzle, 0, -0.16, 0.14, 0.19, 0.19, 0.11);
  oval(root, accent, 0.25, -0.10, -0.15, 0.15, 0.18, 0.12).rotation.z = -0.48;
  oval(root, band, 0, 0.085, 0, 0.275, 0.067, 0.24);
  oval(root, PALETTE.brass, 0, 0.037, 0.242, 0.066, 0.071, 0.037);
  for (const side of [-1, 1]) {
    oval(root, muzzle, side * 0.182, -0.34, 0.129, 0.119, 0.093, 0.15);
  }
  const face = group(root, 0, 0.24, 0.065);
  oval(face, coat, 0, 0, 0, 0.372, 0.300, 0.287);
  for (const side of [-1, 1]) {
    if (kind === 'puppy') {
      oval(face, accent, side * 0.333, 0.018, -0.018, 0.124, 0.248, 0.119).rotation.z = side * 0.31;
      oval(face, '#d28d63', side * 0.362, -0.041, 0.065, 0.065, 0.135, 0.044).rotation.z = side * 0.29;
    } else if (kind === 'bunny') {
      oval(face, coat, side * 0.17, 0.34, -0.025, 0.111, 0.248, 0.088).rotation.z = -side * 0.18;
      oval(face, accent, side * 0.174, 0.36, 0.037, 0.051, 0.168, 0.039).rotation.z = -side * 0.18;
    } else {
      const ear = (color, size, x, y, z) => {
        const mesh = object(face, new THREE.ConeGeometry(size, size * 1.88, 4), material(color), x, y, z);
        mesh.rotation.set(0, Math.PI / 4, -side * 0.25);
      };
      ear(accent, 0.17, side * 0.238, 0.243, -0.025);
      ear('#eda9c0', 0.096, side * 0.24, 0.25, 0.07);
    }
    oval(face, muzzle, side * 0.084, -0.096, 0.23, 0.135, 0.098, 0.081);
    oval(face, '#2b293d', side * 0.138, 0.027, 0.248, 0.059, 0.077, 0.035);
    oval(face, '#fff7e7', side * 0.138 - 0.014, 0.055, 0.279, 0.019, 0.021, 0.008);
    oval(face, '#e99c95', side * 0.239, -0.071, 0.21, 0.046, 0.025, 0.018);
    if (kind === 'kitten') {
      for (const dy of [-0.02, 0.02]) rod(face, accent, 0.008, [side * 0.243, -0.105, 0.228], [side * 0.372, -0.095 + dy, 0.23]);
    }
  }
  oval(face, nose, 0, -0.064, 0.308, 0.072, 0.044, 0.033);
  oval(face, '#814e51', 0, -0.145, 0.303, 0.034, 0.015, 0.015);
  root.userData.face = face;
  return root;
}

function packetModel(kind) {
  if (PETS[kind]) return petModel(kind);
  const root = new THREE.Group();
  if (kind === 'water') {
    oval(root, '#58cffb', 0, 0.03, 0, 0.255, 0.27, 0.218);
    const point = object(root, new THREE.ConeGeometry(0.20, 0.33, 24), material('#58cffb'), 0, 0.251, 0);
    point.rotation.z = -0.22;
    oval(root, '#d5f9ff', -0.09, 0.135, 0.167, 0.059, 0.09, 0.025).rotation.z = -0.35;
    oval(root, '#a7e8fb', 0.103, -0.103, 0.185, 0.066, 0.032, 0.024);
  } else if (kind === 'ember') {
    oval(root, PALETTE.ember, 0, 0, 0, 0.26, 0.26, 0.22);
    object(root, chip, material('#f4443c'), 0.05, 0.17, 0.02, 0.18, 0.30, 0.15).rotation.z = -0.25;
    oval(root, '#ffcc58', 0, -0.026, 0.193, 0.121, 0.162, 0.062);
    oval(root, '#fff4a1', 0.03, -0.075, 0.23, 0.056, 0.084, 0.039);
  } else {
    object(root, pebble, material(PALETTE.stone), 0, 0.018, 0, 0.298, 0.234, 0.22).rotation.z = 0.27;
    object(root, pebble, material('#bccadc'), -0.07, 0.121, 0.151, 0.102, 0.047, 0.032).rotation.z = 0.44;
  }
  return root;
}

const statusArt = {
  safe: ['HOME', '#236146', '#d4f89d'],
  wet: ['WATER', '#235b76', '#c2f6ff'],
  hot: ['LAVA', '#872f2a', '#ffde8a'],
  blocked: ['CRATE', '#784735', '#ffe1ab'],
  both: ['LAVA + CRATE', '#872f2a', '#ffde8a'],
};

function buildBasin(parent, x, shadow, labels) {
  const root = group(parent, x, 0.40, 0.12);
  box(root, 1.72, 0.76, 0.32, 0.21, '#397f70', 0, 0, 0);
  box(root, 1.51, 0.60, 0.15, 0.19, '#26514f', 0, 0.035, 0.19);
  object(root, new THREE.PlaneGeometry(1.46, 0.66), shadow, 0, 0.044, 0.28);
  const pool = oval(root, PALETTE.safe, 0, -0.135, 0.31, 0.68, 0.118, 0.28);
  const spark = [];
  for (let i = 0; i < 5; i++) {
    const bubble = oval(root, i % 2 ? '#ffe189' : '#ff9c55', (i - 2) * 0.18, -0.1, 0.47, 0.06, 0.045, 0.045);
    spark.push(bubble);
  }
  const crate = group(root, 0, 0.15, 0.48);
  box(crate, 0.58, 0.44, 0.34, 0.05, '#965737', 0, 0, 0);
  for (let i = -1; i <= 1; i++) box(crate, 0.50, 0.12, 0.06, 0.025, i % 2 ? PALETTE.crate : '#d29356', 0, i * 0.132, 0.18);
  box(crate, 0.53, 0.073, 0.05, 0.019, '#edb879', 0, 0, 0.227).rotation.z = 0.61;
  const sign = object(root, new THREE.PlaneGeometry(1.38, 0.34), labels.safe, 0, -0.365, 0.506);
  return { pool, spark, crate, sign };
}

function stageFrame(root, shadow, labels) {
  box(root, 6.56, 6.75, 0.47, 0.39, '#1d6463', 0, 3.26, -0.72);
  box(root, 6.34, 6.60, 0.39, 0.37, PALETTE.frame, 0, 3.34, -0.49);
  box(root, 5.96, 6.22, 0.21, 0.27, PALETTE.frameLight, 0, 3.36, -0.248);
  for (const x of BOARD.columns) {
    box(root, 1.88, 5.66, 0.12, 0.22, PALETTE.inset, x, 3.37, -0.103);
    box(root, 1.70, 5.45, 0.11, 0.20, PALETTE.wall, x, 3.37, -0.045);
    box(root, 0.052, 4.97, 0.024, 0.02, '#d0ecc3', x - 0.68, 3.39, 0.022);
    const rail = box(root, 0.045, 4.67, 0.04, 0.019, '#95c6ad', x + 0.52, 3.43, 0.024);
    rail.material = material('#95c6ad', 0.04, 0.55);
  }
  for (const x of [-1.06, 1.06]) {
    box(root, 0.18, 5.53, 0.14, 0.08, '#65a88f', x, 3.42, 0.026);
    box(root, 0.046, 5.38, 0.04, 0.02, '#a3d2a8', x - 0.055, 3.43, 0.115);
  }
  for (const x of [-3.04, 3.04]) {
    for (const y of [0.44, 2.09, 4.74, 6.24]) {
      oval(root, '#245a58', x, y, -0.206, 0.103, 0.103, 0.045);
      oval(root, PALETTE.brass, x, y + 0.014, -0.16, 0.071, 0.071, 0.026);
      box(root, 0.074, 0.016, 0.015, 0.005, PALETTE.copper, x, y + 0.014, -0.131).rotation.z = Math.PI / 4;
    }
  }
  const plaque = group(root, 0, 6.65, -0.085);
  box(plaque, 1.53, 0.66, 0.32, 0.26, '#286963', 0, 0, 0);
  box(plaque, 1.30, 0.50, 0.18, 0.20, '#ffcb6a', 0, 0.022, 0.18);
  pawnPrint(plaque, 0, 0.03, 0.291, '#8c5635', 0.62);
  for (const x of [-0.47, 0.47]) oval(plaque, '#fff1b3', x, 0.026, 0.277, 0.055, 0.051, 0.023);

  box(root, 6.74, 0.38, 0.93, 0.20, '#3b7660', 0, -0.24, -0.13);
  box(root, 6.50, 0.22, 0.88, 0.13, '#86bb76', 0, -0.015, -0.063);
  box(root, 5.81, 0.10, 0.06, 0.035, '#b8da8c', 0, 0.095, 0.37);
  return BOARD.columns.map((x) => buildBasin(root, x, shadow, labels));
}

function plant(parent, x, y, z, scale, flower) {
  const stem = group(parent, x, y, z);
  stem.scale.setScalar(scale);
  rod(stem, '#417b59', 0.027, [0, 0, 0], [0.04, 0.63, 0]);
  oval(stem, '#65a957', -0.143, 0.18, 0, 0.091, 0.199, 0.05).rotation.z = 0.87;
  oval(stem, '#97c86c', 0.14, 0.29, 0.026, 0.084, 0.17, 0.05).rotation.z = -0.85;
  for (let p = 0; p < 5; p++) {
    const a = p * Math.PI * 0.4;
    oval(stem, flower, 0.04 + Math.cos(a) * 0.10, 0.62 + Math.sin(a) * 0.10, 0.009, 0.085, 0.083, 0.043);
  }
  oval(stem, '#fbd064', 0.04, 0.62, 0.055, 0.066, 0.063, 0.034);
  return stem;
}

function pinModel(parent, pin) {
  const x = laneX(pin.lane);
  const y = pinY(pin);
  const socket = group(parent, x, y, 0.21);
  box(socket, 1.75, 0.21, 0.19, 0.10, '#568b70', 0, -0.069, 0);
  box(socket, 1.70, 0.085, 0.11, 0.041, '#a9d0a2', 0, 0.004, 0.102);
  const gate = group(parent, x, y, 0.49);
  rod(gate, PALETTE.copper, 0.103, [-0.75, 0, 0], [0.55, 0, 0]);
  rod(gate, PALETTE.brass, 0.078, [-0.73, 0.052, 0.034], [0.57, 0.052, 0.034]);
  oval(gate, PALETTE.ivory, -0.71, 0.014, 0.046, 0.093, 0.094, 0.092);
  object(gate, ring, material(PALETTE.copper, 0.28), BOARD.handle, 0.004, 0, 0.225, 0.225, 0.176);
  object(gate, ring, material(PALETTE.brass, 0.24), BOARD.handle, 0.027, 0.078, 0.222, 0.222, 0.215);
  oval(gate, '#fff1b5', BOARD.handle - 0.096, 0.202, 0.117, 0.057, 0.028, 0.015).rotation.z = 0.32;
  return { gate, opened: 0, x };
}

function chute(parent, pin) {
  const x = laneX(pin.lane);
  const endX = laneX(pin.outlet);
  const distance = Math.abs(x - endX);
  const z = 0.16 + distance * 0.075;
  const curve = new THREE.CubicBezierCurve3(
    new THREE.Vector3(x, 1.24, z),
    new THREE.Vector3(x + (endX - x) * 0.28, 0.94, z),
    new THREE.Vector3(x + (endX - x) * 0.72, 1.06, z),
    new THREE.Vector3(endX, 0.63, z),
  );
  const color = PALETTE[pin.cargo] ?? PETS[pin.cargo]?.band ?? PALETTE.ivory;
  object(parent, new THREE.TubeGeometry(curve, 24, 0.105, 8), material('#45746a'), 0, 0, 0);
  object(parent, new THREE.TubeGeometry(curve, 24, 0.068, 8), material(color), 0, 0.025, 0.07);
  const direction = Math.sign(endX - x);
  for (const amount of [0.36, 0.65]) {
    const p = curve.getPoint(amount);
    rod(parent, '#fff4c5', 0.025, [p.x - 0.08 * direction, p.y + 0.096, p.z + 0.152], [p.x + 0.045 * direction, p.y + 0.025, p.z + 0.152]);
    rod(parent, '#fff4c5', 0.025, [p.x - 0.08 * direction, p.y - 0.056, p.z + 0.152], [p.x + 0.045 * direction, p.y + 0.025, p.z + 0.152]);
  }
}

export class RescueRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'low-power' });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-4, 4, 8, -8, 0.1, 50);
    this.scene.background = new THREE.Color('#aadedd');
    new THREE.TextureLoader().load('./assets/bg.jpg', (texture) => {
      texture.colorSpace = THREE.SRGBColorSpace;
      this.backdrop = texture;
      this.scene.background = texture;
      this.resize();
    });
    this.scene.add(new THREE.HemisphereLight('#f4ffeb', '#72a2ae', 2.35));
    const keyLight = new THREE.DirectionalLight('#fff1cc', 2.35);
    keyLight.position.set(-3.5, 8, 6);
    this.scene.add(keyLight);
    const rim = new THREE.DirectionalLight('#b5faff', 1.1);
    rim.position.set(5, 4, -1);
    this.scene.add(rim);

    this.root = group(this.scene);
    this.stageRoot = group(this.root);
    this.padTexture = paintedTexture(64, 64, (ctx) => {
      const gradient = ctx.createRadialGradient(32, 32, 3, 32, 32, 31);
      gradient.addColorStop(0, '#173e50ab');
      gradient.addColorStop(1, '#173e5000');
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, 64, 64);
    });
    this.shadow = new THREE.MeshBasicMaterial({ map: this.padTexture, transparent: true, depthWrite: false });
    object(this.root, new THREE.PlaneGeometry(8.0, 1.13), this.shadow, 0, -0.37, -0.81);
    const labelMaterial = (label, ink, paper) => new THREE.MeshBasicMaterial({
      map: paintedTexture(256, 64, (ctx, w, h) => {
        ctx.fillStyle = paper;
        ctx.beginPath();
        ctx.roundRect(1, 2, w - 2, h - 4, 27);
        ctx.fill();
        ctx.fillStyle = ink;
        ctx.font = '900 31px system-ui';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, w / 2, h / 2 + 1, w - 24);
      }),
      transparent: true,
      toneMapped: false,
    });
    this.labels = Object.fromEntries(Object.entries(statusArt).map(([id, art]) => [id, labelMaterial(...art)]));
    this.labels.hotDouble = labelMaterial('LAVA ×2', '#872f2a', '#ffde8a');
    this.labels.bothDouble = labelMaterial('LAVA ×2 + CRATE', '#872f2a', '#ffde8a');
    this.basins = stageFrame(this.root, this.shadow, this.labels);
    this.plants = [
      plant(this.root, -3.13, -0.26, 0.65, 1.0, '#fff0cc'),
      plant(this.root, -3.52, -0.32, 0.36, 0.74, '#f5a0a7'),
      plant(this.root, 3.25, -0.27, 0.65, 0.93, '#f5a0a7'),
      plant(this.root, 3.53, -0.34, 0.43, 0.70, '#fff0cc'),
    ];
    this.time = 0;
    this.shake = 0;
    this.reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.particles = Array.from({ length: 48 }, () => {
      const mesh = object(this.root, chip, new THREE.MeshBasicMaterial(), 0, 0, 0);
      mesh.visible = false;
      return { mesh, life: 0 };
    });
    this.point = new THREE.Vector3();
    this.resize();
  }

  resize() {
    const { clientWidth: width, clientHeight: height } = this.canvas;
    if (!width || !height) return;
    this.width = width;
    this.height = height;
    const aspect = width / height;
    const halfWidth = Math.max(4.07, aspect * 6.7);
    const halfHeight = halfWidth / aspect;
    this.camera.left = -halfWidth;
    this.camera.right = halfWidth;
    this.camera.top = halfHeight;
    this.camera.bottom = -halfHeight;
    const aim = 3.38 + halfHeight * 0.08;
    this.camera.position.set(0, aim + 0.88, 17);
    this.camera.lookAt(0, aim, 0);
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.6));
    this.renderer.setSize(width, height, false);
    if (this.backdrop?.image) {
      const ratio = aspect / (this.backdrop.image.width / this.backdrop.image.height);
      this.backdrop.repeat.set(Math.min(1, ratio), Math.min(1, 1 / ratio));
      this.backdrop.offset.set((1 - this.backdrop.repeat.x) / 2, (1 - this.backdrop.repeat.y) / 2);
      this.backdrop.updateMatrix();
    }
  }

  load(game) {
    const reusable = new Set([...boxes.values(), sphere, pebble, cylinder, ring, chip]);
    this.stageRoot.traverse((mesh) => {
      if (mesh.isMesh && !reusable.has(mesh.geometry)) mesh.geometry.dispose();
    });
    this.stageRoot.clear();
    this.shake = 0;
    this.root.position.x = 0;
    this.particles.forEach((p) => { p.life = 0; p.mesh.visible = false; });
    this.pins = new Map(game.pins.map((pin) => [pin.id, pinModel(this.stageRoot, pin)]));
    this.items = new Map(game.cargo.map((item, index) => {
      const node = packetModel(item.kind);
      this.stageRoot.add(node);
      const contact = object(this.stageRoot, new THREE.PlaneGeometry(1.1, 1.36), this.shadow, item.x + 0.07, item.y - 0.065, 0.039);
      return [item.id, { node, contact, offset: index * 2.37 }];
    }));
    for (const pin of game.pins) if (pin.outlet !== pin.lane) chute(this.stageRoot, pin);
  }

  project(x, y, z = 0.52) {
    this.point.set(x, y, z).project(this.camera);
    return { x: (this.point.x + 1) * this.width * 0.5, y: (1 - this.point.y) * this.height * 0.5 };
  }

  effect({ type, x, y }) {
    const colors = {
      rescue: ['#ffec8a', '#f9aacc', '#96efa8', '#9be8ff'],
      steam: ['#f1faff', '#9fe9ff'], break: ['#eaa765', '#f5d398'],
      fail: ['#ff7258', '#ffb362'], water: [PALETTE.water, '#d2fbff'],
      ember: [PALETTE.ember, '#fff09a'], stone: [PALETTE.stone],
      stack: ['#f9f1cf', '#c9ecd9'],
    };
    if (!colors[type]) return;
    const strong = ['rescue', 'steam', 'break', 'fail'].includes(type);
    let count = this.reduceMotion ? 4 : strong ? 17 : 8;
    for (const particle of this.particles) {
      if (particle.life > 0) continue;
      const angle = Math.random() * Math.PI * 2;
      const speed = 0.65 + Math.random() * 2.2;
      particle.vx = Math.cos(angle) * speed;
      particle.vy = 0.8 + Math.sin(angle) * speed;
      particle.life = particle.duration = 0.32 + Math.random() * 0.57;
      particle.size = 0.034 + Math.random() * 0.086;
      particle.mesh.position.set(x, y + 0.07, 0.94 + Math.random() * 0.19);
      particle.mesh.material.color.set(colors[type][count % colors[type].length]);
      particle.mesh.visible = true;
      if (--count === 0) break;
    }
    if (!this.reduceMotion) this.shake = type === 'fail' ? 0.25 : strong ? 0.10 : this.shake;
  }

  draw(game, dt) {
    if (game.phase !== 'paused') this.time += dt;
    this.shake = Math.max(0, this.shake - dt * 0.7);
    this.root.position.x = Math.sin(this.time * 95) * this.shake;
    for (const pin of game.pins) {
      const model = this.pins.get(pin.id);
      model.opened = pin.open ? Math.min(1, model.opened + dt * 5.5) : 0;
      model.gate.position.x = model.x + model.opened * 0.78;
      model.gate.rotation.z = model.opened * -0.19;
      model.gate.scale.setScalar(1 - model.opened * 0.48);
      model.gate.visible = model.opened < 1;
    }
    for (const item of game.cargo) {
      const { node, contact, offset } = this.items.get(item.id);
      const airborne = game.flight?.item === item;
      const motion = this.reduceMotion ? 0 : Math.sin(this.time * 3.1 + offset);
      node.visible = contact.visible = item.active;
      if (!item.active) continue;
      node.position.set(item.x, item.y + motion * 0.032, 0.5);
      node.rotation.z = airborne ? motion * 0.16 : motion * 0.032;
      if (node.userData.face) node.userData.face.rotation.y = motion * 0.14;
      contact.position.set(item.x + 0.074, item.y - 0.096, 0.039);
    }
    game.basins.forEach(({ heat, crates, wet }, lane) => {
      const basin = this.basins[lane];
      const status = heat ? crates ? 'both' : 'hot' : crates ? 'blocked' : wet ? 'wet' : 'safe';
      const label = heat > 1 ? `${status}Double` : status;
      basin.sign.material = this.labels[label] ?? this.labels[status];
      basin.pool.material = material(heat ? '#fd6d3d' : wet ? '#61ceef' : PALETTE.safe);
      basin.crate.visible = crates > 0;
      basin.spark.forEach((spark, i) => {
        spark.visible = heat > 0;
        spark.position.y = -0.096 + Math.sin(this.time * 4 + i * 2.4) * 0.047;
      });
    });
    if (!this.reduceMotion) this.plants.forEach((stem, i) => { stem.rotation.z = Math.sin(this.time * 1.7 + i * 1.9) * 0.09; });
    for (const particle of this.particles) {
      if (particle.life <= 0) continue;
      particle.life -= dt;
      particle.mesh.visible = particle.life > 0;
      particle.mesh.position.x += particle.vx * dt;
      particle.mesh.position.y += particle.vy * dt;
      particle.vy -= dt * 4.4;
      particle.mesh.scale.setScalar(particle.size * Math.max(0.01, particle.life / particle.duration));
      particle.mesh.rotation.z += dt * 4;
    }
    this.renderer.render(this.scene, this.camera);
  }
}

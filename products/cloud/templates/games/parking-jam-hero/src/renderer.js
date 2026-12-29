import * as THREE from '../vendor/three.module.min.js';

const FACE = { S: 0, E: Math.PI / 2, N: Math.PI, W: -Math.PI / 2 };
const COLORS = {
  base: 0x183635, road: 0x29494c, lot: 0x3a5d5d, tile: 0x46696a,
  curb: 0x88a192, line: 0x93b1a5, mint: 0x7cf8cd, gold: 0xffce70,
  glass: 0x183849, rubber: 0x101e25, alloy: 0xb2d9d6, porcelain: 0xfff4cd,
};
const materials = new Map();
const geometries = new Map();
const scratch = new THREE.Vector3();

function surface(color) {
  if (!materials.has(color)) materials.set(color, new THREE.MeshStandardMaterial({ color, roughness: 0.57 }));
  return materials.get(color);
}

function box(width, height, depth, color, x, y, z, radius = 0) {
  const dimensions = [width, height, depth, radius].join('/');
  if (!geometries.has(dimensions)) {
    let geometry;
    if (radius) {
      const [w, d, r] = [width / 2, depth / 2, radius];
      const shape = new THREE.Shape();
      shape.moveTo(-w + r, -d);
      shape.lineTo(w - r, -d);
      shape.quadraticCurveTo(w, -d, w, -d + r);
      shape.lineTo(w, d - r);
      shape.quadraticCurveTo(w, d, w - r, d);
      shape.lineTo(-w + r, d);
      shape.quadraticCurveTo(-w, d, -w, d - r);
      shape.lineTo(-w, -d + r);
      shape.quadraticCurveTo(-w, -d, -w + r, -d);
      const bevel = Math.min(height * 0.28, r * 0.45);
      geometry = new THREE.ExtrudeGeometry(shape, {
        depth: height - bevel * 2, bevelEnabled: true, bevelThickness: bevel,
        bevelSize: bevel, bevelSegments: 2, curveSegments: 4,
      });
      geometry.rotateX(-Math.PI / 2);
      geometry.translate(0, -(height - bevel * 2) / 2, 0);
    } else {
      geometry = new THREE.BoxGeometry(width, height, depth);
    }
    geometries.set(dimensions, geometry);
  }
  const mesh = new THREE.Mesh(geometries.get(dimensions), typeof color === 'number' ? surface(color) : color);
  mesh.position.set(x, y, z);
  return mesh;
}

const arrowShape = new THREE.Shape();
arrowShape.moveTo(-0.14, 0.06);
arrowShape.lineTo(0, -0.12);
arrowShape.lineTo(0.14, 0.06);
arrowShape.lineTo(0.06, 0.06);
arrowShape.lineTo(0.06, 0.12);
arrowShape.lineTo(-0.06, 0.12);
arrowShape.lineTo(-0.06, 0.06);
const arrowGeometry = new THREE.ShapeGeometry(arrowShape).rotateX(-Math.PI / 2);
const arrowPaint = new THREE.MeshBasicMaterial({ color: 0xffffe4 });
const lanePaint = new THREE.MeshBasicMaterial({ color: 0x77b49f });
const wheelGeometry = new THREE.CylinderGeometry(0.128, 0.128, 0.10, 12).rotateZ(Math.PI / 2);
const rimGeometry = new THREE.CylinderGeometry(0.063, 0.063, 0.012, 10).rotateZ(Math.PI / 2);
const shrubGeometry = new THREE.IcosahedronGeometry(0.25, 1);
const particleGeometry = new THREE.OctahedronGeometry(0.055);

function arrow(material, x, y, z, angle = 0, size = 1) {
  const mesh = new THREE.Mesh(arrowGeometry, material);
  mesh.position.set(x, y, z);
  mesh.rotation.y = angle;
  mesh.scale.setScalar(size);
  return mesh;
}

function makeShadow() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const fade = ctx.createRadialGradient(32, 32, 5, 32, 32, 31);
  fade.addColorStop(0, '#031b22d6');
  fade.addColorStop(0.45, '#031b22b0');
  fade.addColorStop(1, '#031b2200');
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.MeshBasicMaterial({
    map: new THREE.CanvasTexture(canvas), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2,
  });
}

function canopy(length) {
  const vertices = [
    [-0.31, 0.40, -length * 0.32], [0.31, 0.40, -length * 0.32],
    [0.31, 0.40, length * 0.22], [-0.31, 0.40, length * 0.22],
    [-0.23, 0.65, -length * 0.25], [0.23, 0.65, -length * 0.25],
    [0.23, 0.65, length * 0.09], [-0.23, 0.65, length * 0.09],
  ];
  const faces = [0, 4, 5, 0, 5, 1, 1, 5, 6, 1, 6, 2, 2, 6, 7, 2, 7, 3, 3, 7, 4, 3, 4, 0];
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(faces.flatMap(index => vertices[index]), 3));
  geometry.computeVertexNormals();
  return geometry;
}

function makeCar(car, shadowPaint, shadowGeometry) {
  const model = new THREE.Group();
  const length = car.length - 0.29;
  const paint = new THREE.MeshPhysicalMaterial({
    color: car.palette.paint, clearcoat: 0.87, roughness: 0.31, clearcoatRoughness: 0.24,
  });
  const glass = new THREE.MeshPhysicalMaterial({
    color: COLORS.glass, side: THREE.DoubleSide, roughness: 0.18, clearcoat: 1,
  });
  const body = new THREE.Group();
  body.add(
    box(0.71, 0.17, length - 0.03, COLORS.rubber, 0, 0.159, 0, 0.08),
    box(0.70, 0.23, length - 0.04, paint, 0, 0.307, 0, 0.12),
    box(0.61, 0.075, 0.48, car.palette.roof, 0, 0.428, length * 0.32, 0.10),
    box(0.52, 0.052, 0.32, car.palette.roof, 0, 0.434, -length * 0.38, 0.06),
    box(0.54, 0.055, 0.065, COLORS.alloy, 0, 0.218, length / 2),
    box(0.54, 0.052, 0.072, COLORS.rubber, 0, 0.214, -length / 2),
    box(0.24, 0.07, 0.035, COLORS.rubber, 0, 0.306, length / 2),
  );
  const cabin = new THREE.Mesh(canopy(length), glass);
  body.add(cabin);
  body.add(box(0.47, 0.086, length * 0.36, paint, 0, 0.650, -length * 0.08, 0.08));
  body.add(box(0.31, 0.012, length * 0.22, car.palette.roof, 0, 0.699, -length * 0.09, 0.04));

  for (const side of [-1, 1]) {
    for (const axle of [-0.31, 0.31]) {
      const wheel = new THREE.Mesh(wheelGeometry, surface(COLORS.rubber));
      const rim = new THREE.Mesh(rimGeometry, surface(COLORS.alloy));
      wheel.position.set(side * 0.335, 0.137, length * axle);
      rim.position.set(side * 0.393, 0.137, length * axle);
      body.add(wheel, rim);
    }
    body.add(
      box(0.12, 0.075, 0.06, COLORS.porcelain, side * 0.235, 0.347, length / 2 - 0.018, 0.016),
      box(0.115, 0.074, 0.054, 0xf54153, side * 0.235, 0.343, -length / 2 + 0.017, 0.016),
      box(0.10, 0.057, 0.13, car.palette.roof, side * 0.365, 0.467, length * 0.14, 0.022),
      box(0.018, 0.017, 0.16, COLORS.alloy, side * 0.355, 0.384, -length * 0.09),
    );
  }
  if (car.length === 3) {
    body.add(box(0.46, 0.09, 0.53, paint, 0, 0.46, -length * 0.32, 0.06));
    for (let i = -1; i <= 1; i++) {
      body.add(box(0.32, 0.019, 0.034, car.palette.roof, 0, 0.517, -length * 0.32 + i * 0.11));
    }
  }
  body.add(box(0.38, 0.024, 0.35, COLORS.glass, 0, 0.478, length * 0.32, 0.06));
  const marker = arrow(arrowPaint, 0, 0.496, length * 0.32, 0, 1.02);
  body.add(marker);

  const shadow = new THREE.Mesh(shadowGeometry, shadowPaint);
  shadow.rotation.x = -Math.PI / 2;
  shadow.scale.set(1.28, car.length + 0.22, 1);
  shadow.position.set(0.08, 0.023, 0.08);
  const target = box(0.90, 0.63, length + 0.15, paint, 0, 0.32, 0);
  target.visible = false;
  target.userData.car = car;
  model.add(shadow, body, target);
  model.rotation.y = FACE[car.heading];
  model.position.set(car.x, 0, car.z);
  return { model, body, target, marker, paint, glass };
}

function makeLot(board, shadowPaint, shadowGeometry) {
  const lot = new THREE.Group();
  const { width, depth } = board;
  lot.add(
    box(width + 2.92, 0.31, depth + 2.76, COLORS.base, 0, -0.35, 0, 0.35),
    box(width + 2.83, 0.14, depth + 2.66, COLORS.road, 0, -0.15, 0, 0.30),
    box(width + 0.08, 0.08, depth + 0.08, COLORS.lot, 0, -0.04, 0, 0.17),
  );
  for (let z = 0; z < depth; z++) {
    for (let x = 0; x < width; x++) {
      const px = x - (width - 1) / 2;
      const pz = z - (depth - 1) / 2;
      lot.add(box(0.97, 0.007, 0.97, (x + z) % 2 ? COLORS.tile : 0x406363, px, 0.004, pz));
      if (x > 0 && z > 0) {
        lot.add(box(0.14, 0.008, 0.021, COLORS.line, px - 0.5, 0.009, pz - 0.5));
        lot.add(box(0.021, 0.008, 0.14, COLORS.line, px - 0.5, 0.009, pz - 0.5));
      }
    }
  }

  for (const side of [-1, 1]) {
    for (let i = 0; i < width; i++) {
      const x = i - (width - 1) / 2;
      lot.add(
        box(0.35, 0.014, 0.026, COLORS.gold, x, -0.063, side * (depth / 2 + 0.92)),
        box(0.88, 0.013, 0.034, COLORS.curb, x, -0.064, side * (depth / 2 + 1.22)),
        arrow(lanePaint, x, -0.065, side * (depth / 2 + 0.43), side === 1 ? 0 : Math.PI, 0.66),
      );
    }
    for (let i = 0; i < depth; i++) {
      const z = i - (depth - 1) / 2;
      lot.add(
        box(0.026, 0.014, 0.35, COLORS.gold, side * (width / 2 + 0.92), -0.063, z),
        box(0.034, 0.013, 0.88, COLORS.curb, side * (width / 2 + 1.3), -0.064, z),
        arrow(lanePaint, side * (width / 2 + 0.43), -0.065, z, side * Math.PI / 2, 0.66),
      );
    }
  }

  const lamps = [];
  for (const xSide of [-1, 1]) {
    for (const zSide of [-1, 1]) {
      const x = xSide * (width / 2 + 0.84);
      const z = zSide * (depth / 2 + 0.77);
      const shadow = new THREE.Mesh(shadowGeometry, shadowPaint);
      shadow.scale.set(1.2, 1.0, 1);
      shadow.rotation.x = -Math.PI / 2;
      shadow.position.set(x + 0.06, -0.067, z + 0.09);
      lot.add(shadow);
      lot.add(box(0.66, 0.16, 0.64, COLORS.curb, x, -0.023, z, 0.10));
      lot.add(box(0.49, 0.07, 0.47, 0x527765, x, 0.081, z, 0.09));
      for (let i = 0; i < 3; i++) {
        const shrub = new THREE.Mesh(shrubGeometry, surface([0x55b47b, 0x32835f, 0x86c46e][i]));
        shrub.position.set(x + (i - 1) * 0.13, 0.20 + (i % 2) * 0.08, z - 0.04 + (i % 2) * 0.15);
        shrub.scale.set(0.77, 0.83, 0.77);
        shrub.rotateY(i * 1.6);
        lot.add(shrub);
      }
      const postX = x + 0.22 * xSide;
      lot.add(box(0.06, 0.63, 0.06, COLORS.base, postX, 0.39, z, 0.012));
      const light = new THREE.MeshBasicMaterial({ color: COLORS.mint });
      lot.add(box(0.23, 0.095, 0.23, COLORS.base, postX, 0.72, z, 0.025));
      lot.add(box(0.16, 0.045, 0.16, light, postX, 0.695, z, 0.025));
      lamps.push(light);
    }
  }
  return { lot, lamps };
}

export class ParkingRenderer {
  constructor(canvas, effects) {
    this.canvas = canvas;
    this.effects = effects;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'low-power' });
    this.gl.setClearColor(0x173336);
    this.gl.outputColorSpace = THREE.SRGBColorSpace;
    this.gl.toneMapping = THREE.ACESFilmicToneMapping;
    this.gl.toneMappingExposure = 1.22;
    this.scene = new THREE.Scene();
    this.scene.backgroundIntensity = 0.26;
    new THREE.TextureLoader().load(new URL('../assets/bg.jpg', import.meta.url).href, texture => {
      texture.colorSpace = THREE.SRGBColorSpace;
      this.scene.background = texture;
    });
    this.camera = new THREE.OrthographicCamera();
    this.camera.position.set(0, 15, 9.3);
    this.camera.lookAt(0, 0, 0);
    this.scene.add(new THREE.HemisphereLight(0xebfaff, 0x718571, 2.0));
    for (const [color, power, x, y, z] of [[0xffead2, 3.1, -4, 9, 4], [0x95f5ff, 1.7, 4, 5, -5]]) {
      const light = new THREE.DirectionalLight(color, power);
      light.position.set(x, y, z);
      this.scene.add(light);
    }
    this.shadowPaint = makeShadow();
    this.shadowGeometry = new THREE.PlaneGeometry(1, 1);
    this.ray = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.particles = [];
    this.shake = 0;
    this.clock = 0;
  }

  setBoard(board) {
    if (this.display) {
      this.scene.remove(this.display.lot, ...this.cars.map(entry => entry.model));
      this.display.lamps.forEach(material => material.dispose());
      this.cars.forEach(entry => {
        entry.paint.dispose();
        entry.glass.dispose();
        entry.body.children.find(mesh => mesh.material === entry.glass).geometry.dispose();
      });
    }
    this.particles.forEach(particle => this.scene.remove(particle.mesh));
    this.particles = [];
    this.effects.replaceChildren();
    this.shake = 0;
    this.board = board;
    this.display = makeLot(board, this.shadowPaint, this.shadowGeometry);
    this.cars = board.cars.map(car => ({ car, ...makeCar(car, this.shadowPaint, this.shadowGeometry) }));
    this.scene.add(this.display.lot, ...this.cars.map(entry => entry.model));
    this.resize(this.phase);
  }

  resize(phase = 'ready') {
    this.phase = phase;
    if (!this.board) return;
    const width = this.canvas.clientWidth;
    const height = this.canvas.clientHeight;
    if (!width || !height) return;
    const ratio = Math.min(devicePixelRatio || 1, 1.65);
    if (width !== this.width || height !== this.height || ratio !== this.ratio) {
      this.width = width;
      this.height = height;
      this.ratio = ratio;
      this.gl.setPixelRatio(ratio);
      this.gl.setSize(width, height, false);
    }
    const lobby = phase === 'ready';
    const top = lobby ? Math.min(height * 0.34, width * 0.40 + 72) : Math.min(height * 0.36, 170);
    const bottom = height - (lobby ? 139 : 84);
    const viewHeight = Math.max(1, bottom - top);
    const scale = Math.min(width / (this.board.width + 3.75), viewHeight / ((this.board.depth + 2.9) * 0.85 + 0.44));
    const center = ((top + bottom) / 2 - height / 2) / scale;
    this.camera.left = -width / (2 * scale);
    this.camera.right = -this.camera.left;
    this.camera.top = height / (2 * scale) + center;
    this.camera.bottom = -height / (2 * scale) + center;
    this.camera.near = 0.1;
    this.camera.far = 60;
    this.camera.updateProjectionMatrix();
  }

  pick(clientX, clientY) {
    const bounds = this.canvas.getBoundingClientRect();
    this.pointer.set((clientX - bounds.left) / bounds.width * 2 - 1, 1 - (clientY - bounds.top) / bounds.height * 2);
    this.ray.setFromCamera(this.pointer, this.camera);
    const targets = this.cars.filter(entry => !entry.car.cleared).map(entry => entry.target);
    return this.ray.intersectObjects(targets, false)[0]?.object.userData.car;
  }

  project(x, y, z) {
    scratch.set(x, y, z).project(this.camera);
    return { x: (scratch.x + 1) * this.width / 2, y: (1 - scratch.y) * this.height / 2 };
  }

  headingForSwipe(car, dx, dy) {
    const origin = this.project(car.x, 0, car.z);
    const lane = this.project(car.x + car.dir.x, 0, car.z + car.dir.z);
    const x = lane.x - origin.x;
    const y = lane.y - origin.y;
    return dx * x + dy * y > Math.hypot(dx, dy) * Math.hypot(x, y) * 0.66 ? car.heading : 'off-lane';
  }

  pop(car, label, subtext = '', bad = false) {
    const point = this.project(car.x, 0.84, car.z);
    const node = document.createElement('div');
    node.className = bad ? 'pop bad' : 'pop';
    node.style.left = `${Math.max(44, Math.min(this.width - 44, point.x))}px`;
    node.style.top = `${point.y}px`;
    node.textContent = label;
    if (subtext) {
      const sub = document.createElement('b');
      sub.textContent = subtext;
      node.append(sub);
    }
    this.effects.append(node);
    node.addEventListener('animationend', () => node.remove(), { once: true });
  }

  burst(car, blocked) {
    if (this.reduced.matches) return;
    if (blocked) this.shake = 0.26;
    const count = blocked ? 12 : 18;
    for (let i = 0; i < count; i++) {
      const theta = i / count * Math.PI * 2;
      const material = surface(i % 3 ? (blocked ? COLORS.gold : car.palette.roof) : COLORS.porcelain);
      const mesh = new THREE.Mesh(particleGeometry, material);
      const origin = blocked ? 0 : car.length * 0.35;
      mesh.position.set(car.x + car.dir.x * origin, 0.47, car.z + car.dir.z * origin);
      this.scene.add(mesh);
      this.particles.push({ mesh, life: 0.42 + (i % 4) * 0.07, vx: Math.cos(theta) * 1.8, vz: Math.sin(theta) * 1.8, vy: 1.0 + (i % 4) * 0.42 });
    }
  }

  draw(game, dt) {
    if (game.phase !== this.phase) this.resize(game.phase);
    if (game.phase !== 'paused') this.clock += dt;
    const activeDelta = game.phase === 'paused' ? 0 : dt;
    const motion = game.motion;
    for (const [i, entry] of this.cars.entries()) {
      const { car, model, body, marker } = entry;
      const travel = motion?.car === car ? motion.distance : 0;
      model.visible = !car.cleared;
      model.position.set(car.x + car.dir.x * travel, 0, car.z + car.dir.z * travel);
      const idle = game.phase === 'ready' && !this.reduced.matches;
      body.position.y = idle ? Math.sin(this.clock * 2.4 + i * 0.85) * 0.016 : 0;
      marker.scale.setScalar(idle ? 1.04 + Math.sin(this.clock * 2.8 + i * 0.55) * 0.09 : 1.04);
    }

    for (const [i, lamp] of this.display.lamps.entries()) {
      const pulse = this.reduced.matches ? 0 : 0.095 * Math.sin(this.clock * 2.1 + i);
      lamp.color.setHex(COLORS.mint).multiplyScalar(0.91 + pulse);
    }
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const particle = this.particles[i];
      particle.life -= activeDelta;
      if (particle.life <= 0) {
        this.scene.remove(particle.mesh);
        this.particles.splice(i, 1);
        continue;
      }
      particle.vy -= activeDelta * 5.4;
      particle.mesh.position.x += particle.vx * activeDelta;
      particle.mesh.position.y += particle.vy * activeDelta;
      particle.mesh.position.z += particle.vz * activeDelta;
      particle.mesh.rotation.x += activeDelta * 5;
      particle.mesh.scale.setScalar(Math.min(1, particle.life * 7));
    }
    this.shake = Math.max(0, this.shake - activeDelta);
    this.camera.position.x = Math.sin(this.clock * 110) * this.shake * 0.30;
    this.gl.render(this.scene, this.camera);
  }
}

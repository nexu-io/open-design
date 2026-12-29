import * as THREE from '../vendor/three.module.min.js';
import { DEPARTMENTS, FLOOR, PALETTE, RULES } from './config.js';

const point = (x, y, z) => new THREE.Vector3(x, y, z);
const dummy = new THREE.Object3D();

export class MarketRenderer {
  constructor(canvas, effects) {
    this.canvas = canvas;
    this.effects = effects;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xe9d4ab);
    new THREE.TextureLoader().load('./assets/bg.jpg', (texture) => {
      texture.colorSpace = THREE.SRGBColorSpace;
      this.scene.background = texture;
    });
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.gl.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.6));
    this.gl.outputColorSpace = THREE.SRGBColorSpace;
    this.gl.toneMapping = THREE.ACESFilmicToneMapping;
    this.gl.toneMappingExposure = 1.35;
    this.gl.shadowMap.enabled = true;
    this.gl.shadowMap.type = THREE.PCFSoftShadowMap;
    this.camera = new THREE.OrthographicCamera();
    this.materials = new Map();
    this.geometry = {
      box: new THREE.BoxGeometry(1, 1, 1),
      ball: new THREE.SphereGeometry(0.5, 13, 9),
      tube: new THREE.CylinderGeometry(0.5, 0.5, 1, 14),
      burst: new THREE.OctahedronGeometry(0.5)
    };
    this.actors = [];
    this.particles = [];
    this.shake = 0;
    this.scene.add(new THREE.HemisphereLight(0xfff7e8, 0x8eac9c, 2.15));
    const sun = new THREE.DirectionalLight(0xffe0af, 3.0);
    sun.position.set(-5, 10, 4);
    sun.castShadow = true;
    Object.assign(sun.shadow.camera, { left: -7, right: 7, top: 7, bottom: -7, near: 0.5, far: 25 });
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.bias = -0.00045;
    sun.shadow.normalBias = 0.026;
    this.scene.add(sun);
    const fill = new THREE.DirectionalLight(0xa4eced, 1.1);
    fill.position.set(5, 4, -6);
    this.scene.add(fill);

    this.floor();
    this.shelves = DEPARTMENTS.map((department, id) => this.department(department, id));
    this.fixtures();
    this.player = this.person(PALETTE.ink, 0xe9ab80, true);
    this.staff = [this.person(0xf19462, 0xb97657, true), this.person(0x52958f, 0xe7a979, true)];
    this.resize();
  }

  material(color, roughness = 0.49) {
    const id = color + ':' + roughness;
    if (!this.materials.has(id)) {
      this.materials.set(id, new THREE.MeshStandardMaterial({ color, roughness, metalness: roughness < 0.3 ? 0.12 : 0.0 }));
    }
    return this.materials.get(id);
  }

  mesh(parent, shape, color, x, y, z, width, height, depth, roughness, cast = true) {
    const mesh = new THREE.Mesh(this.geometry[shape], this.material(color, roughness));
    mesh.position.set(x, y, z);
    mesh.scale.set(width, height, depth);
    mesh.castShadow = cast;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }

  box(parent, color, x, y, z, width, height, depth, roughness, cast) {
    return this.mesh(parent, 'box', color, x, y, z, width, height, depth, roughness, cast);
  }

  group(x, y, z) {
    const group = new THREE.Group();
    group.position.set(x, y, z);
    this.scene.add(group);
    return group;
  }

  sign(parent, caption, x, y, z, width, height, color = '#fff4d1') {
    const bitmap = document.createElement('canvas');
    bitmap.width = 512;
    bitmap.height = 128;
    const ctx = bitmap.getContext('2d');
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 67px system-ui';
    ctx.fillText(caption, 256, 65, 496);
    const map = new THREE.CanvasTexture(bitmap);
    map.colorSpace = THREE.SRGBColorSpace;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), new THREE.MeshBasicMaterial({
      map, transparent: true, depthWrite: false, toneMapped: false
    }));
    mesh.position.set(x, y, z);
    parent.add(mesh);
  }

  floor() {
    const root = this.scene;
    this.box(root, 0x243e35, 0, -0.49, 0.1, 9.45, 0.26, 8.16);
    this.box(root, 0x568773, 0, -0.29, 0.1, 9.65, 0.22, 8.35);
    this.box(root, 0xf6cb83, 0, -0.14, 0.1, 9.49, 0.12, 8.2);
    const tiles = new THREE.InstancedMesh(this.geometry.box, this.material(0xffffff, 0.37), 88);
    for (let id = 0; id < tiles.count; id++) {
      const col = id % 11;
      const row = Math.floor(id / 11);
      dummy.position.set((col - 5) * 0.85, -0.052, (row - 3.5) * 0.95 - 0.24);
      dummy.scale.set(0.83, 0.1, 0.93);
      dummy.updateMatrix();
      tiles.setMatrixAt(id, dummy.matrix);
      tiles.setColorAt(id, new THREE.Color(PALETTE.tile[(row + col) % 2]));
    }
    tiles.receiveShadow = true;
    root.add(tiles);
    this.box(root, 0x83af92, 0, -0.032, 3.73, 9.37, 0.13, 0.84);
    this.box(root, PALETTE.ink, -0.6, 0.046, 3.66, 1.46, 0.045, 0.85, 0.8);
    this.box(root, PALETTE.mint, -0.6, 0.071, 3.66, 1.19, 0.012, 0.62, 0.8);
    for (let i = 0; i < 6; i++) this.box(root, PALETTE.cream, -0.6 + (i - 2.5) * 0.16, 0.08, 3.66, 0.042, 0.011, 0.48);
    this.box(root, 0x75aa98, 0, 0.7, -3.9, 9.5, 1.4, 0.18);
    this.box(root, 0xb6dac0, -4.65, 0.51, -1.05, 0.16, 1.02, 5.75);
    this.box(root, PALETTE.cream, 0, 1.43, -3.91, 9.6, 0.12, 0.27);
    this.box(root, PALETTE.cream, -4.65, 1.06, -1.05, 0.24, 0.11, 5.85);
    for (const x of [-3.55, 3.55]) {
      this.box(root, PALETTE.cream, x, 0.86, -3.785, 1.5, 0.72, 0.09);
      this.box(root, 0x779ea2, x, 0.87, -3.729, 1.35, 0.58, 0.026, 0.22);
      this.box(root, 0xb4d8c8, x, 0.87, -3.708, 0.054, 0.59, 0.018);
    }
    this.box(root, PALETTE.ink, 0, 1.23, -3.72, 4.22, 0.54, 0.13);
    this.sign(root, 'SUPER MARKET', 0, 1.24, -3.647, 3.75, 0.57);
    for (let i = 0; i < 12; i++) {
      const color = i % 2 ? 0xffe1a8 : PALETTE.coral;
      const x = (i - 5.5) * 0.36;
      this.box(root, color, x, 1.78, -3.48, 0.36, 0.08, 0.83).rotation.x = -0.23;
      this.box(root, color, x, 1.62, -3.07, 0.36, 0.23, 0.09);
    }
    this.plant(-4.06, 3.53, 0xa86a51);
    this.plant(4.03, 3.53, 0xc67e56);
    this.plant(-4.1, -2.95, 0x806050);
  }

  plant(x, z, color) {
    const group = this.group(x, 0, z);
    this.mesh(group, 'tube', color, 0, 0.22, 0, 0.43, 0.43, 0.43);
    this.mesh(group, 'tube', PALETTE.cream, 0, 0.42, 0, 0.47, 0.06, 0.47);
    for (let i = 0; i < 6; i++) {
      const angle = i * Math.PI / 3;
      const leaf = this.mesh(group, 'ball', i % 2 ? 0x4c9b64 : 0x81af62, Math.cos(angle) * 0.17, 0.64, Math.sin(angle) * 0.17, 0.19, 0.53, 0.2);
      leaf.rotation.set(Math.sin(angle) * 0.64, 0, -Math.cos(angle) * 0.64);
    }
  }

  department(department, id) {
    const { x, z, color, goods, name } = department;
    const open = this.group(x, 0, z);
    const locked = this.group(x, 0, z);
    this.box(open, PALETTE.ink, 0, 0.106, 0, 2.08, 0.21, 1.26);
    this.box(open, color, 0, 0.45, 0, 2, 0.58, 1.19);
    this.box(open, PALETTE.cream, 0, 0.76, 0, 2.12, 0.12, 1.26, 0.29);
    this.box(open, color, 0, 0.9, -0.27, 2, 0.2, 0.58);
    this.box(open, PALETTE.ink, 0, 0.44, 0.603, 1.62, 0.32, 0.025);
    this.sign(open, name.toUpperCase(), 0, 0.44, 0.623, 1.5, 0.31);
    for (const end of [-1, 1]) {
      this.box(open, color, end * 0.995, 0.925, 0, 0.08, 0.27, 1.23);
      this.box(open, PALETTE.cream, end * 0.47, 0.83, 0.28, 0.036, 0.12, 0.61);
    }
    const products = Array.from({ length: RULES.capacity }, (_, slot) => {
      const item = new THREE.Group();
      item.position.set((slot % 4 - 1.5) * 0.43, slot < 4 ? 0.87 : 1.06, slot < 4 ? 0.275 : -0.27);
      open.add(item);
      for (let i = 0; i < 3; i++) {
        const cx = (i - 1) * 0.12;
        const tint = goods[(i + Math.floor(slot / 2)) % goods.length];
        if (id < 2) {
          this.mesh(item, 'ball', tint, cx, 0.105 + (i === 1 ? 0.04 : 0), i % 2 * 0.11 - 0.06, 0.17, id ? 0.19 : 0.16, id ? 0.28 : 0.17, 0.36);
          if (id === 0) this.box(item, 0x528746, cx, 0.19 + (i === 1 ? 0.04 : 0), i % 2 * 0.11 - 0.06, 0.038, 0.045, 0.04);
        } else {
          this.mesh(item, id === 2 ? 'box' : 'tube', tint, cx, 0.13, i % 2 * 0.08, 0.105, 0.26, 0.13, 0.27);
          this.box(item, PALETTE.cream, cx, id === 2 ? 0.264 : 0.125, i % 2 * 0.08 + (id === 3 ? 0.05 : 0), 0.102, 0.033, 0.12);
        }
      }
      return item;
    });
    this.box(locked, color, 0, 0.018, 0, 2.12, 0.045, 1.26);
    this.box(locked, 0xc19b67, 0, 0.27, 0, 1.48, 0.49, 0.76);
    this.box(locked, 0xffd99a, 0, 0.535, 0, 1.52, 0.06, 0.8);
    this.box(locked, PALETTE.ink, 0, 0.34, 0.39, 1.1, 0.21, 0.024);
    this.sign(locked, name.toUpperCase(), 0, 0.34, 0.407, 1.02, 0.25);
    for (const edge of [-0.598, 0.598]) this.box(locked, 0x8d794f, edge, 0.29, 0.392, 0.07, 0.48, 0.03);
    return { open, locked, products };
  }

  fixtures() {
    const register = this.group(FLOOR.checkout.x, 0, FLOOR.checkout.z);
    this.box(register, PALETTE.ink, 0, 0.29, 0, 1.77, 0.56, 0.8);
    this.box(register, PALETTE.coral, 0, 0.62, 0, 1.85, 0.15, 0.91, 0.31);
    this.box(register, 0xffae86, 0, 0.35, 0.414, 1.59, 0.33, 0.035);
    this.sign(register, 'CHECKOUT', 0, 0.35, 0.44, 1.5, 0.33, '#234738');
    this.box(register, 0x42635a, -0.36, 0.704, 0.032, 0.99, 0.032, 0.55);
    this.box(register, PALETTE.ink, 0.59, 0.817, 0.07, 0.35, 0.24, 0.28);
    this.box(register, 0x8defb4, 0.59, 0.86, 0.225, 0.27, 0.124, 0.02, 0.21);
    const dock = this.group(FLOOR.receiving.x, 0, FLOOR.receiving.z);
    this.box(dock, 0x9b734c, -0.16, 0.118, 0, 1.31, 0.22, 0.95);
    this.box(dock, 0xe7ab65, -0.16, 0.38, 0, 1.19, 0.37, 0.84);
    this.box(dock, PALETTE.cream, -0.16, 0.578, 0, 1.25, 0.06, 0.91);
    this.box(dock, 0x785641, -0.16, 0.39, 0.429, 1.03, 0.21, 0.013);
    this.sign(dock, 'STOCK', -0.16, 0.39, 0.44, 0.95, 0.21);
    this.box(dock, 0xf3cc75, -0.3, 0.72, 0.07, 0.58, 0.23, 0.48);
    this.box(dock, 0xb38852, -0.3, 0.844, 0.07, 0.085, 0.02, 0.49);
  }

  person(shirt, skin, apron = false) {
    const root = this.group(0, 0, 0);
    const left = this.group(0, 0, 0);
    const right = this.group(0, 0, 0);
    left.position.set(-0.091, 0.25, 0);
    right.position.set(0.091, 0.25, 0);
    root.add(left, right);
    for (const leg of [left, right]) {
      this.box(leg, 0x2e4d52, 0, -0.087, 0, 0.118, 0.19, 0.12);
      this.box(leg, 0x363b32, 0, -0.19, 0.035, 0.126, 0.096, 0.19);
    }
    this.mesh(root, 'ball', shirt, 0, 0.414, 0, 0.35, 0.44, 0.26);
    if (apron) this.box(root, PALETTE.cream, 0, 0.39, 0.128, 0.21, 0.25, 0.027);
    for (const side of [-1, 1]) {
      this.mesh(root, 'ball', shirt, side * 0.165, 0.49, 0, 0.125, 0.23, 0.12);
      this.mesh(root, 'ball', skin, side * 0.18, 0.36, 0.033, 0.106, 0.17, 0.105);
      this.mesh(root, 'ball', skin, side * 0.144, 0.719, 0, 0.073, 0.1, 0.07);
      this.mesh(root, 'ball', 0x3a3529, side * 0.054, 0.745, 0.132, 0.021, 0.029, 0.017, 0.5, false);
    }
    this.mesh(root, 'ball', skin, 0, 0.735, 0, 0.33, 0.34, 0.285);
    this.mesh(root, 'ball', apron ? shirt : 0x463b32, 0, 0.865, -0.02, 0.345, 0.17, 0.301);
    if (apron) this.box(root, shirt, 0, 0.865, 0.129, 0.206, 0.038, 0.17);
    return { root, left, right };
  }

  pose(model, actor, time) {
    const wave = actor.moving ? Math.sin(time * 18 + (actor.id ?? 0)) : 0;
    model.root.position.set(actor.x, Math.abs(wave) * 0.046, actor.z);
    model.root.rotation.y = actor.yaw;
    model.left.rotation.x = wave * 0.51;
    model.right.rotation.x = -wave * 0.51;
  }

  resize() {
    const { clientWidth: width, clientHeight: height } = this.canvas;
    if (!width || !height) return;
    this.width = width;
    this.height = height;
    this.gl.setSize(width, height, false);
    const aspect = width / height;
    const span = Math.max(9.6, 10.6 / aspect);
    this.camera.left = -span * aspect / 2;
    this.camera.right = span * aspect / 2;
    this.camera.top = span / 2;
    this.camera.bottom = -span / 2;
    this.camera.position.set(3.55, 10, 14);
    this.camera.lookAt(0, 0.18, 0);
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
  }

  project(x, y, z) {
    const p = point(x, y, z).project(this.camera);
    return { x: (p.x + 1) * this.width / 2, y: (1 - p.y) * this.height / 2 };
  }

  hit(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const hotspots = [
      ...DEPARTMENTS.map((d, id) => ({ type: 'shelf', department: id, x: d.x, y: 0.71, z: d.z })),
      { type: 'checkout', ...FLOOR.checkout, y: 0.61 }
    ];
    const radius = this.width * 0.111;
    return hotspots.map(({ x: mx, y: my, z, ...action }) => {
      const p = this.project(mx, my, z);
      return { action, distance: Math.hypot(p.x - x, (p.y - y) * 1.28) };
    }).sort((a, b) => a.distance - b.distance).find((entry) => entry.distance <= radius)?.action;
  }

  effect(event) {
    const department = DEPARTMENTS[event.id];
    const where = department ?? (event.type === 'hire' ? FLOOR.receiving : event.x !== undefined ? event : FLOOR.checkout);
    const { x, z } = where;
    const colors = { stock: PALETTE.mint, open: PALETTE.brass, sale: PALETTE.coral, collect: PALETTE.brass, hire: PALETTE.mint, win: PALETTE.brass };
    const labels = {
      stock: '+' + event.amount + ' stock', open: 'Aisle open!', short: 'Need $' + event.amount,
      sale: event.combo > 1 ? '+$' + event.amount + ' · ×' + event.combo : '+$' + event.amount,
      collect: '$' + event.amount + ' banked', hire: 'Helper hired', lost: 'Walked out'
    };
    if (labels[event.type] && !event.automated) {
      const p = this.project(x, 1.13, z);
      const popup = document.createElement('span');
      popup.className = 'popup popup--' + event.type;
      popup.textContent = labels[event.type];
      popup.style.left = p.x + 'px';
      popup.style.top = p.y + 'px';
      this.effects.append(popup);
      popup.addEventListener('animationend', () => popup.remove(), { once: true });
    }
    const color = colors[event.type];
    if (!color) return;
    const size = event.type === 'win' ? 42 : event.type === 'open' || event.type === 'collect' ? 15 : 6;
    if (size > 6) this.shake = event.type === 'win' ? 0.2 : 0.105;
    for (let i = 0; i < size; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 1.2 + Math.random() * 2.7;
      const mesh = this.mesh(this.scene, 'burst', i % 3 ? color : PALETTE.cream, x, 1, z, 0.12, 0.18, 0.12, 0.25, false);
      this.particles.push({ mesh, vx: Math.cos(angle) * speed, vy: 1.6 + speed * 0.61, vz: Math.sin(angle) * speed, life: 0.46 + Math.random() * 0.42 });
    }
  }

  render(game, time, dt) {
    const preview = game.phase === 'title';
    this.shelves.forEach(({ open, locked, products }, id) => {
      const shelf = game.shelves[id];
      open.visible = preview || shelf.open;
      locked.visible = !open.visible;
      products.forEach((product, index) => { product.visible = index < (preview ? 8 : shelf.stock); });
    });
    const guests = preview
      ? DEPARTMENTS.map((d, id) => ({ id, x: Math.sign(d.x) * (0.79 + Math.sin(time * (0.75 + id * 0.18)) * 0.38), z: d.z + 0.32, yaw: Math.sign(d.x) * 1.35, moving: true }))
      : game.customers;
    for (let i = 0; i < guests.length; i++) {
      this.actors[i] ??= this.person(PALETTE.clothes[i % PALETTE.clothes.length], [0xe3a87e, 0xb57455, 0xf0bc91][i % 3]);
      this.actors[i].root.visible = true;
      this.pose(this.actors[i], guests[i], time);
    }
    for (let i = guests.length; i < this.actors.length; i++) this.actors[i].root.visible = false;
    this.pose(this.player, game.player, time);
    this.staff.forEach((model, i) => {
      model.root.visible = game.staff > i;
      if (model.root.visible) this.pose(model, i ? { x: 3.22, z: 2.99, yaw: 3.4 } : {
        x: -0.62 + Math.sin(time * 1.22) * 0.4, z: 0.3 + Math.cos(time * 1.22) * 1.48, yaw: time * 1.22, moving: true
      }, time);
    });
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life < 0) {
        p.mesh.removeFromParent();
        this.particles.splice(i, 1);
        continue;
      }
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y += p.vy * dt;
      p.mesh.position.z += p.vz * dt;
      p.vy -= 8 * dt;
      p.mesh.rotation.x += dt * 8;
      p.mesh.rotation.y += dt * 11;
      p.mesh.scale.setScalar(0.13 * Math.min(1, p.life * 5));
    }
    this.shake = Math.max(0, this.shake - dt);
    this.canvas.style.translate = this.shake > 0 ? (Math.sin(this.shake * 178) * this.shake * 29) + 'px 0' : '';
    this.gl.render(this.scene, this.camera);
  }

  clearEffects() {
    for (const { mesh } of this.particles) mesh.removeFromParent();
    this.particles.length = 0;
    this.effects.replaceChildren();
    this.shake = 0;
  }
}

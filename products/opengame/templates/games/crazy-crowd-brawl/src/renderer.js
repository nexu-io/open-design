import * as THREE from '../vendor/three.module.min.js';
import { ARENA, COLORS } from './config.js';

const PALETTE = [COLORS.player, ...COLORS.rivals, COLORS.neutral];
const rand = n => {
  const value = Math.sin(n * 127.1 + 38.6) * 43758.5453;
  return value - Math.floor(value);
};
const paint = (color, roughness = 0.58, metalness = 0.05) =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness });

export class Renderer {
  constructor(canvas, overlay) {
    this.canvas = canvas;
    this.overlay = overlay;
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 150);
    this.camera.position.set(0, 39, 26);
    this.camera.lookAt(0, 0, 0);
    this.gpu = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.gpu.setPixelRatio(Math.min(devicePixelRatio || 1, 1.6));
    this.gpu.outputColorSpace = THREE.SRGBColorSpace;
    this.gpu.toneMapping = THREE.ACESFilmicToneMapping;
    this.gpu.toneMappingExposure = 1.2;
    this.gpu.setClearColor('#242332');
    new THREE.TextureLoader().load('./assets/bg.jpg', image => {
      image.colorSpace = THREE.SRGBColorSpace;
      this.scene.background = image;
      this.resize();
    });
    const sky = new THREE.HemisphereLight('#fff1db', '#58638a', 2.05);
    const sun = new THREE.DirectionalLight('#ffe0b0', 2.55);
    sun.position.set(-12, 22, 10);
    const rim = new THREE.DirectionalLight('#98dcff', 1.5);
    rim.position.set(9, 8, -15);
    this.scene.add(sky, sun, rim);
    this.world = new THREE.Group();
    this.scene.add(this.world);
    this.labels = new Map();
    this.effects = [];
    this.markers = new Map();
    this.ink = new THREE.Object3D();
    this.point = new THREE.Vector3();
    this.shake = 0;
    this.time = 0;
    this.initCrowds();
    this.resize();
  }

  resize() {
    const { clientWidth: width, clientHeight: height } = this.canvas;
    if (!width || !height) return;
    this.gpu.setSize(width, height, false);
    const aspect = width / height;
    const background = this.scene.background;
    if (background?.isTexture) {
      const ratio = background.image.width / background.image.height;
      background.repeat.set(Math.min(1, aspect / ratio), Math.min(1, ratio / aspect));
      background.offset.set((1 - background.repeat.x) / 2, (1 - background.repeat.y) / 2);
    }
    const span = Math.max(16, 12.15 / aspect);
    Object.assign(this.camera, { left: -span * aspect, right: span * aspect, top: span, bottom: -span });
    this.camera.updateProjectionMatrix();
  }

  mesh(geometry, material, x, y, z, group = this.world) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    group.add(mesh);
    return mesh;
  }

  box(w, h, d, material, x, y, z, group) {
    return this.mesh(new THREE.BoxGeometry(w, h, d), material, x, y, z, group);
  }

  sign(word, x, y, z, width, height, color, ground = false) {
    const label = document.createElement('canvas');
    label.width = 512;
    label.height = 128;
    const brush = label.getContext('2d');
    brush.fillStyle = color;
    brush.textAlign = 'center';
    brush.textBaseline = 'middle';
    brush.font = '900 80px system-ui';
    brush.fillText(word, 256, 64, 495);
    const texture = new THREE.CanvasTexture(label);
    texture.colorSpace = THREE.SRGBColorSpace;
    const material = new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false });
    const sign = this.mesh(new THREE.PlaneGeometry(width, height), material, x, y, z);
    if (ground) sign.rotation.x = -Math.PI / 2;
  }

  asphalt(surface) {
    const image = document.createElement('canvas');
    image.width = image.height = 512;
    const brush = image.getContext('2d');
    brush.fillStyle = surface;
    brush.fillRect(0, 0, 512, 512);
    const vignette = brush.createRadialGradient(256, 256, 65, 256, 256, 355);
    vignette.addColorStop(0, '#fff1d627');
    vignette.addColorStop(1, '#110c2d4d');
    brush.fillStyle = vignette;
    brush.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 4200; i++) {
      brush.fillStyle = i % 2 ? '#fff0c824' : '#1713233d';
      brush.fillRect(rand(i * 3) * 512, rand(i * 3 + 1) * 512, 1 + rand(i * 3 + 2) * 2, 1);
    }
    const texture = new THREE.CanvasTexture(image);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = Math.min(4, this.gpu.capabilities.getMaxAnisotropy());
    const floor = paint('#ffffff', 0.86);
    floor.map = texture;
    return floor;
  }

  build(stage, index) {
    this.world.traverse(node => {
      node.geometry?.dispose();
      node.material?.map?.dispose();
      node.material?.dispose();
    });
    this.world.clear();
    this.markers.clear();
    this.resetEffects();
    const road = this.asphalt(stage.surface);
    const base = paint('#1f2434');
    const curb = paint('#766977');
    const concrete = paint('#4f4b60');
    const stripe = new THREE.MeshBasicMaterial({ color: '#999398', toneMapped: false });
    const accent = paint(stage.accent, 0.32);
    const lamp = new THREE.MeshBasicMaterial({ color: '#ffe5a5', toneMapped: false });
    const dark = paint('#292d3f');
    const glass = paint('#7897a3', 0.2, 0.4);
    const rail = paint('#a78878', 0.35, 0.35);
    this.box(23.6, 1.4, 27.7, base, 0, -0.86, 0);
    this.box(22, 0.18, 26, concrete, 0, -0.1, 0);
    this.mesh(new THREE.PlaneGeometry(21.95, 25.95), road, 0, 0, 0).rotation.x = -Math.PI / 2;
    for (const side of [-1, 1]) {
      this.box(0.65, 0.28, 27.4, curb, side * 11.28, -0.02, 0);
      this.box(0.07, 0.04, 24.6, stripe, side * 10.54, 0.01, 0);
      this.box(22, 0.27, 0.6, curb, 0, -0.02, side * 13.25);
      this.box(21, 0.055, 0.11, rail, 0, -0.4, side * 13.88);
      for (let i = 0; i < 11; i++) {
        this.box(0.45, 0.155, 0.32, i % 2 ? dark : accent, side * (4.75 + i * 0.52), 0.015, 13.25);
      }
      for (const z of [-10, 0, 10]) {
        const x = side * 11.32;
        this.box(0.48, 0.18, 0.48, concrete, x, 0.15, z);
        this.box(0.14, 2.6, 0.14, dark, x, 1.36, z);
        this.box(0.9, 0.15, 0.22, dark, x - side * 0.38, 2.55, z);
        this.box(0.4, 0.09, 0.38, lamp, x - side * 0.77, 2.49, z);
      }
      for (let i = 0; i < 7; i++) {
        const z = -10.8 + 3.6 * i;
        const height = 0.5 + rand(i + side + index) * (z > 3 ? 0.7 : 2.8);
        const x = side * 12.5;
        this.box(1.2, height, 2.25, concrete, x, height / 2 - 0.35, z);
        this.box(1.43, 0.15, 2.42, base, x, height - 0.29, z);
        for (const offset of [-0.56, 0.04, 0.64]) {
          this.box(0.034, 0.26, 0.28, i % 3 ? lamp : glass, x - side * 0.61, height - 0.67, z + offset);
        }
        this.box(0.38, 0.18, 0.78, accent, x - side * 0.21, height - 0.12, z + 0.42);
      }
    }
    for (let i = 0; i < 8; i++) this.box(0.11, 0.025, 1.15, stripe, 0, 0.005, -10.5 + i * 3);
    for (let i = 0; i < 10; i++) this.box(0.48, 0.026, 1.27, stripe, (i - 4.5) * 0.75, 0.004, 8.3);
    for (let i = 0; i < 30; i++) {
      const x = (rand(i * 3 + 1) - 0.5) * 19;
      const z = (rand(i * 3 + 2) - 0.5) * 24;
      this.box(0.28 + rand(i * 3) * 0.65, 0.012, 0.045, concrete, x, 0.003, z);
    }
    this.box(8.3, 0.19, 0.16, dark, 0, 2.32, -13.1);
    for (const x of [-4.1, 4.1]) this.box(0.25, 2.5, 0.24, dark, x, 1.16, -13.1);
    this.box(6.95, 0.73, 0.2, base, 0, 2.28, -13.08);
    this.sign(stage.name.toUpperCase(), 0, 2.28, -12.96, 6.5, 0.8, stage.accent);
    this.sign(String(index + 1).padStart(2, '0'), -7.6, 0.023, -9.8, 4.8, 1.35, '#a49a9c', true);
    const propShade = new THREE.MeshBasicMaterial({ color: '#1a1729', opacity: 0.32, transparent: true, depthWrite: false });
    for (const [x, z, kind] of stage.blocks) {
      const shadow = this.mesh(new THREE.CircleGeometry(1, 20), propShade, x + 0.32, 0.027, z - 0.31);
      shadow.rotation.x = -Math.PI / 2;
      shadow.scale.set(kind === 'stall' ? 1.37 : 1.01, kind === 'van' ? 1.72 : 1.0, 1);
      if (kind === 'van') {
        this.box(1.26, 0.15, 2.75, base, x, 0.025, z);
        this.box(1.27, 0.68, 2.48, accent, x, 0.48, z);
        this.box(1.13, 0.53, 1.55, accent, x, 0.93, z - 0.23);
        this.box(1.03, 0.32, 0.05, glass, x, 0.91, z + 0.56);
        for (const side of [-1, 1]) {
          this.box(0.26, 0.18, 0.08, lamp, x + side * 0.43, 0.44, z + 1.25);
          for (const axle of [-0.75, 0.75]) this.box(0.25, 0.46, 0.51, dark, x + side * 0.57, 0.25, z + axle);
        }
      } else if (kind === 'stall') {
        this.box(1.75, 0.75, 1.32, concrete, x, 0.38, z);
        this.box(1.9, 0.09, 1.48, accent, x, 0.77, z);
        for (const side of [-1, 1]) this.box(0.07, 1.35, 0.08, dark, x + side * 0.83, 1, z - 0.58);
        for (let i = 0; i < 7; i++) this.box(0.3, 0.13, 1.57, i % 2 ? accent : lamp,
          x + (i - 3) * 0.3, 1.67, z).rotation.x = -0.14;
      } else {
        for (const [dx, dz, height] of [[-0.37, 0.15, 0.55], [0.35, -0.15, 0.8]]) {
          this.box(0.68, height, 0.74, concrete, x + dx, height / 2, z + dz);
          this.box(0.73, 0.095, 0.79, accent, x + dx, height, z + dz);
          this.box(0.45, 0.06, 0.025, rail, x + dx, height * 0.6, z + dz + 0.38);
        }
      }
    }
  }

  initCrowds() {
    const skin = paint('#efaf80', 0.56);
    const boot = paint('#263047', 0.48);
    const shadow = new THREE.MeshBasicMaterial({ color: '#171822', transparent: true, opacity: 0.31, depthWrite: false });
    const part = (geometry, material, limit = 48) => {
      const mesh = new THREE.InstancedMesh(geometry, material, limit);
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.scene.add(mesh);
      return mesh;
    };
    const ball = new THREE.SphereGeometry(1, 10, 8);
    this.crowds = PALETTE.map(color => {
      const cloth = paint(color, 0.34, 0.15);
      return {
        shadow: part(new THREE.CircleGeometry(1, 12), shadow),
        torso: part(ball, cloth), face: part(ball, skin), cap: part(ball, cloth),
        visor: part(ball, boot), hands: part(ball, cloth, 96), feet: part(ball, boot, 96),
      };
    });
    this.sparks = part(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial(), 160);
    this.flyers = part(ball, paint('#ffffff', 0.36), 40);
  }

  stamp(mesh, x, y, z, sx, sy, sz, rx = 0, ry = 0, rz = 0, color) {
    const ink = this.ink;
    ink.position.set(x, y, z);
    ink.scale.set(sx, sy, sz);
    ink.rotation.set(rx, ry, rz);
    ink.updateMatrix();
    mesh.setMatrixAt(mesh.count, ink.matrix);
    if (color) mesh.setColorAt(mesh.count, color);
    mesh.count++;
  }

  drawCrowd(team, palette, scale = 1) {
    const parts = this.crowds[palette];
    for (let i = 0; i < team.count && parts.torso.count < 48; i++) {
      const angle = i * 2.39996 + palette;
      const distance = Math.sqrt(i) * 0.5;
      const speed = Math.min(1, Math.hypot(team.vx || 0, team.vz || 0) / 4);
      const stride = Math.sin(this.time * (8 + speed * 9) + i * 1.4) * speed;
      const bounce = Math.abs(stride) * 0.13 + (team.hop || 0) * (0.17 + rand(i) * 0.29);
      const x = team.x + Math.cos(angle) * distance + stride * 0.032;
      const z = team.z + Math.sin(angle) * distance;
      const heading = team.heading || 0;
      const fx = Math.sin(heading);
      const fz = Math.cos(heading);
      const id = parts.torso.count;
      this.stamp(parts.shadow, x, 0.026 + (id % 3) * 0.003, z, 0.29, 0.22, 1, -Math.PI / 2);
      this.stamp(parts.torso, x, 0.46 * scale + bounce, z, 0.23 * scale, 0.31 * scale, 0.2 * scale, 0, heading, stride * 0.13);
      this.stamp(parts.face, x, 0.82 * scale + bounce, z, 0.198 * scale, 0.2 * scale, 0.19 * scale);
      this.stamp(parts.cap, x, 0.94 * scale + bounce, z, 0.22 * scale, 0.124 * scale, 0.21 * scale);
      this.stamp(parts.visor, x + fx * 0.119, 0.86 * scale + bounce, z + fz * 0.119,
        0.197 * scale, 0.05 * scale, 0.14 * scale, 0, heading);
      for (const side of [-1, 1]) {
        this.stamp(parts.hands, x + fz * side * 0.25 - fx * side * stride * 0.12, 0.45 * scale + bounce,
          z - fx * side * 0.25 - fz * side * stride * 0.12, 0.105, 0.133, 0.108);
        this.stamp(parts.feet, x + fz * side * 0.105 + fx * side * stride * 0.17, 0.115 + bounce,
          z - fx * side * 0.105 + fz * side * stride * 0.17, 0.095, 0.12, 0.15, stride * side, heading);
      }
    }
  }

  marker(id, color) {
    if (this.markers.has(id)) return this.markers.get(id);
    const material = new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    const ring = this.mesh(new THREE.RingGeometry(0.93, 1, 44), material, 0, 0.038, 0);
    ring.rotation.x = -Math.PI / 2;
    this.markers.set(id, ring);
    return ring;
  }

  tag(id, text, x, y, z, color, className) {
    let node = this.labels.get(id);
    if (!node) {
      node = document.createElement('span');
      node.className = className;
      this.overlay.append(node);
      this.labels.set(id, node);
    }
    node.textContent = text;
    node.style.setProperty('--tag', color);
    this.point.set(x, y, z).project(this.camera);
    node.style.left = `${50 + this.point.x * 50}%`;
    node.style.top = `${50 - this.point.y * 50}%`;
    this.activeLabels.add(id);
  }

  resetEffects() {
    this.effects = [];
    this.shake = 0;
    for (const node of this.labels.values()) node.remove();
    this.labels.clear();
  }

  burst(event) {
    const clash = event.type !== 'recruit';
    const color = event.type === 'hit' ? '#ff8b63' : clash ? '#ffe095' : COLORS.player;
    this.effects.push({ ...event, color, age: 0, id: Symbol(), seed: Math.random() * 100 });
    if (this.effects.length > 10) this.effects.shift();
    if (clash) this.shake = 0.19;
  }

  render(game, dt) {
    const frozen = game.phase === 'paused';
    if (!frozen) this.time += dt;
    const title = game.phase === 'title';
    this.shake = Math.max(0, this.shake - dt);
    const shake = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : this.shake;
    this.camera.position.set((title ? 5.2 : 0) + Math.sin(this.time * 110) * shake, 39,
      (title ? 33 : 28) + Math.cos(this.time * 89) * shake);
    this.camera.lookAt(0, 0, 0);
    this.camera.updateMatrixWorld();
    this.activeLabels = new Set();
    for (const parts of this.crowds) for (const mesh of Object.values(parts)) mesh.count = 0;
    for (const ring of this.markers.values()) ring.visible = false;
    const teams = [game.player, ...game.rivals];
    for (const team of teams) {
      if (!team.count) continue;
      const player = team === game.player;
      const side = player ? 0 : team.id + 1;
      const view = title ? {
        ...team, x: team.x + Math.sin(this.time * 1.4 + side) * 1.15,
        z: team.z + Math.cos(this.time * 1.1 + side) * 0.65, vx: 2, heading: this.time + side,
      } : team;
      this.drawCrowd(view, side, player ? 1.16 : 1);
      const ring = this.marker(team.id, PALETTE[side]);
      const span = 0.8 + Math.sqrt(team.count) * 0.47;
      ring.position.set(view.x, 0.04, view.z);
      ring.scale.setScalar(span);
      ring.material.opacity = team.cooldown ? 0.4 : player ? 0.87 : 0.6;
      ring.visible = true;
      this.tag(team.id, player ? `YOU · ${team.count}` : String(team.count),
        view.x, 1.85, view.z - 0.22, PALETTE[side], player ? 'squad-tag own' : 'squad-tag');
    }
    for (const pack of game.packs) {
      if (!pack.count) continue;
      this.drawCrowd(pack, PALETTE.length - 1, 0.78);
      if (!title) this.tag(`pack-${pack.id}`, `+${pack.count}`, pack.x, 1.1, pack.z - 0.46,
        COLORS.neutral, 'squad-tag recruit-tag');
    }
    this.sparks.count = 0;
    this.flyers.count = 0;
    for (const effect of this.effects) {
      if (!frozen) effect.age += dt;
      const age = effect.age;
      if (age >= 0.95) continue;
      const color = new THREE.Color(effect.color);
      this.tag(effect.id, effect.text, effect.x, 1.6 + age * 3.8, effect.z, effect.color, 'popup');
      this.labels.get(effect.id).style.opacity = String(Math.min(1, (0.95 - age) * 4));
      for (let i = 0; i < 18 && this.sparks.count < 160; i++) {
        const n = effect.seed + i;
        const angle = rand(n) * Math.PI * 2;
        const reach = age * (2 + rand(n + 1) * 6);
        const y = 0.55 + age * (3 + rand(n + 2) * 5) - age * age * 8;
        const size = (0.11 + rand(n + 3) * 0.11) * (1 - age);
        if (y > 0) this.stamp(this.sparks, effect.x + Math.cos(angle) * reach, y,
          effect.z + Math.sin(angle) * reach, size, size * 2, size, i + age * 10, age * 5, i, color);
      }
      for (let i = 0; i < (effect.fly || 0) && this.flyers.count < 40; i++) {
        const y = 0.65 + age * (6 + rand(i) * 5) - age * age * 12;
        const side = rand(i + 1) - 0.5;
        if (y > 0) this.stamp(this.flyers, effect.x + age * (effect.dx * 6 + side * 4), y,
          effect.z + age * (effect.dz * 6 + side * 4), 0.21, 0.42, 0.19, age * 15, i, age * 11,
          new THREE.Color(effect.type === 'hit' ? COLORS.player : COLORS.rivals[effect.color]));
      }
    }
    this.effects = this.effects.filter(effect => effect.age < 0.95);
    for (const [id, node] of this.labels) {
      if (this.activeLabels.has(id)) continue;
      node.remove();
      this.labels.delete(id);
    }
    for (const parts of [...this.crowds, { sparks: this.sparks, flyers: this.flyers }]) {
      for (const mesh of Object.values(parts)) {
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
    }
    this.gpu.render(this.scene, this.camera);
  }
}

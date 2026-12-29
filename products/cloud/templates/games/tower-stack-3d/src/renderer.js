import * as THREE from '../vendor/three.module.min.js';
import { PALETTES, TUNING } from './config.js';

const { floorHeight } = TUNING;
const UP = new THREE.Vector3(0, 1, 0);
const CAMERA_OFFSET = new THREE.Vector3(8, 6.8, 8);
const WHITE = new THREE.Color('#fff5ff');

export class TowerRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.gl = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    this.gl.outputColorSpace = THREE.SRGBColorSpace;
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
    this.box = new THREE.BoxGeometry();
    this.sheenPlane = new THREE.PlaneGeometry(0.90, 0.90);
    this.sheenMaterial = this.makeSheen();
    this.tower = new THREE.Group();
    this.preview = new THREE.Group();
    this.guide = new THREE.Group();
    this.scene.add(this.tower, this.preview, this.guide);
    this.materials = new Map();
    this.placed = [];
    this.effects = [];
    this.clock = 0;
    this.shake = 0;
    this.focus = new THREE.Vector3();
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.scene.add(new THREE.HemisphereLight('#f5eaff', '#6958ad', 1.85));
    this.light('#fff1d5', 2.35, 3, 8, -5);
    this.light('#b39cff', 1.4, -4, 3, 5);

    this.plinth = new THREE.Group();
    this.plinth.add(this.boxMesh(this.finish('#292459', 0.32), 3.9, 0.32, 3.9, -0.49));
    this.plinth.add(this.boxMesh(this.finish('#7563c5'), 3.93, 0.045, 3.93, -0.32));
    this.plinth.add(this.boxMesh(this.finish('#49427a'), 3.68, 0.08, 3.68, -0.275));
    this.scene.add(this.plinth, this.makeShadow());
    this.active = this.slab();
    this.tower.add(this.active);
    this.guideMaterial = new THREE.MeshBasicMaterial({ color: '#fef4ff', transparent: true, opacity: 0.72, depthWrite: false });
    for (let index = 0; index < 8; index++) this.guide.add(new THREE.Mesh(this.box, this.guideMaterial));

    this.sky = new THREE.TextureLoader().load('./assets/bg.jpg', (texture) => {
      texture.colorSpace = THREE.SRGBColorSpace;
      this.scene.background = texture;
      this.fitBackground();
    });
    this.resize();
    new ResizeObserver(() => this.resize()).observe(canvas);
  }

  light(color, intensity, x, y, z) {
    const light = new THREE.DirectionalLight(color, intensity);
    light.position.set(x, y, z);
    this.scene.add(light);
  }

  finish(color, roughness = 0.34) {
    return new THREE.MeshPhysicalMaterial({ color, roughness, clearcoat: 0.65, clearcoatRoughness: 0.22 });
  }

  boxMesh(material, x, y, z, height = 0) {
    const mesh = new THREE.Mesh(this.box, material);
    mesh.scale.set(x, y, z);
    mesh.position.y = height;
    return mesh;
  }

  makeShadow() {
    const image = document.createElement('canvas');
    image.width = image.height = 128;
    const context = image.getContext('2d');
    const gradient = context.createRadialGradient(64, 64, 5, 64, 64, 64);
    gradient.addColorStop(0, 'rgba(31, 20, 81, .53)');
    gradient.addColorStop(0.45, 'rgba(43, 26, 89, .24)');
    gradient.addColorStop(1, 'rgba(43, 26, 89, 0)');
    context.fillStyle = gradient;
    context.fillRect(0, 0, 128, 128);
    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(9, 7), new THREE.MeshBasicMaterial({
      map: new THREE.CanvasTexture(image), transparent: true, depthWrite: false,
    }));
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.set(0.58, -0.67, 0.48);
    return shadow;
  }

  makeSheen() {
    const image = document.createElement('canvas');
    image.width = image.height = 64;
    const context = image.getContext('2d');
    const gradient = context.createLinearGradient(0, 0, 64, 64);
    gradient.addColorStop(0, 'rgba(255,255,255,0.24)');
    gradient.addColorStop(0.39, 'rgba(255,255,255,0.13)');
    gradient.addColorStop(0.56, 'rgba(255,255,255,0)');
    gradient.addColorStop(1, 'rgba(255,255,255,0)');
    context.fillStyle = gradient;
    context.fillRect(0, 0, 64, 64);
    return new THREE.MeshBasicMaterial({
      map: new THREE.CanvasTexture(image), transparent: true, depthWrite: false,
    });
  }

  slab() {
    const group = new THREE.Group();
    group.add(
      this.boxMesh(undefined, 0.98, 0.31, 0.98, -0.058),
      this.boxMesh(undefined, 1, 0.036, 1, 0.107),
      this.boxMesh(undefined, 0.977, 0.102, 0.977, 0.174),
      this.boxMesh(undefined, 0.90, 0.012, 0.90, 0.228),
      this.boxMesh(undefined, 0.94, 0.032, 0.94, -0.216),
    );
    const sheen = new THREE.Mesh(this.sheenPlane, this.sheenMaterial);
    sheen.rotation.x = -Math.PI / 2;
    sheen.position.y = 0.236;
    group.add(sheen);
    return group;
  }

  dress(slab, block) {
    if (!this.materials.has(block.color)) {
      const shade = new THREE.Color(block.color);
      this.materials.set(block.color, [
        this.finish(shade.clone().multiplyScalar(0.48)),
        new THREE.MeshBasicMaterial({ color: shade.clone().lerp(WHITE, 0.42) }),
        this.finish(shade),
        this.finish(shade.clone().lerp(WHITE, 0.22), 0.22),
        this.finish(shade.clone().multiplyScalar(0.24)),
      ]);
    }
    const layers = this.materials.get(block.color);
    layers.forEach((material, index) => { slab.children[index].material = material; });
    slab.position.set(block.x, block.y, block.z);
    slab.scale.set(block.width, 1, block.depth);
  }

  resize() {
    const { clientWidth: width, clientHeight: height } = this.canvas;
    this.aspect = Math.max(1, width) / Math.max(1, height);
    const view = Math.max(12.15, 6.7 / this.aspect);
    Object.assign(this.camera, { left: -view * this.aspect / 2, right: view * this.aspect / 2, top: view / 2, bottom: -view / 2 });
    this.camera.updateProjectionMatrix();
    this.gl.setPixelRatio(Math.min(devicePixelRatio, 1.75));
    this.gl.setSize(width, height, false);
    this.fitBackground();
  }

  fitBackground() {
    if (!this.sky?.image) return;
    const aspect = this.sky.image.width / this.sky.image.height;
    const x = Math.min(1, this.aspect / aspect);
    const y = Math.min(1, aspect / this.aspect);
    this.sky.repeat.set(x, y);
    this.sky.offset.set((1 - x) / 2, (1 - y) * 0.53);
  }

  reset(game) {
    for (const group of this.placed) this.tower.remove(group);
    for (const effect of this.effects) this.discard(effect);
    this.placed.length = this.effects.length = 0;
    this.preview.clear();
    for (let floor = 0; floor < 7; floor++) {
      const slab = this.slab();
      const width = game.stage.width - Math.max(0, floor - 1) * 0.13;
      const palette = PALETTES[game.stage.palette];
      this.dress(slab, { x: 0.035 * floor, y: floor * floorHeight, z: -0.032 * floor, width, depth: width, color: palette[floor % palette.length] });
      this.preview.add(slab);
    }
    this.shake = 0;
    this.focus.set(0, game.phase === 'title' ? 1.34 : 0.02, 0);
  }

  impact(event) {
    const { type, block, debris, axis, direction } = event;
    const perfect = type === 'perfect' || type === 'growth';
    this.shake = this.reduced.matches ? 0 : type === 'miss' ? 0.31 : type === 'growth' ? 0.23 : 0.10;
    if (debris) {
      const mesh = this.slab();
      this.dress(mesh, debris);
      this.scene.add(mesh);
      const velocity = new THREE.Vector3(0, 0.45, 0);
      velocity[axis] = direction * 1.5;
      this.effects.push({ mesh, velocity, axis: axis === 'x' ? 'z' : 'x', life: 1.55, gravity: 11 });
    }
    if (type === 'miss' || this.reduced.matches) return;
    const tint = new THREE.Color(block.color).lerp(WHITE, 0.48);
    const count = type === 'growth' ? 30 : perfect ? 18 : 8;
    for (let index = 0; index < count; index++) {
      const theta = index * 2.39996;
      const x = Math.cos(theta);
      const z = Math.sin(theta);
      const size = 0.04 + Math.random() * 0.075;
      const material = new THREE.MeshBasicMaterial({ color: index % 3 ? tint : WHITE, transparent: true });
      const mesh = this.boxMesh(material, size, size, size);
      mesh.position.set(block.x + x * block.width / 2, block.y + 0.18, block.z + z * block.depth / 2);
      this.scene.add(mesh);
      const life = 0.44 + Math.random() * 0.32;
      this.effects.push({ mesh, material, velocity: new THREE.Vector3(x * (1 + Math.random()), 0.9 + Math.random() * 2, z * (1 + Math.random())), axis: 'y', life, duration: life, gravity: 6 });
    }
  }

  discard(effect) {
    this.scene.remove(effect.mesh);
    effect.material?.dispose();
  }

  updateGuide(top) {
    this.guide.position.set(top.x, top.y + floorHeight - 0.21, top.z);
    let index = 0;
    for (const x of [-1, 1]) {
      for (const z of [-1, 1]) {
        const cornerX = x * (top.width / 2 + 0.045);
        const cornerZ = z * (top.depth / 2 + 0.045);
        const horizontal = this.guide.children[index++];
        const vertical = this.guide.children[index++];
        horizontal.position.set(cornerX - x * 0.113, 0, cornerZ);
        horizontal.scale.set(0.25, 0.019, 0.024);
        vertical.position.set(cornerX, 0, cornerZ - z * 0.113);
        vertical.scale.set(0.024, 0.019, 0.25);
      }
    }
  }

  draw(game, dt) {
    this.clock += dt;
    const title = game.phase === 'title';
    this.preview.visible = title;
    this.tower.visible = !title;
    this.active.visible = !title && Boolean(game.moving);
    this.guide.visible = game.phase === 'playing';
    for (let index = this.placed.length; !title && index < game.tower.length; index++) {
      const slab = this.slab();
      this.dress(slab, game.tower[index]);
      this.tower.add(slab);
      this.placed.push(slab);
    }
    if (this.active.visible) this.dress(this.active, game.moving);
    if (this.guide.visible) this.updateGuide(game.top);

    for (let index = this.effects.length - 1; index >= 0; index--) {
      const effect = this.effects[index];
      effect.life -= dt;
      if (effect.life <= 0) {
        this.discard(effect);
        this.effects.splice(index, 1);
        continue;
      }
      effect.velocity.y -= effect.gravity * dt;
      effect.mesh.position.addScaledVector(effect.velocity, dt);
      effect.mesh.rotation[effect.axis] += dt * 2.8;
      if (effect.material) effect.material.opacity = effect.life / effect.duration;
    }
    const follow = 1 - Math.exp(-dt * 7);
    const targetY = title ? 1.34 : Math.max(0.02, game.top.y - 0.8);
    this.focus.x += ((title ? 0 : game.top.x * 0.8) - this.focus.x) * follow;
    this.focus.y += (targetY - this.focus.y) * follow;
    this.focus.z += ((title ? 0 : game.top.z * 0.8) - this.focus.z) * follow;
    this.shake *= Math.exp(-dt * 12);
    this.camera.position.copy(CAMERA_OFFSET).add(this.focus);
    if (title && !this.reduced.matches) {
      this.camera.position.sub(this.focus).applyAxisAngle(UP, Math.sin(this.clock * 0.65) * 0.16).add(this.focus);
      this.preview.children.at(-1).position.y = 6 * floorHeight + 0.18 + Math.sin(this.clock * 2.4) * 0.15;
    }
    this.camera.lookAt(this.focus);
    this.camera.position.y += Math.sin(this.clock * 92) * this.shake;
    this.gl.render(this.scene, this.camera);
  }
}

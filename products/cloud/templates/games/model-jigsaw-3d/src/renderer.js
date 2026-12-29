import * as THREE from '../vendor/three.module.min.js';
import { makeBase, makePiece } from './models.js';

const HOME_ANGLE = .39;
const INCLINE = .58;
const TWO_PI = Math.PI * 2;
const NEEDLE = new THREE.Vector3();
const BOARD_CENTER = new THREE.Vector3(0, .61, 0);

function lightStudio(scene, shadow = false) {
  scene.add(new THREE.HemisphereLight(0xfff5e2, 0xb4c3d7, 2.3));
  const key = new THREE.DirectionalLight(0xfff3d8, 3.05);
  key.position.set(-3.7, 7, 4.6);
  if (shadow) {
    key.castShadow = true;
    Object.assign(key.shadow.camera, { left: -3.5, right: 3.5, top: 3.5, bottom: -3.5, near: .5, far: 17 });
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.normalBias = .037;
    key.shadow.bias = -.0001;
    key.shadow.radius = 3;
  }
  const fill = new THREE.DirectionalLight(0xdaf5ff, 1.45);
  fill.position.set(4, 3, -4);
  scene.add(key, fill);
}

function setup(canvas, alpha) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha, powerPreference: 'high-performance' });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.16;
  return renderer;
}

function floorShadow() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(64, 64, 8, 64, 64, 64);
  gradient.addColorStop(0, 'rgba(30,37,43,.44)');
  gradient.addColorStop(.44, 'rgba(36,43,61,.30)');
  gradient.addColorStop(1, 'rgba(51,46,59,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 128, 128);
  const texture = new THREE.CanvasTexture(canvas);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(8.2, 7.9),
    new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, toneMapped: false }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(.22, -.535, .24);
  return ground;
}

export class DioramaView {
  constructor(canvas, effects, composition) {
    this.canvas = canvas;
    this.composition = composition;
    this.effects = effects;
    this.ctx = effects.getContext('2d');
    this.renderer = setup(canvas, false);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#e9e5da');
    this.camera = new THREE.OrthographicCamera(-4, 4, 4, -4, .1, 60);
    this.board = new THREE.Group();
    this.scene.add(this.board, floorShadow());
    lightStudio(this.scene, true);
    this.background = new THREE.TextureLoader().load('./assets/bg.jpg', texture => {
      texture.colorSpace = THREE.SRGBColorSpace;
      this.fitBackground();
      this.scene.background = texture;
    });
    this.ghostMaterial = new THREE.MeshBasicMaterial({
      color: '#fbfff2', opacity: .16, transparent: true, depthWrite: false, toneMapped: false,
    });
    this.atlasScene = new THREE.Scene();
    lightStudio(this.atlasScene);
    this.atlasCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, .1, 35);
    this.atlas = setup(undefined, true);
    this.atlas.setSize(144, 144);
    this.thumbs = new Map();
    this.slots = [];
    this.particles = [];
    this.popups = [];
    this.time = this.shake = 0;
    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.angle = this.targetAngle = HOME_ANGLE;
    this.resize();
  }

  fitBackground() {
    const image = this.background.image;
    if (!image || !this.width) return;
    const ratio = (this.width / this.height) / (image.width / image.height);
    this.background.repeat.set(Math.min(1, ratio), Math.min(1, 1 / ratio));
    this.background.offset.set((1 - this.background.repeat.x) / 2, (1 - this.background.repeat.y) / 2);
  }

  resize() {
    const root = this.canvas.getBoundingClientRect();
    const scene = this.composition.getBoundingClientRect();
    this.width = Math.max(1, root.width);
    this.height = Math.max(1, root.height);
    const pixelRatio = Math.min(devicePixelRatio || 1, 1.65);
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(this.width, this.height, false);
    this.effects.width = Math.round(this.width * pixelRatio);
    this.effects.height = Math.round(this.height * pixelRatio);
    this.ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    const units = 1 / Math.max(1, Math.min(scene.width / 6.15, scene.height / 4.44));
    const x = scene.left - root.left + scene.width / 2;
    const y = scene.top - root.top + scene.height / 2;
    Object.assign(this.camera, {
      left: -x * units, right: (this.width - x) * units,
      top: y * units, bottom: -(this.height - y) * units,
    });
    this.camera.updateProjectionMatrix();
    this.fitBackground();
  }

  build(stage) {
    this.board.traverse(item => {
      if (item.userData.ownsGeometry) item.geometry.dispose();
    });
    this.board.clear();
    const base = makeBase(stage);
    base.traverse(item => { if (item.isMesh) item.userData.ownsGeometry = true; });
    this.board.add(base);
    this.angle = this.targetAngle = HOME_ANGLE;
    this.slots = stage.parts.map(part => {
      const piece = makePiece(part.kind);
      const bounds = new THREE.Box3().setFromObject(piece);
      const anchor = bounds.getCenter(new THREE.Vector3());
      anchor.y = bounds.min.y + (bounds.max.y - bounds.min.y) * .55;
      const ghost = piece.clone();
      ghost.traverse(item => {
        if (!item.isMesh) return;
        item.castShadow = item.receiveShadow = false;
        item.material = this.ghostMaterial;
      });
      const root = new THREE.Group();
      root.position.set(part.x, part.y, part.z);
      root.rotation.y = part.angle;
      root.scale.setScalar(part.scale);
      root.add(piece, ghost);
      this.board.add(root);
      return { root, piece, ghost, anchor, progress: 1, screen: { x: 0, y: 0 } };
    });
    this.particles.length = this.popups.length = 0;
    this.shake = 0;
    this.renderer.shadowMap.needsUpdate = true;
  }

  thumbnail(kind) {
    if (this.thumbs.has(kind)) return this.thumbs.get(kind);
    const piece = makePiece(kind);
    const size = new THREE.Box3().setFromObject(piece);
    const center = size.getCenter(new THREE.Vector3());
    const span = size.getSize(new THREE.Vector3()).length() * .51;
    Object.assign(this.atlasCamera, { left: -span, right: span, top: span, bottom: -span });
    this.atlasCamera.position.copy(center).add(new THREE.Vector3(2.7, 2.6, 5));
    this.atlasCamera.lookAt(center);
    this.atlasCamera.updateProjectionMatrix();
    this.atlasScene.add(piece);
    this.atlas.render(this.atlasScene, this.atlasCamera);
    const snapshot = document.createElement('canvas');
    snapshot.width = snapshot.height = 144;
    snapshot.getContext('2d').drawImage(this.atlas.domElement, 0, 0);
    const data = snapshot.toDataURL();
    piece.removeFromParent();
    this.thumbs.set(kind, data);
    return data;
  }

  orbit(delta) {
    this.targetAngle += delta;
  }

  snap(event) {
    const slot = this.slots[event.slot];
    slot.progress = this.reducedMotion ? 1 : 0;
    this.renderer.shadowMap.needsUpdate = true;
    if (this.reducedMotion) return;
    this.shake = event.complete ? 5.5 : 2.7;
    const count = event.complete ? 49 : 24;
    for (let index = 0; index < count; index++) {
      const angle = index / count * TWO_PI + Math.random() * .28;
      const speed = 35 + Math.random() * (event.complete ? 190 : 106);
      this.particles.push({
        slot, x: 0, y: 0, dx: Math.cos(angle) * speed, dy: Math.sin(angle) * speed - 51,
        size: 2 + Math.random() * 4, angle, life: .38 + Math.random() * .66, age: 0,
        color: ['#f9cc67', '#fa7b61', '#fff2ce', '#a5d9ab', '#83bac8'][index % 5],
      });
    }
    this.popups.push({ slot, points: event.points, combo: event.combo, age: 0 });
  }

  projection(slot) {
    NEEDLE.copy(slot.anchor);
    slot.root.localToWorld(NEEDLE);
    NEEDLE.project(this.camera);
    slot.screen.x = (NEEDLE.x * .5 + .5) * this.width;
    slot.screen.y = (.5 - NEEDLE.y * .5) * this.height;
  }

  drawEffects(dt) {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.width, this.height);
    this.particles = this.particles.filter(particle => {
      particle.age += dt;
      if (particle.age >= particle.life) return false;
      particle.x += particle.dx * dt;
      particle.y += particle.dy * dt;
      particle.dy += 135 * dt;
      ctx.save();
      ctx.globalAlpha = Math.min(1, (1 - particle.age / particle.life) * 2.5);
      ctx.translate(particle.slot.screen.x + particle.x, particle.slot.screen.y + particle.y);
      ctx.rotate(particle.angle + particle.age * 4);
      ctx.fillStyle = particle.color;
      ctx.fillRect(-particle.size / 2, -particle.size / 2, particle.size, particle.size);
      ctx.restore();
      return true;
    });
    this.popups = this.popups.filter(popup => {
      popup.age += dt;
      if (popup.age > .95) return false;
      ctx.save();
      ctx.globalAlpha = Math.min(1, (.95 - popup.age) * 4);
      ctx.textAlign = 'center';
      const { x, y } = popup.slot.screen;
      const offset = 26 + popup.age * 65;
      ctx.font = '900 24px system-ui';
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#fff5dd';
      ctx.strokeText('+' + popup.points, x, y - offset);
      ctx.fillStyle = '#273e31';
      ctx.fillText('+' + popup.points, x, y - offset);
      if (popup.combo > 1) {
        ctx.font = '800 12px system-ui';
        ctx.strokeText(popup.combo + '× STREAK', x, y + 16 - offset);
        ctx.fillText(popup.combo + '× STREAK', x, y + 16 - offset);
      }
      ctx.restore();
      return true;
    });
  }

  draw(game, dt) {
    this.time += dt;
    const exhibit = game.phase === 'ready' || game.phase === 'win';
    const idle = exhibit && !this.reducedMotion ? Math.sin(this.time * .75) * .15 : 0;
    this.angle = THREE.MathUtils.lerp(this.angle, this.targetAngle + idle, 1 - Math.exp(-dt * 15));
    if (Math.abs(this.angle - this.targetAngle - idle) < .001) this.angle = this.targetAngle + idle;
    this.shake *= Math.exp(-dt * 12);
    const tremor = Math.sin(this.time * 81) * this.shake * .008;
    this.camera.position.set(Math.sin(this.angle) * 9 + tremor, 9 * INCLINE + .61, Math.cos(this.angle) * 9);
    this.camera.lookAt(BOARD_CENTER);
    this.camera.updateMatrixWorld();
    this.slots.forEach((slot, index) => {
      const filled = game.placed.has(index);
      slot.piece.visible = exhibit || filled;
      slot.ghost.visible = !exhibit && !filled;
      if (slot.progress < 1) {
        slot.progress = Math.min(1, slot.progress + dt * 4.3);
        this.renderer.shadowMap.needsUpdate = true;
      }
      const rest = 1 - slot.progress;
      slot.piece.position.y = rest * rest * .49;
      slot.piece.scale.setScalar(1 + Math.sin(slot.progress * Math.PI) * .09);
      this.projection(slot);
    });
    this.renderer.render(this.scene, this.camera);
    this.drawEffects(dt);
  }
}

import * as THREE from '../vendor/three.module.min.js';
import { SETTINGS } from './config.js';
import { AXES, BLOCK_SIZE, createBlockArt, softShadow } from './block-art.js';
import { BlockEffects } from './effects.js';

const BACKDROP = new URL('../assets/bg.jpg', import.meta.url);

function light(color, intensity, position) {
  const lamp = new THREE.DirectionalLight(color, intensity);
  lamp.position.set(...position);
  return lamp;
}

export class PuzzleRenderer {
  constructor(canvas, stage) {
    this.canvas = canvas;
    this.stage = stage;
    this.webgl = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    this.webgl.setPixelRatio(Math.min(devicePixelRatio || 1, 1.75));
    this.webgl.toneMapping = THREE.ACESFilmicToneMapping;
    this.webgl.toneMappingExposure = 1.14;
    this.scene = new THREE.Scene();
    this.backdrop = new THREE.TextureLoader().load(BACKDROP.href, () => this.resize());
    this.backdrop.colorSpace = THREE.SRGBColorSpace;
    this.scene.background = this.backdrop;
    this.camera = new THREE.PerspectiveCamera(34, 1, 0.1, 140);
    this.cluster = new THREE.Group();
    this.shadow = softShadow();
    this.scene.add(
      this.cluster,
      this.shadow,
      new THREE.HemisphereLight('#fff6e9', '#b1a2ce', 1.55),
      light('#fff2de', 2.85, [-3, 7, 6]),
      light('#dbe9ff', 1.2, [5, 1, 3]),
      light('#fff1ff', 2.5, [1, 4, -6]),
    );

    this.art = createBlockArt(Math.min(8, this.webgl.capabilities.getMaxAnisotropy()));
    this.blocks = new Map();
    this.ray = new THREE.Raycaster();
    this.reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
    this.effects = new BlockEffects(this.scene, this.reduceMotion);
    this.time = 0;
    this.presentation = 'title';
    this.resize();
    const observer = new ResizeObserver(() => this.resize());
    observer.observe(canvas);
    observer.observe(stage);
  }

  resize() {
    const { clientWidth: width, clientHeight: height } = this.canvas;
    if (!width || !height) return;
    const canvas = this.canvas.getBoundingClientRect();
    const stage = this.stage.getBoundingClientRect();
    this.stageSize = Math.max(1, Math.min(stage.width, stage.height));
    const focusX = stage.left - canvas.left + stage.width / 2;
    const focusY = stage.top - canvas.top + stage.height * 0.45;
    this.camera.setViewOffset(width, height, width / 2 - focusX, height / 2 - focusY, width, height);
    this.webgl.setSize(width, height, false);

    if (this.backdrop.image) {
      const imageAspect = this.backdrop.image.width / this.backdrop.image.height;
      const screenAspect = width / height;
      // Preserve the cyclorama horizon when fitting a portrait asset to wide screens.
      this.backdrop.repeat.set(Math.min(1, screenAspect / imageAspect), Math.min(1, imageAspect / screenAspect));
      this.backdrop.offset.set((1 - this.backdrop.repeat.x) * 0.5, (1 - this.backdrop.repeat.y) * 0.24);
    }
  }

  meshFor(block) {
    const { geometry, material } = this.art[block.direction];
    const mesh = new THREE.Mesh(geometry, material.clone());
    mesh.position.set(...block.cell).sub(this.center).multiplyScalar(SETTINGS.spacing);
    mesh.userData.blockId = block.id;
    this.cluster.add(mesh);
    this.blocks.set(block.id, mesh);
    return mesh;
  }

  load(game) {
    this.effects.reset();
    for (const mesh of this.blocks.values()) this.effects.remove(mesh);
    this.blocks.clear();
    const bounds = new THREE.Box3();
    for (const { cell } of game.blocks.values()) bounds.expandByPoint(new THREE.Vector3(...cell));
    this.center = bounds.getCenter(new THREE.Vector3());
    const extent = bounds.getSize(new THREE.Vector3()).multiplyScalar(SETTINGS.spacing).addScalar(BLOCK_SIZE);
    this.shadow.position.y = -extent.y * 0.5 - 0.35;
    this.shadow.scale.set(extent.x * 1.71, extent.z * 1.65, 1);
    this.shadow.material.opacity = 0.85;
    this.initialCount = game.blocks.size;
    this.radius = Math.max(...Array.from(game.blocks.values(), ({ cell }) => {
      const corner = new THREE.Vector3(...cell).sub(this.center).multiplyScalar(SETTINGS.spacing);
      corner.set(Math.abs(corner.x), Math.abs(corner.y), Math.abs(corner.z)).addScalar(BLOCK_SIZE / 2);
      return corner.length();
    }));
    this.azimuth = this.targetAzimuth = 0.61;
    this.elevation = this.targetElevation = 0.38;
    this.zoom = this.targetZoom = 1;
    this.stopOrbit();
    for (const block of game.blocks.values()) this.meshFor(block);
  }

  stopOrbit() {
    this.velocity = [0, 0];
    this.hintView = null;
  }

  orbit(dx, dy) {
    const speed = SETTINGS.orbitSpeed;
    this.targetAzimuth -= dx * speed;
    this.targetElevation = THREE.MathUtils.clamp(this.targetElevation + dy * speed, -1.55, 1.55);
    this.velocity[0] = THREE.MathUtils.clamp(-dx * speed * 20, -3.1, 3.1);
    this.velocity[1] = THREE.MathUtils.clamp(dy * speed * 20, -3.1, 3.1);
  }

  zoomBy(factor) {
    this.targetZoom = THREE.MathUtils.clamp(this.targetZoom * factor, 0.68, 1.55);
  }

  pick(x, y) {
    const rect = this.canvas.getBoundingClientRect();
    this.ray.setFromCamera({
      x: (x - rect.left) / rect.width * 2 - 1,
      y: 1 - (y - rect.top) / rect.height * 2,
    }, this.camera);
    return this.ray.intersectObjects([...this.blocks.values()], false)[0]?.object.userData.blockId;
  }

  clearHint() {
    this.hintView = null;
    this.effects.clearHint();
  }

  showHint(block) {
    const mesh = this.blocks.get(block.id);
    if (!mesh) return;
    this.effects.showHint(mesh);

    // Aim down the verified exit lane, retaining a little perspective when the block is visible.
    this.scene.updateMatrixWorld(true);
    const center = mesh.getWorldPosition(new THREE.Vector3());
    const exit = AXES[block.direction];
    const radius = this.camera.position.length();
    const facing = this.camera.position.clone().normalize();
    const pieces = [...this.blocks.values()];
    const visibleFrom = position => {
      this.ray.set(position, center.clone().sub(position).normalize());
      return this.ray.intersectObjects(pieces, false)[0]?.object === mesh;
    };
    if (visibleFrom(this.camera.position)) return;
    for (const bias of [0.3, 0.14, 0]) {
      const heading = exit.clone().addScaledVector(facing, bias).normalize();
      const projection = center.dot(heading);
      const distance = Math.sqrt(Math.max(0, radius ** 2 - center.lengthSq() + projection ** 2)) - projection;
      const eye = center.clone().addScaledVector(heading, distance);
      if (!visibleFrom(eye)) continue;
      this.stopOrbit();
      const angle = Math.atan2(eye.x, eye.z) - this.azimuth;
      this.hintView = {
        azimuth: this.azimuth + Math.atan2(Math.sin(angle), Math.cos(angle)),
        elevation: Math.atan2(eye.y, Math.hypot(eye.x, eye.z)),
      };
      if (this.reduceMotion.matches) {
        this.azimuth = this.targetAzimuth = this.hintView.azimuth;
        this.elevation = this.targetElevation = this.hintView.elevation;
      }
      break;
    }
  }

  restore(block) {
    this.clearHint();
    this.effects.cancelLaunch(block.id);
    this.meshFor(block);
  }

  launch(block) {
    const mesh = this.blocks.get(block.id);
    if (!mesh) return;
    this.hintView = null;
    this.blocks.delete(block.id);
    this.effects.launch(block, mesh);
  }

  bump(block, blocker) {
    const mesh = this.blocks.get(block.id);
    const hit = this.blocks.get(blocker.id);
    if (mesh && hit) {
      this.hintView = null;
      this.effects.bump(block, mesh, hit);
    }
  }

  frame(dt, dragging) {
    this.time += dt;
    this.effects.update(dt);
    const still = this.reduceMotion.matches;
    if (this.hintView && this.effects.hint) {
      this.targetAzimuth = this.hintView.azimuth;
      this.targetElevation = this.hintView.elevation;
    } else if (!dragging && !still) {
      this.targetAzimuth += (this.velocity[0] + (this.presentation === 'title' ? 0.29 : 0)) * dt;
      this.targetElevation = THREE.MathUtils.clamp(this.targetElevation + this.velocity[1] * dt, -1.55, 1.55);
    }
    const damping = Math.exp(-dt * 8);
    this.velocity[0] *= damping;
    this.velocity[1] *= damping;
    this.azimuth = THREE.MathUtils.damp(this.azimuth, this.targetAzimuth, 19, dt);
    this.elevation = THREE.MathUtils.damp(this.elevation, this.targetElevation, 19, dt);
    this.zoom = THREE.MathUtils.damp(this.zoom, this.targetZoom, 13, dt);

    const bob = still ? 0 : Math.sin(this.time * 1.75) * 0.065;
    this.cluster.position.y = bob;
    const fov = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const fit = this.presentation === 'title' ? 0.88 : 0.91;
    const radius = this.radius * this.canvas.clientHeight / (this.stageSize * fov * fit * this.zoom);
    const flat = Math.cos(this.elevation) * radius;
    const shake = this.effects.shake;
    this.camera.position.set(Math.sin(this.azimuth) * flat, Math.sin(this.elevation) * radius, Math.cos(this.azimuth) * flat);
    this.camera.position.addScaledVector(new THREE.Vector3(Math.cos(this.azimuth), 0, -Math.sin(this.azimuth)), shake);
    this.camera.lookAt(shake * 0.8, 0, 0);
    this.cluster.updateMatrixWorld(true);
    this.effects.moveHint(this.camera);
    const opacity = Math.sqrt(this.blocks.size / this.initialCount) * (0.91 - bob);
    this.shadow.material.opacity = THREE.MathUtils.damp(this.shadow.material.opacity, opacity, 7, dt);
    this.webgl.render(this.scene, this.camera);
  }
}

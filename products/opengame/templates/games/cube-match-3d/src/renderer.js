import * as THREE from '../vendor/three.module.min.js';
import { RULES, TILES } from './config.js';

const INITIAL_PITCH = 0.43;
const INITIAL_YAW = -0.63;
const HALF_EDGE = 0.49;
const EDGE_RADIUS = 0.095;

function roundedCube() {
  const geo = new THREE.BoxGeometry(1, 1, 1, 8, 8, 8);
  const positions = geo.attributes.position;
  const normals = geo.attributes.normal;
  const point = new THREE.Vector3();
  const core = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const edge = HALF_EDGE - EDGE_RADIUS;
  for (let i = 0; i < positions.count; i++) {
    point.fromBufferAttribute(positions, i);
    core.copy(point).clampScalar(-edge, edge);
    normal.subVectors(point, core).normalize();
    point.copy(core).addScaledVector(normal, EDGE_RADIUS);
    positions.setXYZ(i, point.x, point.y, point.z);
    normals.setXYZ(i, normal.x, normal.y, normal.z);
  }
  return geo;
}

function faceGeometry() {
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const positions = geo.attributes.position;
  for (let i = 0; i < positions.count; i++) {
    const inset = value => Math.abs(value) === 0.5 ? value * 0.73 : value;
    const axes = [positions.getX(i), positions.getY(i), positions.getZ(i)];
    const normalAxis = Math.floor(i / 8);
    positions.setXYZ(i, ...axes.map((value, axis) =>
      axis === normalAxis ? Math.sign(value) * (HALF_EDGE + 0.003) : inset(value)));
  }
  return geo;
}

function drawMark({ mark, ink }) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.translate(64, 64);
  ctx.fillStyle = ink;
  ctx.strokeStyle = ink;
  ctx.lineWidth = 7;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const circle = (x, y, r) => {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  };
  const line = (x, y, endX, endY) => {
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(endX, endY);
    ctx.stroke();
  };
  const radial = (points, outer, inner) => {
    ctx.beginPath();
    for (let i = 0; i < points * 2; i++) {
      const angle = i * Math.PI / points - Math.PI / 2;
      const radius = i % 2 ? inner : outer;
      ctx.lineTo(Math.cos(angle) * radius, Math.sin(angle) * radius);
    }
    ctx.closePath();
    ctx.fill();
  };

  ctx.shadowColor = '#ffffffad';
  ctx.shadowOffsetY = 2;
  if (mark === 'sun') {
    circle(0, 0, 14);
    for (let i = 0; i < 8; i++) {
      const angle = i * Math.PI / 4;
      line(24 * Math.cos(angle), 24 * Math.sin(angle), 34 * Math.cos(angle), 34 * Math.sin(angle));
    }
  } else if (mark === 'flower') {
    for (let i = 0; i < 6; i++) {
      const angle = i * Math.PI / 3;
      circle(Math.cos(angle) * 20, Math.sin(angle) * 20, 10);
    }
    circle(0, 0, 7);
  } else if (mark === 'waves') {
    for (const y of [-19, 0, 19]) {
      ctx.beginPath();
      ctx.moveTo(-30, y + 4);
      ctx.bezierCurveTo(-9, y - 17, 5, y + 17, 30, y - 4);
      ctx.stroke();
    }
  } else if (mark === 'orbit') {
    circle(0, 0, 12);
    ctx.beginPath();
    ctx.ellipse(0, 0, 36, 17, -0.6, 0, Math.PI * 2);
    ctx.stroke();
    circle(26, -22, 6);
  } else if (mark === 'leaf') {
    ctx.beginPath();
    ctx.moveTo(-20, 19);
    ctx.quadraticCurveTo(-46, -28, 28, -28);
    ctx.quadraticCurveTo(31, 24, -20, 19);
    ctx.fill();
    line(-30, 31, 8, -9);
  } else if (mark === 'star') {
    radial(4, 34, 11);
    circle(26, -24, 5);
    circle(-25, 23, 4);
  } else if (mark === 'flame') {
    ctx.beginPath();
    ctx.moveTo(-1, -35);
    ctx.bezierCurveTo(18, -29, 9, -6, 23, -14);
    ctx.bezierCurveTo(45, 26, 12, 37, -4, 33);
    ctx.bezierCurveTo(-34, 31, -38, 4, -18, -17);
    ctx.bezierCurveTo(-19, -4, -6, -2, -1, -35);
    ctx.fill();
  } else {
    radial(4, 32, 22);
    circle(28, -22, 4);
    circle(-28, 22, 4);
  }
  return canvas;
}

function makeShadow() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(64, 64, 3, 64, 64, 63);
  gradient.addColorStop(0, '#40285470');
  gradient.addColorStop(0.36, '#50377442');
  gradient.addColorStop(0.74, '#5741a018');
  gradient.addColorStop(1, '#5741a000');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 128, 128);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return new THREE.Sprite(new THREE.SpriteMaterial({ map, depthWrite: false, toneMapped: false }));
}

export class CubeRenderer {
  constructor(canvas, arena) {
    this.canvas = canvas;
    this.arena = arena;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'low-power' });
    this.gl.outputColorSpace = THREE.SRGBColorSpace;
    this.gl.setPixelRatio(Math.min(devicePixelRatio || 1, 1.75));
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#e4e8f3');
    new THREE.TextureLoader().load('./assets/bg.jpg', texture => {
      texture.colorSpace = THREE.SRGBColorSpace;
      this.background = texture;
      this.scene.background = texture;
      this.fitBackground();
    });
    this.camera = new THREE.OrthographicCamera(-5, 5, 5, -5, 0.1, 64);
    this.camera.position.z = 22;
    this.camera.updateMatrixWorld();
    this.scene.add(new THREE.HemisphereLight('#fff7e9', '#70639b', 1.85));
    for (const [color, intensity, x, y, z] of [
      ['#fff2df', 2.35, -4, 7, 5],
      ['#c9deff', 0.85, 6, 1, 2],
      ['#f3c8ff', 1.5, 3, 6, -6],
    ]) {
      const light = new THREE.DirectionalLight(color, intensity);
      light.position.set(x, y, z);
      this.scene.add(light);
    }
    this.stack = new THREE.Group();
    this.stack.rotation.order = 'YXZ';
    this.scene.add(this.stack);
    this.shadow = makeShadow();
    this.shadow.position.z = -8;
    this.shadow.renderOrder = -1;
    this.scene.add(this.shadow);
    this.box = roundedCube();
    this.faces = faceGeometry();
    this.symbols = [];
    this.materials = TILES.map(tile => {
      const canvas = drawMark(tile);
      this.symbols.push(canvas.toDataURL());
      const map = new THREE.CanvasTexture(canvas);
      map.colorSpace = THREE.SRGBColorSpace;
      map.anisotropy = Math.min(8, this.gl.capabilities.getMaxAnisotropy());
      return {
        cube: new THREE.MeshPhysicalMaterial({
          color: tile.color, roughness: 0.31, clearcoat: 0.66, clearcoatRoughness: 0.25,
        }),
        selected: new THREE.MeshPhysicalMaterial({
          color: tile.color, roughness: 0.26, clearcoat: 0.9, emissive: tile.color, emissiveIntensity: 0.42,
        }),
        faces: new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, alphaTest: 0.12 }),
      };
    });
    this.meshes = new Map();
    this.targets = [];
    this.ray = new THREE.Raycaster();
    this.particles = [];
    this.sparkGeometry = new THREE.OctahedronGeometry(0.064);
    this.sparkMaterials = TILES.map(({ color }) => new THREE.MeshBasicMaterial({ color }));
    this.shake = 0;
    this.time = 0;
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);
    this.resizeObserver.observe(arena);
  }

  load(board) {
    this.stack.clear();
    this.meshes.clear();
    this.targets = [];
    for (const particle of this.particles) this.scene.remove(particle.mesh);
    this.particles = [];
    const bounds = new THREE.Box3();
    for (const { x, y, z } of board.values()) bounds.expandByPoint(new THREE.Vector3(x, y, -z));
    const center = bounds.getCenter(new THREE.Vector3());
    this.radius = 1;
    for (const { id, kind, x, y, z } of board.values()) {
      const materials = this.materials[kind];
      const mesh = new THREE.Mesh(this.box, materials.cube);
      mesh.add(new THREE.Mesh(this.faces, materials.faces));
      mesh.position.set(x, y, -z).sub(center).multiplyScalar(RULES.spacing);
      mesh.userData.id = id;
      mesh.userData.kind = kind;
      this.radius = Math.max(this.radius, Math.hypot(
        Math.abs(mesh.position.x) + HALF_EDGE,
        Math.abs(mesh.position.y) + HALF_EDGE,
        Math.abs(mesh.position.z) + HALF_EDGE,
      ));
      this.stack.add(mesh);
      this.meshes.set(id, mesh);
      this.targets.push(mesh);
    }
    this.pitch = INITIAL_PITCH;
    this.yaw = INITIAL_YAW;
    this.yawSpeed = 0;
    this.pitchSpeed = 0;
    this.selected = null;
    this.time = 0;
    this.shake = 0;
    this.stack.position.set(0, 0, 0);
    this.stack.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
    this.shadow.position.y = -this.radius * 0.87;
    this.shadow.scale.set(this.radius * 2.5, this.radius * 0.52, 1);
    this.shadow.visible = true;
    this.resize();
  }

  fitBackground() {
    if (!this.background || !this.width || !this.height) return;
    const image = this.background.image;
    const ratio = (this.width / this.height) / (image.width / image.height);
    const x = Math.min(1, ratio);
    const y = Math.min(1, 1 / ratio);
    this.background.repeat.set(x, y);
    this.background.offset.set((1 - x) / 2, (1 - y) / 2);
  }

  resize() {
    if (!this.radius) return;
    const canvas = this.canvas.getBoundingClientRect();
    const arena = this.arena.getBoundingClientRect();
    this.width = canvas.width;
    this.height = canvas.height;
    if (!this.width || !this.height) return;
    const pixels = Math.max(36, Math.min(arena.width * 0.91, arena.height * 0.89, 600));
    const units = this.radius * 2 / pixels;
    const centerX = arena.left + arena.width / 2 - canvas.left;
    const centerY = arena.top + arena.height / 2 - canvas.top;
    this.camera.left = -centerX * units;
    this.camera.right = (this.width - centerX) * units;
    this.camera.top = centerY * units;
    this.camera.bottom = -(this.height - centerY) * units;
    this.camera.updateProjectionMatrix();
    this.gl.setSize(this.width, this.height, false);
    this.fitBackground();
  }

  rotate(dx, dy, flick = false) {
    this.yaw += dx * 0.008;
    this.pitch += dy * 0.008;
    this.yawSpeed = flick ? THREE.MathUtils.clamp(dx * 0.24, -2.6, 2.6) : 0;
    this.pitchSpeed = flick ? THREE.MathUtils.clamp(dy * 0.24, -2.6, 2.6) : 0;
  }

  hit(x, y) {
    const bounds = this.canvas.getBoundingClientRect();
    const point = new THREE.Vector2((x - bounds.left) / bounds.width * 2 - 1, 1 - (y - bounds.top) / bounds.height * 2);
    this.stack.updateMatrixWorld(true);
    this.ray.setFromCamera(point, this.camera);
    return this.ray.intersectObjects(this.targets, false)[0]?.object.userData.id ?? null;
  }

  screenPosition(mesh) {
    const world = mesh.getWorldPosition(new THREE.Vector3());
    const point = world.clone().project(this.camera);
    return { world, x: (point.x + 1) * this.width / 2, y: (1 - point.y) * this.height / 2 };
  }

  highlight(id) {
    if (this.selected === id) return;
    const previous = this.meshes.get(this.selected);
    if (previous) previous.material = this.materials[previous.userData.kind].cube;
    const next = this.meshes.get(id);
    if (next) next.material = this.materials[next.userData.kind].selected;
    this.selected = id;
  }

  remove(id, matched) {
    const mesh = this.meshes.get(id);
    if (!mesh) return null;
    const origin = this.screenPosition(mesh);
    this.stack.remove(mesh);
    this.meshes.delete(id);
    this.targets = this.targets.filter(target => target !== mesh);
    if (!this.reduced) {
      this.burst(origin.world, mesh.userData.kind, matched ? 32 : 8);
      if (matched) this.shake = 0.24;
    }
    return origin;
  }

  burst(origin, kind, count) {
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(this.sparkGeometry, this.sparkMaterials[i % 4 ? kind : 7]);
      const angle = Math.random() * Math.PI * 2;
      const speed = 1.5 + Math.random() * 4;
      const life = 0.3 + Math.random() * 0.45;
      mesh.position.copy(origin);
      mesh.position.z += 0.5;
      this.scene.add(mesh);
      this.particles.push({
        mesh, life, maxLife: life,
        velocity: new THREE.Vector3(Math.cos(angle) * speed, Math.sin(angle) * speed + 1, 1 + Math.random()),
      });
    }
  }

  render(dt, phase, dragging) {
    if (phase === 'ready' && !this.reduced && !dragging) {
      this.time += dt;
      this.yaw += dt * 0.29;
    }
    if (phase === 'playing' && !dragging && !this.reduced) {
      this.yaw += this.yawSpeed * dt;
      this.pitch += this.pitchSpeed * dt;
      const friction = Math.exp(-8 * dt);
      this.yawSpeed *= friction;
      this.pitchSpeed *= friction;
    }
    this.shake = Math.max(0, this.shake - dt);
    const bounce = phase === 'ready' ? Math.sin(this.time * 1.6) * 0.095 : 0;
    this.stack.position.set(Math.sin(this.shake * 145) * this.shake * 0.53, bounce, 0);
    this.stack.rotation.set(this.pitch + Math.sin(this.time) * 0.08, this.yaw, 0, 'YXZ');
    this.shadow.visible = this.targets.length > 0;
    if (phase !== 'paused') {
      this.particles = this.particles.filter(particle => {
        particle.life -= dt;
        if (particle.life <= 0) {
          this.scene.remove(particle.mesh);
          return false;
        }
        particle.velocity.y -= dt * 6;
        particle.mesh.position.addScaledVector(particle.velocity, dt);
        particle.mesh.rotation.x += dt * 7;
        particle.mesh.rotation.z += dt * 4;
        particle.mesh.scale.setScalar(particle.life / particle.maxLife * 1.25);
        return true;
      });
    }
    this.gl.render(this.scene, this.camera);
  }
}

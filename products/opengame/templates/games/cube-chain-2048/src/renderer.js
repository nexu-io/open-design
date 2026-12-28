import * as THREE from '../vendor/three.module.min.js';
import { clamp, cubeColor, FIELD } from './config.js';

const worldPoint = new THREE.Vector3();
const upOnScreen = new THREE.Vector3(0, 0.75, -0.66);
const trailCount = 19;
const particleCount = 96;

function bevelCube(size, radius) {
  const geometry = new THREE.BoxGeometry(size, size, size, 5, 5, 5);
  const positions = geometry.attributes.position;
  const normals = geometry.attributes.normal;
  const inner = size / 2 - radius;
  const point = new THREE.Vector3();
  const core = new THREE.Vector3();
  for (let i = 0; i < positions.count; i++) {
    point.fromBufferAttribute(positions, i);
    core.copy(point).clampScalar(-inner, inner);
    point.sub(core).normalize();
    normals.setXYZ(i, point.x, point.y, point.z);
    core.addScaledVector(point, radius);
    positions.setXYZ(i, core.x, core.y, core.z);
  }
  return geometry;
}

function makeTexture(paint, size = 128) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  paint(canvas.getContext('2d'), size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function digitTexture(value) {
  return makeTexture((ctx, size) => {
    ctx.strokeStyle = '#32265b30';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(8, 8, size - 16, size - 16, 21);
    ctx.stroke();
    ctx.strokeStyle = '#ffffff70';
    ctx.beginPath();
    ctx.moveTo(24, 18);
    ctx.lineTo(size - 24, 18);
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `900 ${value >= 1000 ? 43 : value >= 100 ? 53 : 71}px system-ui`;
    ctx.fillStyle = '#fff8';
    ctx.fillText(value, size / 2, size / 2 + 5);
    ctx.fillStyle = '#242040';
    ctx.fillText(value, size / 2, size / 2 + 2);
  });
}

function addBox(parent, material, x, y, z, width, height, depth) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

export class View {
  constructor(canvas, effects) {
    this.canvas = canvas;
    this.effects = effects;
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-5, 5, 9, -9, 0.1, 100);
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.65));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.16;
    new THREE.TextureLoader().load('./assets/bg.jpg', texture => {
      texture.colorSpace = THREE.SRGBColorSpace;
      this.scene.background = texture;
      this.fitBackground();
    });

    this.scene.add(new THREE.HemisphereLight(0xfff6ff, 0x7c71bf, 2.35));
    for (const [color, intensity, position] of [
      [0xffedda, 3.1, [-4, 10, 6]],
      [0xaaa1ff, 2.8, [5, 8, -8]],
      [0xd6ffff, 1.15, [4, 3, 9]],
    ]) {
      const light = new THREE.DirectionalLight(color, intensity);
      light.position.set(...position);
      this.scene.add(light);
    }

    this.cubeGeometry = bevelCube(1.14, 0.16);
    this.labelGeometry = new THREE.PlaneGeometry(0.91, 0.91);
    this.shadowGeometry = new THREE.PlaneGeometry(2.5, 2.5);
    this.shadowMap = makeTexture((ctx, size) => {
      const gradient = ctx.createRadialGradient(size / 2, size / 2, 3, size / 2, size / 2, size / 2);
      gradient.addColorStop(0, '#251943aa');
      gradient.addColorStop(0.45, '#34256469');
      gradient.addColorStop(1, '#34256400');
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, size, size);
    });
    this.materials = new Map();
    this.meshes = new Map();
    this.particles = [];
    this.popups = [];
    this.round = null;
    this.time = this.shake = 0;
    this.motion = !matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.buildRunway();
    this.launcher = this.createCube(2);
    this.guide = this.makeGuide();
    this.sparks = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshBasicMaterial({ toneMapped: false }), particleCount);
    this.sparks.frustumCulled = false;
    this.sparks.count = 0;
    this.scene.add(this.sparks);
    this.dummy = new THREE.Object3D();
    this.resize();
    new ResizeObserver(() => this.resize()).observe(canvas);
  }

  fitBackground() {
    const map = this.scene.background;
    if (!map) return;
    const relative = (this.width / this.height) / (map.image.width / map.image.height);
    const x = Math.min(1, relative);
    const y = Math.min(1, 1 / relative);
    map.repeat.set(x, y);
    map.offset.set((1 - x) / 2, (1 - y) / 2);
    map.updateMatrix();
  }

  resize() {
    this.width = this.canvas.clientWidth;
    this.height = this.canvas.clientHeight;
    if (!this.width || !this.height) return;
    this.renderer.setSize(this.width, this.height, false);
    this.fitBackground();
  }

  buildRunway() {
    const board = new THREE.Group();
    this.scene.add(board);
    const runwayPaint = makeTexture((ctx, size) => {
      const fade = ctx.createLinearGradient(0, 0, 0, size);
      fade.addColorStop(0, '#7568be');
      fade.addColorStop(0.45, '#55488f');
      fade.addColorStop(1, '#443777');
      ctx.fillStyle = fade;
      ctx.fillRect(0, 0, size, size);
      const edges = ctx.createLinearGradient(0, 0, size, 0);
      edges.addColorStop(0, '#30245e88');
      edges.addColorStop(0.07, '#30245e00');
      edges.addColorStop(0.5, '#d3bbff22');
      edges.addColorStop(0.93, '#30245e00');
      edges.addColorStop(1, '#30245e88');
      ctx.fillStyle = edges;
      ctx.fillRect(0, 0, size, size);
      ctx.fillStyle = '#d8c9ff21';
      for (let i = 1; i < 12; i++) ctx.fillRect(0, i * size / 12, size, 1);
    }, 256);
    const floor = new THREE.MeshStandardMaterial({ map: runwayPaint, roughness: 0.39, metalness: 0.16 });
    const base = new THREE.MeshStandardMaterial({ color: 0x302657, roughness: 0.34, metalness: 0.27 });
    const rail = new THREE.MeshStandardMaterial({ color: 0x9b85e1, roughness: 0.24, metalness: 0.32 });
    const inset = new THREE.MeshBasicMaterial({ color: 0x493a84, toneMapped: false });
    const lit = new THREE.MeshBasicMaterial({ color: 0xcab4ff, toneMapped: false });
    const aqua = new THREE.MeshBasicMaterial({ color: 0xa2f2e8, toneMapped: false });
    const etched = new THREE.MeshBasicMaterial({ color: 0x9f89dc, toneMapped: false });
    const warning = new THREE.MeshBasicMaterial({ color: 0xc19bde, toneMapped: false });
    const length = FIELD.front - FIELD.back;
    const center = (FIELD.front + FIELD.back) / 2;
    const outer = FIELD.halfWidth + 0.22;

    const shadow = new THREE.Mesh(this.shadowGeometry, new THREE.MeshBasicMaterial({
      map: this.shadowMap, transparent: true, depthWrite: false, opacity: 0.81,
    }));
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.set(0.45, -0.7, center + 0.8);
    shadow.scale.set(4.6, 9.3, 1);
    board.add(shadow);

    addBox(board, base, 0, -0.39, center, outer * 2 + 0.32, 0.52, length + 0.48);
    addBox(board, rail, 0, -0.19, center, outer * 2 + 0.42, 0.22, length + 0.52);
    addBox(board, floor, 0, -0.11, center, outer * 2, 0.22, length + 0.16);
    addBox(board, inset, 0, -0.28, FIELD.front + 0.251, outer * 1.62, 0.12, 0.025);
    addBox(board, aqua, 0, -0.28, FIELD.front + 0.268, 0.75, 0.045, 0.018);

    for (const side of [-1, 1]) {
      const x = side * outer;
      addBox(board, base, x, 0.15, center, 0.29, 0.36, length + 0.28);
      addBox(board, rail, x, 0.34, center, 0.33, 0.13, length + 0.31);
      addBox(board, lit, x - side * 0.061, 0.408, center, 0.049, 0.012, length - 0.1);
      for (let i = 0; i < 5; i++) {
        const z = FIELD.front - 0.3 - i * 3.92;
        addBox(board, base, x, 0.39, z, 0.42, 0.16, 0.33);
        addBox(board, aqua, x, 0.474, z, 0.16, 0.015, 0.095);
      }
    }
    addBox(board, base, 0, 0.25, FIELD.back - 0.09, outer * 2, 0.48, 0.37);
    addBox(board, rail, 0, 0.48, FIELD.back - 0.09, outer * 2, 0.095, 0.41);
    addBox(board, lit, 0, 0.378, FIELD.back + 0.105, outer * 1.8, 0.045, 0.016);

    for (const x of [-1.05, 1.05]) {
      for (let z = -8.2; z < 3.3; z += 0.72) addBox(board, etched, x, 0.004, z, 0.024, 0.008, 0.22);
    }
    for (let i = -8; i <= 8; i++) {
      addBox(board, i === 0 ? lit : warning, i * 0.34, 0.008, FIELD.limit, 0.21, 0.012, 0.047);
      addBox(board, i === 0 ? aqua : etched, i * 0.33, 0.01, FIELD.launch + 0.84, 0.036, 0.012, i % 2 ? 0.16 : 0.25);
    }
  }

  skin(value) {
    if (!this.materials.has(value)) {
      this.materials.set(value, {
        body: new THREE.MeshPhysicalMaterial({
          color: cubeColor(value), roughness: 0.26, clearcoat: 0.92, clearcoatRoughness: 0.19,
        }),
        digit: new THREE.MeshBasicMaterial({ map: digitTexture(value), transparent: true, depthWrite: false, toneMapped: false }),
      });
    }
    return this.materials.get(value);
  }

  createCube(value) {
    const skin = this.skin(value);
    const model = new THREE.Group();
    const body = new THREE.Mesh(this.cubeGeometry, skin.body);
    const top = new THREE.Mesh(this.labelGeometry, skin.digit);
    top.rotation.x = -Math.PI / 2;
    top.position.y = 0.574;
    const front = new THREE.Mesh(this.labelGeometry, skin.digit);
    front.position.z = 0.574;
    model.add(body, top, front);
    this.scene.add(model);
    const shadow = new THREE.Mesh(this.shadowGeometry, new THREE.MeshBasicMaterial({
      map: this.shadowMap, transparent: true, depthWrite: false,
    }));
    shadow.rotation.x = -Math.PI / 2;
    this.scene.add(shadow);
    return { value, model, body, top, front, shadow };
  }

  styleCube(mesh, value) {
    if (mesh.value === value) return;
    const skin = this.skin(value);
    mesh.value = value;
    mesh.body.material = skin.body;
    mesh.top.material = mesh.front.material = skin.digit;
  }

  makeGuide() {
    const guide = new THREE.Group();
    const material = new THREE.MeshBasicMaterial({ color: 0xc8baff, toneMapped: false, transparent: true, opacity: 0.85 });
    for (let i = 0; i < trailCount; i++) {
      const dot = new THREE.Mesh(new THREE.CircleGeometry(i % 4 === 0 ? 0.062 : 0.033, 10), material);
      dot.rotation.x = -Math.PI / 2;
      dot.position.y = 0.026;
      guide.add(dot);
    }
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.76, 0.80, 40), material);
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(0, 0.024, FIELD.launch);
    guide.add(ring);
    guide.userData.material = material;
    this.scene.add(guide);
    return guide;
  }

  sync(game, dt) {
    if (this.round !== game.cubes) {
      this.round = game.cubes;
      for (const mesh of this.meshes.values()) this.removeCube(mesh);
      this.meshes.clear();
      this.particles.length = 0;
      this.popups.length = 0;
      this.effects.replaceChildren();
      this.shake = 0;
    }
    this.time += dt;
    const title = game.phase === 'ready';
    const aspect = this.width / this.height;
    const half = Math.max(3.88 / aspect, title ? 12.0 : 9.05);
    this.camera.left = -half * aspect;
    this.camera.right = half * aspect;
    this.camera.top = half;
    this.camera.bottom = -half;
    this.camera.updateProjectionMatrix();
    this.shake *= Math.exp(-dt * 17);
    const kick = this.shake * Math.sin(this.time * 83);
    const target = worldPoint.set(kick, 0, -1.15).addScaledVector(upOnScreen, half * (title ? 0.145 : 0.10));
    this.camera.position.set(target.x, target.y + 15.4, target.z + 17.5);
    this.camera.lookAt(target);
    this.camera.updateMatrixWorld();

    const live = new Set();
    for (const cube of game.cubes) {
      let mesh = this.meshes.get(cube.id);
      if (!mesh) {
        mesh = this.createCube(cube.value);
        this.meshes.set(cube.id, mesh);
      }
      live.add(cube.id);
      const wobble = title && this.motion ? Math.sin(this.time * 2.4 + cube.id) * 0.09 + 0.14 : 0;
      this.place(mesh, cube.x, cube.y + wobble, cube.z, cube.vx, cube.vz);
    }
    for (const [id, mesh] of this.meshes) {
      if (live.has(id)) continue;
      this.removeCube(mesh);
      this.meshes.delete(id);
    }

    const visible = !game.busy && (title || game.phase === 'playing') && game.shots < game.stage.budget;
    this.launcher.model.visible = this.launcher.shadow.visible = this.guide.visible = visible;
    if (!visible) return;
    const x = title && this.motion ? Math.sin(this.time * 1.65) * 1.65 : game.aim;
    this.styleCube(this.launcher, game.valueAt(game.shots));
    this.place(this.launcher, x, 0.68 + (this.motion ? 0.08 * Math.sin(this.time * 4.3) : 0), FIELD.launch, 0, 0);
    this.guide.position.x = x;
    const targetCube = game.cubes.reduce((nearest, cube) => Math.abs(cube.x - x) < 1.16 &&
      (!nearest || cube.z > nearest.z) ? cube : nearest, null);
    const end = targetCube ? targetCube.z + 0.58 : FIELD.back + 0.55;
    this.guide.userData.material.color.setHex(targetCube?.value === this.launcher.value ? 0x91ffdd : 0xd5caff);
    for (let i = 0; i < trailCount; i++) {
      this.guide.children[i].position.z = THREE.MathUtils.lerp(FIELD.launch - 0.95, end, i / trailCount);
      this.guide.children[i].visible = end < FIELD.launch - 1;
    }
  }

  place(mesh, x, y, z, vx, vz) {
    mesh.model.position.set(x, y, z);
    mesh.model.rotation.set(clamp(vz * 0.015, -0.3, 0.3), clamp(vx * 0.035, -0.28, 0.28), clamp(-vx * 0.045, -0.25, 0.25));
    mesh.shadow.position.set(x + 0.12, 0.016, z + 0.14);
    mesh.shadow.scale.setScalar(1 + (y - 0.58) * 0.45);
    mesh.shadow.material.opacity = clamp(0.9 - (y - 0.58) * 0.64, 0.28, 1);
  }

  removeCube(mesh) {
    this.scene.remove(mesh.model, mesh.shadow);
    mesh.shadow.material.dispose();
  }

  effect(event) {
    if (event.type !== 'merge' && event.type !== 'shot' && event.type !== 'hit') return;
    const merge = event.type === 'merge';
    const color = event.value ? cubeColor(event.value) : 0xe0ccff;
    if (this.motion) {
      this.shake = Math.max(this.shake, merge ? Math.min(0.16, 0.033 * event.chain) : 0.016);
      const count = merge ? 22 : 7;
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = 1.2 + Math.random() * (merge ? 4.6 : 2);
        const life = 0.27 + Math.random() * 0.43;
        this.particles.push({ x: event.x, y: event.y ?? 0.4, z: event.z,
          vx: Math.cos(angle) * speed, vy: 1.25 + Math.random() * 4.6, vz: Math.sin(angle) * speed,
          life, max: life, size: 0.055 + Math.random() * 0.12, color: i % 3 ? color : 0xfff3dc });
      }
      if (this.particles.length > particleCount) this.particles.splice(0, this.particles.length - particleCount);
    }
    if (merge) {
      const node = document.createElement('div');
      node.className = 'popup';
      node.textContent = `+${event.points.toLocaleString()}`;
      if (event.chain > 1) {
        const combo = document.createElement('small');
        combo.textContent = `${event.chain}× chain`;
        node.append(combo);
      }
      this.effects.append(node);
      this.popups.push({ node, age: 0, x: event.x, y: event.y + 1.5, z: event.z });
    }
  }

  draw(dt) {
    this.particles = this.particles.filter(p => p.life > 0);
    this.sparks.count = this.particles.length;
    for (const [i, p] of this.particles.entries()) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y = Math.max(0.04, p.y + p.vy * dt);
      p.z += p.vz * dt;
      p.vy -= 11 * dt;
      this.dummy.position.set(p.x, p.y, p.z);
      this.dummy.rotation.set(p.life * 9, p.life * 7, i);
      this.dummy.scale.setScalar(p.size * clamp(p.life / p.max * 2, 0.002, 1));
      this.dummy.updateMatrix();
      this.sparks.setMatrixAt(i, this.dummy.matrix);
      this.sparks.setColorAt(i, new THREE.Color(p.color));
    }
    this.sparks.instanceMatrix.needsUpdate = true;
    if (this.sparks.instanceColor) this.sparks.instanceColor.needsUpdate = true;

    this.popups = this.popups.filter(popup => {
      popup.age += dt;
      if (popup.age > 0.95) {
        popup.node.remove();
        return false;
      }
      worldPoint.set(popup.x, popup.y + (this.motion ? popup.age * 1.8 : 0), popup.z).project(this.camera);
      popup.node.style.left = `${(worldPoint.x * 0.5 + 0.5) * this.width}px`;
      popup.node.style.top = `${(0.5 - worldPoint.y * 0.5) * this.height}px`;
      popup.node.style.opacity = clamp((0.95 - popup.age) * 3, 0, 1);
      return true;
    });
    this.renderer.render(this.scene, this.camera);
  }

  aimFrom(clientX) {
    const bounds = this.canvas.getBoundingClientRect();
    return ((clientX - bounds.left) / bounds.width * 2 - 1) * this.camera.right;
  }
}

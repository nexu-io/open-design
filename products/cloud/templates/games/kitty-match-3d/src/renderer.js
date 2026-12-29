import * as THREE from '../vendor/three.module.min.js';
import { buildModels } from './models.js';
import { collectable } from './game.js';
import { PIECES } from './config.js';

const VIEW_WIDTH = 8.8;
const HALF_VIEW = VIEW_WIDTH / 2;
const UP = new THREE.Vector3(0, 0, 1);

function light(scene) {
  scene.add(new THREE.HemisphereLight(0xfff7ee, 0x9e77bb, 2.05));
  const key = new THREE.DirectionalLight(0xffecd8, 2.65);
  key.position.set(-3.5, 5, 8);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xe6d7ff, 1.65);
  rim.position.set(5, 2, -3);
  scene.add(rim);
}

function shadowTexture() {
  const bitmap = document.createElement('canvas');
  bitmap.width = bitmap.height = 64;
  const pen = bitmap.getContext('2d');
  const gradient = pen.createRadialGradient(32, 32, 4, 32, 32, 31);
  gradient.addColorStop(0, 'rgba(71,36,85,.55)');
  gradient.addColorStop(.5, 'rgba(71,36,85,.31)');
  gradient.addColorStop(1, 'rgba(71,36,85,0)');
  pen.fillStyle = gradient;
  pen.fillRect(0, 0, 64, 64);
  const texture = new THREE.CanvasTexture(bitmap);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function roundedShape(w, h, radius) {
  const x = -w / 2;
  const y = -h / 2;
  return new THREE.Shape().moveTo(x + radius, y).lineTo(x + w - radius, y)
    .quadraticCurveTo(x + w, y, x + w, y + radius).lineTo(x + w, y + h - radius)
    .quadraticCurveTo(x + w, y + h, x + w - radius, y + h).lineTo(x + radius, y + h)
    .quadraticCurveTo(x, y + h, x, y + h - radius).lineTo(x, y + radius)
    .quadraticCurveTo(x, y, x + radius, y);
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.gpu = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' });
    this.gpu.outputColorSpace = THREE.SRGBColorSpace;
    this.gpu.toneMapping = THREE.ACESFilmicToneMapping;
    this.gpu.toneMappingExposure = 1.04;
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-HALF_VIEW, HALF_VIEW, 8, -8, .1, 80);
    this.camera.position.z = 23;
    light(this.scene);
    this.scene.background = new THREE.Color(0xeadcf1);
    this.background = new THREE.TextureLoader().load('./assets/bg.jpg', (texture) => {
      texture.colorSpace = THREE.SRGBColorSpace;
      this.scene.background = texture;
      this.fitBackground();
    });

    this.models = buildModels();
    this.icons = this.makeIcons();
    this.dimmed = new Map();
    this.shadow = new THREE.MeshBasicMaterial({
      map: shadowTexture(), transparent: true, depthWrite: false, opacity: .71,
    });
    this.shadowPlane = new THREE.PlaneGeometry(2, 2);
    this.board = new THREE.Group();
    this.title = new THREE.Group();
    this.fx = new THREE.Group();
    this.scene.add(this.board, this.title, this.fx);
    this.figures = new Map();
    this.particles = [];
    this.flights = [];
    this.ray = new THREE.Raycaster();
    this.clock = 0;
    this.shake = 0;
    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.particleGeometry = new THREE.OctahedronGeometry(1);
    this.particleMaterials = [0xffd270, 0xe38cb7, 0xa47aeb, 0x80ddcb, 0xfff4bf]
      .map((color) => new THREE.MeshBasicMaterial({ color, toneMapped: false }));
    this.hitRing = new THREE.Mesh(new THREE.RingGeometry(.63, .67, 48),
      new THREE.MeshBasicMaterial({ color: 0x884fb4, depthTest: false, toneMapped: false }));
    this.hitRing.visible = false;
    this.hitRing.renderOrder = 3;
    this.scene.add(this.hitRing);
    this.buildTitle();
    this.resize();
  }

  makeIcons() {
    const scene = new THREE.Scene();
    light(scene);
    const camera = new THREE.OrthographicCamera(-1.2, 1.2, 1.2, -1.2, .1, 15);
    camera.position.z = 8;
    this.gpu.setSize(96, 96, false);
    this.gpu.setClearColor(0, 0);
    const icons = {};
    for (const [type, model] of Object.entries(this.models)) {
      const icon = model.clone();
      icon.position.set(-.06, -.06, 0);
      icon.rotation.set(-.025, -.10, .06);
      if (!PIECES[type].ears) icon.scale.setScalar(1.15);
      scene.add(icon);
      this.gpu.render(scene, camera);
      icons[type] = this.canvas.toDataURL();
      scene.remove(icon);
    }
    return icons;
  }

  castShadow(x, y, z, w, h) {
    const shadow = new THREE.Mesh(this.shadowPlane, this.shadow);
    shadow.position.set(x, y, z);
    shadow.scale.set(w, h, 1);
    return shadow;
  }

  buildTitle() {
    this.title.add(this.castShadow(0, -1.84, -1.0, 3.75, .91));
    const pedestal = new THREE.Group();
    const dish = (radius, height, color, y) => {
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius - .08, height, 80),
        new THREE.MeshPhongMaterial({ color, shininess: 58, specular: 0x92819c }));
      mesh.position.y = y;
      pedestal.add(mesh);
    };
    dish(3.26, .22, 0x9470bc, -.17);
    dish(3.33, .23, 0xd89dde, .027);
    dish(3.18, .075, 0xffdaea, .174);
    const trim = new THREE.Mesh(new THREE.TorusGeometry(3.11, .034, 8, 80),
      new THREE.MeshBasicMaterial({ color: 0xffe4c2, toneMapped: false }));
    trim.rotation.x = Math.PI / 2;
    trim.position.y = .22;
    pedestal.add(trim);
    pedestal.rotation.x = .34;
    pedestal.scale.z = .60;
    pedestal.position.set(0, -1.07, -.3);
    this.title.add(pedestal);

    const cast = [
      ['B', -1.95, -.18, .53, 1.06, .20, .11],
      ['C', 1.89, -.17, .30, 1.04, -.22, -.10],
      ['A', -.09, .15, 1.45, 1.58, -.07, .025],
      ['D', -1.99, -.89, 1.4, .63, -.08, .22],
      ['E', 1.96, -.87, 1.5, .6, .12, -.10],
      ['F', .96, -1.0, 1.76, .51, -.04, -.16],
    ];
    this.titleCast = cast.map(([type, x, y, z, scale, angle, tilt]) => {
      const model = this.models[type].clone();
      model.position.set(x, y, z);
      model.scale.setScalar(scale);
      model.rotation.set(-.045, angle, tilt);
      this.title.add(model);
      return { model, y, angle };
    });
    const glints = [
      [-3.14, 1.28, .16], [2.92, 1.23, .14], [-2.38, 1.85, .09], [3.28, -.13, .1],
      [-3.35, .33, .075], [2.29, 1.90, .08], [.95, 2.10, .065],
    ];
    this.glints = glints.map(([x, y, size], i) => {
      const star = new THREE.Mesh(this.particleGeometry, this.particleMaterials[i % 5]);
      star.position.set(x, y, .4);
      this.title.add(star);
      return { star, size };
    });
  }

  fitBackground() {
    if (!this.background.image || !this.height) return;
    const aspect = this.width / this.height;
    const imageAspect = this.background.image.width / this.background.image.height;
    const x = Math.min(1, aspect / imageAspect);
    const y = Math.min(1, imageAspect / aspect);
    this.background.repeat.set(x, y);
    this.background.offset.set((1 - x) / 2, (1 - y) / 2);
  }

  resize() {
    this.width = this.canvas.clientWidth;
    this.height = this.canvas.clientHeight;
    this.unit = VIEW_WIDTH / Math.max(1, this.width);
    const vertical = this.height * this.unit / 2;
    this.camera.top = vertical;
    this.camera.bottom = -vertical;
    this.camera.updateProjectionMatrix();
    this.gpu.setPixelRatio(Math.min(devicePixelRatio, 1.65));
    this.gpu.setSize(this.width, this.height, false);
    this.fitBackground();
    const compact = this.height < 600;
    const scale = Math.min(1.07, (this.height - (compact ? 232 : 308)) * this.unit / 4.33);
    this.title.scale.setScalar(Math.max(.36, scale));
    this.title.position.y = this.world(0, this.height * (compact ? .49 : .527)).y;
    if (this.game) this.layoutBoard();
  }

  world(x, y, z = 0) {
    return new THREE.Vector3(x * this.unit - HALF_VIEW, (this.height / 2 - y) * this.unit, z);
  }

  screen(point) {
    return { x: (point.x + HALF_VIEW) / this.unit, y: this.height / 2 - point.y / this.unit };
  }

  load(game) {
    this.game = game;
    this.board.clear();
    if (this.mat) {
      this.mat.geometry.dispose();
      this.mat.material.dispose();
    }
    this.figures.clear();
    this.clearEffects();
    for (const piece of game.pieces) {
      const model = this.models[piece.type].clone();
      const shade = this.castShadow(0, 0, 0, 1, .8);
      const stand = new THREE.Group();
      stand.add(model, shade);
      model.traverse((mesh) => {
        if (mesh.isMesh) mesh.userData.piece = piece;
      });
      this.board.add(stand);
      this.figures.set(piece.id, { model, stand, shade, blocked: null, bump: 0 });
    }
    this.mat = new THREE.Mesh(new THREE.BufferGeometry(),
      new THREE.MeshPhongMaterial({ color: game.stage.tone, shininess: 14, specular: 0x54455e }));
    this.mat.position.z = -1;
    this.board.add(this.mat);
    this.layoutBoard();
    this.sync();
  }

  layoutBoard() {
    const rows = this.game.stage.rows.length;
    const cols = this.game.stage.rows[0].length;
    const compact = this.height < 620;
    const boardTop = this.height < 470 ? 142 : 168;
    const boardBottom = this.height - (compact ? 114 : 133);
    const area = Math.max(1.7, (boardBottom - boardTop) * this.unit);
    const mid = this.world(0, (boardTop + boardBottom) / 2).y;
    const spacing = Math.min(7.55 / cols, area / (rows + .12), 2.0);
    const width = Math.min(8.27, cols * spacing + .43);
    const height = Math.min(area + .12, (rows + .14) * spacing + .32);
    this.mat.geometry.dispose();
    this.mat.geometry = new THREE.ExtrudeGeometry(roundedShape(width, height, Math.min(.48, height / 3)), {
      depth: .09, bevelEnabled: true, bevelSize: .068, bevelThickness: .05, bevelSegments: 3,
    });
    this.mat.position.y = mid;

    for (const piece of this.game.pieces) {
      const { stand, model, shade } = this.figures.get(piece.id);
      const twist = ((piece.id * 13) % 9 - 4) * .025;
      const dir = (piece.col + piece.row) % 2 ? 1 : -1;
      stand.position.set(
        (piece.col - (cols - 1) / 2 + dir * piece.depth * .08) * spacing,
        mid + ((rows - 1) / 2 - piece.row + piece.depth * .17 - .095) * spacing,
        piece.depth * .58,
      );
      stand.scale.setScalar(spacing * .56);
      model.rotation.set(-.035, twist * 1.7, twist);
      shade.position.set(.04, -.31, -.23);
    }
  }

  sync() {
    this.title.visible = this.game.phase === 'title';
    this.board.visible = !this.title.visible;
    for (const piece of this.game.pieces) {
      const { stand, model } = this.figures.get(piece.id);
      stand.visible = !piece.taken && this.board.visible;
      if (!stand.visible) continue;
      const blocked = !collectable(piece, this.game.pieces);
      const record = this.figures.get(piece.id);
      if (record.blocked === blocked) continue;
      record.blocked = blocked;
      model.children.forEach((mesh, index) => {
        const base = this.models[piece.type].children[index].material;
        if (!this.dimmed.has(base)) {
          const dim = base.clone();
          dim.color.multiplyScalar(.62).lerp(new THREE.Color(0xa484a8), .16);
          this.dimmed.set(base, dim);
        }
        mesh.material = blocked ? this.dimmed.get(base) : base;
      });
    }
  }

  hit(clientX, clientY) {
    const bounds = this.canvas.getBoundingClientRect();
    const pointer = new THREE.Vector2((clientX - bounds.left) / bounds.width * 2 - 1,
      1 - (clientY - bounds.top) / bounds.height * 2);
    this.ray.setFromCamera(pointer, this.camera);
    const targets = [...this.figures.values()].filter(({ stand }) => stand.visible).map(({ model }) => model);
    return this.ray.intersectObjects(targets, true)[0]?.object.userData.piece ?? null;
  }

  focus(id) {
    const figure = this.figures.get(id);
    this.hitRing.visible = Boolean(figure?.stand.visible);
    if (!this.hitRing.visible) return;
    this.hitRing.position.copy(figure.stand.position).add(new THREE.Vector3(0, .025, .1));
    this.hitRing.scale.setScalar(figure.stand.scale.x * 1.43);
  }

  feedback(event, target) {
    const record = this.figures.get(event.piece.id);
    const from = record.stand.position.clone();
    if (event.kind === 'blocked' || event.kind === 'undo') record.bump = .23;
    if (target && !this.reducedMotion && ['pick', 'match'].includes(event.kind)) {
      const model = this.models[event.piece.type].clone();
      const size = record.stand.scale.x;
      model.scale.setScalar(size);
      model.position.copy(from);
      this.fx.add(model);
      this.flights.push({ model, from, target, size, age: 0 });
    }
    if (event.kind === 'match') {
      this.burst(from, 15);
      if (!this.reducedMotion) this.shake = .21;
    }
    return this.screen(from);
  }

  burst(origin, count) {
    if (this.reducedMotion) count = Math.min(5, count);
    for (let i = 0; i < count && this.particles.length < 72; i++) {
      const mesh = new THREE.Mesh(this.particleGeometry, this.particleMaterials[i % 5]);
      mesh.position.copy(origin);
      mesh.position.z += 1.1;
      const angle = i * 2.399;
      const speed = 1.6 + Math.random() * 2.3;
      const velocity = new THREE.Vector3(Math.cos(angle) * speed, Math.sin(angle) * speed + 1.1, 0);
      this.fx.add(mesh);
      this.particles.push({ mesh, velocity, age: 0, life: .38 + Math.random() * .3 });
    }
  }

  clearEffects() {
    this.fx.clear();
    this.flights.length = 0;
    this.particles.length = 0;
    this.shake = 0;
    this.hitRing.visible = false;
    this.camera.position.x = this.camera.position.y = 0;
  }

  frame(dt) {
    if (!this.reducedMotion) this.clock += dt;
    if (this.title.visible) {
      this.titleCast.forEach(({ model, y, angle }, i) => {
        model.position.y = y + Math.sin(this.clock * 2.1 + i * .55) * .04;
        model.rotation.y = angle + Math.sin(this.clock * 1.45 + i) * .09;
      });
      this.glints.forEach(({ star, size }, i) => {
        const twinkle = size * (1 + Math.sin(this.clock * 3 + i) * .27);
        star.scale.set(twinkle * .58, twinkle * 1.5, twinkle);
        star.rotation.y = this.clock * .7 + i;
      });
    }
    for (const record of this.figures.values()) {
      if (!record.bump) continue;
      record.bump = Math.max(0, record.bump - dt);
      record.model.position.x = this.reducedMotion ? 0 : Math.sin(record.bump * 95) * record.bump * .43;
    }
    for (const flight of this.flights) {
      flight.age += dt;
      const p = Math.min(1, flight.age / .29);
      flight.model.position.lerpVectors(flight.from, flight.target, p);
      flight.model.position.y += Math.sin(p * Math.PI) * .68;
      flight.model.rotation.z = .9 * p;
      flight.model.scale.setScalar(flight.size * (1 - .67 * p));
    }
    this.flights = this.flights.filter((flight) => {
      if (flight.age < .29) return true;
      this.fx.remove(flight.model);
      return false;
    });
    this.particles = this.particles.filter((particle) => {
      particle.age += dt;
      if (particle.age >= particle.life) {
        this.fx.remove(particle.mesh);
        return false;
      }
      particle.velocity.y -= 5 * dt;
      particle.mesh.position.addScaledVector(particle.velocity, dt);
      particle.mesh.rotateOnAxis(UP, dt * 8);
      particle.mesh.scale.setScalar(.119 * (1 - particle.age / particle.life));
      return true;
    });
    if (this.shake > 0) {
      this.shake = Math.max(0, this.shake - dt);
      this.camera.position.x = Math.sin(this.shake * 108) * this.shake * .37;
      this.camera.position.y = Math.cos(this.shake * 84) * this.shake * .24;
    }
    this.gpu.render(this.scene, this.camera);
  }
}

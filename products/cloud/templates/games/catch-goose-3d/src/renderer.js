import * as THREE from '../vendor/three.module.min.js';
import { BOARD, COLORS, FLIGHT_TIME, randomFrom } from './config.js';
import { makeGoose, makeModels } from './models.js';

const smooth = t => t * t * (3 - 2 * t);
const clamp = THREE.MathUtils.clamp;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

function rounded(width, depth, radius, path = new THREE.Shape()) {
  const x = width / 2;
  const z = depth / 2;
  return path.moveTo(-x + radius, -z).lineTo(x - radius, -z).quadraticCurveTo(x, -z, x, -z + radius)
    .lineTo(x, z - radius).quadraticCurveTo(x, z, x - radius, z)
    .lineTo(-x + radius, z).quadraticCurveTo(-x, z, -x, z - radius)
    .lineTo(-x, -z + radius).quadraticCurveTo(-x, -z, -x + radius, -z);
}

function woodGrain() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  const random = randomFrom(99);
  const gradient = ctx.createLinearGradient(0, 0, 0, 256);
  gradient.addColorStop(0, '#ffe2a9');
  gradient.addColorStop(.43, '#f8c984');
  gradient.addColorStop(1, '#e5a363');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 512, 256);
  for (let i = 0; i < 110; i++) {
    const y = random() * 256;
    const bend = 4 + random() * 19;
    ctx.beginPath();
    ctx.moveTo(-15, y);
    ctx.bezierCurveTo(150, y + bend, 335, y - bend, 530, y + bend * .4);
    ctx.lineWidth = .25 + random() * 1.6;
    ctx.strokeStyle = i % 3 ? 'rgba(125,64,26,.12)' : 'rgba(255,240,176,.40)';
    ctx.stroke();
  }
  for (let i = 1; i < 4; i++) {
    const y = i * 64;
    ctx.fillStyle = 'rgba(145,84,39,.28)';
    ctx.fillRect(0, y, 512, 1);
    ctx.fillStyle = 'rgba(255,237,185,.58)';
    ctx.fillRect(0, y + 1, 512, 1);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function makeBoard() {
  const group = new THREE.Group();
  const { width, depth } = BOARD;
  const material = (color, map) => new THREE.MeshStandardMaterial({ color, map, roughness: .60 });
  function wood(shape, y, height, bevel, top, side) {
    const geometry = new THREE.ExtrudeGeometry(shape, {
      depth: height, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel,
      bevelSegments: 3, curveSegments: 10,
    });
    const mesh = new THREE.Mesh(geometry, [top, side]);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = y;
    group.add(mesh);
  }
  wood(rounded(width - .17, depth - .17, .79), -.26, .22, .13, material(COLORS.floor), material(COLORS.edge));
  const floorMesh = new THREE.ShapeGeometry(rounded(width - .38, depth - .38, .69), 12);
  const uv = floorMesh.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / width + .5, uv.getY(i) / depth + .5);
  const floor = new THREE.Mesh(floorMesh, material(0xffffff, woodGrain()));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = .095;
  group.add(floor);
  const wall = rounded(width, depth, .79);
  wall.holes.push(rounded(width - .55, depth - .55, .65, new THREE.Path()));
  wood(wall, -.005, .24, .078, material(COLORS.rim), material(COLORS.inner));
  const trim = rounded(width + .015, depth + .015, .80);
  trim.holes.push(rounded(width - .105, depth - .105, .77, new THREE.Path()));
  wood(trim, -.125, .028, .011, material(0xd18749), material(0xa75e37));
  return group;
}

function makeShadow() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const fade = ctx.createRadialGradient(32, 32, 4, 32, 32, 31);
  fade.addColorStop(0, '#301b10cc');
  fade.addColorStop(.5, '#4929147d');
  fade.addColorStop(1, '#49291400');
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, 64, 64);
  const map = new THREE.CanvasTexture(canvas);
  return new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, opacity: .74 });
}

export class View {
  constructor(canvas, effects, slots) {
    this.canvas = canvas;
    this.effects = effects;
    this.slots = slots;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.26;
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-4, 4, 8, -8, .1, 55);
    this.camera.position.set(0, 11.4, 9.3);
    this.camera.lookAt(0, .20, 0);
    this.scene.add(new THREE.HemisphereLight(0xffefd6, 0xc18d6c, 2.3));
    const key = new THREE.DirectionalLight(0xffedd0, 2.25);
    key.position.set(-4, 8, 5);
    const rim = new THREE.DirectionalLight(0xffcb82, 1.15);
    rim.position.set(3, 5, -6);
    this.scene.add(key, rim);
    this.texture = null;
    new THREE.TextureLoader().load(this.canvas.dataset.backdrop || './assets/bg.jpg', texture => {
      texture.colorSpace = THREE.SRGBColorSpace;
      this.texture = texture;
      this.scene.background = texture;
      this.fitBackdrop();
    }, undefined, () => { /* The CSS gradient remains visible. */ });
    this.board = makeBoard();
    this.scene.add(this.board);
    this.models = makeModels();
    this.goose = makeGoose();
    this.goose.visible = false;
    this.board.add(this.goose);
    this.shadowGeometry = new THREE.PlaneGeometry(1.33, 1.26);
    this.shadowMaterial = makeShadow();
    const contact = new THREE.Mesh(new THREE.PlaneGeometry(8.4, 6.8), this.shadowMaterial.clone());
    contact.material.opacity = .85;
    contact.position.y = -.46;
    contact.rotation.x = -Math.PI / 2;
    this.board.add(contact);
    this.ray = new THREE.Raycaster();
    this.nodes = new Map();
    this.now = 0;
    this.spin = 0;
    this.shake = 0;
    this.mode = 'title';
    this.width = 1;
    this.height = 1;
    this.slotsPositions = [];
    this.slotVectors = [];
    this.final = false;
  }

  fitBackdrop() {
    if (!this.texture) return;
    const imageRatio = this.texture.image.width / this.texture.image.height;
    const viewRatio = this.width / this.height;
    const x = Math.min(1, viewRatio / imageRatio);
    const y = Math.min(1, imageRatio / viewRatio);
    this.texture.repeat.set(x, y);
    this.texture.offset.set((1 - x) / 2, (1 - y) * .25);
    this.texture.updateMatrix();
  }

  resize() {
    const bounds = this.canvas.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const { width, height } = bounds;
    this.width = width;
    this.height = height;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.75));
    this.renderer.setSize(width, height, false);
    this.fitBackdrop();
    this.layout();
  }

  layout() {
    const viewRatio = this.width / this.height;
    const horizontal = Math.max(3.95, viewRatio * 6.05);
    const vertical = horizontal / viewRatio;
    const canvas = this.canvas.getBoundingClientRect();
    this.slotsPositions = [...this.slots.children].map(slot => {
      const rect = slot.getBoundingClientRect();
      return {
        x: rect.width ? rect.left - canvas.left + rect.width / 2 : this.width * .5,
        y: rect.height ? rect.top - canvas.top + rect.height / 2 : this.height * .80,
      };
    });
    const trayTop = this.slotsPositions[0].y;
    const center = this.mode === 'title' ? .565 : this.final ? .54 : Math.min(.52, trayTop / this.height - .233);
    this.board.rotation.y = this.mode === 'title' ? -.105 : this.board.rotation.y;
    const offset = (center - .5) * 2 * vertical;
    this.camera.left = -horizontal;
    this.camera.right = horizontal;
    this.camera.top = vertical + offset;
    this.camera.bottom = -vertical + offset;
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
    this.slotVectors = this.slotsPositions.map(({ x, y }) => new THREE.Vector3(
      x / this.width * 2 - 1, 1 - y / this.height * 2, -.72,
    ).unproject(this.camera));
    this.slotScale = Math.min(.72, (this.width - 42) / 7 / this.width * horizontal * 2 * .86);
  }

  setMode(mode, final = false) {
    this.final = final;
    this.mode = mode;
    this.goose.visible = mode === 'title' || final;
    this.layout();
  }

  reset(pile) {
    for (const node of this.nodes.values()) {
      node.mesh.removeFromParent();
      node.shadow.removeFromParent();
    }
    this.nodes.clear();
    this.effects.replaceChildren();
    this.spin = 0;
    this.board.rotation.set(0, 0, 0);
    this.shake = 0;
    for (const item of pile) {
      const mesh = this.models[item.type].clone();
      mesh.userData.itemId = item.id;
      this.board.add(mesh);
      const shadow = new THREE.Mesh(this.shadowGeometry, this.shadowMaterial);
      shadow.rotation.x = -Math.PI / 2;
      this.board.add(shadow);
      const home = this.floor(item, pile);
      mesh.position.copy(home);
      if (!reducedMotion.matches) mesh.position.y += .75 + item.level * .20 + (item.id % 6) * .18;
      mesh.rotation.y = item.angle;
      mesh.rotation.z = item.tilt;
      this.nodes.set(item.id, { mesh, shadow, item, home, vy: 0, phase: 'pile' });
    }
  }

  floor(item, pile) {
    const below = pile.filter(other => other.cell === item.cell && other.level < item.level).length;
    return new THREE.Vector3(item.x, .10 + below * .66, item.z);
  }

  sync(pile) {
    for (const item of pile) this.nodes.get(item.id).home.copy(this.floor(item, pile));
  }

  collect(items) {
    this.board.updateMatrixWorld(true);
    for (const { id, slot } of items) {
      const node = this.nodes.get(id);
      this.scene.attach(node.mesh);
      node.shadow.visible = false;
      node.flightStart = node.mesh.position.clone();
      node.flightRotation = node.mesh.quaternion.clone();
      node.slot = slot;
      node.elapsed = 0;
      node.phase = 'flight';
    }
  }

  returnItem(item, pile) {
    const node = this.nodes.get(item.id);
    this.board.attach(node.mesh);
    node.flightStart = node.mesh.position.clone();
    node.home.copy(this.floor(item, pile));
    node.elapsed = 0;
    node.phase = 'return';
  }

  rearrange(tray) {
    tray.forEach((item, slot) => {
      const node = this.nodes.get(item.id);
      if (node.slot !== slot) {
        node.flightStart = node.mesh.position.clone();
        node.elapsed = 0;
        node.slot = slot;
        node.phase = 'slide';
      }
    });
  }

  burst(slots, text) {
    const points = slots.map(slot => this.slotsPositions[slot]).filter(Boolean);
    if (!points.length) return;
    const anchor = points.reduce((sum, p) => sum + p.x / points.length, 0);
    const label = document.createElement('span');
    label.className = 'points';
    label.textContent = text;
    label.style.left = anchor + 'px';
    label.style.top = (points[0].y - 19) + 'px';
    this.effects.append(label);
    const float = label.animate([
      { opacity: 0, transform: 'translate(-50%, 0) scale(.85)' },
      { opacity: 1, transform: 'translate(-50%, -12px) scale(1)', offset: .22 },
      { opacity: 0, transform: 'translate(-50%, -58px) scale(1)' },
    ], { duration: 760, easing: 'ease-out' });
    float.onfinish = () => label.remove();
    if (reducedMotion.matches) return;
    for (const point of points) this.sparks(point.x, point.y, 7);
  }

  sparks(x, y, count) {
    const random = randomFrom(Math.floor(this.now * 17000) + Math.round(x));
    for (let i = 0; i < count; i++) {
      const star = document.createElement('i');
      const angle = random() * Math.PI * 2;
      const distance = 25 + random() * 66;
      const dx = Math.cos(angle) * distance;
      const dy = Math.sin(angle) * distance - 29;
      star.className = 'particle';
      star.style.left = x + 'px';
      star.style.top = y + 'px';
      star.style.background = COLORS.stars[i % COLORS.stars.length];
      this.effects.append(star);
      const fly = star.animate([
        { opacity: 1, transform: 'translate(-50%, -50%) rotate(0deg) scale(.45)' },
        { opacity: 1, transform: `translate(${dx * .7}px, ${dy}px) rotate(120deg) scale(1)`, offset: .62 },
        { opacity: 0, transform: `translate(${dx}px, ${dy + 29}px) rotate(240deg) scale(.25)` },
      ], { duration: 420 + random() * 190, easing: 'ease-out' });
      fly.onfinish = () => star.remove();
    }
  }

  match(ids, slots, points, combo) {
    for (const id of ids) {
      const node = this.nodes.get(id);
      node.phase = 'pop';
      node.elapsed = 0;
    }
    this.shake = reducedMotion.matches ? 0 : 1;
    this.burst(slots, combo > 1 ? '+' + points + ' · ' + combo + '× combo' : '+' + points + ' · Triple!');
  }

  celebrate() {
    if (!reducedMotion.matches) {
      for (const x of [.23, .49, .75]) this.sparks(this.width * x, this.height * .47, 16);
    }
  }

  rotate(amount) {
    this.spin = clamp(this.spin + amount, -.78, .78);
  }

  pick(clientX, clientY) {
    const bounds = this.canvas.getBoundingClientRect();
    const cursor = new THREE.Vector2((clientX - bounds.left) / bounds.width * 2 - 1,
      1 - (clientY - bounds.top) / bounds.height * 2);
    this.ray.setFromCamera(cursor, this.camera);
    const live = [...this.nodes.values()].filter(node => node.phase === 'pile');
    const hits = this.ray.intersectObjects(live.map(node => node.mesh), true);
    if (!hits.length) return null;
    let mesh = hits[0].object;
    while (mesh && !mesh.userData.itemId) mesh = mesh.parent;
    return mesh?.userData.itemId ?? null;
  }

  render(dt, paused) {
    const step = paused ? 0 : dt;
    this.now += step;
    const angle = this.mode === 'title' ? -.12 + Math.sin(this.now * .65) * .07 : this.spin;
    if (!paused) {
      this.board.rotation.y += (angle - this.board.rotation.y) * Math.min(1, step * 8);
      this.shake = Math.max(0, this.shake - step * 5);
      this.board.position.x = Math.sin(this.now * 100) * this.shake * .055;
    }
    if (this.goose.visible) {
      const bounce = reducedMotion.matches ? 0 : Math.sin(this.now * 2.5);
      this.goose.rotation.y = -.27 + bounce * .10;
      this.goose.rotation.z = bounce * .045;
      this.goose.scale.setScalar(this.final ? 1.67 : 1.03);
      this.goose.position.set(0, (this.final ? .10 : .60) + bounce * .07, this.final ? -.22 : -.74);
    }
    for (const node of this.nodes.values()) this.animate(node, step);
    this.renderer.render(this.scene, this.camera);
  }

  animate(node, dt) {
    const { mesh, item, shadow, home } = node;
    node.elapsed = (node.elapsed || 0) + dt;
    if (node.phase === 'pile') {
      const jiggle = reducedMotion.matches ? 0 : Math.sin(this.now * 3.2 + item.id * 1.7);
      const pull = Math.min(1, dt * 8);
      mesh.position.x += (home.x - mesh.position.x) * pull;
      mesh.position.z += (home.z - mesh.position.z) * pull;
      if (dt > 0) {
        node.vy -= 17 * dt;
        mesh.position.y += node.vy * dt;
        if (mesh.position.y <= home.y) {
          mesh.position.y = home.y;
          node.vy = node.vy < -1 ? node.vy * -.33 : 0;
        }
      }
      mesh.rotation.set(jiggle * .028, item.angle + jiggle * .024, item.tilt + jiggle * .023 + node.vy * .021);
      shadow.position.set(mesh.position.x, .108, mesh.position.z);
      shadow.visible = home.y < .2;
      shadow.scale.setScalar(1 + Math.max(0, mesh.position.y - .1) * .32);
      return;
    }
    if (node.phase === 'return') {
      const t = Math.min(1, node.elapsed / FLIGHT_TIME);
      mesh.position.lerpVectors(node.flightStart, home, smooth(t));
      mesh.position.y += Math.sin(Math.PI * t) * (reducedMotion.matches ? .15 : .9);
      mesh.scale.setScalar(THREE.MathUtils.lerp(this.slotScale, 1, smooth(t)));
      mesh.rotation.set(t * item.tilt, item.angle, item.tilt);
      if (t === 1) { node.phase = 'pile'; node.vy = 0; }
      return;
    }
    const trayPosition = this.slotVectors[node.slot];
    if (!trayPosition || node.phase === 'gone') return;
    const end = trayPosition.clone().addScaledVector(this.camera.up, -this.slotScale * .26);
    if (node.phase === 'flight' || node.phase === 'slide') {
      const t = Math.min(1, node.elapsed / (node.phase === 'flight' ? FLIGHT_TIME : .18));
      mesh.position.lerpVectors(node.flightStart, end, smooth(t));
      if (node.phase === 'flight') {
        mesh.position.y += Math.sin(Math.PI * t) * (reducedMotion.matches ? .2 : 1.75);
        mesh.scale.setScalar(THREE.MathUtils.lerp(1, this.slotScale, smooth(t)));
        mesh.quaternion.copy(node.flightRotation).slerp(new THREE.Quaternion(), smooth(t));
      }
      if (t === 1) node.phase = 'tray';
    } else if (node.phase === 'tray') {
      mesh.position.copy(end);
      mesh.scale.setScalar(this.slotScale);
    } else if (node.phase === 'pop') {
      const t = Math.min(1, node.elapsed / .20);
      mesh.position.copy(end);
      mesh.position.y += t * .27;
      mesh.scale.setScalar(this.slotScale * (1 + Math.sin(t * Math.PI) * .42) * (1 - t));
      if (t === 1) {
        mesh.removeFromParent();
        shadow.removeFromParent();
        node.phase = 'gone';
      }
    }
  }
}

import { COLORS, RULES } from './config.js';
import { colOf, rowOf } from './game.js';

const { columns, rows, fallGravity } = RULES;
const pitch = 1.02;
const ballHeight = 0.37;
const width = columns * pitch;
const height = rows * pitch;
const xAt = col => (col - (columns - 1) / 2) * pitch;
const yAt = row => ((rows - 1) / 2 - row) * pitch;
const TAU = Math.PI * 2;
const PINK_GOLD = '#ffca66';

function roundedRect(THREE, w, h, radius) {
  const x = -w / 2;
  const y = -h / 2;
  const shape = new THREE.Shape();
  shape.moveTo(x + radius, y);
  shape.lineTo(x + w - radius, y);
  shape.quadraticCurveTo(x + w, y, x + w, y + radius);
  shape.lineTo(x + w, y + h - radius);
  shape.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  shape.lineTo(x + radius, y + h);
  shape.quadraticCurveTo(x, y + h, x, y + h - radius);
  shape.lineTo(x, y + radius);
  shape.quadraticCurveTo(x, y, x + radius, y);
  return shape;
}

function marbleMaterial(THREE, color, highlight) {
  const material = new THREE.MeshPhysicalMaterial({
    color, roughness: 0.23, metalness: 0.06, clearcoat: 1, clearcoatRoughness: 0.15,
    specularIntensity: 0.8, emissive: color, emissiveIntensity: 0.14,
  });
  // Painted studio reflections define the glass shape without an environment map.
  material.onBeforeCompile = shader => {
    shader.uniforms.glassTint = { value: new THREE.Color(highlight) };
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      '#include <common>\nuniform vec3 glassTint;',
    ).replace('#include <opaque_fragment>', `
      vec3 glassN = normalize(normal);
      float rim = pow(1.0 - max(glassN.z, 0.0), 3.0);
      float windowLight = pow(max(dot(glassN, normalize(vec3(-0.42, 0.51, 0.72))), 0.0), 45.0);
      float softbox = pow(max(dot(glassN, normalize(vec3(0.45, -0.48, 0.48))), 0.0), 16.0);
      outgoingLight = mix(outgoingLight, glassTint, rim * 0.48);
      outgoingLight += vec3(0.93, 0.97, 1.0) * windowLight * 0.83 + glassTint * softbox * 0.32;
      #include <opaque_fragment>
    `);
  };
  return material;
}

function glowMap(THREE) {
  const image = document.createElement('canvas');
  image.width = image.height = 64;
  const brush = image.getContext('2d');
  const radial = brush.createRadialGradient(32, 32, 0, 32, 32, 32);
  radial.addColorStop(0, '#fff');
  radial.addColorStop(0.22, '#fffe');
  radial.addColorStop(0.54, '#fff5');
  radial.addColorStop(1, '#fff0');
  brush.fillStyle = radial;
  brush.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(image);
}

export class Renderer {
  constructor(THREE, canvas, slot, effects) {
    this.THREE = THREE;
    this.canvas = canvas;
    this.slot = slot;
    this.effects = effects;
    this.webgl = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    this.webgl.setClearColor(0x000000, 0);
    this.webgl.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 60);
    this.camera.position.z = 20;
    this.elapsed = 0;
    this.shake = 0;
    this.remaining = 0;
    this.selection = [];
    this.hint = [];
    this.armed = false;
    this.balls = new Map();
    this.fx = [];
    this.labels = [];
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.bounds = { width: 1, height: 1 };
    this.table = new THREE.Group();
    this.scene.add(this.table);

    const light = new THREE.DirectionalLight('#fff1fa', 2.05);
    light.position.set(-4, 7, 8);
    const fill = new THREE.DirectionalLight('#b5eaff', 1.22);
    fill.position.set(5, -4, 4);
    this.scene.add(new THREE.HemisphereLight('#fff6ff', '#665098', 1.45), light, fill);

    this.makeTray();
    this.makeMarbles();
    this.makeEffects();
    new THREE.TextureLoader().load('./assets/bg.jpg', texture => {
      texture.colorSpace = THREE.SRGBColorSpace;
      this.backdrop = texture;
      this.scene.background = texture;
      this.cropBackdrop();
    }, undefined, () => { /* The gradient behind the transparent canvas stays visible. */ });
    this.resize();
  }

  makeTray() {
    const { THREE } = this;
    const layer = (w, h, radius, z, color, depth, bevel) => {
      const shape = roundedRect(THREE, w, h, radius);
      const geometry = new THREE.ExtrudeGeometry(shape, {
        depth, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 3, curveSegments: 10,
      });
      const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
        color, roughness: 0.39, metalness: 0.04,
      }));
      mesh.position.z = z;
      this.table.add(mesh);
    };
    const shadow = new THREE.Mesh(new THREE.ShapeGeometry(roundedRect(THREE, width + 0.41, height + 0.42, 0.61)),
      new THREE.MeshBasicMaterial({ color: '#512679', opacity: 0.24, transparent: true, depthWrite: false }));
    shadow.position.set(0.035, -0.18, -0.56);
    this.table.add(shadow);
    layer(width + 0.22, height + 0.21, 0.51, -0.49, '#9172d4', 0.20, 0.13);
    layer(width + 0.10, height + 0.09, 0.46, -0.31, '#efe1ff', 0.13, 0.10);
    layer(width - 0.18, height - 0.19, 0.39, -0.13, '#b59bea', 0.025, 0.05);

    const wells = new THREE.InstancedMesh(new THREE.CircleGeometry(0.445, 30),
      new THREE.MeshBasicMaterial({ color: '#775cae', transparent: true, opacity: 0.35, depthWrite: false }),
      columns * rows);
    const transform = new THREE.Matrix4();
    for (let index = 0; index < wells.count; index++) {
      transform.makeTranslation(xAt(colOf(index)), yAt(rowOf(index)) - 0.045, -0.015);
      wells.setMatrixAt(index, transform);
    }
    this.table.add(wells);
  }

  makeMarbles() {
    const { THREE } = this;
    this.sphere = new THREE.SphereGeometry(0.419, 30, 22);
    this.materials = COLORS.map(color => marbleMaterial(THREE, color.hex, color.light));
    this.orbMaterial = marbleMaterial(THREE, '#df793d', '#ffe89e');
    this.orbRing = new THREE.TorusGeometry(0.34, 0.032, 10, 38);
    this.orbRingMaterial = new THREE.MeshBasicMaterial({ color: '#fff3b3' });
    const badge = new THREE.Shape();
    badge.moveTo(0, 0.21);
    badge.quadraticCurveTo(0.038, 0.038, 0.21, 0);
    badge.quadraticCurveTo(0.038, -0.038, 0, -0.21);
    badge.quadraticCurveTo(-0.038, -0.038, -0.21, 0);
    badge.quadraticCurveTo(-0.038, 0.038, 0, 0.21);
    this.orbBadge = new THREE.ShapeGeometry(badge);
    this.ringGeometry = new THREE.RingGeometry(0.455, 0.49, 44);
    this.ringMaterial = new THREE.MeshBasicMaterial({ color: '#fff4ff', side: THREE.DoubleSide });
    this.hintMaterial = new THREE.MeshBasicMaterial({ color: '#fff3c3', transparent: true, opacity: 0.65, depthWrite: false });
    this.links = [];
    this.linkGeometry = new THREE.CylinderGeometry(1, 1, 1, 12);
    this.linkCore = new THREE.MeshBasicMaterial({ color: '#fffaff' });
    this.linkHalo = new THREE.MeshBasicMaterial({
      color: '#ffb2ec', transparent: true, opacity: 0.64, depthWrite: false,
    });
  }

  makeEffects() {
    const { THREE } = this;
    this.glow = glowMap(THREE);
    this.particleGeometry = new THREE.OctahedronGeometry(1);
    this.particleMaterials = [...COLORS.map(color => color.light), PINK_GOLD].map(color =>
      new THREE.MeshBasicMaterial({ color }));
    this.flashGeometry = new THREE.RingGeometry(0.86, 1, 52);
    this.ambience = Array.from({ length: 14 }, (_, index) => {
      const material = new THREE.SpriteMaterial({
        map: this.glow, color: index % 3 === 0 ? '#ffea9d' : '#ffffff',
        transparent: true, opacity: 0.6, depthWrite: false,
      });
      const mote = new THREE.Sprite(material);
      this.scene.add(mote);
      return mote;
    });
  }

  cropBackdrop() {
    if (!this.backdrop) return;
    const aspect = this.bounds.width / this.bounds.height;
    const imageAspect = this.backdrop.image.width / this.backdrop.image.height;
    const u = Math.min(1, aspect / imageAspect);
    const v = Math.min(1, imageAspect / aspect);
    this.backdrop.repeat.set(u, v);
    this.backdrop.offset.set((1 - u) / 2, (1 - v) / 2);
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const slot = this.slot.getBoundingClientRect();
    const scale = Math.max(1, Math.min(slot.width / (width + 0.62), slot.height / (height + 0.62)));
    this.bounds = { width: Math.max(1, rect.width), height: Math.max(1, rect.height), scale };
    this.origin = {
      x: slot.left - rect.left + slot.width / 2,
      y: slot.top - rect.top + slot.height / 2,
    };
    const camera = this.camera;
    camera.left = -this.origin.x / scale;
    camera.right = (this.bounds.width - this.origin.x) / scale;
    camera.top = this.origin.y / scale;
    camera.bottom = (this.origin.y - this.bounds.height) / scale;
    camera.updateProjectionMatrix();
    this.webgl.setSize(this.bounds.width, this.bounds.height, false);
    this.cropBackdrop();
  }

  hit(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const x = (clientX - rect.left - this.origin.x) / this.bounds.scale;
    const y = (this.origin.y - clientY + rect.top) / this.bounds.scale;
    const col = Math.round(x / pitch + (columns - 1) / 2);
    const row = Math.round((rows - 1) / 2 - y / pitch);
    if (row < 0 || col < 0 || row >= rows || col >= columns ||
        Math.hypot(x - xAt(col), y - yAt(row)) > 0.53) return -1;
    return row * columns + col;
  }

  reset(board) {
    for (const ball of this.balls.values()) ball.mesh.removeFromParent();
    for (const effect of this.fx) this.removeEffect(effect);
    for (const label of this.labels) label.element.remove();
    this.balls.clear();
    this.fx = [];
    this.labels = [];
    this.selection = [];
    this.hint = [];
    this.links.forEach(line => { line.visible = false; });
    this.remaining = 0;
    this.shake = 0;
    this.sync(board);
  }

  sync(board, falls = []) {
    const { THREE } = this;
    const shifts = new Map(falls.map(fall => [fall.id, fall]));
    const current = new Set(board.map(ball => ball.id));
    for (const [id, ball] of this.balls) {
      if (current.has(id)) continue;
      ball.mesh.removeFromParent();
      this.balls.delete(id);
    }
    board.forEach((ball, index) => {
      const fall = shifts.get(ball.id);
      const y = yAt(rowOf(index));
      const x = xAt(colOf(index));
      let visual = this.balls.get(ball.id);
      if (!visual) {
        const mesh = new THREE.Group();
        const sphere = new THREE.Mesh(this.sphere, this.materials[ball.color]);
        const ring = new THREE.Mesh(this.ringGeometry, this.ringMaterial);
        ring.position.z = 0.21;
        ring.visible = false;
        mesh.add(sphere, ring);
        if (ball.orb) {
          sphere.material = this.orbMaterial;
          const orbit = new THREE.Mesh(this.orbRing, this.orbRingMaterial);
          orbit.position.z = 0.28;
          const badge = new THREE.Mesh(this.orbBadge, this.orbRingMaterial);
          badge.position.z = 0.424;
          mesh.add(orbit, badge);
        }
        mesh.position.set(x, y, ballHeight);
        this.table.add(mesh);
        visual = { mesh, sphere, ring };
        this.balls.set(ball.id, visual);
      }
      if (!ball.orb) visual.sphere.material = this.materials[ball.color];
      visual.index = index;
      visual.orb = ball.orb;
      visual.color = ball.color;
      visual.to = y;
      visual.from = fall ? yAt(fall.from) : y;
      visual.speed = 0;
      visual.landing = 0;
      visual.mesh.position.set(x, this.reducedMotion ? y : visual.from, ballHeight);
      if (fall && !this.reducedMotion) {
        const seconds = Math.sqrt(2 * (visual.from - y) / fallGravity);
        this.remaining = Math.max(this.remaining, seconds + 0.11);
      }
    });
    if (falls.length) this.remaining = Math.max(this.remaining, this.reducedMotion ? 0.16 : 0.28);
  }

  burst(index, color, count) {
    const { THREE } = this;
    const x = xAt(colOf(index));
    const y = yAt(rowOf(index));
    for (let particle = 0; particle < count; particle++) {
      const mesh = new THREE.Mesh(this.particleGeometry, this.particleMaterials[color]);
      const angle = TAU * particle / count + Math.random() * 0.55;
      const speed = 0.75 + Math.random() * 2.8;
      mesh.position.set(x, y, 1.03);
      this.table.add(mesh);
      this.fx.push({
        mesh, age: 0, life: 0.24 + Math.random() * 0.32, size: 0.045 + Math.random() * 0.07,
        dx: Math.cos(angle) * speed, dy: Math.sin(angle) * speed,
      });
    }
  }

  showPopup(index, text) {
    const element = document.createElement('span');
    element.className = 'popup';
    element.textContent = text;
    this.effects.append(element);
    this.labels.push({ element, index, age: 0 });
  }

  pop(event, board) {
    const { THREE } = this;
    const { drops, falls, blasts, orb, points, length } = event;
    const center = blasts[0] ?? drops.at(-1).index;
    drops.forEach(ball => this.burst(ball.index, ball.color, this.reducedMotion ? 2 : 6));
    for (const index of blasts) {
      this.burst(index, COLORS.length, this.reducedMotion ? 4 : 18);
      const material = new THREE.MeshBasicMaterial({
        color: '#fff3bd', transparent: true, depthWrite: false, side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(this.flashGeometry, material);
      mesh.position.set(xAt(colOf(index)), yAt(rowOf(index)), 1.05);
      this.table.add(mesh);
      this.fx.push({ mesh, age: 0, life: 0.43, wave: true });
    }
    this.shake = this.reducedMotion ? 0 : blasts.length ? 0.145 : Math.min(0.08, length * 0.009);
    this.showPopup(center, orb !== null ? 'Blast Orb!' : blasts.length ? '+' + points.toLocaleString() + ' Blast' : '+' + points.toLocaleString());
    this.sync(board, falls);
  }

  mix(event, board) {
    this.sync(board);
    event.cells.forEach(index => this.burst(index, board[index].color, 5));
  }

  removeEffect(effect) {
    effect.mesh.removeFromParent();
    if (effect.wave) effect.mesh.material.dispose();
  }

  setChain(chain, hint, armed) {
    const { THREE } = this;
    this.hint = hint;
    this.armed = armed;
    if (chain.length === this.selection.length && chain.every((cell, index) => cell === this.selection[index])) return;
    this.selection = [...chain];
    let segment = 0;
    for (let index = 1; index < chain.length; index++) {
      const a = chain[index - 1];
      const b = chain[index];
      const dx = xAt(colOf(b)) - xAt(colOf(a));
      const dy = yAt(rowOf(b)) - yAt(rowOf(a));
      let line = this.links[segment];
      if (!line) {
        line = new THREE.Group();
        line.add(new THREE.Mesh(this.linkGeometry, this.linkHalo), new THREE.Mesh(this.linkGeometry, this.linkCore));
        this.links.push(line);
        this.table.add(line);
      }
      line.position.set(xAt(colOf(a)) + dx / 2, yAt(rowOf(a)) + dy / 2, 0.82);
      line.rotation.z = Math.atan2(-dx, dy);
      line.children[0].scale.set(0.091, Math.hypot(dx, dy), 0.05);
      line.children[1].scale.set(0.038, Math.hypot(dx, dy), 0.064);
      segment++;
    }
    this.links.forEach((line, index) => { line.visible = index < segment; });
  }

  update(dt, state) {
    const { THREE } = this;
    const moving = state !== 'paused';
    const step = moving ? dt : 0;
    this.elapsed += step;
    this.remaining = Math.max(0, this.remaining - step);
    this.shake *= Math.exp(-13 * step);
    const t = this.elapsed;
    const preview = state === 'title';
    this.table.position.set(Math.sin(t * 71) * this.shake, Math.cos(t * 54) * this.shake * 0.6, 0);
    this.table.rotation.z = preview && !this.reducedMotion ? Math.sin(t * 0.83) * 0.024 : 0;
    this.hintMaterial.opacity = 0.34 + Math.sin(t * 4) * 0.24;
    for (const ball of this.balls.values()) {
      if (ball.mesh.position.y > ball.to && step > 0) {
        ball.mesh.position.y -= (ball.speed + fallGravity * step / 2) * step;
        ball.speed += fallGravity * step;
        if (ball.mesh.position.y <= ball.to) {
          ball.mesh.position.y = ball.to;
          ball.landing = 0.13;
        }
      }
      ball.landing = Math.max(0, ball.landing - step);
      const selected = this.selection.includes(ball.index);
      const hinted = this.hint.includes(ball.index);
      const wave = preview && !this.reducedMotion ? Math.sin(t * 2.3 + ball.index * 0.38) * 0.026 : 0;
      const squash = Math.sin(ball.landing / 0.13 * Math.PI) * 0.12;
      const size = 1 + wave + (selected ? 0.1 : 0);
      ball.mesh.scale.set(size + squash, size - squash, size);
      ball.ring.visible = selected || hinted || (ball.orb && this.armed);
      ball.ring.material = selected ? this.ringMaterial : this.hintMaterial;
      if (ball.orb && !this.reducedMotion) ball.mesh.children[2].rotation.y = Math.sin(t * 3.2) * 0.55;
    }
    this.fx = this.fx.filter(effect => {
      effect.age += step;
      if (effect.age >= effect.life) {
        this.removeEffect(effect);
        return false;
      }
      const { age, life, mesh } = effect;
      if (effect.wave) {
        mesh.scale.setScalar(0.12 + age * 5.4);
        mesh.material.opacity = 0.8 * (1 - age / life);
      } else {
        mesh.position.x += effect.dx * step;
        effect.dy -= 3.5 * step;
        mesh.position.y += effect.dy * step;
        mesh.rotation.z += effect.dx * step * 2;
        mesh.scale.setScalar(effect.size * Math.sqrt(1 - age / life));
      }
      return true;
    });
    this.labels = this.labels.filter(label => {
      label.age += step;
      if (label.age > 0.83) {
        label.element.remove();
        return false;
      }
      const { element, index, age } = label;
      element.style.left = Math.min(this.bounds.width - 48, Math.max(48, this.origin.x + xAt(colOf(index)) * this.bounds.scale)) + 'px';
      element.style.top = this.origin.y - (yAt(rowOf(index)) + 0.35 + age * 0.82) * this.bounds.scale + 'px';
      element.style.opacity = Math.min(1, (0.83 - age) * 5);
      return true;
    });
    this.ambience.forEach((mote, index) => {
      mote.visible = !this.reducedMotion;
      const u = ((index * 0.61803) % 1);
      const v = ((index * 0.337 + t * 0.023) % 1);
      mote.position.set(
        THREE.MathUtils.lerp(this.camera.left, this.camera.right, u) + Math.sin(t + index) * 0.16,
        THREE.MathUtils.lerp(this.camera.bottom, this.camera.top, v), -0.7,
      );
      mote.scale.setScalar(0.11 + (index % 5) * 0.047);
      mote.material.opacity = Math.sin(v * Math.PI) * (0.45 + 0.19 * Math.sin(t * 2 + index));
    });
    this.webgl.render(this.scene, this.camera);
  }
}

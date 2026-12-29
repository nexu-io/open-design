import * as THREE from '../vendor/three.module.min.js';
import { BOARD, COLORS } from './config.js';
import { position } from './game.js';

const motion = matchMedia('(prefers-reduced-motion: reduce)');
const paint = (color, metalness = 0.14, roughness = 0.33) =>
  new THREE.MeshStandardMaterial({ color, metalness, roughness });

function roundedRect(width, height, radius) {
  const x = width / 2, y = height / 2;
  const shape = new THREE.Shape();
  shape.moveTo(-x + radius, -y);
  shape.lineTo(x - radius, -y);
  shape.quadraticCurveTo(x, -y, x, -y + radius);
  shape.lineTo(x, y - radius);
  shape.quadraticCurveTo(x, y, x - radius, y);
  shape.lineTo(-x + radius, y);
  shape.quadraticCurveTo(-x, y, -x, y - radius);
  shape.lineTo(-x, -y + radius);
  shape.quadraticCurveTo(-x, -y, -x + radius, -y);
  return shape;
}

function mesh(parent, geometry, material, x = 0, y = 0, z = 0) {
  const item = new THREE.Mesh(geometry, material);
  item.position.set(x, y, z);
  parent.add(item);
  return item;
}

function panel(parent, width, height, radius, depth, color, y, z) {
  const shape = roundedRect(width, height, radius);
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.05, bevelSegments: 2, curveSegments: 8,
  });
  return mesh(parent, geometry, paint(color), 0, y, z);
}

function stampTexture(draw) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  draw(canvas.getContext('2d'));
  return new THREE.CanvasTexture(canvas);
}

const { top, radius, launchY, dangerY } = BOARD;
const dummy = new THREE.Object3D();
const projection = new THREE.Vector3();

export class Renderer {
  constructor(canvas, floats) {
    this.canvas = canvas;
    this.floats = floats;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xc2c7df);
    new THREE.TextureLoader().load('./assets/bg.jpg', (texture) => {
      texture.colorSpace = THREE.SRGBColorSpace;
      this.scene.background = texture;
    });
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
    this.gl.setPixelRatio(Math.min(devicePixelRatio, 1.75));
    this.gl.setClearColor(0xc2c7df);
    this.camera = new THREE.OrthographicCamera(-5, 5, 8, -8, 0.1, 60);
    this.camera.position.z = 25;
    this.scene.add(new THREE.HemisphereLight(0xf1f8ff, 0x6872b2, 1.65));
    this.light(0xfff2e6, 3.1, -4, 8, 9);
    this.light(0x859dff, 2, 5, 1, 4);
    this.light(0x6fe7ff, 1.5, -4, -6, 4);

    this.cabinet = new THREE.Group();
    this.scene.add(this.cabinet);
    this.makeBoard();
    this.makeLauncher();
    this.makeOrbs();
    this.aimDots = this.instances(new THREE.SphereGeometry(0.057, 10, 8),
      new THREE.MeshBasicMaterial({ color: 0xc7faff, transparent: true, opacity: 0.86 }), 96);
    this.aimTarget = mesh(this.cabinet, new THREE.TorusGeometry(radius * 0.86, 0.021, 8, 32),
      new THREE.MeshBasicMaterial({ color: 0xc7faff, transparent: true, opacity: 0.64 }));
    this.bits = this.instances(new THREE.IcosahedronGeometry(1, 0), new THREE.MeshBasicMaterial(), 320);
    this.particles = [];
    this.falling = [];
    this.popups = [];
    this.waves = [];
    this.time = 0;
    this.shake = 0;
    this.dent = null;
    this.displayDescent = 0;
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
  }

  light(color, power, x, y, z) {
    const light = new THREE.DirectionalLight(color, power);
    light.position.set(x, y, z);
    this.scene.add(light);
  }

  makeBoard() {
    panel(this.cabinet, 9.8, 13.32, 0.64, 0.16, 0x242657, -0.40, -0.91);
    panel(this.cabinet, 9.46, 13.02, 0.56, 0.11, 0x5859a6, -0.39, -0.70);
    panel(this.cabinet, 9.0, 12.58, 0.47, 0.08, 0x131d42, -0.40, -0.53);

    const rail = paint(0x849af1, 0.39);
    const railLight = new THREE.MeshBasicMaterial({ color: 0x667ed2 });
    for (const side of [-1, 1]) {
      mesh(this.cabinet, new THREE.BoxGeometry(0.078, 11.62, 0.14), rail, side * 4.49, -0.32, -0.33);
      mesh(this.cabinet, new THREE.BoxGeometry(0.022, 11.46, 0.02), railLight, side * 4.45, -0.32, -0.20);
    }

    const pegGeometry = new THREE.CircleGeometry(0.029, 8);
    const pegs = this.instances(pegGeometry, new THREE.MeshBasicMaterial({ color: 0x526595 }), 170);
    let count = 0;
    for (let row = 0; row < 18; row++) {
      for (let col = 0; col < BOARD.columns - row % 2; col++) {
        const { x } = position(row, col);
        this.place(pegs, count++, x, top - row * 0.65, -0.375);
      }
    }
    pegs.count = count;

    this.cap = new THREE.Group();
    this.cabinet.add(this.cap);
    panel(this.cap, 8.93, 0.19, 0.08, 0.08, 0x81a5f1, top + 0.49, -0.32);
    const capMarks = this.instances(new THREE.BoxGeometry(0.38, 0.034, 0.024),
      new THREE.MeshBasicMaterial({ color: 0xbdeeff }), 9);
    for (let col = 0; col < 9; col++) this.place(capMarks, col, position(0, col).x, top + 0.49, -0.17);
    capMarks.count = 9;
    this.cabinet.remove(capMarks);
    this.cap.add(capMarks);

    this.danger = new THREE.Group();
    this.cabinet.add(this.danger);
    const dash = new THREE.BoxGeometry(0.26, 0.027, 0.018);
    this.dangerInk = new THREE.MeshBasicMaterial({ color: 0xf56199, transparent: true, opacity: 0.55 });
    const dashes = this.instances(dash, this.dangerInk, 19);
    for (let index = 0; index < 19; index++) this.place(dashes, index, (index - 9) * 0.45, dangerY, -0.36);
    this.cabinet.remove(dashes);
    this.danger.add(dashes);
    dashes.count = 19;
  }

  makeLauncher() {
    const metal = paint(0x8792de, 0.4);
    const dark = paint(0x192443, 0.26);
    const neon = new THREE.MeshBasicMaterial({ color: 0x9bfcff });
    const deck = new THREE.Group();
    this.cabinet.add(deck);
    deck.position.set(0, launchY, 0.06);
    mesh(deck, new THREE.CylinderGeometry(0.93, 1.02, 0.17, 40), metal, 0, 0, -0.22).rotation.x = Math.PI / 2;
    mesh(deck, new THREE.CylinderGeometry(0.77, 0.83, 0.14, 40), dark, 0, 0, -0.12).rotation.x = Math.PI / 2;
    mesh(deck, new THREE.TorusGeometry(0.74, 0.036, 8, 48), neon, 0, 0, -0.025);
    this.barrel = new THREE.Group();
    deck.add(this.barrel);
    mesh(this.barrel, new THREE.CylinderGeometry(0.39, 0.49, 0.66, 24), metal, 0, 0.50, -0.045);
    mesh(this.barrel, new THREE.CylinderGeometry(0.42, 0.42, 0.095, 24), neon, 0, 0.81, -0.045);
    mesh(this.barrel, new THREE.CylinderGeometry(0.34, 0.34, 0.12, 24), dark, 0, 0.83, -0.045);
    this.reserveX = 2.46;
    mesh(this.cabinet, new THREE.TorusGeometry(0.47, 0.022, 8, 36), metal, this.reserveX, launchY, -0.04);
  }

  makeOrbs() {
    const sphere = new THREE.SphereGeometry(radius, 28, 18);
    this.shadows = this.instances(new THREE.PlaneGeometry(1.25, 1.22),
      new THREE.MeshBasicMaterial({
        color: 0x02091e, transparent: true, depthWrite: false,
        map: stampTexture((ctx) => {
          const fill = ctx.createRadialGradient(32, 32, 9, 32, 32, 32);
          fill.addColorStop(0, 'rgba(255,255,255,.70)');
          fill.addColorStop(1, 'rgba(255,255,255,0)');
          ctx.fillStyle = fill;
          ctx.fillRect(0, 0, 64, 64);
        }),
      }), 140);
    this.shadows.renderOrder = 1;
    this.orbMeshes = Object.fromEntries(Object.entries(COLORS).map(([color, { tint }]) => {
      const material = new THREE.MeshPhysicalMaterial({
        color: tint, roughness: 0.23, metalness: 0.13, clearcoat: 1, clearcoatRoughness: 0.13,
        emissive: tint, emissiveIntensity: 0.095,
      });
      return [color, this.instances(sphere, material, 140)];
    }));
    this.glints = this.instances(new THREE.PlaneGeometry(0.34, 0.17),
      new THREE.MeshBasicMaterial({
        transparent: true, depthWrite: false, opacity: 0.86,
        map: stampTexture((ctx) => {
          const fill = ctx.createRadialGradient(32, 32, 3, 32, 32, 31);
          fill.addColorStop(0, 'rgba(255,255,255,.97)');
          fill.addColorStop(0.45, 'rgba(255,255,255,.66)');
          fill.addColorStop(1, 'rgba(255,255,255,0)');
          ctx.fillStyle = fill;
          ctx.fillRect(0, 0, 64, 64);
        }),
      }), 140);
    this.glints.renderOrder = 2;
  }

  instances(geometry, material, count) {
    const item = new THREE.InstancedMesh(geometry, material, count);
    item.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    item.frustumCulled = false;
    item.count = 0;
    this.cabinet.add(item);
    return item;
  }

  place(batch, index, x, y, z, scale = 1, spin = 0) {
    dummy.position.set(x, y, z);
    dummy.rotation.set(0, 0, spin);
    dummy.scale.setScalar(scale);
    dummy.updateMatrix();
    batch.setMatrixAt(index, dummy.matrix);
    batch.instanceMatrix.needsUpdate = true;
  }

  resize() {
    const { clientWidth: width, clientHeight: height } = this.canvas;
    if (!width || !height) return;
    const ratio = width / height;
    const halfWidth = Math.max(5.34, 7.98 * ratio);
    this.camera.left = -halfWidth;
    this.camera.right = halfWidth;
    this.readyScale = ratio < 0.52 ? 0.88 : 0.81;
    this.readyLift = ratio < 0.52 ? 0.76 : 0.29;
    this.camera.top = halfWidth / ratio;
    this.camera.bottom = -this.camera.top;
    this.camera.updateProjectionMatrix();
    this.gl.setSize(width, height, false);
  }

  aimAt(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const x = (2 * (clientX - rect.left) / rect.width - 1) * this.camera.right;
    const y = (1 - 2 * (clientY - rect.top) / rect.height) * this.camera.top;
    return Math.atan2(x, Math.max(0.4, y - launchY));
  }

  reset() {
    this.particles.length = 0;
    this.falling.length = 0;
    this.popups.length = 0;
    for (const wave of this.waves) {
      this.cabinet.remove(wave.mesh);
      wave.mesh.material.dispose();
    }
    this.waves.length = 0;
    this.floats.replaceChildren();
    this.shake = 0;
    this.dent = null;
    this.displayDescent = 0;
  }

  effect(event) {
    if (event.type === 'place') this.dent = { id: event.id, at: this.time };
    if (event.type === 'pressure') this.shake = 0.14;
    if (event.type !== 'pop') return;
    this.shake = Math.min(0.22, 0.06 + (event.popped.length + event.dropped.length) * 0.012);
    for (const orb of event.dropped) {
      this.falling.push({ ...orb, z: 0, vx: (Math.random() - 0.5) * 3.5, vy: 2 + Math.random(), age: 0 });
    }
    const burst = motion.matches ? 3 : 12;
    for (const orb of event.popped) {
      for (let i = 0; i < burst && this.particles.length < 320; i++) {
        const angle = Math.random() * 2 * Math.PI;
        const speed = 1.5 + Math.random() * 4;
        this.particles.push({ x: orb.x, y: orb.y, vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed + 0.6, age: 0, life: 0.30 + Math.random() * 0.46,
          size: 0.035 + Math.random() * 0.105, spin: angle, tint: i % 4 ? COLORS[orb.color].tint : 0xffffff });
      }
    }
    this.ringGeometry ??= new THREE.TorusGeometry(1, 0.027, 8, 40);
    const ring = mesh(this.cabinet, this.ringGeometry, new THREE.MeshBasicMaterial({
      color: COLORS[event.color].tint, transparent: true, depthWrite: false,
    }), event.x, event.y, 0.64);
    this.waves.push({ mesh: ring, age: 0 });
    const label = document.createElement('span');
    label.className = 'float-score';
    label.textContent = '+' + event.points.toLocaleString();
    if (event.combo > 1 || event.dropped.length) {
      const combo = document.createElement('small');
      combo.textContent = event.combo > 1 ? event.combo + '× combo' : event.dropped.length + ' dropped';
      label.append(combo);
    }
    this.floats.append(label);
    this.popups.push({ label, age: 0, ...event });
  }

  draw(game, dt, aiming) {
    this.time += dt;
    const idle = game.phase === 'ready';
    const allowed = !motion.matches;
    this.displayDescent += (game.descent - this.displayDescent) * Math.min(1, dt * 15);
    this.cap.position.y = -this.displayDescent;
    this.cabinet.scale.setScalar(idle ? this.readyScale : 1);
    this.cabinet.position.set(allowed ? Math.sin(this.time * 87) * this.shake : 0,
      idle ? this.readyLift : allowed ? Math.cos(this.time * 72) * this.shake * 0.6 : 0, 0);
    this.shake = Math.max(0, this.shake - dt * 0.65);
    this.danger.visible = !idle;
    this.dangerInk.opacity = game.misses >= game.stage.missLimit - 1
      ? 0.65 + (allowed ? Math.sin(this.time * 9) * 0.25 : 0) : 0.40;
    this.barrel.rotation.z = idle && allowed ? Math.sin(this.time * 1.45) * 0.37 : -game.angle;

    for (const batch of Object.values(this.orbMeshes)) batch.count = 0;
    this.shadows.count = this.glints.count = 0;
    const putOrb = (color, x, y, z, scale, shadow) => {
      const batch = this.orbMeshes[color];
      if (this.glints.count >= 140) return;
      this.place(batch, batch.count++, x, y, z, scale);
      this.place(this.glints, this.glints.count++, x - 0.145 * scale, y + 0.175 * scale, z + 0.404 * scale, scale, 0.49);
      if (shadow) this.place(this.shadows, this.shadows.count++, x + 0.12, y - 0.15, -0.35, scale);
    };
    for (const [id, orb] of game.orbs) {
      const { x, y } = position(orb.row, orb.col, this.displayDescent);
      const age = this.dent?.id === id ? this.time - this.dent.at : 1;
      const scale = age < 0.26 && allowed ? 1 + Math.sin(age * 32) * (0.26 - age) * 0.58 : 1;
      const bob = idle && allowed ? Math.sin(this.time * 2.2 + orb.row * 0.5 + orb.col * 0.76) * 0.052 : 0;
      putOrb(orb.color, x, y + bob, 0, scale, true);
    }
    if (game.shot) putOrb(game.shot.color, game.shot.x, game.shot.y, 0.08, 1, true);
    else if (game.current && (idle || game.phase === 'playing' || game.phase === 'paused')) {
      putOrb(game.current, 0, launchY, 0.22, 1.04, false);
    }
    if (game.next && (idle || game.phase === 'playing' || game.phase === 'paused')) {
      putOrb(game.next, this.reserveX, launchY, 0.03, 0.73, false);
    }
    for (const orb of this.falling) {
      orb.age += dt;
      orb.vy -= 23 * dt;
      orb.x += orb.vx * dt;
      orb.y += orb.vy * dt;
      orb.z += dt * 1.1;
      putOrb(orb.color, orb.x, orb.y, orb.z, 1, false);
    }
    this.falling = this.falling.filter((orb) => orb.y > -9 && orb.age < 1.5);

    this.aimDots.count = 0;
    this.aimTarget.visible = false;
    if (aiming && !game.shot) {
      for (const point of game.trace()) {
        if (point.target) {
          this.aimTarget.position.set(point.x, point.y, 0.46);
          this.aimTarget.visible = true;
        } else this.place(this.aimDots, this.aimDots.count++, point.x, point.y, 0.53);
      }
    }
    if (idle && allowed && game.current) {
      const cycle = this.time % 2.9;
      const angle = Math.sin(this.time * 1.45) * 0.37;
      if (cycle < 1.45) {
        const distance = Math.max(0.12, cycle * 4.2);
        const scale = Math.min(0.86, distance / 2, (1.45 - cycle) * 4);
        putOrb(game.current, Math.sin(angle) * distance, launchY + distance, 0.16, scale, false);
        for (let i = 0; i < 8; i++) {
          const trail = distance - 0.29 * (i + 1);
          if (trail > 0.75) this.place(this.aimDots, this.aimDots.count++, Math.sin(angle) * trail, launchY + trail, 0.40, 1 - i * 0.085);
        }
      }
    }
    this.updateEffects(dt, allowed);
    this.gl.render(this.scene, this.camera);
  }

  updateEffects(dt, allowed) {
    this.bits.count = 0;
    for (const bit of this.particles) {
      bit.age += dt;
      if (bit.age >= bit.life) continue;
      bit.vy -= dt * 8;
      bit.x += bit.vx * dt;
      bit.y += bit.vy * dt;
      const index = this.bits.count++;
      this.place(this.bits, index, bit.x, bit.y, 0.54 + bit.age, bit.size * (1 - bit.age / bit.life), bit.spin + bit.age * 8);
      this.bits.setColorAt(index, new THREE.Color(bit.tint));
    }
    if (this.bits.instanceColor) this.bits.instanceColor.needsUpdate = true;
    this.particles = this.particles.filter((bit) => bit.age < bit.life);
    this.waves = this.waves.filter((wave) => {
      wave.age += dt;
      const fade = 1 - wave.age * 2.8;
      if (fade > 0) {
        wave.mesh.scale.setScalar(0.35 + wave.age * (allowed ? 4 : 2));
        wave.mesh.material.opacity = fade * 0.7;
        return true;
      }
      this.cabinet.remove(wave.mesh);
      wave.mesh.material.dispose();
      return false;
    });
    this.popups = this.popups.filter((popup) => {
      popup.age += dt;
      if (popup.age >= 1.2) {
        popup.label.remove();
        return false;
      }
      projection.set(popup.x + this.cabinet.position.x, popup.y + 0.55 + (allowed ? popup.age * 1.45 : 0), 0);
      projection.project(this.camera);
      popup.label.style.left = Math.max(16, Math.min(84, (projection.x + 1) * 50)) + '%';
      popup.label.style.top = (1 - projection.y) * 50 + '%';
      popup.label.style.opacity = Math.min(1, (1.2 - popup.age) * 3.5);
      return true;
    });
  }
}

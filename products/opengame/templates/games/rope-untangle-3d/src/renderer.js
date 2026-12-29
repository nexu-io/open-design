import * as THREE from '../vendor/three.module.min.js';
import { BOARD, PALETTE, slotPoint } from './config.js';

const SEGMENTS = 48;
const SIDES = 6;
const TAU = Math.PI * 2;
const point = (x, y, z) => new THREE.Vector3(x, y, z);
const up = point(0, 1, 0);
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const material = (color, roughness, metalness = 0, extra = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });

function addMesh(parent, geometry, surface, x = 0, y = 0, z = 0) {
  const mesh = new THREE.Mesh(geometry, surface);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

function plate(parent, w, d, radius, y, depth, surface, bevel = 0.03) {
  const x = -w / 2;
  const z = -d / 2;
  const shape = new THREE.Shape();
  shape.moveTo(x + radius, z);
  shape.lineTo(-x - radius, z);
  shape.quadraticCurveTo(-x, z, -x, z + radius);
  shape.lineTo(-x, -z - radius);
  shape.quadraticCurveTo(-x, -z, -x - radius, -z);
  shape.lineTo(x + radius, -z);
  shape.quadraticCurveTo(x, -z, x, -z - radius);
  shape.lineTo(x, z + radius);
  shape.quadraticCurveTo(x, z, x + radius, z);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 3, curveSegments: 8,
  });
  const uv = geo.getAttribute('uv');
  const position = geo.getAttribute('position');
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, position.getX(i) / w + 0.5, position.getY(i) / d + 0.5);
  }
  const mesh = addMesh(parent, geo, surface, 0, y, 0);
  mesh.rotation.x = -Math.PI / 2;
  return mesh;
}

function drawing(width, height, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext('2d'), width, height);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function feltTexture() {
  return drawing(512, 560, (ctx, w, h) => {
    const dye = ctx.createLinearGradient(0, 0, w, h);
    dye.addColorStop(0, '#35635c');
    dye.addColorStop(0.48, '#214c47');
    dye.addColorStop(1, '#133b38');
    ctx.fillStyle = dye;
    ctx.fillRect(0, 0, w, h);
    const grain = ctx.getImageData(0, 0, w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const weave = ((x ^ y) & 1 ? 6 : -6) + Math.sin(x * 124.7 + y * 47.1) * 7;
        for (let c = 0; c < 3; c++) grain.data[i + c] += weave;
      }
    }
    ctx.putImageData(grain, 0, 0);
    ctx.strokeStyle = '#9b916586';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.roundRect(11, 11, w - 22, h - 22, 22);
    ctx.stroke();
    ctx.strokeStyle = '#c3b47960';
    ctx.lineWidth = 0.8;
    ctx.setLineDash([1, 4]);
    ctx.beginPath();
    ctx.roundRect(16, 16, w - 32, h - 32, 18);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#cbbb8e';
    ctx.font = '600 8px system-ui';
    ctx.textAlign = 'center';
    for (let i = 0; i < 5; i++) ctx.fillText('ABCDE'[i], w / 2 + (i - 2) * 99, 28);
    for (let i = 0; i < 5; i++) ctx.fillText(String(i + 1), 24, h / 2 + (i - 2) * 108 + 3);
    ctx.fillStyle = '#b4b487';
    for (let col = 0; col < 5; col++) {
      for (let row = 0; row < 5; row++) {
        const x = w / 2 + (col - 2) * 99;
        const y = h / 2 + (row - 2) * 108;
        ctx.fillRect(x - 3, y, 7, 1);
        ctx.fillRect(x, y - 3, 1, 7);
      }
    }
  });
}

function makeTube() {
  const geo = new THREE.BufferGeometry();
  const length = (SEGMENTS + 1) * SIDES * 3;
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(length), 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(length), 3).setUsage(THREE.DynamicDrawUsage));
  const triangles = [];
  for (let i = 0; i < SEGMENTS; i++) {
    for (let j = 0; j < SIDES; j++) {
      const a = i * SIDES + j;
      const b = i * SIDES + (j + 1) % SIDES;
      triangles.push(a, b, a + SIDES, b, b + SIDES, a + SIDES);
    }
  }
  geo.setIndex(triangles);
  return geo;
}

const tangent = point(0, 0, 0);
const right = point(0, 0, 0);
const normal = point(0, 0, 0);

function surfaceTube(geo, nodes, radius, coil, phase, twist) {
  const pos = geo.attributes.position;
  const norm = geo.attributes.normal;
  for (let i = 0; i <= SEGMENTS; i++) {
    tangent.subVectors(nodes[Math.min(i + 1, SEGMENTS)], nodes[Math.max(i - 1, 0)]).normalize();
    right.crossVectors(up, tangent).normalize();
    normal.crossVectors(tangent, right).normalize();
    const angle = i / SEGMENTS * twist + phase;
    const rx = Math.cos(angle) * coil;
    const ry = Math.sin(angle) * coil;
    for (let j = 0; j < SIDES; j++) {
      const t = j / SIDES * TAU;
      const nx = right.x * Math.cos(t) + normal.x * Math.sin(t);
      const ny = right.y * Math.cos(t) + normal.y * Math.sin(t);
      const nz = right.z * Math.cos(t) + normal.z * Math.sin(t);
      const p = nodes[i];
      pos.setXYZ(i * SIDES + j, p.x + right.x * rx + normal.x * ry + nx * radius,
        p.y + right.y * rx + normal.y * ry + ny * radius, p.z + right.z * rx + normal.z * ry + nz * radius);
      norm.setXYZ(i * SIDES + j, nx, ny, nz);
    }
  }
  pos.needsUpdate = norm.needsUpdate = true;
}

function makeRope(parent, palette) {
  const shades = [palette.dark, palette.main, palette.light, palette.main];
  const strands = shades.map((color, index) => {
    const mesh = addMesh(parent, makeTube(), material(color, 0.39, 0.12));
    mesh.castShadow = index === 0;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    return mesh.geometry;
  });
  return {
    strands,
    nodes: Array.from({ length: SEGMENTS + 1 }, () => point(0, 0, 0)),
    speeds: Array.from({ length: SEGMENTS + 1 }, () => point(0, 0, 0)),
    tension: 0,
  };
}

const pinStem = new THREE.CylinderGeometry(0.092, 0.105, 0.20, 18);
const pinRing = new THREE.TorusGeometry(0.131, 0.024, 8, 24);
const pinHead = new THREE.SphereGeometry(1, 24, 16);
const socketRing = new THREE.TorusGeometry(0.159, 0.031, 10, 30);
const socketWell = new THREE.CylinderGeometry(0.138, 0.138, 0.032, 24);
const socketHalo = new THREE.TorusGeometry(0.216, 0.012, 6, 32);

export class Renderer {
  constructor(canvas, backdrop, area, effects) {
    this.canvas = canvas;
    this.backdrop = backdrop;
    this.area = area;
    this.effects = effects;
    this.gl = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    this.gl.setPixelRatio(Math.min(devicePixelRatio, 1.75));
    this.gl.shadowMap.enabled = true;
    this.gl.shadowMap.type = THREE.PCFSoftShadowMap;
    this.gl.toneMapping = THREE.ACESFilmicToneMapping;
    this.gl.toneMappingExposure = 1.24;
    this.scene = new THREE.Scene();
    // Draw the scene backdrop as a separate 2D pass. SwiftShader can reject Three's
    // screen-space BackgroundMaterial program even when the board shaders work.
    this.backdropScene = new THREE.Scene();
    new THREE.TextureLoader().load('./assets/bg.jpg', texture => {
      texture.colorSpace = THREE.SRGBColorSpace;
      this.backdropScene.background = texture;
      this.paintBackdrop();
    });
    this.camera = new THREE.OrthographicCamera(-4, 4, 5, -5, 0.1, 35);
    this.camera.position.set(0, 9.6, 5.2);
    this.camera.lookAt(0, 0, 0);
    this.camera.updateMatrixWorld();
    this.ray = new THREE.Raycaster();
    this.plane = new THREE.Plane(up, -BOARD.liftY);
    this.cursor = new THREE.Vector2();
    this.surfacePoint = point(0, 0, 0);
    this.world = new THREE.Group();
    this.scene.add(this.world);
    this.clock = 0;
    this.shake = 0;
    this.sparks = [];
    this.bronze = material(0x9d642d, 0.34, 0.63);
    this.brass = material(0xdbab63, 0.28, 0.63);
    this.glow = new THREE.MeshBasicMaterial({ color: 0xffe69a, transparent: true, opacity: 0.8 });
    this.frame();
    this.resize();
  }

  frame() {
    const hemi = new THREE.HemisphereLight(0xd2fbff, 0x96624d, 1.7);
    const key = new THREE.DirectionalLight(0xffe1bb, 3.1);
    key.position.set(-3.8, 7, 3.2);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    Object.assign(key.shadow.camera, { left: -4, right: 4, top: 4, bottom: -4, near: 0.2, far: 15 });
    key.shadow.bias = -0.0003;
    key.shadow.normalBias = 0.018;
    const rim = new THREE.DirectionalLight(0x9ce9df, 1.85);
    rim.position.set(4, 3, -5);
    this.scene.add(hemi, key, rim);

    const shade = drawing(256, 256, (ctx, w, h) => {
      const fade = ctx.createRadialGradient(w / 2, h / 2, 10, w / 2, h / 2, w / 2);
      fade.addColorStop(0, '#071211ed');
      fade.addColorStop(0.55, '#071211b5');
      fade.addColorStop(1, '#07121100');
      ctx.fillStyle = fade;
      ctx.fillRect(0, 0, w, h);
    });
    const shadow = addMesh(this.world, new THREE.PlaneGeometry(8.3, 8.1), new THREE.MeshBasicMaterial({
      map: shade, transparent: true, depthWrite: false,
    }), 0.14, -0.42, 0.3);
    shadow.rotation.x = -Math.PI / 2;
    plate(this.world, BOARD.width, BOARD.depth, 0.33, -0.34, 0.31, material(0x3d271d, 0.43), 0.065);
    plate(this.world, 4.64, 5.07, 0.33, -0.13, 0.11, this.bronze);
    plate(this.world, 4.61, 5.04, 0.32, -0.02, 0.052, this.brass);
    plate(this.world, 4.43, 4.86, 0.27, 0.042, 0.032, material(0x2b2b1c, 0.46, 0.36), 0.021);
    plate(this.world, 4.24, 4.67, 0.25, 0.069, 0.035,
      material(0xffffff, 0.91, 0, { map: feltTexture() }), 0.013).receiveShadow = true;
    for (const x of [-2.13, 2.13]) {
      for (const z of [-2.30, 2.30]) {
        addMesh(this.world, new THREE.CylinderGeometry(0.086, 0.094, 0.031, 18), this.brass, x, 0.108, z);
        const slit = addMesh(this.world, new THREE.BoxGeometry(0.084, 0.004, 0.017),
          material(0x634321, 0.6), x, 0.126, z);
        slit.rotation.y = x * z * 0.18;
      }
    }

    this.sockets = [];
    const well = material(0x252a23, 0.47, 0.25);
    const lip = material(0x9e8556, 0.41, 0.5);
    for (let slot = 0; slot < 25; slot++) {
      const { x, z } = slotPoint(slot);
      const group = new THREE.Group();
      group.position.set(x, 0, z);
      this.world.add(group);
      addMesh(group, socketRing, lip, 0, 0.144, 0).rotation.x = -Math.PI / 2;
      addMesh(group, socketWell, well, 0, 0.12, 0).receiveShadow = true;
      const halo = addMesh(group, socketHalo, this.glow, 0, 0.155, 0);
      halo.rotation.x = -Math.PI / 2;
      halo.visible = false;
      this.sockets.push({ group, halo });
    }

    this.pins = PALETTE.flatMap(palette => [0, 1].map(() => {
      const pin = new THREE.Group();
      const cap = material(palette.main, 0.26, 0.16);
      this.world.add(pin);
      addMesh(pin, pinStem, this.bronze, 0, -0.134, 0).castShadow = true;
      addMesh(pin, pinRing, this.brass, 0, -0.009, 0).rotation.x = -Math.PI / 2;
      const bead = addMesh(pin, pinHead, cap, 0, 0.021, 0);
      bead.scale.set(0.135, 0.078, 0.135);
      bead.castShadow = true;
      addMesh(pin, pinRing, material(palette.light, 0.29, 0.18), 0, 0.08, 0)
        .scale.setScalar(0.43);
      pin.children.at(-1).rotation.x = -Math.PI / 2;
      return pin;
    }));
    this.ropes = PALETTE.map(palette => makeRope(this.world, palette));
  }

  resize() {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (!w || !h) return;
    const rect = this.area.getBoundingClientRect();
    const host = this.canvas.getBoundingClientRect();
    const unit = Math.min(rect.width / 5.38, rect.height / 5.12);
    const x = rect.left - host.left + rect.width / 2;
    const y = rect.top - host.top + rect.height / 2;
    Object.assign(this.camera, {
      left: -x / unit, right: (w - x) / unit, top: y / unit, bottom: (y - h) / unit,
    });
    this.camera.updateProjectionMatrix();
    this.gl.setSize(w, h, false);
    this.paintBackdrop();
  }

  paintBackdrop() {
    const image = this.backdropScene.background?.image;
    const width = this.backdrop.clientWidth;
    const height = this.backdrop.clientHeight;
    if (!image || !width || !height) return;
    this.backdrop.width = width;
    this.backdrop.height = height;
    const ctx = this.backdrop.getContext('2d');
    const scale = Math.max(width / image.width, height / image.height);
    const w = image.width * scale;
    const h = image.height * scale;
    ctx.fillStyle = '#142322';
    ctx.fillRect(0, 0, width, height);
    ctx.globalAlpha = 0.24;
    ctx.drawImage(image, (width - w) / 2, (height - h) / 2, w, h);
  }

  reset(game) {
    this.shake = 0;
    for (const spark of this.sparks) this.removeSpark(spark);
    this.sparks = [];
    for (const [i, socket] of this.sockets.entries()) socket.group.visible = game.level.sockets.includes(i);
    for (const [i, pin] of this.pins.entries()) {
      pin.visible = i < game.endpoints.length;
      if (pin.visible) {
        const { x, z } = slotPoint(game.endpoints[i]);
        pin.position.set(x, BOARD.ropeY, z);
      }
    }
    for (const [i, rope] of this.ropes.entries()) {
      for (const strand of rope.strands) {
        this.world.children.find(mesh => mesh.geometry === strand).visible = i < game.endpoints.length / 2;
      }
      for (const n of rope.speeds) n.set(0, 0, 0);
    }
    this.animateRopes(game, 0, true);
  }

  project(v) {
    const position = v.clone();
    this.world.localToWorld(position);
    position.project(this.camera);
    return {
      x: (position.x * 0.5 + 0.5) * this.canvas.clientWidth,
      y: (-position.y * 0.5 + 0.5) * this.canvas.clientHeight,
    };
  }

  pick(x, y, choices, radius) {
    let nearest = null;
    let limit = radius;
    for (const [id, position] of choices) {
      const screen = this.project(position);
      const distance = Math.hypot(x - screen.x, y - screen.y);
      if (distance < limit) {
        nearest = id;
        limit = distance;
      }
    }
    return nearest;
  }

  pickPin(x, y, game) {
    return this.pick(x, y, game.endpoints.map((_, i) => [i, this.pins[i].position]), 27);
  }

  pickSlot(x, y, game) {
    const slots = game.level.sockets.map(slot => {
      const { x, z } = slotPoint(slot);
      return [slot, point(x, 0.155, z)];
    });
    const spacing = Math.abs(this.project(point(0.84, 0, 0)).x - this.project(point(0, 0, 0)).x);
    return this.pick(x, y, slots, Math.min(34, spacing * 0.55));
  }

  dragPoint(x, y) {
    this.cursor.set(x / this.canvas.clientWidth * 2 - 1, 1 - y / this.canvas.clientHeight * 2);
    this.ray.setFromCamera(this.cursor, this.camera);
    this.ray.ray.intersectPlane(this.plane, this.surfacePoint);
    return {
      x: THREE.MathUtils.clamp(this.surfacePoint.x - this.world.position.x, -2.48, 2.48),
      z: THREE.MathUtils.clamp(this.surfacePoint.z - this.world.position.z + 0.31, -2.75, 2.75),
    };
  }

  animateRopes(game, dt, instant = false) {
    const count = game.endpoints.length / 2;
    const layers = Array(count).fill(0);
    for (const [lower, upper] of game.pairs) layers[upper] = Math.max(layers[upper], layers[lower] + 1);
    for (let i = 0; i < game.endpoints.length; i++) {
      const drag = game.drag?.pin === i ? game.drag : null;
      const { x, z } = drag || slotPoint(game.endpoints[i]);
      const pin = this.pins[i].position;
      const alpha = instant ? 1 : 1 - Math.exp(-dt * (drag ? 30 : 20));
      pin.x += (x - pin.x) * alpha;
      pin.z += (z - pin.z) * alpha;
      pin.y += ((drag ? BOARD.liftY : BOARD.ropeY) - pin.y) * alpha;
    }

    for (let i = 0; i < count; i++) {
      const rope = this.ropes[i];
      const a = this.pins[i * 2].position;
      const b = this.pins[i * 2 + 1].position;
      const length = Math.hypot(b.x - a.x, b.z - a.z) || 0.01;
      const targetTension = (game.drag?.pin >> 1) === i && game.drag ? 1 : 0;
      rope.tension += (targetTension - rope.tension) * (instant ? 1 : 1 - Math.exp(-dt * 12));
      const bow = (0.105 - rope.tension * 0.078) * (i % 2 ? -1 : 1);
      const flutter = reducedMotion ? 0 : Math.sin(this.clock * 2.5 + i * 1.7) * 0.018;
      for (let j = 0; j <= SEGMENTS; j++) {
        const t = j / SEGMENTS;
        const envelope = Math.sin(t * Math.PI);
        const offset = (bow + flutter) * envelope;
        const x = a.x + (b.x - a.x) * t + (b.z - a.z) / length * offset;
        const z = a.z + (b.z - a.z) * t - (b.x - a.x) / length * offset;
        const arch = layers[i] ? Math.min(1, envelope * 2.1) * layers[i] * 0.165 : -0.09 * envelope;
        const y = a.y + (b.y - a.y) * t + arch + flutter * envelope;
        const node = rope.nodes[j];
        const velocity = rope.speeds[j];
        if (instant || !j || j === SEGMENTS) {
          node.set(x, y, z);
        } else {
          // Damped point masses follow the changing sag and tension of the cord.
          const spring = (155 + rope.tension * 130) * dt;
          const damping = Math.exp(-dt * 12);
          velocity.set((velocity.x + (x - node.x) * spring) * damping,
            (velocity.y + (y - node.y) * spring) * damping,
            (velocity.z + (z - node.z) * spring) * damping);
          node.addScaledVector(velocity, dt);
        }
      }
      const twist = (10 + length * 1.6) * TAU;
      surfaceTube(rope.strands[0], rope.nodes, 0.066, 0, 0, twist);
      for (let k = 1; k < rope.strands.length; k++) {
        surfaceTube(rope.strands[k], rope.nodes, 0.038, 0.049, k * TAU / 3, twist);
      }
    }
  }

  removeSpark(spark) {
    this.world.remove(spark.mesh);
    spark.mesh.material.dispose();
  }

  burst(event) {
    const { x, z } = slotPoint(event.to);
    const color = PALETTE[Math.floor(event.pin / 2)];
    const count = event.result === 'win' ? 42 : event.freed > 0 ? 22 : 8;
    if (!reducedMotion) {
      this.shake = event.result === 'win' ? 0.11 : event.freed > 0 ? 0.047 : 0.019;
      const shard = new THREE.OctahedronGeometry(0.048);
      for (let j = 0; j < count; j++) {
        const angle = j * 2.4;
        const span = 0.5 + Math.random() * (event.result === 'win' ? 3.8 : 1.65);
        const mesh = addMesh(this.world, shard,
          new THREE.MeshBasicMaterial({ color: j % 3 ? color.light : 0xffdc91, transparent: true }),
          x, 0.43, z);
        this.sparks.push({ mesh, velocity: point(Math.sin(angle) * span, 0.45 + Math.random() * 2.3,
          Math.cos(angle) * span), life: 0.42 + Math.random() * 0.4, shard });
      }
    }
    if (!event.points) return;
    const xy = this.project(point(x, 0.68, z));
    const popup = document.createElement('span');
    popup.className = 'popup-score';
    popup.textContent = '+' + event.points + (event.combo > 1 ? '  ·  ×' + event.combo + ' combo' : '');
    popup.style.left = xy.x + 'px';
    popup.style.top = xy.y + 'px';
    popup.addEventListener('animationend', () => popup.remove(), { once: true });
    this.effects.append(popup);
  }

  update(game, dt) {
    this.clock += dt;
    this.shake *= Math.exp(-dt * 11);
    const idle = game.phase === 'ready' && !reducedMotion;
    this.world.rotation.y = idle ? Math.sin(this.clock * 0.88) * 0.05 : 0;
    this.world.position.x = Math.sin(this.clock * 91) * this.shake;
    this.world.position.z = idle ? Math.sin(this.clock * 1.5) * 0.045 : Math.cos(this.clock * 70) * this.shake;
    for (const [i, socket] of this.sockets.entries()) socket.halo.visible = game.drag?.target === i;
    this.glow.opacity = 0.65 + Math.sin(this.clock * 15) * 0.21;
    this.animateRopes(game, dt);
    this.sparks = this.sparks.filter(spark => {
      spark.life -= dt;
      if (spark.life <= 0) {
        this.removeSpark(spark);
        return false;
      }
      spark.velocity.y -= dt * 4.1;
      spark.mesh.position.addScaledVector(spark.velocity, dt);
      spark.mesh.rotation.x += dt * 5;
      spark.mesh.material.opacity = Math.min(1, spark.life * 4);
      return true;
    });
    this.gl.render(this.scene, this.camera);
  }
}

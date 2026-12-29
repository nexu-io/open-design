import * as THREE from '../vendor/three.module.min.js';
import { CLOTH, COLORS, POCKETS, TABLE } from './config.js';

const { halfX, halfZ, radius } = TABLE;

function texture(width, height, paint) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  paint(canvas.getContext('2d'), width, height);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

function noise(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function feltTexture() {
  return texture(512, 256, (ctx, w, h) => {
    const random = noise(5);
    ctx.fillStyle = CLOTH;
    ctx.fillRect(0, 0, w, h);
    const light = ctx.createRadialGradient(w * .46, h * .40, 15, w * .47, h * .45, w * .58);
    light.addColorStop(0, '#7bd3a84d');
    light.addColorStop(.55, '#205c4b00');
    light.addColorStop(1, '#001b2090');
    ctx.fillStyle = light;
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 27000; i++) {
      ctx.fillStyle = i % 2 ? '#d5f6b226' : '#07191630';
      ctx.fillRect(random() * w, random() * h, 1 + random() * 2, .7);
    }
  });
}

function woodTexture() {
  return texture(512, 128, (ctx, w, h) => {
    const random = noise(14);
    ctx.fillStyle = '#70432c';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 430; i++) {
      const y = random() * h;
      const wave = 1 + random() * 4;
      ctx.strokeStyle = i % 2 ? '#ffc58a19' : '#24131440';
      ctx.lineWidth = .45 + random() * 1.9;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.bezierCurveTo(w * .42, y - wave, w * .62, y + wave * 2, w, y + wave);
      ctx.stroke();
    }
  });
}

function ballTexture(id) {
  return texture(256, 128, (ctx, w, h) => {
    ctx.fillStyle = id > 8 ? COLORS[0] : COLORS[id];
    ctx.fillRect(0, 0, w, h);
    if (id > 8) {
      ctx.fillStyle = COLORS[id];
      ctx.fillRect(0, 35, w, 58);
    }
    if (!id) return;
    for (const x of [64, 192]) {
      ctx.fillStyle = '#fff3d9';
      ctx.beginPath();
      ctx.ellipse(x, 64, 15, 15, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#242727';
      ctx.font = 'bold 20px system-ui';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(id, x, 65);
    }
  });
}

function roundBoxShape(x, z, r) {
  const s = new THREE.Shape();
  s.moveTo(-x + r, -z);
  s.lineTo(x - r, -z);
  s.quadraticCurveTo(x, -z, x, -z + r);
  s.lineTo(x, z - r);
  s.quadraticCurveTo(x, z, x - r, z);
  s.lineTo(-x + r, z);
  s.quadraticCurveTo(-x, z, -x, z - r);
  s.lineTo(-x, -z + r);
  s.quadraticCurveTo(-x, -z, -x + r, -z);
  return s;
}

const phong = (color, shininess = 30, map = null, specular = 0x343832) =>
  new THREE.MeshPhongMaterial({ color, map, shininess, specular });

function cutout(x, z, r, holeSize) {
  const shape = roundBoxShape(x, z, r);
  for (const hole of POCKETS) {
    const path = new THREE.Path();
    path.absarc(hole.x, -hole.z, holeSize, 0, Math.PI * 2, true);
    shape.holes.push(path);
  }
  return shape;
}

function slab(parent, material, x, z, y, depth, bevel, hole = .48) {
  const shape = cutout(x, z, .29, hole);
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, curveSegments: 16,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = y;
  parent.add(mesh);
}

function disc(parent, hole, size, y, material) {
  const mesh = new THREE.Mesh(new THREE.CircleGeometry(size, 36), material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(hole.x, y, hole.z);
  parent.add(mesh);
}

function buildTable(scene) {
  const table = new THREE.Group();
  scene.add(table);
  const darkWood = phong(0x3c211a, 55);
  const walnut = phong(0xbc805a, 65, woodTexture(), 0xa68c71);
  const brass = phong(0xb68b4e, 105, null, 0xffdf9e);
  const rubber = phong(0x176853, 26);
  const rim = phong(0x2b231e, 84, null, 0x82654d);
  const sockets = new THREE.MeshBasicMaterial({ color: 0x090e0d });
  slab(table, darkWood, 6.12, 3.33, -.78, .30, .12);
  slab(table, walnut, 6.23, 3.43, -.53, .28, .10);
  slab(table, brass, 6.26, 3.46, -.237, .025, .017);
  slab(table, darkWood, 6.27, 3.47, -.19, .19, .075);
  slab(table, walnut, 6.24, 3.44, .05, .113, .06);
  const felt = new THREE.ShapeGeometry(cutout(5.83, 3.04, .035, .407), 22);
  const uv = felt.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) + 5.83) / 11.66, (uv.getY(i) + 3.04) / 6.08);
  const surface = new THREE.Mesh(felt, phong(0xffffff, 9, feltTexture(), 0x123429));
  surface.rotation.x = -Math.PI / 2;
  table.add(surface);

  const sightGeo = new THREE.BoxGeometry(.083, .023, .083);
  function sight(x, z) {
    const marker = new THREE.Mesh(sightGeo, brass);
    marker.rotation.y = Math.PI / 4;
    marker.position.set(x, .231, z);
    table.add(marker);
  }

  function cushion(x, z, length, rotation) {
    const s = new THREE.Shape([
      new THREE.Vector2(-length / 2, .19), new THREE.Vector2(-length / 2 + .17, 0),
      new THREE.Vector2(length / 2 - .17, 0), new THREE.Vector2(length / 2, .19),
    ]);
    const mesh = new THREE.Mesh(new THREE.ExtrudeGeometry(s, {
      depth: .155, bevelEnabled: true, bevelSize: .025, bevelThickness: .025, bevelSegments: 2,
    }), rubber);
    mesh.rotation.order = 'YXZ';
    mesh.rotation.set(-Math.PI / 2, rotation, 0);
    mesh.position.set(x, .035, z);
    table.add(mesh);
  }

  for (const side of [-1, 1]) {
    for (const x of [-2.8, 2.8]) cushion(x, side * halfZ, 4.78, side === 1 ? Math.PI : 0);
    cushion(side * halfX, 0, 4.83, side * -Math.PI / 2);
    for (const x of [-4.2, -2.8, -1.4, 1.4, 2.8, 4.2]) sight(x, side * 3.20);
    for (const z of [-1.4, 0, 1.4]) sight(side * 6.03, z);
  }

  for (const hole of POCKETS) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(hole.x ? .454 : .427, .062, 10, 40), rim);
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(hole.x, .036, hole.z);
    table.add(ring);
    disc(table, hole, .455, -.086, sockets);
  }

  for (const x of [-2.8, 2.8]) {
    disc(table, { x, z: 0 }, .031, .004, new THREE.MeshBasicMaterial({ color: 0x89b593 }));
  }
}

export class PoolRenderer {
  constructor(canvas, effects) {
    this.canvas = canvas;
    this.effects = effects;
    this.webgl = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'low-power' });
    this.webgl.outputColorSpace = THREE.SRGBColorSpace;
    this.webgl.toneMapping = THREE.ACESFilmicToneMapping;
    this.webgl.toneMappingExposure = 1.18;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0e211d);
    new THREE.TextureLoader().load('./assets/bg.jpg', map => {
      map.colorSpace = THREE.SRGBColorSpace;
      this.background = map;
      this.scene.background = map;
      this.coverBackground();
    });
    this.camera = new THREE.OrthographicCamera(-8, 8, 4, -4, .1, 80);
    this.scene.add(new THREE.HemisphereLight(0xffe2af, 0x537d7b, 2.11));
    const lamp = new THREE.DirectionalLight(0xffe7bf, 2.4);
    lamp.position.set(-3, 8, 3);
    this.scene.add(lamp);
    const fill = new THREE.DirectionalLight(0x7dcde3, .72);
    fill.position.set(5, 3, -5);
    this.scene.add(fill);

    this.shadowMap = texture(128, 128, (ctx, w, h) => {
      const gradient = ctx.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, w / 2);
      gradient.addColorStop(0, '#020807e8');
      gradient.addColorStop(.45, '#0509059b');
      gradient.addColorStop(1, '#05090500');
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, w, h);
    });
    const soft = this.shadowPlane(17, 11, .84);
    soft.position.set(0, -.88, .45);
    buildTable(this.scene);

    this.ballGeometry = new THREE.SphereGeometry(radius, 26, 18);
    this.ballMaterials = COLORS.map((_, id) => phong(0xffffff, 138, ballTexture(id), 0xd4d4bf));
    this.balls = new Map();
    this.rollAxis = new THREE.Vector3();
    this.serial = -1;
    this.particles = [];
    this.particleGeometry = new THREE.SphereGeometry(.034, 6, 4);
    this.goldSpark = new THREE.MeshBasicMaterial({ color: 0xffcb72 });
    this.greenSpark = new THREE.MeshBasicMaterial({ color: 0xb5f9ce });
    this.cue = this.buildCue();
    this.guides = new THREE.Group();
    this.scene.add(this.guides);
    this.lines = [0xfff2b8, 0xb2eccf].map(color => {
      const line = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineDashedMaterial({
        color, dashSize: .12, gapSize: .09, transparent: true, opacity: .82, depthWrite: false,
      }));
      this.guides.add(line);
      return line;
    });
    this.contact = new THREE.Mesh(new THREE.RingGeometry(radius - .019, radius, 28),
      new THREE.MeshBasicMaterial({ color: 0xf5d898, transparent: true, opacity: .72, side: THREE.DoubleSide }));
    this.contact.rotation.x = -Math.PI / 2;
    this.guides.add(this.contact);
    this.ray = new THREE.Raycaster();
    this.plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -radius);
    this.pointer = new THREE.Vector2();
    this.hit = new THREE.Vector3();
    this.motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    this.time = 0;
    this.shake = 0;
    this.shownPower = 0;
    this.aim = NaN;
    this.resize();
  }

  shadowPlane(w, h, opacity) {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({
      map: this.shadowMap, transparent: true, depthWrite: false, opacity,
    }));
    mesh.rotation.x = -Math.PI / 2;
    this.scene.add(mesh);
    return mesh;
  }

  buildCue() {
    const cue = new THREE.Group();
    function section(start, end, thin, thick, color) {
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(thick, thin, end - start, 14), phong(color, 85));
      mesh.rotation.z = Math.PI / 2;
      mesh.position.x = -(start + end) / 2;
      cue.add(mesh);
    }
    section(0, .062, .042, .043, 0x6c9ea4);
    section(.062, .133, .043, .044, 0xf5deb3);
    section(.133, 1.63, .044, .074, 0xe0ab70);
    section(1.63, 1.73, .074, .076, 0xc0934f);
    section(1.73, 2.85, .076, .101, 0x432822);
    section(2.85, 2.94, .101, .105, 0xc0934f);
    section(2.94, 3.02, .105, .105, 0x253631);
    this.scene.add(cue);
    return cue;
  }

  coverBackground() {
    if (!this.background) return;
    const aspect = this.width / this.height, imageAspect = this.background.image.width / this.background.image.height;
    const x = Math.min(1, aspect / imageAspect), y = Math.min(1, imageAspect / aspect);
    this.background.repeat.set(x, y);
    this.background.offset.set((1 - x) / 2, (1 - y) * .52);
  }

  resize() {
    this.width = Math.max(1, this.canvas.clientWidth);
    this.height = Math.max(1, this.canvas.clientHeight);
    this.webgl.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    this.webgl.setSize(this.width, this.height, false);
    this.coverBackground();
  }

  view(title) {
    const { width, height, camera } = this;
    const portrait = width / height < 1.12;
    const scale = title && !portrait ? Math.min(width * .66 / 13.6, height * .83 / 6.8)
      : Math.min(width * (portrait ? .97 : .88) / 13.6, height * (portrait ? .73 : .76) / 6.8);
    const x = title && !portrait ? width * .205 / scale : 0;
    const y = title && portrait ? -height * .14 / scale : title ? -height * .025 / scale : .14;
    const dx = this.shake * Math.sin(this.time * 84), dy = this.shake * Math.cos(this.time * 67);
    camera.left = -width / (2 * scale) - x + dx;
    camera.right = width / (2 * scale) - x + dx;
    camera.top = height / (2 * scale) - y + dy;
    camera.bottom = -height / (2 * scale) - y + dy;
    const drift = title && !this.motion.matches ? Math.sin(this.time * .45) * .24 : 0;
    camera.position.set(title ? 2.35 + drift : .35, title ? 10.9 : 14, title ? 9.7 : 8.5);
    camera.lookAt(0, -.18, 0);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }

  worldPoint(clientX, clientY) {
    const bounds = this.canvas.getBoundingClientRect();
    this.pointer.set((clientX - bounds.left) * 2 / bounds.width - 1, 1 - (clientY - bounds.top) * 2 / bounds.height);
    this.ray.setFromCamera(this.pointer, this.camera);
    return this.ray.ray.intersectPlane(this.plane, this.hit);
  }

  reset(game) {
    for (const { mesh, shadow } of this.balls.values()) {
      mesh.removeFromParent();
      shadow.removeFromParent();
      shadow.geometry.dispose();
      shadow.material.dispose();
    }
    for (const effect of this.particles) effect.mesh.removeFromParent();
    this.particles.length = 0;
    this.balls.clear();
    this.effects.replaceChildren();
    this.serial = game.serial;
    this.aim = NaN;
    this.shake = 0;
    this.shownPower = 0;

    for (const ball of game.balls) {
      const mesh = new THREE.Mesh(this.ballGeometry, this.ballMaterials[ball.id]);
      mesh.rotation.x = 1.02;
      mesh.rotation.y = (ball.id % 4 - 1.5) * .15;
      this.scene.add(mesh);
      const shadow = this.shadowPlane(.74, .54, .78);
      this.balls.set(ball.id, { mesh, shadow, x: ball.x, z: ball.z, sink: null, wasActive: true });
    }
  }

  setLine(line, points) {
    line.geometry.dispose();
    line.geometry = new THREE.BufferGeometry().setFromPoints(points.map(p => new THREE.Vector3(p.x, .035, p.z)));
    line.computeLineDistances();
    line.visible = points.length > 1;
  }

  renderGuide(game) {
    const { first, path, contact } = game.guide();
    this.setLine(this.lines[0], [game.cue, first]);
    this.setLine(this.lines[1], path);
    this.contact.visible = !!contact;
    if (contact) this.contact.position.set(contact.x, .043, contact.z);
    this.aim = game.angle;
  }

  event(event) {
    if (event.type === 'strike' || event.type === 'clack') {
      if (!this.motion.matches) this.shake = Math.max(this.shake, event.type === 'strike' ? .019 * event.strength : .003 * event.strength);
      return;
    }
    if (event.type !== 'pocket' && event.type !== 'scratch') return;
    const record = this.balls.get(event.id);
    if (record) record.sink = { x: event.x, z: event.z, time: 0 };
    const point = new THREE.Vector3(event.x, radius * 2, event.z).project(this.camera);
    const label = document.createElement('span');
    label.className = 'popup';
    label.classList.toggle('scratch', event.type === 'scratch');
    label.textContent = event.points ? `+${event.points} · ${event.label}` : event.label;
    label.style.left = `${Math.max(12, Math.min(88, (point.x + 1) * 50))}%`;
    label.style.top = `${(1 - point.y) * 50}%`;
    label.addEventListener('animationend', () => label.remove(), { once: true });
    this.effects.append(label);
    if (this.motion.matches) return;
    for (let i = 0; i < (event.points ? 18 : 7); i++) {
      const mesh = new THREE.Mesh(this.particleGeometry, i % 3 ? this.goldSpark : this.greenSpark);
      const angle = Math.random() * Math.PI * 2;
      const speed = .34 + Math.random() * 1.9;
      mesh.position.set(event.x, .12, event.z);
      this.scene.add(mesh);
      this.particles.push({ mesh, vx: Math.cos(angle) * speed, vz: Math.sin(angle) * speed, vy: 1.5 + Math.random() * 2, life: .45 + Math.random() * .4 });
    }
    this.shake = .048;
  }

  render(game, dt) {
    this.time += dt;
    if (game.serial !== this.serial) this.reset(game);
    const title = game.phase === 'title';
    const animate = game.phase !== 'paused' ? dt : 0;
    this.view(title);
    this.shake *= Math.exp(-animate * 18);
    const transfer = game.strike;
    const target = transfer ? transfer.power * (1 - transfer.time / transfer.duration) ** 2 : game.power;
    this.shownPower += (target - this.shownPower) * (1 - Math.exp(-animate * (transfer ? 65 : 24)));
    const showCue = title || game.canAim || !!transfer;
    this.cue.visible = showCue && game.cue.active;
    this.cue.rotation.y = -game.angle;
    const pull = radius + .12 + 1.28 * this.shownPower + (title && !this.motion.matches ? Math.sin(this.time * 2) * .08 : 0);
    this.cue.position.set(game.cue.x - Math.cos(game.angle) * pull, radius + .015, game.cue.z - Math.sin(game.angle) * pull);
    const idle = game.canAim || title;
    this.guides.visible = idle;
    if (idle && this.aim !== game.angle) this.renderGuide(game);
    if (!idle) this.aim = NaN;

    for (const ball of game.balls) {
      const item = this.balls.get(ball.id);
      const { mesh, shadow, sink } = item;
      const dx = ball.x - item.x, dz = ball.z - item.z;
      const distance = Math.hypot(dx, dz);
      if (distance > .00001 && distance < 1 && item.wasActive) {
        this.rollAxis.set(dz / distance, 0, -dx / distance);
        mesh.rotateOnWorldAxis(this.rollAxis, distance / radius);
      }
      if (ball.active) {
        mesh.position.set(ball.x, radius, ball.z);
        mesh.scale.setScalar(1);
        item.sink = null;
      } else if (sink) {
        sink.time += animate;
        const t = Math.min(1, sink.time * 4.8);
        mesh.position.set(ball.x + (sink.x - ball.x) * t, radius - t * .45, ball.z + (sink.z - ball.z) * t);
        mesh.scale.setScalar(1 - t * .52);
      }
      mesh.visible = ball.active || !!sink && sink.time < .22;
      shadow.visible = ball.active;
      shadow.position.set(ball.x + .065, .012, ball.z + .045);
      item.x = ball.x;
      item.z = ball.z;
      item.wasActive = ball.active;
    }

    this.particles = this.particles.filter(p => {
      p.life -= animate;
      p.mesh.position.x += p.vx * animate;
      p.mesh.position.z += p.vz * animate;
      p.mesh.position.y += p.vy * animate;
      p.vy -= animate * 5;
      p.mesh.scale.setScalar(Math.max(.01, Math.min(1, p.life * 4)));
      if (p.life <= 0) p.mesh.removeFromParent();
      return p.life > 0;
    });
    this.webgl.render(this.scene, this.camera);
  }
}

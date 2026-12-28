import * as THREE from '../vendor/three.module.min.js';
import { GRID_SIZE, PALETTE, PHASES, clamp } from './config.js';

const width = GRID_SIZE + 1;
const smooth = value => { const t = clamp(value, 0, 1); return t * t * (3 - 2 * t); };

function texture(image) {
  const map = new THREE.CanvasTexture(image);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

function fallbackArt() {
  const image = document.createElement('canvas');
  image.width = image.height = 500;
  const ctx = image.getContext('2d');
  const ground = ctx.createLinearGradient(20, 0, 500, 500);
  ground.addColorStop(0, '#fff1d4');
  ground.addColorStop(1, '#cbb491');
  ctx.fillStyle = ground;
  ctx.fillRect(0, 0, 500, 500);
  ctx.translate(250, 250);
  for (let ring = 36; ring >= 0; ring -= 1) {
    const radius = 105 + ring * 1.45;
    ctx.beginPath();
    for (let step = 0; step <= 180; step += 1) {
      const a = step / 180 * Math.PI * 2;
      const r = radius + Math.cos(3 * a) * 35;
      ctx.lineTo(Math.cos(a) * r + Math.sin(2 * a) * 32, Math.sin(a) * r);
    }
    ctx.closePath();
    ctx.lineWidth = 3;
    ctx.strokeStyle = `hsl(223 85% ${35 + 26 * Math.sin(ring / 36 * Math.PI)}%)`;
    ctx.stroke();
  }
  return image;
}

function shadowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const shadow = ctx.createRadialGradient(32, 32, 3, 32, 32, 32);
  shadow.addColorStop(0, '#33202999');
  shadow.addColorStop(.6, '#33202955');
  shadow.addColorStop(1, '#33202900');
  ctx.fillStyle = shadow;
  ctx.fillRect(0, 0, 64, 64);
  return texture(canvas);
}

function sculpt(shape, x, y, centerX, centerY, power) {
  const dx = x - centerX;
  const dy = y - centerY;
  const radius = Math.hypot(dx, dy);
  const edge = 1 - Math.max(Math.abs(x), Math.abs(y)) ** 4 * .62;
  const force = power * edge * Math.exp(-radius * radius * 1.2);
  switch (shape) {
    case 'wave': return [x + Math.sin(dy * 4) * force * .35, y, Math.cos(dx * 5 + dy * 2) * force * .8];
    case 'twist': return [x - dy * force, y + dx * force, Math.sin(radius * 5) * force * .7];
    case 'shear': return [x + Math.tanh(dy * 4) * force * .78, y, Math.sin(dy * 5) * force * .62];
    case 'bowl': return [x + dx * force * .6, y + dy * force * .6, -force];
    case 'ridge': return [x, y + Math.sin(dx * 5) * force * .43, Math.cos((dx - dy) * 6) * force * .8];
    default: return [x - dx * force * .72, y - dy * force * .72, force];
  }
}

export class Gallery {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setClearColor(PALETTE.paper, 0);
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(PALETTE.paper);
    this.camera = new THREE.OrthographicCamera(-1.37, 1.37, 1.37, -1.37, .1, 20);
    this.camera.position.z = 5;

    const loader = new THREE.TextureLoader();
    loader.load('./assets/bg.jpg', background => {
      background.colorSpace = THREE.SRGBColorSpace;
      this.scene.background = background;
      this.canvas.parentElement.style.backgroundImage = `url("${this.scene.background.image.src}")`;
    });
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0xd2a48e, 2.1));
    const light = new THREE.DirectionalLight(0xfff3e1, 2.3);
    light.position.set(-2, 3, 4);
    this.scene.add(light);
    const bounce = new THREE.DirectionalLight(0xc0d5ff, .9);
    bounce.position.set(3, -1, 2);
    this.scene.add(bounce);

    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 2.8), new THREE.MeshBasicMaterial({
      map: shadowTexture(), transparent: true, depthWrite: false,
    }));
    shadow.position.set(.14, -.17, -.25);
    this.scene.add(shadow);
    this.board = new THREE.Group();
    this.scene.add(this.board);
    for (const [scale, depth, z, color] of [[2.17, .09, -.13, PALETTE.ink], [2.11, .055, -.073, PALETTE.rim]]) {
      const trim = new THREE.Mesh(new THREE.BoxGeometry(scale, scale, depth), new THREE.MeshStandardMaterial({
        color, roughness: .3, metalness: .2,
      }));
      trim.position.z = z;
      this.board.add(trim);
    }

    this.mesh = new THREE.PlaneGeometry(2, 2, GRID_SIZE, GRID_SIZE);
    this.mesh.attributes.position.setUsage(THREE.DynamicDrawUsage);
    this.surface = new THREE.Mesh(this.mesh, new THREE.MeshPhysicalMaterial({
      map: texture(fallbackArt()), roughness: .72, clearcoat: .42, clearcoatRoughness: .42,
      side: THREE.DoubleSide,
    }));
    this.surface.frustumCulled = false;
    this.board.add(this.surface);
    this.useArt = true;
    loader.load('./assets/specimen.webp', map => {
      map.colorSpace = THREE.SRGBColorSpace;
      map.anisotropy = 4;
      if (this.useArt) this.setTexture(map);
      else map.dispose();
    }, undefined, () => {});

    this.wire = new THREE.BufferGeometry();
    this.edges = [];
    this.wirePoints = new Float32Array(width * width * 3);
    for (let row = 0; row < width; row += 1) {
      for (let col = 0; col < width; col += 1) {
        const index = row * width + col;
        if (col < GRID_SIZE) this.edges.push([index, index + 1]);
        if (row < GRID_SIZE) this.edges.push([index, index + width]);
      }
    }
    const wirePositions = new THREE.BufferAttribute(new Float32Array(this.edges.length * 6), 3);
    this.wire.setAttribute('position', wirePositions.setUsage(THREE.DynamicDrawUsage));
    this.lines = new THREE.LineSegments(this.wire, new THREE.LineBasicMaterial({
      color: PALETTE.red, transparent: true, opacity: .75, depthWrite: false,
    }));
    this.lines.frustumCulled = false;
    this.lines.renderOrder = 1;
    this.board.add(this.lines);

    this.particles = [];
    const fleck = new THREE.OctahedronGeometry(.024);
    this.sparkMaterials = [PALETTE.red, PALETTE.gold, PALETTE.ink, 0xfff5d8].map(color =>
      new THREE.MeshBasicMaterial({ color }));
    for (let i = 0; i < 44; i += 1) {
      const mesh = new THREE.Mesh(fleck, this.sparkMaterials[i % this.sparkMaterials.length]);
      mesh.visible = false;
      this.board.add(mesh);
      this.particles.push({ mesh, life: 0, velocity: new THREE.Vector3() });
    }
    this.shake = 0;
    this.point = new THREE.Vector3();
    this.ray = new THREE.Raycaster();
    this.inverse = new THREE.Matrix4();
    this.plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
    this.clock = 0;
    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.resize();
  }

  resize() {
    const { clientWidth, clientHeight } = this.canvas;
    if (clientWidth && clientHeight) this.renderer.setSize(clientWidth, clientHeight, false);
  }

  setTexture(map) {
    this.surface.material.map.dispose();
    this.surface.material.map = map;
  }

  setImage(image) {
    const square = document.createElement('canvas');
    square.width = square.height = 1024;
    const edge = Math.min(image.naturalWidth, image.naturalHeight);
    const ctx = square.getContext('2d');
    ctx.fillStyle = '#fff4dd';
    ctx.fillRect(0, 0, square.width, square.height);
    ctx.drawImage(image, (image.naturalWidth - edge) / 2, (image.naturalHeight - edge) / 2,
      edge, edge, 0, 0, square.width, square.height);
    this.useArt = false;
    this.setTexture(texture(square));
  }

  pick(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    this.ray.setFromCamera({ x: (clientX - rect.left) / rect.width * 2 - 1,
      y: 1 - (clientY - rect.top) / rect.height * 2 }, this.camera);
    this.inverse.copy(this.board.matrixWorld).invert();
    this.ray.ray.applyMatrix4(this.inverse);
    const point = this.ray.ray.intersectPlane(this.plane, this.point);
    return point && Math.abs(point.x) <= 1 && Math.abs(point.y) <= 1
      ? { x: point.x, z: point.y } : null;
  }

  project(x, z) {
    this.point.set(x, z, 0).applyMatrix4(this.board.matrixWorld).project(this.camera);
    return { x: (this.point.x + 1) * 50, y: (1 - this.point.y) * 50 };
  }

  burst(x, z, strong) {
    if (this.reducedMotion) return;
    this.shake = strong ? .16 : .09;
    const count = strong ? 22 : 10;
    for (const particle of this.particles.filter(p => p.life <= 0).slice(0, count)) {
      const angle = Math.random() * Math.PI * 2;
      const speed = .35 + Math.random() * 1.5;
      particle.mesh.position.set(x, z, .18);
      particle.mesh.visible = true;
      particle.velocity.set(Math.cos(angle) * speed, Math.sin(angle) * speed, .2 + Math.random() * .7);
      particle.life = .42 + Math.random() * .38;
    }
  }

  draw(game, dt) {
    if (game.phase !== 'paused') this.clock += dt;
    const time = this.clock;
    const motion = game.motion;
    const title = game.phase === 'title';
    const bend = PHASES[0].duration;
    const both = bend + PHASES[1].duration;
    const reveal = motion ? smooth((motion.age - both) / PHASES[2].duration) : 0;
    const envelope = motion ? smooth(motion.age / bend) * (1 - reveal ** 3) : 0;
    const preview = title && !this.reducedMotion ? .12 + Math.sin(time * 1.4) * .085 : 0;
    const { x: cx, z: cz } = motion ?? { x: -.2, z: .15 };
    const power = game.stage.power * envelope + preview;
    const surfaceMix = motion ? smooth((motion.age - bend * .54) / (PHASES[1].duration + bend * .46)) : 1;
    const positions = this.mesh.attributes.position;
    const wire = this.wire.attributes.position;
    const wirePoints = this.wirePoints;
    for (let index = 0; index < positions.count; index += 1) {
      const x = index % width / GRID_SIZE * 2 - 1;
      const y = 1 - Math.floor(index / width) / GRID_SIZE * 2;
      const [px, py, pz] = sculpt(game.stage.shape, x, y, cx, cz, power);
      positions.setXYZ(index, x + (px - x) * surfaceMix, y + (py - y) * surfaceMix, pz * surfaceMix);
      wirePoints[index * 3] = px;
      wirePoints[index * 3 + 1] = py;
      wirePoints[index * 3 + 2] = pz + .012 + (1 - surfaceMix) * Math.max(0, -pz);
    }
    this.edges.forEach(([a, b], index) => {
      a *= 3;
      b *= 3;
      wire.setXYZ(index * 2, wirePoints[a], wirePoints[a + 1], wirePoints[a + 2]);
      wire.setXYZ(index * 2 + 1, wirePoints[b], wirePoints[b + 1], wirePoints[b + 2]);
    });
    positions.needsUpdate = wire.needsUpdate = true;
    this.mesh.computeVertexNormals();
    this.lines.material.opacity = motion ? .84 * (1 - reveal) : title ? .60 : .58;
    this.shake = Math.max(0, this.shake - dt);
    this.board.position.x = Math.sin(time * 125) * this.shake * .14;
    this.board.rotation.x = -.08 + (title && !this.reducedMotion ? Math.sin(time * 1.05) * .07 : 0);
    this.board.rotation.y = -.12 + (title && !this.reducedMotion ? Math.sin(time * .8) * .11 : 0);
    this.board.rotation.z = -.065;
    for (const particle of this.particles) {
      if (particle.life <= 0 || dt <= 0) continue;
      particle.life -= dt;
      particle.mesh.visible = particle.life > 0;
      particle.velocity.y -= dt * 2.2;
      particle.mesh.position.addScaledVector(particle.velocity, dt);
      particle.mesh.scale.setScalar(clamp(particle.life * 3, 0, 1));
    }
    // Composite the scene backdrop beneath the transparent WebGL layer.
    const background = this.scene.background;
    this.scene.background = null;
    try {
      this.renderer.render(this.scene, this.camera);
    } finally {
      this.scene.background = background;
    }
  }
}

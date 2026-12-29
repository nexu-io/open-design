import * as THREE from '../vendor/three.module.min.js';
import { COLORS, TUNING } from './config.js';

const TAU = Math.PI * 2;
const UP = new THREE.Vector3(0, 0, 1);
const ink = 0x1a2b3d;

function roundedRect(width, height, radius) {
  const x = width / 2;
  const y = height / 2;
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

function extrude(shape, depth, bevel = 0.04) {
  return new THREE.ExtrudeGeometry(shape, {
    depth, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel,
    bevelSegments: 3, curveSegments: 14, steps: 1,
  });
}

function metal(color, shininess = 70) {
  return new THREE.MeshPhongMaterial({ color, shininess, specular: 0xa9bfd2 });
}

function brushedFinish() {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  const sweep = ctx.createLinearGradient(0, 0, 0, 256);
  const stops = [[0, 196], [0.08, 251], [0.22, 235], [0.46, 187], [0.7, 217], [0.84, 246], [1, 177]];
  for (const [offset, light] of stops) sweep.addColorStop(offset, `rgb(${light}, ${light}, ${light})`);
  ctx.fillStyle = sweep;
  ctx.fillRect(0, 0, 128, 256);
  for (let y = 1; y < 256; y += 2) {
    const light = Math.sin(y * 2.37) > 0 ? 255 : 26;
    const alpha = 0.04 + 0.035 * Math.sin(y * 0.43);
    ctx.fillStyle = `rgba(${light}, ${light}, ${light}, ${alpha})`;
    ctx.fillRect(0, y, 128, 1);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function mesh(parent, geometry, material, x = 0, y = 0, z = 0) {
  const part = new THREE.Mesh(geometry, material);
  part.position.set(x, y, z);
  parent.add(part);
  return part;
}

function textPlate(parent, label, width, x, y, z, color = '#8298ab') {
  const canvas = document.createElement('canvas');
  canvas.width = 384;
  canvas.height = 48;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = color;
  ctx.font = '700 25px system-ui';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.letterSpacing = '4px';
  ctx.fillText(label, 192, 24);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  mesh(parent, new THREE.PlaneGeometry(width, width / 8),
    new THREE.MeshBasicMaterial({ transparent: true, map: texture, depthWrite: false }), x, y, z);
}

function washers(board, hole, materials) {
  const { x, y } = hole;
  mesh(board, new THREE.RingGeometry(0.206, 0.282, 32), materials.rim, x, y, 0.179);
  mesh(board, new THREE.CircleGeometry(0.209, 32), materials.recess, x, y, 0.18);
  mesh(board, new THREE.RingGeometry(0.142, 0.166, 32), materials.thread, x, y, 0.181);
  mesh(board, new THREE.RingGeometry(0.103, 0.116, 32), materials.rim, x, y, 0.182);
  const halo = mesh(board, new THREE.RingGeometry(0.276, 0.309, 32),
    new THREE.MeshBasicMaterial({ color: COLORS.highlight, transparent: true, opacity: 0, depthWrite: false }),
    x, y, 0.185);
  return halo;
}

function makePlate(board, plate, holes, z, finish) {
  const a = holes.get(plate.pins[0]);
  const b = holes.get(plate.pins.at(-1));
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy);
  const thickness = 0.13;
  const width = 0.83 + (plate.id % 3) * 0.035;
  const shape = roundedRect(length + width, width, width * 0.41);
  const positions = plate.pins.map(id => {
    const pin = holes.get(id);
    return (pin.x - a.x) * dx / length + (pin.y - a.y) * dy / length - length / 2;
  });
  for (const x of positions) {
    const opening = new THREE.Path();
    opening.absarc(x, 0, 0.224, 0, TAU, true);
    shape.holes.push(opening);
  }

  const group = new THREE.Group();
  group.position.set((a.x + b.x) / 2, (a.y + b.y) / 2, z);
  group.rotation.z = Math.atan2(dy, dx);
  board.add(group);
  const color = new THREE.Color(COLORS.plates[plate.id % COLORS.plates.length]);
  const surface = metal(color, 105);
  surface.vertexColors = true;
  surface.map = finish;
  const geometry = extrude(shape, thickness);
  const vertices = geometry.attributes.position;
  const uv = geometry.attributes.uv;
  const shade = [];
  for (let i = 0; i < vertices.count; i++) {
    const x = vertices.getX(i);
    const y = vertices.getY(i);
    const value = 0.91 + 0.2 * (y / width + 0.5) + 0.06 * Math.sin(x * 1.6);
    shade.push(value, value, value);
    uv.setXY(i, x / (length + width) + 0.5, y / width + 0.5);
  }
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(shade, 3));
  const face = mesh(group, geometry, [surface, metal(color.clone().multiplyScalar(0.63))]);
  face.castShadow = true;
  face.receiveShadow = true;

  const edge = new THREE.MeshBasicMaterial({ color: color.clone().lerp(new THREE.Color(0xffffff), 0.41) });
  const groove = new THREE.MeshBasicMaterial({ color: color.clone().multiplyScalar(0.51) });
  const zFace = thickness + 0.002;
  for (const x of positions) {
    mesh(group, new THREE.RingGeometry(0.224, 0.254, 36), groove, x, 0, zFace);
    const trim = new THREE.RingGeometry(0.254, 0.267, 36, 1, 0.15, Math.PI * 1.16);
    mesh(group, trim, edge, x, 0, zFace + 0.002);
  }
  mesh(group, new THREE.PlaneGeometry(length - 0.12, 0.018), edge, 0, width * 0.387, zFace);
  mesh(group, new THREE.PlaneGeometry(length - 0.12, 0.019), groove, 0, -width * 0.382, zFace);
  for (let i = 0; i < 3; i++) {
    const stamp = mesh(group, new THREE.PlaneGeometry(0.038, 0.125), groove,
      -length / 2 + 0.44 + i * 0.075, -0.06, zFace);
    stamp.rotation.z = -0.34;
  }
  return { group, color, baseZ: z, baseAngle: group.rotation.z, wobble: 0 };
}

function makeBolt(board, color) {
  const group = new THREE.Group();
  board.add(group);
  const head = new THREE.Group();
  group.add(head);
  const steel = new THREE.Color(color);
  const bright = metal(steel, 115);
  const dark = metal(steel.clone().multiplyScalar(0.48));
  const cylinder = (top, bottom, height, segments, material, z) => {
    const part = mesh(head, new THREE.CylinderGeometry(top, bottom, height, segments), material, 0, 0, z);
    part.rotation.x = Math.PI / 2;
    part.castShadow = true;
  };
  cylinder(0.12, 0.12, 0.36, 18, dark, -0.162);
  for (let i = 0; i < 4; i++) {
    mesh(head, new THREE.TorusGeometry(0.12, 0.013, 5, 18), bright, 0, 0, -0.12 - i * 0.055);
  }
  cylinder(0.258, 0.267, 0.056, 36, dark, -0.017);
  const hex = new THREE.Shape();
  for (let i = 0; i < 6; i++) {
    const angle = i * TAU / 6;
    hex[i ? 'lineTo' : 'moveTo'](Math.cos(angle) * 0.226, Math.sin(angle) * 0.226);
  }
  hex.closePath();
  const socket = new THREE.Path();
  for (let i = 0; i < 12; i++) {
    const angle = -i * TAU / 12;
    const radius = i % 2 ? 0.083 : 0.128;
    socket[i ? 'lineTo' : 'moveTo'](Math.cos(angle) * radius, Math.sin(angle) * radius);
  }
  socket.closePath();
  hex.holes.push(socket);
  const cap = mesh(head, extrude(hex, 0.092, 0.025), [bright, dark]);
  cap.castShadow = true;
  mesh(head, new THREE.CircleGeometry(0.15, 24),
    new THREE.MeshBasicMaterial({ color: steel.clone().multiplyScalar(0.18) }), 0, 0, 0.013);
  mesh(head, new THREE.RingGeometry(0.19, 0.204, 36, 1, 0.22, Math.PI * 1.16),
    new THREE.MeshBasicMaterial({ color: steel.clone().lerp(new THREE.Color(0xffffff), 0.57) }), 0, 0, 0.095);
  const halo = mesh(group, new THREE.RingGeometry(0.33, 0.365, 40),
    new THREE.MeshBasicMaterial({ color: COLORS.highlight, transparent: true, opacity: 0, depthWrite: false }),
    0, 0, -0.045);
  return { group, head, halo, lift: 0, transfer: null };
}

function releaseResources(group) {
  const resources = new Set();
  group.traverse(object => {
    if (object.geometry) resources.add(object.geometry);
    if (!object.material) return;
    for (const material of [object.material].flat()) {
      if (material.map) resources.add(material.map);
      resources.add(material);
    }
  });
  for (const resource of resources) resource.dispose();
  group.removeFromParent();
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.engine = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.engine.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.engine.shadowMap.enabled = true;
    this.engine.shadowMap.type = THREE.PCFSoftShadowMap;
    this.engine.outputColorSpace = THREE.SRGBColorSpace;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xdbdee5);
    // Resolve against the standalone document so the game also works from a nested mount.
    new THREE.TextureLoader().load('./assets/bg.jpg', texture => {
      texture.colorSpace = THREE.SRGBColorSpace;
      this.scene.background = texture;
      this.cropBackground();
    });
    this.camera = new THREE.OrthographicCamera(-3, 3, 6, -6, 0.1, 100);
    this.camera.position.set(0.38, 1.0, 15);
    this.camera.lookAt(0, -0.34, 0);
    this.scene.add(new THREE.HemisphereLight(0xf5f8ff, 0x7d8fac, 1.68));
    const key = new THREE.DirectionalLight(0xfff0dd, 2.35);
    key.position.set(-3.6, 6.8, 9);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    Object.assign(key.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5, near: 0.5, far: 24 });
    key.shadow.bias = -0.00035;
    key.shadow.normalBias = 0.018;
    this.scene.add(key);
    const fill = new THREE.DirectionalLight(0xa7d6ff, 0.9);
    fill.position.set(4, -2, 5);
    this.scene.add(fill);
    this.scene.add(new THREE.AmbientLight(0xd3e1f2, 0.28));

    this.clock = 0;
    this.shake = 0;
    this.focusHole = null;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
  }

  resize() {
    const width = this.canvas.clientWidth || 1;
    const height = this.canvas.clientHeight || 1;
    const ratio = width / height;
    const halfWidth = Math.max(3.19, 5.72 * ratio);
    const halfHeight = halfWidth / ratio;
    Object.assign(this.camera, { left: -halfWidth, right: halfWidth, top: halfHeight, bottom: -halfHeight });
    this.camera.updateProjectionMatrix();
    this.engine.setSize(width, height, false);
    this.cropBackground();
  }

  cropBackground() {
    const texture = this.scene.background;
    if (!texture.isTexture) return;
    const ratio = (this.canvas.clientWidth || 1) / (this.canvas.clientHeight || 1);
    const scale = ratio / (texture.image.width / texture.image.height);
    texture.repeat.set(Math.min(scale, 1), Math.min(1 / scale, 1));
    texture.offset.set((1 - texture.repeat.x) / 2, (1 - texture.repeat.y) / 2);
  }

  load(game) {
    if (this.board) releaseResources(this.board);
    const board = this.board = new THREE.Group();
    this.scene.add(board);
    this.shake = 0;
    this.focusHole = null;
    this.dust = [];
    this.sparks = new THREE.InstancedMesh(new THREE.BoxGeometry(0.052, 0.035, 0.039),
      new THREE.MeshBasicMaterial(), 160);
    this.sparks.count = 0;
    this.sparks.frustumCulled = false;
    board.add(this.sparks);
    this.dummy = new THREE.Object3D();
    const base = mesh(board, extrude(roundedRect(5.26, 6.56, 0.36), 0.21), metal(0x253d54), 0, -0.49, -0.35);
    base.castShadow = true;
    const shadowCanvas = document.createElement('canvas');
    shadowCanvas.width = shadowCanvas.height = 128;
    const ctx = shadowCanvas.getContext('2d');
    const shadow = ctx.createRadialGradient(64, 64, 12, 64, 64, 64);
    shadow.addColorStop(0, 'rgba(19,32,48,0.75)');
    shadow.addColorStop(0.62, 'rgba(19,32,48,0.30)');
    shadow.addColorStop(1, 'rgba(19,32,48,0)');
    ctx.fillStyle = shadow;
    ctx.fillRect(0, 0, 128, 128);
    mesh(board, new THREE.PlaneGeometry(7.2, 8.7), new THREE.MeshBasicMaterial({
      map: new THREE.CanvasTexture(shadowCanvas), transparent: true, depthWrite: false,
    }), 0.1, -0.72, -0.5);
    mesh(board, extrude(roundedRect(5.2, 6.5, 0.34), 0.11), metal(0x526b81), 0, -0.43, -0.146);
    const deck = mesh(board, extrude(roundedRect(4.99, 6.32, 0.28), 0.124, 0.025),
      metal(ink, 42), 0, -0.43);
    deck.receiveShadow = true;
    mesh(board, extrude(roundedRect(4.63, 0.81, 0.24), 0.021, 0.021),
      metal(0x293f56), 0, -3.18, 0.125).receiveShadow = true;

    const materials = { rim: metal(0x65849a), recess: metal(0x111b28), thread: metal(0x314357) };
    this.holes = new Map(game.layout.holes.map(hole => [hole.id, washers(board, hole, materials)]));
    const etch = new THREE.MeshBasicMaterial({ color: 0x476071 });
    const fastener = metal(0x71899d);
    for (const x of [-2.24, 2.24]) {
      for (const y of [-3.31, 2.43]) {
        mesh(board, new THREE.CircleGeometry(0.069, 6), fastener, x, y, 0.151);
        mesh(board, new THREE.PlaneGeometry(0.075, 0.014), etch, x, y, 0.152).rotation.z = 0.64;
      }
      for (let i = 0; i < 17; i++) {
        const y = -2.52 + i * 0.285;
        mesh(board, new THREE.PlaneGeometry(i % 4 === 0 ? 0.105 : 0.052, 0.012), etch, x, y, 0.15);
      }
    }
    textPlate(board, 'PRECISION SERIES  /  ' + String(game.level + 1).padStart(2, '0'), 2.09, 0, 2.65, 0.151);
    textPlate(board, 'PARK', 0.96, -1.92, -3.18, 0.171);
    const finish = brushedFinish();
    this.plates = game.plates.map(plate => makePlate(board, plate, game.holes, 0.185 + plate.id * 0.218, finish));
    this.bolts = game.bolts.map(bolt => makeBolt(board, bolt.color));
    this.update(game, 0);
  }

  boltHeight(game, id) {
    let z = 0.205;
    for (const plate of game.plates) {
      if (!plate.released && plate.pins.includes(id)) z = this.plates[plate.id].baseZ + 0.18;
    }
    return z;
  }

  project(x, y, z) {
    this.board.updateMatrixWorld(true);
    const point = new THREE.Vector3(x, y, z).applyMatrix4(this.board.matrixWorld).project(this.camera);
    return { x: (point.x + 1) * this.canvas.clientWidth / 2, y: (1 - point.y) * this.canvas.clientHeight / 2 };
  }

  pick(game, x, y) {
    let nearest = null;
    let distance = 0;
    for (const hole of game.layout.holes) {
      const bolt = game.boltAt(hole.id);
      const part = bolt && this.bolts[bolt.id];
      const center = part && !part.transfer ? this.project(hole.x, hole.y, part.group.position.z + 0.1)
        : this.project(hole.x, hole.y, this.boltHeight(game, hole.id));
      const delta = Math.hypot(x - center.x, y - center.y);
      const radius = Math.max(18, this.canvas.clientWidth / (this.camera.right - this.camera.left) * 0.36);
      if (delta > radius || (nearest !== null && delta >= distance)) continue;
      nearest = hole.id;
      distance = delta;
    }
    return nearest;
  }

  burst(x, y, z, color, amount) {
    for (let i = 0; i < amount && this.dust.length < 160; i++) {
      const angle = Math.random() * TAU;
      const speed = 0.7 + Math.random() * 3.0;
      const life = 0.27 + Math.random() * 0.48;
      this.dust.push({ x, y, z, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed + 1.8,
        vz: Math.random() * 3, life, fullLife: life, color });
    }
  }

  react(event, game) {
    if (event.type === 'place') {
      const view = this.bolts[event.bolt.id];
      const end = game.holes.get(event.to);
      view.transfer = { from: view.group.position.clone(), time: 0 };
      this.burst(end.x, end.y, this.boltHeight(game, event.to) + 0.11, event.bolt.color, 9);
      for (const plate of game.plates) {
        if (!plate.released && plate.pins.includes(event.from)) this.plates[plate.id].wobble = 1;
      }
    }
    if (event.type !== 'drop') return;
    this.shake = Math.min(0.24, 0.085 + event.plates.length * 0.033);
    for (const plate of event.plates) {
      const view = this.plates[plate.id];
      view.fall = { time: 0, angle: view.group.rotation.z, direction: plate.id % 2 ? 1 : -1 };
      const { x, y, z } = view.group.position;
      this.burst(x, y, z + 0.2, view.color, 22);
    }
  }

  update(game, dt) {
    if (game.phase !== 'paused') this.clock += dt;
    const step = game.phase === 'paused' ? 0 : dt;
    const idle = game.phase === 'title' && !this.reduced;
    this.shake = Math.max(0, this.shake - step * 0.85);
    const shake = this.reduced ? 0 : this.shake;
    this.board.position.x = Math.sin(this.clock * 105) * shake * 0.43;
    this.board.position.y = Math.cos(this.clock * 82) * shake * 0.35;
    this.board.rotation.z = idle ? Math.sin(this.clock * 0.9) * 0.014 : 0;
    this.board.rotation.y = idle ? Math.sin(this.clock * 0.68) * 0.08 : 0;

    for (const [id, halo] of this.holes) {
      const target = game.phase === 'playing' && game.selected !== null && !game.boltAt(id);
      const focus = game.phase === 'playing' && this.focusHole === id;
      halo.position.z = this.boltHeight(game, id) + 0.006;
      halo.material.opacity = focus ? 1 : target ? 0.66 + 0.22 * Math.sin(this.clock * 6) : 0;
    }
    for (const bolt of game.bolts) {
      const part = this.bolts[bolt.id];
      const { x, y } = game.holes.get(bolt.hole);
      const held = game.selected === bolt.hole;
      const z = this.boltHeight(game, bolt.hole);
      part.lift += ((held ? 1 : 0) - part.lift) * Math.min(1, step * 17);
      const idleLift = idle ? Math.max(0, Math.sin(this.clock * 1.15 + bolt.id * 1.9)) ** 7 * 0.11 : 0;
      part.group.position.set(x, y, z + part.lift * 0.58 + idleLift);
      part.head.rotation.z = bolt.id * 0.56 + part.lift * 2.7;
      part.halo.material.opacity = held ? 0.92 : 0;
      if (part.transfer) {
        const transfer = part.transfer;
        transfer.time += step;
        const t = Math.min(1, transfer.time / 0.23);
        const smooth = t * t * (3 - 2 * t);
        const rise = Math.sin(t * Math.PI) * 0.62;
        part.group.position.lerpVectors(transfer.from, new THREE.Vector3(x, y, z), smooth);
        part.group.position.z += rise;
        part.head.rotation.z += (1 - t) * 4;
        part.lift = 0;
        if (t === 1) part.transfer = null;
      }
    }

    for (const view of this.plates) {
      if (view.fall) {
        const fall = view.fall;
        if (!view.group.visible) continue;
        fall.time += step;
        const lift = Math.min(1, fall.time / 0.15);
        const time = Math.max(0, fall.time - 0.1);
        view.group.position.z = view.baseZ + lift * 0.72 + time * 1.5;
        view.group.position.y -= time * TUNING.gravity * step;
        view.group.position.x += fall.direction * step * (0.4 + time * 1.3);
        view.group.rotation.z = fall.angle + fall.direction * time * 3.5;
        view.group.rotation.x = time * 2.3;
        if (fall.time > 1.05) view.group.visible = false;
      } else if (view.wobble > 0) {
        view.wobble = Math.max(0, view.wobble - step * 4);
        view.group.position.z = view.baseZ + Math.sin(view.wobble * TAU * 2) * view.wobble * 0.044;
      }
    }

    this.dust = this.dust.filter(particle => (particle.life -= step) > 0);
    for (const [index, particle] of this.dust.entries()) {
      particle.vy -= step * 9;
      particle.x += particle.vx * step;
      particle.y += particle.vy * step;
      particle.z += particle.vz * step;
      this.dummy.position.set(particle.x, particle.y, particle.z);
      this.dummy.quaternion.setFromAxisAngle(UP, index + particle.life * 8);
      this.dummy.scale.setScalar(particle.life / particle.fullLife);
      this.dummy.updateMatrix();
      this.sparks.setMatrixAt(index, this.dummy.matrix);
      this.sparks.setColorAt(index, new THREE.Color(particle.color));
    }
    this.sparks.count = this.dust.length;
    this.sparks.instanceMatrix.needsUpdate = true;
    if (this.sparks.instanceColor) this.sparks.instanceColor.needsUpdate = true;
    this.engine.render(this.scene, this.camera);
  }
}

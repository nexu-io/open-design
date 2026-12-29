import * as THREE from '../vendor/three.module.min.js';
import { FIELD, PALETTE, TIMING, berthX, laneX } from './config.js';

const CREAM = 0xfff2d8;
const INK = 0x174855;
const queueX = index => (index - 3) * 1.22;
const yardZ = row => FIELD.front + row * FIELD.rowGap;
const materials = new Map();
const symbols = new Map();
const sphere = new THREE.SphereGeometry(1, 16, 11);
const cube = new THREE.BoxGeometry(1, 1, 1);
const cylinder = new THREE.CylinderGeometry(1, 1, 1, 18);
const torus = new THREE.TorusGeometry(1, .2, 8, 24);
const plane = new THREE.PlaneGeometry(1, 1);
const foamGeometry = new THREE.RingGeometry(.8, 1, 36);
const sparkGeometry = new THREE.IcosahedronGeometry(1, 0);
const bezier = new THREE.Vector3();

function paint(color) {
  if (!materials.has(color)) materials.set(color, new THREE.MeshPhongMaterial({ color, shininess: 45, specular: 0x4b4b4b }));
  return materials.get(color);
}

function mesh(parent, geometry, material, position, scale) {
  const model = new THREE.Mesh(geometry, material);
  model.position.set(...position);
  if (scale) model.scale.set(...scale);
  parent.add(model);
  return model;
}

const ellipsoid = (parent, color, position, scale) => mesh(parent, sphere, paint(color), position, scale);
const box = (parent, color, position, scale) => mesh(parent, cube, paint(color), position, scale);
const post = (parent, color, position, scale) => mesh(parent, cylinder, paint(color), position, scale);

function ring(parent, color, x, y, z, radius) {
  const part = mesh(parent, torus, paint(color), [x, y, z], [radius, radius, radius]);
  part.rotation.x = -Math.PI / 2;
  return part;
}

function hullGeometry() {
  const shape = new THREE.Shape();
  shape.moveTo(0, 1.05);
  shape.bezierCurveTo(.52, .77, .7, .41, .69, -.28);
  shape.quadraticCurveTo(.69, -.84, .47, -.91);
  shape.quadraticCurveTo(0, -1.01, -.47, -.91);
  shape.quadraticCurveTo(-.69, -.84, -.69, -.28);
  shape.bezierCurveTo(-.7, .41, -.52, .77, 0, 1.05);
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: .24, steps: 1, curveSegments: 12, bevelThickness: .095, bevelSize: .09, bevelSegments: 3,
  });
  geometry.rotateX(-Math.PI / 2);
  return geometry;
}
const hull = hullGeometry();

const shadowMaterial = (() => {
  const bitmap = document.createElement('canvas');
  bitmap.width = bitmap.height = 64;
  const pen = bitmap.getContext('2d');
  const fade = pen.createRadialGradient(32, 32, 5, 32, 32, 31);
  fade.addColorStop(0, '#125365a8');
  fade.addColorStop(.52, '#12536573');
  fade.addColorStop(1, '#12536500');
  pen.fillStyle = fade;
  pen.fillRect(0, 0, 64, 64);
  return new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(bitmap), transparent: true, depthWrite: false });
})();

function shadow(parent, x, z, width, length, y = .035) {
  const part = mesh(parent, plane, shadowMaterial, [x, y, z], [width, length, 1]);
  part.rotation.x = -Math.PI / 2;
  return part;
}

function symbol(parent, color, type, x, y, z, size) {
  if (!symbols.has(type)) {
    const sides = { triangle: 3, square: 4, diamond: 4, circle: 18, star: 10 }[type];
    const shape = new THREE.Shape();
    for (let i = 0; i < sides; i++) {
      const angle = (i / sides + .25) * Math.PI * 2 + (type === 'square' ? Math.PI / 4 : 0);
      const radius = type === 'star' && i % 2 ? .45 : 1;
      shape[i ? 'lineTo' : 'moveTo'](Math.cos(angle) * radius, Math.sin(angle) * radius);
    }
    shape.closePath();
    symbols.set(type, new THREE.ShapeGeometry(shape));
  }
  const part = mesh(parent, symbols.get(type), paint(color), [x, y, z], [size, size, 1]);
  part.rotation.x = -Math.PI / 2;
  return part;
}

function textPanel(parent, words, x, y, z, width, height, tone = '#174855') {
  const bitmap = document.createElement('canvas');
  bitmap.width = 512;
  bitmap.height = 108;
  const pen = bitmap.getContext('2d');
  pen.fillStyle = tone;
  pen.beginPath();
  pen.roundRect(2, 4, 508, 100, 26);
  pen.fill();
  pen.font = '850 40px system-ui';
  pen.textAlign = 'center';
  pen.textBaseline = 'middle';
  pen.fillStyle = '#fff2d8';
  pen.fillText(words, 256, 56, 460);
  const map = new THREE.CanvasTexture(bitmap);
  map.colorSpace = THREE.SRGBColorSpace;
  const geometry = new THREE.PlaneGeometry(width, height);
  const tag = mesh(parent, geometry, new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false }), [x, y, z]);
  tag.userData.label = true;
  tag.rotation.x = -Math.PI * .34;
  return tag;
}

function pal(color) {
  const data = PALETTE[color];
  const animal = new THREE.Group();
  const white = color === 'Y' ? 0xffed99 : CREAM;
  const face = (tone, at, size) => ellipsoid(animal, tone, at, size);
  face(data.skin, [0, .23, .02], [.26, .27, .23]);
  face(white, [0, .23, .2], [.16, .17, .075]);
  for (const sign of [-1, 1]) {
    face(data.dark, [sign * .14, .08, .145], [.11, .082, .125]);
    if (color === 'B' || color === 'C') {
      const earLength = color === 'B' ? .25 : .15;
      const earX = sign * .2;
      const earY = color === 'B' ? .69 : .65;
      face(data.skin, [earX, earY, 0], [.096, earLength, .085]).rotation.z = -sign * .24;
      face(color === 'B' ? 0xf8b3d0 : data.dark, [earX, earY + .02, .059], [.052, earLength * .63, .031]).rotation.z = -sign * .24;
    } else if (color !== 'Y') {
      face(data.skin, [sign * .2, .63, .015], [.127, .135, .115]);
      face(color === 'M' ? 0xbbf3a8 : 0xf0b8e9, [sign * .2, .64, .095], [.078, .081, .051]);
    }
  }
  face(data.skin, [0, .48, .025], [.294, .233, .258]);
  if (color === 'Y') face(data.skin, [.025, .705, -.025], [.07, .104, .065]).rotation.z = -.42;
  if (color === 'C') {
    for (const sign of [-1, 1]) face(white, [sign * .116, .414, .23], [.15, .09, .077]);
  }
  const muzzle = color === 'Y' ? 0xf28a37 : color === 'M' ? 0x357e61 : 0x3d3446;
  face(muzzle, [0, .408, .272], color === 'Y' ? [.134, .066, .095] : [.051, .031, .043]);
  for (const sign of [-1, 1]) {
    face(0x263140, [sign * .119, .506, .248], [.04, .051, .027]);
    face(0xffffff, [sign * .119 - .009, .521, .27], [.014, .015, .009]);
    face(0xf7a499, [sign * .183, .433, .229], [.045, .022, .025]);
  }
  return animal;
}

function boatModel(color) {
  const group = new THREE.Group();
  const data = PALETTE[color];
  mesh(group, hull, paint(data.dark), [0, .025, 0], [.93, .72, .96]);
  mesh(group, hull, paint(data.hull), [0, .155, 0]);
  mesh(group, hull, paint(CREAM), [0, .404, .01], [.954, .15, .956]);
  mesh(group, hull, paint(data.light), [0, .456, .04], [.83, .15, .81]);
  ellipsoid(group, data.dark, [0, .493, .09], [.46, .045, .64]);
  for (const z of [-.21, .42]) {
    ellipsoid(group, data.hull, [0, .535, z], [.385, .075, .234]);
    ring(group, data.light, 0, .58, z, .105);
  }
  for (const sign of [-1, 1]) {
    ellipsoid(group, data.light, [sign * .49, .514, -.09], [.061, .055, .46]);
    ellipsoid(group, data.dark, [sign * .38, .516, .65], [.069, .066, .097]);
  }
  ellipsoid(group, data.hull, [0, .485, -.715], [.264, .065, .244]);
  symbol(group, CREAM, data.mark, 0, .555, -.72, .147);
  for (const sign of [-1, 1]) {
    ellipsoid(group, CREAM, [sign * .61, .323, .27], [.119, .1, .18]);
    ellipsoid(group, data.dark, [sign * .69, .323, .27], [.041, .053, .103]);
  }
  return group;
}

function deck(parent, x, z, width, length) {
  shadow(parent, x, z, width + 1.3, length + 1.25);
  box(parent, 0x8d6448, [x, .12, z], [width, .37, length]);
  box(parent, 0xf6cc8d, [x, .32, z], [width + .11, .16, length + .08]);
  const count = Math.ceil(length / .33);
  for (let i = 0; i < count; i++) {
    const plank = [0xffd59b, 0xe8b77e, 0xf6c18a, 0xfbd19c][i % 4];
    box(parent, plank, [x, .409, z - length / 2 + (i + .5) * length / count], [width - .03, .045, length / count - .028]);
  }
}

function piling(parent, x, z, size = .13, y = .35) {
  post(parent, 0x8a6248, [x, y, z], [size, .83, size]);
  post(parent, 0xffd7a0, [x, y + .43, z], [size * 1.16, .13, size * 1.16]);
  ring(parent, 0xffefb8, x, y + .29, z, size * .94);
}

function shrubs(parent, x, z, size) {
  ellipsoid(parent, 0x308b73, [x, .09, z], [size, .57 * size, size * .8]);
  ellipsoid(parent, 0x72c884, [x - size * .31, .38 * size, z], [.59 * size, .69 * size, .51 * size]);
  ellipsoid(parent, 0x53ae7c, [x + size * .35, .26 * size, z + .13], [.61 * size, .56 * size, .55 * size]);
}

function lighthouse(parent, x, z) {
  const base = new THREE.Group();
  base.position.set(x, 0, z);
  parent.add(base);
  shadow(base, 0, 0, 2.8, 2.4);
  ellipsoid(base, 0x5da99d, [0, -.02, 0], [1.1, .31, 1.02]);
  ellipsoid(base, 0xf8d59a, [0, .09, 0], [.99, .27, .86]);
  post(base, 0xe26e4e, [0, .54, 0], [.38, .68, .38]);
  post(base, CREAM, [0, .95, 0], [.35, .34, .35]);
  post(base, 0xe26e4e, [0, 1.22, 0], [.33, .25, .33]);
  post(base, INK, [0, 1.37, 0], [.45, .085, .45]);
  post(base, 0xffcf57, [0, 1.56, 0], [.24, .34, .24]);
  for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    post(base, INK, [a * .19, 1.57, b * .19], [.028, .4, .028]);
  }
  mesh(base, new THREE.ConeGeometry(.48, .43, 24), paint(0xe97650), [0, 1.93, 0]);
  ellipsoid(base, 0xffdd83, [0, 2.16, 0], [.082, .082, .082]);
  box(base, INK, [0, .51, .366], [.18, .32, .03]);
}

function water(parent) {
  const material = new THREE.ShaderMaterial({
    uniforms: { time: { value: 0 } },
    vertexShader: `
      varying vec2 ground;
      void main() {
        ground = (modelMatrix * vec4(position, 1.0)).xz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform float time;
      varying vec2 ground;
      void main() {
        vec2 p = ground;
        float bands = sin(p.y * .67 + sin(p.x * .41) * .9 + time * .28);
        vec3 turquoise = mix(vec3(.08, .54, .65), vec3(.31, .81, .77), .43 + .22 * bands + .14 * cos(p.x * .33));
        float line = abs(sin(p.y * 4.1 + sin(p.x * 1.8 - time * .58) * .62 + p.x * .42));
        float glint = (1. - smoothstep(.001, .08, line)) * smoothstep(.67, .96, sin(p.x * 2.8 + p.y * 1.72 + time * .46));
        float mist = (1.0 - smoothstep(-13.5, -7.0, p.y));
        float deep = smoothstep(5.5, 13., p.y);
        vec3 result = mix(turquoise + glint * .21, vec3(.76, .87, .8), mist * .91);
        result = mix(result, vec3(.05, .35, .49), deep * .47);
        gl_FragColor = vec4(result, smoothstep(-15.0, -11.0, p.y));
      }`,
    transparent: true, depthWrite: false,
  });
  const surface = mesh(parent, plane, material, [0, -.025, 0], [38, 38, 1]);
  surface.rotation.x = -Math.PI / 2;
  surface.renderOrder = -5;
  return material;
}

export class HarborRenderer {
  constructor(canvas, effects) {
    this.canvas = canvas;
    this.effects = effects;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xb8dfdc);
    new THREE.TextureLoader().load('./assets/bg.jpg', texture => {
      texture.colorSpace = THREE.SRGBColorSpace;
      this.scene.background = texture;
    });
    this.gpu = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'low-power' });
    this.gpu.setPixelRatio(Math.min(devicePixelRatio, 1.65));
    this.camera = new THREE.OrthographicCamera(-6, 6, 12, -12, .1, 70);
    this.scene.add(new THREE.HemisphereLight(0xfff4d6, 0x6eacd1, 2.2));
    const sun = new THREE.DirectionalLight(0xffe5b4, 2.45);
    sun.position.set(-6, 12, 5);
    this.scene.add(sun);
    const fill = new THREE.DirectionalLight(0xa9ebff, .75);
    fill.position.set(4, 4, -8);
    this.scene.add(fill);
    this.water = water(this.scene);
    this.ray = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.particles = [];
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.shake = 0;
    this.clock = 0;
    this.fxGroup = new THREE.Group();
    this.scene.add(this.fxGroup);
    this.shores = new THREE.Group();
    this.scene.add(this.shores);
    lighthouse(this.shores, -4.75, -6.7);
    for (const [x, z, index] of [[5.1, -8.6, 0], [-5.6, -5.5, 1], [5.45, -3.7, 2], [-5.6, 6.1, 3], [5.8, 7.3, 4]]) {
      shadow(this.shores, x, z, 3.7, 2.6);
      ellipsoid(this.shores, 0xe5c797, [x, -.05, z], [1.55, .22, 1.1]);
      ellipsoid(this.shores, 0xffdc9f, [x - .08, .04, z], [1.36, .18, .94]);
      shrubs(this.shores, x + .44, z - .19, .68 + index % 2 * .22);
      shrubs(this.shores, x - .35, z + .06, .47);
      ellipsoid(this.shores, 0x87a7a1, [x - .67, .12, z + .46], [.31, .22, .2]);
    }
    this.buoys = [];
    for (const [x, z, color] of [[-3.95, -1.25, 0xf48c64], [4.35, -.23, 0xffcb53], [3.76, 8.55, 0x96ddd0], [-4.2, 9.2, 0xf19967]]) {
      const buoy = new THREE.Group();
      buoy.position.set(x, .05, z);
      const ripple = mesh(this.shores, foamGeometry, paint(0x88cfc1), [x, .01, z], [.29, .29, 1]);
      ripple.rotation.x = -Math.PI / 2;
      ellipsoid(buoy, INK, [0, .055, 0], [.199, .112, .199]);
      ellipsoid(buoy, color, [0, .17, 0], [.16, .173, .16]);
      ring(buoy, CREAM, 0, .162, 0, .145);
      ring(buoy, INK, 0, .35, 0, .067).rotation.x = 0;
      this.shores.add(buoy);
      this.buoys.push(buoy);
    }
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(canvas);
    this.resize();
  }

  resize() {
    const { clientWidth: width, clientHeight: height } = this.canvas;
    if (!width || !height) return;
    const halfH = Math.max(10.6, 5.9 * height / width);
    const halfW = halfH * width / height;
    Object.assign(this.camera, { left: -halfW, right: halfW, top: halfH, bottom: -halfH });
    this.camera.updateProjectionMatrix();
    this.gpu.setSize(width, height, false);
  }

  build(game) {
    if (this.board) {
      this.scene.remove(this.board);
      this.board.traverse(node => {
        if (node.userData.label) {
          node.geometry.dispose();
          node.material.map.dispose();
          node.material.dispose();
        }
      });
    }
    for (const particle of this.particles) this.removeParticle(particle);
    this.particles.length = 0;
    this.effects.replaceChildren();
    this.shake = 0;
    this.board = new THREE.Group();
    this.scene.add(this.board);
    this.boats = new Map();
    this.pickables = [];
    const columns = game.lanes.length;
    const berths = game.berths.length;
    const maxRows = Math.max(...game.lanes.map(lane => lane.length));
    const quayWidth = 8.95;
    deck(this.board, 0, FIELD.queue, quayWidth, 1.53);
    textPanel(this.board, 'PASSENGER QUEUE', 0, .53, FIELD.queue - 1.13, 2.74, .55);
    for (let i = 0; i < 7; i++) {
      ring(this.board, i === 0 ? 0xfffbca : 0xb78356, queueX(i), .446, FIELD.queue, i === 0 ? .35 : .29);
    }
    for (const side of [-1, 1]) {
      piling(this.board, side * (quayWidth / 2 - .2), FIELD.queue + .55);
      piling(this.board, side * (quayWidth / 2 - .2), FIELD.queue - .56);
    }
    deck(this.board, 0, FIELD.berth - 1.24, berths * FIELD.berthGap + .2, .48);
    textPanel(this.board, 'BOARDING DOCK', 0, .56, FIELD.berth - 1.17, 2.49, .47);
    for (let i = 0; i < berths; i++) {
      const x = berthX(i, berths);
      const pad = mesh(this.board, foamGeometry, paint(0xb4ead4), [x, .058, FIELD.berth], [.79, 1.025, 1]);
      pad.rotation.x = -Math.PI / 2;
      shadow(this.board, x, FIELD.berth, 1.58, 1.98, .04);
      for (const sign of [-1, 1]) piling(this.board, x + sign * .89, FIELD.berth - .82, .095, .19);
    }
    const yardBottom = yardZ(maxRows - 1) + 1.26;
    const yardCenter = (yardBottom + .23) / 2;
    const yardLength = yardBottom - .23;
    for (let i = 0; i <= columns; i++) {
      const x = laneX(i - .5, columns);
      deck(this.board, x, yardCenter, .25, yardLength);
      piling(this.board, x, .37, .13);
      piling(this.board, x, yardBottom - .18, .12);
    }
    deck(this.board, 0, yardBottom, columns * FIELD.laneGap + .38, .49);
    textPanel(this.board, 'HARBOR', 0, .58, yardBottom + .16, 1.64, .43);
    for (const spec of game.boats) {
      const x = laneX(spec.column, columns);
      const z = yardZ(spec.row);
      const model = boatModel(spec.color);
      const shade = shadow(this.board, x, z, 2.05, 2.58);
      const arrow = symbol(model, 0xfff0ad, 'triangle', 0, .13, -1.34, .18);
      arrow.visible = false;
      const riders = [];
      this.board.add(model);
      this.boats.set(spec.id, { model, shade, arrow, riders, x, z, reject: 0 });
      model.traverse(node => {
        if (node.isMesh && node !== arrow) {
          node.userData.boatId = spec.id;
          this.pickables.push(node);
        }
      });
    }
    this.queue = new THREE.Group();
    this.board.add(this.queue);
    this.queueSignature = '';
    this.updateQueue(game.queue);
  }

  updateQueue(queue) {
    const head = queue.slice(0, 7).join('');
    if (this.queueSignature === head) return;
    this.queueSignature = head;
    this.queue.clear();
    [...head].forEach((color, index) => {
      const model = pal(color);
      model.position.set(queueX(index), .43, FIELD.queue);
      model.scale.setScalar(index ? .87 : 1.08);
      this.queue.add(model);
    });
  }

  pick(event) {
    const rect = this.canvas.getBoundingClientRect();
    this.pointer.set((event.clientX - rect.left) / rect.width * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    this.ray.setFromCamera(this.pointer, this.camera);
    return this.ray.intersectObjects(this.pickables, false).find(hit => hit.object.parent.userData.yard)?.object.userData.boatId;
  }

  puff(x, z, color, count, height = .2) {
    if (this.reduced.matches) count = Math.min(count, 5);
    for (let i = 0; i < count; i++) {
      const angle = i / count * Math.PI * 2 + Math.random() * .35;
      const speed = .6 + Math.random() * 2;
      const part = mesh(this.fxGroup, sparkGeometry, paint(i % 3 ? color : CREAM), [x, height, z]);
      this.particles.push({ part, dx: Math.cos(angle) * speed, dz: Math.sin(angle) * speed, dy: .75 + Math.random() * 2, life: .4 + Math.random() * .35 });
    }
  }

  removeParticle({ part }) { this.fxGroup.remove(part); }

  popup(x, z, message) {
    const point = new THREE.Vector3(x, 1.35, z).project(this.camera);
    const label = document.createElement('div');
    label.className = 'popup';
    label.textContent = message;
    label.style.left = `${(point.x + 1) * 50}%`;
    label.style.top = `${(1 - point.y) * 50}%`;
    this.effects.append(label);
    setTimeout(() => label.remove(), 820);
  }

  event({ type, boat, seat, points, combo }) {
    const item = boat && this.boats.get(boat.id);
    if (type === 'reject') item.reject = .35;
    if (type === 'launch') this.puff(item.x, item.z, 0xc5ffef, 9);
    if (type === 'dock') this.puff(item.model.position.x, FIELD.berth, 0xb5ffed, 9);
    if (type === 'board') {
      const passenger = pal(boat.color);
      passenger.scale.setScalar(.67);
      item.model.add(passenger);
      const z = seat ? .42 : -.21;
      item.riders.push({ passenger, z, time: 0 });
      this.puff(item.model.position.x, FIELD.berth, PALETTE[boat.color].light, 10, .64);
    }
    if (type === 'sail') {
      this.puff(item.model.position.x, FIELD.berth, PALETTE[boat.color].hull, 20, .5);
      this.popup(item.model.position.x, FIELD.berth, combo > 1 ? `+${points}  ·  ×${combo} COMBO` : `+${points}  ·  BON VOYAGE!`);
      if (!this.reduced.matches) this.shake = .16;
    }
    if (type === 'victory') {
      for (const x of [-3, 0, 3]) this.puff(x, FIELD.berth, 0xffcb69, 22, .85);
    }
  }

  draw(game, dt) {
    this.clock += dt;
    this.water.uniforms.time.value = this.clock;
    this.updateQueue(game.queue);
    const seconds = this.clock;
    this.buoys.forEach((buoy, index) => {
      buoy.position.y = .045 + Math.sin(seconds * 2.1 + index) * .063;
      buoy.rotation.z = Math.sin(seconds * 1.45 + index) * .16;
    });
    this.queue.children.forEach((pal, index) => {
      pal.position.y = .43 + Math.sin(seconds * 3.2 + index * .7) * (index ? .024 : .057);
      pal.rotation.y = Math.sin(seconds * 1.8 + index * .6) * .09;
    });
    for (const boat of game.boats) {
      const item = this.boats.get(boat.id);
      const { model, shade, arrow, riders, x, z } = item;
      item.reject = Math.max(0, item.reject - dt);
      const denied = Math.sin(item.reject * 67) * item.reject * .47;
      const bob = Math.sin(seconds * 2.55 + boat.id * .65) * .04;
      const slot = berthX(boat.slot, game.berths.length);
      const atYard = boat.status === 'yard';
      model.userData.yard = atYard;
      model.visible = shade.visible = boat.status !== 'gone';
      arrow.visible = (game.phase === 'playing' || game.phase === 'title') && atYard && boat === game.front(boat.column);
      arrow.position.z = -1.33 - Math.sin(seconds * 4) * .09;
      model.position.set(x + denied, .066 + bob, z);
      model.rotation.set(bob * .24, 0, bob * .42);
      if (!atYard) {
        model.position.set(slot, .07 + bob, FIELD.berth);
        if (boat.status === 'incoming') {
          const t = Math.min(1, boat.time / TIMING.dock);
          const first = Math.min(1, t * 1.75);
          const second = Math.max(0, (t - .48) / .52);
          model.position.x = THREE.MathUtils.lerp(x, slot, Math.sin(second * Math.PI / 2));
          model.position.z = THREE.MathUtils.lerp(z, FIELD.berth, .6 * first + .4 * t);
          model.rotation.y = (x - slot) * Math.sin(t * Math.PI) * .19;
        }
        if (boat.status === 'sailing') {
          const t = Math.min(1, boat.time / TIMING.sail);
          const side = slot < 0 ? -1 : 1;
          const lift = Math.max(0, t - .22) / .78;
          model.position.set(slot + side * 8 * lift ** 1.28, .09 + bob, FIELD.berth - .67 * lift);
          model.rotation.y = -side * Math.min(1, lift * 3) * 1.35;
        }
      }
      shade.position.x = model.position.x;
      shade.position.z = model.position.z;
      for (const rider of riders) {
        rider.time = Math.min(1, rider.time + dt * 5);
        const t = rider.time;
        bezier.set(0, .59 + Math.sin(t * Math.PI) * .67, rider.z - (1 - t) * .88);
        rider.passenger.position.copy(bezier);
      }
    }
    this.shake = Math.max(0, this.shake - dt);
    const bump = Math.sin(seconds * 95) * this.shake * .64;
    this.camera.position.set(bump, 17 + bump, 12.9);
    this.camera.lookAt(0, 0, -.95);
    this.particles = this.particles.filter(particle => {
      particle.life -= dt;
      if (particle.life <= 0) {
        this.removeParticle(particle);
        return false;
      }
      particle.part.position.x += particle.dx * dt;
      particle.part.position.y += particle.dy * dt;
      particle.part.position.z += particle.dz * dt;
      particle.dy -= 5 * dt;
      particle.part.scale.setScalar(Math.min(.13, particle.life * .28));
      particle.part.rotation.x += dt * 4;
      return true;
    });
    this.gpu.render(this.scene, this.camera);
  }
}

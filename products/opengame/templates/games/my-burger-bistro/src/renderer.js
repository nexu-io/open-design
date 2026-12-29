import * as THREE from '../vendor/three.module.min.js';
import { ART, RULES, STATIONS } from './config.js';

const boxGeometry = new THREE.BoxGeometry();
const sphereGeometry = new THREE.SphereGeometry(1, 18, 12);
const cylinderGeometry = new THREE.CylinderGeometry(1, 1, 1, 22);
const ringGeometry = new THREE.RingGeometry(.88, 1, 48);
const planeGeometry = new THREE.PlaneGeometry();
const materials = new Map();
const TAU = Math.PI * 2;
const mix = (a, b, t) => a + (b - a) * t;
const decor = index => (Math.sin(index * 923.19 + 83.17) * 8135.33 % 1 + 1) % 1;

function material(color, roughness = .42, metalness = 0) {
  const id = [color, roughness, metalness].join();
  if (!materials.has(id)) materials.set(id, new THREE.MeshStandardMaterial({ color, roughness, metalness }));
  return materials.get(id);
}

function place(object, parent, x, y, z) {
  object.position.set(x, y, z);
  parent.add(object);
  return object;
}

function group(parent, x = 0, y = 0, z = 0) {
  return place(new THREE.Group(), parent, x, y, z);
}

function shape(parent, geometry, finish, x, y, z, w, h, d) {
  const mesh = place(new THREE.Mesh(geometry, typeof finish === 'string' ? material(finish) : finish), parent, x, y, z);
  mesh.scale.set(w, h, d);
  return mesh;
}

const box = (p, c, x, y, z, w, h, d) => shape(p, boxGeometry, c, x, y, z, w, h, d);
const oval = (p, c, x, y, z, w, h, d) => shape(p, sphereGeometry, c, x, y, z, w, h, d);
const disk = (p, c, x, y, z, r, h) => shape(p, cylinderGeometry, c, x, y, z, r, h, r);

function texture(width, height, paint) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  paint(canvas.getContext('2d'), width, height);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return map;
}

function sign(parent, lines, x, y, z, w, h, background = ART.burgundy) {
  const map = texture(512, 208, (ctx, width, height) => {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = ART.gold;
    ctx.lineWidth = 4;
    ctx.strokeRect(13, 12, width - 26, height - 24);
    ctx.textAlign = 'center';
    ctx.fillStyle = ART.cream;
    ctx.font = '900 ' + (lines.length === 1 ? 71 : 82) + 'px system-ui';
    ctx.fillText(lines[0], width / 2, lines.length === 1 ? 128 : 100, 440);
    if (lines[1]) {
      ctx.font = '800 29px system-ui';
      ctx.fillStyle = ART.gold;
      ctx.fillText(lines[1], width / 2, 154, 430);
    }
  });
  return shape(parent, planeGeometry, new THREE.MeshBasicMaterial({ map }), x, y, z, w, h, 1);
}

function makeBurger(parent, size = 1) {
  const root = group(parent);
  root.scale.setScalar(size);
  oval(root, '#da823e', 0, .078, 0, .37, .107, .35);
  oval(root, '#63351f', 0, .158, 0, .39, .077, .355);
  const cheese = box(root, '#ffbd3c', 0, .217, 0, .52, .027, .52);
  cheese.rotation.y = .37;
  oval(root, '#d34e37', 0, .232, 0, .33, .051, .34);
  for (let i = 0; i < 8; i++) {
    const theta = TAU * i / 8;
    oval(root, i % 2 ? '#72ad44' : '#95c94b', .27 * Math.cos(theta), .26, .26 * Math.sin(theta), .132, .029, .12);
  }
  oval(root, material('#f3a851', .3), 0, .345, 0, .379, .167, .355);
  for (let i = 0; i < 7; i++) {
    const theta = TAU * i / 7;
    const seed = oval(root, '#ffedb7', .21 * Math.cos(theta), .475, .19 * Math.sin(theta), .026, .011, .044);
    seed.rotation.y = theta * 1.7;
  }
  return root;
}

function person(parent, skin, shirt, type = '') {
  const root = group(parent);
  const body = group(root);
  const legs = [-1, 1].map(side => {
    const leg = group(body, side * .135, .4, 0);
    oval(leg, ART.ink, 0, -.125, 0, .114, .21, .111);
    oval(leg, '#3e3134', 0, -.307, .054, .129, .093, .18);
    return leg;
  });
  oval(body, shirt, 0, .60, 0, .305, .34, .215);
  for (const side of [-1, 1]) {
    const arm = oval(body, shirt, side * .306, .63, 0, .11, .205, .112);
    arm.rotation.z = side * .27;
    oval(body, skin, side * .366, .465, .026, .098, .105, .095);
    oval(body, skin, side * .305, 1.087, 0, .074, .102, .078);
    oval(body, '#33252b', side * .103, 1.091, .269, .024, .037, .018);
  }
  oval(body, skin, 0, 1.073, 0, .31, .32, .277);
  oval(body, '#bb684f', 0, 1.008, .263, .052, .017, .02);
  if (type === 'chef') {
    disk(body, '#fff6de', 0, 1.35, 0, .257, .185);
    for (const x of [-.17, 0, .17]) oval(body, '#fff8e9', x, 1.51, 0, .19, .17, .237);
    oval(body, ART.burgundy, 0, .716, .188, .18, .105, .052);
    box(body, ART.burgundy, 0, .497, .187, .25, .255, .064);
    box(body, ART.gold, 0, .596, .225, .11, .046, .008);
  } else if (type === 'staff') {
    oval(body, ART.burgundy, 0, 1.32, 0, .325, .125, .281);
    oval(body, ART.burgundy, 0, 1.245, .209, .234, .043, .189);
    box(body, ART.cream, .1, .677, .20, .107, .055, .022);
  } else {
    oval(body, '#593648', 0, 1.257, -.061, .316, .193, .25);
    oval(body, '#593648', .16, 1.242, .09, .164, .102, .20);
  }
  return { root, body, legs };
}

function floorMaterial() {
  const map = texture(512, 512, (ctx, size) => {
    ctx.fillStyle = '#d2ac8e';
    ctx.fillRect(0, 0, size, size);
    for (let row = 0; row < 16; row++) {
      for (let col = 0; col < 16; col++) {
        const n = row * 16 + col;
        ctx.fillStyle = row < 5
          ? (n % 2 === row % 2 ? '#a8cac2' : '#b5d3c7')
          : ((row + col) % 2 ? '#f2d8ac' : '#fff0d0');
        ctx.fillRect(col * 32 + 1, row * 32 + 1, 31, 31);
        ctx.fillStyle = 'rgba(167,100,77,.10)';
        ctx.fillRect(col * 32 + 3, row * 32 + 24 + decor(n) * 5, 24, 1);
      }
    }
  });
  map.anisotropy = 4;
  return new THREE.MeshStandardMaterial({ map, roughness: .66 });
}

function shadowMaterial() {
  const map = texture(96, 96, (ctx, width) => {
    const gradient = ctx.createRadialGradient(48, 48, 1, 48, 48, 48);
    gradient.addColorStop(0, 'rgba(60,35,36,.5)');
    gradient.addColorStop(.50, 'rgba(60,35,36,.27)');
    gradient.addColorStop(1, 'rgba(60,35,36,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, width);
  });
  return new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 });
}

function shadow(parent, finish, x, z, w, d, y = .03) {
  const mesh = shape(parent, planeGeometry, finish, x, y, z, w, d, 1);
  mesh.rotation.x = -Math.PI / 2;
  return mesh;
}

function plant(parent, shade, x, z, size) {
  shadow(parent, shade, x, z, size * 1.1, size * .85);
  const pot = group(parent, x, 0, z);
  pot.scale.setScalar(size);
  disk(pot, '#b95c4d', 0, .195, 0, .22, .37);
  disk(pot, '#ed8a61', 0, .385, 0, .254, .10);
  disk(pot, '#705140', 0, .445, 0, .211, .024);
  for (let i = 0; i < 6; i++) {
    const theta = i * 2.4;
    const stem = group(pot, 0, .40, 0);
    stem.rotation.y = theta;
    const leaf = oval(stem, i % 2 ? '#59967b' : '#438163', .176, .22 + decor(i) * .11, 0, .125, .27, .065);
    leaf.rotation.z = -.66;
  }
}

function table(parent, shade, x, z, deluxe = false) {
  shadow(parent, shade, x, z, 2.06, 1.25);
  disk(parent, ART.coffee, x, .16, z, .36, .16);
  disk(parent, ART.metal, x, .39, z, .133, .55);
  disk(parent, ART.burgundy, x, .66, z, .68, .145);
  disk(parent, deluxe ? ART.gold : ART.coral, x, .751, z, .64, .05);
  box(parent, ART.cream, x, .791, z, .36, .024, .45);
  disk(parent, ART.cream, x - .07, .825, z, .12, .031);
  disk(parent, '#cf413d', x + .18, .91, z - .19, .058, .26);
  disk(parent, ART.cream, x + .18, 1.047, z - .19, .037, .04);
  for (const offset of [-.91, .91]) {
    disk(parent, ART.metal, x + offset, .239, z, .12, .46);
    disk(parent, ART.teal, x + offset, .48, z, .308, .13);
    oval(parent, ART.mint, x + offset, .551, z, .278, .064, .274);
  }
}

function buildDiner(root, shade) {
  const back = -4.52;
  box(root, ART.coffee, 0, -.51, .15, 10.78, .49, 10.52);
  box(root, ART.burgundy, 0, -.25, .13, 10.91, .31, 10.58);
  box(root, ART.coral, 0, -.102, .13, 10.98, .12, 10.65);
  shadow(root, floorMaterial(), 0, -.033, .13, 10.61, 10.29);
  box(root, ART.cream, 0, -.044, 5.3, 10.67, .11, .14);
  for (const x of [-5.22, 5.22]) box(root, ART.cream, x, -.046, .12, .13, .105, 10.29);
  for (let i = 0; i < 40; i++) {
    box(root, i % 2 ? ART.gold : ART.cream, -4.88 + i * .25, -.25, 5.445, .12, .084, .018);
  }

  box(root, ART.burgundy, 0, .87, back, 10.62, 1.84, .28);
  box(root, ART.teal, 0, .47, back + .17, 10.3, .85, .10);
  box(root, ART.mint, 0, .97, back + .21, 10.32, .19, .12);
  box(root, ART.cream, 0, 1.77, back + .01, 10.68, .17, .39);

  for (const x of [-3.86, 3.86]) {
    box(root, ART.coffee, x, 1.32, back + .18, 1.78, .60, .1);
    box(root, '#356b70', x, 1.32, back + .245, 1.62, .47, .045);
    for (const offset of [-.57, 0, .57]) {
      box(root, '#aad6ca', x + offset + .08, 1.38, back + .28, .11, .30, .021).rotation.z = -.55;
      box(root, ART.cream, x + offset - .29, 1.32, back + .28, .027, .51, .025);
    }
    box(root, ART.cream, x, 1.07, back + .3, 1.78, .07, .16);
    plant(root, shade, x * 1.20, -3.85, 1.15);
  }

  const marquee = group(root, 0, 2.13, back + .11);
  box(marquee, ART.caramel, 0, 0, 0, 4.88, 1.19, .19);
  sign(marquee, ['BURGER BISTRO', 'GRILL  /  COUNTER'], 0, 0, .103, 4.69, 1.07);
  const bulbs = new THREE.MeshStandardMaterial({ color: '#ffd782', emissive: '#f2a951', emissiveIntensity: .52 });
  for (const x of [-2.22, 2.22]) {
    for (const y of [-.32, 0, .32]) oval(marquee, bulbs, x, y, .135, .039, .039, .03);
  }

  for (let i = 0; i < 16; i++) {
    const x = (i - 7.5) * .296;
    const color = i % 2 ? ART.cream : ART.tomato;
    const stripe = box(root, color, x, 1.635, back + .67, .299, .077, .87);
    stripe.rotation.x = .20;
    oval(root, color, x, 1.515, back + 1.09, .15, .122, .073);
  }
  const mascot = makeBurger(root, 1.65);
  mascot.position.set(3.83, 1.89, back + .04);
  mascot.rotation.y = -.24;

  const grill = STATIONS.grill;
  shadow(root, shade, grill.x, -2.57, 3.54, 2.02);
  box(root, ART.coffee, grill.x, .40, -2.65, 2.35, .80, 1.08);
  box(root, ART.tomato, grill.x, .45, -2.07, 2.23, .55, .08);
  box(root, ART.metal, grill.x, .88, -2.65, 2.52, .19, 1.20);
  box(root, '#4f4543', grill.x - .31, 1, -2.69, 1.57, .07, .86);
  for (let i = 0; i < 10; i++) box(root, '#81716b', grill.x - 1.01 + i * .156, 1.051, -2.69, .027, .027, .81);
  for (const offset of [-.68, -.30, .08]) {
    const knob = disk(root, ART.cream, grill.x + offset, .58, -2.003, .08, .064);
    knob.rotation.x = Math.PI / 2;
  }
  box(root, ART.cream, grill.x + .98, 1.016, -2.65, .43, .037, .77);
  box(root, '#614332', grill.x - .97, 1.092, -2.47, .065, .049, .39).rotation.y = -.55;
  box(root, ART.metal, grill.x - .85, 1.086, -2.69, .17, .033, .21).rotation.y = -.55;
  const flipping = makeBurger(root, .76);
  flipping.position.set(grill.x - .49, 1.04, -2.78);

  function counter(parent, x, z, width) {
    shadow(parent, shade, x, z, width + .65, 1.46);
    box(parent, ART.teal, x, .425, z, width, .84, .83);
    box(parent, ART.coffee, x, .095, z + .424, width, .18, .075);
    box(parent, ART.cream, x, .895, z, width + .16, .17, .99);
    for (let i = -.5 + .17 / width; i < .49; i += .182 / width) {
      box(parent, ART.mint, x + width * i, .488, z + .431, .049, .56, .036);
    }
  }
  counter(root, 1.65, -2.73, 3.40);
  box(root, ART.tomato, 2.47, .995, -2.77, .67, .039, .54);
  box(root, ART.cream, 2.47, 1.025, -2.77, .48, .031, .32);
  sign(root, ['PICKUP'], 1.26, .535, -2.287, .86, .32);
  for (const x of [.34, .6]) {
    disk(root, x === .34 ? ART.tomato : ART.gold, x, 1.139, -2.85, .085, .31);
    disk(root, ART.cream, x, 1.31, -2.85, .046, .050);
  }

  const till = STATIONS.cash;
  shadow(root, shade, 4.86, .43, 1.03, 1.65);
  box(root, ART.burgundy, 4.78, .33, .49, .86, .66, 1.23);
  box(root, ART.gold, 4.78, .70, .49, .99, .124, 1.32);
  box(root, '#514247', 4.78, .844, .49, .58, .18, .64);
  box(root, ART.teal, 4.77, .973, .49, .47, .123, .40).rotation.z = -.27;
  for (let i = 0; i < 4; i++) box(root, ART.cream, 4.55 + i * .105, .945 - i * .03, .69, .05, .024, .053);
  plant(root, shade, 4.82, 4.56, .92);
  plant(root, shade, -4.79, 4.37, .80);

  table(root, shade, 2.40, 3.71);
  const secondCounter = group(root);
  counter(secondCounter, -.43, -2.73, 1.30);
  sign(secondCounter, ['EXPRESS'], -.43, .54, -2.283, .83, .32);
  const booths = group(root);
  table(booths, shade, .12, 4.25, true);
  const seats = group(booths, -1.09, 0, 4.48);
  box(seats, ART.burgundy, 0, .35, 0, .92, .70, .43);
  box(seats, ART.coral, 0, .72, .11, .93, .19, .50);
  box(seats, ART.cream, 0, .845, .29, .92, .09, .115);

  const pads = {};
  for (const [key, { x, z, color }] of Object.entries(STATIONS)) {
    disk(root, ART.caramel, x, .015, z, .68, .045);
    const pad = disk(root, material(color, .35), x, .046, z, .633, .040);
    const rim = shape(root, ringGeometry, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: .7 }), x, .074, z, .79, .79, 1);
    rim.rotation.x = -Math.PI / 2;
    pads[key] = { pad, rim };
    for (let i = 0; i < 3; i++) {
      box(root, ART.cream, x + (i - 1) * .15, .079, z, .060, .012, .22 - Math.abs(i - 1) * .065);
    }
  }

  const stock = Array.from({ length: 9 }, (_, i) => {
    const burger = makeBurger(root, .59);
    burger.position.set(grill.x + .36 + (i % 2) * .56, 1.04 + Math.floor(i / 2) * .265, -2.57);
    return burger;
  });
  const bills = Array.from({ length: 10 }, (_, i) => {
    const bill = group(root, till.x + .24 + (i % 2) * .33, .10 + Math.floor(i / 2) * .10, till.z - .32);
    box(bill, '#3a986b', 0, 0, 0, .32, .092, .23);
    box(bill, '#95ce77', 0, .053, 0, .309, .026, .221);
    box(bill, '#fbdfa0', 0, .069, 0, .099, .015, .229);
    bill.rotation.y = (i % 3 - 1) * .14;
    return bill;
  });
  return { pads, stock, bills, flipping, secondCounter, booths, mascot };
}

function walk(actor, x, z, angle, moving, time, delta, snap = false) {
  const { root, body, legs } = actor;
  const smoothing = snap ? 1 : 1 - Math.exp(-18 * delta);
  root.position.x = mix(root.position.x, x, smoothing);
  root.position.z = mix(root.position.z, z, smoothing);
  root.rotation.y += Math.atan2(Math.sin(angle - root.rotation.y), Math.cos(angle - root.rotation.y)) * smoothing;
  body.position.y = moving ? Math.abs(Math.sin(time * 14)) * .087 : Math.sin(time * 3.3) * .021;
  legs[0].rotation.x = moving ? Math.sin(time * 14) * .58 : 0;
  legs[1].rotation.x = -legs[0].rotation.x;
}

export class BistroRenderer {
  constructor(canvas, effects, labels) {
    this.canvas = canvas;
    this.effects = effects;
    this.labels = labels;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'low-power' });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.31;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#ead09d');
    new THREE.TextureLoader().load('./assets/bg.jpg', background => {
      background.colorSpace = THREE.SRGBColorSpace;
      this.scene.background = background;
      this.background = background;
      this.cropBackground();
    });
    this.camera = new THREE.OrthographicCamera();
    this.scene.add(new THREE.HemisphereLight('#fff4dc', '#a36464', 2.28));
    const key = place(new THREE.DirectionalLight('#fff3da', 2.55), this.scene, -5, 11, 7);
    key.target.position.set(0, 0, 0);
    place(new THREE.DirectionalLight('#b9e4f5', 1.08), this.scene, 6, 6, -5);
    this.root = group(this.scene);
    this.shade = shadowMaterial();
    this.world = buildDiner(this.root, this.shade);
    this.chef = person(this.root, ART.skins[0], ART.cream, 'chef');
    this.chefShade = shadow(this.root, this.shade, 0, 0, 1.58, 1.11, .083);
    const platter = group(this.chef.body, .07, .58, .52);
    this.platter = platter;
    disk(platter, ART.cream, 0, 0, 0, .40, .057);
    this.carried = Array.from({ length: RULES.carry }, (_, i) => {
      const burger = makeBurger(platter, .80);
      burger.position.set(0, .055 + i * .309, 0);
      return burger;
    });
    this.staff = person(this.root, ART.skins[1], ART.teal, 'staff');
    this.staffBurger = makeBurger(this.staff.body, .62);
    this.staffBurger.position.set(0, .52, .46);
    this.staffShade = shadow(this.root, this.shade, 0, 0, 1.44, 1.06, .077);
    this.patrons = new Map();
    this.particleMesh = new THREE.InstancedMesh(sphereGeometry, new THREE.MeshBasicMaterial({ color: '#ffffff' }), 100);
    this.particleMesh.frustumCulled = false;
    this.particleMesh.count = 0;
    this.scene.add(this.particleMesh);
    this.particles = [];
    this.temp = new THREE.Object3D();
    this.pos = new THREE.Vector3();
    this.color = new THREE.Color();
    this.time = 0;
    this.shake = 0;
    this.flipAt = -10;
    this.popups = [];
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.resize();
  }

  cropBackground() {
    if (!this.background || !this.width) return;
    const ratio = this.width / this.height;
    const imageRatio = this.background.image.width / this.background.image.height;
    this.background.repeat.set(Math.min(1, ratio / imageRatio), Math.min(1, imageRatio / ratio));
    this.background.offset.set((1 - this.background.repeat.x) / 2, (1 - this.background.repeat.y) / 2);
  }

  resize() {
    this.width = this.canvas.clientWidth || 1;
    this.height = this.canvas.clientHeight || 1;
    const ratio = this.width / this.height;
    const viewWidth = Math.max(12.1, 17.7 * ratio);
    const viewHeight = viewWidth / ratio;
    this.camera.left = -viewWidth / 2;
    this.camera.right = viewWidth / 2;
    this.camera.top = viewHeight / 2;
    this.camera.bottom = -viewHeight / 2;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.setSize(this.width, this.height, false);
    this.cropBackground();
  }

  project(x, y, z) {
    this.pos.set(x, y, z).project(this.camera);
    return [(this.pos.x * .5 + .5) * this.width, (.5 - this.pos.y * .5) * this.height];
  }

  placeLabel(element, x, y, z) {
    const [left, top] = this.project(x, y, z);
    element.style.left = left.toFixed(1) + 'px';
    element.style.top = top.toFixed(1) + 'px';
  }

  clearEffects() {
    for (const entry of this.popups) entry.node.remove();
    this.popups.length = 0;
    this.particles.length = 0;
    this.shake = 0;
    this.flipAt = -10;
  }

  burst(x, y, z, color, count, steam = false) {
    if (this.reduced) count = Math.ceil(count / 4);
    for (let i = 0; i < count && this.particles.length < 100; i++) {
      const direction = Math.random() * TAU;
      const speed = steam ? .32 : .8 + Math.random() * 2.3;
      this.particles.push({
        x, y, z, color, steam,
        vx: Math.cos(direction) * speed, vz: Math.sin(direction) * speed,
        vy: steam ? .85 : 1.25 + Math.random() * 2.6,
        life: .46 + Math.random() * .54, size: steam ? .095 : .042 + Math.random() * .047,
      });
    }
  }

  event(event) {
    const { x, z, color } = STATIONS[event.station];
    if (event.type === 'flip') this.flipAt = this.time;
    if (event.type === 'cash' || event.type === 'serve' || event.type === 'upgrade') {
      this.shake = this.reduced ? 0 : event.type === 'upgrade' ? .24 : .096;
    }
    this.burst(x, .43, z, event.type === 'miss' ? '#ed765e' : color, event.type === 'upgrade' ? 32 : event.label ? 16 : 5);
    if (event.label) {
      const node = document.createElement('span');
      node.className = 'score-pop';
      node.textContent = event.label;
      node.style.setProperty('--pop', event.type === 'miss' ? '#ffb3ad' : color);
      this.effects.append(node);
      this.popups.push({ node, x, z, age: 0 });
    }
  }

  animateParticles(dt) {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) { this.particles.splice(i, 1); continue; }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.vy -= (p.steam ? .34 : 4.5) * dt;
    }
    this.particles.forEach((p, index) => {
      this.temp.position.set(p.x, p.y, p.z);
      this.temp.scale.setScalar(p.size * Math.min(1.25, p.life * 2));
      this.temp.updateMatrix();
      this.particleMesh.setMatrixAt(index, this.temp.matrix);
      this.particleMesh.setColorAt(index, this.color.set(p.color));
    });
    this.particleMesh.count = this.particles.length;
    this.particleMesh.instanceMatrix.needsUpdate = true;
    if (this.particleMesh.instanceColor) this.particleMesh.instanceColor.needsUpdate = true;
  }

  draw(game, dt) {
    if (this.width !== this.canvas.clientWidth || this.height !== this.canvas.clientHeight) this.resize();
    const title = game.phase === 'title';
    this.time += dt;
    const time = this.time;
    this.shake = Math.max(0, this.shake - dt * .9);
    const offset = Math.sin(time * 83) * this.shake;
    this.camera.position.set(offset, 14.5, 17.4);
    this.camera.lookAt(offset, .38, .16);
    this.camera.updateMatrixWorld();

    const { world } = this;
    const leader = game.customers[0];
    world.stock.forEach((burger, i) => { burger.visible = i < game.stock; });
    world.bills.forEach((bill, i) => { bill.visible = i < Math.ceil(game.till / RULES.price); });
    world.secondCounter.visible = game.upgraded >= 2;
    world.booths.visible = game.upgraded >= 3;
    world.mascot.rotation.y = -.24 + Math.sin(time * 1.2) * .10;
    const flip = (time - this.flipAt) / .48;
    world.flipping.position.y = 1.04 + (flip < 1 ? Math.sin(flip * Math.PI) * .71 : 0);
    world.flipping.rotation.x = flip < 1 ? Math.PI * 2 * flip : 0;

    const { x, z, angle, moving } = game.player;
    const idleX = Math.sin(time * .95) * .84 - .65;
    walk(this.chef, title ? idleX : x, title ? 1.75 + Math.sin(time * 1.25) * .21 : z,
      title ? Math.sin(time * .95 + 1.5) * .92 : angle, title || (moving && game.phase === 'playing'), time, dt, game.tick < 2 && !title);
    this.chefShade.position.x = this.chef.root.position.x;
    this.chefShade.position.z = this.chef.root.position.z;
    this.platter.visible = game.carry > 0 || title;
    this.carried.forEach((burger, i) => { burger.visible = i < (title ? 2 : game.carry); });

    this.staff.root.visible = this.staffShade.visible = game.upgraded > 0;
    this.staffBurger.visible = game.staffCarry > 0;
    if (game.upgraded) {
      const trip = Math.max(0, Math.min(1, (game.staffClock - .98) / 1.72, (5.6 - game.staffClock) / 1.48));
      const travelling = (game.staffClock > .98 && game.staffClock < 2.70) || game.staffClock > 4.12;
      walk(this.staff, mix(-2.80, 1.39, trip), -.69 + Math.sin(trip * Math.PI) * .32,
        travelling ? (game.staffClock < 3 ? 1.57 : -1.57) : Math.PI, travelling && game.phase === 'playing', time + 1, dt);
      this.staffShade.position.x = this.staff.root.position.x;
      this.staffShade.position.z = this.staff.root.position.z;
    }

    const guests = title ? [{ id: 0 }, { id: 1 }, { id: 2 }] : game.customers;
    const slots = [1.35, 2.38, 3.39, 4.37, .18];
    guests.forEach(({ id }, index) => {
      if (!this.patrons.has(id)) {
        const actor = person(this.root, ART.skins[(id + 2) % ART.skins.length], ART.shirts[id % ART.shirts.length]);
        actor.root.position.set(4.9, 0, -3.60);
        actor.root.scale.setScalar(.86 + decor(id) * .08);
        actor.shade = shadow(this.root, this.shade, 4.9, -3.6, 1.07, .87, .068);
        this.patrons.set(id, actor);
      }
      const actor = this.patrons.get(id);
      const stepping = Math.abs(actor.root.position.x - slots[index]) > .15;
      walk(actor, slots[index], -3.63, stepping ? -1.48 : 0, stepping, time + id * .7, dt);
      actor.shade.position.x = actor.root.position.x;
      actor.shade.position.z = actor.root.position.z;
    });
    for (const [id, actor] of this.patrons) {
      if (guests.some(guest => guest.id === id)) continue;
      walk(actor, 5.9, -3.53, 1.57, true, time, dt * .28);
      actor.shade.position.x = actor.root.position.x;
      actor.shade.position.z = actor.root.position.z;
      if (actor.root.position.x > 5.28) {
        actor.root.removeFromParent();
        actor.shade.removeFromParent();
        this.patrons.delete(id);
      }
    }

    for (const [name, pad] of Object.entries(world.pads)) {
      const { x: sx, z: sz } = STATIONS[name];
      const active = (name === 'grill' && game.carry < 1) || (name === 'serve' && game.carry > 0) ||
        (name === 'cash' && game.till > 0) || (name === 'upgrade' && game.upgradeHold > 0);
      pad.rim.material.opacity = active ? .86 + Math.sin(time * 5) * .13 : .35;
      pad.rim.scale.x = pad.rim.scale.y = active ? .80 + Math.sin(time * 5) * .049 : .76;
      this.placeLabel(this.labels[name], sx, .07, sz + .64);
    }
    this.labels.order.hidden = !leader || title;
    this.placeLabel(this.labels.order, 1.34, 1.87, -3.61);

    if (Math.floor(time * 9) !== Math.floor((time - dt) * 9) && (title || game.phase === 'playing')) {
      this.burst(-3.62 + Math.random() * .65, 1.33, -2.68, '#ffe6b0', 1, true);
    }
    this.animateParticles(dt);
    for (const popup of this.popups) {
      popup.age += dt;
      this.placeLabel(popup.node, popup.x, .94 + popup.age * 1.22, popup.z);
      popup.node.style.opacity = Math.min(1, (1.05 - popup.age) * 3);
      if (popup.age >= 1.05) popup.node.remove();
    }
    this.popups = this.popups.filter(popup => popup.age < 1.05);
    this.renderer.render(this.scene, this.camera);
  }
}

import * as THREE from '../vendor/three.module.min.js';
import { PALETTE as C, RULES } from './config.js';

const boxGeo = new THREE.BoxGeometry(1, 1, 1);
const sphereGeo = new THREE.SphereGeometry(1, 12, 8);
const coneGeo = new THREE.ConeGeometry(1, 1, 5);
const gemGeo = new THREE.OctahedronGeometry(1);
const ringGeo = new THREE.TorusGeometry(1, 0.065, 5, 24);
const cylinderGeo = new THREE.CylinderGeometry(1, 1, 1, 12);
const skylineRoof = new THREE.ConeGeometry(1, 1, 4);
const material = (color, extra) => new THREE.MeshStandardMaterial({ color, roughness: 0.5, ...extra });
const glow = (color, intensity = 0.7) => material(color, { emissive: color, emissiveIntensity: intensity });
const M = {
  stone: material(C.stone), slate: material(C.roof, { roughness: 0.39 }),
  glaze: material(C.glaze, { roughness: 0.28, metalness: 0.28 }),
  timber: material(C.timber), bronze: material(C.bronze, { metalness: 0.42 }),
  clip: material(0x253349), cloth: material(C.cloth), armor: material(C.armor, { roughness: 0.36 }),
  silk: material(C.scarf, { roughness: 0.75 }), eye: glow(0xffcf9c, 1.5),
  skin: material(0xe9aa87), flame: glow(C.ember, 1.7), jade: glow(C.jade, 1.15),
  blade: material(0xbccce4, { metalness: 0.56, roughness: 0.26 }),
  danger: glow(0xff625e, 1.0), ink: material(0x252038),
  shadow: new THREE.MeshBasicMaterial({ color: 0x080c1b, transparent: true, opacity: 0.32, depthWrite: false }),
};
const point = (x, y, z) => new THREE.Vector3(x, y, z);
function mesh(parent, geo, mat, x, y, z, width, height, depth) {
  const model = new THREE.Mesh(geo, mat);
  model.position.set(x, y, z);
  model.scale.set(width, height, depth);
  parent.add(model);
  return model;
}
function box(parent, mat, x, y, z, w, h, d) {
  return mesh(parent, boxGeo, mat, x, y, z, w, h, d);
}
function group(parent, x = 0, y = 0, z = 0) {
  const node = new THREE.Group();
  node.position.set(x, y, z);
  parent.add(node);
  return node;
}
function bakeStatic(source, target) {
  source.updateMatrixWorld(true);
  const batches = new Map();
  const instances = [];
  source.traverse(node => {
    if (node.isInstancedMesh) instances.push(node);
    else if (node.isMesh) {
      const id = node.geometry.id + ':' + node.material.id;
      if (!batches.has(id)) batches.set(id, []);
      batches.get(id).push(node);
    }
  });
  for (const meshes of batches.values()) {
    const { geometry, material } = meshes[0];
    const batch = new THREE.InstancedMesh(geometry, material, meshes.length);
    meshes.forEach((item, index) => batch.setMatrixAt(index, item.matrixWorld));
    target.add(batch);
  }
  for (const node of instances) target.attach(node);
}

function lantern(parent, x, y, z, size = 1) {
  const node = group(parent, x, y, z);
  node.scale.setScalar(size);
  mesh(node, cylinderGeo, M.flame, 0, 0, 0, .21, .46, .21);
  for (const end of [-1, 1]) {
    mesh(node, cylinderGeo, M.bronze, 0, end * .24, 0, .24, .07, .24);
    box(node, M.timber, 0, end * .33, 0, .07, .14, .07);
  }
  for (let i = 0; i < 4; i++) {
    const angle = i * Math.PI / 2;
    box(node, M.bronze, Math.cos(angle) * .205, 0, Math.sin(angle) * .205, .027, .43, .027);
  }
}
function gate(parent, z) {
  const node = group(parent, 0, 0, -z);
  for (const side of [-1, 1]) {
    box(node, M.stone, side * 2.03, .17, 0, .66, .34, .63);
    box(node, M.timber, side * 2.03, 1.43, 0, .28, 2.65, .3).rotation.z = side * .09;
    lantern(node, side * 1.65, 1.95, 0, .85);
    box(node, M.glaze, side * 2.47, 3.16, 0, .85, .17, .83).rotation.z = side * .22;
  }
  box(node, M.glaze, 0, 3.08, 0, 4.2, .24, .91);
  box(node, M.timber, 0, 2.6, 0, 4.8, .18, .36);
  box(node, M.bronze, 0, 2.8, .27, .58, .5, .12);
  box(node, M.jade, 0, 2.8, .35, .27, .28, .045);
}
function rooftop(parent, { start, end }, index) {
  const length = end - start;
  const roof = group(parent, 0, 0, -(start + end) / 2);
  const width = RULES.roofWidth;
  box(roof, M.stone, 0, -3.03, 0, width - .44, 5.64, length - .24);
  box(roof, M.timber, 0, -.48, 0, width + .22, .43, length + .12);
  box(roof, M.slate, 0, -.16, 0, width, .31, length);
  const count = Math.round(length / .58);
  const slats = new THREE.InstancedMesh(boxGeo, M.glaze, count * 2);
  const matrix = new THREE.Matrix4();
  const tint = new THREE.Color();
  for (let i = 0; i < count; i++) {
    const z = (i + .5) * length / count - length / 2;
    for (const side of [-1, 1]) {
      const at = i * 2 + Number(side > 0);
      matrix.makeScale(width / 2 - .1, .055, length / count - .058);
      matrix.setPosition(side * width / 4, -.016, z + side * .02);
      slats.setMatrixAt(at, matrix);
      slats.setColorAt(at, tint.setScalar(.58 + ((i * 13 + index * 3) % 9) * .043));
    }
  }
  roof.add(slats);
  for (const side of [-1, 1]) {
    box(roof, M.clip, side * width / 2, .032, 0, .15, .19, length + .42);
    box(roof, M.bronze, side * (width / 2 - .11), .115, 0, .034, .041, length + .05);
    for (const z of [-length / 2 + .62, length / 2 - .62]) {
      box(roof, M.timber, side * (width / 2 + .02), .4, z, .17, .84, .22);
      lantern(roof, side * (width / 2 + .05), .99, z, .7);
    }
    for (let z = -length / 2 + 3; z < length / 2 - 2; z += 4) {
      box(roof, M.timber, side * (width / 2 - .15), -2.6, z, .17, 4.5, .27);
      box(roof, M.flame, side * (width / 2 - .17), -2.38, z + .69, .06, .49, .49);
    }
  }
  for (const z of [-length / 2 + .13, length / 2 - .13]) {
    box(roof, M.bronze, 0, .025, z, width - .25, .07, .1);
    box(roof, M.glaze, 0, -.62, z, width + .45, .15, .25);
  }
}
function shuriken(parent, mat, size) {
  const root = group(parent);
  root.scale.setScalar(size);
  mesh(root, cylinderGeo, M.bronze, 0, 0, 0, .17, .099, .17).rotation.x = Math.PI / 2;
  for (let i = 0; i < 4; i++) {
    const arm = group(root);
    arm.rotation.z = i * Math.PI / 2;
    mesh(arm, coneGeo, mat, 0, .22, 0, .15, .49, .095).rotation.z = -.2;
  }
  return root;
}
function obstacle(parent, item) {
  const node = group(parent, item.x, 0, -item.z);
  if (item.kind === 'j') {
    const gem = mesh(node, gemGeo, M.jade, 0, .78, 0, .28, .4, .24);
    const ring = mesh(node, ringGeo, M.bronze, 0, .67, 0, .42, .42, .42);
    ring.rotation.x = Math.PI / 2;
    return { node, spin: gem, ring };
  }
  if (item.kind === 's') {
    box(node, M.ink, 0, .08, 0, 1.21, .16, 1.45);
    for (let i = 0; i < 5; i++) {
      const x = (i % 3 - 1) * .34;
      const z = i < 3 ? -.35 : .31;
      mesh(node, coneGeo, M.blade, x, .37, z, .2, .57, .2);
      mesh(node, coneGeo, M.danger, x, .65, z, .067, .19, .067);
    }
  } else if (item.kind === 'n') {
    box(node, M.timber, 0, .11, 0, 1.08, .22, .76);
    mesh(node, sphereGeo, M.ink, 0, .64, 0, .46, .64, .34);
    mesh(node, sphereGeo, M.armor, 0, 1.11, 0, .45, .21, .42);
    box(node, M.danger, 0, .92, .3, .53, .11, .08);
    box(node, M.bronze, 0, .35, .32, .51, .16, .075);
    const blade = box(node, M.blade, .45, .7, .19, .12, .85, .11);
    blade.rotation.z = -.36;
  } else {
    const bolt = shuriken(node, M.danger, .79);
    bolt.position.y = .61;
    const trail = mesh(node, coneGeo, M.danger, 0, .59, -.64, .12, 1.15, .13);
    trail.rotation.x = -Math.PI / 2;
    return { node, spin: bolt, trail };
  }
  return { node };
}
function ninja(parent) {
  const root = group(parent);
  const body = group(root, 0, 1, 0);
  mesh(body, sphereGeo, M.cloth, 0, .15, 0, .37, .5, .27);
  box(body, M.armor, 0, .12, .17, .48, .4, .22);
  box(body, M.bronze, 0, -.15, .02, .57, .13, .43);
  box(body, M.silk, 0, .46, .02, .54, .13, .45);
  mesh(body, sphereGeo, M.cloth, 0, .83, -.03, .4, .4, .35);
  mesh(body, sphereGeo, M.skin, 0, .83, -.27, .292, .113, .104);
  for (const x of [-.11, .11]) {
    box(body, M.ink, x, .845, -.367, .092, .037, .028);
    box(body, M.eye, x, .844, -.384, .048, .018, .019);
    mesh(body, sphereGeo, M.armor, x * 3.18, .29, 0, .19, .17, .26);
  }
  const scabbard = box(body, M.ink, .12, .14, .29, .13, 1.1, .13);
  scabbard.rotation.z = -.69;
  const pommel = box(body, M.bronze, -.22, .59, .31, .13, .22, .14);
  pommel.rotation.z = -.69;
  const scarf = Array.from({ length: 5 }, (_, i) =>
    box(body, M.silk, .17, .43, .28, .17 - i * .018, .065, .32));
  const arms = [], legs = [];
  for (const side of [-1, 1]) {
    const arm = group(body, side * .4, .27, 0);
    mesh(arm, sphereGeo, M.cloth, 0, -.27, 0, .14, .36, .13);
    box(arm, M.armor, 0, -.35, 0, .25, .2, .24);
    mesh(arm, sphereGeo, M.skin, 0, -.59, 0, .105, .13, .1);
    arms.push(arm);
    const leg = group(root, side * .19, .86, 0);
    mesh(leg, sphereGeo, M.cloth, 0, -.27, 0, .19, .34, .18);
    const shin = group(leg, 0, -.46, 0);
    box(shin, M.armor, 0, -.16, 0, .25, .32, .24);
    box(shin, M.cloth, 0, -.32, -.085, .27, .15, .43);
    legs.push({ leg, shin });
  }
  return { root, body, scarf, arms, legs };
}

function moonTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext('2d');
  const halo = ctx.createRadialGradient(128, 128, 40, 128, 128, 126);
  halo.addColorStop(0, '#ffd8ae90');
  halo.addColorStop(.34, '#dca5a237');
  halo.addColorStop(1, '#b69ded00');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, 256, 256);
  const disk = ctx.createLinearGradient(95, 77, 155, 181);
  disk.addColorStop(0, '#fff5d7');
  disk.addColorStop(1, '#edaa9b');
  ctx.fillStyle = disk;
  ctx.beginPath();
  ctx.arc(128, 128, 49, 0, Math.PI * 2);
  ctx.fill();
  ctx.save();
  ctx.clip();
  for (let i = 0; i < 42; i++) {
    ctx.fillStyle = i % 2 ? '#fdebd140' : '#ab6d8740';
    ctx.beginPath();
    ctx.ellipse(128 + Math.sin(i * 63) * 51, 128 + Math.cos(i * 93) * 51, 2 + i % 13, 1 + i % 7, -.3, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
function skyline(parent) {
  const silhouette = new THREE.MeshBasicMaterial({ color: 0x222946 });
  const ridge = new THREE.MeshBasicMaterial({ color: 0x343e61 });
  for (let i = 0; i < 30; i++) {
    const side = i % 2 ? 1 : -1;
    const x = side * (8 + (i * 13 % 17) * .95);
    const z = -i * 5.9 - 8;
    const height = 2.8 + (i * 31 % 14) * .48;
    const base = -4.2 - (i % 4) * .6;
    const house = group(parent, x, base, z);
    const width = 2.6 + i % 3;
    box(house, silhouette, 0, (height - 8) / 2, 0, width, height + 8, width);
    for (let floor = 0; floor <= i % 3; floor++) {
      const y = height + floor * 1.2;
      const size = width + 1.6 - floor * .67;
      box(house, silhouette, 0, y - .4, 0, size - 1.17, .95, size - 1.25);
      const cap = mesh(house, skylineRoof, ridge, 0, y + .17, 0, size * .71, .8, size * .71);
      cap.rotation.y = Math.PI / 4;
      for (const lit of [-1, 1]) {
        box(house, floor % 2 ? M.bronze : M.flame, lit * size * .19, y - .46, (size - 1.22) / 2, .17, .26, .06);
      }
    }
  }
}
const effectColors = {
  jump: 0xa7c7f7, double: 0x75ffde, land: 0xc0a4b5, dash: 0xff876e, jade: C.jade,
  vault: 0xffca8a, hit: 0xffa66c, dodge: 0xff8c74, gameover: 0xff6862, victory: 0xffcb86,
};
const particleGeo = new THREE.TetrahedronGeometry(1);
const MAX_PARTICLES = 220;
const tmp = new THREE.Object3D();
const canvasSizeChanged = (canvas, width, height, ratio) =>
  canvas.width !== Math.floor(width * ratio) || canvas.height !== Math.floor(height * ratio);

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.webgl = new THREE.WebGLRenderer({ canvas, antialias: false });
    this.context = this.webgl.getContext();
    const adapter = this.context.getExtension('WEBGL_debug_renderer_info');
    const rendererName = adapter ? this.context.getParameter(adapter.UNMASKED_RENDERER_WEBGL) : '';
    this.pixelLimit = /swiftshader|llvmpipe|software/i.test(rendererName) ? 420_000 : 840_000;
    this.webgl.outputColorSpace = THREE.SRGBColorSpace;
    this.webgl.toneMapping = THREE.ACESFilmicToneMapping;
    this.webgl.toneMappingExposure = 1.24;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(C.sky);
    new THREE.TextureLoader().load('./assets/bg.jpg', texture => {
      const night = document.createElement('canvas');
      night.width = texture.image.width;
      night.height = texture.image.height;
      const context = night.getContext('2d');
      context.drawImage(texture.image, 0, 0);
      context.globalCompositeOperation = 'multiply';
      context.fillStyle = '#6073b6';
      context.fillRect(0, 0, night.width, night.height);
      texture.image = night;
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.needsUpdate = true;
      this.scene.background = texture;
      this.scene.backgroundIntensity = .23;
      this.fitBackground();
    });
    this.scene.fog = new THREE.FogExp2(C.fog, .027);
    this.scene.add(new THREE.HemisphereLight(0xc9dbff, 0x796277, 2.1));
    this.moonlight = new THREE.DirectionalLight(0xc1d7ff, 2.05);
    this.moonlight.position.set(-5, 9, -4);
    this.scene.add(this.moonlight);
    const rim = new THREE.DirectionalLight(0xffb091, 1.25);
    rim.position.set(4, 4, 7);
    this.scene.add(rim);
    this.camera = new THREE.PerspectiveCamera(48, 1, .12, 145);
    this.scenery = group(this.scene);
    const buildings = new THREE.Group();
    skyline(buildings);
    bakeStatic(buildings, this.scenery);
    this.moon = new THREE.Sprite(new THREE.SpriteMaterial({ map: moonTexture(), transparent: true, fog: false, toneMapped: false, depthWrite: false }));
    this.moon.scale.set(20, 20, 1);
    this.scene.add(this.moon);
    this.world = group(this.scene);
    this.hero = ninja(this.scene);
    this.shadow = mesh(this.scene, sphereGeo, M.shadow, 0, .025, 0, .57, .018, .7);
    this.stars = Array.from({ length: 4 }, () => shuriken(this.scene, M.blade, .63));
    const motePositions = [];
    for (let i = 0; i < 290; i++) {
      motePositions.push(Math.sin(i * 21.53) * 16, 1.4 + (i * 11 % 63) / 10, -(i * 13 % 175) + 8);
    }
    const moteGeo = new THREE.BufferGeometry();
    moteGeo.setAttribute('position', new THREE.Float32BufferAttribute(motePositions, 3));
    this.motes = new THREE.Points(moteGeo, new THREE.PointsMaterial({ color: 0xffcbb4, size: .052, transparent: true, opacity: .63, depthWrite: false }));
    this.scene.add(this.motes);
    this.particleMesh = new THREE.InstancedMesh(particleGeo, new THREE.MeshBasicMaterial(), MAX_PARTICLES);
    this.particleMesh.frustumCulled = false;
    this.scene.add(this.particleMesh);
    this.particles = [];
    this.clock = 0;
    this.shake = 0;
    this.throwPose = 0;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.resize();
  }

  resize() {
    const { clientWidth: width, clientHeight: height } = this.canvas;
    this.camera.aspect = width / Math.max(1, height);
    this.camera.updateProjectionMatrix();
    const pixelBudget = Math.sqrt(this.pixelLimit / Math.max(1, width * height));
    const ratio = Math.min(devicePixelRatio || 1, 1.65, pixelBudget);
    if (ratio !== this.webgl.getPixelRatio()) this.webgl.setPixelRatio(ratio);
    if (canvasSizeChanged(this.canvas, width, height, ratio)) this.webgl.setSize(width, height, false);
    this.fitBackground();
  }

  fitBackground() {
    const texture = this.scene.background;
    if (!texture?.isTexture) return;
    const scale = this.camera.aspect / (texture.image.width / texture.image.height);
    texture.repeat.set(Math.min(scale, 1), Math.min(1 / scale, 1));
    texture.offset.set((1 - texture.repeat.x) / 2, (1 - texture.repeat.y) * .72);
  }

  setCourse(run) {
    this.world.traverse(node => {
      if (node.isInstancedMesh) node.dispose();
    });
    this.world.clear();
    const course = new THREE.Group();
    run.course.roofs.forEach((roof, index) => rooftop(course, roof, index));
    gate(course, run.course.finish);
    bakeStatic(course, this.world);
    this.obstacles = run.course.objects.map(item => obstacle(this.world, item));
    this.moonlight.color.setHex(run.stage.tint);
    this.particles.length = 0;
    this.shake = this.throwPose = 0;
  }

  burst(type, x, y, z) {
    const color = effectColors[type];
    if (!color) return;
    const count = type === 'victory' ? 35 : type === 'land' ? 7 : 14;
    for (let i = 0; i < count && this.particles.length < MAX_PARTICLES; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = .7 + Math.random() * 3.2;
      const life = .24 + Math.random() * .47;
      this.particles.push({
        x, y: y + .15, z, vx: Math.cos(angle) * speed, vy: .6 + Math.random() * 3,
        vz: Math.sin(angle) * speed, life, max: life, size: .035 + Math.random() * .11,
        color: new THREE.Color(color),
      });
    }
  }

  render(run, dt, events, popup) {
    if (this.context.isContextLost()) return;
    this.clock += dt;
    for (const event of events) {
      this.burst(event.type, event.x, event.y, -event.z);
      if (event.type === 'throw') this.throwPose = .24;
      if (!this.reduced && ['dash', 'hit', 'land', 'gameover'].includes(event.type)) {
        this.shake = event.type === 'gameover' ? .26 : .12;
      }
    }
    this.shake = Math.max(0, this.shake - dt * .62);
    this.throwPose = Math.max(0, this.throwPose - dt);
    const { player: p } = run;
    const title = run.phase === 'title';
    const px = title ? -.5 : p.x;
    const pz = -p.z;
    const py = Math.max(-3.2, p.y);
    const stride = title ? this.clock * 2.2 : run.time * (run.stage.speed + 5);
    const air = !title && !p.grounded;
    const pace = title ? .17 : air ? .22 : .76;
    this.hero.root.position.set(px, py, pz);
    this.hero.root.rotation.y = title ? 2.55 + Math.sin(this.clock) * .1 : (px - p.lane * RULES.laneWidth) * .22;
    this.hero.body.position.y = 1 + Math.sin(stride * 2) * (title ? .025 : .075);
    this.hero.body.rotation.x = run.dash > 0 ? .6 : title ? -.09 : .19;
    for (let i = 0; i < 2; i++) {
      const swing = Math.sin(stride + i * Math.PI);
      this.hero.arms[i].rotation.x = i === 1 && this.throwPose > 0 ? -1.45 : -swing * pace - (air ? 1.05 : .13);
      this.hero.legs[i].leg.rotation.x = swing * pace + (air ? .72 : 0);
      this.hero.legs[i].shin.rotation.x = air ? -.82 : -.12 - Math.max(0, -swing) * pace;
    }
    this.hero.scarf.forEach((piece, i) => {
      const wave = Math.sin(this.clock * 11 - i * .75);
      piece.position.set(.17 + i * .085 + wave * i * .014, .44 + i * .045 + wave * i * .023, .27 + i * .24);
      piece.rotation.x = .18 + wave * .22;
      piece.rotation.y = .32 + wave * .095;
    });
    this.shadow.visible = run.course.roofs.some(roof => p.z >= roof.start && p.z <= roof.end);
    this.shadow.position.set(px, .028, pz);
    this.shadow.scale.set(.55 + Math.max(0, py) * .13, .022, .71 + Math.max(0, py) * .12);
    this.shadow.material.opacity = .36 / (1 + Math.max(0, py));
    run.course.objects.forEach((item, i) => {
      const { node, spin, ring, trail } = this.obstacles[i];
      node.visible = item.active && item.z > p.z - 13 && item.z < p.z + 78;
      node.position.z = -item.z;
      if (spin) spin.rotation[item.kind === 'j' ? 'y' : 'z'] = this.clock * (item.kind === 'j' ? 2.8 : 13) + i;
      if (ring) spin.position.y = .79 + .12 * Math.sin(this.clock * 4 + i);
      if (trail) trail.visible = item.launched;
    });
    this.stars.forEach((model, i) => {
      const star = run.stars[i];
      model.visible = Boolean(star);
      if (star) {
        model.position.set(star.x, star.y, -star.z);
        model.rotation.z = star.age * 27;
      }
    });
    if (run.dash > 0 && dt && Math.random() > .48) this.burst('dash', px, py + .25, pz + .45);
    this.updateParticles(dt);
    if (title) {
      const pan = Math.sin(this.clock * .46) * .16;
      this.camera.position.set(.8 + pan, 2.65, pz + 6.3);
      this.camera.lookAt(-.82, .14, pz - 2);
    } else {
      const shake = Math.sin(this.clock * 121) * this.shake;
      const lift = Math.max(0, py) * .37;
      this.camera.position.set(px * .26 + shake, 4.85 + lift, pz + 7.1);
      this.camera.lookAt(px * .16, .54 + lift + shake, pz - 7.6);
    }
    this.motes.position.y = Math.sin(this.clock * .54) * .42;
    this.camera.updateMatrixWorld();
    this.moon.position.set(title ? .5 : .62, title ? .64 : .79, .3)
      .unproject(this.camera).sub(this.camera.position).normalize().multiplyScalar(55).add(this.camera.position);
    for (const event of events) {
      if (!event.value && event.type !== 'warning') continue;
      const screen = point(event.x, event.y + .95, -event.z).project(this.camera);
      if (screen.z < 1 && Math.abs(screen.x) < .96 && Math.abs(screen.y) < .93) {
        popup(event, (screen.x + 1) * 50, (1 - screen.y) * 50);
      }
    }
    this.webgl.render(this.scene, this.camera);
  }

  updateParticles(dt) {
    this.particles = this.particles.filter(p => p.life > dt);
    this.particles.forEach((p, i) => {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.vy -= 5 * dt;
      tmp.position.set(p.x, p.y, p.z);
      tmp.rotation.set(i + p.life * 4, p.life * 9, 0);
      tmp.scale.setScalar(p.size * (p.life / p.max));
      tmp.updateMatrix();
      this.particleMesh.setMatrixAt(i, tmp.matrix);
      this.particleMesh.setColorAt(i, p.color);
    });
    this.particleMesh.count = this.particles.length;
    this.particleMesh.instanceMatrix.needsUpdate = true;
    if (this.particleMesh.instanceColor) this.particleMesh.instanceColor.needsUpdate = true;
  }
}

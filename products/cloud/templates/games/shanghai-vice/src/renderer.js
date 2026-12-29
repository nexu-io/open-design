import * as THREE from '../vendor/three.module.min.js';
import { DRIVERS, PALETTE as P, ROAD, STAGES, randomFrom } from './config.js';

const materials = new Map();
const box = new THREE.BoxGeometry(1, 1, 1);
const ball = new THREE.SphereGeometry(1, 16, 10);
const cylinder = new THREE.CylinderGeometry(1, 1, 1, 14);
const gold = P.gold;
const cyan = P.cyan;

function surface(color, glow = false) {
  const id = color + '_' + glow;
  if (!materials.has(id)) {
    materials.set(id, glow ? new THREE.MeshBasicMaterial({ color }) :
      new THREE.MeshStandardMaterial({ color, roughness: .37, metalness: .25 }));
  }
  return materials.get(id);
}

function part(group, geometry, color, x, y, z, w, h, d, glow = false) {
  const mesh = new THREE.Mesh(geometry, surface(color, glow));
  mesh.position.set(x, y, z);
  mesh.scale.set(w, h, d);
  group.add(mesh);
  return mesh;
}

function block(group, color, x, y, z, w, h, d, glow = false) {
  return part(group, box, color, x, y, z, w, h, d, glow);
}

function loft(sections) {
  const vertices = [];
  for (const [z, width, bottom, top, shoulder] of sections) {
    vertices.push(-width, bottom, z, width, bottom, z, width * shoulder, top, z, -width * shoulder, top, z);
  }
  const indices = [0, 1, 2, 0, 2, 3];
  for (let i = 4; i < vertices.length / 3; i += 4) {
    for (let j = 0; j < 4; j++) {
      const a = i - 4 + j, b = i - 4 + (j + 1) % 4;
      indices.push(a, a + 4, b, b, a + 4, b + 4);
    }
  }
  const last = vertices.length / 3 - 4;
  indices.push(last, last + 2, last + 1, last, last + 3, last + 2);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setIndex(indices.reverse());
  
  const flat = geometry.toNonIndexed();
  flat.computeVertexNormals();
  return flat;
}

const bodyShape = loft([[-3.05, 1.38, .42, .74, .91], [-2.32, 1.68, .43, .95, .88],
  [-.6, 1.62, .48, 1.02, .92], [1.1, 1.71, .46, 1.12, .89], [2.72, 1.59, .53, 1.04, .95]]);
const cabinShape = loft([[-1.54, 1.19, .94, 1.02, .9], [-.46, 1.15, .96, 1.67, .77],
  [.55, 1.17, .97, 1.67, .77], [1.68, 1.23, .98, 1.08, .91]]);

function car(color, police = false) {
  const group = new THREE.Group();
  part(group, bodyShape, color, 0, 0, 0, 1, 1, 1);
  part(group, cabinShape, 0x273148, 0, 0, 0, 1, 1, 1);
  block(group, color, 0, 1.67, .03, 1.76, .06, .99);
  block(group, 0x181824, 0, .4, 2.69, 2.85, .25, .23);
  block(group, 0x181824, 0, .36, -2.87, 2.94, .17, .32);
  block(group, 0xffd5aa, 0, .67, 2.845, .52, .13, .035, true);
  for (const side of [-1, 1]) {
    block(group, 0xff233f, side * .95, .82, 2.72, 1.05, .125, .08, true);
    block(group, 0xff987e, side * 1.09, .84, 2.77, .54, .046, .012, true);
    block(group, 0xffeacf, side * 1.03, .68, -2.99, .58, .11, .08, true);
    block(group, 0x292531, side * 1.56, .53, .15, .13, .23, 2.18);
    block(group, color, side * 1.45, 1.21, -.71, .32, .13, .36);
    for (const depth of [-1.86, 1.77]) {
      const tire = part(group, cylinder, 0x14141d, side * 1.51, .53, depth, .53, .44, .53);
      tire.rotation.z = Math.PI / 2;
      const hub = part(group, cylinder, 0x8190ab, side * 1.745, .53, depth, .31, .055, .31);
      hub.rotation.z = Math.PI / 2;
      for (let i = 0; i < 5; i++) {
        const spoke = block(group, 0x233042, side * 1.78, .53, depth, .025, .55, .045);
        spoke.rotation.x = i * Math.PI / 5;
      }
    }
  }
  group.userData.body = group.children[0];
  if (police) {
    block(group, 0x111728, 0, 1.75, 0, 1.86, .16, .28);
    group.userData.lights = [-1, 1].map((side, i) =>
      block(group, i ? cyan : P.red, side * .55, 1.86, 0, .77, .14, .29, true));
  } else {
    for (const side of [-1, 1]) block(group, 0x262532, side * .98, 1.2, 2.04, .12, .43, .26);
    block(group, color, 0, 1.46, 2.13, 3.15, .11, .47);
  }
  return group;
}

function mecha() {
  const group = new THREE.Group();
  const dark = 0x263646;
  const metal = 0x8198a7;
  block(group, dark, 0, 4.8, 0, 2.15, 1.2, 1.45);
  block(group, P.red, 0, 6.26, -.05, 2.93, 2.36, 1.87);
  block(group, dark, 0, 7.84, -.18, 1.16, 1.08, 1.2);
  block(group, cyan, 0, 7.95, -.8, .77, .13, .06, true);
  block(group, cyan, 0, 6.5, .92, 1.38, .36, .15, true);
  const limbs = [];
  for (const side of [-1, 1]) {
    const leg = new THREE.Group();
    leg.position.set(side * .79, 4.3, 0);
    group.add(leg);
    block(leg, metal, 0, -1.09, 0, .95, 2.24, 1.04);
    block(leg, P.red, 0, -2.61, 0, 1.15, 2.15, 1.27);
    block(leg, cyan, 0, -2.58, .65, .25, 1.35, .06, true);
    block(leg, dark, 0, -3.92, -.29, 1.34, .68, 1.99);
    limbs.push(leg);
    block(group, P.red, side * 2.06, 6.92, 0, 1.43, 1.28, 1.58);
    block(group, metal, side * 2.15, 5.47, -.06, .88, 1.91, .97);
    block(group, cyan, side * 2.09, 7.59, .3, .12, .52, .12, true);
    block(group, dark, side * .73, 6.98, 1.02, .68, 2.78, .67);
  }
  block(group, dark, 2.18, 4.83, -1.59, .65, .78, 3.34);
  block(group, cyan, 2.18, 5.24, -1.7, .23, .065, 2.44, true);
  group.userData.limbs = limbs;
  return group;
}

function runner() {
  const group = new THREE.Group();
  block(group, 0x272b3e, 0, 1.01, 0, .55, .74, .36);
  const jacket = block(group, P.red, 0, 1.36, .015, .66, .49, .38);
  part(group, ball, 0xf7ba90, 0, 1.81, -.02, .19, .22, .18);
  part(group, ball, 0x272b3e, 0, 1.93, .01, .2, .12, .18);
  const legs = [-1, 1].map(side => block(group, 0x30334a, side * .16, .41, 0, .24, .82, .27));
  group.userData = { jacket, legs };
  return group;
}

const skyMaterial = new THREE.ShaderMaterial({
  depthTest: false, depthWrite: false, blending: THREE.CustomBlending,
  blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  vertexShader: 'varying vec2 p; void main(){p=uv; gl_Position=vec4(position.xy*2.0,0.,1.);}',
  fragmentShader: `
    varying vec2 p;
    void main() {
      vec3 dusk=mix(vec3(.76,.33,.28),vec3(.17,.14,.29),smoothstep(.28,.94,p.y));
      float glow=exp(-3.4*distance(p,vec2(.73,.48)));
      dusk+=vec3(.37,.13,.01)*glow;
      float clouds=sin(92.*p.y+sin(p.x*12.)*1.2)*sin(40.*p.y-p.x*4.);
      dusk+=max(0.,clouds)*(1.-smoothstep(.45,.83,p.y))*vec3(.075,.039,.041);
      gl_FragColor=vec4(dusk, .96-smoothstep(.65,1.,p.y)*.22);
    }
  `,
});

function makeShadow() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(32, 32, 2, 32, 32, 32);
  gradient.addColorStop(0, 'rgba(7,5,17,.86)');
  gradient.addColorStop(.52, 'rgba(8,5,20,.5)');
  gradient.addColorStop(1, 'rgba(8,5,20,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 64, 64);
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(7.9, 10.4),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(canvas), transparent: true, depthWrite: false }));
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = .031;
  return mesh;
}

function drawSegment(group, index) {
  const rng = randomFrom(8021 + index * 137);
  const length = ROAD.segment;
  const slots = new Map();
  function stamp(color, x, y, z, w, h, d, glow = false) {
    const id = color + '_' + glow;
    if (!slots.has(id)) slots.set(id, { material: surface(color, glow), instances: [] });
    slots.get(id).instances.push([x, y, z, w, h, d]);
  }
  stamp(P.road, 0, -.26, 0, 25, .5, length);
  stamp(0x393347, 0, -.015, 0, 23.7, .02, length);
  stamp(P.stone, -21, -.19, 0, 17, .64, length);
  stamp(0x685052, 17.5, -.14, 0, 10, .56, length);
  stamp(P.river, 83, -.6, 0, 121, .12, length);
  stamp(0x554158, 152, -.41, 0, 37, 1, length);
  stamp(P.ivory, -11.5, .009, 0, .11, .017, length);
  stamp(P.ivory, 11.5, .009, 0, .11, .017, length);
  stamp(0xcc895e, -.15, .02, 0, .075, .012, length);
  stamp(0xcc895e, .15, .02, 0, .075, .012, length);
  stamp(0x917386, 21.5, 1.08, 0, .24, .13, length);
  stamp(0x594d65, 21.5, .4, 0, .4, .48, length);
  for (let z = -50; z < 55; z += 10) {
    for (const x of [-5.6, 5.6]) stamp(0xd4b6a8, x, .008, z, .105, .012, 4.8);
    stamp(0x7b697c, 21.5, .62, z, .29, 1.26, .26);
    stamp(0xa78386, 16.5, .16, z, 7.3, .055, .055);
  }
  for (let z = -40; z <= 42; z += 27.5) {
    for (const x of [-14.5, 19.3]) {
      stamp(0x353143, x, 2.6, z, .19, 5.2, .19);
      stamp(0x352e43, x, 5.25, z, .92, .09, .2);
      stamp(gold, x, 5.17, z, .57, .11, .29, true);
      stamp(0xa9755c, Math.sign(x) * 10.2, .012, z + 1.4, .11, .009, 4);
    }
  }
  for (const z of [-39, 0, 39]) {
    const h = 8 + rng() * 8;
    const facade = index % 2 ? 0x6d514e : 0x745959;
    stamp(facade, -23, h / 2, z, 13, h, 33);
    stamp(0x554153, -23, h + .38, z, 14, .76, 34);
    stamp(0x463950, -24.5, h + 1.2, z, 10, 1.25, 24);
    for (let column = -12; column <= 12; column += 4) {
      stamp(0xa47b71, -16.42, h / 2, z + column - 1.6, .36, h, .29);
      for (let floor = 2.4; floor < h - .8; floor += 3) {
        stamp(rng() > .31 ? P.window : 0x69516a, -16.34, floor, z + column, .065, 1.05, 1.18, true);
      }
    }
  }
  for (let i = 0; i < 11; i++) {
    const x = 129 + rng() * 98, z = -52 + rng() * 108;
    const h = 14 + rng() ** 1.5 * 55, w = 5 + rng() * 13, d = 5 + rng() * 12;
    const facade = [0x55475f, 0x6b5269, 0x50465f, 0x7b626e][i % 4];
    stamp(facade, x, h / 2, z, w, h, d);
    stamp(facade, x, h + 1.5, z, w * .67, 3, d * .66);
    stamp(i % 3 === 0 ? gold : P.blueWindow, x - w * .5, h - .2, z, .12, .12, d, true);
    for (let y = 3; y < h - 1; y += 3.1) {
      for (let j = -d * .35; j < d * .4; j += 2.7) if (rng() > .27) {
        stamp(i % 3 === 0 ? gold : P.blueWindow, x - w * .507, y, z + j, .085, .31, .83, true);
      }
    }
  }
  for (let i = 0; i < 74; i++) {
    stamp(i % 3 === 0 ? 0x87576a : 0x50435e, 25 + rng() * 107, -.53 + rng() * .03,
      -54 + rng() * 108, .08 + rng() * .74, .018, .5 + rng() * 7, true);
  }
  const dummy = new THREE.Object3D();
  for (const { material, instances } of slots.values()) {
    const meshes = new THREE.InstancedMesh(box, material, instances.length);
    instances.forEach(([x, y, z, w, h, d], i) => {
      dummy.position.set(x, y, z);
      dummy.scale.set(w, h, d);
      dummy.updateMatrix();
      meshes.setMatrixAt(i, dummy.matrix);
    });
    group.add(meshes);
  }
}

function landmark() {
  const group = new THREE.Group();
  part(group, cylinder, 0x786577, 0, 30, 0, 1.46, 60, 1.46);
  for (const [height, radius] of [[19, 7], [45, 5.1], [57, 2.3]]) {
    part(group, ball, 0xa64c6f, 0, height, 0, radius, radius * .88, radius);
    const ring = part(group, new THREE.TorusGeometry(radius, .18, 6, 35), 0xffa4b3, 0, height, 0, 1, 1, 1, true);
    ring.rotation.x = Math.PI / 2;
  }
  part(group, cylinder, 0xaa8199, 0, 62.5, 0, .32, 13, .32);
  part(group, ball, 0xffb3a4, 0, 69, 0, .55, .55, .55, true);
  for (const angle of [0, 2.09, 4.19]) {
    const leg = part(group, cylinder, 0x786577, Math.cos(angle) * 3, 8.5, Math.sin(angle) * 3, .7, 18, .7);
    leg.rotation.z = Math.cos(angle) * .35;
    leg.rotation.x = -Math.sin(angle) * .35;
  }
  return group;
}

function gate() {
  const group = new THREE.Group();
  const edge = ROAD.gateWidth;
  for (const side of [-1, 1]) {
    block(group, 0x252338, side * edge, 2.25, 0, .4, 4.5, .45);
    block(group, gold, side * edge, 2.25, .25, .13, 4.49, .04, true);
    block(group, gold, side * edge, .15, 0, .7, .055, 5, true);
  }
  block(group, 0x22243a, 0, 4.55, 0, edge * 2 + .45, .48, .52);
  block(group, gold, 0, 4.73, .28, edge * 2 + .42, .1, .08, true);
  for (let i = -2; i <= 2; i++) {
    block(group, gold, i * .62 - .11, 4.49, .28, .052, .21, .035, true).rotation.z = .55;
    block(group, gold, i * .62 + .01, 4.49, .28, .052, .21, .035, true).rotation.z = -.55;
  }
  const base = new THREE.Mesh(new THREE.PlaneGeometry(edge * 2, 10),
    new THREE.MeshBasicMaterial({ color: gold, opacity: .11, transparent: true, depthWrite: false }));
  base.rotation.x = -Math.PI / 2;
  base.position.y = .025;
  group.add(base);
  return group;
}

function barrier() {
  const group = new THREE.Group();
  block(group, 0x4c4e64, 0, .48, 0, 4.23, .96, 1.2);
  for (let i = -3; i <= 3; i++) block(group, gold, i * .58, .64, .62, .2, .55, .045, true).rotation.z = -.49;
  for (const x of [-1.65, 1.65]) block(group, P.red, x, 1.05, 0, .28, .19, .25, true);
  return group;
}

const trafficColors = [0x697d9b, 0xd69f69, 0x496f77, 0x828296];

function lettering(text, color) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 76;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#221f32';
  ctx.fillRect(0, 0, 512, 76);
  ctx.strokeStyle = color;
  ctx.lineWidth = 5;
  ctx.strokeRect(3, 3, 506, 70);
  ctx.fillStyle = color;
  ctx.font = '700 34px system-ui';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 256, 38);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return new THREE.Mesh(new THREE.PlaneGeometry(13.8, 2.05),
    new THREE.MeshBasicMaterial({ map: texture }));
}

export function createRenderer(canvas, popups) {
  const gpu = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  gpu.outputColorSpace = THREE.SRGBColorSpace;
  gpu.setClearColor(P.night);
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(P.fog, .0036);
  const bg = new THREE.TextureLoader().load('./assets/bg.jpg');
  bg.colorSpace = THREE.SRGBColorSpace;
  scene.background = bg;
  const sky = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), skyMaterial);
  sky.frustumCulled = false;
  sky.renderOrder = -1000;
  scene.add(sky);

  const camera = new THREE.PerspectiveCamera(57, 1, .1, 650);
  scene.add(new THREE.HemisphereLight(0xffd0c4, 0x7179ba, 2.2));
  const dusk = new THREE.DirectionalLight(0xffab78, 2.4);
  dusk.position.set(17, 18, -31);
  const rim = new THREE.DirectionalLight(0xa9c9ff, 1.7);
  rim.position.set(-4, 14, 26);
  scene.add(dusk, rim);

  const world = new THREE.Group();
  const objects = new THREE.Group();
  const actor = new THREE.Group();
  const shadow = makeShadow();
  const streetCar = car(P.red);
  const robot = mecha();
  const pedestrian = runner();
  actor.add(streetCar, robot, pedestrian);
  scene.add(world, objects, actor, shadow);
  const city = new Map();
  const towers = [landmark(), landmark()];
  for (const tower of towers) world.add(tower);
  const glints = new THREE.Group();
  const smallGlow = new THREE.IcosahedronGeometry(1, 0);
  const sparks = [];
  const rays = [];
  const labels = [];
  const shooting = new THREE.CylinderGeometry(1, 1, 1, 8);
  const aim = new THREE.Group();
  for (const x of [-1.1, 1.1]) block(aim, cyan, x, 0, 0, .65, .065, .065, true);
  for (const y of [-1.1, 1.1]) block(aim, cyan, 0, y, 0, .065, .65, .065, true);
  scene.add(glints, aim);
  let viewedGame, actorModels, tracking = 0, shake = 0, clock = 0;
  let width = 0, height = 0;

  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (w === width && h === height) return;
    width = w;
    height = h;
    if (!w || !h) return;
    const ratio = Math.min(devicePixelRatio, 1.45, Math.sqrt(1750000 / (w * h)));
    gpu.setPixelRatio(ratio);
    gpu.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  function entityModel(entity) {
    if (entity.type === 'barrier') return barrier();
    if (entity.type === 'police') return car(0x52658a, true);
    return car(entity.color === -1 ? DRIVERS[entity.driver ?? 0].color : trafficColors[entity.color]);
  }

  function setup(game) {
    if (viewedGame === game) return;
    viewedGame = game;
    tracking = game.player.x;
    shake = 0;
    objects.traverse(node => {
      if (node.material?.map) {
        node.material.map.dispose();
        node.material.dispose();
        node.geometry.dispose();
      }
    });
    objects.clear();
    glints.clear();
    sparks.length = rays.length = labels.length = 0;
    popups.replaceChildren();
    actorModels = new Map();
    for (const item of game.gates) {
      const model = gate();
      model.position.set(item.x, 0, item.z);
      actorModels.set(item, model);
      objects.add(model);
    }
    const sign = lettering('FINISH  /  ' + STAGES[game.level].name.toUpperCase(), '#ffbb8e');
    sign.position.set(0, 6.15, game.finish);
    objects.add(sign);
    for (const side of [-1, 1]) block(objects, gold, side * 11.3, 3.1, game.finish, .17, 6.2, .17, true);
    const stripe = block(objects, P.ivory, 0, .02, game.finish, 23, .018, 1.2, true);
    stripe.material = surface(cyan, true);
    for (const [x, z] of [[-10.9, -54], [11, -278], [11, -535]]) {
      const marker = lettering(z === -54 ? '外灘  /  THE BUND' : z === -278 ? '黃浦  /  HUANGPU' : '浦東  /  PUDONG', '#ffab89');
      marker.scale.setScalar(.58);
      marker.position.set(x, 6.5, z);
      objects.add(marker);
    }
  }

  function cityAt(z) {
    const current = Math.round(z / ROAD.segment);
    for (const [index, group] of city) {
      if (index >= current - 5 && index <= current + 1) continue;
      world.remove(group);
      group.traverse(child => { if (child.isInstancedMesh) child.dispose(); });
      city.delete(index);
    }
    for (let index = current - 5; index <= current + 1; index++) {
      if (city.has(index)) continue;
      const group = new THREE.Group();
      group.position.z = index * ROAD.segment;
      drawSegment(group, index);
      city.set(index, group);
      world.add(group);
    }
    const skyline = Math.floor(-z / 410);
    towers.forEach((tower, i) => tower.position.set(137 + (skyline + i) % 2 * 14, 0, -(skyline + i) * 410 - 188));
  }

  function updateObjects(game, title) {
    for (const item of [...game.gates, ...game.entities]) {
      let model = actorModels.get(item);
      if (!model) {
        model = entityModel(item);
        actorModels.set(item, model);
        objects.add(model);
      }
      const gap = game.player.z - item.z;
      model.visible = !item.dead && !item.used && gap > -40 && gap < 430;
      if (item.type) {
        model.position.set(item.x, 0, item.z);
        if (item.type === 'police') {
          model.visible &&= !title && game.elapsed >= item.delay;
          model.userData.lights.forEach((light, index) => {
            light.visible = (Math.floor(clock * 9) + index) % 2 === 0;
          });
        }
      }
    }
  }

  function burst(event, count, color, speed) {
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const force = speed * (.37 + Math.random() * .7);
      const glint = new THREE.Mesh(smallGlow, surface(color, true));
      glint.position.set(event.x, .5 + Math.random() * (event.type === 'transform' ? 5 : 2), event.z);
      const size = .06 + Math.random() * .17;
      glints.add(glint);
      sparks.push({ glint, x: Math.cos(angle) * force, z: Math.sin(angle) * force,
        y: 1 + Math.random() * 11, life: .27 + Math.random() * .55, size });
    }
  }

  function ray(event) {
    const start = new THREE.Vector3(event.x + 2, 4.9, event.z - 2.2);
    const end = new THREE.Vector3(event.targetX, 1.1, event.targetZ);
    const vector = end.clone().sub(start);
    const mesh = new THREE.Mesh(shooting, surface(cyan, true));
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), vector.clone().normalize());
    mesh.position.copy(start).lerp(end, .5);
    mesh.scale.set(.13, vector.length(), .13);
    glints.add(mesh);
    rays.push({ mesh, life: .23 });
  }

  function feedback(events) {
    for (const event of events) {
      const color = ['beam', 'transform', 'switch'].includes(event.type) ? cyan : gold;
      if (event.type === 'beam') ray(event);
      if (event.type !== 'hint' && event.type !== 'switch') {
        burst(event, event.type === 'transform' ? 40 : 18, color, event.type === 'gate' ? 13 : 7);
        shake = Math.max(shake, { hit: 1, beam: .58, transform: .72, disable: .39, gate: .17 }[event.type] ?? 0);
      }
      if (event.label) {
        const label = document.createElement('span');
        label.textContent = event.label;
        label.className = 'popup ' + event.type;
        popups.append(label);
        labels.push({ label, x: event.x, z: event.z, life: 1.2 });
      }
    }
  }

  const projected = new THREE.Vector3();
  function animateEffects(dt) {
    for (let i = sparks.length - 1; i >= 0; i--) {
      const spark = sparks[i];
      spark.life -= dt;
      if (spark.life <= 0) {
        glints.remove(spark.glint);
        sparks.splice(i, 1);
        continue;
      }
      spark.glint.position.x += spark.x * dt;
      spark.glint.position.z += spark.z * dt;
      spark.glint.position.y += spark.y * dt;
      spark.y -= 20 * dt;
      spark.glint.scale.setScalar(spark.size * Math.min(1, spark.life * 4));
    }
    for (let i = rays.length - 1; i >= 0; i--) {
      const ray = rays[i];
      ray.life -= dt;
      if (ray.life <= 0) {
        glints.remove(ray.mesh);
        rays.splice(i, 1);
      } else ray.mesh.scale.x = ray.mesh.scale.z = .15 * ray.life / .23;
    }
    camera.updateMatrixWorld();
    for (let i = labels.length - 1; i >= 0; i--) {
      const item = labels[i];
      item.life -= dt;
      if (item.life <= 0) {
        item.label.remove();
        labels.splice(i, 1);
        continue;
      }
      projected.set(item.x, 5 + (1.2 - item.life) * 5, Math.min(item.z, camera.position.z - 13)).project(camera);
      item.label.style.left = Math.min(86, Math.max(14, 50 + projected.x * 50)) + '%';
      item.label.style.top = Math.min(75, Math.max(24, 50 - projected.y * 50)) + '%';
      item.label.style.opacity = Math.min(1, item.life * 2);
    }
  }

  function draw(game, dt) {
    resize();
    setup(game);
    clock += dt;
    const { player: p } = game;
    const title = game.phase === 'title';
    const narrow = camera.aspect < 1;
    cityAt(p.z);
    updateObjects(game, title);
    const idle = Math.sin(clock * .65);
    actor.position.set(p.x, 0, p.z);
    actor.rotation.y = title ? -.34 : -p.steer * .16;
    streetCar.visible = p.form === 'car';
    robot.visible = p.form === 'mecha';
    pedestrian.visible = p.form === 'foot';
    const coat = DRIVERS[p.driver].color;
    streetCar.userData.body.material = surface(p.color === -1 ? coat : trafficColors[p.color]);
    pedestrian.userData.jacket.material = surface(coat);
    for (const [i, leg] of robot.userData.limbs.entries()) leg.rotation.x = Math.sin(clock * 9 + i * Math.PI) * Math.min(.38, Math.abs(p.speed) * .011);
    for (const [i, leg] of pedestrian.userData.legs.entries()) leg.rotation.x = Math.sin(clock * 13 + i * Math.PI) * Math.min(.68, Math.abs(p.speed) * .05);
    shadow.position.x = p.x;
    shadow.position.z = p.z;
    shadow.scale.setScalar(p.form === 'car' ? 1 : p.form === 'mecha' ? 1.25 : .45);
    tracking += (p.x - tracking) * Math.min(1, dt * 4.5);
    shake = Math.max(0, shake - dt * 2);
    const bump = shake * (Math.random() - .5);
    if (title && !narrow) {
      camera.position.set(p.x - 9.4 + idle * .6, 4.2, p.z + 12.4);
      camera.lookAt(p.x - 10.5, 3.65, p.z - 15);
    } else if (title) {
      camera.position.set(p.x - 6 + idle * .3, 5.8, p.z + 15);
      camera.lookAt(p.x - 3, 5.0, p.z - 10);
    } else {
      const height = p.form === 'mecha' ? 13.8 : 9;
      camera.position.set(tracking + bump, height + bump, p.z + (narrow ? 22 : 17) + Math.abs(p.speed) * .045);
      camera.lookAt(tracking * .61, p.form === 'mecha' ? 4.4 : 2.25, p.z - (p.aim ? 32 : 23));
    }
    aim.visible = p.aim && !title;
    aim.position.set(p.aimX ?? p.x, 2.8, p.z - 45);
    aim.quaternion.copy(camera.quaternion);
    animateEffects(dt);
    gpu.render(scene, camera);
  }

  return { draw, feedback };
}

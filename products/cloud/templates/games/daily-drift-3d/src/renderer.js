import * as THREE from '../vendor/three.module.min.js';
import { CARS, LANES, PALETTES, ROAD, clamp, mix, roadCenter } from './config.js';

const box = new THREE.BoxGeometry(1, 1, 1);
const wheel = new THREE.CylinderGeometry(.36, .36, .27, 14).rotateZ(Math.PI / 2);
const hub = new THREE.CylinderGeometry(.248, .248, .29, 12).rotateZ(Math.PI / 2);
const palmLeaf = new THREE.ConeGeometry(.22, 2.35, 4).rotateZ(Math.PI / 2).translate(.95, 0, 0);
const curb = new THREE.BoxGeometry(1, 1, 1);
const flat = color => new THREE.MeshBasicMaterial({ color });
const paint = (color, roughness = .57, metalness = .04) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
const glass = paint(0x243951, .17, .25);
const rubber = paint(0x181b25);
const alloy = paint(0xb1bcc9, .26, .35);
const dark = paint(0x242738);
const tail = flat(0xff3555);
const reverse = flat(0xffbaaa);
const gold = flat(0xffdc9e);
const trafficPaints = [0xecc075, 0xf38c70, 0x92bdd6, 0xe3c3cd];
const rivalPaints = [0x76aaf9, 0x29ccaf, 0xc384ef];
const demoTravel = 74;

function part(parent, geometry, material, x, y, z, sx = 1, sy = 1, sz = 1) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.scale.set(sx, sy, sz);
  parent.add(mesh);
  return mesh;
}

function coachwork(sections) {
  const vertices = [];
  const indices = [];
  for (const [z, width, bottom, top, slope = .84] of sections) {
    vertices.push(-width, bottom, z, width, bottom, z, width * slope, top, z, -width * slope, top, z);
  }
  for (let index = 0; index < sections.length - 1; index++) {
    const offset = index * 4;
    for (let side = 0; side < 4; side++) {
      const a = offset + side;
      const b = offset + (side + 1) % 4;
      indices.push(a, b, a + 4, b, b + 4, a + 4);
    }
  }
  const rear = vertices.length / 3 - 4;
  indices.push(0, 2, 1, 0, 3, 2, rear, rear + 1, rear + 2, rear, rear + 2, rear + 3);
  const shape = new THREE.BufferGeometry();
  shape.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  shape.setIndex(indices);
  const panels = shape.toNonIndexed();
  panels.computeVertexNormals();
  return panels;
}

const shell = coachwork([[-1.94,.69,.32,.61],[-1.43,.89,.26,.76],[.2,.91,.27,.81],[1.4,.96,.29,.79],[1.85,.82,.34,.67]]);
const cockpit = coachwork([[-1.05,.64,.73,.76],[-.52,.61,.77,1.12],[.4,.62,.79,1.14],[1.19,.69,.77,.80]]);
const hatch = coachwork([[-1.45,.73,.34,.75],[-.78,.80,.30,.83],[.98,.81,.32,.89],[1.45,.74,.34,.77]]);
const hatchCab = coachwork([[-1.02,.66,.74,.78],[-.56,.67,.78,1.2],[.77,.68,.82,1.2],[1.14,.68,.8,.83]]);

function makeShadow() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(32, 32, 10, 32, 32, 32);
  gradient.addColorStop(0, 'rgba(20,15,32,.75)');
  gradient.addColorStop(.55, 'rgba(20,15,32,.42)');
  gradient.addColorStop(1, 'rgba(20,15,32,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(canvas), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
}

function buildCar(shadow, color, compact = false) {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const bodyPaint = paint(color, .23, .14);
  part(root, new THREE.PlaneGeometry(3.15, 5.1).rotateX(-Math.PI / 2), shadow, 0,.018,0);
  part(body, compact ? hatch : shell, bodyPaint, 0,0,0);
  part(body, compact ? hatchCab : cockpit, glass, 0,0,0);
  part(body, box, bodyPaint, 0,compact ? 1.199 : 1.125,-.04,.83,.034,compact ? 1.2 : .75);
  const tires = [];
  for (const side of [-1, 1]) {
    for (const z of compact ? [-.87,.91] : [-1.18,1.21]) {
      const rim = new THREE.Group();
      rim.position.set(side * (compact ? .75 : .84), .36, z);
      body.add(rim);
      part(rim, wheel, rubber, 0,0,0);
      part(rim, hub, alloy, side * .013,0,0);
      part(rim, hub, dark, side * .027,0,0,1,.44,.44);
      part(rim, box, alloy, side * .166,0,0,.014,.075,.43);
      tires.push(rim);
    }
    const rear = compact ? 1.455 : 1.847;
    part(body, box, tail, side * .535,.622,rear,.38,.085,.036);
    part(body, box, reverse, side * .598,.639,rear + .024,.19,.018,.012);
    if (compact) continue;
    part(body, box, dark, side * .61,.327,1.78,.19,.13,.18);
    part(body, box, dark, side * .55,.81,1.38,.085,.24,.15);
    part(body, box, reverse, side * .50,.592,-1.82,.33,.057,.075);
    part(body, box, bodyPaint, side * .83,.78,-.37,.24,.09,.24);
  }
  part(body, box, dark, 0,.408,compact ? 1.42 : 1.82,1.31,.15,.11);
  part(body, box, gold, 0,.521,compact ? 1.45 : 1.858,.26,.063,.024);
  if (!compact) {
    part(body, box, dark, 0,.922,1.43,1.93,.065,.37);
    part(body, box, bodyPaint, 0,.961,1.45,1.98,.028,.28);
    part(body, box, dark, 0,.782,1.03,.54,.028,.32);
    part(body, box, dark, 0,.695,-1.35,.22,.023,.65);
  }
  return { root, body, bodyPaint, tires };
}

function instance(scene, geometry, material, count) {
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  scene.add(mesh);
  return mesh;
}

function labelTexture(title, kicker, accent = '#ffbe86') {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#22263d';
  ctx.fillRect(0, 0, 512, 128);
  ctx.fillStyle = accent;
  ctx.fillRect(0, 0, 512, 7);
  ctx.font = '700 17px system-ui';
  ctx.textAlign = 'center';
  ctx.fillText(kicker, 256, 37);
  ctx.fillStyle = '#fff2de';
  ctx.font = '900 49px system-ui';
  ctx.fillText(title.toUpperCase(), 256, 93, 475);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function checkers() {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 16;
  const ctx = canvas.getContext('2d');
  for (let row = 0; row < 2; row++) {
    for (let column = 0; column < 16; column++) {
      ctx.fillStyle = (row + column) % 2 ? '#fbeed5' : '#30324a';
      ctx.fillRect(column * 8, row * 8, 8, 8);
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function strip(scene, material, left, right, lift) {
  const count = 72;
  const geometry = new THREE.BufferGeometry();
  const points = new THREE.BufferAttribute(new Float32Array((count + 1) * 6), 3);
  const normals = new Float32Array((count + 1) * 6);
  const indices = [];
  for (let i = 0; i <= count; i++) {
    normals[i * 6 + 1] = normals[i * 6 + 4] = 1;
    if (i < count) indices.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  }
  geometry.setAttribute('position', points);
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setIndex(indices);
  const surface = new THREE.Mesh(geometry, material);
  surface.frustumCulled = false;
  scene.add(surface);
  return (start, center) => {
    for (let i = 0; i <= count; i++) {
      const z = start + i * 5;
      const x = center(z);
      points.setXYZ(i * 2, x + left, lift, -z);
      points.setXYZ(i * 2 + 1, x + right, lift, -z);
    }
    points.needsUpdate = true;
  };
}

export function createRenderer(canvas) {
  const webgl = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  webgl.outputColorSpace = THREE.SRGBColorSpace;
  webgl.setClearColor(0xe2a09a);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(53, 1, .12, 385);
  const sky = new THREE.TextureLoader().load('./assets/bg.jpg', () => resize());
  sky.colorSpace = THREE.SRGBColorSpace;
  scene.background = sky;
  scene.fog = new THREE.FogExp2(0xffbd92, .0082);
  scene.add(new THREE.HemisphereLight(0xffebd9, 0x8278a1, 2.15));
  const sun = new THREE.DirectionalLight(0xffd2a0, 2.7);
  sun.position.set(-26, 24, -13);
  scene.add(sun);
  const rim = new THREE.DirectionalLight(0xadcdff, .95);
  rim.position.set(9, 7, 10);
  scene.add(rim);

  const earth = paint(0xf0b582);
  const water = paint(0x279da8, .24);
  const asphalt = paint(0x424456);
  const sidewalk = paint(0xe7a878);
  const strips = [
    strip(scene, water, -320, -12.3, -.32),
    strip(scene, earth, -12.3, 320, -.14),
    strip(scene, sidewalk, -6.5, 6.5, -.047),
    strip(scene, asphalt, -ROAD.halfWidth, ROAD.halfWidth, 0),
    strip(scene, flat(0xffdfa9), -5.06, -4.99, .012),
    strip(scene, flat(0xffdfa9), 4.99, 5.06, .012),
  ];

  const dashes = instance(scene, box, flat(0xc6b9b6), 118);
  const edgeTiles = instance(scene, curb, paint(0xffffff), 118);
  const pavement = instance(scene, box, flat(0xffffff), 110);
  const architecture = instance(scene, box, paint(0xffffff, .8), 95);
  const windows = instance(scene, box, paint(0x57778d, .3), 240);
  const palms = instance(scene, new THREE.CylinderGeometry(.11,.21,1,7), paint(0xa06a5d), 40);
  const leaves = instance(scene, palmLeaf, paint(0xffffff, .72), 250);
  const rails = instance(scene, box, paint(0xe6b493), 72);
  const waves = instance(scene, box, flat(0xffffff), 120);
  const roadFurniture = [dashes, edgeTiles, pavement, architecture, windows, palms, leaves, rails, waves];
  const temp = new THREE.Object3D();
  const tint = new THREE.Color();
  function place(mesh, x, y, z, sx, sy, sz, yaw = 0, color = null, pitch = 0, roll = 0) {
    if (mesh.count >= mesh.instanceMatrix.count) return;
    temp.position.set(x, y, z);
    temp.rotation.set(pitch, yaw, roll);
    temp.scale.set(sx, sy, sz);
    temp.updateMatrix();
    mesh.setMatrixAt(mesh.count, temp.matrix);
    if (color !== null) mesh.setColorAt(mesh.count, tint.set(color));
    mesh.count++;
  }

  const gates = [new THREE.Group(), new THREE.Group()];
  for (const gate of gates) {
    for (const side of [-1, 1]) {
      part(gate, box, dark, side * 5.46, 2.67, 0, .23, 5.34, .38);
      part(gate, box, gold, side * 5.43, 3.06, .22, .08, 4.2, .05);
      part(gate, box, dark, side * 5.47, .26, 0, .7, .52, .75);
    }
    part(gate, box, dark, 0,5.25,0,11.2,.48,.42);
    part(gate, box, gold, 0,4.99,.25,10.85,.04,.04);
    part(gate, new THREE.PlaneGeometry(5.7,1.42), flat(0xffffff),0,5.25,.25);
    scene.add(gate);
  }
  const finishLine = part(scene, new THREE.PlaneGeometry(10,1.25).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: checkers() }),0,.023,0);
  const padGeometry = new THREE.BoxGeometry(2.43,.07,6.45);
  const padBase = instance(scene, padGeometry, paint(0x285962, .26), 10);
  const padEdges = instance(scene, box, flat(0x51edd6), 40);
  const padMarks = instance(scene, box, flat(0x9bffe2), 100);
  const padGlow = instance(scene, box, new THREE.MeshBasicMaterial({ color: 0x35fdd1, transparent: true, opacity: .19, depthWrite: false }), 10);
  const padMeshes = [padBase, padEdges, padMarks, padGlow];

  const shadow = makeShadow();
  const player = buildCar(shadow, CARS[0].color);
  const rivals = rivalPaints.map(color => buildCar(shadow, color));
  const traffic = Array.from({ length: 12 }, (_, index) => buildCar(shadow, trafficPaints[index % 4], true));
  for (const car of [player, ...rivals, ...traffic]) scene.add(car.root);
  const boostLight = new THREE.PointLight(0x5affdc, 0, 9);
  scene.add(boostLight);

  const flecks = [];
  const maxFlecks = 130;
  const fleckPositions = new THREE.BufferAttribute(new Float32Array(maxFlecks * 6), 3);
  const fleckColors = new THREE.BufferAttribute(new Float32Array(maxFlecks * 6), 3);
  const fleckGeometry = new THREE.BufferGeometry();
  fleckGeometry.setAttribute('position', fleckPositions);
  fleckGeometry.setAttribute('color', fleckColors);
  const trails = new THREE.LineSegments(fleckGeometry, new THREE.LineBasicMaterial({
    vertexColors: true, transparent: true, opacity: .95, blending: THREE.AdditiveBlending, depthWrite: false,
  }));
  trails.frustumCulled = false;
  scene.add(trails);

  function burst(x, count, color, force, width = 1.2) {
    for (let i = 0; i < count; i++) flecks.push({
      x: x + (Math.random() - .5) * width, y: .11 + Math.random() * .44, z: 1.3 + Math.random() * 1.25,
      vx: (Math.random() - .5) * force, vy: Math.random() * force * .27,
      vz: force * (.8 + Math.random()), life: .24 + Math.random() * .44, color,
    });
    if (flecks.length > maxFlecks) flecks.splice(0, flecks.length - maxFlecks);
  }

  let shake = 0;
  let demo = 0;
  let activeStage;
  let carTier;
  let follow = 0;
  let lastRun;
  let viewportWidth = 1;
  let viewportHeight = 1;
  function resize() {
    viewportWidth = Math.max(1, canvas.clientWidth);
    viewportHeight = Math.max(1, canvas.clientHeight);
    webgl.setPixelRatio(Math.min(devicePixelRatio || 1, 1.55));
    webgl.setSize(viewportWidth, viewportHeight, false);
    camera.aspect = viewportWidth / viewportHeight;
    const skyScale = Math.min(1, camera.aspect * 1.18);
    sky.repeat.set(skyScale, 1);
    sky.offset.set((1 - skyScale) / 2, 0);
    camera.updateProjectionMatrix();
  }

  function updateStage(stage) {
    activeStage = stage;
    const palette = PALETTES[stage.palette];
    for (const [material, color] of [[earth,palette.land], [water,palette.water], [asphalt,palette.road], [sidewalk,palette.shoulder]]) {
      material.color.setHex(color);
    }
    scene.fog.color.setHex(palette.fog);
    for (const [index, gate] of gates.entries()) {
      const sign = gate.children.at(-1).material;
      sign.map?.dispose();
      sign.map = labelTexture(index ? 'FINISH' : stage.name, index ? 'DAILY DRIFT 3D' : stage.area, index ? '#80f5df' : '#ffbe86');
      sign.needsUpdate = true;
    }
  }

  function dress(travel, center, stage) {
    roadFurniture.forEach(mesh => { mesh.count = 0; });
    const palette = PALETTES[stage.palette];
    const start = Math.floor((travel - 28) / ROAD.segment);
    for (let index = start; index < start + 27; index++) {
      const offset = index * ROAD.segment - travel;
      const x = center(offset);
      const bend = Math.atan2(-center(offset + 1) + x, 1);
      const seed = Math.abs((index * 173 + 49) % 97) / 97;
      const alt = Math.abs(index % 2);
      for (const side of [-1, 1]) {
        place(dashes, x + side * 1.625, .01,-offset,.061,.017,4.65,bend);
        place(dashes, center(offset + 6) + side * 1.625,.01,-offset - 6,.061,.017,2.3,bend);
        place(edgeTiles, x + side * 5.19,.046,-offset,.26,.15,4.97,bend,alt ? 0xffe8ca : 0xdf6a62);
        place(edgeTiles, center(offset + 6) + side * 5.19,.046,-offset - 6,.26,.15,6.97,bend,alt ? 0xdf6a62 : 0xffe8ca);
      }
      for (let band = 0; band < 3; band++) {
        place(pavement, x + (band - 1) * 2.8,.012,-offset + 2.9, .65 + seed * 1.9,.006,.025,seed * .15,alt ? 0x575062 : 0x60586b);
      }
      place(rails, x - 8.45,.76,-offset,.135,.14,12.05,bend);
      place(rails, x - 8.45,.34,-offset,.19,.70,.21,bend);
      for (let band = 0; band < 4; band++) {
        place(waves, x - 13 - band * 7 - 7 * seed,-.301,-offset + seed * 8,3 + seed * 8,.009,.18,0,band % 2 ? 0x76c1bf : 0x5aabb7);
      }
      const treeX = x + (alt ? -9.5 : 8.5) + seed * .5;
      const height = 3.65 + seed * 2.1;
      place(palms, treeX,height * .5,-offset + 1,1,height,1,0,null,0,-.055);
      for (let frond = 0; frond < 7; frond++) {
        place(leaves, treeX + height * .027,height,-offset + 1,1 + seed * .4,1,2.8,frond * .90 + seed,frond % 2 * .10,-.18 - seed * .3,);
        leaves.setColorAt(leaves.count - 1, tint.set([0x267664,0x3f9675,0x6eac79][frond % 3]));
      }
      const city = stage.palette === 'metro';
      const bX = x + 14.5 + seed * 6;
      const bHeight = 2.35 + seed * (city ? 12 : 4);
      const bDepth = 4.5 + 4 * alt;
      const wall = palette.walls[Math.abs(index % 3)];
      place(architecture, bX,bHeight * .5,-offset,5.8,bHeight,bDepth,0,wall);
      place(architecture, bX,bHeight,-offset,6.05,.27,bDepth + .32,0,0xf5cca6);
      place(architecture, bX + 7,bHeight * .74,-offset - 4,6.1,bHeight * 1.49,bDepth,0,palette.walls[(Math.abs(index % 3) + 1) % 3]);
      for (let story = 0; story < Math.min(4, Math.floor(bHeight / 1.35)); story++) {
        for (let pane = -1; pane <= 1; pane++) {
          place(windows, bX - 2.92,1.08 + story * 1.28,-offset + pane * (bDepth / 3.5),.12,.68,.76);
          place(windows, bX + pane * 1.59,1.08 + story * 1.28,-offset + bDepth / 2,.73,.68,.095);
        }
      }
    }
    for (const mesh of roadFurniture) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  function drawPads(pads, travel, center, t) {
    padMeshes.forEach(mesh => { mesh.count = 0; });
    for (const pad of pads) {
      const z = pad.z - travel;
      if (pad.used || z < -10 || z > 157) continue;
      const x = pad.x + center(z);
      const pulse = 1 + Math.sin(t * 7 + z * .08) * .035;
      place(padBase,x,.039,-z,1,1,1);
      place(padGlow,x,.023,-z,2.82 * pulse,.03,6.85 * pulse);
      for (const side of [-1, 1]) {
        place(padEdges,x + side * 1.14,.082,-z,.06,.027,6.22);
        for (let row = -2; row <= 2; row++) {
          place(padMarks,x + side * .46,.087,-z + row * 1.12 + .26,1.06,.018,.18,side * -.45);
        }
      }
    }
    for (const mesh of padMeshes) mesh.instanceMatrix.needsUpdate = true;
  }

  function moveCar(model, x, z, yaw, lean, speed, dt) {
    model.root.position.set(x,0,-z);
    model.root.rotation.y = yaw;
    model.body.rotation.z = lean;
    for (const tire of model.tires) tire.rotation.x -= speed * dt / .36;
  }

  function draw(game, dt, events) {
    const { stage, phase } = game;
    const idle = phase === 'title';
    const running = phase === 'playing';
    const advancing = running || (events.some(event => event.type === 'win' || event.type === 'loss'));
    if (stage !== activeStage) updateStage(stage);
    if (carTier !== game.garage.equipped) {
      carTier = game.garage.equipped;
      player.bodyPaint.color.setHex(CARS[carTier].color);
    }
    if (lastRun !== game.player) {
      lastRun = game.player;
      follow = 0;
      demo = 0;
      flecks.length = 0;
      shake = 0;
    }
    if (idle) demo = (demo + dt * 17) % demoTravel;
    const travel = idle ? demo : game.player.z;
    const origin = roadCenter(stage, travel);
    const center = z => roadCenter(stage, travel + z) - origin;
    const x = idle ? Math.sin(demo * .04) * .47 : game.player.x;
    const boost = advancing && game.player.turbo > 0;
    const steer = idle ? Math.cos(demo * .04) : game.player.steer;
    const speed = idle ? 17 : advancing ? game.player.speed : 0;
    follow = mix(follow, x * .42, 1 - Math.exp(-5 * dt));
    strips.forEach(update => update(-30, center));
    dress(travel, center, stage);
    drawPads(game.pads, travel, center, game.time + demo);
    const gateDistances = [43 - travel, stage.length - travel];
    for (const [index, gate] of gates.entries()) {
      const z = gateDistances[index];
      gate.visible = z > -24 && z < ROAD.sight;
      gate.position.set(center(z),0,-z);
    }
    const finishZ = gateDistances[1];
    finishLine.position.set(center(finishZ),0,-finishZ);
    finishLine.visible = gates[1].visible;

    moveCar(player,x,0,clamp(-steer * .045,-.29,.29),clamp(-steer * .009,-.09,.09),speed,dt);
    for (const [index, model] of rivals.entries()) {
      const rival = game.rivals[index];
      const z = idle ? 27 + index * 17 + Math.sin(demo * .06 + index) * 6 : rival.z - travel;
      model.root.visible = z > -16 && z < ROAD.sight;
      if (model.root.visible) moveCar(model, rival.x + center(z), z, 0, 0, speed, dt);
    }
    traffic.forEach(model => { model.root.visible = false; });
    let count = 0;
    for (const obstacle of game.traffic) {
      const z = obstacle.z - travel;
      if (z < -18 || z > 146 || count >= traffic.length) continue;
      const model = traffic[count++];
      model.root.visible = true;
      model.bodyPaint.color.setHex(trafficPaints[obstacle.color]);
      moveCar(model, obstacle.x + center(z), z, 0, 0, idle || advancing ? obstacle.pace : 0, dt);
    }

    for (const event of events) {
      if (event.type === 'hit') {
        burst(x,49,0xff8737,10,2.6);
        shake = .31;
      }
      if (event.type === 'boost') {
        burst(x,39,0x73ffda,9,2.7);
        shake = .13;
      }
    }
    if (boost && Math.random() < dt * 49) burst(x,4,0x62ffe2,9,1.75);
    if (advancing && Math.abs(steer) > 4 && Math.random() < dt * 33) burst(x,3,0xffb295,3.5,2);
    const motionDt = idle || advancing || phase === 'win' || phase === 'victory' || phase === 'gameover' ? dt : 0;
    for (let i = flecks.length - 1; i >= 0; i--) {
      const fleck = flecks[i];
      fleck.life -= motionDt;
      if (fleck.life <= 0) flecks.splice(i, 1);
    }
    flecks.forEach((fleck, index) => {
      fleck.x += fleck.vx * motionDt;
      fleck.y += fleck.vy * motionDt;
      fleck.z += fleck.vz * motionDt;
      fleckPositions.setXYZ(index * 2, fleck.x, fleck.y, fleck.z);
      fleckPositions.setXYZ(index * 2 + 1, fleck.x - fleck.vx * .038,fleck.y - fleck.vy * .038,fleck.z - fleck.vz * .07);
      tint.setHex(fleck.color).multiplyScalar(Math.min(1, fleck.life * 3));
      fleckColors.setXYZ(index * 2,tint.r,tint.g,tint.b);
      fleckColors.setXYZ(index * 2 + 1,tint.r * .17,tint.g * .17,tint.b * .17);
    });
    fleckGeometry.setDrawRange(0, flecks.length * 2);
    fleckPositions.needsUpdate = fleckColors.needsUpdate = true;
    boostLight.position.set(x,.9,1.8);
    boostLight.intensity = boost ? 15 + Math.sin(game.time * 38) * 3 : 0;
    shake = Math.max(0, shake - motionDt);
    const shakeX = Math.sin(game.time * 117) * shake * .67;
    const shakeY = Math.cos(game.time * 98) * shake * .46;
    const wide = Math.max(.46, camera.aspect);
    const cameraZ = 9.25 + Math.max(0, .63 - wide) * 9;
    camera.fov = mix(camera.fov, boost ? 59 : 52, 1 - Math.exp(-5 * dt));
    camera.position.set(follow + shakeX, (idle ? 4.85 : 5.05) + shakeY, cameraZ + (idle ? .6 : 0));
    camera.lookAt(follow * .6 + center(25) * .25, idle ? .76 : .69, -22);
    camera.updateProjectionMatrix();
    webgl.render(scene, camera);
  }

  resize();
  return { draw, resize };
}

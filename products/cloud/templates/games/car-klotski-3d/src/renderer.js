import * as THREE from '../vendor/three.module.min.js';
import { EXIT_ROW, PALETTE, SIZE } from './config.js';
import { positionOf } from './game.js';

const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.24);
const unitBox = new THREE.BoxGeometry();
const wheelGeo = new THREE.CylinderGeometry(0.153, 0.153, 0.105, 12);
const hubGeo = new THREE.CylinderGeometry(0.081, 0.081, 0.112, 10);
const geometryCache = new Map();
const materials = new Map();

function material(color, roughness = 0.45, metalness = 0.06) {
  const signature = `${color}/${roughness}/${metalness}`;
  if (!materials.has(signature)) materials.set(signature, new THREE.MeshStandardMaterial({ color, roughness, metalness }));
  return materials.get(signature);
}

function box(parent, color, w, h, d, x, y, z, bevel = 0) {
  let geometry = unitBox;
  if (bevel) {
    const signature = [w, h, d, bevel].join('/');
    if (!geometryCache.has(signature)) {
      const shape = new THREE.Shape();
      const a = w / 2 - bevel;
      const b = d / 2 - bevel;
      shape.moveTo(-a, -b);
      shape.lineTo(a, -b);
      shape.lineTo(a, b);
      shape.lineTo(-a, b);
      shape.closePath();
      const rounded = new THREE.ExtrudeGeometry(shape, {
        depth: h - bevel * 2, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3, steps: 1,
      });
      rounded.rotateX(-Math.PI / 2);
      rounded.translate(0, -h / 2 + bevel, 0);
      geometryCache.set(signature, rounded);
    }
    geometry = geometryCache.get(signature);
  }
  const mesh = new THREE.Mesh(geometry, color.isMaterial ? color : material(color));
  if (!bevel) mesh.scale.set(w, h, d);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

function decal(parent, text, width, depth, x, z, color, size = 54) {
  const art = document.createElement('canvas');
  art.width = 512;
  art.height = Math.round(512 * depth / width);
  const brush = art.getContext('2d');
  brush.font = `800 ${size}px system-ui`;
  brush.textAlign = 'center';
  brush.textBaseline = 'middle';
  brush.fillStyle = color;
  brush.fillText(text, art.width / 2, art.height / 2, 500);
  const ink = new THREE.CanvasTexture(art);
  ink.colorSpace = THREE.SRGBColorSpace;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, depth), new THREE.MeshBasicMaterial({
    map: ink, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2,
  }));
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(x, 0.018, z);
  parent.add(mesh);
}

function makeLot(scene) {
  box(scene, 0x222238, 7.66, 0.25, 7.31, 0.24, -0.68, 0, 0.09);
  box(scene, PALETTE.concrete, 7.75, 0.56, 7.4, 0.24, -0.36, 0, 0.12).castShadow = true;
  box(scene, 0xe49c72, 7.54, 0.035, 7.2, 0.24, -0.42, 0, 0.015);
  box(scene, PALETTE.dark, 7.58, 0.2, 7.24, 0.24, -0.08, 0, 0.065);
  const floor = box(scene, PALETTE.asphalt, 6.02, 0.12, 6.02, 0, -0.06, 0);
  floor.receiveShadow = true;

  for (let row = 0; row < SIZE; row++) {
    for (let col = 0; col < SIZE; col++) {
      const x = col - 2.5;
      const z = row - 2.5;
      const tile = box(scene, ((row + col) % 2 === 0 ? 0x2c3950 : PALETTE.asphalt),
        0.986, 0.012, 0.986, x, -0.001, z);
      tile.receiveShadow = true;
      for (const side of [-1, 1]) {
        box(scene, 0x596381, 0.12, 0.005, 0.013, x - 0.36, 0.009, z + side * 0.43);
        box(scene, 0x596381, 0.013, 0.005, 0.12, x - 0.42, 0.009, z + side * 0.375);
      }
    }
  }

  const curb = (w, d, x, z) => {
    box(scene, 0x55556f, w, 0.16, d, x, 0.085, z, 0.04).castShadow = true;
    box(scene, 0x827c95, w - 0.08, 0.021, d - 0.08, x, 0.17, z, 0.009);
  };
  curb(6.72, 0.31, 0, -3.22);
  curb(6.72, 0.31, 0, 3.22);
  curb(0.31, 6.12, -3.22, 0);
  curb(0.31, 2.09, 3.22, -2.04);
  curb(0.31, 3.09, 3.22, 1.54);
  const exitZ = EXIT_ROW - 2.5;
  box(scene, 0x385f60, 1.07, 0.1, 0.96, 3.54, -0.05, exitZ).receiveShadow = true;
  decal(scene, 'EXIT', 0.88, 0.42, 3.54, exitZ, '#e9ffe8', 132);
  const lights = [];
  for (const side of [-1, 1]) {
    const z = exitZ + side * 0.55;
    box(scene, 0x242439, 0.74, 0.12, 0.13, 3.67, 0.07, z, 0.035);
    const strip = new THREE.MeshStandardMaterial({ color: PALETTE.exit, emissive: PALETTE.exit, emissiveIntensity: 0.4 });
    lights.push(strip);
    box(scene, strip, 0.57, 0.03, 0.045, 3.67, 0.145, z, 0.01);
  }

  for (const x of [-2.7, 2.7]) {
    for (const z of [-3.45, 3.45]) {
      for (let stripe = 0; stripe < 3; stripe++) {
        const slash = box(scene, PALETTE.accent, 0.075, 0.009, 0.2, x + stripe * 0.12, 0.027, z);
        slash.rotation.y = -0.52;
      }
    }
  }
  decal(scene, 'S U N S E T   G A R A G E', 3.2, 0.3, 0, 3.48, '#c5bdd6', 30);
  for (let col = 0; col < 6; col++) {
    decal(scene, String(col + 1).padStart(2, '0'), 0.42, 0.2, col - 2.5, -3.48, '#d2cce3', 140);
  }

  const halo = document.createElement('canvas');
  halo.width = halo.height = 128;
  const ink = halo.getContext('2d');
  const gradient = ink.createRadialGradient(64, 64, 12, 64, 64, 62);
  gradient.addColorStop(0, 'rgba(16,11,33,.64)');
  gradient.addColorStop(0.58, 'rgba(16,11,33,.29)');
  gradient.addColorStop(1, 'rgba(16,11,33,0)');
  ink.fillStyle = gradient;
  ink.fillRect(0, 0, 128, 128);
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(11, 10.5), new THREE.MeshBasicMaterial({
    map: new THREE.CanvasTexture(halo), transparent: true, depthWrite: false,
  }));
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.set(0.13, -0.81, 0.26);
  scene.add(shadow);
  return lights;
}

function makeVehicle(vehicle, index) {
  const group = new THREE.Group();
  const length = vehicle.length - 0.19;
  const isBus = vehicle.body === 'bus';
  const isTruck = vehicle.body === 'truck';
  const hero = index === 0;
  const swatches = PALETTE[vehicle.body];
  const color = hero ? PALETTE.hero : swatches[(index - 1) % swatches.length];
  const paint = material(color, 0.26, 0.22);
  const glass = material(0x263b58, 0.16, 0.39);
  const trim = material(0x111827, 0.5);
  const body = box(group, paint, length, 0.29, 0.765, 0, 0.25, 0, 0.085);
  body.castShadow = true;
  box(group, trim, length - 0.08, 0.09, 0.72, 0, 0.134, 0, 0.034);

  if (isTruck) {
    box(group, 0xd2d7de, length * 0.58, 0.46, 0.742, -length * 0.16, 0.53, 0, 0.049).castShadow = true;
    box(group, paint, length * 0.37, 0.32, 0.7, length * 0.3, 0.46, 0, 0.052);
    box(group, glass, 0.075, 0.14, 0.63, length * 0.465, 0.51, 0, 0.027);
    for (const side of [-1, 1]) {
      box(group, glass, 0.27, 0.15, 0.04, length * 0.34, 0.51, side * 0.34, 0.018);
      for (let rib = -2; rib <= 2; rib++) {
        box(group, 0xa3adbf, 0.022, 0.28, 0.009, -length * 0.16 + rib * 0.21, 0.53, side * 0.373);
      }
    }
  } else {
    const cabin = isBus ? length - 0.09 : length * 0.57;
    box(group, glass, cabin, isBus ? 0.27 : 0.236, isBus ? 0.73 : 0.63,
      -0.06, isBus ? 0.51 : 0.452, 0, 0.093).castShadow = true;
    box(group, paint, isBus ? cabin - 0.1 : cabin - 0.28, 0.084, isBus ? 0.69 : 0.545,
      -0.085, isBus ? 0.655 : 0.561, 0, 0.035);
    for (const side of [-1, 1]) {
      const pillars = isBus ? [-0.78, -0.3, 0.18, 0.66] : [-0.08];
      for (const x of pillars) box(group, paint, 0.046, isBus ? 0.226 : 0.145, 0.014, x, isBus ? 0.507 : 0.452, side * (isBus ? 0.365 : 0.316));
    }
    if (isBus) box(group, 0xe7edef, 0.79, 0.05, 0.4, -0.4, 0.712, 0, 0.019);
  }
  if (hero) {
    for (const lane of [-0.089, 0.089]) {
      box(group, 0xffe1b8, 0.37, 0.01, 0.06, 0.6, 0.397, lane);
      box(group, 0xffe1b8, 0.59, 0.01, 0.06, -0.085, 0.605, lane);
    }
    box(group, trim, 0.11, 0.095, 0.69, -0.79, 0.408, 0, 0.029);
  }

  for (const side of [-1, 1]) {
    for (const axle of [-length * 0.32, length * 0.32]) {
      const tire = new THREE.Mesh(wheelGeo, trim);
      const hub = new THREE.Mesh(hubGeo, material(0xadc0cf, 0.3, 0.6));
      tire.rotation.x = hub.rotation.x = Math.PI / 2;
      tire.position.set(axle, 0.14, side * 0.359);
      hub.position.set(axle, 0.14, side * 0.365);
      group.add(tire, hub);
    }
    box(group, 0xfff1c1, 0.05, 0.082, 0.157, length / 2, 0.26, side * 0.233, 0.02);
    box(group, 0xf24551, 0.05, 0.079, 0.149, -length / 2, 0.26, side * 0.237, 0.02);
  }
  box(group, 0xa5b1c6, 0.027, 0.059, 0.26, length / 2 + 0.006, 0.19, 0, 0.012);

  const hit = new THREE.Mesh(unitBox, new THREE.MeshBasicMaterial({ visible: false }));
  hit.position.y = 0.34;
  hit.scale.set(length + 0.04, 0.72, 0.86);
  hit.userData.index = index;
  group.add(hit);
  group.rotation.y = vehicle.axis === 'z' ? -Math.PI / 2 : 0;
  return { group, hit };
}

export function createRenderer(canvas, stage) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.8));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.52;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x262846);
  new THREE.TextureLoader().load('./assets/bg.jpg', texture => {
    texture.colorSpace = THREE.SRGBColorSpace;
    scene.background = texture;
    resize();
  });

  const camera = new THREE.OrthographicCamera();
  camera.near = 0.1;
  camera.far = 70;
  const sky = new THREE.HemisphereLight(0xc9d9ff, 0xa87586, 2.1);
  const sun = new THREE.DirectionalLight(0xffdebb, 3.05);
  sun.position.set(-3.5, 9, -4);
  sun.castShadow = true;
  Object.assign(sun.shadow.camera, { left: -5.5, right: 5.5, top: 5.5, bottom: -5.5, far: 24 });
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.normalBias = 0.023;
  const fill = new THREE.DirectionalLight(0x8eaaff, 1.55);
  fill.position.set(4, 4, 7);
  scene.add(sky, sun, fill);
  const exitLights = makeLot(scene);

  const cars = new THREE.Group();
  scene.add(cars);
  let models = [];
  let targets = [];
  const rail = new THREE.Group();
  const guide = new THREE.MeshBasicMaterial({ color: PALETTE.exit, transparent: true, opacity: 0.52, depthWrite: false });
  box(rail, guide, 1, 0.01, 0.025, 0, 0.012, -0.46);
  box(rail, guide, 1, 0.01, 0.025, 0, 0.012, 0.46);
  scene.add(rail);

  const particles = [];
  const shards = new THREE.InstancedMesh(new THREE.BoxGeometry(0.058, 0.049, 0.098),
    new THREE.MeshBasicMaterial(), 65);
  const shard = new THREE.Object3D();
  const tint = new THREE.Color();
  shards.frustumCulled = false;
  shards.count = 0;
  scene.add(shards);

  const pointer = new THREE.Vector2();
  const ray = new THREE.Raycaster();
  const intersection = new THREE.Vector3();
  const projected = new THREE.Vector3();
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let shake = 0;
  let clock = 0;

  function resize() {
    const { width, height } = canvas.getBoundingClientRect();
    const slot = stage.getBoundingClientRect();
    if (!width || !height || !slot.width || !slot.height) return;
    renderer.setSize(width, height, false);
    const unitsPerPixel = Math.max(8.48 / slot.width, 6.94 / slot.height);
    camera.left = -width * unitsPerPixel / 2;
    camera.right = width * unitsPerPixel / 2;
    camera.top = height * unitsPerPixel / 2;
    camera.bottom = -height * unitsPerPixel / 2;
    const canvasBounds = canvas.getBoundingClientRect();
    camera.setViewOffset(width, height, width / 2 - (slot.left - canvasBounds.left + slot.width / 2),
      height / 2 - (slot.top - canvasBounds.top + slot.height / 2), width, height);
    if (scene.background.isTexture) {
      const aspect = width / height;
      const imageAspect = scene.background.image.width / scene.background.image.height;
      const repeatX = Math.min(1, aspect / imageAspect);
      const repeatY = Math.min(1, imageAspect / aspect);
      scene.background.repeat.set(repeatX, repeatY);
      scene.background.offset.set((1 - repeatX) / 2, (1 - repeatY) / 2);
    }
  }

  function place(model, vehicle, position) {
    const { x, z } = positionOf(vehicle, position + (vehicle.length - 1) / 2);
    model.group.position.x = x - 2.5;
    model.group.position.z = z - 2.5;
  }

  function load(game) {
    for (const model of models) model.hit.material.dispose();
    cars.clear();
    particles.length = 0;
    shards.count = 0;
    shake = 0;
    models = game.vehicles.map((vehicle, index) => {
      const model = makeVehicle(vehicle, index);
      model.position = game.positions[index];
      place(model, vehicle, model.position);
      cars.add(model.group);
      return model;
    });
    targets = models.map(model => model.hit);
    scene.updateMatrixWorld();
  }

  function setRay(x, y) {
    const rect = canvas.getBoundingClientRect();
    pointer.set(2 * (x - rect.left) / rect.width - 1, 1 - 2 * (y - rect.top) / rect.height);
    ray.setFromCamera(pointer, camera);
  }

  function pick(x, y) {
    setRay(x, y);
    return ray.intersectObjects(targets, false)[0]?.object.userData.index ?? -1;
  }

  function pointOnLot(x, y) {
    setRay(x, y);
    return ray.ray.intersectPlane(plane, intersection);
  }

  function burst(index, isBig = false) {
    const position = models[index].group.position;
    const originX = isBig ? 3.45 : position.x;
    const originZ = isBig ? EXIT_ROW - 2.5 : position.z;
    const count = reducedMotion.matches ? 0 : isBig ? 33 : 8;
    for (let i = 0; i < count && particles.length < shards.instanceMatrix.count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 0.35 + Math.random() * (isBig ? 3.7 : 1.2);
      particles.push({
        x: originX, y: 0.48, z: originZ, vx: Math.cos(angle) * speed, vz: Math.sin(angle) * speed,
        vy: 0.8 + Math.random() * 2.5, life: (isBig ? 0.56 : 0.26) + Math.random() * 0.3,
        color: [PALETTE.exit, PALETTE.accent, 0xff8571, 0xffe7bd][i % 4], rotation: angle,
      });
    }
    if (!reducedMotion.matches) shake = isBig ? 0.12 : 0.021;
  }

  function screenPoint(index) {
    const pos = models[index].group.position;
    projected.set(pos.x, 0.95, pos.z).project(camera);
    const rect = canvas.getBoundingClientRect();
    return { x: rect.left + (projected.x + 1) * rect.width / 2, y: rect.top + (1 - projected.y) * rect.height / 2 };
  }

  function draw(game, drag, dt) {
    clock += dt;
    shake *= Math.exp(-12 * dt);
    const idle = game.phase === 'ready' && !reducedMotion.matches ? Math.sin(clock * 0.8) * 0.23 : 0;
    camera.position.set(1.85 + idle + Math.sin(clock * 109) * shake, 11.8, 6.7 + Math.cos(clock * 91) * shake);
    camera.lookAt(0.27, -0.17, 0.09);
    const clear = game.exiting || game.phase === 'win' || game.range(0).canExit;
    const pulse = reducedMotion.matches ? 0 : Math.sin(clock * (clear ? 11 : 3)) * 0.2;
    for (const light of exitLights) light.emissiveIntensity = (clear ? 1.1 : 0.35) + pulse;
    rail.visible = game.phase === 'playing' && game.selected >= 0 && !game.exiting;
    if (rail.visible) {
      const { min, max } = game.range(game.selected);
      const vehicle = game.vehicles[game.selected];
      const { x, z } = positionOf(vehicle, (min + max + vehicle.length - 1) / 2);
      rail.position.set(x - 2.5, 0, z - 2.5);
      rail.rotation.y = vehicle.axis === 'z' ? -Math.PI / 2 : 0;
      rail.scale.x = max - min + vehicle.length - 0.045;
    }

    models.forEach((model, index) => {
      const grabbed = drag?.index === index;
      const target = grabbed ? drag.preview : game.positions[index];
      model.position = grabbed || reducedMotion.matches ? target :
        THREE.MathUtils.damp(model.position, target, index === 0 && game.exiting ? 6.3 : 25, dt);
      place(model, game.vehicles[index], model.position);
      model.group.position.y = THREE.MathUtils.damp(model.group.position.y, grabbed ? 0.05 : 0, 20, dt);
      model.group.visible = index !== 0 || game.phase !== 'win';
    });

    for (let index = particles.length - 1; index >= 0; index--) {
      const p = particles[index];
      p.life -= dt;
      if (p.life <= 0) {
        particles.splice(index, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.z += p.vz * dt;
      p.y += p.vy * dt;
      p.vy -= 5.5 * dt;
    }
    if (particles.length) {
      // Repack after removing expired shards so the draw range stays contiguous.
      particles.forEach((p, index) => {
        shard.position.set(p.x, Math.max(p.y, 0.04), p.z);
        shard.rotation.set(p.rotation + p.life * 7, p.rotation, p.life * 8);
        shard.scale.setScalar(Math.min(1, p.life * 7));
        shard.updateMatrix();
        shards.setMatrixAt(index, shard.matrix);
        shards.setColorAt(index, tint.setHex(p.color));
      });
      shards.instanceMatrix.needsUpdate = true;
      shards.instanceColor.needsUpdate = true;
    }
    shards.count = particles.length;
    renderer.render(scene, camera);
  }

  return { resize, load, pick, pointOnLot, burst, screenPoint, draw };
}

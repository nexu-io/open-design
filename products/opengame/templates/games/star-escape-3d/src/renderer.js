import * as THREE from '../vendor/three.module.min.js';
import { PALETTES, TRACK, laneX } from './config.js';

const SHIP_Y = 0.86;
const RIB_GAP = 15;
const SOLID = { roughness: 0.32, metalness: 0.56 };
const metal = color => new THREE.MeshStandardMaterial({ color, ...SOLID });
const light = color => new THREE.MeshBasicMaterial({ color });
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const wrap = (n, length) => ((n % length) + length) % length;
const noise = (seed, offset) => wrap(Math.sin(seed * 17.17 + offset * 83.29) * 28363.183, 1);

function mesh(parent, geometry, material, x = 0, y = 0, z = 0) {
  const child = new THREE.Mesh(geometry, material);
  child.position.set(x, y, z);
  parent.add(child);
  return child;
}

function glowTexture() {
  const surface = document.createElement('canvas');
  surface.width = surface.height = 64;
  const ctx = surface.getContext('2d');
  const fade = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  fade.addColorStop(0, 'rgba(255,255,255,0.88)');
  fade.addColorStop(0.25, 'rgba(255,255,255,0.3)');
  fade.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(surface);
}

function sprite(parent, texture, color, size, opacity = 1) {
  const item = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, color, opacity, depthWrite: false, blending: THREE.AdditiveBlending }));
  item.scale.setScalar(size);
  parent.add(item);
  return item;
}

function shell(parent, outline, thickness, material) {
  const shape = new THREE.Shape(outline.map(([x, z]) => new THREE.Vector2(x, -z)));
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: thickness, bevelEnabled: true, bevelSegments: 1, steps: 1, bevelSize: 0.065, bevelThickness: 0.065,
  });
  geometry.rotateX(-Math.PI / 2);
  return mesh(parent, geometry, material);
}

function buildShip(scene, texture) {
  const ship = new THREE.Group();
  scene.add(ship);
  const white = metal(0xd9e7fc);
  const dark = metal(0x192440);
  const rose = metal(0xe13c76);
  const cyan = light(0x8efaff);
  shell(ship, [[0,-2.45],[0.54,-1.13],[0.76,0.86],[0.41,1.45],[-0.41,1.45],[-0.76,0.86],[-0.54,-1.13]], 0.3, white);
  for (const side of [-1, 1]) {
    const wing = shell(ship, [[0.42,-0.98],[1.98,0.96],[1.94,1.54],[0.64,1.11]].map(([x,z]) => [x * side,z]), 0.11, dark);
    wing.position.y = -0.08;
    shell(ship, [[0.69,-0.52],[1.89,0.96],[1.83,1.24],[0.96,0.61]].map(([x,z]) => [x * side,z]), 0.08, white);
    shell(ship, [[1.41,0.44],[1.98,0.96],[1.94,1.54],[1.72,1.17]].map(([x,z]) => [x * side,z]), 0.085, rose);
    mesh(ship, box(0.38, 0.32, 1.48), dark, side * 0.62, 0.09, 0.66);
    mesh(ship, box(0.23, 0.13, 0.09), cyan, side * 0.62, 0.1, 1.44);
    mesh(ship, box(0.035, 0.028, 0.85), cyan, side * 0.65, 0.28, 0.33);
    const flame = sprite(ship, texture, 0x63dfff, 1.65, 0.9);
    flame.position.set(side * 0.62, 0.11, 1.65);
    flame.userData.flame = true;
  }
  const canopy = mesh(ship, new THREE.SphereGeometry(1, 20, 12), new THREE.MeshPhysicalMaterial({ color: 0x102956, metalness: 0.48, roughness: 0.2, clearcoat: 1 }), 0, 0.34, -0.47);
  canopy.scale.set(0.34, 0.27, 0.91);
  mesh(ship, box(0.1, 0.025, 0.24), light(0xffb0cb), 0, 0.64, -0.34);
  return ship;
}

function buildRibs(scene, materials) {
  const rib = new THREE.Group();
  const { graph, rail, secondary } = materials;
  for (let side of [-1, 1]) {
    mesh(rib, box(0.38, 0.26, RIB_GAP), graph, 6.7 * side, -0.28);
    mesh(rib, box(0.055, 0.04, RIB_GAP), rail, 6.45 * side, -0.11);
    mesh(rib, box(0.08, 0.035, 5.6), secondary, 6.8 * side, -0.12, -2);
    mesh(rib, box(0.35, 6.7, 0.85), graph, 7.85 * side, 1.9).rotation.z = side * 0.25;
    mesh(rib, box(0.05, 6.5, 0.07), rail, 7.65 * side, 1.9, 0.47).rotation.z = side * 0.25;
    mesh(rib, box(3.7, 0.25, 0.78), graph, 5.3 * side, 6.18).rotation.z = -side * 0.53;
    mesh(rib, box(3.5, 0.08, 0.07), secondary, 5.26 * side, 6.07, 0.43).rotation.z = -side * 0.53;
  }
  mesh(rib, box(7.58, 0.23, 0.72), graph, 0, 7.15);
  mesh(rib, box(7.55, 0.07, 0.07), rail, 0, 7.05, 0.4);
  for (let lane = 0; lane < TRACK.lanes; lane++) {
    mesh(rib, box(0.035, 0.02, 2.2), materials.mark, laneX(lane), -0.46, -2.4);
  }
  mesh(rib, box(13, 0.025, 0.035), materials.mark, 0, -0.46, 5.1);
  return Array.from({ length: 16 }, (_, index) => {
    const section = index ? rib.clone() : rib;
    if (index % 3 === 2) section.children.slice(0, 13).forEach(part => { part.visible = part.geometry.parameters.height < 0.2 && part.geometry.parameters.depth > 1; });
    scene.add(section);
    return section;
  });
}

function makeProps(texture) {
  const rockGeometry = new THREE.IcosahedronGeometry(1, 1);
  const rockPoints = rockGeometry.attributes.position;
  for (let i = 0; i < rockPoints.count; i++) {
    const point = new THREE.Vector3().fromBufferAttribute(rockPoints, i);
    point.multiplyScalar(0.83 + 0.29 * noise(point.x * 7 + point.y * 23 + point.z * 65, 3));
    rockPoints.setXYZ(i, point.x, point.y, point.z);
  }
  rockGeometry.computeVertexNormals();
  const stone = new THREE.MeshStandardMaterial({ color: 0x625577, metalness: 0.38, roughness: 0.69, flatShading: true });
  const rock = new THREE.Group();
  mesh(rock, rockGeometry, stone).scale.set(0.98, 1.23, 1.08);
  mesh(rock, new THREE.IcosahedronGeometry(0.5, 0), metal(0x944e79), -0.65, 0.32, -0.19);
  const seam = mesh(rock, new THREE.TorusGeometry(0.78, 0.023, 5, 23), light(0xff79c3));
  seam.rotation.set(1.2, 0.34, 0);

  const barrier = new THREE.Group();
  const warning = light(0xff779f);
  const frame = metal(0x71304e);
  const beam = new THREE.MeshBasicMaterial({ color: 0xff305e, transparent: true, opacity: 0.32, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
  for (const side of [-1, 1]) {
    mesh(barrier, box(0.16, 1.68, 0.38), frame, side * 0.97, 0);
    mesh(barrier, box(0.045, 1.67, 0.07), warning, side * 0.87, 0, 0.23);
  }
  mesh(barrier, new THREE.PlaneGeometry(1.81, 1.35), beam);
  for (let i = -1; i <= 1; i++) mesh(barrier, box(1.85, 0.039, 0.047), warning, 0, i * 0.62, 0.12);
  sprite(barrier, texture, 0xff4779, 3.15, 0.57);

  const charge = new THREE.Group();
  mesh(charge, new THREE.OctahedronGeometry(0.43), new THREE.MeshStandardMaterial({ color: 0x76ffff, emissive: 0x2cbda8, emissiveIntensity: 1.75, metalness: 0.4, roughness: 0.22 }));
  mesh(charge, new THREE.TorusGeometry(0.66, 0.026, 6, 32), light(0xb7fff3));
  mesh(charge, new THREE.TorusGeometry(0.58, 0.02, 6, 28), light(0x66deff)).rotation.y = Math.PI / 2;
  sprite(charge, texture, 0x42ffd9, 2.9, 0.73);
  return { R: rock, X: barrier, '+': charge, stone, rockGeometry };
}

export class FlightView {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.65));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.25;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x090b20);
    new THREE.TextureLoader().load('./assets/bg.jpg', texture => {
      texture.colorSpace = THREE.SRGBColorSpace;
      this.scene.background = texture;
      this.fitBackground();
    });
    this.camera = new THREE.PerspectiveCamera(55, 1, 0.13, 250);
    this.scene.add(new THREE.HemisphereLight(0xb5d5ff, 0x63387e, 2.55));
    const keyLight = new THREE.DirectionalLight(0xeef7ff, 3.1);
    keyLight.position.set(-5, 8, 5);
    this.scene.add(keyLight);
    const rim = new THREE.DirectionalLight(0xee8aff, 3.2);
    rim.position.set(5, 2, -13);
    this.scene.add(rim);
    this.scene.fog = new THREE.FogExp2(0x231746, 0.013);
    this.texture = glowTexture();
    this.ship = buildShip(this.scene, this.texture);
    this.shadow = mesh(this.scene, new THREE.PlaneGeometry(4.6, 7.3), new THREE.MeshBasicMaterial({ map: this.texture, color: 0x000008, transparent: true, opacity: 0.76, depthWrite: false }));
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.position.y = -0.42;
    const deckGlow = mesh(this.scene, new THREE.PlaneGeometry(26, 110), new THREE.MeshBasicMaterial({ map: this.texture, color: 0x4b2692, transparent: true, opacity: 0.48, depthWrite: false, blending: THREE.AdditiveBlending }));
    deckGlow.rotation.x = -Math.PI / 2;
    deckGlow.position.set(0, -0.5, -41);
    this.materials = { graph: metal(0x313454), rail: light(0x9c76ff), secondary: light(0x54eaff), mark: light(0x4e456e) };
    this.ribs = buildRibs(this.scene, this.materials);
    this.props = makeProps(this.texture);
    this.scenery = Array.from({ length: 26 }, (_, i) => {
      const asteroid = mesh(this.scene, this.props.rockGeometry, this.props.stone);
      asteroid.scale.setScalar(0.46 + noise(i, 5) * 2.45);
      return asteroid;
    });
    this.objectMeshes = new Map();
    this.pools = { R: [], X: [], '+': [] };
    this.particles = Array.from({ length: 72 }, () => {
      const mote = sprite(this.scene, this.texture, 0xffffff, 0.8);
      mote.visible = false;
      return { mote, velocity: new THREE.Vector3(), age: 0 };
    });
    this.cursor = 0;
    this.starPositions = new Float32Array(250 * 6);
    const starGeometry = new THREE.BufferGeometry();
    starGeometry.setAttribute('position', new THREE.BufferAttribute(this.starPositions, 3).setUsage(THREE.DynamicDrawUsage));
    const stars = new THREE.LineSegments(starGeometry, new THREE.LineBasicMaterial({ color: 0xadcbff, transparent: true, opacity: 0.58, blending: THREE.AdditiveBlending, depthWrite: false }));
    stars.frustumCulled = false;
    this.scene.add(stars);
    this.clock = 0;
    this.shake = 0;
    this.resize();
  }

  fitBackground() {
    const texture = this.scene.background;
    if (!texture.isTexture) return;
    const ratio = this.camera.aspect / (texture.image.width / texture.image.height);
    texture.repeat.set(Math.min(1, ratio), Math.min(1, 1 / ratio));
    texture.offset.set((1 - texture.repeat.x) / 2, (1 - texture.repeat.y) / 2);
  }

  resize() {
    const { clientWidth: width, clientHeight: height } = this.canvas;
    if (!width || !height) return;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.fov = 55 + Math.max(0, 0.56 - this.camera.aspect) * 48;
    this.camera.updateProjectionMatrix();
    this.fitBackground();
  }

  resetEffects() {
    this.shake = 0;
    for (const part of this.particles) part.mote.visible = false;
  }

  burst(event) {
    const impact = event.type === 'impact';
    if (impact) this.shake = 0.48;
    for (let i = 0; i < (impact ? 28 : 16); i++) {
      const part = this.particles[this.cursor++ % this.particles.length];
      part.age = 0.4 + Math.random() * 0.45;
      part.mote.visible = true;
      part.mote.position.set(event.x, SHIP_Y, 0);
      part.mote.material.color.setHex(impact ? 0xff6380 : 0x71ffe1);
      part.velocity.set((Math.random() - 0.5) * 12, (Math.random() - 0.36) * 5, 2 + Math.random() * 11);
    }
  }

  objects(objects, distance) {
    const live = new Set(objects);
    for (const [object, prop] of this.objectMeshes) {
      if (live.has(object)) continue;
      this.scene.remove(prop);
      this.pools[object.kind].push(prop);
      this.objectMeshes.delete(object);
    }
    for (const object of objects) {
      let prop = this.objectMeshes.get(object);
      if (!prop) {
        prop = this.pools[object.kind].pop() || this.props[object.kind].clone();
        this.objectMeshes.set(object, prop);
        this.scene.add(prop);
      }
      const spin = this.clock * 1.85 + object.seed;
      prop.position.set(object.x, object.kind === '+' ? 1.12 + 0.14 * Math.sin(spin) : 0.91, distance - object.z);
      if (object.kind === 'R') prop.rotation.set(spin * 0.26, spin * 0.47, object.seed);
      if (object.kind === '+') prop.rotation.set(0.18, spin, 0.18 * Math.sin(spin));
    }
  }

  draw(flight, dt) {
    const title = flight.phase === 'title';
    const ambient = title || flight.phase === 'playing';
    this.clock += ambient ? dt : 0;
    this.idle = title ? (this.idle || 0) + dt * 13 : 0;
    const distance = flight.distance + this.idle;
    const palette = PALETTES[flight.sector.palette];
    this.materials.rail.color.setHex(palette.rail);
    this.materials.secondary.color.setHex(palette.secondary);
    this.scene.fog.color.setHex(palette.fog);
    this.ribs.forEach((rib, i) => { rib.position.z = 12 - wrap(i * RIB_GAP - distance, RIB_GAP * this.ribs.length); });
    this.scenery.forEach((rock, i) => {
      const side = i % 2 ? 1 : -1;
      const depth = wrap(i * 11.2 - distance, 222);
      rock.position.set(side * (8.7 + noise(i, 0) * 13), -2.7 + noise(i, 1) * 12, 10 - depth);
      rock.rotation.set(i + this.clock * 0.19, i * 1.7 + this.clock * 0.12, i * 0.3);
    });
    this.objects(title ? [] : flight.objects, distance);
    const boost = flight.boost > 0;
    for (let i = 0; i < 250; i++) {
      const x = (noise(i, 3) - 0.5) * 47;
      const y = (noise(i, 4) - 0.35) * 22;
      const z = 10 - wrap(i * 1.017 - distance * (boost ? 1.1 : 1), 216);
      const length = (boost ? 4.5 : 1.5) * noise(i, 7) + 0.15;
      this.starPositions.set([x, y, z, x, y, z - length], i * 6);
    }
    this.scene.children.find(child => child.isLineSegments).geometry.attributes.position.needsUpdate = true;
    const bob = Math.sin(this.clock * 2.25);
    this.ship.position.set(title ? bob * 0.42 : flight.x, SHIP_Y + bob * (title ? 0.19 : 0.055), title ? -4.8 : 0);
    this.ship.rotation.set(title ? -0.05 : 0.025, title ? -0.15 + bob * 0.14 : -flight.bank * 0.29, title ? -0.17 + bob * 0.12 : -flight.bank);
    this.ship.visible = flight.hull > 0 && (flight.grace <= 0 || Math.floor(flight.grace * 15) % 3 !== 1);
    this.shadow.position.x = this.ship.position.x;
    this.shadow.position.z = this.ship.position.z;
    this.ship.children.filter(child => child.userData.flame).forEach(flame => flame.scale.set(1.55 + bob * 0.2, boost ? 4 : 1.85 + bob * 0.3, 1));
    for (const part of this.particles) {
      if (!part.mote.visible) continue;
      part.age -= dt;
      part.mote.visible = part.age > 0;
      part.mote.material.opacity = Math.min(1, part.age * 2);
      part.mote.position.addScaledVector(part.velocity, dt);
    }
    this.shake = Math.max(0, this.shake - dt * 2);
    const cameraX = title ? 0 : flight.x * 0.23;
    this.camera.position.set(cameraX + Math.sin(this.clock * 170) * this.shake, (title ? 4.75 : 5.29) + Math.cos(this.clock * 146) * this.shake * 0.7, 12.4);
    this.camera.lookAt(cameraX * 0.3, title ? 1.1 : 3.15, -25);
    this.renderer.render(this.scene, this.camera);
  }
}

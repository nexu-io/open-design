import * as THREE from '../vendor/three.module.min.js';
import { WIDTH, DEPTH, STEP, MAX_CREATURES, PALETTES, TOOLS } from './config.js';
import { cellIndex, hash, within } from './game.js';

const centerX = (WIDTH - 1) / 2;
const centerZ = (DEPTH - 1) / 2;
const floor = -1.28;
const count = WIDTH * DEPTH;
const burstCount = 280;
const color = (value) => new THREE.Color(value);
const material = (parameters = {}) => new THREE.MeshStandardMaterial({ roughness: 0.7, ...parameters });

function terrainGrain() {
  const tile = document.createElement('canvas');
  tile.width = tile.height = 64;
  const context = tile.getContext('2d');
  const pixels = context.createImageData(64, 64);
  for (let i = 0; i < 64 * 64; i++) {
    const shade = 219 + hash(i) * 32 - (hash(i + 41) > 0.97 ? 33 : 0);
    pixels.data.set([shade, shade, shade, 255], i * 4);
  }
  context.putImageData(pixels, 0, 0);
  const texture = new THREE.CanvasTexture(tile);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function contactShadow() {
  const tile = document.createElement('canvas');
  tile.width = tile.height = 64;
  const context = tile.getContext('2d');
  const falloff = context.createRadialGradient(32, 32, 0, 32, 32, 32);
  falloff.addColorStop(0, 'rgba(8, 19, 24, 0.82)');
  falloff.addColorStop(0.48, 'rgba(8, 19, 24, 0.49)');
  falloff.addColorStop(1, 'rgba(8, 19, 24, 0)');
  context.fillStyle = falloff;
  context.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(tile);
}

export class SandboxRenderer {
  constructor(canvas, popups) {
    this.canvas = canvas;
    this.popups = popups;
    this.scene = new THREE.Scene();
    this.scene.background = color('#0b2023');
    new THREE.TextureLoader().load('./assets/bg.jpg', (texture) => {
      texture.colorSpace = THREE.SRGBColorSpace;
      this.scene.background = texture;
      this.scene.backgroundIntensity = 0.17;
    });
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.gl.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.6));
    this.gl.toneMapping = THREE.ACESFilmicToneMapping;
    this.gl.toneMappingExposure = 1.12;
    this.camera = new THREE.OrthographicCamera(-10, 10, 8, -8, 0.1, 85);
    this.ray = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.target = new THREE.Vector3();
    this.transform = new THREE.Object3D();
    this.palette = PALETTES.fern;
    this.particles = [];
    this.labels = [];
    this.offset = null;
    this.shake = 0;

    this.scene.add(new THREE.HemisphereLight('#e0fff2', '#64717f', 2.05));
    const sun = new THREE.DirectionalLight('#fff2cf', 2.45);
    sun.position.set(-9, 17, 10);
    this.scene.add(sun);
    const rim = new THREE.DirectionalLight('#84e7ff', 1.15);
    rim.position.set(11, 5, -12);
    this.scene.add(rim);

    // Textured decals give soft contact shadows without a WebGL depth pass.
    const shadowMap = contactShadow();
    this.makeBase(shadowMap);
    this.soil = this.instances(new THREE.BoxGeometry(), material(), count);
    this.grass = this.instances(new THREE.BoxGeometry(), material({ map: terrainGrain(), roughness: 0.62 }), count);
    this.strata = this.instances(new THREE.BoxGeometry(), material(), count);
    this.water = this.instances(new THREE.BoxGeometry(), material({ roughness: 0.19, metalness: 0.1 }), count);
    this.water.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 10);
    this.wetCells = new Uint8Array(count);
    this.ripples = this.instances(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial({
      color: '#b6fff5', transparent: true, opacity: 0.46, depthWrite: false,
    }), count * 2);
    this.pebbles = this.instances(new THREE.DodecahedronGeometry(1, 0), material(), count * 2);
    this.foliage = this.instances(new THREE.IcosahedronGeometry(1, 0), material(), count * 3);
    this.flowers = this.instances(new THREE.IcosahedronGeometry(1, 0), material(), count);
    this.markerEdges = this.instances(new THREE.TorusGeometry(0.32, 0.046, 5, 24),
      new THREE.MeshBasicMaterial({ color: '#273b36' }), count);
    this.markers = this.instances(new THREE.TorusGeometry(0.32, 0.028, 5, 24), new THREE.MeshBasicMaterial(), count);
    this.cursor = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.034, 6, 32), new THREE.MeshBasicMaterial());
    this.cursor.rotation.x = -Math.PI / 2;
    this.scene.add(this.cursor);
    this.hoppers = Array.from({ length: MAX_CREATURES }, (_, i) => this.makeHopper(i));
    this.hopperShadows = this.instances(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial({
      map: shadowMap, transparent: true, depthWrite: false, opacity: 0.86,
    }), MAX_CREATURES);
    this.burst = this.instances(new THREE.IcosahedronGeometry(1, 0), new THREE.MeshBasicMaterial(), burstCount);
    this.dust = this.instances(new THREE.SphereGeometry(1, 5, 4), new THREE.MeshBasicMaterial({
      color: '#b5eeb2', transparent: true, opacity: 0.65,
    }), 45);
    this.dust.count = 45;
    this.resize();
  }

  instances(geometry, surface, size) {
    const mesh = new THREE.InstancedMesh(geometry, surface, size);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.count = 0;
    mesh.frustumCulled = false;
    this.scene.add(mesh);
    return mesh;
  }

  pose(mesh, index, x, y, z, sx, sy, sz, rx = 0, ry = 0, rz = 0) {
    this.transform.position.set(x, y, z);
    this.transform.scale.set(sx, sy, sz);
    this.transform.rotation.set(rx, ry, rz);
    this.transform.updateMatrix();
    mesh.setMatrixAt(index, this.transform.matrix);
  }

  finish(mesh, size = mesh.count) {
    mesh.count = size;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }

  makeBase(shadowMap) {
    for (const [w, d, y, height, shade] of [
      [12.38, 10.38, -1.75, 0.35, '#152a35'],
      [12.6, 10.6, -1.52, 0.14, '#376068'],
      [12.27, 10.27, -1.39, 0.27, '#293d49'],
    ]) {
      const base = new THREE.Mesh(new THREE.BoxGeometry(w, height, d), material({ color: shade, roughness: 0.43 }));
      base.position.y = y;
      this.scene.add(base);
    }
    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(23, 20), new THREE.MeshBasicMaterial({
      map: shadowMap, transparent: true, depthWrite: false,
    }));
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.set(0.65, -1.97, 0.35);
    this.scene.add(shadow);
    const accents = this.instances(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial({ color: '#6fe0bb' }), 18);
    let i = 0;
    for (let x = -5.5; x <= 5.5; x++) this.pose(accents, i++, x, -1.51, 5.31, 0.34, 0.024, 0.018);
    for (let z = -4; z <= 4; z += 1.6) this.pose(accents, i++, 6.31, -1.51, z, 0.018, 0.024, 0.34);
    this.finish(accents, i);
  }

  makeHopper(i) {
    const hopper = new THREE.Group();
    const body = material({ color: i % 3 === 1 ? '#f0a970' : '#9cd95f', roughness: 0.32 });
    const belly = material({ color: '#eef5ba', roughness: 0.45 });
    const eye = material({ color: '#142c39', roughness: 0.18 });
    const glint = new THREE.MeshBasicMaterial({ color: '#ffffff' });
    const shape = new THREE.SphereGeometry(1, 12, 8);
    function part(surface, x, y, z, sx, sy, sz) {
      const mesh = new THREE.Mesh(shape, surface);
      mesh.position.set(x, y, z);
      mesh.scale.set(sx, sy, sz);
      hopper.add(mesh);
      return mesh;
    }
    part(body, 0, 0.19, 0, 0.23, 0.2, 0.28);
    part(belly, 0, 0.135, 0.115, 0.175, 0.12, 0.185);
    for (const side of [-1, 1]) {
      part(body, side * 0.145, 0.36, 0.02, 0.078, 0.145, 0.075).rotation.z = -side * 0.28;
      part(eye, side * 0.10, 0.255, 0.22, 0.045, 0.053, 0.04);
      part(glint, side * 0.10 - 0.01, 0.271, 0.255, 0.012, 0.012, 0.007);
    }
    this.scene.add(hopper);
    return hopper;
  }

  resize() {
    this.width = this.canvas.clientWidth;
    this.height = this.canvas.clientHeight;
    this.gl.setSize(this.width, this.height, false);
  }

  frameGame(game, time) {
    const aspect = this.width / Math.max(1, this.height);
    const title = game.phase === 'ready';
    const wide = aspect > 1.25;
    const vertical = Math.max(title && wide ? 8.5 : 7.6, (title && wide ? 14.6 : 8.8) / aspect);
    this.camera.left = -vertical * aspect;
    this.camera.right = vertical * aspect;
    this.camera.top = vertical;
    this.camera.bottom = -vertical;
    this.camera.updateProjectionMatrix();
    this.camera.position.set(12.5, 15, 18);
    this.camera.lookAt(0, 0, 0);
    const shiftX = title && wide ? -vertical * aspect * 0.28 : 0;
    const shiftY = wide ? (title ? -0.16 : -0.18) : title ? vertical * 0.32 : 0;
    this.camera.translateX(shiftX + Math.sin(time * 89) * this.shake);
    this.camera.translateY(shiftY + Math.cos(time * 76) * this.shake * 0.42);
    this.camera.updateMatrixWorld();
  }

  reset(game) {
    this.offset = null;
    this.palette = PALETTES[game.layout.palette];
    this.particles.length = 0;
    this.labels.length = 0;
    this.popups.replaceChildren();
    this.shake = 0;
  }

  updateTerrain(game) {
    let stones = 0;
    let leaves = 0;
    let flowers = 0;
    for (let i = 0; i < count; i++) {
      const x = i % WIDTH - centerX;
      const z = Math.floor(i / WIDTH) - centerZ;
      const y = game.terrain[i] * STEP;
      const variation = hash(i + game.layout.seed * 57);
      const grass = game.terrain[i] < 0 ? color(this.palette.soil).lerp(color(this.palette.grass), 0.42)
        : color(this.palette.grass).lerp(color(this.palette.light), variation * 0.65);
      this.pose(this.soil, i, x, (floor + y) / 2, z, 0.99, y - floor, 0.99);
      this.soil.setColorAt(i, color(this.palette.soil).lerp(color(this.palette.rock), variation * 0.28));
      this.pose(this.strata, i, x, floor + 0.22, z, 1, 0.25, 1);
      this.strata.setColorAt(i, color(this.palette.rock).multiplyScalar(0.78 + variation * 0.25));
      this.pose(this.grass, i, x, y - 0.05, z, 0.991, 0.12, 0.991);
      this.grass.setColorAt(i, grass);
      if (variation > 0.6) {
        const rock = color('#acb8a5').multiplyScalar(0.69 + variation * 0.27);
        for (let n = 0; n < 2; n++) {
          this.pose(this.pebbles, stones, x + 0.33 - n * 0.16, y + 0.02, z - 0.3 + n * 0.1, 0.08, 0.044, 0.063, 0, i + n);
          this.pebbles.setColorAt(stones++, rock);
        }
      }
      if (variation < 0.26 && game.terrain[i] >= 0) {
        for (let n = 0; n < 3; n++) {
          this.pose(this.foliage, leaves, x - 0.32 + n * 0.07, y + 0.12, z + 0.24, 0.052, 0.18 + variation * 0.18, 0.068, 0.28, 0, (1 - n) * 0.43);
          this.foliage.setColorAt(leaves++, color(this.palette.plant).multiplyScalar(0.66 + n * 0.16));
        }
        if (variation < 0.13) {
          this.pose(this.flowers, flowers, x - 0.25, y + 0.25, z + 0.26, 0.068, 0.045, 0.068);
          this.flowers.setColorAt(flowers++, color(i % 2 ? '#ffe093' : '#ffb6b2'));
        }
      }
    }
    for (const mesh of [this.soil, this.strata, this.grass]) this.finish(mesh, count);
    this.grass.computeBoundingSphere();
    this.finish(this.pebbles, stones);
    this.finish(this.foliage, leaves);
    this.finish(this.flowers, flowers);
    this.offset = game.terrainVersion;
  }

  updateWater(game, time) {
    let wet = 0;
    let ripples = 0;
    for (let i = 0; i < count; i++) {
      if (game.water[i] < 0.045) continue;
      const x = i % WIDTH - centerX;
      const z = Math.floor(i / WIDTH) - centerZ;
      const depth = game.water[i] * STEP;
      const earth = game.terrain[i] * STEP;
      const y = earth + depth;
      this.pose(this.water, wet, x, earth + depth / 2 + 0.027, z, 0.975, depth, 0.975);
      const shade = color(this.palette.water).lerp(color('#096582'), Math.min(depth * 0.65, 0.65));
      this.wetCells[wet] = i;
      this.water.setColorAt(wet++, shade.multiplyScalar(0.93 + hash(i + 1) * 0.13));
      if (depth < 0.075 || (i + 2) % 3 === 0) continue;
      const wave = time * 1.8 + i * 2.39;
      this.pose(this.ripples, ripples++, x + Math.sin(wave) * 0.15, y + 0.031, z - 0.16, 0.28 + 0.13 * Math.sin(wave), 0.024, 1, -Math.PI / 2);
      this.pose(this.ripples, ripples++, x - 0.12, y + 0.032, z + 0.18 + Math.cos(wave) * 0.06, 0.18, 0.017, 1, -Math.PI / 2);
    }
    this.finish(this.water, wet);
    this.finish(this.ripples, ripples);
  }

  updateGuides(game, time) {
    const active = game.phase === 'playing' || game.phase === 'paused';
    const progress = active ? game.progress() : [];
    const pending = active ? game.layout.goals.filter((goal, i) => progress[i] < goal.count) : [];
    let size = 0;
    for (let i = 0; i < count; i++) {
      const x = i % WIDTH;
      const z = Math.floor(i / WIDTH);
      const matches = pending.filter((goal) => within(x, z, goal.area));
      const goal = matches.find((entry) => entry.tool === game.tool) ?? matches[0];
      if (!goal) continue;
      const y = (game.terrain[i] + game.water[i]) * STEP;
      const pulse = goal.tool === game.tool ? 1.08 + Math.sin(time * 4 + i * 0.29) * 0.12 : 0.72;
      this.pose(this.markerEdges, size, x - centerX, y + 0.032, z - centerZ, pulse, pulse, 0.7, -Math.PI / 2);
      this.pose(this.markers, size, x - centerX, y + 0.043, z - centerZ, pulse, pulse, 1, -Math.PI / 2);
      this.markers.setColorAt(size++, color(TOOLS[goal.tool].color).multiplyScalar(goal.tool === game.tool ? 1 : 0.6));
    }
    this.finish(this.markerEdges, size);
    this.finish(this.markers, size);
    const { x, z } = game.cursor;
    const i = cellIndex(x, z);
    this.cursor.visible = game.phase === 'playing';
    this.cursor.position.set(x - centerX, (game.terrain[i] + game.water[i]) * STEP + 0.067, z - centerZ);
    this.cursor.material.color.set(TOOLS[game.tool].color);
  }

  emit(event) {
    const x = event.x - centerX;
    const z = event.z - centerZ;
    const y = event.height + 0.16;
    const tint = TOOLS[event.tool]?.color ?? '#dbffaf';
    const splash = event.tool === 'water';
    const victory = event.tool === 'win';
    const amount = victory ? 74 : splash ? 14 : 9;
    for (let n = 0; n < amount; n++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 0.35 + Math.random() * (victory ? 3.3 : 1.6);
      const maxAge = (victory ? 0.8 : 0.32) + Math.random() * 0.43;
      this.particles.push({
        x, y, z, vx: Math.cos(angle) * speed, vy: 0.9 + Math.random() * (victory ? 5.8 : 2.0),
        vz: Math.sin(angle) * speed, age: 0, maxAge, size: 0.04 + Math.random() * 0.06,
        tint: color(tint).lerp(color('#fff9d9'), Math.random() * 0.46),
      });
    }
    if (this.particles.length > burstCount) this.particles.splice(0, this.particles.length - burstCount);
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.shake = reduced ? 0 : Math.max(this.shake, victory ? 0.16 : splash ? 0.015 : 0.041);
    if (!event.points) return;
    if (this.labels.length >= 15) this.labels.shift().node.remove();
    const node = document.createElement('span');
    node.className = 'score-popup';
    node.style.color = tint;
    node.textContent = event.combo > 1 ? `+${event.points}  ×${event.combo}` : `+${event.points}`;
    this.popups.append(node);
    this.labels.push({ x, y: y + 0.4, z, node, age: 0 });
  }

  updateEffects(dt, time) {
    this.shake *= Math.exp(-16 * dt);
    this.particles = this.particles.filter((p) => {
      p.age += dt;
      return p.age < p.maxAge;
    });
    for (const [i, p] of this.particles.entries()) {
      p.vy -= dt * 6;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      const s = p.size * (1 - p.age / p.maxAge);
      this.pose(this.burst, i, p.x, p.y, p.z, s, s, s, 0, p.age * 8);
      this.burst.setColorAt(i, p.tint);
    }
    this.finish(this.burst, this.particles.length);
    this.labels = this.labels.filter((label) => {
      label.age += dt;
      if (label.age >= 0.94) {
        label.node.remove();
        return false;
      }
      this.target.set(label.x, label.y + label.age * 1.3, label.z).project(this.camera);
      label.node.style.left = `${(this.target.x + 1) * this.width / 2}px`;
      label.node.style.top = `${(1 - this.target.y) * this.height / 2}px`;
      label.node.style.opacity = Math.min(1, (0.94 - label.age) * 3);
      return true;
    });
    for (let i = 0; i < this.dust.count; i++) {
      const size = 0.012 + hash(i + 34) * 0.017;
      this.pose(this.dust, i, hash(i) * 20 - 10 + Math.sin(time + i),
        hash(i + 8) * 4 - 0.6 + Math.sin(time + i) * 0.26, hash(i + 23) * 16 - 8, size, size, size);
    }
    this.finish(this.dust);
  }

  render(game, dt, time) {
    this.frameGame(game, time);
    if (this.offset !== game.terrainVersion) this.updateTerrain(game);
    this.updateWater(game, time);
    this.updateGuides(game, time);
    for (const [i, mesh] of this.hoppers.entries()) {
      const creature = game.creatures[i];
      mesh.visible = Boolean(creature);
      if (!creature) continue;
      const cell = cellIndex(Math.round(creature.x), Math.round(creature.z));
      const hop = Math.abs(Math.sin(creature.gait * Math.PI)) ** 2 * 0.19;
      const x = creature.x - centerX;
      const z = creature.z - centerZ;
      const y = (game.terrain[cell] + game.water[cell]) * STEP;
      mesh.position.set(x, y + hop, z);
      mesh.rotation.y = creature.angle;
      this.pose(this.hopperShadows, i, x + 0.04, y + 0.035, z - 0.045, 0.64 + hop, 0.54 + hop, 1, -Math.PI / 2);
    }
    this.finish(this.hopperShadows, game.creatures.length);
    this.updateEffects(dt, time);
    this.gl.render(this.scene, this.camera);
  }

  pick(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    this.pointer.set((clientX - rect.left) / rect.width * 2 - 1, 1 - (clientY - rect.top) / rect.height * 2);
    this.ray.setFromCamera(this.pointer, this.camera);
    const hit = this.ray.intersectObjects([this.water, this.grass])[0];
    if (!hit) return null;
    const i = hit.object === this.water ? this.wetCells[hit.instanceId] : hit.instanceId;
    return { x: i % WIDTH, z: Math.floor(i / WIDTH) };
  }
}

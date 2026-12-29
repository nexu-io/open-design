import * as THREE from '../vendor/three.module.min.js';
import { PALETTES, RANGE, STAGES } from './config.js';

const TAU = Math.PI * 2;
const PARTICLE_COUNT = 72;

function randomFrom(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function matte(color) {
  return new THREE.MeshStandardMaterial({ color, roughness: .8, flatShading: true });
}

function terrain(material) {
  const random = randomFrom(23);
  const shape = new THREE.PlaneGeometry(94, 70, 54, 49);
  shape.rotateX(-Math.PI / 2);
  shape.translate(0, 0, 11);
  const positions = shape.attributes.position;
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i);
    const z = positions.getZ(i);
    positions.setXYZ(i, x + (random() - .5) * .65,
      Math.min(1.8, Math.max(0, Math.abs(x) - 4.6) * .17) * (random() - .35) - .08,
      z + (random() - .5) * .65);
  }
  const facets = shape.toNonIndexed();
  shape.dispose();
  facets.computeVertexNormals();
  const colors = [];
  for (let i = 0; i < facets.attributes.position.count; i += 3) {
    const value = .65 + random() * .40;
    colors.push(value, value, value, value, value, value, value, value, value);
  }
  facets.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return new THREE.Mesh(facets, material);
}

function ribbon(center, width, from, to, material, height = .035) {
  const vertices = [];
  const indices = [];
  for (let i = 0; i <= 40; i++) {
    const z = from + (to - from) * i / 40;
    const x = center(z);
    const w = width(z);
    vertices.push(x - w, height, z, x + w, height, z);
    if (i) {
      const p = i * 2;
      indices.push(p - 2, p, p - 1, p - 1, p, p + 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return new THREE.Mesh(geometry, material);
}

function instances(scene, geometry, material, items) {
  const mesh = new THREE.InstancedMesh(geometry, material, items.length);
  const transform = new THREE.Object3D();
  const tint = new THREE.Color();
  items.forEach(({ x, y, z, sx, sy, sz, angle = 0, light = 1 }, index) => {
    transform.position.set(x, y, z);
    transform.scale.set(sx, sy, sz);
    transform.rotation.y = angle;
    transform.updateMatrix();
    mesh.setMatrixAt(index, transform.matrix);
    mesh.setColorAt(index, tint.setScalar(light));
  });
  scene.add(mesh);
  return mesh;
}

function landscape(scene) {
  const turf = matte(0xffffff);
  turf.vertexColors = true;
  const track = matte(0xffffff);
  const trackEdge = matte(0xffffff);
  const pine = matte(0xffffff);
  const leaf = matte(0xffffff);
  const rock = matte(0xffffff);
  const ridge = matte(0xffffff);
  const bark = matte(0x665240);
  const rail = matte(0x57756a);
  const marker = matte(0xe4d7ac);
  const railTop = matte(0xa5ab88);
  const trailGravel = matte(0xa88b5a);
  const shade = new THREE.MeshBasicMaterial({ color: '#293c24', transparent: true, opacity: .19, depthWrite: false });
  const random = randomFrom(125);
  const path = z => .62 * Math.sin(z * .33) + .37 * Math.sin(z * .65);
  const laneWidth = z => 2.95 + .16 * Math.sin(z * .72);

  scene.add(terrain(turf));
  scene.add(ribbon(path, z => laneWidth(z) + .25, -24, 46, trackEdge, .025));
  scene.add(ribbon(path, laneWidth, -24, 46, track));
  const ruts = matte(0xffffff);
  for (const side of [-1, 1]) {
    scene.add(ribbon(z => path(z) + side * 1.65, z => .065 + .026 * Math.sin(z), -24, 46, ruts, .042));
  }

  const trees = [];
  const crowns = [];
  const trunks = [];
  const stones = [];
  const hills = [];
  const blades = [];
  const stakes = [];
  const caps = [];
  const rails = [];
  const railTops = [];
  const ties = [];
  const shadows = [];
  const gravel = [];
  for (let i = 0; i < 108; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const z = i < 60 ? 22 - i * .70 : -16 - random() * 10;
    const edge = z < -13 ? 1.7 : 5.3;
    const x = side * (edge + random() * (z < -13 ? 17 : 5.5));
    const size = (.72 + random() * 1.18) * (z < -13 ? .68 : 1);
    const angle = random() * TAU;
    const light = .65 + random() * .37;
    trunks.push({ x, y: .54 * size, z, sx: .14 * size, sy: 1.4 * size, sz: .14 * size, angle });
    if (z > -15) shadows.push({ x: x + size * .5, y: .021, z: z - size * .32, sx: size * .98, sy: 1, sz: size * .48, angle: .53 });
    for (let tier = 0; tier < 3; tier++) {
      const spread = size * (.91 - tier * .18);
      const layer = { x, y: size * (.98 + tier * .51), z, sx: spread, sy: size * 1.25, sz: spread, angle, light };
      (tier === 2 ? crowns : trees).push(layer);
    }
  }
  for (let i = 0; i < 84; i++) {
    const z = random() * 48 - 20;
    const side = i % 2 ? 1 : -1;
    const x = path(z) + side * (3.65 + random() * 5);
    const size = .15 + random() ** 2 * .69;
    stones.push({ x, y: size * .2, z, sx: size * 1.15, sy: size * .68, sz: size,
      angle: random() * TAU, light: .62 + random() * .45 });
  }
  for (let i = 0; i < 390; i++) {
    const z = random() * 48 - 20;
    const x = path(z) + (i % 2 ? 1 : -1) * (laneWidth(z) + .28 + random() ** 2 * 5.6);
    const size = .09 + random() * .25;
    blades.push({ x, y: size * .32, z, sx: size * .68, sy: size, sz: size * .31,
      angle: random() * TAU, light: .64 + random() * .52 });
  }
  for (let i = 0; i < 15; i++) {
    const x = (i - 7) * 5.5;
    const z = -27 - random() * 8;
    const height = 2.9 + random() * 4.6;
    hills.push({ x, y: -3.4, z, sx: 5 + random() * 6, sy: height, sz: 4 + random() * 6,
      angle: random() * TAU, light: .64 + random() * .43 });
  }
  for (const z of RANGE.lanes) {
    rails.push({ x: 0, y: .084, z, sx: 8.3, sy: .08, sz: .14 });
    railTops.push({ x: 0, y: .123, z, sx: 8.3, sy: .025, sz: .13 });
    for (let i = -6; i <= 6; i++) ties.push({ x: i * .6, y: .040, z, sx: .14, sy: .060, sz: .29 });
    for (const x of [-4.12, 4.12]) {
      stakes.push({ x, y: .32, z, sx: .12, sy: .58, sz: .15 });
      caps.push({ x, y: .64, z, sx: .17, sy: .12, sz: .20 });
    }
  }
  for (let i = 0; i < 220; i++) {
    const z = 30 - random() * 50;
    const x = path(z) + (random() - .5) * laneWidth(z) * 1.94;
    const size = .022 + random() ** 3 * .105;
    gravel.push({ x, y: .046, z, sx: size * 1.65, sy: size * .29, sz: size, angle: random() * TAU, light: .76 + random() * .45 });
  }
  const pineCone = new THREE.ConeGeometry(1, 1, 6);
  const boulder = new THREE.DodecahedronGeometry(1, 0);
  const box = new THREE.BoxGeometry(1, 1, 1);
  instances(scene, boulder, ridge, hills);
  instances(scene, new THREE.CylinderGeometry(.65, 1, 1, 5), bark, trunks);
  instances(scene, pineCone, pine, trees);
  instances(scene, pineCone, leaf, crowns);
  instances(scene, boulder, rock, stones);
  instances(scene, boulder, trailGravel, gravel);
  instances(scene, new THREE.ConeGeometry(1, 1, 3), leaf, blades);
  instances(scene, new THREE.CircleGeometry(1, 12).rotateX(-Math.PI / 2), shade, shadows);
  instances(scene, box, bark, ties);
  instances(scene, box, rail, rails);
  instances(scene, box, railTop, railTops);
  instances(scene, box, bark, stakes);
  instances(scene, box, marker, caps);

  return palette => {
    const colors = PALETTES[palette];
    turf.color.set(colors.turf);
    track.color.set(colors.track);
    trackEdge.color.set(colors.turf).multiplyScalar(.72);
    ruts.color.set(colors.track).multiplyScalar(.78);
    pine.color.set(colors.pine);
    leaf.color.set(colors.leaf);
    rock.color.set(colors.rock);
    ridge.color.set(colors.ridge);
  };
}

function buildTargetParts() {
  const enamel = color => new THREE.MeshStandardMaterial({ color, metalness: .20, roughness: .31 });
  const mount = enamel('#233b37');
  const ivory = enamel('#ffe6ab');
  const orange = enamel('#f25a27');
  const ochre = enamel('#ffb04b');
  const metal = enamel('#758e78');
  const parts = [];
  const add = (geometry, material, x, y, z) => parts.push({ geometry, material, x, y, z });
  const body = new THREE.CylinderGeometry(1.04, 1.07, .22, 36);
  body.rotateX(Math.PI / 2);
  add(body, mount, 0, 0, -.075);
  add(new THREE.RingGeometry(.92, 1.05, 36), metal, 0, 0, .046);
  add(new THREE.RingGeometry(.73, .92, 36), orange, 0, 0, .048);
  add(new THREE.RingGeometry(.53, .73, 36), ivory, 0, 0, .052);
  add(new THREE.RingGeometry(.30, .53, 36), orange, 0, 0, .056);
  add(new THREE.RingGeometry(.16, .30, 36), ivory, 0, 0, .059);
  add(new THREE.CircleGeometry(.16, 28), ochre, 0, 0, .064);
  const rivet = new THREE.SphereGeometry(.039, 6, 4);
  for (let i = 0; i < 4; i++) {
    const angle = TAU * (i + .5) / 4;
    add(rivet, ivory, Math.cos(angle) * .98, Math.sin(angle) * .98, .049);
  }
  add(new THREE.BoxGeometry(.22, .53, .24), mount, 0, -1.07, -.15);
  return parts;
}

export function createRenderer(canvas) {
  const engine = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  engine.outputColorSpace = THREE.SRGBColorSpace;
  engine.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.65));
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#c5d3c4');
  scene.fog = new THREE.FogExp2('#b7cbb4', .019);
  new THREE.TextureLoader().load('./assets/bg.jpg', texture => {
    texture.colorSpace = THREE.SRGBColorSpace;
    scene.background = texture;
    fitBackground();
  });

  const camera = new THREE.OrthographicCamera(-4, 4, 9, -9, .1, 96);
  const home = new THREE.Vector3(0, 5.3, 23);
  camera.position.copy(home);
  camera.lookAt(0, .3, 0);
  const fill = new THREE.HemisphereLight('#eef7ff', '#6f6742', 2.1);
  const sun = new THREE.DirectionalLight(0xfff2c6, 2.3);
  sun.position.set(-7, 12, 6);
  scene.add(fill, sun);
  const colorScene = landscape(scene);
  const targetParts = buildTargetParts();
  const shadowGeometry = new THREE.CircleGeometry(1, 20).rotateX(-Math.PI / 2);
  const shadowMaterial = new THREE.MeshBasicMaterial({ color: '#23382a', transparent: true, opacity: .23, depthWrite: false });
  const targets = RANGE.lanes.map(() => {
    const disc = new THREE.Group();
    for (const part of targetParts) {
      const mesh = new THREE.Mesh(part.geometry, part.material);
      mesh.position.set(part.x, part.y, part.z);
      disc.add(mesh);
    }
    const shadow = new THREE.Mesh(shadowGeometry, shadowMaterial);
    scene.add(disc, shadow);
    return { disc, shadow };
  });

  const sparks = new THREE.InstancedMesh(new THREE.OctahedronGeometry(1), new THREE.MeshBasicMaterial(), PARTICLE_COUNT);
  sparks.frustumCulled = false;
  sparks.count = 0;
  scene.add(sparks);
  const sparkTransform = new THREE.Object3D();
  const sparkColors = ['#fff8bf', '#ff9f42', '#e9fa9a'].map(color => new THREE.Color(color));
  const random = randomFrom(318);
  const particles = [];
  const screen = new THREE.Vector3();
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let shake = 0;
  let activePalette;
  let width = 0;
  let height = 0;

  function fitBackground() {
    const texture = scene.background;
    if (!texture?.isTexture || !width) return;
    const imageAspect = texture.image.width / texture.image.height;
    const aspect = width / height;
    const x = Math.min(1, aspect / imageAspect);
    const y = Math.min(1, imageAspect / aspect);
    texture.repeat.set(x, y);
    texture.offset.set((1 - x) / 2, (1 - y) / 2);
  }

  function resize() {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    if (!width || !height) return;
    engine.setSize(width, height, false);
    const aspect = width / height;
    const viewHeight = Math.max(17.7, 8.1 / aspect);
    camera.left = -viewHeight * aspect / 2;
    camera.right = -camera.left;
    camera.top = viewHeight / 2;
    camera.bottom = -camera.top;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    fitBackground();
  }

  function project(target) {
    screen.set(target.x, target.y, target.z).project(camera);
    return { x: (screen.x + 1) / 2, y: (1 - screen.y) / 2, depth: screen.z };
  }

  function pick(state, x, y) {
    let closest = null;
    const pixelsPerUnit = height / (camera.top - camera.bottom);
    for (const target of state.targets) {
      if (target.respawn > 0) continue;
      const center = project(target);
      const distance = Math.hypot((center.x - x) * width, (center.y - y) * height) / (target.radius * pixelsPerUnit);
      if (distance <= 1 && (!closest || center.depth < closest.depth)) closest = { target, distance, depth: center.depth };
    }
    return closest;
  }

  function impact(event) {
    shake = reducedMotion.matches ? 0 : event.type === 'miss' ? .034 : .092;
    if (!event.target) return;
    const { x, y, z } = event.target;
    const count = reducedMotion.matches ? 6 : 21;
    if (particles.length + count > PARTICLE_COUNT) particles.splice(0, particles.length + count - PARTICLE_COUNT);
    for (let i = 0; i < count; i++) {
      const angle = random() * TAU;
      const speed = 1.1 + random() * 3.2;
      particles.push({
        x, y, z: z + .27, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed + 1.2,
        vz: (random() - .25) * 2.3, life: .26 + random() * .37, size: .037 + random() * .058,
        color: sparkColors[i % sparkColors.length]
      });
    }
  }

  function drawParticles(dt) {
    for (let index = particles.length - 1; index >= 0; index--) {
      const particle = particles[index];
      particle.life -= dt;
      if (particle.life <= 0) {
        particles.splice(index, 1);
        continue;
      }
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.z += particle.vz * dt;
      particle.vy -= dt * 7;
    }
    particles.forEach((particle, index) => {
      sparkTransform.position.set(particle.x, particle.y, particle.z);
      sparkTransform.rotation.set(particle.life * 7, index, particle.life * 4);
      sparkTransform.scale.setScalar(particle.size * Math.min(1, particle.life * 5));
      sparkTransform.updateMatrix();
      sparks.setMatrixAt(index, sparkTransform.matrix);
      sparks.setColorAt(index, particle.color);
    });
    sparks.count = particles.length;
    if (!particles.length) return;
    sparks.instanceMatrix.needsUpdate = true;
    sparks.instanceColor.needsUpdate = true;
  }

  function render(state, dt) {
    if (!width || !height) return;
    const palette = STAGES[state.level].palette;
    if (activePalette !== palette) {
      activePalette = palette;
      colorScene(palette);
      scene.fog.color.set(PALETTES[palette].fog);
      sun.color.set(PALETTES[palette].sun);
    }
    shake = Math.max(0, shake - dt * .44);
    camera.position.copy(home);
    if (shake) {
      camera.position.x += Math.sin(shake * 460) * shake;
      camera.position.y += Math.cos(shake * 370) * shake;
    }
    camera.updateMatrixWorld();
    targets.forEach(({ disc, shadow }, index) => {
      const target = state.targets[index];
      const visible = target && target.respawn === 0;
      disc.visible = shadow.visible = Boolean(visible);
      if (!visible) return;
      disc.position.set(target.x, target.y, target.z);
      disc.quaternion.copy(camera.quaternion);
      disc.scale.setScalar(target.radius);
      shadow.position.set(target.x + .20, .047, target.z - .12);
      shadow.scale.set(target.radius * 1.24, 1, target.radius * .57);
    });
    drawParticles(dt);
    engine.render(scene, camera);
  }

  return { resize, render, impact, pick, project, reset: () => { particles.length = 0; shake = 0; } };
}

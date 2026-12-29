import * as THREE from '../vendor/three.module.min.js';
import { COLORS as C, RULES, clamp, sweepX } from './config.js';

const PI = Math.PI;
const BOX = new THREE.BoxGeometry(1, 1, 1);
const ROUND = new THREE.SphereGeometry(0.5, 10, 7);
const POLY = new THREE.IcosahedronGeometry(0.5, 0);
const CYLINDER = new THREE.CylinderGeometry(0.5, 0.5, 1, 12);
const CONE = new THREE.ConeGeometry(0.5, 1, 10);
const CAPSULE = new THREE.CapsuleGeometry(0.31, 0.37, 4, 10);
const ARROW = new THREE.ShapeGeometry(new THREE.Shape()
  .moveTo(-0.6, -0.1).lineTo(0, 0.6).lineTo(0.6, -0.1)
  .lineTo(0.6, -0.52).lineTo(0, 0.14).lineTo(-0.6, -0.52).closePath()).rotateX(-PI / 2);
const DISC = new THREE.CircleGeometry(0.5, 18).rotateX(-PI / 2);
const mat = (color, roughness = 0.66) => new THREE.MeshStandardMaterial({ color, roughness });
const M = {
  deck: mat(C.deck), inset: mat(C.inset), side: mat(C.side), dark: mat(C.dark),
  gold: mat(C.gold, 0.35), mint: mat(C.mint, 0.33), blue: mat(C.blue, 0.34),
  cream: mat(0xfff6d9), turf: mat(C.grass), rock: mat(C.rock), stone: mat(0x8ab8be),
  red: mat(C.foe, 0.36), redDark: mat(0xa73b46), steel: mat(0x5d8197, 0.42),
  shadow: new THREE.MeshBasicMaterial({ color: 0x14364c, transparent: true, opacity: 0.17, depthWrite: false }),
};
const palette = { gate: '#d2ff6d', hit: '#ffd0aa', clash: '#fff0c5', dodge: '#e5fff8',
  siege: '#ffd464', breach: '#ffc17b', win: '#ffdb71', loss: '#ff8e73' };

function shape(parent, material, x, y, z, width, height, depth, geometry = BOX) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.scale.set(width, height, depth);
  parent.add(mesh);
  return mesh;
}

function group(parent, x, y, z) {
  const item = new THREE.Group();
  item.position.set(x, y, z);
  parent.add(item);
  return item;
}

function badge(parent, title, sub, color, width, y, z = 0) {
  const canvas = document.createElement('canvas');
  canvas.width = 384;
  canvas.height = 192;
  const ink = canvas.getContext('2d');
  ink.fillStyle = '#133449';
  ink.beginPath();
  ink.roundRect(7, 17, 370, 158, 32);
  ink.fill();
  ink.fillStyle = color;
  ink.beginPath();
  ink.roundRect(26, 42, 12, 107, 6);
  ink.fill();
  ink.textAlign = 'center';
  ink.fillStyle = '#fffae7';
  ink.font = '900 82px system-ui';
  ink.fillText(title, 202, sub ? 106 : 122, 310);
  if (sub) {
    ink.fillStyle = color;
    ink.font = '800 26px system-ui';
    ink.fillText(sub, 202, 145, 310);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.SpriteMaterial({ map: texture, transparent: true });
  const sprite = new THREE.Sprite(material);
  sprite.position.set(0, y, z);
  sprite.scale.set(width, width / 2, 1);
  parent.add(sprite);
  return sprite;
}

function track(root, finish) {
  const pieces = new Map();
  const markings = new THREE.InstancedMesh(ARROW, M.cream, 2 * Math.ceil((finish + 37) / 16));
  const stamp = new THREE.Object3D();
  let mark = 0;
  function tile(material, x, y, z, width, height, depth) {
    if (!pieces.has(material)) pieces.set(material, []);
    pieces.get(material).push([x, y, z, width, height, depth]);
  }
  for (let at = -13; at < finish + 24; at += 8) {
    const z = -at;
    tile(M.side, 0, -0.86, z, RULES.trackWidth, 1.25, 8.04);
    tile(M.deck, 0, -0.16, z, RULES.trackWidth, 0.32, 7.98);
    tile(M.inset, 0, 0.005, z, 10.42, 0.014, 7.79);
    tile(M.inset, 0, 0.013, z - 3.89, 13.69, 0.014, 0.14);
    tile(M.cream, 0, 0.022, z, 0.085, 0.018, 2.6);
    if (at > 0 && (at + 13) % 16 === 0) {
      for (const x of [-3.45, 3.45]) {
        stamp.position.set(x, 0.03, z + 2.5);
        stamp.updateMatrix();
        markings.setMatrixAt(mark++, stamp.matrix);
      }
    }
    for (const side of [-1, 1]) {
      tile(M.dark, side * 6.9, 0.19, z, 0.24, 0.35, 7.9);
      tile(M.gold, side * 6.82, 0.41, z, 0.24, 0.12, 7.96);
      tile(M.cream, side * 5.52, 0.018, z, 0.12, 0.025, 7.94);
      tile(M.blue, side * 6.65, 0.08, z, 0.28, 0.17, 1.27);
      tile(M.side, side * 5.99, -1.68, z, 0.73, 1.45, 0.85);
      if ((at + 13) % 16 === 0) {
        tile(M.cream, side * 6.4, 0.035, z, 0.4, 0.04, 0.16);
        tile(M.dark, side * 6.9, -0.74, z, 0.35, 0.34, 0.65);
      }
    }
  }
  markings.count = mark;
  root.add(markings);
  for (const [material, tiles] of pieces) {
    const mesh = new THREE.InstancedMesh(BOX, material, tiles.length);
    for (let i = 0; i < tiles.length; i++) {
      const [x, y, z, w, h, d] = tiles[i];
      stamp.position.set(x, y, z);
      stamp.scale.set(w, h, d);
      stamp.updateMatrix();
      mesh.setMatrixAt(i, stamp.matrix);
    }
    root.add(mesh);
  }
}

function arch(parent, x, multiplier, better) {
  const gate = group(parent, x, 0, 0);
  const color = better ? M.mint : M.blue;
  const sign = better ? '#8efbcf' : '#a7d7ff';
  const width = RULES.trackWidth / 2 - 0.38;
  const panel = new THREE.MeshBasicMaterial({
    color: better ? C.mint : C.blue, transparent: true, opacity: 0.29, depthWrite: false, side: THREE.DoubleSide,
  });
  shape(gate, panel, 0, 1.63, 0, width - 0.32, 3.26, 0.01);
  for (const edge of [-1, 1]) {
    shape(gate, color, edge * width / 2, 1.74, 0, 0.34, 3.48, 0.42);
    shape(gate, M.cream, edge * width / 2, 0.22, 0, 0.58, 0.43, 0.74);
    shape(gate, M.dark, edge * width / 2, 3.34, 0, 0.48, 0.29, 0.59);
  }
  shape(gate, color, 0, 3.55, 0, width + 0.33, 0.4, 0.45);
  shape(gate, M.cream, 0, 3.78, 0, width + 0.27, 0.07, 0.49);
  shape(gate, color, 0, 0.047, 0, width, 0.07, 0.9);
  for (let i = -2; i <= 2; i++) shape(gate, M.cream, i * 1.1, 0.096, 0, 0.51, 0.02, 0.23);
  badge(gate, '×' + multiplier, '', sign, 3.65, 3.25, 0.68);
  return gate;
}

function buildEncounter(root, event) {
  const item = group(root, event.kind === 'gate' ? 0 : event.x, 0, -event.at);
  const visual = { event, item };
  if (event.kind === 'gate') {
    arch(item, -RULES.lane, event.left, event.left >= event.right);
    arch(item, RULES.lane, event.right, event.right >= event.left);
  } else if (event.kind === 'rival') {
    badge(item, String(event.strength), 'RIVALS', '#ffb18a', 3.2, 2.7, 1.3);
    shape(item, M.redDark, 0, 0.033, 0, 4.8, 0.064, 4.6);
    shape(item, M.red, 0, 0.079, 2.2, 4.8, 0.028, 0.18);
  } else {
    const width = event.kind === 'sweep' ? 3.3 : event.width;
    shape(item, M.redDark, 0, 0.07, 0, width, 0.13, 2.15);
    shape(item, M.red, 0, 0.17, 0, width, 0.13, 1.82);
    for (let x = -width / 2 + 0.31; x < width / 2 - 0.13; x += 0.53) {
      const warning = shape(item, M.gold, x, 0.247, 0.77, 0.25, 0.016, 0.25);
      warning.rotation.y = -PI / 4;
      if (event.kind === 'spikes') {
        for (const z of [-0.52, 0.25]) shape(item, M.cream, x, 0.49, z, 0.36, 0.54, 0.36, CONE);
      }
    }
    if (event.kind === 'sweep') {
      const blade = group(item, 0, 0.67, 0);
      shape(blade, M.steel, 0, 0, 0, 1.95, 0.4, 1.95, CYLINDER);
      shape(blade, M.gold, 0, 0.28, 0, 0.64, 0.2, 0.64, CYLINDER);
      for (let i = 0; i < 8; i++) {
        const tooth = group(blade, 0, 0, 0);
        tooth.rotation.y = i * PI / 4;
        shape(tooth, M.cream, 0, 0.005, 1.03, 0.4, 0.37, 0.55, POLY);
      }
      visual.blade = blade;
    }
  }
  return visual;
}

function fortress(root, finish, armor) {
  const base = group(root, 0, 0, -finish - 4);
  const shell = group(base, 0, 0, 0);
  shape(base, M.dark, 0, -0.04, 0.1, 12.9, 0.21, 10);
  shape(base, M.gold, 0, 0.085, 5.04, 12.9, 0.055, 0.22);
  const wall = group(shell, 0, 0, 0);
  shape(wall, M.redDark, 0, 1.72, 0, 9.8, 3.45, 2.5);
  shape(wall, M.red, 0, 2.64, 1.3, 7.8, 0.35, 0.24);
  shape(wall, M.dark, 0, 1.12, 1.48, 2.6, 2.25, 0.28);
  for (let x = -1; x <= 1.01; x += 0.5) shape(wall, M.gold, x, 1.12, 1.68, 0.11, 2.1, 0.12);
  for (const side of [-1, 1]) {
    const tower = group(shell, side * 4.7, 0, 0);
    shape(tower, M.red, 0, 2.35, 0, 2.34, 4.7, 3.03);
    shape(tower, M.redDark, 0, 4.47, 0, 2.72, 0.57, 3.46);
    shape(tower, M.gold, 0, 3.92, 0, 2.42, 0.14, 3.11);
    shape(tower, M.dark, 0, 3.09, 1.55, 0.48, 0.91, 0.08);
    for (const x of [-0.95, 0.95]) {
      for (const z of [-1.27, 1.27]) shape(tower, M.cream, x, 4.94, z, 0.62, 0.53, 0.65);
    }
  }
  const flag = group(shell, 0, 4.6, -0.45);
  shape(flag, M.dark, 0, 0.45, 0, 0.12, 2.2, 0.12);
  shape(flag, M.gold, 0, 1.6, 0, 0.23, 0.23, 0.23, ROUND);
  const pennant = shape(flag, M.gold, 0.63, 1.12, 0, 1.35, 0.76, 0.07);
  const label = badge(wall, String(armor), 'FORTRESS', '#ffd464', 4.18, 4.05, 1.9);
  return { shell, wall, label, pennant };
}

let seed = 123;
function random() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
}

function scenery(root, stage) {
  seed = 721;
  const cloudMaterial = new THREE.MeshLambertMaterial({ color: 0xf0fcff });
  const clouds = [];
  for (let i = 0; i < Math.ceil(stage.finish / 11) + 8; i++) {
    const side = i % 2 ? 1 : -1;
    const x = side * (13 + random() * 30);
    const at = i * 10 - 30 + random() * 17;
    const y = -6.5 - random() * 9;
    const cloud = group(root, x, y, -at);
    const size = 4 + random() * 6;
    for (let puff = 0; puff < 3; puff++) {
      shape(cloud, cloudMaterial, (puff - 1) * size * 0.47, random(), random() * 4, size, 2.3 + random() * 2, size * 0.75, ROUND);
    }
    clouds.push({ cloud, x, at });
    if (i % 3 === 0) {
      const island = group(root, side * (10.5 + random() * 6), -3.2 - random() * 4, -at - 11);
      const cliff = shape(island, M.rock, 0, -3.8, 0, 7.3, 8.9, 9, CONE);
      cliff.rotation.z = PI;
      shape(island, M.turf, 0, 0, 0, 7.65, 1.1, 9.5, POLY);
      for (let tree = -1; tree <= 1; tree++) {
        const top = 1 + random();
        shape(island, M.side, tree * 1.75, top / 2, tree, 0.24, top, 0.24, CYLINDER);
        shape(island, M.turf, tree * 1.75, top, tree, 1.38, 2.06, 1.38, POLY);
      }
    }
  }
  return clouds;
}

function createSquad(scene, capacity, hostile = false) {
  const bodyColor = hostile ? C.foe : C.team;
  const trimColor = hostile ? C.foeTrim : C.trim;
  const body = mat(bodyColor, 0.32);
  const accent = mat(trimColor, 0.35);
  const visor = mat(C.visor, 0.27);
  function instances(geometry, material, count = capacity) {
    const mesh = new THREE.InstancedMesh(geometry, material, count);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    scene.add(mesh);
    return mesh;
  }
  const shadows = instances(DISC, M.shadow);
  const torsos = instances(CAPSULE, body);
  const heads = instances(ROUND, accent);
  const masks = instances(ROUND, visor);
  const bags = instances(ROUND, body);
  const legs = instances(ROUND, accent, capacity * 2);
  const stamp = new THREE.Object3D();
  function put(mesh, i, x, y, z, sx, sy, sz, yaw = 0, pitch = 0) {
    stamp.position.set(x, y, z);
    stamp.scale.set(sx, sy, sz);
    stamp.rotation.set(pitch, yaw, 0);
    stamp.updateMatrix();
    mesh.setMatrixAt(i, stamp.matrix);
  }
  let count = 0;
  return {
    begin() { count = 0; },
    troop(x, z, time, running, leader = false, yaw = 0) {
      if (count === capacity) return;
      const i = count++;
      const cycle = time * 16 + i * 2.39996;
      const bob = running ? 0.105 + Math.sin(cycle * 2) * 0.075 : Math.sin(cycle * 0.24) * 0.025;
      const swing = running ? Math.sin(cycle) * 0.29 : 0;
      const size = leader ? 1.3 : 1;
      const face = Math.cos(yaw);
      const turn = Math.sin(yaw);
      put(shadows, i, x, 0.027, z, 1.02 * size, 1, 1.2 * size);
      put(torsos, i, x, (0.65 + bob) * size, z, size, size * 0.85, size, yaw, running ? 0.15 * face : 0);
      put(heads, i, x, (1.24 + bob) * size, z, 0.68 * size, 0.64 * size, 0.67 * size);
      put(masks, i, x - turn * 0.18, (1.24 + bob) * size, z - face * 0.21, 0.57 * size, 0.27 * size, 0.38 * size, yaw);
      put(bags, i, x + turn * 0.22, (0.66 + bob) * size, z + face * 0.24, 0.43 * size, 0.54 * size, 0.35 * size, yaw);
      for (const side of [-1, 1]) {
        put(legs, i * 2 + (side > 0 ? 1 : 0), x + side * 0.17 * face * size,
          (0.17 + Math.max(0, side * swing * 0.4)) * size, z + side * swing * face * size, 0.23 * size, 0.26 * size, 0.43 * size, yaw);
      }
    },
    end() {
      for (const mesh of [shadows, torsos, heads, masks, bags, legs]) {
        mesh.count = mesh === legs ? count * 2 : count;
        mesh.instanceMatrix.needsUpdate = true;
      }
    },
  };
}

function disposeWorld(root) {
  const shared = new Set(Object.values(M));
  root.traverse(object => {
    if (object.isInstancedMesh) object.dispose();
    if (object.material && !shared.has(object.material)) {
      object.material.map?.dispose();
      object.material.dispose();
    }
  });
  root.removeFromParent();
}

export function createRenderer(canvas, popupLayer) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.03;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(C.sky);
  let useSkyFallback = false;
  renderer.debug.onShaderError = (gl, program, vertex, fragment) => {
    const source = gl.getShaderSource(fragment);
    // Some SwiftShader contexts reject Three.js's textured background program.
    if (source?.includes('#define SHADER_NAME BackgroundMaterial')) {
      useSkyFallback = true;
      return;
    }
    console.error('Crowd Rush 3D shader failed', gl.getProgramInfoLog(program),
      gl.getShaderInfoLog(vertex), gl.getShaderInfoLog(fragment));
  };
  const sky = new THREE.TextureLoader().load(new URL('../assets/bg.jpg', import.meta.url).href, texture => {
    renderer.initTexture(texture);
    scene.background = texture;
  });
  sky.colorSpace = THREE.SRGBColorSpace;
  sky.generateMipmaps = false;
  sky.minFilter = THREE.LinearFilter;
  const camera = new THREE.PerspectiveCamera(43, 1, 0.4, 170);
  scene.add(new THREE.HemisphereLight(0xf1fcff, 0x627f91, 1.65));
  const keyLight = new THREE.DirectionalLight(0xffe3b9, 2.2);
  keyLight.position.set(-11, 18, 7);
  scene.add(keyLight);
  const rimLight = new THREE.DirectionalLight(0xa2e8ff, 1.37);
  rimLight.position.set(12, 7, -13);
  scene.add(rimLight);

  const squad = createSquad(scene, RULES.maxSquad);
  const rivals = createSquad(scene, 96, true);
  const sparkMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
  const sparks = new THREE.InstancedMesh(BOX, sparkMaterial, 220);
  sparks.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  sparks.frustumCulled = false;
  scene.add(sparks);

  const stamp = new THREE.Object3D();
  const projected = new THREE.Vector3();
  const tint = new THREE.Color();
  const particles = [];
  const popups = [];
  let world, encounters, castle, clouds, commander;
  let stage, width, height;
  let clock = 0;
  let shake = 0;
  let follow = 0;
  let displayedX = 0;
  let visibleSquad = 0;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  function resize() {
    const { clientWidth, clientHeight } = canvas;
    if (!clientWidth || !clientHeight || (width === clientWidth && height === clientHeight)) return;
    width = clientWidth;
    height = clientHeight;
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.65));
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(0.55 / Math.min(1, camera.aspect / 0.53)));
    camera.updateProjectionMatrix();
  }

  function reset(game) {
    if (stage !== game.stage) {
      if (world) disposeWorld(world);
      world = group(scene, 0, 0, 0);
      stage = game.stage;
      scene.fog = new THREE.Fog(stage.sky, 55, 137);
      track(world, stage.finish);
      clouds = scenery(world, stage);
      encounters = stage.route.map(event => buildEncounter(world, event));
      castle = fortress(world, stage.finish, stage.armor);
      commander = group(world, 0, 0, 0);
      shape(commander, M.dark, 0, 1.56, 0.29, 0.05, 1.44, 0.05);
      shape(commander, M.gold, 0.31, 2.07, 0.29, 0.64, 0.38, 0.065);
    }
    particles.length = popups.length = 0;
    popupLayer.replaceChildren();
    follow = displayedX = shake = 0;
    visibleSquad = game.squad;
  }

  function effect(event) {
    const { kind, label, x, at } = event;
    if (label) {
      const node = document.createElement('span');
      node.className = 'world-popup';
      node.style.setProperty('--ink', palette[kind]);
      node.textContent = label;
      popupLayer.append(node);
      popups.push({ node, life: 0, x, at });
    }
    const heavy = ['hit', 'breach', 'win', 'loss'].includes(kind);
    if (heavy && !reduced) shake = kind === 'win' ? 0.42 : 0.24;
    const count = reduced ? 5 : kind === 'win' ? 92 : heavy ? 30 : 20;
    for (let i = 0; i < count; i++) {
      const angle = random() * PI * 2;
      const speed = 1.5 + random() * (heavy ? 8 : 4);
      particles.push({
        x, y: 0.55 + random() * 1.5, z: -at,
        vx: Math.cos(angle) * speed, vy: 2.4 + random() * 7, vz: Math.sin(angle) * speed,
        spin: random() * 7, size: 0.095 + random() * (kind === 'win' ? 0.5 : 0.27),
        color: i % 4 ? palette[kind] : '#fff5dc', life: 0.54 + random() * 1.05,
      });
    }
  }

  function drawEffects(dt) {
    let index = 0;
    for (let i = particles.length - 1; i >= 0; i--) {
      const piece = particles[i];
      piece.life -= dt;
      piece.vy -= dt * 8.5;
      piece.y += piece.vy * dt;
      piece.x += piece.vx * dt;
      piece.z += piece.vz * dt;
      if (piece.life <= 0 || piece.y < -0.3 || index >= sparks.instanceMatrix.count) {
        particles.splice(i, 1);
        continue;
      }
      stamp.position.set(piece.x, piece.y, piece.z);
      stamp.rotation.set(clock * piece.spin, piece.spin, clock * -piece.spin);
      stamp.scale.setScalar(piece.size * Math.min(1, piece.life * 3));
      stamp.updateMatrix();
      sparks.setMatrixAt(index, stamp.matrix);
      sparks.setColorAt(index++, tint.set(piece.color));
    }
    sparks.count = index;
    sparks.instanceMatrix.needsUpdate = true;
    if (sparks.instanceColor) sparks.instanceColor.needsUpdate = true;
    for (let i = popups.length - 1; i >= 0; i--) {
      const popup = popups[i];
      popup.life += dt;
      if (popup.life >= 1.03) {
        popup.node.remove();
        popups.splice(i, 1);
        continue;
      }
      projected.set(popup.x, 2.6 + popup.life * 1.7, -popup.at).project(camera);
      popup.node.style.left = (projected.x * 0.5 + 0.5) * width + 'px';
      popup.node.style.top = (0.5 - projected.y * 0.5) * height + 'px';
      popup.node.style.opacity = clamp((1.03 - popup.life) * 4, 0, 1);
    }
  }

  function draw(game, dt) {
    resize();
    if (!width || !height) return;
    const ready = game.phase === 'ready';
    const running = game.phase === 'playing' && !game.battle;
    const paused = game.phase === 'paused';
    const distance = game.player.z;
    clock += paused || (ready && reduced) ? 0 : dt;
    const time = ready ? clock : game.time;
    const x = ready ? Math.sin(clock * 0.9) * 0.57 - 0.7 : game.player.x;
    displayedX += (x - displayedX) * Math.min(1, dt * 18);
    follow += (distance - follow) * Math.min(1, dt * 10);
    const sway = ready ? Math.sin(clock * 0.57) * 0.58 : x * 0.17;
    shake = Math.max(0, shake - dt * 1.55);
    camera.position.set(sway + Math.sin(clock * 86) * shake, (ready ? 10.1 : 11.4) + Math.sin(clock * 75) * shake,
      (ready ? 22.7 : 22.4) - follow);
    camera.lookAt(sway * 0.42, 0, (ready ? -22.6 : -17.5) - follow);
    camera.updateMatrixWorld();

    squad.begin();
    const count = ready ? Math.max(game.squad, 12) : game.squad;
    visibleSquad += (count - visibleSquad) * Math.min(1, dt * 11);
    if (!count) visibleSquad = 0;
    const drawCount = Math.round(visibleSquad);
    const columns = Math.max(3, Math.min(12, Math.ceil(Math.sqrt(drawCount * 1.6))));
    const stride = drawCount > 75 ? 0.53 : 0.68;
    for (let i = 0; i < drawCount; i++) {
      const row = Math.floor((i + 1) / columns);
      const column = (i + 1) % columns;
      const offset = i === 0 ? 0 : Math.ceil(column / 2) * (column % 2 ? -1 : 1) * stride;
      const troopX = clamp(displayedX + offset + Math.sin(time * 5 + i * 1.7) * 0.066, -6.43, 6.43);
      const charge = game.battle ? (1 - Math.max(0, game.battle.timer)
        / (game.battle.kind === 'rival' ? RULES.clashTime : RULES.siegeBeat)) * (i === 0 ? 1.3 : 0.82) : 0;
      const z = -distance + row * stride + (i === 0 ? -0.56 : 0.41) + (i % 2) * 0.2 - charge;
      squad.troop(troopX, z, time, ready || running || paused || Boolean(game.battle), i === 0);
    }
    squad.end();
    commander.visible = count > 0;
    commander.position.set(displayedX, Math.sin(time * 18) * (running || ready ? 0.06 : 0), -distance - 0.56);

    rivals.begin();
    for (let i = 0; i < encounters.length; i++) {
      const visual = encounters[i];
      const { event, item } = visual;
      const ahead = event.at - distance;
      const activeBattle = game.battle?.at === event.at;
      const passed = i < game.cursor && !activeBattle;
      item.visible = ahead < 96 && ahead > -14 && !(event.kind === 'rival' && passed);
      if (!item.visible) continue;
      if (visual.blade) {
        item.position.x = sweepX(event, time);
        visual.blade.rotation.y = time * -8.5;
      }
      if (event.kind === 'rival' && ahead < 68) {
        const units = Math.min(38, event.strength);
        const approach = activeBattle ? 1 - Math.max(0, game.battle.timer) / RULES.clashTime : 0;
        for (let unit = 0; unit < units; unit++) {
          const center = event.x * (1 - approach) + x * approach;
          const enemyX = center + ((unit % 7) - 3) * 0.51;
          const enemyZ = -event.at + 0.6 - Math.floor(unit / 7) * 0.51 + approach * 2.1;
          rivals.troop(enemyX, enemyZ, time, activeBattle, false, PI);
        }
      }
    }
    rivals.end();

    castle.shell.visible = game.armor > 0;
    castle.label.visible = game.armor === stage.armor && stage.finish - distance < 63;
    const damage = 1 - game.armor / stage.armor;
    castle.shell.rotation.z = damage * Math.sin(clock * 19) * shake * 0.32;
    castle.wall.scale.y = 1 - damage * 0.54;
    castle.pennant.rotation.y = Math.sin(clock * 4) * 0.31;
    for (const { cloud, x: baseX, at } of clouds) {
      cloud.visible = at - distance < 117 && at - distance > -32;
      if (cloud.visible) cloud.position.x = baseX + Math.sin(clock * 0.27 + at) * 1.35;
    }

    drawEffects(paused ? 0 : dt);
    renderer.render(scene, camera);
    if (useSkyFallback) {
      useSkyFallback = false;
      scene.background = null;
      canvas.classList.add('sky-fallback');
      renderer.render(scene, camera);
    }
  }

  return { reset, draw, effect, resize };
}

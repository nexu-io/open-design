import * as THREE from '../vendor/three.module.min.js';
import { PALETTE as P, RULES } from './config.js';
import { gateLabel, isGate } from './game.js';

const BOX = new THREE.BoxGeometry(1, 1, 1);
const ORB = new THREE.SphereGeometry(1, 10, 7);
const OCT = new THREE.OctahedronGeometry(1);
const ground = new THREE.PlaneGeometry(1, 1);
const lit = (color, roughness = 0.4, metalness = 0.13) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
const glow = color => new THREE.MeshBasicMaterial({ color });
const glass = (color, opacity) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false });
const metal = lit(P.armor);
const mint = glow(P.mint);
const amber = glow(P.amber);
const red = glow(P.red);
const ice = glow(P.ice);
const white = glow(0xfff3cc);
const orange = lit(P.guard);
const warningPaint = lit(0x946b4a, 0.72);

function piece(parent, material, x, y, z, w, h, d, geometry = BOX) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.scale.set(w, h, d);
  parent.add(mesh);
  return mesh;
}

function texture(width, height, paint) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  paint(canvas.getContext('2d'), width, height);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

function randomSource(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function surfaceAssets() {
  const random = randomSource(2432);
  const asphalt = texture(128, 256, (ctx, w, h) => {
    ctx.fillStyle = '#343d4b';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 4500; i++) {
      ctx.fillStyle = random() < 0.55 ? '#28323e' : '#465262';
      ctx.globalAlpha = 0.15 + random() * 0.35;
      ctx.fillRect(random() * w, random() * h, 1 + random() * 2, 1 + random() * 3);
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#c69e64';
    ctx.fillRect(4, 0, 1, h);
    ctx.fillRect(w - 5, 0, 1, h);
    ctx.fillStyle = '#929b9c';
    for (const x of [w / 3, w * 2 / 3]) {
      for (let y = 17; y < h; y += 43) ctx.fillRect(x, y, 1, 17);
    }
    ctx.fillStyle = '#131d29';
    ctx.fillRect(0, 0, w, 2);
  });
  const facade = texture(128, 192, (ctx, w, h) => {
    const backdrop = ctx.createLinearGradient(0, 0, w, 0);
    backdrop.addColorStop(0, '#263443');
    backdrop.addColorStop(0.5, '#4b5460');
    backdrop.addColorStop(1, '#242e38');
    ctx.fillStyle = backdrop;
    ctx.fillRect(0, 0, w, h);
    for (let row = 0; row < 7; row++) {
      const y = row * 27 + 4;
      ctx.fillStyle = '#202b34';
      ctx.fillRect(0, y + 18, w, 3);
      for (let column = 0; column < 5; column++) {
        const x = column * 25 + 5;
        ctx.fillStyle = '#152731';
        ctx.fillRect(x, y, 19, 16);
        ctx.fillStyle = random() < 0.27 ? '#e1a86a' : random() < 0.32 ? '#58a6aa' : '#2b4551';
        ctx.fillRect(x + 2, y + 2, 15, 11);
        ctx.fillStyle = '#273645';
        ctx.fillRect(x + 9, y + 2, 1, 11);
      }
    }
  });
  const shadow = texture(64, 64, (ctx, w, h) => {
    const fade = ctx.createRadialGradient(w / 2, h / 2, 1, w / 2, h / 2, w / 2);
    fade.addColorStop(0, 'rgba(4,8,16,.85)');
    fade.addColorStop(1, 'rgba(4,8,16,0)');
    ctx.fillStyle = fade;
    ctx.fillRect(0, 0, w, h);
  });
  const lampHalo = texture(64, 64, (ctx, w, h) => {
    const fade = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    fade.addColorStop(0, 'rgba(255,178,89,.56)');
    fade.addColorStop(0.28, 'rgba(255,151,77,.25)');
    fade.addColorStop(1, 'rgba(255,133,57,0)');
    ctx.fillStyle = fade;
    ctx.fillRect(0, 0, w, h);
  });
  return {
    asphalt: new THREE.MeshStandardMaterial({ map: asphalt, roughness: 0.82 }),
    facade: new THREE.MeshStandardMaterial({ map: facade, emissiveMap: facade, emissive: 0x554536, roughness: 0.68 }),
    shadow: new THREE.MeshBasicMaterial({ map: shadow, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }),
    lampHalo: new THREE.MeshBasicMaterial({ map: lampHalo, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
  };
}

function makeCity(scene, surfaces) {
  const groups = [];
  const random = randomSource(179);
  const concrete = lit(P.curb, 0.82);
  const roof = lit(0x222d40, 0.7);
  for (let i = 0; i < 7; i++) {
    const block = new THREE.Group();
    scene.add(block);
    groups.push(block);
    piece(block, surfaces.asphalt, 0, -0.09, 0, RULES.road, 0.16, 14);
    for (const side of [-1, 1]) {
      piece(block, concrete, side * 6.35, -0.02, 0, 2.6, 0.3, 14);
      piece(block, roof, side * 5.24, 0.17, 0, 0.24, 0.16, 14);
      for (const z of [-3.5, 3.5]) {
        const w = 3.1 + random() * 2.4;
        const h = 3.2 + random() * 9;
        const x = side * (7.65 + w / 2);
        piece(block, surfaces.facade, x, h / 2, z, w, h, 6.3);
        piece(block, roof, x, h, z, w + 0.22, 0.27, 6.5);
        piece(block, roof, x + side * 0.55, h + 0.4, z, 1.6, 0.7, 1.9);
        piece(block, concrete, x - side * w / 2, 0.34, z, 0.23, 0.65, 6.2);
      }
      piece(block, metal, side * 5.82, 1.9, -4.3, 0.1, 3.8, 0.1);
      piece(block, metal, side * 5.51, 3.76, -4.3, 0.77, 0.12, 0.16);
      piece(block, amber, side * 5.22, 3.69, -4.3, 0.32, 0.085, 0.17);
      piece(block, surfaces.lampHalo, side * 4.78, 0.011, -4.3, 4.9, 4.3, 1, ground).rotation.x = -Math.PI / 2;
      piece(block, metal, side * 5.8, 0.2, 3.3, 0.2, 0.4, 0.2);
      piece(block, amber, side * 5.8, 0.41, 3.3, 0.17, 0.08, 0.17);
      if ((i + side) % 3 === 0) {
        piece(block, roof, side * 6.75, 0.43, 3.02, 1.08, 0.66, 1.38);
        piece(block, warningPaint, side * 6.75, 0.76, 3.02, 1.13, 0.13, 1.41);
      }
    }
    if (i % 3 === 1) {
      for (let stripe = 0; stripe < 11; stripe++) {
        piece(block, concrete, (stripe - 5) * 0.81, 0.004, 5.2, 0.35, 0.01, 1.45);
      }
    }
  }
  return distance => groups.forEach((block, i) => {
    block.position.z = ((distance + i * 14) % 98 + 98) % 98 - 81;
  });
}

function makeTrooper(body, visor, shadow) {
  const actor = new THREE.Group();
  piece(actor, shadow, 0, 0.018, 0.13, 1.18, 1.05, 1, ground).rotation.x = -Math.PI / 2;
  const torso = new THREE.Group();
  actor.add(torso);
  piece(torso, body, 0, 0.77, 0, 0.62, 0.64, 0.41);
  piece(torso, metal, 0, 0.75, 0.24, 0.39, 0.43, 0.19);
  piece(torso, visor, 0, 0.77, 0.342, 0.23, 0.07, 0.02);
  piece(torso, body, 0, 1.25, -0.035, 0.32, 0.30, 0.3, ORB);
  piece(torso, visor, 0, 1.24, -0.297, 0.41, 0.12, 0.11);
  piece(torso, body, -0.345, 0.91, 0, 0.15, 0.20, 0.18, ORB);
  piece(torso, body, 0.345, 0.91, 0, 0.15, 0.20, 0.18, ORB);
  piece(torso, metal, 0.36, 0.73, -0.33, 0.17, 0.18, 0.64);
  const left = piece(actor, metal, -0.17, 0.24, 0, 0.22, 0.49, 0.26);
  const right = piece(actor, metal, 0.17, 0.24, 0, 0.22, 0.49, 0.26);
  actor.userData.animate = (time, offset) => {
    const swing = Math.sin(time * 14 + offset);
    left.rotation.x = swing * 0.62;
    right.rotation.x = -swing * 0.62;
    torso.position.y = Math.abs(swing) * 0.075;
  };
  return actor;
}

function makeEnemy(kind, surface) {
  if (kind === 'guard') {
    const guard = makeTrooper(orange, amber, surface.shadow);
    guard.rotation.y = Math.PI;
    guard.scale.setScalar(1.18);
    return guard;
  }
  const actor = new THREE.Group();
  if (kind === 'wall') {
    piece(actor, surface.shadow, 0, 0.018, 0.2, 3.3, 1.6, 1, ground).rotation.x = -Math.PI / 2;
    piece(actor, metal, 0, 0.54, 0, 2.69, 1.07, 0.68);
    piece(actor, orange, 0, 1.13, 0, 2.91, 0.14, 0.84);
    for (let stripe = -2; stripe <= 2; stripe++) {
      piece(actor, amber, stripe * 0.47, 0.57, 0.35, 0.18, 0.49, 0.02).rotation.z = -0.48;
    }
    return actor;
  }
  const boss = kind === 'boss';
  piece(actor, surface.shadow, 0, 0.022, 0, 4.6, 4.6, 1, ground).rotation.x = -Math.PI / 2;
  piece(actor, metal, 0, 0.75, 0, 2.12, 0.85, 2.3);
  piece(actor, orange, 0, 1.18, -0.14, 1.66, 0.8, 1.45, OCT);
  for (const side of [-1, 1]) {
    piece(actor, orange, side * 1.08, 0.65, 0, 0.55, 0.67, 2.0);
    piece(actor, red, side * 1.09, 0.79, 1.02, 0.37, 0.11, 0.04);
    if (boss) piece(actor, metal, side * 0.79, 1.35, 0.63, 0.23, 0.24, 1.24);
  }
  piece(actor, red, 0, 1.05, 1.17, 0.64, 0.18, 0.11);
  actor.scale.setScalar(boss ? 1.62 : 0.89);
  return actor;
}

function makeGate(entity) {
  const actor = new THREE.Group();
  const color = entity.kind === 'upgrade' ? P.ice : P.mint;
  const beam = entity.kind === 'upgrade' ? ice : mint;
  const field = glass(color, 0.15);
  piece(actor, field, 0, 1.05, 0, 2.85, 1.97, 0.025);
  for (const side of [-1, 1]) {
    piece(actor, metal, side * 1.38, 0.9, 0, 0.18, 1.8, 0.28);
    piece(actor, beam, side * 1.37, 1.08, 0.16, 0.065, 1.95, 0.06);
    piece(actor, beam, side * 1.38, 0.11, 0, 0.31, 0.12, 0.42);
  }
  piece(actor, beam, 0, 2.07, 0.025, 2.85, 0.073, 0.1);
  piece(actor, beam, 0, 0.09, 0, 2.75, 0.038, 0.17);
  piece(actor, field, 0, 0.025, 0.35, 2.8, 1.65, 1, ground).rotation.x = -Math.PI / 2;
  for (let line = 0; line < 4; line++) piece(actor, field, 0, 0.5 + line * 0.36, 0.035, 2.7, 0.025, 0.018);
  actor.userData.release = () => field.dispose();
  return actor;
}

export function createRenderer(canvas, labels) {
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' });
  renderer.setClearColor(P.sky, 0);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.44;
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(P.haze, 0.024);
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 125);
  scene.add(new THREE.HemisphereLight(0xbadaff, 0x725143, 2.05));
  const sunset = new THREE.DirectionalLight(0xffba80, 2.8);
  sunset.position.set(-8, 8, -13);
  scene.add(sunset);
  const rim = new THREE.DirectionalLight(0x79e2ff, 1.6);
  rim.position.set(7, 5, 8);
  scene.add(rim);
  const surfaces = surfaceAssets();
  const city = makeCity(scene, surfaces);
  const uniform = lit(P.squad, 0.29);
  const soldiers = Array.from({ length: RULES.maxSquad }, () => {
    const soldier = makeTrooper(uniform, mint, surfaces.shadow);
    scene.add(soldier);
    return soldier;
  });
  const squadHalo = new THREE.Group();
  scene.add(squadHalo);
  const halo = new THREE.RingGeometry(0.94, 1, 40, 1, 0.12, Math.PI * 1.4);
  piece(squadHalo, glass(P.mint, 0.72), 0, 0.035, 0.55, 1.68, 1.1, 1, halo).rotation.x = -Math.PI / 2;
  const hazard = piece(scene, glass(P.red, 0.34), 0, 0.017, -7, 3, 15, 1, ground);
  hazard.rotation.x = -Math.PI / 2;
  const flash = piece(scene, amber, 0, 0.8, 0, 0.38, 0.37, 0.75, OCT);
  const hitSpark = piece(scene, white, 0, 0, 0, 0.42, 0.35, 0.4, OCT);
  const burst = new THREE.InstancedMesh(OCT, white, 180);
  burst.frustumCulled = false;
  burst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(burst);
  const tracers = new THREE.InstancedMesh(BOX, amber, 24);
  tracers.frustumCulled = false;
  tracers.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(tracers);

  const actors = new Map();
  const particles = [];
  const popups = [];
  const dummy = new THREE.Object3D();
  const point = new THREE.Vector3();
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let width = 0, height = 0, time = 0, shake = 0, muzzle = 0;
  let previousAttempt = -1;

  function label(className, text) {
    const node = document.createElement('span');
    node.className = className;
    node.textContent = text;
    labels.append(node);
    return node;
  }

  function project(node, x, y, z) {
    point.set(x, y, z).project(camera);
    node.style.left = ((point.x + 1) * width / 2) + 'px';
    node.style.top = ((1 - point.y) * height / 2) + 'px';
    node.hidden = point.z > 1 || Math.abs(point.x) > 1.12 || Math.abs(point.y) > 1.12;
  }

  function clearActor(id, entry) {
    scene.remove(entry.actor);
    entry.actor.userData.release?.();
    entry.node.remove();
    actors.delete(id);
  }

  function effect(event) {
    const { type, x, z, label: text } = event;
    if (type === 'fire') muzzle = 0.055;
    if (type === 'burst' || type === 'damage' || type === 'strike') shake = type === 'burst' ? 0.18 : 0.32;
    if (['burst', 'gate', 'upgrade', 'damage', 'strike', 'win'].includes(type)) {
      const color = type === 'gate' ? P.mint : type === 'upgrade' ? P.ice : type === 'damage' ? P.red : P.amber;
      const count = reduced.matches ? 6 : type === 'burst' ? 27 : 19;
      for (let i = 0; i < count && particles.length < 180; i++) {
        particles.push({ x, y: 0.6, z, vx: (Math.random() - 0.5) * 7, vy: 1 + Math.random() * 5,
          vz: (Math.random() - 0.5) * 6, life: 0.28 + Math.random() * 0.48, color });
      }
    }
    if (text) {
      const node = label('world-popup ' + type, text);
      popups.push({ node, x, z, life: 1.02 });
    }
  }

  function draw(s, dt, events) {
    const preview = s.phase === 'title';
    const worldDt = s.phase === 'paused' ? 0 : dt;
    time += worldDt;
    if (s.attempt !== previousAttempt) {
      for (const [id, entry] of actors) clearActor(id, entry);
      for (const popup of popups) popup.node.remove();
      popups.length = particles.length = 0;
      muzzle = shake = 0;
    }
    previousAttempt = s.attempt;

    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    if (w !== width || h !== height) {
      width = w;
      height = h;
      renderer.setPixelRatio(Math.min(devicePixelRatio, 1.65));
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      const halfHeight = Math.max(0.53, 0.36 / camera.aspect);
      camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(halfHeight));
      camera.updateProjectionMatrix();
    }

    for (const event of events) effect(event);
    shake = Math.max(0, shake - worldDt * 1.4);
    muzzle = Math.max(0, muzzle - worldDt);
    const jolt = reduced.matches ? 0 : shake;
    const drift = preview ? Math.sin(time * 0.85) * 0.32 : 0;
    camera.position.set(s.x * 0.20 + drift + Math.sin(time * 76) * jolt, preview ? 7.1 : 8.9, 12.5);
    camera.lookAt(s.x * 0.12 + drift, preview ? 0.4 : 0.6, -13.5);
    camera.updateMatrixWorld();
    city(preview ? time * 2.5 : s.distance);

    soldiers.forEach((soldier, i) => {
      soldier.visible = i < (preview ? 7 : s.squad);
      if (!soldier.visible) return;
      const row = Math.floor(i / 4);
      const columns = Math.min(4, (preview ? 7 : s.squad) - row * 4);
      const offset = (i % 4 - (columns - 1) / 2) * 0.69;
      soldier.position.set(s.x + offset, 0.02, (preview ? -1.65 : 0.2) + row * 0.67 + Math.abs(offset) * 0.28);
      soldier.rotation.y = -0.055 * (s.target - s.x);
      soldier.userData.animate(time, i * 1.8);
    });
    squadHalo.position.x = s.x;
    squadHalo.position.z = preview ? -1.45 : 0;
    squadHalo.visible = s.squad > 0;
    flash.visible = muzzle > 0;
    flash.position.set(s.x + 0.22, 0.85, -0.52);

    const previewActors = [
      { id: -1, kind: 'recruit', value: 3, x: -3.2, z: -12 },
      { id: -2, kind: 'multiply', value: 2, x: 3.2, z: -12 },
      { id: -3, kind: 'wall', hp: 28, x: 0, z: -13.4 },
      { id: -4, kind: 'boss', hp: 120, x: 0, z: -24 },
    ];
    const entities = preview ? previewActors : s.entities;
    const active = new Set();
    hitSpark.visible = false;
    for (const entity of entities) {
      if (entity.dead) continue;
      active.add(entity.id);
      let entry = actors.get(entity.id);
      const gate = isGate(entity);
      if (!entry) {
        const actor = gate ? makeGate(entity) : makeEnemy(entity.kind, surfaces);
        scene.add(actor);
        entry = { actor, node: label(gate ? 'world-gate ' + entity.kind : 'world-enemy', '') };
        actors.set(entity.id, entry);
      }
      entry.actor.position.set(entity.x, entity.kind === 'drone' ? 0.2 + Math.sin(time * 6) * 0.12 : 0, entity.z);
      entry.actor.userData.animate?.(time, entity.id);
      if (entity.flash) {
        hitSpark.visible = true;
        hitSpark.position.set(entity.x, 0.87, entity.z + 0.58);
      }
      entry.node.textContent = gate ? gateLabel(entity) : String(entity.hp);
      project(entry.node, entity.x, gate ? 1.53 : entity.kind === 'boss' ? 3.05 : 1.95, entity.z);
      if (!gate && (preview || entity.kind === 'boss' || entity.z < -29)) entry.node.hidden = true;
    }
    for (const [id, entry] of actors) if (!active.has(id)) clearActor(id, entry);

    hazard.visible = Boolean(s.warning);
    if (s.warning) {
      hazard.position.x = s.warning.x;
      hazard.scale.x = s.warning.width;
      hazard.material.opacity = 0.24 + (1 - s.warning.time / s.warning.duration) * 0.35;
    }

    tracers.count = Math.min(tracers.instanceMatrix.count, s.shots.length);
    for (let i = 0; i < tracers.count; i++) {
      const shot = s.shots[i];
      dummy.position.set(shot.x, 0.84, shot.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(0.095 + 0.016 * s.weapon, 0.07, 1.18);
      dummy.updateMatrix();
      tracers.setMatrixAt(i, dummy.matrix);
    }
    tracers.instanceMatrix.needsUpdate = tracers.count > 0;

    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= worldDt;
      if (p.life <= 0) {
        particles.splice(i, 1);
        continue;
      }
      p.vy -= worldDt * 10;
      p.x += p.vx * worldDt;
      p.y = Math.max(0.02, p.y + p.vy * worldDt);
      p.z += p.vz * worldDt;
    }
    burst.count = particles.length;
    particles.forEach((p, i) => {
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(time * 4, i, time * 9);
      dummy.scale.setScalar(Math.min(0.15, p.life * 0.38));
      dummy.updateMatrix();
      burst.setMatrixAt(i, dummy.matrix);
      burst.setColorAt(i, new THREE.Color(p.color));
    });
    if (burst.count) {
      burst.instanceMatrix.needsUpdate = true;
      burst.instanceColor.needsUpdate = true;
    }

    for (let i = popups.length - 1; i >= 0; i--) {
      const popup = popups[i];
      popup.life -= worldDt;
      if (popup.life <= 0) {
        popup.node.remove();
        popups.splice(i, 1);
        continue;
      }
      project(popup.node, popup.x, 2 + (1 - popup.life) * 2.7, popup.z);
      popup.node.style.opacity = Math.min(1, popup.life * 3);
    }
    renderer.render(scene, camera);
  }

  return { draw };
}

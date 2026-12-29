import * as THREE from '../vendor/three.module.min.js';
import { PALETTE as C, RULES } from './config.js';
import { isBoosting } from './game.js';

const TAU = Math.PI * 2;
const flat = (color, opacity = 1) => new THREE.MeshBasicMaterial({
  color, transparent: opacity < 1, opacity, depthWrite: opacity === 1,
});
const metal = (color, roughness = 0.35, metalness = 0.35) =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness });
const lit = (color, intensity = 0.45) =>
  new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: intensity, roughness: 0.28 });

const cube = new THREE.BoxGeometry(1, 1, 1);
function box(parent, material, x, y, z, w, h, d) {
  const mesh = new THREE.Mesh(cube, material);
  mesh.position.set(x, y, z);
  mesh.scale.set(w, h, d);
  parent.add(mesh);
  return mesh;
}

function tube(parent, material, radius, width, x, y, z) {
  const ring = new THREE.Mesh(new THREE.TorusGeometry(radius, width, 10, 56), material);
  ring.position.set(x, y, z);
  parent.add(ring);
  return ring;
}

function cylinder(parent, material, radius, depth, x, y, z, sides = 48) {
  const part = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, depth, sides), material);
  part.rotation.x = Math.PI / 2;
  part.position.set(x, y, z);
  parent.add(part);
  return part;
}

function batches(parent, material, poses) {
  const mesh = new THREE.InstancedMesh(cube, material, poses.length);
  const dummy = new THREE.Object3D();
  poses.forEach(([x, y, z, w, h, d, roll = 0], index) => {
    dummy.position.set(x, y, z);
    dummy.scale.set(w, h, d);
    dummy.rotation.z = roll;
    dummy.updateMatrix();
    mesh.setMatrixAt(index, dummy.matrix);
  });
  parent.add(mesh);
}

function graphic(size, paint) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  paint(canvas.getContext('2d'), size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function makeWheel() {
  const rig = new THREE.Group();
  const wheel = new THREE.Group();
  rig.add(wheel);
  const rubber = metal(C.rubber, 0.75, 0.06);
  const rim = metal(0xb7c5d3, 0.23, 0.6);
  const alloy = metal(0x353f4d, 0.29, 0.45);
  const bright = lit(C.lime, 0.37);
  const profile = [[0.91, -0.41], [1.06, -0.41], [1.18, -0.32], [1.24, -0.20],
    [1.25, 0.2], [1.18, 0.32], [1.06, 0.41], [0.91, 0.41], [0.91, -0.41]];
  const tire = new THREE.Mesh(
    new THREE.LatheGeometry(profile.map(([r, depth]) => new THREE.Vector2(r, depth)), 64),
    rubber,
  );
  tire.rotation.x = Math.PI / 2;
  wheel.add(tire);

  const treads = [];
  for (let i = 0; i < 34; i++) {
    const a = i * TAU / 34;
    for (const side of [-1, 1]) {
      treads.push([Math.cos(a) * 1.245, Math.sin(a) * 1.245, side * 0.19,
        0.055, 0.116, 0.29, a]);
    }
  }
  batches(wheel, metal(0x303641, 0.63, 0.1), treads);
  cylinder(wheel, alloy, 0.91, 0.73, 0, 0, 0);

  for (const side of [-1, 1]) {
    const z = side * 0.415;
    cylinder(wheel, metal(0x18222b), 0.83, 0.022, 0, 0, z);
    tube(wheel, rubber, 1.04, 0.025, 0, 0, z);
    tube(wheel, bright, 0.915, 0.038, 0, 0, z);
    tube(wheel, rim, 0.84, 0.033, 0, 0, z + side * 0.02);
    cylinder(wheel, rim, 0.325, 0.15, 0, 0, z + side * 0.04, 12);
    cylinder(wheel, bright, 0.19, 0.17, 0, 0, z + side * 0.07, 8);
    for (let i = 0; i < 6; i++) {
      const a = i * TAU / 6;
      box(wheel, rim, Math.cos(a) * 0.54, Math.sin(a) * 0.54, z + side * 0.034,
        0.55, 0.118, 0.088).rotation.z = a - 0.19 * side;
      cylinder(wheel, alloy, 0.037, 0.025, Math.cos(a) * 0.266, Math.sin(a) * 0.266,
        z + side * 0.125, 6);
    }
  }
  return { rig, wheel, bright };
}

function makeTrack() {
  const group = new THREE.Group();
  const span = 120;
  const tile = 10;
  box(group, metal(C.asphalt, 0.82, 0.12), 0, -0.17, -span / 2, 8.45, 0.3, span);
  box(group, metal(0x232c39, 0.71), 0, -0.29, -span / 2, 32, 0.35, span);
  const dashed = [], joints = [], rails = [], strips = [], pads = [], pylons = [], lights = [];
  const faces = [], ribs = [], windows = [], apertures = [], shoulders = [];
  const glowMap = graphic(64, (ctx, size) => {
    const wash = ctx.createLinearGradient(0, 0, size, 0);
    wash.addColorStop(0, 'rgba(189,255,59,0)');
    wash.addColorStop(0.5, 'rgba(189,255,59,.41)');
    wash.addColorStop(1, 'rgba(189,255,59,0)');
    ctx.fillStyle = wash;
    ctx.fillRect(0, 0, size, size);
  });
  const glow = new THREE.MeshBasicMaterial({
    map: glowMap, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
  });
  for (let i = 0; i < span / tile; i++) {
    const z = -i * tile;
    joints.push([0, -0.004, z, 8.35, 0.02, 0.07]);
    for (const x of [-1.325, 1.325]) {
      for (const offset of [2, 5, 8]) dashed.push([x, 0.008, z - offset, 0.038, 0.014, 1.5]);
    }
    for (const side of [-1, 1]) {
      const x = side * 4.5;
      pads.push([side * 5.2, -0.02, z - 5, 1.4, 0.12, 9.86]);
      rails.push([x, 0.16, z - 5, 0.31, 0.4, 9.9]);
      strips.push([x - side * 0.1, 0.36, z - 5, 0.1, 0.03, 9.75]);
      pylons.push([side * 5.9, 1.0, z - 1.9, 0.38, 2, 0.77]);
      lights.push([side * 5.67, 1.39, z - 1.9, 0.05, 0.9, 0.37]);
      const width = 1.2 + ((i * 3 + (side > 0 ? 1 : 0)) % 5) * 0.4;
      const height = 1.2 + ((i * 7) % 6) * 0.65;
      const depth = 5 + i % 3;
      faces.push([side * (8 + width / 2), height / 2 - 0.22, z - 4, width, height, depth]);
      ribs.push([side * 7.94, height - 0.36, z - 4, 0.15, 0.11, depth + 0.05]);
      apertures.push([side * 7.91, height * 0.57, z - 4, 0.09, 0.34, depth * 0.72]);
      for (let j = 0; j < 4; j++) {
        windows.push([side * 7.84, height * 0.57, z - 5.77 + j * 1.15, 0.03, 0.105, 0.78]);
      }
      for (let j = 0; j < 3; j++) {
        shoulders.push([side * 3.94, -0.005, z - 2 - j * 0.46, 0.38, 0.014, 0.13]);
      }
    }
  }
  batches(group, flat(0x677687), dashed);
  batches(group, flat(0x0e1520), joints);
  batches(group, metal(0x4a5867, 0.43), rails);
  batches(group, flat(0xd1ff54), strips);
  batches(group, metal(C.concrete, 0.51), pads);
  batches(group, metal(0x242e3c), pylons);
  batches(group, lit(0x8addff, 1.3), lights);
  batches(group, metal(0x1a2332), faces);
  batches(group, metal(0x435164, 0.48), ribs);
  batches(group, flat(0x0c141d), apertures);
  batches(group, flat(0x4583a7), windows);
  batches(group, flat(0x66766c), shoulders);
  for (const x of [-4.38, 4.38]) {
    const wash = new THREE.Mesh(new THREE.PlaneGeometry(2.15, span), glow);
    wash.rotation.x = -Math.PI / 2;
    wash.position.set(x, 0.03, -span / 2);
    group.add(wash);
  }
  return group;
}

function makeLabels() {
  return Array.from({ length: 5 }, (_, index) => graphic(128, (ctx, size) => {
    ctx.fillStyle = '#151c26';
    ctx.beginPath();
    ctx.roundRect(23, 23, 82, 82, 15);
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#ffbd61';
    ctx.stroke();
    ctx.fillStyle = '#fff2d6';
    ctx.font = '800 62px system-ui';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(index + 1), size / 2, size / 2 + 3);
  }));
}

function makeProps() {
  const trim = metal(0x455468);
  const gold = lit(C.gate, 0.31);
  const bronze = metal(0x674633);
  const mint = lit(C.pickup, 0.52);
  const red = lit(C.hazard, 0.78);
  const labels = makeLabels();

  function pickup() {
    const group = new THREE.Group();
    const body = new THREE.Group();
    body.position.y = 1.01;
    group.add(body);
    cylinder(body, mint, 0.49, 0.17, 0, 0, 0, 10);
    cylinder(body, trim, 0.32, 0.2, 0, 0, 0, 10);
    for (let i = 0; i < 10; i++) {
      const a = i * TAU / 10;
      box(body, mint, Math.cos(a) * 0.49, Math.sin(a) * 0.49, 0, 0.2, 0.18, 0.19).rotation.z = a;
    }
    for (const side of [-1, 1]) {
      box(body, mint, 0, 0, side * 0.11, 0.33, 0.079, 0.025);
      box(body, mint, 0, 0, side * 0.11, 0.079, 0.33, 0.025);
    }
    const pad = tube(group, mint, 0.63, 0.021, 0, 0.025, 0);
    pad.rotation.x = -Math.PI / 2;
    return group;
  }

  function spikes() {
    const group = new THREE.Group();
    box(group, trim, 0, 0.12, 0, 2.24, 0.24, 0.95);
    box(group, red, 0, 0.22, 0.43, 2.25, 0.11, 0.08);
    const geometry = new THREE.ConeGeometry(0.23, 0.67, 4);
    for (let i = 0; i < 5; i++) {
      const spike = new THREE.Mesh(geometry, red);
      spike.position.set((i - 2) * 0.4, 0.56, 0);
      spike.rotation.y = Math.PI / 4;
      group.add(spike);
    }
    return group;
  }

  function barrier(rating) {
    const group = new THREE.Group();
    const height = 1.24 + rating * 0.14;
    box(group, bronze, 0, height / 2, 0, 2.24, height, 0.72);
    box(group, gold, 0, height, 0, 2.25, 0.105, 0.75);
    for (const side of [-1, 1]) {
      box(group, gold, side * 1.06, height / 2, 0.39, 0.12, height, 0.07);
      box(group, trim, side * 0.97, 0.14, 0.03, 0.26, 0.25, 0.93);
      box(group, gold, side * 0.67, height / 2, 0.38, 0.16, 0.64, 0.055).rotation.z = -0.51 * side;
    }
    const badge = new THREE.Sprite(new THREE.SpriteMaterial({ map: labels[rating - 1] }));
    badge.position.set(0, height * 0.59, 0.43);
    badge.scale.set(1.65, 1.65, 1);
    group.add(badge);
    return group;
  }

  const models = { gear: pickup(), hazard: spikes() };
  for (let rating = 1; rating <= 5; rating++) models[rating] = barrier(rating);
  return item => models[item.rating || item.kind].clone(true);
}

function makeFinish() {
  const group = new THREE.Group();
  const pale = metal(0xd7e4e8);
  const ink = metal(0x232e3e);
  const glow = lit(C.lime, 0.84);
  for (let col = 0; col < 12; col++) {
    for (let row = 0; row < 2; row++) {
      box(group, (col + row) % 2 ? pale : ink, (col - 5.5) * 0.69, 0.017, (row - 0.5) * 0.58,
        0.69, 0.035, 0.58);
    }
  }
  for (const x of [-4.28, 4.28]) {
    box(group, ink, x, 1.97, 0, 0.35, 4.1, 0.52);
    box(group, glow, x, 2.15, 0.28, 0.14, 3.6, 0.04);
  }
  box(group, ink, 0, 4.03, 0, 8.9, 0.45, 0.48);
  box(group, glow, 0, 4.03, 0.27, 8.58, 0.13, 0.08);
  return group;
}

export function createRenderer(canvas, effects) {
  const gpu = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: false });
  gpu.outputColorSpace = THREE.SRGBColorSpace;
  gpu.toneMapping = THREE.ACESFilmicToneMapping;
  gpu.toneMappingExposure = 1.23;
  const gl = gpu.getContext();
  const rendererInfo = gl.getExtension('WEBGL_debug_renderer_info');
  const software = rendererInfo && /SwiftShader|llvmpipe/i.test(gl.getParameter(rendererInfo.UNMASKED_RENDERER_WEBGL));
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(C.fog);
  scene.fog = new THREE.FogExp2(C.fog, 0.024);
  const backdrop = './assets/bg.jpg';
  let backgroundFailed = false;
  gpu.debug.onShaderError = (context, program, vertex, fragment) => {
    const source = context.getShaderSource(fragment) || '';
    if (source.includes('uniform sampler2D t2D;') && source.includes('uniform float backgroundIntensity;')) {
      // Keep the same image as a composited backdrop if the background program fails to link.
      backgroundFailed = true;
      return;
    }
    console.error('Wheel Master WebGL shader failed to link',
      context.getProgramInfoLog(program), context.getShaderInfoLog(vertex), context.getShaderInfoLog(fragment));
  };
  new THREE.TextureLoader().load(backdrop, texture => {
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.generateMipmaps = false;
    texture.minFilter = THREE.LinearFilter;
    scene.background = texture;
  });
  const camera = new THREE.PerspectiveCamera(43, 1, 0.1, 160);
  scene.add(new THREE.HemisphereLight(0xb8d7ff, 0x715747, 2.15));
  for (const [color, intensity, x, y, z] of [
    [0xffeed1, 3.1, -5, 7, 7], [0x70cbff, 2.9, 6, 3, -6], [0xc8ff63, 1.15, -4, 2, -5],
  ]) {
    const light = new THREE.DirectionalLight(color, intensity);
    light.position.set(x, y, z);
    scene.add(light);
  }

  const track = makeTrack();
  scene.add(track, track.clone());
  const wrappedTrack = scene.children.at(-1);
  const { rig, wheel, bright } = makeWheel();
  scene.add(rig);
  const contact = new THREE.Mesh(new THREE.PlaneGeometry(3.9, 3.5),
    new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, map: graphic(128, (ctx, size) => {
      const r = size / 2;
      const gradient = ctx.createRadialGradient(r, r, 1, r, r, r);
      gradient.addColorStop(0, 'rgba(0,0,0,.82)');
      gradient.addColorStop(0.42, 'rgba(0,0,0,.48)');
      gradient.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, size, size);
    }) }));
  contact.rotation.x = -Math.PI / 2;
  contact.position.y = 0.024;
  scene.add(contact);

  const obstacles = new THREE.Group();
  scene.add(obstacles);
  const prop = makeProps();
  const finish = makeFinish();
  scene.add(finish);
  const streak = new THREE.Group();
  const streakMaterial = flat(C.lime, 0.65);
  for (const side of [-1, 1]) box(streak, streakMaterial, side * 0.49, 0.12, 2.25, 0.065, 0.07, 3.8);
  scene.add(streak);

  const debris = [];
  const popups = [];
  const burstColors = { gear: C.pickup, smash: C.gate, hit: C.hazard, boost: C.lime, victory: C.lime };
  const particleColors = Object.fromEntries(Object.entries(burstColors).map(([kind, color]) => [kind, new THREE.Color(color)]));
  const particles = new THREE.InstancedMesh(cube, new THREE.MeshBasicMaterial({ toneMapped: false }), 144);
  particles.frustumCulled = false;
  particles.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  particles.count = 0;
  scene.add(particles);
  const dummy = new THREE.Object3D();
  const projected = new THREE.Vector3();
  const target = new THREE.Vector3();
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let lastRun = null;
  let entries = [];
  let time = 0;
  let shake = 0;
  let pulse = 0;
  let blend;
  let width = 0;
  let height = 0;
  let lastPhase;
  let titleDelta = 0;

  function prepare(state) {
    lastRun = state.rows;
    obstacles.clear();
    entries = state.rows.flatMap(row => row.items.map(item => {
      const mesh = prop(item);
      mesh.position.x = item.x;
      obstacles.add(mesh);
      return { item, mesh, z: row.z };
    }));
    debris.length = 0;
    popups.length = 0;
    effects.replaceChildren();
    shake = 0;
    pulse = 0;
  }

  function effect(event, state) {
    const { kind, x = state.x, label, bonus, combo } = event;
    if (!particleColors[kind]) return;
    pulse = kind === 'hit' ? 0.95 : 0.53;
    if (!reducedMotion) shake = kind === 'hit' ? 0.22 : kind === 'smash' ? 0.12 : shake;
    const count = reducedMotion ? 7 : kind === 'smash' || kind === 'victory' ? 34 : 18;
    for (let i = 0; i < count; i++) {
      const life = 0.3 + Math.random() * 0.49;
      debris.push({
        x: x + (Math.random() - 0.5) * 1.4, y: 0.65 + Math.random() * 0.75, z: -state.z - 0.7,
        vx: (Math.random() - 0.5) * 8, vy: 1.8 + Math.random() * 5, vz: -2 + Math.random() * 7,
        life, total: life, size: 0.063 + Math.random() * 0.17, spin: Math.random() * TAU, kind,
      });
    }
    if (debris.length > particles.instanceMatrix.count) debris.splice(0, debris.length - particles.instanceMatrix.count);
    if (!label) return;
    const element = document.createElement('div');
    element.className = 'popup ' + kind;
    const caption = document.createElement('small');
    caption.textContent = combo > 1 ? label + ' · ' + combo + '× COMBO' : label;
    if (bonus) {
      const points = document.createElement('strong');
      points.textContent = '+' + bonus;
      element.append(points);
    }
    element.append(caption);
    effects.append(element);
    popups.push({ element, x, z: -state.z - 0.8, y: 2.42, life: 1 });
  }

  function updateEffects(dt, viewZ) {
    for (let i = debris.length - 1; i >= 0; i--) {
      const p = debris[i];
      p.life -= dt;
      if (p.life <= 0) {
        debris.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y = Math.max(0.045, p.y + p.vy * dt);
      p.z += p.vz * dt;
      p.vy -= 13 * dt;
      p.spin += 8 * dt;
    }
    particles.count = debris.length;
    debris.forEach((p, i) => {
      dummy.position.set(p.x, p.y, p.z + viewZ);
      dummy.rotation.set(p.spin, p.spin * 0.33, p.spin * 0.77);
      dummy.scale.setScalar(p.size * (p.life / p.total + 0.3));
      dummy.updateMatrix();
      particles.setMatrixAt(i, dummy.matrix);
      particles.setColorAt(i, particleColors[p.kind]);
    });
    particles.instanceMatrix.needsUpdate = true;
    if (particles.instanceColor) particles.instanceColor.needsUpdate = true;

    for (let i = popups.length - 1; i >= 0; i--) {
      const p = popups[i];
      p.life -= dt;
      if (p.life <= 0) {
        p.element.remove();
        popups.splice(i, 1);
        continue;
      }
      p.y += dt * 1.45;
      // Follow the wheel forward so points stay readable during fast runs.
      p.z = Math.min(p.z, -viewZ + 0.75);
      projected.set(p.x, p.y, p.z + viewZ).project(camera);
      const x = (projected.x * 0.5 + 0.5) * width;
      const y = (0.5 - projected.y * 0.5) * height;
      p.element.style.transform = 'translate(' + x + 'px,' + y + 'px) translate(-50%, -50%)';
      p.element.style.opacity = Math.min(1, p.life * 3);
    }
  }

  function draw(state, dt, events) {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return;
    const resized = w !== width || h !== height;
    const phaseChanged = lastPhase !== state.phase;
    const title = state.phase === 'title';
    if (!resized && !phaseChanged && state.phase === 'paused') return;
    if (title && software && !resized && !phaseChanged) {
      titleDelta += dt;
      if (titleDelta < 1 / 30) return;
      dt = titleDelta;
    }
    titleDelta = 0;
    lastPhase = state.phase;
    if (resized) {
      width = w;
      height = h;
      const scale = software ? Math.min(1, 960 / w, 600 / h) : Math.min((devicePixelRatio || 1) * 1.2, 1.6);
      gpu.setPixelRatio(scale);
      gpu.setSize(w, h, false);
      camera.aspect = w / h;
    }
    const portrait = camera.aspect < 0.92;
    if (state.rows !== lastRun) prepare(state);
    for (const event of events) effect(event, state);
    if (state.phase !== 'paused') time += dt;
    const fxDt = state.phase === 'paused' ? 0 : dt;
    shake *= Math.exp(-11 * fxDt);
    pulse *= Math.exp(-6 * fxDt);
    blend ??= title ? 1 : 0;
    blend += ((title ? 1 : 0) - blend) * (1 - Math.exp(-7 * dt));

    const viewZ = title ? time * 5 : state.z;
    const offset = viewZ % 120;
    track.position.z = offset + 12;
    wrappedTrack.position.z = track.position.z - 120;
    entries.forEach(({ item, mesh, z }) => {
      const distance = z - viewZ;
      mesh.visible = !title && !item.hit && distance >= -1.1 && distance < 68;
      mesh.position.z = -distance;
      if (mesh.visible && item.kind === 'gear') {
        mesh.children[0].rotation.y = time * 2.25;
        mesh.children[0].position.y = 1.04 + Math.sin(time * 4 + z * 0.12) * 0.13;
      }
    });
    finish.visible = !title && state.finish - viewZ < 68;
    finish.position.z = viewZ - state.finish;
    const previewX = portrait ? 0 : 0.35;
    const x = state.x * (1 - blend) + previewX * blend;
    rig.position.set(x, 1.25 + Math.sin(time * 10) * 0.022 + pulse * 0.07, 0);
    rig.rotation.y = Math.PI / 2 + blend * (portrait ? -0.62 : 0.65) + (state.x - state.lane * RULES.laneWidth) * 0.1 * (1 - blend);
    rig.rotation.z = (state.x - state.lane * RULES.laneWidth) * 0.11 * (1 - blend);
    wheel.rotation.z = title ? -time * 1.4 : -state.z / 1.25;
    bright.emissiveIntensity = 0.34 + pulse + (isBoosting(state) ? 1.05 : state.power * 0.065);
    contact.position.x = x;
    streak.visible = !title && isBoosting(state);
    streak.position.x = x;

    const follow = state.x * 0.24 * (1 - blend);
    const titleCamX = portrait ? 1.8 : -3.65;
    const playCameraZ = portrait ? 12.8 : 8.8;
    camera.fov = portrait ? 56 - 9 * blend : 47 - 7 * blend;
    camera.position.set(follow + 0.9 * (1 - blend) + titleCamX * blend + Math.sin(time * 92) * shake,
      (portrait ? 7.2 : 5.5) * (1 - blend) + (portrait ? 3.5 : 3.15) * blend + Math.cos(time * 105) * shake,
      playCameraZ * (1 - blend) + (portrait ? 6.8 : 6.9) * blend);
    target.set(follow + (portrait ? -0.50 : -0.95) * blend,
      (portrait ? 1.45 : 1.0) * (1 - blend) + (portrait ? -0.78 : 0.68) * blend,
      (portrait ? -5.7 : -5.9) * (1 - blend) - 1.9 * blend);
    camera.lookAt(target);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    updateEffects(fxDt, viewZ);
    gpu.render(scene, camera);
    if (backgroundFailed && scene.background?.isTexture) {
      scene.background.dispose();
      scene.background = null;
      canvas.classList.add('backdrop-fallback');
      gpu.render(scene, camera);
    }
  }

  return { draw, info: () => gpu.info.render };
}

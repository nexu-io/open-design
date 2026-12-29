import * as THREE from '../vendor/three.module.min.js';
import { laneX, logX } from './config.js';
import { createLandscape, geo, matte, release } from './scenery.js';

const paint = {
  fur: matte(0x924a27, 0.54), crown: matte(0xb86834, 0.52),
  skin: matte(0xffc88b, 0.61), detail: matte(0xcf865e), ink: matte(0x341f1a, 0.38),
  white: matte(0xfff4dd, 0.36), iris: matte(0x502819, 0.26),
  scarf: matte(0xc94e2e, 0.51), seam: matte(0xffa441, 0.58),
  banana: matte(0xffd039, 0.28, { metalness: 0.12, emissive: 0xd99a10, emissiveIntensity: 0.24 }),
  bananaTip: matte(0x734b25), bark: matte(0x754225, 0.74), grain: matte(0xaa6840, 0.65),
  end: matte(0xdca879, 0.67), ring: matte(0x41ebba, 0.23, { emissive: 0x12be8f, emissiveIntensity: 0.88 }),
  ringTrim: matte(0xe3ffb4, 0.32, { emissive: 0x8dc66c, emissiveIntensity: 0.45 }),
  stone: matte(0x76887a, 0.75), moss: matte(0x587e41, 0.76), ribbon: matte(0xebad54, 0.48),
};

function mesh(parent, geometry, material, x, y, z, sx = 1, sy = 1, sz = 1) {
  const node = new THREE.Mesh(geometry, material);
  node.position.set(x, y, z);
  node.scale.set(sx, sy, sz);
  parent.add(node);
  return node;
}

const ball = (parent, material, x, y, z, sx, sy, sz) => mesh(parent, geo.ball, material, x, y, z, sx, sy, sz);

function pivot(parent, x, y, z) {
  const node = new THREE.Group();
  node.position.set(x, y, z);
  parent.add(node);
  return node;
}

function tube(points, radius, steps = 20, radial = 8) {
  const path = new THREE.CatmullRomCurve3(points.map((point) => new THREE.Vector3(...point)));
  return new THREE.TubeGeometry(path, steps, radius, radial, false);
}

function makeMonkey(scene) {
  const root = pivot(scene, 0, 0, 0);
  const body = pivot(root, 0, 0, 0);
  ball(body, paint.fur, 0, 0.91, 0, 0.465, 0.57, 0.35);
  ball(body, paint.skin, 0, 0.94, 0.255, 0.315, 0.39, 0.123);
  ball(body, paint.crown, 0, 1.17, -0.15, 0.40, 0.27, 0.24);
  const head = pivot(body, 0, 1.64, 0.06);
  ball(head, paint.fur, 0, 0.055, 0, 0.59, 0.56, 0.48);
  ball(head, paint.crown, 0, 0.26, 0.078, 0.49, 0.385, 0.40);
  for (const side of [-1, 1]) {
    const ear = ball(head, paint.fur, side * 0.555, 0.04, 0, 0.22, 0.253, 0.145);
    ear.rotation.z = side * -0.23;
    ball(head, paint.skin, side * 0.615, 0.035, 0.10, 0.133, 0.164, 0.055);
    ball(head, paint.detail, side * 0.62, 0.002, 0.142, 0.079, 0.093, 0.022);
    const mask = ball(head, paint.skin, side * 0.177, 0.066, 0.368, 0.263, 0.326, 0.146);
    mask.rotation.z = side * -0.22;
    ball(head, paint.white, side * 0.162, 0.095, 0.487, 0.119, 0.138, 0.053);
    ball(head, paint.iris, side * 0.14 + 0.015, 0.081, 0.525, 0.071, 0.087, 0.03);
    ball(head, paint.ink, side * 0.14 + 0.024, 0.081, 0.55, 0.04, 0.06, 0.015);
    ball(head, paint.white, side * 0.14 + 0.008, 0.112, 0.561, 0.02, 0.024, 0.009);
    const brow = ball(head, paint.fur, side * 0.164, 0.235, 0.467, 0.125, 0.035, 0.037);
    brow.rotation.z = side * -0.32;
  }
  ball(head, paint.skin, 0, -0.174, 0.403, 0.305, 0.205, 0.198);
  ball(head, paint.detail, 0, -0.077, 0.559, 0.13, 0.076, 0.06);
  ball(head, paint.ink, -0.035, -0.084, 0.61, 0.019, 0.012, 0.01);
  ball(head, paint.ink, 0.035, -0.084, 0.61, 0.019, 0.012, 0.01);
  mesh(head, tube([[-0.14,-0.177,0.552], [-0.052,-0.229,0.594], [0.063,-0.219,0.59], [0.142,-0.167,0.555]], 0.015),
    paint.ink, 0, 0, 0);
  for (let i = 0; i < 3; i++) {
    const tuft = ball(head, paint.crown, i * 0.11 - 0.14, 0.535 - i * 0.021, -0.09, 0.14, 0.222 - i * 0.024, 0.135);
    tuft.rotation.z = -0.44 - i * 0.16;
  }
  ball(body, paint.scarf, 0, 1.35, 0.04, 0.441, 0.144, 0.376);
  ball(body, paint.seam, 0.34, 1.35, -0.21, 0.13, 0.13, 0.13);
  const scarf = pivot(body, 0.33, 1.35, -0.23);
  mesh(scarf, geo.leaf, paint.scarf, 0, 0, 0, 0.45, 0.51, 0.81).rotation.y = Math.PI * 0.87;
  paint.scarf.side = THREE.DoubleSide;
  const arms = [], legs = [];
  for (const side of [-1, 1]) {
    const arm = pivot(body, side * 0.395, 1.22, 0.01);
    arm.rotation.z = side * 0.2;
    ball(arm, paint.fur, 0, -0.32, 0, 0.166, 0.411, 0.156);
    ball(arm, paint.skin, 0.012 * side, -0.641, 0.035, 0.151, 0.15, 0.139);
    ball(arm, paint.detail, -side * 0.097, -0.626, 0.105, 0.066, 0.084, 0.061);
    arms.push(arm);
    const leg = pivot(body, side * 0.236, 0.65, 0.02);
    ball(leg, paint.fur, 0, -0.263, 0, 0.184, 0.333, 0.163);
    ball(leg, paint.skin, 0, -0.533, 0.108, 0.18, 0.111, 0.241);
    legs.push(leg);
  }
  const tail = pivot(body, 0, 0.74, -0.29);
  mesh(tail, tube([[0,0,0],[0.09,-0.04,-0.37],[0.36,0.16,-0.65],[0.56,0.52,-0.61],[0.44,0.78,-0.51],[0.216,0.77,-0.46]], 0.085), paint.fur, 0, 0, 0);
  ball(tail, paint.crown, 0.216, 0.77, -0.46, 0.088, 0.088, 0.088);
  return { root, body, head, arms, legs, tail, scarf };
}

function bananaShape() {
  const path = new THREE.CatmullRomCurve3([
    [-0.33,0.2,0], [-0.22,-0.06,0.01], [0.03,-0.17,0.01], [0.28,-0.092,0], [0.43,0.14,0],
  ].map((point) => new THREE.Vector3(...point)));
  const shape = new THREE.TubeGeometry(path, 18, 0.13, 9, false);
  const vertices = shape.attributes.position;
  for (let ring = 0; ring <= 18; ring++) {
    const t = ring / 18;
    const point = path.getPointAt(t);
    const taper = 0.25 + 0.75 * Math.pow(Math.sin(Math.PI * t), 0.62);
    for (let j = 0; j <= 9; j++) {
      const i = ring * 10 + j;
      vertices.setXYZ(i, point.x + (vertices.getX(i) - point.x) * taper,
        point.y + (vertices.getY(i) - point.y) * taper, point.z + (vertices.getZ(i) - point.z) * taper);
    }
  }
  shape.computeVertexNormals();
  return shape;
}

const bananaGeo = bananaShape();
const ringGeo = new THREE.TorusGeometry(0.98, 0.069, 9, 48);
const innerRingGeo = new THREE.TorusGeometry(0.84, 0.019, 5, 42);
const logRingGeo = new THREE.TorusGeometry(1, 0.06, 5, 18);

function buildObject(parent, entity) {
  const root = pivot(parent, laneX(entity.lane), 0, -entity.z);
  if (entity.kind === 'a' || entity.kind === 'b') {
    root.position.y = entity.y;
    mesh(root, bananaGeo, paint.banana, 0, 0, 0, 1.17, 1.17, 1.17);
    ball(root, paint.bananaTip, -0.39, 0.235, 0, 0.042, 0.053, 0.042);
    ball(root, paint.bananaTip, 0.503, 0.167, 0, 0.035, 0.032, 0.035);
  } else if (entity.kind === 'r') {
    root.position.y = 1.16;
    mesh(root, ringGeo, paint.ring, 0, 0, 0);
    mesh(root, innerRingGeo, paint.ringTrim, 0, 0, 0);
    for (let i = 0; i < 8; i++) {
      const angle = i * Math.PI / 4;
      mesh(root, geo.box, paint.ringTrim, Math.cos(angle) * 1.04, Math.sin(angle) * 1.04, 0,
        0.114, 0.13, 0.123).rotation.z = angle + Math.PI / 4;
    }
  } else if (entity.kind === 's') {
    for (let i = 0; i < 4; i++) {
      const rock = mesh(root, geo.box, paint.stone, (i % 2 - 0.5) * 0.84, 0.35 + Math.floor(i / 2) * 0.64,
        -0.08 + (i % 2) * 0.14, 0.85, 0.65, 0.98);
      rock.rotation.set(0.03 * i, (i % 2 - 0.5) * 0.52, (i - 1.5) * 0.12);
    }
    mesh(root, geo.rock, paint.moss, 0.13, 1.28, 0.16, 0.81, 0.19, 0.46);
    mesh(root, geo.box, paint.ribbon, 0.03, 0.87, 0.59, 0.24, 0.23, 0.05).rotation.z = Math.PI / 4;
  } else {
    root.position.y = 0.41;
    const roller = pivot(root, 0, 0, 0);
    root.userData.roller = roller;
    const trunk = mesh(roller, geo.rod, paint.bark, 0, 0, 0, 0.82, 1.95, 0.82);
    trunk.rotation.z = Math.PI / 2;
    for (let i = 0; i < 9; i++) {
      const angle = i * Math.PI * 2 / 9;
      const strip = mesh(roller, geo.box, i % 2 ? paint.grain : paint.bark, Math.sin(i * 3.4) * 0.14,
        Math.cos(angle) * 0.404, Math.sin(angle) * 0.404, 1.54, 0.053, 0.093);
      strip.rotation.x = angle;
    }
    for (const side of [-1, 1]) {
      const cap = mesh(roller, geo.rod, paint.end, side * 0.973, 0, 0, 0.71, 0.055, 0.71);
      cap.rotation.z = Math.PI / 2;
      for (const radius of [0.12, 0.24, 0.323]) {
        const ring = mesh(roller, logRingGeo, paint.grain, side * 1.005, -0.018, 0.011, radius, radius, radius);
        ring.rotation.y = Math.PI / 2;
      }
    }
  }
  return { root, entity };
}

function contactShadow(scene) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(32, 32, 4, 32, 32, 31);
  gradient.addColorStop(0, '#101808aa');
  gradient.addColorStop(0.46, '#10180872');
  gradient.addColorStop(1, '#10180800');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 64, 64);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const shadow = mesh(scene, new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({
    map: texture, transparent: true, depthWrite: false,
  }), 0, 0.02, 0, 2.1, 1.7, 1);
  shadow.rotation.x = -Math.PI / 2;
  return shadow;
}

export function createRenderer(canvas, game) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(53, 16 / 9, 0.09, 122);
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.65));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.19;
  let backgroundFailed = false;
  renderer.debug.onShaderError = (gl, program, vertex, fragment) => {
    if (gl.isContextLost()) return;
    if (gl.getShaderSource(fragment)?.includes('#define SHADER_NAME BackgroundMaterial')) {
      // Keep the same local backdrop when SwiftShader cannot link this program.
      backgroundFailed = true;
      return;
    }
    console.error('Monkey Dash 3D shader failed to link.', gl.getProgramInfoLog(program),
      gl.getShaderInfoLog(vertex), gl.getShaderInfoLog(fragment));
  };
  scene.background = new THREE.Color(0xe8e2bc);
  new THREE.TextureLoader().load('./assets/bg.jpg', (texture) => {
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.generateMipmaps = false;
    texture.minFilter = THREE.LinearFilter;
    scene.background = texture;
  });
  scene.fog = new THREE.FogExp2(0xa6bd93, 0.026);
  const sky = new THREE.HemisphereLight(0xffedc5, 0x456852, 2.05);
  const sun = new THREE.DirectionalLight(0xffdc9e, 2.8);
  const rim = new THREE.DirectionalLight(0x96ecd7, 1.27);
  sun.position.set(-5, 9, -8);
  rim.position.set(5, 4, 7);
  scene.add(sky, sun, rim);
  const monkey = makeMonkey(scene);
  const shadow = contactShadow(scene);
  const objectGroup = new THREE.Group();
  scene.add(objectGroup);
  const particleCount = 136;
  const glitter = new THREE.InstancedMesh(geo.rock, new THREE.MeshBasicMaterial({ color: 0xffffff }), particleCount);
  glitter.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  glitter.frustumCulled = false;
  glitter.count = 0;
  scene.add(glitter);
  const particles = [];
  const ambient = Array.from({ length: 31 }, (_, i) => ({
    x: Math.sin(i * 18.7) * 11, y: 0.5 + (i * 0.72) % 7, z: i * 2.12, phase: i * 1.86,
  }));
  const dummy = new THREE.Object3D();
  const tint = new THREE.Color();
  const aim = new THREE.Vector3();
  const project = new THREE.Vector3();
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let world, objects, course, time = 0, playTime = 0, cameraX = 0, shake = 0, lossTime = 0, lastPhase;

  function reset(run) {
    if (world) {
      scene.remove(world.group);
      release(world.group);
    }
    world = createLandscape(run);
    scene.add(world.group);
    scene.fog.color.setHex(world.palette.fog);
    sky.color.setHex(world.palette.sky);
    sun.color.setHex(world.palette.sun);
    objectGroup.clear();
    objects = run.entities.filter(({ kind }) => kind !== 'g').map((entity) => buildObject(objectGroup, entity));
    course = run.entities;
    playTime = cameraX = shake = lossTime = 0;
    particles.length = 0;
  }

  function effect(type, player) {
    const count = { banana: 7, boost: 27, jump: 6, land: 9, hit: 30, win: 32 }[type] ?? 0;
    const color = { banana: 0xffd557, boost: 0x68ffcb, jump: 0xc59a6f, land: 0xd2ad7e, hit: 0xff9c55, win: 0xffe69b }[type];
    if (type === 'hit' || type === 'boost') shake = type === 'hit' ? 0.46 : 0.22;
    if (type === 'hit') lossTime = 0;
    const lift = { banana: 1, boost: 1.1, jump: 0.14, land: 0.09, hit: 0.85, win: 1.32 }[type] ?? 0;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const force = 1.2 + Math.random() * (type === 'hit' ? 5.2 : 3.1);
      if (particles.length >= 98) particles.shift();
      particles.push({ x: player.x, y: player.y + lift, z: -player.z, vx: Math.cos(angle) * force,
        vy: 1.1 + Math.random() * 3.2, vz: Math.sin(angle) * force, life: 0.32 + Math.random() * 0.57, color });
    }
  }

  function paintParticles(dt, player, boosted) {
    let count = 0;
    function draw(x, y, z, scale, length, color) {
      dummy.position.set(x, y, z);
      dummy.rotation.set(time * 2 + count, count * 1.7, count);
      dummy.scale.set(scale, scale, length);
      dummy.updateMatrix();
      glitter.setMatrixAt(count, dummy.matrix);
      glitter.setColorAt(count++, tint.setHex(color));
    }
    for (const item of ambient) {
      const offset = ((item.z - player.z) % 64 + 64) % 64;
      const glow = 0.025 + 0.035 * (0.5 + Math.sin(time * 1.9 + item.phase) * 0.5);
      draw(item.x + Math.sin(time * 0.48 + item.phase), item.y + Math.cos(time + item.phase) * 0.28,
        -player.z - offset, glow, glow, item.phase % 2 < 1 ? 0xe2d78c : 0xc7eda0);
    }
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) { particles.splice(i, 1); continue; }
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      p.vy -= 5.1 * dt;
      const radius = Math.min(0.115, p.life * 0.22);
      draw(p.x, p.y, p.z, radius, radius * 1.3, p.color);
    }
    if (boosted && !reduced.matches) {
      for (let i = 0; i < 7; i++) {
        const line = (i * 1.77 - time * 17 % 9 + 9) % 9;
        draw(player.x + Math.sin(i * 8.46) * 2.3, 0.32 + i * 0.23, -player.z - 3 + line, 0.033, 0.45, 0x9dffc5);
      }
    }
    glitter.count = count;
    glitter.instanceMatrix.needsUpdate = true;
    if (glitter.instanceColor) glitter.instanceColor.needsUpdate = true;
  }

  function frame(run, dt) {
    if (course !== run.entities) reset(run);
    const title = run.phase === 'title';
    const playing = run.phase === 'playing';
    const loss = run.phase === 'gameover';
    const paused = run.phase === 'paused';
    const player = run.player;
    const changingPhase = lastPhase !== run.phase;
    lastPhase = run.phase;
    const motion = paused ? 0 : dt;
    time += motion;
    if (playing) playTime += dt;
    if (loss) lossTime += dt;
    shake = Math.max(0, shake - motion * 1.55);
    world.waterUniforms.time.value = time;

    const stride = playing || paused ? playTime * (13 + run.stage.speed * 0.36) : 0;
    const airborne = player.y !== 0;
    const sway = title ? time * 1.9 : stride;
    monkey.root.position.set(title ? 1.1 : player.x, player.y, -player.z);
    monkey.root.rotation.set(loss ? Math.min(1.06, lossTime * 3.4) : 0,
      title ? -0.37 + Math.sin(time * 0.84) * 0.09 : Math.PI - (laneX(player.lane) - player.x) * 0.13,
      loss ? Math.min(0.69, lossTime * 2.6) : (laneX(player.lane) - player.x) * -0.11);
    monkey.body.position.y = title ? Math.sin(sway) * 0.039 : airborne ? 0.04 : Math.abs(Math.sin(stride)) * 0.13;
    monkey.body.rotation.x = title ? 0.03 : airborne ? -0.11 : 0.19;
    monkey.head.rotation.set(Math.sin(sway) * 0.051 - (title ? 0 : 0.17), title ? -0.12 : 0, Math.sin(sway * 0.52) * 0.058);
    monkey.tail.rotation.set(Math.sin(sway * 0.75) * 0.17, Math.sin(sway * 0.92) * 0.35, 0);
    monkey.scarf.rotation.x = Math.sin(sway * 1.18) * 0.22 + (run.boost ? 0.3 : 0);
    for (let i = 0; i < 2; i++) {
      const stroke = (i === 0 ? 1 : -1) * Math.sin(stride);
      monkey.arms[i].rotation.x = title ? Math.sin(sway + i * 2.2) * 0.095 : airborne ? -1.10 + i * 0.26 : stroke * 0.65;
      monkey.legs[i].rotation.x = title ? 0 : airborne ? -0.68 + i * 0.54 : -stroke * 0.75;
    }

    shadow.visible = !run.openBelow(player.x, player.z);
    shadow.position.set(monkey.root.position.x, 0.028, -player.z + 0.07);
    shadow.material.opacity = Math.max(0.24, 1 - player.y * 0.27);
    for (const { root, entity } of objects) {
      root.visible = !entity.done && entity.z > player.z - 10 && entity.z < player.z + 74;
      if (!root.visible) continue;
      if (entity.kind === 'a' || entity.kind === 'b') {
        root.rotation.y = time * 2.64 + entity.z * 0.27;
        root.rotation.z = 0.23 + Math.sin(time * 2 + entity.z) * 0.14;
        root.position.y = entity.y + Math.sin(time * 3.2 + entity.z) * 0.10;
      } else if (root.userData.roller) {
        root.position.x = logX(entity, title ? time : run.time);
        root.userData.roller.rotation.x = (title ? time : run.time) * 4.5 + entity.z * 0.38;
      } else if (entity.kind === 'r') {
        const pulse = 1 + 0.048 * Math.sin(time * 5.2);
        root.scale.set(pulse, pulse, 1);
      }
    }

    cameraX += (player.x * 0.33 - cameraX) * (1 - Math.exp(-dt * 7));
    const wobble = reduced.matches ? 0 : shake;
    const fov = title ? 51 : 53 + (run.boost && !reduced.matches ? 6 : 0);
    camera.fov = changingPhase ? fov : THREE.MathUtils.lerp(camera.fov, fov, 1 - Math.exp(-dt * 8));
    camera.updateProjectionMatrix();
    if (title) {
      const compact = canvas.getBoundingClientRect().width < 600;
      camera.position.set((compact ? 0.65 : 2.9) + Math.sin(time * 0.64) * 0.26, 2.55, compact ? 6.6 : 6.25);
      aim.set(compact ? 0.65 : -3.05, 1.48, -8.4);
    } else {
      camera.position.set(cameraX + Math.sin(time * 90) * wobble, 4.18 + Math.cos(time * 77) * wobble, -player.z + 7.55);
      aim.set(cameraX * 0.42, 0.91, -player.z - 12.8);
    }
    camera.lookAt(aim);
    paintParticles(motion, player, run.boost > 0);
    renderer.render(scene, camera);
    if (backgroundFailed) {
      backgroundFailed = false;
      scene.background = null;
      canvas.classList.add('sky-fallback');
      renderer.render(scene, camera);
    }
  }

  new ResizeObserver(([entry]) => {
    const { width, height } = entry.contentRect;
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }).observe(canvas);

  return {
    frame, effect,
    screenPoint(player, offset = 1.55) {
      project.set(player.x, player.y + offset, -player.z).project(camera);
      return { x: 50 + project.x * 50, y: 50 - project.y * 50 };
    },
    stats: () => ({ drawCalls: renderer.info.render.calls, triangles: renderer.info.render.triangles }),
  };
}

import { BOARD, FACES, INKS } from './config.js';

const VIEW_WIDTH = 8.1;
const TRAY_Y = 0.796;
const BOARD_Y = 0.407;
const SLOT_STEP = 0.90;
const TRAVEL = 0.32;
const MATCH_DELAY = 0.44;

function surface(width, height, paint) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  paint(canvas.getContext('2d'));
  return canvas;
}

function stroke(ctx, color, width, points) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.stroke();
}

function disc(ctx, x, y, radius, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
}

function paintFace(ctx, face) {
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#a7844855';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(11, 12, 170, 220, 22);
  ctx.stroke();
  if (face.suit === 'bamboo') {
    const count = face.value;
    for (let index = 0; index < count; index++) {
      const x = index % 2 ? 124 : 68;
      const y = count === 2 ? 120 : 72 + Math.floor(index / 2) * (count === 4 ? 88 : 49);
      const color = index === count - 1 && count > 2 ? INKS.red : INKS.green;
      stroke(ctx, color, 10, [[x, y - 28], [x, y + 28]]);
      stroke(ctx, color, 5, [[x - 12, y - 23], [x + 12, y - 23]]);
      stroke(ctx, color, 5, [[x - 12, y + 22], [x + 12, y + 22]]);
      stroke(ctx, color, 4, [[x - 13, y + 3], [x, y - 4], [x + 12, y - 11]]);
    }
    return;
  }
  if (face.suit === 'circles') {
    const patterns = {
      3: [[61, 69], [96, 122], [131, 175]],
      5: [[58, 68], [134, 68], [96, 122], [58, 176], [134, 176]],
      7: [[63, 56], [97, 85], [130, 114], [59, 157], [132, 157], [59, 198], [132, 198]],
    };
    for (const [index, [x, y]] of patterns[face.value].entries()) {
      const ink = [INKS.blue, INKS.red, INKS.green][index % 3];
      const radius = face.value === 7 ? 16 : 20;
      disc(ctx, x, y, radius + 3, ink);
      disc(ctx, x, y, radius - 1, INKS.ivory);
      disc(ctx, x, y, radius - 5, ink);
      for (let tick = 0; tick < 6; tick++) {
        const angle = tick * Math.PI / 3;
        disc(ctx, x + Math.cos(angle) * (radius - 10), y + Math.sin(angle) * (radius - 10), 2.4, INKS.ivory);
      }
      disc(ctx, x, y, 3, INKS.ivory);
    }
    return;
  }
  if (face.suit === 'flower') {
    stroke(ctx, INKS.green, 6, [[72, 195], [92, 154], [96, 104], [119, 73]]);
    stroke(ctx, INKS.green, 5, [[88, 163], [57, 145], [48, 121]]);
    stroke(ctx, INKS.green, 5, [[95, 141], [123, 135], [143, 117]]);
    for (const [x, y, r] of [[115, 72, 17], [57, 119, 12], [134, 108, 10]]) {
      for (let petal = 0; petal < 5; petal++) {
        const angle = petal * Math.PI * 0.4 - Math.PI / 2;
        disc(ctx, x + Math.cos(angle) * r * 0.75, y + Math.sin(angle) * r * 0.75, r * 0.66, INKS[face.ink]);
      }
      disc(ctx, x, y, r * 0.28, '#f5c36c');
    }
    return;
  }
  if (face.value === 'white') {
    ctx.strokeStyle = INKS.blue;
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.roundRect(48, 56, 96, 132, 12);
    ctx.stroke();
    for (const x of [63, 129]) for (const y of [72, 172]) disc(ctx, x, y, 4, INKS.blue);
    return;
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (face.suit === 'characters') {
    ctx.font = '700 82px "Songti SC", "Noto Serif CJK SC", SimSun, serif';
    ctx.fillStyle = INKS.blue;
    ctx.fillText(face.value, 96, 81);
    ctx.fillStyle = INKS.red;
    ctx.fillText('萬', 96, 163);
  } else {
    ctx.font = '700 109px "Songti SC", "Noto Serif CJK SC", SimSun, serif';
    ctx.fillStyle = INKS[face.ink] ?? INKS.blue;
    ctx.fillText(face.value, 96, 122);
    if (face.suit === 'wind') {
      stroke(ctx, INKS.gold, 3, [[80, 188], [112, 188]]);
      disc(ctx, 96, 188, 5, INKS.gold);
    }
  }
}

export function createRenderer(THREE, canvas, backdropUrl, effects) {
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera();
  camera.position.set(0, -8.5, 18);
  camera.lookAt(0, 0, 0);
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
  renderer.setClearColor('#aec5a4');
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));

  const texture = (image, color = THREE.SRGBColorSpace) => {
    const map = new THREE.CanvasTexture(image);
    map.colorSpace = color;
    map.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
    return map;
  };
  const fallback = texture(surface(32, 128, ctx => {
    const gradient = ctx.createLinearGradient(0, 0, 24, 128);
    gradient.addColorStop(0, '#819d7a');
    gradient.addColorStop(0.51, '#d4d9aa');
    gradient.addColorStop(1, '#7e9b7d');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 32, 128);
  }));
  scene.background = fallback;

  const ambient = new THREE.HemisphereLight('#fff7e1', '#5c806e', 2.08);
  const light = new THREE.DirectionalLight('#fff0cd', 2.1);
  light.position.set(-4, 4, 8);
  const rim = new THREE.DirectionalLight('#e8fff1', 0.85);
  rim.position.set(5, -5, 4);
  scene.add(ambient, light, rim);

  let width = 1;
  let height = 1;
  let worldHeight = 1;
  const board = new THREE.Group();
  const tray = new THREE.Group();
  scene.add(board, tray);

  function fitBackground() {
    const image = scene.background.image;
    const ratio = (width / height) / (image.width / image.height);
    scene.background.repeat.set(Math.min(1, ratio), Math.min(1, 1 / ratio));
    scene.background.offset.set((1 - scene.background.repeat.x) / 2, (1 - scene.background.repeat.y) / 2);
  }

  new THREE.TextureLoader().load(backdropUrl, map => {
    map.colorSpace = THREE.SRGBColorSpace;
    scene.background = map;
    fitBackground();
    fallback.dispose();
  }, undefined, () => {
    // The celadon gradient remains visible if the optional artwork fails to load.
  });

  function roundedBox(w, h, depth, radius, bevel) {
    const x = -w / 2 + bevel;
    const y = -h / 2 + bevel;
    const right = -x;
    const top = -y;
    const shape = new THREE.Shape();
    shape.moveTo(x + radius, y);
    shape.lineTo(right - radius, y);
    shape.quadraticCurveTo(right, y, right, y + radius);
    shape.lineTo(right, top - radius);
    shape.quadraticCurveTo(right, top, right - radius, top);
    shape.lineTo(x + radius, top);
    shape.quadraticCurveTo(x, top, x, top - radius);
    shape.lineTo(x, y + radius);
    shape.quadraticCurveTo(x, y, x + radius, y);
    const geometry = new THREE.ExtrudeGeometry(shape, {
      depth: depth - bevel * 2, bevelEnabled: true,
      bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, curveSegments: 4,
    });
    geometry.translate(0, 0, bevel - depth / 2);
    geometry.computeVertexNormals();
    return geometry;
  }

  const material = (color, roughness, options = {}) =>
    new THREE.MeshStandardMaterial({ color, roughness, ...options });
  const ivory = material('#edddbb', 0.31);
  const jade = material(INKS.jade, 0.26);
  const seam = material('#83a86a', 0.48);
  const felt = material('#314b39', 0.91);
  const liner = material('#665133', 0.76);
  const wood = material('#914c2b', 0.39);
  const goldWood = material('#b77d4d', 0.41);

  const shadowMap = texture(surface(64, 64, ctx => {
    const gradient = ctx.createRadialGradient(32, 32, 6, 32, 32, 32);
    gradient.addColorStop(0, '#1b2b18b0');
    gradient.addColorStop(0.52, '#1b2b1855');
    gradient.addColorStop(1, '#1b2b1800');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 64, 64);
  }));
  const shadowMaterial = new THREE.MeshBasicMaterial({ map: shadowMap, transparent: true, depthWrite: false });
  const shadeGeometry = new THREE.PlaneGeometry(1, 1);

  const { tileWidth: tw, tileLength: tl, tileHeight: th } = BOARD;
  const bodyGeometry = roundedBox(tw, tl, 0.207, 0.085, 0.038);
  const heelGeometry = roundedBox(tw * 0.99, tl * 0.99, 0.14, 0.073, 0.028);
  const seamGeometry = roundedBox(tw, tl, 0.04, 0.079, 0.011);
  const frontGeometry = new THREE.PlaneGeometry(tw * 0.91, tl * 0.92);
  const faceMaterials = FACES.map(face => new THREE.MeshBasicMaterial({
    map: texture(surface(192, 244, ctx => paintFace(ctx, face))),
    transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1,
  }));
  const backMark = new THREE.MeshBasicMaterial({
    map: texture(surface(192, 244, ctx => {
      ctx.strokeStyle = '#d6dd9b95';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.roundRect(17, 18, 158, 208, 20);
      ctx.stroke();
      for (const radius of [19, 30]) {
        stroke(ctx, '#d6dd9b', 3, [[96, 122 - radius], [96 + radius, 122], [96, 122 + radius], [96 - radius, 122], [96, 122 - radius]]);
      }
      disc(ctx, 96, 122, 5, '#e6dc9a');
    })),
    transparent: true, depthWrite: false,
  });

  function mesh(parent, geometry, finish, x = 0, y = 0, z = 0) {
    const item = new THREE.Mesh(geometry, finish);
    item.position.set(x, y, z);
    parent.add(item);
    return item;
  }

  function makeTray() {
    const shadow = mesh(tray, shadeGeometry, shadowMaterial, 0, -0.09);
    shadow.scale.set(8.1, 2.45, 1);
    mesh(tray, roundedBox(7.06, 1.56, 0.29, 0.21, 0.07), wood, 0, 0, 0.15);
    mesh(tray, roundedBox(7.01, 1.51, 0.13, 0.19, 0.042), goldWood, 0, 0, 0.31);
    mesh(tray, roundedBox(6.69, 1.23, 0.065, 0.14, 0.02), liner, 0, 0, 0.372);
    const well = roundedBox(0.82, 1.06, 0.064, 0.092, 0.027);
    for (let slot = 0; slot < BOARD.traySize; slot++) {
      const x = (slot - 3) * SLOT_STEP;
      mesh(tray, well, felt, x, 0, 0.414);
      const pin = mesh(tray, new THREE.CircleGeometry(0.024, 12), goldWood, x, 0, 0.451);
      pin.rotation.z = Math.PI / 4;
    }
  }
  makeTray();

  const entities = new Map();
  const pileShadows = [];
  const transit = new THREE.Group();
  scene.add(transit);
  let elapsed = 0;
  let shake = 0;
  let lock = 0;
  let pendingBursts = [];
  let generation = 0;
  let keyboardTile = null;
  const delta = new THREE.Vector3();
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function makeTile(tile) {
    const group = new THREE.Group();
    const heel = mesh(group, heelGeometry, jade, 0, 0, -0.1);
    mesh(group, seamGeometry, seam, 0, 0, -0.043);
    mesh(group, bodyGeometry, ivory, 0, 0, 0.065);
    const face = mesh(group, frontGeometry, faceMaterials[tile.kind], 0, 0, 0.171);
    const back = mesh(group, frontGeometry, backMark, 0, 0, -0.171);
    back.rotation.y = Math.PI;
    const halo = mesh(group, new THREE.RingGeometry(0.63, 0.67, 44),
      new THREE.MeshBasicMaterial({ color: '#ffd580', transparent: true, opacity: 0, depthWrite: false }), 0, 0, 0.177);
    halo.scale.y = 1.17;
    group.userData.tileId = tile.id;
    heel.userData.pickable = true;
    group.children[2].userData.pickable = true;
    transit.add(group);
    return {
      group, face, halo, pose: new THREE.Vector3(), from: new THREE.Vector3(), target: new THREE.Vector3(),
      velocity: new THREE.Vector3(), spin: tile.angle, flip: tile.hidden ? Math.PI : 0,
      roll: 0, pitch: 0, flight: null, exit: null, zone: 'board', exposed: false,
    };
  }

  function trayPose(slot) {
    return new THREE.Vector3((slot - 3) * SLOT_STEP, tray.position.y, 0.577);
  }

  function move(entity, target, zone, animate) {
    if (entity.zone === zone && entity.target.distanceToSquared(target) < 0.0001) return;
    const changesZone = entity.zone !== zone;
    entity.zone = zone;
    entity.target.copy(target);
    if (animate && changesZone) {
      entity.from.copy(entity.pose);
      entity.flight = elapsed;
      entity.velocity.set(0, 0, 0);
    }
  }

  function discard(id, entity) {
    entity.halo.material.dispose();
    transit.remove(entity.group);
    entities.delete(id);
  }

  function sync(game, event) {
    const viewTilt = Math.cos(Math.atan2(8.5, 18));
    const trayAnchor = game.phase === 'title' ? 0.673 : TRAY_Y;
    tray.position.y = (0.5 - trayAnchor) * worldHeight / viewTilt - 0.2;
    if (event.type === 'undo') pendingBursts = [];
    if (event.type === 'deal') {
      keyboardTile = null;
      generation++;
      for (const [id, entity] of entities) discard(id, entity);
      for (const shadow of pileShadows) board.remove(shadow);
      pileShadows.length = 0;
      pendingBursts = [];
      lock = 0;
    }

    const active = new Set();
    const hints = new Set(game.hinted);
    for (const [pileIndex, pile] of game.piles.entries()) {
      if (!pileShadows[pileIndex]) pileShadows[pileIndex] = mesh(board, shadeGeometry, shadowMaterial);
      const shadow = pileShadows[pileIndex];
      shadow.visible = pile.tiles.length > 0;
      shadow.position.set(pile.x + 0.07, pile.y - 0.12, 0.012);
      shadow.scale.set(1.64, 1.68, 1);
      for (const [layer, tile] of pile.tiles.entries()) {
        active.add(tile.id);
        const target = new THREE.Vector3(
          pile.x + tile.drift + layer * 0.045,
          board.position.y + pile.y + (layer % 2 ? 0.065 : -0.015),
          th / 2 + layer * (th + 0.013),
        );
        let entity = entities.get(tile.id);
        if (!entity) {
          entity = makeTile(tile);
          entities.set(tile.id, entity);
          entity.target.copy(target);
          entity.pose.copy(target);
          if (!reduced) entity.pose.z += 0.65 + (tile.id % 5) * 0.15;
          entity.roll = tile.drift * 7;
          entity.pitch = tile.angle * 1.5;
        }
        entity.exposed = layer === pile.tiles.length - 1;
        entity.hinted = hints.has(tile.id);
        entity.exit = null;
        entity.face.material = faceMaterials[tile.kind];
        entity.flip = tile.hidden ? Math.PI : 0;
        entity.restPitch = tile.drift * 0.43;
        entity.restRoll = tile.angle * 0.22;
        entity.spin = tile.angle + Math.sin(tile.id + game.shuffleCount * 2) * (game.shuffleCount ? 0.14 : 0.04);
        entity.scale = 1;
        move(entity, target, 'board', event.type !== 'layout');
        if (event.type === 'shuffle' && !reduced) {
          entity.velocity.set(tile.drift * 12, Math.cos(tile.id) * 0.86, 4.2 + layer);
          entity.roll += 0.68 * Math.cos(tile.id);
          entity.pitch += 0.43;
        }
        if (event.type === 'pick' || event.type === 'match') {
          const removed = entities.get(event.id);
          if (removed && removed.target.distanceToSquared(target) < 2.2 && !reduced) {
            entity.velocity.z += 0.67;
            entity.roll += Math.sin(tile.id + 1) * 0.13;
          }
        }
      }
    }

    const matched = event.type === 'match';
    const removed = matched || event.type === 'clear' ? new Set(event.ids) : new Set();
    for (const [slot, tile] of game.tray.entries()) {
      active.add(tile.id);
      const entity = entities.get(tile.id) ?? makeTile(tile);
      entities.set(tile.id, entity);
      entity.exposed = false;
      entity.hinted = false;
      entity.exit = null;
      if (!matched || event.type === 'layout') entity.holdUntil = 0;
      entity.flip = 0;
      entity.spin = 0;
      entity.restPitch = entity.restRoll = 0;
      entity.scale = 0.8;
      const target = trayPose(slot);
      if (matched && entity.zone === 'tray') {
        entity.holdUntil = elapsed + MATCH_DELAY;
        entity.heldTarget = target;
      } else {
        move(entity, target, 'tray', event.type !== 'layout');
      }
    }

    for (const [id, entity] of entities) {
      if (active.has(id)) continue;
      entity.exposed = false;
      entity.hinted = false;
      if (event.type === 'layout' || entity.exit !== null) continue;
      if (!removed.has(id)) {
        discard(id, entity);
        continue;
      }
      if (matched && id === event.id) {
        entity.scale = 0.8;
        entity.spin = 0;
        entity.flip = 0;
        move(entity, trayPose(event.slot), 'tray', true);
      }
      const at = elapsed + (matched ? MATCH_DELAY : 0.08);
      entity.exit = at;
      pendingBursts.push({ at, position: entity.target.clone(), generation });
    }

    if (event.type !== 'layout') {
      const delay = { pick: 0.15, match: MATCH_DELAY + 0.13, clear: 0.2, shuffle: 0.37, deal: 0.3 };
      lock = elapsed + (reduced ? 0 : (delay[event.type] ?? 0));
    }
  }

  const particleCount = 108;
  const particles = Array.from({ length: particleCount }, () => ({
    position: new THREE.Vector3(), velocity: new THREE.Vector3(), life: 0, maxLife: 1,
  }));
  const positions = new Float32Array(particleCount * 3);
  const colors = new Float32Array(particleCount * 3);
  const sparkGeometry = new THREE.BufferGeometry();
  sparkGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  sparkGeometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const sparkMap = texture(surface(48, 48, ctx => {
    const gradient = ctx.createRadialGradient(24, 24, 1, 24, 24, 23);
    gradient.addColorStop(0, 'white');
    gradient.addColorStop(0.23, '#fff0bd');
    gradient.addColorStop(0.6, '#ffc05177');
    gradient.addColorStop(1, '#ffa22c00');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 48, 48);
  }));
  const sparks = new THREE.Points(sparkGeometry, new THREE.PointsMaterial({
    map: sparkMap, size: 0.19, vertexColors: true, transparent: true,
    blending: THREE.AdditiveBlending, depthWrite: false,
  }));
  sparks.frustumCulled = false;
  scene.add(sparks);

  function burst(position) {
    if (reduced) return;
    for (const particle of particles.filter(particle => particle.life <= 0).slice(0, 16)) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 0.8 + Math.random() * 2.4;
      particle.position.copy(position);
      particle.velocity.set(Math.cos(angle) * speed, Math.sin(angle) * speed, 1.4 + Math.random() * 2.6);
      particle.life = particle.maxLife = 0.36 + Math.random() * 0.39;
    }
  }

  function popup(position, text) {
    const point = position.clone().project(camera);
    const item = document.createElement('span');
    item.className = 'score-pop';
    item.textContent = text;
    item.style.left = `${(point.x + 1) * 50}%`;
    item.style.top = `${(1 - point.y) * 50}%`;
    effects.append(item);
    item.addEventListener('animationend', () => item.remove(), { once: true });
    window.setTimeout(() => item.remove(), 1100);
  }

  function resize(game) {
    const bounds = canvas.getBoundingClientRect();
    width = Math.max(1, bounds.width);
    height = Math.max(1, bounds.height);
    worldHeight = VIEW_WIDTH * height / width;
    camera.left = -VIEW_WIDTH / 2;
    camera.right = VIEW_WIDTH / 2;
    camera.top = worldHeight / 2;
    camera.bottom = -worldHeight / 2;
    camera.near = 0.1;
    camera.far = 70;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    const verticalScale = Math.cos(Math.atan2(8.5, 18));
    board.position.y = (0.5 - BOARD_Y) * worldHeight / verticalScale - 0.43;
    fitBackground();
    sync(game, { type: 'layout' });
  }

  function update(dt, game) {
    const advancing = game.phase !== 'paused';
    if (advancing) elapsed += dt;
    else dt = 0;
    const due = pendingBursts.filter(burst => burst.at <= elapsed && burst.generation === generation);
    pendingBursts = pendingBursts.filter(burst => burst.at > elapsed);
    if (due.length) {
      for (const hit of due) burst(hit.position);
      const center = due.reduce((sum, hit) => sum.add(hit.position), new THREE.Vector3()).divideScalar(due.length);
      popup(center, `+${BOARD.matchScore}`);
      shake = reduced ? 0 : 0.15;
    }

    for (const [id, entity] of entities) {
      if (entity.holdUntil && elapsed >= entity.holdUntil) {
        entity.target.copy(entity.heldTarget);
        entity.holdUntil = 0;
      }
      if (entity.exit !== null && elapsed - entity.exit > 0.21) {
        discard(id, entity);
        continue;
      }
      if (reduced) entity.pose.copy(entity.target);
      else if (entity.flight !== null) {
        const time = Math.min(1, (elapsed - entity.flight) / TRAVEL);
        const progress = time * time * (3 - 2 * time);
        entity.pose.lerpVectors(entity.from, entity.target, progress);
        entity.pose.z += Math.sin(Math.PI * progress) * 1.3;
        entity.pitch = -Math.sin(Math.PI * progress) * 0.33;
        if (time === 1) entity.flight = null;
      } else if (dt > 0) {
        const damping = Math.exp(-dt * 11);
        entity.velocity.addScaledVector(delta.subVectors(entity.target, entity.pose), dt * 125);
        entity.velocity.multiplyScalar(damping);
        entity.pose.addScaledVector(entity.velocity, dt);
        if (entity.zone === 'board' && entity.pose.z < entity.target.z - 0.015) {
          entity.pose.z = entity.target.z - 0.015;
          entity.velocity.z = Math.abs(entity.velocity.z) * 0.34;
        }
        entity.pitch *= Math.exp(-dt * 9);
      }
      const settle = reduced ? 1 : 1 - Math.exp(-dt * 16);
      entity.roll *= 1 - settle;
      const bob = game.phase === 'title' && entity.exposed && !reduced ? Math.sin(elapsed * 1.8 + id) * 0.037 : 0;
      const group = entity.group;
      group.position.copy(entity.pose);
      group.position.z += bob;
      group.rotation.x += (entity.flip + entity.pitch + (entity.restPitch ?? 0) - group.rotation.x) * settle;
      group.rotation.y = entity.roll + (entity.restRoll ?? 0);
      group.rotation.z += (entity.spin - group.rotation.z) * settle;
      const vanish = entity.exit === null ? 1 : Math.max(0.02, 1 - Math.max(0, elapsed - entity.exit) / 0.21);
      const scale = group.scale.x + (entity.scale - group.scale.x) * settle;
      group.scale.setScalar(scale);
      if (vanish < 1) group.scale.multiplyScalar(vanish);
      const highlighted = entity.hinted || keyboardTile === id;
      entity.halo.material.opacity = highlighted ? 0.65 + Math.sin(elapsed * 7) * 0.27 : 0;
      entity.halo.visible = highlighted;
      entity.halo.position.z = entity.flip ? -0.178 : 0.177;
      entity.halo.rotation.y = entity.flip;
    }

    for (const [index, particle] of particles.entries()) {
      particle.life -= dt;
      const base = index * 3;
      if (particle.life > 0) {
        particle.velocity.z -= 8 * dt;
        particle.position.addScaledVector(particle.velocity, dt);
        particle.position.toArray(positions, base);
        const fade = particle.life / particle.maxLife;
        colors.set([fade, fade * 0.71, fade * 0.27], base);
      } else {
        positions[base + 2] = -100;
        colors.fill(0, base, base + 3);
      }
    }
    sparkGeometry.attributes.position.needsUpdate = true;
    sparkGeometry.attributes.color.needsUpdate = true;
    shake = Math.max(0, shake - dt * 0.85);
    scene.position.x = Math.sin(elapsed * 170) * shake * 0.16;
    renderer.render(scene, camera);
  }

  const ray = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  function pick(clientX, clientY) {
    if (elapsed < lock) return null;
    const bounds = canvas.getBoundingClientRect();
    pointer.set((clientX - bounds.left) / bounds.width * 2 - 1, -(clientY - bounds.top) / bounds.height * 2 + 1);
    ray.setFromCamera(pointer, camera);
    const tiles = [...entities.values()].filter(entity => entity.zone === 'board' && entity.exit === null);
    const hit = ray.intersectObjects(tiles.map(entity => entity.group), true)
      .find(entry => entry.object.userData.pickable);
    if (!hit) return null;
    const id = hit.object.parent.userData.tileId;
    return entities.get(id)?.exposed ? id : null;
  }

  return { sync, resize, update, pick, focus: id => { keyboardTile = id; } };
}

import * as THREE from '../vendor/three.module.min.js';
import { FACES, LEVELS, PALETTE, TRAY_SIZE } from './config.js';
import { isAvailable, randomSource } from './game.js';

const WIDTH = 390;
const SLOT_STEP = 47;
const TRAY_CENTER = 0.80;
const TILE_STEP = [51, 63];

function texture(width, height, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext('2d'), width, height);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

function rect(ctx, x, y, w, h, radius, fill, stroke, weight = 1) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.lineWidth = weight; ctx.strokeStyle = stroke; ctx.stroke(); }
}

function gradient(ctx, x, y, endX, endY, stops) {
  const fill = ctx.createLinearGradient(x, y, endX, endY);
  stops.forEach(([offset, color]) => fill.addColorStop(offset, color));
  return fill;
}

function faceTexture(face) {
  return texture(144, 180, (ctx, w, h) => {
    const { color, glyph, pips, bamboo } = face;
    const cx = w / 2;
    const cy = h / 2;
    rect(ctx, 5, 5, w - 10, h - 10, 20, null, '#b38a4961', 2);
    const gloss = gradient(ctx, 0, 8, w * .25, 52, [[0, '#ffffffd4'], [.52, '#ffffff45'], [1, '#ffffff00']]);
    rect(ctx, 10, 9, w - 20, 41, [16, 16, 8, 8], gloss);
    ctx.fillStyle = color;
    if (glyph) {
      ctx.font = '900 92px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.shadowColor = '#51321c3d';
      ctx.shadowOffsetY = 3;
      ctx.fillText(glyph, cx, cy + 5);
    } else if (pips) {
      const points = pips === 1 ? [[0, 0]] : [[-26, -37], [26, -37], [-26, 37], [26, 37]];
      if (pips === 5) points.push([0, 0]);
      if (pips === 6) points.push([-26, 0], [26, 0]);
      const radius = pips === 1 ? 34 : 16;
      points.forEach(([x, y], index) => {
        ctx.save();
        ctx.translate(cx + x, cy + y);
        ctx.fillStyle = index === 4 && pips === 5 ? PALETTE.ruby : color;
        ctx.beginPath(); ctx.arc(0, 0, radius, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#fff1cc';
        ctx.lineWidth = pips === 1 ? 4 : 2;
        ctx.beginPath(); ctx.arc(0, 0, radius * .61, 0, Math.PI * 2); ctx.stroke();
        ctx.beginPath(); ctx.arc(0, 0, radius * .16, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      });
    } else if (bamboo) {
      for (let i = 0; i < bamboo; i++) {
        const x = cx + (i - (bamboo - 1) / 2) * 31;
        const y = i === 1 && bamboo === 3 ? 41 : 54;
        rect(ctx, x - 3, y, 6, 76, 3, color);
        for (let j = 0; j < 3; j++) rect(ctx, x - 9, y + 3 + 31 * j, 18, 11, 5, i === 1 ? '#2a8764' : color);
      }
    } else {
      rect(ctx, 35, 43, 74, 94, 8, null, color, 7);
      rect(ctx, 45, 53, 54, 74, 5, null, color, 2);
      for (const x of [42, 102]) for (const y of [50, 130]) rect(ctx, x - 5, y - 5, 10, 10, 2, color);
    }
  });
}

function shadowTexture() {
  return texture(64, 64, (ctx, w, h) => {
    const shade = ctx.createRadialGradient(w / 2, h / 2, 4, w / 2, h / 2, w / 2);
    shade.addColorStop(0, '#091e15ae');
    shade.addColorStop(.55, '#091e156e');
    shade.addColorStop(1, '#091e1500');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, w, h);
  });
}

function boardTexture() {
  return texture(752, 856, (ctx, w, h) => {
    const lacquer = gradient(ctx, 20, 25, w, h, [[0, '#53785a'], [.43, '#294b3a'], [1, '#10392e']]);
    const felt = gradient(ctx, 24, 20, w, h, [[0, '#388767'], [.48, '#20614c'], [1, '#124438']]);
    ctx.shadowColor = '#172d1e92';
    ctx.shadowBlur = 27;
    ctx.shadowOffsetY = 19;
    rect(ctx, 26, 24, w - 52, h - 48, 49, '#122c23');
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    rect(ctx, 27, 16, w - 54, h - 60, 45, lacquer, '#153b30', 4);
    rect(ctx, 35, 24, w - 70, h - 76, 40, null, '#e1be78', 3);
    rect(ctx, 44, 34, w - 88, h - 96, 32, felt, '#142f26', 4);
    ctx.save();
    ctx.clip();
    ctx.strokeStyle = '#a8c49b26';
    ctx.lineWidth = 1.5;
    for (let row = 0; row < 20; row++) {
      for (let col = -1; col < 16; col++) {
        const x = col * 57 + (row % 2) * 28.5;
        const y = row * 43 + 16;
        for (const size of [11, 19, 27]) {
          ctx.beginPath();
          ctx.arc(x, y, size, Math.PI, 0);
          ctx.stroke();
        }
      }
    }
    const light = ctx.createRadialGradient(w * .36, h * .31, 8, w * .36, h * .31, 460);
    light.addColorStop(0, '#b9d49446');
    light.addColorStop(1, '#b9d49400');
    ctx.fillStyle = light;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
    ctx.fillStyle = '#f7d997';
    for (const x of [48, w - 48]) for (const y of [42, h - 67]) {
      ctx.save();
      ctx.translate(x, y); ctx.rotate(Math.PI / 4);
      ctx.fillRect(-5, -5, 10, 10);
      ctx.restore();
    }
  });
}

function trayTexture() {
  return texture(708, 157, (ctx, w, h) => {
    ctx.shadowColor = '#172d1ea0';
    ctx.shadowBlur = 15;
    ctx.shadowOffsetY = 9;
    rect(ctx, 8, 6, w - 16, h - 22, 25, '#193f32');
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    const rim = gradient(ctx, 0, 0, 0, h, [[0, '#466f51'], [.28, '#2d5e48'], [1, '#15372f']]);
    rect(ctx, 8, 3, w - 16, h - 25, 24, rim, '#bc9d5a', 3);
    for (let i = 0; i < TRAY_SIZE; i++) {
      const x = w / 2 + (i - (TRAY_SIZE - 1) / 2) * SLOT_STEP * 2;
      rect(ctx, x - 40, 16, 80, 108, 13, '#14382d', '#62866b', 2);
      ctx.fillStyle = '#86a57d64';
      ctx.beginPath(); ctx.arc(x, 70, 3, 0, Math.PI * 2); ctx.fill();
    }
  });
}

function tileGeometry(width, height, depth, bevel) {
  const x = width / 2;
  const y = height / 2;
  const r = 5;
  const shape = new THREE.Shape();
  shape.moveTo(-x + r, -y);
  shape.lineTo(x - r, -y); shape.quadraticCurveTo(x, -y, x, -y + r);
  shape.lineTo(x, y - r); shape.quadraticCurveTo(x, y, x - r, y);
  shape.lineTo(-x + r, y); shape.quadraticCurveTo(-x, y, -x, y - r);
  shape.lineTo(-x, -y + r); shape.quadraticCurveTo(-x, -y, -x + r, -y);
  return new THREE.ExtrudeGeometry(shape, {
    depth, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 4
  });
}

function plate(map) {
  return new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({
    map, transparent: true, depthWrite: false
  }));
}

export function createRenderer(canvas, popupLayer) {
  const gl = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
  gl.setClearColor('#dfe7cc');
  gl.outputColorSpace = THREE.SRGBColorSpace;
  gl.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-195, 195, 400, -400, 1, 1600);
  camera.position.z = 800;
  const background = new THREE.TextureLoader().load('./assets/bg.jpg');
  background.colorSpace = THREE.SRGBColorSpace;
  scene.background = background;

  const warmLight = new THREE.DirectionalLight('#fff0d4', 2.2);
  warmLight.position.set(-150, 220, 380);
  const rimLight = new THREE.DirectionalLight('#e0ffec', 1.05);
  rimLight.position.set(100, -150, 50);
  scene.add(new THREE.HemisphereLight('#ffffee', '#926f4b', 2), warmLight, rimLight);

  const world = new THREE.Group();
  scene.add(world);
  const boardMat = plate(boardTexture());
  const trayMat = plate(trayTexture());
  boardMat.renderOrder = -20;
  trayMat.renderOrder = -20;
  world.add(boardMat, trayMat);
  const baseGeometry = tileGeometry(43, 53, 6, 2);
  const edgeGeometry = tileGeometry(43, 53, 3, 1.5);
  const capGeometry = tileGeometry(42, 52, 4.5, 2);
  const labelGeometry = new THREE.PlaneGeometry(44, 55);
  const shadowMap = shadowTexture();
  const shadowGeometry = new THREE.PlaneGeometry(69, 79);
  const jadeMaterial = new THREE.MeshPhongMaterial({ color: PALETTE.jade, shininess: 52, specular: '#84d99c' });
  const edgeMaterial = new THREE.MeshPhongMaterial({ color: PALETTE.edge, shininess: 72 });
  const capMaterial = new THREE.MeshPhongMaterial({ color: PALETTE.ivory, shininess: 88, specular: '#fff7dc' });
  const shadedCap = new THREE.MeshPhongMaterial({ color: '#a5ac91', shininess: 22 });
  const shadedBase = new THREE.MeshPhongMaterial({ color: PALETTE.darkJade, shininess: 32 });
  const maps = FACES.map(faceTexture);
  const shinyFaces = maps.map(map => new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false }));
  const shadedFaces = maps.map(map => new THREE.MeshBasicMaterial({ map, transparent: true, color: '#a1ab9c', depthWrite: false }));

  const highlight = plate(texture(96, 120, (ctx, w, h) => {
    rect(ctx, 4, 4, w - 8, h - 8, 16, '#f9d58442', '#ffe1a0', 5);
  }));
  highlight.visible = false;
  world.add(highlight);
  const entries = new Map();
  const pending = [];
  const sparks = [];
  const sparkGeometry = new THREE.CircleGeometry(1, 4);
  const random = randomSource(2531);
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const ray = new THREE.Raycaster();
  const cursor = new THREE.Vector2();
  const interactive = [];
  let height = 800;
  let boardCenter = 0;
  let boardScale = 1;
  let trayCenter = 0;
  let game;
  let focusId = null;
  let clock = 0;
  let shake = 0;
  let repaint = true;

  function makeTile(tile) {
    const root = new THREE.Group();
    const shadow = new THREE.Mesh(shadowGeometry, new THREE.MeshBasicMaterial({
      map: shadowMap, transparent: true, opacity: .7, depthWrite: false
    }));
    shadow.position.set(2, -8, -3);
    shadow.renderOrder = -10;
    const body = new THREE.Group();
    const base = new THREE.Mesh(baseGeometry, jadeMaterial);
    const edge = new THREE.Mesh(edgeGeometry, edgeMaterial);
    edge.position.z = 6;
    const cap = new THREE.Mesh(capGeometry, capMaterial);
    cap.position.z = 9;
    cap.userData.tileId = tile.id;
    const face = new THREE.Mesh(labelGeometry, shinyFaces[tile.kind]);
    face.position.z = 15.56;
    body.add(base, edge, cap, face);
    root.add(shadow, body);
    world.add(root);
    const entry = { root, body, base, cap, face, shadow, target: new THREE.Vector3(), scale: 1, tile };
    entries.set(tile.id, entry);
    return entry;
  }

  function remove(entry) {
    world.remove(entry.root);
    entry.shadow.material.dispose();
    entries.delete(entry.tile.id);
  }

  const showcase = [
    [-122, -35, 1, -.24, .93], [-90, -71, 10, -.16, .94], [-52, -86, 4, -.1, .96],
    [-9, -95, 7, .04, .94], [36, -85, 3, -.02, .94], [77, -74, 11, .13, .94],
    [121, -46, 8, .28, .92], [-98, 24, 2, .22, .9], [97, 27, 6, -.18, .95],
    [-67, -4, 1, -.25, 1.46], [65, -2, 2, .24, 1.49], [0, 30, 0, -.06, 1.79]
  ].map(([x, y, kind, angle, scale], index) => ({ id: -index - 1, x, y, kind, angle, scale }));

  function trayX(slot) { return (slot - (TRAY_SIZE - 1) / 2) * SLOT_STEP; }

  function layout() {
    if (!game) return;
    const ready = game.phase === 'ready';
    boardCenter = height * (ready ? -.033 : .023);
    const boardHeight = Math.min(ready ? 380 : 445, height * (ready ? .39 : .49));
    const rows = LEVELS[game.level].layers[0].length;
    const columns = LEVELS[game.level].layers[0][0].length;
    boardScale = Math.min(1.24, 326 / (columns * TILE_STEP[0] + 12),
      (boardHeight - 44) / (rows * TILE_STEP[1] + 14));
    trayCenter = height * (.5 - TRAY_CENTER);
    boardMat.position.set(0, boardCenter, -8);
    boardMat.scale.set(390, boardHeight, 1);
    trayMat.visible = !ready;
    trayMat.position.set(0, trayCenter - 4, -6);
    trayMat.scale.set(354, 78.5, 1);
    interactive.length = 0;

    (ready ? showcase : game.board).forEach((tile, index) => {
      const entry = entries.get(tile.id) || makeTile(tile);
      const available = ready || isAvailable(tile, game.board);
      entry.base.material = available ? jadeMaterial : shadedBase;
      entry.cap.material = available ? capMaterial : shadedCap;
      entry.face.material = (available ? shinyFaces : shadedFaces)[tile.kind];
      entry.slot = null;
      entry.showcase = ready;
      entry.face.renderOrder = ready ? index : tile.layer * 2;
      const scale = ready ? Math.min(1, boardHeight / 295) : boardScale;
      const x = ready ? tile.x * scale : tile.x * TILE_STEP[0] * scale;
      const y = ready ? (tile.y + 16) * scale : (-tile.y * TILE_STEP[1] + tile.layer * 2) * scale;
      entry.target.set(x, boardCenter + y, ready ? index * 8 : tile.layer * 20);
      entry.scale = ready ? tile.scale * scale : scale;
      entry.body.rotation.set(-.31, 0, ready ? tile.angle : 0);
      entry.shadow.material.opacity = available ? .76 : .45;
      interactive.push(entry.cap);
    });

    if (!ready) game.tray.forEach((tile, slot) => {
      const entry = entries.get(tile.id) || makeTile(tile);
      entry.slot = slot;
      entry.target.set(trayX(slot), trayCenter + 1, 103);
      entry.scale = .72;
      entry.face.renderOrder = 16;
      entry.body.rotation.z = 0;
    });
  }

  function resize() {
    const { clientWidth: w, clientHeight: h } = canvas;
    if (!w || !h) return;
    height = h * WIDTH / w;
    camera.top = height / 2;
    camera.bottom = -height / 2;
    camera.updateProjectionMatrix();
    gl.setSize(w, h, false);
    layout();
    repaint = true;
  }

  function burst(x, y, combo) {
    shake = reducedMotion ? 0 : Math.min(6, 2 + combo);
    for (let i = 0; i < (reducedMotion ? 10 : 27); i++) {
      const angle = random() * Math.PI * 2;
      const speed = 74 + random() * 166;
      const life = .3 + random() * .42;
      const material = new THREE.MeshBasicMaterial({
        color: [PALETTE.gold, '#fff6c7', '#9de7af', '#eba164'][i % 4],
        transparent: true, depthWrite: false
      });
      const mesh = new THREE.Mesh(sparkGeometry, material);
      mesh.position.set(x, y, 185);
      mesh.renderOrder = 30;
      const size = 1.3 + random() * 3.4;
      world.add(mesh);
      sparks.push({ mesh, life, duration: life, size, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed + 32 });
    }
  }

  function matchPopup(meld) {
    const x = meld.slots.reduce((sum, slot) => sum + trayX(slot), 0) / 3;
    burst(x, trayCenter + 13, meld.combo);
    const popup = document.createElement('div');
    popup.className = 'popup';
    popup.style.left = `${50 + x / WIDTH * 100}%`;
    popup.style.top = '74%';
    const detail = document.createElement('small');
    detail.textContent = meld.combo > 1 ? `${meld.combo}× chain` : 'Meld!';
    popup.append(`+${meld.points}`, detail);
    popupLayer.append(popup);
    popup.addEventListener('animationend', () => popup.remove(), { once: true });
  }

  function sync(state, event) {
    game = state;
    if (event?.type === 'reset') {
      for (const entry of entries.values()) remove(entry);
      for (const { mesh } of sparks) { world.remove(mesh); mesh.material.dispose(); }
      sparks.length = 0;
      pending.length = 0;
      popupLayer.replaceChildren();
      focusId = null;
      shake = 0;
    }
    layout();
    if (event?.type === 'reset') for (const entry of entries.values()) {
      entry.root.position.copy(entry.target);
      entry.root.scale.setScalar(entry.scale);
    }
    if (event?.type === 'blocked') {
      const entry = entries.get(event.tile.id);
      if (entry) entry.blockedUntil = clock + .24;
    }
    if (event?.type === 'match') {
      event.matched.forEach((tile, i) => {
        const entry = entries.get(tile.id);
        entry.slot = event.slots[i];
        entry.target.set(trayX(entry.slot), trayCenter + 1, 106);
        entry.scale = .72;
        entry.face.renderOrder = 18;
        entry.popping = true;
      });
      pending.push({ ...event, at: clock + (reducedMotion ? .04 : .22) });
    }
    if (event?.type === 'shuffle') {
      for (const tile of state.board) entries.get(tile.id).shufflingUntil = clock + .36;
      burst(0, boardCenter, 0);
    }
    repaint = true;
  }

  function draw(dt) {
    if (!game) return;
    const animationActive = entries.size && game.phase === 'ready' && !reducedMotion;
    if (!repaint && !animationActive && game.phase === 'paused') return;
    if (game.phase !== 'paused') clock += dt;
    const k = reducedMotion ? 1 : 1 - Math.exp(-20 * dt);
    const shift = game.phase === 'paused' ? 0 : dt;
    for (const entry of entries.values()) {
      const { root, body, shadow, target, tile } = entry;
      if (entry.popping) target.y = trayCenter + 1;
      root.position.lerp(target, k);
      let bob = 0;
      if (entry.showcase && animationActive && tile.id <= -10) {
        bob = Math.sin(clock * 2 + tile.id) * 5;
        body.rotation.z = tile.angle + Math.sin(clock * 1.6 + tile.id) * .045;
      }
      if (!reducedMotion && entry.blockedUntil > clock) body.position.x = Math.sin(clock * 87) * 2.5;
      else body.position.x = 0;
      body.position.y = bob;
      if (!reducedMotion && entry.shufflingUntil > clock) {
        body.rotation.y = Math.sin((entry.shufflingUntil - clock) / .36 * Math.PI) * 1.18;
      } else body.rotation.y = 0;
      const scale = root.scale.x + (entry.scale - root.scale.x) * k;
      root.scale.setScalar(scale);
      shadow.position.y = -8 - bob * .4;
    }

    while (pending.length && pending[0].at <= clock) {
      const meld = pending.shift();
      meld.matched.forEach(tile => remove(entries.get(tile.id)));
      matchPopup(meld);
    }
    for (let i = sparks.length - 1; i >= 0; i--) {
      const spark = sparks[i];
      const { mesh } = spark;
      spark.life -= shift;
      if (spark.life <= 0) {
        world.remove(mesh);
        mesh.material.dispose();
        sparks.splice(i, 1);
        continue;
      }
      mesh.position.x += spark.vx * shift;
      mesh.position.y += spark.vy * shift;
      spark.vy -= 290 * shift;
      mesh.rotation.z += shift * 3;
      mesh.scale.setScalar(spark.size * (.35 + .65 * spark.life / spark.duration));
      mesh.material.opacity = spark.life / spark.duration;
    }
    const selected = entries.get(focusId);
    highlight.visible = game.phase === 'playing' && !!selected && selected.slot === null;
    if (highlight.visible) {
      highlight.position.copy(selected.root.position);
      highlight.position.z -= 1;
      highlight.scale.set(59 * selected.scale, 71 * selected.scale, 1);
    }
    shake *= Math.exp(-12 * shift);
    world.position.set(Math.sin(clock * 80) * shake, Math.cos(clock * 92) * shake * .45, 0);
    gl.render(scene, camera);
    repaint = false;
  }

  function pick(clientX, clientY) {
    const bounds = canvas.getBoundingClientRect();
    cursor.set((clientX - bounds.left) / bounds.width * 2 - 1, 1 - (clientY - bounds.top) / bounds.height * 2);
    ray.setFromCamera(cursor, camera);
    return ray.intersectObjects(interactive, false)[0]?.object.userData.tileId;
  }

  resize();
  return { resize, sync, draw, pick, focus: id => { focusId = id; repaint = true; } };
}

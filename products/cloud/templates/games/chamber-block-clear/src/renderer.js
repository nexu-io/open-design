import * as THREE from '../vendor/three.module.min.js';
import { DIRECTIONS, PALETTE } from './config.js';

const HALF_TURN = Math.PI / 2;
const BOARD_SURFACE = 0.11;
const JEWEL_TOP = 0.58;
const FRAME = { dark: 0x162338, steel: 0x344961, ridge: 0x778da1, gold: 0xa58459 };
const motionReduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

function slab(width, depth, height, radius, bevel = 0.02) {
  const x = width / 2 - bevel;
  const z = depth / 2 - bevel;
  const r = Math.min(radius, x, z);
  const shape = new THREE.Shape();
  shape.moveTo(-x + r, -z);
  shape.lineTo(x - r, -z);
  shape.quadraticCurveTo(x, -z, x, -z + r);
  shape.lineTo(x, z - r);
  shape.quadraticCurveTo(x, z, x - r, z);
  shape.lineTo(-x + r, z);
  shape.quadraticCurveTo(-x, z, -x, z - r);
  shape.lineTo(-x, -z + r);
  shape.quadraticCurveTo(-x, -z, -x + r, -z);
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: height - 2 * bevel, curveSegments: 3, bevelSegments: 2,
    bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel,
  });
  geometry.rotateX(-HALF_TURN);
  geometry.translate(0, bevel, 0);
  return geometry;
}

function material(color, roughness, metalness = 0, extra = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });
}

function texture(size, paint) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  paint(canvas.getContext('2d'), size);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return map;
}

function markTexture(mark) {
  return texture(128, (ctx) => {
    ctx.translate(64, 64);
    ctx.beginPath();
    if (mark === 'ring') ctx.arc(0, 0, 26, 0, Math.PI * 2);
    else if (mark === 'cross') {
      ctx.moveTo(-24, 0); ctx.lineTo(24, 0);
      ctx.moveTo(0, -24); ctx.lineTo(0, 24);
    } else {
      const points = { diamond: 4, triangle: 3, square: 4, hex: 6 }[mark];
      const offset = mark === 'square' ? Math.PI / 4 : 0;
      for (let i = 0; i < points; i++) {
        const angle = i / points * Math.PI * 2 - HALF_TURN + offset;
        const x = Math.cos(angle) * 32;
        const y = Math.sin(angle) * 32;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
    }
    ctx.lineJoin = ctx.lineCap = 'round';
    ctx.strokeStyle = '#18233c'; ctx.lineWidth = 15; ctx.stroke();
    ctx.strokeStyle = '#fff2d8'; ctx.lineWidth = 7; ctx.stroke();
  });
}

function stoneTexture() {
  return texture(128, (ctx, size) => {
    ctx.fillStyle = '#bbc5d2'; ctx.fillRect(0, 0, size, size);
    let seed = 16021;
    const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
    for (let i = 0; i < 6600; i++) {
      ctx.fillStyle = rand() < 0.54 ? '#24334a21' : '#e6f3ff32';
      ctx.fillRect(rand() * size, rand() * size, 1 + rand() * 3, 1 + rand());
    }
    ctx.strokeStyle = '#1e2c432c';
    ctx.strokeRect(8, 8, 112, 112);
    ctx.fillStyle = '#f4f8ff36';
    ctx.fillRect(8, 8, 112, 2);
  });
}

export function createRenderer(canvas, slot) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.65));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.25;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x10192f);
  scene.backgroundIntensity = 0.60;
  let background;
  new THREE.TextureLoader().load('./assets/bg.jpg', map => {
    map.colorSpace = THREE.SRGBColorSpace;
    background = map;
    scene.background = map;
    resize();
  });

  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 70);
  const boardGroup = new THREE.Group();
  const piecesGroup = new THREE.Group();
  const decor = new THREE.Group();
  scene.add(boardGroup, piecesGroup, decor);
  scene.add(new THREE.HemisphereLight(0xc4e8ff, 0x51405b, 1.9));
  function light(color, intensity, x, y, z) {
    const source = new THREE.DirectionalLight(color, intensity);
    source.position.set(x, y, z);
    scene.add(source);
  }
  light(0xffdfba, 2.5, -4, 10, 2);
  light(0x77cfff, 2.2, 4, 7, -6);
  light(0xa180f6, 0.6, -3, 2, -8);

  const sharedGeometry = new Set();
  const sharedMaterials = new Set();
  function cacheGeometry(geometry) {
    sharedGeometry.add(geometry);
    return geometry;
  }
  function cacheMaterial(mat) {
    sharedMaterials.add(mat);
    return mat;
  }
  const tileSlab = cacheGeometry(slab(0.97, 0.97, 0.14, 0.07, 0.018));
  const crystalBase = cacheGeometry(slab(0.93, 0.93, 0.23, 0.13, 0.036));
  const crystalCap = cacheGeometry(slab(0.9, 0.9, 0.23, 0.14, 0.085));
  const crystalFace = cacheGeometry(slab(0.72, 0.72, 0.025, 0.12, 0.008));
  const pillar = cacheGeometry(slab(0.96, 0.96, 0.42, 0.09, 0.042));
  const bolt = cacheGeometry(new THREE.CylinderGeometry(0.045, 0.05, 0.035, 8));
  const sparkle = cacheGeometry(new THREE.OctahedronGeometry(1));
  const flat = cacheGeometry(new THREE.PlaneGeometry(1, 1).rotateX(-HALF_TURN));

  const stone = stoneTexture();
  const shadowMap = texture(64, (ctx, size) => {
    const gradient = ctx.createRadialGradient(32, 32, 6, 32, 32, 31);
    gradient.addColorStop(0, '#080d17ed');
    gradient.addColorStop(0.65, '#080d17af');
    gradient.addColorStop(1, '#080d1700');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size, size);
  });
  const grain = texture(128, (ctx, size) => {
    const grad = ctx.createLinearGradient(0, 0, size, size);
    grad.addColorStop(0, '#ffffff'); grad.addColorStop(0.53, '#d4d6e2'); grad.addColorStop(1, '#75829a');
    ctx.fillStyle = grad; ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = '#fff5';
    ctx.beginPath(); ctx.moveTo(9, 15); ctx.lineTo(100, 9); ctx.lineTo(8, 91); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = '#fff9'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(6, 93); ctx.lineTo(6, 15); ctx.quadraticCurveTo(6, 6, 18, 6); ctx.lineTo(85, 6); ctx.stroke();
    ctx.strokeStyle = '#15224460'; ctx.strokeRect(12, 12, 104, 104);
    // Slab UVs use world units, so place the face artwork over a single cap.
    ctx.globalCompositeOperation = 'source-over';
  });
  function faceGeometry() {
    const positions = crystalFace.attributes.position;
    const uv = crystalFace.attributes.uv;
    for (let index = 0; index < uv.count; index++) uv.setXY(index, positions.getX(index) / 0.72 + 0.5, 0.5 - positions.getZ(index) / 0.72);
  }
  faceGeometry();

  const metals = {
    dark: cacheMaterial(material(FRAME.dark, 0.66, 0.43)),
    steel: cacheMaterial(material(FRAME.steel, 0.45, 0.5)),
    ridge: cacheMaterial(material(FRAME.ridge, 0.39, 0.54)),
    gold: cacheMaterial(material(FRAME.gold, 0.43, 0.58)),
    tiles: [0x28415a, 0x24394e, 0x2a4259].map(color => cacheMaterial(material(color, 0.89, 0.12, { map: stone }))),
    shadow: cacheMaterial(new THREE.MeshBasicMaterial({ map: shadowMap, transparent: true, depthWrite: false })),
  };
  const jewels = Object.fromEntries(Object.entries(PALETTE).map(([id, palette]) => [id, {
    base: cacheMaterial(material(palette.deep, 0.35, 0.45)),
    body: cacheMaterial(material(palette.body, 0.23, 0.32)),
    face: cacheMaterial(material(palette.body, 0.29, 0.14, { map: grain, emissive: palette.deep, emissiveIntensity: 0.25 })),
    strip: cacheMaterial(material(palette.light, 0.25, 0.26, { emissive: palette.body, emissiveIntensity: 0.43 })),
    mark: cacheMaterial(new THREE.MeshBasicMaterial({ map: markTexture(palette.mark), transparent: true, depthWrite: false, toneMapped: false })),
    spark: cacheMaterial(new THREE.MeshBasicMaterial({ color: palette.light, toneMapped: false })),
  }]));

  function mesh(parent, geometry, mat, x, y, z) {
    const object = new THREE.Mesh(geometry, mat);
    object.position.set(x, y, z);
    parent.add(object);
    return object;
  }

  function band(parent, w, d, h, x, y, z, mat, bevel = 0.018) {
    return mesh(parent, slab(w, d, h, 0.09, bevel), mat, x, y, z);
  }

  function clear(group) {
    group.traverse(object => {
      if (object.geometry && !sharedGeometry.has(object.geometry)) object.geometry.dispose();
      if (object.material && !sharedMaterials.has(object.material)) object.material.dispose();
    });
    group.clear();
  }

  let board;
  let hovered = null;
  let shake = 0;
  let view = { width: 1, height: 1, offsetX: 0, offsetY: 0 };
  const models = new Map();
  let gates = [];
  let motes = [];
  let waves = [];
  const ambient = new THREE.InstancedMesh(sparkle, new THREE.MeshBasicMaterial({
    color: 0xd2e9ef, transparent: true, opacity: 0.68, depthWrite: false,
  }), 24);
  ambient.frustumCulled = false;
  decor.add(ambient);
  const scratch = new THREE.Object3D();

  function makeBoard(next) {
    clear(boardGroup);
    clear(piecesGroup);
    models.clear();
    motes = [];
    waves = [];
    gates = [];
    hovered = null;
    shake = 0;
    board = next;

    const { cols, rows } = board;
    const cx = (cols - 1) / 2;
    const cz = (rows - 1) / 2;
    band(boardGroup, cols + 1.11, rows + 1.11, 0.44, cx, -0.48, cz, metals.dark, 0.09);
    band(boardGroup, cols + 1.04, rows + 1.04, 0.10, cx, -0.18, cz, metals.gold, 0.024);
    band(boardGroup, cols + 0.97, rows + 0.97, 0.22, cx, -0.16, cz, metals.steel, 0.058);
    band(boardGroup, cols + 0.09, rows + 0.09, 0.09, cx, -0.062, cz, metals.dark);

    for (let z = 0; z < rows; z++) {
      for (let x = 0; x < cols; x++) {
        mesh(boardGroup, tileSlab, metals.tiles[(x + z * 5) % 3], x, -0.028, z);
      }
    }

    for (const { x, z } of board.pillars) {
      mesh(boardGroup, pillar, metals.dark, x, BOARD_SURFACE, z);
      band(boardGroup, 0.78, 0.78, 0.13, x, 0.44, z, metals.steel, 0.04);
      const insignia = band(boardGroup, 0.36, 0.36, 0.045, x, 0.57, z, metals.ridge, 0.01);
      insignia.rotation.y = Math.PI / 4;
    }

    for (const side of Object.keys(DIRECTIONS)) {
      const horizontal = side === 'up' || side === 'down';
      const inward = side === 'up' || side === 'left';
      const edge = inward ? -0.73 : (horizontal ? rows : cols) - 0.27;
      const along = horizontal ? cols : rows;
      const position = t => horizontal ? [t, edge] : [edge, t];
      const railAt = (start, length, gate) => {
        const [x, z] = position(start + (length - 1) * 0.5);
        const rail = new THREE.Group();
        rail.position.set(x, 0, z);
        if (!horizontal) rail.rotation.y = HALF_TURN;
        boardGroup.add(rail);
        band(rail, length - 0.047, 0.43, 0.20, 0, 0.048, 0, metals.dark, 0.033);
        if (!gate) {
          band(rail, length - 0.10, 0.32, 0.095, 0, 0.23, 0, metals.steel);
          band(rail, length - 0.17, 0.048, 0.027, 0, 0.323, inward ? 0.10 : -0.10, metals.ridge, 0.009);
          return;
        }
        const palette = jewels[gate.id];
        band(rail, length - 0.074, 0.39, 0.16, 0, 0.16, 0, palette.base, 0.035);
        band(rail, length - 0.16, 0.32, 0.11, 0, 0.276, 0, palette.body, 0.04);
        const glow = palette.strip.clone();
        band(rail, length - 0.2, 0.044, 0.04, 0, 0.364, inward ? -0.115 : 0.115, glow, 0.008);
        const seal = mesh(rail, flat, palette.mark, 0, 0.392, 0);
        seal.scale.setScalar(0.53);
        if (!horizontal) seal.rotation.y = -HALF_TURN;
        for (const sign of [-1, 1]) mesh(rail, bolt, glow, sign * (length / 2 - 0.16), 0.39, 0);
        gates.push({ id: gate.id, glow });
      };

      for (let index = 0; index < along;) {
        const gate = board.gates.find(item => item.side === side && item.start === index);
        railAt(index, gate?.span ?? 1, gate);
        index += gate?.span ?? 1;
      }
    }

    for (const x of [-0.77, cols - 0.23]) {
      for (const z of [-0.77, rows - 0.23]) {
        band(boardGroup, 0.48, 0.48, 0.24, x, 0.05, z, metals.steel, 0.055);
        mesh(boardGroup, bolt, metals.gold, x, 0.306, z).scale.set(2.3, 1, 2.3);
      }
    }

    for (const block of board.blocks) {
      const group = new THREE.Group();
      const body = new THREE.Group();
      const palette = jewels[block.id];
      group.position.set(block.x, BOARD_SURFACE, block.z);
      group.add(body);
      piecesGroup.add(group);
      const shadows = [];

      for (const cell of block.shape) {
        const { x, z } = cell;
        const shadow = mesh(group, flat, metals.shadow, x + 0.04, 0.009, z + 0.09);
        shadow.scale.setScalar(1.36);
        shadows.push(shadow);
        for (const [dx, dz] of [[1, 0], [0, 1]]) {
          if (block.shape.some(other => other.x === x + dx && other.z === z + dz)) {
            band(body, 0.73, 0.73, 0.29, x + dx * 0.5, 0.07, z + dz * 0.5, palette.base);
            band(body, 0.48, 0.48, 0.115, x + dx * 0.5, 0.22, z + dz * 0.5, palette.body);
          }
        }
        mesh(body, crystalBase, palette.base, x, 0.032, z);
        mesh(body, crystalCap, palette.body, x, 0.205, z);
        mesh(body, crystalFace, palette.face, x, 0.413, z);
        mesh(body, flat, palette.mark, x, 0.442, z).scale.setScalar(0.61);
      }
      models.set(block.id, { group, body, shadows, x: block.x, z: block.z, exit: null, age: 0 });
    }
    resize();
  }

  function moveCamera(offsetX = 0, offsetY = 0) {
    const { width, height } = view;
    camera.setViewOffset(width, height, view.offsetX + offsetX, view.offsetY + offsetY, width, height);
    camera.updateMatrixWorld();
  }

  function resize() {
    const width = Math.max(1, canvas.clientWidth);
    const height = Math.max(1, canvas.clientHeight);
    renderer.setSize(width, height, false);
    if (background) {
      const ratio = width / height;
      const original = background.image.width / background.image.height;
      background.repeat.set(Math.min(1, ratio / original), Math.min(1, original / ratio));
      background.offset.set((1 - background.repeat.x) / 2, (1 - background.repeat.y) / 2);
      background.updateMatrix();
    }
    if (!board) return;
    const rect = slot.getBoundingClientRect();
    const canvasRect = canvas.getBoundingClientRect();
    const span = Math.max(board.cols + 1.55, (board.rows + 1.68) * 0.92);
    const scale = span / Math.max(1, Math.min(rect.width, rect.height));
    camera.left = -width * scale * 0.5;
    camera.right = -camera.left;
    camera.top = height * scale * 0.5;
    camera.bottom = -camera.top;
    const x = (board.cols - 1) / 2;
    const z = (board.rows - 1) / 2;
    camera.position.set(x, 14, z + 6.3);
    camera.lookAt(x, 0, z);
    view = {
      width, height,
      offsetX: width / 2 - (rect.left - canvasRect.left + rect.width / 2),
      offsetY: height / 2 - (rect.top - canvasRect.top + rect.height / 2),
    };
    moveCamera();
  }

  const ray = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -JEWEL_TOP);
  function ground(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    pointer.set((clientX - rect.left) * 2 / rect.width - 1, 1 - (clientY - rect.top) * 2 / rect.height);
    ray.setFromCamera(pointer, camera);
    return ray.ray.intersectPlane(plane, new THREE.Vector3());
  }

  function project(x, z) {
    const point = new THREE.Vector3(x, 0.67, z).project(camera);
    const rect = canvas.getBoundingClientRect();
    return { x: rect.left + (point.x + 1) * 0.5 * rect.width, y: rect.top + (1 - point.y) * 0.5 * rect.height };
  }

  function flash(block, gate) {
    const { x, z } = block;
    const model = models.get(block.id);
    const dir = DIRECTIONS[gate.side];
    model.exit = { x, z, dir };
    const center = {
      x: gate.side === 'left' ? -0.73 : gate.side === 'right' ? board.cols - 0.27 : gate.start + (gate.span - 1) / 2,
      z: gate.side === 'up' ? -0.73 : gate.side === 'down' ? board.rows - 0.27 : gate.start + (gate.span - 1) / 2,
    };
    const gateFx = gates.find(item => item.id === block.id);
    if (gateFx) gateFx.pulse = 1;
    shake = motionReduced ? 0 : 0.20;
    const ringMat = new THREE.MeshBasicMaterial({ color: PALETTE[block.id].light, transparent: true, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
    const ring = new THREE.RingGeometry(0.52, 0.59, 36).rotateX(-HALF_TURN);
    waves.push({ object: mesh(piecesGroup, ring, ringMat, center.x, 0.51, center.z), t: 0 });
    for (let i = 0; i < (motionReduced ? 7 : 23); i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 0.7 + Math.random() * 3.1;
      const object = mesh(piecesGroup, sparkle, jewels[block.id].spark, center.x, 0.49, center.z);
      motes.push({ object, vx: Math.cos(angle) * speed, vz: Math.sin(angle) * speed, vy: 1.1 + Math.random() * 3, life: 0.35 + Math.random() * 0.38, age: 0, size: 0.035 + Math.random() * 0.055 });
    }
    return center;
  }

  let time = 0;
  let wasShaking = false;
  function draw(dt, phase, drag, selected) {
    time += dt;
    const active = phase === 'paused' ? 0 : dt;
    const shakeFrame = shake > 0;
    if (shakeFrame || wasShaking) {
      const amplitude = shake * 19;
      moveCamera(Math.sin(time * 107) * amplitude, Math.cos(time * 83) * amplitude * 0.6);
      shake = Math.max(0, shake - dt);
      wasShaking = shakeFrame;
    }

    for (const block of board.blocks) {
      const model = models.get(block.id);
      const moving = drag?.id === block.id;
      const preview = moving ? drag : block;
      const speed = 1 - Math.exp(-(moving ? 42 : 26) * active);
      model.x += (preview.x - model.x) * speed;
      model.z += (preview.z - model.z) * speed;
      model.group.position.set(model.x, BOARD_SURFACE, model.z);
      const lift = phase === 'title' && !motionReduced
        ? 0.035 + Math.sin(time * 1.8 + block.x + block.z) * 0.03
        : moving ? 0.065 : block.id === selected || block.id === hovered ? 0.028 : 0;
      model.body.position.y += (lift - model.body.position.y) * speed;
    }

    for (const [id, model] of models) {
      if (!model.exit) continue;
      model.age += active;
      const t = Math.min(1, model.age / 0.29);
      const exit = model.exit;
      model.group.position.x = THREE.MathUtils.lerp(model.group.position.x, exit.x + exit.dir.x * t * 0.86, 1 - Math.exp(-32 * active));
      model.group.position.z = THREE.MathUtils.lerp(model.group.position.z, exit.z + exit.dir.z * t * 0.86, 1 - Math.exp(-32 * active));
      model.body.position.y = Math.sin(t * Math.PI) * 0.23;
      model.body.scale.setScalar(1 - t ** 2);
      for (const shadow of model.shadows) shadow.visible = false;
      if (t === 1) {
        clear(model.body);
        model.group.removeFromParent();
        models.delete(id);
      }
    }

    for (const gate of gates) {
      gate.pulse = Math.max(0, (gate.pulse || 0) - active * 2.7);
      const selectedGate = gate.id === (drag?.id ?? selected ?? hovered);
      gate.glow.emissiveIntensity = 0.45 + (motionReduced ? 0.16 : Math.sin(time * 2.8) * 0.16)
        + gate.pulse * 3.5 + (selectedGate ? 0.85 : 0);
    }
    motes = motes.filter(mote => {
      mote.age += active;
      if (mote.age >= mote.life) {
        mote.object.removeFromParent();
        return false;
      }
      mote.vy -= 8.6 * active;
      mote.object.position.x += mote.vx * active;
      mote.object.position.y += mote.vy * active;
      mote.object.position.z += mote.vz * active;
      mote.object.rotation.x += active * 7;
      mote.object.rotation.z += active * 5;
      mote.object.scale.setScalar(mote.size * (1 - mote.age / mote.life));
      return true;
    });
    waves = waves.filter(wave => {
      wave.t += active * 2.8;
      if (wave.t >= 1) {
        wave.object.removeFromParent();
        wave.object.geometry.dispose();
        wave.object.material.dispose();
        return false;
      }
      wave.object.material.opacity = (1 - wave.t) * 0.75;
      wave.object.scale.setScalar(0.58 + wave.t * 1.5);
      return true;
    });

    ambient.visible = !motionReduced;
    if (ambient.visible) {
      for (let i = 0; i < ambient.count; i++) {
        const angle = (i * 2.39996) + time * 0.065 * (i % 2 ? 1 : -1);
        const radius = 0.5 + (i % 7) / 8;
        scratch.position.set((board.cols - 1) / 2 + Math.cos(angle) * (board.cols + 1.9) * radius,
          0.15 + (i % 5) * 0.23 + Math.sin(time * 0.65 + i) * 0.28,
          (board.rows - 1) / 2 + Math.sin(angle) * (board.rows + 1.5) * radius);
        scratch.scale.setScalar(0.011 + (i % 4) * 0.006);
        scratch.updateMatrix();
        ambient.setMatrixAt(i, scratch.matrix);
      }
      ambient.instanceMatrix.needsUpdate = true;
    }
    renderer.render(scene, camera);
  }

  return { makeBoard, resize, ground, project, flash, draw, hover(id) { hovered = id; } };
}

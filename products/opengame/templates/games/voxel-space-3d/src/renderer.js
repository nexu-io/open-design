import * as THREE from '../vendor/three.module.min.js';
import { BOUNDS, COLORS, STAGES, VIEWS, cellId } from './config.js';

const TILE = 0.78;
const MAX_SPARKS = 120;
const DUST = ['#ffffff', '#ffeeb9', '#efd7fb'];

function roundedBlock() {
  const shape = new THREE.Shape();
  const half = 0.452;
  shape.moveTo(-half, -half);
  shape.lineTo(half, -half);
  shape.lineTo(half, half);
  shape.lineTo(-half, half);
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: half * 2, steps: 1, bevelEnabled: true,
    bevelThickness: 0.042, bevelSize: 0.042, bevelSegments: 2,
  });
  geometry.center();
  return geometry;
}

export function createRenderer(canvas, overlay) {
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera();
  const webgl = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
  webgl.outputColorSpace = THREE.SRGBColorSpace;
  webgl.setClearColor('#e4edf0');
  webgl.shadowMap.enabled = true;
  webgl.shadowMap.autoUpdate = false;
  webgl.shadowMap.type = THREE.PCFSoftShadowMap;
  const background = new THREE.TextureLoader().load('./assets/bg.jpg', (texture) => {
    texture.colorSpace = THREE.SRGBColorSpace;
    scene.background = texture;
    resize();
  });

  scene.add(new THREE.HemisphereLight('#fff5ee', '#8e88c8', 2.35));
  const sun = new THREE.DirectionalLight('#fff3d7', 2.38);
  sun.position.set(-5, 9, 7);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.left = sun.shadow.camera.bottom = -6;
  sun.shadow.camera.right = sun.shadow.camera.top = 6;
  sun.shadow.camera.far = 24;
  sun.shadow.normalBias = 0.025;
  scene.add(sun);
  const fill = new THREE.DirectionalLight('#cfccff', 1.25);
  fill.position.set(6, 1, -5);
  scene.add(fill);

  const world = new THREE.Group();
  const terrain = new THREE.Group();
  const model = new THREE.Group();
  const air = new THREE.Group();
  world.add(terrain, model, air);
  scene.add(world);
  const cube = roundedBlock();
  const outline = new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1));
  const rays = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const materials = new Map();
  const hits = [];
  const sparks = [];
  const popups = [];
  let width = 1;
  let height = 1;
  let azimuth = VIEWS.azimuth;
  let elevation = VIEWS.elevation;
  let zoom = 1;
  let shake = 0;
  let elapsed = 0;

  function material(hex, ghost = false) {
    const tag = hex + ghost;
    if (!materials.has(tag)) {
      materials.set(tag, new THREE.MeshPhysicalMaterial({
        color: hex, roughness: 0.43, clearcoat: 0.52, clearcoatRoughness: 0.32,
        transparent: ghost, opacity: ghost ? 0.30 : 1, depthWrite: !ghost,
      }));
    }
    return materials.get(tag);
  }

  function box(parent, x, y, z, hex, sx, sy = sx, sz = sx, ghost = false) {
    const mesh = new THREE.Mesh(cube, material(hex, ghost));
    mesh.position.set(x, y, z);
    mesh.scale.set(sx, sy, sz);
    mesh.castShadow = !ghost;
    mesh.receiveShadow = !ghost;
    parent.add(mesh);
    return mesh;
  }

  function shadow() {
    const map = document.createElement('canvas');
    map.width = map.height = 128;
    const ctx = map.getContext('2d');
    const gradient = ctx.createRadialGradient(64, 64, 8, 64, 64, 63);
    gradient.addColorStop(0, 'rgba(69,47,111,.46)');
    gradient.addColorStop(0.5, 'rgba(69,47,111,.22)');
    gradient.addColorStop(1, 'rgba(69,47,111,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 128, 128);
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(9.8, 6.8), new THREE.MeshBasicMaterial({
      map: new THREE.CanvasTexture(map), transparent: true, depthWrite: false,
    }));
    plane.rotation.x = -Math.PI / 2;
    plane.position.y = -1.83;
    scene.add(plane);
  }
  shadow();

  const ghostLines = Object.fromEntries(Object.entries(COLORS).map(([name, { hex }]) =>
    [name, new THREE.LineBasicMaterial({ color: new THREE.Color(hex).multiplyScalar(0.57), transparent: true, opacity: 0.95 })],
  ));

  function makeTerrain(stage) {
    terrain.clear();
    air.clear();
    const ground = new THREE.Color(COLORS[stage.ground].hex);
    for (let x = -BOUNDS.x; x <= BOUNDS.x; x++) {
      for (let z = -BOUNDS.z; z <= BOUNDS.z; z++) {
        const seed = ((x + 4) * 51 + (z + 3) * 73) % 13;
        const top = ground.clone().lerp(new THREE.Color(seed % 3 ? '#f5ffbe' : '#faf8e0'), 0.16 + seed * 0.022);
        const groundMesh = box(terrain, x * TILE, -0.61, z * TILE, '#' + top.getHexString(), TILE, 0.44, TILE);
        groundMesh.userData = { ground: true, x, z };
        const depth = 0.35 + (seed % 3) * .09;
        box(terrain, x * TILE, -0.82 - depth / 2, z * TILE, seed % 3 === 0 ? '#ad83aa' : '#d49da8', TILE * 0.98, depth, TILE * 0.98);
        if (Math.abs(x) + Math.abs(z) < 4 && seed % 4 !== 1) {
          box(terrain, x * TILE, -1.35, z * TILE, seed % 3 ? '#a884b3' : '#9879a7', TILE * 0.94, .44, TILE * 0.94);
        }
      }
    }

    for (const [x, z, color] of [[-2.6, 1.7, 'honey'], [2.4, 1.9, 'pearl'], [2.6, -1.45, 'rose'], [-2.5, -1.6, 'lilac']]) {
      const bloom = COLORS[color].hex;
      box(terrain, x, -0.23, z, COLORS.leaf.hex, .10, .31, .10);
      box(terrain, x, -0.04, z, bloom, .24, .14, .24);
      box(terrain, x, 0.058, z, '#ffe8a4', .10);
    }

    for (const [x, y, z, size] of [[-3.3, .05, -1.4, .86], [3.5, .92, -.9, .81], [-2.2, 2.35, -2.2, .56], [2.7, -1.0, 1.8, .40]]) {
      const cloud = new THREE.Group();
      cloud.position.set(x, y, z);
      cloud.userData.base = y;
      cloud.userData.seed = x;
      air.add(cloud);
      const cloudParts = [[0, 0, 0, .92], [-.57, -.11, .12, .60], [.53, -.14, .15, .53], [.08, .27, -.11, .57]];
      for (const [px, py, pz, span] of cloudParts) {
        const puff = box(cloud, px * size, py * size, pz * size, '#f7efff', span * size, span * size * .59, span * size);
        puff.castShadow = false;
      }
    }
    for (let i = 0; i < 20; i++) {
      const angle = i * 2.4;
      const radius = 2.4 + (i % 7) * .28;
      const speck = box(air, Math.sin(angle) * radius, i % 4 - .75, Math.cos(angle) * radius, DUST[i % 3], .037 + (i % 3) * .018);
      speck.rotation.z = angle;
      speck.castShadow = false;
      speck.userData.base = speck.position.y;
      speck.userData.seed = angle;
    }
  }

  function refresh(game, rebuild = false) {
    webgl.shadowMap.needsUpdate = true;
    if (rebuild) {
      makeTerrain(STAGES[game.level]);
      resetView();
      for (const popup of popups) popup.element.remove();
      popups.length = 0;
      for (const spark of sparks) world.remove(spark.mesh);
      sparks.length = 0;
    }
    hits.length = 0;
    model.clear();
    for (const [list, ghost] of [[game.blocks, false], [game.missing, true]]) {
      for (const block of list.values()) {
        const { x, y, z, color, id } = block;
        const hex = COLORS[color].hex;
        const mesh = box(model, x * TILE, y * TILE, z * TILE, hex, TILE * .98, TILE * .98, TILE * .98, ghost);
        mesh.userData = { ...block, ghost };
        if (ghost) {
          mesh.add(new THREE.LineSegments(outline, ghostLines[color]));
        } else if (game.debris.has(id)) {
          const chip = box(model, x * TILE, y * TILE + .39, z * TILE, '#eead78', .26, .045, .26);
          chip.rotation.y = Math.PI / 4;
        }
        hits.push(mesh);
      }
    }
    for (const tile of terrain.children) {
      if (tile.userData.ground) hits.push(tile);
    }
  }

  function resetView() {
    azimuth = VIEWS.azimuth;
    elevation = VIEWS.elevation;
    zoom = 1;
    shake = 0;
  }

  function resize() {
    width = canvas.clientWidth || 1;
    height = canvas.clientHeight || 1;
    webgl.setPixelRatio(Math.min(devicePixelRatio || 1, 1.75));
    webgl.setSize(width, height, false);
    if (background.image) {
      const crop = (width / height) / (background.image.width / background.image.height);
      background.repeat.set(Math.min(1, crop), Math.min(1, 1 / crop));
      background.offset.set((1 - background.repeat.x) / 2, (1 - background.repeat.y) / 2);
    }
  }

  function orbit(dx, dy) {
    azimuth -= dx * .009;
    elevation = THREE.MathUtils.clamp(elevation + dy * .007, .18, 1.27);
  }

  function magnify(factor) {
    zoom = THREE.MathUtils.clamp(zoom * factor, VIEWS.minZoom, VIEWS.maxZoom);
  }

  function pick(clientX, clientY, game) {
    const rect = canvas.getBoundingClientRect();
    pointer.set((clientX - rect.left) / width * 2 - 1, 1 - (clientY - rect.top) / height * 2);
    rays.setFromCamera(pointer, camera);
    const match = rays.intersectObjects(hits, false).find(({ object }) => !(game.tool === 'clear' && object.userData.ghost));
    if (!match) return null;
    const { x, y, z, ghost, ground } = match.object.userData;
    if (game.tool === 'inspect') return ground ? null : { type: 'inspect', x, y, z };
    if (game.tool === 'clear') return ground ? null : { type: 'clear', x, y, z };
    if (ground) {
      return game.mode === 'sandbox' || game.missing.has(cellId(x, 0, z)) ? { type: 'place', x, y: 0, z } : null;
    }
    if (ghost) return { type: 'place', x, y, z };
    const normal = match.face.normal;
    const ax = Math.abs(normal.x), ay = Math.abs(normal.y), az = Math.abs(normal.z);
    const cell = {
      x: x + (ax >= ay && ax >= az ? Math.sign(normal.x) : 0),
      y: y + (ay > ax && ay >= az ? Math.sign(normal.y) : 0),
      z: z + (az > ax && az > ay ? Math.sign(normal.z) : 0),
    };
    if (game.mode === 'sandbox' || game.missing.has(cellId(cell.x, cell.y, cell.z))) return { type: 'place', ...cell };
    return null;
  }

  function effect(event) {
    if (!event.block) return;
    const { x, y, z, color } = event.block;
    const point = new THREE.Vector3(x * TILE, y * TILE + .28, z * TILE);
    const popup = document.createElement('span');
    popup.className = 'popup' + (event.type === 'miss' ? ' miss' : '');
    popup.textContent = event.label + (event.combo > 1 ? '  ·  ×' + event.combo : '');
    overlay.append(popup);
    popups.push({ element: popup, point, age: 0 });
    if (event.type !== 'place' && event.type !== 'clear') return;
    shake = .095;
    const accent = COLORS[color].hex;
    for (let i = 0; i < 14 && sparks.length < MAX_SPARKS; i++) {
      const mesh = box(world, point.x, point.y, point.z, i % 2 ? accent : '#fff2bd', .045 + Math.random() * .09);
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      sparks.push({
        mesh, velocity: new THREE.Vector3(Math.random() * 3 - 1.5, Math.random() * 2 + .75, Math.random() * 3 - 1.5),
        life: .38 + Math.random() * .37,
      });
    }
  }

  const target = new THREE.Vector3(0, .9, 0);
  const projected = new THREE.Vector3();
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  function frame(dt, phase) {
    elapsed += dt;
    for (const object of air.children) {
      object.position.y = object.userData.base + Math.sin(elapsed * 1.23 + object.userData.seed) * .13;
    }
    const wide = width >= 850 && width / height > 1.28;
    const view = wide ? Math.max(8.15, 13.2 * height / width) : Math.max(8.3, 8.65 * height / width);
    const ratio = width / height;
    const half = view / (2 * zoom);
    const horizontal = wide ? half * ratio * -.31 : 0;
    const vertical = wide ? 0 : half * (phase === 'title' ? .08 : .055);
    camera.left = -half * ratio + horizontal;
    camera.right = half * ratio + horizontal;
    camera.top = half + vertical;
    camera.bottom = -half + vertical;
    camera.near = .1;
    camera.far = 80;
    const angle = azimuth + (phase === 'title' && !reduceMotion.matches ? Math.sin(elapsed * .55) * .20 : 0);
    shake = Math.max(0, shake - dt * .55);
    camera.position.set(
      Math.sin(angle) * Math.cos(elevation) * 17,
      target.y + Math.sin(elevation) * 17,
      Math.cos(angle) * Math.cos(elevation) * 17,
    );
    camera.lookAt(target);
    if (shake && !reduceMotion.matches) camera.translateX(Math.sin(elapsed * 125) * shake);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();

    for (let i = sparks.length - 1; i >= 0; i--) {
      const spark = sparks[i];
      spark.life -= dt;
      if (spark.life <= 0) {
        world.remove(spark.mesh);
        sparks.splice(i, 1);
        continue;
      }
      spark.velocity.y -= dt * 5;
      spark.mesh.position.addScaledVector(spark.velocity, dt);
      spark.mesh.rotation.y += dt * 6;
      spark.mesh.scale.setScalar(.095 * Math.min(1, spark.life * 5));
    }
    for (let i = popups.length - 1; i >= 0; i--) {
      const popup = popups[i];
      popup.age += dt;
      if (popup.age > 1.15) {
        popup.element.remove();
        popups.splice(i, 1);
        continue;
      }
      projected.copy(popup.point).project(camera);
      popup.element.style.left = (projected.x * .5 + .5) * width + 'px';
      popup.element.style.top = (.5 - projected.y * .5) * height - popup.age * 47 + 'px';
      popup.element.style.opacity = String(Math.min(1, (1.15 - popup.age) * 3));
    }
    webgl.render(scene, camera);
  }

  resize();
  return { resize, refresh, orbit, magnify, resetView, pick, effect, frame };
}

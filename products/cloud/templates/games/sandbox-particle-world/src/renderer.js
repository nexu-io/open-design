import * as THREE from '../vendor/three.module.min.js';
import { WIDTH, HEIGHT, AIR, STONE, CLAY, BRICK, SAND, WATER, LAVA, GLASS, materials } from './config.js';

const worldX = x => x - (WIDTH - 1) / 2;
const worldY = y => (HEIGHT - 1) / 2 - y;
const randomTile = (x, y) => ((x * 77 + y * 131 + x * y * 19) % 101) / 101;
const color = value => new THREE.Color(value);

function bevel(width, height, depth, round) {
  const shape = new THREE.Shape();
  shape.moveTo(-width / 2 + round, -height / 2 + round);
  shape.lineTo(width / 2 - round, -height / 2 + round);
  shape.lineTo(width / 2 - round, height / 2 - round);
  shape.lineTo(-width / 2 + round, height / 2 - round);
  shape.closePath();
  const mesh = new THREE.ExtrudeGeometry(shape, {
    depth: depth - 2 * round, bevelSize: round, bevelThickness: round, bevelSegments: 2, steps: 1
  });
  return mesh.translate(0, 0, round - depth / 2);
}

function gridTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 1152;
  canvas.height = 704;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createLinearGradient(0, 0, 1152, 704);
  gradient.addColorStop(0, '#164450');
  gradient.addColorStop(.55, '#102b38');
  gradient.addColorStop(1, '#112b3a');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 1152, 704);
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      ctx.fillStyle = (x + y) % 2 ? '#122a353a' : '#62d6e909';
      ctx.fillRect(x * 32 + 1, y * 32 + 1, 31, 31);
      ctx.fillStyle = '#81d3db40';
      if ((x % 3 === 0) && (y % 3 === 0)) ctx.fillRect(x * 32 + 15, y * 32 + 15, 2, 2);
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

export function createRenderer(canvas, stage, effects) {
  const gpu = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  gpu.setPixelRatio(Math.min(devicePixelRatio, 1.75));
  gpu.outputColorSpace = THREE.SRGBColorSpace;
  gpu.toneMapping = THREE.ACESFilmicToneMapping;
  gpu.toneMappingExposure = 1.21;

  const scene = new THREE.Scene();
  scene.background = color('#132d39');
  new THREE.TextureLoader().load('./assets/bg.jpg', texture => {
    texture.colorSpace = THREE.SRGBColorSpace;
    scene.background = texture;
    scene.backgroundIntensity = .66;
  });
  const camera = new THREE.OrthographicCamera(-30, 30, 20, -20, .1, 120);
  camera.position.z = 58;
  const root = new THREE.Group();
  root.rotation.set(-.14, -.055, 0);
  scene.add(root, new THREE.HemisphereLight('#e1faff', '#684230', 2.1));
  const key = new THREE.DirectionalLight('#fff2d4', 3.15);
  key.position.set(-13, 19, 18);
  const rim = new THREE.DirectionalLight('#68dfff', 1.85);
  rim.position.set(20, -4, 11);
  scene.add(key, rim);

  const solid = (geometry, tint, x, y, z, options = {}) => {
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: tint, ...options }));
    mesh.position.set(x, y, z);
    root.add(mesh);
    return mesh;
  };
  const shadowTexture = (() => {
    const paper = document.createElement('canvas');
    paper.width = paper.height = 128;
    const ctx = paper.getContext('2d');
    const gradient = ctx.createRadialGradient(64, 64, 27, 64, 64, 64);
    gradient.addColorStop(0, '#000000ca');
    gradient.addColorStop(.68, '#00000072');
    gradient.addColorStop(1, '#00000000');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 128, 128);
    return new THREE.CanvasTexture(paper);
  })();
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(54, 36), new THREE.MeshBasicMaterial({
    map: shadowTexture, transparent: true, depthWrite: false
  }));
  shadow.position.set(.55, -.7, -1.7);
  root.add(shadow);
  solid(bevel(38.1, 24.2, .95, .33), '#10202d', 0, -.18, -.83, { roughness: .37, metalness: .45 });
  solid(bevel(37.65, 23.65, .65, .24), '#538895', 0, 0, -.51, { roughness: .28, metalness: .58 });
  solid(bevel(37.24, 23.25, .48, .2), '#142f3b', 0, 0, -.28, { roughness: .42 });
  const substrate = new THREE.Mesh(new THREE.PlaneGeometry(WIDTH, HEIGHT), new THREE.MeshBasicMaterial({
    map: gridTexture()
  }));
  substrate.position.z = .01;
  root.add(substrate);

  const screw = new THREE.CylinderGeometry(.16, .16, .11, 12);
  screw.rotateX(Math.PI / 2);
  const slit = new THREE.BoxGeometry(.17, .035, .012);
  for (const x of [-18.42, 18.42]) {
    for (const y of [-11.42, 11.42]) {
      solid(screw, '#c19c68', x, y, .08, { metalness: .52, roughness: .25 });
      solid(slit, '#2b3e43', x, y, .144).rotation.z = -.55;
    }
  }
  const rail = new THREE.BoxGeometry(35.8, .046, .046);
  for (const y of [-11.21, 11.21]) {
    solid(rail, '#6ebaba', 0, y, .12, { metalness: .35, roughness: .33 });
  }
  const notch = new THREE.BoxGeometry(.12, .42, .11);
  for (const x of [-18.33, 18.33]) {
    for (const y of [-7.8, -7.2, -6.6, 6.6, 7.2, 7.8]) {
      solid(notch, '#52a6a5', x, y, .11, { metalness: .35 });
    }
  }
  const start = new THREE.TorusGeometry(.64, .08, 8, 30);
  const core = new THREE.OctahedronGeometry(.36);
  const collectorBase = bevel(2.98, .98, .24, .095);
  const receiver = new THREE.TorusGeometry(.33, .043, 6, 20);
  const drain = new THREE.TorusGeometry(.34, .075, 8, 20);
  const markerMaterial = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const markers = new THREE.Group();
  root.add(markers);
  const cursor = new THREE.Mesh(new THREE.RingGeometry(.45, .53, 4, 1, Math.PI / 4), new THREE.MeshBasicMaterial({
    color: '#fff8d5', transparent: true, opacity: .9
  }));
  root.add(cursor);

  const tile = bevel(.96, .96, .5, .13);
  const grain = new THREE.DodecahedronGeometry(.4, 0);
  const orb = new THREE.SphereGeometry(.43, 10, 7);
  const bins = {};
  for (const [raw, spec] of Object.entries(materials)) {
    const kind = Number(raw);
    const geometry = kind === SAND || kind === GLASS ? grain : kind === WATER || kind === LAVA ? orb : tile;
    const material = new THREE.MeshStandardMaterial({
      roughness: spec.roughness,
      metalness: kind === BRICK ? .48 : .14,
      emissive: kind === LAVA ? color('#ae230a') : kind === WATER ? color('#0c5c67') : color('#030811'),
      emissiveIntensity: kind === LAVA ? .68 : .32
    });
    const instances = new THREE.InstancedMesh(geometry, material, WIDTH * HEIGHT);
    instances.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    instances.frustumCulled = false;
    instances.count = 0;
    root.add(instances);
    bins[kind] = { base: color(spec.color), instances };
  }
  const sparks = new THREE.InstancedMesh(new THREE.OctahedronGeometry(.14), new THREE.MeshBasicMaterial(), 260);
  sparks.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  sparks.frustumCulled = false;
  sparks.count = 0;
  root.add(sparks);

  const dummy = new THREE.Object3D();
  const tint = new THREE.Color();
  const projection = new THREE.Vector3();
  const raycaster = new THREE.Raycaster();
  const plane = new THREE.Plane();
  const normal = new THREE.Vector3();
  const particles = [];
  const labels = [];
  let previous, previousGrid, version, size, shake = 0, hovered = null, elapsed = 0;

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const area = stage.getBoundingClientRect();
    if (size?.width !== rect.width || size?.height !== rect.height) gpu.setSize(rect.width, rect.height, false);
    const pixels = Math.min(area.width / 40, area.height / 25.5);
    if (!pixels) return;
    const ox = (area.left - rect.left + area.width / 2) / pixels;
    const oy = (area.top - rect.top + area.height / 2) / pixels;
    camera.left = -ox;
    camera.right = rect.width / pixels - ox;
    camera.top = oy;
    camera.bottom = oy - rect.height / pixels;
    camera.updateProjectionMatrix();
    size = rect;
  }

  function addMarker(geometry, value, x, y, z) {
    const material = markerMaterial.clone();
    material.color.set(value);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(worldX(x), worldY(y), z);
    markers.add(mesh);
    return mesh;
  }

  function refreshMarkers(game) {
    for (const item of [...markers.children]) {
      item.material.dispose();
      item.removeFromParent();
    }
    for (const lane of game.lanes) {
      const tint = materials[lane.kind].color;
      const nozzle = addMarker(start, tint, lane.x, lane.y - .95, .64);
      nozzle.material.toneMapped = false;
      const gem = addMarker(core, tint, lane.x, lane.y - .95, .64);
      gem.userData.spin = true;
      const plate = addMarker(collectorBase, '#233e48', lane.end, lane.bottom, .07);
      plate.material.color.lerp(color(tint), .19);
      for (let x = lane.end - 1; x <= lane.end + 1; x++) {
        const ring = addMarker(receiver, tint, x, lane.bottom, .24);
        ring.material.toneMapped = false;
      }
      if (lane.drain) addMarker(drain, '#f24161', ...lane.drain, .13);
    }
  }

  function rebuild(game) {
    const counts = new Uint16Array(8);
    for (let y = 0; y < HEIGHT; y++) {
      for (let x = 0; x < WIDTH; x++) {
        const kind = game.grid[x + y * WIDTH];
        if (kind === AIR) continue;
        const bin = bins[kind];
        const variation = randomTile(x, y);
        const moving = kind >= SAND && kind <= LAVA;
        const offset = moving ? (variation - .5) * .19 : 0;
        dummy.position.set(worldX(x) + offset, worldY(y) - offset, moving ? .46 + variation * .12 : kind === STONE ? .23 : .29);
        dummy.rotation.set(moving ? variation : 0, moving ? variation * 2 : 0, moving ? variation * 5 : 0);
        dummy.scale.setScalar(moving ? .87 + variation * .24 : .98);
        dummy.updateMatrix();
        tint.copy(bin.base).multiplyScalar(.66 + variation * .42);
        if (kind === STONE && (y === 0 || y === HEIGHT - 1 || x === 0 || x === WIDTH - 1)) tint.multiplyScalar(.61);
        const instance = counts[kind]++;
        bin.instances.setMatrixAt(instance, dummy.matrix);
        bin.instances.setColorAt(instance, tint);
      }
    }
    for (const [kind, bin] of Object.entries(bins)) {
      bin.instances.count = counts[kind];
      bin.instances.instanceMatrix.needsUpdate = true;
      if (bin.instances.instanceColor) bin.instances.instanceColor.needsUpdate = true;
    }
  }

  function project(x, y, z) {
    root.localToWorld(projection.set(x, y, z)).project(camera);
    return [(projection.x + 1) * size.width / 2, (1 - projection.y) * size.height / 2];
  }

  function emit(event) {
    if (event.type === 'victory' || event.type === 'gameover') {
      shake = event.type === 'victory' ? .15 : .38;
      return;
    }
    const x = worldX(event.x);
    const y = worldY(event.y);
    const value = materials[event.kind]?.color ?? '#fff1cf';
    const count = event.complete ? 24 : event.type === 'catch' ? 3 : 10;
    if (event.type === 'dig' || event.type === 'react' || event.type === 'spill') shake = Math.max(shake, .13);
    for (let i = 0; i < count && particles.length < 260; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 2 + Math.random() * 7;
      particles.push({
        x, y, z: .85 + Math.random() * .6, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed + 2,
        life: .22 + Math.random() * .46, value
      });
    }
    if (event.complete || event.type === 'spill' || (event.points && event.combo % 4 === 0)) {
      const label = document.createElement('span');
      label.textContent = event.complete ? 'Collector full' : event.type === 'spill' ? 'Leak −1' : `+${event.points} · ${event.combo}×`;
      label.style.color = event.type === 'spill' ? '#ff8f95' : value;
      effects.append(label);
      labels.push({ label, x, y, life: .85 });
    }
  }

  function draw(game, dt, live, cell, reducedMotion) {
    if (!size) resize();
    if (!size) return;
    elapsed += dt;
    if (previousGrid !== game.grid) {
      refreshMarkers(game);
      particles.length = 0;
      for (const item of labels.splice(0)) item.label.remove();
      shake = 0;
    }
    if (previous !== game || version !== game.version) rebuild(game);
    previous = game;
    previousGrid = game.grid;
    version = game.version;
    for (const marker of markers.children) {
      if (marker.userData.spin) marker.rotation.set(elapsed * 1.2, elapsed * 2, .5);
    }
    if (hovered) cursor.material.color.set(hovered);
    cursor.visible = live && !!cell;
    if (cursor.visible) cursor.position.set(worldX(cell.x), worldY(cell.y), .98);
    shake = Math.max(0, shake - dt * .8);
    root.position.set(reducedMotion ? 0 : Math.sin(elapsed * 75) * shake, reducedMotion ? 0 : Math.cos(elapsed * 59) * shake * .44, 0);
    let count = 0;
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy -= 12 * dt;
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(p.life * 11, p.life * 6, 0);
      dummy.scale.setScalar(Math.min(1.6, p.life * 4));
      dummy.updateMatrix();
      sparks.setMatrixAt(count, dummy.matrix);
      sparks.setColorAt(count++, tint.set(p.value));
    }
    sparks.count = count;
    sparks.instanceMatrix.needsUpdate = true;
    if (sparks.instanceColor) sparks.instanceColor.needsUpdate = true;
    for (let i = labels.length - 1; i >= 0; i--) {
      const label = labels[i];
      label.life -= dt;
      if (label.life <= 0) {
        label.label.remove();
        labels.splice(i, 1);
        continue;
      }
      const [x, y] = project(label.x, label.y + 1.5 * (.85 - label.life), 1);
      label.label.style.transform = `translate(${x}px, ${y}px) translate(-50%, -110%)`;
      label.label.style.opacity = Math.min(1, label.life * 5);
    }
    gpu.render(scene, camera);
  }

  function pick(clientX, clientY) {
    if (!size) return null;
    raycaster.setFromCamera({
      x: 2 * (clientX - size.left) / size.width - 1,
      y: 1 - 2 * (clientY - size.top) / size.height
    }, camera);
    normal.set(0, 0, 1).applyQuaternion(root.quaternion);
    plane.setFromNormalAndCoplanarPoint(normal, root.localToWorld(projection.set(0, 0, .46)));
    if (!raycaster.ray.intersectPlane(plane, projection)) return null;
    root.worldToLocal(projection);
    const x = Math.round(projection.x + (WIDTH - 1) / 2);
    const y = Math.round((HEIGHT - 1) / 2 - projection.y);
    return x > 0 && x < WIDTH - 1 && y > 0 && y < HEIGHT - 1 ? { x, y } : null;
  }

  return { draw, resize, emit, pick, setBrushColor: value => { hovered = value; } };
}

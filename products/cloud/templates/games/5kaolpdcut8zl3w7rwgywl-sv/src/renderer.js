import * as THREE from '../vendor/three.module.min.js';
import { BOARD_RADIUS, LINK_RULES, PALETTES, TOOLS } from './config.js';

const TAU = Math.PI * 2;
const Y_AXIS = new THREE.Vector3(0, 1, 0);

function randomSource(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function surfaceTexture(palette, seed, stellar = false) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  const pixels = ctx.createImageData(canvas.width, canvas.height);
  const random = randomSource(seed);
  const colors = palette.slice(0, 3).map(hex => hex.match(/\w\w/g).map(value => parseInt(value, 16)));
  for (let y = 0; y < canvas.height; y++) {
    const v = y / (canvas.height - 1);
    for (let x = 0; x < canvas.width; x++) {
      const u = TAU * x / canvas.width;
      const fold = 0.046 * Math.sin(u * 2 + v * 7) + 0.023 * Math.sin(u * 5 - v * 19);
      const main = 0.5 + 0.5 * Math.sin((v + fold) * (stellar ? 60 : 35) + Math.cos(u * 3 + v * 15));
      const streak = Math.sin(v * 210 + Math.sin(u * 9 + v * 40) * 2) * 0.09;
      const mottling = Math.sin(u * 19 + v * 80) * Math.cos(u * 13 - v * 97) * 0.1;
      const blend = THREE.MathUtils.clamp(main * 0.65 + streak + mottling + random() * 0.13, 0, 1);
      const offset = (y * canvas.width + x) * 4;
      for (let ch = 0; ch < 3; ch++) {
        pixels.data[offset + ch] = THREE.MathUtils.lerp(colors[1][ch], colors[0][ch], blend)
          + (colors[2][ch] - colors[0][ch]) * Math.pow(blend, 3);
      }
      pixels.data[offset + 3] = 255;
    }
  }
  ctx.putImageData(pixels, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.anisotropy = 4;
  return texture;
}

function glowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(0.18, 'rgba(255,255,255,.55)');
  gradient.addColorStop(0.45, 'rgba(255,255,255,.12)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(canvas);
}

function orbitLine(radius, color, opacity, segments = 112) {
  const vertices = Array.from({ length: segments }, (_, i) => {
    const angle = TAU * i / segments;
    return new THREE.Vector3(radius * Math.cos(angle), 0, radius * Math.sin(angle));
  });
  return new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(vertices),
    new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false }));
}

function ring(inner, outer, color, alpha = 0.7) {
  const material = new THREE.ShaderMaterial({
    side: THREE.DoubleSide, transparent: true, depthWrite: false,
    uniforms: { inner: { value: inner }, outer: { value: outer }, tint: { value: new THREE.Color(color) }, alpha: { value: alpha }, time: { value: 0 } },
    vertexShader: `
      varying vec2 plane;
      void main() {
        plane = position.xy;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      varying vec2 plane;
      uniform float inner, outer, alpha, time;
      uniform vec3 tint;
      void main() {
        float t = (length(plane) - inner) / (outer - inner);
        float angle = atan(plane.y, plane.x);
        float bands = .42 + .18 * sin(t * 87.) + .16 * sin(t * 207.) + .19 * sin(t * 31.);
        float edges = smoothstep(0., .11, t) * (1. - smoothstep(.83, 1., t));
        float gap = 1. - .9 * (smoothstep(.58,.60,t) - smoothstep(.62,.64,t));
        float sheen = .48 + .52 * pow(.5 + .5 * sin(angle + time + .6), 2.);
        gl_FragColor = vec4(tint * (.7 + sheen) + .25 * bands, bands * edges * gap * sheen * alpha);
        #include <colorspace_fragment>
      }`,
  });
  return new THREE.Mesh(new THREE.RingGeometry(inner, outer, 144), material);
}

export function createRenderer(canvas) {
  const gl = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
  gl.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
  gl.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#080614');
  let backdrop;
  const camera = new THREE.PerspectiveCamera(39, 1, 0.1, 240);
  const plane = new THREE.Plane(Y_AXIS, 0);
  const raycaster = new THREE.Raycaster();
  const aim = new THREE.Vector2();
  const hit = new THREE.Vector3();
  const projected = new THREE.Vector3();
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const textures = PALETTES.map((palette, index) => surfaceTexture(palette, 318 + index));
  const sunTexture = surfaceTexture(['#ffb94d', '#d64b24', '#fff8c6'], 125, true);
  const soft = glowTexture();
  const sphere = new THREE.SphereGeometry(1, 48, 32);
  const pebble = new THREE.IcosahedronGeometry(1, 1);
  const cells = pebble.attributes.position;
  for (let i = 0; i < cells.count; i++) {
    const scale = 0.8 + 0.2 * Math.sin(cells.getX(i) * 45 + cells.getY(i) * 144 + cells.getZ(i) * 26);
    cells.setXYZ(i, cells.getX(i) * scale, cells.getY(i) * scale, cells.getZ(i) * scale);
  }
  pebble.computeVertexNormals();
  const capsule = new THREE.CapsuleGeometry(0.5, 0.6, 5, 9);

  const keyLight = new THREE.DirectionalLight('#ddd4ff', 2.9);
  keyLight.position.set(-6, 8, 7);
  const edgeLight = new THREE.DirectionalLight('#806aff', 3.1);
  edgeLight.position.set(6, 3, -8);
  scene.add(new THREE.HemisphereLight('#9f9eda', '#342050', 1.35), keyLight, edgeLight);

  function glow(color, size, opacity) {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: soft, color, opacity, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    sprite.scale.setScalar(size);
    return sprite;
  }

  function atmosphere(radius, color) {
    return new THREE.Mesh(sphere, new THREE.ShaderMaterial({
      blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, side: THREE.BackSide,
      uniforms: { tint: { value: new THREE.Color(color) } },
      vertexShader: `
        varying vec3 normalView, direction;
        void main() {
          vec4 view = modelViewMatrix * vec4(position * ${(radius * 1.09).toFixed(4)}, 1.);
          normalView = normalize(normalMatrix * normal);
          direction = -view.xyz;
          gl_Position = projectionMatrix * view;
        }`,
      fragmentShader: `
        varying vec3 normalView, direction;
        uniform vec3 tint;
        void main() {
          float horizon = 1. - abs(dot(normalize(normalView), normalize(direction)));
          gl_FragColor = vec4(tint, pow(horizon, 3.7) * .85);
          #include <colorspace_fragment>
        }`,
    }));
  }

  function body(type, radius, variant = 0, ringed = false) {
    const group = new THREE.Group();
    const palette = PALETTES[variant % PALETTES.length];
    const mesh = (geometry, material, size) => {
      const item = new THREE.Mesh(geometry, material);
      item.scale.setScalar(size);
      group.add(item);
      return item;
    };

    if (type === 'planet') {
      const globe = mesh(sphere, new THREE.MeshPhysicalMaterial({
        map: textures[variant % textures.length], roughness: 0.56, clearcoat: 0.8,
        clearcoatRoughness: 0.5, metalness: 0.16, emissive: palette[1], emissiveIntensity: 0.17,
      }), radius);
      globe.rotation.z = -0.16;
      group.userData.spin = globe;
      group.add(atmosphere(radius, palette[3]), glow(palette[3], radius * 5.6, 0.25));
      if (ringed) {
        const band = ring(radius * 1.35, radius * 2.18, palette[2], 0.95);
        band.rotation.set(-1.29, -0.47, -0.1);
        group.add(band);
      }
    } else if (type === 'star') {
      const core = mesh(sphere, new THREE.MeshBasicMaterial({ map: sunTexture, color: '#fff0bc' }), radius);
      group.userData.spin = core;
      const halo = glow('#ff7b35', radius * 8.5, 0.78);
      group.userData.halo = halo;
      group.add(halo, glow('#ffd393', radius * 4.5, 0.66), atmosphere(radius, '#ffbb67'));
    } else if (type === 'blackhole') {
      mesh(sphere, new THREE.MeshBasicMaterial({ color: '#020108' }), radius * 0.84);
      const disk = ring(radius * 0.91, radius * 2.72, '#e181ff', 1.4);
      disk.rotation.set(-1.22, -0.23, 0);
      group.add(disk, atmosphere(radius, '#ed9aff'), glow('#ad65ff', radius * 7.2, 0.62));
      group.userData.disk = disk;
    } else if (type === 'asteroid') {
      const rock = mesh(pebble, new THREE.MeshStandardMaterial({
        color: variant % 2 ? '#d99b89' : '#a38cb6', metalness: 0.45, roughness: 0.77, flatShading: true,
      }), radius);
      rock.scale.set(radius * 1.17, radius * 0.77, radius);
      group.userData.spin = rock;
    } else {
      const suit = new THREE.MeshStandardMaterial({ color: '#dbfff7', roughness: 0.38, metalness: 0.28 });
      const visor = new THREE.MeshStandardMaterial({ color: '#4ebec0', emissive: '#1d7279', emissiveIntensity: 0.7, metalness: 0.54, roughness: 0.2 });
      const torso = mesh(capsule, suit, radius * 0.7);
      torso.scale.x *= 0.85;
      const head = mesh(sphere, suit, radius * 0.4);
      head.position.y = radius * 0.66;
      const glass = mesh(sphere, visor, radius * 0.31);
      glass.position.set(0, radius * 0.66, radius * 0.23);
      for (const side of [-1, 1]) {
        const arm = mesh(capsule, suit, radius * 0.27);
        arm.position.set(side * radius * 0.45, 0, 0);
        arm.rotation.z = side * 0.29;
        const leg = mesh(capsule, suit, radius * 0.29);
        leg.position.set(side * radius * 0.2, -radius * 0.55, 0);
      }
      group.add(glow('#76edeb', radius * 5, 0.34));
    }
    group.userData.baseRadius = radius;
    return group;
  }

  function dispose(node) {
    node.traverse(item => {
      if (item.geometry && ![sphere, pebble, capsule].includes(item.geometry)) item.geometry.dispose();
      item.material?.dispose();
    });
    node.removeFromParent();
  }

  const title = new THREE.Group();
  const hero = body('planet', 3.22, 0, true);
  title.add(hero);
  const moon = body('planet', 0.73, 1);
  const ember = body('star', 0.5);
  title.add(moon, ember);
  const titleChart = new THREE.Group();
  titleChart.rotation.set(0, 0, -0.14);
  for (const [radius, opacity] of [[7.4, 0.28], [9.15, 0.17], [10.8, 0.1]]) titleChart.add(orbitLine(radius, '#aa91ff', opacity));
  title.add(titleChart);
  const rand = randomSource(715);
  for (let i = 0; i < 37; i++) {
    const angle = rand() * TAU;
    const radius = 4.8 + rand() * 5.3;
    const fragment = body('asteroid', 0.025 + rand() * 0.13, i);
    fragment.position.set(Math.cos(angle) * radius, (rand() - 0.5) * 2, Math.sin(angle) * radius);
    fragment.rotation.set(rand() * TAU, rand() * TAU, rand());
    titleChart.add(fragment);
  }
  scene.add(title);

  const starField = new Float32Array(840 * 3);
  const starColors = new Float32Array(starField.length);
  for (let i = 0; i < starField.length; i += 3) {
    const y = rand() * 2 - 1;
    const angle = rand() * TAU;
    starField[i] = Math.sqrt(1 - y * y) * Math.cos(angle) * 108;
    starField[i + 1] = y * 108;
    starField[i + 2] = Math.sqrt(1 - y * y) * Math.sin(angle) * 108;
    const value = 0.25 + rand() * 0.58;
    starColors.set([value * 0.78, value * 0.68, value], i);
  }
  const stars = new THREE.BufferGeometry();
  stars.setAttribute('position', new THREE.BufferAttribute(starField, 3));
  stars.setAttribute('color', new THREE.BufferAttribute(starColors, 3));
  scene.add(new THREE.Points(stars, new THREE.PointsMaterial({
    size: 1.5, map: soft, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  })));

  const board = new THREE.Group();
  const grid = new THREE.GridHelper(44, 22, '#8876d2', '#594b90');
  grid.geometry.computeBoundingSphere();
  const gridPositions = grid.geometry.attributes.position;
  for (let i = 0; i < gridPositions.count; i += 2) {
    const x = gridPositions.getX(i);
    const z = gridPositions.getZ(i);
    const vertical = x === gridPositions.getX(i + 1);
    const limit = Math.sqrt(Math.max(0, BOARD_RADIUS ** 2 - (vertical ? x * x : z * z)));
    if (vertical) {
      gridPositions.setZ(i, -limit);
      gridPositions.setZ(i + 1, limit);
    } else {
      gridPositions.setX(i, -limit);
      gridPositions.setX(i + 1, limit);
    }
  }
  grid.position.y = -0.16;
  grid.material.transparent = true;
  grid.material.opacity = 0.19;
  grid.material.depthWrite = false;
  board.add(grid);
  for (const radius of [3, 6, 9, 12, 16, 19, 22]) board.add(orbitLine(radius, '#8e79dc', radius === 22 ? 0.45 : 0.22));
  const marker = orbitLine(1, '#dafc86', 0.78, 40);
  const range = orbitLine(1, '#c4a9ff', 0.35, 100);
  const preview = orbitLine(1, '#dafc86', 0.88, 40);
  preview.visible = false;
  board.add(marker, range, preview);
  scene.add(board);

  const ships = new Map();
  let boundObjects = [];
  let titleMode = true;
  let width = 1;
  let height = 1;
  let azimuth = 0.15;
  let tilt = 0.93;
  let zoom = 1;
  let shake = 0;
  let animationTime = 0;
  let particles = [];
  let markersFor = [];

  function resize() {
    const box = canvas.getBoundingClientRect();
    width = Math.max(1, box.width);
    height = Math.max(1, box.height);
    gl.setSize(width, height, false);
    if (backdrop) {
      const scale = (width / height) / (backdrop.image.width / backdrop.image.height);
      backdrop.repeat.set(Math.min(1, scale), Math.min(1, 1 / scale));
      backdrop.offset.set((1 - backdrop.repeat.x) * 0.5, (1 - backdrop.repeat.y) * 0.5);
    }
  }

  new THREE.TextureLoader().load('./assets/bg.jpg', texture => {
    backdrop = texture;
    texture.colorSpace = THREE.SRGBColorSpace;
    scene.background = texture;
    scene.backgroundIntensity = 0.82;
    resize();
  }, undefined, () => {});

  function cameraUpdate(time) {
    const wide = width / height > 0.9;
    const orbit = titleMode ? (reduced ? 0.25 : 0.24 + Math.sin(time * 0.21) * 0.1) : azimuth;
    const elevation = titleMode ? 0.49 : tilt;
    const distance = titleMode ? (wide ? 27 : 33) : (wide ? 35 : 62) * zoom;
    const tremor = reduced ? 0 : 0.18 * shake;
    const centerX = titleMode && wide ? 0.70 : 0.5;
    const centerY = titleMode ? (wide ? 0.51 : 0.53) : 0.49;
    camera.setViewOffset(width, height, width * (0.5 - centerX), height * (0.5 - centerY), width, height);
    camera.position.set(Math.sin(orbit) * Math.cos(elevation) * distance + Math.sin(time * 170) * tremor,
      Math.sin(elevation) * distance + Math.cos(time * 133) * tremor, Math.cos(orbit) * Math.cos(elevation) * distance);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
  }

  function sync(game) {
    const current = new Set(game.objects.map(object => object.id));
    for (const [id, record] of ships) {
      if (current.has(id)) continue;
      dispose(record.group);
      record.orbit && dispose(record.orbit);
      ships.delete(id);
    }
    boundObjects = game.objects;
    for (const object of boundObjects) {
      if (!ships.has(object.id)) {
        const group = body(object.type, TOOLS[object.type].size, object.id, object.type === 'planet' && object.id % 3 === 2);
        ships.set(object.id, { group, anchor: null, orbit: null });
        board.add(group);
      }
      const record = ships.get(object.id);
      if (record.anchor === object.anchor) continue;
      if (record.orbit) dispose(record.orbit);
      record.orbit = null;
      record.anchor = object.anchor;
      const origin = boundObjects.find(item => item.id === object.anchor);
      if (origin) {
        record.orbit = orbitLine(Math.hypot(origin.x - object.x, origin.z - object.z), TOOLS[object.type].color, 0.48);
        board.add(record.orbit);
      }
    }
  }

  function localBurst(object, strength) {
    const count = strength > 1 ? 55 : 29;
    const vertices = new Float32Array(count * 3);
    const speeds = [];
    for (let i = 0; i < count; i++) {
      const angle = rand() * TAU;
      const velocity = 1.7 + rand() * (5 + strength);
      speeds.push(Math.cos(angle) * velocity, rand() * 2.8, Math.sin(angle) * velocity);
      vertices.set([object.x, 0.45, object.z], i * 3);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(vertices, 3));
    const p = new THREE.Points(geometry, new THREE.PointsMaterial({
      map: soft, color: strength ? '#e1ff9c' : TOOLS[object.type].color, size: 0.28,
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    p.frustumCulled = false;
    board.add(p);
    particles.push({ p, speeds, at: 0 });
    shake = strength ? Math.min(2.4, 1 + strength * 0.5) : 0.35;
  }

  function positionObjects(time, game) {
    const positions = new Map();
    function findPosition(object) {
      if (positions.has(object.id)) return positions.get(object.id);
      const record = ships.get(object.id);
      const anchor = boundObjects.find(entry => entry.id === object.anchor);
      let x = object.x;
      let z = object.z;
      if (anchor) {
        const origin = findPosition(anchor);
        const angle = (time - Math.max(anchor.born, object.born)) * (object.type === 'human' ? 0.52 : 0.17) * (reduced ? 0.3 : 1);
        const dx = object.x - anchor.x;
        const dz = object.z - anchor.z;
        x = origin.x + Math.cos(angle) * dx - Math.sin(angle) * dz;
        z = origin.z + Math.sin(angle) * dx + Math.cos(angle) * dz;
        record.orbit?.position.set(origin.x, 0.12, origin.z);
      }
      const radius = TOOLS[object.type].size;
      const age = time - object.born;
      const y = radius * 0.75 + Math.sin(time * 1.35 + object.id) * 0.13;
      record.group.position.set(x, y, z);
      const scale = reduced ? 1 : THREE.MathUtils.clamp(1 - Math.exp(-Math.max(age, 0) * 13), 0.25, 1);
      record.group.scale.setScalar(scale);
      const { spin, halo, disk } = record.group.userData;
      if (spin) spin.rotation.y = time * (object.type === 'asteroid' ? 0.44 : 0.17);
      if (halo) halo.material.opacity = 0.7 + Math.sin(time * 2.5) * 0.12;
      if (disk) disk.material.uniforms.time.value = time * 1.8;
      if (object.type === 'human') record.group.rotation.y = -time * 0.42;
      positions.set(object.id, record.group.position);
      return record.group.position;
    }
    boundObjects.forEach(findPosition);
    const rule = LINK_RULES[game.selected];
    const anchors = rule ? boundObjects.filter(object => object.type === rule.anchor) : [];
    const latest = anchors.at(-1);
    range.visible = Boolean(latest) && game.phase === 'playing';
    if (range.visible) {
      range.position.set(latest.x, 0.025, latest.z);
      range.scale.setScalar(rule.range);
      range.material.color.set(TOOLS[game.selected].color);
    }
    marker.visible = Boolean(boundObjects.length);
    marker.position.set(game.cursor.x, 0.03, game.cursor.z);
    marker.scale.setScalar((boundObjects.at(-1)?.type ? TOOLS[boundObjects.at(-1).type].size : 1) + 0.34);
  }

  function render(game, dt) {
    animationTime += dt;
    const time = animationTime;
    titleMode = game.phase === 'ready';
    title.visible = titleMode;
    board.visible = !titleMode;
    cameraUpdate(time);
    if (titleMode) {
      hero.userData.spin.rotation.y = time * 0.13;
      titleChart.rotation.y = time * 0.043;
      moon.position.set(-4.72 + Math.sin(time * 0.29) * 0.19, 1.1, 1.15);
      moon.userData.spin.rotation.y = time * 0.19;
      ember.position.set(4.96, -1.19 + Math.sin(time * 0.34) * 0.13, -0.06);
      markersFor = [moon.position, ember.position];
    } else {
      positionObjects(game.time, game);
      shake = Math.max(0, shake - dt * 4.9);
      particles = particles.filter(item => {
        item.at += dt;
        if (item.at > 0.68) {
          dispose(item.p);
          return false;
        }
        const position = item.p.geometry.attributes.position;
        for (let i = 0; i < item.speeds.length; i++) position.array[i] += item.speeds[i] * dt;
        position.needsUpdate = true;
        item.p.material.opacity = 1 - item.at / 0.68;
        return true;
      });
    }
    gl.render(scene, camera);
  }

  function project(x, y, z) {
    projected.set(x, y, z).project(camera);
    return { x: (projected.x + 1) * width / 2, y: (1 - projected.y) * height / 2 };
  }

  resize();
  addEventListener('resize', resize);
  return {
    render, sync, project, burst: localBurst,
    labels: () => markersFor.map(point => project(point.x, point.y, point.z)),
    reset(game) {
      for (const record of ships.values()) {
        dispose(record.group);
        if (record.orbit) dispose(record.orbit);
      }
      ships.clear();
      particles.forEach(item => dispose(item.p));
      particles = [];
      azimuth = 0.15;
      tilt = 0.93;
      zoom = game.mode === 'sandbox' ? 1.12 : 1 + game.index * 0.034;
      shake = 0;
      preview.visible = false;
      sync(game);
    },
    pointAt(clientX, clientY) {
      const box = canvas.getBoundingClientRect();
      aim.set((clientX - box.left) / width * 2 - 1, 1 - (clientY - box.top) / height * 2);
      raycaster.setFromCamera(aim, camera);
      if (!raycaster.ray.intersectPlane(plane, hit)) return null;
      return { x: hit.x, z: hit.z };
    },
    hover(point, type, allowed) {
      preview.visible = Boolean(point);
      if (!point) return;
      preview.position.set(point.x, 0.08, point.z);
      preview.scale.setScalar(TOOLS[type].size + 0.18);
      preview.material.color.set(allowed ? TOOLS[type].color : '#ff7286');
    },
    rotate(dx, dy) {
      azimuth -= dx * 0.009;
      tilt = THREE.MathUtils.clamp(tilt + dy * 0.008, 0.4, 1.43);
    },
    zoom(factor) {
      zoom = THREE.MathUtils.clamp(zoom * factor, 0.58, 1.62);
    },
  };
}

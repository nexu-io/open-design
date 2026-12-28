import * as THREE from '../vendor/three.module.min.js';
import { PALETTES, TRACK } from './config.js';

const box = new THREE.BoxGeometry(1, 1, 1);
const sphere = new THREE.SphereGeometry(1, 24, 16);
const cylinder = new THREE.CylinderGeometry(1, 1, 1, 24);
const frustum = new THREE.CylinderGeometry(0.49, 1, 1, 32, 1);
const crystal = new THREE.OctahedronGeometry(1);
const ring = new THREE.TorusGeometry(1, 0.055, 10, 40);
const plane = new THREE.PlaneGeometry(1, 1);
const gold = lacquer(0xffc475, 0.38);
const paleGold = lacquer(0xffe6b1, 0.21);
const leather = lacquer(0x331629, 0.23);
const skin = lacquer(0xc17b57, 0.43);
const hair = lacquer(0x321b36, 0.37);
const hairLight = lacquer(0x633349, 0.32);
const pearl = lacquer(0xffe5ea, 0.25);
const stone = lacquer(0x502743, 0.31);
const crystalMat = lacquer(0x8eeaff, 0.14, 0x217598);
const mud = lacquer(0x472235, 0.19);
const mudGlint = lacquer(0xa45a69, 0.36);
const jewel = lacquer(0xff95c7, 0.18, 0xa32b69);

function lacquer(color, roughness = 0.28, emissive = 0x000000) {
  return new THREE.MeshPhysicalMaterial({
    color, roughness, metalness: 0.12, clearcoat: 0.65, clearcoatRoughness: 0.22,
    emissive, emissiveIntensity: 0.46,
  });
}

function mesh(parent, geometry, material, x, y, z, sx = 1, sy = sx, sz = sx) {
  const model = new THREE.Mesh(geometry, material);
  model.position.set(x, y, z);
  model.scale.set(sx, sy, sz);
  parent.add(model);
  return model;
}

function group(parent, x = 0, y = 0, z = 0) {
  const node = new THREE.Group();
  node.position.set(x, y, z);
  parent.add(node);
  return node;
}

function batchScenery(parent) {
  parent.updateMatrixWorld(true);
  const batches = new Map();
  parent.traverse(model => {
    if (!model.isMesh) return;
    const id = `${model.geometry.id}/${model.material.id}`;
    if (!batches.has(id)) batches.set(id, []);
    batches.get(id).push(model);
  });
  parent.clear();
  for (const models of batches.values()) {
    const { geometry, material } = models[0];
    const batch = new THREE.InstancedMesh(geometry, material, models.length);
    models.forEach((model, index) => batch.setMatrixAt(index, model.matrixWorld));
    parent.add(batch);
  }
}

function texture(draw) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  draw(canvas.getContext('2d'));
  return new THREE.CanvasTexture(canvas);
}

function createFigure(parent) {
  const root = group(parent);
  const body = group(root, 0, 1.11);
  const outfit = lacquer(0xb92f70, 0.24, 0x25111f);
  const trim = lacquer(0xffd7b5, 0.21);
  mesh(body, sphere, outfit, 0, 0.36, 0, 0.269, 0.34, 0.164);
  mesh(body, sphere, skin, 0, 0.63, -0.005, 0.23, 0.103, 0.13);
  for (const side of [-1, 1]) {
    mesh(body, sphere, outfit, side * 0.102, 0.49, -0.07, 0.148, 0.155, 0.135);
    mesh(body, box, trim, side * 0.173, 0.589, -0.106, 0.028, 0.138, 0.024).rotation.z = side * -0.27;
  }
  mesh(body, frustum, outfit, 0, 0.035, 0.022, 0.43, 0.48, 0.269);
  mesh(body, frustum, outfit, 0, 0.009, 0.019, 0.393, 0.28, 0.272);
  mesh(body, frustum, trim, 0, -0.206, 0.022, 0.443, 0.025, 0.273);
  mesh(body, frustum, trim, 0, 0.252, 0, 0.224, 0.062, 0.181);
  mesh(body, crystal, jewel, 0, 0.25, -0.185, 0.065, 0.058, 0.03);

  const head = group(body, 0, 0.753);
  mesh(head, cylinder, skin, 0, -0.038, 0, 0.073, 0.2, 0.065);
  const ponytail = mesh(head, sphere, hair, 0.06, 0.023, 0.231, 0.151, 0.34, 0.133);
  ponytail.rotation.z = 0.22;
  mesh(head, sphere, hair, 0, 0.223, 0.059, 0.229, 0.27, 0.218);
  mesh(head, sphere, skin, 0, 0.2, -0.04, 0.183, 0.23, 0.163);
  const bangs = mesh(head, sphere, hair, -0.018, 0.377, -0.059, 0.215, 0.103, 0.16);
  bangs.rotation.z = -0.25;
  mesh(head, sphere, hairLight, -0.061, 0.408, -0.044, 0.137, 0.03, 0.127).rotation.z = -0.25;
  for (const side of [-1, 1]) {
    mesh(head, sphere, skin, side * 0.177, 0.174, -0.044, 0.039, 0.055, 0.034);
    mesh(head, sphere, pearl, side * 0.076, 0.235, -0.183, 0.041, 0.023, 0.012);
    mesh(head, sphere, hair, side * 0.071, 0.232, -0.192, 0.017, 0.021, 0.013);
    mesh(head, sphere, hair, side * 0.077, 0.278, -0.182, 0.042, 0.009, 0.008).rotation.z = side * -0.13;
    mesh(head, sphere, gold, side * 0.19, 0.123, -0.056, 0.027, 0.035, 0.02);
  }
  mesh(head, sphere, skin, 0, 0.17, -0.195, 0.029, 0.039, 0.031);
  mesh(head, sphere, jewel, 0, 0.109, -0.174, 0.041, 0.017, 0.013);
  const tiara = group(head, 0, 0.461, -0.034);
  mesh(tiara, ring, gold, 0, 0, 0, 0.178, 0.178, 0.25).rotation.x = Math.PI / 2;
  for (let i = -2; i <= 2; i++) {
    mesh(tiara, crystal, i === 0 ? jewel : paleGold, i * 0.06, 0.036, -0.146 + Math.abs(i) * 0.015,
      0.029, 0.099 - Math.abs(i) * 0.025, 0.025);
  }
  const clutch = group(body, -0.43, -0.11, -0.23);
  mesh(clutch, box, gold, 0, 0, 0, 0.22, 0.13, 0.09);
  mesh(clutch, crystal, jewel, 0, 0, -0.051, 0.048, 0.042, 0.015);
  const arms = [];
  const legs = [];
  for (const side of [-1, 1]) {
    const arm = group(body, side * 0.248, 0.565);
    mesh(arm, sphere, skin, 0, -0.161, 0, 0.075, 0.226, 0.081);
    const elbow = group(arm, 0, -0.336);
    mesh(elbow, sphere, skin, 0, -0.134, 0, 0.058, 0.173, 0.056);
    mesh(elbow, cylinder, gold, 0, -0.249, 0, 0.06, 0.036, 0.06);
    mesh(elbow, sphere, skin, 0, -0.29, -0.013, 0.061, 0.087, 0.044);
    arms.push({ arm, elbow, side });

    const leg = group(root, side * 0.128, 1.02, 0.009);
    mesh(leg, sphere, skin, 0, -0.206, 0, 0.109, 0.275, 0.111);
    const knee = group(leg, 0, -0.434);
    mesh(knee, sphere, skin, 0, -0.188, 0, 0.083, 0.248, 0.089);
    mesh(knee, sphere, leather, 0, -0.438, -0.075, 0.093, 0.086, 0.176);
    mesh(knee, box, leather, 0, -0.473, 0.021, 0.045, 0.137, 0.056);
    mesh(knee, cylinder, gold, 0, -0.388, -0.008, 0.085, 0.033, 0.091);
    legs.push({ leg, knee, side });
  }
  return { root, body, head, outfit, trim, tiara, clutch, ponytail, arms, legs };
}

function pickup(parent, item, material, lamp) {
  const root = group(parent, item.x, 0, -item.z);
  const object = group(root, 0, 0.91);
  if (item.type === 'mud') {
    for (let i = 0; i < 7; i++) {
      const angle = i * 2.399;
      mesh(root, sphere, i % 3 === 0 ? mudGlint : mud,
        Math.cos(angle) * 0.28, 0.042 + (i % 3) * 0.007, Math.sin(angle) * 0.43, 0.32, 0.051, 0.48);
    }
    mesh(root, ring, mudGlint, 0, 0.094, 0, 0.4, 0.66, 0.69).rotation.x = -Math.PI / 2;
    return { root, object, item };
  }

  mesh(root, cylinder, stone, 0, 0.041, 0, 0.52, 0.064, 0.52);
  mesh(root, ring, lamp, 0, 0.084, 0, 0.47).rotation.x = -Math.PI / 2;
  if (item.type === 'dress') {
    mesh(object, frustum, material, 0, -0.02, 0, 0.39, 0.55, 0.23);
    mesh(object, sphere, material, 0, 0.416, 0, 0.249, 0.245, 0.143);
    mesh(object, frustum, paleGold, 0, 0.26, 0, 0.201, 0.06, 0.136);
    for (const side of [-1, 1]) {
      mesh(object, ring, material, side * 0.134, 0.584, 0, 0.076, 0.129, 0.065);
    }
  } else if (item.type === 'accessory') {
    mesh(object, ring, gold, 0, 0.04, 0, 0.27, 0.3, 0.29);
    mesh(object, crystal, material, 0, 0.28, 0, 0.22, 0.18, 0.16);
    mesh(object, crystal, lamp, 0, 0.29, 0.123, 0.114, 0.094, 0.037);
  } else {
    mesh(object, crystal, crystalMat, 0, 0.11, 0, 0.25, 0.39, 0.25);
    mesh(object, crystal, pearl, 0, 0.34, 0, 0.079, 0.088, 0.079);
    mesh(object, ring, gold, 0, 0.06, 0, 0.36).rotation.x = Math.PI / 2.7;
  }
  return { root, object, item };
}

export function createRenderer(canvas, effects) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x5f476c);
  scene.fog = new THREE.FogExp2(0x9780a1, 0.023);
  const camera = new THREE.PerspectiveCamera(47, 1, 0.1, 108);
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.6));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.19;
  const background = new THREE.TextureLoader().load('./assets/bg.jpg', () => resize());
  background.colorSpace = THREE.SRGBColorSpace;
  scene.background = background;

  scene.add(new THREE.HemisphereLight(0xffe2ee, 0x774970, 2.35));
  for (const [color, power, x, y, z] of [[0xffdbb0, 3.2, -4, 8, 1], [0xaebdff, 1.9, 5, 3, 3], [0xff718c, 2, 1, 4, -6]]) {
    const light = new THREE.DirectionalLight(color, power);
    light.position.set(x, y, z);
    scene.add(light);
  }

  const world = group(scene);
  const runway = group(world);
  const finale = group(world);
  const pickups = group(world);
  const figure = createFigure(world);
  const shadowTexture = texture(context => {
    const fade = context.createRadialGradient(32, 32, 2, 32, 32, 31);
    fade.addColorStop(0, '#190c24cd');
    fade.addColorStop(0.5, '#190c2480');
    fade.addColorStop(1, '#190c2400');
    context.fillStyle = fade;
    context.fillRect(0, 0, 64, 64);
  });
  const shadowMat = new THREE.MeshBasicMaterial({ map: shadowTexture, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 });
  const shadow = mesh(world, plane, shadowMat, 0, 0.018, 0, 1.48, 1.87, 1);
  shadow.rotation.x = -Math.PI / 2;
  const neon = new THREE.MeshBasicMaterial();
  const lampMats = Object.fromEntries(Object.entries(PALETTES).map(([name, colors]) =>
    [name, new THREE.MeshBasicMaterial({ color: colors.neon })]));
  const clothes = Object.fromEntries(Object.entries(PALETTES).map(([name, colors]) =>
    [name, lacquer(colors.dress, 0.22, colors.dress)]));
  const deck = [lacquer(0x63374d, 0.26), lacquer(0x673a56, 0.29), lacquer(0x704261, 0.27)];
  const ornament = lacquer(0x463049, 0.26);
  const runwayLength = 8;
  const tiles = [];
  for (let i = 0; i < 9; i++) {
    const tile = group(runway);
    mesh(tile, box, stone, 0, -0.22, 0, TRACK.width + 0.48, 0.36, runwayLength);
    for (let lane = -1; lane <= 1; lane++) {
      mesh(tile, box, deck[lane + 1], lane * TRACK.laneWidth, -0.04, 0, TRACK.laneWidth - 0.022, 0.078, runwayLength - 0.025);
    }
    for (const side of [-1, 1]) {
      mesh(tile, box, gold, side * 2.25, -0.018, 0, 0.055, 0.055, runwayLength);
      mesh(tile, box, neon, side * 2.37, -0.035, 0, 0.061, 0.06, runwayLength - 0.04);
      mesh(tile, box, stone, side * 3.16, -0.49, 0, 1.22, 0.23, runwayLength);
      for (const offset of [-2.75, 0, 2.75]) {
        mesh(tile, box, paleGold, side * 2.52, 0.04, offset, 0.2, 0.08, 0.28);
        mesh(tile, box, neon, side * 2.52, 0.087, offset, 0.14, 0.025, 0.18);
      }
      const plinth = group(tile, side * 3.17, -0.35, 0);
      mesh(plinth, cylinder, stone, 0, 0.1, 0, 0.35, 0.2, 0.35);
      mesh(plinth, cylinder, gold, 0, 0.38, 0, 0.04, 0.61, 0.04);
      mesh(plinth, crystal, neon, 0, 0.74, 0, 0.144, 0.225, 0.144);
      mesh(plinth, ring, paleGold, 0, 0.74, 0, 0.262);
      const frame = mesh(plinth, ring, gold, side * 0.67, 1.51, -0.3, 0.66, 1.57, 0.78);
      frame.rotation.y = side * 0.42;
      mesh(plinth, crystal, ornament, side * 0.88, 0.62, -0.28, 0.43, 0.84, 0.34);
    }
    batchScenery(tile);
    tiles.push(tile);
  }

  mesh(finale, cylinder, stone, 0, -0.115, 0, 2.31, 0.27, 2.31);
  mesh(finale, ring, neon, 0, 0.033, 0, 2.15, 2.15, 0.6).rotation.x = -Math.PI / 2;
  mesh(finale, box, neon, 0, 0.014, 2.4, 4.4, 0.028, 0.13);
  for (let i = 0; i < 3; i++) {
    const arch = mesh(finale, ring, i === 1 ? neon : gold, 0, 0.11, -2.8 - i * 0.14,
      2.4 + i * 0.24, 4.0 + i * 0.27, 1.3);
    arch.geometry = new THREE.TorusGeometry(1, 0.038, 10, 52, Math.PI);
  }
  for (const side of [-1, 1]) {
    mesh(finale, box, ornament, side * 2.78, 0.84, -2.89, 0.62, 1.68, 0.66);
    mesh(finale, crystal, paleGold, side * 2.78, 1.96, -2.89, 0.29, 0.57, 0.29);
    mesh(finale, ring, neon, side * 2.78, 1.94, -2.89, 0.36, 0.49, 1);
  }
  mesh(finale, crystal, paleGold, 0, 3.66, -2.74, 0.36, 0.54, 0.2);

  const sparkle = texture(context => {
    const glow = context.createRadialGradient(32, 32, 0, 32, 32, 30);
    glow.addColorStop(0, '#fff');
    glow.addColorStop(0.28, '#ffffffdc');
    glow.addColorStop(1, '#ffffff00');
    context.fillStyle = glow;
    context.fillRect(0, 0, 64, 64);
    context.fillStyle = '#fff';
    context.beginPath();
    context.moveTo(32, 2);
    context.lineTo(38, 26);
    context.lineTo(62, 32);
    context.lineTo(38, 38);
    context.lineTo(32, 62);
    context.lineTo(26, 38);
    context.lineTo(2, 32);
    context.lineTo(26, 26);
    context.fill();
  });
  const capacity = 270;
  const positions = new Float32Array(capacity * 3);
  const colors = new Float32Array(capacity * 3);
  const particleGeo = new THREE.BufferGeometry();
  particleGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
  particleGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3).setUsage(THREE.DynamicDrawUsage));
  const particles = new THREE.Points(particleGeo, new THREE.PointsMaterial({
    size: 0.17, map: sparkle, transparent: true, depthWrite: false, opacity: 0.91,
    vertexColors: true, blending: THREE.AdditiveBlending,
  }));
  particles.frustumCulled = false;
  scene.add(particles);
  const motes = Array.from({ length: 50 }, (_, i) => ({
    x: Math.sin(i * 32.49) * 4.6, y: 0.3 + (i % 11) * 0.27, z: -((i * 4.17) % 34),
  }));
  const bursts = [];
  const popups = [];
  const point = new THREE.Vector3();
  const view = new THREE.Vector3();
  let actors = [];
  let time = 0;
  let shake = 0;
  let shownX = 0;
  let shownOutfit;
  let lastItems;
  let width = 0;
  let height = 0;

  function resize() {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    if (!width || !height) return;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    if (background.image) {
      const ratio = camera.aspect / (background.image.width / background.image.height);
      background.repeat.set(Math.min(1, ratio), Math.min(1, 1 / ratio));
      background.offset.set((1 - background.repeat.x) / 2, (1 - background.repeat.y) / 2);
    }
  }
  new ResizeObserver(resize).observe(canvas);

  function reset(game) {
    lastItems = game.items;
    pickups.clear();
    effects.replaceChildren();
    popups.length = 0;
    bursts.length = 0;
    shake = 0;
    shownX = 0;
    shownOutfit = undefined;
    const palette = PALETTES[game.level.theme];
    neon.color.setHex(palette.neon);
    scene.fog.color.setHex(palette.deck).lerp(new THREE.Color(0xc2a7c3), 0.67);
    for (const [i, material] of deck.entries()) {
      material.color.setHex(palette.deck).multiplyScalar(i === 1 ? 1.18 : 0.82 + i * 0.07);
    }
    finale.position.z = -game.finish;
    actors = game.items.map(item => pickup(pickups, item, clothes[item.color],
      item.type === 'crystal' ? paleGold : lampMats[item.color]));
  }

  function burst(x, y, z, color, count) {
    const tint = new THREE.Color(color);
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 0.7 + Math.random() * 3.1;
      bursts.push({
        x, y, z, tint,
        vx: Math.cos(angle) * speed, vy: Math.random() * 3 + 0.9, vz: Math.sin(angle) * speed,
        life: 0.38 + Math.random() * 0.65,
      });
    }
    if (bursts.length > capacity - motes.length) bursts.splice(0, bursts.length - capacity + motes.length);
  }

  function showEvent(event, game) {
    if (lastItems !== game.items) reset(game);
    const { player } = game;
    const dirty = event.item?.type === 'mud';
    const color = dirty ? 0xff7d70 : PALETTES[event.item?.color ?? game.level.theme].light;
    if (dirty) shake = 0.34;
    burst(player.x, event.item ? 0.85 : 1.65, -player.z, color, event.item ? 24 : 90);
    const element = document.createElement('div');
    element.className = dirty ? 'popup popup--mud' : 'popup';
    const label = document.createElement('span');
    label.textContent = event.combo > 1 ? `${event.text} · ×${event.combo}` : event.text;
    element.append(label);
    if (event.points) {
      const points = document.createElement('strong');
      points.textContent = event.points > 0 ? `+${event.points}` : String(event.points);
      element.append(points);
    }
    effects.append(element);
    popups.push({ x: player.x, z: -player.z, age: 0, element });
  }

  function updateFigure(game, dt) {
    const holding = game.pose > 0;
    const idle = game.phase === 'title';
    const moving = game.phase === 'playing' && !holding;
    const outfitName = game.player.outfit ?? (idle ? game.level.theme : null);
    const targetX = game.player.x;
    shownX += (targetX - shownX) * Math.min(1, dt * 19);
    const swing = moving ? Math.sin(time * 15) : 0;
    const tilt = moving ? (targetX - shownX) * -0.46 : Math.sin(time * 2.1) * 0.042;
    const spin = idle ? Math.PI + Math.sin(time * 1.6) * 0.15 : Math.PI * Math.min(game.pose / 0.72, 1);
    const dirty = game.slow > 0;
    if (shownOutfit !== outfitName || dirty) {
      shownOutfit = outfitName;
      figure.outfit.color.setHex(outfitName ? PALETTES[outfitName].dress : 0xebdbc8);
      if (dirty) figure.outfit.color.lerp(new THREE.Color(0x4e263d), game.slow * 0.73);
      figure.trim.color.setHex(outfitName ? PALETTES[outfitName].light : 0xffd6ac);
      if (dirty) shownOutfit = undefined;
    }
    figure.root.position.set(shownX, moving ? 0.035 + Math.abs(swing) * 0.057 : 0, -game.player.z);
    figure.root.rotation.set(moving ? -0.09 : 0, spin, 0);
    figure.body.rotation.set(0, swing * -0.17, tilt);
    figure.head.rotation.z = holding ? -0.13 : Math.sin(time * 3.2) * 0.05;
    figure.ponytail.rotation.x = moving ? -0.39 + swing * 0.18 : Math.sin(time * 2) * 0.11;
    figure.tiara.visible = idle || holding || game.player.accessories >= 1;
    figure.clutch.visible = idle || game.player.accessories >= 2;
    shadow.position.set(shownX, 0.018, -game.player.z);
    for (const { arm, elbow, side } of figure.arms) {
      arm.rotation.z = moving ? side * 0.14 : side * (side > 0 ? 0.48 : 0.29);
      arm.rotation.x = moving ? swing * side * 0.76 : side > 0 ? 0.18 : -0.13;
      elbow.rotation.x = moving ? 0.64 : 0.18;
      elbow.rotation.z = holding || idle ? -side * (side > 0 ? 1.69 : 0.44) : 0;
    }
    for (const { leg, knee, side } of figure.legs) {
      leg.rotation.x = moving ? swing * side * 0.83 : side * 0.085;
      leg.rotation.z = holding || idle ? side * 0.047 : 0;
      knee.rotation.x = moving ? Math.max(0, -swing * side) * -0.89 : 0;
    }
  }

  function render(game, dt) {
    if (!width || !height) resize();
    if (lastItems !== game.items) reset(game);
    if (game.phase !== 'paused') time += dt;
    const progress = game.player.z;
    const title = game.phase === 'title';
    const scroll = Math.floor(progress / runwayLength);
    tiles.forEach((tile, i) => { tile.position.z = -(scroll + i - 2) * runwayLength; });
    finale.visible = game.finish - progress < 58;
    for (const { root, object, item } of actors) {
      const distance = item.z - progress;
      root.visible = !item.passed && distance < 53;
      object.rotation.y = time * 1.75 + item.z * 0.09;
      object.position.y = 0.93 + Math.sin(time * 3 + item.z) * 0.095;
    }
    updateFigure(game, dt);
    shake = Math.max(0, shake - dt);
    const impact = shake * 0.52;
    const pose = Math.min(1, game.pose / 0.85);
    const drift = title ? Math.sin(time * 0.42) * 0.18 : shownX * 0.62;
    camera.position.set(drift + Math.sin(time * 87) * impact, (title ? 3.04 : 3.67 - pose * 0.97) + Math.sin(time * 73) * impact,
      -progress + (title ? 6.41 : 6.18 - pose * 1.15));
    view.set(drift * 0.52, title ? 1.25 : 1.26 + pose * 0.21, -progress - (title ? 1.2 : 4.1 - pose * 3.7));
    camera.lookAt(view);
    camera.updateMatrixWorld();

    if (game.phase === 'paused') dt = 0;
    let n = 0;
    for (const mote of motes) {
      positions.set([mote.x + Math.sin(time * 0.9 + mote.z) * 0.29, mote.y, mote.z - progress], n * 3);
      colors.set([0.47, 0.24, 0.32], n * 3);
      n++;
    }
    for (let i = bursts.length - 1; i >= 0; i--) {
      const p = bursts[i];
      p.life -= dt;
      if (p.life <= 0) {
        bursts.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.vy -= 5.2 * dt;
      const alpha = Math.min(1, p.life * 3);
      positions.set([p.x, p.y, p.z], n * 3);
      colors.set([p.tint.r * alpha, p.tint.g * alpha, p.tint.b * alpha], n * 3);
      n++;
    }
    particleGeo.setDrawRange(0, n);
    particleGeo.attributes.position.needsUpdate = true;
    particleGeo.attributes.color.needsUpdate = true;
    for (let i = popups.length - 1; i >= 0; i--) {
      const popup = popups[i];
      popup.age += dt;
      if (popup.age >= 1.1) {
        popup.element.remove();
        popups.splice(i, 1);
        continue;
      }
      point.set(popup.x, 2.13 + popup.age * 0.95, Math.min(popup.z, -progress + 0.68)).project(camera);
      popup.element.style.transform = `translate(${(point.x + 1) * width / 2}px,${(1 - point.y) * height / 2}px) translate(-50%,-50%)`;
      popup.element.style.opacity = String(Math.min(1, (1.1 - popup.age) * 4));
    }
    renderer.render(scene, camera);
  }
  return { render, showEvent };
}

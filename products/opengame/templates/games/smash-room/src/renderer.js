import * as THREE from '../vendor/three.module.min.js';
import { PROPS, TOOLS } from './config.js';

const materials = new Map();
const shapes = {
  box: new THREE.BoxGeometry(1, 1, 1),
  sphere: new THREE.SphereGeometry(0.5, 20, 12),
  cylinder: new THREE.CylinderGeometry(0.5, 0.5, 1, 20),
  bowl: new THREE.CylinderGeometry(0.36, 0.58, 1, 20, 1, true),
  shard: new THREE.TetrahedronGeometry(0.6),
};
const roundedFace = new THREE.Shape();
roundedFace.moveTo(-.44, -.44);
roundedFace.lineTo(.44, -.44);
roundedFace.lineTo(.44, .44);
roundedFace.lineTo(-.44, .44);
roundedFace.closePath();
shapes.rounded = new THREE.ExtrudeGeometry(roundedFace, {
  depth: .88, bevelEnabled: true, bevelOffset: 0,
  bevelThickness: .06, bevelSize: .06, bevelSegments: 3, steps: 1,
}).translate(0, 0, -.44);

const ceramicProfile = [[0, 0], [.3, 0], [.44, .15], [.53, .41], [.43, .66], [.24, .81], [.25, .94], [.32, 1], [.27, 1], [.2, .93], [.19, .8], [.37, .64], [.46, .4], [.37, .15], [0, .07]];
shapes.vase = new THREE.LatheGeometry(ceramicProfile.map(([x, y]) => new THREE.Vector2(x, y)), 28);
const ink = '#18252e';
const trim = '#526773';
const amber = '#ffb767';
const steel = '#303f4b';

function mesh(parent, shape, color, width, height, depth, x = 0, y = 0, z = 0, metal = 0.14, glow = false) {
  const materialId = [color, metal, glow, shape === 'bowl'].join();
  if (!materials.has(materialId)) {
    materials.set(materialId, new THREE.MeshStandardMaterial({
      color, metalness: metal, roughness: glow ? 0.23 : 0.32,
      emissive: glow ? color : '#000000', emissiveIntensity: glow ? 0.55 : 0,
      side: shape === 'bowl' ? THREE.DoubleSide : THREE.FrontSide,
    }));
  }
  const item = new THREE.Mesh(shapes[shape], materials.get(materialId));
  item.scale.set(width, height, depth);
  item.position.set(x, y, z);
  parent.add(item);
  return item;
}
const box = (parent, ...args) => mesh(parent, 'box', ...args);
const cylinder = (parent, ...args) => mesh(parent, 'cylinder', ...args);
const enamel = (parent, ...args) => mesh(parent, 'rounded', ...args);

function makeSign() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 112;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#172029';
  ctx.fillRect(0, 0, 512, 112);
  ctx.fillStyle = amber;
  ctx.font = '900 51px system-ui';
  ctx.textAlign = 'center';
  ctx.fillText('BREAK BAY', 256, 73);
  ctx.fillRect(22, 23, 4, 66);
  ctx.fillRect(486, 23, 4, 66);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(2.85, 0.62), new THREE.MeshBasicMaterial({ map: texture }));
  sign.position.set(0, 3.72, -2.99);
  return sign;
}

function room(scene) {
  const stage = new THREE.Group();
  scene.add(stage);
  box(stage, '#27333b', 13.1, 0.35, 9, 0, -.24, .1);
  box(stage, '#10171f', 12.8, 0.16, 8.8, 0, -.44, .1);
  for (let x = -6; x <= 6; x += 1.5) box(stage, '#43525a', .012, .01, 8.85, x, -.06, .1);
  for (let z = -4; z <= 4; z += 1.4) box(stage, '#43525a', 13, .01, .012, 0, -.06, z);
  box(stage, '#1e2b36', 12.7, 4.2, 0.24, 0, 1.97, -3.34);
  box(stage, steel, 8.9, 2.96, .15, 0, 1.47, -3.18);
  box(stage, '#141e28', 8.2, 2.53, .09, 0, 1.47, -3.08);
  for (let x = -4; x <= 4; x += .32) box(stage, '#263744', .14, 2.52, .1, x, 1.46, -3.01);
  for (const x of [-6.15, -4.59, 4.59, 6.15]) {
    box(stage, steel, .25, 4.6, .42, x, 2.1, -3.16);
    box(stage, '#74938e', .06, 3.72, .04, x + .055, 2.13, -2.935, .2, true);
    box(stage, ink, .69, .23, .65, x, .12, -3.12);
  }
  box(stage, '#1a272f', 12.75, .25, .47, 0, 4.13, -3.15);
  box(stage, '#70e2cd', 8.35, .045, .09, 0, 3.35, -2.93, .15, true);
  stage.add(makeSign());
  for (const x of [-5.36, 5.36]) {
    box(stage, '#18242c', 1.14, 1.66, .32, x, 1.32, -2.98);
    for (let i = 0; i < 8; i++) box(stage, trim, .94, .025, .09, x, .66 + i * .17, -2.79);
    box(stage, amber, .34, .15, .08, x, 3.65, -3.01, .1, true);
  }
  for (const x of [-4.66, 4.66]) {
    box(stage, steel, .43, .24, 6.05, x, .04, .01);
    box(stage, '#426762', .035, .019, 6.05, x, .17, .01, .2, true);
  }
  const platform = new THREE.Group();
  stage.add(platform);
  return platform;
}

function buildPlatforms(platform, targets) {
  platform.clear();
  for (const row of new Set(targets.map(prop => prop.row))) {
    const { y, z } = targets.find(prop => prop.row === row);
    box(platform, ink, 8.73, y - .05, 1.58, 0, (y - .05) / 2, z);
    box(platform, steel, 8.88, .1, 1.65, 0, y - .051, z);
    box(platform, trim, 8.8, .025, .035, 0, y - .043, z + .835);
    for (let i = 0; i < 12; i++) {
      const mark = box(platform, i % 2 ? '#442c25' : amber, .19, .095, .018, (i - 5.5) * .208, y - .15, z + .8);
      mark.rotation.z = -.28;
    }
    for (const x of [-4.17, 4.17]) box(platform, amber, .24, .055, .04, x, y - .14, z + .806, .02, true);
  }
}

function makeProp(spec) {
  const group = new THREE.Group();
  const { color } = PROPS[spec.kind];
  switch (spec.kind) {
    case 'vase':
      mesh(group, 'vase', color, .9, 1.21, .9);
      break;
    case 'crate':
      box(group, '#a6693a', 1.15, .87, 1.03, 0, .44);
      for (let i = 0; i < 4; i++) {
        box(group, i % 2 ? color : '#c78649', 1.14, .179, .045, 0, .13 + i * .205, .53);
        box(group, color, .043, .179, .94, .586, .13 + i * .205);
      }
      for (const x of [-.46, .46]) box(group, '#f0ba75', .13, .88, .07, x, .44, .57);
      box(group, '#f0ba75', .11, 1.18, .055, 0, .45, .575).rotation.z = -.89;
      break;
    case 'tv':
      enamel(group, color, 1.38, .94, .84, 0, .56);
      enamel(group, ink, 1.29, .83, .053, 0, .56, .44);
      mesh(group, 'sphere', '#57aab4', 1.04, .70, .2, -.12, .56, .446, .32, true);
      box(group, '#99eee0', .68, .017, .014, -.14, .6, .545, .1, true);
      for (const y of [.42, .66]) {
        cylinder(group, '#bce2da', .12, .08, .12, .52, y, .46).rotation.x = Math.PI / 2;
      }
      for (const x of [-.4, .4]) box(group, ink, .3, .17, .65, x, .09);
      break;
    case 'clock':
      for (const x of [-.28, .28]) {
        box(group, color, .14, .23, .24, x, .12).rotation.z = -x;
        mesh(group, 'sphere', color, .32, .22, .33, x, .98);
      }
      cylinder(group, color, .84, .31, .84, 0, .56).rotation.x = Math.PI / 2;
      cylinder(group, '#ffeac4', .71, .04, .71, 0, .56, .168).rotation.x = Math.PI / 2;
      box(group, ink, .043, .26, .025, 0, .65, .201).rotation.z = -.37;
      box(group, ink, .22, .042, .025, -.08, .56, .204).rotation.z = -.26;
      break;
    case 'drum':
      cylinder(group, color, 1.03, 1.09, 1.03, 0, .55);
      for (const y of [.05, .36, .76, 1.08]) cylinder(group, '#f2866b', 1.075, .048, 1.075, 0, y);
      cylinder(group, '#7b3d43', .95, .02, .95, 0, 1.1);
      cylinder(group, '#eeb495', .16, .05, .16, -.23, 1.115, .07);
      box(group, amber, .26, .26, .025, 0, .57, .514).rotation.z = Math.PI / 4;
      break;
    case 'lamp':
      cylinder(group, '#536784', .73, .14, .73, 0, .09);
      cylinder(group, color, .115, .69, .115, -.11, .48).rotation.z = -.32;
      mesh(group, 'bowl', color, .76, .44, .76, .08, .93).rotation.z = -.34;
      mesh(group, 'sphere', '#fff0ba', .27, .23, .27, .125, .76, 0, .05, true);
      break;
    case 'safe':
      enamel(group, color, 1.24, 1.14, .95, 0, .58);
      box(group, '#493d6b', 1.1, 1.02, .06, 0, .58, .49);
      enamel(group, '#8276af', 1.01, .93, .08, 0, .58, .54);
      cylinder(group, '#d6caed', .35, .11, .35, .02, .58, .61).rotation.x = Math.PI / 2;
      for (let i = 0; i < 3; i++) {
        box(group, '#3b354c', .26, .039, .03, .02, .58, .679).rotation.z = i * Math.PI / 3;
      }
      for (const y of [.28, .87]) box(group, '#bea9e3', .14, .15, .16, -.5, y, .56);
      break;
  }
  group.position.set(spec.x, spec.y, spec.z);
  group.rotation.y = Math.sin(spec.id * 7.6 + .9) * .19;
  group.userData.id = spec.id;
  return group;
}

export function createRenderer(canvas, popupLayer) {
  const gl = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  gl.outputColorSpace = THREE.SRGBColorSpace;
  gl.toneMapping = THREE.ACESFilmicToneMapping;
  gl.toneMappingExposure = 1.22;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#171e29');
  const background = new THREE.TextureLoader().load('./assets/bg.jpg', texture => {
    texture.colorSpace = THREE.SRGBColorSpace;
    scene.background = texture;
    fitBackground();
  }, undefined, () => {});
  scene.backgroundIntensity = .24;
  const camera = new THREE.PerspectiveCamera(36, 1, .1, 70);
  const aim = new THREE.Vector3();
  const ray = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const platform = room(scene);
  scene.add(new THREE.HemisphereLight('#d9eeff', '#494050', 2.1));
  const key = new THREE.DirectionalLight('#ffe0bc', 2.55);
  key.position.set(-4, 8, 6);
  scene.add(key);
  const rim = new THREE.DirectionalLight('#64efff', 1.6);
  rim.position.set(3, 5, -4);
  scene.add(rim);
  const fill = new THREE.PointLight('#ff8664', 27, 12, 2);
  fill.position.set(-4, 2.3, 2);
  scene.add(fill);

  const shadowCanvas = document.createElement('canvas');
  shadowCanvas.width = shadowCanvas.height = 64;
  const context = shadowCanvas.getContext('2d');
  const shadowGradient = context.createRadialGradient(32, 32, 4, 32, 32, 31);
  shadowGradient.addColorStop(0, '#05070bdc');
  shadowGradient.addColorStop(1, '#05070b00');
  context.fillStyle = shadowGradient;
  context.fillRect(0, 0, 64, 64);
  const shadowTexture = new THREE.CanvasTexture(shadowCanvas);
  const shadowMaterial = new THREE.MeshBasicMaterial({ map: shadowTexture, transparent: true, depthWrite: false });
  const shadowShape = new THREE.PlaneGeometry(1.65, 1.28);
  const ring = new THREE.Mesh(new THREE.RingGeometry(.67, .735, 48), new THREE.MeshBasicMaterial({
    color: '#ffcc81', transparent: true, opacity: .9, side: THREE.DoubleSide,
  }));
  ring.rotation.x = -Math.PI / 2;
  ring.scale.set(1, .78, 1);
  scene.add(ring);

  const props = new THREE.Group();
  scene.add(props);
  const dust = [];
  const popups = [];
  const swing = new THREE.Group();
  swing.visible = false;
  scene.add(swing);
  const toolModels = TOOLS.map((tool, index) => {
    const model = new THREE.Group();
    model.visible = false;
    swing.add(model);
    cylinder(model, '#29313a', .15, 1.32, .15, 0, -.52);
    for (let i = 0; i < 5; i++) cylinder(model, '#4a545d', .19, .04, .19, 0, -.91 + i * .075);
    if (index === 0) {
      enamel(model, '#4d5b69', .88, .41, .42, 0, .26);
      for (const x of [-.36, .36]) enamel(model, tool.color, .16, .44, .45, x, .26);
    } else if (index === 1) {
      const head = mesh(model, 'sphere', tool.color, .27, 1.14, .27, 0, .30);
      head.rotation.z = .08;
    } else {
      const head = cylinder(model, tool.color, .58, .74, .58, 0, .28);
      head.rotation.z = Math.PI / 2;
    }
    return model;
  });
  let swingTime = 0;
  const debris = Array.from({ length: 108 }, () => {
    const body = new THREE.Mesh(shapes.shard, new THREE.MeshStandardMaterial({ roughness: .34 }));
    body.visible = false;
    scene.add(body);
    return { body, v: new THREE.Vector3(), life: 0 };
  });
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let models = [];
  let width = 1;
  let height = 1;
  let age = 0;
  let shake = 0;
  let cursor = 0;
  let titleBlend = 1;

  function fitBackground() {
    if (background.image) background.matrix.setUvTransform(0, 0, 1,
      Math.min(1, background.image.width / background.image.height / camera.aspect), 0, .5, .5);
  }

  function resize() {
    width = Math.max(1, canvas.clientWidth);
    height = Math.max(1, canvas.clientHeight);
    const pixelRatio = Math.min(devicePixelRatio, 1.6, Math.sqrt(2300000 / (width * height)));
    gl.setPixelRatio(pixelRatio);
    gl.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    fitBackground();
  }

  function load(game) {
    buildPlatforms(platform, game.targets);
    props.clear();
    models = game.targets.map(target => {
      const rig = new THREE.Group();
      rig.position.set(target.x, target.y, target.z);
      const model = makeProp({ ...target, x: 0, y: 0, z: 0 });
      const shadow = new THREE.Mesh(shadowShape, shadowMaterial);
      shadow.rotation.x = -Math.PI / 2;
      shadow.position.y = .013;
      rig.add(model, shadow);
      props.add(rig);
      return { model, rig, kick: 0 };
    });
    for (const item of debris) { item.life = 0; item.body.visible = false; }
    for (const item of popups.splice(0)) item.el.remove();
    for (const item of dust.splice(0)) {
      scene.remove(item.mesh);
      item.mesh.material.dispose();
    }
    swingTime = 0;
    shake = 0;
  }

  const shockShape = new THREE.RingGeometry(.8, 1, 30);
  const shockMaterials = TOOLS.map(tool => new THREE.MeshBasicMaterial({
    color: tool.color, transparent: true, depthWrite: false, side: THREE.DoubleSide,
  }));

  function impact({ prop, points, combo, tool, primary }) {
    const { x, y, z, hp, kind } = prop;
    const object = models[prop.id];
    object.kick = 1;
    object.rig.visible = Boolean(hp);
    shake = reduced ? 0 : Math.max(shake, hp ? .12 : .26);
    const tint = TOOLS[tool].color;
    const amount = hp ? 7 : 21;
    for (let i = 0; i < amount; i++) {
      const particle = debris[cursor++ % debris.length];
      const angle = Math.random() * Math.PI * 2;
      const speed = .85 + Math.random() * 3.35;
      particle.life = .45 + Math.random() * .6;
      particle.floor = y + .03;
      particle.size = (hp ? .055 : .10) + Math.random() * (hp ? .09 : .19);
      particle.v.set(Math.cos(angle) * speed, 1.45 + Math.random() * 3.7, Math.sin(angle) * speed);
      particle.body.position.set(x, y + .55, z);
      particle.body.material.color.set(i % 4 ? PROPS[kind].color : tint);
      particle.body.material.emissive.set(i % 4 ? '#000000' : tint);
      particle.body.material.emissiveIntensity = .6;
      particle.body.visible = true;
    }
    if (primary) {
      swingTime = .22;
      swing.position.set(x, y + .76, z + .17);
      toolModels.forEach((model, index) => { model.visible = index === tool; });
      const flash = new THREE.Mesh(shockShape, shockMaterials[tool].clone());
      flash.rotation.x = -Math.PI / 2;
      flash.position.set(x, y + .042, z);
      scene.add(flash);
      dust.push({ mesh: flash, life: 1 });
    }
    if (points || primary) {
      const el = document.createElement('span');
      el.className = points ? 'popup points' : 'popup hit';
      el.style.setProperty('--impact', tint);
      el.textContent = points ? `+${points}${combo > 1 ? `  /  ${combo} CHAIN` : ''}` : `${hp} HP LEFT`;
      popupLayer.append(el);
      popups.push({ el, at: new THREE.Vector3(x, y + 1.08, z), life: points ? .91 : .62 });
    }
  }

  const screen = new THREE.Vector3();
  function draw(game, dt) {
    age += dt;
    const inTitle = game.phase === 'title';
    const narrow = camera.aspect < 1.25;
    titleBlend = THREE.MathUtils.lerp(titleBlend, inTitle ? 1 : 0, reduced ? 1 : 1 - Math.exp(-8 * dt));
    const jitter = shake * Math.sin(age * 108);
    const distance = narrow ? Math.max(10, 7.45 / camera.aspect) : Math.max(9.8, 13.65 / camera.aspect);
    const orbit = reduced ? 0 : Math.sin(age * .43) * .43 * titleBlend;
    const x = 1.65 + orbit;
    camera.position.set(x + jitter, distance * .57, distance * .93);
    aim.set(-2.12 * titleBlend * Number(!narrow), 1.05 + .95 * titleBlend * Number(narrow), .18);
    camera.lookAt(aim);
    shake = Math.max(0, shake - dt * 1.25);
    ring.visible = game.phase === 'playing';
    const chosen = game.targets[game.selected];
    ring.position.set(chosen.x, chosen.y + .021, chosen.z);
    ring.material.opacity = reduced ? .85 : .68 + Math.sin(age * 5) * .24;
    swingTime = Math.max(0, swingTime - dt);
    swing.visible = swingTime > 0 && !reduced;
    const arc = swingTime / .22;
    swing.rotation.set(-.18, -.32, -.84 - (1 - arc) * 1.7);
    swing.scale.setScalar(Math.min(1, arc * 3));
    for (const item of models) {
      if (!item.kick) continue;
      item.kick = Math.max(0, item.kick - dt * 5);
      item.model.rotation.z = Math.sin(item.kick * 14) * item.kick * .13;
    }
    for (const particle of debris) {
      if (particle.life <= 0) continue;
      const { body, v } = particle;
      particle.life -= dt;
      body.position.addScaledVector(v, dt);
      v.y -= dt * 12.5;
      if (body.position.y < particle.floor) {
        body.position.y = particle.floor;
        v.y = Math.abs(v.y) * .3;
        v.x *= .72;
        v.z *= .72;
      }
      body.rotation.x += dt * 6;
      body.rotation.z += dt * 8;
      body.scale.setScalar(particle.size * Math.min(1, Math.max(0, particle.life) * 5));
      body.visible = particle.life > 0;
    }
    for (let i = dust.length - 1; i >= 0; i--) {
      const item = dust[i];
      item.life -= dt * 4;
      item.mesh.scale.setScalar((1 - item.life) * 1.25 + .21);
      item.mesh.material.opacity = Math.max(0, item.life);
      if (item.life > 0) continue;
      scene.remove(item.mesh);
      item.mesh.material.dispose();
      dust.splice(i, 1);
    }
    gl.render(scene, camera);
    for (let i = popups.length - 1; i >= 0; i--) {
      const item = popups[i];
      item.life -= dt;
      if (item.life <= 0) { item.el.remove(); popups.splice(i, 1); continue; }
      screen.copy(item.at).project(camera);
      item.el.style.transform = `translate(${(screen.x + 1) * width / 2}px, ${(1 - screen.y) * height / 2 - 40 + item.life * 29}px) translate(-50%, -50%)`;
      item.el.style.opacity = Math.min(1, item.life * 4);
    }
  }

  function pick(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    pointer.set((clientX - rect.left) / rect.width * 2 - 1, -(clientY - rect.top) / rect.height * 2 + 1);
    ray.setFromCamera(pointer, camera);
    const hit = ray.intersectObjects(models.filter(item => item.rig.visible).map(item => item.model), true)[0];
    if (!hit) return null;
    let current = hit.object;
    while (current.userData.id === undefined) current = current.parent;
    return current.userData.id;
  }

  resize();
  return { resize, load, impact, draw, pick };
}

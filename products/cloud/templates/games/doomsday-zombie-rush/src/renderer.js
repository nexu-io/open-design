import * as THREE from '../vendor/three.module.min.js';
import { BUILD, ENEMIES, FIELD, PALETTE } from './config.js';

const { amber, mint, road, shoulder, steel, concrete, ember, sky } = PALETTE;
const boxGeometry = new THREE.BoxGeometry();
const ballGeometry = new THREE.IcosahedronGeometry(1, 1);
const cylinderGeometry = new THREE.CylinderGeometry(1, 1, 1, 12);
const materials = new Map();

function material(color, glow = 0) {
  const id = color * 10 + glow;
  if (!materials.has(id)) materials.set(id, new THREE.MeshStandardMaterial({
    color, roughness: .58, metalness: .16, emissive: glow ? color : 0, emissiveIntensity: glow * .7,
  }));
  return materials.get(id);
}

function piece(parent, geometry, color, x, y, z, w, h, d, glow = 0) {
  const mesh = new THREE.Mesh(geometry, material(color, glow));
  mesh.position.set(x, y, z);
  mesh.scale.set(w, h, d);
  parent.add(mesh);
  return mesh;
}

const box = (parent, ...args) => piece(parent, boxGeometry, ...args);
const ball = (parent, ...args) => piece(parent, ballGeometry, ...args);
const cylinder = (parent, ...args) => piece(parent, cylinderGeometry, ...args);

function group(parent, x = 0, y = 0, z = 0) {
  const node = new THREE.Group();
  node.position.set(x, y, z);
  parent.add(node);
  return node;
}

function gradientTexture(inner, outer) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(32, 32, 2, 32, 32, 32);
  gradient.addColorStop(0, inner);
  gradient.addColorStop(1, outer);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(canvas);
}

function seededRandom(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function character(parent, kind, shadowMaterial) {
  const person = group(parent);
  const body = group(person);
  const spec = ENEMIES[kind];
  const survivor = !spec;
  const coat = spec?.coat ?? 0x41767b;
  const skin = spec?.skin ?? 0xce986e;
  const dark = survivor ? 0x273341 : 0x343637;
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 1.55), shadowMaterial);
  shadow.position.y = .025;
  shadow.rotation.x = -Math.PI / 2;
  person.add(shadow);

  const torso = box(body, coat, 0, 1.09, 0, .63, .62, .39);
  torso.castShadow = survivor;
  box(body, dark, 0, .8, .01, .59, .15, .43);
  box(body, skin, 0, 1.59, .016, .42, .43, .38);
  box(body, survivor ? 0x32515c : 0x464638, 0, 1.83, -.013, .47, .15, .45);
  box(body, survivor ? 0x17272f : 0x26312a, 0, 1.63, .212, .31, .065, .025);
  if (survivor) {
    box(body, 0x193a40, 0, 1.09, -.265, .51, .63, .22);
    box(body, amber, 0, 1.17, -.39, .24, .09, .03, 1);
    box(body, 0x243942, 0, 1.13, .22, .48, .45, .11);
    box(body, mint, -.13, 1.26, .285, .12, .055, .025, 1);
    box(body, 0x203b45, 0, 1.8, .14, .48, .1, .37);
    box(body, 0x162227, .25, 1.22, .55, .17, .2, .86);
    box(body, steel, .25, 1.23, 1.00, .08, .085, .28);
    box(body, amber, .25, 1.33, .55, .12, .04, .16, 1);
  } else {
    box(body, ember, -.1, 1.63, .231, .07, .042, .03, 2);
    box(body, ember, .1, 1.63, .231, .07, .042, .03, 2);
    const tear = box(body, dark, -.12, .98, .208, .13, .31, .023);
    tear.rotation.z = -.65;
  }

  const arms = [-1, 1].map(side => {
    const arm = group(body, side * .4, 1.29, 0);
    box(arm, coat, 0, -.15, 0, .22, .36, .26);
    box(arm, skin, 0, -.4, .035, .17, .24, .21);
    return arm;
  });
  const legs = [-1, 1].map(side => {
    const leg = group(body, side * .17, .76, 0);
    box(leg, dark, 0, -.28, 0, .26, .59, .28);
    box(leg, 0x1d2428, 0, -.65, .08, .26, .17, .39);
    return leg;
  });

  if (spec) {
    person.scale.setScalar(spec.scale);
    if (kind === 'brute') {
      box(body, 0x777583, -.37, 1.29, 0, .29, .28, .49);
      box(body, 0x777583, .37, 1.29, 0, .29, .28, .49);
    }
  }
  return { person, body, arms, legs, torso };
}

function pose(model, unit, time, stride, survivor = false) {
  model.person.position.set(unit.x, 0, unit.z);
  model.body.rotation.y = unit.yaw;
  const swing = Math.sin(time * (survivor ? 13 : 8) + (unit.id ?? 0));
  model.body.position.y = Math.abs(swing) * .075 * stride;
  model.body.rotation.z = swing * .065 * stride;
  model.legs[0].rotation.x = swing * .59 * stride;
  model.legs[1].rotation.x = -swing * .59 * stride;
  model.arms[0].rotation.x = survivor ? -1.21 : -.94 + swing * .22;
  model.arms[1].rotation.x = survivor ? -1.4 : -1.27 - swing * .24;
  const color = survivor ? 0x41767b : ENEMIES[unit.kind].coat;
  model.torso.material = (survivor ? unit.hit > .58 : unit.stun > .03) ? material(0xd69069, 1) : material(color);
}

export class Renderer {
  constructor(canvas, labels, game) {
    this.canvas = canvas;
    this.labels = labels;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x1d2636);
    this.scene.fog = new THREE.FogExp2(sky, .018);
    new THREE.TextureLoader().load('./assets/bg.jpg', texture => {
      texture.colorSpace = THREE.SRGBColorSpace;
      this.scene.background = texture;
      this.scene.backgroundIntensity = .74;
    });
    this.camera = new THREE.PerspectiveCamera(38, 1, .1, 135);
    this.webgl = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.webgl.setPixelRatio(Math.min(devicePixelRatio, 1.6));
    this.webgl.outputColorSpace = THREE.SRGBColorSpace;
    this.webgl.toneMapping = THREE.ACESFilmicToneMapping;
    this.webgl.toneMappingExposure = 1.15;
    this.webgl.shadowMap.enabled = true;
    this.webgl.shadowMap.type = THREE.PCFSoftShadowMap;
    this.shadowMaterial = new THREE.MeshBasicMaterial({
      map: gradientTexture('rgba(0,0,0,.74)', 'rgba(0,0,0,0)'), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1,
    });
    this.hazeTexture = gradientTexture('rgba(255,255,255,.72)', 'rgba(255,255,255,0)');
    this.projected = new THREE.Vector3();
    this.time = 0;
    this.shake = 0;
    this.particles = [];
    this.popups = [];
    this.enemies = new Map();
    this.drops = new Map();
    this.light();
    this.scenery();
    this.player = character(this.scene, 'survivor', this.shadowMaterial);
    this.demo = Array.from({ length: 15 }, (_, id) => {
      const kind = id % 6 === 3 ? 'brute' : id % 4 === 2 ? 'runner' : 'walker';
      return { id, kind, model: character(this.scene, kind, this.shadowMaterial) };
    });
    this.pads = game.pads.map(pad => this.makePad(pad));
  }

  light() {
    this.scene.add(new THREE.HemisphereLight(0xffdbbd, 0x586889, 1.9));
    const keyLight = new THREE.DirectionalLight(0xffcc96, 2.35);
    keyLight.position.set(-9, 15, -10);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    Object.assign(keyLight.shadow.camera, { left: -13, right: 13, top: 20, bottom: -12, far: 55 });
    keyLight.shadow.normalBias = .07;
    this.scene.add(keyLight);
    const fill = new THREE.DirectionalLight(0x84cfff, 1.25);
    fill.position.set(7, 8, 10);
    this.scene.add(fill);
  }

  scenery() {
    const random = seededRandom(951);
    const world = group(this.scene);
    box(world, shoulder, 0, -.53, -7, 22, .8, 45);
    const asphalt = box(world, road, 0, -.24, -7, 12.35, .46, 45);
    asphalt.receiveShadow = true;
    box(world, 0x293d41, 0, -.023, 3.7, 11.65, .04, 9.4).receiveShadow = true;
    for (let z = -27; z < 14; z += 3.8) {
      box(world, 0x8d8071, 0, .012, z, .12, .021, 1.7);
      for (const side of [-1, 1]) {
        box(world, 0xd9aa6a, side * 5.97, .015, z, .09, .021, 3.55);
      }
    }
    for (const side of [-1, 1]) {
      box(world, 0x514a4b, side * 6.65, .06, -6.8, .95, .29, 43);
      box(world, steel, side * 6.63, .56, -6.8, .13, .23, 43);
      box(world, 0x252d35, side * 6.65, .36, -6.8, .09, .15, 43);
      for (let z = -26; z <= 14; z += 2.4) {
        box(world, 0x46474b, side * 6.63, .29, z, .29, .7, .28);
        if (z % 5 < 2) box(world, amber, side * 6.55, .71, z, .17, .1, .28, 1);
      }
      for (let i = 0; i < 15; i++) {
        const x = side * (8.4 + random() * 7);
        const z = -29 + i * 3.1;
        const w = 1.2 + random() * 3;
        const h = .38 + random() * 4.2;
        const prop = group(world, x, 0, z);
        prop.rotation.y = random() * .95;
        const concreteBlock = box(prop, i % 3 === 0 ? 0x52434a : 0x393944, 0, h / 2 - .1, 0, w, h, 2.3);
        concreteBlock.castShadow = i % 3 === 0;
        box(prop, 0x242a35, 0, h - .1, 0, w * .87, .16, 2.12);
        for (let k = 1; k < h; k += .71) {
          box(prop, k > 1 && i % 3 === 0 ? 0xe78b54 : 0x171e2a, 0, k, 1.17, w * .65, .11, .03, i % 3 === 0 ? 1 : 0);
        }
      }
    }
    for (let i = 0; i < 65; i++) {
      const x = (random() - .5) * 12;
      const z = random() * 43 - 29;
      const fleck = box(world, i % 3 ? 0x414049 : 0x5c5455, x, .015, z, .11 + random() * .53, .02, .065 + random() * .34);
      fleck.rotation.y = random() * 8;
    }
    this.wreck(world, -4.15, -18.1, -.28, 0x85524b);
    this.wreck(world, 4.6, -12.1, .36, 0x48676e);
    this.wreck(world, -7.6, 3, .28, 0x737273);
    this.wreck(world, 7.8, -6.3, -.4, 0x6e595a);
    this.wreck(world, 4.4, -23.9, -.31, 0x616459);
    this.barricade(world);
    this.gate(world);
    this.perimeter = this.makePerimeter(world);
    for (const [x, z, h] of [[-7.8, -15, 2.1], [8, -9, 1.2], [-7, 5, 1.8], [6, -23, 2.7], [0, -29, 3.1]]) {
      const haze = new THREE.Sprite(new THREE.SpriteMaterial({
        map: this.hazeTexture, color: x > 0 ? 0xf3a282 : 0x7b91ae, transparent: true, depthWrite: false, opacity: .22,
      }));
      haze.position.set(x, h, z);
      haze.scale.set(10, 5, 1);
      world.add(haze);
    }
    this.embers = Array.from({ length: 30 }, () => {
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
        map: this.hazeTexture, color: ember, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      }));
      const x = (random() - .5) * 24;
      const z = -26 + random() * 34;
      const seed = random() * 9;
      world.add(sprite);
      return { sprite, x, z, seed };
    });
  }

  wreck(parent, x, z, yaw, color) {
    const car = group(parent, x, 0, z);
    car.rotation.y = yaw;
    box(car, 0x222630, 0, .31, 0, 1.84, .33, 3.4);
    box(car, color, 0, .59, 0, 1.84, .49, 3.3).castShadow = true;
    box(car, 0x263239, 0, .98, -.18, 1.55, .44, 1.59);
    box(car, color, 0, 1.23, -.18, 1.52, .13, 1.52);
    for (const side of [-1, 1]) {
      for (const end of [-1, 1]) {
        const tire = cylinder(car, 0x191e26, side * .87, .27, end * 1.07, .36, .25, .36);
        tire.rotation.z = Math.PI / 2;
      }
      box(car, 0xd36c52, side * .62, .62, -1.66, .31, .13, .055, 1);
    }
  }

  barricade(parent) {
    const barrier = group(parent, 0, 0, FIELD.barricadeZ + .27);
    for (let i = -3; i <= 3; i++) {
      const x = i * 1.64;
      box(barrier, 0x404a4e, x, .26, 0, 1.56, .53, .84);
      box(barrier, concrete, x, .62, 0, 1.48, .37, .53).castShadow = true;
      box(barrier, 0x222b33, x, .86, 0, 1.43, .12, .51);
      for (let j = -2; j <= 2; j++) {
        const stripe = box(barrier, j % 2 ? 0x2e3339 : amber, x + j * .249, .63, .288, .143, .31, .035);
        stripe.rotation.z = -.43;
      }
      if (!(i % 2)) box(barrier, mint, x, .99, 0, .26, .12, .26, 2);
    }
  }

  gate(parent) {
    const gantry = group(parent, 0, 0, -18.9);
    for (const side of [-1, 1]) {
      box(gantry, 0x474955, side * 5.9, 1.95, 0, .47, 4.1, .51);
      box(gantry, concrete, side * 5.9, .4, 0, .99, .8, .99);
      box(gantry, ember, side * 5.9, 3.29, .29, .28, .27, .15, 2);
    }
    box(gantry, 0x535059, 0, 4.03, 0, 12.2, .42, .5);
    box(gantry, 0x253438, 0, 3.47, .2, 4.2, .93, .18);
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#263836';
    ctx.fillRect(0, 0, 512, 128);
    ctx.strokeStyle = '#78928a';
    ctx.lineWidth = 4;
    ctx.strokeRect(7, 7, 498, 114);
    ctx.fillStyle = '#e0c08c';
    ctx.font = 'bold 38px monospace';
    ctx.textAlign = 'center';
    ctx.fillText('HIGHWAY  07', 256, 58);
    ctx.font = '22px monospace';
    ctx.fillText('QUARANTINE DISTRICT', 256, 94);
    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(4.09, .85), new THREE.MeshBasicMaterial({ map, side: THREE.DoubleSide }));
    sign.position.set(0, 3.47, .306);
    gantry.add(sign);
  }

  makePerimeter(parent) {
    const rail = group(parent);
    for (let x = -5.7; x <= 5.7; x += .59) {
      box(rail, mint, x, .04, 0, .29, .022, .055, 1);
    }
    for (const x of [-5.7, 5.7]) {
      box(rail, steel, x, .33, 0, .35, .65, .38);
      box(rail, mint, x, .65, 0, .25, .14, .25, 2);
    }
    return rail;
  }

  makePad(pad) {
    const platform = group(this.scene, pad.x, 0, pad.z);
    cylinder(platform, 0x192929, 0, .045, 0, .91, .09, .91);
    const ring = new THREE.Mesh(new THREE.RingGeometry(.75, .84, 32), new THREE.MeshBasicMaterial({ color: mint, side: THREE.DoubleSide }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = .098;
    platform.add(ring);
    const corners = group(platform, 0, .11);
    for (let i = 0; i < 4; i++) {
      const axis = group(corners);
      axis.rotation.y = i * Math.PI / 2;
      box(axis, mint, 0, 0, .88, .39, .035, .07, 1);
    }
    if (pad.kind === 'turret') {
      box(platform, steel, 0, .14, 0, .48, .06, .33);
      box(platform, mint, 0, .16, .15, .14, .04, .29, 1);
    } else {
      box(platform, mint, 0, .15, 0, .49, .04, .105, 1);
      box(platform, mint, 0, .15, 0, .105, .04, .49, 1);
    }
    const turret = group(platform);
    cylinder(turret, 0x425963, 0, .32, 0, .5, .44, .5);
    box(turret, steel, 0, .65, 0, .67, .39, .7);
    box(turret, 0x263b49, 0, .74, .56, .23, .22, .77);
    box(turret, amber, 0, .84, -.04, .36, .055, .33, 2);
    turret.visible = false;
    const label = document.createElement('div');
    label.className = 'pad-label';
    const name = document.createElement('span');
    name.textContent = pad.label;
    const cost = document.createElement('b');
    label.append(name, cost);
    this.labels.append(label);
    return { platform, corners, ring, turret, label, cost };
  }

  resize() {
    const width = this.canvas.clientWidth;
    const height = this.canvas.clientHeight;
    if (!width || !height || (this.width === width && this.height === height)) return;
    this.width = width;
    this.height = height;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.webgl.setSize(width, height, false);
  }

  placeLabel(element, x, y, z) {
    this.projected.set(x, y, z).project(this.camera);
    const sx = (this.projected.x + 1) * this.width * .5;
    const sy = (1 - this.projected.y) * this.height * .5;
    element.style.transform = `translate3d(${sx}px,${sy}px,0) translate(-50%,-50%)`;
  }

  burst(x, y, z, color, count, speed) {
    for (let i = 0; i < count; i++) {
      if (this.particles.length >= 200) break;
      const mesh = ball(this.scene, color, x, y, z, .07, .07, .07, 2);
      const phase = Math.random() * Math.PI * 2;
      const force = speed * (.35 + Math.random() * .65);
      const life = .16 + Math.random() * .36;
      const dx = Math.cos(phase) * force;
      const dz = Math.sin(phase) * force;
      this.particles.push({ mesh, life, total: life, dx, dz, dy: force * .7, size: .065 + Math.random() * .05 });
    }
  }

  shot(event) {
    const y = event.turret ? .77 : 1.2;
    const from = new THREE.Vector3(event.x + Math.sin(event.yaw) * .88, y, event.z + Math.cos(event.yaw) * .88);
    const to = new THREE.Vector3(event.tx, 1.12 * event.scale, event.tz);
    const length = from.distanceTo(to);
    const tracer = box(this.scene, event.turret ? mint : amber, 0, 0, 0, .061, .061, length, 3);
    tracer.position.copy(from).lerp(to, .5);
    tracer.lookAt(to);
    this.particles.push({ mesh: tracer, life: .059, total: .059 });
    const flash = ball(this.scene, amber, from.x, y, from.z, .24, .17, .24, 3);
    this.particles.push({ mesh: flash, life: .065, total: .065 });
    this.burst(event.tx, 1.1 * event.scale, event.tz, event.turret ? mint : amber, 3, 2.5);
  }

  popup(event, text, className) {
    if (this.popups.length >= 20) return;
    const label = document.createElement('span');
    label.textContent = text;
    label.className = `float-label ${className}`;
    this.labels.append(label);
    this.popups.push({ label, x: event.x, z: event.z, life: .95 });
  }

  effect(event) {
    switch (event.type) {
      case 'shot': this.shot(event); break;
      case 'kill':
        this.burst(event.x, .9, event.z, ember, event.kind === 'brute' ? 14 : 8, 4.8);
        this.popup(event, event.combo > 1 ? `+${event.points}  ×${event.combo}` : `+${event.points}`, 'points');
        this.shake = Math.max(this.shake, event.kind === 'brute' ? .16 : .058);
        break;
      case 'cash': this.popup(event, `+$${event.value}`, 'money'); break;
      case 'build':
        this.burst(event.x, .4, event.z, mint, 21, 5.5);
        this.popup(event, 'ONLINE', 'money');
        this.shake = .15;
        break;
      case 'dash': this.burst(event.x, .25, event.z, mint, 8, 3.8); break;
      case 'hurt':
      case 'breach':
        this.shake = .32;
        this.burst(event.x, .6, event.z, ember, 8, 3.8);
        break;
    }
  }

  reset() {
    for (const model of this.enemies.values()) this.scene.remove(model.person);
    for (const mesh of this.drops.values()) this.scene.remove(mesh);
    for (const particle of this.particles) this.scene.remove(particle.mesh);
    for (const popup of this.popups) popup.label.remove();
    this.enemies.clear();
    this.drops.clear();
    this.particles = [];
    this.popups = [];
    this.shake = 0;
  }

  syncUnits(game, ready) {
    if (ready) {
      pose(this.player, { x: 0, z: 1.5, yaw: Math.PI - Math.sin(this.time * 1.6) * .41 }, this.time, .2, true);
    } else {
      pose(this.player, game.player, this.time, game.player.moving, true);
    }
    for (const unit of this.demo) {
      unit.model.person.visible = ready;
      if (!ready) continue;
      unit.x = Math.sin(unit.id * 2.4) * 4.55 + Math.sin(this.time + unit.id) * .18;
      unit.z = -2.3 - ((unit.id * 1.39 - this.time * .52 + 120) % 15);
      unit.yaw = Math.atan2(-unit.x * .25, 2.8);
      pose(unit.model, unit, this.time, .76);
    }
    if (ready && Math.floor(this.time * 2.6) !== this.demoBeat) {
      this.demoBeat = Math.floor(this.time * 2.6);
      const target = this.demo[this.demoBeat % 7];
      this.shot({ x: 0, z: 1.5, yaw: Math.atan2(target.x, target.z - 1.5), tx: target.x, tz: target.z, scale: 1 });
    }

    const live = new Set();
    for (const enemy of game.enemies) {
      live.add(enemy.id);
      let model = this.enemies.get(enemy.id);
      if (!model) {
        model = character(this.scene, enemy.kind, this.shadowMaterial);
        this.enemies.set(enemy.id, model);
      }
      pose(model, enemy, this.time, enemy.stun > 0 ? .28 : 1);
    }
    for (const [id, model] of this.enemies) {
      if (live.has(id)) continue;
      this.scene.remove(model.person);
      this.enemies.delete(id);
    }
    live.clear();
    for (const drop of game.loot) {
      live.add(drop.id);
      let mesh = this.drops.get(drop.id);
      if (!mesh) {
        mesh = box(this.scene, mint, 0, 0, 0, .34, .15, .25, 2);
        this.drops.set(drop.id, mesh);
      }
      mesh.position.set(drop.x, .25 + Math.sin(this.time * 6 + drop.id) * .08, drop.z);
      mesh.rotation.y = this.time * 3.7 + drop.id;
    }
    for (const [id, mesh] of this.drops) {
      if (live.has(id)) continue;
      this.scene.remove(mesh);
      this.drops.delete(id);
    }
  }

  draw(game, dt) {
    this.resize();
    if (!this.width) return;
    const ready = game.phase === 'ready';
    const motion = game.phase === 'paused' ? 0 : dt;
    this.time += motion;
    this.shake = Math.max(0, this.shake - motion * 1.8);
    const portrait = Math.min(this.camera.aspect, 1);
    const distance = Math.max(1, .52 / portrait);
    const shake = Math.sin(this.time * 103) * this.shake;
    this.camera.position.set(shake, 14.5 * distance, 18.6 * distance);
    this.camera.lookAt(shake * .35, 0, -3.1);
    this.camera.updateMatrixWorld();
    this.perimeter.position.z = (game.expanded ? FIELD.expandedFront : FIELD.front) - .2;

    this.syncUnits(game, ready);
    for (const [i, visual] of this.pads.entries()) {
      const pad = game.pads[i];
      const affordable = game.cash >= pad.cost;
      visual.turret.visible = pad.built && pad.kind === 'turret';
      visual.turret.rotation.y = pad.yaw;
      visual.corners.rotation.y = pad.progress * Math.PI * .5;
      visual.ring.material.color.setHex(pad.built || affordable ? mint : amber);
      visual.label.hidden = game.phase !== 'playing' || pad.built;
      if (!visual.label.hidden) {
        visual.label.classList.toggle('funded', affordable);
        visual.cost.textContent = pad.progress ? `${Math.min(99, Math.floor(pad.progress * 100))}%` : `$${pad.cost}`;
        this.placeLabel(visual.label, pad.x, .48, pad.z + .74);
      }
    }

    for (const { sprite, x, z, seed } of this.embers) {
      const drift = (this.time * .35 + seed) % 3.8;
      sprite.position.set(x + Math.sin(this.time * .5 + seed) * .5, .6 + drift, z);
      sprite.scale.setScalar(.1 + seed * .021);
      sprite.material.opacity = Math.sin(drift / 3.8 * Math.PI) * .85;
    }
    this.particles = this.particles.filter(particle => {
      particle.life -= motion;
      if (particle.life <= 0) {
        this.scene.remove(particle.mesh);
        return false;
      }
      if (particle.size) {
        particle.mesh.position.x += particle.dx * motion;
        particle.mesh.position.z += particle.dz * motion;
        particle.mesh.position.y = Math.max(.055, particle.mesh.position.y + particle.dy * motion);
        particle.dy -= 12 * motion;
        particle.mesh.scale.setScalar(particle.size * (particle.life / particle.total + .2));
      }
      return true;
    });
    this.popups = this.popups.filter(popup => {
      popup.life -= motion;
      if (popup.life <= 0) {
        popup.label.remove();
        return false;
      }
      this.placeLabel(popup.label, popup.x, 1.7 + (1 - popup.life) * 1.5, popup.z);
      popup.label.style.opacity = Math.min(1, popup.life * 2.8);
      return true;
    });
    this.webgl.render(this.scene, this.camera);
  }
}

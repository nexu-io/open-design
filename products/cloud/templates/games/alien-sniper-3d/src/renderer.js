import * as THREE from '../vendor/three.module.min.js';
import { PALETTES, SKIN, WARDROBE } from './config.js';

const geometry = {
  box: new THREE.BoxGeometry(),
  orb: new THREE.SphereGeometry(1, 20, 14),
  tube: new THREE.CylinderGeometry(1, 1, 1, 20),
  dome: new THREE.SphereGeometry(1, 22, 12, 0, Math.PI * 2, 0, Math.PI / 2),
  ring: new THREE.TorusGeometry(1, .025, 7, 48),
  spark: new THREE.OctahedronGeometry(1),
};

const paintCache = new Map();
function paint(color, glow = 0) {
  const key = color + '/' + glow;
  if (!paintCache.has(key)) {
    paintCache.set(key, new THREE.MeshStandardMaterial({
      color, roughness: .47, metalness: .12, emissive: color, emissiveIntensity: glow,
    }));
  }
  return paintCache.get(key);
}

function shape(group, form, material, x, y, z, sx, sy, sz) {
  const mesh = new THREE.Mesh(geometry[form], material);
  mesh.position.set(x, y, z);
  mesh.scale.set(sx, sy, sz);
  group.add(mesh);
  return mesh;
}

function origin(parent, x = 0, y = 0, z = 0) {
  const group = new THREE.Group();
  group.position.set(x, y, z);
  parent.add(group);
  return group;
}

function contactShadow(parent, x, z, sx, sz) {
  shape(parent, 'tube', paint(0x343052), x, .018, z, sx, .019, sz);
}

function makePerson(parent, number) {
  const root = origin(parent);
  const core = origin(root);
  const clothes = paint(WARDROBE[number % WARDROBE.length]);
  const skin = paint(SKIN[number % SKIN.length]);
  const shoe = paint(0x273652);
  const ivory = paint(0xffebc6);
  const legs = [-1, 1].map(side => {
    const leg = origin(core, side * .175, .55, 0);
    shape(leg, 'orb', shoe, 0, -.17, 0, .135, .31, .142);
    shape(leg, 'orb', ivory, 0, -.43, .052, .15, .114, .225);
    return leg;
  });
  const body = shape(core, 'orb', clothes, 0, .84, 0, .367, .4, .247);
  for (const side of [-1, 1]) {
    const arm = shape(core, 'orb', clothes, side * .345, .82, 0, .113, .285, .123);
    arm.rotation.z = side * .2;
    shape(core, 'orb', skin, side * .41, .619, .025, .096, .11, .1);
  }

  const disguise = origin(core);
  const humanHead = shape(disguise, 'orb', skin, 0, 1.37, 0, .31, .327, .285);
  shape(disguise, 'orb', ivory, 0, 1.56, -.019, .321, .155, .293);
  shape(disguise, 'orb', clothes, 0, 1.526, .173, .298, .05, .23);
  for (const side of [-1, 1]) {
    shape(disguise, 'orb', shoe, side * .102, 1.376, .264, .037, .044, .024);
  }
  shape(disguise, 'orb', shoe, 0, 1.264, .267, .07, .014, .016);

  const alien = origin(core);
  alien.visible = false;
  const green = paint(0x94ec45, .15);
  const eye = paint(0x12223f);
  const pupil = paint(0xdfff85, .9);
  const alienHead = shape(alien, 'orb', green, 0, 1.42, 0, .385, .356, .301);
  for (const side of [-1, 1]) {
    const antenna = shape(alien, 'tube', green, side * .245, 1.817, -.011, .034, .26, .034);
    antenna.rotation.z = -side * .33;
    shape(alien, 'orb', pupil, side * .291, 1.935, -.011, .09, .09, .09);
    const eyelid = shape(alien, 'orb', eye, side * .149, 1.457, .249, .137, .146, .076);
    eyelid.rotation.z = side * .32;
    shape(alien, 'orb', pupil, side * .164, 1.475, .314, .049, .07, .018);
    shape(alien, 'orb', paint(0x5dba50), side * .326, 1.359, .03, .15, .091, .11);
  }
  shape(alien, 'orb', eye, 0, 1.29, .278, .098, .033, .038);
  const badge = shape(alien, 'spark', pupil, 0, .91, .238, .115, .128, .034);
  badge.rotation.z = .18;
  contactShadow(root, 0, 0, .36, .23);
  return { root, core, disguise, alien, humanHead, alienHead, body, legs };
}

function makeUfo(parent, accent = 0x77ffe6) {
  const root = origin(parent);
  const frame = paint(0x515ab1);
  const light = paint(accent, .7);
  const shell = shape(root, 'orb', frame, 0, 0, 0, 1.13, .24, .86);
  shape(root, 'orb', paint(0xb6a6e9), 0, .113, 0, 1.15, .125, .88);
  shape(root, 'dome', paint(0x67d9de, .25), 0, .16, 0, .65, .48, .55);
  shape(root, 'orb', paint(0xc4fff2, .48), -.23, .52, .21, .18, .052, .08).rotation.z = .26;
  shape(root, 'orb', light, 0, -.206, 0, .46, .12, .37);
  const rim = shape(root, 'ring', light, 0, .095, 0, 1.13, .87, 1);
  rim.rotation.x = -Math.PI / 2;
  for (let i = 0; i < 8; i++) {
    const angle = i * Math.PI / 4;
    shape(root, 'orb', light, Math.cos(angle) * .99, .01, Math.sin(angle) * .76, .102, .064, .084);
  }
  const hitArea = shape(root, 'orb', frame, 0, .185, 0, .98, .37, .71);
  hitArea.visible = false;
  return { root, shell, hitArea };
}

function planter(parent, x, z, colors) {
  const palette = [0x5dbb7c, 0x95d88d, 0x46ac9a, 0x3d9a80];
  shape(parent, 'box', paint(0x414769), x, .21, z, 1.05, .42, .65);
  shape(parent, 'box', paint(colors.trim), x, .38, z, 1.08, .07, .7);
  for (let i = 0; i < 4; i++) {
    shape(parent, 'orb', paint(palette[i]), x + (i - 1.5) * .25, .53 + (i % 2) * .13, z, .21, .25, .22);
  }
}

function kiosk(parent, x, z, colors, terminal) {
  const structure = paint(0x414b78);
  shape(parent, 'box', structure, x, .63, z, 1.65, 1.26, .88);
  shape(parent, 'box', paint(colors.accent), x, 1.15, z + .46, 1.47, .22, .15);
  shape(parent, 'box', paint(0x293453), x, .74, z + .451, 1.29, .48, .04);
  for (let i = 0; i < 5; i++) {
    const roof = shape(parent, 'box', paint(i % 2 ? colors.roof : colors.accent), x + (i - 2) * .355, 1.49, z + .11, .357, .16, 1.28);
    roof.rotation.x = terminal ? 0 : -.15;
  }
  for (const side of [-1, 1]) {
    shape(parent, 'orb', paint(colors.trim, .7), x + side * .53, 1.04, z + .51, .08, .05, .032);
  }
}

function batchScenery(group) {
  const batches = new Map();
  for (const mesh of group.children) {
    const key = mesh.geometry.id + '/' + mesh.material.id;
    if (!batches.has(key)) batches.set(key, []);
    batches.get(key).push(mesh);
  }
  group.clear();
  for (const meshes of batches.values()) {
    const [sample] = meshes;
    if (meshes.length === 1) {
      group.add(sample);
      continue;
    }
    const batch = new THREE.InstancedMesh(sample.geometry, sample.material, meshes.length);
    meshes.forEach((mesh, i) => {
      mesh.updateMatrix();
      batch.setMatrixAt(i, mesh.matrix);
    });
    group.add(batch);
  }
}

function skyline(parent) {
  const city = origin(parent);
  const towers = [
    [-8.8, -10, 2.6, 8.2], [-6.65, -12, 1.6, 10.3], [-4.4, -15, 2.1, 5.2],
    [5.35, -13, 2.1, 7.6], [7.75, -11, 1.9, 10], [9.35, -9, 2.1, 6.8],
  ];
  towers.forEach(([x, z, width, height], i) => {
    const base = -6;
    const color = paint(i % 2 ? 0x584b7c : 0x555681);
    const cap = paint(i % 2 ? 0x7883a7 : 0x8d76a5);
    const lit = paint(i % 2 ? 0x77d4d6 : 0xffbf87, .32);
    shape(city, 'box', color, x, base + height / 2, z, width, height, 1.65);
    shape(city, 'box', cap, x, base + height, z, width * 1.05, .15, 1.75);
    shape(city, 'box', color, x, base + height + .36, z, width * .68, .65, 1.23);
    for (let floor = 1; floor < height; floor++) {
      for (let bay = -1; bay <= 1; bay++) {
        if ((floor * 7 + bay * 3 + i) % 4 === 0) continue;
        shape(city, 'box', lit, x + bay * width * .25, base + floor, z + .83, width * .12, .07, .035);
      }
    }
  });
  batchScenery(city);
}

function buildDistrict(parent, district) {
  const colors = PALETTES[district];
  const deck = origin(parent);
  shape(deck, 'box', paint(0x383b64), 0, -.88, 0, 11.65, 1.43, 8.95);
  shape(deck, 'box', paint(colors.accent), 0, -.32, 0, 11.8, .14, 9.04);
  shape(deck, 'box', paint(colors.deck), 0, -.145, 0, 11.65, .29, 8.9);
  for (let row = 0; row < 7; row++) {
    for (let col = 0; col < 9; col++) {
      const material = paint((row + col) % 3 === 0 ? colors.deck : colors.tile);
      shape(deck, 'box', material, (col - 4) * 1.26, -.013, (row - 3) * 1.19, 1.23, .024, 1.16);
    }
  }

  const rails = paint(0x3d4870);
  const lights = paint(colors.trim, .58);
  for (const side of [-1, 1]) {
    shape(deck, 'box', rails, side * 5.55, .15, -.24, .19, .31, 7.85);
    shape(deck, 'box', lights, side * 5.55, .323, -.24, .14, .04, 7.74);
    for (let i = 0; i < 5; i++) {
      shape(deck, 'box', paint(0x827db2), side * 5.55, .35, i * 1.75 - 3.72, .28, .7, .24);
    }
  }
  shape(deck, 'box', rails, 0, .26, -4.11, 11.13, .52, .21);
  shape(deck, 'box', lights, 0, .55, -4.11, 11.15, .06, .19);
  for (let i = -4; i <= 4; i++) {
    shape(deck, 'box', lights, i * 1.2, -.61, 4.49, .73, .075, .025);
  }

  kiosk(deck, -4.05, -3.56, colors, district === 'terminal');
  kiosk(deck, 3.9, -3.56, colors, district !== 'market');
  planter(deck, -4.58, 2.83, colors);
  planter(deck, 4.65, 2.72, colors);
  if (district === 'garden' || district === 'skyline') {
    planter(deck, -5.02, -.68, colors);
    planter(deck, 5.02, -.46, colors);
  }
  for (const x of [-2.14, 2.14]) {
    shape(deck, 'tube', rails, x, .88, -3.93, .043, 1.76, .043);
    shape(deck, 'orb', lights, x, 1.78, -3.93, .122, .09, .122);
  }
  for (let i = 0; i < 7; i++) {
    shape(deck, 'box', paint(colors.roof), i * .52 - 1.56, .008, 3.67, .26, .018, .18);
  }
  if (district === 'market') {
    for (let i = -3; i <= 3; i++) {
      const x = i * .53;
      shape(deck, 'orb', paint(i % 2 ? colors.roof : colors.accent, .4), x, 1.43 + x * x * .105, -3.94, .095, .112, .095);
    }
  }
  if (district === 'garden') {
    for (const x of [-1.15, 1.15]) {
      planter(deck, x, -3.88, colors);
      shape(deck, 'orb', paint(colors.accent, .15), x, .85, -3.88, .18, .12, .15);
    }
  }
  if (district === 'terminal' || district === 'skyline') {
    const landingRing = shape(deck, 'ring', lights, 0, .013, -1.68, 1.02, 1.02, .15);
    landingRing.rotation.x = -Math.PI / 2;
    shape(deck, 'box', paint(colors.trim), 0, .014, -1.68, .22, .014, .62);
    shape(deck, 'box', paint(colors.trim), 0, .014, -1.68, .62, .014, .22);
  }
  batchScenery(deck);
}

export class CityView {
  constructor(canvas, effects) {
    this.canvas = canvas;
    this.effects = effects;
    this.aim = { x: .5, y: .54 };
    this.zoom = 1;
    this.aiming = false;
    this.recoil = 0;
    this.focusKick = 0;
    this.focusPoint = { x: .5, y: .54 };
    this.particles = [];
    this.ray = new THREE.Raycaster();
    this.worldPoint = new THREE.Vector3();
    this.models = new Map();
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-6, 6, 12, -12, .1, 100);
    this.camera.position.set(2.2, 10.45, 18.6);
    this.camera.lookAt(0, 0, 0);
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.6));
    this.renderer.setClearColor(0x000000, 0);

    this.scene.add(new THREE.HemisphereLight(0xffe9da, 0x786bd4, 2.16));
    const key = new THREE.DirectionalLight(0xffdcc0, 2.25);
    key.position.set(-6, 10, 7);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0x83e0ff, 1.8);
    rim.position.set(6, 3, -6);
    this.scene.add(rim);
    this.scanLight = new THREE.DirectionalLight(0x75ffee, 1.15);
    this.scanLight.position.set(-2, 2, 4);
    this.scene.add(this.scanLight);

    this.land = origin(this.scene);
    skyline(this.scene);
    this.cast = origin(this.scene);
    this.fx = origin(this.scene);
    this.sweep = shape(this.scene, 'box', paint(0x7effd9, .9), 0, .035, 0, 11.22, .014, .055);
    this.beacon = shape(this.scene, 'ring', paint(0x9affdc, .95), 0, .045, 0, .53, .53, 1);
    this.beacon.rotation.x = -Math.PI / 2;
    this.beacon.visible = false;
    this.setDistrict('market');

    new THREE.TextureLoader().load('./assets/bg.jpg', texture => {
      texture.colorSpace = THREE.SRGBColorSpace;
      this.backdrop = texture;
      this.scene.background = texture;
      this.fitBackdrop();
    }, undefined, () => {
      // The stage gradient stays visible if the backdrop cannot load.
    });

    this.resize = new ResizeObserver(() => {
      this.width = Math.max(1, canvas.clientWidth);
      this.height = Math.max(1, canvas.clientHeight);
      this.renderer.setSize(this.width, this.height, false);
      this.fitBackdrop();
    });
    this.resize.observe(canvas);
    this.width = canvas.clientWidth || 390;
    this.height = canvas.clientHeight || 844;
  }

  fitBackdrop() {
    if (!this.backdrop) return;
    const ratio = this.width / this.height;
    const imageRatio = this.backdrop.image.width / this.backdrop.image.height;
    const x = Math.min(1, ratio / imageRatio);
    const y = Math.min(1, imageRatio / ratio);
    this.backdrop.repeat.set(x, y);
    this.backdrop.offset.set((1 - x) * .66, (1 - y) * .39);
  }

  setDistrict(district) {
    if (district === this.district) return;
    this.land.traverse(node => {
      if (node.isInstancedMesh) node.dispose();
    });
    this.land.clear();
    buildDistrict(this.land, district);
    this.district = district;
  }

  showTitle(district) {
    this.clearCast();
    this.setDistrict(district);
    this.hero = makePerson(this.cast, 1);
    this.hero.disguise.visible = false;
    this.hero.alien.visible = true;
    this.hero.root.scale.setScalar(2.54);
    this.hero.root.position.set(-.62, 0, .82);
    const jetpack = paint(0x5661b4);
    shape(this.hero.core, 'orb', jetpack, 0, .87, -.235, .325, .47, .25);
    for (const side of [-1, 1]) {
      shape(this.hero.core, 'tube', jetpack, side * .31, .83, -.225, .13, .52, .13);
      shape(this.hero.core, 'orb', paint(0x7dfbea, .65), side * .31, .55, -.225, .105, .066, .103);
    }
    this.guests = [
      { model: makePerson(this.cast, 0), x: -3.65, z: 2.1 },
      { model: makePerson(this.cast, 4), x: 2.45, z: 2.55 },
      { model: makePerson(this.cast, 3), x: 3.65, z: -.9 },
      { model: makePerson(this.cast, 2), x: -2.1, z: -2.1 },
    ];
    this.titleUfo = makeUfo(this.cast);
    this.titleUfo.root.scale.setScalar(1.25);
  }

  clearCast() {
    this.cast.clear();
    this.fx.clear();
    this.particles.length = 0;
    this.models.clear();
    this.effects.replaceChildren();
    this.zoom = 1;
    this.recoil = 0;
    this.focusKick = 0;
    this.aiming = false;
    this.aim = { x: .5, y: .54 };
  }

  showMission(game) {
    this.clearCast();
    this.setDistrict(game.mission.district);
    game.actors.forEach((actor, index) => {
      const model = actor.boss ? makeUfo(this.cast, 0xff9f76) : makePerson(this.cast, (index * 5 + game.index) % 12);
      model.root.userData.id = actor.id;
      this.models.set(actor.id, model);
    });
  }

  updateCamera(isTitle, dt) {
    this.zoom = THREE.MathUtils.damp(this.zoom, this.aiming ? 1.23 : 1, 12, dt);
    this.recoil = Math.max(0, this.recoil - dt * 3.8);
    this.focusKick = Math.max(0, this.focusKick - dt * 1.65);
    const aspect = this.width / this.height;
    const wide = Math.max(11.85, aspect * 15.5);
    const effectiveZoom = this.zoom + this.focusKick * .14;
    const halfX = wide / (2 * effectiveZoom);
    const halfY = wide / (2 * aspect * effectiveZoom);
    const shake = this.recoil * Math.sin(this.recoil * 53);
    const focus = this.aiming ? this.aim : this.focusPoint;
    const adjustment = effectiveZoom - 1;
    const x = (focus.x - .5) * 2 * halfX * adjustment + shake * .23;
    const y = halfY * (isTitle ? .27 : .13) + (.5 - focus.y) * 2 * halfY * adjustment + shake * .14;
    this.camera.left = x - halfX;
    this.camera.right = x + halfX;
    this.camera.top = y + halfY;
    this.camera.bottom = y - halfY;
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
  }

  draw(game, time, dt) {
    const isTitle = game.state === 'title';
    const active = game.state === 'playing';
    this.scanLight.visible = !isTitle && game.scanner;
    this.sweep.visible = this.scanLight.visible;
    this.sweep.position.z = ((game.elapsed * 2.4) % 8.2) - 4.1;
    this.beacon.visible = isTitle;
    this.updateCamera(isTitle, dt);

    if (isTitle) {
      if (this.hero) {
        this.hero.core.position.y = .04 + .065 * Math.sin(time * 2.2);
        this.hero.core.rotation.y = .15 + Math.sin(time * .8) * .14;
        this.titleUfo.root.position.set(2.87 + .22 * Math.sin(time * 1.1), 3.45 + .19 * Math.sin(time * 2), -2.7);
        this.titleUfo.root.rotation.set(.09 * Math.sin(time * 1.3), time * .3, -.13);
        this.beacon.position.x = this.hero.root.position.x;
        this.beacon.position.z = this.hero.root.position.z;
        this.beacon.scale.setScalar(.95 + Math.sin(time * 2.1) * .1);
        for (const [i, guest] of this.guests.entries()) {
          const phase = time * 1.2 + i;
          this.movePerson(guest.model, guest.x + .32 * Math.sin(phase), guest.z, phase, Math.cos(phase));
        }
      }
    } else {
      for (const actor of game.actors) {
        const model = this.models.get(actor.id);
        if (!model) continue;
        model.root.visible = actor.hp > 0;
        if (!model.root.visible) continue;
        if (actor.boss) {
          model.root.position.set(actor.x, actor.y, actor.z);
          model.root.rotation.set(.08, game.elapsed, .13 * Math.sin(game.elapsed * 2.4));
        } else {
          this.movePerson(model, actor.x, actor.z, game.elapsed * 7 + actor.phase, actor.direction, actor.pace);
          model.disguise.visible = !(actor.alien && game.scanner);
          model.alien.visible = !model.disguise.visible;
        }
      }
    }
    if (active || game.state === 'victory' || game.state === 'gameover') this.updateParticles(dt);
    this.renderer.render(this.scene, this.camera);
  }

  movePerson(model, x, z, phase, direction, pace = .56) {
    model.root.position.set(x, 0, z);
    model.core.rotation.y = direction * .34;
    model.core.position.y = Math.abs(Math.sin(phase)) * .075 * pace;
    model.legs[0].rotation.x = Math.sin(phase) * .53 * pace;
    model.legs[1].rotation.x = -model.legs[0].rotation.x;
  }

  pick(game) {
    this.scene.updateMatrixWorld(true);
    this.ray.setFromCamera({ x: this.aim.x * 2 - 1, y: 1 - this.aim.y * 2 }, this.camera);
    const parts = [];
    for (const actor of game.actors) {
      if (actor.hp <= 0) continue;
      const model = this.models.get(actor.id);
      if (actor.boss) {
        model.hitArea.userData.zone = 'body';
        parts.push(model.shell, model.hitArea);
      } else {
        const head = actor.alien && game.scanner ? model.alienHead : model.humanHead;
        head.userData.zone = 'head';
        parts.push(head, model.body);
      }
    }
    const hit = this.ray.intersectObjects(parts, false)[0];
    if (!hit) {
      this.ray.ray.at(18, this.worldPoint);
      return {};
    }
    let owner = hit.object;
    while (owner.userData.id === undefined) owner = owner.parent;
    this.worldPoint.copy(hit.point);
    return { id: owner.userData.id, zone: hit.object.userData.zone || 'body' };
  }

  feedback(result) {
    const { kind, points, multiplier, hp } = result;
    const alert = kind === 'civilian' || kind === 'shielded' || kind === 'miss';
    const labels = {
      civilian: 'CIVILIAN', shielded: 'DISGUISE SHIELD', miss: 'MISSED',
      headshot: 'HEADSHOT', stun: 'STUNNED', bossHit: 'SHIELD DOWN TO ' + hp, bossDown: 'UFO DISABLED',
    };
    const popup = document.createElement('div');
    popup.className = 'popup';
    popup.dataset.tone = alert ? 'alert' : 'hit';
    popup.style.left = (Math.min(.76, Math.max(.24, this.aim.x)) * 100) + '%';
    popup.style.top = (Math.min(.78, Math.max(.23, this.aim.y)) * 100) + '%';
    popup.textContent = labels[kind] + (points ? ' +' + points : '') + (multiplier > 1 ? ' ×' + multiplier : '');
    this.effects.append(popup);
    popup.addEventListener('animationend', () => popup.remove(), { once: true });
    this.recoil = .45;
    if (kind === 'headshot' || kind === 'bossDown' || multiplier > 1) {
      this.focusKick = .8;
      this.focusPoint = { ...this.aim };
    }

    const color = alert ? 0xff8c9a : 0xbaff82;
    const direction = this.ray.ray.direction;
    const tracer = shape(this.fx, 'tube', paint(0x9fffe9, 1.3), 0, 0, 0, .026, 3.7, .026);
    tracer.position.copy(this.worldPoint).addScaledVector(direction, -1.85);
    tracer.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction);
    this.particles.push({ mesh: tracer, life: .085 });
    for (let i = 0; i < (alert ? 5 : 16); i++) {
      const spark = shape(this.fx, 'spark', paint(color, .95), 0, 0, 0, .072, .072, .072);
      spark.position.copy(this.worldPoint);
      const velocity = new THREE.Vector3(Math.random() - .5, Math.random() * .75, Math.random() - .5).multiplyScalar(4);
      this.particles.push({ mesh: spark, life: .28 + Math.random() * .34, velocity });
    }
  }

  updateParticles(dt) {
    for (let index = this.particles.length - 1; index >= 0; index--) {
      const particle = this.particles[index];
      particle.life -= dt;
      if (particle.life <= 0) {
        this.fx.remove(particle.mesh);
        this.particles.splice(index, 1);
      } else if (particle.velocity) {
        particle.velocity.y -= dt * 4;
        particle.mesh.position.addScaledVector(particle.velocity, dt);
        particle.mesh.rotation.x += dt * 7;
        particle.mesh.scale.setScalar(.13 * particle.life);
      }
    }
  }
}

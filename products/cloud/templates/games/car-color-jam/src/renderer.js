import { DIRECTIONS, LOT, PALETTE, RULES, bayPosition, gridPosition } from './config.js';
import { isOpen } from './game.js';

const ROAD = 0x344b55;
const STRIPE = 0x72908d;

function roundedGeometry(T, width, height, depth, radius) {
  const x = width / 2 - radius;
  const z = depth / 2 - radius;
  const shape = new T.Shape();
  shape.moveTo(-x, -z);
  shape.lineTo(x, -z);
  shape.lineTo(x, z);
  shape.lineTo(-x, z);
  shape.closePath();
  const bevel = Math.min(radius, height / 2);
  const geometry = new T.ExtrudeGeometry(shape, {
    depth: height - 2 * bevel, bevelEnabled: true, bevelSize: radius,
    bevelThickness: bevel, bevelSegments: 3, curveSegments: 3, steps: 1,
  });
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(0, bevel, 0);
  geometry.computeVertexNormals();
  return geometry;
}

function canvasTexture(T, width, height, paint) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  paint(canvas.getContext('2d'), width, height);
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

export function createRenderer(T, canvas, effects) {
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.5));
  renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.25;

  const scene = new T.Scene();
  scene.background = new T.Color(0xcadfd6);
  new T.TextureLoader().load(new URL('../assets/bg.jpg', import.meta.url).href, texture => {
    texture.colorSpace = T.SRGBColorSpace;
    scene.background = texture;
  });
  const camera = new T.OrthographicCamera();
  const target = new T.Vector3(0, 0, 0.05);
  const sun = new T.DirectionalLight(0xfff1d1, 3.35);
  sun.position.set(-3.5, 9, 4);
  const rim = new T.DirectionalLight(0xa3d6ff, 1.15);
  rim.position.set(4, 3, -6);
  scene.add(sun, rim, new T.HemisphereLight(0xf1fffc, 0x53646b, 2.1));

  const materials = new Map();
  const unitCube = new T.BoxGeometry();
  const unitPlane = new T.PlaneGeometry().rotateX(-Math.PI / 2);
  const round = new T.SphereGeometry(1, 12, 8);
  const wheelShape = new T.CylinderGeometry(0.124, 0.124, 0.11, 12).rotateZ(Math.PI / 2);
  const hubShape = new T.CylinderGeometry(0.061, 0.061, 0.12, 10).rotateZ(Math.PI / 2);
  const slabShape = roundedGeometry(T, 9.8, 0.52, 11.99, 0.45);
  const pavementShape = roundedGeometry(T, 9.56, 0.14, 11.68, 0.33);
  const asphaltShape = roundedGeometry(T, 9.05, 0.07, 11.09, 0.21);
  const islandShape = roundedGeometry(T, 8.85, 0.08, 1.04, 0.21);
  const carShapes = [1.10, 1.38].map(length => ({
    length,
    sill: roundedGeometry(T, 1.04, 0.16, length, 0.12),
    body: roundedGeometry(T, 1.05, 0.29, length, 0.15),
    glass: roundedGeometry(T, 0.80, 0.23, length - (length > 1.2 ? 0.21 : 0.39), 0.10),
    roof: roundedGeometry(T, 0.72, 0.085, length - (length > 1.2 ? 0.35 : 0.53), 0.067),
  }));

  const shadowMap = canvasTexture(T, 64, 64, (ctx, w, h) => {
    const gradient = ctx.createRadialGradient(w / 2, h / 2, 3, w / 2, h / 2, w / 2);
    gradient.addColorStop(0, '#152b26c9');
    gradient.addColorStop(.48, '#152b2688');
    gradient.addColorStop(1, '#152b2600');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, w, h);
  });
  const shade = new T.MeshBasicMaterial({ map: shadowMap, transparent: true, depthWrite: false });
  const arrowMap = canvasTexture(T, 96, 96, (ctx) => {
    ctx.fillStyle = '#fffdf1';
    ctx.beginPath();
    ctx.moveTo(48, 9);
    ctx.lineTo(86, 50);
    ctx.lineTo(62, 50);
    ctx.lineTo(62, 81);
    ctx.lineTo(34, 81);
    ctx.lineTo(34, 50);
    ctx.lineTo(10, 50);
    ctx.closePath();
    ctx.fill();
  });
  const arrowInk = new T.MeshBasicMaterial({ map: arrowMap, transparent: true, depthWrite: false });
  const symbols = Object.fromEntries(Object.entries(PALETTE).map(([id, color]) => [id, new T.MeshBasicMaterial({
    transparent: true, depthWrite: false,
    map: canvasTexture(T, 64, 64, ctx => {
      ctx.fillStyle = '#fffdf5';
      ctx.font = '900 47px system-ui';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(color.mark, 32, 33);
    }),
  })]));

  const district = new T.Group();
  const layout = new T.Group();
  const traffic = new T.Group();
  const sidewalk = new T.Group();
  scene.add(district, layout, traffic, sidewalk);
  const models = [];
  const bayLights = [];
  const tileMarks = [];
  let layoutMoves = -1;
  const queuePeople = [];
  const particles = [];
  const vector = new T.Vector3();
  const ray = new T.Raycaster();
  const pointer = new T.Vector2();
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let width = 0;
  let height = 0;
  let shake = 0;
  let time = 0;
  let blocked = null;

  function material(color, finish = 'matte') {
    const label = finish + color;
    if (!materials.has(label)) {
      const glossy = finish === 'gloss';
      materials.set(label, new T.MeshPhysicalMaterial({
        color, roughness: glossy ? .29 : .8,
        metalness: glossy ? .08 : 0, clearcoat: glossy ? .83 : 0,
        clearcoatRoughness: .16,
      }));
    }
    return materials.get(label);
  }

  function mesh(parent, geometry, paint, x, y, z) {
    const item = new T.Mesh(geometry, typeof paint === 'number' ? material(paint) : paint);
    item.position.set(x, y, z);
    parent.add(item);
    return item;
  }

  function box(parent, color, x, y, z, w, h, d) {
    const item = mesh(parent, unitCube, color, x, y, z);
    item.scale.set(w, h, d);
    return item;
  }

  function floor(parent, ink, x, y, z, w, d) {
    const item = mesh(parent, unitPlane, ink, x, y, z);
    item.scale.set(w, 1, d);
    return item;
  }

  function label(text, size, tint) {
    return new T.MeshBasicMaterial({
      transparent: true, depthWrite: false,
      map: canvasTexture(T, 384, 96, (ctx, w, h) => {
        ctx.fillStyle = tint;
        ctx.font = `800 ${size}px system-ui`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, w / 2, h / 2);
      }),
    });
  }

  function tree(x, z, scale) {
    floor(district, shade, x + .13, .1, z + .07, 1.35, 1).scale.multiplyScalar(scale);
    box(district, 0x855a43, x, .25, z, .16, .62, .16);
    mesh(district, round, 0x227359, x, .79, z).scale.set(.45 * scale, .74 * scale, .44 * scale);
    mesh(district, round, 0x4bb77c, x - .19, .87, z - .06).scale.set(.33 * scale, .57 * scale, .33 * scale);
    mesh(district, round, 0x7ed28b, x - .21, 1.12, z + .07).scale.set(.22 * scale, .34 * scale, .22 * scale);
  }

  function buildDistrict() {
    floor(district, shade, .35, -.47, .45, 14.8, 16.4);
    mesh(district, slabShape, 0x49786f, 0, -.55, .19);
    mesh(district, pavementShape, 0xa2c2a7, 0, -.08, .19);
    mesh(district, asphaltShape, ROAD, 0, .002, .19);
    mesh(district, islandShape, 0xd0d6b0, 0, .075, -4.8);
    for (const x of [-4.38, 4.38]) {
      for (let index = 0; index < 12; index++) {
        floor(district, index % 2 ? 0xb2c9a7 : 0x6f9e83, x, .09, -5.11 + index * .91, .17, .9);
      }
    }
    [[-4.38, -4.85, .85], [4.37, -4.91, .78], [-4.40, 4.63, .72], [4.34, 4.87, .86]]
      .forEach(([x, z, scale]) => tree(x, z, scale));

    const curb = label('BOARDING', 53, '#21473d');
    const apron = label('COLOR TRANSIT  /  PARK & RIDE', 22, '#cee0c7');
    floor(district, curb, -2.6, .16, -4.79, 2.65, .66);
    floor(district, apron, 0, .1, 5.48, 6.7, 1.43);
    for (const x of [-3.9, 3.9]) {
      box(district, 0xeaf2cd, x, .35, -4.34, .105, .58, .105);
      box(district, 0x4c786b, x, .61, -4.34, .22, .13, .22);
    }
    for (let x = -3.8; x <= 3.81; x += .47) {
      floor(district, 0xb6c8b2, x, .084, -2.49, .29, .20);
    }
    for (const x of [-4.04, 4.04]) {
      for (let z = -1.85; z <= 4.35; z += .53) {
        floor(district, STRIPE, x, .08, z, .055, .24);
      }
    }
  }

  function vehicleModel(vehicle) {
    const model = new T.Group();
    const bus = vehicle.seats > RULES.carSeats;
    const { length, sill, body, glass, roof } = carShapes[Number(bus)];
    const { paint } = PALETTE[vehicle.color];
    floor(model, shade, .07, .082, .07, 1.8, length + .8);
    mesh(model, sill, 0x21313b, 0, .11, 0);
    mesh(model, body, material(paint, 'gloss'), 0, .21, 0);
    mesh(model, glass, material(0x193b51, 'gloss'), 0, .46, bus ? 0 : .09);
    mesh(model, roof, material(paint, 'gloss'), 0, .65, bus ? 0 : .095);
    floor(model, arrowInk, 0, .741, bus ? -.14 : .095, .375, .35);
    if (bus) floor(model, symbols[vehicle.color], 0, .741, .28, .23, .23);
    else floor(model, symbols[vehicle.color], 0, .507, -.37, .19, .18);
    for (const side of [-1, 1]) {
      const x = side * .39;
      for (const end of [-1, 1]) {
        const z = end * (length / 2 - .24);
        mesh(model, wheelShape, 0x1d2932, side * .488, .17, z);
        mesh(model, hubShape, 0x839da1, side * .494, .17, z);
      }
      box(model, 0xfff4bb, x, .32, -length / 2 + .025, .19, .063, .062);
      box(model, 0xff6872, x, .3, length / 2 - .022, .17, .075, .06);
      if (bus) box(model, 0xdbe8f0, side * .397, .548, .16, .025, .13, .043);
    }
    box(model, 0xc2d2cb, 0, .207, -length / 2, .68, .062, .064);
    box(model, 0xdde9e5, 0, .524, bus ? -.53 : -.255, .55, .025, .036);
    const seats = Array.from({ length: vehicle.seats }, (_, index) => {
      const x = (index - (vehicle.seats - 1) / 2) * .17;
      return box(model, 0xedfff1, x, .506, length * .404, .082, .021, .066);
    });
    const hit = box(model, new T.MeshBasicMaterial({ visible: false }), 0, .36, 0, 1.1, .72, length);
    hit.userData.id = vehicle.id;
    return { model, hit, seats };
  }

  function pedestrian(index) {
    const person = new T.Group();
    floor(person, shade, 0, .165, 0, .48, .46);
    const jacket = mesh(person, round, 0xffffff, 0, .34, 0);
    jacket.scale.set(.14, .22, .12);
    mesh(person, round, [0xd2936c, 0x905b4a, 0xf1c9a1][index % 3], 0, .57, 0)
      .scale.set(.115, .127, .105);
    box(person, 0x35434e, -.055, .225, 0, .075, .12, .09);
    box(person, 0x35434e, .055, .225, 0, .075, .12, .09);
    sidewalk.add(person);
    return { person, jacket };
  }

  function rebuild(game) {
    for (const { hit } of models) hit.material.dispose();
    layout.clear();
    traffic.clear();
    effects.replaceChildren();
    for (const particle of particles) {
      particle.life = 0;
      particle.mesh.visible = false;
    }
    layoutMoves = -1;
    shake = 0;
    models.length = 0;
    bayLights.length = 0;
    tileMarks.length = 0;
    blocked = null;
    for (let index = 0; index < game.stage.bays; index++) {
      const { x, z } = bayPosition(index, game.stage.bays);
      floor(layout, 0xa0cbb9, x, .074, z, 1.71, 1.56);
      floor(layout, 0x476d69, x, .077, z, 1.60, 1.43);
      floor(layout, 0x294a45, x, .087, z - .73, .93, .115);
      bayLights.push(floor(layout, 0xcafa8c, x, .089, z - .73, .82, .071));
      floor(layout, bayLabels[index], x, .082, z, 1.96, .49);
    }
    for (let row = 0; row < game.stage.height; row++) {
      for (let col = 0; col < game.stage.width; col++) {
        const { x, z } = gridPosition({ row, col }, game.stage);
        const tile = floor(layout, STRIPE, x, .077, z, LOT.step - .071, LOT.step - .071);
        floor(layout, ROAD, x, .079, z, LOT.step - .15, LOT.step - .15);
        tileMarks.push(tile);
      }
    }
    for (const vehicle of game.vehicles) {
      const item = vehicleModel(vehicle);
      models.push(item);
      traffic.add(item.model);
    }
    scene.updateMatrixWorld(true);
  }

  function size() {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    const aspect = width / height;
    const vertical = Math.max(18.3, 10.95 / aspect);
    camera.left = -vertical * aspect / 2;
    camera.right = -camera.left;
    camera.top = vertical / 2;
    camera.bottom = -camera.top;
    camera.near = .1;
    camera.far = 75;
    camera.updateProjectionMatrix();
  }

  function screen(x, y, z) {
    vector.set(x, y, z).project(camera);
    return { x: (vector.x + 1) / 2 * width, y: (1 - vector.y) / 2 * height };
  }

  function popup(x, z, text) {
    const position = screen(x, .95, z);
    const node = document.createElement('div');
    node.className = 'popup';
    node.textContent = text;
    node.style.left = `${position.x}px`;
    node.style.top = `${position.y}px`;
    node.addEventListener('animationend', () => node.remove(), { once: true });
    effects.append(node);
  }

  function burst(x, z, color, count) {
    if (reduced) return;
    for (let i = 0; i < count; i++) {
      const particle = particles.find(candidate => !candidate.life);
      if (!particle) break;
      const angle = Math.random() * Math.PI * 2;
      const speed = 1.2 + Math.random() * 2.6;
      particle.life = .38 + Math.random() * .26;
      particle.vx = Math.cos(angle) * speed;
      particle.vz = Math.sin(angle) * speed;
      particle.vy = 1.8 + Math.random() * 3;
      particle.mesh.position.set(x, .55, z);
      particle.mesh.material = material(color, 'gloss');
      particle.mesh.visible = true;
    }
  }

  function event(game, event) {
    const vehicle = game.vehicles[event.id];
    if (event.type === 'blocked') {
      blocked = { id: event.id, until: time + .31 };
      if (!reduced) shake = .135;
      popup(vehicle.x, vehicle.z, 'BLOCKED');
    }
    if (event.type === 'board' || event.type === 'depart') {
      const bay = bayPosition(vehicle.bay, game.stage.bays);
      if (event.type === 'board') burst(bay.x, bay.z, PALETTE[vehicle.color].paint, 6);
      else {
        popup(bay.x, bay.z, event.combo > 1 ? `×${event.combo} COMBO · +${event.points}` : `+${event.points}`);
        burst(bay.x, bay.z, PALETTE[vehicle.color].paint, 15);
      }
    }
  }

  function render(game, dt) {
    if (game.phase !== 'paused') time += dt;
    shake = Math.max(0, shake - dt);
    const shift = Math.sin(time * 92) * shake * .92;
    camera.position.set(1.25 + shift, 16.8, 12.2);
    target.z = game.phase === 'ready' ? .20 : .05;
    camera.lookAt(target);
    if (layoutMoves !== game.moves) {
      layoutMoves = game.moves;
      for (const vehicle of game.vehicles) {
        tileMarks[vehicle.row * game.stage.width + vehicle.col].material = material(
          isOpen(game, vehicle) ? 0x9ac7a8 : STRIPE,
        );
      }
    }
    for (const vehicle of game.vehicles) {
      const { model, hit, seats } = models[vehicle.id];
      model.visible = vehicle.status !== 'gone';
      hit.visible = vehicle.status === 'lot';
      seats.forEach((seat, index) => {
        seat.material = material(index < vehicle.boarded ? 0xd7fc76 : 0x253944);
      });
      let x = vehicle.x, z = vehicle.z;
      let angle = DIRECTIONS[vehicle.direction].angle;
      if (vehicle.status !== 'lot') {
        ({ x, z } = bayPosition(vehicle.bay, game.stage.bays));
        angle = 0;
      }
      if (game.transit === vehicle.id && game.motion) ({ x, z, angle } = game.motion);
      if (blocked?.id === vehicle.id && time < blocked.until && !reduced) {
        x += Math.sin(time * 83) * (blocked.until - time) * .31;
      }
      const sway = game.phase === 'ready' && !reduced ? Math.sin(time * 2.7 + vehicle.id * .94) * .018 : 0;
      model.position.set(x, sway, z);
      model.rotation.y = angle;
    }

    bayLights.forEach((light, i) => {
      const vehicle = game.vehicles[game.bays[i]];
      light.material = material(vehicle ? PALETTE[vehicle.color].paint : 0xcafa8c);
    });
    queuePeople.forEach(({ person, jacket }, i) => {
      const color = game.stage.queue[game.queueIndex + i];
      person.visible = Boolean(color);
      if (!color) return;
      jacket.material = material(PALETTE[color].paint, 'gloss');
      person.position.set(-.9 + i * .58, reduced ? 0 : Math.sin(time * 3 + i * .7) * .032, -4.74);
      person.rotation.y = .23;
    });
    for (const particle of particles) {
      if (!particle.life || game.phase === 'paused') continue;
      particle.life = Math.max(0, particle.life - dt);
      particle.mesh.visible = Boolean(particle.life);
      particle.mesh.position.x += particle.vx * dt;
      particle.mesh.position.z += particle.vz * dt;
      particle.mesh.position.y += particle.vy * dt;
      particle.vy -= dt * 8.5;
      particle.mesh.rotation.x += dt * 6;
      particle.mesh.rotation.z += dt * 4;
    }
    renderer.render(scene, camera);
  }

  function pick(clientX, clientY, game) {
    const rect = canvas.getBoundingClientRect();
    pointer.set((clientX - rect.left) / rect.width * 2 - 1, -(clientY - rect.top) / rect.height * 2 + 1);
    ray.setFromCamera(pointer, camera);
    return ray.intersectObjects(models.filter((_, i) => game.vehicles[i].status === 'lot')
      .map(({ hit }) => hit), false)[0]?.object.userData.id;
  }

  const bayLabels = ['01', '02', '03', '04'].map(number => label(number, 76, '#95bdb0'));
  buildDistrict();
  for (let i = 0; i < 8; i++) queuePeople.push(pedestrian(i));
  for (let i = 0; i < 48; i++) {
    const mote = box(scene, 0xffffff, 0, 0, 0, .084, .084, .084);
    mote.visible = false;
    particles.push({ mesh: mote, life: 0 });
  }
  return { rebuild, size, render, pick, event, screen };
}

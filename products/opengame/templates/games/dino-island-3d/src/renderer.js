import * as THREE from '../vendor/three.module.min.js';
import { PALETTE, PLOTS } from './config.js';

const TAU = Math.PI * 2;
const geometries = {
  ball: new THREE.SphereGeometry(1, 18, 12),
  stone: new THREE.IcosahedronGeometry(1, 1),
  box: new THREE.BoxGeometry(1, 1, 1),
  cylinder: new THREE.CylinderGeometry(1, 1, 1, 20),
  cone: new THREE.ConeGeometry(1, 1, 12),
  ring: new THREE.TorusGeometry(1, .045, 8, 40),
};
const materials = new Map();

function part(parent, shape, color, size, position, options = {}) {
  const { flat = false, glow = false } = options;
  const id = [color, flat, glow].join('/');
  if (!materials.has(id)) materials.set(id, new THREE.MeshStandardMaterial({
    color, roughness: glow ? .28 : .58, flatShading: flat,
    emissive: glow ? color : 0, emissiveIntensity: glow ? .25 : 0,
  }));
  const mesh = new THREE.Mesh(geometries[shape], materials.get(id));
  mesh.scale.set(...size);
  mesh.position.set(...position);
  parent.add(mesh);
  return mesh;
}

function groupAt(parent, x, y, z) {
  const group = new THREE.Group();
  group.position.set(x, y, z);
  parent.add(group);
  return group;
}

function seededRandom(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function islandOutline(angle) {
  return 1 + .027 * Math.cos(angle * 3 + .45) + .037 * Math.sin(angle * 5 - .6) + .015 * Math.cos(angle * 9);
}

function land(parent, radiusX, radiusZ, layers, colors) {
  const steps = 100;
  const points = [0, layers[0][0], 0];
  const geometry = new THREE.BufferGeometry();
  const triangles = [];
  for (const [y, scale, irregularity] of layers) {
    for (let i = 0; i < steps; i += 1) {
      const angle = i / steps * TAU;
      const edge = scale * islandOutline(angle);
      points.push(radiusX * edge * Math.cos(angle), y + Math.sin(angle * 7) * irregularity, radiusZ * edge * Math.sin(angle));
    }
  }
  for (let i = 0; i < steps; i += 1) triangles.push(0, 1 + (i + 1) % steps, 1 + i);
  geometry.addGroup(0, triangles.length, 0);
  for (let row = 1; row < layers.length; row += 1) {
    const start = triangles.length;
    for (let i = 0; i < steps; i += 1) {
      const upper = 1 + (row - 1) * steps;
      const lower = upper + steps;
      const next = (i + 1) % steps;
      triangles.push(upper + i, upper + next, lower + i, upper + next, lower + next, lower + i);
    }
    geometry.addGroup(start, triangles.length - start, row);
  }
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  geometry.setIndex(triangles);
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, colors.map(color => new THREE.MeshStandardMaterial({ color, roughness: .88 })));
  parent.add(mesh);
}

function batchScenery(parent) {
  parent.updateMatrixWorld(true);
  const shared = new Map();
  parent.traverse(mesh => {
    if (!mesh.isMesh || Array.isArray(mesh.material)) return;
    const id = mesh.geometry.uuid + mesh.material.uuid;
    if (!shared.has(id)) shared.set(id, []);
    shared.get(id).push(mesh);
  });
  for (const meshes of shared.values()) {
    const [first] = meshes;
    const batch = new THREE.InstancedMesh(first.geometry, first.material, meshes.length);
    meshes.forEach((mesh, index) => {
      batch.setMatrixAt(index, mesh.matrixWorld);
      mesh.removeFromParent();
    });
    parent.add(batch);
  }
}

function water(scene) {
  const uniforms = {
    clock: { value: 0 },
    turquoise: { value: new THREE.Color(PALETTE.sea) },
    shoreline: { value: new THREE.Color(PALETTE.shallows) },
    deep: { value: new THREE.Color('#159a9c') },
  };
  const material = new THREE.ShaderMaterial({
    uniforms, transparent: true, depthWrite: false,
    vertexShader: `
      varying vec2 world;
      void main() {
        world = (modelMatrix * vec4(position, 1.)).xz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      varying vec2 world;
      uniform float clock;
      uniform vec3 turquoise, shoreline, deep;
      void main() {
        vec2 p = world / vec2(11.7, 10.2);
        float angle = atan(p.y, p.x);
        float edge = 1. + .027*cos(angle*3.+.45) + .037*sin(angle*5.-.6) + .015*cos(angle*9.);
        float d = length(p) / edge;
        vec3 sea = mix(turquoise, deep, smoothstep(1., 3.7, d));
        sea = mix(sea, shoreline, 1. - smoothstep(1., 1.27, d));
        float ripple = sin((d-1.)*75. - clock*1.35 + sin(angle*9.)*.34);
        sea = mix(sea, vec3(.85,1.,.92), smoothstep(.91,1.,ripple)*exp(-abs(d-1.06)*8.)*.64);
        vec2 q = world * vec2(.75, 1.8);
        float glint = sin(q.x * 2. + cos(q.y*.7) + clock*.45) * cos(q.y*1.4 - clock*.56);
        sea = mix(sea, vec3(.71,1.,.95), smoothstep(.87,.995,glint)*.2);
        gl_FragColor = vec4(sea, 1. - smoothstep(2.9,5.8,d));
        #include <colorspace_fragment>
      }`,
  });
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(180, 180), material);
  plane.rotation.x = -Math.PI / 2;
  plane.position.y = -.72;
  plane.renderOrder = -1;
  scene.add(plane);
  return uniforms.clock;
}

function palm(parent, x, z, size, lean) {
  const tree = groupAt(parent, x, 0, z);
  tree.scale.setScalar(size);
  for (let i = 0; i < 6; i += 1) {
    const trunk = part(tree, 'cylinder', i % 2 ? PALETTE.bark : '#ba7850', [.15 - i * .009, .44, .15 - i * .009], [lean * i * .09, .21 + i * .38, 0]);
    trunk.rotation.z = -lean * .22;
  }
  const crown = groupAt(tree, lean * .5, 2.38, 0);
  for (let i = 0; i < 7; i += 1) {
    const fan = groupAt(crown, 0, 0, 0);
    fan.rotation.y = i * TAU / 7 + lean;
    part(fan, 'ball', i % 3 ? PALETTE.leaf : PALETTE.leafLight, [.32, .10, .76], [0, -.02, .48]).rotation.x = -.15;
    part(fan, 'ball', i % 3 ? PALETTE.leaf : PALETTE.leafLight, [.21, .1, .39], [0, -.26, 1.02]).rotation.x = .73;
  }
  part(crown, 'ball', '#f3bf69', [.13, .14, .13], [.14, -.12, .16]);
  part(crown, 'ball', '#e59b55', [.13, .14, .13], [-.14, -.16, .07]);
}

function sprig(parent, x, z, color, size, spin) {
  const bush = groupAt(parent, x, 0, z);
  bush.scale.setScalar(size);
  for (let i = 0; i < 5; i += 1) {
    const stem = groupAt(bush, 0, .05, 0);
    stem.rotation.y = i * TAU / 5 + spin;
    part(stem, 'ball', color, [.13, .11, .45], [0, .22, .24]).rotation.x = -.55;
  }
}

function makeScenery(scene) {
  const shore = groupAt(scene, 0, 0, 0);
  land(shore, 11.42, 10.10, [[-.18, .98, 0], [-.38, 1, .035], [-.78, .97, .04]], [PALETTE.sand, '#f0bc77', '#d79b65']);
  land(shore, 10.83, 9.59, [[0, .97, 0], [-.065, 1, .02], [-.25, 1.018, .04], [-.56, .987, .03]], [
    PALETTE.turf, '#61a94d', PALETTE.turfSide, PALETTE.earth,
  ]);
  const scenery = groupAt(scene, 0, 0, 0);
  const random = seededRandom(612);
  const path = (x, z, width, length, rotation = 0) => {
    part(scenery, 'ball', PALETTE.trail, [width, .035, length], [x, .014, z]).rotation.y = rotation;
  };
  path(0, .32, 1.45, 7.1);
  path(0, -.3, 7.1, 1.05, .055);
  path(0, 2.6, 6, .83, -.10);
  path(0, 5.9, 2.2, 1.65);
  for (const plot of PLOTS) path(plot.x, plot.z, 2.2, 1.74, plot.x * .02);
  for (const [x, z, size, lean] of [
    [-7.7,-4.9,1.25,-1], [-5.3,-6.5,1.48,1], [-.2,-8.2,1.45,-1], [5.35,-6.7,1.38,-1],
    [7.55,-4.95,1.04,1], [9.05,.05,1.09,-1], [-9,-.3,1.12,1], [-8.25,3.25,1.0,1],
    [7.9,3.7,1.18,-1], [-4.35,6.8,.87,1], [4.45,6.85,.92,-1],
  ]) palm(scenery, x, z, size, lean);
  for (let i = 0; i < 65; i += 1) {
    const angle = random() * TAU;
    const radius = .78 + random() * .20;
    const x = Math.cos(angle) * radius * 10.5;
    const z = Math.sin(angle) * radius * 9.2;
    if (Math.abs(x) < 2.3 && z > 0) continue;
    const size = .22 + random() * .47;
    if (i % 3 === 0) {
      part(scenery, 'stone', ['#94a497', '#c2b6a3', '#809891'][Math.floor(i / 3) % 3], [size, size * .68, size * .88], [x, size * .25, z], { flat: true }).rotation.y = angle;
    } else {
      sprig(scenery, x, z, i % 2 ? '#4e9c53' : '#8bd15a', size, angle);
      if (i % 5 === 0) part(scenery, 'ball', i % 2 ? '#ffe58d' : '#ed9fa3', [.09,.09,.09], [x, .19, z]);
    }
  }
  for (let i = 0; i < 36; i += 1) {
    const x = (random() - .5) * 19;
    const z = (random() - .5) * 16;
    if (Math.hypot(x / 10, z / 8.8) > .92 || Math.abs(x) < 1.6 || Math.abs(z) < 1.05) continue;
    part(scenery, 'ball', i % 2 ? '#84c35a' : '#74b554', [.16 + random() * .25, .012, .14], [x, .016, z]);
  }
  for (let i = 0; i < 7; i += 1) {
    part(scenery, 'box', i % 2 ? '#bd875a' : '#d29b64', [2.1, .14, .42], [0, -.04, 8.7 + i * .43]);
  }
  for (const x of [-.95, .95]) {
    for (const z of [8.7, 10.05, 11.24]) part(scenery, 'cylinder', '#885542', [.13,.85,.13], [x, -.16, z]);
    part(scenery, 'cylinder', '#a96546', [.16, 2.0, .16], [x, .97, 8.45]);
    part(scenery, 'ball', '#ffdd8c', [.21,.22,.21], [x, 2.01, 8.45]);
  }
  part(scenery, 'box', '#c08150', [2.35,.48,.2], [0, 1.66, 8.45]).rotation.z = .035;
  for (const x of [-.29, 0, .29]) part(scenery, 'ball', '#ffe6a0', [.09,.115,.06], [x, 1.66, 8.58]);
  batchScenery(scenery);
}

function makeShadowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const fade = ctx.createRadialGradient(32, 32, 5, 32, 32, 32);
  fade.addColorStop(0, 'rgba(19,52,33,.54)');
  fade.addColorStop(.45, 'rgba(19,52,33,.32)');
  fade.addColorStop(1, 'rgba(19,52,33,0)');
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(canvas);
}

function dino(parent, color, kind, scale = 1) {
  const actor = groupAt(parent, 0, 0, 0);
  const body = groupAt(actor, 0, .06, 0);
  body.scale.setScalar(scale);
  const cream = '#ffe8af';
  const dark = new THREE.Color(color).multiplyScalar(.67).getHex();
  const long = kind === 'longneck';
  const horns = kind === 'triceratops';
  const tall = long ? 1.63 : .98;
  part(body, 'ball', color, [.63,.59,.92], [0,.66,-.12]);
  part(body, 'ball', cream, [.49,.40,.7], [0,.49,.09]);
  const tail = groupAt(body, 0, .62, -.75);
  part(tail, 'ball', color, [.26,.27,.67], [0,.02,-.34]).rotation.x = -.28;
  part(tail, 'ball', dark, [.13,.15,.42], [0,.11,-.73]).rotation.x = -.29;
  const legs = [];
  for (const x of [-.4, .4]) for (const z of [-.61, .37]) {
    const leg = groupAt(body, x, .46, z);
    part(leg, 'ball', dark, [.21,.33,.24], [0,-.13,0]);
    part(leg, 'ball', color, [.24,.17,.29], [0,-.32,.07]);
    for (const toe of [-.09,.06]) part(leg, 'ball', cream, [.044,.05,.068], [toe,-.33,.31]);
    legs.push(leg);
  }
  part(body, 'ball', color, [long ? .32 : .48,long ? .8 : .45,.38], [0,long ? 1.05 : .77,.49]).rotation.x = .29;
  const head = groupAt(body, 0, tall, .69);
  if (horns) {
    part(head, 'ball', dark, [.69,.65,.19], [0,.22,-.21]);
    for (let i = 0; i < 5; i += 1) {
      const angle = -.98 + i * .49;
      part(head, 'cone', cream, [.12,.22,.12], [Math.sin(angle)*.67,.27+Math.cos(angle)*.61,-.2]).rotation.z = -angle;
    }
  }
  part(head, 'ball', color, [.53,.48,.54], [0,.09,.06]);
  part(head, 'ball', cream, [.48,.24,.42], [0,-.14,.40]);
  part(head, 'ball', color, [.49,.24,.36], [0,-.035,.42]);
  for (const sign of [-1, 1]) {
    const x = sign * .37;
    part(head, 'ball', '#fff8dc', [.155,.205,.135], [x,.15,.40]);
    part(head, 'ball', '#263936', [.096,.136,.087], [x + sign * .015,.14,.505], { glow: true });
    part(head, 'ball', '#ffffff', [.035,.045,.033], [x-.022,.20,.566], { glow: true });
    part(head, 'ball', dark, [.037,.026,.028], [sign*.16,.03,.735]);
    part(head, 'ball', '#ffb797', [.105,.065,.04], [sign*.4,-.07,.57]);
    if (horns) part(head, 'cone', cream, [.135,.42,.135], [sign*.30,.43,.36]).rotation.x = .54;
  }
  if (horns) part(head, 'cone', cream, [.10,.25,.10], [0,.13,.68]).rotation.x = .66;
  if (kind === 'stegosaur') for (let i = 0; i < 5; i += 1) {
    const plate = part(body, 'stone', '#f2a663', [.11,.33 - i*.026,.24], [0,1.25-i*.08,.34-i*.3]);
    plate.rotation.x = -.28;
  }
  if (long) for (const x of [-.23,.23]) part(head, 'ball', dark, [.10,.13,.12], [x,.53,-.035]);
  return { actor, body, head, tail, legs };
}

function animateDino(model, time, active = true) {
  model.body.position.y = .07 + Math.sin(time * (active ? 6 : 3)) * .065;
  model.head.rotation.z = Math.sin(time * 2.5) * .1;
  model.tail.rotation.y = Math.sin(time * 4.4) * .27;
  model.legs.forEach((leg, i) => { leg.rotation.x = active ? Math.sin(time * 6 + (i === 0 || i === 3 ? 0 : Math.PI)) * .27 : 0; });
}

function explorer(parent) {
  const root = groupAt(parent, 0, 0, 0);
  const body = groupAt(root, 0, 0, 0);
  const legs = [];
  for (const sign of [-1,1]) {
    const leg = groupAt(body, .17*sign, .46, 0);
    part(leg, 'ball', '#50615a', [.14,.27,.15], [0,-.19,0]);
    part(leg, 'ball', '#674739', [.16,.12,.23], [0,-.36,.07]);
    legs.push(leg);
    part(body, 'ball', '#e8a777', [.13,.28,.13], [.37*sign,.68,.04]).rotation.z = sign * .3;
  }
  part(body, 'ball', '#fbba4a', [.33,.40,.23], [0,.74,0]);
  part(body, 'ball', '#dd724e', [.33,.123,.25], [0,.97,0]);
  part(body, 'ball', '#397267', [.31,.3,.18], [0,.72,-.22]);
  part(body, 'ball', '#f3b48b', [.31,.3,.28], [0,1.19,.045]);
  for (const x of [-.105,.105]) part(body, 'ball', '#3b3930', [.032,.049,.03], [x,1.215,.308]);
  part(body, 'ball', '#8d6144', [.45,.071,.38], [0,1.406,.025]);
  part(body, 'ball', '#f0cd85', [.29,.22,.27], [0,1.48,0]);
  part(body, 'ball', '#bf7951', [.31,.069,.29], [0,1.45,0]);
  return { root, body, legs };
}

function makePlot(parent, plot) {
  const root = groupAt(parent, plot.x, .02, plot.z);
  const ring = part(root, 'ring', plot.color, [2.03,1.6,1], [0,.04,0], { glow: true });
  ring.rotation.x = -Math.PI / 2;
  const paddock = groupAt(root, 0, 0, 0);
  part(paddock, 'ball', '#8fbd62', [2.04,.13,1.62], [0,.035,0]);
  const posts = 12;
  for (let i = 0; i < posts; i += 1) {
    const angle = i * TAU / posts;
    const end = angle + TAU / posts;
    const a = new THREE.Vector3(Math.cos(angle)*1.99,.51,Math.sin(angle)*1.56);
    const b = new THREE.Vector3(Math.cos(end)*1.99,.51,Math.sin(end)*1.56);
    part(paddock, 'cylinder', '#a56446', [.095,.68,.095], [a.x,.39,a.z]);
    part(paddock, 'ball', '#edc184', [.108,.095,.108], [a.x,.75,a.z]);
    if (i === 2 || i === 3) continue;
    for (const y of [.30,.57]) {
      const rail = part(paddock, 'box', '#d79860', [a.distanceTo(b),.105,.10], [(a.x+b.x)/2,y,(a.z+b.z)/2]);
      rail.rotation.y = -Math.atan2(b.z - a.z, b.x - a.x);
    }
  }
  const nest = groupAt(paddock, 0, .12, 0);
  part(nest, 'ball', '#c18a4f', [.77,.15,.63], [0,.10,0]);
  for (let i = 0; i < 12; i += 1) {
    const angle = i * TAU / 12;
    const straw = part(nest, 'ball', i % 2 ? '#d8a263' : '#e9c381', [.27,.075,.11], [Math.cos(angle)*.63,.19,Math.sin(angle)*.48]);
    straw.rotation.y = -angle + Math.PI / 2;
  }
  const egg = groupAt(nest, 0, .52, 0);
  part(egg, 'ball', '#fff0c7', [.4,.55,.39], [0,0,0]);
  for (const [x,y,z,s] of [[.16,.2,.31,.09],[-.14,-.26,.31,.11],[-.29,.15,.2,.07],[.32,-.14,.19,.08],[.01,.40,.22,.07]]) {
    part(egg, 'ball', plot.color, [s,s,.035], [x,y,z]).rotation.y = x * 1.8;
  }
  const pad = groupAt(parent, plot.gate[0], .045, plot.gate[1]);
  part(pad, 'cylinder', '#516d55', [.92,.17,.78], [0,0,0]);
  part(pad, 'cylinder', plot.color, [.82,.09,.68], [0,.104,0], { glow: true });
  const chev = part(pad, 'box', '#fff0c2', [.34,.035,.34], [0,.158,0], { glow: true });
  chev.rotation.y = Math.PI / 4;
  const dinosaur = dino(paddock, plot.color, plot.kind, .84);
  const guest = explorer(paddock);
  guest.root.scale.setScalar(.5);
  guest.root.position.set(.24, .02, 1.23);
  return { root, ring, paddock, pad, egg, nest, dinosaur, guest };
}

function makeDeposit(parent, deposit) {
  const { x, z, kind } = deposit;
  const root = groupAt(parent, x, .02, z);
  const amber = kind === 'amber';
  part(root, 'stone', amber ? '#a88560' : '#659450', [.66,.22,.58], [0,.04,0], { flat: true });
  if (amber) for (let i = 0; i < 4; i += 1) {
    const crystal = part(root, 'stone', i % 2 ? '#ffce68' : PALETTE.amber, [.28,.48 - i*.05,.24], [(i-1.7)*.24,.39-i*.04,Math.sin(i*2)*.22], { flat: true, glow: true });
    crystal.rotation.set(.23*i, i*.82, (i-1.5)*.24);
  } else {
    sprig(root, 0, 0, PALETTE.frond, 1.44, 0);
    sprig(root, 0, 0, '#49a85e', .93, .54);
    part(root, 'ball', '#fff0ab', [.15,.19,.15], [0,.39,0], { glow: true });
  }
  const halo = part(root, 'ring', amber ? PALETTE.amber : PALETTE.frond, [.80,.70,.8], [0,.01,0], { glow: true });
  halo.rotation.x = -Math.PI / 2;
  return { root, halo };
}

export function createRenderer(canvas, labels) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#c6e9da');
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, .1, 120);
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  let contextLosses = 0;
  canvas.addEventListener('webglcontextlost', () => { contextLosses += 1; });
  renderer.debug.onShaderError = (gl, program, vertex, fragment) => {
    if (gl.isContextLost()) return;
    const logs = [gl.getProgramInfoLog(program), gl.getShaderInfoLog(vertex), gl.getShaderInfoLog(fragment)]
      .map(log => log?.trim()).filter(Boolean);
    if (logs.length) {
      console.error('Dino Island shader failed to link.', ...logs);
      return;
    }
    // SwiftShader can return an empty link failure before it dispatches context loss.
    // Three.js rebuilds its shader cache when the context returns.
    const lossesAtLink = contextLosses;
    window.setTimeout(() => {
      if (contextLosses === lossesAtLink && !gl.isContextLost()) {
        console.error('Dino Island shader failed to link without a compiler log.');
      }
    }, 200);
  };
  new THREE.TextureLoader().load('./assets/bg.jpg', texture => {
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.generateMipmaps = false;
    texture.minFilter = THREE.LinearFilter;
    scene.background = texture;
  });
  renderer.setClearColor('#c6e9da');
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.65));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.21;
  scene.add(new THREE.HemisphereLight('#fff6d4', '#73997e', 2.0));
  const sun = new THREE.DirectionalLight('#fff3d1', 2.65);
  sun.position.set(-8, 13, 4);
  scene.add(sun);
  const fill = new THREE.DirectionalLight('#a6f9eb', 1.15);
  fill.position.set(9, 5, -10);
  scene.add(fill);
  const waves = water(scene);
  makeScenery(scene);

  const shadowMaterial = new THREE.MeshBasicMaterial({ transparent: true, map: makeShadowTexture(), depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 });
  const shadowGeometry = new THREE.PlaneGeometry(2, 2);
  function shadow(parent, x, z, width, depth) {
    const mesh = new THREE.Mesh(shadowGeometry, shadowMaterial);
    mesh.position.set(x, .036, z);
    mesh.rotation.x = -Math.PI / 2;
    mesh.scale.set(width, depth, 1);
    parent.add(mesh);
    return mesh;
  }
  for (const [x,z] of [[-7.7,-4.9],[-5.3,-6.5],[-.2,-8.2],[5.35,-6.7],[7.55,-4.95],[-8.25,3.25],[7.9,3.7],[-4.35,6.8],[4.45,6.85]]) {
    shadow(scene, x+.38, z-.25, 1.64, .8);
  }
  const playerShadow = shadow(scene, 0, 0, .65, .55);
  const player = explorer(scene);
  const intro = groupAt(scene, 0, 0, 0);
  const mascots = [
    { model: dino(intro, '#65c97c', 'longneck', 2.02), x: -2.85, z: 1.45, angle: .35 },
    { model: dino(intro, '#ffc168', 'triceratops', 1.76), x: 2.30, z: 2.30, angle: -.42 },
    { model: dino(intro, '#c08ad3', 'stegosaur', 1.14), x: .8, z: -3.55, angle: .2 },
  ];
  for (const { model, x, z } of mascots) {
    model.actor.position.set(x, 0, z);
    shadow(intro, x, z, 2.16, 1.45);
  }

  const fireworks = groupAt(scene, 0, 0, 0);
  const stage = groupAt(scene, 0, 0, 0);
  const motes = [];
  const floating = [];
  const random = seededRandom(179);
  const screen = new THREE.Vector3();
  const burstColors = { amber: PALETTE.amber, frond: PALETTE.frond, build: '#ffe4a2', hatch: '#ffb884', visit: '#fcf0b8' };
  let plotViews = [], depositViews = [], width = 0, height = 0, shake = 0, clock = 0;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

  function clearEffects() {
    fireworks.clear();
    for (const entry of floating) entry.el.remove();
    floating.length = motes.length = 0;
    shake = 0;
  }

  function reset(game) {
    stage.clear();
    clearEffects();
    labels.replaceChildren();
    plotViews = game.plots.map(plot => {
      const marker = document.createElement('div');
      marker.className = 'world-marker';
      marker.style.setProperty('--plot', plot.color);
      marker.innerHTML = '<strong></strong><span class="marker-cost"></span>';
      labels.append(marker);
      return { ...makePlot(stage, plot), marker, status: '' };
    });
    depositViews = game.deposits.map(node => makeDeposit(stage, node));
  }

  function project(el, x, y, z) {
    screen.set(x, y, z).project(camera);
    el.style.left = (screen.x + 1) * width / 2 + 'px';
    el.style.top = (1 - screen.y) * height / 2 + 'px';
  }

  function burst(event) {
    const color = burstColors[event.type];
    const big = event.type === 'hatch' || event.type === 'build';
    const count = reduced.matches ? 3 : big ? 22 : 9;
    for (let i = 0; i < count; i += 1) {
      const size = .045 + random() * .07;
      const mesh = part(fireworks, 'stone', color, [size,size,size], [event.x,.6,event.z], { glow: true });
      const angle = random() * TAU;
      const speed = (.7 + random() * 2.2) * (big ? 1.4 : 1);
      motes.push({ mesh, vx: Math.cos(angle)*speed, vy: 1.6+random()*2.25, vz: Math.sin(angle)*speed, age: 0, life: .48+random()*.48, size });
    }
    const el = document.createElement('div');
    el.className = 'score-pop';
    el.textContent = event.text;
    labels.append(el);
    floating.push({ el, x: event.x, z: event.z, age: 0 });
    if (big && !reduced.matches) shake = event.type === 'hatch' ? .24 : .13;
  }

  function draw(game, dt) {
    clock += dt;
    waves.value = clock;
    const title = game.phase === 'title';
    const cameraTime = reduced.matches ? 0 : clock;
    const frameWidth = canvas.clientWidth;
    const frameHeight = canvas.clientHeight;
    const aspect = frameWidth / Math.max(1, frameHeight);
    if (frameWidth !== width || frameHeight !== height) {
      width = frameWidth;
      height = frameHeight;
      renderer.setSize(width, height, false);
    }
    const visibleHeight = Math.max(title ? 23 : 21.5, (title ? 22 : 23.3) / Math.max(.1, aspect));
    camera.left = -visibleHeight * aspect / 2;
    camera.right = -camera.left;
    camera.top = visibleHeight / 2;
    camera.bottom = -camera.top;
    camera.updateProjectionMatrix();
    shake = Math.max(0, shake - dt * .62);
    const drift = title ? Math.sin(cameraTime * .36) * 1.15 : 0;
    camera.position.set(drift + Math.sin(clock * 90) * shake, 21 + Math.cos(clock * 82) * shake, 26);
    camera.lookAt(0, 0, title ? .22 : -.1);
    camera.updateMatrixWorld();

    intro.visible = title;
    stage.visible = !title;
    player.root.visible = playerShadow.visible = !title;
    if (title) {
      mascots.forEach(({ model, angle }, i) => {
        model.actor.rotation.y = angle + Math.sin(cameraTime*1.2+i)*.13;
        animateDino(model, cameraTime + i, false);
      });
    } else {
      const state = game.player;
      player.root.position.set(state.x, 0, state.z);
      player.root.rotation.y = state.heading;
      playerShadow.position.set(state.x + .1, .055, state.z);
      player.body.position.y = state.moving && game.phase === 'playing' ? Math.abs(Math.sin(game.elapsed*13))*.14 : 0;
      player.legs.forEach((leg, i) => {
        leg.rotation.x = state.moving && game.phase === 'playing' ? Math.sin(game.elapsed*13+i*Math.PI)*.55 : 0;
      });

      game.plots.forEach((plot, i) => {
        const view = plotViews[i];
        const locked = plot.status === 'locked';
        view.ring.visible = view.pad.visible = locked;
        view.paddock.visible = !locked;
        view.nest.visible = plot.status === 'incubating';
        view.dinosaur.actor.visible = view.guest.root.visible = plot.status === 'open';
        if (locked) view.pad.position.y = .055 + Math.sin(clock*3.2+i)*.026;
        if (view.nest.visible) view.egg.rotation.z = Math.sin(game.elapsed*11)*.2;
        if (view.dinosaur.actor.visible) {
          const t = game.elapsed * .9 + i;
          view.dinosaur.actor.position.set(Math.sin(t)*.65, .14, Math.cos(t)*.46);
          view.dinosaur.actor.rotation.y = Math.atan2(Math.cos(t)*.65, -Math.sin(t)*.46);
          animateDino(view.dinosaur, game.elapsed+i);
          view.guest.root.rotation.y = Math.PI + Math.sin(game.elapsed+i)*.4;
        }
        view.marker.hidden = !locked && plot.status !== 'incubating';
        if (view.status !== plot.status) {
          view.status = plot.status;
          view.marker.firstElementChild.textContent = locked ? plot.name : 'Hatching';
          view.marker.lastElementChild.innerHTML = locked
            ? '<i class="gem"></i>' + plot.cost.amber + '<i class="leaf"></i>' + plot.cost.frond
            : '<span class="hatch-count"></span>';
        }
        if (plot.status === 'incubating') view.marker.querySelector('.hatch-count').textContent = Math.ceil(plot.timer) + 's';
        if (!view.marker.hidden) {
          view.marker.classList.toggle('affordable', locked && game.inventory.amber >= plot.cost.amber && game.inventory.frond >= plot.cost.frond);
          project(view.marker, locked ? plot.gate[0] : plot.x, locked ? .72 : 1.44, locked ? plot.gate[1] : plot.z);
        }
      });
      game.deposits.forEach((node, i) => {
        const view = depositViews[i];
        view.root.scale.setScalar(node.stock ? .79 + node.stock * .07 : .48);
        view.halo.visible = node.stock > 0;
        view.root.position.y = node.stock ? .02 + Math.sin(clock*3+i)*.045 : -.02;
      });
    }

    for (let i = motes.length - 1; i >= 0; i -= 1) {
      const mote = motes[i];
      mote.age += dt;
      if (mote.age >= mote.life) {
        mote.mesh.removeFromParent();
        motes.splice(i, 1);
        continue;
      }
      mote.vy -= 6.2 * dt;
      mote.mesh.position.x += mote.vx * dt;
      mote.mesh.position.y += mote.vy * dt;
      mote.mesh.position.z += mote.vz * dt;
      mote.mesh.rotation.x += dt * 7;
      mote.mesh.scale.setScalar(mote.size * (1 - mote.age / mote.life));
    }
    for (let i = floating.length - 1; i >= 0; i -= 1) {
      const popup = floating[i];
      popup.age += dt;
      if (popup.age >= 1.2) {
        popup.el.remove();
        floating.splice(i, 1);
        continue;
      }
      popup.el.style.opacity = String(Math.min(1, (1.2 - popup.age) * 4));
      project(popup.el, popup.x, 1.12 + popup.age * (reduced.matches ? .35 : 1.38), popup.z);
    }
    renderer.render(scene, camera);
  }

  return { reset, draw, burst };
}

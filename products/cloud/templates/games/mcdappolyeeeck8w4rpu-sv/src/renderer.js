import * as THREE from '../vendor/three.module.min.js';
import { KOI, LEVELS, PALETTES } from './config.js';

const TAU = Math.PI * 2;
const color = hex => new THREE.Color(hex);
const standard = (value, props = {}) => new THREE.MeshStandardMaterial({ color: value, roughness: .48, ...props });

function mesh(parent, geometry, material, x = 0, y = 0, z = 0) {
  const object = new THREE.Mesh(geometry, material);
  object.position.set(x, y, z);
  parent.add(object);
  return object;
}

function roundedShape(w, h, r) {
  const s = new THREE.Shape();
  const x = -w / 2, y = -h / 2;
  s.moveTo(x + r, y);
  s.lineTo(-x - r, y);
  s.quadraticCurveTo(-x, y, -x, y + r);
  s.lineTo(-x, -y - r);
  s.quadraticCurveTo(-x, -y, -x - r, -y);
  s.lineTo(x + r, -y);
  s.quadraticCurveTo(x, -y, x, -y - r);
  s.lineTo(x, y + r);
  s.quadraticCurveTo(x, y, x + r, y);
  return s;
}

function shell(w, h, depth, radius, bevel = .036) {
  return new THREE.ExtrudeGeometry(roundedShape(w, h, radius), {
    depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel,
    bevelSegments: 3, curveSegments: 6, steps: 1,
  }).translate(0, 0, -depth / 2);
}

function screenSurface(w, h, r) {
  const geometry = new THREE.ShapeGeometry(roundedShape(w, h, r), 12);
  const positions = geometry.getAttribute('position');
  const uv = geometry.getAttribute('uv');
  for (let i = 0; i < positions.count; i++) uv.setXY(i, positions.getX(i) / w + .5, positions.getY(i) / h + .5);
  return geometry;
}

function softTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 31);
  gradient.addColorStop(0, '#fff');
  gradient.addColorStop(.34, '#ffffff9c');
  gradient.addColorStop(.68, '#ffffff30');
  gradient.addColorStop(1, '#ffffff00');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(canvas);
}

const vistaVertex = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
}`;

const vistaFragment = `
uniform float uTime, uChannel, uFlash, uCRT;
varying vec2 vUv;

float hash(vec2 p) { return fract(sin(dot(p,vec2(126.1,311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i=floor(p), f=fract(p);
  f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
}
float haze(vec2 p) {
  return noise(p)*.55 + noise(p*2.07)*.28 + noise(p*4.13)*.12 + noise(p*8.2)*.05;
}
float lightDisc(vec2 uv,vec2 center,float radius,float aspect) {
  return 1.-smoothstep(radius-.005,radius,length((uv-center)*vec2(aspect,1.)));
}
void main() {
  vec2 uv=vUv;
  uv += (uv-.5)*dot(uv-.5,uv-.5)*.045*uCRT;
  float t=uTime;
  vec3 c;
  if (uChannel < .5) {
    vec3 lower=vec3(1.,.46,.61), upper=vec3(.28,.23,.63);
    c=mix(lower,upper,uv.y);
    float h=haze(uv*vec2(4.,7.)+vec2(-t*.14,1.));
    c=mix(c,vec3(.98,.69,.84),smoothstep(.43,.69,h)*.88);
    c+=lightDisc(uv,vec2(.67,.63),.094,1.3)*vec3(.36,.29,.21);
  } else {
    bool ocean=uChannel<1.5;
    vec3 low=ocean?vec3(.38,.74,.83):vec3(1.,.43,.35);
    vec3 high=ocean?vec3(.16,.27,.55):vec3(.32,.15,.59);
    c=mix(low,high,smoothstep(.43,1.,uv.y));
    vec2 sun=vec2(.49,.58);
    float radius=ocean?.085:.151;
    c+=exp(-length((uv-sun)*vec2(1.3,1.))*7.)*vec3(.57,.29,.19);
    c=mix(c,vec3(1.,.89,.65),lightDisc(uv,sun,radius,1.25)*.95);
    float cloud=haze(vec2(uv.x*5.-t*.10,uv.y*15.));
    c=mix(c,vec3(.93,.53,.65),smoothstep(.57,.79,cloud)*.32);
    float horizon=.435;
    if (uv.y<horizon) {
      float d=horizon-uv.y;
      float fold=sin(uv.x*(6.+d*19.)-t*1.8)*.65+sin(uv.x*33.+t*1.7)*.23;
      float crest=pow(.5+.5*sin(sqrt(d)*107.+fold-t*4.2),9.);
      float lane=exp(-abs(uv.x-sun.x)*9./(.7+d*2.));
      vec3 water=ocean?vec3(.12,.37,.51):vec3(.34,.14,.39);
      c=mix(water,low,.35-d*.46);
      c+=crest*(vec3(.14,.12,.25)+lane*vec3(.53,.30,.20))*(.85-d);
    }
  }
  float scan=(.87+.13*sin(uv.y*310.))* (.97+.03*sin(uv.y*45.-t*2.));
  float edge=1.-.45*pow(length((uv-.5)*1.36),2.);
  float grain=hash(floor(uv*vec2(330.,230.))+floor(t*13.))-.5;
  c *= mix(1.,scan*edge,uCRT);
  c += grain*(.035+.035*uCRT)+uFlash*vec3(.28,.17,.26);
  gl_FragColor=vec4(clamp(c,0.,1.),1.);
}`;

function vista(channel, crt) {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uChannel: { value: channel }, uFlash: { value: 0 }, uCRT: { value: crt ? 1 : 0 } },
    vertexShader: vistaVertex, fragmentShader: vistaFragment,
  });
}

function createRoom(scene, glow) {
  const room = new THREE.Group();
  scene.add(room);
  const wall = standard(0xb488b3, { roughness: .87 });
  const dark = standard(0x573755, { roughness: .66 });
  const tile = [standard(0x966d99, { roughness: .5 }), standard(0xb489a8, { roughness: .5 })];
  const light = new THREE.MeshBasicMaterial({ color: 0xffafd0 });
  const box = (w, h, d, material, x, y, z) => mesh(room, new THREE.BoxGeometry(w, h, d), material, x, y, z);
  box(12.6, .18, 10.6, dark, 0, -.11, .6);
  const tileGeometry = new THREE.BoxGeometry(.889, .024, .889);
  for (let parity = 0; parity < 2; parity++) {
    const grid = new THREE.InstancedMesh(tileGeometry, tile[parity], 84);
    const transform = new THREE.Matrix4();
    let index = 0;
    for (let z = 0; z < 12; z++) for (let x = 0; x < 14; x++) {
      if ((x + z) % 2 !== parity) continue;
      grid.setMatrixAt(index++, transform.makeTranslation((x - 6.5) * .9, -.014, (z - 5.5) * .9 + .6));
    }
    room.add(grid);
  }
  box(12.6, 11.8, .22, wall, 0, 5.86, -4.68);
  box(.20, 11.8, 8.5, wall, -6.27, 5.86, -.47);
  box(.20, 11.8, 8.5, wall, 6.27, 5.86, -.47);
  box(12.6, .27, .17, dark, 0, .16, -4.49);
  for (const x of [-4.92, -3.78, 3.78, 4.92]) {
    box(.095, 8.8, .19, dark, x, 4.4, -4.49);
    box(.027, 8.8, .19, light, x + .072, 4.4, -4.46);
    const glint = mesh(room, new THREE.PlaneGeometry(.73, 8.1), new THREE.MeshBasicMaterial({
      color: 0xffafd0, map: glow, transparent: true, opacity: .65, blending: THREE.AdditiveBlending, depthWrite: false,
    }), x, 4.4, -4.33);
    glint.renderOrder = 2;
  }
  const portal = new THREE.Group();
  portal.position.set(.06, 3.6, -4.4);
  room.add(portal);
  const portalMaterial = vista(2, false);
  mesh(portal, new THREE.CircleGeometry(2.83, 96), dark);
  const horizon = mesh(portal, new THREE.CircleGeometry(2.66, 96), portalMaterial, 0, 0, .035);
  horizon.scale.y = 1.03;
  mesh(portal, new THREE.TorusGeometry(2.74, .043, 10, 100), light, 0, 0, .045).scale.y = 1.018;
  mesh(portal, new THREE.TorusGeometry(2.93, .015, 6, 100), light, 0, 0, .022).scale.y = 1.018;
  for (const x of [-2.8, 2.8]) {
    const pool = mesh(room, new THREE.PlaneGeometry(3.9, 4.7), new THREE.MeshBasicMaterial({
      color: 0xffafd0, map: glow, transparent: true, opacity: .28, blending: THREE.AdditiveBlending, depthWrite: false,
    }), x, .012, -2.53);
    pool.rotation.x = -Math.PI / 2;
    pool.renderOrder = 1;
  }
  return { wall, dark, tile, light, portalMaterial };
}

function crtModel(parent, size, tone, channel, y = 0) {
  const monitor = new THREE.Group();
  monitor.position.y = y;
  monitor.scale.setScalar(size);
  parent.add(monitor);
  const outer = standard(tone, { roughness: .37, metalness: .15 });
  const trim = standard(0x392b49, { roughness: .32, metalness: .19 });
  const edge = standard(0x655878, { roughness: .28, metalness: .25 });
  mesh(monitor, shell(1.48, 1.07, .86, .13, .085), outer);
  mesh(monitor, shell(1.29, .87, .087, .13), trim, -.035, .045, .487);
  mesh(monitor, shell(1.18, .77, .043, .12, .012), edge, -.048, .058, .544);
  const screen = vista(channel, true);
  mesh(monitor, screenSurface(1.105, .698, .11), screen, -.048, .058, .59);
  mesh(monitor, new THREE.BoxGeometry(.76, .023, .013), trim, -.145, -.449, .519);
  const knob = mesh(monitor, new THREE.CylinderGeometry(.044, .044, .034, 12), edge, .59, -.379, .518);
  knob.rotation.x = Math.PI / 2;
  const led = new THREE.MeshBasicMaterial({ color: 0xabffdf });
  mesh(monitor, new THREE.SphereGeometry(.029, 8, 6), led, .59, -.477, .522);
  const vent = new THREE.BoxGeometry(.21, .017, .036);
  for (let i = 0; i < 4; i++) mesh(monitor, vent, trim, .53, .32 + i * .044, -.44);
  return screen;
}

function fishBody(pattern) {
  const body = [color(pattern[0]), color(pattern[1]), color(pattern[2])];
  const positions = [], colors = [], indices = [];
  const segments = 38, sides = 24;
  for (let ring = 0; ring <= segments; ring++) {
    const u = ring / segments;
    const x = -.87 + u * 1.63;
    const radius = .012 + Math.sin(Math.PI * u) ** .66 * (.12 + .20 * u);
    for (let k = 0; k <= sides; k++) {
      const a = k / sides * TAU;
      const y = Math.cos(a) * radius;
      const z = Math.sin(a) * radius * .79;
      positions.push(x, y, z);
      const patch = Math.sin(u * 22.5 + Math.cos(a * 2. - u * 11) * .75) + Math.sin(a * 2.5 + u * 5.2) * .54;
      const pigment = body[0].clone().lerp(body[1], THREE.MathUtils.smoothstep(patch, .26, .47) * (.72 + y));
      pigment.lerp(body[2], THREE.MathUtils.smoothstep(patch, .92, 1.1) * .68);
      pigment.multiplyScalar(.95 + .055 * Math.sin(ring * 2.7 + k * 3.2));
      colors.push(pigment.r, pigment.g, pigment.b);
      if (ring < segments && k < sides) {
        const i = ring * (sides + 1) + k;
        indices.push(i, i + 1, i + sides + 1, i + 1, i + sides + 2, i + sides + 1);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function fin(parent, points, tint, x, y, z) {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  for (const [a, b, c, d, e, f] of points) shape.bezierCurveTo(a, b, c, d, e, f);
  shape.closePath();
  return mesh(parent, new THREE.ShapeGeometry(shape, 14), tint, x, y, z);
}

function koiModel(parent, pattern) {
  const bodyMaterial = standard(0xffffff, { vertexColors: true, emissive: pattern[1], emissiveIntensity: .18, roughness: .27, metalness: .18 });
  const fins = standard(pattern[0], { side: THREE.DoubleSide, transparent: true, opacity: .68, depthWrite: false,
    roughness: .29, emissive: pattern[1], emissiveIntensity: .29 });
  mesh(parent, fishBody(pattern), bodyMaterial);
  const eye = new THREE.SphereGeometry(.042, 12, 8);
  const glint = new THREE.SphereGeometry(.016, 8, 6);
  const dark = standard(0x342037, { roughness: .15 });
  const bright = new THREE.MeshBasicMaterial({ color: 0xfff4f4 });
  for (const side of [-1, 1]) {
    mesh(parent, eye, dark, .52, .092, side * .152).scale.x = 1.12;
    mesh(parent, glint, bright, .535, .108, side * .184);
  }
  const tail = new THREE.Group();
  tail.position.x = -.78;
  parent.add(tail);
  fin(tail, [[-.24, .13, -.54, .46, -.94, .53], [-.91, .33, -.73, .12, -.55, .015],
    [-.72, -.11, -.91, -.29, -.91, -.42], [-.56, -.39, -.22, -.16, 0, 0]], fins, 0, 0, 0);
  const rays = [];
  for (const [x, y] of [[-.89, .5], [-.84, .36], [-.73, .22], [-.57, .035], [-.72, -.19], [-.84, -.32], [-.89, -.40]]) {
    rays.push(-.08, 0, .003, x * .62, y * .41, .003, x * .62, y * .41, .003, x, y, .003);
  }
  const finRays = new THREE.BufferGeometry();
  finRays.setAttribute('position', new THREE.Float32BufferAttribute(rays, 3));
  const filaments = new THREE.LineSegments(finRays, new THREE.LineBasicMaterial({
    color: pattern[1], transparent: true, opacity: .32, depthWrite: false,
  }));
  filaments.renderOrder = 2;
  tail.add(filaments);
  fin(parent, [[-.22, .09, -.44, .3, -.64, .3], [-.60, .11, -.58, -.005, -.77, -.04],
    [-.42, -.05, -.16, -.04, 0, 0]], fins, .24, .218, 0);
  const wings = [];
  for (const side of [-1, 1]) {
    const wing = fin(parent, [[-.13, .10, -.56, .37, -.71, .3], [-.72, .08, -.4, -.08, 0, 0]], fins, .33, -.07, side * .135);
    wings.push(wing);
  }
  return { bodyMaterial, tail, wings };
}

function randomSource(seed) {
  return () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296);
}

export function createRenderer(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'low-power' });
  renderer.setClearColor(0x362139);
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0xb688ad, .037);
  new THREE.TextureLoader().load('./assets/bg.jpg', texture => {
    texture.colorSpace = THREE.SRGBColorSpace;
    scene.background = texture;
    scene.backgroundIntensity = .82;
  });

  const camera = new THREE.PerspectiveCamera(40, 1, .1, 40);
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const glow = softTexture();
  const room = createRoom(scene, glow);
  const hemisphere = new THREE.HemisphereLight(0xffd7ed, 0x4d375f, 1.48);
  scene.add(hemisphere);
  const keyLight = new THREE.DirectionalLight(0xffdbc9, 2.25);
  keyLight.position.set(-3, 7, 4);
  scene.add(keyLight);
  const fill = new THREE.PointLight(0xbfcfff, 25, 11, 1.6);
  fill.position.set(3.7, 3.7, 1.9);
  scene.add(fill);
  const portalLight = new THREE.PointLight(0xffafd0, 27, 9, 1.6);
  portalLight.position.set(0, 3.3, -3.1);
  scene.add(portalLight);

  const actorsRoot = new THREE.Group();
  scene.add(actorsRoot);
  const objects = new Map();
  const targetMeshes = [];
  const setPosition = new THREE.Vector3();
  const aim = new THREE.Vector3();
  const ray = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const dragPlane = new THREE.Plane();
  const dragOffset = new THREE.Vector3();
  const dragHit = new THREE.Vector3();
  const projectPoint = new THREE.Vector3();
  let loadedActors, currentLevel, shake = 0, framing;
  let wide = false;
  let width = 1, height = 1;
  const random = randomSource(28);
  const dustCount = Math.max(...LEVELS.map(level => level.dust));
  const dustBase = Array.from({ length: dustCount }, () => [(random() - .5) * 11, random() * 6.2, random() * 7.3 - 3.5, random() * TAU]);
  const dustPositions = new Float32Array(dustCount * 3);
  const dustGeometry = new THREE.BufferGeometry();
  dustGeometry.setAttribute('position', new THREE.BufferAttribute(dustPositions, 3).setUsage(THREE.DynamicDrawUsage));
  const dust = new THREE.Points(dustGeometry, new THREE.PointsMaterial({
    color: 0xffd7f0, size: .12, map: glow, opacity: .66, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  dust.frustumCulled = false;
  scene.add(dust);
  const burstLimit = 240;
  const burstPositions = new Float32Array(burstLimit * 3);
  const burstGeometry = new THREE.BufferGeometry();
  burstGeometry.setAttribute('position', new THREE.BufferAttribute(burstPositions, 3).setUsage(THREE.DynamicDrawUsage));
  const sparks = new THREE.Points(burstGeometry, new THREE.PointsMaterial({
    color: 0xffd1ec, size: .18, map: glow, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  sparks.frustumCulled = false;
  scene.add(sparks);
  const bursts = [];

  function resize() {
    width = Math.max(1, canvas.clientWidth);
    height = Math.max(1, canvas.clientHeight);
    wide = width >= 760 && width / height >= 1.2;
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.65));
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.fov = wide ? 39 : THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(18.9)) / camera.aspect));
    camera.updateProjectionMatrix();
  }

  function loadLevel(state) {
    const level = LEVELS[state.level];
    const palette = PALETTES[level.palette];
    const geometries = new Set(), materials = new Set();
    actorsRoot.traverse(object => {
      if (object.geometry) geometries.add(object.geometry);
      if (object.material) materials.add(object.material);
    });
    geometries.forEach(geometry => geometry.dispose());
    materials.forEach(material => material.dispose());
    actorsRoot.clear();
    objects.clear();
    targetMeshes.length = 0;
    bursts.length = 0;
    shake = 0;
    loadedActors = state.actors;
    currentLevel = level;
    scene.fog.color.setHex(palette.fog);
    room.wall.color.setHex(palette.wall);
    room.dark.color.setHex(palette.dusk);
    room.tile[0].color.setHex(palette.tile);
    room.tile[1].color.copy(room.tile[0].color).lerp(color(palette.accent), .28);
    room.light.color.setHex(palette.accent);
    room.portalMaterial.uniforms.uChannel.value = level.screens[0];
    fill.color.setHex(palette.rim);
    portalLight.color.setHex(palette.accent);
    dust.material.color.setHex(palette.accent);
    dustGeometry.setDrawRange(0, level.dust);
    for (const actor of state.actors) {
      const group = new THREE.Group();
      actorsRoot.add(group);
      const shadow = mesh(actorsRoot, new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({
        color: 0x2c1b3c, map: glow, opacity: actor.kind === 'crt' ? .58 : .24, transparent: true, depthWrite: false,
      }));
      shadow.rotation.x = -Math.PI / 2;
      shadow.renderOrder = 2;
      let visual;
      if (actor.kind === 'koi') {
        visual = koiModel(group, KOI[level.koi[actor.index]]);
        const aura = new THREE.Sprite(new THREE.SpriteMaterial({
          color: KOI[level.koi[actor.index]][1], map: glow, opacity: .22, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
        }));
        aura.scale.set(3.15, 2.05, 1);
        group.add(aura);
        visual.aura = aura;
        group.scale.setScalar([1.13, .88, .72, .72, .78, .65, .64, .72][actor.index]);
      } else {
        const screens = actor.index === 0
          ? [crtModel(group, 1.28, 0xb298ac, level.screens[0], .35), crtModel(group, .87, 0x988cae, level.screens[1], 1.5)]
          : [crtModel(group, 1.0, 0xcf9b9b, level.screens[2], .26)];
        group.rotation.y = actor.index ? -.26 : .12;
        if (!actor.index) group.children[1].rotation.z = -.073;
        visual = { screens };
      }
      const hit = mesh(group, new THREE.BoxGeometry(actor.kind === 'crt' ? 2.05 : 1.85,
        actor.kind === 'crt' ? actor.index ? 1.1 : 2.35 : .71, actor.kind === 'crt' ? 1.29 : .69),
      new THREE.MeshBasicMaterial({ visible: false }), 0, actor.kind === 'crt' ? actor.index ? .26 : .8 : 0);
      hit.userData.actor = actor.id;
      targetMeshes.push(hit);
      objects.set(actor.id, { group, shadow, ...visual });
    }
  }

  function draw(state, dt) {
    if (loadedActors !== state.actors) loadLevel(state);
    const time = state.time;
    shake *= Math.exp(-dt * 10);
    const orbit = state.camera;
    const yaw = orbit.yaw + (state.phase === 'title' && !reducedMotion ? Math.sin(time * .31) * .13 : 0);
    const dist = (wide ? 10.8 : 10.6) / orbit.zoom;
    aim.set(0, wide ? 2.63 : 2.87, 0);
    setPosition.set(Math.sin(yaw) * dist * Math.cos(orbit.pitch), Math.sin(orbit.pitch) * dist, Math.cos(yaw) * dist * Math.cos(orbit.pitch));
    camera.position.copy(aim).add(setPosition);
    camera.lookAt(aim);
    const w = width, h = height;
    const targetOffset = state.phase === 'title' ? .185 : .09;
    framing = framing === undefined || reducedMotion ? targetOffset
      : THREE.MathUtils.lerp(framing, targetOffset, 1 - Math.exp(-dt * 12));
    camera.setViewOffset(w, h, wide ? -w * .17 : 0, wide ? 0 : h * framing, w, h);
    if (shake > .001 && !reducedMotion) {
      camera.position.x += Math.sin(time * 82) * shake;
      camera.position.y += Math.cos(time * 73) * shake * .55;
    }
    camera.updateMatrixWorld();
    room.portalMaterial.uniforms.uTime.value = time * .8;
    for (const actor of state.actors) {
      const visual = objects.get(actor.id);
      let { y } = actor;
      if (actor.kind === 'crt') y += .029 * Math.sin(time * 1.1 + actor.index * 2);
      visual.group.position.set(actor.x, y, actor.z);
      visual.shadow.position.set(actor.x, .013, actor.z);
      visual.shadow.scale.set(actor.kind === 'crt' ? 2.8 : 2.15, actor.kind === 'crt' ? 1.95 : 1.38, 1);
      if (visual.tail) {
        const bend = time * (2.9 + currentLevel.speed) + actor.index * 2.35;
        visual.group.rotation.set(.17 * Math.sin(bend * .64), actor.heading, .105 * Math.sin(bend * .42));
        visual.tail.rotation.set(.24 * Math.sin(bend), .51 * Math.sin(bend), .17 * Math.cos(bend));
        visual.wings.forEach((wing, i) => { wing.rotation.x = (i ? 1 : -1) * (1 + .3 * Math.cos(bend)); });
        visual.aura.material.opacity = .19 + actor.flash * .31;
        visual.bodyMaterial.emissiveIntensity = .17 + actor.flash * .55;
      } else {
        for (const screen of visual.screens) {
          screen.uniforms.uTime.value = time;
          screen.uniforms.uFlash.value = actor.flash;
        }
      }
    }
    for (let i = 0; i < currentLevel.dust; i++) {
      const [x, y, z, p] = dustBase[i];
      dustPositions[i * 3] = x + Math.sin(time * .17 + p) * .33;
      dustPositions[i * 3 + 1] = (y + time * .10) % 6.2 + Math.sin(time * .26 + p) * .13;
      dustPositions[i * 3 + 2] = z + Math.cos(time * .22 + p) * .23;
    }
    dustGeometry.attributes.position.needsUpdate = true;
    let count = 0;
    for (let i = bursts.length - 1; i >= 0; i--) {
      const b = bursts[i];
      b.life -= dt;
      if (b.life <= 0) { bursts.splice(i, 1); continue; }
      b.x += b.dx * dt;
      b.y += b.dy * dt;
      b.z += b.dz * dt;
      b.dy -= dt * .8;
      burstPositions.set([b.x, b.y, b.z], count++ * 3);
    }
    burstGeometry.setDrawRange(0, count);
    burstGeometry.attributes.position.needsUpdate = true;
    renderer.render(scene, camera);
  }

  function pointRay(x, y) {
    const bounds = canvas.getBoundingClientRect();
    pointer.set((x - bounds.left) / bounds.width * 2 - 1, 1 - (y - bounds.top) / bounds.height * 2);
    ray.setFromCamera(pointer, camera);
  }

  function pick(x, y) {
    pointRay(x, y);
    return ray.intersectObjects(targetMeshes, false)[0]?.object.userData.actor ?? null;
  }

  function beginDrag(actor, x, y) {
    const anchor = setPosition.set(actor.x, actor.y, actor.z);
    pointRay(x, y);
    const floorDrag = actor.kind === 'crt' && ray.ray.direction.y < -.105 && camera.position.y > actor.y;
    const normal = floorDrag ? aim.set(0, 1, 0) : camera.getWorldDirection(aim);
    dragPlane.setFromNormalAndCoplanarPoint(normal, anchor);
    const hit = ray.ray.intersectPlane(dragPlane, dragHit);
    if (hit) dragOffset.copy(anchor).sub(hit);
    return Boolean(hit);
  }

  function drag(x, y) {
    pointRay(x, y);
    const hit = ray.ray.intersectPlane(dragPlane, dragHit);
    return hit ? hit.add(dragOffset) : null;
  }

  function burst(event) {
    const count = reducedMotion ? 7 : 14 + event.combo * 2;
    shake = reducedMotion ? 0 : Math.min(.085, .028 + event.combo * .01);
    for (let i = 0; i < count; i++) {
      if (bursts.length >= burstLimit) bursts.shift();
      const a = random() * TAU, speed = .6 + random() * 2;
      bursts.push({ x: event.x, y: event.y, z: event.z, dx: Math.cos(a) * speed,
        dy: .34 + random() * 1.85, dz: Math.sin(a) * speed, life: .22 + random() * .63 });
    }
    projectPoint.set(event.x, event.y, event.z).project(camera);
    return { x: (projectPoint.x + 1) * width / 2, y: (1 - projectPoint.y) * height / 2 };
  }

  resize();
  return { resize, draw, pick, beginDrag, drag, burst };
}

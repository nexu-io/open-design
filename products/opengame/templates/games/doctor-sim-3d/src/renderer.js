import { PALETTES, SETTINGS, SPOTS, TOOLS } from './config.js';

export function createClinicRenderer(T, canvas) {
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'low-power' });
  renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.24;

  const scene = new T.Scene();
  scene.background = new T.Color(0xe0eee5);
  const backdrop = new T.TextureLoader().load(new URL('../assets/bg.jpg', import.meta.url).href, cropBackdrop);
  backdrop.colorSpace = T.SRGBColorSpace;
  function cropBackdrop() {
    const imageAspect = backdrop.image.width / backdrop.image.height;
    const aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight);
    const x = Math.min(1, aspect / imageAspect);
    const y = Math.min(1, imageAspect / aspect);
    backdrop.repeat.set(x, y);
    backdrop.offset.set((1 - x) / 2, (1 - y) / 2);
    scene.background = backdrop;
  }

  function light(parent) {
    parent.add(new T.HemisphereLight(0xfff8df, 0x6b8c96, 2.05));
    const key = new T.DirectionalLight(0xffe9c5, 2.45);
    key.position.set(-3, 6, 5);
    parent.add(key);
    const rim = new T.DirectionalLight(0xc9faff, 1.8);
    rim.position.set(4, 2, -3);
    parent.add(rim);
    const fill = new T.DirectionalLight(0xe0f9ff, .65);
    fill.position.set(4, 3, 5);
    parent.add(fill);
  }
  light(scene);

  const camera = new T.OrthographicCamera(-2, 2, 4, -4, .1, 40);
  const look = new T.Vector3(0, 1.87, 0);
  const world = new T.Group();
  scene.add(world);
  let width = 1;
  let height = 1;
  let viewHeight = 7.2;

  const sphere = new T.SphereGeometry(1, 26, 18);
  const cylinder = new T.CylinderGeometry(1, 1, 1, 40);
  const colored = new Map();
  const shapes = new Map();
  const glowColors = [0xdffc91, 0xfacd81, 0xf6fff0, 0x60d9b8];
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

  function material(color, roughness = .36, metalness = 0) {
    const signature = [color, roughness, metalness].join('/');
    if (!colored.has(signature)) {
      colored.set(signature, new T.MeshPhysicalMaterial({ color, roughness, metalness, clearcoat: .23 }));
    }
    return colored.get(signature);
  }
  const plastic = (color) => material(color, .36);
  const soft = (color) => material(color, .58);
  const chrome = material(0xb8dbdf, .24, .35);
  const ivory = plastic(0xfff7da);
  const dark = soft(0x243335);

  function group(parent, x = 0, y = 0, z = 0) {
    const object = new T.Group();
    object.position.set(x, y, z);
    parent.add(object);
    return object;
  }

  function mesh(parent, geometry, surface, x, y, z) {
    const object = new T.Mesh(geometry, surface);
    object.position.set(x, y, z);
    parent.add(object);
    return object;
  }

  function oval(parent, surface, x, y, z, sx, sy, sz) {
    const object = mesh(parent, sphere, surface, x, y, z);
    object.scale.set(sx, sy, sz);
    return object;
  }

  function roundBox(w, h, d, r) {
    const signature = [w, h, d, r].join('/');
    if (shapes.has(signature)) return shapes.get(signature);
    const x = w / 2 - r;
    const y = h / 2 - r;
    const profile = new T.Shape();
    profile.moveTo(-x, -y);
    profile.lineTo(x, -y);
    profile.lineTo(x, y);
    profile.lineTo(-x, y);
    profile.closePath();
    const geometry = new T.ExtrudeGeometry(profile, {
      depth: d - 2 * r, bevelEnabled: true, bevelSegments: 4,
      bevelSize: r, bevelThickness: r, curveSegments: 4, steps: 1,
    });
    geometry.translate(0, 0, r - d / 2);
    geometry.computeVertexNormals();
    shapes.set(signature, geometry);
    return geometry;
  }

  function box(parent, surface, x, y, z, w, h, d, radius = .045) {
    return mesh(parent, roundBox(w, h, d, Math.min(radius, w * .48, h * .48, d * .48)), surface, x, y, z);
  }

  function rod(parent, surface, x, y, z, radius, length) {
    const object = mesh(parent, cylinder, surface, x, y, z);
    object.scale.set(radius, length, radius);
    return object;
  }

  function tube(parent, surface, points, radius) {
    const curve = new T.CatmullRomCurve3(points.map((p) => new T.Vector3(...p)));
    return mesh(parent, new T.TubeGeometry(curve, Math.max(12, points.length * 4), radius, 8), surface, 0, 0, 0);
  }

  const shadowCanvas = document.createElement('canvas');
  shadowCanvas.width = shadowCanvas.height = 128;
  const pen = shadowCanvas.getContext('2d');
  const gradient = pen.createRadialGradient(64, 64, 8, 64, 64, 63);
  gradient.addColorStop(0, '#223b3c');
  gradient.addColorStop(.49, '#223b3c75');
  gradient.addColorStop(1, '#223b3c00');
  pen.fillStyle = gradient;
  pen.fillRect(0, 0, 128, 128);
  const shadowMap = new T.CanvasTexture(shadowCanvas);
  shadowMap.colorSpace = T.SRGBColorSpace;

  function shadow(parent, x, y, z, w, h, opacity) {
    const surface = new T.MeshBasicMaterial({ map: shadowMap, transparent: true, opacity, depthWrite: false });
    const plane = mesh(parent, new T.PlaneGeometry(w, h), surface, x, y, z);
    plane.rotation.x = -Math.PI / 2;
    return plane;
  }

  const room = group(world);
  const mint = plastic(0x5ca99b);
  const sea = plastic(0x408879);
  const pearl = plastic(0xe5f4e2);
  const lime = plastic(0xd1ea81);
  const rose = plastic(0xe8a683);
  shadow(room, 0, -.355, .06, 4.3, 2.94, .55);
  box(room, sea, 0, -.23, -.10, 3.45, .25, 2.05, .12);
  box(room, mint, 0, -.083, -.10, 3.42, .17, 2.04, .08);
  box(room, pearl, 0, .015, -.1, 3.29, .065, 1.92, .032);
  shadow(room, .03, .051, .26, 2.4, 1.55, .62);
  box(room, soft(0xadcfc0), 0, 1.62, -1.1, 3.26, 3.24, .21, .10);
  box(room, soft(0xcbe9db), 0, 1.68, -.977, 3.08, 3.04, .11, .052);
  box(room, sea, 0, .2, -.9, 3.17, .17, .13, .06);

  const windowFrame = group(room, -.8, 2.66, -.87);
  box(windowFrame, pearl, 0, 0, 0, 1.37, .74, .14, .068);
  box(windowFrame, material(0x9acdd7, .22), 0, 0, .078, 1.22, .60, .035, .016);
  for (const y of [-.16, 0, .16]) box(windowFrame, plastic(0xc8e5e4), 0, y, .1, 1.17, .027, .023, .01);
  box(windowFrame, pearl, .03, 0, .115, .047, .61, .042, .02);
  box(windowFrame, ivory, 0, -.36, .12, 1.42, .1, .24);

  const sign = group(room, 1.08, 2.75, -.87);
  box(sign, pearl, 0, 0, 0, .69, .61, .15, .072);
  box(sign, sea, 0, 0, .084, .53, .44, .04, .019);
  box(sign, lime, 0, 0, .112, .28, .084, .045, .021);
  box(sign, lime, 0, 0, .114, .084, .28, .046, .022);

  const shelves = group(room, 1.14, .1, -.56);
  box(shelves, sea, 0, .42, 0, .74, .88, .55, .08);
  box(shelves, pearl, 0, .88, .022, .82, .12, .61, .059);
  for (const y of [.27, .62]) {
    box(shelves, mint, 0, y, .285, .65, .29, .085, .04);
    box(shelves, pearl, 0, y + .045, .334, .24, .045, .055, .021);
  }
  const monitor = group(shelves, .02, 1.22, .03);
  monitor.rotation.y = -.23;
  box(monitor, sea, 0, -.303, 0, .37, .085, .24);
  box(monitor, pearl, 0, 0, 0, .71, .48, .22, .1);
  box(monitor, plastic(0x173d41), 0, .016, .12, .56, .32, .04, .019);
  const pulse = tube(monitor, new T.MeshBasicMaterial({ color: 0xc8fb84 }), [
    [-.23, 0, .147], [-.12, 0, .147], [-.07, .03, .147], [-.028, -.049, .147],
    [.03, .115, .147], [.085, -.04, .147], [.13, .005, .147], [.23, .005, .147],
  ], .011);
  oval(monitor, lime, .23, -.165, .124, .024, .014, .018);

  const plant = group(room, -1.21, .11, -.23);
  shadow(plant, 0, -.056, .03, .65, .54, .51);
  rod(plant, rose, 0, .22, 0, .194, .39);
  rod(plant, ivory, 0, .42, 0, .215, .078);
  rod(plant, soft(0x5c5941), 0, .461, 0, .173, .023);
  for (let i = 0; i < 7; i += 1) {
    const angle = i * 2.4;
    const x = Math.sin(angle) * (.16 + i * .016);
    const z = Math.cos(angle) * .15;
    const y = .66 + (i % 3) * .12;
    tube(plant, sea, [[0, .446, 0], [x * .52, y - .08, z * .52], [x, y, z]], .018);
    const leaf = oval(plant, i % 2 ? mint : lime, x, y, z, .065, .147, .044);
    leaf.rotation.y = angle;
    leaf.rotation.z = -.49 + i * .15;
  }

  const seat = group(world, 0, 0, -.24);
  box(seat, sea, 0, .82, -.22, 1.56, 1.63, .34, .15);
  box(seat, mint, 0, .98, -.015, 1.51, 1.45, .36, .16);
  box(seat, mint, 0, .61, .04, 1.54, .3, 1.12, .14);
  box(seat, sea, 0, .19, -.13, 1.34, .30, .68, .13);
  rod(seat, chrome, 0, .39, -.11, .14, .33);
  for (const side of [-1, 1]) {
    box(seat, pearl, side * .81, .79, .045, .25, .24, .84, .10);
    box(seat, sea, side * .78, .60, -.01, .16, .32, .20, .07);
  }

  const patient = group(world);
  const skin = soft(0xc9825f).clone();
  const blush = soft(0xd56563).clone();
  const hair = plastic(0x442d35).clone();
  const shirt = soft(0xf29d77).clone();
  const trim = plastic(0xffd69e).clone();
  const pants = soft(0x48776e).clone();
  const upper = group(patient);
  oval(upper, shirt, 0, 1.18, .04, .63, .56, .40);
  oval(upper, trim, 0, 1.66, .04, .34, .11, .29);
  oval(upper, skin, 0, 1.78, .05, .26, .26, .23);
  box(upper, trim, -.29, 1.43, .37, .20, .17, .044, .02).rotation.z = .09;

  for (const side of [-1, 1]) {
    oval(patient, pants, side * .34, .57, .20, .31, .33, .47).rotation.x = -.22;
    oval(patient, pants, side * .37, .35, .39, .25, .31, .24).rotation.z = side * .09;
    oval(patient, ivory, side * .40, .15, .56, .29, .16, .34);
    oval(patient, trim, side * .40, .22, .52, .27, .15, .29);
    box(patient, ivory, side * .40, .301, .57, .17, .034, .09, .015).rotation.z = side * .13;
    oval(upper, shirt, side * .65, 1.29, .014, .25, .44, .28).rotation.z = side * .32;
    oval(upper, trim, side * .79, 1.02, .22, .205, .15, .24);
    oval(upper, skin, side * .86, .94, .38, .19, .14, .211).rotation.y = side * .2;
    oval(upper, skin, side * .75, 1.003, .472, .084, .081, .093);
  }

  const head = group(upper, 0, 2.42, .09);
  oval(head, hair, 0, .13, -.15, .824, .84, .60);
  oval(head, skin, 0, .012, .013, .748, .731, .565);
  oval(head, skin, 0, -.23, .13, .63, .48, .47);
  for (const side of [-1, 1]) {
    const ear = oval(head, skin, side * .729, -.07, .055, .173, .22, .15);
    ear.rotation.z = side * -.25;
    oval(head, blush, side * .782, -.078, .164, .077, .112, .054);
    oval(head, blush, side * .424, -.162, .46, .139, .073, .034).rotation.y = side * .44;
  }

  const hairStyles = [group(head), group(head), group(head)];
  for (const [index, style] of hairStyles.entries()) {
    const curls = index === 0
      ? [[-.53,.49,.22,.30,.31,.33,-.56],[-.25,.62,.35,.37,.27,.32,-.38],[.13,.65,.30,.39,.34,.34,-.48],[.48,.53,.21,.34,.29,.35,.54],[.67,.35,.08,.17,.29,.29,.24]]
      : index === 1
        ? [[-.57,.47,.22,.27,.39,.31,-.58],[-.30,.62,.31,.32,.30,.32,-.22],[.05,.71,.29,.35,.31,.31,-.1],[.37,.62,.26,.31,.27,.32,.33],[.64,.40,.16,.21,.36,.28,.38]]
        : [[-.59,.49,.2,.27,.29,.32,-.44],[-.35,.69,.26,.28,.29,.31,-.35],[-.04,.74,.29,.29,.31,.30,.11],[.27,.72,.24,.29,.29,.34,.24],[.55,.53,.22,.29,.31,.33,.48],[.67,.34,.14,.19,.27,.24,.45]];
    for (const [x, y, z, sx, sy, sz, tilt] of curls) {
      oval(style, hair, x, y, z, sx, sy, sz).rotation.z = tilt;
    }
  }

  const eyes = [];
  for (const side of [-1, 1]) {
    const eye = group(head, side * .284, .105, .491);
    eye.rotation.y = side * .27;
    oval(eye, ivory, 0, 0, 0, .164, .18, .073);
    oval(eye, plastic(0x516d52), .021, -.005, .062, .093, .111, .042);
    oval(eye, dark, .029, -.004, .092, .062, .081, .022);
    oval(eye, ivory, .004, .042, .112, .028, .030, .012);
    oval(eye, ivory, .063, -.04, .107, .013, .013, .009);
    eyes.push(eye);
    tube(head, hair, [[side * .149, .327, .494], [side * .255, .365, .48], [side * .387, .333, .435]], .028);
  }

  oval(head, skin, 0, -.059, .58, .153, .112, .134);
  const smallSmile = tube(head, dark, [[-.145,-.258,.543],[-.067,-.302,.568],[.071,-.302,.568],[.145,-.258,.543]], .019);
  const bigSmile = group(head, 0, -.302, .565);
  oval(bigSmile, plastic(0x633c3b), 0, 0, 0, .177, .093, .035);
  oval(bigSmile, ivory, 0, .041, .021, .126, .029, .022);
  oval(bigSmile, blush, 0, -.052, .021, .088, .027, .019);

  const spotGroups = {};
  for (const [id, { position }] of Object.entries(SPOTS)) {
    const anchor = group(world, ...position);
    const mark = group(anchor, 0, 0, -.016);
    oval(mark, material(0xe18769, .62), 0, 0, 0, .090, .055, .022).rotation.z = -.32;
    for (const x of [-.047, .023, .06]) oval(mark, soft(0xac5549), x, x * .29, .012, .021, .012, .014);
    const bandage = group(anchor);
    bandage.rotation.z = -.4;
    box(bandage, plastic(0xf9bc92), 0, 0, 0, .26, .115, .034, .016);
    box(bandage, ivory, 0, 0, .021, .097, .094, .015, .007);
    for (const x of [-.093, .093]) {
      for (const y of [-.024, .024]) oval(bandage, soft(0xe19874), x, y, .02, .010, .010, .004);
    }
    spotGroups[id] = { anchor, mark, bandage };
  }

  const ring = new T.Mesh(new T.TorusGeometry(.24, .014, 8, 36), new T.MeshBasicMaterial({
    color: 0xe1ff9a, transparent: true, depthTest: false, opacity: .68,
  }));
  scene.add(ring);

  function buildTool(parent, id) {
    const tool = group(parent);
    const color = plastic(TOOLS[id].color);
    if (id === 'scope') {
      tube(tool, color, [[-.26,.30,0],[-.27,.05,.02],[-.08,-.04,.02],[.07,.07,.02],[.08,.31,0]], .046);
      tube(tool, color, [[-.08,-.035,.02],[-.05,-.21,.01],[.07,-.33,.02],[.29,-.23,.04],[.32,-.12,.04]], .044);
      oval(tool, chrome, .32, -.1, .04, .12, .12, .055);
      oval(tool, ivory, .32, -.1, .09, .078, .079, .028);
      for (const x of [-.26, .08]) oval(tool, ivory, x, .31, .019, .065, .06, .053);
    } else if (id === 'scanner') {
      box(tool, color, 0, 0, 0, .23, .65, .21, .094).rotation.z = -.42;
      box(tool, ivory, -.115, .239, .042, .33, .19, .24, .075).rotation.z = -.42;
      box(tool, dark, -.066, .102, .114, .105, .11, .025, .01).rotation.z = -.42;
      oval(tool, lime, -.061, .107, .133, .028, .023, .01);
    } else if (id === 'wipe') {
      box(tool, color, 0, -.02, 0, .55, .40, .13, .06).rotation.z = -.2;
      box(tool, ivory, 0, .015, .074, .44, .29, .086, .036).rotation.z = -.2;
      for (const x of [-.115, 0, .115]) {
        for (const y of [-.06, .045]) oval(tool, color, x, y + x * -.2, .122, .019, .019, .011);
      }
    } else if (id === 'balm') {
      box(tool, color, 0, .014, 0, .36, .49, .22, .09);
      box(tool, ivory, 0, -.239, .01, .255, .135, .24, .055);
      box(tool, plastic(0x8166bd), 0, .25, .014, .37, .056, .20, .027);
      oval(tool, ivory, 0, .039, .123, .102, .101, .015);
      box(tool, color, 0, .04, .144, .115, .03, .025, .01);
      box(tool, color, 0, .04, .145, .03, .115, .025, .01);
      tool.rotation.z = -.3;
    } else {
      box(tool, color, 0, 0, 0, .68, .32, .135, .066);
      box(tool, ivory, 0, 0, .077, .25, .265, .055, .025);
      for (const x of [-.262, -.196, .196, .262]) {
        for (const y of [-.062, .062]) oval(tool, soft(0xc37e61), x, y, .072, .018, .018, .012);
      }
      tool.rotation.z = .53;
    }
    return tool;
  }

  const dragRig = group(scene);
  const dragModels = Object.fromEntries(Object.keys(TOOLS).map((id) => [id, buildTool(dragRig, id)]));
  const titleTools = [
    { model: buildTool(world, 'patch'), x: -1.01, y: 3.38, z: .26, tilt: .6 },
    { model: buildTool(world, 'scope'), x: 1.08, y: 3.33, z: .14, tilt: -.32 },
  ];
  const confetti = Array.from({ length: SETTINGS.particleCount * 2 }, (_, i) => {
    const chip = box(scene, plastic(glowColors[i % glowColors.length]), 0, 0, 0, .082, .067, .048, .02);
    chip.visible = false;
    return { chip, velocity: new T.Vector3() };
  });
  let particleIndex = 0;
  let shake = 0;
  let delight = 0;
  let time = 0;
  let priorPalette = -1;
  const vectors = [new T.Vector3(), new T.Vector3(), new T.Vector3()];

  function resize() {
    width = Math.max(1, canvas.clientWidth);
    height = Math.max(1, canvas.clientHeight);
    const aspect = width / height;
    viewHeight = Math.max(6.94, 3.55 / aspect);
    camera.left = -viewHeight * aspect / 2;
    camera.right = -camera.left;
    camera.top = viewHeight / 2;
    camera.bottom = -camera.top;
    camera.updateProjectionMatrix();
    camera.position.set(0, 2.66, 9);
    camera.lookAt(look);
    camera.updateMatrixWorld();
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.75));
    renderer.setSize(width, height, false);
    if (backdrop.image) cropBackdrop();
  }

  function anchorPosition(id, result) {
    return spotGroups[id].anchor.getWorldPosition(result);
  }

  function project(id) {
    const p = anchorPosition(id, vectors[0]).project(camera);
    return { x: (1 + p.x) * width / 2, y: (1 - p.y) * height / 2 };
  }

  function fromScreen(x, y, z) {
    const p = vectors[0].set(x / width * 2 - 1, 1 - y / height * 2, -1).unproject(camera);
    const far = vectors[1].set(x / width * 2 - 1, 1 - y / height * 2, 1).unproject(camera);
    return p.lerp(far, (z - p.z) / (far.z - p.z));
  }

  function burst(position, count) {
    for (let i = 0; i < count; i += 1) {
      const particle = confetti[particleIndex++ % confetti.length];
      particle.chip.visible = true;
      particle.chip.position.copy(position);
      particle.velocity.set((Math.random() - .5) * 3.2, .55 + Math.random() * 2, Math.random() * 1.4);
    }
  }

  function effect(event) {
    if (event.type === 'miss') shake = .3;
    if (event.type === 'complete') {
      shake = .12;
      delight = .8;
      burst(anchorPosition(event.spot, vectors[2]), SETTINGS.particleCount);
    }
    if (event.type === 'victory') {
      delight = 2;
      burst(vectors[2].set(0, 2.37, 1), confetti.length);
    }
  }

  function clearEffects() {
    shake = 0;
    delight = 0;
    for (const particle of confetti) particle.chip.visible = false;
  }

  function render(game, drag, dt) {
    const title = game.phase === 'title';
    const active = game.phase === 'playing';
    const paused = game.phase === 'paused';
    if (!paused) time += dt;
    if (priorPalette !== game.patient.palette) {
      priorPalette = game.patient.palette;
      const palette = PALETTES[priorPalette];
      for (const [name, surface] of Object.entries({ skin, blush, hair, shirt, trim, pants })) {
        surface.color.setHex(palette[name]);
      }
      hairStyles.forEach((style, index) => { style.visible = index === priorPalette % hairStyles.length; });
    }

    const motion = reducedMotion ? 0 : 1;
    if (!paused) {
      shake = Math.max(0, shake - dt);
      delight = Math.max(0, delight - dt);
      for (const { chip, velocity } of confetti) {
        if (!chip.visible) continue;
        chip.position.addScaledVector(velocity, dt);
        velocity.y -= dt * 5.4;
        chip.rotation.x += dt * 5;
        chip.rotation.z += dt * 3;
        chip.scale.setScalar(Math.max(0, Math.min(1, (velocity.y + 3.5) * .4)));
        if (velocity.y < -3.5) chip.visible = false;
      }
    }
    world.position.x = Math.sin(time * 89) * shake * .15 * motion;
    upper.position.y = Math.sin(time * 2.8) * .016 * motion;
    head.rotation.z = Math.sin(time * 1.66) * (title ? .058 : .018) * motion;
    const blink = (time + .7) % 3.7;
    const eyelid = blink > 3.48 ? .13 + .87 * Math.min(1, Math.abs(blink - 3.58) * 10) : 1;
    for (const eye of eyes) eye.scale.y = reducedMotion ? 1 : eyelid;
    bigSmile.visible = title || delight > 0 || game.phase === 'victory';
    smallSmile.visible = !bigSmile.visible;
    pulse.material.color.setHex(Math.sin(time * 5) > .35 ? 0xeaffae : 0x92d887);
    titleTools.forEach(({ model, x, y, z, tilt }, i) => {
      model.visible = title;
      model.position.set(x, y + Math.sin(time * 2 + i) * .095 * motion, z);
      model.rotation.set(-.15, Math.sin(time * 1.7 + i) * .45 * motion, tilt);
      model.scale.setScalar(i ? 1.0 : 1.14);
    });

    const completed = game.patient.steps.slice(0, game.stepIndex);
    const affected = new Set(game.patient.steps.filter(({ tool }) => tool === 'wipe').map(({ spot }) => spot));
    for (const [id, { mark, bandage }] of Object.entries(spotGroups)) {
      bandage.visible = !title && completed.some(({ tool, spot }) => tool === 'patch' && spot === id);
      mark.visible = !bandage.visible && (title ? id === 'knee' : affected.has(id) &&
        !completed.some(({ tool, spot }) => spot === id && (tool === 'wipe' || tool === 'balm')));
    }

    const work = game.treatment;
    ring.visible = active && !!work;
    if (ring.visible) {
      anchorPosition(work.spot, ring.position);
      ring.position.z += .2;
      ring.quaternion.copy(camera.quaternion);
      ring.scale.setScalar(.79 + work.elapsed / work.duration * .82);
      ring.material.opacity = .81 - work.elapsed / work.duration * .45;
    }
    const held = active ? work?.tool ?? drag?.tool : null;
    dragRig.visible = !!held;
    for (const [id, model] of Object.entries(dragModels)) model.visible = held === id;
    if (held && work) {
      anchorPosition(work.spot, dragRig.position);
      dragRig.position.x += Math.sin(time * 16) * (held === 'wipe' ? .17 : .034) * motion;
      dragRig.position.y += .17;
      dragRig.position.z += .43;
      dragRig.rotation.set(.15, -.31, Math.sin(time * 14) * .16 * motion);
      dragRig.scale.setScalar(.84);
    } else if (held) {
      dragRig.position.copy(fromScreen(drag.x + 20, drag.y - 18, 1.5));
      dragRig.rotation.set(.14, -.15, -.13);
      dragRig.scale.setScalar(.94);
    }
    renderer.render(scene, camera);
  }

  function renderToolIcons(outputs) {
    const thumbnails = new T.Scene();
    thumbnails.background = null;
    light(thumbnails);
    const iconCamera = new T.OrthographicCamera(-.46, .46, .39, -.39, .1, 10);
    iconCamera.position.set(.54, .32, 3);
    iconCamera.lookAt(0, 0, 0);
    const size = 112;
    const ratio = renderer.getPixelRatio();
    renderer.setPixelRatio(1);
    renderer.setSize(size, size, false);
    renderer.setClearColor(0x000000, 0);

    for (const [id, output] of Object.entries(outputs)) {
      const icon = buildTool(thumbnails, id);
      renderer.render(thumbnails, iconCamera);
      output.width = output.height = size;
      output.getContext('2d').drawImage(canvas, 0, 0);
      thumbnails.remove(icon);
      icon.traverse((child) => {
        if (child.geometry?.type === 'TubeGeometry') child.geometry.dispose();
      });
    }
    renderer.setPixelRatio(ratio);
    resize();
  }

  return { resize, render, renderToolIcons, project, effect, clearEffects };
}

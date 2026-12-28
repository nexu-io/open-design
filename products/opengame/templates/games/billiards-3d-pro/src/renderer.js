import { COLORS, PALETTE, POCKETS, TABLE, clamp } from './config.js';

const surface = 0.04;
const ballY = surface + TABLE.radius;

function canvasTexture(THREE, width, height, paint) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  paint(canvas.getContext('2d'), width, height);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function randomGenerator() {
  let seed = 28493;
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function makeFelt(THREE) {
  const texture = canvasTexture(THREE, 256, 256, (ctx, w, h) => {
    ctx.fillStyle = PALETTE.felt;
    ctx.fillRect(0, 0, w, h);
    const random = randomGenerator();
    for (let i = 0; i < 26000; i += 1) {
      ctx.fillStyle = random() < 0.53 ? '#e3f9c9' : '#051b11';
      ctx.globalAlpha = random() * 0.17;
      ctx.fillRect(random() * w, random() * h, 1 + random() * 2.5, 0.8);
    }
  });
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(0.52, 0.52);
  return texture;
}

function makeWood(THREE) {
  const texture = canvasTexture(THREE, 512, 128, (ctx, w, h) => {
    const random = randomGenerator();
    const shade = ctx.createLinearGradient(0, 0, 0, h);
    shade.addColorStop(0, '#381b16');
    shade.addColorStop(0.38, PALETTE.mahogany);
    shade.addColorStop(0.7, '#a85e39');
    shade.addColorStop(1, '#462019');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 190; i += 1) {
      const y = random() * h;
      const n = random() * 11;
      ctx.strokeStyle = random() > 0.48 ? '#ffaf70' : '#200c09';
      ctx.globalAlpha = random() * 0.24;
      ctx.lineWidth = 0.4 + random() * 2.3;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.bezierCurveTo(w * 0.35, y + n, w * 0.67, y - n, w, y);
      ctx.stroke();
    }
  });
  texture.anisotropy = 4;
  return texture;
}

function makeBallTexture(THREE, number) {
  return canvasTexture(THREE, 512, 256, (ctx, w, h) => {
    ctx.fillStyle = number > 8 ? '#f5eddd' : COLORS[number];
    ctx.fillRect(0, 0, w, h);
    if (number > 8) {
      ctx.fillStyle = COLORS[number];
      ctx.fillRect(0, h * 0.27, w, h * 0.46);
    }
    if (!number) return;
    for (const x of [w * 0.25, w * 0.75]) {
      ctx.save();
      ctx.translate(x, h * 0.5);
      ctx.scale(1, 1.34);
      ctx.fillStyle = '#fff4db';
      ctx.beginPath();
      ctx.arc(0, 0, 33, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#1e1b18';
      ctx.font = '800 35px system-ui';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(number, 0, 1);
      ctx.restore();
    }
  });
}

function makeBackdrop(THREE) {
  return canvasTexture(THREE, 128, 128, (ctx, w, h) => {
    const gradient = ctx.createRadialGradient(w * 0.51, h * 0.12, 1, w * 0.51, h * 0.27, w * 0.88);
    gradient.addColorStop(0, '#84613b');
    gradient.addColorStop(0.44, '#26312b');
    gradient.addColorStop(1, '#100d0c');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, w, h);
  });
}

function roundedShape(THREE, length, width, radius) {
  const shape = new THREE.Shape();
  const x = length / 2;
  const z = width / 2;
  shape.moveTo(-x + radius, -z);
  shape.lineTo(x - radius, -z);
  shape.quadraticCurveTo(x, -z, x, -z + radius);
  shape.lineTo(x, z - radius);
  shape.quadraticCurveTo(x, z, x - radius, z);
  shape.lineTo(-x + radius, z);
  shape.quadraticCurveTo(-x, z, -x, z - radius);
  shape.lineTo(-x, -z + radius);
  shape.quadraticCurveTo(-x, -z, -x + radius, -z);
  return shape;
}

export class PoolRenderer {
  constructor(THREE, canvas, popups) {
    this.THREE = THREE;
    this.canvas = canvas;
    this.popups = popups;
    this.scene = new THREE.Scene();
    this.scene.background = makeBackdrop(THREE);
    this.camera = new THREE.OrthographicCamera(-7, 7, 4, -4, 0.1, 85);
    this.webgl = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
    this.webgl.setPixelRatio(Math.min(devicePixelRatio || 1, 1.65));
    this.webgl.outputColorSpace = THREE.SRGBColorSpace;
    this.webgl.toneMapping = THREE.ACESFilmicToneMapping;
    this.webgl.toneMappingExposure = 1.04;
    this.table = new THREE.Group();
    this.scene.add(this.table);
    this.ballModels = new Map();
    this.ballSource = null;
    this.effects = [];
    this.time = 0;
    this.shake = 0;
    this.ray = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.aimPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -ballY);
    this.aimPoint = new THREE.Vector3();
    this.dot = new THREE.Object3D();
    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.makeLights();
    this.makeTable();
    this.makeGuide();
    this.makeCue();
    this.resize();
    new THREE.TextureLoader().load('./assets/bg.jpg', (texture) => {
      texture.colorSpace = THREE.SRGBColorSpace;
      this.scene.background.dispose();
      this.scene.background = texture;
      this.resize();
    });
  }

  makeLights() {
    const T = this.THREE;
    this.scene.add(new T.HemisphereLight(0xffefd6, 0x3b2b21, 2.05));
    const key = new T.DirectionalLight(0xffe4bd, 2.05);
    key.position.set(-3, 8, 4);
    const fill = new T.DirectionalLight(0xa0e0d9, 0.88);
    fill.position.set(5, 4, -5);
    const rim = new T.DirectionalLight(0xffca88, 0.55);
    rim.position.set(-3, 3, -4);
    this.scene.add(key, fill, rim);
  }

  box(width, height, depth, material, x, y, z, group = this.table) {
    const mesh = new this.THREE.Mesh(new this.THREE.BoxGeometry(width, height, depth), material);
    mesh.position.set(x, y, z);
    group.add(mesh);
    return mesh;
  }

  slab(shape, depth, material, y, bevel = 0.06) {
    const geometry = new this.THREE.ExtrudeGeometry(shape, {
      depth, steps: 1, bevelEnabled: true, bevelSegments: 2, bevelSize: bevel, bevelThickness: bevel, curveSegments: 7,
    });
    const mesh = new this.THREE.Mesh(geometry, material);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = y;
    this.table.add(mesh);
    return mesh;
  }

  makeTable() {
    const T = this.THREE;
    const wood = new T.MeshPhongMaterial({ map: makeWood(T), shininess: 41, specular: 0x665046 });
    const body = new T.MeshPhongMaterial({ color: PALETTE.apron, shininess: 31 });
    const gold = new T.MeshStandardMaterial({ color: PALETTE.trim, metalness: 0.56, roughness: 0.33 });
    const dark = new T.MeshStandardMaterial({ color: PALETTE.leather, roughness: 0.72 });
    const rubber = new T.MeshPhongMaterial({ color: PALETTE.cushion, shininess: 8, specular: 0x13281b });
    const felt = new T.MeshPhongMaterial({ map: makeFelt(T), shininess: 2, specular: 0x14291d });
    const shadow = canvasTexture(T, 128, 128, (ctx, w, h) => {
      const fade = ctx.createRadialGradient(w / 2, h / 2, 7, w / 2, h / 2, w / 2);
      fade.addColorStop(0, '#110c09');
      fade.addColorStop(0.65, '#110c09b5');
      fade.addColorStop(1, '#110c0900');
      ctx.fillStyle = fade;
      ctx.fillRect(0, 0, w, h);
    });
    this.shadow = shadow;
    const floor = new T.Mesh(new T.PlaneGeometry(15.2, 8.2),
      new T.MeshBasicMaterial({ map: shadow, transparent: true, opacity: 0.78, depthWrite: false }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, -1.57, 0.28);
    this.table.add(floor);

    this.slab(roundedShape(T, 10.72, 5.73, 0.35), 0.36, body, -0.64);
    this.slab(roundedShape(T, 10.96, 5.95, 0.41), 0.045, gold, -0.31, 0.02);
    this.slab(roundedShape(T, 11.12, 6.08, 0.43), 0.26, body, -0.25);
    for (const x of [-4.12, 4.12]) {
      for (const z of [-1.91, 1.91]) {
        const leg = new T.Mesh(new T.CylinderGeometry(0.39, 0.24, 1.01, 12), body);
        leg.position.set(x, -1.03, z);
        this.table.add(leg);
        const shoe = new T.Mesh(new T.CylinderGeometry(0.25, 0.27, 0.12, 12), gold);
        shoe.position.set(x, -1.53, z);
        this.table.add(shoe);
      }
    }

    const outline = new T.Shape();
    outline.moveTo(-4.59, -2.62);
    outline.lineTo(-0.39, -2.62);
    outline.quadraticCurveTo(0, -1.82, 0.39, -2.62);
    outline.lineTo(4.59, -2.62);
    outline.quadraticCurveTo(4.69, -2.24, 5.12, -2.08);
    outline.lineTo(5.12, 2.08);
    outline.quadraticCurveTo(4.69, 2.24, 4.59, 2.62);
    outline.lineTo(0.39, 2.62);
    outline.quadraticCurveTo(0, 1.82, -0.39, 2.62);
    outline.lineTo(-4.59, 2.62);
    outline.quadraticCurveTo(-4.69, 2.24, -5.12, 2.08);
    outline.lineTo(-5.12, -2.08);
    outline.quadraticCurveTo(-4.69, -2.24, -4.59, -2.62);
    const bedGeometry = new T.ShapeGeometry(outline, 14);
    const position = bedGeometry.attributes.position;
    const uv = bedGeometry.attributes.uv;
    for (let i = 0; i < uv.count; i += 1) uv.setXY(i, position.getX(i) + 5.2, position.getY(i) + 2.65);
    const bed = new T.Mesh(bedGeometry, felt);
    bed.rotation.x = -Math.PI / 2;
    bed.position.y = surface;
    this.table.add(bed);

    const rail = (length, x, z, rotation) => {
      const assembly = new T.Group();
      assembly.position.set(x, 0, z);
      assembly.rotation.y = rotation;
      const cap = this.slab(roundedShape(T, length, 0.46, 0.09), 0.16, wood, 0.115, 0.042);
      assembly.add(cap);
      this.box(length - 0.1, 0.028, 0.023, gold, 0, 0.289, 0.17, assembly);
      const shape = new T.Shape();
      shape.moveTo(-length / 2 + 0.04, -0.32);
      shape.lineTo(length / 2 - 0.04, -0.32);
      shape.lineTo(length / 2 - 0.17, -0.48);
      shape.lineTo(-length / 2 + 0.17, -0.48);
      shape.closePath();
      const cushion = this.slab(shape, 0.11, rubber, 0.11, 0.035);
      assembly.add(cushion);
      for (const dx of [-1, 0, 1]) {
        const sight = this.box(0.085, 0.009, 0.085, gold, dx * length / 3.6, 0.324, 0.012, assembly);
        sight.rotation.y = Math.PI / 4;
      }
      this.table.add(assembly);
    };
    rail(4.42, -2.5, 2.81, 0);
    rail(4.42, 2.5, 2.81, 0);
    rail(4.42, -2.5, -2.81, Math.PI);
    rail(4.42, 2.5, -2.81, Math.PI);
    rail(4.53, 5.31, 0, Math.PI / 2);
    rail(4.53, -5.31, 0, -Math.PI / 2);
    const liner = new T.MeshBasicMaterial({ color: PALETTE.pocket });
    for (const pocket of POCKETS) {
      const offsetX = Math.sign(pocket.x) * 0.035;
      const offsetZ = Math.sign(pocket.z) * 0.035;
      const rim = new T.Mesh(new T.TorusGeometry(pocket.radius + 0.01, 0.063, 12, 40), dark);
      rim.rotation.x = -Math.PI / 2;
      rim.position.set(pocket.x + offsetX, 0.093, pocket.z + offsetZ);
      const hole = new T.Mesh(new T.CircleGeometry(pocket.radius + 0.025, 40), liner);
      hole.rotation.x = -Math.PI / 2;
      hole.position.set(pocket.x + offsetX, 0.071, pocket.z + offsetZ);
      const seam = new T.Mesh(new T.TorusGeometry(pocket.radius + 0.055, 0.009, 6, 38), gold);
      seam.rotation.x = -Math.PI / 2;
      seam.position.set(rim.position.x, 0.122, rim.position.z);
      this.table.add(hole, rim, seam);
    }

    const mark = new T.MeshBasicMaterial({ color: 0xd6e5c8, transparent: true, opacity: 0.39 });
    for (const x of [-2.5, 2.5]) {
      const spot = new T.Mesh(new T.RingGeometry(0.037, 0.052, 18), mark);
      spot.rotation.x = -Math.PI / 2;
      spot.position.set(x, surface + 0.005, 0);
      this.table.add(spot);
    }
    const badge = this.box(1.65, 0.22, 0.025, dark, 0, -0.443, 2.911);
    const name = canvasTexture(T, 512, 80, (ctx, w, h) => {
      ctx.fillStyle = '#261a14';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#ae824c';
      ctx.lineWidth = 3;
      ctx.strokeRect(4, 4, w - 8, h - 8);
      ctx.fillStyle = '#efd6a0';
      ctx.font = '600 29px Georgia';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('THE BILLIARD ROOM', w / 2, h / 2);
    });
    const plate = new T.Mesh(new T.PlaneGeometry(1.57, 0.19), new T.MeshBasicMaterial({ map: name }));
    plate.position.copy(badge.position).z += 0.014;
    this.table.add(plate);
  }

  makeGuide() {
    const T = this.THREE;
    this.guideGroup = new T.Group();
    this.scene.add(this.guideGroup);
    const geometry = new T.SphereGeometry(0.023, 7, 5);
    const makeDots = (color, opacity) => {
      const dots = new T.InstancedMesh(geometry, new T.MeshBasicMaterial({ color, transparent: true, opacity }), 180);
      dots.frustumCulled = false;
      this.guideGroup.add(dots);
      return dots;
    };
    this.aimDots = makeDots(PALETTE.aim, 0.95);
    this.objectDots = makeDots(PALETTE.guide, 0.88);
    this.deflectionDots = makeDots(PALETTE.aim, 0.44);
    this.ghost = new T.Mesh(new T.RingGeometry(TABLE.radius - 0.017, TABLE.radius + 0.008, 32),
      new T.MeshBasicMaterial({ color: PALETTE.aim, transparent: true, opacity: 0.8, side: T.DoubleSide }));
    this.ghost.rotation.x = -Math.PI / 2;
    this.guideGroup.add(this.ghost);
  }

  makeCue() {
    const T = this.THREE;
    this.stick = new T.Group();
    const add = (top, bottom, length, z, color, shine) => {
      const mesh = new T.Mesh(new T.CylinderGeometry(top, bottom, length, 12),
        new T.MeshPhongMaterial({ color, shininess: shine }));
      mesh.rotation.x = Math.PI / 2;
      mesh.position.z = z;
      this.stick.add(mesh);
    };
    add(0.024, 0.049, 2.16, -1.18, 0xc89255, 58);
    add(0.049, 0.062, 0.78, -2.65, 0x542a1e, 70);
    add(0.062, 0.063, 0.12, -3.1, 0x171513, 32);
    add(0.049, 0.049, 0.034, -2.24, 0xe2b16b, 70);
    add(0.061, 0.061, 0.028, -2.96, 0xe2b16b, 70);
    add(0.023, 0.024, 0.08, -0.06, 0xf4e6ca, 38);
    add(0.023, 0.023, 0.025, -0.01, 0x497b77, 6);
    this.scene.add(this.stick);
  }

  resize() {
    const width = Math.max(1, this.canvas.clientWidth);
    const height = Math.max(1, this.canvas.clientHeight);
    const aspect = width / height;
    const narrow = aspect < 1.2;
    const visibleHeight = Math.max(narrow ? 9.05 : 8.05, (narrow ? 12.1 : 12.65) / aspect);
    const visibleWidth = visibleHeight * aspect;
    this.camera.left = -visibleWidth / 2;
    this.camera.right = visibleWidth / 2;
    this.camera.top = visibleHeight / 2;
    this.camera.bottom = -visibleHeight / 2;
    this.camera.updateProjectionMatrix();
    const background = this.scene.background;
    const image = background.image;
    if (image && image instanceof HTMLImageElement) {
      background.repeat.set(1, Math.min(1, 1.02 / aspect));
      background.offset.set(0, (1 - background.repeat.y) * 0.65);
      background.updateMatrix();
    }
    this.webgl.setSize(width, height, false);
  }

  setCamera(isTitle) {
    const motion = isTitle && !this.reducedMotion ? Math.sin(this.time * 0.62) * 0.39 : 0;
    const shake = this.reducedMotion ? 0 : this.shake;
    this.camera.position.set(motion + Math.sin(this.time * 164) * shake, 12.4, 9.4 + Math.sin(this.time * 123) * shake);
    this.camera.lookAt(0, -0.08, 0.12);
    this.camera.updateMatrixWorld();
  }

  syncBalls(balls) {
    if (this.ballSource === balls) return;
    this.ballSource = balls;
    for (const model of this.ballModels.values()) {
      model.rotationReady = false;
      model.ball.visible = model.shadow.visible = false;
    }
    const T = this.THREE;
    this.sphere ??= new T.SphereGeometry(TABLE.radius, 28, 18);
    for (const { number } of balls) {
      if (this.ballModels.has(number)) continue;
      const material = new T.MeshPhongMaterial({
        map: makeBallTexture(T, number), shininess: 93, specular: 0xaaa096,
      });
      const mesh = new T.Mesh(this.sphere, material);
      const shadow = new T.Mesh(new T.PlaneGeometry(0.65, 0.54), new T.MeshBasicMaterial({
        map: this.shadow, transparent: true, depthWrite: false, opacity: 0.63,
      }));
      shadow.rotation.x = -Math.PI / 2;
      this.scene.add(shadow, mesh);
      this.ballModels.set(number, { ball: mesh, shadow, rotationReady: false });
    }
  }

  drawDots(mesh, path, size) {
    let count = 0;
    for (let j = 1; j < path.length; j += 1) {
      const a = path[j - 1];
      const b = path[j];
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      const range = j === 1 ? 0.32 : 0.075;
      for (let at = range; at < length - 0.035 && count < 180; at += 0.128) {
        this.dot.position.set(a.x + (b.x - a.x) * at / length, ballY + 0.008, a.z + (b.z - a.z) * at / length);
        this.dot.scale.setScalar(size * (j > 1 ? 0.74 : 1));
        this.dot.updateMatrix();
        mesh.setMatrixAt(count, this.dot.matrix);
        count += 1;
      }
    }
    mesh.count = count;
    mesh.instanceMatrix.needsUpdate = true;
  }

  render(game, dt, previewBalls) {
    const title = game.state === 'title';
    const balls = title ? previewBalls : game.balls;
    this.time += dt;
    this.shake *= Math.exp(-dt * 15);
    this.setCamera(title);
    this.syncBalls(balls);
    for (const ball of balls) {
      const model = this.ballModels.get(ball.number);
      const dropping = ball.status === 'dropping';
      model.ball.visible = ball.status !== 'pocketed';
      model.shadow.visible = ball.status === 'live';
      if (!model.ball.visible) continue;
      const progress = dropping ? clamp(ball.drop, 0, 1) : 0;
      const x = dropping ? ball.x + (ball.pocket.x - ball.x) * progress : ball.x;
      const z = dropping ? ball.z + (ball.pocket.z - ball.z) * progress : ball.z;
      model.ball.position.set(x, ballY - progress ** 1.7 * 0.42, z);
      model.ball.scale.setScalar(1 - progress * 0.55);
      if (!model.rotationReady) {
        model.ball.rotation.set(Math.PI / 2, 0, ball.number * 0.49);
        model.rollX = ball.rollX;
        model.rollZ = ball.rollZ;
        model.rotationReady = true;
      }
      this.dot.quaternion.identity();
      this.dot.rotation.set(ball.rollX - model.rollX, 0, ball.rollZ - model.rollZ);
      model.ball.quaternion.premultiply(this.dot.quaternion);
      model.rollX = ball.rollX;
      model.rollZ = ball.rollZ;
      model.shadow.position.set(x + 0.043, surface + 0.011, z - 0.025);
    }
    this.guideGroup.visible = game.ready;
    if (game.ready) {
      if (this.guideAngle !== game.angle || this.guideBall !== game.cue
        || this.guideShots !== game.shots || this.guideDirty) {
        const { cuePath, objectPath, ghost, deflection } = game.guide();
        this.drawDots(this.aimDots, cuePath, 1);
        this.drawDots(this.objectDots, objectPath, 0.88);
        this.drawDots(this.deflectionDots, deflection ?? [], 0.76);
        this.ghost.visible = Boolean(ghost);
        if (ghost) this.ghost.position.set(ghost.x, ballY + 0.015, ghost.z);
        this.guideAngle = game.angle;
        this.guideBall = game.cue;
        this.guideShots = game.shots;
        this.guideDirty = false;
      }
    } else {
      this.guideDirty = true;
    }
    this.stick.visible = title || game.ready || Boolean(game.pending);
    if (this.stick.visible) {
      const cue = title ? balls[0] : game.cue;
      const angle = title ? Math.sin(this.time * 0.83) * 0.055 + 0.14 : game.angle;
      const pull = game.pending ? game.power * (Math.max(0, game.pending.time) / 0.095) ** 1.6 : game.power;
      const gap = TABLE.radius + (game.pending ? 0.018 : 0.115) + pull * 0.7;
      this.stick.position.set(cue.x - Math.cos(angle) * gap, ballY + 0.017, cue.z - Math.sin(angle) * gap);
      this.stick.rotation.set(0.115, Math.PI / 2 - angle, 0, 'YXZ');
    }
    this.updateEffects(dt);
    this.webgl.render(this.scene, this.camera);
  }

  pointAt(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    this.pointer.set((clientX - rect.left) / rect.width * 2 - 1, 1 - (clientY - rect.top) / rect.height * 2);
    this.ray.setFromCamera(this.pointer, this.camera);
    return this.ray.ray.intersectPlane(this.aimPlane, this.aimPoint);
  }

  effect(event) {
    if (event.type === 'strike') this.shake = event.strength * 0.065;
    if (!['pocket', 'scratch', 'respot'].includes(event.type)) return;
    const T = this.THREE;
    const element = document.createElement('span');
    element.className = 'table-popup';
    element.textContent = event.type === 'scratch' ? 'Scratch' : event.type === 'respot' ? 'Bank required' : event.points ? '+' + event.points : 'Early 8';
    this.popups.append(element);
    const positions = new Float32Array(30);
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.BufferAttribute(positions, 3));
    const particles = new T.Points(geometry, new T.PointsMaterial({
      color: event.type === 'pocket' ? PALETTE.guide : '#e9997e', transparent: true, size: 0.063,
      opacity: this.reducedMotion ? 0 : 1, depthWrite: false,
    }));
    particles.frustumCulled = false;
    this.scene.add(particles);
    this.effects.push({ element, particles, time: 0, x: event.x, z: event.z });
  }

  clearEffects() {
    for (const effect of this.effects) this.removeEffect(effect);
    this.effects.length = 0;
    this.shake = 0;
  }

  removeEffect({ element, particles }) {
    element.remove();
    this.scene.remove(particles);
    particles.geometry.dispose();
    particles.material.dispose();
  }

  updateEffects(dt) {
    const T = this.THREE;
    for (const effect of this.effects) {
      effect.time += dt;
      const time = effect.time;
      if (time > 1.4) {
        this.removeEffect(effect);
        continue;
      }
      const { particles, element, x, z } = effect;
      const point = new T.Vector3(x, 0.48 + (this.reducedMotion ? 0 : time * 0.29), z).project(this.camera);
      element.style.left = clamp((point.x + 1) * 50, 12, 88) + '%';
      element.style.top = clamp((1 - point.y) * 50, 8, 88) + '%';
      element.style.opacity = String(Math.min(1, (1.4 - time) * 2.6));
      const positions = particles.geometry.attributes.position;
      for (let i = 0; i < positions.count; i += 1) {
        const angle = i * 2.4;
        positions.setXYZ(i, x + Math.cos(angle) * time * (0.4 + i * 0.08),
          0.15 + Math.max(0, time * (1.1 + i * 0.06) - time * time * 1.7),
          z + Math.sin(angle) * time * (0.45 + i * 0.055));
      }
      positions.needsUpdate = true;
      particles.material.opacity = this.reducedMotion ? 0 : Math.max(0, 1 - time * 1.56);
    }
    this.effects = this.effects.filter((effect) => effect.time <= 1.4);
  }
}

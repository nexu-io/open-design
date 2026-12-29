import * as THREE from '../vendor/three.module.min.js';
import { LEVELS, PALETTES } from './config.js';

const TAU = Math.PI * 2;
const UP = new THREE.Vector3(0, 1, 0);
const CAMERA_OFFSET = new THREE.Vector3(8, 8.3, 12);
const PARTICLE_COUNT = 96;

function roundedBox(width, height, depth, radius) {
  const x = -width / 2;
  const y = -height / 2;
  const shape = new THREE.Shape();
  shape.moveTo(x + radius, y);
  shape.lineTo(-x - radius, y);
  shape.quadraticCurveTo(-x, y, -x, y + radius);
  shape.lineTo(-x, -y - radius);
  shape.quadraticCurveTo(-x, -y, -x - radius, -y);
  shape.lineTo(x + radius, -y);
  shape.quadraticCurveTo(x, -y, x, -y - radius);
  shape.lineTo(x, y + radius);
  shape.quadraticCurveTo(x, y, x + radius, y);
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: depth - radius * .7, bevelEnabled: true, bevelSize: radius * .35,
    bevelThickness: radius * .35, bevelSegments: 3, curveSegments: 6,
  });
  geometry.translate(0, 0, -(depth - radius * .7) / 2);
  geometry.computeVertexNormals();
  return geometry;
}

function enamel(color, roughness = .31, metalness = .16) {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness });
}

function part(parent, geometry, surface, x = 0, y = 0, z = 0) {
  const mesh = new THREE.Mesh(geometry, surface);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

function horizontalRing(parent, radius, width, surface, y) {
  const ring = part(parent, new THREE.RingGeometry(radius - width, radius, 48), surface, 0, y);
  ring.rotation.x = -Math.PI / 2;
  return ring;
}

function makeRobot() {
  const robot = new THREE.Group();
  const ivory = enamel(0xffedc6, .24);
  const orange = enamel(0xff8347, .25);
  const visor = enamel(0x183b51, .18, .27);
  const highlight = new THREE.MeshBasicMaterial({ color: 0xa4ffe9 });
  const gold = enamel(0xffba52);
  const sphere = new THREE.SphereGeometry(1, 24, 16);

  part(robot, roundedBox(.66, .54, .53, .15), orange, 0, .36);
  part(robot, roundedBox(.43, .22, .06, .075), ivory, 0, .37, .279);
  part(robot, roundedBox(.78, .59, .63, .17), ivory, 0, .79);
  part(robot, roundedBox(.61, .33, .09, .115), visor, 0, .78, .322);
  for (const x of [-1, 1]) {
    part(robot, sphere, highlight, x * .135, .795, .371).scale.set(.042, .059, .013);
    part(robot, sphere, orange, x * .395, .79, -.012).scale.set(.077, .13, .12);
    part(robot, roundedBox(.23, .2, .33, .06), visor, x * .19, .11, .025);
    part(robot, roundedBox(.202, .08, .28, .035), gold, x * .19, .055, .053);
  }
  part(robot, new THREE.CylinderGeometry(.023, .03, .16, 12), visor, .18, 1.13);
  part(robot, sphere, gold, .18, 1.22).scale.setScalar(.071);
  return robot;
}

function makeShadow() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const context = canvas.getContext('2d');
  const fade = context.createRadialGradient(32, 32, 3, 32, 32, 31);
  fade.addColorStop(0, 'rgba(12, 43, 62, .75)');
  fade.addColorStop(1, 'rgba(12, 43, 62, 0)');
  context.fillStyle = fade;
  context.fillRect(0, 0, 64, 64);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return new THREE.Mesh(new THREE.PlaneGeometry(1.2, 1.2), new THREE.MeshBasicMaterial({
    map: texture, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2,
  }));
}

export class JumpRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xa0dfea);
    this.camera = new THREE.OrthographicCamera(-4, 4, 8, -8, .1, 160);
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'low-power' });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.2;

    this.scene.add(new THREE.HemisphereLight(0xe5f9ff, 0x777b9d, 2.2));
    const sun = new THREE.DirectionalLight(0xffecd2, 3.1);
    sun.position.set(-4, 9, 5);
    this.scene.add(sun);
    const rim = new THREE.DirectionalLight(0x92eeff, 1.6);
    rim.position.set(4, 4, -5);
    this.scene.add(rim);
    new THREE.TextureLoader().load('./assets/bg.jpg', texture => {
      texture.colorSpace = THREE.SRGBColorSpace;
      this.scene.background = texture;
      this.fitBackground();
    });

    this.course = new THREE.Group();
    this.robot = makeRobot();
    this.shadow = makeShadow();
    this.shadow.rotation.x = -Math.PI / 2;
    this.chargeRing = horizontalRing(this.scene, .85, .035, new THREE.MeshBasicMaterial({
      color: 0x8effe5, transparent: true, depthWrite: false,
    }), 0);
    this.scene.add(this.course, this.shadow, this.robot);

    this.particles = [];
    this.sparkMesh = new THREE.InstancedMesh(
      new THREE.OctahedronGeometry(1, 0), new THREE.MeshBasicMaterial(), PARTICLE_COUNT,
    );
    this.sparkMesh.count = 0;
    this.sparkMesh.frustumCulled = false;
    this.scene.add(this.sparkMesh);
    this.sparkDummy = new THREE.Object3D();
    this.sparkColor = new THREE.Color();
    this.projected = new THREE.Vector3();
    this.focus = new THREE.Vector3();
    this.goal = new THREE.Vector3();
    this.time = this.shake = this.impact = this.trail = 0;
    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.resize();
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);
  }

  resize() {
    const { clientWidth, clientHeight } = this.canvas;
    if (!clientWidth || !clientHeight) return;
    this.width = clientWidth;
    this.height = clientHeight;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.75));
    this.renderer.setSize(clientWidth, clientHeight, false);
    const width = this.width / this.height > .67 ? 10.3 : 8.9;
    const height = width * this.height / this.width;
    Object.assign(this.camera, { left: -width / 2, right: width / 2, top: height / 2, bottom: -height / 2 });
    this.camera.updateProjectionMatrix();
    this.fitBackground();
  }

  fitBackground() {
    const texture = this.scene.background;
    if (!texture.isTexture || !this.width || !this.height) return;
    const ratio = (this.width / this.height) / (texture.image.width / texture.image.height);
    texture.repeat.set(Math.min(1, ratio), Math.min(1, 1 / ratio));
    texture.offset.set((1 - texture.repeat.x) / 2, (1 - texture.repeat.y) / 2);
    texture.updateMatrix();
  }

  rebuild(game) {
    const resources = new Set();
    this.course.traverse(node => {
      if (node.isMesh) {
        resources.add(node.geometry);
        resources.add(node.material);
      }
    });
    this.course.clear();
    resources.forEach(resource => resource.dispose());
    this.pads = game.pads;
    this.particles.length = 0;
    this.shake = this.impact = this.trail = 0;
    this.snapCamera = true;
    const colors = PALETTES[LEVELS[game.level].palette];
    const base = enamel(colors.enamel);
    const dark = enamel(colors.metal, .42);
    const ceramic = enamel(colors.light, .23, .06);
    const gold = enamel(0xffab52, .26);
    const ring = new THREE.MeshBasicMaterial({ color: colors.enamel, transparent: true, opacity: .47 });
    const glow = new THREE.MeshBasicMaterial({ color: colors.glow });
    const pale = new THREE.MeshBasicMaterial({ color: 0xfbfff3 });
    const bodyGeo = roundedBox(.91, .91, 1, .09);
    const lipGeo = roundedBox(.98, .98, .17, .12);
    const baseGeo = roundedBox(.77, .77, .15, .11);
    const scoreDot = new THREE.SphereGeometry(.048, 12, 8);
    const precision = LEVELS[game.level].precision;

    this.platforms = game.pads.map((pad, index) => {
      const platform = new THREE.Group();
      platform.position.set(pad.x, pad.y, pad.z);
      platform.scale.set(pad.size, 1, pad.size);
      this.course.add(platform);
      const height = .92 + ((index * 7 + game.level) % 5) * .135;
      const finish = index === game.pads.length - 1;
      const body = part(platform, bodyGeo, base, 0, -.22 - height / 2);
      body.rotation.x = -Math.PI / 2;
      body.scale.z = height;
      part(platform, baseGeo, dark, 0, -.265 - height).rotation.x = -Math.PI / 2;
      part(platform, lipGeo, finish ? gold : base, 0, -.22).rotation.x = -Math.PI / 2;
      part(platform, lipGeo, ceramic, 0, -.105).rotation.x = -Math.PI / 2;
      horizontalRing(platform, .365, .009, ring, .005);
      horizontalRing(platform, .245, .016, ring, .006);
      horizontalRing(platform, precision / 2, .014, finish ? gold : base, .007);
      horizontalRing(platform, .044, .043, finish ? gold : base, .008);
      for (const corner of [-1, 1]) {
        part(platform, scoreDot, pale, corner * .355, -.21, .505).scale.set(.48, .8, 1);
        part(platform, scoreDot, pale, .505, -.21, corner * .355).scale.set(1, .8, .48);
      }
      const signal = new THREE.Group();
      for (let corner = 0; corner < 4; corner++) {
        const angle = Math.PI / 4 + corner * Math.PI / 2;
        part(signal, scoreDot, glow, Math.cos(angle) * .61, .125, Math.sin(angle) * .61).scale.set(.72, 1, .72);
      }
      platform.add(signal);
      return { platform, signal };
    });
  }

  burst(event, count, color, speed) {
    for (let i = 0; i < count && this.particles.length < PARTICLE_COUNT; i++) {
      const angle = Math.random() * TAU;
      const velocity = (.35 + Math.random() * .65) * speed;
      const life = .28 + Math.random() * .42;
      this.particles.push({
        x: event.x, y: event.y + .075, z: event.z,
        dx: Math.cos(angle) * velocity, dz: Math.sin(angle) * velocity,
        dy: .4 + Math.random() * velocity, life, maxLife: life,
        scale: .035 + Math.random() * .065, color, angle,
      });
    }
  }

  effect(event) {
    if (event.type === 'launch') this.burst(event, 10, 0xc9fff0, 1.9);
    if (event.type === 'land') {
      this.impact = 1;
      this.shake = event.perfect ? .17 : .065;
      this.burst(event, event.perfect ? 30 : 13, event.perfect ? 0xffba52 : 0xd1fff5, event.perfect ? 3.7 : 2.35);
      if (event.perfect) this.burst(event, 10, 0x84ffe6, 2.5);
    }
    if (event.type === 'miss') this.burst(event, 7, 0xacefea, 1.1);
  }

  updateParticles(dt) {
    this.particles = this.particles.filter(spark => spark.life > dt);
    for (const [index, spark] of this.particles.entries()) {
      spark.life -= dt;
      spark.x += spark.dx * dt;
      spark.y += spark.dy * dt;
      spark.z += spark.dz * dt;
      spark.dy -= dt * 5;
      this.sparkDummy.position.set(spark.x, spark.y, spark.z);
      this.sparkDummy.scale.setScalar(spark.scale * Math.sqrt(spark.life / spark.maxLife));
      this.sparkDummy.rotation.set(spark.angle + spark.life * 5, spark.life * 9, 0);
      this.sparkDummy.updateMatrix();
      this.sparkMesh.setMatrixAt(index, this.sparkDummy.matrix);
      this.sparkMesh.setColorAt(index, this.sparkColor.setHex(spark.color));
    }
    this.sparkMesh.count = this.particles.length;
    this.sparkMesh.instanceMatrix.needsUpdate = true;
    if (this.sparkMesh.instanceColor) this.sparkMesh.instanceColor.needsUpdate = true;
  }

  frame(game, dt) {
    if (this.pads !== game.pads) this.rebuild(game);
    const timeStep = game.phase === 'paused' ? 0 : dt;
    this.time += timeStep;
    this.impact = Math.max(0, this.impact - timeStep * 5);
    this.shake = Math.max(0, this.shake - timeStep * .8);

    const { x, y, z, yaw } = game.player;
    const title = game.phase === 'title';
    const current = game.pads[game.index];
    const next = game.pads[game.index + 1] ?? current;
    const squeeze = game.motion === 'charging' ? .32 * game.power : .26 * this.impact;
    const bob = title && !this.reducedMotion ? .08 + Math.sin(this.time * 3.2) * .065 : 0;
    this.robot.position.set(x, y + bob, z);
    this.robot.scale.set(1 + squeeze * .36, 1 - squeeze, 1 + squeeze * .36);
    this.robot.rotation.y = title ? .4 + .18 * Math.sin(this.time * 1.5) : .25 + Math.sin(yaw) * .57;
    this.robot.rotation.z = game.motion === 'falling' ? game.fall.time * 4 : 0;
    this.robot.visible = game.phase !== 'gameover';
    this.chargeRing.visible = game.motion === 'charging';
    if (this.chargeRing.visible) {
      this.chargeRing.position.set(x, y + .02, z);
      this.chargeRing.scale.setScalar(1 - game.power * .43);
      this.chargeRing.material.opacity = .28 + game.power * .68;
    }

    const foot = [current, next].find(pad => Math.max(Math.abs(x - pad.x), Math.abs(z - pad.z)) < pad.size / 2 - .18);
    this.shadow.visible = Boolean(foot) && this.robot.visible;
    if (foot) {
      const altitude = Math.max(0, y - foot.y);
      this.shadow.position.set(x, foot.y + .015, z);
      this.shadow.scale.setScalar(1 + altitude * .23);
      this.shadow.material.opacity = 1 / (1 + altitude * 1.9);
    }

    for (const [index, { platform, signal }] of this.platforms.entries()) {
      platform.visible = index >= game.index - 1 && index <= game.index + (title ? 3 : 2);
      signal.visible = index === game.index + 1;
      signal.position.y = this.reducedMotion ? 0 : Math.sin(this.time * 4.5) * .075;
    }
    if (game.motion === 'airborne' && (this.trail += timeStep) > .035) {
      this.trail = 0;
      this.burst(game.player, 2, 0xc0fff4, .48);
    }
    this.updateParticles(timeStep);

    const shift = title ? .5 : .48;
    this.goal.set(
      THREE.MathUtils.lerp(current.x, next.x, shift),
      THREE.MathUtils.lerp(current.y, next.y, shift) + (title ? .84 : .35),
      THREE.MathUtils.lerp(current.z, next.z, shift),
    );
    this.focus.lerp(this.goal, this.snapCamera ? 1 : 1 - Math.exp(-7 * timeStep));
    this.snapCamera = false;
    this.camera.position.copy(this.focus).add(CAMERA_OFFSET);
    if (!this.reducedMotion) this.camera.position.addScaledVector(UP, this.shake * Math.sin(this.time * 93));
    this.camera.lookAt(this.focus);
    this.renderer.render(this.scene, this.camera);
  }

  screenPoint(x, y, z) {
    const point = this.projected.set(x, y, z).project(this.camera);
    return { x: (point.x + 1) * this.width / 2, y: (1 - point.y) * this.height / 2 };
  }
}

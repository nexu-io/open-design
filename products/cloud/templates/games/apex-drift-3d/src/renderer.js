import * as THREE from '../vendor/three.module.min.js';
import { makeCar } from './car.js';
import { createEffects } from './effects.js';
import { makeTrackView } from './track-view.js';
import { mesh, radialTexture } from './scene-utils.js';

const BASE_FOV = 47;
const UP = new THREE.Vector3(0, 1, 0);

function makeSky(scene, map) {
  // Mirror the artwork around the rear of the dome so the panorama has no hard seam.
  const sky = mesh(scene, new THREE.SphereGeometry(470, 28, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      artwork: { value: map },
      tint: { value: new THREE.Color() },
      horizon: { value: new THREE.Color() },
      saturation: { value: 1 },
      exposure: { value: 1 },
    },
    vertexShader: `
      varying vec3 direction;
      void main() {
        direction = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec3 direction;
      uniform sampler2D artwork;
      uniform vec3 tint;
      uniform vec3 horizon;
      uniform float saturation;
      uniform float exposure;
      void main() {
        vec3 d = normalize(direction);
        float angle = atan(d.x, -d.z);
        float u = abs(fract(angle * (3.0 / 6.2831853) + 0.30) * 2.0 - 1.0);
        float elevation = asin(d.y);
        float v = clamp(0.075 + elevation * 1.54, 0.0, 1.0);
        vec3 paint = texture2D(artwork, vec2(u, v)).rgb;
        float light = dot(paint, vec3(0.2126, 0.7152, 0.0722));
        paint = mix(vec3(light), paint, saturation) * tint * exposure;
        gl_FragColor = vec4(mix(horizon, paint, smoothstep(-0.25, 0.012, elevation)), 1.0);
        #include <colorspace_fragment>
      }
    `,
  }));
  sky.renderOrder = -10;
  sky.frustumCulled = false;
  sky.visible = false;
  return sky;
}

function disposeWorld(scene, world) {
  scene.remove(world);
  const geometries = new Set();
  const materials = new Set();
  world.traverse(item => {
    if (item.geometry) geometries.add(item.geometry);
    if (item.material) materials.add(item.material);
    if (item.isInstancedMesh) item.dispose();
  });
  geometries.forEach(item => item.dispose());
  materials.forEach(item => item.dispose());
}

export function createRenderer(canvas) {
  const renderer = new THREE.WebGLRenderer({
    canvas, antialias: true, alpha: false, powerPreference: 'high-performance',
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.03;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(BASE_FOV, 1, 0.15, 520);
  const ambient = new THREE.HemisphereLight('#ffc9a9', '#a268ce', 2.0);
  const sun = new THREE.DirectionalLight('#ffd4a9', 2.65);
  const rim = new THREE.DirectionalLight('#c3afff', 1.2);
  sun.position.set(-44, 24, -38);
  rim.position.set(30, 15, 21);
  scene.add(ambient, sun, rim);

  const loader = new THREE.TextureLoader();
  const road = loader.load(new URL('../assets/road-tex.jpg', import.meta.url).href);
  road.wrapT = THREE.RepeatWrapping;
  road.colorSpace = THREE.SRGBColorSpace;
  road.anisotropy = Math.min(16, renderer.capabilities.getMaxAnisotropy());
  const skyMap = loader.load(new URL('../assets/sky-tex.jpg', import.meta.url).href, () => {
    sky.visible = true;
  });
  skyMap.colorSpace = THREE.SRGBColorSpace;
  const sky = makeSky(scene, skyMap);
  const glow = radialTexture([[0, '#ffffff'], [0.32, '#ffffffbd'], [0.68, '#ffffff51'], [1, '#ffffff00']]);
  const car = makeCar(scene, glow);
  const effects = createEffects(scene);
  const look = new THREE.Vector3();
  const position = new THREE.Vector3();
  const focus = new THREE.Vector3();
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let world;
  let updateTrack;
  let currentTrack;
  let lastRun;
  let crashTime = 0;
  let elapsed = 0;
  let bank = 0;
  let previousBoost = 0;
  let kick = 0;
  let sizeKey = '';

  function setupTrack(track) {
    if (world) disposeWorld(scene, world);
    currentTrack = track;
    const { level } = track;
    const night = level.scenery === 'ridge';
    scene.fog = new THREE.FogExp2(level.fog, night ? 0.011 : 0.0085);
    scene.background = new THREE.Color(level.fog);
    sky.material.uniforms.tint.value.set(level.skyTint);
    sky.material.uniforms.horizon.value.set(level.fog);
    sky.material.uniforms.saturation.value = level.skySaturation;
    sky.material.uniforms.exposure.value = level.skyExposure;
    ambient.color.set(level.sun);
    ambient.groundColor.set(level.fill);
    ambient.intensity = night ? 1.48 : 2.0;
    sun.color.set(level.sun);
    sun.intensity = night ? 1.38 : 2.65;
    rim.color.set(level.fill);
    car.underglow.material.color.set(night ? level.rail : '#55ceff');
    world = new THREE.Group();
    scene.add(world);
    updateTrack = makeTrackView(world, track, road, glow);
  }

  function draw(game, dt) {
    const run = game.getRun();
    const state = game.getState();
    if (run.track !== currentTrack) setupTrack(run.track);
    if (run !== lastRun) {
      effects.reset();
      crashTime = bank = previousBoost = kick = 0;
      for (const wheel of car.wheels) wheel.rotation.x = 0;
    }
    const motion = !reducedMotion.matches;
    const rect = canvas.getBoundingClientRect();
    const ratio = Math.min(window.devicePixelRatio || 1, 1.65);
    const nextSize = [rect.width, rect.height, ratio].join(':');
    if (sizeKey !== nextSize) {
      sizeKey = nextSize;
      renderer.setPixelRatio(ratio);
      renderer.setSize(Math.max(1, rect.width), Math.max(1, rect.height), false);
      camera.aspect = Math.max(1, rect.width) / Math.max(1, rect.height);
      camera.updateProjectionMatrix();
    }
    if (state === 'gameover') crashTime = Math.min(1.1, crashTime + dt);
    if (state !== 'paused') elapsed += dt;
    if (state === 'playing') {
      kick = run.boost > previousBoost ? 1 : kick * Math.exp(-dt * 2.65);
    }
    previousBoost = run.boost;

    const title = state === 'title';
    const distance = run.distance;
    const slide = 1 - Math.exp(-crashTime * 5);
    const point = run.track.sample(distance + slide * 4, run.offset + run.crashSide * slide * 0.94);
    const hop = 0.58 * Math.sin(Math.PI * slide);
    car.car.position.set(point.x, point.y + hop, point.z);
    car.car.rotation.set(0, -point.heading - run.slip + (title ? -0.48 : 0) + slide * run.crashSide * 2.7, 0);
    car.shell.rotation.z = -run.slip * 0.19 + run.crashSide * hop * 0.52;
    car.shell.rotation.x = hop * 0.17 - run.boost * 0.036;
    car.shadow.visible = car.underglow.visible = !crashTime;
    car.shadow.position.set(point.x, point.y + 0.055, point.z);
    car.shadow.quaternion.setFromAxisAngle(UP, car.car.rotation.y);
    car.shadow.rotateX(-Math.PI / 2);
    car.underglow.quaternion.copy(car.shadow.quaternion);
    car.underglow.position.set(point.x, point.y + 0.071, point.z);
    car.underglow.material.opacity = 0.33 + run.drift * (0.45 + 0.05 * Math.sin(elapsed * 20)) + run.boost * 0.14;
    for (const wheel of car.wheels) {
      if (state === 'playing') wheel.rotation.x -= dt * run.speed / 0.38;
    }
    for (const flame of car.flames) {
      flame.visible = run.boost > 0.02 && (state === 'playing' || state === 'paused');
      flame.scale.set(0.88 + Math.sin(elapsed * 62) * 0.15, 0.9, 0.69 + Math.sin(elapsed * 71) * 0.21 + run.boost * 0.38);
    }

    const heading = run.track.sample(distance + 3.5).heading;
    const follow = title ? 8.8 : 9.6 + (motion ? kick * 1.4 : 0);
    const center = run.track.sample(distance, run.offset * 0.96);
    const pan = title ? 0.43 : -Math.sin(run.slip) * 0.65;
    position.set(
      center.x - Math.sin(heading) * follow + Math.cos(heading) * pan,
      center.y + (title ? 3.04 : 4.6),
      center.z + Math.cos(heading) * follow + Math.sin(heading) * pan,
    );
    const lead = run.track.sample(distance + (title ? 14 : 11), run.offset * 0.72);
    focus.set(lead.x, lead.y + (title ? 0.14 : 0.70), lead.z);
    const blend = lastRun === run ? 1 - Math.exp(-dt * 12) : 1;
    camera.position.lerp(position, blend);
    look.lerp(focus, blend);
    camera.lookAt(look);
    bank = THREE.MathUtils.lerp(bank, motion ? run.slip * 0.104 : 0, blend);
    camera.rotateZ(bank);
    const fov = BASE_FOV + (motion ? kick * 10 : 0);
    if (camera.fov !== fov) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
    sky.position.copy(camera.position);
    lastRun = run;
    car.car.updateMatrixWorld();
    updateTrack(game, elapsed);
    if (state !== 'paused') effects.update(dt, run, car.car, state);
    renderer.render(scene, camera);
  }

  return { draw };
}

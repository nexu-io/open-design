import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const host = document.querySelector('main');
const status = host.querySelector('[role=status]');

function shadow(light, size) {
  light.castShadow = true;
  light.shadow.mapSize.set(1024, 1024);
  if (light.isDirectionalLight) {
    Object.assign(light.shadow.camera, { left: -size, right: size, top: size, bottom: -size });
  }
  light.shadow.camera.near = size * .001;
  light.shadow.camera.far = Math.max(size * 6, light.distance || 0);
  light.shadow.normalBias = size * .0004;
  light.shadow.radius = 3;
  light.shadow.camera.updateProjectionMatrix();
}

async function lighting(renderer, world, gltf, stage, settings, focus, size) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  if (settings.environment) {
    const { HDRLoader } = await import('three/addons/loaders/HDRLoader.js');
    const map = await new HDRLoader().loadAsync('./environment.hdr');
    world.environment = pmrem.fromEquirectangular(map).texture;
    if (settings.worldBackground) {
      map.mapping = THREE.EquirectangularReflectionMapping;
      world.background = map;
    } else {
      map.dispose();
    }
  } else {
    const room = new RoomEnvironment();
    world.environment = pmrem.fromScene(room, 0.04).texture;
    room.dispose();
  }
  pmrem.dispose();
  if (stage?.areas?.length) {
    const { RectAreaLightUniformsLib } = await import('three/addons/lights/RectAreaLightUniformsLib.js');
    RectAreaLightUniformsLib.init();
    for (const panel of stage.areas) {
      const light = new THREE.RectAreaLight(new THREE.Color(...panel.rgb), panel.radiance, panel.width, panel.height);
      light.position.fromArray(panel.position);
      light.quaternion.fromArray(panel.rotation);
      world.add(light);
    }
  }
  let authored = Boolean(stage?.areas?.length), keyLight, receiver;
  gltf.scene.traverse(node => {
    if (node.isMesh) {
      node.castShadow = node.receiveShadow = true;
      if (node.userData.cinematicReceiver) {
        receiver = node;
        node.castShadow = false;
      }
    }
    if (node.isLight) authored = true;
    if ((node.isDirectionalLight || node.isSpotLight) && (!keyLight || node.intensity > keyLight.intensity)) {
      keyLight = node;
    }
  });
  world.environmentIntensity = settings.environment || !authored ? 1 : 0.22;
  if (!authored) {
    keyLight = new THREE.DirectionalLight(0xfff1da, 2);
    keyLight.position.set(-1, 2, 1.5).multiplyScalar(size).add(focus);
    keyLight.target.position.copy(focus);
    world.add(keyLight, keyLight.target);
  }
  if (keyLight) {
    shadow(keyLight, size);
  } else if (receiver && stage?.areas?.length) {
    // A shadow-only pass grounds the subject beneath its primary softbox.
    const source = new THREE.DirectionalLight(0xffffff, 0);
    source.position.fromArray(stage.areas[0].position);
    source.target.position.copy(focus);
    world.add(source, source.target);
    shadow(source, size);
    const catcher = new THREE.Mesh(receiver.geometry, new THREE.ShadowMaterial({
      opacity: .38, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    }));
    catcher.matrixAutoUpdate = false;
    catcher.matrix.copy(receiver.matrixWorld);
    catcher.receiveShadow = true;
    world.add(catcher);
  }
}

async function start() {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.AgXToneMapping;
  const canvas = renderer.domElement;
  canvas.tabIndex = 0;
  canvas.setAttribute('aria-label', '3D scene. Drag to orbit, scroll or pinch to zoom. Press Home to reset the view.');
  host.prepend(canvas);
  const response = await fetch('./settings.json');
  if (!response.ok) throw new Error('Scene settings could not be loaded');
  const settings = await response.json();
  const gltf = await new GLTFLoader().loadAsync('./scene.glb');
  const world = new THREE.Scene();
  world.background = new THREE.Color(0x30302e);
  world.add(gltf.scene);
  gltf.scene.updateMatrixWorld(true);
  const stage = JSON.parse(gltf.scene.userData.cinematicStageJSON ?? "null");
  const bounds = new THREE.Box3().setFromObject(gltf.scene);
  if (bounds.isEmpty()) throw new Error('This model has no mesh bounds');
  const focus = stage ? new THREE.Vector3().fromArray(stage.center) : bounds.getCenter(new THREE.Vector3());
  const size = Math.max(stage?.size ?? bounds.getSize(new THREE.Vector3()).length(), 0.00001);
  await lighting(renderer, world, gltf, stage, settings, focus, size);
  renderer.toneMappingExposure = stage?.exposure ?? 1;

  let authoredCamera;
  gltf.scene.traverse(node => {
    if (node.isCamera && (!authoredCamera || node.userData.cinematicActiveCamera)) authoredCamera = node;
  });
  const camera = authoredCamera?.clone(false) ?? new THREE.PerspectiveCamera(36, 1, size / 1000, size * 200);
  const target = focus.clone();
  if (authoredCamera) {
    authoredCamera.getWorldPosition(camera.position);
    authoredCamera.getWorldQuaternion(camera.quaternion);
    const forward = authoredCamera.getWorldDirection(new THREE.Vector3());
    const depth = focus.clone().sub(camera.position).dot(forward);
    target.copy(camera.position).addScaledVector(forward, depth > 0 ? depth : size);
  } else {
    const aspect = host.clientWidth / Math.max(1, host.clientHeight);
    const halfFov = Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * Math.min(1, aspect));
    const distance = size * .56 / Math.sin(halfFov);
    camera.position.copy(new THREE.Vector3(1, .55, 1.45).normalize().multiplyScalar(distance).add(focus));
  }
  const controls = new OrbitControls(camera, canvas);
  controls.target.copy(target);
  controls.minDistance = Math.max(camera.near * 2, camera.position.distanceTo(target) * .04);
  controls.maxDistance = Math.max(size * 10, camera.position.distanceTo(target) * 4);
  controls.update();
  controls.saveState();
  const render = () => renderer.render(world, camera);
  function resize() {
    const width = host.clientWidth, height = Math.max(1, host.clientHeight);
    renderer.setSize(width, height, false);
    const aspect = width / height;
    if (camera.isOrthographicCamera) {
      const half = (camera.top - camera.bottom) * aspect / 2;
      camera.left = -half;
      camera.right = half;
    } else {
      camera.aspect = aspect;
    }
    camera.updateProjectionMatrix();
    render();
  }
  new ResizeObserver(resize).observe(host);
  controls.addEventListener('change', render);
  canvas.addEventListener('dblclick', () => controls.reset());
  canvas.addEventListener('keydown', event => {
    if (event.key === 'Home') { event.preventDefault(); controls.reset(); }
  });
  if (gltf.animations.length) {
    const mixer = new THREE.AnimationMixer(gltf.scene);
    mixer.clipAction(gltf.animations[0]).play();
    let previous;
    const tick = now => {
      mixer.update(previous === undefined ? 0 : Math.min((now - previous) / 1000, .1));
      previous = now;
      render();
    };
    const play = () => { previous = undefined; renderer.setAnimationLoop(document.hidden ? null : tick); };
    document.addEventListener('visibilitychange', play);
    play();
  }
  resize();
  status.hidden = true;
  canvas.addEventListener('webglcontextlost', () => {
    status.hidden = false;
    status.textContent = 'Graphics were interrupted. Reload the page to reopen the scene.';
  });
}

start().catch(error => {
  console.error(error);
  status.textContent = 'Unable to load the scene. Use a WebGL 2 browser and serve the complete folder over HTTP.';
});

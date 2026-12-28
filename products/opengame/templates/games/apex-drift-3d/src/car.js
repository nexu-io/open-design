import * as THREE from '../vendor/three.module.min.js';
import { box, geometryFrom, mesh, radialTexture, standard } from './scene-utils.js';

function loft(parent, material, sections) {
  const vertices = [];
  const indices = [];
  const ring = 8;
  for (const [z, width, floor, shoulder, top] of sections) {
    vertices.push(-width * 0.86, floor, z, width * 0.86, floor, z,
      width, floor + 0.12, z, width, shoulder, z, width * 0.78, top, z,
      -width * 0.78, top, z, -width, shoulder, z, -width, floor + 0.12, z);
  }
  for (let layer = 0; layer < sections.length - 1; layer += 1) {
    for (let side = 0; side < ring; side += 1) {
      const a = layer * ring + side;
      const b = layer * ring + (side + 1) % ring;
      indices.push(a, b, a + ring, b, b + ring, a + ring);
    }
  }
  for (let side = 1; side < ring - 1; side += 1) {
    const last = (sections.length - 1) * ring;
    indices.push(0, side + 1, side, last, last + side, last + side + 1);
  }
  const geometry = geometryFrom(vertices, indices);
  return mesh(parent, geometry, material);
}

export function makeCar(scene, glowMap) {
  const car = new THREE.Group();
  const shell = new THREE.Group();
  car.add(shell);
  scene.add(car);
  const paint = new THREE.MeshPhysicalMaterial({
    color: '#ff7734', roughness: 0.28, metalness: 0.55,
    clearcoat: 1, clearcoatRoughness: 0.16, envMapIntensity: 0.68,
  });
  const trim = standard('#272036', 0.64);
  const rubber = standard('#211e2a');
  const glass = standard('#282c4b', 0.18, 0.65);
  glass.envMapIntensity = 0.65;
  const rim = standard('#c6a7a1', 0.38, 0.55);
  const red = new THREE.MeshBasicMaterial({ color: '#ff4b54' });
  const hot = new THREE.MeshBasicMaterial({ color: '#ff9a76' });
  const pale = new THREE.MeshBasicMaterial({ color: '#e1fbff', toneMapped: false });
  const lightHalo = new THREE.SpriteMaterial({
    map: glowMap, color: '#ff264b', opacity: 0.62, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  loft(shell, paint, [
    [-2.03, 0.82, 0.29, 0.52, 0.57], [-1.36, 0.99, 0.28, 0.66, 0.72],
    [-0.32, 1.01, 0.26, 0.71, 0.75], [0.96, 1.03, 0.28, 0.71, 0.76],
    [1.69, 0.99, 0.27, 0.65, 0.72], [1.95, 0.86, 0.31, 0.57, 0.63],
  ]);
  loft(shell, glass, [
    [-1.02, 0.74, 0.60, 0.68, 0.73], [-0.38, 0.66, 0.66, 1.03, 1.19],
    [0.25, 0.66, 0.66, 1.03, 1.17], [1.06, 0.79, 0.58, 0.70, 0.75],
  ]);
  loft(shell, paint, [[-0.40, 0.53, 1.15, 1.18, 1.21], [0.26, 0.52, 1.13, 1.16, 1.19]]);
  for (const side of [-1, 1]) {
    const pillar = box(shell, paint, 0.055, 0.08, 0.85, side * 0.61, 0.94, 0.66);
    pillar.rotation.x = 0.50;
    box(shell, trim, 0.16, 0.11, 2.58, side * 0.96, 0.34, 0.02);
    box(shell, paint, 0.28, 0.14, 0.31, side * 0.90, 0.86, -0.47);
  }
  box(shell, trim, 1.69, 0.21, 0.12, 0, 0.52, 1.91);
  box(shell, trim, 1.76, 0.20, 0.33, 0, 0.29, 1.78);
  box(shell, trim, 1.67, 0.12, 0.29, 0, 0.25, -1.94);
  box(shell, trim, 2.15, 0.09, 0.41, 0, 0.94, 1.56).rotation.x = -0.10;
  box(shell, paint, 2.23, 0.028, 0.08, 0, 0.99, 1.70);
  for (const side of [-1, 1]) {
    box(shell, trim, 0.047, 0.23, 0.47, side * 1.11, 0.95, 1.56);
    box(shell, trim, 0.25, 0.045, 0.42, side * 0.44, 0.755, 1.19).rotation.x = -0.10;
    const intake = box(shell, trim, 0.05, 0.19, 0.56, side * 1.0, 0.54, 0.61);
    intake.rotation.y = side * -0.09;
  }
  for (const x of [-0.48, -0.24, 0, 0.24, 0.48]) box(shell, trim, 0.055, 0.16, 0.34, x, 0.24, 1.91);
  box(shell, pale, 0.34, 0.11, 0.033, 0, 0.48, 1.985);
  box(shell, trim, 0.19, 0.028, 0.015, 0, 0.48, 2.006);
  const flames = [];
  for (const side of [-1, 1]) {
    box(shell, trim, 0.11, 0.29, 0.19, side * 0.68, 0.81, 1.56);
    box(shell, red, 0.53, 0.10, 0.05, side * 0.57, 0.57, 1.987);
    box(shell, hot, 0.48, 0.026, 0.012, side * 0.57, 0.59, 2.016);
    box(shell, pale, 0.45, 0.044, 0.051, side * 0.55, 0.525, -2.028).rotation.z = -side * 0.08;
    const halo = new THREE.Sprite(lightHalo);
    halo.position.set(side * 0.57, 0.58, 2.045);
    halo.scale.set(1.08, 0.42, 1);
    shell.add(halo);
    const exhaust = mesh(shell, new THREE.CylinderGeometry(0.088, 0.098, 0.17, 8), rim, side * 0.63, 0.29, 1.95);
    exhaust.rotation.x = Math.PI / 2;
    const flame = new THREE.Group();
    flame.position.set(side * 0.63, 0.29, 2.04);
    shell.add(flame);
    mesh(flame, new THREE.ConeGeometry(0.17, 1.7, 7),
      new THREE.MeshBasicMaterial({ color: '#ff7f29', transparent: true, opacity: 0.49, depthWrite: false, toneMapped: false }), 0, 0, 0.85).rotation.x = Math.PI / 2;
    mesh(flame, new THREE.ConeGeometry(0.109, 1.27, 6),
      new THREE.MeshBasicMaterial({ color: '#23ddff', toneMapped: false }), 0, 0, 0.63).rotation.x = Math.PI / 2;
    flames.push(flame);
  }

  const wheels = [];
  for (const x of [-0.96, 0.96]) {
    for (const z of [-1.24, 1.27]) {
      const wheel = new THREE.Group();
      wheel.position.set(x, 0.38, z);
      shell.add(wheel);
      const tire = mesh(wheel, new THREE.CylinderGeometry(0.38, 0.38, 0.31, 14), rubber);
      tire.rotation.z = Math.PI / 2;
      const hub = mesh(wheel, new THREE.CylinderGeometry(0.245, 0.245, 0.328, 10), rim);
      hub.rotation.z = Math.PI / 2;
      const inset = mesh(wheel, new THREE.CylinderGeometry(0.177, 0.177, 0.342, 10), trim);
      inset.rotation.z = Math.PI / 2;
      for (let spoke = 0; spoke < 5; spoke += 1) {
        const arm = new THREE.Group();
        arm.rotation.x = spoke * Math.PI * 2 / 5;
        wheel.add(arm);
        box(arm, rim, 0.35, 0.14, 0.045, 0, 0.095, 0);
      }
      wheels.push(wheel);
    }
  }
  const shadowMap = radialTexture([[0, '#100916ee'], [0.52, '#100916b0'], [1, '#10091600']]);
  const shadow = mesh(scene, new THREE.PlaneGeometry(4.7, 6.0),
    new THREE.MeshBasicMaterial({ map: shadowMap, transparent: true, depthWrite: false }));
  shadow.rotation.x = -Math.PI / 2;
  const underglow = mesh(scene, new THREE.PlaneGeometry(4.2, 5.9), new THREE.MeshBasicMaterial({
    map: glowMap, color: '#47ecff', transparent: true, opacity: 0.44,
    blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
  }));
  underglow.renderOrder = 1;
  return { car, shell, wheels, flames, shadow, underglow, reflective: [paint, glass] };
}

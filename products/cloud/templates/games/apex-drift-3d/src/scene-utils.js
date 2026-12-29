import * as THREE from '../vendor/three.module.min.js';

export function randomGenerator(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

export function mesh(parent, geometry, material, x = 0, y = 0, z = 0) {
  const item = new THREE.Mesh(geometry, material);
  item.position.set(x, y, z);
  parent.add(item);
  return item;
}

export function standard(color, roughness = 0.8, metalness = 0) {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness });
}

export function geometryFrom(vertices, indices, colors) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  if (indices) geometry.setIndex(indices);
  if (colors) geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  return geometry;
}

export function strip(parent, track, material, from, to, left, right, height = 0.024, repeat = 1) {
  const count = Math.max(1, Math.ceil((to - from) / 1.6));
  const vertices = [];
  const indices = [];
  const uv = [];
  for (let index = 0; index <= count; index += 1) {
    const distance = THREE.MathUtils.lerp(from, to, index / count);
    for (const offset of [left, right]) {
      const point = track.sample(distance, offset);
      vertices.push(point.x, point.y + height, point.z);
      uv.push(offset === left ? 0 : 1, -distance / repeat);
    }
    if (index < count) {
      const a = index * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const geometry = geometryFrom(vertices, indices);
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return mesh(parent, geometry, material);
}

export function box(parent, material, width, height, depth, x, y, z) {
  return mesh(parent, new THREE.BoxGeometry(width, height, depth), material, x, y, z);
}

export function instanceBatch(parent, geometry, material, items) {
  if (!items.length) return;
  const batch = new THREE.InstancedMesh(geometry, material, items.length);
  const dummy = new THREE.Object3D();
  items.forEach(({ p, scale, yaw = 0, pitch = 0, roll = 0, color }, index) => {
    dummy.position.set(...p);
    dummy.scale.set(...scale);
    dummy.rotation.set(pitch, yaw, roll, 'YXZ');
    dummy.updateMatrix();
    batch.setMatrixAt(index, dummy.matrix);
    if (color) batch.setColorAt(index, new THREE.Color(color));
  });
  parent.add(batch);
}

export function place(track, distance, offset, y, scale, color) {
  const position = track.sample(distance, offset);
  return { p: [position.x, position.y + y, position.z], scale, yaw: -position.heading, color };
}

export function radialTexture(stops) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const context = canvas.getContext('2d');
  const gradient = context.createRadialGradient(32, 32, 0, 32, 32, 31);
  for (const [offset, color] of stops) gradient.addColorStop(offset, color);
  context.fillStyle = gradient;
  context.fillRect(0, 0, 64, 64);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

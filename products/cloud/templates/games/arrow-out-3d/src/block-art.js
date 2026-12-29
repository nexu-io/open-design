import * as THREE from '../vendor/three.module.min.js';
import { DIRECTIONS } from './config.js';

export const AXES = DIRECTIONS.map(({ vector }) => new THREE.Vector3(...vector));
export const BLOCK_SIZE = 0.95;

const FACE_SIZE = 512;
const ATLAS_WIDTH = FACE_SIZE * 4;
const UP = new THREE.Vector3(0, 1, 0);
const FORWARD = new THREE.Vector3(0, 0, 1);

function paintFace(ctx, type) {
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, FACE_SIZE, FACE_SIZE);

  const bevel = ctx.createLinearGradient(40, 30, 470, 490);
  bevel.addColorStop(0, '#c7c7c7');
  bevel.addColorStop(0.45, '#eeeeee');
  bevel.addColorStop(1, '#fff');
  ctx.lineWidth = 5;
  ctx.strokeStyle = bevel;
  ctx.beginPath();
  ctx.roundRect(60, 60, 392, 392, 62);
  ctx.stroke();

  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.lineWidth = 18;
  ctx.strokeStyle = ctx.fillStyle = '#383838';
  ctx.shadowColor = '#ffffffaa';
  ctx.shadowOffsetY = 5;
  ctx.beginPath();
  if (type === 'arrow') {
    ctx.moveTo(256, 120);
    ctx.lineTo(378, 246);
    ctx.lineTo(294, 246);
    ctx.lineTo(294, 376);
    ctx.lineTo(218, 376);
    ctx.lineTo(218, 246);
    ctx.lineTo(134, 246);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else {
    // End-on arrows read as a point coming toward you or a tail going away.
    ctx.arc(256, 256, 91, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    if (type === 'tip') {
      ctx.arc(256, 256, 32, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.moveTo(230, 230);
      ctx.lineTo(282, 282);
      ctx.moveTo(282, 230);
      ctx.lineTo(230, 282);
      ctx.stroke();
    }
  }
}

function faceAtlas(anisotropy) {
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_WIDTH;
  canvas.height = FACE_SIZE;
  const ctx = canvas.getContext('2d');
  ['arrow', 'tip', 'tail'].forEach((type, index) => {
    ctx.save();
    ctx.translate(index * FACE_SIZE, 0);
    paintFace(ctx, type);
    ctx.restore();
  });
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = anisotropy;
  return texture;
}

function roundedBox(arrow) {
  const half = BLOCK_SIZE / 2;
  const radius = 0.135;
  const inner = half - radius;
  const edge = [0, 0.38, 0.71, 1].map(step => inner + step * radius);
  const steps = [...edge.slice().reverse().map(value => -value), ...edge];
  const segments = steps.length - 1;
  const geometry = new THREE.BoxGeometry(BLOCK_SIZE, BLOCK_SIZE, BLOCK_SIZE, segments, segments, segments);
  const { position, normal, uv } = geometry.attributes;
  const point = new THREE.Vector3();
  const core = new THREE.Vector3();
  const roundedNormal = new THREE.Vector3();

  AXES.forEach((face, side) => {
    const dot = arrow.dot(face);
    const up = dot === 0 ? arrow : face.y === 0 ? UP : FORWARD;
    const right = new THREE.Vector3().crossVectors(up, face);
    const tile = dot === 0 ? 0 : dot > 0 ? 1 : 2;
    const sideVertices = steps.length ** 2;

    for (let index = side * sideVertices; index < (side + 1) * sideVertices; index++) {
      point.fromBufferAttribute(position, index);
      for (const axis of ['x', 'y', 'z']) {
        point[axis] = steps[Math.round((point[axis] / BLOCK_SIZE + 0.5) * segments)];
      }
      core.copy(point).clampScalar(-inner, inner);
      roundedNormal.subVectors(point, core).normalize();
      point.copy(core).addScaledVector(roundedNormal, radius);
      position.setXYZ(index, point.x, point.y, point.z);
      normal.setXYZ(index, roundedNormal.x, roundedNormal.y, roundedNormal.z);
      const u = point.dot(right) / BLOCK_SIZE + 0.5;
      const v = point.dot(up) / BLOCK_SIZE + 0.5;
      uv.setXY(index, (tile * FACE_SIZE + 4 + u * (FACE_SIZE - 8)) / ATLAS_WIDTH, v);
    }
  });
  geometry.clearGroups();
  return geometry;
}

export function createBlockArt(anisotropy) {
  const map = faceAtlas(anisotropy);
  return DIRECTIONS.map(({ color }, index) => ({
    geometry: roundedBox(AXES[index]),
    material: new THREE.MeshPhysicalMaterial({
      color, map, roughness: 0.34, metalness: 0,
      clearcoat: 0.64, clearcoatRoughness: 0.24,
    }),
  }));
}

export function softShadow() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  gradient.addColorStop(0, '#43396269');
  gradient.addColorStop(0.46, '#54466e39');
  gradient.addColorStop(1, '#54466e00');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 128, 128);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({
    map, transparent: true, depthWrite: false, toneMapped: false,
  }));
  shadow.rotation.x = -Math.PI / 2;
  return shadow;
}

import type * as THREE from 'three';

// OrbitControls emits change during damping too. Clear the pending frame before
// drawing so that change (or an unfinished camera move) can request the next one.
export function viewportFrames(canvas: HTMLCanvasElement, draw: () => void) {
  let pending: number | null = null;
  let disposed = false;

  function invalidate() {
    if (disposed || document.hidden || pending !== null) return;
    pending = requestAnimationFrame(() => {
      pending = null;
      if (!document.hidden) draw();
    });
  }

  function cancel() {
    if (pending !== null) cancelAnimationFrame(pending);
    pending = null;
  }

  function visibilityChanged() {
    if (document.hidden) cancel();
    else invalidate();
  }

  document.addEventListener('visibilitychange', visibilityChanged);
  canvas.addEventListener('webglcontextrestored', invalidate);
  invalidate();
  return {
    invalidate,
    dispose() {
      disposed = true;
      cancel();
      document.removeEventListener('visibilitychange', visibilityChanged);
      canvas.removeEventListener('webglcontextrestored', invalidate);
    },
  };
}

export function disposeObject3D(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) {
      mesh.geometry.dispose();
    }
    const materials = Array.isArray(mesh.material)
      ? mesh.material
      : mesh.material
        ? [mesh.material]
        : [];
    for (const mat of materials) {
      for (const value of Object.values(mat)) {
        if (value && typeof value === 'object' && 'isTexture' in value) {
          (value as THREE.Texture).dispose();
        }
      }
      mat.dispose();
    }
  });
}

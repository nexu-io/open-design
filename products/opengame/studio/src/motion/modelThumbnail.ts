import { useEffect, useState } from 'react';
import { loadModelPreviewSource } from './modelPreviewSource';

const THUMBNAIL_SIZE = 360;
const MAX_CACHED_THUMBNAILS = 64;
const IDLE_DISPOSE_MS = 1500;

type ThreeModule = typeof import('three');
type WebGLRenderer = import('three').WebGLRenderer;

const thumbnailCache = new Map<string, string | null>();
const inflightRenders = new Map<string, Promise<string | null>>();

let renderQueue: Promise<void> = Promise.resolve();
let sharedRenderer: WebGLRenderer | null = null;
let idleDisposeTimer: number | null = null;

function rememberThumbnail(src: string, value: string | null) {
  if (thumbnailCache.has(src)) thumbnailCache.delete(src);
  thumbnailCache.set(src, value);
  while (thumbnailCache.size > MAX_CACHED_THUMBNAILS) {
    const oldestKey = thumbnailCache.keys().next().value;
    if (oldestKey === undefined) break;
    thumbnailCache.delete(oldestKey);
  }
}

function scheduleIdleDispose() {
  if (typeof window === 'undefined') return;
  if (idleDisposeTimer !== null) window.clearTimeout(idleDisposeTimer);
  idleDisposeTimer = window.setTimeout(() => {
    idleDisposeTimer = null;
    if (!sharedRenderer || inflightRenders.size > 0) return;
    try {
      sharedRenderer.dispose();
      sharedRenderer.forceContextLoss();
    } catch { /* best-effort WebGL cleanup */ }
    sharedRenderer = null;
  }, IDLE_DISPOSE_MS);
}

function getOrCreateRenderer(THREE: ThreeModule): WebGLRenderer | null {
  if (typeof document === 'undefined') return null;
  if (idleDisposeTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(idleDisposeTimer);
    idleDisposeTimer = null;
  }
  if (sharedRenderer) {
    try {
      const ctx = sharedRenderer.getContext();
      if (ctx && !ctx.isContextLost()) return sharedRenderer;
    } catch { /* recreate below */ }
    try { sharedRenderer.dispose(); } catch { /* ignore */ }
    sharedRenderer = null;
  }
  try {
    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
      powerPreference: 'low-power',
    });
    renderer.setPixelRatio(1);
    renderer.setSize(THUMBNAIL_SIZE, THUMBNAIL_SIZE, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.setClearColor(0x000000, 0);
    sharedRenderer = renderer;
    return renderer;
  } catch {
    return null;
  }
}

function disposeObjectTree(root: import('three').Object3D) {
  const released = new Set<unknown>();
  const release = (resource: unknown) => {
    if (!resource || released.has(resource)) return;
    released.add(resource);
    const maybe = resource as { source?: { data?: { close?: () => void } }; dispose?: () => void };
    maybe.source?.data?.close?.();
    maybe.dispose?.();
  };
  root.traverse(obj => {
    const mesh = obj as import('three').Object3D & {
      isInstancedMesh?: boolean;
      geometry?: unknown;
      skeleton?: unknown;
      material?: unknown;
    };
    if (mesh.isInstancedMesh) release(mesh);
    release(mesh.geometry);
    release(mesh.skeleton);
    const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
    for (const mat of mats) {
      if (mat && typeof mat === 'object') {
        for (const val of Object.values(mat as Record<string, unknown>)) {
          if (val && typeof val === 'object' && (val as { isTexture?: boolean }).isTexture) release(val);
        }
      }
      release(mat);
    }
  });
}

async function renderGlbFrame(src: string): Promise<string | null> {
  if (typeof document === 'undefined' || typeof window === 'undefined') return null;
  const controller = new AbortController();
  let objectUrl: string | undefined;
  let root: import('three').Object3D | undefined;
  let mixer: import('three').AnimationMixer | undefined;

  try {
    const [THREE, { GLTFLoader }, source] = await Promise.all([
      import('three'),
      import('three/addons/loaders/GLTFLoader.js'),
      loadModelPreviewSource(src, controller.signal),
    ]);
    objectUrl = source.objectUrl;

    const renderer = getOrCreateRenderer(THREE);
    if (!renderer) return null;

    const manager = new THREE.LoadingManager();
    manager.setURLModifier(url => {
      if (url.startsWith('blob:') || /^data:(?:application|image)\//.test(url)) return url;
      throw new Error('External model resource');
    });
    const loader = new GLTFLoader(manager);
    const gltf = await loader.loadAsync(objectUrl);
    root = gltf.scene;
    if (!root) return null;

    if (gltf.animations && gltf.animations.length > 0) {
      mixer = new THREE.AnimationMixer(root);
      mixer.clipAction(gltf.animations[0]).reset().play();
      mixer.update(0);
    }

    root.updateMatrixWorld(true);
    const bounds = new THREE.Box3().setFromObject(root);
    const sphere = bounds.getBoundingSphere(new THREE.Sphere());
    if (bounds.isEmpty() || !Number.isFinite(sphere.radius) || sphere.radius <= 0) {
      return null;
    }

    const scene = new THREE.Scene();
    scene.add(root);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x8b95a5, 1.95));

    const keyLight = new THREE.DirectionalLight(0xfffaf0, 2.25);
    keyLight.position.set(3.2, 4.8, 4.0);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xdbe8ff, 1.15);
    rimLight.position.set(-3.5, 2.2, -3.0);
    scene.add(rimLight);

    const fillLight = new THREE.DirectionalLight(0xffffff, 0.65);
    fillLight.position.set(-2.5, -1.0, 2.5);
    scene.add(fillLight);

    const camera = new THREE.PerspectiveCamera(36, 1, Math.max(0.001, sphere.radius / 1000), sphere.radius * 200);
    const halfFov = THREE.MathUtils.degToRad(camera.fov / 2);
    const distance = (1.18 * sphere.radius) / Math.sin(halfFov);
    camera.position
      .set(1.05, 0.56, 1.32)
      .normalize()
      .multiplyScalar(distance)
      .add(sphere.center);
    camera.lookAt(sphere.center);
    camera.far = distance + sphere.radius * 120;
    camera.updateProjectionMatrix();

    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    renderer.render(scene, camera);
    const dataUrl = renderer.domElement.toDataURL('image/png');
    return dataUrl && dataUrl.startsWith('data:image/') ? dataUrl : null;
  } catch {
    return null;
  } finally {
    controller.abort();
    if (mixer && root) {
      mixer.stopAllAction();
      mixer.uncacheRoot(root);
    }
    if (root) disposeObjectTree(root);
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    scheduleIdleDispose();
  }
}

export function getCachedModelThumbnail(src?: string): string | null | undefined {
  if (!src) return undefined;
  return thumbnailCache.get(src);
}

/**
 * Render and cache a studio-lit 3/4 static snapshot of a GLB asset using a single
 * serialized offscreen WebGL context that is released automatically when idle.
 */
export function renderModelThumbnail(src: string): Promise<string | null> {
  if (thumbnailCache.has(src)) {
    return Promise.resolve(thumbnailCache.get(src) ?? null);
  }
  const existing = inflightRenders.get(src);
  if (existing) return existing;

  const task = renderQueue
    .then(() => renderGlbFrame(src))
    .then(result => {
      rememberThumbnail(src, result);
      return result;
    })
    .finally(() => {
      inflightRenders.delete(src);
    });

  inflightRenders.set(src, task);
  renderQueue = task.then(() => undefined, () => undefined);
  return task;
}

export function useModelThumbnail(src: string | undefined, enabled: boolean): {
  thumbnailUrl: string | null;
  loading: boolean;
} {
  const cached = getCachedModelThumbnail(src);
  const [resolved, setResolved] = useState<{ src?: string; url: string | null }>(() => ({
    src,
    url: cached ?? null,
  }));

  useEffect(() => {
    if (!src || !enabled) return;
    const hit = getCachedModelThumbnail(src);
    if (hit !== undefined) {
      setResolved({ src, url: hit });
      return;
    }
    let cancelled = false;
    void renderModelThumbnail(src).then(url => {
      if (!cancelled) setResolved({ src, url });
    });
    return () => {
      cancelled = true;
    };
  }, [enabled, src]);

  if (!src) return { thumbnailUrl: null, loading: false };
  if (cached !== undefined) return { thumbnailUrl: cached, loading: false };
  if (resolved.src === src) return { thumbnailUrl: resolved.url, loading: false };
  return { thumbnailUrl: null, loading: enabled };
}

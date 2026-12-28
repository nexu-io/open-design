import React, { useEffect, useRef, useState } from 'react';
import { disposeObject3D, viewportFrames } from '@/utils/viewport3d';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { useAppStore } from '@/store/useAppStore';
import type { Stage3DActor } from '@shared/types';

export type GlbLightingPreset = 'studio' | 'cyber' | 'golden';
export type GlbCameraPreset =
  | 'front'
  | 'back'
  | 'left'
  | 'right'
  | 'top'
  | 'iso'
  | 'low';

export interface Stage3DCameraPose {
  position: [number, number, number];
  target: [number, number, number];
  fov?: number;
}

export interface GlbCameraController {
  getPose: () => {
    position: [number, number, number];
    target: [number, number, number];
    fov: number;
  };
  setPose: (pose: Stage3DCameraPose, animate?: boolean) => void;
  playTransition: (
    from: Stage3DCameraPose,
    to: Stage3DCameraPose,
    durationMs?: number,
  ) => Promise<void>;
  recordTransition: (
    from: Stage3DCameraPose,
    to: Stage3DCameraPose,
    durationMs?: number,
  ) => Promise<{ blob: Blob; mimeType: string } | null>;
}

export interface GlbViewportProps {
  url: string | null;
  lightingPreset?: GlbLightingPreset;
  showGrid?: boolean;
  onCaptureRef?: React.MutableRefObject<(() => Promise<Blob | null>) | null>;
  cameraPresetRef?: React.MutableRefObject<((preset: GlbCameraPreset) => void) | null>;
  onLoadStats?: (stats: { meshes: number; triangles: number }) => void;
  actors?: Stage3DActor[];
  cameraControlRef?: React.MutableRefObject<GlbCameraController | null>;
  height?: number | string;
  compact?: boolean;
  autoFrameOnLoad?: boolean;
}

interface LightingConfig {
  background: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  keyColor: number;
  keyIntensity: number;
  keyPos: [number, number, number];
  fillColor: number;
  fillIntensity: number;
  fillPos: [number, number, number];
  rimColor: number;
  rimIntensity: number;
  rimPos: [number, number, number];
  gridCenter: number;
  gridLines: number;
  exposure: number;
}

const LIGHTING_PRESETS: Record<GlbLightingPreset, LightingConfig> = {
  studio: {
    background: 0x12131a,
    hemiSky: 0xe8ecff,
    hemiGround: 0x262834,
    hemiIntensity: 0.95,
    keyColor: 0xfff8f0,
    keyIntensity: 2.1,
    keyPos: [6, 9, 7],
    fillColor: 0xb8d4ff,
    fillIntensity: 0.95,
    fillPos: [-7, 5, 4],
    rimColor: 0xd8c8ff,
    rimIntensity: 1.05,
    rimPos: [-3, 6, -8],
    gridCenter: 0x3b4058,
    gridLines: 0x222534,
    exposure: 1.1,
  },
  cyber: {
    background: 0x090b16,
    hemiSky: 0x4fd1ff,
    hemiGround: 0x1e0e2b,
    hemiIntensity: 0.75,
    keyColor: 0x22d3ee,
    keyIntensity: 2.4,
    keyPos: [6, 8, 6],
    fillColor: 0xf43f8e,
    fillIntensity: 1.7,
    fillPos: [-7, 4, 3],
    rimColor: 0x8b5cf6,
    rimIntensity: 1.6,
    rimPos: [0, 7, -8],
    gridCenter: 0x1f5f78,
    gridLines: 0x151b2e,
    exposure: 1.18,
  },
  golden: {
    background: 0x161210,
    hemiSky: 0xffe0b2,
    hemiGround: 0x2d221c,
    hemiIntensity: 0.85,
    keyColor: 0xffb347,
    keyIntensity: 2.5,
    keyPos: [8, 6, 5],
    fillColor: 0x7cb0e8,
    fillIntensity: 0.85,
    fillPos: [-6, 5, -3],
    rimColor: 0xff7043,
    rimIntensity: 1.35,
    rimPos: [-4, 4, -7],
    gridCenter: 0x524234,
    gridLines: 0x2a231e,
    exposure: 1.12,
  },
};

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function computeCameraOffset(
  preset: GlbCameraPreset,
  radius: number,
  fovDeg: number,
): THREE.Vector3 {
  const fovRad = THREE.MathUtils.degToRad(fovDeg);
  const fitDist = Math.max(radius / Math.sin(fovRad / 2), 0.5) * 1.18;

  switch (preset) {
    case 'front':
      return new THREE.Vector3(0, radius * 0.12, fitDist);
    case 'back':
      return new THREE.Vector3(0, radius * 0.12, -fitDist);
    case 'left':
      return new THREE.Vector3(-fitDist, radius * 0.12, 0);
    case 'right':
      return new THREE.Vector3(fitDist, radius * 0.12, 0);
    case 'top':
      return new THREE.Vector3(0, fitDist * 1.12, Math.max(fitDist * 0.04, 0.01));
    case 'low':
      return new THREE.Vector3(fitDist * 0.55, -radius * 0.25, fitDist * 0.78);
    case 'iso':
    default:
      return new THREE.Vector3(fitDist * 0.68, fitDist * 0.46, fitDist * 0.68);
  }
}

/**
 * Builds a grounded, stylized studio blocking mannequin pawn facing local +X.
 * Proportions scale from standard 1.72m human height so actors align naturally
 * with meter-scale Sculta 3D architectural sets and over-the-shoulder cameras.
 */
function createActorMannequin(actor: Stage3DActor): THREE.Group {
  const group = new THREE.Group();
  group.name = `stage-actor-${actor.id}`;

  const height = Math.max(0.8, Math.min(2.6, actor.height ?? 1.72));
  const s = height / 1.72;

  let baseColor: THREE.Color;
  try {
    baseColor = new THREE.Color(actor.color || '#22d3ee');
  } catch {
    baseColor = new THREE.Color('#22d3ee');
  }

  const darkTint = baseColor.clone().multiplyScalar(0.36);
  const brightTint = baseColor.clone().lerp(new THREE.Color(0xffffff), 0.35);

  const bodyMat = new THREE.MeshStandardMaterial({
    color: baseColor,
    roughness: 0.4,
    metalness: 0.12,
    emissive: baseColor,
    emissiveIntensity: 0.14,
  });

  const baseMat = new THREE.MeshStandardMaterial({
    color: darkTint,
    roughness: 0.55,
    metalness: 0.2,
  });

  const visorMat = new THREE.MeshStandardMaterial({
    color: brightTint,
    emissive: baseColor,
    emissiveIntensity: 0.65,
    roughness: 0.2,
    metalness: 0.1,
  });

  const ringMat = new THREE.MeshBasicMaterial({
    color: baseColor,
    transparent: true,
    opacity: 0.62,
    side: THREE.DoubleSide,
  });

  // Ground footprint ring
  const ringGeom = new THREE.RingGeometry(0.24 * s, 0.31 * s, 32);
  const ring = new THREE.Mesh(ringGeom, ringMat);
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.014;
  group.add(ring);

  // Ground forward direction pointer (clearly legible in top-down & wide shots)
  const dirTickGeom = new THREE.ConeGeometry(0.065 * s, 0.15 * s, 4);
  const dirTick = new THREE.Mesh(dirTickGeom, visorMat);
  dirTick.rotation.z = -Math.PI / 2;
  dirTick.scale.set(1, 1, 0.35);
  dirTick.position.set(0.38 * s, 0.025 * s, 0);
  group.add(dirTick);

  // Grounded lower pedestal / legs silhouette
  const lowerGeom = new THREE.CylinderGeometry(0.145 * s, 0.18 * s, 0.56 * s, 16);
  const lower = new THREE.Mesh(lowerGeom, baseMat);
  lower.position.y = 0.28 * s;
  group.add(lower);

  // Capsule torso (slightly wider across shoulder Z-axis, facing +X)
  const torsoGeom = new THREE.CapsuleGeometry(0.17 * s, 0.44 * s, 8, 16);
  const torso = new THREE.Mesh(torsoGeom, bodyMat);
  torso.scale.set(0.76, 1, 1.14);
  torso.position.y = 0.94 * s;
  group.add(torso);

  // Sphere head
  const headGeom = new THREE.SphereGeometry(0.135 * s, 18, 14);
  const head = new THREE.Mesh(headGeom, bodyMat);
  head.position.y = 1.54 * s;
  group.add(head);

  // Forward visor strip + nose indicator cone pointing straight along +X
  const visorGeom = new THREE.BoxGeometry(0.045 * s, 0.042 * s, 0.155 * s);
  const visor = new THREE.Mesh(visorGeom, visorMat);
  visor.position.set(0.118 * s, 1.55 * s, 0);
  group.add(visor);

  const noseGeom = new THREE.ConeGeometry(0.048 * s, 0.125 * s, 12);
  const nose = new THREE.Mesh(noseGeom, visorMat);
  nose.rotation.z = -Math.PI / 2;
  nose.position.set(0.175 * s, 1.54 * s, 0);
  group.add(nose);

  const [ax, ay, az] = actor.position;
  group.position.set(ax, ay, az);
  group.rotation.y = actor.rotationY ?? 0;

  return group;
}

export const GlbViewport: React.FC<GlbViewportProps> = ({
  url,
  lightingPreset = 'studio',
  showGrid = true,
  onCaptureRef,
  cameraPresetRef,
  onLoadStats,
  actors,
  cameraControlRef,
  height,
  compact = false,
  autoFrameOnLoad = true,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const onLoadStatsRef = useRef(onLoadStats);
  onLoadStatsRef.current = onLoadStats;
  const autoFrameOnLoadRef = useRef(autoFrameOnLoad);
  autoFrameOnLoadRef.current = autoFrameOnLoad;

  const [loading, setLoading] = useState(false);
  const isZh = useAppStore(s => s.locale === 'zh-CN');
  const [error, setError] = useState<'preview' | 'model' | null>(null);

  const engineRef = useRef<{
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    renderer: THREE.WebGLRenderer;
    invalidate: () => void;
    controls: OrbitControls;
    hemi: THREE.HemisphereLight;
    keyLight: THREE.DirectionalLight;
    fillLight: THREE.DirectionalLight;
    rimLight: THREE.DirectionalLight;
    grid: THREE.GridHelper | null;
    modelGroup: THREE.Group;
    actorsGroup: THREE.Group;
    modelTarget: THREE.Vector3;
    modelRadius: number;
    animTargetPos: THREE.Vector3 | null;
    animTargetLook: THREE.Vector3 | null;
    animStartPos: THREE.Vector3 | null;
    animStartLook: THREE.Vector3 | null;
    animStartFov: number;
    animTargetFov: number;
    animStartTime: number;
    animDurationMs: number;
    animEase: 'out' | 'inout';
    animResolve: (() => void) | null;
    cancelAnimation: () => void;
    rebuildGrid: (preset: GlbLightingPreset, visible: boolean) => void;
    applyPresetCamera: (preset: GlbCameraPreset, immediate?: boolean) => void;
    getPose: () => {
      position: [number, number, number];
      target: [number, number, number];
      fov: number;
    };
    setPose: (pose: Stage3DCameraPose, animate?: boolean) => void;
    playTransition: (
      from: Stage3DCameraPose,
      to: Stage3DCameraPose,
      durationMs?: number,
    ) => Promise<void>;
  } | null>(null);

  // Initialize Three.js scene once
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        preserveDrawingBuffer: true,
        alpha: false,
        powerPreference: 'high-performance',
      });
    } catch {
      setError('preview');
      return;
    }

    const initWidth = Math.max(container.clientWidth, 320);
    const initHeight = Math.max(container.clientHeight, 200);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(initWidth, initHeight, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = LIGHTING_PRESETS[lightingPreset].exposure;
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(LIGHTING_PRESETS[lightingPreset].background);

    const camera = new THREE.PerspectiveCamera(42, initWidth / initHeight, 0.02, 500);
    camera.position.set(3.8, 2.4, 4.2);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.rotateSpeed = 0.85;
    controls.zoomSpeed = 0.95;
    controls.panSpeed = 0.75;
    controls.maxDistance = 120;
    controls.minDistance = 0.15;
    controls.target.set(0, 1.0, 0);
    controls.update();

    const cfg = LIGHTING_PRESETS[lightingPreset];
    const hemi = new THREE.HemisphereLight(cfg.hemiSky, cfg.hemiGround, cfg.hemiIntensity);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(cfg.keyColor, cfg.keyIntensity);
    keyLight.position.set(...cfg.keyPos);
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(cfg.fillColor, cfg.fillIntensity);
    fillLight.position.set(...cfg.fillPos);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(cfg.rimColor, cfg.rimIntensity);
    rimLight.position.set(...cfg.rimPos);
    scene.add(rimLight);

    const modelGroup = new THREE.Group();
    scene.add(modelGroup);

    const actorsGroup = new THREE.Group();
    scene.add(actorsGroup);

    let recording = false;
    const frames = viewportFrames(renderer.domElement, animate);
    const engine = {
      invalidate: frames.invalidate,
      scene,
      camera,
      renderer,
      controls,
      hemi,
      keyLight,
      fillLight,
      rimLight,
      grid: null as THREE.GridHelper | null,
      modelGroup,
      actorsGroup,
      modelTarget: new THREE.Vector3(0, 0.8, 0),
      modelRadius: 1.8,
      animTargetPos: null as THREE.Vector3 | null,
      animTargetLook: null as THREE.Vector3 | null,
      animStartPos: null as THREE.Vector3 | null,
      animStartLook: null as THREE.Vector3 | null,
      animStartFov: camera.fov,
      animTargetFov: camera.fov,
      animStartTime: 0,
      animDurationMs: 320,
      animEase: 'out' as 'out' | 'inout',
      animResolve: null as (() => void) | null,
      cancelAnimation() {
        engine.animTargetPos = null;
        engine.animTargetLook = null;
        engine.animStartPos = null;
        engine.animStartLook = null;
        if (engine.animResolve) {
          const resolve = engine.animResolve;
          engine.animResolve = null;
          resolve();
        }
      },
      rebuildGrid(preset: GlbLightingPreset, visible: boolean) {
        if (engine.grid) {
          scene.remove(engine.grid);
          disposeObject3D(engine.grid);
          engine.grid = null;
        }
        const presetCfg = LIGHTING_PRESETS[preset];
        const size = Math.max(10, Math.ceil(engine.modelRadius * 5));
        const divisions = Math.min(40, Math.max(14, Math.round(size * 2)));
        const grid = new THREE.GridHelper(
          size,
          divisions,
          presetCfg.gridCenter,
          presetCfg.gridLines,
        );
        grid.visible = visible;
        grid.position.y = -0.002;
        scene.add(grid);
        engine.grid = grid;
      },
      applyPresetCamera(preset: GlbCameraPreset, immediate = false) {
        const offset = computeCameraOffset(preset, engine.modelRadius, camera.fov);
        const destLook = engine.modelTarget.clone();
        const destPos = destLook.clone().add(offset);
        if (preset === 'low') {
          destPos.y = Math.max(0.18, engine.modelTarget.y * 0.28);
        }
        engine.setPose(
          {
            position: [destPos.x, destPos.y, destPos.z],
            target: [destLook.x, destLook.y, destLook.z],
            fov: camera.fov,
          },
          !immediate,
        );
      },
      getPose() {
        return {
          position: [
            round3(camera.position.x),
            round3(camera.position.y),
            round3(camera.position.z),
          ] as [number, number, number],
          target: [
            round3(controls.target.x),
            round3(controls.target.y),
            round3(controls.target.z),
          ] as [number, number, number],
          fov: Math.round(camera.fov),
        };
      },
      setPose(pose: Stage3DCameraPose, animate = true) {
        engine.cancelAnimation();
        engine.invalidate();
        const destPos = new THREE.Vector3(...pose.position);
        const destLook = new THREE.Vector3(...pose.target);
        const nextFov =
          typeof pose.fov === 'number' && Number.isFinite(pose.fov)
            ? THREE.MathUtils.clamp(pose.fov, 18, 90)
            : camera.fov;

        if (!animate) {
          camera.position.copy(destPos);
          controls.target.copy(destLook);
          if (Math.abs(camera.fov - nextFov) > 0.01) {
            camera.fov = nextFov;
            camera.updateProjectionMatrix();
          }
          controls.update();
          return;
        }

        engine.animStartPos = camera.position.clone();
        engine.animStartLook = controls.target.clone();
        engine.animTargetPos = destPos;
        engine.animTargetLook = destLook;
        engine.animStartFov = camera.fov;
        engine.animTargetFov = nextFov;
        engine.animStartTime = performance.now();
        engine.animDurationMs = 420;
        engine.animEase = 'out';
      },
      playTransition(
        from: Stage3DCameraPose,
        to: Stage3DCameraPose,
        durationMs = 1700,
      ): Promise<void> {
        engine.cancelAnimation();
        const startPos = new THREE.Vector3(...from.position);
        const startLook = new THREE.Vector3(...from.target);
        const startFov =
          typeof from.fov === 'number' && Number.isFinite(from.fov)
            ? THREE.MathUtils.clamp(from.fov, 18, 90)
            : camera.fov;

        const endPos = new THREE.Vector3(...to.position);
        const endLook = new THREE.Vector3(...to.target);
        const endFov =
          typeof to.fov === 'number' && Number.isFinite(to.fov)
            ? THREE.MathUtils.clamp(to.fov, 18, 90)
            : startFov;

        camera.position.copy(startPos);
        controls.target.copy(startLook);
        if (Math.abs(camera.fov - startFov) > 0.01) {
          camera.fov = startFov;
          camera.updateProjectionMatrix();
        }
        controls.update();
        engine.invalidate();

        const safeDuration = Math.max(200, durationMs);

        return new Promise<void>((resolve) => {
          engine.animStartPos = startPos;
          engine.animStartLook = startLook;
          engine.animTargetPos = endPos;
          engine.animTargetLook = endLook;
          engine.animStartFov = startFov;
          engine.animTargetFov = endFov;
          engine.animStartTime = performance.now();
          engine.animDurationMs = safeDuration;
          engine.animEase = 'inout';
          engine.animResolve = resolve;
        });
      },
    };

    engine.rebuildGrid(lightingPreset, showGrid);
    engineRef.current = engine;

    const handleControlStart = () => {
      engine.cancelAnimation();
    };
    controls.addEventListener('start', handleControlStart);

    // Expose camera preset trigger
    if (cameraPresetRef) {
      cameraPresetRef.current = (preset: GlbCameraPreset) => {
        engine.applyPresetCamera(preset, false);
      };
    }

    // Expose full pose & transition controller
    if (cameraControlRef) {
      cameraControlRef.current = {
        getPose: () => engine.getPose(),
        setPose: (pose, animate = true) => engine.setPose(pose, animate),
        playTransition: (from, to, durationMs) =>
          engine.playTransition(from, to, durationMs),
        recordTransition: async (from, to, durationMs = 2800) => {
          const canvas = engine.renderer.domElement;
          if (typeof canvas.captureStream !== 'function' || typeof MediaRecorder === 'undefined') {
            return null;
          }
          const preferredTypes = [
            'video/mp4;codecs=avc1',
            'video/webm;codecs=vp9',
            'video/webm;codecs=vp8',
            'video/webm',
          ];
          const chosenMime =
            preferredTypes.find((t) => {
              try {
                return MediaRecorder.isTypeSupported(t);
              } catch {
                return false;
              }
            }) || '';
          const stream = canvas.captureStream(30);
          const chunks: BlobPart[] = [];
          const recorder = chosenMime
            ? new MediaRecorder(stream, { mimeType: chosenMime, videoBitsPerSecond: 4_000_000 })
            : new MediaRecorder(stream, { videoBitsPerSecond: 4_000_000 });
          recorder.ondataavailable = (ev) => {
            if (ev.data && ev.data.size > 0) chunks.push(ev.data);
          };
          const stopped = new Promise<Blob | null>((resolve) => {
            recorder.onstop = () => {
              for (const track of stream.getTracks()) track.stop();
              if (chunks.length === 0) {
                resolve(null);
                return;
              }
              resolve(new Blob(chunks, { type: recorder.mimeType || chosenMime || 'video/webm' }));
            };
            recorder.onerror = () => {
              for (const track of stream.getTracks()) track.stop();
              resolve(null);
            };
          });
          engine.setPose(from, false);
          engine.controls.update();
          engine.renderer.render(engine.scene, engine.camera);
          recorder.start(100);
          recording = true;
          try {
            await new Promise<void>((r) => window.setTimeout(r, 120));
            if (engineRef.current === engine) await engine.playTransition(from, to, durationMs);
            await new Promise<void>((r) => window.setTimeout(r, 180));
          } finally {
            recording = false;
          }
          if (recorder.state !== 'inactive') {
            recorder.stop();
          }
          const blob = await stopped;
          return blob ? { blob, mimeType: blob.type || chosenMime || 'video/webm' } : null;
        },
      };
    }

    // Expose crisp PNG snapshot capture
    if (onCaptureRef) {
      onCaptureRef.current = async () => {
        if (!engineRef.current) return null;
        engine.controls.update();
        engine.renderer.render(engine.scene, engine.camera);
        return new Promise<Blob | null>((resolve) => {
          engine.renderer.domElement.toBlob(
            (blob) => resolve(blob),
            'image/png',
            1.0,
          );
        });
      };
    }

    const resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const w = Math.max(Math.floor(entry.contentRect.width), 100);
      const h = Math.max(Math.floor(entry.contentRect.height), 100);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      // setSize clears the buffer after rAF. Repaint before this frame is presented.
      renderer.setSize(w, h, false);
      if (!document.hidden) renderer.render(scene, camera);
    });
    resizeObserver.observe(container);

    function animate() {
      if (
        engine.animTargetPos &&
        engine.animTargetLook &&
        engine.animStartPos &&
        engine.animStartLook
      ) {
        const t = Math.min(
          1,
          (performance.now() - engine.animStartTime) / Math.max(1, engine.animDurationMs),
        );
        const eased =
          engine.animEase === 'inout'
            ? t < 0.5
              ? 4 * t * t * t
              : 1 - Math.pow(-2 * t + 2, 3) / 2
            : 1 - Math.pow(1 - t, 3);

        camera.position.lerpVectors(engine.animStartPos, engine.animTargetPos, eased);
        controls.target.lerpVectors(engine.animStartLook, engine.animTargetLook, eased);

        const nextFov = THREE.MathUtils.lerp(
          engine.animStartFov,
          engine.animTargetFov,
          eased,
        );
        if (Math.abs(camera.fov - nextFov) > 0.01) {
          camera.fov = nextFov;
          camera.updateProjectionMatrix();
        }

        if (t >= 1) {
          engine.animTargetPos = null;
          engine.animTargetLook = null;
          engine.animStartPos = null;
          engine.animStartLook = null;
          if (engine.animResolve) {
            const resolve = engine.animResolve;
            engine.animResolve = null;
            resolve();
          }
        }
      }
      controls.update();
      renderer.render(scene, camera);
      if (engine.animTargetPos || recording) frames.invalidate();
    }
    controls.addEventListener('change', frames.invalidate);

    return () => {
      frames.dispose();
      controls.removeEventListener('change', frames.invalidate);
      engine.cancelAnimation();
      resizeObserver.disconnect();
      controls.removeEventListener('start', handleControlStart);
      controls.dispose();
      if (cameraPresetRef) cameraPresetRef.current = null;
      if (cameraControlRef) cameraControlRef.current = null;
      if (onCaptureRef) onCaptureRef.current = null;
      if (engine.grid) {
        scene.remove(engine.grid);
        disposeObject3D(engine.grid);
      }
      disposeObject3D(modelGroup);
      disposeObject3D(actorsGroup);
      renderer.dispose();
      renderer.forceContextLoss();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      engineRef.current = null;
    };
  }, []);

  // Update lighting preset & grid visibility dynamically
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const cfg = LIGHTING_PRESETS[lightingPreset];
    engine.scene.background = new THREE.Color(cfg.background);
    engine.hemi.color.setHex(cfg.hemiSky);
    engine.hemi.groundColor.setHex(cfg.hemiGround);
    engine.hemi.intensity = cfg.hemiIntensity;

    engine.keyLight.color.setHex(cfg.keyColor);
    engine.keyLight.intensity = cfg.keyIntensity;
    engine.keyLight.position.set(...cfg.keyPos);

    engine.fillLight.color.setHex(cfg.fillColor);
    engine.fillLight.intensity = cfg.fillIntensity;
    engine.fillLight.position.set(...cfg.fillPos);

    engine.rimLight.color.setHex(cfg.rimColor);
    engine.rimLight.intensity = cfg.rimIntensity;
    engine.rimLight.position.set(...cfg.rimPos);

    engine.renderer.toneMappingExposure = cfg.exposure;
    engine.rebuildGrid(lightingPreset, showGrid);
    engine.invalidate();
  }, [lightingPreset, showGrid]);

  // Sync stylized grounded mannequin blocking pawns whenever actors change
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;

    while (engine.actorsGroup.children.length > 0) {
      const child = engine.actorsGroup.children[0];
      engine.actorsGroup.remove(child);
      disposeObject3D(child);
    }

    if (actors && actors.length > 0) {
      for (const actor of actors) {
        engine.actorsGroup.add(createActorMannequin(actor));
      }
    }

    engine.invalidate();
  }, [actors]);

  // Load GLB when URL changes
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;

    while (engine.modelGroup.children.length > 0) {
      const child = engine.modelGroup.children[0];
      engine.modelGroup.remove(child);
      disposeObject3D(child);
    }

    engine.invalidate();
    if (!url) {
      setLoading(false);
      setError(null);
      onLoadStatsRef.current?.({ meshes: 0, triangles: 0 });
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    const loader = new GLTFLoader();
    loader.load(
      url,
      (gltf) => {
        if (cancelled) {
          disposeObject3D(gltf.scene);
          return;
        }
        const root = gltf.scene;
        root.updateMatrixWorld(true);

        let meshes = 0;
        let triangles = 0;
        root.traverse((obj) => {
          const mesh = obj as THREE.Mesh;
          if (!mesh.isMesh) return;
          meshes += 1;
          const geom = mesh.geometry;
          if (geom) {
            if (geom.index) {
              triangles += Math.round(geom.index.count / 3);
            } else if (geom.attributes.position) {
              triangles += Math.round(geom.attributes.position.count / 3);
            }
          }
        });

        const box = new THREE.Box3().setFromObject(root);
        if (!box.isEmpty()) {
          const center = new THREE.Vector3();
          const size = new THREE.Vector3();
          box.getCenter(center);
          box.getSize(size);
          root.position.set(-center.x, -box.min.y, -center.z);
          root.updateMatrixWorld(true);

          const centeredBox = new THREE.Box3().setFromObject(root);
          const sphere = new THREE.Sphere();
          centeredBox.getBoundingSphere(sphere);
          engine.modelTarget.set(0, Math.max(size.y * 0.48, 0.1), 0);
          engine.modelRadius = Math.max(sphere.radius, 0.35);
          engine.camera.near = Math.max(engine.modelRadius / 500, 0.01);
          engine.camera.far = Math.max(engine.modelRadius * 80, 200);
          engine.camera.updateProjectionMatrix();
          engine.controls.maxDistance = Math.max(engine.modelRadius * 20, 40);
        } else {
          engine.modelTarget.set(0, 0.5, 0);
          engine.modelRadius = 1.5;
        }

        engine.modelGroup.add(root);
        engine.rebuildGrid(lightingPreset, showGrid);
        if (autoFrameOnLoadRef.current) {
          engine.applyPresetCamera('iso', true);
        } else {
          engine.invalidate();
        }
        onLoadStatsRef.current?.({ meshes, triangles });
        setLoading(false);
      },
      undefined,
      () => {
        if (cancelled) return;
        setLoading(false);
        setError('model');
      },
    );

    return () => {
      cancelled = true;
    };
  }, [url]);

  const hasLiveStage = compact || Boolean(actors && actors.length > 0);
  const resolvedHeight = height !== undefined ? height : '100%';
  const resolvedMinHeight =
    typeof height === 'number'
      ? height
      : height !== undefined
        ? 180
        : compact
          ? 200
          : 340;

  return (
    <div
      style={{
        position: 'relative',
        width: '100%',
        height: resolvedHeight,
        minHeight: resolvedMinHeight,
        borderRadius: 'var(--otv-radius-md)',
        overflow: 'hidden',
        background: 'var(--od-inset)',
        border: '1px solid var(--otv-border)',
      }}
    >
      <div
        ref={containerRef}
        style={{ width: '100%', height: '100%', cursor: 'grab' }}
      />

      {!url && !loading && !error && !hasLiveStage && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 'var(--od-space-8)',
            pointerEvents: 'none',
            color: 'var(--otv-text-3)',
            fontSize: 'var(--od-text-sm)',
            textAlign: 'center',
            padding: 'var(--od-space-20)',
          }}
        >
          <div style={{ fontWeight: 600, color: 'var(--otv-text-2)' }}>
            {isZh ? '3D 模型预览' : '3D model preview'}
          </div>
          <div>
            {isZh ? '选择预设或生成模型后，拖动查看不同角度' : 'Select a preset or build a model, then drag to rotate the view.'}
          </div>
        </div>
      )}

      {loading && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'var(--od-overlay-scrim, var(--od-inset))',
            color: 'var(--otv-text-1)',
            fontSize: compact ? 'var(--od-text-xs)' : 'var(--od-text-sm)',
            fontWeight: 500,
          }}
        >
          {isZh ? '正在加载 3D 模型…' : 'Loading 3D model…'}
        </div>
      )}

      {error && (
        <div
          style={{
            position: 'absolute',
            left: 10,
            right: 10,
            bottom: 10,
            padding: 'var(--od-space-6) var(--od-space-10)',
            borderRadius: 'var(--otv-radius-sm)',
            background: 'var(--otv-danger-soft)',
            color: 'var(--otv-danger)',
            fontSize: 'var(--od-text-xs)',
          }}
        >
          {error === 'preview'
            ? (isZh ? '无法打开 3D 预览，请检查浏览器的硬件加速设置' : 'Cannot open 3D preview. Check browser hardware acceleration.')
            : (isZh ? '模型加载失败，请检查文件是否完整' : 'Unable to load the model. Check the file and try again.')}
        </div>
      )}
    </div>
  );
};

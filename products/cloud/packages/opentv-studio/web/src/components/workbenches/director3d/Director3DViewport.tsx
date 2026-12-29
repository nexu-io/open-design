import React, { useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { disposeObject3D, viewportFrames } from '@/utils/viewport3d';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import RiResetLeftLine from 'open-design-ui/icons/reset-left-line';
import { Button } from 'open-design-ui/button';
import type {
  Stage3DActor,
  Stage3DCameraPin,
  Stage3DProp,
} from '@shared/types';
import {
  applyActorPose,
  createArticulatedMannequin,
  updateMannequinTransform,
  type MannequinRig,
} from './mannequin';
import {
  ASPECT_RATIO_OPTIONS,
  createCameraMarkerMesh,
  createProceduralPropMesh,
  focalLengthToFov,
  fovToFocalLength,
  type DirectorAspectRatio,
  type DirectorLightingPreset,
} from './sceneBuilder';

export type DirectorViewMode = 'director' | 'camera';
export type DirectorTransformMode = 'translate' | 'rotate' | 'scale';
export type DirectorEntitySelection =
  | { kind: 'actor'; id: string }
  | { kind: 'prop'; id: string }
  | { kind: 'camera'; id: string }
  | null;

export interface Stage3DCameraPose {
  position: [number, number, number];
  target: [number, number, number];
  fov?: number;
}

export interface Director3DViewportController {
  captureView: (options?: {
    pose?: Stage3DCameraPose;
    aspectRatio?: DirectorAspectRatio;
    hideHelpers?: boolean;
  }) => Promise<Blob | null>;
  recordCameraMove: (
    from: Stage3DCameraPose,
    to: Stage3DCameraPose,
    aspectRatio: DirectorAspectRatio,
    durationMs?: number,
  ) => Promise<{ blob: Blob; mimeType: string } | null>;
  resetView: () => void;
  snapAxis: (axis: 'x' | '-x' | 'y' | 'z' | '-z' | 'iso') => void;
  focusObject: (target: [number, number, number]) => void;
  getCameraPose: () => {
    position: [number, number, number];
    target: [number, number, number];
    fov: number;
  };
  setCameraPose: (pose: Stage3DCameraPose, animate?: boolean) => void;
}

export interface Director3DViewportProps {
  scultaUrl: string | null;
  backdropUrl: string | null;
  resolveAssetUrl: (relativePath: string) => string | null;
  lightingPreset: DirectorLightingPreset;
  keyLightAngle: number;
  ambientIntensity: number;
  showGrid: boolean;
  showRuleOfThirds: boolean;
  viewMode: DirectorViewMode;
  transformMode: DirectorTransformMode;
  actors: Stage3DActor[];
  propsList: Stage3DProp[];
  cameras: Stage3DCameraPin[];
  activeCameraId?: string;
  selectedEntity: DirectorEntitySelection;
  onSelectEntity: (sel: DirectorEntitySelection) => void;
  onUpdateActorTransform: (
    actorId: string,
    patch: Partial<Pick<Stage3DActor, 'position' | 'rotation' | 'rotationY' | 'scale'>>,
  ) => void;
  onUpdatePropTransform: (
    propId: string,
    patch: Partial<Pick<Stage3DProp, 'position' | 'rotation' | 'scale'>>,
  ) => void;
  onUpdateCameraPose: (
    cameraId: string,
    pose: { position: [number, number, number]; target?: [number, number, number]; fov?: number },
  ) => void;
  onLoadStats?: (stats: { meshes: number; triangles: number }) => void;
  isZh: boolean;
}

interface LightingConfig {
  background: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  keyColor: number;
  keyIntensity: number;
  fillColor: number;
  fillIntensity: number;
  rimColor: number;
  rimIntensity: number;
  gridCenter: number;
  gridLines: number;
  exposure: number;
}

const LIGHTING_CONFIGS: Record<DirectorLightingPreset, LightingConfig> = {
  studio: {
    background: 0x13151e,
    hemiSky: 0xeaf0ff,
    hemiGround: 0x262936,
    hemiIntensity: 0.95,
    keyColor: 0xfff8ef,
    keyIntensity: 2.2,
    fillColor: 0xb8d4ff,
    fillIntensity: 0.9,
    rimColor: 0xd8c8ff,
    rimIntensity: 1.0,
    gridCenter: 0x3b4058,
    gridLines: 0x222534,
    exposure: 1.08,
  },
  cyber: {
    background: 0x090b16,
    hemiSky: 0x4fd1ff,
    hemiGround: 0x1e0e2b,
    hemiIntensity: 0.72,
    keyColor: 0x22d3ee,
    keyIntensity: 2.5,
    fillColor: 0xf43f8e,
    fillIntensity: 1.75,
    rimColor: 0x8b5cf6,
    rimIntensity: 1.65,
    gridCenter: 0x1f5f78,
    gridLines: 0x151b2e,
    exposure: 1.15,
  },
  golden: {
    background: 0x181310,
    hemiSky: 0xffe0b2,
    hemiGround: 0x2d221c,
    hemiIntensity: 0.85,
    keyColor: 0xffb347,
    keyIntensity: 2.55,
    fillColor: 0x7cb0e8,
    fillIntensity: 0.85,
    rimColor: 0xff7043,
    rimIntensity: 1.4,
    gridCenter: 0x524234,
    gridLines: 0x2a231e,
    exposure: 1.12,
  },
};

const DEFAULT_DIRECTOR_POSE: Stage3DCameraPose = {
  position: [-3.8, 3.2, 6.2],
  target: [0, 0.9, 0],
  fov: 45,
};

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function normalizeLoadedModel(root: THREE.Group, targetMaxSpan = 1.8): THREE.Group {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  if (!box.isEmpty()) {
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);
    const maxDim = Math.max(size.x, size.y, size.z, 0.01);
    const scaleFactor = maxDim > 6 || maxDim < 0.25 ? targetMaxSpan / maxDim : 1;
    root.scale.multiplyScalar(scaleFactor);
    root.updateMatrixWorld(true);
    const scaledBox = new THREE.Box3().setFromObject(root);
    const scaledCenter = new THREE.Vector3();
    scaledBox.getCenter(scaledCenter);
    root.position.set(-scaledCenter.x, -scaledBox.min.y, -scaledCenter.z);
  }
  root.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      if (!mesh.material) {
        mesh.material = new THREE.MeshStandardMaterial({
          color: 0x94a3b8,
          roughness: 0.6,
          metalness: 0.15,
        });
      }
    }
  });
  return root;
}

function computeCameraGateSize(
  containerW: number,
  containerH: number,
  aspect: DirectorAspectRatio,
): { width: number; height: number } {
  const ratioSpec =
    ASPECT_RATIO_OPTIONS.find((opt) => opt.value === aspect) ?? ASPECT_RATIO_OPTIONS[0];
  const targetRatio = ratioSpec.ratio;
  const padW = Math.max(containerW - 32, 160);
  const padH = Math.max(containerH - 32, 120);
  const containerRatio = padW / padH;
  if (containerRatio > targetRatio) {
    return { width: Math.round(padH * targetRatio), height: Math.round(padH) };
  }
  return { width: Math.round(padW), height: Math.round(padW / targetRatio) };
}

export const Director3DViewport = React.forwardRef<
  Director3DViewportController,
  Director3DViewportProps
>(
  (
    {
      scultaUrl,
      backdropUrl,
      resolveAssetUrl,
      lightingPreset,
      keyLightAngle,
      ambientIntensity,
      showGrid,
      showRuleOfThirds,
      viewMode,
      transformMode,
      actors,
      propsList,
      cameras,
      activeCameraId,
      selectedEntity,
      onSelectEntity,
      onUpdateActorTransform,
      onUpdatePropTransform,
      onUpdateCameraPose,
      onLoadStats,
      isZh,
    },
    ref,
  ) => {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const [viewportSize, setViewportSize] = useState({ width: 960, height: 600 });
    const [webglError, setWebglError] = useState(false);

    // Keep latest callbacks & props in refs so event listeners never read stale closures
    const callbacksRef = useRef({
      onSelectEntity,
      onUpdateActorTransform,
      onUpdatePropTransform,
      onUpdateCameraPose,
      onLoadStats,
    });
    callbacksRef.current = {
      onSelectEntity,
      onUpdateActorTransform,
      onUpdatePropTransform,
      onUpdateCameraPose,
      onLoadStats,
    };

    const viewModeRef = useRef<DirectorViewMode>(viewMode);
    viewModeRef.current = viewMode;
    const activeCameraIdRef = useRef<string | undefined>(activeCameraId);
    activeCameraIdRef.current = activeCameraId;
    const selectedEntityRef = useRef<DirectorEntitySelection>(selectedEntity);
    selectedEntityRef.current = selectedEntity;
    const isTcDraggingRef = useRef(false);
    const directorPoseRef = useRef<Stage3DCameraPose>({ ...DEFAULT_DIRECTOR_POSE });
    const prevViewModeRef = useRef<DirectorViewMode>(viewMode);

    const activeCamera = useMemo(
      () => cameras.find((c) => c.id === activeCameraId) ?? cameras[0],
      [cameras, activeCameraId],
    );

    const activeAspect: DirectorAspectRatio = activeCamera?.aspectRatio ?? '16:9';
    const previewAspectRef = useRef<DirectorAspectRatio | null>(null);
    previewAspectRef.current = viewMode === 'camera' ? activeAspect : null;
    const recordingRef = useRef<{
      aspectRatio: DirectorAspectRatio;
      drawFrame: (width: number, height: number) => void;
    } | null>(null);
    const engineRef = useRef<{
      scene: THREE.Scene;
      camera: THREE.PerspectiveCamera;
      renderer: THREE.WebGLRenderer;
      invalidate: () => void;
      renderGate: (aspect: DirectorAspectRatio) => { width: number; height: number };
      orbit: OrbitControls;
      transform: TransformControls;
      hemi: THREE.HemisphereLight;
      keyLight: THREE.DirectionalLight;
      fillLight: THREE.DirectionalLight;
      rimLight: THREE.DirectionalLight;
      shadowFloor: THREE.Mesh;
      grid: THREE.GridHelper | null;
      scultaGroup: THREE.Group;
      actorsGroup: THREE.Group;
      propsGroup: THREE.Group;
      camerasGroup: THREE.Group;
      actorRigs: Map<string, MannequinRig>;
      propObjects: Map<string, { sig: string; obj: THREE.Group }>;
      backdropTexture: THREE.Texture | null;
      animStartPos: THREE.Vector3 | null;
      animStartLook: THREE.Vector3 | null;
      animTargetPos: THREE.Vector3 | null;
      animTargetLook: THREE.Vector3 | null;
      animStartFov: number;
      animTargetFov: number;
      animStartTime: number;
      animDurationMs: number;
      animResolve: (() => void) | null;
      cancelAnim: () => void;
      setPose: (pose: Stage3DCameraPose, animate?: boolean, durationMs?: number) => Promise<void>;
      getPose: () => {
        position: [number, number, number];
        target: [number, number, number];
        fov: number;
      };
      rebuildGrid: (preset: DirectorLightingPreset, visible: boolean) => void;
      syncTransformAttachment: () => void;
    } | null>(null);

    // Initialize Three.js engine once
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
        setWebglError(true);
        return;
      }

      const initW = Math.max(container.clientWidth, 320);
      const initH = Math.max(container.clientHeight, 240);
      setViewportSize({ width: initW, height: initH });

      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(initW, initH, false);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = LIGHTING_CONFIGS[lightingPreset].exposure;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      renderer.domElement.style.display = 'block';
      container.appendChild(renderer.domElement);

      const scene = new THREE.Scene();
      scene.background = new THREE.Color(LIGHTING_CONFIGS[lightingPreset].background);

      const camera = new THREE.PerspectiveCamera(45, initW / initH, 0.05, 400);
      camera.position.set(...DEFAULT_DIRECTOR_POSE.position);

      const orbit = new OrbitControls(camera, renderer.domElement);
      orbit.enableDamping = true;
      orbit.dampingFactor = 0.08;
      orbit.rotateSpeed = 0.85;
      orbit.zoomSpeed = 0.95;
      orbit.panSpeed = 0.8;
      orbit.maxDistance = 100;
      orbit.minDistance = 0.35;
      orbit.target.set(...DEFAULT_DIRECTOR_POSE.target);
      orbit.update();

      // Three.js r187 TransformControls: extends Controls; add getHelper() to scene!
      const transform = new TransformControls(camera, renderer.domElement);
      transform.setMode(transformMode);
      transform.setSize(0.85);
      const tcHelper = transform.getHelper();
      tcHelper.visible = false;
      scene.add(tcHelper);

      const cfg = LIGHTING_CONFIGS[lightingPreset];
      const hemi = new THREE.HemisphereLight(cfg.hemiSky, cfg.hemiGround, cfg.hemiIntensity);
      scene.add(hemi);

      const keyLight = new THREE.DirectionalLight(cfg.keyColor, cfg.keyIntensity);
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(2048, 2048);
      keyLight.shadow.camera.near = 0.5;
      keyLight.shadow.camera.far = 36;
      keyLight.shadow.camera.left = -8;
      keyLight.shadow.camera.right = 8;
      keyLight.shadow.camera.top = 8;
      keyLight.shadow.camera.bottom = -8;
      keyLight.shadow.bias = -0.0005;
      scene.add(keyLight);

      const fillLight = new THREE.DirectionalLight(cfg.fillColor, cfg.fillIntensity);
      fillLight.position.set(-7, 5, 4);
      scene.add(fillLight);

      const rimLight = new THREE.DirectionalLight(cfg.rimColor, cfg.rimIntensity);
      rimLight.position.set(-3, 6, -8);
      scene.add(rimLight);

      // Subtle shadow-receiving ground plane
      const shadowFloor = new THREE.Mesh(
        new THREE.PlaneGeometry(40, 40),
        new THREE.ShadowMaterial({ opacity: 0.32 }),
      );
      shadowFloor.rotation.x = -Math.PI / 2;
      shadowFloor.position.y = -0.001;
      shadowFloor.receiveShadow = true;
      scene.add(shadowFloor);

      const scultaGroup = new THREE.Group();
      scene.add(scultaGroup);

      const propsGroup = new THREE.Group();
      scene.add(propsGroup);

      const actorsGroup = new THREE.Group();
      scene.add(actorsGroup);

      const camerasGroup = new THREE.Group();
      scene.add(camerasGroup);

      const actorRigs = new Map<string, MannequinRig>();
      const propObjects = new Map<string, { sig: string; obj: THREE.Group }>();

      const gateCamera = new THREE.PerspectiveCamera();
      const size = new THREE.Vector2();
      const renderGate = (aspect: DirectorAspectRatio) => {
        // The lens FOV belongs to the gate. Extend the frustum to fill the margins
        // around it without changing the subject's size inside the recorded frame.
        renderer.getSize(size);
        const gate = computeCameraGateSize(size.x, size.y, aspect);
        gateCamera.copy(camera, false);
        gateCamera.setViewOffset(
          gate.width, gate.height,
          (gate.width - size.x) / 2, (gate.height - size.y) / 2,
          size.x, size.y,
        );
        renderer.render(scene, gateCamera);
        return {
          width: gate.width * renderer.domElement.width / size.x,
          height: gate.height * renderer.domElement.height / size.y,
        };
      };

      const renderViewport = () => {
        const recording = recordingRef.current;
        const aspect = recording?.aspectRatio ?? previewAspectRef.current;
        if (aspect) {
          const gate = renderGate(aspect);
          recording?.drawFrame(gate.width, gate.height);
        } else {
          renderer.render(scene, camera);
        }
      };

      const frames = viewportFrames(renderer.domElement, animate);
      const engine = {
        invalidate: frames.invalidate,
        renderGate,
        scene,
        camera,
        renderer,
        orbit,
        transform,
        hemi,
        keyLight,
        fillLight,
        rimLight,
        shadowFloor,
        grid: null as THREE.GridHelper | null,
        scultaGroup,
        actorsGroup,
        propsGroup,
        camerasGroup,
        actorRigs,
        propObjects,
        backdropTexture: null as THREE.Texture | null,
        animStartPos: null as THREE.Vector3 | null,
        animStartLook: null as THREE.Vector3 | null,
        animTargetPos: null as THREE.Vector3 | null,
        animTargetLook: null as THREE.Vector3 | null,
        animStartFov: camera.fov,
        animTargetFov: camera.fov,
        animStartTime: 0,
        animDurationMs: 360,
        animResolve: null as (() => void) | null,
        cancelAnim() {
          engine.animStartPos = null;
          engine.animStartLook = null;
          engine.animTargetPos = null;
          engine.animTargetLook = null;
          if (engine.animResolve) {
            const res = engine.animResolve;
            engine.animResolve = null;
            res();
          }
        },
        getPose() {
          return {
            position: [
              round3(camera.position.x),
              round3(camera.position.y),
              round3(camera.position.z),
            ] as [number, number, number],
            target: [
              round3(orbit.target.x),
              round3(orbit.target.y),
              round3(orbit.target.z),
            ] as [number, number, number],
            fov: Math.round(camera.fov * 10) / 10,
          };
        },
        setPose(pose: Stage3DCameraPose, animate = true, durationMs = 360): Promise<void> {
          engine.cancelAnim();
          const destPos = new THREE.Vector3(...pose.position);
          const destLook = new THREE.Vector3(...pose.target);
          const nextFov =
            typeof pose.fov === 'number' && Number.isFinite(pose.fov)
              ? THREE.MathUtils.clamp(pose.fov, 12, 110)
              : camera.fov;

          if (!animate) {
            camera.position.copy(destPos);
            orbit.target.copy(destLook);
            if (Math.abs(camera.fov - nextFov) > 0.01) {
              camera.fov = nextFov;
              camera.updateProjectionMatrix();
            }
            orbit.update();
            if (recordingRef.current) renderViewport();
            engine.invalidate();
            return Promise.resolve();
          }

          return new Promise<void>((resolve) => {
            engine.animStartPos = camera.position.clone();
            engine.animStartLook = orbit.target.clone();
            engine.animTargetPos = destPos;
            engine.animTargetLook = destLook;
            engine.animStartFov = camera.fov;
            engine.animTargetFov = nextFov;
            engine.animStartTime = performance.now();
            engine.animDurationMs = Math.max(120, durationMs);
            engine.animResolve = resolve;
            engine.invalidate();
          });
        },
        rebuildGrid(preset: DirectorLightingPreset, visible: boolean) {
          if (engine.grid) {
            scene.remove(engine.grid);
            disposeObject3D(engine.grid);
            engine.grid = null;
          }
          const presetCfg = LIGHTING_CONFIGS[preset];
          const grid = new THREE.GridHelper(18, 36, presetCfg.gridCenter, presetCfg.gridLines);
          grid.position.y = -0.002;
          grid.visible = visible;
          scene.add(grid);
          engine.grid = grid;
        },
        syncTransformAttachment() {
          engine.invalidate();
          const sel = selectedEntityRef.current;
          if (viewModeRef.current === 'camera' || !sel) {
            transform.detach();
            transform.enabled = false;
            transform.getHelper().visible = false;
            return;
          }
          let targetObj: THREE.Object3D | undefined;
          if (sel.kind === 'actor') {
            targetObj = actorRigs.get(sel.id)?.root;
          } else if (sel.kind === 'prop') {
            targetObj = propObjects.get(sel.id)?.obj;
          } else if (sel.kind === 'camera') {
            targetObj = camerasGroup.children.find(
              (c) => c.userData?.entityId === sel.id,
            );
          }
          if (targetObj && targetObj.visible) {
            transform.attach(targetObj);
            transform.enabled = true;
            transform.getHelper().visible = true;
          } else {
            transform.detach();
            transform.enabled = false;
            transform.getHelper().visible = false;
          }
        },
      };

      engine.rebuildGrid(lightingPreset, showGrid);
      engineRef.current = engine;

      const emitTransformFromObject = (obj: THREE.Object3D | undefined) => {
        if (!obj) return;
        const kind = obj.userData?.entityKind as 'actor' | 'prop' | 'camera' | undefined;
        const entityId = obj.userData?.entityId as string | undefined;
        if (!kind || !entityId) return;

        const pos: [number, number, number] = [
          round3(obj.position.x),
          round3(obj.position.y),
          round3(obj.position.z),
        ];
        const rot: [number, number, number] = [
          round3(obj.rotation.x),
          round3(obj.rotation.y),
          round3(obj.rotation.z),
        ];
        const scl: [number, number, number] = [
          round3(Math.max(0.1, obj.scale.x)),
          round3(Math.max(0.1, obj.scale.y)),
          round3(Math.max(0.1, obj.scale.z)),
        ];

        if (kind === 'actor') {
          callbacksRef.current.onUpdateActorTransform(entityId, {
            position: pos,
            rotation: rot,
            rotationY: rot[1],
            scale: scl,
          });
        } else if (kind === 'prop') {
          callbacksRef.current.onUpdatePropTransform(entityId, {
            position: pos,
            rotation: rot,
            scale: scl,
          });
        } else if (kind === 'camera') {
          callbacksRef.current.onUpdateCameraPose(entityId, {
            position: pos,
          });
        }
      };

      const handleDraggingChanged = (event: { value?: unknown }) => {
        const dragging = Boolean(event.value);
        isTcDraggingRef.current = dragging;
        orbit.enabled = !dragging;
        if (!dragging) {
          emitTransformFromObject(transform.object);
        }
      };

      let lastObjectChangeEmit = 0;
      const handleObjectChange = () => {
        const now = performance.now();
        if (now - lastObjectChangeEmit > 45) {
          lastObjectChangeEmit = now;
          emitTransformFromObject(transform.object);
        }
      };

      transform.addEventListener('dragging-changed', handleDraggingChanged);
      transform.addEventListener('objectChange', handleObjectChange);

      const handleOrbitStart = () => {
        engine.cancelAnim();
      };
      const handleOrbitEnd = () => {
        if (viewModeRef.current === 'camera' && activeCameraIdRef.current) {
          const pose = engine.getPose();
          callbacksRef.current.onUpdateCameraPose(activeCameraIdRef.current, {
            position: pose.position,
            target: pose.target,
          });
        } else if (viewModeRef.current === 'director') {
          directorPoseRef.current = engine.getPose();
        }
      };
      orbit.addEventListener('start', handleOrbitStart);
      orbit.addEventListener('end', handleOrbitEnd);

      // Click raycasting for selecting actors, props, or camera markers
      const raycaster = new THREE.Raycaster();
      const pointer = new THREE.Vector2();
      let downX = 0;
      let downY = 0;

      const handlePointerDown = (ev: PointerEvent) => {
        downX = ev.clientX;
        downY = ev.clientY;
      };

      const handlePointerUp = (ev: PointerEvent) => {
        if (ev.button !== 0) return;
        if (viewModeRef.current === 'camera') return;
        if (isTcDraggingRef.current || transform.axis !== null) return;
        const dist = Math.hypot(ev.clientX - downX, ev.clientY - downY);
        if (dist > 5) return;

        const rect = renderer.domElement.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        pointer.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
        pointer.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointer, camera);

        const targets: THREE.Object3D[] = [
          ...actorsGroup.children,
          ...propsGroup.children,
          ...camerasGroup.children,
        ];
        const hits = raycaster.intersectObjects(targets, true);
        for (const hit of hits) {
          let curr: THREE.Object3D | null = hit.object;
          while (curr) {
            if (curr.userData?.entityKind && curr.userData?.entityId) {
              callbacksRef.current.onSelectEntity({
                kind: curr.userData.entityKind as 'actor' | 'prop' | 'camera',
                id: String(curr.userData.entityId),
              });
              return;
            }
            curr = curr.parent;
          }
        }
        callbacksRef.current.onSelectEntity(null);
      };

      renderer.domElement.addEventListener('pointerdown', handlePointerDown);
      renderer.domElement.addEventListener('pointerup', handlePointerUp);

      const resizeObserver = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (!entry) return;
        const w = Math.max(Math.floor(entry.contentRect.width), 160);
        const h = Math.max(Math.floor(entry.contentRect.height), 120);
        setViewportSize({ width: w, height: h });
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        // setSize clears the buffer after rAF. Repaint before this frame is presented.
        renderer.setSize(w, h, false);
        if (!document.hidden) renderViewport();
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
          const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
          camera.position.lerpVectors(engine.animStartPos, engine.animTargetPos, eased);
          orbit.target.lerpVectors(engine.animStartLook, engine.animTargetLook, eased);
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
              const res = engine.animResolve;
              engine.animResolve = null;
              res();
            }
          }
        }
        orbit.update();
        if (viewModeRef.current === 'director') {
          for (const camObj of camerasGroup.children) {
            const isAttached = transform.object === camObj;
            camObj.visible =
              isAttached || camObj.position.distanceTo(camera.position) > 2.0;
          }
        }
        renderViewport();
        if (engine.animTargetPos || recordingRef.current) frames.invalidate();
      }
      orbit.addEventListener('change', frames.invalidate);
      transform.addEventListener('change', frames.invalidate);

      return () => {
        frames.dispose();
        orbit.removeEventListener('change', frames.invalidate);
        transform.removeEventListener('change', frames.invalidate);
        engine.cancelAnim();
        resizeObserver.disconnect();
        renderer.domElement.removeEventListener('pointerdown', handlePointerDown);
        renderer.domElement.removeEventListener('pointerup', handlePointerUp);
        orbit.removeEventListener('start', handleOrbitStart);
        orbit.removeEventListener('end', handleOrbitEnd);
        transform.removeEventListener('dragging-changed', handleDraggingChanged);
        transform.removeEventListener('objectChange', handleObjectChange);
        transform.detach();
        transform.dispose();
        orbit.dispose();
        if (engine.grid) disposeObject3D(engine.grid);
        if (engine.backdropTexture) engine.backdropTexture.dispose();
        disposeObject3D(scultaGroup);
        disposeObject3D(propsGroup);
        disposeObject3D(actorsGroup);
        disposeObject3D(camerasGroup);
        renderer.dispose();
        renderer.forceContextLoss();
        if (renderer.domElement.parentNode === container) {
          container.removeChild(renderer.domElement);
        }
        engineRef.current = null;
      };
    }, []);

    // Update lighting preset, key light angle, ambient intensity, grid
    useEffect(() => {
      const engine = engineRef.current;
      if (!engine) return;
      const cfg = LIGHTING_CONFIGS[lightingPreset];
      if (!engine.backdropTexture) {
        engine.scene.background = new THREE.Color(cfg.background);
      }
      engine.hemi.color.setHex(cfg.hemiSky);
      engine.hemi.groundColor.setHex(cfg.hemiGround);
      engine.hemi.intensity = cfg.hemiIntensity * ambientIntensity;

      const rad = THREE.MathUtils.degToRad(keyLightAngle);
      engine.keyLight.color.setHex(cfg.keyColor);
      engine.keyLight.intensity = cfg.keyIntensity;
      engine.keyLight.position.set(Math.cos(rad) * 9, 9.5, Math.sin(rad) * 9);

      engine.fillLight.color.setHex(cfg.fillColor);
      engine.fillLight.intensity = cfg.fillIntensity;

      engine.rimLight.color.setHex(cfg.rimColor);
      engine.rimLight.intensity = cfg.rimIntensity;

      engine.renderer.toneMappingExposure = cfg.exposure;
      engine.rebuildGrid(lightingPreset, showGrid);
      engine.invalidate();
    }, [lightingPreset, keyLightAngle, ambientIntensity, showGrid]);

    // Load 360° equirectangular backdrop image
    useEffect(() => {
      const engine = engineRef.current;
      if (!engine) return;

      if (!backdropUrl) {
        if (engine.backdropTexture) {
          engine.backdropTexture.dispose();
          engine.backdropTexture = null;
        }
        engine.scene.background = new THREE.Color(LIGHTING_CONFIGS[lightingPreset].background);
        engine.invalidate();
        return;
      }

      let cancelled = false;
      const loader = new THREE.TextureLoader();
      loader.load(
        backdropUrl,
        (tex) => {
          if (cancelled) {
            tex.dispose();
            return;
          }
          if (engine.backdropTexture) {
            engine.backdropTexture.dispose();
          }
          tex.mapping = THREE.EquirectangularReflectionMapping;
          tex.colorSpace = THREE.SRGBColorSpace;
          engine.backdropTexture = tex;
          engine.scene.background = tex;
          engine.invalidate();
        },
        undefined,
        () => {
          // Keep current preset background on error
        },
      );
      return () => {
        cancelled = true;
      };
    }, [backdropUrl, lightingPreset]);

    // Load main Sculta GLB set
    useEffect(() => {
      const engine = engineRef.current;
      if (!engine) return;

      while (engine.scultaGroup.children.length > 0) {
        const child = engine.scultaGroup.children[0];
        engine.scultaGroup.remove(child);
        disposeObject3D(child);
      }

      engine.invalidate();
      if (!scultaUrl) {
        callbacksRef.current.onLoadStats?.({ meshes: 0, triangles: 0 });
        return;
      }

      let cancelled = false;
      const loader = new GLTFLoader();
      loader.load(
        scultaUrl,
        (gltf) => {
          if (cancelled) {
            disposeObject3D(gltf.scene);
            return;
          }
          const root = gltf.scene;
          let meshes = 0;
          let triangles = 0;
          root.traverse((obj) => {
            const mesh = obj as THREE.Mesh;
            if (!mesh.isMesh) return;
            meshes += 1;
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            const geom = mesh.geometry;
            if (geom) {
              if (geom.index) triangles += Math.round(geom.index.count / 3);
              else if (geom.attributes.position) {
                triangles += Math.round(geom.attributes.position.count / 3);
              }
            }
          });
          const box = new THREE.Box3().setFromObject(root);
          if (!box.isEmpty()) {
            const center = new THREE.Vector3();
            box.getCenter(center);
            root.position.set(-center.x, -box.min.y, -center.z);
          }
          engine.scultaGroup.add(root);
          engine.invalidate();
          callbacksRef.current.onLoadStats?.({ meshes, triangles });
        },
        undefined,
        () => {
          if (!cancelled) callbacksRef.current.onLoadStats?.({ meshes: 0, triangles: 0 });
        },
      );
      return () => {
        cancelled = true;
      };
    }, [scultaUrl]);

    // Sync articulated actors in-place so TransformControls stays attached during drags
    useEffect(() => {
      const engine = engineRef.current;
      if (!engine) return;

      const activeIds = new Set(actors.map((a) => a.id));
      for (const [id, rig] of engine.actorRigs.entries()) {
        if (!activeIds.has(id)) {
          if (engine.transform.object === rig.root) {
            engine.transform.detach();
          }
          engine.actorsGroup.remove(rig.root);
          disposeObject3D(rig.root);
          engine.actorRigs.delete(id);
        }
      }

      for (const actor of actors) {
        const isSel = selectedEntity?.kind === 'actor' && selectedEntity.id === actor.id;
        let rig = engine.actorRigs.get(actor.id);
        if (
          !rig ||
          rig.labelText !== (actor.label || 'Actor') ||
          rig.accentColor !== (actor.color || '#22d3ee')
        ) {
          if (rig) {
            const wasAttached = engine.transform.object === rig.root;
            if (wasAttached) engine.transform.detach();
            engine.actorsGroup.remove(rig.root);
            disposeObject3D(rig.root);
          }
          rig = createArticulatedMannequin(actor, {
            selected: isSel,
            showLabel: viewMode === 'director',
          });
          engine.actorsGroup.add(rig.root);
          engine.actorRigs.set(actor.id, rig);
        } else {
          const skipTransform =
            isTcDraggingRef.current &&
            selectedEntityRef.current?.kind === 'actor' &&
            selectedEntityRef.current.id === actor.id;
          if (!skipTransform) {
            updateMannequinTransform(rig, actor, {
              selected: isSel,
              showLabel: viewMode === 'director',
            });
          } else {
            rig.ringMat.opacity = isSel ? 0.96 : 0.44;
            rig.selectionRing.scale.setScalar(isSel ? 1.12 : 1.0);
            rig.labelSprite.visible = viewMode === 'director';
          }
          applyActorPose(rig, actor.posePreset, actor.poseJoints);
        }
      }

      engine.syncTransformAttachment();
    }, [actors, selectedEntity, viewMode]);

    // Sync procedural & uploaded GLB/OBJ props in-place
    useEffect(() => {
      const engine = engineRef.current;
      if (!engine) return;

      const activeIds = new Set(propsList.map((p) => p.id));
      for (const [id, entry] of engine.propObjects.entries()) {
        if (!activeIds.has(id)) {
          if (engine.transform.object === entry.obj) {
            engine.transform.detach();
          }
          engine.propsGroup.remove(entry.obj);
          disposeObject3D(entry.obj);
          engine.propObjects.delete(id);
        }
      }

      for (const prop of propsList) {
        const sig = `${prop.kind}|${prop.color}|${prop.glbRelativePath ?? ''}`;
        const existing = engine.propObjects.get(prop.id);

        if (!existing || existing.sig !== sig) {
          if (existing) {
            if (engine.transform.object === existing.obj) {
              engine.transform.detach();
            }
            engine.propsGroup.remove(existing.obj);
            disposeObject3D(existing.obj);
          }

          if (prop.kind === 'glb' && prop.glbRelativePath) {
            const holder = new THREE.Group();
            holder.userData = { entityKind: 'prop', entityId: prop.id };
            holder.position.set(...prop.position);
            holder.rotation.set(...prop.rotation);
            holder.scale.set(...prop.scale);
            holder.visible = prop.visible !== false;
            engine.propsGroup.add(holder);
            engine.propObjects.set(prop.id, { sig, obj: holder });

            const assetUrl = resolveAssetUrl(prop.glbRelativePath);
            if (assetUrl) {
              const lowerPath = prop.glbRelativePath.toLowerCase();
              if (lowerPath.endsWith('.obj')) {
                const objLoader = new OBJLoader();
                objLoader.load(
                  assetUrl,
                  (loaded) => {
                    if (engineRef.current !== engine || engine.propObjects.get(prop.id)?.obj !== holder) {
                      disposeObject3D(loaded);
                      return;
                    }
                    normalizeLoadedModel(loaded);
                    loaded.traverse((c) => {
                      c.userData = { entityKind: 'prop', entityId: prop.id };
                    });
                    holder.add(loaded);
                    engine.invalidate();
                  },
                  undefined,
                  () => {},
                );
              } else {
                const gltfLoader = new GLTFLoader();
                gltfLoader.load(
                  assetUrl,
                  (gltf) => {
                    if (engineRef.current !== engine || engine.propObjects.get(prop.id)?.obj !== holder) {
                      disposeObject3D(gltf.scene);
                      return;
                    }
                    const loaded = normalizeLoadedModel(gltf.scene);
                    loaded.traverse((c) => {
                      c.userData = { entityKind: 'prop', entityId: prop.id };
                    });
                    holder.add(loaded);
                    engine.invalidate();
                  },
                  undefined,
                  () => {},
                );
              }
            }
          } else {
            const meshGroup = createProceduralPropMesh(prop);
            engine.propsGroup.add(meshGroup);
            engine.propObjects.set(prop.id, { sig, obj: meshGroup });
          }
        } else {
          const skipTransform =
            isTcDraggingRef.current &&
            selectedEntityRef.current?.kind === 'prop' &&
            selectedEntityRef.current.id === prop.id;
          if (!skipTransform) {
            existing.obj.position.set(...prop.position);
            existing.obj.rotation.set(...prop.rotation);
            existing.obj.scale.set(...prop.scale);
          }
          existing.obj.visible = prop.visible !== false;
        }
      }

      engine.syncTransformAttachment();
    }, [propsList, resolveAssetUrl]);

    // Sync camera markers in Director View
    useEffect(() => {
      const engine = engineRef.current;
      if (!engine) return;

      while (engine.camerasGroup.children.length > 0) {
        const child = engine.camerasGroup.children[0];
        engine.camerasGroup.remove(child);
        disposeObject3D(child);
      }

      engine.camerasGroup.visible = viewMode === 'director';
      for (const pin of cameras) {
        const isActive = pin.id === activeCamera?.id;
        const isSel = selectedEntity?.kind === 'camera' && selectedEntity.id === pin.id;
        engine.camerasGroup.add(createCameraMarkerMesh(pin, isActive, isSel));
      }

      engine.syncTransformAttachment();
    }, [cameras, activeCamera?.id, selectedEntity, viewMode]);

    // Update TransformControls mode & attachment
    useEffect(() => {
      const engine = engineRef.current;
      if (!engine) return;
      engine.transform.setMode(transformMode);
      engine.syncTransformAttachment();
    }, [transformMode, selectedEntity, viewMode]);

    // Handle View Mode transitions (Director <-> Camera) & active camera pin sync
    const activeCamSig = activeCamera
      ? `${activeCamera.id}|${activeCamera.position.join(',')}|${activeCamera.target.join(',')}|${activeCamera.fov ?? ''}|${activeCamera.focalLengthMm ?? ''}`
      : '';

    useEffect(() => {
      const engine = engineRef.current;
      if (!engine) return;

      const prevMode = prevViewModeRef.current;
      if (prevMode === 'director' && viewMode === 'camera') {
        directorPoseRef.current = engine.getPose();
      } else if (prevMode === 'camera' && viewMode === 'director') {
        void engine.setPose(directorPoseRef.current, true, 320);
      }
      prevViewModeRef.current = viewMode;

      if (viewMode === 'camera' && activeCamera) {
        const fov =
          activeCamera.focalLengthMm !== undefined
            ? focalLengthToFov(activeCamera.focalLengthMm)
            : (activeCamera.fov ?? 45);
        void engine.setPose(
          {
            position: activeCamera.position,
            target: activeCamera.target,
            fov,
          },
          true,
          260,
        );
      }
      engine.syncTransformAttachment();
    }, [viewMode, activeCamSig]);

    // Imperative controller API
    useImperativeHandle(
      ref,
      () => ({
        async captureView(options) {
          const engine = engineRef.current;
          if (!engine) return null;

          const prevPose = engine.getPose();
          const prevCamGroupVisible = engine.camerasGroup.visible;
          const prevTcVisible = engine.transform.getHelper().visible;

          if (options?.hideHelpers !== false) {
            engine.camerasGroup.visible = false;
            engine.transform.getHelper().visible = false;
          }
          if (options?.pose) {
            await engine.setPose(options.pose, false);
          } else {
            engine.orbit.update();
          }

          const srcCanvas = engine.renderer.domElement;
          const targetAspect = options?.aspectRatio;
          const gate = targetAspect && (options?.pose || previewAspectRef.current)
            ? engine.renderGate(targetAspect)
            : null;
          if (!gate) engine.renderer.render(engine.scene, engine.camera);
          let blob: Blob | null = null;

          if (targetAspect) {
            const spec =
              ASPECT_RATIO_OPTIONS.find((o) => o.value === targetAspect) ??
              ASPECT_RATIO_OPTIONS[0];
            const srcW = srcCanvas.width;
            const srcH = srcCanvas.height;
            const srcRatio = srcW / Math.max(1, srcH);
            const cropW = gate?.width ?? (srcRatio > spec.ratio ? Math.round(srcH * spec.ratio) : srcW);
            const cropH = gate?.height ?? (srcRatio > spec.ratio ? srcH : Math.round(srcW / spec.ratio));
            const sx = Math.round((srcW - cropW) / 2);
            const sy = Math.round((srcH - cropH) / 2);

            const out = document.createElement('canvas');
            const outMax = 1440;
            if (cropW >= cropH) {
              out.width = Math.min(cropW, outMax);
              out.height = Math.round(out.width / spec.ratio);
            } else {
              out.height = Math.min(cropH, outMax);
              out.width = Math.round(out.height * spec.ratio);
            }
            const ctx = out.getContext('2d');
            if (ctx) {
              ctx.drawImage(srcCanvas, sx, sy, cropW, cropH, 0, 0, out.width, out.height);
              blob = await new Promise<Blob | null>((res) =>
                out.toBlob((b) => res(b), 'image/png', 1.0),
              );
            }
          }

          if (!blob) {
            blob = await new Promise<Blob | null>((res) =>
              srcCanvas.toBlob((b) => res(b), 'image/png', 1.0),
            );
          }

          if (options?.pose) {
            await engine.setPose(prevPose, false);
          }
          engine.camerasGroup.visible = prevCamGroupVisible;
          engine.transform.getHelper().visible = prevTcVisible;
          engine.invalidate();
          return blob;
        },
        async recordCameraMove(from, to, aspectRatio, durationMs = 2800) {
          const engine = engineRef.current;
          if (!engine) return null;
          const canvas = engine.renderer.domElement;
          if (typeof canvas.captureStream !== 'function' || typeof MediaRecorder === 'undefined') {
            return null;
          }

          // Keep a fixed, even encoder size while the WebGL viewport can resize or change DPR.
          const spec =
            ASPECT_RATIO_OPTIONS.find((o) => o.value === aspectRatio) ?? ASPECT_RATIO_OPTIONS[0];
          // The upload transcoder scales widths below 1280. Avoid a second resize,
          // especially for portrait clips (1296 is the first even multiple of 9 >= 1280).
          const output = document.createElement('canvas');
          output.width = spec.value === '9:16' ? 1296 : 1280;
          output.height = 2 * Math.round(output.width / spec.ratio / 2);
          const ctx = output.getContext('2d', { alpha: false });
          if (!ctx) return null;

          const drawFrame = (w: number, h: number) => {
            ctx.drawImage(
              canvas, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h,
              0, 0, output.width, output.height,
            );
          };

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

          const stream = output.captureStream(30);
          const prevPose = engine.getPose();
          const prevCamGroupVisible = engine.camerasGroup.visible;
          const prevTcVisible = engine.transform.getHelper().visible;
          try {
            const chunks: BlobPart[] = [];
            const recorder = chosenMime
              ? new MediaRecorder(stream, { mimeType: chosenMime, videoBitsPerSecond: 4_000_000 })
              : new MediaRecorder(stream, { videoBitsPerSecond: 4_000_000 });
            recorder.ondataavailable = (ev) => {
              if (ev.data && ev.data.size > 0) chunks.push(ev.data);
            };

            const stopped = new Promise<Blob | null>((resolve) => {
              recorder.onstop = () => {
                if (chunks.length === 0) {
                  resolve(null);
                  return;
                }
                resolve(
                  new Blob(chunks, {
                    type: recorder.mimeType || chosenMime || 'video/webm',
                  }),
                );
              };
              recorder.onerror = () => resolve(null);
            });

            engine.camerasGroup.visible = false;
            engine.transform.getHelper().visible = false;
            recordingRef.current = { aspectRatio: spec.value, drawFrame };
            await engine.setPose(from, false);
            recorder.start(100);
            await new Promise<void>((r) => window.setTimeout(r, 120));
            if (engineRef.current === engine) await engine.setPose(to, true, durationMs);
            await new Promise<void>((r) => window.setTimeout(r, 180));
            if (recorder.state !== 'inactive') recorder.stop();
            const blob = await stopped;
            return blob ? { blob, mimeType: blob.type || chosenMime || 'video/webm' } : null;
          } finally {
            recordingRef.current = null;
            for (const track of stream.getTracks()) track.stop();
            if (engineRef.current === engine) {
              engine.camerasGroup.visible = prevCamGroupVisible;
              engine.transform.getHelper().visible = prevTcVisible;
              await engine.setPose(prevPose, false);
            }
          }
        },
        resetView() {
          const engine = engineRef.current;
          if (!engine) return;
          directorPoseRef.current = { ...DEFAULT_DIRECTOR_POSE };
          void engine.setPose(DEFAULT_DIRECTOR_POSE, true, 360);
        },
        snapAxis(axis) {
          const engine = engineRef.current;
          if (!engine) return;
          const target: [number, number, number] = [
            round3(engine.orbit.target.x),
            round3(engine.orbit.target.y),
            round3(engine.orbit.target.z),
          ];
          const d = 6.2;
          let pos: [number, number, number];
          switch (axis) {
            case 'x':
              pos = [target[0] + d, target[1] + 0.3, target[2]];
              break;
            case '-x':
              pos = [target[0] - d, target[1] + 0.3, target[2]];
              break;
            case 'y':
              pos = [target[0], target[1] + d * 1.15, target[2] + 0.12];
              break;
            case 'z':
              pos = [target[0], target[1] + 0.3, target[2] + d];
              break;
            case '-z':
              pos = [target[0], target[1] + 0.3, target[2] - d];
              break;
            case 'iso':
            default:
              pos = [target[0] + 4.8, target[1] + 2.4, target[2] + 5.0];
              break;
          }
          const pose: Stage3DCameraPose = { position: pos, target, fov: engine.camera.fov };
          directorPoseRef.current = pose;
          void engine.setPose(pose, true, 320);
        },
        focusObject(target) {
          const engine = engineRef.current;
          if (!engine) return;
          const curr = engine.getPose();
          const offset: [number, number, number] = [
            curr.position[0] - curr.target[0],
            curr.position[1] - curr.target[1],
            curr.position[2] - curr.target[2],
          ];
          const nextPose: Stage3DCameraPose = {
            position: [
              round3(target[0] + offset[0]),
              round3(target[1] + offset[1]),
              round3(target[2] + offset[2]),
            ],
            target,
            fov: curr.fov,
          };
          void engine.setPose(nextPose, true, 320);
        },
        getCameraPose() {
          if (!engineRef.current) {
            return {
              position: [...DEFAULT_DIRECTOR_POSE.position] as [number, number, number],
              target: [...DEFAULT_DIRECTOR_POSE.target] as [number, number, number],
              fov: 45,
            };
          }
          return engineRef.current.getPose();
        },
        setCameraPose(pose, animate = true) {
          void engineRef.current?.setPose(pose, animate, 320);
        },
      }),
      [],
    );

    const snapDirectorAxis = (axis: 'x' | '-x' | 'y' | 'z' | '-z' | 'reset') => {
      const engine = engineRef.current;
      if (!engine) return;
      if (axis === 'reset') {
        directorPoseRef.current = { ...DEFAULT_DIRECTOR_POSE };
        void engine.setPose(DEFAULT_DIRECTOR_POSE, true, 320);
        return;
      }
      const positions: Record<'x' | '-x' | 'y' | 'z' | '-z', [number, number, number]> = {
        x: [6.2, 1.3, 0],
        '-x': [-6.2, 1.3, 0],
        y: [0, 7.2, 0.15],
        z: [0, 1.3, 6.2],
        '-z': [0, 1.3, -6.2],
      };
      const pose: Stage3DCameraPose = {
        position: positions[axis],
        target: axis === 'y' ? [0, 0.8, 0] : [0, 1.0, 0],
        fov: 45,
      };
      directorPoseRef.current = pose;
      void engine.setPose(pose, true, 300);
    };

    const gateSize = useMemo(
      () => computeCameraGateSize(viewportSize.width, viewportSize.height, activeAspect),
      [viewportSize.width, viewportSize.height, activeAspect],
    );

    const activeFocalMm =
      activeCamera?.focalLengthMm ?? fovToFocalLength(activeCamera?.fov ?? 45);

    return (
      <div className="otv-d3d-viewport">
        <div ref={containerRef} className="otv-d3d-canvas-host" />

        {webglError && (
          <div className="otv-d3d-webgl-error">
            {isZh ? '无法打开 3D 预览，请检查浏览器的硬件加速设置' : 'Cannot open 3D preview. Check browser hardware acceleration.'}
          </div>
        )}

        {/* Top-Right Interactive 3D Axis Orientation Gizmo (Director View) */}
        {viewMode === 'director' && (
          <div className="otv-d3d-axis-gizmo" data-testid="d3d-axis-gizmo">
            <div className="otv-d3d-axis-row">
              <Button
                type="button"
                variant="plain"
                size="xs"
                className="otv-d3d-axis-btn otv-d3d-axis-x"
                onClick={() => snapDirectorAxis('x')}
                title={isZh ? '从 +X 方向正视' : 'Snap +X view'}
              >
                +X
              </Button>
              <Button
                type="button"
                variant="plain"
                size="xs"
                className="otv-d3d-axis-btn otv-d3d-axis-y"
                onClick={() => snapDirectorAxis('y')}
                title={isZh ? '顶视图 (+Y)' : 'Top view (+Y)'}
              >
                +Y
              </Button>
              <Button
                type="button"
                variant="plain"
                size="xs"
                className="otv-d3d-axis-btn otv-d3d-axis-z"
                onClick={() => snapDirectorAxis('z')}
                title={isZh ? '从 +Z 方向正视' : 'Snap +Z view'}
              >
                +Z
              </Button>
            </div>
            <div className="otv-d3d-axis-row">
              <Button
                type="button"
                variant="plain"
                size="xs"
                className="otv-d3d-axis-btn"
                onClick={() => snapDirectorAxis('-x')}
                title={isZh ? '从 -X 方向正视' : 'Snap -X view'}
              >
                -X
              </Button>
              <Button
                type="button"
                variant="plain"
                size="xs"
                className="otv-d3d-axis-btn"
                onClick={() => snapDirectorAxis('-z')}
                title={isZh ? '从 -Z 方向正视' : 'Snap -Z view'}
              >
                -Z
              </Button>
              <Button
                type="button"
                variant="plain"
                size="xs"
                className="otv-d3d-axis-btn"
                icon={<RiResetLeftLine size={11} aria-hidden="true" />}
                onClick={() => snapDirectorAxis('reset')}
                title={isZh ? '重置导演视角' : 'Reset Director View'}
              >
                {isZh ? '重置' : 'Reset'}
              </Button>
            </div>
          </div>
        )}

        {/* Camera View Cinema Gate Matte + Rule-of-Thirds Grid + Lens HUD */}
        {viewMode === 'camera' && (
          <div className="otv-d3d-viewfinder-layer" aria-hidden="true">
            <div
              className="otv-d3d-cinema-gate"
              style={{ width: gateSize.width, height: gateSize.height }}
            >
              {showRuleOfThirds && (
                <div className="otv-d3d-thirds-grid">
                  <span className="otv-d3d-thirds-v1" />
                  <span className="otv-d3d-thirds-v2" />
                  <span className="otv-d3d-thirds-h1" />
                  <span className="otv-d3d-thirds-h2" />
                </div>
              )}
              <div className="otv-d3d-viewfinder-hud">
                <span className="otv-d3d-rec-dot" />
                <span>{activeCamera?.label ?? 'Cam 1'}</span>
                <span className="otv-d3d-hud-sep">·</span>
                <span>{activeFocalMm}mm</span>
                <span className="otv-d3d-hud-sep">·</span>
                <span>{activeAspect}</span>
              </div>
              <div className="otv-d3d-viewfinder-hint">
                {isZh ? '拖拽微调机位构图（实时保存）' : 'Orbit/Pan to adjust camera framing (auto-saved)'}
              </div>
            </div>
          </div>
        )}
      </div>
    );
  },
);

Director3DViewport.displayName = 'Director3DViewport';
